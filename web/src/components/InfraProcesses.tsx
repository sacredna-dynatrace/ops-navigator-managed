import React, { useMemo, useState } from "react";
import { Switch } from "@dynatrace/strato-components/forms";
import { Button } from "@dynatrace/strato-components/buttons";
import { ExternalLinkIcon, XmarkIcon } from "@dynatrace/strato-icons";
import type { InfraProcessGroup, InfraServer, ProcessPlace } from "@opsnav/shared/infraMap";
import { processLabel, processTechnology } from "../lib/processTechnology";
import { PROCESS_GROUP, STATUS, VIRTUAL } from "../theme/colors";
import type { InfraBlock, InfraGroup } from "./InfraBlocks";
import type { InfraData } from "./InfraMapView";
import { Details, InfraPanel, RuleControl, filterNothing, filterPhrase, formatPercent, matchesFilter, readPercentRule, recall, remember, Section, times, type PercentRule } from "./InfraPanel";
import { GroupControl, Services, serverGroupings, shortName } from "./InfraServers";
import type { NarrowedProps } from "./InfraWorkloads";
import { NodeAnalyze } from "./NodeAnalyze";

type InfraProcess = InfraProcessGroup;

/** What draws a process group red, and what groups them - remembered per browser. */
type ProcessRuleKind = "cpu" | "memory" | "problem";
type ProcessRule = PercentRule<ProcessRuleKind>;
const RULE_KEY = "ops-navigator.infra.processes.highlight";
const GROUP_KEY = "ops-navigator.infra.processes.group";
const RULE_NAMES: Record<ProcessRuleKind, string> = { cpu: "CPU", memory: "Memory", problem: "Open problem" };
const DEFAULT_RULE: ProcessRule = { kind: "cpu", thresholds: { cpu: 50, memory: 50 } };
const ruleLabel = (rule: ProcessRule) => (rule.kind === "problem" ? "with an open problem" : `${rule.kind === "cpu" ? "CPU" : "memory"} ≥ ${rule.thresholds[rule.kind] ?? 0}% of its server`);
const rulePhrase = (rule: ProcessRule) => (rule.kind === "problem" ? ruleLabel(rule) : `with ${ruleLabel(rule)}`);
const over = (rule: ProcessRule, kind: "cpu" | "memory", value: number | null) => (value ?? -1) >= (rule.thresholds[kind] ?? 101);

const highest = (process: InfraProcess, kind: "cpu" | "memory") => process.places.reduce<number | null>((top, place) => { const value = place[kind]; return value === null ? top : Math.max(top ?? 0, value); }, null);
const isRed = (rule: ProcessRule, process: InfraProcess) => (rule.kind === "problem" ? process.problems > 0 : over(rule, rule.kind, highest(process, rule.kind)));

/** The operating system, what the cloud, Kubernetes and Dynatrace install, and endpoint security. */
const SYSTEM_PROCESS = /^(OneAgent|Linux System|Windows System|AIX System|Short-lived processes|Dynatrace|Windows Service Host|systemd|init$|kubelet|kube-proxy|containerd|dockerd|docker-proxy|crio|podman|conmon|aardvark-dns|netavark|ssm-|amazon-ssm|amazon-cloudwatch|google_|waagent|hv_|walinuxagent|agetty|atd$|auditd|chronyd|ntpd|crond?$|dbus|irqbalance|iscsid|lsmd|multipathd|ModemManager|networkd|NetworkManager|node-problem-detector|log-counter|device_policy_manager|polkitd|rngd|rpc\.|rpcbind|rsyslogd|snapd|snmpd|sshd|sssd|tuned|udisksd|unattended-upgrade|ds_agent|dsa-connect|tm_netagent|Deep Security|s1-|SentinelOne|falcon|CrowdStrike)/i;
/** An agent is also what runs on this share of the servers, whatever it is called; on a handful of them that proves nothing. */
const WIDESPREAD = 0.4;
const WIDESPREAD_FROM = 10;

