import React from "react";
import { Button } from "@dynatrace/strato-components/buttons";
import { api } from "../api/client";
import { useApi } from "../api/useApi";

/** The last answer: a panel opened later shows its button at once, and none flashes up where the AI is hidden. */
let shownBefore = false;
const loadConfig = async () => {
  const config = await api.config();
  shownBefore = !config.aiHidden;
  return config;
};

/** Starts an analysis. Disabled with the reason while the AI cannot run; absent when the configuration turned it off. */
export const AnalyzeButton = ({ onClick }: { onClick: () => void }) => {
  const { data } = useApi(loadConfig);
  if (data ? data.aiHidden : !shownBefore) return null;
  return <span title={data?.aiOffReason ?? undefined}><Button variant="emphasized" size="condensed" disabled={!data?.aiEnabled} onClick={onClick}>Claude로 분석</Button></span>;
};
