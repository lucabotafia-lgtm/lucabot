"use client";
// Inversiones: cuánto valen, cuánto pusiste y cuánto ganaste, mes a mes. En PC el detalle se abre a la derecha.
import { Icono } from "@/components/Icono";
import { moneda, sym, symDe } from "@/lib/moneda";
import { useCallback, useEffect, useState } from "react";
import { apiInversiones, type InvKind, type InvMonth, type InvMove, type Inversion, type Portafolio } from "@/lib/api.inversiones";
import { apiCuentas, type Cuenta } from "@/lib/api.cuentas";
import { capitalizar, dolares, fechaCorta, num, soles, numEje } from "@/lib/format";
import { useQuery } from "@/components/useQuery";
import { Bars } from "@/components/charts";
import { BankBadge } from "@/components/BankBadge";
import { Sheet } from "@/components/Sheet";
import { Empty, ErrorCard, PageTitle, SkCard, Toast, useIsPC, useToast } from "@/components/ui";

const TIPOS: [InvKind, string, string, string][] = [["fondo", "🏦", "Fondo mutuo", "Fondo mutuo BCP"], ["accion", "📊", "Acciones o ETF", "ETF S&P 500"], ["deposito", "🔒", "Depósito a plazo", "Plazo fijo Caja Arequipa"], ["cripto", "🪙", "Cripto", "Bitcoin"], ["otro", "📈", "Otra", "AFP voluntaria"]];
const plata = (c: number, cur: string) => (cur === "USD" ? `${c < 0 ? "−" : ""}${dolares(c)}` : soles(c));
const ganancia = (c: number, cur: string) => `${c < 0 ? "−" : "+"}${plata(Math.abs(c), cur)}`;
const porc = (p: number | null) => (p === null ? "" : `${p > 0 ? "+" : p < 0 ? "−" : ""}${Math.abs(p)} %`);
const tono = (c: number) => (c < 0 ? "var(--bad)" : c > 0 ? "var(--ok)" : "var(--muted)");
const aNum = (s: string) => Math.round((Number(s.replace(/,/g, "")) || 0) * 100);
const hoy = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

