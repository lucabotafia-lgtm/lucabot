"use client";

import Link from "next/link";
import { api, hoy } from "@/lib/api";
import { capitalizar, diaSemanaNum, fechaCorta, fechaLarga, num, saludo, semaforoEmoji, soles } from "@/lib/format";
import type { Home } from "@/lib/types";
import { useQuery } from "@/components/useQuery";
import { CountUp, Empty, ErrorCard, HalfRing, Ring, Sk, SkCard, chipClass, colorVar, ringVar, useIsPC } from "@/components/ui";
import { LibreCurve } from "@/components/charts";

export default function HomePage() {
  const { data, loading, error, refetch } = useQuery(() => api.home(), []);
  const pc = useIsPC();

  if (error) return <ErrorCard msg={error} retry={refetch} />;
  if (loading || !data) return <HomeSkeleton />;
  const h = data;

  return (
    <div className="fade-up">
      <Hero h={h} />
      <div style={{ height: 10 }} />
      {pc ? (
        <div className="grid-home">
          {/* Izquierda en PC: Hoy + Tu plata hoy + Compromisos */}
          <div style={{ display: "grid", gap: 10, minWidth: 0 }}>
            <HoyCard h={h} />
            <PlataCard h={h} />
            <CompromisosCard h={h} />
          </div>
          {/* Derecha en PC: Libre + Pendientes */}
          <div style={{ display: "grid", gap: 10, minWidth: 0 }}>
            <LibreCard h={h} />
            <SinPresupuestoCard h={h} />
            <PendientesCard h={h} />
          </div>
        </div>
      ) : (
        <div style={{ display: "grid", gap: 10 }}>
          <LibreCard h={h} />
          <SinPresupuestoCard h={h} />
          <HoyCard h={h} />
          <PendientesCard h={h} />
          <PlataCard h={h} />
          <CompromisosCard h={h} />
        </div>
      )}
    </div>
  );
}

function Hero({ h }: { h: Home }) {
  const s = saludo(h.greeting.period);
  const g = h.gamification;
  return (
    <div className="hero" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
      <div>
        <div style={{ fontSize: 18, fontWeight: 700, fontFamily: "var(--display)" }}>{s.text}, {h.user.name} {s.icon}</div>
        <div style={{ fontSize: 12, opacity: 0.92 }}>{capitalizar(fechaLarga(hoy()))}</div>
      </div>
      {g && (
        <div style={{ textAlign: "right", fontSize: 12, minWidth: 150 }}>
          <b>💎 {g.level_name} · {g.points.toLocaleString("en-US")} PL</b>
          <div style={{ whiteSpace: "nowrap" }}>🔥 {g.streak_days} días · récord {g.record_days}</div>
          <div className="bar" style={{ background: "rgba(255,255,255,.3)", marginTop: 6, height: 6 }}><i style={{ width: `${g.level_pct}%`, background: "#fff" }} /></div>
        </div>
      )}
    </div>
  );
}

/** Módulo onboarding: si el mes no tiene presupuesto, invita a armarlo con el paso 50/30/20 de la bienvenida. */
function SinPresupuestoCard({ h }: { h: Home }) {
  if (h.month.budget_total_cents > 0) return null;
  return (
    <Link href="/bienvenida?paso=presupuesto" className="card ob-presu-card">
      <span className="ob-presu-ico">🎯</span>
      <span style={{ flex: 1 }}><b>Aún no tienes presupuesto</b><small>Armarlo en 1 minuto con la regla 50/30/20</small></span>
      <span className="link">Armar ›</span>
    </Link>
  );
}

