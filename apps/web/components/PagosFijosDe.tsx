"use client";

import Link from "next/link";
import { useState } from "react";
import { CompromisoEditor, type EditTarget } from "@/app/calendario/CompromisoEditor";
import { apiMetas } from "@/lib/api.metas";
import { fechaCorta, soles } from "@/lib/format";
import { useQuery } from "./useQuery";

/** Los pagos fijos que salen de una cuenta o tarjeta, con su botón para agregar otro ahí mismo */
export function PagosFijosDe({ ids, cuenta, onDone }: { ids: string[]; cuenta?: string; onDone: (m: string) => void }) {
  const q = useQuery(() => apiMetas.compromisos(), []);
  const [editar, setEditar] = useState<EditTarget | "nuevo" | null>(null);
  const xs = (q.data?.items ?? []).filter((c) => c.account_id && ids.includes(c.account_id) && c.amount_cents > 0);
  const mes = xs.filter((c) => !c.paused).reduce((s, c) => s + c.monthly_cents, 0);
  return (
    <div className="card" style={{ padding: "10px 14px 12px" }}>
      <div className="row" style={{ border: 0, padding: 0 }}><span className="lbl">Pagos fijos de aquí</span>{mes > 0 && <b className="tnum">{soles(mes)} al mes</b>}</div>
      {xs.map((c) => (
        <button key={c.id} className="row bl-fila" onClick={() => setEditar(c)} style={{ opacity: c.paused ? 0.6 : 1 }}>
          <span>{c.emoji} {c.name}<br /><small className="muted">{c.paused ? "en pausa" : c.frequency === "mensual" ? `cada ${c.due_day}` : c.frequency === "semanal" ? "cada semana" : c.due_date ? `${c.frequency === "anual" ? "cada año, el" : "el"} ${fechaCorta(c.due_date)}` : ""}</small></span>
          <span className="amt">{soles(c.amount_cents)} ›</span>
        </button>
      ))}
      {q.data && xs.length === 0 && <p className="hint" style={{ margin: "2px 0 0" }}>Alquiler, teléfono, membresías o comisiones que salen de esta cuenta.</p>}
      <div style={{ display: "flex", gap: 8, alignItems: "center", justifyContent: "space-between", marginTop: 8 }}>
        <button className="btn sm ghost" onClick={() => setEditar("nuevo")}>+ Pago fijo</button>
        <Link href="/compromisos" className="link">Ver todos ›</Link>
      </div>
      <CompromisoEditor open={editar !== null} target={editar === "nuevo" ? null : editar} cuenta={cuenta} onClose={() => setEditar(null)} onDone={(m) => { setEditar(null); apiMetas.invalidate(); void q.refetch(); onDone(m); }} />
    </div>
  );
}

/** Línea de Presupuestos: cuánto se va en pagos fijos cada mes */
export function PagosFijosLinea() {
  const q = useQuery(() => apiMetas.compromisos(), []);
  const r = useQuery(() => apiMetas.recurrentes(), []);
  const credito = new Set((r.data?.items ?? []).filter((c) => c.account?.type === "credito").map((c) => c.id));
  const xs = (q.data?.items ?? []).filter((c) => !c.paused && c.amount_cents > 0 && c.monthly_cents > 0);
  if (!q.data || !r.data) return null;
  const tarjeta = xs.filter((c) => credito.has(c.id)).reduce((s, c) => s + c.monthly_cents, 0), total = xs.reduce((s, c) => s + c.monthly_cents, 0);
  return (
    <Link href="/compromisos" className="card pf-linea">
      <span><b>Tus pagos fijos</b><br /><small className="muted">{total > 0 ? `${soles(total - tarjeta)} de tus cuentas · ${soles(tarjeta)} con tarjeta` : "Alquiler, servicios y membresías. Agrégalos aquí."}</small></span>
      <span style={{ whiteSpace: "nowrap" }}>{total > 0 && <><b className="tnum">{soles(total)}</b><small className="muted"> al mes</small></>} ›</span>
    </Link>
  );
}
