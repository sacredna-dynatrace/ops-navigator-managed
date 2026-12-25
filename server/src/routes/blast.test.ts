import { describe, expect, it } from "vitest";
import Fastify from "fastify";
import { BlastRadius } from "../domain/blastRadius.js";
import { DtClient } from "../dt/client.js";
import { linksTo } from "../dt/links.js";
import { blastRoutes } from "./blast.js";

const APP = "APPLICATION-EA7C4B59F27D43EB";
const PROXY = "SERVICE-EFC8EE3CC472BC77";
const LOGIN = "SERVICE-7972BD9848AA1409";
const ID = "1418572899768472046_1798157220000V2";
const entity = (id: string, name: string) => ({ entityId: { id, type: id.split("-")[0] }, name });

// Shapes as the target cluster returned them, cut to the fields read.
const PROBLEM = {
  problemId: ID, displayId: "P-261233", title: "Request error rate increase", impactLevel: "APPLICATION", severityLevel: "ERROR", status: "CLOSED",
  affectedEntities: [entity(APP, "My web application")], rootCauseEntity: null, startTime: 1798157280000, endTime: 1798157580000,
};
const DETAIL = {
  ...PROBLEM,
  evidenceDetails: { details: [{
    displayName: "Request error rate increase", entity: entity(APP, "My web application"), rootCauseRelevant: false, startTime: 1798157220000,
    data: { properties: [{ key: "dt.event.description", value: "The current value of 5 was above your auto-baseline of 4.8." }] },
  }] },
  impactAnalysis: { impacts: [{ estimatedAffectedUsers: 106 }, { estimatedAffectedUsers: 40 }] },
  recentComments: { comments: [] },
};
const SERVICES = [
  { entityId: PROXY, displayName: ":80", toRelationships: { calls: [{ id: APP, type: "APPLICATION" }] }, tags: [{ stringRepresentation: "team:web" }] },
  { entityId: LOGIN, displayName: "easyTradeLoginService", toRelationships: { calls: [{ id: PROXY, type: "SERVICE" }] }, tags: [] },
];

const setup = async (overrides: (url: URL) => Response | undefined = () => undefined) => {
  const urls: URL[] = [];
  const dt = new DtClient({
    apiBase: "https://managed.example.com/e/env", token: "t", retries: 0,
    fetch: (async (input: URL) => {
      urls.push(input);
      const custom = overrides(input);
      if (custom) return custom;
      if (input.pathname.endsWith(`/problems/${ID}`)) return Response.json(DETAIL);
      if (input.pathname.endsWith("/problems")) return Response.json({ totalCount: 1, problems: [PROBLEM] });
      const selector = input.searchParams.get("entitySelector");
      return Response.json({ entities: selector === "type(SERVICE)" ? SERVICES : selector === "type(APPLICATION)" ? [{ entityId: APP, displayName: "My web application" }] : [] });
    }) as unknown as typeof fetch,
  });
  const app = Fastify();
  blastRoutes(app, new BlastRadius(dt, linksTo("https://managed.example.com/e/env/"), 500, () => 1798160000000));
  return { app, urls };
};

describe("/api/blast", () => {
  it("lists problems with ISO times, origin and links", async () => {
    const { app } = await setup();
    const { problems, truncated } = (await app.inject("/api/blast/problems?from=now-7d")).json();
    expect(truncated).toEqual([]);
    expect(problems[0]).toMatchObject({
      displayId: "P-261233", active: false, start: "2026-12-25T00:08:00.000Z", end: "2026-12-25T00:13:00.000Z", origin: "self",
      originEntity: { id: APP, link: `https://managed.example.com/e/env/#uemapplications/uemappmetrics;uemapplicationId=${APP}` },
      link: `https://managed.example.com/e/env/#problems/problemdetails;pid=${ID}`,
    });
  });

  it("escapes zone and tag names in the problem selector", async () => {
    const { app, urls } = await setup();
    await app.inject(`/api/blast/problems?zone=${encodeURIComponent('A "b"')}&tag=x%3Ay&tag=z`);
    expect(urls[0]?.searchParams.get("problemSelector")).toBe('managementZones("A ~"b~""),entityTags("x:y","z")');
  });

  it("leaves an open problem without an end", async () => {
    const { app } = await setup((url) => (url.pathname.endsWith("/problems") ? Response.json({ problems: [{ ...PROBLEM, status: "OPEN", endTime: -1 }] }) : undefined));
    expect((await app.inject("/api/blast/problems")).json().problems[0]).toMatchObject({ active: true, end: null });
  });

  it("reads users, evidence and the rings of one problem, and shares the service snapshot", async () => {
    const { app, urls } = await setup();
    const [detail, graph] = (await Promise.all([app.inject(`/api/blast/problems/${ID}`), app.inject(`/api/blast/problems/${ID}/graph`)])).map((response) => response.json());
    expect(detail).toMatchObject({ users: 106, evidence: [{ description: "The current value of 5 was above your auto-baseline of 4.8." }] });
    expect(graph.nodes.map((node: { name: string; ring: number }) => [node.name, node.ring])).toEqual([["My web application", 0], [":80", 1], ["easyTradeLoginService", 2]]);
    expect((await app.inject("/api/tags")).json().tags).toEqual([{ tag: "team:web", count: 1 }]);
    // One problem read, then services and three application types.
    expect(urls).toHaveLength(5);
  });

  it("rejects bad input and passes on a missing problem", async () => {
    const { app, urls } = await setup((url) => (url.pathname.endsWith(`/${ID}`) ? Response.json({ error: { code: 404, message: "gone" } }, { status: 404 }) : undefined));
    expect((await app.inject("/api/blast/problems?from=yesterday")).statusCode).toBe(400);
    expect((await app.inject("/api/blast/problems/P-1")).statusCode).toBe(400);
    expect(urls).toHaveLength(0);
    expect((await app.inject(`/api/blast/problems/${ID}`)).statusCode).toBe(404);
  });
});
