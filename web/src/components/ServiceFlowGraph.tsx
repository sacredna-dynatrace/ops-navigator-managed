import React, { useMemo, useState } from "react";
import { describeRate, formatRate, isQuiet, pathThrough, serviceTypeLabel, type AlertRule, type FlowEdge, type FlowNode, type FlowRate, type ServiceFlowLayout } from "@opsnav/shared/serviceFlow";
import { useFlowViewport, type FlowZoom } from "../hooks/useFlowViewport";
import { ACTIVE, STATUS, TIER, VIRTUAL } from "../theme/colors";

/**
 * Who calls whom, drawn left to right by call depth: the whole tenant, or the flow from one RUM
 * application or one service.
 *
 * Column 0 holds RUM applications, column 1 where calls enter (the services a frontend calls first,
 * and in the whole-tenant view every service no other service calls), and a service's column is the
 * longest call chain that reaches it - so every call points right, sometimes across a column. Only a
 * call that closes a cycle (A calls B calls A) points back, and it is drawn as a dashed arc only for
 * the selected node; the node carries a ↺ count instead.
 *
 * Columns can be capped (the cap also stops the walk: a service left out does not pull in what only
 * it calls). Tenant D's whole-tenant view ran 17 columns deep with 26 services in one column, so
 * the canvas shrinks to the panel's width down to MIN_SCALE and scrolls past that. A flow narrower
 * than the panel is spread to fill it instead: wider nodes, then wider gaps.
 *
 * Edges carry no volume: the Managed API says who calls whom, not how often. A line's speed follows
 * all requests of the service it leads to.
 */

/** One trip of a particle along a highlighted call, in seconds. */
const PARTICLE_SECONDS = 1.8;
/**
 * How long one dash cycle of a call line takes: busier callees stream faster. A callee with no
 * requests in the timeframe gets no stream at all, so a still line reads "nothing flows here".
 */
const streamSeconds = (rate: FlowRate | undefined) => {
  if (!rate || rate.perMinute <= 0) return null;
  const seconds = 2.6 - Math.log10(rate.perMinute + 1) * 0.5;
  return Math.round(Math.min(2.6, Math.max(0.5, seconds)) * 100) / 100;
};

/**
 * The same for a node's second line, which has room for about 30 characters. What the red rule goes
 * by must not be cut, so the type gives way to it; a failure share shows only when it matters.
 */
const nodeLine = (type: string, rate: FlowRate | undefined, rule: AlertRule, alerted: boolean) => {
  const label = serviceTypeLabel(type);
  if (rule.kind !== "failure") return `${rate ? describeRate(rate, rule, alerted) : alerted ? "open problem" : "no data"} · ${label}`;
  if (!rate) return `${label} · no data`;
  return `${label} · ${formatRate(rate.perMinute)}${rate.perMinute > 0 && rate.failureRate >= 1 ? ` · ${rate.failureRate.toFixed(0)}% err` : ""}`;
};

const COLUMN_WIDTH = 236;
const NODE_WIDTH = 196;
const NODE_HEIGHT = 46;
const ROW_HEIGHT = 60;
const PAD = 24;
const HEADER = 34;

const truncate = (value: string, length: number) => (value.length > length ? `${value.slice(0, length - 1)}…` : value);

/** The colour of a node's left bar: its tier on the map, so the two pages read alike. */
export const accent = (node: FlowNode) => node.kind === "app" ? TIER.rum : node.type === "DATABASE_SERVICE" ? TIER.paas : node.type === "EXTERNAL" || node.unknown ? VIRTUAL.stroke : TIER.service;

/** Past this many lit calls the particles are left out: the dashes already show the direction. */
const MAX_PARTICLE_EDGES = 80;

type ServiceFlowGraphProps = {
  layout: ServiceFlowLayout;
  rates: Map<string, FlowRate>;
  /** Services drawn red, by the highlight rule the user picked. */
  alerted: Set<string>;
  /** That rule: the number shown beside a service is the one it goes by. */
  rule: AlertRule;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  /** Shrink the canvas to the panel's width so the whole flow is in view, down to MIN_SCALE. */
  fit: boolean;
  view: FlowZoom;
  /** A node's colour and its second line, for a caller whose nodes are not all services (the traffic map). */
  colorOf?: (node: FlowNode) => string;
  describe?: (node: FlowNode) => string;
};

/**
 * How far "Fit to width" shrinks. Low enough that tenant D's 19 columns fit a 1440px panel - the
 * labels are then too small to read, which is what the hover title and the zoom (up to 4x, so past 100%) are for.
 * "Actual size" was dropped in 1.0.80 for that zoom.
 */
const MIN_SCALE = 0.3;
/**
 * When the flow is narrower than the panel, "Fit to width" spreads it instead of leaving the right
 * side empty: nodes widen first, up to this much, so longer names show; the rest goes to the gaps.
 */
const MAX_NODE_GROWTH = 104;
/** About how wide one character of a node's name is, for cutting names to the node. */
const CHAR_WIDTH = 6.6;

