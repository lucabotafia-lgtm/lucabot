"use client";

import { Icono } from "@/components/Icono";
import { useState } from "react";
import { apiNotif, type PlanKey, type PlanView } from "@/lib/api.notificaciones";
import { fechaCorta } from "@/lib/format";
import { useQuery } from "@/components/useQuery";
import { FranjaFree } from "@/components/FranjaFree";
import { ErrorCard, PageTitle, SkCard, Toast, useToast } from "@/components/ui";

const ORDEN: Record<PlanKey, number> = { free: 0, pro: 1, ultra: 2 };

export default function PlanPage() {
  const { data, loading, error, refetch, setData } = useQuery(() => apiNotif.plan(), []);
  const [busy, setBusy] = useState(false);
  const [bajar, setBajar] = useState(false);
  const [toast, show] = useToast();
  if (error) return <ErrorCard msg={error} retry={refetch} />;
  if (loading || !data) return <SkCard lines={6} tall />;
  const p: PlanView = data;

  const probar = async () => {
    setBusy(true);
    try { const r = await apiNotif.tryPro(); setData(() => r); show("🎉 Pro activado por 7 días"); } catch (e) { show((e as Error).message); } finally { setBusy(false); }
  };
  const aFree = async () => {
    setBusy(true);
    try { const r = await apiNotif.changePlan("free"); setData(() => r); setBajar(false); show("Volviste a Free"); } catch (e) { show((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <div className="fade-up">
      <PageTitle>Mi plan</PageTitle>
      {p.beta && <div className="card" style={{ marginBottom: 12, borderColor: "var(--teal)" }}><b><Icono n="prueba" size={16} style={{ marginRight: 6 }} />{p.beta_text ?? "En la beta todo está incluido"}</b><br /><small className="muted">Mientras dure la beta no hay topes ni candados: usa todo lo de Pro y Ultra sin pagar.</small></div>}
      <FranjaFree plan={p} />
      <div className="card" style={{ marginBottom: 12 }}>
        <div className="row" style={{ border: 0, padding: 0 }}>
          <span>Plan actual: <b>{p.name}</b>{p.trial_active && p.trial_until ? <><br /><small className="muted">Prueba gratis hasta el {fechaCorta(p.trial_until)}. Después vuelves a Free sin cobros.</small></> : null}</span>
          <span className="chip c-teal">{p.trial_active ? "prueba" : "activo"}</span>
        </div>
        {p.remaining_tx !== null && !p.beta && <div className="row" style={{ border: 0, padding: "8px 0 0" }}><span>Transacciones este mes</span><b>{p.used_tx} de {p.free_limit}</b></div>}
      </div>

      <div className="nt-planes">
        {p.plans.map((pl) => {
          const actual = pl.key === p.effective;
          const destacado = pl.key === "pro";
          return (
            <div key={pl.key} className="card nt-plan" style={destacado ? { borderColor: "var(--teal)" } : undefined} aria-current={actual ? "true" : undefined}>
              <div className="row" style={{ border: 0, padding: 0 }}>
                <b style={{ fontFamily: "var(--display)", fontSize: 18 }}>{pl.name}</b>
                {actual ? <span className="chip c-teal">tu plan</span> : destacado ? <span className="chip c-pur">recomendado</span> : null}
              </div>
              <div style={{ color: "var(--marca)", fontWeight: 800, fontSize: 18, marginTop: 2 }}>{pl.price_label}</div>
              {pl.intro && <div style={{ fontSize: 12, fontWeight: 600, color: "var(--marca)", margin: "8px 0 2px" }}>{pl.intro}</div>}
              <ul style={{ margin: "4px 0 0", paddingLeft: 18, fontSize: 13, lineHeight: 1.6 }}>{pl.features.map((f) => <li key={f}>{f}</li>)}</ul>
              <div style={{ marginTop: 12 }}>
                {actual ? (
                  pl.key !== "free" && !p.trial_active ? (
                    !bajar ? <button className="btn sm ghost block" onClick={() => setBajar(true)}>Volver a Free</button>
                      : <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}><button className="btn sm ghost" onClick={() => setBajar(false)}>Quedarme</button><button className="btn sm danger" disabled={busy} onClick={aFree}>Sí, bajar</button></div>
                  ) : <button className="btn sm block" disabled>Es tu plan</button>
                ) : ORDEN[pl.key] > ORDEN[p.effective] ? (
                  pl.key === "pro" && p.plan === "free" && !p.trial_used
                    ? <button className="btn sm block" disabled={busy} onClick={probar}>{busy ? "Activando…" : "Probar 7 días gratis"}</button>
                    : <button className="btn sm block ghost" disabled title="Los pagos llegan pronto">Pronto · pagos en camino</button>
                ) : (
                  <button className="btn sm block ghost" disabled>Incluido en tu plan</button>
                )}
              </div>
            </div>
          );
        })}
      </div>
      <p className="hint" style={{ marginTop: 10 }}>Los invitados de un espacio Compartido entran gratis a ese espacio; su LucaBot personal sigue en el plan que cada uno tenga. En Free, lo que es de Pro o Ultra se ve con candado 🔒 y el nombre del plan.</p>
      <p className="hint">Todavía no cobramos: los planes de pago se activan cuando llegue el pago por Yape o tarjeta. Mientras, puedes probar Pro 7 días.</p>
      <Toast msg={toast} />
    </div>
  );
}
