"use client";

import { Icono } from "@/components/Icono";
import { sym } from "@/lib/moneda";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import { apiReportes, type AdvisorMessage, type Decision, type Reacomodo, type SimInput, type SimPath, type Simulation, type Suggestion } from "@/lib/api.reportes";
import { fechaCorta, hora, soles } from "@/lib/format";
import { useQuery } from "@/components/useQuery";
import { Empty, ErrorCard, PageTitle, SkCard, Toast, useIsPC, useToast } from "@/components/ui";

type Tab = "sugerencias" | "alcanza" | "chat";

export default function Page() {
  return <Suspense fallback={<SkCard lines={6} />}><Asesor /></Suspense>;
}

function Asesor() {
  const sp = useSearchParams();
  const pc = useIsPC();
  const [tab, setTab] = useState<Tab>((["sugerencias", "alcanza", "chat"].includes(sp.get("t") ?? "") ? sp.get("t") : "sugerencias") as Tab);
  const q = useQuery(() => apiReportes.asesor(), []);
  const [toast, show] = useToast();
  const a = q.data;
  return (
    <div className="fade-up">
      <PageTitle extra={<Link href="/diagnostico" className="btn sm ghost"><Icono n="diagnostico" size={16} style={{ marginRight: 6 }} />Tu salud financiera</Link>}>Asesor IA</PageTitle>
      <div className="seg" role="tablist" style={{ marginBottom: 12 }}>
        <button role="tab" aria-selected={tab === "sugerencias"} onClick={() => setTab("sugerencias")}><Icono n="idea" size={16} style={{ marginRight: 6 }} />Sugerencias{a && a.suggestions_new ? ` · ${a.suggestions_new}` : ""}</button>
        <button role="tab" aria-selected={tab === "alcanza"} onClick={() => setTab("alcanza")}><Icono n="calcular" size={16} style={{ marginRight: 6 }} />¿Me alcanza?{a && a.decisions.some((d) => d.status === "esperando") ? " · ⏳" : ""}</button>
        <button role="tab" aria-selected={tab === "chat"} onClick={() => setTab("chat")}><Icono n="chat" size={16} style={{ marginRight: 6 }} />Pregúntale</button>
      </div>
      {q.error && <ErrorCard msg={q.error} retry={q.refetch} />}
      {tab === "sugerencias" && <Sugerencias pc={pc} show={show} retos={a?.retos_en_curso ?? []} />}
      {tab === "alcanza" && a && <Alcanza pc={pc} initial={a} show={show} onChange={q.refetch} prefill={sp.get("q") ?? sp.get("simular") ?? ""} />}
      {tab === "chat" && a && <Chat pc={pc} initial={a.messages} hasLlm={a.has_llm} quota={a.quota} prefill={sp.get("q") ?? ""} />}
      {!a && !q.error && tab !== "sugerencias" && <SkCard lines={5} />}
      <Toast msg={toast} />
    </div>
  );
}

/* ---------- Sugerencias con estado y "cómo se calculó" ---------- */

function RetosCard({ retos }: { retos: { id: string; name: string; end_date: string; points: number }[] }) {
  return (
    <div className="card" style={{ borderLeft: "4px solid var(--teal)" }}>
      <div className="row" style={{ border: 0, padding: "0 0 4px" }}><span className="lbl"><Icono n="presupuestos" size={16} style={{ marginRight: 6 }} />Retos en curso · {retos.length}</span><Link href="/gamificacion?t=retos" className="btn sm ghost">{retos.length ? "Ver" : "+ Nuevo reto"} ›</Link></div>
      {retos.length === 0 && <small className="muted">Un consejo se vuelve reto cuando se puede medir desde tus gastos (Taxis máximo {sym()} 30 al día, 7 días sin Delivery). Se mide solo; cumplirlo da PL.</small>}
      {retos.map((r) => <div className="row" key={r.id}><span>{r.name}<br /><small className="muted">hasta {fechaCorta(r.end_date)}</small></span><span className="chip c-teal">+{r.points} PL</span></div>)}
    </div>
  );
}

