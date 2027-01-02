// Frente home · Presupuestos como el Preview (P12 v4): repaso del mes anterior con sugerencias, grupos por naturaleza
// (Necesidades › Obligatorios / Necesarios · Gustos › Discrecionales · Ahorro), "Cómo vienes" (F16), cierre de mes con
// sobrante (F5) y tarjeta "Reporte listo" (R3.2). Todo sale de los mismos agregados que el resumen del mes.
import { savingDelta } from '../db/transactions.js';
import type { Db } from '../db/pool.js';
import { listAccounts } from '../db/accounts.js';
import { categoryIndex, type CategoryIndex } from '../db/categories.js';
import { aggregateByDay } from '../db/transactions.js';
import { effectiveBudgets, effectiveBudgetsDetail, listBudgetRules, type EffectiveBudget } from '../db/budgets.js';
import { listGoals } from '../db/misc.js';
import type { Color, Nature, UserRow } from '../types.js';
import { addMonths, monthInfo, monthLabel, monthOf, daysInMonth } from '../dates.js';
import { color } from '../calc.js';
import { formatMoney } from '../money.js';
import { aSolesEnteros } from './presupuesto.js';

/** Redondea hacia arriba a múltiplos de S/. 10 (los topes se leen mejor así). */
export const aDecenas = (cents: number): number => Math.ceil(Math.max(0, cents) / 1000) * 1000;

// ---------- agregados por mes (gasto por categoría raíz, ingreso real, ahorro apartado) ----------
export interface MonthAgg { month: string; income_cents: number; expense_cents: number; saving_cents: number; by_category: Map<string, number> }

/** Gasto por categoría raíz, ingreso real y ahorro apartado de varios meses seguidos (`months` = 'YYYY-MM' ordenados). Una sola consulta. */
export async function monthAggregates(db: Db, user: UserRow, months: string[], idx?: CategoryIndex): Promise<Map<string, MonthAgg>> {
  const out = new Map<string, MonthAgg>();
  if (!months.length) return out;
  const tz = user.timezone;
  const ix = idx ?? (await categoryIndex(db, user.id));
  const accounts = await listAccounts(db, user.id);
  const first = monthInfo(new Date(), tz, months[0]);
  const last = monthInfo(new Date(), tz, months[months.length - 1]);
  const aggs = await aggregateByDay(db, user.id, tz, first.start, last.end);
  for (const m of months) out.set(m, { month: m, income_cents: 0, expense_cents: 0, saving_cents: 0, by_category: new Map() });
  for (const a of aggs) {
    const m = out.get(monthOf(a.day));
    if (!m) continue;
    if (a.type === 'ingreso') { if (!ix.isNonIncome(a.category_id)) m.income_cents += a.amount_cents; continue; }
    m.saving_cents += savingDelta(accounts, a);
    if (a.type === 'transferencia') continue;
    if (ix.isNonExpense(a.category_id)) continue;
    m.expense_cents += a.amount_cents;
    const root = ix.root(a.category_id)?.id ?? 'sin';
    m.by_category.set(root, (m.by_category.get(root) ?? 0) + a.amount_cents);
  }
  return out;
}

/** Los últimos `n` meses terminando en `month` (incluido), en orden cronológico. */
export function lastMonths(month: string, n: number): string[] {
  const out: string[] = [];
  for (let i = n - 1; i >= 0; i--) out.push(addMonths(month, -i));
  return out;
}

// ---------- repaso del mes anterior (P12) ----------
export type RepasoEstado = 'cumplida' | 'excedida' | 'holgada';
export interface RepasoItem {
  category: { id: string; name: string; emoji: string; nature: Nature | null; is_fixed: boolean };
  used_cents: number;
  limit_cents: number;
  pct: number;
  estado: RepasoEstado;
  /** tope propuesto para el mes en curso (null = se mantiene) */
  suggested_cents: number | null;
  reason: string;
}
export interface Repaso {
  prev_month: string;
  prev_label: string;
  month: string;
  label: string;
  items: RepasoItem[];
  cumplidas: RepasoItem[];
  excedidas: RepasoItem[];
  /** sugerencias con cambio de tope (lo que aplica "Aplicar sugerencias") */
  sugerencias: { category_id: string; name: string; emoji: string; from_cents: number; to_cents: number; reason: string }[];
  /** hay datos del mes anterior para opinar */
  has_data: boolean;
}

