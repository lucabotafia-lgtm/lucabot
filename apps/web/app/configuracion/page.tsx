"use client";

import { Icono } from "@/components/Icono";
import type { Moneda } from "@/lib/moneda";
import Link from "next/link";
import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { api, IS_DEMO } from "@/lib/api";
import { apiNotif, fijarAjuste, leerAjuste, type Config, type ModuleItem, type Perfil, type SessionInfo } from "@/lib/api.notificaciones";
import { fechaCorta, soles } from "@/lib/format";
import { useQuery } from "@/components/useQuery";
import { useTheme, type Theme } from "@/components/Theme";
import { Interruptor } from "@/components/Interruptor";
import { ErrorCard, PageTitle, SkCard, Toast, useToast, useIsPC } from "@/components/ui";

type Sec = "perfil" | "modulos" | "notificaciones" | "apariencia" | "seguridad" | "plan" | "exportar" | "borrar";
const ITEMS: [Sec, string, string][] = [
  ["perfil", "persona", "Perfil"], ["modulos", "modulos", "Módulos"], ["notificaciones", "notificaciones", "Notificaciones"], ["apariencia", "tema", "Apariencia"],
  ["seguridad", "candado", "Seguridad"], ["plan", "patrimonio", "Mi plan"], ["exportar", "subir", "Exportar"], ["borrar", "borrar", "Borrar mi cuenta"]
];
const WA_NUMBER = (process.env.NEXT_PUBLIC_WA_NUMBER ?? "").replace(/[^\d]/g, "");

export default function ConfiguracionPage() {
  return <Suspense fallback={<SkCard lines={6} />}><Configuracion /></Suspense>;
}

function Configuracion() {
  const sp = useSearchParams();
  const router = useRouter();
  const pc = useIsPC();
  const sec = (sp.get("s") as Sec | null) ?? null;
  const { data, loading, error, refetch, setData } = useQuery(() => apiNotif.config(), []);
  const go = (s: Sec | null) => router.replace(s ? `/configuracion?s=${s}` : "/configuracion");
  if (error) return <ErrorCard msg={error} retry={refetch} />;
  if (loading || !data) return <SkCard lines={6} />;
  const titulo = sec ? ITEMS.find((i) => i[0] === sec)?.[2] : null;

  const menu = (
    <div className="card" style={{ padding: "4px 14px" }}>
      {ITEMS.map(([k, i, n]) => (
        <div key={k} className="row nt-menu-row" role="button" tabIndex={0} aria-current={sec === k ? "page" : undefined} onClick={() => go(k)} onKeyDown={(e) => { if (e.key === "Enter") go(k); }} style={k === "borrar" ? { color: "var(--bad)" } : undefined}>
          <span><Icono n={i} size={16} style={{ marginRight: 6 }} />{n}</span><span className="muted" style={{ fontSize: 12 }}>{resumen(k, data)} ›</span>
        </div>
      ))}
      <Link href="/billetera" className="row nt-menu-row" style={{ textDecoration: "none", color: "inherit" }}><span><Icono n="billetera" size={16} style={{ marginRight: 6 }} />Mi billetera</span><span className="muted" style={{ fontSize: 12 }}>modo Práctico o Detallado ›</span></Link>
      <Link href="/configuracion/asistente" className="row nt-menu-row" style={{ textDecoration: "none", color: "inherit" }}><span><Icono n="asistente" size={16} style={{ marginRight: 6 }} />Asistente</span><span className="muted" style={{ fontSize: 12 }}>qué hace solo ›</span></Link>{/* módulo asistente (R7.8) */}
    </div>
  );
  const cabecera = (
    <div className="card" style={{ marginBottom: 10 }}>
      <div className="row" style={{ border: 0, padding: 0 }}>
        <span><b>{data.user.name}</b><br /><small className="muted">{data.user.email ?? "sin correo"} · +{data.user.phone}</small></span>
        <Link href="/plan" className="chip c-teal">{data.plan.name}{data.plan.trial_active ? " · prueba" : ""}</Link>
      </div>
    </div>
  );
  const body = sec ? <Seccion sec={sec} data={data} setData={setData} refetch={refetch} /> : null;

  if (pc) {
    return (
      <div className="fade-up">
        <PageTitle>Configuración{titulo ? ` › ${titulo}` : ""}</PageTitle>
        <div className="nt-cfg-grid">
          <div>{cabecera}{menu}</div>
          <div>{body ?? <Seccion sec="perfil" data={data} setData={setData} refetch={refetch} />}</div>
        </div>
      </div>
    );
  }
  return (
    <div className="fade-up">
      <PageTitle>{sec ? titulo : "Configuración"}</PageTitle>
      {sec ? (
        <>
          <button className="link" style={{ background: "none", border: 0, padding: "0 0 10px", fontSize: 14 }} onClick={() => go(null)}>‹ Configuración</button>
          {body}
        </>
      ) : (<>{cabecera}{menu}</>)}
    </div>
  );
}

