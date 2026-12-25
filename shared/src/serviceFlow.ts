/**
 * The service call graph laid out by call depth, and the rule that draws a service red. Pure, so it
 * is tested without a browser. Ported from the SaaS app's ServiceFlowGraph.tsx; the drawing stays in
 * web/src/components/ServiceFlowGraph.tsx.
 */
import type { FlowApp, FlowService } from "./api-types.js";

/** Response times are in microseconds, as `builtin:service.response.time` reports them. */
export type FlowRate = { perMinute: number; failureRate: number; p50: number | null; p95: number | null };

export type FlowNode = {
  id: string;
  name: string;
  kind: "app" | "service";
  type: string;
  depth: number;
  row: number;
  /** Calls to services left out by the column cap or past the last column. */
  hiddenCalls: number;
  /** Not among the timeframe's services, so it has no callees to follow. */
  unknown: boolean;
};
export type FlowEdge = { source: string; target: string; back: boolean };
export type ServiceFlowLayout = {
  nodes: FlowNode[];
  edges: FlowEdge[];
  /** Per column: services related to the flow that the cap left out. */
  hidden: number[];
  /** Columns there would have been past MAX_DEPTH. */
  deeper: boolean;
  /** Heading per column index; a column without one continues the column before it. */
  columnLabels: Map<number, string>;
  /** Services drawn in the "No service calls" columns (whole-tenant view only). */
  isolatedCount: number;
};

/**
 * Where a flow starts: one RUM application, one service, or the whole tenant - every RUM
 * application and every service, the ones no RUM application reaches included.
 */
export type FlowStart = { kind: "all"; apps: FlowApp[] } | { kind: "app"; app: FlowApp } | { kind: "service"; id: string };

/**
 * Service columns past the entry column. Longest call chains ran 17 deep on tenant D's whole-tenant
 * view; this only guards against a pathological graph.
 */
export const MAX_DEPTH = 30;
/**
 * What draws a service red: a failure share, a slow p50 or p95, or an open Davis problem - the user
 * picks. The default, 5% failed, matches the map's error highlight. Every threshold is kept, so
 * switching back restores the one the user set; p50 has its own, as it sits far below p95.
 */
export type AlertRule = { kind: "failure" | "median" | "slow" | "problem"; percent: number; /** For p50. */ medianMs: number; /** For p95. */ ms: number };
export const DEFAULT_ALERT: AlertRule = { kind: "failure", percent: 5, medianMs: 500, ms: 1000 };
/** The response time rules: which percentile each goes by, and its threshold. Null for the others. */
export const slowRule = (rule: AlertRule) => rule.kind === "median" ? { percentile: "p50" as const, ms: rule.medianMs } : rule.kind === "slow" ? { percentile: "p95" as const, ms: rule.ms } : null;
/** As the legend and the summary line say it: "failing (≥5% failed)". */
export const alertLabel = (rule: AlertRule) => {
  const slow = slowRule(rule);
  if (slow) return `slow (${slow.percentile} ≥ ${slow.ms.toLocaleString()} ms)`;
  return rule.kind === "failure" ? `failing (≥${rule.percent}% failed)` : "with an open problem";
};
/** A service with no requests in the timeframe is never failing or slow; a problem counts regardless. */
export const isAlerted = (rule: AlertRule, rate: FlowRate | undefined, hasProblem: boolean) => {
  if (rule.kind === "problem") return hasProblem;
  if (!rate || rate.perMinute <= 0) return false;
  const slow = slowRule(rule);
  if (!slow) return rate.failureRate >= rule.percent;
  const micros = rate[slow.percentile];
  return micros !== null && micros / 1000 >= slow.ms;
};

/** Callees other than the service itself: a self-call is not a step in the flow. */
const calleesOf = (services: Map<string, FlowService>, id: string) => (services.get(id)?.calls ?? []).filter((callee) => callee !== id);

/**
 * Where the whole-tenant view starts: every service a RUM application calls first, and every service
 * no other service calls. What that leaves unreached sits in a cycle nothing outside calls into (A
 * calls B calls A), so the busiest of each such group starts one more walk. Services that neither
 * call nor are called by another service are returned apart, for a column of their own.
 */
