// Compartidos: espacios (un vínculo por espacio), miembros, invitaciones, cuentas compartidas, gastos con reparto,
// pagos entre miembros, presupuesto y metas compartidas, tarjetas adicionales y préstamos automáticos.
import type { Db } from './pool.js';
import { many, one } from './pool.js';
import { monthFirstDay, monthLastDay, dayStart, dayEnd, DEFAULT_TZ } from '../dates.js';

export interface Space { id: string; owner_id: string; name: string; emoji: string; is_active: boolean; created_at: string }
export interface SpaceMember { space_id: string; user_id: string; role: 'owner' | 'member'; share_pct: number; joined_at: string; name: string }
export interface SpaceInvite { code: string; space_id: string; created_by: string | null; invited_name: string | null; max_uses: number; uses: number; expires_at: string }
export interface SplitPart { user_id: string; pct: number }
export interface SpaceExpense {
  id: string; space_id: string; transaction_id: string; payer_id: string; amount_cents: number; split: SplitPart[]; note: string | null; created_at: string;
  occurred_at: Date; merchant: string | null; category_id: string | null; cat_name: string | null; cat_emoji: string | null; payer_name: string;
}
export interface SpaceSettlement { id: string; space_id: string; from_user_id: string; to_user_id: string; amount_cents: number; note: string | null; occurred_at: string }
export interface SpaceBudget { id: string; space_id: string; category_id: string; month: string; limit_cents: number }
export interface SpaceGoal { id: string; space_id: string; name: string; emoji: string; target_cents: number; deadline: string | null; is_active: boolean; saved_cents: number; by_user: { user_id: string; name: string; amount_cents: number }[] }
export type CardMode = 'yo_asumo' | 'me_devuelve' | 'preguntar';
export interface AdditionalCard {
  id: string; space_id: string; owner_id: string; account_id: string; person_name: string; person_user_id: string | null; mode: CardMode;
  alert_limit_cents: number | null; is_active: boolean; created_at: string; account_name: string; account_bank: string | null;
}
export interface SpaceLoan { id: string; space_id: string; card_id: string | null; lender_id: string; borrower_name: string; borrower_user_id: string | null; transaction_id: string | null; amount_cents: number; paid_cents: number; status: 'pendiente' | 'pagado'; created_at: string }

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // sin I ni O para no confundir con 1 y 0

export function randomInviteCode(): string {
  let s = '';
  for (let i = 0; i < 6; i++) s += ALPHABET[Math.floor(Math.random() * ALPHABET.length)];
  return s;
}

export function normalizeSpaceCode(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 6);
}

// ---------- espacios y miembros ----------

export async function createSpace(db: Db, ownerId: string, s: { name: string; emoji?: string; share_pct?: number }): Promise<Space> {
  const sp = (await one<Space>(db, `insert into spaces (owner_id, name, emoji) values ($1,$2,$3) returning *`, [ownerId, s.name.trim(), s.emoji ?? '👥']))!;
  await db.query(`insert into space_members (space_id, user_id, role, share_pct) values ($1,$2,'owner',$3)`, [sp.id, ownerId, s.share_pct ?? 50]);
  return sp;
}

export async function listSpaces(db: Db, userId: string): Promise<(Space & { role: 'owner' | 'member'; share_pct: number })[]> {
  return many(db, `select s.*, m.role, m.share_pct from spaces s join space_members m on m.space_id = s.id and m.user_id = $1
    where s.is_active order by s.created_at`, [userId]);
}

export async function findSpace(db: Db, userId: string, spaceId: string): Promise<(Space & { role: 'owner' | 'member'; share_pct: number }) | null> {
  return one(db, `select s.*, m.role, m.share_pct from spaces s join space_members m on m.space_id = s.id and m.user_id = $1 where s.id = $2 and s.is_active`, [userId, spaceId]);
}

export async function updateSpace(db: Db, spaceId: string, p: { name?: string; emoji?: string; is_active?: boolean }): Promise<Space | null> {
  return one(db, `update spaces set name = coalesce($2, name), emoji = coalesce($3, emoji), is_active = coalesce($4, is_active) where id = $1 returning *`, [spaceId, p.name ?? null, p.emoji ?? null, p.is_active ?? null]);
}

