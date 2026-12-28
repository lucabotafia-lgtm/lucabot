// Grupos de reto: ranking del mes. Regla de privacidad: de aquí solo salen porcentajes, días, racha y PL. Ningún monto, cuenta ni categoría.
import { randomInt } from 'node:crypto';
import type { Db } from '../db/pool.js';
import { many, one, withTransaction } from '../db/pool.js';
import { categoryIndex } from '../db/categories.js';
import { monthTotals } from '../db/reportes.js';
import { pointsBetween } from '../db/notificaciones.js';
import { findUserById } from '../db/users.js';
import { addMonths, monthInfo, monthLabel, todayYmd } from '../dates.js';
import { monthSummary } from './summary.js';
import type { UserRow } from '../types.js';

export type GroupGoal = 'ahorro' | 'verdes' | 'pl';
export const GROUP_GOALS: Record<GroupGoal, { emoji: string; label: string; hint: string }> = {
  ahorro: { emoji: '💜', label: 'Mejor tasa de ahorro', hint: 'Qué parte de tu ingreso apartas en el mes' },
  verdes: { emoji: '🟢', label: 'Más días en verde', hint: 'Días del mes dentro de tu presupuesto' },
  pl: { emoji: '🏆', label: 'Más puntos LUCA', hint: 'Los PL que ganas en el mes' }
};
export const GROUP_MAX_MEMBERS = 20;
export const GROUP_MAX_PER_USER = 5;
export interface Group { id: string; name: string; code: string; goal: GroupGoal; owner_id: string | null }
export interface GroupMember { user_id: string; alias: string }
export interface RankRow { user_id: string; alias: string; me: boolean; pos: number; medal: string; saving_pct: number | null; green_days: number; streak: number; pl: number; value: number | null }
export interface GroupView { id: string; name: string; code: string; goal: GroupGoal; goal_label: string; goal_emoji: string; owner: boolean; members: number; month: string; month_label: string; days_left: number; rows: RankRow[]; tip: string; last: { month_label: string; winners: string[]; my_pos: number | null } | null }

export class GroupError extends Error {}
const ABC = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // sin 0/O, 1/I/L
const newCode = () => `LUCA-${Array.from({ length: 4 }, () => ABC[randomInt(ABC.length)]).join('')}`;
/** "luca 7xk9", "LUCA-7XK9" → "LUCA-7XK9"; null si no tiene esa forma */
export function normalizeGroupCode(raw: string): string | null {
  const m = raw.toUpperCase().match(/\bLUCA[\s-]*([A-Z0-9]{4})\b/) ?? raw.trim().toUpperCase().match(/^([A-Z0-9]{4})$/);
  return m ? `LUCA-${m[1]}` : null;
}

const COLS = 'g.id, g.name, g.code, g.goal, g.owner_id';
export const listGroups = (db: Db, userId: string) => many<Group>(db, `select ${COLS} from challenge_groups g join challenge_group_members m on m.group_id = g.id where m.user_id = $1 order by m.joined_at`, [userId]);
export const findGroup = (db: Db, userId: string, id: string) => one<Group>(db, `select ${COLS} from challenge_groups g join challenge_group_members m on m.group_id = g.id where m.user_id = $1 and g.id = $2`, [userId, id]);
export const groupMembers = (db: Db, groupId: string) => many<GroupMember>(db, 'select user_id, alias from challenge_group_members where group_id = $1 order by joined_at', [groupId]);

/** Lo que ve alguien con el código antes de unirse: nombre, reto y cuántos son. */
export async function previewGroup(db: Db, userId: string, raw: string): Promise<{ id: string; name: string; code: string; goal: GroupGoal; members: number; already: boolean } | null> {
  const code = normalizeGroupCode(raw);
  if (!code) return null;
  return one(db, `select g.id, g.name, g.code, g.goal, (select count(*)::int from challenge_group_members where group_id = g.id) as members, exists(select 1 from challenge_group_members where group_id = g.id and user_id = $2) as already from challenge_groups g where g.code = $1`, [code, userId]);
}
async function checkRoom(db: Db, userId: string): Promise<void> {
  if ((await listGroups(db, userId)).length >= GROUP_MAX_PER_USER) throw new GroupError(`Puedes estar en ${GROUP_MAX_PER_USER} grupos a la vez. Sal de uno para entrar a otro.`);
}
const cleanAlias = (a: string | undefined, u: Pick<UserRow, 'name'>) => (a?.trim() || u.name.split(' ')[0] || 'Yo').slice(0, 24);

