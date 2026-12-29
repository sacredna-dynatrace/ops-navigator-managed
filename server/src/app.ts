/**
 * The BFF's HTTP surface (docs/design.md §4). `buildApp` takes its dependencies so tests can run it
 * with `app.inject()` and fakes, without a Managed cluster, an MCP process or an API key.
 */
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import Fastify, { type FastifyInstance } from "fastify";
import fastifyStatic from "@fastify/static";
import type { Health, HealthCheck, PublicConfig } from "@opsnav/shared/api-types";
import { ROOT_DIR, uiBaseOf, type AppConfig } from "./config.js";
import { AuthError, type Authenticate } from "./auth.js";
import { DtError, type DtClient } from "./dt/client.js";
import { linksTo } from "./dt/links.js";
import { readZones } from "./dt/zones.js";
import { BlastRadius } from "./domain/blastRadius.js";
import { LifecycleDates } from "./domain/lifecycleDates.js";
import { readNodeEvidence } from "./domain/nodeEvidence.js";
import { readSignalEvidence } from "./domain/securityEvidence.js";
import { AiSwitch } from "./ai/switch.js";
import { aiRoutes } from "./routes/ai.js";
import { blastRoutes } from "./routes/blast.js";
import { settingsRoutes } from "./routes/settings.js";
import { securityRoutes } from "./routes/security.js";
import { topologyRoutes } from "./routes/topology.js";
import type { Store } from "./store/db.js";
import { Analyst, type AnalystDeps } from "./ai/analyst.js";
import type { McpStatus } from "./ai/mcp.js";
import { missingTools } from "./ai/tools/registry.js";

declare module "fastify" {
  interface FastifyRequest {
    user: string;
  }
}

export type AppDeps = {
  config: AppConfig;
  authenticate: Authenticate;
  /** Null when DT_API_TOKEN is not set. */
  dt: DtClient | null;
  mcpStatus: () => McpStatus;
  store: Store;
  /** Null when the AI is off or ANTHROPIC_API_KEY is not set. */
  ai: Pick<AnalystDeps, "client" | "mcp" | "alias"> | null;
  /** Reaches endoflife.date; replaced in tests. */
  fetch?: typeof fetch;
  webDist?: string;
  logger?: boolean | object;
};

const PUBLIC_PATHS = new Set(["/api/health/live"]);