function Sugerencias({ pc, show, retos }: { pc: boolean; show: (m: string) => void; retos: { id: string; name: string; end_date: string; points: number }[] }) {
  const q = useQuery(() => apiReportes.sugerencias(), []);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  if (q.error) return <ErrorCard msg={q.error} retry={q.refetch} />;
  if (!q.data) return <SkCard lines={4} />;
  const items = q.data.items;
  async function marcar(s: Suggestion, status: Suggestion["status"], msg: string) {
    try {
      const r = await apiReportes.marcarSugerencia(s.id, status);
      q.setData((d) => d ? { items: d.items.map((x) => (x.id === s.id ? r : x)) } : d);
      if (msg) show(msg);
    } catch (e) { show(e instanceof Error ? e.message : "No se pudo"); }
  }
  const toggle = (s: Suggestion) => { setOpen((o) => ({ ...o, [s.id]: !o[s.id] })); if (s.status === "nueva") void marcar(s, "vista", ""); };
  const nuevas = items.filter((s) => s.status === "nueva" || s.status === "vista");
  const cerradas = items.filter((s) => s.status === "aplicada" || s.status === "descartada");
  const chip: Record<Suggestion["status"], [string, string]> = { nueva: ["Nueva", "c-pur"], vista: ["Vista", "c-line"], aplicada: ["Aplicada", "c-ok"], descartada: ["Descartada", "c-line"] };
  const Card = ({ s }: { s: Suggestion }) => (
    <div className="card" style={{ borderLeft: `4px solid ${s.rule_key.startsWith("categoria_roja") ? "var(--bad)" : s.rule_key.startsWith("meta") ? "var(--warn)" : "var(--purple)"}`, opacity: s.status === "descartada" ? 0.7 : 1 }}>
      <div className="row" style={{ border: 0, padding: "0 0 2px" }}><b>{s.title}</b><span className={`chip ${chip[s.status][1]}`}>{chip[s.status][0]}</span></div>
      <p className="hint" style={{ margin: "0 0 8px", fontSize: 13, color: "var(--fg)" }}>{s.body}</p>
      <button className="link" style={{ background: "none", border: 0, padding: 0, cursor: "pointer" }} onClick={() => toggle(s)}>{open[s.id] ? "Ocultar cómo se calculó ▴" : "¿Cómo se calculó? ▾"}</button>
      {open[s.id] && <div className="rp-calc">{s.how_calculated}</div>}
      {(s.status === "nueva" || s.status === "vista") && (
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginTop: 8 }}>
          {s.rule_key.startsWith("sin_presupuesto") || s.rule_key.startsWith("categoria_roja") || s.rule_key.startsWith("repaso") || s.rule_key.startsWith("estacional") ? <Link href="/presupuestos" className="btn sm" onClick={() => void marcar(s, "aplicada", "")}>{s.rule_key.startsWith("repaso") || s.rule_key.startsWith("estacional") ? "Aplicar en Presupuestos" : "Ir a Presupuestos"}</Link>
            : s.rule_key.startsWith("meta") ? <Link href="/metas" className="btn sm" onClick={() => void marcar(s, "aplicada", "")}>Ver la meta</Link>
            : s.rule_key === "ingreso_extra" || s.rule_key === "sueldo_llego" ? <Link href="/asesor?t=alcanza" className="btn sm" onClick={() => void marcar(s, "vista", "")}><Icono n="calcular" size={16} style={{ marginRight: 6 }} />¿Me alcanza…?</Link>
            : s.rule_key.startsWith("sobrante") ? <button className="btn sm" onClick={() => void marcar(s, "aplicada", "Anotado. Cuando registres la transferencia queda confirmada; si no la veo en 2 días te lo recuerdo.")}>Sí, lo paso</button>
            : <button className="btn sm" onClick={() => void marcar(s, "aplicada", "Marcada como aplicada.")}>Lo aplico</button>}
          <button className="btn sm ghost" onClick={() => void marcar(s, "descartada", "Descartada. No te la vuelvo a mostrar este mes.")}>{s.rule_key === "ingreso_extra" || s.rule_key === "sueldo_llego" ? "Seguir el plan" : "Descartar"}</button>
        </div>
      )}
    </div>
  );
  if (!items.length) return <div style={{ display: "grid", gap: 10 }}><Empty icono="brote" title="Todo al día" example="Las sugerencias aparecen cuando una categoría se pone en rojo, la hormiga sube, falta un tope, una meta va atrasada, llega un ingreso extra o toca el repaso del mes. Se calculan con tus números, no con promedios." action={<Link href="/presupuestos" className="btn sm">Poner topes</Link>} /><RetosCard retos={retos} /></div>;
  return (
    <div style={{ display: "grid", gap: 10, gridTemplateColumns: pc ? "1.2fr 1fr" : "1fr", alignItems: "start" }}>
      <div style={{ display: "grid", gap: 10 }}>
        <div className="lbl">Nuevas · {nuevas.length}</div>
        {nuevas.length === 0 && <small className="muted">Todo revisado. Las nuevas aparecen cuando cambien tus números.</small>}
        {nuevas.map((s) => <Card key={s.id} s={s} />)}
      </div>
      <div style={{ display: "grid", gap: 10 }}>
        <div className="lbl">En curso</div>
        <RetosCard retos={retos} />
        {cerradas.length > 0 && <><div className="lbl">Cerradas</div>{cerradas.map((s) => <Card key={s.id} s={s} />)}</>}
      </div>
    </div>
  );
}