export async function createGroup(db: Db, user: UserRow, name: string, goal: GroupGoal = 'ahorro', alias?: string): Promise<Group> {
  await checkRoom(db, user.id);
  for (let i = 0; i < 20; i++) {
    const g = await one<Group>(db, `insert into challenge_groups (name, code, goal, owner_id) values ($1,$2,$3,$4) on conflict (code) do nothing returning id, name, code, goal, owner_id`, [name.trim().slice(0, 40), newCode(), goal, user.id]);
    if (g) { await db.query('insert into challenge_group_members (group_id, user_id, alias) values ($1,$2,$3)', [g.id, user.id, cleanAlias(alias, user)]); return g; }
  }
  throw new GroupError('No pude crear el código. Inténtalo de nuevo.');
}
export async function joinGroup(db: Db, user: UserRow, raw: string, alias?: string): Promise<{ group: Group; already: boolean }> {
  const p = await previewGroup(db, user.id, raw);
  if (!p) throw new GroupError('No encontré un grupo con ese código. Revisa que sea como LUCA-7XK9.');
  if (!p.already) {
    await checkRoom(db, user.id);
    await withTransaction(async (t) => {
      await t.query('select 1 from challenge_groups where id = $1 for update', [p.id]);
      const n = (await one<{ n: number }>(t, 'select count(*)::int as n from challenge_group_members where group_id = $1', [p.id]))!.n;
      if (n >= GROUP_MAX_MEMBERS) throw new GroupError(`Ese grupo ya está completo (${GROUP_MAX_MEMBERS} personas).`);
      await t.query('insert into challenge_group_members (group_id, user_id, alias) values ($1,$2,$3) on conflict do nothing', [p.id, user.id, cleanAlias(alias, user)]);
    });
  }
  return { group: (await findGroup(db, user.id, p.id))!, already: p.already };
}
/** Salir. Si se va quien lo creó, queda a cargo el más antiguo; si no queda nadie, el grupo se borra. */
export async function leaveGroup(userId: string, groupId: string): Promise<void> {
  await withTransaction(async (db) => {
    await db.query('delete from challenge_group_members where group_id = $1 and user_id = $2', [groupId, userId]);
    const next = await one<{ user_id: string }>(db, 'select user_id from challenge_group_members where group_id = $1 order by joined_at limit 1', [groupId]);
    if (!next) await db.query('delete from challenge_groups where id = $1', [groupId]);
    else await db.query('update challenge_groups set owner_id = $2 where id = $1 and (owner_id = $3 or owner_id is null)', [groupId, next.user_id, userId]);
  });
}
export async function updateGroup(db: Db, groupId: string, p: { name?: string; goal?: GroupGoal }): Promise<void> {
  await db.query('update challenge_groups set name = coalesce($2, name), goal = coalesce($3, goal) where id = $1', [groupId, p.name?.trim().slice(0, 40) || null, p.goal ?? null]);
}
export async function removeGroupMember(db: Db, groupId: string, userId: string): Promise<boolean> {
  return ((await db.query('delete from challenge_group_members where group_id = $1 and user_id = $2', [groupId, userId])).rowCount ?? 0) > 0;
}
export async function setGroupAlias(db: Db, groupId: string, userId: string, alias: string): Promise<void> {
  await db.query('update challenge_group_members set alias = $3 where group_id = $1 and user_id = $2', [groupId, userId, alias.trim().slice(0, 24)]);
}

