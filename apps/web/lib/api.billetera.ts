// Cliente de Mi billetera (apps/api/src/modules/billetera.ts). Editar o crear una cuenta va por api.cuentas.
import { ApiFail, IS_DEMO } from "./api";
import { apiCuentas, type Cuenta } from "./api.cuentas";
import type { ApiError } from "./types";

export type Leida = { name: string; last4: string | null; currency: "PEN" | "USD"; balance_cents: number; type: "debito" | "cts" | "credito" | "ahorro"; account_id: string | null };
export type Tarjeta = {
  key: string; kind: "debito" | "credito" | "billetera" | "ahorro" | "efectivo"; title: string; bank: string | null; last4: string | null; subtitle: string;
  balance_cents: number; usd_cents: number; cts_cents: number; savings_cents: number; accounts: Cuenta[]; needs_main: boolean;
  credit: null | { account_id: string; debt_cents: number; limit_cents: number | null; available_cents: number | null; cut_day: number | null; pay_day: number | null; due_cents: number; pay_date: string | null; pay_in_days: number | null; people: { name: string; amount_cents: number; me: boolean }[] };
};
export type Billetera = { credit_available_cents: number | null; credit_without_limit: number; disponible_cents: number; ahorrado_cents: number; usd_cents: number; cts_cents: number; cards: Tarjeta[]; hidden: Cuenta[] };

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api/proxy${path}`, { method, headers: body ? { "Content-Type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined, credentials: "same-origin" });
  if (res.status === 401 && typeof window !== "undefined") window.location.href = "/entrar/vencido?motivo=sesion";
  const text = await res.text();
  let json: unknown = {};
  try { json = text ? JSON.parse(text) : {}; } catch { throw new ApiFail(res.status, "error", "Algo falló. Inténtalo de nuevo."); }
  if (!res.ok) { const e = json as ApiError; throw new ApiFail(res.status, e?.error?.code ?? "error", e?.error?.message ?? "Algo falló. Inténtalo de nuevo."); }
  return json as T;
}

async function demo(): Promise<Billetera> {
  const { items } = await apiCuentas.cuentas();
  const act = items.filter((a) => a.is_active);
  return {
    credit_available_cents: null, credit_without_limit: act.filter((a) => a.type === "credito").length,
    disponible_cents: act.filter((a) => a.kind === "gastar" && a.type !== "credito").reduce((s, a) => s + a.balance_cents, 0), ahorrado_cents: act.filter((a) => a.kind === "guardar").reduce((s, a) => s + a.balance_cents, 0), usd_cents: 0, cts_cents: 0,
    cards: act.map((a) => ({ key: a.id, kind: a.type === "credito" || a.type === "billetera" || a.type === "efectivo" ? a.type : a.kind === "guardar" ? "ahorro" : "debito", title: a.name, bank: a.bank, last4: a.last4, subtitle: a.type === "credito" ? "crédito" : "1 cuenta", balance_cents: a.balance_cents, usd_cents: 0, cts_cents: 0, savings_cents: 0, accounts: [a], needs_main: false,
      credit: a.type === "credito" ? { account_id: a.id, debt_cents: Math.max(0, -a.balance_cents), limit_cents: null, available_cents: null, cut_day: null, pay_day: null, due_cents: 0, pay_date: null, pay_in_days: null, people: [] } : null })),
    hidden: items.filter((a) => !a.is_active),
  };
}

export const apiBilletera = {
  ver: (): Promise<Billetera> => (IS_DEMO ? demo() : call("GET", "/api/billetera")),
  leer: (b: { data: string; mime: string }): Promise<{ bank: string | null; items: Leida[] }> => call("POST", "/api/billetera/leer", b),
  guardar: (b: { bank: string | null; items: Leida[] }): Promise<{ ok: boolean; created: number; updated: number }> => call("POST", "/api/billetera/guardar", b),
};
