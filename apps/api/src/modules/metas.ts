import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  listGoalsExt, findGoalExt, createGoalExt, updateGoalExt, addGoalContribution, listGoalContributions, goalCommitments, goalViewExt, goalPeriodOf, suggestGoalAmounts,
  listLoans, findLoan, createLoan, addLoanPayment, settleLoan, listLoanPayments, loanView, loansSummary,
  cardsView, buildCardView, cardTransactions, addCardReconciliation, lastCardReconciliation, ADJUSTMENT_MERCHANT, cardSettingsFor, setCardSettings, rolloverProjection, minimumPayment,
  calendarView, postponeCommitment, findCommitment, periodOf, payCommitment, commitmentOccurrences, paymentStatementOf, createCommitment, listCommitments,
  goalSeries, goalRhythmView, loansReduction,
  listAccounts, findAccount, createAccount, createTx, listConfirmedRows, toTx, principalAccount, savingsAccount,
  monthSummary, todayYmd, monthInfo, dayStart, dayEnd, atTime, monthOf, addDays, type UserRow, type Db, type Account
} from '@lucabot/core';
import { badRequest, notFound } from '../errors.js';
import { currentUser, requireAuth } from '../plugins/auth.js';

// Módulo "metas": Metas · Calendario · Préstamos · Tarjetas. Rutas bajo /api/metas/... (ver docs/RONDA_FINAL.md).
// Los comandos de WhatsApp del módulo van en src/bot/modules/metas.ts.

const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, 'id inválido');
const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const yyyymm = z.string().regex(/^\d{4}-\d{2}$/);
const cents = z.coerce.number().int();