/**
 * Compara lo gastado el mes anterior contra sus topes y propone topes para este mes.
 * Regla: excedida entre 100 y 160 % en una necesidad → subir al gasto real redondeado a decenas ("eres realista");
 * excedida en un gusto → se mantiene ("te conviene el reto"); holgada (≤ 50 %) → bajar a 120 % de lo gastado, sin recortar más del 40 % del tope.
 * Los fijos no se tocan: su tope es el pago.
 */
export async function repasoMesAnterior(db: Db, user: UserRow, month: string, idx?: CategoryIndex): Promise<Repaso> {
  const ix = idx ?? (await categoryIndex(db, user.id));
  const prev = addMonths(month, -1);
  const [aggs, prevBudgets, curBudgets] = await Promise.all([monthAggregates(db, user, [prev], ix), effectiveBudgets(db, user.id, prev), effectiveBudgets(db, user.id, month)]);
  const agg = aggs.get(prev)!;
  const items: RepasoItem[] = [];
  for (const [catId, limit] of prevBudgets) {
    const c = ix.get(catId);
    if (!c || limit <= 0) continue;
    const used = agg.by_category.get(catId) ?? 0;
    const pct = Math.round((used / limit) * 100);
    const estado: RepasoEstado = pct > 100 ? 'excedida' : pct <= 50 ? 'holgada' : 'cumplida';
    let suggested: number | null = null;
    let reason = '';
    const nat = ix.nature(catId);
    const curLimit = curBudgets.get(catId) ?? limit;
    if (c.is_fixed) reason = 'fijo: el tope es el pago';
    else if (estado === 'excedida' && pct <= 160 && nat !== 'gusto') { suggested = aDecenas(used); reason = 'eres realista: ajusta el tope a lo que de verdad gastas'; }
    else if (estado === 'excedida' && pct > 160 && nat !== 'gusto') { suggested = aDecenas(limit * 1.3); reason = 'muy por encima: sube un 30 % y revisa el hábito'; }
    else if (estado === 'excedida') reason = 'se mantiene: te conviene el reto';
    else if (estado === 'holgada' && used > 0) { suggested = Math.max(aDecenas(used * 1.2), aDecenas(limit * 0.6)); reason = 'sobró la mitad: baja el tope (como mucho un 40 %) y libera plata para ahorro'; }
    else if (estado === 'holgada') reason = 'sin gasto el mes pasado: revisa si el tope sobra';
    else reason = 'cumplida, se mantiene';
    if (suggested !== null && suggested === curLimit) { suggested = null; reason = 'ya ajustado este mes'; }
    items.push({ category: { id: c.id, name: c.name, emoji: c.emoji, nature: nat, is_fixed: c.is_fixed }, used_cents: used, limit_cents: limit, pct, estado, suggested_cents: suggested, reason });
  }
  items.sort((a, b) => b.pct - a.pct);
  const has_data = agg.expense_cents > 0;
  return {
    prev_month: prev, prev_label: monthLabel(prev), month, label: monthLabel(month), items,
    cumplidas: items.filter((i) => i.estado === 'cumplida'), excedidas: items.filter((i) => i.estado === 'excedida'),
    sugerencias: has_data ? items.filter((i) => i.suggested_cents !== null).map((i) => ({ category_id: i.category.id, name: i.category.name, emoji: i.category.emoji, from_cents: curBudgets.get(i.category.id) ?? i.limit_cents, to_cents: i.suggested_cents!, reason: i.reason })) : [],
    has_data
  };
}