type Grouping = { value: string; label: string; of: (process: InfraProcess) => { key: string; label: string; rank: number } };
const TECHNOLOGY: Grouping = { value: "technology", label: "Technology", of: (process) => { const label = processTechnology(process.name, process.technologies); return { key: label, label, rank: label === "Other" ? 2 : 0 }; } };

const toBlock = (process: InfraProcess, rule: ProcessRule, servers: Map<string, InfraServer>, sharesName: boolean): InfraBlock => {
  const meterKind = rule.kind === "memory" ? "memory" : "cpu";
  const meter = highest(process, meterKind);
  const hosts = process.places.length;
  const first = servers.get(process.places[0]?.server ?? "");
  const where = hosts === 1 ? first?.name ?? "1 server" : `${hosts} servers`;
  const unmeasured = `no ${RULE_NAMES[meterKind]} data`;
  const said = rule.kind === "problem" ? (process.problems > 0 ? `${process.problems} open problem${process.problems === 1 ? "" : "s"}` : "no open problem")
    : meter === null ? unmeasured : `${RULE_NAMES[meterKind]} ${formatPercent(meter)} of its server${hosts > 1 ? " at most" : ""}`;
  return {
    // Several groups are called `apache-tomcat-*`; the server tells them apart.
    id: process.id, name: process.name, label: sharesName && first ? `${processLabel(process.name)} ${shortName(first.name)}` : processLabel(process.name),
    about: `${processTechnology(process.name, process.technologies)} on ${where} · ${said}`,
    color: meter === null && rule.kind !== "problem" ? VIRTUAL.stroke : PROCESS_GROUP, red: isRed(rule, process), meter,
    value: [hosts > 1 ? `× ${hosts}` : null, formatPercent(meter, unmeasured)].filter(Boolean).join(" · "), brief: formatPercent(meter, "no data"),
  };
};

const buildGroups = (processes: InfraProcess[], grouping: Grouping, rule: ProcessRule, servers: Map<string, InfraServer>): InfraGroup[] => {
  const named = new Map<string, number>();
  for (const process of processes) named.set(processLabel(process.name), (named.get(processLabel(process.name)) ?? 0) + 1);
  const groups = new Map<string, InfraGroup & { rank: number }>();
  for (const process of processes) {
    const { key, label, rank } = grouping.of(process);
    const group = groups.get(key) ?? { key, label, rank, blocks: [] };
    group.blocks.push(toBlock(process, rule, servers, (named.get(processLabel(process.name)) ?? 0) > 1));
    groups.set(key, group);
  }
  for (const group of groups.values()) group.blocks.sort((a, b) => Number(b.red) - Number(a.red) || a.label.localeCompare(b.label, undefined, { numeric: true }));
  return [...groups.values()].sort((a, b) => a.rank - b.rank || b.blocks.length - a.blocks.length || a.label.localeCompare(b.label));
};

const PlaceLine = ({ place, server, onOpenServer }: { place: ProcessPlace; server: InfraServer | undefined; onOpenServer: (id: string) => void }) => {
  const link = place.processes.find((process) => process.link !== null)?.link;
  return <li>
    {server ? <button type="button" title="Show this server" onClick={() => onOpenServer(server.id)}>{server.name}</button> : place.server} {times(place.processes.length)}
    <span className="infra-container-use">CPU {formatPercent(place.cpu)} · Memory {formatPercent(place.memory)}{link ? <> · <a href={link} target="_blank" rel="noopener noreferrer">Open process<ExternalLinkIcon /></a></> : null}</span>
  </li>;
};

