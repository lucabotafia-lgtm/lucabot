"use client";

import { Icono } from "@/components/Icono";
import { sym } from "@/lib/moneda";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { api, hoy } from "@/lib/api";
import { apiMetas, type Calendar, type CalDay, type CalPayment, type Recurrente, type RecurrentesResponse } from "@/lib/api.metas";
import { capitalizar, fechaCorta, fechaLarga, mesNombre, plural, soles } from "@/lib/format";
import type { Tx } from "@/lib/types";
import { useQuery } from "@/components/useQuery";
import { Sheet } from "@/components/Sheet";
import { ErrorCard, PageTitle, SemChip, SkCard, Toast, useToast } from "@/components/ui";
import { CompromisoEditor, PausaSheet, type EditTarget } from "./CompromisoEditor";

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const addDays = (s: string, n: number) => { const [y, m, d] = s.split("-").map(Number); return ymd(new Date(y!, m! - 1, d! + n)); };
type Vista = "mes" | "30dias";

export default function Calendario() {
  const base = hoy();
  const [vista, setVista] = useState<Vista>("mes");
  const [offset, setOffset] = useState(0);
  const mesDate = new Date(base.getFullYear(), base.getMonth() + offset, 1);
  const mes = `${mesDate.getFullYear()}-${String(mesDate.getMonth() + 1).padStart(2, "0")}`;
  const q = useQuery(() => apiMetas.calendar(mes), [mes]);
  const rec = useQuery(() => apiMetas.recurrentes(), []);
  const [sel, setSel] = useState<string | null>(null);
  const [pagar, setPagar] = useState<CalPayment | null>(null);
  const [posponer, setPosponer] = useState<CalPayment | null>(null);
  const [editar, setEditar] = useState<{ t: EditTarget | null; period?: string } | "nuevo" | null>(null);
  const [pausa, setPausa] = useState<{ t: EditTarget; period?: string } | null>(null);
  const [toast, show] = useToast();
  const data = q.data;
  const refresh = () => { apiMetas.invalidate(); void q.refetch(); void rec.refetch(); };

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
  // editar un pago del calendario: busca el compromiso en la lista de recurrentes (si es único, se arma desde el pago)
  const editarPago = (p: CalPayment) => {
    const r = rec.data?.items.find((i) => i.id === p.id);
    setEditar({ t: r ?? { id: p.id, name: p.name, emoji: p.emoji, amount_cents: p.amount_cents, frequency: "unico", due_date: p.original_due, account_id: p.account_id ?? null }, period: p.period });
  };
  const pausarPago = (p: CalPayment) => {
    const r = rec.data?.items.find((i) => i.id === p.id);
    setPausa({ t: r ?? { id: p.id, name: p.name, emoji: p.emoji, amount_cents: p.amount_cents, frequency: "unico", paused: false }, period: p.period });
  };
  const acciones = { onPagar: setPagar, onPosponer: setPosponer, onEditar: editarPago, onPausar: pausarPago };

  return (
    <div className="fade-up">
      <PageTitle extra={
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", justifyContent: "flex-end" }}>
          <div className="seg" role="tablist" aria-label="Vista">
            <button role="tab" aria-selected={vista === "mes"} onClick={() => setVista("mes")}>Mes</button>
            <button role="tab" aria-selected={vista === "30dias"} onClick={() => setVista("30dias")}>Próximos 30 días</button>
          </div>
          {vista === "mes" && (
            <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
              <button className="btn ghost sm" aria-label="Mes anterior" onClick={() => setOffset(offset - 1)} style={{ minWidth: 40 }}>‹</button>
              <span style={{ fontWeight: 600, fontSize: 13, minWidth: 110, textAlign: "center" }}>{capitalizar(mesNombre(mesDate.getMonth()))} {mesDate.getFullYear()}</span>
              <button className="btn ghost sm" aria-label="Mes siguiente" onClick={() => setOffset(offset + 1)} disabled={offset >= 1} style={{ minWidth: 40 }}>›</button>
            </div>
          )}
          <button className="btn sm" onClick={() => setEditar("nuevo")}>+ Pago fijo</button>
        </div>
      }>Calendario</PageTitle>
      {q.error && <ErrorCard msg={q.error} retry={q.refetch} />}
      {q.loading && !data && <div style={{ display: "grid", gap: 10 }}><SkCard lines={6} tall /><SkCard lines={3} /></div>}

      {vista === "30dias" && <Proximos30 {...acciones} />}

      {vista === "mes" && data && (
        <div style={{ display: "grid", gap: 10, gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))", alignItems: "start" }}>
          <div style={{ display: "grid", gap: 10 }}>
            <div className="card">
              <div className="mt-cal" role="grid" aria-label="Días del mes">
                {["L", "M", "X", "J", "V", "S", "D"].map((h, i) => <span className="hd" key={i}>{h}</span>)}
                {grid.map((d, i) => d === null ? <span key={`p${i}`} /> : (
                  <button key={d.date} className={`d ${d.color ?? "gris"} ${d.date === data.today ? "hoy" : ""} ${d.date === sel ? "sel" : ""}`} onClick={() => setSel(d.date)} aria-label={`${d.day}: ${d.color ? `${d.color}, gastaste ${soles(d.spent_cents)}` : "sin datos"}${d.payments.length ? `, ${plural(d.payments.length, "pago")}` : ""}`} aria-pressed={d.date === sel}>
                    {d.day}
                    {d.spent_cents > 0 && <small>{soles(d.spent_cents).replace(`${sym()}\u00a0`, "")}</small>}
                    {(d.fixed_spent || d.payments.some((p) => p.kind !== "tarjeta")) && <i aria-hidden />}
                  </button>
                ))}
              </div>
              <div className="mt-legend"><span>{data.month_avg_cents ? `Este mes no tenía topes: el color compara cada día con tu promedio, ${soles(data.month_avg_cents)}, sin contar los días muy altos` : "Verde / amarillo / rojo según tu meta diaria · gris: sin datos aún"}</span><span style={{ whiteSpace: "nowrap" }}><b style={{ color: "var(--purple)" }}>●</b> pago fijo</span></div>
              <div className="row" style={{ marginTop: 8 }}><span><Icono n="racha" size={16} style={{ marginRight: 6 }} />Racha actual</span><b>{plural(data.streak_days, "día")} en verde</b></div>
              <div className="row"><span><Icono n="gamificacion" size={16} style={{ marginRight: 6 }} />Mejor racha (12 meses)</span><b>{plural(data.record_days, "día")}</b></div>
              <div className="row"><span><Icono n="grafico" size={16} style={{ marginRight: 6 }} />Días en verde este mes</span><b>{data.green_days}/{data.tracked_days}{data.tracked_days ? ` (${Math.round((data.green_days / data.tracked_days) * 100)} %)` : ""}</b></div>
            </div>

            {dia && <DiaCard d={dia} today={data.today} dailyGoal={data.daily_goal_cents} {...acciones} />}
            {!dia && <div className="card"><p className="hint" style={{ margin: 0 }}>Toca un día para ver lo que gastaste y los pagos de esa fecha.</p></div>}

            {data.overdue.length > 0 && (
              <div className="card" style={{ borderLeft: "4px solid var(--bad)" }}>
                <div className="row" style={{ border: 0, padding: "0 0 4px" }}><span className="lbl" style={{ color: "var(--bad)" }}>Atrasados · {data.overdue.length}</span><b className="tnum" style={{ color: "var(--bad)" }}>{soles(data.overdue.reduce((s, p) => s + p.amount_cents, 0))}</b></div>
                {data.overdue.map((p) => <PagoRow key={`${p.kind}-${p.id}-${p.period}`} p={p} {...acciones} />)}
                <p className="hint">Siguen descontados de tu Libre hasta que los pagues. Posponer solo mueve la fecha.</p>
              </div>
            )}
            <div className="card">
              <div className="lbl" style={{ marginBottom: 4 }}>Próximos pagos · 14 días</div>
              {data.upcoming.length === 0 ? <p className="hint" style={{ margin: 0 }}>Nada por pagar en las próximas dos semanas. Tus pagos fijos (alquiler, suscripciones, cuotas) aparecen aquí cuando los registras con “+ Compromiso” o le dices a LucaBot “compromiso alquiler 1400 el 21”.</p>
                : data.upcoming.map((p) => <PagoRow key={`${p.kind}-${p.id}-${p.period}-${p.due}`} p={p} {...acciones} />)}
            </div>
            <Recurrentes rec={rec.data ?? null} loading={rec.loading} error={rec.error} retry={rec.refetch} onEditar={(r) => setEditar({ t: r })} onPausar={(r) => setPausa({ t: r })} onNuevo={() => setEditar("nuevo")} />
          </div>

          <div style={{ display: "grid", gap: 10 }}>
            <MapaRachas data={data} />
          </div>
        </div>
      )}

      <PagarSheet p={pagar} onClose={() => setPagar(null)} onDone={(m) => { setPagar(null); show(m); refresh(); }} />
      <PosponerSheet p={posponer} today={data?.today ?? ymd(base)} onClose={() => setPosponer(null)} onDone={(m) => { setPosponer(null); show(m); refresh(); }} />
      <CompromisoEditor open={editar !== null} target={editar && editar !== "nuevo" ? editar.t : null} period={editar && editar !== "nuevo" ? editar.period : undefined} onClose={() => setEditar(null)} onDone={(m) => { setEditar(null); show(m); refresh(); }} />
      <PausaSheet target={pausa?.t ?? null} period={pausa?.period} onClose={() => setPausa(null)} onDone={(m) => { setPausa(null); show(m); refresh(); }} />
      <Toast msg={toast} />
    </div>
  );
}

