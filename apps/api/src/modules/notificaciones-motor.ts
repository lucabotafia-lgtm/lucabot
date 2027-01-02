// Motor de notificaciones: generadores (cierre del día, cierre de semana, pagos, presupuesto, reporte mensual, metas, regla 48 h),
// gamificación ligada (puntos, racha, medallas, retos) y el despacho por WhatsApp respetando la ventana de 24 h de Meta.
// Lo usa modules/notificaciones.ts (planificador cada 60 s) y lo exporta para el bot y para POST /api/transactions.
import type { FastifyInstance } from 'fastify';
import { cut } from '../wa/transports.js';
import {
  type Db, type UserRow, type TxRow, type Tx, type Color, type MonthSummary, type NotificationPrefs, type NotificationRow, type NotificationPayload, type ChallengeRow,
  cardDueByAccount, listUsers, findUserById, monthSummary, commitmentOccurrences, resolveCommitmentAmount, aggregateByDay, classifyAgg,
  enqueueNotification, notificationExists, allPrefs, getPrefs, claimDue, pendingForUser, setNotificationStatus, expireStale, withinWindow,
  addPoints, PL_BY_KIND, pointsFor, getUserSettings, updateUserSettings, upsertMedal, medalFor, MEDALS, listChallenges, setChallengeStatus, spentByDayInCategory, registeredDays,
  todayYmd, atTime, dayStart, dayEnd, addDays, addMonths, weekdayOf, weekMonday, dayLabel, dayLongLabel, monthLabel, monthInfo, dayOfMonth, monthOf, formatMoney, color, colorEmoji, withTransaction,
  listGroups, rankGroup, runHome,
  listInvestments, portafolio, isModuleOn, monthLastDay,
  generarSugerencias, listSuggestions, dueDecisions, markDecisionReminded, listSpaces, listSpaceExpenses, listLoans, cardsView, monthTotals, reporteHormiga, totalPoints, leagueFor
} from '@lucabot/core';

