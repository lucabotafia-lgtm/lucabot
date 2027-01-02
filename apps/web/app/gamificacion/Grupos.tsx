"use client";
// Pestaña Grupos: ranking del mes con tus amigos. Nunca se muestran montos de nadie.
import { Icono } from "@/components/Icono";
import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { apiGrupos, type Goal, type Grupo, type Grupos as Data } from "@/lib/api.grupos";
import { capitalizar } from "@/lib/format";
import { useQuery } from "@/components/useQuery";
import { Sheet } from "@/components/Sheet";
import { Empty, ErrorCard, SkCard, Toast, useToast } from "@/components/ui";

const VEN = "Los demás ven tu nombre, tu % de ahorro, tus días en verde, tu racha y tus PL. Nunca tus montos.";
const invitacion = (g: Grupo) => `Únete a mi grupo "${g.name}" en LucaBot: vemos quién ahorra mejor, sin mostrar montos. Escríbele a LucaBot: unirme ${g.code}`;

export function Grupos() {
  const q = useQuery(() => apiGrupos.ver(), []);
  const sp = useSearchParams();
  const [hoja, setHoja] = useState<"crear" | "unirme" | null>(sp.get("unirme") ? "unirme" : null);
  const [edit, setEdit] = useState<Grupo | null>(null);
  const [toast, show] = useToast();
  const cerrar = useCallback(() => setHoja(null), []), cerrarEdit = useCallback(() => setEdit(null), []);
  const listo = (d: Data, m: string) => { q.setData(() => d); setHoja(null); setEdit(null); show(m); };
  if (q.error) return <ErrorCard msg={q.error} retry={q.refetch} />;
  if (!q.data) return <SkCard lines={5} tall />;
  const { items, goals } = q.data;
  return (
    <div style={{ display: "grid", gap: 10 }}>
      {items.length === 0 && <Empty icono="compartidos" title="Compite con tus amigos por quién ahorra mejor" example="Crea un grupo, comparte el código y cada mes hay un ranking nuevo. Solo se ven porcentajes, rachas y PL: nunca montos." action={<div style={{ display: "flex", gap: 8, justifyContent: "center", flexWrap: "wrap" }}><button className="btn" onClick={() => setHoja("crear")}>Crear grupo</button><button className="btn ghost" onClick={() => setHoja("unirme")}>Tengo un código</button></div>} />}
      <div className="nt-grid2">{items.map((g) => <Ranking key={g.id} g={g} onEdit={() => setEdit(g)} show={show} />)}</div>
      {items.length > 0 && <>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}><button className="btn ghost" onClick={() => setHoja("crear")}>+ Crear grupo</button><button className="btn ghost" onClick={() => setHoja("unirme")}>Tengo un código</button></div>
        <p className="hint" style={{ margin: 0 }}><Icono n="candado" size={16} style={{ marginRight: 6 }} />{VEN}</p>
      </>}
      <Crear open={hoja === "crear"} goals={goals} onClose={cerrar} onDone={listo} />
      <Unirme open={hoja === "unirme"} inicio={sp.get("unirme") ?? ""} onClose={cerrar} onDone={listo} />
      <Editar g={edit} goals={goals} onClose={cerrarEdit} onDone={listo} />
      <Toast msg={toast} />
    </div>
  );
}

