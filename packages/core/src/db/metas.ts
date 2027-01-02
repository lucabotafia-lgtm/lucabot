// Módulo metas: acceso a datos de metas (ritmo y aportes), préstamos, sinceramiento de tarjetas y posposiciones del calendario.
import type { Db } from './pool.js';
import { many, one } from './pool.js';
import type { Goal } from '../types.js';
import type { Ymd } from '../dates.js';

// ---------- metas ----------
export type GoalRhythm = 'diario' | 'semanal' | 'mensual';
export type GoalStatus = 'activa' | 'pausada' | 'completada';

export interface GoalExt extends Goal {
  rhythm: GoalRhythm;
  period_cents: number;
  status: GoalStatus;
  completed_at: string | null;
  created_at: string;
}

// metas creadas antes del módulo (solo monthly_cents, ritmo mensual): su aporte por periodo es el mensual
const GOAL_COLS = `id, user_id, name, emoji, target_cents, saved_cents, deadline::text as deadline, priority, monthly_cents, account_id, is_active,
  rhythm, (case when period_cents > 0 then period_cents when rhythm = 'mensual' then monthly_cents else 0 end) as period_cents, status, completed_at::text as completed_at, created_at::text as created_at`;

export async function listGoalsExt(db: Db, userId: string, includeAll = true): Promise<GoalExt[]> {
  return many<GoalExt>(db, `select ${GOAL_COLS} from goals where user_id = $1 ${includeAll ? '' : "and status = 'activa'"} order by (status = 'completada'), priority, created_at`, [userId]);
}

export async function findGoalExt(db: Db, userId: string, id: string): Promise<GoalExt | null> {
  return one<GoalExt>(db, `select ${GOAL_COLS} from goals where user_id = $1 and id = $2`, [userId, id]);
}

/** Equivalente mensual de un aporte por periodo (lo que se descuenta del Libre en un mes típico) */
export function monthlyEquivalent(rhythm: GoalRhythm, periodCents: number): number {
  if (rhythm === 'diario') return periodCents * 30;
  if (rhythm === 'semanal') return Math.ceil(periodCents * 52 / 12);
  return periodCents;
}

export interface NewGoalExt {
  name: string; emoji?: string; target_cents: number; saved_cents?: number; deadline?: Ymd | null; priority?: number;
  rhythm?: GoalRhythm; period_cents?: number; account_id?: string | null;
}

export async function createGoalExt(db: Db, userId: string, g: NewGoalExt): Promise<GoalExt> {
  const rhythm = g.rhythm ?? 'mensual';
  const period = g.period_cents ?? 0;
  const r = await one<{ id: string }>(
    db,
    `insert into goals (user_id, name, emoji, target_cents, saved_cents, deadline, priority, monthly_cents, account_id, rhythm, period_cents, status)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'activa') returning id`,
    [userId, g.name, g.emoji ?? '🎯', g.target_cents, g.saved_cents ?? 0, g.deadline ?? null, g.priority ?? 1, monthlyEquivalent(rhythm, period), g.account_id ?? null, rhythm, period]
  );
  return (await findGoalExt(db, userId, r!.id))!;
}

export type GoalExtPatch = Partial<NewGoalExt> & { status?: GoalStatus };

export async function updateGoalExt(db: Db, userId: string, id: string, p: GoalExtPatch): Promise<GoalExt | null> {
  const cur = await findGoalExt(db, userId, id);
  if (!cur) return null;
  const fields: string[] = [];
  const vals: unknown[] = [];
  const set = (k: string, v: unknown) => { vals.push(v); fields.push(`${k} = $${vals.length}`); };
  const keys: (keyof NewGoalExt)[] = ['name', 'emoji', 'target_cents', 'saved_cents', 'deadline', 'priority', 'rhythm', 'period_cents', 'account_id'];
  for (const k of keys) if (p[k] !== undefined) set(k, p[k]);
  const rhythm = p.rhythm ?? cur.rhythm;
  const period = p.period_cents ?? cur.period_cents;
  if (p.rhythm !== undefined || p.period_cents !== undefined) set('monthly_cents', monthlyEquivalent(rhythm, period));
  if (p.status !== undefined) {
    set('status', p.status);
    set('is_active', p.status === 'activa');
    set('completed_at', p.status === 'completada' ? new Date() : null);
  }
  set('updated_at', new Date());
  vals.push(userId, id);
  await db.query(`update goals set ${fields.join(', ')} where user_id = $${vals.length - 1} and id = $${vals.length}`, vals);
  return findGoalExt(db, userId, id);
}

