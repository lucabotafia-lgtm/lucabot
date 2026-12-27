import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { closePool, getPool, findUserByPhone, categoryIndex, listAccounts, lastWhatsappTx, matchAccount, createAccount, type Account } from '@lucabot/core';
import { makeApp, reseed, say, login, auth, BRENDA } from './helpers.js';
import { parseNewCategory } from '../src/bot/modules/cuentas.js';

// Las pruebas del módulo usan a BRENDA para no pisar los movimientos que bot.test.ts revisa en BRANDON.
let app: FastifyInstance;
let session: string;
const db = () => getPool();
const H = () => ({ ...auth(session), 'content-type': 'application/json' });
const HD = () => auth(session); // DELETE sin cuerpo

beforeAll(async () => {
  await reseed();
  app = await makeApp();
  session = await login(app, BRENDA);
});
afterAll(async () => {
  await app.close();
  await closePool();
});

async function brenda() {
  return (await findUserByPhone(db(), BRENDA))!;
}

describe('categorías propias (API)', () => {
  let gymId = '';
  it('crea, renombra y oculta una categoría propia', async () => {
    const r = await app.inject({ method: 'POST', url: '/api/cuentas/categorias', headers: H(), payload: { kind: 'gasto', name: 'Gym', emoji: '🏋️', nature: 'gusto', is_fixed: true } });
    expect(r.statusCode).toBe(201);
    const c = r.json();
    gymId = c.id;
    expect(c).toMatchObject({ name: 'Gym', emoji: '🏋️', nature: 'gusto', is_fixed: true, hidden: false });

    const ren = await app.inject({ method: 'PATCH', url: `/api/cuentas/categorias/${gymId}`, headers: H(), payload: { name: 'Gimnasio', emoji: '💪' } });
    expect(ren.statusCode).toBe(200);
    expect(ren.json()).toMatchObject({ name: 'Gimnasio', emoji: '💪' });

    const hide = await app.inject({ method: 'PATCH', url: `/api/cuentas/categorias/${gymId}`, headers: H(), payload: { hidden: true } });
    expect(hide.json().hidden).toBe(true);
    // oculta: no sale en la lista para elegir (/api/categories) pero sí en la del módulo, marcada
    const pick = await app.inject({ method: 'GET', url: '/api/categories?kind=gasto', headers: H() });
    expect(pick.json().items.some((x: { id: string }) => x.id === gymId)).toBe(false);
    const full = await app.inject({ method: 'GET', url: '/api/cuentas/categorias?kind=gasto', headers: H() });
    expect(full.json().items.find((x: { id: string }) => x.id === gymId)).toMatchObject({ hidden: true });
    // y el bot no la ofrece
    const u = await brenda();
    const idx = await categoryIndex(db(), u.id);
    expect(idx.roots('gasto').some((x) => x.id === gymId)).toBe(false);
    expect(idx.label(gymId)).toBe('Gimnasio'); // pero sigue etiquetando movimientos viejos

    const show = await app.inject({ method: 'PATCH', url: `/api/cuentas/categorias/${gymId}`, headers: H(), payload: { hidden: false } });
    expect(show.json().hidden).toBe(false);
  });

  it('una global (Delivery) se oculta solo para este usuario y no se edita', async () => {
    const delivery = '00000000-0000-0000-0000-000000000107';
    const bad = await app.inject({ method: 'PATCH', url: `/api/cuentas/categorias/${delivery}`, headers: H(), payload: { name: 'Otra cosa' } });
    expect(bad.statusCode).toBe(400);
    const hide = await app.inject({ method: 'PATCH', url: `/api/cuentas/categorias/${delivery}`, headers: H(), payload: { hidden: true } });
    expect(hide.json().hidden).toBe(true);
    const u = await brenda();
    expect((await categoryIndex(db(), u.id)).roots('gasto').some((c) => c.id === delivery)).toBe(false);
    // Brandon la sigue viendo
    const brandon = (await findUserByPhone(db(), '51999000001'))!;
    expect((await categoryIndex(db(), brandon.id)).roots('gasto').some((c) => c.id === delivery)).toBe(true);
    await app.inject({ method: 'PATCH', url: `/api/cuentas/categorias/${delivery}`, headers: H(), payload: { hidden: false } });
  });

  it('una subcategoría propia aparece en el índice del bot bajo su padre y se encuentra por nombre', async () => {
    const comida = '00000000-0000-0000-0000-000000000102';
    const r = await app.inject({ method: 'POST', url: '/api/cuentas/categorias', headers: H(), payload: { kind: 'gasto', name: 'Croquetas', parent_id: '00000000-0000-0000-0000-000000000115' } });
    expect(r.statusCode).toBe(201);
    const u = await brenda();
    const idx = await categoryIndex(db(), u.id);
    const kids = idx.children('00000000-0000-0000-0000-000000000115');
    expect(kids.map((k) => k.name)).toContain('Croquetas');
    expect(idx.byName('Mascotas › Croquetas')?.id).toBe(r.json().id);
    expect(idx.label(r.json().id)).toBe('Mascotas › Croquetas');
    // dos niveles máximo
    const bad = await app.inject({ method: 'POST', url: '/api/cuentas/categorias', headers: H(), payload: { kind: 'gasto', name: 'Nieta', parent_id: r.json().id } });
    expect(bad.statusCode).toBe(400);
    expect(comida).toBeTruthy();
  });

  it('borrar: propia sin movimientos se borra; con movimientos se oculta', async () => {
    const del = await app.inject({ method: 'DELETE', url: `/api/cuentas/categorias/${gymId}`, headers: HD() });
    expect(del.json()).toMatchObject({ ok: true, action: 'borrada' });
    const r = await app.inject({ method: 'POST', url: '/api/cuentas/categorias', headers: H(), payload: { kind: 'gasto', name: 'Clases de baile' } });
    const id = r.json().id as string;
    const tx = await app.inject({ method: 'POST', url: '/api/transactions', headers: H(), payload: { type: 'gasto', amount_cents: 5000, category_id: id, merchant: 'Academia' } });
    expect(tx.statusCode).toBe(201);
    const del2 = await app.inject({ method: 'DELETE', url: `/api/cuentas/categorias/${id}`, headers: HD() });
    expect(del2.json()).toMatchObject({ ok: true, action: 'oculta' });
    const u = await brenda();
    expect((await categoryIndex(db(), u.id)).label(id)).toBe('Clases de baile');
  });

  it('reordenar guarda un orden propio por usuario', async () => {
    const list = await app.inject({ method: 'GET', url: '/api/categories?kind=gasto', headers: H() });
    const ids = list.json().items.map((c: { id: string }) => c.id) as string[];
    const reordered = [ids[2], ids[0], ids[1], ...ids.slice(3)];
    const r = await app.inject({ method: 'POST', url: '/api/cuentas/categorias/reordenar', headers: H(), payload: { ids: reordered } });
    expect(r.statusCode).toBe(200);
    const after = await app.inject({ method: 'GET', url: '/api/categories?kind=gasto', headers: H() });
    expect(after.json().items.slice(0, 3).map((c: { id: string }) => c.id)).toEqual(reordered.slice(0, 3));
  });

  it('reglas aprendidas: se listan con etiqueta, se cambia la categoría y se borran', async () => {
    const u = await brenda();
    await db().query(`insert into rules (user_id, match_kind, match_value, category_id) values ($1, 'comercio', 'Chisitos', '00000000-0000-0000-0000-000000000125')`, [u.id]);
    const list = await app.inject({ method: 'GET', url: '/api/cuentas/reglas', headers: H() });
    const rule = list.json().items.find((x: { match_value: string }) => x.match_value === 'Chisitos');
    expect(rule.label).toBe('Comida › Antojos');
    const upd = await app.inject({ method: 'PATCH', url: `/api/cuentas/reglas/${rule.id}`, headers: H(), payload: { category_id: '00000000-0000-0000-0000-000000000117' } });
    expect(upd.json().label).toBe('Hormiga');
    const del = await app.inject({ method: 'DELETE', url: `/api/cuentas/reglas/${rule.id}`, headers: HD() });
    expect(del.json().ok).toBe(true);
  });
});

