import { formatMoney } from '@lucabot/core';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
// Módulo "notificaciones": rutas HTTP de Notificaciones, Configuración, Gamificación y Planes (prefijos /api/notificaciones, /api/configuracion,
// /api/gamificacion, /api/plan) y el planificador de avisos (setInterval cada 60 s). Solo este módulo edita este archivo.
// Los comandos de WhatsApp del módulo van en src/bot/modules/notificaciones.ts; el motor (generadores, despacho) en notificaciones-motor.ts.
//
// LÍNEAS QUE AGREGA EL INTEGRADOR (no se tocan aquí esos archivos):
//  1) apps/api/src/bot/index.ts, arriba:            import { flushPending, onExpenseRegistered } from '../modules/notificaciones.js';
//     en handleInner(), al FINAL del turno (finally, con await): flushPending(userId, this.now()) — después de responder, para no pisar las opciones
//     en insert(), después de `const row = await createTx(...)`:  void onExpenseRegistered(this.d.db, ctx.user, row, this.now()).catch(() => undefined);
//  2) apps/api/src/routes/api.ts, arriba:            import { onExpenseRegistered } from '../modules/notificaciones.js';
//     en POST /api/transactions, después de `const row = await createTx(app.db, u.id, { ...b, source: 'web' });`:
//                                                     void onExpenseRegistered(app.db, u, row).catch(() => undefined);
import {
  type UserRow, type NotificationPrefs, type ChallengeKind, type Plan,
  listNotifications, countUnread, markRead, getPrefs, setPrefs, DEFAULT_PREFS,
  getUserSettings, updateUserSettings, setModulesOff, MODULE_DEFS, isModuleOn, updateUser, findUserById, findCategory,
  listSessions, deleteAllSessions, touchSession, deleteUserCompletely, exportAllRows, txCountBetween,
  createPendingAction, latestPendingAction, deletePendingAction,
  totalPoints, pointsBetween, listPoints, listMedals, listChallenges, createChallenge, setChallengeStatus, leagueFor, LEAGUES, PL_ACTIONS, MEDALS, monthSummary, WEEKEND_MULTIPLIER, pointsFor,
  medalFamilies, netWorthRisingStreak, registeredDaysBetween, registroStreak, listSnapshots, listSuggestions, listDiagnostics, monthTotals, categoryIndex, spentByDayInCategory, dayStart, dayEnd, weekdayOf, addMonths, monthOf, dayOfMonth,
  PLANS, PLAN_NAME, FREE_TX_LIMIT, TRIAL_DAYS, BETA_ABIERTA, BETA_TEXT, effectivePlan, trialActive, can, freeRemaining, FEATURE_MIN_PLAN, type Feature,
  todayYmd, monthInfo, addDays, CURRENCIES, homeOf, hasMoneyData
} from '@lucabot/core';
import { badRequest, notFound, conflict, ApiError } from '../errors.js';
import { currentUser, requireAuth } from '../plugins/auth.js';
import { runSchedulerOnce, flushPendingFor, onExpenseRegistered as motorOnExpense, challengeProgress } from './notificaciones-motor.js';

export { runSchedulerOnce, challengeProgress } from './notificaciones-motor.js';

const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, 'id inválido');

