// PR1 · topes según lo que gastas de verdad · CT1 · lo que se cobra en la tarjeta va aparte
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAccount, createCommitment, createTx, createUser, deleteUserByPhone, findUserById, getPool, listCategories, mediana, proponerSegunGasto, upcomingPayments, type UserRow } from '@lucabot/core';
import { propuestaSegunGasto } from '../src/modules/onboarding.js';
import { cardCharges, commitmentsView, homeView, nextTaken } from '../src/services/views.js';
import { compromisosText } from '../src/bot/format.js';

const db = getPool();
const PHONE = '51999000882';
const NOW = new Date('2027-01-02T15:00:00-05:00');
let u: UserRow; const cat: Record<string, string> = {}; let deb = ''; let black = '';
const d = (s: string) => new Date(`${s}T12:00:00-05:00`);

beforeAll(async () => {
  await deleteUserByPhone(db, PHONE);
  u = await createUser(db, { phone: PHONE, name: 'Topes', monthly_income_cents: 500000 });
  for (const c of await listCategories(db, u.id, 'gasto')) if (!c.parent_id) cat[c.name] = c.id;
  deb = (await createAccount(db, u.id, { name: 'Débito', kind: 'gastar', type: 'debito', opening_balance_cents: 1000000 })).id;
  black = (await createAccount(db, u.id, { name: 'Black', kind: 'gastar', type: 'credito', credit_cut_day: 20, credit_pay_day: 18, credit_limit_cents: 105000 })).id;
});
afterAll(async () => { await deleteUserByPhone(db, PHONE); });

describe('proponer según el gasto', () => {
  it('la mediana no se mueve por un mes raro', () => { expect(mediana([100, 110, 5000])).toBe(110); expect(mediana([100, 200])).toBe(150); expect(mediana([])).toBe(0); });
  it('ajusta primero los gustos y luego las necesidades, y entra', () => {
    const cats = [{ id: 'c', name: 'Comida', nature: 'necesidad' as const }, { id: 'r', name: 'Ropa', nature: 'gusto' as const }, { id: 'v', name: 'Vivienda', nature: 'necesidad' as const, is_fixed: true }];
    const spent = [new Map([['c', 300000], ['r', 100000], ['v', 90000]])];
    const solo = proponerSegunGasto({ income_cents: 320000, fixed_cents: 0, installments_cents: 0, categories: cats, spent })!;
    expect(solo.items.map((i) => [i.name, i.limit_cents])).toEqual([['Comida', 270000], ['Ropa', 90000]]);
    expect(solo.over_cents).toBe(40000); expect(solo.cut_needs).toBe(false); expect(solo.fitted_ok).toBe(true);
    expect(solo.items.find((i) => i.name === 'Comida')!.fitted_cents).toBe(270000);
    const mas = proponerSegunGasto({ income_cents: 320000, fixed_cents: 50000, installments_cents: 20000, categories: cats, spent })!;
    expect(mas.cut_needs).toBe(true); expect(mas.fitted_ok).toBe(true); expect(mas.fitted_total_cents).toBeLessThanOrEqual(250000);
    expect(proponerSegunGasto({ income_cents: 1000, fixed_cents: 0, installments_cents: 0, categories: cats, spent })!.fitted_ok).toBe(false);
  });
  it('sin historial devuelve null; con historial usa los meses completos desde que empezó', async () => {
    expect(await propuestaSegunGasto(db, u, NOW)).toBeNull();
    for (const [f, m] of [['2026-10-10', 200000], ['2026-11-10', 220000], ['2026-12-10', 900000], ['2027-01-01', 999999]] as const) await createTx(db, u.id, { type: 'gasto', amount_cents: m, account_id: deb, category_id: cat['Comida'], merchant: 'Comida', status: 'confirmada', occurred_at: d(f) });
    const g = (await propuestaSegunGasto(db, u, NOW))!;
    expect([g.months, g.items[0]!.typical_cents, g.items[0]!.limit_cents]).toEqual([3, 220000, 198000]);
  });
});

