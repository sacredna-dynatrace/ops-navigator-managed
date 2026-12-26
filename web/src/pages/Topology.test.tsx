import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { AppRoot } from "@dynatrace/strato-components/core";
import type { FlowService, InfraMapResponse, ServiceFlowResponse, TrafficMapResponse } from "@opsnav/shared/api-types";
import type { TrafficEdge, TrafficNode } from "@opsnav/shared/trafficMap";
import type { InfraServer, InfraWorkload } from "@opsnav/shared/infraMap";
import { Topology } from "./Topology";

const service = (id: string, name: string, calls: string[], failureRate = 0): FlowService => ({
  id, name, type: "WEB_SERVICE", calls, tags: [], zones: [], health: { requests: 1200, failureRate, p50: 1000, p95: 20_000 }, link: `https://managed.example.com/${id}`,
});
const FLOW: ServiceFlowResponse = {
  from: "2026-12-25T11:00:00.000Z", to: "2026-12-25T13:00:00.000Z",
  services: [service("SERVICE-1", "Frontend", ["SERVICE-2"]), service("SERVICE-2", "Login", [], 80), service("SERVICE-3", "Batch", [])],
  apps: [{ id: "APPLICATION-1", name: "Shop", entries: ["SERVICE-1"], link: null }],
  problemIds: ["APPLICATION-1"], failed: [], truncated: [],
};
const stubApi = (flow: Partial<ServiceFlowResponse> | Response) => vi.stubGlobal("fetch", vi.fn(async (path: string) =>
  path.startsWith("/api/topology/flow?") ? (flow instanceof Response ? flow : Response.json({ ...FLOW, ...flow })) : Response.json({ zones: [], truncated: [] })));
const show = (url = "/topology?view=flow") => render(<AppRoot><MemoryRouter initialEntries={[url]}><Topology /></MemoryRouter></AppRoot>);
/** The overview waits for a measured width, which jsdom does not give; "Fit to width" draws without one. */
const nodes = async () => {
  fireEvent.click((await screen.findAllByText("Fit to width"))[0]!);
  return [...document.querySelectorAll(".flow-node")].map((node) => node.querySelector(".flow-name")!.textContent);
};