const tenantRoots = (apps: FlowApp[], services: Map<string, FlowService>, rates: Map<string, FlowRate>) => {
  const called = new Set<string>();
  for (const service of services.values()) for (const callee of calleesOf(services, service.id)) called.add(callee);
  const entries = new Set(apps.flatMap((app) => app.entries));
  const isolated = [...services.keys()].filter((id) => !entries.has(id) && !called.has(id) && calleesOf(services, id).length === 0);
  const isolatedSet = new Set(isolated);
  const roots = [...entries, ...[...services.keys()].filter((id) => !entries.has(id) && !called.has(id) && !isolatedSet.has(id))];
  const reached = new Set<string>();
  const walk = (from: string[]) => {
    let frontier = from.filter((id) => !reached.has(id));
    for (const id of frontier) reached.add(id);
    while (frontier.length > 0) {
      const next: string[] = [];
      for (const id of frontier) for (const callee of calleesOf(services, id)) if (!reached.has(callee)) { reached.add(callee); next.push(callee); }
      frontier = next;
    }
  };
  walk(roots);
  const busiestFirst = (a: string, b: string) => (rates.get(b)?.perMinute ?? 0) - (rates.get(a)?.perMinute ?? 0) || a.localeCompare(b);
  for (const id of [...services.keys()].filter((key) => !reached.has(key) && !isolatedSet.has(key)).sort(busiestFirst)) {
    if (reached.has(id)) continue;
    roots.push(id);
    walk([id]);
  }
  return { roots, isolated };
};

/**
 * Builds the columns for one flow. Pure, so the page can show the counts the graph will draw.
 * `perColumn` 0 draws every service.
 */
