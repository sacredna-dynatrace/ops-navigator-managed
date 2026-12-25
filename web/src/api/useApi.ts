import { useCallback, useEffect, useState } from "react";

export type ApiState<T> = { data: T | null; error: string | null; isLoading: boolean; reload: () => void };

type Options = {
  /** Identifies the request: a new key loads again. Null loads nothing. */
  key?: string | null;
  /** Show the previous key's data while the next one loads. Off by default: another problem's details would be wrong. */
  keepPrevious?: boolean;
};

/** One BFF call, re-run when `key` changes and on reload(). A late answer to an earlier key is dropped. */
export const useApi = <T,>(load: () => Promise<T>, { key = "", keepPrevious = false }: Options = {}): ApiState<T> => {
  const [state, setState] = useState<{ key: string | null; run: string | null; data: T | null; error: string | null }>({ key: null, run: null, data: null, error: null });
  const [tick, setTick] = useState(0);
  const run = key === null ? null : `${tick}|${key}`;
  useEffect(() => {
    if (run === null) return undefined;
    let live = true;
    load().then(
      (data) => { if (live) setState({ key, run, data, error: null }); },
      (error: unknown) => { if (live) setState({ key, run, data: null, error: error instanceof Error ? error.message : String(error) }); },
    );
    return () => { live = false; };
    // `key` stands for everything `load` reads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [run]);
  const reload = useCallback(() => setTick((value) => value + 1), []);
  const current = key !== null && (keepPrevious || state.key === key);
  return { data: current ? state.data : null, error: current ? state.error : null, isLoading: run !== null && state.run !== run, reload };
};
