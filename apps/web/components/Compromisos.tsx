"use client";

import { sym } from "@/lib/moneda";
import Link from "next/link";
import { useState } from "react";
import { api } from "@/lib/api";
import { fechaCorta, soles } from "@/lib/format";
import type { Commitment } from "@/lib/types";
import { apiMetas, type Compromiso } from "@/lib/api.metas";
import { CompromisoEditor, PausaSheet, type EditTarget } from "@/app/calendario/CompromisoEditor";
import { useQuery } from "@/components/useQuery";
import { Sheet } from "@/components/Sheet";
import { Empty, ErrorCard, SkCard, Toast, useToast } from "@/components/ui";

/** Lista de compromisos: la usan /compromisos (menú de la web) y Más (celular) */
export function Compromisos() {
  const { data, loading, error, refetch, setData } = useQuery(() => api.commitments(), []);
  const todos = useQuery(() => apiMetas.compromisos(), []);
  const [sel, setSel] = useState<Commitment | null>(null);
  const [editar, setEditar] = useState<{ t: EditTarget | null; period?: string } | "nuevo" | null>(null);
  const [pausa, setPausa] = useState<EditTarget | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, show] = useToast();
  const refreshAll = () => { apiMetas.invalidate(); void refetch(); void todos.refetch(); };
  const byId = (id: string): Compromiso | undefined => todos.data?.items.find((c) => c.id === id);
  async function pagar() {
    if (!sel) return;
    setBusy(true);
    try {
      await api.payCommitment(sel.id, sel.due_date);
      show(`Pagado: ${sel.name} · ${soles(sel.amount_cents)}. Ya no descuenta de tu Libre.`);
      setData((d) => d ? { items: d.items.map((k) => (k.id === sel.id && k.due_date === sel.due_date ? { ...k, paid: true } : k)) } : d);
      setSel(null);
      void refetch();
    } catch (e) { show(e instanceof Error ? e.message : "No se pudo registrar"); }
    finally { setBusy(false); }
  }
  if (error) return <ErrorCard msg={error} retry={refetch} />;
  if (loading || !data) return <SkCard lines={4} />;
  const pend = data.items.filter((k) => !k.paid).sort((a, b) => (a.due_date < b.due_date ? -1 : 1));
  const pagados = data.items.filter((k) => k.paid);
  const total = pend.filter((k) => !k.on_card).reduce((s, k) => s + k.amount_cents, 0);
  const enTarjeta = pend.filter((k) => k.on_card).reduce((s, k) => s + k.amount_cents, 0);
  const esTarjeta = (k: Commitment) => k.account?.type === "credito" && !k.category && (byId(k.id)?.amount_cents ?? 1) === 0;
  const activos = (todos.data?.items ?? []).filter((c) => !c.paused);
  const pausados = (todos.data?.items ?? []).filter((c) => c.paused);
  const FREQ = { mensual: "mensual", semanal: "semanal", unico: "una vez" } as const;
  return (
    <div id="compromisos">
      <div className="row" style={{ border: 0, padding: "0 0 8px" }}>
        <span className="hint" style={{ margin: 0 }}>Lo que pagas sí o sí: alquiler, suscripciones, cuotas. Se descuenta de tu Libre antes de gastar.</span>
        <button className="btn sm" onClick={() => setEditar("nuevo")}>+ Compromiso</button>
      </div>
      {pend.length === 0 ? (
        <Empty emoji="🧾" title="Nada pendiente de pagar" example={`Ej.: Alquiler ${sym()} 1,400 cada 21. Tócalo en “+ Compromiso” o dile a LucaBot “compromiso alquiler 1400 el 21” y se descuenta de tu Libre.`} />
      ) : (
        <div className="card">
          <div className="row" style={{ border: 0, padding: "0 0 4px" }}><span className="lbl">Pendientes · {pend.length}</span><b className="tnum">{soles(total)}</b></div>
          {pend.map((k) => (
            <div className="row" key={`${k.id}-${k.due_date}`}>
              <span>{k.emoji} {k.name}<br /><small className="muted">vence el {fechaCorta(k.due_date)}{byId(k.id)?.frequency ? ` · ${FREQ[byId(k.id)!.frequency]}` : ""}{k.on_card ? ` · va a ${k.account?.name ?? "tu tarjeta"}` : ""}</small></span>
              <span style={{ display: "flex", gap: 6, alignItems: "center" }}>
                <span className={`amt ${k.on_card ? "muted" : "neg"}`}>−{soles(k.amount_cents)}</span>
                {esTarjeta(k) ? <Link href="/tarjetas" className="btn sm ghost">Pagar</Link> : <button className="btn sm ghost" onClick={() => setSel(k)}>Pagar</button>}
                <button className="btn sm ghost" aria-label="Editar" title="Editar (solo este · siguientes · todos)" onClick={() => setEditar({ t: byId(k.id) ?? { id: k.id, name: k.name, emoji: k.emoji, amount_cents: k.amount_cents, frequency: "unico", due_date: k.due_date, account_id: k.account?.id ?? null, category_id: k.category?.id ?? null }, period: k.due_date })}>✏️</button>
                <button className="btn sm ghost" aria-label="Pausar" title="Pausar o terminar" onClick={() => setPausa(byId(k.id) ?? { id: k.id, name: k.name, emoji: k.emoji, amount_cents: k.amount_cents, frequency: "unico", paused: false, current_period: k.due_date })}>⏸</button>
              </span>
            </div>
          ))}
          <p className="hint">El total ya está descontado de tu Libre para gastar.{enTarjeta > 0 ? ` Lo que va a tu tarjeta (${soles(enTarjeta)}) no suma aquí: lo pagas junto con ella.` : ""} ✏️ cambia el monto solo este mes, desde ahora o en todos; ⏸ pausa o termina.</p>
        </div>
      )}
      {pagados.length > 0 && (
        <div className="card" style={{ marginTop: 10, opacity: 0.85 }}>
          <div className="lbl" style={{ marginBottom: 4 }}>Pagados este mes</div>
          {pagados.map((k) => <div className="row" key={`${k.id}-${k.due_date}`}><span>✅ {k.emoji} {k.name} · {fechaCorta(k.due_date)}</span><span className="amt muted">{soles(k.amount_cents)}</span></div>)}
        </div>
      )}
      {todos.data && (activos.length > 0 || pausados.length > 0) && (
        <div className="card" style={{ marginTop: 10 }}>
          <div className="row" style={{ border: 0, padding: "0 0 4px" }}><span className="lbl" style={{ margin: 0 }}>Todos tus compromisos · {todos.data.items.length}</span><Link href="/calendario" className="link">Calendario ›</Link></div>
          {[...activos, ...pausados].map((c) => (
            <div className="row" key={c.id} style={{ opacity: c.paused ? 0.6 : 1 }}>
              <span>{c.emoji} {c.name}{c.paused ? <span className="chip c-warn" style={{ marginLeft: 6, fontSize: 10 }}>en pausa</span> : null}<br />
                <small className="muted">{c.frequency === "mensual" ? `cada ${c.due_day}` : c.frequency === "semanal" ? "semanal" : c.due_date ? `el ${fechaCorta(c.due_date)}` : "una vez"} · {c.amount_cents === 0 ? "lo que te toque pagar ese mes" : soles(c.amount_cents)}{c.frequency !== "unico" && c.amount_cents > 0 ? ` · ${soles(c.yearly_cents)} al año` : ""}{c.remaining ? ` · quedan ${c.remaining}` : ""}</small></span>
              <span style={{ display: "flex", gap: 6 }}>
                <button className="btn sm ghost" aria-label="Editar" onClick={() => setEditar({ t: c })}>✏️</button>
                <button className="btn sm ghost" aria-label={c.paused ? "Reanudar" : "Pausar"} onClick={() => setPausa(c)}>{c.paused ? "▶" : "⏸"}</button>
              </span>
            </div>
          ))}
          <p className="hint">Los recurrentes con su estimado anual también están en Calendario › Suscripciones y recurrentes.</p>
        </div>
      )}
      <Sheet open={!!sel} onClose={() => setSel(null)} title="Registrar pago">
        {sel && (
          <>
            <div className="card" style={{ textAlign: "center" }}>
              <div style={{ fontSize: 30 }}>{sel.emoji}</div>
              <b>{sel.name}</b>
              <div className="kpi" style={{ fontSize: 28, marginTop: 4 }}>{soles(sel.amount_cents)}</div>
              <small className="muted">vence el {fechaCorta(sel.due_date)} · se registra como {sel.account?.type === "credito" && !sel.category ? "pago de tarjeta" : "gasto"}{sel.account ? ` desde ${sel.account.name}` : ""}</small>
            </div>
            <button className="btn block" style={{ marginTop: 12 }} onClick={pagar} disabled={busy}>{busy ? "Registrando…" : "✅ Sí, ya lo pagué"}</button>
            <button className="btn block ghost" style={{ marginTop: 8 }} onClick={() => setSel(null)}>Todavía no</button>
          </>
        )}
      </Sheet>
      <CompromisoEditor open={editar !== null} target={editar && editar !== "nuevo" ? editar.t : null} period={editar && editar !== "nuevo" ? editar.period : undefined} onClose={() => setEditar(null)} onDone={(m) => { setEditar(null); show(m); refreshAll(); }} />
      <PausaSheet target={pausa} onClose={() => setPausa(null)} onDone={(m) => { setPausa(null); show(m); refreshAll(); }} />
      <Toast msg={toast} />
    </div>
  );
}
