import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { makeApp, reseed, say, BRANDON } from './helpers.js';
import { getPool, closePool } from '@lucabot/core';
import type { GeminiClient } from '../src/bot/gemini.js';

const lector = (merchant: string, amount: number): GeminiClient => ({
  async understand(input) {
    if (!input.image) return null;
    return { intent: 'registrar', source: 'gemini', items: [{ type: 'gasto', amount, currency: 'PEN', merchant, category_hint: 'Comida › Supermercado', account_hint: 'BBVA' }] };
  }
});
const foto = Buffer.alloc(300, 1).toString('base64');
const uid = async () => (await getPool().query('select id from users where phone=$1', [BRANDON])).rows[0].id as string;
const ultimo = async () => (await getPool().query(`select c.name cat, t.note, t.merchant from transactions t left join categories c on c.id=t.category_id where t.user_id=$1 order by t.created_at desc limit 1`, [await uid()])).rows[0];

describe('Texto junto a la foto', () => {
  let app: FastifyInstance;
  beforeAll(async () => { await reseed(); });
  afterAll(async () => { await app?.close(); await closePool(); });

  it.each([['Regalo amochito', 89.9, 'Regalos'], ['cena con brenda', 71.3, 'Almuerzo trabajo'], ['🎁', 64.2, 'Supermercado'], [undefined, 53.1, 'Supermercado']])('Metro + %s → %s %s', async (caption, monto, cat) => {
    app = await makeApp({ gemini: lector('Metro', monto as number) });
    const r = await say(app, BRANDON, { image_base64: foto, mime: 'image/png', ...(caption ? { text: caption } : {}) });
    const t = await ultimo();
    expect(r.text).toContain('Metro');
    expect(t.cat).toBe(cat);
    if (caption) expect(t.note).toContain(caption);
    await app.close();
  });

  it('cambiar a Regalos no aprende el comercio', async () => {
    app = await makeApp({ gemini: lector('Tienda Rara', 41) });
    await say(app, BRANDON, { image_base64: foto, mime: 'image/png' });
    const r = await say(app, BRANDON, { text: 'era regalos' });
    expect((await ultimo()).cat).toBe('Regalos');
    expect(r.text).not.toMatch(/La próxima vez/);
    await app.close();
  });

  it('/dia y /mes sin presupuesto no muestran "de S/. 0"', async () => {
    await getPool().query('delete from budgets where user_id=$1', [await uid()]);
    app = await makeApp();
    for (const q of ['/dia', '/mes']) {
      const r = await say(app, BRANDON, { text: q });
      expect(r.text).toMatch(/Aún no tienes presupuesto/);
      expect(r.text).not.toMatch(/de S\/\. 0\b/);
    }
  });
});
