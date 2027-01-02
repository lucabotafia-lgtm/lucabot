"use client";

import { Icono } from "@/components/Icono";
import Link from "next/link";
import { Suspense, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { apiNotif, type Notif, type NotifKind, type Prefs, type PrefLabel } from "@/lib/api.notificaciones";
import { etiquetaDia, hora, soles } from "@/lib/format";
import { hoy } from "@/lib/api";
import { useQuery } from "@/components/useQuery";
import { Interruptor } from "@/components/Interruptor";
import { Empty, ErrorCard, PageTitle, SkCard, Toast, useToast } from "@/components/ui";

type Filtro = "todos" | "sinleer" | "cierres" | "pagos" | "presupuesto" | "otros";
const FILTROS: [Filtro, string][] = [["todos", "Todos"], ["sinleer", "Sin leer"], ["cierres", "Cierres"], ["pagos", "Pagos"], ["presupuesto", "Presupuesto"], ["otros", "Otros"]];
const GRUPO: Record<NotifKind, Filtro> = { cierre_dia: "cierres", cierre_semana: "cierres", pago_proximo: "pagos", pago_atrasado: "pagos", prestamo_cobro: "pagos", tarjeta_corte: "pagos", sueldo: "pagos", presupuesto: "presupuesto", regla_48h: "presupuesto", decision: "presupuesto", ingreso_grande: "presupuesto", reporte_mensual: "otros", meta_aporte: "otros", inversion: "otros", grupo: "otros", racha: "otros", medalla: "otros", liga: "otros", sistema: "otros", sugerencias: "otros", por_clasificar: "otros", compartido: "otros", seguimiento: "otros" };
const COLOR_DOT: Record<string, string> = { verde: "var(--ok)", amarillo: "var(--warn)", rojo: "var(--bad)" };

export default function NotificacionesPage() {
  return <Suspense fallback={<SkCard lines={4} />}><Notificaciones /></Suspense>;
}

function Notificaciones() {
  const sp = useSearchParams();
  const router = useRouter();
  const tab = sp.get("t") === "preferencias" ? "preferencias" : "avisos";
  const go = (t: "avisos" | "preferencias") => router.replace(t === "avisos" ? "/notificaciones" : "/notificaciones?t=preferencias");
  return (
    <div className="fade-up">
      <PageTitle extra={tab === "avisos" ? <MarcarLeidas /> : undefined}>Notificaciones</PageTitle>
      <div className="seg" role="tablist" style={{ marginBottom: 12 }}>
        <button role="tab" aria-selected={tab === "avisos"} onClick={() => go("avisos")}>Avisos</button>
        <button role="tab" aria-selected={tab === "preferencias"} onClick={() => go("preferencias")}>Preferencias</button>
      </div>
      {tab === "avisos" ? <Avisos /> : <Preferencias />}
    </div>
  );
}

function MarcarLeidas() {
  const [busy, setBusy] = useState(false);
  return (
    <button className="btn sm ghost" disabled={busy} onClick={async () => { setBusy(true); try { await apiNotif.read(); window.dispatchEvent(new Event("lb:notif")); window.dispatchEvent(new Event("lb:notif-refresh")); } finally { setBusy(false); } }}>
      Marcar leídas
    </button>
  );
}

function Avisos() {
  const [filtro, setFiltro] = useState<Filtro>("todos");
  const { data, loading, error, refetch, setData } = useQuery(() => apiNotif.list(), []);
  const [abierto, setAbierto] = useState<string | null>(null);
  useEffect(() => { const f = () => refetch(); window.addEventListener("lb:notif-refresh", f); return () => window.removeEventListener("lb:notif-refresh", f); }, [refetch]);
  const items = useMemo(() => {
    const xs = data?.items ?? [];
    if (filtro === "todos") return xs;
    if (filtro === "sinleer") return xs.filter((n) => !n.read);
    return xs.filter((n) => GRUPO[n.kind] === filtro);
  }, [data, filtro]);
  if (error) return <ErrorCard msg={error} retry={refetch} />;
  if (loading || !data) return <SkCard lines={5} />;

  const abrir = async (n: Notif) => {
    setAbierto((a) => (a === n.id ? null : n.id));
    if (!n.read) {
      setData((d) => (d ? { items: d.items.map((x) => (x.id === n.id ? { ...x, read: true } : x)), unread: Math.max(0, d.unread - 1) } : d));
      apiNotif.read(n.id).then(() => window.dispatchEvent(new Event("lb:notif"))).catch(() => undefined);
    }
  };

  // agrupar por día
  const grupos: { label: string; items: Notif[] }[] = [];
  for (const n of items) {
    const label = etiquetaDia(new Date(n.at), hoy());
    const g = grupos[grupos.length - 1];
    if (g && g.label === label) g.items.push(n); else grupos.push({ label, items: [n] });
  }

  return (
    <div>
      <div className="chips" style={{ marginBottom: 10 }}>
        {FILTROS.map(([k, t]) => (
          <button key={k} aria-pressed={filtro === k} onClick={() => setFiltro(k)}>
            {t}{k === "sinleer" && data.unread ? ` · ${data.unread}` : ""}
          </button>
        ))}
      </div>
      <CoachLine items={data.items} />
      {items.length === 0 ? (
        <Empty icono="notificaciones" title={filtro === "todos" ? "Aún no tienes avisos" : "Nada por aquí"} example="El cierre del día llega a las 21:00 (puedes cambiar la hora en Preferencias). También te aviso de pagos, topes y tu reporte mensual." />
      ) : grupos.map((g) => (
        <section key={g.label} style={{ marginBottom: 10 }}>
          <div className="lbl" style={{ marginBottom: 6 }}>{g.label}</div>
          {g.items.map((n) => <Aviso key={n.id} n={n} open={abierto === n.id} onToggle={() => abrir(n)} />)}
        </section>
      ))}
      <p className="hint">Los avisos llegan por WhatsApp si me escribiste en las últimas 24 h; si no, te esperan aquí y te los mando apenas me escribas. Las sugerencias ya no están aquí: viven en <Link href="/asesor" className="link">Asesor IA ›</Link></p>
    </div>
  );
}

/** "N sugerencias nuevas del coach → Asesor IA": la última línea del coach sin leer */
function CoachLine({ items }: { items: Notif[] }) {
  const n = items.find((x) => x.kind === "sugerencias" && !x.read);
  if (!n) return null;
  const d = (n.payload.data ?? {}) as { count?: number; temas?: string };
  return (
    <Link href="/asesor" className="card" style={{ display: "block", margin: "0 0 8px", padding: "10px 12px", borderLeft: "4px solid var(--teal)", color: "inherit" }}>
      <div className="row" style={{ border: 0, padding: 0 }}>
        <span><Icono n="idea" size={16} style={{ marginRight: 6 }} /><b>{d.count ?? 1} {d.count === 1 ? "sugerencia nueva" : "sugerencias nuevas"} del coach</b> → Asesor IA<br /><small className="muted">{d.temas}</small></span>
        <small className="muted">{hora(new Date(n.at))}</small>
      </div>
    </Link>
  );
}

function Aviso({ n, open, onToggle }: { n: Notif; open: boolean; onToggle: () => void }) {
  const p = n.payload;
  const d = (p.data ?? {}) as { spent_cents?: number; goal_cents?: number; color?: "verde" | "amarillo" | "rojo" | null; streak?: number; total_cents?: number; greens?: number; pct?: number; avg_cents?: number; pct_vs_avg?: number | null; hormiga_count?: number; hormiga_cents?: number; week_colors?: (string | null)[]; how?: string; missions?: { label: string; points: number; done: boolean }[]; colors?: (string | null)[] };
  const cierre = n.kind === "cierre_dia" && d.goal_cents;
  const [calc, setCalc] = useState(false);
  const dots = d.week_colors ?? d.colors;
  const borde = n.kind === "cierre_dia" ? (d.color === "verde" ? "var(--ok)" : d.color === "amarillo" ? "var(--warn)" : d.color === "rojo" ? "var(--bad)" : "var(--line)") : n.kind === "cierre_semana" ? "var(--purple)" : n.kind === "pago_atrasado" ? "var(--bad)" : "transparent";
  const lineas = p.text.split("\n").slice(1).filter(Boolean);
  return (
    <div className={`card nt-aviso ${n.read ? "" : "nt-noleido"}`} style={{ borderLeft: `4px solid ${borde}` }} role="button" tabIndex={0} aria-expanded={open} onClick={onToggle} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onToggle(); } }}>
      <div className="row" style={{ border: 0, padding: 0, alignItems: "flex-start" }}>
        <span style={{ display: "flex", gap: 8, minWidth: 0 }}>
          <span aria-hidden style={{ fontSize: 18, lineHeight: 1.2 }}>{p.emoji ?? "🔔"}</span>
          <span style={{ minWidth: 0 }}>
            <b style={{ fontWeight: n.read ? 600 : 800 }}>{p.title}</b>
            {cierre ? (
              <div style={{ marginTop: 2 }}>
                <span className="kpi amt" style={{ fontSize: 22, color: borde }}>{soles(d.spent_cents ?? 0)}</span> <small className="muted">de {soles(d.goal_cents ?? 0)}</small>
                {d.avg_cents ? <div style={{ fontSize: 12 }}>Tu promedio diario del mes: <b>{soles(d.avg_cents)}</b>.{typeof d.pct_vs_avg === "number" ? <> Hoy gastaste <b>{Math.abs(d.pct_vs_avg)} % {d.pct_vs_avg <= 0 ? "menos" : "más"}</b>.</> : null}</div> : null}
                <div style={{ fontSize: 12, marginTop: 2 }}>{d.color === "verde" ? "🟢 Día en verde" : d.color === "amarillo" ? "🟡 Día en amarillo" : "🔴 Día en rojo"}{d.streak ? ` · 🔥 racha ${d.streak} ${d.streak === 1 ? "día" : "días"}` : ""}{d.hormiga_count ? ` · 🐜 ${d.hormiga_count} ${d.hormiga_count === 1 ? "hormiga" : "hormigas"} (${soles(d.hormiga_cents ?? 0)})` : ""}</div>
              </div>
            ) : null}
            {dots && dots.length ? <div className="rp-notif-dots" style={{ marginTop: 4 }} aria-label="Semana">{dots.map((c, i) => <i key={i} style={{ background: c ? COLOR_DOT[c] : "var(--line)" }} />)}<small className="muted"> esta semana</small></div> : null}
          </span>
        </span>
        <small className="muted" style={{ whiteSpace: "nowrap", display: "flex", gap: 6, alignItems: "center" }}>
          {!n.read && <i className="nt-dot" aria-label="Sin leer" />}
          {hora(new Date(n.at))}
        </small>
      </div>
      {open && (
        <div className="nt-aviso-body" onClick={(e) => e.stopPropagation()}>
          {lineas.map((l, i) => <div key={i} style={{ fontSize: 13 }}>{l.replace(/\*/g, "")}</div>)}
          {d.missions?.length ? <div style={{ marginTop: 6 }}>{d.missions.map((m) => <div key={m.label} className="rp-mission"><span>{m.done ? "✅" : "⬜"} {m.label}</span><b style={{ color: "var(--purple)" }}>+{m.points} PL</b></div>)}</div> : null}
          {d.how ? <>
            <button className="link" style={{ background: "none", border: 0, padding: 0, marginTop: 8, cursor: "pointer" }} onClick={() => setCalc((v) => !v)}>{calc ? "Cómo se calculó ▴" : "¿Cómo se calculó? ▾"}</button>
            {calc && <div className="rp-calc">{d.how}</div>}
          </> : null}
          <div style={{ display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap" }}>
            {p.href && <Link href={p.href} className="btn sm">Abrir ›</Link>}
            <span className="chip c-line" style={{ fontSize: 11 }}>{n.channel === "web" ? "Solo aquí" : n.status === "enviada" ? "Enviado por WhatsApp" : n.status === "esperando_ventana" ? "Esperando que me escribas" : "Pendiente de envío"}</span>
          </div>
        </div>
      )}
    </div>
  );
}

