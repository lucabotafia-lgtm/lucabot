// Cierre de revisión: préstamos unificados (space_loans ↔ loans), patrimonio con préstamos, "Además prestaste" en /mes, Flujo y Reportes,
// flushPending después de responder, foto sin monto que se completa, código de 6 letras solo si se pidió, zod en pending_actions,
// módulos apagados en el bot y aviso de beta en /plan.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import {
  closePool, getPool, findUserByPhone, listLoans, loansSummary, calcularPatrimonio, patrimonio, monthSummary, createPendingAction,
  type UserRow, type Account
} from '@lucabot/core';
import { makeApp, reseed, login, auth, say, settle, BRANDON, BRENDA } from './helpers.js';

let app: FastifyInstance;
let HB: Record<string, string>;
let HR: Record<string, string>;
let brandon: UserRow; let brenda: UserRow;
const db = () => getPool();
const j = async (method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, headers: Record<string, string>, payload?: unknown) => {
  const r = await app.inject({ method, url, headers, payload: payload as Record<string, unknown> | undefined });
  return { status: r.statusCode, body: r.json() };
};
const accountsOf = async (H: Record<string, string>) => (await j('GET', '/api/accounts', H)).body.items as { id: string; name: string; type: string }[];
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

beforeAll(async () => {
  await reseed();
  app = await makeApp();
  HB = auth(await login(app, BRANDON));
  HR = auth(await login(app, BRENDA));
  brandon = (await findUserByPhone(db(), BRANDON))!;
  brenda = (await findUserByPhone(db(), BRENDA))!;
});
afterAll(async () => {
  await app.close();
  await closePool();
});

describe('1 · préstamos unificados: space_loans ↔ loans', () => {
  let spaceId: string;
  let spaceLoanId: string;
  let mirrorId: string;

  it('un consumo "me lo devuelve" aparece en /api/metas/prestamos como me_deben con la etiqueta del espacio y suma en loansSummary', async () => {
    const sp = await j('POST', '/api/compartidos/spaces', HB, { name: 'Casa', emoji: '🏠' });
    expect(sp.status).toBe(201);
    spaceId = sp.body.space.id;
    const before = await loansSummary(db(), brandon.id);
    const credito = (await accountsOf(HB)).find((a) => a.type === 'credito')!;
    const card = await j('POST', `/api/compartidos/spaces/${spaceId}/cards`, HB, { account_id: credito.id, person_name: 'Brenda', person_user_id: brenda.id, mode: 'me_devuelve' });
    expect(card.status).toBe(201);
    const r = await j('POST', `/api/compartidos/cards/${card.body.id}/consumos`, HB, { amount_cents: 12000, merchant: 'Zara' });
    expect(r.status).toBe(201);
    spaceLoanId = r.body.loan.id;
    const list = await j('GET', '/api/metas/prestamos', HB);
    const mirror = list.body.items.find((l: { space_loan_id: string | null }) => l.space_loan_id === spaceLoanId);
    expect(mirror).toMatchObject({ person: 'Brenda', direction: 'me_deben', amount_cents: 12000, balance_cents: 12000, status: 'activo', space_name: 'Casa', space_emoji: '🏠' });
    mirrorId = mirror.id;
    expect(list.body.summary.me_deben_cents - before.me_deben_cents).toBe(12000);
    // sin duplicar: una sola fila en loans por space_loan
    const n = await db().query('select count(*)::int as n from loans where space_loan_id = $1', [spaceLoanId]);
    expect(n.rows[0].n).toBe(1);
  });

  it('el bot /prestamos lo lista con el espacio', async () => {
    const r = await say(app, BRANDON, { text: '/prestamos' });
    expect(r.text).toContain('Brenda');
    expect(r.text).toContain('🏠 Casa');
  });

  it('pagar desde /prestamos (web o bot) registra el pago en space_loans', async () => {
    const pay = await j('POST', `/api/metas/prestamos/${mirrorId}/pagar`, HB, { amount_cents: 5000 });
    expect(pay.status).toBe(200);
    expect(pay.body.loan).toMatchObject({ paid_cents: 5000, status: 'activo' });
    const sl = await db().query('select paid_cents::int as paid_cents, status from space_loans where id = $1', [spaceLoanId]);
    expect(sl.rows[0]).toEqual({ paid_cents: 5000, status: 'pendiente' });
    const bot = await say(app, BRANDON, { text: 'brenda me pagó 70' });
    expect(bot.text).toContain('saldado');
    const sl2 = await db().query('select paid_cents::int as paid_cents, status from space_loans where id = $1', [spaceLoanId]);
    expect(sl2.rows[0]).toEqual({ paid_cents: 12000, status: 'pagado' });
  });

  it('pagar desde Compartidos salda también el espejo en loans', async () => {
    const credito = (await accountsOf(HB)).find((a) => a.type === 'credito')!;
    const cards = (await j('GET', `/api/compartidos/spaces/${spaceId}`, HB)).body.cards as { id: string; account_id: string }[];
    const r = await j('POST', `/api/compartidos/cards/${cards.find((c) => c.account_id === credito.id)!.id}/consumos`, HB, { amount_cents: 3000, merchant: 'Metro' });
    const pay = await j('POST', `/api/compartidos/loans/${r.body.loan.id}/pay`, HB, { amount_cents: 3000 });
    expect(pay.body.status).toBe('pagado');
    const mirror = (await listLoans(db(), brandon.id)).find((l) => l.space_loan_id === r.body.loan.id)!;
    expect(mirror).toMatchObject({ paid_cents: 3000, status: 'saldado' });
    expect(mirror.settled_at).not.toBeNull();
  });
});

