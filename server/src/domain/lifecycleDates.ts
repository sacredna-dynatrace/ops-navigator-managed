/**
 * The end-of-support dates in use: endoflife.date's, fetched once a week and kept in SQLite, over the
 * bundled table. Only product names go out; nothing about the environment does.
 */
import type { LifecycleReferenceInfo } from "@opsnav/shared/security";
import type { Store } from "../store/db.js";
import { cyclesOf, LIFECYCLE_AS_OF, LIFECYCLE_PRODUCTS, LIFECYCLE_TABLE, type Cycles, type LifecycleTable } from "./lifecycleTable.js";

const NAME = "lifecycle";
const WEEK_MS = 7 * 86_400_000;
const RETRY_MS = 3_600_000;
/** Two presses of the button, or two users at once, are one fetch. */
const AGAIN_MS = 60_000;
const TIMEOUT_MS = 20_000;
const AT_ONCE = 4;

type Stored = { fetchedAt: string; tables: LifecycleTable; failed: string[] };
type Deps = { store: Pick<Store, "reference" | "saveReference">; enabled: boolean; fetch?: typeof fetch; now?: () => number; log?: (message: string) => void };

export class LifecycleDates {
  private running: Promise<void> | null = null;
  private triedAt = -Infinity;
  private error: string | null = null;
  private readonly now: () => number;

  constructor(private readonly deps: Deps) {
    this.now = deps.now ?? Date.now;
  }

  private stored = () => this.deps.store.reference<Stored>(NAME);

  /** Never waits: an old table judges until the new one is here. */
  table(): LifecycleTable {
    const stored = this.stored();
    const due = !stored || this.now() - Date.parse(stored.fetchedAt) > WEEK_MS;
    if (this.deps.enabled && due && this.now() - this.triedAt > RETRY_MS) void this.refresh();
    return { ...LIFECYCLE_TABLE, ...stored?.tables };
  }

  info(): LifecycleReferenceInfo {
    const stored = this.stored();
    return {
      source: stored ? "endoflife.date" : "bundled", asOf: stored ? stored.fetchedAt.slice(0, 10) : LIFECYCLE_AS_OF,
      failed: stored?.failed ?? [], error: this.error, refreshing: this.running !== null, canRefresh: this.deps.enabled,
    };
  }

  /** Never rejects: a failure is in `info().error`, and the dates from before stay. */
  refresh(): Promise<void> {
    if (this.running) return this.running;
    if (this.now() - this.triedAt < AGAIN_MS) return Promise.resolve();
    this.triedAt = this.now();
    this.running = this.fetchAll().then(
      () => { this.error = null; },
      (error: unknown) => {
        this.error = messageOf(error);
        this.deps.log?.(`endoflife.date: ${this.error}`);
      },
    ).finally(() => { this.running = null; });
    return this.running;
  }

  private async fetchAll() {
    const signal = AbortSignal.timeout(TIMEOUT_MS);
    const queue = [...LIFECYCLE_PRODUCTS], tables: LifecycleTable = {}, failed: string[] = [];
    let firstError: unknown = null;
    await Promise.all(Array.from({ length: AT_ONCE }, async () => {
      for (let product = queue.shift(); product; product = queue.shift()) {
        try {
          tables[product] = await this.fetchOne(product, signal);
        } catch (error) {
          firstError ??= error;
          failed.push(product);
        }
      }
    }));
    if (Object.keys(tables).length === 0) throw firstError;
    this.deps.store.saveReference(NAME, { fetchedAt: new Date(this.now()).toISOString(), tables: { ...this.stored()?.tables, ...tables }, failed: failed.sort() } satisfies Stored);
  }

  private async fetchOne(product: string, signal: AbortSignal): Promise<Cycles> {
    const response = await (this.deps.fetch ?? fetch)(`https://endoflife.date/api/${product}.json`, { headers: { Accept: "application/json" }, signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const cycles = cyclesOf(await response.json());
    if (!cycles) throw new Error(`unexpected answer for ${product}`);
    return cycles;
  }
}

/** `fetch` says only "fetch failed"; why is in its cause. */
const messageOf = (error: unknown) => {
  if (!(error instanceof Error)) return String(error);
  return error.cause instanceof Error && error.cause.message ? `${error.message}: ${error.cause.message}` : error.message;
};
