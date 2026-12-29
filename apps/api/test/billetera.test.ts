// Mi billetera (v0.10): agrupar por tarjeta, principal, dólares y CTS aparte, captura del banco y "con la 1234".
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { getPool, createUser, createAccount, listAccounts, monthSummary, patrimonio, updateUser, createTx, listCategories, budgetTotalForMonth, type UserRow } from '@lucabot/core';
import { makeApp, say, cleanPhones } from './helpers.js';
import { guardarPresupuesto } from '../src/modules/onboarding.js';
import type { GeminiClient } from '../src/bot/gemini.js';
import type { LecturaCuentas, Understanding } from '../src/bot/understanding.js';
import { parseByRules } from '../src/bot/rules-parser.js';

const TEL = '51999000931';
let app: FastifyInstance; let u: UserRow;
let lectura: LecturaCuentas | null = null; let intent: Understanding = { intent: 'cuentas', items: [], source: 'gemini' };
const gemini: GeminiClient = {
  async understand(input, ctx) { return input.image ? intent : parseByRules(input.text!, ctx.accounts, []); },
  async readAccounts() { return lectura; }
};
const BBVA: LecturaCuentas = { bank: 'BBVA', accounts: [
  { name: 'Cuenta Sueldo', last4: '2185', currency: 'PEN', balance: 1450, type: 'debito' }, { name: 'Independencia', last4: '3498', currency: 'PEN', balance: 120.5, type: 'debito' },
  { name: 'Independencia dólares', last4: '3360', currency: 'USD', balance: 100, type: 'debito' }, { name: 'CTS', last4: '2380', currency: 'PEN', balance: 500, type: 'cts' }, { name: 'CTS', last4: '9700', currency: 'PEN', balance: 300, type: 'cts' }
] };
const db = getPool();
const cuentas = () => listAccounts(db, u.id);
let cookie = '';
const api = (method: 'GET' | 'POST' | 'PATCH', url: string, payload?: object) => app.inject({ method, url, payload, headers: { authorization: `Bearer ${cookie}` } });

beforeAll(async () => {
  app = await makeApp({ gemini });
});
afterAll(async () => { await cleanPhones([TEL]); await app.close(); });
beforeEach(async () => {
  await cleanPhones([TEL]);
  u = await createUser(db, { phone: TEL, name: 'Prueba' });
  await updateUser(db, u.id, { onboarded_at: new Date().toISOString() } as never);
  lectura = BBVA; intent = { intent: 'cuentas', items: [], source: 'gemini' };
  const r = await app.inject({ method: 'POST', url: '/auth/dev', payload: { phone: TEL } });
  cookie = r.json().session;
});

const foto = () => say(app, TEL, { image_base64: Buffer.alloc(300, 1).toString('base64'), mime: 'image/png' });

describe('sumas', () => {
  it('dólares y CTS no suman a Disponible ni Ahorrado; en Patrimonio sí', async () => {
    await createAccount(db, u.id, { name: 'BBVA 3498', bank: 'BBVA', type: 'debito', kind: 'gastar', opening_balance_cents: 100000 });
    await createAccount(db, u.id, { name: 'Dólares', bank: 'BBVA', type: 'debito', kind: 'gastar', currency: 'USD', opening_balance_cents: 10000 });
    await createAccount(db, u.id, { name: 'CTS', bank: 'BBVA', type: 'ahorro', kind: 'guardar', opening_balance_cents: 50000, is_cts: true });
    const s = await monthSummary(db, u);
    expect(s.money.disponible_cents).toBe(100000); expect(s.money.ahorrado_cents).toBe(0);
    expect((await patrimonio(db, u)).assets_cents).toBe(100000 + 37500 + 50000);
  });
  it('un gasto en soles baja la cuenta en dólares al cambio', async () => {
    const d = await createAccount(db, u.id, { name: 'Dólares', bank: 'BBVA', type: 'debito', kind: 'gastar', currency: 'USD', opening_balance_cents: 10000 });
    await createTx(db, u.id, { type: 'gasto', amount_cents: 3750, account_id: d.id, status: 'confirmada', source: 'web' } as never);
    expect((await cuentas())[0].balance_cents).toBe(9000);
  });
  it('solo una principal por banco, y es la que responde a "bbva"', async () => {
    const a = await createAccount(db, u.id, { name: 'Sueldo', bank: 'BBVA', type: 'debito', kind: 'gastar', is_main: true });
    const b = await createAccount(db, u.id, { name: 'Independencia', bank: 'BBVA', type: 'debito', kind: 'gastar', is_main: true });
    const c = await createAccount(db, u.id, { name: 'Débito BCP', bank: 'BCP', type: 'debito', kind: 'gastar', is_main: true });
    const m = (await cuentas()).filter((x) => x.is_main).map((x) => x.id);
    expect(m.sort()).toEqual([b.id, c.id].sort()); expect(m).not.toContain(a.id);
    const r = await say(app, TEL, { text: 'café 12 con bbva' });
    expect(r.text).toContain('Independencia');
  });
});

