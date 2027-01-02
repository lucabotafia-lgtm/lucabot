// Módulo reportes · vistas de Reportes: gastos por categoría y subcategoría mes a mes, ingresos por tipo, transferencias por destino,
// hormiga, por dónde pagas, 50/30/20 real vs meta y patrón por día de la semana. Todo sale de agregados SQL (db/reportes.ts).
import { formatMoney } from '../money.js';
import { hormigaMax } from '../calc.js';
import type { Db } from '../db/pool.js';
import { listAccounts } from '../db/accounts.js';
import { categoryIndex, type CategoryIndex } from '../db/categories.js';
import { listGoals } from '../db/misc.js';
import { INVESTMENT_DEST } from '../db/transactions.js';
import { sumByMonthCategory, sumTransfersByMonth, sumExpenseByAccount, sumExpenseByWeekday, sumExpenseByMerchant, hormigaAggs, monthTotals, exportRows, loanPaymentsBetween, listSnapshots, type RepFilter } from '../db/reportes.js';
import { getUserSettings } from '../db/notificaciones.js';
import type { Account, UserRow, TxType } from '../types.js';
import { addMonths, dayEnd, dayStart, monthInfo, monthLabel, todayYmd, type Ymd } from '../dates.js';
import { periodDays } from './summary.js';

export type RepPeriod = 'mes' | 'anio';

export interface RepRange { period: RepPeriod; months: string[]; from: Date; to: Date; label: string; ref: string }

/** Meses del rango: en 'mes' el mes de referencia (YYYY-MM); en 'anio' enero..diciembre del año de referencia (hasta el mes actual si es el año en curso) */
export function repRange(period: RepPeriod, ref: string | undefined, now: Date, tz: string): RepRange {
  const today = todayYmd(now, tz);
  if (period === 'mes') {
    const m = (ref && /^\d{4}-\d{2}$/.test(ref) ? ref : today.slice(0, 7));
    const info = monthInfo(now, tz, m);
    return { period, months: [m], from: info.start, to: info.end, label: monthLabel(m), ref: m };
  }
  const y = ref && /^\d{4}/.test(ref) ? ref.slice(0, 4) : today.slice(0, 4);
  const last = y === today.slice(0, 4) ? Number(today.slice(5, 7)) : 12;
  const months: string[] = [];
  for (let mm = 1; mm <= last; mm++) months.push(`${y}-${String(mm).padStart(2, '0')}`);
  return { period, months, from: dayStart(`${y}-01-01`, tz), to: dayEnd(`${y}-12-31`, tz), label: y, ref: y };
}

export interface RepLine { id: string; name: string; emoji: string; by_month: number[]; total_cents: number; count: number; avg_cents: number; pct: number; children?: RepLine[] }

function lineOf(id: string, name: string, emoji: string, n: number): RepLine {
  return { id, name, emoji, by_month: new Array<number>(n).fill(0), total_cents: 0, count: 0, avg_cents: 0, pct: 0 };
}

function finish(lines: RepLine[], months: string[], grand: number): RepLine[] {
  for (const l of lines) {
    const active = l.by_month.filter((v) => v !== 0).length || 1;
    l.avg_cents = Math.round(l.total_cents / (months.length > 1 ? active : 1));
    l.pct = grand > 0 ? Math.round((l.total_cents / grand) * 100) : 0;
    if (l.children) l.children = finish(l.children, months, grand).sort((a, b) => b.total_cents - a.total_cents);
  }
  return lines.sort((a, b) => b.total_cents - a.total_cents);
}

export interface GastosReport { range: { period: RepPeriod; months: string[]; label: string; ref: string }; total_cents: number; totals_by_month: number[]; lines: RepLine[]; top3: { name: string; emoji: string; total_cents: number; pct: number }[]; other_lines: RepLine[]; other_total_cents: number }

/** Gastos por categoría mes a mes. Préstamo otorgado y deuda devuelta salen pero no son gasto: van aparte (other_lines), como en ingresos. */
export async function reporteGastos(db: Db, user: UserRow, range: RepRange, account?: string | null, idx?: CategoryIndex): Promise<GastosReport> {
  const ix = idx ?? (await categoryIndex(db, user.id));
  const f: RepFilter = { from: range.from, to: range.to, account };
  const rows = await sumByMonthCategory(db, user.id, user.timezone, f, 'gasto');
  const mi = new Map(range.months.map((m, i) => [m, i]));
  const roots = new Map<string, RepLine>(); const other = new Map<string, RepLine>();
  const totals = new Array<number>(range.months.length).fill(0);
  let grand = 0, otherTotal = 0;
  for (const r of rows) {
    const i = mi.get(r.month); if (i === undefined) continue;
    const cat = ix.get(r.category_id);
    const root = ix.root(r.category_id);
    const rid = root?.id ?? 'sin';
    if (ix.isNonExpense(r.category_id)) {
      const ol = other.get(rid) ?? other.set(rid, lineOf(rid, root?.name ?? 'Otros', root?.emoji ?? '🤝', range.months.length)).get(rid)!;
      ol.by_month[i] += r.amount_cents; ol.total_cents += r.amount_cents; ol.count += r.count; otherTotal += r.amount_cents;
      continue;
    }
    const line = roots.get(rid) ?? roots.set(rid, lineOf(rid, root?.name ?? 'Por clasificar', root?.emoji ?? '❔', range.months.length)).get(rid)!;
    line.by_month[i] += r.amount_cents; line.total_cents += r.amount_cents; line.count += r.count;
    if (cat && cat.parent_id) {
      line.children ??= [];
      let ch = line.children.find((c) => c.id === cat.id);
      if (!ch) { ch = lineOf(cat.id, cat.name, cat.emoji, range.months.length); line.children.push(ch); }
      ch.by_month[i] += r.amount_cents; ch.total_cents += r.amount_cents; ch.count += r.count;
    } else if (cat && !cat.parent_id && ix.children(cat.id).length) {
      // gasto puesto en el padre directamente: fila "General" dentro de la categoría
      line.children ??= [];
      let ch = line.children.find((c) => c.id === `${cat.id}:general`);
      if (!ch) { ch = lineOf(`${cat.id}:general`, 'General', cat.emoji, range.months.length); line.children.push(ch); }
      ch.by_month[i] += r.amount_cents; ch.total_cents += r.amount_cents; ch.count += r.count;
    }
    totals[i] += r.amount_cents; grand += r.amount_cents;
  }
  const lines = finish([...roots.values()], range.months, grand);
  return {
    range: { period: range.period, months: range.months, label: range.label, ref: range.ref },
    total_cents: grand, totals_by_month: totals, lines,
    top3: lines.slice(0, 3).map((l) => ({ name: l.name, emoji: l.emoji, total_cents: l.total_cents, pct: l.pct })),
    other_lines: finish([...other.values()], range.months, otherTotal), other_total_cents: otherTotal
  };
}

