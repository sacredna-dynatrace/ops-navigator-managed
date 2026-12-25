/** Requests, failures and response times per service over one window. */
import type { FlowHealth, Truncation } from "@opsnav/shared/api-types";
import type { DtClient } from "./client.js";
import { readPerEntity } from "./metrics.js";

export type HealthRead = { health: Map<string, FlowHealth>; truncated: Truncation[] };

const BY_SERVICE = ':splitBy("dt.entity.service")';
const SELECTORS = {
  requests: `builtin:service.requestCount.total${BY_SERVICE}:sum`,
  failures: `builtin:service.errors.total.count${BY_SERVICE}:sum`,
  p50: `builtin:service.response.time${BY_SERVICE}:percentile(50)`,
  p95: `builtin:service.response.time${BY_SERVICE}:percentile(95)`,
};

/** The failure rate is worked out from the counts, so it is the window's own and not an average of buckets. */
export const readServiceHealth = async (dt: DtClient, window: { from: string; to: string }): Promise<HealthRead> => {
  const { values: { requests, failures, p50, p95 }, cut } = await readPerEntity(dt, window, SELECTORS);
  const health = new Map([...requests].map(([id, count]) => [id, {
    requests: count,
    failureRate: count > 0 ? (100 * (failures.get(id) ?? 0)) / count : 0,
    p50: p50.get(id) ?? null, p95: p95.get(id) ?? null,
  }]));
  return { health, truncated: cut ? [{ kind: "service metrics", count: health.size, cap: health.size }] : [] };
};
