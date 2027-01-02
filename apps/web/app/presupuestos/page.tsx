"use client";

import { ReglaBarra, TONO } from "@/components/ReglaBarra";
import { CompromisoEditor, type EditTarget } from "@/app/calendario/CompromisoEditor";
import { apiMetas } from "@/lib/api.metas";
import { Icono } from "@/components/Icono";
import { sym } from "@/lib/moneda";
import Link from "next/link";
import { useMemo, useState } from "react";
import { api, hoy } from "@/lib/api";
import { apiHome, type BudgetsFull, type Grupo, type GrupoCat } from "@/lib/api.home";
import { isoLocal } from "@/lib/demo";
import { capitalizar, mesNombre, num, soles } from "@/lib/format";
import { useQuery } from "@/components/useQuery";
import { Sheet } from "@/components/Sheet";
import { CountUp, Empty, ErrorCard, PageTitle, SkCard, Toast, chipClass, colorVar, useIsPC, useToast } from "@/components/ui";

const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
type Alcance = "mes" | "base" | "regla";
type Sel = { id: string; name: string; emoji: string; limit_cents: number; used_cents: number; pct: number; color: GrupoCat["color"]; message: string; is_fixed: boolean; origin?: GrupoCat["origin"]; base_cents?: number | null; alcance?: Alcance; moy?: number };

