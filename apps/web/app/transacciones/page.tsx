"use client";

import { Icono } from "@/components/Icono";
import { sym } from "@/lib/moneda";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useState } from "react";
import { IS_DEMO, api, hoy } from "@/lib/api";
import { apiHome, MEDIOS, type Medio } from "@/lib/api.home";
import { isoLocal, rangoPeriodo } from "@/lib/demo";
import { colorPct, etiquetaDia, fechaNum, hora, plural, soles, nombreTx } from "@/lib/format";
import type { Budgets, Category, Tx, TxType } from "@/lib/types";
import { useQuery } from "@/components/useQuery";
import { Empty, ErrorCard, PageTitle, PeriodBar, Sk, SkCard, Toast, useIsPC, useToast, type Per } from "@/components/ui";
import { TxEditor } from "@/components/TxEditor";
import { BankBadge } from "@/components/BankBadge";
import { AjusteSheet, FilaAjuste, estadoAjuste, montoAjuste } from "@/components/AjusteSheet";
import { apiCuentas, type Ajuste } from "@/lib/api.cuentas";

const PER_MAP: Record<string, Per> = { hoy: "hoy", "7dias": "7dias", mes: "mes", anio: "anio" };
type Tipo = "todo" | TxType;
type Linea = { at: string; tx: Tx; aj: null } | { at: string; tx: null; aj: Ajuste };

export default function Page() {
  return <Suspense fallback={<SkCard lines={6} />}><Transacciones /></Suspense>;
}

