// Resumen del mes de un usuario: Libre para gastar, Hoy, curva, estado, compromisos. Lo usan /api/home, /api/flow, /api/budgets y el bot.
import type { Db } from '../db/pool.js';
import { listAccounts, countsInTotals } from '../db/accounts.js';
import { categoryIndex, type CategoryIndex } from '../db/categories.js';
import { aggregateByDay, countByStatus, savingDelta, type DayAgg } from '../db/transactions.js';
import { effectiveBudgets } from '../db/budgets.js';
import { commitmentOccurrences, type Occurrence } from '../db/commitments.js';
import { listGoals } from '../db/misc.js';
import { goalCommitments, cardDues, type CardDue, type GoalCommitmentItem } from './metas.js';
import type { Account, Color, Goal, UserRow } from '../types.js';
import { monthInfo, type MonthInfo, type Ymd, dayOfMonth, addDays, weekMonday, weekdayLetter, monthOf, todayYmd, dayStart, dayEnd, monthLastDay } from '../dates.js';
import { formatMoney } from '../money.js';
import { color, hoy, libreParaGastar, libreCurve, libreForecast, ritmoPorDia, redDays, dayColors, streak, monthStatus, type HoyResult, type CurvePoint, type MonthStatusInput } from '../calc.js';

export interface MonthSummary {
  info: MonthInfo;
  accounts: Account[];
  idx: CategoryIndex;
  money: { disponible_cents: number; ahorrado_cents: number; total_cents: number };
  budgets: Map<string, number>;          // category_id → tope efectivo del mes
  budget_total_cents: number;
  budget_variable_cents: number;
  income_cents: number;                  // ingreso real (sin préstamo recuperado ni deuda contraída)
  income_total_cents: number;            // todo lo que entró
  income_other_cents: number;            // préstamo recuperado + deuda contraída
  saving_cents: number;                  // ahorro del mes (guardado − retirado), igual que en Flujo; puede ser negativo
  saving_in_cents: number;
  saving_out_cents: number;
  expense_cents: number;                 // gasto real (sin préstamo otorgado ni deuda devuelta)
  expense_other_cents: number;           // préstamo otorgado + deuda devuelta: salió, pero no es gasto
  variable_cents: number;                // gasto variable del mes
  variable_by_day: number[];             // índice d-1
  expense_by_day: number[];
  income_by_day: number[];
  spent_by_category: Map<string, number>; // por categoría raíz
  spent_by_account: Map<string, number>;
  commitments: ResolvedOccurrence[];     // del mes, con amount resuelto
  commitments_pending_cents: number;
  goals: Goal[];
  goals_pending_cents: number;
  goal_commitments: GoalCommitmentItem[]; // aportes de metas del mes como compromisos (módulo metas, P9)
  libre_cents: number;
  libre_per_day_cents: number;
  libre_month_start_cents: number;
  libre_used_pct: number;
  curve: CurvePoint[];
  curve_forecast: CurvePoint[];
  red_days: number[];
  day_colors: Color[];
  streak_days: number;
  today: HoyResult;
  status: ReturnType<typeof monthStatus>;
  pending: { por_confirmar: number; por_clasificar: number; total: number };
  card_commitments_cents: number;        // pagos fijos que se cobran en una tarjeta: no se restan del Libre de este mes, entran en el pago de la tarjeta
  expected_income_cents: number;         // sueldo fijo declarado que todavía no entra este mes: ya está sumado en el Libre
  expected_income_day: number | null;    // día de pago, si lo puso
  expected_income_late: boolean;         // ya pasó el día de pago y no se ve el sueldo
  card_payment: { name: string; due_in_days: number; amount_cents: number } | null;
}

/** Monto de una ocurrencia: si el compromiso no tiene monto y apunta a una tarjeta de crédito, es lo que vence este mes de esa tarjeta
 *  (corte cerrado pendiente, con el saldo arrastrado y su interés: frente calendario R7.2, `cardDueByAccount`); sin ese mapa, la deuda total. */
export function resolveCommitmentAmount(o: { amount_cents: number; account_id: string | null }, accounts: Account[], dueByCard?: Map<string, number>): number {
  if (o.amount_cents > 0) return o.amount_cents;
  const acc = accounts.find((a) => a.id === o.account_id);
  if (acc && acc.type === 'credito') return dueByCard?.has(acc.id) ? dueByCard.get(acc.id)! : Math.max(0, -acc.balance_cents);
  return o.amount_cents;
}