function Ranking({ g, onEdit, show }: { g: Grupo; onEdit: () => void; show: (m: string) => void }) {
  const [copia, setCopia] = useState(false);
  const compartir = async () => {
    const text = invitacion(g);
    try { if (navigator.share) { await navigator.share({ text }); return; } await navigator.clipboard.writeText(text); show("Invitación copiada: pégala en WhatsApp"); }
    catch (e) { if ((e as Error).name !== "AbortError") setCopia(true); }
  };
  const fuerte = (k: Goal) => (g.goal === k ? { fontWeight: 700, color: "var(--fg)" } : { color: "var(--muted)" });
  return (
    <div className="card">
      <div className="row" style={{ border: 0, padding: "0 0 8px", alignItems: "flex-start" }}>
        <span style={{ minWidth: 0 }}><b style={{ fontSize: 16 }}><Icono n="compartidos" size={16} style={{ marginRight: 6 }} />{g.name}</b><br /><small className="muted">{g.goal_emoji} {g.goal_label} · {capitalizar(g.month_label)}</small></span>
        <button className="btn sm ghost" onClick={onEdit}>Ajustes</button>
      </div>
      <table className="mt" style={{ width: "100%", fontSize: 14 }}>
        <thead><tr><th style={{ textAlign: "left" }}>#</th><th style={{ textAlign: "left" }}>Miembro</th><th style={{ textAlign: "right" }}>Ahorro</th><th style={{ textAlign: "right" }}>🟢</th><th style={{ textAlign: "right" }}><Icono n="racha" size={16} /></th><th style={{ textAlign: "right" }}>PL</th></tr></thead>
        <tbody>{g.rows.map((r) => (
          <tr key={r.user_id} style={r.me ? { background: "var(--teal-s)" } : undefined}>
            <td>{r.medal || r.pos}</td><td style={{ fontWeight: r.me ? 700 : 500 }}>{r.alias}{r.me ? " (tú)" : ""}</td>
            <td className="tnum" style={{ textAlign: "right", ...fuerte("ahorro") }}>{r.saving_pct === null ? "—" : `${r.saving_pct} %`}</td><td className="tnum" style={{ textAlign: "right", ...fuerte("verdes") }}>{r.green_days}</td><td className="tnum" style={{ textAlign: "right", color: "var(--muted)" }}>{r.streak}</td><td className="tnum" style={{ textAlign: "right", ...fuerte("pl") }}>{r.pl}</td>
          </tr>
        ))}</tbody>
      </table>
      <p className="hint">{g.tip}</p>
      {g.last && <p className="hint">{capitalizar(g.last.month_label)}: ganó {g.last.winners.join(" y ")}{g.last.my_pos && g.last.my_pos > 1 ? `; tú quedaste ${g.last.my_pos}.º` : ""}.</p>}
      <div className="row" style={{ border: 0, padding: "10px 0 0" }}><span><small className="muted">Código</small><br /><b style={{ letterSpacing: ".06em" }}>{g.code}</b></span><button className="btn sm" onClick={() => void compartir()}><Icono n="subir" size={16} style={{ marginRight: 6 }} />Invitar</button></div>
      {copia && <textarea className="field" readOnly value={invitacion(g)} onFocus={(e) => e.target.select()} style={{ marginTop: 8, minHeight: 80 }} aria-label="Texto de la invitación para copiar" />}
    </div>
  );
}

const Err = ({ e }: { e: string | null }) => (e ? <p role="alert" style={{ color: "var(--bad)", fontSize: 13, margin: "10px 0 0" }}>{e}</p> : null);
function Metas({ goals, value, onChange }: { goals: Data["goals"]; value: Goal; onChange: (g: Goal) => void }) {
  return <div style={{ display: "grid", gap: 6 }} role="radiogroup" aria-label="Reto del grupo">{(Object.keys(goals) as Goal[]).map((k) => <button key={k} role="radio" aria-checked={value === k} className="tile" onClick={() => onChange(k)} style={{ textAlign: "left", background: value === k ? "var(--teal-s)" : "var(--panel)", borderColor: value === k ? "var(--teal)" : "var(--line)", color: "var(--fg)" }}><b>{goals[k].emoji} {goals[k].label}</b><br /><small className="muted">{goals[k].hint}</small></button>)}</div>;
}

function Crear({ open, goals, onClose, onDone }: { open: boolean; goals: Data["goals"]; onClose: () => void; onDone: (d: Data, m: string) => void }) {
  const [name, setName] = useState(""); const [goal, setGoal] = useState<Goal>("ahorro"); const [alias, setAlias] = useState(""); const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null);
  useEffect(() => { if (open) { setName(""); setGoal("ahorro"); setAlias(""); setErr(null); } }, [open]);
  const crear = async () => { setBusy(true); setErr(null); try { onDone(await apiGrupos.crear({ name: name.trim(), goal, alias: alias.trim() || undefined }), "✅ Grupo creado. Invita a alguien con el código."); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); } };
  return (
    <Sheet open={open} onClose={onClose} title="Nuevo grupo de reto">
      <label className="lbl" htmlFor="gr-n">Nombre del grupo</label>
      <input id="gr-n" className="field" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} placeholder="Los Ahorradores" />
      <div className="lbl" style={{ margin: "12px 0 6px" }}>¿Por qué compiten?</div>
      <Metas goals={goals} value={goal} onChange={setGoal} />
      <label className="lbl" htmlFor="gr-a" style={{ display: "block", margin: "12px 0 4px" }}>Cómo te ven (opcional)</label>
      <input id="gr-a" className="field" value={alias} maxLength={24} onChange={(e) => setAlias(e.target.value)} placeholder="Tu primer nombre" />
      <p className="hint"><Icono n="candado" size={16} style={{ marginRight: 6 }} />{VEN}</p>
      <Err e={err} />
      <button className="btn block" style={{ marginTop: 10 }} disabled={busy || name.trim().length < 2} onClick={() => void crear()}>{busy ? "Creando…" : "Crear grupo"}</button>
    </Sheet>
  );
}

