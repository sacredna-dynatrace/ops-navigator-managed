/**
 * Every service with who calls it and where it runs, read in one paged list (scope `entities.read`).
 *
 * The graph of a problem is then assembled in memory. Walking the relationships from the problem
 * outward would cost calls per ring and per problem; this costs a few calls per cache period.
 */
import type { TagsResponse, Truncation } from "@opsnav/shared/api-types";
import type { ServiceInfo } from "@opsnav/shared/blastLayout";
import { entityType, isFrontend } from "@opsnav/shared/problem";
import type { DtClient } from "./client.js";

type Relationships = Record<string, { id: string; type: string }[]>;
type ApiService = {
  entityId: string; displayName?: string; properties?: { serviceType?: string };
  fromRelationships?: Relationships; toRelationships?: Relationships; tags?: { stringRepresentation?: string }[]; managementZones?: { name?: string }[];
};

export type TopologyService = ServiceInfo & { zones: string[] };
export type Topology = { services: Map<string, TopologyService>; frontendNames: Map<string, string>; truncated: Truncation[] };

const SERVICE_CAP = 5000;
const FRONTEND_CAP = 1000;
const PAGE_SIZE = 500;

/** Service → where it runs, and the reverse names the API uses for namespaces and clusters. */
const PLACED_FROM = ["runsOn", "runsOnHost", "runsOnProcessGroupInstance", "isServiceOfProcessGroup", "isServiceOf"];
const PLACED_TO = ["isNamespaceOfService", "isClusterOfService"];

export const readTopology = async (dt: DtClient, window: { from: string; to?: string }): Promise<Topology> => {
  const list = <T>(type: string, cap: number, fields?: string) =>
    dt.pages<T>("/api/v2/entities", { entitySelector: `type(${type})`, ...window, pageSize: PAGE_SIZE, fields }, "entities", cap);
  const [services, ...frontends] = await Promise.all([
    list<ApiService>("SERVICE", SERVICE_CAP, "+fromRelationships,+toRelationships,+properties.serviceType,+tags,+managementZones"),
    ...["APPLICATION", "MOBILE_APPLICATION", "CUSTOM_APPLICATION"].map((type) => list<{ entityId: string; displayName?: string }>(type, FRONTEND_CAP)),
  ]);
  return {
    services: new Map(services.items.map((item) => [item.entityId, toService(item)])),
    frontendNames: new Map(frontends.flatMap((page) => page.items.map((item) => [item.entityId, item.displayName || item.entityId] as const))),
    truncated: [
      ...(services.truncated ? [{ kind: "services", count: services.items.length, cap: SERVICE_CAP }] : []),
      ...(frontends.some((page) => page.truncated) ? [{ kind: "applications", count: FRONTEND_CAP, cap: FRONTEND_CAP }] : []),
    ],
  };
};

const toService = (item: ApiService): TopologyService => {
  const ids = (relationships: Relationships | undefined, names: string[]) => [...new Set(names.flatMap((name) => (relationships?.[name] ?? []).map((entity) => entity.id)))];
  const callers = ids(item.toRelationships, ["calls"]);
  return {
    id: item.entityId, name: item.displayName || item.entityId, type: item.properties?.serviceType ?? "",
    calledBy: callers.filter((id) => entityType(id) === "SERVICE"),
    frontends: callers.filter(isFrontend),
    runsOn: [...ids(item.fromRelationships, PLACED_FROM), ...ids(item.toRelationships, PLACED_TO)],
    tags: (item.tags ?? []).flatMap((tag) => (tag.stringRepresentation ? [tag.stringRepresentation] : [])),
    zones: (item.managementZones ?? []).flatMap((zone) => (zone.name ? [zone.name] : [])),
  };
};

/** Service tags with how many services carry each, most used first. */
export const tagsOf = (topology: Topology): TagsResponse => {
  const counts = new Map<string, number>();
  for (const service of topology.services.values()) for (const tag of new Set(service.tags)) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  return {
    tags: [...counts].map(([tag, count]) => ({ tag, count })).sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag)),
    truncated: topology.truncated.filter((item) => item.kind === "services"),
  };
};
