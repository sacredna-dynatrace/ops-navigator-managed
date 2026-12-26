import { useCallback, useEffect, useState } from "react";
import { applyAiEvent, newExchange } from "@opsnav/shared/aiExchange";
import type { AiConversation, AiEvent, AiExchange, AnswerLanguage } from "@opsnav/shared/api-types";
import { api, ApiError } from "../api/client";

const POLL_MS = 3_000;

export type AnalysisOptions = { language: AnswerLanguage; timeZone: string };
/** What an analysis is about and how it is read and started. `key` tells one subject from another. */
export type AnalysisSource = {
  key: string;
  latest: () => Promise<{ conversation: AiConversation | null }>;
  start: (options: AnalysisOptions, onEvent: (event: AiEvent) => void) => Promise<void>;
};

type State = {
  /** `idle`: loaded and nothing running. `following`: a run this page does not stream, read by polling. */
  phase: "loading" | "idle" | "streaming" | "following";
  id: string | null;
  exchanges: AiExchange[];
  createdAt: string | null;
  /** The timeframe the analysis covers, when it has one of its own. */
  window: AiConversation["window"];
  costUsd: number;
  error: string | null;
  /** How the last run ended, when not simply with an answer. */
  notice: "cancelled" | "limited" | null;
};
const EMPTY: State = { phase: "loading", id: null, exchanges: [], createdAt: null, window: null, costUsd: 0, error: null, notice: null };

const fromConversation = (conversation: AiConversation): Partial<State> => ({
  phase: conversation.running ? "following" : "idle",
  id: conversation.id, exchanges: conversation.exchanges, createdAt: conversation.createdAt, window: conversation.window, costUsd: conversation.costUsd,
});
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

const afterEvent = (state: State, event: AiEvent): State => {
  switch (event.type) {
    case "conversation": return { ...state, id: event.id };
    case "error": return { ...state, error: event.message };
    case "done": return {
      ...state, phase: "idle", costUsd: state.costUsd + (event.costUsd ?? 0),
      notice: event.stopReason === "cancelled" ? "cancelled" : event.limited ? "limited" : null,
    };
    default: return { ...state, exchanges: [...state.exchanges.slice(0, -1), applyAiEvent(state.exchanges.at(-1)!, event)] };
  }
};

/**
 * The analysis of one subject: the last one of the past day if there is one, else a new one. A run
 * goes on at the server when the panel closes, so opening it again finds it, running or finished.
 */
export const useAnalysis = (source: AnalysisSource, options: AnalysisOptions) => {
  const [state, setState] = useState<State>(EMPTY);

  const stream = useCallback(async (start: (onEvent: (event: AiEvent) => void) => Promise<void>) => {
    let id: string | null = null;
    let done = false;
    try {
      await start((event) => {
        if (event.type === "conversation") id = event.id;
        if (event.type === "done") done = true;
        setState((current) => afterEvent(current, event));
      });
      // The stream closed early: the run may still go on, so look it up.
      if (!done) setState((current) => ({ ...current, phase: id ? "following" : "idle" }));
    } catch (error) {
      const running = error instanceof ApiError ? error.conversationId ?? null : id;
      setState((current) => (running ? { ...current, id: running, phase: "following" } : { ...current, phase: "idle", error: messageOf(error) }));
    }
  }, []);

  const { language, timeZone } = options;
  const analyze = useCallback(() => {
    setState({ ...EMPTY, phase: "streaming", exchanges: [newExchange(null)], createdAt: new Date().toISOString() });
    return stream((onEvent) => source.start({ language, timeZone }, onEvent));
  }, [language, source, stream, timeZone]);

  const { id } = state;
  const ask = useCallback((text: string) => {
    if (!id) return;
    setState((current) => ({ ...current, phase: "streaming", exchanges: [...current.exchanges, newExchange(text)], error: null, notice: null }));
    void stream((onEvent) => api.ask(id, text, onEvent));
  }, [id, stream]);

  const cancel = useCallback(() => {
    if (id) api.cancel(id).catch((error: unknown) => setState((current) => ({ ...current, error: messageOf(error) })));
  }, [id]);

  useEffect(() => {
    let live = true;
    source.latest().then(
      ({ conversation }) => { if (live) setState((current) => ({ ...current, phase: "idle", ...(conversation ? fromConversation(conversation) : {}) })); },
      (error: unknown) => { if (live) setState((current) => ({ ...current, phase: "idle", error: messageOf(error) })); },
    );
    return () => { live = false; };
  }, [source]);

  const following = state.phase === "following";
  useEffect(() => {
    if (!following || !id) return undefined;
    let live = true;
    let timer: number | undefined;
    const poll = () => api.conversation(id).then(
      (conversation) => {
        if (!live) return;
        setState((current) => ({ ...current, ...fromConversation(conversation) }));
        if (conversation.running) timer = window.setTimeout(poll, POLL_MS);
      },
      (error: unknown) => { if (live) setState((current) => ({ ...current, phase: "idle", error: messageOf(error) })); },
    );
    void poll();
    return () => { live = false; window.clearTimeout(timer); };
  }, [following, id]);

  return { ...state, busy: state.phase === "streaming" || following, analyze, ask, cancel };
};
