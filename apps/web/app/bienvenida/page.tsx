"use client";

// Bienvenida (Ronda 3 + Ronda final · módulo onboarding): registro desde el celular en una sola pasada.
// Pasos: Hola → Tú → Perfil → Cuentas → Saldos → Ingreso → Pagos fijos → Presupuesto 50/30/20 → Meta → Correo (y celular si entró por BSUID) → Listo.
// Reabrir un paso para usuarios ya registrados: /bienvenida?paso=presupuesto o ?paso=meta (muestra solo ese paso y Listo).
import { apiNotif } from "@/lib/api.notificaciones";
import { fijarMoneda, sym, useMoneda, type Moneda } from "@/lib/moneda";
import { Suspense, useEffect, useMemo, useState } from "react";
import { ElegirModo } from "@/components/ModoCuentas";
import { useRouter, useSearchParams } from "next/navigation";
import { apiOnboarding, type CatalogItem, type MetaTipo, type OnboardingState, type OnboardingSummary, type Perfil, type Propuesta, type PropuestaGasto } from "@/lib/api.onboarding";
import { soles } from "@/lib/format";
import { Icono } from "@/components/Icono";
import { BankBadge } from "@/components/BankBadge";
import { Toast, useToast } from "@/components/ui";

type Sel = { key?: string; name: string; type: CatalogItem["type"]; kind: "gastar" | "guardar"; emoji: string; balance: string };
type Fijo = { name: string; amount: string; day: string };
type Paso = "hola" | "tu" | "perfil" | "cuentas" | "saldos" | "ingreso" | "fijos" | "presupuesto" | "meta" | "correo" | "listo";

const EMOJI: Record<CatalogItem["type"], string> = { efectivo: "💵", billetera: "📱", debito: "💳", credito: "💳", ahorro: "🏦", inversion: "📈" };
const ICONO_PERFIL: Record<string, string> = { estudiante: "estudio", familia: "compartidos", profesional: "trabajo", cero: "saltar" };
const FLUJO: Paso[] = ["hola", "tu", "perfil", "cuentas", "saldos", "ingreso", "fijos", "presupuesto", "meta", "correo", "listo"];
const toCents = (s: string) => { const n = Number(String(s).replace(/[^\d.,-]/g, "").replace(",", ".")); return Number.isFinite(n) ? Math.round(n * 100) : 0; };
const mesActual = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; };
const mesesHasta = (target: string) => { const [cy = 0, cm = 0] = mesActual().split("-").map(Number); const [ty = 0, tm = 0] = target.split("-").map(Number); return Math.max(1, (ty - cy) * 12 + (tm - cm)); };
const pct = (parte: number, total: number) => (total > 0 ? Math.round((parte / total) * 100) : 0);

export default function BienvenidaPage() {
  return <Suspense fallback={<div className="ob"><p className="sub">Cargando…</p></div>}><Bienvenida /></Suspense>;
}

