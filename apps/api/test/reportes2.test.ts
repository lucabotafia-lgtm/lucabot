// Ronda de completitud · frente reportes: Tipos y categorías, Dónde se te va, Tu <año>, PDF (R7.10), Patrimonio con cuotas y enlaces,
// Asesor (reglas nuevas, cupo, reacomodo, retos) y medallas por familia.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import {
  closePool, getPool, createUser, createAccount, createTx, createGoal, createLoan, deleteUserByPhone, monthInfo, addMonths, atTime, todayYmd,
  calcularAnual, calcularPatrimonio, medalFamilies, netWorthRisingStreak, reacomodo, simularCompra, leagueFor, pointsFor, PL_BY_KIND, registroStreak, addDays,
  type Account, type SimContext
} from '@lucabot/core';
import { makeApp, reseed, login, auth } from './helpers.js';
import { setAsesorLlmForTests } from '../src/modules/reportes.js';
import { limpiarTexto } from '../src/services/pdf.js';

const PHONE = '51999000011';
const CAT = { vivienda: '00000000-0000-0000-0000-000000000101', comida: '00000000-0000-0000-0000-000000000102', delivery: '00000000-0000-0000-0000-000000000107', sueldo: '00000000-0000-0000-0000-000000000201', cafes: '00000000-0000-0000-0000-000000000121' };
const TZ = 'America/Lima';
let app: FastifyInstance; let H: Record<string, string>; let userId: string; let yape: Account; let tarjeta: Account; let ahorro: Account;
const now = new Date(); const cur = monthInfo(now, TZ);

beforeAll(async () => {
  await reseed();
  const db = getPool();
  await deleteUserByPhone(db, PHONE);
  const u = await createUser(db, { phone: PHONE, name: 'Paula', monthly_income_cents: 300000 });
  userId = u.id;
  yape = await createAccount(db, userId, { name: 'Yape', bank: 'BCP', kind: 'gastar', type: 'billetera' });
  tarjeta = await createAccount(db, userId, { name: 'Black', bank: 'BBVA', kind: 'gastar', type: 'credito', credit_cut_day: 28, credit_pay_day: 5 });
  ahorro = await createAccount(db, userId, { name: 'Ahorro', bank: 'BCP', kind: 'guardar', type: 'ahorro' });
  const tx = (d: string, t: string, p: Parameters<typeof createTx>[2]) => createTx(db, userId, { ...p, occurred_at: atTime(d, t, TZ), status: p.status ?? 'confirmada' });
  const d1 = `${cur.month}-01`;
  await tx(d1, '09:00', { type: 'ingreso', amount_cents: 300000, account_id: yape.id, category_id: CAT.sueldo, merchant: 'Sueldo' });
  await tx(d1, '10:00', { type: 'gasto', amount_cents: 100000, account_id: yape.id, category_id: CAT.vivienda, merchant: 'Alquiler' });
  await tx(d1, '11:00', { type: 'gasto', amount_cents: 15000, account_id: tarjeta.id, category_id: CAT.comida, merchant: 'Plaza Vea' });
  await tx(d1, '12:00', { type: 'gasto', amount_cents: 6000, account_id: yape.id, category_id: CAT.delivery, merchant: 'Rappi' });
  await tx(d1, '13:00', { type: 'gasto', amount_cents: 800, account_id: yape.id, category_id: CAT.cafes, merchant: 'Starbucks' });
  await tx(d1, '16:00', { type: 'gasto', amount_cents: 800, account_id: yape.id, category_id: CAT.cafes, merchant: 'starbucks ' });
  await tx(d1, '17:00', { type: 'gasto', amount_cents: 800, account_id: yape.id, category_id: CAT.cafes, merchant: 'Starbucks' });
  await tx(d1, '12:30', { type: 'transferencia', amount_cents: 60000, account_id: yape.id, to_account_id: ahorro.id });
  await createGoal(db, userId, { name: 'Cusco', emoji: '🏔️', target_cents: 200000, saved_cents: 50000, monthly_cents: 30000, deadline: `${addMonths(cur.month, 6)}-01` });
  setAsesorLlmForTests(null);
  app = await makeApp();
  H = auth(await login(app, PHONE));
});
afterAll(async () => { setAsesorLlmForTests(undefined); await app.close(); await closePool(); });