function resumen(k: Sec, d: Config): string {
  switch (k) {
    case "perfil": return d.user.timezone.replace("America/", "");
    case "modulos": return d.modules.off.length ? `${d.modules.off.length} apagado${d.modules.off.length === 1 ? "" : "s"}` : "todos prendidos";
    case "notificaciones": return `Cierre ${d.user.day_close_hour}:00`;
    case "plan": return d.plan.name;
    case "exportar": return "CSV";
    default: return "";
  }
}

function Seccion({ sec, data, setData, refetch }: { sec: Sec; data: Config; setData: (f: (d: Config | null) => Config | null) => void; refetch: () => void }) {
  switch (sec) {
    case "perfil": return <PerfilSec user={data.user} currencies={data.currencies ?? []} onSaved={(u) => setData((d) => (d ? { ...d, user: u } : d))} />;
    case "modulos": return <ModulosSec items={data.modules.items} onSaved={refetch} />;
    case "notificaciones": return <NotifSec hour={data.user.day_close_hour} />;
    case "apariencia": return <AparienciaSec user={data.user} />;
    case "seguridad": return <SeguridadSec user={data.user} onSaved={(u) => setData((d) => (d ? { ...d, user: u } : d))} />;
    case "plan": return <PlanSec data={data} />;
    case "exportar": return <ExportarSec />;
    case "borrar": return <BorrarSec phone={data.user.phone} />;
  }
}

/* ---------- Perfil ---------- */
const ZONAS = ["America/Lima", "America/Bogota", "America/Guayaquil", "America/Santiago", "America/Argentina/Buenos_Aires", "America/La_Paz", "America/Mexico_City", "America/New_York", "Europe/Madrid"];

function MonedaCampo({ user, currencies, onSaved, show }: { user: Perfil; currencies: Moneda[]; onSaved: (u: Perfil) => void; show: (m: string) => void }) {
  const c = currencies.find((x) => x.code === user.currency);
  const [fx, setFx] = useState(String(user.fx_usd ?? c?.fx_usd ?? ""));
  const [busy, setBusy] = useState(false);
  const run = async (b: { currency?: string; fx_usd?: number }) => {
    setBusy(true);
    try { const r = await apiNotif.patchConfig(b); setFx(String(r.user.fx_usd ?? "")); onSaved({ ...r.user, currency_locked: user.currency_locked }); show("✅ Guardado"); window.dispatchEvent(new Event("lb:moneda")); }
    catch (e) { show((e as Error).message || "No se pudo guardar"); } finally { setBusy(false); }
  };
  const n = Number(fx.replace(",", "."));
  return (
    <>
      <label className="lbl" htmlFor="cf-mon" style={{ display: "block", marginTop: 10 }}>Moneda principal</label>
      <select id="cf-mon" className="field" value={user.currency} disabled={busy || user.currency_locked} onChange={(e) => void run({ currency: e.target.value })}>
        {currencies.map((x) => <option key={x.code} value={x.code}>{x.symbol} · {x.name} ({x.code})</option>)}
      </select>
      <small className="muted">{user.currency_locked ? "Ya tienes movimientos o saldos anotados, así que queda fija: cambiarla no convertiría lo que ya registraste." : "Elígela antes de anotar tu primer movimiento."}</small>
      {user.currency !== "USD" && <>
        <label className="lbl" htmlFor="cf-fx" style={{ display: "block", marginTop: 10 }}>1 dólar equivale a ({(c?.symbol ?? "S/.").trim()})</label>
        <div style={{ display: "flex", gap: 8 }}><input id="cf-fx" className="field" inputMode="decimal" value={fx} onChange={(e) => setFx(e.target.value)} /><button className="btn ghost" disabled={busy || !(n > 0) || n === user.fx_usd} onClick={() => void run({ fx_usd: n })}>Guardar</button></div>
        <small className="muted">Se usa para tus cuentas, gastos e inversiones en dólares. Es de referencia: actualízalo cuando cambie.</small>
      </>}
    </>
  );
}

