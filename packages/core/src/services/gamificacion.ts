// Gamificación (F7): puntos LUCA (PL), ligas, medallas mensuales y retos. Cálculos puros; los datos viven en db/notificaciones.ts.
import type { Color } from '../types.js';

/** Cómo se ganan los PL */
export const PL_ACTIONS: { kind: string; label: string; points: number }[] = [
  { kind: 'dia_verde', label: 'Día en verde', points: 10 },
  { kind: 'registro', label: 'Día con registro', points: 5 },
  { kind: 'cero_delivery', label: 'Cero delivery hoy', points: 15 },
  { kind: 'semana_verde', label: '7 días verdes seguidos', points: 30 },
  { kind: 'semana_sin_hormiga', label: 'Semana sin hormiga', points: 20 },
  { kind: 'presupuesto_armado', label: 'Armar tu presupuesto del mes', points: 80 },
  { kind: 'presupuesto_cumplido', label: 'Cumplir el presupuesto del mes', points: 80 },
  { kind: 'tasa_ahorro', label: 'Tasa de ahorro de 20 % o más en el mes', points: 80 },
  { kind: 'pago_a_tiempo', label: 'Pagar deudas a tiempo', points: 60 },
  { kind: 'reto_cumplido', label: 'Cumplir un reto', points: 20 },
  { kind: 'racha_record', label: 'Nuevo récord de racha', points: 30 },
  { kind: 'meta_cumplida', label: 'Completar una meta', points: 150 }
];

/** Sábado y domingo las acciones del día (registro, día en verde, cero delivery) valen ×1.5 */
export const WEEKEND_MULTIPLIER = 1.5;
export function pointsFor(kind: string, weekend: boolean): number {
  const base = PL_BY_KIND[kind] ?? 0;
  return weekend && ['registro', 'dia_verde', 'cero_delivery'].includes(kind) ? Math.round(base * WEEKEND_MULTIPLIER) : base;
}

export const PL_BY_KIND: Record<string, number> = Object.fromEntries(PL_ACTIONS.map((a) => [a.kind, a.points]));

export interface League { key: string; name: string; emoji: string; min: number; max: number | null }

