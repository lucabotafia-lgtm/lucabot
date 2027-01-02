"use client";

import { sym } from "@/lib/moneda";
import { useEffect, useRef, useState } from "react";
import { numEje, soles } from "@/lib/format";

/** Ancho real del contenedor: el viewBox usa píxeles reales, así los textos nunca bajan de 12 px. */
function useWidth(fallback = 560): [React.RefObject<HTMLDivElement | null>, number] {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(fallback);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver((es) => { const x = es[0]?.contentRect.width; if (x && x > 50) setW(Math.round(x)); });
    ro.observe(el);
    setW(Math.round(el.getBoundingClientRect().width) || fallback);
    return () => ro.disconnect();
  }, [fallback]);
  return [ref, w];
}

function niceMax(v: number): number {
  if (v <= 0) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  const f = v / p;
  const n = f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 4 ? 4 : f <= 5 ? 5 : f <= 8 ? 8 : 10;
  return n * p;
}

function useDrawn() {
  const [d, setD] = useState(false);
  useEffect(() => { const id = requestAnimationFrame(() => setD(true)); return () => cancelAnimationFrame(id); }, []);
  return d;
}

/* ---------- Curva del Libre que te queda ---------- */

export function LibreCurve({ curve, forecast, redDays, days, today, libre, h = 110, note }: {
  curve: { day: number; libre_cents: number }[];
  forecast: { day: number; libre_cents: number }[];
  redDays: number[]; days: number; today: number; libre: number; h?: number; note?: string;
}) {
  const [ref, w] = useWidth();
  const top = Math.max(1, ...curve.map((c) => c.libre_cents), ...forecast.map((c) => c.libre_cents));
  const X = (d: number) => Math.round((d / days) * (w - 44)) + 40;
  const Y = (v: number) => Math.round(h - 8 - (Math.max(0, v) / top) * (h - 32)); // arriba queda sitio para la etiqueta "hoy"
  const path = (pts: { day: number; libre_cents: number }[]) => pts.map((p, i) => `${i ? "L" : "M"}${X(p.day)},${Y(p.libre_cents)}`).join(" ");
  const drawn = useDrawn();
  const len = 900;
  const todayPt = curve[curve.length - 1];
  const alFinal = !!todayPt && X(todayPt.day) > w * 0.5;
  return (
    <div ref={ref}>
      <svg viewBox={`0 0 ${w} ${h}`} style={{ display: "block", width: "100%", height: "auto" }} role="img" aria-label={`Libre que te queda: hoy ${soles(libre)}`}>
        <path d={`M${X(0)},${Y(top)} L${X(days)},${Y(0)}`} stroke="var(--line)" strokeWidth="2" strokeDasharray="4 3" fill="none" />
        <text x="0" y={Y(top) + 4} fontSize="11" fill="var(--muted)">{top >= 100 ? numEje(top) : ""}</text>
        <text x="0" y={Y(0) + 2} fontSize="11" fill="var(--muted)">0</text>
        <line x1={X(today)} x2={X(today)} y1="2" y2={h} stroke="var(--muted)" strokeWidth="1" strokeDasharray="2 2" />
        <path d={path(curve)} stroke="var(--teal)" strokeWidth="2.5" fill="none" strokeLinecap="round"
          strokeDasharray={len} strokeDashoffset={drawn ? 0 : len} style={{ transition: "stroke-dashoffset 1.1s ease" }} />
        <path d={path(forecast)} stroke="var(--teal)" strokeWidth="2" strokeDasharray="4 3" fill="none" opacity={drawn ? 0.7 : 0} style={{ transition: "opacity .6s .6s" }} />
        {redDays.map((d) => {
          const p = curve.find((c) => c.day === d);
          return p ? <circle key={d} cx={X(d)} cy={Y(p.libre_cents)} r="3.5" fill="var(--bad)" /> : null;
        })}
        {todayPt && <circle cx={X(todayPt.day)} cy={Y(todayPt.libre_cents)} r="4.5" fill={libre < 0 ? "var(--bad)" : "var(--teal)"} stroke="var(--panel)" strokeWidth="2" />}
        {/* la etiqueta va a un lado de la línea del día: a la izquierda y debajo de la curva, o a la derecha y encima a inicios de mes */}
        {todayPt && <text x={alFinal ? X(todayPt.day) - 9 : X(todayPt.day) + 9} textAnchor={alFinal ? "end" : "start"} y={alFinal && Y(todayPt.libre_cents) + 20 < h - 14 ? Y(todayPt.libre_cents) + 20 : Math.max(12, Y(todayPt.libre_cents) - 9)} stroke="var(--panel)" strokeWidth="4" paintOrder="stroke" fontSize="12" fontWeight="700" fill={libre < 0 ? "var(--bad)" : "var(--teal-d)"}>hoy {soles(Math.round(libre))}</text>}
        <text x={X(0)} y={h} fontSize="11" fill="var(--muted)">1</text>
        <text x={X(days)} y={h} textAnchor="end" fontSize="11" fill="var(--muted)">{days}</text>
      </svg>
      <small className="muted" style={{ display: "block", marginTop: 2, fontSize: 12 }}>
        Libre que te queda · ┄ a tu ritmo · gris: ritmo ideal · <span style={{ color: "var(--bad)" }}>●</span> días en rojo{note ? ` · ${note}` : ""}
      </small>
    </div>
  );
}

