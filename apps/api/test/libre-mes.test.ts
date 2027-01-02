// LB1 · el Libre mira todo el mes: suma el sueldo fijo que aún no entra, resta el pago de la tarjeta (lo que vence, no toda la deuda)
// y no resta dos veces lo que se cobra en la tarjeta. Cada tarjeta tiene su compromiso desde que se crea.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAccount, createCommitment, createTx, createUser, deleteUserByPhone, getPool, listCategories, listCommitments, monthSummary, updateAccount, updateUser, findUserById, type UserRow } from '@lucabot/core';

const db = getPool();
const PHONE = '51999000881';
const NOW = new Date('2027-01-02T15:00:00-05:00');
let u: UserRow; let black: string; let deb: string; let sueldo: string;
const fresh = async () => (await findUserById(db, u.id))!;

beforeAll(async () => {
  await deleteUserByPhone(db, PHONE);
  u = await createUser(db, { phone: PHONE, name: 'Libre', monthly_income_cents: 600000 });
  deb = (await createAccount(db, u.id, { name: 'Débito', kind: 'gastar', type: 'debito', opening_balance_cents: 300000 })).id;
  black = (await createAccount(db, u.id, { name: 'Black', kind: 'gastar', type: 'credito', credit_cut_day: 20, credit_pay_day: 18, credit_limit_cents: 1000000 })).id;
  await createTx(db, u.id, { type: 'gasto', amount_cents: 500000, account_id: black, merchant: 'Antes del corte', status: 'confirmada', occurred_at: new Date('2026-12-10T12:00:00-05:00') });
  await createTx(db, u.id, { type: 'gasto', amount_cents: 70000, account_id: black, merchant: 'Después del corte', status: 'confirmada', occurred_at: new Date('2026-12-26T12:00:00-05:00') });
  await createCommitment(db, u.id, { name: 'Alquiler', amount_cents: 140000, account_id: deb, frequency: 'mensual', due_day: 6 });
  await createCommitment(db, u.id, { name: 'Netflix', amount_cents: 5000, account_id: black, frequency: 'mensual', due_day: 9 });
  sueldo = (await listCategories(db, u.id, 'ingreso')).find((c) => c.name === 'Sueldo')!.id;
});
afterAll(async () => { await deleteUserByPhone(db, PHONE); });

describe('Libre del mes', () => {
  it('la tarjeta nace con su compromiso, una sola vez, y se mueve con su día de pago', async () => {
    const pago = async () => (await listCommitments(db, u.id, true)).filter((c) => c.account_id === black && c.amount_cents === 0);
    expect((await pago()).map((c) => [c.name, c.due_day])).toEqual([['Pago Black', 18]]);
    await updateAccount(db, u.id, black, { credit_pay_day: 17 }); expect((await pago()).map((c) => c.due_day)).toEqual([17]);
    await updateAccount(db, u.id, black, { credit_pay_day: 18 }); expect((await pago()).map((c) => c.due_day)).toEqual([18]);
  });
  it('suma el sueldo que falta y resta solo lo que vence', async () => {
    const s = await monthSummary(db, await fresh(), NOW);
    expect(s.expected_income_cents).toBe(600000);
    expect(s.commitments_pending_cents).toBe(140000 + 500000);
    expect(s.card_commitments_cents).toBe(5000);
    expect(s.libre_cents).toBe(300000 + 600000 - 640000);
    expect(s.card_payment).toMatchObject({ name: 'Black', amount_cents: 500000, due_in_days: 16 });
  });
  it('ingreso variable o pago a fin de mes: no cuenta el sueldo', async () => {
    await updateUser(db, u.id, { income_variable: true });
    expect((await monthSummary(db, await fresh(), NOW)).libre_cents).toBe(-340000);
    await updateUser(db, u.id, { income_variable: false, pay_day: 30 });
    expect((await monthSummary(db, await fresh(), NOW)).expected_income_cents).toBe(0);
    await updateUser(db, u.id, { pay_day: 5 });
    expect((await monthSummary(db, await fresh(), new Date('2027-01-07T12:00:00-05:00'))).expected_income_late).toBe(true);
  });
  it('después del corte, el pago de enero no muestra lo que toca en febrero', async () => {
    const s = await monthSummary(db, await fresh(), new Date('2027-01-25T12:00:00-05:00'));
    expect(s.commitments.some((c) => c.name === 'Pago Black')).toBe(false);
  });
  it('cuando entra el sueldo, el Libre no cambia', async () => {
    const t = await createTx(db, u.id, { type: 'ingreso', amount_cents: 600000, account_id: deb, category_id: sueldo, merchant: 'Sueldo', status: 'confirmada', occurred_at: new Date('2027-01-02T10:00:00-05:00') });
    const s = await monthSummary(db, await fresh(), NOW);
    expect([s.expected_income_cents, s.libre_cents]).toEqual([0, 260000]);
    await db.query('update transactions set occurred_at = $2 where id = $1', [t.id, new Date('2026-12-30T10:00:00-05:00')]);
    const s2 = await monthSummary(db, await fresh(), NOW); // pagado a fines de diciembre: no se espera otro
    expect([s2.expected_income_cents, s2.libre_cents]).toEqual([0, 260000]);
  });
});
