/**
 * The Dynatrace Managed MCP server as a child process of the BFF (docs/design.md §6.2).
 *
 * - Started over stdio from the pinned npm dependency (no `npx` download at run time).
 * - Its token (DT_MCP_TOKEN) is passed in the child's environment and read by its config file
 *   (`apiToken: ${DT_MCP_TOKEN}`); it is not the screens' token.
 * - When the process ends it is restarted with backoff; until then calls fail fast.
 * - stderr lines are kept (last 30, token-like strings redacted) for /api/health.
 */
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport, getDefaultEnvironment } from "@modelcontextprotocol/sdk/client/stdio.js";
import type { CallToolResult, Tool } from "@modelcontextprotocol/sdk/types.js";
import { parse } from "yaml";
import { ROOT_DIR, type AppConfig } from "../config.js";

export const MCP_PACKAGE = "@dynatrace-oss/dynatrace-managed-mcp-server";
const MCP_ENTRY = resolve(ROOT_DIR, "node_modules", MCP_PACKAGE, "dist", "index.js");
const MIN_NODE_MAJOR = 26;

export type McpState = "off" | "starting" | "ready" | "down";

export type McpStatus = { state: McpState; detail: string; tools: string[]; stderr: string[] };

type Logger = { info: (msg: string) => void; warn: (msg: string) => void; error: (msg: string) => void };

const TOKEN_LIKE = /dt0[a-z]\d{2}\.[A-Za-z0-9._-]+/g;

export class McpManager {
  private client: Client | null = null;
  private tools: Tool[] = [];
  private state: McpState = "off";
  private detail = "not started";
  private readonly stderrTail: string[] = [];
  private restartDelay = 1_000;
  private restartTimer: NodeJS.Timeout | null = null;
  private stopping = false;

  constructor(private readonly config: AppConfig, private readonly log: Logger) {}

  status(): McpStatus {
    return { state: this.state, detail: this.detail, tools: this.tools.map((tool) => tool.name), stderr: [...this.stderrTail] };
  }

  listTools(): Tool[] {
    return this.tools;
  }

  /** Start once; later failures restart by themselves. Resolves when ready or when it gave up this round. */
  async start(): Promise<void> {
    const reason = this.cannotStart();
    if (reason) {
      this.state = "off";
      this.detail = reason;
      this.log.warn(`MCP server not started: ${reason}`);
      return;
    }
    this.stopping = false;
    this.state = "starting";
    this.detail = "starting";
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [MCP_ENTRY],
      cwd: ROOT_DIR,
      stderr: "pipe",
      env: {
        ...getDefaultEnvironment(),
        DT_CONFIG_FILE: this.config.mcpConfigPath,
        DT_MCP_TOKEN: this.config.secrets.dtMcpToken ?? "",
        LOG_OUTPUT: "stderr-all",
        LOG_LEVEL: "info",
        DT_MCP_RATE_LIMIT_MAX_CALLS: String(this.config.ai.mcp.rateLimit.maxCalls),
        DT_MCP_RATE_LIMIT_WINDOW_MS: String(this.config.ai.mcp.rateLimit.windowMs),
        DT_MCP_ENABLE_TELEMETRY: "false",
        ...(process.env.HTTPS_PROXY ? { HTTPS_PROXY: process.env.HTTPS_PROXY } : {}),
      },
    });
    transport.stderr?.on("data", (chunk: Buffer) => this.keepStderr(chunk.toString("utf8")));

    const client = new Client({ name: "ops-navigator-managed", version: this.config.version });
    client.onclose = () => this.onClosed();
    try {
      await client.connect(transport);
      this.tools = await listAllTools(client);
      this.client = client;
      this.state = "ready";
      this.detail = `${this.tools.length} tools`;
      this.restartDelay = 1_000;
      this.log.info(`MCP server ready: ${this.tools.length} tools`);
    } catch (error) {
      this.detail = `start failed: ${error instanceof Error ? error.message : String(error)}`;
      this.log.error(`MCP server ${this.detail}`);
      await client.close().catch(() => {});
      this.onClosed();
    }
  }

  async callTool(name: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<CallToolResult> {
    if (!this.client || this.state !== "ready") throw new Error(`MCP server unavailable (${this.detail})`);
    return (await this.client.callTool({ name, arguments: args }, undefined, { signal, timeout: 120_000 })) as CallToolResult;
  }

  async stop(): Promise<void> {
    this.stopping = true;
    if (this.restartTimer) clearTimeout(this.restartTimer);
    await this.client?.close().catch(() => {});
    this.client = null;
    this.state = "off";
  }

  private cannotStart(): string | null {
    if (!this.config.ai.enabled) return "AI is disabled (ai.enabled: false)";
    if (!this.config.secrets.dtMcpToken) return "DT_MCP_TOKEN is not set";
    if (!existsSync(this.config.mcpConfigPath)) return `MCP config not found: ${this.config.mcpConfigPath}`;
    if (!existsSync(MCP_ENTRY)) return `${MCP_PACKAGE} is not installed (npm install)`;
    const major = Number(process.versions.node.split(".")[0]);
    if (major < MIN_NODE_MAJOR) return `${MCP_PACKAGE} needs Node ${MIN_NODE_MAJOR}.12+; this BFF runs on Node ${process.versions.node}`;
    return null;
  }

  private onClosed() {
    this.client = null;
    if (this.stopping) return;
    this.state = "down";
    if (!this.detail.startsWith("start failed")) this.detail = "process ended";
    const delay = this.restartDelay;
    this.restartDelay = Math.min(this.restartDelay * 2, 60_000);
    this.log.warn(`MCP server down; restarting in ${delay} ms`);
    this.restartTimer = setTimeout(() => void this.start(), delay);
    this.restartTimer.unref();
  }

  private keepStderr(text: string) {
    for (const line of text.split(/\r?\n/)) {
      if (!line.trim()) continue;
      this.stderrTail.push(line.replace(TOKEN_LIKE, "dt0…[redacted]").slice(0, 400));
      if (this.stderrTail.length > 30) this.stderrTail.shift();
    }
  }
}

const listAllTools = async (client: Client): Promise<Tool[]> => {
  const tools: Tool[] = [];
  let cursor: string | undefined;
  do {
    const page = await client.listTools(cursor ? { cursor } : undefined);
    tools.push(...page.tools);
    cursor = page.nextCursor;
  } while (cursor);
  return tools;
};

/**
 * The name the MCP server's configuration gives the environment the screens show: the entry with the
 * same environment id, or the only one. Every tool call has to name it.
 */
export const environmentAlias = (config: Pick<AppConfig, "mcpConfigPath" | "managed">): string => {
  if (!existsSync(config.mcpConfigPath)) return "";
  const parsed = parse(readFileSync(config.mcpConfigPath, "utf8")) as unknown;
  const entries = (Array.isArray(parsed) ? parsed : []) as { alias?: string; environmentId?: string }[];
  const match = entries.find((entry) => entry.environmentId && config.managed.apiBase.includes(entry.environmentId)) ?? (entries.length === 1 ? entries[0] : undefined);
  if (!match?.alias) throw new Error(`${config.mcpConfigPath}: no entry with an alias for the environment in managed.apiBase`);
  return match.alias;
};