const S = (c: number) => formatMoney(c, { compact: true });
const N = (c: number) => formatMoney(c, { compact: true }).replace(/^(-?)\D+/, '$1');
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
  try { n += await decisionesVencidas(db, now); } catch (e) { log?.warn({ err: (e as Error).message }, 'notificaciones: falló el recordatorio de decisiones'); }
  for (const user of users) {
    const prefs = prefsMap.get(user.id) ?? (await getPrefs(db, user.id));
    try {
      n += await runHome(user, () => generateForUser({ db, user, prefs, now, tz: user.timezone, today: todayYmd(now, user.timezone) }));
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
  if (await inversionesDelMes(g)) n++;
  if (await cierreGrupos(g)) n++;
  // Prio 12 · avisos del coach
  if (await sugerenciasNuevas(g)) n++;
  if (await porClasificarDomingo(g)) n++;
  if (await actividadCompartida(g)) n++;
  if (await cobroPrestamo(g)) n++;
  if (await corteTarjeta(g)) n++;
  if (await sueldoNoLlego(g)) n++;
  if (await seguimientoSugerencia(g)) n++;
  if (await cambioDeLiga(g)) n++;
  return n;
}

const esFinde = (d: string) => weekdayOf(d) === 0 || weekdayOf(d) === 6;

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
  if (!t.has_goal) {
    title = `Hoy gastaste ${S(t.spent_cents)}`;
    lines.push(`${title}. Aún no tienes presupuesto: ponlo en la web y mañana te digo si vas en verde.`);
  } else {
    const c = t.color;
    const word = c === 'verde' ? 'en verde' : c === 'amarillo' ? 'en amarillo' : 'en rojo';
    title = t.goal_cents > 0 ? `Cerraste el día ${word}: ${N(t.spent_cents)} de ${N(t.goal_cents)}` : `Cerraste el día ${word}: gastaste ${N(t.spent_cents)} y ya no te quedaba presupuesto variable`;
    lines.push(`${colorEmoji(c)} ${title}`);
    const avg = avgDaily(s);
    if (avg > 0 && s.info.day > 1) {
      const diff = Math.round(((t.spent_cents - avg) / avg) * 100);
      lines.push(diff <= 0 ? `${Math.abs(diff)} % menos que tu promedio diario (${N(avg)})` : `${diff} % más que tu promedio diario (${N(avg)})`);
    }
  }
  const streakLine = s.streak_days > 0 ? ` · 🔥 ${s.streak_days} ${s.streak_days === 1 ? 'día' : 'días'} en verde` : '';
  lines.push(`${week}${streakLine}`);

  // H4.3 · récord de racha (+PL) y puntos del día en verde (sábado y domingo ×1.5)
  const settings = await getUserSettings(g.db, g.user.id);
  let record = settings.streak_record;
  const finde = esFinde(g.today);
  const regHoy = (await registeredDays(g.db, g.user.id, g.tz, dayStart(g.today, g.tz), dayEnd(g.today, g.tz))).size > 0;
  const missions: { key: string; label: string; points: number; done: boolean }[] = [{ key: 'registro', label: 'Registra tus gastos del día', points: pointsFor('registro', finde), done: regHoy }];
  if (t.goal_cents > 0 && t.color === 'verde') {
    await addPoints(g.db, g.user.id, 'dia_verde', pointsFor('dia_verde', finde), g.today, 'Día en verde');
    if (s.streak_days > record && s.streak_days >= 3) {
      record = s.streak_days;
      await updateUserSettings(g.db, g.user.id, { streak_record: record, streak_record_at: g.today });
      await addPoints(g.db, g.user.id, 'racha_record', PL_BY_KIND.racha_record, g.today, `Récord: ${record} días`);
      if (g.prefs.gamificacion) lines.push(`🏆 ¡Nuevo récord: ${record} días seguidos en verde! +${PL_BY_KIND.racha_record} PL`);
    }
  }
  missions.push({ key: 'dia_verde', label: 'Mantente en verde', points: pointsFor('dia_verde', finde), done: t.goal_cents > 0 && t.color === 'verde' });
  // misión "cero delivery": si registraste algo hoy y nada fue Delivery
  const delivery = s.idx.byName('Delivery', 'gasto');
  if (delivery) {
    const dv = await spentByDayInCategory(g.db, g.user.id, g.tz, delivery.id, dayStart(g.today, g.tz), dayEnd(g.today, g.tz));
    const ok = regHoy && !(dv.get(g.today) ?? 0);
    if (ok) await addPoints(g.db, g.user.id, 'cero_delivery', pointsFor('cero_delivery', finde), g.today, 'Cero delivery');
    missions.push({ key: 'cero_delivery', label: 'Cero delivery hoy', points: pointsFor('cero_delivery', finde), done: ok });
  }
  const hechas = missions.filter((m) => m.done);
  if (hechas.length && g.prefs.gamificacion) lines.push(`✅ Misiones: ${hechas.map((m) => `${m.label.toLowerCase()} +${m.points}`).join(' · ')}${finde ? ' (fin de semana ×1.5)' : ''}`);
  // hormigas de hoy
  const hh = await reporteHormiga(g.db, g.user, 'hoy', g.now, null, undefined, s.idx);
  if (hh.count) lines.push(`🐜 ${hh.count} ${hh.count === 1 ? 'hormiga' : 'hormigas'} (${S(hh.total_cents)})`);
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
      data: { spent_cents: t.spent_cents, goal_cents: t.goal_cents, color: t.has_goal ? t.color : null, streak: s.streak_days, record,
        avg_cents: avgDaily(s), pct_vs_avg: avgDaily(s) > 0 && s.info.day > 1 ? Math.round(((t.spent_cents - avgDaily(s)) / avgDaily(s)) * 100) : null,
        hormiga_count: hh.count, hormiga_cents: hh.total_cents, week_colors: weekColors(s), missions, weekend: finde,
        how: `Meta del día = (presupuesto variable del mes − gastado hasta ayer) ÷ días que faltan = ${S(t.goal_cents)}. Verde hasta el 70 % de la meta, amarillo hasta el 90 %, rojo de ahí en adelante (60/80 si tu ingreso varía). Promedio diario = variable del mes hasta ayer ÷ días transcurridos. Hormiga = gastos de S/. 15 o menos. El día cuenta hasta las 11:59 pm.` } }
  });
  return true;
}

function weekColors(s: MonthSummary): (Color | null)[] {
  const monday = weekMonday(s.info.today);
  const out: (Color | null)[] = [];
  for (let i = 0; i < 7; i++) { const d = addDays(monday, i); out.push(d <= s.info.today && monthOf(d) === s.info.month ? (s.day_colors[dayOfMonth(d) - 1] ?? null) : null); }
  return out;
}

function avgDaily(s: MonthSummary): number {
  const d = Math.max(1, s.info.day - 1);
  const before = s.variable_cents - (s.variable_by_day[s.info.day - 1] ?? 0);
  return s.info.day > 1 ? Math.round(before / d) : 0;
}

