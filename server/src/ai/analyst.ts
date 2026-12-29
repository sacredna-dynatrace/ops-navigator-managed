/**
 * Conversations about a problem, a node of the topology or an entry of the Security page: starting an analysis, follow-up questions, reading back, cancelling.
 *
 * A run belongs to the conversation, not to the browser that asked: closing the panel does not waste
 * what was already paid for, and whoever opens the subject next sees the same analysis.
 */
import { randomUUID } from "node:crypto";
import type Anthropic from "@anthropic-ai/sdk";
import { applyAiEvent, newExchange } from "@opsnav/shared/aiExchange";
import { addressesIn } from "@opsnav/shared/mask";
import type { AiConversation, AiEvent, AiExchange, AiUsageSummary, AnswerLanguage, BlastGraph, ProblemDetail } from "@opsnav/shared/api-types";
import type { AppConfig } from "../config.js";
import type { Conversation, Messages, Store } from "../store/db.js";
import { AiError, Guard } from "./guard.js";
import { AI_TURNED_OFF } from "./switch.js";
import { effortMessage, runLoop, type Effort } from "./loop.js";
import type { McpStatus } from "./mcp.js";
import type { NodeEvidence } from "../domain/nodeEvidence.js";
import { nodePrompt, type NodeRequest } from "./prompts/node.js";
import type { SignalEvidence } from "../domain/securityEvidence.js";
import { NODE_PLAYBOOK, PLAYBOOK, SECURITY_PLAYBOOK } from "./prompts/playbook.js";
import { firstWindow, problemPrompt } from "./prompts/problem.js";
import { securityPrompt } from "./prompts/security.js";
import { createToolbox, summarize, type McpTools } from "./tools/toolbox.js";

const DAY = 86_400_000;
type Kind = "problem" | "node" | "security";
const SYSTEM: Record<Kind, string> = { problem: PLAYBOOK, node: NODE_PLAYBOOK, security: SECURITY_PLAYBOOK };
/** A problem with several affected entities and no root cause: the first of them are measured beforehand. */
const MEASURED_ENTITIES = 2;

/** Where an analysis gets its subject: the problem and its rings, as on the screen, and what is measured about an entity. */
export type AnalysisSource = { detail(problemId: string): Promise<ProblemDetail>; graph(problemId: string): Promise<BlastGraph>; evidence(entityId: string, window: { from: string; to: string }): Promise<NodeEvidence>; /** Null when the entry is not there any more. */ signal(key: string, window: { from: string; to: string }): Promise<SignalEvidence | null> };

export type AnalystDeps = {
  client: Pick<Anthropic, "beta">;
  mcp: McpTools & { status(): McpStatus };
  /** The environment's name in the MCP server's configuration. */
  alias: string;
  store: Store;
  source: AnalysisSource;
  ai: AppConfig["ai"];
  /** False once someone turned the AI off; asked again after the data for an analysis was read. */
  allowed?: () => boolean;
  log?: (event: object, message: string) => void;
  now?: () => number;
};

/** Checked and ready: `run` does the work and never throws. */
export type Prepared = { conversationId: string; run: (emit: (event: AiEvent) => void) => Promise<void> };

export class Analyst {
  private readonly guard: Guard;
  private readonly now: () => number;
  /** Runs in progress by conversation. */
  private readonly running = new Map<string, AbortController>();
  /** Subjects whose analysis is starting or running, so two people asking at once pay once. */
  private readonly analyzing = new Map<string, string>();
  /** The last failure of a call to Claude, for /api/health; null after a success. */
  lastError: string | null = null;

  constructor(private readonly deps: AnalystDeps) {
    this.now = deps.now ?? Date.now;
    this.guard = new Guard(deps.store, deps.ai.limits, this.now);
  }

  usage(user: string): AiUsageSummary {
    return this.guard.usage(user);
  }

  analyze(problemId: string, options: { language: AnswerLanguage; timeZone: string }, user: string): Promise<Prepared> {
    return this.start("problem", problemId, null, user, async () => {
      const detail = await this.deps.source.detail(problemId);
      return problemPrompt(detail, options.language, options.timeZone, this.now(), await this.measure(detail));
    });
  }

