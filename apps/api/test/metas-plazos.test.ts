import { describe, it, expect } from 'vitest';
import { plazosMeta, etaFor, goalViewExt } from '@lucabot/core';

describe('Metas: comparar plazos y calcular por aporte', () => {
  const M = 1_700_000;
  it('compara 6 meses, 1, 2 y 3 años', () => {
    const p = plazosMeta(M, 0, '2027-01-02');
    expect(p.map((x) => [x.months, x.deadline, x.mensual])).toEqual([[6, '2027-07-02', 283400], [12, '2028-01-02', 141700], [24, '2029-01-02', 70900], [36, '2030-01-02', 47300]]);
  });
  it('fin de mes: no inventa un 31 de febrero', () => {
    expect(plazosMeta(M, 0, '2026-08-31')[0].deadline).toBe('2027-02-28');
  });
  it('con un aporte fijo dice cuándo se llega', () => {
    expect(etaFor({ rhythm: 'mensual', target_cents: M, saved_cents: 0 }, 70000, '2027-01-02')).toBe('2029-02-02');
  });
  it('una meta recién creada con el aporte sugerido no sale atrasada, en ningún ritmo ni día', () => {
    for (const today of ['2027-01-02', '2027-01-03', '2027-01-15', '2027-01-31', '2027-02-28', '2027-06-30'])
      for (const r of ['mensual', 'semanal', 'diario'] as const)
        for (const p of plazosMeta(M, 0, today)) {
          const g = { target_cents: M, saved_cents: 0, deadline: p.deadline, rhythm: r, period_cents: p[r], status: 'activa' } as never;
          expect([today, r, p.months, goalViewExt(g, today).on_track]).toEqual([today, r, p.months, true]);
        }
  });
});