function weekDots(s: MonthSummary): string { return dots(weekColors(s)); }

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
  const hw = await reporteHormiga(g.db, g.user, '7dias', g.now);
  if (hw.count === 0 && total > 0) {
    const got = await addPoints(g.db, g.user.id, 'semana_sin_hormiga', PL_BY_KIND.semana_sin_hormiga, monday, 'Semana sin hormiga');
    if (got && g.prefs.gamificacion) lines.push(`🐜 Semana sin gastos hormiga: +${got} PL`);
  } else if (hw.count) lines.push(`🐜 Hormiga de la semana: ${S(hw.total_cents)} en ${hw.count} gastos chicos.`);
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
  const due = await cardDueByAccount(g.db, g.user, g.now, s.accounts); // la tarjeta avisa lo que toca pagar, no toda la deuda
  const occ = (await commitmentOccurrences(g.db, g.user.id, tomorrow, tomorrow)).filter((o) => !o.paid).map((o) => ({ ...o, amount_cents: resolveCommitmentAmount(o, s.accounts, due) })).filter((o) => o.amount_cents > 0 && !s.commitments.some((c) => c.on_card && c.id === o.id)); // lo que se cobra solo en la tarjeta no se paga a mano: no avisa
  if (!occ.length) return false;
  const total = occ.reduce((a, o) => a + o.amount_cents, 0);
  const lista = occ.map((o) => `${o.emoji} ${o.name} ${S(o.amount_cents)}`).join(' · ');
  const title = occ.length === 1 ? `Mañana pagas ${occ[0].name} ${S(occ[0].amount_cents)}` : `Mañana vencen ${occ.length} pagos · ${S(total)}`;
  const text = [`📅 *Mañana vence*`, lista, `Ya están descontados de tu Libre para gastar (${S(s.libre_cents)}).`].join('\n');
  const options = occ.length === 1 ? [{ id: `notif:pagado:${occ[0].id}:${occ[0].period}`, title: 'Ya lo pagué' }, { id: 'notif:web:/compromisos', title: 'Ver compromisos' }] : [{ id: 'notif:web:/compromisos', title: 'Ver compromisos' }];
  await enqueueNotification(g.db, { user_id: g.user.id, kind: 'pago_proximo', due_at: dueAt(g, 9), dedupe_key: key, payload: { title, text, emoji: '📅', href: '/compromisos', options, data: { total_cents: total, ids: occ.map((o) => o.id) } } });
  return true;
}

// pagos atrasados: el día siguiente a las 9:00
async function pagosAtrasados(g: Gen): Promise<boolean> {
  if (!g.prefs.pago_atrasado || !slotOpen(g, 9)) return false;
  const yesterday = addDays(g.today, -1);
  const key = `pago_atrasado:${g.user.id}:${yesterday}`;
  if (await notificationExists(g.db, key)) return false;
  const s = await monthSummary(g.db, g.user, g.now);
  const due = await cardDueByAccount(g.db, g.user, g.now, s.accounts);
  const occ = (await commitmentOccurrences(g.db, g.user.id, yesterday, yesterday)).filter((o) => !o.paid).map((o) => ({ ...o, amount_cents: resolveCommitmentAmount(o, s.accounts, due) })).filter((o) => o.amount_cents > 0 && !s.commitments.some((c) => c.on_card && c.id === o.id)); // lo que se cobra solo en la tarjeta no se paga a mano: no avisa
  if (!occ.length) return false;
  const lista = occ.map((o) => `${o.emoji} ${o.name} ${S(o.amount_cents)}`).join(' · ');
  const title = occ.length === 1 ? `Ayer venció ${occ[0].name} ${S(occ[0].amount_cents)}` : `Ayer vencieron ${occ.length} pagos`;
  const text = [`⚠️ *Ayer venció y no lo veo registrado*`, lista, `Si ya lo pagaste, dímelo y lo marco. Si no, sigue descontado de tu Libre.`].join('\n');
  const options = occ.length === 1 ? [{ id: `notif:pagado:${occ[0].id}:${occ[0].period}`, title: 'Sí, ya lo pagué' }, { id: 'notif:ok', title: 'Todavía no' }] : [{ id: 'notif:web:/compromisos', title: 'Ver compromisos' }];
  await enqueueNotification(g.db, { user_id: g.user.id, kind: 'pago_atrasado', due_at: dueAt(g, 9), dedupe_key: key, payload: { title, text, emoji: '⚠️', href: '/compromisos', options, data: { ids: occ.map((o) => o.id) } } });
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
  // tasa de ahorro del mes cerrado (transferencias a cuentas para guardar ÷ ingreso real) ≥ 20 %
  const nonIncome = s.idx.all.filter((c) => s.idx.isNonIncome(c.id)).map((c) => c.id);
  const mt = (await monthTotals(g.db, g.user.id, g.tz, { from: info.start, to: info.end }, nonIncome)).find((t) => t.month === month);
  if (mt && mt.income_cents > 0 && mt.saving_cents / mt.income_cents >= 0.2) await addPoints(g.db, g.user.id, 'tasa_ahorro', PL_BY_KIND.tasa_ahorro, month, `Ahorro del ${Math.round((mt.saving_cents / mt.income_cents) * 100)} % en ${monthLabel(month)}`);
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
  await enqueueNotification(g.db, { user_id: g.user.id, kind: 'meta_aporte', due_at: dueAt(g, 9), dedupe_key: key, payload: { title: `Aporte a tus metas: ${S(s.goals_pending_cents)}`, text, emoji: '🎯', href: '/mas#metas', options: [{ id: 'notif:web:/compromisos', title: 'Ver mis metas' }, { id: 'notif:ok', title: 'Después' }] } });
  return true;
}

