import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { closePool, getPool, findUserByPhone, lastWhatsappTx, listAccounts, listTx } from '@lucabot/core';
import { makeApp, reseed, cleanPhones, say, settle, login, auth, BRANDON } from './helpers.js';
import { cut } from '../src/wa/transports.js';
import { splitText } from '../src/bot/index.js';
import { metaTimestamp, parseMetaWebhook } from '../src/wa/inbound.js';

// Revisión final v0.7.0: límites de Meta, webhook robusto, duplicados, ids inválidos, cuentas ligadas y categoría de préstamo.
let app: FastifyInstance;
const db = () => getPool();

beforeAll(async () => {
  await reseed();
  await cleanPhones(['51900007001']);
  app = await makeApp();
});
afterAll(async () => {
  await app.close();
  await closePool();
});

describe('límites de Meta', () => {
  it('cut() no parte un emoji y cuenta puntos de código', () => {
    expect(cut('🐜 Hormiga 7 días', 20)).toBe('🐜 Hormiga 7 días');
    expect(cut('Aportar 🏖️🏖️🏖️🏖️🏖️🏖️🏖️🏖️🏖️🏖️🏖️', 10)).toBe('Aportar 🏖️');
    const r = cut('a'.repeat(19) + '😀x', 20);
    expect(r.endsWith('😀')).toBe(true); // nunca medio par sustituto
    expect([...r].length).toBe(20);
  });

  it('splitText parte por párrafo y nunca pasa el máximo', () => {
    const text = Array.from({ length: 120 }, (_, i) => `*v0.${i}*\n· línea uno del cambio ${i}\n· línea dos`).join('\n\n');
    const parts = splitText(text, 4096);
    expect(parts.length).toBeGreaterThan(1);
    for (const p of parts) expect([...p].length).toBeLessThanOrEqual(4096);
    expect(parts.join('\n\n').replace(/\s+/g, '')).toBe(text.replace(/\s+/g, ''));
  });

  it('/novedades largo llega entero, en varios mensajes de texto', async () => {
    const r = await say(app, BRANDON, { text: '/novedades' });
    const outs = r.items.filter((m) => m.direction === 'out').slice(-3);
    for (const m of outs) expect([...String((m.payload as { text: string }).text)].length).toBeLessThanOrEqual(4096);
    expect(outs.some((m) => /Primera beta privada/.test(String((m.payload as { text: string }).text)))).toBe(true);
  });

  it('un texto con botones que pasa de 1024 va en texto y los botones al final', async () => {
    const long = 'x'.repeat(1500);
    await app.bot.send(BRANDON, null, { text: long, buttons: [{ id: 'q:menu', title: 'Menú' }] });
    const r = await app.inject({ method: 'GET', url: `/sim/messages?phone=${BRANDON}&limit=2` });
    const items = r.json().items as { kind: string; payload: { text: string; options: unknown[] | null } }[];
    expect(items[0].kind).toBe('text');
    expect(items[1].kind).toBe('interactive');
    expect([...items[1].payload.text].length).toBeLessThanOrEqual(1024);
    expect(items[0].payload.text + items[1].payload.text).toBe(long);
    expect(items[1].payload.options?.length).toBe(1);
  });

  it('los botones de cantidad y de recordatorio caben en 20 caracteres', async () => {
    const r = await say(app, BRANDON, { text: '2 polos a 1234.50 con efectivo' });
    for (const o of r.options) expect([...o.title].length).toBeLessThanOrEqual(20);
    await say(app, BRANDON, { button_id: r.options[2].id });
    const l = await say(app, BRANDON, { text: 'le presté 1500 a Carlos' });
    for (const o of l.options) expect([...o.title].length).toBeLessThanOrEqual(20);
  });
});

describe('webhook de Meta robusto', () => {
  it('timestamp inválido o fuera de rango se reemplaza por ahora', () => {
    const now = new Date('2026-12-27T12:00:00Z');
    expect(metaTimestamp('abc', now)).toBe(now);
    expect(metaTimestamp('', now)).toBe(now);
    expect(metaTimestamp('99999999999999', now)).toBe(now);
    expect(metaTimestamp(String(Math.floor(now.getTime() / 1000) - 60), now).getTime()).toBe(now.getTime() - 60_000);
    const msgs = parseMetaWebhook({ entry: [{ changes: [{ value: { messages: [{ id: 'w1', from: BRANDON, timestamp: 'abc', type: 'text', text: { body: 'hola' } }] } }] }] });
    expect(Number.isNaN(msgs[0].timestamp.getTime())).toBe(false);
  });

  it('gasto con timestamp inválido se registra igual', async () => {
    const body = { entry: [{ changes: [{ value: { messages: [{ id: `wamid.ts.${Date.now()}`, from: BRANDON, timestamp: 'abc', type: 'text', text: { body: 'agua mineral 4 con efectivo' } }] } }] }] };
    const r = await app.inject({ method: 'POST', url: '/webhook/whatsapp', payload: body });
    expect(r.statusCode).toBe(200);
    await settle(app);
    const u = (await findUserByPhone(db(), BRANDON))!;
    expect((await lastWhatsappTx(db(), u.id, 1, 'agua mineral'))?.amount_cents).toBe(400);
  });

  it('el mismo wa_id entregado dos veces a la vez se procesa una sola vez', async () => {
    const id = `wamid.dup.${Date.now()}`;
    const body = { entry: [{ changes: [{ value: { messages: [{ id, from: BRANDON, timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body: 'chicle 1 con efectivo' } }] } }] }] };
    await Promise.all([1, 2, 3].map(() => app.inject({ method: 'POST', url: '/webhook/whatsapp', payload: body })));
    await settle(app);
    const u = (await findUserByPhone(db(), BRANDON))!;
    const rows = (await listTx(db(), u.id, u.timezone, { period: 'todo', q: 'chicle', limit: 10 })).rows;
    expect(rows.length).toBe(1);
    const n = await db().query(`select count(*)::int as n from wa_messages where wa_id = $1 and direction = 'in'`, [id]);
    expect(n.rows[0].n).toBe(1);
  });
});

