"use client";
// Mi billetera (W1): tus tarjetas una debajo de otra; adentro, sus cuentas. En PC la tarjeta se abre a la derecha.
import { PagosFijosDe } from "@/components/PagosFijosDe";
import { Icono } from "@/components/Icono";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { apiBilletera, type Tarjeta } from "@/lib/api.billetera";
import { apiCuentas, type Cuenta } from "@/lib/api.cuentas";
import { fechaCorta, soles } from "@/lib/format";
import { useQuery } from "@/components/useQuery";
import { bankStyle } from "@/components/BankBadge";
import { ModoCuentas } from "@/components/ModoCuentas";
import { Empty, ErrorCard, PageTitle, SkCard, Toast, useIsPC, useToast } from "@/components/ui";
import { Agregar, EditarCuenta, plata, type Que } from "./Hojas";

/** Fondo de cada tarjeta: el color de su banco (a la izquierda calza con el fondo del logo). El crédito se va a negro; la de BBVA es negra. */
const FONDO: Record<string, [debito: string, credito: string]> = {
  bbva: ["#001491", "linear-gradient(120deg, #111, #2B2F36)"],
  bcp: ["#00337F", "linear-gradient(100deg, #00337F 45%, #0B1220)"],
  interbank: ["linear-gradient(100deg, #00BF45 45%, #00713A 78%)", "linear-gradient(100deg, #00BF45 40%, #06301C 78%)"],
  scotiabank: ["#ED3729", "linear-gradient(100deg, #ED3729 45%, #5E0D10 85%)"],
  yape: ["#751A94", "#751A94"],
  plin: ["linear-gradient(100deg, #05A3A4 12%, #0A6F8F 40%)", "#0A6F8F"],
};
/** Logo ancho para la tarjeta (siempre el de fondo de color, en claro y en oscuro) y su alto en px. */
const LOGO: Record<string, [src: string, alto: number]> = { bbva: ["/bancos/bbva-tarjeta.png", 17], bcp: ["/bancos/bcp-tarjeta.png", 19], interbank: ["/bancos/interbank-tarjeta.svg", 22], scotiabank: ["/bancos/scotiabank-tarjeta.png", 17] };
const marca = (c: Tarjeta) => bankStyle({ name: c.title, bank: c.bank, type: c.kind }).logo ?? null;
function colorDe(c: Tarjeta): string {
  const m = marca(c);
  if (m) return FONDO[m]![c.kind === "credito" ? 1 : 0];
  if (c.kind === "credito") return "#2B2F36";
  if (c.kind === "efectivo") return "#5A6572";
  if (c.kind === "ahorro") return "#4A3F86";
  return "#4B5B8C";
}
/** El nombre sin el banco, que ya lo dice el logo: "BBVA débito" → "Débito". */
function sinBanco(c: Tarjeta, m: string): string {
  const t = c.title.replace(new RegExp(`\\b${m}\\b`, "i"), "").replace(/\s+/g, " ").trim();
  return t ? t[0]!.toUpperCase() + t.slice(1) : "";
}
const saldo = (c: Tarjeta) => (c.credit ? (c.credit.debt_cents > 0 ? `debes ${soles(c.credit.debt_cents)}` : "sin deuda") : soles(c.balance_cents));
const extra = (c: Tarjeta) => (c.credit ? ([c.credit.available_cents !== null ? `te quedan ${soles(Math.max(0, c.credit.available_cents))}` : "", c.credit.due_cents > 0 && c.credit.pay_date ? `paga el ${fechaCorta(c.credit.pay_date)}` : ""].filter(Boolean).join(" · ")) : [c.usd_cents ? `+ ${plata(c.usd_cents, "USD")}` : "", c.savings_cents ? `ahorro ${soles(c.savings_cents)}` : ""].filter(Boolean).join(" · "));
const SECCIONES: [Tarjeta["kind"], string][] = [["debito", "Tarjetas de débito"], ["credito", "Tarjetas de crédito"], ["billetera", "Yape y Plin"], ["ahorro", "Ahorro"], ["efectivo", "Efectivo"]];

