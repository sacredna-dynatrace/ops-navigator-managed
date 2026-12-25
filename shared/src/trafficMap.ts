/**
 * The traffic map: applications → services → what they run on → hosts. Pure, so it is tested without
 * the API or a browser. Ported from the SaaS app's useTopologyData.ts and TrafficOverview.tsx.
 *
 * The Managed API measures requests per service only: not per caller, workload or process group. So a
 * line carries a rate in two cases, and both are the service's own rate: the service runs in one
 * place, or nothing monitored calls it. Every other line is a relationship without a figure.
 */
import type { FlowHealth } from "./api-types.js";
import type { ServiceInfo } from "./blastLayout.js";
import { entityType, type Problem } from "./problem.js";
import { pathThroughAll, serviceTypeLabel, type FlowEdge, type FlowNode, type ServiceFlowLayout } from "./serviceFlow.js";

export type TrafficKind = "rum" | "service" | "paas" | "infrastructure";

/** `loadMs` is the average duration of page loads, in milliseconds. */
export type AppHealth = { actions: number; errors: number; loadMs: number | null };
/** Pods at the end of the window; CPU in millicores and memory in bytes over all of it. */
export type WorkloadHealth = { pods: number; podsDesired: number | null; cpu: number | null; memory: number | null };
/** Percentages, `disk` of the fullest disk; network in bytes per second. */
export type HostHealth = { cpu: number | null; memory: number | null; disk: number | null; received: number | null; sent: number | null };

export type WorkloadInfo = { id: string; name: string; namespace: string; processGroups: string[] };
export type ProcessGroupInfo = { id: string; name: string; hosts: string[]; processes: string[] };
export type HostInfo = { id: string; name: string; monitoringMode: string };

export type TrafficNode = {
  id: string;
  name: string;
  kind: TrafficKind;
  subtitle: string;
  /** What the node is ranked by and shows. Its meaning depends on `unit`, so it only compares within a unit. Null: no data. */
  value: number | null;
  unit: "req/min" | "actions/min" | "pods" | "processes" | "% CPU";
  /** Open problems naming it, or one of its processes. */
  problems: number;
  link: string | null;
  tags: string[];
  zones: string[];
  /** A process group rather than a Kubernetes workload; both are of kind `paas`. */
  processGroup?: boolean;
  /** The external callers: a stand-in, not a monitored entity. */
  virtual?: boolean;
  monitoringMode?: string;
  service?: FlowHealth;
  app?: AppHealth;
  workload?: WorkloadHealth;
  host?: HostHealth;
};

export type TrafficEdge = {
  id: string;
  source: string;
  target: string;
  /** `call`: one tier calls the next. `hosting`: the source runs on the target. */
  kind: "call" | "hosting";
  /** Requests per minute; null when only the relationship is known. */
  perMinute: number | null;
  /** Failed requests per minute within it. */
  failures: number;
};

export type TrafficMap = {
  nodes: TrafficNode[];
  edges: TrafficEdge[];
  /** Workloads left out: no pod, no service and no problem. GKE alone defines dozens of these. */
  emptyWorkloads: number;
  openProblems: number;
  /** Open problems on entities the map does not draw, with the types of those entities. */
  offMap: { displayId: string; types: string[] }[];
};

export type TrafficInput = {
  minutes: number;
  services: (ServiceInfo & { zones: string[] })[];
  appNames: ReadonlyMap<string, string>;
  workloads: WorkloadInfo[];
  processGroups: ProcessGroupInfo[];
  hosts: HostInfo[];
  serviceHealth: ReadonlyMap<string, FlowHealth>;
  appHealth: ReadonlyMap<string, AppHealth>;
  /** Null when it could not be read, and then no workload counts as empty. */
  workloadHealth: ReadonlyMap<string, WorkloadHealth> | null;
  hostHealth: ReadonlyMap<string, HostHealth>;
  problems: Problem[];
  linkOf: (id: string) => string | null;
};

export const EXTERNAL_CALLERS_ID = "external-callers";
/** Nothing outside calls these: they start on a timer or a thread of their own. */
const SELF_STARTED = new Set(["BACKGROUND_ACTIVITY", "CUSTOM_SERVICE"]);

