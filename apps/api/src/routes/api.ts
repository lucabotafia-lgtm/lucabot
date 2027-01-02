import { occurrences, addDays } from '@lucabot/core';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  listTx, createTx, updateTx, deleteTx, findTx, toTx, confirmAll, listAccounts, ajustarAperturas, findImportBatch, updateImportBatch, createAccount, updateAccount, findAccount,
  listCategories, buildTree, findCategory, createCategory, createCommitment, updateCommitment, findCommitment, payCommitment, periodOf,
  listGoals, createGoal, updateGoal, upsertBudget, todayYmd, monthlyDue, monthInfo, atTime
} from '@lucabot/core';
import { badRequest, notFound } from '../errors.js';
import { currentUser, requireAuth } from '../plugins/auth.js';
import { homeView, flowView, budgetsView, commitmentsView, accountView, goalView, accountsForMedio } from '../services/views.js';
import { onExpenseRegistered } from '../modules/notificaciones.js';
import { homeRoutes } from './home.js';

// las categorías base usan ids con ceros que no son UUID v4 válidos para z.uuid(), por eso un regex de GUID
const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, 'id inválido');
const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const cents = z.coerce.number().int();

/** `occurred_at` sin zona horaria ("2026-04-15T13:05:00") se interpreta en la zona del usuario; con zona o Z se respeta. */
function localizeOccurredAt<T extends { occurred_at?: string }>(b: T, tz: string): T {
  const v = b.occurred_at;
  if (!v || /(?:Z|[+-]\d{2}:?\d{2})$/i.test(v)) return b;
  const [d, t = '12:00'] = v.split('T');
  const base = atTime(d, t.slice(0, 5), tz);
  const sec = Number(t.slice(6, 8)) || 0;
  return { ...b, occurred_at: new Date(base.getTime() + sec * 1000).toISOString() };
}

