import { describe, it, expect } from 'vitest';
import {
  color, libreParaGastar, metaDiaria, hoy, libreCurve, libreForecast, ritmoPorDia, redDays, dayColors, streak,
  monthStatus, rule503020, isHormiga, dedupeHash, withinDedupeWindow, findDuplicate, normalizeMerchant
} from '../src/calc.js';
import { formatMoney, parseAmount, toCents } from '../src/money.js';

describe('semáforo color()', () => {
  it('bordes 69/70/89/90 con ingreso fijo', () => {
    expect(color(0)).toBe('verde');
    expect(color(69)).toBe('verde');
    expect(color(70)).toBe('amarillo');
    expect(color(89)).toBe('amarillo');
    expect(color(90)).toBe('rojo');
    expect(color(150)).toBe('rojo');
  });
  it('bordes 59/60/79/80 con ingreso variable', () => {
    expect(color(59, true)).toBe('verde');
    expect(color(60, true)).toBe('amarillo');
    expect(color(79, true)).toBe('amarillo');
    expect(color(80, true)).toBe('rojo');
  });
});

describe('Libre para gastar', () => {
  it('resta compromisos y metas y divide por los días que faltan (incluye hoy)', () => {
    const r = libreParaGastar(300000, 150000, 20000, 10);
    expect(r.libre_cents).toBe(130000);
    expect(r.per_day_cents).toBe(13000);
  });
  it('puede quedar negativo', () => {
    expect(libreParaGastar(100000, 150000, 0, 5).libre_cents).toBe(-50000);
  });
  it('con 0 días que faltan no divide por cero', () => {
    expect(libreParaGastar(100000, 0, 0, 0).per_day_cents).toBe(100000);
  });
  it('el por día sale al céntimo, hacia abajo', () => {
    expect(libreParaGastar(238050, 0, 0, 2).per_day_cents).toBe(119025);
    expect(libreParaGastar(238050, 0, 0, 3).per_day_cents).toBe(79350);
    expect(libreParaGastar(238050, 0, 0, 7).per_day_cents).toBe(34007);
    for (let d = 1; d <= 31; d++) { const x = libreParaGastar(238050, 0, 0, d).per_day_cents * d; expect(x).toBeLessThanOrEqual(238050); expect(238050 - x).toBeLessThan(d); } // nunca se pasa
  });
});

describe('meta diaria y Hoy', () => {
  it('meta = (presupuesto variable − gastado hasta ayer) / días que faltan', () => {
    expect(metaDiaria(113000, 50000, 10)).toBe(6300);
  });
  it('meta nunca negativa', () => {
    expect(metaDiaria(100000, 120000, 5)).toBe(0);
  });
  it('Hoy verde/amarillo/rojo', () => {
    expect(hoy(100000, 25000, 4500, 10).color).toBe('verde');   // meta 7500, 60 %
    expect(hoy(100000, 25000, 5250, 10).color).toBe('amarillo'); // 70 %
    expect(hoy(100000, 25000, 6750, 10).color).toBe('rojo');     // 90 %
  });
  it('Hoy devuelve lo que queda y el porcentaje', () => {
    const h = hoy(100000, 25000, 4500, 10);
    expect(h.goal_cents).toBe(7500);
    expect(h.left_cents).toBe(3000);
    expect(h.pct).toBe(60);
  });
  it('la meta y lo que queda vienen al céntimo; el color usa el % exacto', () => {
    const h = hoy(100000, 25000, 5220, 10); // meta 7500, 69.6 %
    expect(h.left_cents).toBe(2280);
    expect(h.pct).toBe(70);
    expect(h.color).toBe('verde');
    expect(metaDiaria(100000, 0, 3)).toBe(33333);
  });
  it('sin meta (0) y con gasto, es 100 % rojo', () => {
    expect(hoy(0, 0, 1000, 10).pct).toBe(100);
    expect(hoy(0, 0, 1000, 10).color).toBe('rojo');
  });
});

describe('curva del Libre y forecast', () => {
  it('baja con cada gasto variable desde el Libre inicial', () => {
    const c = libreCurve(100000, [1000, 2000, 0, 500], 4);
    expect(c.map((p) => p.libre_cents)).toEqual([99000, 97000, 97000, 96500]);
    expect(c[3].day).toBe(4);
  });
  it('forecast empalma en hoy y baja al ritmo por día hasta fin de mes', () => {
    const f = libreForecast(96500, 1000, 4, 7);
    expect(f[0]).toEqual({ day: 4, libre_cents: 96500 });
    expect(f[f.length - 1]).toEqual({ day: 7, libre_cents: 93500 });
    expect(f.length).toBe(4);
  });
  it('ritmo por día es el promedio de lo gastado', () => {
    expect(ritmoPorDia(30000, 10)).toBe(3000);
    expect(ritmoPorDia(30000, 0)).toBe(0);
  });
  it('días en rojo: los que superaron la meta de ese día', () => {
    // presupuesto 3000 en un mes de 3 días: meta día1 = 1000
    expect(redDays(3000, [600, 1500, 0], 3, 3)).toEqual([2]);
    expect(redDays(3000, [1000, 0, 0], 3, 3)).toEqual([1]); // 100 % es rojo
  });
  it('colores por día y racha de verdes desde hoy hacia atrás', () => {
    const cols = dayColors(3000, [500, 2000, 100], 3, 3);
    expect(cols).toEqual(['verde', 'rojo', 'verde']);
    expect(streak(cols)).toBe(1);
    expect(streak(['verde', 'verde', 'verde'])).toBe(3);
    expect(streak(['verde', 'rojo'])).toBe(0);
  });
});

