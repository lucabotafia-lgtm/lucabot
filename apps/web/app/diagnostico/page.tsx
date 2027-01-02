"use client";

import { Icono } from "@/components/Icono";
import Link from "next/link";
import { useState } from "react";
import { apiReportes, type DiagArea, type DiagRow, type DiagView } from "@/lib/api.reportes";
import { capitalizar, mesNombre } from "@/lib/format";
import { useQuery } from "@/components/useQuery";
import { Radar } from "@/components/charts";
import { Empty, ErrorCard, PageTitle, SkCard, Toast, useIsPC, useToast } from "@/components/ui";

const mesLabel = (m: string) => `${capitalizar(mesNombre(Number(m.slice(5, 7)) - 1))} ${m.slice(0, 4)}`;

export default function Page() {
  const pc = useIsPC();
  const q = useQuery(() => apiReportes.diagnostico(), []);
  const [modo, setModo] = useState<"ver" | "responder">("ver");
  const [toast, show] = useToast();
  const v = q.data;
  return (
    <div className="fade-up">
      <PageTitle extra={v?.current && modo === "ver" ? <button className="btn sm ghost" onClick={() => setModo("responder")} disabled={!v.can_repeat} title={v.can_repeat ? "" : "Ya lo hiciste este mes; vuelve el próximo"}><Icono n="repetir" size={16} style={{ marginRight: 6 }} />Repetir</button> : undefined}>Tu salud financiera</PageTitle>
      {q.error && <ErrorCard msg={q.error} retry={q.refetch} />}
      {!v && !q.error && <SkCard lines={6} tall />}
      {v && (modo === "responder" || !v.current) && <Cuestionario v={v} pc={pc} onDone={(row) => { q.setData((d) => d ? { ...d, previous: d.current, current: row, can_repeat: false, history: [...d.history, { month: row.month, total: row.total }] } : d); setModo("ver"); show("Listo. Aquí está tu rueda."); }} onCancel={v.current ? () => setModo("ver") : undefined} />}
      {v && v.current && modo === "ver" && <Resultado v={v} pc={pc} />}
      <Toast msg={toast} />
    </div>
  );
}

function Cuestionario({ v, pc, onDone, onCancel }: { v: DiagView; pc: boolean; onDone: (r: DiagRow) => void; onCancel?: () => void }) {
  const [ans, setAns] = useState<Record<string, number>>({});
  const [i, setI] = useState(0);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const q = v.questions[i] ?? v.questions[0];
  if (!q) return null;
  const area = v.areas.find((a) => a.key === q.area) ?? { key: q.area, name: q.area, emoji: "•" };
  const done = Object.keys(ans).length === v.questions.length;
  async function enviar() {
    setBusy(true); setErr(null);
    try { onDone(await apiReportes.guardarDiagnostico(ans)); } catch (e) { setErr(e instanceof Error ? e.message : "No se pudo guardar"); } finally { setBusy(false); }
  }
  return (
    <div style={{ maxWidth: pc ? 620 : undefined }}>
      <div className="card" style={{ marginBottom: 10 }}>
        <div className="row" style={{ border: 0, padding: 0 }}><span className="lbl">Pregunta {i + 1} de {v.questions.length} · {area.emoji} {area.name}</span>{onCancel && <button className="link" style={{ background: "none", border: 0, cursor: "pointer" }} onClick={onCancel}>Cancelar</button>}</div>
        <div className="rp-steps">{v.questions.map((x, k) => <i key={x.area} className={ans[x.area] !== undefined ? "on" : k === i ? "cur" : ""} />)}</div>
        <h2 style={{ fontSize: 18, margin: "6px 0 10px" }}>{q.text}</h2>
        {q.options.map((o, k) => (
          <button key={k} className="opt" aria-pressed={ans[q.area] === k} style={ans[q.area] === k ? { borderColor: "var(--teal)", background: "var(--teal-s)" } : undefined} onClick={() => { setAns((a) => ({ ...a, [q.area]: k })); if (i < v.questions.length - 1) setTimeout(() => setI(i + 1), 180); }}>
            <b>{["🔴", "🟠", "🟡", "🟢"][k] ?? "•"}</b><span>{o.text}</span>
          </button>
        ))}
        <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
          <button className="btn ghost" onClick={() => setI(Math.max(0, i - 1))} disabled={i === 0}>‹ Anterior</button>
          {i < v.questions.length - 1 ? <button className="btn" style={{ flex: 1 }} onClick={() => setI(i + 1)} disabled={ans[q.area] === undefined}>Siguiente ›</button> : <button className="btn" style={{ flex: 1 }} onClick={enviar} disabled={!done || busy}>{busy ? "Calculando…" : done ? "Ver mi rueda" : `Faltan ${v.questions.length - Object.keys(ans).length}`}</button>}
        </div>
        {err && <p className="hint" style={{ color: "var(--bad)" }}>{err}</p>}
      </div>
      <p className="hint">8 preguntas, 5 minutos. Sale una rueda de 8 áreas, un puntaje de 0 a 100 y 3 acciones para esta semana. Se puede repetir cada mes y comparar.</p>
    </div>
  );
}

