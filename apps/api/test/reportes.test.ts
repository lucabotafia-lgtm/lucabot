// Módulo reportes: agregados con datos sembrados, patrimonio y snapshot, simulación "¿me alcanza?" determinista,
// enfriamiento 48 h, sugerencias con estado, diagnóstico y el Asesor con un cliente de Gemini falso (no se llama a Google).
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import {
  closePool, getPool, createUser, createAccount, createTx, createGoal, upsertBudget, deleteUserByPhone, monthInfo, addMonths, atTime, todayYmd,
  simularCompra, cuotaMensual, puntuarDiagnostico, calcularPatrimonio, forecastPatrimonio, type SimContext, type Account
} from '@lucabot/core';
import { makeApp, reseed, login, auth, say } from './helpers.js';
import { setAsesorLlmForTests, type AsesorLlm } from '../src/modules/reportes.js';
import { parseAlcanza } from '../src/bot/modules/reportes.js';

const RITA = '51999000009';
const CAT = {
  vivienda: '00000000-0000-0000-0000-000000000101', comida: '00000000-0000-0000-0000-000000000102', transporte: '00000000-0000-0000-0000-000000000103',
  sueldo: '00000000-0000-0000-0000-000000000201', cafes: '00000000-0000-0000-0000-000000000121', almuerzo: '00000000-0000-0000-0000-000000000122', supermercado: '00000000-0000-0000-0000-000000000123'
};

let app: FastifyInstance;
let H: Record<string, string>;
let userId: string;
let yape: Account; let tarjeta: Account; let ahorro: Account;
const TZ = 'America/Lima';
const now = new Date();
const cur = monthInfo(now, TZ);
const prev = addMonths(cur.month, -1);
const calls: { system: string; message: string }[] = [];
const fakeLlm: AsesorLlm = { async chat(system, _h, message) { calls.push({ system, message }); return `RESPUESTA FALSA sobre: ${message.slice(0, 30)}`; } };

beforeAll(async () => {
  await reseed();
  const db = getPool();
  await deleteUserByPhone(db, RITA);
  const u = await createUser(db, { phone: RITA, name: 'Rita', monthly_income_cents: 300000 });
  userId = u.id;
  yape = await createAccount(db, userId, { name: 'Yape', bank: 'BCP', kind: 'gastar', type: 'billetera' });
  tarjeta = await createAccount(db, userId, { name: 'Tarjeta', bank: 'BBVA', kind: 'gastar', type: 'credito', credit_pay_day: 5 });
  ahorro = await createAccount(db, userId, { name: 'Ahorro', bank: 'BCP', kind: 'guardar', type: 'ahorro' });
  const tx = (d: string, t: string, p: Parameters<typeof createTx>[2]) => createTx(db, userId, { ...p, occurred_at: atTime(d, t, TZ), status: p.status ?? 'confirmada' });
  // mes anterior: 3 almuerzos de 12, 4 cafés de 8 (hormiga), 2 taxis de 20 con tarjeta
  for (let i = 1; i <= 3; i++) await tx(`${prev}-0${i}`, '13:00', { type: 'gasto', amount_cents: 1200, account_id: yape.id, category_id: CAT.almuerzo, merchant: 'Menú' });
  for (let i = 1; i <= 4; i++) await tx(`${prev}-1${i}`, '08:30', { type: 'gasto', amount_cents: 800, account_id: yape.id, category_id: CAT.cafes, merchant: 'Café' });
  for (let i = 1; i <= 2; i++) await tx(`${prev}-2${i}`, '19:00', { type: 'gasto', amount_cents: 2000, account_id: tarjeta.id, category_id: CAT.transporte, merchant: 'Taxi' });
  // mes actual (día 1): sueldo 3000, alquiler 1000, supermercado 150 con tarjeta, 2 cafés de 8, 500 a ahorro; y una "por confirmar" que no debe contar
  const d1 = `${cur.month}-01`;
  await tx(d1, '09:00', { type: 'ingreso', amount_cents: 300000, account_id: yape.id, category_id: CAT.sueldo, merchant: 'Sueldo' });
  await tx(d1, '10:00', { type: 'gasto', amount_cents: 100000, account_id: yape.id, category_id: CAT.vivienda, merchant: 'Alquiler' });
  await tx(d1, '11:00', { type: 'gasto', amount_cents: 15000, account_id: tarjeta.id, category_id: CAT.supermercado, merchant: 'Plaza Vea' });
  await tx(d1, '08:10', { type: 'gasto', amount_cents: 800, account_id: yape.id, category_id: CAT.cafes, merchant: 'Starbucks' });
  await tx(d1, '16:10', { type: 'gasto', amount_cents: 800, account_id: yape.id, category_id: CAT.cafes, merchant: 'Starbucks' });
  await tx(d1, '12:00', { type: 'transferencia', amount_cents: 50000, account_id: yape.id, to_account_id: ahorro.id });
  await tx(d1, '12:30', { type: 'gasto', amount_cents: 99900, account_id: yape.id, category_id: CAT.comida, merchant: 'No cuenta', status: 'por_confirmar' });
  await createGoal(db, userId, { name: 'Moto', emoji: '🏍️', target_cents: 800000, saved_cents: 200000, monthly_cents: 120000, deadline: `${addMonths(cur.month, 2)}-01` });
  setAsesorLlmForTests(fakeLlm);
  app = await makeApp();
  H = auth(await login(app, RITA));
});
afterAll(async () => {
  setAsesorLlmForTests(undefined);
  await app.close();
  await closePool();
});

