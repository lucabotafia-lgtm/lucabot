// Módulo onboarding (Ronda final): 50/30/20, perfil que oculta categorías, POST /api/onboarding con presupuesto y meta,
// celular opcional solo con BSUID y la pregunta final del registro por chat.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import {
  closePool, getPool, createUser, findUserByPhone, listCategories, listGoals, effectiveBudgets, todayYmd, addMonths,
  proponerPresupuesto, categoriasOcultasPorPerfil, aporteMensualSugerido, mesesRestantes, type CatIn
} from '@lucabot/core';
import { makeApp, reseed, login, auth, say, settle, cleanPhones } from './helpers.js';

let app: FastifyInstance;
const db = () => getPool();
const P_WEB = '51900000701';
const P_BSUID = 'PE.1653000000000701';
const P_CHAT = '51900000702';
const P_CHAT_SIN = '51900000703';

const CATS: CatIn[] = [
  { id: 'c-viv', name: 'Vivienda', emoji: '🏠', nature: 'necesidad', is_fixed: true },
  { id: 'c-com', name: 'Comida', emoji: '🍔', nature: 'necesidad' },
  { id: 'c-tra', name: 'Transporte', emoji: '🚗', nature: 'necesidad' },
  { id: 'c-sal', name: 'Salud', emoji: '💊', nature: 'necesidad' },
  { id: 'c-out', name: 'Salidas', emoji: '🍻', nature: 'gusto' },
  { id: 'c-del', name: 'Delivery', emoji: '🛵', nature: 'gusto' },
  { id: 'c-ent', name: 'Entretenimiento', emoji: '🎬', nature: 'gusto' },
  { id: 'c-rop', name: 'Ropa', emoji: '👕', nature: 'gusto' },
  { id: 'c-otr', name: 'Otros', emoji: '📦', nature: 'gusto' },
  { id: 'c-caf', name: 'Cafés', emoji: '☕', nature: 'gusto', parent_id: 'c-com' }
];

beforeAll(async () => {
  await reseed();
  await cleanPhones([P_WEB, P_BSUID, P_CHAT, P_CHAT_SIN]);
  app = await makeApp({ env: { ACCESS_MODE: 'abierto' } });
});
afterAll(async () => {
  await app.close();
  await closePool();
});

