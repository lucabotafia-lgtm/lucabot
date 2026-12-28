import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { makeApp, say, cleanPhones, BRENDA } from './helpers.js';
import { getPool, closePool, createUser, createAccount, listAccounts, listCardLabels, resolveCardLabel, setCuentasModo, expandLast4, updateUser } from '@lucabot/core';
import type { GeminiClient } from '../src/bot/gemini.js';

const TEL = '51900000948';
let monto = 20;
const lector = (card_label: string | null): GeminiClient => ({
  async understand(input) {
    if (!input.image) return null;
    return { intent: 'registrar', source: 'gemini', items: [{ type: 'gasto', amount: ++monto, currency: 'PEN', merchant: `Tienda ${monto}`, category_hint: 'Ropa', account_hint: 'BBVA', card_label }] };
  }
});
const foto = { image_base64: Buffer.alloc(300, 1).toString('base64'), mime: 'image/png' };

describe('Modo Práctico / Detallado y nombres de tarjeta', () => {
  let app: FastifyInstance; let uid = '';
  const cuenta = async () => (await getPool().query('select a.name from transactions t join accounts a on a.id=t.account_id where t.user_id=$1 order by t.created_at desc limit 1', [uid])).rows[0]?.name;
  const cambia = async (label: string | null) => { await app?.close(); app = await makeApp({ gemini: lector(label) }); };
  beforeEach(async () => {
    await cleanPhones([TEL]);
    const u = await createUser(getPool(), { phone: TEL, name: 'Ana' }); uid = u.id;
    await updateUser(getPool(), uid, { onboarded_at: new Date().toISOString() });
    await createAccount(getPool(), uid, { name: 'Efectivo', kind: 'gastar', type: 'efectivo' });
    await createAccount(getPool(), uid, { name: 'BBVA 2185', bank: 'BBVA', kind: 'gastar', type: 'debito' });
    await createAccount(getPool(), uid, { name: 'BBVA 3498', bank: 'BBVA', kind: 'gastar', type: 'debito' });
    await createAccount(getPool(), uid, { name: 'Tarjeta Black', kind: 'gastar', type: 'credito' });
  });
  afterAll(async () => { await app?.close(); await cleanPhones([TEL]); await closePool(); });

  it('Práctico: débito va a la primera del banco sin preguntar; Signature va al crédito', async () => {
    await cambia('BBVA COMPRAS');
    let r = await say(app, TEL, foto);
    expect(await cuenta()).toBe('BBVA 2185');
    expect(r.text).not.toMatch(/primera vez/);
    await cambia('BBVA Signature');
    r = await say(app, TEL, foto);
    expect(await cuenta()).toBe('Tarjeta Black');
  });

  it('Detallado: pregunta una vez, corrige el gasto y después va directo', async () => {
    await cambia('BBVA COMPRAS');
    expect((await say(app, TEL, { text: 'modo detallado' })).text).toMatch(/Modo Detallado/);
    const q = await say(app, TEL, foto);
    expect(q.text).toMatch(/primera vez que veo la tarjeta \*BBVA COMPRAS\*/);
    expect(q.options.map((o) => o.title)).toEqual(['BBVA 2185', 'BBVA 3498']);
    const ok = await say(app, TEL, { button_id: q.options[1].id });
    expect(ok.text).toMatch(/BBVA COMPRAS\* → BBVA 3498/);
    expect(await cuenta()).toBe('BBVA 3498');
    const r = await say(app, TEL, foto);
    expect(r.text).not.toMatch(/primera vez/);
    expect(await cuenta()).toBe('BBVA 3498');
    // lo que escribe junto a la foto manda sobre lo aprendido
    await say(app, TEL, { ...foto, text: 'polo, con la 2185' });
    expect(await cuenta()).toBe('BBVA 2185');
  });

  it('crédito y débito del mismo banco con nombre ambiguo: pregunta también en Práctico', async () => {
    await createAccount(getPool(), uid, { name: 'Crédito BBVA', bank: 'BBVA', kind: 'gastar', type: 'credito' });
    await cambia('BBVA Mundo');
    const q = await say(app, TEL, foto);
    expect(q.text).toMatch(/primera vez/);
    expect(q.options.map((o) => o.title)).toContain('Crédito BBVA');
  });

  it('una tarjeta de crédito nunca cae en silencio en el débito', async () => {
    const acc = (await listAccounts(getPool(), uid)).filter((a) => a.type !== 'credito');
    for (const m of ['practico', 'detallado'] as const) expect(resolveCardLabel('BBVA Signature', acc, [], m)?.status).toBe('preguntar');
  });

  it('sin nombre de tarjeta sigue como antes, y por texto entiende los 4 dígitos', async () => {
    await cambia(null);
    expect((await say(app, TEL, foto)).text).not.toMatch(/primera vez/);
    await say(app, TEL, { text: 'café 12 con la 3498' });
    expect(await cuenta()).toBe('BBVA 3498');
    expect((await getPool().query('select amount_cents from transactions where user_id=$1 order by created_at desc limit 1', [uid])).rows[0].amount_cents).toBe(1200);
    const acc = await listAccounts(getPool(), uid);
    expect(expandLast4('pagué 2185 en 2024 con la 9999', acc)).toBe('pagué 2185 en 2024 con la 9999');
  });

  it('API: modo, cambiar y olvidar una tarjeta, solo del dueño', async () => {
    await cambia('BBVA COMPRAS'); await setCuentasModo(getPool(), uid, 'detallado');
    const q = await say(app, TEL, foto); await say(app, TEL, { button_id: q.options[0].id });
    expect((await app.inject({ method: 'GET', url: '/api/cuentas/modo' })).statusCode).toBe(401);
    expect(await listCardLabels(getPool(), uid)).toHaveLength(1);
    const [l] = await listCardLabels(getPool(), uid);
    const acc = await listAccounts(getPool(), uid);
    const h = async (phone: string) => ({ authorization: `Bearer ${(await app.inject({ method: 'POST', url: '/auth/dev', payload: { phone } })).json().session}` });
    const mio = await h(TEL), otro = await h(BRENDA);
    expect((await app.inject({ method: 'GET', url: '/api/cuentas/modo', headers: mio })).json()).toMatchObject({ modo: 'detallado', tarjetas: [{ label: 'BBVA COMPRAS' }] });
    expect((await app.inject({ method: 'DELETE', url: `/api/cuentas/tarjetas/${l.id}`, headers: otro })).statusCode).toBe(404);
    const c = acc.find((a) => a.name === 'BBVA 3498')!;
    expect((await app.inject({ method: 'PATCH', url: `/api/cuentas/tarjetas/${l.id}`, headers: mio, payload: { account_id: c.id } })).json().tarjetas[0].account_id).toBe(c.id);
    expect((await app.inject({ method: 'PUT', url: '/api/cuentas/modo', headers: mio, payload: { modo: 'practico' } })).json().modo).toBe('practico');
    expect((await app.inject({ method: 'DELETE', url: `/api/cuentas/tarjetas/${l.id}`, headers: mio })).json().tarjetas).toEqual([]);
  });
});
