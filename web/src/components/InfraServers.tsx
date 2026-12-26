import React, { useMemo, useState } from "react";
import { Select } from "@dynatrace/strato-components/forms";
import { Text } from "@dynatrace/strato-components/typography";
import { ExternalLinkIcon } from "@dynatrace/strato-icons";
import { parseTag, type InfraServer } from "@opsnav/shared/infraMap";
import { STATUS, TIER, VIRTUAL } from "../theme/colors";
import type { InfraBlock, InfraGroup } from "./InfraBlocks";
import type { InfraData, LayerProps } from "./InfraMapView";
import { NodeAnalyze } from "./NodeAnalyze";
import { Details, InfraPanel, RuleControl, filterNothing, filterPhrase, formatPercent, matchesFilter, readPercentRule, recall, remember, Section, times, type PercentRule } from "./InfraPanel";

/** What draws a server red, and what groups the ones outside Kubernetes - remembered per browser. */
type ServerRuleKind = "cpu" | "memory" | "disk" | "problem";
type ServerRule = PercentRule<ServerRuleKind>;
const RULE_KEY = "ops-navigator.infra.servers.highlight";
const GROUP_KEY = "ops-navigator.infra.group";
const RULE_NAMES: Record<ServerRuleKind, string> = { cpu: "CPU", memory: "Memory", disk: "Disk", problem: "Open problem" };
const DEFAULT_RULE: ServerRule = { kind: "cpu", thresholds: { cpu: 80, memory: 90, disk: 90 } };
const ruleLabel = (rule: ServerRule) => (rule.kind === "problem" ? "with an open problem" : `${RULE_NAMES[rule.kind]} ≥ ${rule.thresholds[rule.kind] ?? 0}%`);
/** In a sentence: "3 with Disk ≥ 90%". */
const rulePhrase = (rule: ServerRule) => (rule.kind === "problem" ? ruleLabel(rule) : `with ${ruleLabel(rule)}`);
const overThreshold = (rule: ServerRule, kind: "cpu" | "memory" | "disk", server: InfraServer) => (server[kind] ?? -1) >= (rule.thresholds[kind] ?? 101);
const isRed = (rule: ServerRule, server: InfraServer) => (rule.kind === "problem" ? server.problems > 0 : overThreshold(rule, rule.kind, server));

type Grouping = { value: string; label: string; none: string; of: (server: InfraServer) => string | null };
type TagGrouping = Grouping & { groups: number };
const BASE_GROUPINGS: Grouping[] = [
  { value: "hostGroup", label: "Host group", none: "No host group", of: (server) => server.hostGroup },
  { value: "os", label: "Operating system", none: "Unknown", of: (server) => server.os },
];
/**
 * Tags that split the servers into groups. One that names each server (a name, an ARN, an IP) or
 * covers only a handful would draw a box per server, or one big leftover box.
 */
const tagGroupings = (servers: InfraServer[]): TagGrouping[] => {
  const keys = new Map<string, { servers: Set<string>; values: Set<string> }>();
  for (const server of servers) {
    for (const { key, value } of server.tags.map(parseTag)) {
      if (value === "") continue;
      const entry = keys.get(key) ?? { servers: new Set<string>(), values: new Set<string>() };
      entry.servers.add(server.id);
      entry.values.add(value);
      keys.set(key, entry);
    }
  }
  return [...keys]
    .filter(([, entry]) => entry.values.size >= 2 && entry.values.size <= entry.servers.size * 0.6 && entry.servers.size >= servers.length * 0.1)
    .sort(([a, x], [b, y]) => y.servers.size - x.servers.size || a.localeCompare(b))
    .map(([key, entry]) => ({ value: `tag:${key}`, label: key, none: "Not tagged", groups: entry.values.size, of: (server) => server.tags.map(parseTag).find((tag) => tag.key === key && tag.value !== "")?.value ?? null }));
};