function PerfilSec({ user, currencies, onSaved }: { user: Perfil; currencies: Moneda[]; onSaved: (u: Perfil) => void }) {
  const [f, setF] = useState({ name: user.name, email: user.email ?? "", contact_phone: user.contact_phone ?? "", timezone: user.timezone, variable: user.income_variable, ingreso: user.monthly_income_cents ? String(user.monthly_income_cents / 100) : "", dia: user.pay_day ? String(user.pay_day) : "" });
  const [busy, setBusy] = useState(false);
  const [toast, show] = useToast();
  const guardar = async () => {
    if (f.name.trim().length < 2) { show("Ponle un nombre de al menos 2 letras"); return; }
    const ing = f.ingreso.trim() ? Number(f.ingreso.replace(/,/g, "")) : null;
    const dia = f.dia.trim() ? Number(f.dia) : null;
    if (ing !== null && !(ing >= 0)) { show("Revisa el monto de tu ingreso"); return; }
    if (dia !== null && !(Number.isInteger(dia) && dia >= 1 && dia <= 31)) { show("El día de pago va del 1 al 31"); return; }
    setBusy(true);
    try {
      const r = await apiNotif.patchConfig({ income_variable: f.variable, monthly_income_cents: ing === null ? null : Math.round(ing * 100), pay_day: dia, name: f.name.trim(), email: f.email.trim() || null, contact_phone: f.contact_phone.trim() || null, timezone: f.timezone });
      onSaved(r.user); show("✅ Perfil guardado");
    } catch (e) { show((e as Error).message || "No se pudo guardar"); } finally { setBusy(false); }
  };
  return (
    <div style={{ display: "grid", gap: 10 }}>
      <div className="card">
        <div className="lbl" style={{ marginBottom: 8 }}><Icono n="persona" size={16} style={{ marginRight: 6 }} />Perfil</div>
        <label className="lbl" style={{ display: "block" }}>Nombre</label>
        <input className="field" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} maxLength={40} />
        <label className="lbl" style={{ display: "block", marginTop: 10 }}>Correo</label>
        <input className="field" type="email" inputMode="email" placeholder="tu@correo.com" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
        <small className="muted">Sirve para recuperar tu cuenta si cambias de número.</small>
        <label className="lbl" style={{ display: "block", marginTop: 10 }}>Celular de contacto</label>
        <input className="field" inputMode="tel" placeholder="+51 999 999 999" value={f.contact_phone} onChange={(e) => setF({ ...f, contact_phone: e.target.value })} />
        <small className="muted">Tu WhatsApp vinculado es +{user.phone} y no se cambia desde aquí.</small>
        <label className="lbl" style={{ display: "block", marginTop: 10 }}>Zona horaria</label>
        <select className="field" value={f.timezone} onChange={(e) => setF({ ...f, timezone: e.target.value })}>
          {[...new Set([user.timezone, ...ZONAS])].map((z) => <option key={z} value={z}>{z.replace(/_/g, " ")}</option>)}
        </select>
        <small className="muted">El cierre del día y los “hoy” se calculan en esta zona.</small>
        <MonedaCampo user={user} currencies={currencies} onSaved={onSaved} show={show} />
        <div className="lbl" style={{ marginTop: 14 }}>Tu ingreso</div>
        <div className="seg" role="radiogroup" aria-label="Tipo de ingreso" style={{ width: "100%", margin: "6px 0 8px" }}>
          {([[false, "Fijo"], [true, "Varía cada mes"]] as const).map(([v, t]) => <button key={t} type="button" role="radio" aria-checked={f.variable === v} aria-pressed={f.variable === v} onClick={() => setF({ ...f, variable: v })} style={{ flex: 1 }}>{t}</button>)}
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "1.4fr 1fr", gap: 8 }}>
          <label><small className="muted">Cuánto al mes</small><input className="field" inputMode="decimal" placeholder="0.00" value={f.ingreso} onChange={(e) => setF({ ...f, ingreso: e.target.value })} /></label>
          <label><small className="muted">Día de pago</small><input className="field" inputMode="numeric" placeholder="Ej.: 5" value={f.dia} onChange={(e) => setF({ ...f, dia: e.target.value })} /></label>
        </div>
        <small className="muted">{f.variable ? "Como varía, tu Libre solo cuenta lo que ya entró." : "Tu Libre cuenta este sueldo desde el día 1, aunque todavía no entre. Si se atrasa, te aviso."}</small>
        <button className="btn block" style={{ marginTop: 12 }} onClick={guardar} disabled={busy}>{busy ? "Guardando…" : "Guardar"}</button>
      </div>
      <Toast msg={toast} />
    </div>
  );
}

