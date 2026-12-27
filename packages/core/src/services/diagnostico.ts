// Módulo reportes · Diagnóstico "Tu salud financiera": 8 preguntas de opción, una por área de la rueda
// (ingresos, gastos, ahorro, deudas, fondo de emergencia, metas, seguros, hábitos), puntaje 0-100 por área y total, 3 acciones.
import type { Db } from '../db/pool.js';
import { saveDiagnostic, listDiagnostics, type DiagnosticRow } from '../db/reportes.js';
import type { UserRow } from '../types.js';
import { monthInfo } from '../dates.js';

export type DiagArea = 'ingresos' | 'gastos' | 'ahorro' | 'deudas' | 'emergencia' | 'metas' | 'seguros' | 'habitos';
export const DIAG_AREAS: { key: DiagArea; name: string; emoji: string }[] = [
  { key: 'ingresos', name: 'Ingresos', emoji: '💼' }, { key: 'gastos', name: 'Gastos', emoji: '🧾' }, { key: 'ahorro', name: 'Ahorro', emoji: '💜' }, { key: 'deudas', name: 'Deudas', emoji: '💳' },
  { key: 'emergencia', name: 'Fondo de emergencia', emoji: '🛟' }, { key: 'metas', name: 'Metas', emoji: '🏁' }, { key: 'seguros', name: 'Seguros', emoji: '🛡️' }, { key: 'habitos', name: 'Hábitos', emoji: '📱' }
];

export interface DiagQuestion { area: DiagArea; text: string; options: { text: string; score: number }[] }

/** Opciones de peor a mejor; el puntaje es 0-100 */
export const DIAG_QUESTIONS: DiagQuestion[] = [
  { area: 'ingresos', text: '¿Cómo es tu ingreso mes a mes?', options: [
    { text: 'No sé cuánto entra; varía mucho', score: 10 }, { text: 'Variable, pero sé el mínimo que cae', score: 45 }, { text: 'Fijo, de una sola fuente', score: 75 }, { text: 'Fijo y además tengo otra entrada', score: 100 }] },
  { area: 'gastos', text: '¿Sabes en qué se te va la plata?', options: [
    { text: 'No, a fin de mes no sé qué pasó', score: 10 }, { text: 'Más o menos, los gastos grandes', score: 40 }, { text: 'Sí, anoto casi todo', score: 75 }, { text: 'Sí, y tengo topes por categoría', score: 100 }] },
  { area: 'ahorro', text: '¿Cuánto de tu ingreso apartas al mes?', options: [
    { text: 'Nada, no me sobra', score: 5 }, { text: 'Lo que queda a fin de mes, si queda', score: 35 }, { text: 'Entre 5 % y 15 %, apenas cae el sueldo', score: 70 }, { text: '20 % o más, automático', score: 100 }] },
  { area: 'deudas', text: '¿Cómo están tus deudas (tarjetas, préstamos)?', options: [
    { text: 'Pago el mínimo o me atraso', score: 5 }, { text: 'Pago, pero las cuotas pasan del 30 % de mi ingreso', score: 35 }, { text: 'Cuotas bajo el 30 % y al día', score: 70 }, { text: 'No tengo deudas o pago el total cada mes', score: 100 }] },
  { area: 'emergencia', text: 'Si hoy te quedas sin ingreso, ¿cuántos meses aguantas con lo ahorrado?', options: [
    { text: 'Menos de 1 mes', score: 5 }, { text: '1 a 2 meses', score: 40 }, { text: '3 a 5 meses', score: 75 }, { text: '6 meses o más', score: 100 }] },
  { area: 'metas', text: '¿Tienes metas de plata con monto y fecha?', options: [
    { text: 'No tengo metas definidas', score: 10 }, { text: 'Tengo ideas, sin monto ni fecha', score: 40 }, { text: 'Una meta clara y voy aportando', score: 75 }, { text: 'Varias metas con aporte mensual y fecha', score: 100 }] },
  { area: 'seguros', text: '¿Qué cobertura tienes si algo sale mal (salud, vida, SOAT, hogar)?', options: [
    { text: 'Ninguna', score: 5 }, { text: 'Solo lo obligatorio (EsSalud o SIS)', score: 40 }, { text: 'Salud privada o EPS', score: 70 }, { text: 'Salud y además vida o patrimonio', score: 100 }] },
  { area: 'habitos', text: '¿Con qué frecuencia revisas tus números?', options: [
    { text: 'Casi nunca', score: 10 }, { text: 'Cuando algo me preocupa', score: 40 }, { text: 'Una vez por semana', score: 75 }, { text: 'Registro a diario y reviso cada semana', score: 100 }] }
];

