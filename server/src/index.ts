/**
 * BFF entry point: load configuration, start the MCP server, serve the API and the screens.
 */
import { resolve } from "node:path";
import { loadConfig, ROOT_DIR } from "./config.js";
import { buildApp } from "./app.js";
import { iapAuth, noAuth } from "./auth.js";
import { DtClient } from "./dt/client.js";
import { environmentAlias, McpManager } from "./ai/mcp.js";
import { createClaude } from "./ai/claude.js";
import { Store } from "./store/db.js";

const config = loadConfig();

const dt = config.secrets.dtApiToken
  ? new DtClient({
      apiBase: config.managed.apiBase,
      token: config.secrets.dtApiToken,
      concurrency: config.managed.concurrency,
      timeoutMs: config.managed.timeoutMs,
    })
  : null;

const claude = createClaude(config);
const store = claude ? new Store(resolve(ROOT_DIR, "data", "ops-navigator.db")) : null;

const app = await buildApp({
  config,
  dt,
  authenticate: config.auth.mode === "iap" ? iapAuth(config.auth.iapAudience!) : noAuth,
  mcpStatus: () => mcp.status(),
  // The MCP server is created below, with the app's logger.
  ai: claude && store ? {
    client: claude,
    store,
    alias: environmentAlias(config),
    mcp: { status: () => mcp.status(), listTools: () => mcp.listTools(), callTool: (name, args, signal) => mcp.callTool(name, args, signal) },
  } : null,
});

const mcp = new McpManager(config, {
  info: (msg) => app.log.info(msg),
  warn: (msg) => app.log.warn(msg),
  error: (msg) => app.log.error(msg),
});

if (config.auth.mode === "none" && config.server.bindHost !== "127.0.0.1" && config.server.bindHost !== "localhost") {
  app.log.warn("auth.mode is none but the BFF listens beyond localhost: put it behind IAP (docs/design.md §8)");
}

void mcp.start();
await app.listen({ host: config.server.bindHost, port: config.server.port });

const shutdown = async () => {
  await app.close();
  await mcp.stop();
  store?.close();
  process.exit(0);
};
process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());