/** What these servers can be grouped by. An attribute none of them has would put them all in one leftover box. */
const NO_SERVERS: InfraServer[] = [];
export const serverGroupings = (servers: InfraServer[]) => {
  const useful = BASE_GROUPINGS.filter((option) => servers.some((server) => option.of(server) !== null));
  return { base: useful.length > 0 ? useful : BASE_GROUPINGS.slice(-1), tags: tagGroupings(servers) };
};

/** The domain is the same for all of them and the block is small; the title has the whole name. */
export const shortName = (name: string) => (/^[\d.]+$/.test(name) ? name : name.split(".")[0] || name);

const typeOf = (server: InfraServer) => (server.kind === "node" ? "Kubernetes node" : server.isNode ? "Host · Kubernetes node" : "Host");

const toBlock = (server: InfraServer, rule: ServerRule): InfraBlock => {
  // Under the problem rule the bar shows CPU: an empty block would say less.
  const meterKind = rule.kind === "problem" ? "cpu" : rule.kind;
  const meter = server[meterKind];
  const said = rule.kind === "problem" ? (server.problems > 0 ? `${server.problems} open problem${server.problems === 1 ? "" : "s"}` : "no open problem") : `${RULE_NAMES[rule.kind]} ${formatPercent(meter)}`;
  return {
    id: server.id, name: server.name, label: shortName(server.name), about: `${typeOf(server)} · ${said}`,
    color: meter === null && rule.kind !== "problem" ? VIRTUAL.stroke : server.isNode ? TIER.paas : TIER.infrastructure,
    red: isRed(rule, server), meter, value: formatPercent(meter, `no ${RULE_NAMES[meterKind]} data`),
  };
};

const byName = (a: InfraBlock, b: InfraBlock) => a.name.localeCompare(b.name, undefined, { numeric: true });
/** Red servers lead their group. Clusters first, then the other groups, larger before smaller, the leftovers last. */
const buildGroups = (servers: InfraServer[], grouping: Grouping, rule: ServerRule): InfraGroup[] => {
  const groups = new Map<string, InfraGroup & { rank: number }>();
  for (const server of servers) {
    const own = server.cluster ?? grouping.of(server);
    const key = server.cluster ? `cluster:${server.cluster}` : own ? `group:${own}` : "none";
    const group = groups.get(key) ?? { key, label: own ?? grouping.none, rank: server.cluster ? 0 : own ? 1 : 2, blocks: [] };
    group.blocks.push(toBlock(server, rule));
    groups.set(key, group);
  }
  for (const group of groups.values()) group.blocks.sort((a, b) => Number(b.red) - Number(a.red) || byName(a, b));
  return [...groups.values()].sort((a, b) => a.rank - b.rank || b.blocks.length - a.blocks.length || a.label.localeCompare(b.label));
};

type GroupOption = { value: string; label: string };
export const GroupControl = ({ label, base, tags, value, onChange }: { label: string; base: GroupOption[]; tags: (GroupOption & { groups: number })[]; value: GroupOption; onChange: (value: string) => void }) => (
  <Select name="infra-group" aria-label={label} value={value.value} onChange={(next) => { if (typeof next === "string") onChange(next); }}>
    <Select.Trigger><Select.DisplayValue><Text as="p">Group by: {value.label}</Text></Select.DisplayValue></Select.Trigger>
    <Select.Content width="360px">
      <Select.EmptyState>No attribute or tag matches.</Select.EmptyState>
      <Select.Filter />
      {base.map((option) => <Select.Option key={option.value} value={option.value} textValue={option.label}>{option.label}</Select.Option>)}
      {tags.length > 0 && <Select.Group>
        <Select.GroupLabel>Tags ({tags.length})</Select.GroupLabel>
        {tags.map((option) => <Select.Option key={option.value} value={option.value} textValue={option.label}>{option.label} <span className="flow-start-meta">{option.groups} values</span></Select.Option>)}
      </Select.Group>}
    </Select.Content>
  </Select>
);