/* ---------- Barras (7 días vs meta, mes por semana, año por mes) ---------- */

export type Bar = { label: string; value: number; value2?: number; goal?: number; today?: boolean; color?: string };

export function Bars({ bars: barsIn, h = 180, fmt = (v: number) => numEje(v), legend, goalLabel, overlay, unit = sym() }: {
  bars: Bar[]; h?: number; fmt?: (v: number) => string; legend?: { color: string; text: string }[]; goalLabel?: string;
  overlay?: { pts: number[]; color: string; label: string; dashedFrom?: number }; unit?: string;
}) {
  const [ref, w] = useWidth();
  const padL = 40, padB = 24, padT = 16;
  // sin presupuesto (todas las metas en 0) no se pinta la línea de meta ni se marca en rojo
  const conMeta = barsIn.some((b) => (b.goal ?? 0) > 0);
  const bars = conMeta ? barsIn : barsIn.map((b) => ({ ...b, goal: undefined }));
  if (!conMeta) goalLabel = undefined;
  const max = niceMax(Math.max(1, ...bars.map((b) => Math.max(b.value, b.value2 ?? 0, b.goal ?? 0)), ...(overlay?.pts ?? [0])) * 1.08);
  const n = bars.length || 1;
  const slot = (w - padL - 8) / n;
  const bw = Math.min(28, slot * (bars.some((b) => b.value2 !== undefined) ? 0.3 : 0.55));
  const Y = (v: number) => padT + (h - padT - padB) * (1 - v / max);
  const drawn = useDrawn();
  const ticks = [0, 0.5, 1].map((t) => Math.round(max * t));
  return (
    <div ref={ref}>
      <svg viewBox={`0 0 ${w} ${h}`} style={{ display: "block", width: "100%", height: "auto" }} role="img">
        {ticks.map((t) => (
          <g key={t}>
            <line x1={padL} x2={w - 4} y1={Y(t)} y2={Y(t)} stroke="var(--line)" />
            <text x={padL - 4} y={Y(t) + 3} textAnchor="end" fontSize="11" fill="var(--muted)">{t >= 100000 ? `${Math.round(t / 100000)}k` : fmt(t)}</text>
          </g>
        ))}
        {bars.map((b, i) => {
          const cx = padL + slot * i + slot / 2;
          const two = b.value2 !== undefined;
          const x1 = two ? cx - bw - 2 : cx - bw / 2;
          const col = b.color ?? (b.goal !== undefined && b.value > b.goal ? "var(--bad)" : b.today ? "var(--teal-d)" : "var(--teal)");
          return (
            <g key={i}>
              {b.goal !== undefined && (
                <line x1={cx - slot / 2 + 4} x2={cx + slot / 2 - 4} y1={Y(b.goal)} y2={Y(b.goal)} stroke="var(--warn)" strokeWidth="2" strokeDasharray="3 2" />
              )}
              <rect x={x1} width={bw} y={drawn ? Y(b.value) : Y(0)} height={drawn ? Y(0) - Y(b.value) : 0} rx="4" fill={col} style={{ transition: `y .7s ease ${i * 40}ms, height .7s ease ${i * 40}ms` }} opacity={b.today || !bars.some((x) => x.today) ? 1 : 0.85} />
              {two && <rect x={cx + 2} width={bw} y={drawn ? Y(b.value2 ?? 0) : Y(0)} height={drawn ? Y(0) - Y(b.value2 ?? 0) : 0} rx="4" fill="var(--bad)" style={{ transition: `y .7s ease ${i * 40 + 60}ms, height .7s ease ${i * 40 + 60}ms` }} />}
              <text x={cx} y={h - 8} textAnchor="middle" fontSize="11" fontWeight={b.today ? 700 : 400} fill={b.today ? "var(--teal-d)" : "var(--muted)"}>{b.label}</text>
              {b.value > 0 && n <= 8 && w > 300 && <text x={two ? x1 + bw / 2 : cx} y={Y(b.value) - 4} textAnchor="middle" fontSize="11" fill="var(--fg)">{fmt(b.value)}</text>}
            </g>
          );
        })}
        {overlay && overlay.pts.length > 1 && (() => {
          // desde `dashedFrom` la línea va punteada (forecast); el índice se incluye en ambos tramos para que no haya salto
          const cut = overlay.dashedFrom ?? overlay.pts.length;
          const d = (pts: number[], off: number) => pts.map((v, i) => `${i ? "L" : "M"}${padL + slot * (i + off) + slot / 2},${Y(v)}`).join(" ");
          return (
            <>
              <path d={d(overlay.pts.slice(0, cut + 1), 0)} stroke={overlay.color} strokeWidth="2.5" fill="none" strokeLinecap="round" opacity={drawn ? 1 : 0} style={{ transition: "opacity .5s .5s" }} />
              {cut < overlay.pts.length - 1 && <path d={d(overlay.pts.slice(cut), cut)} stroke={overlay.color} strokeWidth="2.5" strokeDasharray="5 4" fill="none" strokeLinecap="round" opacity={drawn ? 0.8 : 0} style={{ transition: "opacity .5s .7s" }} />}
              {overlay.pts.map((v, i) => <circle key={i} cx={padL + slot * i + slot / 2} cy={Y(v)} r="3" fill={i >= cut && i > 0 ? "var(--panel)" : overlay.color} stroke={overlay.color} strokeWidth="1.5" opacity={drawn ? 1 : 0} />)}
            </>
          );
        })()}
      </svg>
      {(legend || goalLabel || overlay) && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 12, fontSize: 12, color: "var(--muted)", marginTop: 4 }}>
          {legend?.map((l) => <span key={l.text}><i style={{ display: "inline-block", width: 12, height: 12, borderRadius: 3, background: l.color, verticalAlign: -2, marginRight: 5 }} />{l.text}</span>)}
          {goalLabel && <span><i style={{ display: "inline-block", width: 14, borderTop: "2px dashed var(--warn)", verticalAlign: 3, marginRight: 5 }} />{goalLabel}</span>}
          {overlay && <span><i style={{ display: "inline-block", width: 14, height: 3, background: overlay.color, verticalAlign: 3, marginRight: 5, borderRadius: 2 }} />{overlay.label}</span>}
          <span style={{ marginLeft: "auto" }}>{unit}</span>
        </div>
      )}
    </div>
  );
}

