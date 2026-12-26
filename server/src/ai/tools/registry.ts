/**
 * Which MCP tools each AI feature may use (docs/design.md §6.3). Fewer tools mean fewer tokens in
 * every request and fewer off-topic calls. Names are the MCP server's, with its prefix.
 */
import type { Tool } from "@modelcontextprotocol/sdk/types.js";
import type Anthropic from "@anthropic-ai/sdk";

export const MCP_PREFIX = "dynatrace_managed_";

export type Feature = "problem" | "node" | "security";

const t = (...names: string[]) => names.map((name) => `${MCP_PREFIX}${name}`);

export const ALLOWED_TOOLS: Record<Feature, readonly string[]> = {
  problem: t(
    "get_problem_details", "list_problems",
    "get_entity_details", "get_entity_relationships", "discover_entities",
    "query_metrics_data", "get_metric_details", "list_available_metrics",
    "list_events", "get_event_details",
    "query_logs",
  ),
  node: t(
    "get_problem_details", "list_problems",
    "get_entity_details", "get_entity_relationships", "discover_entities",
    "query_metrics_data", "get_metric_details", "list_available_metrics",
    "list_events", "get_event_details",
    "query_logs",
  ),
  security: t(
    "get_problem_details", "list_problems",
    "get_entity_details", "get_entity_relationships", "discover_entities",
    "query_metrics_data", "get_metric_details", "list_available_metrics",
    "list_events", "get_event_details",
    "query_logs",
    "list_security_problems", "get_security_problem_details",
  ),
};

/** Every allowed tool the server did not offer, for /api/health. */
export const missingTools = (available: readonly string[]): string[] => {
  const have = new Set(available);
  const wanted = new Set(Object.values(ALLOWED_TOOLS).flat());
  return [...wanted].filter((name) => !have.has(name)).sort();
};

/** The server's tools that `feature` may use, in a stable order (prompt caching needs a stable tool list). */
export const toolsFor = (feature: Feature, available: readonly Tool[]): Tool[] => {
  const allowed = new Set(ALLOWED_TOOLS[feature]);
  return available.filter((tool) => allowed.has(tool.name)).sort((a, b) => a.name.localeCompare(b.name));
};

/** An MCP tool as a Claude tool definition. */
export const toClaudeTool = (tool: Tool): Anthropic.Messages.Tool => ({
  name: tool.name,
  description: tool.description ?? tool.name,
  input_schema: tool.inputSchema as Anthropic.Messages.Tool.InputSchema,
});
