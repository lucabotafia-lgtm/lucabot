import type { Db } from './pool.js';
import { many, one } from './pool.js';
import type { AccountType, Tx, TxSource, TxStatus, TxType } from '../types.js';
import { dedupeHash } from '../calc.js';
import { dayStart, dayEnd, todayYmd, addDays, monthInfo, type Ymd } from '../dates.js';

export interface TxRow {
  id: string;
  user_id: string;
  type: TxType;
  amount_cents: number;
  currency: string;
  fx_rate: number | null;
  amount_home_cents: number;
  account_id: string | null;
  to_account_id: string | null;
  category_id: string | null;
  merchant: string | null;
  payee: string | null; payee_person: boolean; payee_phone: string | null; operation: string | null;
  note: string | null;
  occurred_at: Date;
  status: TxStatus;
  source: TxSource;
  wa_message_id: string | null;
  dedupe_hash: string | null;
  person_tag: string | null;
  installments_total: number | null;
  installment_n: number | null;
  parent_id: string | null;
  passthrough: boolean;             // plata de paso: entra (to_account_id) o sale (account_id), nunca es gasto ni ingreso
  created_at: Date;
  updated_at: Date;
  // joins
  acc_name: string | null; acc_bank: string | null; acc_type: string | null;
  to_name: string | null; to_bank: string | null; to_type: string | null;
  cat_name: string | null; cat_emoji: string | null; cat_parent_name: string | null;
}

const SELECT = `select t.*, a.name as acc_name, a.bank as acc_bank, a.type as acc_type,
  b.name as to_name, b.bank as to_bank, b.type as to_type,
  c.name as cat_name, c.emoji as cat_emoji, p.name as cat_parent_name
  from transactions t
  left join accounts a on a.id = t.account_id
  left join accounts b on b.id = t.to_account_id
  left join categories c on c.id = t.category_id
  left join categories p on p.id = c.parent_id`;

export function toTx(r: TxRow): Tx {
  const tx: Tx = {
    id: r.id,
    type: r.type,
    amount_cents: r.amount_cents,
    currency: r.currency,
    amount_home_cents: r.amount_home_cents,
    account: r.account_id ? { id: r.account_id, name: r.acc_name!, bank: r.acc_bank, type: r.acc_type as AccountType } : null,
    to_account: r.to_account_id ? { id: r.to_account_id, name: r.to_name!, bank: r.to_bank, type: r.to_type as AccountType } : null,
    category: r.category_id ? { id: r.category_id, name: r.cat_name!, emoji: r.cat_emoji!, ...(r.cat_parent_name ? { parent_name: r.cat_parent_name } : {}) } : null,
    merchant: r.merchant,
    payee: r.payee, payee_person: r.payee_person, operation: r.operation,
    note: r.note,
    occurred_at: r.occurred_at.toISOString(),
    status: r.status,
    source: r.source,
    person_tag: r.person_tag,
    ...(r.passthrough ? { passthrough: true } : {})
  };
  if (r.installments_total && r.installment_n) tx.installment = { n: r.installment_n, total: r.installments_total };
  const ed = (r as unknown as { edited_from_whatsapp?: unknown }).edited_from_whatsapp;
  if (ed) (tx as Tx & { edited_from_whatsapp?: unknown }).edited_from_whatsapp = ed; // R7.6: etiqueta "corregido por WhatsApp"
  return tx;
}

export interface NewTx {
  type: TxType;
  amount_cents: number;
  currency?: string;
  fx_rate?: number | null;
  amount_home_cents?: number;
  account_id?: string | null;
  to_account_id?: string | null;
  category_id?: string | null;
  merchant?: string | null;
  payee?: string | null; payee_person?: boolean; payee_phone?: string | null; operation?: string | null;
  note?: string | null;
  occurred_at?: Date | string;
  status?: TxStatus;
  source?: TxSource;
  wa_message_id?: string | null;
  person_tag?: string | null;
  installments_total?: number | null;
  installment_n?: number | null;
  parent_id?: string | null;
  passthrough?: boolean;
}

