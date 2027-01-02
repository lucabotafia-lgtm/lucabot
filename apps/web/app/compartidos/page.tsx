"use client";

import { Icono } from "@/components/Icono";
import { sym } from "@/lib/moneda";
import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { api, hoy } from "@/lib/api";
import { isoLocal } from "@/lib/demo";
import { capitalizar, fechaCorta, mesNombre, soles } from "@/lib/format";
import type { Account, Category, Tx } from "@/lib/types";
import { compartidos as C, type CardMode, type CardView, type SpaceDetail, type SpaceGoal, type Invite } from "@/lib/api.compartidos";
import { useQuery } from "@/components/useQuery";
import { Sheet } from "@/components/Sheet";
import { Empty, ErrorCard, PageTitle, SkCard, Toast, chipClass, colorVar, useToast } from "@/components/ui";

const MODE_LABEL: Record<CardMode, string> = { yo_asumo: "Yo lo asumo", me_devuelve: "Me lo devuelve", preguntar: "Depende, pregúntame" };
const MODE_HINT: Record<CardMode, string> = {
  yo_asumo: "Sus consumos son gasto tuyo, en tu categoría, con la etiqueta de la persona.",
  me_devuelve: "Cada consumo se anota como préstamo: la persona te lo debe hasta que te pague.",
  preguntar: "Cada vez que registres un consumo te preguntamos quién lo paga.",
};
const nombre = (s: string) => s.split(" ")[0] ?? s;
const toCents = (s: string) => Math.round((parseFloat(s.replace(",", ".")) || 0) * 100);

export default function CompartidosPage() {
  return <Suspense fallback={<SkCard lines={3} />}><Compartidos /></Suspense>;
}

