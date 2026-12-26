/**
 * What this application measures about an entity before Claude is asked about it: its figures against
 * earlier windows, their course, its neighbours' figures and its problems.
 *
 * Two reasons (docs/design.md §15.5). Queries every analysis needs do not have to use up Claude's
 * limited calls. And each entity comes with the time it was first monitored: a service that starts
 * reporting after a restart has no past to be compared with, and must not read as one that got slower.
 *
 * Events are not here: the screens' token has no `events.read`. Claude reads them through the MCP server.
 */
import { entityType } from "@opsnav/shared/problem";
import type { DtClient } from "../dt/client.js";
import type { Links } from "../dt/links.js";
import { NEIGHBOUR_CAP, readCourse, readEntities, readEntity, readErrorTypes, readFigures, type EntityFacts, type Figures, type Window } from "../dt/nodeFacts.js";
import { readProblems } from "../dt/problems.js";
import { settle } from "./settle.js";

export type EvidenceSource = { dt: DtClient; links: Links };
export type EvidenceSection = { title: string; lines: string[] };
export type NodeEvidence = { entity: EntityFacts; sections: EvidenceSection[] };

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const NEIGHBOURS_SHOWN = 12;
const NEW_SHOWN = 10;
const PROBLEMS_SHOWN = 10;
const PROBLEM_CAP = 50;

// ---- Writing values ---------------------------------------------------------------------------------

const number = (value: number) => (Math.abs(value) >= 100 ? Math.round(value).toLocaleString("en-US") : String(Number(value.toPrecision(3))));
const percent = (value: number | undefined) => (value === undefined ? null : `${number(value)}%`);
const micros = (value: number | undefined) => (value === undefined ? null : value >= 1e6 ? `${number(value / 1e6)} s` : `${number(value / 1000)} ms`);
const bytes = (value: number | undefined) => (value === undefined ? null : value >= 2 ** 30 ? `${number(value / 2 ** 30)} GiB` : `${number(value / 2 ** 20)} MiB`);
const unit = (value: number | undefined, name: string) => (value === undefined ? null : `${number(value)}${name}`);
const minute = (time: number) => `${new Date(time).toISOString().slice(0, 16)}Z`;
const lasts = (ms: number) => (ms >= 48 * HOUR ? `${number(ms / DAY)} days` : ms >= HOUR ? `${number(ms / HOUR)} h` : `${number(ms / 60_000)} min`);

// ---- What is measured, by entity type -----------------------------------------------------------------

type Cell = [label: string, text: string | null];
type Kind = {
  /** By the name the cells use. Each splits by the entity only. */
  selectors: Record<string, string>;
  /** Only for the analyzed entity itself, not for a neighbour. */
  own?: Record<string, string>;
  cells: (value: Figures) => Cell[];
  /** The higher, the earlier among neighbours. */
  rank: (value: Figures) => number;
  course: Record<string, { selector: string; format: (value: number) => string | null }>;
};
const split = (dimension: string) => (metric: string, aggregation: string) => `builtin:${metric}:splitBy("dt.entity.${dimension}"):${aggregation}`;
const service = split("service"), host = split("host"), process = split("process_group_instance"), workload = split("cloud_application");
const container = split("container_group_instance"), application = split("application"), node = split("kubernetes_node");
const share = (part: number | undefined, whole: number | undefined) => (part !== undefined && whole ? (100 * part) / whole : undefined);
/** Dynatrace's own percentage is of the whole host when the container has no limit. */
const ofLimit = (used: string | null, limit: number | undefined, usedPercent: number | undefined) => used && `${used}${limit ? ` = ${percent(usedPercent) ?? "?"} of its limit` : ", no limit"}`;

