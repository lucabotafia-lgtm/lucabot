import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { closePool } from '@lucabot/core';
import { makeApp, reseed, login, auth, BRANDON } from './helpers.js';

let app: FastifyInstance;
let session: string;
let H: Record<string, string>;

beforeAll(async () => {
  await reseed();
  app = await makeApp();
  session = await login(app, BRANDON);
  H = auth(session);
});
afterAll(async () => {
  await app.close();
  await closePool();
});

describe('salud y auth', () => {
  it('GET /health', async () => {
    const r = await app.inject({ method: 'GET', url: '/health' });
    expect(r.statusCode).toBe(200);
    expect(r.json().ok).toBe(true);
  });
  it('sin sesión → 401 con error en español', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/home' });
    expect(r.statusCode).toBe(401);
    expect(r.json().error.code).toBe('unauthorized');
  });
  it('/auth/me y /auth/logout', async () => {
    const me = await app.inject({ method: 'GET', url: '/auth/me', headers: H });
    expect(me.json()).toMatchObject({ name: 'Brandon', phone: BRANDON, currency: 'PEN', timezone: 'America/Lima' });
    const s2 = await login(app, BRANDON);
    const out = await app.inject({ method: 'POST', url: '/auth/logout', headers: auth(s2) });
    expect(out.statusCode).toBe(200);
    const again = await app.inject({ method: 'GET', url: '/auth/me', headers: auth(s2) });
    expect(again.statusCode).toBe(401);
  });
  it('/auth/link/:token canjea una sola vez', async () => {
    const { createLoginToken, getPool, findUserByPhone } = await import('@lucabot/core');
    const u = await findUserByPhone(getPool(), BRANDON);
    const token = await createLoginToken(getPool(), u!.id);
    const r1 = await app.inject({ method: 'GET', url: `/auth/link/${token}` });
    expect(r1.statusCode).toBe(200);
    expect(r1.json().user.name).toBe('Brandon');
    expect(r1.json().session.length).toBeGreaterThan(40);
    const r2 = await app.inject({ method: 'GET', url: `/auth/link/${token}` });
    expect(r2.statusCode).toBe(401);
  });
  it('/auth/dev rechaza teléfonos fuera de la beta', async () => {
    const r = await app.inject({ method: 'POST', url: '/auth/dev', payload: { phone: '51900000000' } });
    expect(r.statusCode).toBe(401);
  });
});

describe('/api/home', () => {
  it('devuelve la forma del contrato', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/home', headers: H });
    expect(r.statusCode).toBe(200);
    const h = r.json();
    expect(h.user.name).toBe('Brandon');
    expect(['manana', 'tarde', 'noche']).toContain(h.greeting.period);
    expect(h.month.days_left).toBe(h.month.days_in_month - h.month.day + 1);
    expect(typeof h.month.libre_cents).toBe('number');
    const fl = (await app.inject({ method: 'GET', url: '/api/flow?period=mes', headers: H })).json();
    expect(h.month.saving_cents).toBe(fl.totals.saving_cents); // el Home y Flujo dicen lo mismo
    expect(h.month.libre_per_day_cents).toBe(Math.floor(h.month.libre_cents / h.month.days_left));
    expect(h.month.curve.length).toBe(h.month.day);
    expect(h.month.curve[h.month.curve.length - 1].libre_cents).toBe(h.month.libre_cents);
    expect(h.month.curve_forecast[0].day).toBe(h.month.day);
    expect(h.month.curve_forecast[h.month.curve_forecast.length - 1].day).toBe(h.month.days_in_month);
    expect(['verde', 'amarillo', 'rojo']).toContain(h.month.status.color);
    expect(h.month.status.detail).toMatch(/presupuesto · (a este ritmo te (sobran|faltan)|llevas) /);
    expect(h.today.week.length).toBe(7);
    expect(h.today.week.filter((w: { is_today: boolean }) => w.is_today).length).toBe(1);
    expect(h.pending).toMatchObject({ por_confirmar: 1, por_clasificar: 1, total: 2 });
    expect(h.money.total_cents).toBe(h.money.disponible_cents + h.money.ahorrado_cents);
    expect(h.money.ahorrado_cents).toBe(270000);
    expect(h.commitments.length).toBeLessThanOrEqual(8);
    expect(h.commitments_total).toBeGreaterThanOrEqual(2); // Netflix, Spotify y cuotas van a la tarjeta
    expect(h.card_charges.count + h.commitments_total).toBeGreaterThanOrEqual(3);
    expect(h.month.income_cents).toBe(0); // el sueldo cayó el 30 del mes pasado
  });
});