function Compartidos() {
  const params = useSearchParams();
  const d = hoy();
  const month = isoLocal(d).slice(0, 7);
  const mes = capitalizar(mesNombre(d.getMonth()));
  const [tab, setTab] = useState<string>("todos");
  const [sheet, setSheet] = useState<null | "nuevo" | "codigo">(null);
  const [invite, setInvite] = useState<Invite | null>(null);
  const [toast, show] = useToast();
  const ov = useQuery(() => C.overview(month), [month]);

  // enlace de invitación: /compartidos?codigo=ABCDEF
  const codigo = params.get("codigo");
  useEffect(() => {
    if (!codigo) return;
    C.join(codigo).then((r) => { show(r.already ? `Ya estabas en ${r.space.name}.` : `Ya estás en ${r.space.name} ${r.space.emoji}`); setTab(r.space.id); void ov.refetch(); history.replaceState(null, "", "/compartidos"); })
      .catch((e) => show(e instanceof Error ? e.message : "No se pudo usar el código"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [codigo]);

  const spaces = ov.data?.spaces ?? [];

  return (
    <div className="fade-up">
      <PageTitle extra={spaces.length > 0 ? <button className="btn sm" onClick={() => setSheet("nuevo")}>+ Nuevo espacio</button> : undefined}>Compartidos</PageTitle>
      {ov.error && <ErrorCard msg={ov.error} retry={ov.refetch} />}
      {ov.loading && !ov.data && <SkCard lines={3} />}
      {ov.data && spaces.length === 0 && (
        <Empty icono="compartidos" title="Aún no compartes gastos con nadie" example={`Crea un espacio, por ejemplo "Tú y tu pareja" para el mercado y la casa. Solo lo que marques como compartido se ve ahí; lo demás sigue siendo privado.`}
          action={<div style={{ display: "flex", gap: 8, justifyContent: "center", flexWrap: "wrap" }}><button className="btn" onClick={() => setSheet("nuevo")}>Crear espacio (invitar)</button><button className="btn ghost" onClick={() => setSheet("codigo")}>Tengo un código</button></div>} />
      )}
      {ov.data && spaces.length > 0 && (
        <>
          <div className="seg" role="tablist" style={{ marginBottom: 10 }}>
            <button role="tab" aria-selected={tab === "todos"} onClick={() => setTab("todos")}>Todos</button>
            {spaces.map((s) => <button key={s.id} role="tab" aria-selected={tab === s.id} onClick={() => setTab(s.id)}>{s.emoji} {s.name}</button>)}
          </div>
          {tab === "todos" || !spaces.some((s) => s.id === tab) ? (
            <div className="cp-grid">
              <div>
                <div className="card">
                  <div className="lbl">Resumen de todos tus espacios · {mes}</div>
                  {spaces.map((s) => (
                    <button key={s.id} className="row cp-rowbtn" onClick={() => setTab(s.id)}>
                      <span>{s.emoji} {s.name}<br /><small className="muted">{s.members.map((m) => `${nombre(m.name)} ${m.share_pct} %`).join(" · ")}{s.cards ? ` · ${s.cards} tarjeta${s.cards > 1 ? "s" : ""} adicional${s.cards > 1 ? "es" : ""}` : ""}</small></span>
                      <span className="amt">{soles(s.total_cents)} ›</span>
                    </button>
                  ))}
                  <div className="row" style={{ border: 0, paddingTop: 8 }}><b>Tu parte en total</b><b className="amt" style={{ color: "var(--marca)" }}>{soles(ov.data.my_part_total_cents)}</b></div>
                  <p className="hint">Cada espacio es un vínculo con una persona o grupo. Lo de un espacio no aparece dentro de otro.</p>
                </div>
                <button className="card cp-dashed" onClick={() => setSheet("nuevo")}>+ Nuevo espacio (invitar a alguien)</button>
                <button className="btn ghost sm block" style={{ marginTop: 8 }} onClick={() => setSheet("codigo")}>Tengo un código de invitación</button>
              </div>
              <div className="card">
                <div className="lbl">Tu parte por espacio · {mes}</div>
                <div style={{ display: "grid", gap: 10, gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", marginTop: 8 }}>
                  {spaces.map((s, i) => {
                    const pct = ov.data!.my_part_total_cents ? Math.round((s.my_part_cents / ov.data!.my_part_total_cents) * 100) : 0;
                    return <div key={s.id}><div className="kpi" style={{ fontSize: 20 }}><small className="lbl" style={{ display: "block" }}>{s.emoji} {s.name}</small>{soles(s.my_part_cents)}</div><div className="bar" style={{ marginTop: 6 }}><i style={{ width: `${pct}%`, background: i % 2 ? "var(--purple)" : "var(--teal)" }} /></div></div>;
                  })}
                </div>
                <p className="hint" style={{ marginTop: 10 }}>Lo que sale de tu bolsillo en cada vínculo: tu porcentaje de los gastos compartidos más lo que asumes de tarjetas adicionales.</p>
              </div>
            </div>
          ) : (
            <Espacio id={tab} month={month} mes={mes} onChanged={() => void ov.refetch()} show={show} />
          )}
        </>
      )}

      <Sheet open={sheet === "nuevo"} onClose={() => { setSheet(null); setInvite(null); }} title="Nuevo espacio">
        {invite ? <InviteBox inv={invite} show={show} onDone={() => { setSheet(null); setInvite(null); }} /> : <NuevoEspacio onCreated={(r) => { setInvite(r.invite); setTab(r.space.id); void ov.refetch(); }} show={show} />}
      </Sheet>
      <Sheet open={sheet === "codigo"} onClose={() => setSheet(null)} title="Entrar con un código">
        <Unirse onJoined={(id) => { setSheet(null); setTab(id); void ov.refetch(); }} show={show} />
      </Sheet>
      <Toast msg={toast} />
    </div>
  );
}

function NuevoEspacio({ onCreated, show }: { onCreated: (r: { space: { id: string; name: string }; invite: Invite }) => void; show: (m: string) => void }) {
  const [who, setWho] = useState("");
  const [name, setName] = useState("");
  const [emoji, setEmoji] = useState("👫");
  const [busy, setBusy] = useState(false);
  const me = useQuery(() => api.me(), []);
  const sugerido = who ? `${nombre(me.data?.name ?? "Yo")} y ${who}` : "";
  async function crear() {
    const n = (name || sugerido).trim();
    if (!n) { show("Ponle nombre al espacio."); return; }
    setBusy(true);
    try { onCreated(await C.create({ name: n, emoji, invited_name: who || undefined })); }
    catch (e) { show(e instanceof Error ? e.message : "No se pudo crear"); }
    finally { setBusy(false); }
  }
  return (
    <>
      <p className="hint" style={{ marginTop: 0 }}>Un espacio por vínculo: tu pareja, tu mamá, los del depa. Te damos un código de 6 letras y el texto para mandarlo por WhatsApp.</p>
      <label className="lbl" htmlFor="who">¿A quién invitas?</label>
      <input id="who" className="field" placeholder="Brenda" value={who} onChange={(e) => setWho(e.target.value)} />
      <label className="lbl" htmlFor="sname" style={{ marginTop: 10 }}>Nombre del espacio</label>
      <input id="sname" className="field" placeholder={sugerido || "Brandon y Brenda"} value={name} onChange={(e) => setName(e.target.value)} />
      <div className="chips" style={{ marginTop: 8 }}>{["👫", "👩", "👨", "🏠", "👨‍👩‍👧", "🧑‍🤝‍🧑"].map((e) => <button key={e} aria-pressed={emoji === e} onClick={() => setEmoji(e)}>{e}</button>)}</div>
      <button className="btn block" style={{ marginTop: 14 }} onClick={crear} disabled={busy}>{busy ? "Creando…" : "Crear y generar código"}</button>
      <p className="hint" style={{ textAlign: "center" }}>Reparto inicial 50/50. Lo cambias después.</p>
    </>
  );
}

function InviteBox({ inv, show, onDone }: { inv: Invite; show: (m: string) => void; onDone?: () => void }) {
  const wa = `https://wa.me/?text=${encodeURIComponent(inv.whatsapp_text)}`;
  const copiar = async (t: string, msg: string) => { try { await navigator.clipboard.writeText(t); show(msg); } catch { show("No se pudo copiar"); } };
  return (
    <>
      <div className="card" style={{ textAlign: "center", background: "var(--teal-s)", borderColor: "var(--teal)" }}>
        <div className="lbl">Código de invitación</div>
        <div className="kpi" style={{ fontSize: 34, letterSpacing: ".18em" }}>{inv.code}</div>
        <small className="muted">Vence en 14 días · un solo uso</small>
      </div>
      <textarea className="field" readOnly rows={6} value={inv.whatsapp_text} style={{ marginTop: 10, fontSize: 13 }} />
      <div style={{ display: "grid", gap: 8, gridTemplateColumns: "1fr 1fr", marginTop: 10 }}>
        <a className="btn" href={wa} target="_blank" rel="noreferrer">Mandar por WhatsApp</a>
        <button className="btn ghost" onClick={() => copiar(inv.whatsapp_text, "Texto copiado.")}>Copiar texto</button>
      </div>
      <button className="btn ghost sm block" style={{ marginTop: 8 }} onClick={() => copiar(inv.link, "Enlace copiado.")}>Copiar solo el enlace</button>
      {onDone && <button className="btn sm block" style={{ marginTop: 8 }} onClick={onDone}>Listo</button>}
    </>
  );
}

function Unirse({ onJoined, show }: { onJoined: (id: string) => void; show: (m: string) => void }) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  async function entrar() {
    setBusy(true);
    try { const r = await C.join(code); show(r.already ? `Ya estabas en ${r.space.name}.` : `Bienvenido a ${r.space.name} ${r.space.emoji}`); onJoined(r.space.id); }
    catch (e) { show(e instanceof Error ? e.message : "No se pudo entrar"); }
    finally { setBusy(false); }
  }
  return (
    <>
      <p className="hint" style={{ marginTop: 0 }}>Pega las 6 letras que te mandaron. Entras al espacio con tu propio plan: tus demás gastos no se comparten.</p>
      <input className="field kpi" style={{ fontSize: 26, letterSpacing: ".18em", textTransform: "uppercase", textAlign: "center" }} maxLength={6} value={code} onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z]/g, ""))} placeholder="ABCDEF" />
      <button className="btn block" style={{ marginTop: 12 }} onClick={entrar} disabled={busy || code.length < 6}>{busy ? "Entrando…" : "Entrar al espacio"}</button>
    </>
  );
}

// ======================= un espacio =======================

type SheetKind = null | "invitar" | "gasto" | "presupuesto" | "meta" | "aporte" | "tarjeta" | "tarjeta_cfg" | "consumo" | "pagar" | "reparto" | "cuentas";