/* ---------- ¿Me alcanza? ---------- */

function Alcanza({ pc, initial, show, onChange, prefill }: { pc: boolean; initial: { decisions: Decision[]; messages: AdvisorMessage[]; cooling_hours: number }; show: (m: string) => void; onChange: () => void; prefill: string }) {
  const [what, setWhat] = useState(prefill);
  const [monto, setMonto] = useState("");
  const [mode, setMode] = useState<"contado" | "cuotas">("contado");
  const [cuotas, setCuotas] = useState("12");
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<{ simulation: Simulation; text: string } | null>(null);
  const [decisions, setDecisions] = useState(initial.decisions);
  const [esperada, setEsperada] = useState(false);
  const anteriores = initial.messages.filter((m) => m.role === "assistant" && m.meta?.kind === "simulacion").slice(-5).reverse();

  function input(): SimInput | null {
    const cents = Math.round(Number(monto.replace(/,/g, "")) * 100);
    if (!what.trim() || !Number.isFinite(cents) || cents <= 0) { show("Dime qué quieres comprar y cuánto cuesta."); return null; }
    return { what: what.trim(), amount_cents: cents, mode, installments: mode === "cuotas" ? Math.max(2, Math.min(60, Number(cuotas) || 12)) : null };
  }
  async function simular() {
    const b = input(); if (!b) return;
    setBusy(true); setEsperada(false);
    try { setRes(await apiReportes.simular(b)); } catch (e) { show(e instanceof Error ? e.message : "No se pudo simular"); } finally { setBusy(false); }
  }
  async function esperar48() {
    const b = input(); if (!b || !res) return;
    setBusy(true);
    try { const d = await apiReportes.esperar48({ ...b, simulation: res.simulation }); setDecisions((ds) => [d, ...ds]); setEsperada(true); show("Queda en Decisiones en espera. Te avisamos en 48 h."); onChange(); }
    catch (e) { show(e instanceof Error ? e.message : "No se pudo guardar"); } finally { setBusy(false); }
  }
  async function decidir(d: Decision, status: Decision["status"], msg: string) {
    try { const r = await apiReportes.decidir(d.id, status); setDecisions((ds) => ds.map((x) => (x.id === d.id ? r : x))); show(msg); onChange(); }
    catch (e) { show(e instanceof Error ? e.message : "No se pudo"); }
  }
  const form = (
    <div className="card" style={{ borderLeft: "4px solid var(--teal)" }}>
      <div className="lbl"><Icono n="calcular" size={16} style={{ marginRight: 6 }} />¿Me alcanza?</div>
      <p className="hint" style={{ margin: "2px 0 8px" }}>Antes de comprar algo grande, pregúntame. Lo simulo con tus números, no con promedios. No te digo que no: te digo cuánto cuesta decidirlo.</p>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 120px", gap: 8 }}>
        <input className="field" placeholder="¿Qué quieres comprar? Ej.: moto" value={what} onChange={(e) => setWhat(e.target.value)} />
        <input className="field" inputMode="decimal" placeholder={`${sym()} 8,000`} value={monto} onChange={(e) => setMonto(e.target.value)} />
      </div>
      <div style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 8, flexWrap: "wrap" }}>
        <div className="seg"><button aria-pressed={mode === "contado"} onClick={() => setMode("contado")}>Hoy, al contado</button><button aria-pressed={mode === "cuotas"} onClick={() => setMode("cuotas")}>En cuotas</button></div>
        {mode === "cuotas" && <label style={{ fontSize: 13 }}>N.º <input className="field" inputMode="numeric" value={cuotas} onChange={(e) => setCuotas(e.target.value)} style={{ width: 70, display: "inline-block", minHeight: 36, padding: "6px 10px", marginLeft: 4 }} /></label>}
        <button className="btn" style={{ marginLeft: "auto" }} onClick={simular} disabled={busy}>{busy ? "Simulando…" : "Simular"}</button>
      </div>
      <div className="chips" style={{ marginTop: 8 }}>
        {([["Moto", "8000"], ["iPhone", "4500"], ["Viaje", "2000"]] as const).map(([w, m]) => <button key={w} onClick={() => { setWhat(w); setMonto(m); }}>{w} {m}</button>)}
      </div>
    </div>
  );
  const espera = decisions.filter((d) => d.status === "esperando");
  const cerradas = decisions.filter((d) => d.status !== "esperando").slice(0, 5);
  const lado = (
    <>
      {espera.length > 0 && (
        <div className="card">
          <div className="lbl"><Icono n="espera" size={16} style={{ marginRight: 6 }} />Decisiones en espera · {espera.length}</div>
          {espera.map((d) => {
            const h = d.remind_at ? Math.max(0, Math.round((new Date(d.remind_at).getTime() - Date.now()) / 36e5)) : 0;
            return (
              <div key={d.id} style={{ padding: "8px 0", borderBottom: "1px solid var(--line)" }}>
                <div className="row" style={{ border: 0, padding: 0 }}><span>{d.what} · {soles(d.amount_cents)}<br /><small className="muted">{d.remind_at ? `Te avisamos el ${fechaCorta(d.remind_at)} a las ${hora(d.remind_at)} · faltan ${h} h` : ""}</small></span><span className="chip c-warn">{initial.cooling_hours} h</span></div>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 6, marginTop: 6 }}>
                  <button className="btn sm ghost" onClick={() => void decidir(d, "descartada", "Anotado: ya no la quieres.")}>Ya no</button>
                  <button className="btn sm ghost" onClick={() => void decidir(d, "esperar_meta", "Espera a su meta. 0 impacto hoy.")}>Esperar</button>
                  <button className="btn sm ghost" onClick={() => void decidir(d, "comprar", "Es tu decisión. Regístrala cuando la hagas.")}>Comprar igual</button>
                </div>
              </div>
            );
          })}
          <p className="hint">Cuando venza el plazo te preguntamos si la sigues queriendo, con la simulación recalculada.</p>
        </div>
      )}
      {(anteriores.length > 0 || cerradas.length > 0) && (
        <div className="card">
          <div className="lbl">Simulaciones anteriores</div>
          {cerradas.map((d) => <div className="row" key={d.id}><span>{d.what} {soles(d.amount_cents)} · {fechaCorta(d.created_at)}</span><small className="muted">{d.status === "descartada" ? "ya no" : d.status === "comprar" ? "compraste igual" : "esperas a la meta"}</small></div>)}
          {anteriores.map((m) => { const s = m.meta?.simulation as Simulation | undefined; return s ? <div className="row" key={m.id}><span>{s.what} {soles(s.amount_cents)} · {fechaCorta(m.created_at)}</span><small className="muted">{s.paths.find((p) => p.recommended)?.title ?? ""}</small></div> : null; })}
        </div>
      )}
      {espera.length === 0 && anteriores.length === 0 && cerradas.length === 0 && <div className="card"><small className="muted">Decisiones en espera y simulaciones anteriores aparecen aquí cuando exista la primera.</small></div>}
    </>
  );
  const resultado = res && <Resultado sim={res.simulation} text={res.text} busy={busy} esperada={esperada} onEsperar={esperar48} coolingHours={initial.cooling_hours} />;
  return pc
    ? <div style={{ display: "grid", gridTemplateColumns: "1fr 1.1fr", gap: 12, alignItems: "start" }}><div style={{ display: "grid", gap: 10 }}>{form}{lado}</div><div style={{ display: "grid", gap: 10 }}>{resultado ?? <Empty icono="tocar" title="Prueba con uno de esos" example="Son tus datos reales. Un toque y ves la simulación completa con los tres caminos." />}</div></div>
    : <div style={{ display: "grid", gap: 10 }}>{form}{resultado}{lado}</div>;
}

