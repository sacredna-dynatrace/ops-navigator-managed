/**
 * A problem as rings around its origin. Pure: the BFF builds it from the problem and the service
 * snapshot, the screen draws it.
 *
 * For a service, ring 1 is what calls it and each further ring calls the ring inside it, ending with
 * the RUM applications: "who is exposed if this breaks". For a host, process or Kubernetes entity,
 * ring 1 is the services running there. A RUM application is where the calls start, so nothing calls
 * it; its rings run the other way, through the services it depends on.
 *
 * Davis's verdict is laid over the rings: affected entities are red, the rest is drawn muted.
 */
import { entityType, isFrontend, type Problem } from "./problem.js";

/** A service and what it is connected to, from the entities API's relationships. */
export type ServiceInfo = {
  id: string;
  name: string;
  type: string;
  /** Services calling this one. */
  calledBy: string[];
  /** RUM applications calling this one. */
  frontends: string[];
  /** Everything it runs on or in: hosts, process groups and instances, workloads, namespaces, clusters. */
  runsOn: string[];
  tags: string[];
};

export type BlastNode = {
  id: string;
  name: string;
  kind: "root" | "service" | "frontend" | "entity";
  ring: number;
  parent: string | null;
  affected: boolean;
  /** The edge to the parent: a call, the placement of a service, or a grouped event. */
  relation: "calls" | "runs on" | "affected" | "event";
  /** One of a problem's concurrent events, with no causal link to the others. */
  event?: boolean;
  /** Called by its parent, not calling it: the edge runs outward. */
  downstream?: boolean;
  /** A failing dependency the root and at least one other flagged service call: the likelier cause. */
  shared?: boolean;
};

export type BlastLayout = {
  /** `callees` when the origin is a RUM application: the rings are what it depends on. */
  direction: "callers" | "callees";
  nodes: BlastNode[];
  /** Nodes per ring that did not fit. */
  hidden: number[];
  affectedShown: number;
  /** In the dependency fan, not flagged by Davis. */
  exposedShown: number;
  downstreamShown: number;
  shared: { id: string; name: string; callers: number }[];
};

/** Rings of services past the centre. More reads as noise. */
const CALLER_RINGS = 2;
const CALLEE_RINGS = 3;
/** A ring beyond this many nodes says "+N more" instead of overlapping. Affected nodes go first. */
export const RING_CAP = 14;

