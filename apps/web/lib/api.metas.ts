// Cliente del API del módulo metas (Metas · Calendario · Préstamos · Tarjetas). Rutas bajo /api/metas/... vía el proxy con sesión.
// Sin modo demo: en NEXT_PUBLIC_DEMO=1 estas pantallas muestran el error de carga (los datos de ejemplo viven en lib/demo.ts del núcleo).
import { ApiFail } from "./api";
import type { CategoryRef, Color, Tx } from "./types";

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api/proxy${path}`, {
    method,
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    credentials: "same-origin",
  });
  if (res.status === 401 && typeof window !== "undefined") window.location.href = "/entrar/vencido?motivo=sesion";
  const text = await res.text();
  const json = text ? JSON.parse(text) : {};
  if (!res.ok) throw new ApiFail(res.status, json?.error?.code ?? "error", json?.error?.message ?? "Algo falló. Inténtalo de nuevo.");
  return json as T;
}
const qs = (o: Record<string, string | number | undefined>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== "") p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : "";
};

// ---------- tipos ----------
export type Rhythm = "diario" | "semanal" | "mensual";
export type GoalStatus = "activa" | "pausada" | "completada";
export type Suggestion = { mensual: number; semanal: number; diario: number; periods: { mensual: number; semanal: number; diario: number }; plazos?: { months: number; deadline: string; mensual: number; semanal: number; diario: number }[]; llegada?: string | null };
export type GoalView = {
  id: string; name: string; emoji: string; target_cents: number; saved_cents: number; deadline: string | null; priority: number;
  monthly_cents: number; account_id: string | null; rhythm: Rhythm; period_cents: number; status: GoalStatus; completed_at: string | null; created_at?: string;
  pct: number; left_cents: number; days_left: number | null; next_due: string | null; pending_period_cents: number; suggestion: Suggestion; on_track: boolean | null; eta: string | null;
};
export type GoalContribution = { id: string; amount_cents: number; period: string; transaction_id: string | null; skipped: boolean; created_at: string };
export type GoalPoint = { date: string; cents: number };
export type GoalSeries = { start: string; end: string; real: GoalPoint[]; plan: GoalPoint[]; forecast: GoalPoint[]; eta: string | null; deadline: string | null; target_cents: number };
export type GoalRhythmView = { eta: string | null; days_vs_deadline: number | null; needed_cents: number | null; faster: { period_cents: number; eta: string | null }; slower: { period_cents: number; eta: string | null } };
export type GoalDetail = GoalView & { contributions: GoalContribution[]; series: GoalSeries; rhythm_view: GoalRhythmView };
export type GoalsResponse = { items: GoalView[]; month_pending_cents: number; upcoming: { goal_id: string; name: string; emoji: string; due: string; amount_cents: number }[] };
export type GoalInput = { name: string; emoji?: string; target_cents: number; saved_cents?: number; deadline?: string | null; priority?: number; rhythm?: Rhythm; period_cents?: number; account_id?: string | null };

export type CalPayment = { kind: "compromiso" | "meta" | "tarjeta"; id: string; name: string; emoji: string; amount_cents: number; due: string; original_due: string; period: string; paid: boolean; postponed: boolean; overdue: boolean; note?: string; account_id?: string | null; overridden?: boolean };
export type CalDay = { date: string; day: number; color: Color | null; spent_cents: number; variable_cents: number; payments: CalPayment[] };
export type Calendar = {
  month: string; today: string; days: CalDay[]; overdue: CalPayment[]; upcoming: CalPayment[];
  heat: { date: string; color: Color | null; registered: number }[]; heat_from: string; streak_days: number; record_days: number; green_days: number; tracked_days: number;
  year_green_days: number; year_tracked_days: number; record_registro_days: number; streak_registro_days: number; daily_goal_cents: number;
};
// ---- frente calendario: compromisos con alcance, recurrentes, próximos 30 días ----
export type Scope = "solo_este" | "siguientes" | "todos";
export type Frequency = "mensual" | "semanal" | "unico" | "anual";
export type Compromiso = {
  id: string; name: string; emoji: string; amount_cents: number; currency: string; category_id: string | null; account_id: string | null;
  frequency: Frequency; due_day: number | null; due_weekday: number | null; due_date: string | null; remaining: number | null; is_active: boolean; paused_at: string | null;
  paused: boolean; monthly_cents: number; yearly_cents: number; current_period: string;
};
export type Recurrente = Compromiso & { next_due: string | null; schedule: string; is_subscription: boolean; category: CategoryRef | null; account: { id: string; name: string; bank: string | null; type: string } | null };
export type RecurrentesResponse = { items: Recurrente[]; total_monthly_cents: number; total_yearly_cents: number; subscriptions_yearly_cents: number; paused_yearly_cents: number };
export type CompromisoInput = { name: string; emoji?: string; amount_cents: number; category_id?: string | null; account_id?: string | null; frequency: Frequency; due_day?: number | null; due_weekday?: number | null; due_date?: string | null; remaining?: number | null };
export type CompromisoChange = { scope: Scope; period?: string; until?: string | null; amount_cents?: number; name?: string; emoji?: string; category_id?: string | null; account_id?: string | null; due_day?: number | null; due_weekday?: number | null; due_date?: string | null };
export type Upcoming = {
  from: string; to: string; days: number; items: CalPayment[]; total_cents: number; top: CalPayment[];
  by_week: { from: string; to: string; total_cents: number; count: number }[];
  cash: { disponible_cents: number; income_cents: number; pay_day: number | null; pay_date: string | null; income_in_window: boolean; enough: boolean; gap_cents: number };
};

export type LoanView = {
  id: string; person: string; direction: "me_deben" | "debo"; amount_cents: number; paid_cents: number; loan_date: string; due_date: string | null; note: string | null;
  installments: number | null; status: "activo" | "saldado"; balance_cents: number; pct: number; days_to_due: number | null; overdue: boolean;
  installment_cents: number | null; paid_installments: number | null; next_installment_due: string | null; ends: string | null;
  space_loan_id?: string | null; space_name?: string | null; space_emoji?: string | null; // viene de una tarjeta adicional "me lo devuelve" (Compartidos)
};
export type LoanPayment = { id: string; amount_cents: number; paid_at: string; note: string | null };
export type LoansSummary = { me_deben_cents: number; debo_cents: number; people: { person: string; me_deben_cents: number; debo_cents: number; active: number }[] };
export type LoansReduction = { months: { month: string; label: string; debo_cents: number; me_deben_cents: number; by_person: Record<string, number>; forecast: boolean }[]; persons: string[]; free_date: string | null; free_year: string | null; monthly_reduction_cents: number };
export type LoanInput = { person: string; direction: "me_deben" | "debo"; amount_cents: number; loan_date?: string; due_date?: string | null; note?: string | null; installments?: number | null; account_id?: string | null };

export type CardStatement = { cut: string; month: string; pay_date: string; purchases_cents: number; installments_cents: number; payments_cents: number; carried_cents: number; interest_cents: number; total_cents: number; pending_cents: number; minimum_cents: number; closed: boolean; by_person: Record<string, number> };
export type CardRates = { tea_pct: number; min_pct: number; monthly_rate: number };
export type CardNextCycle = { carried_cents: number; interest_cents: number; total_cents: number; monthly_rate_pct: number; closes: string; pay_date: string; partial: boolean; overdue: boolean };
export type PayOption = { amount_cents: number; carried_cents: number; interest_cents: number; total_cents: number };
export type PayOptions = { pending_cents: number; pay_date: string | null; rates: CardRates; next_pay_date: string | null; total: PayOption; minimo: PayOption; otro: PayOption | null };
export type CardInstallment = { transaction_id: string; merchant: string; total_cents: number; installments: number; cuota_cents: number; paid_n: number; first_cut: string; last_cut: string; occurred_at: string };
export type CardCycleTx = { id: string; merchant: string; amount_cents: number; occurred_at: string; installments: number | null; person_tag: string | null; is_adjustment: boolean };
export type CardView = {
  account: { id: string; name: string; bank: string | null; last4: string | null; balance_cents: number; credit_limit_cents: number | null; credit_cut_day: number | null; credit_pay_day: number | null };
  cut_day: number | null; pay_day: number | null; limit_cents: number | null; debt_cents: number; available_cents: number | null;
  closed: CardStatement | null; current: CardStatement | null; statements: CardStatement[]; installments: CardInstallment[]; cycle_txs: CardCycleTx[]; pay_in_days: number | null; committed_monthly_cents: number;
  rates: CardRates; next_cycle: CardNextCycle | null; by_person: { person: string; amount_cents: number }[]; has_persons: boolean;
  charges?: { id: string; name: string; emoji: string; amount_cents: number; due_date: string; pay_date: string | null }[];
  line_alert?: { name: string; due_date: string; amount_cents: number; available_cents: number } | null;
  last_reconciliation?: { statement_cents: number; computed_cents: number; diff_cents: number; reason: string | null; created_at: string } | null;
};
export type CardsResponse = {
  items: CardView[]; pay_from: { id: string; name: string; bank: string | null; balance_cents: number }[]; total_por_pagar_cents: number; total_deuda_cents: number; cuotas_mensuales_cents: number; interes_estimado_cents: number;
  month: { month: string; expense_cents: number; credit_cents: number; cash_cents: number; credit_pct: number; by_card: Record<string, number> };
};
export type Resumen = { metas: { activas: number; label: string }; calendario: { atrasados: number; proximos: number; label: string }; prestamos: { me_deben_cents: number; debo_cents: number; label: string }; tarjetas: { count: number; por_pagar_cents: number; label: string }; month: string };

// ---------- cliente ----------
let resumenCache: { at: number; p: Promise<Resumen> } | null = null;

export const apiMetas = {
  /** Insignias del menú Más: una sola llamada compartida entre las cuatro entradas (caché de 30 s) */
  resumen(): Promise<Resumen> {
    if (resumenCache && Date.now() - resumenCache.at < 30_000) return resumenCache.p;
    const p = call<Resumen>("GET", "/api/metas/resumen");
    resumenCache = { at: Date.now(), p };
    p.catch(() => { resumenCache = null; });
    return p;
  },
  invalidate() { resumenCache = null; },

  goals: () => call<GoalsResponse>("GET", "/api/metas/metas"),
  goal: (id: string) => call<GoalDetail>("GET", `/api/metas/metas/${id}`),
  reorderGoals: (ids: string[]) => call<{ ok: boolean; items: GoalView[] }>("POST", "/api/metas/metas/reordenar", { ids }),
  suggest: (target_cents: number, saved_cents: number, deadline?: string, aporte_cents?: number, ritmo?: Rhythm) => call<Suggestion>("GET", `/api/metas/metas/sugerir${qs({ target_cents, saved_cents, deadline, aporte_cents, ritmo })}`),
  createGoal: (b: GoalInput) => call<GoalView>("POST", "/api/metas/metas", b),
  patchGoal: (id: string, b: Partial<GoalInput> & { status?: GoalStatus }) => call<GoalView>("PATCH", `/api/metas/metas/${id}`, b),
  contribute: (id: string, amount_cents: number, from_account_id?: string | null) => call<{ ok: boolean; goal: GoalView; transaction_id: string | null }>("POST", `/api/metas/metas/${id}/aportar`, { amount_cents, from_account_id }),
  skipGoal: (id: string) => call<{ ok: boolean }>("POST", `/api/metas/metas/${id}/saltar`),
  goalAction: (id: string, a: "pausar" | "reanudar" | "completar") => call<GoalView>("POST", `/api/metas/metas/${id}/${a}`),

  calendar: (mes: string) => call<Calendar>("GET", `/api/metas/calendario${qs({ mes })}`),
  day: (fecha: string) => call<{ date: string; items: Tx[]; total_cents: number }>("GET", `/api/metas/calendario/dia${qs({ fecha })}`),
  postpone: (commitment_id: string, period: string, hasta: string) => call<{ ok: boolean }>("POST", "/api/metas/calendario/posponer", { commitment_id, period, hasta }),
  // frente calendario (R7.3 · R7.4 · R7.5)
  recurrentes: () => call<RecurrentesResponse>("GET", "/api/calendario/recurrentes"),
  proximos: (dias = 30) => call<Upcoming>("GET", `/api/calendario/proximos${qs({ dias })}`),
  compromisos: () => call<{ items: Compromiso[] }>("GET", "/api/calendario/compromisos"),
  createCompromiso: (b: CompromisoInput) => call<Compromiso>("POST", "/api/calendario/compromisos", b),
  changeCompromiso: (id: string, b: CompromisoChange) => call<{ ok: boolean; commitment: Compromiso }>("PATCH", `/api/calendario/compromisos/${id}`, b),
  pauseCompromiso: (id: string, scope: "solo_este" | "desde_ahora", period?: string) => call<{ ok: boolean }>("POST", `/api/calendario/compromisos/${id}/pausar`, { scope, period }),
  resumeCompromiso: (id: string) => call<{ ok: boolean }>("POST", `/api/calendario/compromisos/${id}/reanudar`),
  endCompromiso: (id: string) => call<{ ok: boolean }>("DELETE", `/api/calendario/compromisos/${id}`),

  loans: (f: { direccion?: "me_deben" | "debo"; persona?: string; estado?: "activo" | "saldado" } = {}) => call<{ items: LoanView[]; summary: LoansSummary }>("GET", `/api/metas/prestamos${qs(f)}`),
  loan: (id: string) => call<LoanView & { payments: LoanPayment[] }>("GET", `/api/metas/prestamos/${id}`),
  createLoan: (b: LoanInput) => call<LoanView>("POST", "/api/metas/prestamos", b),
  payLoan: (id: string, amount_cents: number, note?: string) => call<{ ok: boolean; loan: LoanView }>("POST", `/api/metas/prestamos/${id}/pagar`, { amount_cents, note }),
  settleLoan: (id: string) => call<LoanView>("POST", `/api/metas/prestamos/${id}/saldar`),
  reminder: (id: string) => call<{ text: string }>("GET", `/api/metas/prestamos/${id}/recordatorio`),
  loansReduction: () => call<LoansReduction>("GET", "/api/metas/prestamos/reduccion"),

  cards: () => call<CardsResponse>("GET", "/api/metas/tarjetas"),
  createCard: (b: { name: string; bank?: string | null; credit_limit_cents?: number | null; credit_cut_day: number; credit_pay_day: number; last4?: string | null; opening_debt_cents?: number }) => call<CardView>("POST", "/api/metas/tarjetas", b),
  payCard: (id: string, amount_cents: number, from_account_id?: string) => call<{ ok: boolean; full: boolean; remaining_due_cents: number; card: CardView; from: { name: string }; rollover: PayOption | null; next_pay_date: string | null }>("POST", `/api/metas/tarjetas/${id}/pagar`, { amount_cents, from_account_id }),
  payOptions: (id: string, monto?: number) => call<PayOptions>("GET", `/api/metas/tarjetas/${id}/opciones-pago${qs({ monto })}`),
  cardSettings: (id: string, b: { tea_pct?: number; min_pct?: number }) => call<{ ok: boolean; card: CardView }>("PATCH", `/api/metas/tarjetas/${id}/ajustes`, b),
};

/** "1,234.50" → centavos (null si no es número) */
export function aCentavos(s: string): number | null {
  const n = parseFloat(s.replace(/,/g, "").replace(/[^\d.]/g, ""));
  return Number.isFinite(n) ? Math.round(n * 100) : null;
}