export async function listMembers(db: Db, spaceId: string): Promise<SpaceMember[]> {
  return many(db, `select m.*, u.name from space_members m join users u on u.id = m.user_id where m.space_id = $1 order by m.role desc, m.joined_at`, [spaceId]);
}

export async function setMemberShare(db: Db, spaceId: string, userId: string, pct: number): Promise<void> {
  await db.query(`update space_members set share_pct = $3 where space_id = $1 and user_id = $2`, [spaceId, userId, pct]);
}

/** Reparte el 100 % en partes iguales entre todos los miembros (al entrar alguien nuevo) */
export async function equalizeShares(db: Db, spaceId: string): Promise<void> {
  const ms = await listMembers(db, spaceId);
  if (!ms.length) return;
  const base = Math.floor((100 / ms.length) * 100) / 100;
  let rest = Math.round((100 - base * ms.length) * 100) / 100;
  for (const m of ms) {
    const pct = Math.round((base + (rest > 0 ? rest : 0)) * 100) / 100;
    rest = 0;
    await setMemberShare(db, spaceId, m.user_id, pct);
  }
}

// ---------- invitaciones ----------

export async function createSpaceInvite(db: Db, spaceId: string, createdBy: string, invitedName?: string | null): Promise<SpaceInvite> {
  for (let i = 0; i < 20; i++) {
    const code = randomInviteCode();
    const r = await one<SpaceInvite>(db, `insert into space_invites (code, space_id, created_by, invited_name) values ($1,$2,$3,$4) on conflict (code) do nothing returning *`, [code, spaceId, createdBy, invitedName ?? null]);
    if (r) return r;
  }
  throw new Error('No se pudo generar un código');
}

export async function activeInvite(db: Db, spaceId: string): Promise<SpaceInvite | null> {
  return one(db, `select * from space_invites where space_id = $1 and uses < max_uses and expires_at > now() order by created_at desc limit 1`, [spaceId]);
}

/** Canjea un código: agrega al usuario al espacio y reparte partes iguales. Devuelve el espacio o el motivo del rechazo. */
export async function joinSpaceByCode(db: Db, userId: string, raw: string): Promise<{ ok: true; space: Space; already: boolean } | { ok: false; reason: 'no_existe' | 'vencido' | 'propio' }> {
  const code = normalizeSpaceCode(raw);
  const inv = await one<SpaceInvite>(db, `select * from space_invites where code = $1`, [code]);
  if (!inv) return { ok: false, reason: 'no_existe' };
  const space = await one<Space>(db, `select * from spaces where id = $1 and is_active`, [inv.space_id]);
  if (!space) return { ok: false, reason: 'no_existe' };
  const member = await one(db, `select 1 from space_members where space_id = $1 and user_id = $2`, [space.id, userId]);
  if (member) return { ok: true, space, already: true };
  if (inv.uses >= inv.max_uses || new Date(inv.expires_at) < new Date()) return { ok: false, reason: 'vencido' };
  await db.query(`insert into space_members (space_id, user_id, role, share_pct) values ($1,$2,'member',0) on conflict do nothing`, [space.id, userId]);
  await db.query(`update space_invites set uses = uses + 1 where code = $1`, [code]);
  await equalizeShares(db, space.id);
  return { ok: true, space, already: false };
}

// ---------- cuentas compartidas ----------

export async function setSharedAccount(db: Db, spaceId: string, userId: string, accountId: string, shared: boolean): Promise<void> {
  if (shared) await db.query(`insert into space_accounts (space_id, account_id, user_id) values ($1,$2,$3) on conflict do nothing`, [spaceId, accountId, userId]);
  else await db.query(`delete from space_accounts where space_id = $1 and account_id = $2`, [spaceId, accountId]);
}

