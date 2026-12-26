import React, { useMemo, useState } from "react";
import { Select, Switch } from "@dynatrace/strato-components/forms";
import { Button } from "@dynatrace/strato-components/buttons";
import { Text } from "@dynatrace/strato-components/typography";
import { ExternalLinkIcon, XmarkIcon } from "@dynatrace/strato-icons";
import type { InfraContainer, InfraServer, InfraWorkload } from "@opsnav/shared/infraMap";
import { STATUS, TIER, VIRTUAL } from "../theme/colors";
import type { InfraBlock, InfraGroup } from "./InfraBlocks";
import type { InfraData, LayerProps } from "./InfraMapView";
import { Details, InfraPanel, RuleControl, filterNothing, filterPhrase, formatPercent, matchesFilter, readPercentRule, recall, remember, Section, times, type PercentRule } from "./InfraPanel";
import { Services } from "./InfraServers";
import { NodeAnalyze } from "./NodeAnalyze";

/** What draws a workload red, and what groups them - remembered per browser. */
type WorkloadRuleKind = "memory" | "cpu" | "pods" | "problem";
type WorkloadRule = PercentRule<WorkloadRuleKind>;
const RULE_KEY = "ops-navigator.infra.workloads.highlight";
const GROUP_KEY = "ops-navigator.infra.workloads.group";
const RULE_NAMES: Record<WorkloadRuleKind, string> = { memory: "Memory / limit", cpu: "CPU / limit", pods: "Missing pods", problem: "Open problem" };
const DEFAULT_RULE: WorkloadRule = { kind: "memory", thresholds: { memory: 90, cpu: 90 } };
const ruleLabel = (rule: WorkloadRule) => (rule.kind === "pods" ? "with missing pods" : rule.kind === "problem" ? "with an open problem" : `${rule.kind === "cpu" ? "CPU" : "memory"} ≥ ${rule.thresholds[rule.kind] ?? 0}% of its limit`);
const rulePhrase = (rule: WorkloadRule) => (rule.kind === "pods" || rule.kind === "problem" ? ruleLabel(rule) : `with ${ruleLabel(rule)}`);
const overThreshold = (rule: WorkloadRule, kind: "cpu" | "memory", workload: InfraWorkload) => (workload[kind] ?? -1) >= (rule.thresholds[kind] ?? 101);
const isRed = (rule: WorkloadRule, workload: InfraWorkload) => (rule.kind === "pods" ? workload.missing > 0 : rule.kind === "problem" ? workload.problems > 0 : overThreshold(rule, rule.kind, workload));

const KINDS: Record<string, string> = { KUBERNETES_DEPLOYMENT: "Deployment", KUBERNETES_STATEFUL_SET: "StatefulSet", KUBERNETES_DAEMON_SET: "DaemonSet", KUBERNETES_REPLICA_SET: "ReplicaSet", KUBERNETES_REPLICATION_CONTROLLER: "ReplicationController", KUBERNETES_CRON_JOB: "CronJob", KUBERNETES_JOB: "Job", KUBERNETES_POD: "Pod without a controller", KUBERNETES_STATIC_POD: "Static pod", OPENSHIFT_DEPLOYMENT_CONFIG: "DeploymentConfig" };
const kindLabel = (kind: string) => KINDS[kind] ?? (kind.replace(/^KUBERNETES_/, "").replace(/_/g, " ").toLowerCase() || "workload");
/** `2/3`: running out of desired. A pod without a controller has no desired count. */
const podsLabel = (workload: InfraWorkload) => (workload.desired === null ? null : `${workload.desired - workload.missing}/${workload.desired}`);

/** Run by the provider or by Dynatrace, not by whoever opened this map. */
const SYSTEM_NAMESPACE = /^(kube-.*|gke-.*|gmp-.*|amazon-.*|aws-.*|azure-.*|dynatrace)$/;

