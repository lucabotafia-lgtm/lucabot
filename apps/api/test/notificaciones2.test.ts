// Ronda de completitud · frente reportes: avisos del coach (Prio 12), preferencias nuevas, misiones y PL por día, recordatorio de decisiones y cambio de liga.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import {
  closePool, getPool, createUser, createAccount, createTx, createLoan, createDecision, updateUser, deleteUserByPhone, addPoints, totalPoints,
  listNotifications, getPrefs, setPrefs, DEFAULT_PREFS, atTime, todayYmd, addDays, dayOfMonth, weekdayOf, monthOf, monthInfo, type UserRow, type Account, type TxRow
} from '@lucabot/core';
import { makeApp, reseed, login, auth, MemoryTransport } from './helpers.js';
import { runSchedulerOnce, onExpenseRegistered } from '../src/modules/notificaciones.js';
import { decisionesVencidas } from '../src/modules/notificaciones-motor.js';

const PHONE = '51999000012';
const TZ = 'America/Lima';
const CAT = { comida: '00000000-0000-0000-0000-000000000102', delivery: '00000000-0000-0000-0000-000000000107', sueldo: '00000000-0000-0000-0000-000000000201' };
const db = () => getPool();
let app: FastifyInstance; let H: Record<string, string>; let user: UserRow; let yape: Account; let black: Account;
let clock = new Date();
const today = todayYmd(new Date(), TZ);
const kinds = async (kind: string, at = clock) => listNotifications(db(), user.id, { kind }, at);

beforeAll(async () => {
  await reseed();
  await deleteUserByPhone(db(), PHONE);
  user = await createUser(db(), { phone: PHONE, name: 'Lucía', monthly_income_cents: 300000 });
  yape = await createAccount(db(), user.id, { name: 'Yape', bank: 'BCP', kind: 'gastar', type: 'billetera' });
  // corte dentro de 3 días: la tarjeta "corta en 3 días"
  const cutDay = dayOfMonth(addDays(today, 3));
  black = await createAccount(db(), user.id, { name: 'Black', bank: 'BBVA', kind: 'gastar', type: 'credito', credit_cut_day: cutDay, credit_pay_day: Math.min(28, cutDay + 7 > 28 ? 5 : cutDay + 7) });
  await createTx(db(), user.id, { type: 'gasto', amount_cents: 18000, account_id: black.id, category_id: CAT.comida, merchant: 'Wong', occurred_at: atTime(today, '08:00', TZ), status: 'confirmada' });
  await createLoan(db(), user.id, { person: 'Carlos', direction: 'me_deben', amount_cents: 20000, loan_date: today, due_date: addDays(today, 3) });
  // sueldo + gratificación (≥ 30 % del ingreso declarado) → sugerencia "ingreso extra"
  await createTx(db(), user.id, { type: 'ingreso', amount_cents: 300000, account_id: yape.id, category_id: CAT.sueldo, merchant: 'Sueldo', occurred_at: atTime(`${monthOf(today)}-01`, '09:00', TZ), status: 'confirmada' });
  await createTx(db(), user.id, { type: 'ingreso', amount_cents: 150000, account_id: yape.id, category_id: null, merchant: 'Gratificación', occurred_at: atTime(today, '09:00', TZ), status: 'confirmada' });
  app = await makeApp({ transport: new MemoryTransport(true), now: () => clock });
  H = auth(await login(app, PHONE));
});
afterAll(async () => { await app.close(); await closePool(); });

describe('preferencias nuevas', () => {
  it('tienen valor por defecto, se guardan y salen con su etiqueta', async () => {
    expect(DEFAULT_PREFS.sugerencias).toBe(true); expect(DEFAULT_PREFS.tarjeta_corte).toBe(true);
    const r = await app.inject({ method: 'PUT', url: '/api/notificaciones/preferencias', headers: H, payload: { compartidos: false, sueldo: false } });
    expect(r.statusCode).toBe(200);
    expect(r.json().prefs.compartidos).toBe(false);
    const g = (await app.inject({ method: 'GET', url: '/api/notificaciones/preferencias', headers: H })).json();
    expect(g.labels.map((l: { key: string }) => l.key)).toEqual(expect.arrayContaining(['sugerencias', 'ingreso_grande', 'compartidos', 'prestamos', 'tarjeta_corte', 'sueldo', 'por_clasificar']));
    await setPrefs(db(), user.id, { compartidos: true, sueldo: true });
  });
});

