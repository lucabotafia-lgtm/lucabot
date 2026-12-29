import type { BotModule, BotCtx, BotApi } from './index.js';
import type { OutMessage } from '../../wa/types.js';
import {
  listGoalsExt, findGoalExt, createGoalExt, updateGoalExt, addGoalContribution, goalCommitments, goalPeriodOf, goalViewExt, suggestGoalAmounts,
  listLoans, loanView, loansSummary, cardsView, calendarView, monthSummary, findCommitment,
  parseAmount, formatMoney, normalizeText, addDays, addMonths, monthLastDay, monthOf, dayLabel, dayLongLabel, type UserRow, type Db
} from '@lucabot/core';
import { aportarMeta, crearPrestamo, pagarPrestamo, pagarTarjeta } from '../../modules/metas.js';
import { cut } from '../../wa/transports.js';

// Módulo "metas" en WhatsApp: metas de ahorro, calendario de pagos, préstamos y tarjetas. Ids de botón con prefijo "metas:".
// "pagué la tarjeta bbva 500" y "pagué el alquiler" ya los atiende el bot base (no se duplican aquí).

const S = (c: number) => formatMoney(c, { compact: true });
const N = (c: number) => formatMoney(Math.round(c)).replace(/^(-?)\D+/, '$1');
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const MES_ALIAS: Record<string, number> = { setiembre: 8, sep: 8, set: 8, ene: 0, feb: 1, mar: 2, abr: 3, may: 4, jun: 5, jul: 6, ago: 7, oct: 9, nov: 10, dic: 11 };

/** "julio" → último día de julio (del año que viene si ya pasó); "6 meses" → hoy + 6 meses; "15/08" → esa fecha */
export function parseDeadline(hint: string | undefined, today: string): string | null {
  if (!hint) return null;
  const h = normalizeText(hint).replace(/^(en|para|hasta)\s+/, '');
  const rel = h.match(/^(\d+)\s+mes(?:es)?$/);
  if (rel) return monthLastDay(addMonths(monthOf(today), Number(rel[1])));
  const dm = h.match(/^(\d{1,2})[\/-](\d{1,2})(?:[\/-](\d{2,4}))?$/);
  if (dm) { let y = dm[3] ? Number(dm[3]) : Number(today.slice(0, 4)); if (y < 100) y += 2000; return `${y}-${dm[2].padStart(2, '0')}-${dm[1].padStart(2, '0')}`; }
  const idx = MESES.indexOf(h) >= 0 ? MESES.indexOf(h) : MES_ALIAS[h] ?? -1;
  if (idx < 0) return null;
  let y = Number(today.slice(0, 4));
  const m = `${y}-${String(idx + 1).padStart(2, '0')}`;
  if (monthLastDay(m) <= today) y++;
  return monthLastDay(`${y}-${String(idx + 1).padStart(2, '0')}`);
}

const RITMO_LABEL = { mensual: 'al mes', semanal: 'a la semana', diario: 'al día' } as const;

function capital(s: string): string { return s.charAt(0).toUpperCase() + s.slice(1); }

async function findGoalByName(db: Db, userId: string, hint: string) {
  const h = normalizeText(hint).replace(/^(la|el|mi)\s+(meta\s+)?/, '').replace(/^meta\s+/, '');
  const goals = (await listGoalsExt(db, userId)).filter((g) => g.status !== 'completada');
  return goals.find((g) => normalizeText(g.name) === h) ?? goals.find((g) => normalizeText(g.name).includes(h) || h.includes(normalizeText(g.name))) ?? null;
}

function ritmoButtons(goalId: string, s: ReturnType<typeof suggestGoalAmounts>) {
  return [
    { id: `metas:ritmo:${goalId}:mensual:${s.mensual}`, title: `Mensual · ${N(s.mensual)}` },
    { id: `metas:ritmo:${goalId}:semanal:${s.semanal}`, title: `Semanal · ${N(s.semanal)}` },
    { id: `metas:ritmo:${goalId}:diario:${s.diario}`, title: `Diario · ${N(s.diario)}` }
  ];
}

