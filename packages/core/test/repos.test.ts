import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import pg from 'pg';
import { getPool, closePool } from '../src/db/pool.js';
import { createUser, deleteUserByPhone } from '../src/db/users.js';
import { createAccount, listAccounts, principalAccount, matchAccount } from '../src/db/accounts.js';
import { createTx, listTx, updateTx, deleteTx, lastWhatsappTx, confirmAll } from '../src/db/transactions.js';
import { categoryIndex, buildTree, listCategories } from '../src/db/categories.js';
import { upsertBudget, effectiveBudgets } from '../src/db/budgets.js';
import { createCommitment, commitmentOccurrences, payCommitment, occurrences } from '../src/db/commitments.js';
import { createLoginToken, redeemLoginToken, createSession, findSessionUser, hashSecret } from '../src/db/misc.js';
import { monthSummary, orderCommitments } from '../src/services/summary.js';
import { createGoal } from '../src/db/misc.js';
import { findDuplicates } from '../src/db/transactions.js';
import { dedupeHash } from '../src/calc.js';
import { dayStart, todayYmd, addDays } from '../src/dates.js';

const PHONE = '51900000777';
let db: pg.Pool;
let uid: string;
let user: Awaited<ReturnType<typeof createUser>>;
let yape: string, bcp: string, ahorro: string, tc: string;
const COMIDA = '00000000-0000-0000-0000-000000000102';
const CAFES = '00000000-0000-0000-0000-000000000121';
const TRANSPORTE = '00000000-0000-0000-0000-000000000103';
const VIVIENDA = '00000000-0000-0000-0000-000000000101';

beforeAll(async () => {
  db = getPool();
  await deleteUserByPhone(db, PHONE);
  await deleteUserByPhone(db, '51900000778');
  await deleteUserByPhone(db, '51900000779');
  user = await createUser(db, { phone: PHONE, name: 'Prueba' });
  uid = user.id;
  yape = (await createAccount(db, uid, { name: 'Yape', bank: 'BCP', kind: 'gastar', type: 'billetera', opening_balance_cents: 10000, sort_order: 1 })).id;
  bcp = (await createAccount(db, uid, { name: 'Débito BCP', bank: 'BCP', kind: 'gastar', type: 'debito', opening_balance_cents: 100000, sort_order: 2 })).id;
  tc = (await createAccount(db, uid, { name: 'Crédito BBVA', bank: 'BBVA', kind: 'gastar', type: 'credito', opening_balance_cents: 0, credit_pay_day: 5, sort_order: 3 })).id;
  ahorro = (await createAccount(db, uid, { name: 'Ahorro', bank: 'BCP', kind: 'guardar', type: 'ahorro', opening_balance_cents: 50000, sort_order: 4 })).id;
});

afterAll(async () => {
  await deleteUserByPhone(db, PHONE);
  await closePool();
});

describe('cuentas', () => {
  it('balance = apertura + ingresos − gastos − transferencias salientes + entrantes, solo confirmadas', async () => {
    await createTx(db, uid, { type: 'ingreso', amount_cents: 50000, account_id: bcp });
    await createTx(db, uid, { type: 'gasto', amount_cents: 1200, account_id: yape, category_id: CAFES, merchant: 'Café' });
    await createTx(db, uid, { type: 'transferencia', amount_cents: 20000, account_id: bcp, to_account_id: ahorro });
    await createTx(db, uid, { type: 'gasto', amount_cents: 9999, account_id: yape, category_id: CAFES, status: 'por_confirmar' }); // no cuenta
    await createTx(db, uid, { type: 'gasto', amount_cents: 3000, account_id: tc, category_id: TRANSPORTE, merchant: 'Uber' });
    const accs = await listAccounts(db, uid);
    const by = Object.fromEntries(accs.map((a) => [a.id, a.balance_cents]));
    expect(by[yape]).toBe(10000 - 1200);
    expect(by[bcp]).toBe(100000 + 50000 - 20000);
    expect(by[ahorro]).toBe(50000 + 20000);
    expect(by[tc]).toBe(-3000);
  });
  it('cuenta principal es la primera billetera/débito y matchAccount entiende pistas', async () => {
    const accs = await listAccounts(db, uid);
    expect(principalAccount(accs)?.id).toBe(yape);
    expect(matchAccount(accs, 'con la tarjeta')?.id).toBe(tc);
    expect(matchAccount(accs, 'bbva')?.id).toBe(tc);
    expect(matchAccount(accs, 'yape')?.id).toBe(yape);
    expect(matchAccount(accs, 'ahorro')?.id).toBe(ahorro);
    expect(matchAccount(accs, 'bcp')?.id).toBe(bcp); // el nombre contiene BCP
    expect(matchAccount(accs, 'nada')).toBeNull();
  });
});