export const buildApp = async (deps: AppDeps): Promise<FastifyInstance> => {
  const { config, dt } = deps;
  const app = Fastify({
    logger: deps.logger ?? {
      level: "info",
      redact: ["req.headers.authorization", 'req.headers["x-goog-iap-jwt-assertion"]', "req.headers.cookie"],
    },
    trustProxy: config.auth.mode === "iap",
  });

  app.decorateRequest("user", "");
  app.addHook("onRequest", async (request, reply) => {
    if (!request.url.startsWith("/api/") || PUBLIC_PATHS.has(request.url.split("?")[0] ?? "")) return;
    try {
      request.user = await deps.authenticate(request.headers);
    } catch (error) {
      if (error instanceof AuthError) return reply.code(401).send({ error: "unauthorized" });
      throw error;
    }
  });

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof DtError) {
      request.log.warn({ status: error.status, path: error.path }, error.message);
      // The browser did nothing wrong: an upstream failure (including a token missing a scope) is a 502.
      return reply.code(502).send({ error: "managed_api", status: error.status, message: error.message });
    }
    request.log.error(error);
    return reply.code(500).send({ error: "internal", message: "Internal error" });
  });

  const links = linksTo(uiBaseOf(config));
  const blast = dt ? new BlastRadius(dt, links, config.managed.caps.problems) : null;
  const dates = new LifecycleDates({ store: deps.store, enabled: config.security.fetchLifecycle, fetch: deps.fetch, log: (message) => app.log.info(message) });
  const aiSwitch = new AiSwitch(deps.store, config.ai.enabled);
  const analyst = deps.ai && blast && dt
    ? new Analyst({
      ...deps.ai, store: deps.store, source: { detail: (id) => blast.detail(id), graph: (id) => blast.graph(id), evidence: (id, window) => readNodeEvidence({ dt, links }, id, window), signal: (key, window) => readSignalEvidence({ dt, links }, dates, key, window) },
      allowed: () => aiSwitch.state().on, ai: config.ai, log: (event, message) => app.log.info(event, message),
    })
    : null;
  app.addHook("preClose", async () => analyst?.stop());
  /** Why an analysis cannot start now, whoever asks; null when it can. */
  const aiOffReason = (): string | null => {
    if (aiSwitch.offReason()) return aiSwitch.offReason();
    if (!deps.ai) return "서버에 ANTHROPIC_API_KEY가 설정되지 않았습니다.";
    if (!blast) return "서버에 DT_API_TOKEN이 설정되지 않았습니다.";
    const mcp = deps.mcpStatus();
    return mcp.state === "ready" ? null : `Dynatrace MCP 서버가 준비되지 않았습니다 (${mcp.detail}).`;
  };

  app.get("/api/health/live", async () => ({ ok: true }));

  app.get("/api/health", async (): Promise<Health> => {
    const mcp = deps.mcpStatus();
    const missing = mcp.state === "ready" ? missingTools(mcp.tools) : [];
    return {
      version: config.version,
      managed: await managedCheck(dt),
      mcp: {
        state: mcp.state === "ready" ? (missing.length > 0 ? "warn" : "ok") : mcp.state === "off" ? "off" : "error",
        detail: missing.length > 0 ? `${mcp.detail}; missing ${missing.join(", ")}` : mcp.detail,
        tools: mcp.tools,
        missing,
      },
      anthropic: !aiSwitch.state().on
        ? { state: "off", detail: config.ai.enabled ? "turned off on the Status page" : "ai.enabled is false" }
        : !deps.ai
          ? { state: "off", detail: "ANTHROPIC_API_KEY is not set" }
          : analyst?.lastError
            ? { state: "warn", detail: `last call failed: ${analyst.lastError}` }
            : { state: "ok", detail: `key set; model ${config.ai.model}` },
      aiUsage: usageCheck(analyst?.usage("").month),
    };
  });

  app.get("/api/config", async (request): Promise<PublicConfig> => ({
    version: config.version,
    environmentName: config.managed.name,
    uiBase: uiBaseOf(config),
    aiEnabled: aiOffReason() === null,
    aiHidden: !aiSwitch.state().on,
    aiSwitch: aiSwitch.state(),
    aiOffReason: aiOffReason(),
    user: request.user,
  }));

  app.get("/api/zones", async (_request, reply) => {
    if (!dt) return reply.code(503).send({ error: "managed_api", message: "DT_API_TOKEN is not set" });
    return readZones(dt);
  });

  blastRoutes(app, blast);
  topologyRoutes(app, dt && { dt, links, problemCap: config.managed.caps.problems });
  securityRoutes(app, dt && { dt, links }, deps.store, dates);
  aiRoutes(app, analyst, () => aiSwitch.offReason() ?? (analyst ? null : aiOffReason() ?? "AI is off"));
  settingsRoutes(app, aiSwitch, () => analyst?.stop());

  const webDist = deps.webDist ?? resolve(ROOT_DIR, "web", "dist");
  if (existsSync(resolve(webDist, "index.html"))) {
    await app.register(fastifyStatic, { root: webDist, wildcard: false });
    // Client-side routes (/blast-radius, …) get the app shell; unknown /api paths stay 404.
    app.setNotFoundHandler((request, reply) => {
      if (request.method === "GET" && !request.url.startsWith("/api/")) return reply.sendFile("index.html");
      return reply.code(404).send({ error: "not_found" });
    });
  }

  return app;
};

const usageCheck = (month: { costUsd: number; maxUsd: number } | undefined): HealthCheck => {
  if (!month) return { state: "off", detail: "AI is off" };
  return { state: month.costUsd >= month.maxUsd ? "error" : month.costUsd >= 0.8 * month.maxUsd ? "warn" : "ok", detail: `US$${month.costUsd.toFixed(2)} of US$${month.maxUsd} this month` };
};

const managedCheck = async (dt: DtClient | null): Promise<HealthCheck> => {
  if (!dt) return { state: "off", detail: "DT_API_TOKEN is not set" };
  const started = Date.now();
  try {
    await dt.get("/api/v2/problems", { pageSize: 1 });
    return { state: "ok", detail: "problems API reachable", ms: Date.now() - started };
  } catch (error) {
    return { state: "error", detail: error instanceof Error ? error.message : String(error), ms: Date.now() - started };
  }
};