beforeEach(() => window.localStorage.clear());
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("Topology, service flow", () => {
  it("draws applications and services, and marks the failing one", async () => {
    stubApi({});
    show();
    expect(await nodes()).toEqual(["Shop", "Frontend", "Login", "Batch"]);
    expect([...document.querySelectorAll(".flow-node.is-failing .flow-name")].map((name) => name.textContent)).toEqual(["Login"]);
  });

  it("shows a selected service's rate from the answer's own window, and who calls it", async () => {
    stubApi({});
    show();
    await nodes();
    fireEvent.click([...document.querySelectorAll(".flow-node")][2]!);
    const details = await screen.findByLabelText("Login details");
    // 1,200 requests over the two hours.
    expect(details.textContent).toContain("10.0/min · 80% failed");
    expect(details.textContent).toContain("Called by, in this flow (1)Frontend");
    expect(details.querySelector("a")?.getAttribute("href")).toBe("https://managed.example.com/SERVICE-2");
  });

  it("asks Claude about the selected service, with the timeframe and the rule that draws it red", async () => {
    const posted: unknown[] = [];
    const window = { from: "2026-12-25T09:00:00.000Z", to: "2026-12-25T10:00:00.000Z" };
    vi.stubGlobal("fetch", vi.fn(async (path: string, init?: RequestInit) => {
      if (init?.method === "POST") { posted.push([path, JSON.parse(String(init.body))]); return Response.json({ message: "한도" }, { status: 429 }); }
      if (path.startsWith("/api/topology/flow?")) return Response.json(FLOW);
      if (path === "/api/ai/usage") return Response.json({ today: { runs: 1, maxRuns: 20, costUsd: 0 }, month: { costUsd: 1, maxUsd: 50 } });
      if (path === "/api/config") return Response.json({ aiEnabled: true, aiOffReason: null });
      if (path === "/api/ai/node/SERVICE-2") return Response.json({ conversation: { id: "c_1", subject: "SERVICE-2", window, createdAt: window.to, updatedAt: window.to, running: false, costUsd: 0.2, exchanges: [{ question: null, steps: [], answer: "이전 분석" }] } });
      return Response.json({ zones: [], truncated: [] });
    }));
    show();
    await nodes();
    fireEvent.click([...document.querySelectorAll(".flow-node")][2]!);
    const button = await waitFor(() => { const found = screen.getByText("Claude로 분석").closest("button")!; expect(found.disabled).toBe(false); return found; });
    fireEvent.click(button);
    // The last analysis is shown with the timeframe it was about, which is not the screen's.
    expect(await screen.findByText("이전 분석")).toBeTruthy();
    expect(screen.getByText(/분석한 구간/)).toBeTruthy();
    fireEvent.click(await screen.findByText("다시 분석"));
    expect((await screen.findByText("한도")).getAttribute("role")).toBe("alert");
    expect(posted).toEqual([["/api/ai/node/SERVICE-2", expect.objectContaining({ from: FLOW.from, to: FLOW.to, flag: "failing (≥5% failed)" })]]);
  });

  it("starts from the service in the address", async () => {
    stubApi({});
    show("/topology?view=flow&service=SERVICE-2");
    expect(await nodes()).toEqual(["Login"]);
  });

  it("says which part is missing or cut", async () => {
    stubApi({ failed: [{ part: "Service health", message: "no metrics.read" }], truncated: [{ kind: "services", count: 5000, cap: 5000 }] });
    show();
    expect((await screen.findByRole("alert")).textContent).toContain("Service health: no metrics.read");
    expect(await screen.findByText(/services: first 5,000/)).toBeTruthy();
  });

  it("says so when the call graph cannot be read", async () => {
    stubApi(Response.json({ message: "entities unavailable" }, { status: 502 }));
    show();
    expect(await screen.findByText("The service call graph could not be read.")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain("entities unavailable");
  });
});

describe("Topology, traffic map", () => {
  const node = (id: string, kind: TrafficNode["kind"], over: Partial<TrafficNode> = {}): TrafficNode => ({ id, name: id, kind, subtitle: "", value: 5, unit: "req/min", problems: 0, link: null, tags: [], zones: [], ...over });
  const edge = (source: string, target: string, perMinute: number | null): TrafficEdge => ({ id: `${source}>${target}`, source, target, kind: "hosting", perMinute, failures: 0 });
  const MAP: TrafficMapResponse = {
    from: FLOW.from, to: FLOW.to, failed: [], truncated: [], emptyWorkloads: 30, openProblems: 2, offMap: [{ displayId: "P-7", types: ["kubernetes cluster"] }],
    nodes: [node("Shop", "rum"), node("Login", "service", { problems: 1, service: { requests: 600, failureRate: 2.5, p50: 1000, p95: 9000 } }), node("backend", "paas", { unit: "pods", value: 1, workload: { pods: 1, podsDesired: 2, cpu: 3, memory: 2048 } }), node("node-1", "infrastructure", { unit: "% CPU", value: null })],
    edges: [{ ...edge("Shop", "Login", null), kind: "call" }, edge("Login", "backend", 5), edge("backend", "node-1", null)],
  };
  const stub = (map: Partial<TrafficMapResponse>) => vi.stubGlobal("fetch", vi.fn(async (path: string) => Response.json(path.startsWith("/api/topology/traffic?") ? { ...MAP, ...map } : path.startsWith("/api/topology/flow?") ? FLOW : { zones: [], truncated: [] })));

  it("opens first, and reads only its own data", async () => {
    stub({});
    show("/topology");
    expect(await nodes()).toEqual(["Shop", "Login", "backend", "node-1"]);
    expect(document.querySelector(".metric-strip")?.textContent).toContain("Services1 / 1");
    expect(document.body.textContent).toContain("30 Kubernetes workloads without a pod are not shown");
    expect(screen.getByText("P-7").getAttribute("href")).toBe("/blast-radius?problem=P-7");
    expect(vi.mocked(fetch).mock.calls.some(([path]) => String(path).includes("/flow"))).toBe(false);
  });

  it("shows a node's figures and connections, and opens the service flow from it", async () => {
    stub({});
    show("/topology");
    await nodes();
    fireEvent.click([...document.querySelectorAll(".flow-node")][1]!);
    const details = await screen.findByLabelText("Login details");
    expect(details.textContent).toContain("Failure rate2.50%");
    expect(details.textContent).toContain("Shopcalled by");
    expect(details.textContent).toContain("backend5.00 req/min");
    fireEvent.click(screen.getAllByText("Show the service flow from here")[0]!);
    expect(await screen.findByText("TOPOLOGY / SERVICE FLOW")).toBeTruthy();
  });

  it("draws the animated map with a band only where the rate is known", async () => {
    stub({});
    show("/topology");
    fireEvent.click((await screen.findAllByText("Top N"))[0]!);
    expect(document.querySelectorAll(".topology-node")).toHaveLength(4);
    expect([...document.querySelectorAll(".topology-band title")].map((title) => title.textContent)).toEqual(["Login → backend: 5.00 req/min · 0.00% failed"]);
  });
});

describe("Topology, infra map", () => {
  const server = (id: string, over: Partial<InfraServer> = {}): InfraServer => ({ id, kind: "host", name: id, hostName: null, isNode: false, cluster: null, hostGroup: null, os: "LINUX", cores: 4, memoryBytes: 2 ** 34, monitoringMode: "FULL_STACK", cpu: 10, memory: 20, disk: 30, problems: 0, link: null, services: [], tags: [], zones: [], ...over });
  const workload = (id: string, on: string, over: Partial<InfraWorkload> = {}): InfraWorkload => ({ id, name: id, namespace: "shop", kind: "KUBERNETES_DEPLOYMENT", cluster: "gke", cpu: null, memory: 50, desired: 1, missing: 0, problems: 0, link: null, containers: [], servers: [{ id: on, pods: 1 }], services: [], tags: [], zones: [], ...over });
  const INFRA: InfraMapResponse = {
    from: FLOW.from, to: FLOW.to, failed: [], truncated: [], emptyWorkloads: 3, serviceNames: { "SERVICE-1": "Frontend" },
    servers: [server("node-1", { isNode: true, cluster: "gke", cpu: 95, services: ["SERVICE-1"] }), server("node-2", { isNode: true, cluster: "gke" }), server("vm-1")],
    workloads: [workload("backend", "node-1", { containers: [{ name: "app", cpuUsed: 20, cpuLimit: null, cpuPercent: 0.5, memoryUsed: 2 ** 29, memoryLimit: 2 ** 30, memoryPercent: 50 }] }), workload("worker", "node-2")],
    processGroups: [{ id: "PG-1", name: "MSSQL", technologies: ["MICROSOFT_SQL_SERVER"], places: [{ server: "vm-1", cpu: 3, memory: 9, processes: [{ id: "P-1", link: null }] }], problems: 0, link: null, services: [], tags: [], zones: [] }],
  };
  const TRAFFIC: TrafficMapResponse = { from: FLOW.from, to: FLOW.to, failed: [], truncated: [], emptyWorkloads: 0, openProblems: 0, offMap: [], edges: [], nodes: [{ id: "backend", name: "backend", kind: "paas", subtitle: "", value: 1, unit: "pods", problems: 0, link: null, tags: [], zones: [] }] };
  const open = async (url: string, infra: Partial<InfraMapResponse> | Response = {}) => {
    vi.stubGlobal("fetch", vi.fn(async (path: string) => (path.startsWith("/api/topology/infra?") ? (infra instanceof Response ? infra : Response.json({ ...INFRA, ...infra })) : Response.json(path.startsWith("/api/topology/traffic?") ? TRAFFIC : path.startsWith("/api/topology/flow?") ? FLOW : { zones: [], truncated: [] }))));
    show(url);
  };

  it("opens on the server in the address, with what runs on it, and leads on to a workload and back", async () => {
    await open("/topology?view=infra&select=node-1");
    const details = await screen.findByLabelText("node-1 details");
    expect(details.textContent).toContain("CPU95%");
    expect(details.textContent).toContain("Workloads (1)backend");
    expect(details.textContent).toContain("Services (1)Frontend");
    expect(document.body.textContent).toContain("3 in total, 2 of them Kubernetes nodes grouped by cluster · 1 with CPU ≥ 80%");
    expect(vi.mocked(fetch).mock.calls.some(([path]) => /\/(flow|traffic)/.test(String(path)))).toBe(false);
    fireEvent.click(screen.getByTitle("Show this workload"));
    const next = await screen.findByLabelText("backend details");
    expect(next.textContent).toContain("Memory 512 MiB of 1.0 GiB (50%)");
    // A container without a limit has no percentage of it.
    expect(next.textContent).toContain("CPU 20 mCPU, no limit");
    expect(document.body.textContent).toContain("2 workloads in 1 cluster · 3 without a pod, not shown");
    fireEvent.click(screen.getByTitle("Show this server"));
    expect(await screen.findByLabelText("node-1 details")).toBeTruthy();
  });

  it("narrows the other layers to the selected server", async () => {
    await open("/topology?view=infra&select=node-2");
    await screen.findByLabelText("node-2 details");
    fireEvent.click(screen.getAllByText("Kubernetes")[0]!);
    expect(document.body.textContent).toContain("Workloads on node-2 · 1 workload");
  });

  it("is reached from the traffic map with the node selected", async () => {
    await open("/topology");
    await nodes();
    fireEvent.click(document.querySelector(".flow-node")!);
    fireEvent.click((await screen.findAllByText("Show in the infra map"))[0]!);
    expect(await screen.findByLabelText("backend details")).toBeTruthy();
    expect(screen.getByText("TOPOLOGY / INFRA MAP")).toBeTruthy();
  });

  it("says what is missing, and when nothing could be read", async () => {
    await open("/topology?view=infra", { failed: [{ part: "Pods", message: "nope" }], truncated: [{ kind: "processes", count: 20000, cap: 20000 }] });
    expect((await screen.findByRole("alert")).textContent).toContain("Pods: nope");
    expect(screen.getByText(/processes: first 20,000/)).toBeTruthy();
    cleanup();
    await open("/topology?view=infra", Response.json({ message: "entities unavailable" }, { status: 502 }));
    expect(await screen.findByText("The infra map could not be read.")).toBeTruthy();
  });
});
