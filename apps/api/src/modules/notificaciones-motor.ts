// Motor de notificaciones: generadores (cierre del día, cierre de semana, pagos, presupuesto, reporte mensual, metas, regla 48 h),
// gamificación ligada (puntos, racha, medallas, retos) y el despacho por WhatsApp respetando la ventana de 24 h de Meta.
// Lo usa modules/notificaciones.ts (planificador cada 60 s) y lo exporta para el bot y para POST /api/transactions.
import type { FastifyInstance } from 'fastify';
import {
  type Db, type UserRow, type TxRow, type Tx, type Color, type MonthSummary, type NotificationPrefs, type NotificationRow, type NotificationPayload, type ChallengeRow,
  listUsers, findUserById, monthSummary, commitmentOccurrences, resolveCommitmentAmount, aggregateByDay, classifyAgg,
  enqueueNotification, notificationExists, allPrefs, getPrefs, claimDue, pendingForUser, setNotificationStatus, expireStale, withinWindow,
  addPoints, PL_BY_KIND, getUserSettings, updateUserSettings, upsertMedal, medalFor, MEDALS, listChallenges, setChallengeStatus, spentByDayInCategory, registeredDays,
  todayYmd, atTime, dayStart, dayEnd, addDays, addMonths, weekdayOf, weekMonday, dayLabel, dayLongLabel, monthLabel, monthInfo, dayOfMonth, monthOf, formatMoney, color, colorEmoji, withTransaction
} from '@lucabot/core';

const S = (c: number) => formatMoney(c, { compact: true });
const N = (c: number) => formatMoney(c, { compact: true }).replace('S/. ', '');
const dots = (cs: (Color | null)[]) => cs.map((c) => (c ? colorEmoji(c) : '⚪')).join('');

export const WINDOW_HOURS = 24;       // ventana de mensajes libres de Meta
export const STALE_HOURS = 48;        // un aviso que espera ventana más de esto se cancela
export const MAX_FLUSH = 3;           // avisos que se sueltan de golpe cuando el usuario escribe

// ---------- generación ----------

interface Gen { db: Db; user: UserRow; prefs: NotificationPrefs; now: Date; tz: string; today: string }

/** Genera los avisos que ya tocan para todos los usuarios (idempotente por dedupe_key) */
export async function generateAll(db: Db, now = new Date(), log?: { warn: (o: unknown, m?: string) => void }): Promise<number> {
  const [users, prefsMap] = await Promise.all([listUsers(db), allPrefs(db)]);
  let n = 0;
  for (const user of users) {
    const prefs = prefsMap.get(user.id) ?? (await getPrefs(db, user.id));
    try {
      n += await generateForUser({ db, user, prefs, now, tz: user.timezone, today: todayYmd(now, user.timezone) });
    } catch (e) {
      log?.warn({ err: (e as Error).message, user: user.id }, 'notificaciones: falló la generación para un usuario');
    }
  }
  return n;
}

export async function generateForUser(g: Gen): Promise<number> {
  let n = 0;
  if (await cierreDia(g)) n++;
  if (await cierreSemana(g)) n++;
  if (await pagosProximos(g)) n++;
  if (await pagosAtrasados(g)) n++;
  if (await reporteMensual(g)) n++;
  if (await metaAporte(g)) n++;
  return n;
}

/** ¿Estamos dentro del tramo [hora:00 de hoy, fin del día)? Así un aviso perdido se genera igual más tarde el mismo día, nunca al día siguiente. */
function slotOpen(g: Gen, hour: number): boolean {
  const due = atTime(g.today, `${String(hour).padStart(2, '0')}:00`, g.tz);
  return g.now.getTime() >= due.getTime() && g.now.getTime() < dayEnd(g.today, g.tz).getTime();
}
const dueAt = (g: Gen, hour: number) => atTime(g.today, `${String(hour).padStart(2, '0')}:00`, g.tz);

