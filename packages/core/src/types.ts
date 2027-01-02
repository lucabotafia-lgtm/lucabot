// Tipos compartidos entre api y web (según docs/API.md)

export type Color = 'verde' | 'amarillo' | 'rojo';
export type TxType = 'gasto' | 'ingreso' | 'transferencia';
export type TxStatus = 'confirmada' | 'por_confirmar' | 'por_clasificar';
export type TxSource = 'whatsapp_texto' | 'whatsapp_foto' | 'whatsapp_audio' | 'web' | 'importado' | 'correo';
export type AccountKind = 'gastar' | 'guardar';
export type AccountType = 'efectivo' | 'billetera' | 'debito' | 'credito' | 'ahorro' | 'inversion';
export type CategoryKind = 'gasto' | 'ingreso';
export type Nature = 'necesidad' | 'gusto' | 'ahorro';
export type Plan = 'free' | 'pro' | 'ultra';

export interface User {
  id: string;
  name: string;
  phone: string;
  currency: string;               // moneda principal (ver moneda.ts)
  timezone: string;
  income_variable: boolean;
  plan: Plan;
}

export interface UserRow extends User {
  fx_usd: number | null;          // cuánto vale 1 dólar en su moneda; null = referencia
  monthly_income_cents: number | null;
  day_close_hour: number;
  email: string | null;
  email_verified_at: string | null;
  wa_user_id: string | null;
  pay_day: number | null;
  onboarded_at: string | null;
  created_at: string;
}

export interface Account {
  id: string;
  user_id: string;
  name: string;
  bank: string | null;
  kind: AccountKind;
  type: AccountType;
  currency: string;
  opening_balance_cents: number;
  credit_cut_day: number | null;
  credit_pay_day: number | null;
  credit_limit_cents: number | null;
  last4: string | null;
  is_active: boolean;
  sort_order: number;
  is_main: boolean;           // de aquí sale lo que se paga con la tarjeta de débito de este banco
  is_cts: boolean;            // CTS: se ve, pero no suma a Disponible ni a Ahorrado
  pocket_of: string | null;   // chanchito: plata apartada dentro de esa cuenta (con saldo propio, para guardar)
  linked_to: string | null;   // cuenta madre (Yape → Débito BCP): sin saldo propio, su saldo es el de la madre
  balance_cents: number;
}

export interface Category {
  id: string;
  user_id: string | null;
  parent_id: string | null;
  kind: CategoryKind;
  name: string;
  emoji: string;
  nature: Nature | null;
  is_fixed: boolean;
  sort_order: number;
  is_active: boolean;
  hidden?: boolean;           // oculta por el usuario (category_prefs); se conserva para etiquetar movimientos viejos
  children?: Category[];
}

export interface TxAccountRef { id: string; name: string; bank: string | null; type: AccountType }
export interface TxCategoryRef { id: string; name: string; emoji: string; parent_name?: string }

export interface Tx {
  id: string;
  type: TxType;
  amount_cents: number;
  currency: string;
  amount_home_cents: number;
  account: TxAccountRef | null;
  to_account: TxAccountRef | null;
  category: TxCategoryRef | null;
  merchant: string | null;            // descripción: qué compró (null si no lo dijo)
  payee?: string | null;              // pagado a: tienda o persona
  payee_person?: boolean;
  operation?: string | null;
  note: string | null;
  occurred_at: string;
  status: TxStatus;
  source: TxSource;
  person_tag: string | null;
  passthrough?: boolean;              // plata de paso
  installment?: { n: number; total: number };
}

export interface Budget {
  id: string;
  user_id: string;
  category_id: string;
  month: string; // YYYY-MM-DD, '1900-01-01' = base
  limit_cents: number;
}

export type Frequency = 'mensual' | 'semanal' | 'unico' | 'anual';

export interface Commitment {
  id: string;
  user_id: string;
  name: string;
  emoji: string;
  amount_cents: number;
  currency: string;
  category_id: string | null;
  account_id: string | null;
  frequency: Frequency;
  due_day: number | null;
  due_weekday: number | null;
  due_date: string | null;
  remaining: number | null;
  is_active: boolean;
  paused_at?: string | null;   // en pausa (frente calendario, R7.3): no genera ocurrencias hasta reanudarlo
  created_on?: string;         // día en que se creó (YYYY-MM-DD): los "atrasados" no miran meses anteriores a este
}

export interface CommitmentView extends Commitment {
  next_due: string; // YYYY-MM-DD
  paid: boolean;
  category: TxCategoryRef | null;
  account: TxAccountRef | null;
}

export interface Goal {
  id: string;
  user_id: string;
  name: string;
  emoji: string;
  target_cents: number;
  saved_cents: number;
  deadline: string | null;
  priority: number;
  monthly_cents: number;
  account_id: string | null;
  is_active: boolean;
}

export interface Rule {
  id: string;
  user_id: string;
  match_kind: 'comercio' | 'monto_menor' | 'texto';
  match_value: string;
  category_id: string;
  times_applied: number;
}

export interface PendingAction<T = unknown> {
  id: string;
  user_id: string;
  kind: string;
  payload: T;
  expires_at: string;
}

export interface WaMessage {
  id: number;
  user_id: string | null;
  phone: string;
  direction: 'in' | 'out';
  wa_id: string | null;
  kind: string;
  body: string | null;
  payload: unknown;
  created_at: string;
}

export interface MonthStatus { color: Color; title: string; detail: string }
