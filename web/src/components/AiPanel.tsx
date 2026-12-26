import React, { useState } from "react";
import { Button } from "@dynatrace/strato-components/buttons";
import { Markdown } from "@dynatrace/strato-components/content";
import { TextArea, ToggleButtonGroup } from "@dynatrace/strato-components/forms";
import { Sheet } from "@dynatrace/strato-components/overlays";
import type { AiExchange, AiStep, AnswerLanguage } from "@opsnav/shared/api-types";
import { api } from "../api/client";
import { useApi } from "../api/useApi";
import { useAnalysis, type AnalysisSource } from "../hooks/useAnalysis";
import { formatWhen } from "../pages/blastText";
import { paletteVars } from "../theme/colors";

const TOOL_LABELS: Record<string, string> = {
  get_blast_graph: "의존 관계",
  get_problem_details: "문제 상세",
  list_problems: "문제 목록",
  get_entity_details: "엔티티 상세",
  get_entity_relationships: "엔티티 관계",
  discover_entities: "엔티티 검색",
  query_metrics_data: "지표",
  get_metric_details: "지표 정의",
  list_available_metrics: "지표 검색",
  list_events: "이벤트 목록",
  get_event_details: "이벤트 상세",
  query_logs: "로그",
  list_security_problems: "취약점 목록",
  get_security_problem_details: "취약점 상세",
};
const toolLabel = (name: string) => { const short = name.replace(/^dynatrace_managed_/, ""); return TOOL_LABELS[short] ?? short; };

const LANGUAGE_KEY = "ops-navigator.answerLanguage";
const readLanguage = (): AnswerLanguage => { try { return window.localStorage.getItem(LANGUAGE_KEY) === "en" ? "en" : "ko"; } catch { return "ko"; } };
const storeLanguage = (language: AnswerLanguage) => { try { window.localStorage.setItem(LANGUAGE_KEY, language); } catch { /* not remembered */ } };

const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
const usd = (value: number) => `US$${value.toFixed(2)}`;

/** `title` is short, for the sheet's heading; `intro` says what an analysis does before there is one. Keep the object the same between renders. */
export type AnalysisSubject = AnalysisSource & { title: string; heading: string; meta: string; intro: string };

export const AiPanel = ({ subject, onClose }: { subject: AnalysisSubject; onClose: () => void }) => {
  const [language, setLanguage] = useState<AnswerLanguage>(readLanguage);
  const [question, setQuestion] = useState("");
  const analysis = useAnalysis(subject, { language, timeZone });
  const { phase, exchanges, busy, error, notice } = analysis;
  // Read again when a run starts or ends.
  const usage = useApi(api.aiUsage, { key: String(busy), keepPrevious: true });

  const send = () => {
    const text = question.trim();
    if (!text || busy) return;
    setQuestion("");
    analysis.ask(text);
  };

  return <Sheet title={`Claude 분석 · ${subject.title}`} show onDismiss={onClose} actions={<Button onClick={onClose}>닫기</Button>}>
    <div className="ai-panel" style={paletteVars as React.CSSProperties}>
      <div>
        <strong>{subject.heading}</strong>
        <p className="ai-meta">{subject.meta}{analysis.createdAt ? ` · 분석 시작 ${formatWhen(analysis.createdAt)}` : ""}{analysis.window ? ` · 분석한 구간 ${formatWhen(analysis.window.from)} ~ ${formatWhen(analysis.window.to)}` : ""}</p>
      </div>
      <div className="ai-toolbar">
        <ToggleButtonGroup value={language} onChange={(value) => { const next: AnswerLanguage = value === "en" ? "en" : "ko"; setLanguage(next); storeLanguage(next); }} aria-label="답변 언어">
          <ToggleButtonGroup.Item value="ko">한국어</ToggleButtonGroup.Item>
          <ToggleButtonGroup.Item value="en">English</ToggleButtonGroup.Item>
        </ToggleButtonGroup>
        {busy
          ? <Button onClick={analysis.cancel} disabled={!analysis.id}>중단</Button>
          : <Button variant="emphasized" onClick={() => void analysis.analyze()} disabled={phase === "loading"}>{exchanges.length > 0 ? "다시 분석" : "분석 시작"}</Button>}
      </div>
      {phase === "loading" && <p className="ai-meta">이전 분석을 찾는 중…</p>}
      {phase === "idle" && exchanges.length === 0 && !error && <p className="ai-meta">{subject.intro}</p>}
      {exchanges.map((exchange, index) => <Exchange key={index} exchange={exchange} running={busy && index === exchanges.length - 1} />)}
      {notice === "cancelled" && <p className="ai-meta">중단했습니다. 여기까지의 조회 결과를 바탕으로 이어서 질문할 수 있습니다.</p>}
      {notice === "limited" && <p className="ai-meta">조회 한도에 도달해, 그때까지 모은 근거로 답했습니다.</p>}
      {error && <p className="ai-error" role="alert">{error}</p>}
      {exchanges.length > 0 && <div className="ai-ask">
        <TextArea value={question} onChange={(value) => setQuestion(value ?? "")} placeholder="이어서 질문하기 (Ctrl+Enter로 보내기)" aria-label="이어서 질문하기" width="full" rows={3} maxLength={4000}
          onKeyDown={(event: React.KeyboardEvent) => { if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) { event.preventDefault(); send(); } }} />
        <Button onClick={send} disabled={busy || !analysis.id || !question.trim()}>질문 보내기</Button>
      </div>}
      <p className="ai-meta">
        {exchanges.length > 0 && !busy ? `이 대화 ${usd(analysis.costUsd)} · ` : ""}
        {usage.data ? `오늘 ${usage.data.today.runs}/${usage.data.today.maxRuns}건 · 이번 달 ${usd(usage.data.month.costUsd)} / ${usd(usage.data.month.maxUsd)}` : ""}
        {usage.data ? " · " : ""}AI 답변은 틀릴 수 있으니 근거를 확인하세요.
      </p>
    </div>
  </Sheet>;
};

/** An answer may quote a log line that an attacker wrote: an image in it must not make the browser call their server. */
const withoutImages = (markdown: string) => markdown.replaceAll("![", "!\u200B[");

const Exchange = ({ exchange: { question, steps, answer }, running }: { exchange: AiExchange; running: boolean }) => {
  const calls = steps.filter((step) => step.kind === "tool").length;
  return <section className="ai-exchange" aria-busy={running}>
    {question !== null && <p className="ai-question">{question}</p>}
    {(steps.length > 0 || running) && <details className={`ai-steps${answer ? " has-answer" : ""}`} open={running && !answer}>
      <summary>{running && !answer ? `조사 중… (조회 ${calls}건)` : `조사 과정 (조회 ${calls}건)`}</summary>
      <ol>{steps.map((step, index) => <Step key={index} step={step} />)}</ol>
    </details>}
    {answer && <Markdown>{withoutImages(answer)}</Markdown>}
  </section>;
};

const Step = ({ step }: { step: AiStep }) => step.kind === "note"
  ? <li>{step.text}</li>
  : <li className={step.ok === false ? "is-failed" : undefined}><b>{step.ok === null ? "…" : step.ok ? "✓" : "✕"} {toolLabel(step.name)}</b> <code>{step.summary}</code></li>;