export default function Presupuestos() {
  const d = hoy();
  const month = isoLocal(d).slice(0, 7);
  const pc = useIsPC();
  const { data, loading, error, refetch, setData } = useQuery(() => apiHome.budgetsFull(month), [month]);
  const [sel, setSel] = useState<Sel | null>(null);
  const [nuevo, setNuevo] = useState(false);
  const [busy, setBusy] = useState(false);
  const [toast, show] = useToast();
  // misma lista que Pagos fijos: aquí se arma el mes, allá se marca lo pagado
  const fijos = useQuery(() => apiMetas.compromisos(), []);
  const [fijo, setFijo] = useState<EditTarget | "nuevo" | null>(null);
  const abrirFijo = (id: string | null) => setFijo(id ? fijos.data?.items.find((c) => c.id === id) ?? null : "nuevo");
  const mes = capitalizar(mesNombre(d.getMonth()));
  const moyActual = d.getMonth() + 1;

  const abrir = (i: GrupoCat, alcance: Alcance = "mes", moy = moyActual) => setSel({ ...i, alcance, moy });

  async function recargar(msg?: string) { await refetch(); if (msg) show(msg); window.dispatchEvent(new Event("lb:home")); }

  async function aplicarSugerencias() {
    setBusy(true);
    try {
      const r = await apiHome.aplicarSugerencias(month);
      setData(r.view);
      show(r.aplicadas.length ? `Listo: ${r.aplicadas.length} ${r.aplicadas.length === 1 ? "tope ajustado" : "topes ajustados"} solo para ${mes}.` : "No había sugerencias pendientes.");
    } catch (e) { show(e instanceof Error ? e.message : "No se pudo aplicar"); }
    finally { setBusy(false); }
  }

  const sinDatos = data && data.items.length === 0;

  return (
    <div className="fade-up">
      <PageTitle extra={data && data.items.length > 0 ? <span style={{ display: "flex", gap: 6, flexWrap: "wrap" }}><Link href="/bienvenida?paso=presupuesto" className="btn sm ghost">Proponer topes</Link>{data.without_budget.length > 0 && <button className="btn sm" onClick={() => setNuevo(true)}>+ Poner tope</button>}</span> : undefined}>Presupuestos · {mes}</PageTitle>
      {error && <ErrorCard msg={error} retry={refetch} />}
      {loading && !data && <div style={{ display: "grid", gap: 10 }}><SkCard lines={1} /><div className="hm-cards">{Array.from({ length: 6 }).map((_, i) => <SkCard key={i} lines={1} />)}</div></div>}

      {sinDatos && (
        <Empty icono="presupuestos" title="Todavía no tienes topes" example={`Un tope es cuánto quieres gastar como máximo en una categoría al mes. Ej.: Comida ${sym()} 400. LucaBot te avisa al 70 % y al 90 %.`}
          action={<div style={{ display: "flex", gap: 8, justifyContent: "center", flexWrap: "wrap" }}><Link href="/bienvenida?paso=presupuesto" className="btn sm">Armar mi presupuesto</Link>{data!.without_budget.length > 0 && <button className="btn sm ghost" onClick={() => setNuevo(true)}>Poner un tope a mano</button>}</div>} />
      )}

      {data && data.items.length > 0 && (
        <>
          <div className={pc ? "hm-cols3" : ""} style={{ marginBottom: 12, display: pc ? undefined : "grid", gap: 10 }}>
            <RepasoCard v={data} onAplicar={aplicarSugerencias} busy={busy} onAjustar={() => { const s = data.repaso.sugerencias[0]; const it = data.items.find((i) => i.category.id === s?.category_id); if (it) abrir(toCat(it)); else document.getElementById("hm-grupos")?.scrollIntoView({ behavior: "smooth" }); }} />
            <ReglaCard v={data} />
            <ExcepcionesCard v={data} moyActual={moyActual} onEditar={(cat, moy) => { const it = data.items.find((i) => i.category.id === cat); if (it) abrir(toCat(it), "regla", moy); }} onRecargar={recargar} />
          </div>

          <div className="card" style={{ marginBottom: 12 }}>
            <div className="row" style={{ border: 0, padding: "0 0 6px" }}>
              <span>Usado del mes</span>
              <b className="tnum"><CountUp value={data.used_cents} format={(v) => soles(v)} /> de {soles(data.total_cents)} · {data.pct} %</b>
            </div>
            <div className="bar" style={{ height: 10 }}><i style={{ width: `${Math.min(100, data.pct)}%`, background: colorVar(data.pct >= 90 ? "rojo" : data.pct >= 70 ? "amarillo" : "verde") }} /></div>
            <p className="hint">Verde hasta 69 %, amarillo de 70 a 89 %, rojo desde 90 %. Día {data.day} de {data.days_in_month}. Toca una categoría para ajustar su tope.</p>
          </div>

          <div id="hm-grupos" className={pc ? "hm-cols3" : ""} style={{ marginBottom: 12 }}>
            {data.groups.map((g) => <GrupoBlock key={g.key} g={g} onAbrir={(i) => abrir(i)} onFijo={abrirFijo} />)}
          </div>

          <ComoVienes v={data} />
          <p className="hint" style={{ margin: "8px 0" }}>Los topes se pueden cambiar cuando quieras: para un solo mes, para todos o para un mes de cada año. LucaBot te avisa si uno te queda chico.</p>
          {data.without_budget.length > 0 && <button className="btn ghost block" onClick={() => setNuevo(true)}>+ Poner tope a otra categoría</button>}
        </>
      )}

      {sinDatos && data!.groups.map((g) => g.key === "necesidad" && <GrupoBlock key={g.key} g={g} onAbrir={(i) => abrir(i)} onFijo={abrirFijo} />)}
      <CompromisoEditor open={fijo !== null} target={fijo === "nuevo" ? null : fijo} onClose={() => setFijo(null)} onDone={(m) => { setFijo(null); apiMetas.invalidate(); void fijos.refetch(); void recargar(m); }} />
      <EditorTope sel={sel} month={month} mes={mes} onClose={() => setSel(null)} onDone={(m) => { setSel(null); void recargar(m); }} />

      <Sheet open={nuevo} onClose={() => setNuevo(false)} title="+ Poner tope">
        {data && (
          <>
            <p className="hint" style={{ marginTop: 0 }}>Elige la categoría. Te proponemos un tope con lo que llevas gastado este mes.</p>
            <div className="chips">
              {data.without_budget.map((c) => (
                <button key={c.id} onClick={() => { setNuevo(false); abrir({ id: c.id, name: c.name, emoji: c.emoji, limit_cents: Math.max(1000, Math.ceil((c.used_cents * 1.2) / 1000) * 1000), used_cents: c.used_cents, pct: 0, color: "verde", message: "", is_fixed: c.is_fixed, origin: "base" }, "base"); }}>
                  {c.emoji} {c.name}{c.used_cents ? <small className="muted"> · {num(c.used_cents)}</small> : null}
                </button>
              ))}
            </div>
            <p className="hint">¿No está la categoría? <Link href="/categorias" className="link">Créala en Categorías ›</Link></p>
          </>
        )}
      </Sheet>
      <Toast msg={toast} />
    </div>
  );
}

const toCat = (i: BudgetsFull["items"][number]): GrupoCat => ({ id: i.category.id, name: i.category.name, emoji: i.category.emoji, limit_cents: i.limit_cents, used_cents: i.used_cents, pct: i.pct, color: i.color, message: i.message, is_fixed: !!i.category.is_fixed, origin: i.origin, base_cents: i.base_cents });

