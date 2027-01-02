import type { Db } from './pool.js';
import { many, one } from './pool.js';
import type { AccountType, Commitment, CommitmentView, Frequency } from '../types.js';
import { monthLabel, addDays, daysInMonth, monthFirstDay, monthOf, weekMonday, weekdayOf, type Ymd } from '../dates.js';

const COLS = `c.id, c.user_id, c.name, c.emoji, c.amount_cents, c.currency, c.category_id, c.account_id, c.frequency, c.due_day, c.due_weekday,
  c.due_date::text as due_date, c.remaining, c.is_active, c.paused_at::text as paused_at, c.created_at::date::text as created_on`;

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

/** Toda tarjeta con día de pago tiene su compromiso "Pago <tarjeta>" (monto 0: vale lo que vence del corte cerrado). Si el usuario lo borró o lo pausó, no se vuelve a crear. */
export async function ensureCardPayment(db: Db, userId: string, accountId: string): Promise<void> {
  await db.query(
    `insert into commitments (user_id, name, emoji, amount_cents, currency, account_id, frequency, due_day)
     select a.user_id, left('Pago ' || a.name, 60), '💳', 0, 'PEN', a.id, 'mensual', a.credit_pay_day from accounts a
     where a.user_id = $1 and a.id = $2 and a.type = 'credito' and a.is_active and a.credit_pay_day is not null
       and not exists (select 1 from commitments c where c.account_id = a.id and c.amount_cents = 0)`,
    [userId, accountId]
  );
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

/** Periodo que cubre una ocurrencia: mes (mensual), lunes (semanal) o la fecha (único y anual) */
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
  if (c.frequency === 'anual') {
    if (!c.due_date) return out;
    for (let y = Number(from.slice(0, 4)); y <= Number(to.slice(0, 4)); y++) {
      const d = monthlyDue(`${y}-${c.due_date.slice(5, 7)}`, Number(c.due_date.slice(8, 10))); // 29 feb cae 28 en años normales
      if (d >= from && d <= to && d >= c.due_date) out.push(d);
    }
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

export interface Occurrence extends CommitmentView {
  period: Ymd;
  /** el monto de este periodo viene de una excepción "solo este" (commitment_overrides) */
  overridden?: boolean;
  /** monto base del compromiso cuando hay excepción */
  base_amount_cents?: number;
}

// ---------- excepciones por periodo y pausa (frente calendario, R7.3) ----------

export interface CommitmentOverride { commitment_id: string; period: Ymd; amount_cents: number | null; skipped: boolean; note: string | null }

export async function overridesFor(db: Db, commitmentIds: string[]): Promise<Map<string, CommitmentOverride>> {
  if (!commitmentIds.length) return new Map();
  const rows = await many<CommitmentOverride>(db, `select commitment_id, period::text as period, amount_cents, skipped, note from commitment_overrides where commitment_id = any($1::uuid[])`, [commitmentIds]);
  return new Map(rows.map((r) => [`${r.commitment_id}|${r.period}`, r]));
}

export async function setCommitmentOverride(db: Db, commitmentId: string, period: Ymd, o: { amount_cents?: number | null; skipped?: boolean; note?: string | null }): Promise<void> {
  await db.query(
    `insert into commitment_overrides (commitment_id, period, amount_cents, skipped, note) values ($1, $2::date, $3, $4, $5)
     on conflict (commitment_id, period) do update set amount_cents = coalesce(excluded.amount_cents, commitment_overrides.amount_cents), skipped = excluded.skipped or commitment_overrides.skipped, note = coalesce(excluded.note, commitment_overrides.note), created_at = now()`,
    [commitmentId, period, o.amount_cents ?? null, o.skipped ?? false, o.note ?? null]
  );
}

export async function clearCommitmentOverrides(db: Db, commitmentId: string, opts: { onlySkipped?: boolean; period?: Ymd } = {}): Promise<void> {
  if (opts.period) { await db.query(`delete from commitment_overrides where commitment_id = $1 and period = $2::date`, [commitmentId, opts.period]); return; }
  if (opts.onlySkipped) { await db.query(`update commitment_overrides set skipped = false where commitment_id = $1`, [commitmentId]); return; }
  await db.query(`delete from commitment_overrides where commitment_id = $1`, [commitmentId]);
}

export type ChangeScope = 'solo_este' | 'siguientes' | 'todos';

export interface CommitmentChange { amount_cents?: number; name?: string; emoji?: string; category_id?: string | null; account_id?: string | null; due_day?: number | null; due_weekday?: number | null; due_date?: Ymd | null }

/**
 * Edita un compromiso con alcance (R7.3):
 *  · solo_este: el monto nuevo vale solo para `period` (excepción); nombre/emoji/categoría/cuenta siempre son del compromiso.
 *  · siguientes: cambia la base desde `period`; los periodos anteriores sin pagar (ventana de 62 días) conservan el monto viejo como excepción.
 *  · todos: cambia la base y borra las excepciones de monto.
 * Los cambios de fecha "solo este" no van aquí: se hacen con posponer (commitment_postpones).
 */
export async function applyCommitmentChange(db: Db, userId: string, id: string, change: CommitmentChange, scope: ChangeScope, period: Ymd): Promise<Commitment | null> {
  const c = await findCommitment(db, userId, id);
  if (!c) return null;
  const { amount_cents, ...rest } = change;
  const basePatch: CommitmentPatch = { ...rest };
  if (scope === 'solo_este') {
    if (amount_cents !== undefined) await setCommitmentOverride(db, c.id, periodOf(c, period), { amount_cents });
    return updateCommitment(db, userId, id, basePatch);
  }
  if (amount_cents !== undefined) {
    basePatch.amount_cents = amount_cents;
    if (scope === 'todos') {
      await db.query(`delete from commitment_overrides where commitment_id = $1 and not skipped`, [c.id]);
      await db.query(`update commitment_overrides set amount_cents = null where commitment_id = $1`, [c.id]);
    } else if (c.frequency !== 'unico') {
      // los periodos anteriores sin pagar conservan el monto viejo
      const from = addDays(period, -62);
      const paid = new Set((await many<{ period: string }>(db, `select period::text as period from commitment_payments where commitment_id = $1`, [c.id])).map((r) => r.period));
      const existing = await overridesFor(db, [c.id]);
      for (const due of occurrences(c, from, addDays(period, -1))) {
        const p = periodOf(c, due);
        if (p >= periodOf(c, period) || paid.has(p) || existing.get(`${c.id}|${p}`)?.amount_cents != null) continue;
        await setCommitmentOverride(db, c.id, p, { amount_cents: c.amount_cents, note: 'monto anterior' });
      }
    }
  }
  return updateCommitment(db, userId, id, basePatch);
}

/** Pausa: `solo_este` salta el periodo dado; `desde_ahora` deja el compromiso en pausa hasta reanudarlo */
export async function pauseCommitment(db: Db, userId: string, id: string, scope: 'solo_este' | 'desde_ahora', period: Ymd): Promise<Commitment | null> {
  const c = await findCommitment(db, userId, id);
  if (!c) return null;
  if (scope === 'solo_este') { await setCommitmentOverride(db, c.id, periodOf(c, period), { skipped: true }); return c; }
  await db.query(`update commitments set paused_at = now() where user_id = $1 and id = $2`, [userId, id]);
  return findCommitment(db, userId, id);
}

export async function resumeCommitment(db: Db, userId: string, id: string): Promise<Commitment | null> {
  await db.query(`update commitments set paused_at = null where user_id = $1 and id = $2`, [userId, id]);
  return findCommitment(db, userId, id);
}

/** Ocurrencias de todos los compromisos activos (y no pausados) del usuario entre [from, to], con `paid` según commitment_payments
 *  y las excepciones por periodo aplicadas (monto distinto; los periodos saltados no salen). */
export async function commitmentOccurrences(db: Db, userId: string, from: Ymd, to: Ymd): Promise<Occurrence[]> {
  const rows = await many<CRow>(db, `${SELECT} where c.user_id = $1 and c.is_active and c.paused_at is null order by c.created_at`, [userId]);
  const ids = rows.map((r) => r.id);
  const [paid, ov] = await Promise.all([
    many<{ commitment_id: string; period: string }>(db, `select commitment_id, period::text as period from commitment_payments where commitment_id = any($1::uuid[])`, [ids]),
    overridesFor(db, ids)
  ]);
  const paidSet = new Set(paid.map((p) => `${p.commitment_id}|${p.period}`));
  const out: Occurrence[] = [];
  for (const r of rows) {
    const { cat_name, cat_emoji, cat_parent, acc_name, acc_bank, acc_type, ...c } = r;
    for (const due of occurrences(c, from, to)) {
      const period = periodOf(c, due);
      const o = ov.get(`${c.id}|${period}`);
      if (o?.skipped) continue;
      const amount = o?.amount_cents != null ? Number(o.amount_cents) : c.amount_cents;
      out.push({
        ...c,
        amount_cents: amount,
        next_due: due,
        period,
        paid: paidSet.has(`${c.id}|${period}`),
        ...(o?.amount_cents != null ? { overridden: true, base_amount_cents: c.amount_cents } : {}),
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

// ---------- recurrentes y suscripciones (R7.4) ----------

/** Equivalente mensual y estimado anual de un compromiso según su frecuencia (único: 0 al mes, el monto en el año si cae dentro) */
export function recurringEstimate(c: Pick<Commitment, 'frequency' | 'amount_cents' | 'remaining'>): { monthly_cents: number; yearly_cents: number } {
  if (c.frequency === 'mensual') {
    const n = c.remaining != null && c.remaining > 0 ? Math.min(12, c.remaining) : 12;
    return { monthly_cents: c.amount_cents, yearly_cents: c.amount_cents * n };
  }
  if (c.frequency === 'semanal') {
    const n = c.remaining != null && c.remaining > 0 ? Math.min(52, c.remaining) : 52;
    return { monthly_cents: Math.ceil((c.amount_cents * 52) / 12), yearly_cents: c.amount_cents * n };
  }
  return { monthly_cents: 0, yearly_cents: c.amount_cents };
}

export interface RecurringCommitment extends Commitment {
  category: { id: string; name: string; emoji: string; parent_name?: string } | null;
  account: { id: string; name: string; bank: string | null; type: AccountType } | null;
  paused: boolean;
  monthly_cents: number;
  yearly_cents: number;
  next_due: Ymd | null;        // próxima ocurrencia desde hoy (null en pausa)
  schedule: string;            // "cada 17", "cada lunes", "el 12 mar"
  is_subscription: boolean;    // categoría Suscripciones
}

const WEEKDAYS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];

/** Compromisos recurrentes (mensuales y semanales) activos, en pausa incluidos, con su estimado anual; ordenados por monto mensual */
export async function recurringCommitments(db: Db, userId: string, today: Ymd): Promise<RecurringCommitment[]> {
  const rows = await many<CRow>(db, `${SELECT} where c.user_id = $1 and c.is_active and c.frequency <> 'unico' order by c.amount_cents desc, c.created_at`, [userId]);
  return rows.map((r) => {
    const { cat_name, cat_emoji, cat_parent, acc_name, acc_bank, acc_type, ...c } = r;
    const est = recurringEstimate(c);
    const paused = !!c.paused_at;
    const next = paused ? null : occurrences(c, today, addDays(today, c.frequency === 'anual' ? 366 : 40))[0] ?? null;
    const schedule = c.frequency === 'mensual' ? `cada ${c.due_day ?? 1}` : c.frequency === 'anual' ? `cada año, el ${Number(c.due_date?.slice(8, 10) ?? 1)} de ${monthLabel(c.due_date?.slice(0, 7) ?? today.slice(0, 7)).split(' ')[0]!.toLowerCase()}` : `cada ${WEEKDAYS[c.due_weekday ?? 1]}`;
    const isSub = /suscrip/i.test(cat_name ?? '') || /suscrip/i.test(cat_parent ?? '');
    return {
      ...c, paused, ...est, next_due: next, schedule, is_subscription: isSub,
      category: c.category_id ? { id: c.category_id, name: cat_name!, emoji: cat_emoji!, ...(cat_parent ? { parent_name: cat_parent } : {}) } : null,
      account: c.account_id ? { id: c.account_id, name: acc_name!, bank: acc_bank, type: acc_type as AccountType } : null
    };
  });
}