function parse<T>(schema: z.ZodType<T>, data: unknown): T {
  const r = schema.safeParse(data);
  if (!r.success) throw badRequest(r.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '), 'validation');
  return r.data;
}

export async function apiRoutes(app: FastifyInstance) {
  app.addHook('preHandler', requireAuth);

  /** Toda referencia a cuenta o categoría se valida contra el usuario de la sesión (aislamiento multiusuario) */
  async function checkRefs(userId: string, b: { account_id?: string | null; to_account_id?: string | null; category_id?: string | null }) {
    if (b.account_id && !(await findAccount(app.db, userId, b.account_id))) throw badRequest('La cuenta no existe');
    if (b.to_account_id && !(await findAccount(app.db, userId, b.to_account_id))) throw badRequest('La cuenta de destino no existe');
    if (b.category_id && !(await findCategory(app.db, userId, b.category_id))) throw badRequest('La categoría no existe');
  }

  // ---------- home ----------
  app.get('/api/home', async (req) => homeView(app.db, currentUser(req)));
  await app.register(homeRoutes); // frente home: badges, marcas, presupuestos completos, foto del recibo

  // ---------- transacciones ----------
  const txQuery = z.object({
    period: z.enum(['hoy', '7dias', 'mes', 'anio', 'custom', 'todo']).optional(),
    from: ymd.optional(), to: ymd.optional(),
    type: z.enum(['todo', 'gasto', 'ingreso', 'transferencia']).optional(),
    account: uuid.optional(), status: z.enum(['confirmada', 'por_confirmar', 'por_clasificar']).optional(),
    category: uuid.optional(), q: z.string().max(100).optional(),
    medio: z.enum(['debito', 'credito', 'efectivo', 'yape', 'otro']).optional(), // frente home (D1): filtro por tipo de medio
    source: z.enum(['whatsapp_texto', 'whatsapp_foto', 'whatsapp_audio', 'web', 'importado', 'correo']).optional(),
    limit: z.coerce.number().int().min(1).max(500).optional(), cursor: z.string().optional()
  });
  app.get('/api/transactions', async (req) => {
    const u = currentUser(req);
    const { medio, source, ...q } = parse(txQuery, req.query);
    const accounts = medio ? [...accountsForMedio(await listAccounts(app.db, u.id), medio)] : undefined;
    if (medio && !accounts?.length) return { items: [], total_cents: 0, count: 0 };
    const r = await listTx(app.db, u.id, u.timezone, { ...q, ...(accounts ? { accounts } : {}), ...(source ? { source: [source] } : {}) });
    return { items: r.items, total_cents: r.total_cents, count: r.count, ...(r.next_cursor ? { next_cursor: r.next_cursor } : {}) };
  });

  const txBody = z.object({
    type: z.enum(['gasto', 'ingreso', 'transferencia']),
    amount_cents: cents.positive(),
    currency: z.string().length(3).optional(),
    fx_rate: z.number().positive().nullable().optional(),
    account_id: uuid.nullable().optional(),
    to_account_id: uuid.nullable().optional(),
    category_id: uuid.nullable().optional(),
    merchant: z.string().max(120).nullable().optional(),
    payee: z.string().max(120).nullable().optional(),
    note: z.string().max(500).nullable().optional(),
    occurred_at: z.string().datetime({ offset: true, local: true }).optional(), // sin zona = hora local del usuario
    status: z.enum(['confirmada', 'por_confirmar', 'por_clasificar']).optional(),
    person_tag: z.string().max(60).nullable().optional(),
    passthrough: z.boolean().optional(), // plata de paso: entra (to_account_id) o sale (account_id)
    installments_total: z.number().int().min(2).max(48).nullable().optional() // compra en cuotas desde la web (A.5 #10): el monto es el precio total; la tarjeta reparte las cuotas por mes
  });
  async function checkPaso(userId: string, type: string, from: string | null, to: string | null) {
    if (type !== 'transferencia' || !!from === !!to) throw badRequest('La plata de paso entra a una cuenta tuya o sale de una: elige una sola.');
    if ((await findAccount(app.db, userId, (from ?? to)!))?.type === 'credito') throw badRequest('La plata de paso va en una cuenta con saldo, no en una tarjeta de crédito.');
  }
  app.post('/api/transactions', async (req, reply) => {
    const u = currentUser(req);
    const b = localizeOccurredAt(parse(txBody, req.body), u.timezone);
    if (b.passthrough) await checkPaso(u.id, b.type, b.account_id ?? null, b.to_account_id ?? null);
    else if (b.type === 'transferencia' && !b.to_account_id) throw badRequest('Una transferencia necesita cuenta de destino (to_account_id)');
    await checkRefs(u.id, b);
    if (b.installments_total && (b.type !== 'gasto' || (await listAccounts(app.db, u.id)).find((a) => a.id === b.account_id)?.type !== 'credito')) throw badRequest('Las cuotas son solo para compras con tarjeta de crédito.');
    const row = await createTx(app.db, u.id, { ...b, source: 'web', installment_n: b.installments_total ? 1 : null });
    void onExpenseRegistered(app.db, u, row).catch(() => undefined);
    reply.code(201);
    return toTx(row);
  });
  /** Un movimiento del historial importado no explica el saldo de hoy (al importar se compensó en la apertura): corregirlo o borrarlo tampoco lo cambia. */
  const sinMoverSaldo = async <T>(userId: string, txId: string, f: () => Promise<T>): Promise<T> => {
    const h = await app.db.query<{ b: string | null }>('select import_batch_id as b from transactions where id = $1 and user_id = $2 and import_key is not null', [txId, userId]);
    if (!h.rowCount) return f();
    const antes = new Map((await listAccounts(app.db, userId, true)).map((a) => [a.id, a.balance_cents]));
    const out = await f(); const d: Record<string, number> = {};
    for (const a of await listAccounts(app.db, userId, true)) { const x = a.balance_cents - (antes.get(a.id) ?? a.balance_cents); if (x && !a.linked_to) d[a.id] = x; }
    await ajustarAperturas(app.db, userId, d, -1);
    // y el lote recuerda el cambio, para que deshacerlo entero siga cuadrando
    const lote = h.rows[0].b ? await findImportBatch(app.db, userId, h.rows[0].b) : null;
    if (lote && Object.keys(d).length) { const aj = { ...((lote.summary.ajustes as Record<string, number> | undefined) ?? {}) }; for (const [k, x] of Object.entries(d)) aj[k] = (aj[k] ?? 0) + x; await updateImportBatch(app.db, lote.id, { summary: { ...lote.summary, ajustes: aj } }); }
    return out;
  };
  app.patch<{ Params: { id: string } }>('/api/transactions/:id', async (req) => {
    const u = currentUser(req);
    const b = localizeOccurredAt(parse(txBody.partial(), req.body), u.timezone);
    await checkRefs(u.id, b);
    const cur = await findTx(app.db, u.id, req.params.id);
    if (!cur) throw notFound('Movimiento no encontrado');
    // los aportes a inversiones son transferencias sin cuenta de destino: al editar su monto no se les exige una
    const paso = b.passthrough ?? (cur.passthrough && (b.type ?? cur.type) === 'transferencia');
    if (paso) await checkPaso(u.id, b.type ?? cur.type, b.account_id === undefined ? cur.account_id : b.account_id, b.to_account_id === undefined ? cur.to_account_id : b.to_account_id);
    const aFuera = !cur.passthrough && cur.type === 'transferencia' && !cur.to_account_id && !b.to_account_id;
    if (!paso && (b.type ?? cur.type) === 'transferencia' && !aFuera) {
      const from = b.account_id === undefined ? cur.account_id : b.account_id; const to = b.to_account_id === undefined ? cur.to_account_id : b.to_account_id;
      if (!from || !to || from === to) throw badRequest('Elige de qué cuenta salió y a cuál llegó (distintas).');
    }
    const row = await sinMoverSaldo(u.id, req.params.id, () => updateTx(app.db, u.id, req.params.id, b));
    if (!row) throw notFound('Movimiento no encontrado');
    return toTx(row);
  });
  app.delete<{ Params: { id: string } }>('/api/transactions/:id', async (req) => {
    const u = currentUser(req);
    if (!(await sinMoverSaldo(u.id, req.params.id, () => deleteTx(app.db, u.id, req.params.id)))) throw notFound('Movimiento no encontrado');
    return { ok: true };
  });
  app.post('/api/transactions/confirm-all', async (req) => {
    const u = currentUser(req);
    const b = parse(z.object({ status: z.enum(['por_confirmar', 'por_clasificar']).default('por_confirmar') }), req.body ?? {});
    const n = await confirmAll(app.db, u.id, b.status);
    return { ok: true, confirmed: n };
  });

  // ---------- cuentas ----------
  const accBody = z.object({
    name: z.string().min(1).max(60), bank: z.string().max(40).nullable().optional(),
    kind: z.enum(['gastar', 'guardar']), type: z.enum(['efectivo', 'billetera', 'debito', 'credito', 'ahorro', 'inversion']),
    currency: z.string().length(3).optional(), opening_balance_cents: cents.optional(),
    credit_cut_day: z.number().int().min(1).max(31).nullable().optional(), credit_pay_day: z.number().int().min(1).max(31).nullable().optional(),
    credit_limit_cents: cents.nullable().optional(), last4: z.string().length(4).nullable().optional(), sort_order: z.number().int().optional()
  });
  // la web manda `purpose` (gastar | guardar); en la tabla es `kind`
  const accIn = (b: Record<string, unknown>) => { const { purpose, ...rest } = b; return purpose && !rest.kind ? { ...rest, kind: purpose } : rest; };
  app.get('/api/accounts', async (req) => ({ items: (await listAccounts(app.db, currentUser(req).id)).map(accountView) }));
  app.post('/api/accounts', async (req, reply) => {
    const a = await createAccount(app.db, currentUser(req).id, parse(accBody, accIn((req.body ?? {}) as Record<string, unknown>)));
    reply.code(201);
    return accountView(a);
  });
  app.get<{ Params: { id: string } }>('/api/accounts/:id', async (req) => {
    const a = await findAccount(app.db, currentUser(req).id, req.params.id);
    if (!a) throw notFound('Cuenta no encontrada');
    return accountView(a);
  });
  app.patch<{ Params: { id: string } }>('/api/accounts/:id', async (req) => {
    const a = await updateAccount(app.db, currentUser(req).id, req.params.id, parse(accBody.partial().extend({ is_active: z.boolean().optional() }), accIn((req.body ?? {}) as Record<string, unknown>)));
    if (!a) throw notFound('Cuenta no encontrada');
    return accountView(a);
  });

  // ---------- categorías ----------
  app.get('/api/categories', async (req) => {
    const q = parse(z.object({ kind: z.enum(['gasto', 'ingreso']).optional() }), req.query);
    return { items: buildTree(await listCategories(app.db, currentUser(req).id, q.kind)) };
  });
  app.post('/api/categories', async (req, reply) => {
    const b = parse(z.object({ kind: z.enum(['gasto', 'ingreso']), name: z.string().min(1).max(40), emoji: z.string().max(8).optional(), nature: z.enum(['necesidad', 'gusto', 'ahorro']).nullable().optional(), is_fixed: z.boolean().optional(), parent_id: uuid.nullable().optional() }), req.body);
    reply.code(201);
    return createCategory(app.db, currentUser(req).id, b);
  });

  // ---------- compromisos ----------
  const comBody = z.object({
    name: z.string().min(1).max(60), emoji: z.string().max(8).optional(), amount_cents: cents.min(0), currency: z.string().length(3).optional(),
    category_id: uuid.nullable().optional(), account_id: uuid.nullable().optional(),
    frequency: z.enum(['mensual', 'semanal', 'unico', 'anual']), due_day: z.number().int().min(1).max(31).nullable().optional(),
    due_weekday: z.number().int().min(0).max(6).nullable().optional(), due_date: ymd.nullable().optional(), remaining: z.number().int().min(0).nullable().optional()
  });
  app.get('/api/commitments', async (req) => {
    const u = currentUser(req);
    const items = await commitmentsView(app.db, u);
    return { items: items.map(({ period: _p, ...o }) => o) };
  });
  app.post('/api/commitments', async (req, reply) => {
    const b = parse(comBody, req.body);
    if (b.frequency === 'mensual' && !b.due_day) throw badRequest('Un compromiso mensual necesita due_day');
    if (b.frequency === 'semanal' && b.due_weekday == null) throw badRequest('Un compromiso semanal necesita due_weekday');
    if ((b.frequency === 'unico' || b.frequency === 'anual') && !b.due_date) throw badRequest('Un compromiso único necesita due_date');
    await checkRefs(currentUser(req).id, b);
    reply.code(201);
    return createCommitment(app.db, currentUser(req).id, b);
  });
  app.patch<{ Params: { id: string } }>('/api/commitments/:id', async (req) => {
    const body = parse(comBody.partial().extend({ is_active: z.boolean().optional() }), req.body);
    await checkRefs(currentUser(req).id, body);
    const c = await updateCommitment(app.db, currentUser(req).id, req.params.id, body);
    if (!c) throw notFound('Compromiso no encontrado');
    return c;
  });
  app.post<{ Params: { id: string } }>('/api/commitments/:id/pay', async (req) => {
    const u = currentUser(req);
    const b = parse(z.object({ transaction_id: uuid.optional(), period: ymd.optional(), amount_cents: cents.positive().optional() }), req.body ?? {});
    const c = await findCommitment(app.db, u.id, req.params.id);
    if (!c) throw notFound('Compromiso no encontrado');
    const today = todayYmd(new Date(), u.timezone);
    const due = c.frequency === 'mensual' ? monthlyDue(monthInfo(new Date(), u.timezone).month, c.due_day ?? 1) : c.frequency === 'unico' ? (c.due_date ?? today) : c.frequency === 'anual' ? (occurrences(c, today, addDays(today, 366))[0] ?? today) : today;
    // `period` puede venir como la fecha de la ocurrencia (next_due); se normaliza al periodo del compromiso
    const period = periodOf(c, b.period ?? due);
    let txId = b.transaction_id ?? null;
    if (txId && !(await findTx(app.db, u.id, txId))) throw badRequest('El movimiento no existe');
    if (!txId) {
      const accounts = await listAccounts(app.db, u.id);
      const payFrom = c.account_id ? accounts.find((a) => a.id === c.account_id) ?? null : null;
      const amount = b.amount_cents ?? (c.amount_cents > 0 ? c.amount_cents : payFrom?.type === 'credito' ? Math.max(0, -payFrom.balance_cents) : 0);
      if (amount <= 0) throw badRequest('Indica amount_cents para registrar el pago');
      const isCard = payFrom?.type === 'credito' && c.amount_cents === 0;
      const source = accounts.find((a) => a.kind === 'gastar' && a.type === 'debito') ?? accounts.find((a) => a.kind === 'gastar' && a.type !== 'credito') ?? null;
      const tx = isCard
        ? await createTx(app.db, u.id, { type: 'transferencia', amount_cents: amount, account_id: source?.id ?? null, to_account_id: payFrom!.id, merchant: c.name, source: 'web' })
        : await createTx(app.db, u.id, { type: 'gasto', amount_cents: amount, account_id: c.account_id ?? source?.id ?? null, category_id: c.category_id, merchant: c.name, status: 'confirmada', source: 'web' });
      txId = tx.id;
    }
    await payCommitment(app.db, u.id, c.id, period, txId);
    return { ok: true, transaction_id: txId, period };
  });

  // ---------- metas ----------
  const goalBody = z.object({
    name: z.string().min(1).max(60), emoji: z.string().max(8).optional(), target_cents: cents.positive(), saved_cents: cents.min(0).optional(),
    deadline: ymd.nullable().optional(), priority: z.number().int().min(1).optional(), monthly_cents: cents.min(0).optional(), account_id: uuid.nullable().optional()
  });
  app.get('/api/goals', async (req) => { const u = currentUser(req); return { items: (await listGoals(app.db, u.id)).map((g) => goalView(g, new Date(), u.timezone)) }; });
  app.post('/api/goals', async (req, reply) => {
    const u = currentUser(req);
    const b = parse(goalBody, req.body);
    await checkRefs(u.id, b);
    reply.code(201);
    return goalView(await createGoal(app.db, u.id, b), new Date(), u.timezone);
  });
  app.patch<{ Params: { id: string } }>('/api/goals/:id', async (req) => {
    const u = currentUser(req);
    const body = parse(goalBody.partial().extend({ is_active: z.boolean().optional() }), req.body);
    await checkRefs(u.id, body);
    const g = await updateGoal(app.db, u.id, req.params.id, body);
    if (!g) throw notFound('Meta no encontrada');
    return goalView(g, new Date(), u.timezone);
  });

  // ---------- flujo ----------
  app.get('/api/flow', async (req) => {
    const u = currentUser(req);
    const q = parse(z.object({ period: z.enum(['hoy', '7dias', 'mes', 'anio']).default('mes'), ref: ymd.optional(), account: uuid.optional(), medio: z.enum(['debito', 'credito', 'efectivo', 'yape', 'otro']).optional(), compartidos: z.enum(['1', '0']).optional() }), req.query);
    return flowView(app.db, u, q.period, q.ref, q.account, new Date(), { medio: q.medio, compartidos: q.compartidos === '1' });
  });

  // ---------- presupuestos ----------
  app.get('/api/budgets', async (req) => {
    const u = currentUser(req);
    const q = parse(z.object({ month: z.string().regex(/^\d{4}-\d{2}$/).optional() }), req.query);
    return budgetsView(app.db, u, q.month ?? todayYmd(new Date(), u.timezone).slice(0, 7));
  });
  app.put('/api/budgets', async (req) => {
    const u = currentUser(req);
    const b = parse(z.object({ month: z.union([z.literal('base'), z.string().regex(/^\d{4}-\d{2}$/)]), category_id: uuid, limit_cents: cents.min(0) }), req.body);
    if (!(await findCategory(app.db, u.id, b.category_id))) throw badRequest('La categoría no existe');
    return upsertBudget(app.db, u.id, b.category_id, b.month, b.limit_cents);
  });
}