export const buildServiceFlow = (start: FlowStart, services: Map<string, FlowService>, rates: Map<string, FlowRate>, perColumn: number, { isolated = true, alerted = new Set<string>() }: { isolated?: boolean; alerted?: Set<string> } = {}): ServiceFlowLayout => {
  const cap = perColumn > 0 ? perColumn : Number.POSITIVE_INFINITY;
  const nodes: FlowNode[] = [];
  const placed = new Map<string, FlowNode>();
  const hidden: number[] = [0];
  const columnLabels = new Map<number, string>();
  let isolatedCount = 0;
  const nameOf = (id: string) => services.get(id)?.name ?? id;
  const serviceNode = (id: string, depth: number): FlowNode => {
    const service = services.get(id);
    return { id, name: nameOf(id), kind: "service", type: service?.type ?? "", depth, row: 0, hiddenCalls: 0, unknown: !service };
  };
  // What fills the slots: highlighted services first, so the cap never hides the one that is broken,
  // then the busiest.
  const rank = (ids: string[]) => [...ids].sort((a, b) => Number(alerted.has(b)) - Number(alerted.has(a))
    || (rates.get(b)?.perMinute ?? 0) - (rates.get(a)?.perMinute ?? 0)
    || nameOf(a).localeCompare(nameOf(b)));

  const apps = start.kind === "all" ? start.apps : start.kind === "app" ? [start.app] : [];
  const tenant = start.kind === "all" ? tenantRoots(apps, services, rates) : null;
  const roots = [...new Set(tenant ? tenant.roots : start.kind === "app" ? start.app.entries : start.kind === "service" ? [start.id] : [])];
  const appEntries = new Map<string, string[]>();
  apps.forEach((app, row) => {
    const node: FlowNode = { id: `app:${app.id}`, name: app.name, kind: "app", type: "RUM application", depth: 0, row, hiddenCalls: 0, unknown: false };
    nodes.push(node);
    placed.set(node.id, node);
    appEntries.set(node.id, app.entries);
  });
  if (apps.length > 0) columnLabels.set(0, apps.length === 1 ? "RUM application" : "RUM applications");
  columnLabels.set(1, start.kind === "service" ? "Selected service" : start.kind === "all" ? "Entry points" : "Entry services");

  // Everything reachable, and which of its calls close a cycle: a depth-first walk from the roots
  // marks a call to a service still on the walk's stack. Those are the only calls drawn backwards.
  const state = new Map<string, "open" | "done">();
  const cycleCalls = new Set<string>();
  const callKey = (from: string, to: string) => `${from}>${to}`;
  for (const root of roots) {
    if (state.has(root)) continue;
    const stack: { id: string; next: number }[] = [{ id: root, next: 0 }];
    state.set(root, "open");
    while (stack.length > 0) {
      const top = stack.at(-1)!;
      const callees = calleesOf(services, top.id);
      if (top.next >= callees.length) { state.set(top.id, "done"); stack.pop(); continue; }
      const callee = callees[top.next]!;
      top.next += 1;
      const seen = state.get(callee);
      if (seen === "open") cycleCalls.add(callKey(top.id, callee));
      else if (!seen) { state.set(callee, "open"); stack.push({ id: callee, next: 0 }); }
    }
  }
  const reachable = [...state.keys()];
  const forwardCallees = (id: string) => calleesOf(services, id).filter((callee) => state.has(callee) && !cycleCalls.has(callKey(id, callee)));

  /**
   * Depth is the longest call chain from a root, not the shortest. With the shortest, a database
   * that one service reaches in two hops and another in four sat in column 2, and the second
   * service's call to it pointed backwards - 228 of 414 calls on tenant D's whole-tenant view. With
   * the longest every call that is not part of a cycle points right, sometimes across a column.
   */
  const indegree = new Map(reachable.map((id) => [id, 0]));
  for (const id of reachable) for (const callee of forwardCallees(id)) indegree.set(callee, (indegree.get(callee) ?? 0) + 1);
  const depthOf = new Map<string, number>(reachable.map((id) => [id, 1]));
  const queue = reachable.filter((id) => (indegree.get(id) ?? 0) === 0);
  while (queue.length > 0) {
    const id = queue.shift() as string;
    for (const callee of forwardCallees(id)) {
      depthOf.set(callee, Math.max(depthOf.get(callee) ?? 1, (depthOf.get(id) ?? 1) + 1));
      const left = (indegree.get(callee) ?? 1) - 1;
      indegree.set(callee, left);
      if (left === 0) queue.push(callee);
    }
  }
  const callersOf = new Map<string, string[]>();
  for (const id of reachable) for (const callee of forwardCallees(id)) callersOf.set(callee, [...(callersOf.get(callee) ?? []), id]);
  for (const [appId, entries] of appEntries) for (const entry of entries) callersOf.set(entry, [...(callersOf.get(entry) ?? []), appId]);

  // Column by column: a service is drawn when a root, or when something drawn calls it - a service
  // the cap left out does not pull in what only it calls, as no drawn line would lead there.
  const deepest = Math.max(0, ...depthOf.values());
  const deeper = deepest > MAX_DEPTH + 1;
  const rootSet = new Set(roots);
  for (let depth = 1; depth <= Math.min(deepest, MAX_DEPTH + 1); depth += 1) {
    if (depth > 1) columnLabels.set(depth, `Call depth ${depth}`);
    const candidates = reachable.filter((id) => depthOf.get(id) === depth && (rootSet.has(id) || (callersOf.get(id) ?? []).some((caller) => placed.has(caller))));
    const ranked = rank(candidates);
    const kept = ranked.slice(0, cap);
    hidden[depth] = ranked.length - kept.length;
    // Where they sit: next to the callers already drawn, so lines run mostly straight.
    const meanCallerRow = (id: string) => {
      const callers = (callersOf.get(id) ?? []).flatMap((caller) => { const node = placed.get(caller); return node ? [node.row] : []; });
      return callers.length > 0 ? callers.reduce((sum, row) => sum + row, 0) / callers.length : Number.POSITIVE_INFINITY;
    };
    const ordered = kept.map((id) => ({ id, at: meanCallerRow(id) })).sort((a, b) => a.at - b.at || nameOf(a.id).localeCompare(nameOf(b.id)));
    ordered.forEach(({ id }, row) => { const node = { ...serviceNode(id, depth), row }; nodes.push(node); placed.set(id, node); });
  }

  // Services with no calls either way: one column after the flow, wrapped into as many columns as it
  // takes to stay no taller than the flow, so a long list does not stretch the canvas downwards.
  if (isolated && tenant && tenant.isolated.length > 0) {
    const ranked = rank(tenant.isolated);
    const kept = ranked.slice(0, cap);
    const first = Math.max(0, ...nodes.map((node) => node.depth)) + 1;
    const perWrap = Math.max(6, ...nodes.map((node) => node.row + 1));
    kept.forEach((id, index) => {
      const node = { ...serviceNode(id, first + Math.floor(index / perWrap)), row: index % perWrap };
      nodes.push(node);
      placed.set(id, node);
    });
    columnLabels.set(first, "No service calls");
    hidden[first] = ranked.length - kept.length;
    isolatedCount = kept.length;
  }

  const edges: FlowEdge[] = [];
  for (const node of nodes) {
    const targets = node.kind === "app" ? appEntries.get(node.id) ?? [] : calleesOf(services, node.id);
    for (const target of new Set(targets)) {
      const other = placed.get(target);
      if (!other) { node.hiddenCalls += 1; continue; }
      edges.push({ source: node.id, target, back: other.depth <= node.depth });
    }
  }
  return { nodes, edges, hidden, deeper, columnLabels, isolatedCount };
};