// ---------- "Cómo vienes" (F16): mapa de cumplimiento de los últimos meses ----------
export interface CumplimientoFila { category: { id: string; name: string; emoji: string }; cells: { month: string; pct: number | null; color: Color | null }[]; alerta: string | null }
export interface Cumplimiento { months: { month: string; label: string }[]; rows: CumplimientoFila[]; months_with_data: number }

export async function comoVienes(db: Db, user: UserRow, month: string, n = 6, idx?: CategoryIndex): Promise<Cumplimiento> {
  const ix = idx ?? (await categoryIndex(db, user.id));
  const months = lastMonths(month, n);
  const [aggs, ...budgets] = await Promise.all([monthAggregates(db, user, months, ix), ...months.map((m) => effectiveBudgets(db, user.id, m))]);
  const catIds = new Set<string>();
  for (const b of budgets) for (const k of b.keys()) catIds.add(k);
  const rows: CumplimientoFila[] = [];
  for (const catId of catIds) {
    const c = ix.get(catId);
    if (!c || c.is_fixed) continue; // los fijos no cuentan: pagar lo previsto es lo normal
    const cells = months.map((m, i) => {
      const limit = budgets[i].get(catId) ?? 0;
      const used = aggs.get(m)?.by_category.get(catId) ?? 0;
      if (limit <= 0 || (used === 0 && (aggs.get(m)?.expense_cents ?? 0) === 0)) return { month: m, pct: null, color: null };
      const pct = Math.round((used / limit) * 100);
      return { month: m, pct, color: color(pct, user.income_variable) };
    });
    const conDato = cells.filter((x) => x.pct !== null);
    const malos = conDato.filter((x) => x.color !== 'verde').length;
    const alerta = conDato.length >= 3 && malos >= Math.ceil(conDato.length * 0.6) ? `${malos} de ${conDato.length} meses en amarillo o rojo. O el tope está mal puesto o es tu hábito más caro.` : null;
    if (conDato.length) rows.push({ category: { id: c.id, name: c.name, emoji: c.emoji }, cells, alerta });
  }
  rows.sort((a, b) => (b.cells.filter((x) => x.color && x.color !== 'verde').length) - (a.cells.filter((x) => x.color && x.color !== 'verde').length));
  const months_with_data = months.filter((m) => (aggs.get(m)?.expense_cents ?? 0) > 0).length;
  return { months: months.map((m) => ({ month: m, label: monthLabel(m).slice(0, 3) })), rows, months_with_data };
}

// ---------- grupos por naturaleza (Necesidades · Gustos · Ahorro) ----------
export interface GrupoCat { id: string; name: string; emoji: string; limit_cents: number; used_cents: number; pct: number; color: Color; message: string; is_fixed: boolean; origin?: EffectiveBudget['origin']; base_cents?: number | null }
/** Un pago fijo del mes dentro del presupuesto: no lleva tope, su tope es el pago */
export interface FijoItem { id: string; commitment_id: string; name: string; emoji: string; amount_cents: number; paid: boolean; day: number; with_card: boolean; account: string | null }
export interface FijoInput extends FijoItem { root_id: string | null; nature: Nature | null }
export interface Subgrupo { key: 'obligatorios' | 'necesarios' | 'membresias' | 'discrecionales' | 'ahorro'; title: string; items: GrupoCat[]; fijos?: FijoItem[]; plan_cents?: number }
export interface Grupo {
  key: Nature;
  title: string;
  /** meta del grupo en % del ingreso (50 / 30 / 20) */
  meta_pct: number;
  /** % real del ingreso del mes que va a este grupo (gasto o ahorro) */
  pct: number;
  amount_cents: number;
  limit_cents: number;
  /** pagos fijos + topes del mes (o aporte de metas): lo que armaste para este grupo, y su % del ingreso */
  plan_cents: number;
  plan_pct: number;
  subgroups: Subgrupo[];
}

