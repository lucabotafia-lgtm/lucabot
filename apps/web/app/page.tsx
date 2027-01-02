"use client";

import { Icono } from "@/components/Icono";
import { sym } from "@/lib/moneda";
import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { api, hoy } from "@/lib/api";
import { apiHome, type HomeExtra as Home } from "@/lib/api.home";
import { apiMetas } from "@/lib/api.metas";
import { capitalizar, conSigno, diaSemanaNum, dolares, enDias, fechaCorta, fechaLarga, num, saludo, soles } from "@/lib/format";
import { useQuery } from "@/components/useQuery";
import { CountUp, Empty, ErrorCard, HalfRing, Ring, Sk, SkCard, Toast, chipClass, colorVar, ringVar, useIsPC, useToast } from "@/components/ui";
import { LibreCurve } from "@/components/charts";
import { BankBadge } from "@/components/BankBadge";

export default function HomePage() {
  const { data, loading, error, refetch, setData } = useQuery(() => apiHome.home(), []);
  const pc = useIsPC();
  useEffect(() => { const f = () => { void refetch(); }; window.addEventListener("lb:home", f); return () => window.removeEventListener("lb:home", f); }, [refetch]);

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
            <ReporteListoCard h={h} onDone={() => setData({ ...h, report_ready: null })} />
            <CierreMesCard h={h} onDone={() => setData({ ...h, month_close: null })} />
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
          <ReporteListoCard h={h} onDone={() => setData({ ...h, report_ready: null })} />
          <CierreMesCard h={h} onDone={() => setData({ ...h, month_close: null })} />
        </div>
      )}
    </div>
  );
}

/** R3.2 · "Tu reporte de abril está listo": del 1 al 7 de cada mes, hasta que se abre. */
function ReporteListoCard({ h, onDone }: { h: Home; onDone: () => void }) {
  const r = h.report_ready;
  if (!r) return null;
  return (
    <Link href={r.href} className="card" style={{ display: "block", padding: "10px 12px", borderLeft: "4px solid var(--teal)" }}
      onClick={() => { void apiHome.marcar(`reporte:${r.month}`).catch(() => undefined); onDone(); }}>
      <div className="row" style={{ border: 0, padding: 0 }}>
        <span><Icono n="reportes" size={16} style={{ marginRight: 6 }} /><b>Tu reporte de {r.label} está listo</b><br /><small className="muted">{r.detail} · solo del 1 al 7</small></span>
        <b style={{ color: "var(--teal-d)" }}>›</b>
      </div>
    </Link>
  );
}

/** F5 · Cierre de mes con sobrante: los primeros 3 días del mes, "Mover a meta / Dejarlo". LucaBot sugiere, nunca mueve plata solo. */
function CierreMesCard({ h, onDone }: { h: Home; onDone: () => void }) {
  const c = h.month_close;
  const [busy, setBusy] = useState(false);
  const [toast, show] = useToast();
  if (!c) return null;
  const key = `cierre:${c.month}`;
  async function dejar() { setBusy(true); try { await apiHome.marcar(key); onDone(); } finally { setBusy(false); } }
  async function mover() {
    if (!c?.goal) return;
    setBusy(true);
    try {
      await apiMetas.contribute(c.goal.id, c.sobrante_cents, null);
      await apiHome.marcar(key);
      show(`Listo: ${soles(c.sobrante_cents)} a ${c.goal.name}.`);
      onDone();
      window.dispatchEvent(new Event("lb:home"));
    } catch (e) { show(e instanceof Error ? e.message : "No se pudo mover"); }
    finally { setBusy(false); }
  }
  return (
    <div className="card" style={{ borderLeft: "4px solid var(--teal)" }}>
      <div className="row" style={{ border: 0, padding: "0 0 4px" }}>
        <span className="lbl"><Icono n="compromisos" size={16} style={{ marginRight: 6 }} />Cierre de {c.label}</span>
        <small className="muted">solo del 1 al 3</small>
      </div>
      <div style={{ fontSize: 20, fontWeight: 800, color: "var(--marca)" }}>Te sobraron {soles(c.sobrante_cents)}</div>
      <small className="muted">Entró {soles(c.income_cents)} · gastaste {soles(c.expense_cents)} · {c.saving_cents < 0 ? "retiraste de tu ahorro" : "apartaste"} {soles(Math.abs(c.saving_cents))}. Ese sobrante sigue en tus cuentas: decide tú qué hacer con él.</small>
      <div style={{ display: "grid", gridTemplateColumns: c.goal ? "1fr 1fr" : "1fr", gap: 8, marginTop: 10 }}>
        {c.goal && <button className="btn sm" onClick={mover} disabled={busy}>Mover a {c.goal.emoji} {c.goal.name}</button>}
        <button className="btn sm ghost" onClick={dejar} disabled={busy}>Dejarlo</button>
      </div>
      {!c.goal && <p className="hint" style={{ marginTop: 6 }}>Sin una meta activa no hay a dónde moverlo. <Link href="/metas" className="link">Crear una meta ›</Link></p>}
      <Toast msg={toast} />
    </div>
  );
}