export default function Inversiones() {
  const q = useQuery(() => apiInversiones.ver(), []);
  const cuentas = useQuery(() => apiCuentas.cuentas(), []);
  const pc = useIsPC();
  const [abierta, setAbierta] = useState<string | null>(null);
  const [nueva, setNueva] = useState(false);
  const [mov, setMov] = useState<{ inv: Inversion; type: InvMove["type"] } | null>(null);
  const [edit, setEdit] = useState<Inversion | null>(null);
  const [toast, show] = useToast();
  useEffect(() => {
    const leer = () => setAbierta(window.location.hash.slice(1) || null);
    leer(); window.addEventListener("hashchange", leer);
    return () => window.removeEventListener("hashchange", leer);
  }, []);
  const cerrar = () => { history.replaceState(null, "", window.location.pathname); setAbierta(null); };
  const cerrarNueva = useCallback(() => setNueva(false), []), cerrarMov = useCallback(() => setMov(null), []), cerrarEdit = useCallback(() => setEdit(null), []);
  const p = q.data;
  const listo = (n: Portafolio, m: string) => { q.setData(() => n); setNueva(false); setMov(null); setEdit(null); show(m); void cuentas.refetch(); };
  const fuentes = (cuentas.data?.items ?? []).filter((a) => a.is_active && a.type !== "credito" && !a.linked_to && !a.is_cts && !a.pocket_of);

  if (q.error) return <div className="fade-up"><PageTitle>Inversiones</PageTitle><ErrorCard msg={q.error} retry={q.refetch} /></div>;
  if (!p) return <div className="fade-up"><PageTitle>Inversiones</PageTitle><SkCard lines={5} tall /></div>;
  const sel = p.items.find((i) => i.id === abierta) ?? p.closed.find((i) => i.id === abierta) ?? null;
  const detalle = sel && <Detalle i={sel} onMov={(type) => setMov({ inv: sel, type })} onEdit={() => setEdit(sel)} onBorrar={async (m) => { try { listo(await apiInversiones.borrarMov(sel.id, m.id), "Borrado."); } catch (e) { show((e as Error).message); } }} />;
  const lista = (
    <div style={{ display: "grid", gap: 10 }}>
      {p.items.length === 0 ? (
        <Empty icono="inversiones" title="Todavía no tienes inversiones" example="Un fondo mutuo, un plazo fijo, acciones o cripto. Pones cuánto invertiste y, cuando cambie, cuánto vale: LucaBot te dice cuánto ganaste cada mes." action={<button className="btn" onClick={() => setNueva(true)}>+ Agregar</button>} />
      ) : (
        <>
          <div className="hero">
            <div style={{ fontSize: 12, opacity: .9 }}>Valen hoy</div>
            <div className="kpi tnum" style={{ fontSize: 30 }}>{soles(p.value_cents)}</div>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 10, flexWrap: "wrap", fontSize: 13, marginTop: 6 }}>
              <span>Pusiste {soles(p.contributed_cents)} · <b>{ganancia(p.gain_cents, "PEN")}{p.gain_pct !== null ? ` (${porc(p.gain_pct)})` : ""}</b></span>
              <span>{capitalizar(p.month_label.split(" ")[0] ?? "")}: <b>{ganancia(p.month_gain_cents, "PEN")}{p.month_pct !== null ? ` (${porc(p.month_pct)})` : ""}</b></span>
            </div>
          </div>
          <div style={{ display: "grid", gap: 8 }}>
            {p.items.map((i) => <Fila key={i.id} i={i} on={sel?.id === i.id} onClick={() => { window.location.hash = i.id; if (!pc) window.scrollTo(0, 0); }} />)}
          </div>
          <button className="btn block" onClick={() => setNueva(true)}>+ Agregar</button>
          <Evolucion months={p.months} cur="PEN" />
        </>
      )}
      {p.closed.length > 0 && <div className="card"><div className="lbl" style={{ marginBottom: 4 }}>Cerradas</div>{p.closed.map((i) => <button key={i.id} className="row bl-fila" onClick={() => { window.location.hash = i.id; }}><span>{i.emoji} {i.name}</span><b style={{ color: tono(i.gain_cents) }}>{ganancia(i.gain_cents, i.currency)}</b></button>)}</div>}
    </div>
  );
  return (
    <div className="fade-up">
      {!pc && sel ? <button onClick={cerrar} style={{ background: "none", border: 0, padding: "0 0 12px", color: "var(--fg)", font: "700 22px var(--display)" }}>‹ Inversiones</button> : <PageTitle>Inversiones</PageTitle>}
      {pc && (p.items.length > 0 || p.closed.length > 0) ? (
        <div className="bl-dos">{lista}<div>{detalle ?? <div className="card muted" style={{ minHeight: 260, display: "flex", alignItems: "center", justifyContent: "center", textAlign: "center" }}>Toca una inversión<br />para ver cómo le fue mes a mes</div>}</div></div>
      ) : detalle || lista}
      <Nueva open={nueva} fuentes={fuentes} onClose={cerrarNueva} onDone={listo} />
      <Mover m={mov} fuentes={fuentes} onClose={cerrarMov} onDone={listo} />
      <Editar i={edit} onClose={cerrarEdit} onDone={(n, m, fuera) => { listo(n, m); if (fuera) cerrar(); }} />
      <Toast msg={toast} />
    </div>
  );
}

function Fila({ i, on, onClick }: { i: Inversion; on: boolean; onClick: () => void }) {
  const vieja = (i.stale_days ?? 0) >= 28;
  return (
    <button className="card" onClick={onClick} aria-current={on ? "true" : undefined} style={{ width: "100%", textAlign: "left", color: "var(--fg)", font: "inherit", cursor: "pointer", outline: on ? "2px solid var(--teal)" : undefined }}>
      <span className="row" style={{ border: 0, padding: 0, alignItems: "flex-start" }}>
        <span style={{ minWidth: 0 }}>{i.emoji} <b>{i.name}</b><br /><small className="muted">{i.kind_label} · pusiste {plata(i.contributed_cents, i.currency)}</small>{vieja && <><br /><small style={{ color: "var(--warn-t)" }}>Valor de hace {i.stale_days} días</small></>}</span>
        <span style={{ textAlign: "right", flex: "none" }}><b className="tnum">{plata(i.value_cents, i.currency)}</b><br /><small className="tnum" style={{ color: tono(i.gain_cents), fontWeight: 600 }}>{ganancia(i.gain_cents, i.currency)}{i.gain_pct !== null ? ` · ${porc(i.gain_pct)}` : ""}</small></span>
      </span>
    </button>
  );
}