// inversiones: el día que elegiste para aportar y, el día 1, "¿cuánto vale hoy?" si alguna lleva 28 días o más sin actualizar
async function inversionesDelMes(g: Gen): Promise<boolean> {
  if (!g.prefs.inversiones || !slotOpen(g, 10)) return false;
  const day = dayOfMonth(g.today), last = Number(monthLastDay(monthOf(g.today)).slice(8));
  const inv = (await listInvestments(g.db, g.user.id));
  if (!inv.length || !isModuleOn(await getUserSettings(g.db, g.user.id), 'inversiones')) return false;
  let sent = false;
  const toca = inv.filter((i) => i.monthly_cents && Math.min(i.monthly_day ?? 2, last) === day);
  for (const i of toca) {
    const key = `inversion_aporte:${i.id}:${monthOf(g.today)}`;
    if (await notificationExists(g.db, key)) continue;
    const m = formatMoney(i.monthly_cents!, { compact: true, currency: i.currency });
    await enqueueNotification(g.db, { user_id: g.user.id, kind: 'inversion', due_at: dueAt(g, 10), dedupe_key: key, payload: { title: `Hoy toca aportar ${m} a ${i.name}`, text: `📈 Hoy toca tu aporte de *${m}* a *${i.name}*.\nCuando lo hagas, toca el botón y lo anoto.`, emoji: '📈', href: '/inversiones', options: [{ id: `inv:ap:${i.id}:${i.monthly_cents}`, title: 'Ya aporté' }, { id: 'notif:ok', title: 'Después' }] } });
    sent = true;
  }
  if (day === 1) {
    const key = `inversion_valor:${g.user.id}:${monthOf(g.today)}`;
    const viejas = (await portafolio(g.db, g.user, g.now)).items.filter((i) => (i.stale_days ?? 0) >= 28);
    if (viejas.length && !(await notificationExists(g.db, key))) {
      const ej = viejas[0];
      await enqueueNotification(g.db, { user_id: g.user.id, kind: 'inversion', due_at: dueAt(g, 10), dedupe_key: key, payload: { title: '¿Cuánto valen hoy tus inversiones?', text: [`📈 *¿Cuánto valen hoy?*`, ...viejas.slice(0, 5).map((i) => `· ${i.name}: ${formatMoney(i.value_cents, { compact: true, currency: i.currency })} hace ${i.stale_days} días`), '', `Míralo en la app de tu banco y dime, por ejemplo: *"${ej.name.toLowerCase()} vale ${Math.round(ej.value_cents / 100)}"*. Así te calculo cómo te fue en el mes.`].join('\n'), emoji: '📈', href: '/inversiones', options: [{ id: 'notif:web:/inversiones', title: 'Actualizar en la web' }, { id: 'notif:ok', title: 'Después' }] } });
      sent = true;
    }
  }
  return sent;
}