type Acciones = { onPagar: (p: CalPayment) => void; onPosponer: (p: CalPayment) => void; onEditar: (p: CalPayment) => void; onPausar: (p: CalPayment) => void };

function PagoRow({ p, onPagar, onPosponer, onEditar, onPausar }: { p: CalPayment } & Acciones) {
  const info = p.kind === "tarjeta" ? (p.note === "corte" ? "cierra ciclo" : "día de pago") : p.paid ? "pagado ✓" : p.overdue ? `venció el ${fechaCorta(p.due)}` : `vence el ${fechaCorta(p.due)}`;
  const esTarjeta = p.kind === "compromiso" && p.account_id && p.name.startsWith("Pago ");
  return (
    <div className="row cal-pago">
      <span>{p.emoji} {p.name}{p.postponed ? <span className="chip c-warn" style={{ marginLeft: 6, fontSize: 10 }}>pospuesto</span> : null}{p.overridden ? <span className="chip c-pur" style={{ marginLeft: 6, fontSize: 10 }}>solo este mes</span> : null}<br /><small style={{ color: p.overdue ? "var(--bad)" : "var(--muted)" }}>{info}{p.postponed ? ` · era el ${fechaCorta(p.original_due)}` : ""}</small></span>
      <span style={{ display: "flex", gap: 6, alignItems: "center" }}>
        {p.kind === "tarjeta" ? <Link href="/tarjetas" className="link">Tarjetas ›</Link> : <span className={`amt ${p.paid ? "muted" : "neg"}`}>{p.paid ? "" : "−"}{soles(p.amount_cents)}</span>}
        {!p.paid && p.kind === "compromiso" && (esTarjeta ? <Link href="/tarjetas" className="btn sm ghost">Pagar</Link> : <>
          <button className="btn sm ghost" onClick={() => onPagar(p)}>Pagar</button>
          <button className="btn sm ghost" onClick={() => onPosponer(p)} aria-label="Posponer" title="Posponer"><Icono n="saltar" size={16} /></button>
          <button className="btn sm ghost" onClick={() => onEditar(p)} aria-label="Editar" title="Editar (solo este · siguientes · todos)"><Icono n="editar" size={16} /></button>
          <button className="btn sm ghost" onClick={() => onPausar(p)} aria-label="Pausar" title="Pausar o terminar"><Icono n="pausar" size={16} /></button>
        </>)}
        {!p.paid && p.kind === "meta" && <Link href="/metas" className="btn sm ghost">Aportar</Link>}
      </span>
    </div>
  );
}

