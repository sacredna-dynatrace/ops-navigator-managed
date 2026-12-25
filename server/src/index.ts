/**
 * BFF entry point: load configuration, start the MCP server, serve the API and the screens.
 */
import { loadConfig } from "./config.js";
import { buildApp } from "./app.js";
import { iapAuth, noAuth } from "./auth.js";
import { DtClient } from "./dt/client.js";
import { McpManager } from "./ai/mcp.js";
import { createClaude } from "./ai/claude.js";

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

const app = await buildApp({
  config,
  dt,
  authenticate: config.auth.mode === "iap" ? iapAuth(config.auth.iapAudience!) : noAuth,
  mcpStatus: () => mcp.status(),
  claudeReady: claude !== null,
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
  process.exit(0);
};
process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());