describe('/api/transactions', () => {
  let created: string;
  it('lista del mes con total, filtros y paginación', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/transactions?period=mes&limit=10', headers: H });
    expect(r.statusCode).toBe(200);
    const j = r.json();
    expect(j.items.length).toBe(10);
    expect(j.count).toBeGreaterThan(10);
    expect(j.next_cursor).toBeTruthy();
    const r2 = await app.inject({ method: 'GET', url: `/api/transactions?period=mes&limit=10&cursor=${j.next_cursor}`, headers: H });
    expect(r2.json().items[0].id).not.toBe(j.items[0].id);
    const g = await app.inject({ method: 'GET', url: '/api/transactions?period=mes&type=gasto&status=confirmada', headers: H });
    expect(g.json().items.every((t: { type: string }) => t.type === 'gasto')).toBe(true);
    expect(g.json().total_cents).toBeLessThan(0);
    const q = await app.inject({ method: 'GET', url: '/api/transactions?q=uber', headers: H });
    expect(q.json().items.every((t: { merchant: string }) => /uber/i.test(t.merchant))).toBe(true);
    const pc = await app.inject({ method: 'GET', url: '/api/transactions?status=por_confirmar', headers: H });
    expect(pc.json().count).toBe(1);
  });
  it('POST / PATCH / DELETE', async () => {
    const accs = (await app.inject({ method: 'GET', url: '/api/accounts', headers: H })).json().items;
    const yape = accs.find((a: { name: string }) => a.name === 'Yape');
    const before = yape.balance_cents;
    const r = await app.inject({ method: 'POST', url: '/api/transactions', headers: H, payload: { type: 'gasto', amount_cents: 1500, account_id: yape.id, merchant: 'Prueba API' } });
    expect(r.statusCode).toBe(201);
    const tx = r.json();
    created = tx.id;
    expect(tx.status).toBe('por_clasificar'); // sin categoría
    expect(tx.account.name).toBe('Yape');
    const cats = (await app.inject({ method: 'GET', url: '/api/categories?kind=gasto', headers: H })).json().items;
    const comida = cats.find((c: { name: string }) => c.name === 'Comida');
    expect(comida.children.length).toBe(5);
    const p = await app.inject({ method: 'PATCH', url: `/api/transactions/${created}`, headers: H, payload: { category_id: comida.children[0].id, amount_cents: 1800 } });
    expect(p.statusCode).toBe(200);
    expect(p.json().status).toBe('confirmada');
    expect(p.json().category.parent_name).toBe('Comida');
    expect(p.json().amount_cents).toBe(1800);
    const accs2 = (await app.inject({ method: 'GET', url: '/api/accounts', headers: H })).json().items;
    expect(accs2.find((a: { name: string }) => a.name === 'Yape').balance_cents).toBe(before - 1800);
    const d = await app.inject({ method: 'DELETE', url: `/api/transactions/${created}`, headers: H });
    expect(d.statusCode).toBe(200);
    const nf = await app.inject({ method: 'DELETE', url: `/api/transactions/${created}`, headers: H });
    expect(nf.statusCode).toBe(404);
  });
  it('valida el cuerpo', async () => {
    const r = await app.inject({ method: 'POST', url: '/api/transactions', headers: H, payload: { type: 'gasto', amount_cents: -5 } });
    expect(r.statusCode).toBe(400);
    expect(r.json().error.code).toBe('validation');
  });
  it('confirm-all confirma las por_confirmar', async () => {
    const r = await app.inject({ method: 'POST', url: '/api/transactions/confirm-all', headers: H, payload: { status: 'por_confirmar' } });
    expect(r.json().confirmed).toBe(1);
    const h = (await app.inject({ method: 'GET', url: '/api/home', headers: H })).json();
    expect(h.pending.por_confirmar).toBe(0);
  });
});

