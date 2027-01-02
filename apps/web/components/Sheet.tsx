"use client";

import { Icono } from "@/components/Icono";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

/** Hoja inferior en celular, panel lateral en PC. Cierra con Escape o tocando fuera. */
export function Sheet({ open, onClose, title, children, wide = false }: {
  open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; wide?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    const t = setTimeout(() => {
      const first = ref.current?.querySelector<HTMLElement>("input, button, select, textarea, [tabindex]");
      first?.focus();
    }, 50);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
      clearTimeout(t);
      prev?.focus?.();
    };
  }, [open, onClose]);
  if (!open || !mounted) return null;
  return createPortal(
    <>
      <div className="scrim" onClick={onClose} aria-hidden />
      <div ref={ref} className="sheet" role="dialog" aria-modal="true" aria-label={typeof title === "string" ? title : undefined} style={wide ? { width: 560 } : undefined}>
        <div className="grab" />
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
          <h2 style={{ fontSize: 18 }}>{title}</h2>
          <button onClick={onClose} aria-label="Cerrar" style={{ border: 0, background: "var(--bg)", borderRadius: "50%", width: 36, height: 36, color: "var(--muted)", fontSize: 16 }}><Icono n="cerrar" size={16} /></button>
        </div>
        {children}
      </div>
    </>,
    document.body,
  );
}
