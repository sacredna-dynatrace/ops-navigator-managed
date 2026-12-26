import { describe, expect, it } from "vitest";
import Fastify from "fastify";
import type { SecurityResponse, TriageHistoryResponse, TriageResponse } from "@opsnav/shared/security";
import { DtClient } from "../dt/client.js";
import { linksTo } from "../dt/links.js";
import { LOG_CAP } from "../dt/logs.js";
import { Store } from "../store/db.js";
import { securityRoutes } from "./security.js";

const URL_SIGNALS = "/api/security/signals?from=2026-12-26T04:00:00.000Z&to=2026-12-26T10:00:00.000Z";
const line = (content: string, second = 0) => ({
  timestamp: Date.parse("2026-12-26T09:00:00Z") - second * 1000, content,
  additionalColumns: { "host.name": ["node-1"], "dt.entity.host": ["HOST-DE8EA57718D7AD40"], "dt.host_group.id": ["gke"], "journald.unit": ["sshd.service"], "log.source": ["Journald"] },
});
const setup = (answer: (query: string, page: string | null) => object | Response) => {
  const queries: URLSearchParams[] = [];
  const dt = new DtClient({
    apiBase: "https://managed.example.com/e/env", token: "t", retries: 0,
    fetch: (async (url: URL) => {
      queries.push(url.searchParams);
      const body = answer(url.searchParams.get("query") ?? "", url.searchParams.get("nextPageKey"));
      return body instanceof Response ? body : Response.json(body);
    }) as unknown as typeof fetch,
  });
  const app = Fastify();
  app.decorateRequest("user", "");
  app.addHook("onRequest", async (request) => { request.user = "kim@example.com"; });
  securityRoutes(app, { dt, links: linksTo("https://managed.example.com/e/env") }, new Store(":memory:"));
  return { app, queries };
};
const NOTHING = { results: [], totalCount: 0 };

describe("/api/security/signals", () => {
  it("reads the logs in queries the API accepts and answers findings with links", async () => {
    const { app, queries } = setup((query) => (query.includes("Invalid user") ? { results: [line("Invalid user a from 8.8.8.8 port 1")], totalCount: 1 } : NOTHING));
    const body = (await app.inject(URL_SIGNALS)).json<SecurityResponse>();
    expect(body.findings).toMatchObject([{ kind: "ssh_fail", group: "gke", source: "sshd.service", hosts: [{ name: "node-1", link: "https://managed.example.com/e/env/#newhosts/hostdetails;id=HOST-DE8EA57718D7AD40" }], last: "2026-12-26T09:00:00.000Z" }]);
    expect(body).toMatchObject({ failed: [], truncated: [] });
    // Fifteen ORs were refused, ten were not; a wildcard in the text is refused.
    expect(queries.every((query) => query.get("query")!.split(" OR ").length <= 10)).toBe(true);
  });

  it("does not count a line twice that two queries found", async () => {
    const both = '8.8.8.8 - - [26/Dec/2026:09:00:00 +0000] "GET /.env/cgi-bin/ HTTP/1.1" 403 5 "-" "-"';
    const { app } = setup((query) => (query.startsWith('"HTTP"') ? { results: [line(both)], totalCount: 1 } : NOTHING));
    expect((await app.inject(URL_SIGNALS)).json<SecurityResponse>().findings).toMatchObject([{ kind: "probe_path", count: 1 }]);
  });

  it("says how far back a cut read goes", async () => {
    let page = 0;
    const { app } = setup((query, next) => (query.includes("Invalid user") || next
      ? { results: Array.from({ length: 1000 }, (_, i) => line(`Invalid user a from 8.8.8.8 port ${page * 1000 + i}`, page)), totalCount: 50_000, nextPageKey: `p${++page}` } : NOTHING));
    const body = (await app.inject(URL_SIGNALS)).json<SecurityResponse>();
    expect(body.truncated).toEqual([{ kind: "SSH 로그온 실패", count: LOG_CAP, cap: LOG_CAP }]);
    expect(body.scans.find(({ part }) => part === "SSH 로그온 실패")).toEqual({ part: "SSH 로그온 실패", lines: LOG_CAP, total: 50_000, readFrom: "2026-12-26T08:59:41.000Z" });
  });

  it("names a part that failed and keeps the others", async () => {
    const { app } = setup((query) => (query.includes("sudoers") ? Response.json({ error: { message: "Token is missing required scope" } }, { status: 403 }) : NOTHING));
    const body = (await app.inject(URL_SIGNALS)).json<SecurityResponse>();
    expect(body.failed).toMatchObject([{ part: "sudo", message: expect.stringContaining("missing required scope") }]);
    expect(body.scans).toHaveLength(4);
  });

  it("refuses a window it cannot read", async () => {
    expect((await setup(() => NOTHING).app.inject("/api/security/signals?from=now-6h&to=now")).statusCode).toBe(400);
  });
});

describe("/api/security/triage", () => {
  it("keeps the last state of a signal, every change, and who made it", async () => {
    const { app } = setup(() => NOTHING);
    const save = (payload: object) => app.inject({ method: "POST", url: "/api/security/triage", payload });
    expect((await save({ key: "ssh|a", status: "working", note: " 방화벽 요청 " })).json()).toMatchObject({ previous: "new", status: "working", note: "방화벽 요청", by: "kim@example.com" });
    await save({ key: "ssh|a", status: "done" });
    await save({ key: "ssh|b", status: "ack" });
    const { triage } = (await app.inject("/api/security/triage")).json<TriageResponse>();
    expect(Object.entries(triage).map(([key, { status }]) => [key, status]).sort()).toEqual([["ssh|a", "done"], ["ssh|b", "ack"]]);
    const history = (await app.inject(`/api/security/triage/history?key=${encodeURIComponent("ssh|a")}`)).json<TriageHistoryResponse>();
    expect(history.changes.map(({ previous, status }) => [previous, status])).toEqual([["working", "done"], ["new", "working"]]);
  });

  it("refuses an unknown state and a missing signal", async () => {
    const { app } = setup(() => NOTHING);
    for (const payload of [{ key: "a", status: "gone" }, { status: "ack" }]) expect((await app.inject({ method: "POST", url: "/api/security/triage", payload })).statusCode).toBe(400);
  });
});