describe('rutas con ids inválidos', () => {
  it('un id que no es UUID responde 400, no 500', async () => {
    const s = await login(app);
    for (const [method, url] of [['PATCH', '/api/accounts/abc'], ['DELETE', '/api/transactions/abc'], ['GET', '/api/compartidos/spaces/abc'], ['PATCH', '/api/goals/abc']] as const) {
      const r = await app.inject({ method, url, headers: auth(s), payload: { name: 'x' } });
      expect(r.statusCode, `${method} ${url}`).toBe(400);
    }
  });
});

describe('cuentas ligadas en patrimonio', () => {
  it('una cuenta ligada no suma dos veces en los activos', async () => {
    const s = await login(app);
    const u = (await findUserByPhone(db(), BRANDON))!;
    const accs = await listAccounts(db(), u.id);
    const yape = accs.find((a) => a.name === 'Yape')!;
    const bcp = accs.find((a) => a.name === 'Débito BCP')!;
    const before = (await app.inject({ method: 'GET', url: '/api/patrimonio', headers: auth(s) })).json();
    const link = await app.inject({ method: 'PATCH', url: `/api/cuentas/${yape.id}`, headers: auth(s), payload: { linked_to: bcp.id } });
    expect(link.statusCode).toBe(200);
    const after = (await app.inject({ method: 'GET', url: '/api/patrimonio', headers: auth(s) })).json();
    const items = (await app.inject({ method: 'GET', url: '/api/accounts', headers: auth(s) })).json().items as { is_active: boolean; linked_to: string | null; balance_cents: number }[];
    // activos de cuentas = saldos positivos de las cuentas activas sin contar las ligadas (su saldo es el de la madre)
    const esperado = items.filter((a) => a.is_active && !a.linked_to && a.balance_cents > 0).reduce((t, a) => t + a.balance_cents, 0);
    const cuentas = after.assets.filter((l: { kind: string }) => l.kind === 'cuenta').reduce((t: number, l: { amount_cents: number }) => t + l.amount_cents, 0);
    expect(cuentas).toBe(esperado);
    expect(after.assets.filter((l: { name: string }) => l.name === 'Yape').length).toBe(0);
    expect(before.assets_cents).toBeGreaterThan(0);
    await app.inject({ method: 'PATCH', url: `/api/cuentas/${yape.id}`, headers: auth(s), payload: { linked_to: null } });
  });
});

describe('paso inicio de la bienvenida', () => {
  it('un saludo o una pregunta no se toma como nombre: se repite el enlace y el botón Por aquí', async () => {
    const phone = '51900007002';
    await cleanPhones([phone]);
    process.env.WEB_ONBOARDING = '1';
    try {
      const open = await makeApp({ env: { ACCESS_MODE: 'abierto', WEB_URL: 'http://localhost:3000' } });
      await say(open, phone, { text: 'hola' });
      for (const t of ['Hola LucaBot', 'cómo funciona esto', 'quiero empezar']) {
        const r = await say(open, phone, { text: t });
        expect(r.text, t).toMatch(/entrar\//);
        expect(r.options[0]?.title).toBe('Por aquí');
      }
      const r = await say(open, phone, { text: 'Brenda' });
      expect(r.text).toMatch(/Mucho gusto, Brenda/);
      await open.close();
    } finally { process.env.WEB_ONBOARDING = '0'; }
  });
});

describe('registro vencido', () => {
  it('usuario sin cuentas cuyo registro por chat venció vuelve a arrancar en vez de registrar al vacío', async () => {
    const phone = '51900007001';
    const open = await makeApp({ env: { ACCESS_MODE: 'abierto' } });
    await say(open, phone, { text: 'hola' });
    const u = (await findUserByPhone(db(), phone))!;
    await db().query(`delete from pending_actions where user_id = $1`, [u.id]); // simula el vencimiento de los 7 días
    const r = await say(open, phone, { text: 'café 12' });
    expect(r.text).toMatch(/fijo o varía|cómo te llamas|Por aquí/);
    expect((await listTx(db(), u.id, u.timezone, { period: 'todo', limit: 5 })).rows.length).toBe(0);
    await open.close();
  });
});