export const buildTrafficMap = (input: TrafficInput): TrafficMap => {
  const minutes = Math.max(1, input.minutes);
  const groups = new Map(input.processGroups.map((group) => [group.id, group]));
  const hostIds = new Set(input.hosts.map((host) => host.id));

  // A problem on a process counts for its group, which is what the map draws.
  const groupOf = new Map(input.processGroups.flatMap((group) => group.processes.map((id) => [id, group.id] as const)));
  const problemsOf = new Map<string, number>();
  const named = input.problems.map((problem) => {
    const ids = new Set([...(problem.rootCause ? [problem.rootCause] : []), ...problem.affected].map(({ id }) => groupOf.get(id) ?? id));
    for (const id of ids) problemsOf.set(id, (problemsOf.get(id) ?? 0) + 1);
    return { displayId: problem.displayId, ids: [...ids] };
  });

  const nodes = new Map<string, TrafficNode>();
  const edges = new Map<string, TrafficEdge>();
  const add = (node: Omit<TrafficNode, "problems" | "link" | "tags" | "zones"> & Partial<TrafficNode>) =>
    nodes.set(node.id, { problems: problemsOf.get(node.id) ?? 0, link: input.linkOf(node.id), tags: [], zones: [], ...node });
  const connect = (source: string, target: string, kind: TrafficEdge["kind"], perMinute: number | null = null, failures = 0) => {
    const id = `${source}>${target}`;
    if (!edges.has(id)) edges.set(id, { id, source, target, kind, perMinute, failures });
  };

  for (const [id, name] of input.appNames) {
    const app = input.appHealth.get(id);
    add({ id, name, kind: "rum", subtitle: "RUM application", value: app ? app.actions / minutes : null, unit: "actions/min", ...(app ? { app } : {}) });
  }
  for (const host of input.hosts) {
    const health = input.hostHealth.get(host.id);
    add({ id: host.id, name: host.name, kind: "infrastructure", subtitle: "Host", value: health?.cpu ?? null, unit: "% CPU", monitoringMode: host.monitoringMode, ...(health ? { host: health } : {}) });
  }

  const typed = (service: ServiceInfo, type: string) => service.runsOn.filter((id) => entityType(id) === type);
  const knownWorkloads = new Set(input.workloads.map((workload) => workload.id));
  const servedWorkloads = new Set(input.services.flatMap((service) => typed(service, "CLOUD_APPLICATION")));
  let emptyWorkloads = 0;
  for (const workload of input.workloads) {
    const health = input.workloadHealth?.get(workload.id);
    if (input.workloadHealth && !health?.pods && !servedWorkloads.has(workload.id) && !problemsOf.has(workload.id)) { emptyWorkloads += 1; continue; }
    add({ id: workload.id, name: workload.name, kind: "paas", subtitle: workload.namespace ? `Kubernetes workload · ${workload.namespace}` : "Kubernetes workload", value: health?.pods ?? null, unit: "pods", ...(health ? { workload: health } : {}) });
    for (const host of new Set(workload.processGroups.flatMap((id) => groups.get(id)?.hosts ?? []))) if (hostIds.has(host)) connect(workload.id, host, "hosting");
  }

  const external: { id: string; perMinute: number; failures: number }[] = [];
  for (const service of input.services) {
    const health = input.serviceHealth.get(service.id);
    const perMinute = health ? health.requests / minutes : null;
    const failures = health && perMinute ? (perMinute * health.failureRate) / 100 : 0;
    add({ id: service.id, name: service.name, kind: "service", subtitle: serviceTypeLabel(service.type), value: perMinute, unit: "req/min", tags: service.tags, zones: service.zones, ...(health ? { service: health } : {}) });
    for (const app of service.frontends) if (nodes.has(app)) connect(app, service.id, "call");
    if (perMinute && service.frontends.length === 0 && service.calledBy.every((id) => id === service.id) && !SELF_STARTED.has(service.type)) external.push({ id: service.id, perMinute, failures });

    // A Kubernetes service has a process group too; the workload is where it runs.
    const workloads = typed(service, "CLOUD_APPLICATION").filter((id) => knownWorkloads.has(id));
    const places = workloads.length > 0 ? workloads : typed(service, "PROCESS_GROUP");
    for (const id of places) {
      if (!nodes.has(id)) {
        const group = groups.get(id);
        add({ id, name: group?.name ?? id, kind: "paas", subtitle: "Process group", value: group?.processes.length ?? null, unit: "processes", processGroup: true });
        for (const host of new Set(group?.hosts ?? [])) if (hostIds.has(host)) connect(id, host, "hosting");
      }
      // In one place only, so everything it served was served there.
      if (places.length === 1 && perMinute) connect(service.id, id, "hosting", perMinute, failures);
      else connect(service.id, id, "hosting");
    }
    if (places.length === 0) for (const host of typed(service, "HOST")) if (hostIds.has(host)) connect(service.id, host, "hosting");
  }
  if (external.length > 0) {
    add({ id: EXTERNAL_CALLERS_ID, name: "External callers", kind: "rum", subtitle: "Not monitored", value: external.reduce((sum, { perMinute }) => sum + perMinute, 0), unit: "req/min", virtual: true, link: null });
    for (const { id, perMinute, failures } of external) connect(EXTERNAL_CALLERS_ID, id, "call", perMinute, failures);
  }

  return {
    nodes: [...nodes.values()], edges: [...edges.values()], emptyWorkloads, openProblems: input.problems.length,
    offMap: named.filter(({ ids }) => !ids.some((id) => nodes.has(id))).map(({ displayId, ids }) => ({ displayId, types: [...new Set(ids.map((id) => entityType(id).toLowerCase().replace(/_/g, " ")))] })),
  };
};

