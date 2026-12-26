import React, { useMemo, useState } from "react";
import { Link } from "react-router";
import { Button } from "@dynatrace/strato-components/buttons";
import { Switch, ToggleButtonGroup } from "@dynatrace/strato-components/forms";
import { ExternalLinkIcon, XmarkIcon } from "@dynatrace/strato-icons";
import type { TrafficMapResponse } from "@opsnav/shared/api-types";
import { formatMs, relatedOnly } from "@opsnav/shared/serviceFlow";
import { formatEdgeValue, formatNodeValue, formatNumber, pickServices, trafficLayout, type TrafficEdge, type TrafficNode } from "@opsnav/shared/trafficMap";
import { api } from "../api/client";
import { useApi, type ApiState } from "../api/useApi";
import { useFullScreen } from "../hooks/useFullScreen";
import { CapControl, readCap } from "./CapControl";
import { NodeAnalyze } from "./NodeAnalyze";
import { PerColumnControl, readPerColumn } from "./PerColumnControl";
import { RefreshControl, type RefreshControlProps } from "./RefreshControl";
import type { InfraLayer } from "./InfraMapView";
import type { FlowStartParam } from "./ServiceFlowView";
import { SortControl } from "./SortControl";
import { TagControl } from "./TagControl";
import { TopologyGraph, type TopologySort } from "./TopologyGraph";
import { TrafficFit, TrafficLegend, TrafficOverview, nodeKindLabel } from "./TrafficOverview";
import { ZoneControl } from "./ZoneControl";
import { FullScreenButton, ZoomControl, useZoom } from "./ZoomControl";

/** "overview" and "fit" draw every node; "map" is the animated map of the top few per column. */
type Canvas = "overview" | "fit" | "map";
const CAP_KEY = "ops-navigator.traffic.fitPerColumn";
const OFF_MAP_SHOWN = 5;
const NO_NODES: TrafficNode[] = [];
const NO_EDGES: TrafficEdge[] = [];

const BYTE_UNITS = ["B", "KiB", "MiB", "GiB", "TiB"];
const formatBytes = (bytes: number | null, suffix = "") => {
  if (bytes === null) return "—";
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < BYTE_UNITS.length - 1) { value /= 1024; unit += 1; }
  return `${value.toFixed(unit > 0 && value < 10 ? 1 : 0)} ${BYTE_UNITS[unit]}${suffix}`;
};
const formatPercent = (value: number | null) => (value === null ? "—" : `${value.toFixed(1)}%`);
const HIGH_USAGE = 90;

type Row = { label: string; value: string; critical?: boolean };
const figures = ({ service, app, workload, host }: TrafficNode): Row[] => {
  const usage = (label: string, value: number | null): Row => ({ label, value: formatPercent(value), critical: value !== null && value >= HIGH_USAGE });
  if (service) return [
    { label: "Requests", value: service.requests.toLocaleString() },
    { label: "Failure rate", value: `${service.failureRate.toFixed(2)}%`, critical: service.failureRate > 0 },
    { label: "Response time p50", value: service.p50 === null ? "—" : formatMs(service.p50) },
    { label: "Response time p95", value: service.p95 === null ? "—" : formatMs(service.p95) },
  ];
  if (app) return [
    { label: "User actions", value: app.actions.toLocaleString() },
    { label: "Errors", value: app.errors.toLocaleString(), critical: app.errors > 0 },
    { label: "Page load (average)", value: app.loadMs === null ? "—" : `${Math.round(app.loadMs).toLocaleString()} ms` },
  ];
  if (workload) return [
    { label: "Pods running", value: `${workload.pods}`, critical: workload.podsDesired !== null && workload.pods < workload.podsDesired },
    { label: "Pods desired", value: workload.podsDesired === null ? "—" : `${workload.podsDesired}` },
    { label: "CPU usage", value: workload.cpu === null ? "—" : `${formatNumber(workload.cpu)} mcore` },
    { label: "Memory usage", value: formatBytes(workload.memory) },
  ];
  if (host) return [
    usage("CPU usage", host.cpu), usage("Memory usage", host.memory), usage("Fullest disk", host.disk),
    { label: "Network in", value: formatBytes(host.received, "/s") }, { label: "Network out", value: formatBytes(host.sent, "/s") },
  ];
  return [];
};

const layerOf = (node: TrafficNode): InfraLayer => (node.kind === "infrastructure" ? "servers" : node.processGroup ? "processes" : "kubernetes");

