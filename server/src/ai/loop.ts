/**
 * One run: Claude and its tools until there is an answer (docs/design.md §6.4). A manual loop rather
 * than the SDK's tool runner, for the progress events, the limits, masking and cancelling.
 *
 * `messages` is only ever appended to. The thinking blocks in it are valid only while everything
 * before them stays as it was sent, and so is the prompt cache.
 */
import Anthropic from "@anthropic-ai/sdk";
import type { AiEvent } from "@opsnav/shared/api-types";
import type { Messages, RunUsage } from "../store/db.js";
import { emptyUsage, usageOf, type Usage } from "./claude.js";
import { mustConclude, type Limits } from "./guard.js";
import { CONCLUDE } from "./prompts/playbook.js";
import { summarize, type Toolbox } from "./tools/toolbox.js";

type Content = Anthropic.Beta.Messages.BetaContentBlock[];
type Params = Anthropic.Beta.Messages.MessageCreateParams;
export type Effort = "low" | "medium" | "high" | "xhigh" | "max";

const BETAS: Params["betas"] = [
  "server-side-fallback-2026-07-01",
  "mid-conversation-output-config-2026-07-01",
  "thinking-display-updates-2026-08-18",
];
const MAX_TOKENS = 64_000;

export type RunInput = {
  client: Pick<Anthropic, "beta">;
  model: string;
  /** The conversation's effort. A follow-up changes it with a message (`effortMessage`), which keeps the cache. */
  effort: Effort;
  system: string;
  toolbox: Toolbox;
  messages: Messages;
  limits: Limits;
  /** US$ the month still allows. */
  budgetUsd: number;
  signal: AbortSignal;
  emit: (event: AiEvent) => void;
  /** After every turn, when `messages` is complete: save it and what the run cost so far. */
  onTurn: (total: RunUsage) => void;
};

/** `error` is set when the run ended without an answer. */
export type RunResult = RunUsage & { stopReason: string; limited: boolean; error?: { code: string; message: string } };

export const runLoop = async (input: RunInput): Promise<RunResult> => {
  const { limits, messages, signal, emit, toolbox } = input;
  const total: RunUsage = { usage: emptyUsage(), costUsd: 0, toolCalls: 0 };
  let limited = false;
  let forceAnswer = false;
  const end = (stopReason: string, error?: RunResult["error"]): RunResult => {
    input.onTurn(total);
    return { ...total, stopReason, limited, error };
  };

  for (let turn = 1; ; turn++) {
    const stream = input.client.beta.messages.stream({
      model: input.model,
      max_tokens: MAX_TOKENS,
      thinking: { type: "adaptive", display: "updates" },
      output_config: { effort: input.effort },
      betas: BETAS,
      fallbacks: "default",
      // Two cache points: the fixed part (tools and system), and the end of the conversation so far.
      cache_control: { type: "ephemeral" },
      system: [{ type: "text", text: input.system, cache_control: { type: "ephemeral" } }],
      tools: toolbox.definitions,
      ...(forceAnswer || turn >= limits.turnsPerRun ? { tool_choice: { type: "none" as const } } : {}),
      messages,
    }, { signal });
    stream.on("text", (delta) => emit({ type: "text", delta }));
    // With display "updates", a thinking block with text is a progress note, not reasoning.
    stream.on("contentBlock", (block) => { if (block.type === "thinking" && block.thinking.trim()) emit({ type: "note", text: block.thinking.trim() }); });

    let message: Anthropic.Beta.Messages.BetaMessage;
    try {
      message = await stream.finalMessage();
    } catch (error) {
      // What was streamed before it broke off was billed.
      if (stream.currentMessage) add(total, stream.currentMessage);
      if (signal.aborted) return end("cancelled");
      return end("error", describe(error));
    }
    const lastTurn = add(total, message);

    if (message.stop_reason === "refusal") {
      return end("refusal", { code: "refusal", message: "Claude의 안전 분류기가 이 요청을 거절했습니다. 질문을 바꿔 다시 시도해 주세요." });
    }
    const content = replayable(message.content);
    const calls = content.filter((block) => block.type === "tool_use");
    if (message.stop_reason !== "tool_use" || calls.length === 0) {
      // A call cut off at the token limit has no result and must not stay in the history.
      if (calls.length > 0) return end(message.stop_reason ?? "error", { code: "incomplete", message: "응답이 길이 제한에 걸려 중간에 끊겼습니다. 다시 시도해 주세요." });
      if (content.length > 0) messages.push({ role: "assistant", content });
      return end(message.stop_reason ?? "end_turn");
    }

    messages.push({ role: "assistant", content });
    const results = await Promise.all(calls.map(async (call): Promise<Anthropic.Beta.Messages.BetaToolResultBlockParam> => {
      if (limited || total.toolCalls >= limits.toolCallsPerRun) {
        return { type: "tool_result", tool_use_id: call.id, content: "Not run: the query limit for this answer is reached.", is_error: true };
      }
      total.toolCalls += 1;
      emit({ type: "tool", phase: "start", id: call.id, name: call.name, summary: summarize(call.input) });
      const result = await toolbox.run(call.name, call.input, signal);
      emit({ type: "tool", phase: "end", id: call.id, name: call.name, ok: !result.isError, bytes: result.bytes, truncated: result.truncated });
      return { type: "tool_result", tool_use_id: call.id, content: result.text || "(empty result)", is_error: result.isError };
    }));
    messages.push({ role: "user", content: results });
    if (signal.aborted) return end("cancelled");

    if (limited) {
      forceAnswer = true;
    } else if (mustConclude(limits, { turns: turn, toolCalls: total.toolCalls, usage: total.usage, lastTurn, budgetLeft: input.budgetUsd - total.costUsd })) {
      limited = true;
      messages.push({ role: "system", content: CONCLUDE });
    }
    input.onTurn(total);
  }
};

