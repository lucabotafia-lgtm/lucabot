// Fechas en la zona del usuario (por defecto America/Lima). Todo "hoy", "ayer", límites de día y mes salen de aquí.
import { formatInTimeZone, fromZonedTime } from 'date-fns-tz';

export const DEFAULT_TZ = 'America/Lima';

export type Ymd = string; // 'YYYY-MM-DD'

export function ymd(date: Date, tz = DEFAULT_TZ): Ymd {
  return formatInTimeZone(date, tz, 'yyyy-MM-dd');
}

export function todayYmd(now = new Date(), tz = DEFAULT_TZ): Ymd {
  return ymd(now, tz);
}

/** Instante UTC en que empieza el día local `d` */
export function dayStart(d: Ymd, tz = DEFAULT_TZ): Date {
  return fromZonedTime(`${d}T00:00:00`, tz);
}

/** Instante UTC en que empieza el día siguiente (límite exclusivo) */
export function dayEnd(d: Ymd, tz = DEFAULT_TZ): Date {
  return dayStart(addDays(d, 1), tz);
}

/** Instante local `d` a la hora `hh:mm` */
export function atTime(d: Ymd, hhmm: string, tz = DEFAULT_TZ): Date {
  return fromZonedTime(`${d}T${hhmm.length === 5 ? hhmm : hhmm.padStart(5, '0')}:00`, tz);
}

export function addDays(d: Ymd, n: number): Ymd {
  const [y, m, day] = d.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, day + n));
  return dt.toISOString().slice(0, 10);
}

export function addMonths(month: string, n: number): string {
  const [y, m] = month.slice(0, 7).split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + n, 1));
  return dt.toISOString().slice(0, 7);
}

export function daysInMonth(month: string): number {
  const [y, m] = month.slice(0, 7).split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export function monthOf(d: Ymd): string {
  return d.slice(0, 7);
}

export function monthFirstDay(month: string): Ymd {
  return `${month.slice(0, 7)}-01`;
}

export function monthLastDay(month: string): Ymd {
  return `${month.slice(0, 7)}-${String(daysInMonth(month)).padStart(2, '0')}`;
}

export function dayOfMonth(d: Ymd): number {
  return Number(d.slice(8, 10));
}

export interface MonthInfo {
  month: string;        // 'YYYY-MM'
  today: Ymd;
  day: number;
  days_in_month: number;
  days_left: number;    // incluye hoy
  start: Date;          // instante UTC inicio del mes
  end: Date;            // instante UTC inicio del mes siguiente (exclusivo)
  first: Ymd;
  last: Ymd;
}

/** Datos del mes que contiene `now` en la zona `tz`; o de un mes dado si se pasa `month` ('YYYY-MM'). */
export function monthInfo(now: Date, tz = DEFAULT_TZ, month?: string): MonthInfo {
  const today = ymd(now, tz);
  const m = month ? month.slice(0, 7) : monthOf(today);
  const dim = daysInMonth(m);
  const first = monthFirstDay(m);
  const last = monthLastDay(m);
  let day: number;
  if (monthOf(today) === m) day = dayOfMonth(today);
  else if (today < first) day = 0;
  else day = dim;
  const days_left = monthOf(today) === m ? dim - day + 1 : today < first ? dim : 0;
  return { month: m, today, day, days_in_month: dim, days_left, start: dayStart(first, tz), end: dayEnd(last, tz), first, last };
}

const WEEKDAY_LETTERS = ['D', 'L', 'M', 'X', 'J', 'V', 'S'] as const;
export type WeekdayLetter = (typeof WEEKDAY_LETTERS)[number];

export function weekdayOf(d: Ymd): number {
  const [y, m, day] = d.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, day)).getUTCDay();
}

export function weekdayLetter(d: Ymd): WeekdayLetter {
  return WEEKDAY_LETTERS[weekdayOf(d)];
}

/** Lunes de la semana que contiene `d` */
export function weekMonday(d: Ymd): Ymd {
  const wd = weekdayOf(d); // 0=domingo
  const back = wd === 0 ? 6 : wd - 1;
  return addDays(d, -back);
}

const MONTHS_ES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const MONTHS_SHORT_ES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const WEEKDAYS_ES = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];

export function monthLabel(month: string): string {
  return MONTHS_ES[Number(month.slice(5, 7)) - 1];
}

/** "26 dic" */
export function dayLabel(d: Ymd): string {
  return `${dayOfMonth(d)} ${MONTHS_SHORT_ES[Number(d.slice(5, 7)) - 1]}`;
}

/** "lunes 26 dic" */
export function dayLongLabel(d: Ymd): string {
  return `${WEEKDAYS_ES[weekdayOf(d)]} ${dayLabel(d)}`;
}

/** "8:12" en hora local */
export function timeLabel(date: Date, tz = DEFAULT_TZ): string {
  return formatInTimeZone(date, tz, 'H:mm');
}

export function hourOf(date: Date, tz = DEFAULT_TZ): number {
  return Number(formatInTimeZone(date, tz, 'H'));
}

export function dayPeriod(now: Date, tz = DEFAULT_TZ): 'manana' | 'tarde' | 'noche' {
  const h = hourOf(now, tz);
  if (h < 12) return 'manana';
  if (h < 19) return 'tarde';
  return 'noche';
}

export function greeting(name: string, now: Date, tz = DEFAULT_TZ): { text: string; period: 'manana' | 'tarde' | 'noche' } {
  const period = dayPeriod(now, tz);
  const word = period === 'manana' ? 'Buenos días' : period === 'tarde' ? 'Buenas tardes' : 'Buenas noches';
  return { text: `${word}, ${name}`, period };
}

/** Interpreta pistas de fecha en español relativas a `today`. Devuelve Ymd o null. */
export function parseDateHint(hint: string | null | undefined, today: Ymd): Ymd | null {
  if (!hint) return null;
  const h = hint.trim().toLowerCase();
  if (h === 'hoy') return today;
  if (h === 'ayer') return addDays(today, -1);
  if (h === 'anteayer' || h === 'antier') return addDays(today, -2);
  const rel = h.match(/^hace\s+(\d+)\s+d[ií]as?$/);
  if (rel) return addDays(today, -Number(rel[1]));
  if (/^\d{4}-\d{2}-\d{2}$/.test(h)) return h;
  const dm = h.match(/^(\d{1,2})[\/-](\d{1,2})(?:[\/-](\d{2,4}))?$/);
  if (dm) {
    const d = Number(dm[1]);
    const m = Number(dm[2]);
    let y = dm[3] ? Number(dm[3]) : Number(today.slice(0, 4));
    if (y < 100) y += 2000;
    if (m < 1 || m > 12 || d < 1 || d > 31) return null;
    return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  }
  const wd = WEEKDAYS_ES.findIndex((w) => h === w || h === `el ${w}`);
  if (wd >= 0) {
    // el último <día de semana> pasado (no hoy)
    const todayWd = weekdayOf(today);
    let back = todayWd - wd;
    if (back <= 0) back += 7;
    return addDays(today, -back);
  }
  return null;
}

/** Lista de días Ymd desde `from` hasta `to` inclusive */
export function dayRange(from: Ymd, to: Ymd): Ymd[] {
  const out: Ymd[] = [];
  let d = from;
  while (d <= to) {
    out.push(d);
    d = addDays(d, 1);
  }
  return out;
}

export function isoToYmd(iso: string, tz = DEFAULT_TZ): Ymd {
  return ymd(new Date(iso), tz);
}