const ProcessDetails = ({ process, data, rule, onClose, onOpenService, onOpenServer }: {
  process: InfraProcess; data: InfraData; rule: ProcessRule; onClose: () => void; onOpenService: (id: string) => void; onOpenServer: (id: string) => void;
}) => {
  const nameOf = (id: string) => data.serverById.get(id)?.name ?? id;
  const cpu = highest(process, "cpu");
  const memory = highest(process, "memory");
  const places = [...process.places].sort((a, b) => (b.cpu ?? -1) - (a.cpu ?? -1) || nameOf(a.server).localeCompare(nameOf(b.server)));
  return <Details name={process.name} facts={`${processTechnology(process.name, process.technologies)} · process group`} onClose={onClose}>
    <div>
      <div className="health-grid">
        <div><span>CPU, busiest server</span><b className={over(rule, "cpu", cpu) ? "is-critical" : undefined}>{formatPercent(cpu)}</b></div>
        <div><span>Memory, fullest server</span><b className={over(rule, "memory", memory) ? "is-critical" : undefined}>{formatPercent(memory)}</b></div>
        <div><span>Servers</span><b>{process.places.length}</b></div>
        <div><span>Open problems</span><b className={process.problems > 0 ? "is-critical" : undefined}>{process.problems}</b></div>
      </div>
      <span className="flow-detail-sub">CPU and memory are shares of the whole server.</span>
      {process.link && <a className="entity-link" href={process.link} target="_blank" rel="noopener noreferrer">Open process group in Dynatrace<ExternalLinkIcon /></a>}
      <NodeAnalyze key={process.id} id={process.id} name={process.name} kind="Process group" window={{ from: data.from, to: data.to }} flag={isRed(rule, process) ? ruleLabel(rule) : null} />
      {cpu === null && memory === null && <p className="virtual-note">No usage data: OneAgent in Discovery mode finds processes but does not measure them.</p>}
    </div>
    <Section title="Servers" empty="None." items={places.map((place) => <PlaceLine key={place.server} place={place} server={data.serverById.get(place.server)} onOpenServer={onOpenServer} />)} />
    <Services ids={process.services} names={data.serviceNames} onOpen={onOpenService} />
  </Details>;
};

const NO_GROUPS: InfraProcess[] = [];
const NO_SERVERS: InfraServer[] = [];

