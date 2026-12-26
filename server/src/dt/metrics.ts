/** One value per entity over a whole window, from `metrics/query` (scope `metrics.read`). */
import type { DtClient } from "./client.js";

type Series = { metricId: string; dataPointCountRatio?: number; dimensionCountRatio?: number; data: { dimensions: string[]; values: (number | null)[] }[] };
export type EntityValues<K extends string> = { values: Record<K, Map<string, number>>; /** The API left something out. */ cut: boolean };

/**
 * `resolution=Inf` gives one value for the whole window, so a percentile is the window's own and not
 * an average of buckets. Every selector must split by exactly one entity dimension.
 */
export const readPerEntity = async <K extends string>(dt: DtClient, window: { from: string; to: string }, selectors: Record<K, string>, entitySelector?: string): Promise<EntityValues<K>> => {
  const { result } = await dt.get<{ result: Series[] }>("/api/v2/metrics/query", { metricSelector: Object.values(selectors).join(","), ...window, resolution: "Inf", entitySelector });
  const entries = (Object.entries(selectors) as [K, string][]).map(([key, selector]) => {
    // The API rewrites a selector that has a filter (it drops quotes), so one asked for alone is taken as it comes.
    const series = result.find(({ metricId }) => metricId === selector) ?? (result.length === 1 ? result[0] : undefined);
    return [key, new Map((series?.data ?? []).flatMap(({ dimensions: [id], values: [value] }) => (id && typeof value === "number" ? [[id, value] as const] : [])))] as const;
  });
  return {
    values: Object.fromEntries(entries) as Record<K, Map<string, number>>,
    // The API says how much of its own limits a query used; at 1 it left something out.
    cut: result.some((series) => (series.dataPointCountRatio ?? 0) >= 1 || (series.dimensionCountRatio ?? 0) >= 1),
  };
};