// D1.1 · cierre del día a la hora del usuario (21:00 por defecto); el día cuenta hasta las 23:59:59
async function cierreDia(g: Gen): Promise<boolean> {
  if (!g.prefs.cierre_dia) return false;
  const hour = Math.min(23, Math.max(18, g.prefs.cierre_dia_hora || g.user.day_close_hour || 21));
  if (!slotOpen(g, hour)) return false;
  const key = `cierre_dia:${g.user.id}:${g.today}`;
  if (await notificationExists(g.db, key)) return false;
  const s = await monthSummary(g.db, g.user, g.now);
  const t = s.today;
  const week = weekDots(s);
  const lines: string[] = [`🌙 *Cierre de hoy · ${dayLongLabel(g.today)}*`];
  let title: string;
  if (t.goal_cents <= 0) {
    title = `Hoy gastaste ${S(t.spent_cents)}`;
    lines.push(`${title}. Aún no tienes presupuesto: ponlo en la web y mañana te digo si vas en verde.`);
  } else {
    const c = t.color;
    const word = c === 'verde' ? 'en verde' : c === 'amarillo' ? 'en amarillo' : 'en rojo';
    title = `Cerraste el día ${word}: ${N(t.spent_cents)} de ${N(t.goal_cents)}`;
    lines.push(`${colorEmoji(c)} ${title}`);
    const avg = avgDaily(s);
    if (avg > 0 && s.info.day > 1) {
      const diff = Math.round(((t.spent_cents - avg) / avg) * 100);
      lines.push(diff <= 0 ? `${Math.abs(diff)} % menos que tu promedio diario (${N(avg)})` : `${diff} % más que tu promedio diario (${N(avg)})`);
    }
  }
  const streakLine = s.streak_days > 0 ? ` · 🔥 ${s.streak_days} ${s.streak_days === 1 ? 'día' : 'días'} en verde` : '';
  lines.push(`${week}${streakLine}`);

  // H4.3 · récord de racha (+PL) y puntos del día en verde
  const settings = await getUserSettings(g.db, g.user.id);
  let record = settings.streak_record;
  if (t.goal_cents > 0 && t.color === 'verde') {
    await addPoints(g.db, g.user.id, 'dia_verde', PL_BY_KIND.dia_verde, g.today, 'Día en verde');
    if (s.streak_days > record && s.streak_days >= 3) {
      record = s.streak_days;
      await updateUserSettings(g.db, g.user.id, { streak_record: record, streak_record_at: g.today });
      await addPoints(g.db, g.user.id, 'racha_record', PL_BY_KIND.racha_record, g.today, `Récord: ${record} días`);
      if (g.prefs.gamificacion) lines.push(`🏆 ¡Nuevo récord: ${record} días seguidos en verde! +${PL_BY_KIND.racha_record} PL`);
    }
  }
  // retos en curso
  const retos = await evaluateChallenges(g.db, g.user, g.today, g.now);
  for (const r of retos) lines.push(r);

  // mañana
  const tomorrow = addDays(g.today, 1);
  const manana = s.commitments.filter((o) => !o.paid && o.next_due === tomorrow);
  if (manana.length) lines.push(`Mañana: ${manana.map((o) => `${o.name} ${S(o.amount_cents)}`).join(' · ')}.`);
  lines.push('¡Buenas noches!');

  await enqueueNotification(g.db, {
    user_id: g.user.id, kind: 'cierre_dia', due_at: dueAt(g, hour), dedupe_key: key,
    payload: { title, text: lines.join('\n'), emoji: '🌙', href: '/flujo?p=hoy', options: [{ id: 'notif:dia', title: 'Ver el día' }, { id: 'notif:semana', title: 'Mis 7 días' }],
      data: { spent_cents: t.spent_cents, goal_cents: t.goal_cents, color: t.goal_cents > 0 ? t.color : null, streak: s.streak_days, record } }
  });
  return true;
}

function avgDaily(s: MonthSummary): number {
  const d = Math.max(1, s.info.day - 1);
  const before = s.variable_cents - (s.variable_by_day[s.info.day - 1] ?? 0);
  return s.info.day > 1 ? Math.round(before / d) : 0;
}

function weekDots(s: MonthSummary): string {
  const monday = weekMonday(s.info.today);
  const out: (Color | null)[] = [];
  for (let i = 0; i < 7; i++) {
    const d = addDays(monday, i);
    out.push(d <= s.info.today && monthOf(d) === s.info.month ? (s.day_colors[dayOfMonth(d) - 1] ?? null) : null);
  }
  return dots(out);
}

