// Cliente del módulo "cuentas": categorías propias, reglas aprendidas y cuentas (ligadas, varias del mismo banco).
// Rutas bajo /api/cuentas/... (apps/api/src/modules/cuentas.ts). Mismo proxy y manejo de errores que lib/api.ts.
import { ApiFail, IS_DEMO } from "./api";
import type { Account, ApiError } from "./types";
import * as demo from "./demo";

export type Nature = "necesidad" | "gusto" | "ahorro";
export type CategoriaFull = {
  id: string; user_id: string | null; parent_id: string | null; kind: "gasto" | "ingreso"; name: string; emoji: string;
  nature: Nature | null; is_fixed: boolean; sort_order: number; is_active: boolean; hidden: boolean; children?: CategoriaFull[];
};
export type Regla = { id: string; match_kind: "comercio" | "monto_menor" | "texto"; match_value: string; category_id: string; times_applied: number; label: string; emoji: string };
export type Cuenta = Account & {
  kind: "gastar" | "guardar"; is_active: boolean; sort_order: number; opening_balance_cents: number; linked_to: string | null; linked_name: string | null; linked_count: number;
  credit_cut_day: number | null; credit_pay_day: number | null; credit_limit_cents: number | null; last4: string | null; is_main: boolean; is_cts: boolean; pocket_of: string | null;
};
export type CatalogoItem = { key: string; name: string; bank: string; type: Account["type"]; kind: "gastar" | "guardar"; logo_url: string | null };
export type YapeAviso = { yape_id: string; bcp_id: string; bcp_name: string } | null;

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api/proxy${path}`, { method, headers: body ? { "Content-Type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined, credentials: "same-origin" });
  if (res.status === 401 && typeof window !== "undefined") window.location.href = "/entrar/vencido?motivo=sesion";
  const text = await res.text();
  const json = text ? (JSON.parse(text) as T | ApiError) : ({} as T);
  if (!res.ok) { const e = json as ApiError; throw new ApiFail(res.status, e?.error?.code ?? "error", e?.error?.message ?? "Algo falló. Inténtalo de nuevo."); }
  return json as T;
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const d = async <T,>(v: T, ms = 200): Promise<T> => { await wait(ms); return v; };

// ---- demo (NEXT_PUBLIC_DEMO=1): datos de ejemplo en memoria para navegar las pantallas sin API ----
const demoCats: CategoriaFull[] = demo.demoCategories.map((c, i) => ({ id: c.id, user_id: null, parent_id: c.parent_id, kind: c.kind, name: c.name, emoji: c.emoji, nature: c.is_fixed ? "necesidad" : "gusto", is_fixed: c.is_fixed, sort_order: i, is_active: true, hidden: false, children: (c.children ?? []).map((k, j) => ({ id: k.id, user_id: null, parent_id: c.id, kind: k.kind, name: k.name, emoji: k.emoji, nature: "gusto", is_fixed: false, sort_order: j, is_active: true, hidden: false })) }));
const demoReglas: Regla[] = [{ id: "r1", match_kind: "comercio", match_value: "Chisitos", category_id: "c_comida", times_applied: 3, label: "Comida › Antojos", emoji: "🍬" }, { id: "r2", match_kind: "comercio", match_value: "Rappi", category_id: "c_deliv", times_applied: 14, label: "Delivery", emoji: "📦" }];
const demoCuentas: Cuenta[] = demo.demoAccounts.map((a, i) => ({ ...a, kind: a.purpose, is_active: true, sort_order: i, opening_balance_cents: a.balance_cents, linked_to: null, linked_name: null, linked_count: 0, credit_cut_day: null, credit_pay_day: null, credit_limit_cents: null, last4: null, is_main: false, is_cts: false, pocket_of: null }));
const DEMO_CATALOGO: CatalogoItem[] = [
  { key: "yape", name: "Yape", bank: "BCP", type: "billetera", kind: "gastar", logo_url: null }, { key: "plin", name: "Plin", bank: "Plin", type: "billetera", kind: "gastar", logo_url: null },
  { key: "bcp", name: "Débito BCP", bank: "BCP", type: "debito", kind: "gastar", logo_url: null }, { key: "bbva", name: "Débito BBVA", bank: "BBVA", type: "debito", kind: "gastar", logo_url: null },
  { key: "interbank", name: "Débito Interbank", bank: "Interbank", type: "debito", kind: "gastar", logo_url: null }, { key: "scotiabank", name: "Débito Scotiabank", bank: "Scotiabank", type: "debito", kind: "gastar", logo_url: null },
  { key: "efectivo", name: "Efectivo", bank: "Efectivo", type: "efectivo", kind: "gastar", logo_url: null }, { key: "ahorro", name: "Ahorro", bank: "Otro", type: "ahorro", kind: "guardar", logo_url: null },
  { key: "tc_bcp", name: "Crédito BCP", bank: "BCP", type: "credito", kind: "gastar", logo_url: null }, { key: "tc_bbva", name: "Crédito BBVA", bank: "BBVA", type: "credito", kind: "gastar", logo_url: null },
];

export interface ModoCuentas { modo: "practico" | "detallado"; tarjetas: { id: string; label: string; account_id: string }[] }
let demoModo: ModoCuentas = { modo: "practico", tarjetas: [] };

export type Ajuste = { id: string; account_id: string; account_name: string; currency: string; is_credit: boolean; before_cents: number; after_cents: number; diff_cents: number; explained_cents: number; pending_cents: number; created_at: string; explained_at: string | null; removed_at: string | null };

export const apiCuentas = {
  // ---- ajustes de saldo ----
  ajustes(p: { account?: string; period?: string; from?: string; to?: string } = {}): Promise<{ items: Ajuste[] }> {
    if (IS_DEMO) return d({ items: [] });
    const q = new URLSearchParams(Object.entries(p).filter(([, v]) => v !== undefined && v !== "").map(([k, v]) => [k, String(v)]));
    return call("GET", `/api/ajustes?${q}`);
  },
  explicarAjuste(id: string, b: { amount_cents: number; merchant: string | null; category_id: string | null; occurred_at?: string }): Promise<{ tx_id: string; ajuste: Ajuste }> { return call("POST", `/api/ajustes/${id}/explicar`, b); },
  quitarAjuste(id: string): Promise<{ ok: boolean }> { return call("DELETE", `/api/ajustes/${id}`); },
  // ---- categorías ----
  categorias(kind?: "gasto" | "ingreso"): Promise<{ items: CategoriaFull[]; rules: Regla[] }> {
    if (IS_DEMO) return d({ items: demoCats.filter((c) => !kind || c.kind === kind), rules: demoReglas });
    return call("GET", `/api/cuentas/categorias${kind ? `?kind=${kind}` : ""}`);
  },
  crearCategoria(b: { kind: "gasto" | "ingreso"; name: string; emoji?: string; nature?: Nature | null; is_fixed?: boolean; parent_id?: string | null }): Promise<CategoriaFull> {
    if (IS_DEMO) { const c: CategoriaFull = { id: `demo-${Date.now()}`, user_id: "demo", parent_id: b.parent_id ?? null, kind: b.kind, name: b.name, emoji: b.emoji ?? "🏷️", nature: b.nature ?? null, is_fixed: b.is_fixed ?? false, sort_order: 99, is_active: true, hidden: false }; if (b.parent_id) demoCats.find((p) => p.id === b.parent_id)?.children?.push(c); else demoCats.push({ ...c, children: [] }); return d(c); }
    return call("POST", "/api/cuentas/categorias", b);
  },
  editarCategoria(id: string, b: { name?: string; emoji?: string; nature?: Nature | null; is_fixed?: boolean; parent_id?: string | null; hidden?: boolean }): Promise<CategoriaFull> {
    if (IS_DEMO) { const all = demoCats.flatMap((c) => [c, ...(c.children ?? [])]); const c = all.find((x) => x.id === id)!; Object.assign(c, b); return d(c); }
    return call("PATCH", `/api/cuentas/categorias/${id}`, b);
  },
  borrarCategoria(id: string): Promise<{ ok: boolean; action: "borrada" | "oculta" }> {
    if (IS_DEMO) return d({ ok: true, action: "oculta" });
    return call("DELETE", `/api/cuentas/categorias/${id}`);
  },
  reordenarCategorias(ids: string[]): Promise<{ ok: boolean }> {
    if (IS_DEMO) return d({ ok: true });
    return call("POST", "/api/cuentas/categorias/reordenar", { ids });
  },
  // ---- reglas aprendidas ----
  cambiarRegla(id: string, category_id: string): Promise<Regla> {
    if (IS_DEMO) { const r = demoReglas.find((x) => x.id === id)!; r.category_id = category_id; return d(r); }
    return call("PATCH", `/api/cuentas/reglas/${id}`, { category_id });
  },
  borrarRegla(id: string): Promise<{ ok: boolean }> {
    if (IS_DEMO) { const i = demoReglas.findIndex((x) => x.id === id); if (i >= 0) demoReglas.splice(i, 1); return d({ ok: true }); }
    return call("DELETE", `/api/cuentas/reglas/${id}`);
  },
  // ---- modo Práctico / Detallado ----
  modo(): Promise<ModoCuentas> { return IS_DEMO ? d(demoModo) : call("GET", "/api/cuentas/modo"); },
  setModo(modo: ModoCuentas["modo"]): Promise<ModoCuentas> { if (IS_DEMO) { demoModo = { ...demoModo, modo }; return d(demoModo); } return call("PUT", "/api/cuentas/modo", { modo }); },
  cambiarTarjeta(id: string, account_id: string): Promise<ModoCuentas> { return IS_DEMO ? d(demoModo) : call("PATCH", `/api/cuentas/tarjetas/${id}`, { account_id }); },
  olvidarTarjeta(id: string): Promise<ModoCuentas> { return IS_DEMO ? d(demoModo) : call("DELETE", `/api/cuentas/tarjetas/${id}`); },
  // ---- cuentas ----
  cuentas(): Promise<{ items: Cuenta[]; yape: YapeAviso }> {
    if (IS_DEMO) return d({ items: demoCuentas, yape: demoCuentas.some((a) => a.name === "Yape" && !a.linked_to) ? { yape_id: "a_yape", bcp_id: "a_bcp", bcp_name: "Débito BCP" } : null });
    return call("GET", "/api/cuentas");
  },
  catalogo(): Promise<{ items: CatalogoItem[] }> {
    if (IS_DEMO) return d({ items: DEMO_CATALOGO });
    return call("GET", "/api/cuentas/catalogo");
  },
  crearCuenta(b: { key?: string; name?: string; bank?: string | null; type?: Account["type"]; kind?: "gastar" | "guardar"; opening_balance_cents?: number; linked_to?: string | null; last4?: string | null; currency?: "PEN" | "USD"; is_main?: boolean; is_cts?: boolean; credit_limit_cents?: number | null; credit_cut_day?: number; credit_pay_day?: number }): Promise<Cuenta> {
    if (IS_DEMO) { const cat = DEMO_CATALOGO.find((c) => c.key === b.key); const a: Cuenta = { id: `demo-${Date.now()}`, name: b.name ?? cat?.name ?? "Cuenta", bank: b.bank ?? cat?.bank ?? "", type: b.type ?? cat?.type ?? "debito", purpose: b.kind ?? cat?.kind ?? "gastar", kind: b.kind ?? cat?.kind ?? "gastar", emoji: "💳", balance_cents: b.opening_balance_cents ?? 0, currency: "PEN", is_active: true, sort_order: demoCuentas.length, opening_balance_cents: b.opening_balance_cents ?? 0, linked_to: b.linked_to ?? null, linked_name: null, linked_count: 0, credit_cut_day: null, credit_pay_day: null, credit_limit_cents: null, last4: b.last4 ?? null, is_main: false, is_cts: b.is_cts ?? false, pocket_of: null }; demoCuentas.push(a); return d(a); }
    return call("POST", "/api/cuentas", b);
  },
  /** name, type, kind, is_active, linked_to (null = desligar) y balance_cents (= saldo de hoy; ajusta la apertura, de la madre si está ligada) */
  crearChanchito(id: string, b: { name: string; amount_cents: number }): Promise<Cuenta> { return call("POST", `/api/cuentas/${id}/chanchito`, b); },
  editarCuenta(id: string, b: { name?: string; bank?: string | null; type?: Account["type"]; kind?: "gastar" | "guardar"; is_active?: boolean; linked_to?: string | null; balance_cents?: number; last4?: string | null; is_main?: boolean; is_cts?: boolean; credit_limit_cents?: number | null; credit_cut_day?: number; credit_pay_day?: number }): Promise<Cuenta> {
    if (IS_DEMO) { const a = demoCuentas.find((x) => x.id === id)!; const { balance_cents, linked_to, ...rest } = b; Object.assign(a, rest); if (rest.kind) a.purpose = rest.kind; if (linked_to !== undefined) { const m = demoCuentas.find((x) => x.id === linked_to); a.linked_to = linked_to; a.linked_name = m?.name ?? null; if (m) { a.balance_cents = m.balance_cents; m.linked_count += 1; } } if (balance_cents !== undefined) a.balance_cents = balance_cents; return d(a); }
    return call("PATCH", `/api/cuentas/${id}`, b);
  },
  reordenarCuentas(ids: string[]): Promise<{ ok: boolean }> {
    if (IS_DEMO) return d({ ok: true });
    return call("POST", "/api/cuentas/reordenar", { ids });
  },
};
