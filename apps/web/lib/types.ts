// Tipos del contrato docs/API.md v0.1. Montos en centavos.

export type Color = "verde" | "amarillo" | "rojo";
export type TxType = "gasto" | "ingreso" | "transferencia";
export type TxStatus = "confirmada" | "por_confirmar" | "por_clasificar";
// Valores reales del API (packages/core): el origen del movimiento
export type TxSource = "whatsapp_texto" | "whatsapp_foto" | "whatsapp_audio" | "web" | "importado" | "correo";
export type Period = "hoy" | "7dias" | "mes" | "anio";

export type User = {
  id: string;
  name: string;
  phone: string;
  currency: "PEN" | "USD";
  timezone: string;
  income_variable: boolean;
  plan: "free" | "pro" | "ultra";
};

export type Status = { color: Color; title: string; detail: string };

export type Home = {
  user: User;
  greeting: { text: string; period: "manana" | "tarde" | "noche" };
  month: {
    label: string;
    day: number;
    days_in_month: number;
    days_left: number;
    libre_cents: number;
    libre_per_day_cents: number;
    libre_month_start_cents: number;
    libre_parts?: { disponible_cents: number; expected_income_cents: number; expected_income_day: number | null; expected_income_late: boolean; commitments_cents: number; goals_cents: number; card_commitments_cents: number };
    libre_used_pct: number;
    libre_used_color?: Color;         // semáforo del anillo según income_variable (lo calcula el API)
    income_total_cents?: number;      // todo lo que entró; income_cents es el ingreso real
    income_cents: number;
    expense_cents: number;
    saving_cents?: number;            // ahorro del mes, igual que en Flujo
    budget_total_cents: number;
    budget_used_cents: number;
    budget_pct: number;
    status: Status;
    curve: { day: number; libre_cents: number }[];
    curve_forecast: { day: number; libre_cents: number }[];
    red_days: number[];
  };
  today: {
    spent_cents: number;
    goal_cents: number;
    has_goal: boolean;
    pct: number;
    color: Color;
    left_cents: number;
    streak_days: number;
    week: { weekday: "L" | "M" | "X" | "J" | "V" | "S" | "D"; color: Color | null; is_today: boolean }[];
  };
  pending: {
    por_confirmar: number;
    por_clasificar: number;
    total: number;
    line_alerts?: { card: string; name: string; due_date: string; amount_cents: number; available_cents: number }[];
    card_payment?: { name: string; due_in_days: number; amount_cents: number };
  };
  money: { disponible_cents: number; ahorrado_cents: number; total_cents: number };
  commitments: Commitment[];
  commitments_total: number;
  next_taken?: { month: string; label: string; pay_date: string; total_cents: number; installments_cents: number; charges_cents: number; purchases_cents: number; income_pct: number | null } | null;
  card_charges?: { count: number; amount_cents: number };
  /** PEDIDO WEB (opcional): racha y nivel de gamificación para la franja del Home. */
  gamification?: { level_name: string; points: number; streak_days: number; record_days: number; level_pct: number };
};

export type Commitment = {
  id: string;
  name: string;
  emoji: string;
  amount_cents: number;
  due_date: string;
  paid: boolean;
  /** se cobra en una tarjeta: se paga con ella y no se resta otra vez del Libre */
  on_card?: boolean;
  /** pago de tarjeta: qué trae */
  includes?: { label: string; amount_cents: number }[];
  /** Solo en GET /api/commitments (CAMBIO del backend): la web lo arma desde `next_due`; cuenta y categoría del compromiso. */
  account?: { id: string; name: string; bank: string | null; type: string } | null;
  category?: CategoryRef | null;
};

/** Respuesta real de GET /api/commitments (CAMBIO del backend): una ocurrencia próxima por compromiso. */
export type CommitmentView = Omit<Commitment, "due_date"> & { next_due: string; due_date?: string | null };

