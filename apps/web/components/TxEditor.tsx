"use client";

import { Icono } from "@/components/Icono";
import { sym, symDe } from "@/lib/moneda";
import { useEffect, useMemo, useState } from "react";
import { api } from "@/lib/api";
import { soles } from "@/lib/format";
import { isoLocal } from "@/lib/demo";
import type { Account, Category, Tx } from "@/lib/types";
import { Sheet } from "./Sheet";
import { Sk } from "./ui";
import { BankBadge } from "./BankBadge";

export function TxEditor({ tx, onClose, onSaved, onDeleted }: {
  tx: Tx | null; onClose: () => void; onSaved: (t: Tx) => void; onDeleted: (id: string) => void;
}) {
  const [monto, setMonto] = useState("");
  const [fx, setFx] = useState("");
  const [catId, setCatId] = useState<string | null>(null);
  const [tipo, setTipo] = useState<Tx["type"]>("gasto");
  const [toId, setToId] = useState<string | null>(null);
  const [paso, setPaso] = useState<null | "entra" | "sale">(null);
  const [accId, setAccId] = useState<string | null>(null);
  const [fecha, setFecha] = useState("");
  const [horaS, setHoraS] = useState("");
  const [nota, setNota] = useState("");
  const [desc, setDesc] = useState("");
  const [quien, setQuien] = useState("");
  const [q, setQ] = useState("");
  const [confirmDel, setConfirmDel] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [accounts, setAccounts] = useState<Account[] | null>(null);
  const [cats, setCats] = useState<Category[] | null>(null);

  useEffect(() => {
    if (!tx) return;
    setMonto(String(tx.amount_cents / 100));
    setFx(tx.currency && tx.currency !== "PEN" && tx.amount_cents ? String(Math.round((tx.amount_home_cents / tx.amount_cents) * 10000) / 10000) : "");
    setCatId(tx.category?.id ?? null);
    setAccId(tx.account?.id ?? null);
    setTipo(tx.type); setToId(tx.to_account?.id ?? null);
    setPaso(tx.passthrough ? (tx.to_account ? "entra" : "sale") : null); if (tx.passthrough && tx.to_account) setAccId(tx.to_account.id);
    // el API devuelve occurred_at en UTC (Z): fecha y hora se editan en la hora local del navegador
    const local = isoLocal(new Date(tx.occurred_at));
    setFecha(local.slice(0, 10));
    setHoraS(local.slice(11, 16));
    setNota(tx.note ?? "");
    setDesc(tx.merchant ?? ""); setQuien(tx.payee ?? "");
    setQ(""); setConfirmDel(false); setErr(null);
    void api.accounts().then((r) => setAccounts(r.items));
  }, [tx]);
  useEffect(() => { if (!tx) return; setCats(null); void api.categories(tipo === "ingreso" ? "ingreso" : "gasto").then((r) => setCats(r.items)); }, [tx, tipo]);
  const cambiarTipo = (t: Tx["type"]) => { setTipo(t); setQ(""); setErr(null); setCatId(t === tx?.type ? tx.category?.id ?? null : null); };

  // Categorías: el API trae un árbol (padres con children). Sin búsqueda se muestran los padres y, debajo del elegido, sus hijas.
  // Con búsqueda se aplanan todas (padres e hijas) para encontrar "antojos" directo.
  const flat = useMemo(() => (cats ?? []).flatMap((c) => [c, ...((c.children ?? []).map((k) => ({ ...k, parent_name: c.name })))]), [cats]);
  const catsF = useMemo(() => {
    const qq = q.trim().toLowerCase();
    if (!qq) return (cats ?? []);
    return flat.filter((c) => c.name.toLowerCase().includes(qq) || (c as { parent_name?: string }).parent_name?.toLowerCase().includes(qq));
  }, [cats, flat, q]);
  const selectedRoot = useMemo(() => {
    if (!catId || !cats) return null;
    return cats.find((c) => c.id === catId || (c.children ?? []).some((k) => k.id === catId)) ?? null;
  }, [catId, cats]);
  if (!tx) return null;
  // aporte a una inversión: sale de la cuenta y no llega a otra; se edita el monto, no el destino
  const aFuera = tx.type === "transferencia" && !tx.to_account && !tx.passthrough && tipo === "transferencia" && !paso;
  const esPaso = tipo === "transferencia" && !!paso;

  async function guardar(extra: { status?: "confirmada" } = {}) {
    if (!tx) return;
    setBusy(true); setErr(null);
    try {
      const cents = Math.round((parseFloat(monto.replace(",", ".")) || 0) * 100);
      if (!cents) throw new Error("El monto no puede ser 0.");
      const enMoneda = tx.currency && tx.currency !== "PEN";
      const fxNum = enMoneda ? parseFloat(fx.replace(",", ".")) : NaN;
      if (enMoneda && !(fxNum > 0)) throw new Error("Pon el tipo de cambio (mayor a 0).");
      if (esPaso && !accId) throw new Error("Elige la cuenta.");
      if (tipo === "transferencia" && !aFuera && !esPaso && (!accId || !toId || accId === toId)) throw new Error("Elige de qué cuenta salió y a cuál llegó.");
      const t = await api.patchTx(tx.id, {
        ...(tipo !== tx.type ? { type: tipo } : {}), ...(esPaso ? { to_account_id: paso === "entra" ? accId : null } : aFuera ? {} : tipo === "transferencia" ? { to_account_id: toId } : tx.type === "transferencia" ? { to_account_id: null } : {}),
        amount_cents: cents, category_id: tipo === "transferencia" ? null : catId, account_id: esPaso && paso === "entra" ? null : accId, ...(esPaso || tx.passthrough ? { passthrough: esPaso } : {}), merchant: desc.trim() || null, payee: tipo === "transferencia" && !esPaso ? null : quien.trim() || null, note: nota || null,
        occurred_at: `${fecha}T${horaS || "12:00"}:00`, ...(enMoneda ? { currency: tx.currency, fx_rate: fxNum } : {}), ...extra,
      } as Parameters<typeof api.patchTx>[1]);
      onSaved(t);
    } catch (e) { setErr(e instanceof Error ? e.message : "No se pudo guardar"); }
    finally { setBusy(false); }
  }

  async function eliminar() {
    if (!tx) return;
    setBusy(true); setErr(null);
    try { await api.deleteTx(tx.id); onDeleted(tx.id); }
    catch (e) { setErr(e instanceof Error ? e.message : "No se pudo eliminar"); }
    finally { setBusy(false); }
  }

  const pend = tx.status === "por_confirmar" || tx.status === "por_clasificar";

  return (
    <Sheet open={!!tx} onClose={onClose} title={tx.status === "por_confirmar" ? "Confirmar movimiento" : tx.status === "por_clasificar" ? "Clasificar movimiento" : "Editar movimiento"}>
      {pend && (
        <div className="card" style={{ padding: "8px 12px", marginBottom: 10, borderLeft: `4px solid ${tx.status === "por_confirmar" ? "var(--warn)" : "var(--purple)"}` }}>
          <small>{tx.status === "por_confirmar" ? (tx.amount_cents ? "💬 LucaBot lo entendió de tu mensaje. Revisa y confirma." : `💬 LucaBot no entendió "${tx.note ?? tx.merchant ?? tx.payee ?? ""}". Ponle monto y categoría para registrarlo, o elimínalo.`) : "📥 Ya cuenta en tu Libre para gastar. Ponle categoría y queda ordenado."}</small>
        </div>
      )}
      <div style={{ textAlign: "center", padding: "4px 0 10px" }}>
        <label className="lbl" htmlFor="e-monto">Monto</label>
        <div style={{ display: "flex", alignItems: "baseline", justifyContent: "center", gap: 8 }}>
          <span className="kpi" style={{ fontSize: 20, color: "var(--muted)" }}>{symDe(tx.currency)}</span>
          <input id="e-monto" inputMode="decimal" value={monto} onChange={(e) => setMonto(e.target.value.replace(/[^\d.,]/g, ""))} className="kpi"
            style={{ fontSize: 38, width: Math.max(2, monto.length + 1) + "ch", maxWidth: 200, border: 0, borderBottom: "3px solid var(--teal)", background: "transparent", textAlign: "center", padding: 0, outline: "none" }} />
        </div>
        <small className="muted">{tx.source === "web" ? "✍️ a mano" : tx.source === "correo" ? "📧 correo" : tx.source === "whatsapp_audio" ? "🎙️ voz" : tx.source === "whatsapp_foto" ? "📷 foto" : tx.source === "importado" ? <><Icono n="bandeja" size={16} style={{ marginRight: 6 }} />importado</> : <><Icono n="chat" size={16} style={{ marginRight: 6 }} />WhatsApp</>}</small>
      </div>

      <div className="seg" role="radiogroup" aria-label="Tipo de movimiento" style={{ marginBottom: 12 }}>
        {([["gasto", "Gasto"], ["ingreso", "Ingreso"], ["transferencia", "Entre mis cuentas"]] as const).map(([k, l]) => <button key={k} type="button" role="radio" aria-checked={tipo === k} aria-pressed={tipo === k} onClick={() => cambiarTipo(k)}>{l}</button>)}
      </div>
      {tipo === "transferencia" && (
        <div style={{ marginBottom: 12 }}>
          <div className="chips" role="radiogroup" aria-label="Tipo de transferencia">
            {([[null, "🔄 De una cuenta mía a otra"], ["entra", "🤲 Plata de paso que entró"], ["sale", "🤲 Plata de paso que salió"]] as const).map(([k, l]) => <button key={l} type="button" role="radio" aria-checked={paso === k} aria-pressed={paso === k} onClick={() => setPaso(k)}>{l}</button>)}
          </div>
          {paso && <p className="hint">Plata de otra persona que pasa por tu cuenta: no cuenta como gasto ni como ingreso.</p>}
        </div>
      )}

      {tx.currency && tx.currency !== "PEN" && (
        <div className="card" style={{ padding: "8px 12px", marginBottom: 10, borderLeft: "4px solid var(--teal)" }}>
          <div className="row" style={{ border: 0, padding: 0 }}>
            <label htmlFor="e-fx">Tipo de cambio <small className="muted">({sym()} por {tx.currency === "USD" ? "dólar" : tx.currency})</small></label>
            <input id="e-fx" className="field" inputMode="decimal" value={fx} onChange={(e) => setFx(e.target.value.replace(/[^\d.,]/g, ""))} style={{ width: 90, minHeight: 32, padding: "4px 8px" }} />
          </div>
          <small className="muted">Se guarda como {soles(Math.round((parseFloat(monto.replace(",", ".")) || 0) * 100 * (parseFloat(fx.replace(",", ".")) || 0)))}. Si tu banco cobró otra tasa, ponla aquí.</small>
        </div>
      )}

      <label className="lbl" htmlFor="e-desc">Descripción</label>
      <input id="e-desc" className="field" placeholder={tipo === "gasto" ? "¿Qué compraste?" : tipo === "ingreso" ? "¿De qué fue?" : "Opcional"} value={desc} onChange={(e) => setDesc(e.target.value)} />
      {(tipo !== "transferencia" || paso) && (
        <div style={{ marginTop: 12 }}>
          <label className="lbl" htmlFor="e-quien">{tipo === "ingreso" || (esPaso && paso === "entra") ? "Recibido de" : "Pagado a"}</label>
          <input id="e-quien" className="field" placeholder="Tienda o persona" value={quien} onChange={(e) => setQuien(e.target.value)} />
        </div>
      )}

      {tipo !== "transferencia" && (
        <div style={{ marginTop: 12 }}>
          <label className="lbl" htmlFor="e-q">Categoría</label>
          <input id="e-q" className="field" placeholder="Buscar categoría…" value={q} onChange={(e) => setQ(e.target.value)} />
          <div className="chips" style={{ marginTop: 8 }}>
            {cats ? catsF.map((c) => <button key={c.id} aria-pressed={catId === c.id || (!q && selectedRoot?.id === c.id)} onClick={() => setCatId(c.id)}>{c.emoji} {c.name}{q && (c as { parent_name?: string }).parent_name ? <small className="muted"> · {(c as { parent_name?: string }).parent_name}</small> : null}</button>) : <Sk h={32} />}
            {cats && catsF.length === 0 && <small className="muted">Ninguna coincide con "{q}".</small>}
          </div>
          {!q && selectedRoot && (selectedRoot.children?.length ?? 0) > 0 && (
            <><div className="lbl" style={{ marginTop: 10, marginBottom: 4 }}>Subcategoría</div>
            <div className="chips sub" style={{ marginTop: 0 }}>
              <button aria-pressed={catId === selectedRoot.id} onClick={() => setCatId(selectedRoot.id)}>{selectedRoot.emoji} {selectedRoot.name} en general</button>
              {selectedRoot.children!.map((k) => <button key={k.id} aria-pressed={catId === k.id} onClick={() => setCatId(k.id)}>{k.emoji} {k.name}</button>)}
            </div></>
          )}
        </div>
      )}

      <div style={{ marginTop: 12 }}>
        <div className="lbl" style={{ marginBottom: 6 }}>{tipo === "transferencia" ? "Salió de" : "Cuenta"}</div>
        <div className="chips">
          {accounts ? accounts.map((a) => <button key={a.id} aria-pressed={accId === a.id} onClick={() => setAccId(a.id)} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}><BankBadge account={a} size={24} /> {a.name}{a.last4 && !a.name.includes(a.last4) ? ` ·${a.last4}` : ""}</button>) : <Sk h={32} />}
        </div>
      </div>

      {tipo === "transferencia" && !aFuera && (
        <div style={{ marginTop: 12 }}>
          <div className="lbl" style={{ marginBottom: 6 }}>Llegó a</div>
          <div className="chips pur">
            {accounts ? accounts.filter((a) => a.id !== accId).map((a) => <button key={a.id} aria-pressed={toId === a.id} onClick={() => setToId(a.id)} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}><BankBadge account={a} size={24} /> {a.name}{a.last4 && !a.name.includes(a.last4) ? ` ·${a.last4}` : ""}</button>) : <Sk h={32} />}
          </div>
          <p className="hint">Es la misma plata cambiando de cuenta: no cuenta como gasto ni como ingreso. ¿Falta una de tus cuentas? <a className="link" href="/billetera">Agrégala en Mi billetera</a>.</p>
        </div>
      )}

      <div style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) minmax(0,1fr)", gap: 8, marginTop: 12 }}>
        <div><label className="lbl" htmlFor="e-fecha">Fecha</label><input id="e-fecha" type="date" className="field" value={fecha} onChange={(e) => setFecha(e.target.value)} /></div>
        <div><label className="lbl" htmlFor="e-hora">Hora</label><input id="e-hora" type="time" className="field" value={horaS} onChange={(e) => setHoraS(e.target.value)} /></div>
      </div>

      <div style={{ marginTop: 12 }}>
        <label className="lbl" htmlFor="e-nota">Nota</label>
        <input id="e-nota" className="field" placeholder="Opcional" value={nota} onChange={(e) => setNota(e.target.value)} />
        {tx.operation && <small className="muted" style={{ display: "block", marginTop: 4 }}>N.º de operación {tx.operation}</small>}
      </div>

      {err && <p role="alert" style={{ color: "var(--bad)", fontSize: 13, margin: "10px 0 0" }}>{err}</p>}

      <div style={{ display: "grid", gap: 8, marginTop: 14 }}>
        {tx.status === "por_confirmar"
          ? <button className="btn" onClick={() => guardar({ status: "confirmada" })} disabled={busy}><Icono n="hecho" size={16} style={{ marginRight: 6 }} />Confirmar {soles(Math.round((parseFloat(monto) || 0) * 100))}</button>
          : <button className="btn" onClick={() => guardar()} disabled={busy}>{busy ? "Guardando…" : "Guardar cambios"}</button>}
        {!confirmDel ? (
          <button className="btn ghost" onClick={() => setConfirmDel(true)} disabled={busy} style={{ color: "var(--bad)", borderColor: "var(--bad)" }}><Icono n="borrar" size={16} style={{ marginRight: 6 }} />Eliminar</button>
        ) : (
          <div className="card" style={{ borderColor: "var(--bad)", padding: 12 }}>
            <b>¿Eliminar "{desc || quien || "este movimiento"}" de {soles(tx.amount_cents)}?</b>
            <p className="hint" style={{ margin: "2px 0 10px" }}>No se puede deshacer. Si fue un error de monto, mejor edítalo.</p>
            <div style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) minmax(0,1fr)", gap: 8 }}>
              <button className="btn sm ghost" onClick={() => setConfirmDel(false)}>No, volver</button>
              <button className="btn sm danger" onClick={eliminar} disabled={busy}>Sí, eliminar</button>
            </div>
          </div>
        )}
      </div>
    </Sheet>
  );
}