export interface IngresosReport { range: GastosReport['range']; total_cents: number; totals_by_month: number[]; lines: RepLine[]; other_lines: RepLine[]; other_total_cents: number }

/** Ingresos por tipo mes a mes. Préstamo recuperado y deuda contraída entran pero no son ingreso: van aparte. */
export async function reporteIngresos(db: Db, user: UserRow, range: RepRange, account?: string | null, idx?: CategoryIndex): Promise<IngresosReport> {
  const ix = idx ?? (await categoryIndex(db, user.id));
  const rows = await sumByMonthCategory(db, user.id, user.timezone, { from: range.from, to: range.to, account }, 'ingreso');
  const mi = new Map(range.months.map((m, i) => [m, i]));
  const real = new Map<string, RepLine>(); const other = new Map<string, RepLine>();
  const totals = new Array<number>(range.months.length).fill(0);
  let grand = 0, otherTotal = 0;
  for (const r of rows) {
    const i = mi.get(r.month); if (i === undefined) continue;
    const root = ix.root(r.category_id);
    const rid = root?.id ?? 'sin';
    const target = ix.isNonIncome(r.category_id) ? other : real;
    const line = target.get(rid) ?? target.set(rid, lineOf(rid, root?.name ?? 'Sin tipo', root?.emoji ?? '💰', range.months.length)).get(rid)!;
    line.by_month[i] += r.amount_cents; line.total_cents += r.amount_cents; line.count += r.count;
    if (target === real) { totals[i] += r.amount_cents; grand += r.amount_cents; } else otherTotal += r.amount_cents;
  }
  return { range: { period: range.period, months: range.months, label: range.label, ref: range.ref }, total_cents: grand, totals_by_month: totals, lines: finish([...real.values()], range.months, grand), other_lines: finish([...other.values()], range.months, otherTotal), other_total_cents: otherTotal };
}

export type TransferKind = 'inversion' | 'ahorro' | 'tarjeta' | 'efectivo' | 'propias' | 'paso' | 'otra';
const TRANSFER_LABEL: Record<TransferKind, [string, string]> = { inversion: ['📈', 'A inversiones'], ahorro: ['💜', 'A ahorro y metas'], tarjeta: ['💳', 'Pago de tarjeta'], efectivo: ['🏧', 'Retiro de efectivo'], propias: ['🔄', 'Entre cuentas propias'], paso: ['🤲', 'Plata de paso'], otra: ['↗️', 'Sin cuenta de destino'] };

export function transferKind(from: Account | undefined, to: Account | undefined): TransferKind {
  if (!to) return 'otra';
  if (to.kind === 'guardar' && from?.kind !== 'guardar') return 'ahorro';
  if (to.type === 'credito') return 'tarjeta';
  if (to.type === 'efectivo') return 'efectivo';
  return 'propias';
}

export interface TransferenciasReport { range: GastosReport['range']; total_cents: number; totals_by_month: number[]; lines: (RepLine & { kind: TransferKind })[] }

export async function reporteTransferencias(db: Db, user: UserRow, range: RepRange, account?: string | null, accounts?: Account[]): Promise<TransferenciasReport> {
  const accs = accounts ?? (await listAccounts(db, user.id, true));
  const byId = new Map(accs.map((a) => [a.id, a]));
  const rows = await sumTransfersByMonth(db, user.id, user.timezone, { from: range.from, to: range.to, account });
  const mi = new Map(range.months.map((m, i) => [m, i]));
  const lines = new Map<TransferKind, RepLine & { kind: TransferKind }>();
  const totals = new Array<number>(range.months.length).fill(0);
  let grand = 0;
  for (const r of rows) {
    const i = mi.get(r.month); if (i === undefined) continue;
    const k = r.passthrough ? 'paso' : r.to_account_id === INVESTMENT_DEST ? 'inversion' : transferKind(byId.get(r.account_id ?? ''), byId.get(r.to_account_id ?? ''));
    const [emoji, name] = TRANSFER_LABEL[k];
    const line = lines.get(k) ?? lines.set(k, { ...lineOf(k, name, emoji, range.months.length), kind: k }).get(k)!;
    line.by_month[i] += r.amount_cents; line.total_cents += r.amount_cents; line.count += r.count;
    totals[i] += r.amount_cents; grand += r.amount_cents;
  }
  return { range: { period: range.period, months: range.months, label: range.label, ref: range.ref }, total_cents: grand, totals_by_month: totals, lines: finish([...lines.values()], range.months, grand) as (RepLine & { kind: TransferKind })[] };
}

