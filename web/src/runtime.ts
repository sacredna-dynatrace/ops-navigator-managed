import { installTheme } from "./theme/choice";

/**
 * What Strato asks the Dynatrace platform for, answered from the browser. Without it Strato falls
 * back to UTC - chart axes and timeframe presets then disagree with the local times in the lists -
 * and to a placeholder app name. Import before anything from Strato.
 */
const browser = Intl.DateTimeFormat().resolvedOptions();

Object.assign(globalThis, {
  dtRuntime: {
    userPreferences: {
      getTimezone: () => browser.timeZone,
      // The app ships no Strato translation files, so its own words stay English.
      getLanguage: () => "en",
      getRegionalFormat: () => browser.locale,
      // "auto" makes Strato follow the media query that theme/choice.ts answers.
      getTheme: () => "auto",
    },
    appEnvironment: {
      getAppId: () => "ops-navigator-managed",
      getAppName: () => "Ops Navigator",
    },
  },
});

installTheme();
