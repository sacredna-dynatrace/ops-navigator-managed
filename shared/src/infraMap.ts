/**
 * The infra map: servers, Kubernetes workloads and process groups, each with what runs where. Pure, so
 * it is tested without the API or a browser. Ported from the SaaS app's useInfra*.ts hooks.
 */
import type { ServiceInfo } from "./blastLayout.js";
import { entityType, type Problem } from "./problem.js";

type Labelled = { tags: string[]; zones: string[] };
type Usage = { cpu: number | null; memory: number | null };

export type HostEntity = Labelled & { id: string; name: string; hostGroup: string | null; os: string | null; cores: number | null; memoryBytes: number | null; monitoringMode: string };
export type NodeEntity = Labelled & { id: string; name: string; host: string | null; cluster: string | null };
export type WorkloadEntity = Labelled & { id: string; name: string; namespace: string; kind: string; cluster: string | null; processGroups: string[] };
export type PodEntity = { id: string; workload: string; node: string | null; phase: string; /** Milliseconds; null while it exists. */ deletedAt: number | null };
export type ContainerEntity = { id: string; name: string; workload: string };
export type GroupEntity = Labelled & { id: string; name: string; technologies: string[] };
export type ProcessEntity = { id: string; group: string; host: string; /** Milliseconds. */ lastSeen: number };

/** Averages over the window. `*Percent` is of the container's own limit and only means that when there is one. */
export type ContainerHealth = { cpuUsed: number | null; cpuLimit: number | null; cpuPercent: number | null; memoryUsed: number | null; memoryLimit: number | null; memoryPercent: number | null };

/** A host OneAgent monitors, or a Kubernetes node only Kubernetes monitoring sees. One that is both is one entry, the host's. */
export type InfraServer = Labelled & Usage & {
  id: string;
  kind: "host" | "node";
  /** A Kubernetes server goes by its node name. */
  name: string;
  /** The host's own name, when it says something else. */
  hostName: string | null;
  isNode: boolean;
  cluster: string | null;
  hostGroup: string | null;
  os: string | null;
  cores: number | null;
  memoryBytes: number | null;
  monitoringMode: string;
  /** Percent of the fullest disk. */
  disk: number | null;
  problems: number;
  link: string | null;
  services: string[];
};
export type InfraContainer = ContainerHealth & { name: string };
export type InfraWorkload = Labelled & Usage & {
  /** `cpu` and `memory`: percent of the limit, of the container closest to its own; null when none has a limit or data. */
  id: string;
  name: string;
  namespace: string;
  kind: string;
  cluster: string;
  desired: number | null;
  /** Pods short of the desired count for all of the window's last minutes. */
  missing: number;
  problems: number;
  link: string | null;
  /** Average per pod. */
  containers: InfraContainer[];
  /** Pods per server at the end of the window. */
  servers: { id: string; pods: number }[];
  services: string[];
};
/** One server a process group runs on. CPU and memory are shares of the whole server, over all its processes there. */
export type ProcessPlace = Usage & { server: string; processes: { id: string; link: string | null }[] };
export type InfraProcessGroup = Labelled & { id: string; name: string; technologies: string[]; places: ProcessPlace[]; problems: number; link: string | null; services: string[] };

export type InfraMap = {
  servers: InfraServer[];
  workloads: InfraWorkload[];
  /** Outside Kubernetes only: what runs in pods is a workload. */
  processGroups: InfraProcessGroup[];
  serviceNames: Record<string, string>;
  /** Workloads left out: no pod wanted, and none ran. */
  emptyWorkloads: number;
};

export type InfraInput = {
  /** The end of the window, in milliseconds. */
  to: number;
  hosts: HostEntity[];
  nodes: NodeEntity[];
  clusterNames: ReadonlyMap<string, string>;
  workloads: WorkloadEntity[];
  pods: PodEntity[];
  containers: ContainerEntity[];
  groups: GroupEntity[];
  processes: ProcessEntity[];
  services: ServiceInfo[];
  hostHealth: ReadonlyMap<string, Usage & { disk: number | null }>;
  /** Per Kubernetes node: percent of what it can allocate. */
  nodeHealth: ReadonlyMap<string, Usage & { cores: number | null; memoryBytes: number | null }>;
  podCounts: ReadonlyMap<string, { pods: number; podsDesired: number | null }>;
  containerHealth: ReadonlyMap<string, ContainerHealth>;
  processHealth: ReadonlyMap<string, Usage>;
  problems: Problem[];
  linkOf: (id: string) => string | null;
};