const add = (total: RunUsage, message: Anthropic.Beta.Messages.BetaMessage): Usage => {
  const { usage, costUsd } = usageOf(message);
  total.usage = {
    input: total.usage.input + usage.input, output: total.usage.output + usage.output,
    cacheRead: total.usage.cacheRead + usage.cacheRead, cacheWrite: total.usage.cacheWrite + usage.cacheWrite,
  };
  total.costUsd += costUsd;
  return usage;
};

/**
 * The response as the next request has to repeat it: unchanged - except after a fallback in
 * mid-response, where the API wants the first model's thinking and tool calls (everything before the
 * last `fallback` block that is neither text nor a fallback mark) left out.
 */
export const replayable = (content: Content): Content => {
  const boundary = content.findLastIndex((block) => block.type === "fallback");
  return boundary < 0 ? content : content.filter((block, index) => index >= boundary || block.type === "text" || block.type === "fallback");
};

/** Changes the effort from the next user message on, without losing the prompt cache. */
export const effortMessage = (effort: Effort): Messages[number] => ({ role: "system", content: [], output_config: { effort } });

const describe = (error: unknown): { code: string; message: string } => {
  if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) {
    return { code: "anthropic_auth", message: "Anthropic API 키가 거부되었습니다. 서버의 ANTHROPIC_API_KEY를 확인해 주세요." };
  }
  if (error instanceof Anthropic.RateLimitError) return { code: "rate_limited", message: "Anthropic API 요청 한도에 걸렸습니다. 잠시 후 다시 시도해 주세요." };
  if (error instanceof Anthropic.APIConnectionError) return { code: "anthropic_unreachable", message: "Anthropic API에 연결하지 못했습니다. 네트워크나 프록시를 확인해 주세요." };
  if (error instanceof Anthropic.APIError) return { code: "anthropic_error", message: `Anthropic API 오류 (${error.status ?? "stream"}): ${error.message.slice(0, 300)}` };
  return { code: "internal", message: "분석 중 연결이 끊기거나 내부 오류가 발생했습니다. 다시 시도해 주세요." };
};
