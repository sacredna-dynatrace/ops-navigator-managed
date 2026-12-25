import { describe, expect, it } from "vitest";
import type { Problem } from "./problem.js";
import { EXTERNAL_CALLERS_ID, buildTrafficMap, formatNodeValue, pickServices, trafficLayout, type TrafficInput } from "./trafficMap.js";

const APP = "APPLICATION-1", WWW = "SERVICE-1", LOGIN = "SERVICE-2", ORDER = "SERVICE-3", BATCH = "SERVICE-4";
const K8S = "CLOUD_APPLICATION-1", IDLE = "CLOUD_APPLICATION-2", PG_K8S = "PROCESS_GROUP-1", PG_A = "PROCESS_GROUP-2", PG_B = "PROCESS_GROUP-3", NODE = "HOST-1", VM = "HOST-2";
const service = (id: string, over: Partial<TrafficInput["services"][number]> = {}) => ({ id, name: id, type: "WEB_SERVICE", calledBy: [], frontends: [], runsOn: [], tags: [], zones: [], ...over });
const problem = (displayId: string, ...ids: string[]) => ({ displayId, rootCause: null, affected: ids.map((id) => ({ id, name: id, link: null })) }) as unknown as Problem;
const health = (requests: number, failureRate = 0) => ({ requests, failureRate, p50: null, p95: null });
const input = (over: Partial<TrafficInput> = {}): TrafficInput => ({
  minutes: 60, appNames: new Map([[APP, "Shop"]]),
  services: [
    // A Kubernetes service names its process group as well as its workload.
    service(WWW, { frontends: [APP], runsOn: [K8S, PG_K8S, NODE], zones: ["shop"] }),
    service(LOGIN, { calledBy: [WWW], runsOn: [PG_A, PG_B, VM] }),
    service(ORDER, { runsOn: [PG_A, VM], tags: ["team:a"] }),
    service(BATCH, { type: "BACKGROUND_ACTIVITY", runsOn: [PG_A] }),
  ],
  workloads: [{ id: K8S, name: "www", namespace: "shop", processGroups: [PG_K8S] }, { id: IDLE, name: "gpu", namespace: "kube-system", processGroups: [] }],
  processGroups: [{ id: PG_K8S, name: "nginx", hosts: [NODE], processes: ["PROCESS_GROUP_INSTANCE-1"] }, { id: PG_A, name: "java", hosts: [VM], processes: ["PROCESS_GROUP_INSTANCE-2", "PROCESS_GROUP_INSTANCE-3"] }, { id: PG_B, name: "node", hosts: [VM], processes: [] }],
  hosts: [{ id: NODE, name: "node", monitoringMode: "FULL_STACK" }, { id: VM, name: "vm", monitoringMode: "FULL_STACK" }],
  serviceHealth: new Map([[WWW, health(600)], [LOGIN, health(120)], [ORDER, health(60, 50)], [BATCH, health(60)]]),
  appHealth: new Map(), workloadHealth: new Map([[K8S, { pods: 2, podsDesired: 2, cpu: 1, memory: 1 }]]), hostHealth: new Map(),
  problems: [], linkOf: () => null, ...over,
});
const edge = (map: ReturnType<typeof buildTrafficMap>, source: string, target: string) => map.edges.find((candidate) => candidate.source === source && candidate.target === target);

describe("buildTrafficMap", () => {
  it("places a service on its workload, or on its process groups outside Kubernetes", () => {
    const map = buildTrafficMap(input());
    expect(edge(map, WWW, K8S)).toBeTruthy();
    expect(map.nodes.some((node) => node.id === PG_K8S)).toBe(false);
    expect(edge(map, K8S, NODE)).toBeTruthy();
    expect(edge(map, LOGIN, PG_A)).toBeTruthy();
    expect(edge(map, PG_A, VM)).toBeTruthy();
    // The way to the host goes through the process group, not around it.
    expect(edge(map, LOGIN, VM)).toBeUndefined();
  });

  it("puts a rate on a line only when it is the service's own", () => {
    const map = buildTrafficMap(input());
    expect(edge(map, WWW, K8S)?.perMinute).toBe(10);
    // Two places: the split is not known. An application's share is never known.
    expect(edge(map, LOGIN, PG_A)?.perMinute).toBeNull();
    expect(edge(map, APP, WWW)?.perMinute).toBeNull();
  });

  it("has outside callers for services nothing monitored calls, but not for work a service starts itself", () => {
    const map = buildTrafficMap(input());
    expect(map.edges.filter((candidate) => candidate.source === EXTERNAL_CALLERS_ID)).toMatchObject([{ target: ORDER, perMinute: 1, failures: 0.5 }]);
  });

  it("leaves out workloads without a pod, unless a problem names one or the pods are not known", () => {
    const drawn = (over: Partial<TrafficInput>) => { const map = buildTrafficMap(input(over)); return [map.nodes.some((node) => node.id === IDLE), map.emptyWorkloads]; };
    expect(drawn({})).toEqual([false, 1]);
    expect(drawn({ problems: [problem("P-1", IDLE)] })).toEqual([true, 0]);
    expect(drawn({ workloadHealth: null })).toEqual([true, 0]);
  });

  it("counts a process's problem on its group, and lists problems it cannot draw", () => {
    const map = buildTrafficMap(input({ problems: [problem("P-1", "PROCESS_GROUP_INSTANCE-2", "PROCESS_GROUP_INSTANCE-3"), problem("P-2", "KUBERNETES_CLUSTER-1")] }));
    expect(map.nodes.find((node) => node.id === PG_A)?.problems).toBe(1);
    expect(map.offMap).toEqual([{ displayId: "P-2", types: ["kubernetes cluster"] }]);
  });

  it("does not show missing data as zero", () => {
    const node = buildTrafficMap(input()).nodes.find(({ id }) => id === VM)!;
    expect(formatNodeValue(node)).toBe("no data");
  });
});

describe("trafficLayout", () => {
  const map = buildTrafficMap(input());
  const ids = (options: Parameters<typeof trafficLayout>[2]) => trafficLayout(map.nodes, map.edges, options).layout.nodes.map((node) => node.id);

  it("keeps a picked service and every path through it", () => {
    expect(ids({ picked: pickServices(map.nodes, "shop", []), unconnected: true })).toEqual([APP, WWW, K8S, NODE]);
    expect(ids({ picked: pickServices(map.nodes, null, ["team:a"]), unconnected: true })).toEqual([EXTERNAL_CALLERS_ID, ORDER, PG_A, VM]);
    expect(ids({ picked: pickServices(map.nodes, "shop", ["team:a"]), unconnected: true })).toEqual([]);
  });

  it("cuts a column to the busiest and counts the rest", () => {
    const { layout } = trafficLayout(map.nodes, map.edges, { picked: null, unconnected: true, perColumn: 1 });
    expect(layout.nodes.filter((node) => node.depth === 1).map((node) => node.id)).toEqual([WWW]);
    expect(layout.hidden[1]).toBe(3);
  });
});