describe('avisos del coach a las 9:00 y 10:00', () => {
  it('cobro de préstamo en 3 días y corte de tarjeta en 3 días (una vez cada uno)', async () => {
    clock = atTime(today, '12:00', TZ);
    await runSchedulerOnce(app, clock);
    const cobro = await kinds('prestamo_cobro');
    expect(cobro).toHaveLength(1);
    expect(cobro[0].payload.title).toBe('Carlos te paga en 3 días');
    expect(cobro[0].payload.text).toContain('S/. 200.00');
    const corte = await kinds('tarjeta_corte');
    expect(corte).toHaveLength(1);
    expect(corte[0].payload.title).toContain('Black corta en 3 días');
    expect(corte[0].payload.text).toContain('S/. 180.00');
    await runSchedulerOnce(app, clock);
    expect(await kinds('prestamo_cobro')).toHaveLength(1);
    expect(await kinds('tarjeta_corte')).toHaveLength(1);
  });
  it('"N sugerencias nuevas del coach" con los temas y enlace al Asesor; no se repite el mismo día', async () => {
    await runSchedulerOnce(app, clock);
    const s = await kinds('sugerencias');
    expect(s).toHaveLength(1);
    expect(s[0].payload.title).toMatch(/sugerencias? nuevas? del coach/);
    expect(s[0].payload.href).toBe('/asesor');
    expect((s[0].payload.data as { temas: string }).temas).toContain('extra');
    await runSchedulerOnce(app, clock);
    expect(await kinds('sugerencias')).toHaveLength(1);
  });
  it('apagar la preferencia detiene el aviso', async () => {
    await setPrefs(db(), user.id, { prestamos: false });
    await createLoan(db(), user.id, { person: 'María', direction: 'me_deben', amount_cents: 5000, loan_date: today, due_date: today });
    await runSchedulerOnce(app, clock);
    expect((await kinds('prestamo_cobro')).some((n) => n.payload.title.includes('María'))).toBe(false);
    await setPrefs(db(), user.id, { prestamos: true });
    await runSchedulerOnce(app, clock);
    expect((await kinds('prestamo_cobro')).find((n) => n.payload.title.includes('María'))?.payload.title).toBe('Hoy te paga María');
  });
});

describe('domingo: por clasificar', () => {
  it('el domingo a las 11:00 avisa cuántos movimientos faltan clasificar', async () => {
    const dom = addDays(today, -((weekdayOf(today) + 7) % 7 || 7)); // último domingo pasado
    await createTx(db(), user.id, { type: 'gasto', amount_cents: 3000, account_id: yape.id, category_id: null, merchant: 'Algo', occurred_at: atTime(dom, '10:00', TZ), status: 'por_clasificar' });
    clock = atTime(dom, '11:30', TZ);
    await runSchedulerOnce(app, clock);
    const n = await kinds('por_clasificar');
    expect(n).toHaveLength(1);
    expect(n[0].payload.title).toMatch(/\d+ por clasificar/);
    expect(n[0].payload.href).toBe('/transacciones?estado=por_clasificar');
    clock = atTime(today, '12:00', TZ);
  });
});

describe('sueldo que no llegó', () => {
  it.skipIf(dayOfMonth(today) === 1)('el día siguiente al día de pago, sin ingreso cerca de esa fecha, avisa; con ingreso no', async () => {
    const otro = await createUser(db(), { phone: '51999000013', name: 'Tomás', monthly_income_cents: 250000 });
    await updateUser(db(), otro.id, { pay_day: dayOfMonth(addDays(today, -1)) });
    await runSchedulerOnce(app, clock);
    const n = await listNotifications(db(), otro.id, { kind: 'sueldo' }, clock);
    expect(n).toHaveLength(1);
    expect(n[0].payload.title).toContain('No veo tu sueldo');
    // el usuario con sueldo registrado este mes no recibe el aviso
    await updateUser(db(), user.id, { pay_day: dayOfMonth(addDays(today, -1)) });
    await runSchedulerOnce(app, clock);
    expect(await kinds('sueldo')).toHaveLength(0);
    await deleteUserByPhone(db(), '51999000013');
  });
});

