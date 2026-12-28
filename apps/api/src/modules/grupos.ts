import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { listGroups, findGroup, previewGroup, createGroup, joinGroup, leaveGroup, updateGroup, removeGroupMember, setGroupAlias, groupView, GroupError, GROUP_GOALS, type Group, type UserRow } from '@lucabot/core';
import { ApiError, badRequest, notFound } from '../errors.js';
import { currentUser, requireAuth } from '../plugins/auth.js';

// Grupos de reto: /api/grupos. De aquí solo salen %, días, racha y PL: nunca montos (ver core/services/grupos.ts).
const uuid = z.string().uuid();
const goal = z.enum(['ahorro', 'verdes', 'pl']);
const alias = z.string().trim().min(1).max(24);
const name = z.string().trim().min(2, 'ponle un nombre').max(40);
function parse<S extends z.ZodTypeAny>(schema: S, data: unknown): z.output<S> {
  const r = schema.safeParse(data);
  if (!r.success) throw badRequest(r.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '), 'validation');
  return r.data;
}
export async function register(app: FastifyInstance): Promise<void> {
  app.register(async (r) => {
    r.addHook('preHandler', requireAuth);
    const mine = async (u: UserRow, id: string): Promise<Group> => { const g = uuid.safeParse(id).success ? await findGroup(app.db, u.id, id) : null; if (!g) throw notFound('No encontré ese grupo'); return g; };
    const own = async (u: UserRow, id: string): Promise<Group> => { const g = await mine(u, id); if (g.owner_id !== u.id) throw new ApiError(403, 'forbidden', 'Solo quien creó el grupo puede cambiar eso'); return g; };
    const guard = async <T>(f: () => Promise<T>): Promise<T> => { try { return await f(); } catch (e) { if (e instanceof GroupError) throw badRequest(e.message); throw e; } };
    const all = async (u: UserRow) => { const items = []; for (const g of await listGroups(app.db, u.id)) items.push(await groupView(app.db, u, g)); return { items, goals: GROUP_GOALS }; };

    r.get('/api/grupos', async (req) => all(currentUser(req)));
    r.get('/api/grupos/codigo/:code', async (req) => {
      const p = await previewGroup(app.db, currentUser(req).id, (req.params as { code: string }).code);
      if (!p) throw notFound('No encontré un grupo con ese código');
      return { name: p.name, code: p.code, members: p.members, already: p.already, goal_label: GROUP_GOALS[p.goal].label };
    });
    r.post('/api/grupos', async (req, reply) => { const u = currentUser(req); const b = parse(z.object({ name, goal: goal.default('ahorro'), alias: alias.optional() }), req.body); const g = await guard(() => createGroup(app.db, u, b.name, b.goal, b.alias)); reply.code(201); return { id: g.id, ...(await all(u)) }; });
    r.post('/api/grupos/unirme', async (req) => { const u = currentUser(req); const b = parse(z.object({ code: z.string().max(20), alias: alias.optional() }), req.body); const x = await guard(() => joinGroup(app.db, u, b.code, b.alias)); return { id: x.group.id, already: x.already, ...(await all(u)) }; });
    r.patch<{ Params: { id: string } }>('/api/grupos/:id', async (req) => {
      const u = currentUser(req); const b = parse(z.object({ name: name.optional(), goal: goal.optional(), alias: alias.optional() }), req.body);
      const g = b.name || b.goal ? await own(u, req.params.id) : await mine(u, req.params.id);
      if (b.name || b.goal) await updateGroup(app.db, g.id, b);
      if (b.alias) await setGroupAlias(app.db, g.id, u.id, b.alias);
      return all(u);
    });
    r.post<{ Params: { id: string } }>('/api/grupos/:id/salir', async (req) => { const u = currentUser(req); const g = await mine(u, req.params.id); await leaveGroup(u.id, g.id); return all(u); });
    r.delete<{ Params: { id: string; uid: string } }>('/api/grupos/:id/miembros/:uid', async (req) => {
      const u = currentUser(req); const g = await own(u, req.params.id);
      if (req.params.uid === u.id) throw badRequest('Para irte usa Salir del grupo');
      if (!uuid.safeParse(req.params.uid).success || !(await removeGroupMember(app.db, g.id, req.params.uid))) throw notFound('Esa persona no está en el grupo');
      return all(u);
    });
  });
}