describe('/api/flow y /api/budgets', () => {
  it('flujo del mes con series, curva, 50/30/20 y hormiga', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/flow?period=mes', headers: H });
    expect(r.statusCode).toBe(200);
    const f = r.json();
    expect(f.period).toBe('mes');
    expect(f.series.length).toBeGreaterThanOrEqual(28);
    expect(f.series.filter((s: { is_today?: boolean }) => s.is_today).length).toBe(1);
    expect(f.totals.expense_cents).toBeGreaterThan(0);
    expect(f.libre_curve.some((p: { forecast: boolean }) => p.forecast)).toBe(true);
    expect(f.by_category[0].pct).toBeGreaterThan(0);
    expect(f.by_category.find((c: { category: { name: string } }) => c.category.name === 'Vivienda').budget_cents).toBe(140000);
    expect(f.by_account.length).toBeGreaterThan(0);
    expect(f.rule_503020).toBeTruthy();
    expect(typeof f.hormiga.count).toBe('number');
    expect(f.status.title).toBeTruthy();
  });
  it('flujo de 7 días y de hoy', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/flow?period=7dias', headers: H });
    expect(r.json().series.length).toBe(7);
    const h = await app.inject({ method: 'GET', url: '/api/flow?period=hoy', headers: H });
    expect(h.json().series.length).toBe(1);
    expect(h.json().label).toBe('Hoy');
  });
  it('presupuestos del mes y PUT', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/budgets', headers: H });
    const b = r.json();
    expect(b.total_cents).toBe(262500);
    expect(b.items.length).toBe(8);
    const vivienda = b.items.find((i: { category: { name: string } }) => i.category.name === 'Vivienda');
    expect(vivienda.used_cents).toBe(140000);
    expect(vivienda.pct).toBe(100);
    expect(vivienda.color).toBe('verde'); // fijo pagado al 100 % es normal, no alarma
    expect(vivienda.message).toBe('Pagado ✓');
    const variable = b.items.find((i: { category: { is_fixed: boolean } }) => !i.category.is_fixed);
    expect(variable.message).toMatch(/^(Te quedan|Te pasaste por) S\/\. [\d,.]+(\.\d{2})?$/);
    const put = await app.inject({ method: 'PUT', url: '/api/budgets', headers: H, payload: { month: b.month, category_id: vivienda.category.id, limit_cents: 150000 } });
    expect(put.statusCode).toBe(200);
    const r2 = await app.inject({ method: 'GET', url: `/api/budgets?month=${b.month}`, headers: H });
    expect(r2.json().items.find((i: { category: { name: string } }) => i.category.name === 'Vivienda').limit_cents).toBe(150000);
    expect(r2.json().total_cents).toBe(272500);
  });
  it('compromisos, pagar uno, metas', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/commitments', headers: H });
    const items = r.json().items;
    expect(items.length).toBeGreaterThan(0);
    const spotify = items.find((c: { name: string; paid: boolean }) => c.name === 'Spotify' && !c.paid);
    const pay = await app.inject({ method: 'POST', url: `/api/commitments/${spotify.id}/pay`, headers: H, payload: { period: spotify.next_due.slice(0, 7) + '-01' } });
    expect(pay.statusCode).toBe(200);
    expect(pay.json().transaction_id).toBeTruthy();
    const g = await app.inject({ method: 'GET', url: '/api/goals', headers: H });
    expect(g.json().items[0].name).toBe('Viaje a Cusco');
  });
});

