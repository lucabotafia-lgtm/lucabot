// Módulo reportes · "¿Me alcanza?": simulación determinista de una compra con los números reales del usuario.
// Tres caminos con número (contado hoy · en cuotas · esperar) y su impacto en Libre (este mes y el siguiente),
// fondo de emergencia (ahorro / gasto mensual promedio), meta afectada y forecast de cierre del mes.
// Gemini solo redacta a partir de estos números; nunca los inventa.
import type { Db } from '../db/pool.js';
import { listCommitments } from '../db/commitments.js';
import { avgMonthlyExpense } from '../db/reportes.js';
import type { UserRow } from '../types.js';
import { addMonths, dayStart, monthInfo, monthLabel } from '../dates.js';
import { monthSummary } from './summary.js';

export const ENFRIAMIENTO_PCT = 30;      // compra > 30 % del ingreso mensual → ofrecer esperar 48 h
export const ENFRIAMIENTO_HORAS = 48;
export const TEA_DEFECTO_PCT = 45;       // tarjeta de crédito típica en Perú si el usuario no indica otra

export interface SimGoal { id: string; name: string; emoji: string; target_cents: number; saved_cents: number; monthly_cents: number; deadline: string | null }

/** Números del usuario que entran a la simulación (se arman con contextoSimulacion o se inyectan en pruebas) */
export interface SimContext {
  month: string;                   // YYYY-MM
  month_label: string;
  next_month_label: string;
  days_left: number;
  income_monthly_cents: number;    // ingreso real del mes, o el declarado
  libre_cents: number;             // Libre para gastar hoy
  libre_next_cents: number;        // Libre estimado del mes siguiente (ingreso − compromisos mensuales − aportes a metas)
  forecast_close_cents: number;    // cómo cierras el mes a tu ritmo
  ahorrado_cents: number;          // saldo en cuentas "para guardar"
  avg_monthly_expense_cents: number;
  goals: SimGoal[];
}

export interface SimInput { what: string; amount_cents: number; mode: 'contado' | 'cuotas'; installments?: number | null; tea_pct?: number | null }

export interface SimPath {
  key: 'contado' | 'cuotas' | 'esperar';
  title: string;
  label: 'rojo' | 'ajustado' | 'ok' | '0 impacto';
  recommended: boolean;
  libre_this_cents: number;
  libre_next_cents: number;
  fondo_meses_despues: number;
  forecast_close_cents: number;
  // cuotas
  installment_cents?: number; installments?: number; interest_total_cents?: number; tea_pct?: number;
  // esperar
  wait_months?: number; ready_month?: string; ready_label?: string;
  // fondo que se usa / ahorro que se toca
  savings_used_cents?: number;
  summary: string;                 // una línea con números, sin opinión
}

export interface Simulation {
  what: string; amount_cents: number; mode: 'contado' | 'cuotas'; installments: number | null;
  pct_of_income: number;
  cooling: boolean;                // pasa el 30 % del ingreso
  cooling_hours: number;
  fondo_meses_antes: number;
  goal: { id: string; name: string; emoji: string; delay_months: number; monthly_cents: number; missing_cents: number } | null;
  paths: SimPath[];
  recommended: SimPath['key'];
  context: Pick<SimContext, 'month_label' | 'next_month_label' | 'libre_cents' | 'libre_next_cents' | 'forecast_close_cents' | 'ahorrado_cents' | 'avg_monthly_expense_cents' | 'income_monthly_cents'>;
}

const r1 = (n: number) => Math.round(n * 10) / 10;
const soles = (c: number) => `S/. ${Math.round(c / 100).toLocaleString('en-US')}`;

/** Cuota fija con interés compuesto mensual (sistema francés). Con tasa 0 es monto / n. */
export function cuotaMensual(amountCents: number, n: number, teaPct: number): number {
  if (n <= 0) return amountCents;
  if (teaPct <= 0) return Math.ceil(amountCents / n);
  const i = Math.pow(1 + teaPct / 100, 1 / 12) - 1;
  return Math.ceil((amountCents * i) / (1 - Math.pow(1 + i, -n)));
}

