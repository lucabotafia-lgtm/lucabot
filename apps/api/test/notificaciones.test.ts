// Módulo notificaciones: cola + planificador, ventana de 24 h, alertas de presupuesto, puntos/liga, planes y borrar cuenta.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import {
  closePool, getPool, findUserByPhone, updateUser, upsertBudget, createTx, createUser, createAccount, atTime, todayYmd, addDays,
  listNotifications, addPoints, totalPoints, leagueFor, can, effectivePlan, freeRemaining, FREE_TX_LIMIT, medalFor, isModuleOn, type UserRow
} from '@lucabot/core';
import { makeApp, reseed, login, auth, say, settle, MemoryTransport, BRANDON, BRENDA } from './helpers.js';
import { runSchedulerOnce, flushPending, onExpenseRegistered } from '../src/modules/notificaciones.js';

const db = () => getPool();
const CAT_ROPA = '00000000-0000-0000-0000-000000000110';
const CAT_TEC = '00000000-0000-0000-0000-000000000112';

let app: FastifyInstance;
let transport: MemoryTransport;
let H: Record<string, string>;
let brandon: UserRow;
let brenda: UserRow;
let clock = new Date();
const now = () => clock;

beforeAll(async () => {
  await reseed();
  transport = new MemoryTransport(true);
  app = await makeApp({ transport, now });
  H = auth(await login(app, BRANDON));
  brandon = (await findUserByPhone(db(), BRANDON))!;
  brenda = (await updateUser(db(), (await findUserByPhone(db(), BRENDA))!.id, { timezone: 'America/Mexico_City' }))!;
});
afterAll(async () => {
  await app.close();
  await closePool();
});

describe('cierre del día: hora en la zona del usuario', () => {
  // se usa "ayer" para que las horas simuladas queden en el pasado real (las rutas web miran el reloj real)
  const today = addDays(todayYmd(new Date(), 'America/Lima'), -1);
  it('a las 20:59 de Lima no encola nada; a las 21:00 encola el cierre de Brandon pero no el de Brenda (México, 20:00)', async () => {
    clock = atTime(today, '20:59', 'America/Lima');
    await runSchedulerOnce(app, clock);
    expect(await listNotifications(db(), brandon.id, { kind: 'cierre_dia' }, clock)).toHaveLength(0);

    clock = atTime(today, '21:00', 'America/Lima');
    const r = await runSchedulerOnce(app, clock);
    expect(r.generated).toBeGreaterThanOrEqual(1);
    const mine = await listNotifications(db(), brandon.id, { kind: 'cierre_dia' }, clock);
    expect(mine).toHaveLength(1);
    expect(new Date(mine[0].due_at).getTime()).toBe(atTime(today, '21:00', 'America/Lima').getTime());
    expect(mine[0].payload.title).toMatch(/Cerraste el día en (verde|amarillo|rojo): \S+ de \S+|Hoy gastaste/);
    expect(mine[0].payload.text).toContain('Cierre de hoy');
    expect(mine[0].payload.options?.length).toBeLessThanOrEqual(3);
    const mx = await listNotifications(db(), brenda.id, { kind: 'cierre_dia' }, new Date(clock.getTime() + 3600_000 * 6));
    expect(mx).toHaveLength(0);
  });
  it('no se duplica en la siguiente pasada; Brenda lo recibe a sus 21:00 (una hora después)', async () => {
    await runSchedulerOnce(app, clock);
    expect(await listNotifications(db(), brandon.id, { kind: 'cierre_dia' }, clock)).toHaveLength(1);
    const mxToday = todayYmd(clock, 'America/Mexico_City');
    clock = atTime(mxToday, '21:00', 'America/Mexico_City');
    await runSchedulerOnce(app, clock);
    const mx = await listNotifications(db(), brenda.id, { kind: 'cierre_dia' }, clock);
    expect(mx).toHaveLength(1);
    expect(new Date(mx[0].due_at).getTime()).toBe(clock.getTime());
  });
  it('el día en verde suma +10 PL una sola vez', async () => {
    const n = (await listNotifications(db(), brandon.id, { kind: 'cierre_dia' }, clock))[0];
    const data = n.payload.data as { color: string | null };
    const pts = await totalPoints(db(), brandon.id);
    if (data.color === 'verde') expect(pts).toBeGreaterThanOrEqual(10); else expect(pts).toBe(0);
  });
});