function Espacio({ id, month, mes, onChanged, show }: { id: string; month: string; mes: string; onChanged: () => void; show: (m: string) => void }) {
  const q = useQuery(() => C.detail(id, month), [id, month]);
  const [sheet, setSheet] = useState<SheetKind>(null);
  const [sel, setSel] = useState<{ goal?: SpaceGoal; card?: CardView; budgetCat?: { id: string; name: string; emoji: string; limit_cents: number } } | null>(null);
  const [invite, setInvite] = useState<Invite | null>(null);
  const d = q.data;
  const refresh = () => { void q.refetch(); onChanged(); };
  const open = (k: SheetKind, s: typeof sel = null) => { setSel(s); setSheet(k); };

  async function invitar() {
    if (!d) return;
    try { setInvite(await C.invite(d.space.id)); setSheet("invitar"); } catch (e) { show(e instanceof Error ? e.message : "No se pudo generar el código"); }
  }

  if (q.error) return <ErrorCard msg={q.error} retry={q.refetch} />;
  if (!d) return <SkCard lines={4} />;
  const me = d.members.find((m) => m.is_me)!;
  const others = d.members.filter((m) => !m.is_me);
  const myDebts = d.summary.debts.filter((x) => x.from_user_id === me.user_id || x.to_user_id === me.user_id);
  const budgetPct = d.budgets.length ? Math.round((d.budgets.reduce((a, b) => a + b.used_cents, 0) / Math.max(1, d.budgets.reduce((a, b) => a + b.limit_cents, 0))) * 100) : null;

  const menu = (
    <div className="card">
      <div className="row" style={{ border: 0, padding: "0 0 6px" }}>
        <b>{d.space.emoji} {d.space.name}</b>
        <span className={`chip ${d.space.role === "owner" ? "c-teal" : "c-pur"}`}>{d.space.role === "owner" ? "lo creaste tú" : "invitado"}</span>
      </div>
      <div className="row"><span><Icono n="persona" size={16} style={{ marginRight: 6 }} />Miembros y reparto</span><button className="link cp-link" onClick={() => open("reparto")}>{d.members.map((m) => `${nombre(m.name)} ${m.share_pct} %`).join(" · ")} ›</button></div>
      <div className="row"><span><Icono n="banco" size={16} style={{ marginRight: 6 }} />Cuentas compartidas</span><button className="link cp-link" onClick={() => open("cuentas")}>{d.accounts.length ? `${d.accounts.length} · ${soles(d.accounts.reduce((a, x) => a + x.balance_cents, 0))}` : "ninguna"} ›</button></div>
      <div className="row"><span><Icono n="compromisos" size={16} style={{ marginRight: 6 }} />Gastos del mes</span><span className="muted" style={{ fontSize: 12 }}>{soles(d.summary.total_cents)}</span></div>
      <div className="row"><span><Icono n="grafico" size={16} style={{ marginRight: 6 }} />Presupuesto compartido</span><span className="muted" style={{ fontSize: 12 }}>{budgetPct === null ? "sin topes" : `${budgetPct} %`}</span></div>
      <div className="row"><span><Icono n="presupuestos" size={16} style={{ marginRight: 6 }} />Metas compartidas</span><span className="muted" style={{ fontSize: 12 }}>{d.goals.length}</span></div>
      <div className="row" style={{ border: 0 }}><span><Icono n="tarjetas" size={16} style={{ marginRight: 6 }} />Tarjetas adicionales</span><span className="muted" style={{ fontSize: 12 }}>{d.cards.length}</span></div>
      {d.space.role === "owner" && others.length === 0 && <div className="cp-note">Todavía estás solo aquí. <button className="link cp-link" onClick={invitar}>Manda el código</button> para que la otra persona entre.</div>}
    </div>
  );

  const resumen = (
    <div className="card">
      <div className="lbl">Resumen · {mes}</div>
      <div className="row"><span>Gastos compartidos</span><b className="amt">{soles(d.summary.total_cents)}</b></div>
      <div className="row"><span>Tu parte ({me.share_pct} %)</span><b className="amt" style={{ color: "var(--marca)" }}>{soles(d.summary.my_part_cents)}</b></div>
      {d.summary.parts.filter((p) => p.user_id !== me.user_id).map((p) => <div key={p.user_id} className="row"><span>Parte de {nombre(p.name)}</span><span className="amt">{soles(p.part_cents)}</span></div>)}
      <div className="row"><span>Pagaste tú</span><span className="amt">{soles(d.summary.my_paid_cents)}</span></div>
      <div className="row" style={{ border: 0 }}>
        <span>Balance</span>
        {myDebts.length === 0 ? <span className="chip c-ok">al día</span> : <span style={{ textAlign: "right" }}>{myDebts.map((x) => <b key={x.from_user_id + x.to_user_id} className="amt" style={{ display: "block", color: x.to_user_id === me.user_id ? "var(--ok)" : "var(--bad)" }}>{x.to_user_id === me.user_id ? `${nombre(x.from_name)} te debe ${soles(x.amount_cents)}` : `Le debes ${soles(x.amount_cents)} a ${nombre(x.to_name)}`}</b>)}</span>}
      </div>
      {myDebts.length > 0 && <button className="btn sm ghost block" style={{ marginTop: 6 }} onClick={() => open("pagar")}>Registrar un pago entre ustedes</button>}
    </div>
  );

  const gastos = (
    <div className="card">
      <div className="row" style={{ border: 0, padding: "0 0 6px" }}><span className="lbl">Gastos compartidos · {mes}</span><button className="btn sm" onClick={() => open("gasto")}>+ Marcar gasto</button></div>
      {d.expenses.length === 0 && <p className="hint">Nada aún. Marca un gasto tuyo como compartido y se reparte según el porcentaje de cada uno. Por WhatsApp: “comparte el gasto de metro con {nombre(others[0]?.name ?? "Brenda").toLowerCase()} 50/50”.</p>}
      {d.expenses.slice(0, 12).map((e) => (
        <div key={e.id} className="row">
          <span>{e.category?.emoji ?? "👥"} {e.merchant ?? "Gasto"}<br /><small className="muted">{fechaCorta(e.occurred_at)} · pagó {nombre(e.payer.name)} · {e.split.filter((p) => p.pct > 0).map((p) => `${nombre(p.name)} ${p.pct} %`).join(" · ")}</small></span>
          <span style={{ textAlign: "right" }}><span className="amt">{soles(e.amount_cents)}</span>{e.is_mine && <br />}{e.is_mine && <button className="link cp-link" style={{ fontSize: 11 }} onClick={async () => { await C.unshare(d.space.id, e.id); show("Ya no es compartido."); refresh(); }}>quitar</button>}</span>
        </div>
      ))}
      {d.expenses.length > 12 && <p className="hint">Y {d.expenses.length - 12} más.</p>}
    </div>
  );

  const presupuesto = (
    <div className="card">
      <div className="row" style={{ border: 0, padding: "0 0 6px" }}><span className="lbl">Presupuesto compartido · {mes}</span><button className="btn sm ghost" onClick={() => open("presupuesto")}>+ Tope</button></div>
      {d.budgets.length === 0 && <p className="hint">Pon un tope por categoría para los gastos compartidos (alquiler y servicios, mercado, salidas). Se mide sobre el total, no solo tu parte.</p>}
      {d.budgets.map((b) => (
        <button key={b.category.id} className="cp-rowbtn" style={{ padding: "6px 0", display: "block", width: "100%", textAlign: "left" }} onClick={() => open("presupuesto", { budgetCat: { ...b.category, limit_cents: b.limit_cents } })}>
          <div className="row" style={{ border: 0, padding: "0 0 4px" }}><span>{b.category.emoji} {b.category.name}</span><span className={`chip ${chipClass(b.color)}`}>{b.pct} %</span></div>
          <div className="bar"><i style={{ width: `${Math.min(100, b.pct)}%`, background: colorVar(b.color) }} /></div>
          <div className="row" style={{ border: 0, padding: "3px 0 0", fontSize: 11, color: "var(--muted)" }}><span>{soles(b.used_cents)} de {soles(b.limit_cents)}</span><span>{d.members.map((m) => `${m.is_me ? "tú" : nombre(m.name)} ${m.share_pct} %`).join(" · ")}</span></div>
        </button>
      ))}
    </div>
  );

  const tarjetas = (
    <div className="card">
      <div className="row" style={{ border: 0, padding: "0 0 6px" }}><span className="lbl">Tarjetas adicionales</span><button className="btn sm ghost" onClick={() => open("tarjeta")}>+ Agregar</button></div>
      {d.cards.length === 0 && <p className="hint">Si alguien del espacio usa una adicional de tu tarjeta de crédito, agrégala y elige una vez quién paga: yo lo asumo, me lo devuelve o depende.</p>}
      {d.cards.map((c) => (
        <div key={c.id} style={{ padding: "6px 0", borderBottom: "1px solid var(--line)" }}>
          <div className="row" style={{ border: 0, padding: 0 }}>
            <span><Icono n="tarjetas" size={16} style={{ marginRight: 6 }} />{c.account_name} · adicional de {c.person_name}<br /><small className="muted">{c.is_mine ? <>{nombre(c.person_name)} registra lo suyo · <b>{MODE_LABEL[c.mode].toLowerCase()}</b></> : `tarjeta de otro miembro · ${MODE_LABEL[c.mode].toLowerCase()}`}</small></span>
            <span style={{ textAlign: "right" }}><span className="amt" style={{ color: c.over_limit ? "var(--bad)" : undefined }}>{soles(c.month_cents)}</span><br /><small className="muted">prom. 3 m {soles(c.avg3_cents)}{c.alert_limit_cents ? ` · tope ${soles(c.alert_limit_cents)}` : ""}</small></span>
          </div>
          {c.over_limit && <div className="cp-note" style={{ color: "var(--bad)" }}>Pasó el tope de aviso este mes.</div>}
          {c.recent.length > 0 && <div style={{ marginTop: 4 }}>{c.recent.slice(0, 3).map((r) => <div key={r.id} className="row" style={{ border: 0, padding: "2px 0", fontSize: 12 }}><span className="muted">{r.category?.emoji ?? "📦"} {r.merchant ?? "Consumo"} · {fechaCorta(r.occurred_at)}</span><span className="amt">−{soles(r.amount_cents)}</span></div>)}</div>}
          {c.is_mine && <div className="chips" style={{ marginTop: 6 }}><button onClick={() => open("consumo", { card: c })}>+ Consumo de {nombre(c.person_name)}</button><button onClick={() => open("tarjeta_cfg", { card: c })}>Configurar ✏️</button></div>}
        </div>
      ))}
      {d.loans.length > 0 && (
        <div style={{ marginTop: 8 }}>
          <div className="lbl">Te deben (préstamos por tarjeta)</div>
          {d.loans.map((l) => <div key={l.id} className="row"><span><Icono n="prestamos" size={16} style={{ marginRight: 6 }} />{l.borrower_name}<br /><small className="muted">{fechaCorta(l.created_at)}{l.paid_cents ? ` · pagó ${soles(l.paid_cents)}` : ""}</small></span><span><span className="amt">{soles(l.amount_cents - l.paid_cents)}</span> <button className="link cp-link" style={{ fontSize: 11 }} onClick={async () => { await C.payLoan(l.id, l.amount_cents - l.paid_cents); show("Préstamo marcado como pagado."); refresh(); }}>ya me pagó</button></span></div>)}
        </div>
      )}
    </div>
  );

  const metas = (
    <div className="card">
      <div className="row" style={{ border: 0, padding: "0 0 6px" }}><span className="lbl">Metas compartidas</span><button className="btn sm ghost" onClick={() => open("meta")}>+ Meta</button></div>
      {d.goals.length === 0 && <p className="hint">Un viaje, el depa, el fondo de la casa. Cada uno aporta y se ve cuánto puso.</p>}
      {d.goals.map((g) => {
        const pct = Math.min(100, Math.round((g.saved_cents / g.target_cents) * 100));
        const dias = g.deadline ? Math.ceil((new Date(g.deadline).getTime() - Date.now()) / 86400000) : null;
        return (
          <div key={g.id} style={{ padding: "6px 0" }}>
            <div className="row" style={{ border: 0, padding: "0 0 4px" }}><b>{g.emoji} {g.name}</b>{dias !== null && <span className="chip c-pur">{dias >= 0 ? `faltan ${dias} días` : "venció"}</span>}</div>
            <div className="bar"><i style={{ width: `${pct}%`, background: "var(--purple)" }} /></div>
            <div className="row" style={{ border: 0, padding: "4px 0 0", fontSize: 12, color: "var(--muted)" }}>
              <span>{soles(g.saved_cents)} / {soles(g.target_cents)}{g.by_user.length ? " · " + g.by_user.map((u) => `${u.user_id === me.user_id ? "tú" : nombre(u.name)} ${soles(u.amount_cents)}`).join(" · ") : ""}</span>
              <span>{pct} % · <button className="link cp-link" onClick={() => open("aporte", { goal: g })}>aportar</button></span>
            </div>
          </div>
        );
      })}
    </div>
  );

  const privacidad = (
    <>
      <div className="card" style={{ borderLeft: "4px solid var(--teal)" }}><b><Icono n="candado" size={16} style={{ marginRight: 6 }} />Privacidad</b><p className="hint" style={{ margin: "2px 0 0" }}>Solo lo que está en este espacio se comparte. Tus demás gastos, cuentas y sueldo son privados. Tu parte se suma a tus categorías con la etiqueta 👥.</p></div>
      {d.space.role === "owner" && <button className="btn ghost sm block" style={{ marginTop: 8 }} onClick={invitar}>{d.invite ? `Código vigente: ${d.invite.code} · ver` : "Invitar a alguien más"}</button>}
    </>
  );

  return (
    <>
      <div className="cp-grid">
        <div style={{ display: "grid", gap: 10 }}>{menu}{resumen}{privacidad}</div>
        <div style={{ display: "grid", gap: 10 }}>{gastos}{presupuesto}{tarjetas}{metas}</div>
      </div>

      <Sheet open={sheet === "invitar"} onClose={() => setSheet(null)} title={`Invitar · ${d.space.name}`}>{invite && <InviteBox inv={invite} show={show} />}</Sheet>
      <Sheet open={sheet === "gasto"} onClose={() => setSheet(null)} title="Marcar un gasto como compartido"><MarcarGasto d={d} onDone={() => { setSheet(null); refresh(); }} show={show} /></Sheet>
      <Sheet open={sheet === "presupuesto"} onClose={() => setSheet(null)} title="Tope compartido"><TopeCompartido d={d} cat={sel?.budgetCat} onDone={() => { setSheet(null); refresh(); }} show={show} /></Sheet>
      <Sheet open={sheet === "meta"} onClose={() => setSheet(null)} title="Nueva meta compartida"><NuevaMeta d={d} onDone={() => { setSheet(null); refresh(); }} show={show} /></Sheet>
      <Sheet open={sheet === "aporte"} onClose={() => setSheet(null)} title={sel?.goal ? `Aportar a ${sel.goal.emoji} ${sel.goal.name}` : ""}>{sel?.goal && <Monto label="Tu aporte" cta="Aportar" onOk={async (c) => { await C.contribute(d.space.id, sel.goal!.id, c); show("Aporte registrado."); setSheet(null); refresh(); }} show={show} />}</Sheet>
      <Sheet open={sheet === "tarjeta"} onClose={() => setSheet(null)} title="Tarjeta adicional"><NuevaTarjeta d={d} onDone={() => { setSheet(null); refresh(); }} show={show} /></Sheet>
      <Sheet open={sheet === "tarjeta_cfg"} onClose={() => setSheet(null)} title={sel?.card ? `${sel.card.account_name} · ${sel.card.person_name}` : ""}>{sel?.card && <ConfigTarjeta card={sel.card} onDone={() => { setSheet(null); refresh(); }} show={show} />}</Sheet>
      <Sheet open={sheet === "consumo"} onClose={() => setSheet(null)} title={sel?.card ? `Consumo de ${sel.card.person_name}` : ""}>{sel?.card && <Consumo card={sel.card} onDone={() => { setSheet(null); refresh(); }} show={show} />}</Sheet>
      <Sheet open={sheet === "pagar"} onClose={() => setSheet(null)} title="Registrar un pago"><Pagar d={d} me={me} onDone={() => { setSheet(null); refresh(); }} show={show} /></Sheet>
      <Sheet open={sheet === "reparto"} onClose={() => setSheet(null)} title="Miembros y reparto"><Reparto d={d} me={me} onDone={() => { setSheet(null); refresh(); }} show={show} /></Sheet>
      <Sheet open={sheet === "cuentas"} onClose={() => setSheet(null)} title="Cuentas compartidas"><CuentasCompartidas d={d} onChanged={refresh} show={show} /></Sheet>
    </>
  );
}