export type HormigaPeriod = 'hoy' | '7dias' | 'mes' | 'anio';
export interface HormigaReport {
  period: HormigaPeriod; label: string; threshold_cents: number; total_cents: number; count: number; pct_of_expense: number; all_expense_cents: number;
  groups: { name: string; emoji: string; amount_cents: number; count: number; avg_cents: number; pct: number }[];
  by_merchant: { name: string; amount_cents: number; count: number }[];
  series: { label: string; amount_cents: number; count: number }[];
  monthly_estimate_cents: number;  // a cuánto equivale al mes a este ritmo
  tip: string;
}

export async function reporteHormiga(db: Db, user: UserRow, period: HormigaPeriod, now: Date, account?: string | null, ref?: Ymd, idx?: CategoryIndex): Promise<HormigaReport> {
  const ix = idx ?? (await categoryIndex(db, user.id));
  const tz = user.timezone;
  const p = periodDays(period, now, tz, ref);
  const bucket = period === 'anio' ? 'month' : 'day'; // el mes se agrupa por semanas del mes en memoria (≤ 31 filas)
  const r = await hormigaAggs(db, user.id, tz, { from: p.from, to: p.to, account }, hormigaMax(), bucket);
  const groups = new Map<string, HormigaReport['groups'][number]>();
  const merchants = new Map<string, { name: string; amount_cents: number; count: number }>();
  for (const g of r.groups) {
    const cat = ix.get(g.category_id);
    const key = cat?.id ?? 'sin';
    const cur = groups.get(key) ?? groups.set(key, { name: cat ? ix.label(cat.id) : 'Por clasificar', emoji: cat?.emoji ?? '❔', amount_cents: 0, count: 0, avg_cents: 0, pct: 0 }).get(key)!;
    cur.amount_cents += g.amount_cents; cur.count += g.count;
    if (g.merchant) {
      const mk = g.merchant.trim().toLowerCase();
      const m = merchants.get(mk) ?? merchants.set(mk, { name: g.merchant.trim(), amount_cents: 0, count: 0 }).get(mk)!;
      m.amount_cents += g.amount_cents; m.count += g.count;
    }
  }
  const gl = [...groups.values()].map((g) => ({ ...g, avg_cents: Math.round(g.amount_cents / Math.max(1, g.count)), pct: r.total_cents > 0 ? Math.round((g.amount_cents / r.total_cents) * 100) : 0 })).sort((a, b) => b.amount_cents - a.amount_cents);
  // serie con todos los cubos del periodo (también los vacíos)
  const series: HormigaReport['series'] = [];
  const sm = new Map(r.series.map((s) => [s.bucket, s]));
  if (period === 'hoy' || period === '7dias') for (const d of p.days) { const s = sm.get(d); series.push({ label: period === 'hoy' ? 'Hoy' : d.slice(8, 10), amount_cents: s?.amount_cents ?? 0, count: s?.count ?? 0 }); }
  else if (bucket === 'month') for (const d of p.days) { const m = d.slice(0, 7); const s = sm.get(m); series.push({ label: monthLabel(m).slice(0, 3), amount_cents: s?.amount_cents ?? 0, count: s?.count ?? 0 }); }
  else {
    // semanas del mes: 1–7, 8–14, 15–21, 22–28, 29–fin
    for (const d of p.days) {
      const w = Math.floor((Number(d.slice(8, 10)) - 1) / 7);
      const label = `${w * 7 + 1}–${Math.min(w * 7 + 7, p.days.length)}`;
      let row = series.find((x) => x.label === label);
      if (!row) { row = { label, amount_cents: 0, count: 0 }; series.push(row); }
      const s = sm.get(d);
      if (s) { row.amount_cents += s.amount_cents; row.count += s.count; }
    }
  }
  const daysElapsed = period === 'hoy' ? 1 : period === '7dias' ? 7 : period === 'mes' ? Math.max(1, Math.min(p.days.length, Number(todayYmd(now, tz).slice(8, 10)))) : Math.max(1, p.days.length) * 30;
  const monthly = period === 'anio' ? Math.round(r.total_cents / Math.max(1, Math.min(12, Number(todayYmd(now, tz).slice(5, 7))))) : Math.round((r.total_cents / daysElapsed) * 30);
  const top = gl[0];
  const tip = r.count === 0 ? 'Sin gastos hormiga en este periodo. Bien ahí.' : top ? `${top.name} es el ${top.pct} % de tu hormiga. Si cortas la mitad, ahorras ≈ S/. ${Math.round((top.amount_cents / 2) / 100 * (period === 'anio' ? 1 : 30 / daysElapsed)).toLocaleString('en-US')} al mes.` : '';
  return {
    period, label: p.label, threshold_cents: hormigaMax(), total_cents: r.total_cents, count: r.count,
    pct_of_expense: r.all_expense_cents > 0 ? Math.round((r.total_cents / r.all_expense_cents) * 100) : 0, all_expense_cents: r.all_expense_cents,
    groups: gl, by_merchant: [...merchants.values()].sort((a, b) => b.amount_cents - a.amount_cents).slice(0, 8), series, monthly_estimate_cents: monthly, tip
  };
}

