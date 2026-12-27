// Módulo metas: cálculos de metas (aporte del periodo como compromiso), calendario, préstamos y tarjetas de crédito.
// Todo en centavos. El resumen del mes (summary.ts) llama a `goalCommitments` para descontar el aporte pendiente del Libre (decisión P9).
import type { Db } from '../db/pool.js';
import type { Account, Color, UserRow } from '../types.js';
import { listAccounts } from '../db/accounts.js';
import { goalContributions } from '../db/misc.js';
import { many } from '../db/pool.js';
import { commitmentOccurrences, type Occurrence } from '../db/commitments.js';
import {
  listGoalsExt, goalContributionsBetween, postponesFor, cardTransactions, listLoans, type GoalExt, type GoalRhythm, type CardTxRow, type Loan
} from '../db/metas.js';
import { addDays, addMonths, daysInMonth, dayOfMonth, monthFirstDay, monthLastDay, monthOf, monthInfo, todayYmd, weekMonday, weekdayOf, dayStart, type Ymd } from '../dates.js';
import { streak } from '../calc.js';
import { resolveCommitmentAmount, type MonthSummary } from './summary.js';

// ---------- metas ----------

/** Día del mes en que "vence" el aporte mensual de una meta (P9: aviso el día 2) */
export const GOAL_MONTHLY_DAY = 2;

/** Fechas de aporte de una meta dentro de [from, to] según su ritmo, con el periodo que cubre cada una */
export function goalOccurrences(g: Pick<GoalExt, 'rhythm'>, from: Ymd, to: Ymd): { due: Ymd; period: Ymd }[] {
  const out: { due: Ymd; period: Ymd }[] = [];
  if (g.rhythm === 'mensual') {
    let m = monthOf(from);
    while (monthFirstDay(m) <= to) {
      const due = `${m}-${String(Math.min(GOAL_MONTHLY_DAY, daysInMonth(m))).padStart(2, '0')}`;
      if (due >= from && due <= to) out.push({ due, period: monthFirstDay(m) });
      m = addMonths(m, 1);
    }
    return out;
  }
  let d = from;
  while (d <= to) {
    if (g.rhythm === 'diario') out.push({ due: d, period: d });
    else if (weekdayOf(d) === 1) out.push({ due: d, period: d });
    d = addDays(d, 1);
  }
  return out;
}

/** Periodo que cubre un aporte hecho el día `d` */
export function goalPeriodOf(rhythm: GoalRhythm, d: Ymd): Ymd {
  if (rhythm === 'mensual') return monthFirstDay(monthOf(d));
  if (rhythm === 'semanal') return weekMonday(d);
  return d;
}

/** Redondea hacia arriba a soles enteros */
export const ceilSoles = (cents: number) => Math.ceil(cents / 100) * 100;

export interface GoalSuggestion { mensual: number; semanal: number; diario: number; periods: { mensual: number; semanal: number; diario: number } }

/** Aporte sugerido por ritmo = faltante ÷ periodos que quedan hasta la fecha objetivo (redondeado arriba). Sin fecha: 12 meses. */
export function suggestGoalAmounts(targetCents: number, savedCents: number, deadline: Ymd | null, today: Ymd): GoalSuggestion {
  const left = Math.max(0, targetCents - savedCents);
  const end = deadline && deadline > today ? deadline : addMonths(monthOf(today), 12) + '-' + today.slice(8, 10);
  const days = Math.max(1, Math.round((dayStart(end).getTime() - dayStart(today).getTime()) / 86400000));
  const weeks = Math.max(1, Math.ceil(days / 7));
  const months = Math.max(1, goalOccurrences({ rhythm: 'mensual' }, addDays(today, 1), end).length || Math.ceil(days / 30));
  return {
    mensual: ceilSoles(left / months), semanal: ceilSoles(left / weeks), diario: ceilSoles(left / days),
    periods: { mensual: months, semanal: weeks, diario: days }
  };
}

export interface GoalCommitmentItem {
  goal: GoalExt;
  due: Ymd;
  period: Ymd;
  amount_cents: number;     // aporte del periodo
  covered_cents: number;    // lo aportado (o saltado) para ese periodo
  pending_cents: number;    // lo que todavía descuenta del Libre
  skipped: boolean;
}

