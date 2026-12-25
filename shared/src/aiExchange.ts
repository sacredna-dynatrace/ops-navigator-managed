/**
 * How the events of a run become what the panel shows. Shared, so a stream watched live and a
 * conversation read back later look the same.
 */
import type { AiEvent, AiExchange } from "./api-types.js";

export const newExchange = (question: string | null): AiExchange => ({ question, steps: [], answer: "" });

/** Apply one event to the exchange in progress. Returns a new object; the input is not changed. */
export const applyAiEvent = (exchange: AiExchange, event: AiEvent): AiExchange => {
  switch (event.type) {
    case "text":
      return { ...exchange, answer: exchange.answer + event.delta };
    case "note":
      return { ...exchange, steps: [...exchange.steps, { kind: "note", text: event.text }] };
    case "tool": {
      if (event.phase === "end") {
        return { ...exchange, steps: exchange.steps.map((step) => (step.kind === "tool" && step.id === event.id ? { ...step, ok: event.ok } : step)) };
      }
      // Text written before a tool call was a remark on the way, not the answer.
      const said = exchange.answer.trim();
      return {
        ...exchange,
        steps: [...exchange.steps, ...(said ? [{ kind: "note" as const, text: said }] : []), { kind: "tool", id: event.id, name: event.name, summary: event.summary, ok: null }],
        answer: "",
      };
    }
    default:
      return exchange;
  }
};