export function simularCompra(input: SimInput, ctx: SimContext): Simulation {
  const A = input.amount_cents;
  const income = Math.max(0, ctx.income_monthly_cents);
  const pct_of_income = income > 0 ? Math.round((A / income) * 100) : 100;
  const avgExp = Math.max(1, ctx.avg_monthly_expense_cents);
  const fondoAntes = r1(ctx.ahorrado_cents / avgExp);
  const fondoCon = (ahorro: number) => r1(Math.max(0, ahorro) / avgExp);

  // meta afectada: la que más se parece a lo que quiere comprar; si no, la de mayor prioridad con aporte mensual
  const w = input.what.toLowerCase();
  const goal = ctx.goals.find((g) => g.name.toLowerCase().includes(w) || w.includes(g.name.toLowerCase())) ?? ctx.goals.find((g) => g.monthly_cents > 0) ?? ctx.goals[0] ?? null;

  // 1) al contado hoy: sale del Libre; lo que falta sale del ahorro; si tampoco alcanza, se arrastra al mes siguiente
  const libreThis = ctx.libre_cents - A;
  const deficit = Math.max(0, -libreThis);
  const savingsUsed = Math.min(deficit, Math.max(0, ctx.ahorrado_cents));
  const carry = deficit - savingsUsed;
  const contadoNext = ctx.libre_next_cents - carry;
  const contadoFondo = fondoCon(ctx.ahorrado_cents - savingsUsed);
  const contado: SimPath = {
    key: 'contado', title: 'Al contado hoy', recommended: false,
    label: libreThis < 0 && contadoNext < 0 ? 'rojo' : libreThis < 0 || contadoFondo < 3 ? 'ajustado' : 'ok',
    libre_this_cents: libreThis, libre_next_cents: contadoNext, fondo_meses_despues: contadoFondo, forecast_close_cents: ctx.forecast_close_cents - A, savings_used_cents: savingsUsed,
    summary: libreThis >= 0
      ? `Tu Libre de ${ctx.month_label} baja de ${soles(ctx.libre_cents)} a ${soles(libreThis)}. Fondo: ${fondoAntes} → ${contadoFondo} meses.`
      : `Tu Libre de ${ctx.month_label} queda en ${soles(libreThis)}; usarías ${soles(savingsUsed)} del ahorro${carry > 0 ? ` y ${ctx.next_month_label} arranca con ${soles(contadoNext)}` : ''}. Fondo: ${fondoAntes} → ${contadoFondo} meses.`
  };

  // 2) en cuotas
  const n = Math.max(2, Math.min(60, input.installments ?? 12));
  const tea = input.tea_pct ?? TEA_DEFECTO_PCT;
  const cuota = cuotaMensual(A, n, tea);
  const interest = cuota * n - A;
  const cuotasThis = ctx.libre_cents - cuota;
  const cuotasNext = ctx.libre_next_cents - cuota;
  const cuotas: SimPath = {
    key: 'cuotas', title: `En ${n} cuotas`, recommended: false,
    label: cuotasNext < 0 ? 'rojo' : cuotasNext < cuota ? 'ajustado' : 'ok',
    libre_this_cents: cuotasThis, libre_next_cents: cuotasNext, fondo_meses_despues: fondoAntes, forecast_close_cents: ctx.forecast_close_cents - cuota,
    installment_cents: cuota, installments: n, interest_total_cents: interest, tea_pct: tea,
    summary: `${soles(cuota)} al mes por ${n} meses · tu Libre mensual baja de ${soles(ctx.libre_next_cents)} a ${soles(cuotasNext)} · interés total ≈ ${soles(interest)} (TEA ${tea} %).`
  };

  // 3) esperar: con la meta si la hay; si no, juntándolo del Libre del mes siguiente
  let waitMonths: number; let waitHow: string;
  const missing = goal ? Math.max(0, goal.target_cents - goal.saved_cents) : A;
  if (goal && goal.monthly_cents > 0 && missing > 0) { waitMonths = Math.ceil(missing / goal.monthly_cents); waitHow = `la meta ${goal.emoji} ${goal.name} se cumple sola con ${soles(goal.monthly_cents)} al mes`; }
  else if (goal && missing === 0) { waitMonths = 0; waitHow = `la meta ${goal.emoji} ${goal.name} ya está completa`; }
  else if (ctx.libre_next_cents > 0) { waitMonths = Math.ceil(A / ctx.libre_next_cents); waitHow = `apartando ${soles(Math.ceil(A / Math.max(1, Math.ceil(A / ctx.libre_next_cents))))} al mes de tu Libre`; }
  else { waitMonths = 0; waitHow = 'hoy tu Libre mensual no deja margen: primero hay que liberar algo'; }
  const readyMonth = addMonths(ctx.month, waitMonths);
  const esperar: SimPath = {
    key: 'esperar', title: waitMonths > 0 ? `Esperar a ${monthLabel(readyMonth)}` : 'Esperar', recommended: false, label: '0 impacto',
    libre_this_cents: ctx.libre_cents, libre_next_cents: ctx.libre_next_cents, fondo_meses_despues: fondoAntes, forecast_close_cents: ctx.forecast_close_cents,
    wait_months: waitMonths, ready_month: readyMonth, ready_label: monthLabel(readyMonth),
    summary: `0 impacto hoy: ${waitHow}${waitMonths > 0 ? ` y llegas en ${monthLabel(readyMonth)}` : ''}.`
  };

  // recomendación por regla fija: contado si no toca el fondo bajo 3 meses y no deja el Libre en rojo; si no, cuotas si caben holgadas; si no, esperar
  let recommended: SimPath['key'] = 'esperar';
  if (contado.label === 'ok') recommended = 'contado';
  else if (cuotas.label === 'ok' && interest <= A * 0.1) recommended = 'cuotas';
  for (const p of [contado, cuotas, esperar]) p.recommended = p.key === recommended;

  const goalOut = goal ? { id: goal.id, name: goal.name, emoji: goal.emoji, monthly_cents: goal.monthly_cents, missing_cents: missing, delay_months: goal.monthly_cents > 0 ? Math.ceil(savingsUsed / goal.monthly_cents) : 0 } : null;
  return {
    what: input.what, amount_cents: A, mode: input.mode, installments: input.mode === 'cuotas' ? n : null,
    pct_of_income, cooling: pct_of_income > ENFRIAMIENTO_PCT, cooling_hours: ENFRIAMIENTO_HORAS, fondo_meses_antes: fondoAntes, goal: goalOut,
    paths: [contado, cuotas, esperar], recommended,
    context: { month_label: ctx.month_label, next_month_label: ctx.next_month_label, libre_cents: ctx.libre_cents, libre_next_cents: ctx.libre_next_cents, forecast_close_cents: ctx.forecast_close_cents, ahorrado_cents: ctx.ahorrado_cents, avg_monthly_expense_cents: ctx.avg_monthly_expense_cents, income_monthly_cents: ctx.income_monthly_cents }
  };
}

