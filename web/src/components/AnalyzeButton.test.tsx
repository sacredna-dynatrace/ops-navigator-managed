import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { AppRoot } from "@dynatrace/strato-components/core";
import { AnalyzeButton } from "./AnalyzeButton";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const show = (config: { aiEnabled: boolean; aiHidden: boolean; aiOffReason: string | null }) => {
  const fetch = vi.fn(async () => Response.json(config));
  vi.stubGlobal("fetch", fetch);
  render(<AppRoot><AnalyzeButton onClick={() => {}} /></AppRoot>);
  return fetch;
};
const button = () => screen.queryByRole("button", { name: "Claude로 분석" });

describe("AnalyzeButton", () => {
  it("is not there when the configuration turned the AI off", async () => {
    const fetch = show({ aiEnabled: false, aiHidden: true, aiOffReason: "off" });
    expect(button()).toBeNull();
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    await new Promise((resolve) => { setTimeout(resolve, 20); });
    expect(button()).toBeNull();
  });

  it("stays, disabled and with the reason, when the AI is wanted but cannot run", async () => {
    show({ aiEnabled: false, aiHidden: false, aiOffReason: "no key" });
    await waitFor(() => expect(button()).toBeTruthy());
    expect(button()!.hasAttribute("disabled")).toBe(true);
    expect(screen.getByTitle("no key")).toBeTruthy();
  });

  it("can be pressed when the AI is ready", async () => {
    show({ aiEnabled: true, aiHidden: false, aiOffReason: null });
    await waitFor(() => expect(button()?.hasAttribute("disabled")).toBe(false));
  });
});
