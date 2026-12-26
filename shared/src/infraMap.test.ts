import { describe, expect, it } from "vitest";
import { buildInfraMap, parseTag, type ContainerHealth, type InfraInput } from "./infraMap.js";
import type { Problem } from "./problem.js";

const TO = Date.parse("2026-12-25T13:00:00Z");
const labels = { tags: [], zones: [] };
const EMPTY: InfraInput = {
  to: TO, hosts: [], nodes: [], clusterNames: new Map(), workloads: [], pods: [], containers: [], groups: [], processes: [], services: [],
  hostHealth: new Map(), nodeHealth: new Map(), podCounts: new Map(), containerHealth: new Map(), processHealth: new Map(), problems: [], linkOf: () => null,
};
const host = (id: string, name = id) => ({ ...labels, id, name, hostGroup: null, os: "LINUX", cores: 4, memoryBytes: 1, monitoringMode: "FULL_STACK" });
const node = (id: string, on: string | null) => ({ ...labels, id, name: id, host: on, cluster: "C" });
const workload = (id: string, processGroups: string[] = []) => ({ ...labels, id, name: id, namespace: "shop", kind: "KUBERNETES_DEPLOYMENT", cluster: "C", processGroups });
const pod = (id: string, of: string, on: string, over = {}) => ({ id, workload: of, node: on, phase: "RUNNING", deletedAt: null, ...over });
const group = (id: string) => ({ ...labels, id, name: id, technologies: [] });
const process = (id: string, of: string, on: string, minutesAgo = 1) => ({ id, group: of, host: on, lastSeen: TO - minutesAgo * 60_000 });
const use = (memoryPercent: number, memoryLimit: number | null): ContainerHealth => ({ cpuUsed: 1, cpuLimit: null, cpuPercent: 1, memoryUsed: 1, memoryLimit, memoryPercent });
const problem = (...ids: string[]) => ({ rootCause: null, affected: ids.map((id) => ({ id, name: id })) }) as unknown as Problem;

describe("buildInfraMap", () => {
  it("draws a host that is a Kubernetes node once, and a node without a host by its own usage", () => {
    const { servers } = buildInfraMap({ ...EMPTY, hosts: [host("HOST-1", "node-1.internal"), host("HOST-2")], nodes: [node("node-1", "HOST-1"), node("node-2", null)], clusterNames: new Map([["C", "gke"]]), nodeHealth: new Map([["node-2", { cpu: 7, memory: 8, cores: 4, memoryBytes: 2 }]]) });
    expect(servers.map(({ id, name, kind, isNode, cluster, cpu }) => [id, name, kind, isNode, cluster, cpu])).toEqual([["HOST-1", "node-1", "host", true, "gke", null], ["HOST-2", "HOST-2", "host", false, null, null], ["node-2", "node-2", "node", true, "gke", 7]]);
  });

  it("takes a workload's fullest container against its own limit, not one without a limit", () => {
    const { workloads } = buildInfraMap({ ...EMPTY, workloads: [workload("W")], containers: [{ id: "c1", name: "cache", workload: "W" }, { id: "c2", name: "metrics", workload: "W" }, { id: "c3", name: "metrics", workload: "W" }], containerHealth: new Map([["c1", use(99, null)], ["c2", use(80, 100)], ["c3", use(84, 100)]]) });
    expect(workloads[0]).toMatchObject({ memory: 84, cpu: null });
    expect(workloads[0]!.containers.map(({ name, memoryPercent }) => [name, memoryPercent])).toEqual([["cache", 99], ["metrics", 82]]);
  });

  it("counts the pods left at the end of the window, and the missing ones", () => {
    const { workloads, emptyWorkloads } = buildInfraMap({
      ...EMPTY, hosts: [host("HOST-1")], nodes: [node("N", "HOST-1")], workloads: [workload("W"), workload("unused")],
      pods: [pod("p1", "W", "N"), pod("replaced", "W", "N", { deletedAt: TO - 1 }), pod("failed", "W", "N", { phase: "FAILED" }), pod("later", "W", "N", { deletedAt: TO + 1 })],
      podCounts: new Map([["W", { pods: 2, podsDesired: 3 }], ["unused", { pods: 0, podsDesired: 0 }]]),
    });
    expect(workloads).toMatchObject([{ id: "W", desired: 3, missing: 1, servers: [{ id: "HOST-1", pods: 2 }] }]);
    expect(emptyWorkloads).toBe(1);
  });

  it("leaves out process groups in pods and processes that stopped, and adds up the rest per server", () => {
    const { processGroups } = buildInfraMap({
      ...EMPTY, workloads: [workload("W", ["in-pod"])], groups: [group("in-pod"), group("db"), group("gone")],
      processes: [process("a", "in-pod", "H"), process("b", "db", "H"), process("c", "db", "H"), process("old", "db", "H", 90), process("d", "gone", "H", 90)],
      processHealth: new Map([["b", { cpu: 2, memory: 10 }], ["c", { cpu: 3, memory: null }]]),
    });
    expect(processGroups).toMatchObject([{ id: "db", places: [{ server: "H", cpu: 5, memory: 10, processes: [{ id: "b" }, { id: "c" }] }] }]);
  });

  it("counts a problem once on what the map draws for a pod, a process or a node", () => {
    const map = buildInfraMap({
      ...EMPTY, hosts: [host("H")], nodes: [node("N", "H")], workloads: [workload("W", ["in-pod"])], groups: [group("in-pod"), group("db")], pods: [pod("P", "W", "N")],
      processes: [process("a", "in-pod", "H"), process("b", "db", "H")], problems: [problem("P", "a", "W"), problem("N", "H"), problem("b")],
    });
    expect([map.workloads[0]!.problems, map.servers[0]!.problems, map.processGroups[0]!.problems]).toEqual([1, 1, 1]);
  });
});

it("reads a tag's key and value", () => {
  expect([parseTag("easyTravel-k8s"), parseTag("[AWS]System\\:x:billing")]).toEqual([{ key: "easyTravel-k8s", value: "" }, { key: "[AWS]System:x", value: "billing" }]);
});