export async function createTx(db: Db, userId: string, t: NewTx): Promise<TxRow> {
  const currency = t.currency ?? 'PEN';
  const home = t.amount_home_cents ?? (t.fx_rate ? Math.round(t.amount_cents * t.fx_rate) : t.amount_cents);
  const status: TxStatus = t.status ?? (t.type === 'gasto' && !t.category_id ? 'por_clasificar' : 'confirmada');
  const r = await one<{ id: string }>(
    db,
    `insert into transactions (user_id, type, amount_cents, currency, fx_rate, amount_home_cents, account_id, to_account_id, category_id, merchant, note,
       occurred_at, status, source, wa_message_id, dedupe_hash, person_tag, installments_total, installment_n, parent_id, payee, payee_person, payee_phone, operation, passthrough)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,coalesce($12::timestamptz, now()),$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25) returning id`,
    [userId, t.type, t.amount_cents, currency, t.fx_rate ?? null, home, t.account_id ?? null, t.to_account_id ?? null, t.category_id ?? null, t.merchant ?? null, t.note ?? null,
      t.occurred_at ? new Date(t.occurred_at) : null, status, t.source ?? 'web', t.wa_message_id ?? null, dedupeHash(home, t.account_id, t.payee ?? t.merchant), t.person_tag ?? null,
      t.installments_total ?? null, t.installment_n ?? null, t.parent_id ?? null, t.payee || null, !!t.payee && !!t.payee_person, t.payee ? t.payee_phone ?? null : null, t.operation ?? null, t.type === 'transferencia' && !!t.passthrough]
  );
  return (await findTx(db, userId, r!.id))!;
}

export async function findTx(db: Db, userId: string, id: string): Promise<TxRow | null> {
  return one<TxRow>(db, `${SELECT} where t.user_id = $1 and t.id = $2`, [userId, id]);
}

export type TxPatch = Partial<Omit<NewTx, 'source' | 'wa_message_id'>>;

export async function updateTx(db: Db, userId: string, id: string, p: TxPatch): Promise<TxRow | null> {
  const cur = await findTx(db, userId, id);
  if (!cur) return null;
  const fields: string[] = [];
  const vals: unknown[] = [];
  const set = (k: string, v: unknown) => { vals.push(v); fields.push(`${k} = $${vals.length}`); };
  const keys: (keyof TxPatch)[] = ['type', 'amount_cents', 'currency', 'fx_rate', 'account_id', 'to_account_id', 'category_id', 'merchant', 'payee', 'payee_person', 'payee_phone', 'operation', 'note', 'status', 'person_tag', 'installments_total', 'installment_n', 'parent_id', 'passthrough'];
  for (const k of keys) if (p[k] !== undefined) set(k, p[k]);
  if (p.occurred_at !== undefined) set('occurred_at', new Date(p.occurred_at));
  const amount = p.amount_cents ?? cur.amount_cents;
  const fx = p.fx_rate === undefined ? cur.fx_rate : p.fx_rate;
  const home = p.amount_home_cents ?? (fx ? Math.round(amount * fx) : amount);
  set('amount_home_cents', home);
  const accountId = p.account_id === undefined ? cur.account_id : p.account_id;
  const merchant = p.merchant === undefined ? cur.merchant : p.merchant;
  const payee = p.payee === undefined ? cur.payee : p.payee;
  // cambió a quién le pagó: lo que se sabía de la persona anterior ya no vale
  if (payee !== cur.payee && p.payee_person === undefined) { set('payee_person', false); if (p.payee_phone === undefined) set('payee_phone', null); }
  set('dedupe_hash', dedupeHash(home, accountId, payee ?? merchant));
  // pasó de la tarjeta de crédito a otro medio: ya no hay cuotas
  if (cur.installments_total && p.installments_total === undefined && accountId !== cur.account_id) {
    const acc = accountId ? await one<{ type: string }>(db, 'select type from accounts where id = $1 and user_id = $2', [accountId, userId]) : null;
    if (acc?.type !== 'credito') { set('installments_total', null); set('installment_n', null); }
  }
  // si se asigna categoría a un gasto por clasificar y no se pidió estado, pasa a confirmada
  if (p.category_id && p.status === undefined && cur.status === 'por_clasificar') set('status', 'confirmada');
  // cambio de tipo (gasto ↔ ingreso ↔ entre mis cuentas): se limpia lo que ya no aplica
  if (p.type && p.type !== cur.type) {
    if (p.type === 'transferencia') { if (p.payee === undefined && cur.payee) { set('payee', null); set('payee_person', false); set('payee_phone', null); } if (p.category_id === undefined) set('category_id', null); if (p.status === undefined) set('status', 'confirmada'); }
    else { if (p.to_account_id === undefined) set('to_account_id', null); if (p.status === undefined && p.type === 'gasto' && !p.category_id) set('status', 'por_clasificar'); if (p.type === 'ingreso' && p.status === undefined && cur.status === 'por_clasificar' && !p.category_id) set('status', 'confirmada'); if (p.category_id === undefined) set('category_id', null); }
    if (p.type !== 'transferencia' && cur.passthrough && p.passthrough === undefined) set('passthrough', false);
    if (p.type !== 'gasto' && cur.installments_total && p.installments_total === undefined && accountId === cur.account_id) { set('installments_total', null); set('installment_n', null); }
  }
  set('updated_at', new Date());
  vals.push(userId, id);
  await db.query(`update transactions set ${fields.join(', ')} where user_id = $${vals.length - 1} and id = $${vals.length}`, vals);
  return findTx(db, userId, id);
}

