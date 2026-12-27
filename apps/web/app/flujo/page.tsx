"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useMemo, useState } from "react";
import { api, hoy } from "@/lib/api";
import { etiquetaDia, num, semaforoEmoji, soles } from "@/lib/format";
import type { Flow } from "@/lib/types";
import { useQuery } from "@/components/useQuery";
import { Bars, CAT_COLORS, DayTimeline, Donut, LibreCurve, type Bar } from "@/components/charts";
import { CountUp, Empty, ErrorCard, HalfRing, PageTitle, PeriodBar, SkCard, chipClass, colorVar, ringVar, useIsPC, type Per } from "@/components/ui";

const PER_MAP: Record<string, Per> = { hoy: "hoy", "7dias": "7dias", mes: "mes", anio: "anio" };

export default function Page() {
  return <Suspense fallback={<SkCard lines={6} />}><Flujo /></Suspense>;
}

function Flujo() {
  const sp = useSearchParams();
  const pc = useIsPC();
  const [period, setPeriod] = useState<Per>(PER_MAP[sp.get("p") ?? ""] ?? "mes");
  const [offset, setOffset] = useState(0);
  const [cuenta, setCuenta] = useState("");
  const accounts = useQuery(() => api.accounts(), []);
  const flow = useQuery(() => api.flow(period, offset, cuenta || undefined), [period, offset, cuenta]);
  const f = flow.data;

  return (
    <div className="fade-up">
      <PageTitle extra={pc ? <Link href="/presupuestos" className="btn sm ghost">🎯 Ajustar presupuesto</Link> : undefined}>Flujo de caja</PageTitle>
      <PeriodBar period={period} onPeriod={setPeriod} offset={offset} onOffset={setOffset} label={f?.label ?? ""} />
      <div className="chips" role="group" aria-label="Cuenta" style={{ marginBottom: 10 }}>
        <button aria-pressed={cuenta === ""} onClick={() => setCuenta("")}>Todas</button>
        {accounts.data?.items.map((a) => <button key={a.id} aria-pressed={cuenta === a.id} onClick={() => setCuenta(a.id)}>{a.name}</button>)}
      </div>

      {flow.error && <ErrorCard msg={flow.error} retry={flow.refetch} />}
      {!f && !flow.error && <div style={{ display: "grid", gap: 10 }}><SkCard lines={1} /><SkCard lines={5} tall /><SkCard lines={3} /></div>}

      {f && pc && (
        <div style={{ display: "grid", gap: 10, gridTemplateColumns: "minmax(0, 1.6fr) minmax(0, 1fr)", alignItems: "start" }}>
          <div style={{ display: "grid", gap: 10, minWidth: 0 }}>
            <Estado f={f} />
            <Principal f={f} period={period} />
            <div style={{ display: "grid", gap: 10, gridTemplateColumns: "repeat(3, minmax(0, 1fr))" }}>
              <PorDonde f={f} />
              <Regla f={f} />
              <Hormiga f={f} period={period} />
            </div>
          </div>
          <div style={{ display: "grid", gap: 10, minWidth: 0 }}>
            <Ingresos f={f} />
            <Gastos f={f} />
            <Ahorro f={f} />
          </div>
        </div>
      )}
      {f && !pc && (
        <div style={{ display: "grid", gap: 10 }}>
          <Estado f={f} />
          <Principal f={f} period={period} />
          <Ingresos f={f} />
          <Gastos f={f} />
          <Ahorro f={f} />
          <div className="scrollx" style={{ display: "grid", gridAutoFlow: "column", gridAutoColumns: "minmax(230px, 1fr)", gap: 10, paddingBottom: 4 }}>
            <PorDonde f={f} />
            <Regla f={f} />
            <Hormiga f={f} period={period} />
          </div>
        </div>
      )}
    </div>
  );
}

