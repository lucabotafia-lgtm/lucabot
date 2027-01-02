// Las subcategorías de comida que crea el usuario se reconocen aunque las escriba a su manera
import { it, expect, beforeAll, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { getPool, closePool, createUser, deleteUserByPhone, createAccount, createCategory, listCategories, listTx, categoryIndex } from '@lucabot/core';
import { categorize } from '../src/bot/categorize.js';
import { makeApp, say, settle, MemoryTransport } from './helpers.js';
const db = getPool(); const T = '51900000875'; let app: FastifyInstance; let uid: string;
beforeAll(async () => {
  await deleteUserByPhone(db, T); app = await makeApp({ transport: new MemoryTransport(true), env: { ACCESS_MODE: 'abierto' } });
  uid = (await createUser(db, { phone: T, name: 'Z', monthly_income_cents: 500000 })).id; await db.query('update users set onboarded_at = now() where id = $1', [uid]);
  await createAccount(db, uid, { name: 'BCP', bank: 'BCP', kind: 'gastar', type: 'debito', opening_balance_cents: 100000 });
  const c = (await listCategories(db, uid)).find((x) => x.name === 'Comida' && !x.parent_id)!;
  for (const n of ['Comidas grupales', 'Comida en familia']) await createCategory(db, uid, { kind: 'gasto', name: n, emoji: '🍻', parent_id: c.id } as never);
});
afterAll(async () => { await deleteUserByPhone(db, T); await app.close(); await closePool(); });
it.each([['comida grupal 120', 'Comidas grupales'], ['almuerzo grupal 80', 'Comidas grupales'], ['almuerzo en grupo 81', 'Comidas grupales'], ['cena 60 comida grupal', 'Comidas grupales'], ['comida en familia 90', 'Comida en familia'], ['comida familiar 70', 'Comida en familia'], ['cena en familia 75', 'Comida en familia'], ['almuerzo 25', 'Almuerzo trabajo'], ['cena 41', 'Restaurantes'], ['regalo familia 33', 'Regalos']])('%s', async (t, cat) => {
  await say(app, T, { text: t }); await settle(app); const c = Number(t.match(/\d+/)![0]) * 100;
  expect((await listTx(db, uid, 'America/Lima', { period: 'todo' })).items.find((x) => x.amount_cents === c)?.category?.name).toBe(cat);
});
it('junto a la foto del voucher', async () => {
  const idx = await categoryIndex(db, uid); const f = (caption: string) => categorize({ type: 'gasto', amount: 100, currency: 'PEN', merchant: 'Longhorn', caption } as never, idx, []).category?.name;
  expect([f('comida grupal'), f('almuerzo en familia'), f('cena con mi amochito')]).toEqual(['Comidas grupales', 'Comida en familia', 'Restaurantes']);
});
