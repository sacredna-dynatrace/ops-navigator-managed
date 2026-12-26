/** The first user message of a node analysis: everything that differs between runs. */
import type { AnswerLanguage } from "@opsnav/shared/api-types";
import { maskText } from "@opsnav/shared/mask";
import type { NodeEvidence } from "../../domain/nodeEvidence.js";
import { isoMinute } from "../tools/time.js";
import { MEASURED, measuredText } from "./measured.js";
import { LANGUAGE } from "./problem.js";

const HOUR = 3_600_000;

export type NodeRequest = { from: string; to: string; /** The rule that draws it red on the screen; null when it is not red. */ flag: string | null; language: AnswerLanguage; timeZone: string };

export const nodePrompt = ({ entity, sections }: NodeEvidence, { from, to, flag, language, timeZone }: NodeRequest, now: number): string => {
  const start = Date.parse(from), end = Date.parse(to);
  return maskText([
    "Analyze this entity from the topology screen: say whether something is really wrong with it in this window, and find the most likely cause.",
    "",
    `- Entity: ${entity.name} (${entity.id})`,
    `- Window: ${isoMinute(start)} to ${isoMinute(end)}${end - start > 24 * HOUR ? " (one call covers at most 24 hours: query the part that matters)" : ""}`,
    `- On the screen: ${flag ? `drawn red by the rule "${flag}"` : "not drawn red; the user asked for an assessment"}`,
    "",
    MEASURED,
    measuredText(sections),
    "",
    `Now it is ${isoMinute(now)}. Give times in ${timeZone}. Answer in ${LANGUAGE[language]}.`,
  ].join("\n"));
};