/** P12 · Repaso del mes anterior con sugerencias (Aplicar / Ajustar yo). */
function RepasoCard({ v, onAplicar, onAjustar, busy }: { v: BudgetsFull; onAplicar: () => void; onAjustar: () => void; busy: boolean }) {
  const r = v.repaso;
  const txt = (xs: typeof r.items) => xs.map((i) => `${i.category.name} ${i.pct} %`).join(" · ");
  return (
    <div className="card" style={{ borderLeft: "4px solid var(--teal)", margin: 0 }}>
      <div className="lbl" style={{ marginBottom: 6 }}>Repaso de {r.prev_label} · sugerencias para {r.label}</div>
      {!r.has_data ? (
        <small className="muted">Todavía no hay un mes anterior con gastos para comparar. Cuando cierres {r.label}, aquí te digo qué topes cumpliste, cuáles te quedaron chicos y qué cambiar. Ej.: "Comida 130 % → sube a 500".</small>
      ) : (
        <>
          {r.cumplidas.length > 0 && <div className="row"><span><Icono n="hecho" size={16} style={{ marginRight: 6 }} />{txt(r.cumplidas.slice(0, 3))}{r.cumplidas.length > 3 ? ` +${r.cumplidas.length - 3}` : ""}</span><span className="chip c-ok">cumplidas</span></div>}
          {r.excedidas.length > 0 && <div className="row"><span><Icono n="aviso" size={16} style={{ marginRight: 6 }} />{txt(r.excedidas.slice(0, 3))}{r.excedidas.length > 3 ? ` +${r.excedidas.length - 3}` : ""}</span><span className="chip c-bad">excedidas</span></div>}
          {r.cumplidas.length === 0 && r.excedidas.length === 0 && <div className="row"><span>Topes con mucho aire el mes pasado</span><span className="chip c-warn">holgados</span></div>}
          {r.sugerencias.length > 0 ? (
            <>
              <div style={{ margin: "8px 0 6px", fontSize: 13 }}>{r.sugerencias.slice(0, 3).map((s) => <div key={s.category_id}>{s.emoji} {s.name} {num(s.from_cents)} → <b>{num(s.to_cents)}</b> <small className="muted">({s.reason})</small></div>)}{r.sugerencias.length > 3 && <small className="muted">+{r.sugerencias.length - 3} más</small>}</div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                <button className="btn sm" onClick={onAplicar} disabled={busy}>{busy ? "Aplicando…" : "Aplicar sugerencias"}</button>
                <button className="btn sm ghost" onClick={onAjustar}>Ajustar yo</button>
              </div>
              <p className="hint" style={{ marginBottom: 0 }}>Se aplican solo a {r.label}; tus topes base quedan igual.</p>
            </>
          ) : <small className="muted" style={{ display: "block", marginTop: 6 }}>{r.excedidas.length ? "Las excedidas son gustos: se mantienen, te conviene el reto." : "Nada que cambiar: tus topes van bien."}</small>}
        </>
      )}
    </div>
  );
}

function ReglaCard({ v }: { v: BudgetsFull }) {
  const r = v.rule_503020, ing = v.plan_income_cents;
  const llevas = { necesidad: r.necesidad_pct, gusto: r.gusto_pct, ahorro: r.ahorro_pct };
  const malo = (g: Grupo) => (g.key === "ahorro" ? g.plan_pct < g.meta_pct : g.plan_pct > g.meta_pct);
  const pasados = v.groups.filter((g) => g.key !== "ahorro" && malo(g)).map((g) => g.title);
  const aho = v.groups.find((g) => g.key === "ahorro");
  return (
    <div className="card" style={{ margin: 0 }}>
      <div className="row" style={{ border: 0, padding: "0 0 6px" }}><span className="lbl">Tu plan 50 / 30 / 20</span>{ing > 0 && <small className="muted">sobre {soles(ing)}</small>}</div>
      {ing === 0 ? <small className="muted">Pon tu ingreso mensual en Configuración y aquí ves cuánto va a necesidades, gustos y ahorro.</small> : v.groups.map((g) => (
        <ReglaBarra key={g.key} titulo={g.title} meta={g.meta_pct} base={ing} minimo={g.key === "ahorro"} partes={g.subgroups.map((x) => ({ key: x.key, cents: x.plan_cents ?? 0 }))} nota={`${g.key === "ahorro" ? "ahorraste" : "gastaste"} ${llevas[g.key]} %`} />
      ))}
      {ing > 0 && <p className="hint" style={{ marginBottom: 0 }}>{pasados.length ? `${pasados.join(" y ")} por encima de la meta. ` : ""}{aho && malo(aho) ? (aho.plan_cents === 0 ? "Todavía no tienes metas de ahorro con aporte mensual." : `A tu ahorro le faltan ${20 - aho.plan_pct} puntos para el 20 %.`) : pasados.length ? "" : "Tu plan cumple la regla."}</p>}
    </div>
  );
}