export async function listSharedAccounts(db: Db, spaceId: string): Promise<{ account_id: string; user_id: string; user_name: string; name: string; bank: string | null; type: string; balance_cents: number }[]> {
  return many(db, `select sa.account_id, sa.user_id, u.name as user_name, a.name, a.bank, a.type,
      a.opening_balance_cents
        + coalesce((select sum(case when t.type = 'ingreso' then t.amount_home_cents when t.type = 'gasto' then -t.amount_home_cents else 0 end) from transactions t where t.account_id = a.id and t.status <> 'por_confirmar'), 0)
        + coalesce((select sum(t.amount_home_cents) from transactions t where t.to_account_id = a.id and t.type = 'transferencia' and t.status <> 'por_confirmar'), 0)
        - coalesce((select sum(t.amount_home_cents) from transactions t where t.account_id = a.id and t.type = 'transferencia' and t.status <> 'por_confirmar'), 0) as balance_cents
    from space_accounts sa join accounts a on a.id = sa.account_id join users u on u.id = sa.user_id where sa.space_id = $1 order by u.name, a.sort_order`, [spaceId]);
}

/** ¿La cuenta está marcada como compartida en algún espacio del usuario? Devuelve los espacios donde lo está. */
export async function isSharedAccount(db: Db, userId: string, accountId: string | null | undefined): Promise<{ shared: boolean; spaces: { id: string; name: string; emoji: string }[] }> {
  if (!accountId) return { shared: false, spaces: [] };
  const rows = await many<{ id: string; name: string; emoji: string }>(db, `select s.id, s.name, s.emoji from space_accounts sa join spaces s on s.id = sa.space_id
    where sa.user_id = $1 and sa.account_id = $2 and s.is_active order by s.created_at`, [userId, accountId]);
  return { shared: rows.length > 0, spaces: rows };
}

// ---------- gastos compartidos ----------

export function normalizeSplit(split: SplitPart[]): SplitPart[] {
  const total = split.reduce((a, p) => a + p.pct, 0);
  if (!split.length || Math.abs(total - 100) > 0.5) throw new Error('El reparto debe sumar 100 %');
  return split.map((p) => ({ user_id: p.user_id, pct: Math.round(p.pct * 100) / 100 }));
}

export function partCents(amountCents: number, pct: number): number {
  return Math.round((amountCents * pct) / 100);
}

export async function shareExpense(db: Db, spaceId: string, payerId: string, tx: { id: string; amount_home_cents: number }, split: SplitPart[], note?: string | null): Promise<SpaceExpense> {
  const s = normalizeSplit(split);
  await db.query(`insert into space_expenses (space_id, transaction_id, payer_id, amount_cents, split, note) values ($1,$2,$3,$4,$5,$6)
    on conflict (transaction_id) do update set space_id = excluded.space_id, split = excluded.split, amount_cents = excluded.amount_cents, note = excluded.note`,
    [spaceId, tx.id, payerId, tx.amount_home_cents, JSON.stringify(s), note ?? null]);
  return (await findSpaceExpenseByTx(db, tx.id))!;
}

const EXPENSE_SELECT = `select e.*, t.occurred_at, coalesce(t.merchant, t.payee) as merchant, t.category_id, c.name as cat_name, c.emoji as cat_emoji, u.name as payer_name
  from space_expenses e join transactions t on t.id = e.transaction_id left join categories c on c.id = t.category_id join users u on u.id = e.payer_id`;

export async function findSpaceExpenseByTx(db: Db, txId: string): Promise<SpaceExpense | null> {
  return one(db, `${EXPENSE_SELECT} where e.transaction_id = $1`, [txId]);
}

export async function unshareExpense(db: Db, spaceId: string, expenseId: string, userId: string): Promise<boolean> {
  const r = await db.query(`delete from space_expenses where id = $1 and space_id = $2 and payer_id = $3`, [expenseId, spaceId, userId]);
  return (r.rowCount ?? 0) > 0;
}

export async function listSpaceExpenses(db: Db, spaceId: string, month: string, tz = DEFAULT_TZ): Promise<SpaceExpense[]> {
  return many(db, `${EXPENSE_SELECT} where e.space_id = $1 and t.occurred_at between $2 and $3 order by t.occurred_at desc`, [spaceId, dayStart(monthFirstDay(month), tz), dayEnd(monthLastDay(month), tz)]);
}