async function metasList(db: Db, user: UserRow, today: string): Promise<OutMessage> {
  const goals = await listGoalsExt(db, user.id);
  const activas = goals.filter((g) => g.status !== 'completada');
  if (!activas.length) return { text: '🏁 Todavía no tienes metas. Escríbeme por ejemplo *"meta cusco 2000 julio"* y te propongo cuánto apartar al mes, a la semana o al día.' };
  const gc = await goalCommitments(db, user, monthOf(today));
  const lines = activas.map((g) => {
    const v = goalViewExt(g, today);
    const pend = gc.items.filter((i) => i.goal.id === g.id && i.due <= today).reduce((s, i) => s + i.pending_cents, 0);
    const est = g.status === 'pausada' ? ' · ⏸ pausada' : pend > 0 ? ` · falta aportar ${S(pend)}` : '';
    return `${g.emoji} *${g.name}* · ${v.pct} % (${S(g.saved_cents)} de ${S(g.target_cents)})${v.days_left !== null && v.days_left >= 0 ? ` · faltan ${v.days_left} días` : ''}\n   ${g.period_cents > 0 ? `${S(g.period_cents)} ${RITMO_LABEL[g.rhythm]}` : 'sin ritmo'}${est}`;
  });
  const completas = goals.filter((g) => g.status === 'completada').length;
  const pendTotal = gc.pending_cents;
  const btns = activas.filter((g) => g.status === 'activa').slice(0, 3).map((g) => ({ id: `metas:aporte:${g.id}`, title: cut(`Aportar ${g.name}`, 20) }));
  return {
    text: `🏁 *Tus metas*\n${lines.join('\n')}${completas ? `\n✅ ${completas} completada${completas === 1 ? '' : 's'}` : ''}${pendTotal > 0 ? `\n\nEste mes faltan ${S(pendTotal)} de aportes: ya están descontados de tu Libre.` : ''}`,
    ...(btns.length ? { buttons: btns } : {})
  };
}

async function calendarioMsg(db: Db, user: UserRow, api: BotApi, today: string): Promise<OutMessage> {
  const now = api.now();
  const cal = await calendarView(db, user, monthOf(today), (m) => monthSummary(db, user, now, m), now);
  const prox = cal.upcoming.filter((p) => p.kind !== 'tarjeta' || p.note === 'pago').filter((p) => p.due <= addDays(today, 7));
  const lines: string[] = [];
  // cuadrícula de bolitas por semana (lunes a domingo) del mes, días en verde y meta del día
  const s = await monthSummary(db, user, now);
  const DOT: Record<string, string> = { verde: '🟢', amarillo: '🟡', rojo: '🔴' };
  const firstDow = (new Date(`${monthOf(today)}-01T12:00:00Z`).getUTCDay() + 6) % 7; // 0 = lunes
  const cells: string[] = Array(firstDow).fill('　');
  const todayDay = Number(today.slice(8, 10));
  for (let d = 1; d <= s.info.days_in_month; d++) cells.push(d > todayDay ? '⚪' : DOT[s.day_colors[d - 1]] ?? '⚪');
  const weeks: string[] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7).join(''));
  const verdes = s.day_colors.slice(0, todayDay).filter((c) => c === 'verde').length;
  lines.push(`📆 *${capital(monthOf(today) === s.info.month ? MESES[Number(s.info.month.slice(5, 7)) - 1] : s.info.month)}* · L M X J V S D\n${weeks.join('\n')}\nDías en verde: ${verdes} de ${todayDay}${s.today.has_goal ? ` · meta de hoy ${S(s.today.goal_cents)} (llevas ${S(s.today.spent_cents)})` : '. Arma tu presupuesto y te pinto cada día'}`);
  if (cal.overdue.length) {
    lines.push(`🔴 *Atrasados*\n${cal.overdue.map((p) => `• ${p.emoji} ${p.name} · venció ${dayLabel(p.due)} · ${S(p.amount_cents)}`).join('\n')}`);
  }
  lines.push(prox.length ? `📅 *Próximos 7 días*\n${prox.map((p) => `• ${dayLabel(p.due)} · ${p.emoji} ${p.name}${p.amount_cents ? ` · ${S(p.amount_cents)}` : ''}`).join('\n')}` : '📅 No tienes pagos en los próximos 7 días.');
  lines.push(`🔥 Racha: ${cal.streak_days} día${cal.streak_days === 1 ? '' : 's'} en verde · récord ${cal.record_days}`);
  const btns = cal.overdue.slice(0, 2).filter((p) => p.kind === 'compromiso').map((p) => ({ id: `metas:pagar:${p.id}:${p.period}`, title: cut(`Pagué ${p.name}`, 20) }));
  return { text: lines.join('\n\n'), ...(btns.length ? { buttons: btns } : {}) };
}

