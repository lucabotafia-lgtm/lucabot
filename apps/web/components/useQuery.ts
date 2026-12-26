"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/** Mini hook de datos: carga, error, refetch y actualización optimista. */
export function useQuery<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const n = useRef(0);
  const run = useCallback(async (silent = false) => {
    const id = ++n.current;
    if (!silent) setLoading(true);
    setError(null);
    try {
      const r = await fn();
      if (id === n.current) setData(r);
    } catch (e) {
      if (id === n.current) setError(e instanceof Error ? e.message : "Algo falló");
    } finally {
      if (id === n.current) setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => { void run(); }, [run]);
  return { data, error, loading, refetch: () => run(true), setData };
}
