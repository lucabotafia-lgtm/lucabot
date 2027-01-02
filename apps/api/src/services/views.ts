// Construye las respuestas de /api/home, /api/flow y /api/budgets a partir del resumen del núcleo
import {
  monthSummary, weekColors, orderCommitments, budgetItems, greeting, monthLabel, toUser, type UserRow, type Db, type MonthSummary,
  periodDays, aggregateByDay, listConfirmedRows, classifyAgg, isHormiga, rule503020, monthStatus, color, dayLabel, weekdayLetter, monthInfo,
  effectiveBudgets, categoryIndex, listAccounts, todayYmd, dayOfMonth, type Nature, type Ymd, commitmentOccurrences, resolveOccurrences, addDays, cardDues, cardsView, cardTransactions, type CardView,
  type Account, type Goal,
  savingDelta,
  // frente home
  listSuggestions, countUnread, hasHomeMark, reporteListo, cierreMes, repasoMesAnterior, comoVienes, agruparPresupuesto, excepcionesPorMes, proponerExcepciones,
  effectiveBudgetsDetail, sharedPartForMonth, weekdayOf, formatMoney, countByStatus, weekdayLetter as letraDia, type DayAgg, type GroupInput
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
  const ordered = orderCommitments(s.commitments.filter((o) => !o.on_card)); // solo lo que sale de sus cuentas; lo de la tarjeta vive en Tarjetas
  const top = ordered.slice(0, 8); // la lista corta del inicio: entran todos los de un mes normal, también el pago de la tarjeta
  // frente home: sugerencias nuevas del coach, tarjeta "Reporte listo" (día 1 al 7, hasta abrirlo) y cierre de mes con sobrante (día 1 al 3)
  const [suggestions, repListo, cierre] = await Promise.all([
    listSuggestions(db, user.id).catch(() => []),
    s.info.day <= 7 ? reporteListo(db, user, now).catch(() => null) : Promise.resolve(null),
    s.info.day <= 3 ? cierreMes(db, user, now).catch(() => null) : Promise.resolve(null)
  ]);
  const line_alerts = s.card_commitments_cents > 0 ? [...(await cardCharges(db, user, now).catch(() => new Map())).values()].map((x) => x.alert).filter((x): x is LineAlert => !!x) : [];
  const suggestions_new = suggestions.filter((x) => x.status === 'nueva').length;
  let report_ready: (NonNullable<typeof repListo> & { href: string }) | null = null;
  if (repListo && repListo.expense_cents > 0 && !(await hasHomeMark(db, user.id, `reporte:${repListo.month}`))) report_ready = { ...repListo, href: `/reportes?mes=${repListo.month}` };
  let month_close: NonNullable<typeof cierre> | null = null;
  if (cierre && cierre.sobrante_cents > 0 && !(await hasHomeMark(db, user.id, `cierre:${cierre.month}`))) month_close = cierre;
  const usd_cents = s.accounts.filter((a) => a.currency === 'USD' && !a.linked_to && a.type !== 'credito').reduce((t, a) => t + a.balance_cents, 0);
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
      libre_parts: { disponible_cents: s.money.disponible_cents, expected_income_cents: s.expected_income_cents, expected_income_day: s.expected_income_day, expected_income_late: s.expected_income_late, commitments_cents: s.commitments_pending_cents, goals_cents: s.goals_pending_cents, card_commitments_cents: s.card_commitments_cents },
      libre_month_start_cents: s.libre_month_start_cents,
      libre_used_pct: s.libre_used_pct,
      libre_used_color: color(s.libre_used_pct, user.income_variable),
      income_cents: s.income_cents,
      income_total_cents: s.income_total_cents,
      expense_cents: s.expense_cents,
      saving_cents: s.saving_cents,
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
      has_goal: s.today.has_goal,
      pct: s.today.pct,
      color: s.today.color,
      left_cents: s.today.left_cents,
      streak_days: s.streak_days,
      week: weekColors(s).map(({ weekday, color: c, is_today }) => ({ weekday, color: c, is_today }))
    },
    pending: { ...s.pending, line_alerts, ...(s.card_payment ? { card_payment: s.card_payment } : {}), suggestions_new },
    money: { ...s.money, ...(usd_cents > 0 ? { usd_cents } : {}) },
    commitments: top.map((o) => ({ id: o.id, name: o.name, emoji: o.emoji, amount_cents: o.amount_cents, due_date: o.next_due, paid: o.paid, ...(o.on_card ? { on_card: true } : {}) })),
    commitments_total: ordered.length,
    next_taken: await nextTaken(db, user, now).catch(() => null),
    card_charges: { count: s.commitments.filter((o) => o.on_card && !o.paid).length, amount_cents: s.card_commitments_cents },
    report_ready,
    month_close
  };
}

