/** `/api/blast/*` and `/api/tags` (docs/design.md §4.2). */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import type { BlastRadius } from "../domain/blastRadius.js";
import { DtError } from "../dt/client.js";

const Time = z.union([
  z.iso.datetime({ offset: true }),
  z.string().regex(/^now(-\d+[smhdwMy])?(\/[mhdwMy])?$/),
]);
const ListQuery = z.object({
  from: Time.default("now-24h"),
  to: Time.default("now"),
  zone: z.string().min(1).max(500).optional(),
  tag: z.union([z.string(), z.array(z.string())]).default([]).transform((value) => (Array.isArray(value) ? value : [value])).pipe(z.array(z.string().min(1).max(500)).max(50)),
});
/** `7213776638550546727_1797473640000V2`; the first part can be negative. */
export const ProblemId = z.string().regex(/^-?\d+_\d+V2$/);
const Params = z.object({ problemId: ProblemId });

export const blastRoutes = (app: FastifyInstance, blast: BlastRadius | null) => {
  /** 503 without a token, 400 for bad input, 404 for a problem the cluster does not have. */
  const route = <T>(path: string, schema: z.ZodType<T>, read: (source: BlastRadius, input: T) => Promise<unknown>) =>
    app.get(path, async (request: FastifyRequest, reply: FastifyReply) => {
      if (!blast) return reply.code(503).send({ error: "managed_api", message: "DT_API_TOKEN is not set" });
      const input = schema.safeParse({ ...(request.query as object), ...(request.params as object) });
      if (!input.success) return reply.code(400).send({ error: "bad_request", message: z.prettifyError(input.error) });
      try {
        return await read(blast, input.data);
      } catch (error) {
        if (error instanceof DtError && error.status === 404) return reply.code(404).send({ error: "not_found", message: error.message });
        throw error;
      }
    });

  route("/api/blast/problems", ListQuery, (source, { from, to, zone, tag }) => source.problems({ from, to, zone, tags: tag }));
  route("/api/blast/problems/:problemId", Params, (source, { problemId }) => source.detail(problemId));
  route("/api/blast/problems/:problemId/graph", Params, (source, { problemId }) => source.graph(problemId));
  route("/api/tags", z.object({}), (source) => source.tags());
};