function DiaCard({ d, today, dailyGoal, ...acciones }: { d: CalDay; today: string; dailyGoal: number } & Acciones) {
  const q = useQuery(() => apiMetas.day(d.date), [d.date]);
  const gastos = (q.data?.items ?? []).filter((t: Tx) => t.type === "gasto");
  const titulo = d.date === today ? "Hoy" : capitalizar(fechaLarga(d.date));
  const fijos = d.payments.filter((p) => p.kind !== "tarjeta").reduce((s, p) => s + p.amount_cents, 0);
  return (
    <div className="card">
      <div className="row" style={{ border: 0, padding: "0 0 4px" }}>
        <span className="lbl" style={{ margin: 0 }}>{titulo}{d.date === today ? ` · ${fechaCorta(d.date)}` : ""}</span>
        {d.color ? <SemChip color={d.color}>{d.color === "verde" ? "dentro de meta" : d.color === "amarillo" ? "al límite" : "te pasaste"}</SemChip> : <span className="chip c-line">{d.spent_cents > 0 ? "sin meta" : "sin datos"}</span>}
      </div>
      {d.date === today && dailyGoal > 0 && (
        <p className="hint" style={{ margin: "0 0 6px" }}>Meta de hoy: {soles(dailyGoal)} variables{fijos > 0 ? ` + ${soles(fijos)} de pagos fijos = ${soles(dailyGoal + fijos)} esperado` : ""}. Solo marca rojo si te pasas en lo variable.</p>
      )}
      {d.color && <p className="hint" style={{ margin: "0 0 6px" }}>Variable: {soles(d.variable_cents)} · total del día {soles(d.spent_cents)}. Los fijos no pintan el día.</p>}
      {q.loading && !q.data && <SkCard lines={2} />}
      {q.data && gastos.length === 0 && <p className="hint" style={{ margin: "0 0 6px" }}>{d.date > today ? "Todavía no llega ese día." : "Sin gastos registrados ese día."}</p>}
      {gastos.map((t: Tx) => (
        <div className="row" key={t.id}><span>{t.category?.emoji ?? "📦"} {t.merchant ?? t.category?.name ?? t.payee ?? "Gasto"}<br /><small className="muted">{t.category ? (t.category.parent_name ? `${t.category.parent_name} › ${t.category.name}` : t.category.name) : "Por clasificar"}{t.account ? ` · ${t.account.name}` : ""}</small></span><span className="amt neg">−{soles(t.amount_home_cents)}</span></div>
      ))}
      {d.payments.length > 0 && (
        <>
          <div className="lbl" style={{ margin: "10px 0 4px" }}>Pagos de ese día</div>
          {d.payments.map((p) => <PagoRow key={`${p.kind}-${p.id}-${p.period}`} p={p} {...acciones} />)}
        </>
      )}
    </div>
  );
}

