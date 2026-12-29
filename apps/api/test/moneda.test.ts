// Moneda principal (v0.13): entrada y salida en la moneda de cada persona, sin tocar a quien usa soles.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { getPool, createUser, createAccount, listAccounts, updateUser, entrada, salida, localePorTelefono, createInvestment, patrimonio, runHome, findUserById, formatMoney, listTx, PLANS } from '@lucabot/core';
import { makeApp, say, cleanPhones } from './helpers.js';
const MX = '5215500000961', CO = '573000000962', PE = '51999000963', US = '593990000964', SP = '51999000965';
let app: FastifyInstance; const db = getPool();
const mk = async (phone: string) => { const u = await createUser(db, { phone, name: 'Prueba' }); await updateUser(db, u.id, { onboarded_at: new Date().toISOString() } as never); return { u, s: (await app.inject({ method: 'POST', url: '/auth/dev', payload: { phone } })).json().session as string }; };
const api = (s: string, method: 'GET' | 'POST' | 'PATCH', url: string, payload?: object) => app.inject({ method, url, payload, headers: { authorization: `Bearer ${s}` } });
beforeAll(async () => { app = await makeApp({}); await cleanPhones([MX, CO, PE, US, SP]); });
afterAll(async () => { await cleanPhones([MX, CO, PE, US, SP]); await app.close(); });

describe('traducción', () => {
  const mx = { currency: 'MXN' }, us = { currency: 'USD' }, co = { currency: 'COP' }, pe = { currency: 'PEN' };
  it('entrada', () => {
    expect(entrada('café 50 pesos', mx)).toBe('café 50 soles'); expect(entrada('$50 café', mx)).toBe('s/ 50 café'); expect(entrada('US$ 20 netflix', mx)).toBe('US$ 20 netflix'); expect(entrada('netflix 20 dólares', mx)).toBe('netflix 20 dólares');
    expect(entrada('almuerzo 25 mil', co)).toBe('almuerzo 25000'); expect(entrada('almuerzo 25k pesos', co)).toBe('almuerzo 25000 soles'); expect(entrada('lunch $12', us)).toBe('lunch s/ 12'); expect(entrada('taxi 8 dólares', us)).toBe('taxi 8 soles');
    for (const t of ['$50.00 café', '25 mil', '20 dólares']) expect(entrada(t, pe)).toBe(t);
  });
  it('salida', () => {
    expect(salida('Gastaste S/. 1,200.00 (S/. 40.00 al día)', mx)).toBe('Gastaste $ 1,200.00 ($ 40.00 al día)'); expect(salida('son 20 soles', co)).toBe('son 20 pesos'); expect(salida('Pan de los soles', mx)).toBe('Pan de los soles');
    expect(salida('S/. 5.00', pe)).toBe('S/. 5.00'); expect(salida(PLANS[1].price_label, mx)).toBe(PLANS[1].price_label); // el precio de LucaBot está en soles
    expect(runHome(mx, () => formatMoney(120000, { compact: true }))).toBe('$ 1,200.00'); expect(formatMoney(120000, { compact: true })).toBe('S/. 1,200.00');
  });
  it('arranque según el número', () => { expect(localePorTelefono('5215512345678')).toEqual({ currency: 'MXN', timezone: 'America/Mexico_City' }); expect(localePorTelefono('593991234567').currency).toBe('USD'); expect(localePorTelefono('51999000777').currency).toBe('PEN'); expect(localePorTelefono('PE.123abc').currency).toBe('PEN'); });
});

