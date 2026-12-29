// Cálculos puros del coach (sin base de datos). Todo en centavos.
import { home } from './moneda.js';
import { createHash } from 'node:crypto';
import type { Color, MonthStatus, Nature } from './types.js';
import { formatNumber } from './money.js';

// ---------- semáforo ----------

/** verde < 70, amarillo 70–89, rojo ≥ 90 · ingreso variable: 60 / 80 */
export function color(pct: number, incomeVariable = false): Color {
  const [amarillo, rojo] = incomeVariable ? [60, 80] : [70, 90];
  if (pct >= rojo) return 'rojo';
  if (pct >= amarillo) return 'amarillo';
  return 'verde';
}

export function colorEmoji(c: Color): string {
  return c === 'verde' ? '🟢' : c === 'amarillo' ? '🟡' : '🔴';
}

/** Al céntimo y siempre hacia abajo: 2,380.50 ÷ 7 = 340.07. Si se gasta eso cada día, sobra algún céntimo y nunca falta. */
export function floorCents(cents: number): number {
  return Math.floor(cents + 1e-6);
}

// ---------- Libre para gastar ----------

export interface LibreResult {
  libre_cents: number;
  per_day_cents: number;
}

/** Libre = Disponible − compromisos pendientes del mes − aportes a metas pendientes. Por día = Libre ÷ días que faltan (incluye hoy). */
export function libreParaGastar(disponibleCents: number, compromisosPendientesCents: number, aportesMetasPendientesCents: number, daysLeft: number): LibreResult {
  const libre_cents = disponibleCents - compromisosPendientesCents - aportesMetasPendientesCents;
  const per_day_cents = daysLeft > 0 ? floorCents(libre_cents / daysLeft) : libre_cents;
  return { libre_cents, per_day_cents };
}

// ---------- Hoy / meta diaria ----------

export interface HoyResult {
  goal_cents: number;
  spent_cents: number;
  left_cents: number;
  pct: number;
  color: Color;
  /** false = no hay presupuesto variable: no hay meta que cumplir (distinto de meta 0 por haberlo gastado todo) */
  has_goal: boolean;
}

/** meta diaria = (presupuesto variable del mes − gastado variable hasta ayer) ÷ días que faltan (incluye hoy). Nunca negativa. */
export function metaDiaria(presupuestoVariableCents: number, gastadoVariableHastaAyerCents: number, daysLeft: number): number {
  if (daysLeft <= 0) return 0;
  const resto = presupuestoVariableCents - gastadoVariableHastaAyerCents;
  return Math.max(0, floorCents(resto / daysLeft));
}

export function hoy(presupuestoVariableCents: number, gastadoVariableHastaAyerCents: number, gastadoVariableHoyCents: number, daysLeft: number, incomeVariable = false): HoyResult {
  const goal_cents = metaDiaria(presupuestoVariableCents, gastadoVariableHastaAyerCents, daysLeft);
  const spent_cents = gastadoVariableHoyCents;
  const exact = goal_cents > 0 ? (spent_cents / goal_cents) * 100 : spent_cents > 0 ? 100 : 0;
  // el color sale del porcentaje exacto (69.6 % sigue verde); lo que se muestra va redondeado y en soles enteros
  return { goal_cents, spent_cents, left_cents: floorCents(goal_cents - spent_cents), pct: Math.round(exact), color: color(exact, incomeVariable), has_goal: presupuestoVariableCents > 0 };
}

// ---------- curva del Libre ----------

export interface CurvePoint { day: number; libre_cents: number }

/**
 * Curva del Libre que te queda, día 1..hoy: parte del Libre al inicio del mes y baja con el gasto variable de cada día.
 * `variableByDay[d-1]` = gasto variable del día d (centavos). Devuelve un punto por día hasta `today`.
 */
export function libreCurve(libreMonthStartCents: number, variableByDay: number[], today: number): CurvePoint[] {
  const out: CurvePoint[] = [];
  let acc = libreMonthStartCents;
  for (let d = 1; d <= today; d++) {
    acc -= variableByDay[d - 1] ?? 0;
    out.push({ day: d, libre_cents: acc });
  }
  return out;
}

/**
 * Forecast punteado desde hoy hasta fin de mes al ritmo `ratePerDayCents` (gasto por día).
 * El primer punto es hoy (igual al último real) para que la línea empalme.
 */