/** Bolitas de la barra inferior y lateral (N2): Trans. = por confirmar + por clasificar · Más = avisos sin leer · Asesor = sugerencias nuevas. */
export async function badgesView(db: Db, user: UserRow, now = new Date()) {
  const [pend, unread, suggestions] = await Promise.all([countByStatus(db, user.id), countUnread(db, user.id, now).catch(() => 0), listSuggestions(db, user.id).catch(() => [])]);
  return { trans: pend.por_confirmar + pend.por_clasificar, mas: unread, asesor: suggestions.filter((x) => x.status === 'nueva').length };
}

export async function budgetsView(db: Db, user: UserRow, month: string, now = new Date()) {
  const s = await monthSummary(db, user, now, month);
  const b = budgetItems(s, user.income_variable);
  return { month: s.info.month, ...b };
}

/** Presupuestos como el Preview (frente home, P12 v4): la vista base más grupos por naturaleza, 50/30/20, repaso, excepciones y "Cómo vienes". */
export async function budgetsFullView(db: Db, user: UserRow, month: string, now = new Date()) {
  const s = await monthSummary(db, user, now, month);
  const b = budgetItems(s, user.income_variable);
  const [detail, repaso, history, exceptions, proposals] = await Promise.all([
    effectiveBudgetsDetail(db, user.id, s.info.month),
    repasoMesAnterior(db, user, s.info.month, s.idx),
    comoVienes(db, user, s.info.month, 6, s.idx),
    excepcionesPorMes(db, user, s.info.month, s.idx),
    proponerExcepciones(db, user, s.info.month, s.idx).catch(() => [])
  ]);
  const items = b.items.map((i) => { const d = detail.get(i.category.id); return { ...i, origin: d?.origin ?? 'base', base_cents: d?.base_cents ?? null }; });
  // ahorro del mes: transferencias a cuentas "para guardar" + aportes de metas registrados
  const saving_cents = s.goal_commitments.reduce((t, g) => t + g.covered_cents, 0);
  const income = s.income_cents > 0 ? s.income_cents : (user.monthly_income_cents ?? 0);
  // el plan se mide contra el ingreso del mes completo aunque todavía no haya llegado todo
  const plan_income = Math.max(income, user.monthly_income_cents ?? 0);
  const groups = agruparPresupuesto(
    items.map((i): GroupInput => ({ id: i.category.id, name: i.category.name, emoji: i.category.emoji, limit_cents: i.limit_cents, used_cents: i.used_cents, pct: i.pct, color: i.color, message: i.message, is_fixed: i.category.is_fixed, nature: s.idx.nature(i.category.id), origin: i.origin, base_cents: i.base_cents })),
    income,
    { saving_cents, goals: s.goal_commitments.map((g) => ({ id: g.goal.id, name: g.goal.name, emoji: g.goal.emoji, monthly_cents: g.amount_cents, contributed_cents: g.covered_cents })) },
    // el pago de la tarjeta no entra: lo comprado con ella ya cuenta en su categoría
    s.commitments.filter((o) => o.amount_cents > 0 && !(o.account?.type === 'credito' && !o.category)).map((o) => {
      const cat = o.category?.id ?? null;
      const root = cat ? (s.idx.get(cat)?.parent_id ?? cat) : null;
      return { id: `${o.id}-${o.due_date}`, commitment_id: o.id, name: o.name, emoji: o.emoji, amount_cents: o.amount_cents, paid: o.paid, day: Number((o.due_date ?? o.next_due).slice(8, 10)), with_card: !!o.on_card || o.account?.type === 'credito', account: o.account?.name ?? null, root_id: root, nature: s.idx.nature(cat) };
    }),
    plan_income
  );
  // 50/30/20 del mes sobre el gasto real por naturaleza (igual que Flujo)
  const byNature: Record<Nature, number> = { necesidad: 0, gusto: 0, ahorro: saving_cents };
  for (const [catId, cents] of s.spent_by_category) { const n = s.idx.nature(catId); if (n) byNature[n] += cents; }
  const rule = rule503020(byNature, income);
  // categorías de gasto visibles sin tope (para "+ Poner tope")
  const without_budget = s.idx.roots('gasto').filter((c) => !s.budgets.has(c.id) && !s.idx.isNonExpense(c.id)).map((c) => ({ id: c.id, name: c.name, emoji: c.emoji, nature: c.nature, is_fixed: c.is_fixed, used_cents: s.spent_by_category.get(c.id) ?? 0 }));
  return {
    month: s.info.month, ...b, items,
    income_cents: income, plan_income_cents: plan_income, groups, rule_503020: rule, repaso, history, exceptions, exception_proposals: proposals, without_budget,
    day: s.info.day, days_in_month: s.info.days_in_month
  };
}

