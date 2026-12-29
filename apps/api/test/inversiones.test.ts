// Inversiones (v0.11): cálculo mes a mes, cuentas que se mueven, ahorro, Patrimonio, WhatsApp y avisos.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { getPool, createUser, createAccount, listAccounts, monthSummary, patrimonio, updateUser, calcInvestment, portafolio, createInvestment, monthAggregates, resumenReportes, atTime, todayYmd, addMonths, getPrefs, type UserRow } from '@lucabot/core';
import { makeApp, say, cleanPhones } from './helpers.js';
import { generateForUser } from '../src/modules/notificaciones-motor.js';

const TEL = '51999000941';
let app: FastifyInstance; let u: UserRow; let cookie = ''; let bcp = '';
const db = getPool();
const api = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: object) => app.inject({ method, url, payload, headers: { authorization: `Bearer ${cookie}` } });
const saldo = async () => (await listAccounts(db, u.id)).find((a) => a.id === bcp)!.balance_cents;
beforeAll(async () => { app = await makeApp({}); });
afterAll(async () => { await cleanPhones([TEL]); await app.close(); });
beforeEach(async () => {
  await cleanPhones([TEL]);
  u = await createUser(db, { phone: TEL, name: 'Prueba' });
  await updateUser(db, u.id, { onboarded_at: new Date().toISOString() } as never);
  bcp = (await createAccount(db, u.id, { name: 'Débito BCP', bank: 'BCP', type: 'debito', kind: 'gastar', opening_balance_cents: 200000 })).id;
  cookie = (await app.inject({ method: 'POST', url: '/auth/dev', payload: { phone: TEL } })).json().session;
});

describe('cálculo', () => {
  it('separa lo que pones de lo que ganas, mes a mes', () => {
    const c = calcInvestment([
      { type: 'aporte', amount_cents: 100000, date: '2026-01-10' }, { type: 'valor', amount_cents: 102000, date: '2026-01-31' },
      { type: 'aporte', amount_cents: 50000, date: '2026-02-05' }, { type: 'valor', amount_cents: 150000, date: '2026-02-28' },
      { type: 'retiro', amount_cents: 30000, date: '2026-03-10' }, { type: 'valor', amount_cents: 123000, date: '2026-03-15' }
    ], '2026-03-20');
    expect(c.months.map((m) => [m.value_cents, m.net_flow_cents, m.gain_cents, m.pct])).toEqual([[102000, 100000, 2000, 2], [150000, 50000, -2000, -1.3], [123000, -30000, 3000, 2]]);
    expect(c).toMatchObject({ value_cents: 123000, contributed_cents: 150000, withdrawn_cents: 30000, gain_cents: 3000, gain_pct: 2 });
  });
  it('un mes sin actualizar no inventa ganancia y lo futuro no cuenta', () => {
    const c = calcInvestment([{ type: 'aporte', amount_cents: 1000, date: '2026-01-10' }, { type: 'valor', amount_cents: 9999, date: '2026-05-01' }], '2026-03-01');
    expect(c.value_cents).toBe(1000); expect(c.months.map((m) => m.gain_cents)).toEqual([0, 0, 0]);
  });
});