describe('Reportes · agregados', () => {
  it('gastos por categoría y subcategoría del mes, con % y top 3', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/reportes/resumen?period=mes', headers: H });
    expect(r.statusCode).toBe(200);
    const g = r.json().gastos;
    expect(g.total_cents).toBe(116600);
    expect(g.totals_by_month).toEqual([116600]);
    expect(g.lines[0]).toMatchObject({ name: 'Vivienda', total_cents: 100000, pct: 86 });
    const comida = g.lines.find((l: { name: string }) => l.name === 'Comida');
    expect(comida.total_cents).toBe(16600);
    expect(comida.children.map((c: { name: string; total_cents: number }) => [c.name, c.total_cents])).toEqual([['Supermercado', 15000], ['Cafés', 1600]]);
    expect(g.top3.map((t: { name: string }) => t.name)).toEqual(['Vivienda', 'Comida']);
  });

  it('año: tabla mes a mes con el mes anterior', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/reportes/resumen?period=anio', headers: H });
    const g = r.json().gastos;
    const months: string[] = g.range.months;
    expect(months[months.length - 1]).toBe(cur.month);
    const comida = g.lines.find((l: { name: string }) => l.name === 'Comida');
    expect(comida.by_month[months.indexOf(cur.month)]).toBe(16600);
    if (months.includes(prev)) {
      expect(comida.by_month[months.indexOf(prev)]).toBe(6800);
      const transporte = g.lines.find((l: { name: string }) => l.name === 'Transporte');
      expect(transporte.by_month[months.indexOf(prev)]).toBe(4000);
      expect(g.totals_by_month[months.indexOf(prev)]).toBe(10800);
    }
  });

  it('ingresos por tipo, transferencias por destino, por dónde pagas, 50/30/20 y día de la semana', async () => {
    const r = (await app.inject({ method: 'GET', url: '/api/reportes/resumen?period=mes', headers: H })).json();
    expect(r.ingresos.total_cents).toBe(300000);
    expect(r.ingresos.lines[0]).toMatchObject({ name: 'Sueldo', total_cents: 300000 });
    expect(r.transferencias.lines[0]).toMatchObject({ kind: 'ahorro', total_cents: 50000 });
    expect(r.medios.total_cents).toBe(116600);
    expect(r.medios.items.map((i: { name: string; amount_cents: number }) => [i.name, i.amount_cents])).toEqual([['Yape', 101600], ['Tarjeta', 15000]]);
    expect(r.medios.credit_pct).toBe(13);
    expect(r.regla.income_cents).toBe(300000);
    const p = Object.fromEntries(r.regla.parts.map((x: { key: string; real_pct: number; ok: boolean }) => [x.key, x]));
    expect(p.necesidad).toMatchObject({ real_pct: 38, ok: true });   // alquiler + supermercado
    expect(p.gusto).toMatchObject({ real_pct: 1, ok: true });        // cafés
    expect(p.ahorro).toMatchObject({ real_pct: 17, ok: false });     // 500 a ahorro de 3000
    expect(r.semana.items).toHaveLength(7);
    expect(r.semana.items.reduce((s: number, i: { amount_cents: number }) => s + i.amount_cents, 0)).toBe(116600);
    expect(r.accounts.map((a: { name: string }) => a.name)).toEqual(['Yape', 'Tarjeta', 'Ahorro']);
  });

  it('filtro por medio de pago', async () => {
    const r = (await app.inject({ method: 'GET', url: `/api/reportes/resumen?period=mes&account=${tarjeta.id}`, headers: H })).json();
    expect(r.gastos.total_cents).toBe(15000);
    expect(r.gastos.lines[0].name).toBe('Comida');
  });

  it('hormiga: gastos ≤ S/. 15.00 agrupados, con filtros', async () => {
    const mes = (await app.inject({ method: 'GET', url: '/api/reportes/hormiga?period=mes', headers: H })).json();
    expect(mes).toMatchObject({ period: 'mes', threshold_cents: 1500, total_cents: 1600, count: 2, pct_of_expense: 1 });
    expect(mes.groups[0]).toMatchObject({ name: 'Comida › Cafés', count: 2, amount_cents: 1600 });
    expect(mes.by_merchant[0]).toMatchObject({ name: 'Starbucks', count: 2 });
    expect(mes.series[0].label).toBe('1–7');
    const anio = (await app.inject({ method: 'GET', url: '/api/reportes/hormiga?period=anio', headers: H })).json();
    expect(anio.count).toBe(cur.month.slice(5) === '01' ? 2 : 9); // en enero el mes anterior cae en otro año
    const hoy = (await app.inject({ method: 'GET', url: '/api/reportes/hormiga?period=hoy', headers: H })).json();
    expect(hoy.series).toHaveLength(1);
    const conTarjeta = (await app.inject({ method: 'GET', url: `/api/reportes/hormiga?period=mes&account=${tarjeta.id}`, headers: H })).json();
    expect(conTarjeta.count).toBe(0);
  });

  it('exporta CSV del listado filtrado', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/reportes/export.csv?period=mes&type=gasto', headers: H });
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-type']).toMatch(/text\/csv/);
    const lines = r.body.split('\n');
    expect(lines[0]).toMatch(/^\uFEFFFecha,Tipo,Monto/);
    expect(lines).toHaveLength(5); // cabecera + 4 gastos confirmados (la "por confirmar" no sale)
    expect(r.body).toContain('Plaza Vea');
    expect(r.body).toContain('Comida,Supermercado');
  });
});

