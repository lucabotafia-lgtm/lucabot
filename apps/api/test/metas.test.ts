// Módulo metas: Metas · Calendario · Préstamos · Tarjetas (API y bot). Usa un usuario propio para que los números sean exactos.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import {
  closePool, getPool, createUser, deleteUserByPhone, createAccount, createCommitment, upsertBudget, createTx, todayYmd, addDays, atTime, dayOfMonth, monthOf,
  paymentStatementOf, statementOf, payDateOf, suggestGoalAmounts, goalOccurrences, listTx, type Account
} from '@lucabot/core';
import { makeApp, login, auth, say } from './helpers.js';

const PHONE = '51900000777';
const CAT_COMIDA = '00000000-0000-0000-0000-000000000102';
let app: FastifyInstance;
let H: Record<string, string>;
let uid: string;
let efectivo: Account, debito: Account, ahorro: Account, tarjeta: Account;
let today: string;
const db = () => getPool();

async function home() { return (await app.inject({ method: 'GET', url: '/api/home', headers: H })).json(); }
async function get(url: string) { const r = await app.inject({ method: 'GET', url, headers: H }); expect(r.statusCode, url + ' ' + r.body).toBe(200); return r.json(); }
async function post(url: string, payload: unknown = {}) { const r = await app.inject({ method: 'POST', url, headers: H, payload }); expect([200, 201], url + ' ' + r.body).toContain(r.statusCode); return r.json(); }

beforeAll(async () => {
  await db().query('delete from wa_messages where phone = $1', [PHONE]);
  await deleteUserByPhone(db(), PHONE);
  const u = await createUser(db(), { phone: PHONE, name: 'Meta', monthly_income_cents: 300000 });
  uid = u.id;
  today = todayYmd(new Date(), u.timezone);
  efectivo = await createAccount(db(), uid, { name: 'Efectivo', bank: 'Efectivo', kind: 'gastar', type: 'efectivo', opening_balance_cents: 100000, sort_order: 0 });
  debito = await createAccount(db(), uid, { name: 'Débito BCP', bank: 'BCP', kind: 'gastar', type: 'debito', opening_balance_cents: 500000, sort_order: 1 });
  ahorro = await createAccount(db(), uid, { name: 'Ahorro BCP', bank: 'BCP', kind: 'guardar', type: 'ahorro', opening_balance_cents: 0, sort_order: 2 });
  tarjeta = await createAccount(db(), uid, { name: 'Crédito BBVA', bank: 'BBVA', kind: 'gastar', type: 'credito', opening_balance_cents: 0, credit_cut_day: 20, credit_pay_day: 5, credit_limit_cents: 500000, sort_order: 3 });
  await upsertBudget(db(), uid, CAT_COMIDA, 'base', 60000);
  app = await makeApp();
  H = auth(await login(app, PHONE));
});
afterAll(async () => {
  await app.close();
  await closePool();
});

