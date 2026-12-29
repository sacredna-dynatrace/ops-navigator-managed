/** Calls to the BFF. The browser never talks to Dynatrace or Anthropic directly. */
import type { AiConversation, AiEvent, AiUsageSummary, AnswerLanguage, BlastGraph, Health, InfraMapResponse, ProblemDetail, ProblemsResponse, PublicConfig, ServiceFlowResponse, TagsResponse, TrafficMapResponse, ZonesResponse } from "@opsnav/shared/api-types";
import type { LifecycleReferenceInfo, LifecycleResponse, SecurityResponse, TriageChange, TriageHistoryResponse, TriageResponse, TriageStatus } from "@opsnav/shared/security";

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly conversationId?: string) {
    super(message);
    this.name = "ApiError";
  }
}

const failure = async (response: Response) => {
  const body = await response.json().catch(() => ({})) as { message?: string; conversationId?: string };
  return new ApiError(body.message || response.statusText || `HTTP ${response.status}`, response.status, body.conversationId);
};

const getJson = async <T,>(path: string): Promise<T> => {
  const response = await fetch(path, { headers: { Accept: "application/json" } });
  if (!response.ok) throw await failure(response);
  return await response.json() as T;
};

const post = async (path: string, body: object, accept: string): Promise<Response> => {
  const response = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json", Accept: accept }, body: JSON.stringify(body) });
  if (!response.ok) throw await failure(response);
  return response;
};

/** Start a run and hand over its events. EventSource cannot POST, so the stream is read here. */
const run = async (path: string, body: object, onEvent: (event: AiEvent) => void): Promise<void> => {
  const response = await post(path, body, "text/event-stream");
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    buffer += decoder.decode(value, { stream: true });
    const messages = buffer.split("\n\n");
    buffer = messages.pop()!;
    for (const message of messages) {
      const data = message.split("\n").find((line) => line.startsWith("data: "));
      if (data) onEvent(JSON.parse(data.slice(6)) as AiEvent);
    }
  }
};

export const api = {
  health: () => getJson<Health>("/api/health"),
  config: () => getJson<PublicConfig>("/api/config"),
  /** For everyone who uses the app. */
  setAi: async (enabled: boolean) => { await post("/api/settings/ai", { enabled }, "application/json"); },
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
  serviceFlow: (window: { from: string; to: string }) => getJson<ServiceFlowResponse>(`/api/topology/flow?${new URLSearchParams(window)}`),
  infraMap: (window: { from: string; to: string }) => getJson<InfraMapResponse>(`/api/topology/infra?${new URLSearchParams(window)}`),
  trafficMap: (window: { from: string; to: string }) => getJson<TrafficMapResponse>(`/api/topology/traffic?${new URLSearchParams(window)}`),
  securitySignals: (window: { from: string; to: string }) => getJson<SecurityResponse>(`/api/security/signals?${new URLSearchParams(window)}`),
  securityLifecycle: () => getJson<LifecycleResponse>("/api/security/lifecycle"),
  refreshLifecycleDates: async () => await (await post("/api/security/lifecycle/refresh", {}, "application/json")).json() as LifecycleReferenceInfo,
  securityTriage: () => getJson<TriageResponse>("/api/security/triage"),
  securityTriageHistory: (key: string) => getJson<TriageHistoryResponse>(`/api/security/triage/history?${new URLSearchParams({ key })}`),
  saveSecurityTriage: async (change: { key: string; status: TriageStatus; note: string }) => await (await post("/api/security/triage", change, "application/json")).json() as TriageChange,
  aiUsage: () => getJson<AiUsageSummary>("/api/ai/usage"),
  latestAnalysis: (problemId: string) => getJson<{ conversation: AiConversation | null }>(`/api/ai/problem/${encodeURIComponent(problemId)}`),
  latestNodeAnalysis: (entityId: string) => getJson<{ conversation: AiConversation | null }>(`/api/ai/node/${encodeURIComponent(entityId)}`),
  latestSignalAnalysis: (key: string) => getJson<{ conversation: AiConversation | null }>(`/api/ai/security?${new URLSearchParams({ key })}`),
  conversation: (id: string) => getJson<AiConversation>(`/api/ai/conversations/${id}`),
  analyze: (problemId: string, options: { language: AnswerLanguage; timeZone: string }, onEvent: (event: AiEvent) => void) =>
    run(`/api/ai/problem/${encodeURIComponent(problemId)}`, options, onEvent),
  analyzeNode: (entityId: string, options: { language: AnswerLanguage; timeZone: string; from: string; to: string; flag: string | null }, onEvent: (event: AiEvent) => void) =>
    run(`/api/ai/node/${encodeURIComponent(entityId)}`, options, onEvent),
  analyzeSignal: (key: string, options: { language: AnswerLanguage; timeZone: string; from: string; to: string }, onEvent: (event: AiEvent) => void) =>
    run("/api/ai/security", { key, ...options }, onEvent),
  ask: (id: string, text: string, onEvent: (event: AiEvent) => void) => run(`/api/ai/conversations/${id}/messages`, { text }, onEvent),
  cancel: async (id: string) => { await post(`/api/ai/conversations/${id}/cancel`, {}, "application/json"); },
};