const KINDS: Record<string, Kind> = {
  SERVICE: {
    selectors: { requests: service("service.requestCount.total", "sum"), failures: service("service.errors.total.count", "sum"), p95: service("service.response.time", "percentile(95)") },
    own: {
      p50: service("service.response.time", "percentile(50)"), fivexx: service("service.errors.fivexx.count", "sum"), fourxx: service("service.errors.fourxx.count", "sum"),
      total: service("service.response.time", "sum"), database: service("service.dbChildCallTime", "sum"), calls: service("service.nonDbChildCallTime", "sum"), cpu: service("service.cpu.time", "sum"),
    },
    cells: (v) => [
      ["requests", unit(v.requests, "")],
      ["failed", v.requests === undefined ? null : `${number(v.failures ?? 0)} (${percent(share(v.failures ?? 0, v.requests)) ?? "0%"})`],
      ["HTTP 5xx", unit(v.fivexx, "")], ["HTTP 4xx", unit(v.fourxx, "")],
      ["response time p50", micros(v.p50)], ["response time p95", micros(v.p95)],
      ["share of response time in database calls", percent(share(v.database, v.total))], ["share in calls to other services", percent(share(v.calls, v.total))], ["share on CPU", percent(share(v.cpu, v.total))],
    ],
    rank: (v) => (v.failures ?? 0) * 1e9 + (v.requests ?? 0),
    course: {
      requests: { selector: service("service.requestCount.total", "sum"), format: (value) => unit(value, "") },
      failed: { selector: service("service.errors.total.count", "sum"), format: (value) => unit(value, "") },
      "response time p95": { selector: service("service.response.time", "percentile(95)"), format: micros },
    },
  },
  HOST: {
    selectors: { cpu: host("host.cpu.usage", "avg"), cpuMax: host("host.cpu.usage", "max"), memory: host("host.mem.usage", "avg"), disk: host("host.disk.usedPct", "max") },
    own: { iowait: host("host.cpu.iowait", "avg"), steal: host("host.cpu.steal", "avg"), diskTime: host("host.disk.utilTime", "max") },
    cells: (v) => [["CPU average", percent(v.cpu)], ["CPU peak", percent(v.cpuMax)], ["memory", percent(v.memory)], ["fullest disk", percent(v.disk)], ["CPU waiting for I/O", percent(v.iowait)], ["CPU steal", percent(v.steal)], ["busiest disk's active time, peak", percent(v.diskTime)]],
    rank: (v) => v.cpu ?? -1,
    course: { CPU: { selector: host("host.cpu.usage", "avg"), format: percent }, memory: { selector: host("host.mem.usage", "avg"), format: percent } },
  },
  PROCESS_GROUP_INSTANCE: {
    selectors: { cpu: process("tech.generic.cpu.usage", "avg"), cpuMax: process("tech.generic.cpu.usage", "max"), memory: process("tech.generic.mem.workingSetSize", "avg") },
    cells: (v) => [["CPU average, of the host", percent(v.cpu)], ["CPU peak", percent(v.cpuMax)], ["memory", bytes(v.memory)]],
    rank: (v) => v.cpu ?? -1,
    course: {},
  },
  CLOUD_APPLICATION: {
    selectors: { cpu: workload("kubernetes.workload.cpu_usage", "sum"), memory: workload("kubernetes.workload.memory_working_set", "sum"), desired: workload("kubernetes.workload.pods_desired", "sum"), throttled: workload("kubernetes.workload.cpu_throttled", "sum") },
    cells: (v) => [["CPU, all pods", unit(v.cpu, " millicores")], ["CPU throttled", unit(v.throttled, " millicores")], ["memory, all pods", bytes(v.memory)], ["pods desired", unit(v.desired, "")]],
    rank: (v) => v.cpu ?? -1,
    course: { CPU: { selector: workload("kubernetes.workload.cpu_usage", "sum"), format: (value) => unit(value, "m") }, memory: { selector: workload("kubernetes.workload.memory_working_set", "sum"), format: bytes } },
  },
  CONTAINER_GROUP_INSTANCE: {
    selectors: {
      cpu: container("containers.cpu.usageMilliCores", "avg"), cpuLimit: container("containers.cpu.limit", "avg"), cpuPercent: container("containers.cpu.usagePercent", "avg"),
      memory: container("containers.memory.residentSetBytes", "avg"), memoryLimit: container("containers.memory.limitBytes", "avg"), memoryPercent: container("containers.memory.usagePercent", "avg"),
    },
    cells: (v) => [["CPU", ofLimit(unit(v.cpu, " millicores"), v.cpuLimit, v.cpuPercent)], ["memory", ofLimit(bytes(v.memory), v.memoryLimit, v.memoryPercent)]],
    rank: (v) => Math.max(v.memoryLimit ? v.memoryPercent ?? -1 : -1, v.cpuLimit ? v.cpuPercent ?? -1 : -1),
    course: {},
  },
  APPLICATION: {
    selectors: { actions: application("apps.web.actionCount.category", "sum"), errors: application("apps.web.countOfErrors", "sum"), load: application("apps.web.actionDuration.load.browser", "avg") },
    own: { xhr: application("apps.web.actionDuration.xhr.browser", "avg"), affected: application("apps.web.percentageOfUserActionsAffectedByErrors", "avg") },
    cells: (v) => [["user actions", unit(v.actions, "")], ["errors", unit(v.errors, "")], ["user actions with an error", percent(v.affected)], ["page load, average", unit(v.load, " ms")], ["XHR action, average", unit(v.xhr, " ms")]],
    rank: (v) => v.actions ?? -1,
    course: { "user actions": { selector: application("apps.web.actionCount.category", "sum"), format: (value) => unit(value, "") }, errors: { selector: application("apps.web.countOfErrors", "sum"), format: (value) => unit(value, "") } },
  },
  KUBERNETES_NODE: {
    selectors: { cpu: node("kubernetes.node.cpu_usage", "sum"), cpuAll: node("kubernetes.node.cpu_allocatable", "avg"), memory: node("kubernetes.node.memory_working_set", "sum"), memoryAll: node("kubernetes.node.memory_allocatable", "avg") },
    cells: (v) => [["CPU, of what it can allocate", percent(share(v.cpu, v.cpuAll))], ["memory, of what it can allocate", percent(share(v.memory, v.memoryAll))]],
    rank: () => 0,
    course: {},
  },
};

