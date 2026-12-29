import React from "react";
import { Button } from "@dynatrace/strato-components/buttons";
import { aiShownBefore, loadConfig } from "../api/config";
import { useApi } from "../api/useApi";

/** Starts an analysis. Disabled with the reason while the AI cannot run; absent when it is turned off. */
export const AnalyzeButton = ({ onClick }: { onClick: () => void }) => {
  const { data } = useApi(loadConfig);
  if (data ? data.aiHidden : !aiShownBefore()) return null;
  return <span title={data?.aiOffReason ?? undefined}><Button variant="emphasized" size="condensed" disabled={!data?.aiEnabled} onClick={onClick}>Claude로 분석</Button></span>;
};
