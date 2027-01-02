// Ronda 3 · Bienvenida web: GET /api/onboarding (estado y catálogo) · POST /api/onboarding (guarda todo, cierra el registro y avisa por WhatsApp)
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { setCuentasModo, listAccounts, createAccount, updateAccount, createCommitment, listCommitments, updateUser, findUserById, monthSummary, formatMoney, toUser, listCategories, getOnboardingExtras, setOnboardingExtras, budgetTotalForMonth, todayYmd, perfilesPara, METAS, listGoals } from '@lucabot/core';
import { badRequest } from '../errors.js';
import { currentUser, requireAuth } from '../plugins/auth.js';
import { bancos, bankByKey, ONBOARDING_KIND, pendingOnboarding } from '../bot/onboarding.js';
import { deletePendingAction } from '@lucabot/core';
import { norm } from '../bot/rules-parser.js';
import { perfilSchema, presupuestoItemSchema, metaSchema, phoneIsDigits, guardarPerfil, guardarPresupuesto, crearMetaPrincipal } from '../modules/onboarding.js';

const S = (c: number) => formatMoney(c, { compact: true });
const EMOJI_BY_NAME: [RegExp, string][] = [[/alquiler|renta|departamento|casa/i, '🏠'], [/luz|agua|gas|internet|cable|claro|movistar|entel|bitel/i, '💡'], [/netflix|spotify|disney|hbo|prime|youtube|suscrip/i, '📺'], [/cuota|prestamo|préstamo|auto|carro|moto/i, '🚗'], [/tarjeta|visa|mastercard/i, '💳'], [/colegio|universidad|pension|pensión|estudio/i, '🎓'], [/seguro|eps|salud/i, '🩺'], [/gym|gimnasio/i, '🏋️']];
const emojiFor = (name: string) => EMOJI_BY_NAME.find(([re]) => re.test(name))?.[1] ?? '📌';

const body = z.object({
  name: z.string().trim().min(2).max(40),
  income_variable: z.boolean(),
  monthly_income_cents: z.coerce.number().int().min(0).nullable().optional(),
  pay_day: z.coerce.number().int().min(1).max(31).nullable().optional(),
  accounts: z.array(z.object({
    key: z.string().optional(),                       // clave del catálogo (yape, bcp…) o
    name: z.string().trim().min(1).max(60).optional(), // nombre libre
    type: z.enum(['efectivo', 'billetera', 'debito', 'credito', 'ahorro', 'inversion']).optional(),
    balance_cents: z.coerce.number().int().default(0)
  })).min(1, 'Necesitas al menos una cuenta'),
  commitments: z.array(z.object({ name: z.string().trim().min(1).max(60), amount_cents: z.coerce.number().int().positive(), due_day: z.coerce.number().int().min(1).max(31) })).default([]),
  email: z.string().trim().email().max(120).nullable().optional(),
  // Ronda final (módulo onboarding): perfil, celular de contacto (solo BSUID), presupuesto 50/30/20 y meta principal
  cuentas_modo: z.enum(['practico', 'detallado']).optional(),
  profile: perfilSchema.nullable().optional(),
  contact_phone: z.string().trim().regex(/^\d{8,15}$/, 'Celular inválido: solo dígitos, con código de país (519…)').nullable().optional(),
  budget: z.object({ items: z.array(presupuestoItemSchema).min(1) }).nullable().optional(),
  goal: metaSchema.nullable().optional()
});
export type OnboardingBody = z.infer<typeof body>;

