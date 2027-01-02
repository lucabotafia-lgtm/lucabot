// Frente home · Home (badges, reporte listo, cierre de mes), Flujo (vs anterior, vista rápida, cierre de hoy, medio, transferencias,
// compartidos), Presupuestos (grupos, repaso, topes por mes, cómo vienes) y Transacciones (medio, origen, cuotas, tipo de cambio, foto).
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { closePool, getPool, findUserByPhone, effectiveBudgets, effectiveBudgetsDetail, upsertBudget, upsertBudgetRule, monthInfo, addMonths, markHome, hasHomeMark, agruparPresupuesto, lastMonths, aDecenas, type UserRow } from '@lucabot/core';
import { makeApp, reseed, login, auth, BRANDON } from './helpers.js';
import { homeView, flowView, budgetsFullView, accountsForMedio } from '../src/services/views.js';

let app: FastifyInstance;
let H: Record<string, string>;
let user: UserRow;
const CAT_COMIDA = '00000000-0000-0000-0000-000000000102';
const CAT_REGALOS = '00000000-0000-0000-0000-000000000113';
const db = () => getPool();
const curMonth = () => monthInfo(new Date(), 'America/Lima').month;

beforeAll(async () => {
  await reseed();
  app = await makeApp();
  H = auth(await login(app, BRANDON));
  user = (await findUserByPhone(db(), BRANDON))!;
});
afterAll(async () => {
  await app.close();
  await closePool();
});

describe('Home · badges, sugerencias, reporte listo y cierre de mes', () => {
  it('GET /api/badges devuelve trans (por confirmar + por clasificar), mas y asesor', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/badges', headers: H });
    expect(r.statusCode).toBe(200);
    const b = r.json();
    expect(b.trans).toBe(2); // seed: 1 por confirmar + 1 por clasificar
    expect(typeof b.mas).toBe('number');
    expect(typeof b.asesor).toBe('number');
  });

  it('GET /api/home trae suggestions_new y las llaves report_ready / month_close', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/home', headers: H });
    expect(r.statusCode).toBe(200);
    const h = r.json();
    expect(typeof h.pending.suggestions_new).toBe('number');
    expect('report_ready' in h).toBe(true);
    expect('month_close' in h).toBe(true);
  });

  it('el día 2 del mes aparecen Reporte listo y Cierre de mes con el sobrante; al marcarlos desaparecen', async () => {
    const m = curMonth();
    const day2 = new Date(`${m}-02T15:00:00-05:00`);
    const h1 = await homeView(db(), user, day2);
    expect(h1.report_ready).not.toBeNull();
    expect(h1.report_ready!.month).toBe(addMonths(m, -1));
    expect(h1.report_ready!.detail).toMatch(/^Gastaste/);
    expect(h1.report_ready!.href).toContain('/reportes');
    // el mes anterior del seed tiene sueldo 3,500 y gastos menores: queda sobrante
    expect(h1.month_close).not.toBeNull();
    expect(h1.month_close!.sobrante_cents).toBeGreaterThan(0);
    expect(h1.month_close!.sobrante_cents % 100).toBe(0);
    expect(h1.month_close!.goal?.name).toBe('Viaje a Cusco');

    const r = await app.inject({ method: 'POST', url: '/api/home/marcar', headers: H, payload: { key: `reporte:${addMonths(m, -1)}` } });
    expect(r.statusCode).toBe(200);
    await markHome(db(), user.id, `cierre:${addMonths(m, -1)}`);
    expect(await hasHomeMark(db(), user.id, `cierre:${addMonths(m, -1)}`)).toBe(true);
    const h2 = await homeView(db(), user, day2);
    expect(h2.report_ready).toBeNull();
    expect(h2.month_close).toBeNull();
    // el día 10 ya no sale aunque no esté marcado
    await reseed();
    user = (await findUserByPhone(db(), BRANDON))!;
    H = auth(await login(app, BRANDON));
    const h3 = await homeView(db(), user, new Date(`${m}-10T15:00:00-05:00`));
    expect(h3.report_ready).toBeNull();
    expect(h3.month_close).toBeNull();
  });

  it('POST /api/home/marcar rechaza claves raras', async () => {
    const r = await app.inject({ method: 'POST', url: '/api/home/marcar', headers: H, payload: { key: 'lo-que-sea' } });
    expect(r.statusCode).toBe(400);
  });
});

