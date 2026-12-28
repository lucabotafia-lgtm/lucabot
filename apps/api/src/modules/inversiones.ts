import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { portafolio, createInvestment, addInvestmentMove, updateInvestment, deleteInvestment, deleteInvestmentMove, findInvestment, findAccount, InvestmentError, type InvestmentRow } from '@lucabot/core';
import { badRequest, notFound } from '../errors.js';
import { currentUser, requireAuth } from '../plugins/auth.js';

// Módulo "inversiones": /api/inversiones. Cálculos en core/services/inversiones.ts. WhatsApp en src/bot/modules/inversiones.ts.
const uuid = z.string().uuid();
const cents = z.number().int().max(100_000_000_00);
const fecha = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((d) => !Number.isNaN(Date.parse(d)), 'fecha inválida');
const kind = z.enum(['fondo', 'accion', 'cripto', 'deposito', 'otro']);
const nuevo = z.object({
  name: z.string().trim().min(1).max(60), kind: kind.default('otro'), currency: z.enum(['PEN', 'USD']).default('PEN'), note: z.string().trim().max(200).nullable().optional(),
  invested_cents: cents.positive(), value_cents: cents.min(0).nullable().optional(), date: fecha.optional(), account_id: uuid.nullable().optional(),
  monthly_cents: cents.positive().nullable().optional(), monthly_day: z.number().int().min(1).max(31).nullable().optional()
});
const cambio = z.object({ name: z.string().trim().min(1).max(60), kind, note: z.string().trim().max(200).nullable(), monthly_cents: cents.positive().nullable(), monthly_day: z.number().int().min(1).max(31).nullable(), is_active: z.boolean() }).partial();
const mov = z.object({ type: z.enum(['aporte', 'retiro', 'valor']), amount_cents: cents.min(0), date: fecha.optional(), account_id: uuid.nullable().optional() }).refine((m) => m.type === 'valor' || m.amount_cents > 0, 'El monto tiene que ser mayor que cero');
function parse<S extends z.ZodTypeAny>(schema: S, data: unknown): z.output<S> {
  const r = schema.safeParse(data);
  if (!r.success) throw badRequest(r.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '), 'validation');
  return r.data;
}

export async function register(app: FastifyInstance): Promise<void> {
  app.register(async (r) => {
    r.addHook('preHandler', requireAuth);
    const inv = async (userId: string, id: string): Promise<InvestmentRow> => {
      const i = uuid.safeParse(id).success ? await findInvestment(app.db, userId, id) : null;
      if (!i) throw notFound('No encontré esa inversión');
      return i;
    };
    const cuenta = async (userId: string, id: string | null | undefined) => {
      if (!id) return;
      const a = await findAccount(app.db, userId, id);
      if (!a || !a.is_active) throw badRequest('Esa cuenta no existe');
      if (a.type === 'credito') throw badRequest('Elige una cuenta con saldo, no una tarjeta de crédito');
    };
    const guard = async <T>(f: () => Promise<T>): Promise<T> => { try { return await f(); } catch (e) { if (e instanceof InvestmentError) throw badRequest(e.message); throw e; } };

    r.get('/api/inversiones', async (req) => portafolio(app.db, currentUser(req)));
    r.post('/api/inversiones', async (req, reply) => {
      const u = currentUser(req); const b = parse(nuevo, req.body);
      await cuenta(u.id, b.account_id);
      const i = await guard(() => createInvestment(u, b));
      reply.code(201); return { id: i.id, portafolio: await portafolio(app.db, u) };
    });
    r.patch<{ Params: { id: string } }>('/api/inversiones/:id', async (req) => {
      const u = currentUser(req); const b = parse(cambio, req.body); await inv(u.id, req.params.id);
      if (b.monthly_cents === null) b.monthly_day = null;
      await updateInvestment(app.db, u.id, req.params.id, b);
      return portafolio(app.db, u);
    });
    r.delete<{ Params: { id: string } }>('/api/inversiones/:id', async (req) => {
      const u = currentUser(req); await inv(u.id, req.params.id);
      await deleteInvestment(u.id, req.params.id);
      return portafolio(app.db, u);
    });
    r.post<{ Params: { id: string } }>('/api/inversiones/:id/movimientos', async (req, reply) => {
      const u = currentUser(req); const b = parse(mov, req.body); const i = await inv(u.id, req.params.id);
      await cuenta(u.id, b.account_id);
      await guard(() => addInvestmentMove(app.db, u, i, b));
      reply.code(201); return portafolio(app.db, u);
    });
    r.delete<{ Params: { id: string; mid: string } }>('/api/inversiones/:id/movimientos/:mid', async (req) => {
      const u = currentUser(req); await inv(u.id, req.params.id);
      if (!uuid.safeParse(req.params.mid).success || !(await deleteInvestmentMove(u.id, req.params.id, req.params.mid))) throw notFound('No encontré ese movimiento');
      return portafolio(app.db, u);
    });
  });
}