describe('categorías', () => {
  it('árbol base: Comida con 5 hijas, índice resuelve raíz, fijo y etiqueta', async () => {
    const tree = buildTree(await listCategories(db, uid, 'gasto'));
    const comida = tree.find((c) => c.name === 'Comida')!;
    expect(comida.children?.length).toBe(5);
    const idx = await categoryIndex(db, uid);
    expect(idx.root(CAFES)?.id).toBe(COMIDA);
    expect(idx.isFixed(VIVIENDA)).toBe(true);
    expect(idx.isFixed(CAFES)).toBe(false);
    expect(idx.label(CAFES)).toBe('Comida › Cafés');
    expect(idx.byName('cafes')?.id).toBe(CAFES);
    expect(idx.byName('Comida › Almuerzo trabajo')?.name).toBe('Almuerzo trabajo');
    expect(idx.byName('Sueldo', 'ingreso')?.kind).toBe('ingreso');
  });
});

describe('transacciones', () => {
  it('lista con filtros: tipo, cuenta, estado, q; total y cursor', async () => {
    // las "por confirmar" no entran en las listas normales (PEDIDO WEB 9); se piden aparte y sin periodo
    const all = await listTx(db, uid, 'America/Lima', { period: 'todo' });
    expect(all.count).toBe(4);
    expect(all.items.every((t) => t.status !== 'por_confirmar')).toBe(true);
    const pend = await listTx(db, uid, 'America/Lima', { period: 'hoy', status: 'por_confirmar' });
    expect(pend.count).toBe(1);
    expect(pend.items[0].amount_cents).toBe(9999);
    const gastos = await listTx(db, uid, 'America/Lima', { type: 'gasto', status: 'confirmada' });
    expect(gastos.count).toBe(2);
    expect(gastos.total_cents).toBe(-(1200 + 3000));
    const porYape = await listTx(db, uid, 'America/Lima', { account: yape });
    expect(porYape.count).toBe(1); // el café; la de 9999 está por confirmar
    const q = await listTx(db, uid, 'America/Lima', { q: 'uber' });
    expect(q.items[0].merchant).toBe('Uber');
    const porBcp = await listTx(db, uid, 'America/Lima', { account: bcp }); // ingreso + transferencia saliente
    expect(porBcp.count).toBe(2);
    const page1 = await listTx(db, uid, 'America/Lima', { limit: 2 });
    expect(page1.items.length).toBe(2);
    expect(page1.next_cursor).toBeTruthy();
    const page2 = await listTx(db, uid, 'America/Lima', { limit: 2, cursor: page1.next_cursor });
    expect(page2.items.length).toBe(2);
    expect(page2.items[0].id).not.toBe(page1.items[0].id);
    const hoy = await listTx(db, uid, 'America/Lima', { period: 'hoy' });
    expect(hoy.count).toBe(4);
  });
  it('un gasto sin categoría nace por_clasificar y al asignarle categoría se confirma', async () => {
    const t = await createTx(db, uid, { type: 'gasto', amount_cents: 500, account_id: yape, merchant: 'Bodega' });
    expect(t.status).toBe('por_clasificar');
    const u = await updateTx(db, uid, t.id, { category_id: CAFES });
    expect(u?.status).toBe('confirmada');
    expect(u?.cat_name).toBe('Cafés');
    expect(await deleteTx(db, uid, t.id)).toBe(true);
  });
  it('último por WhatsApp y confirmar todas', async () => {
    const t = await createTx(db, uid, { type: 'gasto', amount_cents: 700, account_id: yape, category_id: CAFES, merchant: 'Taxi', source: 'whatsapp_texto' });
    expect((await lastWhatsappTx(db, uid))?.id).toBe(t.id);
    expect((await lastWhatsappTx(db, uid, 2, 'taxi'))?.id).toBe(t.id);
    expect(await confirmAll(db, uid, 'por_confirmar')).toBe(1);
    await deleteTx(db, uid, t.id);
  });
  it('no deja ver movimientos de otro usuario', async () => {
    const other = await createUser(db, { phone: '51900000778', name: 'Otro' });
    const t = await createTx(db, uid, { type: 'gasto', amount_cents: 100, account_id: yape, category_id: CAFES });
    expect(await deleteTx(db, other.id, t.id)).toBe(false);
    await deleteTx(db, uid, t.id);
    await deleteUserByPhone(db, '51900000778');
  });
});

