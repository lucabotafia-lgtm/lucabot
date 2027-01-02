// Módulo "onboarding": rutas HTTP del módulo (prefijo /api/onboarding/...) y helpers compartidos con
// routes/onboarding.ts (bienvenida web) y bot/modules/onboarding.ts (pregunta final por chat). Solo este módulo edita este archivo.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  cardsView, effectiveBudgets, monthAggregates, addMonths, mediana, proponerSegunGasto, MESES_HISTORIAL, type PropuestaGasto,
  type Db, type UserRow, type Goal, type Perfil, type Propuesta,
  listCategories, listCommitments, createGoal, getOnboardingExtras, setOnboardingExtras, upsertBudgets, budgetTotalForMonth,
  proponerPresupuesto, categoriasOcultasPorPerfil, perfilByKey, metaByKey, aporteMensualSugerido, todayYmd, monthLastDay, PERFILES, METAS
} from '@lucabot/core';
import { badRequest } from '../errors.js';
import { currentUser, requireAuth } from '../plugins/auth.js';

const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, 'id inválido');
const cents = z.coerce.number().int().min(0);
export const perfilSchema = z.enum(['estudiante', 'familia', 'profesional', 'cero']);
export const presupuestoItemSchema = z.object({ category_id: uuid, limit_cents: cents });
export const metaSchema = z.object({
  kind: z.enum(['viaje', 'casa', 'estudios', 'boda', 'emergencia', 'otra']),
  name: z.string().trim().min(1).max(60).optional(),
  target_cents: z.coerce.number().int().positive(),
  target_month: z.string().regex(/^\d{4}-\d{2}$/)
});
export type MetaInput = z.infer<typeof metaSchema>;