function Estado({ f }: { f: Flow }) {
  return (
    <div className="card" style={{ borderLeft: `4px solid ${colorVar(f.status.color)}`, padding: "10px 14px" }}>
      <div className="row" style={{ border: 0, padding: 0, flexWrap: "wrap" }}>
        <span><b>{semaforoEmoji(f.status.color)} {f.status.title}</b><br /><small className="muted">{f.status.detail}</small></span>
        <div style={{ display: "flex", gap: 14, fontSize: 12 }}>
          <span><small className="muted">Entró</small><br /><b style={{ color: "var(--ok)" }}>+{soles(f.totals.income_cents)}</b></span>
          <span><small className="muted">Salió</small><br /><b style={{ color: "var(--bad)" }}>−{soles(f.totals.expense_cents)}</b></span>
          <span><small className="muted">Ahorro</small><br /><b style={{ color: "var(--purple)" }}>{soles(f.totals.saving_cents)}</b></span>
        </div>
      </div>
      {(f.totals.expense_other_cents ?? 0) > 0 && <small className="muted">Además prestaste o devolviste {soles(f.totals.expense_other_cents!)} (no cuenta como gasto).</small>}
    </div>
  );
}

function Principal({ f, period }: { f: Flow; period: Per }) {
  const semanas = useMemo(() => {
    if (period !== "mes") return [];
    const out: Bar[] = [];
    f.series.forEach((s, i) => {
      const w = Math.floor(i / 7);
      const b = out[w] ?? (out[w] = { label: `${i + 1}–${Math.min(i + 7, f.series.length)}`, value: 0, goal: 0, today: false });
      b.value += s.expense_cents; b.goal = (b.goal ?? 0) + s.budget_cents / f.series.length * 1; if (s.is_today) b.today = true;
    });
    return out.map((b) => ({ ...b, goal: Math.round((f.totals.budget_cents / out.length)) }));
  }, [f, period]);

  if (period === "hoy") {
    const pct = Math.round((f.totals.expense_cents / (f.totals.budget_cents || 1)) * 100);
    const color = pct >= 90 ? "rojo" : pct >= 70 ? "amarillo" : "verde";
    return (
      <div className="card">
        <div className="row" style={{ border: 0, padding: "0 0 6px" }}><span className="lbl">{etiquetaDia(hoy())}</span><span className={`chip ${chipClass(color)}`}>{soles(f.totals.expense_cents)} de {soles(f.totals.budget_cents)} · {pct} %</span></div>
        <div style={{ display: "flex", gap: 14, alignItems: "center", flexWrap: "wrap" }}>
          <HalfRing pct={pct} width={140} color={ringVar(color)} />
          <div style={{ flex: 1, minWidth: 180 }}>
            <div className="kpi" style={{ fontSize: 26 }}><CountUp value={f.totals.expense_cents} format={(v) => soles(v)} /></div>
            <small className="muted">{f.totals.budget_cents - f.totals.expense_cents >= 0 ? `Te quedan ${soles(f.totals.budget_cents - f.totals.expense_cents)} para hoy sin tocar lo de mañana.` : `Te pasaste por ${soles(f.totals.expense_cents - f.totals.budget_cents)}; mañana la meta baja un poco.`}</small>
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
        ) : <Empty emoji="☕" title="Hoy no has gastado nada aún" example="Ej.: escríbele a LucaBot “café 12” y aparece aquí en la hora exacta." />}
      </div>
    );
  }

  if (period === "7dias") {
    const bars: Bar[] = f.series.map((s) => ({ label: s.label, value: s.expense_cents, goal: s.budget_cents, today: s.is_today }));
    const total = f.totals.expense_cents;
    return (
      <div className="card">
        <div className="row" style={{ border: 0, padding: "0 0 6px" }}><span className="lbl">Gasto por día · 7 días</span><b>{soles(total)}</b></div>
        <Bars bars={bars} goalLabel={`meta diaria ${soles(f.series[0]?.budget_cents ?? 0)}`} legend={[{ color: "var(--teal)", text: "dentro de meta" }, { color: "var(--bad)", text: "pasado" }]} />
        <small className="muted">Promedio {soles(Math.round(total / Math.max(1, f.series.length)))} al día · {f.series.filter((s) => s.expense_cents > s.budget_cents).length} día(s) en rojo.</small>
      </div>
    );
  }

  if (period === "mes") {
    const curva = f.libre_curve ?? [];
    const real = curva.filter((c) => !c.forecast);
    const fc = curva.filter((c) => c.forecast);
    const today = f.series.findIndex((s) => s.is_today) + 1;
    return (
      <div className="card">
        <div className="row" style={{ border: 0, padding: "0 0 6px" }}><span className="lbl">Gasto por semana · {f.label}</span><b>{soles(f.totals.expense_cents)} de {soles(f.totals.budget_cents)}</b></div>
        <Bars bars={semanas} goalLabel="presupuesto de la semana" legend={[{ color: "var(--teal)", text: "gasto" }]} />
        {real.length > 0 && (
          <div style={{ marginTop: 10 }}>
            <LibreCurve curve={real} forecast={fc} redDays={[]} days={f.series.length} today={today || real.length - 1} libre={real[real.length - 1]?.libre_cents ?? 0} h={96} />
          </div>
        )}
      </div>
    );
  }

  const bars: Bar[] = f.series.map((s) => ({ label: s.label, value: s.income_cents, value2: s.expense_cents, today: s.is_today }));
  return (
    <div className="card">
      <div className="row" style={{ border: 0, padding: "0 0 6px" }}><span className="lbl">Ingresos y gastos por mes · {f.label}</span><b>ahorro {soles(f.totals.saving_cents)}</b></div>
      <Bars bars={bars} legend={[{ color: "var(--teal)", text: "Ingresos" }, { color: "var(--bad)", text: "Gastos" }]} />
    </div>
  );
}