describe('metas: aporte del periodo como compromiso (P9)', () => {
  let goalId: string;
  it('sugerencias: faltante ÷ periodos restantes, redondeado arriba a soles', () => {
    const s = suggestGoalAmounts(200000, 0, addDays(today, 70), today);
    expect(s.diario).toBe(Math.ceil(200000 / 70 / 100) * 100);
    expect(s.semanal).toBe(Math.ceil(200000 / 10 / 100) * 100);
    expect(s.periods.mensual).toBe(goalOccurrences({ rhythm: 'mensual' }, addDays(today, 1), addDays(today, 70)).length);
    expect(s.mensual).toBe(Math.ceil(200000 / s.periods.mensual / 100) * 100);
  });
  it('una meta mensual de 200 baja el Libre en 200 y sale como aporte pendiente', async () => {
    const h0 = await home();
    const g = await post('/api/metas/metas', { name: 'Viaje a Cusco', emoji: '✈️', target_cents: 200000, deadline: addDays(today, 180), rhythm: 'mensual', period_cents: 20000, account_id: ahorro.id, priority: 1 });
    goalId = g.id;
    expect(g.status).toBe('activa');
    expect(g.pct).toBe(0);
    expect(g.days_left).toBe(180);
    const h1 = await home();
    expect(h1.month.libre_cents).toBe(h0.month.libre_cents - 20000);
    const m = await get('/api/metas/metas');
    expect(m.month_pending_cents).toBe(20000);
    expect(m.upcoming.find((x: { goal_id: string }) => x.goal_id === goalId)).toMatchObject({ amount_cents: 20000, due: `${monthOf(today)}-02` });
  });
  it('aportar crea la transferencia a la cuenta de ahorro, avanza el progreso y el Libre no cambia (ya estaba descontado)', async () => {
    const h0 = await home();
    const r = await post(`/api/metas/metas/${goalId}/aportar`, { amount_cents: 5000 });
    expect(r.goal.saved_cents).toBe(5000);
    expect(r.goal.pct).toBe(3);
    expect(r.to_account.id).toBe(ahorro.id);
    const tx = (await listTx(db(), uid, 'America/Lima', { period: 'todo', type: 'transferencia' })).items.find((t) => t.id === r.transaction_id)!;
    expect(tx).toMatchObject({ type: 'transferencia', amount_cents: 5000 });
    expect(tx.to_account!.id).toBe(ahorro.id);
    expect(tx.account!.id).toBe(debito.id);
    const h1 = await home();
    expect(h1.money.ahorrado_cents).toBe(h0.money.ahorrado_cents + 5000);
    expect(h1.money.disponible_cents).toBe(h0.money.disponible_cents - 5000);
    expect(h1.month.libre_cents).toBe(h0.month.libre_cents); // el pendiente bajó 5000 y el disponible también
    expect((await get('/api/metas/metas')).month_pending_cents).toBe(15000);
  });
  it('saltar el aporte del mes libera el pendiente; pausar y reanudar', async () => {
    await post(`/api/metas/metas/${goalId}/saltar`);
    expect((await get('/api/metas/metas')).month_pending_cents).toBe(0);
    const p = await post(`/api/metas/metas/${goalId}/pausar`);
    expect(p.status).toBe('pausada');
    const a = await post(`/api/metas/metas/${goalId}/reanudar`);
    expect(a.status).toBe('activa');
    const detail = await get(`/api/metas/metas/${goalId}`);
    expect(detail.contributions.length).toBe(2); // aporte + salto
  });
  it('completar al llegar al monto', async () => {
    const g = await post('/api/metas/metas', { name: 'Audífonos', target_cents: 10000, rhythm: 'semanal', period_cents: 5000, account_id: ahorro.id });
    const r = await post(`/api/metas/metas/${g.id}/aportar`, { amount_cents: 10000 });
    expect(r.goal.status).toBe('completada');
    expect(r.goal.pct).toBe(100);
  });
});

