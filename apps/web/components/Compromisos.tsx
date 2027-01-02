"use client";

import { sym } from "@/lib/moneda";
import Link from "next/link";
import { Fragment, useState } from "react";
import { api } from "@/lib/api";
import { enDias, fechaCorta, soles } from "@/lib/format";
import type { Commitment } from "@/lib/types";
import { apiMetas, type Compromiso } from "@/lib/api.metas";
import { CompromisoEditor, PausaSheet, type EditTarget } from "@/app/calendario/CompromisoEditor";
import { Icono } from "@/components/Icono";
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
  const [abierto, setAbierto] = useState<string | null>(null); // celular: la fila tocada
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
  const pend = data.items.filter((k) => !k.paid && !k.on_card).sort((a, b) => (a.due_date < b.due_date ? -1 : 1));
  const pagados = data.items.filter((k) => k.paid && !k.on_card);
  const total = pend.reduce((s, k) => s + k.amount_cents, 0);
  // lo que se cobra en una tarjeta va en su propio bloque y se edita en Tarjetas › Cargos que vienen
  const deTarjeta = new Set(data.items.filter((k) => k.on_card).map((k) => k.id));
  const conPago = new Set((todos.data?.items ?? []).filter((c) => c.amount_cents === 0 && c.account_id).map((c) => c.account_id));
  const mios = (todos.data?.items ?? []).filter((c) => !deTarjeta.has(c.id) && !(c.amount_cents > 0 && c.account_id && conPago.has(c.account_id)));
  const tarjeta = data.items.filter((k) => !k.paid && k.on_card).sort((a, b) => (a.due_date < b.due_date ? -1 : 1));
  const esTarjeta = (k: Commitment) => k.account?.type === "credito" && !k.category && (byId(k.id)?.amount_cents ?? 1) === 0;
  const activos = mios.filter((c) => !c.paused);
  const pausados = mios.filter((c) => c.paused);
  const FREQ = { mensual: "mensual", semanal: "semanal", unico: "una vez" } as const;
  const clave = (k: Commitment) => `${k.id}-${k.due_date}`;
  const acciones = (k: Commitment, largo: boolean) => (
    <>
      {esTarjeta(k) ? <Link href="/tarjetas" className={`btn sm${largo ? "" : " ghost"}`}>Pagar</Link> : <button className={`btn sm${largo ? "" : " ghost"}`} onClick={() => setSel(k)}>Pagar</button>}
      <button className="btn sm ghost" aria-label={`Editar ${k.name}`} title="Editar (solo este · siguientes · todos)" onClick={() => setEditar({ t: byId(k.id) ?? { id: k.id, name: k.name, emoji: k.emoji, amount_cents: k.amount_cents, frequency: "unico", due_date: k.due_date, account_id: k.account?.id ?? null, category_id: k.category?.id ?? null }, period: k.due_date })}>{largo ? "Editar" : <Icono n="editar" size={15} />}</button>
      <button className="btn sm ghost" aria-label={`Pausar ${k.name}`} title="Pausar o terminar" onClick={() => setPausa(byId(k.id) ?? { id: k.id, name: k.name, emoji: k.emoji, amount_cents: k.amount_cents, frequency: "unico", paused: false, current_period: k.due_date })}>{largo ? "Pausar" : <Icono n="pausar" size={15} />}</button>
    </>
  );
  return (
    <div id="compromisos">
      <div className="row" style={{ border: 0, padding: "0 0 8px" }}>
        <span className="hint" style={{ margin: 0 }}>Lo que pagas sí o sí: alquiler, servicios, el pago de tu tarjeta. Se descuenta de tu Libre antes de gastar.</span>
        <button className="btn sm" onClick={() => setEditar("nuevo")} style={{ whiteSpace: "nowrap" }}>+ Agregar</button>
      </div>
      {pend.length === 0 ? (
        <Empty icono="compromisos" title="Nada pendiente de pagar" example={`Ej.: Alquiler ${sym()} 1,400 cada 21. Tócalo en “+ Agregar” o dile a LucaBot “compromiso alquiler 1400 el 21” y se descuenta de tu Libre.`} />
      ) : (
        <div className="card">
          <div className="row" style={{ border: 0, padding: "0 0 4px" }}><span className="lbl">Sale de tus cuentas · {pend.length}</span><b className="tnum">{soles(total)}</b></div>
          {pend.map((k) => (
            <Fragment key={`${k.id}-${k.due_date}`}>
            <div className="row cmp-fila" onClick={() => setAbierto(abierto === clave(k) ? null : clave(k))}>
              <span>{k.emoji} {k.name}<br /><small className="muted"><span className="cmp-pc">vence el {fechaCorta(k.due_date)}{byId(k.id)?.frequency ? ` · ${FREQ[byId(k.id)!.frequency]}` : ""}</span><span className="cmp-cel">{fechaCorta(k.due_date)} · {enDias(k.due_date)}</span></small></span>
              <span style={{ display: "flex", gap: 6, alignItems: "center" }}>
                <span className="amt neg">−{soles(k.amount_cents)}</span>
                <button type="button" className="cmp-toca" aria-expanded={abierto === clave(k)} aria-label={`Opciones de ${k.name}`} style={{ background: "none", border: 0, minWidth: 28, minHeight: 36, fontSize: 16 }}>{abierto === clave(k) ? "⌄" : "›"}</button>
                <span className="cmp-pc" style={{ display: "flex", gap: 6 }} onClick={(e) => e.stopPropagation()}>{acciones(k, false)}</span>
              </span>
            </div>
            {abierto === clave(k) && <div className="cmp-acc">{acciones(k, true)}</div>}
            {k.includes && k.includes.length > 0 && <details style={{ fontSize: 12.5, background: "var(--panel-2)", borderRadius: 10, padding: "4px 10px", margin: "2px 0 8px" }}><summary className="link" style={{ cursor: "pointer", minHeight: 24 }}>Qué incluye</summary>{k.includes.map((x) => <div key={x.label} className="muted" style={{ display: "flex", justifyContent: "space-between", gap: 12 }}><span>{x.label}</span><span className="tnum">{x.amount_cents < 0 ? "−" : ""}{soles(Math.abs(x.amount_cents))}</span></div>)}</details>}
            </Fragment>
          ))}
          <p className="hint">El total ya está descontado de tu Libre para gastar.<span className="cmp-pc"> El lápiz cambia el monto solo este mes, desde ahora o en todos; el otro botón pausa o termina.</span><span className="cmp-cel"> Toca un pago para pagarlo, editarlo o pausarlo.</span></p>
        </div>
      )}
      {tarjeta.length > 0 && (
        <div className="card" style={{ marginTop: 10 }}>
          <div className="row" style={{ border: 0, padding: "0 0 4px" }}><span className="lbl">Va a tus tarjetas · {tarjeta.length}</span><b className="tnum muted">{soles(tarjeta.reduce((s, k) => s + k.amount_cents, 0))}</b></div>
          {tarjeta.map((k) => (
            <div className="row muted" key={`${k.id}-${k.due_date}`}>
              <span>{k.emoji} {k.name}<br /><small>se cobra el {fechaCorta(k.due_date)} · {k.account?.name ?? "tarjeta"}</small></span>
              <span className="tnum">{soles(k.amount_cents)}</span>
            </div>
          ))}
          <p className="hint">No se resta de tu Libre: lo pagas junto con tu tarjeta. Para cambiarlos o pausarlos, entra a <Link href="/tarjetas" className="link">Tarjetas</Link>.</p>
        </div>
      )}
      {pagados.length > 0 && (
        <div className="card" style={{ marginTop: 10, opacity: 0.85 }}>
          <div className="lbl" style={{ marginBottom: 4 }}>Pagados este mes</div>
          {pagados.map((k) => <div className="row" key={`${k.id}-${k.due_date}`}><span><Icono n="hecho" size={15} style={{ marginRight: 5, color: "var(--ok)" }} />{k.emoji} {k.name} · {fechaCorta(k.due_date)}</span><span className="amt muted">{soles(k.amount_cents)}</span></div>)}
        </div>
      )}
      {todos.data && (activos.length > 0 || pausados.length > 0) && (
        <div className="card" style={{ marginTop: 10 }}>
          <div className="row" style={{ border: 0, padding: "0 0 4px" }}><span className="lbl" style={{ margin: 0 }}>Todos tus compromisos · {mios.length}</span><Link href="/calendario" className="link">Calendario ›</Link></div>
          {[...activos, ...pausados].map((c) => (
            <div className="row" key={c.id} style={{ opacity: c.paused ? 0.6 : 1 }}>
              <span>{c.emoji} {c.name}{c.paused ? <span className="chip c-warn" style={{ marginLeft: 6, fontSize: 10 }}>en pausa</span> : null}<br />
                <small className="muted">{c.frequency === "mensual" ? `cada ${c.due_day}` : c.frequency === "semanal" ? "semanal" : c.due_date ? `el ${fechaCorta(c.due_date)}` : "una vez"} · {c.amount_cents === 0 ? "lo que te toque pagar ese mes" : soles(c.amount_cents)}{c.frequency !== "unico" && c.amount_cents > 0 ? ` · ${soles(c.yearly_cents)} al año` : ""}{c.remaining ? ` · quedan ${c.remaining}` : ""}</small></span>
              <span style={{ display: "flex", gap: 6 }}>
                <button className="btn sm ghost" aria-label="Editar" onClick={() => setEditar({ t: c })}><Icono n="editar" size={15} /></button>
                <button className="btn sm ghost" aria-label={c.paused ? "Reanudar" : "Pausar"} onClick={() => setPausa(c)}><Icono n={c.paused ? "reanudar" : "pausar"} size={15} /></button>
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