function LibreCard({ h }: { h: Home }) {
  const m = h.month;
  // el semáforo lo decide el API (70/90, o 60/80 si el ingreso es variable)
  const ringColor = ringVar(m.libre_used_color ?? (m.libre_used_pct >= 90 ? "rojo" : m.libre_used_pct >= 70 ? "amarillo" : "verde"));
  return (
    <div className="card">
      <div className="row" style={{ border: 0, padding: "0 0 4px" }}>
        <span className="lbl">Libre para gastar · {m.label}</span>
        <small className="muted">día {m.day} de {m.days_in_month}</small>
      </div>
      <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="kpi" style={{ color: "var(--teal-d)", fontSize: 32 }}><CountUp value={m.libre_cents} format={(v) => soles(v)} /></div>
          <div style={{ fontSize: 13 }}><b>{soles(m.libre_per_day_cents)} al día · {m.days_left} días</b></div>
          <small className="muted">Lo que te queda sin tocar compromisos ni ahorro</small>
        </div>
        <div style={{ textAlign: "center", flex: "none" }}>
          <Ring pct={m.libre_used_pct} size={76} color={ringColor} label={`${m.libre_used_pct} % del Libre del mes ya usado`} />
          <div style={{ fontSize: 11, color: "var(--muted)", lineHeight: 1.2 }}>del Libre del mes<br />ya usado</div>
        </div>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, margin: "10px 0 8px" }}>
        <Link href="/flujo?p=mes" className="tile"><small>Ingresos de {m.label}</small><b style={{ color: "var(--ok)" }}>+{soles(m.income_cents)}</b></Link>
        <Link href="/flujo?p=mes" className="tile"><small>Gastos de {m.label}</small><b style={{ color: "var(--bad)" }}>−{soles(m.expense_cents)}</b></Link>
      </div>
      <Link href="/flujo?p=mes" style={{ display: "block" }}>
        <LibreCurve curve={m.curve} forecast={m.curve_forecast} redDays={m.red_days} days={m.days_in_month} today={m.day} libre={m.libre_cents}
          note={`el ${m.days_in_month}: ${num(Math.round((m.curve_forecast.at(-1)?.libre_cents ?? 0) / 100) * 100)} · ${m.status.detail.split("·").pop()?.trim() ?? ""}`} />
      </Link>
      <Link href="/flujo?p=mes" className="row" style={{ borderTop: "1px solid var(--line)", borderBottom: 0, padding: "8px 0 0", marginTop: 6 }}>
        <span><b>{semaforoEmoji(m.status.color)} {m.status.title}</b><br /><small className="muted">{m.status.detail}</small></span>
        <span className="link">Flujo ›</span>
      </Link>
    </div>
  );
}

function HoyCard({ h }: { h: Home }) {
  const t = h.today;
  return (
    <Link href="/flujo?p=hoy" className="card" style={{ display: "block" }}>
      <div className="row" style={{ border: 0, padding: "0 0 6px" }}>
        <span className="lbl">Hoy · {diaSemanaNum(hoy())}</span>
        <span className="link">Flujo del día ›</span>
      </div>
      <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="kpi" style={{ fontSize: 24 }}><CountUp value={t.spent_cents} format={(v) => soles(v)} /> <small style={{ fontSize: 12, fontWeight: 400, color: "var(--muted)", fontFamily: "var(--body)" }}>de {soles(t.goal_cents)}</small></div>
          <div style={{ margin: "4px 0" }}>
            <span className={`chip ${chipClass(t.color)}`}>{semaforoEmoji(t.color)} {t.color === "verde" ? "dentro de meta" : t.color === "amarillo" ? "cerca de la meta" : "pasado de la meta"}</span>
          </div>
          <small className="muted">{t.left_cents >= 0 ? `quedan ${soles(t.left_cents)} hoy` : `te pasaste por ${soles(-t.left_cents)}`}</small>
        </div>
        <div style={{ flex: "none" }}><HalfRing pct={t.pct} width={112} color={ringVar(t.color)} label={`${t.pct} % de la meta de hoy`} /></div>
      </div>
      <div className="row" style={{ border: 0, borderTop: "1px solid var(--line)", padding: "8px 0 0", marginTop: 6 }}>
        <small><b>🔥 {t.streak_days} {t.streak_days === 1 ? "día" : "días"}</b> en verde</small>
        <div style={{ display: "flex", gap: 6, alignItems: "center" }} aria-label="Semana">
          {t.week.map((d, i) => (
            <div key={i} style={{ textAlign: "center", fontSize: 10, color: d.is_today ? "var(--teal-d)" : "var(--muted)", fontWeight: d.is_today ? 700 : 400 }}>
              <div style={{ width: 14, height: 14, borderRadius: "50%", margin: "0 auto 1px", background: d.color ? colorVar(d.color) : "transparent", border: d.color ? 0 : "1px dashed var(--muted)", outline: d.is_today ? "2px solid var(--teal)" : undefined, outlineOffset: 1 }} />
              {d.weekday}
            </div>
          ))}
        </div>
      </div>
    </Link>
  );
}