describe('2 · patrimonio con préstamos', () => {
  it('calcularPatrimonio: me_deben pendiente = activo "Por cobrar"; debo pendiente = pasivo "Por pagar"; saldados no cuentan', () => {
    const yape = { id: 'a', name: 'Yape', kind: 'gastar', type: 'billetera', balance_cents: 10000, is_active: true, linked_to: null } as unknown as Account;
    const p = calcularPatrimonio([yape], [], [], [
      { direction: 'me_deben', amount_cents: 20000, paid_cents: 5000, status: 'activo' },
      { direction: 'me_deben', amount_cents: 9000, paid_cents: 9000, status: 'saldado' },
      { direction: 'debo', amount_cents: 7000, paid_cents: 1000, status: 'activo' }
    ]);
    expect(p.assets.find((l) => l.key === 'loans:me_deben')).toMatchObject({ name: 'Por cobrar (préstamos)', amount_cents: 15000, kind: 'prestamo' });
    expect(p.liabilities.find((l) => l.key === 'loans:debo')).toMatchObject({ name: 'Por pagar (préstamos)', amount_cents: 6000, kind: 'prestamo' });
    expect(p.assets_cents).toBe(25000);
    expect(p.liabilities_cents).toBe(6000);
    expect(p.net_cents).toBe(19000);
    expect(p.detail).toMatchObject({ por_cobrar: 15000, por_pagar: 6000 });
  });
  it('patrimonio() lee los préstamos activos del usuario (incluye espejos de compartidos)', async () => {
    const r = await j('POST', '/api/metas/prestamos', HB, { person: 'Carlos', direction: 'me_deben', amount_cents: 20000, register_tx: false });
    expect(r.status).toBe(201);
    const d = await j('POST', '/api/metas/prestamos', HB, { person: 'Tía', direction: 'debo', amount_cents: 4000, register_tx: false });
    expect(d.status).toBe(201);
    const p = await patrimonio(db(), brandon, new Date());
    const sum = await loansSummary(db(), brandon.id);
    expect(p.assets.find((l) => l.key === 'loans:me_deben')?.amount_cents).toBe(sum.me_deben_cents);
    expect(p.liabilities.find((l) => l.key === 'loans:debo')?.amount_cents).toBe(sum.debo_cents);
    const api = await j('GET', '/api/patrimonio', HB);
    expect(api.body.assets.some((l: { key: string }) => l.key === 'loans:me_deben')).toBe(true);
  });
});

