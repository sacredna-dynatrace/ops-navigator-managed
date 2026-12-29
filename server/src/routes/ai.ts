/** `/api/ai/*` (docs/design.md §4.3). Runs answer with server-sent events; everything else with JSON. */
import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import type { AiEvent } from "@opsnav/shared/api-types";
import type { Analyst, Prepared } from "../ai/analyst.js";
import { AiError } from "../ai/guard.js";
import { DtError } from "../dt/client.js";
import { ANALYZABLE } from "../domain/nodeEvidence.js";
import { entityType } from "@opsnav/shared/problem";
import { ProblemId } from "./blast.js";

const timeZone = z.string().max(60).refine((zone) => {
  try { new Intl.DateTimeFormat("en", { timeZone: zone }); return true; } catch { return false; }
}, "unknown time zone");
const Analyze = z.object({ problemId: ProblemId, language: z.enum(["ko", "en"]).default("ko"), timeZone: timeZone.default("UTC") });
const NodeId = z.string().regex(/^[A-Z_]+-[0-9A-F]{16}$/).refine((id) => ANALYZABLE.has(entityType(id)), "cannot be analyzed");
const Node = z.object({ entityId: NodeId });
const AnalyzeNode = z.object({
  entityId: NodeId, language: z.enum(["ko", "en"]).default("ko"), timeZone: timeZone.default("UTC"),
  from: z.iso.datetime({ offset: true }), to: z.iso.datetime({ offset: true }),
  // One line: it is quoted in the prompt.
  flag: z.string().trim().min(1).max(120).regex(/^[^\r\n"]+$/).nullable().default(null),
}).refine(({ from, to }) => Date.parse(from) < Date.parse(to), "from must be before to");
const Problem = z.object({ problemId: ProblemId });
const Signal = z.object({ key: z.string().min(1).max(1000) });
const AnalyzeSignal = Signal.extend({
  language: z.enum(["ko", "en"]).default("ko"), timeZone: timeZone.default("UTC"),
  from: z.iso.datetime({ offset: true }), to: z.iso.datetime({ offset: true }),
}).refine(({ from, to }) => Date.parse(from) < Date.parse(to), "from must be before to");
const Conversation = z.object({ id: z.string().regex(/^c_[0-9a-f-]{36}$/) });
const Question = Conversation.extend({ text: z.string().trim().min(1).max(4_000) });

/** Keeps proxies from closing a stream while Claude thinks. */
const HEARTBEAT_MS = 15_000;

export const aiRoutes = (app: FastifyInstance, analyst: Analyst | null, /** Null when it is on. */ offReason: () => string | null) => {
  const route = <T>(method: "GET" | "POST", url: string, schema: z.ZodType<T>, handle: (source: Analyst, input: T, user: string, reply: FastifyReply) => unknown) =>
    app.route({
      method, url,
      handler: async (request, reply) => {
        const off = offReason();
        if (!analyst || off) return reply.code(503).send({ error: "ai_off", message: off ?? "AI is off" });
        const body = request.body && typeof request.body === "object" ? request.body : {};
        const input = schema.safeParse({ ...(request.query as object), ...body, ...(request.params as object) });
        if (!input.success) return reply.code(400).send({ error: "bad_request", message: z.prettifyError(input.error) });
        try {
          return await handle(analyst, input.data, request.user, reply);
        } catch (error) {
          if (error instanceof AiError) return reply.code(error.status).send({ error: error.code, message: error.message, conversationId: error.conversationId });
          if (error instanceof DtError && error.status === 404) return reply.code(404).send({ error: "not_found", message: error.message });
          throw error;
        }
      },
    });

  route("GET", "/api/ai/usage", z.object({}), (source, _input, user) => source.usage(user));
  route("GET", "/api/ai/problem/:problemId", Problem, (source, { problemId }) => ({ conversation: source.latest("problem", problemId) }));
  route("GET", "/api/ai/node/:entityId", Node, (source, { entityId }) => ({ conversation: source.latest("node", entityId) }));
  route("POST", "/api/ai/node/:entityId", AnalyzeNode, async (source, { entityId, ...request }, user, reply) => stream(reply, await source.analyzeNode(entityId, request, user)));
  route("POST", "/api/ai/problem/:problemId", Analyze, async (source, { problemId, ...options }, user, reply) => stream(reply, await source.analyze(problemId, options, user)));
  // The key has characters and a length that a path does not take.
  route("GET", "/api/ai/security", Signal, (source, { key }) => ({ conversation: source.latest("security", key) }));
  route("POST", "/api/ai/security", AnalyzeSignal, async (source, { key, ...request }, user, reply) => stream(reply, await source.analyzeSignal(key, request, user)));
  route("GET", "/api/ai/conversations/:id", Conversation, (source, { id }) => source.conversation(id));
  route("POST", "/api/ai/conversations/:id/messages", Question, (source, { id, text }, user, reply) => stream(reply, source.followUp(id, text, user)));
  route("POST", "/api/ai/conversations/:id/cancel", Conversation, (source, { id }) => ({ cancelled: source.cancel(id) }));
};

/** The run goes on when the browser leaves; its events then go nowhere. */
const stream = async (reply: FastifyReply, prepared: Prepared) => {
  reply.hijack();
  const { raw } = reply;
  raw.on("error", () => {});
  raw.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no" });
  const write = (text: string) => { if (!raw.destroyed && !raw.writableEnded) raw.write(text); };
  const heartbeat = setInterval(() => write(": keep-alive\n\n"), HEARTBEAT_MS);
  try {
    await prepared.run((event: AiEvent) => write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`));
  } finally {
    clearInterval(heartbeat);
    raw.end();
  }
};