function Ingresos({ f }: { f: Flow }) {
  const tipos = f.income_by_type ?? [];
  return (
    <div className="card">
      <div className="row" style={{ border: 0, padding: "0 0 4px" }}><span className="lbl">Ingresos</span><b style={{ color: "var(--ok)" }}>+{soles(f.totals.income_cents)}</b></div>
      {tipos.length === 0 ? <small className="muted">Sin ingresos en este periodo. Ej.: "sueldo 3500 bcp" por WhatsApp.</small> : tipos.map((t) => (
        <div className="row" key={t.name}><span>{t.emoji} {t.name}</span><span className="amt pos">+{soles(t.amount_cents)}</span></div>
      ))}
    </div>
  );
}

function Gastos({ f }: { f: Flow }) {
  const [verTodo, setVerTodo] = useState(false);
  const cats = f.by_category;
  const show = verTodo ? cats : cats.slice(0, 5);
  const parts = cats.map((c, i) => ({ pct: c.pct, color: CAT_COLORS[i % CAT_COLORS.length] ?? "#888" }));
  return (
    <div className="card">
      <div className="row" style={{ border: 0, padding: "0 0 4px" }}><span className="lbl">Gastos por categoría</span><b style={{ color: "var(--bad)" }}>−{soles(f.totals.expense_cents)}</b></div>
      {cats.length === 0 ? <Empty emoji="🛒" title="Nada gastado en este periodo" example="Cuando registres un gasto, aquí ves en qué se va la plata." /> : (
        <div style={{ display: "flex", gap: 12, alignItems: "flex-start" }}>
          <Donut parts={parts} size={104} center={`${cats.length} cat.`} />
          <div style={{ flex: 1, minWidth: 0 }}>
            {show.map((c, i) => (
              <div className="row" key={c.category.id} style={{ padding: "6px 0" }}>
                <span style={{ display: "flex", gap: 6, alignItems: "center", minWidth: 0 }}><i style={{ width: 10, height: 10, borderRadius: 3, background: CAT_COLORS[i % CAT_COLORS.length], flex: "none" }} /><span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{c.category.emoji} {c.category.name}</span></span>
                <span className="amt">{soles(c.amount_cents)} <small className="muted">{c.pct} %</small></span>
              </div>
            ))}
            {cats.length > 5 && <button className="link" style={{ background: "none", border: 0, padding: "6px 0" }} onClick={() => setVerTodo(!verTodo)}>{verTodo ? "ver menos" : `ver las ${cats.length} ›`}</button>}
          </div>
        </div>
      )}
    </div>
  );
}

