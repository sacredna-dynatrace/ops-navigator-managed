/**
 * The limits (docs/design.md §6.4): what a user may start, and when a run has to conclude.
 * The values come from config/app.yaml.
 */
import type { AiUsageSummary } from "@opsnav/shared/api-types";
import type { AppConfig } from "../config.js";
import type { Store } from "../store/db.js";
import { promptTokens, type Usage } from "./claude.js";

export type Limits = AppConfig["ai"]["limits"];

/** A refusal to start or continue, with the HTTP status the route answers. */
export class AiError extends Error {
  constructor(readonly code: string, message: string, readonly status: number, readonly conversationId?: string) {
    super(message);
    this.name = "AiError";
  }
}

export class Guard {
  constructor(private readonly store: Store, readonly limits: Limits, private readonly now: () => number = Date.now) {}

  /** Throws when `user` may not start another run. */
  check(user: string) {
    const { today, month } = this.usage(user);
    if (month.costUsd >= month.maxUsd) {
      throw new AiError("budget_exceeded", `이번 달 AI 비용 한도(US$${month.maxUsd})에 도달했습니다. 다음 달(UTC 기준)부터 다시 쓸 수 있습니다.`, 429);
    }
    if (today.runs >= today.maxRuns) {
      throw new AiError("daily_limit", `오늘 분석과 질문 한도(${today.maxRuns}건)를 모두 썼습니다. 한국 시간 오전 9시에 초기화됩니다.`, 429);
    }
  }

  /** What is left of the month's budget. */
  budgetLeft(): number {
    return this.limits.monthlyUsd - this.store.spent(this.since("month")).costUsd;
  }

  usage(user: string): AiUsageSummary {
    const today = this.store.spent(this.since("day"), user);
    return {
      today: { runs: today.runs, maxRuns: this.limits.runsPerUserPerDay, costUsd: today.costUsd },
      month: { costUsd: this.store.spent(this.since("month")).costUsd, maxUsd: this.limits.monthlyUsd },
    };
  }

  private since(period: "day" | "month"): string {
    const day = new Date(this.now()).toISOString().slice(0, 10);
    return period === "day" ? day : day.slice(0, 7);
  }
}

/**
 * Whether the run has to conclude after a round of tool calls. Two turns are kept back: one to
 * answer in, and one in case Claude calls a tool all the same.
 */
export const mustConclude = (limits: Limits, run: { turns: number; toolCalls: number; usage: Usage; lastTurn: Usage; budgetLeft: number }): boolean =>
  limits.turnsPerRun - run.turns <= 2
  || run.toolCalls >= limits.toolCallsPerRun
  // The next request reads at least what the last one did, plus the new results.
  || promptTokens(run.usage) + 2 * promptTokens(run.lastTurn) > limits.inputTokensPerRun
  || run.budgetLeft <= 0;