function Hero({ h }: { h: Home }) {
  const s = saludo(h.greeting.period);
  const g = h.gamification;
  return (
    <div className="saludo" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
      <div>
        <div style={{ fontSize: 18, fontWeight: 700, fontFamily: "var(--display)" }}>{s.text}, {h.user.name}</div>
        <div className="muted" style={{ fontSize: 12 }}>{capitalizar(fechaLarga(hoy()))}</div>
      </div>
      {g && (
        <div style={{ textAlign: "right", fontSize: 12, minWidth: 150 }}>
          <b>{g.level_name} · {g.points.toLocaleString("en-US")} PL</b>
          <div style={{ whiteSpace: "nowrap" }}>{g.streak_days} días · récord {g.record_days}</div>
          <div className="bar" style={{ marginTop: 6, height: 6 }}><i style={{ width: `${g.level_pct}%` }} /></div>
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
      <span className="ob-presu-ico"><Icono n="presupuestos" size={26} /></span>
      <span style={{ flex: 1 }}><b>Aún no tienes presupuesto</b><small>Te propongo topes según lo que gastas</small></span>
      <span className="link">Armar ›</span>
    </Link>
  );
}

/** LB2 · cuánto del mes que viene ya está gastado en la tarjeta: se ve al momento, sin restarlo del Libre de este mes */
function TomadoCard({ n }: { n: NonNullable<Home["next_taken"]> }) {
  const partes = [n.installments_cents > 0 ? `Cuotas ${soles(n.installments_cents)}` : "", n.purchases_cents > 0 ? `Compras ${soles(n.purchases_cents)}` : "", n.charges_cents > 0 ? `Cargos que vienen ${soles(n.charges_cents)}` : ""].filter(Boolean);
  return (
    <Link href="/tarjetas" className="card" style={{ display: "block", marginTop: 10, padding: "10px 12px", background: "var(--panel-2)" }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 10, fontSize: 14 }}><b><Icono n="tarjetas" size={16} style={{ marginRight: 5 }} />Ya tomaste de {n.label}</b><b className="tnum" style={{ whiteSpace: "nowrap" }}>{soles(n.total_cents)}</b></div>
      <small className="muted">{partes.join(" · ")}</small>
      {n.income_pct !== null && <><div className="bar" style={{ height: 8, margin: "8px 0 4px" }}><i style={{ width: `${Math.min(100, n.income_pct)}%`, background: n.income_pct > 50 ? "var(--bad)" : "var(--warn)" }} /></div>
        <small className="muted">{n.income_pct} % de tu próximo sueldo. Lo pagas el {fechaCorta(n.pay_date)} y sube con cada compra con tarjeta.</small></>}
    </Link>
  );
}

function LibreFila({ a, b, color }: { a: ReactNode; b: string; color?: string }) {
  return <div style={{ display: "flex", justifyContent: "space-between", gap: 10, padding: "2px 0" }}><span className="muted">{a}</span><b className="tnum" style={{ color, whiteSpace: "nowrap" }}>{b}</b></div>;
}

function LibreCard({ h }: { h: Home }) {
  const m = h.month;
  const p = m.libre_parts;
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
          <div className="kpi libre-n" style={{ fontSize: Math.abs(m.libre_cents) >= 1000000 ? 25 : 32, ...(m.libre_cents < 0 ? { color: "var(--bad)" } : {}) }}><CountUp value={m.libre_cents} format={(v) => soles(v)} /></div>
          <div style={{ fontSize: 13, ...(m.libre_cents < 0 ? { color: "var(--bad)" } : {}) }}><b>{soles(m.libre_per_day_cents)} al día · {m.days_left} días</b></div>
          <small className="muted">{!p || p.expected_income_cents === 0 ? (m.libre_cents < 0 ? "Te falta para cubrir lo que vence este mes" : "Lo que te queda sin tocar pagos fijos ni ahorro") : p.expected_income_late ? "Cuenta tu sueldo, que se atrasó" : "Ya cuenta tu sueldo, que aún no entra"}</small>
        </div>
        <div style={{ textAlign: "center", flex: "none" }}>
          <Ring pct={m.libre_used_pct} size={76} color={ringColor} label={`${m.libre_used_pct} % del Libre del mes ya usado`} />
          <div style={{ fontSize: 11, color: "var(--muted)", lineHeight: 1.2 }}>del Libre del mes<br />ya usado</div>
        </div>
      </div>
      {p && (p.expected_income_cents > 0 || p.commitments_cents > 0 || p.goals_cents > 0) && (
        <div style={{ borderTop: "1px solid var(--line)", marginTop: 10, paddingTop: 6, fontSize: 13 }}>
          <LibreFila a="Tienes hoy" b={soles(p.disponible_cents)} />
          {p.expected_income_cents > 0 && <LibreFila a={`Sueldo que ${p.expected_income_late ? "se atrasó" : "esperas"}${p.expected_income_day ? ` · día ${p.expected_income_day}` : ""}`} b={`+${soles(p.expected_income_cents)}`} color={p.expected_income_late ? "var(--warn)" : "var(--ok)"} />}
          {p.commitments_cents > 0 && <LibreFila a={<Link href="/compromisos">Pagos fijos que faltan</Link>} b={`−${soles(p.commitments_cents)}`} />}
          {p.goals_cents > 0 && <LibreFila a="Aportes a metas" b={`−${soles(p.goals_cents)}`} />}
        </div>
      )}
      {h.next_taken && <TomadoCard n={h.next_taken} />}
      <div style={{ display: "grid", gridTemplateColumns: `repeat(auto-fit, minmax(${Math.max(m.income_cents, m.expense_cents, Math.abs(m.saving_cents ?? 0)) >= 1000000 ? 118 : 92}px, 1fr))`, gap: 8, margin: "10px 0 8px" }}>
        <Link href="/flujo?p=mes" className="tile"><small>Ingresos de {m.label}</small><b style={{ color: "var(--ok)" }}>+{soles(m.income_cents)}</b></Link>
        <Link href="/flujo?p=mes" className="tile"><small>Gastos de {m.label}</small><b style={{ color: "var(--bad)" }}>−{soles(m.expense_cents)}</b></Link>
        <Link href="/flujo?p=mes" className="tile"><small>Ahorro de {m.label}</small><b style={{ }}>{conSigno(m.saving_cents ?? 0)}</b>{(m.saving_cents ?? 0) < 0 && <small>retiraste de tu ahorro</small>}</Link>
      </div>
      <Link href="/flujo?p=mes" style={{ display: "block" }}>
        <LibreCurve curve={m.curve} forecast={m.curve_forecast} redDays={m.red_days} days={m.days_in_month} today={m.day} libre={m.libre_cents}
          note={`el ${m.days_in_month}: ${(m.curve_forecast.at(-1)?.libre_cents ?? 0) < 0 ? "−" : ""}${num(Math.round(m.curve_forecast.at(-1)?.libre_cents ?? 0))} · ${m.status.detail.split("·").pop()?.trim() ?? ""}`} />
      </Link>
      <Link href="/flujo?p=mes" className="row" style={{ borderTop: "1px solid var(--line)", borderBottom: 0, padding: "8px 0 0", marginTop: 6 }}>
        <span><b>{m.budget_total_cents > 0 && <i className="punto" style={{ background: colorVar(m.status.color) }} />}{m.status.title}</b><br /><small className="muted">{m.status.detail}</small></span>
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
          <div className="kpi" style={{ fontSize: 24 }}><CountUp value={t.spent_cents} format={(v) => soles(v)} /> <small style={{ fontSize: 12, fontWeight: 400, color: "var(--muted)", fontFamily: "var(--body)" }}>{t.has_goal ? `de ${soles(t.goal_cents)}` : "gastados"}</small></div>
          <div style={{ margin: "4px 0" }}>
            {!t.has_goal ? <span className="chip c-line">sin meta diaria</span> : <span className={`chip ${chipClass(t.color)}`}>{t.color === "verde" ? "dentro de meta" : t.color === "amarillo" ? "cerca de la meta" : "pasado de la meta"}</span>}
          </div>
          <small className="muted">{!t.has_goal ? "Arma tu presupuesto y te digo cuánto puedes gastar al día" : t.left_cents >= 0 ? `quedan ${soles(t.left_cents)} hoy` : `te pasaste por ${soles(-t.left_cents)}`}</small>
        </div>
        <div style={{ flex: "none" }} hidden={!t.has_goal}><HalfRing pct={t.pct} width={112} color={ringVar(t.color)} label={`${t.pct} % de la meta de hoy`} /></div>
      </div>
      <div className="row" style={{ border: 0, borderTop: "1px solid var(--line)", padding: "8px 0 0", marginTop: 6 }}>
        <small><b><Icono n="racha" size={15} style={{ marginRight: 5 }} />{t.streak_days} {t.streak_days === 1 ? "día" : "días"}</b> en verde</small>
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
  const sug = p.suggestions_new ?? 0;
  const vacio = p.por_confirmar === 0 && p.por_clasificar === 0;
  const lineas = p.line_alerts ?? [];
  const total = p.total + sug + lineas.length;
  return (
    <div className="card">
      <div className="row" style={{ border: 0, padding: "0 0 6px" }}>
        <span className="lbl">Pendientes</span>
        {total > 0 ? <span className="chip c-bad">{total}</span> : <span className="chip c-ok">al día</span>}
      </div>
      {vacio ? (
        <small className="muted">Nada por confirmar ni clasificar. Lo que registres por WhatsApp aparece aquí si falta un dato.</small>
      ) : (
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
          {p.por_confirmar > 0 && <Link href="/transacciones?estado=por_confirmar" className="chip c-warn"><Icono n="voz" size={13} style={{ marginRight: 5 }} />{p.por_confirmar} por confirmar</Link>}
          {p.por_clasificar > 0 && <Link href="/transacciones?estado=por_clasificar" className="chip c-pur"><Icono n="bandeja" size={13} style={{ marginRight: 5 }} />{p.por_clasificar} por clasificar</Link>}
          <Link href="/transacciones" className="link" style={{ marginLeft: "auto" }}>Transacciones ›</Link>
        </div>
      )}
      {lineas.map((x) => (
        <Link key={x.card} href="/tarjetas" className="row" style={{ border: 0, padding: "8px 0 0" }}>
          <span style={{ color: "inherit" }}><Icono n="aviso" size={15} style={{ marginRight: 5, color: "var(--warn)" }} /><b>A tu {x.card} no le alcanza la línea</b><br /><small className="muted">Te quedan {soles(x.available_cents)} y el {fechaCorta(x.due_date)} entra {x.name} por {soles(x.amount_cents)}</small></span>
          <span className="link">Tarjetas ›</span>
        </Link>
      ))}
      {sug > 0 && (
        <Link href="/asesor" className="row" style={{ border: 0, padding: "6px 0 0" }}>
          <span><Icono n="idea" size={15} style={{ marginRight: 5 }} /><b>{sug === 1 ? "1 sugerencia nueva" : `${sug} sugerencias nuevas`}</b> <small className="muted">del coach, con cómo se calculó</small></span>
          <span className="link">Asesor IA ›</span>
        </Link>
      )}
      <Link href="/asesor" className="row" style={{ border: 0, padding: "6px 0 0" }}>
        <span><small><Icono n="asesor" size={14} style={{ marginRight: 5 }} />Hoy del coach</small></span>
        <small className="link">ver sugerencias ›</small>
      </Link>
    </div>
  );
}

function PlataCard({ h }: { h: Home }) {
  const m = h.money;
  // R7.9: inicial del banco por cuenta (sin logos), con su saldo, debajo de las tres casillas
  const accounts = useQuery(() => api.accounts(), []);
  const cuentas = (accounts.data?.items ?? []).filter((a) => a.type !== "credito" && !a.linked_to && a.currency !== "USD").slice(0, 6);
  return (
    <div className="card">
      <div className="row" style={{ border: 0, padding: "0 0 8px" }}><span className="lbl" style={{ margin: 0 }}>Tu plata hoy · todas las cuentas</span><Link href="/billetera" className="link" style={{ whiteSpace: "nowrap" }}>Mi billetera ›</Link></div>
      <div style={{ display: "grid", gap: 8, gridTemplateColumns: "repeat(auto-fit, minmax(96px, 1fr))" }}>
        <Link href="/billetera" className="tile"><small>Disponible</small><b className="tnum" style={{ whiteSpace: "nowrap", fontSize: "clamp(12px, 3.6vw, 16px)" }}><CountUp value={m.disponible_cents} format={(v) => soles(v)} /></b><small>en cuentas</small></Link>
        <Link href="/metas" className="tile"><small>Ahorrado</small><b className="tnum" style={{ whiteSpace: "nowrap", fontSize: "clamp(12px, 3.6vw, 16px)" }}><CountUp value={m.ahorrado_cents} format={(v) => soles(v)} /></b><small>para guardar</small></Link>
        <Link href="/patrimonio" className="tile"><small>Total</small><b className="tnum" style={{ whiteSpace: "nowrap", fontSize: "clamp(12px, 3.6vw, 16px)" }}><CountUp value={m.total_cents} format={(v) => soles(v)} /></b><small>{m.usd_cents ? `+ ${dolares(m.usd_cents)} aparte` : "disponible + ahorrado"}</small></Link>
      </div>
      {cuentas.length > 0 && (
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginTop: 8 }}>
          {cuentas.map((a) => <Link key={a.id} href="/billetera" style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12 }} title={a.name}><BankBadge account={a} size={30} /><span><b className="tnum">{soles(a.balance_cents)}</b><br /><small className="muted">{a.name}</small></span></Link>)}
        </div>
      )}
      <small className="muted" style={{ display: "block", marginTop: 6 }}>El Total no incluye inversiones ni deudas: eso vive en <Link href="/patrimonio" className="link">Patrimonio ›</Link></small>
    </div>
  );
}