export type MedioTipo = 'debito' | 'credito' | 'efectivo' | 'yape' | 'otro';
/** Cuentas que entran en un filtro por tipo de medio (D1 del Tablero): Yape = billeteras; Otro = ahorro e inversión. */
export function accountsForMedio(accounts: Account[], medio: MedioTipo): Set<string> {
  const ids = new Set<string>();
  for (const a of accounts) {
    const t = a.type;
    const ok = medio === 'yape' ? t === 'billetera' : medio === 'otro' ? t === 'ahorro' || t === 'inversion' : t === medio;
    if (ok) ids.add(a.id);
  }
  return ids;
}

export type FlowPeriod = 'hoy' | '7dias' | 'mes' | 'anio';
export interface FlowOpts { medio?: MedioTipo; compare?: boolean; compartidos?: boolean }

const DIA_NOMBRE = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];

export async function flowView(db: Db, user: UserRow, period: FlowPeriod, ref?: Ymd, account?: string, now = new Date(), opts: FlowOpts = {}) {
  const tz = user.timezone;
  const p = periodDays(period, now, tz, ref);
  const today = todayYmd(now, tz);
  const [aggsAll, idx, accounts] = await Promise.all([aggregateByDay(db, user.id, tz, p.from, p.to), categoryIndex(db, user.id), listAccounts(db, user.id)]);
  // filtro por cuenta concreta o por tipo de medio (D1 del Tablero: Débito / Crédito / Efectivo / Yape)
  const medioIds = opts.medio ? accountsForMedio(accounts, opts.medio) : null;
  const pasa = (a: { account_id: string | null; to_account_id: string | null }) => (!account || a.account_id === account || a.to_account_id === account) && (!medioIds || (!!a.account_id && medioIds.has(a.account_id)) || (!!a.to_account_id && medioIds.has(a.to_account_id)));
  const rows = (await listConfirmedRows(db, user.id, p.from, p.to)).filter(pasa);
  const filtered = aggsAll.filter(pasa);

  const refMonthInfo = monthInfo(now, tz, (ref ?? today).slice(0, 7));
  const budgets = await effectiveBudgets(db, user.id, refMonthInfo.month);
  let budget_total = 0;
  for (const v of budgets.values()) budget_total += v;
  const budgetPerDay = Math.round(budget_total / refMonthInfo.days_in_month);

  const keyOf = (day: Ymd) => (period === 'anio' ? day.slice(0, 7) : day);
  const series = p.days.map((d) => ({ key: keyOf(d), label: period === 'anio' ? monthLabel(d).slice(0, 3) : period === 'mes' ? String(dayOfMonth(d)) : `${weekdayLetter(d)} ${dayOfMonth(d)}`, income_cents: 0, expense_cents: 0, saving_cents: 0, budget_cents: period === 'anio' ? budget_total : budgetPerDay, is_today: d === p.days.find((x) => x === today) }));
  const byKey = new Map(series.map((s) => [s.key, s]));
  const byCat = new Map<string, number>();
  const byAcc = new Map<string, number>();
  const byNature: Record<Nature, number> = { necesidad: 0, gusto: 0, ahorro: 0 };
  let necesidadFija = 0;
  const byIncomeType = new Map<string, number>();
  const byWeekday = new Array<number>(7).fill(0);
  const weekdayCount = new Array<number>(7).fill(0);
  let income = 0;
  let incomeTotal = 0;
  let expense = 0;
  let expenseOther = 0; // préstamo otorgado / deuda devuelta: salió, pero no es gasto (mismo criterio que monthSummary)
  let saving_transfers = 0;
  let creditExpense = 0;
  const seenDays = new Set<Ymd>();
  for (const a of filtered) {
    const s = byKey.get(keyOf(a.day));
    // ahorro = lo que entró a sus cuentas "para guardar" menos lo que salió de ellas
    const ah = savingDelta(accounts, a);
    saving_transfers += ah; if (s) s.saving_cents += ah;
    if (a.type === 'ingreso') {
      const k = a.category_id ?? 'sin';
      byIncomeType.set(k, (byIncomeType.get(k) ?? 0) + a.amount_cents);
      incomeTotal += a.amount_cents;
      if (idx.isNonIncome(a.category_id)) continue; // préstamo recuperado / deuda contraída: entra, pero no es ingreso real
      income += a.amount_cents;
      if (s) s.income_cents += a.amount_cents;
      continue;
    }
    if (a.type === 'transferencia') continue;
    if (idx.isNonExpense(a.category_id)) { expenseOther += a.amount_cents; continue; }
    expense += a.amount_cents;
    if (s) s.expense_cents += a.amount_cents;
    const wd = weekdayOf(a.day);
    byWeekday[wd] += a.amount_cents;
    if (!seenDays.has(a.day)) { seenDays.add(a.day); weekdayCount[wd] += 1; }
    const { root } = classifyAgg(a, idx);
    const k = root ?? 'sin';
    byCat.set(k, (byCat.get(k) ?? 0) + a.amount_cents);
    if (a.account_id) {
      byAcc.set(a.account_id, (byAcc.get(a.account_id) ?? 0) + a.amount_cents);
      if (accounts.find((x) => x.id === a.account_id)?.type === 'credito') creditExpense += a.amount_cents;
    }
    const n = idx.nature(a.category_id);
    if (n) { byNature[n] += a.amount_cents; if (n === 'necesidad' && idx.isFixed(a.category_id)) necesidadFija += a.amount_cents; }
  }
  byNature.ahorro += saving_transfers;
  const income_by_type = [...byIncomeType.entries()]
    .map(([id, amount]) => { const c = idx.get(id); return { id, name: c?.name ?? 'Otros ingresos', emoji: c?.emoji ?? '💰', amount_cents: amount, is_income: !idx.isNonIncome(id === 'sin' ? null : id) }; })
    .sort((a, b) => b.amount_cents - a.amount_cents);

  // mi parte de los gastos compartidos (toggle "Incluir mi parte de compartidos"; solo tiene sentido por mes)
  let shared: { total_cents: number; paid_by_me_cents: number; paid_by_others_cents: number; by_category: Map<string, number>; spaces: string[] } | null = null;
  if (opts.compartidos && period === 'mes') {
    const sp = await sharedPartForMonth(db, user.id, refMonthInfo.month, tz).catch(() => null);
    if (sp) shared = { total_cents: sp.total_cents, paid_by_me_cents: sp.paid_by_me_cents, paid_by_others_cents: sp.paid_by_others_cents, by_category: new Map(sp.by_category.map((c) => [c.category_id ?? 'sin', c.cents])), spaces: sp.by_space.map((x) => `${x.emoji} ${x.name}`) };
  }

  const by_category = [...byCat.entries()]
    .map(([id, amount]) => {
      const c = idx.get(id);
      const item: { category: { id: string; name: string; emoji: string }; amount_cents: number; pct: number; budget_cents?: number; shared_cents?: number } = {
        category: c ? { id: c.id, name: c.name, emoji: c.emoji } : { id: 'sin', name: 'Por clasificar', emoji: '❔' },
        amount_cents: amount,
        pct: expense > 0 ? Math.round((amount / expense) * 100) : 0
      };
      if (period === 'mes' && budgets.has(id)) item.budget_cents = budgets.get(id);
      if (shared?.by_category.has(id)) item.shared_cents = shared.by_category.get(id);
      return item;
    })
    .sort((a, b) => b.amount_cents - a.amount_cents);
  const by_account = [...byAcc.entries()]
    .map(([id, amount]) => {
      const a = accounts.find((x) => x.id === id);
      return { account: { id, name: a?.name ?? 'Cuenta', bank: a?.bank ?? null, type: a?.type ?? 'debito' }, amount_cents: amount, pct: expense > 0 ? Math.round((amount / expense) * 100) : 0 };
    })
    .sort((a, b) => b.amount_cents - a.amount_cents);

  const hormigaRows = rows.filter((r) => r.type === 'gasto' && isHormiga(r.amount_home_cents, idx.isFixed(r.category_id)));
  const hormiga = { amount_cents: hormigaRows.reduce((s, r) => s + r.amount_home_cents, 0), count: hormigaRows.length };

  // movimientos entre cuentas del periodo (no cambian Entró ni Salió)
  const fmtWhen = new Intl.DateTimeFormat('es-PE', { timeZone: tz, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
  const transferRows = rows.filter((r) => r.type === 'transferencia').sort((a, b) => b.occurred_at.getTime() - a.occurred_at.getTime());
  const transfers = {
    total_cents: transferRows.reduce((s, r) => s + r.amount_home_cents, 0),
    count: transferRows.length,
    items: transferRows.slice(0, 20).map((r) => ({ id: r.id, from: r.acc_name ?? (r.passthrough ? 'Otra persona' : r.note === 'Inversión' ? 'Inversiones' : 'Cuenta'), to: r.to_name ?? (r.passthrough ? 'Otra persona' : r.note === 'Inversión' ? 'Inversiones' : 'Cuenta'), to_saving: !r.passthrough && accounts.find((x) => x.id === r.to_account_id)?.kind === 'guardar' || (r.note === 'Inversión' && !r.to_account_id), label: r.merchant ?? (r.passthrough ? 'Plata de paso' : r.note ?? 'Transferencia'), when: fmtWhen.format(r.occurred_at), amount_cents: r.amount_home_cents }))
  };

  const daysElapsed = period === 'anio' ? Math.max(1, Number((ref ?? today).slice(5, 7))) : Math.max(1, p.days.filter((d) => d <= today).length);
  const out: Record<string, unknown> = {
    period,
    label: p.label,
    prev_label: p.prev_label,
    totals: { income_cents: income, income_total_cents: incomeTotal, expense_cents: expense, expense_other_cents: expenseOther, saving_cents: saving_transfers, budget_cents: period === 'anio' ? budget_total * 12 : period === 'mes' ? budget_total : budgetPerDay * p.days.length, credit_pct: expense > 0 ? Math.round((creditExpense / expense) * 100) : 0, shared_cents: shared?.total_cents ?? 0 },
    series: series.map(({ key: _k, ...rest }) => rest),
    by_category,
    by_account,
    income_by_type,
    hormiga,
    transfers,
    days_elapsed: daysElapsed,
    medio: opts.medio ?? null,
    shared: shared ? { total_cents: shared.total_cents, paid_by_me_cents: shared.paid_by_me_cents, paid_by_others_cents: shared.paid_by_others_cents, spaces: shared.spaces } : null
  };

  // periodo anterior: totales y serie de gasto alineada por posición (chip "vs periodo anterior")
  if (opts.compare !== false) {
    const prevAggs = (await aggregateByDay(db, user.id, tz, p.prevFrom, p.prevTo)).filter(pasa);
    const prevKeys = new Map<string, number>();
    const prevDays = prevPeriodDays(period, p, tz);
    for (const d of prevDays) prevKeys.set(keyOf(d), 0);
    let pIncome = 0, pExpense = 0, pSaving = 0;
    for (const a of prevAggs) {
      pSaving += savingDelta(accounts, a);
      if (a.type === 'ingreso') { if (!idx.isNonIncome(a.category_id)) pIncome += a.amount_cents; continue; }
      if (a.type === 'transferencia') continue;
      if (idx.isNonExpense(a.category_id)) continue;
      pExpense += a.amount_cents;
      const k = keyOf(a.day);
      if (prevKeys.has(k)) prevKeys.set(k, (prevKeys.get(k) ?? 0) + a.amount_cents);
    }
    // a la misma fecha: en mes y año se compara solo hasta el día/mes equivalente para no comparar un mes entero contra medio mes
    let pExpenseToDate = pExpense;
    if (period === 'mes' || period === 'anio') {
      pExpenseToDate = 0;
      const limit = period === 'mes' ? daysElapsed : daysElapsed;
      [...prevKeys.entries()].slice(0, limit).forEach(([, v]) => { pExpenseToDate += v; });
    }
    const delta_pct = pExpenseToDate > 0 ? Math.round(((expense - pExpenseToDate) / pExpenseToDate) * 100) : null;
    out.prev = { label: p.prev_label, totals: { income_cents: pIncome, expense_cents: pExpense, saving_cents: pSaving, expense_to_date_cents: pExpenseToDate }, series: [...prevKeys.values()], delta_pct, diff_cents: expense - pExpenseToDate };
  }

  // vista rápida (P:613): promedio por día, categoría top, día que más gastas, vs anterior
  const top = by_category[0];
  let topDay: { name: string; avg_cents: number } | null = null;
  for (let i = 0; i < 7; i++) if (weekdayCount[i] > 0) { const avg = Math.round(byWeekday[i] / weekdayCount[i]); if (!topDay || avg > topDay.avg_cents) topDay = { name: DIA_NOMBRE[i], avg_cents: avg }; }
  out.quick = {
    avg_per_day_cents: period === 'anio' ? Math.round(expense / daysElapsed) : Math.round(expense / daysElapsed),
    avg_unit: period === 'anio' ? 'mes' : 'día',
    goal_cents: period === 'anio' ? budget_total : budgetPerDay,
    top_category: top ? { name: top.category.name, emoji: top.category.emoji, pct: top.pct } : null,
    top_day: period === 'hoy' ? null : topDay,
    prev: (out.prev as { delta_pct: number | null; diff_cents: number; label: string } | undefined) ? { label: p.prev_label, delta_pct: (out.prev as { delta_pct: number | null }).delta_pct, diff_cents: (out.prev as { diff_cents: number }).diff_cents } : null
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
        return { time: `${hh}:${mm}`, label: r.merchant ?? r.payee ?? r.cat_name ?? r.note ?? 'Gasto', emoji: r.cat_emoji ?? '❔', amount_cents: r.amount_home_cents };
      });
    // Cierre de hoy (F22): solo para el día de hoy, con los mismos números que el semáforo del Home
    if ((ref ?? today) === today && !account && !medioIds) {
      const s = await monthSummary(db, user, now);
      const dayIdx = Math.max(1, s.info.day);
      const before = s.variable_cents - s.today.spent_cents;
      const avg = dayIdx > 1 ? Math.round(before / (dayIdx - 1)) : s.today.spent_cents;
      const vs_avg_pct = avg > 0 ? Math.round(((s.today.spent_cents - avg) / avg) * 100) : null;
      const hoyHormiga = hormigaRows.filter((r) => todayYmd(r.occurred_at, tz) === today);
      const movs = out.day_timeline as { label: string; amount_cents: number }[];
      out.cierre_hoy = {
        date: today,
        date_label: `${DIA_NOMBRE[weekdayOf(today)]} ${dayOfMonth(today)}`,
        hour: user.day_close_hour ?? 21,
        spent_cents: s.today.spent_cents, has_goal: s.today.has_goal, goal_cents: s.today.goal_cents, pct: s.today.pct, color: s.today.color, left_cents: s.today.left_cents,
        avg_day_cents: avg, vs_avg_pct, streak_days: s.streak_days,
        hormiga: { count: hoyHormiga.length, amount_cents: hoyHormiga.reduce((t, r) => t + r.amount_home_cents, 0) },
        week: weekColors(s).map(({ weekday, color: c, is_today }) => ({ weekday, color: c, is_today })),
        how: [
          ['Gastado hoy', `${formatMoney(s.today.spent_cents, { compact: true })} · ${movs.length} ${movs.length === 1 ? 'movimiento' : 'movimientos'}${movs.length ? ` (${movs.slice(0, 3).map((m) => `${m.label} ${Math.round(m.amount_cents / 100)}`).join(', ')}${movs.length > 3 ? '…' : ''})` : ''}`],
          ...(!s.today.has_goal ? [['Tope del día', 'sin presupuesto variable: ponlo en Presupuestos y aparece tu meta']] : [['Tope del día', `${formatMoney(s.today.goal_cents, { compact: true })} = presupuesto variable que queda ÷ ${Math.max(1, s.info.days_left)} días restantes`]]),
          ['Promedio diario del mes', dayIdx > 1 ? `${formatMoney(avg, { compact: true })} = ${formatMoney(before, { compact: true })} gastados ÷ ${dayIdx - 1} días` : 'primer día del mes: todavía no hay promedio'],
          ...(!s.today.has_goal ? [] : [['Color', `${formatMoney(s.today.spent_cents)} ÷ ${formatMoney(s.today.goal_cents)} = ${s.today.pct} % → ${s.today.color} (${user.income_variable ? 'verde hasta 59 %' : 'verde hasta 69 %'})`]]),
          ['Racha', s.streak_days > 0 ? `${s.streak_days} ${s.streak_days === 1 ? 'día seguido' : 'días seguidos'} en verde` : 'sin racha: hoy puede empezar una']
        ]
      };
    }
  }
  if (period === 'mes') {
    const s = await monthSummary(db, user, now, refMonthInfo.month);
    out.libre_curve = [...s.curve.map((c) => ({ ...c, forecast: false })), ...s.curve_forecast.slice(1).map((c) => ({ ...c, forecast: true }))];
    out.rule_503020 = { ...rule503020(byNature, income), necesidad_fija_pct: income > 0 ? Math.round((necesidadFija / income) * 100) : 0, necesidad_variable_pct: income > 0 ? Math.round(((byNature.necesidad - necesidadFija) / income) * 100) : 0 };
    out.status = { color: s.status.color, title: s.status.title, detail: s.status.detail };
    out.forecast_expense_cents = s.status.forecast_spent_cents;
  } else {
    // estado del periodo: gasto contra el tope prorrateado del periodo
    const budgetPeriod = period === 'anio' ? budget_total * 12 : budgetPerDay * p.days.length;
    const st = monthStatus({ budgetTotalCents: budgetPeriod, spentCents: expense, incomeCents: income, day: daysElapsed, daysInMonth: period === 'anio' ? 12 : p.days.length });
    out.status = { color: st.color, title: st.title, detail: st.detail };
    if (income > 0) out.rule_503020 = { ...rule503020(byNature, income), necesidad_fija_pct: Math.round((necesidadFija / income) * 100), necesidad_variable_pct: Math.round(((byNature.necesidad - necesidadFija) / income) * 100) };
  }
  return out;
}