function Preferencias() {
  const { data, loading, error, refetch, setData } = useQuery(() => apiNotif.prefs(), []);
  const [toast, show] = useToast();
  if (error) return <ErrorCard msg={error} retry={refetch} />;
  if (loading || !data) return <SkCard lines={6} />;
  const p = data.prefs;
  const set = async (patch: Partial<Prefs>) => {
    setData((d) => (d ? { ...d, prefs: { ...d.prefs, ...patch } } : d));
    try { await apiNotif.setPrefs(patch); show("Guardado"); } catch (e) { show((e as Error).message || "No se pudo guardar"); refetch(); }
  };
  const fila = (l: PrefLabel, extra?: React.ReactNode) => (
    <div className="row" key={l.key}>
      <span>{l.label}<br /><small className="muted">{l.detail}</small>{extra}</span>
      <Interruptor on={Boolean(p[l.key])} onChange={(v) => set({ [l.key]: v } as Partial<Prefs>)} label={l.label} />
    </div>
  );
  const byKey = Object.fromEntries(data.labels.map((l) => [l.key, l])) as Record<keyof Prefs, PrefLabel>;
  return (
    <div style={{ display: "grid", gap: 10 }}>
      <div className="card">
        <div className="lbl" style={{ marginBottom: 6 }}>Cierres</div>
        {fila(byKey.cierre_dia, p.cierre_dia ? (
          <span style={{ display: "block", marginTop: 6 }}>
            <label className="muted" style={{ fontSize: 12 }}>Hora </label>
            <select className="field" style={{ width: "auto", display: "inline-block", padding: "4px 8px", minHeight: 32, fontSize: 13 }} value={p.cierre_dia_hora} onChange={(e) => set({ cierre_dia_hora: Number(e.target.value) })} onClick={(e) => e.stopPropagation()}>
              {[18, 19, 20, 21, 22, 23].map((h) => <option key={h} value={h}>{h}:00</option>)}
            </select>
            <small className="muted"> · el día cuenta hasta las 11:59 pm</small>
          </span>
        ) : undefined)}
        {fila(byKey.cierre_semana)}
      </div>
      <div className="card">
        <div className="lbl" style={{ marginBottom: 6 }}>Plata</div>
        {fila(byKey.presupuesto)}
        {fila(byKey.pago_proximo)}
        {fila(byKey.pago_atrasado)}
        {fila(byKey.meta_aporte)}
        {fila(byKey.inversiones)}
        {fila(byKey.reporte_mensual)}
      </div>
      <div className="card">
        <div className="lbl" style={{ marginBottom: 6 }}><Icono n="calcular" size={16} style={{ marginRight: 6 }} />¿Me alcanza? · reglas</div>
        {fila(byKey.regla_48h, p.regla_48h ? (
          <span style={{ display: "block", marginTop: 6 }}>
            <label className="muted" style={{ fontSize: 12 }}>Umbral </label>
            <select className="field" style={{ width: "auto", display: "inline-block", padding: "4px 8px", minHeight: 32, fontSize: 13 }} value={p.regla_48h_pct} onChange={(e) => set({ regla_48h_pct: Number(e.target.value) })}>
              {[10, 20, 30, 40, 50].map((x) => <option key={x} value={x}>{x} % del ingreso mensual</option>)}
            </select>
          </span>
        ) : undefined)}
        <p className="hint">Si un gasto pasa ese porcentaje de tu ingreso del mes, te sugiero esperar 48 h antes de decidir y te lo recuerdo.</p>
      </div>
      <div className="card">
        <div className="lbl" style={{ marginBottom: 6 }}>Progreso y coach</div>
        {fila(byKey.gamificacion)}
        {byKey.sugerencias && fila(byKey.sugerencias)}
        {byKey.por_clasificar && fila(byKey.por_clasificar)}
      </div>
      <div className="card">
        <div className="lbl" style={{ marginBottom: 6 }}>Plata que entra y sale</div>
        {byKey.ingreso_grande && fila(byKey.ingreso_grande)}
        {byKey.sueldo && fila(byKey.sueldo)}
        {byKey.tarjeta_corte && fila(byKey.tarjeta_corte)}
        {byKey.prestamos && fila(byKey.prestamos)}
        {byKey.compartidos && fila(byKey.compartidos)}
      </div>
      <p className="hint">Por WhatsApp también: “silencia el cierre del día”, “activa el reporte mensual”, “cierre del día a las 22”.</p>
      <Toast msg={toast} />
    </div>
  );
}
