import React, { useMemo, useState } from "react";
import { Button } from "@dynatrace/strato-components/buttons";
import { api } from "../api/client";
import { useApi } from "../api/useApi";
import { AiPanel, type AnalysisSubject } from "./AiPanel";
import { formatWhen } from "../pages/blastText";

type NodeAnalyzeProps = {
  id: string;
  name: string;
  /** What it is, in the words of the details panel. */
  kind: string;
  /** The timeframe on the screen. */
  window: { from: string; to: string };
  /** The rule that draws it red; null when it is not red. */
  flag: string | null;
};

/** The button in a details panel that asks Claude about the entity, over the timeframe on the screen. */
export const NodeAnalyze = ({ id, name, kind, window, flag }: NodeAnalyzeProps) => {
  const config = useApi(api.config);
  /** Kept as it was on the click: a refresh moves the timeframe on under an open panel. */
  const [asked, setAsked] = useState<NodeAnalyzeProps | null>(null);
  const subject = useMemo<AnalysisSubject | null>(() => asked && {
    key: asked.id, title: asked.name, heading: asked.name,
    meta: `${asked.kind} · 화면 구간 ${formatWhen(asked.window.from)} ~ ${formatWhen(asked.window.to)}`,
    intro: "Claude가 이 대상의 지표를 이전 기간, 주변 서비스, 서버와 비교하고 이벤트와 문제를 조회해 원인을 찾습니다. 보통 1~3분 걸립니다. 패널을 닫아도 분석은 계속됩니다.",
    latest: () => api.latestNodeAnalysis(asked.id),
    start: (options, onEvent) => api.analyzeNode(asked.id, { ...options, ...asked.window, flag: asked.flag }, onEvent),
  }, [asked]);
  return <div className="flow-restart">
    <span title={config.data?.aiOffReason ?? undefined}><Button variant="emphasized" size="condensed" disabled={!config.data?.aiEnabled} onClick={() => setAsked({ id, name, kind, window, flag })}>Claude로 분석</Button></span>
    {subject && <AiPanel key={subject.key} subject={subject} onClose={() => setAsked(null)} />}
  </div>;
};