describe('calendario', () => {
  let alquilerId: string;
  it('marca el día en rojo y lista el pago atrasado; posponer lo mueve y pagar lo saca', async () => {
    // gasto variable muy por encima del tope → hoy en rojo
    await createTx(db(), uid, { type: 'gasto', amount_cents: 100000, account_id: debito.id, category_id: CAT_COMIDA, merchant: 'Cena grande', occurred_at: atTime(today, '13:00'), source: 'web' });
    // compromiso vencido ayer y sin pagar
    const ayer = addDays(today, -1);
    const c = await createCommitment(db(), uid, { name: 'Alquiler', emoji: '🏠', amount_cents: 90000, account_id: debito.id, frequency: 'unico', due_date: ayer });
    alquilerId = c.id;
    const cal = await get(`/api/metas/calendario?mes=${monthOf(today)}`);
    expect(cal.days.length).toBeGreaterThanOrEqual(28);
    const hoyDia = cal.days.find((d: { date: string }) => d.date === today);
    expect(hoyDia.color).toBe('rojo');
    expect(hoyDia.spent_cents).toBeGreaterThanOrEqual(100000);
    const manana = cal.days.find((d: { date: string }) => d.date === addDays(today, 1));
    if (manana) expect(manana.color).toBeNull(); // futuro en gris
    const atr = cal.overdue.find((p: { id: string }) => p.id === alquilerId);
    expect(atr).toMatchObject({ kind: 'compromiso', overdue: true, paid: false, amount_cents: 90000, due: ayer });
    expect(cal.heat.length).toBe(52 * 7); // 12 meses (ronda de completitud)
    expect(typeof cal.streak_days).toBe('number');
    expect(cal.record_days).toBeGreaterThanOrEqual(cal.streak_days);

    // posponer 5 días → ya no está atrasado, aparece en próximos
    await post('/api/metas/calendario/posponer', { commitment_id: alquilerId, period: ayer, hasta: addDays(today, 5) });
    const cal2 = await get(`/api/metas/calendario?mes=${monthOf(today)}`);
    expect(cal2.overdue.find((p: { id: string }) => p.id === alquilerId)).toBeUndefined();
    const prox = cal2.upcoming.find((p: { id: string }) => p.id === alquilerId);
    expect(prox).toMatchObject({ postponed: true, due: addDays(today, 5), original_due: ayer });

    // pagar con la ruta existente de compromisos
    await post(`/api/commitments/${alquilerId}/pay`, { period: ayer });
    const cal3 = await get(`/api/metas/calendario?mes=${monthOf(today)}`);
    expect(cal3.upcoming.find((p: { id: string }) => p.id === alquilerId)).toBeUndefined();
    const dia = await get(`/api/metas/calendario/dia?fecha=${today}`);
    expect(dia.items.some((t: { merchant: string }) => t.merchant === 'Cena grande')).toBe(true);
  });
});

describe('préstamos', () => {
  let loanId: string;
  it('prestar y cobrar no cuentan como ingreso real del mes; el saldo baja con cada pago', async () => {
    const h0 = await home();
    const l = await post('/api/metas/prestamos', { person: 'Carlos', direction: 'me_deben', amount_cents: 20000, due_date: addDays(today, 10) });
    loanId = l.id;
    expect(l.balance_cents).toBe(20000);
    const h1 = await home();
    expect(h1.money.disponible_cents).toBe(h0.money.disponible_cents - 20000); // salió de la cuenta
    expect(h1.month.income_cents).toBe(h0.month.income_cents);
    expect(h1.today.spent_cents).toBe(h0.today.spent_cents); // no es gasto variable
    const p = await post(`/api/metas/prestamos/${loanId}/pagar`, { amount_cents: 5000 });
    expect(p.loan.balance_cents).toBe(15000);
    expect(p.loan.status).toBe('activo');
    const h2 = await home();
    expect(h2.money.disponible_cents).toBe(h1.money.disponible_cents + 5000);
    expect(h2.month.income_cents).toBe(h0.month.income_cents); // "Préstamo recuperado" no es ingreso real
    expect(h2.month.income_total_cents).toBe(h0.month.income_total_cents + 5000);
    const list = await get('/api/metas/prestamos?direccion=me_deben&persona=carlos');
    expect(list.items.length).toBe(1);
    expect(list.summary.me_deben_cents).toBe(15000);
    const rec = await get(`/api/metas/prestamos/${loanId}/recordatorio`);
    expect(rec.text).toMatch(/Carlos/);
    const s = await post(`/api/metas/prestamos/${loanId}/saldar`);
    expect(s.status).toBe('saldado');
    expect((await get('/api/metas/prestamos')).summary.me_deben_cents).toBe(0);
  });
  it('me prestaron: entra a la cuenta como "Deuda contraída", sin ser ingreso', async () => {
    const h0 = await home();
    const l = await post('/api/metas/prestamos', { person: 'María', direction: 'debo', amount_cents: 15000 });
    const h1 = await home();
    expect(h1.money.disponible_cents).toBe(h0.money.disponible_cents + 15000);
    expect(h1.month.income_cents).toBe(h0.month.income_cents);
    await post(`/api/metas/prestamos/${l.id}/pagar`, { amount_cents: 15000 });
    const list = await get('/api/metas/prestamos?direccion=debo');
    expect(list.items[0].status).toBe('saldado');
  });
});

