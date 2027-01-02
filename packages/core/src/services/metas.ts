// Módulo metas: cálculos de metas (aporte del periodo como compromiso), calendario, préstamos y tarjetas de crédito.
// Todo en centavos. El resumen del mes (summary.ts) llama a `goalCommitments` para descontar el aporte pendiente del Libre (decisión P9).
import type { Db } from '../db/pool.js';
import type { Account, Color, UserRow } from '../types.js';
import { listAccounts, countsInTotals } from '../db/accounts.js';
import { goalContributions } from '../db/misc.js';
import { many } from '../db/pool.js';
import { commitmentOccurrences, type Occurrence } from '../db/commitments.js';
import { categoryIndex } from '../db/categories.js';
import { effectiveBudgets } from '../db/budgets.js';
import { aggregateByDay } from '../db/transactions.js';
import {
  listGoalsExt, goalContributionsBetween, postponesFor, cardTransactions, listLoans, cardSettingsFor, DEFAULT_TEA_PCT, DEFAULT_MIN_PCT,
  type GoalExt, type GoalRhythm, type CardTxRow, type Loan, type CardSettings, type GoalContribution
} from '../db/metas.js';
import { addDays, addMonths, daysInMonth, dayOfMonth, monthFirstDay, monthLastDay, monthOf, monthInfo, todayYmd, weekMonday, weekdayOf, dayStart, dayEnd, monthLabel, type Ymd } from '../dates.js';
import { streak, dayColors } from '../calc.js';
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
  // semanal: el último aporte cae lunes, así que puede pasar hasta 6 días de la fecha sin estar atrasado
  const on_track = eta && g.deadline ? eta <= (g.rhythm === 'semanal' ? addDays(g.deadline, 6) : g.deadline) : null;
  return { ...g, pct, left_cents: left, days_left, next_due: next, pending_period_cents: pendingThisPeriod, suggestion: suggestGoalAmounts(g.target_cents, g.saved_cents, g.deadline, today), on_track, eta };
}

// ---------- metas: gráfico real vs plan, escenarios de ritmo (frente calendario, A.9) ----------

export interface GoalPoint { date: Ymd; cents: number }
export interface GoalSeries {
  start: Ymd;                 // desde cuándo se mide (creación de la meta o primer aporte)
  end: Ymd;                   // fecha objetivo, o la estimada a este ritmo, o +6 meses
  real: GoalPoint[];          // acumulado real (lo que ya tienes), termina hoy
  plan: GoalPoint[];          // recta ideal: desde lo inicial hasta el monto en la fecha objetivo
  forecast: GoalPoint[];      // a tu ritmo: desde hoy hasta llegar (o hasta `end`)
  eta: Ymd | null;
  deadline: Ymd | null;
  target_cents: number;
}

/** Puntos para el gráfico real vs plan de una meta. Lo "inicial" es lo ahorrado que no viene de aportes registrados. */
export function goalSeries(g: GoalExt, contributions: GoalContribution[], today: Ymd): GoalSeries {
  const aportes = contributions.filter((c) => !c.skipped && c.amount_cents > 0).map((c) => ({ date: c.created_at.slice(0, 10) as Ymd, cents: c.amount_cents })).sort((a, b) => (a.date < b.date ? -1 : 1));
  const total = aportes.reduce((s, a) => s + a.cents, 0);
  const initial = Math.max(0, g.saved_cents - total);
  const start = (g.created_at ? g.created_at.slice(0, 10) : today) as Ymd;
  const real: GoalPoint[] = [{ date: start, cents: initial }];
  let acc = initial;
  for (const a of aportes) { acc += a.cents; real.push({ date: a.date < start ? start : a.date, cents: acc }); }
  if (real[real.length - 1]!.date < today) real.push({ date: today, cents: g.saved_cents });
  const v = goalViewExt(g, today);
  const end = (g.deadline && g.deadline > today ? g.deadline : v.eta && v.eta > today ? v.eta : addDays(today, 180)) as Ymd;
  const planEnd = g.deadline ?? end;
  const plan: GoalPoint[] = [{ date: start, cents: initial }, { date: planEnd > start ? planEnd : today, cents: g.target_cents }];
  const forecast: GoalPoint[] = [{ date: today, cents: g.saved_cents }];
  if (v.eta && g.saved_cents < g.target_cents && g.period_cents > 0) forecast.push({ date: v.eta, cents: g.target_cents });
  return { start, end: end > planEnd ? end : planEnd, real, plan, forecast, eta: v.eta, deadline: g.deadline, target_cents: g.target_cents };
}

export interface GoalScenario { period_cents: number; eta: Ymd | null }
export interface GoalRhythmView {
  eta: Ymd | null;
  days_vs_deadline: number | null;      // negativo: llegas antes de la fecha
  needed_cents: number | null;          // aporte por periodo para llegar justo en la fecha
  faster: GoalScenario;                 // si apartas más
  slower: GoalScenario;                 // si bajas el aporte
}

/** Cuándo se llega a la meta aportando `periodCents` cada periodo */
function etaFor(g: Pick<GoalExt, 'rhythm' | 'target_cents' | 'saved_cents'>, periodCents: number, today: Ymd): Ymd | null {
  const left = Math.max(0, g.target_cents - g.saved_cents);
  if (left <= 0 || periodCents <= 0) return null;
  const periods = Math.ceil(left / periodCents);
  return g.rhythm === 'diario' ? addDays(today, periods) : g.rhythm === 'semanal' ? addDays(weekMonday(today), periods * 7) : `${addMonths(monthOf(today), periods)}-0${GOAL_MONTHLY_DAY}`;
}