describe('lo que se cobra en la tarjeta', () => {
  it('va aparte, avisa si la línea no alcanza y el pago dice qué incluye', async () => {
    await createTx(db, u.id, { type: 'gasto', amount_cents: 50000, account_id: black, category_id: cat['Suscripciones'], merchant: 'Claude', status: 'confirmada', occurred_at: d('2026-12-13') });
    await createTx(db, u.id, { type: 'gasto', amount_cents: 52000, account_id: black, category_id: cat['Comida'], merchant: 'Cena', status: 'confirmada', occurred_at: d('2026-12-14') });
    await createCommitment(db, u.id, { name: 'Google', amount_cents: 1800, account_id: black, frequency: 'mensual', due_day: 5 });
    await createCommitment(db, u.id, { name: 'Claude', amount_cents: 8000, account_id: black, frequency: 'mensual', due_day: 9 });
    await createCommitment(db, u.id, { name: 'Alquiler', amount_cents: 140000, account_id: deb, frequency: 'mensual', due_day: 6 });
    u = (await findUserById(db, u.id))!;
    const x = (await cardCharges(db, u, NOW)).get(black)!;
    expect(x.charges.map((c) => [c.name, c.pay_date])).toEqual([['Google', '2027-02-18'], ['Claude', '2027-02-18']]);
    expect(x.alert).toMatchObject({ name: 'Claude', amount_cents: 8000, available_cents: 3000, due_date: '2027-01-09' });
    const v = await commitmentsView(db, u, NOW);
    expect((v.find((i) => i.name === 'Pago Black') as { includes?: unknown }).includes).toEqual([{ label: 'Suscripciones', amount_cents: 50000 }, { label: 'Otras compras', amount_cents: 52000 }]);
    const h = await homeView(db, u, NOW);
    expect(h.commitments.map((c) => c.name)).toEqual(['Alquiler', 'Pago Black']);
    expect(h.card_charges).toEqual({ count: 2, amount_cents: 9800 }); expect(h.pending.line_alerts).toHaveLength(1);
    const prox = await upcomingPayments(db, u, 30, NOW);
    expect(prox.items.map((i) => i.name)).toEqual(['Alquiler', 'Pago Black']); expect(prox.total_cents).toBe(140000 + 102000);
    const t = compromisosText(v); expect(t).toContain('Va a tus tarjetas'); expect(t.split('Va a tus tarjetas')[0]).not.toContain('Claude');
  });
});

describe('atrasados', () => {
  it('un compromiso recién creado no aparece atrasado por meses anteriores', async () => {
    const { overduePayments, listAccounts } = await import('@lucabot/core');
    await db.query(`update commitments set created_at = '2026-12-26T12:00:00-05:00' where user_id = $1`, [u.id]);
    expect((await overduePayments(db, u, '2027-01-02', await listAccounts(db, u.id))).map((p) => `${p.name} ${p.due}`)).toEqual([]);
    await db.query(`update commitments set created_at = '2026-11-01T12:00:00-05:00' where user_id = $1`, [u.id]);
    const names = (await overduePayments(db, u, '2027-01-02', await listAccounts(db, u.id))).map((p) => p.name);
    expect(names).toContain('Alquiler'); expect(names).not.toContain('Google');
  });
});

describe('ya tomaste del mes que viene', () => {
  it('suma cuotas, compras del ciclo y cargos que vienen; no toca el Libre', async () => {
    const antes = await homeView(db, u, NOW);
    expect(await nextTaken(db, u, NOW)).toMatchObject({ month: '2027-02', label: 'febrero', charges_cents: 9800, purchases_cents: 0, total_cents: 9800, income_pct: 2 });
    await createTx(db, u.id, { type: 'gasto', amount_cents: 12000, account_id: black, category_id: cat['Comida'], merchant: 'Cena', status: 'confirmada', occurred_at: d('2027-01-02') });
    const h = await homeView(db, u, NOW);
    expect(h.next_taken).toMatchObject({ purchases_cents: 12000, total_cents: 21800 }); expect(h.month.libre_cents).toBe(antes.month.libre_cents);
  });
});
