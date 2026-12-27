// Lógica de Compartidos que usan las rutas y el bot: detalle de un espacio, consumo con tarjeta adicional, textos de invitación.
import {
  listSpaces, findSpace, listMembers, spaceBalance, listSpaceExpenses, listSharedAccounts, listSpaceBudgets, listSpaceGoals, listAdditionalCards,
  cardMonthTotal, cardAverage3Months, listSpaceLoans, activeInvite, createSpaceInvite, createTx, findCategory, createCategory, listCategories, createSpaceLoan,
  partCents, todayYmd, monthInfo, formatMoney, type Db, type UserRow, type AdditionalCard, type CardMode, type SpaceMember
} from '@lucabot/core';
import { many } from '@lucabot/core';

export const S = (c: number) => formatMoney(c, { compact: true });

export interface SpaceListItem { id: string; name: string; emoji: string; role: 'owner' | 'member'; share_pct: number; members: { user_id: string; name: string; share_pct: number }[]; total_cents: number; my_part_cents: number; cards: number; invite_code: string | null }

export async function spacesOverview(db: Db, user: UserRow, month: string) {
  const spaces = await listSpaces(db, user.id);
  const items: SpaceListItem[] = [];
  for (const s of spaces) {
    const [members, bal, cards, inv] = await Promise.all([listMembers(db, s.id), spaceBalance(db, s.id, month, user.timezone), listAdditionalCards(db, s.id), s.role === 'owner' ? activeInvite(db, s.id) : null]);
    let cardsCents = 0;
    for (const c of cards) if (c.owner_id === user.id && c.mode === 'yo_asumo') cardsCents += await cardMonthTotal(db, c.id, month, user.timezone);
    const mine = bal.parts.find((p) => p.user_id === user.id)?.part_cents ?? 0;
    items.push({ id: s.id, name: s.name, emoji: s.emoji, role: s.role, share_pct: Number(s.share_pct), members: members.map((m) => ({ user_id: m.user_id, name: m.name, share_pct: Number(m.share_pct) })), total_cents: bal.total_cents + cardsCents, my_part_cents: mine + cardsCents, cards: cards.length, invite_code: inv?.code ?? null });
  }
  return { month, spaces: items, my_part_total_cents: items.reduce((a, s) => a + s.my_part_cents, 0), total_cents: items.reduce((a, s) => a + s.total_cents, 0) };
}

export async function spaceDetail(db: Db, user: UserRow, spaceId: string, month: string) {
  const space = await findSpace(db, user.id, spaceId);
  if (!space) return null;
  const tz = user.timezone;
  const [members, bal, expenses, accounts, budgets, goals, cards, loans, inv] = await Promise.all([
    listMembers(db, spaceId), spaceBalance(db, spaceId, month, tz), listSpaceExpenses(db, spaceId, month, tz), listSharedAccounts(db, spaceId),
    listSpaceBudgets(db, spaceId, month), listSpaceGoals(db, spaceId), listAdditionalCards(db, spaceId), listSpaceLoans(db, spaceId), space.role === 'owner' ? activeInvite(db, spaceId) : null
  ]);
  // presupuesto compartido: usado = gastos compartidos del mes por categoría raíz (todo el gasto, no solo tu parte)
  const cats = await listCategories(db, user.id, 'gasto');
  const rootOf = new Map(cats.map((c) => [c.id, c.parent_id ?? c.id]));
  const usedByRoot = new Map<string, number>();
  for (const e of expenses) { const r = e.category_id ? rootOf.get(e.category_id) ?? e.category_id : 'sin'; usedByRoot.set(r, (usedByRoot.get(r) ?? 0) + e.amount_cents); }
  const budgetItems = budgets.map((b) => {
    const used = usedByRoot.get(b.category_id) ?? 0;
    const pct = b.limit_cents ? Math.round((used / b.limit_cents) * 100) : 0;
    return { category: { id: b.category_id, name: b.name, emoji: b.emoji }, limit_cents: b.limit_cents, used_cents: used, pct, color: pct >= 90 ? 'rojo' : pct >= 70 ? 'amarillo' : 'verde' };
  });
  const cardViews = [];
  for (const c of cards) {
    const [month_cents, avg3] = await Promise.all([cardMonthTotal(db, c.id, month, tz), cardAverage3Months(db, c.id)]);
    const recent = await many<{ id: string; occurred_at: Date; merchant: string | null; amount_home_cents: number; cat_name: string | null; cat_emoji: string | null; person_tag: string | null }>(db,
      `select t.id, t.occurred_at, t.merchant, t.amount_home_cents, c.name as cat_name, c.emoji as cat_emoji, t.person_tag from transactions t left join categories c on c.id = t.category_id
       where t.additional_card_id = $1 and t.type = 'gasto' order by t.occurred_at desc limit 8`, [c.id]);
    cardViews.push({ ...c, alert_limit_cents: c.alert_limit_cents, month_cents, avg3_cents: avg3, over_limit: !!c.alert_limit_cents && month_cents > c.alert_limit_cents, is_mine: c.owner_id === user.id,
      recent: recent.map((r) => ({ id: r.id, occurred_at: r.occurred_at.toISOString(), merchant: r.merchant, amount_cents: r.amount_home_cents, category: r.cat_name ? { name: r.cat_name, emoji: r.cat_emoji } : null })) });
  }
  const me = bal.parts.find((p) => p.user_id === user.id);
  return {
    space: { id: space.id, name: space.name, emoji: space.emoji, role: space.role, owner_id: space.owner_id },
    month, members: members.map((m) => ({ user_id: m.user_id, name: m.name, role: m.role, share_pct: Number(m.share_pct), is_me: m.user_id === user.id })),
    summary: { total_cents: bal.total_cents, my_part_cents: me?.part_cents ?? 0, my_paid_cents: me?.paid_cents ?? 0, parts: bal.parts, debts: bal.debts },
    expenses: expenses.map((e) => ({ id: e.id, transaction_id: e.transaction_id, occurred_at: e.occurred_at.toISOString(), merchant: e.merchant, amount_cents: e.amount_cents, payer: { id: e.payer_id, name: e.payer_name }, is_mine: e.payer_id === user.id,
      category: e.cat_name ? { name: e.cat_name, emoji: e.cat_emoji } : null, split: e.split.map((p) => ({ ...p, cents: partCents(e.amount_cents, p.pct), name: members.find((m) => m.user_id === p.user_id)?.name ?? '?' })), note: e.note })),
    accounts: accounts.map((a) => ({ ...a, is_mine: a.user_id === user.id })),
    budgets: budgetItems, goals, cards: cardViews, loans,
    invite: inv ? { code: inv.code, expires_at: inv.expires_at } : null
  };
}