describe('Patrimonio', () => {
  it('calcula activos, pasivos y neto, y guarda el snapshot del mes', async () => {
    const r = (await app.inject({ method: 'GET', url: '/api/patrimonio', headers: H })).json();
    // Yape 3000 − 68 (mes anterior) − 1000 − 16 − 500 = 1416 · Ahorro 500 · Meta Moto 2000 (sin cuenta propia) · Tarjeta −40 −150 = −190
    expect(r.assets_cents).toBe(391600);
    // R7.2: a la tarjeta se suma el interés estimado del saldo que pasa al siguiente ciclo (S/ 1.26)
    expect(r.liabilities_cents).toBe(19126);
    expect(r.net_cents).toBe(372474);
    expect(r.assets.map((a: { name: string }) => a.name)).toEqual(['Meta Moto', 'Yape', 'Ahorro']);
    expect(r.liabilities[0]).toMatchObject({ name: 'Tarjeta', kind: 'tarjeta', amount_cents: 19000 });
    const snap = await getPool().query(`select net_cents, to_char(month, 'YYYY-MM') as m from net_worth_snapshots where user_id = $1`, [userId]);
    expect(snap.rows).toEqual([{ net_cents: 372474, m: cur.month }]);
  });
  it('manuales: alta, edición, borrado; el snapshot se refresca', async () => {
    const c = await app.inject({ method: 'POST', url: '/api/patrimonio/items', headers: H, payload: { side: 'activo', type: 'vehiculo', name: 'Moto', amount_cents: 500000 } });
    expect(c.statusCode).toBe(201);
    expect(c.json().emoji).toBe('🛵');
    const d = await app.inject({ method: 'POST', url: '/api/patrimonio/items', headers: H, payload: { side: 'pasivo', type: 'prestamo', name: 'Préstamo a Carlos', amount_cents: 20000 } });
    let r = (await app.inject({ method: 'GET', url: '/api/patrimonio', headers: H })).json();
    expect(r.net_cents).toBe(372474 + 500000 - 20000);
    expect(r.assets[0]).toMatchObject({ name: 'Moto', editable: true });
    await app.inject({ method: 'PATCH', url: `/api/patrimonio/items/${c.json().id}`, headers: H, payload: { amount_cents: 450000 } });
    await app.inject({ method: 'DELETE', url: `/api/patrimonio/items/${d.json().id}`, headers: H });
    r = (await app.inject({ method: 'GET', url: '/api/patrimonio', headers: H })).json();
    expect(r.net_cents).toBe(372474 + 450000);
    const snap = await getPool().query(`select net_cents from net_worth_snapshots where user_id = $1`, [userId]);
    expect(snap.rows[0].net_cents).toBe(822474);
    expect(r.series.filter((s: { forecast: boolean }) => s.forecast)).toHaveLength(3);
  });
  it('forecast lineal y cálculo puro', () => {
    const fc = forecastPatrimonio([{ month: '2026-01', assets_cents: 1000, liabilities_cents: 500, net_cents: 500 }, { month: '2026-02', assets_cents: 1200, liabilities_cents: 400, net_cents: 800 }]);
    expect(fc.map((f) => [f.month, f.net_cents])).toEqual([['2026-03', 1100], ['2026-04', 1400], ['2026-05', 1700]]);
    const p = calcularPatrimonio([{ ...yape, balance_cents: 100 }, { ...tarjeta, balance_cents: -50 }], [{ id: 'g', name: 'Viaje', emoji: '✈️', saved_cents: 30, account_id: null, is_active: true }], []);
    expect([p.assets_cents, p.liabilities_cents, p.net_cents]).toEqual([130, 50, 80]);
  });
});

