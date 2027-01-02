"use client";

import { sym } from "@/lib/moneda";
import Link from "next/link";
import { useState } from "react";
import { apiReportes, type NetWorthInput, type NetWorthLine, type NetWorthType, type Patrimonio } from "@/lib/api.reportes";
import { soles } from "@/lib/format";
import { useQuery } from "@/components/useQuery";
import { Bars, type Bar } from "@/components/charts";
import { Sheet } from "@/components/Sheet";
import { Empty, ErrorCard, PageTitle, SkCard, Toast, useIsPC, useToast } from "@/components/ui";

const TIPOS: { value: NetWorthType; side: "activo" | "pasivo"; label: string; emoji: string }[] = [
  { value: "inmueble", side: "activo", label: "Inmueble (casa, terreno)", emoji: "🏠" }, { value: "vehiculo", side: "activo", label: "Vehículo (moto, auto)", emoji: "🛵" },
  { value: "inversion", side: "activo", label: "Inversión (fondo mutuo, acciones, cripto)", emoji: "📈" }, { value: "deposito", side: "activo", label: "Depósito a plazo", emoji: "🏦" }, { value: "otro_activo", side: "activo", label: "Otro bien", emoji: "💎" },
  { value: "prestamo", side: "pasivo", label: "Préstamo que debo", emoji: "🏦" }, { value: "deuda", side: "pasivo", label: "Deuda (a persona, tienda)", emoji: "📉" }, { value: "otro_pasivo", side: "pasivo", label: "Otro pasivo", emoji: "📉" }
];

export default function Page() {
  const pc = useIsPC();
  const q = useQuery(() => apiReportes.patrimonio(), []);
  const [edit, setEdit] = useState<{ line?: NetWorthLine; side: "activo" | "pasivo" } | null>(null);
  const [toast, show] = useToast();
  const p = q.data;
  return (
    <div className="fade-up">
      <PageTitle extra={<button className="btn sm" onClick={() => setEdit({ side: "activo" })}>+ Agregar</button>}>Patrimonio</PageTitle>
      {q.error && <ErrorCard msg={q.error} retry={q.refetch} />}
      {!p && !q.error && <div style={{ display: "grid", gap: 10 }}><SkCard lines={1} /><SkCard lines={5} tall /></div>}
      {p && (
        <div style={{ display: "grid", gap: 10, gridTemplateColumns: pc ? "1.4fr 1fr" : "1fr", alignItems: "start" }}>
          <div style={{ display: "grid", gap: 10 }}>
            <Resumen p={p} />
            <Grafico p={p} />
          </div>
          <div style={{ display: "grid", gap: 10 }}>
            <Lista titulo="Activos" total={p.assets_cents} lines={p.assets} side="activo" onEdit={(l) => setEdit({ line: l, side: "activo" })} onAdd={() => setEdit({ side: "activo" })} vacio="Por ahora, tu patrimonio son tus cuentas. Agrega un bien o una inversión." />
            <Lista titulo="Pasivos" total={p.liabilities_cents} lines={p.liabilities} side="pasivo" onEdit={(l) => setEdit({ line: l, side: "pasivo" })} onAdd={() => setEdit({ side: "pasivo" })} vacio="Sin deudas registradas. Las tarjetas de crédito entran solas con su saldo." />
          </div>
        </div>
      )}
      <Editor state={edit} onClose={() => setEdit(null)} onSaved={(msg) => { show(msg); setEdit(null); void q.refetch(); }} />
      <Toast msg={toast} />
    </div>
  );
}

function Resumen({ p }: { p: Patrimonio }) {
  const d = p.delta_cents;
  return (
    <div className="card" style={{ borderLeft: `4px solid ${p.net_cents >= 0 ? "var(--teal)" : "var(--bad)"}` }}>
      <div className="row" style={{ border: 0, padding: 0, alignItems: "flex-start" }}>
        <span><span className="lbl">Patrimonio neto · {p.month_label}</span><div className="kpi" style={{ fontSize: 30, color: p.net_cents >= 0 ? "var(--fg)" : "var(--bad)" }}>{soles(p.net_cents)}</div></span>
        {d !== null && <span className={`chip ${d >= 0 ? "c-ok" : "c-bad"}`}>{d >= 0 ? "+" : "−"}{soles(Math.abs(d))} vs mes anterior</span>}
      </div>
      <div className="rp-grid3" style={{ marginTop: 8, gridTemplateColumns: "repeat(auto-fit, minmax(118px, 1fr))" }}>
        <div className="tile"><small>Activos</small><b style={{ color: "var(--teal-d)" }}>{soles(p.assets_cents)}</b></div>
        <div className="tile"><small>Pasivos</small><b style={{ color: "var(--bad)" }}>{soles(p.liabilities_cents)}</b></div>
        <div className="tile"><small>Tendencia</small><b>{p.monthly_trend_cents >= 0 ? "+" : "−"}{soles(Math.abs(p.monthly_trend_cents))}<small style={{ display: "inline" }}> /mes</small></b></div>
      </div>
      <p className="hint">{p.tip}</p>
    </div>
  );
}

