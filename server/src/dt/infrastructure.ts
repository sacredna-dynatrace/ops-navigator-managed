/** What services run on - Kubernetes workloads, process groups, hosts - and how busy it is, over one window. */
import type { Truncation } from "@opsnav/shared/api-types";
import type { AppHealth, HostHealth, HostInfo, ProcessGroupInfo, WorkloadHealth, WorkloadInfo } from "@opsnav/shared/trafficMap";
import type { DtClient } from "./client.js";
import { readPerEntity } from "./metrics.js";

type Window = { from: string; to: string };
type Refs = { id: string; type: string }[] | undefined;
type Read<T> = { items: T[]; truncated: Truncation[] };

const PAGE_SIZE = 500;
const LISTS = {
  HOST: { kind: "hosts", cap: 5000 }, PROCESS_GROUP: { kind: "process groups", cap: 10_000 }, PROCESS_GROUP_INSTANCE: { kind: "processes", cap: 20_000 },
  KUBERNETES_CLUSTER: { kind: "clusters", cap: 1000 }, KUBERNETES_NODE: { kind: "Kubernetes nodes", cap: 5000 }, CLOUD_APPLICATION: { kind: "workloads", cap: 5000 },
  CLOUD_APPLICATION_INSTANCE: { kind: "pods", cap: 20_000 }, CONTAINER_GROUP_INSTANCE: { kind: "containers", cap: 20_000 },
} as const;

/** `map` gives no item for an entity the caller cannot place. */
export const listEntities = async <A, T>(dt: DtClient, type: keyof typeof LISTS, window: Window, fields: string | undefined, map: (item: A) => T[]): Promise<Read<T>> => {
  const { kind, cap } = LISTS[type];
  const page = await dt.pages<A>("/api/v2/entities", { entitySelector: `type(${type})`, ...window, pageSize: PAGE_SIZE, fields }, "entities", cap);
  return { items: page.items.flatMap(map), truncated: page.truncated ? [{ kind, count: page.items.length, cap }] : [] };
};
const ids = (refs: Refs) => (refs ?? []).map(({ id }) => id);

export const readWorkloads = (dt: DtClient, window: Window) =>
  listEntities(dt, "CLOUD_APPLICATION", window, "+toRelationships.isPgOfCa,+properties.namespaceName", (item: { entityId: string; displayName?: string; properties?: { namespaceName?: string }; toRelationships?: { isPgOfCa?: Refs } }): WorkloadInfo[] =>
    [{ id: item.entityId, name: item.displayName || item.entityId, namespace: item.properties?.namespaceName ?? "", processGroups: ids(item.toRelationships?.isPgOfCa) }]);

export const readProcessGroups = (dt: DtClient, window: Window) =>
  listEntities(dt, "PROCESS_GROUP", window, "+fromRelationships.runsOn,+toRelationships.isInstanceOf", (item: { entityId: string; displayName?: string; fromRelationships?: { runsOn?: Refs }; toRelationships?: { isInstanceOf?: Refs } }): ProcessGroupInfo[] =>
    [{ id: item.entityId, name: item.displayName || item.entityId, hosts: ids(item.fromRelationships?.runsOn), processes: ids(item.toRelationships?.isInstanceOf) }]);

export const readHosts = (dt: DtClient, window: Window) =>
  listEntities(dt, "HOST", window, "+properties.monitoringMode", (item: { entityId: string; displayName?: string; properties?: { monitoringMode?: string } }): HostInfo[] =>
    [{ id: item.entityId, name: item.displayName || item.entityId, monitoringMode: item.properties?.monitoringMode ?? "" }]);

export type HealthRead<T> = { health: Map<string, T>; truncated: Truncation[] };
export const together = <T>(maps: Map<string, number>[], cut: boolean, kind: string, build: (id: string) => T): HealthRead<T> => {
  const health = new Map([...new Set(maps.flatMap((map) => [...map.keys()]))].map((id) => [id, build(id)]));
  return { health, truncated: cut ? [{ kind, count: health.size, cap: health.size }] : [] };
};