/* ---------- Dona ---------- */

export const CAT_COLORS = ["#5B4B9E", "#1AAB8A", "#D9A520", "#2E9E6B", "#D9534F", "#3B82F6", "#E97A3D", "#8B5CF6", "#0F8068", "#A0AEC0", "#F472B6", "#64748B"];

export function Donut({ parts, size = 120, center }: { parts: { pct: number; color: string }[]; size?: number; center?: string }) {
  const r = 40, c = 2 * Math.PI * r;
  const drawn = useDrawn();
  let acc = 0;
  return (
    <svg viewBox="0 0 100 100" width={size} height={size} role="img" aria-label="Distribución por categoría">
      <circle cx="50" cy="50" r={r} fill="none" stroke="var(--line)" strokeWidth="14" />
      {parts.map((p, i) => {
        const off = acc; acc += p.pct;
        return (
          <circle key={i} cx="50" cy="50" r={r} fill="none" stroke={p.color} strokeWidth="14"
            strokeDasharray={`${drawn ? (c * p.pct) / 100 : 0} ${c}`} strokeDashoffset={-(c * off) / 100}
            transform="rotate(-90 50 50)" style={{ transition: `stroke-dasharray .9s ease ${i * 60}ms` }} />
        );
      })}
      {center && <text x="50" y="54" textAnchor="middle" fontSize="12" fontWeight="700" fill="var(--fg)" fontFamily="var(--display)">{center}</text>}
    </svg>
  );
}

/* ---------- Línea de tiempo del día ---------- */