/**
 * Aportes de metas del mes como compromisos (P9): cada periodo del ritmo dentro del mes es una ocurrencia; lo que ya se aportó
 * (goal_contributions) o se saltó la cubre. `pending_cents` es lo que summary resta del Libre para gastar.
 */
export async function goalCommitments(db: Db, user: UserRow, month: string, now = new Date()): Promise<{ items: GoalCommitmentItem[]; pending_cents: number }> {
  const first = monthFirstDay(month);
  const last = monthLastDay(month);
  const info = monthInfo(now, user.timezone, month);
  const [goals, contribs, rawTransfers] = await Promise.all([listGoalsExt(db, user.id), goalContributionsBetween(db, user.id, first, last), goalContributions(db, user.id, info.start, info.end)]);
  // transferencias del mes a la cuenta de la meta que no vienen de un aporte registrado ("pasé 200 a ahorro" por el bot base):
  // cubren el aporte mensual, para no descontar dos veces (solo ritmo mensual, que es el único con periodo = mes)
  const linked = new Set(contribs.map((c) => c.transaction_id).filter(Boolean));
  const linkedByAccount = new Map<string, number>();
  if (linked.size) {
    const rows = await many<{ to_account_id: string; amount: number }>(db, `select to_account_id, sum(amount_home_cents) as amount from transactions where user_id = $1 and id = any($2::uuid[]) and occurred_at >= $3 and occurred_at < $4 group by 1`, [user.id, [...linked], info.start, info.end]);
    for (const r of rows) linkedByAccount.set(r.to_account_id, r.amount);
  }
  // Meta sin cuenta propia (regla v0.1.1): la cubren las transferencias del mes a cualquier cuenta "para guardar"
  // que no sea la cuenta de otra meta; se reparten en orden entre las metas sin cuenta.
  const accounts = await listAccounts(db, user.id);
  const claimed = new Set(goals.filter((g) => g.account_id).map((g) => g.account_id as string));
  let pool = 0;
  for (const a of accounts) {
    if (a.kind !== 'guardar' || claimed.has(a.id)) continue;
    pool += Math.max(0, (rawTransfers.get(a.id) ?? 0) - (linkedByAccount.get(a.id) ?? 0));
  }
  const items: GoalCommitmentItem[] = [];
  for (const g of goals) {
    // metas creadas antes del módulo (solo monthly_cents): se tratan como mensuales con ese aporte
    const periodCents = g.period_cents > 0 ? g.period_cents : g.rhythm === 'mensual' ? g.monthly_cents : 0;
    if (g.status !== 'activa' || periodCents <= 0 || g.saved_cents >= g.target_cents) continue;
    const mine = contribs.filter((c) => c.goal_id === g.id);
    let unlinked = 0;
    if (g.rhythm === 'mensual') {
      if (g.account_id) unlinked = Math.max(0, (rawTransfers.get(g.account_id) ?? 0) - (linkedByAccount.get(g.account_id) ?? 0));
      else { unlinked = pool; }
    }
    const poolBefore = unlinked;
    for (const o of goalOccurrences(g, first, last)) {
      const rows = mine.filter((c) => c.period === o.period);
      const skipped = rows.some((c) => c.skipped);
      let covered = rows.reduce((s, c) => s + c.amount_cents, 0);
      if (unlinked > 0 && covered < periodCents) { const take = Math.min(unlinked, periodCents - covered); covered += take; unlinked -= take; }
      const pending = skipped ? 0 : Math.max(0, periodCents - covered);
      items.push({ goal: g, due: o.due, period: o.period, amount_cents: periodCents, covered_cents: covered, pending_cents: pending, skipped });
    }
    if (g.rhythm === 'mensual' && !g.account_id) pool -= poolBefore - unlinked; // lo que tomó esta meta ya no está para la siguiente
  }
  return { items, pending_cents: items.reduce((s, i) => s + i.pending_cents, 0) };
}

export interface GoalView extends GoalExt {
  pct: number;
  left_cents: number;
  days_left: number | null;
  next_due: Ymd | null;
  pending_period_cents: number;   // lo que falta aportar en el periodo en curso
  suggestion: GoalSuggestion;
  on_track: boolean | null;       // a este ritmo, ¿llega antes de la fecha?
  eta: Ymd | null;                // fecha estimada de llegada a este ritmo
}

