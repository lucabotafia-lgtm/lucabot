// goals, pending_actions, login_tokens, sessions, wa_messages, rules
import { createHash, randomBytes } from 'node:crypto';
import type { Db } from './pool.js';
import { many, one } from './pool.js';
import type { Goal, PendingAction, Rule, WaMessage } from '../types.js';

// ---------- goals ----------
const GOAL_COLS = 'id, user_id, name, emoji, target_cents, saved_cents, deadline::text as deadline, priority, monthly_cents, account_id, is_active';

export async function listGoals(db: Db, userId: string, includeInactive = false): Promise<Goal[]> {
  return many<Goal>(db, `select ${GOAL_COLS} from goals where user_id = $1 ${includeInactive ? '' : 'and is_active'} order by priority, created_at`, [userId]);
}

export async function findGoal(db: Db, userId: string, id: string): Promise<Goal | null> {
  return one<Goal>(db, `select ${GOAL_COLS} from goals where user_id = $1 and id = $2`, [userId, id]);
}

export interface NewGoal { name: string; emoji?: string; target_cents: number; saved_cents?: number; deadline?: string | null; priority?: number; monthly_cents?: number; account_id?: string | null }

export async function createGoal(db: Db, userId: string, g: NewGoal): Promise<Goal> {
  const r = await one<Goal>(
    db,
    `insert into goals (user_id, name, emoji, target_cents, saved_cents, deadline, priority, monthly_cents, account_id) values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning ${GOAL_COLS}`,
    [userId, g.name, g.emoji ?? '🎯', g.target_cents, g.saved_cents ?? 0, g.deadline ?? null, g.priority ?? 1, g.monthly_cents ?? 0, g.account_id ?? null]
  );
  return r!;
}

export type GoalPatch = Partial<NewGoal> & { is_active?: boolean };

export async function updateGoal(db: Db, userId: string, id: string, p: GoalPatch): Promise<Goal | null> {
  const fields: string[] = [];
  const vals: unknown[] = [];
  const keys: (keyof GoalPatch)[] = ['name', 'emoji', 'target_cents', 'saved_cents', 'deadline', 'priority', 'monthly_cents', 'account_id', 'is_active'];
  for (const k of keys) if (p[k] !== undefined) { vals.push(p[k]); fields.push(`${k} = $${vals.length}`); }
  if (!fields.length) return findGoal(db, userId, id);
  vals.push(userId, id);
  await db.query(`update goals set ${fields.join(', ')} where user_id = $${vals.length - 1} and id = $${vals.length}`, vals);
  return findGoal(db, userId, id);
}

/** Transferido a la cuenta de cada meta en el mes [from, to) (para el aporte pendiente) */
export async function goalContributions(db: Db, userId: string, from: Date, to: Date): Promise<Map<string, number>> {
  const rows = await many<{ account_id: string; amount: number }>(
    db,
    `select to_account_id as account_id, sum(amount_home_cents) as amount from transactions
     where user_id = $1 and type = 'transferencia' and not passthrough and status in ('confirmada', 'por_clasificar') and to_account_id is not null and occurred_at >= $2 and occurred_at < $3 group by 1`,
    [userId, from, to]
  );
  return new Map(rows.map((r) => [r.account_id, r.amount]));
}

// ---------- pending_actions ----------
export async function createPendingAction<T>(db: Db, userId: string, kind: string, payload: T, ttlMinutes = 120): Promise<PendingAction<T>> {
  const r = await one<PendingAction<T>>(
    db,
    `insert into pending_actions (user_id, kind, payload, expires_at) values ($1, $2, $3::jsonb, now() + ($4 || ' minutes')::interval) returning id, user_id, kind, payload, expires_at::text as expires_at`,
    [userId, kind, JSON.stringify(payload), String(ttlMinutes)]
  );
  return r!;
}

export async function getPendingAction<T = unknown>(db: Db, userId: string, id: string): Promise<PendingAction<T> | null> {
  return one<PendingAction<T>>(db, `select id, user_id, kind, payload, expires_at::text as expires_at from pending_actions where user_id = $1 and id = $2 and expires_at > now()`, [userId, id]);
}

/** La acción pendiente más reciente del usuario (para responder "sí" sin botón) */
export async function latestPendingAction<T = unknown>(db: Db, userId: string, kind?: string): Promise<PendingAction<T> | null> {
  return one<PendingAction<T>>(
    db,
    `select id, user_id, kind, payload, expires_at::text as expires_at from pending_actions where user_id = $1 and expires_at > now() ${kind ? 'and kind = $2' : ''} order by created_at desc limit 1`,
    kind ? [userId, kind] : [userId]
  );
}

export async function deletePendingAction(db: Db, userId: string, id: string): Promise<void> {
  await db.query('delete from pending_actions where user_id = $1 and id = $2', [userId, id]);
}

export async function clearPendingActions(db: Db, userId: string): Promise<void> {
  await db.query('delete from pending_actions where user_id = $1', [userId]);
}

// ---------- login_tokens / sessions ----------
/** Los tokens y sesiones se guardan como sha256; el valor en claro solo viaja al usuario */
export function hashSecret(raw: string): string {
  return createHash('sha256').update(raw).digest('hex');
}