export interface MediosReport { total_cents: number; items: { account_id: string | null; name: string; type: string; bank: string | null; amount_cents: number; count: number; pct: number }[]; credit_pct: number; tip: string }

export async function reporteMedios(db: Db, user: UserRow, range: RepRange, accounts?: Account[]): Promise<MediosReport> {
  const accs = accounts ?? (await listAccounts(db, user.id, true));
  const rows = await sumExpenseByAccount(db, user.id, { from: range.from, to: range.to });
  const total = rows.reduce((s, r) => s + r.amount_cents, 0);
  const items = rows.map((r) => { const a = accs.find((x) => x.id === r.account_id); return { account_id: r.account_id, name: a?.name ?? 'Sin cuenta', type: a?.type ?? 'otro', bank: a?.bank ?? null, amount_cents: r.amount_cents, count: r.count, pct: total > 0 ? Math.round((r.amount_cents / total) * 100) : 0 }; });
  const credit = items.filter((i) => i.type === 'credito').reduce((s, i) => s + i.amount_cents, 0);
  const credit_pct = total > 0 ? Math.round((credit / total) * 100) : 0;
  const top = items[0];
  const tip = !top ? 'Sin gastos en el periodo.' : credit_pct >= 35 ? `${credit_pct} % salió con tarjeta de crédito: ${formatMoney(Math.round(credit))} que pagas después. Revisa si te conviene.` : `Pagas sobre todo con ${top.name} (${top.pct} %).`;
  return { total_cents: total, items, credit_pct, tip };
}

export interface ReglaReport {
  income_cents: number; months: number;
  parts: { key: 'necesidad' | 'gusto' | 'ahorro'; name: string; goal_pct: number; real_pct: number; amount_cents: number; ok: boolean }[];
  unclassified_cents: number; tip: string;
}

/** 50/30/20 real vs meta: necesidades y gustos por naturaleza de la categoría; ahorro = transferencias a cuentas "para guardar". Base: ingreso real del periodo (o el declarado si no hubo). */
export async function reporteRegla(db: Db, user: UserRow, range: RepRange, account?: string | null, idx?: CategoryIndex): Promise<ReglaReport> {
  const ix = idx ?? (await categoryIndex(db, user.id));
  const nonIncome = ix.all.filter((c) => ix.isNonIncome(c.id)).map((c) => c.id);
  const [gastos, tot] = await Promise.all([
    sumByMonthCategory(db, user.id, user.timezone, { from: range.from, to: range.to, account }, 'gasto'),
    monthTotals(db, user.id, user.timezone, { from: range.from, to: range.to, account }, nonIncome)
  ]);
  const set = new Set(range.months);
  let nec = 0, gusto = 0, sin = 0;
  for (const g of gastos) { if (!set.has(g.month)) continue; const n = ix.nature(g.category_id); if (n === 'necesidad') nec += g.amount_cents; else if (n === 'gusto') gusto += g.amount_cents; else if (n === 'ahorro') { /* se mide por transferencias */ } else sin += g.amount_cents; }
  let income = 0, saving = 0;
  for (const t of tot) { if (!set.has(t.month)) continue; income += t.income_cents; saving += t.saving_cents; }
  const base = income > 0 ? income : (user.monthly_income_cents ?? 0) * range.months.length;
  const pct = (v: number) => (base > 0 ? Math.round((v / base) * 100) : 0);
  const parts: ReglaReport['parts'] = [
    { key: 'necesidad', name: 'Necesidades', goal_pct: 50, real_pct: pct(nec), amount_cents: nec, ok: pct(nec) <= 50 },
    { key: 'gusto', name: 'Gustos', goal_pct: 30, real_pct: pct(gusto), amount_cents: gusto, ok: pct(gusto) <= 30 },
    { key: 'ahorro', name: 'Ahorro', goal_pct: 20, real_pct: pct(saving), amount_cents: saving, ok: pct(saving) >= 20 }
  ];
  const worst = parts.find((p) => !p.ok);
  const tip = base <= 0 ? 'Sin ingreso en el periodo: registra tu sueldo o ponlo en Configuración para medir la regla.' : !worst ? 'Cumples la regla 50/30/20. Sigue así.' : worst.key === 'ahorro' ? `Ahorro en ${worst.real_pct} %: te faltan ${formatMoney(Math.round((base * 0.2 - saving)))} para llegar al 20 %.` : `${worst.name} ${worst.real_pct - worst.goal_pct} puntos arriba de la meta (${formatMoney(Math.round((worst.amount_cents - base * worst.goal_pct / 100)))} de más).`;
  return { income_cents: base, months: range.months.length, parts, unclassified_cents: sin, tip };
}

export interface SemanaReport { items: { dow: number; label: string; amount_cents: number; count: number; days: number; avg_cents: number }[]; max_dow: number | null; min_dow: number | null; tip: string }
const DOW = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
const DOW_LONG = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];

