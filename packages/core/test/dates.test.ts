import { describe, it, expect } from 'vitest';
import { ymd, dayStart, dayEnd, monthInfo, parseDateHint, weekMonday, weekdayLetter, addDays, timeLabel, dayPeriod, monthLabel } from '../src/dates.js';

describe('fechas en America/Lima', () => {
  it('a las 03:00 UTC todavía es el día anterior en Lima', () => {
    expect(ymd(new Date('2026-04-11T03:00:00Z'))).toBe('2026-04-10');
    expect(ymd(new Date('2026-04-11T05:00:00Z'))).toBe('2026-04-11');
  });
  it('límites del día en UTC', () => {
    expect(dayStart('2026-04-10').toISOString()).toBe('2026-04-10T05:00:00.000Z');
    expect(dayEnd('2026-04-10').toISOString()).toBe('2026-04-11T05:00:00.000Z');
  });
  it('monthInfo: día, días del mes y días que faltan (incluye hoy)', () => {
    const m = monthInfo(new Date('2026-04-16T02:00:00Z')); // 15 abr 21:00 Lima
    expect(m.today).toBe('2026-04-15');
    expect(m.day).toBe(15);
    expect(m.days_in_month).toBe(30);
    expect(m.days_left).toBe(16);
    expect(m.start.toISOString()).toBe('2026-04-01T05:00:00.000Z');
    expect(m.end.toISOString()).toBe('2026-05-01T05:00:00.000Z');
  });
  it('monthInfo de un mes pasado: días que faltan 0', () => {
    const m = monthInfo(new Date('2026-04-16T02:00:00Z'), 'America/Lima', '2026-03');
    expect(m.days_left).toBe(0);
    expect(m.day).toBe(31);
  });
  it('pistas de fecha', () => {
    expect(parseDateHint('ayer', '2026-04-15')).toBe('2026-04-14');
    expect(parseDateHint('anteayer', '2026-04-15')).toBe('2026-04-13');
    expect(parseDateHint('hace 3 días', '2026-04-15')).toBe('2026-04-12');
    expect(parseDateHint('10/04', '2026-04-15')).toBe('2026-04-10');
    expect(parseDateHint('lunes', '2026-04-15')).toBe('2026-04-13'); // 15 abr 2026 es miércoles
    expect(parseDateHint('nada', '2026-04-15')).toBeNull();
  });
  it('semana y letras', () => {
    expect(weekMonday('2026-04-15')).toBe('2026-04-13');
    expect(weekMonday('2026-04-12')).toBe('2026-04-06'); // domingo
    expect(weekdayLetter('2026-04-15')).toBe('X');
    expect(addDays('2026-01-31', 1)).toBe('2026-02-01');
  });
  it('hora local y periodo del día', () => {
    const d = new Date('2026-04-10T13:12:00Z'); // 8:12 Lima
    expect(timeLabel(d)).toBe('8:12');
    expect(dayPeriod(d)).toBe('manana');
    expect(dayPeriod(new Date('2026-04-11T01:00:00Z'))).toBe('noche');
    expect(monthLabel('2026-04')).toBe('abril');
  });
});
