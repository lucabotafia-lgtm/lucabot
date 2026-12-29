// Ronda de completitud · frente calendario: compromisos recurrentes con alcance (R7.3), suscripciones con estimado anual (R7.4),
// Próximos 30 días (R7.5), tarjetas con pago mínimo, interés y "siguiente ciclo" (R7.2), metas (gráfico y ritmo) y préstamos (reducción).
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import {
  closePool, getPool, createUser, deleteUserByPhone, createAccount, createTx, todayYmd, addDays, addMonths, atTime, monthOf, monthFirstDay,
  buildCardView, cardRates, minimumPayment, rolloverProjection, monthlyRateFromTea, cardCycleInfo, recurringEstimate, loanView, type Account, type CardTxRow
} from '@lucabot/core';
import { makeApp, login, auth } from './helpers.js';

const PHONE = '51900000781';
const CAT_SUSCRIP = '00000000-0000-0000-0000-000000000111';
const CAT_COMIDA = '00000000-0000-0000-0000-000000000102';
let app: FastifyInstance;
let H: Record<string, string>;
let uid: string;
let debito: Account, tarjeta: Account;
let today: string;
const db = () => getPool();

async function home() { return (await app.inject({ method: 'GET', url: '/api/home', headers: H })).json(); }
async function get(url: string) { const r = await app.inject({ method: 'GET', url, headers: H }); expect(r.statusCode, url + ' ' + r.body).toBe(200); return r.json(); }
async function send(method: 'POST' | 'PATCH' | 'DELETE', url: string, payload: unknown = {}) { const r = await app.inject({ method, url, headers: H, payload }); expect([200, 201], url + ' ' + r.body).toContain(r.statusCode); return r.json(); }

beforeAll(async () => {
  await db().query('delete from wa_messages where phone = $1', [PHONE]);
  await deleteUserByPhone(db(), PHONE);
  const u = await createUser(db(), { phone: PHONE, name: 'Cal', monthly_income_cents: 400000 });
  uid = u.id;
  await db().query('update users set pay_day = 30 where id = $1', [uid]);
  today = todayYmd(new Date(), u.timezone);
  debito = await createAccount(db(), uid, { name: 'Débito BCP', bank: 'BCP', kind: 'gastar', type: 'debito', opening_balance_cents: 300000, sort_order: 1 });
  tarjeta = await createAccount(db(), uid, { name: 'Crédito BBVA', bank: 'BBVA', kind: 'gastar', type: 'credito', opening_balance_cents: 0, credit_cut_day: 20, credit_pay_day: 5, credit_limit_cents: 500000, sort_order: 3 });
  app = await makeApp();
  H = auth(await login(app, PHONE));
});
afterAll(async () => {
  await app.close();
  await closePool();
});

