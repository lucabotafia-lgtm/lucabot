"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { apiCuentas, type CatalogoItem, type Cuenta } from "@/lib/api.cuentas";
import { soles } from "@/lib/format";
import type { Account } from "@/lib/types";
import { useQuery } from "@/components/useQuery";
import { Sheet } from "@/components/Sheet";
import { BankBadge } from "@/components/BankBadge";
import { ModoCuentas } from "@/components/ModoCuentas";
import { Empty, ErrorCard, PageTitle, SkCard, Toast, useToast } from "@/components/ui";

const TIPO: Record<Account["type"], string> = { billetera: "billetera", debito: "débito", efectivo: "efectivo", credito: "crédito", ahorro: "ahorro", inversion: "inversión" };
const aNum = (s: string) => Math.round((Number(s.replace(",", ".")) || 0) * 100);
const aTxt = (c: number) => (c / 100).toFixed(2).replace(/\.00$/, "");

export default function Cuentas() {
  const { data, loading, error, refetch } = useQuery(() => apiCuentas.cuentas(), []);
  const [sel, setSel] = useState<Cuenta | null>(null);
  const [nuevo, setNuevo] = useState(false);
  const [ordenar, setOrdenar] = useState(false);
  const [verArch, setVerArch] = useState(false);
  const [toast, show] = useToast();

  const all = data?.items ?? [];
  const activas = all.filter((a) => a.is_active);
  const archivadas = all.filter((a) => !a.is_active);
  const hijasDe = (id: string) => activas.filter((a) => a.linked_to === id);
  const madres = activas.filter((a) => !a.linked_to);
  const grupos = useMemo(() => [
    { t: "Para gastar · Disponible", chip: "c-teal", xs: madres.filter((a) => a.kind === "gastar" && a.type !== "credito") },
    { t: "Para guardar · Ahorrado", chip: "c-pur", xs: madres.filter((a) => a.kind === "guardar") },
    { t: "Tarjetas de crédito", chip: "c-warn", xs: madres.filter((a) => a.type === "credito") },
  ].filter((g) => g.xs.length), [madres]);

  async function ligarYape() {
    if (!data?.yape) return;
    try { await apiCuentas.editarCuenta(data.yape.yape_id, { linked_to: data.yape.bcp_id }); show(`✅ Yape ligado a ${data.yape.bcp_name}: un solo saldo.`); refetch(); }
    catch (e) { show((e as Error).message); }
  }
  async function mover(a: Cuenta, dir: -1 | 1) {
    const i = madres.findIndex((x) => x.id === a.id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= madres.length) return;
    const ids = madres.map((x) => x.id);
    const tmp = ids[i]!; ids[i] = ids[j]!; ids[j] = tmp;
    try { await apiCuentas.reordenarCuentas(ids); refetch(); } catch (e) { show((e as Error).message); }
  }

  if (error) return <div className="fade-up"><PageTitle>Cuentas</PageTitle><ErrorCard msg={error} retry={refetch} /></div>;

  return (
    <div className="fade-up">
      <PageTitle extra={<Link href="/mas" className="link">‹ Más</Link>}>Cuentas</PageTitle>

      {data && <ModoCuentas cuentas={all} onMsg={show} />}

      {data?.yape && (
        <div className="card" style={{ background: "var(--teal-s)", border: 0, marginBottom: 10, padding: "10px 14px" }}>
          <div className="row" style={{ border: 0, padding: 0, flexWrap: "wrap" }}>
            <span><b>¿Tu Yape es tu {data.yape.bcp_name}?</b><br /><small>Si es la misma plata, lígalos: los gastos "con yape" se descuentan del BCP y no ves el saldo dos veces.</small></span>
            <button className="btn sm" onClick={ligarYape}>Ligarlo</button>
          </div>
        </div>
      )}

      <div style={{ display: "flex", gap: 6, justifyContent: "flex-end", marginBottom: 10 }}>
        <button className="btn sm ghost" aria-pressed={ordenar} onClick={() => setOrdenar(!ordenar)} style={ordenar ? { background: "var(--teal-s)" } : undefined}>{ordenar ? "✓ Listo" : "↕ Ordenar"}</button>
        <button className="btn sm" onClick={() => setNuevo(true)}>+ Agregar cuenta</button>
      </div>

      {loading || !data ? <SkCard lines={5} /> : activas.length === 0 ? (
        <Empty emoji="🏦" title="Aún no tienes cuentas" example="Ej.: Yape, Débito BCP, Efectivo. Agrégala aquí o dile a LucaBot “tengo 230 en yape”." action={<button className="btn sm" onClick={() => setNuevo(true)}>+ Agregar cuenta</button>} />
      ) : grupos.map((g) => (
        <div className="card" key={g.t} style={{ marginBottom: 10, padding: "10px 12px" }}>
          <div className="row" style={{ border: 0, padding: "0 0 4px" }}><span className="lbl">{g.t}</span><b className="tnum">{soles(g.xs.reduce((s, a) => s + a.balance_cents, 0))}</b></div>
          {g.xs.map((a) => (
            <div key={a.id}>
              <FilaCuenta a={a} chip={g.chip} onClick={() => setSel(a)} ordenar={ordenar} onUp={() => mover(a, -1)} onDown={() => mover(a, 1)} />
              {hijasDe(a.id).map((h) => <FilaCuenta key={h.id} a={h} chip={g.chip} sub onClick={() => setSel(h)} ordenar={false} />)}
            </div>
          ))}
        </div>
      ))}

      {data && activas.length > 0 && <p className="hint">Toca una cuenta para ajustar su saldo de hoy, renombrarla, cambiar su tipo, ligarla a otra o archivarla. Disponible + Ahorrado = tu Total; la tarjeta de crédito no suma.</p>}

      {archivadas.length > 0 && (
        <div style={{ marginTop: 10 }}>
          <button className="btn sm ghost" onClick={() => setVerArch(!verArch)}>{verArch ? "Esconder archivadas" : `Ver archivadas (${archivadas.length})`}</button>
          {verArch && <div className="card" style={{ marginTop: 8, padding: "8px 12px", opacity: .8 }}>{archivadas.map((a) => <FilaCuenta key={a.id} a={a} chip="c-line" onClick={() => setSel(a)} ordenar={false} />)}</div>}
        </div>
      )}

      <EditarCuenta a={sel} all={all} onClose={() => setSel(null)} onDone={(m) => { show(m); setSel(null); refetch(); }} />
      <NuevaCuenta open={nuevo} all={all} onClose={() => setNuevo(false)} onDone={(m) => { show(m); setNuevo(false); refetch(); }} />
      <Toast msg={toast} />
    </div>
  );
}