/** Arma el contexto con los números reales del usuario */
export async function contextoSimulacion(db: Db, user: UserRow, now = new Date()): Promise<SimContext> {
  const tz = user.timezone;
  const s = await monthSummary(db, user, now);
  const info = monthInfo(now, tz);
  const threeAgo = addMonths(info.month, -3);
  const [avg, commitments] = await Promise.all([avgMonthlyExpense(db, user.id, tz, dayStart(`${threeAgo}-01`, tz), info.start), listCommitments(db, user.id)]);
  const income = s.income_cents > 0 ? s.income_cents : (user.monthly_income_cents ?? 0);
  const monthlyCommitments = commitments.filter((c) => c.is_active && c.frequency === 'mensual').reduce((sum, c) => sum + c.amount_cents, 0)
    + commitments.filter((c) => c.is_active && c.frequency === 'semanal').reduce((sum, c) => sum + c.amount_cents * 4, 0);
  const goalsMonthly = s.goals.filter((g) => g.is_active && g.saved_cents < g.target_cents).reduce((sum, g) => sum + g.monthly_cents, 0);
  // gasto mensual promedio: meses completos anteriores; si no hay historia, el gasto del mes proyectado a 30 días o los compromisos
  const avgExpense = avg.months > 0 ? Math.round(avg.total_cents / avg.months) : s.expense_cents > 0 ? Math.round((s.expense_cents / Math.max(1, info.day)) * 30) : monthlyCommitments;
  const forecastClose = s.curve_forecast.length ? s.curve_forecast[s.curve_forecast.length - 1].libre_cents : s.libre_cents;
  return {
    month: info.month, month_label: monthLabel(info.month), next_month_label: monthLabel(addMonths(info.month, 1)), days_left: info.days_left,
    income_monthly_cents: income, libre_cents: s.libre_cents, libre_next_cents: income - monthlyCommitments - goalsMonthly, forecast_close_cents: forecastClose,
    ahorrado_cents: s.money.ahorrado_cents, avg_monthly_expense_cents: avgExpense,
    goals: s.goals.filter((g) => g.is_active).map((g) => ({ id: g.id, name: g.name, emoji: g.emoji, target_cents: g.target_cents, saved_cents: g.saved_cents, monthly_cents: g.monthly_cents, deadline: g.deadline }))
  };
}

/** Texto corto y determinista de la simulación (para el bot y como respaldo si Gemini no está) */
export function simulacionTexto(sim: Simulation): string {
  const L = (c: number) => `S/. ${Math.round(c / 100).toLocaleString('en-US')}`;
  const [c, q, e] = sim.paths;
  const lines = [
    `🧮 *¿Me alcanza? · ${sim.what} · ${L(sim.amount_cents)}*`,
    'No te digo sí o no; te muestro qué pasa con tus números:',
    `💵 Libre de ${sim.context.month_label}: ${L(sim.context.libre_cents)} → *${L(c.libre_this_cents)}* al contado`,
    `🛟 Fondo de emergencia: ${sim.fondo_meses_antes} → *${c.fondo_meses_despues} meses*`,
    sim.goal ? `🏁 Meta ${sim.goal.emoji} ${sim.goal.name}: ${sim.goal.delay_months > 0 ? `se atrasa ${sim.goal.delay_months} mes(es)` : 'no se toca'}` : null,
    '',
    '*Tres caminos*',
    `1. ${c.title}: ${c.summary}${c.recommended ? ' ✅' : ''}`,
    `2. ${q.title}: ${q.summary}${q.recommended ? ' ✅' : ''}`,
    `3. ${e.title}: ${e.summary}${e.recommended ? ' ✅ recomendado' : ''}`,
    sim.cooling ? `\n⏳ Esta compra pasa el ${ENFRIAMIENTO_PCT} % de tu ingreso. ¿Esperamos ${ENFRIAMIENTO_HORAS} horas? Te escribo con esto actualizado.` : null
  ].filter((l): l is string => l !== null);
  return lines.join('\n');
}
