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
  /** What the AI cost this month, against its limit. */
  aiUsage: HealthCheck;
};

/** What the browser may know about the configuration: never a token, a key or an internal path. */
export type PublicConfig = {
  version: string;
  environmentName: string;
  uiBase: string;
  aiEnabled: boolean;
  /** Why the AI is off, for the button's hint; null when it is on. */
  aiOffReason: string | null;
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

/** The languages an analysis can be asked for in. */
export type AnswerLanguage = "ko" | "en";

export type AiTokens = { input: number; cacheRead: number; cacheWrite: number; output: number };

/** What the browser receives while Claude works, as server-sent events named by `type`. */
export type AiEvent =
  | { type: "conversation"; id: string }
  | { type: "tool"; phase: "start"; id: string; name: string; summary: string }
  | { type: "tool"; phase: "end"; id: string; name: string; ok: boolean; bytes: number; truncated: boolean }
  /** What Claude said it is doing between two rounds of tool calls. */
  | { type: "note"; text: string }
  | { type: "text"; delta: string }
  /** `limited`: a limit of the run was reached, so Claude concluded from what it had. */
  | { type: "done"; stopReason: string; usage: AiTokens; costUsd: number | null; toolCalls: number; limited: boolean }
  | { type: "error"; code: string; message: string };

export type AiStep =
  | { kind: "note"; text: string }
  /** `ok` is null while the call runs. */
  | { kind: "tool"; id: string; name: string; summary: string; ok: boolean | null };

/** One question and what came of it. The analysis itself has no question of the user's: null. */
export type AiExchange = { question: string | null; steps: AiStep[]; answer: string };

export type AiConversation = {
  id: string;
  /** The problem it is about. */
  subject: string;
  createdAt: string;
  updatedAt: string;
  running: boolean;
  exchanges: AiExchange[];
  costUsd: number;
};

/** Runs are analyses and follow-up questions alike. Days and months are UTC. */
export type AiUsageSummary = { today: { runs: number; maxRuns: number; costUsd: number }; month: { costUsd: number; maxUsd: number } };
