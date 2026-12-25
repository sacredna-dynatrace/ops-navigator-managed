/**
 * Step 0-6: Claude + Dynatrace Managed MCP, end to end, from the command line.
 *
 *   npm run smoke:claude -w server [-- "your question"]
 *
 * Starts the MCP server, offers Claude two read-only tools (list_problems, get_problem_details), and
 * streams the answer. Costs a few cents: effort low, at most 6 turns and 8 tool calls.
 */
import Anthropic from "@anthropic-ai/sdk";
import { loadConfig } from "../config.js";
import { McpManager } from "../ai/mcp.js";
import { MCP_PREFIX, toClaudeTool } from "../ai/tools/registry.js";
import { shapeToolResult } from "../ai/tools/shape.js";
import { addUsage, costUsd, emptyUsage } from "../ai/claude.js";

const MAX_TURNS = 6;
const MAX_TOOL_CALLS = 8;
const SMOKE_TOOLS = new Set([`${MCP_PREFIX}list_problems`, `${MCP_PREFIX}get_problem_details`]);

const config = loadConfig();
if (!config.secrets.anthropicApiKey) {
  console.error("ANTHROPIC_API_KEY is not set (.env)");
  process.exit(1);
}

const mcp = new McpManager(config, { info: console.error, warn: console.error, error: console.error });
await mcp.start();
if (mcp.status().state !== "ready") {
  console.error(`MCP server not ready: ${mcp.status().detail}`);
  console.error(mcp.status().stderr.join("\n"));
  await mcp.stop();
  process.exit(1);
}

const tools = mcp.listTools().filter((tool) => SMOKE_TOOLS.has(tool.name)).map(toClaudeTool);
console.error(`tools: ${tools.map((tool) => tool.name).join(", ")}`);

const question = process.argv[2]
  ?? "Find up to 3 Davis problems of the last 24 hours (open first). For each: ID, title, status, root-cause entity, one-line impact. Answer in Korean.";

const anthropic = new Anthropic({ apiKey: config.secrets.anthropicApiKey });
const messages: Anthropic.Beta.Messages.BetaMessageParam[] = [{ role: "user", content: question }];
let usage = emptyUsage();
let toolCalls = 0;

try {
  for (let turn = 0; turn < MAX_TURNS; turn++) {
    const stream = anthropic.beta.messages.stream({
      model: config.ai.model,
      max_tokens: 16_000,
      output_config: { effort: "low" },
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system: "You check that a Dynatrace Managed connection works. Use the tools; keep the answer short.",
      tools,
      messages,
    });
    stream.on("text", (delta) => process.stdout.write(delta));
    const message = await stream.finalMessage();
    usage = addUsage(usage, message.usage);
    messages.push({ role: "assistant", content: message.content });

    if (message.stop_reason === "refusal") {
      console.error("\n[refusal]");
      break;
    }
    if (message.stop_reason !== "tool_use") break;

    const calls = message.content.filter((block) => block.type === "tool_use");
    const results = await Promise.all(calls.map(async (call): Promise<Anthropic.Beta.Messages.BetaToolResultBlockParam> => {
      toolCalls += 1;
      if (toolCalls > MAX_TOOL_CALLS) {
        return { type: "tool_result", tool_use_id: call.id, content: "Tool call limit reached: answer from what you have.", is_error: true };
      }
      console.error(`\n[tool] ${call.name} ${JSON.stringify(call.input)}`);
      try {
        const shaped = shapeToolResult(await mcp.callTool(call.name, call.input as Record<string, unknown>));
        console.error(`[tool] ← ${shaped.bytes} bytes${shaped.truncated ? " (truncated)" : ""}${shaped.isError ? " (error)" : ""}`);
        return { type: "tool_result", tool_use_id: call.id, content: shaped.text, is_error: shaped.isError };
      } catch (error) {
        return { type: "tool_result", tool_use_id: call.id, content: error instanceof Error ? error.message : String(error), is_error: true };
      }
    }));
    messages.push({ role: "user", content: results });
  }
} finally {
  console.error(`\n\nusage: ${JSON.stringify(usage)}  tool calls: ${toolCalls}  cost ≈ $${costUsd(config.ai.model, usage) ?? "?"}`);
  await mcp.stop();
}