function Ahorro({ f }: { f: Flow }) {
  const pct = f.totals.income_cents ? Math.round((f.totals.saving_cents / f.totals.income_cents) * 100) : 0;
  return (
    <div className="card">
      <div className="lbl" style={{ marginBottom: 4 }}>Ahorro</div>
      {f.totals.saving_cents === 0 ? (
        <small className="muted">No moviste nada a ahorro en este periodo. Ej.: "pasé 200 a ahorro bcp" y se cuenta aquí.</small>
      ) : (
        <>
          <b style={{ color: "var(--purple)", fontSize: 15 }}>Apartaste {soles(f.totals.saving_cents)} · {pct} % del ingreso</b>
          <div className="bar" style={{ margin: "8px 0 4px" }}><i style={{ width: `${Math.min(100, pct)}%`, background: "var(--purple)" }} /></div>
          <small className="muted">Dinero que pasó a una cuenta "para guardar". No entra al gasto.</small>
        </>
      )}
    </div>
  );
}

function PorDonde({ f }: { f: Flow }) {
  const parts = f.by_account.map((a, i) => ({ pct: a.pct, color: CAT_COLORS[(i + 1) % CAT_COLORS.length] ?? "#888" }));
  return (
    <div className="card">
      <div className="lbl" style={{ marginBottom: 6 }}>Por dónde pagas</div>
      {f.by_account.length === 0 ? <small className="muted">Sin gastos aún.</small> : (
        <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
          <Donut parts={parts} size={64} />
          <div style={{ fontSize: 12, minWidth: 0, whiteSpace: "nowrap" }}>
            {f.by_account.slice(0, 4).map((a, i) => (
              <div key={a.account.id} style={{ display: "flex", gap: 6, alignItems: "center" }}><i style={{ width: 9, height: 9, borderRadius: 3, background: CAT_COLORS[(i + 1) % CAT_COLORS.length], flex: "none" }} />{a.account.name} · {a.pct} %</div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function Regla({ f }: { f: Flow }) {
  const r = f.rule_503020;
  if (!r) return <div className="card"><div className="lbl" style={{ marginBottom: 6 }}>50 / 30 / 20</div><small className="muted">Se calcula por semana, mes y año.</small></div>;
  const filas: [string, number, number, string, boolean][] = [["Necesidades", 50, r.necesidad_pct, "var(--purple)", r.necesidad_pct > 50], ["Gustos", 30, r.gusto_pct, "var(--warn)", r.gusto_pct > 30], ["Ahorro", 20, r.ahorro_pct, "var(--teal)", r.ahorro_pct < 20]];
  return (
    <div className="card">
      <div className="row" style={{ border: 0, padding: "0 0 6px" }}><span className="lbl">50 / 30 / 20</span><small className="muted">sobre {soles(f.totals.income_cents)}</small></div>
      {filas.map(([n, m, v, c, mal]) => (
        <div key={n}>
          <div className="row" style={{ border: 0, padding: "3px 0 2px", fontSize: 12 }}><span>{n} <small className="muted">meta {m} %</small></span><b style={{ color: mal ? "var(--bad)" : "var(--ok)" }}>{v} %</b></div>
          <div className="bar" style={{ height: 6 }}><i style={{ width: `${Math.min(100, v)}%`, background: c }} /></div>
        </div>
      ))}
    </div>
  );
}

function Hormiga({ f, period }: { f: Flow; period: Per }) {
  const t = period === "hoy" ? "hoy" : period === "7dias" ? "esta semana" : period === "mes" ? "este mes" : "este año";
  return (
    <div className="card">
      <div className="row" style={{ border: 0, padding: "0 0 4px" }}><span className="lbl">🐜 Hormiga</span>{f.hormiga.count > 0 && <span className="chip c-warn">{soles(f.hormiga.amount_cents)}</span>}</div>
      {f.hormiga.count === 0 ? <small className="muted">Sin gastos chicos {t}. Hormiga = gastos menores de S/. 15.</small> : (
        <small className="muted">{f.hormiga.count} {f.hormiga.count === 1 ? "gasto menor" : "gastos menores"} de S/. 15 {t}. {period === "mes" ? `Al año serían ≈ ${num(f.hormiga.amount_cents * 12)}.` : "Suman más de lo que parece."}</small>
      )}
    </div>
  );
}