/** Los tres escenarios del bloque "Ritmo" (Preview P:595): a este ritmo, para llegar justo, si apartas más / menos */
export function goalRhythmView(g: GoalExt, today: Ymd): GoalRhythmView {
  const eta = etaFor(g, g.period_cents, today);
  const days = eta && g.deadline ? Math.round((dayStart(eta).getTime() - dayStart(g.deadline).getTime()) / 86400000) : null;
  const needed = g.deadline && g.deadline > today ? suggestGoalAmounts(g.target_cents, g.saved_cents, g.deadline, today)[g.rhythm] : null;
  const step = g.rhythm === 'diario' ? 100 : 1000; // S/ 1 · S/ 10
  const up = Math.ceil((g.period_cents * 1.25) / step) * step || step;
  const down = Math.max(step, Math.floor((g.period_cents * 0.5) / step) * step);
  return { eta, days_vs_deadline: days, needed_cents: needed, faster: { period_cents: up, eta: etaFor(g, up, today) }, slower: { period_cents: down, eta: etaFor(g, down, today) } };
}

// ---------- calendario ----------

export interface CalendarPayment {
  kind: 'compromiso' | 'meta' | 'tarjeta';
  on_card?: boolean;          // se cobra en una tarjeta que ya tiene su pago en compromisos: no suma aparte
  created_on?: Ymd;           // compromiso: día de creación (los atrasados no miran meses anteriores)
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
  account_id?: string | null; // compromisos: cuenta desde la que se paga (si apunta a una tarjeta, es el "pago de tarjeta")
  overridden?: boolean;       // monto de este periodo distinto a la base (R7.3 "solo este")
}

export interface CalendarDay { date: Ymd; day: number; color: Color | null; spent_cents: number; variable_cents: number; payments: CalendarPayment[]; fixed_spent?: boolean }

export interface CalendarView {
  month: string;
  today: Ymd;
  days: CalendarDay[];
  overdue: CalendarPayment[];
  upcoming: CalendarPayment[];
  heat: { date: Ymd; color: Color | null; registered: number }[];   // 52 semanas (12 meses), lunes a domingo, termina en la semana de hoy; `registered` = movimientos anotados ese día
  heat_from: Ymd;
  streak_days: number;
  record_days: number;          // mejor racha en verde de los últimos 12 meses
  green_days: number;           // del mes consultado
  tracked_days: number;         // del mes consultado
  month_avg_cents?: number | null; // mes sin topes: promedio diario contra el que se colorea
  year_green_days: number;      // de los últimos 12 meses
  year_tracked_days: number;
  record_registro_days: number; // mejor racha de días con registro
  streak_registro_days: number; // días seguidos anotando (hoy incluido)
  daily_goal_cents: number;
}

/** Colores por día y conteo de movimientos de un mes, con lo mínimo (presupuesto variable + agregados): para el mapa de 12 meses */
async function monthColorsLight(db: Db, user: UserRow, month: string, now: Date, idx: Awaited<ReturnType<typeof categoryIndex>>): Promise<{ colors: Color[]; registered: number[]; expense_cents: number }> {
  const info = monthInfo(now, user.timezone, month);
  const [budgets, aggs] = await Promise.all([effectiveBudgets(db, user.id, info.month), aggregateByDay(db, user.id, user.timezone, info.start, info.end)]);
  let budgetVariable = 0;
  for (const [catId, limit] of budgets) if (!idx.isFixed(catId)) budgetVariable += limit;
  const dim = info.days_in_month;
  const variableByDay = new Array<number>(dim).fill(0);
  const registered = new Array<number>(dim).fill(0);
  let expense = 0;
  for (const a of aggs) {
    const d = dayOfMonth(a.day);
    registered[d - 1] += a.count;
    if (a.type !== 'gasto' || idx.isNonExpense(a.category_id)) continue;
    expense += a.amount_cents;
    if (!idx.isFixed(a.category_id)) variableByDay[d - 1] += a.amount_cents;
  }
  const upTo = info.month === monthOf(todayYmd(now, user.timezone)) ? Math.max(1, Math.min(info.day || 1, dim)) : dim;
  return { colors: budgetVariable <= 0 ? [] : dayColors(budgetVariable, variableByDay, upTo, dim, user.income_variable), registered, expense_cents: expense };
}