type Neighbours = { title: string; type: string; relation: string };
const near = (title: string, type: string, relation: string): Neighbours => ({ title, type, relation });
/** Read from the neighbour's side: `fromRelationships.calls(X)` is what calls X. */
const NEIGHBOURS: Record<string, Neighbours[]> = {
  SERVICE: [
    near("Services it calls", "SERVICE", "toRelationships.calls"), near("Services that call it", "SERVICE", "fromRelationships.calls"), near("Web applications that call it", "APPLICATION", "fromRelationships.calls"),
    near("Processes it runs in", "PROCESS_GROUP_INSTANCE", "toRelationships.runsOnProcessGroupInstance"), near("Kubernetes workload", "CLOUD_APPLICATION", "toRelationships.isServiceOf"), near("Hosts it runs on", "HOST", "toRelationships.runsOnHost"),
  ],
  APPLICATION: [near("Services it calls", "SERVICE", "toRelationships.calls")],
  HOST: [near("Processes on it, by CPU", "PROCESS_GROUP_INSTANCE", "fromRelationships.isProcessOf"), near("Services on it, by failures", "SERVICE", "fromRelationships.runsOnHost")],
  PROCESS_GROUP: [near("Its processes", "PROCESS_GROUP_INSTANCE", "fromRelationships.isInstanceOf"), near("Hosts it runs on", "HOST", "toRelationships.runsOn"), near("Services in it, by failures", "SERVICE", "fromRelationships.runsOn")],
  CLOUD_APPLICATION: [
    near("Pods", "CLOUD_APPLICATION_INSTANCE", "fromRelationships.isInstanceOf"), near("Containers, closest to a limit first", "CONTAINER_GROUP_INSTANCE", "fromRelationships.isCgiOfCa"), near("Services in it, by failures", "SERVICE", "fromRelationships.isServiceOf"),
  ],
  KUBERNETES_NODE: [near("Pods", "CLOUD_APPLICATION_INSTANCE", "fromRelationships.runsOn")],
};

/** Types an analysis can be asked for. */
export const ANALYZABLE: ReadonlySet<string> = new Set([...Object.keys(NEIGHBOURS), "MOBILE_APPLICATION", "CUSTOM_APPLICATION"]);

// ---- Reading and describing -----------------------------------------------------------------------------

/** The window, the one right before it, and the same hours a day and a week earlier where those are different windows. */
export const periodsOf = ({ from, to }: Window): { label: string; window: Window }[] => {
  const start = Date.parse(from), end = Date.parse(to), length = end - start;
  const back = (label: string, by: number) => ({ label, window: { from: new Date(start - by).toISOString(), to: new Date(end - by).toISOString() } });
  return [
    { label: "in the window", window: { from, to } }, back(`the ${lasts(length)} before`, length),
    ...(length < DAY ? [back("one day earlier", DAY)] : []), ...(length < 7 * DAY ? [back("one week earlier", 7 * DAY)] : []),
  ];
};

