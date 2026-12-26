import { describe, expect, it } from "vitest";
import type { Tool } from "@modelcontextprotocol/sdk/types.js";
import { ALLOWED_TOOLS, MCP_PREFIX, missingTools, toolsFor } from "./registry.js";
import { MAX_RESULT_BYTES, shapeToolResult } from "./shape.js";

const tool = (name: string): Tool => ({ name, inputSchema: { type: "object" } });

describe("registry", () => {
  it("offers a feature only its allowed tools, sorted", () => {
    const available = [tool(`${MCP_PREFIX}query_logs`), tool(`${MCP_PREFIX}list_slos`), tool(`${MCP_PREFIX}get_problem_details`)];
    expect(toolsFor("problem", available).map((t) => t.name)).toEqual([`${MCP_PREFIX}get_problem_details`, `${MCP_PREFIX}query_logs`]);
    expect(toolsFor("security", [...available, tool(`${MCP_PREFIX}list_security_problems`)]).map((t) => t.name)).toContain(`${MCP_PREFIX}list_security_problems`);
    expect(toolsFor("node", [tool(`${MCP_PREFIX}list_security_problems`)])).toEqual([]);
  });

  it("lists allowed tools the server lacks", () => {
    const all = [...new Set(Object.values(ALLOWED_TOOLS).flat())];
    expect(missingTools(all)).toEqual([]);
    expect(missingTools(all.filter((name) => !name.endsWith("query_logs")))).toEqual([`${MCP_PREFIX}query_logs`]);
  });
});

describe("shapeToolResult", () => {
  it("masks addresses", () => {
    const shaped = shapeToolResult({ content: [{ type: "text", text: "client 10.0.0.7 failed" }] });
    expect(shaped.text).toBe("client [IP] failed");
    expect(shaped.truncated).toBe(false);
  });

  it("cuts a large result and says how much was left out", () => {
    const shaped = shapeToolResult({ content: [{ type: "text", text: "가".repeat(MAX_RESULT_BYTES) }] });
    expect(shaped.truncated).toBe(true);
    expect(shaped.text).toMatch(/\[truncated: \d+ bytes omitted\]$/);
    expect(Buffer.byteLength(shaped.text, "utf8")).toBeLessThan(MAX_RESULT_BYTES + 100);
  });

  it("keeps the error flag", () => {
    expect(shapeToolResult({ content: [{ type: "text", text: "403" }], isError: true }).isError).toBe(true);
  });
});