describe('ajustes de integración web (PEDIDO WEB)', () => {
  it('cuentas traen purpose y emoji; POST acepta purpose', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/accounts', headers: H });
    const efectivo = r.json().items.find((a: { type: string }) => a.type === 'efectivo');
    expect(efectivo).toMatchObject({ purpose: 'gastar', emoji: '💵', kind: 'gastar' });
    expect(typeof efectivo.bank).toBe('string');
    const post = await app.inject({ method: 'POST', url: '/api/accounts', headers: H, payload: { name: 'Plin', bank: 'Interbank', purpose: 'gastar', type: 'billetera' } });
    expect(post.statusCode).toBe(201);
    expect(post.json()).toMatchObject({ kind: 'gastar', purpose: 'gastar', emoji: '📱' });
  });
  it('metas traen next_date (día 1 del mes siguiente si hay aporte mensual)', async () => {
    const g = await app.inject({ method: 'GET', url: '/api/goals', headers: H });
    const cusco = g.json().items[0];
    expect(cusco.monthly_cents).toBeGreaterThan(0);
    expect(cusco.next_date).toMatch(/^\d{4}-\d{2}-01$/);
  });
  it('compromisos: cada item trae next_due, paid, account y category', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/commitments', headers: H });
    for (const c of r.json().items) {
      expect(c.next_due).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(typeof c.paid).toBe('boolean');
      expect('account' in c && 'category' in c).toBe(true);
    }
  });
  it('flow: income_by_type, day_timeline en hoy y saving_cents = transferencias a cuentas para guardar', async () => {
    const mes = (await app.inject({ method: 'GET', url: '/api/flow?period=mes', headers: H })).json();
    expect(Array.isArray(mes.income_by_type)).toBe(true);
    expect(mes.day_timeline).toBeUndefined();
    // la transferencia del seed a la cuenta de ahorro cuenta como ahorro, no como ingreso − gasto
    expect(mes.totals.saving_cents).toBeGreaterThanOrEqual(0);
    expect(mes.series.reduce((s: number, x: { saving_cents: number }) => s + x.saving_cents, 0)).toBe(mes.totals.saving_cents);
    const anio = (await app.inject({ method: 'GET', url: '/api/flow?period=anio', headers: H })).json();
    const sueldo = anio.income_by_type.find((i: { name: string }) => i.name === 'Sueldo');
    expect(sueldo).toMatchObject({ emoji: '💼' });
    expect(sueldo.amount_cents).toBeGreaterThan(0);
    const hoy = (await app.inject({ method: 'GET', url: '/api/flow?period=hoy', headers: H })).json();
    expect(Array.isArray(hoy.day_timeline)).toBe(true);
    for (const it of hoy.day_timeline) {
      expect(it.time).toMatch(/^\d{1,2}:\d{2}$/);
      expect(typeof it.label).toBe('string');
      expect(it.amount_cents).toBeGreaterThan(0);
    }
  });
  it('budgets: category.is_fixed y mensaje Pagado ✓ / Pendiente en fijos', async () => {
    const b = (await app.inject({ method: 'GET', url: '/api/budgets', headers: H })).json();
    const vivienda = b.items.find((i: { category: { name: string } }) => i.category.name === 'Vivienda');
    expect(vivienda.category.is_fixed).toBe(true);
    expect(vivienda.message).toMatch(/^(Pagado|Pendiente)/); // fijos: pagado o pendiente, nunca "Te quedan"
    const comida = b.items.find((i: { category: { name: string } }) => i.category.name === 'Comida');
    expect(comida.category.is_fixed).toBe(false);
    expect(comida.message).toMatch(/^Te (quedan|pasaste por) S\/\. /);
  });
  it('home: card_payment.name es el nombre de la tarjeta (sin "Pago")', async () => {
    const h = (await app.inject({ method: 'GET', url: '/api/home', headers: H })).json();
    if (h.pending.card_payment) expect(h.pending.card_payment.name).not.toMatch(/^Pago /);
  });
  it('por confirmar: fuera de las listas normales, se listan sin periodo, y confirm-all salta las que no tienen monto', async () => {
    const { getPool, findUserByPhone } = await import('@lucabot/core');
    const u = await findUserByPhone(getPool(), BRANDON);
    // una "por confirmar" sin monto, como las que deja un mensaje no entendido, con fecha de hace 40 días
    await getPool().query(
      `insert into transactions (user_id, type, amount_cents, currency, amount_home_cents, status, source, note, occurred_at) values ($1, 'gasto', 0, 'PEN', 0, 'por_confirmar', 'whatsapp_texto', 'xyz abc', now() - interval '40 days')`,
      [u!.id]
    );
    const normal = (await app.inject({ method: 'GET', url: '/api/transactions?period=todo', headers: H })).json();
    expect(normal.items.every((t: { status: string }) => t.status !== 'por_confirmar')).toBe(true);
    const pend = (await app.inject({ method: 'GET', url: '/api/transactions?period=hoy&status=por_confirmar', headers: H })).json();
    expect(pend.items.some((t: { note: string | null; amount_cents: number }) => t.note === 'xyz abc' && t.amount_cents === 0)).toBe(true);
    const all = await app.inject({ method: 'POST', url: '/api/transactions/confirm-all', headers: H, payload: { status: 'por_confirmar' } });
    expect(all.statusCode).toBe(200);
    const despues = (await app.inject({ method: 'GET', url: '/api/transactions?status=por_confirmar', headers: H })).json();
    expect(despues.items.length).toBe(1);
    expect(despues.items[0].amount_cents).toBe(0);
    // se confirma dándole monto y categoría
    const patch = await app.inject({ method: 'PATCH', url: `/api/transactions/${despues.items[0].id}`, headers: H, payload: { amount_cents: 1500, category_id: '00000000-0000-0000-0000-000000000121', status: 'confirmada' } });
    expect(patch.statusCode).toBe(200);
    expect(patch.json().status).toBe('confirmada');
  });
  it('occurred_at sin zona se interpreta en la zona del usuario (America/Lima = UTC−5)', async () => {
    const r = await app.inject({ method: 'POST', url: '/api/transactions', headers: H, payload: { type: 'gasto', amount_cents: 500, merchant: 'prueba tz', occurred_at: '2026-04-15T10:00:00' } });
    expect(r.statusCode).toBe(201);
    expect(r.json().occurred_at).toBe('2026-04-15T15:00:00.000Z');
    const z = await app.inject({ method: 'PATCH', url: `/api/transactions/${r.json().id}`, headers: H, payload: { occurred_at: '2026-04-15T10:00:00Z' } });
    expect(z.json().occurred_at).toBe('2026-04-15T10:00:00.000Z');
    await app.inject({ method: 'DELETE', url: `/api/transactions/${r.json().id}`, headers: H });
  });

});