function PendientesCard({ h }: { h: Home }) {
  const p = h.pending;
  const vacio = p.por_confirmar === 0 && p.por_clasificar === 0 && !p.card_payment;
  return (
    <div className="card">
      <div className="row" style={{ border: 0, padding: "0 0 6px" }}>
        <span className="lbl">Pendientes</span>
        {p.total > 0 ? <span className="chip c-bad">{p.total}</span> : <span className="chip c-ok">al día</span>}
      </div>
      {vacio ? (
        <small className="muted">Nada por confirmar ni clasificar. Lo que registres por WhatsApp aparece aquí si falta un dato.</small>
      ) : (
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
          {p.por_confirmar > 0 && <Link href="/transacciones?estado=por_confirmar" className="chip c-warn">🎙️ {p.por_confirmar} por confirmar</Link>}
          {p.por_clasificar > 0 && <Link href="/transacciones?estado=por_clasificar" className="chip c-pur">📥 {p.por_clasificar} por clasificar</Link>}
          <Link href="/transacciones" className="link" style={{ marginLeft: "auto" }}>Transacciones ›</Link>
        </div>
      )}
      {p.card_payment && (
        <Link href="/mas#compromisos" className="row" style={{ border: 0, padding: "8px 0 0" }}>
          <span>💳 <b>Pago {p.card_payment.name} en {p.card_payment.due_in_days} días</b> <small className="muted">{soles(p.card_payment.amount_cents)}</small></span>
          <span className="link">Compromisos ›</span>
        </Link>
      )}
    </div>
  );
}

function PlataCard({ h }: { h: Home }) {
  const m = h.money;
  return (
    <div className="card">
      <div className="lbl" style={{ marginBottom: 8 }}>Tu plata hoy · todas las cuentas</div>
      <div style={{ display: "grid", gap: 8, gridTemplateColumns: "repeat(auto-fit, minmax(96px, 1fr))" }}>
        <Link href="/mas#cuentas" className="tile"><small>💵 Disponible</small><b className="tnum"><CountUp value={m.disponible_cents} format={(v) => soles(v)} /></b><small>en cuentas</small></Link>
        <Link href="/mas#metas" className="tile"><small>💎 Ahorrado</small><b className="tnum"><CountUp value={m.ahorrado_cents} format={(v) => soles(v)} /></b><small>en metas</small></Link>
        <Link href="/mas#cuentas" className="tile"><small>💰 Total</small><b className="tnum"><CountUp value={m.total_cents} format={(v) => soles(v)} /></b><small>disponible + ahorrado</small></Link>
      </div>
    </div>
  );
}

function CompromisosCard({ h }: { h: Home }) {
  return (
    <div className="card">
      <div className="row" style={{ border: 0, padding: "0 0 4px" }}>
        <span className="lbl">Compromisos pendientes · {h.month.label}</span>
        <Link href="/mas#compromisos" className="link">ver todos ›</Link>
      </div>
      {h.commitments.length === 0 ? (
        <Empty emoji="🧾" title="Sin compromisos este mes" example="Ej.: Alquiler S/. 1,400 el 21. Agrégalos en Más › Compromisos y se descuentan de tu Libre." action={<Link href="/mas#compromisos" className="btn sm ghost">Agregar compromiso</Link>} />
      ) : h.commitments.map((k) => (
        <div className="row" key={`${k.id}-${k.due_date}`}>
          <span>{k.paid ? "✅ " : ""}{k.emoji} {k.name} · {fechaCorta(k.due_date)}{k.paid ? <small className="muted"> · pagado</small> : null}</span>
          <span className={`amt ${k.paid ? "muted" : "neg"}`}>−{soles(k.amount_cents)}</span>
        </div>
      ))}
      {h.commitments_total > h.commitments.length && <small className="muted" style={{ display: "block", paddingTop: 6 }}>+{h.commitments_total - h.commitments.length} más · total {num(h.commitments.reduce((s, k) => s + k.amount_cents, 0))} en estos tres</small>}
    </div>
  );
}

function HomeSkeleton() {
  return (
    <div aria-busy="true">
      <div className="hero" style={{ opacity: 0.6 }}><Sk h={18} w={200} /><div style={{ height: 6 }} /><Sk h={12} w={120} /></div>
      <div style={{ height: 10 }} />
      <div className="grid-home">
        <div style={{ display: "grid", gap: 10 }}><SkCard lines={2} /><SkCard lines={1} /><SkCard lines={3} /></div>
        <div style={{ display: "grid", gap: 10 }}><SkCard lines={5} tall /><SkCard lines={1} /></div>
      </div>
    </div>
  );
}
