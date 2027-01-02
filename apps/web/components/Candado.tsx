"use client";

import { Icono } from "@/components/Icono";
import Link from "next/link";
import type { ReactNode } from "react";
import type { PlanKey } from "@/lib/api.notificaciones";

const NOMBRE: Record<PlanKey, string> = { free: "Free", pro: "Pro", ultra: "Ultra" };
const ORDEN: Record<PlanKey, number> = { free: 0, pro: 1, ultra: 2 };

/**
 * Candado de plan (P4c): envuelve una pantalla o un botón. Si el plan del usuario no alcanza, muestra el contenido atenuado
 * con "🔒 Disponible en Pro" y un enlace a /plan. `plan` = plan mínimo de la función; `actual` = plan vigente del usuario.
 * Úsalo así: <Candado plan="pro" actual={plan.effective}>…</Candado>. Con `inline` queda como chip al lado de un botón.
 */
export function Candado({ plan, actual, children, inline = false, titulo }: { plan: PlanKey; actual: PlanKey | undefined; children: ReactNode; inline?: boolean; titulo?: string }) {
  const abierto = actual !== undefined && ORDEN[actual] >= ORDEN[plan];
  if (abierto) return <>{children}</>;
  if (inline) {
    return (
      <span className="nt-candado-inline">
        <span className="nt-lock" aria-hidden>{children}</span>
        <Link href="/plan" className="chip c-pur" title={`Disponible en ${NOMBRE[plan]}`}><Icono n="candado" size={16} style={{ marginRight: 6 }} />{NOMBRE[plan]}</Link>
      </span>
    );
  }
  return (
    <div className="nt-candado">
      <div className="nt-lock" aria-hidden>{children}</div>
      <div className="nt-candado-cap card">
        <div style={{ fontSize: 26 }}><Icono n="candado" size={16} /></div>
        <b>{titulo ?? `Disponible en ${NOMBRE[plan]}`}</b>
        <p className="hint" style={{ margin: "4px 0 10px" }}>{plan === "pro" ? "Pro · S/. 15 al mes. Pruébalo 7 días gratis." : "Ultra · S/. 25 al mes."}</p>
        <Link href="/plan" className="btn sm">Ver planes</Link>
      </div>
    </div>
  );
}

/** Chip pequeño para listas: "🔒 Pro" (sin envolver nada) */
export function ChipPlan({ plan }: { plan: PlanKey }) {
  return <Link href="/plan" className="chip c-pur" style={{ fontSize: 10 }}><Icono n="candado" size={16} style={{ marginRight: 6 }} />{NOMBRE[plan]}</Link>;
}
