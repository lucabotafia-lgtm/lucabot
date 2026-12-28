// Cliente de Inversiones (apps/api/src/modules/inversiones.ts)
import { ApiFail, IS_DEMO } from "./api";
import type { ApiError } from "./types";

export type InvKind = "fondo" | "accion" | "cripto" | "deposito" | "otro";
export type InvMove = { id: string; type: "aporte" | "retiro" | "valor"; amount_cents: number; date: string; tx_id: string | null; account_name: string | null };
export type InvMonth = { month: string; label: string; value_cents: number; contributed_cents: number; net_flow_cents: number; gain_cents: number; pct: number | null };
export type Inversion = {
  id: string; name: string; kind: InvKind; currency: string; note: string | null; monthly_cents: number | null; monthly_day: number | null; is_active: boolean; emoji: string; kind_label: string;
  value_cents: number; contributed_cents: number; withdrawn_cents: number; gain_cents: number; gain_pct: number | null; month_gain_cents: number; month_pct: number | null;
  value_home_cents: number; value_date: string | null; stale_days: number | null; months: InvMonth[]; moves: InvMove[];
};
export type Portafolio = { value_cents: number; contributed_cents: number; gain_cents: number; gain_pct: number | null; month_gain_cents: number; month_pct: number | null; month_label: string; items: Inversion[]; closed: Inversion[]; months: InvMonth[] };
export type NuevaInversion = { name: string; kind: InvKind; currency: "PEN" | "USD"; invested_cents: number; value_cents?: number | null; date?: string; account_id?: string | null; monthly_cents?: number | null; monthly_day?: number | null };

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api/proxy${path}`, { method, headers: body ? { "Content-Type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined, credentials: "same-origin" });
  if (res.status === 401 && typeof window !== "undefined") window.location.href = "/entrar/vencido?motivo=sesion";
  const text = await res.text();
  let json: unknown = {};
  try { json = text ? JSON.parse(text) : {}; } catch { throw new ApiFail(res.status, "error", "Algo falló. Inténtalo de nuevo."); }
  if (!res.ok) { const e = json as ApiError; throw new ApiFail(res.status, e?.error?.code ?? "error", e?.error?.message ?? "Algo falló. Inténtalo de nuevo."); }
  return json as T;
}
const VACIO: Portafolio = { value_cents: 0, contributed_cents: 0, gain_cents: 0, gain_pct: null, month_gain_cents: 0, month_pct: null, month_label: "", items: [], closed: [], months: [] };
export const apiInversiones = {
  ver: (): Promise<Portafolio> => (IS_DEMO ? Promise.resolve(VACIO) : call("GET", "/api/inversiones")),
  crear: (b: NuevaInversion): Promise<{ id: string; portafolio: Portafolio }> => call("POST", "/api/inversiones", b),
  editar: (id: string, b: Partial<{ name: string; kind: InvKind; note: string | null; monthly_cents: number | null; monthly_day: number | null; is_active: boolean }>): Promise<Portafolio> => call("PATCH", `/api/inversiones/${id}`, b),
  borrar: (id: string): Promise<Portafolio> => call("DELETE", `/api/inversiones/${id}`),
  mover: (id: string, b: { type: InvMove["type"]; amount_cents: number; date?: string; account_id?: string | null }): Promise<Portafolio> => call("POST", `/api/inversiones/${id}/movimientos`, b),
  borrarMov: (id: string, mid: string): Promise<Portafolio> => call("DELETE", `/api/inversiones/${id}/movimientos/${mid}`),
};
