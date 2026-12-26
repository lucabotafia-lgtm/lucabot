"use client";

import { useEffect, useMemo, useState } from "react";
import { api, hoy } from "@/lib/api";
import { isoLocal } from "@/lib/demo";
import { colorPct, fechaLarga, soles } from "@/lib/format";
import type { Account, Budgets, Category, Tx, TxType } from "@/lib/types";
import { Sk, chipClass, colorVar } from "./ui";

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
  const [cur, setCur] = useState<"PEN" | "USD">("PEN");
  const [fecha, setFecha] = useState(isoLocal(hoy()).slice(0, 10));
  const [desc, setDesc] = useState("");
  const [catId, setCatId] = useState<string | null>(null);
  const [catTouched, setCatTouched] = useState(false);
  const [accId, setAccId] = useState<string | null>(null);
  const [toId, setToId] = useState<string | null>(null);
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
  const centsHome = cur === "USD" ? Math.round(cents * 3.78) : cents;

  const impacto = useMemo(() => {
    if (tab !== "gasto" || !budgets || !catObj) return null;
    const b = budgets.items.find((i) => i.category.id === catObj.id);
    if (!b) return null;
    const used = b.used_cents + centsHome;
    const pct = Math.round((used / b.limit_cents) * 100);
    return { b, used, pct, color: colorPct(pct), left: b.limit_cents - used };
  }, [budgets, catObj, centsHome, tab]);

  const chipsCat = useMemo(() => {
    const top = catsKind.slice(0, masCats ? catsKind.length : 3);
    if (catObj && !top.includes(catObj)) return [catObj, ...top.slice(0, masCats ? undefined : 2)];
    return top;
  }, [catsKind, catObj, masCats]);

  async function guardar() {
    setErr(null);
    if (!cents) { setErr("Pon el monto primero."); return; }
    if (tab === "transferencia" && (!accId || !toId || accId === toId)) { setErr("Elige la cuenta de origen y una de destino distinta."); return; }
    if (tab !== "transferencia" && !accId) { setErr("Elige el medio de pago."); return; }
    setSaving(true);
    try {
      const tx = await api.createTx({
        type: tab,
        amount_cents: cents,
        currency: cur,
        account_id: accId,
        to_account_id: tab === "transferencia" ? toId : null,
        category_id: tab === "transferencia" ? null : catEfectiva,
        merchant: desc || null,
        note: nota || null,
        occurred_at: `${fecha}T${isoLocal(new Date()).slice(11, 19)}`,
      });
      setOk(`Listo: ${desc || (tab === "ingreso" ? "ingreso" : tab === "transferencia" ? "transferencia" : "gasto")} ${soles(centsHome)} guardado.`);
      setMonto(""); setDesc(""); setNota(""); setCatTouched(false); setCatId(null);
      if (!otro) onSaved?.(tx);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "No se pudo guardar");
    } finally {
      setSaving(false);
    }
  }

  const title = tab === "gasto" ? "gasto" : tab === "ingreso" ? "ingreso" : "transferencia";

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
          <span className="kpi" style={{ fontSize: 22, color: "var(--muted)" }}>{cur === "PEN" ? "S/." : "US$"}</span>
          <input
            id="monto" inputMode="decimal" autoComplete="off" placeholder="0" value={monto}
            onChange={(e) => setMonto(e.target.value.replace(/[^\d.,]/g, ""))}
            className="kpi"
            style={{ fontSize: 44, width: Math.max(2, monto.length + 1) + "ch", maxWidth: 220, border: 0, borderBottom: "3px solid var(--teal)", background: "transparent", textAlign: "center", padding: 0, outline: "none", letterSpacing: -1 }}
          />
        </div>
        <div className="chips" style={{ justifyContent: "center", marginTop: 8 }}>
          {(["PEN", "USD"] as const).map((c) => <button key={c} aria-pressed={cur === c} onClick={() => setCur(c)}>{c === "PEN" ? "S/. PEN" : "US$ USD"}</button>)}
          <label className="chip c-line" style={{ cursor: "pointer", minHeight: 32 }}>
            📅 {fecha === isoLocal(hoy()).slice(0, 10) ? "Hoy" : fechaLarga(fecha)} ▾
            <input type="date" value={fecha} max={isoLocal(hoy()).slice(0, 10)} onChange={(e) => setFecha(e.target.value)} aria-label="Fecha" style={{ width: 0, height: 0, opacity: 0, position: "absolute" }} />
          </label>
        </div>
        {cur === "USD" && cents > 0 && <p className="hint">≈ {soles(centsHome)} al tipo de cambio 3.78</p>}
      </div>

      <div className="card" style={{ marginTop: 8 }}>
        <label className="lbl" htmlFor="desc">Descripción</label>
        <input id="desc" className="field" placeholder={tab === "ingreso" ? "Sueldo, venta, reintegro…" : tab === "transferencia" ? "Pasé a ahorro, pago de tarjeta…" : "Café, taxi, almuerzo…"} value={desc} onChange={(e) => setDesc(e.target.value)} />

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
          <div className="lbl" style={{ marginBottom: 6 }}>{tab === "transferencia" ? "Desde" : tab === "ingreso" ? "Entra a" : "Medio de pago"}</div>
          {accounts ? (
            <div className="chips">
              {accounts.filter((a) => tab !== "ingreso" || a.type !== "credito").map((a) => (
                <button key={a.id} aria-pressed={accId === a.id} onClick={() => setAccId(a.id)}>{a.emoji} {a.name}</button>
              ))}
            </div>
          ) : <Sk h={32} />}
        </div>

        {tab === "transferencia" && (
          <div style={{ marginTop: 12 }}>
            <div className="lbl" style={{ marginBottom: 6 }}>Hacia</div>
            {accounts ? (
              <div className="chips pur">
                {accounts.filter((a) => a.id !== accId).map((a) => (
                  <button key={a.id} aria-pressed={toId === a.id} onClick={() => setToId(a.id)}>{a.emoji} {a.name}{a.purpose === "guardar" ? " · ahorro" : ""}</button>
                ))}
              </div>
            ) : <Sk h={32} />}
            <p className="hint">Entre cuentas tuyas no cambia tu Total: solo cambia de bolsillo. Si va a una cuenta de ahorro, cuenta como Ahorrado.</p>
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
          <p className="hint">Con este gasto incluido. Lo que ya llevabas: {soles(impacto.b.used_cents)}.</p>
        </div>
      )}

      {err && <p role="alert" style={{ color: "var(--bad)", fontSize: 13, margin: "10px 0 0" }}>{err}</p>}
      {ok && <p role="status" style={{ color: "var(--ok)", fontSize: 13, margin: "10px 0 0" }}>{ok}</p>}

      <button className="btn block" style={{ marginTop: 12 }} onClick={guardar} disabled={saving}>{saving ? "Guardando…" : `Guardar ${title}`}</button>
      <label style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "10px 2px 0", fontSize: 13, color: "var(--muted)", cursor: "pointer" }}>
        Guardar y agregar otro
        <input type="checkbox" checked={otro} onChange={(e) => setOtro(e.target.checked)} style={{ width: 20, height: 20, accentColor: "var(--teal)" }} />
      </label>
      {!compact && (
        <p className="hint" style={{ marginTop: 10 }}>Más rápido por WhatsApp: escríbele a LucaBot "café 12 con yape" o mándale la foto del voucher y aparece aquí.</p>
      )}
    </div>
  );
}