// grupos de reto: el día 1, cómo quedó el mes que cerró (solo si hubo al menos dos con datos)
async function cierreGrupos(g: Gen): Promise<boolean> {
  if (!g.prefs.gamificacion || dayOfMonth(g.today) !== 1 || !slotOpen(g, 10)) return false;
  const groups = await listGroups(g.db, g.user.id);
  if (!groups.length) return false;
  const month = addMonths(monthOf(g.today), -1); let sent = false;
  for (const gr of groups) {
    const key = `grupo:${gr.id}:${g.user.id}:${month}`;
    if (await notificationExists(g.db, key)) continue;
    const rows = (await rankGroup(g.db, gr, g.user.id, month, g.now)).filter((r) => r.value);
    const me = rows.find((r) => r.me);
    if (rows.length < 2 || !me) continue;
    const unidad = (v: number | null) => (gr.goal === 'ahorro' ? `${v} %` : gr.goal === 'verdes' ? `${v} días en verde` : `${v} PL`);
    const title = me.pos === 1 ? `Ganaste ${monthLabel(month)} en ${gr.name}` : `Quedaste ${me.pos}.º en ${gr.name}`;
    await enqueueNotification(g.db, { user_id: g.user.id, kind: 'grupo', due_at: dueAt(g, 10), dedupe_key: key, payload: { title, text: [`🏆 *${gr.name}* · ${monthLabel(month)}`, title + (me.pos === 1 ? ' 🥇' : '.'), ...rows.slice(0, 3).map((r) => `${r.medal} ${r.me ? 'Tú' : r.alias}: ${unidad(r.value)}`), '', 'Hoy empieza de cero otra vez.'].join('\n'), emoji: '🏆', href: '/gamificacion?t=grupos', options: [{ id: 'grp:ver', title: 'Ver ranking' }] } });
    sent = true;
  }
  return sent;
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
  const today = todayYmd(now, user.timezone);
  const prefs = await getPrefs(db, user.id);
  const fromWhatsapp = String(source).startsWith('whatsapp');
  const channel = fromWhatsapp ? 'web' : 'whatsapp';
  // ingreso grande: ≥ 50 % del ingreso mensual declarado y no es el sueldo normal → "¿algo en mente? simúlalo"
  if (type === 'ingreso' && prefs.ingreso_grande && amount > 0 && status !== 'por_confirmar') {
    const inc = user.monthly_income_cents ?? 0;
    const cat = categoryId ? (await monthSummary(db, user, now)).idx.get(categoryId) : null;
    const esSueldo = cat ? /sueldo|salario/i.test(cat.name) && inc > 0 && amount <= inc * 1.15 : false;
    if (inc > 0 && amount >= inc * 0.5 && !esSueldo) {
      const n = await enqueueNotification(db, {
        user_id: user.id, kind: 'ingreso_grande', due_at: now, channel, dedupe_key: `ingreso_grande:${user.id}:${id}`,
        payload: { title: `Te llegaron ${S(amount)} extra`, text: `💰 *Te llegaron ${S(amount)}* (${Math.round((amount / inc) * 100)} % de tu ingreso del mes). Antes de decidir, ¿tienes algo en mente? Lo simulamos con tus números en "¿Me alcanza?". Si no, el plan: una parte al fondo, el resto sigue el presupuesto.`, emoji: '💰', href: '/asesor?t=alcanza', options: [{ id: 'notif:web:/asesor?t=alcanza', title: '🧮 ¿Me alcanza…?' }, { id: 'notif:ok', title: 'Seguir el plan' }], data: { tx_id: id, amount_cents: amount } }
      });
      if (n) out.push(n);
    }
    return out;
  }
  if (type !== 'gasto') return out;
  // +5 PL por día con registro (una vez al día; sábado y domingo ×1.5)
  await addPoints(db, user.id, 'registro', pointsFor('registro', esFinde(today)), today, 'Día con registro');
  if (status === 'por_confirmar' || amount <= 0) return out;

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
        const perDay = s.info.days_left > 0 ? Math.floor(left / s.info.days_left) : 0;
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

// ---------- Prio 12 · avisos del coach ----------

// "N sugerencias nuevas del coach → Asesor IA": a las 10:00, solo si hay sugerencias nuevas que aparecieron en las últimas 36 h
async function sugerenciasNuevas(g: Gen): Promise<boolean> {
  if (!g.prefs.sugerencias || !slotOpen(g, 10)) return false;
  const key = `sugerencias:${g.user.id}:${g.today}`;
  if (await notificationExists(g.db, key)) return false;
  const items = await generarSugerencias(g.db, g.user, g.now);
  const since = g.now.getTime() - 36 * 3600_000;
  const nuevas = items.filter((x) => x.status === 'nueva' && new Date(x.created_at).getTime() >= since);
  if (!nuevas.length) return false;
  const n = nuevas.length;
  const temas = nuevas.slice(0, 3).map((x) => x.title.replace(/^[^\w¿¡]+/u, '').split(':')[0].trim().toLowerCase()).join(', ');
  const text = [`💡 *${n} ${n === 1 ? 'sugerencia nueva' : 'sugerencias nuevas'} del coach*`, temas, n >= 2 ? `Esperan tu ok en Asesor IA: las aplicas o las descartas en un toque.` : `La ves en Asesor IA › Sugerencias, con cómo se calculó.`].join('\n');
  await enqueueNotification(g.db, { user_id: g.user.id, kind: 'sugerencias', due_at: dueAt(g, 10), dedupe_key: key, payload: { title: `${n} ${n === 1 ? 'sugerencia nueva' : 'sugerencias nuevas'} del coach`, text, emoji: '💡', href: '/asesor', options: [{ id: 'notif:web:/asesor', title: 'Ver sugerencias' }, { id: 'notif:ok', title: 'Después' }], data: { count: n, ids: nuevas.map((x) => x.id), temas } } });
  return true;
}

// Domingo 11:00: "tienes N por clasificar"
async function porClasificarDomingo(g: Gen): Promise<boolean> {
  if (!g.prefs.por_clasificar || weekdayOf(g.today) !== 0 || !slotOpen(g, 11)) return false;
  const key = `por_clasificar:${g.user.id}:${g.today}`;
  if (await notificationExists(g.db, key)) return false;
  const s = await monthSummary(g.db, g.user, g.now);
  const n = s.pending.por_clasificar;
  if (n <= 0) return false;
  const text = [`📥 *Tienes ${n} ${n === 1 ? 'movimiento' : 'movimientos'} por clasificar*`, `Sin categoría no entran al presupuesto ni a los reportes. Ábrelos en Transacciones o escríbeme "clasificar" y los vemos uno por uno.`].join('\n');
  await enqueueNotification(g.db, { user_id: g.user.id, kind: 'por_clasificar', due_at: dueAt(g, 11), dedupe_key: key, payload: { title: `${n} por clasificar`, text, emoji: '📥', href: '/transacciones?estado=por_clasificar', options: [{ id: 'notif:web:/transacciones?estado=por_clasificar', title: 'Clasificar' }, { id: 'notif:ok', title: 'Después' }], data: { count: n } } });
  return true;
}

// Actividad del espacio compartido: gastos que registró otra persona en las últimas 24 h (uno por espacio y pasada)
async function actividadCompartida(g: Gen): Promise<boolean> {
  if (!g.prefs.compartidos) return false;
  const spaces = await listSpaces(g.db, g.user.id).catch(() => []);
  if (!spaces.length) return false;
  let created = false;
  const since = g.now.getTime() - 24 * 3600_000;
  for (const sp of spaces) {
    const exps = (await listSpaceExpenses(g.db, sp.id, monthOf(g.today), g.tz)).filter((e) => e.payer_id !== g.user.id && new Date(e.created_at).getTime() >= since);
    if (!exps.length) continue;
    const latest = exps[0];
    const key = `compartido:${g.user.id}:${latest.id}`;
    if (await notificationExists(g.db, key)) continue;
    const e = latest;
    const otros = exps.length - 1;
    const title = `${e.payer_name} registró ${e.merchant ?? e.cat_name ?? 'un gasto'} ${S(e.amount_cents)}`;
    const text = [`👫 *${sp.emoji} ${sp.name}*`, `${e.payer_name} registró ${e.cat_emoji ?? '🧾'} ${e.merchant ?? e.cat_name ?? 'un gasto'} · ${S(e.amount_cents)}${otros ? ` y ${otros} más` : ''}.`, `Tu parte ya está en el balance del espacio.`].join('\n');
    await enqueueNotification(g.db, { user_id: g.user.id, kind: 'compartido', due_at: g.now, dedupe_key: key, channel: 'web', payload: { title, text, emoji: '👫', href: '/compartidos', options: [{ id: 'notif:web:/compartidos', title: 'Ver el espacio' }], data: { space_id: sp.id, expense_ids: exps.map((x) => x.id) } } });
    created = true;
  }
  return created;
}

// Cobro de préstamo pendiente: 9:00, 3 días antes y el mismo día del vencimiento
async function cobroPrestamo(g: Gen): Promise<boolean> {
  if (!g.prefs.prestamos || !slotOpen(g, 9)) return false;
  const loans = (await listLoans(g.db, g.user.id, { direction: 'me_deben', status: 'activo' })).filter((l) => l.due_date);
  let created = false;
  for (const l of loans) {
    const due = l.due_date!;
    const dias = Math.round((Date.parse(due) - Date.parse(g.today)) / 86400000);
    if (dias !== 3 && dias !== 0) continue;
    const key = `prestamo_cobro:${g.user.id}:${l.id}:${due}`;
    if (await notificationExists(g.db, key)) continue;
    const saldo = Math.max(0, l.amount_cents - l.paid_cents);
    if (saldo <= 0) continue;
    const title = dias === 3 ? `${l.person} te paga en 3 días` : `Hoy te paga ${l.person}`;
    const text = [`🤝 *${title}*`, `${S(saldo)} pendiente${l.installments ? ` (${l.installments} cuotas)` : ''}. Cuando te lo devuelva, dime "${l.person} me devolvió ${Math.round(saldo / 100)}" y lo registro como préstamo recuperado (entra, no es ingreso).`].join('\n');
    await enqueueNotification(g.db, { user_id: g.user.id, kind: 'prestamo_cobro', due_at: dueAt(g, 9), dedupe_key: key, payload: { title, text, emoji: '🤝', href: '/prestamos', options: [{ id: 'notif:web:/prestamos', title: 'Ver préstamos' }, { id: 'notif:ok', title: 'Ok' }], data: { loan_id: l.id, saldo_cents: saldo, days: dias } } });
    created = true;
  }
  return created;
}

// Corte de tarjeta: 3 días antes ("corta en 3 días, llevas X") y el día del corte ("hoy cerró, ¿coincide?")
async function corteTarjeta(g: Gen): Promise<boolean> {
  if (!g.prefs.tarjeta_corte || !slotOpen(g, 9)) return false;
  const cards = await cardsView(g.db, g.user, g.now).catch(() => []);
  let created = false;
  for (const c of cards) {
    if (!c.account.is_active || !c.cut_day || !c.current) continue;
    const cut = c.current.cut;
    const dias = Math.round((Date.parse(cut) - Date.parse(g.today)) / 86400000);
    if (dias === 3) {
      const key = `tarjeta_corte:${g.user.id}:${c.account.id}:${cut}`;
      if (await notificationExists(g.db, key)) continue;
      const text = [`💳 *Tu ${c.account.name} corta en 3 días* (${dayLabel(cut)})`, `Llevas ${S(c.current.total_cents)} en este ciclo${c.committed_monthly_cents ? ` (incluye ${S(c.committed_monthly_cents)} de cuotas)` : ''}. Lo que compres hasta el corte se paga el ${dayLabel(c.current.pay_date)}; lo de después, al mes siguiente.`].join('\n');
      await enqueueNotification(g.db, { user_id: g.user.id, kind: 'tarjeta_corte', due_at: dueAt(g, 9), dedupe_key: key, payload: { title: `${c.account.name} corta en 3 días · ${S(c.current.total_cents)}`, text, emoji: '💳', href: '/tarjetas', options: [{ id: 'notif:web:/tarjetas', title: 'Ver tarjeta' }], data: { account_id: c.account.id, cut, total_cents: c.current.total_cents } } });
      created = true;
    } else if (dias === 0) {
      const key = `tarjeta_cierre:${g.user.id}:${c.account.id}:${cut}`;
      if (await notificationExists(g.db, key)) continue;
      const text = [`📄 *Hoy cerró tu ${c.account.name}* (corte ${dayLabel(cut)})`, `Según LucaBot debes ${S(c.current.total_cents)} y se paga el ${dayLabel(c.current.pay_date)}. ¿Coincide con tu estado de cuenta? Si no, en Tarjetas › Ajustar lo que debes pones el total real.`].join('\n');
      await enqueueNotification(g.db, { user_id: g.user.id, kind: 'tarjeta_corte', due_at: dueAt(g, 9), dedupe_key: key, payload: { title: `Hoy cerró tu ${c.account.name}: ${S(c.current.total_cents)}`, text, emoji: '📄', href: '/tarjetas', options: [{ id: 'notif:ok', title: 'Sí, coincide' }, { id: 'notif:web:/tarjetas', title: 'Ajustar' }], data: { account_id: c.account.id, cut, total_cents: c.current.total_cents } } });
      created = true;
    }
  }
  return created;
}

// Sueldo que no llegó: el día siguiente al día de pago a las 9:00, si no hay ingreso real desde 2 días antes del día de pago
async function sueldoNoLlego(g: Gen): Promise<boolean> {
  if (!g.prefs.sueldo || !g.user.pay_day || !slotOpen(g, 9)) return false;
  const month = monthOf(g.today);
  const payDay = Math.min(g.user.pay_day, monthInfo(g.now, g.tz, month).days_in_month);
  const payDate = `${month}-${String(payDay).padStart(2, '0')}`;
  if (g.today !== addDays(payDate, 1)) return false;
  const key = `sueldo:${g.user.id}:${month}`;
  if (await notificationExists(g.db, key)) return false;
  const s = await monthSummary(g.db, g.user, g.now);
  const desde = dayOfMonth(addDays(payDate, -2));
  const hubo = s.income_by_day.slice(Math.max(0, desde - 1)).some((v) => v > 0);
  if (hubo) return false;
  const esperado = g.user.monthly_income_cents ?? 0;
  const text = [`💼 *No veo tu sueldo del ${payDay}*`, `${esperado ? `Esperaba ≈ ${S(esperado)}. ` : ''}Si ya llegó, dime "me llegó el sueldo" o regístralo en la web para que tu Libre se actualice. Si se atrasó, tu plan del mes sigue con el saldo que tienes.`].join('\n');
  await enqueueNotification(g.db, { user_id: g.user.id, kind: 'sueldo', due_at: dueAt(g, 9), dedupe_key: key, payload: { title: `No veo tu sueldo del ${payDay}`, text, emoji: '💼', href: '/nuevo?tipo=ingreso', options: [{ id: 'notif:web:/nuevo?tipo=ingreso', title: 'Registrarlo' }, { id: 'notif:ok', title: 'Aún no llega' }], data: { pay_day: payDay, expected_cents: esperado } } });
  return true;
}

// Seguimiento: aceptaste "pasar el sobrante al fondo" hace ≥ 2 días y no veo la transferencia a tus cuentas para guardar
async function seguimientoSugerencia(g: Gen): Promise<boolean> {
  if (!g.prefs.sugerencias || !slotOpen(g, 12)) return false;
  const items = (await listSuggestions(g.db, g.user.id)).filter((x) => x.rule_key.startsWith('sobrante:') && x.status === 'aplicada');
  let created = false;
  for (const x of items) {
    const key = `seguimiento:${g.user.id}:${x.id}`;
    const since = new Date(x.updated_at);
    if (g.now.getTime() - since.getTime() < 2 * 86400_000 || await notificationExists(g.db, key)) continue;
    const mt = await monthTotals(g.db, g.user.id, g.tz, { from: since, to: g.now }, []);
    if (mt.some((t) => t.saving_cents > 0)) continue;
    const monto = Number((x.data as { amount_cents?: number }).amount_cents ?? 0);
    const text = [`⏳ *Pasar ${S(monto)} al fondo*`, `Lo aceptaste el ${dayLabel(todayYmd(since, g.tz))}. *Aún no veo la transferencia.* ¿La hiciste? Si sí, regístrala como transferencia a tu cuenta para guardar y queda confirmada.`].join('\n');
    await enqueueNotification(g.db, { user_id: g.user.id, kind: 'seguimiento', due_at: dueAt(g, 12), dedupe_key: key, payload: { title: `Pasar ${S(monto)} al fondo: no veo la transferencia`, text, emoji: '⏳', href: '/nuevo?tipo=transferencia', options: [{ id: 'notif:web:/nuevo?tipo=transferencia', title: 'Registrarla' }, { id: 'notif:ok', title: 'Ya no' }], data: { suggestion_id: x.id, amount_cents: monto } } });
    created = true;
  }
  return created;
}

// Cambio de liga: una vez por liga alcanzada ("Subiste a Estratega")
async function cambioDeLiga(g: Gen): Promise<boolean> {
  if (!g.prefs.gamificacion) return false;
  const pts = await totalPoints(g.db, g.user.id);
  const l = leagueFor(pts);
  if (l.league.key === 'aprendiz') return false;
  const key = `liga:${g.user.id}:${l.league.key}`;
  if (await notificationExists(g.db, key)) return false;
  const text = [`🏆 *Subiste a ${l.league.emoji} ${l.league.name}*`, `Llevas ${pts.toLocaleString('en-US')} PL.${l.next ? ` Faltan ${l.to_next.toLocaleString('en-US')} para ${l.next.emoji} ${l.next.name}.` : ' Es la liga más alta.'}`].join('\n');
  await enqueueNotification(g.db, { user_id: g.user.id, kind: 'liga', due_at: g.now, dedupe_key: key, payload: { title: `Subiste a ${l.league.name}`, text, emoji: '🏆', href: '/gamificacion', options: [{ id: 'notif:web:/gamificacion', title: 'Ver mi liga' }], data: { points: pts, league: l.league.key } } });
  return true;
}

// Recordatorio de decisión a las 48 h (Asesor › ¿Me alcanza? › Esperar 48 h): global, no por usuario
export async function decisionesVencidas(db: Db, now = new Date()): Promise<number> {
  let n = 0;
  for (const d of await dueDecisions(db, now)) {
    const sim = d.simulation as { recommended?: string; paths?: { key: string; title: string }[] };
    const rec = sim.paths?.find((p) => p.key === sim.recommended)?.title ?? 'esperar';
    const text = [`⏳ *Hace 48 h querías comprar ${d.what} por ${S(d.amount_cents)}*`, `¿La sigues queriendo? Así quedaría hoy, con tus números actualizados, en "¿Me alcanza?". Camino recomendado entonces: ${rec}.`].join('\n');
    await enqueueNotification(db, { user_id: d.user_id, kind: 'decision', due_at: now, dedupe_key: `decision:${d.id}`, payload: { title: `¿Sigues queriendo ${d.what}?`, text, emoji: '⏳', href: '/asesor?t=alcanza', options: [{ id: 'notif:web:/asesor?t=alcanza', title: 'Ver simulación' }, { id: 'notif:ok', title: 'Ya no' }], data: { decision_id: d.id, amount_cents: d.amount_cents } } });
    await markDecisionReminded(db, d.id);
    n++;
  }
  return n;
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
  const buttons = (p.options ?? []).slice(0, 3).map((o) => ({ id: o.id, title: cut(o.title, 20) }));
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