describe('decisiones aprobadas', () => {
  it('el interés de la tarjeta entra a Patrimonio recién después de la fecha de pago', async () => {
    const c = await createAccount(db, u.id, { name: 'BBVA Black', bank: 'BBVA', type: 'credito', kind: 'gastar', credit_cut_day: 10, credit_pay_day: 20 });
    await createTx(db, u.id, { type: 'gasto', amount_cents: 100000, account_id: c.id, status: 'confirmada', source: 'web', occurred_at: new Date('2026-11-05T15:00:00Z') } as never);
    const interes = async (d: string) => (await patrimonio(db, u, new Date(d))).liabilities.filter((l) => l.key.startsWith('card-int:')).length;
    expect(await interes('2026-11-15T15:00:00Z')).toBe(0); expect(await interes('2026-11-25T15:00:00Z')).toBe(1);
  });
  it('el 50/30/20 guardado rige también el mes siguiente', async () => {
    const cat = (await listCategories(db, u.id, 'gasto'))[0];
    await guardarPresupuesto(db, u, [{ category_id: cat.id, limit_cents: 50000 }]);
    expect(await budgetTotalForMonth(db, u.id, '2027-06')).toBe(50000);
  });
  it('"saldo black 500" es lo que debes', async () => {
    await createAccount(db, u.id, { name: 'BBVA Black', bank: 'BBVA', type: 'credito', kind: 'gastar' });
    expect((await say(app, TEL, { text: 'saldo black 500' })).text).toContain('ahora debes S/. 500.00');
    expect((await cuentas())[0].balance_cents).toBe(-50000);
  });
});

describe('WhatsApp', () => {
  beforeEach(async () => {
    await createAccount(db, u.id, { name: 'Independencia', bank: 'BBVA', type: 'debito', kind: 'gastar', opening_balance_cents: 12000, last4: '3498', is_main: true });
    await createAccount(db, u.id, { name: 'Sueldo', bank: 'BBVA', type: 'debito', kind: 'gastar', opening_balance_cents: 145000, last4: '2185' });
    await createAccount(db, u.id, { name: 'BBVA Black', bank: 'BBVA', type: 'credito', kind: 'gastar', opening_balance_cents: -57900, credit_limit_cents: 500000, last4: '4909' });
  });
  it('"mi billetera" agrupa por tarjeta', async () => {
    const r = await say(app, TEL, { text: 'mi billetera' });
    expect(r.text).toContain('BBVA débito ·3498: S/. 1,570.00 (2 cuentas)'); expect(r.text).toContain('debes S/. 579.00');
    expect(r.options.map((o) => o.title)).toEqual(['Ver una tarjeta', '+ Agregar']);
  });
  it('"bbva débito" y "black" abren su detalle; un gasto no', async () => {
    expect((await say(app, TEL, { text: 'bbva débito' })).text).toContain('⭐ Independencia');
    expect((await say(app, TEL, { text: 'black' })).text).toContain('te quedan S/. 4,421.00');
    expect((await say(app, TEL, { text: 'café 12 con black' })).text).toContain('Black');
  });
  it('"café 12 con la 1234": se anota por 12 y ofrece agregarla', async () => {
    const r = await say(app, TEL, { text: 'café 12 con la 1234' });
    expect(r.text).toContain('No tengo una cuenta que termine en *1234*');
    const s = await say(app, TEL, { button_id: r.options[0].id, button_title: r.options[0].title });
    expect(s.text).toContain('BBVA 1234');
    const tx = (await db.query('select amount_cents, account_id from transactions where user_id = $1', [u.id])).rows;
    expect(tx).toHaveLength(1); expect(Number(tx[0].amount_cents)).toBe(1200);
    expect(tx[0].account_id).toBe((await cuentas()).find((a) => a.last4 === '1234')!.id);
  });
});

