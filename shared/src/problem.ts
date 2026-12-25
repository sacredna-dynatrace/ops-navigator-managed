/**
 * A Davis problem as the screens and Claude read it, and how its origin is judged. Ported from the
 * SaaS app's problemAnalysis.ts without the DQL: the fields come from the Managed problems API v2.
 */

/**
 * - `root`: Davis named a root cause.
 * - `self`: no root cause and a single affected entity - the problem is that entity's own.
 * - `events`: no root cause and several affected entities. Davis grouped concurrent events without
 *   linking them causally, so they are drawn as events around the problem, not as an impact chain.
 */
export type ProblemOrigin = "root" | "self" | "events";

/** `link` opens the entity in the Dynatrace UI. */
export type EntityRef = { id: string; name: string; link: string | null };

export type Problem = {
  /** What the API and the Dynatrace UI open a problem by (`…V2`), unlike the `P-…` display id. */
  problemId: string;
  displayId: string;
  title: string;
  /** The API's severityLevel: AVAILABILITY, ERROR, PERFORMANCE, RESOURCE_CONTENTION, … */
  category: string;
  /** APPLICATION, SERVICES, INFRASTRUCTURE or ENVIRONMENT. */
  impactLevel: string;
  active: boolean;
  start: string;
  /** Null while the problem is open. */
  end: string | null;
  rootCause: EntityRef | null;
  affected: EntityRef[];
  origin: ProblemOrigin;
  /** The entity the rings grow from: the root cause, or the single affected entity of a self problem. */
  originEntity: EntityRef | null;
  link: string;
};

export const originOf = (rootCause: EntityRef | null, affected: EntityRef[]): { origin: ProblemOrigin; originEntity: EntityRef | null } => {
  if (rootCause) return { origin: "root", originEntity: rootCause };
  const [only] = affected;
  return only && affected.length === 1 ? { origin: "self", originEntity: only } : { origin: "events", originEntity: null };
};

/** `SERVICE-1A2B…` → `SERVICE`. */
export const entityType = (id: string): string => id.slice(0, Math.max(0, id.lastIndexOf("-"))) || id;

const FRONTEND_TYPES = new Set(["APPLICATION", "MOBILE_APPLICATION", "CUSTOM_APPLICATION"]);
export const isFrontend = (id: string): boolean => FRONTEND_TYPES.has(entityType(id));