export async function reporteSemana(db: Db, user: UserRow, range: RepRange, account?: string | null): Promise<SemanaReport> {
  const rows = await sumExpenseByWeekday(db, user.id, user.timezone, { from: range.from, to: range.to, account });
  const items = [1, 2, 3, 4, 5, 6, 0].map((dow) => { const r = rows.find((x) => x.dow === dow); const days = r?.days ?? 0; return { dow, label: DOW[dow], amount_cents: r?.amount_cents ?? 0, count: r?.count ?? 0, days, avg_cents: days > 0 ? Math.round((r?.amount_cents ?? 0) / days) : 0 }; });
  const withData = items.filter((i) => i.days > 0);
  const max = withData.length ? withData.reduce((a, b) => (b.avg_cents > a.avg_cents ? b : a)) : null;
  const min = withData.length ? withData.reduce((a, b) => (b.avg_cents < a.avg_cents ? b : a)) : null;
  const tip = !max || !min ? 'Sin gastos en el periodo.' : max.dow === min.dow ? `Solo hay gastos los ${DOW_LONG[max.dow]}.` : `Tu día caro es el ${DOW_LONG[max.dow]} (${formatMoney(Math.round(max.avg_cents))} en promedio); el más tranquilo, el ${DOW_LONG[min.dow]} (${formatMoney(Math.round(min.avg_cents))}).`;
  return { items, max_dow: max?.dow ?? null, min_dow: min?.dow ?? null, tip };
}

// ---------- Tipos y categorías (tabla del Preview: Obligatorios / Necesarios / Discrecionales / Ahorro, % del ingreso, Ingreso real, Tasa de ahorro) ----------

export type TipoKey = 'obligatorios' | 'necesarios' | 'membresias' | 'discrecionales' | 'ahorro';
export const TIPO_DEFS: { key: TipoKey; name: string; color: string; hint: string }[] = [
  { key: 'obligatorios', name: 'Obligatorios', color: '#5B4B9E', hint: 'Necesidades fijas: vivienda, cuotas, servicios' },
  { key: 'necesarios', name: 'Necesarios', color: '#9A8BE0', hint: 'Necesidades variables: comida, transporte' },
  { key: 'membresias', name: 'Membresías', color: '#B9831A', hint: 'Gustos fijos: suscripciones, gimnasio' },
  { key: 'discrecionales', name: 'Discrecionales', color: '#E6B450', hint: 'Gustos: delivery, ropa, entretenimiento' },
  { key: 'ahorro', name: 'Ahorro', color: '#1AAB8A', hint: 'Transferencias a cuentas para guardar y metas' }
];

export interface TipoLine extends RepLine { key: TipoKey; color: string; pct_income: number }
export interface TiposReport {
  range: GastosReport['range'];
  groups: TipoLine[];                       // cada grupo con sus categorías raíz como children (pct_income en cada fila)
  expense_by_month: number[]; expense_total_cents: number; expense_pct_income: number;
  income_by_month: number[]; income_total_cents: number; income_avg_cents: number;
  saving_by_month: number[]; saving_total_cents: number;
  saving_rate_by_month: (number | null)[]; saving_rate_pct: number | null;
  sin_tipo_cents: number;
}

/**
 * Agrupa el gasto por tipo con la naturaleza y la fijeza de la categoría RAÍZ (necesidad+fija = Obligatorios, necesidad variable = Necesarios, gusto fijo = Membresías, gusto variable = Discrecionales).
 * Ahorro = transferencias a cuentas "para guardar" (la misma regla del 50/30/20). "% ing." = promedio mensual de la fila ÷ promedio mensual del ingreso real.
 */
export async function reporteTipos(db: Db, user: UserRow, range: RepRange, account?: string | null, idx?: CategoryIndex, gastos?: GastosReport): Promise<TiposReport> {
  const ix = idx ?? (await categoryIndex(db, user.id));
  const g = gastos ?? (await reporteGastos(db, user, range, account, ix));
  const nonIncome = ix.all.filter((c) => ix.isNonIncome(c.id)).map((c) => c.id);
  const tot = await monthTotals(db, user.id, user.timezone, { from: range.from, to: range.to, account }, nonIncome);
  const n = range.months.length;
  const mi = new Map(range.months.map((m, i) => [m, i]));
  const income = new Array<number>(n).fill(0), saving = new Array<number>(n).fill(0);
  for (const t of tot) { const i = mi.get(t.month); if (i === undefined) continue; income[i] += t.income_cents; saving[i] += t.saving_cents; }
  const incomeTotal = income.reduce((a, b) => a + b, 0);
  const activeIncome = income.filter((v) => v > 0).length || 1;
  const incomeAvg = n > 1 ? Math.round(incomeTotal / activeIncome) : incomeTotal;
  const pctInc = (avg: number) => (incomeAvg > 0 ? Math.round((avg / incomeAvg) * 100) : 0);
  const groups = new Map<TipoKey, TipoLine>();
  const mk = (d: (typeof TIPO_DEFS)[number]): TipoLine => ({ ...lineOf(d.key, d.name, '', n), key: d.key, color: d.color, pct_income: 0, children: [] });
  for (const d of TIPO_DEFS) groups.set(d.key, mk(d));
  let sinTipo = 0;
  for (const l of g.lines) {
    const cat = ix.get(l.id);
    const nat = cat ? ix.nature(cat.id) : null;
    let key: TipoKey | null = nat === 'necesidad' ? (cat?.is_fixed ? 'obligatorios' : 'necesarios') : nat === 'gusto' ? (cat?.is_fixed ? 'membresias' : 'discrecionales') : nat === 'ahorro' ? 'ahorro' : null;
    if (!key) { sinTipo += l.total_cents; key = cat?.is_fixed ? 'obligatorios' : 'necesarios'; }
    const grp = groups.get(key)!;
    const child: TipoLine = { ...l, children: undefined, key, color: grp.color, pct_income: 0 };
    grp.children!.push(child);
    for (let i = 0; i < n; i++) grp.by_month[i] += l.by_month[i];
    grp.total_cents += l.total_cents; grp.count += l.count;
  }
  const ah = groups.get('ahorro')!;
  const savingTotal = saving.reduce((a, b) => a + b, 0);
  if (saving.some((v) => v !== 0)) {
    const line: TipoLine = { ...lineOf('ahorro:transferencias', 'A cuentas para guardar e inversiones', '💜', n), key: 'ahorro', color: ah.color, pct_income: 0 };
    line.by_month = [...saving]; line.total_cents = savingTotal; line.count = 0;
    ah.children!.push(line);
    for (let i = 0; i < n; i++) ah.by_month[i] += saving[i];
    ah.total_cents += savingTotal;
  }
  const out = [...groups.values()].filter((grp) => grp.total_cents !== 0 || grp.children!.length > 0 || (grp.key !== 'ahorro' && grp.key !== 'membresias'));
  const grand = g.total_cents;
  for (const grp of out) {
    finish([grp], range.months, grand);
    grp.pct_income = pctInc(grp.avg_cents);
    const kids = finish(grp.children ?? [], range.months, grand) as TipoLine[];
    for (const c of kids) c.pct_income = pctInc(c.avg_cents);
    grp.children = kids;
  }
  const expAvg = n > 1 ? Math.round(grand / (g.totals_by_month.filter((v) => v > 0).length || 1)) : grand;
  const savingRate = range.months.map((_, i) => (income[i] > 0 ? Math.round(((ah.by_month[i]) / income[i]) * 100) : null));
  return {
    range: g.range, groups: out,
    expense_by_month: g.totals_by_month, expense_total_cents: grand, expense_pct_income: pctInc(expAvg),
    income_by_month: income, income_total_cents: incomeTotal, income_avg_cents: incomeAvg,
    saving_by_month: ah.by_month, saving_total_cents: ah.total_cents,
    saving_rate_by_month: savingRate, saving_rate_pct: incomeTotal > 0 ? Math.round((ah.total_cents / incomeTotal) * 100) : null,
    sin_tipo_cents: sinTipo
  };
}