function Evolucion({ months, cur }: { months: InvMonth[]; cur: string }) {
  if (months.length < 2) return <p className="hint" style={{ margin: 0 }}>El gráfico mes a mes aparece desde el segundo mes.</p>;
  const xs = months.slice(-12);
  return (
    <div className="card">
      <div className="lbl" style={{ marginBottom: 4 }}>Cómo han crecido</div>
      <Bars bars={xs.map((m, i) => ({ label: m.label, value: m.value_cents, today: i === xs.length - 1 }))} h={180} fmt={(v) => numEje(Math.round(v / 100) * 100)} unit={cur === "USD" ? "US$" : sym()} legend={[{ color: "var(--teal)", text: "valor" }]} overlay={{ pts: xs.map((m) => Math.max(0, m.contributed_cents)), color: "var(--purple)", label: "lo que pusiste" }} />
    </div>
  );
}

function Detalle({ i, onMov, onEdit, onBorrar }: { i: Inversion; onMov: (t: InvMove["type"]) => void; onEdit: () => void; onBorrar: (m: InvMove) => void }) {
  const [todos, setTodos] = useState(false);
  const [quitar, setQuitar] = useState<string | null>(null);
  const meses = [...i.months].reverse();
  const movs = todos ? i.moves : i.moves.slice(0, 5);
  const NOMBRE = { aporte: "Aporte", retiro: "Retiro", valor: "Valía" } as const;
  return (
    <div style={{ display: "grid", gap: 10 }}>
      <div className="card">
        <div className="row" style={{ border: 0, padding: 0, alignItems: "flex-start" }}>
          <span><span className="lbl">{i.emoji} {i.name}</span><div className="kpi tnum" style={{ fontSize: 28 }}>{plata(i.value_cents, i.currency)}</div><small className="muted">{i.currency === "USD" ? `≈ ${soles(i.value_home_cents)} · ` : ""}{i.value_date ? `valor del ${fechaCorta(i.value_date)}` : ""}</small></span>
          <button className="btn sm ghost" onClick={onEdit}>Editar</button>
        </div>
        <div className="rp-grid3" style={{ marginTop: 10 }}>
          <div className="tile"><small>Pusiste</small><b>{plata(i.contributed_cents, i.currency)}</b></div>
          <div className="tile"><small>Ganancia</small><b style={{ color: tono(i.gain_cents) }}>{ganancia(i.gain_cents, i.currency)}</b></div>
          <div className="tile"><small>Rendimiento</small><b style={{ color: tono(i.gain_cents) }}>{porc(i.gain_pct) || "—"}</b></div>
        </div>
        {i.withdrawn_cents > 0 && <p className="hint">Ya retiraste {plata(i.withdrawn_cents, i.currency)}; está contado en la ganancia.</p>}
        {i.monthly_cents ? <p className="hint">Te propusiste aportar {plata(i.monthly_cents, i.currency)} el {i.monthly_day} de cada mes. Ese día te aviso.</p> : null}
        {i.is_active && <>
          <button className="btn block" style={{ marginTop: 10 }} onClick={() => onMov("valor")}>Actualizar valor</button>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginTop: 8 }}><button className="btn ghost" onClick={() => onMov("aporte")}>+ Aportar</button><button className="btn ghost" onClick={() => onMov("retiro")}>− Retirar</button></div>
        </>}
      </div>
      <Evolucion months={i.months} cur={i.currency} />
      <div className="card">
        <div className="lbl" style={{ marginBottom: 6 }}>Mes a mes</div>
        <div style={{ overflowX: "auto" }}>
          <table className="mt" style={{ width: "100%", fontSize: 13 }}><thead><tr><th style={{ textAlign: "left" }}>Mes</th><th style={{ textAlign: "right" }}>Valía</th><th style={{ textAlign: "right" }}>Aportes</th><th style={{ textAlign: "right" }}>Ganancia</th></tr></thead>
            <tbody>{meses.map((m) => <tr key={m.month}><td>{m.label} {m.month.slice(2, 4)}</td><td className="tnum" style={{ textAlign: "right" }}>{plata(m.value_cents, i.currency)}</td><td className="tnum" style={{ textAlign: "right" }}>{m.net_flow_cents ? plata(m.net_flow_cents, i.currency) : "—"}</td><td className="tnum" style={{ textAlign: "right", color: tono(m.gain_cents), fontWeight: 600 }}>{m.gain_cents ? <>{ganancia(m.gain_cents, i.currency)}<br /><small>{porc(m.pct)}</small></> : "—"}</td></tr>)}</tbody></table>
        </div>
        <p className="hint">La ganancia de un mes sale cuando actualizas el valor en ese mes.</p>
      </div>
      <div className="card">
        <div className="lbl" style={{ marginBottom: 4 }}>Movimientos</div>
        {movs.map((m) => (
          <div className="row" key={m.id}>
            <span>{NOMBRE[m.type]}<br /><small className="muted">{fechaCorta(m.date)}{m.account_name ? ` · ${m.type === "aporte" ? "salió de" : "entró a"} ${m.account_name}` : ""}</small></span>
            <span style={{ display: "flex", alignItems: "center", gap: 8 }}><b className="tnum">{m.type === "retiro" ? "−" : m.type === "aporte" ? "+" : ""}{plata(m.amount_cents, i.currency)}</b>
              {i.moves.length > 1 && (quitar === m.id ? <button className="btn sm" style={{ background: "var(--bad)" }} onClick={() => { setQuitar(null); onBorrar(m); }}>¿Borrar?</button> : <button aria-label={`Borrar ${NOMBRE[m.type]} del ${fechaCorta(m.date)}`} onClick={() => setQuitar(m.id)} style={{ background: "none", border: 0, color: "var(--muted)", minWidth: 32, minHeight: 32 }}><Icono n="cerrar" size={16} /></button>)}</span>
          </div>
        ))}
        {i.moves.length > 5 && <button className="link" style={{ background: "none", border: 0, padding: "8px 0" }} onClick={() => setTodos(!todos)}>{todos ? "Ver menos" : `Ver los ${i.moves.length}`}</button>}
      </div>
    </div>
  );
}