function parse<T>(schema: z.ZodType<T>, data: unknown): T {
  const r = schema.safeParse(data);
  if (!r.success) throw badRequest(r.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '), 'validation');
  return r.data;
}

/** Un BSUID (PE.1653…) no son dígitos: el usuario entró con nombre de usuario de WhatsApp y no conocemos su número. */
export const phoneIsDigits = (phone: string) => /^\d{8,15}$/.test(phone);

/** Pagos fijos al mes: mensual ×1, semanal ×4, único no cuenta. */
export async function pagosFijosMensuales(db: Db, userId: string): Promise<number> {
  const cs = await listCommitments(db, userId);
  return cs.reduce((t, c) => t + (c.frequency === 'mensual' ? c.amount_cents : c.frequency === 'semanal' ? c.amount_cents * 4 : 0), 0);
}

/**
 * Propuesta 50/30/20 del usuario. Los `overrides` sirven cuando la bienvenida aún no guardó nada
 * (perfil, ingreso y pagos fijos vienen de la pantalla); si faltan, salen de la BD.
 */
export async function propuestaParaUsuario(db: Db, user: UserRow, overrides: { profile?: Perfil | null; income_cents?: number | null; fixed_cents?: number | null } = {}): Promise<Propuesta> {
  const extras = await getOnboardingExtras(db, user.id);
  const profile = (overrides.profile ?? extras.profile ?? 'cero') as Perfil;
  const all = await listCategories(db, user.id, 'gasto');
  // si el perfil viene de la pantalla (aún no guardado), aplica sus ocultas encima de las ya guardadas
  const hide = new Set(overrides.profile ? categoriasOcultasPorPerfil(profile, all) : []);
  const cats = all.filter((c) => !hide.has(c.id));
  const income = overrides.income_cents ?? user.monthly_income_cents ?? 0;
  const fixed = overrides.fixed_cents ?? (await pagosFijosMensuales(db, user.id));
  return proponerPresupuesto({ income_cents: income, fixed_cents: fixed, profile, categories: cats });
}

/** Topes según lo que gasta de verdad: lo habitual de sus últimos 6 meses completos, menos 10 %. Null si todavía no tiene un mes con gastos. */
export async function propuestaSegunGasto(db: Db, user: UserRow, now = new Date()): Promise<PropuestaGasto | null> {
  const mes = todayYmd(now, user.timezone).slice(0, 7);
  const meses = Array.from({ length: MESES_HISTORIAL }, (_, i) => addMonths(mes, i - MESES_HISTORIAL));
  const agg = await monthAggregates(db, user, meses);
  const desde = meses.findIndex((m) => (agg.get(m)?.expense_cents ?? 0) > 0); // desde que empezó a anotar
  if (desde < 0) return null;
  const filas = meses.slice(desde).map((m) => agg.get(m)!);
  const [cats, fixed, cards, current] = await Promise.all([listCategories(db, user.id, 'gasto'), pagosFijosMensuales(db, user.id), cardsView(db, user, now), effectiveBudgets(db, user.id, mes)]);
  const income = !user.income_variable && user.monthly_income_cents ? user.monthly_income_cents : mediana(filas.map((f) => f.income_cents)) || (user.monthly_income_cents ?? 0);
  return proponerSegunGasto({ income_cents: income, fixed_cents: fixed, installments_cents: cards.filter((c) => c.account.is_active).reduce((t, c) => t + c.committed_monthly_cents, 0), categories: cats, spent: filas.map((f) => f.by_category), current });
}

/** Guarda el perfil y las categorías globales que oculta. */
export async function guardarPerfil(db: Db, userId: string, profile: Perfil): Promise<string[]> {
  const all = await listCategories(db, userId, 'gasto');
  const prev = await getOnboardingExtras(db, userId);
  const hidden = profile === prev.profile ? prev.hidden_category_ids : categoriasOcultasPorPerfil(profile, all);
  await setOnboardingExtras(db, userId, { profile, hidden_category_ids: hidden });
  return hidden;
}

/** Guarda los topes del usuario para todos los meses (base) y el actual. Devuelve el total guardado. */
export async function guardarPresupuesto(db: Db, user: UserRow, items: { category_id: string; limit_cents: number }[], now = new Date()): Promise<{ month: string; total_cents: number; count: number }> {
  const month = todayYmd(now, user.timezone).slice(0, 7);
  const visible = new Set((await listCategories(db, user.id, 'gasto')).map((c) => c.id));
  const ok = items.filter((i) => visible.has(i.category_id) && i.limit_cents > 0);
  if (!ok.length) throw badRequest('Ninguna categoría de la propuesta es válida');
  // el 50/30/20 rige todos los meses: queda como tope base y también en el mes en curso
  await upsertBudgets(db, user.id, 'base', ok);
  const count = await upsertBudgets(db, user.id, month, ok);
  return { month, total_cents: ok.reduce((t, i) => t + i.limit_cents, 0), count };
}

/** Crea la meta principal con aporte mensual sugerido = monto / meses restantes (redondeado hacia arriba a soles). */
export async function crearMetaPrincipal(db: Db, user: UserRow, m: MetaInput, now = new Date()): Promise<Goal> {
  const def = metaByKey(m.kind)!;
  const month = todayYmd(now, user.timezone).slice(0, 7);
  if (m.target_month < month) throw badRequest('El mes objetivo ya pasó');
  const name = (m.name?.trim() || def.label).slice(0, 60);
  const monthly = aporteMensualSugerido(m.target_cents, month, m.target_month);
  return createGoal(db, user.id, { name, emoji: def.emoji, target_cents: m.target_cents, deadline: monthLastDay(`${m.target_month}-01`), priority: 1, monthly_cents: monthly });
}

export async function register(app: FastifyInstance): Promise<void> {
  app.register(async (r) => {
    r.addHook('preHandler', requireAuth);

    /** Catálogos del módulo (perfiles y tipos de meta) */
    r.get('/api/onboarding/catalogos', async () => ({ perfiles: PERFILES, metas: METAS }));

    /** Propuesta 50/30/20 sin guardar nada. Body opcional: { profile, income_cents, fixed_cents } (bienvenida en curso). */
    r.post('/api/onboarding/propuesta', async (req) => {
      const u = currentUser(req);
      const b = parse(z.object({ profile: perfilSchema.nullable().optional(), income_cents: cents.nullable().optional(), fixed_cents: cents.nullable().optional() }).default({}), req.body ?? {});
      const month = todayYmd(new Date(), u.timezone).slice(0, 7);
      const p = await propuestaParaUsuario(app.db, u, b);
      return { month, has_budget: (await budgetTotalForMonth(app.db, u.id, month)) > 0, propuesta: p, segun_gasto: b.income_cents == null ? await propuestaSegunGasto(app.db, u) : null };
    });

    /** Guarda los topes del mes actual (usuario ya registrado que reabre el paso, o botón del bot). */
    r.post('/api/onboarding/presupuesto', async (req) => {
      const u = currentUser(req);
      const b = parse(z.object({ items: z.array(presupuestoItemSchema).min(1) }), req.body);
      return { ok: true, ...(await guardarPresupuesto(app.db, u, b.items)) };
    });

    /** Crea la meta principal (usuario ya registrado que reabre el paso). */
    r.post('/api/onboarding/meta', async (req) => {
      const u = currentUser(req);
      const b = parse(metaSchema, req.body);
      const g = await crearMetaPrincipal(app.db, u, b);
      return { ok: true, goal: g };
    });

    /** Cambia el perfil (y sus categorías ocultas) de un usuario ya registrado. */
    r.post('/api/onboarding/perfil', async (req) => {
      const u = currentUser(req);
      const b = parse(z.object({ profile: perfilSchema }), req.body);
      const hidden = await guardarPerfil(app.db, u.id, b.profile);
      return { ok: true, profile: b.profile, hidden_category_ids: hidden, perfil: perfilByKey(b.profile) };
    });
  });
}
