/**
 * What Claude sees of a tool result (docs/design.md §6.5): the MCP server's text, made shorter and
 * less ambiguous per tool, masked, and at most MAX_RESULT_BYTES.
 *
 * The formats are those of @dynatrace-oss/dynatrace-managed-mcp-server 2.0.0 (docs/managed-api-notes.md §10).
 * A text that does not match passes through unchanged, so a new format costs tokens, not data.
 */
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { maskText } from "@opsnav/shared/mask";
import { isoMinute } from "./time.js";

export const MAX_RESULT_BYTES = 40_000;
const MAX_POINTS = 120;
const MAX_LOG_GROUPS = 50;
const MAX_LOG_LINE = 500;

/** `bytes` is the size before shaping. */
export type ShapedResult = { text: string; isError: boolean; bytes: number; truncated: boolean };

const SHAPERS: Record<string, (text: string) => string> = {
  dynatrace_managed_query_metrics_data: (text) => shapeMetrics(text),
  dynatrace_managed_query_logs: (text) => shapeLogs(text),
  dynatrace_managed_list_events: (text) => shapeEvents(text),
};

/** `keep`: addresses that stay readable (see maskText). */
export const shapeToolResult = (result: CallToolResult, tool = "", keep?: ReadonlySet<string>): ShapedResult => {
  const raw = result.content
    .map((part) => (part.type === "text" ? part.text : `[${part.type} content omitted]`))
    .join("\n");
  const bytes = Buffer.byteLength(raw, "utf8");
  const text = result.isError ? raw : shapeJson((SHAPERS[tool] ?? ((value: string) => value))(withoutNextSteps(raw)));
  return { ...capText(maskText(text, keep)), isError: result.isError === true, bytes };
};

/** Cut at the size cap, saying how much is missing. */
export const capText = (text: string): { text: string; truncated: boolean } => {
  const size = Buffer.byteLength(text, "utf8");
  if (size <= MAX_RESULT_BYTES) return { text, truncated: false };
  // Drop a multi-byte character cut in half.
  const cut = Buffer.from(text, "utf8").subarray(0, MAX_RESULT_BYTES).toString("utf8").replace(/\uFFFD+$/, "");
  return { text: `${cut}\n[truncated: ${size - Buffer.byteLength(cut, "utf8")} bytes omitted]`, truncated: true };
};

/** The server closes every answer with advice for a chat user, UI links included. */
const withoutNextSteps = (text: string): string => {
  const at = text.lastIndexOf("\nNext Steps:");
  return (at < 0 ? text : text.slice(0, at)).trimEnd();
};

const round = (value: number): string => String(Number(value.toPrecision(6)));

/** Epoch milliseconds become UTC minutes, a summary goes first, and a long series is averaged down. */
const shapeMetrics = (text: string): string => text.replace(/^( *)timestamped datapoints: (.*)$/gm, (_line, indent: string, list: string) => {
  const entries = [...list.matchAll(/(\d{13}): ([^,\s]+)/g)].map((match) => ({ at: Number(match[1]), value: match[2] === "null" ? NaN : Number(match[2]) }));
  const points = entries.filter((point) => Number.isFinite(point.value));
  if (points.length === 0) return `${indent}no data points (${entries.length} empty intervals)`;
  const values = points.map((point) => point.value);
  const mean = (list: number[]) => list.reduce((sum, value) => sum + value, 0) / list.length;
  const summary = `${indent}summary: min ${round(Math.min(...values))}, avg ${round(mean(values))}, max ${round(Math.max(...values))}, last ${round(values.at(-1)!)}; ${points.length} points${entries.length > points.length ? `, ${entries.length - points.length} empty intervals` : ""}`;
  const size = Math.ceil(points.length / MAX_POINTS);
  if (size === 1) return `${summary}\n${indent}datapoints (time = end of interval): ${points.map((point) => `${isoMinute(point.at)} ${round(point.value)}`).join(", ")}`;
  const buckets = Array.from({ length: Math.ceil(points.length / size) }, (_, index) => points.slice(index * size, (index + 1) * size));
  return `${summary}\n${indent}datapoints (every ${size} points merged; time = end of the merged interval; avg/max): ${buckets
    .map((bucket) => `${isoMinute(bucket.at(-1)!.at)} ${round(mean(bucket.map((point) => point.value)))}/${round(Math.max(...bucket.map((point) => point.value)))}`).join(", ")}`;
});

/** Lines that differ only in numbers and ids are one message seen many times. */
const patternOf = (content: string): string => content.replace(/[0-9a-f]{8,}(?:-[0-9a-f]{4,})*/gi, "#").replace(/\d+/g, "#").slice(0, 200);

const shapeLogs = (text: string): string => {
  const [head = "", ...parts] = text.split(/^(?=\*\*[^*\n]+\*\* \[[^\]\n]*\]$)/m);
  if (parts.length === 0) return text;
  const groups = new Map<string, { count: number; level: string; times: string[]; body: string }>();
  for (const part of parts) {
    const [first = "", ...rest] = part.trim().split("\n");
    const [, time = "", level = ""] = /^\*\*(.+)\*\* \[(.*)\]$/.exec(first) ?? [];
    const body = rest.map((line) => (line.length > MAX_LOG_LINE ? `${line.slice(0, MAX_LOG_LINE)}…` : line)).slice(0, 12).join("\n");
    const key = `${level}|${patternOf(rest[0] ?? "")}`;
    const group = groups.get(key);
    if (group) { group.count += 1; group.times.push(time); } else groups.set(key, { count: 1, level, times: [time], body });
  }
  const sorted = [...groups.values()].sort((a, b) => b.count - a.count);
  const shown = sorted.slice(0, MAX_LOG_GROUPS);
  return [
    head.trim(),
    `${parts.length} records in ${groups.size} message patterns, most frequent first${sorted.length > shown.length ? ` (${sorted.length - shown.length} patterns omitted)` : ""}; one example each. Times are UTC.`,
    ...shown.map((group) => {
      const times = [...group.times].sort();
      return `${group.count}x [${group.level}] ${times[0]}${group.count > 1 ? ` … ${times.at(-1)}` : ""}\n${group.body}`;
    }),
  ].join("\n\n");
};

/** The server prints event properties as "0=[object Object], …"; get_event_details has the real ones. */
const shapeEvents = (text: string): string => text
  .replace(/Properties: (?:\d+=\[object Object\](?:, )?)+(?: ?\(\+\d+ more\))?/g, "")
  .replace(/^\. startTime: /gm, "  startTime (UTC): ")
  .replace(/\. endTime: /g, ", endTime: ");

const NOISE = new Set(["icon", "sourceSetting", "problemFilters", "softwareTechnologies"]);
const TIME_KEY = /(?:Time|Tms|lastWritten)$/;

const prune = (value: unknown, key = ""): unknown => {
  if (typeof value === "number" && TIME_KEY.test(key)) return value > 1e12 ? isoMinute(value) : value === -1 ? "still open" : value;
  if (Array.isArray(value)) return value.map((item) => prune(item));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).filter(([name]) => !NOISE.has(name)).map(([name, inner]) => [name, prune(inner, name)]));
  }
  return value;
};

/** Details come as one line of JSON: drop what no analysis needs and write its times as UTC minutes. */
const shapeJson = (text: string): string => text.split("\n").map((line) => {
  if (!line.startsWith("{") || !line.endsWith("}")) return line;
  try { return JSON.stringify(prune(JSON.parse(line))); } catch { return line; }
}).join("\n");
