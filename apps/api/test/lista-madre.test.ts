// Lista madre (28/12/2026): frases reales que el bot no entendía o anotaba como gasto. Sin Gemini: todo tiene que salir por reglas.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { getPool, createUser, updateUser, createAccount, listAccounts, listTx, listCommitments, listGoalsExt, listLoans, categoryIndex, getPrefs, addDays, todayYmd, matchAccount, type Account } from '@lucabot/core';
import { makeApp, say, cleanPhones } from './helpers.js';
import { parecido, periodoDe } from '../src/bot/modules/consultas.js';
import { parseByRules } from '../src/bot/rules-parser.js';
const T = '51999000970', TZ = 'America/Lima'; let app: FastifyInstance; let uid = ''; const db = getPool();
const txs = async () => (await listTx(db, uid, TZ, { period: 'anio' })).rows;
const s = async (text: string) => (await say(app, T, { text })).text;
beforeAll(async () => {
  app = await makeApp({}); await cleanPhones([T]);
  const u = await createUser(db, { phone: T, name: 'Prueba' }); uid = u.id; await updateUser(db, uid, { onboarded_at: new Date().toISOString() } as never);
  for (const [name, bank, type, bal] of [['Débito BCP', 'BCP', 'debito', 200000], ['Yape', 'Yape', 'billetera', 30000], ['Efectivo', 'Efectivo', 'efectivo', 10000], ['Sueldo CCECC', 'BBVA', 'debito', 0]] as const) await createAccount(db, uid, { name, bank, type, kind: 'gastar', opening_balance_cents: bal });
  await createAccount(db, uid, { name: 'BBVA Black', bank: 'BBVA', type: 'credito', kind: 'gastar', credit_limit_cents: 500000, credit_cut_day: 28, credit_pay_day: 5 });
});
afterAll(async () => { await cleanPhones([T]); await app.close(); });
const cuenta = async (n: string) => (await listAccounts(db, uid)).find((a) => a.name === n)!;

