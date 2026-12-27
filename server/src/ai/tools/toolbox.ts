/**
 * The tools of one run: what Claude is told about them, and how a call is checked and executed.
 *
 * - `environment_alias` is taken out of the MCP tools and filled in here: the screens show one
 *   environment, and Claude must not have to guess its name.
 * - Input is checked against the tool's schema, and its time range against MAX_RANGE, before the call.
 * - A call never throws: a failure is a result with `isError`, because every call needs an answer.
 */
import type Anthropic from "@anthropic-ai/sdk";
import type { CallToolResult, Tool } from "@modelcontextprotocol/sdk/types.js";
import { AjvJsonSchemaValidator } from "@modelcontextprotocol/sdk/validation/ajv";
import type { BlastGraph } from "@opsnav/shared/api-types";
import { maskText } from "@opsnav/shared/mask";
import { MCP_PREFIX, toClaudeTool, toolsFor, type Feature } from "./registry.js";
import { capText, shapeToolResult, type ShapedResult } from "./shape.js";
import { parseToolTime } from "./time.js";

type Input = Record<string, unknown>;
type RunTool = (input: Input, signal: AbortSignal) => Promise<ShapedResult>;

export type McpTools = {
  listTools(): Tool[];
  callTool(name: string, args: Input, signal?: AbortSignal): Promise<CallToolResult>;
};

const HOUR = 3_600_000;
/** Lists may look back a month, for how often something happened; data reads a day. */
const LONG_RANGE = new Set(["list_problems", "discover_entities"].map((name) => `${MCP_PREFIX}${name}`));
const maxRange = (tool: string) => (LONG_RANGE.has(tool) ? 31 * 24 : 24);

const failed = (message: string): ShapedResult => ({ text: maskText(message), isError: true, bytes: Buffer.byteLength(message), truncated: false });

export class Toolbox {
  readonly definitions: Anthropic.Beta.Messages.BetaTool[];
  private readonly checks = new Map<string, (input: unknown) => string | null>();

  constructor(
    definitions: Anthropic.Beta.Messages.BetaTool[],
    private readonly execute: (name: string) => RunTool | undefined,
    private readonly now: () => number = Date.now,
  ) {
    this.definitions = definitions;
    const ajv = new AjvJsonSchemaValidator();
    for (const tool of definitions) {
      const validate = ajv.getValidator(tool.input_schema as Parameters<typeof ajv.getValidator>[0]);
      this.checks.set(tool.name, (input) => {
        const result = validate(input);
        return result.valid ? null : result.errorMessage;
      });
    }
  }

  async run(name: string, input: unknown, signal: AbortSignal): Promise<ShapedResult> {
    const run = this.execute(name);
    const check = this.checks.get(name);
    if (!run || !check) return failed(`Unknown tool: ${name}`);
    const problem = check(input);
    if (problem) return failed(`Invalid input: ${problem}`);
    const times = normalizeTimes(name, input as Input, this.now());
    if (typeof times === "string") return failed(times);
    if (signal.aborted) return failed("Cancelled.");
    try {
      return await run(times, signal);
    } catch (error) {
      return failed(signal.aborted ? "Cancelled." : error instanceof Error ? error.message : String(error));
    }
  }
}

/** The input with `from` and `to` as ISO UTC, or what is wrong with them. */
const normalizeTimes = (tool: string, input: Input, now: number): Input | string => {
  if (typeof input.from !== "string") return input;
  const from = parseToolTime(input.from, now);
  const to = typeof input.to === "string" ? parseToolTime(input.to, now) : now;
  if (from === null || to === null) return "Invalid time: use ISO-8601 UTC (2026-01-31T10:00:00Z) or now-2h.";
  if (from >= to) return "Invalid time range: from must be before to.";
  const hours = maxRange(tool);
  if (to - from > hours * HOUR) return `Time range too long: at most ${hours} hours per call. Query a narrower window; for a baseline, query it as its own window.`;
  return { ...input, from: new Date(from).toISOString(), to: new Date(to).toISOString() };
};

export const GRAPH_TOOL = "get_blast_graph";

const graphTool: Anthropic.Beta.Messages.BetaTool = {
  name: GRAPH_TOOL,
  description: "The dependency rings around a problem's origin, assembled from all monitored services: who calls whom, what runs on it, and which of them Davis confirmed as affected. Call it once at the start instead of exploring relationships entity by entity. Ring 0 is the origin; `parent` is the node one ring further in that this one is connected to.",
  input_schema: {
    type: "object",
    properties: { problemId: { type: "string", description: "The problemId (…V2) as given in the task, not the display id (P-…)." } },
    required: ["problemId"],
    additionalProperties: false,
  },
};

const graphText = (graph: BlastGraph): string => JSON.stringify({
  direction: graph.direction === "callees" ? "callees: outer rings are what the origin calls or depends on" : "callers: outer rings are what calls the origin and so is exposed to its failure",
  nodes: graph.nodes.map(({ link: _link, ...node }) => node),
  hiddenPerRing: graph.hidden,
  failingDependenciesSharedByCallers: graph.shared,
  truncated: graph.truncated,
});

const withoutAlias = (tool: Tool): Anthropic.Beta.Messages.BetaTool => {
  const { name, description, input_schema } = toClaudeTool(tool);
  const { environment_alias: _alias, ...properties } = (input_schema.properties ?? {}) as Record<string, unknown>;
  const { $schema: _schema, ...rest } = input_schema as typeof input_schema & { $schema?: string };
  return { name, description, input_schema: { ...rest, properties, required: (input_schema.required ?? []).filter((field) => field !== "environment_alias") } };
};

/** `graph` is null for an analysis that is not about a problem: Claude is then not offered the tool. `keep`: addresses that results may name. */
export const createToolbox = (feature: Feature, mcp: McpTools, alias: string, graph: ((problemId: string) => Promise<BlastGraph>) | null, now?: () => number, keep?: ReadonlySet<string>): Toolbox => {
  const offered = toolsFor(feature, mcp.listTools());
  const names = new Set(offered.map((tool) => tool.name));
  const readGraph: RunTool = async ({ problemId }) => {
    const text = graphText(await graph!(String(problemId)));
    return { ...capText(maskText(text)), isError: false, bytes: Buffer.byteLength(text) };
  };
  return new Toolbox([...(graph ? [graphTool] : []), ...offered.map(withoutAlias)], (name) => (name === GRAPH_TOOL && graph ? readGraph
    : names.has(name) ? async (input, signal) => shapeToolResult(await mcp.callTool(name, { ...input, environment_alias: alias }, signal), name, keep) : undefined), now);
};

/** What a call looks at, in a few words, for the progress list. */
export const summarize = (input: unknown): string => {
  const values = (input && typeof input === "object" ? input : {}) as Input;
  const parts = ["metricSelector", "metricId", "query", "searchText", "eventType", "entityId", "entitySelector", "eventId", "problemId", "status"]
    .flatMap((key) => (typeof values[key] === "string" && values[key] ? [values[key]] : []));
  const text = maskText(parts.slice(0, 2).join(" · "));
  return text.length > 160 ? `${text.slice(0, 159)}…` : text;
};