const SHOWN_PROPERTIES = ["serviceType", "isExternalService", "agentTechnologyType", "osType", "osVersion", "monitoringMode", "hostGroupName", "logicalCpuCores", "namespaceName", "cloudApplicationDeploymentTypes", "workloadType", "processType"];
const describe = ({ id, type, name, firstSeen, lastSeen, properties }: EntityFacts, window: Window): string[] => {
  const facts = SHOWN_PROPERTIES.flatMap((key) => { const value = properties[key]; return value === undefined || value === null || (typeof value === "object" && !Array.isArray(value)) ? [] : [`${key} ${Array.isArray(value) ? value.slice(0, 5).join("/") : String(value)}`]; });
  const start = Date.parse(window.from), end = Date.parse(window.to);
  return [
    `${name} (${id}), type ${type || entityType(id)}${facts.length > 0 ? `; ${facts.join("; ")}` : ""}`,
    ...(firstSeen === null ? [] : [`First monitored ${minute(firstSeen)}${firstSeen >= start ? ": INSIDE the window. Nothing was measured before, so there is no baseline and an increase from zero is not a change" : firstSeen > start - 7 * DAY ? `, ${lasts(start - firstSeen)} before the window: there is no baseline from before that` : ""}`]),
    ...(lastSeen !== null && lastSeen < end - 15 * 60_000 ? [`Last seen ${minute(lastSeen)}: not reporting at the end of the window`] : []),
  ];
};

const written = (cells: Cell[]) => cells.flatMap(([label, text]) => (text === null ? [] : [`${label} ${text}`])).join("; ");

const neighbourLine = (kind: Kind | undefined, entity: EntityFacts, now: Figures | undefined, before: Figures | undefined, window: Window) => {
  const recent = entity.firstSeen !== null && entity.firstSeen > Date.parse(window.from) - 7 * DAY ? `first monitored ${minute(entity.firstSeen)}` : null;
  const p = entity.properties;
  const names = Array.isArray(p.containerNames) ? ` [${p.containerNames.join(", ")}]` : "";
  const pod = entity.type !== "CLOUD_APPLICATION_INSTANCE" ? [] : [
    typeof p.cloudApplicationInstancePhase === "string" ? `phase ${p.cloudApplicationInstancePhase}` : null,
    typeof p.containerRestartCount === "number" ? `container restarts ${p.containerRestartCount}` : null,
    typeof p.resourceDeletionTimestamp === "number" ? `deleted ${minute(p.resourceDeletionTimestamp)}` : null,
  ];
  // A neighbour first monitored inside the window has nothing before to show.
  const past = kind && before && !(entity.firstSeen !== null && entity.firstSeen >= Date.parse(window.from)) ? written(kind.cells(before)) : "";
  const parts = [kind ? (now ? written(kind.cells(now)) : "no data in the window") : null, past ? `before: ${past}` : null, ...pod, recent].filter(Boolean);
  return `${entity.name}${names} (${entity.id}): ${parts.join(" | ") || "no details"}`;
};

const readNeighbours = async (dt: DtClient, id: string, { title, type, relation }: Neighbours, window: Window, previous: Window): Promise<EvidenceSection | null> => {
  const selector = `type(${type}),${relation}(entityId("${id}"))`;
  const kind = KINDS[type];
  const [list, now, before] = await Promise.all([
    readEntities(dt, selector, window),
    kind ? readFigures(dt, window, kind.selectors, selector) : new Map<string, Figures>(),
    kind ? readFigures(dt, previous, kind.selectors, selector) : new Map<string, Figures>(),
  ]);
  if (list.items.length === 0) return null;
  // Pods have no figures: the newest first, since a replaced one stays in the list.
  const rank = (entity: EntityFacts) => (kind ? (now.has(entity.id) ? kind.rank(now.get(entity.id)!) : -2) : entity.firstSeen ?? 0);
  const sorted = [...list.items].sort((a, b) => rank(b) - rank(a) || a.name.localeCompare(b.name));
  const shown = sorted.slice(0, NEIGHBOURS_SHOWN);
  const lateRest = sorted.slice(NEIGHBOURS_SHOWN).filter(({ firstSeen }) => firstSeen !== null && firstSeen >= Date.parse(window.from));
  return {
    title: `${title} (${list.truncated ? `first ${NEIGHBOUR_CAP}` : list.items.length})`,
    lines: [
      ...shown.map((entity) => neighbourLine(kind, entity, now.get(entity.id), before.get(entity.id), window)),
      ...(sorted.length > shown.length ? [`${sorted.length - shown.length} more not listed${lateRest.length > 0 ? `; first monitored inside the window: ${lateRest.slice(0, NEW_SHOWN).map(({ name, id: other }) => `${name} (${other})`).join(", ")}${lateRest.length > NEW_SHOWN ? ` and ${lateRest.length - NEW_SHOWN} more` : ""}` : ""}`] : []),
    ],
  };
};