describe('ventana de 24 h de WhatsApp', () => {
  it('sin mensaje reciente del usuario queda esperando_ventana y no se envía', async () => {
    const rows = await db().query(`select status, window_ok from notifications where user_id = $1 and kind = 'cierre_dia'`, [brandon.id]);
    expect(rows.rows[0].status).toBe('esperando_ventana');
    expect(rows.rows[0].window_ok).toBe(false);
    expect(transport.sent.filter((s) => s.phone === BRANDON && /Cierre de hoy/.test(s.msg.text))).toHaveLength(0);
  });
  it('apenas el usuario escribe, el bot lo manda solo (gancho flushPending) con botones', async () => {
    await say(app, BRANDON, { text: '/saldo' });
    await settle(app);
    await new Promise((r) => setTimeout(r, 300)); // el gancho corre sin esperar la respuesta del bot
    const sentAgain = await flushPending(brandon.id, clock);
    expect(sentAgain).toBe(0); // ya salió con el mensaje; no se repite
    const out = transport.sent.filter((s) => s.phone === BRANDON && /Cierre de hoy/.test(s.msg.text));
    expect(out).toHaveLength(1);
    expect(out[0].msg.buttons?.map((b) => b.title)).toEqual(['Ver el día', 'Mis 7 días']);
    const row = await db().query(`select status, window_ok, sent_at from notifications where user_id = $1 and kind = 'cierre_dia'`, [brandon.id]);
    expect(row.rows[0]).toMatchObject({ status: 'enviada', window_ok: true });
    expect(row.rows[0].sent_at).not.toBeNull();
  });
  it('con ventana abierta el planificador envía directo', async () => {
    const t = atTime(addDays(todayYmd(clock, 'America/Lima'), 1), '21:00', 'America/Lima');
    const before = transport.sent.length;
    await runSchedulerOnce(app, t);
    const after = transport.sent.filter((s) => s.phone === BRANDON && /Cierre de hoy/.test(s.msg.text));
    expect(after.length).toBe(2);
    expect(transport.sent.length).toBeGreaterThan(before);
  });
  it('/avisos lista los últimos y "silencia el cierre del día" apaga la preferencia', async () => {
    const r = await say(app, BRANDON, { text: '/avisos' });
    expect(r.text).toContain('Tus últimos avisos');
    expect(r.text).toContain('Cerraste el día');
    const s = await say(app, BRANDON, { text: 'silencia el cierre del día' });
    expect(s.text).toContain('silencié el cierre del día');
    const prefs = await app.inject({ method: 'GET', url: '/api/notificaciones/preferencias', headers: H });
    expect(prefs.json().prefs.cierre_dia).toBe(false);
    const a = await say(app, BRANDON, { text: 'activa el cierre del día' });
    expect(a.text).toContain('vuelve a llegarte');
  });
  it('GET /api/notificaciones y marcar leídas', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/notificaciones', headers: H });
    expect(r.statusCode).toBe(200);
    expect(r.json().items.length).toBeGreaterThanOrEqual(1);
    expect(r.json().unread).toBeGreaterThanOrEqual(1);
    const m = await app.inject({ method: 'POST', url: '/api/notificaciones/leer', headers: H, payload: {} });
    expect(m.json().marked).toBeGreaterThanOrEqual(1);
    const b = await app.inject({ method: 'GET', url: '/api/notificaciones/badge', headers: H });
    expect(b.json().unread).toBe(0);
  });
});