describe('core · proponerPresupuesto (50/30/20)', () => {
  it('sin pagos fijos: 50 % necesidades, 30 % gustos, 20 % ahorro; Comida es la mayor necesidad y Transporte la segunda', () => {
    const p = proponerPresupuesto({ income_cents: 300000, fixed_cents: 0, profile: 'profesional', categories: CATS });
    expect(p.necesidades_objetivo_cents).toBe(150000);
    expect(p.necesidades_cents).toBe(150000);
    expect(p.gustos_cents).toBe(90000);
    expect(p.ahorro_cents).toBe(60000);
    const nec = p.items.filter((i) => i.nature === 'necesidad');
    const gus = p.items.filter((i) => i.nature === 'gusto');
    expect(nec.reduce((t, i) => t + i.limit_cents, 0)).toBe(150000);
    expect(gus.reduce((t, i) => t + i.limit_cents, 0)).toBe(90000);
    expect(p.total_cents).toBe(240000);
    const orden = [...nec].sort((a, b) => b.limit_cents - a.limit_cents).map((i) => i.name);
    expect(orden[0]).toBe('Comida');
    expect(orden[1]).toBe('Transporte');
    // solo primer nivel, sin "Otros"; todos en soles enteros
    expect(p.items.map((i) => i.name)).not.toContain('Cafés');
    expect(p.items.map((i) => i.name)).not.toContain('Otros');
    expect(p.items.map((i) => i.name)).not.toContain('Vivienda'); // fija: va por pagos fijos
    expect(p.items.every((i) => i.limit_cents % 100 === 0)).toBe(true);
    expect(gus.map((i) => i.name).sort()).toEqual(['Delivery', 'Entretenimiento', 'Ropa', 'Salidas']);
  });
  it('con pagos fijos: se restan del 50 % (ya son necesidades) y los gustos no cambian', () => {
    const p = proponerPresupuesto({ income_cents: 300000, fixed_cents: 100000, profile: 'familia', categories: CATS });
    expect(p.necesidades_objetivo_cents).toBe(150000);
    expect(p.necesidades_cents).toBe(50000);
    expect(p.items.filter((i) => i.nature === 'necesidad').reduce((t, i) => t + i.limit_cents, 0)).toBe(50000);
    expect(p.gustos_cents).toBe(90000);
    expect(p.total_cents).toBe(140000);
  });
  it('pagos fijos mayores al 50 %: no reparte necesidades y no da negativos', () => {
    const p = proponerPresupuesto({ income_cents: 200000, fixed_cents: 150000, profile: 'cero', categories: CATS });
    expect(p.necesidades_cents).toBe(0);
    expect(p.items.filter((i) => i.nature === 'necesidad')).toHaveLength(0);
    expect(p.items.filter((i) => i.nature === 'gusto').length).toBeGreaterThan(0);
  });
  it('sin ingreso: propuesta vacía', () => {
    const p = proponerPresupuesto({ income_cents: 0, categories: CATS });
    expect(p.items).toHaveLength(0);
    expect(p.total_cents).toBe(0);
  });
  it('redondeo del ingreso impar cierra la suma en soles enteros', () => {
    const p = proponerPresupuesto({ income_cents: 333333, fixed_cents: 0, profile: 'estudiante', categories: CATS });
    expect(p.necesidades_objetivo_cents).toBe(166700);
    expect(p.items.filter((i) => i.nature === 'necesidad').reduce((t, i) => t + i.limit_cents, 0)).toBe(166700);
    expect(p.items.filter((i) => i.nature === 'gusto').reduce((t, i) => t + i.limit_cents, 0)).toBe(100000);
  });
});

describe('core · perfiles y meta', () => {
  it('Estudiante oculta Vivienda, Mascotas y Cuotas y deudas; Profesional oculta Educación; Familia y Desde cero nada', () => {
    const globales = [
      { id: '1', name: 'Vivienda', user_id: null, parent_id: null }, { id: '2', name: 'Mascotas', user_id: null, parent_id: null },
      { id: '3', name: 'Cuotas y deudas', user_id: null, parent_id: null }, { id: '4', name: 'Educación', user_id: null, parent_id: null },
      { id: '5', name: 'Comida', user_id: null, parent_id: null }, { id: '6', name: 'Vivienda', user_id: 'u1', parent_id: null }
    ];
    expect(categoriasOcultasPorPerfil('estudiante', globales).sort()).toEqual(['1', '2', '3']);
    expect(categoriasOcultasPorPerfil('profesional', globales)).toEqual(['4']);
    expect(categoriasOcultasPorPerfil('familia', globales)).toEqual([]);
    expect(categoriasOcultasPorPerfil('cero', globales)).toEqual([]);
    expect(categoriasOcultasPorPerfil(null, globales)).toEqual([]);
  });
  it('aporte mensual = monto / meses restantes, hacia arriba a soles', () => {
    expect(mesesRestantes('2026-04', '2026-10')).toBe(6);
    expect(mesesRestantes('2026-04', '2026-04')).toBe(1);
    expect(aporteMensualSugerido(100000, '2026-04', '2026-10')).toBe(16700); // 1000/6 = 166.67 → 167
    expect(aporteMensualSugerido(100000, '2026-04', '2026-10', 40000)).toBe(10000);
  });
});

