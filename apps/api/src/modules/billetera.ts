import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { listAccounts } from '@lucabot/core';
import { badRequest } from '../errors.js';
import { currentUser, requireAuth } from '../plugins/auth.js';
import { geminiFor } from '../services/foto.js';
import { billetera, emparejar, guardarLeidas } from '../services/billetera.js';

// Módulo "Mi billetera" (v0.10): tus tarjetas y, adentro, sus cuentas. Prefijo /api/billetera.
// Editar una cuenta (saldo, principal, ocultar) sigue en PATCH /api/cuentas/:id.
const uuid = z.string().uuid();
const leerBody = z.object({ data: z.string().min(100).max(9_000_000), mime: z.enum(['image/jpeg', 'image/png', 'image/webp']) });
const guardarBody = z.object({
  bank: z.string().trim().max(40).nullable().default(null),
  items: z.array(z.object({
    name: z.string().trim().min(1).max(60), last4: z.string().regex(/^\d{4}$/).nullable().default(null), currency: z.enum(['PEN', 'USD']).default('PEN'),
    balance_cents: z.number().int(), type: z.enum(['debito', 'cts', 'credito', 'ahorro']), account_id: uuid.nullable().default(null)
  })).min(1).max(20)
});
function parse<S extends z.ZodTypeAny>(schema: S, data: unknown): z.output<S> {
  const r = schema.safeParse(data);
  if (!r.success) throw badRequest(r.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '), 'validation');
  return r.data;
}

export async function register(app: FastifyInstance): Promise<void> {
  app.register(async (r) => {
    r.addHook('preHandler', requireAuth);
    r.get('/api/billetera', async (req) => billetera(app.db, currentUser(req)));

    /** Lee la captura y propone. No guarda nada, tampoco la imagen. */
    r.post('/api/billetera/leer', { bodyLimit: 9 * 1024 * 1024 }, async (req) => {
      const u = currentUser(req);
      const b = parse(leerBody, req.body);
      const g = app.gemini !== undefined ? app.gemini : geminiFor(app);
      if (!g?.readAccounts) throw badRequest('El lector de capturas no está activo. Agrégala a mano por ahora.');
      const l = await g.readAccounts({ data: b.data.replace(/^data:[^;]+;base64,/, ''), mime: b.mime });
      if (!l) throw badRequest('No encontré cuentas con saldo en esa captura. Prueba con la pantalla donde salen todas tus cuentas, o agrégala a mano.');
      return emparejar(l, await listAccounts(app.db, u.id));
    });

    r.post('/api/billetera/guardar', async (req) => {
      const u = currentUser(req);
      const b = parse(guardarBody, req.body);
      const res = await guardarLeidas(app.db, u.id, b.bank, b.items);
      return { ok: true, ...res, billetera: await billetera(app.db, u) };
    });
  });
}