describe('estado del mes', () => {
  const base = { budgetTotalCents: 300000, incomeCents: 350000, day: 10, daysInMonth: 30 };
  it('verde cuando el gasto va bajo el tope prorrateado', () => {
    const s = monthStatus({ ...base, spentCents: 85000 }); // esperado 100000
    expect(s.color).toBe('verde');
    expect(s.title).toBe('Vas ganando el mes');
    expect(s.detail).toBe('150.00 bajo presupuesto · a este ritmo te sobran 950.00'); // forecast 255000 → 350000-255000
  });
  it('amarillo hasta 15 % sobre el prorrateo', () => {
    expect(monthStatus({ ...base, spentCents: 112000 }).title).toBe('Baja el ritmo');
  });
  it('rojo pasado el 15 %', () => {
    const s = monthStatus({ ...base, spentCents: 130000 });
    expect(s.color).toBe('rojo');
    expect(s.title).toBe('Frena');
    expect(s.detail).toContain('300.00 sobre presupuesto');
  });
  it('sin ingresos registrados no dice cuánto sobra, solo lo gastado', () => {
    const s = monthStatus({ ...base, incomeCents: 0, spentCents: 100000 });
    expect(s.detail).toBe('0.00 bajo presupuesto · llevas 1,000.00 gastados');
  });
});

describe('50/30/20 y hormiga', () => {
  it('reparte por naturaleza sobre el ingreso', () => {
    expect(rule503020({ necesidad: 175000, gusto: 105000, ahorro: 70000 }, 350000)).toEqual({ necesidad_pct: 50, gusto_pct: 30, ahorro_pct: 20 });
  });
  it('sin ingreso usa la suma como base', () => {
    expect(rule503020({ necesidad: 50, gusto: 50, ahorro: 0 }, 0)).toEqual({ necesidad_pct: 50, gusto_pct: 50, ahorro_pct: 0 });
  });
  it('hormiga = variable < S/. 15.00', () => {
    expect(isHormiga(1499, false)).toBe(true);
    expect(isHormiga(1500, false)).toBe(false);
    expect(isHormiga(500, true)).toBe(false);
  });
});

describe('dedupe', () => {
  it('normaliza el comercio', () => {
    expect(normalizeMerchant('  Café  STARBUCKS! ')).toBe('cafe starbucks');
  });
  it('mismo hash si solo cambia mayúsculas o tildes del comercio', () => {
    expect(dedupeHash(1200, 'a', 'Café')).toBe(dedupeHash(1200, 'a', 'cafe'));
    expect(dedupeHash(1200, 'a', 'cafe')).not.toBe(dedupeHash(1300, 'a', 'cafe'));
    expect(dedupeHash(1200, 'a', 'cafe')).not.toBe(dedupeHash(1200, 'b', 'cafe'));
  });
  it('ventana de 10 minutos', () => {
    expect(withinDedupeWindow('2026-04-10T13:00:00Z', '2026-04-10T13:09:59Z')).toBe(true);
    expect(withinDedupeWindow('2026-04-10T13:00:00Z', '2026-04-10T13:10:01Z')).toBe(false);
  });
  it('findDuplicate encuentra el existente dentro de la ventana y no fuera', () => {
    const existing = [{ id: 1, amount_cents: 1200, account_id: 'a', merchant: 'Café', occurred_at: '2026-04-10T13:00:00Z' }];
    expect(findDuplicate({ amount_cents: 1200, account_id: 'a', merchant: 'cafe', occurred_at: '2026-04-10T13:05:00Z' }, existing)?.id).toBe(1);
    expect(findDuplicate({ amount_cents: 1200, account_id: 'a', merchant: 'cafe', occurred_at: '2026-04-10T13:20:00Z' }, existing)).toBeNull();
  });
});

describe('dinero', () => {
  it('formatea S/. 1,234.50 y compacto', () => {
    expect(formatMoney(123450)).toBe('S/. 1,234.50');
    expect(formatMoney(2500, { compact: true })).toBe('S/. 25.00');
    expect(formatMoney(-150)).toBe('-S/. 1.50');
  });
  it('parsea montos escritos de varias formas', () => {
    expect(parseAmount('12')).toBe(12);
    expect(parseAmount('12.5')).toBe(12.5);
    expect(parseAmount('1,234.50')).toBe(1234.5);
    expect(parseAmount('1234,50')).toBe(1234.5);
    expect(parseAmount('S/ 1.200')).toBe(1200);
    expect(parseAmount('abc')).toBeNull();
    expect(toCents('25.90')).toBe(2590);
  });
});