describe('Flujo · comparación, vista rápida, cierre de hoy, medio, transferencias y compartidos', () => {
  it('mes: trae prev (serie alineada y delta), quick, transfers y credit_pct', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/flow?period=mes', headers: H });
    expect(r.statusCode).toBe(200);
    const f = r.json();
    expect(f.prev.label).toBeTruthy();
    expect(Array.isArray(f.prev.series)).toBe(true);
    expect(f.prev.totals.expense_cents).toBeGreaterThan(0); // el seed tiene gastos el mes anterior
    expect(f.prev.totals.expense_to_date_cents).toBeLessThanOrEqual(f.prev.totals.expense_cents);
    expect(f.quick.avg_unit).toBe('día');
    expect(f.quick.top_category).not.toBeNull();
    expect(f.quick.prev).not.toBeNull();
    expect(typeof f.transfers.total_cents).toBe('number');
    expect(f.transfers.items.length).toBe(f.transfers.count > 20 ? 20 : f.transfers.count);
    expect(typeof f.totals.credit_pct).toBe('number');
    expect(f.rule_503020).toHaveProperty('necesidad_fija_pct');
    expect(f.income_by_type.every((t: { is_income: boolean }) => typeof t.is_income === 'boolean')).toBe(true);
    expect(f.by_account.every((a: { account: { type: string } }) => typeof a.account.type === 'string')).toBe(true);
  });

  it('año y 7 días: serie del periodo anterior del mismo largo que la actual', async () => {
    for (const p of ['anio', '7dias']) {
      const f = (await app.inject({ method: 'GET', url: `/api/flow?period=${p}`, headers: H })).json();
      expect(f.prev.series.length).toBe(f.series.length);
    }
  });

  it('hoy: tarjeta Cierre de hoy con los mismos números del Home y "cómo se calculó"', async () => {
    const [f, h] = await Promise.all([
      app.inject({ method: 'GET', url: '/api/flow?period=hoy', headers: H }).then((r) => r.json()),
      app.inject({ method: 'GET', url: '/api/home', headers: H }).then((r) => r.json())
    ]);
    expect(f.cierre_hoy).toBeTruthy();
    expect(f.cierre_hoy.spent_cents).toBe(h.today.spent_cents);
    expect(f.cierre_hoy.goal_cents).toBe(h.today.goal_cents);
    expect(f.cierre_hoy.color).toBe(h.today.color);
    expect(f.cierre_hoy.streak_days).toBe(h.today.streak_days);
    expect(f.cierre_hoy.week.length).toBe(7);
    expect(f.cierre_hoy.how.length).toBe(5);
    expect(f.cierre_hoy.how[0][0]).toBe('Gastado hoy');
    expect(f.cierre_hoy.hour).toBe(user.day_close_hour);
    expect(f.quick.top_day).toBeNull();
    // ayer no lleva cierre de hoy
    const ayer = await flowView(db(), user, 'hoy', monthInfo(new Date(Date.now() - 86400000 * 2), 'America/Lima').today);
    expect(ayer.cierre_hoy).toBeUndefined();
  });

  it('medio=credito deja solo la tarjeta en by_account; medio sin cuentas devuelve vacío', async () => {
    const f = (await app.inject({ method: 'GET', url: '/api/flow?period=mes&medio=credito', headers: H })).json();
    expect(f.medio).toBe('credito');
    expect(f.by_account.every((a: { account: { type: string } }) => a.account.type === 'credito')).toBe(true);
    const accounts = (await app.inject({ method: 'GET', url: '/api/accounts', headers: H })).json().items;
    expect([...accountsForMedio(accounts, 'yape')].length).toBe(1);
    expect([...accountsForMedio(accounts, 'otro')].length).toBe(1); // Ahorro BCP
    const sinCuentas = await flowView(db(), user, 'mes', undefined, undefined, new Date(), { medio: 'otro' });
    expect((sinCuentas.by_account as unknown[]).length).toBe(0);
  });

  it('compartidos=1 agrega shared (null sin espacios) sin romper la vista', async () => {
    const f = (await app.inject({ method: 'GET', url: '/api/flow?period=mes&compartidos=1', headers: H })).json();
    expect('shared' in f).toBe(true);
    expect(f.totals.shared_cents).toBe(0);
  });
});

