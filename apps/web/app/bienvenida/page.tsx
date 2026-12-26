"use client";

// Bienvenida (Ronda 3): registro desde el celular en una sola pasada, según las pantallas del Preview v39.
// Pasos: Hola → Cuéntanos de ti → ¿Dónde guardas tu dinero? → Saldos → Tu ingreso → Pagos fijos → Correo de respaldo → Listo.
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { api, type CatalogItem, type OnboardingState, type OnboardingSummary } from "@/lib/api";
import { soles } from "@/lib/format";
import { Toast, useToast } from "@/components/ui";

type Sel = { key?: string; name: string; type: CatalogItem["type"]; kind: "gastar" | "guardar"; emoji: string; balance: string };
type Fijo = { name: string; amount: string; day: string };

const EMOJI: Record<CatalogItem["type"], string> = { efectivo: "💵", billetera: "📱", debito: "💳", credito: "💳", ahorro: "🏦", inversion: "📈" };
const PASOS = ["Hola", "Tú", "Cuentas", "Saldos", "Ingreso", "Pagos fijos", "Correo", "Listo"];
const toCents = (s: string) => { const n = Number(String(s).replace(/[^\d.,-]/g, "").replace(",", ".")); return Number.isFinite(n) ? Math.round(n * 100) : 0; };

