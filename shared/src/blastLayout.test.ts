import { describe, expect, it } from "vitest";
import { buildBlastLayout, RING_CAP, type ServiceInfo } from "./blastLayout.js";
import { entityType, originOf, type EntityRef, type Problem } from "./problem.js";

const ref = (id: string): EntityRef => ({ id, name: id.toLowerCase(), link: null });
const problem = (affected: string[], root: string | null = null): Problem => {
  const rootCause = root ? ref(root) : null;
  const entities = affected.map(ref);
  return {
    problemId: "1_1V2", displayId: "P-1", title: "t", category: "ERROR", impactLevel: "SERVICES", active: false,
    start: "2026-12-24T00:00:00.000Z", end: "2026-12-24T00:05:00.000Z", rootCause, affected: entities, ...originOf(rootCause, entities), link: "x",
  };
};
const service = (id: string, info: Partial<ServiceInfo> = {}): [string, ServiceInfo] =>
  [id, { id, name: id.toLowerCase(), type: "WEB_SERVICE", calledBy: [], frontends: [], runsOn: [], tags: [], ...info }];
const rings = (layout: ReturnType<typeof buildBlastLayout>) => Object.fromEntries(layout.nodes.map((node) => [node.id, node.ring]));

// app → A → B → C, as easyTrade's web application → proxy → services.
const chain = new Map([
  service("SERVICE-A", { frontends: ["APPLICATION-1"] }),
  service("SERVICE-B", { calledBy: ["SERVICE-A"], runsOn: ["HOST-1", "CLOUD_APPLICATION-1"] }),
  service("SERVICE-C", { calledBy: ["SERVICE-B"] }),
]);
const names = new Map([["APPLICATION-1", "My web application"]]);

describe("originOf", () => {
  it("reads the three origins", () => {
    expect(originOf(ref("SERVICE-A"), [ref("SERVICE-B")]).origin).toBe("root");
    expect(originOf(null, [ref("SERVICE-B")])).toMatchObject({ origin: "self", originEntity: { id: "SERVICE-B" } });
    expect(originOf(null, [ref("SERVICE-A"), ref("SERVICE-B")])).toEqual({ origin: "events", originEntity: null });
  });
  it("takes the type from ids whose type has underscores", () => {
    expect(entityType("CLOUD_APPLICATION-6A845402C0C4CDF6")).toBe("CLOUD_APPLICATION");
  });
});

describe("buildBlastLayout", () => {
  it("puts callers of a service around it, applications outermost", () => {
    const layout = buildBlastLayout(problem(["SERVICE-C", "SERVICE-B"], "SERVICE-C"), chain, names);
    expect(rings(layout)).toEqual({ "SERVICE-C": 0, "SERVICE-B": 1, "SERVICE-A": 2, "APPLICATION-1": 3 });
    expect(layout).toMatchObject({ direction: "callers", affectedShown: 1, exposedShown: 2 });
    expect(layout.nodes.find((node) => node.id === "APPLICATION-1")?.name).toBe("My web application");
  });

  it("draws what a web application depends on, since nothing calls it", () => {
    const layout = buildBlastLayout(problem(["APPLICATION-1"]), chain, names);
    expect(layout.direction).toBe("callees");
    expect(rings(layout)).toEqual({ "APPLICATION-1": 0, "SERVICE-A": 1, "SERVICE-B": 2, "SERVICE-C": 3 });
    expect(layout.nodes.slice(1).every((node) => node.downstream)).toBe(true);
  });

  it("starts from the services running on a workload or host", () => {
    for (const id of ["CLOUD_APPLICATION-1", "HOST-1"]) {
      const layout = buildBlastLayout(problem([id]), chain, names);
      expect(rings(layout)).toMatchObject({ [id]: 0, "SERVICE-B": 1, "SERVICE-A": 2, "APPLICATION-1": 3 });
      expect(layout.nodes[1]?.relation).toBe("runs on");
    }
  });

  it("keeps a flagged application in the outer ring when it calls the map, and next to the centre when not", () => {
    const layout = buildBlastLayout(problem(["SERVICE-B", "APPLICATION-1", "APPLICATION-2"], "SERVICE-B"), chain, names);
    expect(rings(layout)).toMatchObject({ "APPLICATION-1": 3, "APPLICATION-2": 1 });
    expect(layout.nodes.find((node) => node.id === "APPLICATION-1")?.affected).toBe(true);
  });

  it("marks a failing dependency the root shares with other flagged services", () => {
    const services = new Map([service("SERVICE-R"), service("SERVICE-X"), service("SERVICE-D", { calledBy: ["SERVICE-R", "SERVICE-X"] })]);
    const layout = buildBlastLayout(problem(["SERVICE-R", "SERVICE-X", "SERVICE-D"], "SERVICE-R"), services, names);
    expect(layout.shared).toEqual([{ id: "SERVICE-D", name: "service-d", callers: 2 }]);
    expect(rings(layout)).toMatchObject({ "SERVICE-D": 1, "SERVICE-X": 2 });
  });

  it("does not link concurrent events", () => {
    const layout = buildBlastLayout(problem(["SERVICE-A", "HOST-1"]), chain, names);
    expect(layout.nodes.map((node) => node.relation)).toEqual(["affected", "event", "event"]);
    expect(layout).toMatchObject({ affectedShown: 0, exposedShown: 0 });
  });

  it("survives services that call each other, and counts what a full ring hides", () => {
    const callers = Array.from({ length: RING_CAP + 3 }, (_, index) => `SERVICE-${index}`);
    const services = new Map([service("SERVICE-R", { calledBy: callers }), ...callers.map((id) => service(id, { calledBy: ["SERVICE-R"] }))]);
    const layout = buildBlastLayout(problem(["SERVICE-R", "SERVICE-16"], "SERVICE-R"), services, names);
    expect(layout.hidden[1]).toBe(3);
    expect(layout.nodes[1]).toMatchObject({ id: "SERVICE-16", affected: true });
  });
});
