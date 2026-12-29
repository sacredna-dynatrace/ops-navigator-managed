import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AppRoot } from "@dynatrace/strato-components/core";
import { AiSwitch } from "./AiSwitch";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const show = (setting: { on: boolean; locked: boolean }, answer = () => Response.json({})) => {
  const fetch = vi.fn(async (_url: string, _init?: RequestInit) => answer());
  const onChanged = vi.fn();
  vi.stubGlobal("fetch", fetch);
  render(<AppRoot><AiSwitch setting={{ ...setting, by: null, at: null }} onChanged={onChanged} /></AppRoot>);
  return { fetch, onChanged, control: screen.getByRole<HTMLInputElement>("switch", { name: "AI 기능 사용" }) };
};

describe("AiSwitch", () => {
  it("tells the server to turn the AI off, then has the page read the setting again", async () => {
    const { fetch, onChanged, control } = show({ on: true, locked: false });
    fireEvent.click(control);
    await waitFor(() => expect(onChanged).toHaveBeenCalledOnce());
    expect(fetch.mock.calls[0]![0]).toBe("/api/settings/ai");
    expect(JSON.parse(String(fetch.mock.calls[0]![1]!.body))).toEqual({ enabled: false });
  });

  it("says so when the change failed", async () => {
    const { onChanged, control } = show({ on: true, locked: false }, () => new Response("{}", { status: 500 }));
    fireEvent.click(control);
    expect((await screen.findByRole("alert")).textContent).toContain("바꾸지 못했습니다: HTTP 500");
    expect(onChanged).not.toHaveBeenCalled();
  });

  it("cannot be used where the configuration file turned the AI off", () => {
    const { control } = show({ on: false, locked: true });
    expect(control.disabled).toBe(true);
    expect(screen.getByText(/설정 파일/)).toBeTruthy();
  });
});