describe('API', () => {
  it('crear desde una cuenta baja el saldo, es ahorro y no gasto, y suma a Patrimonio una sola vez', async () => {
    const antes = (await patrimonio(db, u)).net_cents;
    const r = await api('POST', '/api/inversiones', { name: 'Fondo BCP', kind: 'fondo', invested_cents: 50000, account_id: bcp });
    expect(r.statusCode).toBe(201); expect(await saldo()).toBe(150000);
    const p = await patrimonio(db, u);
    expect(p.net_cents).toBe(antes); expect(p.assets.find((a) => a.kind === 'inversion')).toMatchObject({ amount_cents: 50000, href: '/inversiones' });
    const s = await monthSummary(db, u); expect(s.expense_cents).toBe(0);
    const mes = todayYmd(new Date(), u.timezone).slice(0, 7);
    expect((await monthAggregates(db, u, [mes])).get(mes)!.saving_cents).toBe(50000);
    expect((await resumenReportes(db, u, 'mes', undefined, new Date())).transferencias.lines[0]).toMatchObject({ kind: 'inversion', total_cents: 50000 });
    expect((await api('GET', '/api/flow?period=mes')).json().totals.saving_cents).toBe(50000);
  });
  it('actualizar valor, aportar, retirar y borrar un aporte devuelve la plata', async () => {
    const id = (await api('POST', '/api/inversiones', { name: 'ETF', kind: 'accion', invested_cents: 100000, value_cents: 104000 })).json().id;
    let p = (await api('POST', `/api/inversiones/${id}/movimientos`, { type: 'aporte', amount_cents: 20000, account_id: bcp })).json();
    expect(p).toMatchObject({ value_cents: 124000, gain_cents: 4000 }); expect(await saldo()).toBe(180000);
    expect((await api('POST', `/api/inversiones/${id}/movimientos`, { type: 'retiro', amount_cents: 999999 })).statusCode).toBe(400);
    p = (await api('POST', `/api/inversiones/${id}/movimientos`, { type: 'retiro', amount_cents: 24000, account_id: bcp })).json();
    expect(p.value_cents).toBe(100000); expect(p.gain_cents).toBe(4000); expect(await saldo()).toBe(204000);
    const ap = p.items[0].moves.find((m: { type: string; tx_id: string }) => m.type === 'aporte' && m.tx_id);
    await api('DELETE', `/api/inversiones/${id}/movimientos/${ap.id}`); expect(await saldo()).toBe(224000);
    await api('DELETE', `/api/inversiones/${id}`); expect(await saldo()).toBe(200000);
    expect((await api('GET', '/api/inversiones')).json().items).toEqual([]);
  });
  it('corregir el movimiento en Transacciones corrige el aporte; borrarlo lo quita', async () => {
    const id = (await api('POST', '/api/inversiones', { name: 'Fondo', invested_cents: 100000 })).json().id;
    const p = (await api('POST', `/api/inversiones/${id}/movimientos`, { type: 'aporte', amount_cents: 20000, account_id: bcp })).json();
    const tx = p.items[0].moves.find((m: { tx_id: string }) => m.tx_id).tx_id;
    await api('PATCH', `/api/transactions/${tx}`, { amount_cents: 25000 });
    expect((await portafolio(db, u)).value_cents).toBe(125000);
    await api('DELETE', `/api/transactions/${tx}`); expect((await portafolio(db, u)).value_cents).toBe(100000);
  });
  it('dólares: se ve en US$ y suma convertido; tarjeta de crédito, fecha futura y lo de otro usuario se rechazan', async () => {
    const r = await api('POST', '/api/inversiones', { name: 'S&P', kind: 'accion', currency: 'USD', invested_cents: 10000, account_id: bcp });
    expect(r.json().portafolio).toMatchObject({ value_cents: 37500 }); expect(r.json().portafolio.items[0].value_cents).toBe(10000); expect(await saldo()).toBe(162500);
    const tc = await createAccount(db, u.id, { name: 'Visa', type: 'credito', kind: 'gastar' });
    expect((await api('POST', '/api/inversiones', { name: 'X', invested_cents: 100, account_id: tc.id })).statusCode).toBe(400);
    expect((await api('POST', '/api/inversiones', { name: 'X', invested_cents: 100, date: '2099-01-01' })).statusCode).toBe(400);
    const otro = await createUser(db, { phone: '51999000942', name: 'Otro' });
    const ajena = await createInvestment(otro, { name: 'Ajena', invested_cents: 100 });
    expect((await api('DELETE', `/api/inversiones/${ajena.id}`)).statusCode).toBe(404);
    expect((await api('POST', `/api/inversiones/${ajena.id}/movimientos`, { type: 'valor', amount_cents: 5 })).statusCode).toBe(404);
    await cleanPhones(['51999000942']);
  });
});

describe('WhatsApp', () => {
  it('crear, actualizar valor, aportar preguntando la cuenta y resumen', async () => {
    let r = await say(app, TEL, { text: '/inversiones' }); expect(r.text).toContain('no tienes ninguna');
    r = await say(app, TEL, { text: 'tengo un fondo mutuo de 5000' }); expect(r.text).toContain('No moví ninguna cuenta');
    r = await say(app, TEL, { text: 'el fondo vale 5,100' }); expect(r.text).toContain('+S/. 100.00'); expect(r.text).toContain('+2 %');
    r = await say(app, TEL, { text: 'aporté 200 al fondo' }); expect(r.text).toContain('¿De qué cuenta salió?'); expect(await saldo()).toBe(200000);
    const op = r.options.find((o) => o.title === 'Débito BCP')!;
    r = await say(app, TEL, { button_id: op.id, button_title: op.title }); expect(r.text).toContain('salió de *Débito BCP*'); expect(await saldo()).toBe(180000);
    r = await say(app, TEL, { button_id: op.id, button_title: op.title }); expect(await saldo()).toBe(180000);
    r = await say(app, TEL, { text: 'retiré 100 del fondo' }); expect(r.text).toContain('¿A qué cuenta entró?');
    r = await say(app, TEL, { text: 'mis inversiones' }); expect(r.text).toContain('Inversiones: S/. 5,300.00');
  });
  it('no se roba frases que no son de inversiones', async () => {
    await createInvestment(u, { name: 'Fondo mutuo', kind: 'fondo', invested_cents: 1000 });
    expect((await say(app, TEL, { text: 'tengo una moto de 6000' })).text).toContain('como activo');
    expect((await say(app, TEL, { text: 'puse 50 en gasolina' })).text).not.toContain('De qué cuenta salió');
    await say(app, TEL, { text: 'café 12' }); expect((await portafolio(db, u)).items).toHaveLength(1);
  });
});

it('avisos: día de aporte y "¿cuánto vale hoy?" el día 1, una vez cada uno', async () => {
  const hoy = todayYmd(new Date(), u.timezone); const mes = addMonths(hoy.slice(0, 7), 2);
  await createInvestment(u, { name: 'Fondo', kind: 'fondo', invested_cents: 1000, monthly_cents: 20000, monthly_day: 31 });
  const correr = async (dia: string) => { const now = atTime(dia, '10:05', u.timezone); await generateForUser({ db, user: u, prefs: await getPrefs(db, u.id), now, tz: u.timezone, today: dia }); };
  const n = async () => (await db.query(`select payload->>'title' as t from notifications where user_id = $1 and kind = 'inversion' order by due_at`, [u.id])).rows.map((r) => r.t);
  await correr(`${mes}-01`); await correr(`${mes}-01`); expect(await n()).toEqual(['¿Cuánto valen hoy tus inversiones?']);
  const fin = new Date(Date.UTC(Number(mes.slice(0, 4)), Number(mes.slice(5)), 0)).getUTCDate();
  await correr(`${mes}-${fin}`); expect(await n()).toHaveLength(2); expect((await n())[1]).toContain('S/. 200.00');
});