/** R7.5 · Próximos 30 días: por semana, los 3 más grandes y si alcanza con lo que tienes más el sueldo */
function Proximos30(acciones: Acciones) {
  const q = useQuery(() => apiMetas.proximos(30), []);
  const d = q.data;
  if (q.error) return <ErrorCard msg={q.error} retry={q.refetch} />;
  if (!d) return <SkCard lines={5} />;
  const c = d.cash;
  return (
    <div style={{ display: "grid", gap: 10, gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))", alignItems: "start" }}>
      <div style={{ display: "grid", gap: 10 }}>
        <div className="card" style={{ borderLeft: `4px solid ${c.enough ? "var(--ok)" : "var(--bad)"}` }}>
          <div className="row" style={{ border: 0, padding: "0 0 4px" }}><span className="lbl" style={{ margin: 0 }}>Del {fechaCorta(d.from)} al {fechaCorta(d.to)}</span><b className="tnum" style={{ fontSize: 18 }}>{soles(d.total_cents)}</b></div>
          <div className="row"><span>Tienes hoy en tus cuentas</span><b>{soles(c.disponible_cents)}</b></div>
          <div className="row"><span>{c.pay_day ? `Sueldo del ${c.pay_day}${c.pay_date ? ` (${fechaCorta(c.pay_date)})` : ""}` : "Sueldo"}</span><b>{c.income_in_window ? `+${soles(c.income_cents)}` : c.pay_day ? "cae después de los 30 días" : "sin día de pago configurado"}</b></div>
          <div className="row" style={{ border: 0 }}><b>{c.enough ? <><Icono n="hecho" size={16} style={{ marginRight: 6 }} />Te alcanza</> : <><Icono n="aviso" size={16} style={{ marginRight: 6 }} />No te alcanza</>}</b><b style={{ color: c.enough ? "var(--ok)" : "var(--bad)" }}>{c.enough ? `sobran ${soles(c.disponible_cents + (c.income_in_window ? c.income_cents : 0) - d.total_cents)}` : `faltan ${soles(c.gap_cents)}`}</b></div>
          <p className="hint">Cuenta tus pagos fijos, aportes a metas y el pago de tarjeta que vence en estos 30 días. {!c.pay_day ? "Pon tu día de pago en Configuración para que LucaBot sume el sueldo." : ""}</p>
        </div>
        {d.top.length > 0 && (
          <div className="card">
            <div className="lbl" style={{ marginBottom: 4 }}>Los {d.top.length === 1 ? "más grande" : `${d.top.length} más grandes`}</div>
            {d.top.map((p) => <div className="row" key={`top-${p.kind}-${p.id}-${p.due}`}><span>{p.emoji} {p.name}<br /><small className="muted">{fechaCorta(p.due)}</small></span><b className="tnum">{soles(p.amount_cents)}</b></div>)}
          </div>
        )}
        <div className="card">
          <div className="lbl" style={{ marginBottom: 4 }}>Semana a semana</div>
          {d.by_week.map((w) => (
            <div className="row" key={w.from}><span>{fechaCorta(w.from)} – {fechaCorta(w.to)}<br /><small className="muted">{w.count ? plural(w.count, "pago") : "sin pagos"}</small></span>
              <span style={{ textAlign: "right", minWidth: 120 }}><b className="tnum">{soles(w.total_cents)}</b><div className="bar" style={{ height: 6, marginTop: 4 }}><i style={{ width: `${d.total_cents ? Math.round((w.total_cents / d.total_cents) * 100) : 0}%` }} /></div></span></div>
          ))}
        </div>
      </div>
      <div className="card">
        <div className="lbl" style={{ marginBottom: 4 }}>Todos los pagos · {plural(d.items.length, "pago")}</div>
        {d.items.length === 0 ? <p className="hint" style={{ margin: 0 }}>Nada por pagar en los próximos 30 días.</p> : d.items.map((p) => <PagoRow key={`${p.kind}-${p.id}-${p.due}`} p={p} {...acciones} />)}
      </div>
    </div>
  );
}