describe('charla corta', () => {
  it('saludos, risas y gracias se contestan y no crean movimientos', async () => {
    await createAccount(db, u.id, { name: 'Efectivo', type: 'efectivo', kind: 'gastar' });
    for (const t of ['Holis', 'Xd', 'Lucaboooottt', 'Responde', 'jajaja', 'gracias', 'holaaa']) expect((await say(app, TEL, { text: t })).text, t).not.toMatch(/No entendí|monto/);
    expect((await db.query('select 1 from transactions where user_id = $1', [u.id])).rowCount).toBe(0);
    expect((await say(app, TEL, { text: 'holis café 12' })).text).toContain('12');
  });
});

describe('secciones y chanchito', () => {
  it('ahorro dentro de su banco sin sumar, aparte si no hay débito, y el orden de secciones', async () => {
    const mk = (x: object) => createAccount(db, u.id, x as never);
    await mk({ name: 'Efectivo', type: 'efectivo', kind: 'gastar', opening_balance_cents: 5000 });
    await mk({ name: 'Ahorro Caja', bank: 'Caja Arequipa', type: 'ahorro', kind: 'guardar', opening_balance_cents: 300000 });
    await mk({ name: 'BBVA Black', bank: 'BBVA', type: 'credito', kind: 'gastar', opening_balance_cents: -57900, credit_limit_cents: 500000 });
    await mk({ name: 'BBVA Ahorro', bank: 'BBVA', type: 'ahorro', kind: 'guardar', opening_balance_cents: 20000 });
    const d = await mk({ name: 'Débito BBVA', bank: 'BBVA', type: 'debito', kind: 'gastar', opening_balance_cents: 100000 });
    let b = (await api('GET', '/api/billetera')).json();
    expect(b.cards.map((c: { kind: string }) => c.kind)).toEqual(['debito', 'credito', 'ahorro', 'efectivo']);
    expect(b.cards[0]).toMatchObject({ title: 'BBVA débito', balance_cents: 100000, savings_cents: 20000 });
    expect(b).toMatchObject({ disponible_cents: 105000, ahorrado_cents: 320000, credit_available_cents: 442100 });
    const r = await api('POST', `/api/cuentas/${d.id}/chanchito`, { name: 'Chanchito', amount_cents: 30000 });
    expect(r.statusCode).toBe(201);
    b = (await api('GET', '/api/billetera')).json();
    expect(b).toMatchObject({ disponible_cents: 75000, ahorrado_cents: 350000 }); expect(b.cards[0]).toMatchObject({ balance_cents: 70000, savings_cents: 50000 });
    expect((await api('POST', `/api/cuentas/${d.id}/chanchito`, { name: 'Otro', amount_cents: 70001 })).statusCode).toBe(400);
    expect((await api('PATCH', `/api/cuentas/${d.id}`, { is_active: false })).statusCode).toBe(400);
    expect((await api('PATCH', `/api/cuentas/${r.json().id}`, { is_active: false })).statusCode).toBe(400);
    expect((await say(app, TEL, { text: 'café 12 con bbva' })).text).toContain('Débito BBVA');
    await say(app, TEL, { text: 'pasé 50 a chanchito' });
    expect((await cuentas()).find((a) => a.pocket_of)!.balance_cents).toBe(35000);
    const w = await say(app, TEL, { text: 'mi billetera' });
    expect(w.text.indexOf('*Débito*')).toBeLessThan(w.text.indexOf('*Crédito*')); expect(w.text).toContain('Crédito disponible: S/. 4,421.00'); expect(w.text.trim().split('\n').pop()).toContain('Efectivo');
  });
  it('si pidió que pregunte antes de mover plata, basta con "ok"', async () => {
    await createAccount(db, u.id, { name: 'Débito BBVA', bank: 'BBVA', type: 'debito', kind: 'gastar', opening_balance_cents: 100000 });
    await createAccount(db, u.id, { name: 'Ahorro', type: 'ahorro', kind: 'guardar' });
    await say(app, TEL, { text: 'no me preguntes para registrar gastos, pero sí para mover plata' });
    const r = await say(app, TEL, { text: 'pasé 500 a ahorro' });
    expect(r.text).toContain('*S/. 500.00*: sale de *Débito BBVA* y va a *Ahorro*'); expect((await cuentas()).find((a) => a.name === 'Ahorro')!.balance_cents).toBe(0);
    await say(app, TEL, { text: 'ok' });
    expect((await cuentas()).find((a) => a.name === 'Ahorro')!.balance_cents).toBe(50000);
  });
});

