import React, { useMemo } from "react";
import type { BlastGraph } from "@opsnav/shared/api-types";
import type { Problem } from "@opsnav/shared/problem";
import { STATUS, TIER, VIRTUAL } from "../theme/colors";

/**
 * Draws the rings the BFF built (shared/src/blastLayout.ts). Spread is ordered by the call graph, not
 * by time: Davis stamps the events of a problem with the same minute, so there is no timing to replay.
 */
type GraphNode = BlastGraph["nodes"][number];

const VIEW = { width: 760, height: 620 };
const CENTRE = { x: VIEW.width / 2, y: VIEW.height / 2 - 6 };
const RADII = [0, 125, 210, 285];
const ringRadius = (ring: number) => RADII[Math.min(ring, RADII.length - 1)] ?? 0;
const NODE_RADIUS = 15;
const ROOT_RADIUS = 26;
/** Delay between rings as the radius unfolds, and the particle speed inward. */
const RING_DELAY_MS = 380;
const PARTICLE_SECONDS = 2.2;

const truncate = (value: string, length: number) => (value.length > length ? `${value.slice(0, length - 1)}…` : value);

/** Angles per ring, with each node set near its parent so edges fan out instead of crossing. */
const positionNodes = (nodes: GraphNode[]) => {
  const positions = new Map<string, { x: number; y: number; angle: number }>();
  const byRing = new Map<number, GraphNode[]>();
  for (const node of nodes) byRing.set(node.ring, [...(byRing.get(node.ring) ?? []), node]);
  if (nodes[0]) positions.set(nodes[0].id, { ...CENTRE, angle: 0 });
  for (const ring of [...byRing.keys()].filter((ring) => ring > 0).sort((a, b) => a - b)) {
    const members = byRing.get(ring) ?? [];
    const parentAngle = (node: GraphNode) => (node.parent ? positions.get(node.parent)?.angle ?? 0 : 0);
    members.sort((a, b) => (ring === 1 ? 0 : parentAngle(a) - parentAngle(b)));
    const radius = ringRadius(ring);
    members.forEach((node, index) => {
      // Start at the top and go clockwise; a ring of one sits straight above its parent.
      const angle = members.length === 1 ? parentAngle(node) || -Math.PI / 2 : -Math.PI / 2 + (index / members.length) * Math.PI * 2;
      positions.set(node.id, { x: CENTRE.x + radius * Math.cos(angle), y: CENTRE.y + radius * Math.sin(angle), angle });
    });
  }
  return positions;
};

const kindColour = (node: GraphNode) => node.kind === "frontend" ? TIER.rum : node.kind === "service" ? TIER.service : TIER.infrastructure;

const edgeTitle = (node: GraphNode, parent: string) =>
  node.downstream ? `${parent} calls ${node.name}`
    : `${node.name} ${node.relation === "runs on" ? "runs on" : node.relation === "calls" ? "calls" : "affected with"} ${parent}`;

const nodeTitle = (node: GraphNode, problem: Problem, graph: BlastGraph) => {
  if (node.kind === "root") {
    if (problem.origin === "root") return "Davis root cause";
    return problem.origin === "self" ? "the problem is this entity's own (no root cause elsewhere)" : "concurrent events grouped by Davis, no causal link";
  }
  if (node.event) return "one of the concurrent events";
  if (node.shared) return "called by the root and other flagged services, and failing too: the likelier cause";
  if (node.affected) return "confirmed affected by Davis";
  return graph.direction === "callees" ? "the application depends on it, not flagged by Davis" : "depends on the problem, not flagged by Davis";
};

