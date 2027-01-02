import { usdRate } from '../env.js';
import type { FastifyInstance } from 'fastify';
import multipart from '@fastify/multipart';
import { z } from 'zod';
import {
  createSpace, findSpace, updateSpace, listMembers, setMemberShare, joinSpaceByCode, setSharedAccount, findAccount, findTx, findCategory,
  shareExpense, unshareExpense, addSettlement, upsertSpaceBudget, deleteSpaceBudget, createSpaceGoal, contributeSpaceGoal, updateSpaceGoal,
  createAdditionalCard, findAdditionalCard, updateAdditionalCard, payLoan, sharedPartForMonth, isSharedAccount, monthInfo,
  createImportBatch, findImportBatch, listImportBatches, updateImportBatch, deleteImportBatch, insertImportRows, insertHistorial, ajustarAperturas, explicarConLote, sumarExplicado, listAjustes, undoImportBatch,
  categoryIndex, type ImportRow, type ImportKind
} from '@lucabot/core';
import { badRequest, notFound, conflict } from '../errors.js';
import { currentUser, requireAuth } from '../plugins/auth.js';
import { spacesOverview, spaceDetail, inviteText, ensureInvite, registerCardConsumo, currentMonth } from '../services/compartidos.js';
import { crearCategorias } from '../importar/formato.js';
import { startBatchJob, buildTableRows, previewCtx, toInstant, reconcileRows } from '../importar/jobs.js';
import { summarize } from '../importar/preview.js';
import type { Mapping, Table } from '../importar/tabla.js';

// Módulo "compartidos": rutas /api/compartidos/* (espacios) y /api/importar/* (importar historial). Solo este módulo edita este archivo.
// Los comandos de WhatsApp del módulo van en src/bot/modules/compartidos.ts (ver docs/RONDA_FINAL.md).

const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, 'id inválido');
const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const monthQ = z.object({ month: z.string().regex(/^\d{4}-\d{2}$/).optional() });
const cents = z.coerce.number().int();
const MAX_FILE = 25 * 1024 * 1024;