describe('Presupuestos · topes por mes, grupos, repaso, cómo vienes', () => {
  it('precedencia del tope efectivo: mes exacto > regla del mes del año > base', async () => {
    const m = curMonth();
    const moy = Number(m.slice(5, 7));
    const base = (await effectiveBudgets(db(), user.id, m)).get(CAT_COMIDA)!;
    expect(base).toBe(40000);
    const r1 = await app.inject({ method: 'PUT', url: '/api/budgets/regla', headers: H, payload: { category_id: CAT_COMIDA, month_of_year: moy, limit_cents: 55000, note: 'prueba' } });
    expect(r1.statusCode).toBe(200);
    const ruleId = r1.json().rule.id as string;
    let d = (await effectiveBudgetsDetail(db(), user.id, m)).get(CAT_COMIDA)!;
    expect(d).toMatchObject({ limit_cents: 55000, origin: 'regla', base_cents: 40000 });
    // otro mes del año no se ve afectado por la regla
    expect((await effectiveBudgets(db(), user.id, addMonths(m, 1))).get(CAT_COMIDA)).toBe(40000);
    await upsertBudget(db(), user.id, CAT_COMIDA, m, 61000);
    d = (await effectiveBudgetsDetail(db(), user.id, m)).get(CAT_COMIDA)!;
    expect(d).toMatchObject({ limit_cents: 61000, origin: 'mes', base_cents: 40000 });
    // quitar el tope del mes → vuelve la regla; quitar la regla → vuelve el base
    const r2 = await app.inject({ method: 'DELETE', url: '/api/budgets/mes', headers: H, payload: { month: m, category_id: CAT_COMIDA } });
    expect(r2.json().ok).toBe(true);
    expect((await effectiveBudgets(db(), user.id, m)).get(CAT_COMIDA)).toBe(55000);
    const r3 = await app.inject({ method: 'DELETE', url: `/api/budgets/regla/${ruleId}`, headers: H });
    expect(r3.statusCode).toBe(200);
    expect((await effectiveBudgets(db(), user.id, m)).get(CAT_COMIDA)).toBe(40000);
  });

  it('GET /api/budgets/full: grupos por naturaleza, 50/30/20, repaso con datos, 6 meses de historia y categorías sin tope', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/budgets/full', headers: H });
    expect(r.statusCode).toBe(200);
    const v = r.json();
    expect(v.items.length).toBeGreaterThan(0);
    expect(v.items[0]).toHaveProperty('origin');
    expect(v.groups.map((g: { key: string }) => g.key)).toEqual(['necesidad', 'gusto', 'ahorro']);
    const nec = v.groups[0];
    expect(nec.meta_pct).toBe(50);
    expect(nec.subgroups.some((s: { key: string }) => s.key === 'obligatorios')).toBe(true); // Vivienda es fija
    expect(nec.subgroups.some((s: { key: string }) => s.key === 'necesarios')).toBe(true); // Comida y Transporte
    expect(v.groups[1].subgroups.map((s: { key: string }) => s.key)).toContain('discrecionales');
    expect(v.groups[2].subgroups[0].items[0].name).toBe('Viaje a Cusco');
    expect(v.rule_503020).toHaveProperty('necesidad_pct');
    expect(v.repaso.has_data).toBe(true);
    expect(v.repaso.prev_month).toBe(addMonths(curMonth(), -1));
    expect(v.repaso.items.length).toBeGreaterThan(0);
    expect(v.history.months.length).toBe(6);
    expect(v.history.rows.every((row: { cells: unknown[] }) => row.cells.length === 6)).toBe(true);
    expect(Array.isArray(v.exceptions)).toBe(true);
    expect(v.without_budget.some((c: { id: string }) => c.id === CAT_REGALOS)).toBe(true);
    // la vista clásica sigue igual (la web vieja no se rompe)
    const b = (await app.inject({ method: 'GET', url: '/api/budgets', headers: H })).json();
    expect(b.items.length).toBe(v.items.length);
  });

  it('repaso: una categoría excedida el mes pasado propone subir el tope y "Aplicar sugerencias" lo guarda solo en el mes', async () => {
    // Comida con tope base de S/. 50: el mes pasado se gastó mucho más → excedida
    await upsertBudget(db(), user.id, CAT_COMIDA, 'base', 5000);
    const v = await budgetsFullView(db(), user, curMonth());
    const comida = v.repaso.items.find((i) => i.category.id === CAT_COMIDA)!;
    expect(comida.estado).toBe('excedida');
    const sug = v.repaso.sugerencias.find((s) => s.category_id === CAT_COMIDA);
    expect(sug).toBeTruthy();
    expect(sug!.to_cents).toBeGreaterThan(5000);
    expect(sug!.to_cents % 1000).toBe(0); // decenas de soles
    const r = await app.inject({ method: 'POST', url: '/api/budgets/aplicar-sugerencias', headers: H, payload: { only: [CAT_COMIDA] } });
    expect(r.statusCode).toBe(200);
    expect(r.json().aplicadas.length).toBe(1);
    const d = (await effectiveBudgetsDetail(db(), user.id, curMonth())).get(CAT_COMIDA)!;
    expect(d.origin).toBe('mes');
    expect(d.limit_cents).toBe(sug!.to_cents);
    expect(d.base_cents).toBe(5000);
    // ya aplicada: deja de sugerirse
    const v2 = await budgetsFullView(db(), user, curMonth());
    expect(v2.repaso.sugerencias.find((s) => s.category_id === CAT_COMIDA)).toBeUndefined();
    await upsertBudget(db(), user.id, CAT_COMIDA, 'base', 40000);
  });

  it('agruparPresupuesto (pura): naturaleza y fijo deciden el subgrupo; ahorro usa mínimo', () => {
    const g = agruparPresupuesto([
      { id: 'a', name: 'Vivienda', emoji: '🏠', limit_cents: 100, used_cents: 100, pct: 100, color: 'verde', message: '', is_fixed: true, nature: 'necesidad' },
      { id: 'b', name: 'Comida', emoji: '🍔', limit_cents: 100, used_cents: 50, pct: 50, color: 'verde', message: '', is_fixed: false, nature: 'necesidad' },
      { id: 'c', name: 'Salidas', emoji: '🍻', limit_cents: 100, used_cents: 90, pct: 90, color: 'rojo', message: '', is_fixed: false, nature: 'gusto' },
      { id: 'd', name: 'Sin naturaleza', emoji: '📦', limit_cents: 100, used_cents: 0, pct: 0, color: 'verde', message: '', is_fixed: false, nature: null }
    ], 1000, { saving_cents: 300, goals: [{ id: 'g', name: 'Meta', emoji: '🎯', monthly_cents: 200, contributed_cents: 100 }] });
    expect(g[0].subgroups[0].items.map((i) => i.name)).toEqual(['Vivienda']);
    expect(g[0].subgroups[1].items.map((i) => i.name)).toEqual(['Comida']);
    expect(g[0].pct).toBe(15);
    expect(g[1].subgroups[0].items.map((i) => i.name)).toEqual(['Salidas', 'Sin naturaleza']);
    expect(g[2].pct).toBe(30);
    expect(g[2].subgroups[0].items[0].message).toContain('Te falta');
    expect(lastMonths('2026-04', 3)).toEqual(['2026-02', '2026-03', '2026-04']);
    expect(aDecenas(12345)).toBe(13000);
  });

  it('una regla con categoría ajena da 400', async () => {
    const r = await app.inject({ method: 'PUT', url: '/api/budgets/regla', headers: H, payload: { category_id: '11111111-1111-4111-8111-111111111111', month_of_year: 12, limit_cents: 1000 } });
    expect(r.statusCode).toBe(400);
  });
});