function Resultado({ v, pc }: { v: DiagView; pc: boolean }) {
  const c = v.current as DiagRow; const p = v.previous;
  const color = c.total >= 70 ? "var(--ok)" : c.total >= 45 ? "var(--warn)" : "var(--bad)";
  const byArea = (k: DiagArea) => v.areas.find((a) => a.key === k) ?? { key: k, name: k, emoji: "•" };
  const first = v.areas[0] ?? { key: "ingresos" as DiagArea, name: "Ingresos", emoji: "💼" };
  const best = v.areas.reduce((a, b) => ((c.scores[b.key] ?? 0) > (c.scores[a.key] ?? 0) ? b : a), first);
  const worst = v.areas.reduce((a, b) => ((c.scores[b.key] ?? 0) < (c.scores[a.key] ?? 0) ? b : a), first);
  const delta = p ? c.total - p.total : null;
  return (
    <div style={{ display: "grid", gap: 10, gridTemplateColumns: pc ? "1fr 1.2fr" : "1fr", alignItems: "start" }}>
      <div className="card" style={{ textAlign: "center" }}>
        <div className="lbl">Rueda financiera · {mesLabel(c.month)}</div>
        <Radar axes={v.areas} values={c.scores} previous={p?.scores} size={pc ? 300 : 260} />
        <div className="kpi" style={{ fontSize: 30, color }}>{c.total} <small style={{ fontSize: 14, color: "var(--muted)" }}>/ 100</small></div>
        {delta !== null && <span className={`chip ${delta >= 0 ? "c-ok" : "c-bad"}`}>{delta >= 0 ? "+" : ""}{delta} vs {p ? mesLabel(p.month) : ""}</span>}
        <p className="hint">Tu punto fuerte: {best.emoji} {best.name.toLowerCase()} ({c.scores[best.key]}). Tu reto: {worst.emoji} {worst.name.toLowerCase()} ({c.scores[worst.key]}).{p ? " La línea punteada es tu rueda anterior." : ""}</p>
      </div>
      <div style={{ display: "grid", gap: 10 }}>
        <div className="card">
          <div className="lbl" style={{ marginBottom: 4 }}>Tus 3 acciones de esta semana</div>
          {c.actions.map((a, i) => <div className="row" key={i}><span><b>{i + 1}.</b> {a.text}<br /><small className="muted">{byArea(a.area).emoji} {byArea(a.area).name}</small></span></div>)}
          <p className="hint">Salen de tus 3 áreas más bajas. Cuando mejoren, repite el diagnóstico y cambian.</p>
        </div>
        <div className="card">
          <div className="lbl" style={{ marginBottom: 4 }}>Por área</div>
          {v.areas.map((a) => {
            const s = c.scores[a.key] ?? 0; const prev = p?.scores[a.key];
            return (
              <div key={a.key} style={{ margin: "4px 0 6px" }}>
                <div className="row" style={{ border: 0, padding: "0 0 2px" }}><span>{a.emoji} {a.name}</span><b>{s}{prev !== undefined && prev !== s ? <small className="muted" style={{ fontWeight: 400 }}> ({s > prev ? "+" : ""}{s - prev})</small> : null}</b></div>
                <div className="bar"><i style={{ width: `${s}%`, background: s >= 70 ? "var(--teal)" : s >= 45 ? "var(--warn)" : "var(--bad)" }} /></div>
              </div>
            );
          })}
        </div>
        {v.history.length > 1 && (
          <div className="card">
            <div className="lbl" style={{ marginBottom: 4 }}>Historial</div>
            <div className="chips">{v.history.map((h) => <span key={h.month} className="chip c-line">{mesLabel(h.month)} · {h.total}</span>)}</div>
          </div>
        )}
        <div className="card" style={{ borderLeft: "4px solid var(--teal)" }}>
          <small className="muted">¿Quieres bajar esto a números concretos? El <Link href="/asesor" className="link">Asesor IA</Link> ya tiene tu resumen del mes, y <Link href="/asesor?t=alcanza" className="link">¿Me alcanza?</Link> simula cualquier compra grande.</small>
        </div>
        {!v.can_repeat && <Empty icono="calendario" title="Ya hiciste el diagnóstico de este mes" example="Vuelve el próximo mes para compararlo. Mientras tanto, las 3 acciones son tu plan." />}
      </div>
    </div>
  );
}