export interface GroupInput { id: string; name: string; emoji: string; limit_cents: number; used_cents: number; pct: number; color: Color; message: string; is_fixed: boolean; nature: Nature | null; origin?: EffectiveBudget['origin']; base_cents?: number | null }

/** Arma los tres grupos del Preview a partir de los topes del mes. `saving_cents` = ahorro apartado del mes; `goals` = metas con su aporte mensual. */
export function agruparPresupuesto(items: GroupInput[], incomeCents: number, saving: { saving_cents: number; goals: { id: string; name: string; emoji: string; monthly_cents: number; contributed_cents: number }[] }, fijos: FijoInput[] = [], planIncomeCents = incomeCents): Grupo[] {
  const planPct = (c: number) => (planIncomeCents > 0 ? Math.round((c / planIncomeCents) * 100) : 0);
  const pctOf = (c: number) => (incomeCents > 0 ? Math.round((c / incomeCents) * 100) : 0);
  const nec = items.filter((i) => i.nature === 'necesidad' || (!i.nature && i.is_fixed));
  const gus = items.filter((i) => i.nature === 'gusto' || (!i.nature && !i.is_fixed));
  const sum = (xs: GroupInput[], k: 'used_cents' | 'limit_cents') => xs.reduce((s, i) => s + i[k], 0);
  const strip = (i: GroupInput): GrupoCat => { const { nature: _n, ...rest } = i; return rest; };
  const ahorroItems: GrupoCat[] = saving.goals.map((g) => {
    const pct = g.monthly_cents > 0 ? Math.round((g.contributed_cents / g.monthly_cents) * 100) : 100;
    return { id: g.id, name: g.name, emoji: g.emoji, limit_cents: g.monthly_cents, used_cents: g.contributed_cents, pct, color: pct >= 100 ? 'verde' : 'rojo', message: g.monthly_cents <= 0 ? 'Sin mínimo, todo suma' : pct >= 100 ? 'Mínimo cumplido' : `Te falta ${formatMoney(g.monthly_cents - g.contributed_cents, { compact: true })}`, is_fixed: false };
  });
 // sin categoría o sin naturaleza cuenta como necesidad: es algo que pagas sí o sí
  const fNec = fijos.filter((f) => f.nature !== 'gusto' && f.nature !== 'ahorro'), fGus = fijos.filter((f) => f.nature === 'gusto');
  const sinRaiz = (f: FijoInput): FijoItem => { const { root_id: _r, nature: _n, ...rest } = f; return rest; };
  // un tope sobre una categoría que ya tiene pagos fijos no se suma dos veces: manda el mayor
  const plan = (fs: FijoInput[], xs: GroupInput[]): number => {
    const porRaiz = new Map<string, number>();
    for (const f of fs) if (f.root_id) porRaiz.set(f.root_id, (porRaiz.get(f.root_id) ?? 0) + f.amount_cents);
    return fs.reduce((s, f) => s + f.amount_cents, 0) + xs.reduce((s, i) => s + Math.max(0, i.limit_cents - (porRaiz.get(i.id) ?? 0)), 0);
  };
  const obl = plan(fNec, nec.filter((i) => i.is_fixed)), necVar = plan(fNec, nec) - obl;
  const mem = fGus.reduce((s, f) => s + f.amount_cents, 0), disc = plan(fGus, gus) - mem;
  const aho = saving.goals.reduce((s, g) => s + g.monthly_cents, 0);
  return [
    { key: 'necesidad', title: 'Necesidades', meta_pct: 50, pct: pctOf(sum(nec, 'used_cents')), amount_cents: sum(nec, 'used_cents'), limit_cents: sum(nec, 'limit_cents'), plan_cents: obl + necVar, plan_pct: planPct(obl + necVar), subgroups: ([
      { key: 'obligatorios', title: 'Obligatorios · fijo', items: nec.filter((i) => i.is_fixed).map(strip), fijos: fNec.map(sinRaiz), plan_cents: obl },
      { key: 'necesarios', title: 'Necesarios · variable', items: nec.filter((i) => !i.is_fixed).map(strip), plan_cents: necVar }
    ] as Subgrupo[]).filter((s) => s.items.length || s.fijos) },
    { key: 'gusto', title: 'Gustos', meta_pct: 30, pct: pctOf(sum(gus, 'used_cents')), amount_cents: sum(gus, 'used_cents'), limit_cents: sum(gus, 'limit_cents'), plan_cents: mem + disc, plan_pct: planPct(mem + disc), subgroups: ([
      { key: 'membresias', title: 'Membresías · fijo', items: [], fijos: fGus.map(sinRaiz), plan_cents: mem },
      { key: 'discrecionales', title: 'Discrecionales · variable', items: gus.map(strip), plan_cents: disc }
    ] as Subgrupo[]).filter((s) => s.items.length || s.fijos?.length) },
    { key: 'ahorro', title: 'Ahorro', meta_pct: 20, pct: pctOf(saving.saving_cents), amount_cents: saving.saving_cents, limit_cents: aho, plan_cents: aho, plan_pct: planPct(aho), subgroups: ahorroItems.length ? [{ key: 'ahorro', title: 'Ahorro · mínimo, no tope', items: ahorroItems, plan_cents: aho }] : [] }
  ];
}