/** R7.4 · Suscripciones y recurrentes con estimado anual */
function Recurrentes({ rec, loading, error, retry, onEditar, onPausar, onNuevo }: { rec: RecurrentesResponse | null; loading: boolean; error: string | null; retry: () => void; onEditar: (r: Recurrente) => void; onPausar: (r: Recurrente) => void; onNuevo: () => void }) {
  if (error) return <ErrorCard msg={error} retry={retry} />;
  if (loading && !rec) return <SkCard lines={3} />;
  if (!rec) return null;
  const subs = rec.items.filter((i) => i.is_subscription);
  const otros = rec.items.filter((i) => !i.is_subscription);
  const Row = ({ r }: { r: Recurrente }) => (
    <div className="row" style={{ opacity: r.paused ? 0.6 : 1 }}>
      <span>{r.emoji} {r.name}{r.paused ? <span className="chip c-warn" style={{ marginLeft: 6, fontSize: 10 }}>en pausa</span> : null}<br />
        <small className="muted">{r.schedule} · {soles(r.amount_cents)}{r.frequency === "semanal" ? ` por semana ≈ ${soles(r.monthly_cents)} al mes` : " al mes"}{r.remaining ? ` · quedan ${r.remaining}` : ""}{r.account ? ` · ${r.account.name}` : ""}</small></span>
      <span style={{ display: "flex", gap: 6, alignItems: "center" }}>
        <span style={{ textAlign: "right" }}><b className="tnum">{soles(r.yearly_cents)}</b><br /><small className="muted">al año</small></span>
        <button className="btn sm ghost" onClick={() => onEditar(r)} aria-label="Editar" title="Editar"><Icono n="editar" size={16} /></button>
        <button className="btn sm ghost" onClick={() => onPausar(r)} aria-label={r.paused ? "Reanudar" : "Pausar"} title={r.paused ? "Reanudar" : "Pausar"}>{r.paused ? <Icono n="reanudar" size={16} /> : <Icono n="pausar" size={16} />}</button>
      </span>
    </div>
  );
  return (
    <div className="card">
      <div className="row" style={{ border: 0, padding: "0 0 4px" }}><span className="lbl" style={{ margin: 0 }}>Suscripciones y recurrentes</span><button className="btn sm ghost" onClick={onNuevo}>+ Agregar</button></div>
      {rec.items.length === 0 ? <p className="hint" style={{ margin: 0 }}>Aquí van Netflix, Spotify, el gimnasio, el alquiler… con lo que te cuestan al año. Agrega uno o dile a LucaBot “compromiso netflix 35 el 17”.</p> : (
        <>
          <div className="mt-grid2" style={{ margin: "4px 0 8px" }}>
            <div className="card" style={{ margin: 0, padding: "8px 10px" }}><div className="kpi mt-kpi"><small>Al mes</small>{soles(rec.total_monthly_cents)}</div></div>
            <div className="card" style={{ margin: 0, padding: "8px 10px" }}><div className="kpi mt-kpi"><small>Al año</small>{soles(rec.total_yearly_cents)}</div></div>
          </div>
          {subs.length > 0 && <><div className="lbl" style={{ margin: "6px 0 2px", fontSize: 11 }}>Suscripciones · {soles(rec.subscriptions_yearly_cents)} al año</div>{subs.map((r) => <Row key={r.id} r={r} />)}</>}
          {otros.length > 0 && <><div className="lbl" style={{ margin: "6px 0 2px", fontSize: 11 }}>Otros recurrentes</div>{otros.map((r) => <Row key={r.id} r={r} />)}</>}
          <p className="hint">El estimado anual es el monto por lo que queda de periodos (12 meses o 52 semanas, o las cuotas que faltan).{rec.paused_yearly_cents ? ` En pausa: ${soles(rec.paused_yearly_cents)} al año que hoy no se cobran.` : ""} Pausar deja de descontarlo de tu Libre sin borrarlo.</p>
        </>
      )}
    </div>
  );
}