describe('presupuestos y compromisos', () => {
  it('el tope del mes pisa al base', async () => {
    await upsertBudget(db, uid, COMIDA, 'base', 40000);
    await upsertBudget(db, uid, COMIDA, '2026-02', 55000);
    expect((await effectiveBudgets(db, uid, '2026-01')).get(COMIDA)).toBe(40000);
    expect((await effectiveBudgets(db, uid, '2026-02')).get(COMIDA)).toBe(55000);
  });
  it('ocurrencias mensuales, únicas y semanales con pagado/no', async () => {
    const c = await createCommitment(db, uid, { name: 'Alquiler', amount_cents: 140000, category_id: VIVIENDA, account_id: bcp, frequency: 'mensual', due_day: 31 });
    expect(occurrences(c, '2026-02-01', '2026-02-28')).toEqual(['2026-02-28']); // recorta al último día
    const w = await createCommitment(db, uid, { name: 'Clases', amount_cents: 5000, frequency: 'semanal', due_weekday: 1 });
    expect(occurrences(w, '2026-04-01', '2026-04-30')).toEqual(['2026-04-06', '2026-04-13', '2026-04-20', '2026-04-27']);
    const u = await createCommitment(db, uid, { name: 'Matrícula', amount_cents: 9000, frequency: 'unico', due_date: '2026-04-15' });
    expect(occurrences(u, '2026-04-01', '2026-04-30')).toEqual(['2026-04-15']);
    const occ = await commitmentOccurrences(db, uid, '2026-04-01', '2026-04-30');
    expect(occ.filter((o) => o.paid).length).toBe(0);
    await payCommitment(db, uid, c.id, '2026-04-01', null);
    const occ2 = await commitmentOccurrences(db, uid, '2026-04-01', '2026-04-30');
    expect(occ2.find((o) => o.id === c.id)?.paid).toBe(true);
    expect(occ2.find((o) => o.id === c.id)?.next_due).toBe('2026-04-30');
  });
});

