/**
 * Step 0-7: is each metric of docs/design.md §5.2 (shared/src/metricMap.ts) on the target cluster?
 *
 *   npm run check:metrics -w server
 *
 * Reads `GET /api/v2/metrics/{key}` with DT_API_TOKEN (metrics.read). For a missing key it lists
 * candidates whose key contains the last part of the name. Writes data/metric-check.json.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { METRIC_MAP, metricKeyOf } from "@opsnav/shared/metricMap";
import { ROOT_DIR, loadConfig } from "../config.js";
import { DtClient, DtError } from "../dt/client.js";

type Descriptor = { metricId: string; displayName?: string; unit?: string; dimensionDefinitions?: { key: string }[]; aggregationTypes?: string[] };
type Row = { dql: string; selector: string; found: boolean; unit?: string; dimensions?: string[]; percentile?: boolean; candidates?: string[]; error?: string };

const config = loadConfig();
if (!config.secrets.dtApiToken) {
  console.error("DT_API_TOKEN is not set (.env)");
  process.exit(1);
}
const dt = new DtClient({ apiBase: config.managed.apiBase, token: config.secrets.dtApiToken, concurrency: 4 });

const rows: Row[] = await Promise.all(METRIC_MAP.map(async (entry): Promise<Row> => {
  const key = metricKeyOf(entry.selector);
  try {
    const descriptor = await dt.get<Descriptor>(`/api/v2/metrics/${encodeURIComponent(key)}`);
    return {
      dql: entry.dql, selector: entry.selector, found: true, unit: descriptor.unit,
      dimensions: descriptor.dimensionDefinitions?.map((d) => d.key),
      percentile: entry.selector.includes(":percentile(") ? descriptor.aggregationTypes?.includes("percentile") ?? false : undefined,
    };
  } catch (error) {
    if (error instanceof DtError && error.status === 404) {
      const last = key.split(".").slice(-2).join(".");
      const list = await dt.get<{ metrics?: { metricId: string }[] }>("/api/v2/metrics", { text: last, pageSize: 10, fields: "metricId" })
        .catch(() => ({ metrics: [] }));
      return { dql: entry.dql, selector: entry.selector, found: false, candidates: (list.metrics ?? []).map((m) => m.metricId) };
    }
    return { dql: entry.dql, selector: entry.selector, found: false, error: error instanceof Error ? error.message : String(error) };
  }
}));

for (const row of rows) {
  const mark = row.found ? (row.percentile === false ? "△" : "✔") : "✘";
  const extra = row.found
    ? `${row.unit ?? ""}${row.percentile === false ? "  (percentile not supported)" : ""}`
    : row.error ?? `candidates: ${row.candidates?.join(", ") || "none"}`;
  console.log(`${mark} ${row.selector.padEnd(52)} ← ${row.dql.padEnd(44)} ${extra}`);
}
const found = rows.filter((row) => row.found).length;
console.log(`\n${found}/${rows.length} found on ${config.managed.name}`);

mkdirSync(resolve(ROOT_DIR, "data"), { recursive: true });
const out = resolve(ROOT_DIR, "data", "metric-check.json");
writeFileSync(out, JSON.stringify({ at: new Date().toISOString(), cluster: config.managed.name, rows }, null, 2));
console.log(`Report: ${out}`);
