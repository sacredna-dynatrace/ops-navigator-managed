import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { AppRoot } from "@dynatrace/strato-components/core";
import type { FlowService, ServiceFlowResponse, TrafficMapResponse } from "@opsnav/shared/api-types";
import type { TrafficEdge, TrafficNode } from "@opsnav/shared/trafficMap";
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
    fireEvent.click(details.querySelector(".flow-restart button")!);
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