function Unirme({ open, inicio, onClose, onDone }: { open: boolean; inicio: string; onClose: () => void; onDone: (d: Data, m: string) => void }) {
  const [code, setCode] = useState(inicio); const [alias, setAlias] = useState(""); const [p, setP] = useState<{ name: string; code: string; members: number; already: boolean; goal_label: string } | null>(null);
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null);
  useEffect(() => { if (open) { setP(null); setErr(null); } }, [open]);
  const run = async (f: () => Promise<void>) => { setBusy(true); setErr(null); try { await f(); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); } };
  return (
    <Sheet open={open} onClose={onClose} title="Entrar a un grupo">
      {!p ? <>
        <label className="lbl" htmlFor="gr-c">Código</label>
        <input id="gr-c" className="field" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="LUCA-7XK9" autoCapitalize="characters" autoComplete="off" />
        <Err e={err} />
        <button className="btn block" style={{ marginTop: 12 }} disabled={busy || code.trim().length < 4} onClick={() => void run(async () => setP(await apiGrupos.codigo(code.trim())))}>Buscar grupo</button>
      </> : <>
        <div className="card" style={{ background: "var(--teal-s)", border: 0 }}><b><Icono n="compartidos" size={16} style={{ marginRight: 6 }} />{p.name}</b><br /><small>{p.goal_label} · {p.members} {p.members === 1 ? "persona" : "personas"}</small></div>
        {p.already ? <p className="hint">Ya estás en este grupo.</p> : <>
          <label className="lbl" htmlFor="gr-a2" style={{ display: "block", margin: "12px 0 4px" }}>Cómo te ven (opcional)</label>
          <input id="gr-a2" className="field" value={alias} maxLength={24} onChange={(e) => setAlias(e.target.value)} placeholder="Tu primer nombre" />
          <p className="hint"><Icono n="candado" size={16} style={{ marginRight: 6 }} />{VEN}</p></>}
        <Err e={err} />
        <button className="btn block" style={{ marginTop: 10 }} disabled={busy} onClick={() => (p.already ? onClose() : void run(async () => onDone(await apiGrupos.unirme({ code: p.code, alias: alias.trim() || undefined }), `✅ Entraste a ${p.name}`)))}>{p.already ? "Listo" : busy ? "Entrando…" : "Entrar al grupo"}</button>
      </>}
    </Sheet>
  );
}

function Editar({ g, goals, onClose, onDone }: { g: Grupo | null; goals: Data["goals"]; onClose: () => void; onDone: (d: Data, m: string) => void }) {
  const [name, setName] = useState(""); const [goal, setGoal] = useState<Goal>("ahorro"); const [alias, setAlias] = useState(""); const [seguro, setSeguro] = useState<string | null>(null); const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null);
  useEffect(() => { if (g) { setName(g.name); setGoal(g.goal); setAlias(g.rows.find((r) => r.me)?.alias ?? ""); setSeguro(null); setErr(null); } }, [g]);
  if (!g) return null;
  const run = async (f: () => Promise<Data>, m: string) => { setBusy(true); setErr(null); try { onDone(await f(), m); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); } };
  return (
    <Sheet open onClose={onClose} title={g.name}>
      {g.owner && <>
        <label className="lbl" htmlFor="ge-n">Nombre del grupo</label>
        <input id="ge-n" className="field" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
        <div className="lbl" style={{ margin: "12px 0 6px" }}>¿Por qué compiten?</div>
        <Metas goals={goals} value={goal} onChange={setGoal} />
      </>}
      <label className="lbl" htmlFor="ge-a" style={{ display: "block", margin: "12px 0 4px" }}>Cómo te ven</label>
      <input id="ge-a" className="field" value={alias} maxLength={24} onChange={(e) => setAlias(e.target.value)} />
      <Err e={err} />
      <button className="btn block" style={{ marginTop: 12 }} disabled={busy || !alias.trim() || (g.owner && name.trim().length < 2)} onClick={() => void run(() => apiGrupos.editar(g.id, { alias: alias.trim(), ...(g.owner ? { name: name.trim(), goal } : {}) }), "✅ Guardado")}>Guardar</button>
      {g.owner && g.rows.length > 1 && <div style={{ marginTop: 14 }}><div className="lbl">Miembros</div>{g.rows.filter((r) => !r.me).map((r) => <div className="row" key={r.user_id}><span>{r.alias}</span><button className="btn sm ghost" disabled={busy} style={{ color: "var(--bad)", borderColor: "var(--bad)" }} onClick={() => (seguro === r.user_id ? void run(() => apiGrupos.sacar(g.id, r.user_id), `${r.alias} salió del grupo`) : setSeguro(r.user_id))}>{seguro === r.user_id ? "¿Seguro?" : "Sacar"}</button></div>)}</div>}
      <button className="btn block ghost" style={{ marginTop: 14, color: "var(--bad)", borderColor: "var(--bad)" }} disabled={busy} onClick={() => (seguro === "yo" ? void run(() => apiGrupos.salir(g.id), "Saliste del grupo") : setSeguro("yo"))}>{seguro === "yo" ? "Sí, salir" : "Salir del grupo"}</button>
      {seguro === "yo" && <p className="hint">{g.members === 1 ? "Eres la única persona: el grupo se borra." : g.owner ? "El grupo sigue y queda a cargo de quien lleva más tiempo." : "Dejas de aparecer en el ranking. Puedes volver con el código."}</p>}
    </Sheet>
  );
}
