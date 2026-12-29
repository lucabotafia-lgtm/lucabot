import type { BotModule, BotCtx, BotApi } from './index.js';
// Módulo "notificaciones" en WhatsApp: /avisos, silenciar/activar avisos, botones de los avisos (notif:*), /retos, /racha, /puntos, /plan,
// y prender/apagar módulos ("apaga inversiones"). Solo este módulo edita este archivo.
import {
  listNotifications, markRead, getPrefs, setPrefs, type NotificationPrefs, totalPoints, leagueFor, listMedals, listChallenges, MEDALS, PL_ACTIONS,
  getUserSettings, setModulesOff, MODULE_DEFS, PLAN_NAME, PLANS, effectivePlan, trialActive, FREE_TX_LIMIT, BETA_ABIERTA, BETA_TEXT, txCountBetween, monthSummary, monthInfo, payCommitment, findCommitment,
  createChallenge, enqueueNotification, findTx, formatMoney, todayYmd, addDays, dayLabel, timeLabel, monthLabel
} from '@lucabot/core';
import { norm } from '../rules-parser.js';
import { challengeProgress } from '../../modules/notificaciones-motor.js';

const S = (c: number) => formatMoney(c, { compact: true });

const PREF_WORDS: { re: RegExp; key: keyof NotificationPrefs; label: string }[] = [
  { re: /cierre del? d[ií]a|resumen (del? )?d[ií]a|resumen diario/, key: 'cierre_dia', label: 'el cierre del día' },
  { re: /cierre de (la )?semana|resumen semanal/, key: 'cierre_semana', label: 'el cierre de semana' },
  { re: /presupuesto|topes?/, key: 'presupuesto', label: 'las alertas de presupuesto' },
  { re: /pagos? pr[óo]ximos?|pagos? por vencer|vencimientos?/, key: 'pago_proximo', label: 'los pagos próximos' },
  { re: /pagos? atrasados?|atrasos?/, key: 'pago_atrasado', label: 'los pagos atrasados' },
  { re: /metas?|aportes?/, key: 'meta_aporte', label: 'el recordatorio de aporte a metas' },
  { re: /reporte|mensual/, key: 'reporte_mensual', label: 'el reporte mensual' },
  { re: /48|regla/, key: 'regla_48h', label: 'la regla de 48 h' },
  { re: /rachas?|medallas?|ligas?|gamificaci[oó]n|puntos/, key: 'gamificacion', label: 'los avisos de rachas y medallas' }
];