const formatMemory = (bytes: number) => `${(bytes / 1024 ** 3).toFixed(bytes >= 10 * 1024 ** 3 ? 0 : 1)} GiB`;
/** On every host, and never what someone opens a host for. */
const SYSTEM_PROCESS = /^(OneAgent|Linux System|Windows System|AIX System|Short-lived processes|Dynatrace)/i;

export const Services = ({ ids, names, onOpen }: { ids: string[]; names: Record<string, string>; onOpen: (id: string) => void }) => (
  <Section title="Services" empty="No monitored services." items={ids.map((id) => ({ id, name: names[id] ?? id })).sort((a, b) => a.name.localeCompare(b.name)).map(({ id, name }) => <li key={id}><button type="button" title="Show the service flow from here" onClick={() => onOpen(id)}>{name}</button></li>)} />
);

const ServerDetails = ({ server, data, rule, onClose, onOpenService, onOpenWorkload, onOpenProcess }: {
  server: InfraServer; data: InfraData; rule: ServerRule; onClose: () => void; onOpenService: (id: string) => void; onOpenWorkload: (id: string) => void; onOpenProcess: (id: string) => void;
}) => {
  const workloads = [...(data.workloadsOn.get(server.id) ?? [])].sort((a, b) => a.workload.namespace.localeCompare(b.workload.namespace) || a.workload.name.localeCompare(b.workload.name));
  const groups = (data.groupsOn.get(server.id) ?? []).filter(({ group }) => !SYSTEM_PROCESS.test(group.name)).sort((a, b) => a.group.name.localeCompare(b.group.name));
  const facts = [
    typeOf(server), server.os,
    server.cores === null ? null : `${Number(server.cores.toFixed(1))} cores`, server.memoryBytes === null ? null : formatMemory(server.memoryBytes),
  ].filter(Boolean).join(" · ");
  return <Details name={server.name} facts={facts} onClose={onClose}>
    <div>
      <div className="health-grid">
        {(["cpu", "memory", "disk"] as const).map((kind) => <div key={kind}><span>{kind === "disk" ? "Fullest disk" : RULE_NAMES[kind]}</span><b className={overThreshold(rule, kind, server) ? "is-critical" : undefined}>{formatPercent(server[kind])}</b></div>)}
        <div><span>Open problems</span><b className={server.problems > 0 ? "is-critical" : undefined}>{server.problems}</b></div>
      </div>
      {server.hostName && <span className="flow-detail-sub">Host name {server.hostName}</span>}
      {server.cluster && <span className="flow-detail-sub">Cluster {server.cluster}</span>}
      {server.hostGroup && <span className="flow-detail-sub">Host group {server.hostGroup}</span>}
      {server.link && <a className="entity-link" href={server.link} target="_blank" rel="noopener noreferrer">Open {server.kind === "host" ? "host" : "node"} in Dynatrace<ExternalLinkIcon /></a>}
      <NodeAnalyze key={server.id} id={server.id} name={server.name} kind={typeOf(server)} window={{ from: data.from, to: data.to }} flag={isRed(rule, server) ? ruleLabel(rule) : null} />
      {server.kind === "node" && <p className="virtual-note">No OneAgent host behind this node. CPU and memory are what its containers use of the allocatable amount; there are no disk or process data.</p>}
    </div>
    {server.isNode && <Section title="Workloads" empty="No pod at the end of this timeframe." items={workloads.map(({ workload, pods }) => <li key={workload.id}><button type="button" title="Show this workload" onClick={() => onOpenWorkload(workload.id)}>{workload.name}</button> {times(pods)} <span className="flow-start-meta">{workload.namespace}</span></li>)} />}
    <Services ids={server.services} names={data.serviceNames} onOpen={onOpenService} />
    {server.kind === "host" && <Section title={server.isNode ? "Processes outside Kubernetes" : "Processes"} empty="None besides the operating system and OneAgent." items={groups.map(({ group, processes }) => <li key={group.id}><button type="button" title="Show this process group" onClick={() => onOpenProcess(group.id)}>{group.name}</button> {times(processes)}</li>)} />}
  </Details>;
};

