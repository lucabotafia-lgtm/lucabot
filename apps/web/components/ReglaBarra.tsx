import { soles } from "@/lib/format";

/** Una fila del 50/30/20: barra partida por tonos (oscuro = fijo, claro = variable) con la marca de la meta. La usan Presupuestos (plan) y Reportes (real). */
export type Parte = { key: string; cents: number };
export const TONO: Record<string, string> = { obligatorios: "#5B4B9E", necesarios: "#9A8BE0", membresias: "#B9831A", discrecionales: "#E6B450", ahorro: "var(--teal)" };
const CORTO: Record<string, string> = { obligatorios: "Obligatorios", necesarios: "Necesarios", membresias: "Membresías", discrecionales: "Discrecionales", ahorro: "Ahorro" };

export function ReglaBarra({ titulo, meta, partes, base, minimo, nota }: { titulo: string; meta: number; partes: Parte[]; base: number; minimo?: boolean; nota?: string }) {
  const total = partes.reduce((s, p) => s + p.cents, 0), pct = base > 0 ? Math.round((total / base) * 100) : 0;
  const mal = minimo ? pct < meta : pct > meta;
  const ver = partes.filter((p) => p.cents > 0);
  return (
    <div style={{ marginBottom: 8 }}>
      <div className="row" style={{ border: 0, padding: "3px 0 2px", fontSize: 13 }}><span>{titulo} <small className="muted">{minimo ? "mínimo" : "meta"} {meta} %</small></span><span className="tnum">{soles(total)} · <b style={{ color: mal ? "var(--bad)" : "var(--ok)" }}>{pct} %</b></span></div>
      <div className="pf-barra" role="img" aria-label={`${titulo}: ${pct} % de tu ingreso, meta ${meta} %`}><span>{ver.map((p) => <i key={p.key} style={{ width: `${(p.cents / Math.max(base, total)) * 100}%`, background: TONO[p.key] }} />)}</span><u style={{ left: `${meta}%` }} /></div>
      <small className="muted pf-ley">{!minimo && ver.map((p) => <span key={p.key}><i style={{ background: TONO[p.key] }} />{CORTO[p.key]} {soles(p.cents)}</span>)}{nota && <span>{nota}</span>}</small>
    </div>
  );
}
