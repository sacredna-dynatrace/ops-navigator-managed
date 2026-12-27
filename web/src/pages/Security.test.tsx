import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { AppRoot } from "@dynatrace/strato-components/core";
import type { LifecycleResponse, SecFinding, SecurityResponse, Triage, TriageChange } from "@opsnav/shared/security";
import { Security } from "./Security";

const finding = (key: string, over: Partial<SecFinding> = {}): SecFinding => ({
  key, kind: "ssh_fail", category: "logon", severity: "high", title: "SSH 로그온 실패", subject: "외부 IP 2개", group: "gke", hosts: [{ name: "node-1", link: "https://managed.example.com/h" }], source: "sshd.service",
  count: 2895, external: true, ips: [{ name: "8.8.8.8", count: 9 }], ipCount: 98, accounts: [{ name: "root", count: 905 }], accountCount: 1, paths: [], pathCount: 0, statuses: [],
  first: "2026-12-26T04:00:00.000Z", last: "2026-12-26T09:00:00.000Z", samples: [{ at: "2026-12-26T09:00:00.000Z", host: "node-1", line: "Invalid user a from 8.8.8.8 port 1" }], why: "why", action: "act", ...over,
});
const LOW = finding("probe", { kind: "probe_path", category: "web", severity: "low", title: "민감 파일 탐색", group: "" });

const DOTNET = finding("net8", {
  kind: "lifecycle_software", category: "lifecycle", title: "지원이 끝난 S/W", subject: ".NET 8", group: "", source: "OneAgent 기술 감지", count: 3, ips: [], ipCount: 0, accounts: [], accountCount: 0,
  first: "", last: "2026-11-11T00:00:00.000Z", samples: [{ at: "", host: "node-1", line: "8.0.18 · BrokerService.dll" }],
  lifecycle: { unit: "process", eos: "2026-11-10", daysLeft: -46, versions: [{ name: "8.0.18", count: 1 }] },
});
const LIFECYCLE: LifecycleResponse = {
  from: "", to: "", findings: [], stats: { processes: 144, hosts: 3, excluded: 1 }, truncated: [],
  reference: { source: "endoflife.date", asOf: "2026-12-26", failed: [], error: null, refreshing: false, canRefresh: true },
};

