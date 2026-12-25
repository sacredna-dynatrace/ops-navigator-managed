/** The first user message of a problem analysis: everything that differs between runs. */
import type { AnswerLanguage, ProblemDetail } from "@opsnav/shared/api-types";
import { maskText } from "@opsnav/shared/mask";
import type { EntityRef } from "@opsnav/shared/problem";
import { isoMinute } from "../tools/time.js";

const LEAD = 30 * 60_000;
const DAY = 86_400_000;
const LANGUAGE: Record<AnswerLanguage, string> = { ko: "Korean", en: "English" };

const entity = ({ id, name }: EntityRef) => `${name} (${id})`;

export const problemPrompt = ({ problem, users, evidence, comments }: ProblemDetail, language: AnswerLanguage, timeZone: string, now: number): string => {
  const start = Date.parse(problem.start);
  const end = problem.end ? Date.parse(problem.end) : now;
  // A problem open for days: its beginning tells most, and one call covers 24 hours at most.
  const until = Math.min(end, start - LEAD + DAY);
  const affected = problem.affected.slice(0, 30);
  const origin = problem.origin === "root" ? `Root cause according to Davis: ${entity(problem.originEntity!)}`
    : problem.origin === "self" ? `Davis named no root cause; the only affected entity is ${entity(problem.originEntity!)}`
      : "Davis named no root cause: it grouped concurrent events without linking them causally";
  return maskText([
    `Analyze this Davis problem: find its most likely cause and say whether it needs action.`,
    "",
    `- Problem: ${problem.displayId} "${problem.title}" (problemId ${problem.problemId})`,
    `- Severity ${problem.category}, impact level ${problem.impactLevel}, status ${problem.active ? "OPEN" : "CLOSED"}`,
    `- Time: ${isoMinute(start)} to ${problem.end ? isoMinute(end) : `now (${isoMinute(now)}), still open`}`,
    `- First window to query: ${isoMinute(start - LEAD)} to ${isoMinute(until)}`,
    `- ${origin}`,
    `- Affected entities: ${affected.map(entity).join("; ") || "none listed"}${problem.affected.length > affected.length ? ` and ${problem.affected.length - affected.length} more` : ""}`,
    `- Affected users estimated by Davis: ${users ?? "no estimate"}`,
    ...evidence.slice(0, 10).map((item) => `- Evidence: ${item.title}${item.entity ? ` on ${entity(item.entity)}` : ""}${item.start ? ` at ${isoMinute(Date.parse(item.start))}` : ""}${item.description ? `: ${item.description.slice(0, 600)}` : ""}`),
    ...comments.slice(0, 5).map((comment) => `- Comment in Dynatrace: ${comment.text.slice(0, 600)}`),
    "",
    `Now it is ${isoMinute(now)}. Give times in ${timeZone}. Answer in ${LANGUAGE[language]}.`,
  ].join("\n"));
};
