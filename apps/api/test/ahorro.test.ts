// Ahorro del mes (S1, 29 dic): lo que entra a las cuentas para guardar menos lo que sale; igual en Home, Flujo, Reportes y WhatsApp.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { getPool, closePool, createUser, deleteUserByPhone, createAccount, createTx, createInvestment, addInvestmentMove, monthSummary, monthAggregates, reporteRegla, repRange, savingDelta, monthOf, todayYmd, findUserById, type Account } from '@lucabot/core';
import { makeApp, say, settle, MemoryTransport, login, auth } from './helpers.js';

const TEL = '51900000871';
let app: FastifyInstance; let uid: string; let H: Record<string, string>;
let deb: Account; let ah: Account; let ah2: Account;
const db = getPool();
const mover = (from: Account | null, to: Account | null, cents: number) => createTx(db, uid, { type: 'transferencia', amount_cents: cents, account_id: from?.id ?? null, to_account_id: to?.id ?? null, status: 'confirmada', source: 'web', occurred_at: new Date() } as never);

async function todos(): Promise<number> {
  const u = (await findUserById(db, uid))!; const mes = monthOf(todayYmd(new Date(), u.timezone));
  const home = (await app.inject({ method: 'GET', url: '/api/home', headers: H })).json().month.saving_cents;
  const flow = (await app.inject({ method: 'GET', url: '/api/flow?period=mes', headers: H })).json();
  const regla = await reporteRegla(db, u, repRange('mes', undefined, new Date(), u.timezone));
  const agg = (await monthAggregates(db, u, [mes])).get(mes)!.saving_cents;
  expect(flow.totals.saving_cents).toBe(home);
  expect(flow.series.reduce((s: number, d: { saving_cents: number }) => s + d.saving_cents, 0)).toBe(home);
  expect(regla.parts.find((p) => p.key === 'ahorro')!.amount_cents).toBe(home);
  expect(agg).toBe(home);
  return home;
}

beforeAll(async () => {
  await deleteUserByPhone(db, TEL);
  app = await makeApp({ transport: new MemoryTransport(true), env: { ACCESS_MODE: 'abierto' } });
  uid = (await createUser(db, { phone: TEL, name: 'Ahorro', monthly_income_cents: 600000 })).id;
  await db.query('update users set onboarded_at = now() where id = $1', [uid]);
  deb = await createAccount(db, uid, { name: 'Débito BCP', bank: 'BCP', kind: 'gastar', type: 'debito', opening_balance_cents: 300000, sort_order: 1 });
  ah = await createAccount(db, uid, { name: 'Ahorro', kind: 'guardar', type: 'ahorro', opening_balance_cents: 100000, sort_order: 2 });
  ah2 = await createAccount(db, uid, { name: 'Fondo viaje', kind: 'guardar', type: 'ahorro', opening_balance_cents: 0, sort_order: 3 });
  H = auth(await login(app, TEL)) as Record<string, string>;
});
afterAll(async () => { await deleteUserByPhone(db, TEL); await app.close(); await closePool(); });

describe('ahorro del mes', () => {
  it('guarda 500, retira 200 → 300; entre cuentas de ahorro no cambia; pago directo resta', async () => {
    await mover(deb, ah, 50000); expect(await todos()).toBe(50000);
    await mover(ah, deb, 20000); expect(await todos()).toBe(30000);
    await mover(ah, ah2, 10000); expect(await todos()).toBe(30000);
    await createTx(db, uid, { type: 'gasto', amount_cents: 5000, account_id: ah.id, merchant: 'Zapatillas', status: 'confirmada', source: 'web', occurred_at: new Date() } as never);
    expect(await todos()).toBe(25000);
  });
  it('invertir suma y retirar de la inversión resta', async () => {
    const u = (await findUserById(db, uid))!;
    const inv = await createInvestment(u, { name: 'Fondo', invested_cents: 10000, account_id: deb.id });
    expect(await todos()).toBe(35000);
    await addInvestmentMove(db, u, inv, { type: 'retiro', amount_cents: 10000, account_id: deb.id });
    expect(await todos()).toBe(25000);
  });
  it('sin ingresos registrados no dice cuánto te sobra', async () => {
    const s = await monthSummary(db, (await findUserById(db, uid))!);
    expect(s.status.detail).toBe('llevas 50.00 gastados');
  });
  it('por WhatsApp: "saqué 300 de mi ahorro" resta y "cuánto ahorré este mes" lo explica', async () => {
    const r = await say(app, TEL, { text: 'saqué 300 de mi ahorro' }); await settle(app);
    expect(r.text).toMatch(/Ahorro → Débito BCP/);
    expect(r.text).toMatch(/Este mes retiraste S\/\. 50\.00 más de lo que guardaste/);
    expect(await todos()).toBe(-5000);
    const q = await say(app, TEL, { text: '¿cuánto ahorré este mes?' }); await settle(app);
    expect(q.text).toMatch(/tu ahorro bajó \*S\/\. 50\.00\*: guardaste S\/\. 600\.00 y retiraste S\/\. 650\.00/);
    const p = await say(app, TEL, { text: 'pasé 100 a ahorro' }); await settle(app);
    expect(p.text).toMatch(/Tu ahorro de \S+ queda en S\/\. 50\.00/);
    const rep = await app.inject({ method: 'GET', url: '/api/reportes/resumen?period=mes', headers: H });
    expect(rep.statusCode).toBe(200);
  });
  it('regla pura', () => {
    const a = [{ id: 'g', kind: 'gastar' }, { id: 'a', kind: 'guardar' }];
    const t = (type: 'gasto' | 'ingreso' | 'transferencia', f: string | null, to: string | null) => savingDelta(a, { type, account_id: f, to_account_id: to, amount_cents: 7 });
    expect([t('transferencia', 'g', 'a'), t('transferencia', 'a', 'g'), t('transferencia', 'a', 'a'), t('gasto', 'a', null), t('gasto', 'g', null), t('ingreso', 'a', null)]).toEqual([7, -7, 0, -7, 0, 0]);
  });
  it('la CTS no es ahorro: pasar de la CTS a débito no cambia el ahorro', async () => {
    const antes = await todos(); const cts = await createAccount(db, uid, { name: 'CTS', kind: 'guardar', type: 'ahorro', opening_balance_cents: 90000, sort_order: 9, is_cts: true });
    await mover(cts, deb, 30000); expect(await todos()).toBe(antes);
  });
});