export function inviteText(spaceName: string, code: string, webUrl: string, fromName: string): string {
  return `${fromName} te invita a compartir gastos en LucaBot 👥 (espacio "${spaceName}").\n\nEntra con este código: *${code}*\n${webUrl}/compartidos?codigo=${code}\n\nSi aún no usas LucaBot, escríbele "hola" al bot y luego pega el código. Solo se comparte lo que esté en el espacio; lo demás es privado.`;
}

export async function ensureInvite(db: Db, spaceId: string, userId: string, invitedName?: string | null): Promise<string> {
  const cur = await activeInvite(db, spaceId);
  if (cur) return cur.code;
  return (await createSpaceInvite(db, spaceId, userId, invitedName)).code;
}

/** Categoría "Préstamos otorgados" del usuario (se crea una vez): donde cae lo que paga con su tarjeta y le van a devolver */
export async function loanCategory(db: Db, userId: string): Promise<string> {
  const cats = await listCategories(db, userId, 'gasto');
  const hit = cats.find((c) => c.user_id === userId && /^prestamos? otorgados?$/i.test(c.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '')));
  if (hit) return hit.id;
  const c = await createCategory(db, userId, { kind: 'gasto', name: 'Préstamos otorgados', emoji: '🤝', nature: null, is_fixed: false });
  return c.id;
}

export interface CardConsumoInput { amount_cents: number; merchant?: string | null; category_id?: string | null; occurred_at?: Date; mode?: CardMode | null; note?: string | null; wa_message_id?: string | null }

/**
 * Consumo con tarjeta adicional. Según el modo: "yo_asumo" → gasto del titular en su categoría con la etiqueta de la persona;
 * "me_devuelve" → gasto en "Préstamos otorgados" + préstamo automático pendiente. "preguntar" exige `mode` en la llamada.
 */
export async function registerCardConsumo(db: Db, owner: UserRow, card: AdditionalCard, c: CardConsumoInput) {
  const mode: CardMode | null = card.mode === 'preguntar' ? (c.mode === 'yo_asumo' || c.mode === 'me_devuelve' ? c.mode : null) : card.mode;
  if (!mode) return { needs_choice: true as const, card };
  if (mode === 'yo_asumo') {
    if (c.category_id && !(await findCategory(db, owner.id, c.category_id))) throw new Error('La categoría no existe');
    const row = await createTx(db, owner.id, { type: 'gasto', amount_cents: c.amount_cents, account_id: card.account_id, category_id: c.category_id ?? null, merchant: c.merchant ?? null, note: c.note ?? null, occurred_at: c.occurred_at, person_tag: card.person_name, source: c.wa_message_id ? 'whatsapp_texto' : 'web', wa_message_id: c.wa_message_id ?? null });
    await db.query(`update transactions set additional_card_id = $2 where id = $1`, [row.id, card.id]);
    return { needs_choice: false as const, mode, transaction_id: row.id, loan: null };
  }
  const catId = await loanCategory(db, owner.id);
  const row = await createTx(db, owner.id, { type: 'gasto', amount_cents: c.amount_cents, account_id: card.account_id, category_id: catId, merchant: c.merchant ?? null, note: c.note ?? `Consumo de ${card.person_name} · me lo devuelve`, occurred_at: c.occurred_at, person_tag: card.person_name, status: 'confirmada', source: c.wa_message_id ? 'whatsapp_texto' : 'web', wa_message_id: c.wa_message_id ?? null });
  await db.query(`update transactions set additional_card_id = $2 where id = $1`, [row.id, card.id]);
  const loan = await createSpaceLoan(db, { space_id: card.space_id, card_id: card.id, lender_id: owner.id, borrower_name: card.person_name, borrower_user_id: card.person_user_id, transaction_id: row.id, amount_cents: c.amount_cents });
  return { needs_choice: false as const, mode, transaction_id: row.id, loan };
}

export function currentMonth(now: Date, tz: string): string {
  return monthInfo(now, tz).month;
}

export function memberName(members: SpaceMember[], userId: string): string {
  return members.find((m) => m.user_id === userId)?.name ?? '?';
}

export { todayYmd };
