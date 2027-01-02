"use client";

import { Icono } from "@/components/Icono";
import { moneda, sym } from "@/lib/moneda";
import { useEffect, useMemo, useRef, useState } from "react";
import { api, hoy } from "@/lib/api";
import { apiHome, reducirImagen } from "@/lib/api.home";
import { isoLocal } from "@/lib/demo";
import { colorPct, fechaLarga, soles } from "@/lib/format";
import type { Account, Budgets, Category, Tx, TxType } from "@/lib/types";
import { Sk, chipClass, colorVar } from "./ui";
import { BankBadge } from "./BankBadge";

/** Tasas de referencia (K1.2): el usuario puede poner la que le cobró su banco; se guarda por movimiento en fx_rate. */
/** Referencia: el dólar de tu configuración; el euro, a 1.067 dólares (28/12/2026) */
const fxRef = (c: "USD" | "EUR") => Math.round(moneda().fx_usd * (c === "EUR" ? 1.067 : 1) * 100) / 100;
type Cur = "PEN" | "USD" | "EUR";
const CUOTAS = [0, 2, 3, 4, 5, 6, 9, 12, 18, 24, 36];

type SR = { new (): { lang: string; interimResults: boolean; continuous: boolean; onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null; onend: (() => void) | null; onerror: (() => void) | null; start: () => void; stop: () => void } };
function speechApi(): SR | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: SR; webkitSpeechRecognition?: SR };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

const SUGERENCIAS: [RegExp, string][] = [
  [/caf|starbucks|juan valdez/i, "c_comida"], [/almuerzo|menu|menú|pollo|sushi|pizza|burger|cena|desayuno/i, "c_comida"],
  [/taxi|uber|cabify|indriver|bus|metro|gasolina|grifo|peaje|estacion/i, "c_trans"], [/rappi|pedidosya|didi food|delivery/i, "c_deliv"],
  [/cine|netflix|spotify|concierto|bowling|juego/i, "c_entre"], [/plaza vea|wong|metro|tottus|mercado|bodega/i, "c_super"],
  [/zara|h&m|adidas|nike|ropa|zapat/i, "c_ropa"], [/farmacia|inkafarma|doctor|dentista|clinica|clínica/i, "c_salud"],
  [/curso|udemy|libro|universidad|esan|matr/i, "c_edu"], [/luz|agua|internet|movistar|claro|gas/i, "c_sumi"],
  [/peluquer|barber|gym|gimnasio|crema|shampoo/i, "c_cuid"], [/regalo|cumple/i, "c_regalos"],
];

function sugerir(desc: string, cats: Category[]): Category | undefined {
  for (const [re, id] of SUGERENCIAS) if (re.test(desc)) return cats.find((c) => c.id === id);
  return undefined;
}