it('México de punta a punta: registra, responde y muestra en pesos; un gasto en dólares usa su tipo de cambio', async () => {
  const { u, s } = await mk(MX); expect(u.currency).toBe('MXN');
  await createAccount(db, u.id, { name: 'Efectivo', type: 'efectivo', kind: 'gastar', opening_balance_cents: 100000 });
  let r = await say(app, MX, { text: 'café $50.00' }); expect(r.text).toContain('$ 50.00'); expect(r.text).not.toMatch(/S\/|soles|US\$/);
  r = await say(app, MX, { text: 'taxi 80 pesos' }); expect(r.text).toContain('$ 80.00');
  r = await say(app, MX, { text: 'netflix 10 dólares' }); const txs = (await listTx(db, u.id, u.timezone, { period: 'hoy' })).items;
  expect(txs.map((t) => [t.currency, t.amount_home_cents]).sort()).toEqual([['PEN', 5000], ['PEN', 8000], ['USD', 19900]]);
  expect((await listAccounts(db, u.id))[0].balance_cents).toBe(100000 - 5000 - 8000 - 19900);
  for (const t of ['/saldo', '/mes', '/menu', '/presupuesto', '/libre', '/reporte', '/patrimonio']) { r = await say(app, MX, { text: t }); expect(`${t}: ${r.text}`).not.toMatch(/S\/\.?|\bsoles\b/); }
  for (const url of ['/api/home', '/api/flow?period=mes', '/api/reportes/resumen', '/api/patrimonio', '/api/asesor/sugerencias']) { const x = await api(s, 'GET', url); expect(x.statusCode).toBe(200); expect(`${url} ${x.body.match(/.{20}S\/\..{20}/)?.[0] ?? ''}`).toBe(`${url} `); }
  await say(app, MX, { text: 'modo discreto' }); r = await say(app, MX, { text: '/saldo' }); expect(r.text).toContain('$ •••'); expect(r.text).not.toMatch(/\d{3}/);
});
it('Perú sigue igual y puede poner su tipo de cambio', async () => {
  const { u, s } = await mk(PE); await createAccount(db, u.id, { name: 'Yape', type: 'billetera', kind: 'gastar', opening_balance_cents: 10000 });
  expect((await say(app, PE, { text: 'café 12' })).text).toContain('S/. 12.00');
  await createInvestment(u, { name: 'ETF', currency: 'USD', invested_cents: 10000 });
  await say(app, PE, { text: 'el dólar está a 3.4' }); const f = (await findUserById(db, u.id))!; expect(f.fx_usd).toBe(3.4);
  expect((await runHome(f, () => patrimonio(db, f))).assets.find((a) => a.kind === 'inversion')!.amount_cents).toBe(34000);
  expect((await say(app, PE, { text: 'el dólar está a 340' })).text).toContain('se ve raro');
  expect((await api(s, 'PATCH', '/api/configuracion', { currency: 'MXN' })).statusCode).toBe(409); // ya tiene datos
});
it('cambiar de moneda antes de empezar, por web y por WhatsApp', async () => {
  const { u, s } = await mk(CO); await createAccount(db, u.id, { name: 'Efectivo', type: 'efectivo', kind: 'gastar' });
  const c = (await api(s, 'GET', '/api/configuracion')).json(); expect(c.user).toMatchObject({ currency: 'COP', fx_usd: 3400, currency_locked: false }); expect(c.currencies.map((x: { code: string }) => x.code)).toContain('EUR');
  expect((await api(s, 'PATCH', '/api/configuracion', { currency: 'EUR' })).json().user).toMatchObject({ currency: 'EUR', fx_usd: 0.94 }); expect((await api(s, 'PATCH', '/api/configuracion', { currency: 'XXX' })).statusCode).toBe(400);
  expect((await say(app, CO, { text: 'mi moneda es peso colombiano' })).text).toContain('Peso colombiano'); expect((await say(app, CO, { text: 'almuerzo 25 mil' })).text).toContain('$ 25,000.00');
  expect((await say(app, CO, { text: 'moneda euro' })).text).toContain('no convierte');
});
it('quien usa dólares: "$8" y "8 dólares" son su moneda principal', async () => {
  const { u } = await mk(US); expect(u.currency).toBe('USD'); await createAccount(db, u.id, { name: 'Efectivo', type: 'efectivo', kind: 'gastar' });
  await say(app, US, { text: 'taxi $8' }); expect((await say(app, US, { text: 'cena 15 dólares' })).text).toContain('US$ 15.00');
  expect((await listTx(db, u.id, u.timezone, { period: 'hoy' })).items.map((t) => [t.currency, t.amount_home_cents]).sort()).toEqual([['PEN', 1500], ['PEN', 800]]);
});

it('sin presupuesto no se regaña a nadie; con el presupuesto variable agotado sí se dice', async () => {
  const { u, s } = await mk(SP); const a = await createAccount(db, u.id, { name: 'Yape', type: 'billetera', kind: 'gastar', opening_balance_cents: 100000 });
  await say(app, u.phone!, { text: 'menú 15' });
  let h = (await api(s, 'GET', '/api/home')).json(); expect(h.today.has_goal).toBe(false); expect(h.month.status.title).toBe('Aún sin presupuesto'); expect(h.month.red_days).toEqual([]); expect(h.today.week.every((d: { color: unknown }) => d.color === null)).toBe(true);
  const cat = (await db.query("select id from categories where (user_id = $1 or user_id is null) and name = 'Comida' limit 1", [u.id])).rows[0].id;
  await api(s, 'PUT', '/api/budgets', { month: new Date(Date.now() - 5 * 3600e3).toISOString().slice(0, 7), category_id: cat, limit_cents: 1000 });
  await db.query("update transactions set occurred_at = occurred_at - interval '1 day' where user_id = $1", [u.id]);
  h = (await api(s, 'GET', '/api/home')).json(); expect(h.today.has_goal).toBe(true); expect(a.id).toBeTruthy();
  if (new Date().getUTCDate() > 2) expect((await say(app, u.phone!, { text: '/dia' })).text).toContain('Ya usaste todo tu presupuesto');
});
it('fuera del Perú el registro ofrece cuentas genéricas y el símbolo del sol no se traduce', async () => {
  const { s } = await mk('5215500000966'); const o = (await api(s, 'GET', '/api/onboarding')).json();
  expect(o.catalog.map((c: { name: string }) => c.name)).toEqual(['Tarjeta de débito', 'Billetera digital', 'Efectivo', 'Ahorro']); expect(JSON.stringify(o.perfiles)).not.toMatch(/Yape|BCP|bbva/);
  for (const p of o.perfiles) for (const k of p.cuentas) expect(o.catalog.some((c: { key: string }) => c.key === k), k).toBe(true);
  expect((await api(s, 'GET', '/api/configuracion')).json().currencies.find((c: { code: string }) => c.code === 'PEN').symbol).toBe('S/.\u00a0');
  await cleanPhones(['5215500000966']);
});
