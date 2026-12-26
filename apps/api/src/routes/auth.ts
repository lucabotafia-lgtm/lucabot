import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { createSession, deleteSession, findUserById, findUserByPhone, redeemLoginToken, toUser } from '@lucabot/core';
import { ApiError, badRequest, notFound, unauthorized } from '../errors.js';
import { currentUser } from '../plugins/auth.js';

export async function authRoutes(app: FastifyInstance) {
  app.get<{ Params: { token: string } }>('/auth/link/:token', async (req) => {
    const userId = await redeemLoginToken(app.db, req.params.token);
    if (!userId) throw new ApiError(401, 'link_invalid', 'Este enlace ya se usó o venció. Pide otro con /web en WhatsApp.');
    const user = await findUserById(app.db, userId);
    if (!user) throw notFound('Usuario no encontrado');
    const session = await createSession(app.db, userId, 30);
    return { session, user: toUser(user) };
  });

  app.get('/auth/me', async (req) => {
    const u = currentUser(req);
    return toUser(u);
  });

  app.post('/auth/logout', async (req) => {
    if (req.sessionId) await deleteSession(app.db, req.sessionId);
    return { ok: true };
  });

  if (app.env.devLogin) {
    app.post('/auth/dev', async (req) => {
      const body = z.object({ phone: z.string().min(6) }).safeParse(req.body);
      if (!body.success) throw badRequest('Falta el teléfono');
      const phone = body.data.phone.replace(/^\+/, '').replace(/^whatsapp:/, '');
      const user = await findUserByPhone(app.db, phone);
      if (!user) throw unauthorized('Ese teléfono no está en la beta');
      const session = await createSession(app.db, user.id, 30);
      return { session, user: toUser(user) };
    });
  }
}
