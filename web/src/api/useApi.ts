import { useCallback, useEffect, useState } from "react";

export type ApiState<T> = { data: T | null; error: string | null; isLoading: boolean; reload: () => void };

/** One BFF call, re-run on reload(). */
export const useApi = <T,>(load: () => Promise<T>): ApiState<T> => {
  const [state, setState] = useState<{ data: T | null; error: string | null; isLoading: boolean }>({ data: null, error: null, isLoading: true });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    load().then(
      (data) => { if (live) setState({ data, error: null, isLoading: false }); },
      (error: unknown) => { if (live) setState({ data: null, error: error instanceof Error ? error.message : String(error), isLoading: false }); },
    );
    return () => { live = false; };
    // `load` is a stable module function at every call site.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tick]);
  const reload = useCallback(() => {
    setState((previous) => ({ ...previous, isLoading: true }));
    setTick((value) => value + 1);
  }, []);
  return { ...state, reload };
};
