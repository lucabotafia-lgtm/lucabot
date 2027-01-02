// Seed de la beta: dos usuarios con cuentas, presupuestos, compromisos, una meta y movimientos coherentes.
// Idempotente: borra y recrea todo lo de esos dos teléfonos. `pnpm --filter @lucabot/core seed`
// Teléfonos por SEED_PHONES="51...,51..." (nombres en SEED_NAMES="Brandon,Brenda").
import type { Db } from './db/pool.js';
import { getPool, closePool, withTransaction } from './db/pool.js';
import { createUser, deleteUserByPhone } from './db/users.js';
import { createAccount } from './db/accounts.js';
import { createTx } from './db/transactions.js';
import { upsertBudget } from './db/budgets.js';
import { createCommitment, listCommitments, updateCommitment, payCommitment, monthlyDue } from './db/commitments.js';
import { createGoal } from './db/misc.js';
import { addDays, addMonths, atTime, daysInMonth, monthInfo, todayYmd, weekdayOf, DEFAULT_TZ, type Ymd } from './dates.js';

export interface SeedUser { phone: string; name: string }

export const DEFAULT_SEED_USERS: SeedUser[] = [
  { phone: '51999000001', name: 'Brandon' },
  { phone: '51999000002', name: 'Brenda' }
];

// categorías base (ids fijos del 0001_schema.sql)
const CAT = {
  vivienda: '00000000-0000-0000-0000-000000000101',
  comida: '00000000-0000-0000-0000-000000000102',
  transporte: '00000000-0000-0000-0000-000000000103',
  delivery: '00000000-0000-0000-0000-000000000107',
  entretenimiento: '00000000-0000-0000-0000-000000000108',
  suscripciones: '00000000-0000-0000-0000-000000000111',
  cuidado: '00000000-0000-0000-0000-000000000114',
  cuotas: '00000000-0000-0000-0000-000000000116',
  otros: '00000000-0000-0000-0000-000000000118',
  sueldo: '00000000-0000-0000-0000-000000000201',
  cafes: '00000000-0000-0000-0000-000000000121',
  almuerzo: '00000000-0000-0000-0000-000000000122',
  supermercado: '00000000-0000-0000-0000-000000000123',
  restaurantes: '00000000-0000-0000-0000-000000000124',
  antojos: '00000000-0000-0000-0000-000000000125'
};

// generador determinista para que el seed sea reproducible
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

interface Plan { day: Ymd; time: string; amount: number; merchant: string; cat: string; acc: 'efectivo' | 'yape' | 'debito' | 'credito' }

function monthPlan(month: string, lastDay: number, rnd: () => number, variant: number): Plan[] {
  const out: Plan[] = [];
  const pick = <T>(arr: T[]) => arr[Math.floor(rnd() * arr.length)];
  const between = (a: number, b: number) => Math.round(a + rnd() * (b - a));
  for (let d = 1; d <= lastDay; d++) {
    const day = `${month}-${String(d).padStart(2, '0')}`;
    const wd = weekdayOf(day);
    const weekday = wd >= 1 && wd <= 5;
    if (weekday && (d + variant) % 3 !== 0) out.push({ day, time: '13:10', amount: between(11, 16), merchant: pick(['Menú de la esquina', 'Almuerzo oficina', 'La Lucha', 'Menú criollo']), cat: CAT.almuerzo, acc: pick(['yape', 'yape', 'efectivo']) });
    if ((d + variant) % 4 === 0) out.push({ day, time: '08:40', amount: between(7, 11), merchant: pick(['Starbucks', 'Café Tostado', 'Juan Valdez']), cat: CAT.cafes, acc: pick(['yape', 'efectivo']) });
    if ((d + variant) % 4 === 1) out.push({ day, time: '19:20', amount: between(12, 22), merchant: pick(['Uber', 'Taxi', 'Cabify', 'Didi']), cat: CAT.transporte, acc: pick(['yape', 'credito']) });
    if (wd === 6 && d <= 14) out.push({ day, time: '11:30', amount: between(60, 90), merchant: pick(['Plaza Vea', 'Tottus', 'Metro', 'Wong']), cat: CAT.supermercado, acc: 'debito' });
    if (wd === 0 && (d + variant) % 2 === 0) out.push({ day, time: '20:45', amount: between(32, 42), merchant: pick(['Rappi', 'PedidosYa']), cat: CAT.delivery, acc: 'credito' });
    if (wd === 5 && (d + variant) % 2 === 1) out.push({ day, time: '21:30', amount: between(28, 45), merchant: pick(['Cineplanet', 'Bar Lima', 'Pizzería Don Vito']), cat: CAT.entretenimiento, acc: 'credito' });
    if (d === 10 + variant) out.push({ day, time: '17:00', amount: between(25, 40), merchant: 'Barbería', cat: CAT.cuidado, acc: 'efectivo' });
    if (d === 14 - variant) out.push({ day, time: '16:15', amount: between(5, 9), merchant: pick(['Bodega', 'Tambo']), cat: CAT.antojos, acc: 'efectivo' });
    if (d === 18 + variant) out.push({ day, time: '12:00', amount: between(20, 45), merchant: 'Farmacia Inkafarma', cat: CAT.otros, acc: 'debito' });
  }
  return out;
}

