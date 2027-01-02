// Historial importado: pinta el calendario (monto, color contra el promedio y puntito del pago fijo real) pero no llena rachas.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { closePool, getPool, createUser, deleteUserByPhone, createAccount, createTx, createCommitment, todayYmd, addMonths, atTime, monthOf } from '@lucabot/core';
import { makeApp, login, auth } from './helpers.js';

const PHONE = '51900000797', VIVIENDA = '00000000-0000-0000-0000-000000000101', COMIDA = '00000000-0000-0000-0000-000000000102';
let app: FastifyInstance, H: Record<string, string>, mes: string, today: string;
beforeAll(async () => {
  const db = getPool();
  await deleteUserByPhone(db, PHONE);
  const u = await createUser(db, { phone: PHONE, name: 'Hist' });
  today = todayYmd(new Date(), u.timezone); mes = addMonths(monthOf(today), -1);
  const a = await createAccount(db, u.id, { name: 'BCP', bank: 'BCP', kind: 'gastar', type: 'debito', opening_balance_cents: 0, sort_order: 1 });
  const tx = (d: string, c: number, cat: string) => createTx(db, u.id, { type: 'gasto', amount_cents: c, account_id: a.id, category_id: cat, occurred_at: atTime(d, '12:00', u.timezone), source: 'importado' });
  for (let d = 1; d <= 10; d++) await tx(`${mes}-${String(d).padStart(2, '0')}`, d === 7 ? 20000 : 5000, COMIDA);
  await tx(`${mes}-06`, 140000, VIVIENDA);
  await createCommitment(db, u.id, { name: 'Gimnasio', amount_cents: 9900, frequency: 'mensual', due_day: 12 });
  app = await makeApp(); H = auth(await login(app, PHONE));
});
afterAll(async () => { await app.close(); await closePool(); });

describe('Calendario con historial importado', () => {
  it('pinta el mes, marca el pago fijo real y no repite hacia atrás el que se anotó hoy', async () => {
    const r = (await app.inject({ method: 'GET', url: `/api/metas/calendario?mes=${mes}`, headers: H })).json();
    const d = (n: number) => r.days[n - 1];
    expect([d(1).spent_cents, d(7).color, d(6).fixed_spent, d(1).fixed_spent, d(12).payments.length]).toEqual([5000, 'rojo', true, undefined, 0]);
    expect(r.days.filter((x: { color: string | null }) => x.color).length).toBe(r.days.length);
    expect([r.streak_days, r.record_days, r.streak_registro_days, r.record_registro_days, r.tracked_days]).toEqual([0, 0, 0, 0, 0]);
  });
});