  /** `request` says which timeframe of the entity is meant. */
  analyzeNode(entityId: string, request: NodeRequest, user: string): Promise<Prepared> {
    const window = { from: new Date(request.from).toISOString(), to: new Date(request.to).toISOString() };
    return this.start("node", entityId, window, user, async () => nodePrompt(await this.deps.source.evidence(entityId, window), request, this.now()));
  }

  /** `key` is the entry's, as the triage has it. What it says is read again here: the browser only names it. */
  analyzeSignal(key: string, request: { from: string; to: string; language: AnswerLanguage; timeZone: string }, user: string): Promise<Prepared> {
    const window = { from: new Date(request.from).toISOString(), to: new Date(request.to).toISOString() };
    return this.start("security", key, window, user, async () => {
      const evidence = await this.deps.source.signal(key, window);
      if (!evidence) throw new AiError("not_found", "이 신호가 지금은 없습니다. 화면을 새로 고쳐 주세요.", 404);
      return securityPrompt(evidence, window, request, this.now(), this.deps.store.triageHistory(key, 1)[0]);
    });
  }

  /** Figures of the entities the problem is about. The analysis can do without: Claude then queries them itself. */
  private async measure({ problem }: ProblemDetail): Promise<NodeEvidence[]> {
    const { from, to } = firstWindow(problem, this.now());
    const window = { from: new Date(from).toISOString(), to: new Date(to).toISOString() };
    const entities = problem.originEntity ? [problem.originEntity] : problem.affected.slice(0, MEASURED_ENTITIES);
    const read = await Promise.allSettled(entities.map(({ id }) => this.deps.source.evidence(id, window)));
    return read.flatMap((result) => {
      if (result.status === "fulfilled") return [result.value];
      this.deps.log?.({ problem: problem.problemId, error: String(result.reason) }, "Could not measure an entity before the analysis");
      return [];
    });
  }

  private async start(kind: Kind, subject: string, window: Conversation["window"], user: string, write: () => Promise<string>): Promise<Prepared> {
    this.ready(user);
    const active = this.analyzing.get(subject);
    if (active) throw new AiError("already_running", "이미 분석 중입니다.", 409, active);
    const id = `c_${randomUUID()}`;
    this.analyzing.set(subject, id);
    try {
      const prompt = await write();
      if (this.deps.allowed?.() === false) throw new AiError("ai_off", AI_TURNED_OFF, 503);
      const at = this.at();
      const conversation: Conversation = { id, kind, subject, user, createdAt: at, updatedAt: at, messages: [{ role: "user", content: prompt }], window };
      this.deps.store.createConversation(conversation);
      return this.prepare(conversation, user, () => this.analyzing.delete(subject));
    } catch (error) {
      this.analyzing.delete(subject);
      throw error;
    }
  }

  followUp(id: string, text: string, user: string): Prepared {
    const conversation = this.find(id);
    if (this.running.has(id)) throw new AiError("already_running", "아직 답변 중입니다. 끝난 뒤에 질문해 주세요.", 409, id);
    this.ready(user);
    const { messages } = conversation;
    // Left by a run that ended before Claude answered it; an instruction may not stand before a question.
    while (messages.at(-1)?.role === "system") messages.pop();
    const { analysis, followUp } = this.deps.ai.effort;
    if (effortNow(messages, analysis) !== followUp) messages.push(effortMessage(followUp));
    messages.push({ role: "user", content: [{ type: "text", text }] });
    this.deps.store.saveMessages(id, messages, this.at());
    return this.prepare(conversation, user);
  }

  /** False when nothing was running. */
  cancel(id: string): boolean {
    const controller = this.running.get(id);
    controller?.abort();
    return controller !== undefined;
  }

  conversation(id: string): AiConversation {
    return this.view(this.find(id));
  }

  /** The last analysis of the past 24 hours, whoever asked for it. */
  latest(kind: Kind, subject: string): AiConversation | null {
    const found = this.deps.store.latest(kind, subject, new Date(this.now() - DAY).toISOString());
    return found && this.view(found);
  }

  stop() {
    for (const controller of this.running.values()) controller.abort();
  }