export async function onboardingRoutes(app: FastifyInstance) {
  app.addHook('preHandler', requireAuth);

  app.get('/api/onboarding', async (req) => {
    const u = currentUser(req);
    const accounts = await listAccounts(app.db, u.id);
    const pending = await pendingOnboarding(app.db, u.id);
    const extras = await getOnboardingExtras(app.db, u.id);
    const month = todayYmd(new Date(), u.timezone).slice(0, 7);
    const [cats, budgetTotal, goals] = await Promise.all([listCategories(app.db, u.id, 'gasto'), budgetTotalForMonth(app.db, u.id, month), listGoals(app.db, u.id)]);
    return {
      user: { ...toUser(u), monthly_income_cents: u.monthly_income_cents, pay_day: u.pay_day, email: u.email, onboarded_at: u.onboarded_at, profile: extras.profile, contact_phone: extras.contact_phone },
      pending: !!pending || (!u.onboarded_at && accounts.length === 0),
      accounts: accounts.map((a) => ({ id: a.id, name: a.name, type: a.type, kind: a.kind, balance_cents: a.balance_cents })),
      catalog: bancos().map((b) => ({ key: b.key, ...b.make() })),
      // Ronda final: perfiles, tipos de meta, categorías de gasto visibles (para la propuesta 50/30/20) y si pide celular
      perfiles: perfilesPara(u.currency), metas: METAS,
      categories: cats.filter((c) => !c.parent_id).map((c) => ({ id: c.id, name: c.name, emoji: c.emoji, nature: c.nature, is_fixed: c.is_fixed, user_id: c.user_id, parent_id: c.parent_id })),
      ask_phone: !phoneIsDigits(u.phone),
      month, has_budget: budgetTotal > 0, has_goal: goals.length > 0
    };
  });

  app.post('/api/onboarding', async (req) => {
    const u = currentUser(req);
    const p = body.safeParse(req.body);
    if (!p.success) throw badRequest(p.error.issues[0]?.message ?? 'Datos incompletos');
    const d = p.data;
    const name = d.name.split(/\s+/).map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join(' ');
    await updateUser(app.db, u.id, {
      name, income_variable: d.income_variable,
      monthly_income_cents: d.monthly_income_cents ?? null, pay_day: d.pay_day ?? null,
      email: d.email ?? null, onboarded_at: new Date().toISOString()
    });
    // perfil (oculta categorías globales que no aplican) y celular de contacto (solo si entró por BSUID)
    if (d.cuentas_modo) await setCuentasModo(app.db, u.id, d.cuentas_modo);
    if (d.profile) await guardarPerfil(app.db, u.id, d.profile);
    if (d.contact_phone !== undefined && !phoneIsDigits(u.phone)) await setOnboardingExtras(app.db, u.id, { contact_phone: d.contact_phone });
    // cuentas: crea las nuevas, ajusta el saldo de las que ya existían con el mismo nombre
    const existing = await listAccounts(app.db, u.id);
    let order = existing.length;
    for (const a of d.accounts) {
      const def = a.key ? bankByKey(a.key)?.make() : null;
      const nm = def?.name ?? a.name;
      if (!nm) continue;
      const type = def?.type ?? a.type ?? 'debito';
      const kind = type === 'ahorro' || type === 'inversion' ? 'guardar' : 'gastar';
      const prev = existing.find((x) => norm(x.name) === norm(nm));
      if (prev) await updateAccount(app.db, u.id, prev.id, { opening_balance_cents: prev.opening_balance_cents + (a.balance_cents - prev.balance_cents) });
      else await createAccount(app.db, u.id, { name: nm, bank: def?.bank ?? null, type, kind, opening_balance_cents: a.balance_cents, sort_order: order++ });
    }
    // pagos fijos (no duplica por nombre)
    const accounts = await listAccounts(app.db, u.id);
    const from = accounts.find((x) => x.kind === 'gastar' && x.type === 'debito') ?? accounts.find((x) => x.kind === 'gastar') ?? null;
    const have = new Set((await listCommitments(app.db, u.id)).map((c) => norm(c.name)));
    for (const c of d.commitments) {
      if (have.has(norm(c.name))) continue;
      await createCommitment(app.db, u.id, { name: c.name, emoji: emojiFor(c.name), amount_cents: c.amount_cents, frequency: 'mensual', due_day: c.due_day, account_id: from?.id ?? null });
    }
    // cierra el onboarding por chat si estaba pendiente
    const pend = await pendingOnboarding(app.db, u.id);
    if (pend) await deletePendingAction(app.db, u.id, pend.id);
    const fresh = (await findUserById(app.db, u.id))!;
    // presupuesto 50/30/20 del mes y meta principal (opcionales)
    const budget = d.budget ? await guardarPresupuesto(app.db, fresh, d.budget.items) : null;
    const goal = d.goal ? await crearMetaPrincipal(app.db, fresh, d.goal) : null;
    const s = await monthSummary(app.db, fresh, new Date());
    const summary = {
      disponible_cents: s.money.disponible_cents, ahorrado_cents: s.money.ahorrado_cents, commitments_pending_cents: s.commitments_pending_cents, expected_income_cents: s.expected_income_cents, libre_cents: s.libre_cents, libre_per_day_cents: s.libre_per_day_cents, days_left: s.info.days_left,
      budget_total_cents: budget?.total_cents ?? 0,
      goal: goal ? { id: goal.id, name: goal.name, emoji: goal.emoji, target_cents: goal.target_cents, monthly_cents: goal.monthly_cents, deadline: goal.deadline } : null
    };
    // aviso por WhatsApp (no bloquea la respuesta)
    const text = [
      `🎉 *Listo, ${fresh.name}, quedaste configurado desde la web*`,
      `💵 Disponible: *${S(summary.disponible_cents)}*` + (summary.ahorrado_cents ? ` · 💎 Ahorrado ${S(summary.ahorrado_cents)}` : ''),
      summary.commitments_pending_cents ? `📌 Compromisos pendientes del mes: ${S(summary.commitments_pending_cents)}` : '',
      `✅ *Libre para gastar: ${S(summary.libre_cents)}* · ${S(summary.libre_per_day_cents)} por día (${summary.days_left} días)`,
      budget ? `🎯 Presupuesto del mes: ${S(budget.total_cents)} en ${budget.count} categorías (regla 50/30/20). Lo ves en la web › Presupuestos.` : '',
      goal ? `${goal.emoji} Meta ${goal.name}: ${S(goal.target_cents)} · ${S(goal.monthly_cents)} al mes` : '',
      '',
      'Desde ahora escríbeme tus gastos aquí: *café 12 con yape*. También /saldo, /dia y /web.'
    ].filter((l) => l !== '').join('\n');
    const job = app.bot.send(fresh.phone, fresh.id, { text, buttons: [{ id: 'q:saldo', title: 'Ver mi plata' }, { id: 'q:menu', title: 'Menú' }] }).catch((e: Error) => app.log.warn({ err: e.message }, 'no se pudo avisar por WhatsApp'));
    app.inflight.add(job); job.finally(() => app.inflight.delete(job));
    return { ok: true, user: toUser(fresh), summary };
  });
}

export { ONBOARDING_KIND };