describe('R7.3 · compromisos recurrentes con alcance', () => {
  let netflixId: string;
  const thisPeriod = () => monthFirstDay(monthOf(today));
  const nextPeriod = () => monthFirstDay(addMonths(monthOf(today), 1));
  const occOf = async (mes: string, id: string) => {
    const cal = await get(`/api/metas/calendario?mes=${mes}`);
    return cal.days.flatMap((d: { payments: { id: string; amount_cents: number }[] }) => d.payments).find((p: { id: string }) => p.id === id);
  };
  it('crear desde la web y "Solo este" cambia el monto de un solo periodo', async () => {
    const c = await send('POST', '/api/calendario/compromisos', { name: 'Netflix', emoji: '📺', amount_cents: 3000, category_id: CAT_SUSCRIP, account_id: debito.id, frequency: 'mensual', due_day: 15 });
    netflixId = c.id;
    const h0 = await home();
    const r = await send('PATCH', `/api/calendario/compromisos/${netflixId}`, { scope: 'solo_este', amount_cents: 3500 });
    expect(r.commitment.amount_cents).toBe(3000); // la base no cambia
    expect((await occOf(monthOf(today), netflixId))).toMatchObject({ amount_cents: 3500, overridden: true });
    expect((await occOf(addMonths(monthOf(today), 1), netflixId))).toMatchObject({ amount_cents: 3000 });
    const h1 = await home();
    expect(h1.month.libre_cents).toBe(h0.month.libre_cents - 500); // el Libre descuenta el monto del periodo
  });
  it('"Este y los siguientes" desde el mes que viene deja este mes como estaba', async () => {
    await send('PATCH', `/api/calendario/compromisos/${netflixId}`, { scope: 'siguientes', period: nextPeriod(), amount_cents: 4000 });
    expect((await occOf(monthOf(today), netflixId))).toMatchObject({ amount_cents: 3500 });
    expect((await occOf(addMonths(monthOf(today), 1), netflixId))).toMatchObject({ amount_cents: 4000 });
    expect((await get('/api/calendario/compromisos')).items.find((i: { id: string }) => i.id === netflixId).amount_cents).toBe(4000);
  });
  it('"Todos" borra las excepciones de monto', async () => {
    await send('PATCH', `/api/calendario/compromisos/${netflixId}`, { scope: 'todos', amount_cents: 4500, due_day: 17 });
    expect((await occOf(monthOf(today), netflixId))).toMatchObject({ amount_cents: 4500, due: `${monthOf(today)}-17` });
    expect((await occOf(addMonths(monthOf(today), 1), netflixId))).toMatchObject({ amount_cents: 4500 });
  });
  it('"Solo este" con fecha nueva pospone esa ocurrencia; validación de fecha', async () => {
    const r = await app.inject({ method: 'PATCH', url: `/api/calendario/compromisos/${netflixId}`, headers: H, payload: { scope: 'solo_este', until: addDays(today, -1) } });
    expect(r.statusCode).toBe(400);
    await send('PATCH', `/api/calendario/compromisos/${netflixId}`, { scope: 'solo_este', until: addDays(today, 3) });
    const cal = await get(`/api/metas/calendario?mes=${monthOf(addDays(today, 3))}`); // a fin de mes, la nueva fecha cae en el mes siguiente
    const occ = cal.days.flatMap((d: { payments: { id: string; due: string; postponed: boolean }[] }) => d.payments).find((p: { id: string; postponed: boolean }) => p.id === netflixId && p.postponed);
    expect(occ).toMatchObject({ due: addDays(today, 3), postponed: true });
  });
  it('pausar solo este mes lo salta; pausar desde ahora lo apaga hasta reanudar', async () => {
    const h0 = await home();
    await send('POST', `/api/calendario/compromisos/${netflixId}/pausar`, { scope: 'solo_este' });
    expect(await occOf(monthOf(today), netflixId)).toBeUndefined();
    expect(await occOf(addMonths(monthOf(today), 1), netflixId)).toBeDefined();
    expect((await home()).month.libre_cents).toBe(h0.month.libre_cents + 4500);
    const p = await send('POST', `/api/calendario/compromisos/${netflixId}/pausar`, { scope: 'desde_ahora' });
    expect(p.commitment.paused_at).toBeTruthy();
    expect(await occOf(addMonths(monthOf(today), 1), netflixId)).toBeUndefined();
    const rec = await get('/api/calendario/recurrentes');
    expect(rec.items.find((i: { id: string }) => i.id === netflixId)).toMatchObject({ paused: true, yearly_cents: 54000, is_subscription: true });
    expect(rec.total_yearly_cents).toBe(0);
    await send('POST', `/api/calendario/compromisos/${netflixId}/reanudar`);
    expect(await occOf(addMonths(monthOf(today), 1), netflixId)).toBeDefined();
  });
  it('R7.4 · recurrentes con estimado anual', async () => {
    await send('POST', '/api/calendario/compromisos', { name: 'Gimnasio', emoji: '🏋️', amount_cents: 2000, frequency: 'semanal', due_weekday: 1 });
    const rec = await get('/api/calendario/recurrentes');
    const gym = rec.items.find((i: { name: string }) => i.name === 'Gimnasio');
    expect(gym).toMatchObject({ yearly_cents: 104000, monthly_cents: Math.ceil((2000 * 52) / 12), schedule: 'cada lunes' });
    expect(rec.total_yearly_cents).toBe(54000 + 104000);
    expect(rec.subscriptions_yearly_cents).toBe(54000);
    expect(recurringEstimate({ frequency: 'mensual', amount_cents: 11300, remaining: 4 })).toEqual({ monthly_cents: 11300, yearly_cents: 45200 });
  });
  it('R7.5 · próximos 30 días: pagos, los 3 más grandes y si alcanza con el sueldo', async () => {
    await send('POST', '/api/calendario/compromisos', { name: 'Alquiler', emoji: '🏠', amount_cents: 140000, frequency: 'unico', due_date: addDays(today, 10) });
    const p = await get('/api/calendario/proximos?dias=30');
    expect(p.days).toBe(30);
    expect(p.items.some((i: { name: string }) => i.name === 'Alquiler')).toBe(true);
    expect(p.top[0].name).toBe('Alquiler');
    expect(p.top.length).toBeLessThanOrEqual(3);
    expect(p.total_cents).toBe(p.items.reduce((s: number, i: { amount_cents: number }) => s + i.amount_cents, 0));
    expect(p.cash).toMatchObject({ pay_day: 30, income_cents: 400000, income_in_window: true, enough: true, gap_cents: 0 });
    expect(p.by_week.length).toBeGreaterThanOrEqual(4);
  });
  it('mapa de rachas de 12 meses con pestaña Registro', async () => {
    await createTx(db(), uid, { type: 'gasto', amount_cents: 1200, account_id: debito.id, category_id: CAT_COMIDA, merchant: 'Café', occurred_at: atTime(today, '09:00'), source: 'web' });
    const cal = await get(`/api/metas/calendario?mes=${monthOf(today)}`);
    expect(cal.heat.length).toBe(52 * 7);
    const hoy = cal.heat.find((h: { date: string }) => h.date === today);
    expect(hoy.registered).toBeGreaterThanOrEqual(1);
    expect(cal.streak_registro_days).toBeGreaterThanOrEqual(1);
    expect(typeof cal.year_green_days).toBe('number');
    expect(cal.year_tracked_days).toBeGreaterThanOrEqual(cal.year_green_days);
  });
  it('terminar un compromiso lo saca del calendario', async () => {
    const list = await get('/api/calendario/compromisos');
    const gym = list.items.find((i: { name: string }) => i.name === 'Gimnasio');
    await send('DELETE', `/api/calendario/compromisos/${gym.id}`);
    expect((await get('/api/calendario/recurrentes')).items.some((i: { name: string }) => i.name === 'Gimnasio')).toBe(false);
  });
});