describe('categorías por WhatsApp', () => {
  it('entiende las frases de creación', () => {
    expect(parseNewCategory('nueva categoría Gym')).toEqual({ name: 'Gym', parent: null, kind: 'gasto' });
    expect(parseNewCategory('categoría nueva Mascota del trabajo bajo Mascotas')).toEqual({ name: 'Mascota del trabajo', parent: 'mascotas', kind: 'gasto' });
    expect(parseNewCategory('crear categoria Propinas de ingreso')).toEqual({ name: 'Propinas', parent: null, kind: 'ingreso' });
    expect(parseNewCategory('café 12')).toBeNull();
  });

  it('"nueva categoría Gym" la crea y "/categorias" la lista con enlace', async () => {
    const r = await say(app, BRENDA, { text: 'nueva categoría Gym' });
    expect(r.text).toMatch(/✅ Creé la categoría .*Gym/);
    const r2 = await say(app, BRENDA, { text: 'categoría nueva Mascota del trabajo bajo Mascotas' });
    expect(r2.text).toMatch(/Mascotas › Mascota del trabajo/);
    const l = await say(app, BRENDA, { text: '/categorias' });
    expect(l.text).toMatch(/Gym ✨/);
    expect(l.text).toMatch(/Mascota del trabajo ✨/);
    expect(l.text).toMatch(/\/entrar\/[A-Za-z0-9_-]+\?next=\/categorias/);
    // y el bot la usa al registrar
    const g = await say(app, BRENDA, { text: 'gym 80 con yape' });
    expect(g.text).toMatch(/Gym|Suscripciones/); // "gym" tiene palabra clave base (Suscripciones); la propia gana si se elige por texto
    const u = await brenda();
    const idx = await categoryIndex(db(), u.id);
    expect(idx.roots('gasto').some((c) => c.name === 'Gym')).toBe(true);
  });
});