export async function addSettlement(db: Db, spaceId: string, fromUserId: string, toUserId: string, amountCents: number, note?: string | null): Promise<SpaceSettlement> {
  return (await one<SpaceSettlement>(db, `insert into space_settlements (space_id, from_user_id, to_user_id, amount_cents, note) values ($1,$2,$3,$4,$5) returning *`, [spaceId, fromUserId, toUserId, amountCents, note ?? null]))!;
}

export interface SpaceBalance {
  total_cents: number;                                     // gastos compartidos del mes
  parts: { user_id: string; name: string; paid_cents: number; part_cents: number; net_cents: number }[]; // net > 0: le deben
  debts: { from_user_id: string; from_name: string; to_user_id: string; to_name: string; amount_cents: number }[];
}

/** Balance del espacio: lo pagado por cada uno menos lo que le toca, con los pagos entre miembros (histórico, no solo el mes). */
export async function spaceBalance(db: Db, spaceId: string, month: string, tz = DEFAULT_TZ): Promise<SpaceBalance> {
  const members = await listMembers(db, spaceId);
  const byId = new Map(members.map((m) => [m.user_id, { user_id: m.user_id, name: m.name, paid_cents: 0, part_cents: 0, net_cents: 0 }]));
  const monthRows = await listSpaceExpenses(db, spaceId, month, tz);
  const total_cents = monthRows.reduce((a, e) => a + e.amount_cents, 0);
  for (const e of monthRows) {
    const payer = byId.get(e.payer_id); if (payer) payer.paid_cents += e.amount_cents;
    for (const p of e.split) { const m = byId.get(p.user_id); if (m) m.part_cents += partCents(e.amount_cents, p.pct); }
  }
  // neto acumulado: todo el historial de gastos y pagos
  const all = await many<{ payer_id: string; amount_cents: number; split: SplitPart[] }>(db, `select payer_id, amount_cents, split from space_expenses where space_id = $1`, [spaceId]);
  const net = new Map<string, number>(members.map((m) => [m.user_id, 0]));
  for (const e of all) {
    net.set(e.payer_id, (net.get(e.payer_id) ?? 0) + e.amount_cents);
    for (const p of e.split) net.set(p.user_id, (net.get(p.user_id) ?? 0) - partCents(e.amount_cents, p.pct));
  }
  const sets = await many<SpaceSettlement>(db, `select * from space_settlements where space_id = $1`, [spaceId]);
  for (const s of sets) { net.set(s.from_user_id, (net.get(s.from_user_id) ?? 0) + s.amount_cents); net.set(s.to_user_id, (net.get(s.to_user_id) ?? 0) - s.amount_cents); }
  for (const [uid, n] of net) { const m = byId.get(uid); if (m) m.net_cents = n; }
  // deudas: los que deben (net < 0) pagan a los que les deben (net > 0)
  const debtors = [...byId.values()].filter((m) => m.net_cents < 0).map((m) => ({ ...m, left: -m.net_cents }));
  const creditors = [...byId.values()].filter((m) => m.net_cents > 0).map((m) => ({ ...m, left: m.net_cents }));
  const debts: SpaceBalance['debts'] = [];
  for (const d of debtors) for (const c of creditors) {
    if (d.left <= 0) break;
    if (c.left <= 0) continue;
    const amt = Math.min(d.left, c.left);
    debts.push({ from_user_id: d.user_id, from_name: d.name, to_user_id: c.user_id, to_name: c.name, amount_cents: amt });
    d.left -= amt; c.left -= amt;
  }
  return { total_cents, parts: [...byId.values()], debts };
}

/**
 * "Tu parte" del mes: lo que te toca de los gastos compartidos de todos tus espacios, por categoría raíz,
 * para sumarlo a tus categorías con la etiqueta 👥 (lo conecta el integrador en Flujo/Transacciones).
 * Incluye lo que pagaste tú (tu %) y lo que pagaron otros (tu %); excluye lo de los demás.
 */
