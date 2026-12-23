/**
 * Step 0-2 gate, automated part: the Strato pieces render outside AppEngine without throwing.
 * The visual part (themes, fonts, overlays) is checked by hand on /poc with `npm run dev`.
 */
import React from "react";
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { AppRoot } from "@dynatrace/strato-components/core";
import { StratoPoc } from "./StratoPoc";

describe("StratoPoc", () => {
  it("renders Strato components outside AppEngine", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => new Response(JSON.stringify(
      url.includes("health")
        ? { version: "t", managed: { state: "ok", detail: "ok" }, mcp: { state: "off", detail: "off" }, anthropic: { state: "off", detail: "off" } }
        : { zones: [{ id: "z1", name: "Payments" }], truncated: [] },
    ), { status: 200 })));
    render(
      <AppRoot>
        <MemoryRouter>
          <StratoPoc />
        </MemoryRouter>
      </AppRoot>,
    );
    expect(screen.getByText("연결 상태 · Strato PoC")).toBeTruthy();
    expect(await screen.findByText("Managed API")).toBeTruthy();
    // DataTable virtualises its rows and jsdom has no layout, so only the header is checked here.
    expect(screen.getByText("Management Zone")).toBeTruthy();
  });
});
