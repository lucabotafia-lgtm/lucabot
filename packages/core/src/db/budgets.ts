import type { Db } from './pool.js';
import { many } from './pool.js';
import type { Budget } from '../types.js';

export const BASE_MONTH = '1900-01-01';

export async function listBudgets(db: Db, userId: string): Promise<Budget[]> {
  return many<Budget>(db, `select id, user_id, category_id, month::text as month, limit_cents from budgets where user_id = $1 order by month`, [userId]);
}

/** Tope efectivo por categoría para un mes: el del mes si existe, si no el base ('1900-01-01'). month = 'YYYY-MM' */
export async function effectiveBudgets(db: Db, userId: string, month: string): Promise<Map<string, number>> {
  const rows = await many<{ category_id: string; month: string; limit_cents: number }>(
    db,
    `select category_id, month::text as month, limit_cents from budgets where user_id = $1 and (month = $2::date or month = $3::date) order by month`,
    [userId, BASE_MONTH, `${month.slice(0, 7)}-01`]
  );
  const out = new Map<string, number>();
  for (const r of rows) out.set(r.category_id, r.limit_cents); // el del mes viene después y pisa al base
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