// ---------- hojas ----------

function Monto({ label, cta, onOk, show, initial = "" }: { label: string; cta: string; onOk: (cents: number) => Promise<void>; show: (m: string) => void; initial?: string }) {
  const [v, setV] = useState(initial);
  const [busy, setBusy] = useState(false);
  return (
    <>
      <label className="lbl" htmlFor="cp-monto">{label}</label>
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}><span className="kpi" style={{ fontSize: 18, color: "var(--muted)" }}>{sym()}</span><input id="cp-monto" className="field kpi" inputMode="decimal" value={v} onChange={(e) => setV(e.target.value.replace(/[^\d.,]/g, ""))} style={{ fontSize: 24 }} /></div>
      <button className="btn block" style={{ marginTop: 12 }} disabled={busy || toCents(v) <= 0} onClick={async () => { setBusy(true); try { await onOk(toCents(v)); } catch (e) { show(e instanceof Error ? e.message : "No se pudo"); } finally { setBusy(false); } }}>{busy ? "Guardando…" : cta}</button>
    </>
  );
}

function MarcarGasto({ d, onDone, show }: { d: SpaceDetail; onDone: () => void; show: (m: string) => void }) {
  const txs = useQuery(() => api.transactions({ period: "mes", type: "gasto", limit: 60 }), []);
  const [sel, setSel] = useState<Tx | null>(null);
  const [pcts, setPcts] = useState<Record<string, number>>(() => Object.fromEntries(d.members.map((m) => [m.user_id, m.share_pct])));
  const [busy, setBusy] = useState(false);
  const shared = new Set(d.expenses.map((e) => e.transaction_id));
  const total = Object.values(pcts).reduce((a, b) => a + b, 0);
  const me = d.members.find((m) => m.is_me)!;
  async function guardar() {
    if (!sel) return;
    if (Math.round(total) !== 100) { show("El reparto debe sumar 100 %."); return; }
    setBusy(true);
    try { await C.share(d.space.id, sel.id, d.members.map((m) => ({ user_id: m.user_id, pct: pcts[m.user_id] ?? 0 }))); show(`${sel.merchant ?? sel.payee ?? "Gasto"} ahora es compartido.`); onDone(); }
    catch (e) { show(e instanceof Error ? e.message : "No se pudo"); } finally { setBusy(false); }
  }
  const setPct = (uid: string, v: number) => {
    const n = Math.max(0, Math.min(100, v));
    if (d.members.length === 2) { const other = d.members.find((m) => m.user_id !== uid)!; setPcts({ [uid]: n, [other.user_id]: 100 - n }); }
    else setPcts({ ...pcts, [uid]: n });
  };
  return (
    <>
      {!sel && <>
        <p className="hint" style={{ marginTop: 0 }}>Elige un gasto tuyo de este mes. Los que ya están compartidos salen marcados.</p>
        {txs.loading && <SkCard lines={3} />}
        {txs.data && txs.data.items.length === 0 && <p className="hint">No tienes gastos este mes.</p>}
        <div style={{ maxHeight: "50vh", overflow: "auto" }}>
          {txs.data?.items.map((t) => (
            <button key={t.id} className="row cp-rowbtn" disabled={shared.has(t.id)} onClick={() => setSel(t)} style={{ opacity: shared.has(t.id) ? 0.55 : 1 }}>
              <span>{t.category?.emoji ?? "📦"} {t.merchant ?? t.category?.name ?? t.payee ?? "Gasto"}<br /><small className="muted">{fechaCorta(t.occurred_at)}{t.account ? ` · ${t.account.name}` : ""}{shared.has(t.id) ? " · ya compartido 👥" : ""}</small></span>
              <span className="amt">{soles(t.amount_home_cents)}</span>
            </button>
          ))}
        </div>
      </>}
      {sel && <>
        <div className="card" style={{ marginBottom: 10 }}><div className="row" style={{ border: 0, padding: 0 }}><span>{sel.category?.emoji ?? "📦"} <b>{sel.merchant ?? sel.payee ?? "Gasto"}</b><br /><small className="muted">{fechaCorta(sel.occurred_at)}</small></span><b className="amt">{soles(sel.amount_home_cents)}</b></div></div>
        <div className="lbl" style={{ marginBottom: 6 }}>Reparto</div>
        {d.members.map((m) => (
          <div key={m.user_id} className="cp-split">
            <span>{m.is_me ? "Tú" : nombre(m.name)}</span>
            <input className="field" type="number" min={0} max={100} value={pcts[m.user_id] ?? 0} onChange={(e) => setPct(m.user_id, Number(e.target.value))} />
            <span className="amt muted">{soles(Math.round((sel.amount_home_cents * (pcts[m.user_id] ?? 0)) / 100))}</span>
          </div>
        ))}
        {d.members.length === 2 && <div className="chips" style={{ marginTop: 6 }}>{[50, 60, 70, 100].map((p) => <button key={p} aria-pressed={pcts[me.user_id] === p} onClick={() => setPct(me.user_id, p)}>tú {p} %</button>)}</div>}
        <p className="hint">Tu parte se suma a tus categorías con 👥; el resto lo deben los demás hasta que te paguen.</p>
        <div style={{ display: "flex", gap: 8, marginTop: 10 }}><button className="btn ghost" onClick={() => setSel(null)}>Otro gasto</button><button className="btn" style={{ flex: 1 }} onClick={guardar} disabled={busy}>{busy ? "Guardando…" : "Compartir"}</button></div>
      </>}
    </>
  );
}

