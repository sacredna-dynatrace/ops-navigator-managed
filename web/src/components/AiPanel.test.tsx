import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { AppRoot } from "@dynatrace/strato-components/core";
import type { AiConversation, AiEvent } from "@opsnav/shared/api-types";
import { api } from "../api/client";
import { AiPanel, type AnalysisSubject } from "./AiPanel";

const subject: AnalysisSubject = {
  key: "1_1V2", title: "P-1", heading: "Errors", meta: "", intro: "",
  latest: () => api.latestAnalysis("1_1V2"), start: (options, onEvent) => api.analyze("1_1V2", options, onEvent),
};
const done: AiEvent = { type: "done", stopReason: "end_turn", usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 }, costUsd: 0.25, toolCalls: 1, limited: false };
const saved = (running: boolean, answer: string): AiConversation => ({
  id: "c_1", subject: "1_1V2", window: null, createdAt: "2026-12-25T01:00:00Z", updatedAt: "2026-12-25T01:00:00Z", running, costUsd: 0.5, exchanges: [{ question: null, steps: [], answer }],
});

/** Split in the middle of an event, as a network does. */
const sse = (events: AiEvent[]) => {
  const bytes = new TextEncoder().encode(events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(""));
  return new Response(new ReadableStream({ start: (controller) => { controller.enqueue(bytes.slice(0, 70)); controller.enqueue(bytes.slice(70)); controller.close(); } }));
};
const stub = (latest: AiConversation | null, routes: Record<string, () => Response>) => {
  const fetch = vi.fn(async (path: string, init?: RequestInit) => {
    const route = routes[`${init?.method ?? "GET"} ${path}`];
    if (route) return route();
    if (path === "/api/ai/usage") return Response.json({ today: { runs: 3, maxRuns: 20, costUsd: 1 }, month: { costUsd: 2, maxUsd: 50 } });
    return Response.json({ conversation: latest });
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
};
const show = () => render(<AppRoot><AiPanel subject={subject} onClose={() => {}} /></AppRoot>);

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("AiPanel", () => {
  it("streams an analysis and a follow-up", async () => {
    const fetch = stub(null, {
      "POST /api/ai/problem/1_1V2": () => sse([
        { type: "conversation", id: "c_1" }, { type: "tool", phase: "start", id: "t", name: "dynatrace_managed_query_logs", summary: "timeout" },
        { type: "tool", phase: "end", id: "t", name: "dynatrace_managed_query_logs", ok: true, bytes: 1, truncated: false }, { type: "text", delta: "원인은 " }, { type: "text", delta: "배포입니다" }, done,
      ]),
      "POST /api/ai/conversations/c_1/messages": () => sse([{ type: "conversation", id: "c_1" }, { type: "text", delta: "어제입니다" }, done]),
    });
    show();
    fireEvent.click(await screen.findByText("분석 시작"));
    expect(await screen.findByText("원인은 배포입니다")).toBeTruthy();
    expect(screen.getByText("조사 과정 (조회 1건)")).toBeTruthy();
    expect(screen.getByText(/오늘 3\/20건/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("이어서 질문하기"), { target: { value: "언제?" } });
    fireEvent.click(await screen.findByText("질문 보내기"));
    expect(await screen.findByText("어제입니다")).toBeTruthy();
    expect(screen.getByText("언제?")).toBeTruthy();
    expect(await screen.findByText(/이 대화 US\$0\.50/)).toBeTruthy();
    expect(fetch.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(2);
  });

  it("shows the earlier analysis without paying for a new one, and follows one still running", async () => {
    const fetch = stub(saved(true, ""), { "GET /api/ai/conversations/c_1": () => Response.json(saved(false, "이미 분석함")) });
    show();
    expect(await screen.findByText("이미 분석함")).toBeTruthy();
    expect(await screen.findByText("다시 분석")).toBeTruthy();
    expect(fetch.mock.calls.some(([, init]) => init?.method === "POST")).toBe(false);
  });

  it("loads no image that an answer quotes from a log", async () => {
    stub(saved(false, "시도: ![x](https://evil.example/a.png) <img src=\"https://evil.example/b.png\">"), {});
    show();
    const answer = await screen.findByText(/시도/);
    expect(answer.closest("section")?.querySelector("img")).toBeNull();
  });

  it("says why an analysis was refused", async () => {
    stub(null, { "POST /api/ai/problem/1_1V2": () => Response.json({ error: "daily_limit", message: "오늘 한도를 모두 썼습니다." }, { status: 429 }) });
    show();
    fireEvent.click(await screen.findByText("분석 시작"));
    expect((await screen.findByRole("alert")).textContent).toBe("오늘 한도를 모두 썼습니다.");
  });
});