function FilaCuenta({ a, chip, sub = false, onClick, ordenar, onUp, onDown }: { a: Cuenta; chip: string; sub?: boolean; onClick: () => void; ordenar: boolean; onUp?: () => void; onDown?: () => void }) {
  const neg = a.balance_cents < 0;
  return (
    <div className="row" style={{ paddingLeft: sub ? 22 : 0 }}>
      <button onClick={onClick} style={{ background: "none", border: 0, padding: 0, textAlign: "left", display: "flex", gap: 10, alignItems: "center", minWidth: 0, flex: 1, minHeight: 40, color: "var(--fg)" }} aria-label={`Editar ${a.name}`}>
        {sub && <span aria-hidden className="muted" style={{ fontSize: 14 }}>↳</span>}
        <BankBadge account={a} size={sub ? 26 : 34} />
        <span style={{ minWidth: 0 }}>
          <span style={{ display: "block", fontWeight: 600, fontSize: sub ? 13 : 14, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{a.name}{!a.is_active && <span className="chip c-line" style={{ marginLeft: 6, fontSize: 10 }}>archivada</span>}</span>
          <small className="muted">{TIPO[a.type]}{a.type !== "credito" ? ` · para ${a.kind}` : ""}{a.linked_name ? ` · mismo saldo que ${a.linked_name}` : ""}{a.linked_count > 0 ? ` · incluye ${a.linked_count === 1 ? "1 ligada" : `${a.linked_count} ligadas`}` : ""}</small>
        </span>
      </button>
      {ordenar ? (
        <span style={{ display: "flex", gap: 4 }}>
          <button className="btn sm ghost" aria-label="Subir" onClick={onUp} style={{ minWidth: 36, padding: "4px 8px" }}>▲</button>
          <button className="btn sm ghost" aria-label="Bajar" onClick={onDown} style={{ minWidth: 36, padding: "4px 8px" }}>▼</button>
        </span>
      ) : (
        <span style={{ textAlign: "right" }}>
          {a.linked_to ? <small className="muted">= {soles(a.balance_cents)}</small> : <span className={`amt ${neg ? "neg" : ""}`}>{neg && a.type === "credito" ? `debes ${soles(-a.balance_cents)}` : soles(a.balance_cents)}</span>}
          <br /><span className={`chip ${chip}`} style={{ fontSize: 10, padding: "1px 6px" }}>{a.type === "credito" ? "crédito" : a.kind}</span>
        </span>
      )}
    </div>
  );
}

type Accion = "saldo" | "nombre" | "tipo" | "ligar" | null;

function EditarCuenta({ a, all, onClose, onDone }: { a: Cuenta | null; all: Cuenta[]; onClose: () => void; onDone: (m: string) => void }) {
  const [accion, setAccion] = useState<Accion>(null);
  const [monto, setMonto] = useState("");
  const [nombre, setNombre] = useState("");
  const [tipo, setTipo] = useState<Account["type"]>("debito");
  const [kind, setKind] = useState<"gastar" | "guardar">("gastar");
  const [madre, setMadre] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [confirmArch, setConfirmArch] = useState(false);
  useEffect(() => { if (a) { setAccion(null); setMonto(aTxt(a.balance_cents)); setNombre(a.name); setTipo(a.type); setKind(a.kind); setMadre(a.linked_to ?? ""); setErr(null); setConfirmArch(false); } }, [a]);
  if (!a) return null;
  const candidatas = all.filter((x) => x.is_active && x.id !== a.id && !x.linked_to && x.type !== "credito");
  const run = async (p: Parameters<typeof apiCuentas.editarCuenta>[1], msg: string) => {
    setBusy(true); setErr(null);
    try { await apiCuentas.editarCuenta(a.id, p); onDone(msg); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const Op = ({ k, icon, t, d }: { k: Accion; icon: string; t: string; d: string }) => (
    <button className="row" onClick={() => setAccion(k)} style={{ width: "100%", background: "none", border: 0, borderBottom: "1px solid var(--line)", textAlign: "left", minHeight: 48, color: "var(--fg)" }}>
      <span><span aria-hidden style={{ marginRight: 8 }}>{icon}</span><b>{t}</b><br /><small className="muted" style={{ paddingLeft: 26, display: "block" }}>{d}</small></span><span className="muted">›</span>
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
              <div className="kpi" style={{ fontSize: 24 }}>{soles(a.balance_cents)}</div>
              <small className="muted">{TIPO[a.type]} · para {a.kind}{a.linked_name ? ` · mismo saldo que ${a.linked_name}` : ""}</small>
            </div>
          </div>
          <div className="card" style={{ marginTop: 10, padding: "0 12px" }}>
            <Op k="saldo" icon="🎯" t="Ajustar saldo de hoy" d={a.linked_name ? `Se ajusta el saldo de ${a.linked_name} (es la misma plata)` : "Sin tocar tus movimientos"} />
            <Op k="nombre" icon="✏️" t="Renombrar" d='Ej. "BCP sueldo", "BCP ahorro": así LucaBot sabe cuál es cuál' />
            <Op k="tipo" icon="🔁" t="Cambiar tipo o propósito" d={`${TIPO[a.type]} · para ${a.kind}`} />
            {a.type !== "credito" && <Op k="ligar" icon="🔗" t={a.linked_to ? `Ligada a ${a.linked_name}` : "Ligar a otra cuenta"} d={a.linked_to ? "Desligar o cambiar de cuenta madre" : "Yape → Débito BCP, Plin → tu banco: un solo saldo"} />}
          </div>
          {err && <p role="alert" style={{ color: "var(--bad)", fontSize: 13, margin: "10px 0 0" }}>{err}</p>}
          <div style={{ marginTop: 10 }}>
            {!a.is_active ? <button className="btn block ghost" onClick={() => run({ is_active: true }, `${a.name} vuelve a estar activa.`)} disabled={busy}>♻️ Restaurar cuenta</button>
            : !confirmArch ? <button className="btn block ghost" onClick={() => setConfirmArch(true)} disabled={busy || a.linked_count > 0} style={{ color: "var(--bad)", borderColor: "var(--bad)" }}>📦 Archivar{a.linked_count > 0 ? " (desliga primero)" : ""}</button>
            : (
              <div className="card" style={{ borderColor: "var(--bad)", padding: 12 }}>
                <b>¿Archivar "{a.name}"?</b>
                <p className="hint" style={{ margin: "2px 0 10px" }}>Deja de aparecer en listas y sumas; sus movimientos se conservan y puedes restaurarla.</p>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                  <button className="btn sm ghost" onClick={() => setConfirmArch(false)}>No, volver</button>
                  <button className="btn sm danger" onClick={() => run({ is_active: false }, `${a.name} archivada.`)} disabled={busy}>Sí, archivar</button>
                </div>
              </div>
            )}
          </div>
        </>
      )}
      {accion === "saldo" && (
        <>
          <div className="hint" style={{ marginBottom: 8 }}>¿Cuánto tienes ahí ahora mismo? LucaBot ajusta el saldo sin tocar tus movimientos.{a.linked_name ? ` Como está ligada, el ajuste cae en ${a.linked_name}.` : ""}</div>
          <label className="lbl" style={{ display: "block" }}>Saldo (S/.)</label>
          <input className="field" inputMode="decimal" value={monto} onChange={(e) => setMonto(e.target.value)} autoFocus />
          {err && <p role="alert" style={{ color: "var(--bad)", fontSize: 13, margin: "10px 0 0" }}>{err}</p>}
          <button className="btn block" style={{ marginTop: 12 }} onClick={() => run({ balance_cents: aNum(monto) }, `✅ ${a.name}: ${soles(aNum(monto))}`)} disabled={busy}>{busy ? "Guardando…" : "Guardar saldo"}</button>
        </>
      )}
      {accion === "nombre" && (
        <>
          <label className="lbl" style={{ display: "block" }}>Nombre</label>
          <input className="field" value={nombre} onChange={(e) => setNombre(e.target.value)} maxLength={60} autoFocus />
          <p className="hint">Si tienes dos del mismo banco, ponles apellido: "BCP sueldo" y "BCP ahorro". Por WhatsApp dirás "almuerzo 18 con bcp sueldo".</p>
          {err && <p role="alert" style={{ color: "var(--bad)", fontSize: 13, margin: "10px 0 0" }}>{err}</p>}
          <button className="btn block" style={{ marginTop: 12 }} onClick={() => run({ name: nombre.trim() }, `Renombrada a ${nombre.trim()}.`)} disabled={busy || nombre.trim().length < 2}>Guardar nombre</button>
        </>
      )}
      {accion === "tipo" && (
        <>
          <label className="lbl" style={{ display: "block" }}>Tipo</label>
          <select className="field" value={tipo} onChange={(e) => { const t = e.target.value as Account["type"]; setTipo(t); if (t === "ahorro" || t === "inversion") setKind("guardar"); if (t === "credito") setKind("gastar"); }}>
            <option value="billetera">Billetera (Yape, Plin)</option><option value="debito">Débito</option><option value="efectivo">Efectivo</option>
            <option value="ahorro">Ahorro</option><option value="inversion">Inversión</option><option value="credito">Tarjeta de crédito</option>
          </select>
          <label className="lbl" style={{ display: "block", marginTop: 10 }}>Propósito</label>
          <div className="seg" role="radiogroup" style={{ width: "100%" }}>
            <button role="radio" aria-checked={kind === "gastar"} aria-pressed={kind === "gastar"} onClick={() => setKind("gastar")} style={{ flex: 1 }}>💸 Para gastar</button>
            <button role="radio" aria-checked={kind === "guardar"} aria-pressed={kind === "guardar"} onClick={() => setKind("guardar")} style={{ flex: 1 }} disabled={tipo === "credito"}>🏦 Para guardar</button>
          </div>
          <p className="hint">"Para gastar" suma a tu Disponible; "para guardar" a tu Ahorrado y no cuenta para la meta diaria.</p>
          {err && <p role="alert" style={{ color: "var(--bad)", fontSize: 13, margin: "10px 0 0" }}>{err}</p>}
          <button className="btn block" style={{ marginTop: 12 }} onClick={() => run({ type: tipo, kind }, `${a.name}: ${TIPO[tipo]} · para ${kind}.`)} disabled={busy}>Guardar</button>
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

function NuevaCuenta({ open, all, onClose, onDone }: { open: boolean; all: Cuenta[]; onClose: () => void; onDone: (m: string) => void }) {
  const cat = useQuery(() => apiCuentas.catalogo(), []);
  const [pick, setPick] = useState<CatalogoItem | "otra" | null>(null);
  const [nombre, setNombre] = useState("");
  const [banco, setBanco] = useState("");
  const [tipo, setTipo] = useState<Account["type"]>("debito");
  const [monto, setMonto] = useState("");
  const [madre, setMadre] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { if (open) { setPick(null); setNombre(""); setBanco(""); setTipo("debito"); setMonto(""); setMadre(""); setErr(null); } }, [open]);
  const tengo = new Set(all.filter((a) => a.is_active).map((a) => a.name.toLowerCase()));
  const candidatas = all.filter((x) => x.is_active && !x.linked_to && x.type !== "credito");
  const item = pick && pick !== "otra" ? pick : null;
  const tipoFinal = item ? item.type : tipo;
  const nombreFinal = (nombre.trim() || item?.name || "").trim();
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
    setBusy(true); setErr(null);
    try {
      const a = await apiCuentas.crearCuenta({ key: item?.key, name: nombreFinal, bank: item ? item.bank : banco || null, type: item ? undefined : tipo, kind: item ? undefined : tipo === "ahorro" || tipo === "inversion" ? "guardar" : "gastar", opening_balance_cents: madre ? 0 : tipoFinal === "credito" ? -aNum(monto) : aNum(monto), linked_to: madre || null });
      onDone(`✅ Creé ${a.name}${a.linked_name ? ` ligada a ${a.linked_name}` : ""}.`);
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }
  return (
    <Sheet open={open} onClose={onClose} title="Agregar cuenta">
      <div className="lbl" style={{ marginBottom: 6 }}>¿Cuál?</div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(150px, 1fr))", gap: 6 }}>
        {(cat.data?.items ?? []).map((c) => (
          <button key={c.key} onClick={() => { setPick(c); setNombre(""); }} aria-pressed={item?.key === c.key} className="tile" style={{ display: "flex", gap: 8, alignItems: "center", textAlign: "left", background: item?.key === c.key ? "var(--teal-s)" : "var(--panel)", borderColor: item?.key === c.key ? "var(--teal)" : "var(--line)", opacity: tengo.has(c.name.toLowerCase()) ? .55 : 1 }}>
            <BankBadge account={c} size={28} /><span style={{ fontSize: 13, fontWeight: 600, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{c.name}</span>
          </button>
        ))}
        <button onClick={() => setPick("otra")} aria-pressed={pick === "otra"} className="tile" style={{ display: "flex", gap: 8, alignItems: "center", textAlign: "left", background: pick === "otra" ? "var(--teal-s)" : "var(--panel)", borderColor: pick === "otra" ? "var(--teal)" : "var(--line)" }}>
          <BankBadge account={{ name: nombre || "Otra" }} size={28} /><span style={{ fontSize: 13, fontWeight: 600 }}>Otra…</span>
        </button>
      </div>
      {pick && (
        <>
          <label className="lbl" style={{ display: "block", marginTop: 12 }}>Nombre{item ? " (puedes cambiarlo)" : ""}</label>
          <input className="field" value={nombre} onChange={(e) => setNombre(e.target.value)} placeholder={item ? item.name : "Ej. Caja Arequipa, Banco de la Nación"} maxLength={60} />
          {dup && <small style={{ color: "var(--bad)" }}>Ya tienes "{nombreFinal}". Si es otra cuenta del mismo banco, ponle apellido: "{nombreFinal} sueldo".</small>}
          {pick === "otra" && (
            <>
              <label className="lbl" style={{ display: "block", marginTop: 10 }}>Banco o entidad (opcional)</label>
              <input className="field" value={banco} onChange={(e) => setBanco(e.target.value)} placeholder="Ej. Caja Arequipa" maxLength={40} />
              <label className="lbl" style={{ display: "block", marginTop: 10 }}>Tipo</label>
              <select className="field" value={tipo} onChange={(e) => setTipo(e.target.value as Account["type"])}>
                <option value="billetera">Billetera (Yape, Plin, Tunki)</option><option value="debito">Débito</option><option value="efectivo">Efectivo</option>
                <option value="ahorro">Ahorro (para guardar)</option><option value="inversion">Inversión (para guardar)</option><option value="credito">Tarjeta de crédito</option>
              </select>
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
              <label className="lbl" style={{ display: "block", marginTop: 10 }}>{tipoFinal === "credito" ? "Deuda actual (S/.)" : "Saldo de hoy (S/.)"}</label>
              <input className="field" inputMode="decimal" value={monto} onChange={(e) => setMonto(e.target.value)} placeholder="0" />
            </>
          )}
          {err && <p role="alert" style={{ color: "var(--bad)", fontSize: 13, margin: "10px 0 0" }}>{err}</p>}
          <button className="btn block" style={{ marginTop: 12 }} onClick={crear} disabled={busy || dup}>{busy ? "Creando…" : "Crear cuenta"}</button>
        </>
      )}
    </Sheet>
  );
}
