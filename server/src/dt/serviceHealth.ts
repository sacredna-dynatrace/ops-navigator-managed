/** Requests, failures and response times per service over one window (scope `metrics.read`). */
import type { FlowHealth, Truncation } from "@opsnav/shared/api-types";
import type { DtClient } from "./client.js";

type Series = { metricId: string; dataPointCountRatio?: number; dimensionCountRatio?: number; data: { dimensions: string[]; values: (number | null)[] }[] };
export type HealthRead = { health: Map<string, FlowHealth>; truncated: Truncation[] };

const BY_SERVICE = ':splitBy("dt.entity.service")';
const SELECTORS = {
  requests: `builtin:service.requestCount.total${BY_SERVICE}:sum`,
  failures: `builtin:service.errors.total.count${BY_SERVICE}:sum`,
  p50: `builtin:service.response.time${BY_SERVICE}:percentile(50)`,
  p95: `builtin:service.response.time${BY_SERVICE}:percentile(95)`,
};

/**
 * `resolution=Inf` gives one value for the whole window, so p50 and p95 are the window's own and not
 * an average of buckets. The failure rate is worked out from the counts for the same reason.
 */
export const readServiceHealth = async (dt: DtClient, window: { from: string; to: string }): Promise<HealthRead> => {
  const { result } = await dt.get<{ result: Series[] }>("/api/v2/metrics/query", { metricSelector: Object.values(SELECTORS).join(","), ...window, resolution: "Inf" });
  const values = (selector: string) => new Map((result.find((series) => series.metricId === selector)?.data ?? [])
    .flatMap(({ dimensions: [id], values: [value] }) => (id && typeof value === "number" ? [[id, value] as const] : [])));
  const [requests, failures, p50, p95] = [values(SELECTORS.requests), values(SELECTORS.failures), values(SELECTORS.p50), values(SELECTORS.p95)];
  const health = new Map([...requests].map(([id, count]) => [id, {
    requests: count,
    failureRate: count > 0 ? (100 * (failures.get(id) ?? 0)) / count : 0,
    p50: p50.get(id) ?? null, p95: p95.get(id) ?? null,
  }]));
  // The API says how much of its own limits a query used; at 1 it left something out.
  const cut = result.some((series) => (series.dataPointCountRatio ?? 0) >= 1 || (series.dimensionCountRatio ?? 0) >= 1);
  return { health, truncated: cut ? [{ kind: "service metrics", count: health.size, cap: health.size }] : [] };
};
