/**
 * The Anthropic client and what a run costs (docs/design.md §6.1, §6.8).
 * The key comes from ANTHROPIC_API_KEY only; without it the AI features are off.
 */
import Anthropic from "@anthropic-ai/sdk";
import type { AiTokens } from "@opsnav/shared/api-types";
import type { AppConfig } from "../config.js";

export const createClaude = (config: AppConfig): Anthropic | null =>
  config.ai.enabled && config.secrets.anthropicApiKey ? new Anthropic({ apiKey: config.secrets.anthropicApiKey }) : null;

/** US$ per million tokens. Cache writes are the 5-minute TTL rate (1.25 × input). */
type Price = { input: number; output: number; cacheRead: number; cacheWrite: number };

const PRICES: Record<string, Price> = {
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  "claude-opus-5-6": { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  // Models a refused request can fall back to.
  "claude-opus-5": { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  "claude-opus-4-8": { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
};

export type Usage = AiTokens;

export const emptyUsage = (): Usage => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });

type ApiUsage = {
  input_tokens: number; output_tokens: number;
  cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null;
};

export const addUsage = (total: Usage, usage: ApiUsage): Usage => ({
  input: total.input + usage.input_tokens,
  output: total.output + usage.output_tokens,
  cacheRead: total.cacheRead + (usage.cache_read_input_tokens ?? 0),
  cacheWrite: total.cacheWrite + (usage.cache_creation_input_tokens ?? 0),
});

/** Estimated cost; null for a model without a known price. */
export const costUsd = (model: string, usage: Usage): number | null => {
  const price = PRICES[model];
  if (!price) return null;
  const cost = usage.input * price.input + usage.output * price.output + usage.cacheRead * price.cacheRead + usage.cacheWrite * price.cacheWrite;
  return Math.round((cost / 1_000_000) * 10_000) / 10_000;
};

/** Everything the model read, cached or not. */
export const promptTokens = (usage: Usage): number => usage.input + usage.cacheRead + usage.cacheWrite;

/**
 * One response's tokens and cost. When a refused request fell back to another model, each attempt is
 * listed in `iterations` with its own model and price; the top-level usage covers only the last one.
 * A model without a known price counts at the dearest one, so a limit is never passed unseen.
 */
export const usageOf = (message: { model: string; usage: ApiUsage & { iterations?: unknown } }): { usage: Usage; costUsd: number } => {
  const attempts = (Array.isArray(message.usage.iterations) ? message.usage.iterations as (ApiUsage & { type: string; model?: string | null })[] : [])
    .filter((entry) => entry.type === "message" || entry.type === "fallback_message");
  const parts = attempts.length > 0 ? attempts : [{ ...message.usage, model: message.model }];
  let usage = emptyUsage();
  let cost = 0;
  for (const part of parts) {
    usage = addUsage(usage, part);
    cost += costUsd(part.model ?? message.model, addUsage(emptyUsage(), part)) ?? costUsd("claude-opus-5", addUsage(emptyUsage(), part))!;
  }
  return { usage, costUsd: cost };
};
