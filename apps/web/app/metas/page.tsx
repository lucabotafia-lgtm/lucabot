"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { api } from "@/lib/api";
import { apiMetas, aCentavos, type GoalView, type GoalInput, type Rhythm, type Suggestion } from "@/lib/api.metas";
import { fechaCorta, soles } from "@/lib/format";
import type { Account } from "@/lib/types";
import { useQuery } from "@/components/useQuery";
import { Sheet } from "@/components/Sheet";
import { Empty, ErrorCard, PageTitle, SkCard, Toast, useToast } from "@/components/ui";

const RITMO: Record<Rhythm, { label: string; cada: string }> = { mensual: { label: "Mensual", cada: "al mes" }, semanal: { label: "Semanal", cada: "a la semana" }, diario: { label: "Diario", cada: "al día" } };
const EMOJIS = ["🎯", "✈️", "💎", "🏠", "🚗", "🏍️", "💻", "🎓", "👶", "💍", "🏖️", "🛡️"];
const PRIORIDAD = ["", "Muy importante", "Importante", "Cuando se pueda"];

export default function Metas() {
  const q = useQuery(() => apiMetas.goals(), []);
  const accs = useQuery(() => api.accounts(), []);
  const [edit, setEdit] = useState<GoalView | "nueva" | null>(null);
  const [aporte, setAporte] = useState<GoalView | null>(null);
  const [toast, show] = useToast();
  const refresh = () => { apiMetas.invalidate(); void q.refetch(); };

  const data = q.data;
  const activas = useMemo(() => (data?.items ?? []).filter((g) => g.status !== "completada").sort((a, b) => a.priority - b.priority || (a.status === "pausada" ? 1 : -1)), [data]);
  const completas = useMemo(() => (data?.items ?? []).filter((g) => g.status === "completada"), [data]);
  const principal = activas.find((g) => g.status === "activa") ?? null;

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
        <Empty emoji="🏁" title="Todavía no tienes metas" example="Ej.: Viaje a Cusco S/. 2,000 para julio. Te digo cuánto apartar al mes, a la semana o al día, y ese aporte se descuenta de tu Libre antes de gastar. También puedes decirle a LucaBot “meta cusco 2000 julio”." action={<button className="btn sm" onClick={() => setEdit("nueva")}>Crear mi primera meta</button>} />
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
        <div className="card" style={{ marginBottom: 10, borderLeft: "4px solid var(--purple)" }}>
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
                {g.status === "pausada" && <span className="chip c-warn">⏸ pausada</span>}
                <span className="chip c-pur" title={PRIORIDAD[g.priority] ?? ""}>prioridad {g.priority}</span>
              </span>
            </div>
            <p className="mt-sub">{PRIORIDAD[g.priority] ?? ""}{g.deadline ? ` · para el ${fechaCorta(g.deadline)}` : ""}</p>
            <div className="bar"><i style={{ width: `${g.pct}%`, background: g.status === "pausada" ? "var(--muted)" : undefined }} /></div>
            <div className="row" style={{ border: 0, padding: "6px 0 0", fontSize: 12, color: "var(--muted)" }}>
              <span>{soles(g.saved_cents)} / {soles(g.target_cents)}</span>
              <span>{g.pct} %{g.days_left !== null ? (g.days_left >= 0 ? ` · faltan ${g.days_left} días` : ` · venció hace ${-g.days_left} días`) : ""}</span>
            </div>
            {g.period_cents > 0 && (
              <div className="row" style={{ border: 0, padding: "4px 0 0", fontSize: 12 }}>
                <span>🔁 {soles(g.period_cents)} {RITMO[g.rhythm].cada}{g.next_due ? ` · próximo ${fechaCorta(g.next_due)}` : ""}</span>
                <span style={{ color: g.pending_period_cents > 0 ? "var(--warn-t)" : "var(--muted)" }}>{g.pending_period_cents > 0 ? `falta ${soles(g.pending_period_cents)}` : "se descuenta de tu Libre"}</span>
              </div>
            )}
            {g.period_cents <= 0 && g.status === "activa" && <p className="hint" style={{ margin: "6px 0 0" }}>Sin ritmo todavía: toca Editar y elige cuánto apartar al mes, a la semana o al día.</p>}
            {g.eta && g.status === "activa" && (
              <p className="hint" style={{ margin: "6px 0 0" }}>A este ritmo llegas el {fechaCorta(g.eta)}{g.on_track === false ? " · después de tu fecha: sube el aporte" : g.on_track ? " · antes de tu fecha ✓" : ""}</p>
            )}
            <div className="mt-actions">
              <button className="btn sm" onClick={() => setAporte(g)} disabled={g.status !== "activa"}>Aportar</button>
              <button className="btn sm ghost" onClick={() => setEdit(g)}>Editar</button>
              {g.status === "activa" ? <button className="btn sm ghost" onClick={() => accion(g, "pausar")}>Pausar</button> : <button className="btn sm ghost" onClick={() => accion(g, "reanudar")}>Reanudar</button>}
              <button className="btn sm ghost" onClick={() => accion(g, "completar")}>Completar</button>
            </div>
          </div>
        ))}
      </div>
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
          {completas.map((g) => <div className="row" key={g.id}><span>✅ {g.emoji} {g.name}</span><span className="amt muted">{soles(g.target_cents)}</span></div>)}
        </div>
      )}
      <p className="hint" style={{ marginTop: 12 }}>Los aportes salen como transferencia a tu cuenta de ahorro y aparecen en <Link href="/calendario" className="link">Calendario</Link>.</p>

      <GoalEditor open={edit !== null} goal={edit === "nueva" ? null : edit} accounts={accs.data?.items ?? []} onClose={() => setEdit(null)} onSaved={(msg) => { setEdit(null); show(msg); refresh(); }} />
      <AporteSheet goal={aporte} accounts={accs.data?.items ?? []} onClose={() => setAporte(null)} onDone={(msg) => { setAporte(null); show(msg); refresh(); }} />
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
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const guardar = accounts.filter((a) => a.purpose === "guardar");

  useEffect(() => {
    if (!open) return;
    setErr(null);
    setName(goal?.name ?? ""); setEmoji(goal?.emoji ?? "🎯"); setTarget(goal ? String(goal.target_cents / 100) : ""); setSaved(goal ? String(goal.saved_cents / 100) : "0");
    setDeadline(goal?.deadline ?? ""); setRhythm(goal?.rhythm ?? "mensual"); setPeriod(goal && goal.period_cents ? String(goal.period_cents / 100) : "");
    setAccount(goal?.account_id ?? guardar[0]?.id ?? ""); setPriority(goal?.priority ?? 1); setSug(goal?.suggestion ?? null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, goal]);

  // sugerencia = faltante ÷ periodos restantes (redondeado arriba), recalculada al cambiar monto, ahorrado o fecha
  useEffect(() => {
    const t = aCentavos(target); const s = aCentavos(saved) ?? 0;
    if (!open || !t || t <= 0) { setSug(null); return; }
    const id = setTimeout(() => { apiMetas.suggest(t, s, deadline || undefined).then(setSug).catch(() => setSug(null)); }, 250);
    return () => clearTimeout(id);
  }, [open, target, saved, deadline]);

  async function save() {
    const t = aCentavos(target);
    if (!name.trim()) { setErr("Ponle un nombre a la meta."); return; }
    if (!t || t <= 0) { setErr("El monto debe ser mayor a 0."); return; }
    const p = aCentavos(period) ?? (sug ? sug[rhythm] : 0);
    const b: GoalInput = { name: name.trim(), emoji, target_cents: t, saved_cents: aCentavos(saved) ?? 0, deadline: deadline || null, rhythm, period_cents: p ?? 0, account_id: account || null, priority };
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
        <div><label className="lbl">Monto (S/.)</label><input className="field" inputMode="decimal" value={target} onChange={(e) => setTarget(e.target.value)} placeholder="2000" /></div>
        <div><label className="lbl">Ya tengo (S/.)</label><input className="field" inputMode="decimal" value={saved} onChange={(e) => setSaved(e.target.value)} /></div>
      </div>
      <div className="mt-grid2" style={{ marginTop: 10 }}>
        <div><label className="lbl">Fecha objetivo</label><input className="field" type="date" value={deadline} onChange={(e) => setDeadline(e.target.value)} /></div>
        <div><label className="lbl">Prioridad</label>
          <select className="field" value={priority} onChange={(e) => setPriority(Number(e.target.value))}>
            <option value={1}>1 · Muy importante</option><option value={2}>2 · Importante</option><option value={3}>3 · Cuando se pueda</option>
          </select>
        </div>
      </div>
      <label className="lbl" style={{ marginTop: 10 }}>Ritmo del aporte</label>
      {(["mensual", "semanal", "diario"] as Rhythm[]).map((r) => (
        <button key={r} type="button" className={`mt-opt ${rhythm === r ? "on" : ""}`} onClick={() => { setRhythm(r); setPeriod(""); }}>
          <div className="row" style={{ border: 0, padding: 0 }}>
            <b>{rhythm === r ? "◉" : "○"} {RITMO[r].label}</b>
            <b>{sug ? soles(sug[r]) : "—"}</b>
          </div>
          <small className="muted">{sug ? `${sug.periods[r]} ${r === "mensual" ? (sug.periods[r] === 1 ? "mes" : "meses") : r === "semanal" ? "semanas" : "días"} hasta la fecha` : "Pon monto y fecha para calcular"}</small>
        </button>
      ))}
      <div className="mt-grid2">
        <div><label className="lbl">Aporte {RITMO[rhythm].cada} (S/.)</label><input className="field" inputMode="decimal" value={period} onChange={(e) => setPeriod(e.target.value)} placeholder={sug ? String(sug[rhythm] / 100) : "200"} /></div>
        <div><label className="lbl">Cuenta de ahorro</label>
          <select className="field" value={account} onChange={(e) => setAccount(e.target.value)}>
            <option value="">Sin cuenta fija</option>
            {guardar.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </div>
      </div>
      <p className="hint">El aporte del periodo se descuenta de tu Libre para gastar antes que nada (P9). Si un periodo no alcanza, puedes aportar menos o saltarlo.</p>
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
  const gastar = accounts.filter((a) => a.purpose === "gastar" && a.type !== "credito");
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
      <label className="lbl" style={{ marginTop: 10 }}>Monto (S/.)</label>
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
      <button className="btn block" style={{ marginTop: 12 }} onClick={aportar} disabled={busy}>{busy ? "Registrando…" : "✅ Registrar aporte"}</button>
      {goal.pending_period_cents > 0 && <button className="btn block ghost" style={{ marginTop: 8 }} onClick={saltar} disabled={busy}>Este periodo no puedo: saltar el aporte</button>}
    </Sheet>
  );
}