const GROUPINGS = [
  { value: "namespace", label: "Namespace", of: (workload: InfraWorkload) => ({ key: `${workload.cluster}/${workload.namespace}`, label: workload.namespace, sub: workload.cluster }) },
  { value: "cluster", label: "Cluster", of: (workload: InfraWorkload) => ({ key: workload.cluster, label: workload.cluster, sub: undefined }) },
  { value: "kind", label: "Kind", of: (workload: InfraWorkload) => ({ key: workload.kind, label: kindLabel(workload.kind), sub: undefined }) },
] as const;
type Grouping = (typeof GROUPINGS)[number];

const toBlock = (workload: InfraWorkload, rule: WorkloadRule): InfraBlock => {
  const meterKind = rule.kind === "cpu" ? "cpu" : "memory";
  const meter = workload[meterKind];
  const pods = podsLabel(workload);
  const unlimited = `no ${meterKind === "cpu" ? "CPU" : "memory"} limit or no data`;
  const said = rule.kind === "problem" ? (workload.problems > 0 ? `${workload.problems} open problem${workload.problems === 1 ? "" : "s"}` : "no open problem")
    : rule.kind === "pods" && workload.missing > 0 ? `${workload.missing} pod${workload.missing === 1 ? "" : "s"} missing` : meter === null ? unlimited : `${meterKind === "cpu" ? "CPU" : "memory"} at ${formatPercent(meter)} of its limit`;
  return {
    id: workload.id, name: workload.name, label: workload.name, about: [`${kindLabel(workload.kind)} in ${[workload.namespace, workload.cluster].filter(Boolean).join(", ")}`, pods ? `${pods} pods` : null, said].filter(Boolean).join(" · "),
    color: meter === null && (rule.kind === "cpu" || rule.kind === "memory") ? VIRTUAL.stroke : TIER.paas,
    red: isRed(rule, workload), meter, value: [pods, formatPercent(meter, "no limit")].filter(Boolean).join(" · "), brief: rule.kind === "pods" && pods ? pods : formatPercent(meter, "no limit"),
  };
};

/** By cluster, then larger groups first. Red workloads lead their group. The cluster is named only when there are several. */
const buildGroups = (workloads: InfraWorkload[], grouping: Grouping, rule: WorkloadRule, oneCluster: boolean): InfraGroup[] => {
  const groups = new Map<string, InfraGroup>();
  for (const workload of workloads) {
    const { key, label, sub } = grouping.of(workload);
    const group = groups.get(key) ?? { key, label, sub: oneCluster ? undefined : sub, blocks: [] };
    group.blocks.push(toBlock(workload, rule));
    groups.set(key, group);
  }
  for (const group of groups.values()) group.blocks.sort((a, b) => Number(b.red) - Number(a.red) || a.name.localeCompare(b.name, undefined, { numeric: true }));
  return [...groups.values()].sort((a, b) => (a.sub ?? "").localeCompare(b.sub ?? "") || b.blocks.length - a.blocks.length || a.label.localeCompare(b.label));
};

