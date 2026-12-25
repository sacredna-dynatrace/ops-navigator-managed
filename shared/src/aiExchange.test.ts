import { describe, expect, it } from "vitest";
import type { AiEvent } from "./api-types.js";
import { applyAiEvent, newExchange } from "./aiExchange.js";

describe("applyAiEvent", () => {
  it("keeps remarks before a tool call out of the answer", () => {
    const events: AiEvent[] = [
      { type: "text", delta: "Let me " }, { type: "text", delta: "look." },
      { type: "tool", phase: "start", id: "a", name: "x", summary: "s" },
      { type: "tool", phase: "start", id: "b", name: "y", summary: "t" },
      { type: "tool", phase: "end", id: "a", name: "x", ok: true, bytes: 1, truncated: false },
      { type: "note", text: "Checking the caller" },
      { type: "text", delta: "## 결론" },
    ];
    expect(events.reduce(applyAiEvent, newExchange(null))).toEqual({
      question: null,
      steps: [
        { kind: "note", text: "Let me look." },
        { kind: "tool", id: "a", name: "x", summary: "s", ok: true },
        { kind: "tool", id: "b", name: "y", summary: "t", ok: null },
        { kind: "note", text: "Checking the caller" },
      ],
      answer: "## 결론",
    });
  });
});