function Transacciones() {
  const sp = useSearchParams();
  const pc = useIsPC();
  const [period, setPeriod] = useState<Per>(PER_MAP[sp.get("p") ?? ""] ?? "hoy");
  const [offset, setOffset] = useState(0);
  const [tipo, setTipo] = useState<Tipo>("todo");
  const [cuenta, setCuenta] = useState<string>("");
  const [medio, setMedio] = useState<Medio | "">("");
  const [cat, setCat] = useState<string>("");
  const [okWa, setOkWa] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [qd, setQd] = useState("");
  const [sel, setSel] = useState<Tx | null>(null);
  const [toast, show] = useToast();
  const [verPend, setVerPend] = useState<"por_confirmar" | "por_clasificar" | null>((sp.get("estado") as "por_confirmar" | null) ?? null);

  useEffect(() => { const t = setTimeout(() => setQd(q), 250); return () => clearTimeout(t); }, [q]);

  const accounts = useQuery(() => api.accounts(), []);
  const cats = useQuery(() => api.categories("gasto"), []);
  const budgets = useQuery(() => api.budgets(isoLocal(hoy()).slice(0, 7)).catch(() => null as Budgets | null), []);
  const list = useQuery(() => apiHome.transactions({ period, offset, type: tipo, account: cuenta || undefined, medio: medio || undefined, category: cat || undefined, q: qd || undefined }), [period, offset, tipo, cuenta, medio, cat, qd]);
  // ajustes de saldo: se ven en la lista, en gris, pero no suman a nada
  const conAjustes = tipo === "todo" && !medio && !cat && !qd;
  const ajustes = useQuery(() => (conAjustes ? apiCuentas.ajustes({ ...(offset ? { period: "custom", from: isoLocal(rangoPeriodo(period, offset, hoy()).from).slice(0, 10), to: isoLocal(rangoPeriodo(period, offset, hoy()).to).slice(0, 10) } : { period }), account: cuenta || undefined }).catch(() => ({ items: [] as Ajuste[] })) : Promise.resolve({ items: [] as Ajuste[] })), [conAjustes, period, offset, cuenta]);
  const [ajSel, setAjSel] = useState<Ajuste | null>(null);
  const [verAj, setVerAj] = useState(false);
  const todosAj = useQuery(() => apiCuentas.ajustes().catch(() => ({ items: [] as Ajuste[] })), []);
  const porExplicar = (todosAj.data?.items ?? []).filter((x) => x.pending_cents).length;
  const porConfirmar = useQuery(() => api.transactions({ period: "mes", status: "por_confirmar" }), []);
  const porClasificar = useQuery(() => api.transactions({ period: "anio", status: "por_clasificar" }), []);
  // último registro que llegó por WhatsApp (texto, voz o foto) en los últimos 7 días, para la tarjeta "Nuevo desde WhatsApp"
  const ultimoWa = useQuery(async () => {
    const r = await apiHome.transactions({ period: "7dias", limit: 20, type: "gasto" });
    return r.items.find((t) => t.source.startsWith("whatsapp") && t.status === "confirmada") ?? null;
  }, []);

  useEffect(() => {
    const f = () => { void list.refetch(); void ajustes.refetch(); void porConfirmar.refetch(); void porClasificar.refetch(); void ultimoWa.refetch(); void budgets.refetch(); };
    window.addEventListener("lb:refresh", f);
    return () => window.removeEventListener("lb:refresh", f);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const rango = rangoPeriodo(period, offset, hoy());
  const label = period === "hoy" && offset === 0 ? "Hoy" : period === "hoy" && offset === -1 ? "Ayer" : rango.label;

  const lineas = useMemo<Linea[]>(() => [...(list.data?.items ?? []).map((t) => ({ at: t.occurred_at, tx: t, aj: null })), ...(list.data ? ajustes.data?.items ?? [] : []).map((a) => ({ at: a.created_at, tx: null, aj: a }))].sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime()), [list.data, ajustes.data]);
  const grupos = useMemo(() => {
    const m = new Map<string, Linea[]>();
    for (const t of lineas) {
      const k = isoLocal(new Date(t.at)).slice(0, 10); // día local, no UTC
      m.set(k, [...(m.get(k) ?? []), t]);
    }
    return [...m.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1));
  }, [lineas]);

  const refrescar = () => { void todosAj.refetch(); void list.refetch(); void ajustes.refetch(); void porConfirmar.refetch(); void porClasificar.refetch(); void ultimoWa.refetch(); void budgets.refetch(); window.dispatchEvent(new Event("lb:home")); };

  // impacto del último gasto de WhatsApp en su tope del mes: % actual y "a este ritmo" a fin de mes
  const impactoWa = useMemo(() => {
    const t = ultimoWa.data;
    const b = t?.category && budgets.data ? budgets.data.items.find((i) => i.category.id === t.category!.id || i.category.name === t.category!.parent_name) : null;
    if (!t || !b || b.limit_cents <= 0) return null;
    const d = hoy();
    const dias = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
    const pct = Math.round((b.used_cents / b.limit_cents) * 100);
    const ritmo = Math.round(((b.used_cents / Math.max(1, d.getDate())) * dias / b.limit_cents) * 100);
    return { b, pct, ritmo };
  }, [ultimoWa.data, budgets.data]);

  async function confirmarTodos() {
    try {
      const r = await api.confirmAll();
      show(r.count === 1 ? "Listo: 1 movimiento confirmado." : `Listo: ${r.count} movimientos confirmados.`);
      refrescar();
    } catch (e) { show(e instanceof Error ? e.message : "No se pudo confirmar"); }
  }

  const tipoLabel = tipo === "todo" ? "Todo" : tipo === "gasto" ? "Gastos" : tipo === "ingreso" ? "Ingresos" : "Transf.";
  const cuentaObj = accounts.data?.items.find((a) => a.id === cuenta);
  const medioObj = MEDIOS.find((m) => m.key === medio && m.key !== "");
  const nPend = (porConfirmar.data?.count ?? 0) + (porClasificar.data?.count ?? 0);

  return (
    <div className="fade-up">
      <PageTitle extra={<>{!IS_DEMO && <a className="btn sm ghost" href={apiHome.pdfUrl({ period, offset, type: tipo === "todo" ? undefined : tipo, medio: medio || undefined, account: cuenta || undefined, q: qd || undefined })} target="_blank" rel="noreferrer" title="PDF con los filtros de la lista"><Icono n="importar" size={16} style={{ marginRight: 6 }} />PDF</a>}{pc ? <Link href="/nuevo" className="btn sm" style={{ marginLeft: 6 }}>+ Nuevo gasto</Link> : null}</>}>Transacciones</PageTitle>
      <PeriodBar period={period} onPeriod={setPeriod} offset={offset} onOffset={setOffset} label={label} />

      {ultimoWa.data && okWa !== ultimoWa.data.id ? (
        <div className="card" style={{ background: "var(--teal-s)", border: 0, marginBottom: 8, padding: "10px 14px" }}>
          <div className="row" style={{ border: 0, padding: 0 }}>
            <b>{ultimoWa.data.source === "whatsapp_foto" ? "📷" : ultimoWa.data.source === "whatsapp_audio" ? "🎙️" : "💬"} Nuevo desde WhatsApp</b>
            <small className="muted">{etiquetaDia(ultimoWa.data.occurred_at, hoy())} · {hora(ultimoWa.data.occurred_at)}</small>
          </div>
          <div style={{ fontSize: 13, marginTop: 2 }}>
            {ultimoWa.data.category?.emoji ?? "❓"} <b>{nombreTx(ultimoWa.data)}</b> · {soles(ultimoWa.data.amount_home_cents)}{ultimoWa.data.account ? ` · ${ultimoWa.data.account.name}` : ""}
            {impactoWa ? <><br />{impactoWa.b.category.emoji} {impactoWa.b.category.name} va en <b style={{ color: colorPct(impactoWa.pct) === "verde" ? "var(--ok)" : colorPct(impactoWa.pct) === "amarillo" ? "var(--warn-t)" : "var(--bad)" }}>{impactoWa.pct} %</b> del tope · a este ritmo llega a <b>{impactoWa.ritmo} %</b> a fin de mes{impactoWa.ritmo > 100 ? ", ojo." : "."}</> : <><br /><small className="muted">Sin tope en su categoría: no cambia ningún presupuesto.</small></>}
          </div>
          <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
            <button className="btn sm" onClick={() => setOkWa(ultimoWa.data!.id)}>Ok</button>
            <button className="btn sm ghost" onClick={() => setSel(ultimoWa.data)}>Corregir</button>
          </div>
        </div>
      ) : (
        <div className="card" style={{ background: "var(--teal-s)", border: 0, marginBottom: 8, padding: "10px 14px" }}>
          <b><Icono n="foto" size={16} style={{ marginRight: 6 }} />Nuevo desde WhatsApp</b>
          <div style={{ fontSize: 13, marginTop: 2 }}>Manda la foto del voucher o escribe "café 12" a LucaBot y aparece aquí al instante, con su impacto en el mes.</div>
        </div>
      )}

      {porConfirmar.data && porConfirmar.data.count > 0 && (
        <div className="card" style={{ marginBottom: 8, padding: "10px 12px", borderLeft: "4px solid var(--warn)" }}>
          <div className="row" style={{ border: 0, padding: 0 }}><b><Icono n="voz" size={16} style={{ marginRight: 6 }} />Por confirmar · {porConfirmar.data.count}</b><b>{soles(porConfirmar.data.total_cents)}</b></div>
          <small className="muted">LucaBot lo entendió a medias: {porConfirmar.data.items.map((t) => `${t.category?.emoji ?? "❓"} ${nombreTx(t)} ${t.amount_cents ? soles(t.amount_cents).replace(`${sym()}\u00a0`, "") : "(sin monto)"}`).join(" · ")}. Entran a la lista cuando confirmes{porConfirmar.data.items.some((t) => !t.amount_cents) ? "; los que no tienen monto se revisan uno por uno" : ""}.</small>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", gap: 8, marginTop: 8 }}>
            {(() => { const n = porConfirmar.data.items.filter((t) => t.amount_cents > 0).length; return n > 0 ? <button className="btn sm" onClick={confirmarTodos}>{n === 1 ? "Confirmar 1" : `Confirmar los ${n}`}</button> : <button className="btn sm ghost" onClick={() => setVerPend("por_confirmar")}>Revisar uno por uno</button>; })()}
            {(porConfirmar.data.items.some((t) => t.amount_cents > 0)) && <button className="btn sm ghost" onClick={() => setVerPend(verPend === "por_confirmar" ? null : "por_confirmar")}>{verPend === "por_confirmar" ? "Ocultar" : "Revisar"}</button>}
          </div>
          {verPend === "por_confirmar" && (
            <div style={{ marginTop: 8 }}>
              {porConfirmar.data.items.map((t) => <Fila key={t.id} t={t} onClick={() => setSel(t)} />)}
            </div>
          )}
        </div>
      )}

      {porClasificar.data && porClasificar.data.count > 0 && (
        <div id="hm-por-clasificar" className="card" style={{ marginBottom: 8, padding: "10px 12px", borderLeft: "4px solid var(--teal)" }}>
          <div className="row" style={{ border: 0, padding: 0 }}><b><Icono n="bandeja" size={16} style={{ marginRight: 6 }} />Por clasificar · {porClasificar.data.count}</b><b>{soles(porClasificar.data.total_cents)}</b></div>
          <small className="muted">Ya cuentan en tu Libre para gastar y en Flujo como "Sin clasificar". Tócalos para ordenarlos; el domingo LucaBot te los recuerda.</small>
          <div className="chips" style={{ marginTop: 6 }}>
            {porClasificar.data.items.map((t) => <button key={t.id} onClick={() => setSel(t)} style={{ borderColor: "var(--teal)", color: "var(--marca)" }}><Icono n="duda" size={16} style={{ marginRight: 6 }} />{t.merchant ?? t.payee ?? "Gasto"} {soles(t.amount_cents).replace(`${sym()}\u00a0`, "")}</button>)}
          </div>
        </div>
      )}

      <div style={{ position: "relative", marginBottom: 8 }}>
        <span aria-hidden style={{ position: "absolute", left: 12, top: 12, fontSize: 14 }}><Icono n="buscar" size={16} /></span>
        <input className="field" style={{ paddingLeft: 36 }} placeholder="Buscar por compra, tienda, persona o nota" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar" />
      </div>

      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", marginBottom: 8 }}>
        <div className="chips" role="group" aria-label="Tipo">
          {(["todo", "gasto", "ingreso", "transferencia"] as Tipo[]).map((t) => (
            <button key={t} aria-pressed={!verAj && tipo === t} onClick={() => { setVerAj(false); setTipo(t); }}>{t === "todo" ? "Todo" : t === "gasto" ? "Gastos" : t === "ingreso" ? "Ingresos" : "Transf."}</button>
          ))}
          {(todosAj.data?.items.length ?? 0) > 0 && <button aria-pressed={verAj} onClick={() => setVerAj(!verAj)}><Icono n="ajuste" size={16} style={{ marginRight: 6 }} />Ajustes{porExplicar ? ` · ${porExplicar}` : ""}</button>}
        </div>
        {(porConfirmar.data?.count ?? 0) > 0 && <button className="chip c-warn" style={{ border: 0, cursor: "pointer", minHeight: 32 }} onClick={() => setVerPend(verPend === "por_confirmar" ? null : "por_confirmar")}><Icono n="voz" size={16} style={{ marginRight: 6 }} />{porConfirmar.data!.count}</button>}
        {(porClasificar.data?.count ?? 0) > 0 && <Link href="/transacciones?estado=por_clasificar" className="chip c-pur" style={{ minHeight: 32 }} onClick={() => document.getElementById("hm-por-clasificar")?.scrollIntoView({ behavior: "smooth" })}><Icono n="bandeja" size={16} style={{ marginRight: 6 }} />{porClasificar.data!.count}</Link>}
        <span className="muted" aria-hidden>·</span>
        <div className="chips" role="group" aria-label="Medio de pago">
          {MEDIOS.map((m) => <button key={m.key} aria-pressed={medio === m.key} onClick={() => { setMedio(m.key); setCuenta(""); }}>{m.label}</button>)}
          {!accounts.data && <Sk h={32} w={120} />}
        </div>
        <details style={{ fontSize: 12 }}>
          <summary className="link" style={{ cursor: "pointer", listStyle: "none" }}><Icono n="filtros" size={16} style={{ marginRight: 6 }} />Filtros{(cuenta || cat) ? " · activos" : ""}</summary>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 6 }}>
            <select className="field" aria-label="Categoría" value={cat} onChange={(e) => setCat(e.target.value)} style={{ width: "auto", minHeight: 32, padding: "4px 8px", fontSize: 12 }}>
              <option value="">Todas las categorías</option>
              {(cats.data?.items ?? []).map((c: Category) => <option key={c.id} value={c.id}>{c.emoji} {c.name}</option>)}
            </select>
            <select className="field" aria-label="Cuenta" value={cuenta} onChange={(e) => { setCuenta(e.target.value); setMedio(""); }} style={{ width: "auto", minHeight: 32, padding: "4px 8px", fontSize: 12 }}>
              <option value="">Todas las cuentas</option>
              {accounts.data?.items.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </div>
        </details>
      </div>

      {verAj && (
        <div className="card" style={{ padding: "8px 12px", marginBottom: 8 }}>
          <b>Ajustes de saldo</b><p className="hint" style={{ margin: "2px 0 6px" }}>{porExplicar ? `${porExplicar} por explicar. Toca uno si recuerdas qué fue.` : "Todo explicado."} No cuentan como gasto, ingreso ni transferencia.</p>
          {(todosAj.data?.items ?? []).map((x) => <FilaAjuste key={x.id} a={x} conDia onClick={() => setAjSel(x)} />)}
        </div>
      )}
      {!verAj && <Link href={`/flujo?p=${period}`} className="card" style={{ display: "block", marginBottom: 8, padding: pc ? "8px 12px" : "8px 60px 8px 12px", borderLeft: "4px solid var(--teal)" }}>
        <div className="row" style={{ border: 0, padding: 0 }}>
          <span><b>{label} · {tipoLabel}{cuentaObj ? ` · ${cuentaObj.name}` : medioObj ? ` · ${medioObj.label}` : ""} · {list.data ? plural(list.data.count, "movimiento") : "…"}</b><br />
            <small className="muted">{period === "hoy" ? rango.label === "Hoy" ? etiquetaDia(hoy()) : rango.label : rango.label}{cuentaObj || medioObj ? "" : " · todos los medios"}</small></span>
          <span style={{ textAlign: "right" }}><b style={{ fontSize: 18 }} className="tnum">{list.data ? soles(list.data.total_cents) : "…"}</b><br /><span className="link">¿voy bien? › Flujo</span></span>
        </div>
      </Link>}

      {list.error && <ErrorCard msg={list.error} retry={list.refetch} />}
      {list.loading && !list.data && <><SkCard lines={3} /><div style={{ height: 8 }} /><SkCard lines={3} /></>}
      {!verAj && list.data && lineas.length === 0 && (
        <Empty icono="compromisos" title={qd ? `Nada con "${qd}"` : nPend ? "Nada confirmado en este periodo" : "Todavía no hay movimientos aquí"}
          example={qd ? "Prueba con el nombre de la tienda o persona, lo que compraste, la categoría o la nota." : "Ej.: escríbele a LucaBot “almuerzo 25 con bcp” y aparece en esta lista con su categoría."}
          action={<Link href="/nuevo" className="btn sm">+ Anotar uno ahora</Link>} />
      )}

      {!verAj && list.data && lineas.length > 0 && (pc ? (
        <div className="card" style={{ padding: "4px 8px" }}>
          <table className="mt">
            <thead><tr><th>{period === "hoy" ? "Hora" : "Fecha"}</th><th>Origen</th><th>Descripción</th><th>Pagado a</th><th>Categoría</th><th>Medio</th><th style={{ textAlign: "right" }}>Monto</th></tr></thead>
            <tbody>
              {lineas.map(({ tx: t, aj }) => aj ? (
                <tr key={aj.id} className="muted" onClick={() => setAjSel(aj)} tabIndex={0} onKeyDown={(e) => e.key === "Enter" && setAjSel(aj)}>
                  <td className="tnum muted">{period === "hoy" ? hora(aj.created_at) : `${fechaNum(aj.created_at)} · ${hora(aj.created_at)}`}</td><td /><td className="muted"><Icono n="ajuste" size={16} style={{ marginRight: 6 }} />Ajuste de saldo</td><td className="muted">{estadoAjuste(aj)}</td>
                  <td><span className="chip c-line">Ajuste</span></td><td className="muted">{aj.account_name}</td><td className="amt muted" style={{ textAlign: "right" }}>{montoAjuste(aj)}</td>
                </tr>
              ) : (
                <tr key={t.id} onClick={() => setSel(t)} tabIndex={0} onKeyDown={(e) => e.key === "Enter" && setSel(t)}>
                  <td className="tnum muted">{period === "hoy" ? hora(t.occurred_at) : `${fechaNum(t.occurred_at)} · ${hora(t.occurred_at)}`}</td>
                  <td className="muted" style={{ fontSize: 12 }}>{origen(t)}</td>
                  <td><b style={{ fontWeight: 600 }}>{t.category?.emoji ?? (t.passthrough ? "🤲" : t.type === "transferencia" ? "🔄" : t.type === "ingreso" ? "💰" : "❓")} {t.merchant ?? (t.payee ? "" : nombreTx(t))}</b></td>
                  <td className="muted">{t.payee ?? ""}</td>
                  <td>{t.type === "transferencia" ? <span className="chip c-pur">Transferencia</span> : t.status === "por_clasificar" ? <span className="chip c-warn">Por clasificar</span> : <span className="chip c-line">{t.category?.name ?? "—"}</span>}</td>
                  <td className="muted"><Medio t={t} /></td>
                  <td className={`amt ${clase(t)}`} style={{ textAlign: "right" }}>{montoTx(t)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        grupos.map(([dia, items]) => (
          <div key={dia}>
            <div className="row" style={{ border: 0, padding: "8px 2px 2px" }}>
              <small className="muted" style={{ fontWeight: 600, letterSpacing: ".04em", textTransform: "uppercase" }}>{etiquetaDia(dia, hoy())}</small>
              <small className="muted"><b>{soles(items.reduce((s, { tx }) => s + (tx?.type === "gasto" ? tx.amount_home_cents : 0), 0))}</b></small>
            </div>
            <div className="card" style={{ padding: "2px 12px", marginBottom: 4 }}>
              {items.map(({ tx, aj }) => aj ? <FilaAjuste key={aj.id} a={aj} onClick={() => setAjSel(aj)} /> : <Fila key={tx.id} t={tx} onClick={() => setSel(tx)} />)}
            </div>
          </div>
        ))
      ))}

      <AjusteSheet a={ajSel} onClose={() => setAjSel(null)} onDone={(m) => { setAjSel(null); show(m); refrescar(); }} />
      <TxEditor tx={sel} onClose={() => setSel(null)}
        onSaved={(t) => { setSel(null); show(t.status === "confirmada" && sel?.status !== "confirmada" ? "Confirmado." : "Guardado."); refrescar(); }}
        onDeleted={() => { setSel(null); show("Eliminado."); refrescar(); }} />
      <Toast msg={toast} />
    </div>
  );
}

function origen(t: Tx) {
  return t.source === "correo" ? "📧 correo" : t.source === "whatsapp_audio" ? "🎙️ voz" : t.source === "whatsapp_foto" ? "📷 foto" : t.source === "importado" ? "📥 importado" : t.source === "web" ? "✍️ a mano" : "💬 WhatsApp";
}
function clase(t: Tx) { return t.type === "gasto" ? "neg" : t.type === "ingreso" ? "pos" : ""; }
function montoTx(t: Tx) {
  const s = t.currency && t.currency !== "PEN" ? `${t.currency === "USD" ? "US$" : t.currency} ${(t.amount_cents / 100).toFixed(2)} ≈ ${soles(t.amount_home_cents)}` : soles(t.amount_cents);
  const base = t.type === "gasto" ? `−${s}` : t.type === "ingreso" ? `+${s}` : t.passthrough ? `${t.to_account ? "+" : "−"}${s}` : `↔ ${s}`;
  return t.installment ? `${base} · cuota ${t.installment.n}/${t.installment.total}` : base;
}

/** Medio de pago con la inicial del banco en vez de emoji (módulo cuentas) */
function Medio({ t }: { t: Tx }) {
  if (t.passthrough) { const a = t.to_account ?? t.account; return <span style={{ display: "inline-flex", alignItems: "center", gap: 4, flexWrap: "wrap" }}>{t.to_account ? "Entró a" : "Salió de"} {a ? <><BankBadge account={a} size={22} />{a.name}</> : "—"}</span>; }
  if (t.type === "transferencia") {
    const lado = (a: Tx["account"]) => (a ? <><BankBadge account={a} size={22} />{a.name}</> : <>{t.note === "Inversión" ? <><Icono n="inversiones" size={16} style={{ marginRight: 6 }} />Inversiones</> : "—"}</>);
    return <span style={{ display: "inline-flex", alignItems: "center", gap: 4, flexWrap: "wrap" }}>{lado(t.account)} → {lado(t.to_account)}</span>;
  }
  if (!t.account) return <>—</>;
  return <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}><BankBadge account={t.account} size={22} />{t.account.name}</span>;
}

function Fila({ t, onClick }: { t: Tx; onClick: () => void }) {
  const cat = t.passthrough ? "Plata de paso" : t.type === "transferencia" ? null : t.category?.name ?? (t.status === "por_clasificar" ? "Por clasificar" : null);
  return (
    <button onClick={onClick} className="row" style={{ width: "100%", textAlign: "left", background: "none", border: 0, borderBottom: "1px solid var(--line)", minHeight: 48, padding: "8px 0" }}>
      <span style={{ display: "flex", gap: 10, alignItems: "center", minWidth: 0 }}>
        <span aria-hidden style={{ fontSize: 20, width: 28, textAlign: "center", flex: "none" }}>{t.category?.emoji ?? (t.passthrough ? "🤲" : t.type === "transferencia" ? "🔄" : t.type === "ingreso" ? "💰" : "❓")}</span>
        <span style={{ minWidth: 0 }}>
          <span style={{ display: "block", fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{nombreTx(t)}{t.status === "por_confirmar" && <span className="chip c-warn" style={{ marginLeft: 6, fontSize: 10, padding: "1px 6px" }}>por confirmar</span>}</span>
          <small className="muted" style={{ display: "inline-flex", alignItems: "center", gap: 4, flexWrap: "wrap" }}>{[cat, t.payee].filter((x) => x && x !== nombreTx(t)).map((x) => <span key={x}>{x} ·</span>)} <Medio t={t} /> · {hora(t.occurred_at)}{(t as Tx & { edited_from_whatsapp?: unknown }).edited_from_whatsapp ? <span className="chip c-line" style={{ fontSize: 10, padding: "1px 6px" }}>corregido por WhatsApp</span> : null}</small>
        </span>
      </span>
      <span className={`amt ${clase(t)}`}>{montoTx(t)}</span>
    </button>
  );
}

