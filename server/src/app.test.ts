import { describe, expect, it } from "vitest";
import { buildApp, type AppDeps } from "./app.js";
import { Store } from "./store/db.js";
import type { AppConfig } from "./config.js";
import { AuthError } from "./auth.js";
import { DtClient } from "./dt/client.js";
import { ALLOWED_TOOLS } from "./ai/tools/registry.js";

const config = {
  version: "0.0.0-test",
  server: { bindHost: "127.0.0.1", port: 0 },
  auth: { mode: "none" },
  managed: {
    name: "Test", apiBase: "https://managed.example.com/e/env", concurrency: 2, timeoutMs: 1000,
    caps: { problems: 10 },
  },
  security: { fetchLifecycle: false },
  ai: {
    enabled: true, model: "claude-opus-5-5", effort: { analysis: "high", followUp: "medium" },
    limits: { toolCallsPerRun: 1, turnsPerRun: 1, inputTokensPerRun: 1, runsPerUserPerDay: 1, monthlyUsd: 1 },
    mcp: { configFile: "x", rateLimit: { maxCalls: 1, windowMs: 1 } },
  },
  mcpConfigPath: "x",
  secrets: { anthropicApiKey: null, dtApiToken: "t", dtMcpToken: null },
} as AppConfig;

const fakeDt = (body: unknown, status = 200) =>
  new DtClient({
    apiBase: config.managed.apiBase, token: "t", retries: 0,
    fetch: (async () => new Response(JSON.stringify(body), { status })) as typeof fetch,
  });

const app = (overrides: Partial<AppDeps> = {}) =>
  buildApp({
    config,
    dt: fakeDt({ problems: [] }),
    authenticate: async () => "tester",
    mcpStatus: () => ({ state: "off", detail: "DT_MCP_TOKEN is not set", tools: [], stderr: [] }),
    ai: null,
    store: new Store(":memory:"),
    webDist: "does-not-exist",
    logger: false,
    ...overrides,
  });

describe("BFF routes", () => {
  it("answers the load balancer's liveness check without authentication", async () => {
    const server = await app({ authenticate: async () => { throw new AuthError("no"); } });
    expect((await server.inject("/api/health/live")).statusCode).toBe(200);
    expect((await server.inject("/api/health")).statusCode).toBe(401);
  });

  it("reports each dependency in /api/health", async () => {
    const tools = [...new Set(Object.values(ALLOWED_TOOLS).flat())];
    const server = await app({ mcpStatus: () => ({ state: "ready", detail: "18 tools", tools, stderr: [] }) });
    const health = (await server.inject("/api/health")).json();
    expect(health.managed.state).toBe("ok");
    expect(health.mcp.state).toBe("ok");
    expect(health.anthropic.state).toBe("off");
  });

  it("warns when the MCP server lacks an allowed tool", async () => {
    const server = await app({ mcpStatus: () => ({ state: "ready", detail: "1 tool", tools: ["dynatrace_managed_query_logs"], stderr: [] }) });
    const health = (await server.inject("/api/health")).json();
    expect(health.mcp.state).toBe("warn");
    expect(health.mcp.missing.length).toBeGreaterThan(0);
  });

  it("keeps secrets out of /api/config", async () => {
    const server = await app();
    const response = await server.inject("/api/config");
    expect(response.json()).toMatchObject({ environmentName: "Test", user: "tester", aiEnabled: false });
    expect(response.body).not.toContain("secrets");
  });

  it("tells the screens to hide the AI only when the configuration turned it off", async () => {
    // No key: something to fix, so the button stays and says why.
    expect((await (await app()).inject("/api/config")).json()).toMatchObject({ aiEnabled: false, aiHidden: false });
    const off = await app({ config: { ...config, ai: { ...config.ai, enabled: false } } });
    expect((await off.inject("/api/config")).json()).toMatchObject({ aiEnabled: false, aiHidden: true, aiSwitch: { on: false, locked: true } });
  });

  it("switches the AI off and on for everyone, and keeps it over a restart", async () => {
    const store = new Store(":memory:");
    const ai = { client: {}, alias: "x", mcp: { status: () => ({ state: "ready", detail: "", tools: [], stderr: [] }) } } as unknown as AppDeps["ai"];
    const deps = { store, ai, mcpStatus: () => ({ state: "ready" as const, detail: "", tools: [], stderr: [] }) };
    const server = await app(deps);
    const set = (enabled: unknown) => server.inject({ method: "POST", url: "/api/settings/ai", payload: { enabled } });
    const shown = async (from = server) => (await from.inject("/api/config")).json();
    expect(await shown()).toMatchObject({ aiEnabled: true, aiHidden: false, aiSwitch: { on: true, locked: false, by: null } });

    expect((await set("no")).statusCode).toBe(400);
    expect((await set(false)).statusCode).toBe(200);
    expect(await shown()).toMatchObject({ aiEnabled: false, aiHidden: true, aiSwitch: { on: false, locked: false, by: "tester" } });
    // Not only hidden: a page opened before is refused too.
    expect((await server.inject("/api/ai/usage")).statusCode).toBe(503);
    expect(await shown(await app(deps))).toMatchObject({ aiHidden: true });

    await set(true);
    expect(await shown()).toMatchObject({ aiEnabled: true, aiHidden: false });
    expect((await server.inject("/api/ai/usage")).statusCode).toBe(200);
  });

  it("does not let the screen turn on what the configuration rules out", async () => {
    const off = await app({ config: { ...config, ai: { ...config.ai, enabled: false } } });
    expect((await off.inject({ method: "POST", url: "/api/settings/ai", payload: { enabled: true } })).statusCode).toBe(409);
    expect((await off.inject("/api/config")).json()).toMatchObject({ aiHidden: true });
  });

  it("lists management zones by name", async () => {
    const server = await app({
      dt: fakeDt({ items: [{ objectId: "b", value: { name: "Payments" } }, { objectId: "a", value: { name: "Booking" } }] }),
    });
    expect((await server.inject("/api/zones")).json()).toEqual({
      zones: [{ id: "a", name: "Booking" }, { id: "b", name: "Payments" }],
      truncated: [],
    });
  });

  it("turns a Managed API error into a 502 with the API's message", async () => {
    const server = await app({ dt: fakeDt({ error: { code: 403, message: "missing scope settings.read" } }, 403) });
    const response = await server.inject("/api/zones");
    expect(response.statusCode).toBe(502);
    expect(response.json().message).toContain("settings.read");
  });
});
