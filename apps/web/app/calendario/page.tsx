"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { api, hoy } from "@/lib/api";
import { apiMetas, type CalDay, type CalPayment, type Calendar } from "@/lib/api.metas";
import { capitalizar, fechaCorta, fechaLarga, mesNombre, plural, soles } from "@/lib/format";
import type { Tx } from "@/lib/types";
import { useQuery } from "@/components/useQuery";
import { Sheet } from "@/components/Sheet";
import { ErrorCard, PageTitle, SemChip, SkCard, Toast, useToast } from "@/components/ui";

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const addDays = (s: string, n: number) => { const [y, m, d] = s.split("-").map(Number); return ymd(new Date(y!, m! - 1, d! + n)); };

export default function Calendario() {
  const base = hoy();
  const [offset, setOffset] = useState(0);
  const mesDate = new Date(base.getFullYear(), base.getMonth() + offset, 1);
  const mes = `${mesDate.getFullYear()}-${String(mesDate.getMonth() + 1).padStart(2, "0")}`;
  const q = useQuery(() => apiMetas.calendar(mes), [mes]);
  const [sel, setSel] = useState<string | null>(null);
  const [pagar, setPagar] = useState<CalPayment | null>(null);
  const [posponer, setPosponer] = useState<CalPayment | null>(null);
  const [toast, show] = useToast();
  const data = q.data;
  const refresh = () => { apiMetas.invalidate(); void q.refetch(); };

  useEffect(() => { if (data && !sel) setSel(data.month === data.today.slice(0, 7) ? data.today : null); }, [data, sel]);
  useEffect(() => { setSel(null); }, [mes]);

  // la cuadrícula arranca en lunes
  const grid = useMemo(() => {
    if (!data) return [];
    const [y, m] = data.month.split("-").map(Number);
    const first = new Date(y!, m! - 1, 1).getDay(); // 0 = domingo
    const pad = (first + 6) % 7;
    return [...Array<null>(pad).fill(null), ...data.days];
  }, [data]);

  const dia = sel ? data?.days.find((d) => d.date === sel) ?? null : null;

  return (
    <div className="fade-up">
      <PageTitle extra={
        <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
          <button className="btn ghost sm" aria-label="Mes anterior" onClick={() => setOffset(offset - 1)} style={{ minWidth: 40 }}>‹</button>
          <span style={{ fontWeight: 600, fontSize: 13, minWidth: 110, textAlign: "center" }}>{capitalizar(mesNombre(mesDate.getMonth()))} {mesDate.getFullYear()}</span>
          <button className="btn ghost sm" aria-label="Mes siguiente" onClick={() => setOffset(offset + 1)} disabled={offset >= 1} style={{ minWidth: 40 }}>›</button>
        </div>
      }>Calendario</PageTitle>
      {q.error && <ErrorCard msg={q.error} retry={q.refetch} />}
      {q.loading && !data && <div style={{ display: "grid", gap: 10 }}><SkCard lines={6} tall /><SkCard lines={3} /></div>}
      {data && (
        <div style={{ display: "grid", gap: 10, gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))", alignItems: "start" }}>
          <div style={{ display: "grid", gap: 10 }}>
            <div className="card">
              <div className="mt-cal" role="grid" aria-label="Días del mes">
                {["L", "M", "X", "J", "V", "S", "D"].map((h, i) => <span className="hd" key={i}>{h}</span>)}
                {grid.map((d, i) => d === null ? <span key={`p${i}`} /> : (
                  <button key={d.date} className={`d ${d.color ?? "gris"} ${d.date === data.today ? "hoy" : ""} ${d.date === sel ? "sel" : ""}`} onClick={() => setSel(d.date)} aria-label={`${d.day}: ${d.color ? `${d.color}, gastaste ${soles(d.spent_cents)}` : "sin datos"}${d.payments.length ? `, ${plural(d.payments.length, "pago")}` : ""}`} aria-pressed={d.date === sel}>
                    {d.day}
                    {d.color && d.spent_cents > 0 && <small>{soles(d.spent_cents).replace("S/. ", "")}</small>}
                    {d.payments.some((p) => p.kind !== "tarjeta") && <i aria-hidden />}
                  </button>
                ))}
              </div>
              <div className="mt-legend"><span>Verde / amarillo / rojo según tu meta diaria · gris: sin datos aún</span><span>• pago ese día</span></div>
              <div className="row" style={{ marginTop: 8 }}><span>🔥 Racha actual</span><b>{plural(data.streak_days, "día")} en verde</b></div>
              <div className="row"><span>🏆 Récord (26 semanas)</span><b>{plural(data.record_days, "día")}</b></div>
              <div className="row"><span>📊 Días en verde este mes</span><b>{data.green_days}/{data.tracked_days}{data.tracked_days ? ` (${Math.round((data.green_days / data.tracked_days) * 100)} %)` : ""}</b></div>
            </div>

            {dia && <DiaCard d={dia} today={data.today} dailyGoal={data.daily_goal_cents} onPagar={setPagar} />}
            {!dia && <div className="card"><p className="hint" style={{ margin: 0 }}>Toca un día para ver lo que gastaste y los pagos de esa fecha.</p></div>}

            {data.overdue.length > 0 && (
              <div className="card" style={{ borderLeft: "4px solid var(--bad)" }}>
                <div className="row" style={{ border: 0, padding: "0 0 4px" }}><span className="lbl" style={{ color: "var(--bad)" }}>Atrasados · {data.overdue.length}</span><b className="tnum" style={{ color: "var(--bad)" }}>{soles(data.overdue.reduce((s, p) => s + p.amount_cents, 0))}</b></div>
                {data.overdue.map((p) => <PagoRow key={`${p.kind}-${p.id}-${p.period}`} p={p} onPagar={setPagar} onPosponer={setPosponer} />)}
                <p className="hint">Siguen descontados de tu Libre hasta que los pagues. Posponer solo mueve la fecha.</p>
              </div>
            )}
            <div className="card">
              <div className="lbl" style={{ marginBottom: 4 }}>Próximos pagos · 14 días</div>
              {data.upcoming.length === 0 ? <p className="hint" style={{ margin: 0 }}>Nada por pagar en las próximas dos semanas. Tus compromisos (alquiler, suscripciones, cuotas) aparecen aquí cuando los registras en Más › Compromisos o le dices a LucaBot “compromiso alquiler 1400 el 21”.</p>
                : data.upcoming.map((p) => <PagoRow key={`${p.kind}-${p.id}-${p.period}-${p.due}`} p={p} onPagar={setPagar} onPosponer={setPosponer} />)}
            </div>
          </div>

          <div style={{ display: "grid", gap: 10 }}>
            <div className="card">
              <div className="lbl" style={{ marginBottom: 6 }}>Mapa de rachas · últimas 26 semanas</div>
              <div className="mt-heat" aria-label="Mapa de calor de días en verde">
                {data.heat.map((h) => <i key={h.date} className={h.color ?? (h.date > data.today ? "vacio" : "")} title={`${fechaCorta(h.date)}${h.color ? ` · ${h.color}` : ""}`} />)}
              </div>
              <div className="mt-legend"><span>{fechaCorta(data.heat_from)}</span><span>{fechaCorta(data.today)}</span></div>
              <p className="hint">Cada columna es una semana (lunes arriba). Récord de racha: {plural(data.record_days, "día")} seguidos en verde.</p>
            </div>
          </div>
        </div>
      )}

      <PagarSheet p={pagar} onClose={() => setPagar(null)} onDone={(m) => { setPagar(null); show(m); refresh(); }} />
      <PosponerSheet p={posponer} today={data?.today ?? ymd(base)} onClose={() => setPosponer(null)} onDone={(m) => { setPosponer(null); show(m); refresh(); }} />
      <Toast msg={toast} />
    </div>
  );
}