/** F14 · Topes por mes (excepciones) con propuesta por patrón. */
function ExcepcionesCard({ v, moyActual, onEditar, onRecargar }: { v: BudgetsFull; moyActual: number; onEditar: (cat: string, moy: number) => void; onRecargar: (m?: string) => Promise<void> }) {
  const [busy, setBusy] = useState<string | null>(null);
  async function quitar(id: string) { setBusy(id); try { await apiHome.deleteRegla(id); await onRecargar("Excepción quitada."); } finally { setBusy(null); } }
  async function aceptar(p: BudgetsFull["exception_proposals"][number]) {
    setBusy(p.category.id);
    try { await apiHome.putRegla(p.category.id, p.month_of_year, p.suggested_cents, "propuesta por patrón"); await onRecargar(`Listo: ${p.category.name} en ${p.label} será ${soles(p.suggested_cents)} cada año.`); }
    finally { setBusy(null); }
  }
  return (
    <div className="card" style={{ margin: 0 }}>
      <div className="lbl" style={{ marginBottom: 6 }}>Topes por mes (excepciones)</div>
      {v.exceptions.length === 0 && v.exception_proposals.length === 0 && (
        <small className="muted">Ninguna todavía. Sirve para meses distintos: Regalos en diciembre, Viajes en julio, matrícula en marzo. Toca una categoría, elige "Cada {MESES[moyActual - 1]}" y el tope se repite cada año solo ese mes.</small>
      )}
      {v.exceptions.map((e) => (
        <div className="row" key={e.category.id}>
          <span>{e.category.emoji} {e.category.name} · <small className="muted">base {e.base_cents != null ? num(e.base_cents) : "—"}</small></span>
          <span style={{ fontSize: 12, color: "var(--muted)", textAlign: "right" }}>
            {e.rules.map((r) => <span key={r.id} style={{ marginLeft: 6, whiteSpace: "nowrap" }}>{r.label} <b>{num(r.limit_cents)}</b> <button className="link" style={{ background: "none", border: 0, padding: 0 }} aria-label={`Editar ${r.label}`} onClick={() => onEditar(e.category.id, r.month_of_year)}><Icono n="editar" size={16} /></button><button className="link" style={{ background: "none", border: 0, padding: 0, color: "var(--bad)" }} aria-label={`Quitar ${r.label}`} disabled={busy === r.id} onClick={() => quitar(r.id)}><Icono n="cerrar" size={16} /></button></span>)}
          </span>
        </div>
      ))}
      {v.exception_proposals.map((p) => (
        <div className="row" key={`${p.category.id}-${p.month_of_year}`} style={{ border: 0, paddingTop: 8 }}>
          <span><Icono n="idea" size={16} style={{ marginRight: 6 }} /><b>{p.category.emoji} {p.category.name} en {p.label}</b><br /><small className="muted">el año pasado gastaste {p.veces}× tu promedio ({soles(p.suggested_cents)} vs base {soles(p.base_cents)})</small></span>
          <button className="btn sm ghost" disabled={busy === p.category.id} onClick={() => aceptar(p)}>Aceptar</button>
        </div>
      ))}
      {(v.exceptions.length > 0 || v.exception_proposals.length > 0) && <p className="hint" style={{ marginBottom: 0 }}>LucaBot propone la excepción cuando ve el patrón: un mes con 2.5 veces tu gasto habitual.</p>}
    </div>
  );
}

