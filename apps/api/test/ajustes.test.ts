// Ajustes de saldo: la diferencia queda anotada aparte; no es gasto, ingreso ni transferencia. Se explica a mano o al importar.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { getPool, closePool, createUser, deleteUserByPhone, createAccount, createTx, listAccounts, listAjustes, listTx, findUserById, monthSummary, createImportBatch, insertHistorial, explicarConLote, todayYmd, addDays, type Account } from '@lucabot/core';
import { makeApp, say, settle, MemoryTransport, login, auth } from './helpers.js';

const TEL = '51900000874'; const db = getPool(); const wa = new MemoryTransport(true); const TZ = 'America/Lima';
let app: FastifyInstance; let uid: string; let H: Record<string, string>; let bcp: Account; let usd: Account;
const bal = async (id: string) => (await listAccounts(db, uid, true)).find((a) => a.id === id)!.balance_cents;
const bot = async (t: string) => { const r = await say(app, TEL, { text: t }); await settle(app); return r; };
const api = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: object) => app.inject({ method, url, headers: H, ...(payload ? { payload } : {}) });
const totales = async () => { const f = (await api('GET', '/api/flow?period=mes')).json().totals; const s = await monthSummary(db, (await findUserById(db, uid))!); return [f.income_cents, f.expense_cents, f.saving_cents, s.saving_cents]; };

beforeAll(async () => {
  await deleteUserByPhone(db, TEL); app = await makeApp({ transport: wa, env: { ACCESS_MODE: 'abierto' } });
  uid = (await createUser(db, { phone: TEL, name: 'Ajuste', monthly_income_cents: 500000 })).id; await db.query('update users set onboarded_at = now() where id = $1', [uid]);
  bcp = await createAccount(db, uid, { name: 'Débito BCP', bank: 'BCP', kind: 'gastar', type: 'debito', opening_balance_cents: 100000, last4: '3014', sort_order: 1 });
  usd = await createAccount(db, uid, { name: 'Dólares', bank: 'BBVA', kind: 'guardar', type: 'ahorro', currency: 'USD', opening_balance_cents: 5000, sort_order: 2 });
  H = auth(await login(app, TEL)) as Record<string, string>;
});
afterAll(async () => { await deleteUserByPhone(db, TEL); await app.close(); await closePool(); });