describe('ajustes que llevan número no crean gastos', () => {
  it('saldo dictado, corte y pago de tarjeta, recordatorio, adelanto simulado', async () => {
    expect(await s('mi saldo en yape es 350')).toContain('S/. 350.00'); await s('2'); expect((await cuenta('Yape')).balance_cents).toBe(35000);
    expect(await s('en efectivo tengo 80')).toContain('S/. 80.00'); await s('2');
    await s('cambia el corte de la black al 25'); await s('la black se paga el 8'); const b = await cuenta('BBVA Black'); expect([b.credit_cut_day, b.credit_pay_day]).toEqual([25, 8]);
    expect(await s('recuérdame pagar la luz el 5')).toContain('compromiso luz 80 el 5');
    expect(await s('recuérdame pagar 80 de agua el 7')).toContain('Agua'); expect((await listCommitments(db, uid)).map((c) => [c.name, c.amount_cents, c.due_day])).toEqual([['Pago BBVA Black', 0, 8], ['Agua', 8000, 7]]);
    expect(await s('simular adelanto cusco 500')).toContain('no lo entendí'); expect(await txs()).toHaveLength(0);
  });
  it('meta con mes sin "para" y aporte a algo que no existe', async () => {
    expect(await s('aporté 100 a cusco')).toContain('No tengo una meta'); expect(await s('meta cusco 2000 julio')).toContain('Meta *Cusco*');
    const g = await listGoalsExt(db, uid); expect(g).toHaveLength(1); expect(g[0].deadline).toMatch(/-07-31$/); expect(await txs()).toHaveLength(0);
  });
  it('plata que entra no es gasto', async () => {
    expect(await s('me prestó 100 Juan')).toContain('te prestó S/. 100.00'); expect((await listLoans(db, uid, { direction: 'debo' }))[0].person).toBe('Juan');
    await s('Pablito me devolvió 20'); const r = await txs(); expect(r.find((x) => x.merchant === 'Pablito')!.type).toBe('ingreso');
    await s('me pagaron 3500 sueldo en la cuenta sueldo'); expect((await cuenta('Sueldo CCECC')).balance_cents).toBe(350000);
  });
});
it('corregir por nombre no toca otro movimiento; borrar el último gasto', async () => {
  await s('taxi 18 con yape'); expect(await s('cambia el uber a 20')).toContain('No encuentro'); expect((await txs()).find((x) => x.merchant === 'Taxi')!.amount_home_cents).toBe(1800);
  await s('el taxi era con efectivo'); expect((await txs()).find((x) => x.merchant === 'Taxi')!.account_id).toBe((await cuenta('Efectivo')).id);
  await s('el taxi era de ayer'); const t = (await txs()).find((x) => x.merchant === 'Taxi')!; expect(todayYmd(t.occurred_at, TZ)).toBe(addDays(todayYmd(new Date(), TZ), -1));
  const n = (await txs()).length; expect(await s('borra el último gasto')).toContain('Borré'); expect((await txs()).length).toBe(n - 1);
});
it('compromiso con cuenta, pausa de algo que no existe, cuotas', async () => {
  expect(await s('compromiso netflix 45 el 30 con la black')).toContain('con BBVA Black'); expect(await s('pausa disney')).toContain('No tengo un compromiso');
  expect(await s('zapatillas 300 en 6 cuotas con la black')).toContain('6 cuotas de S/. 50.00');
});
it('tope nuevo gana al tope que el mes ya tenía', async () => {
  await s('/ingreso 5000'); await s('armar presupuesto'); expect(await s('tope comida 500')).toMatch(/S\/\. 500\.00 desde este mes.*te quedan S\/\. 500\.00/);
});
it('consultas: categoría con periodo, comercio, cuenta, ingresos, tarjeta, hormiga', async () => {
  await s('taxi 18 con yape'); expect(await s('cuánto gasté en taxi este mes')).toMatch(/S\/\. 18\.00.*Transporte|S\/\. 18\.00.*taxi/); expect(await s('cuánto gasté en taxi la semana pasada')).toContain('No encontré');
  expect(await s('cuánto gasté con la black este mes')).toContain('S/. 300.00'); expect(await s('cuánto me pagaron este mes')).toContain('S/. 3,520.00');
  expect(await s('cuánto debo en la black')).toContain('BBVA Black'); expect(await s('qué día corta mi black')).toContain('Debes en total');
  expect(await s('en qué se me va la plata')).toContain('Dónde se te va'); expect(await s('/hormiga')).toMatch(/hormiga/i); expect(await s('/movimientos')).toContain('Tus últimos movimientos'); expect(await s('quién eres')).toContain('asistente automático');
});
it('categoría nueva, avisos y comando mal escrito', async () => {
  expect(await s('crea la categoría Gym en salud')).toContain('Salud › Gym'); expect((await categoryIndex(db, uid)).byName('Gym', 'gasto')).toBeTruthy(); expect(await s('crea la categoría gym')).toContain('Ya tienes');
  await s('no me avises de los pagos'); expect((await getPrefs(db, uid)).pago_proximo).toBe(false); await s('avísame de los pagos'); expect((await getPrefs(db, uid)).pago_proximo).toBe(true);
  expect(await s('/saldu')).toContain('/saldo'); expect(await s('/xyzxyz')).toContain('No conozco');
});
it('piezas sueltas', () => {
  expect(parecido('presupueto')).toBe('presupuesto'); expect(parecido('zzzzzz')).toBeNull();
  expect(periodoDe('en noviembre', '2026-12-28')).toMatchObject({ from: '2026-11-01', to: '2026-11-30' }); expect(periodoDe('la semana pasada', '2026-12-28')).toMatchObject({ from: '2026-12-21', to: '2026-12-27' });
  const D = { name: 'D', bank: null, type: 'debito', kind: 'gastar', is_active: true, currency: 'PEN' } as unknown as Account; expect(matchAccount([D], 'sueldo')).toBeNull();
  for (const t of ['café 12', 'pon 20 de taxi', 'dame 15 de pan', 'crea un gasto de 20 en taxi']) expect(parseByRules(t).intent, t).toBe('registrar');
});
it('tarjeta: pagar el día del corte o por adelantado baja lo que se debe; la deuda inicial va primero; el botón pregunta la cuenta', async () => {
  const { buildCardView } = await import('@lucabot/core');
  const acc = (opening: number, bal: number) => ({ id: 'c', name: 'X', type: 'credito', credit_cut_day: 28, credit_pay_day: 5, credit_limit_cents: 500000, opening_balance_cents: opening, balance_cents: bal } as never);
  const g = (d: string, n: number) => ({ id: d, account_id: 'c', to_account_id: null, type: 'gasto', amount_home_cents: n, occurred_at: new Date(`${d}T15:00:00Z`), installments_total: null, person_tag: null, merchant: 'x' }) as never;
  const p = (d: string, n: number) => ({ id: `p${d}`, account_id: 'b', to_account_id: 'c', type: 'transferencia', amount_home_cents: n, occurred_at: new Date(`${d}T15:00:00Z`), installments_total: null, person_tag: null, merchant: 'x' }) as never;
  expect(buildCardView(acc(0, 0), [g('2026-12-10', 50000), p('2026-12-28', 50000)], '2026-12-28', TZ).closed!.pending_cents).toBe(0);
  expect(buildCardView(acc(0, -20000), [g('2026-12-10', 50000), p('2026-12-15', 30000)], '2026-12-29', TZ).closed!.pending_cents).toBe(20000);
  expect(buildCardView(acc(-30000, -50000), [g('2026-12-10', 50000), p('2026-12-15', 30000)], '2026-12-29', TZ).closed!.pending_cents).toBe(50000);
  const b = await cuenta('BBVA Black'); const antes = (await txs()).length;
  const m = await say(app, T, { button_id: `metas:tarjeta:pagar:${b.id}`, button_title: 'Pagar' }); expect(m.text).toMatch(/De qué cuenta salió|nada por pagar/); expect((await txs()).length).toBe(antes);
});

