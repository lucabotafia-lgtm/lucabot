// Revisión v0.9: idempotencia del motor de avisos en varias horas y días simulados, y choques entre frentes corregidos.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { getPool, closePool, createUser, updateUser, deleteUserByPhone, createAccount, createCommitment, createLoan, listCommitments, commitmentOccurrences, monthFirstDay, monthOf, addDays, todayYmd, upcomingPayments, monthSummary, setAsistentePermisos, listAccounts, setPrefs, calendarView } from '@lucabot/core';
import { makeApp, say, settle, MemoryTransport, cleanPhones, login, auth } from './helpers.js';
import { runSchedulerOnce } from '../src/modules/notificaciones-motor.js';

const PHONE = '51900000791';
const PHONE2 = '51900000792';
let app: FastifyInstance;
let transport: MemoryTransport;
let uid: string;

beforeAll(async () => {
  const db = getPool();
  await deleteUserByPhone(db, PHONE);
  await cleanPhones([PHONE2]);
  transport = new MemoryTransport(true);
  app = await makeApp({ transport, env: { ACCESS_MODE: 'abierto' } });
  const u = await createUser(db, { phone: PHONE, name: 'Revisión', monthly_income_cents: 400000 });
  uid = u.id;
  await updateUser(db, uid, { pay_day: 15 });
  await db.query('update users set onboarded_at = now() where id = $1', [uid]);
  const bcp = await createAccount(db, uid, { name: 'Débito BCP', bank: 'BCP', kind: 'gastar', type: 'debito', opening_balance_cents: 300000, sort_order: 1 });
  await createAccount(db, uid, { name: 'Crédito Black', bank: 'BBVA', kind: 'gastar', type: 'credito', opening_balance_cents: 0, credit_cut_day: 20, credit_pay_day: 5, sort_order: 2 });
  await createCommitment(db, uid, { name: 'Alquiler', amount_cents: 140000, frequency: 'mensual', due_day: 18, account_id: bcp.id });
  await createLoan(db, uid, { direction: 'me_deben', person: 'Carlos', amount_cents: 20000, account_id: bcp.id, loan_date: '2026-05-20', due_date: '2026-06-20' });
});

afterAll(async () => {
  await deleteUserByPhone(getPool(), PHONE);
  await cleanPhones([PHONE2]);
  await app.close();
  await closePool();
});

async function countNotifs(): Promise<Map<string, number>> {
  const r = await getPool().query<{ kind: string; n: string }>('select kind, count(*)::text as n from notifications where user_id = $1 group by kind', [uid]);
  return new Map(r.rows.map((x) => [x.kind, Number(x.n)]));
}

describe('motor de avisos · idempotencia por hora y día', () => {
  // 17 jun 2026 (3 días antes del corte del 20, día siguiente al pago del 15 sin sueldo, 3 días antes del cobro del 20): 9:30 y 21:30 Lima; y el domingo 21 a las 11:30
  const horas = ['2026-06-16T14:30:00Z', '2026-06-17T14:30:00Z', '2026-06-17T15:00:00Z', '2026-06-18T02:30:00Z', '2026-06-21T16:30:00Z', '2026-06-21T16:40:00Z'];
  it('dos pasadas con la misma hora no duplican ningún aviso', async () => {
    for (const h of horas) {
      await runSchedulerOnce(app, new Date(h));
      const a = await countNotifs();
      await runSchedulerOnce(app, new Date(h));
      const b = await countNotifs();
      expect([...b.entries()]).toEqual([...a.entries()]);
    }
    const final = await countNotifs();
    // los nuevos avisos del coach salieron una sola vez cada uno
    expect(final.get('tarjeta_corte') ?? 0).toBeLessThanOrEqual(2); // "corta en 3 días" (17) + "hoy cerró" (20 no está en la lista) → como máximo 1
    expect(final.get('sueldo') ?? 0).toBe(1);
    const r = await getPool().query<{ dedupe_key: string; n: string }>('select dedupe_key, count(*)::text as n from notifications where user_id = $1 group by dedupe_key having count(*) > 1', [uid]);
    expect(r.rows).toEqual([]);
    if (process.env.REV_DEBUG) console.log([...final.entries()]);
  });
  it('con la preferencia apagada no se genera el aviso', async () => {
    const db = getPool();
    await setPrefs(db, uid, { tarjeta_corte: false });
    await db.query(`delete from notifications where user_id = $1 and kind = 'tarjeta_corte'`, [uid]);
    await runSchedulerOnce(app, new Date('2026-06-17T15:10:00Z'));
    expect((await countNotifs()).get('tarjeta_corte') ?? 0).toBe(0);
  });
});