function parse<T>(schema: z.ZodType<T>, data: unknown): T {
  const r = schema.safeParse(data);
  if (!r.success) throw badRequest(r.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '), 'validation');
  return r.data;
}

export async function register(app: FastifyInstance): Promise<void> {
  await app.register(multipart, { limits: { fileSize: MAX_FILE, files: 1 } });
  await app.register(compartidosRoutes);
  await app.register(importarRoutes);
}

async function compartidosRoutes(app: FastifyInstance) {
  app.addHook('preHandler', requireAuth);
  const db = app.db;
  const month = (q: unknown, tz: string) => parse(monthQ, q).month ?? currentMonth(new Date(), tz);

  async function mySpace(userId: string, id: string) {
    const s = await findSpace(db, userId, id);
    if (!s) throw notFound('Espacio no encontrado');
    return s;
  }
  async function ownerSpace(userId: string, id: string) {
    const s = await mySpace(userId, id);
    if (s.role !== 'owner') throw badRequest('Solo quien creó el espacio puede hacer esto');
    return s;
  }

  // ---------- espacios ----------
  app.get('/api/compartidos', async (req) => { const u = currentUser(req); return spacesOverview(db, u, month(req.query, u.timezone)); });

  app.post('/api/compartidos/spaces', async (req, reply) => {
    const u = currentUser(req);
    const b = parse(z.object({ name: z.string().min(1).max(60), emoji: z.string().max(8).optional(), share_pct: z.number().min(0).max(100).optional(), invited_name: z.string().max(60).optional() }), req.body);
    const s = await createSpace(db, u.id, b);
    const code = await ensureInvite(db, s.id, u.id, b.invited_name ?? null);
    reply.code(201);
    return { space: s, invite: { code, link: `${app.env.WEB_URL.replace(/\/$/, '')}/compartidos?codigo=${code}`, whatsapp_text: inviteText(s.name, code, app.env.WEB_URL.replace(/\/$/, ''), u.name) } };
  });

  app.get<{ Params: { id: string } }>('/api/compartidos/spaces/:id', async (req) => {
    const u = currentUser(req);
    const d = await spaceDetail(db, u, req.params.id, month(req.query, u.timezone));
    if (!d) throw notFound('Espacio no encontrado');
    return d;
  });

  app.patch<{ Params: { id: string } }>('/api/compartidos/spaces/:id', async (req) => {
    const u = currentUser(req);
    await ownerSpace(u.id, req.params.id);
    const b = parse(z.object({ name: z.string().min(1).max(60).optional(), emoji: z.string().max(8).optional(), is_active: z.boolean().optional() }), req.body);
    return updateSpace(db, req.params.id, b);
  });

  app.post<{ Params: { id: string } }>('/api/compartidos/spaces/:id/invites', async (req) => {
    const u = currentUser(req);
    const s = await ownerSpace(u.id, req.params.id);
    const b = parse(z.object({ invited_name: z.string().max(60).optional() }), req.body ?? {});
    const code = await ensureInvite(db, s.id, u.id, b.invited_name ?? null);
    return { code, link: `${app.env.WEB_URL.replace(/\/$/, '')}/compartidos?codigo=${code}`, whatsapp_text: inviteText(s.name, code, app.env.WEB_URL.replace(/\/$/, ''), u.name) };
  });

  app.post('/api/compartidos/join', async (req) => {
    const u = currentUser(req);
    const b = parse(z.object({ code: z.string().min(4).max(12) }), req.body);
    const r = await joinSpaceByCode(db, u.id, b.code);
    if (!r.ok) throw r.reason === 'vencido' ? conflict('Ese código ya se usó o venció. Pide uno nuevo.') : notFound('No encontré ese código. Revisa las 6 letras.');
    return { ok: true, space: r.space, already: r.already, members: await listMembers(db, r.space.id) };
  });

  app.patch<{ Params: { id: string; userId: string } }>('/api/compartidos/spaces/:id/members/:userId', async (req) => {
    const u = currentUser(req);
    const s = await mySpace(u.id, req.params.id);
    if (s.role !== 'owner' && req.params.userId !== u.id) throw badRequest('Solo puedes cambiar tu propio porcentaje');
    const b = parse(z.object({ share_pct: z.number().min(0).max(100) }), req.body);
    const members = await listMembers(db, s.id);
    if (!members.some((m) => m.user_id === req.params.userId)) throw notFound('Miembro no encontrado');
    await setMemberShare(db, s.id, req.params.userId, b.share_pct);
    // con dos miembros el otro queda con el resto
    if (members.length === 2) { const other = members.find((m) => m.user_id !== req.params.userId)!; await setMemberShare(db, s.id, other.user_id, Math.round((100 - b.share_pct) * 100) / 100); }
    return { members: await listMembers(db, s.id) };
  });

  // ---------- cuentas compartidas ----------
  app.put<{ Params: { id: string } }>('/api/compartidos/spaces/:id/accounts', async (req) => {
    const u = currentUser(req);
    const s = await mySpace(u.id, req.params.id);
    const b = parse(z.object({ account_id: uuid, shared: z.boolean() }), req.body);
    if (!(await findAccount(db, u.id, b.account_id))) throw badRequest('La cuenta no existe');
    await setSharedAccount(db, s.id, u.id, b.account_id, b.shared);
    return { ok: true, ...(await isSharedAccount(db, u.id, b.account_id)) };
  });

  // ---------- gastos compartidos ----------
  app.post<{ Params: { id: string } }>('/api/compartidos/spaces/:id/expenses', async (req, reply) => {
    const u = currentUser(req);
    const s = await mySpace(u.id, req.params.id);
    const b = parse(z.object({ transaction_id: uuid, split: z.array(z.object({ user_id: uuid, pct: z.number().min(0).max(100) })).optional(), note: z.string().max(200).nullable().optional() }), req.body);
    const tx = await findTx(db, u.id, b.transaction_id);
    if (!tx || tx.type !== 'gasto') throw badRequest('Solo puedes compartir un gasto tuyo');
    const members = await listMembers(db, s.id);
    const split = b.split ?? members.map((m) => ({ user_id: m.user_id, pct: Number(m.share_pct) }));
    if (split.some((p) => !members.some((m) => m.user_id === p.user_id))) throw badRequest('El reparto incluye a alguien que no está en el espacio');
    try {
      const e = await shareExpense(db, s.id, u.id, tx, split, b.note);
      reply.code(201);
      return e;
    } catch (err) { throw badRequest((err as Error).message); }
  });

  app.delete<{ Params: { id: string; eid: string } }>('/api/compartidos/spaces/:id/expenses/:eid', async (req) => {
    const u = currentUser(req);
    const s = await mySpace(u.id, req.params.id);
    if (!(await unshareExpense(db, s.id, req.params.eid, u.id))) throw notFound('Gasto compartido no encontrado');
    return { ok: true };
  });

  app.post<{ Params: { id: string } }>('/api/compartidos/spaces/:id/settlements', async (req, reply) => {
    const u = currentUser(req);
    const s = await mySpace(u.id, req.params.id);
    const b = parse(z.object({ from_user_id: uuid, to_user_id: uuid, amount_cents: cents.positive(), note: z.string().max(200).nullable().optional() }), req.body);
    const members = await listMembers(db, s.id);
    if (![b.from_user_id, b.to_user_id].every((id) => members.some((m) => m.user_id === id))) throw badRequest('Los dos deben ser miembros del espacio');
    if (b.from_user_id !== u.id && b.to_user_id !== u.id) throw badRequest('Solo puedes registrar pagos en los que participas');
    reply.code(201);
    return addSettlement(db, s.id, b.from_user_id, b.to_user_id, b.amount_cents, b.note);
  });

  /** Tu parte del mes (para que el integrador la sume a Flujo/Transacciones con la etiqueta 👥) */
  app.get('/api/compartidos/mi-parte', async (req) => { const u = currentUser(req); return sharedPartForMonth(db, u.id, month(req.query, u.timezone), u.timezone); });

  /** ¿La cuenta está compartida? (la web lo usa para sugerir "¿es compartido?" al registrar) */
  app.get<{ Params: { accountId: string } }>('/api/compartidos/cuenta/:accountId', async (req) => isSharedAccount(db, currentUser(req).id, req.params.accountId));

  // ---------- presupuesto compartido ----------
  app.put<{ Params: { id: string } }>('/api/compartidos/spaces/:id/budgets', async (req) => {
    const u = currentUser(req);
    const s = await mySpace(u.id, req.params.id);
    const b = parse(z.object({ category_id: uuid, limit_cents: cents.min(0), month: z.string().regex(/^\d{4}-\d{2}$/).optional() }), req.body);
    if (!(await findCategory(db, u.id, b.category_id))) throw badRequest('La categoría no existe');
    if (b.limit_cents === 0) { await deleteSpaceBudget(db, s.id, b.category_id); return { ok: true }; }
    return upsertSpaceBudget(db, s.id, b.category_id, b.month ?? '1900-01', b.limit_cents);
  });

  // ---------- metas compartidas ----------
  app.post<{ Params: { id: string } }>('/api/compartidos/spaces/:id/goals', async (req, reply) => {
    const u = currentUser(req);
    const s = await mySpace(u.id, req.params.id);
    const b = parse(z.object({ name: z.string().min(1).max(60), emoji: z.string().max(8).optional(), target_cents: cents.positive(), deadline: ymd.nullable().optional() }), req.body);
    reply.code(201);
    return createSpaceGoal(db, s.id, b);
  });
  app.post<{ Params: { id: string; gid: string } }>('/api/compartidos/spaces/:id/goals/:gid/contributions', async (req, reply) => {
    const u = currentUser(req);
    const s = await mySpace(u.id, req.params.id);
    const b = parse(z.object({ amount_cents: cents.positive() }), req.body);
    const d = await spaceDetail(db, u, s.id, currentMonth(new Date(), u.timezone));
    if (!d?.goals.some((g) => g.id === req.params.gid)) throw notFound('Meta no encontrada');
    await contributeSpaceGoal(db, req.params.gid, u.id, b.amount_cents);
    reply.code(201);
    return { ok: true };
  });
  app.patch<{ Params: { id: string; gid: string } }>('/api/compartidos/spaces/:id/goals/:gid', async (req) => {
    const u = currentUser(req);
    const s = await mySpace(u.id, req.params.id);
    const b = parse(z.object({ name: z.string().min(1).max(60).optional(), emoji: z.string().max(8).optional(), target_cents: cents.positive().optional(), deadline: ymd.nullable().optional(), is_active: z.boolean().optional() }), req.body);
    if (!(await updateSpaceGoal(db, s.id, req.params.gid, b))) throw notFound('Meta no encontrada');
    return { ok: true };
  });

  // ---------- tarjetas adicionales ----------
  const cardMode = z.enum(['yo_asumo', 'me_devuelve', 'preguntar']);
  app.post<{ Params: { id: string } }>('/api/compartidos/spaces/:id/cards', async (req, reply) => {
    const u = currentUser(req);
    const s = await mySpace(u.id, req.params.id);
    const b = parse(z.object({ account_id: uuid, person_name: z.string().min(1).max(60), person_user_id: uuid.nullable().optional(), mode: cardMode, alert_limit_cents: cents.min(0).nullable().optional() }), req.body);
    const acc = await findAccount(db, u.id, b.account_id);
    if (!acc) throw badRequest('La cuenta no existe');
    if (acc.type !== 'credito') throw badRequest('La tarjeta adicional debe ser una cuenta de crédito tuya');
    reply.code(201);
    return createAdditionalCard(db, s.id, u.id, { ...b, alert_limit_cents: b.alert_limit_cents || null });
  });
  app.patch<{ Params: { id: string } }>('/api/compartidos/cards/:id', async (req) => {
    const u = currentUser(req);
    const b = parse(z.object({ mode: cardMode.optional(), alert_limit_cents: cents.min(0).nullable().optional(), person_name: z.string().min(1).max(60).optional(), is_active: z.boolean().optional() }), req.body);
    const c = await updateAdditionalCard(db, req.params.id, u.id, { ...b, alert_limit_cents: b.alert_limit_cents === 0 ? null : b.alert_limit_cents });
    if (!c || c.owner_id !== u.id) throw notFound('Tarjeta no encontrada');
    return c;
  });
  /** Consumo de la persona con la tarjeta adicional. Si el modo es "preguntar", manda `mode` en el cuerpo. */
  app.post<{ Params: { id: string } }>('/api/compartidos/cards/:id/consumos', async (req, reply) => {
    const u = currentUser(req);
    const card = await findAdditionalCard(db, req.params.id);
    if (!card || card.owner_id !== u.id || !card.is_active) throw notFound('Tarjeta no encontrada');
    const b = parse(z.object({ amount_cents: cents.positive(), merchant: z.string().max(120).nullable().optional(), category_id: uuid.nullable().optional(), occurred_at: z.string().datetime({ offset: true, local: true }).optional(), mode: z.enum(['yo_asumo', 'me_devuelve']).nullable().optional(), note: z.string().max(200).nullable().optional() }), req.body);
    const r = await registerCardConsumo(db, u, card, { ...b, occurred_at: b.occurred_at ? new Date(b.occurred_at) : undefined }).catch((e) => { throw badRequest((e as Error).message); });
    if (r.needs_choice) { reply.code(409); return { needs_choice: true, options: [{ mode: 'yo_asumo', title: 'Yo lo asumo' }, { mode: 'me_devuelve', title: 'Me lo devuelve' }] }; }
    reply.code(201);
    return r;
  });
  app.post<{ Params: { id: string } }>('/api/compartidos/loans/:id/pay', async (req) => {
    const u = currentUser(req);
    const b = parse(z.object({ amount_cents: cents.positive() }), req.body);
    const l = await payLoan(db, u.id, req.params.id, b.amount_cents);
    if (!l) throw notFound('Préstamo no encontrado');
    return l;
  });
}

// ====================== IMPORTAR ======================

async function importarRoutes(app: FastifyInstance) {
  app.addHook('preHandler', requireAuth);
  const db = app.db;
  const kinds = z.enum(['whatsapp', 'tabla', 'estado_cuenta']);

  async function myBatch(userId: string, id: string) {
    const b = await findImportBatch(db, userId, id);
    if (!b) throw notFound('Lote no encontrado');
    return b;
  }

  /** multipart: file + kind (+ account_id, signo). Responde el lote en estado "procesando". */
  app.post('/api/importar/subir', async (req, reply) => {
    const u = currentUser(req);
    if (!req.isMultipart()) throw badRequest('Manda el archivo como multipart/form-data (campo "file")');
    const fields: Record<string, string> = {};
    let file: { buf: Buffer; filename: string } | null = null;
    for await (const part of req.parts()) {
      if (part.type === 'file') {
        const chunks: Buffer[] = [];
        try { for await (const c of part.file) chunks.push(c as Buffer); }
        catch (e) { throw badRequest((e as Error).message); }
        if (part.file.truncated) throw badRequest('El archivo pasa de 25 MB. Exporta el chat sin archivos o divide el Excel.');
        file = { buf: Buffer.concat(chunks), filename: part.filename || 'archivo' };
      } else fields[part.fieldname] = String(part.value ?? '');
    }
    if (!file || !file.buf.length) throw badRequest('Falta el archivo');
    const kind = parse(kinds, fields.kind ?? 'whatsapp') as ImportKind;
    const options: Record<string, unknown> = {};
    if (fields.account_id) {
      if (!(await findAccount(db, u.id, fields.account_id))) throw badRequest('La cuenta no existe');
      options.account_id = fields.account_id;
    }
    if (kind === 'estado_cuenta' && !options.account_id) throw badRequest('Elige la cuenta del estado de cuenta');
    if (fields.signo === 'invertido') options.signo = 'invertido';
    const batch = await createImportBatch(db, u.id, { kind, filename: file.filename, size_bytes: file.buf.length, options });
    startBatchJob(app, u, batch.id, kind, file.buf, file.filename);
    reply.code(202);
    return { id: batch.id, status: batch.status };
  });

  app.get('/api/importar/lotes', async (req) => ({ items: await listImportBatches(db, currentUser(req).id) }));

  app.get<{ Params: { id: string } }>('/api/importar/lotes/:id', async (req) => {
    const u = currentUser(req);
    const b = await myBatch(u.id, req.params.id);
    const cols = (b.columns ?? null) as { columns?: unknown; table?: Table } | null;
    return { ...b, columns: cols?.columns ?? null, table_sample: cols?.table?.slice(0, 8) ?? null };
  });

  app.delete<{ Params: { id: string } }>('/api/importar/lotes/:id', async (req) => {
    const u = currentUser(req);
    if (!(await deleteImportBatch(db, u.id, req.params.id))) throw badRequest('No se puede borrar un lote ya importado: primero deshazlo');
    return { ok: true };
  });

  /** Tablas: cambiar el mapeo de columnas y volver a armar la vista previa */
  app.post<{ Params: { id: string } }>('/api/importar/lotes/:id/mapear', async (req) => {
    const u = currentUser(req);
    const b = await myBatch(u.id, req.params.id);
    if (b.kind === 'whatsapp') throw badRequest('El chat de WhatsApp no usa mapeo de columnas');
    if (b.status !== 'listo') throw conflict('El lote no está listo para volver a mapear');
    const col = z.number().int().min(0).nullable().optional();
    const m = parse(z.object({ header_row: z.number().int().min(0).optional(), fecha: col, monto: col, cargo: col, abono: col, descripcion: col, categoria: col, cuenta: col, tipo: col, hora: col, operacion: col, signo: z.enum(['normal', 'invertido']).optional(), account_id: uuid.nullable().optional() }), req.body);
    const table = ((b.columns ?? {}) as { table?: Table }).table;
    if (!table) throw badRequest('La tabla original ya no está disponible; vuelve a subir el archivo');
    const { signo, account_id, ...rest } = m;
    const mapping: Mapping = { ...(b.mapping as unknown as Mapping), ...rest } as Mapping;
    const options = { ...b.options, ...(signo ? { signo } : {}), ...(account_id !== undefined ? { account_id } : {}) } as { account_id?: string | null; signo?: 'normal' | 'invertido' };
    if (options.account_id && !(await findAccount(db, u.id, options.account_id))) throw badRequest('La cuenta no existe');
    const ctx = await previewCtx(db, u, options.account_id ?? null, usdRate(u, app.env));
    const rows = await buildTableRows(db, u, table, mapping, ctx, b.kind, options);
    await updateImportBatch(db, b.id, { mapping, options, rows, summary: summarize(rows) });
    return { ok: true, mapping, rows, summary: summarize(rows) };
  });

  /** Corregir filas: por ids o en masa por descripción/autor/estado. category_id, account_id, include, type, description */
  app.patch<{ Params: { id: string } }>('/api/importar/lotes/:id/filas', async (req) => {
    const u = currentUser(req);
    const b = await myBatch(u.id, req.params.id);
    if (b.status !== 'listo' && b.status !== 'procesando') throw conflict('Este lote ya se importó o se deshizo');
    const p = parse(z.object({
      ids: z.array(z.number().int()).optional(),
      where: z.object({ description: z.string().max(120).optional(), author: z.string().max(80).optional(), state: z.enum(['nuevo', 'duplicado', 'dudoso', 'sin_monto', 'omitido']).optional(), category_id: uuid.nullable().optional(), all: z.boolean().optional() }).optional(),
      set: z.object({ category_id: uuid.nullable().optional(), account_id: uuid.nullable().optional(), include: z.boolean().optional(), type: z.enum(['gasto', 'ingreso', 'transferencia']).optional(), description: z.string().max(120).optional(), amount_cents: cents.positive().optional(), date: ymd.optional() })
    }), req.body);
    if (!p.ids && !p.where) throw badRequest('Indica ids o where');
    if (p.set.category_id && !(await findCategory(db, u.id, p.set.category_id))) throw badRequest('La categoría no existe');
    if (p.set.account_id && !(await findAccount(db, u.id, p.set.account_id))) throw badRequest('La cuenta no existe');
    const idx = await categoryIndex(db, u.id);
    const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
    const ids = new Set(p.ids ?? []);
    const w = p.where;
    const hits = (r: ImportRow) => {
      if (ids.has(r.i)) return true;
      if (!w) return false;
      if (w.all) return true;
      if (w.description !== undefined && norm(r.description) !== norm(w.description)) return false;
      if (w.author !== undefined && (r.author ?? '') !== w.author) return false;
      if (w.state !== undefined && r.state !== w.state) return false;
      if (w.category_id !== undefined && (r.category_id ?? null) !== w.category_id) return false;
      return w.description !== undefined || w.author !== undefined || w.state !== undefined || w.category_id !== undefined;
    };
    let changed = 0;
    let rows = b.rows.map((r) => {
      if (!hits(r)) return r;
      changed++;
      const n: ImportRow = { ...r };
      if (p.set.category_id !== undefined) { n.cat_text = null; n.category_id = p.set.category_id; n.category_label = p.set.category_id ? idx.label(p.set.category_id) : null; }
      if (p.set.account_id !== undefined) n.account_id = p.set.account_id;
      if (p.set.type !== undefined) n.type = p.set.type;
      if (p.set.description !== undefined) n.description = p.set.description;
      if (p.set.amount_cents !== undefined) { n.amount_cents = p.set.amount_cents; if (n.state === 'sin_monto') n.state = 'nuevo'; }
      if (p.set.date !== undefined) n.date = p.set.date;
      if (p.set.include !== undefined) { n.include = p.set.include && n.amount_cents > 0; if (!p.set.include && n.state === 'nuevo') n.state = 'omitido'; if (p.set.include && n.state === 'omitido') n.state = 'nuevo'; }
      return n;
    });
    if (b.options.formato !== 'lucabot' && (p.set.amount_cents !== undefined || p.set.date !== undefined || p.set.type !== undefined || p.set.description !== undefined)) rows = await reconcileRows(db, u, rows);
    await updateImportBatch(db, b.id, { rows, summary: { ...(b.options.formato === 'lucabot' ? b.summary : {}), ...summarize(rows) } });
    return { ok: true, changed, rows, summary: { ...(b.options.formato === 'lucabot' ? b.summary : {}), ...summarize(rows) } };
  });

  app.post<{ Params: { id: string } }>('/api/importar/lotes/:id/importar', async (req) => {
    const u = currentUser(req);
    const b = await myBatch(u.id, req.params.id);
    if (b.status !== 'listo') throw conflict(b.status === 'procesando' ? 'Espera a que termine de leer el archivo' : 'Este lote ya se importó o se deshizo');
    const lb = b.options.formato === 'lucabot';
    const faltan = (b.summary.cuentas_faltan as string[] | undefined) ?? [];
    if (lb && faltan.length) throw badRequest(`Primero agrega en Mi billetera: ${faltan.join(', ')}. Luego vuelve a subir el archivo.`);
    await updateImportBatch(db, b.id, { status: 'importando', stage: 'Guardando movimientos' });
    try {
      if (lb) {
        const h = await insertHistorial(db, u.id, b.id, await crearCategorias(db, u.id, b.rows), u.timezone, toInstant);
        const explicado = await explicarConLote(db, u.id, b.id);
        const ajustes_explicados = (await listAjustes(db, u.id)).filter((a) => explicado[a.id]).map((a) => ({ id: a.id, account_name: a.account_name, currency: a.currency, created_at: a.created_at, diff_cents: a.diff_cents, explained_cents: a.explained_cents, pending_cents: a.pending_cents }));
        await updateImportBatch(db, b.id, { status: 'importado', stage: null, rows: h.rows, imported_count: h.count, imported_at: new Date(), summary: { ...b.summary, ...summarize(h.rows), importados: h.count, ajustes: h.ajustes, explicado, ajustes_explicados } });
        return { ok: true, imported: h.count };
      }
      const r = await insertImportRows(db, u.id, b.id, b.rows, u.timezone, toInstant);
      await updateImportBatch(db, b.id, { status: 'importado', stage: null, rows: r.rows, imported_count: r.count, imported_at: new Date(), summary: { ...summarize(r.rows), importados: r.count } });
      return { ok: true, imported: r.count };
    } catch (e) {
      await undoImportBatch(db, u.id, b.id);
      await updateImportBatch(db, b.id, { status: 'listo', stage: null, error: (e as Error).message });
      throw e;
    }
  });

  app.post<{ Params: { id: string } }>('/api/importar/lotes/:id/deshacer', async (req) => {
    const u = currentUser(req);
    const b = await myBatch(u.id, req.params.id);
    if (b.status !== 'importado') throw conflict('Solo se deshace un lote ya importado');
    const n = await undoImportBatch(db, u.id, b.id);
    if (b.summary.ajustes) await ajustarAperturas(db, u.id, b.summary.ajustes as Record<string, number>, 1);
    if (b.summary.explicado) await sumarExplicado(db, u.id, b.summary.explicado as Record<string, number>, -1);
    await updateImportBatch(db, b.id, { status: 'deshecho', undone_at: new Date(), rows: b.rows.map((r) => ({ ...r, tx_id: null })), summary: { ...b.summary, deshechos: n } });
    return { ok: true, removed: n };
  });
}
