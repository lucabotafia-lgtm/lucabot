import type { Db } from './pool.js';
import { many, one } from './pool.js';
import type { Budget } from '../types.js';

export const BASE_MONTH = '1900-01-01';

export async function listBudgets(db: Db, userId: string): Promise<Budget[]> {
  return many<Budget>(db, `select id, user_id, category_id, month::text as month, limit_cents from budgets where user_id = $1 order by month`, [userId]);
}

/** Excepción estacional (frente home, F14): tope que se repite cada año en un mes dado. */
export interface BudgetMonthRule { id: string; user_id: string; category_id: string; month_of_year: number; limit_cents: number; note: string | null }

export async function listBudgetRules(db: Db, userId: string): Promise<BudgetMonthRule[]> {
  return many<BudgetMonthRule>(db, `select id, user_id, category_id, month_of_year, limit_cents, note from budget_month_rules where user_id = $1 order by category_id, month_of_year`, [userId]);
}

export async function upsertBudgetRule(db: Db, userId: string, categoryId: string, monthOfYear: number, limitCents: number, note: string | null = null): Promise<BudgetMonthRule> {
  const r = await one<BudgetMonthRule>(
    db,
    `insert into budget_month_rules (user_id, category_id, month_of_year, limit_cents, note) values ($1,$2,$3,$4,$5)
     on conflict (user_id, category_id, month_of_year) do update set limit_cents = excluded.limit_cents, note = coalesce(excluded.note, budget_month_rules.note)
     returning id, user_id, category_id, month_of_year, limit_cents, note`,
    [userId, categoryId, monthOfYear, limitCents, note]
  );
  return r!;
}

export async function deleteBudgetRule(db: Db, userId: string, id: string): Promise<boolean> {
  const r = await db.query(`delete from budget_month_rules where user_id = $1 and id = $2`, [userId, id]);
  return (r.rowCount ?? 0) > 0;
}

/** Tope efectivo por categoría para un mes: el del mes exacto > la excepción del mes del año > el base ('1900-01-01'). month = 'YYYY-MM' */
export async function effectiveBudgets(db: Db, userId: string, month: string): Promise<Map<string, number>> {
  const detail = await effectiveBudgetsDetail(db, userId, month);
  const out = new Map<string, number>();
  for (const [k, v] of detail) out.set(k, v.limit_cents);
  return out;
}

export type BudgetOrigin = 'mes' | 'regla' | 'base';
export interface EffectiveBudget { limit_cents: number; origin: BudgetOrigin; base_cents: number | null; rule_id: string | null }

/** Igual que effectiveBudgets, pero dice de dónde sale cada tope (para mostrar "base S/. 100 · dic 600" en Presupuestos). */
export async function effectiveBudgetsDetail(db: Db, userId: string, month: string): Promise<Map<string, EffectiveBudget>> {
  const m = month.slice(0, 7);
  const moy = Number(m.slice(5, 7));
  const [rows, rules] = await Promise.all([
    many<{ category_id: string; month: string; limit_cents: number }>(
      db,
      `select category_id, month::text as month, limit_cents from budgets where user_id = $1 and (month = $2::date or month = $3::date) order by month`,
      [userId, BASE_MONTH, `${m}-01`]
    ),
    many<{ id: string; category_id: string; limit_cents: number }>(db, `select id, category_id, limit_cents from budget_month_rules where user_id = $1 and month_of_year = $2`, [userId, moy])
  ]);
  const out = new Map<string, EffectiveBudget>();
  for (const r of rows) {
    if (r.month === BASE_MONTH) out.set(r.category_id, { limit_cents: r.limit_cents, origin: 'base', base_cents: r.limit_cents, rule_id: null });
  }
  for (const r of rules) {
    const prev = out.get(r.category_id);
    out.set(r.category_id, { limit_cents: r.limit_cents, origin: 'regla', base_cents: prev?.base_cents ?? null, rule_id: r.id });
  }
  for (const r of rows) {
    if (r.month === BASE_MONTH) continue; // el del mes exacto pisa a los dos anteriores
    const prev = out.get(r.category_id);
    out.set(r.category_id, { limit_cents: r.limit_cents, origin: 'mes', base_cents: prev?.base_cents ?? null, rule_id: prev?.rule_id ?? null });
  }
  return out;
}

/** month = 'YYYY-MM' o 'base' */
export async function upsertBudget(db: Db, userId: string, categoryId: string, month: string, limitCents: number): Promise<Budget> {
  const m = month === 'base' ? BASE_MONTH : `${month.slice(0, 7)}-01`;
  const r = await db.query<Budget>(
    `insert into budgets (user_id, category_id, month, limit_cents) values ($1,$2,$3::date,$4)
     on conflict (user_id, category_id, month) do update set limit_cents = excluded.limit_cents
     returning id, user_id, category_id, month::text as month, limit_cents`,
    [userId, categoryId, m, limitCents]
  );
  return r.rows[0];
}

/** Quita el tope de un mes exacto (vuelve a regir la regla o el base). */
export async function deleteMonthBudget(db: Db, userId: string, categoryId: string, month: string): Promise<boolean> {
  const r = await db.query(`delete from budgets where user_id = $1 and category_id = $2 and month = $3::date`, [userId, categoryId, `${month.slice(0, 7)}-01`]);
  return (r.rowCount ?? 0) > 0;
}

// ---------- marcas del Home (frente home): "ya vi el reporte de abril", "ya decidí el cierre de marzo" ----------
export async function markHome(db: Db, userId: string, key: string): Promise<void> {
  await db.query(`insert into home_marks (user_id, key) values ($1, $2) on conflict do nothing`, [userId, key]);
}
export async function hasHomeMark(db: Db, userId: string, key: string): Promise<boolean> {
  return !!(await one<{ k: string }>(db, `select key as k from home_marks where user_id = $1 and key = $2`, [userId, key]));
}
