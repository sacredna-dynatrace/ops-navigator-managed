/** Calls to the BFF. The browser never talks to Dynatrace or Anthropic directly. */
import type { BlastGraph, Health, ProblemDetail, ProblemsResponse, PublicConfig, TagsResponse, ZonesResponse } from "@opsnav/shared/api-types";

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = "ApiError";
  }
}

const getJson = async <T,>(path: string): Promise<T> => {
  const response = await fetch(path, { headers: { Accept: "application/json" } });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new ApiError((body as { message?: string }).message ?? response.statusText, response.status);
  return body as T;
};

export const api = {
  health: () => getJson<Health>("/api/health"),
  config: () => getJson<PublicConfig>("/api/config"),
  zones: () => getJson<ZonesResponse>("/api/zones"),
  tags: () => getJson<TagsResponse>("/api/tags"),
  problems: ({ from, to, zone, tags }: { from: string; to: string; zone: string | null; tags: string[] }) => {
    const query = new URLSearchParams({ from, to });
    if (zone) query.set("zone", zone);
    for (const tag of tags) query.append("tag", tag);
    return getJson<ProblemsResponse>(`/api/blast/problems?${query}`);
  },
  problem: (problemId: string) => getJson<ProblemDetail>(`/api/blast/problems/${encodeURIComponent(problemId)}`),
  blastGraph: (problemId: string) => getJson<BlastGraph>(`/api/blast/problems/${encodeURIComponent(problemId)}/graph`),
};