/** A process last seen longer than this before the end of the window has stopped: a restart leaves the old one in the list. */
const RUNNING_WITHIN = 60 * 60_000;
const ENDED = new Set(["SUCCEEDED", "FAILED"]);

const groupBy = <T>(items: T[], key: (item: T) => string) => {
  const out = new Map<string, T[]>();
  for (const item of items) { const at = key(item); const list = out.get(at); if (list) list.push(item); else out.set(at, [item]); }
  return out;
};
const known = (values: (number | null | undefined)[]) => values.filter((value): value is number => typeof value === "number");
const highest = (values: (number | null | undefined)[]) => known(values).reduce<number | null>((top, value) => (top === null || value > top ? value : top), null);
const total = (values: (number | null | undefined)[]) => { const all = known(values); return all.length > 0 ? all.reduce((sum, value) => sum + value, 0) : null; };
const average = (values: (number | null | undefined)[]) => { const all = known(values); return all.length > 0 ? all.reduce((sum, value) => sum + value, 0) / all.length : null; };
const union = (...lists: string[][]) => [...new Set(lists.flat())];
const firstPart = (name: string) => name.split(".")[0];

export const buildInfraMap = (input: InfraInput): InfraMap => {
  const { linkOf } = input;
  const hostIds = new Set(input.hosts.map((host) => host.id));
  const nodeOfHost = new Map(input.nodes.flatMap((node) => (node.host && hostIds.has(node.host) ? [[node.host, node] as const] : [])));
  /** A node's place on the map: its host, or itself when OneAgent does not see one. */
  const serverOfNode = new Map(input.nodes.map((node) => [node.id, node.host && hostIds.has(node.host) ? node.host : node.id]));
  const clusterOf = (id: string | null) => (id ? input.clusterNames.get(id) ?? id : null);

  // A problem names a pod, a process or a node; the map draws the workload, the group and the server.
  const workloadOfPod = new Map(input.pods.map((pod) => [pod.id, pod.workload]));
  const groupOfProcess = new Map(input.processes.map((process) => [process.id, process.group]));
  const workloadsOfGroup = new Map<string, string[]>();
  for (const workload of input.workloads) for (const group of workload.processGroups) workloadsOfGroup.set(group, [...(workloadsOfGroup.get(group) ?? []), workload.id]);
  const drawnAs = (id: string) => {
    const group = groupOfProcess.get(id) ?? id;
    return workloadsOfGroup.get(group) ?? [workloadOfPod.get(id) ?? serverOfNode.get(id) ?? group];
  };
  const problemsOf = new Map<string, number>();
  for (const problem of input.problems) {
    const ids = new Set([...(problem.rootCause ? [problem.rootCause] : []), ...problem.affected].flatMap(({ id }) => drawnAs(id)));
    for (const id of ids) problemsOf.set(id, (problemsOf.get(id) ?? 0) + 1);
  }

  const servicesAt = new Map<string, string[]>();
  for (const service of input.services) for (const id of new Set(service.runsOn)) servicesAt.set(id, [...(servicesAt.get(id) ?? []), service.id]);

  const livePods = groupBy(input.pods.filter((pod) => !ENDED.has(pod.phase) && (pod.deletedAt === null || pod.deletedAt > input.to)), (pod) => pod.workload);
  const containersOf = groupBy(input.containers, (container) => container.workload);
  let emptyWorkloads = 0;
  const workloads: InfraWorkload[] = [];
  for (const workload of input.workloads) {
    const count = input.podCounts.get(workload.id);
    const pods = livePods.get(workload.id) ?? [];
    const measured = containersOf.get(workload.id) ?? [];
    if (!count?.podsDesired && !count?.pods && pods.length === 0 && measured.length === 0 && !problemsOf.has(workload.id)) { emptyWorkloads += 1; continue; }
    const health = measured.flatMap((container) => { const found = input.containerHealth.get(container.id); return found ? [{ name: container.name, ...found }] : []; });
    const placed = groupBy(pods.flatMap((pod) => (pod.node ? [serverOfNode.get(pod.node) ?? pod.node] : [])), (id) => id);
    const desired = count?.podsDesired ?? null;
    workloads.push({
      id: workload.id, name: workload.name, namespace: workload.namespace, kind: workload.kind, cluster: clusterOf(workload.cluster) ?? "", tags: workload.tags, zones: workload.zones,
      // Per container, not the workload's sums: those count the use of containers without a limit against
      // the limits of the others (node-local-dns read 116%, its fullest container is at 84%).
      cpu: highest(health.map((container) => (container.cpuLimit ? container.cpuPercent : null))), memory: highest(health.map((container) => (container.memoryLimit ? container.memoryPercent : null))),
      desired, missing: desired === null ? 0 : Math.max(0, Math.round(desired) - (count?.pods ?? 0)), problems: problemsOf.get(workload.id) ?? 0, link: linkOf(workload.id),
      containers: [...groupBy(health, (container) => container.name)].map(([name, of]) => ({
        name, cpuUsed: average(of.map((one) => one.cpuUsed)), cpuLimit: average(of.map((one) => one.cpuLimit)), cpuPercent: average(of.map((one) => one.cpuPercent)),
        memoryUsed: average(of.map((one) => one.memoryUsed)), memoryLimit: average(of.map((one) => one.memoryLimit)), memoryPercent: average(of.map((one) => one.memoryPercent)),
      })).sort((a, b) => a.name.localeCompare(b.name)),
      servers: [...placed].map(([id, on]) => ({ id, pods: on.length })), services: servicesAt.get(workload.id) ?? [],
    });
  }

  const processesOf = groupBy(input.processes.filter((process) => process.lastSeen >= input.to - RUNNING_WITHIN && !workloadsOfGroup.has(process.group)), (process) => process.group);
  const processGroups = input.groups.flatMap((group): InfraProcessGroup[] => {
    const running = processesOf.get(group.id);
    if (!running) return [];
    return [{
      id: group.id, name: group.name, technologies: group.technologies, tags: group.tags, zones: group.zones, problems: problemsOf.get(group.id) ?? 0, link: linkOf(group.id), services: servicesAt.get(group.id) ?? [],
      places: [...groupBy(running, (process) => process.host)].map(([server, here]) => ({
        server, cpu: total(here.map(({ id }) => input.processHealth.get(id)?.cpu)), memory: total(here.map(({ id }) => input.processHealth.get(id)?.memory)),
        processes: here.map(({ id }) => ({ id, link: linkOf(id) })),
      })),
    }];
  });

  const servers = input.hosts.map((host): InfraServer => {
    const node = nodeOfHost.get(host.id);
    const health = input.hostHealth.get(host.id);
    return {
      id: host.id, kind: "host", name: node?.name ?? host.name, hostName: node && firstPart(node.name) !== firstPart(host.name) ? host.name : null, isNode: Boolean(node), cluster: clusterOf(node?.cluster ?? null),
      hostGroup: host.hostGroup, os: host.os, cores: host.cores, memoryBytes: host.memoryBytes, monitoringMode: host.monitoringMode,
      tags: union(host.tags, node?.tags ?? []), zones: union(host.zones, node?.zones ?? []),
      cpu: health?.cpu ?? null, memory: health?.memory ?? null, disk: health?.disk ?? null, problems: problemsOf.get(host.id) ?? 0, link: linkOf(host.id), services: servicesAt.get(host.id) ?? [],
    };
  });
  for (const node of input.nodes) {
    if (serverOfNode.get(node.id) !== node.id) continue;
    const health = input.nodeHealth.get(node.id);
    servers.push({
      id: node.id, kind: "node", name: node.name, hostName: null, isNode: true, cluster: clusterOf(node.cluster), hostGroup: null, os: null, cores: health?.cores ?? null, memoryBytes: health?.memoryBytes ?? null, monitoringMode: "",
      tags: node.tags, zones: node.zones, cpu: health?.cpu ?? null, memory: health?.memory ?? null, disk: null, problems: problemsOf.get(node.id) ?? 0, link: linkOf(node.id),
      services: union(...workloads.filter((workload) => workload.servers.some(({ id }) => id === node.id)).map((workload) => workload.services)),
    });
  }

  return { servers, workloads, processGroups, emptyWorkloads, serviceNames: Object.fromEntries(input.services.filter((service) => entityType(service.id) === "SERVICE").map((service) => [service.id, service.name])) };
};

/** `[AWS]System:billing` - the key ends at the first colon that is not escaped with a backslash. */
export const parseTag = (tag: string) => {
  const match = /^((?:\\.|[^\\:])*)(?::([\s\S]*))?$/.exec(tag);
  const clean = (part: string | undefined) => (part ?? "").replace(/\\(.)/g, "$1");
  return match ? { key: clean(match[1]), value: clean(match[2]) } : { key: tag, value: "" };
};