/* ---------- Módulos ---------- */
function ModulosSec({ items, onSaved }: { items: ModuleItem[]; onSaved: () => void }) {
  const [list, setList] = useState(items);
  const [toast, show] = useToast();
  const toggle = async (m: ModuleItem, on: boolean) => {
    const next = list.map((x) => (x.key === m.key ? { ...x, on } : x));
    setList(next);
    try { await apiNotif.setModules(next.filter((x) => !x.on).map((x) => x.key)); show(on ? `${m.label} prendido` : `${m.label} apagado`); onSaved(); }
    catch (e) { show((e as Error).message || "No se pudo guardar"); setList(list); }
  };
  return (
    <div className="card">
      <div className="lbl" style={{ marginBottom: 4 }}><Icono n="modulos" size={16} style={{ marginRight: 6 }} />Módulos</div>
      <p className="hint" style={{ margin: "0 0 6px" }}>Apaga lo que no uses: desaparece del menú, del Home y de los avisos. Lo prendes cuando quieras, vuelve a su lugar y tus datos siguen ahí.</p>
      {list.map((m) => (
        <div className="row" key={m.key}>
          <span>{m.emoji} {m.label}{m.hint ? <><br /><small className="muted">{m.hint}</small></> : null}</span>
          <Interruptor on={m.on} onChange={(v) => toggle(m, v)} label={m.label} />
        </div>
      ))}
      <p className="hint">Home, Transacciones, Flujo de caja, Presupuestos, Cuentas, Categorías, Notificaciones, Configuración y Mi plan no se pueden apagar.</p>
      <Toast msg={toast} />
    </div>
  );
}

/* ---------- Notificaciones (enlace) ---------- */
function NotifSec({ hour }: { hour: number }) {
  return (
    <div className="card">
      <div className="lbl" style={{ marginBottom: 8 }}><Icono n="notificaciones" size={16} style={{ marginRight: 6 }} />Notificaciones</div>
      <div className="row"><span>Cierre del día</span><b>{hour}:00</b></div>
      <div className="row"><span>Cierre de semana</span><b>domingo 20:00</b></div>
      <div className="row" style={{ border: 0 }}><span>Alertas de presupuesto, pagos, reporte mensual, regla de 48 h</span></div>
      <Link href="/notificaciones?t=preferencias" className="btn block" style={{ marginTop: 10 }}>Abrir preferencias ›</Link>
    </div>
  );
}

