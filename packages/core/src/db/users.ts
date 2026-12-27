import type { Db } from './pool.js';
import { one, many } from './pool.js';
import type { User, UserRow } from '../types.js';

const COLS = 'id, phone, wa_user_id, name, currency, timezone, monthly_income_cents, income_variable, plan, day_close_hour, email, email_verified_at::text as email_verified_at, pay_day, onboarded_at::text as onboarded_at, created_at';

export function toUser(r: UserRow): User {
  return { id: r.id, name: r.name, phone: r.phone, currency: 'PEN', timezone: r.timezone, income_variable: r.income_variable, plan: r.plan };
}

export async function findUserByPhone(db: Db, phone: string): Promise<UserRow | null> {
  return one<UserRow>(db, `select ${COLS} from users where phone = $1`, [phone]);
}

export async function findUserByWaUserId(db: Db, waUserId: string): Promise<UserRow | null> {
  return one<UserRow>(db, `select ${COLS} from users where wa_user_id = $1`, [waUserId]);
}

export async function findUserById(db: Db, id: string): Promise<UserRow | null> {
  return one<UserRow>(db, `select ${COLS} from users where id = $1`, [id]);
}

export async function listUsers(db: Db): Promise<UserRow[]> {
  return many<UserRow>(db, `select ${COLS} from users order by created_at`);
}

export interface NewUser {
  phone: string;
  name: string;
  timezone?: string;
  monthly_income_cents?: number | null;
  income_variable?: boolean;
  plan?: 'free' | 'pro' | 'ultra';
  wa_user_id?: string | null;
}

export async function createUser(db: Db, u: NewUser): Promise<UserRow> {
  const r = await one<UserRow>(
    db,
    `insert into users (phone, name, timezone, monthly_income_cents, income_variable, plan, wa_user_id)
     values ($1, $2, $3, $4, $5, $6, $7) returning ${COLS}`,
    [u.phone, u.name, u.timezone ?? 'America/Lima', u.monthly_income_cents ?? null, u.income_variable ?? false, u.plan ?? 'pro', u.wa_user_id ?? null]
  );
  return r!;
}

export async function deleteUserByPhone(db: Db, phone: string): Promise<void> {
  await db.query('delete from users where phone = $1', [phone]);
}

export async function updateUser(db: Db, id: string, p: { name?: string; income_variable?: boolean; monthly_income_cents?: number | null; timezone?: string; email?: string | null; pay_day?: number | null; onboarded_at?: string | null; wa_user_id?: string | null }): Promise<UserRow | null> {
  const fields: string[] = [];
  const vals: unknown[] = [];
  for (const k of ['name', 'income_variable', 'monthly_income_cents', 'timezone', 'email', 'pay_day', 'onboarded_at', 'wa_user_id'] as const) {
    if (p[k] !== undefined) { vals.push(p[k]); fields.push(`${k} = $${vals.length}`); }
  }
  if (!fields.length) return findUserById(db, id);
  vals.push(id);
  await db.query(`update users set ${fields.join(', ')} where id = $${vals.length}`, vals);
  return findUserById(db, id);
}