export async function deleteTx(db: Db, userId: string, id: string): Promise<boolean> {
  const r = await db.query('delete from transactions where user_id = $1 and id = $2', [userId, id]);
  return (r.rowCount ?? 0) > 0;
}

/** Confirma todas las pendientes de ese estado. Las que no tienen monto (amount_cents = 0, mensajes no entendidos) se dejan: hay que revisarlas una por una. */
export async function confirmAll(db: Db, userId: string, status: TxStatus): Promise<number> {
  const r = await db.query(`update transactions set status = 'confirmada', updated_at = now() where user_id = $1 and status = $2 and amount_cents > 0`, [userId, status]);
  return r.rowCount ?? 0;
}

export interface TxFilter {
  period?: 'hoy' | '7dias' | 'mes' | 'anio' | 'custom' | 'todo';
  from?: Ymd;
  to?: Ymd;
  type?: TxType | 'todo';
  account?: string;
  /** varias cuentas a la vez (filtro por tipo de medio, frente home) */
  accounts?: string[];
  status?: TxStatus | TxStatus[];
  q?: string;
  category?: string;
  source?: TxSource[];
  limit?: number;
  cursor?: string;
  now?: Date;
}

export interface TxListResult { items: Tx[]; rows: TxRow[]; total_cents: number; count: number; next_cursor?: string }

export function encodeCursor(occurredAt: Date, id: string): string {
  return Buffer.from(`${occurredAt.toISOString()}|${id}`).toString('base64url');
}

export function decodeCursor(c: string): { occurredAt: Date; id: string } | null {
  try {
    const [iso, id] = Buffer.from(c, 'base64url').toString().split('|');
    const d = new Date(iso);
    if (Number.isNaN(d.getTime()) || !id) return null;
    return { occurredAt: d, id };
  } catch {
    return null;
  }
}

/** Rango [from, to) en UTC para el periodo pedido, en la zona del usuario */
export function periodRange(f: TxFilter, tz: string): { from: Date | null; to: Date | null } {
  const now = f.now ?? new Date();
  const today = todayYmd(now, tz);
  switch (f.period) {
    case 'hoy': return { from: dayStart(today, tz), to: dayEnd(today, tz) };
    case '7dias': return { from: dayStart(addDays(today, -6), tz), to: dayEnd(today, tz) };
    case 'mes': { const m = monthInfo(now, tz); return { from: m.start, to: m.end }; }
    case 'anio': return { from: dayStart(`${today.slice(0, 4)}-01-01`, tz), to: dayEnd(`${today.slice(0, 4)}-12-31`, tz) };
    case 'custom': return { from: f.from ? dayStart(f.from, tz) : null, to: f.to ? dayEnd(f.to, tz) : null };
    default: return { from: f.from ? dayStart(f.from, tz) : null, to: f.to ? dayEnd(f.to, tz) : null };
  }
}