export function goalViewExt(g: GoalExt, today: Ymd, pendingThisPeriod = 0): GoalView {
  const pct = g.target_cents > 0 ? Math.min(100, Math.round((g.saved_cents / g.target_cents) * 100)) : 0;
  const left = Math.max(0, g.target_cents - g.saved_cents);
  const days_left = g.deadline ? Math.round((dayStart(g.deadline).getTime() - dayStart(today).getTime()) / 86400000) : null;
  const next = g.status === 'activa' && left > 0 ? goalOccurrences(g, today, addDays(today, 40))[0]?.due ?? null : null;
  let eta: Ymd | null = null;
  if (left > 0 && g.period_cents > 0) {
    const periods = Math.ceil(left / g.period_cents);
    eta = g.rhythm === 'diario' ? addDays(today, periods) : g.rhythm === 'semanal' ? addDays(weekMonday(today), periods * 7) : `${addMonths(monthOf(today), periods)}-0${GOAL_MONTHLY_DAY}`;
  }
  const on_track = eta && g.deadline ? eta <= g.deadline : null;
  return { ...g, pct, left_cents: left, days_left, next_due: next, pending_period_cents: pendingThisPeriod, suggestion: suggestGoalAmounts(g.target_cents, g.saved_cents, g.deadline, today), on_track, eta };
}

// ---------- calendario ----------

export interface CalendarPayment {
  kind: 'compromiso' | 'meta' | 'tarjeta';
  id: string;                 // commitment_id | goal_id | account_id
  name: string;
  emoji: string;
  amount_cents: number;
  due: Ymd;                   // fecha efectiva (pospuesta si aplica)
  original_due: Ymd;
  period: Ymd;
  paid: boolean;
  postponed: boolean;
  overdue: boolean;
  note?: string;              // "corte", "pago" para tarjetas
}

export interface CalendarDay { date: Ymd; day: number; color: Color | null; spent_cents: number; variable_cents: number; payments: CalendarPayment[] }

export interface CalendarView {
  month: string;
  today: Ymd;
  days: CalendarDay[];
  overdue: CalendarPayment[];
  upcoming: CalendarPayment[];
  heat: { date: Ymd; color: Color | null }[];   // 26 semanas, lunes a domingo, termina en la semana de hoy
  heat_from: Ymd;
  streak_days: number;
  record_days: number;
  green_days: number;
  tracked_days: number;
  daily_goal_cents: number;
}

async function paymentsBetween(db: Db, user: UserRow, from: Ymd, to: Ymd, today: Ymd, accounts: Account[]): Promise<CalendarPayment[]> {
  // se miran también 62 días antes de `from`: una ocurrencia pospuesta puede caer dentro del rango pedido
  const occ = await commitmentOccurrences(db, user.id, addDays(from, -62), to);
  const post = await postponesFor(db, [...new Set(occ.map((o) => o.id))]);
  const out: CalendarPayment[] = [];
  for (const o of occ as Occurrence[]) {
    const until = post.get(`${o.id}|${o.period}`);
    const due = until && until > o.next_due ? until : o.next_due;
    if (due < from || due > to) continue;
    out.push({ kind: 'compromiso', id: o.id, name: o.name, emoji: o.emoji, amount_cents: resolveCommitmentAmount(o, accounts), due, original_due: o.next_due, period: o.period, paid: o.paid, postponed: !!until, overdue: !o.paid && due < today });
  }
  // aportes de metas
  const months = new Set<string>();
  for (let m = monthOf(from); monthFirstDay(m) <= to; m = addMonths(m, 1)) months.add(m);
  for (const m of months) {
    const gc = await goalCommitments(db, user, m);
    for (const i of gc.items) {
      if (i.due < from || i.due > to) continue;
      out.push({ kind: 'meta', id: i.goal.id, name: `Aporte ${i.goal.name}`, emoji: i.goal.emoji, amount_cents: i.amount_cents, due: i.due, original_due: i.due, period: i.period, paid: i.pending_cents === 0, postponed: false, overdue: i.pending_cents > 0 && i.due < today });
    }
  }
  // corte y pago de tarjetas (informativo)
  for (const a of accounts) {
    if (a.type !== 'credito') continue;
    for (const m of months) {
      if (a.credit_cut_day) { const d = `${m}-${String(Math.min(a.credit_cut_day, daysInMonth(m))).padStart(2, '0')}`; if (d >= from && d <= to) out.push({ kind: 'tarjeta', id: a.id, name: `Corte ${a.name}`, emoji: '✂️', amount_cents: 0, due: d, original_due: d, period: monthFirstDay(m), paid: true, postponed: false, overdue: false, note: 'corte' }); }
      if (a.credit_pay_day) { const d = `${m}-${String(Math.min(a.credit_pay_day, daysInMonth(m))).padStart(2, '0')}`; if (d >= from && d <= to) out.push({ kind: 'tarjeta', id: a.id, name: `Pago ${a.name}`, emoji: '💳', amount_cents: 0, due: d, original_due: d, period: monthFirstDay(m), paid: true, postponed: false, overdue: false, note: 'pago' }); }
    }
  }
  out.sort((x, y) => (x.due < y.due ? -1 : x.due > y.due ? 1 : 0));
  return out;
}

