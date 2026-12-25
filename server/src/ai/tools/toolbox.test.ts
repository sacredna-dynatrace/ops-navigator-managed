import { describe, expect, it } from "vitest";
import type { Tool } from "@modelcontextprotocol/sdk/types.js";
import type { BlastGraph } from "@opsnav/shared/api-types";
import { createToolbox, GRAPH_TOOL, summarize } from "./toolbox.js";
import { shapeToolResult } from "./shape.js";

const NOW = Date.parse("2026-12-25T06:00:00Z");
const METRICS = "dynatrace_managed_query_metrics_data";
const PROBLEMS = "dynatrace_managed_list_problems";
const text = (value: string) => ({ content: [{ type: "text" as const, text: value }] });
const str = { type: "string" };
const TOOLS: Tool[] = [
  { name: METRICS, description: "m", inputSchema: { type: "object", properties: { metricSelector: str, from: str, to: str, environment_alias: str }, required: ["metricSelector", "from", "to", "environment_alias"] } },
  { name: PROBLEMS, description: "p", inputSchema: { type: "object", properties: { from: str, environment_alias: str }, required: ["environment_alias"] } },
  { name: "dynatrace_managed_list_slos", inputSchema: { type: "object" } },
];
const graph: BlastGraph = { direction: "callees", nodes: [{ id: "SERVICE-1", name: "web 10.0.0.7", kind: "root", ring: 0, parent: null, affected: true, relation: "affected", link: "https://x" }] as BlastGraph["nodes"], hidden: [], affectedShown: 0, exposedShown: 0, downstreamShown: 0, shared: [], truncated: [] };

const setup = (answer: () => Promise<ReturnType<typeof text>> = async () => text("ok")) => {
  const calls: [string, Record<string, unknown>][] = [];
  const toolbox = createToolbox("problem", { listTools: () => TOOLS, callTool: async (name, args) => { calls.push([name, args]); return answer(); } }, "prod", async () => graph, () => NOW);
  return { toolbox, calls, run: (name: string, input: unknown, signal = new AbortController().signal) => toolbox.run(name, input, signal) };
};

describe("toolbox", () => {
  it("hides the environment from Claude and fills it in", async () => {
    const { toolbox, calls, run } = setup();
    expect(toolbox.definitions.map((tool) => tool.name)).toEqual([GRAPH_TOOL, PROBLEMS, METRICS]);
    expect(JSON.stringify(toolbox.definitions)).not.toContain("environment_alias");
    await run(METRICS, { metricSelector: "m", from: "now-2h", to: "2026-12-25T05:30" });
    expect(calls).toEqual([[METRICS, { metricSelector: "m", from: "2026-12-25T04:00:00.000Z", to: "2026-12-25T05:30:00.000Z", environment_alias: "prod" }]]);
  });

  it("answers bad input with an error instead of calling", async () => {
    const { calls, run } = setup();
    for (const [name, input, message] of [
      [METRICS, { from: "now-1h", to: "now" }, /metricSelector/],
      [METRICS, { metricSelector: "m", from: "now-3d", to: "now" }, /at most 24 hours/],
      [METRICS, { metricSelector: "m", from: "yesterday", to: "now" }, /Invalid time/],
      [METRICS, { metricSelector: "m", from: "now", to: "now-1h" }, /before/],
      ["dynatrace_managed_list_slos", {}, /Unknown tool/],
    ] as const) expect(await run(name, input)).toMatchObject({ isError: true, text: expect.stringMatching(message) });
    expect(calls).toEqual([]);
    expect(await run(PROBLEMS, { from: "now-7d" })).toMatchObject({ isError: false });
  });

  it("turns a failed or cancelled call into a result", async () => {
    const { run } = setup(async () => { throw new Error("MCP down at 10.0.0.7"); });
    expect(await run(PROBLEMS, {})).toMatchObject({ isError: true, text: "MCP down at [IP]" });
    expect(await run(PROBLEMS, {}, AbortSignal.abort())).toMatchObject({ isError: true, text: "Cancelled." });
  });

  it("gives the rings without links, masked", async () => {
    const result = await setup().run(GRAPH_TOOL, { problemId: "1_1V2" });
    expect(JSON.parse(result.text).nodes[0]).toEqual({ id: "SERVICE-1", name: "web [IP]", kind: "root", ring: 0, parent: null, affected: true, relation: "affected" });
  });

  it("summarizes a call", () => {
    expect(summarize({ metricSelector: "builtin:x", entitySelector: 'entityId("A")', from: "now-1h" })).toBe('builtin:x · entityId("A")');
    expect(summarize(null)).toBe("");
  });
});

