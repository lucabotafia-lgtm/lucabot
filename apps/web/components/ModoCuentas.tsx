"use client";
// Modo de cuentas: Práctico (una por banco) o Detallado (cada cuenta aparte), y las tarjetas que LucaBot ya reconoce en las capturas.
import { Icono } from "@/components/Icono";
import { useState } from "react";
import { apiCuentas, type Cuenta, type ModoCuentas as Modo } from "@/lib/api.cuentas";
import { useQuery } from "@/components/useQuery";

export const MODOS: { key: Modo["modo"]; icono: string; label: string; hint: string }[] = [
  { key: "practico", icono: "rapido", label: "Práctico", hint: "Una cuenta por banco y casi sin preguntas. Tu tarjeta de crédito va siempre aparte." },
  { key: "detallado", icono: "detalle", label: "Detallado", hint: "Cada cuenta por separado, con su saldo como en el banco. Toma unos minutos armarlo." },
];

export function ElegirModo({ modo, onPick, disabled }: { modo: Modo["modo"]; onPick: (m: Modo["modo"]) => void; disabled?: boolean }) {
  return (
    <div role="radiogroup" aria-label="Modo de cuentas">
      {MODOS.map((m) => (
        <button key={m.key} type="button" role="radio" aria-checked={modo === m.key} disabled={disabled} className={`opt ${modo === m.key ? "sel" : ""}`} onClick={() => onPick(m.key)}>
          <b><Icono n={m.icono} size={22} /></b><span style={{ flex: 1 }}><b style={{ fontSize: 14 }}>{m.label}</b><br /><span className="muted" style={{ fontSize: 12 }}>{m.hint}</span></span>
        </button>
      ))}
    </div>
  );
}

export function ModoCuentas({ cuentas, onMsg }: { cuentas: Cuenta[]; onMsg: (m: string) => void }) {
  const { data, setData } = useQuery(() => apiCuentas.modo(), []);
  const [abierto, setAbierto] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!data) return null;
  const cur = MODOS.find((m) => m.key === data.modo)!;
  const run = async (f: () => Promise<Modo>, msg: string) => {
    setBusy(true);
    try { const r = await f(); setData(() => r); onMsg(msg); } catch (e) { onMsg((e as Error).message); } finally { setBusy(false); }
  };
  const elegibles = cuentas.filter((c) => c.is_active && !c.linked_to && c.type !== "efectivo" && c.type !== "billetera");
  return (
    <div className="card" style={{ marginBottom: 10 }}>
      <div className="row" style={{ border: 0, padding: 0 }}>
        <span><b><Icono n={cur.icono} size={16} style={{ marginRight: 6 }} /> Modo {cur.label}</b><br /><small className="muted">{cur.hint}</small></span>
        <button className="btn sm ghost" onClick={() => setAbierto(!abierto)} aria-expanded={abierto}>{abierto ? "Cerrar" : "Cambiar"}</button>
      </div>
      {abierto && <ElegirModo modo={data.modo} disabled={busy} onPick={(m) => { if (m !== data.modo) void run(() => apiCuentas.setModo(m), `Modo ${m === "detallado" ? "Detallado" : "Práctico"} activado`); }} />}
      {data.modo === "detallado" && <p className="hint">Ponles su número en el nombre, por ejemplo “BBVA 1234”: así le escribes a LucaBot “café 12 con la 1234”.</p>}
      {data.tarjetas.length > 0 && (
        <div style={{ marginTop: 10 }}>
          <div className="lbl" style={{ marginBottom: 4 }}>Tarjetas que LucaBot reconoce</div>
          {data.tarjetas.map((t) => (
            <div className="row" key={t.id} style={{ gap: 8 }}>
              <span style={{ minWidth: 0, flex: 1 }}>{t.label}</span>
              <select className="field" aria-label={`Cuenta de ${t.label}`} value={t.account_id} disabled={busy} style={{ width: "auto", maxWidth: 170, margin: 0 }} onChange={(e) => void run(() => apiCuentas.cambiarTarjeta(t.id, e.target.value), `${t.label} cambiada`)}>
                {elegibles.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
              <button className="btn sm ghost" aria-label={`Olvidar ${t.label}`} disabled={busy} onClick={() => void run(() => apiCuentas.olvidarTarjeta(t.id), `Olvidé ${t.label}. La próxima vez te pregunto.`)}><Icono n="cerrar" size={16} /></button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
