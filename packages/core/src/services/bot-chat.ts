// Frente bot (ronda de completitud): funciones de apoyo para las frases y comandos nuevos del chat.
// Solo cálculo y acceso mínimo a la BD; los textos viven en apps/api/src/bot.
import type { Db } from '../db/pool.js';
import { many, one } from '../db/pool.js';
import type { Account, Frequency } from '../types.js';
import type { MonthSummary } from './summary.js';
import { addDays, type Ymd } from '../dates.js';

// ---------- R7.6: corrección del último registro por chat ----------
export interface EditedFromWhatsapp { antes: Record<string, unknown>; despues: Record<string, unknown>; fecha: string }

/** Guarda en la transacción qué cambió por chat (antes/después/fecha ISO). Si ya había una edición, se conserva la primera "antes". */
export async function markEditedFromWhatsapp(db: Db, userId: string, txId: string, change: EditedFromWhatsapp): Promise<void> {
  await db.query(
    `update transactions set edited_from_whatsapp = case
       when edited_from_whatsapp is null then $3::jsonb
       else jsonb_build_object('antes', edited_from_whatsapp->'antes', 'despues', ($3::jsonb)->'despues', 'fecha', ($3::jsonb)->'fecha')
     end
     where user_id = $1 and id = $2`,
    [userId, txId, JSON.stringify(change)]
  );
}

// ---------- R7.1 lado chat: modo discreto ----------
export async function getDiscreet(db: Db, userId: string): Promise<boolean> {
  const r = await one<{ discreet: boolean }>(db, 'select coalesce(discreet, false) as discreet from users where id = $1', [userId]);
  return !!r?.discreet;
}

export async function setDiscreet(db: Db, userId: string, on: boolean): Promise<void> {
  await db.query('update users set discreet = $2 where id = $1', [userId, on]);
}

const MONEY_RE = /(S\/\.?|US\$|\$|€|₲|\bBs\b)\s?-?\d[\d.,]*/g; // todas las monedas principales

/** Oculta los montos de un texto: "S/. 1,400" → "S/. •••" (modo discreto) */
export function maskAmounts(text: string): string {
  return text.replace(MONEY_RE, '$1 •••');
}

/** Oculta cualquier número de un título corto de botón ("Sí, 1,400" → "Sí, •••") */
export function maskDigits(title: string): string {
  return title.replace(/\d[\d.,]*/g, '•••');
}

// ---------- consulta hormiga: "mis gastos menores a 5 soles" ----------
export interface SmallExpenseRow { id: string; merchant: string | null; cat_name: string | null; amount_home_cents: number; occurred_at: Date }

export async function smallExpenses(db: Db, userId: string, from: Date, to: Date, maxCents: number, limit = 30): Promise<{ rows: SmallExpenseRow[]; total_cents: number; count: number }> {
  const rows = await many<SmallExpenseRow>(
    db,
    `select t.id, coalesce(t.merchant, t.payee) as merchant, c.name as cat_name, t.amount_home_cents, t.occurred_at from transactions t left join categories c on c.id = t.category_id
     where t.user_id = $1 and t.type = 'gasto' and t.status in ('confirmada', 'por_clasificar') and t.occurred_at >= $2 and t.occurred_at < $3 and t.amount_home_cents > 0 and t.amount_home_cents <= $4
     order by t.occurred_at desc limit $5`,
    [userId, from, to, maxCents, limit]
  );
  const tot = await one<{ total_cents: string; count: string }>(
    db,
    `select coalesce(sum(amount_home_cents), 0)::text as total_cents, count(*)::text as count from transactions
     where user_id = $1 and type = 'gasto' and status in ('confirmada', 'por_clasificar') and occurred_at >= $2 and occurred_at < $3 and amount_home_cents > 0 and amount_home_cents <= $4`,
    [userId, from, to, maxCents]
  );
  return { rows, total_cents: Number(tot?.total_cents ?? 0), count: Number(tot?.count ?? 0) };
}