/** Días del periodo anterior, en el mismo orden que `periodDays` (para alinear la serie gris). */
function prevPeriodDays(period: FlowPeriod, p: ReturnType<typeof periodDays>, tz: string): Ymd[] {
  if (period === 'hoy') return [addDays(p.days[0], -1)];
  if (period === '7dias') return p.days.map((d) => addDays(d, -7));
  if (period === 'mes') {
    const prevLast = addDays(p.days[0], -1);
    const m = monthInfo(new Date(), tz, prevLast.slice(0, 7));
    const days: Ymd[] = [];
    for (let d = 1; d <= m.days_in_month; d++) days.push(`${m.month}-${String(d).padStart(2, '0')}`);
    return days;
  }
  const y = String(Number(p.days[0].slice(0, 4)) - 1);
  const days: Ymd[] = [];
  for (let mm = 1; mm <= 12; mm++) days.push(`${y}-${String(mm).padStart(2, '0')}-01`);
  return days;
}

/** Compromisos del mes en curso (pagados y pendientes, PEDIDO WEB 7) más los que vencen en los próximos `days` días. */
export async function upcomingCommitments(db: Db, user: UserRow, days = 30, now = new Date()) {
  const today = todayYmd(now, user.timezone);
  const first = monthInfo(now, user.timezone).first;
  const accounts = await listAccounts(db, user.id);
  const occ = await commitmentOccurrences(db, user.id, first, addDays(today, days));
  return resolveOccurrences(occ, accounts, await cardDues(db, user, now, accounts)); // "pago de tarjeta" vale lo que vence del corte cerrado, en el mes que toca
}