describe('Transacciones · medio, origen, cuotas, tipo de cambio y foto', () => {
  it('?medio=yape filtra por tipo de medio y ?source=whatsapp_foto por origen', async () => {
    const yape = (await app.inject({ method: 'GET', url: '/api/transactions?period=anio&medio=yape', headers: H })).json();
    expect(yape.count).toBeGreaterThan(0);
    expect(yape.items.every((t: { account: { name: string } | null }) => t.account?.name === 'Yape')).toBe(true);
    const foto = (await app.inject({ method: 'GET', url: '/api/transactions?period=anio&source=whatsapp_foto&status=por_clasificar', headers: H })).json();
    expect(foto.count).toBe(1);
    expect(foto.items[0].source).toBe('whatsapp_foto');
    const nada = (await app.inject({ method: 'GET', url: '/api/transactions?period=anio&medio=credito&type=ingreso', headers: H })).json();
    expect(nada.count).toBe(0);
  });

  it('POST con fx_rate propio y en cuotas guarda la tasa, el monto en soles y la cuota 1 de N', async () => {
    const accounts = (await app.inject({ method: 'GET', url: '/api/accounts', headers: H })).json().items as { id: string; name: string }[];
    const bcp = accounts.find((a) => a.name === 'Débito BCP')!;
    const accs = (await app.inject({ method: 'GET', url: '/api/accounts', headers: H })).json().items as { id: string; type: string }[]; const tc = accs.find((a) => a.type === 'credito')!;
    const r = await app.inject({ method: 'POST', url: '/api/transactions', headers: H, payload: { type: 'gasto', amount_cents: 5000, currency: 'USD', fx_rate: 3.9, account_id: tc.id, category_id: CAT_COMIDA, merchant: 'Amazon', installments_total: 6 } });
    expect(r.statusCode).toBe(201);
    const t = r.json();
    expect(t.amount_home_cents).toBe(19500);
    expect(t.currency).toBe('USD');
    expect(t.installment).toEqual({ n: 1, total: 6 });
    const bad = await app.inject({ method: 'POST', url: '/api/transactions', headers: H, payload: { type: 'gasto', amount_cents: 5000, account_id: bcp.id, installments_total: 1 } });
    expect(bad.statusCode).toBe(400);
    const deb = await app.inject({ method: 'POST', url: '/api/transactions', headers: H, payload: { type: 'gasto', amount_cents: 5000, account_id: bcp.id, installments_total: 6 } });
    expect(deb.statusCode).toBe(400); expect(deb.body).toContain('tarjeta de crédito');
    // al pasarlo a débito se quitan las cuotas
    const paso = await app.inject({ method: 'PATCH', url: `/api/transactions/${t.id}`, headers: H, payload: { account_id: bcp.id } });
    expect(paso.json().installment).toBeUndefined();
  });

  it('POST /api/transactions/foto sin Gemini deja la foto Por confirmar con S/ 0 (igual que por WhatsApp)', async () => {
    const data = Buffer.alloc(300, 1).toString('base64');
    const r = await app.inject({ method: 'POST', url: '/api/transactions/foto', headers: H, payload: { data: `data:image/jpeg;base64,${data}`, mime: 'image/jpeg', caption: 'Plaza Vea' } });
    expect(r.statusCode).toBe(201);
    const j = r.json();
    expect(j.leida).toBe(false);
    expect(j.tx.status).toBe('por_confirmar');
    expect(j.tx.amount_cents).toBe(0);
    expect(j.tx.source).toBe('whatsapp_foto');
    expect(j.tx.note).toContain('Plaza Vea');
    expect(j.mensaje).toMatch(/Por confirmar/);
    const bad = await app.inject({ method: 'POST', url: '/api/transactions/foto', headers: H, payload: { data: 'corta', mime: 'image/gif' } });
    expect(bad.statusCode).toBe(400);
  });
});
