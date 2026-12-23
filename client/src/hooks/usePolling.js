import { useEffect, useRef, useState, useCallback } from 'react';

// Runs `fn` immediately and then every `intervalMs`. Returns the latest
// data/error/loading and a manual `refetch`. Set intervalMs to 0/null to
// fetch once without polling. `deps` re-runs when they change.
export function usePolling(fn, intervalMs, { enabled = true, deps = [] } = {}) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const savedFn = useRef(fn);
  savedFn.current = fn;
  const sequence = useRef(0);
  const run = useCallback(async () => {
    const current = ++sequence.current;
    try {
      const d = await savedFn.current();
      if (current !== sequence.current) return;
      setData(d);
      setError(null);
    } catch (e) {
      if (current !== sequence.current) return;
      setError(e);
    } finally {
      if (current === sequence.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    run();
    if (!enabled || !intervalMs) return undefined;
    const id = setInterval(() => {
      if (alive) run();
    }, intervalMs);
    return () => {
      alive = false;
      sequence.current += 1;
      clearInterval(id);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, intervalMs, ...deps]);

  return { data, error, loading, refetch: run };
}