export async function sharedPartForMonth(db: Db, userId: string, month: string, tz = DEFAULT_TZ): Promise<{ total_cents: number; paid_by_me_cents: number; paid_by_others_cents: number; by_category: { category_id: string | null; name: string; emoji: string; cents: number }[]; by_space: { space_id: string; name: string; emoji: string; cents: number }[] }> {
  const rows = await many<{ space_id: string; space_name: string; space_emoji: string; payer_id: string; amount_cents: number; split: SplitPart[]; root_id: string | null; root_name: string | null; root_emoji: string | null }>(db,
    `select e.space_id, s.name as space_name, s.emoji as space_emoji, e.payer_id, e.amount_cents, e.split,
            coalesce(p.id, c.id) as root_id, coalesce(p.name, c.name) as root_name, coalesce(p.emoji, c.emoji) as root_emoji
     from space_expenses e join spaces s on s.id = e.space_id join space_members m on m.space_id = e.space_id and m.user_id = $1
     join transactions t on t.id = e.transaction_id left join categories c on c.id = t.category_id left join categories p on p.id = c.parent_id
     where s.is_active and t.occurred_at between $2 and $3`, [userId, dayStart(monthFirstDay(month), tz), dayEnd(monthLastDay(month), tz)]);
  const byCat = new Map<string, { category_id: string | null; name: string; emoji: string; cents: number }>();
  const bySpace = new Map<string, { space_id: string; name: string; emoji: string; cents: number }>();
  let total = 0, mine = 0, others = 0;
  for (const r of rows) {
    const p = r.split.find((x) => x.user_id === userId);
    if (!p) continue;
    const cents = partCents(r.amount_cents, p.pct);
    total += cents;
    if (r.payer_id === userId) mine += cents; else others += cents;
    const k = r.root_id ?? 'sin';
    const c = byCat.get(k) ?? { category_id: r.root_id, name: r.root_name ?? 'Por clasificar', emoji: r.root_emoji ?? '📦', cents: 0 };
    c.cents += cents; byCat.set(k, c);
    const sp = bySpace.get(r.space_id) ?? { space_id: r.space_id, name: r.space_name, emoji: r.space_emoji, cents: 0 };
    sp.cents += cents; bySpace.set(r.space_id, sp);
  }
  return { total_cents: total, paid_by_me_cents: mine, paid_by_others_cents: others, by_category: [...byCat.values()].sort((a, b) => b.cents - a.cents), by_space: [...bySpace.values()] };
}

// ---------- presupuesto compartido ----------

export async function upsertSpaceBudget(db: Db, spaceId: string, categoryId: string, month: string, limitCents: number): Promise<SpaceBudget> {
  return (await one<SpaceBudget>(db, `insert into space_budgets (space_id, category_id, month, limit_cents) values ($1,$2,$3,$4)
    on conflict (space_id, category_id, month) do update set limit_cents = excluded.limit_cents returning *`, [spaceId, categoryId, monthFirstDay(month), limitCents]))!;
}

export async function listSpaceBudgets(db: Db, spaceId: string, month: string): Promise<(SpaceBudget & { name: string; emoji: string })[]> {
  // el tope del mes manda; si no hay, el tope base ('1900-01-01')
  return many(db, `select distinct on (b.category_id) b.*, c.name, c.emoji from space_budgets b join categories c on c.id = b.category_id
    where b.space_id = $1 and b.month in ($2::date, '1900-01-01'::date) order by b.category_id, b.month desc`, [spaceId, monthFirstDay(month)]);
}

export async function deleteSpaceBudget(db: Db, spaceId: string, categoryId: string): Promise<void> {
  await db.query(`delete from space_budgets where space_id = $1 and category_id = $2`, [spaceId, categoryId]);
}

// ---------- metas compartidas ----------

export async function createSpaceGoal(db: Db, spaceId: string, g: { name: string; emoji?: string; target_cents: number; deadline?: string | null }): Promise<SpaceGoal> {
  const r = await one<{ id: string }>(db, `insert into space_goals (space_id, name, emoji, target_cents, deadline) values ($1,$2,$3,$4,$5) returning id`, [spaceId, g.name, g.emoji ?? '🎯', g.target_cents, g.deadline ?? null]);
  return (await listSpaceGoals(db, spaceId)).find((x) => x.id === r!.id)!;
}

