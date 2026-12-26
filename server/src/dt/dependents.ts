/** Who depends on processes or hosts: their services, what calls those, and how much (scopes `entities.read`, `metrics.read`). */
import type { DtClient } from "./client.js";
import { readPerEntity } from "./metrics.js";

type Window = { from: string; to: string };
type Item = {
  entityId: string; displayName?: string; properties?: { hasPublicTraffic?: boolean; listenPorts?: number[] };
  fromRelationships?: { runsOnProcessGroupInstance?: { id: string }[]; runsOnHost?: { id: string }[] }; toRelationships?: { calls?: { id: string; type: string }[] };
};
/** `callers`: the web applications or services that call it. */
type Caller = { id: string; name: string; application: boolean; callers: Caller[] };
export type DependentService = { id: string; name: string; runsOn: string[]; /** null: the metric could not be read. */ requests: number | null; callers: Caller[]; callerCount: number };
export type Dependents = { processes: { id: string; publicTraffic: boolean | null; ports: number[] }[]; services: DependentService[]; truncated: boolean };

export const SERVICES_CAP = 50;
const CALLERS_CAP = 50;
const CALLERS_PER_SERVICE = 8;
const idsOf = (ids: string[]) => `entityId(${ids.map((id) => JSON.stringify(id)).join(",")})`;
const isApplication = (type: string) => type.endsWith("APPLICATION") && type !== "CLOUD_APPLICATION";

/** `ids` are all processes or all hosts. */
export const readDependents = async (dt: DtClient, ids: string[], window: Window): Promise<Dependents> => {
  const onHosts = ids[0]!.startsWith("HOST-");
  const relation = onHosts ? "runsOnHost" as const : "runsOnProcessGroupInstance" as const;
  const entities = (entitySelector: string, fields: string, cap: number) => dt.pages<Item>("/api/v2/entities", { entitySelector, ...window, fields, pageSize: cap }, "entities", cap);
  const [processes, services] = await Promise.all([
    onHosts ? null : entities(idsOf(ids), "+properties.hasPublicTraffic,+properties.listenPorts", ids.length),
    entities(`type("SERVICE"),fromRelationships.${relation}(${idsOf(ids)})`, `+fromRelationships.${relation},+toRelationships.calls`, SERVICES_CAP),
  ]);
  const wanted = new Map<string, string>();
  for (const { id, type } of services.items.flatMap(({ toRelationships }) => toRelationships?.calls ?? [])) if (type === "SERVICE" || isApplication(type)) wanted.set(id, type);
  const [requests, callers] = await Promise.all([
    services.items.length === 0 ? null : readPerEntity(dt, window, { count: 'builtin:service.requestCount.total:splitBy("dt.entity.service"):sum' }, idsOf(services.items.map(({ entityId }) => entityId))).catch(() => null),
    readNamed(entities, wanted, "+toRelationships.calls"),
  ]);
  // One step further, for web applications only: that is how the internet reaches a service behind a proxy.
  const beyond = new Map<string, string>();
  for (const { id, type } of [...callers.items.values()].flatMap(({ toRelationships }) => toRelationships?.calls ?? [])) if (isApplication(type) && !callers.items.has(id)) beyond.set(id, type);
  const applications = await readNamed(entities, beyond, "");
  const callerOf = ({ id, type }: { id: string; type: string }, further: boolean): Caller => {
    const item = callers.items.get(id) ?? applications.items.get(id);
    return {
      id, name: item?.displayName || id, application: isApplication(type),
      callers: further ? (item?.toRelationships?.calls ?? []).filter((next) => isApplication(next.type)).slice(0, CALLERS_PER_SERVICE).map((next) => callerOf(next, false)) : [],
    };
  };
  return {
    processes: (processes?.items ?? []).map(({ entityId, properties }) => ({ id: entityId, publicTraffic: properties?.hasPublicTraffic ?? null, ports: properties?.listenPorts ?? [] })),
    services: services.items.map(({ entityId, displayName, fromRelationships, toRelationships }) => {
      const calls = (toRelationships?.calls ?? []).filter(({ id }) => wanted.has(id));
      return {
        id: entityId, name: displayName || entityId, runsOn: (fromRelationships?.[relation] ?? []).map(({ id }) => id).filter((id) => ids.includes(id)),
        requests: requests ? requests.values.count.get(entityId) ?? 0 : null, callers: calls.slice(0, CALLERS_PER_SERVICE).map((call) => callerOf(call, true)), callerCount: calls.length,
      };
    }).sort((a, b) => (b.requests ?? 0) - (a.requests ?? 0)),
    truncated: services.truncated || callers.truncated || applications.truncated,
  };
};

/** An entity selector takes one type, so one read per type. */
const readNamed = async (entities: (selector: string, fields: string, cap: number) => Promise<{ items: Item[]; truncated: boolean }>, wanted: Map<string, string>, fields: string) => {
  const types = [...new Set(wanted.values())];
  const pages = await Promise.all(types.map(async (type) => {
    const ids = [...wanted].filter(([, of]) => of === type).map(([id]) => id);
    const { items, truncated } = await entities(idsOf(ids.slice(0, CALLERS_CAP)), type === "SERVICE" ? fields : "", CALLERS_CAP);
    return { items, truncated: truncated || ids.length > CALLERS_CAP };
  }));
  return { items: new Map(pages.flatMap(({ items }) => items).map((item) => [item.entityId, item])), truncated: pages.some(({ truncated }) => truncated) };
};
