/**
 * Configuration: config/app.yaml (non-secret, validated) and the environment (secrets).
 *
 * Secrets never enter AppConfig's public part and are never logged: they live in `secrets`, which
 * only the Managed API client, the MCP manager and the Claude client read.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { z } from "zod";

/** Repository root: two levels up from server/src (dev) and server/dist (build). */
export const ROOT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

const AppYaml = z.object({
  server: z.object({
    bindHost: z.string().default("127.0.0.1"),
    port: z.number().int().positive().default(8080),
  }).prefault({}),
  auth: z.object({
    mode: z.enum(["none", "iap"]).default("none"),
    iapAudience: z.string().optional(),
  }).prefault({}),
  managed: z.object({
    name: z.string().default("Dynatrace Managed"),
    apiBase: z.url(),
    uiBase: z.url().optional(),
    concurrency: z.number().int().min(1).max(20).default(6),
    timeoutMs: z.number().int().positive().default(30_000),
    caps: z.object({
      problems: z.number().int().positive().default(500),
    }).prefault({}),
  }),
  security: z.object({
    /** Fetch end-of-support dates from endoflife.date once a week; off, the bundled table is used. */
    fetchLifecycle: z.boolean().default(true),
  }).prefault({}),
  ai: z.object({
    enabled: z.boolean().default(true),
    model: z.string().default("claude-opus-5-5"),
    effort: z.object({
      analysis: z.enum(["low", "medium", "high", "xhigh", "max"]).default("high"),
      followUp: z.enum(["low", "medium", "high", "xhigh", "max"]).default("medium"),
    }).prefault({}),
    limits: z.object({
      toolCallsPerRun: z.number().int().positive().default(25),
      turnsPerRun: z.number().int().positive().default(12),
      inputTokensPerRun: z.number().int().positive().default(400_000),
      runsPerUserPerDay: z.number().int().positive().default(20),
      monthlyUsd: z.number().positive().default(50),
    }).prefault({}),
    mcp: z.object({
      configFile: z.string().default("config/dt-config.yaml"),
      rateLimit: z.object({
        maxCalls: z.number().int().positive().default(40),
        windowMs: z.number().int().positive().default(20_000),
      }).prefault({}),
    }).prefault({}),
  }).prefault({}),
}).superRefine((value, ctx) => {
  if (value.auth.mode === "iap" && !value.auth.iapAudience) {
    ctx.addIssue({ code: "custom", path: ["auth", "iapAudience"], message: "auth.mode iap needs auth.iapAudience" });
  }
});

export type AppYaml = z.infer<typeof AppYaml>;

export type Secrets = {
  anthropicApiKey: string | null;
  dtApiToken: string | null;
  dtMcpToken: string | null;
};

export type AppConfig = AppYaml & {
  version: string;
  /** Absolute path of the MCP server's DT_CONFIG_FILE. */
  mcpConfigPath: string;
  secrets: Secrets;
};

const fromRoot = (path: string) => (isAbsolute(path) ? path : resolve(ROOT_DIR, path));

const nonEmpty = (value: string | undefined) => (value && value.trim() ? value.trim() : null);

/** Load `.env` (if present), then config/app.yaml (or APP_CONFIG). Throws with a readable message. */
export const loadConfig = (): AppConfig => {
  const envFile = resolve(ROOT_DIR, ".env");
  if (existsSync(envFile)) process.loadEnvFile(envFile);

  const file = fromRoot(process.env.APP_CONFIG ?? "config/app.yaml");
  if (!existsSync(file)) {
    throw new Error(`Configuration file not found: ${file}. Copy config/app.example.yaml to config/app.yaml.`);
  }
  const parsed = AppYaml.safeParse(parse(readFileSync(file, "utf8")));
  if (!parsed.success) {
    const issues = parsed.error.issues.map((issue) => `  - ${issue.path.join(".")}: ${issue.message}`).join("\n");
    throw new Error(`Invalid ${file}:\n${issues}`);
  }
  const version = (JSON.parse(readFileSync(resolve(ROOT_DIR, "package.json"), "utf8")) as { version: string }).version;
  return {
    ...parsed.data,
    version,
    mcpConfigPath: fromRoot(parsed.data.ai.mcp.configFile),
    secrets: {
      anthropicApiKey: nonEmpty(process.env.ANTHROPIC_API_KEY),
      dtApiToken: nonEmpty(process.env.DT_API_TOKEN),
      dtMcpToken: nonEmpty(process.env.DT_MCP_TOKEN),
    },
  };
};

/** Base for links into the Dynatrace UI, without a trailing slash. */
export const uiBaseOf = (config: AppConfig) => (config.managed.uiBase ?? config.managed.apiBase).replace(/\/+$/, "");
