"use client";

// Frente calendario (R7.3): crear y editar un compromiso con alcance "Solo este · Este y los siguientes · Todos", pausar y reanudar.
// Lo usan Calendario (bloque Suscripciones y recurrentes) y Más › Compromisos.
import { Icono } from "@/components/Icono";
import { sym } from "@/lib/moneda";
import { useEffect, useMemo, useState } from "react";
import { api } from "@/lib/api";
import { apiMetas, aCentavos, type Compromiso, type CompromisoInput, type Frequency, type Scope } from "@/lib/api.metas";
import { fechaCorta, soles } from "@/lib/format";
import type { Category } from "@/lib/types";
import { useQuery } from "@/components/useQuery";
import { Sheet } from "@/components/Sheet";

const EMOJIS = ["📌", "🏠", "📺", "🎵", "📱", "💡", "🚰", "🎓", "🏋️", "🚗", "💳", "🛡️", "👶", "🐶"];
const WEEKDAYS = ["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"];
const SCOPES: { k: Scope; t: string; d: string }[] = [
  { k: "solo_este", t: "Solo este", d: "Cambia únicamente el cobro de este periodo; los siguientes siguen igual." },
  { k: "siguientes", t: "Este y los siguientes", d: "Desde este periodo en adelante. Lo anterior sin pagar queda con el monto de antes." },
  { k: "todos", t: "Todos", d: "Cambia la base del compromiso y borra las excepciones que tenía." },
];

export type EditTarget = Compromiso | { id: string; name: string; emoji: string; amount_cents: number; frequency?: Frequency; due_day?: number | null; due_weekday?: number | null; due_date?: string | null; category_id?: string | null; account_id?: string | null; paused?: boolean; current_period?: string };