export async function listSpaceGoals(db: Db, spaceId: string): Promise<SpaceGoal[]> {
  const goals = await many<Omit<SpaceGoal, 'saved_cents' | 'by_user'>>(db, `select * from space_goals where space_id = $1 and is_active order by created_at`, [spaceId]);
  if (!goals.length) return [];
  const contribs = await many<{ goal_id: string; user_id: string; name: string; amount_cents: number }>(db, `select c.goal_id, c.user_id, u.name, sum(c.amount_cents)::bigint as amount_cents
    from space_goal_contributions c join users u on u.id = c.user_id where c.goal_id = any($1::uuid[]) group by c.goal_id, c.user_id, u.name`, [goals.map((g) => g.id)]);
  return goals.map((g) => {
    const by = contribs.filter((c) => c.goal_id === g.id).map((c) => ({ user_id: c.user_id, name: c.name, amount_cents: c.amount_cents }));
    return { ...g, saved_cents: by.reduce((a, b) => a + b.amount_cents, 0), by_user: by };
  });
}

export async function contributeSpaceGoal(db: Db, goalId: string, userId: string, amountCents: number): Promise<void> {
  await db.query(`insert into space_goal_contributions (goal_id, user_id, amount_cents) values ($1,$2,$3)`, [goalId, userId, amountCents]);
}

export async function updateSpaceGoal(db: Db, spaceId: string, goalId: string, p: { name?: string; emoji?: string; target_cents?: number; deadline?: string | null; is_active?: boolean }): Promise<boolean> {
  const r = await db.query(`update space_goals set name = coalesce($3, name), emoji = coalesce($4, emoji), target_cents = coalesce($5, target_cents),
    deadline = case when $6::boolean then $7::date else deadline end, is_active = coalesce($8, is_active) where id = $1 and space_id = $2`,
    [goalId, spaceId, p.name ?? null, p.emoji ?? null, p.target_cents ?? null, p.deadline !== undefined, p.deadline ?? null, p.is_active ?? null]);
  return (r.rowCount ?? 0) > 0;
}

// ---------- tarjetas adicionales ----------

const CARD_SELECT = `select k.*, a.name as account_name, a.bank as account_bank from additional_cards k join accounts a on a.id = k.account_id`;

export async function createAdditionalCard(db: Db, spaceId: string, ownerId: string, c: { account_id: string; person_name: string; person_user_id?: string | null; mode: CardMode; alert_limit_cents?: number | null }): Promise<AdditionalCard> {
  const r = await one<{ id: string }>(db, `insert into additional_cards (space_id, owner_id, account_id, person_name, person_user_id, mode, alert_limit_cents) values ($1,$2,$3,$4,$5,$6,$7) returning id`,
    [spaceId, ownerId, c.account_id, c.person_name.trim(), c.person_user_id ?? null, c.mode, c.alert_limit_cents ?? null]);
  return (await findAdditionalCard(db, r!.id))!;
}

export async function findAdditionalCard(db: Db, id: string): Promise<AdditionalCard | null> {
  return one(db, `${CARD_SELECT} where k.id = $1`, [id]);
}

export async function listAdditionalCards(db: Db, spaceId: string): Promise<AdditionalCard[]> {
  return many(db, `${CARD_SELECT} where k.space_id = $1 and k.is_active order by k.created_at`, [spaceId]);
}

/** Tarjetas adicionales del titular sobre una cuenta (para que el bot pregunte "¿fue Brenda o tú?") */
export async function cardsForAccount(db: Db, ownerId: string, accountId: string): Promise<AdditionalCard[]> {
  return many(db, `${CARD_SELECT} where k.owner_id = $1 and k.account_id = $2 and k.is_active order by k.created_at`, [ownerId, accountId]);
}