function Resultado({ sim, text, busy, esperada, onEsperar, coolingHours }: { sim: Simulation; text: string; busy: boolean; esperada: boolean; onEsperar: () => void; coolingHours: number }) {
  const c = sim.paths[0] as SimPath;
  const neg = (v: number) => ({ color: v < 0 ? "var(--bad)" : "var(--fg)" });
  const chipOf: Record<string, string> = { rojo: "c-bad", ajustado: "c-warn", ok: "c-ok", "0 impacto": "c-ok" };
  const [decidir, setDecidir] = useState(false);
  const [re, setRe] = useState<Reacomodo | null>(null);
  const comprarIgual = async () => { setDecidir(true); try { setRe(await apiReportes.reacomodar(sim)); } catch { setRe(null); } };
  return (
    <>
      <div className="card" style={{ borderLeft: "4px solid var(--teal)" }}>
        <div className="row" style={{ border: 0, padding: "0 0 4px" }}><span className="lbl">¿Me alcanza? · {sim.what} · {soles(sim.amount_cents)} · {sim.mode === "cuotas" ? `${sim.installments} cuotas` : "hoy"}</span><span className="chip c-warn">Simulación</span></div>
        <p className="hint" style={{ margin: "0 0 8px", fontSize: 13, color: "var(--fg)" }}>{text}</p>
        <div className="row"><span><Icono n="efectivo" size={16} style={{ marginRight: 6 }} />Libre para gastar</span><span style={{ textAlign: "right", fontSize: 12 }}>{soles(sim.context.libre_cents)} → <b style={neg(c.libre_this_cents)}>{soles(c.libre_this_cents)}</b> en {sim.context.month_label}{c.libre_next_cents < 0 ? ` · ${sim.context.next_month_label} en rojo también` : ""}</span></div>
        <div className="row"><span><Icono n="fondo" size={16} style={{ marginRight: 6 }} />Fondo de emergencia</span><span style={{ textAlign: "right", fontSize: 12 }}>{sim.fondo_meses_antes} meses de gastos → <b style={{ color: c.fondo_meses_despues < 3 ? "var(--bad)" : "var(--fg)" }}>{c.fondo_meses_despues} meses</b> ({soles(sim.context.ahorrado_cents)} → {soles(Math.max(0, sim.context.ahorrado_cents - (c.savings_used_cents ?? 0)))})</span></div>
        {sim.goal && <div className="row"><span><Icono n="metas" size={16} style={{ marginRight: 6 }} />Meta {sim.goal.emoji} {sim.goal.name}</span><span style={{ textAlign: "right", fontSize: 12 }}>{sim.goal.delay_months > 0 ? <>Se atrasa <b>{sim.goal.delay_months} mes(es)</b> si usas el fondo</> : sim.goal.missing_cents > 0 ? <>Faltan {soles(sim.goal.missing_cents)} · {soles(sim.goal.monthly_cents)} al mes</> : "Ya está completa"}</span></div>}
        <div className="row" style={{ border: 0 }}><span><Icono n="inversiones" size={16} style={{ marginRight: 6 }} />Forecast del mes</span><span style={{ textAlign: "right", fontSize: 12 }}>Cierras {sim.context.month_label} en <b style={neg(c.forecast_close_cents)}>{soles(c.forecast_close_cents)}</b> en vez de {soles(sim.context.forecast_close_cents)}</span></div>
      </div>
      <div className="card">
        <div className="lbl">Tres caminos, con número</div>
        {sim.paths.map((p) => (
          <div key={p.key} className={`rp-path ${p.recommended ? "on" : ""}`}>
            <div className="row" style={{ border: 0, padding: 0 }}><b>{p.recommended ? "◉" : "○"} {p.title}</b><span className={`chip ${chipOf[p.label]}`} style={{ fontSize: 10 }}>{p.label}{p.recommended ? " · recomendado" : ""}</span></div>
            <small className="muted">{p.summary}</small>
          </div>
        ))}
        <p className="hint">Si decides comprar igual, LucaBot no bloquea: registra la compra y te ayuda a mover la meta y ajustar topes. Es el mismo motor del forecast de Flujo con un gasto hipotético adentro. Cuotas con TEA {sim.paths[1]?.tea_pct ?? 45} % de referencia.</p>
      </div>
      {sim.cooling && !esperada && !decidir && (
        <div className="card" style={{ borderLeft: "4px solid var(--warn)" }}>
          <div className="lbl"><Icono n="espera" size={16} style={{ marginRight: 6 }} />Paso final · esta compra es el {sim.pct_of_income} % de tu ingreso (pasa el 30 %)</div>
          <p className="hint" style={{ margin: "2px 0 8px", fontSize: 13, color: "var(--fg)" }}>¿Esperamos {coolingHours} horas? Te lo recordamos con esto mismo actualizado. Buena parte de las compras impulsivas no sobreviven dos días.</p>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
            <button className="btn sm" onClick={onEsperar} disabled={busy}>Esperar {coolingHours} h</button>
            <button className="btn sm ghost" onClick={comprarIgual}>Comprar igual y reacomodar</button>
          </div>
        </div>
      )}
      {esperada && <div className="card" style={{ borderLeft: "4px solid var(--ok)" }}><b>Queda en espera.</b> <small className="muted">En {coolingHours} h te preguntamos si la sigues queriendo, con los tres caminos recalculados.</small></div>}
      {!sim.cooling && !decidir && <div className="rp-grid2"><button className="btn sm ghost" onClick={comprarIgual}>Comprar igual y reacomodar</button></div>}
      {decidir && (
        <div className="card" style={{ borderLeft: "4px solid var(--teal)" }}>
          <div className="lbl">{re?.title ?? "Es tu decisión"}</div>
          {re ? <>
            {re.items.map((it) => <div className="row" key={it.text}><span>{it.emoji} {it.text}</span><Link href={it.href} className="btn sm ghost">Ir ›</Link></div>)}
            <p className="hint">{re.note}</p>
          </> : <small className="muted">Camino recomendado: {sim.paths.find((p) => p.recommended)?.title}. Si compras, regístralo como siempre y te ayudo a reacomodar.</small>}
        </div>
      )}
    </>
  );
}