it('dictado y habla de todos los días', () => {
  const r = (t: string) => parseByRules(t, ['Sueldo CCECC', 'Débito BCP', 'Yape', 'Efectivo']); const i = (t: string) => r(t).items[0];
  expect(i('gasté veinte soles en taxi')).toMatchObject({ amount: 20, merchant: 'Taxi' }); expect(i('ciento cincuenta y dos soles de mercado').amount).toBe(152); expect(i('mil doscientos soles de alquiler').amount).toBe(1200);
  expect(i('compré 3 cervezas a 8')).toMatchObject({ amount: 8, quantity: 3 }); expect(i('cena con brenda 80 a medias').merchant).toBe('Cena'); expect(i('mercado 120 la mitad es de brenda').merchant).toBe('Mercado');
  expect(i('pasé 100 de efectivo a yape')).toMatchObject({ type: 'transferencia', account_hint: 'efectivo', to_account_hint: 'yape' }); expect(i('vendí mi bici en 300')).toMatchObject({ type: 'ingreso', amount: 300 });
  expect(i('me devolvieron 40 del zara')).toMatchObject({ type: 'ingreso', merchant: 'Zara', category_hint: 'Reintegros' }); expect(i('me regalaron 100').type).toBe('ingreso');
  expect(r('corrige el último a 25')).toMatchObject({ intent: 'corregir', correction: { value: '25' } }); expect(r('eso fue con yape')).toMatchObject({ intent: 'corregir', correction: { field: 'account' } }); expect(r('no era un gasto').intent).toBe('deshacer');
});
it('preguntas y pedidos que no son gastos: nunca se cuelga ni anota', async () => {
  const n = (await txs()).length;
  for (const q of ['pausa los avisos', 'reanuda los avisos', 'silencia los avisos', 'cuál es mi patrimonio', 'qué me toca pagar esta semana', 'qué suscripciones tengo', 'cuánto he ahorrado este año', 'exporta mis datos', 'dame un consejo', 'estoy gastando mucho?', 'no funciona', 'borra mi cuenta', 'cuánto me debe Carlos', 'cancela la meta cusco', 'cuál es el sentido de la vida']) expect(await s(q), q).not.toMatch(/No vi ningún monto|^$/);
  expect(await s('cuánto pago al mes de netflix')).toContain('al año'); expect((await txs()).length).toBe(n);
});
it('compromiso con día que ya pasó: ofrece "Ya lo pagué este mes" y deja de descontarse', async () => {
  const hoy = Number(todayYmd(new Date(), TZ).slice(8, 10)); if (hoy < 2) return;
  const r = await say(app, T, { text: 'compromiso internet 90 el 1' }); const b = r.options.find((o) => o.title === 'Ya lo pagué este mes')!; expect(b).toBeTruthy();
  expect((await say(app, T, { button_id: b.id, button_title: b.title })).text).toContain('marcado como pagado'); expect(await s('/compromisos')).not.toMatch(new RegExp(`1 ${['ene','feb','mar','abr','may','jun','jul','ago','sep','oct','nov','dic'][new Date().getMonth()]} · Internet · S/\\. 90$`, 'm'));
});

it('cuotas solo con tarjeta de crédito, cualquier número, y se reparten del total', async () => {
  expect(await s('tele 1200 en 4 cuotas con yape')).toMatch(/un solo pago/); expect((await txs()).find((x) => x.merchant === 'Tele')!.installments_total).toBeNull();
  expect(await s('lavadora 1000 en 5 cuotas')).toMatch(/BBVA Black.*5 cuotas de S\/\. 200\.00/s);
});
