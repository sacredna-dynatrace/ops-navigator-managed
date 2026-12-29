/** `/api/settings/*`: what the Status page can change, for everyone who uses the app. */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AiSwitch } from "../ai/switch.js";

export const settingsRoutes = (app: FastifyInstance, ai: AiSwitch, stopRuns: () => void) => {
  app.post("/api/settings/ai", async (request, reply) => {
    const input = z.object({ enabled: z.boolean() }).safeParse(request.body);
    if (!input.success) return reply.code(400).send({ error: "bad_request", message: z.prettifyError(input.error) });
    if (ai.state().locked) return reply.code(409).send({ error: "locked", message: ai.offReason() });
    ai.set(input.data.enabled, request.user);
    if (!input.data.enabled) stopRuns();
    request.log.info({ user: request.user, enabled: input.data.enabled }, "AI switched");
    return ai.state();
  });
};