function Fuente({ fuentes, value, onChange, retiro = false }: { fuentes: Cuenta[]; value: string; onChange: (v: string) => void; retiro?: boolean }) {
  return (
    <>
      <div className="lbl" style={{ margin: "12px 0 6px" }}>{retiro ? "¿A qué cuenta entró?" : "¿De qué cuenta sale?"}</div>
      <div className="chips">
        <button aria-pressed={value === ""} onClick={() => onChange("")}>Ninguna, solo anotar</button>
        {fuentes.map((a) => <button key={a.id} aria-pressed={value === a.id} onClick={() => onChange(a.id)} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}><BankBadge account={a} size={24} /> {a.name}</button>)}
      </div>
      <p className="hint">{value ? (retiro ? "Suma al saldo de esa cuenta." : "Baja el saldo de esa cuenta. Cuenta como ahorro, no como gasto.") : "No mueve ninguna cuenta. Sirve si esa plata ya no estaba en LucaBot."}</p>
    </>
  );
}
const Error = ({ e }: { e: string | null }) => (e ? <p role="alert" style={{ color: "var(--bad)", fontSize: 13, margin: "10px 0 0" }}>{e}</p> : null);

function Nueva({ open, fuentes, onClose, onDone }: { open: boolean; fuentes: Cuenta[]; onClose: () => void; onDone: (p: Portafolio, m: string) => void }) {
  const [kind, setKind] = useState<InvKind>("fondo");
  const [name, setName] = useState(""); const [cur, setCur] = useState<"PEN" | "USD">("PEN");
  const [puse, setPuse] = useState(""); const [vale, setVale] = useState(""); const [fecha, setFecha] = useState(hoy()); const [cta, setCta] = useState("");
  const [mensual, setMensual] = useState(""); const [dia, setDia] = useState("2");
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null);
  useEffect(() => { if (open) { setKind("fondo"); setName(""); setCur("PEN"); setPuse(""); setVale(""); setFecha(hoy()); setCta(""); setMensual(""); setDia("2"); setErr(null); } }, [open]);
  const t = TIPOS.find((x) => x[0] === kind)!; const s = cur === "USD" ? "US$" : sym();
  async function guardar() {
    setBusy(true); setErr(null);
    try {
      const nombre = name.trim() || t[2];
      const r = await apiInversiones.crear({ name: nombre, kind, currency: cur, invested_cents: aNum(puse), value_cents: vale.trim() ? aNum(vale) : null, date: fecha, account_id: cta || null, monthly_cents: aNum(mensual) || null, monthly_day: aNum(mensual) ? Math.min(31, Math.max(1, Number(dia) || 2)) : null });
      onDone(r.portafolio, `✅ ${nombre} agregada`);
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }
  return (
    <Sheet open={open} onClose={onClose} title="Nueva inversión">
      <div className="chips">{TIPOS.map(([k, e, l]) => <button key={k} aria-pressed={kind === k} onClick={() => setKind(k)}>{e} {l}</button>)}</div>
      <label className="lbl" htmlFor="inv-n" style={{ display: "block", margin: "12px 0 4px" }}>Nombre</label>
      <input id="inv-n" className="field" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder={`Ej.: ${t[3]}`} />
      <div className="lbl" style={{ margin: "12px 0 6px" }}>Moneda</div>
      <div className="seg"><button aria-pressed={cur === "PEN"} onClick={() => setCur("PEN")}>{sym()} {moneda().plural}</button>{moneda().code !== "USD" && <button aria-pressed={cur === "USD"} onClick={() => setCur("USD")}>US$ dólares</button>}</div>
      <div style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) minmax(0,1fr)", gap: 8, marginTop: 12 }}>
        <div><label className="lbl" htmlFor="inv-p">Cuánto pusiste ({s})</label><input id="inv-p" className="field" inputMode="decimal" value={puse} onChange={(e) => setPuse(e.target.value)} placeholder="1,000" /></div>
        <div><label className="lbl" htmlFor="inv-f">Cuándo</label><input id="inv-f" className="field" type="date" max={hoy()} value={fecha} onChange={(e) => setFecha(e.target.value)} /></div>
      </div>
      <label className="lbl" htmlFor="inv-v" style={{ display: "block", margin: "12px 0 4px" }}>Cuánto vale hoy ({s}, opcional)</label>
      <input id="inv-v" className="field" inputMode="decimal" value={vale} onChange={(e) => setVale(e.target.value)} placeholder="Igual a lo que pusiste" />
      <Fuente fuentes={fuentes} value={cta} onChange={setCta} />
      <div style={{ display: "grid", gridTemplateColumns: "minmax(0,1.6fr) minmax(0,1fr)", gap: 8, marginTop: 12 }}>
        <div><label className="lbl" htmlFor="inv-m">Aporte mensual ({s}, opcional)</label><input id="inv-m" className="field" inputMode="decimal" value={mensual} onChange={(e) => setMensual(e.target.value)} placeholder="200" /></div>
        <div><label className="lbl" htmlFor="inv-d">Día</label><input id="inv-d" className="field" inputMode="numeric" value={dia} onChange={(e) => setDia(e.target.value.replace(/\D/g, "").slice(0, 2))} /></div>
      </div>
      <p className="hint">Es un recordatorio por WhatsApp: LucaBot no mueve plata de tu banco.</p>
      <Error e={err} />
      <button className="btn block" style={{ marginTop: 10 }} disabled={busy || aNum(puse) <= 0} onClick={() => void guardar()}>{busy ? "Guardando…" : "Guardar"}</button>
    </Sheet>
  );
}