export type ResolvedOccurrence = Occurrence & { on_card?: boolean };
/** Montos del mes: el pago de la tarjeta vale lo que vence en ESE mes (si no toca nada, no se lista) y lo que se cobra en una tarjeta
 *  que ya tiene su pago en compromisos va marcado `on_card`: se paga junto con ella, no se resta dos veces. */
export function resolveOccurrences(occ: Occurrence[], accounts: Account[], dues: Map<string, CardDue>): ResolvedOccurrence[] {
  const cents = new Map([...dues].map(([k, v]) => [k, v.cents]));
  const esPago = (o: Occurrence) => (o.base_amount_cents ?? o.amount_cents) === 0;
  const tarjeta = (o: Occurrence) => accounts.find((a) => a.id === o.account_id && a.type === 'credito');
  const conPago = new Set(occ.filter((o) => esPago(o) && tarjeta(o)).map((o) => o.account_id));
  const out: ResolvedOccurrence[] = [];
  for (const o of occ) {
    const card = tarjeta(o);
    if (card && esPago(o)) {
      if (o.paid) { out.push({ ...o, amount_cents: resolveCommitmentAmount(o, accounts, cents) }); continue; }
      const due = dues.get(card.id);
      const toca = card.is_active && !!due?.pay_date && due.pay_date.slice(0, 7) === o.next_due.slice(0, 7);
      const amount = o.amount_cents > 0 ? o.amount_cents : toca ? due!.cents : 0;
      if (amount > 0) out.push({ ...o, amount_cents: amount });
      continue;
    }
    out.push(card && conPago.has(card.id) ? { ...o, on_card: true } : { ...o });
  }
  return out;
}

const ES_SUELDO = /sueldo|salario|planilla/i;
/** Sueldo fijo que todavía no entra este mes. Solo si el ingreso es fijo y declarado, y solo en el mes en curso. No se cuenta si cobra a fin de mes
 *  (día 25 en adelante) o si el sueldo ya entró en los últimos 7 días del mes anterior: esa plata ya está en sus cuentas. */
async function sueldoEsperado(db: Db, user: UserRow, info: ReturnType<typeof monthInfo>, now: Date, idx: CategoryIndex, aggs: DayAgg[], income: number): Promise<{ cents: number; day: number | null; late: boolean }> {
  const nada = { cents: 0, day: user.pay_day ?? null, late: false };
  const fijo = user.monthly_income_cents ?? 0;
  const hoyMes = monthInfo(now, user.timezone).month;
  if (user.income_variable || fijo <= 0 || info.month !== hoyMes || (user.pay_day ?? 0) >= 25) return nada;
  const sueldo = (xs: DayAgg[]) => xs.filter((a) => a.type === 'ingreso' && ES_SUELDO.test(idx.root(a.category_id)?.name ?? '')).reduce((s, a) => s + a.amount_cents, 0);
  const entro = Math.max(sueldo(aggs), income >= fijo * 0.85 ? income : 0);
  if (entro >= fijo * 0.85) return nada;
  const antes = await aggregateByDay(db, user.id, user.timezone, dayStart(addDays(info.first, -7), user.timezone), info.start);
  if (sueldo(antes) >= fijo * 0.5) return nada;
  return { cents: fijo - entro, day: user.pay_day ?? null, late: !!user.pay_day && dayOfMonth(info.today) > user.pay_day };
}

export function classifyAgg(a: DayAgg, idx: CategoryIndex): { root: string | null; fixed: boolean } {
  const root = idx.root(a.category_id);
  return { root: root?.id ?? null, fixed: idx.isFixed(a.category_id) };
}

