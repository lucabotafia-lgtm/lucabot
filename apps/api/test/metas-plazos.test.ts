import { describe, it, expect } from 'vitest';
import { suggestGoalAmounts, goalViewExt } from '@lucabot/core';

describe('Metas: el aporte sugerido alcanza para el plazo elegido', () => {
  const M = 1_700_000;
  it('una meta recién creada con el aporte sugerido no sale atrasada, en ningún ritmo ni plazo', () => {
    for (const [today, deadline] of [['2027-01-02', '2027-02-02'], ['2027-01-02', '2027-04-02'], ['2027-01-03', '2027-07-03'], ['2027-01-31', '2028-01-31'], ['2027-02-28', '2030-02-28']] as const)
      for (const r of ['mensual', 'semanal', 'diario'] as const) {
        const g = { target_cents: M, saved_cents: 0, deadline, rhythm: r, period_cents: suggestGoalAmounts(M, 0, deadline, today)[r], status: 'activa' } as never;
        expect([today, deadline, r, goalViewExt(g, today).on_track]).toEqual([today, deadline, r, true]);
      }
  });
});