describe('ajuste de saldo', () => {
  it('WhatsApp: muestra la diferencia, no cambia nada hasta elegir, y no cuenta en ningún total', async () => {
    const t0 = await totales(); const r = await bot('en bcp tengo 920');
    expect(r.text).toContain('Falta anotar S/. 80.00'); expect(r.options.map((o) => o.title)).toEqual(['Anotar lo olvidado', 'Dejar como ajuste', 'Cancelar']); expect(await bal(bcp.id)).toBe(100000);
    const r2 = await bot('2'); expect(r2.text).toContain('−S/. 80.00'); expect(await bal(bcp.id)).toBe(92000); expect(await totales()).toEqual(t0);
    expect((await listTx(db, uid, TZ, { period: 'todo' })).items).toHaveLength(0);
    expect((await api('GET', '/api/ajustes?period=mes')).json().items).toMatchObject([{ account_name: 'Débito BCP', diff_cents: -8000, pending_cents: -8000 }]);
    expect((await bot('mis ajustes')).text).toContain('falta explicar');
  });
  it('anotar lo olvidado: registra y vuelve a comparar', async () => {
    const n = (await listAjustes(db, uid)).length; await bot('en bcp tengo 900'); expect((await bot('1')).text).toContain('Volver a comparar');
    await bot('almuerzo 20 con bcp'); const pa = (await db.query(`select id from pending_actions where user_id = $1 and kind = 'ajuste_saldo' order by created_at desc limit 1`, [uid])).rows[0].id;
    const r = await say(app, TEL, { button_id: `aj:ver:${pa}` }); expect(r.text).toContain('ya cuadra'); expect((await listAjustes(db, uid)).length).toBe(n); expect(await bal(bcp.id)).toBe(90000);
  });
  it('"ya sé qué fue": crea el gasto sin mover el saldo; no deja pasarse; quitar devuelve lo que faltaba', async () => {
    const a = (await listAjustes(db, uid))[0]; expect((await api('POST', `/api/ajustes/${a.id}/explicar`, { amount_cents: 9000, merchant: 'X' })).statusCode).toBe(400);
    const r = await api('POST', `/api/ajustes/${a.id}/explicar`, { amount_cents: 3000, merchant: 'Taxi' }); expect(r.statusCode).toBe(201); expect(r.json().ajuste).toMatchObject({ explained_cents: -3000, pending_cents: -5000 });
    expect(await bal(bcp.id)).toBe(90000); expect((await listTx(db, uid, TZ, { period: 'todo', q: 'Taxi' })).items[0]).toMatchObject({ type: 'gasto', amount_cents: 3000 });
    expect((await api('DELETE', `/api/ajustes/${a.id}`)).statusCode).toBe(200); expect(await bal(bcp.id)).toBe(95000);
  });
  it('dólares', async () => {
    expect((await api('PATCH', `/api/cuentas/${usd.id}`, { balance_cents: 7000 })).statusCode).toBe(200); const a = (await listAjustes(db, uid, { account_id: usd.id }))[0]; expect(a.diff_cents).toBe(2000);
    const r = await api('POST', `/api/ajustes/${a.id}/explicar`, { amount_cents: 2000, merchant: 'Interés' }); expect(r.json().ajuste.pending_cents).toBe(0); expect(await bal(usd.id)).toBe(7000);
  });
  it('primera vez en una cuenta vacía: es el saldo inicial, no un ajuste', async () => {
    const n = await createAccount(db, uid, { name: 'Nueva', kind: 'gastar', type: 'debito', sort_order: 5 }); await api('PATCH', `/api/cuentas/${n.id}`, { balance_cents: 1234 });
    expect(await bal(n.id)).toBe(1234); expect(await listAjustes(db, uid, { account_id: n.id })).toHaveLength(0);
  });
  it('importar el estado de cuenta explica el ajuste y el saldo no cambia', async () => {
    await createTx(db, uid, { type: 'gasto', amount_cents: 100, account_id: bcp.id, merchant: 'Pan' }); const b0 = await bal(bcp.id);
    await api('PATCH', `/api/cuentas/${bcp.id}`, { balance_cents: b0 + 50000 }); const a = (await listAjustes(db, uid, { account_id: bcp.id }))[0];
    const lote = await createImportBatch(db, uid, { kind: 'tabla', filename: 'x.csv', size_bytes: 1 } as never); const dia = addDays(todayYmd(new Date(), TZ), -1);
    const fila = (key: string, type: string, c: number, date: string) => ({ key, include: true, type, amount_cents: c, currency: 'PEN', account_id: bcp.id, category_id: null, description: key, date, time: '10:00', state: 'nuevo' });
    await insertHistorial(db, uid, lote.id, [fila('sueldo', 'ingreso', 60000, dia), fila('super', 'gasto', 15000, dia), fila('viejo', 'gasto', 99900, addDays(dia, -200))] as never, TZ, (d, t) => new Date(`${d}T${t}:00-05:00`));
    expect(await explicarConLote(db, uid, lote.id)).toEqual({ [a.id]: 45000 }); expect((await listAjustes(db, uid, { account_id: bcp.id }))[0].pending_cents).toBe(5000); expect(await bal(bcp.id)).toBe(b0 + 50000);
    // después, una corrección de un día que el historial ya cubría no explica nada
    const l2 = await createImportBatch(db, uid, { kind: 'tabla', filename: 'y.csv', size_bytes: 1 } as never); await insertHistorial(db, uid, l2.id, [fila('seguro', 'gasto', 2000, addDays(dia, -3))] as never, TZ, (d, t) => new Date(`${d}T${t}:00-05:00`));
    expect(await explicarConLote(db, uid, l2.id)).toEqual({}); expect(await bal(bcp.id)).toBe(b0 + 50000);
  });
});
