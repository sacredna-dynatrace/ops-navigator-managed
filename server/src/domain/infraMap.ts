/** The Topology screen's infra map: every server, Kubernetes workload and process group, over one window. */
import type { InfraMapResponse } from "@opsnav/shared/api-types";
import { buildInfraMap } from "@opsnav/shared/infraMap";
import { readClusterNames, readContainerEntities, readContainerHealth, readGroupEntities, readHostEntities, readNodeEntities, readNodeHealth, readPodEntities, readProcessEntities, readProcessHealth, readWorkloadEntities } from "../dt/infraMap.js";
import { readHostHealth, readPodCounts } from "../dt/infrastructure.js";
import { readProblems } from "../dt/problems.js";
import { readTopology } from "../dt/topology.js";
import type { FlowSource } from "./serviceFlow.js";
import { settle } from "./settle.js";

/** Without the hosts there is no map; everything else only leaves a gap that `failed` names. */
export const readInfraMap = async ({ dt, links, problemCap }: FlowSource, window: { from: string; to: string }): Promise<InfraMapResponse> => {
  const [hosts, ...rest] = await Promise.all([
    readHostEntities(dt, window),
    settle("Kubernetes nodes", readNodeEntities(dt, window)),
    settle("Kubernetes clusters", readClusterNames(dt, window)),
    settle("Kubernetes workloads", readWorkloadEntities(dt, window)),
    settle("Pods", readPodEntities(dt, window)),
    settle("Containers", readContainerEntities(dt, window)),
    settle("Process groups", readGroupEntities(dt, window)),
    settle("Processes", readProcessEntities(dt, window)),
    settle("Services", readTopology(dt, window)),
    settle("Host metrics", readHostHealth(dt, window)),
    settle("Node metrics", readNodeHealth(dt, window)),
    settle("Pod counts", readPodCounts(dt, window)),
    settle("Container metrics", readContainerHealth(dt, window)),
    settle("Process metrics", readProcessHealth(dt, window)),
    settle("Open problems", readProblems(dt, links, { ...window, tags: [], open: true }, problemCap)),
  ]);
  const [nodes, clusters, workloads, pods, containers, groups, processes, services, hostHealth, nodeHealth, podCounts, containerHealth, processHealth, problems] = rest;
  const map = buildInfraMap({
    to: Date.parse(window.to), hosts: hosts.items, nodes: nodes.value?.items ?? [], clusterNames: new Map(clusters.value?.items ?? []),
    workloads: workloads.value?.items ?? [], pods: pods.value?.items ?? [], containers: containers.value?.items ?? [], groups: groups.value?.items ?? [], processes: processes.value?.items ?? [],
    services: [...(services.value?.services.values() ?? [])],
    hostHealth: hostHealth.value?.health ?? new Map(), nodeHealth: nodeHealth.value?.health ?? new Map(), podCounts: podCounts.value?.health ?? new Map(),
    containerHealth: containerHealth.value?.health ?? new Map(), processHealth: processHealth.value?.health ?? new Map(),
    problems: problems.value?.problems ?? [], linkOf: links.entity,
  });
  return {
    ...window, ...map,
    failed: rest.flatMap(({ failed }) => (failed ? [failed] : [])),
    truncated: [...hosts.truncated, ...rest.flatMap(({ value }) => value?.truncated ?? [])],
  };
};