export async function listTx(db: Db, userId: string, tz: string, f: TxFilter = {}): Promise<TxListResult> {
  const where: string[] = ['t.user_id = $1'];
  const vals: unknown[] = [userId];
  const add = (sql: string, v: unknown) => { vals.push(v); where.push(sql.replace('?', `$${vals.length}`)); };
  const statuses = f.status ? (Array.isArray(f.status) ? f.status : [f.status]) : null;
  // Las "por confirmar" son pocas y la web las muestra arriba de cualquier lista: si se piden, no se filtran por periodo
  const soloPorConfirmar = statuses?.length === 1 && statuses[0] === 'por_confirmar';
  const { from, to } = soloPorConfirmar ? { from: null, to: null } : periodRange(f, tz);
  if (from) add('t.occurred_at >= ?', from);
  if (to) add('t.occurred_at < ?', to);
  if (f.type && f.type !== 'todo') add('t.type = ?', f.type);
  if (f.account) { vals.push(f.account); where.push(`(t.account_id = $${vals.length} or t.to_account_id = $${vals.length})`); }
  if (f.accounts?.length) { vals.push(f.accounts); where.push(`(t.account_id = any($${vals.length}::uuid[]) or t.to_account_id = any($${vals.length}::uuid[]))`); }
  if (statuses) add('t.status = any(?::text[])', statuses);
  else where.push(`t.status <> 'por_confirmar'`); // lo no confirmado no entra en las listas normales ni en total_cents
  if (f.category) { vals.push(f.category); where.push(`(t.category_id = $${vals.length} or c.parent_id = $${vals.length})`); }
  if (f.source) add('t.source = any(?::text[])', f.source);
  if (f.q) { vals.push(`%${f.q}%`); where.push(`(t.merchant ilike $${vals.length} or t.payee ilike $${vals.length} or t.note ilike $${vals.length} or c.name ilike $${vals.length})`); }
  const baseWhere = where.join(' and ');
  const agg = await one<{ count: number; total_cents: number }>(
    db,
    `select count(*)::int as count,
            coalesce(sum(case when t.type = 'ingreso' then t.amount_home_cents when t.type = 'gasto' then -t.amount_home_cents else 0 end), 0) as total_cents
     from transactions t left join categories c on c.id = t.category_id where ${baseWhere}`,
    vals
  );
  const limit = Math.min(Math.max(f.limit ?? 50, 1), 500);
  const pageVals = [...vals];
  let cursorSql = '';
  if (f.cursor) {
    const c = decodeCursor(f.cursor);
    if (c) {
      pageVals.push(c.occurredAt, c.id);
      cursorSql = ` and (t.occurred_at, t.id) < ($${pageVals.length - 1}, $${pageVals.length}::uuid)`;
    }
  }
  pageVals.push(limit + 1);
  const rows = await many<TxRow>(db, `${SELECT} where ${baseWhere}${cursorSql} order by t.occurred_at desc, t.id desc limit $${pageVals.length}`, pageVals);
  let next_cursor: string | undefined;
  if (rows.length > limit) {
    rows.pop();
    const last = rows[rows.length - 1];
    next_cursor = encodeCursor(last.occurred_at, last.id);
  }
  return { items: rows.map(toTx), rows, total_cents: agg!.total_cents, count: agg!.count, next_cursor };
}

/** Último movimiento registrado por WhatsApp (para correcciones y deshacer), dentro de una ventana en horas */
export async function lastWhatsappTx(db: Db, userId: string, withinHours = 2, merchantLike?: string): Promise<TxRow | null> {
  const vals: unknown[] = [userId, `${withinHours} hours`];
  let extra = '';
  if (merchantLike) { vals.push(`%${merchantLike}%`); extra = ` and (t.merchant ilike $3 or t.payee ilike $3 or t.note ilike $3 or c.name ilike $3)`; }
  return one<TxRow>(db, `${SELECT} where t.user_id = $1 and t.source like 'whatsapp%' and t.created_at >= now() - $2::interval${extra} order by t.created_at desc limit 1`, vals);
}

/** Candidatos a duplicado: mismo hash en una ventana de ±10 min alrededor de `occurredAt` */
export async function findDuplicates(db: Db, userId: string, hash: string, occurredAt: Date, type: TxType = 'gasto'): Promise<TxRow[]> {
  return many<TxRow>(
    db,
    `${SELECT} where t.user_id = $1 and t.dedupe_hash = $2 and t.type = $4 and t.status <> 'por_confirmar'
       and t.occurred_at between $3::timestamptz - interval '10 minutes' and $3::timestamptz + interval '10 minutes' order by t.occurred_at desc`,
    [userId, hash, occurredAt, type]
  );
}

export async function countByStatus(db: Db, userId: string): Promise<{ por_confirmar: number; por_clasificar: number }> {
  const r = await one<{ por_confirmar: number; por_clasificar: number }>(
    db,
    `select count(*) filter (where status = 'por_confirmar')::int as por_confirmar, count(*) filter (where status = 'por_clasificar')::int as por_clasificar from transactions where user_id = $1`,
    [userId]
  );
  return r!;
}

export interface DayAgg { day: Ymd; type: TxType; category_id: string | null; account_id: string | null; to_account_id: string | null; amount_cents: number; count: number; min_cents: number; from_investment?: boolean; passthrough?: boolean }