describe('R7.2 · tarjetas: mínimo, interés y lo que pasa al siguiente ciclo', () => {
  it('fórmulas: TEA → tasa mensual, pago mínimo, proyección del arrastre', () => {
    const r = cardRates({ tea_pct: 45, min_pct: 5 });
    expect(r.monthly_rate).toBeCloseTo(monthlyRateFromTea(45), 10);
    expect(Math.round(r.monthly_rate * 10000) / 100).toBeCloseTo(3.14, 1);
    // 1,000 revolvente + 300 en cuotas: mínimo = cuotas + 5 % del resto = 300 + 50
    expect(minimumPayment({ pending_cents: 130000, installments_cents: 30000 }, r)).toBe(35000);
    expect(minimumPayment({ pending_cents: 3000, installments_cents: 0 }, r)).toBe(3000); // piso S/ 50 pero nunca más que lo pendiente
    expect(minimumPayment({ pending_cents: 20000, installments_cents: 0 }, r)).toBe(5000); // piso S/ 50
    const p = rolloverProjection(187400, 9400, r);
    expect(p.carried_cents).toBe(178000);
    expect(p.interest_cents).toBe(Math.ceil(178000 * r.monthly_rate));
    expect(p.total_cents).toBe(p.carried_cents + p.interest_cents);
    expect(rolloverProjection(1000, 1000, r)).toEqual({ carried_cents: 0, interest_cents: 0, total_cents: 0 });
  });
  it('lo que no se pagó a la fecha de pago pasa al siguiente corte con interés (buildCardView con fechas fijas)', () => {
    const acc = { ...tarjeta, balance_cents: -100000 } as Account;
    const row = (d: string, amount: number): CardTxRow => ({ id: `t-${d}`, type: 'gasto', amount_home_cents: amount, account_id: acc.id, to_account_id: null, category_id: CAT_COMIDA, merchant: 'Compra', note: null, occurred_at: atTime(d, '12:00', 'America/Lima'), installments_total: null, installment_n: null, person_tag: null });
    // consumo del 25 oct → corte 20 nov, pago 5 dic; hoy 27 dic: no se pagó → pasa al corte del 20 dic con interés
    const v = buildCardView(acc, [row('2026-10-25', 100000)], '2026-12-27', 'America/Lima', { tea_pct: 45, min_pct: 5 });
    const nov = v.statements.find((s) => s.cut === '2026-11-20')!;
    expect(nov.pending_cents).toBe(100000);
    expect(v.closed!.cut).toBe('2026-12-20');
    expect(v.closed!.carried_cents).toBe(100000);
    expect(v.closed!.interest_cents).toBe(Math.ceil(100000 * monthlyRateFromTea(45)));
    expect(v.closed!.pending_cents).toBe(100000 + v.closed!.interest_cents);
    expect(v.next_cycle).toMatchObject({ carried_cents: v.closed!.pending_cents, closes: '2027-01-20', pay_date: '2027-02-05', overdue: false, partial: false });
    // si la fecha de pago aún no llega, no se arrastra
    const v2 = buildCardView(acc, [row('2026-12-10', 100000)], '2026-12-27', 'America/Lima', null);
    expect(v2.closed!.carried_cents).toBe(0);
    expect(v2.closed!.pending_cents).toBe(100000);
    expect(v2.closed!.minimum_cents).toBe(5000);
    // por persona: consumos etiquetados
    const v3 = buildCardView(acc, [row('2026-12-22', 20000), { ...row('2026-12-23', 30000), id: 'b', person_tag: 'Brenda' }], '2026-12-27', 'America/Lima', null);
    expect(v3.by_person).toEqual([{ person: 'yo', amount_cents: 20000 }, { person: 'Brenda', amount_cents: 30000 }]);
    expect(v3.current!.by_person).toEqual({ yo: 20000, Brenda: 30000 });
    expect(v3.has_persons).toBe(true);
  });
  it('cardCycleInfo para los avisos de corte y pago', () => {
    const i = cardCycleInfo(tarjeta, '2026-12-17');
    expect(i).toMatchObject({ last_cut: '2026-11-20', next_cut: '2026-12-20', days_to_cut: 3, closed_today: false, pay_date: '2026-12-05', pay_today: false });
    expect(cardCycleInfo(tarjeta, '2026-12-20').closed_today).toBe(true);
    expect(cardCycleInfo(tarjeta, '2027-01-05')).toMatchObject({ pay_today: true, days_to_pay: 0 });
  });
  it('API: opciones de pago, ajustes de TEA, pago parcial con proyección y compromiso del mes', async () => {
    const lastCut = (await get('/api/metas/tarjetas')).items[0].closed.cut as string;
    await createTx(db(), uid, { type: 'gasto', amount_cents: 100000, account_id: tarjeta.id, category_id: CAT_COMIDA, merchant: 'Cena', occurred_at: atTime(addDays(lastCut, -2), '20:00'), source: 'web' });
    const t = await get('/api/metas/tarjetas');
    const c = t.items[0];
    expect(c.closed.pending_cents).toBe(100000);
    expect(c.rates.tea_pct).toBe(45);
    expect(c.next_cycle.carried_cents).toBe(100000);
    expect(t.month.credit_pct).toBeGreaterThanOrEqual(0);
    expect(t.interes_estimado_cents).toBe(c.next_cycle.interest_cents);
    const op = await get(`/api/metas/tarjetas/${tarjeta.id}/opciones-pago?monto=40000`);
    expect(op.total).toMatchObject({ amount_cents: 100000, carried_cents: 0, interest_cents: 0 });
    expect(op.minimo.amount_cents).toBe(5000);
    expect(op.minimo.carried_cents).toBe(95000);
    expect(op.otro.carried_cents).toBe(60000);
    expect(op.otro.interest_cents).toBe(Math.ceil(60000 * c.rates.monthly_rate));
    // TEA configurable: con 60 % el interés sube
    const aj = await send('PATCH', `/api/metas/tarjetas/${tarjeta.id}/ajustes`, { tea_pct: 60 });
    expect(aj.card.rates.tea_pct).toBe(60);
    expect(aj.card.next_cycle.interest_cents).toBeGreaterThan(c.next_cycle.interest_cents);
    // pago parcial: proyección del resto y el compromiso "Pago Crédito BBVA" del mes toma el saldo que vence
    const p = await send('POST', `/api/metas/tarjetas/${tarjeta.id}/pagar`, { amount_cents: 40000, from_account_id: debito.id });
    expect(p.full).toBe(false);
    expect(p.remaining_due_cents).toBe(60000);
    expect(p.rollover).toMatchObject({ carried_cents: 60000, interest_cents: Math.ceil(60000 * monthlyRateFromTea(60)) });
    expect(p.card.next_cycle.partial).toBe(true);
    const h = await home();
    const pago = h.commitments.find((k: { name: string }) => k.name === 'Pago Crédito BBVA');
    expect(pago).toBeDefined();
    expect(pago.amount_cents).toBe(60000);
    const prox = await get('/api/calendario/proximos?dias=60');
    expect(prox.items.filter((i: { name: string }) => /Crédito BBVA/.test(i.name)).length).toBe(1); // no se duplica con la fila informativa de pago
    // pagar el resto cierra el compromiso
    const p2 = await send('POST', `/api/metas/tarjetas/${tarjeta.id}/pagar`, { amount_cents: 60000, from_account_id: debito.id });
    expect(p2.full).toBe(true);
    expect(p2.rollover).toBeNull();
    expect((await home()).commitments.find((k: { name: string }) => k.name === 'Pago Crédito BBVA')?.paid ?? true).toBe(true);
  });
});