/** Ligas por rango de puntos acumulados */
export const LEAGUES: League[] = [
  { key: 'aprendiz', name: 'Aprendiz', emoji: '🥉', min: 0, max: 500 },
  { key: 'ahorrador', name: 'Ahorrador', emoji: '🥈', min: 500, max: 1500 },
  { key: 'estratega', name: 'Estratega', emoji: '🏅', min: 1500, max: 3500 },
  { key: 'inversor1', name: 'Inversor I', emoji: '💎', min: 3500, max: 4700 },
  { key: 'inversor2', name: 'Inversor II', emoji: '💎', min: 4700, max: 5900 },
  { key: 'inversor3', name: 'Inversor III', emoji: '💎', min: 5900, max: 7000 },
  { key: 'elite', name: 'Élite', emoji: '⭐', min: 7000, max: 12500 },
  { key: 'magnate', name: 'Magnate', emoji: '👑', min: 12500, max: null }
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


// ---------- Medallas por logro (24 = 6 familias × 4 niveles), calculadas al vuelo con lo que ya se guarda ----------

export interface MedalFamilyDef { key: string; name: string; emoji: string; unit: string; levels: { name: string; emoji: string; min: number }[] }
export const MEDAL_FAMILIES: MedalFamilyDef[] = [
  { key: 'ahorro', name: 'Ahorro', emoji: '💰', unit: 'meses con 20 % o más de ahorro', levels: [{ name: 'Prudente', emoji: '🥉', min: 1 }, { name: 'Ahorrista', emoji: '🥈', min: 3 }, { name: 'Inversionista', emoji: '🥇', min: 6 }, { name: 'Millonario', emoji: '💎', min: 12 }] },
  { key: 'presupuesto', name: 'Presupuesto', emoji: '🎯', unit: 'meses con presupuesto cumplido', levels: [{ name: 'Organizado', emoji: '🥉', min: 1 }, { name: 'Metódico', emoji: '🥈', min: 3 }, { name: 'Disciplinado', emoji: '🥇', min: 6 }, { name: 'Implacable', emoji: '💎', min: 12 }] },
  { key: 'racha_presupuesto', name: 'Racha presupuestal', emoji: '🔥', unit: 'días seguidos en verde (récord)', levels: [{ name: 'Centinela', emoji: '🥉', min: 7 }, { name: 'Guardián', emoji: '🥈', min: 30 }, { name: 'Vigilante', emoji: '🥇', min: 60 }, { name: 'Imbatible', emoji: '💎', min: 100 }] },
  { key: 'racha_registro', name: 'Racha de registro', emoji: '📝', unit: 'días seguidos registrando (récord)', levels: [{ name: 'Anotador', emoji: '🥉', min: 7 }, { name: 'Diarista', emoji: '🥈', min: 30 }, { name: 'Cronista', emoji: '🥇', min: 60 }, { name: 'Imparable', emoji: '💎', min: 100 }] },
  { key: 'aprendizaje', name: 'Aprendizaje', emoji: '🎓', unit: 'retos cumplidos, sugerencias aplicadas y diagnósticos', levels: [{ name: 'Estudiante', emoji: '🥉', min: 1 }, { name: 'Planificador', emoji: '🥈', min: 5 }, { name: 'Estratega', emoji: '🥇', min: 15 }, { name: 'Maestro', emoji: '💎', min: 40 }] },
  { key: 'patrimonio', name: 'Patrimonio', emoji: '💎', unit: 'meses seguidos con el neto subiendo', levels: [{ name: 'Constructor', emoji: '🥉', min: 1 }, { name: 'Acumulador', emoji: '🥈', min: 3 }, { name: 'Capitalista', emoji: '🥇', min: 6 }, { name: 'Magnate', emoji: '💎', min: 12 }] }
];

export interface MedalFamilyStatus { key: string; name: string; emoji: string; unit: string; value: number; levels: { name: string; emoji: string; min: number; earned: boolean }[]; earned: number; next: { name: string; emoji: string; min: number } | null }

/** Estado de las 24 medallas a partir de los contadores por familia */
export function medalFamilies(values: Record<string, number>): { families: MedalFamilyStatus[]; earned: number; total: number; next: { family: string; name: string; emoji: string; missing: number; unit: string } | null } {
  const families = MEDAL_FAMILIES.map((f) => {
    const v = values[f.key] ?? 0;
    const levels = f.levels.map((l) => ({ ...l, earned: v >= l.min }));
    const next = levels.find((l) => !l.earned) ?? null;
    return { key: f.key, name: f.name, emoji: f.emoji, unit: f.unit, value: v, levels, earned: levels.filter((l) => l.earned).length, next: next ? { name: next.name, emoji: next.emoji, min: next.min } : null };
  });
  const earned = families.reduce((s, f) => s + f.earned, 0);
  const cand = families.filter((f) => f.next).map((f) => ({ family: f.name, name: f.next!.name, emoji: f.next!.emoji, missing: f.next!.min - f.value, unit: f.unit })).sort((a, b) => a.missing - b.missing)[0] ?? null;
  return { families, earned, total: MEDAL_FAMILIES.length * 4, next: cand };
}

/** Meses seguidos (desde el último) en que el neto subió respecto al anterior */
export function netWorthRisingStreak(snaps: { month: string; net_cents: number }[]): number {
  const s = [...snaps].sort((a, b) => (a.month < b.month ? -1 : 1));
  let n = 0;
  for (let i = s.length - 1; i > 0; i--) { if (s[i].net_cents > s[i - 1].net_cents) n++; else break; }
  return n;
}