"use client";

/** Interruptor accesible con la clase .sw existente (misma pieza que la bienvenida). */
export function Interruptor({ on, onChange, label, disabled = false }: { on: boolean; onChange: (v: boolean) => void; label?: string; disabled?: boolean }) {
  return (
    <button type="button" className="sw" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={() => onChange(!on)} style={{ background: "none", border: 0, padding: 0, opacity: disabled ? 0.5 : 1 }}>
      <i className={on ? "on" : ""} />
    </button>
  );
}
