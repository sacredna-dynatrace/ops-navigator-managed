import { describe, expect, it } from "vitest";
import type { FlowApp, FlowService } from "./api-types.js";
import { DEFAULT_ALERT, buildServiceFlow, isAlerted, relatedOnly, relatedTo, type FlowRate } from "./serviceFlow.js";

const graph = (calls: Record<string, string[]>) => new Map<string, FlowService>(Object.entries(calls)
  .map(([id, callees]) => [id, { id, name: id, type: "WEB_SERVICE", calls: callees, tags: [], zones: [], health: null, link: null }]));
const app = (...entries: string[]): FlowApp => ({ id: "APPLICATION-1", name: "Shop", entries, link: null });
const rate = (perMinute: number): FlowRate => ({ perMinute, failureRate: 0, p50: null, p95: null });
const depths = (layout: ReturnType<typeof buildServiceFlow>) => Object.fromEntries(layout.nodes.map((node) => [node.id, node.depth]));

describe("buildServiceFlow", () => {
  it("puts a service after the longest chain that reaches it, so every call points right", () => {
    const layout = buildServiceFlow({ kind: "all", apps: [app("web")] }, graph({ web: ["cart", "db"], cart: ["price"], price: ["db"], db: [] }), new Map(), 0);
    expect(depths(layout)).toEqual({ "app:APPLICATION-1": 0, web: 1, cart: 2, price: 3, db: 4 });
    expect(layout.edges.some((edge) => edge.back)).toBe(false);
  });

  it("marks only the call that closes a cycle as pointing back, and draws a cycle nothing calls into", () => {
    const layout = buildServiceFlow({ kind: "all", apps: [] }, graph({ a: ["b"], b: ["a"] }), new Map([["b", rate(5)]]), 0);
    // The busiest member starts the walk.
    expect(depths(layout)).toEqual({ b: 1, a: 2 });
    expect(layout.edges).toEqual([{ source: "b", target: "a", back: false }, { source: "a", target: "b", back: true }]);
  });

  it("keeps services without calls apart, and leaves them out on request", () => {
    const services = graph({ web: ["db"], db: [], batch: [] });
    const layout = buildServiceFlow({ kind: "all", apps: [] }, services, new Map(), 0);
    expect(layout.isolatedCount).toBe(1);
    expect(layout.columnLabels.get(depths(layout).batch!)).toBe("No service calls");
    expect(depths(buildServiceFlow({ kind: "all", apps: [] }, services, new Map(), 0, { isolated: false }))).not.toHaveProperty("batch");
  });

  it("caps a column by red first, then busiest, and says what it left out", () => {
    const layout = buildServiceFlow({ kind: "service", id: "web" }, graph({ web: ["idle", "busy", "red"], idle: [], busy: [], red: [] }), new Map([["busy", rate(9)]]), 2, { alerted: new Set(["red"]) });
    expect(layout.nodes.map((node) => node.id).sort()).toEqual(["busy", "red", "web"]);
    expect(layout.hidden[2]).toBe(1);
    expect(layout.nodes.find((node) => node.id === "web")?.hiddenCalls).toBe(1);
  });

  it("marks a start that is not among the services", () => {
    expect(buildServiceFlow({ kind: "service", id: "gone" }, graph({}), new Map(), 0).nodes).toMatchObject([{ id: "gone", unknown: true }]);
  });
});

describe("relatedTo", () => {
  const layout = buildServiceFlow({ kind: "all", apps: [] }, graph({ web: ["cart"], cart: ["db"], admin: ["db"], db: [] }), new Map(), 0);
  it("keeps every path through a service and drops the rest", () => {
    expect(relatedOnly(layout, "cart").nodes.map((node) => node.id)).toEqual(["web", "cart", "db"]);
    expect(relatedTo(layout, new Set(["cart", "admin"])).nodes).toHaveLength(4);
  });
});

describe("isAlerted", () => {
  const health: FlowRate = { perMinute: 10, failureRate: 5, p50: 600_000, p95: 900_000 };
  it("compares each rule with its own figure, response times in ms against microseconds", () => {
    expect(isAlerted(DEFAULT_ALERT, health, false)).toBe(true);
    expect(isAlerted({ ...DEFAULT_ALERT, kind: "median" }, health, false)).toBe(true);
    expect(isAlerted({ ...DEFAULT_ALERT, kind: "slow" }, health, false)).toBe(false);
  });
  it("never calls a service without requests failing, but still shows its problem", () => {
    expect(isAlerted(DEFAULT_ALERT, { ...health, perMinute: 0, failureRate: 100 }, true)).toBe(false);
    expect(isAlerted({ ...DEFAULT_ALERT, kind: "problem" }, undefined, true)).toBe(true);
  });
});