// ---------- Dónde se te va ----------

export interface DondeVaReport {
  label: string; total_cents: number;
  categories: { id: string; name: string; emoji: string; amount_cents: number; count: number; per_time_cents: number; pct: number }[];
  merchants: { name: string; amount_cents: number; count: number; per_time_cents: number; pct: number }[];
  insight: string;
}

/** Top categorías (del reporte de gastos) y top comercios con veces y promedio por vez, más "lo que esto te dice" */
export async function reporteDondeVa(db: Db, user: UserRow, range: RepRange, account?: string | null, idx?: CategoryIndex, gastos?: GastosReport): Promise<DondeVaReport> {
  const ix = idx ?? (await categoryIndex(db, user.id));
  const g = gastos ?? (await reporteGastos(db, user, range, account, ix));
  const nonExpense = ix.all.filter((c) => ix.isNonExpense(c.id)).map((c) => c.id);
  const rows = await sumExpenseByMerchant(db, user.id, { from: range.from, to: range.to, account }, nonExpense, 10);
  const total = g.total_cents;
  const categories = g.lines.slice(0, 10).map((l) => ({ id: l.id, name: l.name, emoji: l.emoji, amount_cents: l.total_cents, count: l.count, per_time_cents: Math.round(l.total_cents / Math.max(1, l.count)), pct: l.pct }));
  const merchants = rows.map((r) => ({ name: r.merchant, amount_cents: r.amount_cents, count: r.count, per_time_cents: Math.round(r.amount_cents / Math.max(1, r.count)), pct: total > 0 ? Math.round((r.amount_cents / total) * 100) : 0 }));
  const fmt = (c: number) => formatMoney(Math.round(c));
  let insight: string;
  if (!total) insight = 'Sin gastos en este periodo.';
  else {
    const chicos = merchants.filter((m) => m.per_time_cents <= hormigaMax() * 2 && m.count >= 3).slice(0, 2);
    const grande = merchants[0];
    if (chicos.length) {
      const suma = chicos.reduce((s, m) => s + m.amount_cents, 0), veces = chicos.reduce((s, m) => s + m.count, 0);
      insight = `${chicos.map((m) => m.name).join(' y ')} suma${chicos.length > 1 ? 'n' : ''} ${fmt(suma)} en ${veces} compras chicas (${Math.round((suma / total) * 100)} % de tu gasto). Ahí es donde una decisión pequeña se nota.`;
      if (grande && !chicos.includes(grande) && grande.count >= 2) insight += ` ${grande.name} es grande (${fmt(grande.amount_cents)}) pero son ${grande.count} compras de ${fmt(grande.per_time_cents)}: eso es normal.`;
    } else if (grande) insight = `Donde más se te va es ${grande.name}: ${fmt(grande.amount_cents)} en ${grande.count} ${grande.count === 1 ? 'compra' : 'compras'} (${fmt(grande.per_time_cents)} por vez). ${categories[0] ? `Por categoría, ${categories[0].name} se lleva el ${categories[0].pct} %.` : ''}`;
    else insight = categories[0] ? `${categories[0].name} se lleva el ${categories[0].pct} % de lo que gastaste (${fmt(categories[0].amount_cents)} en ${categories[0].count} movimientos). Registra el comercio y te digo dónde cae.` : 'Sin gastos en este periodo.';
  }
  return { label: range.label, total_cents: total, categories, merchants, insight };
}

// ---------- Tu 2026: resumen anual ----------

