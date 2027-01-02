"use client";

import { Icono } from "@/components/Icono";
import { sym } from "@/lib/moneda";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { api, hoy } from "@/lib/api";
import { apiMetas, aCentavos, type GoalDetail, type GoalView, type GoalInput, type Rhythm, type Suggestion } from "@/lib/api.metas";
import { fechaCorta, mesNombre, soles } from "@/lib/format";
import type { Account } from "@/lib/types";
import { useQuery } from "@/components/useQuery";
import { Sheet } from "@/components/Sheet";
import { Empty, ErrorCard, PageTitle, SkCard, Toast, useToast } from "@/components/ui";

const RITMO: Record<Rhythm, { label: string; cada: string }> = { mensual: { label: "Mensual", cada: "al mes" }, semanal: { label: "Semanal", cada: "a la semana" }, diario: { label: "Diario", cada: "al día" } };
const CORTO: Record<Rhythm, string> = { mensual: "al mes", semanal: "por semana", diario: "al día" };
const plazoTxt = (m: number) => m < 12 ? `${m} meses` : m === 12 ? "1 año" : `${m / 12} años`;
const cuanto = (iso: string) => { const dias = Math.round((Date.parse(iso) - Date.parse(hoy().toISOString().slice(0, 10))) / 86400000); const m = Math.round(dias / 30.4); return dias < 45 ? `${dias} días` : m < 12 ? `${m} meses` : m === 12 ? "1 año" : m < 24 ? `1 año y ${m - 12} ${m === 13 ? "mes" : "meses"}` : `${Math.floor(m / 12)} años${m % 12 ? ` y ${m % 12} ${m % 12 === 1 ? "mes" : "meses"}` : ""}`; };
/** Fecha corta; lleva el año cuando no es el actual ("2 feb 2029") */
const fechaMeta = (iso: string) => iso.slice(0, 4) === String(hoy().getFullYear()) ? fechaCorta(iso) : `${fechaCorta(iso)} ${iso.slice(0, 4)}`;
const conAnio = (iso: string) => `${fechaCorta(iso)} ${iso.slice(0, 4)}`;
const EMOJIS = ["🎯", "✈️", "💎", "🏠", "🚗", "🏍️", "💻", "🎓", "👶", "💍", "🏖️", "🛡️"];
const PRIORIDAD = ["", "Muy importante", "Importante", "Cuando se pueda"];

