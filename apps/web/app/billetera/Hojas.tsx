"use client";
// Hojas de Mi billetera: editar una cuenta y + Agregar (a mano o con una captura de la app del banco).
import { Icono } from "@/components/Icono";
import { moneda, sym, symDe } from "@/lib/moneda";
import { useEffect, useRef, useState } from "react";
import { AjusteSheet, FilaAjuste } from "@/components/AjusteSheet";
import { apiCuentas, type Ajuste, type CatalogoItem, type Cuenta } from "@/lib/api.cuentas";
import { apiBilletera, type Leida } from "@/lib/api.billetera";
import { api } from "@/lib/api";
import { reducirImagen } from "@/lib/api.home";
import { capitalizar, dolares, soles } from "@/lib/format";
import type { Account } from "@/lib/types";
import { useQuery } from "@/components/useQuery";
import { Sheet } from "@/components/Sheet";
import { BankBadge } from "@/components/BankBadge";

const TIPO: Record<Account["type"], string> = { billetera: "billetera", debito: "débito", efectivo: "efectivo", credito: "crédito", ahorro: "ahorro", inversion: "inversión" };
const aNum = (s: string) => Math.round((Number(s.replace(/,/g, ".")) || 0) * 100);
const aTxt = (c: number) => (c / 100).toFixed(2).replace(/\.00$/, "");
export const plata = (c: number, cur: string) => (cur === "USD" ? dolares(c) : soles(c));

export type Que = "debito" | "credito" | "billetera" | "efectivo";
const TIPO_DE: Record<Que, Account["type"]> = { debito: "debito", credito: "credito", billetera: "billetera", efectivo: "efectivo" };

type Accion = "saldo" | "nombre" | "tipo" | "ligar" | "chanchito" | "mover" | "historial" | null;