const Details = ({ node, nodes, edges, window, onSelect, onOpenFlow, onOpenInfra }: { node: TrafficNode; window: { from: string; to: string }; nodes: ReadonlyMap<string, TrafficNode>; edges: TrafficEdge[]; onSelect: (id: string | null) => void; onOpenFlow: (start: FlowStartParam) => void; onOpenInfra: (layer: InfraLayer, id: string) => void }) => {
  const rows = figures(node);
  const links = edges.filter((edge) => edge.source === node.id || edge.target === node.id);
  return <aside className="details-panel flow-details" aria-label={`${node.name} details`}>
    <div className="panel-heading"><div><h2>{node.name}</h2><p>{node.subtitle}</p></div>
      <Button size="condensed" variant="default" aria-label="Close details" onClick={() => onSelect(null)}><Button.Prefix><XmarkIcon /></Button.Prefix></Button></div>
    <div className="selected-detail">
      <div className="detail-type">{nodeKindLabel(node)}</div>
      <strong>{formatNodeValue(node)}</strong>
      <span>{node.problems > 0 ? `${node.problems} open problem${node.problems === 1 ? "" : "s"}` : node.virtual ? "All services below together" : "No open problem"}</span>
      {node.virtual && <p className="virtual-note">Nothing monitored calls these services, so their requests come from outside: browsers without RUM, API clients, batch jobs. This stands in for those callers, and its rate is the services’ own.</p>}
      {node.monitoringMode === "INFRASTRUCTURE" && links.length === 0 && <p className="virtual-note">Infrastructure-only monitoring: OneAgent creates no services on this host, so no traffic path reaches it.</p>}
      {node.link && <a className="entity-link" href={node.link} target="_blank" rel="noopener noreferrer">Open {node.name} in Dynatrace<ExternalLinkIcon /></a>}
      {!node.virtual && <NodeAnalyze key={node.id} id={node.id} name={node.name} kind={nodeKindLabel(node)} window={window} flag={node.problems > 0 ? "with an open problem" : null} />}
      {!node.virtual && (node.kind === "service" || node.kind === "rum") && <div className="flow-restart"><Button size="condensed" onClick={() => onOpenFlow(node.kind === "rum" ? { app: node.id } : { service: node.id })}>Show the service flow from here</Button></div>}
      {(node.kind === "paas" || node.kind === "infrastructure") && <div className="flow-restart"><Button size="condensed" onClick={() => onOpenInfra(layerOf(node), node.id)}>Show in the infra map</Button></div>}
      {rows.length > 0 && <><hr /><div className="health-grid">{rows.map((row) => <div key={row.label}><span>{row.label}</span><b className={row.critical ? "is-critical" : undefined}>{row.value}</b></div>)}</div></>}
      <hr /><span>Connections ({links.length})</span>
      {links.map((edge) => {
        const other = nodes.get(edge.source === node.id ? edge.target : edge.source);
        return other && <div className="connection-row" key={edge.id}><button type="button" onClick={() => onSelect(other.id)}>{other.name}</button><b>{edge.target === node.id && edge.perMinute === null ? (edge.kind === "call" ? "called by" : "runs here") : formatEdgeValue(edge)}</b></div>;
      })}
    </div>
  </aside>;
};

const withProblems = (nodes: TrafficNode[]) => {
  const failing = nodes.filter((node) => node.problems > 0).length;
  return <>{nodes.length.toLocaleString()} / <span className={failing > 0 ? "metric-critical" : undefined}>{failing.toLocaleString()}</span></>;
};

