/**
 * The SaaS app's DQL metric keys and their Dynatrace Managed (Metrics API v2) counterparts
 * (docs/design.md §5.2). `verified` is false until `npm run check:metrics -w server` has found the
 * Managed key on the target cluster; the check script prints what to change here.
 *
 * `selector` is a metric selector: a key, optionally with a transformation such as
 * `:percentile(95)`. `unit` is the Managed metric's unit, which the screens convert from.
 */

export type MetricArea = "service" | "host" | "process" | "kubernetes" | "rum";

export type MetricMapping = {
  /** Key in the SaaS app's DQL (`timeseries`). */
  dql: string;
  /** Managed metric selector. */
  selector: string;
  area: MetricArea;
  unit: string;
  verified: boolean;
  note?: string;
};

export const METRIC_MAP: readonly MetricMapping[] = [
  // Service
  { dql: "dt.service.request.count", selector: "builtin:service.requestCount.total", area: "service", unit: "count", verified: false },
  { dql: "dt.service.request.response_time (p50)", selector: "builtin:service.response.time:percentile(50)", area: "service", unit: "µs", verified: false },
  { dql: "dt.service.request.response_time (p95)", selector: "builtin:service.response.time:percentile(95)", area: "service", unit: "µs", verified: false },
  { dql: "dt.service.request.failure_count", selector: "builtin:service.errors.total.count", area: "service", unit: "count", verified: false },
  { dql: "dt.service.request.failure_rate", selector: "builtin:service.errors.total.rate", area: "service", unit: "%", verified: false },
  // Host
  { dql: "dt.host.cpu.usage", selector: "builtin:host.cpu.usage", area: "host", unit: "%", verified: false },
  { dql: "dt.host.memory.usage", selector: "builtin:host.mem.usage", area: "host", unit: "%", verified: false },
  { dql: "dt.host.disk.used.percent", selector: "builtin:host.disk.usedPct", area: "host", unit: "%", verified: false, note: "split by disk" },
  { dql: "dt.host.disk.used", selector: "builtin:host.disk.used", area: "host", unit: "bytes", verified: false },
  { dql: "dt.host.disk.avail", selector: "builtin:host.disk.avail", area: "host", unit: "bytes", verified: false },
  { dql: "dt.host.disk.util_time", selector: "builtin:host.disk.utilTime", area: "host", unit: "%", verified: false },
  { dql: "dt.host.net.nic.bytes_rx", selector: "builtin:host.net.nic.bytesRx", area: "host", unit: "bytes/s", verified: false },
  { dql: "dt.host.net.nic.bytes_tx", selector: "builtin:host.net.nic.bytesTx", area: "host", unit: "bytes/s", verified: false },
  { dql: "dt.host.net.nic.link_util_rx", selector: "builtin:host.net.nic.linkUtilRx", area: "host", unit: "%", verified: false },
  // Process (process group instance)
  { dql: "dt.process.cpu.usage", selector: "builtin:tech.generic.cpu.usage", area: "process", unit: "%", verified: false },
  { dql: "dt.process.memory.working_set_size", selector: "builtin:tech.generic.mem.workingSetSize", area: "process", unit: "bytes", verified: false },
  { dql: "dt.process.memory.usage", selector: "builtin:tech.generic.mem.usage", area: "process", unit: "%", verified: false },
  // Kubernetes (classic model: aggregated per workload)
  { dql: "dt.kubernetes.container.cpu_usage", selector: "builtin:kubernetes.workload.cpu_usage", area: "kubernetes", unit: "millicores", verified: false },
  { dql: "dt.kubernetes.container.memory_working_set", selector: "builtin:kubernetes.workload.memory_working_set", area: "kubernetes", unit: "bytes", verified: false },
  { dql: "dt.kubernetes.container.limits_cpu", selector: "builtin:kubernetes.workload.limits_cpu", area: "kubernetes", unit: "millicores", verified: false },
  { dql: "dt.kubernetes.container.requests_cpu", selector: "builtin:kubernetes.workload.requests_cpu", area: "kubernetes", unit: "millicores", verified: false },
  { dql: "dt.kubernetes.container.limits_memory", selector: "builtin:kubernetes.workload.limits_memory", area: "kubernetes", unit: "bytes", verified: false },
  { dql: "dt.kubernetes.container.requests_memory", selector: "builtin:kubernetes.workload.requests_memory", area: "kubernetes", unit: "bytes", verified: false },
  { dql: "dt.kubernetes.pods", selector: "builtin:kubernetes.pods", area: "kubernetes", unit: "count", verified: false },
  { dql: "dt.kubernetes.workload.pods_desired", selector: "builtin:kubernetes.workload.pods_desired", area: "kubernetes", unit: "count", verified: false },
  { dql: "dt.kubernetes.node.cpu_allocatable", selector: "builtin:kubernetes.node.cpu_allocatable", area: "kubernetes", unit: "millicores", verified: false },
  { dql: "dt.kubernetes.node.memory_allocatable", selector: "builtin:kubernetes.node.memory_allocatable", area: "kubernetes", unit: "bytes", verified: false },
  // RUM (names differ most; settled in Step 2)
  { dql: "dt.frontend.request.count", selector: "builtin:apps.web.actionCount.category", area: "rum", unit: "count", verified: false, note: "candidate" },
  { dql: "dt.frontend.request.duration", selector: "builtin:apps.web.actionDuration.load.browser", area: "rum", unit: "µs", verified: false, note: "candidate" },
  { dql: "dt.frontend.error.count", selector: "builtin:apps.web.countOfErrors", area: "rum", unit: "count", verified: false, note: "candidate" },
  { dql: "dt.frontend.session.active.estimated_count", selector: "builtin:apps.web.activeSessions", area: "rum", unit: "count", verified: false, note: "candidate" },
];

/** The bare metric key of a selector: `builtin:service.response.time:percentile(95)` → `builtin:service.response.time`. */
export const metricKeyOf = (selector: string): string => {
  const colon = selector.indexOf(":", selector.indexOf(":") + 1);
  return colon < 0 ? selector : selector.slice(0, colon);
};