export function EditarCuenta({ a, all, onClose, onDone }: { a: Cuenta | null; all: Cuenta[]; onClose: () => void; onDone: (m: string) => void }) {
  const [accion, setAccion] = useState<Accion>(null);
  const [monto, setMonto] = useState("");
  const [last4, setLast4] = useState("");
  const [cts, setCts] = useState(false);
  const [apodo, setApodo] = useState("Chanchito");
  const [parte, setParte] = useState("");
  const [nombre, setNombre] = useState("");
  const [tipo, setTipo] = useState<Account["type"]>("debito");
  const [kind, setKind] = useState<"gastar" | "guardar">("gastar");
  const [madre, setMadre] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [confirmArch, setConfirmArch] = useState(false);
  const [aj, setAj] = useState<Ajuste[]>([]);
  const [ajSel, setAjSel] = useState<Ajuste | null>(null);
  useEffect(() => { setAj([]); setAjSel(null); if (a) apiCuentas.ajustes({ account: a.linked_to ?? a.id }).then((r) => setAj(r.items)).catch(() => undefined); }, [a]);
  useEffect(() => { if (a) { setAccion(null); setMonto(aTxt(a.type === "credito" ? Math.max(0, -a.balance_cents) : a.balance_cents)); setLast4(a.last4 ?? ""); setCts(a.is_cts); setApodo("Chanchito"); setParte(""); setNombre(a.name); setTipo(a.type); setKind(a.kind); setMadre(a.linked_to ?? ""); setErr(null); setConfirmArch(false); } }, [a]);
  if (!a) return null;
  const candidatas = all.filter((x) => x.is_active && x.id !== a.id && !x.linked_to && x.type !== "credito" && x.currency === "PEN" && !x.is_cts);
  const credito = a.type === "credito";
  const puedePrincipal = a.is_active && a.type === "debito" && a.currency === "PEN" && !a.is_cts && !a.linked_to;
  const chanchitos = all.filter((x) => x.is_active && x.pocket_of === a.id);
  const madreChan = a.pocket_of ? all.find((x) => x.id === a.pocket_of) ?? null : null;
  const puedeApartar = puedePrincipal && a.kind === "gastar" && !a.pocket_of;
  const hacer = async (f: () => Promise<unknown>, msg: string) => { setBusy(true); setErr(null); try { await f(); onDone(msg); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); } };
  const pasar = (de: Cuenta, para: Cuenta, msg: string) => hacer(() => api.createTx({ type: "transferencia", amount_cents: aNum(parte), account_id: de.id, to_account_id: para.id }), msg);
  const nuevoSaldo = credito ? -Math.abs(aNum(monto)) : aNum(monto);
  const l4ok = last4 === "" || /^\d{4}$/.test(last4);
  const run = async (p: Parameters<typeof apiCuentas.editarCuenta>[1], msg: string) => {
    setBusy(true); setErr(null);
    try { await apiCuentas.editarCuenta(a.id, p); onDone(msg); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const Op = ({ k, icon, t, d }: { k: Accion; icon: string; t: string; d: string }) => (
    <button className="row" onClick={() => setAccion(k)} style={{ width: "100%", background: "none", border: 0, borderBottom: "1px solid var(--line)", textAlign: "left", minHeight: 48, color: "var(--fg)" }}>
      <span><Icono n={icon} size={18} style={{ marginRight: 8 }} /><b>{t}</b><br /><small className="muted" style={{ paddingLeft: 26, display: "block" }}>{d}</small></span><span className="muted">›</span>
    </button>
  );
  return (
    <Sheet open={!!a} onClose={onClose} title={accion ? <button onClick={() => setAccion(null)} style={{ background: "none", border: 0, color: "var(--teal-d)", font: "inherit", fontWeight: 700 }}>‹ {a.name}</button> : a.name}>
      {!accion && (
        <>
          <div className="card" style={{ display: "flex", gap: 12, alignItems: "center" }}>
            <BankBadge account={a} size={44} />
            <div style={{ minWidth: 0 }}>
              <b>{a.name}</b>{a.bank && a.bank !== a.name ? <small className="muted"> · {a.bank}</small> : null}
              <div className="kpi" style={{ fontSize: 24 }}>{credito ? (a.balance_cents < 0 ? `debes ${soles(-a.balance_cents)}` : "sin deuda") : plata(a.balance_cents, a.currency)}</div>
              <small className="muted">{a.is_cts ? "CTS · no suma a tu disponible" : a.currency === "USD" ? "dólares · se ven aparte" : credito ? "tarjeta de crédito" : `${TIPO[a.type]} · para ${a.kind}`}{a.is_main ? " · principal" : ""}{a.linked_name ? ` · mismo saldo que ${a.linked_name}` : ""}</small>
            </div>
          </div>
          <div className="card" style={{ marginTop: 10, padding: "0 12px" }}>
            {puedePrincipal && !a.is_main && (
              <button className="row" onClick={() => run({ is_main: true }, `⭐ ${a.name} es la principal: de ahí sale lo que pagas con la tarjeta.`)} disabled={busy} style={{ width: "100%", background: "none", border: 0, borderBottom: "1px solid var(--line)", textAlign: "left", minHeight: 48, color: "var(--fg)" }}>
                <span><span aria-hidden style={{ marginRight: 8 }}><Icono n="plan" size={16} /></span><b>Hacerla principal</b><br /><small className="muted" style={{ paddingLeft: 26, display: "block" }}>De aquí sale lo que pagas con la tarjeta de este banco</small></span><span className="muted">›</span>
              </button>
            )}
            {puedeApartar && <Op k="chanchito" icon="ahorro" t="Apartar en un chanchito" d="Se queda en tu banco, pero ya no cuenta como disponible" />}
            {madreChan && <Op k="mover" icon="ahorro" t="Meter o sacar plata" d={`Entre ${a.name} y ${madreChan.name}`} />}
            <Op k="saldo" icon="presupuestos" t={credito ? "Ajustar lo que debes hoy" : "Ajustar saldo de hoy"} d={a.linked_name ? `Se ajusta el saldo de ${a.linked_name} (es la misma plata)` : "Sin tocar tus movimientos"} />
            {aj.length > 0 && <Op k="historial" icon="ajuste" t="Historial de ajustes" d={`${aj.length} · ${aj.some((x) => x.pending_cents) ? "hay algo por explicar" : "todo explicado"}`} />}
            <Op k="nombre" icon="editar" t="Nombre y últimos 4 números" d={a.last4 ? `Termina en ${a.last4}` : "Con sus 4 números le escribes “café 12 con la 1234”"} />
            {!a.linked_to && !a.pocket_of && <Op k="tipo" icon="repetir" t="Cambiar tipo o propósito" d={a.is_cts ? "CTS" : `${TIPO[a.type]} · para ${a.kind}`} />}
            {!credito && a.currency === "PEN" && !a.is_cts && !a.pocket_of && <Op k="ligar" icon="ligar" t={a.linked_to ? `Ligada a ${a.linked_name}` : "Ligar a otra cuenta"} d={a.linked_to ? "Desligar o cambiar de cuenta madre" : "Yape → Débito BCP, Plin → tu banco: un solo saldo"} />}
          </div>
          {err && <p role="alert" style={{ color: "var(--bad)", fontSize: 13, margin: "10px 0 0" }}>{err}</p>}
          <div style={{ marginTop: 10 }}>
            {!a.is_active ? <button className="btn block ghost" onClick={() => run({ is_active: true }, `${a.name} vuelve a tu billetera.`)} disabled={busy}><Icono n="ver" size={16} style={{ marginRight: 6 }} />Volver a mostrar</button>
            : !confirmArch ? <button className="btn block ghost" onClick={() => setConfirmArch(true)} disabled={busy || a.linked_count > 0} style={{ color: "var(--bad)", borderColor: "var(--bad)" }}>🙈 Ocultar{a.linked_count > 0 ? " (desliga primero)" : ""}</button>
            : (
              <div className="card" style={{ borderColor: "var(--bad)", padding: 12 }}>
                <b>¿Ocultar "{a.name}"?</b>
                <p className="hint" style={{ margin: "2px 0 10px" }}>Deja de aparecer en tu billetera y en las sumas. Sus movimientos se conservan y puedes volver a mostrarla cuando quieras.</p>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                  <button className="btn sm ghost" onClick={() => setConfirmArch(false)}>No, volver</button>
                  <button className="btn sm danger" onClick={() => run({ is_active: false }, `${a.name} oculta.`)} disabled={busy}>Sí, ocultar</button>
                </div>
              </div>
            )}
          </div>
        </>
      )}
      {accion === "saldo" && (
        <>
          <div className="hint" style={{ marginBottom: 8 }}>{credito ? "¿Cuánto debes en total hoy, con cuotas incluidas?" : "¿Cuánto tienes ahí ahora mismo?"} LucaBot ajusta el saldo sin tocar tus movimientos.{a.linked_name ? ` Como está ligada, el ajuste cae en ${a.linked_name}.` : ""}{chanchitos.length ? ` Pon el saldo sin contar ${chanchitos.map((x) => `🐷 ${x.name} (${soles(x.balance_cents)})`).join(" ni ")}.` : ""}</div>
          <label className="lbl" style={{ display: "block" }}>{credito ? "Deuda" : "Saldo"} ({symDe(a.currency)})</label>
          <input className="field" inputMode="decimal" value={monto} onChange={(e) => setMonto(e.target.value)} autoFocus />
          {nuevoSaldo !== a.balance_cents && monto !== "" && <p className="hint" style={{ marginBottom: 0 }}><Icono n="ajuste" size={16} style={{ marginRight: 6 }} />Diferencia: {nuevoSaldo < a.balance_cents ? "−" : "+"}{plata(Math.abs(nuevoSaldo - a.balance_cents), a.currency)}. Queda en tu historial como ajuste: no es gasto ni ingreso, y luego puedes decir qué fue.</p>}
          {err && <p role="alert" style={{ color: "var(--bad)", fontSize: 13, margin: "10px 0 0" }}>{err}</p>}
          <button className="btn block" style={{ marginTop: 12 }} onClick={() => run({ balance_cents: nuevoSaldo }, `✅ ${a.name}: ${credito ? "debes " : ""}${plata(Math.abs(nuevoSaldo) === nuevoSaldo || credito ? Math.abs(nuevoSaldo) : nuevoSaldo, a.currency)}`)} disabled={busy}>{busy ? "Guardando…" : "Guardar saldo"}</button>
        </>
      )}
      {accion === "historial" && <div className="card" style={{ padding: "2px 12px" }}>{aj.map((x) => <FilaAjuste key={x.id} a={x} conDia onClick={() => setAjSel(x)} />)}</div>}
      {ajSel && <AjusteSheet a={ajSel} onClose={() => setAjSel(null)} onDone={onDone} />}
      {accion === "chanchito" && (
        <>
          <p className="hint" style={{ marginTop: 0 }}>LucaBot solo lo anota: no mueve nada en tu banco. {a.name} tiene {soles(a.balance_cents)}; lo que apartes baja de tu disponible.</p>
          <label className="lbl" style={{ display: "block" }}>Nombre</label>
          <input className="field" value={apodo} onChange={(e) => setApodo(e.target.value)} maxLength={60} />
          <label className="lbl" style={{ display: "block", marginTop: 10 }}>¿Cuánto apartas? ({sym()})</label>
          <input className="field" inputMode="decimal" value={parte} onChange={(e) => setParte(e.target.value)} placeholder="0" />
          {err && <p role="alert" style={{ color: "var(--bad)", fontSize: 13, margin: "10px 0 0" }}>{err}</p>}
          <button className="btn block" style={{ marginTop: 12 }} onClick={() => void hacer(() => apiCuentas.crearChanchito(a.id, { name: apodo.trim(), amount_cents: aNum(parte) }), `🐷 ${apodo.trim()}: ${soles(aNum(parte))} apartados`)} disabled={busy || apodo.trim().length < 2 || aNum(parte) <= 0}>Apartar</button>
        </>
      )}
      {accion === "mover" && madreChan && (
        <>
          <p className="hint" style={{ marginTop: 0 }}>{a.name} tiene {soles(a.balance_cents)} y {madreChan.name}, {soles(madreChan.balance_cents)}. LucaBot solo lo anota.</p>
          <label className="lbl" style={{ display: "block" }}>Monto ({sym()})</label>
          <input className="field" inputMode="decimal" value={parte} onChange={(e) => setParte(e.target.value)} placeholder="0" />
          {err && <p role="alert" style={{ color: "var(--bad)", fontSize: 13, margin: "10px 0 0" }}>{err}</p>}
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginTop: 12 }}>
            <button className="btn" onClick={() => void pasar(madreChan, a, `🐷 Metiste ${soles(aNum(parte))} a ${a.name}`)} disabled={busy || aNum(parte) <= 0 || aNum(parte) > madreChan.balance_cents}>Meter</button>
            <button className="btn ghost" onClick={() => void pasar(a, madreChan, `Sacaste ${soles(aNum(parte))} de ${a.name}`)} disabled={busy || aNum(parte) <= 0 || aNum(parte) > a.balance_cents}>Sacar</button>
          </div>
        </>
      )}
      {accion === "nombre" && (
        <>
          <label className="lbl" style={{ display: "block" }}>Nombre</label>
          <input className="field" value={nombre} onChange={(e) => setNombre(e.target.value)} maxLength={60} autoFocus />
          <label className="lbl" style={{ display: "block", marginTop: 10 }}>Últimos 4 números (opcional)</label>
          <input className="field" inputMode="numeric" value={last4} onChange={(e) => setLast4(e.target.value.replace(/\D/g, "").slice(0, 4))} placeholder="1234" />
          <p className="hint">Si tienes dos del mismo banco, ponles apellido: "BCP sueldo" y "BCP ahorro". Por WhatsApp dirás "almuerzo 18 con bcp sueldo".</p>
          {err && <p role="alert" style={{ color: "var(--bad)", fontSize: 13, margin: "10px 0 0" }}>{err}</p>}
          <button className="btn block" style={{ marginTop: 12 }} onClick={() => run({ name: nombre.trim(), last4: last4 || null }, `✅ ${nombre.trim()}${last4 ? ` ·${last4}` : ""}`)} disabled={busy || nombre.trim().length < 2 || !l4ok}>Guardar</button>
        </>
      )}
      {accion === "tipo" && (
        <>
          <label className="lbl" style={{ display: "block" }}>Tipo</label>
          <select className="field" value={tipo} onChange={(e) => { const t = e.target.value as Account["type"]; setTipo(t); if (t === "ahorro" || t === "inversion") setKind("guardar"); if (t === "credito") { setKind("gastar"); setCts(false); } }}>
            <option value="billetera">Billetera (Yape, Plin)</option><option value="debito">Débito</option><option value="efectivo">Efectivo</option>
            <option value="ahorro">Ahorro</option><option value="inversion">Inversión</option><option value="credito">Tarjeta de crédito</option>
          </select>
          <label className="lbl" style={{ display: "block", marginTop: 10 }}>Propósito</label>
          <div className="seg" role="radiogroup" style={{ width: "100%" }}>
            <button role="radio" aria-checked={kind === "gastar"} aria-pressed={kind === "gastar"} onClick={() => setKind("gastar")} style={{ flex: 1 }}><Icono n="gastar" size={16} style={{ marginRight: 6 }} />Para gastar</button>
            <button role="radio" aria-checked={kind === "guardar"} aria-pressed={kind === "guardar"} onClick={() => setKind("guardar")} style={{ flex: 1 }} disabled={tipo === "credito"}><Icono n="banco" size={16} style={{ marginRight: 6 }} />Para guardar</button>
          </div>
          {tipo !== "credito" && <label style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 12, fontSize: 14, minHeight: 36 }}><input type="checkbox" checked={cts} onChange={(e) => { setCts(e.target.checked); if (e.target.checked) { setTipo("ahorro"); setKind("guardar"); } }} /> Es mi CTS (se ve, pero no suma)</label>}
          <p className="hint">"Para gastar" suma a tu Disponible; "para guardar" a tu Ahorrado y no cuenta para la meta diaria.</p>
          {err && <p role="alert" style={{ color: "var(--bad)", fontSize: 13, margin: "10px 0 0" }}>{err}</p>}
          <button className="btn block" style={{ marginTop: 12 }} onClick={() => run({ type: tipo, kind, is_cts: cts }, `${a.name}: ${cts ? "CTS" : `${TIPO[tipo]} · para ${kind}`}.`)} disabled={busy}>Guardar</button>
        </>
      )}
      {accion === "ligar" && (
        <>
          <p className="hint" style={{ marginTop: 0 }}>Una cuenta ligada no tiene saldo propio: los gastos "con {a.name.toLowerCase()}" se registran con ese medio, pero la plata sale de la cuenta madre.</p>
          <label className="lbl" style={{ display: "block", marginTop: 8 }}>Cuenta madre</label>
          <select className="field" value={madre} onChange={(e) => setMadre(e.target.value)}>
            <option value="">— Sin ligar (saldo propio) —</option>
            {candidatas.map((c) => <option key={c.id} value={c.id}>{c.name} · {soles(c.balance_cents)}</option>)}
          </select>
          {madre && !a.linked_to && <p className="hint">Al ligarla, el saldo que tenía {a.name} se descarta: es la misma plata de la madre. Si en la madre falta algo, ajusta su saldo de hoy.</p>}
          {!madre && a.linked_to && <p className="hint">Al desligarla arranca con saldo 0 más sus propios movimientos: ajústale el saldo de hoy después.</p>}
          {err && <p role="alert" style={{ color: "var(--bad)", fontSize: 13, margin: "10px 0 0" }}>{err}</p>}
          <button className="btn block" style={{ marginTop: 12 }} onClick={() => run({ linked_to: madre || null }, madre ? `✅ ${a.name} ligada a ${candidatas.find((c) => c.id === madre)?.name}.` : `${a.name} desligada: ajústale el saldo de hoy.`)} disabled={busy || (madre || null) === a.linked_to}>Guardar</button>
        </>
      )}
    </Sheet>
  );
}