async function prestamosMsg(db: Db, user: UserRow, today: string): Promise<OutMessage> {
  const loans = (await listLoans(db, user.id, { status: 'activo' })).map((l) => loanView(l, today));
  if (!loans.length) return { text: '🤝 No tienes préstamos pendientes. Escríbeme *"le presté 200 a Carlos"* o *"Carlos me pagó 50"* y lo llevo por ti.' };
  const sum = await loansSummary(db, user.id);
  const md = loans.filter((l) => l.direction === 'me_deben');
  const db_ = loans.filter((l) => l.direction === 'debo');
  // los que vienen de una tarjeta adicional (compartidos) llevan la etiqueta de su espacio
  const line = (l: typeof loans[number]) => `• ${l.person} · ${S(l.balance_cents)}${l.due_date ? ` · ${l.overdue ? '⚠️ venció' : 'vence'} ${dayLabel(l.due_date)}` : ''}${l.space_name ? ` · ${l.space_emoji ?? '👥'} ${l.space_name}` : ''}`;
  const parts = [`🤝 *Préstamos*`];
  if (md.length) parts.push(`📥 *Te deben ${S(sum.me_deben_cents)}*\n${md.map(line).join('\n')}`);
  if (db_.length) parts.push(`📤 *Debes ${S(sum.debo_cents)}*\n${db_.map(line).join('\n')}`);
  const btns = md.slice(0, 3).map((l) => ({ id: `metas:recordar:${l.id}`, title: cut(`Recordar a ${l.person}`, 20) }));
  return { text: parts.join('\n\n'), ...(btns.length ? { buttons: btns } : {}) };
}

async function tarjetasMsg(db: Db, user: UserRow, now: Date): Promise<OutMessage> {
  const cards = await cardsView(db, user, now);
  if (!cards.length) return { text: '💳 No tienes tarjetas de crédito registradas. Agrégala desde la web en *Más › Tarjetas* (banco, línea, día de corte y de pago).' };
  const lines = cards.map((c) => {
    const due = c.closed?.pending_cents ?? 0;
    const cuotas = c.installments.length;
    return `💳 *${c.account.name}* · deuda ${S(c.debt_cents)}\n   a pagar ${due > 0 ? `${S(due)} · vence ${dayLabel(c.closed!.pay_date)}` : 'nada este mes'}${cuotas ? ` · ${cuotas} compra${cuotas === 1 ? '' : 's'} en cuotas (${S(c.committed_monthly_cents)}/mes)` : ''}${c.current ? `\n   ciclo actual: ${S(c.current.purchases_cents)} · corte ${dayLabel(c.current.cut)}` : ''}`;
  });
  const first = cards[0];
  const btns = cards.filter((c) => (c.closed?.pending_cents ?? 0) > 0).slice(0, 1).map((c) => ({ id: `metas:tarjeta:pagar:${c.account.id}`, title: cut(`Pagar ${c.account.name.replace(/^cr[ée]dito\s+/i, '')}`, 20) }));
  btns.push({ id: `fr:tarj:meses:${first.account.id}`, title: 'Mes a mes' }, { id: `fr:tarj:personas:${first.account.id}`, title: 'Por persona' });
  return { text: `💳 *Tarjetas*\n${lines.join('\n')}\n\nPara registrar un pago: *"pagué 500 de la ${normalizeText(first.account.name).split(' ').pop()}"* o *"pagué la tarjeta ${normalizeText(first.account.bank ?? first.account.name).replace(/^tarjeta\s+/, '')} 500"*.`, buttons: btns.slice(0, 3) };
}