export function DayTimeline({ items, goal }: { items: { time: string; label: string; emoji: string; amount_cents: number }[]; goal: number }) {
  const [ref, w] = useWidth();
  const h = 72;
  const X = (t: string) => { const [hh, mm] = t.split(":").map(Number); return 20 + (((hh ?? 0) * 60 + (mm ?? 0)) / (24 * 60)) * (w - 40); };
  let acc = 0;
  return (
    <div ref={ref}><svg viewBox={`0 0 ${w} ${h}`} style={{ display: "block", width: "100%", height: "auto" }} role="img" aria-label="Gastos del día por hora">
      <line x1="20" x2={w - 20} y1="40" y2="40" stroke="var(--line)" strokeWidth="2" />
      {[0, 6, 12, 18, 24].map((hh) => (
        <g key={hh}>
          <line x1={X(`${hh}:00`)} x2={X(`${hh}:00`)} y1="36" y2="44" stroke="var(--muted)" />
          <text x={X(`${hh}:00`)} y="66" textAnchor="middle" fontSize="11" fill="var(--muted)">{hh}:00</text>
        </g>
      ))}
      {items.map((it, i) => {
        acc += it.amount_cents;
        const over = acc > goal;
        return (
          <g key={i}>
            <circle cx={X(it.time)} cy="40" r="11" fill={over ? "var(--bad)" : "var(--teal)"} />
            <text x={X(it.time)} y="44" textAnchor="middle" fontSize="12">{it.emoji}</text>
            <text x={X(it.time)} y={i % 2 ? 26 : 13} textAnchor="middle" fontSize="11" fontWeight="600" fill="var(--fg)">{numEje(it.amount_cents)}</text>
          </g>
        );
      })}
    </svg></div>
  );
}

/* ---------- Rueda (radar) de 8 áreas: diagnóstico "Tu salud financiera" ---------- */

export function Radar({ axes, values, previous, size = 240, max = 100 }: {
  axes: { key: string; name: string; emoji: string }[]; values: Record<string, number>; previous?: Record<string, number> | null; size?: number; max?: number;
}) {
  const cx = 150, cy = 125, R = 80;
  const n = axes.length || 1;
  const pt = (i: number, r: number): [number, number] => { const a = -Math.PI / 2 + (i * 2 * Math.PI) / n; return [cx + r * Math.cos(a), cy + r * Math.sin(a)]; };
  const poly = (vals: Record<string, number>) => axes.map((ax, i) => pt(i, (Math.max(0, Math.min(max, vals[ax.key] ?? 0)) / max) * R).join(",")).join(" ");
  const drawn = useDrawn();
  return (
    <svg viewBox="0 0 300 250" width={size} height={(size * 250) / 300} role="img" aria-label="Rueda financiera de 8 áreas" style={{ maxWidth: "100%", height: "auto" }}>
      {[0.25, 0.5, 0.75, 1].map((f) => <polygon key={f} points={axes.map((_, i) => pt(i, R * f).join(",")).join(" ")} fill="none" stroke="var(--line)" strokeWidth="1" />)}
      {axes.map((_, i) => { const [x, y] = pt(i, R); return <line key={i} x1={cx} y1={cy} x2={x} y2={y} stroke="var(--line)" />; })}
      {previous && <polygon points={poly(previous)} fill="none" stroke="var(--muted)" strokeWidth="1.5" strokeDasharray="4 3" opacity={drawn ? 0.8 : 0} style={{ transition: "opacity .6s" }} />}
      <polygon points={drawn ? poly(values) : axes.map((_, i) => pt(i, 0).join(",")).join(" ")} fill="var(--teal)" fillOpacity="0.22" stroke="var(--teal)" strokeWidth="2.5" style={{ transition: "all .8s cubic-bezier(.2,.8,.2,1)" }} />
      {axes.map((ax, i) => { const [x, y] = pt(i, (Math.max(0, Math.min(max, values[ax.key] ?? 0)) / max) * R); return <circle key={ax.key} cx={x} cy={y} r="3.5" fill="var(--teal-d)" opacity={drawn ? 1 : 0} />; })}
      {axes.map((ax, i) => {
        const [x, y] = pt(i, R + 20);
        const anchor = Math.abs(x - cx) < 6 ? "middle" : x > cx ? "start" : "end";
        return (
          <text key={ax.key} x={x} y={y} textAnchor={anchor} fontSize="10" fill="var(--muted)" dominantBaseline="middle">
            <tspan>{ax.emoji} </tspan><tspan fontWeight="600" fill="var(--fg)">{values[ax.key] ?? 0}</tspan>
          </text>
        );
      })}
    </svg>
  );
}
