/**
 * Dynatrace Managed Environment API client for the screens' data (docs/design.md §5.4).
 *
 * - `Authorization: Api-Token …` from DT_API_TOKEN; the token never appears in an error or a log.
 * - At most `concurrency` requests at a time; 429 and 502-504 are retried (Retry-After first).
 * - `pages()` follows `nextPageKey` up to a cap and says when the cap cut the result: the API, like
 *   Grail before it, does not tell the screen that it is looking at part of the data.
 */

export type Query = Record<string, string | number | boolean | undefined>;

export class DtError extends Error {
  constructor(message: string, readonly status: number | null, readonly path: string) {
    super(message);
    this.name = "DtError";
  }
}

export type DtClientOptions = {
  apiBase: string;
  token: string;
  concurrency?: number;
  timeoutMs?: number;
  retries?: number;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
};

export type Page<T> = { items: T[]; truncated: boolean; totalCount: number | null };

const RETRY_STATUS = new Set([429, 502, 503, 504]);

/** A counting semaphore: no dependency for six lines. */
class Gate {
  private active = 0;
  private readonly waiting: (() => void)[] = [];
  constructor(private readonly size: number) {}
  async run<T>(task: () => Promise<T>): Promise<T> {
    if (this.active >= this.size) await new Promise<void>((resolve) => this.waiting.push(resolve));
    this.active += 1;
    try {
      return await task();
    } finally {
      this.active -= 1;
      this.waiting.shift()?.();
    }
  }
}

export class DtClient {
  private readonly base: string;
  private readonly gate: Gate;
  private readonly fetchImpl: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(private readonly options: DtClientOptions) {
    this.base = options.apiBase.replace(/\/+$/, "");
    this.gate = new Gate(options.concurrency ?? 6);
    this.fetchImpl = options.fetch ?? fetch;
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  /** GET `/api/v2/...` (or any path under the environment base) and parse JSON. */
  async get<T>(path: string, query: Query = {}): Promise<T> {
    const url = new URL(`${this.base}${path.startsWith("/") ? path : `/${path}`}`);
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined) url.searchParams.set(key, String(value));
    }
    return this.gate.run(() => this.request<T>(url, path));
  }

  /**
   * Read a paged list. The first request carries `query`; the following ones only `nextPageKey`,
   * as the API requires. Stops at `cap` items and reports `truncated`.
   */
  async pages<T>(path: string, query: Query, itemsKey: string, cap: number): Promise<Page<T>> {
    const items: T[] = [];
    let totalCount: number | null = null;
    let next: string | undefined;
    let first = true;
    while (first || next) {
      const body = await this.get<Record<string, unknown>>(path, first ? query : { nextPageKey: next });
      first = false;
      if (typeof body.totalCount === "number") totalCount = body.totalCount;
      const page = Array.isArray(body[itemsKey]) ? (body[itemsKey] as T[]) : [];
      items.push(...page);
      next = typeof body.nextPageKey === "string" ? body.nextPageKey : undefined;
      if (items.length >= cap) {
        return { items: items.slice(0, cap), truncated: items.length > cap || next !== undefined, totalCount };
      }
    }
    return { items, truncated: false, totalCount };
  }

  private async request<T>(url: URL, path: string): Promise<T> {
    const retries = this.options.retries ?? 3;
    for (let attempt = 0; ; attempt++) {
      let response: Response;
      try {
        response = await this.fetchImpl(url, {
          headers: { Authorization: `Api-Token ${this.options.token}`, Accept: "application/json" },
          signal: AbortSignal.timeout(this.options.timeoutMs ?? 30_000),
        });
      } catch (error) {
        if (attempt < retries) {
          await this.sleep(backoff(attempt));
          continue;
        }
        const reason = error instanceof Error ? error.message : String(error);
        throw new DtError(`Managed API unreachable (${path}): ${reason}`, null, path);
      }
      if (response.ok) {
        const text = await response.text();
        try {
          return (text ? JSON.parse(text) : {}) as T;
        } catch {
          throw new DtError(`Managed API returned non-JSON (${path})`, response.status, path);
        }
      }
      if (RETRY_STATUS.has(response.status) && attempt < retries) {
        await this.sleep(retryAfter(response) ?? backoff(attempt));
        continue;
      }
      throw new DtError(`Managed API ${response.status} (${path}): ${await errorMessage(response)}`, response.status, path);
    }
  }
}

const backoff = (attempt: number) => Math.min(500 * 2 ** attempt, 8_000);

const retryAfter = (response: Response): number | null => {
  const header = response.headers.get("retry-after");
  const seconds = header ? Number(header) : NaN;
  return Number.isFinite(seconds) ? Math.min(seconds * 1000, 30_000) : null;
};

/** The API's own message (`{"error":{"code":403,"message":"…"}}`), never the request headers. */
const errorMessage = async (response: Response): Promise<string> => {
  const text = await response.text().catch(() => "");
  try {
    const body = JSON.parse(text) as { error?: { message?: string } };
    if (body.error?.message) return body.error.message;
  } catch {
    // not JSON
  }
  return text.slice(0, 200) || response.statusText;
};