// ---------- topes por mes: lista de excepciones para la pantalla ----------
export interface ExcepcionFila { category: { id: string; name: string; emoji: string }; base_cents: number | null; rules: { id: string; month_of_year: number; label: string; limit_cents: number; note: string | null }[] }
const MES_CORTO = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
export const mesCorto = (moy: number) => MES_CORTO[moy - 1] ?? String(moy);

export async function excepcionesPorMes(db: Db, user: UserRow, month: string, idx?: CategoryIndex): Promise<ExcepcionFila[]> {
  const ix = idx ?? (await categoryIndex(db, user.id));
  const [rules, detail] = await Promise.all([listBudgetRules(db, user.id), effectiveBudgetsDetail(db, user.id, month)]);
  const byCat = new Map<string, ExcepcionFila>();
  for (const r of rules) {
    const c = ix.get(r.category_id);
    if (!c) continue;
    const row = byCat.get(r.category_id) ?? { category: { id: c.id, name: c.name, emoji: c.emoji }, base_cents: detail.get(r.category_id)?.base_cents ?? null, rules: [] };
    row.rules.push({ id: r.id, month_of_year: r.month_of_year, label: mesCorto(r.month_of_year), limit_cents: r.limit_cents, note: r.note });
    byCat.set(r.category_id, row);
  }
  return [...byCat.values()];
}

/**
 * Propuesta de excepción por patrón (F14): si el año pasado, en el mes que viene (o este), una categoría gastó ≥ 2.5× su promedio
 * mensual y ≥ 1.5× el tope base, se propone ese monto redondeado. Mira 13 meses atrás con una sola consulta.
 */
export async function proponerExcepciones(db: Db, user: UserRow, month: string, idx?: CategoryIndex): Promise<{ category: { id: string; name: string; emoji: string }; month_of_year: number; label: string; suggested_cents: number; base_cents: number; veces: number }[]> {
  const ix = idx ?? (await categoryIndex(db, user.id));
  const months = lastMonths(month, 13);
  const [aggs, detail, rules] = await Promise.all([monthAggregates(db, user, months, ix), effectiveBudgetsDetail(db, user.id, month), listBudgetRules(db, user.id)]);
  const out: { category: { id: string; name: string; emoji: string }; month_of_year: number; label: string; suggested_cents: number; base_cents: number; veces: number }[] = [];
  const targets = [Number(month.slice(5, 7)), Number(addMonths(month, 1).slice(5, 7))];
  for (const [catId, eb] of detail) {
    const c = ix.get(catId);
    if (!c || c.is_fixed || !eb.base_cents) continue;
    const vals = months.map((m) => aggs.get(m)?.by_category.get(catId) ?? 0);
    const conDato = vals.filter((v) => v > 0);
    if (conDato.length < 4) continue;
    const avg = conDato.reduce((s, v) => s + v, 0) / conDato.length;
    for (const moy of targets) {
      if (rules.some((r) => r.category_id === catId && r.month_of_year === moy)) continue;
      const i = months.findIndex((m) => Number(m.slice(5, 7)) === moy && m !== month && m !== addMonths(month, 1));
      if (i < 0) continue;
      const v = vals[i];
      if (v >= avg * 2.5 && v >= eb.base_cents * 1.5) out.push({ category: { id: c.id, name: c.name, emoji: c.emoji }, month_of_year: moy, label: mesCorto(moy), suggested_cents: aDecenas(v), base_cents: eb.base_cents, veces: Math.round((v / Math.max(1, avg)) * 10) / 10 });
    }
  }
  return out;
}