function PagoRow({ p, onPagar, onPosponer }: { p: CalPayment; onPagar: (p: CalPayment) => void; onPosponer: (p: CalPayment) => void }) {
  const info = p.kind === "tarjeta" ? (p.note === "corte" ? "cierra ciclo" : "día de pago") : p.paid ? "pagado ✓" : p.overdue ? `venció el ${fechaCorta(p.due)}` : `vence el ${fechaCorta(p.due)}`;
  return (
    <div className="row">
      <span>{p.emoji} {p.name}{p.postponed ? <span className="chip c-warn" style={{ marginLeft: 6, fontSize: 10 }}>pospuesto</span> : null}<br /><small style={{ color: p.overdue ? "var(--bad)" : "var(--muted)" }}>{info}{p.postponed ? ` · era el ${fechaCorta(p.original_due)}` : ""}</small></span>
      <span style={{ display: "flex", gap: 6, alignItems: "center" }}>
        {p.kind === "tarjeta" ? <Link href="/tarjetas" className="link">Tarjetas ›</Link> : <span className={`amt ${p.paid ? "muted" : "neg"}`}>{p.paid ? "" : "−"}{soles(p.amount_cents)}</span>}
        {!p.paid && p.kind === "compromiso" && <><button className="btn sm ghost" onClick={() => onPagar(p)}>Pagar</button><button className="btn sm ghost" onClick={() => onPosponer(p)} aria-label="Posponer">⏭</button></>}
        {!p.paid && p.kind === "meta" && <Link href="/metas" className="btn sm ghost">Aportar</Link>}
      </span>
    </div>
  );
}