function parse<T>(schema: z.ZodType<T>, data: unknown): T {
  const r = schema.safeParse(data);
  if (!r.success) throw badRequest(r.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '), 'validation');
  return r.data;
}

let appRef: FastifyInstance | null = null;

/** El usuario escribió por WhatsApp: se sueltan los avisos que esperaban ventana. La llama el bot (ver cabecera). */
export async function flushPending(userId: string, now = new Date()): Promise<number> {
  if (!appRef) return 0;
  try { return await flushPendingFor(appRef, userId, now); } catch (e) { appRef.log.warn({ err: (e as Error).message }, 'notificaciones: flushPending falló'); return 0; }
}

/** Gasto registrado (bot o web): alerta 70/90, regla 48 h y +2 PL. Ver cabecera para las líneas de llamada. */
export const onExpenseRegistered = motorOnExpense;

/** Vista pública de las preferencias con su texto (para la pantalla y el bot) */
export const PREF_LABELS: { key: keyof NotificationPrefs; label: string; detail: string }[] = [
  { key: 'cierre_dia', label: 'Cierre del día', detail: 'Cómo cerraste el día, a la hora que elijas' },
  { key: 'cierre_semana', label: 'Cierre de semana', detail: 'Domingo 20:00' },
  { key: 'presupuesto', label: 'Alertas de presupuesto', detail: 'Al 70 % y 90 % (60 % y 80 % si tu ingreso varía)' },
  { key: 'pago_proximo', label: 'Pagos próximos', detail: '1 día antes, 9:00' },
  { key: 'pago_atrasado', label: 'Pagos atrasados', detail: 'Al día siguiente, 9:00' },
  { key: 'meta_aporte', label: 'Metas: recordatorio de aporte', detail: 'Día 2 de cada mes' },
  { key: 'inversiones', label: 'Inversiones', detail: 'Tu día de aporte y, una vez al mes, "¿cuánto vale hoy?"' },
  { key: 'reporte_mensual', label: 'Reporte mensual', detail: 'Día 1, 9:00: "tu reporte está listo"' },
  { key: 'regla_48h', label: 'Regla de 48 h', detail: 'Gasto grande: te sugiero esperar antes de decidir' },
  { key: 'gamificacion', label: 'Rachas, medallas y ligas', detail: 'Récords, medalla del mes y cambios de liga' },
  { key: 'sugerencias', label: 'Tips del Asesor', detail: '"N sugerencias nuevas del coach" (10:00) y seguimiento de lo que aceptaste' },
  { key: 'ingreso_grande', label: 'Avisar ingreso grande', detail: 'Si entra 50 % o más de tu ingreso mensual: ¿algo en mente? simúlalo' },
  { key: 'compartidos', label: 'Gastos de tu pareja en compartidas', detail: '"Brenda registró Mercado S/. 86" (solo en la web)' },
  { key: 'prestamos', label: 'Cobros de préstamos', detail: '3 días antes y el día que te deben pagar' },
  { key: 'tarjeta_corte', label: 'Corte de tarjeta', detail: '3 días antes del corte y "hoy cerró, ¿coincide?"' },
  { key: 'sueldo', label: 'Sueldo que no llegó', detail: 'El día siguiente a tu día de pago, si no veo el ingreso' },
  { key: 'por_clasificar', label: 'Por clasificar', detail: 'Domingo 11:00: "tienes N por clasificar"' }
];

export async function register(app: FastifyInstance): Promise<void> {
  appRef = app;
  const authed = async (req: Parameters<typeof requireAuth>[0], reply: Parameters<typeof requireAuth>[1]) => {
    await requireAuth(req, reply);
    if (req.sessionId) void touchSession(app.db, req.sessionId, (req.headers['user-agent'] ?? '').slice(0, 200) || null, req.ip ?? null).catch(() => undefined);
  };

  // ================= NOTIFICACIONES =================
  app.get('/api/notificaciones', { preHandler: authed }, async (req) => {
    const u = currentUser(req);
    const q = parse(z.object({ unread: z.enum(['1', '0']).optional(), kind: z.string().max(30).optional(), limit: z.coerce.number().int().min(1).max(200).optional() }), req.query);
    const [items, unread] = await Promise.all([listNotifications(app.db, u.id, { unread: q.unread === '1', kind: q.kind, limit: q.limit }), countUnread(app.db, u.id)]);
    return { items: items.map(notifView), unread };
  });
  app.get('/api/notificaciones/badge', { preHandler: authed }, async (req) => ({ unread: await countUnread(app.db, currentUser(req).id) }));
  app.post('/api/notificaciones/leer', { preHandler: authed }, async (req) => {
    const b = parse(z.object({ id: uuid.optional() }), req.body ?? {});
    return { ok: true, marked: await markRead(app.db, currentUser(req).id, b.id) };
  });
  app.get('/api/notificaciones/preferencias', { preHandler: authed }, async (req) => ({ prefs: await getPrefs(app.db, currentUser(req).id), labels: PREF_LABELS, defaults: DEFAULT_PREFS }));
  const prefsBody = z.object({
    cierre_dia: z.boolean().optional(), cierre_dia_hora: z.number().int().min(18).max(23).optional(), cierre_semana: z.boolean().optional(), presupuesto: z.boolean().optional(),
    pago_proximo: z.boolean().optional(), pago_atrasado: z.boolean().optional(), meta_aporte: z.boolean().optional(), inversiones: z.boolean().optional(), reporte_mensual: z.boolean().optional(),
    regla_48h: z.boolean().optional(), regla_48h_pct: z.number().int().min(10).max(100).optional(), gamificacion: z.boolean().optional(),
    sugerencias: z.boolean().optional(), ingreso_grande: z.boolean().optional(), compartidos: z.boolean().optional(), prestamos: z.boolean().optional(),
    tarjeta_corte: z.boolean().optional(), sueldo: z.boolean().optional(), por_clasificar: z.boolean().optional()
  });
  app.put('/api/notificaciones/preferencias', { preHandler: authed }, async (req) => {
    const u = currentUser(req);
    const b = parse(prefsBody, req.body);
    // el cierre del día también vive en users.day_close_hour (lo usa el resto del sistema)
    if (b.cierre_dia_hora) await app.db.query('update users set day_close_hour = $2 where id = $1', [u.id, b.cierre_dia_hora]);
    return { prefs: await setPrefs(app.db, u.id, b) };
  });
  // Solo para operar el planificador a mano (pruebas y soporte); no es parte de la UI
  app.post('/api/notificaciones/correr', { preHandler: authed }, async () => {
    if (app.env.isProd) throw new ApiError(403, 'forbidden', 'Solo fuera de producción');
    return runSchedulerOnce(app);
  });

  // ================= CONFIGURACIÓN =================
  app.get('/api/configuracion', { preHandler: authed }, async (req) => {
    const u = currentUser(req);
    const s = await getUserSettings(app.db, u.id);
    return { user: { ...perfilView(u, s), currency_locked: await hasMoneyData(app.db, u.id) }, currencies: CURRENCIES.map(({ words: _w, ...c }) => ({ ...c, symbol: c.code === 'PEN' ? 'S/.\u00a0' : c.symbol })), settings: s, modules: modulesView(s.modules_off), plan: await planView(u, s) };
  });
  app.patch('/api/configuracion', { preHandler: authed }, async (req) => {
    const u = currentUser(req);
    const b = parse(z.object({
      name: z.string().trim().min(2).max(40).optional(), email: z.string().trim().email().max(120).nullable().optional(), contact_phone: z.string().trim().max(20).nullable().optional(),
      timezone: z.string().max(60).optional(), font_size: z.enum(['normal', 'grande']).optional(), income_variable: z.boolean().optional(),
      monthly_income_cents: z.number().int().min(0).max(1_000_000_000).nullable().optional(), pay_day: z.number().int().min(1).max(31).nullable().optional(),
      currency: z.enum(CURRENCIES.map((c) => c.code) as [string, ...string[]]).optional(), fx_usd: z.number().positive().max(1_000_000).nullable().optional()
    }), req.body);
    if (b.currency && b.currency !== u.currency) {
      if (await hasMoneyData(app.db, u.id)) throw conflict('Ya tienes movimientos o saldos anotados. La moneda principal se elige antes de empezar, porque cambiarla no convierte lo que ya registraste.');
      if (b.fx_usd === undefined) b.fx_usd = null; // el cambio anterior era de otra moneda
    }
    if (b.timezone) { try { new Intl.DateTimeFormat('es-PE', { timeZone: b.timezone }); } catch { throw badRequest('Zona horaria no válida'); } }
    await updateUser(app.db, u.id, { name: b.name, email: b.email, timezone: b.timezone, income_variable: b.income_variable, monthly_income_cents: b.monthly_income_cents, pay_day: b.pay_day, currency: b.currency, fx_usd: b.fx_usd });
    const s = await updateUserSettings(app.db, u.id, { contact_phone: b.contact_phone, font_size: b.font_size });
    const fresh = (await findUserById(app.db, u.id))!;
    return { user: perfilView(fresh, s), settings: s };
  });
  app.get('/api/configuracion/modulos', { preHandler: authed }, async (req) => modulesView((await getUserSettings(app.db, currentUser(req).id)).modules_off));
  app.put('/api/configuracion/modulos', { preHandler: authed }, async (req) => {
    const b = parse(z.object({ off: z.array(z.string().max(30)).max(30) }), req.body);
    const valid = new Set(MODULE_DEFS.map((m) => m.key));
    return modulesView(await setModulesOff(app.db, currentUser(req).id, b.off.filter((k) => valid.has(k))));
  });
  app.get('/api/configuracion/sesiones', { preHandler: authed }, async (req) => ({ items: await listSessions(app.db, currentUser(req).id, req.sessionId) }));
  app.post('/api/configuracion/sesiones/cerrar-todas', { preHandler: authed }, async (req) => {
    const b = parse(z.object({ keep_current: z.boolean().default(true) }), req.body ?? {});
    const n = await deleteAllSessions(app.db, currentUser(req).id, b.keep_current ? req.sessionId : null);
    return { ok: true, closed: n };
  });
  app.get('/api/configuracion/exportar', { preHandler: authed }, async (req, reply) => {
    const u = currentUser(req);
    const rows = await exportAllRows(app.db, u.id);
    const cols = ['fecha', 'tipo', 'monto', 'moneda', 'monto_soles', 'cuenta', 'cuenta_destino', 'categoria', 'descripcion', 'pagado_a', 'nota', 'estado', 'origen', 'persona'];
    const esc = (v: unknown) => { const s = v == null ? '' : String(v); return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    for (const r of rows as Record<string, unknown>[]) if (r.moneda === 'PEN') r.moneda = u.currency;
    const cab = u.currency === 'PEN' ? cols : cols.map((c) => (c === 'monto_soles' ? `monto_${u.currency.toLowerCase()}` : c));
    const csv = ['\uFEFF' + cab.join(','), ...rows.map((r) => cols.map((c) => esc(r[c])).join(','))].join('\n');
    reply.header('Content-Type', 'text/csv; charset=utf-8').header('Content-Disposition', `attachment; filename="lucabot-movimientos-${todayYmd(new Date(), u.timezone)}.csv"`);
    return csv;
  });
  // Borrar mi cuenta en dos pasos: 1) pide el código (se manda por WhatsApp) 2) código + palabra BORRAR
  app.post('/api/configuracion/borrar-cuenta', { preHandler: authed }, async (req) => {
    const u = currentUser(req);
    const b = parse(z.object({ step: z.enum(['pedir', 'confirmar']), code: z.string().max(10).optional(), confirm: z.string().max(10).optional() }), req.body ?? {});
    if (b.step === 'pedir') {
      const code = String(Math.floor(100000 + Math.random() * 900000));
      await createPendingAction(app.db, u.id, 'borrar_cuenta', { code }, 15);
      await app.bot.send(u.phone, u.id, { text: `⚠️ Pediste *borrar tu cuenta de LucaBot*. Tu código es *${code}* (vale 15 minutos). Si no fuiste tú, ignora este mensaje: nada se borra sin el código.` });
      return { ok: true, sent_to: `WhatsApp ${u.phone.slice(0, 4)}…${u.phone.slice(-3)}`, ...(app.env.devLogin ? { code } : {}) };
    }
    const pa = await latestPendingAction<{ code: string }>(app.db, u.id, 'borrar_cuenta');
    if (!pa) throw conflict('El código venció. Pide uno nuevo.');
    if ((b.confirm ?? '').trim().toUpperCase() !== 'BORRAR') throw badRequest('Escribe BORRAR para confirmar');
    if ((b.code ?? '').trim() !== pa.payload.code) throw badRequest('El código no coincide');
    await deletePendingAction(app.db, u.id, pa.id);
    await app.bot.send(u.phone, u.id, { text: 'Listo. Borré tu cuenta y todos tus datos de LucaBot. Gracias por probarlo; si vuelves, empezamos de cero. 👋' }).catch(() => undefined);
    await deleteUserCompletely(app.db, u.id);
    return { ok: true, deleted: true };
  });

  // ================= GAMIFICACIÓN =================
  app.get('/api/gamificacion', { preHandler: authed }, async (req) => {
    const u = currentUser(req);
    const now = new Date();
    const today = todayYmd(now, u.timezone);
    const info = monthInfo(now, u.timezone);
    const yearAgo = dayStart(`${addMonths(info.month, -12)}-01`, u.timezone);
    const [points, s, settings, medals, challenges, ledger, regDays, snaps, sugs, diags, totals] = await Promise.all([
      totalPoints(app.db, u.id), monthSummary(app.db, u, now), getUserSettings(app.db, u.id), listMedals(app.db, u.id), listChallenges(app.db, u.id), listPoints(app.db, u.id, 15),
      registeredDaysBetween(app.db, u.id, u.timezone, yearAgo, dayEnd(today, u.timezone)), listSnapshots(app.db, u.id, 24), listSuggestions(app.db, u.id, 200), listDiagnostics(app.db, u.id, 50),
      monthTotals(app.db, u.id, u.timezone, { from: yearAgo, to: dayEnd(today, u.timezone) }, [])
    ]);
    // misiones de hoy (+5 registrar, +10 verde, +15 cero delivery; sábado y domingo ×1.5)
    const finde = weekdayOf(today) === 0 || weekdayOf(today) === 6;
    const regHoy = regDays.includes(today);
    const delivery = s.idx.byName('Delivery', 'gasto');
    const dv = delivery ? await spentByDayInCategory(app.db, u.id, u.timezone, delivery.id, dayStart(today, u.timezone), dayEnd(today, u.timezone)) : new Map<string, number>();
    const missions = [
      { key: 'registro', label: 'Registra tus gastos del día', points: pointsFor('registro', finde), done: regHoy },
      { key: 'dia_verde', label: 'Mantente en verde', points: pointsFor('dia_verde', finde), done: s.today.goal_cents > 0 && s.today.color === 'verde', pending: !s.today.has_goal ? 'sin presupuesto' : undefined },
      ...(delivery ? [{ key: 'cero_delivery', label: 'Cero delivery hoy', points: pointsFor('cero_delivery', finde), done: regHoy && !(dv.get(today) ?? 0) }] : [])
    ];
    // racha de registro (hoy o ayer hacia atrás) y récord dentro del último año
    const regStreak = registroStreak(regDays, today, addDays);
    let regRecord = 0, run = 0, prevDay: string | null = null;
    for (const d of regDays) { run = prevDay && addDays(prevDay, 1) === d ? run + 1 : 1; regRecord = Math.max(regRecord, run); prevDay = d; }
    // 24 medallas por logro
    const savingMonths = totals.filter((t) => t.income_cents > 0 && t.saving_cents / t.income_cents >= 0.2).length;
    const budgetMonths = medals.filter((m) => (m.detail as { budget_ok?: boolean }).budget_ok && Number((m.detail as { green_pct?: number }).green_pct ?? 0) >= 40).length;
    const aprendizaje = challenges.filter((c) => c.status === 'cumplido').length + sugs.filter((x) => x.status === 'aplicada').length + diags.length;
    const logros = medalFamilies({ ahorro: savingMonths, presupuesto: budgetMonths, racha_presupuesto: Math.max(settings.streak_record, s.streak_days), racha_registro: Math.max(regRecord, regStreak), aprendizaje, patrimonio: netWorthRisingStreak(snaps) });
    const monthPoints = await pointsBetween(app.db, u.id, info.start, info.end); // la lista trae solo los últimos 15
    const retos = [] as unknown[];
    for (const ch of challenges) {
      const p = ch.status === 'en_curso' ? await challengeProgress(app.db, u, ch, today, now) : null;
      retos.push({ ...ch, progress: p });
    }
    const green = s.day_colors.filter((c) => c === 'verde').length;
    const budget_ok = s.budget_total_cents === 0 || s.expense_cents <= s.budget_total_cents;
    return {
      points, month_points: monthPoints, league: leagueFor(points), leagues: LEAGUES, actions: PL_ACTIONS,
      streak: { current: s.streak_days, record: Math.max(settings.streak_record, s.streak_days), record_at: settings.streak_record_at },
      registro_streak: { current: regStreak, record: Math.max(regRecord, regStreak) },
      missions, weekend: finde, weekend_multiplier: WEEKEND_MULTIPLIER, logros,
      month: { month: info.month, day: info.day, days_in_month: info.days_in_month, green_days: green, green_pct: info.day ? Math.round((green / info.day) * 100) : 0, budget_ok, day_colors: s.day_colors },
      medals: medals.map((m) => ({ ...m, ...MEDALS[m.medal as keyof typeof MEDALS] })), medal_defs: MEDALS,
      challenges: retos, ledger
    };
  });
  // Mapa de rachas de 12 meses: color de cada día (presupuesto) y si hubo registro
  app.get('/api/gamificacion/rachas', { preHandler: authed }, async (req) => {
    const u = currentUser(req);
    const now = new Date(); const today = todayYmd(now, u.timezone);
    const info = monthInfo(now, u.timezone);
    const months: string[] = []; for (let i = 11; i >= 0; i--) months.push(addMonths(info.month, -i));
    const from = dayStart(`${months[0]}-01`, u.timezone);
    const reg = new Set(await registeredDaysBetween(app.db, u.id, u.timezone, from, dayEnd(today, u.timezone)));
    const out: { month: string; days: { d: string; color: 'verde' | 'amarillo' | 'rojo' | null; reg: boolean }[] }[] = [];
    let greens = 0, total = 0;
    for (const m of months) {
      const ms = await monthSummary(app.db, u, now, m);
      const days = Array.from({ length: ms.day_colors.length || Math.max(ms.info.day, m < info.month ? ms.info.days_in_month : 0) }, (_, i) => { const c = ms.day_colors[i] ?? null; const d = `${m}-${String(i + 1).padStart(2, '0')}`; const past = d <= today; if (past && c) { total++; if (c === 'verde') greens++; } return { d, color: past ? c : null, reg: reg.has(d) }; });
      out.push({ month: m, days });
    }
    const s = await getUserSettings(app.db, u.id);
    return { months: out, greens, total, green_pct: total ? Math.round((greens / total) * 100) : 0, record: s.streak_record, registered_days: reg.size };
  });
  app.post('/api/gamificacion/retos', { preHandler: authed }, async (req, reply) => {
    const u = currentUser(req);
    const b = parse(z.object({ kind: z.enum(['sin_categoria', 'dias_verdes', 'tope_diario']), category_id: uuid.nullable().optional(), target_days: z.number().int().min(3).max(31).default(7), limit_cents: z.number().int().min(0).nullable().optional(), name: z.string().max(60).optional() }), req.body);
    const kind = b.kind as ChallengeKind;
    let catName = '';
    if (kind !== 'dias_verdes') {
      if (!b.category_id) throw badRequest('Elige una categoría para el reto');
      const cat = await findCategory(app.db, u.id, b.category_id);
      if (!cat) throw badRequest('La categoría no existe');
      catName = cat.name;
      if (kind === 'tope_diario' && !b.limit_cents) throw badRequest('Indica el tope diario (limit_cents)');
    }
    const active = await listChallenges(app.db, u.id, 'en_curso');
    if (active.length >= 3) throw conflict('Ya tienes 3 retos en curso. Termina o abandona uno primero.');
    const today = todayYmd(new Date(), u.timezone);
    const name = b.name?.trim() || (kind === 'dias_verdes' ? `${b.target_days} días en verde` : kind === 'sin_categoria' ? `${b.target_days} días sin ${catName}` : `${catName} máximo ${formatMoney(Math.round((b.limit_cents ?? 0)))} al día por ${b.target_days} días`);
    const ch = await createChallenge(app.db, u.id, { name, kind, category_id: kind === 'dias_verdes' ? null : b.category_id, target_days: b.target_days, limit_cents: b.limit_cents ?? null, start_date: today, end_date: addDays(today, b.target_days - 1), points: 20 });
    reply.code(201);
    return { ...ch, progress: { done: 0, target: ch.target_days, failed: false, days_left: b.target_days - 1 } };
  });
  app.post<{ Params: { id: string } }>('/api/gamificacion/retos/:id/abandonar', { preHandler: authed }, async (req) => {
    const ch = await setChallengeStatus(app.db, currentUser(req).id, req.params.id, 'abandonado');
    if (!ch) throw notFound('Reto no encontrado');
    return ch;
  });

  // ================= PLANES =================
  app.get('/api/plan', { preHandler: authed }, async (req) => {
    const u = currentUser(req);
    return planView(u, await getUserSettings(app.db, u.id));
  });
  app.post('/api/plan/probar', { preHandler: authed }, async (req) => {
    const u = currentUser(req);
    const s = await getUserSettings(app.db, u.id);
    if (s.plan !== 'free') throw conflict(`Ya estás en ${PLAN_NAME[s.plan]}`);
    if (s.plan_trial_until) throw conflict('La prueba gratis ya se usó en esta cuenta');
    const until = new Date(Date.now() + TRIAL_DAYS * 86400_000);
    const s2 = await updateUserSettings(app.db, u.id, { plan: 'pro', plan_trial_until: until });
    return planView(u, s2);
  });
  // Sin pagos todavía: solo se permite volver a Free (bajar). Subir a Pro/Ultra llegará con el cobro.
  app.post('/api/plan/cambiar', { preHandler: authed }, async (req) => {
    const u = currentUser(req);
    const b = parse(z.object({ plan: z.enum(['free', 'pro', 'ultra']) }), req.body);
    if (b.plan !== 'free') throw new ApiError(402, 'pago_pendiente', 'Los pagos llegan pronto. Por ahora puedes probar Pro 7 días gratis.');
    return planView(u, await updateUserSettings(app.db, u.id, { plan: 'free' as Plan }));
  });

  // ---------- planificador (60 s) ----------
  if (app.env.NODE_ENV !== 'test' && process.env.NOTIF_SCHEDULER !== '0') {
    let running = false;
    const t = setInterval(() => {
      if (running) return;
      running = true;
      runSchedulerOnce(app).then((r) => { if (r.generated || r.sent || r.waiting) app.log.info(r, 'notificaciones: pasada'); }).catch((e) => app.log.warn({ err: (e as Error).message }, 'notificaciones: falló la pasada')).finally(() => { running = false; });
    }, 60_000);
    t.unref();
    app.addHook('onClose', async () => clearInterval(t));
  }

  // ---------- vistas ----------
  async function planView(u: UserRow, s: Awaited<ReturnType<typeof getUserSettings>>) {
    const pu = { plan: s.plan, plan_trial_until: s.plan_trial_until };
    const info = monthInfo(new Date(), u.timezone);
    const used = await txCountBetween(app.db, u.id, info.start, info.end);
    const features = Object.fromEntries((Object.keys(FEATURE_MIN_PLAN) as Feature[]).map((f) => [f, can(pu, f)]));
    return {
      plan: s.plan, effective: effectivePlan(pu), name: PLAN_NAME[effectivePlan(pu)], trial_until: s.plan_trial_until, trial_active: trialActive(pu), trial_used: !!s.plan_trial_until,
      plans: PLANS, free_limit: FREE_TX_LIMIT, used_tx: used, remaining_tx: freeRemaining(pu, used), features,
      beta: BETA_ABIERTA, beta_text: BETA_TEXT
    };
  }
}

function notifView(n: { id: string; kind: string; payload: unknown; due_at: string; read_at: string | null; status: string; channel: string }) {
  return { id: n.id, kind: n.kind, payload: n.payload, at: n.due_at, read: !!n.read_at, status: n.status, channel: n.channel };
}

function perfilView(u: UserRow, s: { contact_phone: string | null; font_size: string }) {
  return { id: u.id, name: u.name, phone: u.phone, email: u.email, contact_phone: s.contact_phone, timezone: u.timezone, currency: u.currency, fx_usd: homeOf(u).fx, income_variable: u.income_variable, monthly_income_cents: u.monthly_income_cents, pay_day: u.pay_day, day_close_hour: u.day_close_hour, font_size: s.font_size, created_at: u.created_at };
}

function modulesView(off: string[]) {
  return { off, items: MODULE_DEFS.map((m) => ({ ...m, on: isModuleOn({ modules_off: off }, m.key) })) };
}