export function libreForecast(libreTodayCents: number, ratePerDayCents: number, today: number, daysInMonth: number): CurvePoint[] {
  const out: CurvePoint[] = [{ day: today, libre_cents: libreTodayCents }];
  let acc = libreTodayCents;
  for (let d = today + 1; d <= daysInMonth; d++) {
    acc -= ratePerDayCents;
    out.push({ day: d, libre_cents: Math.round(acc) });
  }
  return out;
}

/** Ritmo de gasto variable: promedio por día de lo gastado en los días transcurridos (incluye hoy). */
export function ritmoPorDia(gastadoVariableMesCents: number, dayOfMonth: number): number {
  if (dayOfMonth <= 0) return 0;
  return Math.round(gastadoVariableMesCents / dayOfMonth);
}

/**
 * Días en rojo: días (1..hoy) cuyo gasto variable superó la meta diaria de ese día, recalculada como la vería el usuario esa mañana:
 * (presupuesto variable − gastado hasta el día anterior) ÷ días que faltaban (incluye ese día).
 */
export function redDays(presupuestoVariableCents: number, variableByDay: number[], today: number, daysInMonth: number, incomeVariable = false): number[] {
  const out: number[] = [];
  let acc = 0;
  for (let d = 1; d <= today; d++) {
    const goal = metaDiaria(presupuestoVariableCents, acc, daysInMonth - d + 1);
    const spent = variableByDay[d - 1] ?? 0;
    const p = goal > 0 ? (spent / goal) * 100 : spent > 0 ? 100 : 0;
    if (color(p, incomeVariable) === 'rojo') out.push(d);
    acc += spent;
  }
  return out;
}

/** Color de cada día 1..hoy con el mismo criterio de `redDays` (para la semana y la racha) */
export function dayColors(presupuestoVariableCents: number, variableByDay: number[], today: number, daysInMonth: number, incomeVariable = false): Color[] {
  const out: Color[] = [];
  let acc = 0;
  for (let d = 1; d <= today; d++) {
    const goal = metaDiaria(presupuestoVariableCents, acc, daysInMonth - d + 1);
    const spent = variableByDay[d - 1] ?? 0;
    const p = goal > 0 ? (spent / goal) * 100 : spent > 0 ? 100 : 0;
    out.push(color(p, incomeVariable));
    acc += spent;
  }
  return out;
}

/** Días seguidos en verde contando hacia atrás desde el último día de la lista (hoy incluido) */
export function streak(colors: Color[]): number {
  let n = 0;
  for (let i = colors.length - 1; i >= 0; i--) {
    if (colors[i] === 'verde') n++;
    else break;
  }
  return n;
}

// ---------- estado del mes ----------

export interface MonthStatusInput {
  budgetTotalCents: number;   // tope total del mes
  spentCents: number;         // gastos del mes hasta hoy
  incomeCents: number;        // ingresos registrados en el periodo (0 = todavía ninguno: no se dice cuánto sobra)
  day: number;                // día de hoy
  daysInMonth: number;
}

/**
 * "🟢 Vas ganando el mes" / "🟡 Baja el ritmo" / "🔴 Frena" comparando el gasto real contra el tope prorrateado a hoy.
 * Detalle: "150 bajo presupuesto · a este ritmo te sobran 320" (forecast lineal al ritmo actual).
 * Sin ingresos registrados no se proyecta nada: solo "llevas 374.70 gastados".
 */