// ---------- R7.4 lado chat: suscripciones y recurrentes con estimado anual ----------
export interface SubscriptionIn { id: string; name: string; emoji: string; amount_cents: number; frequency: Frequency; category_id: string | null; due_day: number | null; is_active: boolean; paused_at?: string | null }
export interface SubscriptionItem { id: string; name: string; emoji: string; monthly_cents: number; annual_cents: number; due_day: number | null; frequency: Frequency }
export interface SubscriptionsView { items: SubscriptionItem[]; monthly_cents: number; annual_cents: number }

const SUBSCRIPTION_WORDS = /netflix|spotify|disney|hbo|max\b|prime|youtube|icloud|google one|apple|gym|smart ?fit|claro|movistar|entel|bitel|internet|cable|crunchyroll|paramount|star\+|deezer|chatgpt|claude|office|canva|dropbox|suscripci/i;

/** Compromisos que son suscripciones o recurrentes de servicio (por categoría o por nombre), con equivalente mensual y anual */
export function subscriptionsView(commitments: SubscriptionIn[], isSubscriptionCategory: (categoryId: string | null) => boolean): SubscriptionsView {
  const items: SubscriptionItem[] = [];
  for (const c of commitments) {
    if (!c.is_active || c.paused_at || c.frequency === 'unico' || c.amount_cents <= 0) continue;
    if (!(isSubscriptionCategory(c.category_id) || SUBSCRIPTION_WORDS.test(c.name))) continue;
    const monthly = c.frequency === 'semanal' ? Math.round((c.amount_cents * 52) / 12) : c.frequency === 'anual' ? Math.round(c.amount_cents / 12) : c.amount_cents;
    items.push({ id: c.id, name: c.name, emoji: c.emoji, monthly_cents: monthly, annual_cents: c.frequency === 'anual' ? c.amount_cents : monthly * 12, due_day: c.due_day, frequency: c.frequency });
  }
  items.sort((a, b) => b.monthly_cents - a.monthly_cents);
  const monthly_cents = items.reduce((s, i) => s + i.monthly_cents, 0);
  return { items, monthly_cents, annual_cents: monthly_cents * 12 };
}

// ---------- R7.5 lado chat: "qué pagos vienen" (próximos 30 días) ----------
export interface UpcomingIn { id: string; name: string; emoji: string; amount_cents: number; next_due: Ymd; paid: boolean }
export interface UpcomingChatView { items: UpcomingIn[]; total_cents: number; top3: UpcomingIn[]; until: Ymd; alcanza: boolean | null; income_cents: number }

/** Pagos pendientes entre hoy y hoy + days, los 3 más grandes y si el ingreso mensual los cubre */
export function upcomingPaymentsView(occ: UpcomingIn[], today: Ymd, days: number, incomeCents: number): UpcomingChatView {
  const until = addDays(today, days);
  const items = occ.filter((o) => !o.paid && o.next_due >= today && o.next_due <= until && o.amount_cents > 0).sort((a, b) => (a.next_due < b.next_due ? -1 : a.next_due > b.next_due ? 1 : 0));
  const total_cents = items.reduce((s, i) => s + i.amount_cents, 0);
  const top3 = [...items].sort((a, b) => b.amount_cents - a.amount_cents).slice(0, 3);
  return { items, total_cents, top3, until, alcanza: incomeCents > 0 ? incomeCents >= total_cents : null, income_cents: incomeCents };
}

// ---------- R7.2 lado chat: pago parcial de tarjeta ----------
export const TEA_TARJETA_REFERENCIA = 60; // % anual de referencia cuando la tarjeta no tiene TEA configurada

/** Interés estimado sobre un saldo en `days` días con una TEA en % (capitalización diaria sobre 360) */
export function cardInterestEstimate(balanceCents: number, teaPct: number, days: number): number {
  if (balanceCents <= 0 || teaPct <= 0 || days <= 0) return 0;
  return Math.round(balanceCents * (Math.pow(1 + teaPct / 100, days / 360) - 1));
}

/** TEA de la tarjeta si la cuenta ya la tiene (columna que agrega el frente calendario); si no, la de referencia */
export function cardTea(account: Account & { credit_tea_pct?: number | null; credit_tea?: number | null }): number {
  const v = account.credit_tea_pct ?? account.credit_tea ?? null;
  return typeof v === 'number' && v > 0 ? v : TEA_TARJETA_REFERENCIA;
}

