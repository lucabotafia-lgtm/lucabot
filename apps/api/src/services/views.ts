// Construye las respuestas de /api/home, /api/flow y /api/budgets a partir del resumen del núcleo
import {
  monthSummary, weekColors, orderCommitments, budgetItems, greeting, monthLabel, toUser, type UserRow, type Db, type MonthSummary,
  periodDays, aggregateByDay, listConfirmedRows, classifyAgg, isHormiga, rule503020, monthStatus, color, dayLabel, weekdayLetter, monthInfo,
  effectiveBudgets, categoryIndex, listAccounts, todayYmd, dayOfMonth, type Nature, type Ymd, commitmentOccurrences, resolveCommitmentAmount, addDays,
  type Account, type Goal
} from '@lucabot/core';

/** Emoji por tipo de cuenta (la web lo muestra delante del nombre) */
const ACCOUNT_EMOJI: Record<Account['type'], string> = { efectivo: '💵', billetera: '📱', debito: '💳', credito: '💳', ahorro: '🏦', inversion: '📈' };

/** Cuenta tal como la pide la web (PEDIDO WEB 4): `purpose` = `kind` y `emoji` derivado del tipo. Se conservan los campos de la tabla. */
export function accountView(a: Account) {
  return { ...a, bank: a.bank ?? '', purpose: a.kind, emoji: ACCOUNT_EMOJI[a.type] ?? '💳' };
}

/** Meta tal como la pide la web (PEDIDO WEB 6): `next_date` = próximo aporte (día 1 del mes siguiente si hay aporte mensual; si no, la fecha límite). */
export function goalView(g: Goal, now = new Date(), tz = 'America/Lima') {
  const next = monthInfo(now, tz);
  const next_date = g.monthly_cents > 0 && g.saved_cents < g.target_cents ? addDays(next.last, 1) : g.deadline;
  return { ...g, next_date };
}

export async function homeView(db: Db, user: UserRow, now = new Date()) {
  const s = await monthSummary(db, user, now);
  // compromisos del mes: primero los pendientes por fecha, después los pagados
  const ordered = orderCommitments(s.commitments);
  const top3 = ordered.slice(0, 3);
  return {
    user: toUser(user),
    greeting: greeting(user.name, now, user.timezone),
    month: {
      label: monthLabel(s.info.month),
      day: s.info.day,
      days_in_month: s.info.days_in_month,
      days_left: s.info.days_left,
      libre_cents: s.libre_cents,
      libre_per_day_cents: s.libre_per_day_cents,
      libre_month_start_cents: s.libre_month_start_cents,
      libre_used_pct: s.libre_used_pct,
      libre_used_color: color(s.libre_used_pct, user.income_variable),
      income_cents: s.income_cents,
      income_total_cents: s.income_total_cents,
      expense_cents: s.expense_cents,
      budget_total_cents: s.budget_total_cents,
      budget_used_cents: s.expense_cents,
      budget_pct: s.budget_total_cents > 0 ? Math.round((s.expense_cents / s.budget_total_cents) * 100) : 0,
      status: { color: s.status.color, title: s.status.title, detail: s.status.detail },
      curve: s.curve,
      curve_forecast: s.curve_forecast,
      red_days: s.red_days
    },
    today: {
      spent_cents: s.today.spent_cents,
      goal_cents: s.today.goal_cents,
      pct: s.today.pct,
      color: s.today.color,
      left_cents: s.today.left_cents,
      streak_days: s.streak_days,
      week: weekColors(s).map(({ weekday, color: c, is_today }) => ({ weekday, color: c, is_today }))
    },
    pending: { ...s.pending, ...(s.card_payment ? { card_payment: s.card_payment } : {}) },
    money: s.money,
    commitments: top3.map((o) => ({ id: o.id, name: o.name, emoji: o.emoji, amount_cents: o.amount_cents, due_date: o.next_due, paid: o.paid })),
    commitments_total: s.commitments.length
  };
}

export async function budgetsView(db: Db, user: UserRow, month: string, now = new Date()) {
  const s = await monthSummary(db, user, now, month);
  const b = budgetItems(s, user.income_variable);
  return { month: s.info.month, ...b };
}

export type FlowPeriod = 'hoy' | '7dias' | 'mes' | 'anio';

