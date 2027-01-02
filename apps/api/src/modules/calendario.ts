import { occurrences, addDays } from '@lucabot/core';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  listCommitments, findCommitment, createCommitment, updateCommitment, applyCommitmentChange, pauseCommitment, resumeCommitment, periodOf, postponeCommitment,
  recurringCommitments, recurringEstimate, upcomingPayments, monthSummary, findAccount, findCategory, todayYmd,
  type UserRow, type Db, type Commitment
} from '@lucabot/core';
import { badRequest, notFound } from '../errors.js';
import { currentUser, requireAuth } from '../plugins/auth.js';

// Frente calendario (ronda de completitud): compromisos recurrentes con alcance (R7.3), suscripciones con estimado anual (R7.4)
// y "Próximos 30 días" (R7.5). Rutas bajo /api/calendario/... Las pantallas: apps/web/app/calendario y Más › Compromisos.

const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, 'id inválido');
const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const cents = z.coerce.number().int();

function parse<T>(schema: z.ZodType<T>, data: unknown): T {
  const r = schema.safeParse(data);
  if (!r.success) throw badRequest(r.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '), 'validation');
  return r.data;
}

const comBody = z.object({
  name: z.string().min(1).max(60), emoji: z.string().max(8).optional(), amount_cents: cents.min(0), currency: z.string().length(3).optional(),
  category_id: uuid.nullable().optional(), account_id: uuid.nullable().optional(),
  frequency: z.enum(['mensual', 'semanal', 'unico', 'anual']), due_day: z.number().int().min(1).max(31).nullable().optional(),
  due_weekday: z.number().int().min(0).max(6).nullable().optional(), due_date: ymd.nullable().optional(), remaining: z.number().int().min(0).nullable().optional()
});

export const scopeEnum = z.enum(['solo_este', 'siguientes', 'todos']);

/** Periodo "de ahora": el que cubre hoy (mensual: este mes; semanal: esta semana; único: su fecha) */
export function currentPeriod(c: Commitment, today: string): string {
  if (c.frequency === 'unico') return c.due_date ?? today;
  if (c.frequency === 'anual') return occurrences(c, today, addDays(today, 366))[0] ?? c.due_date ?? today;
  return periodOf(c, today);
}

export interface CommitmentChangeBody { scope: 'solo_este' | 'siguientes' | 'todos'; period?: string; amount_cents?: number; name?: string; emoji?: string; category_id?: string | null; account_id?: string | null; due_day?: number | null; due_weekday?: number | null; due_date?: string | null; until?: string | null }

/**
 * Cambio de un compromiso con alcance. Lo usan la web (PATCH /api/calendario/compromisos/:id) y el bot ("netflix subió a 35" → ¿Desde cuándo?).
 * "solo_este" + fecha nueva (`until`) = posponer esa ocurrencia; el día del mes (`due_day`) solo cambia la base ("siguientes"/"todos").
 */
export async function cambiarCompromiso(db: Db, u: UserRow, id: string, b: CommitmentChangeBody, now = new Date()): Promise<Commitment> {
  const c = await findCommitment(db, u.id, id);
  if (!c) throw notFound('Compromiso no encontrado');
  const today = todayYmd(now, u.timezone);
  const period = b.period ? periodOf(c, b.period) : currentPeriod(c, today);
  const { scope, until, period: _p, ...change } = b;
  if (scope === 'solo_este') {
    if (until) {
      if (until <= today) throw badRequest('La nueva fecha debe ser posterior a hoy');
      await postponeCommitment(db, c.id, period, until);
    }
    // el día base no cambia en "solo este": se ignora si vino
    delete change.due_day; delete change.due_weekday; delete change.due_date;
  }
  const out = await applyCommitmentChange(db, u.id, id, change, scope, period);
  return out!;
}

export async function register(app: FastifyInstance): Promise<void> {
  await app.register(async (r) => {
    r.addHook('preHandler', requireAuth);
    const db = app.db;

    async function checkRefs(userId: string, b: { account_id?: string | null; category_id?: string | null }) {
      if (b.account_id && !(await findAccount(db, userId, b.account_id))) throw badRequest('La cuenta no existe');
      if (b.category_id && !(await findCategory(db, userId, b.category_id))) throw badRequest('La categoría no existe');
    }

    /** Suscripciones y recurrentes con estimado anual (R7.4) */
    r.get('/api/calendario/recurrentes', async (req) => {
      const u = currentUser(req);
      const today = todayYmd(new Date(), u.timezone);
      const items = await recurringCommitments(db, u.id, today);
      const activos = items.filter((i) => !i.paused);
      return {
        items,
        total_monthly_cents: activos.reduce((s, i) => s + i.monthly_cents, 0),
        total_yearly_cents: activos.reduce((s, i) => s + i.yearly_cents, 0),
        subscriptions_yearly_cents: activos.filter((i) => i.is_subscription).reduce((s, i) => s + i.yearly_cents, 0),
        paused_yearly_cents: items.filter((i) => i.paused).reduce((s, i) => s + i.yearly_cents, 0)
      };
    });

    /** Próximos N días (R7.5): pagos, 3 más grandes y si alcanza con lo que tienes más el sueldo */
    r.get('/api/calendario/proximos', async (req) => {
      const u = currentUser(req);
      const q = parse(z.object({ dias: z.coerce.number().int().min(7).max(90).optional() }), req.query);
      const now = new Date();
      return upcomingPayments(db, u, q.dias ?? 30, now, await monthSummary(db, u, now));
    });

    /** Todos los compromisos activos (en pausa incluidos) para la pestaña Más › Compromisos */
    r.get('/api/calendario/compromisos', async (req) => {
      const u = currentUser(req);
      const today = todayYmd(new Date(), u.timezone);
      const items = (await listCommitments(db, u.id)).map((c) => ({ ...c, paused: !!c.paused_at, ...recurringEstimate(c), current_period: currentPeriod(c, today) }));
      return { items };
    });

    r.post('/api/calendario/compromisos', async (req, reply) => {
      const u = currentUser(req);
      const b = parse(comBody, req.body);
      if (b.frequency === 'mensual' && !b.due_day) throw badRequest('Un compromiso mensual necesita el día del mes');
      if (b.frequency === 'semanal' && b.due_weekday == null) throw badRequest('Un compromiso semanal necesita el día de la semana');
      if ((b.frequency === 'unico' || b.frequency === 'anual') && !b.due_date) throw badRequest('Un compromiso único necesita su fecha');
      await checkRefs(u.id, b);
      reply.code(201);
      return createCommitment(db, u.id, b);
    });

    /** Editar con alcance: Solo este · Este y los siguientes · Todos (R7.3) */
    r.patch<{ Params: { id: string } }>('/api/calendario/compromisos/:id', async (req) => {
      const u = currentUser(req);
      const b = parse(z.object({
        scope: scopeEnum, period: ymd.optional(), until: ymd.nullable().optional(),
        amount_cents: cents.min(0).optional(), name: z.string().min(1).max(60).optional(), emoji: z.string().max(8).optional(),
        category_id: uuid.nullable().optional(), account_id: uuid.nullable().optional(),
        due_day: z.number().int().min(1).max(31).nullable().optional(), due_weekday: z.number().int().min(0).max(6).nullable().optional(), due_date: ymd.nullable().optional()
      }), req.body);
      await checkRefs(u.id, b);
      const c = await cambiarCompromiso(db, u, req.params.id, b);
      return { ok: true, commitment: c, scope: b.scope };
    });

    /** Pausar: solo este periodo (se salta) o desde ahora (hasta reanudar) */
    r.post<{ Params: { id: string } }>('/api/calendario/compromisos/:id/pausar', async (req) => {
      const u = currentUser(req);
      const b = parse(z.object({ scope: z.enum(['solo_este', 'desde_ahora']).optional(), period: ymd.optional() }), req.body ?? {});
      const c = await findCommitment(db, u.id, req.params.id);
      if (!c) throw notFound('Compromiso no encontrado');
      const today = todayYmd(new Date(), u.timezone);
      const period = b.period ? periodOf(c, b.period) : currentPeriod(c, today);
      const out = await pauseCommitment(db, u.id, c.id, b.scope ?? 'desde_ahora', period);
      return { ok: true, commitment: out, scope: b.scope ?? 'desde_ahora', period };
    });
    r.post<{ Params: { id: string } }>('/api/calendario/compromisos/:id/reanudar', async (req) => {
      const u = currentUser(req);
      const c = await resumeCommitment(db, u.id, req.params.id);
      if (!c) throw notFound('Compromiso no encontrado');
      return { ok: true, commitment: c };
    });
    /** Terminar un compromiso (deja de generar ocurrencias; lo pagado queda en el historial) */
    r.delete<{ Params: { id: string } }>('/api/calendario/compromisos/:id', async (req) => {
      const u = currentUser(req);
      const c = await updateCommitment(db, u.id, req.params.id, { is_active: false });
      if (!c) throw notFound('Compromiso no encontrado');
      return { ok: true };
    });
  });
}