describe('revisión v0.1.1', () => {
  it('el saldo de una cuenta ignora movimientos de otro usuario que apunten a ella', async () => {
    const other = await createUser(db, { phone: '51900000779', name: 'Intruso' });
    const before = (await listAccounts(db, uid)).find((a) => a.id === bcp)!.balance_cents;
    await createTx(db, other.id, { type: 'transferencia', amount_cents: 99999, account_id: null, to_account_id: bcp });
    await createTx(db, other.id, { type: 'gasto', amount_cents: 777, account_id: bcp, category_id: CAFES });
    const after = (await listAccounts(db, uid)).find((a) => a.id === bcp)!.balance_cents;
    expect(after).toBe(before);
    await deleteUserByPhone(db, '51900000779');
  });
  it('findDuplicates filtra por tipo y excluye por_confirmar', async () => {
    const now = new Date();
    const pc = await createTx(db, uid, { type: 'gasto', amount_cents: 4444, account_id: yape, merchant: 'Dup', status: 'por_confirmar', occurred_at: now });
    const ing = await createTx(db, uid, { type: 'ingreso', amount_cents: 4444, account_id: yape, merchant: 'Dup', occurred_at: now });
    const h = dedupeHash(4444, yape, 'Dup');
    expect((await findDuplicates(db, uid, h, now, 'gasto')).length).toBe(0);
    expect((await findDuplicates(db, uid, h, now, 'ingreso')).length).toBe(1);
    const g = await createTx(db, uid, { type: 'gasto', amount_cents: 4444, account_id: yape, merchant: 'Dup', category_id: CAFES, occurred_at: now });
    expect((await findDuplicates(db, uid, h, now, 'gasto')).map((r) => r.id)).toEqual([g.id]);
    for (const t of [pc, ing, g]) await deleteTx(db, uid, t.id);
  });
  it('préstamo recuperado y deuda contraída no son ingreso real; metas sin cuenta se cubren con transferencias a guardar', async () => {
    const PRESTAMO = '00000000-0000-0000-0000-000000000209';
    const t1 = await createTx(db, uid, { type: 'ingreso', amount_cents: 10000, account_id: bcp, category_id: PRESTAMO });
    const goal = await createGoal(db, uid, { name: 'Sin cuenta', target_cents: 100000, monthly_cents: 35000 }); // ya hay 20000 transferidos a Ahorro este mes
    let s = await monthSummary(db, user, new Date());
    expect(s.income_other_cents).toBe(10000);
    expect(s.income_total_cents).toBe(s.income_cents + 10000);
    expect(s.goals_pending_cents).toBe(15000);
    const t2 = await createTx(db, uid, { type: 'transferencia', amount_cents: 15000, account_id: bcp, to_account_id: ahorro });
    s = await monthSummary(db, user, new Date());
    expect(s.goals_pending_cents).toBe(0);
    expect(s.libre_per_day_cents).toBe(Math.floor(s.libre_cents / s.info.days_left));
    expect(Number.isInteger(s.today.goal_cents)).toBe(true);
    expect(await deleteTx(db, uid, t1.id)).toBe(true); expect(await deleteTx(db, uid, t2.id)).toBe(true);
    await db.query('delete from goals where id = $1', [goal.id]);
  });
  it('orderCommitments: pendientes por fecha, luego pagados; Recargas es variable bajo Servicios', async () => {
    const o = orderCommitments([{ paid: true, next_due: '2026-04-03' }, { paid: false, next_due: '2026-04-21' }, { paid: false, next_due: '2026-04-05' }]);
    expect(o.map((x) => x.next_due)).toEqual(['2026-04-05', '2026-04-21', '2026-04-03']);
    const idx = await categoryIndex(db, uid);
    const rec = idx.byName('Recargas')!;
    expect(idx.isFixed(rec.id)).toBe(false);
    expect(idx.isFixed(rec.parent_id!)).toBe(true);
  });
});

describe('sesiones y enlaces', () => {
  it('token de un solo uso y sesión válida', async () => {
    const token = await createLoginToken(db, uid, 15);
    expect(await redeemLoginToken(db, token)).toBe(uid);
    expect(await redeemLoginToken(db, token)).toBeNull();
    const s = await createSession(db, uid);
    expect(s.length).toBeGreaterThan(40);
    expect(await findSessionUser(db, s)).toBe(uid);
    expect(await findSessionUser(db, 'no-existe')).toBeNull();
    // en la tabla no está el valor en claro
    const raw = await db.query('select count(*)::int as n from sessions where id = $1', [s]);
    expect(raw.rows[0].n).toBe(0);
    const hashed = await db.query('select count(*)::int as n from sessions where id = $1', [hashSecret(s)]);
    expect(hashed.rows[0].n).toBe(1);
  });
});

describe('resumen del mes', () => {
  it('Libre resta compromisos pendientes del mes y Hoy usa solo gasto variable de hoy', async () => {
    const today = todayYmd();
    const s = await monthSummary(db, user, new Date());
    expect(s.money.disponible_cents).toBe(10000 - 1200 - 9999 + 100000 + 50000 - 20000); // sin la tarjeta; el 9999 se confirmó con confirmAll
    expect(s.money.ahorrado_cents).toBe(70000);
    const pend = s.commitments.filter((o) => !o.paid).reduce((a, o) => a + o.amount_cents, 0);
    expect(s.libre_cents).toBe(s.money.disponible_cents - pend - s.goals_pending_cents);
    expect(s.variable_cents).toBe(1200 + 3000 + 9999);
    expect(s.today.spent_cents).toBe(1200 + 3000 + 9999);
    expect(s.curve.length).toBe(s.info.day);
    expect(s.curve[s.curve.length - 1].libre_cents).toBe(s.libre_cents);
    expect(s.card_payment?.amount_cents ?? 3000).toBe(3000); // solo si ya cerró el corte: lo del ciclo en curso todavía no toca pagar
    expect(s.info.start <= dayStart(addDays(today, 0))).toBe(true);
  });
});