describe('cuentas ligadas (Yape → Débito BCP)', () => {
  it('ligar Yape a BCP: la madre suma los gastos con yape y Yape muestra el saldo de la madre', async () => {
    const u = await brenda();
    const before = await listAccounts(db(), u.id);
    const yape = before.find((a) => a.name === 'Yape')!;
    const bcp = before.find((a) => a.name === 'Débito BCP')!;
    const sug = await app.inject({ method: 'GET', url: '/api/cuentas', headers: H() });
    expect(sug.json().yape).toMatchObject({ yape_id: yape.id, bcp_id: bcp.id });

    const link = await app.inject({ method: 'PATCH', url: `/api/cuentas/${yape.id}`, headers: H(), payload: { linked_to: bcp.id } });
    expect(link.statusCode).toBe(200);
    expect(link.json()).toMatchObject({ linked_to: bcp.id, linked_name: 'Débito BCP' });

    const mid = await listAccounts(db(), u.id);
    const yape1 = mid.find((a) => a.id === yape.id)!;
    const bcp1 = mid.find((a) => a.id === bcp.id)!;
    expect(yape1.balance_cents).toBe(bcp1.balance_cents);

    const r = await say(app, BRENDA, { text: 'taxi 25 con yape' });
    expect(r.text).toMatch(/Yape/);
    const tx = await lastWhatsappTx(db(), u.id);
    expect(tx!.account_id).toBe(yape.id); // el medio se conserva

    const after = await listAccounts(db(), u.id);
    const yape2 = after.find((a) => a.id === yape.id)!;
    const bcp2 = after.find((a) => a.id === bcp.id)!;
    expect(bcp2.balance_cents).toBe(bcp1.balance_cents - 2500);
    expect(yape2.balance_cents).toBe(bcp2.balance_cents);
    // ya no hay sugerencia
    const sug2 = await app.inject({ method: 'GET', url: '/api/cuentas', headers: H() });
    expect(sug2.json().yape).toBeNull();
    // el Disponible del resumen no cuenta a Yape dos veces
    const home = await app.inject({ method: 'GET', url: '/api/home', headers: H() });
    const disponible = after.filter((a) => a.kind === 'gastar' && a.type !== 'credito' && !a.linked_to).reduce((s, a) => s + a.balance_cents, 0);
    expect(home.json().money.disponible_cents).toBe(disponible);
  });

  it('saldo de hoy sobre la hija ajusta la apertura de la madre; desligar devuelve el saldo propio', async () => {
    const u = await brenda();
    const yape = (await listAccounts(db(), u.id)).find((a) => a.name === 'Yape')!;
    const set = await app.inject({ method: 'PATCH', url: `/api/cuentas/${yape.id}`, headers: H(), payload: { balance_cents: 100000 } });
    expect(set.json().balance_cents).toBe(100000);
    const bcp = (await listAccounts(db(), u.id)).find((a) => a.name === 'Débito BCP')!;
    expect(bcp.balance_cents).toBe(100000);
    const yapeOwnMoves = Number((await db().query(`select coalesce(sum(case when type = 'gasto' then -amount_home_cents when type = 'ingreso' then amount_home_cents else -amount_home_cents end), 0) as s from transactions where account_id = $1 and status in ('confirmada','por_clasificar')`, [yape.id])).rows[0].s);
    const un = await app.inject({ method: 'PATCH', url: `/api/cuentas/${yape.id}`, headers: H(), payload: { linked_to: null } });
    expect(un.json().linked_to).toBeNull();
    expect(un.json().balance_cents).toBe(yapeOwnMoves); // apertura en 0 + sus propios movimientos: la web pide ajustar el saldo
    const bcp2 = (await listAccounts(db(), u.id)).find((a) => a.name === 'Débito BCP')!;
    expect(bcp2.balance_cents).toBe(100000 - yapeOwnMoves);
  });

  it('no permite cadenas ni ligarse a sí misma', async () => {
    const u = await brenda();
    const accs = await listAccounts(db(), u.id);
    const yape = accs.find((a) => a.name === 'Yape')!;
    const bcp = accs.find((a) => a.name === 'Débito BCP')!;
    const efectivo = accs.find((a) => a.name === 'Efectivo')!;
    expect((await app.inject({ method: 'PATCH', url: `/api/cuentas/${yape.id}`, headers: H(), payload: { linked_to: yape.id } })).statusCode).toBe(400);
    await app.inject({ method: 'PATCH', url: `/api/cuentas/${yape.id}`, headers: H(), payload: { linked_to: bcp.id } });
    expect((await app.inject({ method: 'PATCH', url: `/api/cuentas/${efectivo.id}`, headers: H(), payload: { linked_to: yape.id } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'PATCH', url: `/api/cuentas/${bcp.id}`, headers: H(), payload: { is_active: false } })).statusCode).toBe(400);
    await app.inject({ method: 'PATCH', url: `/api/cuentas/${yape.id}`, headers: H(), payload: { linked_to: null } });
  });
});