describe('3 · préstamo otorgado y deuda devuelta no son gasto', () => {
  it('/mes, Flujo y Reportes dejan fuera de expense_cents lo prestado y lo devuelto, y lo muestran aparte', async () => {
    const s0 = await monthSummary(db(), brandon, new Date());
    const bot = await say(app, BRANDON, { text: 'le presté 150 a mario' });
    expect(bot.text).toContain('Anotado');
    // devolución de una deuda que me hicieron ("Deuda devuelta", simétrica de "Deuda contraída")
    const d = await j('POST', '/api/metas/prestamos', HB, { person: 'Rosa', direction: 'debo', amount_cents: 10000 });
    const pay = await j('POST', `/api/metas/prestamos/${d.body.id}/pagar`, HB, { amount_cents: 4000 });
    expect(pay.status).toBe(200);
    const s1 = await monthSummary(db(), brandon, new Date());
    expect(s1.expense_cents).toBe(s0.expense_cents);
    expect(s1.expense_other_cents - s0.expense_other_cents).toBe(15000 + 4000);
    expect(s1.spent_by_category.get('00000000-0000-0000-0000-000000000119')).toBeUndefined();
    expect(s1.spent_by_category.get('00000000-0000-0000-0000-000000000120')).toBeUndefined();
    const mes = await say(app, BRANDON, { text: '/mes' });
    expect(mes.text).toContain('Además prestaste o devolviste');
    expect(mes.text).toContain(`Gastos: S/. ${Math.round(s1.expense_cents / 100).toLocaleString('en-US')}`);
    const flow = await j('GET', '/api/flow?period=mes', HB);
    expect(flow.body.totals.expense_cents).toBe(s1.expense_cents);
    expect(flow.body.totals.expense_other_cents).toBe(s1.expense_other_cents);
    expect(flow.body.by_category.some((c: { category: { id: string } }) => c.category.id === '00000000-0000-0000-0000-000000000119')).toBe(false);
    const rep = await j('GET', '/api/reportes/resumen?period=mes', HB);
    expect(rep.body.gastos.total_cents).toBe(s1.expense_cents);
    expect(rep.body.gastos.other_total_cents).toBe(s1.expense_other_cents);
    expect(rep.body.gastos.other_lines.map((l: { name: string }) => l.name).sort()).toEqual(['Deuda devuelta', 'Préstamo otorgado']);
    expect(rep.body.gastos.lines.some((l: { name: string }) => l.name === 'Préstamo otorgado')).toBe(false);
  });
});

describe('4 · flushPending después de responder', () => {
  it('un aviso en espera sale después de la respuesta del bot, nunca antes', async () => {
    await db().query(
      `insert into notifications (user_id, kind, due_at, status, window_ok, payload) values ($1, 'pago_proximo', now() - interval '1 minute', 'esperando_ventana', false, $2::jsonb)`,
      [brandon.id, JSON.stringify({ title: 'Aviso de prueba', text: 'AVISO-PRUEBA-ORDEN', emoji: '📅', options: [{ id: 'notif:ok', title: 'Ok' }] })]
    );
    const r = await say(app, BRANDON, { text: '/saldo' });
    await settle(app);
    const lastIn = r.items.map((m) => m.direction).lastIndexOf('in');
    const outs = r.items.slice(lastIn + 1).filter((m) => m.direction === 'out').map((m) => (m.payload as { text?: string }).text ?? '');
    const iResp = outs.findIndex((t) => /Disponible|Saldo|Libre/i.test(t));
    const iAviso = outs.findIndex((t) => t.includes('AVISO-PRUEBA-ORDEN'));
    expect(iResp).toBeGreaterThanOrEqual(0);
    expect(iAviso).toBeGreaterThan(iResp);
  });
});