const ACTIONS: Record<DiagArea, string[]> = {
  ingresos: ['Registra cada ingreso en LucaBot cuando caiga, con su tipo, para saber tu piso real.', 'Define tu ingreso mensual en Configuración: el Libre y las alertas salen de ahí.'],
  gastos: ['Registra todos tus gastos 7 días seguidos: escríbele a LucaBot “café 12” apenas pagues.', 'Pon un tope a tus 3 categorías más grandes en Presupuestos.'],
  ahorro: ['Abre una cuenta “para guardar” y pásale 5 % de tu ingreso el mismo día que cobras.', 'Sube el aporte automático a tu cuenta de ahorro hasta llegar al 20 %.'],
  deudas: ['Lista tus deudas en Patrimonio con su monto y paga primero la de mayor interés.', 'Paga el total de la tarjeta cada mes; si no alcanza, deja de usarla hasta bajarla.'],
  emergencia: ['Crea la meta “Fondo de emergencia” con 1 mes de gastos como primer tramo.', 'Lleva tu fondo a 3 meses de gastos antes de cualquier compra grande.'],
  metas: ['Crea tu meta principal con monto, fecha y aporte mensual en Metas.', 'Revisa en Metas si el aporte mensual alcanza para la fecha; si no, muévela.'],
  seguros: ['Revisa si tu trabajo te da EPS; si no, cotiza un seguro de salud básico.', 'Si alguien depende de ti, cotiza un seguro de vida simple.'],
  habitos: ['Activa el cierre del día de LucaBot y míralo 2 minutos cada noche.', 'Haz una revisión semanal de 10 minutos en Flujo de caja cada domingo.']
};

export interface DiagResult { month: string; answers: Record<string, number>; scores: Record<DiagArea, number>; total: number; actions: { area: DiagArea; text: string }[]; strongest: DiagArea; weakest: DiagArea }

/** Puntúa las respuestas (índice de la opción por área). Total = promedio simple. 3 acciones: las 3 áreas más bajas, acción simple si el área está bajo 50. */
export function puntuarDiagnostico(answers: Record<string, number>, month: string): DiagResult {
  const scores = {} as Record<DiagArea, number>;
  for (const q of DIAG_QUESTIONS) {
    const i = answers[q.area];
    const opt = q.options[Math.max(0, Math.min(q.options.length - 1, Number.isInteger(i) ? i : 0))];
    scores[q.area] = opt.score;
  }
  const areas = DIAG_AREAS.map((a) => a.key);
  const total = Math.round(areas.reduce((s, a) => s + scores[a], 0) / areas.length);
  const sorted = [...areas].sort((a, b) => scores[a] - scores[b]);
  const actions = sorted.slice(0, 3).map((area) => ({ area, text: ACTIONS[area][scores[area] < 50 ? 0 : 1] }));
  const strongest = areas.reduce((best, a) => (scores[a] > scores[best] ? a : best), areas[0]);
  return { month, answers, scores, total, actions, strongest, weakest: sorted[0] };
}

export async function guardarDiagnostico(db: Db, user: UserRow, answers: Record<string, number>, now = new Date()): Promise<DiagnosticRow> {
  const month = monthInfo(now, user.timezone).month;
  const r = puntuarDiagnostico(answers, month);
  return saveDiagnostic(db, user.id, { month, answers: r.answers, scores: r.scores, total: r.total, actions: r.actions });
}

export interface DiagView { questions: DiagQuestion[]; areas: typeof DIAG_AREAS; current: DiagnosticRow | null; previous: DiagnosticRow | null; history: { month: string; total: number }[]; can_repeat: boolean }

/** Último diagnóstico, el anterior para comparar, e historial. Se puede repetir si el último no es de este mes. */
export async function vistaDiagnostico(db: Db, user: UserRow, now = new Date()): Promise<DiagView> {
  const rows = await listDiagnostics(db, user.id);
  const month = monthInfo(now, user.timezone).month;
  return { questions: DIAG_QUESTIONS, areas: DIAG_AREAS, current: rows[0] ?? null, previous: rows[1] ?? null, history: rows.map((r) => ({ month: r.month, total: r.total })).reverse(), can_repeat: !rows[0] || rows[0].month !== month };
}