export async function calendarView(db: Db, user: UserRow, month: string, summaryFn: (m: string) => Promise<MonthSummary>, now = new Date()): Promise<CalendarView> {
  const tz = user.timezone;
  const today = todayYmd(now, tz);
  const info = monthInfo(now, tz, month);
  const accounts = await listAccounts(db, user.id);
  const s = await summaryFn(info.month);
  const payments = await paymentsBetween(db, user, info.first, info.last, today, accounts);
  const days: CalendarDay[] = [];
  for (let d = 1; d <= info.days_in_month; d++) {
    const date = `${info.month}-${String(d).padStart(2, '0')}`;
    days.push({ date, day: d, color: d <= info.day && s.expense_cents > 0 ? s.day_colors[d - 1] ?? null : null, spent_cents: s.expense_by_day[d - 1] ?? 0, variable_cents: s.variable_by_day[d - 1] ?? 0, payments: payments.filter((p) => p.due === date) });
  }
  // atrasados: hasta 60 días hacia atrás, vencidos y sin pagar
  const back = await paymentsBetween(db, user, addDays(today, -60), addDays(today, -1), today, accounts);
  const overdue = back.filter((p) => p.overdue && p.kind !== 'tarjeta');
  const upcoming = (await paymentsBetween(db, user, today, addDays(today, 14), today, accounts)).filter((p) => !p.paid || p.kind === 'tarjeta');

  // mapa de calor: 26 semanas que terminan en la semana de hoy
  const heatFrom = addDays(weekMonday(today), -7 * 25);
  const heatTo = addDays(weekMonday(today), 6);
  const cache = new Map<string, MonthSummary>([[info.month, s]]);
  const heat: { date: Ymd; color: Color | null }[] = [];
  for (let d = heatFrom; d <= heatTo; d = addDays(d, 1)) {
    let c: Color | null = null;
    if (d <= today) {
      const m = monthOf(d);
      let ms = cache.get(m);
      if (!ms) { ms = await summaryFn(m); cache.set(m, ms); }
      // un mes sin ningún gasto registrado es "sin datos", no una racha perfecta
      c = ms.expense_cents > 0 ? ms.day_colors[dayOfMonth(d) - 1] ?? null : null;
    }
    heat.push({ date: d, color: c });
  }
  const seq = heat.filter((h) => h.color).map((h) => h.color!);
  let record = 0, run = 0;
  for (const c of seq) { run = c === 'verde' ? run + 1 : 0; record = Math.max(record, run); }
  const tracked = days.filter((d) => d.color).length;
  return {
    month: info.month, today, days, overdue, upcoming, heat, heat_from: heatFrom,
    streak_days: streak(seq), record_days: record, green_days: days.filter((d) => d.color === 'verde').length, tracked_days: tracked, daily_goal_cents: s.today.goal_cents
  };
}

// ---------- préstamos ----------

export interface LoanView extends Loan { balance_cents: number; pct: number; days_to_due: number | null; overdue: boolean }

export function loanView(l: Loan, today: Ymd): LoanView {
  const balance = Math.max(0, l.amount_cents - l.paid_cents);
  const days = l.due_date ? Math.round((dayStart(l.due_date).getTime() - dayStart(today).getTime()) / 86400000) : null;
  return { ...l, balance_cents: balance, pct: l.amount_cents > 0 ? Math.min(100, Math.round((l.paid_cents / l.amount_cents) * 100)) : 0, days_to_due: days, overdue: l.status === 'activo' && days !== null && days < 0 };
}