export function CompromisoEditor({ open, target, period, onClose, onDone }: { open: boolean; target: EditTarget | null; period?: string; onClose: () => void; onDone: (msg: string) => void }) {
  const accs = useQuery(() => api.accounts(), []);
  const cats = useQuery(() => api.categories("gasto"), []);
  const [name, setName] = useState("");
  const [emoji, setEmoji] = useState("📌");
  const [monto, setMonto] = useState("");
  const [frequency, setFrequency] = useState<Frequency>("mensual");
  const [dueDay, setDueDay] = useState("");
  const [dueWeekday, setDueWeekday] = useState(1);
  const [dueDate, setDueDate] = useState("");
  const [cat, setCat] = useState("");
  const [acc, setAcc] = useState("");
  const [scope, setScope] = useState<Scope>("solo_este");
  const [until, setUntil] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const editing = !!target;

  useEffect(() => {
    if (!open) return;
    setErr(null); setUntil(""); setScope(target && target.frequency !== "unico" ? "solo_este" : "todos");
    setName(target?.name ?? ""); setEmoji(target?.emoji ?? "📌"); setMonto(target ? String(target.amount_cents / 100) : "");
    setFrequency(target?.frequency ?? "mensual"); setDueDay(target?.due_day ? String(target.due_day) : ""); setDueWeekday(target?.due_weekday ?? 1); setDueDate(target?.due_date ?? "");
    setCat(target?.category_id ?? ""); setAcc(target?.account_id ?? "");
  }, [open, target]);

  const gastar = useMemo(() => (accs.data?.items ?? []).filter((a) => a.purpose === "gastar"), [accs.data]);
  const flat = useMemo(() => {
    const out: { c: Category; label: string }[] = [];
    for (const c of cats.data?.items ?? []) { out.push({ c, label: `${c.emoji} ${c.name}` }); for (const h of c.children ?? []) out.push({ c: h, label: `  ${h.emoji} ${c.name} › ${h.name}` }); }
    return out;
  }, [cats.data]);

  const cents = aCentavos(monto);
  const isUnico = frequency === "unico";
  const cambioMonto = editing && cents !== null && cents !== target!.amount_cents;

  async function save() {
    if (!name.trim()) { setErr("Ponle un nombre (Netflix, Alquiler…)."); return; }
    if (cents === null || cents < 0) { setErr("Escribe el monto."); return; }
    if (frequency === "mensual" && !(Number(dueDay) >= 1 && Number(dueDay) <= 31)) { setErr("Día del mes entre 1 y 31."); return; }
    if (frequency === "unico" && !dueDate) { setErr("Elige la fecha."); return; }
    setBusy(true); setErr(null);
    try {
      if (!editing) {
        const b: CompromisoInput = { name: name.trim(), emoji, amount_cents: cents, frequency, category_id: cat || null, account_id: acc || null, due_day: frequency === "mensual" ? Number(dueDay) : null, due_weekday: frequency === "semanal" ? dueWeekday : null, due_date: frequency === "unico" ? dueDate : null };
        await apiMetas.createCompromiso(b);
        onDone(`${emoji} ${b.name} creado: ${soles(cents)} ${frequency === "mensual" ? `cada ${dueDay}` : frequency === "semanal" ? `cada ${(WEEKDAYS[dueWeekday] ?? "").toLowerCase()}` : `el ${fechaCorta(dueDate)}`}. Ya se descuenta de tu Libre.`);
        return;
      }
      const t = target!;
      const sc: Scope = isUnico ? "todos" : scope;
      await apiMetas.changeCompromiso(t.id, {
        scope: sc, period: period ?? t.current_period, until: sc === "solo_este" && until ? until : null,
        amount_cents: cents !== t.amount_cents ? cents : undefined, name: name.trim() !== t.name ? name.trim() : undefined, emoji: emoji !== t.emoji ? emoji : undefined,
        category_id: (cat || null) !== (t.category_id ?? null) ? cat || null : undefined, account_id: (acc || null) !== (t.account_id ?? null) ? acc || null : undefined,
        due_day: sc !== "solo_este" && frequency === "mensual" && Number(dueDay) !== (t.due_day ?? 0) ? Number(dueDay) : undefined,
        due_weekday: sc !== "solo_este" && frequency === "semanal" && dueWeekday !== t.due_weekday ? dueWeekday : undefined,
        due_date: isUnico && dueDate !== (t.due_date ?? "") ? dueDate : undefined,
      });
      const alcance = isUnico ? "" : sc === "solo_este" ? " solo este periodo" : sc === "siguientes" ? " desde ahora en adelante" : " en todos los periodos";
      onDone(`${emoji} ${name.trim()} actualizado${alcance}${cambioMonto ? `: ${soles(cents)}` : ""}.`);
    } catch (e) { setErr(e instanceof Error ? e.message : "No se pudo guardar"); }
    finally { setBusy(false); }
  }

  return (
    <Sheet open={open} onClose={onClose} title={editing ? `Editar ${target!.name}` : "Nuevo compromiso"}>
      <label className="lbl">Nombre</label>
      <input className="field" value={name} onChange={(e) => setName(e.target.value)} placeholder="Netflix, Alquiler, Cuota del carro…" maxLength={60} />
      <label className="lbl" style={{ marginTop: 10 }}>Emoji</label>
      <div className="mt-emojis">{EMOJIS.map((e) => <button key={e} type="button" aria-pressed={emoji === e} onClick={() => setEmoji(e)}>{e}</button>)}</div>
      <div className="mt-grid2" style={{ marginTop: 10 }}>
        <div><label className="lbl">Monto ({sym()})</label><input className="field" inputMode="decimal" value={monto} onChange={(e) => setMonto(e.target.value)} placeholder="35" /></div>
        <div><label className="lbl">Frecuencia</label>
          <select className="field" value={frequency} onChange={(e) => setFrequency(e.target.value as Frequency)} disabled={editing}>
            <option value="mensual">Mensual</option><option value="semanal">Semanal</option><option value="unico">Una sola vez</option>
          </select>
        </div>
      </div>
      <div className="mt-grid2" style={{ marginTop: 10 }}>
        {frequency === "mensual" && <div><label className="lbl">Día del mes</label><input className="field" inputMode="numeric" value={dueDay} onChange={(e) => setDueDay(e.target.value.replace(/\D/g, "").slice(0, 2))} placeholder="17" disabled={editing && scope === "solo_este"} /></div>}
        {frequency === "semanal" && <div><label className="lbl">Día de la semana</label><select className="field" value={dueWeekday} onChange={(e) => setDueWeekday(Number(e.target.value))} disabled={editing && scope === "solo_este"}>{WEEKDAYS.map((w, i) => <option key={w} value={i}>{w}</option>)}</select></div>}
        {frequency === "unico" && <div><label className="lbl">Fecha</label><input className="field" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} /></div>}
        <div><label className="lbl">Se paga desde</label>
          <select className="field" value={acc} onChange={(e) => setAcc(e.target.value)}>
            <option value="">Cuenta principal</option>
            {gastar.map((a) => <option key={a.id} value={a.id}>{a.name}{a.type === "credito" ? " (tarjeta)" : ""}</option>)}
          </select>
        </div>
      </div>
      <label className="lbl" style={{ marginTop: 10 }}>Categoría</label>
      <select className="field" value={cat} onChange={(e) => setCat(e.target.value)}>
        <option value="">Sin categoría</option>
        {flat.map(({ c, label }) => <option key={c.id} value={c.id}>{label}</option>)}
      </select>

      {editing && !isUnico && (
        <>
          <label className="lbl" style={{ marginTop: 12 }}>¿Desde cuándo aplica el cambio?</label>
          {SCOPES.map((s) => (
            <button key={s.k} type="button" className={`mt-opt ${scope === s.k ? "on" : ""}`} onClick={() => setScope(s.k)}>
              <div className="row" style={{ border: 0, padding: 0 }}><b>{scope === s.k ? "◉" : "○"} {s.t}</b></div>
              <small className="muted">{s.d}</small>
            </button>
          ))}
          {scope === "solo_este" && (
            <>
              <label className="lbl" style={{ marginTop: 6 }}>Mover solo esta fecha (opcional)</label>
              <input className="field" type="date" value={until} onChange={(e) => setUntil(e.target.value)} />
              <p className="hint">Si eliges una fecha, este cobro se pospone a ese día sin tocar el día base del compromiso.</p>
            </>
          )}
        </>
      )}
      <p className="hint">{editing ? "Los pagos ya registrados no cambian. El Libre para gastar se recalcula al instante." : "Se descuenta de tu Libre para gastar desde ya. Los recurrentes aparecen en Calendario › Suscripciones y recurrentes con su estimado anual."}</p>
      {err && <p className="hint" style={{ color: "var(--bad)" }}>{err}</p>}
      <button className="btn block" style={{ marginTop: 12 }} onClick={save} disabled={busy}>{busy ? "Guardando…" : editing ? "Guardar cambio" : "Crear compromiso"}</button>
    </Sheet>
  );
}

