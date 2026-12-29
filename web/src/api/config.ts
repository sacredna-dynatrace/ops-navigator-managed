import { api } from "./client";

/** The last answer: a panel opened later shows its button at once, and none flashes up where the AI is hidden. */
let shown = false;
export const aiShownBefore = () => shown;

export const loadConfig = async () => {
  const config = await api.config();
  shown = !config.aiHidden;
  return config;
};
