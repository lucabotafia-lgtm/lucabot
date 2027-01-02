"use client";

import { Icono } from "./Icono";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { Color } from "@/lib/types";
import { semaforoEmoji } from "@/lib/format";

/* ---------- utilidades ---------- */

export function colorVar(c: Color): string {
  return c === "verde" ? "var(--ok)" : c === "amarillo" ? "var(--warn)" : "var(--bad)";
}
export function ringVar(c: Color): string {
  return c === "verde" ? "var(--teal)" : c === "amarillo" ? "var(--warn)" : "var(--bad)";
}
export function chipClass(c: Color): string {
  return c === "verde" ? "c-ok" : c === "amarillo" ? "c-warn" : "c-bad";
}

export function useReducedMotion(): boolean {
  const [r, setR] = useState(false);
  useEffect(() => {
    const m = window.matchMedia("(prefers-reduced-motion: reduce)");
    setR(m.matches);
    const f = () => setR(m.matches);
    m.addEventListener("change", f);
    return () => m.removeEventListener("change", f);
  }, []);
  return r;
}

export function useIsPC(): boolean {
  const [pc, setPc] = useState(false);
  useEffect(() => {
    const m = window.matchMedia("(min-width: 900px)");
    setPc(m.matches);
    const f = () => setPc(m.matches);
    m.addEventListener("change", f);
    return () => m.removeEventListener("change", f);
  }, []);
  return pc;
}

/* ---------- número que cuenta de 0 al valor ---------- */

export function useCountUp(target: number, ms = 700): number {
  const [v, setV] = useState(0);
  const reduced = useReducedMotion();
  const first = useRef(true);
  useEffect(() => {
    if (reduced || !first.current) { setV(target); return; }
    first.current = false;
    let raf = 0;
    const t0 = performance.now();
    const tick = (t: number) => {
      const p = Math.min(1, (t - t0) / ms);
      const e = 1 - Math.pow(1 - p, 3);
      setV(Math.round(target * e));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, ms, reduced]);
  return v;
}

export function CountUp({ value, format }: { value: number; format: (n: number) => string }) {
  const v = useCountUp(value);
  return <span className="tnum">{format(v)}</span>;
}

/* ---------- anillos ---------- */

export function Ring({ pct, size = 64, color = "var(--teal)", stroke = 7, label, children }: {
  pct: number; size?: number; color?: string; stroke?: number; label?: string; children?: ReactNode;
}) {
  const r = (64 - stroke) / 2;
  const c = 2 * Math.PI * r;
  const [drawn, setDrawn] = useState(false);
  useEffect(() => { const id = requestAnimationFrame(() => setDrawn(true)); return () => cancelAnimationFrame(id); }, []);
  const p = Math.max(0, Math.min(100, pct));
  return (
    <svg viewBox="0 0 64 64" width={size} height={size} role="img" aria-label={label ?? `${pct} %`}>
      <circle cx="32" cy="32" r={r} fill="none" stroke="var(--line)" strokeWidth={stroke} />
      <circle
        className="ring-draw"
        cx="32" cy="32" r={r} fill="none" stroke={color} strokeWidth={stroke}
        strokeDasharray={c} strokeDashoffset={drawn ? c - (c * p) / 100 : c}
        strokeLinecap="round" transform="rotate(-90 32 32)"
      />
      {children ?? (
        <text x="32" y="36" textAnchor="middle" style={{ fontSize: 13, fontWeight: 700, fill: "var(--fg)", fontFamily: "var(--display)" }}>
          {pct}%
        </text>
      )}
    </svg>
  );
}

export function HalfRing({ pct, width = 110, color = "var(--teal)", label }: { pct: number; width?: number; color?: string; label?: string }) {
  const r = 50;
  const half = Math.PI * r;
  const [drawn, setDrawn] = useState(false);
  useEffect(() => { const id = requestAnimationFrame(() => setDrawn(true)); return () => cancelAnimationFrame(id); }, []);
  const p = Math.max(0, Math.min(100, pct));
  return (
    <svg viewBox="0 0 120 70" width={width} height={(width * 70) / 120} role="img" aria-label={label ?? `${pct} %`}>
      <path d="M10,65 A50,50 0 0,1 110,65" fill="none" stroke="var(--line)" strokeWidth="12" strokeLinecap="round" />
      <path
        className="ring-draw"
        d="M10,65 A50,50 0 0,1 110,65" fill="none" stroke={color} strokeWidth="12" strokeLinecap="round"
        strokeDasharray={half} strokeDashoffset={drawn ? half - (half * p) / 100 : half}
      />
      <text x="60" y="60" textAnchor="middle" style={{ fontSize: 17, fontWeight: 700, fill: "var(--fg)", fontFamily: "var(--display)" }}>{pct} %</text>
    </svg>
  );
}

/* ---------- chips de semáforo ---------- */

export function SemChip({ color, children }: { color: Color; children: ReactNode }) {
  return <span className={`chip ${chipClass(color)}`}>{semaforoEmoji(color)} {children}</span>;
}

/* ---------- esqueleto ---------- */

export function Sk({ h = 14, w = "100%", r = 8, className = "" }: { h?: number; w?: number | string; r?: number; className?: string }) {
  return <div className={`sk ${className}`} style={{ height: h, width: w, borderRadius: r }} aria-hidden />;
}

export function SkCard({ lines = 3, tall = false }: { lines?: number; tall?: boolean }) {
  return (
    <div className="card" aria-busy="true" aria-label="Cargando">
      <Sk h={11} w={140} />
      <div style={{ height: 10 }} />
      <Sk h={tall ? 30 : 22} w={120} />
      <div style={{ height: 12 }} />
      {Array.from({ length: lines }).map((_, i) => (
        <div key={i} style={{ marginBottom: 8 }}><Sk h={12} w={`${90 - i * 12}%`} /></div>
      ))}
    </div>
  );
}

/* ---------- estado vacío ---------- */

export function Empty({ emoji, icono = "brote", title, example, action }: { emoji?: string; icono?: string; title: string; example: string; action?: ReactNode }) {
  return (
    <div className="card fade-up" style={{ textAlign: "center", padding: "22px 16px" }}>
      <div style={{ fontSize: 34, color: "var(--marca)" }}>{emoji ?? <Icono n={icono} size={34} />}</div>
      <div style={{ fontWeight: 700, marginTop: 6 }}>{title}</div>
      <p className="hint" style={{ margin: "4px auto 12px", maxWidth: 360 }}>{example}</p>
      {action}
    </div>
  );
}

/* ---------- toast ---------- */

export function Toast({ msg }: { msg: string | null }) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  if (!msg || !mounted) return null;
  return createPortal(<div className="toast" role="status" aria-live="polite">{msg}</div>, document.body);
}

