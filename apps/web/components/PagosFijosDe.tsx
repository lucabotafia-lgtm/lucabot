"use client";

import Link from "next/link";
import { apiMetas } from "@/lib/api.metas";
import { soles } from "@/lib/format";
import { Icono } from "./Icono";
import { useQuery } from "./useQuery";

/** Una sola línea dentro de la cuenta o tarjeta: cuántos pagos fijos salen de ahí. Al tocarla lleva a Pagos fijos, filtrado por esa cuenta. */
export function PagosFijosDe({ ids, tarjeta = false }: { ids: string[]; tarjeta?: boolean }) {
  const q = useQuery(() => apiMetas.compromisos(), []);
  if (!q.data) return null;
  const xs = q.data.items.filter((c) => c.account_id && ids.includes(c.account_id) && c.amount_cents > 0 && !c.paused);
  const mes = xs.reduce((s, c) => s + c.monthly_cents, 0), n = xs.length;
  const t = n === 0 ? "Sin pagos fijos" : tarjeta ? `${n} ${n === 1 ? "pago fijo va" : "pagos fijos van"} a esta tarjeta` : `${n} ${n === 1 ? "pago fijo sale" : "pagos fijos salen"} de aquí`;
  return (
    <Link href={`/compromisos?cuenta=${ids.join(",")}`} className="card pf-linea" style={{ margin: 0 }}>
      <span><Icono n="compromisos" size={16} style={{ marginRight: 8, verticalAlign: "-3px" }} />{t}</span>
      <span className="tnum" style={{ whiteSpace: "nowrap" }}>{mes > 0 && <><b>{soles(mes)}</b><small className="muted"> al mes</small></>} ›</span>
    </Link>
  );
}