export interface CardCharge { id: string; name: string; emoji: string; amount_cents: number; due_date: Ymd; pay_date: Ymd | null }
export interface LineAlert { card: string; account_id: string; name: string; due_date: Ymd; amount_cents: number; available_cents: number }
/** Lo que se va a cobrar en cada tarjeta en los próximos 30 días, en qué pago entra, y si la línea no alcanza para el primero que ya no cabe */
export async function cardCharges(db: Db, user: UserRow, now = new Date()): Promise<Map<string, { charges: CardCharge[]; alert: LineAlert | null }>> {
  const [cards, items] = await Promise.all([cardsView(db, user, now), upcomingCommitments(db, user, 30, now)]);
  const out = new Map<string, { charges: CardCharge[]; alert: LineAlert | null }>();
  for (const c of cards) {
    const mine = items.filter((i) => i.on_card && !i.paid && i.account_id === c.account.id).sort((a, b) => (a.next_due < b.next_due ? -1 : 1));
    let usado = 0; let alert: LineAlert | null = null;
    for (const i of mine) {
      usado += i.amount_cents;
      if (!alert && c.available_cents !== null && usado > c.available_cents) alert = { card: c.account.name, account_id: c.account.id, name: i.name, due_date: i.next_due, amount_cents: i.amount_cents, available_cents: c.available_cents };
    }
    const entra = (d: Ymd): Ymd | null => (!c.current ? null : d <= c.current.cut ? c.current.pay_date : c.statements.find((s) => s.cut >= d)?.pay_date ?? null);
    out.set(c.account.id, { charges: mine.map((i) => ({ id: i.id, name: i.name, emoji: i.emoji, amount_cents: i.amount_cents, due_date: i.next_due, pay_date: entra(i.next_due) })), alert });
  }
  return out;
}