// Texts as the MCP server 2.0.0 writes them, shortened.
describe("shaping", () => {
  const shape = (tool: string, value: string) => shapeToolResult(text(value), `dynatrace_managed_${tool}`).text;
  const series = (count: number) => Array.from({ length: count }, (_, index) => `${1798155300000 + index * 60_000}: ${index}`).join(", ");

  it("writes metric times as UTC, adds a summary and drops the advice", () => {
    expect(shape("query_metrics_data", "metricId: x\n  timestamped datapoints: 1798155300000: 115203.8041271247, 1798155600000: null, 1798155900000: 14002.7, \n\n\nNext Steps:\n* Use the UI at https://m.example.com")).toBe(
      "metricId: x\n  summary: min 14002.7, avg 64603.3, max 115204, last 14002.7; 2 points, 1 empty intervals\n  datapoints (time = end of interval): 2026-12-24T23:35Z 115204, 2026-12-24T23:45Z 14002.7");
  });

  it("merges the points of a long series and keeps its peaks", () => {
    const shaped = shape("query_metrics_data", `  timestamped datapoints: ${series(300)}, `);
    expect(shaped).toContain("max 299, last 299; 300 points");
    expect(shaped).toContain("every 3 points merged");
    expect(shaped.match(/Z /g)).toHaveLength(100);
    expect(shaped).toMatch(/2026-12-25T04:34Z 298\/299$/);
  });

  it("says when a series has no data", () => {
    expect(shape("query_metrics_data", "  timestamped datapoints: 1798155300000: null, ")).toBe("  no data points (1 empty intervals)");
  });

  it("groups log lines that differ only in numbers", () => {
    const line = (time: string, content: string) => `**${time}** [ERROR]\n${content}\n_host: a_\n\n\n`;
    const shaped = shape("query_logs", `Listing 3 log records from environment x.\n\n${line("2026-12-25 00:01:00", "timeout after 31 ms")}${line("2026-12-25 00:03:00", "disk full")}${line("2026-12-25 00:02:00", "timeout after 7 ms")}`);
    expect(shaped).toContain("3 records in 2 message patterns");
    expect(shaped).toContain("2x [ERROR] 2026-12-25 00:01:00 … 2026-12-25 00:02:00\ntimeout after 31 ms");
    expect(shape("query_logs", "Listing 0 log records from environment x.\n\n\nNext Steps:\n* a")).toBe("Listing 0 log records from environment x.");
  });

  it("removes event properties the server could not print", () => {
    expect(shape("list_events", "eventId: 1\n  title: Restart\n. startTime: 2026-12-25 00:07:00. endTime: 2026-12-25 00:13:00Properties: 0=[object Object], 1=[object Object] (+16 more)\n\neventId: 2")).toBe(
      "eventId: 1\n  title: Restart\n  startTime (UTC): 2026-12-25 00:07:00, endTime: 2026-12-25 00:13:00\n\neventId: 2");
  });

  it("writes the times in details as UTC and drops icons", () => {
    expect(shape("get_problem_details", 'Details:\n{"startTime":1798157280000,"endTime":-1,"icon":{"a":1},"n":3}')).toBe('Details:\n{"startTime":"2026-12-25T00:08Z","endTime":"still open","n":3}');
  });
});