export const module: BotModule = {
  name: 'notificaciones',
  menuLines: () => ['🔔 /avisos · tus últimos avisos', { text: '🏆 /retos · puntos, liga y retos', moduleKey: 'gamificacion' }],
  commands: [{ match: /^\/?(retos|racha|puntos|pl|liga|medallas|gamificacion)$/, moduleKey: 'gamificacion' }],

  async handleText(ctx, text, api) {
    const t = norm(text);
    if (/^\/?(avisos|notificaciones|mis avisos)$/.test(t)) { await avisos(ctx, api); return true; }
    const sil = t.match(/^(silencia(r)?|apaga(r)?|desactiva(r)?|quita(r)?|no (me )?(mandes|env[ií]es))\s+(el |la |los |las |mi |mis )?(.+)$/);
    if (sil) { if (await togglePref(ctx, api, sil[sil.length - 1], false)) return true; }
    const act = t.match(/^(activa(r)?|prende(r)?|enciende|manda(me)?|vuelve a mandar)\s+(el |la |los |las |mi |mis )?(.+)$/);
    if (act) { if (await togglePref(ctx, api, act[act.length - 1], true)) return true; }
    const hora = t.match(/^(cierre|cierra|ci[eé]rrame|manda(?:me)? el cierre|pon el cierre|cambia el cierre)\s+(?:el |del |de )?d[ií]a\s+a\s+las?\s+(\d{1,2})/);
    if (hora) {
      const h = Number(hora[2]);
      if (h < 18 || h > 23) { await api.reply(ctx, { text: 'El cierre del día va entre las 18:00 y las 23:00. Dime una hora en ese rango, por ejemplo "cierre del día a las 22".' }); return true; }
      await setPrefs(api.db, ctx.user.id, { cierre_dia: true, cierre_dia_hora: h });
      await api.db.query('update users set day_close_hour = $2 where id = $1', [ctx.user.id, h]);
      await api.reply(ctx, { text: `🌙 Listo: el cierre del día te llega a las ${h}:00. El día cuenta hasta las 11:59 pm, así que si gastas después igual se actualiza.` });
      return true;
    }
    // módulos: "apaga inversiones", "no uso tarjetas, sácalo", "prende reportes"
    const mod = matchModule(t);
    if (mod) { await toggleModule(ctx, api, mod.key, mod.on); return true; }
    if (/^\/?(retos|racha|puntos|pl|liga|medallas|gamificacion)$/.test(t)) { await progreso(ctx, api, t.replace('/', '')); return true; }
    if (/^\/?(plan|mi plan|planes)$/.test(t)) { await plan(ctx, api); return true; }
    return false;
  },

  async handleButton(ctx, id, api) {
    if (id === 'notificaciones:leer') { const n = await markRead(api.db, ctx.user.id); await api.reply(ctx, { text: n ? `✅ Marqué ${n} ${n === 1 ? 'aviso' : 'avisos'} como leídos.` : 'No tenías avisos sin leer.' }); return true; }
    if (id === 'notificaciones:prefs') { await api.reply(ctx, { text: `⚙️ Ajusta qué avisos recibes aquí: ${await api.loginLink(ctx.user.id, '/notificaciones?t=preferencias')}\nTambién por chat: "silencia el cierre del día", "activa el reporte mensual", "cierre del día a las 22".` }); return true; }
    if (!id.startsWith('notif:')) return false;
    const parts = id.split(':');
    const what = parts[1];
    if (what === 'ok') { await api.reply(ctx, { text: 'Listo 👍' }); return true; }
    if (what === 'web') { await api.reply(ctx, { text: `Ábrelo aquí: ${await api.loginLink(ctx.user.id, parts.slice(2).join(':'))}` }); return true; }
    if (what === 'dia' || what === 'semana' || what === 'mes') {
      const s = await monthSummary(api.db, ctx.user, api.now());
      if (what === 'dia') { await api.reply(ctx, { text: `📅 *Hoy* · ${dayLabel(ctx.today)}\nGastado ${S(s.today.spent_cents)} de ${S(s.today.goal_cents)} (${s.today.pct} %)\nLibre para gastar: ${S(s.libre_cents)} · ${S(s.libre_per_day_cents)} por día\nDetalle: ${await api.loginLink(ctx.user.id, '/flujo?p=hoy')}` }); return true; }
      if (what === 'semana') { await api.reply(ctx, { text: `📆 Tu semana, día por día: ${await api.loginLink(ctx.user.id, '/flujo?p=7dias')}` }); return true; }
      await api.reply(ctx, { text: `📊 *${capital(monthLabel(s.info.month))}* · día ${s.info.day} de ${s.info.days_in_month}\nEntró ${S(s.income_cents)} · Salió ${S(s.expense_cents)}\n${s.status.title}: ${s.status.detail}\nCompleto: ${await api.loginLink(ctx.user.id, '/flujo?p=mes')}` });
      return true;
    }
    if (what === 'pagado') {
      const [, , cid, period] = parts;
      const c = await findCommitment(api.db, ctx.user.id, cid);
      if (!c) { await api.reply(ctx, { text: 'Ese compromiso ya no existe.' }); return true; }
      await payCommitment(api.db, ctx.user.id, cid, period, null);
      await api.reply(ctx, { text: `✅ ${c.emoji} ${c.name} marcado como pagado. Si quieres que cuente como gasto del mes, escríbeme el monto: "${c.name.toLowerCase()} ${Math.round(c.amount_cents / 100)}".` });
      return true;
    }
    if (what === '48h') {
      const tx = await findTx(api.db, ctx.user.id, parts[2]);
      const due = new Date(api.now().getTime() + 48 * 3600_000);
      await enqueueNotification(api.db, {
        user_id: ctx.user.id, kind: 'regla_48h', due_at: due, dedupe_key: `regla_48h_seg:${ctx.user.id}:${parts[2]}`,
        payload: { title: `¿Sigues conforme con ${tx ? S(tx.amount_home_cents) : 'ese gasto grande'}?`, text: `⏳ Pasaron 48 h desde ${tx ? `${tx.merchant ?? tx.payee ?? 'el gasto'} de ${S(tx.amount_home_cents)}` : 'ese gasto grande'}. ¿Sigues conforme o lo devuelves/ajustas? Si fue un error, dime "borra el último" y lo quito.`, emoji: '⏳', href: '/transacciones', options: [{ id: 'notif:ok', title: 'Sigo conforme' }, { id: 'notif:web:/transacciones', title: 'Revisar' }] }
      });
      await api.reply(ctx, { text: `⏳ Listo, te escribo el ${dayLabel(todayYmd(due, ctx.tz))} a las ${timeLabel(due, ctx.tz)} para que lo veas con calma.` });
      return true;
    }
    if (what === 'reto' && parts[2] === 'verdes') {
      const active = await listChallenges(api.db, ctx.user.id, 'en_curso');
      if (active.some((c) => c.kind === 'dias_verdes')) { await api.reply(ctx, { text: 'Ya tienes un reto de días en verde en curso. ¡Dale!' }); return true; }
      const ch = await createChallenge(api.db, ctx.user.id, { name: '7 días en verde', kind: 'dias_verdes', target_days: 7, start_date: ctx.today, end_date: addDays(ctx.today, 6), points: 20 });
      await api.reply(ctx, { text: `🎯 Reto *${ch.name}* en curso hasta el ${dayLabel(ch.end_date)}. Te cuento cómo vas en cada cierre del día. Cumplirlo da +${ch.points} PL.` });
      return true;
    }
    return false;
  }
};