// D1.2 · cierre de semana: domingo 20:00
async function cierreSemana(g: Gen): Promise<boolean> {
  if (!g.prefs.cierre_semana || weekdayOf(g.today) !== 0 || !slotOpen(g, 20)) return false;
  const key = `cierre_semana:${g.user.id}:${g.today}`;
  if (await notificationExists(g.db, key)) return false;
  const monday = weekMonday(g.today);
  const prevMonday = addDays(monday, -7);
  const [cur, prev] = await Promise.all([weekSpent(g, monday, g.today), weekSpent(g, prevMonday, addDays(monday, -1))]);
  const colors = await dayColorsRange(g.db, g.user, monday, g.today, g.now);
  const total = cur.reduce((a, b) => a + b.amount, 0);
  const prevTotal = prev.reduce((a, b) => a + b.amount, 0);
  const greens = colors.filter((c) => c === 'verde').length;
  const yellows = colors.filter((c) => c === 'amarillo').length;
  const reds = colors.filter((c) => c === 'rojo').length;
  const best = [...cur].sort((a, b) => a.amount - b.amount)[0];
  const worst = [...cur].sort((a, b) => b.amount - a.amount)[0];
  const lines = [`📆 *Cierre de semana · ${dayLabel(monday)} al ${dayLabel(g.today)}*`, `Gastaste ${S(total)} en variables.`];
  if (prevTotal > 0) {
    const diff = Math.round(((total - prevTotal) / prevTotal) * 100);
    lines.push(diff <= 0 ? `Semana anterior ${N(prevTotal)}: *bajaste ${Math.abs(diff)} %* 👏` : `Semana anterior ${N(prevTotal)}: subiste ${diff} %.`);
  }
  lines.push(`${dots(colors)} · ${greens} en verde${yellows ? ` · ${yellows} amarillo` : ''}${reds ? ` · ${reds} rojo` : ''}`);
  if (best && worst && total > 0) lines.push(`🏆 Mejor: ${dayName(best.day)} ${N(best.amount)} · ⚠️ Peor: ${dayName(worst.day)} ${N(worst.amount)}`);
  if (greens === 7) {
    const got = await addPoints(g.db, g.user.id, 'semana_verde', PL_BY_KIND.semana_verde, monday, 'Semana en verde');
    if (got && g.prefs.gamificacion) lines.push(`🎉 ¡Semana completa en verde! +${got} PL`);
  }
  const title = `Semana: ${N(total)} en variables · ${greens} de 7 en verde`;
  await enqueueNotification(g.db, {
    user_id: g.user.id, kind: 'cierre_semana', due_at: dueAt(g, 20), dedupe_key: key,
    payload: { title, text: lines.join('\n'), emoji: '📆', href: '/flujo?p=7dias', options: [{ id: 'notif:semana', title: 'Ver la semana' }, { id: 'notif:reto:verdes', title: 'Reto: 7 verdes' }],
      data: { total_cents: total, prev_total_cents: prevTotal, colors, greens } }
  });
  return true;
}

const DAY_NAMES = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const dayName = (d: string) => DAY_NAMES[weekdayOf(d)];

async function weekSpent(g: Gen, from: string, to: string): Promise<{ day: string; amount: number }[]> {
  const aggs = await aggregateByDay(g.db, g.user.id, g.tz, dayStart(from, g.tz), dayEnd(to, g.tz));
  const s = await monthSummary(g.db, g.user, g.now);
  const map = new Map<string, number>();
  for (let d = from; d <= to; d = addDays(d, 1)) map.set(d, 0);
  for (const a of aggs) {
    if (a.type !== 'gasto') continue;
    if (classifyAgg(a, s.idx).fixed) continue;
    map.set(a.day, (map.get(a.day) ?? 0) + a.amount_cents);
  }
  return [...map.entries()].map(([day, amount]) => ({ day, amount }));
}

/** Colores de los días [from, to] (puede cruzar de mes: se pide un resumen por mes) */
export async function dayColorsRange(db: Db, user: UserRow, from: string, to: string, now: Date): Promise<(Color | null)[]> {
  const cache = new Map<string, MonthSummary>();
  const out: (Color | null)[] = [];
  const today = todayYmd(now, user.timezone);
  for (let d = from; d <= to; d = addDays(d, 1)) {
    if (d > today) { out.push(null); continue; }
    const m = monthOf(d);
    let s = cache.get(m);
    if (!s) { s = await monthSummary(db, user, now, m); cache.set(m, s); }
    out.push(s.day_colors[dayOfMonth(d) - 1] ?? null);
  }
  return out;
}