describe('captura del banco', () => {
  it('foto de cuentas: propone, no guarda hasta confirmar, y empareja por los 4 números', async () => {
    const a = await createAccount(db, u.id, { name: 'Sueldo CCECC', bank: 'BBVA', type: 'debito', kind: 'gastar', opening_balance_cents: 100, last4: '2185' });
    const f = await foto();
    expect(await cuentas()).toHaveLength(1);
    const last = f;
    expect(last.text).toContain('Leí 5 cuentas de BBVA'); expect(last.text).toContain('ya la tenías');
    await say(app, TEL, { button_id: last.options[1].id, button_title: 'Corregir' });
    const r2 = await say(app, TEL, { text: '2 350' });
    expect(r2.text).toContain('2. Independencia ·3498: S/. 350.00');
    const ok = await say(app, TEL, { button_id: r2.options[0].id, button_title: r2.options[0].title });
    expect(ok.text).toContain('1 con saldo al día y 4 nuevas');
    const xs = await cuentas();
    expect(xs).toHaveLength(5); expect(xs.find((x) => x.id === a.id)!.balance_cents).toBe(145000);
    expect(xs.filter((x) => x.is_cts)).toHaveLength(2); expect(xs.find((x) => x.last4 === '3498')!.balance_cents).toBe(35000);
    expect((await monthSummary(db, u)).money.disponible_cents).toBe(180000);
    // repetir la misma captura no duplica
    const l2 = await foto();
    await say(app, TEL, { button_id: l2.options[0].id, button_title: 'Guardar' });
    expect(await cuentas()).toHaveLength(5);
  });
  it('web: leer no guarda, guardar sí', async () => {
    await createAccount(db, u.id, { name: 'Débito BBVA', bank: 'BBVA', type: 'debito', kind: 'gastar', opening_balance_cents: 100 });
    const l = await api('POST', '/api/billetera/leer', { data: 'x'.repeat(200), mime: 'image/jpeg' });
    expect(l.statusCode).toBe(200); expect(await cuentas()).toHaveLength(1);
    expect(l.json().items[0].account_id).toBeTruthy(); expect(l.json().items[1].account_id).toBeNull();
    const g = await api('POST', '/api/billetera/guardar', l.json());
    expect(g.json()).toMatchObject({ created: 4, updated: 1 });
    const b = (await api('GET', '/api/billetera')).json();
    expect(b.cards).toHaveLength(1); expect(b.cards[0]).toMatchObject({ title: 'BBVA débito', usd_cents: 10000, cts_cents: 80000, needs_main: true });
    lectura = null;
    expect((await api('POST', '/api/billetera/leer', { data: 'x'.repeat(200), mime: 'image/jpeg' })).statusCode).toBe(400);
  });
  it('la principal no puede ser dólares, CTS ni crédito', async () => {
    const d = await createAccount(db, u.id, { name: 'Dólares', bank: 'BBVA', type: 'debito', kind: 'gastar', currency: 'USD' });
    expect((await api('PATCH', `/api/cuentas/${d.id}`, { is_main: true })).statusCode).toBe(400);
  });
});
