import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { findSessionUser, findUserById, runHome, salida, type UserRow } from '@lucabot/core';
import { unauthorized } from '../errors.js';

declare module 'fastify' {
  interface FastifyRequest {
    user: UserRow | null;
    sessionId: string | null;
  }
}

export function registerAuth(app: FastifyInstance) {
  app.decorateRequest('user', null);
  app.decorateRequest('sessionId', null);
  // Moneda de la persona para todo lo que se calcule y se escriba en esta petición
  app.addHook('preHandler', (req, _reply, done) => runHome(req.user, done));
  app.addHook('onSend', async (req, _reply, payload) => (req.user && req.user.currency !== 'PEN' && typeof payload === 'string' ? salida(payload, req.user) : payload));
  app.addHook('onRequest', async (req) => {
    const h = req.headers.authorization;
    if (!h || !h.toLowerCase().startsWith('bearer ')) return;
    const sid = h.slice(7).trim();
    if (!sid) return;
    const userId = await findSessionUser(app.db, sid);
    if (!userId) return;
    const user = await findUserById(app.db, userId);
    if (user) {
      req.user = user;
      req.sessionId = sid;
    }
  });
}

export async function requireAuth(req: FastifyRequest, _reply: FastifyReply) {
  if (!req.user) throw unauthorized();
}

export function currentUser(req: FastifyRequest): UserRow {
  if (!req.user) throw unauthorized();
  return req.user;
}
