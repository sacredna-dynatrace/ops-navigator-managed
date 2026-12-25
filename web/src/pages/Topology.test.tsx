import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { AppRoot } from "@dynatrace/strato-components/core";
import type { FlowService, ServiceFlowResponse } from "@opsnav/shared/api-types";
import { Topology } from "./Topology";

const service = (id: string, name: string, calls: string[], failureRate = 0): FlowService => ({
  id, name, type: "WEB_SERVICE", calls, tags: [], zones: [], health: { requests: 1200, failureRate, p50: 1000, p95: 20_000 }, link: `https://managed.example.com/${id}`,
});
const FLOW: ServiceFlowResponse = {
  from: "2026-12-25T11:00:00.000Z", to: "2026-12-25T13:00:00.000Z",
  services: [service("SERVICE-1", "Frontend", ["SERVICE-2"]), service("SERVICE-2", "Login", [], 80), service("SERVICE-3", "Batch", [])],
  apps: [{ id: "APPLICATION-1", name: "Shop", entries: ["SERVICE-1"], link: null }],
  problemIds: ["APPLICATION-1"], failed: [], truncated: [],
};
const stubApi = (flow: Partial<ServiceFlowResponse> | Response) => vi.stubGlobal("fetch", vi.fn(async (path: string) =>
  path.startsWith("/api/topology/flow?") ? (flow instanceof Response ? flow : Response.json({ ...FLOW, ...flow })) : Response.json({ zones: [], truncated: [] })));
const show = (url = "/topology") => render(<AppRoot><MemoryRouter initialEntries={[url]}><Topology /></MemoryRouter></AppRoot>);
/** The overview waits for a measured width, which jsdom does not give; "Fit to width" draws without one. */
const nodes = async () => {
  fireEvent.click((await screen.findAllByText("Fit to width"))[0]!);
  return [...document.querySelectorAll(".flow-node")].map((node) => node.querySelector(".flow-name")!.textContent);
};

beforeEach(() => window.localStorage.clear());
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("Topology", () => {
  it("draws applications and services, and marks the failing one", async () => {
    stubApi({});
    show();
    expect(await nodes()).toEqual(["Shop", "Frontend", "Login", "Batch"]);
    expect([...document.querySelectorAll(".flow-node.is-failing .flow-name")].map((name) => name.textContent)).toEqual(["Login"]);
  });

  it("shows a selected service's rate from the answer's own window, and who calls it", async () => {
    stubApi({});
    show();
    await nodes();
    fireEvent.click([...document.querySelectorAll(".flow-node")][2]!);
    const details = await screen.findByLabelText("Login details");
    // 1,200 requests over the two hours.
    expect(details.textContent).toContain("10.0/min · 80% failed");
    expect(details.textContent).toContain("Called by, in this flow (1)Frontend");
    expect(details.querySelector("a")?.getAttribute("href")).toBe("https://managed.example.com/SERVICE-2");
  });

  it("starts from the service in the address", async () => {
    stubApi({});
    show("/topology?service=SERVICE-2");
    expect(await nodes()).toEqual(["Login"]);
  });

  it("says which part is missing or cut", async () => {
    stubApi({ failed: [{ part: "Service health", message: "no metrics.read" }], truncated: [{ kind: "services", count: 5000, cap: 5000 }] });
    show();
    expect((await screen.findByRole("alert")).textContent).toContain("Service health: no metrics.read");
    expect(await screen.findByText(/services: first 5,000/)).toBeTruthy();
  });

  it("says so when the call graph cannot be read", async () => {
    stubApi(Response.json({ message: "entities unavailable" }, { status: 502 }));
    show();
    expect(await screen.findByText("The service call graph could not be read.")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain("entities unavailable");
  });
});