async function avisos(ctx: BotCtx, api: BotApi) {
  const items = await listNotifications(api.db, ctx.user.id, { limit: 5 }, api.now());
  if (!items.length) { await api.reply(ctx, { text: '🔔 Aún no tienes avisos. Te llegará el cierre del día a las 21:00 (puedes cambiarlo: "cierre del día a las 22").' }); return; }
  const lines = items.map((n) => `${n.read_at ? '·' : '•'} ${n.payload.emoji ?? '🔔'} ${n.payload.title} · ${dayLabel(todayYmd(new Date(n.due_at), ctx.tz))} ${timeLabel(new Date(n.due_at), ctx.tz)}`);
  const unread = items.filter((n) => !n.read_at).length;
  await api.reply(ctx, {
    text: `🔔 *Tus últimos avisos*${unread ? ` · ${unread} sin leer` : ''}\n${lines.join('\n')}\n\nPara silenciar uno: "silencia el cierre del día". Para ver todos: ${await api.loginLink(ctx.user.id, '/notificaciones')}`,
    buttons: [{ id: 'notificaciones:leer', title: 'Marcar leídos' }, { id: 'notificaciones:prefs', title: 'Preferencias' }]
  });
}

async function togglePref(ctx: BotCtx, api: BotApi, what: string, on: boolean): Promise<boolean> {
  const w = norm(what);
  if (/^(todos?|todas?) (los |las )?(avisos|notificaciones)$/.test(w) || /^(avisos|notificaciones)$/.test(w)) {
    const patch: Partial<NotificationPrefs> = {};
    for (const p of PREF_WORDS) patch[p.key] = on as never;
    await setPrefs(api.db, ctx.user.id, patch);
    await api.reply(ctx, { text: on ? '🔔 Listo, prendí todos los avisos.' : '🔕 Listo, silencié todos los avisos. Cuando quieras alguno de vuelta: "activa el cierre del día".' });
    return true;
  }
  const hit = PREF_WORDS.find((p) => p.re.test(w));
  if (!hit) return false;
  await setPrefs(api.db, ctx.user.id, { [hit.key]: on });
  await api.reply(ctx, { text: on ? `🔔 Listo, ${hit.label} vuelve a llegarte.` : `🔕 Listo, silencié ${hit.label}. Lo prendes cuando quieras: "activa ${hit.label}".` });
  return true;
}

function matchModule(t: string): { key: string; on: boolean } | null {
  const m = t.match(/^(apaga|desactiva|quita|saca|no uso|prende|activa|enciende|pon)\s+(el |la |los |las |m[oó]dulo )?([a-záéíóúñ ]+?)(,? s[aá]calo| del men[uú]| por favor)?$/);
  if (!m) return null;
  const on = /^(prende|activa|enciende|pon)$/.test(m[1]);
  const name = norm(m[3]);
  const def = MODULE_DEFS.find((d) => norm(d.label) === name || norm(d.key) === name || name.includes(norm(d.key)));
  return def ? { key: def.key, on } : null;
}

async function toggleModule(ctx: BotCtx, api: BotApi, key: string, on: boolean) {
  const s = await getUserSettings(api.db, ctx.user.id);
  const def = MODULE_DEFS.find((d) => d.key === key)!;
  const off = on ? s.modules_off.filter((k) => k !== key) : [...new Set([...s.modules_off, key])];
  await setModulesOff(api.db, ctx.user.id, off);
  await api.reply(ctx, { text: on ? `🧩 Listo: prendí *${def.emoji} ${def.label}*. Vuelve a su lugar en el menú.` : `🧩 Listo: apagué *${def.emoji} ${def.label}*. Ya no aparece en el menú ni en tus avisos; tus datos siguen ahí. Si lo quieres de vuelta, dime "prende ${def.label.toLowerCase()}".` });
}