/** Agregado por día local, tipo, categoría y cuenta entre [from, to). Entran las confirmadas y las "por clasificar"
 *  (ya son gasto, solo les falta categoría); las "por confirmar" no cuentan hasta que el usuario las confirme. */
/** Destino que usan los agregados cuando una transferencia fue a una inversión (no es una cuenta) */
export const INVESTMENT_DEST = '00000000-0000-4000-8000-00000000001a';
export const DEST_SQL = `coalesce(t.to_account_id, (select '${INVESTMENT_DEST}'::uuid from investment_moves im where im.tx_id = t.id and im.type = 'aporte'))`;
/** ¿Esa transferencia fue ahorro? Cuentas "para guardar" e inversiones. */
export function isSavingDest(accounts: { id: string; kind: string }[], destId: string | null | undefined): boolean {
  return destId === INVESTMENT_DEST || accounts.find((a) => a.id === destId)?.kind === 'guardar';
}

/** Cuánto cambia el ahorro con ese movimiento: + si la plata entra a sus ahorros, − si sale (retiro o pago directo desde la cuenta), 0 si solo cambia de una cuenta de ahorro a otra.
 *  La misma regla está en SQL en `monthTotals` (db/reportes.ts). */
export function savingDelta(all: { id: string; kind: string; is_cts?: boolean }[], t: { type: TxType; account_id: string | null; to_account_id: string | null; amount_cents: number; from_investment?: boolean; passthrough?: boolean }): number {
  if (t.type === 'ingreso' || t.passthrough) return 0;
  const accounts = all.filter((a) => !a.is_cts); // la CTS no está en Ahorrado: pasar plata de la CTS a otra cuenta no es ahorrar ni gastar lo ahorrado
  const sale = !!t.from_investment || accounts.find((a) => a.id === t.account_id)?.kind === 'guardar';
  if (t.type === 'gasto') return sale ? -t.amount_cents : 0;
  const entra = isSavingDest(accounts, t.to_account_id);
  return entra === sale ? 0 : entra ? t.amount_cents : -t.amount_cents;
}

export async function aggregateByDay(db: Db, userId: string, tz: string, from: Date, to: Date): Promise<DayAgg[]> {
  return many<DayAgg>(
    db,
    `select to_char(t.occurred_at at time zone $4, 'YYYY-MM-DD') as day, t.type, t.category_id, t.account_id, ${DEST_SQL} as to_account_id,
            sum(t.amount_home_cents) as amount_cents, count(*)::int as count, min(t.amount_home_cents) as min_cents,
            exists (select 1 from investment_moves im where im.tx_id = t.id and im.type = 'retiro') as from_investment, t.passthrough
     from transactions t where t.user_id = $1 and t.status in ('confirmada', 'por_clasificar') and t.occurred_at >= $2 and t.occurred_at < $3
     group by 1,2,3,4,5,9,10 order by 1`,
    [userId, from, to, tz]
  );
}

/** Movimientos individuales que ya cuentan (confirmadas y por clasificar), para hormiga, línea del día y listas, entre [from, to) */
export async function listConfirmedRows(db: Db, userId: string, from: Date, to: Date): Promise<TxRow[]> {
  return many<TxRow>(db, `${SELECT} where t.user_id = $1 and t.status in ('confirmada', 'por_clasificar') and t.occurred_at >= $2 and t.occurred_at < $3 order by t.occurred_at desc`, [userId, from, to]);
}

export async function wasWaMessageProcessed(db: Db, waMessageId: string): Promise<boolean> {
  const r = await one<{ n: number }>(db, `select count(*)::int as n from wa_messages where wa_id = $1 and direction = 'in'`, [waMessageId]);
  return (r?.n ?? 0) > 0;
}

/** Plata de paso que todavía tiene en sus cuentas (lo que entró menos lo que salió en los últimos `days` días); nunca negativa */
export async function passthroughHeld(db: Db, userId: string, now: Date, days = 60): Promise<number> {
  const r = await one<{ n: number }>(db, `select coalesce(sum(case when to_account_id is not null then amount_home_cents else -amount_home_cents end), 0) as n from transactions
    where user_id = $1 and passthrough and status <> 'por_confirmar' and occurred_at > $2::timestamptz - ($3 || ' days')::interval`, [userId, now, String(days)]);
  return Math.max(0, Number(r?.n ?? 0));
}