/** Grupos del Preview: Necesidades (Obligatorios, salen de Pagos fijos · Necesarios, con tope) · Gustos (Membresías · Discrecionales) · Ahorro (mínimo, no tope). */
function GrupoBlock({ g, onAbrir, onFijo }: { g: Grupo; onAbrir: (i: GrupoCat) => void; onFijo: (id: string | null) => void }) {
  const inv = g.key === "ahorro";
  const col = g.key === "necesidad" ? "var(--purple)" : g.key === "gusto" ? "var(--warn)" : "var(--teal)";
  const mal = inv ? g.plan_pct < g.meta_pct : g.plan_pct > g.meta_pct;
  const chip = mal ? "c-warn" : "c-ok";
  const vacio = g.subgroups.length === 0;
  return (
    <div style={{ marginBottom: 12 }}>
      <div className="row hm-grupo-head" style={{ borderBottomColor: col }}>
        <b style={{ fontSize: 13 }}>{g.title} <small className="muted">{inv ? "mínimo" : "meta"} {g.meta_pct} %</small></b>
        <span className={`chip ${chip}`}>{g.plan_pct} %{inv ? (mal ? "" : " ✓") : mal ? ` · ${g.plan_pct - g.meta_pct} arriba` : ""}</span>
      </div>
      {vacio && (
        <small className="muted" style={{ display: "block", padding: "8px 2px" }}>
          {g.key === "ahorro" ? <>Sin metas con aporte mensual. Aquí el 20 % es un mínimo, no un tope. <Link href="/metas" className="link">Crear una meta ›</Link></> : g.key === "gusto" ? "Sin topes de gustos (salidas, delivery, ropa). Ponle tope a una con “+ Poner tope”." : "Sin topes de necesidades (comida, transporte, vivienda). Ponle tope a una con “+ Poner tope”."}
        </small>
      )}
      {g.subgroups.map((s) => (
        <div key={s.key}>
          <div className="row" style={{ border: 0, padding: "0 0 0 6px", margin: "10px 0 6px", borderLeft: `3px solid ${TONO[s.key] ?? col}` }}><span className="lbl" style={{ margin: 0 }}>{s.title}</span>{(s.plan_cents ?? 0) > 0 && <small className="tnum muted">{soles(s.plan_cents!)}</small>}</div>
          {s.fijos && (s.fijos.length > 0 || s.key === "obligatorios") && (
            <div className="card" style={{ margin: "0 0 8px", padding: "4px 14px 8px" }}>
              {s.fijos.length === 0 && <p className="hint" style={{ margin: "8px 0 0" }}>Lo que pagas sí o sí cada mes: alquiler, teléfono, servicios.</p>}
              {s.fijos.map((f) => <button className="row bl-fila" key={f.id} onClick={() => onFijo(f.commitment_id)} aria-label={`Editar ${f.name}`}><span>{f.emoji} {f.name}<br /><small className="muted"><Icono n={f.with_card ? "tarjetas" : "billetera"} size={13} style={{ marginRight: 4, verticalAlign: "-2px" }} />{f.paid ? "✓ pagado" : `el ${f.day}`}{f.account ? ` · con ${f.account}` : ""}</small></span><span className={`amt ${f.paid ? "muted" : ""}`}>{soles(f.amount_cents)} ›</span></button>)}
              <button className="btn sm ghost" style={{ marginTop: 10 }} onClick={() => onFijo(null)}>+ Pago fijo</button>
              {s.key === "obligatorios" && <p className="hint" style={{ marginBottom: 2 }}>El pago de tu tarjeta sale solo en <Link href="/compromisos" className="link">Pagos fijos</Link>. Aquí no suma: esas compras ya cuentan en su categoría.</p>}
            </div>
          )}
          <div className="hm-cards">
            {s.items.map((i) => <CatCard key={i.id} i={i} inv={inv} onClick={inv ? undefined : () => onAbrir(i)} />)}
          </div>
        </div>
      ))}
    </div>
  );
}