export async function createLoginToken(db: Db, userId: string, ttlMinutes = 15): Promise<string> {
  const token = randomBytes(24).toString('base64url');
  await db.query(`insert into login_tokens (token, user_id, expires_at) values ($1, $2, now() + ($3 || ' minutes')::interval)`, [hashSecret(token), userId, String(ttlMinutes)]);
  return token;
}

/** Canjea el token (un solo uso). Devuelve user_id o null si no vale. */
export async function redeemLoginToken(db: Db, token: string): Promise<string | null> {
  const r = await one<{ user_id: string }>(
    db,
    `update login_tokens set used_at = now() where token = $1 and used_at is null and expires_at > now() returning user_id`,
    [hashSecret(token)]
  );
  return r?.user_id ?? null;
}

export async function createSession(db: Db, userId: string, days = 30): Promise<string> {
  const id = randomBytes(32).toString('base64url');
  await db.query(`insert into sessions (id, user_id, expires_at) values ($1, $2, now() + ($3 || ' days')::interval)`, [hashSecret(id), userId, String(days)]);
  return id;
}

export async function findSessionUser(db: Db, sessionId: string): Promise<string | null> {
  const r = await one<{ user_id: string }>(db, `select user_id from sessions where id = $1 and expires_at > now()`, [hashSecret(sessionId)]);
  return r?.user_id ?? null;
}

export async function deleteSession(db: Db, sessionId: string): Promise<void> {
  await db.query('delete from sessions where id = $1', [hashSecret(sessionId)]);
}

// ---------- wa_messages ----------
export interface NewWaMessage { user_id?: string | null; phone: string; direction: 'in' | 'out'; wa_id?: string | null; kind: string; body?: string | null; payload?: unknown }

/**
 * Guarda un mensaje en la bitácora. Para los entrantes el wa_id es único (índice parcial, migración 0032): si Meta entrega
 * el mismo mensaje dos veces a la vez, la segunda inserción no hace nada y devuelve null para que el bot lo ignore.
 */
export async function logWaMessage(db: Db, m: NewWaMessage): Promise<WaMessage | null> {
  const r = await one<WaMessage>(
    db,
    `insert into wa_messages (user_id, phone, direction, wa_id, kind, body, payload) values ($1,$2,$3,$4,$5,$6,$7::jsonb)
     on conflict (wa_id) where direction = 'in' and wa_id is not null do nothing
     returning id, user_id, phone, direction, wa_id, kind, body, payload, created_at::text as created_at`,
    [m.user_id ?? null, m.phone, m.direction, m.wa_id ?? null, m.kind, m.body ?? null, m.payload === undefined ? null : JSON.stringify(m.payload)]
  );
  return r;
}

export async function listWaMessages(db: Db, phone: string, limit = 50): Promise<WaMessage[]> {
  const rows = await many<WaMessage>(db, `select id, user_id, phone, direction, wa_id, kind, body, payload, created_at::text as created_at from wa_messages where phone = $1 order by id desc limit $2`, [phone, limit]);
  return rows.reverse();
}

export async function countWaOut(db: Db, phone: string): Promise<number> {
  const r = await one<{ n: number }>(db, `select count(*)::int as n from wa_messages where phone = $1 and direction = 'out'`, [phone]);
  return r?.n ?? 0;
}

// ---------- rules ----------
export async function listRules(db: Db, userId: string): Promise<Rule[]> {
  return many<Rule>(db, `select id, user_id, match_kind, match_value, category_id, times_applied from rules where user_id = $1 order by created_at`, [userId]);
}

export async function createRule(db: Db, userId: string, r: { match_kind: Rule['match_kind']; match_value: string; category_id: string }): Promise<Rule> {
  const row = await one<Rule>(
    db,
    `insert into rules (user_id, match_kind, match_value, category_id) values ($1,$2,$3,$4) returning id, user_id, match_kind, match_value, category_id, times_applied`,
    [userId, r.match_kind, r.match_value, r.category_id]
  );
  return row!;
}

export async function bumpRule(db: Db, id: string): Promise<void> {
  await db.query('update rules set times_applied = times_applied + 1 where id = $1', [id]);
}

// ---------- invites ----------
export interface Invite { code: string; created_by: string | null; max_uses: number; uses: number; expires_at: string | null }

export function normalizeInviteCode(raw: string): string {
  return raw.trim().toUpperCase().replace(/[\s-]+/g, '');
}

export async function createInvite(db: Db, code: string, opts: { created_by?: string | null; max_uses?: number; expires_at?: Date | null } = {}): Promise<Invite> {
  const r = await one<Invite>(
    db,
    `insert into invites (code, created_by, max_uses, expires_at) values ($1,$2,$3,$4)
     on conflict (code) do update set max_uses = excluded.max_uses, expires_at = excluded.expires_at
     returning code, created_by, max_uses, uses, expires_at::text as expires_at`,
    [normalizeInviteCode(code), opts.created_by ?? null, opts.max_uses ?? 1, opts.expires_at ?? null]
  );
  return r!;
}

/** Consume un uso del código si es válido (existe, no venció, le quedan usos). Devuelve true si se aceptó. */
export async function redeemInvite(db: Db, raw: string): Promise<boolean> {
  const code = normalizeInviteCode(raw);
  if (!code) return false;
  const r = await db.query(
    `update invites set uses = uses + 1 where code = $1 and uses < max_uses and (expires_at is null or expires_at > now())`,
    [code]
  );
  return (r.rowCount ?? 0) > 0;
}