/* ---------- Apariencia ---------- */
function AparienciaSec({ user }: { user: Perfil }) {
  const { theme, setTheme } = useTheme();
  const [ocultar, setOcultar] = useState(false);
  const [letra, setLetra] = useState<"normal" | "grande">(user.font_size);
  useEffect(() => { setOcultar(leerAjuste("ocultar") === "1"); const l = leerAjuste("letra"); if (l === "grande") setLetra("grande"); }, []);
  const setO = (v: boolean) => { setOcultar(v); fijarAjuste("ocultar", v ? "1" : null); };
  const setL = (v: "normal" | "grande") => { setLetra(v); fijarAjuste("letra", v === "grande" ? "grande" : null); apiNotif.patchConfig({ font_size: v }).catch(() => undefined); };
  return (
    <div style={{ display: "grid", gap: 10 }}>
      <div className="card">
        <div className="lbl" style={{ marginBottom: 8 }}><Icono n="tema" size={16} style={{ marginRight: 6 }} />Tema</div>
        <div className="seg" role="radiogroup" aria-label="Tema" style={{ width: "100%" }}>
          {(["claro", "oscuro", "auto"] as Theme[]).map((t) => (
            <button key={t} role="radio" aria-checked={theme === t} aria-pressed={theme === t} onClick={() => setTheme(t)} style={{ flex: 1 }}>{t === "claro" ? "☀️ Claro" : t === "oscuro" ? <><Icono n="noche" size={16} style={{ marginRight: 6 }} />Oscuro</> : "🖥️ Sistema"}</button>
          ))}
        </div>
        <p className="hint">Sistema sigue el modo de tu celular o PC. WhatsApp usa su propio tema.</p>
      </div>
      <div className="card">
        <div className="lbl" style={{ marginBottom: 8 }}>Tamaño de letra</div>
        <div className="seg" role="radiogroup" aria-label="Tamaño de letra" style={{ width: "100%" }}>
          <button role="radio" aria-checked={letra === "normal"} aria-pressed={letra === "normal"} onClick={() => setL("normal")} style={{ flex: 1 }}>Normal</button>
          <button role="radio" aria-checked={letra === "grande"} aria-pressed={letra === "grande"} onClick={() => setL("grande")} style={{ flex: 1, fontSize: 16 }}>Grande</button>
        </div>
      </div>
      <div className="card">
        <div className="row" style={{ border: 0, padding: 0 }}>
          <span><Icono n="ocultar" size={16} style={{ marginRight: 6 }} />Ocultar importes<br /><small className="muted">Los montos se ven borrosos en toda la web. Tócalos para verlos un momento.</small></span>
          <Interruptor on={ocultar} onChange={setO} label="Ocultar importes" />
        </div>
        <div style={{ marginTop: 10 }}><span className="amt" style={{ fontSize: 18 }}>{soles(123450)}</span> <small className="muted">← así se ve</small></div>
      </div>
    </div>
  );
}