export async function monthSummary(db: Db, user: UserRow, now = new Date(), month?: string): Promise<MonthSummary> {
  const tz = user.timezone;
  const info = monthInfo(now, tz, month);
  const [accounts, idx, budgets, aggs, occ, goals, goalComm, pendingCounts] = await Promise.all([
    listAccounts(db, user.id),
    categoryIndex(db, user.id),
    effectiveBudgets(db, user.id, info.month),
    aggregateByDay(db, user.id, tz, info.start, info.end),
    commitmentOccurrences(db, user.id, info.first, info.last),
    listGoals(db, user.id),
    goalCommitments(db, user, info.month, now),
    countByStatus(db, user.id)
  ]);

  // dinero
  // las cuentas ligadas (Yape → BCP) muestran el saldo de su madre: no se suman dos veces
  const disponible = accounts.filter((a) => a.kind === 'gastar' && countsInTotals(a)).reduce((s, a) => s + a.balance_cents, 0);
  const ahorrado = accounts.filter((a) => a.kind === 'guardar' && countsInTotals(a)).reduce((s, a) => s + a.balance_cents, 0);

  // presupuestos
  let budget_total = 0;
  let budget_variable = 0;
  for (const [catId, limit] of budgets) {
    budget_total += limit;
    if (!idx.isFixed(catId)) budget_variable += limit;
  }

  // agregados del mes
  const dim = info.days_in_month;
  const variable_by_day = new Array<number>(dim).fill(0);
  const expense_by_day = new Array<number>(dim).fill(0);
  const income_by_day = new Array<number>(dim).fill(0);
  const spent_by_category = new Map<string, number>();
  const spent_by_account = new Map<string, number>();
  let income = 0;
  let incomeOther = 0;
  let expense = 0;
  let expenseOther = 0;
  let variable = 0;
  let savingIn = 0; let savingOut = 0; // lo que entró a sus ahorros e inversiones, y lo que retiró: el mismo "Ahorro" de Flujo
  for (const a of aggs) {
    const d = dayOfMonth(a.day);
    const ah = savingDelta(accounts, a);
    if (ah > 0) savingIn += ah; else savingOut -= ah;
    if (a.type === 'ingreso') {
      if (idx.isNonIncome(a.category_id)) { incomeOther += a.amount_cents; continue; }
      income += a.amount_cents; income_by_day[d - 1] += a.amount_cents; continue;
    }
    if (a.type !== 'gasto') continue;
    // préstamo otorgado / deuda devuelta: la plata salió, pero no es gasto del mes (va en "Además prestaste")
    if (idx.isNonExpense(a.category_id)) { expenseOther += a.amount_cents; continue; }
    expense += a.amount_cents;
    expense_by_day[d - 1] += a.amount_cents;
    const { root, fixed } = classifyAgg(a, idx);
    if (!fixed) { variable += a.amount_cents; variable_by_day[d - 1] += a.amount_cents; }
    const key = root ?? 'sin';
    spent_by_category.set(key, (spent_by_category.get(key) ?? 0) + a.amount_cents);
    if (a.account_id) spent_by_account.set(a.account_id, (spent_by_account.get(a.account_id) ?? 0) + a.amount_cents);
  }

  // compromisos y metas pendientes. El "pago de tarjeta" (compromiso sin monto sobre una tarjeta) vale lo que vence este mes (R7.2)
  const dues = accounts.some((a) => a.type === 'credito') ? await cardDues(db, user, now, accounts) : new Map<string, CardDue>();
  const commitments = resolveOccurrences(occ, accounts, dues);
  const commitments_pending = commitments.filter((o) => !o.paid && !o.on_card).reduce((s, o) => s + o.amount_cents, 0);
  const card_commitments = commitments.filter((o) => !o.paid && o.on_card).reduce((s, o) => s + o.amount_cents, 0);
  // metas (módulo metas, decisión P9): el aporte de cada periodo del ritmo (diario / semanal / mensual) entra como un compromiso más;
  // lo cubren los aportes registrados en goal_contributions (o un salto). Cálculo en services/metas.ts → goalCommitments.
  const goals_pending = goalComm.pending_cents;

  // Libre
  const dayIdx = Math.max(1, Math.min(info.day || 1, dim));
  const esp = await sueldoEsperado(db, user, info, now, idx, aggs, income);
  const { libre_cents, per_day_cents } = libreParaGastar(disponible + esp.cents, commitments_pending, goals_pending, Math.max(1, info.days_left));
  const libre_month_start = libre_cents + variable;
  const libre_used_pct = libre_month_start > 0 ? Math.min(100, Math.max(0, Math.round((variable / libre_month_start) * 100))) : 0;
  const curve = libreCurve(libre_month_start, variable_by_day, dayIdx);
  const rate = ritmoPorDia(variable, dayIdx);
  const curve_forecast = libreForecast(libre_cents, rate, dayIdx, dim);
  const conMeta = budget_variable > 0; // sin presupuesto variable no hay días buenos ni malos
  const reds = !conMeta ? [] : redDays(budget_variable, variable_by_day, dayIdx, dim, user.income_variable);
  const colors = !conMeta ? [] : dayColors(budget_variable, variable_by_day, dayIdx, dim, user.income_variable);

  // Hoy
  const spentToday = info.days_left > 0 ? variable_by_day[dayIdx - 1] : 0;
  const spentBefore = variable - spentToday;
  const today = hoy(budget_variable, spentBefore, spentToday, Math.max(1, info.days_left), user.income_variable);

  const status = monthStatus({ budgetTotalCents: budget_total, spentCents: expense, incomeCents: income, day: dayIdx, daysInMonth: dim } satisfies MonthStatusInput);

  // pago de tarjeta más próximo
  let card_payment: MonthSummary['card_payment'] = null;
  for (const a of accounts) {
    if (a.type !== 'credito' || !a.credit_pay_day || a.balance_cents >= 0) continue;
    const due = dues.get(a.id);
    if (!a.is_active || !due?.pay_date || due.cents <= 0) continue; // lo que toca pagar del corte cerrado, no toda la deuda
    const due_in_days = Math.round((Date.parse(due.pay_date) - Date.parse(info.today)) / 86400000);
    const cand = { name: a.name, due_in_days, amount_cents: due.cents }; // la web antepone "Pago"
    if (!card_payment || cand.due_in_days < card_payment.due_in_days) card_payment = cand;
  }

  return {
    info, accounts, idx,
    money: { disponible_cents: disponible, ahorrado_cents: ahorrado, total_cents: disponible + ahorrado },
    budgets, budget_total_cents: budget_total, budget_variable_cents: budget_variable,
    income_cents: income, income_total_cents: income + incomeOther, income_other_cents: incomeOther, saving_cents: savingIn - savingOut, saving_in_cents: savingIn, saving_out_cents: savingOut, expense_cents: expense, expense_other_cents: expenseOther, variable_cents: variable,
    variable_by_day, expense_by_day, income_by_day, spent_by_category, spent_by_account,
    commitments, commitments_pending_cents: commitments_pending, card_commitments_cents: card_commitments,
    expected_income_cents: esp.cents, expected_income_day: esp.day, expected_income_late: esp.late, goals, goals_pending_cents: goals_pending, goal_commitments: goalComm.items,
    libre_cents, libre_per_day_cents: per_day_cents, libre_month_start_cents: libre_month_start, libre_used_pct,
    curve, curve_forecast, red_days: reds, day_colors: colors, streak_days: streak(colors), today, status, // sin presupuesto no hay nada que cumplir: no hay racha
    pending: { ...pendingCounts, total: pendingCounts.por_confirmar + pendingCounts.por_clasificar },
    card_payment
  };
}