export default function Metas() {
  const q = useQuery(() => apiMetas.goals(), []);
  const accs = useQuery(() => api.accounts(), []);
  const [edit, setEdit] = useState<GoalView | "nueva" | null>(null);
  const [aporte, setAporte] = useState<GoalView | null>(null);
  const [ficha, setFicha] = useState<string | null>(null);
  const [orden, setOrden] = useState(false);
  const [toast, show] = useToast();
  const refresh = () => { apiMetas.invalidate(); void q.refetch(); };

  const data = q.data;
  const activas = useMemo(() => (data?.items ?? []).filter((g) => g.status !== "completada").sort((a, b) => a.priority - b.priority || (a.status === "pausada" ? 1 : -1)), [data]);
  const completas = useMemo(() => (data?.items ?? []).filter((g) => g.status === "completada"), [data]);
  const principal = activas.find((g) => g.status === "activa") ?? null;
  const fichaGoal = activas.find((g) => g.id === ficha) ?? activas[0] ?? null;
  const hd = hoy();
  const todayStr = `${hd.getFullYear()}-${String(hd.getMonth() + 1).padStart(2, "0")}-${String(hd.getDate()).padStart(2, "0")}`;

  async function accion(g: GoalView, a: "pausar" | "reanudar" | "completar") {
    try {
      await apiMetas.goalAction(g.id, a);
      show(a === "pausar" ? `${g.name} en pausa: ya no descuenta de tu Libre.` : a === "reanudar" ? `${g.name} activa otra vez.` : `🎉 ${g.name} completada.`);
      refresh();
    } catch (e) { show(e instanceof Error ? e.message : "No se pudo"); }
  }

  return (
    <div className="fade-up">
      <PageTitle extra={<button className="btn sm" onClick={() => setEdit("nueva")}>+ Nueva meta</button>}>Mis metas</PageTitle>
      {q.error && <ErrorCard msg={q.error} retry={q.refetch} />}
      {q.loading && !data && <div style={{ display: "grid", gap: 10 }}><SkCard lines={2} /><SkCard lines={3} /></div>}
      {data && activas.length === 0 && completas.length === 0 && (
        <Empty icono="metas" title="Todavía no tienes metas" example={`Ej.: Viaje a Cusco ${sym()} 2,000 para julio. Te digo cuánto apartar al mes, a la semana o al día, y ese aporte se descuenta de tu Libre antes de gastar. También puedes decirle a LucaBot “meta cusco 2000 julio”.`} action={<button className="btn sm" onClick={() => setEdit("nueva")}>Crear mi primera meta</button>} />
      )}
      {data && principal && (
        <div className="card mt-hero" style={{ marginBottom: 10 }}>
          <div>
            <div className="lbl">Meta principal</div>
            <b style={{ fontSize: 18 }}>{principal.emoji} {principal.name}</b>
            <div style={{ fontSize: 12 }}>Prioridad {principal.priority} · {principal.pct} %{principal.days_left !== null && principal.days_left >= 0 ? ` · faltan ${principal.days_left} días` : ""}</div>
          </div>
        </div>
      )}
      {data && data.month_pending_cents > 0 && (
        <div className="card" style={{ marginBottom: 10, borderLeft: "4px solid var(--teal)" }}>
          <div className="row" style={{ border: 0, padding: 0 }}><span>Aportes pendientes este mes</span><b className="tnum">{soles(data.month_pending_cents)}</b></div>
          <p className="hint">Ya están descontados de tu Libre para gastar. Cuando aportes, el Libre no cambia: solo se mueve de “pendiente” a tu ahorro.</p>
        </div>
      )}
      <div style={{ display: "grid", gap: 10, gridTemplateColumns: "repeat(auto-fill, minmax(280px, 1fr))" }}>
        {activas.map((g) => (
          <div className="card" key={g.id} style={{ borderColor: g.priority === 1 && g.status === "activa" ? "var(--teal)" : undefined, opacity: g.status === "pausada" ? 0.8 : 1 }}>
            <div className="row" style={{ border: 0, padding: "0 0 4px" }}>
              <b>{g.emoji} {g.name}</b>
              <span style={{ display: "flex", gap: 6 }}>
                {g.status === "pausada" && <span className="chip c-warn"><Icono n="pausar" size={16} style={{ marginRight: 6 }} />pausada</span>}
                <span className="chip c-pur" title={PRIORIDAD[g.priority] ?? ""}>prioridad {g.priority}</span>
              </span>
            </div>
            <p className="mt-sub">{PRIORIDAD[g.priority] ?? ""}{g.deadline ? ` · para el ${fechaMeta(g.deadline)}` : ""}</p>
            <div className="bar"><i style={{ width: `${g.pct}%`, background: g.status === "pausada" ? "var(--muted)" : undefined }} /></div>
            <div className="row" style={{ border: 0, padding: "6px 0 0", fontSize: 12, color: "var(--muted)" }}>
              <span>{soles(g.saved_cents)} / {soles(g.target_cents)}</span>
              <span>{g.pct} %{g.days_left !== null ? (g.days_left >= 0 ? ` · faltan ${g.days_left} días` : ` · venció hace ${-g.days_left} días`) : ""}</span>
            </div>
            {g.period_cents > 0 && (
              <div className="row" style={{ border: 0, padding: "4px 0 0", fontSize: 12 }}>
                <span><Icono n="repetir" size={16} style={{ marginRight: 6 }} />{soles(g.period_cents)} {RITMO[g.rhythm].cada}{g.next_due ? ` · próximo ${fechaCorta(g.next_due)}` : ""}</span>
                <span style={{ color: g.pending_period_cents > 0 ? "var(--warn-t)" : "var(--muted)" }}>{g.pending_period_cents > 0 ? `falta ${soles(g.pending_period_cents)}` : "se descuenta de tu Libre"}</span>
              </div>
            )}
            {g.period_cents <= 0 && g.status === "activa" && <p className="hint" style={{ margin: "6px 0 0" }}>Sin ritmo todavía: toca Editar y elige cuánto apartar al mes, a la semana o al día.</p>}
            {g.eta && g.status === "activa" && (
              <p className="hint" style={{ margin: "6px 0 0" }}>A este ritmo llegas el {fechaMeta(g.eta)}{g.on_track === false ? " · después de tu fecha: sube el aporte" : g.on_track ? " · antes de tu fecha ✓" : ""}</p>
            )}
            <div className="mt-actions">
              <button className="btn sm" onClick={() => setAporte(g)} disabled={g.status !== "activa"}>Aportar</button>
              <button className="btn sm ghost" onClick={() => setEdit(g)}>Editar</button>
              {g.status === "activa" ? <button className="btn sm ghost" onClick={() => accion(g, "pausar")}>Pausar</button> : <button className="btn sm ghost" onClick={() => accion(g, "reanudar")}>Reanudar</button>}
              <button className="btn sm ghost" onClick={() => accion(g, "completar")}>Completar</button>
              <Link href={`/asesor?simular=${encodeURIComponent(`¿Me alcanza para adelantar ${g.name} (${soles(g.left_cents)} que faltan)${g.deadline ? ` antes del ${fechaMeta(g.deadline)}` : ""}?`)}`} className="btn sm ghost" style={{ gridColumn: "1 / -1" }}><Icono n="calcular" size={16} style={{ marginRight: 6 }} />Simular adelanto</Link>
            </div>
          </div>
        ))}
      </div>
      {data && activas.length > 0 && (
        <div className="card" style={{ marginTop: 10 }}>
          <div className="lbl" style={{ marginBottom: 4 }}>Cuando sobra plata a fin de mes</div>
          <div className="row" style={{ border: 0, padding: 0, gap: 10 }}>
            <span style={{ fontSize: 13 }}>El sobrante va primero a la prioridad 1{principal ? ` (${principal.emoji} ${principal.name})` : ""} hasta completarla; luego a la 2. LucaBot te lo <b>sugiere</b> por WhatsApp al cerrar el mes, nunca mueve plata solo.</span>
            <button className="btn sm ghost" style={{ whiteSpace: "nowrap" }} onClick={() => setOrden(true)}>Cambiar orden</button>
          </div>
        </div>
      )}
      {data && fichaGoal && (
        <>
          <div className="chips" style={{ marginTop: 10 }}>
            {activas.map((g) => <button key={g.id} aria-pressed={fichaGoal.id === g.id} onClick={() => setFicha(g.id)}>{g.emoji} {g.name}</button>)}
          </div>
          <Ficha goal={fichaGoal} onSubir={(g) => setEdit(g)} onAportar={(g) => setAporte(g)} />
          <Gantt goals={activas} today={todayStr} />
        </>
      )}
      {data && data.upcoming.length > 0 && (
        <div className="card" style={{ marginTop: 10 }}>
          <div className="lbl" style={{ marginBottom: 4 }}>Próximos aportes · todas las metas</div>
          {data.upcoming.slice(0, 8).map((u, i) => (
            <div className="row" key={`${u.goal_id}-${u.due}-${i}`}><span><small className="muted">{fechaCorta(u.due)}</small><br />{u.emoji} {u.name}</span><span className="amt pos">+{soles(u.amount_cents)}</span></div>
          ))}
          <p className="hint">Se descuentan de tu Libre el día que tocan. Si un mes no alcanza, en la meta puedes aportar menos o saltar ese aporte.</p>
        </div>
      )}
      {completas.length > 0 && (
        <div className="card" style={{ marginTop: 10, opacity: 0.85 }}>
          <div className="lbl" style={{ marginBottom: 4 }}>Completadas</div>
          {completas.map((g) => <div className="row" key={g.id}><span><Icono n="hecho" size={16} style={{ marginRight: 6 }} />{g.emoji} {g.name}</span><span className="amt muted">{soles(g.target_cents)}</span></div>)}
        </div>
      )}
      <p className="hint" style={{ marginTop: 12 }}>Los aportes salen como transferencia a tu cuenta de ahorro y aparecen en <Link href="/calendario" className="link">Calendario</Link>.</p>

      <GoalEditor open={edit !== null} goal={edit === "nueva" ? null : edit} accounts={accs.data?.items ?? []} onClose={() => setEdit(null)} onSaved={(msg) => { setEdit(null); show(msg); refresh(); }} />
      <AporteSheet goal={aporte} accounts={accs.data?.items ?? []} onClose={() => setAporte(null)} onDone={(msg) => { setAporte(null); show(msg); refresh(); }} />
      <OrdenSheet open={orden} goals={activas} onClose={() => setOrden(false)} onDone={(msg) => { setOrden(false); show(msg); refresh(); }} />
      <Toast msg={toast} />
    </div>
  );
}