export interface GoalContribution { id: string; goal_id: string; user_id: string; amount_cents: number; period: Ymd; transaction_id: string | null; skipped: boolean; created_at: string }

const CONTRIB_COLS = 'id, goal_id, user_id, amount_cents, period::text as period, transaction_id, skipped, created_at::text as created_at';

/** Registra un aporte (o un salto con skipped=true y monto 0) y actualiza saved_cents de la meta */
export async function addGoalContribution(db: Db, userId: string, goalId: string, c: { amount_cents: number; period: Ymd; transaction_id?: string | null; skipped?: boolean }): Promise<GoalContribution> {
  const r = await one<GoalContribution>(
    db,
    `insert into goal_contributions (goal_id, user_id, amount_cents, period, transaction_id, skipped) values ($1,$2,$3,$4::date,$5,$6) returning ${CONTRIB_COLS}`,
    [goalId, userId, c.amount_cents, c.period, c.transaction_id ?? null, c.skipped ?? false]
  );
  if (c.amount_cents > 0) await db.query('update goals set saved_cents = saved_cents + $1, updated_at = now() where id = $2 and user_id = $3', [c.amount_cents, goalId, userId]);
  return r!;
}

export async function listGoalContributions(db: Db, userId: string, goalId: string, limit = 50): Promise<GoalContribution[]> {
  return many<GoalContribution>(db, `select ${CONTRIB_COLS} from goal_contributions where user_id = $1 and goal_id = $2 order by created_at desc limit $3`, [userId, goalId, limit]);
}

/** Aportes y saltos de todas las metas del usuario con periodo dentro de [from, to] */
export async function goalContributionsBetween(db: Db, userId: string, from: Ymd, to: Ymd): Promise<GoalContribution[]> {
  return many<GoalContribution>(db, `select ${CONTRIB_COLS} from goal_contributions where user_id = $1 and period >= $2::date and period <= $3::date`, [userId, from, to]);
}

// ---------- préstamos ----------
export type LoanDirection = 'me_deben' | 'debo';
export type LoanStatus = 'activo' | 'saldado';

export interface Loan {
  id: string; user_id: string; person: string; direction: LoanDirection; amount_cents: number; paid_cents: number;
  loan_date: Ymd; due_date: Ymd | null; note: string | null; installments: number | null; status: LoanStatus;
  account_id: string | null; transaction_id: string | null; settled_at: string | null; created_at: string;
  /** si viene de una tarjeta adicional "me lo devuelve" (compartidos): id del space_loan y etiqueta del espacio */
  space_loan_id: string | null; space_name: string | null; space_emoji: string | null;
}
export interface LoanPayment { id: string; loan_id: string; amount_cents: number; paid_at: string; transaction_id: string | null; note: string | null }

const LOAN_COLS = `l.id, l.user_id, l.person, l.direction, l.amount_cents, l.paid_cents, l.loan_date::text as loan_date, l.due_date::text as due_date, l.note, l.installments, l.status,
  l.account_id, l.transaction_id, l.settled_at::text as settled_at, l.created_at::text as created_at, l.space_loan_id, s.name as space_name, s.emoji as space_emoji`;
const LOAN_FROM = `loans l left join space_loans sl on sl.id = l.space_loan_id left join spaces s on s.id = sl.space_id`;

export async function listLoans(db: Db, userId: string, f: { direction?: LoanDirection; person?: string; status?: LoanStatus } = {}): Promise<Loan[]> {
  const where = ['l.user_id = $1'];
  const vals: unknown[] = [userId];
  if (f.direction) { vals.push(f.direction); where.push(`l.direction = $${vals.length}`); }
  if (f.status) { vals.push(f.status); where.push(`l.status = $${vals.length}`); }
  const rows = await many<Loan>(db, `select ${LOAN_COLS} from ${LOAN_FROM} where ${where.join(' and ')} order by (l.status = 'saldado'), coalesce(l.due_date, l.loan_date), l.created_at`, vals);
  // la persona se compara sin mayúsculas ni tildes ("Álvaro" = "alvaro")
  return f.person ? rows.filter((r) => normPerson(r.person) === normPerson(f.person!)) : rows;
}

export function normPerson(s: string): string {
  return s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
}

