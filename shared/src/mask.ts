/**
 * Masking for text that leaves for the Anthropic API (tool results, evidence, prompts).
 *
 * The rules follow the SaaS app's (legacy/ui/app/assistPrompt.ts agentVerdict, securityAnalysis.ts):
 * IPv4 addresses (with an optional /prefix), e-mail addresses and URL query strings or fragments.
 * Added here: credentials, by the forms of well-known keys and by the name in front of a value.
 * A URL keeps its scheme, host and path, which is what an analysis needs; its query string can carry
 * user data. Version numbers like 1.352.107 are not IPv4 addresses and stay.
 */

const IPV4 = /(?<![\d.])(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(?:\/\d{1,2})?(?![\d.])/g;
const EMAIL = /\b[\w.+-]+@[\w-]+(?:\.[\w-]+)+\b/g;
const URL_TAIL = /(https?:\/\/[^\s?#"'<>]+)[?#][^\s"'<>)\]]*/g;

/** Dynatrace, Anthropic, AWS, Google and GitHub keys, JSON web tokens, private keys. */
const KEYS = /\bdt0[a-z]\d{2}\.[A-Z0-9]{8,}(?:\.[A-Z0-9]+)?|\bsk-[\w-]{16,}|\bA(?:KI|SI)A[A-Z0-9]{16}\b|\bAIza[\w-]{30,}|\bgh[a-z]_\w{20,}|\beyJ[\w-]{8,}\.[\w-]+\.[\w-]*|-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g;
const AUTHORIZATION = /\b(Bearer|Basic) +[\w.~+/=-]{8,}/gi;
/** `password=x`, `"api_key": "x"`. sudo's `PWD=/home/x` is a directory. */
const NAMED = /((?<![\w-])[\w-]{0,40}(?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|credential)["']?(?:=|: ?))(?!\[SECRET\]|\/)("[^"\n]+"|'[^'\n]+'|[^\s"'&,;}\])]+)/gi;

/**
 * Mask one piece of text. Stateless: the same address always becomes the same placeholder kind.
 * `keep`: addresses the analysis is about, such as the source of an attack; they stay readable.
 */
export const maskText = (text: string, keep?: ReadonlySet<string>): string =>
  text
    .replace(KEYS, "[SECRET]")
    .replace(AUTHORIZATION, "$1 [SECRET]")
    .replace(URL_TAIL, "$1")
    .replace(NAMED, "$1[SECRET]")
    .replace(EMAIL, "[EMAIL]")
    .replace(IPV4, (address) => (keep?.has(address) ? address : "[IP]"));

/** The addresses in a text: those of an already masked one are the ones it kept. */
export const addressesIn = (text: string): Set<string> => new Set(text.match(IPV4) ?? []);

/** Mask every string inside a JSON-like value, keeping its shape. */
export const maskDeep = (value: unknown): unknown => {
  if (typeof value === "string") return maskText(value);
  if (Array.isArray(value)) return value.map(maskDeep);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, maskDeep(inner)]));
  }
  return value;
};
