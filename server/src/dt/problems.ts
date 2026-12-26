/** Davis problems from the Managed problems API v2 (token scope `problems.read`). */
import type { Evidence, ProblemDetail, ProblemsResponse } from "@opsnav/shared/api-types";
import { originOf, type EntityRef, type Problem } from "@opsnav/shared/problem";
import type { DtClient } from "./client.js";
import type { Links } from "./links.js";

type ApiEntity = { entityId?: { id?: string }; name?: string } | null | undefined;
type ApiProblem = {
  problemId: string; displayId: string; title: string; impactLevel: string; severityLevel: string; status: string;
  affectedEntities?: ApiEntity[]; rootCauseEntity?: ApiEntity; startTime: number; endTime: number;
  evidenceDetails?: { details?: ApiEvidence[] };
  impactAnalysis?: { impacts?: { estimatedAffectedUsers?: number }[] };
  recentComments?: { comments?: { createdAtTimestamp?: number; authorName?: string; content?: string }[] };
};
type ApiEvidence = {
  displayName?: string; entity?: ApiEntity; startTime?: number; rootCauseRelevant?: boolean;
  data?: { properties?: { key: string; value: string }[] };
};

/** The largest page the API takes. With `fields` it takes 10, so the list reads no evidence or user estimate. */
const PAGE_SIZE = 500;

/** A string inside a selector: `~` escapes. */
export const quoted = (value: string) => `"${value.replace(/[~"]/g, "~$&")}"`;

export type ProblemFilter = { from: string; to: string; zone?: string | undefined; tags: string[]; /** Open problems only. */ open?: boolean; /** Only problems this entity is part of. */ entity?: string };

export const readProblems = async (dt: DtClient, links: Links, filter: ProblemFilter, cap: number): Promise<ProblemsResponse> => {
  const selector = [
    ...(filter.open ? ['status("open")'] : []),
    ...(filter.zone ? [`managementZones(${quoted(filter.zone)})`] : []),
    // Several tags match any of them, as in the tag control.
    ...(filter.tags.length > 0 ? [`entityTags(${filter.tags.map(quoted).join(",")})`] : []),
  ].join(",");
  const page = await dt.pages<ApiProblem>("/api/v2/problems", {
    from: filter.from, to: filter.to, pageSize: Math.min(PAGE_SIZE, cap), problemSelector: selector || undefined, entitySelector: filter.entity && `entityId("${filter.entity}")`,
    // Open problems first, so the cap cuts old closed ones.
    sort: "+status,-startTime",
  }, "problems", cap);
  return {
    problems: page.items.map((item) => toProblem(item, links)),
    truncated: page.truncated ? [{ kind: "problems", count: page.items.length, cap }] : [],
  };
};

export const readProblem = async (dt: DtClient, links: Links, problemId: string): Promise<ProblemDetail> => {
  const item = await dt.get<ApiProblem>(`/api/v2/problems/${encodeURIComponent(problemId)}`);
  const estimates = (item.impactAnalysis?.impacts ?? []).flatMap((impact) => (typeof impact.estimatedAffectedUsers === "number" ? [impact.estimatedAffectedUsers] : []));
  return {
    problem: toProblem(item, links),
    // One estimate per impacted entity, over the same users: the largest, not the sum.
    users: estimates.length > 0 ? Math.max(...estimates) : null,
    evidence: (item.evidenceDetails?.details ?? []).map((detail) => toEvidence(detail, links)),
    comments: (item.recentComments?.comments ?? []).map((comment) => ({
      author: comment.authorName ?? "", at: iso(comment.createdAtTimestamp) ?? "", text: comment.content ?? "",
    })),
  };
};

/** The API writes -1 for "not ended". */
const iso = (time: number | undefined): string | null => (time !== undefined && time > 0 ? new Date(time).toISOString() : null);

const toEntity = (entity: ApiEntity, links: Links): EntityRef | null => {
  const id = entity?.entityId?.id;
  return id ? { id, name: entity?.name || id, link: links.entity(id) } : null;
};

const toProblem = (item: ApiProblem, links: Links): Problem => {
  const rootCause = toEntity(item.rootCauseEntity, links);
  const affected = (item.affectedEntities ?? []).flatMap((entity) => toEntity(entity, links) ?? []);
  const active = item.status === "OPEN";
  return {
    problemId: item.problemId, displayId: item.displayId, title: item.title,
    category: item.severityLevel, impactLevel: item.impactLevel, active,
    start: iso(item.startTime) ?? "", end: active ? null : iso(item.endTime),
    rootCause, affected, ...originOf(rootCause, affected), link: links.problem(item.problemId),
  };
};

const toEvidence = (detail: ApiEvidence, links: Links): Evidence => ({
  title: detail.displayName ?? "",
  entity: toEntity(detail.entity, links),
  description: detail.data?.properties?.find((property) => property.key === "dt.event.description")?.value ?? "",
  start: iso(detail.startTime),
  rootCauseRelevant: detail.rootCauseRelevant ?? false,
});