export interface NextTaken { month: string; label: string; pay_date: Ymd; total_cents: number; installments_cents: number; charges_cents: number; purchases_cents: number; income_pct: number | null }
/** LB2 · lo que ya gastó del mes que viene: el pago de la tarjeta que se está formando (cuotas, compras del ciclo y cargos que vienen). Informativo: no toca el Libre. */
export async function nextTaken(db: Db, user: UserRow, now = new Date()): Promise<NextTaken | null> {
  const cards = (await cardsView(db, user, now)).filter((c) => c.account.is_active && c.current && c.pay_day);
  if (!cards.length) return null;
  const cargos = await cardCharges(db, user, now);
  const filas = cards.map((c) => {
    const st = c.current!;
    return { pay_date: st.pay_date, installments: st.installments_cents, charges: (cargos.get(c.account.id)?.charges ?? []).filter((x) => x.pay_date === st.pay_date).reduce((t, x) => t + x.amount_cents, 0), purchases: Math.max(0, st.purchases_cents - st.payments_cents) };
  }).filter((f) => f.installments + f.charges + f.purchases > 0).sort((a, b) => (a.pay_date < b.pay_date ? -1 : 1));
  if (!filas.length) return null;
  const month = filas[0]!.pay_date.slice(0, 7);
  const del = filas.filter((f) => f.pay_date.startsWith(month));
  const suma = (k: 'installments' | 'charges' | 'purchases') => del.reduce((t, f) => t + f[k], 0);
  const total = suma('installments') + suma('charges') + suma('purchases');
  const inc = !user.income_variable ? user.monthly_income_cents ?? 0 : 0;
  return { month, label: monthLabel(month), pay_date: del[0]!.pay_date, total_cents: total, installments_cents: suma('installments'), charges_cents: suma('charges'), purchases_cents: suma('purchases'), income_pct: inc > 0 ? Math.round((total / inc) * 100) : null };
}