export type AccountRef = { id: string; name: string; bank: string; type: string };
export type CategoryRef = { id: string; name: string; emoji: string; parent_name?: string };

export type Tx = {
  id: string;
  type: TxType;
  amount_cents: number;
  currency: string;
  amount_home_cents: number;
  account: AccountRef | null;
  to_account: AccountRef | null;
  /** plata de paso: entra (to_account) o sale (account); no es gasto ni ingreso */
  passthrough?: boolean;
  category: CategoryRef | null;
  /** qué compró; null si no lo dijo */
  merchant: string | null;
  /** a quién le pagó (tienda o persona) */
  payee?: string | null;
  payee_person?: boolean;
  operation?: string | null;
  note: string | null;
  occurred_at: string;
  status: TxStatus;
  source: TxSource;
  person_tag: string | null;
  installment?: { n: number; total: number };
};

export type TxList = { items: Tx[]; total_cents: number; count: number; next_cursor?: string };

export type TxQuery = {
  period?: Period | "custom";
  from?: string;
  to?: string;
  type?: "todo" | TxType;
  account?: string;
  status?: TxStatus;
  q?: string;
  limit?: number;
  cursor?: string;
  /** Interno de la web: desplazamiento del periodo (0 = actual, −1 = anterior). En modo real se traduce a custom&from&to. */
  offset?: number;
};

export type TxInput = {
  type: TxType;
  amount_cents: number;
  currency?: string;
  account_id?: string | null;
  to_account_id?: string | null;
  passthrough?: boolean;
  category_id?: string | null;
  merchant?: string | null;
  payee?: string | null;
  note?: string | null;
  occurred_at?: string;
  status?: TxStatus;
};

export type Account = {
  id: string;
  name: string;
  bank: string;
  type: "efectivo" | "billetera" | "debito" | "credito" | "ahorro" | "inversion";
  purpose: "gastar" | "guardar";
  emoji: string;
  balance_cents: number;
  currency: string;
  linked_to?: string | null; // módulo cuentas: cuenta madre (Yape → Débito BCP)
  last4?: string | null;
};

export type Category = {
  id: string;
  name: string;
  emoji: string;
  kind: "gasto" | "ingreso";
  is_fixed: boolean;
  parent_id: string | null;
  children?: Category[];
};

export type Goal = {
  id: string;
  name: string;
  emoji: string;
  target_cents: number;
  saved_cents: number;
  monthly_cents: number;
  next_date: string | null;
  priority: number;
};

export type Flow = {
  period: Period;
  label: string;
  prev_label: string;
  totals: { income_cents: number; expense_cents: number; expense_other_cents?: number; saving_cents: number; budget_cents: number };
  series: {
    label: string;
    income_cents: number;
    expense_cents: number;
    saving_cents: number;
    budget_cents: number;
    is_today?: boolean;
  }[];
  libre_curve?: { day: number; libre_cents: number; forecast: boolean }[];
  by_category: { category: CategoryRef; amount_cents: number; pct: number; budget_cents?: number }[];
  by_account: { account: { id: string; name: string; bank: string }; amount_cents: number; pct: number }[];
  rule_503020?: { necesidad_pct: number; gusto_pct: number; ahorro_pct: number };
  hormiga: { amount_cents: number; count: number };
  status: Status;
  /** PEDIDO WEB (opcional): ingresos por tipo y movimientos del día (para la pestaña Hoy). */
  income_by_type?: { name: string; emoji: string; amount_cents: number }[];
  day_timeline?: { time: string; label: string; emoji: string; amount_cents: number }[];
};

export type BudgetItem = {
  category: CategoryRef & { is_fixed?: boolean };
  limit_cents: number;
  used_cents: number;
  pct: number;
  color: Color;
  message: string;
};

export type Budgets = {
  month: string;
  total_cents: number;
  used_cents: number;
  pct: number;
  items: BudgetItem[];
};

export type ApiError = { error: { code: string; message: string } };