function Plastico({ c, on = false, i = 0, onClick }: { c: Tarjeta; on?: boolean; i?: number; onClick?: () => void }) {
  const m = marca(c);
  const logo = m ? LOGO[m] : undefined;
  const nombre = m && logo ? sinBanco(c, m) : c.title;
  const cont = (
    <>
      <span style={{ minWidth: 0, display: "flex", gap: 9 }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {m && !logo && <img src={`/bancos/${m}-oscuro.png`} alt="" width={36} height={36} style={{ borderRadius: 9, flex: "none" }} />}
        <span style={{ minWidth: 0 }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {logo && <img className="bl-logo" src={logo[0]} alt={c.bank ?? c.title} style={{ height: logo[1] }} />}
          <b>{nombre}</b>{c.last4 ? <span style={{ opacity: .85 }}> ·{c.last4}</span> : null}{logo && (nombre || c.last4) ? <small> · {c.subtitle}</small> : <><br /><small>{c.subtitle}</small></>}
        </span>
      </span>
      <span style={{ textAlign: "right", flex: "none" }}><b className="tnum" style={{ whiteSpace: "nowrap" }}>{saldo(c)}</b><br /><small>{extra(c)}</small></span>
    </>
  );
  const style = { background: colorDe(c), marginTop: i ? -10 : 0 };
  return onClick ? <button className={`bl-card ${on ? "on" : ""}`} style={style} onClick={onClick} aria-current={on ? "true" : undefined}>{cont}</button> : <div className="bl-card" style={style}>{cont}</div>;
}

export default function MiBilletera() {
  const { data, loading, error, refetch } = useQuery(() => apiBilletera.ver(), []);
  const cuentas = useQuery(() => apiCuentas.cuentas(), []);
  const pc = useIsPC();
  const [abierta, setAbierta] = useState<string | null>(null);
  const [sel, setSel] = useState<Cuenta | null>(null);
  const [agregar, setAgregar] = useState<{ que: Que; bank: string | null } | "elegir" | null>(null);
  const [ordenar, setOrdenar] = useState(false);
  const [ajustes, setAjustes] = useState(false);
  const [verOcultas, setVerOcultas] = useState(false);
  const [toast, show] = useToast();
  // la tarjeta abierta va en la dirección (#id): el botón atrás del celular vuelve a la billetera
  useEffect(() => {
    const leer = () => setAbierta(window.location.hash.slice(1) || null);
    leer();
    window.addEventListener("hashchange", leer);
    return () => window.removeEventListener("hashchange", leer);
  }, []);
  const abrir = (c: Tarjeta) => { window.location.hash = c.accounts[0]!.id; if (!pc) window.scrollTo(0, 0); };
  const cerrar = useCallback(() => { history.replaceState(null, "", window.location.pathname); setAbierta(null); }, []);
  const cerrarSel = useCallback(() => setSel(null), []);
  const cerrarAgregar = useCallback(() => setAgregar(null), []);
  const listo = (m: string) => { show(m); setSel(null); setAgregar(null); void refetch(); void cuentas.refetch(); };

  const all = cuentas.data?.items ?? [];
  const cards = data?.cards ?? [];
  const card = abierta ? cards.find((c) => c.accounts.some((a) => a.id === abierta)) ?? null : null;
  async function mover(i: number, dir: -1 | 1) {
    const j = i + dir;
    if (j < 0 || j >= cards.length || cards[i]!.kind !== cards[j]!.kind) return;
    const xs = [...cards]; const t = xs[i]!; xs[i] = xs[j]!; xs[j] = t;
    try { await apiCuentas.reordenarCuentas(xs.flatMap((c) => c.accounts.map((a) => a.id))); void refetch(); } catch (e) { show((e as Error).message); }
  }
  async function ligarYape() {
    const y = cuentas.data?.yape; if (!y) return;
    try { await apiCuentas.editarCuenta(y.yape_id, { linked_to: y.bcp_id }); listo(`✅ Yape ligado a ${y.bcp_name}: un solo saldo.`); } catch (e) { show((e as Error).message); }
  }

  if (error) return <div className="fade-up"><PageTitle>Mi billetera</PageTitle><ErrorCard msg={error} retry={refetch} /></div>;
  if (loading && !data) return <div className="fade-up"><PageTitle>Mi billetera</PageTitle><SkCard lines={5} /></div>;

  const detalle = card && <Detalle c={card} onCuenta={setSel} onMsg={show} onAgregar={() => setAgregar({ que: "debito", bank: card.bank })} />;
  const lista = (
    <div>
      {data && cards.length > 0 && (
        <div className="card" style={{ marginBottom: 10 }}>
          <div className="row" style={{ border: 0, padding: 0, alignItems: "flex-start" }}>
            <span><small className="muted">Saldo disponible</small><br /><b className="kpi" style={{ fontSize: 24 }}>{soles(data.disponible_cents)}</b>{data.ahorrado_cents !== 0 && <><br /><small className="muted">Ahorrado {soles(data.ahorrado_cents)}</small></>}</span>
            {(data.usd_cents !== 0 || data.cts_cents !== 0) && <span style={{ textAlign: "right" }}><small className="muted">Aparte</small>{data.usd_cents !== 0 && <><br /><b className="tnum">{plata(data.usd_cents, "USD")}</b></>}{data.cts_cents !== 0 && <><br /><small className="muted">CTS {soles(data.cts_cents)}</small></>}</span>}
          </div>
          {(data.credit_available_cents !== null || data.credit_without_limit > 0) && (
            <div className="row" style={{ borderBottom: 0, borderTop: "1px solid var(--line)", padding: "10px 0 0", marginTop: 10 }}>
              <span><small className="muted">Crédito disponible</small><br /><small className="muted">prestado, no suma a tu saldo</small></span>
              {data.credit_available_cents !== null ? <b className="tnum" style={{ fontSize: 16 }}>{soles(data.credit_available_cents)}</b> : <Link href="/tarjetas" className="link">Poner tu línea ›</Link>}
            </div>
          )}
        </div>
      )}
      {cuentas.data?.yape && (
        <div className="card" style={{ background: "var(--teal-s)", border: 0, marginBottom: 10, padding: "10px 14px" }}>
          <div className="row" style={{ border: 0, padding: 0, flexWrap: "wrap" }}>
            <span><b>¿Tu Yape es tu {cuentas.data.yape.bcp_name}?</b><br /><small>Si es la misma plata, lígalos para no ver el saldo dos veces.</small></span>
            <button className="btn sm" onClick={() => void ligarYape()}>Ligarlo</button>
          </div>
        </div>
      )}
      {cards.length === 0 ? (
        <Empty icono="billetera" title="Tu billetera está vacía" example="Agrega tu primera tarjeta o cuenta: a mano o con una captura de tu banco." action={<button className="btn" onClick={() => setAgregar("elegir")}>+ Agregar</button>} />
      ) : (
        <>
          <div>
            {SECCIONES.map(([k, t]) => { const xs = cards.filter((c) => c.kind === k); return xs.length ? (
              <section key={k} style={{ marginBottom: 14 }}>
                <div className="lbl" style={{ marginBottom: 6 }}>{t}</div>
                {xs.map((c, n) => { const i = cards.indexOf(c); return ordenar ? (
              <div key={c.key} style={{ display: "flex", gap: 6, alignItems: "center", marginTop: n ? 6 : 0 }}>
                <div style={{ flex: 1, minWidth: 0 }}><Plastico c={c} /></div>
                <button className="btn sm ghost" aria-label={`Subir ${c.title}`} disabled={n === 0} onClick={() => void mover(i, -1)} style={{ padding: "4px 10px" }}>▲</button>
                <button className="btn sm ghost" aria-label={`Bajar ${c.title}`} disabled={n === xs.length - 1} onClick={() => void mover(i, 1)} style={{ padding: "4px 10px" }}>▼</button>
              </div>
            ) : <Plastico key={c.key} c={c} i={n} on={card?.key === c.key} onClick={() => abrir(c)} />; })}
              </section>
            ) : null; })}
          </div>
          <button className="btn block" style={{ marginTop: 10 }} onClick={() => setAgregar("elegir")}>+ Agregar</button>
        </>
      )}
      {(cards.length > 0 || (data?.hidden.length ?? 0) > 0) && (
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 12 }}>
          {cards.some((c, i) => i > 0 && cards[i - 1]!.kind === c.kind) && <button className="btn sm ghost" aria-pressed={ordenar} onClick={() => setOrdenar(!ordenar)}>{ordenar ? "✓ Listo" : "↕ Ordenar"}</button>}
          <button className="btn sm ghost" aria-expanded={ajustes} onClick={() => setAjustes(!ajustes)}><Icono n="configuracion" size={16} style={{ marginRight: 6 }} />Modo y tarjetas</button>
          {(data?.hidden.length ?? 0) > 0 && <button className="btn sm ghost" aria-expanded={verOcultas} onClick={() => setVerOcultas(!verOcultas)}>Ocultas ({data!.hidden.length})</button>}
        </div>
      )}
      {ajustes && <div style={{ marginTop: 10 }}><ModoCuentas cuentas={all} onMsg={show} /></div>}
      {verOcultas && <div className="card" style={{ marginTop: 10, padding: "4px 12px" }}>{data!.hidden.map((a) => <Fila key={a.id} a={a} onClick={() => setSel(a)} />)}</div>}
    </div>
  );

  return (
    <div className="fade-up">
      {!pc && card ? <button onClick={cerrar} style={{ background: "none", border: 0, padding: "0 0 12px", color: "var(--fg)", font: "700 22px var(--display)" }}>‹ Mi billetera</button> : <PageTitle>Mi billetera</PageTitle>}
      {pc && cards.length > 0 ? (
        <div className="bl-dos">
          {lista}
          <div>{detalle ?? <div className="card muted" style={{ minHeight: 260, display: "flex", alignItems: "center", justifyContent: "center", textAlign: "center" }}>Toca una tarjeta<br />para ver lo que tiene adentro</div>}</div>
        </div>
      ) : detalle || lista}
      <EditarCuenta a={sel} all={all} onClose={cerrarSel} onDone={listo} />
      <Agregar open={!!agregar} inicio={agregar === "elegir" ? null : agregar} all={all} onClose={cerrarAgregar} onDone={listo} />
      <Toast msg={toast} />
    </div>
  );
}