function FormAMano({ que, bank, all, onDone }: { que: Que; bank: string | null; all: Cuenta[]; onDone: (m: string) => void }) {
  const cat = useQuery(() => apiCuentas.catalogo(), []);
  const [pick, setPick] = useState<CatalogoItem | "otra" | null>(null);
  const [nombre, setNombre] = useState("");
  const [banco, setBanco] = useState("");
  const [tipo, setTipo] = useState<Account["type"]>(TIPO_DE[que]);
  const [last4, setLast4] = useState("");
  const [clase, setClase] = useState<"soles" | "dolares" | "cts">("soles");
  const [monto, setMonto] = useState("");
  const [madre, setMadre] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const opciones = (cat.data?.items ?? []).filter((c) => (que === "debito" ? c.type === "debito" || c.type === "ahorro" : c.type === que));
  useEffect(() => {
    if (pick || !cat.data) return;
    if (opciones.length === 1) setPick(opciones[0]!);
    else if (bank) { const b = opciones.find((c) => c.type === TIPO_DE[que] && c.bank.toLowerCase() === bank.toLowerCase()); if (b) setPick(b); else { setPick("otra"); setBanco(bank); } }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cat.data]);
  const tengo = new Set(all.filter((a) => a.is_active).map((a) => a.name.toLowerCase()));
  const candidatas = all.filter((x) => x.is_active && !x.linked_to && x.type !== "credito" && x.currency === "PEN" && !x.is_cts);
  const item = pick && pick !== "otra" ? pick : null;
  const tipoFinal = item ? item.type : tipo;
  const base = item?.name ?? "";
  const conNumero = last4.length === 4 && (item?.bank || banco) ? `${item?.bank ?? banco} ${last4}` : "";
  const nombreFinal = (nombre.trim() || (tengo.has(base.toLowerCase()) ? conNumero || base : base) || conNumero).trim();
  const cts = tipoFinal !== "credito" && que === "debito" && clase === "cts"; const usd = que === "debito" && clase === "dolares";
  const dup = !!nombreFinal && tengo.has(nombreFinal.toLowerCase());
  useEffect(() => {
    // Yape/Plin: proponer ligarlo a su banco si existe
    if (!item || item.type !== "billetera") { setMadre(""); return; }
    const bank = item.key === "yape" ? "bcp" : "";
    const m = candidatas.find((c) => c.type === "debito" && (bank ? (c.bank ?? "").toLowerCase() === bank : true));
    setMadre(m?.id ?? "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item]);
  async function crear() {
    if (!nombreFinal || nombreFinal.length < 2) { setErr("Ponle un nombre"); return; }
    if (dup) { setErr(`Ya tienes "${nombreFinal}". Ponle apellido: "${nombreFinal} sueldo".`); return; }
    if (last4 && last4.length !== 4) { setErr("Son los últimos 4 números"); return; }
    setBusy(true); setErr(null);
    try {
      const a = await apiCuentas.crearCuenta({ key: item?.key, name: nombreFinal, bank: item ? item.bank : banco || null, type: cts ? "ahorro" : item ? undefined : tipo, kind: cts ? "guardar" : item ? undefined : tipo === "ahorro" || tipo === "inversion" ? "guardar" : "gastar", last4: last4 || null, currency: usd ? "USD" : "PEN", is_cts: cts, opening_balance_cents: madre ? 0 : tipoFinal === "credito" ? -aNum(monto) : aNum(monto), linked_to: madre || null });
      onDone(`✅ Agregué ${a.name}${a.linked_name ? ` ligada a ${a.linked_name}` : ""}.`);
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }
  return (
    <>
      {(opciones.length > 1 || que !== "efectivo") && <><div className="lbl" style={{ marginBottom: 6 }}>¿Cuál?</div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(150px, 1fr))", gap: 6 }}>
        {opciones.map((c) => (
          <button key={c.key} onClick={() => { setPick(c); setNombre(""); }} aria-pressed={item?.key === c.key} className="tile" style={{ display: "flex", gap: 8, alignItems: "center", textAlign: "left", background: item?.key === c.key ? "var(--teal-s)" : "var(--panel)", borderColor: item?.key === c.key ? "var(--teal)" : "var(--line)", opacity: tengo.has(c.name.toLowerCase()) ? .55 : 1 }}>
            <BankBadge account={c} size={34} /><span style={{ fontSize: 13, fontWeight: 600, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{c.name}</span>
          </button>
        ))}
        <button onClick={() => setPick("otra")} aria-pressed={pick === "otra"} className="tile" style={{ display: "flex", gap: 8, alignItems: "center", textAlign: "left", background: pick === "otra" ? "var(--teal-s)" : "var(--panel)", borderColor: pick === "otra" ? "var(--teal)" : "var(--line)" }}>
          <BankBadge account={{ name: nombre || "Otra" }} size={34} /><span style={{ fontSize: 13, fontWeight: 600 }}>Otro banco…</span>
        </button>
      </div></>}
      {pick && (
        <>
          <label className="lbl" style={{ display: "block", marginTop: 12 }}>Nombre{item ? " (puedes cambiarlo)" : ""}</label>
          <input className="field" value={nombre} onChange={(e) => setNombre(e.target.value)} placeholder={item ? item.name : "Ej. Caja Arequipa, Banco de la Nación"} maxLength={60} />
          {dup && <small style={{ color: "var(--bad)" }}>Ya tienes "{nombreFinal}". Si es otra cuenta del mismo banco, ponle apellido: "{nombreFinal} sueldo".</small>}
          {pick === "otra" && (
            <>
              <label className="lbl" style={{ display: "block", marginTop: 10 }}>Banco o entidad (opcional)</label>
              <input className="field" value={banco} onChange={(e) => setBanco(e.target.value)} placeholder="Ej. Caja Arequipa" maxLength={40} />
              {que === "debito" && (
                <>
                  <label className="lbl" style={{ display: "block", marginTop: 10 }}>Tipo</label>
                  <select className="field" value={tipo} onChange={(e) => setTipo(e.target.value as Account["type"])}>
                    <option value="debito">Para gastar</option><option value="ahorro">Ahorro (para guardar)</option><option value="inversion">Inversión (para guardar)</option>
                  </select>
                </>
              )}
            </>
          )}
          {que !== "efectivo" && que !== "billetera" && (
            <>
              <label className="lbl" style={{ display: "block", marginTop: 10 }}>Últimos 4 números (opcional)</label>
              <input className="field" inputMode="numeric" value={last4} onChange={(e) => setLast4(e.target.value.replace(/\D/g, "").slice(0, 4))} placeholder="1234" />
            </>
          )}
          {que === "debito" && (
            <>
              <label className="lbl" style={{ display: "block", marginTop: 10 }}>¿Qué cuenta es?</label>
              <div className="seg" role="radiogroup">
                {([["soles", capitalizar(moneda().plural)], ["dolares", "Dólares"], ["cts", "CTS"]] as const).filter(([k]) => (k === "dolares" ? moneda().code !== "USD" : k === "cts" ? moneda().code === "PEN" : true)).map(([k, t]) => <button key={k} role="radio" aria-checked={clase === k} aria-pressed={clase === k} onClick={() => setClase(k)}>{t}</button>)}
              </div>
              {clase !== "soles" && <p className="hint">Se ve en tu billetera, pero no suma a tu disponible.</p>}
            </>
          )}
          {tipoFinal === "billetera" && candidatas.length > 0 && (
            <>
              <label className="lbl" style={{ display: "block", marginTop: 10 }}>¿Es la misma plata de otra cuenta?</label>
              <select className="field" value={madre} onChange={(e) => setMadre(e.target.value)}>
                <option value="">No, tiene saldo propio</option>
                {candidatas.map((c) => <option key={c.id} value={c.id}>Sí, es mi {c.name}</option>)}
              </select>
            </>
          )}
          {!madre && (
            <>
              <label className="lbl" style={{ display: "block", marginTop: 10 }}>{tipoFinal === "credito" ? `Lo que debes hoy (${sym()})` : `Saldo de hoy (${usd ? "US$" : sym()})`}</label>
              <input className="field" inputMode="decimal" value={monto} onChange={(e) => setMonto(e.target.value)} placeholder="0" />
            </>
          )}
          {err && <p role="alert" style={{ color: "var(--bad)", fontSize: 13, margin: "10px 0 0" }}>{err}</p>}
          <button className="btn block" style={{ marginTop: 12 }} onClick={crear} disabled={busy || dup}>{busy ? "Guardando…" : "Agregar"}</button>
        </>
      )}
    </>
  );
}

const QUE: [Que, string, string][] = [["debito", "💳", "Tarjeta o cuenta de débito"], ["credito", "⚫", "Tarjeta de crédito"], ["billetera", "📱", "Billetera"], ["efectivo", "💵", "Efectivo"]];

/** + Agregar: qué → cómo (a mano primero) → formulario o captura revisada */
export function Agregar({ open, inicio, all, onClose, onDone }: { open: boolean; inicio: { que: Que; bank: string | null } | null; all: Cuenta[]; onClose: () => void; onDone: (m: string) => void }) {
  const [que, setQue] = useState<Que | null>(null);
  const [mano, setMano] = useState(false);
  const [leyendo, setLeyendo] = useState(false);
  const [leido, setLeido] = useState<{ bank: string | null; items: Leida[] } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  useEffect(() => { if (open) { setQue(inicio?.que ?? null); setMano(false); setLeido(null); setErr(null); setLeyendo(false); } }, [open, inicio]);
  const volver = () => { setErr(null); if (leido) setLeido(null); else if (mano && que !== "efectivo" && que !== "billetera") setMano(false); else { setMano(false); setQue(null); } };
  async function leer(f: File | undefined) {
    if (!f) return;
    setLeyendo(true); setErr(null);
    try { setLeido(await apiBilletera.leer(await reducirImagen(f))); } catch (e) { setErr((e as Error).message); } finally { setLeyendo(false); if (file.current) file.current.value = ""; }
  }
  const titulo = leido ? "Revisa antes de guardar" : "Agregar";
  return (
    <Sheet open={open} onClose={onClose} title={que ? <button onClick={volver} style={{ background: "none", border: 0, color: "var(--teal-d)", font: "inherit", fontWeight: 700, padding: 0 }}>‹ {titulo}</button> : titulo}>
      {!que && (
        <>
          <div className="lbl" style={{ marginBottom: 6 }}>¿Qué quieres agregar?</div>
          <div className="card" style={{ padding: "0 12px" }}>
            {QUE.map(([k, i, tt]) => { const t = k === "billetera" ? (moneda().code === "PEN" ? "Yape o Plin" : "Billetera digital") : tt; return (
              <button key={k} className="row" onClick={() => { setQue(k); if (k === "efectivo" || k === "billetera") setMano(true); }} style={{ width: "100%", background: "none", border: 0, borderBottom: k === "efectivo" ? 0 : "1px solid var(--line)", textAlign: "left", minHeight: 48, color: "var(--fg)", fontSize: 14 }}><span><span aria-hidden style={{ marginRight: 8 }}>{i}</span>{t}</span><span className="muted">›</span></button>
            ); })}
          </div>
        </>
      )}
      {que && !mano && !leido && (
        <>
          <div className="lbl" style={{ marginBottom: 8 }}>¿Cómo la agregamos?</div>
          <button className="btn block" onClick={() => setMano(true)} disabled={leyendo}><Icono n="escribir" size={16} style={{ marginRight: 6 }} />A mano</button>
          <button className="btn block ghost" style={{ marginTop: 8 }} onClick={() => file.current?.click()} disabled={leyendo}>{leyendo ? "Leyendo tu captura…" : <><Icono n="foto" size={16} style={{ marginRight: 6 }} />Con una captura de tu banco</>}</button>
          <input ref={file} type="file" accept="image/*" hidden onChange={(e) => void leer(e.target.files?.[0])} aria-label="Captura de tu banco" />
          <p className="hint">La captura es la pantalla donde salen tus cuentas con su saldo. LucaBot solo toma el nombre, los 4 últimos números y el saldo; la imagen no se guarda.</p>
          {err && <p role="alert" style={{ color: "var(--bad)", fontSize: 13, margin: "10px 0 0" }}>{err}</p>}
        </>
      )}
      {que && mano && <FormAMano key={que} que={que} bank={inicio?.que === que ? inicio.bank : null} all={all} onDone={onDone} />}
      {leido && <Revisar leido={leido} all={all} onCancel={onClose} onDone={onDone} />}
    </Sheet>
  );
}

const CLASE: Record<Leida["type"], string> = { debito: "Débito", ahorro: "Ahorro", cts: "CTS", credito: "Crédito" };
function Revisar({ leido, all, onCancel, onDone }: { leido: { bank: string | null; items: Leida[] }; all: Cuenta[]; onCancel: () => void; onDone: (m: string) => void }) {
  const [items, setItems] = useState(() => leido.items.map((i) => ({ ...i, on: true, txt: aTxt(i.balance_cents) })));
  const [abierta, setAbierta] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const set = (n: number, p: Partial<(typeof items)[number]>) => setItems((xs) => xs.map((x, i) => (i === n ? { ...x, ...p } : x)));
  const van = items.filter((i) => i.on);
  const pista = (i: Leida) => { const ya = i.account_id ? all.find((a) => a.id === i.account_id) : null; return ya ? `ya la tenías (${ya.name}): solo cambia el saldo` : i.type === "cts" ? "nueva · no suma" : i.currency === "USD" ? "nueva · dólares, se ven aparte" : i.type === "credito" ? "nueva · tarjeta de crédito" : "nueva"; };
  async function guardar() {
    setBusy(true); setErr(null);
    try {
      const r = await apiBilletera.guardar({ bank: leido.bank, items: van.map(({ on: _on, txt, ...i }) => ({ ...i, name: i.name.trim() || "Cuenta", balance_cents: aNum(txt) })) });
      onDone(`✅ Listo: ${[r.updated ? `${r.updated} con saldo al día` : "", r.created ? `${r.created} ${r.created === 1 ? "nueva" : "nuevas"}` : ""].filter(Boolean).join(" y ")}.`);
    } catch (e) { setErr((e as Error).message); setBusy(false); }
  }
  return (
    <>
      <div className="lbl" style={{ marginBottom: 6 }}>Leí {items.length === 1 ? "1 cuenta" : `${items.length} cuentas`}{leido.bank ? ` de ${leido.bank}` : ""}</div>
      <div className="card" style={{ padding: "0 12px" }}>
        {items.map((i, n) => (
          <div key={n} style={{ borderBottom: n < items.length - 1 ? "1px solid var(--line)" : 0 }}>
            <div className="row" style={{ border: 0, opacity: i.on ? 1 : .5 }}>
              <input type="checkbox" checked={i.on} onChange={(e) => set(n, { on: e.target.checked })} aria-label={`Incluir ${i.name}`} style={{ width: 20, height: 20, flex: "none" }} />
              <button onClick={() => setAbierta(abierta === n ? null : n)} aria-expanded={abierta === n} style={{ flex: 1, minWidth: 0, background: "none", border: 0, padding: 0, textAlign: "left", color: "var(--fg)", display: "flex", justifyContent: "space-between", gap: 8, alignItems: "center", minHeight: 40 }}>
                <span style={{ minWidth: 0 }}><b>{i.name}</b> {i.last4 && !i.name.includes(i.last4) && <small className="muted">·{i.last4}</small>}<br /><small style={{ color: "var(--teal-d)" }}>{pista(i)}</small></span>
                <b className="amt">{i.type === "credito" ? "debes " : ""}{plata(aNum(i.txt), i.currency)}</b>
              </button>
            </div>
            {abierta === n && (
              <div style={{ paddingBottom: 12, display: "grid", gap: 8, gridTemplateColumns: "1fr 1fr" }}>
                <label style={{ gridColumn: "1 / -1" }}><span className="lbl">Nombre</span><input className="field" value={i.name} maxLength={48} onChange={(e) => set(n, { name: e.target.value })} /></label>
                <label><span className="lbl">{i.type === "credito" ? "Debes" : "Saldo"} ({symDe(i.currency)})</span><input className="field" inputMode="decimal" value={i.txt} onChange={(e) => set(n, { txt: e.target.value })} /></label>
                <label><span className="lbl">Tipo</span><select className="field" value={i.type} onChange={(e) => set(n, { type: e.target.value as Leida["type"], ...((e.target.value === "credito") !== (i.type === "credito") ? { account_id: null } : {}) })}>{(Object.keys(CLASE) as Leida["type"][]).map((k) => <option key={k} value={k}>{CLASE[k]}</option>)}</select></label>
              </div>
            )}
          </div>
        ))}
      </div>
      <p className="hint">Quita el ✓ a la que no quieras. Toca una para corregirla. Nada se guarda hasta que confirmes.</p>
      {err && <p role="alert" style={{ color: "var(--bad)", fontSize: 13, margin: "10px 0 0" }}>{err}</p>}
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginTop: 10 }}>
        <button className="btn" onClick={() => void guardar()} disabled={busy || !van.length}>{busy ? "Guardando…" : van.length === 1 ? "Guardar 1" : `Guardar las ${van.length}`}</button>
        <button className="btn ghost" onClick={onCancel} disabled={busy}>Cancelar</button>
      </div>
    </>
  );
}