/* ---------- Seguridad ---------- */
function SeguridadSec({ user, onSaved }: { user: Perfil; onSaved: (u: Perfil) => void }) {
  const { data, loading, refetch } = useQuery(() => apiNotif.sessions(), []);
  const [email, setEmail] = useState(user.email ?? "");
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [toast, show] = useToast();
  const cerrarTodas = async (keep: boolean) => {
    setBusy(true);
    try {
      const r = await apiNotif.closeSessions(keep);
      show(`Cerré ${r.closed} ${r.closed === 1 ? "sesión" : "sesiones"}`);
      setConfirm(false);
      if (!keep) { await api.logout(); return; }
      refetch();
    } catch (e) { show((e as Error).message); } finally { setBusy(false); }
  };
  const guardarEmail = async () => {
    try { const r = await apiNotif.patchConfig({ email: email.trim() || null }); onSaved(r.user); show("✅ Correo de recuperación guardado"); } catch (e) { show((e as Error).message); }
  };
  const disp = (s: SessionInfo) => {
    const ua = s.user_agent ?? "";
    const os = /iPhone|iPad/.test(ua) ? "iPhone" : /Android/.test(ua) ? "Android" : /Windows/.test(ua) ? "Windows" : /Mac/.test(ua) ? "Mac" : /Linux/.test(ua) ? "Linux" : "Dispositivo";
    const nav = /Edg\//.test(ua) ? "Edge" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : /Firefox\//.test(ua) ? "Firefox" : ua ? "Navegador" : "";
    return `${os}${nav ? ` · ${nav}` : ""}`;
  };
  return (
    <div style={{ display: "grid", gap: 10 }}>
      <div className="card">
        <div className="lbl" style={{ marginBottom: 8 }}><Icono n="candado" size={16} style={{ marginRight: 6 }} />Dispositivos con sesión</div>
        {loading || !data ? <SkCard lines={2} /> : data.items.map((s) => (
          <div className="row" key={s.id}>
            <span>{disp(s)}{s.current ? <span className="chip c-teal" style={{ marginLeft: 6 }}>este</span> : null}<br /><small className="muted">{s.last_seen_at ? `activo ${fechaCorta(s.last_seen_at)}` : `desde ${fechaCorta(s.created_at)}`} · vence {fechaCorta(s.expires_at)}</small></span>
          </div>
        ))}
        <button className="btn block ghost" style={{ marginTop: 10 }} onClick={() => api.logout()}>Cerrar sesión en este dispositivo</button>
        {!confirm ? (
          <button className="btn block ghost" style={{ marginTop: 10, color: "var(--bad)", borderColor: "var(--bad)" }} onClick={() => setConfirm(true)}>Cerrar sesión en todos los dispositivos</button>
        ) : (
          <div style={{ display: "grid", gap: 8, marginTop: 10 }}>
            <button className="btn sm ghost" disabled={busy} onClick={() => cerrarTodas(true)}>Cerrar las otras y quedarme aquí</button>
            <button className="btn sm danger" disabled={busy} onClick={() => cerrarTodas(false)}>Cerrar todas, incluida esta</button>
            <button className="btn sm ghost" onClick={() => setConfirm(false)}>Cancelar</button>
          </div>
        )}
        <p className="hint">Para volver a entrar, escríbele /web a LucaBot por WhatsApp. Los enlaces valen 24 h y la sesión 30 días.</p>
      </div>
      <div className="card">
        <div className="lbl" style={{ marginBottom: 8 }}>Correo de recuperación</div>
        <input className="field" type="email" inputMode="email" placeholder="tu@correo.com" value={email} onChange={(e) => setEmail(e.target.value)} />
        <small className="muted">Si cambias de número, con este correo recuperas tu cuenta.</small>
        <button className="btn block ghost" style={{ marginTop: 10 }} onClick={guardarEmail}>Guardar correo</button>
      </div>
      {IS_DEMO && <p className="hint">Modo demo: las sesiones son de muestra.</p>}
      <Toast msg={toast} />
    </div>
  );
}

/* ---------- Mi plan ---------- */
function PlanSec({ data }: { data: Config }) {
  const p = data.plan;
  const info = p.plans.find((x) => x.key === p.effective)!;
  return (
    <div className="card">
      <div className="lbl" style={{ marginBottom: 8 }}><Icono n="patrimonio" size={16} style={{ marginRight: 6 }} />Mi plan</div>
      <div className="row"><span>{info.name} · {info.price_label}</span><span className="chip c-teal">{p.trial_active ? `prueba hasta ${fechaCorta(p.trial_until!)}` : "activo"}</span></div>
      {info.intro && <div style={{ fontSize: 12, fontWeight: 600, color: "var(--marca)", margin: "8px 0 2px" }}>{info.intro}</div>}
      <ul style={{ margin: "4px 0 0", paddingLeft: 18, fontSize: 13, lineHeight: 1.6 }}>{info.features.map((f) => <li key={f}>{f}</li>)}</ul>
      {p.beta && <div className="row" style={{ marginTop: 8 }}><span><Icono n="prueba" size={16} style={{ marginRight: 6 }} />{p.beta_text ?? "En la beta todo está incluido"}</span></div>}
      {p.remaining_tx !== null && !p.beta && <div className="row" style={{ marginTop: 8 }}><span>Transacciones este mes</span><b>{p.used_tx} de {p.free_limit}</b></div>}
      <Link href="/plan" className="btn block" style={{ marginTop: 12 }}>Ver planes ›</Link>
    </div>
  );
}