// pagos próximos: el día anterior a las 9:00
async function pagosProximos(g: Gen): Promise<boolean> {
  if (!g.prefs.pago_proximo || !slotOpen(g, 9)) return false;
  const tomorrow = addDays(g.today, 1);
  const key = `pago_proximo:${g.user.id}:${tomorrow}`;
  if (await notificationExists(g.db, key)) return false;
  const s = await monthSummary(g.db, g.user, g.now);
  const occ = (await commitmentOccurrences(g.db, g.user.id, tomorrow, tomorrow)).filter((o) => !o.paid).map((o) => ({ ...o, amount_cents: resolveCommitmentAmount(o, s.accounts) }));
  if (!occ.length) return false;
  const total = occ.reduce((a, o) => a + o.amount_cents, 0);
  const lista = occ.map((o) => `${o.emoji} ${o.name} ${S(o.amount_cents)}`).join(' · ');
  const title = occ.length === 1 ? `Mañana pagas ${occ[0].name} ${S(occ[0].amount_cents)}` : `Mañana vencen ${occ.length} pagos · ${S(total)}`;
  const text = [`📅 *Mañana vence*`, lista, `Ya están descontados de tu Libre para gastar (${S(s.libre_cents)}).`].join('\n');
  const options = occ.length === 1 ? [{ id: `notif:pagado:${occ[0].id}:${occ[0].period}`, title: 'Ya lo pagué' }, { id: 'notif:web:/mas', title: 'Ver compromisos' }] : [{ id: 'notif:web:/mas', title: 'Ver compromisos' }];
  await enqueueNotification(g.db, { user_id: g.user.id, kind: 'pago_proximo', due_at: dueAt(g, 9), dedupe_key: key, payload: { title, text, emoji: '📅', href: '/mas#compromisos', options, data: { total_cents: total, ids: occ.map((o) => o.id) } } });
  return true;
}

// pagos atrasados: el día siguiente a las 9:00
async function pagosAtrasados(g: Gen): Promise<boolean> {
  if (!g.prefs.pago_atrasado || !slotOpen(g, 9)) return false;
  const yesterday = addDays(g.today, -1);
  const key = `pago_atrasado:${g.user.id}:${yesterday}`;
  if (await notificationExists(g.db, key)) return false;
  const s = await monthSummary(g.db, g.user, g.now);
  const occ = (await commitmentOccurrences(g.db, g.user.id, yesterday, yesterday)).filter((o) => !o.paid).map((o) => ({ ...o, amount_cents: resolveCommitmentAmount(o, s.accounts) }));
  if (!occ.length) return false;
  const lista = occ.map((o) => `${o.emoji} ${o.name} ${S(o.amount_cents)}`).join(' · ');
  const title = occ.length === 1 ? `Ayer venció ${occ[0].name} ${S(occ[0].amount_cents)}` : `Ayer vencieron ${occ.length} pagos`;
  const text = [`⚠️ *Ayer venció y no lo veo registrado*`, lista, `Si ya lo pagaste, dímelo y lo marco. Si no, sigue descontado de tu Libre.`].join('\n');
  const options = occ.length === 1 ? [{ id: `notif:pagado:${occ[0].id}:${occ[0].period}`, title: 'Sí, ya lo pagué' }, { id: 'notif:ok', title: 'Todavía no' }] : [{ id: 'notif:web:/mas', title: 'Ver compromisos' }];
  await enqueueNotification(g.db, { user_id: g.user.id, kind: 'pago_atrasado', due_at: dueAt(g, 9), dedupe_key: key, payload: { title, text, emoji: '⚠️', href: '/mas#compromisos', options, data: { ids: occ.map((o) => o.id) } } });
  return true;
}