describe('metas: gráfico real vs plan, ritmo y orden', () => {
  it('detalle trae series y escenarios; reordenar cambia prioridades', async () => {
    const g = await send('POST', '/api/metas/metas', { name: 'Cusco', emoji: '✈️', target_cents: 200000, saved_cents: 20000, deadline: addDays(today, 300), rhythm: 'mensual', period_cents: 20000, priority: 2 });
    await send('POST', `/api/metas/metas/${g.id}/aportar`, { amount_cents: 10000, from_account_id: debito.id });
    const d = await get(`/api/metas/metas/${g.id}`);
    expect(d.series.real[0].cents).toBe(20000);
    expect(d.series.real[d.series.real.length - 1]).toMatchObject({ date: today, cents: 30000 });
    expect(d.series.plan[1]).toMatchObject({ date: addDays(today, 300), cents: 200000 });
    expect(d.series.forecast.length).toBe(2);
    expect(d.series.forecast[1].cents).toBe(200000);
    expect(d.rhythm_view.eta).toBe(d.eta);
    expect(d.rhythm_view.faster.period_cents).toBe(25000);
    expect(d.rhythm_view.slower.period_cents).toBe(10000);
    expect(d.rhythm_view.faster.eta! < d.rhythm_view.slower.eta!).toBe(true);
    expect(d.rhythm_view.needed_cents).toBeGreaterThan(0);
    const g2 = await send('POST', '/api/metas/metas', { name: 'Fondo', emoji: '💎', target_cents: 600000, rhythm: 'mensual', period_cents: 15000, priority: 1 });
    const r = await send('POST', '/api/metas/metas/reordenar', { ids: [g.id, g2.id] });
    expect(r.items.find((x: { id: string }) => x.id === g.id).priority).toBe(1);
    expect(r.items.find((x: { id: string }) => x.id === g2.id).priority).toBe(2);
  });
});