async function progreso(ctx: BotCtx, api: BotApi, cmd: string) {
  const now = api.now();
  const [points, s, settings] = await Promise.all([totalPoints(api.db, ctx.user.id), monthSummary(api.db, ctx.user, now), getUserSettings(api.db, ctx.user.id)]);
  const lg = leagueFor(points);
  if (cmd === 'racha') {
    // patrón por día de la semana: en qué día se rompe más la racha (días rojos del mes por día de semana)
    const DOW = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
    const rojos = new Map<number, number>();
    for (let d = 1; d <= s.info.day; d++) if (s.day_colors[d - 1] === 'rojo') { const w = new Date(`${s.info.month}-${String(d).padStart(2, '0')}T12:00:00Z`).getUTCDay(); rojos.set(w, (rojos.get(w) ?? 0) + 1); }
    const peor = [...rojos.entries()].sort((a, b) => b[1] - a[1])[0];
    const patron = peor ? `Patrón: los ${DOW[peor[0]]} son tu día flojo (${peor[1]} en rojo este mes).` : 'Sin días en rojo este mes 💪';
    await api.reply(ctx, { text: `🔥 ${s.streak_days} ${s.streak_days === 1 ? 'día' : 'días'} seguidos en verde · récord ${Math.max(settings.streak_record, s.streak_days)}.\nEste mes: ${s.day_colors.slice(0, s.info.day).filter((c) => c === 'verde').length} de ${s.info.day} días en verde.\n${patron}`, buttons: [{ id: 'notif:reto:verdes', title: 'Reto: 7 verdes' }, { id: 'notif:web:/gamificacion', title: 'Ver todo' }] });
    return;
  }
  if (cmd === 'medallas') {
    const meds = await listMedals(api.db, ctx.user.id);
    const lines = meds.length ? meds.map((m) => { const d = MEDALS[m.medal as keyof typeof MEDALS]; return `${d.emoji} ${capital(monthLabel(m.month))}: ${d.name}`; }) : ['Aún no tienes medallas: la primera llega al cerrar este mes.'];
    await api.reply(ctx, { text: `🏅 *Tus medallas*\n${lines.join('\n')}\n${await api.loginLink(ctx.user.id, '/gamificacion?t=medallas')}` });
    return;
  }
  const retos = await listChallenges(api.db, ctx.user.id, 'en_curso');
  const retoLines: string[] = [];
  for (const ch of retos) { const p = await challengeProgress(api.db, ctx.user, ch, ctx.today, now); retoLines.push(`🎯 ${ch.name}: ${p.done} de ${p.target}`); }
  const how = PL_ACTIONS.slice(0, 4).map((a) => `${a.label} +${a.points}`).join(' · ');
  await api.reply(ctx, {
    text: [`🏆 *Tu progreso* · ${lg.league.emoji} ${lg.league.name} · *${points.toLocaleString('en-US')} PL*`, lg.next ? `Faltan ${lg.to_next.toLocaleString('en-US')} PL para ${lg.next.name}` : 'Estás en la liga más alta 👑', `🔥 Racha: ${s.streak_days} ${s.streak_days === 1 ? 'día' : 'días'} en verde · récord ${Math.max(settings.streak_record, s.streak_days)}`, ...(retoLines.length ? retoLines : ['Sin retos en curso.']), '', `Cómo ganar PL: ${how}`, await api.loginLink(ctx.user.id, '/gamificacion')].join('\n'),
    buttons: [{ id: 'notif:reto:verdes', title: 'Reto: 7 verdes' }, { id: 'notif:web:/gamificacion', title: 'Ver todo' }]
  });
}

async function plan(ctx: BotCtx, api: BotApi) {
  const s = await getUserSettings(api.db, ctx.user.id);
  const pu = { plan: s.plan, plan_trial_until: s.plan_trial_until };
  const eff = effectivePlan(pu);
  const info = monthInfo(api.now(), ctx.tz);
  const used = await txCountBetween(api.db, ctx.user.id, info.start, info.end);
  const p = PLANS.find((x) => x.key === eff)!;
  const lines = [`💎 *Mi plan: ${PLAN_NAME[eff]}*${trialActive(pu) ? ` (prueba hasta el ${dayLabel(todayYmd(new Date(s.plan_trial_until!), ctx.tz))})` : ''} · ${p.price_label}`, ...p.features.map((f) => `· ${f}`)];
  if (BETA_ABIERTA) lines.push('', `🧪 ${BETA_TEXT}: sin topes ni candados mientras dure la beta.`);
  else if (eff === 'free') lines.push('', `Transacciones este mes: ${used} de ${FREE_TX_LIMIT}.`);
  lines.push('', `Planes y detalles: ${await api.loginLink(ctx.user.id, '/plan')}`);
  await api.reply(ctx, { text: lines.join('\n') });
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