const COLUMNS: Record<TrafficKind, number> = { rum: 0, service: 1, paas: 2, infrastructure: 3 };
const LABELS = new Map([[0, "RUM applications"], [1, "Services"], [2, "Workloads / processes"], [3, "Infrastructure"]]);

/** Services a zone and tags pick; null when neither is set. Several tags match any of them. */
export const pickServices = (nodes: TrafficNode[], zone: string | null, tags: string[]): ReadonlySet<string> | null => (!zone && tags.length === 0 ? null
  : new Set(nodes.filter((node) => node.kind === "service" && (!zone || node.zones.includes(zone)) && (tags.length === 0 || node.tags.some((tag) => tags.includes(tag)))).map((node) => node.id)));

/**
 * The map as the service flow's drawings take it, one column per tier. `picked` keeps those services
 * and every path through them. `perColumn` (0 for all) cuts a column after the nodes with problems
 * and the busiest.
 */
export const trafficLayout = (nodes: TrafficNode[], edges: TrafficEdge[], { picked, unconnected, perColumn = 0 }: { picked: ReadonlySet<string> | null; unconnected: boolean; perColumn?: number }) => {
  const known = new Set(nodes.map((node) => node.id));
  const links: FlowEdge[] = edges.filter((edge) => known.has(edge.source) && known.has(edge.target)).map(({ source, target }) => ({ source, target, back: false }));
  let kept = nodes;
  if (picked) {
    const reached = pathThroughAll([...picked].filter((id) => known.has(id)), links);
    kept = kept.filter((node) => reached.has(node.id));
  }
  if (!unconnected) {
    const linked = new Set(links.flatMap((edge) => [edge.source, edge.target]));
    kept = kept.filter((node) => linked.has(node.id));
  }
  const ordered = [...kept].sort((a, b) => COLUMNS[a.kind] - COLUMNS[b.kind] || Number(Boolean(b.virtual)) - Number(Boolean(a.virtual)) || b.problems - a.problems || compareValue(a, b));
  const rows = new Map<number, number>();
  const hidden: number[] = [];
  const flowNodes: FlowNode[] = ordered.flatMap((node) => {
    const depth = COLUMNS[node.kind];
    const row = rows.get(depth) ?? 0;
    if (perColumn > 0 && row >= perColumn) { hidden[depth] = (hidden[depth] ?? 0) + 1; return []; }
    rows.set(depth, row + 1);
    return [{ id: node.id, name: node.name, kind: node.kind === "rum" ? "app" : "service", type: node.subtitle, depth, row, hiddenCalls: 0, unknown: Boolean(node.virtual) }];
  });
  const ids = new Set(flowNodes.map((node) => node.id));
  const layout: ServiceFlowLayout = {
    nodes: flowNodes, edges: links.filter((edge) => ids.has(edge.source) && ids.has(edge.target)),
    hidden, deeper: false, columnLabels: new Map([...LABELS].filter(([depth]) => rows.has(depth))), isolatedCount: 0,
  };
  // A column showing fewer than there are says "3 / 9".
  const columnCounts = new Map<number, string>();
  for (const depth of rows.keys()) {
    const count = (list: TrafficNode[]) => list.filter((node) => !node.virtual && COLUMNS[node.kind] === depth).length;
    if (count(kept) < count(nodes)) columnCounts.set(depth, `${count(kept).toLocaleString()} / ${count(nodes).toLocaleString()}`);
  }
  return { layout, columnCounts, left: nodes.length - kept.length };
};

/**
 * Busiest first, no data last, then by name. The workload column holds pods and processes; both count
 * running instances, so they rank together.
 */
export const compareValue = (a: TrafficNode, b: TrafficNode) => (b.value ?? -1) - (a.value ?? -1) || a.name.localeCompare(b.name);

/** Keeps low traffic legible: 0.01 a minute must not round away to 0. */
export const formatNumber = (value: number) => {
  const digits = value >= 100 ? 0 : value >= 10 ? 1 : 2;
  return value.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
};
export const formatNodeValue = ({ value, unit }: Pick<TrafficNode, "value" | "unit">) => {
  if (value === null) return "no data";
  if (unit === "pods") return `${value.toLocaleString("en-US")} pod${value === 1 ? "" : "s"}`;
  if (unit === "processes") return `${value.toLocaleString("en-US")} process${value === 1 ? "" : "es"}`;
  return `${formatNumber(value)} ${unit}`;
};
export const isMeasured = (edge: TrafficEdge): edge is TrafficEdge & { perMinute: number } => edge.perMinute !== null && edge.perMinute > 0;
export const formatEdgeValue = (edge: TrafficEdge) => (isMeasured(edge) ? `${formatNumber(edge.perMinute)} req/min` : edge.kind === "call" ? "calls" : "runs on");