export interface LoansSummary { me_deben_cents: number; debo_cents: number; people: { person: string; me_deben_cents: number; debo_cents: number; active: number }[] }

export async function loansSummary(db: Db, userId: string): Promise<LoansSummary> {
  const loans = (await listLoans(db, userId, { status: 'activo' })).map((l) => loanView(l, '0000-00-00'));
  const people = new Map<string, { person: string; me_deben_cents: number; debo_cents: number; active: number }>();
  let md = 0, db_ = 0;
  for (const l of loans) {
    const key = l.person.toLowerCase();
    const p = people.get(key) ?? { person: l.person, me_deben_cents: 0, debo_cents: 0, active: 0 };
    if (l.direction === 'me_deben') { p.me_deben_cents += l.balance_cents; md += l.balance_cents; } else { p.debo_cents += l.balance_cents; db_ += l.balance_cents; }
    p.active++;
    people.set(key, p);
  }
  return { me_deben_cents: md, debo_cents: db_, people: [...people.values()].sort((a, b) => (b.me_deben_cents + b.debo_cents) - (a.me_deben_cents + a.debo_cents)) };
}

// ---------- tarjetas de crédito ----------

/** Fecha de corte del mes `month` para una tarjeta (día recortado al último del mes) */
export function cutDate(month: string, cutDay: number): Ymd {
  return `${month}-${String(Math.min(Math.max(1, cutDay), daysInMonth(month))).padStart(2, '0')}`;
}

/** Corte al que entra un consumo hecho el día `d`: el primer corte ≥ d */
export function statementOf(d: Ymd, cutDay: number): Ymd {
  const same = cutDate(monthOf(d), cutDay);
  return d <= same ? same : cutDate(addMonths(monthOf(d), 1), cutDay);
}

/** Corte que paga un abono hecho el día `d`: el último corte estrictamente anterior a d */
export function paymentStatementOf(d: Ymd, cutDay: number): Ymd {
  const same = cutDate(monthOf(d), cutDay);
  return d > same ? same : cutDate(addMonths(monthOf(d), -1), cutDay);
}

/** Fecha de pago de un corte: el día de pago siguiente al corte */
export function payDateOf(cut: Ymd, payDay: number): Ymd {
  const same = `${monthOf(cut)}-${String(Math.min(payDay, daysInMonth(monthOf(cut)))).padStart(2, '0')}`;
  return same > cut ? same : `${addMonths(monthOf(cut), 1)}-${String(Math.min(payDay, daysInMonth(addMonths(monthOf(cut), 1)))).padStart(2, '0')}`;
}

export interface CardStatement { cut: Ymd; month: string; pay_date: Ymd; purchases_cents: number; installments_cents: number; payments_cents: number; total_cents: number; pending_cents: number; closed: boolean }
export interface CardInstallment { transaction_id: string; merchant: string; total_cents: number; installments: number; cuota_cents: number; paid_n: number; first_cut: Ymd; last_cut: Ymd; occurred_at: string }
export interface CardCycleTx { id: string; merchant: string; amount_cents: number; occurred_at: string; installments: number | null; person_tag: string | null; is_adjustment: boolean }

export interface CardView {
  account: Account;
  cut_day: number | null;
  pay_day: number | null;
  limit_cents: number | null;
  debt_cents: number;             // deuda total de la tarjeta (−saldo)
  available_cents: number | null; // línea − deuda
  closed: CardStatement | null;   // último corte cerrado: lo que se paga este mes
  current: CardStatement | null;  // ciclo en curso
  statements: CardStatement[];    // mes a mes: 3 atrás, actual y 6 adelante
  installments: CardInstallment[];
  cycle_txs: CardCycleTx[];       // consumos del ciclo en curso
  pay_in_days: number | null;
  committed_monthly_cents: number; // cuotas que ya se llevan de los meses que vienen (próximo corte)
}

export const ADJUSTMENT_MERCHANT = 'Ajuste de conciliación';