function Bienvenida() {
  const router = useRouter();
  const params = useSearchParams();
  const reabrir = (params.get("paso") === "presupuesto" || params.get("paso") === "meta") ? (params.get("paso") as "presupuesto" | "meta") : null;
  const pasos: Paso[] = useMemo(() => (reabrir ? [reabrir, "listo"] : FLUJO), [reabrir]);

  const [st, setSt] = useState<OnboardingState | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [i, setI] = useState(0);
  const paso = pasos[i];
  const [nombre, setNombre] = useState("");
  const [perfil, setPerfil] = useState<Perfil | null>(null);
  const [variable, setVariable] = useState(false);
  const [ingreso, setIngreso] = useState("");
  const [diaPago, setDiaPago] = useState("");
  const [sel, setSel] = useState<Sel[]>([]);
  const [otra, setOtra] = useState(false);
  const [otraNombre, setOtraNombre] = useState("");
  const [otraTipo, setOtraTipo] = useState<CatalogItem["type"]>("debito");
  const [fijos, setFijos] = useState<Fijo[]>([{ name: "", amount: "", day: "" }]);
  const [correo, setCorreo] = useState("");
  const [celular, setCelular] = useState("");
  // presupuesto 50/30/20
  const [prop, setProp] = useState<Propuesta | null>(null);
  const [gasto, setGasto] = useState<PropuestaGasto | null>(null);
  const [modo, setModo] = useState<"gasto" | "5030">("5030");
  const [ajustado, setAjustado] = useState(false);
  const [propBusy, setPropBusy] = useState(false);
  const [montos, setMontos] = useState<Record<string, string>>({});
  const [usaPresupuesto, setUsaPresupuesto] = useState(false);
  // meta principal
  const [metaTipo, setMetaTipo] = useState<MetaTipo | null>(null);
  const [metaNombre, setMetaNombre] = useState("");
  const [metaMonto, setMetaMonto] = useState("");
  const [metaMes, setMetaMes] = useState("");
  const [busy, setBusy] = useState(false);
  const [resumen, setResumen] = useState<OnboardingSummary | null>(null);
  const [resumenReabrir, setResumenReabrir] = useState<{ budget_total_cents?: number; goal?: { emoji: string; name: string; target_cents: number; monthly_cents: number } } | null>(null);
  const [modoCuentas, setModoCuentas] = useState<"practico" | "detallado">("practico");
  const [toast, show] = useToast();

  useEffect(() => {
    apiOnboarding.state().then((s) => {
      setSt(s);
      if (!reabrir && !s.pending) { router.replace("/"); return; }
      if (reabrir && s.pending) { router.replace("/bienvenida"); return; }
      if (s.user.name && s.user.name !== "Nuevo") setNombre(s.user.name);
      setPerfil(s.user.profile);
      setVariable(s.user.income_variable);
      if (s.user.monthly_income_cents) setIngreso(String(s.user.monthly_income_cents / 100));
      if (s.user.pay_day) setDiaPago(String(s.user.pay_day));
      if (s.user.email) setCorreo(s.user.email);
      if (s.user.contact_phone) setCelular(s.user.contact_phone);
      if (s.accounts.length) setSel(s.accounts.map((a) => ({ name: a.name, type: a.type, kind: a.kind, emoji: EMOJI[a.type], balance: a.balance_cents ? String(a.balance_cents / 100) : "" })));
    }).catch((e: Error) => setErr(e.message));
  }, [router, reabrir]);

  const catalog = st?.catalog ?? [];
  const isSel = (c: CatalogItem) => sel.some((s) => s.key === c.key || s.name === c.name);
  const toggle = (c: CatalogItem) => setSel((xs) => isSel(c) ? xs.filter((s) => !(s.key === c.key || s.name === c.name)) : [...xs, { key: c.key, name: c.name, type: c.type, kind: c.kind, emoji: EMOJI[c.type], balance: "" }]);
  const addOtra = () => {
    const n = otraNombre.trim();
    if (n.length < 2) { show("Ponle un nombre"); return; }
    setSel((xs) => [...xs, { name: n, type: otraTipo, kind: otraTipo === "ahorro" || otraTipo === "inversion" ? "guardar" : "gastar", emoji: EMOJI[otraTipo], balance: "" }]);
    setOtra(false); setOtraNombre("");
  };
  /** Elegir perfil preselecciona sus cuentas típicas (las escritas a mano se conservan). */
  const elegirPerfil = (p: Perfil) => {
    setPerfil(p);
    const def = st?.perfiles.find((x) => x.key === p);
    const typ = (def?.cuentas ?? []).map((k) => catalog.find((c) => c.key === k)).filter((c): c is CatalogItem => !!c);
    setSel((xs) => [...typ.map((c) => xs.find((s) => s.key === c.key) ?? { key: c.key, name: c.name, type: c.type, kind: c.kind, emoji: EMOJI[c.type], balance: "" }), ...xs.filter((s) => !s.key)]);
  };
  const fijosValidos = useMemo(() => fijos.filter((f) => f.name.trim() && toCents(f.amount) > 0), [fijos]);
  const fijosCents = useMemo(() => fijosValidos.reduce((t, f) => t + toCents(f.amount), 0), [fijosValidos]);
  const totalSaldo = useMemo(() => sel.filter((s) => s.kind === "gastar" && s.type !== "credito").reduce((t, s) => t + toCents(s.balance), 0), [sel]);
  const ingresoCents = toCents(ingreso);
  const ingresoEfectivo = reabrir ? (st?.user.monthly_income_cents ?? 0) : ingresoCents;

  // propuesta 50/30/20: se pide una sola vez cada vez que se entra al paso (así no se pisan los montos que el usuario edita)
  const [propErr, setPropErr] = useState<string | null>(null);
  useEffect(() => {
    if (paso !== "presupuesto") return;
    if (ingresoEfectivo <= 0 && !reabrir) { setProp(null); return; }
    if (prop) return; // ya hay propuesta (el usuario puede estar editando montos)
    let vivo = true;
    setPropBusy(true); setPropErr(null);
    apiOnboarding.propuesta(reabrir ? {} : { profile: perfil, income_cents: ingresoCents, fixed_cents: fijosCents })
      .then((r) => { if (!vivo) return; setProp(r.propuesta); const g = r.segun_gasto ?? null; setGasto(g); setAjustado(false); setModo(g ? "gasto" : "5030"); setMontos(Object.fromEntries((g ?? r.propuesta).items.map((it) => [it.category_id, String(it.limit_cents / 100)]))); })
      .catch((e: Error) => { if (vivo) setPropErr(e.message || "No se pudo calcular la propuesta."); })
      .finally(() => { if (vivo) setPropBusy(false); });
    return () => { vivo = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paso, ingresoEfectivo]);

  useEffect(() => { if (paso !== "presupuesto" && paso !== "meta" && paso !== "correo" && paso !== "listo") setProp(null); }, [paso]);

  const conGasto = modo === "gasto" && !!gasto;
  const itemsPresupuesto = useMemo(() => ((conGasto ? gasto?.items : prop?.items) ?? []).map((it) => ({ ...it, limit_cents: toCents(montos[it.category_id] ?? "") })), [conGasto, gasto, prop, montos]);
  const elegirModo = (m: "gasto" | "5030", aj = false) => {
    setModo(m); setAjustado(aj);
    setMontos(Object.fromEntries(m === "gasto" ? (gasto?.items ?? []).map((it) => [it.category_id, String((aj ? it.fitted_cents : it.limit_cents) / 100)]) : (prop?.items ?? []).map((it) => [it.category_id, String(it.limit_cents / 100)])));
  };
  const totNec = itemsPresupuesto.filter((x) => x.nature === "necesidad").reduce((t, x) => t + x.limit_cents, 0);
  const totGus = itemsPresupuesto.filter((x) => x.nature === "gusto").reduce((t, x) => t + x.limit_cents, 0);
  const totPresupuesto = totNec + totGus;
  const aporteSugerido = useMemo(() => { const c = toCents(metaMonto); return c > 0 && metaMes ? Math.ceil(c / mesesHasta(metaMes) / 100) * 100 : 0; }, [metaMonto, metaMes]);
  const metaCompleta = !!metaTipo && toCents(metaMonto) > 0 && /^\d{4}-\d{2}$/.test(metaMes) && metaMes >= mesActual();
  const metaBody = () => (metaCompleta && metaTipo ? { kind: metaTipo, name: metaTipo === "otra" ? (metaNombre.trim() || "Mi meta") : undefined, target_cents: toCents(metaMonto), target_month: metaMes } : null);

  const puede = () => {
    if (paso === "tu") return nombre.trim().length >= 2;
    if (paso === "perfil") return !!perfil;
    if (paso === "cuentas") return sel.length >= 1;
    if (paso === "correo") return (!correo.trim() || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo.trim())) && (!celular.trim() || /^\d{8,15}$/.test(celular.replace(/\D/g, "")));
    return true;
  };
  const mon = useMoneda();
  const [monedas, setMonedas] = useState<Moneda[]>([]);
  const [locked, setLocked] = useState(true);
  useEffect(() => { apiNotif.config().then((c) => { setMonedas(c.currencies ?? []); setLocked(!!c.user.currency_locked); }).catch(() => undefined); }, []);
  const cambiarMoneda = async (code: string) => { try { await apiNotif.patchConfig({ currency: code }); const m = monedas.find((x) => x.code === code); if (m) fijarMoneda(m); setSt(await apiOnboarding.state()); setPerfil(null); setSel([]); } catch (e) { show((e as Error).message); } };
  const siguiente = () => { if (puede()) setI((p) => Math.min(pasos.length - 1, p + 1)); };
  const atras = () => setI((p) => Math.max(0, p - 1));

  const terminar = async () => {
    if (!puede()) return;
    setBusy(true);
    try {
      const r = await apiOnboarding.finish({
        name: nombre.trim(), income_variable: variable,
        monthly_income_cents: ingreso ? ingresoCents : null, pay_day: diaPago ? Number(diaPago) : null,
        accounts: sel.map((s) => ({ key: s.key, name: s.key ? undefined : s.name, type: s.key ? undefined : s.type, balance_cents: toCents(s.balance) })),
        commitments: fijosValidos.map((f) => ({ name: f.name.trim(), amount_cents: toCents(f.amount), due_day: Math.min(31, Math.max(1, Number(f.day) || 1)) })),
        email: correo.trim() || null,
        cuentas_modo: modoCuentas,
        profile: perfil,
        contact_phone: st?.ask_phone ? (celular.replace(/\D/g, "") || null) : undefined,
        budget: usaPresupuesto && itemsPresupuesto.some((x) => x.limit_cents > 0) ? { items: itemsPresupuesto.filter((x) => x.limit_cents > 0).map((x) => ({ category_id: x.category_id, limit_cents: x.limit_cents })) } : null,
        goal: metaBody()
      });
      setResumen(r.summary); setI(pasos.length - 1);
    } catch (e) { show((e as Error).message || "No se pudo guardar. Inténtalo de nuevo."); } finally { setBusy(false); }
  };

  /** Reabrir: guarda solo el paso y pasa a Listo */
  const guardarReabrir = async (que: "presupuesto" | "meta") => {
    setBusy(true);
    try {
      if (que === "presupuesto") {
        const items = itemsPresupuesto.filter((x) => x.limit_cents > 0).map((x) => ({ category_id: x.category_id, limit_cents: x.limit_cents }));
        if (!items.length) { show("Pon al menos un tope mayor a 0."); return; }
        const r = await apiOnboarding.guardarPresupuesto(items);
        setResumenReabrir({ budget_total_cents: r.total_cents });
      } else {
        const b = metaBody();
        if (!b) { show("Falta el monto o el mes."); return; }
        const r = await apiOnboarding.guardarMeta(b);
        setResumenReabrir({ goal: r.goal });
      }
      setI(pasos.length - 1);
    } catch (e) { show((e as Error).message || "No se pudo guardar."); } finally { setBusy(false); }
  };

  if (err) return <div className="ob"><h2>Algo salió mal</h2><p className="sub">{err}</p><a className="btn" href="/entrar/vencido">Pedir otro enlace</a></div>;
  if (!st) return <div className="ob"><p className="sub">Cargando…</p></div>;

  const enFlujo = paso !== "hola" && paso !== "listo";
  const barra = pasos.filter((p) => p !== "hola" && p !== "listo");
  const primerNombre = (nombre || st.user.name || "").trim().split(" ")[0];

  return (
    <div className="ob">
      {enFlujo && !reabrir && (
        <div className="steps" aria-label={`Paso ${i} de ${barra.length}`}>{barra.map((p, k) => <i key={p} className={k < i ? "on" : ""} />)}</div>
      )}
      {enFlujo && !reabrir && <div className="ob-paso">Paso {i} de {barra.length}</div>}
      {reabrir && enFlujo && <button type="button" className="btn sm ghost" style={{ alignSelf: "flex-start", marginBottom: 10 }} onClick={() => router.push("/")}>‹ Volver al Home</button>}

      {paso === "hola" && (
        <div style={{ flex: 1, display: "flex", flexDirection: "column", justifyContent: "center", textAlign: "center", gap: 10 }}>
          {/* Logo de LucaBot: estas tres líneas van siempre así, con sus colores */}
          <div style={{ font: "700 44px var(--display)", color: "var(--teal)" }}>LucaBot</div>
          <div style={{ fontWeight: 600 }}>Tu Coach Financiero Personal</div>
          <div style={{ color: "var(--purple)", fontStyle: "italic" }}>Gestiona. Ahorra. Avanza.</div>
          <div className="ob-lista">
            {([["billetera", "Tus cuentas y cuánto hay en cada una"], ["compromisos", "Tus pagos fijos del mes"], ["presupuestos", "Un presupuesto para arrancar"]] as const).map(([n, t]) => <div key={n}><Icono n={n} size={20} /><span>{t}</span></div>)}
          </div>
          <button className="btn block" onClick={siguiente}>Empezar</button>
          <p className="hint">{st.ask_phone ? "Tu usuario de WhatsApp ya está vinculado." : `Tu número ${st.user.phone ? `+${st.user.phone}` : ""} ya está vinculado a WhatsApp.`}</p>
        </div>
      )}

      {paso === "tu" && (
        <>
          <h2>Cuéntanos de ti</h2>
          <p className="sub">Para saludarte por tu nombre.</p>
          <label className="lbl">Nombre</label>
          <input className="field" value={nombre} onChange={(e) => setNombre(e.target.value)} placeholder="¿Cómo te llamas?" autoFocus />
          {monedas.length > 0 && !locked && <>
            <label className="lbl" htmlFor="ob-mon" style={{ display: "block", marginTop: 12 }}>¿En qué moneda manejas tu plata?</label>
            <select id="ob-mon" className="field" value={mon.code} onChange={(e) => void cambiarMoneda(e.target.value)}>{monedas.map((m) => <option key={m.code} value={m.code}>{m.symbol} · {m.name}</option>)}</select>
          </>}
          <p className="hint">Tu correo lo pedimos al final y es opcional.</p>
        </>
      )}

      {paso === "perfil" && (
        <>
          <h2>Un perfil para arrancar</h2>
          <p className="sub">Solo rellena lo básico, luego lo ajustas.</p>
          {st.perfiles.map((p) => (
            <button key={p.key} type="button" className={`opt ${perfil === p.key ? "sel" : ""}`} aria-pressed={perfil === p.key} onClick={() => elegirPerfil(p.key)}>
              <b><Icono n={ICONO_PERFIL[p.key] ?? "persona"} size={22} /></b><span style={{ flex: 1 }}><b style={{ fontSize: 14 }}>{p.label}</b><br /><span className="muted" style={{ fontSize: 12 }}>{p.hint}</span></span>
            </button>
          ))}
          <p className="hint">El perfil preselecciona tus cuentas, reparte tu presupuesto y esconde las categorías que no usas. Nada es definitivo.</p>
        </>
      )}

      {paso === "cuentas" && (
        <>
          <h2>¿Dónde guardas tu dinero?</h2>
          <p className="sub">Marca todas las que uses. Cada cuenta es para gastar o para guardar.</p>
          {catalog.map((c) => (
            <button key={c.key} type="button" className={`opt ${isSel(c) ? "sel" : ""}`} aria-pressed={isSel(c)} onClick={() => toggle(c)}>
              <b><BankBadge account={{ name: c.name, type: c.type }} size={28} /></b><span style={{ flex: 1 }}>{c.name}</span><span className={`chip ${c.kind === "guardar" ? "c-pur" : "c-teal"}`}>{c.kind}</span>
            </button>
          ))}
          {sel.filter((s) => !s.key).map((s) => (
            <button key={s.name} type="button" className="opt sel" onClick={() => setSel((xs) => xs.filter((x) => x !== s))}>
              <b><BankBadge account={{ name: s.name, type: s.type }} size={28} /></b><span style={{ flex: 1 }}>{s.name}</span><span className={`chip ${s.kind === "guardar" ? "c-pur" : "c-teal"}`}>{s.kind}</span>
            </button>
          ))}
          {!otra ? (
            <button type="button" className="opt" style={{ borderStyle: "dashed" }} onClick={() => setOtra(true)}>
              <b style={{ color: "var(--marca)" }}><Icono n="agregar" size={22} /></b><span style={{ flex: 1 }}><b style={{ fontSize: 14 }}>Agregar otra</b><br /><span className="muted" style={{ fontSize: 12 }}>Banco, billetera, tarjeta o efectivo</span></span>
            </button>
          ) : (
            <div className="card" style={{ marginTop: 8 }}>
              <input className="field" value={otraNombre} onChange={(e) => setOtraNombre(e.target.value)} placeholder="Nombre (ej. Crédito BBVA Black)" autoFocus />
              <select className="field" style={{ marginTop: 8 }} value={otraTipo} onChange={(e) => setOtraTipo(e.target.value as CatalogItem["type"])}>
                <option value="billetera">Billetera digital{mon.code === "PEN" ? " (Yape, Plin, Tunki)" : ""}</option>
                <option value="debito">Débito</option>
                <option value="efectivo">Efectivo</option>
                <option value="ahorro">Ahorro (para guardar)</option>
                <option value="inversion">Inversión (para guardar)</option>
                <option value="credito">Tarjeta de crédito</option>
              </select>
              <div style={{ display: "flex", gap: 8, marginTop: 8 }}><button className="btn sm" onClick={addOtra}>Agregar</button><button className="btn sm ghost" onClick={() => setOtra(false)}>Cancelar</button></div>
            </div>
          )}
          <h3 style={{ margin: "18px 0 0", fontSize: 15 }}>¿Cómo quieres llevar tus cuentas?</h3>
          <ElegirModo modo={modoCuentas} onPick={setModoCuentas} />
          <p className="hint">Puedes cambiarlo después en Mi billetera.</p>
        </>
      )}

      {paso === "saldos" && (
        <>
          <h2>Saldos actuales</h2>
          <p className="sub">¿Cuánto tienes hoy en cada una? Opcional, pero con esto tu Libre para gastar es real desde el primer día.</p>
          {sel.map((s, k) => (
            <div className="fieldrow" key={s.name}>
              <span style={{ display: "flex", alignItems: "center", gap: 8 }}><BankBadge account={{ name: s.name, type: s.type }} size={28} />{s.name} <span className={`chip ${s.kind === "guardar" ? "c-pur" : "c-teal"}`} style={{ marginLeft: 4 }}>{s.type === "credito" ? "debes" : s.kind}</span></span>
              <input className="field" inputMode="decimal" placeholder={`${sym()} 0`} value={s.balance} onChange={(e) => setSel((xs) => xs.map((x, j) => j === k ? { ...x, balance: e.target.value } : x))} />
            </div>
          ))}
          <p className="hint">Disponible para gastar: <b>{soles(totalSaldo)}</b>. Puedes cambiarlo después en Mi billetera.</p>
        </>
      )}

      {paso === "ingreso" && (
        <>
          <h2>Tu ingreso mensual aproximado</h2>
          <p className="sub">Para calcular tu 50/30/20. Es confidencial.</p>
          <label className="lbl">Al mes ({sym()})</label>
          <input className="field" inputMode="decimal" value={ingreso} onChange={(e) => setIngreso(e.target.value)} placeholder="Ej. 3500" />
          <label className="sw" style={{ marginTop: 14 }} onClick={() => setVariable((v) => !v)}><i className={variable ? "on" : ""} /><span>No tengo ingreso fijo (varía mes a mes)</span></label>
          <p className="hint">{variable ? "LucaBot usará el promedio de tus últimos 3 meses y lo recalculará cada mes. Tus alertas de presupuesto se adelantan (60 / 80 %)." : "Con ingreso fijo las alertas saltan al 70 % y al 90 % de cada tope."}</p>
          <label className="lbl" style={{ display: "block", marginTop: 14 }}>Día en que te pagan (opcional)</label>
          <input className="field" inputMode="numeric" value={diaPago} onChange={(e) => setDiaPago(e.target.value.replace(/\D/g, "").slice(0, 2))} placeholder="Ej. 30" style={{ maxWidth: 120 }} />
          <p className="hint">Puedes cambiarlo después desde Configuración.</p>
        </>
      )}

      {paso === "fijos" && (
        <>
          <h2>Pagos fijos del mes</h2>
          <p className="sub">Alquiler, cuotas, suscripciones. Se descuentan de tu Libre para gastar antes de que los pagues.</p>
          <div className="mini" style={{ fontSize: 11, color: "var(--muted)" }}><span>Qué</span><span>Monto</span><span>Día</span><span /></div>
          {fijos.map((f, k) => (
            <div className="mini" key={k}>
              <input className="field" placeholder="Alquiler" value={f.name} onChange={(e) => setFijos((xs) => xs.map((x, j) => j === k ? { ...x, name: e.target.value } : x))} />
              <input className="field" inputMode="decimal" placeholder="1400" value={f.amount} onChange={(e) => setFijos((xs) => xs.map((x, j) => j === k ? { ...x, amount: e.target.value } : x))} />
              <input className="field" inputMode="numeric" placeholder="21" value={f.day} onChange={(e) => setFijos((xs) => xs.map((x, j) => j === k ? { ...x, day: e.target.value.replace(/\D/g, "").slice(0, 2) } : x))} />
              <button type="button" className="btn sm ghost" aria-label="Quitar" style={{ padding: 0 }} onClick={() => setFijos((xs) => xs.length > 1 ? xs.filter((_, j) => j !== k) : [{ name: "", amount: "", day: "" }])}><Icono n="cerrar" size={16} /></button>
            </div>
          ))}
          <button type="button" className="btn sm ghost" style={{ marginTop: 8 }} onClick={() => setFijos((xs) => [...xs, { name: "", amount: "", day: "" }])}>+ Otro pago fijo</button>
          <p className="hint">Si no tienes, pasa al siguiente. Luego puedes agregarlos desde la web o escribiéndole a LucaBot "alquiler 1400 el 21".</p>
        </>
      )}

      {paso === "presupuesto" && (
        <>
          <h2>{gasto ? "Arma tu presupuesto" : "Tu presupuesto 50/30/20"}</h2>
          {gasto && (
            <div className="seg" role="radiogroup" aria-label="Cómo armarlo" style={{ width: "100%", margin: "4px 0 10px" }}>
              {([["gasto", "Según lo que gastas"], ["5030", "50/30/20"]] as const).map(([k, x]) => <button key={k} type="button" role="radio" aria-checked={modo === k} aria-pressed={modo === k} style={{ flex: 1 }} onClick={() => elegirModo(k)}>{x}</button>)}
            </div>
          )}
          {conGasto && gasto ? (
            <TopesSegunGasto g={gasto} items={itemsPresupuesto} montos={montos} setMonto={(id, v) => setMontos((m) => ({ ...m, [id]: v }))} total={totPresupuesto} ajustado={ajustado} onAjustar={() => elegirModo("gasto", true)} onVolver={() => elegirModo("gasto")} />
          ) : ingresoEfectivo <= 0 ? (
            <>
              <p className="sub">Sin tu ingreso no puedo proponerte topes. {reabrir ? "Ponlo en Configuración o escríbele a LucaBot \"/ingreso 3500\" y vuelve aquí." : "Si quieres, vuelve un paso y escríbelo; si no, lo saltamos y lo armas después desde Presupuestos."}</p>
              <div className="card ob-aviso"><Icono n="idea" size={16} style={{ marginRight: 6 }} />El 50/30/20 reparte tu ingreso en Necesidades (50 %), Gustos (30 %) y Ahorro (20 %).</div>
            </>
          ) : (
            <>
              <p className="sub">Con tu ingreso de <b>{soles(ingresoEfectivo)}</b>{prop && prop.fixed_cents > 0 ? <> y {soles(prop.fixed_cents)} en pagos fijos</> : null}. Los montos se pueden editar.</p>
              {propBusy && <p className="hint">Calculando…</p>}
              {propErr && <p className="hint" style={{ color: "var(--bad)" }}>{propErr}</p>}
              {prop && (
                <>
                  <div className="ob-bloque">
                    <div className="ob-bloque-h"><span><Icono n="home" size={16} style={{ marginRight: 6 }} />Necesidades · 50 %</span><b>{soles(totNec + prop.fixed_cents)} <small>({pct(totNec + prop.fixed_cents, prop.income_cents)} %)</small></b></div>
                    {prop.fixed_cents > 0 && <div className="fieldrow ob-fijo"><span><Icono n="compromisos" size={15} style={{ marginRight: 6 }} />Pagos fijos (ya registrados)</span><span className="ob-monto">{soles(prop.fixed_cents)}</span></div>}
                    {itemsPresupuesto.filter((x) => x.nature === "necesidad").map((it) => (
                      <div className="fieldrow" key={it.category_id}>
                        <span>{it.emoji} {it.name}</span>
                        <input className="field" inputMode="decimal" value={montos[it.category_id] ?? ""} onChange={(e) => setMontos((m) => ({ ...m, [it.category_id]: e.target.value }))} />
                      </div>
                    ))}
                    {!itemsPresupuesto.some((x) => x.nature === "necesidad") && <p className="hint">Tus pagos fijos ya cubren el 50 % de necesidades.</p>}
                  </div>
                  <div className="ob-bloque">
                    <div className="ob-bloque-h"><span><Icono n="fiesta" size={16} style={{ marginRight: 6 }} />Gustos · 30 %</span><b>{soles(totGus)} <small>({pct(totGus, prop.income_cents)} %)</small></b></div>
                    {itemsPresupuesto.filter((x) => x.nature === "gusto").map((it) => (
                      <div className="fieldrow" key={it.category_id}>
                        <span>{it.emoji} {it.name}</span>
                        <input className="field" inputMode="decimal" value={montos[it.category_id] ?? ""} onChange={(e) => setMontos((m) => ({ ...m, [it.category_id]: e.target.value }))} />
                      </div>
                    ))}
                  </div>
                  <div className="ob-bloque ob-ahorro">
                    <div className="ob-bloque-h"><span><Icono n="ahorro" size={16} style={{ marginRight: 6 }} />Ahorro · 20 %</span><b>{soles(prop.ahorro_cents)} <small>({pct(prop.ahorro_cents, prop.income_cents)} %)</small></b></div>
                    <p className="hint" style={{ margin: 0 }}>Informativo: es lo que te queda para guardar si respetas los topes. Si creas una meta en el siguiente paso, se descuenta de tu Libre.</p>
                  </div>
                  <div className="ob-total"><span>Topes del mes</span><b>{soles(totPresupuesto)} · {pct(totPresupuesto, prop.income_cents)} % de tu ingreso</b></div>
                </>
              )}
            </>
          )}
        </>
      )}

      {paso === "meta" && (
        <>
          <h2>¿Para qué ahorras?</h2>
          <p className="sub">Tu meta principal, opcional.</p>
          <div className="ob-grid2">
            {st.metas.map((m) => (
              <button key={m.key} type="button" className={`opt ${metaTipo === m.key ? "sel" : ""}`} style={{ margin: 0 }} aria-pressed={metaTipo === m.key} onClick={() => setMetaTipo((t) => (t === m.key ? null : m.key))}>
                <b>{m.emoji}</b><span>{m.label}</span>
              </button>
            ))}
          </div>
          {metaTipo && (
            <div className="card" style={{ marginTop: 12 }}>
              {metaTipo === "otra" && (<><label className="lbl">Nombre</label><input className="field" value={metaNombre} onChange={(e) => setMetaNombre(e.target.value)} placeholder="Ej. Laptop nueva" style={{ marginBottom: 10 }} /></>)}
              <div className="ob-grid2">
                <div><label className="lbl">Monto ({sym()})</label><input className="field" inputMode="decimal" value={metaMonto} onChange={(e) => setMetaMonto(e.target.value)} placeholder="Ej. 3000" /></div>
                <div><label className="lbl">Mes objetivo</label><input className="field" type="month" min={mesActual()} value={metaMes} onChange={(e) => setMetaMes(e.target.value)} /></div>
              </div>
              {aporteSugerido > 0 && <p className="hint" style={{ marginBottom: 0 }}>Aporte sugerido: <b>{soles(aporteSugerido)} al mes</b> durante {mesesHasta(metaMes)} {mesesHasta(metaMes) === 1 ? "mes" : "meses"}. Se descuenta de tu Libre para gastar.</p>}
              {metaMes && metaMes < mesActual() && <p className="hint" style={{ color: "var(--bad)" }}>Ese mes ya pasó.</p>}
            </div>
          )}
        </>
      )}

      {paso === "correo" && (
        <>
          <h2>{st.ask_phone ? "Correo y celular de respaldo" : "Correo de respaldo"}</h2>
          <p className="sub"><b>Opcional.</b> Sirve para recuperar tu cuenta si cambias de número de celular. Puedes ponerlo después en Configuración.</p>
          <label className="lbl">Correo</label>
          <input className="field" type="email" inputMode="email" value={correo} onChange={(e) => setCorreo(e.target.value)} placeholder="tu@correo.com" />
          {st.ask_phone && (
            <>
              <label className="lbl" style={{ display: "block", marginTop: 14 }}>Celular (opcional)</label>
              <input className="field" type="tel" inputMode="tel" value={celular} onChange={(e) => setCelular(e.target.value.replace(/[^\d+ ]/g, ""))} placeholder="51 999 000 000" />
              <p className="hint">Entraste con tu usuario de WhatsApp, así que no vemos tu número. Con él también podemos recuperar tu cuenta.</p>
            </>
          )}
          <p className="hint">Se guarda solo para reconocerte si cambias de número. No te mandamos correos ni publicidad.</p>
        </>
      )}

      {paso === "listo" && (
        <div style={{ textAlign: "center", paddingTop: 30 }}>
          <div style={{ color: "var(--marca)", marginBottom: 6 }}><Icono n="hecho" size={52} /></div>
          <h2>{reabrir ? "¡Listo!" : `¡Todo listo, ${primerNombre}!`}</h2>
          {resumen && (
            <div className="card" style={{ textAlign: "left", marginTop: 12 }}>
              <div style={{ borderBottom: "1px solid var(--line)", paddingBottom: 12, marginBottom: 4 }}>
                <div className="lbl">Libre para gastar</div>
                <div className="kpi" style={{ fontSize: 32, color: resumen.libre_cents < 0 ? "var(--bad)" : "var(--marca)" }}>{resumen.libre_cents < 0 ? "−" : ""}{soles(Math.abs(resumen.libre_cents))}</div>
                <small className="muted">{soles(resumen.libre_per_day_cents)} al día · {resumen.days_left} días hasta fin de mes</small>
              </div>
              <div className="row"><span>Disponible</span><b>{soles(resumen.disponible_cents)}</b></div>
              {resumen.ahorrado_cents > 0 && <div className="row"><span>Ahorrado</span><b>{soles(resumen.ahorrado_cents)}</b></div>}
              {resumen.commitments_pending_cents > 0 && <div className="row"><span>Pagos fijos pendientes</span><b>−{soles(resumen.commitments_pending_cents)}</b></div>}
              {resumen.budget_total_cents > 0 && <div className="row"><span>Presupuesto del mes</span><b>{soles(resumen.budget_total_cents)}</b></div>}
              {resumen.goal && <div className="row" style={{ border: 0 }}><span>{resumen.goal.emoji} Meta {resumen.goal.name}</span><b>{soles(resumen.goal.target_cents)} · {soles(resumen.goal.monthly_cents)}/mes</b></div>}
            </div>
          )}
          {resumenReabrir && (
            <div className="card" style={{ textAlign: "left", marginTop: 12 }}>
              {resumenReabrir.budget_total_cents !== undefined && <div className="row" style={{ border: 0 }}><span>Presupuesto del mes</span><b>{soles(resumenReabrir.budget_total_cents)}</b></div>}
              {resumenReabrir.goal && <div className="row" style={{ border: 0 }}><span>{resumenReabrir.goal.emoji} Meta {resumenReabrir.goal.name}</span><b>{soles(resumenReabrir.goal.target_cents)} · {soles(resumenReabrir.goal.monthly_cents)}/mes</b></div>}
            </div>
          )}
          {reabrir
            ? <p className="sub" style={{ marginTop: 12 }}>{reabrir === "presupuesto" ? "Te aviso cuando te acerques a cada tope. Cámbialos cuando quieras en Presupuestos." : "Tu aporte mensual se descuenta de tu Libre para gastar."}</p>
            : <p className="sub" style={{ marginTop: 12 }}>Te mandé este resumen por WhatsApp. Desde ahora escríbele tus gastos a LucaBot: <b>{mon.code === "PEN" ? '"café 12 con yape"' : '"café 45 en efectivo"'}</b>.</p>}
          {!reabrir && <a className="btn block" href={`https://wa.me/${process.env.NEXT_PUBLIC_WA_NUMBER ?? "15556595265"}?text=hola`}><Icono n="chat" size={16} style={{ marginRight: 6 }} />Seguir en WhatsApp</a>}
          {reabrir === "presupuesto" && <button className="btn block" onClick={() => router.replace("/presupuestos")}><Icono n="presupuestos" size={16} style={{ marginRight: 6 }} />Ver mis presupuestos</button>}
          <button className={`btn block ${reabrir !== "meta" ? "ghost" : ""}`} style={{ marginTop: 8 }} onClick={() => router.replace("/")}><Icono n="home" size={16} style={{ marginRight: 6 }} />Ver mi Home</button>
        </div>
      )}

      {enFlujo && paso !== "presupuesto" && paso !== "meta" && (
        <div className="nav">
          <button className="btn ghost" onClick={atras} disabled={i === 0}>Atrás</button>
          {paso !== "correo"
            ? <button className="btn" onClick={siguiente} disabled={!puede()}>{(paso === "saldos" || paso === "fijos") && !(paso === "saldos" ? sel.some((s) => s.balance) : fijosValidos.length) ? "Saltar" : "Continuar"}</button>
            : <button className="btn" onClick={terminar} disabled={busy || !puede()}>{busy ? "Guardando…" : correo.trim() || celular.trim() ? "Terminar" : "Omitir y terminar"}</button>}
        </div>
      )}
      {paso === "presupuesto" && (
        <div className="nav" style={{ flexWrap: "wrap" }}>
          {!reabrir && <button className="btn ghost" onClick={atras}>Atrás</button>}
          {ingresoEfectivo > 0 && prop && totPresupuesto > 0
            ? <button className="btn" disabled={busy || propBusy} onClick={() => { if (reabrir) void guardarReabrir("presupuesto"); else { setUsaPresupuesto(true); siguiente(); } }}>{busy ? "Guardando…" : "Usar esta propuesta"}</button>
            : <button className="btn" disabled={propBusy} onClick={() => { if (reabrir) router.replace("/"); else { setUsaPresupuesto(false); siguiente(); } }}>Continuar</button>}
          {ingresoEfectivo > 0 && <button className="btn ghost" style={{ flexBasis: "100%" }} onClick={() => { if (reabrir) router.replace("/"); else { setUsaPresupuesto(false); siguiente(); } }}>Después</button>}
        </div>
      )}
      {paso === "meta" && (
        <div className="nav" style={{ flexWrap: "wrap" }}>
          {!reabrir && <button className="btn ghost" onClick={atras}>Atrás</button>}
          <button className="btn" disabled={busy || (!!metaTipo && !metaCompleta) || (!!reabrir && !metaTipo)} onClick={() => { if (reabrir) void guardarReabrir("meta"); else siguiente(); }}>{busy ? "Guardando…" : metaTipo ? "Guardar meta" : "Continuar"}</button>
          <button className="btn ghost" style={{ flexBasis: "100%" }} onClick={() => { setMetaTipo(null); if (reabrir) router.replace("/"); else siguiente(); }}>Definirla después</button>
        </div>
      )}
      <Toast msg={toast} />
    </div>
  );
}