const readOwnFigures = async (dt: DtClient, entity: EntityFacts, kind: Kind, window: Window): Promise<EvidenceSection> => {
  const periods = periodsOf(window);
  const all = await Promise.all(periods.map(async (period) => {
    // Nothing to ask about a time before it existed.
    if (entity.firstSeen !== null && Date.parse(period.window.to) <= entity.firstSeen) return "not monitored yet";
    return (await readFigures(dt, period.window, { ...kind.selectors, ...kind.own }, `entityId("${entity.id}")`)).get(entity.id) ?? "no data";
  }));
  return {
    title: "Its figures (one value per period)",
    lines: periods.map(({ label, window: at }, index) => {
      const value = all[index]!;
      const partly = typeof value !== "string" && entity.firstSeen !== null && entity.firstSeen > Date.parse(at.from) ? ` [monitored only from ${minute(entity.firstSeen)}]` : "";
      return `${label} (${minute(Date.parse(at.from))} to ${minute(Date.parse(at.to))})${partly}: ${typeof value === "string" ? value : written(kind.cells(value))}`;
    }),
  };
};

const readOwnCourse = async (dt: DtClient, id: string, kind: Kind, window: Window): Promise<EvidenceSection | null> => {
  const entries = Object.entries(kind.course);
  if (entries.length === 0) return null;
  const { resolution, points } = await readCourse(dt, window, Object.fromEntries(entries.map(([label, { selector }]) => [label, selector])), `entityId("${id}")`);
  const long = Date.parse(window.to) - Date.parse(window.from) > DAY;
  const lines = entries.flatMap(([label, { format }]) => {
    const list = points[label] ?? [];
    return list.length > 0 ? [`${label}: ${list.map(({ at, value }) => `${minute(at).slice(long ? 5 : 11, 16)} ${format(value)}`).join(", ")}`] : [];
  });
  return lines.length > 0 ? { title: `Its course in steps of ${resolution} (UTC; each time is the end of its step, the last step may be incomplete)`, lines } : null;
};

const readOwnProblems = async ({ dt, links }: EvidenceSource, id: string, to: string): Promise<EvidenceSection> => {
  const { problems, truncated } = await readProblems(dt, links, { from: new Date(Date.parse(to) - 7 * DAY).toISOString(), to, tags: [], entity: id }, PROBLEM_CAP);
  return {
    title: "Davis problems on it in the 7 days up to the end of the window",
    lines: problems.length === 0 ? ["none"] : [
      `${truncated.length > 0 ? `more than ${PROBLEM_CAP}` : problems.length} in total, ${problems.filter(({ active }) => active).length} open${problems.length > PROBLEMS_SHOWN ? `; the latest ${PROBLEMS_SHOWN}` : ""}:`,
      ...problems.slice(0, PROBLEMS_SHOWN).map((problem) => `${problem.displayId} "${problem.title}" (problemId ${problem.problemId}), ${minute(Date.parse(problem.start))} to ${problem.end ? minute(Date.parse(problem.end)) : "now, open"}`),
    ],
  };
};

const readTypes = async (dt: DtClient, id: string, window: Window, previous: Window): Promise<EvidenceSection> => {
  const [now, before] = await Promise.all([readErrorTypes(dt, window, id), readErrorTypes(dt, previous, id)]);
  return { title: "Its errors by type", lines: [...new Set([...now.keys(), ...before.keys()])].map((type) => `${type}: ${number(now.get(type) ?? 0)} (before: ${number(before.get(type) ?? 0)})`) };
};

/** Only the entity itself has to be readable. A part that fails is named, so Claude can query it. */
export const readNodeEvidence = async (source: EvidenceSource, id: string, window: Window): Promise<NodeEvidence> => {
  const { dt } = source;
  const entity = await readEntity(dt, id, window);
  const type = entityType(id);
  const kind = KINDS[type];
  const previous = periodsOf(window)[1]!.window;
  const parts = await Promise.all([
    ...(kind ? [settle("its figures", readOwnFigures(dt, entity, kind, window)), settle("its course", readOwnCourse(dt, id, kind, window))] : []),
    ...(type === "APPLICATION" ? [settle("its errors by type", readTypes(dt, id, window, previous))] : []),
    ...(NEIGHBOURS[type] ?? []).map((neighbours) => settle(neighbours.title.toLowerCase(), readNeighbours(dt, id, neighbours, window, previous))),
    settle("its problems", readOwnProblems(source, id, window.to)),
  ]);
  const failed = parts.flatMap((part) => (part.failed ? [`${part.failed.part}: ${part.failed.message.slice(0, 200)}`] : []));
  return {
    entity,
    sections: [
      { title: "The entity", lines: describe(entity, window) },
      ...parts.flatMap(({ value }) => (value && value.lines.length > 0 ? [value] : [])),
      ...(failed.length > 0 ? [{ title: "Could not be read here", lines: failed }] : []),
    ],
  };
};