/** Mapa de rachas · 12 meses, pestañas Presupuesto / Registro */
function MapaRachas({ data }: { data: Calendar }) {
  const [tab, setTab] = useState<"presupuesto" | "registro">("presupuesto");
  const pct = data.year_tracked_days ? Math.round((data.year_green_days / data.year_tracked_days) * 100) : 0;
  const regDays = data.heat.filter((h) => h.date <= data.today).length;
  const regOk = data.heat.filter((h) => h.date <= data.today && h.registered > 0).length;
  return (
    <div className="card">
      <div className="row" style={{ border: 0, padding: "0 0 8px" }}>
        <div className="lbl" style={{ margin: 0 }}>Mapa de rachas · últimos 12 meses</div>
        <div className="seg" role="tablist" aria-label="Tipo de mapa">
          <button role="tab" aria-selected={tab === "presupuesto"} onClick={() => setTab("presupuesto")}>Presupuesto</button>
          <button role="tab" aria-selected={tab === "registro"} onClick={() => setTab("registro")}>Registro</button>
        </div>
      </div>
      <div className="mt-heat cal-heat52" aria-label={tab === "presupuesto" ? "Mapa de calor de días en verde" : "Mapa de calor de días con registro"}>
        {data.heat.map((h) => {
          const cls = tab === "presupuesto" ? (h.color ?? (h.date > data.today ? "vacio" : "")) : h.date > data.today ? "vacio" : h.registered >= 3 ? "r3" : h.registered === 2 ? "r2" : h.registered === 1 ? "r1" : "";
          const title = tab === "presupuesto" ? `${fechaCorta(h.date)}${h.color ? ` · ${h.color}` : ""}` : `${fechaCorta(h.date)} · ${plural(h.registered, "movimiento")}`;
          return <i key={h.date} className={cls} title={title} />;
        })}
      </div>
      <div className="mt-legend"><span>{fechaCorta(data.heat_from)}</span><span>{fechaCorta(data.today)}</span></div>
      {tab === "presupuesto"
        ? <div className="row" style={{ border: 0, paddingTop: 8, fontSize: 12, color: "var(--muted)" }}><span><Icono n="gamificacion" size={16} style={{ marginRight: 6 }} />Mejor racha: {plural(data.record_days, "día")}</span><span>{data.year_green_days} de {data.year_tracked_days} días en verde{data.year_tracked_days ? ` (${pct} %)` : ""}</span></div>
        : <div className="row" style={{ border: 0, paddingTop: 8, fontSize: 12, color: "var(--muted)" }}><span><Icono n="escribir" size={16} style={{ marginRight: 6 }} />Racha anotando: {plural(data.streak_registro_days, "día")} · récord {data.record_registro_days}</span><span>{regOk} de {regDays} días con registro</span></div>}
      <p className="hint">Cada columna es una semana (lunes arriba). {tab === "presupuesto" ? "Verde: dentro de tu meta diaria." : "Más oscuro: más movimientos anotados ese día."}</p>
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
        <small className="muted">{p.overdue ? `venció el ${fechaCorta(p.due)}` : `vence el ${fechaCorta(p.due)}`} · se registra el gasto con la cuenta y categoría de ese pago</small>
      </div>
      <button className="btn block" style={{ marginTop: 12 }} onClick={pagar} disabled={busy}>{busy ? "Registrando…" : <><Icono n="hecho" size={16} style={{ marginRight: 6 }} />Sí, ya lo pagué</>}</button>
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
      <p className="hint">Solo mueve esta ocurrencia; el pago fijo sigue igual. Si pasa la nueva fecha sin pago vuelve a salir como atrasado.</p>
      <button className="btn block" style={{ marginTop: 12 }} onClick={go} disabled={busy}>{busy ? "Guardando…" : "Posponer"}</button>
    </Sheet>
  );
}

