/** The entities and usage the infra map joins (scopes `entities.read`, `metrics.read`), over one window. */
import type { ContainerEntity, ContainerHealth, GroupEntity, HostEntity, NodeEntity, PodEntity, ProcessEntity, WorkloadEntity } from "@opsnav/shared/infraMap";
import type { DtClient } from "./client.js";
import { listEntities, together, type HealthRead } from "./infrastructure.js";
import { readPerEntity } from "./metrics.js";

type Window = { from: string; to: string };
type Refs = { id: string }[] | undefined;
type Item<P, From extends string = never, To extends string = never> = {
  entityId: string; displayName?: string; lastSeenTms?: number; properties?: Partial<P>;
  fromRelationships?: Partial<Record<From, Refs>>; toRelationships?: Partial<Record<To, Refs>>;
  tags?: { stringRepresentation?: string }[]; managementZones?: { name?: string }[];
};
const first = (refs: Refs) => refs?.[0]?.id ?? null;
const LABELS = "+tags,+managementZones";
const named = (item: Item<object>) => ({
  id: item.entityId, name: item.displayName || item.entityId,
  tags: (item.tags ?? []).flatMap((tag) => (tag.stringRepresentation ? [tag.stringRepresentation] : [])),
  zones: (item.managementZones ?? []).flatMap((zone) => (zone.name ? [zone.name] : [])),
});

export const readHostEntities = (dt: DtClient, window: Window) =>
  listEntities(dt, "HOST", window, `+properties.hostGroupName,+properties.osType,+properties.logicalCpuCores,+properties.physicalMemory,+properties.monitoringMode,${LABELS}`,
    (item: Item<{ hostGroupName: string; osType: string; logicalCpuCores: number; physicalMemory: number; monitoringMode: string }>): HostEntity[] => {
      const p = item.properties;
      return [{ ...named(item), hostGroup: p?.hostGroupName ?? null, os: p?.osType ?? null, cores: p?.logicalCpuCores ?? null, memoryBytes: p?.physicalMemory ?? null, monitoringMode: p?.monitoringMode ?? "" }];
    });

export const readNodeEntities = (dt: DtClient, window: Window) =>
  listEntities(dt, "KUBERNETES_NODE", window, `+fromRelationships.isNodeOfHost,+toRelationships.isClusterOfNode,${LABELS}`, (item: Item<object, "isNodeOfHost", "isClusterOfNode">): NodeEntity[] =>
    [{ ...named(item), host: first(item.fromRelationships?.isNodeOfHost), cluster: first(item.toRelationships?.isClusterOfNode) }]);

export const readClusterNames = (dt: DtClient, window: Window) =>
  listEntities(dt, "KUBERNETES_CLUSTER", window, undefined, (item: Item<object>) => [[item.entityId, item.displayName || item.entityId] as const]);

export const readWorkloadEntities = (dt: DtClient, window: Window) =>
  listEntities(dt, "CLOUD_APPLICATION", window, `+properties.namespaceName,+properties.cloudApplicationDeploymentTypes,+toRelationships.isClusterOfCa,+toRelationships.isPgOfCa,${LABELS}`,
    (item: Item<{ namespaceName: string; cloudApplicationDeploymentTypes: string[] }, never, "isClusterOfCa" | "isPgOfCa">): WorkloadEntity[] => [{
      ...named(item), namespace: item.properties?.namespaceName ?? "", kind: item.properties?.cloudApplicationDeploymentTypes?.[0] ?? "",
      cluster: first(item.toRelationships?.isClusterOfCa), processGroups: (item.toRelationships?.isPgOfCa ?? []).map(({ id }) => id),
    }]);

export const readPodEntities = (dt: DtClient, window: Window) =>
  listEntities(dt, "CLOUD_APPLICATION_INSTANCE", window, "+fromRelationships.isInstanceOf,+fromRelationships.runsOn,+properties.cloudApplicationInstancePhase,+properties.resourceDeletionTimestamp",
    (item: Item<{ cloudApplicationInstancePhase: string; resourceDeletionTimestamp: number }, "isInstanceOf" | "runsOn">): PodEntity[] => {
      const workload = first(item.fromRelationships?.isInstanceOf);
      return workload ? [{ id: item.entityId, workload, node: first(item.fromRelationships?.runsOn), phase: item.properties?.cloudApplicationInstancePhase ?? "", deletedAt: item.properties?.resourceDeletionTimestamp ?? null }] : [];
    });