function DiaCard({ d, today, dailyGoal, onPagar }: { d: CalDay; today: string; dailyGoal: number; onPagar: (p: CalPayment) => void }) {
  const q = useQuery(() => apiMetas.day(d.date), [d.date]);
  const gastos = (q.data?.items ?? []).filter((t: Tx) => t.type === "gasto");
  const titulo = d.date === today ? "Hoy" : capitalizar(fechaLarga(d.date));
  return (
    <div className="card">
      <div className="row" style={{ border: 0, padding: "0 0 4px" }}>
        <span className="lbl" style={{ margin: 0 }}>{titulo}{d.date === today ? ` · ${fechaCorta(d.date)}` : ""}</span>
        {d.color ? <SemChip color={d.color}>{d.color === "verde" ? "dentro de meta" : d.color === "amarillo" ? "al límite" : "te pasaste"}</SemChip> : <span className="chip c-line">sin datos</span>}
      </div>
      {d.color && <p className="hint" style={{ margin: "0 0 6px" }}>Variable: {soles(d.variable_cents)}{d.date === today && dailyGoal > 0 ? ` de ${soles(dailyGoal)} de meta diaria` : ""} · total del día {soles(d.spent_cents)}. Solo lo variable pinta el día; los fijos no.</p>}
      {q.loading && !q.data && <SkCard lines={2} />}
      {q.data && gastos.length === 0 && <p className="hint" style={{ margin: "0 0 6px" }}>{d.date > today ? "Todavía no llega ese día." : "Sin gastos registrados ese día."}</p>}
      {gastos.map((t: Tx) => (
        <div className="row" key={t.id}><span>{t.category?.emoji ?? "📦"} {t.merchant ?? t.category?.name ?? "Gasto"}<br /><small className="muted">{t.category ? (t.category.parent_name ? `${t.category.parent_name} › ${t.category.name}` : t.category.name) : "Por clasificar"}{t.account ? ` · ${t.account.name}` : ""}</small></span><span className="amt neg">−{soles(t.amount_home_cents)}</span></div>
      ))}
      {d.payments.length > 0 && (
        <>
          <div className="lbl" style={{ margin: "10px 0 4px" }}>Pagos de ese día</div>
          {d.payments.map((p) => <PagoRow key={`${p.kind}-${p.id}-${p.period}`} p={p} onPagar={onPagar} onPosponer={() => undefined} />)}
        </>
      )}
    </div>
  );
}

function PagarSheet({ p, onClose, onDone }: { p: CalPayment | null; onClose: () => void; onDone: (m: string) => void }) {
  const [busy, setBusy] = useState(false);
  if (!p) return null;
  async function pagar() {
    setBusy(true);
    try { await api.payCommitment(p!.id, p!.period); onDone(`Pagado: ${p!.name} · ${soles(p!.amount_cents)}. Ya no descuenta de tu Libre.`); }
    catch (e) { onDone(e instanceof Error ? e.message : "No se pudo registrar"); }
    finally { setBusy(false); }
  }
  return (
    <Sheet open={!!p} onClose={onClose} title="Registrar pago">
      <div className="card" style={{ textAlign: "center" }}>
        <div style={{ fontSize: 30 }}>{p.emoji}</div><b>{p.name}</b>
        <div className="kpi" style={{ fontSize: 28, marginTop: 4 }}>{soles(p.amount_cents)}</div>
        <small className="muted">{p.overdue ? `venció el ${fechaCorta(p.due)}` : `vence el ${fechaCorta(p.due)}`} · se registra el gasto con la cuenta y categoría del compromiso</small>
      </div>
      <button className="btn block" style={{ marginTop: 12 }} onClick={pagar} disabled={busy}>{busy ? "Registrando…" : "✅ Sí, ya lo pagué"}</button>
      <button className="btn block ghost" style={{ marginTop: 8 }} onClick={onClose}>Todavía no</button>
    </Sheet>
  );
}

function PosponerSheet({ p, today, onClose, onDone }: { p: CalPayment | null; today: string; onClose: () => void; onDone: (m: string) => void }) {
  const [hasta, setHasta] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (p) setHasta(addDays(today, 3)); }, [p, today]);
  if (!p) return null;
  async function go() {
    if (!hasta || hasta <= today) { onDone("Elige una fecha posterior a hoy."); return; }
    setBusy(true);
    try { await apiMetas.postpone(p!.id, p!.period, hasta); onDone(`${p!.name} pospuesto al ${fechaCorta(hasta)}. Sigue descontado de tu Libre.`); }
    catch (e) { onDone(e instanceof Error ? e.message : "No se pudo"); }
    finally { setBusy(false); }
  }
  return (
    <Sheet open={!!p} onClose={onClose} title={`Posponer ${p.name}`}>
      <div className="chips" style={{ marginBottom: 10 }}>
        {[[3, "3 días"], [7, "1 semana"], [15, "15 días"]].map(([n, t]) => <button key={n} aria-pressed={hasta === addDays(today, Number(n))} onClick={() => setHasta(addDays(today, Number(n)))}>{t}</button>)}
      </div>
      <label className="lbl">Nueva fecha</label>
      <input className="field" type="date" value={hasta} min={addDays(today, 1)} onChange={(e) => setHasta(e.target.value)} />
      <p className="hint">Solo mueve esta ocurrencia; el compromiso sigue igual. Si pasa la nueva fecha sin pago vuelve a salir como atrasado.</p>
      <button className="btn block" style={{ marginTop: 12 }} onClick={go} disabled={busy}>{busy ? "Guardando…" : "Posponer"}</button>
    </Sheet>
  );
}