describe('Reportes · Tipos y categorías', () => {
  it('agrupa Obligatorios / Necesarios / Discrecionales / Ahorro con % del ingreso, ingreso real y tasa de ahorro', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/reportes/resumen?period=mes', headers: H });
    expect(r.statusCode).toBe(200);
    const t = r.json().tipos;
    const by = Object.fromEntries(t.groups.map((g: { key: string }) => [g.key, g]));
    expect(by.obligatorios.total_cents).toBe(100000);          // Vivienda: necesidad fija
    expect(by.obligatorios.children[0].name).toBe('Vivienda');
    expect(by.necesarios.total_cents).toBe(17400);             // Comida (raíz necesidad variable): 150 + 3 cafés
    expect(by.discrecionales.total_cents).toBe(6000);          // Delivery: gusto
    expect(by.ahorro.total_cents).toBe(60000);                 // transferencia a cuenta para guardar
    expect(t.income_total_cents).toBe(300000);
    expect(t.saving_rate_pct).toBe(20);
    expect(by.obligatorios.pct_income).toBe(33);
    expect(t.expense_pct_income).toBe(41);
  });
  it('Dónde se te va: top comercios agrupa sin mayúsculas ni espacios y trae veces y promedio por vez', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/reportes/resumen?period=mes', headers: H });
    const d = r.json().donde_va;
    const sb = d.merchants.find((m: { name: string }) => m.name.toLowerCase() === 'starbucks');
    expect(sb).toMatchObject({ amount_cents: 2400, count: 3, per_time_cents: 800 });
    expect(d.categories[0]).toMatchObject({ name: 'Vivienda', count: 1, per_time_cents: 100000 });
    expect(d.insight).toContain('Starbucks');
  });
  it('Tu <año>: 9 KPIs y tarjetas para compartir', async () => {
    const r = await app.inject({ method: 'GET', url: `/api/reportes/anual?year=${cur.month.slice(0, 4)}`, headers: H });
    expect(r.statusCode).toBe(200);
    const a = r.json();
    expect(a.ready).toBe(true);
    expect(a.kpis).toHaveLength(9);
    expect(a.income_cents).toBeGreaterThanOrEqual(300000);
    expect(a.kpis.map((k: { key: string }) => k.key)).toEqual(['ingreso', 'gasto', 'ahorro', 'mejor_mes', 'hormiga', 'racha', 'patrimonio', 'deuda', 'metas']);
    expect(a.cards[0].title).toMatch(/Ahorré el \d+ %/);
  });
  it('calcularAnual (puro): mejor mes, metas al día y patrimonio desde enero', () => {
    const a = calcularAnual({
      totals: [{ month: '2026-01', income_cents: 300000, expense_cents: 200000, saving_cents: 30000 }, { month: '2026-02', income_cents: 300000, expense_cents: 150000, saving_cents: 90000 }],
      hormiga: { total_cents: 12000, count: 14 }, streak_record: 21, snapshots: [{ month: '2026-01', net_cents: 100000 }, { month: '2026-02', net_cents: 180000 }],
      debt: { total_cents: 50000, people: ['ESAN'] }, card_payments_cents: 100000,
      goals: [{ name: 'Moto', emoji: '🏍️', target_cents: 800000, saved_cents: 800000, monthly_cents: 0, deadline: null, is_active: false }, { name: 'Cusco', emoji: '🏔️', target_cents: 200000, saved_cents: 100000, monthly_cents: 50000, deadline: '2026-06-01', is_active: true }],
      year: '2026', current_month: '2026-03'
    });
    expect(a.saving_rate_pct).toBe(20);
    expect(a.best_month?.month).toBe('2026-02');
    expect(a.net_worth_delta_cents).toBe(80000);
    expect(a.goals_done).toBe(1); expect(a.goals_on_track).toBe(1);
    expect(a.kpis.find((k) => k.key === 'deuda')?.value).toBe('S/. 1,500.00');
    expect(a.cards.some((c) => c.emoji === '🔥')).toBe(true);
  });
});

describe('R7.10 · PDF', () => {
  it('GET /api/transacciones.pdf devuelve un PDF con los filtros de la lista', async () => {
    const r = await app.inject({ method: 'GET', url: `/api/transacciones.pdf?period=mes&type=gasto&account=${yape.id}`, headers: H });
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-type']).toContain('application/pdf');
    expect(r.headers['content-disposition']).toContain('lucabot_transacciones_mes.pdf');
    expect(r.rawPayload.subarray(0, 5).toString()).toBe('%PDF-');
    expect(r.rawPayload.length).toBeGreaterThan(2000);
  });
  it('GET /api/reportes/pdf?mes= devuelve el resumen mensual; rechaza un mes mal formado', async () => {
    const ok = await app.inject({ method: 'GET', url: `/api/reportes/pdf?mes=${cur.month}`, headers: H });
    expect(ok.statusCode).toBe(200);
    expect(ok.headers['content-type']).toContain('application/pdf');
    expect(ok.rawPayload.subarray(0, 5).toString()).toBe('%PDF-');
    const bad = await app.inject({ method: 'GET', url: '/api/reportes/pdf?mes=2026', headers: H });
    expect(bad.statusCode).toBe(400);
  });
  it('sin sesión responde 401; limpiarTexto quita emojis y conserva tildes y ñ', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/transacciones.pdf' });
    expect(r.statusCode).toBe(401);
    expect(limpiarTexto('🍔 Comida · Año con ñ y ¿qué?')).toBe('Comida · Año con ñ y ¿qué?');
  });
});