function GoalEditor({ open, goal, accounts, onClose, onSaved }: { open: boolean; goal: GoalView | null; accounts: Account[]; onClose: () => void; onSaved: (msg: string) => void }) {
  const [name, setName] = useState("");
  const [emoji, setEmoji] = useState("🎯");
  const [target, setTarget] = useState("");
  const [saved, setSaved] = useState("0");
  const [deadline, setDeadline] = useState("");
  const [rhythm, setRhythm] = useState<Rhythm>("mensual");
  const [period, setPeriod] = useState("");
  const [account, setAccount] = useState("");
  const [priority, setPriority] = useState(1);
  const [sug, setSug] = useState<Suggestion | null>(null);
  const [modo, setModo] = useState<"plazo" | "monto">("plazo");
  const [otra, setOtra] = useState(false);
  const [libre, setLibre] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const guardar = accounts.filter((a) => a.purpose === "guardar");

  useEffect(() => {
    if (!open) return;
    setErr(null);
    setName(goal?.name ?? ""); setEmoji(goal?.emoji ?? "🎯"); setTarget(goal ? String(goal.target_cents / 100) : ""); setSaved(goal ? String(goal.saved_cents / 100) : "0");
    setDeadline(goal?.deadline ?? ""); setRhythm(goal?.rhythm ?? "mensual"); setPeriod(goal && goal.period_cents ? String(goal.period_cents / 100) : "");
    setAccount(goal?.account_id ?? guardar[0]?.id ?? ""); setPriority(goal?.priority ?? 1); setSug(goal?.suggestion ?? null);
    setModo("plazo"); setOtra(!!goal?.deadline);
    if (!goal) api.home().then((h) => setLibre(h.month.libre_cents)).catch(() => setLibre(null)); else setLibre(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, goal]);

  // sugerencia = faltante ÷ periodos restantes (redondeado arriba), recalculada al cambiar monto, ahorrado o fecha
  useEffect(() => {
    const t = aCentavos(target); const s = aCentavos(saved) ?? 0;
    if (!open || !t || t <= 0) { setSug(null); return; }
    const id = setTimeout(() => { apiMetas.suggest(t, s, (modo === "plazo" && deadline) || undefined, modo === "monto" ? aCentavos(period) || undefined : undefined, rhythm).then(setSug).catch(() => setSug(null)); }, 250);
    return () => clearTimeout(id);
  }, [open, target, saved, deadline, modo, period, rhythm]);

  const plazos = sug?.plazos ?? [];
  const elegido = plazos.find((p) => p.deadline === deadline)?.months ?? null;
  // una meta nueva arranca con "1 año" marcado a la vista, no escondido
  useEffect(() => { if (open && !goal && modo === "plazo" && !otra && !deadline && plazos.length) setDeadline(plazos.find((p) => p.months === 12)!.deadline); }, [open, goal, modo, otra, deadline, plazos]);
  const aporteFinal = aCentavos(period) || (modo === "plazo" && sug ? sug[rhythm] : 0) || 0;
  const alMes = rhythm === "mensual" ? aporteFinal : rhythm === "semanal" ? Math.round(aporteFinal * 52 / 12) : aporteFinal * 30;
  const llegada = modo === "monto" ? sug?.llegada ?? null : deadline || null;

  async function save() {
    const t = aCentavos(target);
    if (!name.trim()) { setErr("Ponle un nombre a la meta."); return; }
    if (!t || t <= 0) { setErr("El monto debe ser mayor a 0."); return; }
    const p = aporteFinal;
    if (modo === "monto" && !p) { setErr("Pon cuánto puedes aportar."); return; }
    const b: GoalInput = { name: name.trim(), emoji, target_cents: t, saved_cents: aCentavos(saved) ?? 0, deadline: llegada, rhythm, period_cents: p, account_id: account || null, priority };
    setBusy(true); setErr(null);
    try {
      if (goal) await apiMetas.patchGoal(goal.id, b); else await apiMetas.createGoal(b);
      onSaved(goal ? `${b.name} actualizada.` : `Meta ${b.name} creada: ${soles(p ?? 0)} ${RITMO[rhythm].cada} se descuentan de tu Libre.`);
    } catch (e) { setErr(e instanceof Error ? e.message : "No se pudo guardar"); }
    finally { setBusy(false); }
  }

  return (
    <Sheet open={open} onClose={onClose} title={goal ? "Editar meta" : "Nueva meta"}>
      <label className="lbl">Nombre</label>
      <input className="field" value={name} onChange={(e) => setName(e.target.value)} placeholder="Viaje a Cusco" maxLength={60} />
      <label className="lbl" style={{ marginTop: 10 }}>Emoji</label>
      <div className="mt-emojis">{EMOJIS.map((e) => <button key={e} type="button" aria-pressed={emoji === e} onClick={() => setEmoji(e)}>{e}</button>)}</div>
      <div className="mt-grid2" style={{ marginTop: 10 }}>
        <div><label className="lbl">Monto ({sym()})</label><input className="field" inputMode="decimal" value={target} onChange={(e) => setTarget(e.target.value)} placeholder="2000" /></div>
        <div><label className="lbl">Ya tengo ({sym()})</label><input className="field" inputMode="decimal" value={saved} onChange={(e) => setSaved(e.target.value)} /></div>
      </div>
      <label className="lbl" style={{ marginTop: 14 }}>¿Cómo la quieres calcular?</label>
      <div className="mt-seg" role="tablist">
        <button type="button" role="tab" aria-selected={modo === "plazo"} onClick={() => { setModo("plazo"); setPeriod(""); }}>Por tiempo</button>
        <button type="button" role="tab" aria-selected={modo === "monto"} onClick={() => { setModo("monto"); setPeriod(""); }}>Por lo que puedo aportar</button>
      </div>
      <div className="chips" style={{ margin: "10px 0" }}>
        {(["mensual", "semanal", "diario"] as Rhythm[]).map((r) => <button key={r} type="button" aria-pressed={rhythm === r} onClick={() => { setRhythm(r); setPeriod(""); }}>{RITMO[r].label}</button>)}
      </div>
      {modo === "plazo" ? <>
        <div className="mt-plazos">
          {(plazos.length ? plazos : [6, 12, 24, 36].map((months) => ({ months, deadline: "", mensual: 0, semanal: 0, diario: 0 }))).map((p) => (
            <button key={p.months} type="button" disabled={!p.deadline} aria-pressed={!otra && elegido === p.months} onClick={() => { setOtra(false); setDeadline(p.deadline); setPeriod(""); }}>
              <span>{plazoTxt(p.months)}</span><b>{p.deadline ? soles(p[rhythm]) : "—"}</b><small>{CORTO[rhythm]}</small>
            </button>
          ))}
          <button type="button" className="mt-otra" aria-pressed={otra} onClick={() => setOtra(true)}><Icono n="calendario" size={16} style={{ marginRight: 6 }} />Otra fecha</button>
        </div>
        {otra && <input className="field" style={{ marginTop: 8 }} type="date" aria-label="Fecha objetivo" value={deadline} onChange={(e) => { setDeadline(e.target.value); setPeriod(""); }} />}
      </> : <>
        <label className="lbl">Puedo aportar {RITMO[rhythm].cada} ({sym()})</label>
        <input className="field" inputMode="decimal" value={period} onChange={(e) => setPeriod(e.target.value)} placeholder="500" />
      </>}
      <div className="mt-res" aria-live="polite">
        {!aCentavos(target) ? <span className="muted">Pon el monto y te digo cuánto te toca.</span>
          : !aporteFinal || !llegada ? <span className="muted">{modo === "monto" ? "Pon cuánto puedes y te digo cuándo llegas." : "Elige una fecha."}</span>
          : <><b>{modo === "monto" ? `Llegas el ${conAnio(llegada)}` : `${soles(aporteFinal)} ${RITMO[rhythm].cada}`}</b>
            <small>{modo === "monto" ? `En ${cuanto(llegada)}, con ${soles(aporteFinal)} ${RITMO[rhythm].cada}` : `Hasta el ${conAnio(llegada)}, en ${cuanto(llegada)}`}</small>
            {libre !== null && alMes > libre && <small className="mt-ojo"><Icono n="aviso" size={14} style={{ marginRight: 5 }} />Tu Libre de este mes es {libre < 0 ? "−" : ""}{soles(Math.abs(libre))}. Este aporte es más de lo que te sobra.</small>}</>}
      </div>
      <div className="mt-grid2" style={{ marginTop: 10 }}>
        <div><label className="lbl">Prioridad</label>
          <select className="field" value={priority} onChange={(e) => setPriority(Number(e.target.value))}>
            <option value={1}>1 · Muy importante</option><option value={2}>2 · Importante</option><option value={3}>3 · Cuando se pueda</option>
          </select>
        </div>
        <div><label className="lbl">Cuenta de ahorro</label>
          <select className="field" value={account} onChange={(e) => setAccount(e.target.value)}>
            <option value="">Sin cuenta fija</option>
            {guardar.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </div>
      </div>
      <p className="hint">El aporte del periodo se descuenta de tu Libre para gastar antes que nada. Si un periodo no alcanza, puedes aportar menos o saltarlo.</p>
      {err && <p className="hint" style={{ color: "var(--bad)" }}>{err}</p>}
      <button className="btn block" style={{ marginTop: 12 }} onClick={save} disabled={busy}>{busy ? "Guardando…" : goal ? "Guardar cambios" : "Crear meta"}</button>
    </Sheet>
  );
}

function AporteSheet({ goal, accounts, onClose, onDone }: { goal: GoalView | null; accounts: Account[]; onClose: () => void; onDone: (msg: string) => void }) {
  const [monto, setMonto] = useState("");
  const [from, setFrom] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const gastar = accounts.filter((a) => a.purpose === "gastar" && a.type !== "credito" && a.currency !== "USD");
  useEffect(() => { if (goal) { setMonto(goal.pending_period_cents > 0 ? String(goal.pending_period_cents / 100) : goal.period_cents ? String(goal.period_cents / 100) : ""); setFrom(gastar.find((a) => a.type === "debito")?.id ?? gastar[0]?.id ?? ""); setErr(null); } // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [goal]);
  if (!goal) return null;
  const destino = accounts.find((a) => a.id === goal.account_id) ?? accounts.find((a) => a.purpose === "guardar");
  async function aportar() {
    const c = aCentavos(monto);
    if (!c || c <= 0) { setErr("Escribe un monto mayor a 0."); return; }
    setBusy(true); setErr(null);
    try {
      const r = await apiMetas.contribute(goal!.id, c, from || null);
      onDone(r.goal.status === "completada" ? `🎉 ${goal!.name} completada con este aporte.` : `Aporte de ${soles(c)} a ${goal!.name}. Vas ${r.goal.pct} %.`);
    } catch (e) { setErr(e instanceof Error ? e.message : "No se pudo registrar"); }
    finally { setBusy(false); }
  }
  async function saltar() {
    setBusy(true);
    try { await apiMetas.skipGoal(goal!.id); onDone(`Saltaste el aporte de ${goal!.name} de este periodo: tu Libre ya no lo descuenta.`); }
    catch (e) { setErr(e instanceof Error ? e.message : "No se pudo"); }
    finally { setBusy(false); }
  }
  return (
    <Sheet open={!!goal} onClose={onClose} title={`Aportar a ${goal.name}`}>
      <div className="card" style={{ textAlign: "center" }}>
        <div style={{ fontSize: 30 }}>{goal.emoji}</div>
        <div className="kpi" style={{ fontSize: 26 }}>{soles(goal.saved_cents)} <small className="muted" style={{ fontSize: 13, fontWeight: 500 }}>de {soles(goal.target_cents)}</small></div>
        {goal.period_cents > 0 && <small className="muted">toca {soles(goal.period_cents)} {RITMO[goal.rhythm].cada}{goal.pending_period_cents > 0 ? ` · faltan ${soles(goal.pending_period_cents)} de este periodo` : " · este periodo ya está cubierto"}</small>}
      </div>
      <label className="lbl" style={{ marginTop: 10 }}>Monto ({sym()})</label>
      <input className="field" inputMode="decimal" value={monto} onChange={(e) => setMonto(e.target.value)} />
      {goal.period_cents > 0 && goal.pending_period_cents > 0 && (
        <div className="chips" style={{ marginTop: 8 }}>
          <button aria-pressed={aCentavos(monto) === goal.pending_period_cents} onClick={() => setMonto(String(goal.pending_period_cents / 100))}>Lo que toca · {soles(goal.pending_period_cents)}</button>
          <button aria-pressed={aCentavos(monto) === Math.ceil(goal.pending_period_cents / 200) * 100} onClick={() => setMonto(String(Math.ceil(goal.pending_period_cents / 200) * 100 / 100))}>La mitad</button>
        </div>
      )}
      <label className="lbl" style={{ marginTop: 10 }}>Desde</label>
      <select className="field" value={from} onChange={(e) => setFrom(e.target.value)}>
        {gastar.map((a) => <option key={a.id} value={a.id}>{a.name} · {soles(a.balance_cents)}</option>)}
      </select>
      <p className="hint">Se registra como transferencia {destino ? `a ${destino.name}` : "a tu cuenta de ahorro"} y avanza la meta. Tu Libre no cambia: el aporte ya estaba descontado.</p>
      {err && <p className="hint" style={{ color: "var(--bad)" }}>{err}</p>}
      <button className="btn block" style={{ marginTop: 12 }} onClick={aportar} disabled={busy}>{busy ? "Registrando…" : <><Icono n="hecho" size={16} style={{ marginRight: 6 }} />Registrar aporte</>}</button>
      {goal.pending_period_cents > 0 && <button className="btn block ghost" style={{ marginTop: 8 }} onClick={saltar} disabled={busy}>Este periodo no puedo: saltar el aporte</button>}
    </Sheet>
  );
}

// ---------- ficha de la meta: gráfico real vs plan, ritmo, historial (frente calendario, A.9) ----------

const dayNum = (d: string) => Math.round(new Date(d + "T00:00:00").getTime() / 86400000);

function Ficha({ goal, onSubir, onAportar }: { goal: GoalView; onSubir: (g: GoalView) => void; onAportar: (g: GoalView) => void }) {
  const q = useQuery(() => apiMetas.goal(goal.id), [goal.id]);
  const [hist, setHist] = useState(false);
  const d = q.data;
  if (q.error) return <ErrorCard msg={q.error} retry={q.refetch} />;
  if (!d) return <div style={{ marginTop: 10 }}><SkCard lines={5} tall /></div>;
  const rv = d.rhythm_view;
  const cada = RITMO[goal.rhythm].cada;
  const mesDe = (ymd: string) => mesNombre(Number(ymd.slice(5, 7)) - 1);
  return (
    <div style={{ display: "grid", gap: 10, gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))", alignItems: "start", marginTop: 10 }}>
      <div className="card">
        <div className="lbl" style={{ marginBottom: 4 }}>{goal.emoji} {goal.name} · real vs plan</div>
        <MetaChart d={d} />
        <div className="mt-legend" style={{ flexWrap: "wrap", gap: 8 }}><span><i style={{ display: "inline-block", width: 10, height: 3, background: "var(--teal)", verticalAlign: "middle" }} /> Real</span><span>┄ teal: a tu ritmo ({soles(goal.period_cents)} {cada})</span><span><i style={{ display: "inline-block", width: 10, height: 3, background: "#D9A520", verticalAlign: "middle" }} /> Plan ideal{d.series.deadline ? ` hasta ${fechaCorta(d.series.deadline)}` : ""}</span></div>
      </div>
      <div style={{ display: "grid", gap: 10 }}>
        <div className="card">
          <div className="lbl" style={{ marginBottom: 4 }}>Ritmo · {goal.name}</div>
          <div className="row"><span>A este ritmo llegas el</span><b style={{ color: rv.days_vs_deadline !== null && rv.days_vs_deadline > 0 ? "var(--bad)" : "var(--ok)" }}>{rv.eta ? fechaCorta(rv.eta) : "sin ritmo"}{rv.days_vs_deadline !== null && rv.eta ? ` · ${rv.days_vs_deadline <= 0 ? `${-rv.days_vs_deadline} días antes` : `${rv.days_vs_deadline} días después`}` : ""}</b></div>
          {goal.deadline && rv.needed_cents !== null && <div className="row"><span>Para llegar justo el {fechaMeta(goal.deadline)} te basta</span><b>{soles(rv.needed_cents)} {cada}</b></div>}
          <div className="row"><span>Si apartas {soles(rv.faster.period_cents)} llegas en</span><b>{rv.faster.eta ? mesDe(rv.faster.eta) : "—"}</b></div>
          <div className="row" style={{ border: 0 }}><span>Si bajas a {soles(rv.slower.period_cents)} llegas en</span><b style={{ color: "var(--bad)" }}>{rv.slower.eta ? mesDe(rv.slower.eta) : "—"}</b></div>
          <div className="mt-actions"><button className="btn sm" onClick={() => onSubir(goal)}>Subir aporte</button><button className="btn sm ghost" onClick={() => onSubir(goal)}>Cambiar fecha</button></div>
        </div>
        <div className="card">
          <div className="row" style={{ border: 0, padding: 0, cursor: "pointer" }} onClick={() => setHist(!hist)}><span className="lbl" style={{ margin: 0 }}>Historial · {goal.name}</span><b style={{ color: "var(--teal-d)" }}>{hist ? "▴" : "▾"}</b></div>
          {hist && (
            <div style={{ marginTop: 6 }}>
              {d.contributions.length === 0 && <p className="hint" style={{ margin: 0 }}>Todavía no hay aportes registrados.</p>}
              {d.contributions.map((c) => (
                <div className="row" key={c.id}><span><small className="muted">{fechaCorta(c.created_at)}</small> {c.skipped ? "Aporte saltado" : c.transaction_id ? "Aporte (transferencia)" : "Aporte"}<br /><small className="muted">periodo {fechaCorta(c.period)}</small></span><span className={`amt ${c.skipped ? "muted" : "pos"}`}>{c.skipped ? "—" : `+${soles(c.amount_cents)}`}</span></div>
              ))}
              {d.series.real[0] && d.series.real[0].cents > 0 && <div className="row" style={{ border: 0 }}><span><small className="muted">{fechaCorta(d.series.real[0].date)}</small> Ya tenías al crear la meta</span><span className="amt pos">+{soles(d.series.real[0].cents)}</span></div>}
              <button className="btn sm ghost" style={{ marginTop: 8 }} onClick={() => onAportar(goal)} disabled={goal.status !== "activa"}>Aportar ahora</button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function MetaChart({ d }: { d: GoalDetail }) {
  const s = d.series;
  const W = 640, H = 220, x0 = 44, x1 = W - 12, yTop = 14, yBot = H - 28;
  const today = s.real[s.real.length - 1]?.date ?? s.start;
  const t0 = dayNum(s.start), t1 = Math.max(dayNum(s.end), dayNum(today) + 1);
  const max = Math.max(s.target_cents, ...s.real.map((p) => p.cents)) * 1.05;
  const px = (date: string) => x0 + ((dayNum(date) - t0) / Math.max(1, t1 - t0)) * (x1 - x0);
  const py = (c: number) => yBot - (c / max) * (yBot - yTop);
  const line = (pts: { date: string; cents: number }[], color: string, dash: boolean, w = 2) => <polyline fill="none" stroke={color} strokeWidth={w} strokeDasharray={dash ? "5 4" : undefined} points={pts.map((p) => `${px(p.date)},${py(p.cents)}`).join(" ")} />;
  const grid = [0, 0.25, 0.5, 0.75, 1].map((f) => ({ y: py(max * f / 1.05), v: max * f / 1.05 }));
  const months: { x: number; label: string }[] = [];
  for (let t = t0; t <= t1; t++) { const dt = new Date(t * 86400000); if (dt.getUTCDate() === 1 || t === t0) months.push({ x: px(dt.toISOString().slice(0, 10)), label: mesNombre(dt.getUTCMonth()).slice(0, 3) }); }
  const last = s.real[s.real.length - 1]!;
  return (
    <div className="scrollx"><svg viewBox={`0 0 ${W} ${H}`} width="100%" className="cal-svg" style={{ display: "block", minWidth: 320 }} role="img" aria-label="Gráfico real vs plan de la meta">
      {grid.map((g) => <g key={g.y}><line x1={x0} x2={x1} y1={g.y} y2={g.y} stroke="var(--line)" /><text x={2} y={g.y + 3}>{g.v >= 100000 ? `${Math.round(g.v / 100000)}k` : Math.round(g.v / 100)}</text></g>)}
      {months.filter((_, i, a) => a.length <= 14 || i % Math.ceil(a.length / 12) === 0).map((m) => <text key={m.x + m.label} x={m.x} y={H - 10} textAnchor="middle">{m.label}</text>)}
      {line(s.plan, "#D9A520", true, 2)}
      {line(s.real, "var(--teal)", false, 3)}
      {s.forecast.length > 1 && line(s.forecast, "var(--teal)", true, 2)}
      <line x1={px(today)} x2={px(today)} y1={yTop} y2={yBot} stroke="var(--purple)" strokeDasharray="2 3" />
      <text x={px(today) + 4} y={yTop + 8} style={{ fill: "var(--purple)", fontWeight: 700 }}>hoy</text>
      {s.eta && s.eta <= s.end && <><line x1={px(s.eta)} x2={px(s.eta)} y1={yTop} y2={yBot} stroke="var(--teal)" strokeDasharray="2 3" /><text x={px(s.eta) - 4} y={yTop + 8} textAnchor="end" style={{ fill: "var(--teal-d)", fontWeight: 600 }}>a tu ritmo: {fechaCorta(s.eta)}</text></>}
      {s.deadline && <text x={px(s.deadline) - 4} y={py(s.target_cents) - 5} textAnchor="end">plan: {fechaCorta(s.deadline)}</text>}
      <circle cx={px(last.date)} cy={py(last.cents)} r={5} fill="var(--teal)" />
      <text x={Math.min(px(last.date) + 8, x1 - 90)} y={py(last.cents) - 8} style={{ fill: "var(--teal-d)", fontWeight: 700 }}>Tú · {soles(last.cents)}</text>
    </svg></div>
  );
}

function Gantt({ goals, today }: { goals: GoalView[]; today: string }) {
  const year = Number(today.slice(0, 4));
  const y0 = dayNum(`${year}-01-01`), y1 = dayNum(`${year}-12-31`);
  const pos = (d: string) => Math.max(0, Math.min(100, ((dayNum(d) - y0) / (y1 - y0)) * 100));
  const COLORS = ["#1AAB8A", "#5B4B9E", "#D9A520", "#2E6FD9", "#D9534F"];
  return (
    <div className="card" style={{ marginTop: 10 }}>
      <div className="lbl" style={{ marginBottom: 4 }}>Metas en el tiempo · {year}</div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(12, 1fr)", fontSize: 9, color: "var(--muted)", textAlign: "center", marginBottom: 2 }}>{Array.from({ length: 12 }, (_, i) => <span key={i}>{mesNombre(i).slice(0, 3)}</span>)}</div>
      {goals.map((g, i) => {
        const start = g.created_at ? g.created_at.slice(0, 10) : `${year}-01-01`;
        const end = g.deadline ?? g.eta ?? `${year}-12-31`;
        const l = pos(start < `${year}-01-01` ? `${year}-01-01` : start);
        const r = pos(end > `${year}-12-31` ? `${year}-12-31` : end);
        const elapsed = Math.max(0, Math.min(1, (dayNum(today) - dayNum(start)) / Math.max(1, dayNum(end) - dayNum(start))));
        const estado = g.pct / 100 >= elapsed ? "adelantado" : "atrasado";
        return (
          <div key={g.id} style={{ fontSize: 11, marginTop: 4 }}>
            <div className="row" style={{ border: 0, padding: 0 }}><span>{g.emoji} {g.name}</span><small style={{ color: "var(--muted)" }}>{g.pct} % · {estado}{end > `${year}-12-31` ? ` · termina ${fechaMeta(end)}` : ""}</small></div>
            <div style={{ position: "relative", height: 9, background: "var(--line)", borderRadius: 5, marginTop: 2 }}>
              <div style={{ position: "absolute", left: `${l}%`, width: `${Math.max(1, r - l)}%`, height: "100%", background: COLORS[i % COLORS.length], opacity: 0.25, borderRadius: 5 }} />
              <div style={{ position: "absolute", left: `${l}%`, width: `${Math.max(0, (r - l) * g.pct / 100)}%`, height: "100%", background: COLORS[i % COLORS.length], borderRadius: 5 }} />
              <div style={{ position: "absolute", left: `${pos(today)}%`, top: -2, width: 1.5, height: 13, background: "var(--purple)" }} />
            </div>
          </div>
        );
      })}
      <div className="mt-legend"><span>Barra clara: plazo · barra llena: lo que llevas · rayita: hoy</span></div>
    </div>
  );
}

function OrdenSheet({ open, goals, onClose, onDone }: { open: boolean; goals: GoalView[]; onClose: () => void; onDone: (m: string) => void }) {
  const [ids, setIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) setIds(goals.map((g) => g.id)); }, [open, goals]);
  const move = (i: number, dir: -1 | 1) => { const j = i + dir; if (j < 0 || j >= ids.length) return; const n = [...ids]; [n[i], n[j]] = [n[j]!, n[i]!]; setIds(n); };
  async function save() {
    setBusy(true);
    try { await apiMetas.reorderGoals(ids); onDone("Orden guardado: el sobrante va primero a la de arriba."); } catch (e) { onDone(e instanceof Error ? e.message : "No se pudo"); } finally { setBusy(false); }
  }
  return (
    <Sheet open={open} onClose={onClose} title="Orden de prioridad">
      <p className="mt-sub">La de arriba es la prioridad 1: recibe primero el sobrante del mes.</p>
      {ids.map((id, i) => { const g = goals.find((x) => x.id === id); if (!g) return null; return (
        <div className="row" key={id}><span><b>{i + 1}</b> · {g.emoji} {g.name}</span><span style={{ display: "flex", gap: 4 }}><button className="btn sm ghost" aria-label="Subir" onClick={() => move(i, -1)} disabled={i === 0}>▲</button><button className="btn sm ghost" aria-label="Bajar" onClick={() => move(i, 1)} disabled={i === ids.length - 1}>▼</button></span></div>
      ); })}
      <button className="btn block" style={{ marginTop: 12 }} onClick={save} disabled={busy}>{busy ? "Guardando…" : "Guardar orden"}</button>
    </Sheet>
  );
}
