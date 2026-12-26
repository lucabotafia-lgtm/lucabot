"use client";

import { useMemo, useState } from "react";
import { api, hoy } from "@/lib/api";
import { isoLocal } from "@/lib/demo";
import { capitalizar, mesNombre, soles } from "@/lib/format";
import type { BudgetItem } from "@/lib/types";
import { useQuery } from "@/components/useQuery";
import { Sheet } from "@/components/Sheet";
import { CountUp, Empty, ErrorCard, PageTitle, SkCard, Toast, chipClass, colorVar, useToast } from "@/components/ui";

export default function Presupuestos() {
  const d = hoy();
  const month = isoLocal(d).slice(0, 7);
  const { data, loading, error, refetch, setData } = useQuery(() => api.budgets(month), [month]);
  const [sel, setSel] = useState<BudgetItem | null>(null);
  const [tope, setTope] = useState("");
  const [busy, setBusy] = useState(false);
  const [toast, show] = useToast();

  const grupos = useMemo(() => {
    const items = data?.items ?? [];
    return [
      { t: "Variables · lo que puedes mover", items: items.filter((i) => !i.category.is_fixed) },
      { t: "Fijos · compromisos", items: items.filter((i) => i.category.is_fixed) },
    ].filter((g) => g.items.length);
  }, [data]);

  function abrir(i: BudgetItem) { setSel(i); setTope(String(i.limit_cents / 100)); }

  async function guardar() {
    if (!sel) return;
    const cents = Math.round((parseFloat(tope.replace(",", ".")) || 0) * 100);
    if (cents <= 0) { show("El tope debe ser mayor a 0."); return; }
    setBusy(true);
    try {
      const r = await api.putBudget(month, sel.category.id, cents);
      setData(r);
      setSel(null);
      show(`Tope de ${sel.category.name} ahora es ${soles(cents)}.`);
    } catch (e) { show(e instanceof Error ? e.message : "No se pudo guardar"); }
    finally { setBusy(false); }
  }

  const mes = capitalizar(mesNombre(d.getMonth()));

  return (
    <div className="fade-up">
      <PageTitle>Presupuestos · {mes}</PageTitle>
      {error && <ErrorCard msg={error} retry={refetch} />}
      {loading && !data && <div style={{ display: "grid", gap: 10 }}><SkCard lines={1} /><div style={{ display: "grid", gap: 10, gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))" }}>{Array.from({ length: 6 }).map((_, i) => <SkCard key={i} lines={1} />)}</div></div>}
      {data && data.items.length === 0 && (
        <Empty emoji="🎯" title="Todavía no tienes topes" example="Ej.: Comida S/. 400 al mes. LucaBot te avisa al 70 % y al 90 %." />
      )}
      {data && data.items.length > 0 && (
        <>
          <div className="card" style={{ marginBottom: 12 }}>
            <div className="row" style={{ border: 0, padding: "0 0 6px" }}>
              <span>Usado del mes</span>
              <b className="tnum"><CountUp value={data.used_cents} format={(v) => soles(v)} /> de {soles(data.total_cents)} · {data.pct} %</b>
            </div>
            <div className="bar" style={{ height: 10 }}><i style={{ width: `${Math.min(100, data.pct)}%`, background: colorVar(data.pct >= 90 ? "rojo" : data.pct >= 70 ? "amarillo" : "verde") }} /></div>
            <p className="hint">Verde hasta 69 %, amarillo de 70 a 89 %, rojo desde 90 %. Toca una categoría para ajustar su tope.</p>
          </div>

          {grupos.map((g) => (
            <section key={g.t} style={{ marginBottom: 14 }}>
              <div className="lbl" style={{ margin: "0 0 8px", paddingLeft: 8, borderLeft: "3px solid var(--purple)" }}>{g.t}</div>
              <div style={{ display: "grid", gap: 10, gridTemplateColumns: "repeat(auto-fill, minmax(230px, 1fr))" }}>
                {g.items.map((i) => (
                  <button key={i.category.id} className="card" onClick={() => abrir(i)} style={{ textAlign: "left", cursor: "pointer", minHeight: 44 }} aria-label={`${i.category.name}: ${soles(i.used_cents)} de ${soles(i.limit_cents)}. ${i.message}. Ajustar tope`}>
                    <div className="row" style={{ border: 0, padding: "0 0 6px" }}>
                      <b>{i.category.emoji} {i.category.name}</b>
                      <span className={`chip ${chipClass(i.color)}`}>{i.pct} %</span>
                    </div>
                    <div className="bar"><i style={{ width: `${Math.min(100, i.pct)}%`, background: colorVar(i.color) }} /></div>
                    <div className="row" style={{ border: 0, padding: "6px 0 0", fontSize: 12, color: "var(--muted)" }}>
                      <span>{soles(i.used_cents)} de {soles(i.limit_cents)}</span>
                      <span style={{ color: i.color === "verde" ? "var(--ok)" : i.color === "amarillo" ? "var(--warn-t)" : "var(--bad)", fontWeight: 600 }}>{i.message} · ✏️</span>
                    </div>
                  </button>
                ))}
              </div>
            </section>
          ))}
        </>
      )}

      <Sheet open={!!sel} onClose={() => setSel(null)} title={sel ? `Ajustar tope · ${sel.category.emoji} ${sel.category.name}` : ""}>
        {sel && (
          <>
            <div className="row" style={{ border: 0, padding: "0 0 8px" }}>
              <span>Llevas <b>{soles(sel.used_cents)}</b> este mes</span>
              <span className={`chip ${chipClass(sel.color)}`}>{sel.pct} % · {sel.message}</span>
            </div>
            <label className="lbl" htmlFor="tope">Tope del mes</label>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span className="kpi" style={{ fontSize: 18, color: "var(--muted)" }}>S/.</span>
              <input id="tope" className="field kpi" inputMode="decimal" value={tope} onChange={(e) => setTope(e.target.value.replace(/[^\d.,]/g, ""))} style={{ fontSize: 24 }} />
            </div>
            <div className="chips" style={{ marginTop: 8 }}>
              {[0.8, 0.9, 1.1, 1.25].map((k) => {
                const v = Math.ceil((sel.limit_cents * k) / 1000) * 10;
                return <button key={k} onClick={() => setTope(String(v))}>{k < 1 ? "−" : "+"}{Math.round(Math.abs(1 - k) * 100)} % → {soles(v * 100)}</button>;
              })}
            </div>
            {(() => {
              const cents = Math.round((parseFloat(tope) || 0) * 100);
              const pct = cents ? Math.round((sel.used_cents / cents) * 100) : 0;
              return cents > 0 ? <p className="hint">Con este tope irías en <b>{pct} %</b>{pct >= 90 ? ", seguiría en rojo." : pct >= 70 ? ", quedaría en amarillo." : ", quedaría en verde."}</p> : null;
            })()}
            <button className="btn block" style={{ marginTop: 12 }} onClick={guardar} disabled={busy}>{busy ? "Guardando…" : "Guardar tope"}</button>
            <p className="hint" style={{ textAlign: "center" }}>Puedes cambiarlo después desde Configuración.</p>
          </>
        )}
      </Sheet>
      <Toast msg={toast} />
    </div>
  );
}