describe('alerta de presupuesto al registrar un gasto (70/90 · 60/80 si ingreso variable)', () => {
  it('Brandon (fijo): cruza 70 % y luego 90 %; el aviso web se encola con los números reales', async () => {
    const month = todayYmd(clock, 'America/Lima').slice(0, 7);
    await upsertBudget(db(), brandon.id, CAT_ROPA, month, 10000);
    const t1 = await createTx(db(), brandon.id, { type: 'gasto', amount_cents: 7500, category_id: CAT_ROPA, merchant: 'Zara', source: 'web', occurred_at: clock });
    const n1 = await onExpenseRegistered(db(), brandon, t1, clock);
    expect(n1.map((n) => n.kind)).toContain('presupuesto');
    const p = n1.find((n) => n.kind === 'presupuesto')!;
    expect(p.payload.title).toBe('Ropa al 75 %');
    expect(p.payload.text).toContain('S/. 75.00 de S/. 100.00');
    expect(p.channel).toBe('whatsapp');
    const t2 = await createTx(db(), brandon.id, { type: 'gasto', amount_cents: 1000, category_id: CAT_ROPA, merchant: 'Zara', source: 'web', occurred_at: clock });
    expect((await onExpenseRegistered(db(), brandon, t2, clock)).filter((n) => n.kind === 'presupuesto')).toHaveLength(0); // 85 %: no cruza nada nuevo
    const t3 = await createTx(db(), brandon.id, { type: 'gasto', amount_cents: 1000, category_id: CAT_ROPA, merchant: 'Zara', source: 'whatsapp_texto', occurred_at: clock });
    const n3 = await onExpenseRegistered(db(), brandon, t3, clock);
    const p3 = n3.find((n) => n.kind === 'presupuesto')!;
    expect(p3.payload.title).toBe('Ropa al 95 %');
    expect(p3.channel).toBe('web'); // vino por WhatsApp: el bot ya lo dijo, solo queda en la web
    expect(await totalPoints(db(), brandon.id)).toBeGreaterThanOrEqual(6); // +2 por cada registro
  });
  it('Brenda (variable): cruza al 60 %', async () => {
    brenda = (await updateUser(db(), brenda.id, { income_variable: true }))!;
    const month = todayYmd(clock, brenda.timezone).slice(0, 7);
    await upsertBudget(db(), brenda.id, CAT_TEC, month, 10000);
    const t = await createTx(db(), brenda.id, { type: 'gasto', amount_cents: 6500, category_id: CAT_TEC, merchant: 'Coolbox', source: 'web', occurred_at: clock });
    const n = await onExpenseRegistered(db(), brenda, t, clock);
    const p = n.find((x) => x.kind === 'presupuesto')!;
    expect(p).toBeTruthy();
    expect((p.payload.data as { threshold: number }).threshold).toBe(60);
    expect(p.payload.title).toBe('Tecnología al 65 %');
  });
  it('regla de 48 h: un gasto ≥ 30 % del ingreso mensual genera el aviso', async () => {
    const u = (await updateUser(db(), brandon.id, { monthly_income_cents: 300000 }))!;
    const t = await createTx(db(), u.id, { type: 'gasto', amount_cents: 120000, category_id: CAT_TEC, merchant: 'Laptop', source: 'web', occurred_at: clock });
    const n = await onExpenseRegistered(db(), u, t, clock);
    const r = n.find((x) => x.kind === 'regla_48h')!;
    expect(r.payload.title).toContain('40 % de tu ingreso');
    expect(r.payload.options?.map((o) => o.title)).toEqual(['Fue planificado', 'Avísame en 48 h']);
  });
});

describe('puntos LUCA y liga', () => {
  it('addPoints es idempotente por (kind, ref) y la liga sube por rango', async () => {
    await db().query('delete from users where phone = $1', ['51999000777']); // limpia restos de una corrida anterior
    const u = await createUser(db(), { phone: '51999000777', name: 'Puntos' });
    expect(await addPoints(db(), u.id, 'registro', 2, 'tx-1')).toBe(2);
    expect(await addPoints(db(), u.id, 'registro', 2, 'tx-1')).toBe(0);
    expect(await addPoints(db(), u.id, 'meta_cumplida', 200, 'meta-1')).toBe(200);
    expect(await addPoints(db(), u.id, 'semana_verde', 50, null)).toBe(50);
    expect(await totalPoints(db(), u.id)).toBe(252);
    expect(leagueFor(252).league.name).toBe('Aprendiz');
    expect(leagueFor(500).league.name).toBe('Ahorrador');
    expect(leagueFor(1500).league.name).toBe('Estratega'); // ligas del Preview: Aprendiz · Ahorrador · Estratega · Inversor I-II-III · Élite · Magnate
    expect(leagueFor(7000).league.name).toBe('Élite');
    expect(leagueFor(5900).league.name).toBe('Inversor III');
    expect(leagueFor(1200).to_next).toBe(300);
    await db().query('delete from users where id = $1', [u.id]);
  });
  it('medalla del mes según días en verde', () => {
    const g = (n: number, t: number) => Array.from({ length: t }, (_, i) => (i < n ? 'verde' : 'rojo') as const);
    expect(medalFor({ day_colors: g(25, 30), budget_ok: true, registered_days: 30 }).medal).toBe('campeon');
    expect(medalFor({ day_colors: g(25, 30), budget_ok: false, registered_days: 30 }).medal).toBe('destacado');
    expect(medalFor({ day_colors: g(13, 30), budget_ok: true, registered_days: 30 }).medal).toBe('logrado');
    expect(medalFor({ day_colors: [...g(0, 15), ...g(8, 15)], budget_ok: true, registered_days: 30 }).medal).toBe('resiliente');
    expect(medalFor({ day_colors: g(2, 30), budget_ok: true, registered_days: 30 }).medal).toBe('evolucionando');
  });
  it('GET /api/gamificacion y crear un reto', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/gamificacion', headers: H });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ league: { league: { name: expect.any(String) } } });
    expect(r.json().streak.record).toBeGreaterThanOrEqual(0);
    const c = await app.inject({ method: 'POST', url: '/api/gamificacion/retos', headers: H, payload: { kind: 'sin_categoria', category_id: '00000000-0000-0000-0000-000000000107', target_days: 7 } });
    expect(c.statusCode).toBe(201);
    expect(c.json().name).toBe('7 días sin Delivery');
    const bad = await app.inject({ method: 'POST', url: '/api/gamificacion/retos', headers: H, payload: { kind: 'tope_diario', category_id: CAT_ROPA } });
    expect(bad.statusCode).toBe(400);
  });
});