// R3.1 · reporte mensual el día 1 a las 9:00 + medalla del mes (F7)
async function reporteMensual(g: Gen): Promise<boolean> {
  if (dayOfMonth(g.today) !== 1 || !slotOpen(g, 9)) return false;
  const prevMonth = addMonths(monthOf(g.today), -1);
  const key = `reporte_mensual:${g.user.id}:${prevMonth}`;
  if (await notificationExists(g.db, key)) return false;
  const [s, s2] = await Promise.all([monthSummary(g.db, g.user, g.now, prevMonth), monthSummary(g.db, g.user, g.now, addMonths(prevMonth, -1))]);
  let created = false;
  if (g.prefs.reporte_mensual) {
    const lines = [`📋 *Tu reporte de ${monthLabel(prevMonth)} está listo*`];
    const vs = s2.expense_cents > 0 ? ` (${pctDiff(s.expense_cents, s2.expense_cents)} vs ${monthLabel(addMonths(prevMonth, -1))})` : '';
    lines.push(`Gastaste ${S(s.expense_cents)}${vs} · Ingresos ${S(s.income_cents)}`);
    if (s.income_cents > 0) lines.push(`Ahorro: ${Math.max(0, Math.round(((s.income_cents - s.expense_cents) / s.income_cents) * 100))} % de lo que entró`);
    if (s.budget_total_cents > 0) lines.push(`Presupuesto: ${S(s.expense_cents)} de ${S(s.budget_total_cents)} (${Math.round((s.expense_cents / s.budget_total_cents) * 100)} %)`);
    const greens = s.day_colors.filter((c) => c === 'verde').length;
    lines.push(`Días en verde: ${greens} de ${s.info.days_in_month}`);
    lines.push('¿Lo vemos?');
    await enqueueNotification(g.db, {
      user_id: g.user.id, kind: 'reporte_mensual', due_at: dueAt(g, 9), dedupe_key: key,
      payload: { title: `Tu reporte de ${monthLabel(prevMonth)} está listo`, text: lines.join('\n'), emoji: '📋', href: '/flujo?p=mes', options: [{ id: 'notif:mes', title: 'Ver resumen aquí' }, { id: 'notif:web:/flujo?p=mes', title: 'Abrir en la web' }, { id: 'notif:ok', title: 'Después' }],
        data: { month: prevMonth, expense_cents: s.expense_cents, income_cents: s.income_cents } }
    });
    created = true;
  } else {
    // aunque el reporte esté apagado, se marca la clave para no reevaluar cada minuto
    await enqueueNotification(g.db, { user_id: g.user.id, kind: 'reporte_mensual', due_at: dueAt(g, 9), dedupe_key: key, channel: 'web', payload: { title: `Reporte de ${monthLabel(prevMonth)}`, text: '', data: { silenciado: true } } });
  }
  await closeMonthMedal(g, s, prevMonth);
  return created;
}

function pctDiff(now: number, before: number): string {
  const d = Math.round(((now - before) / before) * 100);
  return d <= 0 ? `−${Math.abs(d)} %` : `+${d} %`;
}

/** Medalla del mes cerrado (una por mes) + puntos; aviso si la gamificación está prendida */
export async function closeMonthMedal(g: Gen, s: MonthSummary, month: string): Promise<void> {
  const info = monthInfo(g.now, g.tz, month);
  const regDays = await registeredDays(g.db, g.user.id, g.tz, info.start, info.end);
  if (!regDays.size && s.expense_cents === 0) return; // mes sin uso: sin medalla
  const budget_ok = s.budget_total_cents === 0 || s.expense_cents <= s.budget_total_cents;
  const m = medalFor({ day_colors: s.day_colors, budget_ok, registered_days: regDays.size });
  const { created } = await upsertMedal(g.db, g.user.id, `${month}-01`, m.medal, { green_days: m.green_days, days: m.days, green_pct: m.green_pct, budget_ok, registered_days: regDays.size });
  if (!created) return;
  const pts = { campeon: 100, destacado: 60, logrado: 30, resiliente: 30, evolucionando: 20 }[m.medal];
  await addPoints(g.db, g.user.id, 'medalla', pts, `${month}-01`, `Medalla ${MEDALS[m.medal].name}`);
  if (budget_ok && s.budget_total_cents > 0) await addPoints(g.db, g.user.id, 'presupuesto_cumplido', PL_BY_KIND.presupuesto_cumplido, month, 'Presupuesto del mes cumplido');
  if (!g.prefs.gamificacion) return;
  const med = MEDALS[m.medal];
  const next = m.medal === 'campeon' ? '' : `\nPara 🥇 Campeón: 80 % de días en verde y presupuesto cumplido.`;
  await enqueueNotification(g.db, {
    user_id: g.user.id, kind: 'medalla', due_at: dueAt(g, 9), dedupe_key: `medalla:${g.user.id}:${month}`,
    payload: { title: `Medalla de ${monthLabel(month)}: ${med.emoji} ${med.name}`, text: `${med.emoji} *Medalla de ${monthLabel(month)}: ${med.name}*\n${m.green_days} de ${m.days} días en verde (${m.green_pct} %) · +${pts} PL${next}`, emoji: med.emoji, href: '/gamificacion?t=medallas', options: [{ id: 'notif:web:/gamificacion?t=medallas', title: 'Ver mis medallas' }] }
  });
}