  private prepare(conversation: Conversation, user: string, onEnd: () => void = () => {}): Prepared {
    const { deps } = this;
    const { id, messages } = conversation;
    const kind: Kind = conversation.kind === "node" || conversation.kind === "security" ? conversation.kind : "problem";
    // A security analysis keeps the addresses its first message names, in later questions too.
    const task = messages[0]?.content;
    const keep = kind === "security" && typeof task === "string" ? addressesIn(task) : undefined;
    const controller = new AbortController();
    this.running.set(id, controller);
    const row = deps.store.startRun(id, user, deps.ai.model, this.at());
    const run = async (emit: (event: AiEvent) => void) => {
      const started = this.now();
      emit({ type: "conversation", id });
      try {
        const result = await runLoop({
          client: deps.client, model: deps.ai.model, effort: deps.ai.effort.analysis, system: SYSTEM[kind],
          toolbox: createToolbox(kind, deps.mcp, deps.alias, kind === "problem" ? (problemId) => deps.source.graph(problemId) : null, this.now, keep),
          messages, limits: deps.ai.limits, budgetUsd: this.guard.budgetLeft(), signal: controller.signal, emit,
          onTurn: (total) => { deps.store.saveMessages(id, messages, this.at()); deps.store.updateRun(row, total); },
        });
        const { usage, toolCalls, stopReason, limited, error } = result;
        const costUsd = Math.round(result.costUsd * 10_000) / 10_000;
        if (stopReason !== "cancelled") this.lastError = error && error.code !== "refusal" ? error.message : null;
        deps.log?.({ conversation: id, stopReason, usage, costUsd, toolCalls, limited, ms: this.now() - started, error: error?.code }, "AI run finished");
        // Free before the browser hears of the end, so that its next question is not refused.
        this.release(id, onEnd);
        if (error) emit({ type: "error", ...error });
        emit({ type: "done", stopReason, usage, costUsd, toolCalls, limited });
      } catch (error) {
        this.release(id, onEnd);
        deps.log?.({ conversation: id, error: error instanceof Error ? error.message : String(error) }, "AI run failed");
        emit({ type: "error", code: "internal", message: "분석 중 내부 오류가 발생했습니다." });
      }
    };
    return { conversationId: id, run };
  }

  private release(id: string, onEnd: () => void) {
    this.running.delete(id);
    onEnd();
  }

  private ready(user: string) {
    const { state, detail } = this.deps.mcp.status();
    if (state !== "ready") throw new AiError("mcp_unavailable", `Dynatrace MCP 서버가 준비되지 않았습니다 (${detail}).`, 503);
    this.guard.check(user);
  }

  private find(id: string): Conversation {
    const conversation = this.deps.store.conversation(id);
    if (!conversation) throw new AiError("not_found", "대화를 찾을 수 없습니다.", 404);
    return conversation;
  }

  private view({ id, subject, window, createdAt, updatedAt, messages }: Conversation): AiConversation {
    return { id, subject, window, createdAt, updatedAt, running: this.running.has(id), exchanges: exchangesOf(messages), costUsd: this.deps.store.conversationCost(id) };
  }

  private at(): string {
    return new Date(this.now()).toISOString();
  }
}

const effortNow = (messages: Messages, initial: Effort): Effort => {
  for (const message of messages.toReversed()) if (message.role === "system" && message.output_config?.effort) return message.output_config.effort;
  return initial;
};

/** The stored messages as the panel shows them: replayed as the events they once were. */
export const exchangesOf = (messages: Messages): AiExchange[] => {
  const exchanges: AiExchange[] = [];
  const apply = (event: AiEvent) => { if (exchanges.length > 0) exchanges.push(applyAiEvent(exchanges.pop()!, event)); };
  for (const { role, content } of messages) {
    if (role === "system") continue;
    // The first message is this application's task text, not something the user typed.
    if (typeof content === "string") {
      if (role === "user") exchanges.push(newExchange(null));
      continue;
    }
    for (const block of content ?? []) {
      if (role === "user") {
        if (block.type === "text") exchanges.push(newExchange(block.text));
        if (block.type === "tool_result") apply({ type: "tool", phase: "end", id: block.tool_use_id, name: "", ok: !block.is_error, bytes: 0, truncated: false });
      } else if (block.type === "text") apply({ type: "text", delta: block.text });
      else if (block.type === "thinking" && block.thinking.trim()) apply({ type: "note", text: block.thinking.trim() });
      else if (block.type === "tool_use") apply({ type: "tool", phase: "start", id: block.id, name: block.name, summary: summarize(block.input) });
    }
  }
  return exchanges;
};