export interface AnualKpi { key: string; title: string; value: string; detail: string }
export interface AnualReport {
  year: string; months_with_data: number;
  income_cents: number; expense_cents: number; saving_cents: number; saving_rate_pct: number | null;
  best_month: { month: string; label: string; rate_pct: number } | null;
  hormiga_cents: number; hormiga_count: number;
  streak_record: number;
  net_worth_delta_cents: number | null; net_worth_from: string | null;
  debt_paid_cents: number; debt_people: string[]; card_payments_cents: number;
  goals_total: number; goals_done: number; goals_on_track: number;
  kpis: AnualKpi[];
  cards: { emoji: string; title: string; subtitle: string }[];
  ready: boolean;   // hay al menos un mes con movimientos
}

export interface AnualInputs {
  totals: { month: string; income_cents: number; expense_cents: number; saving_cents: number }[];
  hormiga: { total_cents: number; count: number };
  streak_record: number;
  snapshots: { month: string; net_cents: number }[];
  debt: { total_cents: number; people: string[] };
  card_payments_cents: number;
  goals: { name: string; emoji: string; target_cents: number; saved_cents: number; monthly_cents: number; deadline: string | null; is_active: boolean }[];
  year: string; current_month: string;
}

const fmtS = (c: number) => formatMoney(Math.round(c));

/** Cálculo puro del resumen anual (probable sin BD) */
export function calcularAnual(i: AnualInputs): AnualReport {
  const months = i.totals.filter((t) => t.month.startsWith(i.year));
  const income = months.reduce((s, t) => s + t.income_cents, 0);
  const expense = months.reduce((s, t) => s + t.expense_cents, 0);
  const saving = months.reduce((s, t) => s + t.saving_cents, 0);
  const withData = months.filter((t) => t.income_cents > 0 || t.expense_cents > 0).length;
  const rate = income > 0 ? Math.round((saving / income) * 100) : null;
  const best = months.filter((t) => t.income_cents > 0).map((t) => ({ month: t.month, label: monthLabel(t.month), rate_pct: Math.round((t.saving_cents / t.income_cents) * 100) })).sort((a, b) => b.rate_pct - a.rate_pct)[0] ?? null;
  const snaps = i.snapshots.filter((s) => s.month.startsWith(i.year)).sort((a, b) => (a.month < b.month ? -1 : 1));
  const nwDelta = snaps.length >= 2 ? snaps[snaps.length - 1].net_cents - snaps[0].net_cents : null;
  const active = i.goals.filter((g) => g.is_active || g.saved_cents >= g.target_cents);
  const done = active.filter((g) => g.saved_cents >= g.target_cents).length;
  const onTrack = active.filter((g) => {
    if (g.saved_cents >= g.target_cents || !g.deadline || g.monthly_cents <= 0) return false;
    const [y, m] = g.deadline.split('-').map(Number);
    const left = (y - Number(i.current_month.slice(0, 4))) * 12 + (m - Number(i.current_month.slice(5, 7)));
    return left > 0 && (g.target_cents - g.saved_cents) / left <= g.monthly_cents;
  }).length;
  const pctIng = income > 0 ? Math.round((expense / income) * 100) : null;
  const kpis: AnualKpi[] = [
    { key: 'ingreso', title: 'Ingresaste', value: fmtS(income), detail: `${withData} ${withData === 1 ? 'mes' : 'meses'} con movimientos` },
    { key: 'gasto', title: 'Gastaste', value: fmtS(expense), detail: pctIng !== null ? `${pctIng} % del ingreso` : 'sin ingreso registrado' },
    { key: 'ahorro', title: 'Ahorro y metas', value: fmtS(saving), detail: saving < 0 ? 'retiraste más de lo que guardaste' : rate !== null ? `${rate} %, meta 20 %` : 'pasa plata a tus cuentas para guardar' },
    { key: 'mejor_mes', title: 'Mejor mes', value: best ? best.label.split(' ')[0].replace(/^\w/, (c) => c.toUpperCase()) : '—', detail: best ? (best.rate_pct < 0 ? `retiraste el ${-best.rate_pct} % de lo que ganaste` : `ahorraste ${best.rate_pct} %`) : 'todavía sin un mes con ingreso' },
    { key: 'hormiga', title: 'Hormiga', value: fmtS(i.hormiga.total_cents), detail: `${i.hormiga.count} gastos chicos` },
    { key: 'racha', title: 'Racha más larga', value: `${i.streak_record} ${i.streak_record === 1 ? 'día' : 'días'}`, detail: 'en verde' },
    { key: 'patrimonio', title: 'Patrimonio', value: nwDelta === null ? '—' : `${nwDelta >= 0 ? '+' : '−'}${fmtS(Math.abs(nwDelta))}`, detail: nwDelta === null ? 'se ve desde el segundo mes' : `desde ${monthLabel(snaps[0].month)}` },
    { key: 'deuda', title: 'Deuda pagada', value: fmtS(i.debt.total_cents + i.card_payments_cents), detail: [i.debt.people.slice(0, 2).join(' y '), i.card_payments_cents > 0 ? 'tarjeta' : ''].filter(Boolean).join(' y ') || 'préstamos y tarjetas' },
    { key: 'metas', title: 'Metas', value: active.length ? `${done} de ${active.length}` : '—', detail: active.length ? (done === active.length ? 'completadas' : `${done} ${done === 1 ? 'completada' : 'completadas'} · ${onTrack} al día`) : 'crea tu primera meta' }
  ];
  const cards: AnualReport['cards'] = [];
  if (rate !== null && rate > 0) cards.push({ emoji: '💚', title: `Ahorré el ${rate} % de lo que gané`, subtitle: `${monthLabel(months[0]?.month ?? `${i.year}-01`)} a ${monthLabel(months[months.length - 1]?.month ?? i.current_month)}` });
  if (i.streak_record >= 3) cards.push({ emoji: '🔥', title: `${i.streak_record} días seguidos en verde`, subtitle: 'mi mejor racha' });
  const g1 = active.find((g) => g.saved_cents < g.target_cents) ?? active[0];
  if (g1) cards.push({ emoji: '🎯', title: `${g1.name}: ${Math.min(100, Math.round((g1.saved_cents / Math.max(1, g1.target_cents)) * 100))} %`, subtitle: g1.saved_cents >= g1.target_cents ? 'completada' : 'en camino' });
  if (i.hormiga.count > 0 && cards.length < 3) cards.push({ emoji: '🐜', title: `${i.hormiga.count} gastos chicos vistos`, subtitle: 'ya sé dónde caen' });
  return {
    year: i.year, months_with_data: withData, income_cents: income, expense_cents: expense, saving_cents: saving, saving_rate_pct: rate, best_month: best,
    hormiga_cents: i.hormiga.total_cents, hormiga_count: i.hormiga.count, streak_record: i.streak_record,
    net_worth_delta_cents: nwDelta, net_worth_from: snaps[0]?.month ?? null, debt_paid_cents: i.debt.total_cents, debt_people: i.debt.people, card_payments_cents: i.card_payments_cents,
    goals_total: active.length, goals_done: done, goals_on_track: onTrack, kpis, cards: cards.slice(0, 3), ready: withData > 0
  };
}