describe('tarjetas de crédito', () => {
  it('consumo en cuotas se reparte por corte, "a pagar" cuadra y el pago parcial deja saldo', async () => {
    const lastCut = paymentStatementOf(addDays(today, 1), 20);
    const inCycle = addDays(lastCut, -3); // dentro del ciclo que ya cerró
    expect(statementOf(inCycle, 20)).toBe(lastCut);
    await createTx(db(), uid, { type: 'gasto', amount_cents: 60000, account_id: tarjeta.id, category_id: '00000000-0000-0000-0000-000000000112', merchant: 'Laptop', installments_total: 6, occurred_at: atTime(inCycle, '12:00'), source: 'web' });
    await createTx(db(), uid, { type: 'gasto', amount_cents: 15000, account_id: tarjeta.id, category_id: CAT_COMIDA, merchant: 'Restaurante', occurred_at: atTime(inCycle, '20:00'), source: 'web' });
    await createTx(db(), uid, { type: 'gasto', amount_cents: 4000, account_id: tarjeta.id, category_id: CAT_COMIDA, merchant: 'Café ciclo actual', occurred_at: atTime(today, '09:00'), source: 'web' });
    const t = await get('/api/metas/tarjetas');
    expect(t.items.length).toBe(1);
    const c = t.items[0];
    expect(c.debt_cents).toBe(79000);
    expect(c.closed.cut).toBe(lastCut);
    expect(c.closed.pay_date).toBe(payDateOf(lastCut, 5));
    expect(c.closed.installments_cents).toBe(10000);
    expect(c.closed.purchases_cents).toBe(15000);
    expect(c.closed.pending_cents).toBe(25000); // cuota 1/6 + consumos del ciclo cerrado
    expect(c.current.purchases_cents).toBe(4000);
    expect(c.current.installments_cents).toBe(10000);
    expect(c.committed_monthly_cents).toBe(10000);
    expect(c.installments[0]).toMatchObject({ merchant: 'Laptop', installments: 6, cuota_cents: 10000, paid_n: 1 });
    // mes a mes: las 6 cuotas caen en 6 cortes seguidos
    const cuotas = c.statements.filter((s: { installments_cents: number }) => s.installments_cents === 10000);
    expect(cuotas.length).toBe(6);
    expect(t.total_por_pagar_cents).toBe(25000);

    // pago parcial de 10,000: quedan 15,000 por pagar del corte y la deuda total baja a 69,000
    const p = await post(`/api/metas/tarjetas/${tarjeta.id}/pagar`, { amount_cents: 10000, from_account_id: debito.id });
    expect(p.full).toBe(false);
    expect(p.remaining_due_cents).toBe(15000);
    expect(p.card.debt_cents).toBe(69000);
    expect(p.card.closed.payments_cents).toBe(10000);

    // sincerar: el banco dice 15,350 → ajuste de 350 etiquetado en la tarjeta
    const s = await post(`/api/metas/tarjetas/${tarjeta.id}/sincerar`, { statement_cents: 15350, reason: 'comision' });
    expect(s.reconciliation.diff_cents).toBe(350);
    expect(s.card.closed.pending_cents).toBe(15350);
    expect(s.card.debt_cents).toBe(69350);
    const adj = (await listTx(db(), uid, 'America/Lima', { period: 'todo', q: 'Ajuste' })).items[0];
    expect(adj).toMatchObject({ merchant: 'Ajuste de conciliación', amount_cents: 350 });
    // pagar el resto completo → full y queda la deuda de cuotas futuras + ciclo actual
    const p2 = await post(`/api/metas/tarjetas/${tarjeta.id}/pagar`, { amount_cents: 15350, from_account_id: debito.id });
    expect(p2.full).toBe(true);
    expect(p2.remaining_due_cents).toBe(0);
    expect(p2.card.debt_cents).toBe(54000);
  });
  it('alta de tarjeta desde /tarjetas', async () => {
    const r = await post('/api/metas/tarjetas', { name: 'Interbank Visa', bank: 'Interbank', credit_limit_cents: 300000, credit_cut_day: 10, credit_pay_day: 28, opening_debt_cents: 5000 });
    expect(r.account.type).toBe('credito');
    expect(r.debt_cents).toBe(5000);
    expect(r.closed.pending_cents).toBe(5000); // la deuda inicial entra al corte cerrado
    expect((await get('/api/metas/tarjetas')).items.length).toBe(2);
  });
  it('resumen para las insignias del menú', async () => {
    const r = await get('/api/metas/resumen');
    expect(r.metas.label).toMatch(/activa/);
    expect(r.tarjetas.count).toBe(2);
    expect(typeof r.prestamos.label).toBe('string');
  });
});