/**
 * Only what a node's flow touches: everything upstream and downstream of it over the forward calls,
 * plus its own calls that close a cycle. Rows close up and empty columns drop out, so the path is
 * drawn as compactly as a flow of its own; each column keeps its heading, so "Call depth 4" next to
 * "Call depth 2" still says how deep it sits in the whole flow.
 */
export const relatedOnly = (layout: ServiceFlowLayout, id: string): ServiceFlowLayout => relatedTo(layout, new Set([id]));

/**
 * The same for several nodes at once - the services a segment or tag picked: every path through any of
 * them, the rest dropped. A chain is never cut in the middle, so what is drawn did happen.
 */
export const relatedTo = (layout: ServiceFlowLayout, ids: ReadonlySet<string>): ServiceFlowLayout => {
  const keep = pathThroughAll(ids, layout.edges.filter((edge) => !edge.back));
  const isPicked = (edge: FlowEdge) => ids.has(edge.source) || ids.has(edge.target);
  for (const edge of layout.edges) if (edge.back && isPicked(edge)) { keep.add(edge.source); keep.add(edge.target); }
  const kept = layout.nodes.filter((node) => keep.has(node.id));
  const depths = [...new Set(kept.map((node) => node.depth))].sort((a, b) => a - b);
  const newDepth = new Map(depths.map((depth, index) => [depth, index]));
  const labelOf = (depth: number) => {
    for (let at = depth; at >= 0; at -= 1) { const label = layout.columnLabels.get(at); if (label !== undefined) return label; }
    return "";
  };
  const columnLabels = new Map<number, string>();
  depths.forEach((depth, index) => { const label = labelOf(depth); if (index === 0 || label !== labelOf(depths[index - 1]!)) columnLabels.set(index, label); });
  const rowIn = new Map<number, number>();
  const nodes = [...kept].sort((a, b) => a.depth - b.depth || a.row - b.row).map((node) => {
    const depth = newDepth.get(node.depth) ?? 0;
    const row = rowIn.get(depth) ?? 0;
    rowIn.set(depth, row + 1);
    return { ...node, depth, row };
  });
  const edges = layout.edges.filter((edge) => keep.has(edge.source) && keep.has(edge.target) && (!edge.back || isPicked(edge)));
  const isolatedCount = kept.filter((node) => labelOf(node.depth) === "No service calls").length;
  return { nodes, edges, hidden: [], deeper: false, columnLabels, isolatedCount };
};