const analyses: Record<string, string>[] = [];
const open = (data: Partial<SecurityResponse> = {}, triage: Record<string, Triage> = {}, url = "/security", lifecycle: LifecycleResponse | Response = LIFECYCLE) => {
  const saved: { key: string; status: string; note: string }[] = [];
  vi.stubGlobal("fetch", vi.fn(async (path: string, init?: RequestInit) => {
    if (path === "/api/config") return Response.json({ aiEnabled: true, aiOffReason: null });
    if (path === "/api/ai/usage") return Response.json({ today: { runs: 0, maxRuns: 20, costUsd: 0 }, month: { costUsd: 0, maxUsd: 50 } });
    if (path.startsWith("/api/ai/security?")) return Response.json({ conversation: null });
    if (path === "/api/ai/security") {
      analyses.push(JSON.parse(String(init?.body)) as Record<string, string>);
      return new Response('event: text\ndata: {"type":"text","delta":"## 판정"}\n\nevent: done\ndata: {"type":"done","stopReason":"end_turn","usage":{"input":1,"cacheRead":0,"cacheWrite":0,"output":1},"costUsd":0.01,"toolCalls":0,"limited":false}\n\n');
    }
    if (path === "/api/security/lifecycle/refresh") return Response.json({ ...LIFECYCLE.reference, error: "fetch failed" });
    if (path === "/api/security/lifecycle") return lifecycle instanceof Response ? lifecycle.clone() : Response.json(lifecycle);
    if (init?.method === "POST") {
      const body = JSON.parse(String(init.body)) as { key: string; status: Triage["status"]; note: string };
      saved.push(body);
      return Response.json({ status: body.status, note: body.note, previous: "new", by: "kim", at: "2026-12-26T10:00:00.000Z" } satisfies TriageChange);
    }
    if (path.startsWith("/api/security/signals?")) return Response.json({ from: "", to: "", findings: [finding("ssh"), LOW], scans: [], failed: [], truncated: [], ...data } satisfies SecurityResponse);
    return Response.json(path.includes("/history") ? { changes: [], truncated: [] } : { triage, truncated: [] });
  }));
  render(<AppRoot><MemoryRouter initialEntries={[url]}><Security /></MemoryRouter></AppRoot>);
  return saved;
};
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("Security", () => {
  it("counts the open work per category and keeps the low ones out of the list until asked", async () => {
    open();
    await waitFor(() => expect(screen.getByRole("button", { name: /로그온 실패·특권 로그온/ }).textContent).toContain("1미처리높음 1"));
    expect(screen.getByRole("button", { name: /웹 공격 시도/ }).textContent).toContain("0미처리높음 0 · 중간 0낮음 1");
    fireEvent.click(screen.getByRole("button", { name: /웹 공격 시도/ }));
    expect(await screen.findByText(/'낮음' 1건은 '낮음 포함'에서 보입니다/)).toBeTruthy();
  });

  it("opens the signal in the address, and saves its state with the note", async () => {
    const saved = open({}, {}, "/security?finding=ssh");
    const details = await screen.findByLabelText("신호 상세");
    expect(details.textContent).toContain("8.8.8.8 (9) 외 97개");
    expect(details.textContent).toContain("Invalid user a from 8.8.8.8 port 1");
    fireEvent.change(screen.getByLabelText("처리 메모"), { target: { value: "방화벽 요청" } });
    fireEvent.click(screen.getByRole("button", { name: "조치 완료" }));
    await waitFor(() => expect(screen.getByRole("button", { name: /로그온 실패·특권 로그온/ }).textContent).toContain("모두 처리됨"));
    expect(saved).toEqual([{ key: "ssh", status: "done", note: "방화벽 요청" }]);
    // It leaves the list of open signals; its details stay.
    expect(screen.getByLabelText("신호 상세")).toBeTruthy();
  });

  it("opens a closed signal again when it was seen after that", async () => {
    open({}, { ssh: { status: "done", note: "", by: "kim", at: "2026-12-26T08:00:00.000Z" } }, "/security?finding=ssh");
    expect((await screen.findAllByText("다시 발생")).length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: /로그온 실패·특권 로그온/ }).textContent).toContain("1미처리");
  });

  it("shows software past its end of support with its date, versions and processes", async () => {
    open({}, {}, "/security?finding=net8", { ...LIFECYCLE, findings: [DOTNET] });
    const details = await screen.findByLabelText("신호 상세");
    expect(details.textContent).toContain(".NET 8 · 프로세스 3개");
    expect(details.textContent).toContain("2026-11-10 (46일 지남)");
    expect(details.textContent).toContain("8.0.18 · BrokerService.dll");
    fireEvent.click(screen.getByRole("button", { name: /S\/W 수명주기.*현재 기준/ }));
    expect(await screen.findByText("지원 종료일", { selector: "[role=columnheader] *, th *" })).toBeTruthy();
  });

  it("asks Claude about the entry over the window it was read from", async () => {
    open({ from: "2026-12-26T04:00:00.000Z", to: "2026-12-26T10:00:00.000Z" }, {}, "/security?finding=ssh");
    const start = await screen.findByRole("button", { name: "Claude로 분석" });
    await waitFor(() => expect(start.hasAttribute("disabled")).toBe(false));
    fireEvent.click(start);
    const run = await screen.findByRole("button", { name: "분석 시작" });
    await waitFor(() => expect(run.hasAttribute("disabled")).toBe(false));
    fireEvent.click(run);
    expect(await screen.findByText("판정")).toBeTruthy();
    expect(analyses).toMatchObject([{ key: "ssh", from: "2026-12-26T04:00:00.000Z", to: "2026-12-26T10:00:00.000Z", language: "ko" }]);
  });

  it("keeps the log signals when the software cannot be read, and says so", async () => {
    open({}, {}, "/security", Response.json({ message: "502 from Managed" }, { status: 502 }));
    expect(await screen.findByText(/실행 중인 S\/W를 읽지 못했습니다: 502 from Managed/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /로그온 실패·특권 로그온/ }).textContent).toContain("1미처리");
  });

  it("says why new end-of-support dates did not come", async () => {
    open();
    fireEvent.click(await screen.findByRole("button", { name: "종료일 새로 받기" }));
    expect(await screen.findByText(/종료일을 새로 받지 못했습니다: fetch failed/)).toBeTruthy();
  });

  it("says what is missing", async () => {
    open({
      failed: [{ part: "sudo", message: "403" }], truncated: [{ kind: "SSH 로그온 실패", count: 20_000, cap: 20_000 }],
      scans: [{ part: "SSH 로그온 실패", lines: 20_000, total: 50_000, readFrom: "2026-12-26T08:00:00.000Z" }, { part: "웹 공격", lines: 5, total: 9, readFrom: null }],
    });
    expect(await screen.findByText(/읽지 못한 로그: sudo \(403\)/)).toBeTruthy();
    expect(screen.getByText(/SSH 로그온 실패 20,000\/50,000줄/)).toBeTruthy();
    expect(screen.getByText(/돌려주지 않았습니다: 웹 공격 5\/9줄/)).toBeTruthy();
  });
});