function useGastoCats() {
  return useQuery(async () => { const r = await api.categories("gasto"); return r.items.filter((c) => !c.parent_id) as Category[]; }, []);
}

function TopeCompartido({ d, cat, onDone, show }: { d: SpaceDetail; cat?: { id: string; name: string; emoji: string; limit_cents: number }; onDone: () => void; show: (m: string) => void }) {
  const cats = useGastoCats();
  const [catId, setCatId] = useState(cat?.id ?? "");
  return (
    <>
      {!cat && <><label className="lbl">Categoría</label><select className="field" value={catId} onChange={(e) => setCatId(e.target.value)}><option value="">Elige…</option>{cats.data?.map((c) => <option key={c.id} value={c.id}>{c.emoji} {c.name}</option>)}</select></>}
      {cat && <p className="hint" style={{ marginTop: 0 }}>{cat.emoji} {cat.name} · tope actual {soles(cat.limit_cents)}. Pon 0 para quitarlo.</p>}
      <div style={{ height: 8 }} />
      <Monto label="Tope del mes (sobre el total compartido)" cta="Guardar tope" initial={cat ? String(cat.limit_cents / 100) : ""} show={show} onOk={async (c) => { if (!catId) { show("Elige la categoría."); return; } await C.putBudget(d.space.id, catId, c); show("Tope guardado."); onDone(); }} />
      {cat && <button className="btn ghost sm block" style={{ marginTop: 8 }} onClick={async () => { await C.putBudget(d.space.id, cat.id, 0); show("Tope quitado."); onDone(); }}>Quitar tope</button>}
    </>
  );
}