export const buildBlastLayout = (problem: Problem, services: ReadonlyMap<string, ServiceInfo>, frontendNames: ReadonlyMap<string, string>): BlastLayout => {
  const affectedIds = new Set(problem.affected.map((entity) => entity.id));
  const affectedNames = new Map(problem.affected.map((entity) => [entity.id, entity.name]));
  const nameOf = (id: string) => services.get(id)?.name ?? affectedNames.get(id) ?? frontendNames.get(id) ?? id;
  const all = [...services.values()];
  const root = problem.originEntity?.id ?? null;
  const rootId = root ?? `problem:${problem.displayId}`;
  const direction = root && isFrontend(root) ? "callees" : "callers";

  const placed = new Map<string, BlastNode>();
  const centre: BlastNode = {
    id: rootId, name: problem.originEntity?.name ?? `${problem.affected.length} events`,
    kind: "root", ring: 0, parent: null, affected: problem.origin !== "events", relation: "affected",
  };
  placed.set(rootId, centre);
  const rings: BlastNode[][] = [[centre]];
  const hidden: number[] = [0];

  const place = (ring: number, candidates: BlastNode[]): BlastNode[] => {
    const fresh = new Map<string, BlastNode>();
    for (const node of candidates) if (!placed.has(node.id) && !fresh.has(node.id)) fresh.set(node.id, node);
    // Confirmed first, then alphabetical, so the cap never hides what Davis flagged behind what it did not.
    const sorted = [...fresh.values()].sort((a, b) => Number(b.affected) - Number(a.affected) || a.name.localeCompare(b.name));
    const kept = sorted.slice(0, RING_CAP);
    for (const node of kept) placed.set(node.id, node);
    rings[ring] = kept;
    hidden[ring] = sorted.length - kept.length;
    return kept;
  };
  const nodeOf = (id: string, ring: number, parent: string, relation: BlastNode["relation"]): BlastNode => ({
    id, name: nameOf(id),
    kind: entityType(id) === "SERVICE" ? "service" : isFrontend(id) ? "frontend" : "entity",
    ring, parent, affected: affectedIds.has(id), relation,
  });
  const flaggedCallers = (id: string) => (services.get(id)?.calledBy ?? []).filter((caller) => caller === root || affectedIds.has(caller));

  const finish = (): BlastLayout => {
    const nodes = rings.flat();
    const outer = nodes.filter((node) => node.kind !== "root");
    return {
      direction, nodes, hidden: Array.from(hidden, (count) => count ?? 0),
      affectedShown: outer.filter((node) => node.affected).length,
      exposedShown: outer.filter((node) => !node.affected && !node.event).length,
      downstreamShown: outer.filter((node) => node.downstream).length,
      shared: nodes.filter((node) => node.shared).map((node) => ({ id: node.id, name: node.name, callers: flaggedCallers(node.id).length })),
    };
  };

  // Concurrent events stop at the events themselves: with no causal link there is no dependency fan.
  if (!root) {
    place(1, problem.affected.map((entity) => ({ ...nodeOf(entity.id, 1, rootId, "event"), affected: false, event: true })));
    return finish();
  }

  if (direction === "callees") {
    const direct = all.filter((service) => service.frontends.includes(root)).map((service) => ({ ...nodeOf(service.id, 1, rootId, "calls"), downstream: true }));
    const callees = (id: string) => all.filter((service) => service.calledBy.includes(id));
    // Reached through the calls, a flagged service belongs there; anything else Davis flagged goes next to the centre.
    const reached = new Set(direct.map((node) => node.id));
    let edge = [...reached];
    for (let ring = 2; ring <= CALLEE_RINGS; ring += 1) {
      edge = edge.flatMap((id) => callees(id).map((service) => service.id)).filter((id) => !reached.has(id));
      for (const id of edge) reached.add(id);
    }
    const others = problem.affected.filter((entity) => entity.id !== root && !reached.has(entity.id)).map((entity) => nodeOf(entity.id, 1, rootId, "affected"));
    let previous = place(1, [...direct, ...others]);
    for (let ring = 2; ring <= CALLEE_RINGS; ring += 1) {
      previous = place(ring, previous.flatMap((inner) => callees(inner.id).map((service) => ({ ...nodeOf(service.id, ring, inner.id, "calls"), downstream: true }))));
    }
    return finish();
  }

  const firstRing: BlastNode[] = [];
  const rootService = services.get(root);
  // What the root calls that Davis flagged with it. Unflagged dependencies are left out: a healthy
  // database says nothing about this problem, and its callers would crowd the rings.
  const dependencies = rootService
    ? all.filter((service) => service.id !== root && affectedIds.has(service.id) && service.calledBy.includes(root))
    : [];
  for (const service of dependencies) {
    firstRing.push({ ...nodeOf(service.id, 1, rootId, "calls"), downstream: true, shared: flaggedCallers(service.id).length >= 2 });
  }
  if (rootService) for (const caller of rootService.calledBy) firstRing.push(nodeOf(caller, 1, rootId, "calls"));
  else for (const service of all) if (service.runsOn.includes(root)) firstRing.push(nodeOf(service.id, 1, rootId, "runs on"));

  // A flagged service that calls one of those dependencies is drawn there, in ring 2, by the caller loop.
  const callsDependency = (id: string) => dependencies.some((service) => service.calledBy.includes(id));
  // Whatever Davis flagged and the calls do not reach still belongs on the map, next to the centre.
  // Applications wait: they belong in the outer ring when they call something on the map.
  for (const entity of problem.affected) {
    if (entity.id === root || isFrontend(entity.id) || callsDependency(entity.id) || firstRing.some((node) => node.id === entity.id)) continue;
    firstRing.push(nodeOf(entity.id, 1, rootId, "affected"));
  }
  const onMap = new Set([root, ...firstRing.map((node) => node.id)]);
  let edge = [...onMap];
  for (let ring = 2; ring <= CALLER_RINGS; ring += 1) {
    edge = edge.flatMap((id) => services.get(id)?.calledBy ?? []);
    for (const id of edge) onMap.add(id);
  }
  const reachesMap = (id: string) => [...onMap].some((service) => services.get(service)?.frontends.includes(id));
  for (const entity of problem.affected) if (isFrontend(entity.id) && !reachesMap(entity.id)) firstRing.push(nodeOf(entity.id, 1, rootId, "affected"));

  let previous = place(1, firstRing);
  for (let ring = 2; ring <= CALLER_RINGS; ring += 1) {
    previous = place(ring, previous.flatMap((inner) => (services.get(inner.id)?.calledBy ?? []).map((caller) => nodeOf(caller, ring, inner.id, "calls"))));
  }
  // Outermost: the RUM applications calling anything already on the map - where the end users are.
  const outer = CALLER_RINGS + 1;
  place(outer, [...placed.keys()].flatMap((id) => (services.get(id)?.frontends ?? []).map((app) => nodeOf(app, outer, id, "calls"))));
  return finish();
};