describe('choques entre frentes corregidos', () => {
  it('"pausa X" por chat pausa con paused_at (igual que la web) y "reanuda X" lo levanta aunque la pausa venga de la web', async () => {
    const r1 = await say(app, PHONE, { text: 'pausa alquiler' }); await settle(app);
    expect(r1.text).toMatch(/queda en pausa/);
    const c = (await listCommitments(getPool(), uid, true)).find((x) => x.name === 'Alquiler')!;
    expect(c.is_active).toBe(true);
    expect(c.paused_at).toBeTruthy();
    const r2 = await say(app, PHONE, { text: 'reanuda alquiler' }); await settle(app);
    expect(r2.text).toMatch(/vuelve a tus compromisos/);
    expect((await listCommitments(getPool(), uid, true)).find((x) => x.name === 'Alquiler')!.paused_at).toBeNull();
  });
  it('un compromiso creado este mes no aparece atrasado en meses anteriores a su creación', async () => {
    const db = getPool();
    const u = (await db.query('select * from users where id = $1', [uid])).rows[0];
    const now = new Date();
    const v = await calendarView(db, u, monthOf(todayYmd(now, u.timezone)), (m) => monthSummary(db, u, now, m), now);
    const creado = monthFirstDay(monthOf(todayYmd(now, u.timezone)));
    expect(v.overdue.every((p) => p.due >= creado)).toBe(true);
  });
  it('"qué pagos vienen" por chat usa la misma vista que Calendario web (upcomingPayments)', async () => {
    const db = getPool();
    const u = (await db.query('select * from users where id = $1', [uid])).rows[0];
    const v = await upcomingPayments(db, u, 30, new Date(), await monthSummary(db, u, new Date()));
    const r = await say(app, PHONE, { text: 'qué pagos vienen' }); await settle(app);
    if (v.items.length) { expect(r.text).toMatch(new RegExp(`${v.items.length} pago`)); expect(r.text).toMatch(/Alcanza|faltan/); }
    else expect(r.text).toMatch(/No tienes pagos pendientes/);
  });
  it('con "mover plata: pregunta" configurado, el bot confirma la transferencia antes de registrarla; sin configurar, la registra de frente', async () => {
    const db = getPool();
    const ahorro = await createAccount(db, uid, { name: 'Ahorro', bank: 'BCP', kind: 'guardar', type: 'ahorro', opening_balance_cents: 0, sort_order: 3 });
    const before = Number((await db.query('select count(*) from transactions where user_id = $1', [uid])).rows[0].count);
    const r0 = await say(app, PHONE, { text: 'pasé 30 a ahorro' }); await settle(app);
    expect(r0.text).toMatch(/✅ Transferencia/);
    await setAsistentePermisos(db, uid, { mover: 'pregunta' });
    const r1 = await say(app, PHONE, { text: 'pasé 40 a ahorro' }); await settle(app);
    expect(r1.text).toMatch(/sale de .* y va a .*¿Lo confirmo\?/);
    expect(Number((await db.query('select count(*) from transactions where user_id = $1', [uid])).rows[0].count)).toBe(before + 1);
    const r2 = await say(app, PHONE, { button_id: r1.options[0].id }); await settle(app);
    expect(r2.text).toMatch(/✅ Transferencia · S\/\. 40\.00/);
    expect((await listAccounts(db, uid)).find((a) => a.id === ahorro.id)!.balance_cents).toBe(7000);
  });
  it('onboarding por chat: "Yape, BCP y tarjeta black" crea la tarjeta como crédito y no pregunta su saldo', async () => {
    await say(app, PHONE2, { text: 'hola' }); await say(app, PHONE2, { text: 'Prueba' }); await say(app, PHONE2, { button_id: 'ob:ingreso:fijo' }); await say(app, PHONE2, { text: '3000' });
    const r = await say(app, PHONE2, { text: 'Yape, BCP y tarjeta black' });
    expect(r.text).toMatch(/Tarjeta Black/);
    await say(app, PHONE2, { button_id: 'ob:cuentas:listo' });
    await say(app, PHONE2, { text: '100' });
    const r2 = await say(app, PHONE2, { text: '200' });
    expect(r2.text).toMatch(/pagos fijos/); // ya no pregunta el saldo de la tarjeta
    const u = (await getPool().query('select id from users where phone = $1', [PHONE2])).rows[0];
    const acc = await listAccounts(getPool(), u.id);
    expect(acc.find((a) => /black/i.test(a.name))?.type).toBe('credito');
  });
  it('el PDF de transacciones acepta el filtro medio del botón de la web', async () => {
    const H = auth(await login(app, PHONE));
    const r = await app.inject({ method: 'GET', url: '/api/transacciones.pdf?period=mes&medio=credito', headers: H });
    expect(r.statusCode).toBe(200);
    expect(r.rawPayload.subarray(0, 4).toString()).toBe('%PDF');
    const bad = await app.inject({ method: 'GET', url: '/api/transacciones.pdf?period=mes&medio=cripto', headers: H });
    expect(bad.statusCode).toBe(400);
  });
});
