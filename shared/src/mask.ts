/**
 * Masking for text that leaves for the Anthropic API (tool results, evidence, prompts).
 *
 * The rules follow the SaaS app's (legacy/ui/app/assistPrompt.ts agentVerdict, securityAnalysis.ts):
 * IPv4 addresses (with an optional /prefix), e-mail addresses and URL query strings or fragments.
 * A URL keeps its scheme, host and path, which is what an analysis needs; its query string can carry
 * user data. Version numbers like 1.352.107 are not IPv4 addresses and stay.
 */

const IPV4 = /(?<![\d.])(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(?:\/\d{1,2})?(?![\d.])/g;
const EMAIL = /\b[\w.+-]+@[\w-]+(?:\.[\w-]+)+\b/g;
const URL_TAIL = /(https?:\/\/[^\s?#"'<>]+)[?#][^\s"'<>)\]]*/g;

/** Mask one piece of text. Stateless: the same address always becomes the same placeholder kind. */
export const maskText = (text: string): string =>
  text
    .replace(URL_TAIL, "$1")
    .replace(EMAIL, "[EMAIL]")
    .replace(IPV4, "[IP]");

/** Mask every string inside a JSON-like value, keeping its shape. */
export const maskDeep = (value: unknown): unknown => {
  if (typeof value === "string") return maskText(value);
  if (Array.isArray(value)) return value.map(maskDeep);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, maskDeep(inner)]));
  }
  return value;
};