// ---------- cierre de mes (F5) y reporte listo (R3.2) ----------
export interface CierreMes {
  month: string;           // el mes que cerró
  label: string;
  income_cents: number;
  expense_cents: number;
  saving_cents: number;
  /** lo que quedó sin gastar ni apartar: ingreso − gasto − ahorro (0 si fue negativo) */
  sobrante_cents: number;
  /** meta de prioridad 1 a la que se propone moverlo */
  goal: { id: string; name: string; emoji: string; target_cents: number; saved_cents: number; account_id: string | null } | null;
}

export async function cierreMes(db: Db, user: UserRow, now = new Date()): Promise<CierreMes> {
  const cur = monthInfo(now, user.timezone).month;
  const prev = addMonths(cur, -1);
  const [aggs, goals] = await Promise.all([monthAggregates(db, user, [prev]), listGoals(db, user.id)]);
  const a = aggs.get(prev)!;
  const sobrante = Math.max(0, a.income_cents - a.expense_cents - a.saving_cents);
  const g = [...goals].filter((x) => x.saved_cents < x.target_cents).sort((x, y) => x.priority - y.priority)[0] ?? null;
  return { month: prev, label: monthLabel(prev), income_cents: a.income_cents, expense_cents: a.expense_cents, saving_cents: a.saving_cents, sobrante_cents: aSolesEnteros(sobrante) === 0 ? 0 : Math.floor(sobrante / 100) * 100, goal: g ? { id: g.id, name: g.name, emoji: g.emoji, target_cents: g.target_cents, saved_cents: g.saved_cents, account_id: g.account_id } : null };
}

export interface ReporteListo { month: string; label: string; expense_cents: number; prev_expense_cents: number; delta_pct: number | null; saving_pct: number; detail: string }

/** Resumen de una línea del mes que cerró: "Gastaste 1,300 (−8 % vs marzo) · Ahorro 40 %". */
export async function reporteListo(db: Db, user: UserRow, now = new Date()): Promise<ReporteListo> {
  const cur = monthInfo(now, user.timezone).month;
  const prev = addMonths(cur, -1);
  const prev2 = addMonths(cur, -2);
  const aggs = await monthAggregates(db, user, [prev2, prev]);
  const a = aggs.get(prev)!;
  const b = aggs.get(prev2)!;
  const delta = b.expense_cents > 0 ? Math.round(((a.expense_cents - b.expense_cents) / b.expense_cents) * 100) : null;
  const saving_pct = a.income_cents > 0 ? Math.round((a.saving_cents / a.income_cents) * 100) : 0;
  const parts = [`Gastaste ${formatMoney(a.expense_cents, { compact: true })}`];
  if (delta !== null) parts[0] += ` (${delta > 0 ? '+' : ''}${delta} % vs ${monthLabel(prev2)})`;
  if (a.income_cents > 0) parts.push(`Ahorro ${saving_pct} %`);
  return { month: prev, label: monthLabel(prev), expense_cents: a.expense_cents, prev_expense_cents: b.expense_cents, delta_pct: delta, saving_pct, detail: parts.join(' · ') };
}

export { daysInMonth };