// recordatorio de aporte a metas: día 2 a las 9:00 si hay aporte pendiente
async function metaAporte(g: Gen): Promise<boolean> {
  if (!g.prefs.meta_aporte || dayOfMonth(g.today) !== 2 || !slotOpen(g, 9)) return false;
  const key = `meta_aporte:${g.user.id}:${monthOf(g.today)}`;
  if (await notificationExists(g.db, key)) return false;
  const s = await monthSummary(g.db, g.user, g.now);
  if (s.goals_pending_cents <= 0) return false;
  const goals = s.goals.filter((x) => x.is_active && x.monthly_cents > 0 && x.saved_cents < x.target_cents);
  const lista = goals.map((x) => `${x.emoji} ${x.name} ${S(x.monthly_cents)}`).join(' · ');
  const text = [`🎯 *Aporte a tus metas · ${monthLabel(monthOf(g.today))}*`, lista, `Te toca pasar ${S(s.goals_pending_cents)} a tus cuentas para guardar. Ya está descontado de tu Libre; cuando lo transfieras, regístralo y te lo marco.`].join('\n');
  await enqueueNotification(g.db, { user_id: g.user.id, kind: 'meta_aporte', due_at: dueAt(g, 9), dedupe_key: key, payload: { title: `Aporte a tus metas: ${S(s.goals_pending_cents)}`, text, emoji: '🎯', href: '/mas#metas', options: [{ id: 'notif:web:/mas', title: 'Ver mis metas' }, { id: 'notif:ok', title: 'Después' }] } });
  return true;
}

// ---------- al registrar un gasto (F4, P1, C1.3, PL) ----------

/**
 * Llamar después de guardar un gasto (bot y POST /api/transactions). Evalúa el cruce de 70/90 (60/80 si ingreso variable),
 * la regla de 48 h y suma +2 PL por registrar. Si el gasto vino por WhatsApp el aviso queda solo en la web (el bot ya lo dijo en su respuesta).
 */