export function useToast(): [string | null, (m: string) => void] {
  const [m, setM] = useState<string | null>(null);
  const t = useRef<ReturnType<typeof setTimeout> | null>(null);
  const show = (s: string) => {
    setM(s);
    if (t.current) clearTimeout(t.current);
    t.current = setTimeout(() => setM(null), 2600);
  };
  return [m, show];
}

/* ---------- barra de periodo con flechas ---------- */

export type Per = "hoy" | "7dias" | "mes" | "anio";
export const PER_LABEL: Record<Per, string> = { hoy: "Día", "7dias": "Semana", mes: "Mes", anio: "Año" };

export function PeriodBar({ period, onPeriod, offset, onOffset, label }: {
  period: Per; onPeriod: (p: Per) => void; offset: number; onOffset: (n: number) => void; label?: string;
}) {
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", justifyContent: "space-between", marginBottom: 10 }}>
      <div className="seg" role="tablist" aria-label="Periodo">
        {(Object.keys(PER_LABEL) as Per[]).map((p) => (
          <button key={p} role="tab" aria-selected={p === period} onClick={() => { onPeriod(p); onOffset(0); }}>{PER_LABEL[p]}</button>
        ))}
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
        <button className="btn ghost sm" aria-label="Periodo anterior" onClick={() => onOffset(offset - 1)} style={{ minWidth: 40, padding: "6px 10px" }}>‹</button>
        <span style={{ fontWeight: 600, fontSize: 13, minWidth: 90, textAlign: "center" }}>{label ?? ""}</span>
        <button className="btn ghost sm" aria-label="Periodo siguiente" onClick={() => onOffset(offset + 1)} disabled={offset >= 0} style={{ minWidth: 40, padding: "6px 10px" }}>›</button>
      </div>
    </div>
  );
}

export function PageTitle({ children, extra }: { children: ReactNode; extra?: ReactNode }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, padding: "4px 0 12px", flexWrap: "wrap" }}>
      <h1 style={{ fontSize: 22 }}>{children}</h1>
      {extra}
    </div>
  );
}

export function ErrorCard({ msg, retry }: { msg: string; retry?: () => void }) {
  return (
    <div className="card" role="alert" style={{ borderLeft: "4px solid var(--bad)" }}>
      <b>No pude cargar esto.</b>
      <p className="hint" style={{ marginTop: 4 }}>{msg}</p>
      {retry && <button className="btn sm ghost" style={{ marginTop: 10 }} onClick={retry}>Reintentar</button>}
    </div>
  );
}
