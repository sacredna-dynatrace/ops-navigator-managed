/** `/api/security/*` (docs/design.md §16): the signals, software near its end of support, and who handled which. */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { TRIAGE_STATUSES, type TriageHistoryResponse, type TriageResponse } from "@opsnav/shared/security";
import type { DtClient } from "../dt/client.js";
import type { Links } from "../dt/links.js";
import { readLifecycle } from "../domain/lifecycle.js";
import type { LifecycleDates } from "../domain/lifecycleDates.js";
import { readSecurity } from "../domain/security.js";
import type { Store } from "../store/db.js";
import { TimeWindow } from "./window.js";

const Key = z.string().min(1).max(1000);
const Change = z.object({ key: Key, status: z.enum(TRIAGE_STATUSES as [string, ...string[]]).transform((value) => value as (typeof TRIAGE_STATUSES)[number]), note: z.string().trim().max(1000).default("") });
const TRIAGE_CAP = 5000;
const HISTORY_CAP = 50;

export const securityRoutes = (app: FastifyInstance, source: { dt: DtClient; links: Links } | null, store: Store, dates: LifecycleDates) => {
  app.get("/api/security/signals", async (request, reply) => {
    if (!source) return reply.code(503).send({ error: "managed_api", message: "DT_API_TOKEN is not set" });
    const input = TimeWindow.safeParse(request.query);
    if (!input.success) return reply.code(400).send({ error: "bad_request", message: z.prettifyError(input.error) });
    return readSecurity(source, input.data);
  });

  app.get("/api/security/lifecycle", async (_request, reply) => {
    if (!source) return reply.code(503).send({ error: "managed_api", message: "DT_API_TOKEN is not set" });
    return readLifecycle(source, dates, Date.now());
  });

  app.post("/api/security/lifecycle/refresh", async (_request, reply) => {
    if (!dates.info().canRefresh) return reply.code(409).send({ error: "disabled", message: "설정에서 지원 종료일 받기를 껐습니다 (security.fetchLifecycle: false)." });
    await dates.refresh();
    return dates.info();
  });

  app.get("/api/security/triage", async (): Promise<TriageResponse> => {
    const items = store.triage(TRIAGE_CAP + 1);
    return {
      triage: Object.fromEntries(items.slice(0, TRIAGE_CAP).map(({ key, ...triage }) => [key, triage])),
      truncated: items.length > TRIAGE_CAP ? [{ kind: "triage", count: TRIAGE_CAP, cap: TRIAGE_CAP }] : [],
    };
  });

  app.get("/api/security/triage/history", async (request, reply) => {
    const input = z.object({ key: Key }).safeParse(request.query);
    if (!input.success) return reply.code(400).send({ error: "bad_request", message: z.prettifyError(input.error) });
    const changes = store.triageHistory(input.data.key, HISTORY_CAP + 1);
    return { changes: changes.slice(0, HISTORY_CAP), truncated: changes.length > HISTORY_CAP ? [{ kind: "history", count: HISTORY_CAP, cap: HISTORY_CAP }] : [] } satisfies TriageHistoryResponse;
  });

  app.post("/api/security/triage", async (request, reply) => {
    const input = Change.safeParse(request.body);
    if (!input.success) return reply.code(400).send({ error: "bad_request", message: z.prettifyError(input.error) });
    const { key, status, note } = input.data;
    return store.saveTriage(key, { status, note, by: request.user, at: new Date().toISOString() });
  });
};