/* ---------- Chat ---------- */

function Chat({ pc, initial, hasLlm, quota, prefill = "" }: { pc: boolean; initial: AdvisorMessage[]; hasLlm: boolean; quota?: { used: number; limit: number | null; beta: boolean; plan: string }; prefill?: string }) {
  const [usadas, setUsadas] = useState(quota?.used ?? 0);
  const [msgs, setMsgs] = useState(initial);
  const [text, setText] = useState(prefill); // "Ir a Asesor IA" desde Pregúntale llega con el texto (?q=)
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ block: "nearest" }); }, [msgs.length]);
  async function enviar(t = text) {
    const m = t.trim(); if (!m || busy) return;
    setBusy(true); setErr(null); setText("");
    const tmp: AdvisorMessage = { id: -Date.now(), role: "user", content: m, meta: null, created_at: new Date().toISOString() };
    setMsgs((x) => [...x, tmp]);
    try { const r = await apiReportes.preguntar(m); setMsgs((x) => [...x.filter((y) => y.id !== tmp.id), r.user, r.assistant]); setUsadas((n) => n + 1); }
    catch (e) { setErr(e instanceof Error ? e.message : "No se pudo enviar"); setMsgs((x) => x.filter((y) => y.id !== tmp.id)); setText(m); }
    finally { setBusy(false); }
  }
  const sugeridas = ["📊 ¿Cómo voy este mes?", "💰 ¿Qué recorto primero?", "🎯 ¿Llego a mi meta a tiempo?"];
  return (
    <div className="card" style={{ minHeight: pc ? 420 : 320, display: "flex", flexDirection: "column" }}>
      {!hasLlm && <div className="chip c-warn" style={{ alignSelf: "flex-start", marginBottom: 8, whiteSpace: "normal" }}>El modelo no está activo en este servidor: las respuestas serán un aviso. “¿Me alcanza?” y Sugerencias funcionan igual.</div>}
      <div className="rp-chat" style={{ flex: 1 }}>
        {msgs.length === 0 && <div className="rp-bub ai">Hola, soy tu Asesor IA. Trabajo con tus números reales de este mes. ¿Qué revisamos?</div>}
        {msgs.map((m) => <div key={m.id} className={`rp-bub ${m.role === "user" ? "me" : "ai"}`}>{m.content}</div>)}
        {busy && <div className="rp-bub ai muted">Pensando con tus números…</div>}
        <div ref={end} />
      </div>
      {msgs.length < 2 && <div className="chips" style={{ margin: "8px 0" }}>{sugeridas.map((s) => <button key={s} onClick={() => void enviar(s.slice(2))}>{s}</button>)}</div>}
      {err && <p className="hint" style={{ color: "var(--bad)" }}>{err}</p>}
      <form style={{ display: "flex", gap: 8, marginTop: 10 }} onSubmit={(e) => { e.preventDefault(); void enviar(); }}>
        <input className="field" placeholder="Escribe tu pregunta…" value={text} onChange={(e) => setText(e.target.value)} disabled={busy} />
        <button className="btn" type="submit" disabled={busy || !text.trim()}>Enviar</button>
      </form>
      <p className="hint">Responde solo con tus datos: resumen del mes, presupuestos, metas, compromisos y tus últimos movimientos. Nunca ve los de otra persona.</p>
      {quota && <p className="hint">{quota.beta || quota.limit === null ? `${usadas} ${usadas === 1 ? "consulta" : "consultas"} este mes · ${quota.beta ? "beta: sin límite" : "Ultra: ilimitado"}` : `Pro: te quedan ${Math.max(0, quota.limit - usadas)} de ${quota.limit} consultas este mes`}</p>}
    </div>
  );
}
