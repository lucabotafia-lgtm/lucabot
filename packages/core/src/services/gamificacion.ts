// Gamificación (F7): puntos LUCA (PL), ligas, medallas mensuales y retos. Cálculos puros; los datos viven en db/notificaciones.ts.
import type { Color } from '../types.js';

/** Cómo se ganan los PL */
export const PL_ACTIONS: { kind: string; label: string; points: number }[] = [
  { kind: 'registro', label: 'Registrar un gasto', points: 2 },
  { kind: 'dia_verde', label: 'Día en verde', points: 10 },
  { kind: 'semana_verde', label: 'Semana en verde (7 días seguidos)', points: 50 },
  { kind: 'presupuesto_armado', label: 'Armar tu presupuesto del mes', points: 80 },
  { kind: 'presupuesto_cumplido', label: 'Cumplir el presupuesto del mes', points: 80 },
  { kind: 'pago_a_tiempo', label: 'Pagar un compromiso a tiempo', points: 20 },
  { kind: 'reto_cumplido', label: 'Cumplir un reto', points: 20 },
  { kind: 'racha_record', label: 'Nuevo récord de racha', points: 30 },
  { kind: 'meta_cumplida', label: 'Completar una meta', points: 200 }
];

export const PL_BY_KIND: Record<string, number> = Object.fromEntries(PL_ACTIONS.map((a) => [a.kind, a.points]));

export interface League { key: string; name: string; emoji: string; min: number; max: number | null }

/** Ligas por rango de puntos acumulados */
export const LEAGUES: League[] = [
  { key: 'aprendiz', name: 'Aprendiz', emoji: '🌱', min: 0, max: 500 },
  { key: 'ahorrador', name: 'Ahorrador', emoji: '🥉', min: 500, max: 1500 },
  { key: 'inversor1', name: 'Inversor I', emoji: '🥈', min: 1500, max: 3500 },
  { key: 'inversor2', name: 'Inversor II', emoji: '🥇', min: 3500, max: 7000 },
  { key: 'inversor3', name: 'Inversor III', emoji: '💎', min: 7000, max: 12500 },
  { key: 'elite', name: 'Élite', emoji: '⭐', min: 12500, max: 25000 },
  { key: 'magnate', name: 'Magnate', emoji: '👑', min: 25000, max: null }
];

export interface LeagueStatus { league: League; next: League | null; points: number; to_next: number; pct: number }

export function leagueFor(points: number): LeagueStatus {
  const p = Math.max(0, points);
  let i = LEAGUES.findIndex((l) => p >= l.min && (l.max === null || p < l.max));
  if (i < 0) i = LEAGUES.length - 1;
  const league = LEAGUES[i];
  const next = LEAGUES[i + 1] ?? null;
  const span = league.max === null ? 1 : league.max - league.min;
  const pct = league.max === null ? 100 : Math.min(100, Math.round(((p - league.min) / span) * 100));
  return { league, next, points: p, to_next: next ? next.min - p : 0, pct };
}

export type MedalKey = 'campeon' | 'destacado' | 'logrado' | 'resiliente' | 'evolucionando';

export const MEDALS: Record<MedalKey, { name: string; emoji: string; rule: string }> = {
  campeon: { name: 'Campeón', emoji: '🥇', rule: '80 % o más de días en verde y presupuesto cumplido' },
  destacado: { name: 'Destacado', emoji: '🥈', rule: '60 % o más de días en verde' },
  logrado: { name: 'Logrado', emoji: '🥉', rule: '40 % o más de días en verde' },
  resiliente: { name: 'Resiliente', emoji: '🎯', rule: 'Mes difícil, pero terminaste mejor de lo que empezaste' },
  evolucionando: { name: 'Evolucionando', emoji: '💪', rule: 'Registraste todo el mes: el hábito ya está' }
};

export interface MonthStats {
  day_colors: Color[];        // color de cada día del mes
  budget_ok: boolean;         // gasto total ≤ tope total (o sin tope)
  registered_days: number;    // días con al menos un registro
}

/** Medalla del mes: una sola por mes, siempre hay una (la gamificación premia el hábito, no castiga) */
export function medalFor(s: MonthStats): { medal: MedalKey; green_days: number; days: number; green_pct: number } {
  const days = s.day_colors.length || 1;
  const green = s.day_colors.filter((c) => c === 'verde').length;
  const pct = Math.round((green / days) * 100);
  let medal: MedalKey;
  if (pct >= 80 && s.budget_ok) medal = 'campeon';
  else if (pct >= 60) medal = 'destacado';
  else if (pct >= 40) medal = 'logrado';
  else {
    // resiliente: la segunda mitad del mes fue mejor que la primera
    const half = Math.floor(days / 2);
    const g1 = s.day_colors.slice(0, half).filter((c) => c === 'verde').length / Math.max(1, half);
    const g2 = s.day_colors.slice(half).filter((c) => c === 'verde').length / Math.max(1, days - half);
    medal = g2 > g1 ? 'resiliente' : 'evolucionando';
  }
  return { medal, green_days: green, days, green_pct: pct };
}

/** Racha de días en verde contando hacia atrás desde el último color (ya existe `streak` en calc.ts; aquí se reexporta el criterio para el récord) */
export function streakRecordUpdate(current: number, record: number): { record: number; is_new: boolean } {
  if (current > record) return { record: current, is_new: true };
  return { record, is_new: false };
}