function Grafico({ p }: { p: Patrimonio }) {
  const real = p.series.filter((s) => !s.forecast);
  if (real.length < 2) {
    return <div className="card"><div className="lbl">Evolución</div><Empty icono="grafico" title="El gráfico aparece desde el segundo mes" example="Cada mes se guarda una foto de tus activos y pasivos. Con dos fotos ya se ve la curva del neto y el forecast de 3 meses." /></div>;
  }
  const bars: Bar[] = p.series.map((s) => ({ label: s.label + (s.forecast ? "·" : ""), value: s.assets_cents, value2: s.liabilities_cents, today: !s.forecast && s.month === p.month }));
  const cut = real.length - 1;
  return (
    <div className="card">
      <div className="row" style={{ border: 0, padding: "0 0 4px" }}><span className="lbl">Activos, pasivos y neto</span><small className="muted">forecast 3 meses punteado</small></div>
      <Bars bars={bars} h={200} legend={[{ color: "var(--teal)", text: "activos" }, { color: "var(--bad)", text: "pasivos" }]} overlay={{ pts: p.series.map((s) => s.net_cents), color: "var(--purple)", label: "neto", dashedFrom: cut }} />
      <p className="hint">Los meses con · son proyección lineal con la tendencia de tus últimos meses. El ahorro y las metas cuentan como activos.</p>
    </div>
  );
}

function Lista({ titulo, total, lines, side, onEdit, onAdd, vacio }: { titulo: string; total: number; lines: NetWorthLine[]; side: "activo" | "pasivo"; onEdit: (l: NetWorthLine) => void; onAdd: () => void; vacio: string }) {
  const kindLabel: Record<NetWorthLine["kind"], string> = { cuenta: "cuenta", meta: "meta", manual: "manual", tarjeta: "tarjeta de crédito", prestamo: "préstamos pendientes", cuotas: "cuotas que aún no se cortan", inversion: "inversión" };
  return (
    <div className="card">
      <div className="row" style={{ border: 0, padding: "0 0 4px" }}><span className="lbl">{titulo}</span><b>{soles(total)}</b></div>
      {lines.length === 0 && <small className="muted">{vacio}</small>}
      {lines.map((l) => {
        const inner = (
          <>
            <span>{l.emoji} {l.name}<br /><small className="muted">{l.origin && !l.editable ? l.origin : kindLabel[l.kind]}{l.note ? ` · ${l.note}` : ""}{l.editable ? " · toca para editar" : ""}</small></span>
            <span className={`amt ${side === "pasivo" ? "neg" : ""}`}>{side === "pasivo" ? "−" : ""}{soles(l.amount_cents)} {l.href && !l.editable ? <span style={{ color: "var(--teal-d)" }}>›</span> : null}</span>
          </>
        );
        return l.href && !l.editable
          ? <Link className="row" key={l.key} href={l.href} style={{ color: "inherit" }} aria-label={`${l.name}: abrir ${l.origin}`}>{inner}</Link>
          : <div className="row" key={l.key} style={{ cursor: l.editable ? "pointer" : "default" }} onClick={() => l.editable && onEdit(l)}>{inner}</div>;
      })}
      <button className="btn sm ghost" style={{ marginTop: 8 }} onClick={onAdd}>+ {side === "activo" ? "Agregar activo" : "Agregar pasivo"}</button>
      {lines.length > 0 && <p className="hint">Patrimonio es el resumen; cada línea abre su pantalla de detalle.</p>}
    </div>
  );
}