describe('5 · foto sin monto', () => {
  it('el siguiente gasto con monto (dentro de 2 h) completa el movimiento de la foto en vez de crear otro', async () => {
    const before = (await db().query(`select count(*)::int as n from transactions where user_id = $1`, [brandon.id])).rows[0].n as number;
    const foto = await say(app, BRANDON, { image_base64: PNG, mime: 'image/png' });
    expect(foto.text).toMatch(/Por confirmar/);
    const ph = await db().query(`select id from transactions where user_id = $1 and source = 'whatsapp_foto' and amount_cents = 0 order by created_at desc limit 1`, [brandon.id]);
    const txId = ph.rows[0].id as string;
    const pa = await db().query(`select id from pending_actions where user_id = $1 and kind = 'foto_pendiente'`, [brandon.id]);
    expect(pa.rowCount).toBe(1);
    const r = await say(app, BRANDON, { text: 'plaza vea 85 con yape' });
    expect(r.text).toContain('✅ Completé la foto');
    const tx = (await db().query(`select amount_cents::int as amount_cents, status, source, merchant from transactions where id = $1`, [txId])).rows[0];
    expect(tx).toMatchObject({ amount_cents: 8500, source: 'whatsapp_foto' });
    expect(tx.status).not.toBe('por_confirmar');
    const after = (await db().query(`select count(*)::int as n from transactions where user_id = $1`, [brandon.id])).rows[0].n as number;
    expect(after - before).toBe(1); // la foto y el gasto son el mismo movimiento
    expect((await db().query(`select count(*)::int as n from pending_actions where user_id = $1 and kind = 'foto_pendiente'`, [brandon.id])).rows[0].n).toBe(0);
  });
  it('pasadas las 2 h, el gasto se crea normal', async () => {
    await say(app, BRANDON, { image_base64: PNG, mime: 'image/png' });
    await db().query(`update pending_actions set expires_at = now() - interval '1 minute' where user_id = $1 and kind = 'foto_pendiente'`, [brandon.id]);
    const before = (await db().query(`select count(*)::int as n from transactions where user_id = $1`, [brandon.id])).rows[0].n as number;
    const r = await say(app, BRANDON, { text: 'farmacia 23 con yape' });
    expect(r.text).not.toContain('Completé la foto');
    expect(r.text).toContain('✅');
    const after = (await db().query(`select count(*)::int as n from transactions where user_id = $1`, [brandon.id])).rows[0].n as number;
    expect(after - before).toBe(1);
    const ph = await db().query(`select count(*)::int as n from transactions where user_id = $1 and source = 'whatsapp_foto' and amount_cents = 0 and status = 'por_confirmar'`, [brandon.id]);
    expect(ph.rows[0].n).toBeGreaterThanOrEqual(1); // la foto vieja sigue por confirmar
  });
});

describe('6 · compartidos: código de 6 letras solo si se pidió', () => {
  let code: string;
  it('seis letras sueltas sin estado no se toman como código; "código ABCDEF" explícito sí funciona', async () => {
    const sp = await j('POST', '/api/compartidos/spaces', HB, { name: 'Viaje', emoji: '✈️' });
    code = sp.body.invite.code;
    const loose = await say(app, BRENDA, { text: code.toLowerCase() });
    expect(loose.text).not.toMatch(/Ya estás en/);
    expect((await j('GET', '/api/compartidos', HR)).body.spaces.some((s: { name: string }) => s.name === 'Viaje')).toBe(false);
    const explicit = await say(app, BRENDA, { text: `código ${code}` });
    expect(explicit.text).toMatch(/Ya estás en \*Viaje\*/);
  });
  it('"tengo un código" (o el botón) deja esperando_codigo y acepta las letras en el siguiente mensaje', async () => {
    const sp = await j('POST', '/api/compartidos/spaces', HB, { name: 'Oficina', emoji: '🏢' });
    const c2 = sp.body.invite.code as string;
    const ask = await say(app, BRENDA, { text: 'tengo un código' });
    expect(ask.text).toMatch(/6 letras/);
    expect((await db().query(`select count(*)::int as n from pending_actions where user_id = $1 and kind = 'esperando_codigo'`, [brenda.id])).rows[0].n).toBe(1);
    const joined = await say(app, BRENDA, { text: c2 });
    expect(joined.text).toMatch(/Ya estás en \*Oficina\*/);
    expect((await db().query(`select count(*)::int as n from pending_actions where user_id = $1 and kind = 'esperando_codigo'`, [brenda.id])).rows[0].n).toBe(0);
  });
});