export const ServiceFlowGraph = ({ layout, rates, alerted, rule, selectedId, onSelect, fit, view, colorOf = accent, describe }: ServiceFlowGraphProps) => {
  const { size, frameRef, frameProps } = useFlowViewport(view);
  const available = size.width;
  const [hoverId, setHoverId] = useState<string | null>(null);
  const columns = Math.max(...layout.nodes.map((node) => node.depth)) + 1;
  const firstColumn = Math.min(...layout.nodes.map((node) => node.depth));
  const rows = Math.max(1, ...layout.nodes.map((node) => node.row + 1));
  const backEdges = layout.edges.filter((edge) => edge.back).length;
  const columnCount = columns - firstColumn;
  const naturalWidth = PAD * 2 + (columnCount - 1) * COLUMN_WIDTH + NODE_WIDTH;
  // A pixel short of the panel, so rounding never adds a horizontal scrollbar.
  const room = Math.floor(available) - 2;
  const spread = fit && room > naturalWidth;
  const nodeWidth = spread ? NODE_WIDTH + Math.min(MAX_NODE_GROWTH, (room - naturalWidth) / columnCount) : NODE_WIDTH;
  const columnStep = spread && columnCount > 1 ? (room - PAD * 2 - nodeWidth) / (columnCount - 1) : COLUMN_WIDTH;
  const width = spread ? room : naturalWidth;
  /** Characters a name and a meta line hold, at this node width. */
  const nameChars = 27 + Math.floor((nodeWidth - NODE_WIDTH) / CHAR_WIDTH);
  const metaChars = 33 + Math.floor((nodeWidth - NODE_WIDTH) / (CHAR_WIDTH - 1));
  const height = HEADER + rows * ROW_HEIGHT + 24 + (backEdges > 0 ? 40 : 0);
  const position = useMemo(() => new Map(layout.nodes.map((node) => [node.id, { x: PAD + (node.depth - firstColumn) * columnStep, y: HEADER + node.row * ROW_HEIGHT }])), [columnStep, firstColumn, layout.nodes]);
  const quiet = useMemo(() => isQuiet(layout), [layout]);
  /** Whose path is lit. Hovering counts only among quiet lines, where a path cannot be told apart otherwise. */
  const focusId = quiet && hoverId && position.has(hoverId) ? hoverId : selectedId;
  const lit = useMemo(() => (focusId && position.has(focusId) ? pathThrough(focusId, layout.edges.filter((edge) => !edge.back)) : null), [focusId, layout.edges, position]);
  const drawnEdges = useMemo(() => {
    const isLit = (edge: FlowEdge) => lit !== null && lit.has(edge.source) && lit.has(edge.target);
    const edges = layout.edges.filter((edge) => (edge.back ? edge.source === focusId || edge.target === focusId : !quiet || lit === null || isLit(edge)));
    // Among faint lines the calls into a red service go last, so nothing is drawn over them.
    return quiet ? [...edges].sort((a, b) => Number(alerted.has(a.target)) - Number(alerted.has(b.target))) : edges;
  }, [alerted, focusId, layout.edges, lit, quiet]);
  const particles = !quiet || drawnEdges.length <= MAX_PARTICLE_EDGES;
  const backOut = useMemo(() => {
    const counts = new Map<string, number>();
    for (const edge of layout.edges) if (edge.back) counts.set(edge.source, (counts.get(edge.source) ?? 0) + 1);
    return counts;
  }, [layout.edges]);
  const columnRows = (depth: number) => layout.nodes.filter((node) => node.depth === depth).length;
  const scale = (fit && available > 0 && !spread ? Math.min(1, Math.max(MIN_SCALE, available / width)) : 1) * view.zoom;

  return (
    <div {...frameProps} ref={frameRef}>
      <svg className="flow-canvas" width={Math.round(width * scale)} height={Math.round(height * scale)} viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Service call flow" onClick={() => onSelect(null)}>
        <defs>
          <marker id="flow-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L8,4 L0,8 z" fill="var(--ops-edge-quiet)" /></marker>
          <marker id="flow-arrow-active" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L8,4 L0,8 z" fill={ACTIVE} /></marker>
        </defs>
        {Array.from({ length: columns - firstColumn }, (_, index) => {
          const depth = firstColumn + index;
          const x = PAD + index * columnStep;
          return <g key={`column-${depth}`}>
            <text className="flow-column-label" x={x} y={16}>{layout.columnLabels.get(depth) ?? ""}</text>
            {(layout.hidden[depth] ?? 0) > 0 && <text className="flow-hidden" x={x} y={HEADER + columnRows(depth) * ROW_HEIGHT + 4}>+{layout.hidden[depth]} more not drawn</text>}
          </g>;
        })}
        {drawnEdges.map((edge) => {
          const from = position.get(edge.source);
          const to = position.get(edge.target);
          if (!from || !to) return null;
          const active = edge.back || (lit ? lit.has(edge.source) && lit.has(edge.target) : false);
          const dimmed = lit !== null && !active;
          let path: string;
          if (edge.back) {
            // Under the nodes, from the caller's bottom to the callee's bottom.
            const x1 = from.x + nodeWidth / 2;
            const x2 = to.x + nodeWidth / 2 + (x1 === to.x + nodeWidth / 2 ? 18 : 0);
            const y1 = from.y + NODE_HEIGHT;
            const y2 = to.y + NODE_HEIGHT;
            const dip = Math.max(y1, y2) + 18 + Math.min(Math.abs(x1 - x2) / 20, 14);
            path = `M ${x1} ${y1} C ${x1} ${dip}, ${x2} ${dip}, ${x2} ${y2}`;
          } else {
            const x1 = from.x + nodeWidth;
            const y1 = from.y + NODE_HEIGHT / 2;
            const x2 = to.x;
            const y2 = to.y + NODE_HEIGHT / 2;
            const mid = (x1 + x2) / 2;
            path = `M ${x1} ${y1} C ${mid} ${y1}, ${mid} ${y2}, ${x2 - 2} ${y2}`;
          }
          const failing = alerted.has(edge.target);
          if (quiet && !active) return <g key={`${edge.source}>${edge.target}`} className={`flow-edge is-quiet${failing ? " is-failing" : ""}`}><path d={path} /></g>;
          const flowSeconds = streamSeconds(rates.get(edge.target));
          return <g key={`${edge.source}>${edge.target}`} className={`flow-edge${edge.back ? " is-back" : ""}${active ? " is-active" : ""}${dimmed ? " is-dimmed" : ""}${failing ? " is-failing" : ""}`}>
            <path d={path} markerEnd={`url(#${active ? "flow-arrow-active" : "flow-arrow"})`} />
            {!edge.back && flowSeconds !== null && <path className="flow-stream" d={path} style={{ animationDuration: `${flowSeconds}s` }} />}
            {particles && !edge.back && active && flowSeconds !== null && [0, 1].map((index) => <circle key={index} className="flow-particle" r={3.2}>
              <animateMotion dur={`${PARTICLE_SECONDS}s`} begin={`${index * (PARTICLE_SECONDS / 2)}s`} repeatCount="indefinite" path={path} />
            </circle>)}
          </g>;
        })}
        {layout.nodes.map((node) => {
          const at = position.get(node.id);
          if (!at) return null;
          const rate = rates.get(node.id);
          const failing = alerted.has(node.id);
          const selected = node.id === selectedId;
          const dimmed = lit !== null && !lit.has(node.id);
          const select = (event: React.SyntheticEvent) => { event.stopPropagation(); onSelect(selected ? null : node.id); };
          return <g key={node.id} className={`flow-node${selected ? " is-selected" : ""}${dimmed ? " is-dimmed" : ""}${failing ? " is-failing" : ""}${node.unknown ? " is-unknown" : ""}`} transform={`translate(${at.x} ${at.y})`}
            role="button" tabIndex={0} aria-pressed={selected} onClick={select} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") select(event); }}
            onMouseEnter={() => setHoverId(node.id)} onMouseLeave={() => setHoverId((current) => (current === node.id ? null : current))}>
            <rect className="flow-box" width={nodeWidth} height={NODE_HEIGHT} rx={6} stroke={selected ? ACTIVE : failing ? STATUS.problem : undefined} />
            <rect width={4} height={NODE_HEIGHT - 8} x={4} y={4} rx={2} fill={failing ? STATUS.problem : colorOf(node)} />
            <text className="flow-name" x={14} y={19}>{truncate(node.name, (backOut.get(node.id) ?? 0) > 0 || node.hiddenCalls > 0 ? nameChars - 4 : nameChars)}</text>
            <text className="flow-meta" x={14} y={35}>{truncate(describe ? describe(node) : node.kind === "app" ? "RUM application" : nodeLine(node.type, rate, rule, failing), node.hiddenCalls > 0 ? metaChars - 4 : metaChars)}</text>
            {node.hiddenCalls > 0 && <text className="flow-more" x={nodeWidth - 6} y={35}>+{node.hiddenCalls}</text>}
            {(backOut.get(node.id) ?? 0) > 0 && <text className="flow-more" x={nodeWidth - 6} y={19}>↺{backOut.get(node.id)}</text>}
            <title>{`${node.name}\n${describe ? describe(node) : node.kind === "app" ? "RUM application" : `${serviceTypeLabel(node.type)} · ${describeRate(rate, rule, failing)}`}${node.hiddenCalls > 0 ? `\nCalls ${node.hiddenCalls} more service${node.hiddenCalls === 1 ? "" : "s"} not drawn` : ""}${(backOut.get(node.id) ?? 0) > 0 ? `\nCalls back to ${backOut.get(node.id)} service${backOut.get(node.id) === 1 ? "" : "s"} drawn earlier - select it to see them` : ""}${node.unknown ? "\nNot among this timeframe's services: its callees are unknown" : ""}`}</title>
          </g>;
        })}
      </svg>
    </div>
  );
};