export const BlastRadiusGraph = ({ problem, graph }: { problem: Problem; graph: BlastGraph }) => {
  const positions = useMemo(() => positionNodes(graph.nodes), [graph.nodes]);
  const byId = useMemo(() => new Map(graph.nodes.map((node) => [node.id, node])), [graph.nodes]);
  return (
    <svg className="blast-canvas" viewBox={`0 0 ${VIEW.width} ${VIEW.height}`} role="img" aria-label={`Blast radius of ${problem.title}`}>
      {RADII.slice(1).map((radius, index) => <circle key={radius} className="blast-ring-guide" cx={CENTRE.x} cy={CENTRE.y} r={radius} style={{ animationDelay: `${(index + 1) * RING_DELAY_MS}ms` }} />)}
      {graph.nodes.filter((node) => node.parent).map((node) => {
        const from = positions.get(node.id);
        const to = node.parent ? positions.get(node.parent) : undefined;
        if (!from || !to) return null;
        // Calls flow inward, towards the thing that broke - except the root's own dependencies, which it calls outward.
        const path = node.downstream ? `M ${to.x} ${to.y} L ${from.x} ${from.y}` : `M ${from.x} ${from.y} L ${to.x} ${to.y}`;
        // Red when both ends were confirmed affected.
        const hot = node.affected && (byId.get(node.parent ?? "")?.affected ?? false);
        return <g key={`edge-${node.id}`} className={`blast-edge${hot ? " is-hot" : ""}${node.relation === "runs on" ? " is-placement" : ""}${node.relation === "event" ? " is-event" : ""}`} style={{ animationDelay: `${node.ring * RING_DELAY_MS}ms` }}>
          <path d={path} />
          <title>{edgeTitle(node, byId.get(node.parent ?? "")?.name ?? "")}</title>
          {node.relation !== "runs on" && node.relation !== "event" && [0, 1].map((index) => <circle key={index} className="blast-particle" r={hot ? 2.6 : 2}>
            <animateMotion dur={`${PARTICLE_SECONDS}s`} begin={`${(node.ring * RING_DELAY_MS) / 1000 + index * (PARTICLE_SECONDS / 2)}s`} repeatCount="indefinite" path={path} />
          </circle>)}
        </g>;
      })}
      {graph.hidden.map((count, ring) => count > 0 && <text key={`hidden-${ring}`} className="blast-hidden" x={CENTRE.x} y={CENTRE.y + ringRadius(ring) + 30}>+{count} more in this ring</text>)}
      {graph.nodes.map((node) => {
        const position = positions.get(node.id);
        if (!position) return null;
        const isRoot = node.kind === "root";
        const radius = isRoot ? ROOT_RADIUS : NODE_RADIUS;
        // A new tab, so the radius stays where it was when the user comes back.
        const href = isRoot && !problem.originEntity ? problem.link : node.link;
        const open = () => { if (href) window.open(href, "_blank", "noopener,noreferrer"); };
        return <g key={node.id} className={`blast-node${node.event ? " is-event" : node.affected ? " is-affected" : " is-exposed"}${isRoot ? " is-root" : ""}${href ? " is-linked" : ""}`} style={{ animationDelay: `${node.ring * RING_DELAY_MS}ms` }} transform={`translate(${position.x} ${position.y})`}
          {...(href ? { role: "link", tabIndex: 0, onClick: open, onKeyDown: (event: React.KeyboardEvent) => { if (event.key === "Enter") open(); } } : {})}>
          {isRoot && node.affected && <circle className="blast-pulse" r={radius} />}
          {node.shared && <circle className="blast-shared" r={radius + 5} />}
          <circle r={radius} fill={isRoot && !problem.originEntity ? VIRTUAL.fill : "var(--dashboard-surface)"} stroke={node.affected ? STATUS.problem : node.event ? VIRTUAL.stroke : kindColour(node)} strokeWidth={node.affected ? 2.6 : 1.6} strokeDasharray={isRoot && !problem.originEntity ? "4 3" : undefined} />
          {node.event && <circle r={4.5} fill={VIRTUAL.text} />}
          {node.affected && <path d={isRoot ? "M-6,-6 L6,6 M6,-6 L-6,6" : "M-4,-4 L4,4 M4,-4 L-4,4"} stroke={STATUS.problem} strokeWidth="2" strokeLinecap="round" />}
          <text className="blast-label" y={radius + 13}>{truncate(node.name, isRoot ? 28 : 18)}</text>
          <title>{`${node.name} - ${nodeTitle(node, problem, graph)}${href ? " · click to open in Dynatrace" : ""}`}</title>
        </g>;
      })}
    </svg>
  );
};