/** Números de una persona en un mes, ya sin montos */
async function memberStats(db: Db, userId: string, month: string, now: Date): Promise<Pick<RankRow, 'saving_pct' | 'green_days' | 'streak' | 'pl'>> {
  const u = await findUserById(db, userId);
  if (!u) return { saving_pct: null, green_days: 0, streak: 0, pl: 0 };
  const info = monthInfo(now, u.timezone, month);
  const [s, idx, pl] = await Promise.all([monthSummary(db, u, now, month), categoryIndex(db, u.id), pointsBetween(db, u.id, info.start, info.end)]);
  const t = (await monthTotals(db, u.id, u.timezone, { from: info.start, to: info.end }, idx.all.filter((c) => idx.isNonIncome(c.id)).map((c) => c.id)))[0];
  return { saving_pct: t && t.income_cents > 0 ? Math.min(100, Math.round((t.saving_cents / t.income_cents) * 100)) : null, green_days: s.budget_total_cents > 0 ? s.day_colors.filter((c) => c === 'verde').length : 0, streak: s.streak_days, pl };
}

export async function rankGroup(db: Db, g: Group, meId: string, month: string, now = new Date()): Promise<RankRow[]> {
  const ms = await groupMembers(db, g.id);
  const rows: RankRow[] = [];
  for (const m of ms) { const s = await memberStats(db, m.user_id, month, now); rows.push({ user_id: m.user_id, alias: m.alias, me: m.user_id === meId, pos: 0, medal: '', ...s, value: g.goal === 'ahorro' ? s.saving_pct : g.goal === 'verdes' ? s.green_days : s.pl }); }
  rows.sort((a, b) => (b.value ?? -1) - (a.value ?? -1) || b.pl - a.pl || a.alias.localeCompare(b.alias));
  // mismo valor y mismos PL = mismo puesto; sin datos no hay medalla
  rows.forEach((r, i) => { const p = rows[i - 1]; r.pos = p && p.value === r.value && p.pl === r.pl ? p.pos : i + 1; r.medal = r.value ? (['🥇', '🥈', '🥉'][r.pos - 1] ?? '') : ''; });
  return rows;
}

const UNIT: Record<GroupGoal, (n: number) => string> = { ahorro: (n) => `${n} ${n === 1 ? 'punto' : 'puntos'} de ahorro`, verdes: (n) => `${n} ${n === 1 ? 'día' : 'días'} en verde`, pl: (n) => `${n} PL` };
export async function groupView(db: Db, user: UserRow, g: Group, now = new Date()): Promise<GroupView> {
  const today = todayYmd(now, user.timezone);
  const info = monthInfo(now, user.timezone);
  const rows = await rankGroup(db, g, user.id, info.month, now);
  const me = rows.find((r) => r.me)!;
  const d = info.days_in_month - Number(today.slice(8));
  const quedan = d === 0 ? 'Hoy cierra el mes.' : `Quedan ${d} ${d === 1 ? 'día' : 'días'}.`;
  const above = rows.filter((r) => r.pos < me.pos).at(-1);
  const falta = above ? (above.value ?? 0) - (me.value ?? 0) : 0;
  const tip = rows.length === 1 ? 'Comparte el código: el ranking empieza cuando entre alguien más.'
    : g.goal === 'ahorro' && me.saving_pct === null ? `Registra tu ingreso del mes para entrar al ranking. ${quedan}`
    : !me.value ? `Todavía no sumas en este reto. ${quedan}`
    : me.pos === 1 ? `${rows.filter((r) => r.pos === 1).length > 1 ? 'Van empatados en el primer lugar.' : 'Vas en primer lugar.'} ${quedan}`
    : falta > 0 ? `Te faltan ${UNIT[g.goal](falta)} para alcanzar a ${above!.alias}. ${quedan}` : `Estás igualado con ${above!.alias}; desempatan los PL. ${quedan}`;
  const prevMonth = addMonths(info.month, -1);
  const prev = (await rankGroup(db, g, user.id, prevMonth, now)).filter((r) => r.value);
  const gl = GROUP_GOALS[g.goal];
  return { id: g.id, name: g.name, code: g.code, goal: g.goal, goal_label: gl.label, goal_emoji: gl.emoji, owner: g.owner_id === user.id, members: rows.length, month: info.month, month_label: monthLabel(info.month), days_left: d, rows, tip,
    last: prev.length > 1 ? { month_label: monthLabel(prevMonth), winners: prev.filter((r) => r.pos === 1).map((r) => r.alias), my_pos: prev.find((r) => r.me)?.pos ?? null } : null };
}
