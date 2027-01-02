import { describe, expect, it } from 'vitest';
import { antesDeAnotarlo, comparado, agruparPresupuesto, occurrences, recurringEstimate, periodOf, type Commitment } from '@lucabot/core';

const c = { frequency: 'anual', due_date: '2026-06-17', amount_cents: 41412, remaining: null } as unknown as Commitment;

describe('Pago fijo una vez al año', () => {
  it('cae una vez por año desde el primer cobro', () => {
    expect(occurrences(c, '2026-01-01', '2028-12-31')).toEqual(['2026-06-17', '2027-06-17', '2028-06-17']);
    expect(occurrences(c, '2027-01-01', '2027-01-31')).toEqual([]);
    expect(periodOf(c, '2027-06-17')).toBe('2027-06-17');
  });
  it('29 de febrero cae 28 en años normales', () => {
    expect(occurrences({ ...c, due_date: '2028-02-29' }, '2029-01-01', '2029-12-31')).toEqual(['2029-02-28']);
  });
  it('no infla el gasto mensual', () => {
    expect(recurringEstimate(c)).toEqual({ monthly_cents: 0, yearly_cents: 41412 });
  });
});

describe('Plan 50/30/20: pagos fijos dentro de Presupuestos', () => {
  const tope = (id: string, limit_cents: number, nature: 'necesidad' | 'gusto', is_fixed = false) => ({ id, name: id, emoji: '', limit_cents, used_cents: 0, pct: 0, color: 'verde' as const, message: '', is_fixed, nature });
  const fijo = (id: string, amount_cents: number, nature: 'necesidad' | 'gusto' | null, root_id: string | null = null) => ({ id, commitment_id: id, name: id, emoji: '', amount_cents, paid: false, day: 5, with_card: false, account: null, root_id, nature });
  it('obligatorios y membresías salen de los pagos fijos; el plan suma fijos y topes', () => {
    const g = agruparPresupuesto([tope('comida', 150000, 'necesidad')], 0, { saving_cents: 0, goals: [] }, [fijo('alquiler', 140000, 'necesidad', 'vivienda'), fijo('varios', 10000, null), fijo('claude', 30000, 'gusto', 'susc')], 600000);
    expect(g[0]!.subgroups.map((s) => [s.key, s.plan_cents])).toEqual([['obligatorios', 150000], ['necesarios', 150000]]);
    expect([g[0]!.plan_pct, g[1]!.plan_pct, g[1]!.subgroups.map((s) => s.key)]).toEqual([50, 5, ['membresias']]);
  });
  it('tope y pago fijo de la misma categoría no se suman dos veces', () => {
    const g = agruparPresupuesto([tope('vivienda', 150000, 'necesidad', true)], 0, { saving_cents: 0, goals: [] }, [fijo('alquiler', 140000, 'necesidad', 'vivienda')], 600000);
    expect(g[0]!.plan_cents).toBe(150000);
  });
});

describe('Calendario: mes sin topes', () => {
  it('compara cada día con el promedio', () => {
    expect([0, 5000, 5001, 7500, 7501].map((v) => comparado(v, 5000))).toEqual(['verde', 'verde', 'amarillo', 'amarillo', 'rojo']);
  });
});

describe('Calendario: un pago fijo no se repite hacia atrás', () => {
  it('oculta fechas de meses pasados anteriores a cuando se anotó; lo de este mes y lo pagado se ve', () => {
    const p = (due: string, paid = false) => antesDeAnotarlo({ due, paid, created_on: '2027-01-02' }, '2027-01-10');
    expect([p('2026-12-06'), p('2026-12-06', true), p('2027-01-01'), p('2027-01-06')]).toEqual([true, false, false, false]);
  });
});