const formatBytes = (bytes: number) => (bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(1)} GiB` : `${Math.round(bytes / 1024 ** 2)} MiB`);
const formatCores = (millicores: number) => (millicores >= 1000 ? `${(millicores / 1000).toFixed(1)} cores` : `${millicores < 10 ? millicores.toFixed(1) : Math.round(millicores)} mCPU`);
/** Without a limit there is no percentage: Dynatrace's own is then of the whole server. */
const share = (used: number | null, limit: number | null, percent: number | null, format: (value: number) => string) => (used === null ? "no data" : !limit ? `${format(used)}, no limit` : `${format(used)} of ${format(limit)} (${formatPercent(percent)})`);
const ContainerLine = ({ container: c }: { container: InfraContainer }) => <li>{c.name}
  <span className="infra-container-use">Memory {share(c.memoryUsed, c.memoryLimit, c.memoryPercent, formatBytes)}</span>
  <span className="infra-container-use">CPU {share(c.cpuUsed, c.cpuLimit, c.cpuPercent, formatCores)}</span></li>;

const WorkloadDetails = ({ workload, data, rule, onClose, onOpenService, onOpenServer }: {
  workload: InfraWorkload; data: InfraData; rule: WorkloadRule; onClose: () => void; onOpenService: (id: string) => void; onOpenServer: (id: string) => void;
}) => {
  const servers = workload.servers.map(({ id, pods }) => ({ id, pods, name: data.serverById.get(id)?.name ?? id })).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  return <Details name={workload.name} facts={`${kindLabel(workload.kind)} · ${workload.namespace}`} onClose={onClose}>
    <div>
      <div className="health-grid">
        <div><span>Memory / limit</span><b className={overThreshold(rule, "memory", workload) ? "is-critical" : undefined}>{formatPercent(workload.memory, "no limit")}</b></div>
        <div><span>CPU / limit</span><b className={overThreshold(rule, "cpu", workload) ? "is-critical" : undefined}>{formatPercent(workload.cpu, "no limit")}</b></div>
        <div><span>Pods running</span><b className={workload.missing > 0 ? "is-critical" : undefined}>{podsLabel(workload) ?? "no data"}</b></div>
        <div><span>Open problems</span><b className={workload.problems > 0 ? "is-critical" : undefined}>{workload.problems}</b></div>
      </div>
      {workload.cluster && <span className="flow-detail-sub">Cluster {workload.cluster}</span>}
      {workload.link && <a className="entity-link" href={workload.link} target="_blank" rel="noopener noreferrer">Open workload in Dynatrace<ExternalLinkIcon /></a>}
      <NodeAnalyze key={workload.id} id={workload.id} name={workload.name} kind={kindLabel(workload.kind)} window={{ from: data.from, to: data.to }} flag={isRed(rule, workload) ? ruleLabel(rule) : null} />
    </div>
    <Section title="Containers, average per pod" empty="No container data: it comes from OneAgent on the node." items={workload.containers.map((item) => <ContainerLine key={item.name} container={item} />)} />
    <Section title="Nodes" empty="No pod at the end of this timeframe." items={servers.map(({ id, pods, name }) => <li key={id}><button type="button" title="Show this server" onClick={() => onOpenServer(id)}>{name}</button> {times(pods)}</li>)} />
    <Services ids={workload.services} names={data.serviceNames} onOpen={onOpenService} />
  </Details>;
};

/** What the two layers below the servers take. */
export type NarrowedProps = LayerProps & {
  /** Only what runs on this server; it was selected when the layer was switched to. */
  server: InfraServer | null; onClearServer: () => void;
  selectedId: string | null; onSelect: (id: string | null) => void; onOpenServer: (id: string) => void;
};
const NO_WORKLOADS: InfraWorkload[] = [];

/** Every Kubernetes workload with a pod in the timeframe, against its own limits. */
export const InfraWorkloads = ({ infra, data, refresh, full, layerSwitch, filters, filtering, server, onClearServer, selectedId, onSelect, onOpenService, onOpenServer }: NarrowedProps) => {
  const [rule, setRule] = useState(() => readPercentRule(RULE_KEY, DEFAULT_RULE, Object.keys(RULE_NAMES) as WorkloadRuleKind[]));
  const [groupChoice, setGroupChoice] = useState(() => recall(GROUP_KEY));
  const [redOnly, setRedOnly] = useState(false);
  const [hideSystem, setHideSystem] = useState(false);
  const workloads = data?.workloads ?? NO_WORKLOADS;
  const { zone, tags } = filtering;
  const matching = useMemo(() => workloads.filter((workload) => matchesFilter(filtering, workload, workload.servers.map(({ id }) => data?.serverById.get(id)))), [data, filtering, workloads]);

  const grouping = GROUPINGS.find((option) => option.value === groupChoice) ?? GROUPINGS[0];
  const shown = useMemo(() => matching.filter((workload) => (!server || workload.servers.some(({ id }) => id === server.id)) && (!hideSystem || !SYSTEM_NAMESPACE.test(workload.namespace))), [hideSystem, matching, server]);
  const red = useMemo(() => shown.filter((workload) => isRed(rule, workload)), [rule, shown]);
  const clusters = useMemo(() => new Set(workloads.map((workload) => workload.cluster)).size, [workloads]);
  const groups = useMemo(() => buildGroups(redOnly ? red : shown, grouping, rule, clusters === 1), [clusters, grouping, red, redOnly, rule, shown]);
  const selected = workloads.find((workload) => workload.id === selectedId) ?? null;
  const emptyWorkloads = data?.emptyWorkloads ?? 0;

  return <InfraPanel infra={infra} full={full} refresh={refresh} filters={filters} hasData={workloads.length > 0}
    emptyText="No Kubernetes workload in this timeframe." nothingText={matching.length === 0 ? filterNothing(filtering, "workload") : redOnly && shown.length > 0 ? `No workload ${rulePhrase(rule)} in this timeframe.` : "No workload is left to show."}
    picker={<>{layerSwitch}<Select name="infra-workload-group" aria-label="Group workloads by" value={grouping.value} onChange={(next) => { if (typeof next === "string") { remember(GROUP_KEY, next); setGroupChoice(next); } }}>
      <Select.Trigger><Select.DisplayValue><Text as="p">Group by: {grouping.label}</Text></Select.DisplayValue></Select.Trigger>
      <Select.Content width="220px">{GROUPINGS.map((option) => <Select.Option key={option.value} value={option.value}>{option.label}</Select.Option>)}</Select.Content>
    </Select></>}
    summary={<>{server ? <>Workloads on <b>{server.name}</b></> : "Every Kubernetes workload"} · {shown.length} workload{shown.length === 1 ? "" : "s"}{server ? "" : ` in ${clusters} cluster${clusters === 1 ? "" : "s"}`}{filterPhrase(filtering, matching.length, workloads.length, "workloads", true)}{red.length > 0 ? ` · ${red.length} ${rulePhrase(rule)}` : ""}{emptyWorkloads > 0 && !server ? ` · ${emptyWorkloads} without a pod, not shown` : ""} · click a workload for where it runs</>}
    legend={<>
      <span><b className="flow-swatch" style={{ background: TIER.paas }} />workload</span>
      <span><b className="flow-swatch" style={{ background: STATUS.problem }} />{ruleLabel(rule)}</span>
      {(rule.kind === "memory" || rule.kind === "cpu") && <span><b className="flow-swatch" style={{ background: VIRTUAL.stroke }} />no {rule.kind === "cpu" ? "CPU" : "memory"} limit, or no data</span>}
      <span className="flow-legend-divider" />
      <span>Bar: average {rule.kind === "cpu" ? "CPU" : "memory"} use of the container closest to its limit · 2/3: running of desired pods</span>
    </>}
    controls={<>
      <RuleControl names={RULE_NAMES} value={rule} onChange={(next) => { remember(RULE_KEY, JSON.stringify(next)); setRule(next); }} />
      <Switch value={hideSystem} onChange={setHideSystem}>Hide system namespaces</Switch>
      {server && <Button onClick={onClearServer}><Button.Prefix><XmarkIcon /></Button.Prefix>Show all servers’ workloads</Button>}
    </>}
    redOnly={redOnly} onRedOnly={setRedOnly} groups={groups} pictureKey={["workloads", grouping.value, hideSystem, server?.id ?? "", tags.join(","), zone ?? ""].join("|")} selectedId={selected?.id ?? null} onSelect={onSelect}
    details={selected && data && <WorkloadDetails workload={selected} data={data} rule={rule} onClose={() => onSelect(null)} onOpenService={onOpenService} onOpenServer={onOpenServer} />} />;
};