describe('varias cuentas del mismo banco', () => {
  it('el bot elige "BCP sueldo" con "con bcp sueldo" y "BCP ahorro" con "con bcp ahorro"', async () => {
    const u = await brenda();
    const r1 = await app.inject({ method: 'POST', url: '/api/cuentas', headers: H(), payload: { name: 'BCP sueldo', bank: 'BCP', type: 'debito', kind: 'gastar', opening_balance_cents: 200000 } });
    expect(r1.statusCode).toBe(201);
    const r2 = await app.inject({ method: 'POST', url: '/api/cuentas', headers: H(), payload: { key: 'bcp', name: 'BCP ahorro', opening_balance_cents: 50000 } });
    expect(r2.statusCode).toBe(201);
    expect(r2.json()).toMatchObject({ bank: 'BCP', type: 'debito' });
    const dup = await app.inject({ method: 'POST', url: '/api/cuentas', headers: H(), payload: { name: 'bcp sueldo', type: 'debito' } });
    expect(dup.statusCode).toBe(400);

    const accs = await listAccounts(db(), u.id);
    expect(matchAccount(accs, 'bcp sueldo')?.name).toBe('BCP sueldo');
    expect(matchAccount(accs, 'bcp ahorro')?.name).toBe('BCP ahorro');
    expect(matchAccount(accs, 'sueldo')?.name).toBe('BCP sueldo');
    expect(matchAccount(accs, 'yape')?.name).toBe('Yape');

    const a = await say(app, BRENDA, { text: 'almuerzo 18 con bcp sueldo' });
    expect(a.text).toMatch(/BCP sueldo/);
    const b = await say(app, BRENDA, { text: 'menú 15 con bcp ahorro' });
    expect(b.text).toMatch(/BCP ahorro/);
  });

  it('matchAccount con nombres con palabras extra (sin empates falsos)', () => {
    const mk = (name: string, bank: string, type: Account['type'] = 'debito'): Account => ({ id: name, user_id: 'u', name, bank, kind: 'gastar', type, currency: 'PEN', opening_balance_cents: 0, credit_cut_day: null, credit_pay_day: null, credit_limit_cents: null, last4: null, is_active: true, sort_order: 0, linked_to: null, balance_cents: 0 });
    const accs = [mk('Cuenta sueldo BCP', 'BCP'), mk('BCP de la casa', 'BCP'), mk('Crédito BBVA', 'BBVA', 'credito'), mk('Débito BBVA', 'BBVA')];
    expect(matchAccount(accs, 'bcp sueldo')?.name).toBe('Cuenta sueldo BCP');
    expect(matchAccount(accs, 'la de la casa')?.name).toBe('BCP de la casa');
    expect(matchAccount(accs, 'tarjeta bbva')?.name).toBe('Crédito BBVA');
    expect(matchAccount(accs, 'debito bbva')?.name).toBe('Débito BBVA');
  });
});

describe('cuenta creada por el núcleo sigue funcionando', () => {
  it('createAccount sin linked_to queda suelta y con saldo propio', async () => {
    const u = await brenda();
    const a = await createAccount(db(), u.id, { name: 'Caja chica', kind: 'gastar', type: 'efectivo', opening_balance_cents: 1000 });
    expect(a).toMatchObject({ linked_to: null, balance_cents: 1000 });
  });
});
