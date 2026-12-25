/** The times Claude passes to tools: `now`, `now-2h`, ISO-8601 (UTC when no zone is given) or epoch milliseconds. */
const UNIT: Record<string, number> = { s: 1_000, m: 60_000, h: 3_600_000, d: 86_400_000, w: 7 * 86_400_000 };

export const parseToolTime = (value: string, now: number): number | null => {
  const text = value.trim();
  const relative = /^now(?:-(\d+)([smhdw]))?$/.exec(text);
  if (relative) return relative[1] ? now - Number(relative[1]) * UNIT[relative[2]!]! : now;
  if (/^\d{13}$/.test(text)) return Number(text);
  const iso = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)(Z|[+-]\d{2}:?\d{2})?)?$/.exec(text);
  if (!iso) return null;
  const time = Date.parse(`${iso[1]}T${iso[2] ?? "00:00"}${iso[3] ?? "Z"}`);
  return Number.isFinite(time) ? time : null;
};

/** `2026-12-25T00:05Z` */
export const isoMinute = (time: number): string => `${new Date(time).toISOString().slice(0, 16)}Z`;