function Fila({ a, nota, onClick }: { a: Cuenta; nota?: string; onClick: () => void }) {
  const l4 = a.last4 && !a.name.includes(a.last4) ? `·${a.last4}` : "";
  const sub = [l4, nota, a.linked_name ? `mismo saldo que ${a.linked_name}` : "", a.pocket_of ? "apartado" : ""].filter(Boolean).join(" · ");
  return (
    <button className="row bl-fila" onClick={onClick} aria-label={`Editar ${a.name}`}>
      <span style={{ minWidth: 0 }}>{a.pocket_of ? "🐷 " : ""}{a.name}{a.is_main && <span className="chip c-ok" style={{ marginLeft: 6, fontSize: 10, padding: "1px 7px" }}>principal</span>}{sub && <><br /><small className="muted">{sub}</small></>}</span>
      <b className={`amt ${a.balance_cents < 0 ? "neg" : ""}`}>{a.type === "credito" && a.balance_cents < 0 ? `debes ${soles(-a.balance_cents)}` : plata(a.balance_cents, a.currency)}</b>
    </button>
  );
}

function Detalle({ c, onCuenta, onAgregar, onMsg }: { c: Tarjeta; onCuenta: (a: Cuenta) => void; onAgregar: () => void; onMsg: (m: string) => void }) {
  const [verCts, setVerCts] = useState(false);
  if (c.credit) {
    const k = c.credit;
    const uso = k.limit_cents ? Math.min(100, Math.round((k.debt_cents / k.limit_cents) * 100)) : 0;
    return (
      <div style={{ display: "grid", gap: 10 }}>
        <Plastico c={c} />
        <div className="card">
          <div className="row" style={{ border: 0, padding: 0 }}>
            <span><small className="muted">Debes en total</small><br /><b className={`kpi ${k.debt_cents ? "neg" : ""}`} style={{ fontSize: 24 }}>{soles(k.debt_cents)}</b></span>
            {k.limit_cents ? <span style={{ textAlign: "right" }}><small className="muted">Línea {soles(k.limit_cents)}</small><br /><b>te quedan {soles(k.available_cents ?? 0)}</b></span> : <Link href="/tarjetas" className="link">Poner línea ›</Link>}
          </div>
          {k.limit_cents ? <div className="bl-barra" role="img" aria-label={`Usaste ${uso} % de tu línea`}><i style={{ width: `${uso}%`, background: uso >= 80 ? "var(--bad)" : uso >= 50 ? "var(--warn)" : "var(--teal)" }} /></div> : null}
        </div>
        <div className="card" style={{ padding: "4px 14px" }}>
          <div className="row"><span>Corte</span><b>{k.cut_day ? `cada ${k.cut_day}` : <Link href="/tarjetas" className="link">Ponerlo ›</Link>}</b></div>
          <div className="row"><span>Pago<br /><small className="muted">sin intereses si pagas todo</small></span><span style={{ textAlign: "right" }}><b>{k.pay_date && k.due_cents > 0 ? fechaCorta(k.pay_date) : k.pay_day ? `cada ${k.pay_day}` : "sin fecha"}</b>{k.due_cents > 0 && <><br /><small className="muted">{soles(k.due_cents)}</small></>}</span></div>
        </div>
        {k.people.length > 1 && (
          <div className="card" style={{ padding: "10px 14px 4px" }}>
            <div className="lbl">Quién consumió</div>
            {k.people.map((p) => <div className="row" key={p.name}><span>{p.name}{!p.me && <><br /><small className="muted">adicional, usa tu misma línea</small></>}</span><b className="amt">{soles(p.amount_cents)}</b></div>)}
          </div>
        )}
        <PagosFijosDe ids={c.accounts.map((a) => a.id)} cuenta={c.accounts[0]?.id} onDone={onMsg} />
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}><Link href="/tarjetas" className="btn">Pagar</Link><Link href="/tarjetas" className="btn ghost">Cuotas y meses ›</Link></div>
        <button className="btn sm ghost" onClick={() => onCuenta(c.accounts[0]!)}>Editar u ocultar</button>
      </div>
    );
  }
  const deb = c.kind === "debito";
  const pen = c.accounts.filter((a) => a.currency === "PEN" && !a.is_cts && (!deb || a.kind === "gastar")), aho = deb ? c.accounts.filter((a) => a.currency === "PEN" && !a.is_cts && a.kind === "guardar") : [], usd = c.accounts.filter((a) => a.currency === "USD"), cts = c.accounts.filter((a) => a.is_cts && a.currency === "PEN");
  return (
    <div style={{ display: "grid", gap: 10 }}>
      <Plastico c={c} />
      {c.needs_main && <div className="card" style={{ background: "var(--teal-s)", border: 0, padding: "10px 14px", fontSize: 13 }}><b>¿De cuál sale lo que pagas con la tarjeta?</b><br />Toca esa cuenta y elige “Hacerla principal”. Así LucaBot no tiene que preguntarte.</div>}
      {pen.length > 0 && (
        <div className="card" style={{ padding: "10px 14px 4px" }}>
          <div className="row" style={{ border: 0, padding: 0 }}><span className="lbl">{c.kind === "debito" ? "Cuentas en soles" : "Saldo"}</span><b className="tnum">{soles(c.balance_cents)}</b></div>
          {pen.map((a) => <Fila key={a.id} a={a} nota={a.is_main ? "de aquí sale lo que pagas con la tarjeta" : undefined} onClick={() => onCuenta(a)} />)}
        </div>
      )}
      <PagosFijosDe ids={c.accounts.map((a) => a.id)} cuenta={(pen.find((a) => a.is_main) ?? pen[0])?.id} onDone={onMsg} />
      {aho.length > 0 && (
        <div className="card" style={{ padding: "10px 14px 4px" }}>
          <div className="row" style={{ border: 0, padding: 0 }}><span className="lbl">Ahorro · no suma a tu disponible</span><b className="tnum">{soles(c.savings_cents)}</b></div>
          {aho.map((a) => <Fila key={a.id} a={a} nota={a.pocket_of && pen.length > 1 ? `dentro de ${pen.find((x) => x.id === a.pocket_of)?.name ?? "tu cuenta"}` : undefined} onClick={() => onCuenta(a)} />)}
        </div>
      )}
      {usd.length > 0 && <div className="card" style={{ padding: "10px 14px 4px" }}><div className="lbl">Dólares · se ven aparte</div>{usd.map((a) => <Fila key={a.id} a={a} onClick={() => onCuenta(a)} />)}</div>}
      {cts.length > 0 && (
        <div className="card" style={{ padding: "10px 14px 4px" }}>
          <div className="row" style={{ border: 0, padding: 0 }}><span className="lbl">CTS · no suma a tu disponible</span><b className="tnum">{soles(c.cts_cents)}</b></div>
          {cts.length > 1 && <button className="row bl-fila" onClick={() => setVerCts(!verCts)} aria-expanded={verCts}><span className="muted">{cts.map((a) => a.last4 ? `·${a.last4}` : a.name).join("  ")}</span><b style={{ whiteSpace: "nowrap" }}>{cts.length} cuentas {verCts ? "⌃" : "›"}</b></button>}
          {(cts.length === 1 || verCts) && cts.map((a) => <Fila key={a.id} a={a} onClick={() => onCuenta(a)} />)}
        </div>
      )}
      {c.kind === "debito" && c.bank && <button className="btn sm ghost" onClick={onAgregar}>+ Agregar cuenta a {c.title}</button>}
      <p className="hint" style={{ margin: 0 }}>Toca una cuenta para ajustar su saldo{c.kind === "debito" ? ", hacerla principal, apartar en un chanchito 🐷" : ""} u ocultarla.</p>
    </div>
  );
}