export function buildCardView(account: Account, rows: CardTxRow[], today: Ymd, tz: string): CardView {
  const cutDay = account.credit_cut_day ?? daysInMonth(monthOf(today));
  const payDay = account.credit_pay_day ?? cutDay;
  const lastCut = paymentStatementOf(addDays(today, 1), cutDay); // último corte ≤ hoy
  const nextCut = statementOf(addDays(lastCut, 1), cutDay);
  const map = new Map<Ymd, CardStatement>();
  const st = (cut: Ymd): CardStatement => {
    let s = map.get(cut);
    if (!s) { s = { cut, month: monthOf(cut), pay_date: payDateOf(cut, payDay), purchases_cents: 0, installments_cents: 0, payments_cents: 0, total_cents: 0, pending_cents: 0, closed: cut <= today }; map.set(cut, s); }
    return s;
  };
  const installments: CardInstallment[] = [];
  const cycle: CardCycleTx[] = [];
  for (const r of rows) {
    const d = todayYmd(r.occurred_at, tz);
    const isCharge = r.account_id === account.id && r.type === 'gasto';
    const isPayment = (r.to_account_id === account.id && r.type === 'transferencia') || (r.account_id === account.id && r.type === 'ingreso');
    const isOutTransfer = r.account_id === account.id && r.type === 'transferencia'; // raro: plata que sale de la tarjeta (disposición de efectivo)
    if (isCharge || isOutTransfer) {
      const n = r.installments_total && r.installments_total > 1 ? r.installments_total : 1;
      const first = statementOf(d, cutDay);
      if (n > 1) {
        const cuota = Math.round(r.amount_home_cents / n);
        let paidN = 0;
        for (let k = 0; k < n; k++) {
          const cut = cutDate(addMonths(monthOf(first), k), cutDay);
          const amt = k === n - 1 ? r.amount_home_cents - cuota * (n - 1) : cuota;
          st(cut).installments_cents += amt;
          if (cut <= lastCut) paidN++;
        }
        installments.push({ transaction_id: r.id, merchant: r.merchant ?? 'Compra en cuotas', total_cents: r.amount_home_cents, installments: n, cuota_cents: cuota, paid_n: paidN, first_cut: first, last_cut: cutDate(addMonths(monthOf(first), n - 1), cutDay), occurred_at: r.occurred_at.toISOString() });
      } else {
        st(first).purchases_cents += r.amount_home_cents;
      }
      if (d > lastCut) cycle.push({ id: r.id, merchant: r.merchant ?? 'Consumo', amount_cents: r.amount_home_cents, occurred_at: r.occurred_at.toISOString(), installments: n > 1 ? n : null, person_tag: r.person_tag, is_adjustment: r.merchant === ADJUSTMENT_MERCHANT });
    } else if (isPayment) {
      st(paymentStatementOf(d, cutDay)).payments_cents += r.amount_home_cents;
    }
  }
  // asegurar los cortes de la ventana mes a mes
  for (let k = -3; k <= 6; k++) st(cutDate(addMonths(monthOf(lastCut), k), cutDay));
  for (const s of map.values()) {
    s.total_cents = s.purchases_cents + s.installments_cents;
    s.pending_cents = Math.max(0, s.total_cents - s.payments_cents);
    s.closed = s.cut <= today;
  }
  const statements = [...map.values()].filter((s) => s.cut >= cutDate(addMonths(monthOf(lastCut), -3), cutDay) && s.cut <= cutDate(addMonths(monthOf(lastCut), 6), cutDay)).sort((a, b) => (a.cut < b.cut ? -1 : 1));
  const closed = map.get(lastCut) ?? null;
  const current = map.get(nextCut) ?? null;
  const debt = Math.max(0, -account.balance_cents);
  const payIn = closed && closed.pending_cents > 0 ? Math.round((dayStart(closed.pay_date).getTime() - dayStart(today).getTime()) / 86400000) : null;
  return {
    account, cut_day: account.credit_cut_day, pay_day: account.credit_pay_day, limit_cents: account.credit_limit_cents,
    debt_cents: debt, available_cents: account.credit_limit_cents != null ? Math.max(0, account.credit_limit_cents - debt) : null,
    closed, current, statements, installments: installments.filter((i) => i.last_cut > lastCut), cycle_txs: cycle.reverse(), pay_in_days: payIn,
    committed_monthly_cents: current?.installments_cents ?? 0
  };
}

export async function cardsView(db: Db, user: UserRow, now = new Date()): Promise<CardView[]> {
  const today = todayYmd(now, user.timezone);
  const accounts = await listAccounts(db, user.id);
  const out: CardView[] = [];
  for (const a of accounts.filter((x) => x.type === 'credito')) {
    out.push(buildCardView(a, await cardTransactions(db, user.id, a.id), today, user.timezone));
  }
  return out;
}
