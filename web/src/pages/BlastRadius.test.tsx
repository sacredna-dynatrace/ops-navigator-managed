import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { AppRoot } from "@dynatrace/strato-components/core";
import type { BlastGraph, ProblemDetail } from "@opsnav/shared/api-types";
import type { Problem } from "@opsnav/shared/problem";
import { BlastRadius } from "./BlastRadius";

const problem = (number: number, name: string): Problem => {
  const entity = { id: `APPLICATION-${number}`, name, link: `https://managed.example.com/${number}` };
  return {
    problemId: `${number}_1V2`, displayId: `P-${number}`, title: `Problem ${number}`, category: "ERROR", impactLevel: "APPLICATION", active: false,
    start: new Date(Date.now() - number * 3_600_000).toISOString(), end: new Date(Date.now() - number * 3_600_000 + 300_000).toISOString(),
    rootCause: null, affected: [entity], origin: "self", originEntity: entity, link: "https://managed.example.com/p",
  };
};
const PROBLEMS = [problem(1, "Shop"), problem(2, "Booking")];

const stubApi = (fail?: string) => vi.stubGlobal("fetch", vi.fn(async (path: string) => {
  if (fail && path.endsWith(fail)) return Response.json({ message: "entities unavailable" }, { status: 502 });
  const found = PROBLEMS.find((item) => path.includes(item.problemId));
  if (found && path.endsWith("/graph")) {
    return Response.json({
      direction: "callees", hidden: [0, 0], affectedShown: 0, exposedShown: 1, downstreamShown: 1, shared: [], truncated: [],
      nodes: [
        { id: found.originEntity!.id, name: found.originEntity!.name, kind: "root", ring: 0, parent: null, affected: true, relation: "affected", link: null },
        { id: "SERVICE-1", name: `${found.originEntity!.name}-api`, kind: "service", ring: 1, parent: found.originEntity!.id, affected: false, relation: "calls", downstream: true, link: null },
      ],
    } satisfies BlastGraph);
  }
  if (found) return Response.json({ problem: found, users: 106, evidence: [], comments: [] } satisfies ProblemDetail);
  if (path.startsWith("/api/blast/problems?")) return Response.json({ problems: PROBLEMS, truncated: [] });
  return Response.json({ zones: [], tags: [], truncated: [] });
}));
const show = (url = "/blast-radius") => render(<AppRoot><MemoryRouter initialEntries={[url]}><BlastRadius /></MemoryRouter></AppRoot>);

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("BlastRadius", () => {
  it("opens the newest problem and follows the selection", async () => {
    stubApi();
    show();
    expect(await screen.findByText("Shop-api")).toBeTruthy();
    expect(await screen.findByText("106 users")).toBeTruthy();
    fireEvent.click(screen.getByText("Problem 2"));
    expect(await screen.findByText("Booking-api")).toBeTruthy();
    expect(screen.queryByText("Shop-api")).toBeNull();
  });

  it("says so when nothing is connected to the origin", async () => {
    stubApi();
    const stub = globalThis.fetch;
    vi.stubGlobal("fetch", async (path: string) => {
      const response = await stub(path);
      if (!path.endsWith("/graph")) return response;
      const graph = await response.json() as BlastGraph;
      return Response.json({ ...graph, nodes: graph.nodes.slice(0, 1) });
    });
    show();
    expect(await screen.findByText(/연결된 서비스를 찾지 못했습니다/)).toBeTruthy();
  });

  it("opens on the problem in the address", async () => {
    stubApi();
    show("/blast-radius?problem=P-2");
    expect(await screen.findByText("Booking-api")).toBeTruthy();
  });

  it("keeps the list and details when only the graph fails", async () => {
    stubApi("/graph");
    show();
    expect(await screen.findByText("entities unavailable")).toBeTruthy();
    expect(await screen.findByText("106 users")).toBeTruthy();
    expect(screen.getByText("Problem 2")).toBeTruthy();
  });
});
