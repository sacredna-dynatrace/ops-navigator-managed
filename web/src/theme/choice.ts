/**
 * Light, dark or the system's setting, chosen in the header and remembered in this browser.
 *
 * Strato has no prop for the theme: it reads the platform's preference once, and with "auto" follows the
 * `prefers-color-scheme` media query from then on. So runtime.ts answers "auto", and that one query is
 * answered here with the choice. Everything that asks Strato for the theme then changes at once, without
 * a reload that would close an open analysis.
 */
export type ThemeChoice = "system" | "light" | "dark";

const STORAGE_KEY = "ops-navigator:theme";
const QUERY = "(prefers-color-scheme: dark)";

const parse = (value: string | null): ThemeChoice => (value === "light" || value === "dark" ? value : "system");
const stored = (): ThemeChoice => { try { return parse(window.localStorage.getItem(STORAGE_KEY)); } catch { return "system"; } };

let choice: ThemeChoice = "system";
let systemQuery: MediaQueryList | null = null;
const isDark = () => (choice === "system" ? systemQuery?.matches ?? false : choice === "dark");

const answer = new EventTarget();
Object.defineProperties(answer, { matches: { get: isDark }, media: { value: QUERY }, onchange: { value: null, writable: true } });

const announce = () => {
  // The page's colours (dashboard.css) and Strato's, set here as well so the first paint is right.
  const theme = isDark() ? "dark" : "light";
  document.documentElement.dataset.opsTheme = theme;
  document.documentElement.dataset.theme = theme;
  answer.dispatchEvent(new Event("change"));
};

/** Call once, before anything from Strato renders. */
export const installTheme = () => {
  const original = window.matchMedia.bind(window);
  systemQuery = original(QUERY);
  choice = stored();
  window.matchMedia = (query) => (query === QUERY ? (answer as MediaQueryList) : original(query));
  systemQuery.addEventListener("change", announce);
  // Another tab of the app changed it (key is null when the storage was cleared).
  window.addEventListener("storage", (event) => {
    if (event.key === STORAGE_KEY || event.key === null) { choice = stored(); announce(); }
  });
  announce();
};

export const getThemeChoice = () => choice;

export const setThemeChoice = (next: ThemeChoice) => {
  choice = next;
  try { window.localStorage.setItem(STORAGE_KEY, next); } catch { /* the choice just is not remembered */ }
  announce();
};

export const subscribeTheme = (listener: () => void) => {
  answer.addEventListener("change", listener);
  return () => answer.removeEventListener("change", listener);
};