describe('Patrimonio', () => {
  it('cada línea trae su pantalla de origen y las cuotas futuras van en "Cuotas comprometidas"', async () => {
    const db = getPool();
    // compra en 3 cuotas con la tarjeta: 1 cuota se corta este ciclo, 2 quedan comprometidas
    await createTx(db, userId, { type: 'gasto', amount_cents: 30000, account_id: tarjeta.id, category_id: CAT.comida, merchant: 'TV en cuotas', occurred_at: atTime(todayYmd(now, TZ), '10:00', TZ), status: 'confirmada', installments_total: 3 } as Parameters<typeof createTx>[2]);
    const r = await app.inject({ method: 'GET', url: '/api/patrimonio', headers: H });
    expect(r.statusCode).toBe(200);
    const p = r.json();
    const cuotas = p.liabilities.find((l: { kind: string }) => l.kind === 'cuotas');
    const card = p.liabilities.find((l: { kind: string }) => l.kind === 'tarjeta');
    expect(cuotas).toMatchObject({ name: 'Cuotas comprometidas', href: '/tarjetas' });
    expect(cuotas.amount_cents + (card?.amount_cents ?? 0)).toBe(45000);   // la deuda total no cambia: solo se separa
    expect(cuotas.amount_cents).toBeGreaterThanOrEqual(10000);
    const cta = p.assets.find((l: { kind: string }) => l.kind === 'cuenta');
    expect(cta.href).toBe('/billetera'); expect(cta.origin).toBe('Mi billetera');
  });
  it('calcularPatrimonio (puro) separa cuotas sin alterar el neto', () => {
    const acc = { id: 'c1', user_id: 'u', name: 'Black', bank: 'BBVA', kind: 'gastar', type: 'credito', currency: 'PEN', opening_balance_cents: 0, credit_cut_day: 28, credit_pay_day: 5, credit_limit_cents: null, last4: null, sort_order: 0, is_active: true, balance_cents: -50000, linked_to: null } as unknown as Account;
    const a = calcularPatrimonio([acc], [], [], [], new Map([['c1', 20000]]));
    expect(a.liabilities.map((l) => [l.kind, l.amount_cents])).toEqual([['tarjeta', 30000], ['cuotas', 20000]]);
    expect(a.net_cents).toBe(-50000);
    expect(a.liabilities[1].origin).toBe('Tarjetas › cuotas');
  });
});

describe('Asesor', () => {
  it('reglas nuevas: "llegó tu ingreso" los primeros días y "ingreso extra" al pasar el 30 %', async () => {
    const db = getPool();
    await createTx(db, userId, { type: 'ingreso', amount_cents: 120000, account_id: yape.id, category_id: null, merchant: 'Gratificación', occurred_at: atTime(`${cur.month}-02`, '09:00', TZ), status: 'confirmada' });
    const r = await app.inject({ method: 'GET', url: '/api/asesor/sugerencias', headers: H });
    const keys = r.json().items.map((s: { rule_key: string }) => s.rule_key);
    expect(keys).toContain('ingreso_extra');
    if (cur.day <= 10) expect(keys).toContain('sueldo_llego');
    const extra = r.json().items.find((s: { rule_key: string }) => s.rule_key === 'ingreso_extra');
    expect(extra.title).toContain('S/. 1,200.00 extra');
    expect(extra.how_calculated).toContain('30 %');
  });
  it('GET /api/asesor trae retos en curso y el cupo de consultas (beta: sin límite)', async () => {
    const reto = await app.inject({ method: 'POST', url: '/api/gamificacion/retos', headers: H, payload: { kind: 'dias_verdes', target_days: 5 } });
    expect(reto.statusCode).toBe(201);
    await app.inject({ method: 'POST', url: '/api/asesor/mensajes', headers: H, payload: { text: '¿Cómo voy?' } });
    const r = await app.inject({ method: 'GET', url: '/api/asesor', headers: H });
    const a = r.json();
    expect(a.retos_en_curso).toHaveLength(1);
    expect(a.retos_en_curso[0].name).toBe('5 días en verde');
    expect(a.quota.used).toBe(1);
    expect(a.quota.beta).toBe(true);
    expect(a.quota.limit).toBeNull();
  });
  it('reacomodar: con la simulación propone mover la meta, bajar topes y reponer el fondo', async () => {
    const ctx: SimContext = { month: cur.month, month_label: 'abril', next_month_label: 'mayo', days_left: 15, income_monthly_cents: 300000, libre_cents: 20000, libre_next_cents: 100000, forecast_close_cents: 30000, ahorrado_cents: 600000, avg_monthly_expense_cents: 200000, goals: [{ id: 'g', name: 'Moto', emoji: '🏍️', target_cents: 800000, saved_cents: 200000, monthly_cents: 120000, deadline: null, priority: 1 }] };
    const sim = simularCompra({ what: 'Moto', amount_cents: 800000, mode: 'contado', installments: null }, ctx);
    const re = reacomodo(sim);
    expect(re.items.length).toBeGreaterThanOrEqual(2);
    expect(re.items.some((i) => i.href === '/presupuestos')).toBe(true);
    expect(re.items.some((i) => i.text.includes('Reponer el fondo'))).toBe(true);
    const r = await app.inject({ method: 'POST', url: '/api/asesor/reacomodar', headers: H, payload: { simulation: sim } });
    expect(r.statusCode).toBe(200);
    expect(r.json().title).toContain('Moto');
  });
});