describe('7 · pending_actions validadas con zod', () => {
  it('un payload corrupto no rompe: se descarta y se pide el gasto de nuevo', async () => {
    const pa = await createPendingAction(db(), brandon.id, 'cantidad', { prepared: { type: 'gasto' }, quantity: 'dos' });
    const r = await say(app, BRANDON, { button_id: `pa:${pa.id}:total`, button_title: 'Sí' });
    expect(r.text).toContain('No pude recuperar esa acción pendiente');
    expect((await db().query('select count(*)::int as n from pending_actions where id = $1', [pa.id])).rows[0].n).toBe(0);
  });
  it('un kind desconocido tampoco rompe', async () => {
    const pa = await createPendingAction(db(), brandon.id, 'cosa_rara', { x: 1 });
    const r = await say(app, BRANDON, { button_id: `pa:${pa.id}:si`, button_title: 'Sí' });
    expect(r.text).toContain('ya no está vigente');
  });
  it('el flujo normal sigue igual: "2 polos a 30" pregunta y registra', async () => {
    const q = await say(app, BRANDON, { text: '2 polos a 30 con yape' });
    expect(q.text).toContain('¿Fueron');
    const r = await say(app, BRANDON, { button_id: q.options[1].id, button_title: q.options[1].title });
    expect(r.text).toContain('S/. 60.00');
  });
});

describe('8 · módulos apagados en el bot', () => {
  it('apagado: no sale en /menu y el comando avisa cómo prenderlo; la API no se bloquea', async () => {
    const on = await say(app, BRANDON, { text: '/menu' });
    expect(on.text).toContain('/prestamos');
    // Calendario y Asesor IA ya no se pueden apagar (ronda de completitud, D.17): se prueba con Patrimonio
    const m = await j('PUT', '/api/configuracion/modulos', HB, { off: ['prestamos', 'patrimonio', 'asesor', 'calendario'] });
    expect(m.body.off.sort()).toEqual(['patrimonio', 'prestamos']);
    const menu = await say(app, BRANDON, { text: '/menu' });
    expect(menu.text).not.toContain('/prestamos');
    expect(menu.text).not.toContain('/patrimonio');
    expect(menu.text).toContain('/metas');
    expect(menu.text).toContain('/calendario');
    const cmd = await say(app, BRANDON, { text: '/prestamos' });
    expect(cmd.text).toBe('Tienes apagado 🤝 Préstamos. Lo prendes con "prende préstamos" o en Configuración › Módulos.');
    const cmd2 = await say(app, BRANDON, { text: 'patrimonio' });
    expect(cmd2.text).toContain('Tienes apagado 💎 Patrimonio');
    expect((await j('GET', '/api/metas/prestamos', HB)).status).toBe(200);
    // se prende por chat y vuelve
    const prende = await say(app, BRANDON, { text: 'prende préstamos' });
    expect(prende.text).toContain('prendí');
    const back = await say(app, BRANDON, { text: '/prestamos' });
    expect(back.text).toContain('Préstamos');
    expect(back.text).not.toContain('Tienes apagado');
    await j('PUT', '/api/configuracion/modulos', HB, { off: [] });
  });
});

describe('9 · planes en beta', () => {
  it('/plan y GET /api/plan dicen que en la beta todo está incluido', async () => {
    const r = await say(app, BRANDON, { text: '/plan' });
    expect(r.text).toContain('En la beta todo está incluido');
    const api = await j('GET', '/api/plan', HB);
    expect(api.body).toMatchObject({ beta: true, beta_text: 'En la beta todo está incluido' });
  });
});