/** Containers in pods. One outside Kubernetes belongs to no workload and is left out. */
export const readContainerEntities = (dt: DtClient, window: Window) =>
  listEntities(dt, "CONTAINER_GROUP_INSTANCE", window, "+fromRelationships.isCgiOfCa,+properties.containerNames", (item: Item<{ containerNames: string[] }, "isCgiOfCa">): ContainerEntity[] => {
    const workload = first(item.fromRelationships?.isCgiOfCa);
    return workload ? [{ id: item.entityId, workload, name: item.properties?.containerNames?.[0] ?? item.displayName ?? item.entityId }] : [];
  });

export const readGroupEntities = (dt: DtClient, window: Window) =>
  listEntities(dt, "PROCESS_GROUP", window, `+properties.softwareTechnologies,${LABELS}`, (item: Item<{ softwareTechnologies: { type?: string }[] }>): GroupEntity[] =>
    [{ ...named(item), technologies: [...new Set((item.properties?.softwareTechnologies ?? []).flatMap(({ type }) => (type ? [type] : [])))] }]);

export const readProcessEntities = (dt: DtClient, window: Window) =>
  listEntities(dt, "PROCESS_GROUP_INSTANCE", window, "+fromRelationships.isProcessOf,+fromRelationships.isInstanceOf,+lastSeenTms", (item: Item<object, "isProcessOf" | "isInstanceOf">): ProcessEntity[] => {
    const host = first(item.fromRelationships?.isProcessOf), group = first(item.fromRelationships?.isInstanceOf);
    return host && group ? [{ id: item.entityId, host, group, lastSeen: item.lastSeenTms ?? 0 }] : [];
  });

/** Percent of what the node can allocate: the only measure of a node without OneAgent. */
export const readNodeHealth = async (dt: DtClient, window: Window): Promise<HealthRead<{ cpu: number | null; memory: number | null; cores: number | null; memoryBytes: number | null }>> => {
  const by = ':splitBy("dt.entity.kubernetes_node")';
  const { values: v, cut } = await readPerEntity(dt, window, {
    cpu: `builtin:kubernetes.node.cpu_usage${by}:sum`, cpuAll: `builtin:kubernetes.node.cpu_allocatable${by}:avg`,
    memory: `builtin:kubernetes.node.memory_working_set${by}:sum`, memoryAll: `builtin:kubernetes.node.memory_allocatable${by}:avg`,
  });
  const percent = (used: number | undefined, of: number | undefined) => (used !== undefined && of ? (100 * used) / of : null);
  return together(Object.values(v), cut, "node metrics", (id) => ({
    cpu: percent(v.cpu.get(id), v.cpuAll.get(id)), memory: percent(v.memory.get(id), v.memoryAll.get(id)), cores: v.cpuAll.has(id) ? v.cpuAll.get(id)! / 1000 : null, memoryBytes: v.memoryAll.get(id) ?? null,
  }));
};

/** `usagePercent` falls back to the whole host when a container has no limit, so the limits are read with it. */
export const readContainerHealth = async (dt: DtClient, window: Window): Promise<HealthRead<ContainerHealth>> => {
  const by = ':splitBy("dt.entity.container_group_instance"):avg';
  const { values: v, cut } = await readPerEntity(dt, window, {
    cpuUsed: `builtin:containers.cpu.usageMilliCores${by}`, cpuLimit: `builtin:containers.cpu.limit${by}`, cpuPercent: `builtin:containers.cpu.usagePercent${by}`,
    memoryUsed: `builtin:containers.memory.residentSetBytes${by}`, memoryLimit: `builtin:containers.memory.limitBytes${by}`, memoryPercent: `builtin:containers.memory.usagePercent${by}`,
  });
  return together(Object.values(v), cut, "container metrics", (id) => ({
    cpuUsed: v.cpuUsed.get(id) ?? null, cpuLimit: v.cpuLimit.get(id) ?? null, cpuPercent: v.cpuPercent.get(id) ?? null,
    memoryUsed: v.memoryUsed.get(id) ?? null, memoryLimit: v.memoryLimit.get(id) ?? null, memoryPercent: v.memoryPercent.get(id) ?? null,
  }));
};

export const readProcessHealth = async (dt: DtClient, window: Window): Promise<HealthRead<{ cpu: number | null; memory: number | null }>> => {
  const by = ':splitBy("dt.entity.process_group_instance"):avg';
  const { values: v, cut } = await readPerEntity(dt, window, { cpu: `builtin:tech.generic.cpu.usage${by}`, memory: `builtin:tech.generic.mem.usage${by}` });
  return together([v.cpu, v.memory], cut, "process metrics", (id) => ({ cpu: v.cpu.get(id) ?? null, memory: v.memory.get(id) ?? null }));
};