function CatCard({ i, inv, onClick }: { i: GrupoCat; inv: boolean; onClick?: () => void }) {
  const Tag = onClick ? "button" : "div";
  const colorTxt = i.color === "verde" ? "var(--ok)" : i.color === "amarillo" ? "var(--warn-t)" : "var(--bad)";
  const origen = i.origin === "mes" ? "solo este mes" : i.origin === "regla" ? "cada año este mes" : null;
  return (
    <Tag className="card" onClick={onClick} style={{ textAlign: "left", cursor: onClick ? "pointer" : "default", minHeight: 44, margin: 0 }} aria-label={onClick ? `${i.name}: ${soles(i.used_cents)} de ${soles(i.limit_cents)}. ${i.message}. Ajustar tope` : undefined}>
      <div className="row" style={{ border: 0, padding: "0 0 6px" }}>
        <b>{i.emoji} {i.name}</b>
        <span className={`chip ${chipClass(i.color)}`}>{i.limit_cents > 0 ? `${i.pct} %` : "✓"}</span>
      </div>
      <div className="bar"><i style={{ width: `${Math.min(100, i.limit_cents > 0 ? i.pct : 100)}%`, background: colorVar(i.color) }} /></div>
      <div className="row" style={{ border: 0, padding: "6px 0 0", fontSize: 12, color: "var(--muted)" }}>
        <span>{soles(i.used_cents)}{i.limit_cents > 0 ? ` de ${soles(i.limit_cents)}${inv ? " mínimo" : ""}` : " apartados"}{origen ? <small className="muted" style={{ display: "block" }}>{origen}{i.base_cents != null ? ` · base ${num(i.base_cents)}` : ""}</small> : null}</span>
        <span style={{ color: colorTxt, fontWeight: 600, textAlign: "right" }}>{i.message}{onClick ? <Icono n="editar" size={13} style={{ marginLeft: 6 }} /> : null}</span>
      </div>
    </Tag>
  );
}

