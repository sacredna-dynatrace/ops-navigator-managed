import { parseTimeAsTimeValue } from "@dynatrace-sdk/units";
import type { Timeframe } from "@dynatrace/strato-components/core";

/** ISO-8601 UTC, as the BFF takes it. */
export type ResolvedTimeframe = { from: string; to: string };

/** The selector's expressions ("now()-2h", "@d") as of `relativeTo`; the Managed API knows only its own `now-2h`. */
export const resolveTimeframe = (timeframe: Timeframe, relativeTo: number): ResolvedTimeframe => {
  const bound = (value: Timeframe["from"]) => {
    const date = value.type === "iso8601" ? value.absoluteDate : parseTimeAsTimeValue(value.value, relativeTo)?.absoluteDate ?? value.absoluteDate;
    return new Date(date).toISOString();
  };
  return { from: bound(timeframe.from), to: bound(timeframe.to) };
};