export const readHostHealth = async (dt: DtClient, window: Window): Promise<HealthRead<HostHealth>> => {
  const by = ':splitBy("dt.entity.host")';
  const { values: v, cut } = await readPerEntity(dt, window, {
    cpu: `builtin:host.cpu.usage${by}:avg`, memory: `builtin:host.mem.usage${by}:avg`,
    // A host has several disks; the fullest is the one that matters.
    disk: `builtin:host.disk.usedPct${by}:max`,
    received: `builtin:host.net.nic.bytesRx${by}:sum`, sent: `builtin:host.net.nic.bytesTx${by}:sum`,
  });
  return together(Object.values(v), cut, "host metrics", (id) => ({
    cpu: v.cpu.get(id) ?? null, memory: v.memory.get(id) ?? null, disk: v.disk.get(id) ?? null, received: v.received.get(id) ?? null, sent: v.sent.get(id) ?? null,
  }));
};

const POD_MINUTES = 10;
/**
 * Pods are counted over the window's last minutes only. Over a longer one the API counts a replaced
 * pod and its successor both, so a single-pod deployment that restarted reads as two pods.
 */
export const readPodCounts = async (dt: DtClient, window: Window): Promise<HealthRead<{ pods: number; podsDesired: number | null }>> => {
  const by = ':splitBy("dt.entity.cloud_application")';
  const end = { from: new Date(Math.max(Date.parse(window.from), Date.parse(window.to) - POD_MINUTES * 60_000)).toISOString(), to: window.to };
  const [running, desired] = await Promise.all([
    readPerEntity(dt, end, { pods: `builtin:kubernetes.pods:filter(eq("pod_phase","Running"))${by}:sum` }),
    readPerEntity(dt, end, { pods: `builtin:kubernetes.workload.pods_desired${by}:sum` }),
  ]);
  return together([running.values.pods, desired.values.pods], running.cut || desired.cut, "pod counts", (id) => ({
    // The metric has no series for a workload without a running pod.
    pods: Math.round(running.values.pods.get(id) ?? 0), podsDesired: desired.values.pods.get(id) ?? null,
  }));
};

export const readWorkloadHealth = async (dt: DtClient, window: Window): Promise<HealthRead<WorkloadHealth>> => {
  const by = ':splitBy("dt.entity.cloud_application")';
  const [usage, counts] = await Promise.all([
    readPerEntity(dt, window, { cpu: `builtin:kubernetes.workload.cpu_usage${by}:sum`, memory: `builtin:kubernetes.workload.memory_working_set${by}:sum` }),
    readPodCounts(dt, window),
  ]);
  const { health, truncated } = together([usage.values.cpu, usage.values.memory, new Map([...counts.health.keys()].map((id) => [id, 0]))], usage.cut, "workload metrics", (id) => ({
    pods: 0, podsDesired: null, ...counts.health.get(id), cpu: usage.values.cpu.get(id) ?? null, memory: usage.values.memory.get(id) ?? null,
  }));
  return { health, truncated: [...truncated, ...counts.truncated] };
};

export const readAppHealth = async (dt: DtClient, window: Window): Promise<HealthRead<AppHealth>> => {
  const by = ':splitBy("dt.entity.application")';
  const { values: v, cut } = await readPerEntity(dt, window, {
    actions: `builtin:apps.web.actionCount.category${by}:sum`, errors: `builtin:apps.web.countOfErrors${by}:sum`, loadMs: `builtin:apps.web.actionDuration.load.browser${by}:avg`,
  });
  return together([v.actions, v.errors, v.loadMs], cut, "application metrics", (id) => ({ actions: v.actions.get(id) ?? 0, errors: v.errors.get(id) ?? 0, loadMs: v.loadMs.get(id) ?? null }));
};
