// Módulo reportes · llamadas al API de Reportes, Patrimonio, Asesor IA y Diagnóstico (vía /api/proxy, igual que lib/api.ts).
import { ApiFail } from "./api";
import type { ApiError } from "./types";

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api/proxy${path}`, { method, headers: body ? { "Content-Type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined, credentials: "same-origin" });
  if (res.status === 401 && typeof window !== "undefined") window.location.href = "/entrar/vencido?motivo=sesion";
  const text = await res.text();
  const json = text ? (JSON.parse(text) as T | ApiError) : ({} as T);
  if (!res.ok) { const e = json as ApiError; throw new ApiFail(res.status, e?.error?.code ?? "error", e?.error?.message ?? "Algo falló. Inténtalo de nuevo."); }
  return json as T;
}
const qs = (o: Record<string, string | number | undefined | null>) => { const p = new URLSearchParams(); for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== null && v !== "") p.set(k, String(v)); const s = p.toString(); return s ? `?${s}` : ""; };

// ---------- tipos ----------
export type RepPeriod = "mes" | "anio";
export type RepLine = { id: string; name: string; emoji: string; by_month: number[]; total_cents: number; count: number; avg_cents: number; pct: number; children?: RepLine[]; kind?: string };
export type RepRange = { period: RepPeriod; months: string[]; label: string; ref: string };
export type Resumen = {
  gastos: { range: RepRange; total_cents: number; totals_by_month: number[]; lines: RepLine[]; top3: { name: string; emoji: string; total_cents: number; pct: number }[]; other_lines: RepLine[]; other_total_cents: number };
  ingresos: { range: RepRange; total_cents: number; totals_by_month: number[]; lines: RepLine[]; other_lines: RepLine[]; other_total_cents: number };
  transferencias: { range: RepRange; total_cents: number; totals_by_month: number[]; lines: RepLine[] };
  medios: { total_cents: number; credit_pct: number; tip: string; items: { account_id: string | null; name: string; type: string; amount_cents: number; count: number; pct: number }[] };
  regla: { income_cents: number; months: number; unclassified_cents: number; tip: string; parts: { key: "necesidad" | "gusto" | "ahorro"; name: string; goal_pct: number; real_pct: number; amount_cents: number; ok: boolean }[] };
  semana: { items: { dow: number; label: string; amount_cents: number; count: number; days: number; avg_cents: number }[]; max_dow: number | null; min_dow: number | null; tip: string };
  tipos: Tipos;
  donde_va: DondeVa;
  accounts: { id: string; name: string; type: string }[];
};
export type TipoLine = Omit<RepLine, "children"> & { key: "obligatorios" | "necesarios" | "membresias" | "discrecionales" | "ahorro"; color: string; pct_income: number; children?: TipoLine[] };
export type Tipos = {
  range: RepRange; groups: TipoLine[];
  expense_by_month: number[]; expense_total_cents: number; expense_pct_income: number;
  income_by_month: number[]; income_total_cents: number; income_avg_cents: number;
  saving_by_month: number[]; saving_total_cents: number; saving_rate_by_month: (number | null)[]; saving_rate_pct: number | null; sin_tipo_cents: number;
};
export type DondeVa = {
  label: string; total_cents: number;
  categories: { id: string; name: string; emoji: string; amount_cents: number; count: number; per_time_cents: number; pct: number }[];
  merchants: { name: string; amount_cents: number; count: number; per_time_cents: number; pct: number }[];
  insight: string;
};
export type Anual = {
  year: string; months_with_data: number; income_cents: number; expense_cents: number; saving_cents: number; saving_rate_pct: number | null;
  best_month: { month: string; label: string; rate_pct: number } | null; hormiga_cents: number; hormiga_count: number; streak_record: number;
  net_worth_delta_cents: number | null; debt_paid_cents: number; goals_total: number; goals_done: number; goals_on_track: number;
  kpis: { key: string; title: string; value: string; detail: string }[]; cards: { emoji: string; title: string; subtitle: string }[]; ready: boolean;
};
export type Reacomodo = { title: string; items: { emoji: string; text: string; href: string }[]; note: string };
export type HormigaPeriod = "hoy" | "7dias" | "mes" | "anio";
export type Hormiga = {
  period: HormigaPeriod; label: string; threshold_cents: number; total_cents: number; count: number; pct_of_expense: number; all_expense_cents: number;
  groups: { name: string; emoji: string; amount_cents: number; count: number; avg_cents: number; pct: number }[];
  by_merchant: { name: string; amount_cents: number; count: number }[];
  series: { label: string; amount_cents: number; count: number }[];
  monthly_estimate_cents: number; tip: string;
};
export type NetWorthLine = { key: string; name: string; emoji: string; amount_cents: number; kind: "cuenta" | "meta" | "manual" | "tarjeta" | "prestamo" | "cuotas" | "inversion"; editable: boolean; id?: string; type?: string; note?: string | null; href?: string; origin?: string };
export type Patrimonio = {
  month: string; month_label: string; assets_cents: number; liabilities_cents: number; net_cents: number; assets: NetWorthLine[]; liabilities: NetWorthLine[];
  series: { month: string; label: string; assets_cents: number; liabilities_cents: number; net_cents: number; forecast: boolean }[];
  delta_cents: number | null; monthly_trend_cents: number; tip: string;
};
export type NetWorthType = "inmueble" | "vehiculo" | "inversion" | "deposito" | "otro_activo" | "prestamo" | "deuda" | "otro_pasivo";
export type NetWorthInput = { side: "activo" | "pasivo"; type: NetWorthType; name: string; amount_cents: number; note?: string | null; emoji?: string };
export type SimPath = {
  key: "contado" | "cuotas" | "esperar"; title: string; label: "rojo" | "ajustado" | "ok" | "0 impacto"; recommended: boolean;
  libre_this_cents: number; libre_next_cents: number; fondo_meses_despues: number; forecast_close_cents: number;
  installment_cents?: number; installments?: number; interest_total_cents?: number; tea_pct?: number; wait_months?: number; ready_label?: string; savings_used_cents?: number; summary: string;
};
export type Simulation = {
  what: string; amount_cents: number; mode: "contado" | "cuotas"; installments: number | null; pct_of_income: number; cooling: boolean; cooling_hours: number; fondo_meses_antes: number;
  goal: { id: string; name: string; emoji: string; delay_months: number; monthly_cents: number; missing_cents: number } | null; paths: SimPath[]; recommended: SimPath["key"];
  context: { month_label: string; next_month_label: string; libre_cents: number; libre_next_cents: number; forecast_close_cents: number; ahorrado_cents: number; avg_monthly_expense_cents: number; income_monthly_cents: number };
};
export type AdvisorMessage = { id: number; role: "user" | "assistant"; content: string; meta: Record<string, unknown> | null; created_at: string };
export type Decision = { id: string; what: string; amount_cents: number; mode: "contado" | "cuotas"; installments: number | null; simulation: Simulation; status: "esperando" | "comprar" | "esperar_meta" | "descartada"; remind_at: string | null; decided_at: string | null; created_at: string };
export type Suggestion = { id: string; rule_key: string; period: string; title: string; body: string; how_calculated: string; status: "nueva" | "vista" | "aplicada" | "descartada"; data: Record<string, unknown>; created_at: string };
export type SimInput = { what: string; amount_cents: number; mode: "contado" | "cuotas"; installments?: number | null; tea_pct?: number | null };
export type DiagArea = "ingresos" | "gastos" | "ahorro" | "deudas" | "emergencia" | "metas" | "seguros" | "habitos";
export type DiagRow = { id: string; month: string; answers: Record<string, number>; scores: Record<DiagArea, number>; total: number; actions: { area: DiagArea; text: string }[]; created_at: string };
export type DiagView = { questions: { area: DiagArea; text: string; options: { text: string; score: number }[] }[]; areas: { key: DiagArea; name: string; emoji: string }[]; current: DiagRow | null; previous: DiagRow | null; history: { month: string; total: number }[]; can_repeat: boolean };

// ---------- llamadas ----------
export const apiReportes = {
  resumen: (period: RepPeriod, ref?: string, account?: string) => call<Resumen>("GET", `/api/reportes/resumen${qs({ period, ref, account })}`),
  hormiga: (period: HormigaPeriod, account?: string) => call<Hormiga>("GET", `/api/reportes/hormiga${qs({ period, account })}`),
  /** URL directa al CSV (misma sesión por cookie) */
  csvUrl: (period: RepPeriod, ref: string | undefined, type: "todo" | "gasto" | "ingreso" | "transferencia", account?: string) => `/api/proxy/api/reportes/export.csv${qs({ period, ref, type, account })}`,
  /** R7.10 · PDF del resumen mensual */
  pdfUrl: (mes: string, account?: string) => `/api/proxy/api/reportes/pdf${qs({ mes, account })}`,
  /** R7.10 · PDF del listado de Transacciones con los mismos filtros de la lista */
  pdfTransaccionesUrl: (q: { period?: string; from?: string; to?: string; type?: string; account?: string; q?: string; status?: string; category?: string }) => `/api/proxy/api/transacciones.pdf${qs(q)}`,
  anual: (year?: string) => call<Anual>("GET", `/api/reportes/anual${qs({ year })}`),

  patrimonio: () => call<Patrimonio>("GET", "/api/patrimonio"),
  crearItem: (b: NetWorthInput) => call<NetWorthLine>("POST", "/api/patrimonio/items", b),
  editarItem: (id: string, b: Partial<NetWorthInput>) => call<NetWorthLine>("PATCH", `/api/patrimonio/items/${id}`, b),
  borrarItem: (id: string) => call<{ ok: boolean }>("DELETE", `/api/patrimonio/items/${id}`),

  asesor: () => call<{ has_llm: boolean; messages: AdvisorMessage[]; decisions: Decision[]; suggestions_new: number; cooling_hours: number; retos_en_curso: { id: string; name: string; end_date: string; points: number }[]; quota: { used: number; limit: number | null; beta: boolean; plan: string } }>("GET", "/api/asesor"),
  reacomodar: (simulation: Simulation) => call<Reacomodo>("POST", "/api/asesor/reacomodar", { simulation }),
  preguntar: (text: string) => call<{ user: AdvisorMessage; assistant: AdvisorMessage; has_llm: boolean }>("POST", "/api/asesor/mensajes", { text }),
  simular: (b: SimInput) => call<{ simulation: Simulation; text: string; plain: string }>("POST", "/api/asesor/simular", b),
  decisiones: () => call<{ items: Decision[] }>("GET", "/api/asesor/decisiones"),
  esperar48: (b: SimInput & { simulation?: Simulation }) => call<Decision>("POST", "/api/asesor/decisiones", b),
  decidir: (id: string, status: Decision["status"]) => call<Decision>("PATCH", `/api/asesor/decisiones/${id}`, { status }),
  sugerencias: () => call<{ items: Suggestion[] }>("GET", "/api/asesor/sugerencias"),
  marcarSugerencia: (id: string, status: Suggestion["status"]) => call<Suggestion>("PATCH", `/api/asesor/sugerencias/${id}`, { status }),

  diagnostico: () => call<DiagView>("GET", "/api/diagnostico"),
  guardarDiagnostico: (answers: Record<string, number>) => call<DiagRow>("POST", "/api/diagnostico", { answers }),
};