describe('bot del módulo', () => {
  it('"meta cusco 2000 julio" crea la meta y ofrece ritmo; el botón fija el aporte', async () => {
    const r = await say(app, PHONE, { text: 'meta moto 3000 en 6 meses' });
    expect(r.text).toMatch(/Meta \*Moto\* · S\/\. 3,000\.00/);
    expect(r.options.length).toBe(3);
    expect(r.options[0].title).toMatch(/^Mensual · /);
    expect(r.options[1].title).toMatch(/^Semanal · /);
    expect(r.options[2].title).toMatch(/^Diario · /);
    const r2 = await say(app, PHONE, { button_id: r.options[0].id, button_title: r.options[0].title });
    expect(r2.text).toMatch(/\*Moto\*: apartas S\/\. [\d,.]+ al mes/);
    const r3 = await say(app, PHONE, { text: 'quiero ahorrar 1200 para cusco en julio' });
    expect(r3.text).toMatch(/Meta \*Cusco\* · S\/\. 1,200\.00 para el \S+ 31 jul/);
  });
  it('"aporté 200 a moto" registra el aporte', async () => {
    const r = await say(app, PHONE, { text: 'aporté 200 a moto' });
    expect(r.text).toMatch(/Aporte de S\/\. 200\.00 a \*Moto\*/);
    expect(r.text).toMatch(/S\/\. 200\.00 de S\/\. 3,000\.00/);
  });
  it('/metas lista con progreso y botón de aporte', async () => {
    const r = await say(app, PHONE, { text: '/metas' });
    expect(r.text).toMatch(/Tus metas/);
    expect(r.text).toMatch(/Moto\* · 7 %/);
    expect(r.options.some((o) => o.id.startsWith('metas:aporte:'))).toBe(true);
    const r2 = await say(app, PHONE, { button_id: r.options[0].id, button_title: r.options[0].title });
    expect(r2.options.map((o) => o.title)).toEqual([expect.stringMatching(/^Sí, /), 'Aporto menos', 'Salto esta vez']);
  });
  it('préstamos por texto: presté, me pagó, /prestamos', async () => {
    const r = await say(app, PHONE, { text: 'le presté 200 a Pedro' });
    expect(r.text).toMatch(/le prestaste S\/\. 200\.00 a \*Pedro\*/);
    const r2 = await say(app, PHONE, { text: 'pedro me pagó 50' });
    expect(r2.text).toMatch(/Todavía te debe S\/\. 150\.00/);
    const r3 = await say(app, PHONE, { text: '/prestamos' });
    expect(r3.text).toMatch(/Te deben S\/\. 150\.00/);
    expect(r3.options[0].title).toBe('Recordar a Pedro');
    const r4 = await say(app, PHONE, { text: 'pedro me pagó 150' });
    expect(r4.text).toMatch(/saldado/);
  });
  it('/calendario y /tarjetas responden', async () => {
    const r = await say(app, PHONE, { text: '/calendario' });
    expect(r.text).toMatch(/Próximos 7 días|No tienes pagos/);
    expect(r.text).toMatch(/Racha/);
    const t = await say(app, PHONE, { text: '/tarjetas' });
    expect(t.text).toMatch(/Crédito BBVA\* · deuda S\/\. 540\.00/);
    expect(t.text).toMatch(/Interbank Visa/);
  });
  it('/menu incluye las líneas del módulo', async () => {
    const r = await say(app, PHONE, { text: '/menu' });
    expect(r.text).toMatch(/\/metas/);
    expect(r.text).toMatch(/\/calendario/);
  });
});