describe('¿Me alcanza? · simulación determinista', () => {
  const ctx: SimContext = {
    month: '2026-04', month_label: 'abril', next_month_label: 'mayo', days_left: 15, income_monthly_cents: 350000,
    libre_cents: 20700, libre_next_cents: 100700, forecast_close_cents: 32000, ahorrado_cents: 600000, avg_monthly_expense_cents: 200000,
    goals: [{ id: 'g1', name: 'Moto', emoji: '🏍️', target_cents: 800000, saved_cents: 200000, monthly_cents: 120000, deadline: null }]
  };
  it('moto de 8000: contado en rojo, cuotas con interés, esperar 0 impacto y enfriamiento', () => {
    const s = simularCompra({ what: 'Moto', amount_cents: 800000, mode: 'contado' }, ctx);
    expect(s.pct_of_income).toBe(229);
    expect(s.cooling).toBe(true);
    expect(s.fondo_meses_antes).toBe(3);
    const [c, q, e] = s.paths;
    expect(c).toMatchObject({ key: 'contado', libre_this_cents: -779300, savings_used_cents: 600000, libre_next_cents: 100700 - 179300, fondo_meses_despues: 0, forecast_close_cents: 32000 - 800000, label: 'rojo' });
    const cuota = cuotaMensual(800000, 12, 45);
    expect(cuota).toBe(q.installment_cents);
    expect(cuota).toBeGreaterThan(66667); // más que sin interés
    expect(q).toMatchObject({ key: 'cuotas', installments: 12, interest_total_cents: cuota * 12 - 800000, libre_next_cents: 100700 - cuota, label: 'ajustado' }); // cabe, pero deja menos de una cuota de margen
    expect(e).toMatchObject({ key: 'esperar', wait_months: 5, ready_month: '2026-09', label: '0 impacto', libre_this_cents: 20700 });
    expect(s.recommended).toBe('esperar');
    expect(s.goal).toMatchObject({ name: 'Moto', delay_months: 5, missing_cents: 600000 });
  });
  it('compra chica: contado ok, sin enfriamiento', () => {
    const s = simularCompra({ what: 'Audífonos', amount_cents: 15000, mode: 'contado' }, ctx);
    expect(s.cooling).toBe(false);
    expect(s.pct_of_income).toBe(4);
    expect(s.paths[0]).toMatchObject({ label: 'ok', libre_this_cents: 5700, fondo_meses_despues: 3 });
    expect(s.recommended).toBe('contado');
  });
  it('el 30 % exacto no dispara; un sol más, sí', () => {
    expect(simularCompra({ what: 'x', amount_cents: 105000, mode: 'contado' }, ctx).cooling).toBe(false);
    expect(simularCompra({ what: 'x', amount_cents: 108600, mode: 'contado' }, ctx).cooling).toBe(true);
  });
  it('cuotas sin interés y bot: "¿me alcanza una moto de 8000 en 12 cuotas?"', () => {
    expect(cuotaMensual(120000, 12, 0)).toBe(10000);
    expect(parseAlcanza('¿me alcanza una moto de 8000?')).toEqual({ what: 'Moto', amount_cents: 800000, installments: null });
    expect(parseAlcanza('me alcanza para un iphone de 4,500 en 12 cuotas')).toEqual({ what: 'Iphone', amount_cents: 450000, installments: 12 });
    expect(parseAlcanza('café 12')).toBeNull();
  });
});