/** From users to machines: which services carry the traffic, what they run on, and where the problems are. */
export const TrafficMapView = ({ traffic, refresh, onOpenFlow, onOpenInfra }: { traffic: ApiState<TrafficMapResponse>; refresh: RefreshControlProps; onOpenFlow: (start: FlowStartParam) => void; onOpenInfra: (layer: InfraLayer, id: string) => void }) => {
  const { data } = traffic;
  const nodes = data?.nodes ?? NO_NODES;
  const edges = data?.edges ?? NO_EDGES;
  const zones = useApi(api.zones);
  const [canvas, setCanvas] = useState<Canvas>("overview");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [zone, setZone] = useState<string | null>(null);
  const [tags, setTags] = useState<string[]>([]);
  const [unconnected, setUnconnected] = useState(true);
  const [pathOnly, setPathOnly] = useState(false);
  const [fitCap, setFitCap] = useState(() => readCap(CAP_KEY));
  const [perColumn, setPerColumn] = useState(readPerColumn);
  const [sortBy, setSortBy] = useState<TopologySort>("value");
  const { isFull, toggle: toggleFull } = useFullScreen();

  const byId = useMemo(() => new Map(nodes.map((node) => [node.id, node])), [nodes]);
  const selected = selectedId ? byId.get(selectedId) ?? null : null;
  const select = (node: TrafficNode | null) => setSelectedId(node?.id ?? null);
  const tagOptions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const node of nodes) for (const tag of new Set(node.tags)) counts.set(tag, (counts.get(tag) ?? 0) + 1);
    return [...counts].map(([tag, count]) => ({ tag, count })).sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
  }, [nodes]);
  const picked = useMemo(() => pickServices(nodes, zone, tags), [nodes, tags, zone]);
  const { layout, columnCounts, left } = useMemo(() => trafficLayout(nodes, edges, { picked, unconnected, perColumn: canvas === "fit" ? fitCap : 0 }), [canvas, edges, fitCap, nodes, picked, unconnected]);
  const pathFocus = pathOnly && selected && layout.nodes.some((node) => node.id === selected.id) ? selected : null;
  const drawn = useMemo(() => (pathFocus ? relatedOnly(layout, pathFocus.id) : layout), [layout, pathFocus]);
  const hidden = drawn.hidden.reduce((sum, count) => sum + (count ?? 0), 0);
  const view = useZoom(["traffic", canvas, unconnected, zone, tags.join(","), fitCap, isFull, pathFocus?.id ?? ""].join("|"), isFull);

  const errors = [...(traffic.error ? [{ part: "Traffic map", message: traffic.error }] : []), ...(data?.failed ?? []), ...(zones.error ? [{ part: "Management zones", message: zones.error }] : [])];
  const truncated = [...(data?.truncated ?? []), ...(zones.data?.truncated ?? [])];
  const messages = <>
    {errors.length > 0 && <div className="query-message query-error" role="alert"><div className="query-error-list"><strong>{errors.length} part{errors.length === 1 ? "" : "s"} of the traffic map could not be read.</strong>{errors.map((item) => <span key={item.part}><b>{item.part}:</b> {item.message}</span>)}</div></div>}
    {truncated.length > 0 && <div className="query-message" role="status">Only part of the data was read ({truncated.map((item) => `${item.kind}: first ${item.count.toLocaleString()}`).join(", ")}), so counts and paths may be incomplete. Narrow the timeframe.</div>}
  </>;
  const ofKind = (kind: TrafficNode["kind"]) => nodes.filter((node) => node.kind === kind && !node.virtual);
  const filterNames = [zone ? "management zone" : "", tags.length > 0 ? "tags" : ""].filter(Boolean).join(" and ");
  const offMap = data?.offMap ?? [];

  return <>
    {!isFull && messages}
    {data && !isFull && <section className="metric-strip" aria-label="Totals, and how many have an open problem">
      {([["RUM applications", withProblems(ofKind("rum"))], ["Services", withProblems(ofKind("service"))], ["Workloads / processes", withProblems(ofKind("paas"))], ["Hosts", withProblems(ofKind("infrastructure"))]] as const)
        .map(([label, value]) => <div className="metric-tile" key={label}><span>{label}</span><div className="metric-value">{value}</div><span>Total / with an open problem</span></div>)}
      <div className="metric-tile"><span>Open problems</span><div className={`metric-value${data.openProblems > 0 ? " metric-critical" : ""}`}>{data.openProblems}</div><span>In this timeframe</span></div>
    </section>}
    <section className={`graph-panel flow-panel${isFull ? " is-full" : ""}`}>
      <div className="flow-title traffic-title">
        <h2>Traffic map</h2>
        {nodes.length > 0 && canvas !== "map" && <ZoomControl view={view} />}
        <FullScreenButton isFull={isFull} onToggle={toggleFull} />
        {isFull && <div className="flow-refresh"><RefreshControl {...refresh} /></div>}
      </div>
      {isFull && messages}
      <div className="panel-heading"><div>
        <p>Applications, the services they call, what those run on, and the hosts. Dynatrace measures requests per service, not per line, so a line shows a rate only when it is the service’s own: it runs in one place, or nothing monitored calls it.</p>
      </div>
      <div className="flow-panel-tools">
        {canvas !== "map" && <TrafficLegend />}
        <div className="flow-controls">
          <ZoneControl zones={zones.data?.zones ?? []} value={zone} onChange={setZone} />
          <TagControl options={tagOptions} value={tags} onChange={setTags} />
          {canvas !== "map" && <><Switch value={unconnected} onChange={setUnconnected}>Show unconnected</Switch><Switch value={pathOnly} onChange={setPathOnly}>Selected path only</Switch></>}
          {canvas === "fit" && <CapControl value={fitCap} onChange={setFitCap} storageKey={CAP_KEY} noun="nodes" />}
          {canvas === "map" && <><PerColumnControl value={perColumn} onChange={setPerColumn} /><SortControl value={sortBy} onChange={setSortBy} /></>}
          <ToggleButtonGroup value={canvas} onChange={(value) => setCanvas(value === "fit" || value === "map" ? value : "overview")} aria-label="Traffic map canvas">
            <ToggleButtonGroup.Item value="overview">Overview</ToggleButtonGroup.Item>
            <ToggleButtonGroup.Item value="fit">Fit to width</ToggleButtonGroup.Item>
            <ToggleButtonGroup.Item value="map">Top N</ToggleButtonGroup.Item>
          </ToggleButtonGroup>
        </div>
      </div></div>
      {offMap.length > 0 && <p className="filter-note">{offMap.length === 1 ? "1 open problem is" : `${offMap.length} open problems are`} on entities this map does not draw ({[...new Set(offMap.flatMap((problem) => problem.types))].join(", ")}): {offMap.slice(0, OFF_MAP_SHOWN).map(({ displayId }, index) => <React.Fragment key={displayId}>{index > 0 && ", "}<Link to={`/blast-radius?problem=${encodeURIComponent(displayId)}`}>{displayId}</Link></React.Fragment>)}{offMap.length > OFF_MAP_SHOWN ? ` and ${offMap.length - OFF_MAP_SHOWN} more` : ""}</p>}
      {nodes.length === 0
        ? <p className="map-state" role="status">{traffic.isLoading ? "Loading the traffic map…" : traffic.error ? "The traffic map could not be read." : "Nothing was monitored in this timeframe."}</p>
        : <>
          <p className="filter-note">
            {picked ? `${picked.size.toLocaleString()} service${picked.size === 1 ? "" : "s"} match the ${filterNames}, drawn with every path through them` : `${nodes.filter((node) => !node.virtual).length.toLocaleString()} nodes`}
            {canvas !== "map" && !picked && !unconnected && left > 0 ? ` · ${left.toLocaleString()} without a connection left out` : ""}
            {canvas !== "map" && hidden > 0 ? ` · ${hidden.toLocaleString()} not drawn (top ${fitCap} per column)` : ""}
            {data && data.emptyWorkloads > 0 ? ` · ${data.emptyWorkloads.toLocaleString()} Kubernetes workloads without a pod are not shown` : ""}
            {canvas === "map" ? " · click a node to centre the map on it" : pathFocus ? ` · showing only ${pathFocus.name}’s path` : pathOnly ? " · click a node to show only its path" : " · hover or click a node to trace its path"}
          </p>
          <div className={`flow-stage${selected ? " has-details" : ""}`}>
            <div className="flow-stage-main">
              {picked?.size === 0 ? <p className="map-state" role="status">No service in this timeframe matches the selected {filterNames}.</p>
                : canvas === "map" ? <TopologyGraph nodes={nodes} edges={edges} sortBy={sortBy} perColumn={perColumn} serviceFilter={picked} selectedId={selected?.id ?? null} onSelectionChange={select} />
                : canvas === "fit" ? <TrafficFit nodes={nodes} layout={drawn} selectedId={selected?.id ?? null} onSelect={select} view={view} />
                // The headings count whole columns; a path shows its own.
                : <TrafficOverview nodes={nodes} layout={drawn} columnCounts={pathFocus ? new Map() : columnCounts} selectedId={selected?.id ?? null} onSelect={select} view={view} />}
            </div>
            {selected && data && <Details node={selected} nodes={byId} edges={edges} window={{ from: data.from, to: data.to }} onSelect={setSelectedId} onOpenFlow={onOpenFlow} onOpenInfra={onOpenInfra} />}
          </div>
        </>}
    </section>
  </>;
};