function CompromisosCard({ h }: { h: Home }) {
  return (
    <div className="card">
      <div className="row" style={{ border: 0, padding: "0 0 4px" }}>
        <span className="lbl">Por pagar · {h.month.label}</span>
        <Link href="/compromisos" className="link" style={{ whiteSpace: "nowrap" }}>Pagos fijos ›</Link>
      </div>
      {h.commitments.length === 0 ? (
        <Empty icono="compromisos" title="Sin pagos fijos este mes" example={`Ej.: Alquiler ${sym()} 1,400 el 21. Agrégalos en Pagos fijos y se descuentan de tu Libre.`} action={<Link href="/compromisos" className="btn sm ghost">Agregar pago fijo</Link>} />
      ) : h.commitments.map((k) => (
        <div className="row" key={`${k.id}-${k.due_date}`}>
          <span>{k.paid ? "✅ " : ""}{k.emoji} {k.name} · {fechaCorta(k.due_date)}{!k.paid ? <small className="muted"> · {enDias(k.due_date)}</small> : null}{k.paid ? <small className="muted"> · pagado</small> : null}</span>
          <span className={`amt ${k.paid ? "muted" : "neg"}`}>−{soles(k.amount_cents)}</span>
        </div>
      ))}
      {(h.card_charges?.count ?? 0) > 0 && <Link href="/compromisos" className="row muted"><span>Va a tus tarjetas · {h.card_charges!.count} {h.card_charges!.count === 1 ? "cargo" : "cargos"} ›</span><span className="tnum">{soles(h.card_charges!.amount_cents)}</span></Link>}
      {h.commitments_total > h.commitments.length && <small className="muted" style={{ display: "block", paddingTop: 6 }}>y {h.commitments_total - h.commitments.length} más en Pagos fijos</small>}
    </div>
  );
}

function HomeSkeleton() {
  return (
    <div aria-busy="true">
      <div className="saludo"><Sk h={18} w={200} /><div style={{ height: 6 }} /><Sk h={12} w={120} /></div>
      <div style={{ height: 10 }} />
      <div className="grid-home">
        <div style={{ display: "grid", gap: 10 }}><SkCard lines={2} /><SkCard lines={1} /><SkCard lines={3} /></div>
        <div style={{ display: "grid", gap: 10 }}><SkCard lines={5} tall /><SkCard lines={1} /></div>
      </div>
    </div>
  );
}
