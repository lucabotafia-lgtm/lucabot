"use client";

import { Icono } from "@/components/Icono";
import { moneda } from "@/lib/moneda";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useMemo, useState } from "react";
import { api, hoy } from "@/lib/api";
import { apiHome, MEDIOS, type CierreHoy, type FlowExtra as Flow, type Medio } from "@/lib/api.home";
import { conSigno, etiquetaDia, num, numSigno, semaforoEmoji, soles } from "@/lib/format";
import { useQuery } from "@/components/useQuery";
import { Bars, CAT_COLORS, DayTimeline, Donut, LibreCurve, type Bar } from "@/components/charts";
import { CountUp, Empty, ErrorCard, HalfRing, PageTitle, PeriodBar, SkCard, chipClass, colorVar, ringVar, useIsPC, type Per } from "@/components/ui";

const PER_MAP: Record<string, Per> = { hoy: "hoy", "7dias": "7dias", mes: "mes", anio: "anio" };
const PER_SUF: Record<Per, string> = { hoy: "hoy", "7dias": "esta semana", mes: "este mes", anio: "este año" };

export default function Page() {
  return <Suspense fallback={<SkCard lines={6} />}><Flujo /></Suspense>;
}

function Flujo() {
  const sp = useSearchParams();
  const pc = useIsPC();
  const [period, setPeriod] = useState<Per>(PER_MAP[sp.get("p") ?? ""] ?? "mes");
  const [offset, setOffset] = useState(0);
  const [medio, setMedio] = useState<Medio | "">("");
  const [cuenta, setCuenta] = useState("");
  const [cmp, setCmp] = useState(false);
  const [compartidos, setCompartidos] = useState(false);
  const accounts = useQuery(() => api.accounts(), []);
  const flow = useQuery(() => apiHome.flow(period, offset, { account: cuenta || undefined, medio: medio || undefined, compartidos }), [period, offset, cuenta, medio, compartidos]);
  const f = flow.data;

  return (
    <div className="fade-up">
      <PageTitle extra={pc ? <Link href="/presupuestos" className="btn sm ghost"><Icono n="presupuestos" size={16} style={{ marginRight: 6 }} />Ajustar presupuesto</Link> : undefined}>Flujo de caja</PageTitle>
      <PeriodBar period={period} onPeriod={setPeriod} offset={offset} onOffset={setOffset} label={f?.label ?? ""} />
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", marginBottom: 8 }}>
        <div className="chips" role="group" aria-label="Medio de pago" style={{ margin: 0 }}>
          {MEDIOS.map((m) => <button key={m.key} aria-pressed={medio === m.key} onClick={() => { setMedio(m.key); setCuenta(""); }}>{m.label}</button>)}
        </div>
        {accounts.data && accounts.data.items.length > 1 && (
          <select className="field" aria-label="Cuenta" value={cuenta} onChange={(e) => { setCuenta(e.target.value); setMedio(""); }} style={{ width: "auto", minHeight: 32, padding: "4px 8px", fontSize: 12 }}>
            <option value="">Cuenta: todas</option>
            {accounts.data.items.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        )}
        <button className={`chip ${cmp ? "c-pur" : "c-line"}`} aria-pressed={cmp} onClick={() => setCmp(!cmp)} style={{ cursor: "pointer", border: 0, minHeight: 32 }}>{cmp ? "✓ " : ""}vs {f?.prev_label ?? "anterior"}</button>
        {!pc && <Link href="/presupuestos" className="chip c-teal" style={{ minHeight: 32 }}><Icono n="presupuestos" size={16} style={{ marginRight: 6 }} />Ajustar presupuesto</Link>}
      </div>

      {flow.error && <ErrorCard msg={flow.error} retry={flow.refetch} />}
      {!f && !flow.error && <div style={{ display: "grid", gap: 10 }}><SkCard lines={1} /><SkCard lines={5} tall /><SkCard lines={3} /></div>}

      {f && pc && (
        <>
          {period === "hoy" && f.cierre_hoy && <div style={{ maxWidth: 640, marginBottom: 10 }}><CierreHoyCard c={f.cierre_hoy} /></div>}
          <VistaRapida f={f} period={period} />
          <div style={{ display: "grid", gap: 10, gridTemplateColumns: "minmax(0, 1.6fr) minmax(0, 1fr)", alignItems: "start" }}>
            <div style={{ display: "grid", gap: 10, minWidth: 0 }}>
              <Estado f={f} cmp={cmp} />
              <Principal f={f} period={period} cmp={cmp} />
              <div style={{ display: "grid", gap: 10, gridTemplateColumns: "repeat(3, minmax(0, 1fr))" }}>
                <PorDonde f={f} />
                <Regla f={f} />
                <Hormiga f={f} period={period} />
              </div>
              <Transferencias f={f} period={period} />
            </div>
            <div style={{ display: "grid", gap: 10, minWidth: 0 }}>
              <Ingresos f={f} />
              <Gastos f={f} period={period} compartidos={compartidos} onCompartidos={setCompartidos} />
              <Ahorro f={f} period={period} />
            </div>
          </div>
        </>
      )}
      {f && !pc && (
        <div style={{ display: "grid", gap: 10 }}>
          {period === "hoy" && f.cierre_hoy && <CierreHoyCard c={f.cierre_hoy} />}
          <VistaRapida f={f} period={period} />
          <Estado f={f} cmp={cmp} />
          <Principal f={f} period={period} cmp={cmp} />
          <Ingresos f={f} />
          <Gastos f={f} period={period} compartidos={compartidos} onCompartidos={setCompartidos} />
          <Ahorro f={f} period={period} />
          <div className="scrollx" style={{ display: "grid", gridAutoFlow: "column", gridAutoColumns: "minmax(230px, 1fr)", gap: 10, paddingBottom: 4 }}>
            <PorDonde f={f} />
            <Regla f={f} />
            <Hormiga f={f} period={period} />
          </div>
          <Transferencias f={f} period={period} />
        </div>
      )}
    </div>
  );
}

/** F22 · Cierre de hoy: arriba del todo en Hoy, con los mismos números del semáforo y "¿Cómo se calculó?" */
function CierreHoyCard({ c }: { c: CierreHoy }) {
  const [open, setOpen] = useState(false);
  const colorTxt = !c.has_goal ? "var(--fg)" : c.color === "verde" ? "var(--ok)" : c.color === "amarillo" ? "var(--warn-t)" : "var(--bad)";
  return (
    <>
      <div className="card" style={{ borderLeft: `4px solid ${c.has_goal ? colorVar(c.color) : "var(--line)"}` }}>
        <div className="row" style={{ border: 0, padding: "0 0 4px" }}>
          <span className="lbl"><Icono n="noche" size={16} style={{ marginRight: 6 }} />Cierre de hoy · {c.date_label}</span>
          <small className="muted">{String(c.hour).padStart(2, "0")}:00</small>
        </div>
        <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
          <div style={{ flex: 1, minWidth: 200 }}>
            <div style={{ fontSize: 22, fontWeight: 800, color: colorTxt }} className="tnum">{soles(c.spent_cents)} <small style={{ fontSize: 12, color: "var(--muted)", fontWeight: 600 }}>{c.has_goal ? `de ${soles(c.goal_cents)}` : "gastados"}</small></div>
            <div style={{ fontSize: 12 }}>
              {c.avg_day_cents > 0 ? <>Tu promedio diario del mes: <b>{soles(c.avg_day_cents)}</b>. Hoy {c.vs_avg_pct === null ? "" : c.vs_avg_pct < 0 ? <>gastaste <b>{-c.vs_avg_pct} % menos</b>.</> : c.vs_avg_pct === 0 ? <>vas <b>igual</b>.</> : <>gastaste <b>{c.vs_avg_pct} % más</b>.</>}</> : "Primer día con gasto del mes: desde mañana comparo contra tu promedio."}
            </div>
            <div style={{ fontSize: 12, marginTop: 2 }}>{c.has_goal ? <>{semaforoEmoji(c.color)} Día en {c.color}</> : "Sin meta diaria"} · 🔥 racha {c.streak_days} {c.streak_days === 1 ? "día" : "días"} · 🐜 {c.hormiga.count} {c.hormiga.count === 1 ? "hormiga" : "hormigas"}{c.hormiga.count ? ` (${soles(c.hormiga.amount_cents)})` : ""}</div>
          </div>
          <div style={{ textAlign: "center" }}>
            <div style={{ display: "flex", gap: 5, justifyContent: "center" }} aria-label="Esta semana">
              {c.week.map((d, i) => <span key={i} className="hm-dot" title={d.weekday} style={{ background: d.color ? colorVar(d.color) : "transparent", border: d.color ? 0 : "1px dashed var(--muted)", outline: d.is_today ? "2px solid var(--teal)" : undefined, outlineOffset: 1 }} />)}
            </div>
            <small className="muted">esta semana</small>
          </div>
        </div>
        <p className="hint" style={{ margin: "6px 0 0" }}>Si gastas después de las {c.hour}:00, el día se actualiza solo: cuenta hasta las 11:59 pm.</p>
        <button className="link" style={{ background: "none", border: 0, padding: "6px 0 0", fontSize: 12 }} onClick={() => setOpen(!open)}>{open ? "Cómo se calculó ▴" : "¿Cómo se calculó? ▾"}</button>
      </div>
      {open && (
        <div className="card" style={{ borderLeft: "4px solid var(--teal)" }}>
          <div className="row" style={{ border: 0, padding: "0 0 4px" }}><span className="lbl">Cómo se calculó</span><span className="chip c-pur">Cierre de hoy</span></div>
          {c.how.map(([k, v]) => <div className="row" key={k}><span>{k}</span><small style={{ textAlign: "right", maxWidth: "60%" }}>{v}</small></div>)}
          <p className="hint">Mismas reglas que el semáforo del Home. Si algo no cuadra, corrige el movimiento en Transacciones y se recalcula.</p>
        </div>
      )}
    </>
  );
}

/** Vista rápida (P:613): promedio, categoría top, día que más gastas, vs anterior. */
function VistaRapida({ f, period }: { f: Flow; period: Per }) {
  const q = f.quick;
  if (!q || period === "hoy") return null;
  const prev = q.prev;
  const tiles: [string, string, string, string][] = [
    ["grafico", `Promedio por ${q.avg_unit}`, soles(q.avg_per_day_cents), q.goal_cents ? `meta ${soles(q.goal_cents)}` : "sin tope"],
    ["gamificacion", "Categoría top", q.top_category ? `${q.top_category.emoji} ${q.top_category.name}` : "—", q.top_category ? `${q.top_category.pct} % del gasto` : "sin gastos"],
    ["calendario", "Día que más gastas", q.top_day ? q.top_day.name : "—", q.top_day ? `${soles(q.top_day.avg_cents)} en promedio` : "sin gastos"],
    ["transacciones", `vs ${prev?.label ?? "anterior"}`, prev?.delta_pct === null || prev?.delta_pct === undefined ? "sin dato" : `${prev.delta_pct > 0 ? "+" : ""}${prev.delta_pct} %`, prev && prev.delta_pct !== null ? `${soles(Math.abs(prev.diff_cents))} ${prev.diff_cents <= 0 ? "menos" : "más"}${period !== "7dias" ? " a la misma fecha" : ""}` : "el periodo anterior no tiene gastos"],
  ];
  return (
    <div className="card" style={{ padding: "10px 12px", marginBottom: 10 }}>
      <div className="lbl" style={{ marginBottom: 6 }}>Vista rápida · {PER_SUF[period]}</div>
      <div className="hm-grid4">
        {tiles.map(([i, t, v, s]) => <div key={t} className="hm-tile"><small><Icono n={i} size={13} style={{ marginRight: 5 }} />{t}</small><b>{v}</b><div style={{ fontSize: 11, color: "var(--muted)" }}>{s}</div></div>)}
      </div>
    </div>
  );
}

function Estado({ f, cmp }: { f: Flow; cmp: boolean }) {
  const p = f.prev;
  return (
    <div className="card" style={{ borderLeft: `4px solid ${f.totals.budget_cents > 0 ? colorVar(f.status.color) : "var(--line)"}`, padding: "10px 14px" }}>
      <div className="row" style={{ border: 0, padding: 0, flexWrap: "wrap" }}>
        <span><b>{f.totals.budget_cents > 0 && <i className="punto" style={{ background: colorVar(f.status.color) }} />}{f.status.title}</b><br /><small className="muted">{f.status.detail}</small></span>
        <div style={{ display: "flex", gap: 14, fontSize: 12 }}>
          <span><small className="muted">Entró</small><br /><b style={{ color: "var(--ok)" }}>+{soles(f.totals.income_cents)}</b>{cmp && p && <><br /><small className="muted">antes {num(p.totals.income_cents)}</small></>}</span>
          <span><small className="muted">Salió</small><br /><b style={{ color: "var(--bad)" }}>−{soles(f.totals.expense_cents)}</b>{cmp && p && <><br /><small className="muted">antes {num(p.totals.expense_to_date_cents)}</small></>}</span>
          <span><small className="muted">Ahorro</small><br /><b style={{ color: "var(--purple)" }}>{conSigno(f.totals.saving_cents)}</b>{cmp && p && <><br /><small className="muted">antes {numSigno(p.totals.saving_cents)}</small></>}</span>
        </div>
      </div>
      {(f.totals.expense_other_cents ?? 0) > 0 && <small className="muted">Además prestaste o devolviste {soles(f.totals.expense_other_cents!)} (no cuenta como gasto).</small>}
      {cmp && p && p.delta_pct !== null && <small style={{ display: "block", color: p.delta_pct <= 0 ? "var(--ok)" : "var(--bad)", fontWeight: 600 }}>{p.delta_pct <= 0 ? `Bajaste ${-p.delta_pct} %` : `Subiste ${p.delta_pct} %`} frente a {p.label}{f.period === "mes" || f.period === "anio" ? " a la misma fecha" : ""}.</small>}
    </div>
  );
}

function Principal({ f, period, cmp }: { f: Flow; period: Per; cmp: boolean }) {
  const semanas = useMemo(() => {
    if (period !== "mes") return { bars: [] as Bar[], prev: [] as number[], detalle: [] as { label: string; in: number; out: number; sav: number }[] };
    const out: Bar[] = [];
    const prev: number[] = [];
    const detalle: { label: string; in: number; out: number; sav: number }[] = [];
    f.series.forEach((s, i) => {
      const w = Math.floor(i / 7);
      const label = `${w * 7 + 1}–${Math.min(w * 7 + 7, f.series.length)}`;
      const b = out[w] ?? (out[w] = { label, value: 0, goal: 0, today: false });
      const dd = detalle[w] ?? (detalle[w] = { label, in: 0, out: 0, sav: 0 });
      b.value += s.expense_cents; dd.out += s.expense_cents; dd.in += s.income_cents; dd.sav += s.saving_cents;
      prev[w] = (prev[w] ?? 0) + (f.prev?.series[i] ?? 0);
      if (s.is_today) b.today = true;
    });
    return { bars: out.map((b) => ({ ...b, goal: Math.round(f.totals.budget_cents / out.length) })), prev, detalle };
  }, [f, period]);

  if (period === "hoy") {
    const pct = Math.round((f.totals.expense_cents / (f.totals.budget_cents || 1)) * 100);
    const color = pct >= 90 ? "rojo" : pct >= 70 ? "amarillo" : "verde";
    return (
      <div className="card">
        <div className="row" style={{ border: 0, padding: "0 0 6px" }}><span className="lbl">{etiquetaDia(hoy())}</span>{f.totals.budget_cents > 0 && <span className={`chip ${chipClass(color)}`}>{soles(f.totals.expense_cents)} de {soles(f.totals.budget_cents)} · {pct} %</span>}</div>
        <div style={{ display: "flex", gap: 14, alignItems: "center", flexWrap: "wrap" }}>
          {f.totals.budget_cents > 0 && <HalfRing pct={pct} width={140} color={ringVar(color)} />}
          <div style={{ flex: 1, minWidth: 180 }}>
            <div className="kpi" style={{ fontSize: 26 }}><CountUp value={f.totals.expense_cents} format={(v) => soles(v)} /></div>
            <small className="muted">{f.totals.budget_cents <= 0 ? "Sin meta diaria: arma tu presupuesto y aparece aquí." : f.totals.budget_cents - f.totals.expense_cents >= 0 ? `Te quedan ${soles(f.totals.budget_cents - f.totals.expense_cents)} para hoy sin tocar lo de mañana.` : `Te pasaste por ${soles(f.totals.expense_cents - f.totals.budget_cents)}; mañana la meta baja un poco.`}</small>
            {cmp && f.prev && <><br /><small className="muted">{f.prev.label}: {soles(f.prev.totals.expense_cents)}.</small></>}
          </div>
        </div>
        {f.day_timeline && f.day_timeline.length > 0 ? (
          <div style={{ marginTop: 8 }}>
            <div className="lbl" style={{ marginBottom: 4 }}>Línea de tiempo del día</div>
            <DayTimeline items={f.day_timeline} goal={f.totals.budget_cents} />
            {f.day_timeline.map((it, i) => (
              <div className="row" key={i}><span>{it.emoji} {it.label}<br /><small className="muted">{it.time}</small></span><span className="amt neg">−{soles(it.amount_cents)}</span></div>
            ))}
          </div>
        ) : <Empty emoji="☕" title="Hoy no has gastado nada aún" example="Ej.: escríbele a LucaBot “café 12” y aparece aquí en la hora exacta." action={<Link href="/nuevo" className="btn sm ghost">Anotar un gasto</Link>} />}
      </div>
    );
  }

  if (period === "7dias") {
    const bars: Bar[] = f.series.map((s) => ({ label: s.label, value: s.expense_cents, goal: s.budget_cents, today: s.is_today }));
    const total = f.totals.expense_cents;
    const overlay = cmp && f.prev ? { pts: f.prev.series, color: "#A0AEC0", label: `${f.prev.label} (mismo día de la semana)` } : undefined;
    return (
      <div className="card">
        <div className="row" style={{ border: 0, padding: "0 0 6px" }}><span className="lbl">Gasto por día · 7 días</span><b>{soles(total)}</b></div>
        <Bars bars={bars} overlay={overlay} goalLabel={`meta diaria ${soles(f.series[0]?.budget_cents ?? 0)}`} legend={f.totals.budget_cents > 0 ? [{ color: "var(--teal)", text: "dentro de meta" }, { color: "var(--bad)", text: "pasado" }] : undefined} />
        <small className="muted">Promedio {soles(Math.round(total / Math.max(1, f.series.length)))} al día {f.totals.budget_cents > 0 ? ` · ${f.series.filter((s) => s.expense_cents > s.budget_cents).length} día(s) en rojo` : ""}{total < f.totals.budget_cents ? ` · ${soles(f.totals.budget_cents - total)} bajo lo previsto` : ""}.</small>
      </div>
    );
  }

  if (period === "mes") {
    const curva = f.libre_curve ?? [];
    const real = curva.filter((c) => !c.forecast);
    const fc = curva.filter((c) => c.forecast);
    const today = f.series.findIndex((s) => s.is_today) + 1;
    const overlay = cmp && f.prev ? { pts: semanas.prev, color: "#A0AEC0", label: `${f.prev.label} por semana` } : undefined;
    // acumulado real vs presupuesto acumulado
    let acum = 0;
    const acumPts = f.series.map((s) => (acum += s.expense_cents));
    const diario = f.totals.budget_cents / Math.max(1, f.series.length);
    const hastaHoy = today || f.series.length;
    return (
      <div className="card">
        <div className="row" style={{ border: 0, padding: "0 0 6px" }}><span className="lbl">Gasto por semana · {f.label}</span><b>{soles(f.totals.expense_cents)}{f.totals.budget_cents > 0 ? ` de ${soles(f.totals.budget_cents)}` : ""}</b></div>
        <Bars bars={semanas.bars} overlay={overlay} goalLabel="presupuesto de la semana" legend={[{ color: "var(--teal)", text: "gasto" }]} />
        <div style={{ overflowX: "auto", marginTop: 6 }}>
          <table className="mt" style={{ fontSize: 11, width: "100%" }}>
            <thead><tr><th>Semana</th>{semanas.detalle.map((d) => <th key={d.label} style={{ textAlign: "right" }}>{d.label}</th>)}</tr></thead>
            <tbody>
              <tr><td>Entró</td>{semanas.detalle.map((d) => <td key={d.label} className="tnum" style={{ textAlign: "right", color: "var(--ok)" }}>{d.in ? num(d.in) : "—"}</td>)}</tr>
              <tr><td>Salió</td>{semanas.detalle.map((d) => <td key={d.label} className="tnum" style={{ textAlign: "right", color: "var(--bad)" }}>{d.out ? num(d.out) : "—"}</td>)}</tr>
              <tr><td>Ahorro</td>{semanas.detalle.map((d) => <td key={d.label} className="tnum" style={{ textAlign: "right", color: "var(--purple)" }}>{d.sav ? numSigno(d.sav) : "—"}</td>)}</tr>
            </tbody>
          </table>
        </div>
        <div className="row" style={{ border: 0, padding: "8px 0 0", fontSize: 12 }}>
          <span>Acumulado al día {hastaHoy}: <b>{soles(acumPts[hastaHoy - 1] ?? 0)}</b> {diario > 0 && <small className="muted">· presupuesto acumulado {soles(Math.round(diario * hastaHoy))}</small>}</span>
          {f.forecast_expense_cents !== undefined && <small className="muted">a este ritmo cierras en <b>{soles(f.forecast_expense_cents)}</b></small>}
        </div>
        {real.length > 0 && (
          <div style={{ marginTop: 10 }}>
            <LibreCurve curve={real} forecast={fc} redDays={[]} days={f.series.length} today={today || real.length - 1} libre={real[real.length - 1]?.libre_cents ?? 0} h={96} />
          </div>
        )}
      </div>
    );
  }

  const bars: Bar[] = f.series.map((s) => ({ label: s.label, value: s.income_cents, value2: s.expense_cents, today: s.is_today }));
  let acumAh = 0;
  const ahorroAcum = f.series.map((s) => Math.max(0, acumAh += s.saving_cents));
  const overlay = cmp && f.prev ? { pts: f.prev.series, color: "#A0AEC0", label: `gasto ${f.prev.label}` } : { pts: ahorroAcum, color: "var(--purple)", label: "ahorro acumulado" };
  return (
    <div className="card">
      <div className="row" style={{ border: 0, padding: "0 0 6px" }}><span className="lbl">Ingresos, gastos y ahorro por mes · {f.label}</span><b>ahorro {conSigno(f.totals.saving_cents)}</b></div>
      <Bars bars={bars} overlay={overlay} legend={[{ color: "var(--teal)", text: "Ingresos" }, { color: "var(--bad)", text: "Gastos" }]} />
      <small className="muted">Ahorro por mes: {f.series.filter((s) => s.saving_cents !== 0).map((s) => `${s.label} ${numSigno(s.saving_cents)}`).join(" · ") || "todavía nada apartado este año"}.</small>
    </div>
  );
}

function Ingresos({ f }: { f: Flow }) {
  const tipos = f.income_by_type ?? [];
  const reales = tipos.filter((t) => t.is_income !== false);
  const otros = tipos.filter((t) => t.is_income === false);
  return (
    <div className="card">
      <div className="row" style={{ border: 0, padding: "0 0 4px" }}><span className="lbl">Ingresos</span><b style={{ color: "var(--ok)" }}>+{soles(f.totals.income_cents)}</b></div>
      {reales.length === 0 ? <small className="muted">Sin ingresos en este periodo. Ej.: "sueldo 3500 bcp" por WhatsApp.</small> : reales.map((t) => (
        <div className="row" key={t.name}><span>{t.emoji} {t.name}</span><span className="amt pos">+{soles(t.amount_cents)}</span></div>
      ))}
      {otros.map((t) => (
        <div className="row" key={t.name} style={{ opacity: 0.8 }}><span>{t.emoji} {t.name}<br /><small className="muted">entró, no es ingreso</small></span><span className="amt muted">{soles(t.amount_cents)}</span></div>
      ))}
    </div>
  );
}

function Gastos({ f, period, compartidos, onCompartidos }: { f: Flow; period: Per; compartidos: boolean; onCompartidos: (v: boolean) => void }) {
  const [verTodo, setVerTodo] = useState(false);
  const cats = f.by_category;
  const show = verTodo ? cats : cats.slice(0, 5);
  const parts = cats.map((c, i) => ({ pct: c.pct, color: CAT_COLORS[i % CAT_COLORS.length] ?? "#888" }));
  const conComp = compartidos && f.shared;
  return (
    <div className="card">
      <div className="row" style={{ border: 0, padding: "0 0 4px" }}><span className="lbl">{period === "anio" ? "Top del año" : "Gastos por categoría"}</span><b style={{ color: "var(--bad)" }}>−{soles(f.totals.expense_cents + (conComp ? f.shared!.paid_by_others_cents : 0))}</b></div>
      {period === "mes" && (
        <div className="row" style={{ border: 0, padding: "0 0 6px" }}>
          <button type="button" className="hm-sw" aria-pressed={compartidos} onClick={() => onCompartidos(!compartidos)}><i />Incluir mi parte de compartidos</button>
          <small className="muted">{conComp ? (f.shared!.spaces.join(" · ") || "sin espacios") : compartidos ? "sin espacios compartidos" : "solo tuyos"}</small>
        </div>
      )}
      {conComp && <small className="muted" style={{ display: "block", marginBottom: 6 }}>Tu parte en lo compartido: <b>{soles(f.shared!.total_cents)}</b> ({soles(f.shared!.paid_by_me_cents)} pagado por ti, ya contado; {soles(f.shared!.paid_by_others_cents)} pagado por otros, se suma aquí).</small>}
      {cats.length === 0 ? <Empty emoji="🛒" title="Nada gastado en este periodo" example="Cuando registres un gasto, aquí ves en qué se va la plata. Ej.: “almuerzo 25 con yape”." action={<Link href="/nuevo" className="btn sm ghost">Anotar un gasto</Link>} /> : (
        <div style={{ display: "flex", gap: 12, alignItems: "flex-start" }}>
          <Donut parts={parts} size={104} center={`${cats.length} cat.`} />
          <div style={{ flex: 1, minWidth: 0 }}>
            {show.map((c, i) => (
              <div className="row" key={c.category.id} style={{ padding: "6px 0" }}>
                <span style={{ display: "flex", gap: 6, alignItems: "center", minWidth: 0 }}><i style={{ width: 10, height: 10, borderRadius: 3, background: CAT_COLORS[i % CAT_COLORS.length], flex: "none" }} /><span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{c.category.emoji} {c.category.name}</span></span>
                <span className="amt" style={{ textAlign: "right" }}>{soles(c.amount_cents)} <small className="muted">{c.pct} %</small>{conComp && c.shared_cents ? <small style={{ display: "block", color: "var(--purple)", fontWeight: 600, fontSize: 10 }}>+{num(c.shared_cents)} compartido</small> : null}</span>
              </div>
            ))}
            {cats.length > 5 && <button className="link" style={{ background: "none", border: 0, padding: "6px 0" }} onClick={() => setVerTodo(!verTodo)}>{verTodo ? "ver menos" : `ver las ${cats.length} ›`}</button>}
            {period === "anio" && <Link href="/reportes" className="link" style={{ display: "block", padding: "6px 0" }}>Ver el año completo en Reportes ›</Link>}
          </div>
        </div>
      )}
    </div>
  );
}

function Ahorro({ f, period }: { f: Flow; period: Per }) {
  const pct = f.totals.income_cents ? Math.round((f.totals.saving_cents / f.totals.income_cents) * 100) : 0;
  const meta = Math.round(f.totals.income_cents * 0.2);
  const unidad = period === "7dias" ? "de la semana" : period === "mes" ? "del mes" : period === "anio" ? "del año" : "de hoy";
  return (
    <div className="card">
      <div className="row" style={{ border: 0, padding: "0 0 4px" }}><span className="lbl">Ahorro</span>{meta > 0 && <small className="muted">meta {unidad} {soles(meta)} (20 %)</small>}</div>
      {f.totals.saving_cents === 0 ? (
        <small className="muted">No moviste nada a ahorro en este periodo. Ej.: "pasé 200 a ahorro bcp" y se cuenta aquí.{meta > 0 ? ` Tu 20 % ${unidad} serían ${soles(meta)}.` : ""}</small>
      ) : (
        <>
          <b style={{ color: "var(--purple)", fontSize: 15 }}>{f.totals.saving_cents < 0 ? "Retiraste de tu ahorro" : "Apartaste"} {soles(Math.abs(f.totals.saving_cents))}{f.totals.income_cents > 0 ? ` · ${Math.abs(pct)} % del ingreso` : ""}</b>
          <div className="bar" style={{ margin: "8px 0 4px" }}><i style={{ width: `${Math.max(0, Math.min(100, pct * 5))}%`, background: pct >= 20 ? "var(--purple)" : "var(--warn)" }} /></div>
          <small className="muted">{pct >= 20 ? "Cumpliste el 20 %. " : meta > 0 ? `Te faltan ${soles(Math.max(0, meta - f.totals.saving_cents))} para el 20 %. ` : ""}Lo que pasó a tus cuentas "para guardar" menos lo que retiraste.</small>
        </>
      )}
    </div>
  );
}

function PorDonde({ f }: { f: Flow }) {
  const parts = f.by_account.map((a, i) => ({ pct: a.pct, color: CAT_COLORS[(i + 1) % CAT_COLORS.length] ?? "#888" }));
  const credito = f.totals.credit_pct ?? 0;
  return (
    <div className="card">
      <div className="lbl" style={{ marginBottom: 6 }}>Por dónde pagas</div>
      {f.by_account.length === 0 ? <small className="muted">Sin gastos aún. Cuando registres uno, aquí ves si salió por Yape, tarjeta o efectivo.</small> : (
        <>
          <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
            <Donut parts={parts} size={64} />
            <div style={{ fontSize: 12, minWidth: 0, whiteSpace: "nowrap" }}>
              {f.by_account.slice(0, 4).map((a, i) => (
                <div key={a.account.id} style={{ display: "flex", gap: 6, alignItems: "center" }}><i style={{ width: 9, height: 9, borderRadius: 3, background: CAT_COLORS[(i + 1) % CAT_COLORS.length], flex: "none" }} />{a.account.name} · {a.pct} %</div>
              ))}
            </div>
          </div>
          {credito > 0 && <small className="muted" style={{ display: "block", marginTop: 6 }}>{credito} % salió con tarjeta de crédito. <Link href="/tarjetas" className="link">Ver tarjetas (cortes, pagos y cuotas) ›</Link></small>}
        </>
      )}
    </div>
  );
}

function Regla({ f }: { f: Flow }) {
  const r = f.rule_503020;
  if (!r) return <div className="card"><div className="lbl" style={{ marginBottom: 6 }}>50 / 30 / 20</div><small className="muted">Se calcula por semana, mes y año con lo que entró.</small></div>;
  const filas: [string, number, number, string, boolean][] = [["Necesidades", 50, r.necesidad_pct, "var(--purple)", r.necesidad_pct > 50], ["Gustos", 30, r.gusto_pct, "var(--warn)", r.gusto_pct > 30], ["Ahorro", 20, r.ahorro_pct, "var(--teal)", r.ahorro_pct < 20]];
  return (
    <div className="card">
      <div className="row" style={{ border: 0, padding: "0 0 6px" }}><span className="lbl">50 / 30 / 20</span><small className="muted">sobre {soles(f.totals.income_cents)}</small></div>
      {filas.map(([n, m, v, c, mal]) => (
        <div key={n}>
          <div className="row" style={{ border: 0, padding: "3px 0 2px", fontSize: 12 }}><span>{n} <small className="muted">meta {m} %</small></span><b style={{ color: mal ? "var(--bad)" : "var(--ok)" }}>{v} %</b></div>
          <div className="bar" style={{ height: 6 }}><i style={{ width: `${Math.max(0, Math.min(100, v))}%`, background: c }} /></div>
          {n === "Necesidades" && r.necesidad_fija_pct !== undefined && <small className="muted" style={{ fontSize: 11 }}>Obligatorios {r.necesidad_fija_pct} % · Necesarios {r.necesidad_variable_pct} %</small>}
        </div>
      ))}
    </div>
  );
}

function Hormiga({ f, period }: { f: Flow; period: Per }) {
  const t = PER_SUF[period];
  return (
    <div className="card">
      <div className="row" style={{ border: 0, padding: "0 0 4px" }}><span className="lbl"><Icono n="hormiga" size={16} style={{ marginRight: 6 }} />Hormiga</span>{f.hormiga.count > 0 && <span className="chip c-warn">{soles(f.hormiga.amount_cents)}</span>}</div>
      {f.hormiga.count === 0 ? <small className="muted">Sin gastos chicos {t}. Hormiga = gastos menores de {soles(moneda().hormiga_cents)}.</small> : (
        <small className="muted">{f.hormiga.count} {f.hormiga.count === 1 ? "gasto menor" : "gastos menores"} de {soles(moneda().hormiga_cents)} {t}. {period === "mes" ? `Al año serían ≈ ${num(f.hormiga.amount_cents * 12)}.` : "Suman más de lo que parece."}</small>
      )}
    </div>
  );
}

/** Movimientos entre tus cuentas (P:398): no cambian Entró ni Salió. */
function Transferencias({ f, period }: { f: Flow; period: Per }) {
  const t = f.transfers;
  if (!t) return null;
  return (
    <div className="card">
      <div className="row" style={{ border: 0, padding: "0 0 4px" }}><span className="lbl">Movimientos entre tus cuentas · {PER_SUF[period]}</span><b>{t.total_cents ? soles(t.total_cents) : "—"}</b></div>
      {t.items.length === 0 ? <small className="muted">Sin movimientos entre cuentas en este periodo. Ej.: "pasé 200 a ahorro" o el pago de la tarjeta aparecen aquí.</small> : t.items.map((it) => (
        <div className="row" key={it.id}><span>{it.label}<br /><small className="muted">{it.from} → {it.to}{it.to_saving ? " · ahorro" : ""} · {it.when}</small></span><span className="amt">↔ {soles(it.amount_cents)}</span></div>
      ))}
      {t.count > t.items.length && <small className="muted">+{t.count - t.items.length} más en <Link href="/transacciones" className="link">Transacciones</Link>.</small>}
      <p className="hint">No cambian Entró ni Salió: la plata sigue siendo tuya, solo cambió de bolsillo. Por eso no entran al gráfico.</p>
    </div>
  );
}