export function monthStatus(i: MonthStatusInput): MonthStatus & { forecast_spent_cents: number; expected_to_date_cents: number; diff_cents: number } {
  const day = Math.max(1, i.day);
  const expected = Math.round((i.budgetTotalCents * day) / i.daysInMonth);
  const diff = expected - i.spentCents; // positivo = bajo presupuesto
  const forecast = Math.round((i.spentCents / day) * i.daysInMonth);
  const saving = i.incomeCents - forecast; // lo que le sobraría de su ingreso (no es ahorro)
  const ratio = expected > 0 ? i.spentCents / expected : i.spentCents > 0 ? 2 : 0;
  let c: Color;
  let title: string;
  if (ratio <= 1.0) { c = 'verde'; title = 'Vas ganando el mes'; }
  else if (ratio <= 1.15) { c = 'amarillo'; title = 'Baja el ritmo'; }
  else { c = 'rojo'; title = 'Frena'; }
  const soles = (c: number) => formatNumber(Math.round(c));
  // sin presupuesto no hay "te pasaste": se compara contra lo que gana, y si tampoco lo dijo, no se juzga
  if (i.budgetTotalCents <= 0) {
    const con = i.incomeCents > 0;
    return { color: con && saving < 0 ? 'amarillo' : 'verde', title: !con ? 'Aún sin presupuesto' : saving < 0 ? 'Vas a gastar más de lo que ganas' : 'Gastas menos de lo que ganas',
      detail: con ? (saving >= 0 ? `a este ritmo te sobran ${soles(saving)}` : `a este ritmo te faltan ${soles(-saving)}`) : `llevas ${soles(i.spentCents)} gastados`, forecast_spent_cents: forecast, expected_to_date_cents: 0, diff_cents: 0 };
  }
  const part1 = diff >= 0 ? `${soles(diff)} bajo presupuesto` : `${soles(-diff)} sobre presupuesto`;
  const part2 = i.incomeCents <= 0 ? `llevas ${soles(i.spentCents)} gastados` : saving >= 0 ? `a este ritmo te sobran ${soles(saving)}` : `a este ritmo te faltan ${soles(-saving)}`;
  return { color: c, title, detail: `${part1} · ${part2}`, forecast_spent_cents: forecast, expected_to_date_cents: expected, diff_cents: diff };
}

// ---------- 50/30/20 ----------

export interface Rule503020 { necesidad_pct: number; gusto_pct: number; ahorro_pct: number }

/**
 * Reparte el ingreso del mes por naturaleza de categoría. `ahorroCents` = transferencias a cuentas para guardar + categorías de naturaleza ahorro.
 * Si no hay ingreso, se usa la suma de las tres partes como base.
 */
export function rule503020(byNature: Record<Nature, number>, incomeCents: number): Rule503020 {
  const base = incomeCents > 0 ? incomeCents : byNature.necesidad + byNature.gusto + Math.max(0, byNature.ahorro);
  const p = (v: number) => (base > 0 ? Math.round((v / base) * 100) : 0);
  return { necesidad_pct: p(byNature.necesidad), gusto_pct: p(byNature.gusto), ahorro_pct: p(byNature.ahorro) };
}

// ---------- hormiga ----------

/** Tope de un gasto hormiga en la moneda de la persona (S/. 15 en soles) */
export const hormigaMax = () => home().hormiga_cents;

export function isHormiga(amountCents: number, isFixed: boolean): boolean {
  return !isFixed && amountCents < hormigaMax();
}

// ---------- dedupe ----------

export const DEDUPE_WINDOW_MS = 10 * 60 * 1000;

export function normalizeMerchant(m: string | null | undefined): string {
  return (m ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9ñ ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Hash de duplicado: monto + cuenta + comercio normalizado. La ventana de 10 minutos se evalúa aparte con `withinDedupeWindow`. */
export function dedupeHash(amountCents: number, accountId: string | null | undefined, merchant: string | null | undefined): string {
  return createHash('sha1').update(`${amountCents}|${accountId ?? ''}|${normalizeMerchant(merchant)}`).digest('hex');
}

export function withinDedupeWindow(a: Date | string, b: Date | string): boolean {
  const ta = new Date(a).getTime();
  const tb = new Date(b).getTime();
  return Math.abs(ta - tb) <= DEDUPE_WINDOW_MS;
}

export interface DedupeCandidate { amount_cents: number; account_id: string | null; merchant: string | null; occurred_at: Date | string }

/** Devuelve el primer movimiento existente que sea duplicado del candidato (mismo hash y dentro de la ventana) */
export function findDuplicate<T extends DedupeCandidate>(candidate: DedupeCandidate, existing: T[]): T | null {
  const h = dedupeHash(candidate.amount_cents, candidate.account_id, candidate.merchant);
  for (const e of existing) {
    if (dedupeHash(e.amount_cents, e.account_id, e.merchant) === h && withinDedupeWindow(e.occurred_at, candidate.occurred_at)) return e;
  }
  return null;
}
