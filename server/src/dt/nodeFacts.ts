/** What is read about one entity before Claude looks at it (scopes `entities.read`, `metrics.read`). */
import type { DtClient } from "./client.js";
import { readPerEntity } from "./metrics.js";

export type Window = { from: string; to: string };
/** Values of one entity by the name each selector was asked for under; a missing one has no data. */
export type Figures = Partial<Record<string, number>>;

export type EntityFacts = { id: string; type: string; name: string; /** Milliseconds; null when the API does not say. */ firstSeen: number | null; lastSeen: number | null; properties: Record<string, unknown> };
type ApiEntity = { entityId: string; type?: string; displayName?: string; firstSeenTms?: number; lastSeenTms?: number; properties?: Record<string, unknown> };

const FIELDS = "+firstSeenTms,+lastSeenTms,+properties";
/** One page: a node with more neighbours than this is described by the ones with figures. */
export const NEIGHBOUR_CAP = 500;

const toFacts = (item: ApiEntity): EntityFacts => ({
  id: item.entityId, type: item.type ?? "", name: item.displayName || item.entityId,
  firstSeen: item.firstSeenTms ?? null, lastSeen: item.lastSeenTms ?? null, properties: item.properties ?? {},
});

export const readEntity = async (dt: DtClient, id: string, window: Window): Promise<EntityFacts> =>
  toFacts(await dt.get<ApiEntity>(`/api/v2/entities/${encodeURIComponent(id)}`, { ...window, fields: FIELDS }));

export const readEntities = async (dt: DtClient, entitySelector: string, window: Window): Promise<{ items: EntityFacts[]; truncated: boolean }> => {
  const page = await dt.pages<ApiEntity>("/api/v2/entities", { entitySelector, ...window, pageSize: NEIGHBOUR_CAP, fields: FIELDS }, "entities", NEIGHBOUR_CAP);
  return { items: page.items.map(toFacts), truncated: page.truncated };
};

/** Figures per entity, one value for the whole window each. */
export const readFigures = async (dt: DtClient, window: Window, selectors: Record<string, string>, entitySelector: string): Promise<Map<string, Figures>> => {
  const { values } = await readPerEntity(dt, window, selectors, entitySelector);
  const out = new Map<string, Figures>();
  for (const [key, byEntity] of Object.entries(values)) for (const [id, value] of byEntity) out.set(id, { ...out.get(id), [key]: value });
  return out;
};

type Series = { metricId: string; data: { dimensions: string[]; timestamps: number[]; values: (number | null)[] }[] };
const RESOLUTIONS = [["1m", 1], ["5m", 5], ["10m", 10], ["15m", 15], ["30m", 30], ["1h", 60], ["2h", 120], ["6h", 360], ["1d", 1440]] as const;
const MAX_BUCKETS = 24;

/** The course of each selector over the window, in at most about MAX_BUCKETS steps. A time is the end of its step. */
export const readCourse = async (dt: DtClient, window: Window, selectors: Record<string, string>, entitySelector: string): Promise<{ resolution: string; points: Record<string, { at: number; value: number }[]> }> => {
  const minutes = (Date.parse(window.to) - Date.parse(window.from)) / 60_000;
  const [resolution] = RESOLUTIONS.find(([, size]) => minutes / size <= MAX_BUCKETS) ?? RESOLUTIONS.at(-1)!;
  const { result } = await dt.get<{ result: Series[] }>("/api/v2/metrics/query", { metricSelector: Object.values(selectors).join(","), ...window, resolution, entitySelector });
  return {
    resolution,
    points: Object.fromEntries(Object.entries(selectors).map(([key, selector]) => {
      const data = result.find(({ metricId }) => metricId === selector)?.data[0];
      return [key, (data?.timestamps ?? []).flatMap((at, index) => { const value = data!.values[index]; return typeof value === "number" ? [{ at, value }] : []; })];
    })),
  };
};

/** Browser errors by the kind Dynatrace sorts them into: request, JavaScript, custom. */
export const readErrorTypes = async (dt: DtClient, window: Window, application: string): Promise<Map<string, number>> => {
  const { result } = await dt.get<{ result: Series[] }>("/api/v2/metrics/query", { metricSelector: 'builtin:apps.web.countOfErrors:splitBy("Error type"):sum', ...window, resolution: "Inf", entitySelector: `entityId("${application}")` });
  return new Map((result[0]?.data ?? []).flatMap(({ dimensions: [type], values: [value] }) => (type && typeof value === "number" ? [[type, value] as const] : [])));
};
