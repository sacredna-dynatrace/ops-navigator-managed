/**
 * Whether the AI may be used: `ai.enabled` in the configuration, then the switch on the Status page.
 * The switch holds for everyone and survives a restart. It cannot turn on what the configuration rules out.
 */
import type { PublicConfig } from "@opsnav/shared/api-types";
import type { Store } from "../store/db.js";

const NAME = "setting:ai";
export const AI_TURNED_OFF = "AI 기능이 꺼져 있습니다. Status 화면에서 켤 수 있습니다.";

type Saved = { on: boolean; by: string; at: string };

export class AiSwitch {
  constructor(private readonly store: Store, private readonly configured: boolean) {}

  state(): PublicConfig["aiSwitch"] {
    const saved = this.store.reference<Saved>(NAME);
    return { on: this.configured && (saved?.on ?? true), locked: !this.configured, by: saved?.by ?? null, at: saved?.at ?? null };
  }

  set(on: boolean, by: string) {
    this.store.saveReference(NAME, { on, by, at: new Date().toISOString() } satisfies Saved);
  }

  /** Null when it is on. */
  offReason(): string | null {
    if (!this.configured) return "설정에서 AI를 껐습니다 (ai.enabled: false).";
    return this.state().on ? null : AI_TURNED_OFF;
  }
}