describe('planes: can() y contador Free', () => {
  it('matriz por plan y prueba de 7 días', () => {
    expect(can({ plan: 'free' }, 'whatsapp')).toBe(true);
    expect(can({ plan: 'free' }, 'tx_ilimitadas')).toBe(false);
    expect(can({ plan: 'free' }, 'asesor')).toBe(false);
    expect(can({ plan: 'pro' }, 'asesor')).toBe(true);
    expect(can({ plan: 'pro' }, 'compartidos')).toBe(false);
    expect(can({ plan: 'ultra' }, 'compartidos')).toBe(true);
    expect(can({ plan: 'ultra' }, 'importar_historial')).toBe(true);
    const trial = { plan: 'free' as const, plan_trial_until: new Date(Date.now() + 86400_000).toISOString() };
    expect(effectivePlan(trial)).toBe('pro');
    expect(can(trial, 'sin_anuncios')).toBe(true);
    expect(effectivePlan({ plan: 'free', plan_trial_until: new Date(Date.now() - 1000).toISOString() })).toBe('free');
    expect(freeRemaining({ plan: 'free' }, 12)).toBe(FREE_TX_LIMIT - 12);
    expect(freeRemaining({ plan: 'free' }, 80)).toBe(0);
    expect(freeRemaining({ plan: 'pro' }, 80)).toBeNull();
  });
  it('GET /api/plan en Free muestra las que quedan; POST /api/plan/probar activa Pro por 7 días', async () => {
    await app.inject({ method: 'POST', url: '/api/plan/cambiar', headers: H, payload: { plan: 'free' } });
    const r = await app.inject({ method: 'GET', url: '/api/plan', headers: H });
    expect(r.json().effective).toBe('free');
    expect(r.json().remaining_tx).toBe(Math.max(0, FREE_TX_LIMIT - r.json().used_tx));
    expect(r.json().plans.map((p: { name: string }) => p.name)).toEqual(['Free', 'Pro', 'Ultra']);
    expect(r.json().plans[1].intro).toBe('Todo lo de Free, más:');
    expect(r.json().plans[2].intro).toBe('Todo lo incluido en Pro, más:');
    const up = await app.inject({ method: 'POST', url: '/api/plan/cambiar', headers: H, payload: { plan: 'ultra' } });
    expect(up.statusCode).toBe(402);
    const t = await app.inject({ method: 'POST', url: '/api/plan/probar', headers: H });
    expect(t.statusCode).toBe(200);
    expect(t.json()).toMatchObject({ plan: 'pro', effective: 'pro', trial_active: true, remaining_tx: null });
    const again = await app.inject({ method: 'POST', url: '/api/plan/probar', headers: H });
    expect(again.statusCode).toBe(409);
  });
});

