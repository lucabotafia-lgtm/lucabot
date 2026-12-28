import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { makeApp, reseed, say, settle, BRANDON } from './helpers.js';
import { getPool, closePool } from '@lucabot/core';
import type { GeminiClient } from '../src/bot/gemini.js';

/** Lector falso: no entiende texto (deja las reglas) y transcribe lo que se le indique */
function fakeGemini(transcript: string | null): GeminiClient {
  return {
    async understand() { return null; },
    async transcribe() { return transcript; }
  };
}

describe('Audios de WhatsApp', () => {
  let app: FastifyInstance;
  beforeAll(async () => { await reseed(); });
  afterAll(async () => { await app?.close(); await closePool(); });

  it('un audio que dice "café 12 con yape" se registra como gasto con origen audio', async () => {
    app = await makeApp({ gemini: fakeGemini('café 12 con yape') });
    const before = Number((await getPool().query(`select count(*) from transactions t join users u on u.id = t.user_id where u.phone = $1`, [BRANDON])).rows[0].count);
    const r = await say(app, BRANDON, { audio: true });
    await settle(app);
    const outs = r.items.filter((m) => m.direction === 'out').map((m) => ((m.payload ?? {}) as { text?: string }).text ?? '');
    expect(outs[0]).toMatch(/🎙️ Entendí: _"café 12 con yape"_/);
    expect(r.text).toMatch(/Café/);
    const rows = (await getPool().query(`select t.source, t.amount_home_cents from transactions t join users u on u.id = t.user_id where u.phone = $1 order by t.created_at desc limit 1`, [BRANDON])).rows;
    expect(rows[0].source).toBe('whatsapp_audio');
    expect(Number(rows[0].amount_home_cents)).toBe(1200);
    const after = Number((await getPool().query(`select count(*) from transactions t join users u on u.id = t.user_id where u.phone = $1`, [BRANDON])).rows[0].count);
    expect(after).toBe(before + 1);
    await app.close();
  });

  it('un audio que no se entiende queda Por confirmar y pide repetirlo', async () => {
    app = await makeApp({ gemini: fakeGemini(null) });
    const r = await say(app, BRANDON, { audio: true });
    expect(r.text).toMatch(/No logré entender el audio/);
    const rows = (await getPool().query(`select t.status, t.source from transactions t join users u on u.id = t.user_id where u.phone = $1 order by t.created_at desc limit 1`, [BRANDON])).rows;
    expect(rows[0]).toMatchObject({ status: 'por_confirmar', source: 'whatsapp_audio' });
    await app.close();
  });

  it('un audio con una consulta ("cuánto llevo hoy") responde la consulta sin registrar nada', async () => {
    app = await makeApp({ gemini: fakeGemini('/saldo') });
    const before = Number((await getPool().query(`select count(*) from transactions t join users u on u.id = t.user_id where u.phone = $1`, [BRANDON])).rows[0].count);
    const r = await say(app, BRANDON, { audio: true });
    expect(r.text).toMatch(/Disponible|disponibles|Tu plata/i);
    const after = Number((await getPool().query(`select count(*) from transactions t join users u on u.id = t.user_id where u.phone = $1`, [BRANDON])).rows[0].count);
    expect(after).toBe(before);
  });
});
