// Módulo onboarding · llamadas al API de la bienvenida (Ronda final): estado ampliado, propuesta 50/30/20, presupuesto, meta y cierre.
// No toca lib/api.ts: tiene su propio `call` al proxy. En modo demo responde datos fijos.
import { IS_DEMO, ApiFail, type OnboardingSummary as SummaryBase } from "./api";
import type { Account } from "./types";

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api/proxy${path}`, { method, headers: body ? { "Content-Type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined, credentials: "same-origin" });
  if (res.status === 401 && typeof window !== "undefined") window.location.href = "/entrar/vencido?motivo=sesion";
  const text = await res.text();
  const json = text ? JSON.parse(text) : {};
  if (!res.ok) throw new ApiFail(res.status, json?.error?.code ?? "error", json?.error?.message ?? "Algo falló. Inténtalo de nuevo.");
  return json as T;
}
const d = async <T,>(v: T, ms = 220): Promise<T> => { await new Promise((r) => setTimeout(r, ms)); return v; };

export type Perfil = "estudiante" | "familia" | "profesional" | "cero";
export type PerfilDef = { key: Perfil; emoji: string; label: string; hint: string; cuentas: string[]; oculta: string[] };
export type MetaTipo = "viaje" | "casa" | "estudios" | "boda" | "emergencia" | "otra";
export type MetaDef = { key: MetaTipo; emoji: string; label: string };
export type CatalogItem = { key: string; name: string; bank: string; type: Account["type"]; kind: "gastar" | "guardar" };
export type CatVisible = { id: string; name: string; emoji: string; nature: "necesidad" | "gusto" | "ahorro" | null; is_fixed: boolean; user_id: string | null; parent_id: string | null };

export type OnboardingState = {
  user: { id: string; name: string; phone: string; income_variable: boolean; monthly_income_cents: number | null; pay_day: number | null; email: string | null; onboarded_at: string | null; profile: Perfil | null; contact_phone: string | null };
  pending: boolean;
  accounts: { id: string; name: string; type: Account["type"]; kind: "gastar" | "guardar"; balance_cents: number }[];
  catalog: CatalogItem[];
  perfiles: PerfilDef[];
  metas: MetaDef[];
  categories: CatVisible[];
  ask_phone: boolean;
  month: string;
  has_budget: boolean;
  has_goal: boolean;
};

export type PropuestaItem = { category_id: string; name: string; emoji: string; nature: "necesidad" | "gusto"; limit_cents: number };
export type Propuesta = { income_cents: number; fixed_cents: number; necesidades_objetivo_cents: number; necesidades_cents: number; gustos_cents: number; ahorro_cents: number; items: PropuestaItem[]; total_cents: number };
export type GastoItem = PropuestaItem & { typical_cents: number; fitted_cents: number; current_cents: number | null };
/** Topes según lo que gasta de verdad (últimos 6 meses, 10 % menos); null si aún no tiene historial */
export type PropuestaGasto = { months: number; income_cents: number; fixed_cents: number; installments_cents: number; available_cents: number; items: GastoItem[]; total_cents: number; over_cents: number; fitted_total_cents: number; fitted_ok: boolean; cut_needs: boolean };
export type MetaInput = { kind: MetaTipo; name?: string; target_cents: number; target_month: string };
export type GoalOut = { id: string; name: string; emoji: string; target_cents: number; monthly_cents: number; deadline: string | null };

export type OnboardingInput = {
  name: string; income_variable: boolean; monthly_income_cents?: number | null; pay_day?: number | null;
  accounts: { key?: string; name?: string; type?: Account["type"]; balance_cents: number }[];
  cuentas_modo?: "practico" | "detallado";
  commitments: { name: string; amount_cents: number; due_day: number }[];
  email?: string | null;
  profile?: Perfil | null;
  contact_phone?: string | null;
  budget?: { items: { category_id: string; limit_cents: number }[] } | null;
  goal?: MetaInput | null;
};
export type OnboardingSummary = SummaryBase & { budget_total_cents: number; goal: GoalOut | null };

const DEMO_PERFILES: PerfilDef[] = [
  { key: "estudiante", emoji: "🎓", label: "Estudiante", hint: "Yape y efectivo; sin vivienda ni cuotas", cuentas: ["yape", "efectivo"], oculta: ["Vivienda", "Mascotas", "Cuotas y deudas"] },
  { key: "familia", emoji: "👨‍👩‍👧", label: "Familia", hint: "BCP, Yape y efectivo; todas las categorías", cuentas: ["bcp", "yape", "efectivo"], oculta: [] },
  { key: "profesional", emoji: "💼", label: "Profesional", hint: "BCP, Yape y BBVA; sin educación", cuentas: ["bcp", "yape", "bbva"], oculta: ["Educación"] },
  { key: "cero", emoji: "⏭️", label: "Empezar desde cero", hint: "Sin preselección, tú eliges todo", cuentas: [], oculta: [] },
];
const DEMO_METAS: MetaDef[] = [{ key: "viaje", emoji: "✈️", label: "Viaje" }, { key: "casa", emoji: "🏠", label: "Casa" }, { key: "estudios", emoji: "📚", label: "Estudios" }, { key: "boda", emoji: "💍", label: "Boda" }, { key: "emergencia", emoji: "💎", label: "Emergencia" }, { key: "otra", emoji: "➕", label: "Otra" }];
const DEMO_CATALOG: CatalogItem[] = [
  { key: "yape", name: "Yape", bank: "BCP", type: "billetera", kind: "gastar" }, { key: "plin", name: "Plin", bank: "Plin", type: "billetera", kind: "gastar" },
  { key: "bcp", name: "Débito BCP", bank: "BCP", type: "debito", kind: "gastar" }, { key: "bbva", name: "Débito BBVA", bank: "BBVA", type: "debito", kind: "gastar" },
  { key: "efectivo", name: "Efectivo", bank: "Efectivo", type: "efectivo", kind: "gastar" }, { key: "ahorro", name: "Ahorro", bank: "Otro", type: "ahorro", kind: "guardar" },
];
const DEMO_CATS: CatVisible[] = ([["Comida", "🍔", "necesidad"], ["Transporte", "🚗", "necesidad"], ["Salud", "💊", "necesidad"], ["Salidas", "🍻", "gusto"], ["Delivery", "🛵", "gusto"], ["Entretenimiento", "🎬", "gusto"], ["Ropa", "👕", "gusto"]] as [string, string, CatVisible["nature"]][])
  .map(([name, emoji, nature], i) => ({ id: `demo-${i}`, name, emoji, nature, is_fixed: false, user_id: null, parent_id: null }));

function demoPropuesta(income: number): Propuesta {
  const nec = Math.ceil(income * 0.5 / 100) * 100, gus = Math.ceil(income * 0.3 / 100) * 100;
  const items: PropuestaItem[] = [
    { category_id: "demo-0", name: "Comida", emoji: "🍔", nature: "necesidad", limit_cents: Math.round(nec * 0.6 / 100) * 100 },
    { category_id: "demo-1", name: "Transporte", emoji: "🚗", nature: "necesidad", limit_cents: Math.round(nec * 0.4 / 100) * 100 },
    { category_id: "demo-3", name: "Salidas", emoji: "🍻", nature: "gusto", limit_cents: Math.round(gus * 0.5 / 100) * 100 },
    { category_id: "demo-4", name: "Delivery", emoji: "🛵", nature: "gusto", limit_cents: Math.round(gus * 0.5 / 100) * 100 },
  ];
  return { income_cents: income, fixed_cents: 0, necesidades_objetivo_cents: nec, necesidades_cents: nec, gustos_cents: gus, ahorro_cents: income - nec - gus, items, total_cents: items.reduce((t, i) => t + i.limit_cents, 0) };
}

export const apiOnboarding = {
  state(): Promise<OnboardingState> {
    if (IS_DEMO) return d({
      user: { id: "demo", name: "Brandon", phone: "51999000001", income_variable: false, monthly_income_cents: 350000, pay_day: 30, email: null, onboarded_at: null, profile: null, contact_phone: null },
      pending: true, accounts: [], catalog: DEMO_CATALOG, perfiles: DEMO_PERFILES, metas: DEMO_METAS, categories: DEMO_CATS, ask_phone: false, month: "2026-04", has_budget: false, has_goal: false,
    });
    return call("GET", "/api/onboarding");
  },
  /** Propuesta 50/30/20 sin guardar. Con datos de la pantalla (perfil, ingreso, pagos fijos) o, si se omiten, con lo guardado. */
  propuesta(b: { profile?: Perfil | null; income_cents?: number | null; fixed_cents?: number | null } = {}): Promise<{ month: string; has_budget: boolean; propuesta: Propuesta; segun_gasto?: PropuestaGasto | null }> {
    if (IS_DEMO) return d({ month: "2026-04", has_budget: false, propuesta: demoPropuesta(b.income_cents ?? 350000) });
    return call("POST", "/api/onboarding/propuesta", b);
  },
  finish(b: OnboardingInput): Promise<{ ok: boolean; summary: OnboardingSummary }> {
    if (IS_DEMO) return d({ ok: true, summary: { disponible_cents: 220000, ahorrado_cents: 300000, commitments_pending_cents: 199300, libre_cents: 20700, libre_per_day_cents: 1400, days_left: 15, budget_total_cents: b.budget ? b.budget.items.reduce((t, i) => t + i.limit_cents, 0) : 0, goal: b.goal ? { id: "g", name: b.goal.name ?? "Meta", emoji: "🎯", target_cents: b.goal.target_cents, monthly_cents: 0, deadline: null } : null } });
    return call("POST", "/api/onboarding", b);
  },
  /** Usuario ya registrado: guarda los topes del mes actual */
  guardarPresupuesto(items: { category_id: string; limit_cents: number }[]): Promise<{ ok: boolean; month: string; total_cents: number; count: number }> {
    if (IS_DEMO) return d({ ok: true, month: "2026-04", total_cents: items.reduce((t, i) => t + i.limit_cents, 0), count: items.length });
    return call("POST", "/api/onboarding/presupuesto", { items });
  },
  /** Usuario ya registrado: crea la meta principal */
  guardarMeta(m: MetaInput): Promise<{ ok: boolean; goal: GoalOut }> {
    if (IS_DEMO) return d({ ok: true, goal: { id: "g", name: m.name ?? "Meta", emoji: "🎯", target_cents: m.target_cents, monthly_cents: 0, deadline: null } });
    return call("POST", "/api/onboarding/meta", m);
  },
};