describe('API · bienvenida web con perfil, presupuesto y meta', () => {
  it('POST /api/onboarding guarda perfil (oculta categorías), topes del mes y meta principal; el WhatsApp final los menciona', async () => {
    await createUser(db(), { phone: P_WEB, name: 'Nuevo' });
    const s = await login(app, P_WEB);
    const H = auth(s);
    const st = await app.inject({ method: 'GET', url: '/api/onboarding', headers: H });
    expect(st.statusCode).toBe(200);
    const j = st.json();
    expect(j.pending).toBe(true);
    expect(j.ask_phone).toBe(false); // número de verdad: no pide celular
    expect(j.perfiles.map((p: { key: string }) => p.key)).toEqual(['estudiante', 'familia', 'profesional', 'cero']);
    expect(j.metas.map((m: { key: string }) => m.key)).toContain('viaje');
    expect(j.categories.map((c: { name: string }) => c.name)).toContain('Vivienda');
    expect(j.has_budget).toBe(false);
    // propuesta sin guardar nada, con los datos de la pantalla (perfil Estudiante: sin Vivienda)
    const pr = await app.inject({ method: 'POST', url: '/api/onboarding/propuesta', headers: H, payload: { profile: 'estudiante', income_cents: 200000, fixed_cents: 30000 } });
    expect(pr.statusCode).toBe(200);
    const prop = pr.json().propuesta;
    expect(prop.necesidades_cents).toBe(70000);
    expect(prop.items.map((i: { name: string }) => i.name)).not.toContain('Vivienda');
    expect(prop.items.map((i: { name: string }) => i.name)).toContain('Comida');
    const mesObjetivo = addMonths(todayYmd(new Date()).slice(0, 7), 5);
    const r = await app.inject({ method: 'POST', url: '/api/onboarding', headers: H, payload: {
      name: 'ana', income_variable: false, monthly_income_cents: 200000, profile: 'estudiante',
      accounts: [{ key: 'yape', balance_cents: 50000 }, { key: 'efectivo', balance_cents: 10000 }],
      commitments: [{ name: 'Internet', amount_cents: 30000, due_day: 10 }],
      budget: { items: prop.items.map((i: { category_id: string; limit_cents: number }) => ({ category_id: i.category_id, limit_cents: i.limit_cents })) },
      goal: { kind: 'viaje', target_cents: 150000, target_month: mesObjetivo },
      email: null, contact_phone: '51988887777'
    } });
    expect(r.statusCode).toBe(200);
    const sum = r.json().summary;
    expect(sum.budget_total_cents).toBe(prop.total_cents);
    expect(sum.goal.name).toBe('Viaje');
    expect(sum.goal.emoji).toBe('✈️');
    expect(sum.goal.monthly_cents).toBe(30000); // 1500 / 5 meses
    await settle(app);
    const u = (await findUserByPhone(db(), P_WEB))!;
    expect(u.name).toBe('Ana');
    const extras = (await db().query('select profile, hidden_category_ids, contact_phone from users where id = $1', [u.id])).rows[0];
    expect(extras.profile).toBe('estudiante');
    expect(extras.hidden_category_ids).toHaveLength(3);
    expect(extras.contact_phone).toBeNull(); // con número de verdad se ignora el celular
    // las categorías ocultas ya no se listan
    const names = (await listCategories(db(), u.id, 'gasto')).map((c) => c.name);
    expect(names).not.toContain('Vivienda');
    expect(names).not.toContain('Mascotas');
    expect(names).not.toContain('Cuotas y deudas');
    expect(names).toContain('Comida');
    const cats = await app.inject({ method: 'GET', url: '/api/categories?kind=gasto', headers: H });
    expect(cats.json().items.map((c: { name: string }) => c.name)).not.toContain('Vivienda');
    // topes del mes guardados
    const month = todayYmd(new Date(), u.timezone).slice(0, 7);
    const b = await effectiveBudgets(db(), u.id, month);
    expect([...b.values()].reduce((t, v) => t + v, 0)).toBe(prop.total_cents);
    // meta creada
    const goals = await listGoals(db(), u.id);
    expect(goals).toHaveLength(1);
    expect(goals[0].target_cents).toBe(150000);
    expect(goals[0].monthly_cents).toBe(30000);
    expect(goals[0].deadline?.slice(0, 7)).toBe(mesObjetivo);
    // el aviso por WhatsApp menciona presupuesto y meta
    const out = (await db().query(`select payload from wa_messages where user_id = $1 and direction = 'out' order by id desc limit 1`, [u.id])).rows[0].payload as { text: string };
    expect(out.text).toMatch(/Presupuesto del mes: S\/\. /);
    expect(out.text).toMatch(/Meta Viaje: S\/\. 1,500\.00 · S\/\. 300\.00 al mes/);
    // ya registrado: GET refleja has_budget y has_goal; reabrir el paso guarda encima
    const st2 = await app.inject({ method: 'GET', url: '/api/onboarding', headers: H });
    expect(st2.json().pending).toBe(false);
    expect(st2.json().has_budget).toBe(true);
    expect(st2.json().has_goal).toBe(true);
    const pr2 = await app.inject({ method: 'POST', url: '/api/onboarding/propuesta', headers: H, payload: {} });
    expect(pr2.json().propuesta.income_cents).toBe(200000);
    expect(pr2.json().propuesta.fixed_cents).toBe(30000);
    const comida = pr2.json().propuesta.items.find((i: { name: string }) => i.name === 'Comida');
    const save = await app.inject({ method: 'POST', url: '/api/onboarding/presupuesto', headers: H, payload: { items: [{ category_id: comida.category_id, limit_cents: 55500 }] } });
    expect(save.statusCode).toBe(200);
    expect((await effectiveBudgets(db(), u.id, month)).get(comida.category_id)).toBe(55500);
    // una categoría oculta o inexistente se rechaza
    const bad = await app.inject({ method: 'POST', url: '/api/onboarding/presupuesto', headers: H, payload: { items: [{ category_id: '00000000-0000-0000-0000-000000000101', limit_cents: 100 }] } });
    expect(bad.statusCode).toBe(400);
    const m2 = await app.inject({ method: 'POST', url: '/api/onboarding/meta', headers: H, payload: { kind: 'otra', name: 'Laptop', target_cents: 400000, target_month: addMonths(month, 3) } });
    expect(m2.statusCode).toBe(200);
    expect(m2.json().goal.name).toBe('Laptop');
    expect(m2.json().goal.monthly_cents).toBe(133400); // 4000/3 = 1333.33 → 1334
  });

  it('usuario con BSUID (sin número): GET pide celular y POST lo guarda en contact_phone', async () => {
    await createUser(db(), { phone: P_BSUID, name: 'Nuevo', wa_user_id: P_BSUID });
    const H = auth(await login(app, P_BSUID));
    const st = await app.inject({ method: 'GET', url: '/api/onboarding', headers: H });
    expect(st.json().ask_phone).toBe(true);
    const bad = await app.inject({ method: 'POST', url: '/api/onboarding', headers: H, payload: { name: 'Vera', income_variable: true, accounts: [{ key: 'yape', balance_cents: 0 }], commitments: [], contact_phone: 'abc' } });
    expect(bad.statusCode).toBe(400);
    const r = await app.inject({ method: 'POST', url: '/api/onboarding', headers: H, payload: { name: 'Vera', income_variable: true, accounts: [{ key: 'yape', balance_cents: 0 }], commitments: [], contact_phone: '51977776666', profile: 'cero' } });
    expect(r.statusCode).toBe(200);
    expect(r.json().summary.budget_total_cents).toBe(0);
    expect(r.json().summary.goal).toBeNull();
    await settle(app);
    const u = (await findUserByPhone(db(), P_BSUID))!;
    const row = (await db().query('select contact_phone, profile, hidden_category_ids from users where id = $1', [u.id])).rows[0];
    expect(row.contact_phone).toBe('51977776666');
    expect(row.profile).toBe('cero');
    expect(row.hidden_category_ids).toEqual([]);
    expect((await listCategories(db(), u.id, 'gasto')).map((c) => c.name)).toContain('Vivienda');
  });
});

