/**
 * What Claude sees of a tool result (docs/design.md §6.5): text only, masked, and at most
 * MAX_RESULT_BYTES. Per-tool shaping (downsampled metrics, grouped log lines) comes in Step 1.
 */
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { maskText } from "@opsnav/shared/mask";

export const MAX_RESULT_BYTES = 40_000;

export type ShapedResult = { text: string; isError: boolean; bytes: number; truncated: boolean };

export const shapeToolResult = (result: CallToolResult): ShapedResult => {
  const text = result.content
    .map((part) => (part.type === "text" ? part.text : `[${part.type} content omitted]`))
    .join("\n");
  const bytes = Buffer.byteLength(text, "utf8");
  const masked = maskText(text);
  const truncated = Buffer.byteLength(masked, "utf8") > MAX_RESULT_BYTES;
  const cut = truncated ? truncateUtf8(masked, MAX_RESULT_BYTES) : masked;
  return {
    text: truncated ? `${cut}\n[truncated: ${bytes - Buffer.byteLength(cut, "utf8")} bytes omitted]` : cut,
    isError: result.isError === true,
    bytes,
    truncated,
  };
};

const truncateUtf8 = (text: string, maxBytes: number): string => {
  const buffer = Buffer.from(text, "utf8").subarray(0, maxBytes);
  // Drop a multi-byte character cut in half.
  return buffer.toString("utf8").replace(/\uFFFD+$/, "");
};