describe('préstamos: cuotas y reducción de deudas', () => {
  it('cuotas pagadas y próxima cuota; reducción 12 meses con proyección y libre de deuda', async () => {
    const l = await send('POST', '/api/metas/prestamos', { person: 'ESAN', direction: 'debo', amount_cents: 240000, installments: 24, loan_date: addMonths(monthOf(today), -4) + '-10' });
    expect(l.installment_cents).toBe(10000);
    expect(l.paid_installments).toBe(0);
    await send('POST', `/api/metas/prestamos/${l.id}/pagar`, { amount_cents: 20000 });
    const d = await get(`/api/metas/prestamos/${l.id}`);
    expect(d.paid_installments).toBe(2);
    expect(d.next_installment_due).toBe(addMonths(monthOf(today), -1) + '-10');
    expect(d.ends).toBe(addMonths(monthOf(today), 20) + '-10');
    const v = loanView({ ...d, installments: null }, today);
    expect(v.installment_cents).toBeNull();
    const r = await get('/api/metas/prestamos/reduccion');
    expect(r.months.filter((m: { forecast: boolean }) => !m.forecast).length).toBe(12);
    const cur = r.months.find((m: { month: string }) => m.month === monthOf(today));
    expect(cur.debo_cents).toBe(220000);
    expect(cur.by_person.ESAN).toBe(220000);
    const prev5 = r.months.find((m: { month: string }) => m.month === addMonths(monthOf(today), -5));
    expect(prev5.debo_cents).toBe(0); // antes del préstamo
    expect(r.persons).toEqual(['ESAN']);
    expect(r.free_year).toBe(addMonths(monthOf(today), 20).slice(0, 4));
    expect(r.months.some((m: { forecast: boolean }) => m.forecast)).toBe(true);
  });
});
