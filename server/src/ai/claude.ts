/**
 * The Anthropic client and what a run costs (docs/design.md §6.1, §6.8).
 * The key comes from ANTHROPIC_API_KEY only; without it the AI features are off.
 */
import Anthropic from "@anthropic-ai/sdk";
import type { AppConfig } from "../config.js";

export const createClaude = (config: AppConfig): Anthropic | null =>
  config.ai.enabled && config.secrets.anthropicApiKey ? new Anthropic({ apiKey: config.secrets.anthropicApiKey }) : null;

/** US$ per million tokens. Cache writes are the 5-minute TTL rate (1.25 × input). */
type Price = { input: number; output: number; cacheRead: number; cacheWrite: number };

const PRICES: Record<string, Price> = {
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
};

export type Usage = { input: number; output: number; cacheRead: number; cacheWrite: number };

export const emptyUsage = (): Usage => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });

export const addUsage = (total: Usage, usage: {
  input_tokens: number; output_tokens: number;
  cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null;
}): Usage => ({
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