describe('Gamificación · constantes y medallas por familia', () => {
  it('PL del Preview: registro +5 por día, ×1.5 el fin de semana, pago a tiempo +60, meta +150', () => {
    expect(PL_BY_KIND.registro).toBe(5); expect(PL_BY_KIND.pago_a_tiempo).toBe(60); expect(PL_BY_KIND.meta_cumplida).toBe(150); expect(PL_BY_KIND.semana_sin_hormiga).toBe(20);
    expect(pointsFor('dia_verde', true)).toBe(15); expect(pointsFor('dia_verde', false)).toBe(10); expect(pointsFor('presupuesto_cumplido', true)).toBe(80);
    expect(leagueFor(3500).league.name).toBe('Inversor I'); expect(leagueFor(12500).league.name).toBe('Magnate');
  });
  it('24 medallas: 6 familias × 4 niveles, ganadas por contadores, con la próxima más cercana', () => {
    const m = medalFamilies({ ahorro: 3, presupuesto: 0, racha_presupuesto: 12, racha_registro: 27, aprendizaje: 1, patrimonio: 0 });
    expect(m.total).toBe(24);
    expect(m.earned).toBe(2 + 0 + 1 + 1 + 1 + 0);
    expect(m.families.find((f) => f.key === 'racha_registro')?.next?.name).toBe('Diarista');
    expect(m.next?.family).toBe('Presupuesto');   // falta 1 mes: es la más cercana
    expect(netWorthRisingStreak([{ month: '2026-01', net_cents: 10 }, { month: '2026-02', net_cents: 20 }, { month: '2026-03', net_cents: 15 }, { month: '2026-04', net_cents: 30 }])).toBe(1);
    expect(registroStreak(['2026-04-10', '2026-04-11', '2026-04-12'], '2026-04-13', addDays)).toBe(3);
    expect(registroStreak(['2026-04-10', '2026-04-11', '2026-04-12'], '2026-04-14', addDays)).toBe(0);
  });
  it('GET /api/gamificacion trae misiones de hoy, racha de registro y logros; /rachas trae 12 meses', async () => {
    const g = (await app.inject({ method: 'GET', url: '/api/gamificacion', headers: H })).json();
    expect(g.missions.map((m: { key: string }) => m.key)).toEqual(['registro', 'dia_verde', 'cero_delivery']);
    expect(g.missions[0].done).toBe(true);     // hoy registró la TV en cuotas
    expect(g.registro_streak.current).toBeGreaterThanOrEqual(1);
    expect(g.logros.total).toBe(24);
    expect(g.actions.find((a: { kind: string }) => a.kind === 'cero_delivery').points).toBe(15);
    const r = (await app.inject({ method: 'GET', url: '/api/gamificacion/rachas', headers: H })).json();
    expect(r.months).toHaveLength(12);
    expect(r.months[11].month).toBe(cur.month);
    expect(r.months[11].days.some((d: { reg: boolean }) => d.reg)).toBe(true);
  });
  it('préstamo que me deben: aparece como activo con enlace a Préstamos', async () => {
    await createLoan(getPool(), userId, { person: 'Carlos', direction: 'me_deben', amount_cents: 20000, loan_date: todayYmd(now, TZ), due_date: addDays(todayYmd(now, TZ), 3) });
    const p = (await app.inject({ method: 'GET', url: '/api/patrimonio', headers: H })).json();
    const l = p.assets.find((x: { kind: string }) => x.kind === 'prestamo');
    expect(l).toMatchObject({ amount_cents: 20000, href: '/prestamos' });
  });
});