const TYPE_LABELS: Record<string, string> = {
  WEB_REQUEST_SERVICE: "Web request", WEB_SERVICE: "Web service", DATABASE_SERVICE: "Database",
  EXTERNAL: "External", MESSAGING_SERVICE: "Messaging", RMI_SERVICE: "RMI", CUSTOM_SERVICE: "Custom",
  QUEUE_LISTENER_SERVICE: "Queue listener", BACKGROUND_ACTIVITY: "Background activity", RPC_SERVICE: "RPC", RUM_APPLICATION: "RUM application",
};
export const serviceTypeLabel = (type: string) => TYPE_LABELS[type] ?? (type ? type.toLowerCase().replace(/_/g, " ") : "Service");

export const formatRate = (perMinute: number) => perMinute >= 100 ? `${Math.round(perMinute).toLocaleString()}/min` : perMinute >= 1 ? `${perMinute.toFixed(1)}/min` : perMinute > 0 ? `${perMinute.toFixed(2)}/min` : "no requests";
/** A response time metric, microseconds, as milliseconds. */
export const formatMs = (micros: number) => `${(micros / 1000).toLocaleString(undefined, { maximumFractionDigits: micros >= 100_000 ? 0 : 1 })} ms`;
export const formatFailed = (rate: FlowRate) => `${rate.failureRate.toFixed(rate.failureRate >= 10 ? 0 : 1)}% failed`;
/**
 * A service's traffic and the number the red rule goes by. A slow service drawn red beside its
 * failure share read as if the share were what made it red. `alerted` matters for the problem rule
 * only, which has no number.
 */
export const describeRate = (rate: FlowRate | undefined, rule: AlertRule, alerted: boolean) => {
  const problem = rule.kind === "problem" && alerted ? " · open problem" : "";
  if (!rate) return `no request data${problem}`;
  if (rule.kind === "problem" || rate.perMinute <= 0) return formatRate(rate.perMinute) + problem;
  const slow = slowRule(rule);
  if (slow) {
    const micros = rate[slow.percentile];
    return formatRate(rate.perMinute) + (micros === null ? "" : ` · ${slow.percentile} ${formatMs(micros)}`);
  }
  return `${formatRate(rate.perMinute)} · ${formatFailed(rate)}`;
};
/** Everything upstream and downstream of a node over the forward calls, for the highlight. Back calls are left out: through a cycle every node is upstream of every other. */
/** `pathThrough` from several nodes: walked from all of them at once, which reaches the same as one walk each. */
export const pathThroughAll = (ids: Iterable<string>, edges: FlowEdge[]) => {
  const walk = (next: (edge: FlowEdge) => [string, string]) => {
    const reached = new Set(ids);
    let frontier = new Set(reached);
    while (frontier.size > 0) {
      const step = new Set<string>();
      for (const edge of edges) {
        const [here, there] = next(edge);
        if (frontier.has(here) && !reached.has(there)) { reached.add(there); step.add(there); }
      }
      frontier = step;
    }
    return reached;
  };
  return new Set([...walk((edge) => [edge.source, edge.target]), ...walk((edge) => [edge.target, edge.source])]);
};

export const pathThrough = (id: string, edges: FlowEdge[]) => {
  const walk = (from: string, next: (edge: FlowEdge) => [string, string]) => {
    const reached = new Set([from]);
    let frontier = [from];
    while (frontier.length > 0) {
      const step: string[] = [];
      for (const edge of edges) {
        const [here, there] = next(edge);
        if (frontier.includes(here) && !reached.has(there)) { reached.add(there); step.push(there); }
      }
      frontier = step;
    }
    return reached;
  };
  const down = walk(id, (edge) => [edge.source, edge.target]);
  const up = walk(id, (edge) => [edge.target, edge.source]);
  return new Set([...down, ...up]);
};

/**
 * From this many calls on, the resting lines are drawn thin, faint and still, and only the hovered
 * or selected node's path streams. With every call streaming, a few hundred lines running into the
 * same databases read as one solid band.
 */
const QUIET_FROM = 150;
export const isQuiet = (layout: ServiceFlowLayout) => layout.edges.filter((edge) => !edge.back).length >= QUIET_FROM;
