import type { Db } from './pool.js';
import { many, one } from './pool.js';
import type { AccountType, Commitment, CommitmentView, Frequency } from '../types.js';
import { addDays, daysInMonth, monthFirstDay, monthOf, weekMonday, weekdayOf, type Ymd } from '../dates.js';

const COLS = `c.id, c.user_id, c.name, c.emoji, c.amount_cents, c.currency, c.category_id, c.account_id, c.frequency, c.due_day, c.due_weekday,
  c.due_date::text as due_date, c.remaining, c.is_active`;

interface CRow extends Commitment { cat_name: string | null; cat_emoji: string | null; cat_parent: string | null; acc_name: string | null; acc_bank: string | null; acc_type: string | null }

const SELECT = `select ${COLS}, k.name as cat_name, k.emoji as cat_emoji, p.name as cat_parent, a.name as acc_name, a.bank as acc_bank, a.type as acc_type
  from commitments c left join categories k on k.id = c.category_id left join categories p on p.id = k.parent_id left join accounts a on a.id = c.account_id`;

export async function listCommitments(db: Db, userId: string, includeInactive = false): Promise<Commitment[]> {
  return many<Commitment>(db, `${SELECT} where c.user_id = $1 ${includeInactive ? '' : 'and c.is_active'} order by c.created_at`, [userId]);
}

export async function findCommitment(db: Db, userId: string, id: string): Promise<Commitment | null> {
  return one<Commitment>(db, `${SELECT} where c.user_id = $1 and c.id = $2`, [userId, id]);
}

export interface NewCommitment {
  name: string; emoji?: string; amount_cents: number; currency?: string; category_id?: string | null; account_id?: string | null;
  frequency: Frequency; due_day?: number | null; due_weekday?: number | null; due_date?: Ymd | null; remaining?: number | null;
}

export async function createCommitment(db: Db, userId: string, c: NewCommitment): Promise<Commitment> {
  const r = await one<{ id: string }>(
    db,
    `insert into commitments (user_id, name, emoji, amount_cents, currency, category_id, account_id, frequency, due_day, due_weekday, due_date, remaining)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) returning id`,
    [userId, c.name, c.emoji ?? '📌', c.amount_cents, c.currency ?? 'PEN', c.category_id ?? null, c.account_id ?? null, c.frequency, c.due_day ?? null, c.due_weekday ?? null, c.due_date ?? null, c.remaining ?? null]
  );
  return (await findCommitment(db, userId, r!.id))!;
}

export type CommitmentPatch = Partial<NewCommitment> & { is_active?: boolean };

export async function updateCommitment(db: Db, userId: string, id: string, p: CommitmentPatch): Promise<Commitment | null> {
  const fields: string[] = [];
  const vals: unknown[] = [];
  const keys: (keyof CommitmentPatch)[] = ['name', 'emoji', 'amount_cents', 'currency', 'category_id', 'account_id', 'frequency', 'due_day', 'due_weekday', 'due_date', 'remaining', 'is_active'];
  for (const k of keys) if (p[k] !== undefined) { vals.push(p[k]); fields.push(`${k} = $${vals.length}`); }
  if (!fields.length) return findCommitment(db, userId, id);
  vals.push(userId, id);
  await db.query(`update commitments set ${fields.join(', ')} where user_id = $${vals.length - 1} and id = $${vals.length}`, vals);
  return findCommitment(db, userId, id);
}

/** Fecha de vencimiento de un compromiso mensual en un mes dado (día recortado al último del mes) */
export function monthlyDue(month: string, dueDay: number): Ymd {
  const d = Math.min(Math.max(1, dueDay), daysInMonth(month));
  return `${month.slice(0, 7)}-${String(d).padStart(2, '0')}`;
}

/** Periodo que cubre una ocurrencia: mes (mensual), lunes (semanal) o la fecha (único) */
export function periodOf(c: Pick<Commitment, 'frequency'>, due: Ymd): Ymd {
  if (c.frequency === 'mensual') return monthFirstDay(monthOf(due));
  if (c.frequency === 'semanal') return weekMonday(due);
  return due;
}

/** Ocurrencias de un compromiso entre [from, to] inclusive */
export function occurrences(c: Commitment, from: Ymd, to: Ymd): Ymd[] {
  const out: Ymd[] = [];
  if (c.frequency === 'unico') {
    if (c.due_date && c.due_date >= from && c.due_date <= to) out.push(c.due_date);
    return out;
  }
  if (c.frequency === 'mensual') {
    let m = monthOf(from);
    while (monthFirstDay(m) <= to) {
      const d = monthlyDue(m, c.due_day ?? 1);
      if (d >= from && d <= to) out.push(d);
      const [y, mm] = m.split('-').map(Number);
      m = `${mm === 12 ? y + 1 : y}-${String(mm === 12 ? 1 : mm + 1).padStart(2, '0')}`;
    }
    return out;
  }
  // semanal
  let d = from;
  while (d <= to) {
    if (weekdayOf(d) === (c.due_weekday ?? 1)) out.push(d);
    d = addDays(d, 1);
  }
  return out;
}

export interface Occurrence extends CommitmentView { period: Ymd }

/** Ocurrencias de todos los compromisos activos del usuario entre [from, to], con `paid` según commitment_payments */
export async function commitmentOccurrences(db: Db, userId: string, from: Ymd, to: Ymd): Promise<Occurrence[]> {
  const rows = await many<CRow>(db, `${SELECT} where c.user_id = $1 and c.is_active order by c.created_at`, [userId]);
  const paid = await many<{ commitment_id: string; period: string }>(
    db,
    `select commitment_id, period::text as period from commitment_payments where commitment_id = any($1::uuid[])`,
    [rows.map((r) => r.id)]
  );
  const paidSet = new Set(paid.map((p) => `${p.commitment_id}|${p.period}`));
  const out: Occurrence[] = [];
  for (const r of rows) {
    const { cat_name, cat_emoji, cat_parent, acc_name, acc_bank, acc_type, ...c } = r;
    for (const due of occurrences(c, from, to)) {
      const period = periodOf(c, due);
      out.push({
        ...c,
        next_due: due,
        period,
        paid: paidSet.has(`${c.id}|${period}`),
        category: c.category_id ? { id: c.category_id, name: cat_name!, emoji: cat_emoji!, ...(cat_parent ? { parent_name: cat_parent } : {}) } : null,
        account: c.account_id ? { id: c.account_id, name: acc_name!, bank: acc_bank, type: acc_type as AccountType } : null
      });
    }
  }
  out.sort((a, b) => (a.next_due < b.next_due ? -1 : a.next_due > b.next_due ? 1 : 0));
  return out;
}

export async function payCommitment(db: Db, userId: string, id: string, period: Ymd, transactionId: string | null): Promise<boolean> {
  const c = await findCommitment(db, userId, id);
  if (!c) return false;
  await db.query(
    `insert into commitment_payments (commitment_id, period, transaction_id) values ($1, $2::date, $3)
     on conflict (commitment_id, period) do update set transaction_id = coalesce(excluded.transaction_id, commitment_payments.transaction_id), paid_at = now()`,
    [id, period, transactionId]
  );
  if (c.remaining !== null && c.remaining > 0) {
    await db.query(`update commitments set remaining = remaining - 1, is_active = (remaining - 1 > 0) where id = $1`, [id]);
  }
  return true;
}