export async function findLoan(db: Db, userId: string, id: string): Promise<Loan | null> {
  return one<Loan>(db, `select ${LOAN_COLS} from ${LOAN_FROM} where l.user_id = $1 and l.id = $2`, [userId, id]);
}

export interface NewLoan { person: string; direction: LoanDirection; amount_cents: number; loan_date: Ymd; due_date?: Ymd | null; note?: string | null; installments?: number | null; account_id?: string | null; transaction_id?: string | null }

export async function createLoan(db: Db, userId: string, l: NewLoan): Promise<Loan> {
  const r = await one<{ id: string }>(
    db,
    `insert into loans (user_id, person, direction, amount_cents, loan_date, due_date, note, installments, account_id, transaction_id)
     values ($1,$2,$3,$4,$5::date,$6,$7,$8,$9,$10) returning id`,
    [userId, l.person.trim(), l.direction, l.amount_cents, l.loan_date, l.due_date ?? null, l.note ?? null, l.installments ?? null, l.account_id ?? null, l.transaction_id ?? null]
  );
  return (await findLoan(db, userId, r!.id))!;
}

/** Registra un pago parcial o total; si cubre el saldo, marca el préstamo como saldado */
export async function addLoanPayment(db: Db, userId: string, loanId: string, p: { amount_cents: number; transaction_id?: string | null; note?: string | null; paid_at?: Date }): Promise<{ payment: LoanPayment; loan: Loan } | null> {
  const loan = await findLoan(db, userId, loanId);
  if (!loan) return null;
  const payment = await one<LoanPayment>(
    db,
    `insert into loan_payments (loan_id, amount_cents, transaction_id, note, paid_at) values ($1,$2,$3,$4,coalesce($5::timestamptz, now()))
     returning id, loan_id, amount_cents, paid_at::text as paid_at, transaction_id, note`,
    [loanId, p.amount_cents, p.transaction_id ?? null, p.note ?? null, p.paid_at ?? null]
  );
  const paid = loan.paid_cents + p.amount_cents;
  const settled = paid >= loan.amount_cents;
  await db.query(`update loans set paid_cents = $1, status = $2, settled_at = case when $2 = 'saldado' then now() else settled_at end where id = $3`, [paid, settled ? 'saldado' : 'activo', loanId]);
  if (loan.space_loan_id) await mirrorToSpaceLoan(db, loan.space_loan_id, paid, settled);
  return { payment: payment!, loan: (await findLoan(db, userId, loanId))! };
}

export async function settleLoan(db: Db, userId: string, loanId: string): Promise<Loan | null> {
  await db.query(`update loans set status = 'saldado', settled_at = now(), paid_cents = amount_cents where user_id = $1 and id = $2`, [userId, loanId]);
  const l = await findLoan(db, userId, loanId);
  if (l?.space_loan_id) await mirrorToSpaceLoan(db, l.space_loan_id, l.amount_cents, true);
  return l;
}

/** Un préstamo espejo de compartidos (space_loan_id) replica su pago o saldado en space_loans */
async function mirrorToSpaceLoan(db: Db, spaceLoanId: string, paidCents: number, settled: boolean): Promise<void> {
  await db.query(`update space_loans set paid_cents = least(amount_cents, $2), status = $3 where id = $1`, [spaceLoanId, paidCents, settled ? 'pagado' : 'pendiente']);
}

export async function listLoanPayments(db: Db, loanId: string): Promise<LoanPayment[]> {
  return many<LoanPayment>(db, `select id, loan_id, amount_cents, paid_at::text as paid_at, transaction_id, note from loan_payments where loan_id = $1 order by paid_at desc`, [loanId]);
}

// ---------- tarjetas: sinceramiento ----------
export interface CardReconciliation { id: string; user_id: string; account_id: string; statement_cents: number; computed_cents: number; diff_cents: number; reason: string | null; transaction_id: string | null; created_at: string }

export async function addCardReconciliation(db: Db, userId: string, r: { account_id: string; statement_cents: number; computed_cents: number; reason?: string | null; transaction_id?: string | null }): Promise<CardReconciliation> {
  const row = await one<CardReconciliation>(
    db,
    `insert into card_reconciliations (user_id, account_id, statement_cents, computed_cents, diff_cents, reason, transaction_id) values ($1,$2,$3,$4,$5,$6,$7)
     returning id, user_id, account_id, statement_cents, computed_cents, diff_cents, reason, transaction_id, created_at::text as created_at`,
    [userId, r.account_id, r.statement_cents, r.computed_cents, r.statement_cents - r.computed_cents, r.reason ?? null, r.transaction_id ?? null]
  );
  return row!;
}