export async function reporteAnual(db: Db, user: UserRow, year: string, now: Date): Promise<AnualReport> {
  const range = repRange('anio', year, now, user.timezone);
  const idx = await categoryIndex(db, user.id);
  const nonIncome = idx.all.filter((c) => idx.isNonIncome(c.id)).map((c) => c.id);
  const [totals, hormiga, settings, snaps, debt, trf, goals] = await Promise.all([
    monthTotals(db, user.id, user.timezone, { from: range.from, to: range.to }, nonIncome),
    hormigaAggs(db, user.id, user.timezone, { from: range.from, to: range.to }, hormigaMax(), 'month'),
    getUserSettings(db, user.id), listSnapshots(db, user.id, 24), loanPaymentsBetween(db, user.id, range.from, range.to),
    reporteTransferencias(db, user, range, null), listGoals(db, user.id)
  ]);
  const card = trf.lines.find((l) => l.kind === 'tarjeta')?.total_cents ?? 0;
  return calcularAnual({
    totals, hormiga: { total_cents: hormiga.total_cents, count: hormiga.count }, streak_record: settings.streak_record, snapshots: snaps.map((s) => ({ month: s.month, net_cents: s.net_cents })),
    debt: { total_cents: debt.total_cents, people: debt.people }, card_payments_cents: card,
    goals: goals.map((g) => ({ name: g.name, emoji: g.emoji, target_cents: g.target_cents, saved_cents: g.saved_cents, monthly_cents: g.monthly_cents, deadline: g.deadline, is_active: g.is_active })),
    year: range.ref, current_month: todayYmd(now, user.timezone).slice(0, 7)
  });
}

export interface ResumenReportes { gastos: GastosReport; ingresos: IngresosReport; transferencias: TransferenciasReport; medios: MediosReport; regla: ReglaReport; semana: SemanaReport; tipos: TiposReport; donde_va: DondeVaReport; accounts: { id: string; name: string; type: string }[] }

/** Todo lo del periodo en una sola llamada (la web lo pide por pestaña Año | Mes y filtra por medio de pago) */
export async function resumenReportes(db: Db, user: UserRow, period: RepPeriod, ref: string | undefined, now: Date, account?: string | null): Promise<ResumenReportes> {
  const range = repRange(period, ref, now, user.timezone);
  const [idx, accounts] = await Promise.all([categoryIndex(db, user.id), listAccounts(db, user.id, true)]);
  const gastos = await reporteGastos(db, user, range, account, idx);
  const [ingresos, transferencias, medios, regla, semana, tipos, donde_va] = await Promise.all([
    reporteIngresos(db, user, range, account, idx), reporteTransferencias(db, user, range, account, accounts),
    reporteMedios(db, user, range, accounts), reporteRegla(db, user, range, account, idx), reporteSemana(db, user, range, account),
    reporteTipos(db, user, range, account, idx, gastos), reporteDondeVa(db, user, range, account, idx, gastos)
  ]);
  return { gastos, ingresos, transferencias, medios, regla, semana, tipos, donde_va, accounts: accounts.filter((a) => a.is_active).map((a) => ({ id: a.id, name: a.name, type: a.type })) };
}

/** CSV (separador coma, comillas dobles, BOM para Excel) del listado filtrado */
export async function exportarCsv(db: Db, user: UserRow, range: RepRange, type: TxType | null, account?: string | null): Promise<string> {
  const rows = await exportRows(db, user.id, user.timezone, { from: range.from, to: range.to, account }, type);
  const esc = (v: unknown) => { if (v === null || v === undefined) return ''; const s = String(v); return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const head = ['Fecha', 'Tipo', 'Monto (S/.)', 'Cuenta', 'Destino', 'Categoría', 'Subcategoría', 'Descripción', 'Pagado a', 'Nota'];
  const lines = rows.map((r) => [r.fecha, r.tipo, (r.monto / 100).toFixed(2), r.cuenta, r.destino, r.categoria, r.subcategoria, r.descripcion, r.pagado_a, r.nota].map(esc).join(','));
  return '\uFEFF' + [head.join(','), ...lines].join('\n');
}

export { addMonths, listGoals };
