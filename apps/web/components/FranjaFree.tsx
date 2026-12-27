"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { apiNotif, type PlanView } from "@/lib/api.notificaciones";

/**
 * Franja del plan Free (P5): transacciones que quedan este mes (50) y acceso a /plan. En Pro/Ultra no se muestra.
 * Lista para que otros módulos la pongan arriba de su pantalla: <FranjaFree />. Con `plan` ya cargado no vuelve a pedirlo.
 */
export function FranjaFree({ plan: given }: { plan?: PlanView } = {}) {
  const [plan, setPlan] = useState<PlanView | null>(given ?? null);
  useEffect(() => { if (!given) apiNotif.plan().then(setPlan).catch(() => undefined); }, [given]);
  if (!plan || plan.remaining_tx === null) return null;
  if (plan.beta) return null; // beta abierta: no hay tope que mostrar
  const pct = Math.min(100, Math.round((plan.used_tx / plan.free_limit) * 100));
  const agotado = plan.remaining_tx === 0;
  return (
    <div className={`nt-franja ${agotado ? "nt-franja-bad" : ""}`} role="status">
      <div style={{ flex: 1, minWidth: 0 }}>
        <b>{agotado ? "Llegaste al tope del plan Free" : `Te quedan ${plan.remaining_tx} de ${plan.free_limit} transacciones este mes`}</b>
        <div className="bar" style={{ height: 4, marginTop: 4 }}><i style={{ width: `${pct}%`, background: agotado ? "var(--bad)" : "var(--purple)" }} /></div>
      </div>
      <Link href="/plan" className="btn sm" style={{ background: "var(--purple)", borderColor: "var(--purple)", whiteSpace: "nowrap" }}>{plan.trial_used ? "Ver Pro" : "Probar Pro 7 días"}</Link>
    </div>
  );
}
