"use client";

import { Icono } from "@/components/Icono";
import { sym } from "@/lib/moneda";
import Link from "next/link";
import { Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { api } from "@/lib/api";
import { apiNotif, type Challenge, type Gami, type Rachas } from "@/lib/api.notificaciones";
import { fechaCorta, mesNombre, capitalizar, soles } from "@/lib/format";
import type { Category } from "@/lib/types";
import { useQuery } from "@/components/useQuery";
import { Grupos } from "./Grupos";
import { Sheet } from "@/components/Sheet";
import { Empty, ErrorCard, PageTitle, SkCard, Toast, useToast, colorVar } from "@/components/ui";

type Tab = "liga" | "medallas" | "retos" | "grupos" | "pl";
const TABS: [Tab, string][] = [["liga", "Liga"], ["medallas", "Medallas"], ["retos", "Retos"], ["grupos", "Grupos"], ["pl", "Cómo ganar PL"]];

export default function GamificacionPage() {
  return <Suspense fallback={<SkCard lines={5} />}><Gamificacion /></Suspense>;
}

function Gamificacion() {
  const sp = useSearchParams();
  const router = useRouter();
  const tab = (TABS.find((t) => t[0] === sp.get("t"))?.[0] ?? "liga") as Tab;
  const { data, loading, error, refetch, setData } = useQuery(() => apiNotif.gami(), []);
  if (error) return <ErrorCard msg={error} retry={refetch} />;
  if (loading || !data) return <SkCard lines={5} tall />;
  return (
    <div className="fade-up">
      <PageTitle>Tu progreso</PageTitle>
      <div className="chips nt-tabs" role="tablist" style={{ marginBottom: 12 }}>
        {TABS.map(([k, t]) => <button key={k} role="tab" aria-selected={tab === k} aria-pressed={tab === k} onClick={() => router.replace(k === "liga" ? "/gamificacion" : `/gamificacion?t=${k}`)}>{t}</button>)}
      </div>
      {tab === "liga" && <Liga g={data} />}
      {tab === "medallas" && <Medallas g={data} />}
      {tab === "retos" && <Retos g={data} setData={setData} />}
      {tab === "grupos" && <Grupos />}
      {tab === "pl" && <ComoGanar g={data} />}
    </div>
  );
}

function Liga({ g }: { g: Gami }) {
  const l = g.league;
  const mes = capitalizar(mesNombre(Number(g.month.month.slice(5, 7)) - 1));
  return (
    <div style={{ display: "grid", gap: 10 }}>
      <div className="hero">
        <div className="row" style={{ border: 0, padding: 0, color: "#fff" }}>
          <div><div style={{ fontSize: 12, opacity: 0.9 }}>Liga actual</div><div className="kpi" style={{ fontSize: 24 }}>{l.league.emoji} {l.league.name}</div></div>
          <div style={{ textAlign: "right" }}><div style={{ fontSize: 12, opacity: 0.9 }}>Puntos LUCA</div><div className="kpi tnum">{g.points.toLocaleString("en-US")} PL</div></div>
        </div>
        <div className="bar" style={{ background: "rgba(255,255,255,.3)", marginTop: 10 }}><i style={{ width: `${l.pct}%`, background: "#fff" }} /></div>
        <div style={{ fontSize: 11, marginTop: 4, opacity: 0.9 }}>{l.next ? `Faltan ${l.to_next.toLocaleString("en-US")} PL para ${l.next.emoji} ${l.next.name}` : "Estás en la liga más alta"} · este mes +{g.month_points} PL</div>
      </div>
      <Misiones g={g} />
      <MapaRachas g={g} />
      <div className="nt-grid2">
        <div className="card">
          <div className="lbl" style={{ marginBottom: 6 }}>Rachas</div>
          <div className="row"><span><Icono n="racha" size={16} style={{ marginRight: 6 }} />Presupuesto (días en verde)</span><b>{g.streak.current} {g.streak.current === 1 ? "día" : "días"}</b></div>
          <div className="row"><span><Icono n="registro" size={16} style={{ marginRight: 6 }} />Registro (días seguidos anotando)</span><b>{g.registro_streak.current} {g.registro_streak.current === 1 ? "día" : "días"}</b></div>
          <div className="row" style={{ border: 0 }}><span>Récords</span><b><Icono n="racha" size={16} style={{ marginRight: 6 }} />{g.streak.record}{g.streak.record_at ? <small className="muted"> · {fechaCorta(g.streak.record_at)}</small> : null} · 📝 {g.registro_streak.record}</b></div>
          {g.streak.current > 0 && g.streak.current >= g.streak.record && g.streak.record >= 3 && <p className="hint">¡Estás en tu mejor racha! Cada día más es un récord nuevo (+30 PL).</p>}
        </div>
        <div className="card">
          <div className="lbl" style={{ marginBottom: 6 }}>{mes} · día {g.month.day} de {g.month.days_in_month}</div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
            {Array.from({ length: g.month.days_in_month }, (_, i) => {
              const c = g.month.day_colors[i];
              return <i key={i} className="nt-day" title={`Día ${i + 1}`} style={{ background: c ? colorVar(c) : "var(--line)", opacity: c ? 1 : 0.5 }} />;
            })}
          </div>
          <div className="row" style={{ border: 0, padding: "8px 0 0" }}><span>Días en verde</span><b>{g.month.green_days} de {g.month.day} ({g.month.green_pct} %)</b></div>
          <small className="muted">{g.month.green_pct >= 80 && g.month.budget_ok ? "Vas para 🥇 Campeón" : g.month.green_pct >= 60 ? "Vas para 🥈 Destacado" : g.month.green_pct >= 40 ? "Vas para 🥉 Logrado" : "Cada día en verde suma"}</small>
        </div>
      </div>
      <div className="card">
        <div className="lbl" style={{ marginBottom: 6 }}>Últimos puntos</div>
        {g.ledger.length === 0 ? <small className="muted">Todavía nada: registra un gasto (+2) o cierra el día en verde (+10).</small> : g.ledger.slice(0, 8).map((e) => (
          <div className="row" key={e.id}><span>{e.note ?? e.kind}<br /><small className="muted">{fechaCorta(e.created_at)}</small></span><b style={{ color: "var(--marca)" }}>+{e.points} PL</b></div>
        ))}
      </div>
    </div>
  );
}

function Medallas({ g }: { g: Gami }) {
  const meses = [...g.medals].sort((a, b) => (a.month < b.month ? -1 : 1)).slice(-11);
  const lg = g.logros;
  return (
    <div style={{ display: "grid", gap: 10 }}>
      <div className="card">
        <div className="lbl" style={{ marginBottom: 6 }}>{lg.total} medallas · {lg.earned} {lg.earned === 1 ? "ganada" : "ganadas"}</div>
        {lg.families.map((f) => (
          <div key={f.key} style={{ padding: "6px 0", borderBottom: "1px solid var(--line)" }}>
            <div className="row" style={{ border: 0, padding: "0 0 4px", fontSize: 12 }}><b>{f.emoji} {f.name}</b><small className="muted">{f.value} · {f.unit}</small></div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>{f.levels.map((lv) => <span key={lv.name} className={`rp-medal ${lv.earned ? "on" : ""}`} title={`${lv.min} · ${f.unit}`}>{lv.emoji} {lv.name}{lv.earned ? " ✓" : ""}</span>)}</div>
          </div>
        ))}
        <p className="hint">{lg.next ? `Próxima: ${lg.next.emoji} ${lg.next.name} (${lg.next.family}). Te faltan ${lg.next.missing} · ${lg.next.unit}.` : "Las tienes todas. Impresionante."}</p>
      </div>
      <div className="card">
        <div className="lbl" style={{ marginBottom: 6 }}>Vitrina mensual · una medalla cada mes</div>
        {meses.length === 0 && <p className="hint" style={{ margin: 0 }}>Tu primera medalla llega al cerrar este mes. Ahora mismo: {g.month.green_days} de {g.month.day} días en verde.</p>}
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          {meses.map((m) => (
            <div key={m.id} className="nt-medal" title={m.rule}>
              <div style={{ fontSize: 24 }}>{m.emoji}</div>
              <div style={{ fontSize: 11, fontWeight: 600 }}>{capitalizar(mesNombre(Number(m.month.slice(5, 7)) - 1)).slice(0, 3)}</div>
              <div style={{ fontSize: 9, color: "var(--muted)" }}>{m.name}</div>
            </div>
          ))}
          <div className="nt-medal" style={{ borderStyle: "dashed" }}>
            <div style={{ fontSize: 24 }}>?</div>
            <div style={{ fontSize: 11, fontWeight: 600 }}>{capitalizar(mesNombre(Number(g.month.month.slice(5, 7)) - 1)).slice(0, 3)}</div>
            <div style={{ fontSize: 9, color: "var(--muted)" }}>en juego</div>
          </div>
        </div>
      </div>
      <div className="card">
        <div className="lbl" style={{ marginBottom: 6 }}>Cómo se gana cada una</div>
        {Object.entries(g.medal_defs).map(([k, d]) => {
          const n = g.medals.filter((m) => m.medal === k).length;
          return <div className="row" key={k}><span>{d.emoji} <b>{d.name}</b><br /><small className="muted">{d.rule}</small></span>{n ? <span className="chip c-teal">×{n}</span> : <span className="chip c-line">0</span>}</div>;
        })}
        <p className="hint">La medalla se decide el día 1 del mes siguiente con tus días en verde y tu presupuesto. Da entre 20 y 100 PL.</p>
      </div>
    </div>
  );
}

function Retos({ g, setData }: { g: Gami; setData: (f: (d: Gami | null) => Gami | null) => void }) {
  const [nuevo, setNuevo] = useState(false);
  const [toast, show] = useToast();
  const activos = g.challenges.filter((c) => c.status === "en_curso");
  const pasados = g.challenges.filter((c) => c.status !== "en_curso").slice(0, 10);
  const abandonar = async (c: Challenge) => {
    try { await apiNotif.abandonChallenge(c.id); setData((d) => (d ? { ...d, challenges: d.challenges.map((x) => (x.id === c.id ? { ...x, status: "abandonado", progress: null } : x)) } : d)); show("Reto abandonado"); }
    catch (e) { show((e as Error).message); }
  };
  const ESTADO: Record<Challenge["status"], [string, string]> = { en_curso: ["en curso", "c-teal"], cumplido: ["cumplido ✓", "c-ok"], fallido: ["no salió", "c-bad"], abandonado: ["abandonado", "c-line"] };
  return (
    <div style={{ display: "grid", gap: 10 }}>
      {activos.length === 0 ? (
        <Empty icono="presupuestos" title="Sin retos en curso" example={`Ej.: 7 días sin Delivery, 5 días en verde o Taxis máximo ${sym()} 30 al día. Cumplirlos da PL.`} action={<button className="btn sm" onClick={() => setNuevo(true)}>+ Nuevo reto</button>} />
      ) : (
        <div className="card">
          <div className="row" style={{ border: 0, padding: "0 0 6px" }}><span className="lbl">En curso · {activos.length} de 3</span><button className="btn sm ghost" onClick={() => setNuevo(true)} disabled={activos.length >= 3}>+ Nuevo</button></div>
          {activos.map((c) => {
            const p = c.progress;
            const pct = p ? Math.round((p.done / p.target) * 100) : 0;
            return (
              <div key={c.id} style={{ padding: "8px 0", borderBottom: "1px solid var(--line)" }}>
                <div className="row" style={{ border: 0, padding: 0 }}><b><Icono n="presupuestos" size={16} style={{ marginRight: 6 }} />{c.name}</b><span style={{ color: "var(--marca)", fontWeight: 700 }}>+{c.points} PL</span></div>
                <div className="bar" style={{ margin: "6px 0 4px" }}><i style={{ width: `${pct}%` }} /></div>
                <div className="row" style={{ border: 0, padding: 0, fontSize: 12, color: "var(--muted)" }}>
                  <span>{p ? `${p.done} de ${p.target} días` : ""} · hasta {fechaCorta(c.end_date)}</span>
                  <button className="link" style={{ background: "none", border: 0, fontSize: 12 }} onClick={() => abandonar(c)}>Abandonar</button>
                </div>
              </div>
            );
          })}
          <p className="hint">Te cuento cómo vas en el cierre de cada noche. Un día que falle el reto lo termina; cumplirlo suma PL.</p>
        </div>
      )}
      {pasados.length > 0 && (
        <div className="card" style={{ opacity: 0.9 }}>
          <div className="lbl" style={{ marginBottom: 4 }}>Anteriores</div>
          {pasados.map((c) => <div className="row" key={c.id}><span>{c.name}<br /><small className="muted">{fechaCorta(c.start_date)} al {fechaCorta(c.end_date)}</small></span><span className={`chip ${ESTADO[c.status][1]}`}>{ESTADO[c.status][0]}</span></div>)}
        </div>
      )}
      <div className="card" style={{ borderLeft: "4px solid var(--teal)" }}>
        <div className="row" style={{ border: 0, padding: 0 }}><span><Icono n="calendario" size={16} style={{ marginRight: 6 }} /><b>Tu patrón de la semana</b><br /><small className="muted">Qué día gastas más y cuál es el más tranquilo: sirve para elegir el reto.</small></span><Link href="/reportes?t=semana" className="btn sm ghost">Ver ›</Link></div>
      </div>
      <NuevoReto open={nuevo} onClose={() => setNuevo(false)} onCreated={(c) => { setData((d) => (d ? { ...d, challenges: [c, ...d.challenges] } : d)); setNuevo(false); show(`🎯 Reto “${c.name}” en curso`); }} />
      <Toast msg={toast} />
    </div>
  );
}

function NuevoReto({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (c: Challenge) => void }) {
  const [kind, setKind] = useState<Challenge["kind"]>("sin_categoria");
  const [cat, setCat] = useState("");
  const [dias, setDias] = useState(7);
  const [tope, setTope] = useState("30");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const { data: cats } = useQuery(() => (open ? api.categories("gasto") : Promise.resolve({ items: [] as Category[] })), [open]);
  const raices = (cats?.items ?? []).filter((c) => !c.parent_id);
  const crear = async () => {
    setBusy(true); setErr(null);
    try {
      const c = await apiNotif.createChallenge({ kind, category_id: kind === "dias_verdes" ? null : cat || null, target_days: dias, limit_cents: kind === "tope_diario" ? Math.round(Number(tope.replace(",", ".")) * 100) : null });
      onCreated(c);
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <Sheet open={open} onClose={onClose} title="🎯 Nuevo reto">
      <label className="lbl" style={{ display: "block" }}>Tipo</label>
      <div className="seg" role="radiogroup" style={{ width: "100%" }}>
        {([["sin_categoria", "Sin una categoría"], ["dias_verdes", "Días en verde"], ["tope_diario", "Tope al día"]] as [Challenge["kind"], string][]).map(([k, t]) => (
          <button key={k} role="radio" aria-checked={kind === k} aria-pressed={kind === k} onClick={() => setKind(k)} style={{ flex: 1 }}>{t}</button>
        ))}
      </div>
      {kind !== "dias_verdes" && (
        <>
          <label className="lbl" style={{ display: "block", marginTop: 10 }}>Categoría</label>
          <select className="field" value={cat} onChange={(e) => setCat(e.target.value)}>
            <option value="">Elige una…</option>
            {raices.map((c) => <option key={c.id} value={c.id}>{c.emoji} {c.name}</option>)}
          </select>
        </>
      )}
      {kind === "tope_diario" && (
        <>
          <label className="lbl" style={{ display: "block", marginTop: 10 }}>Máximo por día ({sym()})</label>
          <input className="field" inputMode="decimal" value={tope} onChange={(e) => setTope(e.target.value)} />
        </>
      )}
      <label className="lbl" style={{ display: "block", marginTop: 10 }}>Duración</label>
      <div className="chips">
        {[5, 7, 14, 21, 30].map((n) => <button key={n} aria-pressed={dias === n} onClick={() => setDias(n)}>{n} días</button>)}
      </div>
      <p className="hint">Empieza hoy. Cumplirlo da +20 PL. {kind === "tope_diario" ? `Ej.: Transporte máximo ${soles(Math.round(Number(tope || 0) * 100))} al día.` : ""}</p>
      {err && <p className="hint" style={{ color: "var(--bad)" }}>{err}</p>}
      <button className="btn block" style={{ marginTop: 8 }} onClick={crear} disabled={busy || (kind !== "dias_verdes" && !cat)}>{busy ? "Creando…" : "Empezar reto"}</button>
    </Sheet>
  );
}

function ComoGanar({ g }: { g: Gami }) {
  return (
    <div className="nt-grid2">
      <div className="card">
        <div className="lbl" style={{ marginBottom: 6 }}>Cómo se ganan los PL</div>
        <table className="mt nt-table"><tbody>
          {g.actions.map((a) => <tr key={a.kind}><td>{a.label}</td><td style={{ textAlign: "right" }}><b style={{ color: "var(--marca)" }}>+{a.points}</b></td></tr>)}
          <tr><td>Sábado y domingo (registro, día en verde, cero delivery)</td><td style={{ textAlign: "right" }}><b style={{ color: "var(--marca)" }}>×{g.weekend_multiplier}</b></td></tr>
        </tbody></table>
        <p className="hint">Los PL no caducan y no se pierden: la gamificación premia el hábito, no castiga.</p>
      </div>
      <div className="card">
        <div className="lbl" style={{ marginBottom: 6 }}>Ligas</div>
        {g.leagues.map((l) => (
          <div className="row" key={l.key} style={l.key === g.league.league.key ? { background: "var(--teal-s)", margin: "0 -14px", padding: "9px 14px", fontWeight: 600 } : undefined}>
            <span>{l.emoji} {l.name}{l.key === g.league.league.key ? <small className="muted"> · tú</small> : null}</span>
            <small className="muted">{l.min.toLocaleString("en-US")}{l.max ? ` a ${l.max.toLocaleString("en-US")}` : "+"}</small>
          </div>
        ))}
      </div>
    </div>
  );
}


/* ---------- Misiones de hoy ---------- */

function Misiones({ g }: { g: Gami }) {
  const hechas = g.missions.filter((m) => m.done).length;
  return (
    <div className="card">
      <div className="row" style={{ border: 0, padding: "0 0 4px" }}><span className="lbl">Misiones de hoy{g.weekend ? ` · fin de semana ×${g.weekend_multiplier}` : ""}</span><small className="muted">{hechas} de {g.missions.length}</small></div>
      {g.missions.map((m) => (
        <div key={m.key} className="rp-mission">
          <span>{m.done ? "✅" : "⬜"} {m.label}{m.pending ? <small className="muted"> · {m.pending}</small> : null}</span>
          <b style={{ color: "var(--marca)" }}>+{m.points} PL</b>
        </div>
      ))}
      <p className="hint">Se cierran con el cierre del día: lo que cumplas suma solo, sin tocar nada.</p>
    </div>
  );
}

/* ---------- Mapa de rachas · 12 meses · Presupuesto | Registro ---------- */

const MES3 = ["Ene", "Feb", "Mar", "Abr", "May", "Jun", "Jul", "Ago", "Set", "Oct", "Nov", "Dic"];

function MapaRachas({ g }: { g: Gami }) {
  const [modo, setModo] = useState<"presupuesto" | "registro">("presupuesto");
  const { data, loading, error } = useQuery(() => apiNotif.rachas(), []);
  const r: Rachas | null = data ?? null;
  return (
    <div className="card">
      <div className="row" style={{ border: 0, padding: "0 0 8px" }}>
        <span className="lbl">Mapa de rachas · últimos 12 meses</span>
        <div className="seg"><button aria-pressed={modo === "presupuesto"} onClick={() => setModo("presupuesto")}>Presupuesto</button><button aria-pressed={modo === "registro"} onClick={() => setModo("registro")}>Registro</button></div>
      </div>
      {error && <small className="muted">No se pudo cargar el mapa.</small>}
      {loading && !r && <SkCard lines={3} />}
      {r && (
        <>
          <div className="rp-heat12" aria-label={modo === "presupuesto" ? "Días en verde, amarillo y rojo por mes" : "Días con registro por mes"}>
            {r.months.map((m) => (
              <div key={m.month}>
                <div className="m">
                  {m.days.map((d) => {
                    const on = modo === "presupuesto" ? !!d.color : d.reg;
                    const bg = modo === "presupuesto" ? (d.color ? colorVar(d.color) : "var(--line)") : d.reg ? "var(--teal)" : "var(--line)";
                    return <i key={d.d} className={on ? "on" : ""} title={`${d.d}${modo === "presupuesto" ? ` · ${d.color ?? "sin datos"}` : d.reg ? " · registraste" : ""}`} style={{ background: bg }} />;
                  })}
                </div>
                <small>{MES3[Number(m.month.slice(5, 7)) - 1]}</small>
              </div>
            ))}
          </div>
          <div className="row" style={{ border: 0, paddingTop: 8, fontSize: 12, color: "var(--muted)" }}>
            {modo === "presupuesto"
              ? <><span><Icono n="gamificacion" size={16} style={{ marginRight: 6 }} />Mejor racha histórica: {Math.max(r.record, g.streak.record)} días</span><span>{r.greens} de {r.total} días en verde ({r.green_pct} %)</span></>
              : <><span><Icono n="registro" size={16} style={{ marginRight: 6 }} />Récord de registro: {g.registro_streak.record} días</span><span>{r.registered_days} días con registro en el año</span></>}
          </div>
        </>
      )}
    </div>
  );
}