/** Qué trae el pago de la tarjeta: suscripciones, cuotas, otras compras y lo que venía de antes */
async function pagoIncluye(db: Db, user: UserRow, now: Date, accountId: string, cards: CardView[], cats: Awaited<ReturnType<typeof categoryIndex>>): Promise<{ label: string; amount_cents: number }[]> {
  const st = cards.find((c) => c.account.id === accountId)?.closed;
  if (!st) return [];
  const prev = addDays(st.cut, -27) ; const desde = `${monthInfo(now, user.timezone, prev.slice(0, 7)).month}-${st.cut.slice(8)}`;
  let subs = 0;
  for (const t of await cardTransactions(db, user.id, accountId)) {
    const d = todayYmd(new Date(t.occurred_at), user.timezone);
    if (t.type === 'gasto' && t.account_id === accountId && !t.installments_total && d > (desde < st.cut ? desde : addDays(st.cut, -31)) && d <= st.cut && /suscrip/i.test(cats.root(t.category_id)?.name ?? '')) subs += t.amount_home_cents;
  }
  subs = Math.min(subs, st.purchases_cents);
  return [
    { label: 'Suscripciones', amount_cents: subs }, { label: 'Otras compras', amount_cents: st.purchases_cents - subs }, { label: 'Cuotas', amount_cents: st.installments_cents },
    { label: 'Saldo anterior e intereses', amount_cents: st.carried_cents + st.interest_cents }, { label: 'Ya pagaste', amount_cents: -st.payments_cents }
  ].filter((x) => x.amount_cents !== 0);
}
/** Compromisos para la pestaña de la web: el pago de cada tarjeta dice qué trae */
export async function commitmentsView(db: Db, user: UserRow, now = new Date()) {
  const items = await upcomingCommitments(db, user, 30, now);
  const pagos = items.filter((i) => !i.paid && i.account?.type === 'credito' && !i.on_card);
  if (!pagos.length) return items;
  const [cards, cats] = await Promise.all([cardsView(db, user, now), categoryIndex(db, user.id)]);
  const out = [] as ((typeof items)[number] & { includes?: { label: string; amount_cents: number }[] })[];
  for (const i of items) out.push(pagos.includes(i) && i.account_id ? { ...i, includes: await pagoIncluye(db, user, now, i.account_id, cards, cats) } : i);
  return out;
}

export { color, dayLabel, type MonthSummary };
