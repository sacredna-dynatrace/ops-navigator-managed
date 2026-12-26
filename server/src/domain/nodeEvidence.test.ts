import { describe, expect, it } from "vitest";
import { DtClient } from "../dt/client.js";
import { linksTo } from "../dt/links.js";
import { periodsOf, readNodeEvidence } from "./nodeEvidence.js";

const ID = "SERVICE-75AECB6B33206781";
const WINDOW = { from: "2026-12-25T10:00:00.000Z", to: "2026-12-25T12:00:00.000Z" };
const at = (iso: string) => Date.parse(iso);

type Options = { firstSeen?: string; calleeFirstSeen?: string; callees?: number; fail?: string };
/** Requests by entity: 100, and 50 in any window that ends before WINDOW starts. */
const read = async ({ firstSeen = "2026-01-01T00:00:00Z", calleeFirstSeen = "2026-01-01T00:00:00Z", callees = 1, fail }: Options = {}) => {
  const asked: URL[] = [];
  const fetch = async (input: URL | string | Request) => {
    const url = new URL(input instanceof Request ? input.url : input);
    asked.push(url);
    const selector = url.searchParams.get("entitySelector") ?? "";
    if (fail && url.href.includes(fail)) return Response.json({ error: { message: "no scope" } }, { status: 403 });
    const callee = (index: number) => ({ entityId: `SERVICE-${String(index).padStart(16, "0")}`, type: "SERVICE", displayName: `callee ${index}`, firstSeenTms: at(calleeFirstSeen) });
    const called = selector.includes("toRelationships.calls") ? Array.from({ length: callees }, (_, index) => callee(index)) : [];
    if (url.pathname.endsWith(`/entities/${ID}`)) return Response.json({ entityId: ID, type: "SERVICE", displayName: "Broker", firstSeenTms: at(firstSeen), lastSeenTms: at(WINDOW.to), properties: { serviceType: "WEB_SERVICE", softwareTechnologies: [{}] } });
    if (url.pathname.endsWith("/entities")) return Response.json({ entities: called });
    if (url.pathname.endsWith("/problems")) return Response.json({ problems: [] });
    const past = at(url.searchParams.get("to")!) <= at(WINDOW.from);
    const ids = selector.startsWith("entityId") ? [ID] : called.map(({ entityId }) => entityId);
    const value = (metric: string) => (metric.includes("requestCount") ? (past ? 50 : 100) : metric.includes("errors.total") ? 25 : null);
    return Response.json({ result: url.searchParams.get("metricSelector")!.split(/,(?=builtin)/).map((metricId) => ({ metricId, data: ids.map((id) => ({ dimensions: [id], timestamps: [at("2026-12-25T10:05:00Z")], values: [value(metricId)] })) })) });
  };
  const dt = new DtClient({ apiBase: "https://managed.example.com/e/1", token: "t", retries: 0, fetch: fetch as typeof globalThis.fetch });
  const { sections } = await readNodeEvidence({ dt, links: linksTo("https://managed.example.com") }, ID, WINDOW);
  return { asked, section: (title: string) => sections.find((section) => section.title.startsWith(title))?.lines.join("\n") };
};

describe("node evidence", () => {
  it("compares with the period before, the day and the week, each once", () => {
    expect(periodsOf(WINDOW).map(({ label, window }) => [label, window.from])).toEqual([
      ["in the window", WINDOW.from], ["the 2 h before", "2026-12-25T08:00:00.000Z"], ["one day earlier", "2026-12-24T10:00:00.000Z"], ["one week earlier", "2026-12-18T10:00:00.000Z"],
    ]);
    expect(periodsOf({ from: "2026-12-24T12:00:00.000Z", to: WINDOW.to }).map(({ label }) => label)).toEqual(["in the window", "the 24 h before", "one week earlier"]);
  });

  it("writes the entity's and its neighbours' figures", async () => {
    const { section } = await read();
    expect(section("The entity")).toContain("Broker (SERVICE-75AECB6B33206781), type SERVICE; serviceType WEB_SERVICE");
    expect(section("Its figures")).toMatch(/in the window .*: requests 100; failed 25 \(25%\)\nthe 2 h before .*: requests 50; failed 25 \(50%\)/);
    expect(section("Its course in steps of 5m")).toContain("requests: 10:05 100");
    expect(section("Services it calls (1)")).toBe("callee 0 (SERVICE-0000000000000000): requests 100; failed 25 (25%) | before: requests 50; failed 25 (50%)");
    expect(section("Services that call it")).toBeUndefined();
    expect(section("Davis problems")).toBe("none");
  });

  it("does not offer a past to what was first monitored inside the window", async () => {
    const { section, asked } = await read({ firstSeen: "2026-12-25T11:00:00Z", calleeFirstSeen: "2026-12-25T11:30:00Z" });
    expect(section("The entity")).toContain("First monitored 2026-12-25T11:00Z: INSIDE the window");
    expect(section("Its figures")).toMatch(/\[monitored only from 2026-12-25T11:00Z\]: requests 100.*\nthe 2 h before .*: not monitored yet\none day earlier .*: not monitored yet/);
    expect(section("Services it calls")).toBe("callee 0 (SERVICE-0000000000000000): requests 100; failed 25 (25%) | first monitored 2026-12-25T11:30Z");
    expect(asked.filter((url) => url.searchParams.get("entitySelector") === `entityId("${ID}")` && url.pathname.endsWith("/query"))).toHaveLength(2);
  });

  it("lists a few neighbours and says how many it leaves out", async () => {
    const { section } = await read({ callees: 20 });
    expect(section("Services it calls (20)")!.split("\n")).toHaveLength(13);
    expect(section("Services it calls (20)")).toContain("8 more not listed");
  });

  it("names a part it could not read and keeps the rest", async () => {
    const { section } = await read({ fail: "/problems" });
    expect(section("Its figures")).toBeTruthy();
    expect(section("Could not be read here")).toContain("its problems: Managed API 403");
  });
});
