"use client";

import { useEffect, useState } from "react";
import { apiMetas, type Resumen } from "@/lib/api.metas";

/** Insignia corta para el menú Más ("3 activas", "S/ 1,400 este mes"). Las cuatro entradas comparten una sola llamada. */
export function MetasBadge({ k }: { k: keyof Omit<Resumen, "month"> }) {
  const [r, setR] = useState<Resumen | null>(null);
  useEffect(() => { let on = true; apiMetas.resumen().then((x) => { if (on) setR(x); }).catch(() => undefined); return () => { on = false; }; }, []);
  if (!r) return null;
  const alerta = (k === "calendario" && r.calendario.atrasados > 0) || (k === "tarjetas" && r.tarjetas.por_pagar_cents > 0);
  return <span className={`chip ${alerta ? "c-warn" : "c-line"} mt-badge`}>{r[k].label}</span>;
}