export async function onExpenseRegistered(db: Db, user: UserRow, tx: TxRow | Tx, now = new Date()): Promise<NotificationRow[]> {
  const out: NotificationRow[] = [];
  const id = tx.id;
  const type = tx.type;
  const source = tx.source;
  const amount = 'amount_home_cents' in tx ? tx.amount_home_cents : 0;
  const categoryId = 'category_id' in tx ? (tx as TxRow).category_id : (tx as Tx).category?.id ?? null;
  const status = tx.status;
  if (type !== 'gasto') return out;
  await addPoints(db, user.id, 'registro', PL_BY_KIND.registro, id, 'Gasto registrado');
  if (status === 'por_confirmar' || amount <= 0) return out;
  const prefs = await getPrefs(db, user.id);
  const fromWhatsapp = String(source).startsWith('whatsapp');
  const channel = fromWhatsapp ? 'web' : 'whatsapp';

  if (prefs.presupuesto && categoryId) {
    const s = await monthSummary(db, user, now);
    const root = s.idx.root(categoryId);
    const limit = root ? s.budgets.get(root.id) : undefined;
    if (root && limit) {
      const after = s.spent_by_category.get(root.id) ?? 0;
      const before = after - amount;
      const pctAfter = Math.round((after / limit) * 100);
      const pctBefore = Math.round((before / limit) * 100);
      const [y, r] = user.income_variable ? [60, 80] : [70, 90];
      const crossed = pctAfter >= 100 && pctBefore < 100 ? 100 : pctAfter >= r && pctBefore < r ? r : pctAfter >= y && pctBefore < y ? y : null;
      if (crossed) {
        const left = limit - after;
        const perDay = s.info.days_left > 0 ? Math.floor(left / s.info.days_left / 100) * 100 : 0;
        const c = color(pctAfter, user.income_variable);
        const title = crossed === 100 ? `${root.name} superó el tope del mes (${pctAfter} %)` : `${root.name} al ${pctAfter} %`;
        const text = crossed === 100
          ? `🔴 *${root.emoji} ${root.name} superó el tope del mes*: ${S(after)} de ${S(limit)}. Te pasaste por ${S(-left)}. Lo que gastes ahí hasta el ${s.info.days_in_month} sale de tu Libre.`
          : `${colorEmoji(c)} *${root.emoji} ${root.name} al ${pctAfter} %* · ${S(after)} de ${S(limit)}\nTe quedan ${S(left)} para ${s.info.days_left} días (${S(Math.max(0, perDay))} por día).`;
        const n = await enqueueNotification(db, {
          user_id: user.id, kind: 'presupuesto', due_at: now, channel, dedupe_key: `presupuesto:${user.id}:${root.id}:${s.info.month}:${crossed}`,
          payload: { title, text, emoji: colorEmoji(c), href: '/presupuestos', options: [{ id: 'notif:web:/presupuestos', title: 'Ver presupuestos' }], data: { category_id: root.id, pct: pctAfter, threshold: crossed, used_cents: after, limit_cents: limit } }
        });
        if (n) out.push(n);
      }
    }
  }

  // C1.3 · regla de 48 h: un gasto que pasa el X % del ingreso mensual
  const income = user.monthly_income_cents ?? 0;
  if (prefs.regla_48h && income > 0 && amount >= Math.round((income * prefs.regla_48h_pct) / 100)) {
    const pct = Math.round((amount / income) * 100);
    const n = await enqueueNotification(db, {
      user_id: user.id, kind: 'regla_48h', due_at: now, channel, dedupe_key: `regla_48h:${user.id}:${id}`,
      payload: { title: `Gasto grande: ${S(amount)} es el ${pct} % de tu ingreso`, text: `⏳ *Gasto grande*: ${S(amount)} es el ${pct} % de tu ingreso del mes. Para compras así conviene esperar 48 h antes de decidir. ¿Fue planificado o quieres que lo revisemos pasado mañana?`, emoji: '⏳', href: '/transacciones', options: [{ id: 'notif:ok', title: 'Fue planificado' }, { id: `notif:48h:${id}`, title: 'Avísame en 48 h' }], data: { tx_id: id, amount_cents: amount, pct } }
    });
    if (n) out.push(n);
  }
  return out;
}

// ---------- retos ----------

export interface ChallengeProgress { done: number; target: number; failed: boolean; days_left: number }

export async function challengeProgress(db: Db, user: UserRow, ch: ChallengeRow, today: string, now: Date): Promise<ChallengeProgress> {
  const tz = user.timezone;
  const to = today < ch.end_date ? today : ch.end_date;
  const days_left = Math.max(0, Math.round((Date.parse(ch.end_date) - Date.parse(today)) / 86400000));
  if (to < ch.start_date) return { done: 0, target: ch.target_days, failed: false, days_left };
  if (ch.kind === 'dias_verdes') {
    const colors = await dayColorsRange(db, user, ch.start_date, to, now);
    return { done: colors.filter((c) => c === 'verde').length, target: ch.target_days, failed: false, days_left };
  }
  const spent = ch.category_id ? await spentByDayInCategory(db, user.id, tz, ch.category_id, dayStart(ch.start_date, tz), dayEnd(to, tz)) : new Map<string, number>();
  let done = 0;
  let failed = false;
  for (let d = ch.start_date; d <= to; d = addDays(d, 1)) {
    const v = spent.get(d) ?? 0;
    const ok = ch.kind === 'sin_categoria' ? v === 0 : v <= (ch.limit_cents ?? 0);
    if (ok) done++;
    else if (d < today) failed = true; // el día de hoy aún puede cambiar; los pasados ya no
  }
  return { done, target: ch.target_days, failed, days_left };
}