function Editor({ state, onClose, onSaved }: { state: { line?: NetWorthLine; side: "activo" | "pasivo" } | null; onClose: () => void; onSaved: (msg: string) => void }) {
  const l = state?.line;
  const [side, setSide] = useState<"activo" | "pasivo">(state?.side ?? "activo");
  const [type, setType] = useState<NetWorthType>((l?.type as NetWorthType) ?? "inversion");
  const [name, setName] = useState(l?.name ?? "");
  const [monto, setMonto] = useState(l ? String(l.amount_cents / 100) : "");
  const [note, setNote] = useState(l?.note ?? "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [key, setKey] = useState<string | null>(null);
  // reinicia el formulario cuando cambia lo que se edita
  const k = state ? `${state.side}:${l?.id ?? "nuevo"}` : null;
  if (k !== key) { setKey(k); setSide(state?.side ?? "activo"); setType((l?.type as NetWorthType) ?? (state?.side === "pasivo" ? "prestamo" : "inmueble")); setName(l?.name ?? ""); setMonto(l ? String(l.amount_cents / 100) : ""); setNote(l?.note ?? ""); setErr(null); }
  const tipos = TIPOS.filter((t) => t.side === side && (l || (t.value !== "inversion" && t.value !== "deposito"))); // las inversiones nuevas van en su pantalla
  async function guardar() {
    const cents = Math.round(Number(monto.replace(",", "")) * 100);
    if (!name.trim()) return setErr("Ponle un nombre.");
    if (!Number.isFinite(cents) || cents < 0) return setErr("Monto inválido.");
    setBusy(true); setErr(null);
    try {
      const body: NetWorthInput = { side, type, name: name.trim(), amount_cents: cents, note: note.trim() || null, emoji: TIPOS.find((t) => t.value === type)?.emoji };
      if (l?.id) await apiReportes.editarItem(l.id, body); else await apiReportes.crearItem(body);
      onSaved(l ? "Actualizado. El neto ya lo incluye." : "Agregado. El neto ya lo incluye.");
    } catch (e) { setErr(e instanceof Error ? e.message : "No se pudo guardar"); } finally { setBusy(false); }
  }
  async function borrar() {
    if (!l?.id || !confirm(`¿Quitar ${l.name} del patrimonio?`)) return;
    setBusy(true);
    try { await apiReportes.borrarItem(l.id); onSaved("Quitado."); } catch (e) { setErr(e instanceof Error ? e.message : "No se pudo quitar"); } finally { setBusy(false); }
  }
  return (
    <Sheet open={!!state} onClose={onClose} title={l ? "Editar" : side === "activo" ? "Nuevo activo" : "Nuevo pasivo"}>
      <div className="seg" style={{ marginBottom: 10 }}>
        <button aria-pressed={side === "activo"} onClick={() => { setSide("activo"); setType("inmueble"); }}>Activo (tengo)</button>
        <button aria-pressed={side === "pasivo"} onClick={() => { setSide("pasivo"); setType("prestamo"); }}>Pasivo (debo)</button>
      </div>
      <label className="lbl">Tipo</label>
      <select className="field" value={type} onChange={(e) => setType(e.target.value as NetWorthType)} style={{ margin: "4px 0 10px" }}>{tipos.map((t) => <option key={t.value} value={t.value}>{t.emoji} {t.label}</option>)}</select>
      {side === "activo" && !l && <p className="hint" style={{ marginTop: 0 }}>¿Un fondo, plazo fijo, acciones o cripto? Va en <Link href="/inversiones" className="link">Inversiones ›</Link> y aquí suma solo.</p>}
      <label className="lbl">Nombre</label>
      <input className="field" value={name} onChange={(e) => setName(e.target.value)} placeholder={side === "activo" ? "Ej.: Moto Yamaha" : "Ej.: Préstamo ESAN"} style={{ margin: "4px 0 10px" }} />
      <label className="lbl">{side === "activo" ? `Valor hoy (${sym()})` : `Saldo que debo (${sym()})`}</label>
      <input className="field" inputMode="decimal" value={monto} onChange={(e) => setMonto(e.target.value)} placeholder="0" style={{ margin: "4px 0 10px" }} />
      <label className="lbl">Nota (opcional)</label>
      <input className="field" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Ej.: cuota 450 hasta dic." style={{ margin: "4px 0 10px" }} />
      {err && <p className="hint" style={{ color: "var(--bad)" }}>{err}</p>}
      <button className="btn block" onClick={guardar} disabled={busy}>{busy ? "Guardando…" : "Guardar"}</button>
      {l && <button className="btn block ghost" style={{ marginTop: 8, color: "var(--bad)" }} onClick={borrar} disabled={busy}>Quitar del patrimonio</button>}
      <p className="hint">Actualiza el valor cuando cambie: el snapshot del mes se recalcula solo al abrir esta pantalla.</p>
    </Sheet>
  );
}