/** Compromisos del mes para mostrar: primero los pendientes por fecha, después los pagados */
export function orderCommitments<T extends { paid: boolean; next_due: string }>(list: T[]): T[] {
  const byDate = (a: T, b: T) => (a.next_due < b.next_due ? -1 : a.next_due > b.next_due ? 1 : 0);
  return [...list.filter((o) => !o.paid).sort(byDate), ...list.filter((o) => o.paid).sort(byDate)];
}

/** Semana L..D de la semana actual con el color de cada día (null para días futuros o fuera del mes resumido) */
export function weekColors(s: MonthSummary): { weekday: ReturnType<typeof weekdayLetter>; color: Color | null; is_today: boolean; date: Ymd }[] {
  const today = s.info.today;
  const monday = weekMonday(today);
  const out = [] as { weekday: ReturnType<typeof weekdayLetter>; color: Color | null; is_today: boolean; date: Ymd }[];
  for (let i = 0; i < 7; i++) {
    const d = addDays(monday, i);
    let c: Color | null = null;
    if (d <= today && monthOf(d) === s.info.month) c = s.day_colors[dayOfMonth(d) - 1] ?? null;
    out.push({ weekday: weekdayLetter(d), color: c, is_today: d === today, date: d });
  }
  return out;
}

export interface BudgetItem {
  category: { id: string; name: string; emoji: string; is_fixed: boolean };
  limit_cents: number;
  used_cents: number;
  pct: number;
  color: Color;
  message: string;
}

