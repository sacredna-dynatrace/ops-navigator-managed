/**
 * The contract between the BFF (server/) and the screens (web/). Times are ISO-8601 UTC strings.
 */

import type { BlastLayout, BlastNode } from "./blastLayout.js";
import type { EntityRef, Problem } from "./problem.js";

export type CheckState = "ok" | "warn" | "error" | "off";

export type HealthCheck = { state: CheckState; detail: string; ms?: number };

export type Health = {
  version: string;
  managed: HealthCheck;
  mcp: HealthCheck & { tools?: string[]; missing?: string[] };
  anthropic: HealthCheck;
};

/** What the browser may know about the configuration: never a token, a key or an internal path. */
export type PublicConfig = {
  version: string;
  environmentName: string;
  uiBase: string;
  aiEnabled: boolean;
  user: string;
};

export type ManagementZone = { id: string; name: string };

/** A list read that stopped at its cap says so, and the screen shows it. */
export type Truncation = { kind: string; count: number; cap: number };

export type ZonesResponse = { zones: ManagementZone[]; truncated: Truncation[] };

export type TagsResponse = { tags: { tag: string; count: number }[]; truncated: Truncation[] };

export type ProblemsResponse = { problems: Problem[]; truncated: Truncation[] };

/** What Davis recorded as evidence: one event, metric change or similar on one entity. */
export type Evidence = { title: string; entity: EntityRef | null; description: string; start: string | null; rootCauseRelevant: boolean };

export type ProblemDetail = {
  problem: Problem;
  /** Davis's estimate; null when it made none - not the same as zero. Only the single-problem read has it. */
  users: number | null;
  evidence: Evidence[];
  comments: { author: string; at: string; text: string }[];
};

/** The rings, each node with its link into the Dynatrace UI. */
export type BlastGraph = Omit<BlastLayout, "nodes"> & { nodes: (BlastNode & { link: string | null })[]; truncated: Truncation[] };