export default function Bienvenida() {
  const router = useRouter();
  const [st, setSt] = useState<OnboardingState | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [paso, setPaso] = useState(0);
  const [nombre, setNombre] = useState("");
  const [variable, setVariable] = useState(false);
  const [ingreso, setIngreso] = useState("");
  const [diaPago, setDiaPago] = useState("");
  const [sel, setSel] = useState<Sel[]>([]);
  const [otra, setOtra] = useState(false);
  const [otraNombre, setOtraNombre] = useState("");
  const [otraTipo, setOtraTipo] = useState<CatalogItem["type"]>("debito");
  const [fijos, setFijos] = useState<Fijo[]>([{ name: "", amount: "", day: "" }]);
  const [correo, setCorreo] = useState("");
  const [busy, setBusy] = useState(false);
  const [resumen, setResumen] = useState<OnboardingSummary | null>(null);
  const [toast, show] = useToast();

  useEffect(() => {
    api.onboardingState().then((s) => {
      setSt(s);
      if (!s.pending) { router.replace("/"); return; }
      if (s.user.name && s.user.name !== "Nuevo") setNombre(s.user.name);
      setVariable(s.user.income_variable);
      if (s.user.monthly_income_cents) setIngreso(String(s.user.monthly_income_cents / 100));
      if (s.user.pay_day) setDiaPago(String(s.user.pay_day));
      if (s.user.email) setCorreo(s.user.email);
      if (s.accounts.length) setSel(s.accounts.map((a) => ({ name: a.name, type: a.type, kind: a.kind, emoji: EMOJI[a.type], balance: a.balance_cents ? String(a.balance_cents / 100) : "" })));
    }).catch((e: Error) => setErr(e.message));
  }, [router]);

  const catalog = st?.catalog ?? [];
  const isSel = (c: CatalogItem) => sel.some((s) => s.key === c.key || s.name === c.name);
  const toggle = (c: CatalogItem) => setSel((xs) => isSel(c) ? xs.filter((s) => !(s.key === c.key || s.name === c.name)) : [...xs, { key: c.key, name: c.name, type: c.type, kind: c.kind, emoji: EMOJI[c.type], balance: "" }]);
  const addOtra = () => {
    const n = otraNombre.trim();
    if (n.length < 2) { show("Ponle un nombre"); return; }
    setSel((xs) => [...xs, { name: n, type: otraTipo, kind: otraTipo === "ahorro" || otraTipo === "inversion" ? "guardar" : "gastar", emoji: EMOJI[otraTipo], balance: "" }]);
    setOtra(false); setOtraNombre("");
  };
  const fijosValidos = useMemo(() => fijos.filter((f) => f.name.trim() && toCents(f.amount) > 0), [fijos]);
  const totalSaldo = useMemo(() => sel.filter((s) => s.kind === "gastar" && s.type !== "credito").reduce((t, s) => t + toCents(s.balance), 0), [sel]);

  const puede = () => {
    if (paso === 1) return nombre.trim().length >= 2;
    if (paso === 2) return sel.length >= 1;
    if (paso === 6) return !correo.trim() || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo.trim());
    return true;
  };
  const siguiente = () => { if (puede()) setPaso((p) => Math.min(PASOS.length - 1, p + 1)); };
  const atras = () => setPaso((p) => Math.max(0, p - 1));

  const terminar = async () => {
    if (!puede()) return;
    setBusy(true);
    try {
      const r = await api.finishOnboarding({
        name: nombre.trim(), income_variable: variable,
        monthly_income_cents: ingreso ? toCents(ingreso) : null, pay_day: diaPago ? Number(diaPago) : null,
        accounts: sel.map((s) => ({ key: s.key, name: s.key ? undefined : s.name, type: s.key ? undefined : s.type, balance_cents: toCents(s.balance) })),
        commitments: fijosValidos.map((f) => ({ name: f.name.trim(), amount_cents: toCents(f.amount), due_day: Math.min(31, Math.max(1, Number(f.day) || 1)) })),
        email: correo.trim() || null
      });
      setResumen(r.summary); setPaso(PASOS.length - 1);
    } catch (e) { show((e as Error).message || "No se pudo guardar. Inténtalo de nuevo."); } finally { setBusy(false); }
  };

  if (err) return <div className="ob"><h2>Algo salió mal</h2><p className="sub">{err}</p><a className="btn" href="/entrar/vencido">Pedir otro enlace</a></div>;
  if (!st) return <div className="ob"><p className="sub">Cargando…</p></div>;

  return (
    <div className="ob">
      {paso > 0 && paso < PASOS.length - 1 && (
        <>
          <div className="steps" aria-label={`Paso ${paso} de ${PASOS.length - 2}`}>{PASOS.slice(1, -1).map((p, i) => <i key={p} className={i < paso ? "on" : ""} />)}</div>
        </>
      )}

      {paso === 0 && (
        <div style={{ flex: 1, display: "flex", flexDirection: "column", justifyContent: "center", textAlign: "center", gap: 10 }}>
          <div style={{ font: "700 44px var(--display)", color: "var(--teal)" }}>LucaBot</div>
          <div style={{ fontWeight: 600 }}>Tu Coach Financiero Personal</div>
          <div style={{ color: "var(--purple)", fontStyle: "italic" }}>Gestiona. Ahorra. Avanza.</div>
          <p className="sub" style={{ marginTop: 24 }}>Son 2 minutos: tus cuentas, tus saldos y tus pagos fijos. Con eso te digo cuánto tienes libre para gastar desde hoy.</p>
          <button className="btn block" onClick={siguiente}>Empezar</button>
          <p className="hint">Tu número {st.user.phone ? `+${st.user.phone}` : ""} ya está vinculado a WhatsApp.</p>
        </div>
      )}

      {paso === 1 && (
        <>
          <h2>Cuéntanos de ti</h2>
          <p className="sub">Para saludarte por tu nombre.</p>
          <label className="lbl">Nombre</label>
          <input className="field" value={nombre} onChange={(e) => setNombre(e.target.value)} placeholder="¿Cómo te llamas?" autoFocus />
          <p className="hint">Tu correo lo pedimos al final y es opcional.</p>
        </>
      )}

      {paso === 2 && (
        <>
          <h2>¿Dónde guardas tu dinero?</h2>
          <p className="sub">Marca todas las que uses. Cada cuenta es para gastar o para guardar.</p>
          {catalog.map((c) => (
            <button key={c.key} type="button" className={`opt ${isSel(c) ? "sel" : ""}`} aria-pressed={isSel(c)} onClick={() => toggle(c)}>
              <b>{EMOJI[c.type]}</b><span style={{ flex: 1 }}>{c.name}</span><span className={`chip ${c.kind === "guardar" ? "c-pur" : "c-teal"}`}>{c.kind}</span>
            </button>
          ))}
          {sel.filter((s) => !s.key).map((s) => (
            <button key={s.name} type="button" className="opt sel" onClick={() => setSel((xs) => xs.filter((x) => x !== s))}>
              <b>{s.emoji}</b><span style={{ flex: 1 }}>{s.name}</span><span className={`chip ${s.kind === "guardar" ? "c-pur" : "c-teal"}`}>{s.kind}</span>
            </button>
          ))}
          {!otra ? (
            <button type="button" className="opt" style={{ borderStyle: "dashed" }} onClick={() => setOtra(true)}>
              <b style={{ color: "var(--purple)" }}>＋</b><span style={{ flex: 1 }}><b style={{ fontSize: 14 }}>Agregar otra</b><br /><span className="muted" style={{ fontSize: 12 }}>Banco, billetera, tarjeta o efectivo</span></span>
            </button>
          ) : (
            <div className="card" style={{ marginTop: 8 }}>
              <input className="field" value={otraNombre} onChange={(e) => setOtraNombre(e.target.value)} placeholder="Nombre (ej. Crédito BBVA Black)" autoFocus />
              <select className="field" style={{ marginTop: 8 }} value={otraTipo} onChange={(e) => setOtraTipo(e.target.value as CatalogItem["type"])}>
                <option value="billetera">Billetera (Yape, Plin, Tunki)</option>
                <option value="debito">Débito</option>
                <option value="efectivo">Efectivo</option>
                <option value="ahorro">Ahorro (para guardar)</option>
                <option value="inversion">Inversión (para guardar)</option>
                <option value="credito">Tarjeta de crédito</option>
              </select>
              <div style={{ display: "flex", gap: 8, marginTop: 8 }}><button className="btn sm" onClick={addOtra}>Agregar</button><button className="btn sm ghost" onClick={() => setOtra(false)}>Cancelar</button></div>
            </div>
          )}
        </>
      )}

      {paso === 3 && (
        <>
          <h2>Saldos actuales</h2>
          <p className="sub">¿Cuánto tienes hoy en cada una? Opcional, pero con esto tu Libre para gastar es real desde el primer día.</p>
          {sel.map((s, i) => (
            <div className="fieldrow" key={s.name}>
              <span>{s.emoji} {s.name} <span className={`chip ${s.kind === "guardar" ? "c-pur" : "c-teal"}`} style={{ marginLeft: 4 }}>{s.type === "credito" ? "debes" : s.kind}</span></span>
              <input className="field" inputMode="decimal" placeholder="S/. 0" value={s.balance} onChange={(e) => setSel((xs) => xs.map((x, j) => j === i ? { ...x, balance: e.target.value } : x))} />
            </div>
          ))}
          <p className="hint">Disponible para gastar: <b>{soles(totalSaldo)}</b>. Puedes cambiarlo después en Más › Cuentas.</p>
        </>
      )}

      {paso === 4 && (
        <>
          <h2>Tu ingreso mensual aproximado</h2>
          <p className="sub">Para calcular tu Libre para gastar y tus alertas. Es confidencial.</p>
          <label className="lbl">Al mes (S/.)</label>
          <input className="field" inputMode="decimal" value={ingreso} onChange={(e) => setIngreso(e.target.value)} placeholder="Ej. 3500" />
          <label className="sw" style={{ marginTop: 14 }} onClick={() => setVariable((v) => !v)}><i className={variable ? "on" : ""} /><span>No tengo ingreso fijo (varía mes a mes)</span></label>
          <p className="hint">{variable ? "Con ingreso variable las alertas saltan antes: al 60 % y al 80 % de cada tope." : "Con ingreso fijo las alertas saltan al 70 % y al 90 % de cada tope."}</p>
          <label className="lbl" style={{ display: "block", marginTop: 14 }}>Día en que te pagan (opcional)</label>
          <input className="field" inputMode="numeric" value={diaPago} onChange={(e) => setDiaPago(e.target.value.replace(/\D/g, "").slice(0, 2))} placeholder="Ej. 30" style={{ maxWidth: 120 }} />
        </>
      )}

      {paso === 5 && (
        <>
          <h2>Pagos fijos del mes</h2>
          <p className="sub">Alquiler, cuotas, suscripciones. Se descuentan de tu Libre para gastar antes de que los pagues.</p>
          <div className="mini" style={{ fontSize: 11, color: "var(--muted)" }}><span>Qué</span><span>Monto</span><span>Día</span><span /></div>
          {fijos.map((f, i) => (
            <div className="mini" key={i}>
              <input className="field" placeholder="Alquiler" value={f.name} onChange={(e) => setFijos((xs) => xs.map((x, j) => j === i ? { ...x, name: e.target.value } : x))} />
              <input className="field" inputMode="decimal" placeholder="1400" value={f.amount} onChange={(e) => setFijos((xs) => xs.map((x, j) => j === i ? { ...x, amount: e.target.value } : x))} />
              <input className="field" inputMode="numeric" placeholder="21" value={f.day} onChange={(e) => setFijos((xs) => xs.map((x, j) => j === i ? { ...x, day: e.target.value.replace(/\D/g, "").slice(0, 2) } : x))} />
              <button type="button" className="btn sm ghost" aria-label="Quitar" onClick={() => setFijos((xs) => xs.length > 1 ? xs.filter((_, j) => j !== i) : [{ name: "", amount: "", day: "" }])}>✕</button>
            </div>
          ))}
          <button type="button" className="btn sm ghost" style={{ marginTop: 8 }} onClick={() => setFijos((xs) => [...xs, { name: "", amount: "", day: "" }])}>+ Otro pago fijo</button>
          <p className="hint">Si no tienes, pasa al siguiente. Luego puedes agregarlos desde la web o escribiéndole a LucaBot "alquiler 1400 el 21".</p>
        </>
      )}

      {paso === 6 && (
        <>
          <h2>Correo de respaldo</h2>
          <p className="sub"><b>Opcional.</b> Sirve para recuperar tu cuenta si cambias de número de celular. Puedes ponerlo después en Configuración.</p>
          <input className="field" type="email" inputMode="email" value={correo} onChange={(e) => setCorreo(e.target.value)} placeholder="tu@correo.com" />
          <p className="hint">Por ahora queda guardado sin confirmar; pronto te mandaremos un código para confirmarlo. No lo usamos para publicidad.</p>
        </>
      )}

      {paso === 7 && (
        <div style={{ textAlign: "center", paddingTop: 30 }}>
          <div style={{ fontSize: 52 }}>🎉</div>
          <h2>¡Todo listo, {nombre.trim().split(" ")[0]}!</h2>
          {resumen && (
            <div className="card" style={{ textAlign: "left", marginTop: 12 }}>
              <div className="row"><span>💵 Disponible</span><b>{soles(resumen.disponible_cents)}</b></div>
              {resumen.ahorrado_cents > 0 && <div className="row"><span>💎 Ahorrado</span><b>{soles(resumen.ahorrado_cents)}</b></div>}
              {resumen.commitments_pending_cents > 0 && <div className="row"><span>📌 Compromisos pendientes</span><b>−{soles(resumen.commitments_pending_cents)}</b></div>}
              <div className="row" style={{ border: 0, paddingTop: 10 }}><b style={{ color: "var(--teal-d)" }}>✅ Libre para gastar</b><span className="kpi" style={{ color: "var(--teal-d)", fontSize: 22 }}>{soles(resumen.libre_cents)}</span></div>
              <div className="row" style={{ border: 0, padding: 0, color: "var(--muted)", fontSize: 12 }}><span>{resumen.days_left} días hasta fin de mes</span><b>≈ {soles(resumen.libre_per_day_cents)} por día</b></div>
            </div>
          )}
          <p className="sub" style={{ marginTop: 12 }}>Te mandé este resumen por WhatsApp. Desde ahora escríbele tus gastos a LucaBot: <b>"café 12 con yape"</b>.</p>
          <a className="btn block" href={`https://wa.me/${process.env.NEXT_PUBLIC_WA_NUMBER ?? "15556595265"}?text=hola`}>💬 Seguir en WhatsApp</a>
          <button className="btn block ghost" style={{ marginTop: 8 }} onClick={() => router.replace("/")}>💻 Ver mi Home</button>
        </div>
      )}

      {paso > 0 && paso < 7 && (
        <div className="nav">
          <button className="btn ghost" onClick={atras}>Atrás</button>
          {paso < 6
            ? <button className="btn" onClick={siguiente} disabled={!puede()}>{(paso === 3 || paso === 5) && !(paso === 3 ? sel.some((s) => s.balance) : fijosValidos.length) ? "Saltar" : "Continuar"}</button>
            : <button className="btn" onClick={terminar} disabled={busy || !puede()}>{busy ? "Guardando…" : correo.trim() ? "Terminar" : "Omitir y terminar"}</button>}
        </div>
      )}
      <Toast msg={toast} />
    </div>
  );
}
