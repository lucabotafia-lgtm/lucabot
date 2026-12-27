// Módulo cuentas: categorías propias (editar, ocultar, ordenar, borrar), reglas aprendidas y utilidades de cuentas ligadas.
import type { Db } from './pool.js';
import { many, one } from './pool.js';
import type { Category, Nature, Rule } from '../types.js';
import { findCategory } from './categories.js';

// ---------- categorías ----------
export interface CategoryPatch { name?: string; emoji?: string; nature?: Nature | null; is_fixed?: boolean; parent_id?: string | null }

/** Edita una categoría PROPIA del usuario (las globales no se editan: se ocultan o se crea una propia). */
export async function updateCategory(db: Db, userId: string, id: string, p: CategoryPatch): Promise<Category | null> {
  const fields: string[] = [];
  const vals: unknown[] = [];
  const keys: (keyof CategoryPatch)[] = ['name', 'emoji', 'nature', 'is_fixed', 'parent_id'];
  for (const k of keys) if (p[k] !== undefined) { vals.push(p[k]); fields.push(`${k} = $${vals.length}`); }
  if (!fields.length) return findCategory(db, userId, id);
  vals.push(userId, id);
  const r = await db.query(`update categories set ${fields.join(', ')} where user_id = $${vals.length - 1} and id = $${vals.length}`, vals);
  if (!r.rowCount) return null;
  return findCategory(db, userId, id);
}

/** Oculta o muestra una categoría (global o propia) para este usuario */
export async function setCategoryHidden(db: Db, userId: string, categoryId: string, hidden: boolean): Promise<void> {
  await db.query(
    `insert into category_prefs (user_id, category_id, hidden) values ($1, $2, $3)
     on conflict (user_id, category_id) do update set hidden = excluded.hidden, updated_at = now()`,
    [userId, categoryId, hidden]
  );
}

/** Guarda el orden propio: la posición en `ids` es el sort_order (1..n) */
export async function reorderCategories(db: Db, userId: string, ids: string[]): Promise<void> {
  for (let i = 0; i < ids.length; i++) {
    await db.query(
      `insert into category_prefs (user_id, category_id, sort_order) values ($1, $2, $3)
       on conflict (user_id, category_id) do update set sort_order = excluded.sort_order, updated_at = now()`,
      [userId, ids[i], i + 1]
    );
  }
}

/** Movimientos, presupuestos y compromisos que usan la categoría o sus hijas (para decidir si se borra o se oculta) */
export async function categoryUsage(db: Db, userId: string, categoryId: string): Promise<{ transactions: number; budgets: number; commitments: number }> {
  const r = await one<{ transactions: number; budgets: number; commitments: number }>(
    db,
    `with ids as (select id from categories where id = $2 union select id from categories where parent_id = $2)
     select (select count(*)::int from transactions where user_id = $1 and category_id in (select id from ids)) as transactions,
            (select count(*)::int from budgets where user_id = $1 and category_id in (select id from ids)) as budgets,
            (select count(*)::int from commitments where user_id = $1 and category_id in (select id from ids)) as commitments`,
    [userId, categoryId]
  );
  return r ?? { transactions: 0, budgets: 0, commitments: 0 };
}

/** Borra una categoría PROPIA (y sus hijas por cascada). Devuelve false si no es del usuario. */
export async function deleteOwnCategory(db: Db, userId: string, categoryId: string): Promise<boolean> {
  const r = await db.query('delete from categories where id = $1 and user_id = $2', [categoryId, userId]);
  return (r.rowCount ?? 0) > 0;
}

// ---------- reglas aprendidas ----------
export async function updateRuleCategory(db: Db, userId: string, ruleId: string, categoryId: string): Promise<Rule | null> {
  return one<Rule>(
    db,
    `update rules set category_id = $3 where id = $2 and user_id = $1 returning id, user_id, match_kind, match_value, category_id, times_applied`,
    [userId, ruleId, categoryId]
  );
}

export async function deleteRule(db: Db, userId: string, ruleId: string): Promise<boolean> {
  const r = await db.query('delete from rules where id = $1 and user_id = $2', [ruleId, userId]);
  return (r.rowCount ?? 0) > 0;
}

// ---------- cuentas ----------
/** Guarda el orden de las cuentas: la posición en `ids` es el sort_order (1..n) */
export async function reorderAccounts(db: Db, userId: string, ids: string[]): Promise<void> {
  for (let i = 0; i < ids.length; i++) await db.query('update accounts set sort_order = $3 where user_id = $1 and id = $2', [userId, ids[i], i + 1]);
}

/** Ids de las cuentas ligadas a una madre */
export async function linkedChildren(db: Db, userId: string, motherId: string): Promise<string[]> {
  return (await many<{ id: string }>(db, 'select id from accounts where user_id = $1 and linked_to = $2', [userId, motherId])).map((r) => r.id);
}