export function NuevoGastoForm({ onSaved, compact = false, initialType = "gasto" }: {
  onSaved?: (tx: Tx) => void; compact?: boolean; initialType?: TxType;
}) {
  const [tab, setTab] = useState<TxType>(initialType);
  const [monto, setMonto] = useState("");
  const [cur, setCur] = useState<Cur>("PEN");
  const [fx, setFx] = useState<string>(String(fxRef("USD")));
  const [fxEdit, setFxEdit] = useState(false);
  const [cuotas, setCuotas] = useState(0);
  const [cuotasOtro, setCuotasOtro] = useState(false);
  const [foto, setFoto] = useState<{ busy: boolean; msg: string | null }>({ busy: false, msg: null });
  const [dictando, setDictando] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  // el soporte de voz se detecta tras montar: en el servidor no existe window y el HTML inicial debe coincidir (si no, error de hidratación #418)
  const [hayVoz, setHayVoz] = useState(false);
  useEffect(() => { setHayVoz(!!speechApi()); }, []);
  const [fecha, setFecha] = useState(isoLocal(hoy()).slice(0, 10));
  const [desc, setDesc] = useState("");
  const [quien, setQuien] = useState("");
  const [catId, setCatId] = useState<string | null>(null);
  const [catTouched, setCatTouched] = useState(false);
  const [accId, setAccId] = useState<string | null>(null);
  const [toId, setToId] = useState<string | null>(null);
  const [paso, setPaso] = useState<null | "entra" | "sale">(null); // plata de paso: una sola cuenta, no es gasto ni ingreso
  const [nota, setNota] = useState("");
  const [otro, setOtro] = useState(false);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [masCats, setMasCats] = useState(false);

  const [accounts, setAccounts] = useState<Account[] | null>(null);
  const [cats, setCats] = useState<Category[] | null>(null);
  const [budgets, setBudgets] = useState<Budgets | null>(null);

  useEffect(() => {
    void api.accounts().then((r) => { setAccounts(r.items); setAccId((a) => a ?? r.items.find((x) => x.type === "billetera")?.id ?? r.items[0]?.id ?? null); });
    void api.categories().then((r) => setCats(r.items));
    void api.budgets(isoLocal(hoy()).slice(0, 7)).then(setBudgets).catch(() => setBudgets(null));
  }, []);

  const kind = tab === "ingreso" ? "ingreso" : "gasto";
  const catsKind = useMemo(() => (cats ?? []).filter((c) => c.kind === kind), [cats, kind]);
  const sugerida = useMemo(() => (tab === "gasto" ? sugerir(desc, catsKind) : undefined), [desc, catsKind, tab]);
  const catEfectiva = catTouched ? catId : (sugerida?.id ?? catId);
  const catObj = catsKind.find((c) => c.id === catEfectiva);
  const cents = Math.round((parseFloat(monto.replace(",", ".")) || 0) * 100);
  const fxNum = cur === "PEN" ? 1 : parseFloat(fx.replace(",", ".")) || fxRef(cur);
  const centsHome = cur === "PEN" ? cents : Math.round(cents * fxNum);

  const impacto = useMemo(() => {
    if (tab !== "gasto" || !budgets || !catObj) return null;
    const b = budgets.items.find((i) => i.category.id === catObj.id);
    if (!b || b.limit_cents <= 0) return null;
    const used = b.used_cents + centsHome;
    const pct = Math.round((used / b.limit_cents) * 100);
    // F4: a este ritmo (gasto por día hasta hoy, con este gasto incluido) a fin de mes
    const d = hoy();
    const dias = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
    const ritmo = Math.round(((used / Math.max(1, d.getDate())) * dias / b.limit_cents) * 100);
    return { b, used, pct, color: colorPct(pct), left: b.limit_cents - used, ritmo, dias };
  }, [budgets, catObj, centsHome, tab]);

  async function subirFoto(file: File) {
    setFoto({ busy: true, msg: null }); setErr(null);
    try {
      const img = await reducirImagen(file);
      const r = await apiHome.foto({ ...img, caption: desc || null, account_id: accId });
      setFoto({ busy: false, msg: r.mensaje });
      if (!otro) onSaved?.(r.tx);
    } catch (e) { setFoto({ busy: false, msg: null }); setErr(e instanceof Error ? e.message : "No se pudo subir la foto"); }
    finally { if (fileRef.current) fileRef.current.value = ""; }
  }

  function dictar() {
    const Api = speechApi();
    if (!Api) return;
    const rec = new Api();
    rec.lang = "es-PE"; rec.interimResults = false; rec.continuous = false;
    rec.onresult = (e) => {
      const t = Array.from(e.results).map((r) => r[0]?.transcript ?? "").join(" ").trim();
      // "café doce con yape" no trae número; "café 12" sí: el último número es el monto
      const m = t.match(/(\d+(?:[.,]\d{1,2})?)\s*(?:soles|sol|s\/\.?|pesos?|bolivianos?|euros?|guaran[ií](?:es)?)?\s*$/i) ?? t.match(/(\d+(?:[.,]\d{1,2})?)/);
      if (m) { setMonto((m[1] ?? "").replace(",", ".")); setDesc(t.replace(m[0], "").replace(/\s+(con|en|por)\s*$/i, "").trim()); }
      else setDesc(t);
    };
    rec.onend = () => setDictando(false);
    rec.onerror = () => setDictando(false);
    setDictando(true);
    rec.start();
  }

  const chipsCat = useMemo(() => {
    const top = catsKind.slice(0, masCats ? catsKind.length : 3);
    if (catObj && !top.includes(catObj)) return [catObj, ...top.slice(0, masCats ? undefined : 2)];
    return top;
  }, [catsKind, catObj, masCats]);

  // las cuotas son de la tarjeta de crédito: con otro medio de pago no se ofrecen
  const esCredito = accounts?.find((a) => a.id === accId)?.type === "credito";
  const cuotasOk = tab === "gasto" && esCredito && cuotas > 1;
  async function guardar() {
    setErr(null);
    if (!cents) { setErr("Pon el monto primero."); return; }
    if (tab === "transferencia" && !paso && (!accId || !toId || accId === toId)) { setErr("Elige la cuenta de origen y una de destino distinta."); return; }
    if (tab === "gasto" && esCredito && cuotasOtro && (cuotas < 2 || cuotas > 48)) { setErr("Las cuotas van de 2 a 48."); return; }
    if ((tab !== "transferencia" || paso) && !accId) { setErr("Elige el medio de pago."); return; }
    setSaving(true);
    try {
      const tx = await api.createTx({
        type: tab,
        amount_cents: cents,
        currency: cur,
        ...(tab === "transferencia" && paso
          ? { passthrough: true, account_id: paso === "sale" ? accId : null, to_account_id: paso === "entra" ? accId : null }
          : { account_id: accId, to_account_id: tab === "transferencia" ? toId : null }),
        category_id: tab === "transferencia" ? null : catEfectiva,
        merchant: desc.trim() || null,
        payee: tab === "transferencia" && !paso ? null : quien.trim() || null,
        note: nota || null,
        occurred_at: `${fecha}T${isoLocal(new Date()).slice(11, 19)}`,
        ...(cur !== "PEN" ? { fx_rate: fxNum } : {}),
        ...(cuotasOk ? { installments_total: cuotas } : {}),
      } as Parameters<typeof api.createTx>[0]);
      setOk(`Listo: ${desc || quien || (tab === "ingreso" ? "ingreso" : tab === "transferencia" ? (paso ? "plata de paso" : "transferencia") : "gasto")} ${soles(centsHome)} guardado.`);
      setMonto(""); setDesc(""); setQuien(""); setNota(""); setCatTouched(false); setCatId(null); setCuotas(0); setCuotasOtro(false);
      if (!otro) onSaved?.(tx);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "No se pudo guardar");
    } finally {
      setSaving(false);
    }
  }

  const title = tab === "gasto" ? "gasto" : tab === "ingreso" ? "ingreso" : paso ? "plata de paso" : "transferencia";

  return (
    <div>
      <div className="seg" role="tablist" aria-label="Tipo" style={{ marginBottom: 10, width: "100%" }}>
        {(["gasto", "ingreso", "transferencia"] as TxType[]).map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} onClick={() => { setTab(t); setCatTouched(false); setCatId(null); }} style={{ flex: 1 }}>
            {t === "gasto" ? "Gasto" : t === "ingreso" ? "Ingreso" : "Transferencia"}
          </button>
        ))}
      </div>

      <div style={{ textAlign: "center", padding: compact ? "6px 0 4px" : "12px 0 6px" }}>
        <label className="lbl" htmlFor="monto">Monto</label>
        <div style={{ display: "flex", alignItems: "baseline", justifyContent: "center", gap: 8 }}>
          <span className="kpi" style={{ fontSize: 22, color: "var(--muted)" }}>{cur === "PEN" ? sym() : cur === "USD" ? "US$" : "€"}</span>
          <input
            id="monto" inputMode="decimal" autoComplete="off" placeholder="0" value={monto}
            onChange={(e) => setMonto(e.target.value.replace(/[^\d.,]/g, ""))}
            className="kpi"
            style={{ fontSize: 44, width: Math.max(2, monto.length + 1) + "ch", maxWidth: 220, border: 0, borderBottom: "3px solid var(--teal)", background: "transparent", textAlign: "center", padding: 0, outline: "none", letterSpacing: -1 }}
          />
        </div>
        <div className="chips" style={{ justifyContent: "center", marginTop: 8 }}>
          {(["PEN", "USD", "EUR"] as const).filter((c) => c === "PEN" || c !== moneda().code).map((c) => <button key={c} aria-pressed={cur === c} onClick={() => { setCur(c); if (c !== "PEN") setFx(String(fxRef(c))); setFxEdit(false); }}>{c === "PEN" ? `${sym()} ${moneda().code}` : c === "USD" ? "US$ USD" : "€ EUR"}</button>)}
          <label className="chip c-line" style={{ cursor: "pointer", minHeight: 32 }}>
            📅 {fecha === isoLocal(hoy()).slice(0, 10) ? "Hoy" : fechaLarga(fecha)} ▾
            <input type="date" value={fecha} max={isoLocal(hoy()).slice(0, 10)} onChange={(e) => setFecha(e.target.value)} aria-label="Fecha" style={{ width: 0, height: 0, opacity: 0, position: "absolute" }} />
          </label>
        </div>
      </div>

      {cur !== "PEN" && (
        <div className="card" style={{ marginTop: 8, borderLeft: "4px solid var(--teal)" }}>
          <div className="row" style={{ border: 0, padding: "0 0 4px" }}>
            <span>Tipo de cambio</span>
            {fxEdit ? (
              <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>{sym()} <input className="field" inputMode="decimal" aria-label="Tipo de cambio" value={fx} onChange={(e) => setFx(e.target.value.replace(/[^\d.,]/g, ""))} style={{ width: 80, minHeight: 32, padding: "4px 8px" }} /> <button className="btn sm ghost" onClick={() => setFxEdit(false)}>Listo</button></span>
            ) : <b>{sym()} {fxNum.toFixed(2)} por {cur === "USD" ? "dólar" : "euro"} <button className="link" style={{ background: "none", border: 0, padding: 0, fontSize: 12 }} onClick={() => setFxEdit(true)}><Icono n="editar" size={16} style={{ marginRight: 6 }} />editar</button></b>}
          </div>
          <small className="muted">Tasa de referencia. Si tu banco te cobró otra, tócala y pon la tuya: se guarda con este movimiento.</small>
          {cents > 0 && <div className="row" style={{ border: 0, padding: "4px 0 0" }}><span>Se guarda como</span><b>{cur === "USD" ? "US$" : "€"} {(cents / 100).toFixed(2)} · {soles(centsHome)}</b></div>}
        </div>
      )}

      {tab === "transferencia" && (
        <div className="card" style={{ marginTop: 8 }}>
          <div className="chips" role="radiogroup" aria-label="Tipo de transferencia">
            {([[null, "🔄 Entre mis cuentas"], ["entra", "🤲 Plata de paso que entró"], ["sale", "🤲 Plata de paso que salió"]] as const).map(([k, l]) => <button key={l} type="button" role="radio" aria-checked={paso === k} aria-pressed={paso === k} onClick={() => setPaso(k)}>{l}</button>)}
          </div>
          {paso && <p className="hint">Es plata de otra persona que pasa por tu cuenta. Mueve tu saldo, pero no cuenta como gasto ni como ingreso.</p>}
        </div>
      )}

      <div className="card" style={{ marginTop: 8 }}>
        <label className="lbl" htmlFor="desc">Descripción</label>
        <input id="desc" className="field" placeholder={tab === "ingreso" ? "Sueldo, venta, reintegro…" : tab === "transferencia" ? (paso ? "Pago de su universidad…" : "Pasé a ahorro, pago de tarjeta…") : "Café, taxi, almuerzo…"} value={desc} onChange={(e) => setDesc(e.target.value)} />
        {(tab !== "transferencia" || paso) && <>
          <label className="lbl" htmlFor="quien" style={{ marginTop: 10, display: "block" }}>{tab === "ingreso" || paso === "entra" ? "Recibido de" : "Pagado a"} <small className="muted" style={{ textTransform: "none", letterSpacing: 0 }}>(opcional)</small></label>
          <input id="quien" className="field" placeholder={tab === "ingreso" ? "Persona o empresa" : "Tienda o persona"} value={quien} onChange={(e) => setQuien(e.target.value)} />
        </>}

        {tab !== "transferencia" && (
          <div style={{ marginTop: 12 }}>
            <div className="row" style={{ border: 0, padding: "0 0 6px" }}>
              <span>Categoría {sugerida && !catTouched && <small className="muted">sugerida</small>}</span>
              <b>{catObj ? `${catObj.emoji} ${catObj.name}` : <span className="muted" style={{ fontWeight: 400 }}>elige una</span>}</b>
            </div>
            {cats ? (
              <div className="chips">
                {chipsCat.map((c) => <button key={c.id} aria-pressed={catEfectiva === c.id} onClick={() => { setCatId(c.id); setCatTouched(true); }}>{c.emoji} {c.name}</button>)}
                {!masCats && catsKind.length > 3 && <button onClick={() => setMasCats(true)}>más…</button>}
              </div>
            ) : <Sk h={32} />}
          </div>
        )}

        <div style={{ marginTop: 12 }}>
          <div className="lbl" style={{ marginBottom: 6 }}>{paso && tab === "transferencia" ? (paso === "entra" ? "Entró a" : "Salió de") : tab === "transferencia" ? "Desde" : tab === "ingreso" ? "Entra a" : "Medio de pago"}</div>
          {accounts ? (
            <div className="chips">
              {accounts.filter((a) => (tab !== "ingreso" && !(tab === "transferencia" && paso)) || a.type !== "credito").map((a) => (
                <button key={a.id} aria-pressed={accId === a.id} onClick={() => setAccId(a.id)} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}><BankBadge account={a} size={24} /> {a.name}</button>
              ))}
            </div>
          ) : <Sk h={32} />}
        </div>

        {tab === "transferencia" && !paso && (
          <div style={{ marginTop: 12 }}>
            <div className="lbl" style={{ marginBottom: 6 }}>Hacia</div>
            {accounts ? (
              <div className="chips pur">
                {accounts.filter((a) => a.id !== accId).map((a) => (
                  <button key={a.id} aria-pressed={toId === a.id} onClick={() => setToId(a.id)} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}><BankBadge account={a} size={24} /> {a.name}{a.purpose === "guardar" ? " · ahorro" : ""}</button>
                ))}
              </div>
            ) : <Sk h={32} />}
            <p className="hint">Entre cuentas tuyas no cambia tu Total: solo cambia de bolsillo. Si va a una cuenta de ahorro, cuenta como Ahorrado.</p>
          </div>
        )}

        {tab === "gasto" && esCredito && (
          <div style={{ marginTop: 12 }}>
            <div className="lbl" style={{ marginBottom: 6 }}>¿En cuántas cuotas?</div>
            <div className="chips">
              {CUOTAS.map((n) => <button key={n} aria-pressed={!cuotasOtro && cuotas === n} aria-label={n === 0 ? "Sin cuotas" : `${n} cuotas`} onClick={() => { setCuotas(n); setCuotasOtro(false); }}>{n === 0 ? "Sin cuotas" : n}</button>)}
              <button aria-pressed={cuotasOtro} onClick={() => { setCuotasOtro(true); setCuotas(0); }}>Otro</button>
            </div>
            {cuotasOtro && <input className="field" inputMode="numeric" autoFocus aria-label="Número de cuotas" placeholder="¿Cuántas? De 2 a 48" value={cuotas || ""} onChange={(e) => setCuotas(Number(e.target.value.replace(/\D/g, "").slice(0, 2)) || 0)} style={{ marginTop: 8 }} />}
            {cuotasOk && <p className="hint">{centsHome > 0 ? <>{soles(centsHome)} en {cuotas} cuotas son <b>{soles(Math.round(centsHome / cuotas))} al mes</b>, sin contar intereses. </> : null}Pon arriba el <b>precio total</b>: yo reparto las cuotas en los meses de tu tarjeta.</p>}
          </div>
        )}

        <div style={{ marginTop: 12 }}>
          <label className="lbl" htmlFor="nota">Nota <span style={{ textTransform: "none", letterSpacing: 0 }}>(opcional)</span></label>
          <input id="nota" className="field" placeholder="Con quién, para qué…" value={nota} onChange={(e) => setNota(e.target.value)} />
        </div>
      </div>

      {impacto && (
        <div className="card" style={{ marginTop: 8, borderLeft: `4px solid ${colorVar(impacto.color)}` }}>
          <div className="row" style={{ border: 0, padding: 0 }}>
            <span className="lbl">Impacto en tu presupuesto</span>
            <span className={`chip ${chipClass(impacto.color)}`}>{impacto.pct >= 100 ? "Excedido" : impacto.pct >= 90 ? "Al límite" : impacto.pct >= 70 ? "Cerca del tope" : "Dentro"}</span>
          </div>
          <div className="row" style={{ border: 0, padding: "6px 0 4px" }}>
            <span>{impacto.b.category.emoji} {impacto.b.category.name}: {impacto.left >= 0 ? <>te quedarán <b>{soles(impacto.left)}</b> de {soles(impacto.b.limit_cents)}</> : <>te pasarías por <b>{soles(-impacto.left)}</b></>}</span>
            <b>{impacto.pct} %</b>
          </div>
          <div className="bar"><i style={{ width: `${Math.min(100, impacto.pct)}%`, background: colorVar(impacto.color) }} /></div>
          <p className="hint">Con este gasto incluido. Lo que ya llevabas: {soles(impacto.b.used_cents)}.{impacto.ritmo > impacto.pct ? <> A este ritmo {impacto.b.category.name} llega a <b style={{ color: impacto.ritmo >= 100 ? "var(--bad)" : impacto.ritmo >= 90 ? "var(--warn-t)" : "inherit" }}>{impacto.ritmo} %</b> a fin de mes{impacto.ritmo >= 100 ? ", ojo." : "."}</> : null}</p>
        </div>
      )}

      {tab === "gasto" && (
        <div style={{ display: "grid", gridTemplateColumns: hayVoz ? "1fr 1fr" : "1fr", gap: 8, marginTop: 10 }}>
          <button className="btn ghost" onClick={() => fileRef.current?.click()} disabled={foto.busy}>{foto.busy ? "Leyendo la foto…" : <><Icono n="foto" size={16} style={{ marginRight: 6 }} />Foto del recibo</>}</button>
          <input ref={fileRef} type="file" accept="image/*" capture="environment" style={{ display: "none" }} aria-label="Foto del recibo" onChange={(e) => { const f = e.target.files?.[0]; if (f) void subirFoto(f); }} />
          {hayVoz && <button className="btn ghost" onClick={dictar} disabled={dictando} aria-pressed={dictando}>{dictando ? <><Icono n="voz" size={16} style={{ marginRight: 6 }} />Escuchando…</> : <><Icono n="voz" size={16} style={{ marginRight: 6 }} />Dictar</>}</button>}
        </div>
      )}
      {foto.msg && <p role="status" style={{ color: "var(--teal-d)", fontSize: 13, margin: "8px 0 0" }}>{foto.msg}</p>}
      {err && <p role="alert" style={{ color: "var(--bad)", fontSize: 13, margin: "10px 0 0" }}>{err}</p>}
      {ok && <p role="status" style={{ color: "var(--ok)", fontSize: 13, margin: "10px 0 0" }}>{ok}</p>}

      <button className="btn block" style={{ marginTop: 12 }} onClick={guardar} disabled={saving}>{saving ? "Guardando…" : `Guardar ${title}`}</button>
      <label style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "10px 2px 0", fontSize: 13, color: "var(--muted)", cursor: "pointer" }}>
        Guardar y agregar otro
        <input type="checkbox" checked={otro} onChange={(e) => setOtro(e.target.checked)} style={{ width: 20, height: 20, accentColor: "var(--teal)" }} />
      </label>
      {!compact && (
        <p className="hint" style={{ marginTop: 10 }}>La foto del recibo se lee con el mismo lector de WhatsApp: si no se entiende, queda Por confirmar para completarla. También puedes escribirle a LucaBot "café 12 con yape".</p>
      )}
    </div>
  );
}
