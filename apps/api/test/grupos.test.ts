// Grupos de reto (v0.12): privacidad, ranking, códigos, permisos, WhatsApp y cierre de mes.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { getPool, createUser, createAccount, createTx, updateUser, listCategories, addPoints, atTime, addMonths, todayYmd, getPrefs, normalizeGroupCode, type UserRow } from '@lucabot/core';
import { makeApp, say, cleanPhones } from './helpers.js';
import { generateForUser } from '../src/modules/notificaciones-motor.js';

const T = ['51999000951', '51999000952', '51999000953'];
let app: FastifyInstance; let us: UserRow[]; let ck: string[]; const db = getPool();
const api = (i: number, method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: object) => app.inject({ method, url, payload, headers: { authorization: `Bearer ${ck[i]}` } });
/** ingreso y ahorro de una persona en un mes */
async function mes(i: number, ingreso: number, ahorro: number, at = new Date()) {
  const u = us[i];
  const d = await createAccount(db, u.id, { name: 'Débito', type: 'debito', kind: 'gastar' }); const a = await createAccount(db, u.id, { name: 'Ahorro', type: 'ahorro', kind: 'guardar' });
  const sueldo = (await listCategories(db, u.id)).find((c) => c.kind === 'ingreso')!;
  await createTx(db, u.id, { type: 'ingreso', amount_cents: ingreso, account_id: d.id, category_id: sueldo.id, occurred_at: at });
  if (ahorro) await createTx(db, u.id, { type: 'transferencia', amount_cents: ahorro, account_id: d.id, to_account_id: a.id, occurred_at: at });
}
beforeAll(async () => { app = await makeApp({}); });
afterAll(async () => { await cleanPhones(T); await app.close(); });
beforeEach(async () => {
  await cleanPhones(T); us = []; ck = [];
  for (const [i, n] of ['Brandon Rimac', 'María', 'Carlos'].entries()) { const u = await createUser(db, { phone: T[i], name: n }); await updateUser(db, u.id, { onboarded_at: new Date().toISOString() } as never); us.push(u); ck.push((await app.inject({ method: 'POST', url: '/auth/dev', payload: { phone: T[i] } })).json().session); }
});

it('códigos: se aceptan en minúsculas, con espacio o sin prefijo', () => {
  expect(['luca-7xk9', 'LUCA 7XK9', '7xk9', 'unirme luca7xk9'].map(normalizeGroupCode)).toEqual(Array(4).fill('LUCA-7XK9').map((x, i) => (i === 3 ? 'LUCA-7XK9' : x)));
  expect(normalizeGroupCode('hola')).toBe('LUCA-HOLA'); expect(normalizeGroupCode('hola amigo')).toBeNull();
});