export async function lastCardReconciliation(db: Db, userId: string, accountId: string): Promise<CardReconciliation | null> {
  return one<CardReconciliation>(db, `select id, user_id, account_id, statement_cents, computed_cents, diff_cents, reason, transaction_id, created_at::text as created_at from card_reconciliations where user_id = $1 and account_id = $2 order by created_at desc limit 1`, [userId, accountId]);
}

// ---------- calendario: posponer ----------
export async function postponeCommitment(db: Db, commitmentId: string, period: Ymd, until: Ymd): Promise<void> {
  await db.query(
    `insert into commitment_postpones (commitment_id, period, until_date) values ($1, $2::date, $3::date)
     on conflict (commitment_id, period) do update set until_date = excluded.until_date, created_at = now()`,
    [commitmentId, period, until]
  );
}

/** Mapa "commitment_id|period" → fecha pospuesta, para los compromisos dados */
export async function postponesFor(db: Db, commitmentIds: string[]): Promise<Map<string, Ymd>> {
  if (!commitmentIds.length) return new Map();
  const rows = await many<{ commitment_id: string; period: string; until_date: string }>(db, `select commitment_id, period::text as period, until_date::text as until_date from commitment_postpones where commitment_id = any($1::uuid[])`, [commitmentIds]);
  return new Map(rows.map((r) => [`${r.commitment_id}|${r.period}`, r.until_date]));
}

// ---------- tarjetas: movimientos de una cuenta de crédito ----------
export interface CardTxRow {
  id: string; type: 'gasto' | 'ingreso' | 'transferencia'; amount_home_cents: number; account_id: string | null; to_account_id: string | null;
  category_id: string | null; merchant: string | null; note: string | null; occurred_at: Date; installments_total: number | null; installment_n: number | null; person_tag: string | null; historial?: boolean;
}

/** Todo lo que pasó por una tarjeta (consumos, pagos recibidos y ajustes), confirmados o por clasificar, más antiguo primero */
export async function cardTransactions(db: Db, userId: string, accountId: string): Promise<CardTxRow[]> {
  return many<CardTxRow>(
    db,
    `select id, type, amount_home_cents, account_id, to_account_id, category_id, coalesce(merchant, payee) as merchant, note, occurred_at, installments_total, installment_n, person_tag, import_key is not null as historial
     from transactions where user_id = $1 and status in ('confirmada','por_clasificar') and (account_id = $2 or to_account_id = $2)
     union all select id, 'ajuste', -(diff_cents - explained_cents), account_id, null, null, 'Ajuste de saldo', null, created_at, null, null, null, false
     from balance_adjustments where user_id = $1 and account_id = $2 and removed_at is null and diff_cents <> explained_cents order by occurred_at`,
    [userId, accountId]
  );
}

// ---------- tarjetas: ajustes por tarjeta (frente calendario, R7.2: TEA y % de pago mínimo) ----------
export interface CardSettings { account_id: string; tea_pct: number; min_pct: number }
export const DEFAULT_TEA_PCT = 45;
export const DEFAULT_MIN_PCT = 5;

export async function cardSettingsFor(db: Db, userId: string): Promise<Map<string, CardSettings>> {
  const rows = await many<{ account_id: string; tea_pct: string; min_pct: string }>(db, `select account_id, tea_pct, min_pct from card_settings where user_id = $1`, [userId]);
  return new Map(rows.map((r) => [r.account_id, { account_id: r.account_id, tea_pct: Number(r.tea_pct), min_pct: Number(r.min_pct) }]));
}

export async function setCardSettings(db: Db, userId: string, accountId: string, s: { tea_pct?: number; min_pct?: number }): Promise<CardSettings> {
  await db.query(
    `insert into card_settings (account_id, user_id, tea_pct, min_pct) values ($1, $2, coalesce($3, ${DEFAULT_TEA_PCT}), coalesce($4, ${DEFAULT_MIN_PCT}))
     on conflict (account_id) do update set tea_pct = coalesce($3::numeric, card_settings.tea_pct), min_pct = coalesce($4::numeric, card_settings.min_pct), updated_at = now()`,
    [accountId, userId, s.tea_pct ?? null, s.min_pct ?? null]
  );
  return (await cardSettingsFor(db, userId)).get(accountId)!;
}
