/** `/api/topology/*` (docs/design.md §15). */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { readServiceFlow, type FlowSource } from "../domain/serviceFlow.js";
import { readTrafficMap } from "../domain/trafficMap.js";
import { readInfraMap } from "../domain/infraMap.js";

/** Fixed times only: every part of one answer has to cover the same window. */
const Time = z.iso.datetime({ offset: true });
const Window = z.object({ from: Time, to: Time }).refine(({ from, to }) => Date.parse(from) < Date.parse(to), "from must be before to");

export const topologyRoutes = (app: FastifyInstance, source: FlowSource | null) => {
  const windowed = (path: string, read: (source: FlowSource, window: { from: string; to: string }) => Promise<unknown>) =>
    app.get(path, async (request, reply) => {
      if (!source) return reply.code(503).send({ error: "managed_api", message: "DT_API_TOKEN is not set" });
      const input = Window.safeParse(request.query);
      if (!input.success) return reply.code(400).send({ error: "bad_request", message: z.prettifyError(input.error) });
      return read(source, input.data);
    });
  windowed("/api/topology/flow", readServiceFlow);
  windowed("/api/topology/traffic", readTrafficMap);
  windowed("/api/topology/infra", readInfraMap);
};