async function paymentsBetween(db: Db, user: UserRow, from: Ymd, to: Ymd, today: Ymd, accounts: Account[], dueByCard?: Map<string, number>): Promise<CalendarPayment[]> {
  // se miran también 62 días antes de `from`: una ocurrencia pospuesta puede caer dentro del rango pedido
  const occ = await commitmentOccurrences(db, user.id, addDays(from, -62), to);
  const post = await postponesFor(db, [...new Set(occ.map((o) => o.id))]);
  // "pago de tarjeta" (compromiso sin monto sobre una tarjeta): solo la ocurrencia del mes en que vence el corte cerrado lleva monto; las demás no se listan
  const needCards = occ.some((o) => (o.base_amount_cents ?? o.amount_cents) === 0 && o.account?.type === 'credito');
  const cards = needCards ? await cardsView(db, user, undefined, accounts) : [];
  const cardDue = dueByCard ?? new Map(cards.map((c) => [c.account.id, c.closed?.pending_cents ?? 0]));
  const conPago = new Set(occ.filter((o) => (o.base_amount_cents ?? o.amount_cents) === 0 && o.account?.type === 'credito').map((o) => o.account_id));
  const out: CalendarPayment[] = [];
  for (const o of occ as Occurrence[]) {
    const until = post.get(`${o.id}|${o.period}`);
    const due = until && until > o.next_due ? until : o.next_due;
    if (due < from || due > to) continue;
    let amount = resolveCommitmentAmount(o, accounts, cardDue);
    if ((o.base_amount_cents ?? o.amount_cents) === 0 && o.account?.type === 'credito') {
      const card = cards.find((c) => c.account.id === o.account_id);
      const payMonth = card?.closed?.pay_date ? monthOf(card.closed.pay_date) : null;
      if (!o.paid && (!payMonth || monthOf(o.next_due) !== payMonth || amount <= 0)) continue;
      if (!o.paid && card?.closed) amount = card.closed.pending_cents;
    }
    out.push({ kind: 'compromiso', id: o.id, name: o.name, emoji: o.emoji, amount_cents: amount, due, original_due: o.next_due, period: o.period, paid: o.paid, postponed: !!until, overdue: !o.paid && due < today, account_id: o.account_id, ...((o.base_amount_cents ?? o.amount_cents) > 0 && conPago.has(o.account_id) ? { on_card: true } : {}), ...(o.overridden ? { overridden: true } : {}), ...(o.created_on ? { created_on: o.created_on } : {}) });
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

/** Vencidos y sin pagar de los últimos 60 días. Nada anterior a cuando el usuario lo anotó (esas fechas no las llevaba LucaBot),
 *  y lo que se cobra solo en la tarjeta no se atrasa: se paga con ella. */
export async function overduePayments(db: Db, user: UserRow, today: Ymd, accounts: Account[]): Promise<CalendarPayment[]> {
  const back = await paymentsBetween(db, user, addDays(today, -60), addDays(today, -1), today, accounts);
  return back.filter((p) => p.overdue && !p.on_card && p.kind !== 'tarjeta' && !antesDeAnotarlo(p, today));
}

/** Una fecha de un mes pasado, sin pagar y anterior a cuando se anotó el pago fijo: LucaBot no la llevaba, así que no se muestra */
export const antesDeAnotarlo = (p: Pick<CalendarPayment, 'paid' | 'created_on' | 'due'>, today: Ymd): boolean => !p.paid && !!p.created_on && p.due < p.created_on && monthOf(p.due) < monthOf(today);

/** Días con al menos un movimiento anotado (WhatsApp, web o correo), sin contar lo importado de un archivo */
async function diasAnotados(db: Db, userId: string, tz: string, from: Ymd, to: Ymd): Promise<Map<Ymd, true>> {
  const r = await db.query<{ d: string }>(`select distinct to_char(occurred_at at time zone $2, 'YYYY-MM-DD') as d from transactions
    where user_id = $1 and source <> 'importado' and import_batch_id is null and status in ('confirmada', 'por_clasificar') and occurred_at >= $3 and occurred_at <= $4`, [userId, tz, dayStart(from, tz), dayEnd(to, tz)]);
  return new Map(r.rows.map((x) => [x.d, true as const]));
}

/** Promedio diario sin los días sueltos muy altos (más de 3 veces el promedio): una compra grande no pinta todo el mes de verde */
export function diaNormal(dias: number[]): number {
  const media = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
  const corte = media(dias) * 3;
  return Math.round(media(dias.filter((v) => v <= corte)));
}

/** Color de un día frente al promedio del mes: hasta el promedio, verde; hasta 50 % más, amarillo; de ahí, rojo */
export const comparado = (gasto: number, promedio: number): Color => (gasto <= promedio ? 'verde' : gasto <= promedio * 1.5 ? 'amarillo' : 'rojo');

export async function calendarView(db: Db, user: UserRow, month: string, summaryFn: (m: string) => Promise<MonthSummary>, now = new Date()): Promise<CalendarView> {
  const tz = user.timezone;
  const today = todayYmd(now, tz);
  const info = monthInfo(now, tz, month);
  const accounts = await listAccounts(db, user.id);
  const s = await summaryFn(info.month);
  const payments = (await paymentsBetween(db, user, info.first, info.last, today, accounts)).filter((p) => !antesDeAnotarlo(p, today));
  const days: CalendarDay[] = [];
  // un mes sin topes no tiene meta: cada día se compara con el promedio de ese mes, solo para verlo (no cuenta para rachas ni días en verde)
  const conGasto = s.variable_by_day.slice(0, Math.max(1, info.day)).filter((v) => v > 0);
  const promedio = s.budget_variable_cents <= 0 && conGasto.length >= 5 ? diaNormal(s.variable_by_day.slice(0, Math.max(1, info.day))) : 0;
  for (let d = 1; d <= info.days_in_month; d++) {
    const date = `${info.month}-${String(d).padStart(2, '0')}`;
    days.push({ date, day: d, color: d <= info.day && s.expense_cents > 0 ? s.day_colors[d - 1] ?? (promedio > 0 ? comparado(s.variable_by_day[d - 1] ?? 0, promedio) : null) : null, spent_cents: s.expense_by_day[d - 1] ?? 0, variable_cents: s.variable_by_day[d - 1] ?? 0, payments: payments.filter((p) => p.due === date) });
  }
  const overdue = await overduePayments(db, user, today, accounts);
  const upcoming = (await paymentsBetween(db, user, today, addDays(today, 14), today, accounts)).filter((p) => !p.paid || p.kind === 'tarjeta');

  // mapa de calor: 52 semanas (12 meses) que terminan en la semana de hoy; cada mes se calcula con la versión ligera (solo colores y conteo)
  const heatFrom = addDays(weekMonday(today), -7 * 51);
  const heatTo = addDays(weekMonday(today), 6);
  const idx = await categoryIndex(db, user.id);
  const cache = new Map<string, { colors: Color[]; registered: number[]; expense_cents: number }>([[info.month, { colors: s.day_colors, registered: [], expense_cents: s.expense_cents }]]);
  const heat: CalendarView['heat'] = [];
  for (let d = heatFrom; d <= heatTo; d = addDays(d, 1)) {
    let c: Color | null = null;
    let reg = 0;
    if (d <= today) {
      const m = monthOf(d);
      let ms = cache.get(m);
      if (!ms || (m === info.month && !ms.registered.length)) { ms = await monthColorsLight(db, user, m, now, idx); cache.set(m, ms); }
      // un mes sin ningún gasto registrado es "sin datos", no una racha perfecta
      c = ms.expense_cents > 0 ? ms.colors[dayOfMonth(d) - 1] ?? null : null;
      reg = ms.registered[dayOfMonth(d) - 1] ?? 0;
    }
    heat.push({ date: d, color: c, registered: reg });
  }
  // la racha es de lo que se anota día a día: lo importado pinta el calendario, pero no suma a ninguna racha
  const aMano = await diasAnotados(db, user.id, tz, heatFrom, heatTo);
  const desde = [...aMano.keys()].sort()[0] ?? null;
  const cuenta = heat.filter((h) => desde !== null && h.date >= desde && (h.registered === 0 || aMano.has(h.date)));
  const seq = cuenta.filter((h) => h.color).map((h) => h.color!);
  let record = 0, run = 0;
  for (const c of seq) { run = c === 'verde' ? run + 1 : 0; record = Math.max(record, run); }
  const regSeq = heat.filter((h) => h.date <= today).map((h) => aMano.has(h.date));
  let recordReg = 0, runReg = 0;
  for (const r of regSeq) { runReg = r ? runReg + 1 : 0; recordReg = Math.max(recordReg, runReg); }
  let streakReg = 0;
  for (let i = regSeq.length - 1; i >= 0 && regSeq[i]; i--) streakReg++;
  for (const x of days) if (x.date < today && x.spent_cents > x.variable_cents) x.fixed_spent = true; // ese día salió un gasto fijo de verdad
  const tracked = promedio > 0 ? 0 : days.filter((d) => d.color).length;
  return {
    month: info.month, today, days, overdue, upcoming, heat, heat_from: heatFrom,
    streak_days: streak(seq), record_days: record, green_days: promedio > 0 ? 0 : days.filter((d) => d.color === 'verde').length, month_avg_cents: promedio || null, tracked_days: tracked,
    year_green_days: seq.filter((c) => c === 'verde').length, year_tracked_days: seq.length, record_registro_days: recordReg, streak_registro_days: streakReg,
    daily_goal_cents: s.today.goal_cents
  };
}

// ---------- calendario: próximos 30 días (frente calendario, R7.5) ----------

export interface UpcomingView {
  from: Ymd; to: Ymd; days: number;
  items: CalendarPayment[];          // pendientes del rango (compromisos, aportes, pago de tarjeta con su monto), por fecha
  total_cents: number;
  top: CalendarPayment[];            // los 3 más grandes
  by_week: { from: Ymd; to: Ymd; total_cents: number; count: number }[];
  cash: { disponible_cents: number; income_cents: number; pay_day: number | null; pay_date: Ymd | null; income_in_window: boolean; enough: boolean; gap_cents: number };
}

/** Pagos que vienen en los próximos `days` días, con los 3 más grandes y si lo que tienes más el sueldo del día de pago alcanza */
export async function upcomingPayments(db: Db, user: UserRow, days = 30, now = new Date(), summary?: MonthSummary): Promise<UpcomingView> {
  const today = todayYmd(now, user.timezone);
  const to = addDays(today, days);
  const accounts = await listAccounts(db, user.id);
  const cards = await cardsView(db, user, now);
  const raw = await paymentsBetween(db, user, today, to, today, accounts);
  const items: CalendarPayment[] = [];
  for (const p of raw) {
    if (p.kind === 'tarjeta') {
      if (p.note !== 'pago') continue;
      const c = cards.find((x) => x.account.id === p.id);
      const due = c?.closed && c.closed.pay_date === p.due ? c.closed.pending_cents : 0;
      if (due <= 0) continue;
      // si ya hay un compromiso "pago de tarjeta" apuntando a esa tarjeta, no se duplica
      if (raw.some((q) => q.kind === 'compromiso' && !q.paid && q.account_id === p.id)) continue;
      items.push({ ...p, amount_cents: due, paid: false });
      continue;
    }
    if (p.paid || p.on_card) continue; // lo de la tarjeta se paga con ella
    items.push(p);
  }
  items.sort((x, y) => (x.due < y.due ? -1 : x.due > y.due ? 1 : 0));
  const total = items.reduce((s, p) => s + p.amount_cents, 0);
  const top = [...items].sort((a, b) => b.amount_cents - a.amount_cents).slice(0, 3);
  const by_week: UpcomingView['by_week'] = [];
  for (let f = today; f <= to; f = addDays(f, 7)) {
    const t = addDays(f, 6) > to ? to : addDays(f, 6);
    const w = items.filter((p) => p.due >= f && p.due <= t);
    by_week.push({ from: f, to: t, total_cents: w.reduce((s, p) => s + p.amount_cents, 0), count: w.length });
  }
  const disponible = summary?.money.disponible_cents ?? accounts.filter((a) => a.kind === 'gastar' && countsInTotals(a)).reduce((s, a) => s + a.balance_cents, 0);
  const payDay = user.pay_day ?? null;
  let payDate: Ymd | null = null;
  if (payDay) {
    const m = monthOf(today);
    const cand = `${m}-${String(Math.min(payDay, daysInMonth(m))).padStart(2, '0')}`;
    payDate = cand >= today ? cand : `${addMonths(m, 1)}-${String(Math.min(payDay, daysInMonth(addMonths(m, 1)))).padStart(2, '0')}`;
  }
  const income = user.monthly_income_cents ?? 0;
  const inWindow = !!payDate && payDate <= to && income > 0;
  const have = disponible + (inWindow ? income : 0);
  return {
    from: today, to, days, items, total_cents: total, top, by_week,
    cash: { disponible_cents: disponible, income_cents: income, pay_day: payDay, pay_date: payDate, income_in_window: inWindow, enough: have >= total, gap_cents: Math.max(0, total - have) }
  };
}

// ---------- préstamos ----------

export interface LoanView extends Loan {
  balance_cents: number; pct: number; days_to_due: number | null; overdue: boolean;
  /** préstamos en cuotas (ESAN 4/24): cuota, cuántas van pagadas, la próxima y cuándo termina */
  installment_cents: number | null; paid_installments: number | null; next_installment_due: Ymd | null; ends: Ymd | null;
}

function installmentDue(loanDate: Ymd, k: number): Ymd {
  const m = addMonths(monthOf(loanDate), k);
  return `${m}-${String(Math.min(dayOfMonth(loanDate), daysInMonth(m))).padStart(2, '0')}`;
}

export function loanView(l: Loan, today: Ymd): LoanView {
  const balance = Math.max(0, l.amount_cents - l.paid_cents);
  const days = l.due_date ? Math.round((dayStart(l.due_date).getTime() - dayStart(today).getTime()) / 86400000) : null;
  let installment_cents: number | null = null, paid_installments: number | null = null, next_installment_due: Ymd | null = null, ends: Ymd | null = null;
  if (l.installments && l.installments > 1) {
    installment_cents = Math.ceil(l.amount_cents / l.installments);
    paid_installments = Math.min(l.installments, Math.floor(l.paid_cents / installment_cents));
    ends = installmentDue(l.loan_date, l.installments);
    next_installment_due = l.status === 'activo' && paid_installments < l.installments ? installmentDue(l.loan_date, paid_installments + 1) : null;
  }
  return { ...l, balance_cents: balance, pct: l.amount_cents > 0 ? Math.min(100, Math.round((l.paid_cents / l.amount_cents) * 100)) : 0, days_to_due: days, overdue: l.status === 'activo' && days !== null && days < 0, installment_cents, paid_installments, next_installment_due, ends };
}

export interface LoansReduction {
  months: { month: string; label: string; debo_cents: number; me_deben_cents: number; by_person: Record<string, number>; forecast: boolean }[];
  persons: string[];                 // personas a las que debes (orden por saldo actual)
  free_date: Ymd | null;             // cuándo quedas libre de deuda (fin de cuotas, fecha pactada o a tu ritmo de pago)
  free_year: string | null;
  monthly_reduction_cents: number;   // cuánto bajó tu deuda al mes (promedio de los últimos 3 meses con datos)
}

/** Reducción de deudas · 12 meses atrás y hasta 12 adelante (punteado): saldo de lo que debes al cierre de cada mes, por persona */
export async function loansReduction(db: Db, userId: string, today: Ymd): Promise<LoansReduction> {
  const loans = await listLoans(db, userId);
  const ids = loans.map((l) => l.id);
  const pays = ids.length ? await many<{ loan_id: string; amount_cents: number; paid_at: string }>(db, `select loan_id, amount_cents, paid_at::text as paid_at from loan_payments where loan_id = any($1::uuid[])`, [ids]) : [];
  const balanceAt = (l: Loan, endYmd: Ymd): number => {
    if (l.loan_date > endYmd) return 0;
    if (l.settled_at && l.settled_at.slice(0, 10) <= endYmd) return 0;
    const paid = pays.filter((p) => p.loan_id === l.id && p.paid_at.slice(0, 10) <= endYmd).reduce((s, p) => s + p.amount_cents, 0);
    // saldados sin pagos registrados ("marcar saldado") ya cayeron arriba; si hay pagos parciales, se respetan
    return Math.max(0, l.amount_cents - Math.max(paid, endYmd >= today ? l.paid_cents : paid));
  };
  const months: LoansReduction['months'] = [];
  const cur = monthOf(today);
  for (let k = -11; k <= 0; k++) {
    const m = addMonths(cur, k);
    const end = k === 0 ? today : monthLastDay(m);
    const by_person: Record<string, number> = {};
    let debo = 0, md = 0;
    for (const l of loans) {
      const b = balanceAt(l, end);
      if (b <= 0) continue;
      if (l.direction === 'debo') { debo += b; by_person[l.person] = (by_person[l.person] ?? 0) + b; } else md += b;
    }
    months.push({ month: m, label: monthLabel(m).slice(0, 3), debo_cents: debo, me_deben_cents: md, by_person, forecast: false });
  }
  const persons = Object.entries(months[months.length - 1]!.by_person).sort((a, b) => b[1] - a[1]).map(([p]) => p);
  // ritmo de pago: promedio de las bajadas de los últimos 3 meses
  const drops: number[] = [];
  for (let i = months.length - 3; i < months.length; i++) { const prev = months[i - 1]; const m = months[i]; if (prev && m && prev.debo_cents > 0) drops.push(Math.max(0, prev.debo_cents - m.debo_cents)); }
  const rate = drops.length ? Math.round(drops.reduce((s, d) => s + d, 0) / drops.length) : 0;
  const activeDebo = loans.filter((l) => l.status === 'activo' && l.direction === 'debo');
  const nowDebo = months[months.length - 1]!.debo_cents;
  // libre de deuda: la fecha más lejana entre fin de cuotas / fecha pactada; si no hay, a tu ritmo
  let free: Ymd | null = null;
  for (const l of activeDebo) { const v = loanView(l, today); const e = v.ends ?? l.due_date; if (e && (!free || e > free)) free = e; }
  if (!free && nowDebo > 0 && rate > 0) free = monthLastDay(addMonths(cur, Math.ceil(nowDebo / rate)));
  // proyección punteada: baja al ritmo (o a las cuotas) hasta 12 meses
  let proj = nowDebo;
  const perMonth = rate > 0 ? rate : activeDebo.reduce((s, l) => s + (loanView(l, today).installment_cents ?? 0), 0);
  for (let k = 1; k <= 12 && proj > 0 && perMonth > 0; k++) {
    proj = Math.max(0, proj - perMonth);
    const m = addMonths(cur, k);
    months.push({ month: m, label: monthLabel(m).slice(0, 3), debo_cents: proj, me_deben_cents: 0, by_person: {}, forecast: true });
  }
  return { months, persons, free_date: free, free_year: free ? free.slice(0, 4) : nowDebo === 0 ? 'hoy' : null, monthly_reduction_cents: rate };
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

export interface CardStatement {
  cut: Ymd; month: string; pay_date: Ymd;
  purchases_cents: number; installments_cents: number; payments_cents: number;
  carried_cents: number;       // saldo del corte anterior que no se pagó a su fecha y pasó a este (R7.2)
  interest_cents: number;      // interés estimado sobre lo arrastrado (TEA de la tarjeta, un mes)
  total_cents: number;         // consumos + cuotas + arrastrado + interés
  pending_cents: number;       // total − pagos
  minimum_cents: number;       // pago mínimo estimado (cuotas del mes + min_pct % del resto; piso S/ 50)
  closed: boolean;
  by_person: Record<string, number>; // consumos del corte por etiqueta de persona (adicionales); "yo" = sin etiqueta
}
export interface CardInstallment { transaction_id: string; merchant: string; total_cents: number; installments: number; cuota_cents: number; paid_n: number; first_cut: Ymd; last_cut: Ymd; occurred_at: string }
export interface CardCycleTx { id: string; merchant: string; amount_cents: number; occurred_at: string; installments: number | null; person_tag: string | null; is_adjustment: boolean }

export interface CardRates { tea_pct: number; min_pct: number; monthly_rate: number }

/** TEA → tasa efectiva mensual: (1 + TEA)^(1/12) − 1 */
export function monthlyRateFromTea(teaPct: number): number {
  return Math.pow(1 + teaPct / 100, 1 / 12) - 1;
}
export function cardRates(s?: Pick<CardSettings, 'tea_pct' | 'min_pct'> | null): CardRates {
  const tea = s?.tea_pct ?? DEFAULT_TEA_PCT;
  return { tea_pct: tea, min_pct: s?.min_pct ?? DEFAULT_MIN_PCT, monthly_rate: monthlyRateFromTea(tea) };
}
/** Interés de un mes sobre un saldo, redondeado hacia arriba al centavo */
export function interestFor(cents: number, monthlyRate: number): number {
  return cents > 0 ? Math.ceil(cents * monthlyRate) : 0;
}
/** Proyección de lo que pasa al siguiente ciclo si de `pending` pagas `payment` (R7.2) */
export function rolloverProjection(pendingCents: number, paymentCents: number, rates: CardRates): { carried_cents: number; interest_cents: number; total_cents: number } {
  const carried = Math.max(0, pendingCents - Math.max(0, paymentCents));
  const interest = interestFor(carried, rates.monthly_rate);
  return { carried_cents: carried, interest_cents: interest, total_cents: carried + interest };
}
export const MIN_PAYMENT_FLOOR_CENTS = 5000;
/** Pago mínimo estimado: las cuotas del mes completas + min_pct % de lo revolvente; piso S/ 50; nunca más que lo pendiente */
export function minimumPayment(st: { pending_cents: number; installments_cents: number }, rates: CardRates): number {
  if (st.pending_cents <= 0) return 0;
  const cuotas = Math.min(st.pending_cents, Math.max(0, st.installments_cents));
  const revolvente = st.pending_cents - cuotas;
  const min = cuotas + Math.ceil((revolvente * rates.min_pct) / 100 / 100) * 100;
  return Math.min(st.pending_cents, Math.max(min, Math.min(st.pending_cents, MIN_PAYMENT_FLOOR_CENTS)));
}

export interface CardNextCycle {
  carried_cents: number;      // lo que pasa si no pagas más del corte cerrado
  interest_cents: number;     // interés estimado de un mes
  total_cents: number;        // cuánto será en la fecha de pago del siguiente corte
  monthly_rate_pct: number;
  closes: Ymd;                // próximo corte
  pay_date: Ymd;              // fecha de pago de ese corte
  partial: boolean;           // ya hubo un pago parcial del corte cerrado
  overdue: boolean;           // la fecha de pago del corte cerrado ya pasó
}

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
  rates: CardRates;
  next_cycle: CardNextCycle | null; // "Lo que pasa al siguiente ciclo" (R7.2): solo cuando el corte cerrado tiene saldo
  by_person: { person: string; amount_cents: number }[]; // ciclo en curso por persona ("yo" = tú)
  has_persons: boolean;           // hay consumos etiquetados por persona en la ventana mes a mes
}

export const ADJUSTMENT_MERCHANT = 'Ajuste de conciliación';
export const PERSON_ME = 'yo';

export function buildCardView(account: Account, rows: CardTxRow[], today: Ymd, tz: string, settings?: Pick<CardSettings, 'tea_pct' | 'min_pct'> | null): CardView {
  const rates = cardRates(settings);
  const cutDay = account.credit_cut_day ?? daysInMonth(monthOf(today));
  const payDay = account.credit_pay_day ?? cutDay;
  const lastCut = paymentStatementOf(addDays(today, 1), cutDay); // último corte ≤ hoy
  const nextCut = statementOf(addDays(lastCut, 1), cutDay);
  const map = new Map<Ymd, CardStatement>();
  const st = (cut: Ymd): CardStatement => {
    let s = map.get(cut);
    if (!s) { s = { cut, month: monthOf(cut), pay_date: payDateOf(cut, payDay), purchases_cents: 0, installments_cents: 0, payments_cents: 0, carried_cents: 0, interest_cents: 0, total_cents: 0, pending_cents: 0, minimum_cents: 0, closed: cut <= today, by_person: {} }; map.set(cut, s); }
    return s;
  };
  const installments: CardInstallment[] = [];
  let despues = 0, sinFacturar = 0; // cargos después del último corte · cuotas de compras anteriores que aún no llegan a un corte
  const historial = rows.some((r) => r.historial);
  const cycle: CardCycleTx[] = [];
  const persons = new Map<string, number>();
  for (const r of rows) {
    const d = todayYmd(r.occurred_at, tz);
    // ajuste de saldo hecho después del corte: es plata de este ciclo, no del pago que ya facturó el banco
    if ((r.type as string) === 'ajuste') {
      if (historial && d > lastCut) { despues += r.amount_home_cents; if (r.amount_home_cents > 0) { st(nextCut).purchases_cents += r.amount_home_cents; cycle.push({ id: r.id, merchant: 'Ajuste de saldo', amount_cents: r.amount_home_cents, occurred_at: r.occurred_at.toISOString(), installments: null, person_tag: null, is_adjustment: true }); } }
      continue;
    }
    const isCharge = r.account_id === account.id && r.type === 'gasto';
    const isPayment = (r.to_account_id === account.id && r.type === 'transferencia') || (r.account_id === account.id && r.type === 'ingreso');
    const isOutTransfer = r.account_id === account.id && r.type === 'transferencia'; // raro: plata que sale de la tarjeta (disposición de efectivo)
    if (isCharge || isOutTransfer) {
      const n = r.installments_total && r.installments_total > 1 ? r.installments_total : 1;
      const first = statementOf(d, cutDay);
      const who = r.person_tag?.trim() || PERSON_ME;
      if (d > lastCut) despues += r.amount_home_cents;
      if (n > 1) {
        const cuota = Math.round(r.amount_home_cents / n);
        let paidN = 0;
        for (let k = 0; k < n; k++) {
          const cut = cutDate(addMonths(monthOf(first), k), cutDay);
          const amt = k === n - 1 ? r.amount_home_cents - cuota * (n - 1) : cuota;
          st(cut).installments_cents += amt;
          if (cut <= lastCut) paidN++; else if (d <= lastCut) sinFacturar += amt;
        }
        installments.push({ transaction_id: r.id, merchant: r.merchant ?? 'Compra en cuotas', total_cents: r.amount_home_cents, installments: n, cuota_cents: cuota, paid_n: paidN, first_cut: first, last_cut: cutDate(addMonths(monthOf(first), n - 1), cutDay), occurred_at: r.occurred_at.toISOString() });
      } else {
        const sFirst = st(first);
        sFirst.purchases_cents += r.amount_home_cents;
        sFirst.by_person[who] = (sFirst.by_person[who] ?? 0) + r.amount_home_cents;
      }
      if (d > lastCut) {
        cycle.push({ id: r.id, merchant: r.merchant ?? 'Consumo', amount_cents: r.amount_home_cents, occurred_at: r.occurred_at.toISOString(), installments: n > 1 ? n : null, person_tag: r.person_tag, is_adjustment: r.merchant === ADJUSTMENT_MERCHANT });
        persons.set(who, (persons.get(who) ?? 0) + r.amount_home_cents);
      }
    } else if (isPayment) {
      st(paymentStatementOf(d, cutDay)).payments_cents += r.amount_home_cents;
    }
  }
  // asegurar los cortes de la ventana mes a mes
  for (let k = -3; k <= 6; k++) st(cutDate(addMonths(monthOf(lastCut), k), cutDay));
  // arrastre (R7.2): lo que un corte no pagó a su fecha pasa al siguiente con el interés de un mes
  const ordered = [...map.values()].sort((a, b) => (a.cut < b.cut ? -1 : 1));
  // lo pagado de más en un corte (adelantar el pago, o pagar el mismo día del corte) baja el siguiente; antes cubre la deuda con la que se
  // creó la tarjeta, que no está en ningún corte
  let deudaInicial = Math.max(0, -(account.opening_balance_cents ?? 0));
  // con historial importado no se recalcula el arrastre de años (esos intereses ya están en el historial): el último corte sale de la deuda de hoy
  const totalCorte = historial ? Math.max(0, Math.max(0, -account.balance_cents) - despues - sinFacturar + (map.get(lastCut)?.payments_cents ?? 0)) : 0;
  for (let i = 0; i < ordered.length; i++) {
    const s = ordered[i]!;
    if (historial && s.cut <= lastCut) {
      const propio = s.purchases_cents + s.installments_cents; const ultimo = s.cut === lastCut;
      if (ultimo) s.carried_cents = Math.max(0, totalCorte - propio);
      s.total_cents = ultimo ? totalCorte : propio; s.pending_cents = ultimo ? Math.max(0, s.total_cents - s.payments_cents) : 0; s.closed = true;
      s.minimum_cents = ultimo ? minimumPayment(s, rates) : 0;
      continue;
    }
    s.total_cents = s.purchases_cents + s.installments_cents + s.carried_cents + s.interest_cents;
    let sobra = s.payments_cents - s.total_cents;
    if (sobra > 0) { const x = Math.min(sobra, deudaInicial); deudaInicial -= x; sobra -= x; }
    if (sobra > 0 && s.cut <= lastCut && ordered[i + 1]) { s.payments_cents -= sobra; ordered[i + 1]!.payments_cents += sobra; }
    s.pending_cents = Math.max(0, s.total_cents - s.payments_cents);
    s.closed = s.cut <= today;
    s.minimum_cents = s.closed ? minimumPayment(s, rates) : 0;
    const next = ordered[i + 1];
    if (next && s.pending_cents > 0 && s.pay_date < today && next.cut <= today) {
      next.carried_cents = s.pending_cents;
      next.interest_cents = interestFor(s.pending_cents, rates.monthly_rate);
    }
  }
  const statements = ordered.filter((s) => s.cut >= cutDate(addMonths(monthOf(lastCut), -3), cutDay) && s.cut <= cutDate(addMonths(monthOf(lastCut), 6), cutDay));
  const closed = map.get(lastCut) ?? null;
  const current = map.get(nextCut) ?? null;
  const debt = Math.max(0, -account.balance_cents);
  const payIn = closed && closed.pending_cents > 0 ? Math.round((dayStart(closed.pay_date).getTime() - dayStart(today).getTime()) / 86400000) : null;
  let next_cycle: CardNextCycle | null = null;
  if (closed && closed.pending_cents > 0 && current) {
    const pr = rolloverProjection(closed.pending_cents, 0, rates);
    next_cycle = { ...pr, monthly_rate_pct: Math.round(rates.monthly_rate * 10000) / 100, closes: current.cut, pay_date: current.pay_date, partial: closed.payments_cents > 0, overdue: closed.pay_date < today };
  }
  const by_person = [...persons.entries()].map(([person, amount_cents]) => ({ person, amount_cents })).sort((a, b) => (a.person === PERSON_ME ? -1 : b.person === PERSON_ME ? 1 : b.amount_cents - a.amount_cents));
  return {
    account, cut_day: account.credit_cut_day, pay_day: account.credit_pay_day, limit_cents: account.credit_limit_cents,
    debt_cents: debt, available_cents: account.credit_limit_cents != null ? Math.max(0, account.credit_limit_cents - debt) : null,
    closed, current, statements, installments: installments.filter((i) => i.last_cut > lastCut), cycle_txs: cycle.reverse(), pay_in_days: payIn,
    committed_monthly_cents: current?.installments_cents ?? 0,
    rates, next_cycle, by_person, has_persons: statements.some((s) => Object.keys(s.by_person).some((k) => k !== PERSON_ME))
  };
}

export async function cardsView(db: Db, user: UserRow, now = new Date(), accounts?: Account[]): Promise<CardView[]> {
  const today = todayYmd(now, user.timezone);
  const accs = accounts ?? (await listAccounts(db, user.id));
  const cards = accs.filter((x) => x.type === 'credito');
  if (!cards.length) return [];
  const settings = await cardSettingsFor(db, user.id);
  const out: CardView[] = [];
  for (const a of cards) {
    out.push(buildCardView(a, await cardTransactions(db, user.id, a.id), today, user.timezone, settings.get(a.id) ?? null));
  }
  return out;
}

/** Lo que vence este mes por tarjeta (corte cerrado pendiente, con arrastre e interés): para resolver el compromiso "pago de tarjeta" (monto 0) */
export interface CardDue { cents: number; pay_date: Ymd | null }
/** Lo que vence del corte cerrado y su fecha, por tarjeta: así el pago de enero no muestra lo que recién toca en febrero */
export async function cardDues(db: Db, user: UserRow, now = new Date(), accounts?: Account[]): Promise<Map<string, CardDue>> {
  const cards = await cardsView(db, user, now, accounts);
  return new Map(cards.map((c) => [c.account.id, { cents: c.closed?.pending_cents ?? 0, pay_date: c.closed?.pay_date ?? null }]));
}
export async function cardDueByAccount(db: Db, user: UserRow, now = new Date(), accounts?: Account[]): Promise<Map<string, number>> {
  const cards = await cardsView(db, user, now, accounts);
  return new Map(cards.map((c) => [c.account.id, c.closed?.pending_cents ?? 0]));
}

// ---------- tarjetas: funciones para otros frentes ----------

export interface CardCycleInfo {
  account_id: string; name: string; cut_day: number | null; pay_day: number | null;
  last_cut: Ymd; next_cut: Ymd; days_to_cut: number; closed_today: boolean;   // closed_today: hoy es día de corte
  pay_date: Ymd; days_to_pay: number; pay_today: boolean;                       // del último corte cerrado
}

/** Fechas del ciclo de una tarjeta vistas desde `today` (para avisos: "cierra en 3 días", "hoy cerró tu tarjeta", "mañana vence el pago") */
export function cardCycleInfo(account: Pick<Account, 'id' | 'name' | 'credit_cut_day' | 'credit_pay_day'>, today: Ymd): CardCycleInfo {
  const cutDay = account.credit_cut_day ?? daysInMonth(monthOf(today));
  const payDay = account.credit_pay_day ?? cutDay;
  const lastCut = paymentStatementOf(addDays(today, 1), cutDay);
  const nextCut = statementOf(addDays(lastCut, 1), cutDay);
  const payDate = payDateOf(lastCut, payDay);
  const diff = (a: Ymd, b: Ymd) => Math.round((dayStart(a).getTime() - dayStart(b).getTime()) / 86400000);
  return {
    account_id: account.id, name: account.name, cut_day: account.credit_cut_day, pay_day: account.credit_pay_day,
    last_cut: lastCut, next_cut: nextCut, days_to_cut: diff(nextCut, today), closed_today: lastCut === today,
    pay_date: payDate, days_to_pay: diff(payDate, today), pay_today: payDate === today
  };
}

export interface CardNextCycleLine { account_id: string; name: string; debt_cents: number; due_cents: number; carried_cents: number; interest_cents: number; next_cycle_total_cents: number; pay_date: Ymd | null; tea_pct: number }

/** Por tarjeta: deuda, lo que vence este mes y lo que pasa al siguiente ciclo con su interés estimado. Patrimonio puede sumar `interest_cents` a Pasivos. */
export async function cardsNextCycle(db: Db, user: UserRow, now = new Date()): Promise<CardNextCycleLine[]> {
  const cards = await cardsView(db, user, now);
  return cards.map((c) => ({
    account_id: c.account.id, name: c.account.name, debt_cents: c.debt_cents, due_cents: c.closed?.pending_cents ?? 0,
    carried_cents: c.next_cycle?.carried_cents ?? 0, interest_cents: c.next_cycle?.interest_cents ?? 0, next_cycle_total_cents: c.next_cycle?.total_cents ?? 0,
    pay_date: c.next_cycle?.pay_date ?? null, tea_pct: c.rates.tea_pct
  }));
}