export async function updateAdditionalCard(db: Db, id: string, ownerId: string, p: { mode?: CardMode; alert_limit_cents?: number | null; person_name?: string; is_active?: boolean }): Promise<AdditionalCard | null> {
  await db.query(`update additional_cards set mode = coalesce($3, mode), alert_limit_cents = case when $4::boolean then $5 else alert_limit_cents end,
    person_name = coalesce($6, person_name), is_active = coalesce($7, is_active) where id = $1 and owner_id = $2`,
    [id, ownerId, p.mode ?? null, p.alert_limit_cents !== undefined, p.alert_limit_cents ?? null, p.person_name ?? null, p.is_active ?? null]);
  return findAdditionalCard(db, id);
}

export async function cardMonthTotal(db: Db, cardId: string, month: string, tz = DEFAULT_TZ): Promise<number> {
  const r = await one<{ s: number }>(db, `select coalesce(sum(amount_home_cents),0)::bigint as s from transactions where additional_card_id = $1 and type = 'gasto' and status <> 'por_confirmar' and occurred_at between $2 and $3`, [cardId, dayStart(monthFirstDay(month), tz), dayEnd(monthLastDay(month), tz)]);
  return r?.s ?? 0;
}

export async function cardAverage3Months(db: Db, cardId: string): Promise<number> {
  const r = await one<{ s: number }>(db, `select coalesce(sum(amount_home_cents),0)::bigint as s from transactions where additional_card_id = $1 and type = 'gasto' and status <> 'por_confirmar' and occurred_at >= now() - interval '90 days'`, [cardId]);
  return Math.round((r?.s ?? 0) / 3);
}

export async function createSpaceLoan(db: Db, l: { space_id: string; card_id?: string | null; lender_id: string; borrower_name: string; borrower_user_id?: string | null; transaction_id?: string | null; amount_cents: number }): Promise<SpaceLoan> {
  const sl = (await one<SpaceLoan>(db, `insert into space_loans (space_id, card_id, lender_id, borrower_name, borrower_user_id, transaction_id, amount_cents) values ($1,$2,$3,$4,$5,$6,$7) returning *`,
    [l.space_id, l.card_id ?? null, l.lender_id, l.borrower_name, l.borrower_user_id ?? null, l.transaction_id ?? null, l.amount_cents]))!;
  // espejo en loans (me_deben) para que /prestamos, loansSummary y la web lo vean junto a los demás préstamos (migración 0033)
  await db.query(
    `insert into loans (user_id, person, direction, amount_cents, loan_date, note, account_id, transaction_id, space_loan_id)
     select $1, $2, 'me_deben', $3, current_date, 'Tarjeta adicional · ' || s.name, t.account_id, $4, $5
     from spaces s left join transactions t on t.id = $4::uuid where s.id = $6
     on conflict do nothing`,
    [l.lender_id, l.borrower_name, l.amount_cents, l.transaction_id ?? null, sl.id, l.space_id]
  );
  return sl;
}

export async function listSpaceLoans(db: Db, spaceId: string, onlyPending = true): Promise<SpaceLoan[]> {
  return many(db, `select * from space_loans where space_id = $1 ${onlyPending ? `and status = 'pendiente'` : ''} order by created_at desc`, [spaceId]);
}

export async function payLoan(db: Db, lenderId: string, loanId: string, amountCents: number): Promise<SpaceLoan | null> {
  const sl = await one<SpaceLoan>(db, `update space_loans set paid_cents = least(amount_cents, paid_cents + $3), status = case when paid_cents + $3 >= amount_cents then 'pagado' else 'pendiente' end
    where id = $1 and lender_id = $2 returning *`, [loanId, lenderId, amountCents]);
  if (sl) await syncLoanFromSpaceLoan(db, sl);
  return sl;
}

/** Copia el estado del space_loan a su espejo en loans (pagos hechos desde Compartidos) */
export async function syncLoanFromSpaceLoan(db: Db, sl: SpaceLoan): Promise<void> {
  await db.query(
    `update loans set paid_cents = $2, status = $3, settled_at = case when $3 = 'saldado' then coalesce(settled_at, now()) else null end where space_loan_id = $1`,
    [sl.id, sl.paid_cents, sl.status === 'pagado' ? 'saldado' : 'activo']
  );
}
