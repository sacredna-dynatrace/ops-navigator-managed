import { z } from "zod";

/** Fixed times only: every part of one answer has to cover the same window. */
const Time = z.iso.datetime({ offset: true });
export const TimeWindow = z.object({ from: Time, to: Time }).refine(({ from, to }) => Date.parse(from) < Date.parse(to), "from must be before to");
