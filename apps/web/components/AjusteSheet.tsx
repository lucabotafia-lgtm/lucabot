"use client";
// Un ajuste de saldo: cuánto fue, cuánto falta explicar, "ya sé qué fue" y quitarlo. No es gasto ni ingreso.
import { Icono } from "@/components/Icono";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { apiCuentas, type Ajuste } from "@/lib/api.cuentas";
import { symDe } from "@/lib/moneda";
import { dolares, etiquetaDia, hora, soles } from "@/lib/format";
import { hoy } from "@/lib/api";
import { useQuery } from "@/components/useQuery";
import { Sheet } from "@/components/Sheet";

const plata = (c: number, cur: string) => (cur === "USD" ? dolares(Math.abs(c)) : soles(Math.abs(c)));
export const montoAjuste = (a: Ajuste) => `${a.diff_cents < 0 ? "−" : "+"}${plata(a.diff_cents, a.currency)}`;
export const estadoAjuste = (a: Ajuste) => (a.removed_at ? `quitado ${etiquetaDia(a.removed_at, hoy()).toLowerCase()}` : a.pending_cents === 0 ? `explicado${a.explained_at ? ` ${etiquetaDia(a.explained_at, hoy()).toLowerCase()}` : ""} ✓` : a.explained_cents ? `falta explicar ${plata(a.pending_cents, a.currency)}` : "falta explicar");

/** Fila gris para la lista de Transacciones y el historial de la cuenta */
export function FilaAjuste({ a, onClick, conDia }: { a: Ajuste; onClick: () => void; conDia?: boolean }) {
  return (
    <button onClick={onClick} className="row" style={{ width: "100%", textAlign: "left", background: "none", border: 0, borderBottom: "1px solid var(--line)", minHeight: 48, padding: "8px 0" }}>
      <span style={{ display: "flex", gap: 10, alignItems: "center", minWidth: 0 }}>
        <span aria-hidden style={{ fontSize: 20, width: 28, textAlign: "center", flex: "none" }}><Icono n="ajuste" size={16} /></span>
        <span style={{ minWidth: 0 }}><span className="muted" style={{ display: "block", fontWeight: 600 }}>Ajuste de saldo</span>
          <small className="muted">{a.account_name} · {conDia ? `${etiquetaDia(a.created_at, hoy())} · ` : ""}{hora(a.created_at)} · {estadoAjuste(a)}</small></span>
      </span>
      <span className="amt muted">{montoAjuste(a)}</span>
    </button>
  );
}

export function AjusteSheet({ a, onClose, onDone }: { a: Ajuste | null; onClose: () => void; onDone: (m: string) => void }) {
  const [que, setQue] = useState(""); const [cat, setCat] = useState(""); const [monto, setMonto] = useState(""); const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null); const [quitar, setQuitar] = useState(false);
  const sale = (a?.pending_cents ?? 0) < 0; const cats = useQuery(() => api.categories(sale ? "gasto" : "ingreso"), [sale]);
  useEffect(() => { if (a) { setQue(""); setCat(""); setMonto((Math.abs(a.pending_cents) / 100).toFixed(2)); setErr(null); setQuitar(false); } }, [a]);
  if (!a) return null;
  const c = Math.round((Number(monto.replace(/,/g, ".")) || 0) * 100);
  const hacer = async (f: () => Promise<unknown>, m: string) => { setBusy(true); setErr(null); try { await f(); onDone(m); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); } };
  const verbo = a.is_credit ? "debías" : "tenías";
  return (
    <Sheet open onClose={onClose} title="Ajuste de saldo">
      <div className="card">
        <div className="row" style={{ border: 0, padding: "2px 0" }}><span>{a.account_name}</span><b className="tnum">{montoAjuste(a)}</b></div>
        <div className="row" style={{ border: 0, padding: "2px 0" }}><span className="muted">LucaBot decía que {verbo}</span><span className="tnum">{plata(a.before_cents, a.currency)}</span></div>
        <div className="row" style={{ border: 0, padding: "2px 0" }}><span className="muted">Tú pusiste</span><span className="tnum">{plata(a.after_cents, a.currency)}</span></div>
        <div className="row" style={{ border: 0, padding: "2px 0" }}><span className="muted">{etiquetaDia(a.created_at, hoy())}, {hora(a.created_at)}</span><span>{estadoAjuste(a)}</span></div>
      </div>
      <p className="hint">No cuenta como gasto ni como ingreso. Cuando subas tu estado de cuenta, lo que aparezca se descuenta de aquí.</p>
      {a.pending_cents !== 0 && (
        <>
          <b style={{ display: "block", marginTop: 6 }}>¿Ya sabes qué fue?</b>
          <label className="lbl" style={{ display: "block", marginTop: 8 }}>Descripción</label>
          <input className="field" value={que} onChange={(e) => setQue(e.target.value)} maxLength={120} placeholder={sale ? "Ej.: Almuerzo" : "Ej.: Devolución de Ana"} />
          <label className="lbl" style={{ display: "block", marginTop: 8 }}>Categoría</label>
          <select className="field" value={cat} onChange={(e) => setCat(e.target.value)}><option value="">{sale ? "Por clasificar" : "Sin categoría"}</option>{(cats.data?.items ?? []).map((x) => <option key={x.id} value={x.id}>{x.emoji} {x.name}</option>)}</select>
          <label className="lbl" style={{ display: "block", marginTop: 8 }}>Monto ({symDe(a.currency)})</label>
          <input className="field" inputMode="decimal" value={monto} onChange={(e) => setMonto(e.target.value)} />
          <button className="btn block" style={{ marginTop: 12 }} disabled={busy || !que.trim() || c <= 0 || c > Math.abs(a.pending_cents)} onClick={() => void hacer(() => apiCuentas.explicarAjuste(a.id, { amount_cents: c, merchant: que.trim(), category_id: cat || null }), `Anotado como ${sale ? "gasto" : "ingreso"}. Tu saldo no cambió.`)}>Anotarlo como {sale ? "gasto" : "ingreso"}</button>
        </>
      )}
      {err && <p role="alert" style={{ color: "var(--bad)", fontSize: 13 }}>{err}</p>}
      {a.removed_at ? null : !quitar ? <button className="btn block ghost" style={{ marginTop: 8 }} onClick={() => setQuitar(true)} disabled={busy}>Quitar este ajuste</button>
        : <div className="card" style={{ marginTop: 8 }}><p style={{ margin: "0 0 8px" }}>{a.pending_cents ? `El saldo de ${a.account_name} vuelve a cambiar en ${plata(a.pending_cents, a.currency)}.` : "Queda en el historial como quitado; el saldo no cambia."}</p><div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}><button className="btn sm ghost" onClick={() => setQuitar(false)}>No, volver</button><button className="btn sm danger" disabled={busy} onClick={() => void hacer(() => apiCuentas.quitarAjuste(a.id), "Ajuste quitado.")}>Sí, quitar</button></div></div>}
    </Sheet>
  );
}
