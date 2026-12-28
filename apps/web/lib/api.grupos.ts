// Grupos de reto (apps/api/src/modules/grupos.ts). Solo %, días, racha y PL: nunca montos.
import { ApiFail, IS_DEMO } from "./api";
import type { ApiError } from "./types";
export type Goal = "ahorro" | "verdes" | "pl";
export type RankRow = { user_id: string; alias: string; me: boolean; pos: number; medal: string; saving_pct: number | null; green_days: number; streak: number; pl: number; value: number | null };
export type Grupo = { id: string; name: string; code: string; goal: Goal; goal_label: string; goal_emoji: string; owner: boolean; members: number; month: string; month_label: string; days_left: number; rows: RankRow[]; tip: string; last: { month_label: string; winners: string[]; my_pos: number | null } | null };
export type Grupos = { items: Grupo[]; goals: Record<Goal, { emoji: string; label: string; hint: string }> };
async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api/proxy${path}`, { method, headers: body ? { "Content-Type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined, credentials: "same-origin" });
  if (res.status === 401 && typeof window !== "undefined") window.location.href = "/entrar/vencido?motivo=sesion";
  const text = await res.text(); let json: unknown = {};
  try { json = text ? JSON.parse(text) : {}; } catch { throw new ApiFail(res.status, "error", "Algo falló. Inténtalo de nuevo."); }
  if (!res.ok) { const e = json as ApiError; throw new ApiFail(res.status, e?.error?.code ?? "error", e?.error?.message ?? "Algo falló. Inténtalo de nuevo."); }
  return json as T;
}
export const apiGrupos = {
  ver: (): Promise<Grupos> => (IS_DEMO ? Promise.resolve({ items: [], goals: { ahorro: { emoji: "💜", label: "Mejor tasa de ahorro", hint: "" }, verdes: { emoji: "🟢", label: "Más días en verde", hint: "" }, pl: { emoji: "🏆", label: "Más puntos LUCA", hint: "" } } }) : call("GET", "/api/grupos")),
  codigo: (c: string): Promise<{ name: string; code: string; members: number; already: boolean; goal_label: string }> => call("GET", `/api/grupos/codigo/${encodeURIComponent(c)}`),
  crear: (b: { name: string; goal: Goal; alias?: string }): Promise<Grupos & { id: string }> => call("POST", "/api/grupos", b),
  unirme: (b: { code: string; alias?: string }): Promise<Grupos & { id: string }> => call("POST", "/api/grupos/unirme", b),
  editar: (id: string, b: { name?: string; goal?: Goal; alias?: string }): Promise<Grupos> => call("PATCH", `/api/grupos/${id}`, b),
  salir: (id: string): Promise<Grupos> => call("POST", `/api/grupos/${id}/salir`),
  sacar: (id: string, uid: string): Promise<Grupos> => call("DELETE", `/api/grupos/${id}/miembros/${uid}`),
};