export async function flowView(db: Db, user: UserRow, period: FlowPeriod, ref?: Ymd, account?: string, now = new Date()) {
  const tz = user.timezone;
  const p = periodDays(period, now, tz, ref);
  const [aggs, idx, accounts] = await Promise.all([aggregateByDay(db, user.id, tz, p.from, p.to), categoryIndex(db, user.id), listAccounts(db, user.id)]);
  const rows = (await listConfirmedRows(db, user.id, p.from, p.to)).filter((r) => !account || r.account_id === account || r.to_account_id === account);
  const filtered = aggs.filter((a) => !account || a.account_id === account || a.to_account_id === account);

  const refMonthInfo = monthInfo(now, tz, (ref ?? todayYmd(now, tz)).slice(0, 7));
  const budgets = await effectiveBudgets(db, user.id, refMonthInfo.month);
  let budget_total = 0;
  for (const v of budgets.values()) budget_total += v;
  const budgetPerDay = Math.round(budget_total / refMonthInfo.days_in_month);

  const keyOf = (day: Ymd) => (period === 'anio' ? day.slice(0, 7) : day);
  const series = p.days.map((d) => ({ key: keyOf(d), label: period === 'anio' ? monthLabel(d).slice(0, 3) : period === 'mes' ? String(dayOfMonth(d)) : `${weekdayLetter(d)} ${dayOfMonth(d)}`, income_cents: 0, expense_cents: 0, saving_cents: 0, budget_cents: period === 'anio' ? budget_total : budgetPerDay, is_today: d === p.days.find((x) => x === todayYmd(now, tz)) }));
  const byKey = new Map(series.map((s) => [s.key, s]));
  const byCat = new Map<string, number>();
  const byAcc = new Map<string, number>();
  const byNature: Record<Nature, number> = { necesidad: 0, gusto: 0, ahorro: 0 };
  const byIncomeType = new Map<string, number>();
  let income = 0;
  let incomeTotal = 0;
  let expense = 0;
  let expenseOther = 0; // préstamo otorgado / deuda devuelta: salió, pero no es gasto (mismo criterio que monthSummary)
  let saving_transfers = 0;
  for (const a of filtered) {
    const s = byKey.get(keyOf(a.day));
    if (a.type === 'ingreso') {
      const k = a.category_id ?? 'sin';
      byIncomeType.set(k, (byIncomeType.get(k) ?? 0) + a.amount_cents);
      incomeTotal += a.amount_cents;
      if (idx.isNonIncome(a.category_id)) continue; // préstamo recuperado / deuda contraída: entra, pero no es ingreso real
      income += a.amount_cents;
      if (s) s.income_cents += a.amount_cents;
      continue;
    }
    if (a.type === 'transferencia') {
      // ahorro = plata que pasó a una cuenta "para guardar" (no es gasto)
      const to = accounts.find((x) => x.id === a.to_account_id);
      if (to?.kind === 'guardar') { saving_transfers += a.amount_cents; if (s) s.saving_cents += a.amount_cents; }
      continue;
    }
    if (idx.isNonExpense(a.category_id)) { expenseOther += a.amount_cents; continue; }
    expense += a.amount_cents;
    if (s) s.expense_cents += a.amount_cents;
    const { root } = classifyAgg(a, idx);
    const k = root ?? 'sin';
    byCat.set(k, (byCat.get(k) ?? 0) + a.amount_cents);
    if (a.account_id) byAcc.set(a.account_id, (byAcc.get(a.account_id) ?? 0) + a.amount_cents);
    const n = idx.nature(a.category_id);
    if (n) byNature[n] += a.amount_cents;
  }
  byNature.ahorro += saving_transfers;
  const income_by_type = [...byIncomeType.entries()]
    .map(([id, amount]) => { const c = idx.get(id); return { id, name: c?.name ?? 'Otros ingresos', emoji: c?.emoji ?? '💰', amount_cents: amount }; })
    .sort((a, b) => b.amount_cents - a.amount_cents);

  const by_category = [...byCat.entries()]
    .map(([id, amount]) => {
      const c = idx.get(id);
      const item: { category: { id: string; name: string; emoji: string }; amount_cents: number; pct: number; budget_cents?: number } = {
        category: c ? { id: c.id, name: c.name, emoji: c.emoji } : { id: 'sin', name: 'Por clasificar', emoji: '❔' },
        amount_cents: amount,
        pct: expense > 0 ? Math.round((amount / expense) * 100) : 0
      };
      if (period === 'mes' && budgets.has(id)) item.budget_cents = budgets.get(id);
      return item;
    })
    .sort((a, b) => b.amount_cents - a.amount_cents);
  const by_account = [...byAcc.entries()]
    .map(([id, amount]) => {
      const a = accounts.find((x) => x.id === id);
      return { account: { id, name: a?.name ?? 'Cuenta', bank: a?.bank ?? null }, amount_cents: amount, pct: expense > 0 ? Math.round((amount / expense) * 100) : 0 };
    })
    .sort((a, b) => b.amount_cents - a.amount_cents);

  const hormigaRows = rows.filter((r) => r.type === 'gasto' && isHormiga(r.amount_home_cents, idx.isFixed(r.category_id)));
  const hormiga = { amount_cents: hormigaRows.reduce((s, r) => s + r.amount_home_cents, 0), count: hormigaRows.length };

  const out: Record<string, unknown> = {
    period,
    label: p.label,
    prev_label: p.prev_label,
    totals: { income_cents: income, income_total_cents: incomeTotal, expense_cents: expense, expense_other_cents: expenseOther, saving_cents: saving_transfers, budget_cents: period === 'anio' ? budget_total * 12 : period === 'mes' ? budget_total : budgetPerDay * p.days.length },
    series: series.map(({ key: _k, ...rest }) => rest),
    by_category,
    by_account,
    income_by_type,
    hormiga
  };
  if (period === 'hoy') {
    // línea de tiempo del día: gastos en orden de hora (hora local del usuario)
    const fmt = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: 'numeric', minute: '2-digit', hour12: false });
    out.day_timeline = rows
      .filter((r) => r.type === 'gasto')
      .sort((a, b) => a.occurred_at.getTime() - b.occurred_at.getTime())
      .map((r) => {
        const parts = fmt.formatToParts(r.occurred_at);
        const hh = Number(parts.find((x) => x.type === 'hour')?.value ?? 0) % 24;
        const mm = parts.find((x) => x.type === 'minute')?.value ?? '00';
        return { time: `${hh}:${mm}`, label: r.merchant ?? r.cat_name ?? r.note ?? 'Gasto', emoji: r.cat_emoji ?? '❔', amount_cents: r.amount_home_cents };
      });
  }
  if (period === 'mes') {
    const s = await monthSummary(db, user, now, refMonthInfo.month);
    out.libre_curve = [...s.curve.map((c) => ({ ...c, forecast: false })), ...s.curve_forecast.slice(1).map((c) => ({ ...c, forecast: true }))];
    out.rule_503020 = rule503020(byNature, income);
    out.status = { color: s.status.color, title: s.status.title, detail: s.status.detail };
  } else {
    // estado del periodo: gasto contra el tope prorrateado del periodo
    const budgetPeriod = period === 'anio' ? budget_total * 12 : budgetPerDay * p.days.length;
    const daysElapsed = period === 'anio' ? Math.max(1, Number((ref ?? todayYmd(now, tz)).slice(5, 7))) : p.days.filter((d) => d <= todayYmd(now, tz)).length || 1;
    const st = monthStatus({ budgetTotalCents: budgetPeriod, spentCents: expense, incomeCents: income, day: daysElapsed, daysInMonth: period === 'anio' ? 12 : p.days.length });
    out.status = { color: st.color, title: st.title, detail: st.detail };
    if (income > 0) out.rule_503020 = rule503020(byNature, income);
  }
  return out;
}

/** Compromisos del mes en curso (pagados y pendientes, PEDIDO WEB 7) más los que vencen en los próximos `days` días. */
export async function upcomingCommitments(db: Db, user: UserRow, days = 30, now = new Date()) {
  const today = todayYmd(now, user.timezone);
  const first = monthInfo(now, user.timezone).first;
  const accounts = await listAccounts(db, user.id);
  const occ = await commitmentOccurrences(db, user.id, first, addDays(today, days));
  return occ.map((o) => ({ ...o, amount_cents: resolveCommitmentAmount(o, accounts) }));
}

export { color, dayLabel, type MonthSummary };