/* ---------- Exportar ---------- */
function ExportarSec() {
  return (
    <div className="card">
      <div className="lbl" style={{ marginBottom: 8 }}><Icono n="subir" size={16} style={{ marginRight: 6 }} />Exportar</div>
      <div className="row"><span>Todos tus movimientos en CSV<br /><small className="muted">Fecha, tipo, monto, cuenta, categoría, descripción, pagado a, nota, estado y origen. Se abre en Excel o Google Sheets.</small></span></div>
      {IS_DEMO ? <button className="btn block" style={{ marginTop: 10 }} disabled title="Sin API en demo">Descargar CSV</button>
        : <a className="btn block" style={{ marginTop: 10 }} href={apiNotif.exportUrl()} download>Descargar CSV</a>}
      <p className="hint">Tu data es tuya. Excel con formato y PDF del mes llegan con Reportes.</p>
    </div>
  );
}

/* ---------- Borrar mi cuenta ---------- */
function BorrarSec({ phone }: { phone: string }) {
  const [paso, setPaso] = useState<0 | 1 | 2>(0);
  const [code, setCode] = useState("");
  const [palabra, setPalabra] = useState("");
  const [busy, setBusy] = useState(false);
  const [toast, show] = useToast();
  const pedir = async () => {
    setBusy(true);
    try { await apiNotif.deleteAccount("pedir"); setPaso(2); show("Te mandé un código por WhatsApp"); } catch (e) { show((e as Error).message); } finally { setBusy(false); }
  };
  const confirmar = async () => {
    setBusy(true);
    try {
      const r = await apiNotif.deleteAccount("confirmar", { code: code.trim(), confirm: palabra.trim() });
      if (r.deleted) { window.location.href = "/entrar/vencido?motivo=salida"; }
    } catch (e) { show((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="card" style={{ borderColor: "var(--bad)" }}>
      <div className="lbl" style={{ marginBottom: 8, color: "var(--bad)" }}><Icono n="borrar" size={16} style={{ marginRight: 6 }} />Borrar mi cuenta</div>
      <p style={{ fontSize: 13, margin: 0 }}>Se borra todo: cuentas, movimientos, presupuestos, pagos fijos, metas, avisos, puntos y la conversación con LucaBot. No hay vuelta atrás.</p>
      {paso === 0 && <button className="btn block ghost" style={{ marginTop: 12, color: "var(--bad)", borderColor: "var(--bad)" }} onClick={() => setPaso(1)}>Quiero borrar mi cuenta</button>}
      {paso === 1 && (
        <div style={{ marginTop: 12 }}>
          <p className="hint" style={{ margin: "0 0 8px" }}>Paso 1 de 2: te mando un código de 6 dígitos a tu WhatsApp +{phone}. Antes, si quieres conservar tus datos, descárgalos en Exportar.</p>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
            <button className="btn sm ghost" onClick={() => setPaso(0)}>Mejor no</button>
            <button className="btn sm danger" disabled={busy} onClick={pedir}>{busy ? "Enviando…" : "Mandar código"}</button>
          </div>
        </div>
      )}
      {paso === 2 && (
        <div style={{ marginTop: 12 }}>
          <p className="hint" style={{ margin: "0 0 8px" }}>Paso 2 de 2: escribe el código que te llegó y la palabra BORRAR.</p>
          <input className="field" inputMode="numeric" placeholder="Código de 6 dígitos" value={code} onChange={(e) => setCode(e.target.value)} maxLength={6} />
          <input className="field" style={{ marginTop: 8 }} placeholder="Escribe BORRAR" value={palabra} onChange={(e) => setPalabra(e.target.value)} />
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginTop: 10 }}>
            <button className="btn sm ghost" onClick={() => setPaso(0)}>Cancelar</button>
            <button className="btn sm danger" disabled={busy || code.length !== 6 || palabra.trim().toUpperCase() !== "BORRAR"} onClick={confirmar}>{busy ? "Borrando…" : "Borrar todo"}</button>
          </div>
        </div>
      )}
      {WA_NUMBER && paso === 2 && <p className="hint">¿No llegó? Escríbele algo a LucaBot primero y vuelve a pedirlo.</p>}
      <Toast msg={toast} />
    </div>
  );
}