/** PR1 · topes según lo habitual de los últimos meses, con 10 % menos; avisa si no entra en el sueldo y lo ajusta */
function TopesSegunGasto({ g, items, montos, setMonto, total, ajustado, onAjustar, onVolver }: { g: PropuestaGasto; items: { category_id: string; name: string; emoji: string }[]; montos: Record<string, string>; setMonto: (id: string, v: string) => void; total: number; ajustado: boolean; onAjustar: () => void; onVolver: () => void }) {
  const de = (id: string) => g.items.find((x) => x.category_id === id)!;
  const hayTopes = g.items.some((x) => x.current_cents !== null);
  const pasa = g.income_cents > 0 ? total - g.available_cents : 0;
  return (
    <>
      <p className="sub">{ajustado ? <>Ajustado para que entre: primero recorté los gustos{g.cut_needs ? " y después un poco lo demás" : ""}.</> : <>Miré {g.months === 1 ? "tu último mes" : `tus últimos ${g.months} meses`} y te propongo 10 % menos de lo que sueles gastar.</>} Puedes cambiar cualquier monto.</p>
      <div className="ob-bloque">
        <div className="fieldrow" style={{ marginTop: 0 }}><small className="muted">Categoría</small><small className="muted" style={{ textAlign: "right" }}>Tope al mes</small></div>
        {items.map((it) => (
          <div className="fieldrow" key={it.category_id}>
            <span>{it.emoji} {it.name}<br /><small className="muted">sueles gastar {soles(de(it.category_id).typical_cents)}{de(it.category_id).current_cents !== null ? ` · tope hoy ${soles(de(it.category_id).current_cents!)}` : ""}</small></span>
            <input className="field" inputMode="decimal" aria-label={`Tope de ${it.name}`} value={montos[it.category_id] ?? ""} onChange={(e) => setMonto(it.category_id, e.target.value)} />
          </div>
        ))}
      </div>
      <div className="ob-total"><span>Topes del mes</span><b>{soles(total)}{g.income_cents > 0 ? ` de ${soles(g.available_cents)}` : ""}</b></div>
      {g.income_cents > 0 && (
        <div className="card" style={{ marginTop: 10, borderLeft: `4px solid var(--${pasa > 0 ? "bad" : "ok"})` }}>
          {pasa > 0 ? <>Con estos topes <b>te pasas por {soles(pasa)}</b>.</> : pasa > -10000 ? <>Ya entra en tu sueldo, pero casi no queda para ahorrar.</> : <>Te quedarían <b>{soles(-pasa)}</b> para ahorrar.</>}
          <br /><small className="muted">De tu ingreso de {soles(g.income_cents)} resté {soles(g.fixed_cents)} de pagos fijos{g.installments_cents > 0 ? ` y ${soles(g.installments_cents)} de cuotas de tarjeta` : ""}.</small>
          {pasa > 0 && !ajustado && <button type="button" className="btn sm block" style={{ marginTop: 10 }} onClick={onAjustar}>Ajustar para que entre</button>}
        </div>
      )}
      {ajustado && <button type="button" className="btn sm ghost block" style={{ marginTop: 8 }} onClick={onVolver}>Volver a 10 % menos</button>}
      {hayTopes && <p className="hint">Ya tienes topes. No cambian hasta que guardes estos.</p>}
    </>
  );
}