export async function seedUser(db: Db, su: SeedUser, variant: number, now: Date): Promise<string> {
  const tz = DEFAULT_TZ;
  const today = todayYmd(now, tz);
  const cur = monthInfo(now, tz);
  const prevMonth = addMonths(cur.month, -1);
  const prevLast = daysInMonth(prevMonth);
  const rnd = rng(1234 + variant * 99);

  await db.query('delete from wa_messages where phone = $1', [su.phone]);
  await deleteUserByPhone(db, su.phone);
  const user = await createUser(db, { phone: su.phone, name: su.name, monthly_income_cents: 350000 });
  const uid = user.id;

  // cuentas
  const efectivo = await createAccount(db, uid, { name: 'Efectivo', bank: 'Efectivo', kind: 'gastar', type: 'efectivo', opening_balance_cents: 35000, sort_order: 0 });
  const yape = await createAccount(db, uid, { name: 'Yape', bank: 'BCP', kind: 'gastar', type: 'billetera', opening_balance_cents: 80000, sort_order: 1 });
  const debito = await createAccount(db, uid, { name: 'Débito BCP', bank: 'BCP', kind: 'gastar', type: 'debito', opening_balance_cents: 150000, last4: '4412', sort_order: 2 });
  const credito = await createAccount(db, uid, { name: 'Crédito BBVA Black', bank: 'BBVA', kind: 'gastar', type: 'credito', opening_balance_cents: 0, credit_cut_day: 28, credit_pay_day: 5, credit_limit_cents: 800000, last4: '0931', sort_order: 3 });
  const ahorro = await createAccount(db, uid, { name: 'Ahorro BCP', bank: 'BCP', kind: 'guardar', type: 'ahorro', opening_balance_cents: 250000, sort_order: 4 });
  const acc = { efectivo: efectivo.id, yape: yape.id, debito: debito.id, credito: credito.id };

  // presupuestos base
  const budgets: [string, number][] = [
    [CAT.vivienda, 140000], [CAT.comida, 40000], [CAT.transporte, 30000], [CAT.delivery, 10000],
    [CAT.entretenimiento, 15000], [CAT.suscripciones, 9500], [CAT.cuidado, 8000], [CAT.otros, 10000]
  ];
  for (const [c, l] of budgets) await upsertBudget(db, uid, c, 'base', l);

  // compromisos
  const alquiler = await createCommitment(db, uid, { name: 'Alquiler', emoji: '🏠', amount_cents: 140000, category_id: CAT.vivienda, account_id: debito.id, frequency: 'mensual', due_day: 21 });
  const netflix = await createCommitment(db, uid, { name: 'Netflix', emoji: '📺', amount_cents: 3000, category_id: CAT.suscripciones, account_id: credito.id, frequency: 'mensual', due_day: 17 });
  const spotify = await createCommitment(db, uid, { name: 'Spotify', emoji: '🎵', amount_cents: 2000, category_id: CAT.suscripciones, account_id: credito.id, frequency: 'mensual', due_day: 3 });
  const rayban = await createCommitment(db, uid, { name: 'Cuota Rayban', emoji: '🕶️', amount_cents: 11300, category_id: CAT.cuotas, account_id: credito.id, frequency: 'mensual', due_day: 25, remaining: 4 });
  // el pago de la tarjeta se crea solo al crear la tarjeta
  const auto = (await listCommitments(db, uid)).find((c) => c.account_id === credito.id && c.amount_cents === 0)!;
  const pagoTarjeta = (await updateCommitment(db, uid, auto.id, { name: 'Pago tarjeta BBVA' }))!;

  // meta
  await createGoal(db, uid, { name: 'Viaje a Cusco', emoji: '✈️', target_cents: 200000, saved_cents: 60000, monthly_cents: 20000, priority: 1, account_id: ahorro.id });

  const addTx = (p: Plan) => createTx(db, uid, {
    type: 'gasto', amount_cents: p.amount * 100, account_id: acc[p.acc], category_id: p.cat, merchant: p.merchant, occurred_at: atTime(p.day, p.time, tz), status: 'confirmada', source: 'whatsapp_texto'
  });

  // ---- mes anterior: sueldo el 30 (o último día) + ~19 gastos + aporte a la meta ----
  const salaryDayPrev = `${prevMonth}-${String(Math.min(30, prevLast)).padStart(2, '0')}`;
  await createTx(db, uid, { type: 'ingreso', amount_cents: 350000, account_id: debito.id, category_id: CAT.sueldo, merchant: 'Sueldo', occurred_at: atTime(salaryDayPrev, '09:00', tz), source: 'web' });
  const prevPlan = monthPlan(prevMonth, prevLast, rnd, variant).filter((_, i) => i % 2 === 0).slice(0, 16);
  let prevCardDebt = 0;
  for (const p of prevPlan) { await addTx(p); if (p.acc === 'credito') prevCardDebt += p.amount * 100; }
  // compromisos del mes anterior pagados (alquiler y suscripciones)
  const prevPaid: [typeof alquiler, string][] = [[alquiler, '21'], [netflix, '17'], [spotify, '03']];
  for (const [c, dd] of prevPaid) {
    const t = await createTx(db, uid, { type: 'gasto', amount_cents: c.amount_cents, account_id: c.account_id, category_id: c.category_id, merchant: c.name, occurred_at: atTime(`${prevMonth}-${dd}`, '10:00', tz), source: 'web' });
    await payCommitment(db, uid, c.id, `${prevMonth}-01`, t.id);
    if (c.account_id === credito.id) prevCardDebt += c.amount_cents;
  }
  await createTx(db, uid, { type: 'transferencia', amount_cents: 20000, account_id: debito.id, to_account_id: ahorro.id, merchant: 'Aporte Viaje a Cusco', occurred_at: atTime(`${prevMonth}-02`, '10:30', tz), source: 'web' });

  // ---- mes en curso: gastos hasta hoy (sin futuros) ----
  const curPlan = monthPlan(cur.month, cur.days_in_month, rnd, variant).filter((p) => p.day < today || (p.day === today && atTime(p.day, p.time, tz) <= now));
  for (const p of curPlan) await addTx(p);
  // compromisos del mes en curso ya vencidos → pagados
  const curCommits = [alquiler, netflix, spotify, rayban];
  for (const c of curCommits) {
    const due = monthlyDue(cur.month, c.due_day!);
    if (due <= today) {
      const t = await createTx(db, uid, { type: 'gasto', amount_cents: c.amount_cents, account_id: c.account_id, category_id: c.category_id, merchant: c.name, occurred_at: atTime(due, '10:00', tz), source: 'web' });
      await payCommitment(db, uid, c.id, `${cur.month}-01`, t.id);
    }
  }
  // pago de la tarjeta del mes anterior el día 5 (transferencia débito → crédito)
  if (prevCardDebt > 0 && `${cur.month}-05` <= today) {
    const t = await createTx(db, uid, { type: 'transferencia', amount_cents: prevCardDebt, account_id: debito.id, to_account_id: credito.id, merchant: 'Pago tarjeta BBVA', occurred_at: atTime(`${cur.month}-05`, '11:00', tz), source: 'web' });
    await payCommitment(db, uid, pagoTarjeta.id, `${cur.month}-01`, t.id);
  }
  // un par de pendientes para que la web muestre "Por confirmar" y "Por clasificar"
  const yest = addDays(today, -1);
  await createTx(db, uid, { type: 'gasto', amount_cents: 1800, account_id: yape.id, merchant: 'Pago varios', note: 'yape 18 a Carlos', occurred_at: atTime(yest, '18:05', tz), status: 'por_confirmar', source: 'whatsapp_texto' });
  await createTx(db, uid, { type: 'gasto', amount_cents: 3200, account_id: debito.id, merchant: 'Pago POS 4412', occurred_at: atTime(yest, '20:10', tz), status: 'por_clasificar', source: 'whatsapp_foto' });

  return uid;
}

export async function seed(db: Db, users: SeedUser[] = DEFAULT_SEED_USERS, now = new Date()): Promise<string[]> {
  const ids: string[] = [];
  for (let i = 0; i < users.length; i++) ids.push(await seedUser(db, users[i], i, now));
  return ids;
}

function usersFromEnv(): SeedUser[] {
  const phones = (process.env.SEED_PHONES ?? '').split(',').map((s) => s.trim().replace(/^\+/, '')).filter(Boolean);
  if (!phones.length) return DEFAULT_SEED_USERS;
  const names = (process.env.SEED_NAMES ?? 'Brandon,Brenda').split(',').map((s) => s.trim());
  return phones.map((phone, i) => ({ phone, name: names[i] ?? DEFAULT_SEED_USERS[i]?.name ?? `Usuario ${i + 1}` }));
}

const isMain = process.argv[1] && /seed\.(ts|js)$/.test(process.argv[1]);
if (isMain) {
  const users = usersFromEnv();
  withTransaction((db) => seed(db, users), getPool())
    .then((ids) => { console.log('seed listo:', users.map((u, i) => `${u.name} ${u.phone} (${ids[i]})`).join(' · ')); return closePool(); })
    .catch((e) => { console.error('seed falló', e); process.exit(1); });
}