/** Pausar: solo este periodo o desde ahora; reanudar si estaba en pausa; terminar */
export function PausaSheet({ target, period, onClose, onDone }: { target: EditTarget | null; period?: string; onClose: () => void; onDone: (msg: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [confirmEnd, setConfirmEnd] = useState(false);
  useEffect(() => { setErr(null); setConfirmEnd(false); }, [target]);
  if (!target) return null;
  const t = target;
  async function run(fn: () => Promise<unknown>, msg: string) {
    setBusy(true); setErr(null);
    try { await fn(); onDone(msg); } catch (e) { setErr(e instanceof Error ? e.message : "No se pudo"); } finally { setBusy(false); }
  }
  return (
    <Sheet open={!!target} onClose={onClose} title={`${t.emoji} ${t.name}`}>
      {t.paused ? (
        <>
          <p className="mt-sub">Está en pausa: no se cobra ni descuenta de tu Libre hasta que lo reanudes.</p>
          <button className="btn block" onClick={() => run(() => apiMetas.resumeCompromiso(t.id), `${t.name} reanudado: vuelve a descontarse de tu Libre.`)} disabled={busy}><Icono n="reanudar" size={16} style={{ marginRight: 6 }} />Reanudar</button>
        </>
      ) : (
        <>
          <p className="mt-sub">Pausar no borra nada: el compromiso sigue aquí, solo deja de cobrarse.</p>
          {t.frequency !== "unico" && <button className="btn block" onClick={() => run(() => apiMetas.pauseCompromiso(t.id, "solo_este", period ?? t.current_period), `${t.name}: este periodo no se cobra. El siguiente sale normal.`)} disabled={busy}><Icono n="saltar" size={16} style={{ marginRight: 6 }} />Saltar solo este periodo</button>}
          <button className="btn block ghost" style={{ marginTop: 8 }} onClick={() => run(() => apiMetas.pauseCompromiso(t.id, "desde_ahora"), `${t.name} en pausa hasta que lo reanudes.`)} disabled={busy}><Icono n="pausar" size={16} style={{ marginRight: 6 }} />Pausar desde ahora</button>
        </>
      )}
      <div style={{ marginTop: 14, borderTop: "1px solid var(--line)", paddingTop: 10 }}>
        {!confirmEnd ? <button className="btn block ghost" style={{ color: "var(--bad)", borderColor: "var(--bad)" }} onClick={() => setConfirmEnd(true)} disabled={busy}>Terminar este compromiso</button>
          : <div className="mt-grid2"><button className="btn sm ghost" onClick={() => setConfirmEnd(false)}>No, dejarlo</button><button className="btn sm danger" onClick={() => run(() => apiMetas.endCompromiso(t.id), `${t.name} terminado. Lo que ya pagaste queda en tu historial.`)} disabled={busy}>Sí, terminar</button></div>}
        <p className="hint">Terminar lo saca del calendario para siempre (por ejemplo, cuando cancelas la suscripción). Pausar es reversible.</p>
      </div>
      {err && <p className="hint" style={{ color: "var(--bad)" }}>{err}</p>}
    </Sheet>
  );
}

export { WEEKDAYS };