function parse<T>(schema: z.ZodType<T>, data: unknown): T {
  const r = schema.safeParse(data);
  if (!r.success) throw badRequest(r.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '), 'validation');
  return r.data;
}

// categorías base (ids fijos de 0001_schema.sql y 0015_prestamos.sql)
export const CAT = {
  prestamoRecuperado: '00000000-0000-0000-0000-000000000209',
  deudaContraida: '00000000-0000-0000-0000-000000000210',
  prestamoOtorgado: '00000000-0000-0000-0000-000000000119',
  deudaDevuelta: '00000000-0000-0000-0000-000000000120',   // simétrica de Deuda contraída: lo que devuelvo no es gasto (migración 0033)
  cuotasDeudas: '00000000-0000-0000-0000-000000000116',
  reintegros: '00000000-0000-0000-0000-000000000208'
};

/** Resumen corto para las insignias del menú Más */
export async function metasResumen(db: Db, u: UserRow, now = new Date()) {
  const today = todayYmd(now, u.timezone);
  const info = monthInfo(now, u.timezone);
  const [goals, loans, cards, occ] = await Promise.all([
    listGoalsExt(db, u.id), loansSummary(db, u.id), cardsView(db, u, now), commitmentOccurrences(db, u.id, addDays(today, -60), addDays(today, 7))
  ]);
  const activas = goals.filter((g) => g.status === 'activa').length;
  const atrasados = occ.filter((o) => !o.paid && o.next_due < today).length;
  const proximos = occ.filter((o) => !o.paid && o.next_due >= today).length;
  const tarjetas = cards.reduce((s, c) => s + (c.closed?.pending_cents ?? 0), 0);
  return {
    metas: { activas, label: activas ? `${activas} activa${activas === 1 ? '' : 's'}` : 'Crea la primera' },
    calendario: { atrasados, proximos, label: atrasados ? `${atrasados} atrasado${atrasados === 1 ? '' : 's'}` : proximos ? `${proximos} esta semana` : 'Al día' },
    prestamos: { me_deben_cents: loans.me_deben_cents, debo_cents: loans.debo_cents, label: loans.me_deben_cents ? `Te deben ${fmt(loans.me_deben_cents)}` : loans.debo_cents ? `Debes ${fmt(loans.debo_cents)}` : 'Nada pendiente' },
    tarjetas: { count: cards.length, por_pagar_cents: tarjetas, label: cards.length ? (tarjetas ? `${fmt(tarjetas)} este mes` : 'Sin deuda') : 'Agrega una' },
    month: info.month
  };
}

const fmt = (c: number) => `S/ ${Math.round(c / 100).toLocaleString('en-US')}`;

/** Crea la transferencia del aporte (cuenta de gastar → cuenta de ahorro de la meta) y lo anota en goal_contributions */
export async function aportarMeta(db: Db, u: UserRow, goalId: string, amount: number, opts: { from_account_id?: string | null; source?: 'web' | 'whatsapp_texto'; now?: Date } = {}) {
  const g = await findGoalExt(db, u.id, goalId);
  if (!g) throw notFound('Meta no encontrada');
  const now = opts.now ?? new Date();
  const today = todayYmd(now, u.timezone);
  const accounts = await listAccounts(db, u.id);
  const to = (g.account_id ? accounts.find((a) => a.id === g.account_id) : null) ?? savingsAccount(accounts);
  const from = (opts.from_account_id ? accounts.find((a) => a.id === opts.from_account_id) : null) ?? principalAccount(accounts);
  let txId: string | null = null;
  if (to && from && to.id !== from.id) {
    const tx = await createTx(db, u.id, { type: 'transferencia', amount_cents: amount, account_id: from.id, to_account_id: to.id, merchant: `Aporte ${g.name}`, note: 'Meta', status: 'confirmada', source: opts.source ?? 'web', occurred_at: now });
    txId = tx.id;
  }
  const c = await addGoalContribution(db, u.id, g.id, { amount_cents: amount, period: goalPeriodOf(g.rhythm, today), transaction_id: txId });
  let goal = (await findGoalExt(db, u.id, g.id))!;
  if (goal.saved_cents >= goal.target_cents && goal.status === 'activa') goal = (await updateGoalExt(db, u.id, g.id, { status: 'completada' }))!;
  return { contribution: c, goal, transaction_id: txId, to_account: to ? { id: to.id, name: to.name } : null };
}

export async function register(app: FastifyInstance): Promise<void> {
  await app.register(async (r) => {
    r.addHook('preHandler', requireAuth);
    const db = app.db;

    r.get('/api/metas/resumen', async (req) => metasResumen(db, currentUser(req)));

    // ---------- metas ----------
    const goalBody = z.object({
      name: z.string().min(1).max(60), emoji: z.string().max(8).optional(), target_cents: cents.positive(), saved_cents: cents.min(0).optional(),
      deadline: ymd.nullable().optional(), priority: z.number().int().min(1).max(9).optional(),
      rhythm: z.enum(['diario', 'semanal', 'mensual']).optional(), period_cents: cents.min(0).optional(), account_id: uuid.nullable().optional()
    });
    async function goalsOut(u: UserRow) {
      const today = todayYmd(new Date(), u.timezone);
      const [goals, gc] = await Promise.all([listGoalsExt(db, u.id), goalCommitments(db, u, monthOf(today))]);
      const pendingNow = (id: string) => gc.items.filter((i) => i.goal.id === id && i.due <= today).reduce((s, i) => s + i.pending_cents, 0);
      return goals.map((g) => goalViewExt(g, today, pendingNow(g.id)));
    }
    r.get('/api/metas/metas', async (req) => {
      const u = currentUser(req);
      const items = await goalsOut(u);
      const s = await monthSummary(db, u);
      return { items, month_pending_cents: s.goals_pending_cents, upcoming: s.goal_commitments.filter((i) => i.pending_cents > 0).map((i) => ({ goal_id: i.goal.id, name: i.goal.name, emoji: i.goal.emoji, due: i.due, amount_cents: i.pending_cents })) };
    });
    r.get('/api/metas/metas/sugerir', async (req) => {
      const u = currentUser(req);
      const q = parse(z.object({ target_cents: cents.positive(), saved_cents: cents.min(0).optional(), deadline: ymd.optional() }), req.query);
      return suggestGoalAmounts(q.target_cents, q.saved_cents ?? 0, q.deadline ?? null, todayYmd(new Date(), u.timezone));
    });
    r.post('/api/metas/metas', async (req, reply) => {
      const u = currentUser(req);
      const b = parse(goalBody, req.body);
      if (b.account_id && !(await findAccount(db, u.id, b.account_id))) throw badRequest('La cuenta no existe');
      const g = await createGoalExt(db, u.id, b);
      reply.code(201);
      return goalViewExt(g, todayYmd(new Date(), u.timezone));
    });
    r.get<{ Params: { id: string } }>('/api/metas/metas/:id', async (req) => {
      const u = currentUser(req);
      const g = await findGoalExt(db, u.id, req.params.id);
      if (!g) throw notFound('Meta no encontrada');
      const today = todayYmd(new Date(), u.timezone);
      const contributions = await listGoalContributions(db, u.id, g.id, 200);
      return { ...goalViewExt(g, today), contributions, series: goalSeries(g, contributions, today), rhythm_view: goalRhythmView(g, today) };
    });
    /** Cambiar el orden de prioridad (P:297 "Cambiar orden"): la lista de ids queda como prioridad 1, 2, 3… */
    r.post('/api/metas/metas/reordenar', async (req) => {
      const u = currentUser(req);
      const b = parse(z.object({ ids: z.array(uuid).min(1).max(50) }), req.body);
      let p = 1;
      for (const id of b.ids) { await updateGoalExt(db, u.id, id, { priority: Math.min(9, p) }); p++; }
      return { ok: true, items: await goalsOut(u) };
    });
    r.patch<{ Params: { id: string } }>('/api/metas/metas/:id', async (req) => {
      const u = currentUser(req);
      const b = parse(goalBody.partial().extend({ status: z.enum(['activa', 'pausada', 'completada']).optional() }), req.body);
      if (b.account_id && !(await findAccount(db, u.id, b.account_id))) throw badRequest('La cuenta no existe');
      const g = await updateGoalExt(db, u.id, req.params.id, b);
      if (!g) throw notFound('Meta no encontrada');
      return goalViewExt(g, todayYmd(new Date(), u.timezone));
    });
    r.post<{ Params: { id: string } }>('/api/metas/metas/:id/aportar', async (req) => {
      const u = currentUser(req);
      const b = parse(z.object({ amount_cents: cents.positive(), from_account_id: uuid.nullable().optional() }), req.body);
      if (b.from_account_id && !(await findAccount(db, u.id, b.from_account_id))) throw badRequest('La cuenta no existe');
      const r2 = await aportarMeta(db, u, req.params.id, b.amount_cents, { from_account_id: b.from_account_id });
      return { ok: true, goal: goalViewExt(r2.goal, todayYmd(new Date(), u.timezone)), transaction_id: r2.transaction_id, to_account: r2.to_account };
    });
    /** Saltar el aporte del periodo en curso (P9: si no alcanza, baja o salta) */
    r.post<{ Params: { id: string } }>('/api/metas/metas/:id/saltar', async (req) => {
      const u = currentUser(req);
      const g = await findGoalExt(db, u.id, req.params.id);
      if (!g) throw notFound('Meta no encontrada');
      const today = todayYmd(new Date(), u.timezone);
      await addGoalContribution(db, u.id, g.id, { amount_cents: 0, period: goalPeriodOf(g.rhythm, today), skipped: true });
      return { ok: true, period: goalPeriodOf(g.rhythm, today) };
    });
    for (const [action, status] of [['pausar', 'pausada'], ['reanudar', 'activa'], ['completar', 'completada']] as const) {
      r.post<{ Params: { id: string } }>(`/api/metas/metas/:id/${action}`, async (req) => {
        const u = currentUser(req);
        const g = await updateGoalExt(db, u.id, req.params.id, { status });
        if (!g) throw notFound('Meta no encontrada');
        return goalViewExt(g, todayYmd(new Date(), u.timezone));
      });
    }

    // ---------- calendario ----------
    r.get('/api/metas/calendario', async (req) => {
      const u = currentUser(req);
      const q = parse(z.object({ mes: yyyymm.optional() }), req.query);
      const now = new Date();
      const month = q.mes ?? monthInfo(now, u.timezone).month;
      return calendarView(db, u, month, (m) => monthSummary(db, u, now, m), now);
    });
    r.get('/api/metas/calendario/dia', async (req) => {
      const u = currentUser(req);
      const q = parse(z.object({ fecha: ymd }), req.query);
      const rows = await listConfirmedRows(db, u.id, dayStart(q.fecha, u.timezone), dayEnd(q.fecha, u.timezone));
      return { date: q.fecha, items: rows.map(toTx), total_cents: rows.filter((x) => x.type === 'gasto').reduce((s, x) => s + x.amount_home_cents, 0) };
    });
    r.post('/api/metas/calendario/posponer', async (req) => {
      const u = currentUser(req);
      const b = parse(z.object({ commitment_id: uuid, period: ymd, hasta: ymd }), req.body);
      const c = await findCommitment(db, u.id, b.commitment_id);
      if (!c) throw notFound('Compromiso no encontrado');
      await postponeCommitment(db, c.id, periodOf(c, b.period), b.hasta);
      return { ok: true, until: b.hasta };
    });

    // ---------- préstamos ----------
    const loanBody = z.object({
      person: z.string().min(1).max(60), direction: z.enum(['me_deben', 'debo']), amount_cents: cents.positive(), loan_date: ymd.optional(), due_date: ymd.nullable().optional(),
      note: z.string().max(200).nullable().optional(), installments: z.number().int().min(1).max(120).nullable().optional(), account_id: uuid.nullable().optional(), register_tx: z.boolean().optional()
    });
    r.get('/api/metas/prestamos', async (req) => {
      const u = currentUser(req);
      const q = parse(z.object({ direccion: z.enum(['me_deben', 'debo']).optional(), persona: z.string().max(60).optional(), estado: z.enum(['activo', 'saldado']).optional() }), req.query);
      const today = todayYmd(new Date(), u.timezone);
      const items = (await listLoans(db, u.id, { direction: q.direccion, person: q.persona, status: q.estado })).map((l) => loanView(l, today));
      return { items, summary: await loansSummary(db, u.id) };
    });
    /** Reducción de deudas · 12 meses, por persona, con proyección y "libre de deuda" (A.10) */
    r.get('/api/metas/prestamos/reduccion', async (req) => {
      const u = currentUser(req);
      return loansReduction(db, u.id, todayYmd(new Date(), u.timezone));
    });
    r.post('/api/metas/prestamos', async (req, reply) => {
      const u = currentUser(req);
      const b = parse(loanBody, req.body);
      const l = await crearPrestamo(db, u, b);
      reply.code(201);
      return loanView(l, todayYmd(new Date(), u.timezone));
    });
    r.get<{ Params: { id: string } }>('/api/metas/prestamos/:id', async (req) => {
      const u = currentUser(req);
      const l = await findLoan(db, u.id, req.params.id);
      if (!l) throw notFound('Préstamo no encontrado');
      return { ...loanView(l, todayYmd(new Date(), u.timezone)), payments: await listLoanPayments(db, l.id) };
    });
    r.post<{ Params: { id: string } }>('/api/metas/prestamos/:id/pagar', async (req) => {
      const u = currentUser(req);
      const b = parse(z.object({ amount_cents: cents.positive(), account_id: uuid.nullable().optional(), note: z.string().max(200).nullable().optional() }), req.body);
      const r2 = await pagarPrestamo(db, u, req.params.id, b.amount_cents, b.account_id ?? null, b.note ?? null);
      if (!r2) throw notFound('Préstamo no encontrado');
      return { ok: true, loan: loanView(r2.loan, todayYmd(new Date(), u.timezone)), transaction_id: r2.transaction_id };
    });
    r.post<{ Params: { id: string } }>('/api/metas/prestamos/:id/saldar', async (req) => {
      const u = currentUser(req);
      const l = await settleLoan(db, u.id, req.params.id);
      if (!l) throw notFound('Préstamo no encontrado');
      return loanView(l, todayYmd(new Date(), u.timezone));
    });
    /** Texto listo para pegar en WhatsApp (no se envía nada) */
    r.get<{ Params: { id: string } }>('/api/metas/prestamos/:id/recordatorio', async (req) => {
      const u = currentUser(req);
      const l = await findLoan(db, u.id, req.params.id);
      if (!l) throw notFound('Préstamo no encontrado');
      const v = loanView(l, todayYmd(new Date(), u.timezone));
      const monto = `S/ ${(v.balance_cents / 100).toLocaleString('en-US')}`;
      const text = l.direction === 'me_deben'
        ? `Hola ${l.person} 👋 Te escribo por lo que te presté el ${fechaLarga(l.loan_date)} (${monto}${l.due_date ? `, quedamos para el ${fechaLarga(l.due_date)}` : ''}). ¿Me lo puedes devolver esta semana? Gracias 🙏`
        : `Hola ${l.person} 👋 Te debo ${monto} de lo que me prestaste el ${fechaLarga(l.loan_date)}. Te lo pago ${l.due_date ? `el ${fechaLarga(l.due_date)}` : 'esta semana'}. Gracias 🙏`;
      return { text };
    });

    // ---------- tarjetas ----------
    r.get('/api/metas/tarjetas', async (req) => {
      const u = currentUser(req);
      const now = new Date();
      const accounts = await listAccounts(db, u.id);
      const cards = await cardsView(db, u, now, accounts);
      const out = [] as (Awaited<ReturnType<typeof cardsView>>[number] & { last_reconciliation: Awaited<ReturnType<typeof lastCardReconciliation>> })[];
      for (const c of cards) out.push({ ...c, last_reconciliation: await lastCardReconciliation(db, u.id, c.account.id) });
      // "Este mes": gastaste / salió de tus cuentas / en la tarjeta (A.11.4) y "% con tarjeta este mes" (A.11.1)
      const s = await monthSummary(db, u, now);
      const creditIds = new Set(accounts.filter((a) => a.type === 'credito').map((a) => a.id));
      let credit = 0;
      const by_card: Record<string, number> = {};
      for (const [accId, cents] of s.spent_by_account) if (creditIds.has(accId)) { credit += cents; by_card[accId] = cents; }
      return {
        items: out,
        pay_from: accounts.filter((a) => a.kind === 'gastar' && a.type !== 'credito' && a.is_active && a.currency === 'PEN').sort((a, b) => Number(b.is_main) - Number(a.is_main)).map((a) => ({ id: a.id, name: a.name, bank: a.bank, balance_cents: a.balance_cents })),
        total_por_pagar_cents: out.reduce((s2, c) => s2 + (c.closed?.pending_cents ?? 0), 0),
        total_deuda_cents: out.reduce((s2, c) => s2 + c.debt_cents, 0),
        cuotas_mensuales_cents: out.reduce((s2, c) => s2 + c.committed_monthly_cents, 0),
        interes_estimado_cents: out.reduce((s2, c) => s2 + (c.next_cycle?.interest_cents ?? 0), 0),
        month: { month: s.info.month, expense_cents: s.expense_cents, credit_cents: credit, cash_cents: Math.max(0, s.expense_cents - credit), credit_pct: s.expense_cents > 0 ? Math.round((credit / s.expense_cents) * 100) : 0, by_card }
      };
    });
    /** Ajustes de la tarjeta (R7.2): TEA y % de pago mínimo que usa el banco */
    r.patch<{ Params: { id: string } }>('/api/metas/tarjetas/:id/ajustes', async (req) => {
      const u = currentUser(req);
      const b = parse(z.object({ tea_pct: z.number().min(0).max(300).optional(), min_pct: z.number().min(0).max(100).optional() }), req.body);
      const acc = await findAccount(db, u.id, req.params.id);
      if (!acc || acc.type !== 'credito') throw notFound('Tarjeta no encontrada');
      const settings = await setCardSettings(db, u.id, acc.id, b);
      const today = todayYmd(new Date(), u.timezone);
      return { ok: true, settings, card: buildCardView(acc, await cardTransactions(db, u.id, acc.id), today, u.timezone, settings) };
    });
    /** Cuánto pagar: Total / Mínimo (con interés calculado) / Otro monto → qué pasa al siguiente ciclo (R7.2) */
    r.get<{ Params: { id: string } }>('/api/metas/tarjetas/:id/opciones-pago', async (req) => {
      const u = currentUser(req);
      const q = parse(z.object({ monto: cents.min(0).optional() }), req.query);
      const acc = await findAccount(db, u.id, req.params.id);
      if (!acc || acc.type !== 'credito') throw notFound('Tarjeta no encontrada');
      const today = todayYmd(new Date(), u.timezone);
      const view = buildCardView(acc, await cardTransactions(db, u.id, acc.id), today, u.timezone, (await cardSettingsFor(db, u.id)).get(acc.id) ?? null);
      const pending = view.closed?.pending_cents ?? 0;
      const minimo = view.closed ? minimumPayment(view.closed, view.rates) : 0;
      return {
        pending_cents: pending, pay_date: view.closed?.pay_date ?? null, rates: view.rates, next_pay_date: view.next_cycle?.pay_date ?? null,
        total: { amount_cents: pending, ...rolloverProjection(pending, pending, view.rates) },
        minimo: { amount_cents: minimo, ...rolloverProjection(pending, minimo, view.rates) },
        otro: q.monto !== undefined ? { amount_cents: q.monto, ...rolloverProjection(pending, q.monto, view.rates) } : null
      };
    });
    r.post('/api/metas/tarjetas', async (req, reply) => {
      const u = currentUser(req);
      const b = parse(z.object({
        name: z.string().min(1).max(60), bank: z.string().max(40).nullable().optional(), credit_limit_cents: cents.min(0).nullable().optional(),
        credit_cut_day: z.number().int().min(1).max(31), credit_pay_day: z.number().int().min(1).max(31), last4: z.string().length(4).nullable().optional(), opening_debt_cents: cents.min(0).optional()
      }), req.body);
      const { opening_debt_cents, ...rest } = b;
      const a = await createAccount(db, u.id, { ...rest, kind: 'gastar', type: 'credito', opening_balance_cents: 0 });
      const today = todayYmd(new Date(), u.timezone);
      if (opening_debt_cents && opening_debt_cents > 0) {
        // la deuda que ya traía entra como consumo fechado en el último corte, así aparece en "a pagar este mes"
        const lastCut = paymentStatementOf(addDays(today, 1), b.credit_cut_day);
        await createTx(db, u.id, { type: 'gasto', amount_cents: opening_debt_cents, account_id: a.id, category_id: CAT.cuotasDeudas, merchant: 'Saldo inicial de tarjeta', note: 'Deuda al registrar la tarjeta', status: 'confirmada', source: 'web', occurred_at: atTime(lastCut, '23:00', u.timezone) });
      }
      await ensureCardCommitment(db, u.id, (await findAccount(db, u.id, a.id))!);
      reply.code(201);
      return buildCardView((await findAccount(db, u.id, a.id))!, await cardTransactions(db, u.id, a.id), today, u.timezone);
    });
    r.post<{ Params: { id: string } }>('/api/metas/tarjetas/:id/pagar', async (req) => {
      const u = currentUser(req);
      const b = parse(z.object({ amount_cents: cents.positive(), from_account_id: uuid.optional() }), req.body);
      const r2 = await pagarTarjeta(db, u, req.params.id, b.amount_cents, b.from_account_id ?? null);
      return r2;
    });
    /** Sincerar (K1.1): el usuario escribe el total del estado de cuenta; la diferencia se registra como ajuste etiquetado sobre la tarjeta */
    r.post<{ Params: { id: string } }>('/api/metas/tarjetas/:id/sincerar', async (req) => {
      const u = currentUser(req);
      const b = parse(z.object({ statement_cents: cents.min(0), reason: z.enum(['comision', 'consumo', 'interes', 'no_se']).optional() }), req.body);
      const acc = await findAccount(db, u.id, req.params.id);
      if (!acc || acc.type !== 'credito') throw notFound('Tarjeta no encontrada');
      const today = todayYmd(new Date(), u.timezone);
      const view = buildCardView(acc, await cardTransactions(db, u.id, acc.id), today, u.timezone);
      const computed = view.closed?.pending_cents ?? 0;
      const diff = b.statement_cents - computed;
      let txId: string | null = null;
      if (diff !== 0) {
        // el ajuste se fecha el día del corte para que entre al ciclo cerrado
        const when = view.closed ? atTime(view.closed.cut, '23:00', u.timezone) : new Date();
        const reasonLabel = { comision: 'Comisión', consumo: 'Consumo que no anoté', interes: 'Interés', no_se: 'Sin identificar' }[b.reason ?? 'no_se'];
        const tx = diff > 0
          ? await createTx(db, u.id, { type: 'gasto', amount_cents: diff, account_id: acc.id, category_id: CAT.cuotasDeudas, merchant: ADJUSTMENT_MERCHANT, note: `Sincerar · ${reasonLabel}`, status: 'confirmada', source: 'web', occurred_at: when })
          : await createTx(db, u.id, { type: 'ingreso', amount_cents: -diff, account_id: acc.id, category_id: CAT.reintegros, merchant: ADJUSTMENT_MERCHANT, note: `Sincerar · a favor`, status: 'confirmada', source: 'web', occurred_at: when });
        txId = tx.id;
      }
      const rec = await addCardReconciliation(db, u.id, { account_id: acc.id, statement_cents: b.statement_cents, computed_cents: computed, reason: b.reason ?? null, transaction_id: txId });
      const fresh = (await findAccount(db, u.id, acc.id))!;
      return { ok: true, reconciliation: rec, card: buildCardView(fresh, await cardTransactions(db, u.id, acc.id), today, u.timezone) };
    });
  });
}

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
function fechaLarga(d: string): string { return `${Number(d.slice(8, 10))} de ${MESES[Number(d.slice(5, 7)) - 1]}`; }

/** Crea el préstamo y su movimiento: presté → gasto "Préstamo otorgado"; me prestaron → ingreso "Deuda contraída" (no cuenta como ingreso real) */
export async function crearPrestamo(db: Db, u: UserRow, b: { person: string; direction: 'me_deben' | 'debo'; amount_cents: number; loan_date?: string; due_date?: string | null; note?: string | null; installments?: number | null; account_id?: string | null; register_tx?: boolean }, source: 'web' | 'whatsapp_texto' = 'web', now = new Date()) {
  const today = todayYmd(now, u.timezone);
  const accounts = await listAccounts(db, u.id);
  const acc = (b.account_id ? accounts.find((a) => a.id === b.account_id) : null) ?? principalAccount(accounts);
  let txId: string | null = null;
  if (b.register_tx !== false && acc) {
    const when = b.loan_date && b.loan_date !== today ? atTime(b.loan_date, '12:00', u.timezone) : now;
    const tx = b.direction === 'me_deben'
      ? await createTx(db, u.id, { type: 'gasto', amount_cents: b.amount_cents, account_id: acc.id, category_id: CAT.prestamoOtorgado, merchant: `Préstamo a ${b.person}`, note: b.note ?? null, status: 'confirmada', source, occurred_at: when })
      : await createTx(db, u.id, { type: 'ingreso', amount_cents: b.amount_cents, account_id: acc.id, category_id: CAT.deudaContraida, merchant: `Préstamo de ${b.person}`, note: b.note ?? null, status: 'confirmada', source, occurred_at: when });
    txId = tx.id;
  }
  return createLoan(db, u.id, { ...b, loan_date: b.loan_date ?? today, account_id: acc?.id ?? null, transaction_id: txId });
}

/** Pago de un préstamo: me devuelven → ingreso "Préstamo recuperado" (no es ingreso real); yo pago → gasto "Deuda devuelta" (no es gasto real) */
export async function pagarPrestamo(db: Db, u: UserRow, loanId: string, amount: number, accountId: string | null, note: string | null, source: 'web' | 'whatsapp_texto' = 'web', now = new Date()) {
  const l = await findLoan(db, u.id, loanId);
  if (!l) return null;
  const accounts = await listAccounts(db, u.id);
  const acc = (accountId ? accounts.find((a) => a.id === accountId) : null) ?? (l.account_id ? accounts.find((a) => a.id === l.account_id) : null) ?? principalAccount(accounts);
  let txId: string | null = null;
  if (acc) {
    const tx = l.direction === 'me_deben'
      ? await createTx(db, u.id, { type: 'ingreso', amount_cents: amount, account_id: acc.id, category_id: CAT.prestamoRecuperado, merchant: `${l.person} me devolvió`, note, status: 'confirmada', source, occurred_at: now })
      : await createTx(db, u.id, { type: 'gasto', amount_cents: amount, account_id: acc.id, category_id: CAT.deudaDevuelta, merchant: `Pago a ${l.person}`, note, status: 'confirmada', source, occurred_at: now });
    txId = tx.id;
  }
  const r = await addLoanPayment(db, u.id, l.id, { amount_cents: amount, transaction_id: txId, note, paid_at: now });
  return r ? { ...r, transaction_id: txId } : null;
}

/** Pago total o parcial de una tarjeta: transferencia desde una cuenta de gastar; si cubre el corte cerrado, marca pagado el compromiso "pago de tarjeta" de ese mes */
export async function pagarTarjeta(db: Db, u: UserRow, cardId: string, amount: number, fromId: string | null, source: 'web' | 'whatsapp_texto' = 'web', now = new Date()) {
  const accounts = await listAccounts(db, u.id);
  const card = accounts.find((a) => a.id === cardId && a.type === 'credito');
  if (!card) throw notFound('Tarjeta no encontrada');
  const from = (fromId ? accounts.find((a) => a.id === fromId) : null) ?? accounts.find((a) => a.is_main && a.is_active && a.bank === card.bank) ?? accounts.find((a) => a.is_main && a.is_active) ?? accounts.find((a) => a.kind === 'gastar' && a.type === 'debito' && a.is_active && a.currency === 'PEN') ?? accounts.find((a) => a.kind === 'gastar' && a.type !== 'credito' && a.is_active) ?? null;
  if (!from) throw badRequest('Necesitas una cuenta para gastar desde donde pagar');
  const today = todayYmd(now, u.timezone);
  const settings = (await cardSettingsFor(db, u.id)).get(card.id) ?? null;
  const before = buildCardView(card, await cardTransactions(db, u.id, card.id), today, u.timezone, settings);
  const tx = await createTx(db, u.id, { type: 'transferencia', amount_cents: amount, account_id: from.id, to_account_id: card.id, merchant: `Pago ${card.name}`, status: 'confirmada', source, occurred_at: now });
  const fresh = (await findAccount(db, u.id, card.id))!;
  const after = buildCardView(fresh, await cardTransactions(db, u.id, card.id), today, u.timezone, settings);
  const duePending = before.closed?.pending_cents ?? 0;
  const full = duePending > 0 && amount >= duePending;
  if (full) {
    // compromiso "pago de tarjeta" (monto 0 apuntando a la tarjeta) del mes → pagado
    const info = monthInfo(now, u.timezone);
    const occ = await commitmentOccurrences(db, u.id, info.first, info.last);
    for (const o of occ) if (!o.paid && o.account_id === card.id && (o.base_amount_cents ?? o.amount_cents) === 0) await payCommitment(db, u.id, o.id, o.period, tx.id);
  } else if (duePending > 0) {
    // pago parcial (R7.2): el saldo que pasa al siguiente ciclo queda como compromiso del mes (si no había uno para esta tarjeta)
    await ensureCardCommitment(db, u.id, fresh);
  }
  // lo que pasa al siguiente ciclo con lo que quedó sin pagar (R7.2)
  const rollover = after.closed && after.closed.pending_cents > 0 ? rolloverProjection(after.closed.pending_cents, 0, after.rates) : null;
  return { ok: true, transaction_id: tx.id, paid_cents: amount, was_due_cents: duePending, remaining_due_cents: after.closed?.pending_cents ?? 0, full, card: after, from: { id: from.id, name: from.name }, rollover, next_pay_date: after.next_cycle?.pay_date ?? null };
}

/** Compromiso "Pago <tarjeta>" (monto 0 sobre la tarjeta, el día de pago): su monto se resuelve con lo que vence del corte cerrado (R7.2) */
export async function ensureCardCommitment(db: Db, userId: string, card: Account): Promise<void> {
  if (card.type !== 'credito' || !card.credit_pay_day) return;
  const all = await listCommitments(db, userId);
  if (all.some((c) => c.account_id === card.id && c.amount_cents === 0)) return;
  await createCommitment(db, userId, { name: `Pago ${card.name}`, emoji: '💳', amount_cents: 0, account_id: card.id, frequency: 'mensual', due_day: card.credit_pay_day });
}

