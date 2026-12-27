import React from "react";
import { afterEach, beforeEach, expect, it } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { AppRoot, useCurrentTheme } from "@dynatrace/strato-components/core";
import { installTheme, setThemeChoice } from "../theme/choice";
import { ThemeControl } from "./ThemeControl";

const KEY = "ops-navigator:theme";
const originalMatchMedia = window.matchMedia;
let system: EventTarget & { matches: boolean };

beforeEach(() => {
  window.localStorage.clear();
  system = Object.assign(new EventTarget(), { matches: false });
  window.matchMedia = (() => system) as unknown as typeof window.matchMedia;
});
afterEach(() => { cleanup(); window.matchMedia = originalMatchMedia; });

const Shown = () => <p data-testid="strato-theme">{useCurrentTheme()}</p>;
const start = () => {
  installTheme();
  render(<AppRoot><ThemeControl /><Shown /></AppRoot>);
};
const strato = () => screen.getByTestId("strato-theme").textContent;
const systemTurns = (dark: boolean) => act(() => { system.matches = dark; system.dispatchEvent(new Event("change")); });

it("follows the system until a theme is chosen, then keeps the choice", () => {
  start();
  expect(strato()).toBe("light");
  systemTurns(true);
  expect(strato()).toBe("dark");

  act(() => setThemeChoice("light"));
  expect(strato()).toBe("light");
  expect(document.documentElement.dataset).toMatchObject({ theme: "light", opsTheme: "light" });
  expect(window.localStorage.getItem(KEY)).toBe("light");
  systemTurns(false);
  systemTurns(true);
  expect(strato()).toBe("light");

  act(() => setThemeChoice("system"));
  expect(strato()).toBe("dark");
});

it("starts with the remembered theme and shows it in the control", () => {
  window.localStorage.setItem(KEY, "dark");
  start();
  expect(strato()).toBe("dark");
  expect(screen.getAllByText("Dark").length).toBeGreaterThan(0);
  expect(screen.queryByText("System")).toBeNull();
});

it("takes over a choice made in another tab", () => {
  start();
  act(() => { window.localStorage.setItem(KEY, "dark"); window.dispatchEvent(new StorageEvent("storage", { key: KEY })); });
  expect(strato()).toBe("dark");
});