describe('Asesor IA (Gemini falso)', () => {
  it('POST /api/asesor/simular guarda la simulación y redacta con el modelo a partir de los números', async () => {
    calls.length = 0;
    const r = await app.inject({ method: 'POST', url: '/api/asesor/simular', headers: H, payload: { what: 'Moto', amount_cents: 800000, mode: 'contado' } });
    expect(r.statusCode).toBe(200);
    const j = r.json();
    expect(j.simulation.paths).toHaveLength(3);
    expect(j.simulation.cooling).toBe(true);
    expect(j.text).toMatch(/^RESPUESTA FALSA/);
    expect(calls).toHaveLength(1);
    expect(calls[0].system).toContain('¿Me alcanza? · Moto · S/. 8,000.00');
    const h = (await app.inject({ method: 'GET', url: '/api/asesor', headers: H })).json();
    expect(h.has_llm).toBe(true);
    expect(h.messages.map((m: { role: string }) => m.role)).toEqual(['user', 'assistant']);
  });
  it('chat con historial y contexto solo del usuario', async () => {
    calls.length = 0;
    const r = await app.inject({ method: 'POST', url: '/api/asesor/mensajes', headers: H, payload: { text: '¿Cómo voy este mes?' } });
    expect(r.statusCode).toBe(200);
    expect(r.json().assistant.content).toMatch(/^RESPUESTA FALSA/);
    expect(calls[0].system).toContain('Usuario: Rita');
    expect(calls[0].system).toContain('Ingreso real del mes: S/. 3,000.00');
    expect(calls[0].system).toContain('Moto S/. 2,000.00/S/. 8,000.00');
    expect(calls[0].system).not.toContain('Brandon');
    const h = (await app.inject({ method: 'GET', url: '/api/asesor', headers: H })).json();
    expect(h.messages).toHaveLength(4);
  });
  it('enfriamiento 48 h: la decisión queda en espera con recordatorio y se puede cerrar', async () => {
    const before = Date.now();
    const r = await app.inject({ method: 'POST', url: '/api/asesor/decisiones', headers: H, payload: { what: 'Moto', amount_cents: 800000, mode: 'contado' } });
    expect(r.statusCode).toBe(201);
    const d = r.json();
    expect(d.status).toBe('esperando');
    const remind = new Date(d.remind_at).getTime();
    expect(remind - before).toBeGreaterThan(47.9 * 3600 * 1000);
    expect(remind - before).toBeLessThan(48.1 * 3600 * 1000);
    expect(d.simulation.cooling).toBe(true);
    const p = await app.inject({ method: 'PATCH', url: `/api/asesor/decisiones/${d.id}`, headers: H, payload: { status: 'descartada' } });
    expect(p.json().status).toBe('descartada');
    expect(p.json().decided_at).toBeTruthy();
  });
  it('sugerencias por reglas con estado y "cómo se calculó"', async () => {
    await upsertBudget(getPool(), userId, CAT.comida, 'base', 10000); // Comida 166 de 100 → rojo
    const r = (await app.inject({ method: 'GET', url: '/api/asesor/sugerencias', headers: H })).json();
    const roja = r.items.find((s: { rule_key: string }) => s.rule_key === `categoria_roja:${CAT.comida}`);
    expect(roja).toBeTruthy();
    expect(roja.status).toBe('nueva');
    expect(roja.how_calculated).toContain('S/. 166.00 / tope S/. 100.00');
    const atrasada = r.items.find((s: { rule_key: string }) => s.rule_key.startsWith('meta_atrasada:'));
    expect(atrasada.body).toMatch(/Te faltan S\/\. 6,000\.00/);
    const sin = r.items.find((s: { rule_key: string }) => s.rule_key === `sin_presupuesto:${CAT.vivienda}`);
    expect(sin).toBeFalsy(); // Vivienda es fija: no se sugiere tope
    const p = await app.inject({ method: 'PATCH', url: `/api/asesor/sugerencias/${roja.id}`, headers: H, payload: { status: 'vista' } });
    expect(p.json().status).toBe('vista');
    const again = (await app.inject({ method: 'GET', url: '/api/asesor/sugerencias', headers: H })).json();
    expect(again.items.find((s: { id: string }) => s.id === roja.id).status).toBe('vista'); // recalcular no pisa el estado
  });
});

