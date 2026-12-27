// Módulo onboarding · acceso a BD: datos extra del usuario (perfil, categorías ocultas, celular de contacto) y upsert múltiple de presupuestos.
import type { Db } from './pool.js';
import { one } from './pool.js';
import { BASE_MONTH } from './budgets.js';

export interface OnboardingExtras { profile: string | null; hidden_category_ids: string[]; contact_phone: string | null }

export async function getOnboardingExtras(db: Db, userId: string): Promise<OnboardingExtras> {
  const r = await one<OnboardingExtras>(db, `select profile, coalesce(hidden_category_ids, '[]'::jsonb) as hidden_category_ids, contact_phone from users where id = $1`, [userId]);
  return r ?? { profile: null, hidden_category_ids: [], contact_phone: null };
}

export async function setOnboardingExtras(db: Db, userId: string, p: { profile?: string | null; hidden_category_ids?: string[]; contact_phone?: string | null }): Promise<void> {
  const fields: string[] = [];
  const vals: unknown[] = [];
  if (p.profile !== undefined) { vals.push(p.profile); fields.push(`profile = $${vals.length}`); }
  if (p.hidden_category_ids !== undefined) { vals.push(JSON.stringify(p.hidden_category_ids)); fields.push(`hidden_category_ids = $${vals.length}::jsonb`); }
  if (p.contact_phone !== undefined) { vals.push(p.contact_phone); fields.push(`contact_phone = $${vals.length}`); }
  if (!fields.length) return;
  vals.push(userId);
  await db.query(`update users set ${fields.join(', ')} where id = $${vals.length}`, vals);
  if (p.hidden_category_ids !== undefined) await syncHiddenPrefs(db, userId, p.hidden_category_ids);
}

/**
 * Las categorías ocultas por perfil viven, como todas, en category_prefs (módulo cuentas): una sola fuente para las listas,
 * el bot y la pantalla Categorías. Quita el "oculto por perfil" anterior y pone el nuevo; lo que el usuario ocultó a mano
 * en Categorías no se toca porque no estaba en la lista anterior.
 */
async function syncHiddenPrefs(db: Db, userId: string, ids: string[]): Promise<void> {
  await db.query(`update category_prefs set hidden = false, updated_at = now() where user_id = $1 and hidden and profile_hidden`, [userId]);
  await db.query(`update category_prefs set profile_hidden = false where user_id = $1`, [userId]);
  if (!ids.length) return;
  await db.query(
    `insert into category_prefs (user_id, category_id, hidden, profile_hidden)
     select $1, x::uuid, true, true from jsonb_array_elements_text($2::jsonb) as x
     on conflict (user_id, category_id) do update set hidden = true, profile_hidden = true, updated_at = now()`,
    [userId, JSON.stringify(ids)]
  );
}

/** Guarda varios topes de una vez para un mes ('YYYY-MM' o 'base'). Devuelve cuántos quedaron. */
export async function upsertBudgets(db: Db, userId: string, month: string, items: { category_id: string; limit_cents: number }[]): Promise<number> {
  const m = month === 'base' ? BASE_MONTH : `${month.slice(0, 7)}-01`;
  const rows = items.filter((i) => i.limit_cents > 0);
  if (!rows.length) return 0;
  await db.query(
    `insert into budgets (user_id, category_id, month, limit_cents)
     select $1, x.category_id::uuid, $2::date, x.limit_cents from jsonb_to_recordset($3::jsonb) as x(category_id text, limit_cents bigint)
     on conflict (user_id, category_id, month) do update set limit_cents = excluded.limit_cents`,
    [userId, m, JSON.stringify(rows.map((r) => ({ category_id: r.category_id, limit_cents: Math.round(r.limit_cents) })))]
  );
  return rows.length;
}

/** Total de topes del mes (mes + base). 0 = no tiene presupuesto. */
export async function budgetTotalForMonth(db: Db, userId: string, month: string): Promise<number> {
  const r = await one<{ total: string }>(db, `select coalesce(sum(limit_cents), 0)::text as total from budgets where user_id = $1 and (month = $2::date or month = $3::date)`, [userId, BASE_MONTH, `${month.slice(0, 7)}-01`]);
  return Number(r?.total ?? 0);
}