function Mover({ m, fuentes, onClose, onDone }: { m: { inv: Inversion; type: InvMove["type"] } | null; fuentes: Cuenta[]; onClose: () => void; onDone: (p: Portafolio, m: string) => void }) {
  const [monto, setMonto] = useState(""); const [fecha, setFecha] = useState(hoy()); const [cta, setCta] = useState("");
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null);
  useEffect(() => { if (m) { setMonto(m.type === "aporte" && m.inv.monthly_cents ? String(m.inv.monthly_cents / 100) : ""); setFecha(hoy()); setCta(m.type === "valor" ? "" : fuentes.find((a) => a.is_main)?.id ?? ""); setErr(null); } // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [m]);
  if (!m) return null;
  const { inv, type } = m; const c = aNum(monto); const dif = c - inv.value_cents;
  async function guardar() {
    setBusy(true); setErr(null);
    try { onDone(await apiInversiones.mover(inv.id, { type, amount_cents: c, date: fecha, account_id: type === "valor" ? null : cta || null }), type === "valor" ? "✅ Valor actualizado" : type === "aporte" ? "✅ Aporte anotado" : "✅ Retiro anotado"); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }
  return (
    <Sheet open onClose={onClose} title={type === "valor" ? `¿Cuánto vale ${inv.name}?` : type === "aporte" ? `Aportar a ${inv.name}` : `Retirar de ${inv.name}`}>
      <label className="lbl" htmlFor="mv-m">{type === "valor" ? "Vale en total" : "Monto"} ({symDe(inv.currency)})</label>
      <input id="mv-m" className="field" inputMode="decimal" value={monto} onChange={(e) => setMonto(e.target.value)} placeholder={String(Math.round(inv.value_cents / 100))} />
      {type === "valor" && <p className="hint">Mira el saldo total en la app de tu banco o bróker. Antes: {plata(inv.value_cents, inv.currency)}.{c > 0 && dif !== 0 ? <b style={{ color: tono(dif) }}> {ganancia(dif, inv.currency)}</b> : null}</p>}
      <label className="lbl" htmlFor="mv-f" style={{ display: "block", margin: "12px 0 4px" }}>Fecha</label>
      <input id="mv-f" className="field" type="date" max={hoy()} value={fecha} onChange={(e) => setFecha(e.target.value)} />
      {type !== "valor" && <Fuente fuentes={fuentes} value={cta} onChange={setCta} retiro={type === "retiro"} />}
      <Error e={err} />
      <button className="btn block" style={{ marginTop: 12 }} disabled={busy || (type === "valor" ? monto.trim() === "" : c <= 0)} onClick={() => void guardar()}>{busy ? "Guardando…" : "Guardar"}</button>
    </Sheet>
  );
}

function Editar({ i, onClose, onDone }: { i: Inversion | null; onClose: () => void; onDone: (p: Portafolio, m: string, fuera?: boolean) => void }) {
  const [name, setName] = useState(""); const [kind, setKind] = useState<InvKind>("otro"); const [mensual, setMensual] = useState(""); const [dia, setDia] = useState("2");
  const [seguro, setSeguro] = useState(false); const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null);
  useEffect(() => { if (i) { setName(i.name); setKind(i.kind); setMensual(i.monthly_cents ? String(i.monthly_cents / 100) : ""); setDia(String(i.monthly_day ?? 2)); setSeguro(false); setErr(null); } }, [i]);
  if (!i) return null;
  const run = async (f: () => Promise<Portafolio>, m: string, fuera = false) => { setBusy(true); setErr(null); try { onDone(await f(), m, fuera); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); } };
  const movio = i.moves.some((m) => m.tx_id);
  return (
    <Sheet open onClose={onClose} title="Editar inversión">
      <label className="lbl" htmlFor="ie-n">Nombre</label>
      <input id="ie-n" className="field" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
      <div className="lbl" style={{ margin: "12px 0 6px" }}>Tipo</div>
      <div className="chips">{TIPOS.map(([k, e, l]) => <button key={k} aria-pressed={kind === k} onClick={() => setKind(k)}>{e} {l}</button>)}</div>
      <div style={{ display: "grid", gridTemplateColumns: "minmax(0,1.6fr) minmax(0,1fr)", gap: 8, marginTop: 12 }}>
        <div><label className="lbl" htmlFor="ie-m">Aporte mensual (vacío = sin aviso)</label><input id="ie-m" className="field" inputMode="decimal" value={mensual} onChange={(e) => setMensual(e.target.value)} /></div>
        <div><label className="lbl" htmlFor="ie-d">Día</label><input id="ie-d" className="field" inputMode="numeric" value={dia} onChange={(e) => setDia(e.target.value.replace(/\D/g, "").slice(0, 2))} /></div>
      </div>
      <Error e={err} />
      <button className="btn block" style={{ marginTop: 12 }} disabled={busy || !name.trim()} onClick={() => void run(() => apiInversiones.editar(i.id, { name: name.trim(), kind, monthly_cents: aNum(mensual) || null, monthly_day: aNum(mensual) ? Math.min(31, Math.max(1, Number(dia) || 2)) : null }), "✅ Guardado")}>Guardar</button>
      <button className="btn block ghost" style={{ marginTop: 8 }} disabled={busy} onClick={() => void run(() => apiInversiones.editar(i.id, { is_active: !i.is_active }), i.is_active ? "Pasó a Cerradas" : "Reabierta", true)}>{i.is_active ? "Ya la cerré" : "Reabrir"}</button>
      {i.is_active && <p className="hint">Deja de sumar a tu patrimonio y su historial se conserva.{i.value_cents > 0 ? " Si te devolvieron la plata, anota primero el retiro." : ""}</p>}
      <button className="btn block ghost" style={{ marginTop: 4, color: "var(--bad)", borderColor: "var(--bad)" }} disabled={busy} onClick={() => (seguro ? void run(() => apiInversiones.borrar(i.id), "Borrada", true) : setSeguro(true))}>{seguro ? "Sí, borrar todo" : "Borrar, fue un error"}</button>
      {seguro && <p className="hint">Se borra con todo su historial{movio ? ", y lo que movió en tus cuentas vuelve a como estaba" : ""}. No se puede deshacer.</p>}
    </Sheet>
  );
}