/** Every process group outside Kubernetes. What runs in pods is the Kubernetes layer. */
export const InfraProcesses = ({ infra, data, refresh, full, layerSwitch, filters, filtering, server, onClearServer, selectedId, onSelect, onOpenService, onOpenServer }: NarrowedProps) => {
  const [rule, setRule] = useState(() => readPercentRule(RULE_KEY, DEFAULT_RULE, Object.keys(RULE_NAMES) as ProcessRuleKind[]));
  const [groupChoice, setGroupChoice] = useState(() => recall(GROUP_KEY));
  const [redOnly, setRedOnly] = useState(false);
  const [hideSystem, setHideSystem] = useState(true);
  const processes = data?.processGroups ?? NO_GROUPS;
  const all = data?.servers ?? NO_SERVERS;
  const servers = useMemo(() => new Map(all.map((host) => [host.id, host])), [all]);
  const groupings = useMemo(() => serverGroupings(all), [all]);
  const grouping = useMemo<Grouping>(() => {
    const byServer = [...groupings.base, ...groupings.tags].find((option) => option.value === groupChoice);
    if (!byServer) return TECHNOLOGY;
    return { value: byServer.value, label: byServer.label, of: (process) => {
      const values = new Set(process.places.map((place) => { const host = servers.get(place.server); return host ? byServer.of(host) : null; }));
      const [only] = values;
      if (values.size > 1) return { key: "several", label: "Several", rank: 1 };
      return only === null || only === undefined ? { key: "none", label: byServer.none, rank: 2 } : { key: `group:${only}`, label: only, rank: 0 };
    } };
  }, [groupChoice, groupings, servers]);

  /** On most servers under one name, over all its process groups. */
  const widespread = useMemo(() => {
    const places = new Map<string, Set<string>>();
    for (const process of processes) {
      const at = places.get(process.name) ?? new Set<string>();
      process.places.forEach((place) => at.add(place.server));
      places.set(process.name, at);
    }
    const total = new Set(processes.flatMap((process) => process.places.map((place) => place.server))).size;
    return new Set(total < WIDESPREAD_FROM ? [] : [...places].filter(([, at]) => at.size >= total * WIDESPREAD).map(([name]) => name));
  }, [processes]);

  const { zone, tags } = filtering;
  const matching = useMemo(() => processes.filter((process) => matchesFilter(filtering, process, process.places.map((place) => servers.get(place.server)))), [filtering, processes, servers]);
  const here = useMemo(() => (server === null ? matching : matching.flatMap((process) => {
    const places = process.places.filter((place) => place.server === server.id);
    return places.length > 0 ? [{ ...process, places }] : [];
  })), [matching, server]);
  const shown = useMemo(() => (hideSystem ? here.filter((process) => !SYSTEM_PROCESS.test(process.name) && !widespread.has(process.name)) : here), [here, hideSystem, widespread]);
  const red = useMemo(() => shown.filter((process) => isRed(rule, process)), [rule, shown]);
  const groups = useMemo(() => buildGroups(redOnly ? red : shown, grouping, rule, servers), [grouping, red, redOnly, rule, servers, shown]);
  // The whole group, also when the map shows one server of it.
  const selected = processes.find((process) => process.id === selectedId) ?? null;
  const hiddenCount = here.length - shown.length;
  const unmeasured = shown.filter((process) => highest(process, "cpu") === null).length;

  return <InfraPanel infra={infra} full={full} refresh={refresh} filters={filters} hasData={processes.length > 0}
    emptyText="No process running outside Kubernetes at the end of this timeframe."
    nothingText={matching.length === 0 ? filterNothing(filtering, "process group") : redOnly && shown.length > 0 ? `No process group ${rulePhrase(rule)} in this timeframe.` : server && here.length === 0 ? "No process outside Kubernetes on this server." : "No process group is left to show."}
    picker={<>{layerSwitch}<GroupControl label="Group process groups by" base={[TECHNOLOGY, ...groupings.base]} tags={groupings.tags} value={grouping} onChange={(next) => { remember(GROUP_KEY, next); setGroupChoice(next); }} /></>}
    summary={<>{server ? <>Processes on <b>{server.name}</b></> : "Every process running outside Kubernetes"} · {shown.length} process group{shown.length === 1 ? "" : "s"}{filterPhrase(filtering, matching.length, processes.length, "process groups", true)}{red.length > 0 ? ` · ${red.length} ${rulePhrase(rule)}` : ""}{unmeasured > 0 ? ` · ${unmeasured} without usage data` : ""}{hiddenCount > 0 ? ` · ${hiddenCount} system and agent groups hidden` : ""} · click one for where it runs</>}
    legend={<>
      <span><b className="flow-swatch" style={{ background: PROCESS_GROUP }} />process group</span>
      <span><b className="flow-swatch" style={{ background: STATUS.problem }} />{ruleLabel(rule)}</span>
      {rule.kind !== "problem" && <span><b className="flow-swatch" style={{ background: VIRTUAL.stroke }} />no usage data</span>}
      <span className="flow-legend-divider" />
      <span>Bar: average {rule.kind === "memory" ? "memory" : "CPU"} use as a share of the whole server, where it is highest · × 3: on 3 servers</span>
    </>}
    controls={<>
      <RuleControl names={RULE_NAMES} value={rule} onChange={(next) => { remember(RULE_KEY, JSON.stringify(next)); setRule(next); }} />
      <Switch value={hideSystem} onChange={setHideSystem}>Hide system and agents</Switch>
      {server && <Button onClick={onClearServer}><Button.Prefix><XmarkIcon /></Button.Prefix>Show all servers’ processes</Button>}
    </>}
    redOnly={redOnly} onRedOnly={setRedOnly} groups={groups} pictureKey={["processes", grouping.value, hideSystem, server?.id ?? "", tags.join(","), zone ?? ""].join("|")} selectedId={selected?.id ?? null} onSelect={onSelect}
    details={selected && data && <ProcessDetails process={selected} data={data} rule={rule} onClose={() => onSelect(null)} onOpenService={onOpenService} onOpenServer={onOpenServer} />} />;
};