describe('API', () => {
  it('ranking por ahorro, sin un solo monto en la respuesta', async () => {
    await mes(0, 345678, 62222); await mes(1, 987654, 217284);
    const g = (await api(0, 'POST', '/api/grupos', { name: 'Los Ahorradores' })).json(); const code = g.items[0].code;
    expect(code).toMatch(/^LUCA-[A-Z2-9]{4}$/); expect(g.items[0].tip).toContain('Comparte el código');
    expect((await api(1, 'GET', `/api/grupos/codigo/${code.toLowerCase()}`)).json()).toEqual({ name: 'Los Ahorradores', code, members: 1, already: false, goal_label: 'Mejor tasa de ahorro' });
    await api(1, 'POST', '/api/grupos/unirme', { code }); await api(2, 'POST', '/api/grupos/unirme', { code, alias: 'Charly' });
    const r = await api(0, 'GET', '/api/grupos'); const v = r.json().items[0];
    expect(v.rows.map((x: { alias: string; pos: number; saving_pct: number | null; medal: string }) => [x.alias, x.pos, x.saving_pct, x.medal])).toEqual([['María', 1, 22, '🥇'], ['Brandon', 2, 18, '🥈'], ['Charly', 3, null, '']]);
    expect(v.tip).toContain('Te faltan 4 puntos de ahorro para alcanzar a María');
    expect(r.body).not.toMatch(/cents|3456|62222|9876|217284|999000/);
  });
  it('quien no está en el grupo no lo ve ni lo toca; solo quien lo creó cambia el reto y saca gente', async () => {
    const id = (await api(0, 'POST', '/api/grupos', { name: 'Grupo' })).json().items[0].id; const code = (await api(0, 'GET', '/api/grupos')).json().items[0].code;
    expect((await api(1, 'PATCH', `/api/grupos/${id}`, { alias: 'x' })).statusCode).toBe(404);
    await api(1, 'POST', '/api/grupos/unirme', { code }); await api(1, 'POST', '/api/grupos/unirme', { code });
    expect((await api(0, 'GET', '/api/grupos')).json().items[0].members).toBe(2);
    expect((await api(1, 'PATCH', `/api/grupos/${id}`, { goal: 'pl' })).statusCode).toBe(403);
    expect((await api(1, 'DELETE', `/api/grupos/${id}/miembros/${us[0].id}`)).statusCode).toBe(403);
    await addPoints(db, us[1].id, 'x', 50); expect((await api(0, 'PATCH', `/api/grupos/${id}`, { goal: 'pl' })).json().items[0].rows[0]).toMatchObject({ alias: 'María', value: 50 });
    expect((await api(0, 'DELETE', `/api/grupos/${id}/miembros/${us[1].id}`)).json().items[0].members).toBe(1);
    expect((await api(1, 'GET', '/api/grupos')).json().items).toEqual([]);
  });
  it('si se va quien lo creó, queda a cargo el siguiente; vacío se borra', async () => {
    const it0 = (await api(0, 'POST', '/api/grupos', { name: 'Grupo' })).json().items[0]; await api(1, 'POST', '/api/grupos/unirme', { code: it0.code });
    await api(0, 'POST', `/api/grupos/${it0.id}/salir`); expect((await api(1, 'GET', '/api/grupos')).json().items[0].owner).toBe(true);
    await api(1, 'POST', `/api/grupos/${it0.id}/salir`); expect((await db.query('select 1 from challenge_groups where id = $1', [it0.id])).rowCount).toBe(0);
  });
});

it('WhatsApp: crear, avisar qué se comparte antes de entrar y ver el ranking', async () => {
  let r = await say(app, T[0], { text: 'mis grupos' }); expect(r.text).toContain('crear grupo');
  r = await say(app, T[0], { text: 'crear grupo Los Ahorradores' }); const code = r.text.match(/LUCA-\w{4}/)![0];
  r = await say(app, T[1], { text: `unirme ${code}` }); expect(r.text).toContain('Nunca tus montos');
  expect((await api(0, 'GET', '/api/grupos')).json().items[0].members).toBe(1); // todavía no entra
  r = await say(app, T[1], { button_id: `grp:join:${code}`, button_title: 'Entrar' }); expect(r.text).toContain('Los Ahorradores'); expect(r.text).toContain('*Tú*');
  r = await say(app, T[2], { text: 'unirme luca-zzz9' }); expect(r.text).toContain('No encontré un grupo');
});

it('día 1: avisa cómo quedó el mes, una vez', async () => {
  const hoy = todayYmd(new Date(), us[0].timezone); const prev = hoy.slice(0, 7); const uno = `${addMonths(prev, 1)}-01`;
  await mes(0, 100000, 30000); await mes(1, 100000, 10000);
  const code = (await api(0, 'POST', '/api/grupos', { name: 'Equipo' })).json().items[0].code; await api(1, 'POST', '/api/grupos/unirme', { code });
  for (let k = 0; k < 2; k++) for (const u of us) await generateForUser({ db, user: u, prefs: await getPrefs(db, u.id), now: atTime(uno, '10:05', u.timezone), tz: u.timezone, today: uno });
  const n = (await db.query(`select payload->>'title' as t from notifications where kind = 'grupo' and user_id = any($1::uuid[]) order by 1`, [us.map((u) => u.id)])).rows.map((x) => x.t);
  expect(n).toHaveLength(2); expect(n[0]).toContain('Ganaste'); expect(n[1]).toContain('Quedaste 2.º en Equipo');
});