describe('Bot · pregunta final del registro por chat', () => {
  it('con ingreso ofrece el 50/30/20; "Sí" guarda los topes del mes con la misma propuesta de core', async () => {
    await say(app, P_CHAT, { text: 'hola' });
    await say(app, P_CHAT, { text: 'Marco' });
    await say(app, P_CHAT, { button_id: 'ob:ingreso:fijo', button_title: 'Fijo' });
    await say(app, P_CHAT, { text: '3000' });
    await say(app, P_CHAT, { text: 'yape y efectivo' });
    await say(app, P_CHAT, { text: 'listo' });
    await say(app, P_CHAT, { text: '500' });
    await say(app, P_CHAT, { text: '100' });
    const fin = await say(app, P_CHAT, { text: 'alquiler 900 el 1' });
    expect(fin.text).toMatch(/quedaste configurado/);
    expect(fin.text).toMatch(/¿Te armo un presupuesto 50\/30\/20 con lo que me diste\?/);
    expect(fin.options.map((o) => o.title)).toEqual(['Sí', 'Después', 'Ver mi plata']);
    const si = await say(app, P_CHAT, { button_id: 'onboarding:presu:si', button_title: 'Sí' });
    expect(si.text).toMatch(/Tu presupuesto 50\/30\/20 de este mes/);
    expect(si.text).toMatch(/Necesidades 50 %\* · S\/\. 1,500\.00 \(S\/\. 900\.00 ya van en pagos fijos\)/);
    expect(si.text).not.toMatch(/Vivienda/); // las fijas no reciben tope: ya van en pagos fijos
    expect(si.text).toMatch(/Gustos 30 %\* · S\/\. 900\.00/);
    expect(si.text).toMatch(/Ahorro 20 %\* · S\/\. 600\.00/);
    const u = (await findUserByPhone(db(), P_CHAT))!;
    const month = todayYmd(new Date(), u.timezone).slice(0, 7);
    const b = await effectiveBudgets(db(), u.id, month);
    expect([...b.values()].reduce((t, v) => t + v, 0)).toBe(150000 - 90000 + 90000);
    // el comando también funciona para un usuario ya registrado
    const otra = await say(app, P_CHAT, { text: 'armar presupuesto' });
    expect(otra.text).toMatch(/Tu presupuesto 50\/30\/20/);
  });

  it('sin ingreso no pregunta; "Después" no guarda nada', async () => {
    await say(app, P_CHAT_SIN, { text: 'hola' });
    await say(app, P_CHAT_SIN, { text: 'Lía' });
    await say(app, P_CHAT_SIN, { button_id: 'ob:ingreso:varia', button_title: 'Varía' });
    await say(app, P_CHAT_SIN, { button_id: 'ob:monto:despues', button_title: 'Después' });
    await say(app, P_CHAT_SIN, { text: 'efectivo' });
    await say(app, P_CHAT_SIN, { text: 'listo' });
    await say(app, P_CHAT_SIN, { text: 'despues' });
    const fin = await say(app, P_CHAT_SIN, { button_id: 'ob:comp:ninguno', button_title: 'Ninguno' });
    expect(fin.text).toMatch(/quedaste configurado/);
    expect(fin.text).not.toMatch(/50\/30\/20/);
    expect(fin.options.map((o) => o.title)).toEqual(['Ver mi plata', 'Abrir la web']);
    const desp = await say(app, P_CHAT_SIN, { button_id: 'onboarding:presu:despues', button_title: 'Después' });
    expect(desp.text).toMatch(/Cuando quieras lo armamos/);
    const sinIngreso = await say(app, P_CHAT_SIN, { text: 'armar presupuesto' });
    expect(sinIngreso.text).toMatch(/necesito tu ingreso mensual/);
    const u = (await findUserByPhone(db(), P_CHAT_SIN))!;
    expect((await effectiveBudgets(db(), u.id, todayYmd(new Date()).slice(0, 7))).size).toBe(0);
  });
});
