import React, { useMemo, useState } from "react";
import { Button } from "@dynatrace/strato-components/buttons";
import type { SecFinding } from "@opsnav/shared/security";
import { api } from "../api/client";
import { useApi } from "../api/useApi";
import { AiPanel, type AnalysisSubject } from "./AiPanel";
import { formatWhen } from "../pages/blastText";

type SignalAnalyzeProps = { finding: SecFinding; window: { from: string; to: string } };

const INTRO = {
  signal: "Claude가 같은 출발지의 다른 요청, 로그온 성공 여부, 그 뒤에 이어진 일을 조회해 실제로 성공했는지, 막혔는지, 오탐인지 판단합니다.",
  lifecycle: "Claude가 이 버전을 쓰는 서비스와 외부 노출을 조회해 얼마나 급한지, 어떤 순서로 올릴지 제안합니다.",
};

/** The button in a finding's details that asks Claude about it, over the timeframe it was found in. */
export const SignalAnalyze = ({ finding, window }: SignalAnalyzeProps) => {
  const config = useApi(api.config);
  /** Kept as it was on the click: a refresh moves the timeframe on under an open panel. */
  const [asked, setAsked] = useState<SignalAnalyzeProps | null>(null);
  const subject = useMemo<AnalysisSubject | null>(() => asked && {
    key: asked.finding.key, title: asked.finding.subject, heading: `${asked.finding.title} · ${asked.finding.subject}`,
    meta: asked.finding.lifecycle ? "지금 실행 중인 S/W (최근 30분)" : `화면 구간 ${formatWhen(asked.window.from)} ~ ${formatWhen(asked.window.to)}`,
    intro: `${INTRO[asked.finding.lifecycle ? "lifecycle" : "signal"]} 보통 1~3분 걸립니다. 패널을 닫아도 분석은 계속됩니다. 처리 상태는 제안만 하고 바꾸지 않습니다.`,
    latest: () => api.latestSignalAnalysis(asked.finding.key),
    start: (options, onEvent) => api.analyzeSignal(asked.finding.key, { ...options, from: asked.window.from, to: asked.window.to }, onEvent),
  }, [asked]);
  return <div className="flow-restart">
    <span title={config.data?.aiOffReason ?? undefined}><Button variant="emphasized" size="condensed" disabled={!config.data?.aiEnabled} onClick={() => setAsked({ finding, window })}>Claude로 분석</Button></span>
    {subject && <AiPanel key={subject.key} subject={subject} onClose={() => setAsked(null)} />}
  </div>;
};
