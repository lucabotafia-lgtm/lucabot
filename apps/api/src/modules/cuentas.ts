import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  getCuentasModo, setCuentasModo, listCardLabels, saveCardLabel, deleteCardLabel, listCategories, buildTree, findCategory, createCategory, categoryIndex, updateCategory, setCategoryHidden, reorderCategories, categoryUsage, deleteOwnCategory,
  listRules, updateRuleCategory, deleteRule, listAccounts, findAccount, createAccount, updateAccount, reorderAccounts, linkedChildren, normalizeText, ajustarSaldo, listAjustes, findAjuste, explicarAjuste, borrarAjuste, periodRange,
  type Account, type Category
  , home
} from '@lucabot/core';
import { badRequest, notFound } from '../errors.js';
import { currentUser, requireAuth } from '../plugins/auth.js';
import { accountView } from '../services/views.js';
import { BANKS, bancos } from '../bot/onboarding.js';

// Módulo "cuentas": categorías propias, reglas aprendidas y cuentas (ligadas, varias del mismo banco). Prefijo /api/cuentas/...
// Los comandos de WhatsApp del módulo van en src/bot/modules/cuentas.ts (ver docs/RONDA_FINAL.md).

const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, 'id inválido');
const cents = z.coerce.number().int();

function parse<T>(schema: z.ZodType<T>, data: unknown): T {
  const r = schema.safeParse(data);
  if (!r.success) throw badRequest(r.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '), 'validation');
  return r.data;
}

/** Catálogo para "+ Agregar cuenta": el del onboarding (BANKS) más tarjetas de crédito por banco. `logo_url` queda reservado para los archivos oficiales del dueño. */
export interface CatalogItem { key: string; name: string; bank: string; type: Account['type']; kind: Account['kind']; logo_url: string | null }
export function accountCatalog(): CatalogItem[] {
  if (home().code !== 'PEN') return [...bancos().map((b) => ({ key: b.key, ...b.make(), logo_url: null })), { key: 'tc_generica', name: 'Tarjeta de crédito', bank: 'Otro', type: 'credito', kind: 'gastar', logo_url: null }];
  const base: CatalogItem[] = BANKS.map((b) => ({ key: b.key, ...b.make(), logo_url: null }));
  const credit: CatalogItem[] = ['BCP', 'BBVA', 'Interbank', 'Scotiabank'].map((bank) => ({ key: `tc_${bank.toLowerCase()}`, name: `Crédito ${bank}`, bank, type: 'credito', kind: 'gastar', logo_url: null }));
  return [...base, ...credit];
}

/** Cuenta para la web del módulo: lo de accountView más el nombre de la madre y si está archivada */
export function cuentaView(a: Account, all: Account[]) {
  const mother = a.linked_to ? all.find((x) => x.id === a.linked_to) ?? null : null;
  return { ...accountView(a), linked_name: mother?.name ?? null, linked_count: all.filter((x) => x.linked_to === a.id).length };
}

/** Yape sin ligar + una cuenta BCP de débito → se sugiere ligarlas (un toque) */
export function yapeSuggestion(all: Account[]): { yape_id: string; bcp_id: string; bcp_name: string } | null {
  const active = all.filter((a) => a.is_active);
  const yape = active.find((a) => a.type === 'billetera' && !a.linked_to && /\byape\b/.test(normalizeText(a.name)));
  if (!yape) return null;
  const bcp = active.find((a) => a.type === 'debito' && a.id !== yape.id && !a.linked_to && (normalizeText(a.bank ?? '') === 'bcp' || /\bbcp\b/.test(normalizeText(a.name))));
  return bcp ? { yape_id: yape.id, bcp_id: bcp.id, bcp_name: bcp.name } : null;
}

export async function register(app: FastifyInstance): Promise<void> {
  app.register(async (r) => {
    r.addHook('preHandler', requireAuth);

    // ---------- categorías ----------
    const catBody = z.object({
      kind: z.enum(['gasto', 'ingreso']), name: z.string().trim().min(1).max(40), emoji: z.string().max(8).optional(),
      nature: z.enum(['necesidad', 'gusto', 'ahorro']).nullable().optional(), is_fixed: z.boolean().optional(), parent_id: uuid.nullable().optional()
    });

    async function checkParent(userId: string, kind: Category['kind'], parentId: string | null | undefined, selfId?: string) {
      if (!parentId) return;
      if (parentId === selfId) throw badRequest('Una categoría no puede ser su propio padre');
      const p = await findCategory(app.db, userId, parentId);
      if (!p) throw badRequest('La categoría padre no existe');
      if (p.kind !== kind) throw badRequest('El padre debe ser del mismo tipo (gasto o ingreso)');
      if (p.parent_id) throw badRequest('Solo hay dos niveles: el padre debe ser una categoría principal');
    }

    /** Árbol completo (con ocultas marcadas) + reglas aprendidas con su etiqueta */
    r.get('/api/cuentas/categorias', async (req) => {
      const u = currentUser(req);
      const q = parse(z.object({ kind: z.enum(['gasto', 'ingreso']).optional() }), req.query);
      const [flat, rules] = await Promise.all([listCategories(app.db, u.id, q.kind, { includeHidden: true }), listRules(app.db, u.id)]);
      const idx = await categoryIndex(app.db, u.id);
      return {
        items: buildTree(flat),
        rules: rules.map((x) => ({ ...x, label: idx.label(x.category_id), emoji: idx.get(x.category_id)?.emoji ?? '📦' }))
      };
    });

    r.post('/api/cuentas/categorias', async (req, reply) => {
      const u = currentUser(req);
      const b = parse(catBody, req.body);
      await checkParent(u.id, b.kind, b.parent_id);
      const dup = (await listCategories(app.db, u.id, b.kind, { includeHidden: true })).find((c) => normalizeText(c.name) === normalizeText(b.name) && (c.parent_id ?? null) === (b.parent_id ?? null));
      if (dup) throw badRequest(`Ya existe "${dup.name}"${dup.hidden ? ' (está oculta: puedes mostrarla)' : ''}`);
      reply.code(201);
      return createCategory(app.db, u.id, b);
    });

    r.patch<{ Params: { id: string } }>('/api/cuentas/categorias/:id', async (req) => {
      const u = currentUser(req);
      const b = parse(catBody.omit({ kind: true }).partial().extend({ hidden: z.boolean().optional() }), req.body);
      const c = await findCategory(app.db, u.id, req.params.id);
      if (!c) throw notFound('Categoría no encontrada');
      const { hidden, ...patch } = b;
      if (hidden !== undefined) await setCategoryHidden(app.db, u.id, c.id, hidden);
      if (Object.keys(patch).length) {
        if (!c.user_id) throw badRequest('Las categorías de LucaBot no se editan: ocúltala o crea una propia');
        await checkParent(u.id, c.kind, patch.parent_id, c.id);
        if (patch.parent_id && (await listCategories(app.db, u.id, c.kind, { includeHidden: true })).some((k) => k.parent_id === c.id)) throw badRequest('Esta categoría tiene subcategorías: no puede volverse subcategoría');
        await updateCategory(app.db, u.id, c.id, patch);
      }
      return findCategory(app.db, u.id, c.id);
    });

    r.post('/api/cuentas/categorias/reordenar', async (req) => {
      const u = currentUser(req);
      const b = parse(z.object({ ids: z.array(uuid).min(1).max(200) }), req.body);
      await reorderCategories(app.db, u.id, b.ids);
      return { ok: true };
    });

    /** Propia sin uso → se borra; con movimientos (o global) → se oculta */
    r.delete<{ Params: { id: string } }>('/api/cuentas/categorias/:id', async (req) => {
      const u = currentUser(req);
      const c = await findCategory(app.db, u.id, req.params.id);
      if (!c) throw notFound('Categoría no encontrada');
      const use = await categoryUsage(app.db, u.id, c.id);
      if (c.user_id && use.transactions === 0 && use.budgets === 0 && use.commitments === 0) {
        await deleteOwnCategory(app.db, u.id, c.id);
        return { ok: true, action: 'borrada' as const };
      }
      await setCategoryHidden(app.db, u.id, c.id, true);
      return { ok: true, action: 'oculta' as const, usage: use };
    });

    // ---------- reglas aprendidas ----------
    r.get('/api/cuentas/reglas', async (req) => {
      const u = currentUser(req);
      const [rules, idx] = await Promise.all([listRules(app.db, u.id), categoryIndex(app.db, u.id)]);
      return { items: rules.map((x) => ({ ...x, label: idx.label(x.category_id), emoji: idx.get(x.category_id)?.emoji ?? '📦' })) };
    });
    r.patch<{ Params: { id: string } }>('/api/cuentas/reglas/:id', async (req) => {
      const u = currentUser(req);
      const b = parse(z.object({ category_id: uuid }), req.body);
      if (!(await findCategory(app.db, u.id, b.category_id))) throw badRequest('La categoría no existe');
      const rule = await updateRuleCategory(app.db, u.id, req.params.id, b.category_id);
      if (!rule) throw notFound('Regla no encontrada');
      const idx = await categoryIndex(app.db, u.id);
      return { ...rule, label: idx.label(rule.category_id), emoji: idx.get(rule.category_id)?.emoji ?? '📦' };
    });
    r.delete<{ Params: { id: string } }>('/api/cuentas/reglas/:id', async (req) => {
      if (!(await deleteRule(app.db, currentUser(req).id, req.params.id))) throw notFound('Regla no encontrada');
      return { ok: true };
    });

    // ---------- cuentas ----------
    // Modo Práctico / Detallado y tarjetas reconocidas
    const modoView = async (userId: string) => ({ modo: await getCuentasModo(app.db, userId), tarjetas: (await listCardLabels(app.db, userId)).map((l) => ({ id: l.id, label: l.label, account_id: l.account_id })) });
    r.get('/api/cuentas/modo', async (req) => modoView(currentUser(req).id));
    r.put('/api/cuentas/modo', async (req) => {
      const u = currentUser(req);
      await setCuentasModo(app.db, u.id, parse(z.object({ modo: z.enum(['practico', 'detallado']) }), req.body).modo);
      return modoView(u.id);
    });
    r.patch<{ Params: { id: string } }>('/api/cuentas/tarjetas/:id', async (req) => {
      const u = currentUser(req);
      const l = (await listCardLabels(app.db, u.id)).find((x) => x.id === req.params.id);
      if (!l) throw notFound('Tarjeta no encontrada');
      if (!(await saveCardLabel(app.db, u.id, l.label, parse(z.object({ account_id: uuid }), req.body).account_id))) throw badRequest('Esa cuenta no existe');
      return modoView(u.id);
    });
    r.delete<{ Params: { id: string } }>('/api/cuentas/tarjetas/:id', async (req) => {
      const u = currentUser(req);
      if (!(await deleteCardLabel(app.db, u.id, parse(uuid, req.params.id)))) throw notFound('Tarjeta no encontrada');
      return modoView(u.id);
    });

    r.get('/api/cuentas/catalogo', async () => ({ items: accountCatalog() }));

    r.get('/api/cuentas', async (req) => {
      const all = await listAccounts(app.db, currentUser(req).id, true);
      return { items: all.map((a) => cuentaView(a, all)), yape: yapeSuggestion(all) };
    });

    const accBody = z.object({
      key: z.string().max(30).optional(),                       // del catálogo; si viene, name/bank/type/kind salen de ahí salvo que se manden
      name: z.string().trim().min(1).max(60).optional(), bank: z.string().max(40).nullable().optional(),
      kind: z.enum(['gastar', 'guardar']).optional(), type: z.enum(['efectivo', 'billetera', 'debito', 'credito', 'ahorro', 'inversion']).optional(),
      opening_balance_cents: cents.optional(), linked_to: uuid.nullable().optional(),
      credit_cut_day: z.number().int().min(1).max(31).nullable().optional(), credit_pay_day: z.number().int().min(1).max(31).nullable().optional(), credit_limit_cents: cents.nullable().optional(),
      last4: z.string().regex(/^\d{4}$/, 'son los últimos 4 números').nullable().optional(), currency: z.enum(['PEN', 'USD']).optional(), is_main: z.boolean().optional(), is_cts: z.boolean().optional()
    });
    const pocketBody = z.object({ name: z.string().trim().min(2).max(60), amount_cents: cents.min(0) });
    /** La principal es una cuenta de débito en soles, sin ligar y que no sea CTS */
    function checkMain(a: Pick<Account, 'type' | 'currency' | 'is_cts' | 'linked_to'>) {
      if (a.type !== 'debito' || a.currency !== 'PEN' || a.is_cts || a.linked_to) throw badRequest('La principal tiene que ser una cuenta de débito en soles');
    }

    async function checkLink(userId: string, selfId: string | null, motherId: string | null | undefined) {
      if (!motherId) return;
      if (motherId === selfId) throw badRequest('Una cuenta no puede ligarse a sí misma');
      const m = await findAccount(app.db, userId, motherId);
      if (!m) throw badRequest('La cuenta madre no existe');
      if (m.linked_to) throw badRequest(`${m.name} ya está ligada a otra cuenta: liga directo a esa`);
      if (m.type === 'credito') throw badRequest('No se liga a una tarjeta de crédito');
      if (selfId && (await linkedChildren(app.db, userId, selfId)).length) throw badRequest('Esta cuenta tiene otras ligadas: desligarlas primero');
    }

    r.post('/api/cuentas', async (req, reply) => {
      const u = currentUser(req);
      const b = parse(accBody, req.body ?? {});
      const cat = b.key ? accountCatalog().find((c) => c.key === b.key) : null;
      if (b.key && !cat) throw badRequest('Esa cuenta no está en el catálogo');
      const name = b.name ?? cat?.name;
      const type = b.type ?? cat?.type;
      const kind = b.kind ?? cat?.kind ?? (type === 'ahorro' || type === 'inversion' ? 'guardar' : 'gastar');
      if (!name || !type) throw badRequest('Indica nombre y tipo, o una clave del catálogo');
      const all = await listAccounts(app.db, u.id, true);
      if (all.some((a) => normalizeText(a.name) === normalizeText(name))) throw badRequest(`Ya tienes una cuenta llamada "${name}". Ponle otro nombre, por ejemplo "${name} sueldo"`);
      await checkLink(u.id, null, b.linked_to);
      if (b.is_main) checkMain({ type, currency: b.currency ?? 'PEN', is_cts: b.is_cts ?? false, linked_to: b.linked_to ?? null });
      const a = await createAccount(app.db, u.id, {
        name, bank: b.bank ?? cat?.bank ?? null, kind, type, opening_balance_cents: b.linked_to ? 0 : b.opening_balance_cents ?? 0, linked_to: b.linked_to ?? null,
        credit_cut_day: b.credit_cut_day ?? null, credit_pay_day: b.credit_pay_day ?? null, credit_limit_cents: b.credit_limit_cents ?? null, sort_order: all.length + 1,
        last4: b.last4 ?? null, currency: b.currency, is_main: b.is_main, is_cts: b.is_cts
      });
      reply.code(201);
      const after = await listAccounts(app.db, u.id, true);
      return cuentaView(a, after);
    });

    /** Chanchito: aparta parte de una cuenta sin crear movimiento (la plata no salió del banco). Baja el saldo libre y no suma a Disponible. */
    r.post<{ Params: { id: string } }>('/api/cuentas/:id/chanchito', async (req, reply) => {
      const u = currentUser(req);
      const b = parse(pocketBody, req.body ?? {});
      const all = await listAccounts(app.db, u.id, true);
      const m = all.find((x) => x.id === req.params.id && x.is_active);
      if (!m) throw notFound('Cuenta no encontrada');
      if (m.type !== 'debito' || m.kind !== 'gastar' || m.currency !== 'PEN' || m.is_cts || m.linked_to || m.pocket_of) throw badRequest('El chanchito se aparta de una cuenta de débito en soles');
      if (b.amount_cents > Math.max(0, m.balance_cents)) throw badRequest('No puedes apartar más de lo que hay en la cuenta');
      if (all.some((a) => normalizeText(a.name) === normalizeText(b.name))) throw badRequest(`Ya tienes una cuenta llamada "${b.name}". Ponle otro nombre`);
      const p = await createAccount(app.db, u.id, { name: b.name, bank: m.bank ?? m.name, type: 'ahorro', kind: 'guardar', opening_balance_cents: b.amount_cents, pocket_of: m.id, sort_order: all.length + 1 });
      await updateAccount(app.db, u.id, m.id, { opening_balance_cents: m.opening_balance_cents - b.amount_cents });
      reply.code(201);
      return cuentaView(p, await listAccounts(app.db, u.id, true));
    });

    /** Renombrar, cambiar tipo/propósito, archivar, ligar/desligar y "saldo de hoy" (balance_cents: ajusta la apertura, de la madre si está ligada, y lo anota en balance_adjustments) */
    r.patch<{ Params: { id: string } }>('/api/cuentas/:id', async (req) => {
      const u = currentUser(req);
      const b = parse(accBody.omit({ key: true, opening_balance_cents: true }).extend({ is_active: z.boolean().optional(), balance_cents: cents.optional() }), req.body ?? {});
      const a = await findAccount(app.db, u.id, req.params.id);
      if (!a) throw notFound('Cuenta no encontrada');
      const { balance_cents, linked_to, ...rest } = b;
      if (rest.name && rest.name !== a.name) {
        const all = await listAccounts(app.db, u.id, true);
        if (all.some((x) => x.id !== a.id && normalizeText(x.name) === normalizeText(rest.name!))) throw badRequest(`Ya tienes una cuenta llamada "${rest.name}"`);
      }
      const patch: Record<string, unknown> = { ...rest };
      if (linked_to !== undefined) {
        await checkLink(u.id, a.id, linked_to);
        patch.linked_to = linked_to;
        if (linked_to) patch.opening_balance_cents = 0; // la plata es la de la madre
      }
      if (rest.is_active === false && (await linkedChildren(app.db, u.id, a.id)).length) throw badRequest('Esta cuenta tiene otras ligadas: desligarlas antes de archivar');
      if (rest.is_active === false) {
        const activas = await listAccounts(app.db, u.id);
        if (activas.some((x) => x.pocket_of === a.id)) throw badRequest('Esta cuenta tiene un chanchito: primero devuélvele la plata y ocúltalo');
        if (a.pocket_of && a.balance_cents !== 0) throw badRequest('Primero saca la plata del chanchito; después lo ocultas');
      }
      if (a.pocket_of && (rest.type || rest.kind || rest.is_cts || linked_to || rest.currency)) throw badRequest('Un chanchito no cambia de tipo');
      if (rest.is_main) checkMain({ ...a, ...rest, linked_to: linked_to === undefined ? a.linked_to : linked_to } as Account);
      if (rest.is_active === false && a.is_main) patch.is_main = false;
      if (Object.keys(patch).length) await updateAccount(app.db, u.id, a.id, patch);
      if (balance_cents !== undefined) {
        await ajustarSaldo(app.db, u.id, a.id, balance_cents); // la diferencia queda anotada en el historial de ajustes
      }
      const after = await listAccounts(app.db, u.id, true);
      return cuentaView(after.find((x) => x.id === a.id)!, after);
    });

    // ---- ajustes de saldo: se ven en Movimientos y en la cuenta, pero no son gasto ni ingreso ----
    r.get('/api/ajustes', async (req) => {
      const u = currentUser(req);
      const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional();
      const q = parse(z.object({ account: uuid.optional(), period: z.enum(['hoy', '7dias', 'mes', 'anio', 'todo', 'custom']).default('todo'), from: ymd, to: ymd }), req.query);
      const { from, to } = periodRange({ period: q.period, from: q.from, to: q.to }, u.timezone);
      return { items: await listAjustes(app.db, u.id, { account_id: q.account, from: from ?? undefined, to: to ?? undefined }) };
    });
    r.post<{ Params: { id: string } }>('/api/ajustes/:id/explicar', async (req, reply) => {
      const u = currentUser(req);
      const b = parse(z.object({ amount_cents: cents.min(1), merchant: z.string().trim().max(120).nullable().default(null), category_id: uuid.nullable().default(null), occurred_at: z.string().datetime({ offset: true }).optional() }), req.body);
      const a = await findAjuste(app.db, u.id, req.params.id);
      if (!a) throw notFound('Ajuste no encontrado');
      if (b.amount_cents > Math.abs(a.pending_cents)) throw badRequest(a.pending_cents ? 'Ese monto es mayor que lo que falta explicar' : 'Este ajuste ya está explicado');
      const cat = b.category_id ? await findCategory(app.db, u.id, b.category_id) : null;
      if (b.category_id && (!cat || (cat.user_id && cat.user_id !== u.id) || cat.kind !== (a.pending_cents < 0 ? 'gasto' : 'ingreso'))) throw badRequest('Esa categoría no sirve para este movimiento');
      if (b.occurred_at && new Date(b.occurred_at) > new Date(a.created_at)) throw badRequest('La fecha tiene que ser anterior al ajuste');
      reply.code(201);
      return explicarAjuste(app.db, u.id, a, { ...b, occurred_at: b.occurred_at ? new Date(b.occurred_at) : undefined });
    });
    r.delete<{ Params: { id: string } }>('/api/ajustes/:id', async (req) => {
      const u = currentUser(req);
      const a = await findAjuste(app.db, u.id, req.params.id);
      if (!a || a.removed_at) throw notFound('Ajuste no encontrado');
      await borrarAjuste(app.db, u.id, a);
      return { ok: true };
    });

    r.post('/api/cuentas/reordenar', async (req) => {
      const u = currentUser(req);
      const b = parse(z.object({ ids: z.array(uuid).min(1).max(100) }), req.body);
      await reorderAccounts(app.db, u.id, b.ids);
      return { ok: true };
    });
  });
}
