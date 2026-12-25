import React, { useMemo } from "react";
import { DEFAULT_ALERT, type FlowRate, type ServiceFlowLayout } from "@opsnav/shared/serviceFlow";
import { formatNodeValue, type TrafficNode } from "@opsnav/shared/trafficMap";
import type { FlowZoom } from "../hooks/useFlowViewport";
import { PROCESS_GROUP, STATUS, TIER, VIRTUAL } from "../theme/colors";
import { ServiceFlowGraph } from "./ServiceFlowGraph";
import { ServiceFlowOverview } from "./ServiceFlowOverview";

/**
 * The traffic map's overview: every node its queries returned, as small blocks in the map's four
 * columns, instead of the top few per column. Hovering or selecting one lights its whole path across
 * the tiers - which RUM applications and services a host carries, which hosts a service runs on.
 *
 * The blocks and the tracing are the service flow's overview; shared/src/trafficMap.ts turns the map's
 * nodes and edges into its layout. Edges point from RUM applications to services to workloads to hosts, so
 * the service flow's "forward" is the map's left to right.
 */

const colorOf = (node: TrafficNode) => (node.virtual ? VIRTUAL.stroke : node.processGroup ? PROCESS_GROUP : TIER[node.kind]);

type TrafficOverviewProps = {
  nodes: TrafficNode[];
  layout: ServiceFlowLayout;
  selectedId: string | null;
  onSelect: (node: TrafficNode | null) => void;
  view: FlowZoom;
  columnCounts: ReadonlyMap<number, string>;
};

export const TrafficOverview = ({ nodes, layout, selectedId, onSelect, view, columnCounts }: TrafficOverviewProps) => {
  const byId = useMemo(() => new Map(nodes.map((node) => [node.id, node])), [nodes]);
  // Red is what it is on the map: an open problem.
  const alerted = useMemo(() => new Set(nodes.filter((node) => node.problems > 0).map((node) => node.id)), [nodes]);
  return <ServiceFlowOverview layout={layout} rates={new Map()} alerted={alerted} rule={DEFAULT_ALERT} selectedId={selectedId} fill={false} view={view} columnCounts={columnCounts}
    onSelect={(id) => onSelect(id === null ? null : byId.get(id) ?? null)}
    colorOf={(flowNode) => { const node = byId.get(flowNode.id); return node ? colorOf(node) : VIRTUAL.stroke; }}
    describe={(flowNode) => {
      const node = byId.get(flowNode.id);
      if (!node) return flowNode.name;
      const problems = node.problems;
      return `${node.subtitle} · ${formatNodeValue(node)}${problems > 0 ? ` · ${problems} open problem${problems === 1 ? "" : "s"}` : ""}`;
    }} />;
};

/**
 * "Fit to width": the same nodes as the overview, as the service flow's graph draws them - named boxes
 * with their figure, shrunk to the panel's width. Request rates make the calls into a service stream as
 * fast as in the service flow; what other columns carry is not a request rate, so their calls only show.
 */
export const TrafficFit = ({ nodes, layout, selectedId, onSelect, view }: Omit<TrafficOverviewProps, "columnCounts">) => {
  const byId = useMemo(() => new Map(nodes.map((node) => [node.id, node])), [nodes]);
  const alerted = useMemo(() => new Set(nodes.filter((node) => node.problems > 0).map((node) => node.id)), [nodes]);
  const rates = useMemo(() => new Map<string, FlowRate>(nodes.filter((node) => node.kind === "service" && node.value !== null)
    .map((node) => [node.id, { perMinute: node.value ?? 0, failureRate: 0, p50: null, p95: null }])), [nodes]);
  return <ServiceFlowGraph layout={layout} rates={rates} alerted={alerted} rule={DEFAULT_ALERT} selectedId={selectedId} fit view={view}
    onSelect={(id) => onSelect(id === null ? null : byId.get(id) ?? null)}
    colorOf={(flowNode) => { const node = byId.get(flowNode.id); return node ? colorOf(node) : VIRTUAL.stroke; }}
    describe={(flowNode) => {
      const node = byId.get(flowNode.id);
      if (!node) return flowNode.name;
      const problems = node.problems;
      return `${formatNodeValue(node)}${problems > 0 ? ` · ${problems} open problem${problems === 1 ? "" : "s"}` : ` · ${node.subtitle}`}`;
    }} />;
};

/** What a node is, in words: the third column holds Kubernetes workloads and process groups outside Kubernetes alike. */
export const nodeKindLabel = (node: TrafficNode) => node.virtual ? "not a monitored entity"
  : node.processGroup ? "process group · outside Kubernetes"
  : node.kind === "paas" ? "Kubernetes workload"
  : node.kind === "infrastructure" ? "host / Kubernetes node"
  : node.kind === "rum" ? "RUM application" : "service";

/** Overview and Fit to width colour nodes by what they are; without this, a process group's purple reads as a state. */
export const TrafficLegend = () => <div className="flow-legend traffic-legend">
  <span><b className="flow-swatch" style={{ background: TIER.rum }} />RUM application</span>
  <span><b className="flow-swatch" style={{ background: TIER.service }} />service</span>
  <span><b className="flow-swatch" style={{ background: TIER.paas }} />Kubernetes workload</span>
  <span><b className="flow-swatch" style={{ background: PROCESS_GROUP }} />process group (outside Kubernetes)</span>
  <span><b className="flow-swatch" style={{ background: TIER.infrastructure }} />host / Kubernetes node</span>
  <span><b className="flow-swatch is-unknown" style={{ background: VIRTUAL.stroke }} />external callers</span>
  <span><b className="flow-swatch" style={{ background: STATUS.problem }} />has open problems</span>
</div>;
