/** The Topology screen's traffic map: applications, services, what they run on, and the hosts, over one window. */
import type { TrafficMapResponse } from "@opsnav/shared/api-types";
import { buildTrafficMap } from "@opsnav/shared/trafficMap";
import { readAppHealth, readHostHealth, readHosts, readProcessGroups, readWorkloadHealth, readWorkloads } from "../dt/infrastructure.js";
import { readProblems } from "../dt/problems.js";
import { readServiceHealth } from "../dt/serviceHealth.js";
import { readTopology } from "../dt/topology.js";
import type { FlowSource } from "./serviceFlow.js";
import { settle } from "./settle.js";

/** As for the service flow: without the services there is no map, everything else only leaves a gap that `failed` names. */
export const readTrafficMap = async ({ dt, links, problemCap }: FlowSource, window: { from: string; to: string }): Promise<TrafficMapResponse> => {
  const [topology, health, apps, workloads, groups, hosts, workloadHealth, hostHealth, problems] = await Promise.all([
    readTopology(dt, window),
    settle("Service health", readServiceHealth(dt, window)),
    settle("Application metrics", readAppHealth(dt, window)),
    settle("Kubernetes workloads", readWorkloads(dt, window)),
    settle("Process groups", readProcessGroups(dt, window)),
    settle("Hosts", readHosts(dt, window)),
    settle("Workload metrics", readWorkloadHealth(dt, window)),
    settle("Host metrics", readHostHealth(dt, window)),
    settle("Open problems", readProblems(dt, links, { ...window, tags: [], open: true }, problemCap)),
  ]);
  const map = buildTrafficMap({
    minutes: (Date.parse(window.to) - Date.parse(window.from)) / 60_000,
    services: [...topology.services.values()], appNames: topology.frontendNames,
    workloads: workloads.value?.items ?? [], processGroups: groups.value?.items ?? [], hosts: hosts.value?.items ?? [],
    serviceHealth: health.value?.health ?? new Map(), appHealth: apps.value?.health ?? new Map(),
    workloadHealth: workloadHealth.value?.health ?? null, hostHealth: hostHealth.value?.health ?? new Map(),
    problems: problems.value?.problems ?? [], linkOf: links.entity,
  });
  const parts = [health, apps, workloads, groups, hosts, workloadHealth, hostHealth, problems];
  return {
    ...window, ...map,
    failed: parts.flatMap(({ failed }) => (failed ? [failed] : [])),
    truncated: [...topology.truncated, ...parts.flatMap(({ value }) => value?.truncated ?? [])],
  };
};