export function budgetItems(s: MonthSummary, incomeVariable: boolean): { total_cents: number; used_cents: number; pct: number; items: BudgetItem[] } {
  const items: BudgetItem[] = [];
  let used_total = 0;
  for (const [catId, limit] of s.budgets) {
    const cat = s.idx.get(catId);
    if (!cat) continue;
    const used = s.spent_by_category.get(catId) ?? 0;
    used_total += used;
    const p = limit > 0 ? Math.round((used / limit) * 100) : used > 0 ? 100 : 0;
    // fijos: pagar lo previsto es normal (verde); solo se pone rojo si se pasó del tope
    const c = cat.is_fixed ? (used > limit ? 'rojo' : 'verde') : color(p, incomeVariable);
    const left = limit - used;
    const variable = left >= 0 ? `Te quedan ${formatMoney(left, { compact: true })}` : `Te pasaste por ${formatMoney(-left, { compact: true })}`;
    // fijos: lo que importa es si ya se pagó (gasto registrado en la categoría este mes)
    const message = cat.is_fixed ? (used >= limit && limit > 0 ? 'Pagado ✓' : used > 0 ? `Pagado ${formatMoney(used, { compact: true })} de ${formatMoney(limit, { compact: true })}` : 'Pendiente') : variable;
    items.push({ category: { id: cat.id, name: cat.name, emoji: cat.emoji, is_fixed: cat.is_fixed }, limit_cents: limit, used_cents: used, pct: p, color: c, message });
  }
  items.sort((a, b) => b.pct - a.pct);
  const total = s.budget_total_cents;
  return { total_cents: total, used_cents: used_total, pct: total > 0 ? Math.round((used_total / total) * 100) : 0, items };
}

/** Rango [from, to) y lista de días de un periodo relativo a `now` */
export function periodDays(period: 'hoy' | '7dias' | 'mes' | 'anio', now: Date, tz: string, ref?: Ymd): { from: Date; to: Date; days: Ymd[]; label: string; prev_label: string; prevFrom: Date; prevTo: Date } {
  const today = ref ?? todayYmd(now, tz);
  if (period === 'hoy') {
    return { from: dayStart(today, tz), to: dayEnd(today, tz), days: [today], label: 'Hoy', prev_label: 'Ayer', prevFrom: dayStart(addDays(today, -1), tz), prevTo: dayStart(today, tz) };
  }
  if (period === '7dias') {
    const start = addDays(today, -6);
    const days: Ymd[] = [];
    for (let i = 0; i < 7; i++) days.push(addDays(start, i));
    return { from: dayStart(start, tz), to: dayEnd(today, tz), days, label: 'Últimos 7 días', prev_label: '7 días anteriores', prevFrom: dayStart(addDays(start, -7), tz), prevTo: dayStart(start, tz) };
  }
  if (period === 'mes') {
    const m = monthInfo(dayStart(today, tz), tz);
    const days: Ymd[] = [];
    for (let d = 1; d <= m.days_in_month; d++) days.push(`${m.month}-${String(d).padStart(2, '0')}`);
    const pm = monthInfo(dayStart(addDays(m.first, -1), tz), tz, monthOf(addDays(m.first, -1)));
    return { from: m.start, to: m.end, days, label: monthLabelCap(m.month), prev_label: monthLabelCap(pm.month), prevFrom: pm.start, prevTo: pm.end };
  }
  const y = today.slice(0, 4);
  const days: Ymd[] = [];
  for (let mm = 1; mm <= 12; mm++) days.push(`${y}-${String(mm).padStart(2, '0')}-01`);
  const py = String(Number(y) - 1);
  return { from: dayStart(`${y}-01-01`, tz), to: dayEnd(`${y}-12-31`, tz), days, label: y, prev_label: py, prevFrom: dayStart(`${py}-01-01`, tz), prevTo: dayEnd(`${py}-12-31`, tz) };
}

function monthLabelCap(month: string): string {
  const names = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  return names[Number(month.slice(5, 7)) - 1];
}

export { monthLastDay };