// ---------- /forecast y /mes ----------
export interface ForecastView { libre_end_cents: number; expense_projected_cents: number; saving_projected_cents: number; ritmo_per_day_cents: number; days_left: number; variable_projected_cents: number; credit_pct: number }

/** Cierre estimado del mes al ritmo actual de gasto variable */
export function forecastView(s: MonthSummary): ForecastView {
  const day = Math.max(1, s.info.day);
  const ritmo = Math.round(s.variable_cents / day);
  const rest = Math.max(0, s.info.days_in_month - day);
  const variable_projected = s.variable_cents + ritmo * rest;
  const expense_projected = s.expense_cents + ritmo * rest;
  const libre_end = s.curve_forecast.length ? s.curve_forecast[s.curve_forecast.length - 1].libre_cents : s.libre_cents - ritmo * rest;
  return {
    libre_end_cents: libre_end, expense_projected_cents: expense_projected, saving_projected_cents: s.income_cents - expense_projected,
    ritmo_per_day_cents: ritmo, days_left: s.info.days_left, variable_projected_cents: variable_projected, credit_pct: creditSpentPct(s)
  };
}

/** % del gasto del mes pagado con tarjeta de crédito */
export function creditSpentPct(s: MonthSummary): number {
  if (s.expense_cents <= 0) return 0;
  let credit = 0;
  for (const a of s.accounts) if (a.type === 'credito') credit += s.spent_by_account.get(a.id) ?? 0;
  return Math.round((credit / s.expense_cents) * 100);
}

// ---------- clasificación en lote: "1 comida, 2 ropa, 3 transporte" ----------
/** Devuelve los pares (número, texto) si TODO el mensaje tiene esa forma; si no, null */
export function parseBatchClassify(text: string): { n: number; name: string }[] | null {
  const t = text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
  const parts = t.split(/\s*[,;]\s*|\s+y\s+/).map((p) => p.trim()).filter(Boolean);
  if (!parts.length) return null;
  const out: { n: number; name: string }[] = [];
  for (const p of parts) {
    const m = p.match(/^(\d{1,2})\s*[).:-]?\s+([a-z][a-z ]{1,30})$/);
    if (!m) return null;
    out.push({ n: Number(m[1]), name: m[2].trim() });
  }
  // un solo par "2 polos" se parece a cantidad × producto: solo vale en lote (2 o más) o con separador explícito
  if (out.length < 2) return null;
  return out;
}

// ---------- préstamos: "¿para cuándo?" ----------
export async function setLoanDueDate(db: Db, userId: string, loanId: string, due: Ymd | null): Promise<void> {
  await db.query('update loans set due_date = $3 where user_id = $1 and id = $2', [userId, loanId, due]);
}

// ---------- R7.3 lado chat: "netflix subió a 35" → Solo este mes ----------
/**
 * Guarda el monto de un solo periodo en commitment_overrides (tabla del frente calendario: commitment_id, period, amount_cents).
 * Devuelve false si la tabla aún no existe; el bot entonces usa su propia salida (propuesta del monto al pagar).
 */
export async function upsertCommitmentOverride(db: Db, commitmentId: string, period: Ymd, amountCents: number): Promise<boolean> {
  const t = await one<{ ok: string | null }>(db, `select to_regclass('public.commitment_overrides')::text as ok`);
  if (!t?.ok) return false;
  const cols = await many<{ column_name: string }>(db, `select column_name from information_schema.columns where table_name = 'commitment_overrides'`);
  const names = new Set(cols.map((c) => c.column_name));
  if (!names.has('commitment_id') || !names.has('period') || !names.has('amount_cents')) return false;
  await db.query(
    `insert into commitment_overrides (commitment_id, period, amount_cents) values ($1, $2::date, $3)
     on conflict (commitment_id, period) do update set amount_cents = excluded.amount_cents`,
    [commitmentId, period, amountCents]
  );
  return true;
}
