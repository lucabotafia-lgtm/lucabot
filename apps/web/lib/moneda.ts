// Moneda principal de quien está usando la web. La fija Shell al leer su configuración; los textos usan sym() y soles().
// En el API, "PEN" en una cuenta o movimiento significa "la moneda principal" (ver packages/core/src/moneda.ts).
import { useEffect, useState } from "react";
export type Moneda = { code: string; symbol: string; name: string; plural: string; fx_usd: number; hormiga_cents: number };
/** Para pantallas que no se redibujan enteras al cambiar de moneda (la bienvenida, que perdería lo escrito) */
export function useMoneda(): Moneda {
  const [, set] = useState(0);
  useEffect(() => { const f = () => set((n) => n + 1); window.addEventListener("lb:moneda-lista", f); return () => window.removeEventListener("lb:moneda-lista", f); }, []);
  return actual;
}
const PEN: Moneda = { code: "PEN", symbol: "S/.", name: "Sol peruano", plural: "soles", fx_usd: 3.75, hormiga_cents: 1500 };
const KEY = "lb_moneda";
let actual: Moneda = PEN;
export const moneda = (): Moneda => actual;
export const sym = (): string => actual.symbol;
/** Símbolo de una cuenta o movimiento */
export const symDe = (cur: string | null | undefined): string => (!cur || cur === "PEN" ? actual.symbol : cur === "USD" ? "US$" : cur === "EUR" ? "€" : cur);
/** Guarda la moneda y dice si cambió (para volver a dibujar) */
export function fijarMoneda(m: Moneda): boolean {
  const cambio = m.code !== actual.code || m.fx_usd !== actual.fx_usd;
  m = { ...m, symbol: m.symbol.replace(/\u00a0/g, "") };
  actual = m;
  try { if (m.code === "PEN" && m.fx_usd === PEN.fx_usd) localStorage.removeItem(KEY); else localStorage.setItem(KEY, JSON.stringify(m)); } catch { /* sin storage */ }
  if (cambio && typeof window !== "undefined") window.dispatchEvent(new Event("lb:moneda-lista"));
  return cambio;
}
export function leerMoneda(): Moneda | null { try { const v = localStorage.getItem(KEY); return v ? (JSON.parse(v) as Moneda) : null; } catch { return null; } }
