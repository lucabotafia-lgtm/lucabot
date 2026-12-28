// Frente home · rutas nuevas de Home, Presupuestos y Transacciones (se registran dentro de apiRoutes, con su requireAuth).
//   GET  /api/badges                       → { trans, mas, asesor } bolitas de la barra inferior y lateral (N2)
//   POST /api/home/marcar {key}            → marca "ya vi el reporte" / "ya decidí el cierre" (R3.2, F5)
//   GET  /api/budgets/full?month=          → Presupuestos como el Preview (grupos, 50/30/20, repaso, excepciones, cómo vienes)
//   POST /api/budgets/aplicar-sugerencias  → aplica los topes del repaso del mes anterior al mes en curso (P12)
//   PUT  /api/budgets/regla · DELETE /api/budgets/regla/:id → excepciones por mes del año (F14)
//   DELETE /api/budgets/mes {month, category_id} → quita el tope de un mes exacto (vuelve a regir regla o base)
//   POST /api/transactions/foto {data, mime, caption?, account_id?} → foto del recibo desde la web (A.5 #9)
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { findCategory, upsertBudget, upsertBudgetRule, deleteBudgetRule, deleteMonthBudget, markHome, todayYmd, toTx, repasoMesAnterior, findAccount } from '@lucabot/core';
import { badRequest, notFound } from '../errors.js';
import { currentUser } from '../plugins/auth.js';
import { badgesView, budgetsFullView } from '../services/views.js';
import { registrarFoto } from '../services/foto.js';
import { onExpenseRegistered } from '../modules/notificaciones.js';

const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, 'id inválido');
const month = z.string().regex(/^\d{4}-\d{2}$/);
const cents = z.coerce.number().int();

function parse<T>(schema: z.ZodType<T>, data: unknown): T {
  const r = schema.safeParse(data);
  if (!r.success) throw badRequest(r.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '), 'validation');
  return r.data;
}

export async function homeRoutes(app: FastifyInstance) {
  app.get('/api/badges', async (req) => badgesView(app.db, currentUser(req)));

  app.post('/api/home/marcar', async (req) => {
    const u = currentUser(req);
    const b = parse(z.object({ key: z.string().regex(/^(reporte|cierre):\d{4}-\d{2}$/) }), req.body);
    await markHome(app.db, u.id, b.key);
    return { ok: true };
  });

  // ---------- presupuestos (Preview P12 v4) ----------
  app.get('/api/budgets/full', async (req) => {
    const u = currentUser(req);
    const q = parse(z.object({ month: month.optional() }), req.query);
    return budgetsFullView(app.db, u, q.month ?? todayYmd(new Date(), u.timezone).slice(0, 7));
  });

  app.post('/api/budgets/aplicar-sugerencias', async (req) => {
    const u = currentUser(req);
    const b = parse(z.object({ month: month.optional(), only: z.array(uuid).optional() }), req.body ?? {});
    const m = b.month ?? todayYmd(new Date(), u.timezone).slice(0, 7);
    const repaso = await repasoMesAnterior(app.db, u, m);
    const aplicadas: { category_id: string; name: string; from_cents: number; to_cents: number }[] = [];
    for (const s of repaso.sugerencias) {
      if (b.only && !b.only.includes(s.category_id)) continue;
      await upsertBudget(app.db, u.id, s.category_id, m, s.to_cents); // tope del mes exacto: el base no se toca
      aplicadas.push({ category_id: s.category_id, name: s.name, from_cents: s.from_cents, to_cents: s.to_cents });
    }
    return { ok: true, month: m, aplicadas, view: await budgetsFullView(app.db, u, m) };
  });

  app.put('/api/budgets/regla', async (req) => {
    const u = currentUser(req);
    const b = parse(z.object({ category_id: uuid, month_of_year: z.coerce.number().int().min(1).max(12), limit_cents: cents.min(0), note: z.string().max(80).nullable().optional() }), req.body);
    if (!(await findCategory(app.db, u.id, b.category_id))) throw badRequest('La categoría no existe');
    const rule = await upsertBudgetRule(app.db, u.id, b.category_id, b.month_of_year, b.limit_cents, b.note ?? null);
    return { ok: true, rule };
  });
  app.delete<{ Params: { id: string } }>('/api/budgets/regla/:id', async (req) => {
    const u = currentUser(req);
    if (!(await deleteBudgetRule(app.db, u.id, req.params.id))) throw notFound('Excepción no encontrada');
    return { ok: true };
  });
  app.delete('/api/budgets/mes', async (req) => {
    const u = currentUser(req);
    const b = parse(z.object({ month, category_id: uuid }), req.body ?? req.query);
    return { ok: await deleteMonthBudget(app.db, u.id, b.category_id, b.month) };
  });

  // ---------- foto del recibo desde la web ----------
  app.post('/api/transactions/foto', { bodyLimit: 8 * 1024 * 1024 }, async (req, reply) => {
    const u = currentUser(req);
    const b = parse(z.object({ data: z.string().min(100).max(7 * 1024 * 1024), mime: z.enum(['image/jpeg', 'image/png', 'image/webp']), caption: z.string().max(200).nullable().optional(), account_id: uuid.nullable().optional() }), req.body);
    if (b.account_id && !(await findAccount(app.db, u.id, b.account_id))) throw badRequest('La cuenta no existe');
    const r = await registrarFoto(app, u, { data: b.data.replace(/^data:[^;]+;base64,/, ''), mime: b.mime, caption: b.caption ?? null, account_id: b.account_id ?? null });
    if (r.leida) void onExpenseRegistered(app.db, u, r.tx).catch(() => undefined);
    reply.code(201);
    return { ok: true, leida: r.leida, mensaje: r.mensaje, tx: toTx(r.tx) };
  });
}