describe('revisión v0.1.1 (API)', () => {
  it('un usuario no puede transferir a la cuenta de otro ni usar sus cuentas en compromisos o metas', async () => {
    const sB = await login(app, '51999000002');
    const accsA = (await app.inject({ method: 'GET', url: '/api/accounts', headers: H })).json().items;
    const accsB = (await app.inject({ method: 'GET', url: '/api/accounts', headers: auth(sB) })).json().items;
    const ahorroA = accsA.find((a: { name: string }) => a.name === 'Ahorro BCP');
    const yapeB = accsB.find((a: { name: string }) => a.name === 'Yape');
    const before = ahorroA.balance_cents;
    const r = await app.inject({ method: 'POST', url: '/api/transactions', headers: auth(sB), payload: { type: 'transferencia', amount_cents: 5000, account_id: yapeB.id, to_account_id: ahorroA.id } });
    expect(r.statusCode).toBe(400);
    expect(r.json().error.message).toBe('La cuenta de destino no existe');
    const after = (await app.inject({ method: 'GET', url: '/api/accounts', headers: H })).json().items.find((a: { name: string }) => a.name === 'Ahorro BCP').balance_cents;
    expect(after).toBe(before);
    const c = await app.inject({ method: 'POST', url: '/api/commitments', headers: auth(sB), payload: { name: 'X', amount_cents: 100, frequency: 'mensual', due_day: 1, account_id: ahorroA.id } });
    expect(c.statusCode).toBe(400);
    const g = await app.inject({ method: 'POST', url: '/api/goals', headers: auth(sB), payload: { name: 'X', target_cents: 100, account_id: ahorroA.id } });
    expect(g.statusCode).toBe(400);
    const p = await app.inject({ method: 'PATCH', url: '/api/transactions/' + (await app.inject({ method: 'GET', url: '/api/transactions?limit=1', headers: auth(sB) })).json().items[0].id, headers: auth(sB), payload: { to_account_id: ahorroA.id } });
    expect(p.statusCode).toBe(400);
  });
  it('/api/home: libre_used_color, income_total_cents, compromisos pendientes primero y montos al céntimo', async () => {
    const h = (await app.inject({ method: 'GET', url: '/api/home', headers: H })).json();
    expect(['verde', 'amarillo', 'rojo']).toContain(h.month.libre_used_color);
    expect(typeof h.month.income_total_cents).toBe('number');
    expect(h.month.libre_per_day_cents).toBe(Math.floor(h.month.libre_cents / h.month.days_left));
    expect(Number.isInteger(h.today.goal_cents)).toBe(true);
    const paidIdx = h.commitments.findIndex((c: { paid: boolean }) => c.paid);
    const pendingAfterPaid = paidIdx >= 0 && h.commitments.slice(paidIdx).some((c: { paid: boolean }) => !c.paid);
    expect(pendingAfterPaid).toBe(false);
  });
  it('/health solo devuelve ok y version', async () => {
    const r = await app.inject({ method: 'GET', url: '/health' });
    expect(Object.keys(r.json()).sort()).toEqual(['ok', 'version']);
  });
  it('en producción con meta se exige WA_APP_SECRET y un verify token propio', async () => {
    const { loadEnv } = await import('../src/env.js');
    expect(() => loadEnv({ NODE_ENV: 'production', WA_TRANSPORT: 'meta', WA_PHONE_NUMBER_ID: '1', WA_ACCESS_TOKEN: 't', WA_APP_SECRET: '' })).toThrow(/WA_APP_SECRET/);
    expect(() => loadEnv({ NODE_ENV: 'production', WA_TRANSPORT: 'meta', WA_PHONE_NUMBER_ID: '1', WA_ACCESS_TOKEN: 't', WA_APP_SECRET: 'x', WA_VERIFY_TOKEN: 'lucabot-verifica-2026' })).toThrow(/WA_VERIFY_TOKEN/);
    expect(loadEnv({ NODE_ENV: 'production', WA_TRANSPORT: 'meta', WA_PHONE_NUMBER_ID: '1', WA_ACCESS_TOKEN: 't', WA_APP_SECRET: 'x', WA_VERIFY_TOKEN: 'otro' }).isProd).toBe(true);
  });
  it('/api/flow: income_cents real e income_total_cents', async () => {
    const f = (await app.inject({ method: 'GET', url: '/api/flow?period=mes', headers: H })).json();
    expect(f.totals.income_total_cents).toBeGreaterThanOrEqual(f.totals.income_cents);
  });
});