describe('decisiones a 48 h y cambio de liga', () => {
  it('una decisión con remind_at vencido genera el recordatorio una sola vez', async () => {
    await createDecision(db(), user.id, { what: 'Moto', amount_cents: 800000, mode: 'contado', simulation: { recommended: 'esperar', paths: [{ key: 'esperar', title: 'Esperar a julio' }] }, remind_at: new Date(Date.now() - 60_000) });
    expect(await decisionesVencidas(db(), new Date())).toBe(1);
    expect(await decisionesVencidas(db(), new Date())).toBe(0);
    const n = await kinds('decision', new Date());
    expect(n).toHaveLength(1);
    expect(n[0].payload.title).toBe('¿Sigues queriendo Moto?');
    expect(n[0].payload.text).toContain('Esperar a julio');
  });
  it('al pasar de liga se avisa una vez por liga', async () => {
    await addPoints(db(), user.id, 'medalla', 600, 'test-liga', 'prueba');
    await runSchedulerOnce(app, clock);
    const n = await kinds('liga');
    expect(n).toHaveLength(1);
    expect(n[0].payload.title).toBe('Subiste a Ahorrador');
    await runSchedulerOnce(app, clock);
    expect(await kinds('liga')).toHaveLength(1);
  });
});

describe('PL por día y misiones', () => {
  it('registrar dos gastos el mismo día da +5 una sola vez (×1.5 en fin de semana); un ingreso grande avisa', async () => {
    const otro = await createUser(db(), { phone: '51999000014', name: 'Rosa', monthly_income_cents: 200000 });
    const acc = await createAccount(db(), otro.id, { name: 'BCP', bank: 'BCP', kind: 'gastar', type: 'debito' });
    const mk = (amount: number) => createTx(db(), otro.id, { type: 'gasto', amount_cents: amount, account_id: acc.id, category_id: CAT.comida, merchant: 'Menú', occurred_at: new Date(), status: 'confirmada' });
    await onExpenseRegistered(db(), otro, (await mk(1200)) as TxRow, new Date());
    await onExpenseRegistered(db(), otro, (await mk(1500)) as TxRow, new Date());
    const finde = [0, 6].includes(weekdayOf(todayYmd(new Date(), TZ)));
    expect(await totalPoints(db(), otro.id)).toBe(finde ? 8 : 5);
    const ing = await createTx(db(), otro.id, { type: 'ingreso', amount_cents: 150000, account_id: acc.id, category_id: null, merchant: 'Bono', occurred_at: new Date(), status: 'confirmada' });
    const out = await onExpenseRegistered(db(), otro, ing as TxRow, new Date());
    expect(out.map((n) => n.kind)).toEqual(['ingreso_grande']);
    expect(out[0].payload.title).toBe('Te llegaron S/. 1,500.00 extra');
    await deleteUserByPhone(db(), '51999000014');
  });
  it('el cierre del día trae misiones, hormigas, bolitas de la semana y "cómo se calculó"', async () => {
    clock = atTime(today, '21:05', TZ);
    await runSchedulerOnce(app, clock);
    const c = await kinds('cierre_dia');
    expect(c).toHaveLength(1);
    const d = c[0].payload.data as { missions: { key: string; done: boolean }[]; week_colors: unknown[]; how: string; hormiga_count: number };
    expect(d.missions.map((m) => m.key)).toEqual(['registro', 'dia_verde', 'cero_delivery']);
    expect(d.missions[0].done).toBe(true);
    expect(d.missions[2].done).toBe(true);
    expect(d.week_colors).toHaveLength(7);
    expect(d.how).toContain('Meta del día');
    expect(c[0].payload.text).toContain('Misiones');
    const info = monthInfo(clock, TZ);
    expect(info.month).toBe(monthOf(today));
    expect(await getPrefs(db(), user.id)).toMatchObject({ compartidos: true });
  });
});