/** F16 · "Cómo vienes · últimos 6 meses": mapa de cumplimiento por categoría. */
function ComoVienes({ v }: { v: BudgetsFull }) {
  const h = v.history;
  const alertas = h.rows.filter((r) => r.alerta).slice(0, 2);
  return (
    <div className="card">
      <div className="lbl" style={{ marginBottom: 6 }}>Cómo vienes · últimos 6 meses</div>
      {h.rows.length === 0 || h.months_with_data < 2 ? (
        <small className="muted">Con 2 meses de gastos aparece aquí el mapa: cada celda es el % del tope que usaste ese mes, en verde, amarillo o rojo. {h.months_with_data === 1 ? "Ya tienes 1 mes; el próximo se completa." : "Registra tus gastos y se arma solo."}</small>
      ) : (
        <>
          <div style={{ overflowX: "auto" }}>
            <table className="mt" style={{ fontSize: 11, width: "100%" }}>
              <thead><tr><th></th>{h.months.map((m) => <th key={m.month} style={{ textAlign: "center" }}>{capitalizar(m.label)}</th>)}</tr></thead>
              <tbody>
                {h.rows.map((r) => (
                  <tr key={r.category.id}>
                    <td style={{ whiteSpace: "nowrap" }}>{r.category.emoji} {r.category.name}</td>
                    {r.cells.map((c) => <td key={c.month} style={{ padding: 2, textAlign: "center" }}>{c.pct === null ? <span className="muted">—</span> : <span className="hm-pill" style={{ background: colorVar(c.color!) }}>{c.pct}%</span>}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {alertas.length > 0 && <p className="hint" style={{ marginBottom: 0 }}>{alertas.map((a) => `${a.category.name}: ${a.alerta}`).join(" ")}</p>}
        </>
      )}
    </div>
  );
}

/** Editor de tope con alcance: solo este mes · todos los meses · cada año este mes (excepción). */
function EditorTope({ sel, month, mes, onClose, onDone }: { sel: Sel | null; month: string; mes: string; onClose: () => void; onDone: (msg: string) => void }) {
  const [tope, setTope] = useState("");
  const [alcance, setAlcance] = useState<Alcance>("mes");
  const [moy, setMoy] = useState(1);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const key = sel ? `${sel.id}-${sel.alcance}-${sel.moy}` : "";
  const [last, setLast] = useState("");
  if (sel && key !== last) { setLast(key); setTope(String(sel.limit_cents / 100)); setAlcance(sel.alcance ?? "mes"); setMoy(sel.moy ?? Number(month.slice(5, 7))); setErr(null); }
  const cents = Math.round((parseFloat(tope.replace(",", ".")) || 0) * 100);
  const pct = sel && cents ? Math.round((sel.used_cents / cents) * 100) : 0;

  const etiqueta = useMemo(() => (alcance === "mes" ? `Solo ${mes}` : alcance === "base" ? "Todos los meses" : `Cada ${MESES[moy - 1]}`), [alcance, mes, moy]);

  async function guardar() {
    if (!sel) return;
    if (cents <= 0) { setErr("El tope debe ser mayor a 0."); return; }
    setBusy(true); setErr(null);
    try {
      if (alcance === "regla") { await apiHome.putRegla(sel.id, moy, cents); onDone(`Listo: ${sel.name} será ${soles(cents)} cada ${MESES[moy - 1]}.`); }
      else { await api.putBudget(alcance === "base" ? "base" : month, sel.id, cents); onDone(`Tope de ${sel.name}: ${soles(cents)} (${etiqueta.toLowerCase()}).`); }
    } catch (e) { setErr(e instanceof Error ? e.message : "No se pudo guardar"); }
    finally { setBusy(false); }
  }
  async function quitarMes() {
    if (!sel) return;
    setBusy(true);
    try { await apiHome.deleteMes(month, sel.id); onDone(`${sel.name} vuelve a su tope ${sel.base_cents != null ? `base de ${soles(sel.base_cents)}` : "habitual"}.`); }
    catch (e) { setErr(e instanceof Error ? e.message : "No se pudo quitar"); }
    finally { setBusy(false); }
  }

  return (
    <Sheet open={!!sel} onClose={onClose} title={sel ? `Ajustar tope · ${sel.emoji} ${sel.name}` : ""}>
      {sel && (
        <>
          <div className="row" style={{ border: 0, padding: "0 0 8px" }}>
            <span>Llevas <b>{soles(sel.used_cents)}</b> este mes</span>
            {sel.limit_cents > 0 && <span className={`chip ${chipClass(sel.color)}`}>{sel.pct} % · {sel.message}</span>}
          </div>
          <label className="lbl" htmlFor="tope">Tope</label>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <span className="kpi" style={{ fontSize: 18, color: "var(--muted)" }}>{sym()}</span>
            <input id="tope" className="field kpi" inputMode="decimal" value={tope} onChange={(e) => setTope(e.target.value.replace(/[^\d.,]/g, ""))} style={{ fontSize: 24 }} />
          </div>
          <div className="chips" style={{ marginTop: 8 }}>
            {[0.8, 0.9, 1.1, 1.25].map((k) => {
              const v = Math.ceil((Math.max(sel.limit_cents, 1000) * k) / 1000) * 10;
              return <button key={k} onClick={() => setTope(String(v))}>{k < 1 ? "−" : "+"}{Math.round(Math.abs(1 - k) * 100)} % → {soles(v * 100)}</button>;
            })}
          </div>
          <div className="lbl" style={{ margin: "12px 0 6px" }}>¿Para cuándo?</div>
          <div className="seg" role="tablist" style={{ width: "100%" }}>
            {(["mes", "base", "regla"] as Alcance[]).map((a) => <button key={a} role="tab" aria-selected={alcance === a} onClick={() => setAlcance(a)} style={{ flex: 1 }}>{a === "mes" ? `Solo ${mes}` : a === "base" ? "Todos los meses" : "Cada año"}</button>)}
          </div>
          {alcance === "regla" && (
            <div className="chips" style={{ marginTop: 8 }}>
              {MESES.map((m, i) => <button key={m} aria-pressed={moy === i + 1} onClick={() => setMoy(i + 1)}>{m}</button>)}
            </div>
          )}
          <p className="hint">{alcance === "mes" ? `Cambia solo ${mes}; el resto de meses sigue con el tope base${sel.base_cents != null ? ` de ${soles(sel.base_cents)}` : ""}.` : alcance === "base" ? "Es el tope habitual: rige en todos los meses que no tengan una excepción." : `Excepción estacional: cada ${MESES[moy - 1]} rige este tope en vez del base. Ej.: Regalos en diciembre.`}</p>
          {cents > 0 && sel.used_cents > 0 && <p className="hint">Con este tope irías en <b>{pct} %</b>{pct >= 90 ? ", seguiría en rojo." : pct >= 70 ? ", quedaría en amarillo." : ", quedaría en verde."}</p>}
          {err && <p role="alert" style={{ color: "var(--bad)", fontSize: 13 }}>{err}</p>}
          <button className="btn block" style={{ marginTop: 10 }} onClick={guardar} disabled={busy}>{busy ? "Guardando…" : `Guardar · ${etiqueta}`}</button>
          {sel.origin === "mes" && <button className="btn ghost block" style={{ marginTop: 8 }} onClick={quitarMes} disabled={busy}>Quitar el tope de {mes}{sel.base_cents != null ? ` (volver a ${soles(sel.base_cents)})` : ""}</button>}
        </>
      )}
    </Sheet>
  );
}