function NuevaMeta({ d, onDone, show }: { d: SpaceDetail; onDone: () => void; show: (m: string) => void }) {
  const [name, setName] = useState(""); const [emoji, setEmoji] = useState("🏖️"); const [target, setTarget] = useState(""); const [deadline, setDeadline] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <>
      <label className="lbl">Nombre</label><input className="field" placeholder="Viaje a Máncora" value={name} onChange={(e) => setName(e.target.value)} />
      <div className="chips" style={{ marginTop: 8 }}>{["🏖️", "🏠", "🚗", "💍", "🎓", "🛋️", "🎯"].map((e) => <button key={e} aria-pressed={emoji === e} onClick={() => setEmoji(e)}>{e}</button>)}</div>
      <label className="lbl" style={{ marginTop: 10 }}>Meta</label><input className="field kpi" inputMode="decimal" placeholder="3000" value={target} onChange={(e) => setTarget(e.target.value.replace(/[^\d.,]/g, ""))} />
      <label className="lbl" style={{ marginTop: 10 }}>Fecha (opcional)</label><input className="field" type="date" value={deadline} onChange={(e) => setDeadline(e.target.value)} />
      <button className="btn block" style={{ marginTop: 12 }} disabled={busy || !name || toCents(target) <= 0} onClick={async () => { setBusy(true); try { await C.createGoal(d.space.id, { name, emoji, target_cents: toCents(target), deadline: deadline || null }); show("Meta creada."); onDone(); } catch (e) { show(e instanceof Error ? e.message : "No se pudo"); } finally { setBusy(false); } }}>{busy ? "Creando…" : "Crear meta"}</button>
    </>
  );
}