describe('Diagnóstico', () => {
  it('puntúa 8 áreas, total y 3 acciones', () => {
    const r = puntuarDiagnostico({ ingresos: 3, gastos: 3, ahorro: 0, deudas: 2, emergencia: 0, metas: 1, seguros: 1, habitos: 2 }, '2026-04');
    expect(r.scores).toMatchObject({ ingresos: 100, gastos: 100, ahorro: 5, deudas: 70, emergencia: 5, metas: 40, seguros: 40, habitos: 75 });
    expect(r.total).toBe(54);
    expect(r.actions.map((a) => a.area)).toEqual(['ahorro', 'emergencia', 'metas']);
    expect(r.strongest).toBe('ingresos');
  });
  it('guarda y compara con el anterior', async () => {
    const bad = await app.inject({ method: 'POST', url: '/api/diagnostico', headers: H, payload: { answers: { ingresos: 1 } } });
    expect(bad.statusCode).toBe(400);
    const r = await app.inject({ method: 'POST', url: '/api/diagnostico', headers: H, payload: { answers: { ingresos: 2, gastos: 2, ahorro: 1, deudas: 3, emergencia: 1, metas: 2, seguros: 1, habitos: 3 } } });
    expect(r.statusCode).toBe(201);
    expect(r.json().total).toBe(68);
    const v = (await app.inject({ method: 'GET', url: '/api/diagnostico', headers: H })).json();
    expect(v.questions).toHaveLength(8);
    expect(v.current.total).toBe(68);
    expect(v.current.actions).toHaveLength(3);
    expect(v.can_repeat).toBe(false);
    const row = await getPool().query('select total, scores from diagnostics where user_id = $1', [userId]);
    expect(row.rows[0].total).toBe(68);
    expect(row.rows[0].scores.deudas).toBe(100);
  });
});

describe('Bot', () => {
  it('"¿me alcanza una moto de 8000?" → simulación resumida con Esperar 48 h / Ver caminos', async () => {
    const r = await say(app, RITA, { text: '¿me alcanza una moto de 8000?' });
    expect(r.text).toMatch(/¿Me alcanza\? · Moto · S\/\. 8,000\.00/);
    expect(r.text).toContain('Fondo:');
    expect(r.options.map((o) => o.title)).toEqual(['⏳ Esperar 48 h', 'Ver caminos', '🧠 Asesor']);
    const caminos = await say(app, RITA, { button_id: r.options[1].id, button_title: r.options[1].title });
    expect(caminos.text).toContain('Tres caminos');
    const e48 = await say(app, RITA, { button_id: r.options[0].id, button_title: r.options[0].title });
    expect(e48.text).toMatch(/Decisiones en espera/);
    const dec = await getPool().query(`select what, amount_cents, status from advisor_decisions where user_id = $1 order by created_at desc limit 1`, [userId]);
    expect(dec.rows[0]).toMatchObject({ what: 'Moto', amount_cents: 800000, status: 'esperando' });
  });
  it('/reporte, /patrimonio, /asesor y /diagnostico', async () => {
    const r = await say(app, RITA, { text: '/reporte' });
    expect(r.text).toContain('Gastaste *S/. 1,166.00*');
    expect(r.text).toContain('Vivienda S/. 1,000.00 (86 %)');
    expect(r.text).toContain('/entrar/');
    const p = await say(app, RITA, { text: '/patrimonio' });
    expect(p.text).toMatch(/Patrimonio neto S\/\. 8,224\.74/); // con interés estimado de tarjeta y cuotas comprometidas aparte
    const a = await say(app, RITA, { text: '/asesor' });
    expect(a.text).toContain('sugerencia(s) nueva(s)');
    expect(a.text).toContain('next=/asesor');
    const d = await say(app, RITA, { text: '/diagnostico' });
    expect(d.text).toContain('68 / 100');
    const m = await say(app, RITA, { text: '/menu' });
    expect(m.text).toContain('/reporte');
  });
});