/** Cierra los retos vencidos o fallidos (se corre en el cierre del día). Devuelve líneas para el mensaje. */
export async function evaluateChallenges(db: Db, user: UserRow, today: string, now: Date): Promise<string[]> {
  const lines: string[] = [];
  for (const ch of await listChallenges(db, user.id, 'en_curso')) {
    const p = await challengeProgress(db, user, ch, today, now);
    if (p.failed) { await setChallengeStatus(db, user.id, ch.id, 'fallido'); lines.push(`💪 Reto "${ch.name}" no salió esta vez. Puedes volver a intentarlo.`); continue; }
    if (p.done >= p.target) {
      await setChallengeStatus(db, user.id, ch.id, 'cumplido');
      const got = await addPoints(db, user.id, 'reto_cumplido', ch.points, ch.id, `Reto: ${ch.name}`);
      lines.push(`🎯 ¡Reto "${ch.name}" cumplido! +${got} PL`);
      continue;
    }
    if (today >= ch.end_date) { await setChallengeStatus(db, user.id, ch.id, 'fallido'); lines.push(`💪 Reto "${ch.name}": ${p.done} de ${p.target}. Casi; inténtalo de nuevo.`); continue; }
    lines.push(`🎯 Reto "${ch.name}": ${p.done} de ${p.target}`);
  }
  return lines;
}

// ---------- despacho por WhatsApp ----------

export function toOutMessage(p: NotificationPayload): { text: string; buttons?: { id: string; title: string }[] } {
  const buttons = (p.options ?? []).slice(0, 3).map((o) => ({ id: o.id, title: o.title.slice(0, 20) }));
  return buttons.length ? { text: p.text, buttons } : { text: p.text };
}

export interface DispatchResult { sent: number; waiting: number; errors: number; expired: number }

/** Envía lo vencido a quien tenga ventana abierta; lo demás queda esperando ventana. */
export async function dispatchDue(app: FastifyInstance, now = new Date()): Promise<DispatchResult> {
  const res: DispatchResult = { sent: 0, waiting: 0, errors: 0, expired: 0 };
  res.expired = await expireStale(app.db, STALE_HOURS, now);
  await withTransaction(async (client) => {
    const rows = await claimDue(client, now);
    const users = new Map<string, UserRow | null>();
    for (const n of rows) {
      let u = users.get(n.user_id);
      if (u === undefined) { u = await findUserById(client, n.user_id); users.set(n.user_id, u); }
      if (!u) { await setNotificationStatus(client, n.id, 'cancelada', { error: 'usuario no existe' }); continue; }
      const ok = await withinWindow(client, u.id, now, WINDOW_HOURS);
      if (!ok) {
        if (n.status !== 'esperando_ventana') { await setNotificationStatus(client, n.id, 'esperando_ventana', { window_ok: false }); }
        res.waiting++;
        continue;
      }
      try {
        await app.bot.send(u.phone, u.id, toOutMessage(n.payload));
        await setNotificationStatus(client, n.id, 'enviada', { window_ok: true, sent: true });
        res.sent++;
      } catch (e) {
        await setNotificationStatus(client, n.id, 'error', { error: (e as Error).message });
        res.errors++;
      }
    }
  }, app.db);
  return res;
}

/**
 * El usuario acaba de escribir: se abre la ventana de 24 h, así que se sueltan los avisos que esperaban (los 3 más recientes; el resto se cancela).
 * El bot la llama justo después de registrar el mensaje entrante.
 */
export async function flushPendingFor(app: FastifyInstance, userId: string, now = new Date()): Promise<number> {
  let sent = 0;
  await withTransaction(async (client) => {
    const rows = await pendingForUser(client, userId, now);
    if (!rows.length) return;
    const u = await findUserById(client, userId);
    if (!u) return;
    const keep = rows.slice(-MAX_FLUSH);
    for (const n of rows.slice(0, Math.max(0, rows.length - MAX_FLUSH))) await setNotificationStatus(client, n.id, 'cancelada', { error: 'reemplazado por avisos más recientes' });
    for (const n of keep) {
      try {
        await app.bot.send(u.phone, u.id, toOutMessage(n.payload));
        await setNotificationStatus(client, n.id, 'enviada', { window_ok: true, sent: true });
        sent++;
      } catch (e) {
        await setNotificationStatus(client, n.id, 'error', { error: (e as Error).message });
      }
    }
  }, app.db);
  return sent;
}

/** Una pasada completa del planificador: genera y despacha. */
export async function runSchedulerOnce(app: FastifyInstance, now = new Date()): Promise<{ generated: number } & DispatchResult> {
  const generated = await generateAll(app.db, now, app.log);
  const d = await dispatchDue(app, now);
  return { generated, ...d };
}