type InfraServersProps = LayerProps & { selectedId: string | null; onSelect: (id: string | null) => void; onOpenWorkload: (id: string) => void; onOpenProcess: (id: string) => void };

/** Every monitored host and Kubernetes node, grouped by where it belongs. */
export const InfraServers = ({ infra, data, refresh, full, layerSwitch, filters, filtering, selectedId, onSelect, onOpenService, onOpenWorkload, onOpenProcess }: InfraServersProps) => {
  const [rule, setRule] = useState(() => readPercentRule(RULE_KEY, DEFAULT_RULE, Object.keys(RULE_NAMES) as ServerRuleKind[]));
  const [groupChoice, setGroupChoice] = useState(() => recall(GROUP_KEY));
  const [redOnly, setRedOnly] = useState(false);
  const all = data?.servers ?? NO_SERVERS;
  const { zone, tags: tagFilter } = filtering;
  const servers = useMemo(() => all.filter((server) => matchesFilter(filtering, server)), [all, filtering]);

  // The groupings go by every server, so a filter does not change what they can be grouped by.
  const outside = useMemo(() => all.filter((server) => server.cluster === null), [all]);
  const { base, tags } = useMemo(() => serverGroupings(outside), [outside]);
  const grouping = useMemo(() => [...base, ...tags].find((option) => option.value === groupChoice) ?? base[0]!, [base, groupChoice, tags]);
  const red = useMemo(() => servers.filter((server) => isRed(rule, server)), [rule, servers]);
  const groups = useMemo(() => buildGroups(redOnly ? red : servers, grouping, rule), [grouping, red, redOnly, rule, servers]);
  const selected = selectedId ? data?.serverById.get(selectedId) ?? null : null;
  const nodeCount = all.filter((server) => server.isNode).length;

  return <InfraPanel infra={infra} full={full} refresh={refresh} filters={filters} hasData={all.length > 0}
    emptyText="No monitored host or Kubernetes node in this timeframe." nothingText={servers.length === 0 ? filterNothing(filtering, "server") : `No server ${rulePhrase(rule)} in this timeframe.`}
    picker={<>{layerSwitch}<GroupControl label="Group servers outside Kubernetes by" base={base} tags={tags} value={grouping} onChange={(next) => { remember(GROUP_KEY, next); setGroupChoice(next); }} /></>}
    summary={<>Every monitored host and Kubernetes node · {all.length} in total{nodeCount > 0 ? `, ${nodeCount} of them Kubernetes nodes grouped by cluster` : ""}{filterPhrase(filtering, servers.length, all.length, "servers")}{red.length > 0 ? ` · ${red.length} ${rulePhrase(rule)}` : ""} · click a server for what runs on it</>}
    legend={<>
      <span><b className="flow-swatch" style={{ background: TIER.infrastructure }} />host</span>
      <span><b className="flow-swatch" style={{ background: TIER.paas }} />Kubernetes node</span>
      <span><b className="flow-swatch" style={{ background: STATUS.problem }} />{ruleLabel(rule)}</span>
      {rule.kind !== "problem" && <span><b className="flow-swatch" style={{ background: VIRTUAL.stroke }} />no {RULE_NAMES[rule.kind]} data</span>}
      <span className="flow-legend-divider" />
      <span>Bar: {rule.kind === "disk" ? "fullest disk" : rule.kind === "memory" ? "average memory use" : "average CPU use"} in the timeframe</span>
    </>}
    controls={<RuleControl names={RULE_NAMES} value={rule} onChange={(next) => { remember(RULE_KEY, JSON.stringify(next)); setRule(next); }} />}
    redOnly={redOnly} onRedOnly={setRedOnly} groups={groups} pictureKey={`servers|${grouping.value}|${tagFilter.join(",")}|${zone ?? ""}`} selectedId={selected?.id ?? null} onSelect={onSelect}
    details={selected && data && <ServerDetails server={selected} data={data} rule={rule} onClose={() => onSelect(null)} onOpenService={onOpenService} onOpenWorkload={onOpenWorkload} onOpenProcess={onOpenProcess} />} />;
};