export const module: BotModule = {
  name: 'metas',
  menuLines: () => [
    { text: '🏁 /metas · tus metas de ahorro', moduleKey: 'metas' }, { text: '📅 /calendario · pagos de la semana', moduleKey: 'calendario' },
    { text: '🤝 /prestamos · me deben y debo', moduleKey: 'prestamos' }, { text: '💳 /tarjetas · corte, pago y cuotas', moduleKey: 'tarjetas' }
  ],
  commands: [
    { match: /^\/?(metas|mis metas)$/, moduleKey: 'metas' },
    { match: /^\/?(calendario|pagos de la semana|que pagos tengo|qué pagos tengo)$/, moduleKey: 'calendario' },
    { match: /^\/?(prestamos|mis prestamos|quien me debe|quienes me deben)$/, moduleKey: 'prestamos' },
    { match: /^\/?(tarjetas|mis tarjetas|tarjeta)$/, moduleKey: 'tarjetas' }
  ],

  async handleText(ctx: BotCtx, text: string, api: BotApi): Promise<boolean> {
    const db = api.db;
    const t = normalizeText(text).replace(/\s+/g, ' ');
    const today = ctx.today;

    // ---- comandos ----
    if (/^\/?(metas|mis metas)$/.test(t)) { await api.reply(ctx, await metasList(db, ctx.user, today)); return true; }
    if (/^\/?(calendario|pagos de la semana|que pagos tengo|qué pagos tengo)$/.test(t)) { await api.reply(ctx, await calendarioMsg(db, ctx.user, api, today)); return true; }
    if (/^\/?(prestamos|mis prestamos|quien me debe|quienes me deben)$/.test(t)) { await api.reply(ctx, await prestamosMsg(db, ctx.user, today)); return true; }
    if (/^\/?(tarjetas|mis tarjetas|tarjeta)$/.test(t)) { await api.reply(ctx, await tarjetasMsg(db, ctx.user, api.now())); return true; }

    // ---- crear meta: "meta cusco 2000 julio" · "quiero ahorrar 2000 para cusco en julio" · "ahorrar 2000 para cusco" ----
    let m = t.match(/^\/?(?:nueva\s+)?meta\s+(.+?)\s+(?:s\/\.?\s*)?(\d[\d.,]*)(?:\s*soles)?(?:\s+(?:para|en|hasta)\s+(.+)|\s+((?:en\s+)?(?:enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)|\d{1,2}\s+meses))?$/)
      ?? (() => { const x = t.match(/^(?:quiero\s+)?(?:ahorrar|juntar|guardar)\s+(?:s\/\.?\s*)?(\d[\d.,]*)(?:\s*soles)?\s+para\s+(.+?)(?:\s+(?:en|para|hasta)\s+(\w+(?:\s+meses?)?|\d{1,2}[\/-]\d{1,2}(?:[\/-]\d{2,4})?))?$/); return x ? [x[0], x[2], x[1], x[3]] as RegExpMatchArray : null; })()
      // "quiero ahorrar para cusco, 2000 para julio" (orden del Preview)
      ?? (() => { const x = t.match(/^(?:quiero\s+)?(?:ahorrar|juntar|guardar)\s+para\s+(?:el\s+|la\s+|un\s+|una\s+)?(.+?)[,:]?\s+(?:s\/\.?\s*)?(\d[\d.,]*)(?:\s*soles)?(?:\s+(?:en|para|hasta)\s+(\w+(?:\s+meses?)?|\d{1,2}[\/-]\d{1,2}(?:[\/-]\d{2,4})?))?$/); return x ? [x[0], x[1], x[2], x[3]] as RegExpMatchArray : null; })();
    if (m) {
      const amount = parseAmount(m[2]);
      if (amount && amount > 0) {
        const name = capital(m[1].replace(/^(para|de|el|la|mi)\s+/, '').trim());
        const deadline = parseDeadline(m[3] ?? m[4], today);
        const target = Math.round(amount * 100);
        const g = await createGoalExt(db, ctx.user.id, { name, target_cents: target, deadline, rhythm: 'mensual', period_cents: 0, account_id: null });
        const sug = suggestGoalAmounts(target, 0, deadline, today);
        const hasta = deadline ? ` para el ${dayLongLabel(deadline)}` : '';
        await api.reply(ctx, {
          text: `🏁 Meta *${name}* · ${S(target)}${hasta}.\n¿A qué ritmo lo apartas? Te sugiero:\n• Mensual · ${S(sug.mensual)} (${sug.periods.mensual} ${sug.periods.mensual === 1 ? 'mes' : 'meses'})\n• Semanal · ${S(sug.semanal)} (${sug.periods.semanal} semanas)\n• Diario · ${S(sug.diario)} (${sug.periods.diario} días)\n\nEl aporte se descuenta de tu Libre para gastar antes que nada.`,
          buttons: ritmoButtons(g.id, sug)
        });
        return true;
      }
    }

    // ---- aportar: "aporté 200 a cusco" · "puse 200 en la meta cusco" · "ahorré 200 para cusco" ----
    m = t.match(/^(?:aporte|aporto|puse|guarde|ahorre|abone|meti|deposite)\s+(?:s\/\.?\s*)?(\d[\d.,]*)(?:\s*soles)?\s+(?:a|para|en)\s+(.+)$/);
    if (m) {
      const g = await findGoalByName(db, ctx.user.id, m[2]);
      const amount = parseAmount(m[1]);
      if (g && amount && amount > 0) {
        const r = await aportarMeta(db, ctx.user, g.id, Math.round(amount * 100), { source: 'whatsapp_texto', now: api.now() });
        const v = goalViewExt(r.goal, today);
        const done = r.goal.status === 'completada';
        await api.reply(ctx, { text: `${done ? '🎉' : '✅'} Aporte de ${S(Math.round(amount * 100))} a *${g.name}*${r.to_account ? ` (a ${r.to_account.name})` : ''}.\n${g.emoji} Vas ${v.pct} %: ${S(r.goal.saved_cents)} de ${S(r.goal.target_cents)}${done ? '\n¡Meta completada! 🏆' : v.left_cents > 0 ? ` · faltan ${S(v.left_cents)}` : ''}${v.eta && !done ? `\nA este ritmo llegas el ${dayLabel(v.eta)}${v.on_track === false && g.deadline ? ' (después de tu fecha: sube el aporte)' : ''}` : ''}` });
        return true;
      }
      // sin meta con ese nombre: lo atiende el bot base (puede ser una transferencia a ahorro)
    }

    // ---- préstamos ----
    // "le presté 200 a carlos" / "presté 200 a carlos"
    m = t.match(/^(?:le\s+)?preste\s+(?:s\/\.?\s*)?(\d[\d.,]*)(?:\s*soles)?\s+a\s+(?:mi\s+)?(.+?)(?:\s+(?:para|hasta)\s+(?:el\s+)?(.+))?$/);
    if (m) {
      const amount = parseAmount(m[1]);
      if (amount && amount > 0) {
        const l = await crearPrestamo(db, ctx.user, { person: capital(m[2].trim()), direction: 'me_deben', amount_cents: Math.round(amount * 100), due_date: parseDeadline(m[3], today) }, 'whatsapp_texto', api.now());
        await api.reply(ctx, {
          text: `🤝 Anotado: le prestaste ${S(l.amount_cents)} a *${l.person}*${l.due_date ? ` · te lo devuelve el ${dayLabel(l.due_date)}` : ''}.\nSalió de tu cuenta pero no cuenta como gasto de tu presupuesto. Cuando te pague, escríbeme "${l.person} me pagó ${N(l.amount_cents)}".${l.due_date ? '' : '\n¿Para cuándo te lo devuelve?'}`,
          buttons: l.due_date ? [{ id: `metas:recordar:${l.id}`, title: 'Texto para recordar' }] : [{ id: `fr:pf:${l.id}:7`, title: 'Esta semana' }, { id: `fr:pf:${l.id}:fin`, title: 'Fin de mes' }, { id: `fr:pf:${l.id}:no`, title: 'Sin fecha' }]
        });
        return true;
      }
    }
    // "carlos me prestó 300" / "me prestó carlos 300" / "me prestaron 300 (carlos)"
    m = t.match(/^(.+?)\s+me\s+presto\s+(?:s\/\.?\s*)?(\d[\d.,]*)(?:\s*soles)?$/) ?? (() => { const x = t.match(/^me\s+presto\s+(.+?)\s+(?:s\/\.?\s*)?(\d[\d.,]*)(?:\s*soles)?$/); return x; })()
      ?? (() => { const x = t.match(/^me\s+prest(?:o|aron)\s+(?:s\/\.?\s*)?(\d[\d.,]*)(?:\s*soles)?(?:\s+(?:a\s+)?(?:mi\s+)?(.+))?$/); return x ? [x[0], x[2] ?? 'alguien', x[1]] as RegExpMatchArray : null; })();
    if (m) {
      const amount = parseAmount(m[2]);
      if (amount && amount > 0) {
        const l = await crearPrestamo(db, ctx.user, { person: capital(m[1].trim()), direction: 'debo', amount_cents: Math.round(amount * 100) }, 'whatsapp_texto', api.now());
        await api.reply(ctx, { text: `📥 Anotado: *${l.person}* te prestó ${S(l.amount_cents)}. Entró a tu cuenta pero no cuenta como ingreso. Cuando le pagues, escríbeme "le pagué ${N(l.amount_cents)} a ${l.person}".` });
        return true;
      }
    }
    // "carlos me pagó 50" / "carlos me devolvió 50"
    m = t.match(/^(.+?)\s+me\s+(?:pago|devolvio|dio|deposito|yapeo|transfirio)\s+(?:s\/\.?\s*)?(\d[\d.,]*)(?:\s*soles)?$/);
    if (m) {
      const amount = parseAmount(m[2]);
      const loans = await listLoans(db, ctx.user.id, { direction: 'me_deben', person: m[1].trim(), status: 'activo' });
      if (amount && amount > 0 && loans.length) {
        const r = await pagarPrestamo(db, ctx.user, loans[0].id, Math.round(amount * 100), null, null, 'whatsapp_texto', api.now());
        if (r) {
          const v = loanView(r.loan, today);
          await api.reply(ctx, { text: v.status === 'saldado' ? `✅ *${v.person}* te pagó ${S(Math.round(amount * 100))}. Préstamo saldado 🎉` : `✅ *${v.person}* te devolvió ${S(Math.round(amount * 100))}. Todavía te debe ${S(v.balance_cents)}.` });
          return true;
        }
      }
    }
    // "le pagué 100 a carlos" (solo si le debo a esa persona)
    m = t.match(/^le\s+(?:pague|devolvi)\s+(?:s\/\.?\s*)?(\d[\d.,]*)(?:\s*soles)?\s+a\s+(.+)$/);
    if (m) {
      const amount = parseAmount(m[1]);
      const loans = await listLoans(db, ctx.user.id, { direction: 'debo', person: m[2].trim(), status: 'activo' });
      if (amount && amount > 0 && loans.length) {
        const r = await pagarPrestamo(db, ctx.user, loans[0].id, Math.round(amount * 100), null, null, 'whatsapp_texto', api.now());
        if (r) {
          const v = loanView(r.loan, today);
          await api.reply(ctx, { text: v.status === 'saldado' ? `✅ Le pagaste ${S(Math.round(amount * 100))} a *${v.person}*. Deuda saldada 🎉` : `✅ Le pagaste ${S(Math.round(amount * 100))} a *${v.person}*. Te falta ${S(v.balance_cents)}.` });
          return true;
        }
      }
    }
    return false;
  },

  async handleButton(ctx: BotCtx, id: string, api: BotApi): Promise<boolean> {
    if (!id.startsWith('metas:')) return false;
    const db = api.db;
    const today = ctx.today;
    const p = id.split(':');
    const kind = p[1];

    if (kind === 'ritmo') {
      const [, , goalId, rhythm, centsStr] = p;
      const g = await updateGoalExt(db, ctx.user.id, goalId, { rhythm: rhythm as 'mensual' | 'semanal' | 'diario', period_cents: Number(centsStr) || 0 });
      if (!g) { await api.reply(ctx, { text: 'No encontré esa meta.' }); return true; }
      const v = goalViewExt(g, today);
      await api.reply(ctx, { text: `✅ *${g.name}*: apartas ${S(g.period_cents)} ${RITMO_LABEL[g.rhythm]}.${v.next_due ? ` El primer aporte sale el ${dayLongLabel(v.next_due)}` : ''} y desde ya se descuenta de tu Libre para gastar.\nCuando lo hagas, escríbeme "aporté ${N(g.period_cents)} a ${g.name.toLowerCase()}".`, buttons: [{ id: `metas:aporte:${g.id}`, title: 'Aportar ahora' }] });
      return true;
    }
    if (kind === 'aporte') {
      const g = await findGoalExt(db, ctx.user.id, p[2]);
      if (!g) { await api.reply(ctx, { text: 'No encontré esa meta.' }); return true; }
      const amt = g.period_cents > 0 ? g.period_cents : Math.max(100, Math.ceil((g.target_cents - g.saved_cents) / 1200) * 100);
      await api.reply(ctx, {
        text: `${g.emoji} *${g.name}* · ${g.period_cents > 0 ? `toca aportar ${S(amt)} ${RITMO_LABEL[g.rhythm]}` : `te sugiero ${S(amt)}`}. ¿Lo aportaste?`,
        buttons: [{ id: `metas:aportar:${g.id}:${amt}`, title: `Sí, ${N(amt)}` }, { id: `metas:menos:${g.id}`, title: 'Aporto menos' }, { id: `metas:saltar:${g.id}`, title: 'Salto esta vez' }]
      });
      return true;
    }
    if (kind === 'aportar') {
      const amount = Number(p[3]) || 0;
      if (amount <= 0) return true;
      const r = await aportarMeta(db, ctx.user, p[2], amount, { source: 'whatsapp_texto', now: api.now() });
      const v = goalViewExt(r.goal, today);
      await api.reply(ctx, { text: `${r.goal.status === 'completada' ? '🎉 ¡Meta completada!' : '✅'} Aporte de ${S(amount)} a *${r.goal.name}*. Vas ${v.pct} %: ${S(r.goal.saved_cents)} de ${S(r.goal.target_cents)}.` });
      return true;
    }
    if (kind === 'menos') {
      const g = await findGoalExt(db, ctx.user.id, p[2]);
      await api.reply(ctx, { text: `Dime cuánto: por ejemplo *"aporté 100 a ${(g?.name ?? 'la meta').toLowerCase()}"*. Lo que falte del periodo sigue descontado de tu Libre; si prefieres, puedes saltarlo.`, buttons: g ? [{ id: `metas:saltar:${g.id}`, title: 'Salto esta vez' }] : undefined });
      return true;
    }
    if (kind === 'saltar') {
      const g = await findGoalExt(db, ctx.user.id, p[2]);
      if (!g) return true;
      await addGoalContribution(db, ctx.user.id, g.id, { amount_cents: 0, period: goalPeriodOf(g.rhythm, today), skipped: true });
      await api.reply(ctx, { text: `👌 Saltado el aporte de *${g.name}* de este ${g.rhythm === 'mensual' ? 'mes' : g.rhythm === 'semanal' ? 'semana' : 'día'}. Tu Libre ya no lo descuenta; la meta sigue y el próximo periodo vuelve a salir.` });
      return true;
    }
    if (kind === 'recordar') {
      const loans = await listLoans(db, ctx.user.id, { status: 'activo' });
      const l = loans.find((x) => x.id === p[2]);
      if (!l) { await api.reply(ctx, { text: 'Ese préstamo ya no está pendiente.' }); return true; }
      const v = loanView(l, today);
      await api.reply(ctx, { text: `Copia y pégale esto a ${l.person} (yo no le escribo a nadie):\n\n_Hola ${l.person} 👋 Te escribo por lo que te presté el ${dayLabel(l.loan_date)} (${S(v.balance_cents)}${l.due_date ? `, quedamos para el ${dayLabel(l.due_date)}` : ''}). ¿Me lo puedes devolver esta semana? Gracias 🙏_` });
      return true;
    }
    if (kind === 'pagar') {
      // compromiso atrasado desde /calendario: lo paga el bot base con su flujo ("pagué <nombre>") → aquí solo guiamos
      const c = await findCommitment(db, ctx.user.id, p[2]);
      await api.reply(ctx, { text: c ? `Escríbeme *"pagué ${c.name.toLowerCase()}"* y lo registro con su monto.` : 'Ese compromiso ya no está.' });
      return true;
    }
    if (kind === 'tarjeta' && p[2] === 'pagar') {
      const cards = await cardsView(db, ctx.user, api.now());
      const c = cards.find((x) => x.account.id === p[3]);
      const due = c?.closed?.pending_cents ?? 0;
      if (!c || due <= 0) { await api.reply(ctx, { text: 'Esa tarjeta no tiene nada por pagar este mes.' }); return true; }
      // mover plata se confirma: el botón solo propone de qué cuenta sale (se elige otra si esa no alcanza)
      const pagables = ctx.accounts.filter((a) => a.is_active && a.type !== 'credito' && a.kind === 'gastar' && a.currency === 'PEN' && !a.linked_to);
      const desde = p[4] ? pagables.find((a) => a.id === p[4]) : null;
      if (!desde) {
        const orden = [...pagables].sort((a, b) => Number(b.balance_cents >= due) - Number(a.balance_cents >= due) || Number(b.is_main) - Number(a.is_main) || b.balance_cents - a.balance_cents);
        if (!orden.length) { await api.reply(ctx, { text: 'No tienes una cuenta de donde pagar. Agrégala en /billetera.' }); return true; }
        await api.reply(ctx, { text: `💳 Pago de *${S(due)}* a *${c.account.name}* (corte del ${dayLabel(c.closed!.cut)}). ¿De qué cuenta salió?\nSolo lo anoto: el pago lo haces tú en tu banco. Si pagaste otro monto, escríbeme "pagué 200 de ${c.account.name.toLowerCase()}".`,
          list: { button: 'Elegir cuenta', rows: [...orden.slice(0, 8).map((a) => ({ id: `metas:tarjeta:pagar:${c.account.id}:${a.id}`, title: cut(a.name, 24), description: `Tienes ${S(a.balance_cents)}` })), { id: 'notif:ok', title: 'Cancelar' }] } });
        return true;
      }
      const r = await pagarTarjeta(db, ctx.user, c.account.id, due, desde.id, 'whatsapp_texto', api.now());
      await api.reply(ctx, { text: `✅ Pago de ${S(due)} a *${c.account.name}* desde ${r.from.name}. ${r.card.debt_cents > 0 ? `Queda una deuda de ${S(r.card.debt_cents)} (compras en cuotas y consumos del ciclo actual).` : 'Tarjeta en cero 🎉'}` });
      return true;
    }
    return false;
  }
};