function NuevaTarjeta({ d, onDone, show }: { d: SpaceDetail; onDone: () => void; show: (m: string) => void }) {
  const accs = useQuery(() => api.accounts(), []);
  const creditos = (accs.data?.items ?? []).filter((a: Account) => a.type === "credito");
  const others = d.members.filter((m) => !m.is_me);
  const [accountId, setAccountId] = useState(""); const [person, setPerson] = useState(others[0]?.name ?? ""); const [personUser, setPersonUser] = useState<string | null>(others[0]?.user_id ?? null);
  const [mode, setMode] = useState<CardMode>("yo_asumo"); const [tope, setTope] = useState(""); const [busy, setBusy] = useState(false);
  return (
    <>
      <label className="lbl">Tu tarjeta de crédito</label>
      {accs.data && creditos.length === 0 && <p className="hint">No tienes cuentas de crédito. Créala primero en Mi billetera.</p>}
      <select className="field" value={accountId} onChange={(e) => setAccountId(e.target.value)}><option value="">Elige…</option>{creditos.map((a: Account) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>
      <label className="lbl" style={{ marginTop: 10 }}>¿Quién la usa?</label>
      <div className="chips">{others.map((m) => <button key={m.user_id} aria-pressed={personUser === m.user_id} onClick={() => { setPerson(m.name); setPersonUser(m.user_id); }}>{m.name}</button>)}<button aria-pressed={personUser === null} onClick={() => { setPersonUser(null); setPerson(""); }}>Otra persona</button></div>
      {personUser === null && <input className="field" style={{ marginTop: 6 }} placeholder="Mamá" value={person} onChange={(e) => setPerson(e.target.value)} />}
      <label className="lbl" style={{ marginTop: 10 }}>¿Quién paga sus consumos? (se elige una vez)</label>
      {(Object.keys(MODE_LABEL) as CardMode[]).map((m) => <button key={m} className={`opt ${mode === m ? "sel" : ""}`} onClick={() => setMode(m)}><b>{m === "yo_asumo" ? "🙋" : m === "me_devuelve" ? <Icono n="prestamos" size={16} /> : <Icono n="duda" size={16} />}</b><span><b>{MODE_LABEL[m]}</b><br /><small className="muted">{MODE_HINT[m]}</small></span></button>)}
      <label className="lbl" style={{ marginTop: 10 }}>Tope de aviso al mes (opcional)</label><input className="field kpi" inputMode="decimal" placeholder="400" value={tope} onChange={(e) => setTope(e.target.value.replace(/[^\d.,]/g, ""))} />
      <p className="hint">Si pasa el tope, te avisa a ti, no a la persona.</p>
      <button className="btn block" style={{ marginTop: 12 }} disabled={busy || !accountId || !person} onClick={async () => { setBusy(true); try { await C.createCard(d.space.id, { account_id: accountId, person_name: person, person_user_id: personUser, mode, alert_limit_cents: toCents(tope) || null }); show("Tarjeta adicional lista."); onDone(); } catch (e) { show(e instanceof Error ? e.message : "No se pudo"); } finally { setBusy(false); } }}>{busy ? "Guardando…" : "Guardar"}</button>
    </>
  );
}

function ConfigTarjeta({ card, onDone, show }: { card: CardView; onDone: () => void; show: (m: string) => void }) {
  const [mode, setMode] = useState<CardMode>(card.mode); const [tope, setTope] = useState(card.alert_limit_cents ? String(card.alert_limit_cents / 100) : ""); const [busy, setBusy] = useState(false);
  return (
    <>
      <div className="lbl" style={{ marginBottom: 6 }}>Quién paga</div>
      {(Object.keys(MODE_LABEL) as CardMode[]).map((m) => <button key={m} className={`opt ${mode === m ? "sel" : ""}`} onClick={() => setMode(m)}><b>{m === "yo_asumo" ? "🙋" : m === "me_devuelve" ? <Icono n="prestamos" size={16} /> : <Icono n="duda" size={16} />}</b><span><b>{MODE_LABEL[m]}</b><br /><small className="muted">{MODE_HINT[m]}</small></span></button>)}
      <label className="lbl" style={{ marginTop: 10 }}>Tope de aviso (0 = sin aviso)</label><input className="field kpi" inputMode="decimal" value={tope} onChange={(e) => setTope(e.target.value.replace(/[^\d.,]/g, ""))} />
      <div className="row" style={{ border: 0, fontSize: 12 }}><span className="muted">Este mes {soles(card.month_cents)} · promedio 3 meses {soles(card.avg3_cents)}</span></div>
      <button className="btn block" style={{ marginTop: 10 }} disabled={busy} onClick={async () => { setBusy(true); try { await C.patchCard(card.id, { mode, alert_limit_cents: toCents(tope) || null }); show("Guardado."); onDone(); } catch (e) { show(e instanceof Error ? e.message : "No se pudo"); } finally { setBusy(false); } }}>{busy ? "Guardando…" : "Guardar"}</button>
      <button className="btn ghost sm block" style={{ marginTop: 8, color: "var(--bad)" }} onClick={async () => { await C.patchCard(card.id, { is_active: false }); show("Tarjeta adicional quitada."); onDone(); }}>Quitar esta adicional</button>
    </>
  );
}

function Consumo({ card, onDone, show }: { card: CardView; onDone: () => void; show: (m: string) => void }) {
  const cats = useGastoCats();
  const [monto, setMonto] = useState(""); const [merchant, setMerchant] = useState(""); const [catId, setCatId] = useState(""); const [mode, setMode] = useState<"yo_asumo" | "me_devuelve">(card.mode === "me_devuelve" ? "me_devuelve" : "yo_asumo"); const [busy, setBusy] = useState(false);
  return (
    <>
      <p className="hint" style={{ marginTop: 0 }}>Un consumo de {card.person_name} con tu {card.account_name}.</p>
      <label className="lbl">Monto</label><input className="field kpi" inputMode="decimal" value={monto} onChange={(e) => setMonto(e.target.value.replace(/[^\d.,]/g, ""))} style={{ fontSize: 22 }} />
      <label className="lbl" style={{ marginTop: 10 }}>Comercio</label><input className="field" placeholder="Metro" value={merchant} onChange={(e) => setMerchant(e.target.value)} />
      <label className="lbl" style={{ marginTop: 10 }}>Categoría</label><select className="field" value={catId} onChange={(e) => setCatId(e.target.value)}><option value="">Por clasificar</option>{cats.data?.map((c) => <option key={c.id} value={c.id}>{c.emoji} {c.name}</option>)}</select>
      {card.mode === "preguntar" && <><div className="lbl" style={{ marginTop: 10 }}>¿Quién lo paga?</div><div className="chips"><button aria-pressed={mode === "yo_asumo"} onClick={() => setMode("yo_asumo")}>Yo lo asumo</button><button aria-pressed={mode === "me_devuelve"} onClick={() => setMode("me_devuelve")}>Me lo devuelve</button></div></>}
      <button className="btn block" style={{ marginTop: 12 }} disabled={busy || toCents(monto) <= 0} onClick={async () => { setBusy(true); try { await C.consumo(card.id, { amount_cents: toCents(monto), merchant: merchant || null, category_id: catId || null, mode: card.mode === "preguntar" ? mode : undefined }); show(mode === "me_devuelve" && card.mode !== "yo_asumo" ? `${card.person_name} te debe ${soles(toCents(monto))}.` : "Consumo registrado con su etiqueta."); onDone(); } catch (e) { show(e instanceof Error ? e.message : "No se pudo"); } finally { setBusy(false); } }}>{busy ? "Guardando…" : "Registrar"}</button>
    </>
  );
}

function Pagar({ d, me, onDone, show }: { d: SpaceDetail; me: { user_id: string }; onDone: () => void; show: (m: string) => void }) {
  const mine = d.summary.debts.filter((x) => x.from_user_id === me.user_id || x.to_user_id === me.user_id);
  const [sel, setSel] = useState(mine[0]);
  if (!sel) return <p className="hint">Están al día.</p>;
  return (
    <>
      {mine.length > 1 && <div className="chips" style={{ marginBottom: 8 }}>{mine.map((x) => <button key={x.from_user_id + x.to_user_id} aria-pressed={x === sel} onClick={() => setSel(x)}>{nombre(x.from_name)} → {nombre(x.to_name)}</button>)}</div>}
      <p className="hint" style={{ marginTop: 0 }}>{sel.from_user_id === me.user_id ? `Le debes ${soles(sel.amount_cents)} a ${nombre(sel.to_name)}.` : `${nombre(sel.from_name)} te debe ${soles(sel.amount_cents)}.`} Registra lo que se pagó (Yape, efectivo, como sea) y el balance baja.</p>
      <Monto label="Monto pagado" cta="Registrar pago" initial={String(sel.amount_cents / 100)} show={show} onOk={async (c) => { await C.settle(d.space.id, sel.from_user_id, sel.to_user_id, c); show("Pago registrado."); onDone(); }} />
    </>
  );
}

function Reparto({ d, me, onDone, show }: { d: SpaceDetail; me: { user_id: string }; onDone: () => void; show: (m: string) => void }) {
  const [pct, setPct] = useState(d.members.find((m) => m.is_me)?.share_pct ?? 50);
  const others = d.members.filter((m) => !m.is_me);
  return (
    <>
      {d.members.map((m) => <div key={m.user_id} className="row"><span>{m.is_me ? "Tú" : m.name}{m.role === "owner" ? <small className="muted"> · creó el espacio</small> : ""}</span><b>{m.share_pct} %</b></div>)}
      <label className="lbl" style={{ marginTop: 10 }}>Tu porcentaje {others.length === 1 ? `(${nombre(others[0]?.name ?? "")} queda con el resto)` : ""}</label>
      <input className="field kpi" type="number" min={0} max={100} value={pct} onChange={(e) => setPct(Number(e.target.value))} />
      <div className="chips" style={{ marginTop: 6 }}>{[50, 60, 70].map((p) => <button key={p} aria-pressed={pct === p} onClick={() => setPct(p)}>{p} %</button>)}</div>
      <p className="hint">Se usa como reparto por defecto de cada gasto nuevo; cada gasto puede tener el suyo.</p>
      <button className="btn block" style={{ marginTop: 10 }} onClick={async () => { try { await C.setShare(d.space.id, me.user_id, pct); show("Reparto actualizado."); onDone(); } catch (e) { show(e instanceof Error ? e.message : "No se pudo"); } }}>Guardar</button>
    </>
  );
}

function CuentasCompartidas({ d, onChanged, show }: { d: SpaceDetail; onChanged: () => void; show: (m: string) => void }) {
  const accs = useQuery(() => api.accounts(), []);
  const mine = new Set(d.accounts.filter((a) => a.is_mine).map((a) => a.account_id));
  const theirs = d.accounts.filter((a) => !a.is_mine);
  const toggle = async (a: Account) => { try { await C.setAccount(d.space.id, a.id, !mine.has(a.id)); show(mine.has(a.id) ? `${a.name} ya no es compartida.` : `${a.name} marcada como compartida.`); onChanged(); } catch (e) { show(e instanceof Error ? e.message : "No se pudo"); } };
  return (
    <>
      <p className="hint" style={{ marginTop: 0 }}>Marca las cuentas desde donde pagan cosas de los dos. Cuando registres un gasto desde una de estas, LucaBot te pregunta “¿es compartido?”. Los demás ven el saldo de la cuenta, no tus otros movimientos.</p>
      <div className="lbl" style={{ margin: "8px 0 4px" }}>Tus cuentas</div>
      {accs.data?.items.filter((a) => a.currency !== "USD").map((a: Account) => <label key={a.id} className="row sw" style={{ cursor: "pointer" }}><span>{a.emoji} {a.name}<br /><small className="muted">{soles(a.balance_cents)}</small></span><i className={mine.has(a.id) ? "on" : ""} onClick={() => void toggle(a)} /></label>)}
      {theirs.length > 0 && <><div className="lbl" style={{ margin: "12px 0 4px" }}>De los demás</div>{theirs.map((a) => <div key={a.account_id} className="row"><span>{a.name}<br /><small className="muted">de {nombre(a.user_name)}</small></span><span className="amt">{soles(a.balance_cents)}</span></div>)}</>}
    </>
  );
}