describe('configuración', () => {
  it('perfil, módulos y sesiones', async () => {
    const c = await app.inject({ method: 'GET', url: '/api/configuracion', headers: H });
    expect(c.statusCode).toBe(200);
    expect(c.json().user.name).toBe('Brandon');
    const p = await app.inject({ method: 'PATCH', url: '/api/configuracion', headers: H, payload: { email: 'brandon@correo.com', contact_phone: '+51 999 111 222', font_size: 'grande' } });
    expect(p.json().user).toMatchObject({ email: 'brandon@correo.com', contact_phone: '+51 999 111 222', font_size: 'grande' });
    const bad = await app.inject({ method: 'PATCH', url: '/api/configuracion', headers: H, payload: { timezone: 'Marte/Olimpo' } });
    expect(bad.statusCode).toBe(400);
    const m = await app.inject({ method: 'PUT', url: '/api/configuracion/modulos', headers: H, payload: { off: ['tarjetas', 'inventado', 'notificaciones'] } });
    expect(m.json().off).toEqual(['tarjetas']); // solo claves válidas; notificaciones no se apaga
    expect(isModuleOn({ modules_off: m.json().off }, 'tarjetas')).toBe(false);
    expect(isModuleOn({ modules_off: m.json().off }, 'metas')).toBe(true);
    const bot = await say(app, BRANDON, { text: 'no uso tarjetas, sácalo' });
    // la respuesta del bot sale primero; los avisos que esperaban ventana (alerta de presupuesto encolada desde la web) salen después (flushPending al final del turno)
    const lastIn = bot.items.map((m) => m.direction).lastIndexOf('in');
    const outs = bot.items.slice(lastIn + 1).filter((m) => m.direction === 'out').map((m) => (m.payload as { text?: string }).text ?? '');
    const iResp = outs.findIndex((t) => /apagué/.test(t));
    expect(iResp).toBeGreaterThanOrEqual(0);
    const iAviso = outs.findIndex((t) => /Ropa al 75 %/.test(t));
    if (iAviso >= 0) expect(iAviso).toBeGreaterThan(iResp);
    const s = await app.inject({ method: 'GET', url: '/api/configuracion/sesiones', headers: H });
    expect(s.json().items.some((x: { current: boolean }) => x.current)).toBe(true);
    const other = await login(app, BRANDON);
    const close = await app.inject({ method: 'POST', url: '/api/configuracion/sesiones/cerrar-todas', headers: H, payload: { keep_current: true } });
    expect(close.json().closed).toBeGreaterThanOrEqual(1);
    expect((await app.inject({ method: 'GET', url: '/auth/me', headers: auth(other) })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: '/auth/me', headers: H })).statusCode).toBe(200);
    const csv = await app.inject({ method: 'GET', url: '/api/configuracion/exportar', headers: H });
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.body.split('\n')[0]).toContain('fecha,tipo,monto');
    expect(csv.body).toContain('Zara');
  });
  it('borrar mi cuenta en dos pasos elimina todo lo del usuario', async () => {
    const u = await createUser(db(), { phone: '51999000888', name: 'Temporal' });
    const acc = await createAccount(db(), u.id, { name: 'Yape', kind: 'gastar', type: 'billetera', opening_balance_cents: 10000 });
    await createTx(db(), u.id, { type: 'gasto', amount_cents: 500, account_id: acc.id, category_id: CAT_ROPA, source: 'web' });
    await addPoints(db(), u.id, 'registro', 2, 'x');
    await say(app, '51999000888', { text: 'hola' });
    const h = auth(await login(app, '51999000888'));
    const noCode = await app.inject({ method: 'POST', url: '/api/configuracion/borrar-cuenta', headers: h, payload: { step: 'confirmar', code: '000000', confirm: 'BORRAR' } });
    expect(noCode.statusCode).toBe(409);
    const ask = await app.inject({ method: 'POST', url: '/api/configuracion/borrar-cuenta', headers: h, payload: { step: 'pedir' } });
    expect(ask.statusCode).toBe(200);
    const code = ask.json().code as string;
    expect(transport.sent.some((s) => s.phone === '51999000888' && s.msg.text.includes(code))).toBe(true);
    const wrong = await app.inject({ method: 'POST', url: '/api/configuracion/borrar-cuenta', headers: h, payload: { step: 'confirmar', code: '123', confirm: 'BORRAR' } });
    expect(wrong.statusCode).toBe(400);
    const ok = await app.inject({ method: 'POST', url: '/api/configuracion/borrar-cuenta', headers: h, payload: { step: 'confirmar', code, confirm: 'borrar' } });
    expect(ok.json().deleted).toBe(true);
    for (const t of ['users', 'accounts', 'transactions', 'points_ledger', 'sessions', 'notifications', 'wa_messages']) {
      const col = t === 'users' ? 'id' : 'user_id';
      const r = await db().query(`select count(*)::int as n from ${t} where ${col} = $1`, [u.id]);
      expect(r.rows[0].n, t).toBe(0);
    }
    expect((await app.inject({ method: 'GET', url: '/auth/me', headers: h })).statusCode).toBe(401);
  });
});
