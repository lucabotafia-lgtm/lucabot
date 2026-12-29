// Módulo "consultas" (lista madre, 28/12/2026): preguntas y ajustes escritos como habla la gente, que antes no se entendían
// o, peor, se anotaban como gasto ("mi saldo en yape es 350", "recuérdame pagar la luz el 5", "cambia el corte de la black al 25").
// Va antes que los demás módulos: nada de lo que atiende crea un gasto.
import type { BotModule, BotCtx, BotApi } from './index.js';
import { aggregateByDay, savingDelta, dayStart, dayEnd, listTx, matchAccount, updateAccount, createCategory, monthSummary, formatMoney, normalizeText, addDays, addMonths, monthOf, monthFirstDay, monthLastDay, weekMonday, dayLabel, reporteHormiga, setPrefs, updateTx, lastWhatsappTx, findTx, type Account, type TxRow } from '@lucabot/core';
import { norm, stripSymbols } from '../rules-parser.js';
import { categorize, dosCuentas } from '../categorize.js';
import { setBalanceByText } from '../onboarding.js';
import { detallePorNombre } from './billetera.js';
import { module as frases } from './frases.js';
import * as F from '../format.js';

const S = (c: number) => formatMoney(c, { compact: true });
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const MESES = 'enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre';
const MES_N = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

/** "hoy", "ayer", "la semana pasada", "este mes", "en noviembre", "este año"… → rango de fechas. null si la frase no trae periodo. */
export function periodoDe(t: string, today: string): { from: string; to: string; label: string; month?: string } | null {
  const mes = monthOf(today);
  const m = (x: string, label: string) => ({ from: monthFirstDay(x), to: x === mes ? today : monthLastDay(x), label, month: x });
  if (/\bhoy\b/.test(t)) return { from: today, to: today, label: 'hoy' };
  if (/\banteayer\b|\bantier\b/.test(t)) { const d = addDays(today, -2); return { from: d, to: d, label: 'anteayer' }; }
  if (/\bayer\b/.test(t)) { const d = addDays(today, -1); return { from: d, to: d, label: 'ayer' }; }
  const dow = t.match(/\b(?:el|este)\s+(lunes|martes|miercoles|jueves|viernes|sabado|domingo)\b/);
  if (dow) { const n = ['domingo', 'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado'].indexOf(dow[1]); let d = today; do d = addDays(d, -1); while (new Date(`${d}T12:00:00Z`).getUTCDay() !== n); return { from: d, to: d, label: `el ${dow[1].replace('sabado', 'sábado').replace('miercoles', 'miércoles')}` }; }
  if (/semana (pasada|anterior)/.test(t)) { const l = addDays(weekMonday(today), -7); return { from: l, to: addDays(l, 6), label: 'la semana pasada' }; }
  if (/esta semana|la semana/.test(t)) return { from: weekMonday(today), to: today, label: 'esta semana' };
  const dias = t.match(/ultimos (\d{1,3}) dias/); if (dias) return { from: addDays(today, 1 - Number(dias[1])), to: today, label: `los últimos ${dias[1]} días` };
  if (/mes (pasado|anterior)/.test(t)) { const x = addMonths(mes, -1); return m(x, 'el mes pasado'); }
  if (/este mes|del mes|el mes\b/.test(t)) return m(mes, 'este mes');
  if (/ano (pasado|anterior)/.test(t)) { const y = Number(today.slice(0, 4)) - 1; return { from: `${y}-01-01`, to: `${y}-12-31`, label: `en ${y}` }; }
  if (/este ano|del ano|en el ano/.test(t)) return { from: `${today.slice(0, 4)}-01-01`, to: today, label: 'este año' };
  const w = t.match(new RegExp(`\\b(${MESES})\\b`));
  if (w) { const n = MES_N.indexOf(w[1] === 'setiembre' ? 'septiembre' : w[1]) + 1; let y = Number(today.slice(0, 4)); if (`${y}-${String(n).padStart(2, '0')}` > mes) y--; const x = `${y}-${String(n).padStart(2, '0')}`; return m(x, `en ${w[1]}`); }
  return null;
}

async function rows(ctx: BotCtx, api: BotApi, p: { from: string; to: string }): Promise<TxRow[]> {
  return (await listTx(api.db, ctx.user.id, ctx.tz, { period: 'custom', from: p.from, to: p.to, type: 'gasto', limit: 2000 })).rows.filter((r) => r.status !== 'por_confirmar' && !ctx.idx.isNonExpense(r.category_id));
}
const suma = (r: TxRow[]) => r.reduce((s, x) => s + x.amount_home_cents, 0);
const tarjeta = (ctx: BotCtx, hint: string): Account | null => { const a = matchAccount(ctx.accounts.filter((x) => x.type === 'credito'), hint.replace(/^(la|el|mi|tarjeta|tarjeta de credito)\s+/, '')); return a ?? null; };

const RUTAS: Record<string, string> = { hormigas: 'hormiga', 'gastos hormiga': 'hormiga', movimientos: 'movimientos', transacciones: 'movimientos', 'mis movimientos': 'movimientos', 'ultimos movimientos': 'movimientos', 'mis gastos': 'movimientos', 'ultimos gastos': 'movimientos', exportar: 'exportar', excel: 'exportar', csv: 'exportar', anio: 'anio', ano: 'anio', 'este ano': 'anio', 'mi ano': 'anio', hormiga: 'hormiga', pdf: 'pdf' };
/** Comandos que existen, para sugerir el más parecido cuando escriben uno que no */
const CONOCIDOS = ['saldo', 'dia', '7dias', 'mes', 'anio', 'libre', 'pendientes', 'compromisos', 'inicio', 'presupuesto', 'forecast', 'suscripciones', 'registro', 'menu', 'web', 'ayuda', 'metas', 'calendario', 'prestamos', 'tarjetas', 'billetera', 'cuentas', 'inversiones', 'grupos', 'patrimonio', 'reporte', 'asesor', 'diagnostico', 'avisos', 'retos', 'racha', 'plan', 'compartidos', 'importar', 'categorias', 'novedades', 'ingreso', 'moneda', 'hormiga', 'movimientos', 'exportar'];
export function parecido(cmd: string): string | null {
  const d = (a: string, b: string) => { const p = Array.from({ length: b.length + 1 }, (_, i) => i); for (let i = 1; i <= a.length; i++) { let prev = p[0]; p[0] = i; for (let j = 1; j <= b.length; j++) { const t = p[j]; p[j] = Math.min(p[j] + 1, p[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = t; } } return p[b.length]; };
  const c = CONOCIDOS.map((x) => ({ x, n: x.startsWith(cmd) && cmd.length >= 3 ? 0 : d(cmd, x) })).sort((a, b) => a.n - b.n)[0];
  return c.n <= Math.max(1, Math.floor(cmd.length / 3)) ? c.x : null;
}

export const module: BotModule = {
  name: 'consultas',

  async handleButton(ctx: BotCtx, id: string, api: BotApi): Promise<boolean> {
    if (!id.startsWith('cons:tr:')) return false;
    const [, , txId, accId] = id.split(':');
    const row = await findTx(api.db, ctx.user.id, txId); const to = ctx.accounts.find((a) => a.id === accId); const from = ctx.accounts.find((a) => a.id === row?.account_id);
    if (!row || !to || !from || from.id === to.id) { await api.reply(ctx, { text: 'Ese movimiento ya cambió. Escríbeme "era transferencia de bbva a bcp" con tus cuentas.' }); return true; }
    return pasarATransferencia(ctx, api, row, from, to);
  },

  async handleText(ctx: BotCtx, text: string, api: BotApi): Promise<boolean> {
    const db = api.db; const today = ctx.today;
    const t = norm(text).replace(/[¿?¡!]/g, '').replace(/[.,]+$/, '').trim();
    const say = async (msg: string, extra: object = {}) => { await api.reply(ctx, { text: msg, ...extra }); return true; };
    let m: RegExpMatchArray | null;

    // ---- comandos que faltaban ----
    const ruta = RUTAS[t.replace(/^\//, '')];
    if (ruta === 'anio') { await frases.handleButton!(ctx, 'fr:rep:anio', api); return true; }
    if (ruta === 'pdf') { await (frases as unknown as { pdf: (c: BotCtx, a: BotApi, t: string) => Promise<void> }).pdf(ctx, api, 'gastos en pdf'); return true; }
    if (ruta === 'exportar') return say(`📤 Tus movimientos en CSV (se abre en Excel) se bajan desde Reportes: ${await api.loginLink(ctx.user.id, '/reportes')}\nSi quieres el PDF del mes, escríbeme *"mándame los gastos del mes en pdf"*.`);
    if (ruta === 'hormiga') {
      const h = await reporteHormiga(db, ctx.user, 'mes', api.now());
      return say(h.count ? [`🐜 *Gastos hormiga de este mes* · ${S(h.total_cents)}`, `${h.count} ${h.count === 1 ? 'gasto' : 'gastos'} de ${S(h.threshold_cents)} o menos (${h.pct_of_expense} % de lo gastado)`, ...h.groups.slice(0, 5).map((g) => `· ${g.emoji} ${g.name} (${g.count}) ${S(g.amount_cents)}`), '', h.tip].join('\n') : '🐜 Este mes no tienes gastos hormiga. Bien ahí.', { buttons: [{ id: 'q:mes', title: 'Ver mes' }] });
    }
    if (ruta === 'movimientos') {
      const r = (await listTx(db, ctx.user.id, ctx.tz, { period: 'custom', from: addDays(today, -60), to: today, type: 'todo', limit: 10 })).rows;
      if (!r.length) return say('Aún no tienes movimientos. Escríbeme "café 12" y empezamos.');
      let dia = ''; const out = ['🧾 *Tus últimos movimientos*'];
      for (const x of r) { const d = dayLabel(new Intl.DateTimeFormat('en-CA', { timeZone: ctx.tz }).format(x.occurred_at)); if (d !== dia) { out.push(`*${d}*`); dia = d; } out.push(`· ${F.txLine(x, ctx.tz)}`); }
      return say(`${out.join('\n')}\n\nTodos: ${await api.loginLink(ctx.user.id, '/transacciones')}`);
    }

    // ---- preguntas que ya tienen pantalla: se mandan a la misma respuesta que su comando ----
    const atajo = ATAJOS.find(([re]) => re.test(t)); if (atajo) return comoSi(ctx, api, atajo[1]);
    if (/^(?:cuanto (?:he ahorrado|ahorre|llevo ahorrado)|cuanto tengo ahorrado)/.test(t)) {
      const p = periodoDe(t, today); const s = await monthSummary(db, ctx.user, api.now());
      if (!p || p.label === 'este mes') return say(`💜 Tienes *${S(s.money.ahorrado_cents)}* en cuentas para guardar.\n${F.ahorroText('Este mes', s.saving_in_cents, s.saving_out_cents)}`);
      const g = suma(await rows(ctx, api, p)); const i = suma((await listTx(db, ctx.user.id, ctx.tz, { period: 'custom', from: p.from, to: p.to, type: 'ingreso', limit: 2000 })).rows.filter((x) => !ctx.idx.isNonIncome(x.category_id)));
      let inn = 0, out = 0;
      for (const a of await aggregateByDay(db, ctx.user.id, ctx.tz, dayStart(p.from, ctx.tz), dayEnd(p.to, ctx.tz))) { const d = savingDelta(ctx.accounts, a); if (d > 0) inn += d; else out -= d; }
      return say(`💜 ${F.ahorroText(capital(p.label), inn, out)}\nEntró ${S(i)} y gastaste ${S(g)}.\nHoy tienes ${S(s.money.ahorrado_cents)} en cuentas para guardar.`);
    }
    m = t.match(/^cuanto me debe[n]?\s+(.+)$/);
    if (m) {
      const { listLoans, loanView } = await import('@lucabot/core'); const l = (await listLoans(db, ctx.user.id, { direction: 'me_deben', person: m[1], status: 'activo' })).map((x) => loanView(x, today));
      return say(l.length ? `🤝 *${l[0].person}* te debe ${S(l.reduce((s, x) => s + x.balance_cents, 0))}.` : `🤝 No tengo anotado que ${capital(m[1])} te deba algo. Si le prestaste: *"le presté 200 a ${capital(m[1])}"*.`);
    }
    m = t.match(/^cuanto (?:pago|me cuesta|cuesta)(?: al mes| mensual)?(?: de| por| el| la)?\s+(?:el |la )?(.+?)(?: al mes)?$/);
    if (m) { const { listCommitments } = await import('@lucabot/core'); const c = (await listCommitments(db, ctx.user.id)).find((x) => normalizeText(x.name).includes(normalizeText(m![1]))); if (c) return say(`${c.emoji} *${c.name}*: ${S(c.amount_cents)}${c.due_day ? ` cada ${c.due_day}` : ''} · ${S(c.amount_cents * (c.frequency === 'semanal' ? 52 : 12))} al año.`); }
    m = t.match(/^(?:pon(?:me)?|crea(?:me)?|agrega|quiero|nueva)\s+(?:una\s+)?meta\s+de\s+(?:s\/\.?\s*)?(\d[\d.,]*)(?:\s*soles)?\s+para\s+(?:el\s+|la\s+|una?\s+)?(.+)$/);
    if (m) return comoSi(ctx, api, `ahorrar ${m[1]} para ${m[2]}`);
    if (/^(cancela|borra|elimina|quita|pausa)\s+(?:la |mi )?meta\b/.test(t)) return say(`🏁 Las metas se pausan, editan o cierran aquí, sin perder lo aportado: ${await api.loginLink(ctx.user.id, '/metas')}`);
    m = t.match(/^(pausa|reanuda)\s+(?:todos\s+)?(?:los |mis )?(avisos|notificaciones)$/);
    if (m) return comoSi(ctx, api, `${m[1] === 'reanuda' ? 'activa' : 'silencia'} avisos`);
    if (/^(borra|elimina|cierra|cancela)\s+(?:mi|la)\s+(cuenta de lucabot|cuenta|usuario|perfil)$|^(borra|elimina) (?:todos )?mis datos$|^quiero (?:borrar|eliminar|cerrar) mi cuenta$/.test(t)) return say(`🔒 Por seguridad eso no lo hago por chat. Hazlo tú en Configuración › Borrar mi cuenta (ahí mismo puedes bajar tus datos antes): ${await api.loginLink(ctx.user.id, '/configuracion?s=borrar')}\nSi querías borrar una cuenta de banco, entra a Mi billetera.`);
    if (/^(quiero|necesito|puedo) hablar con (una persona|alguien|un humano|soporte)$|^(no funciona|esta mal|hay un error|tengo un problema|esta fallando|no sirve|soporte|reclamo|queja|sugerencia)$/.test(t)) return say('🛠️ Lamento eso. Cuéntame en un solo mensaje qué escribiste y qué esperabas que pasara, o díselo a Brandon, que revisa la beta en persona.\nMientras tanto: *deshacer* borra lo último y /pendientes muestra lo que quedó a medias.');

    // ---- quién eres / qué haces ----
    if (/^(quien eres|que eres|como te llamas|eres (un )?(bot|robot|humano|persona|real)|para que sirves)$/.test(t)) return say('Soy *LucaBot* 👋, un asistente automático (no una persona) que anota tus gastos y te dice cuánto puedes gastar sin pasarte.\nPrueba con "café 12 con yape", una foto del voucher o un audio.', { buttons: [{ id: 'q:saldo', title: 'Ver mi plata' }, { id: 'q:menu', title: 'Menú' }] });

    // ---- saldo dictado de corrido: "mi saldo en yape es 350" · "en yape tengo 350" · "tengo 350 en yape" ----
    m = t.match(/^(?:mi |el )?saldo\s+(?:actual\s+)?(?:en|de|del)\s+(?:la |el |mi )?(.+?)\s+(?:es|esta en|es de|son)\s+(?:s\/\.?\s*)?(\d[\d.,]*)(?:\s*(?:soles|dolares))?$/) ?? t.match(/^en\s+(?:la |el |mi )?(.+?)\s+(?:tengo|hay|me quedan?)\s+(?:s\/\.?\s*)?(\d[\d.,]*)(?:\s*(?:soles|dolares))?$/);
    if (m) { const out = await setBalanceByText(db, ctx.user, ctx.accounts, `saldo ${m[1]} ${m[2]}`); if (out) { await api.reply(ctx, out); return true; } }

    // ---- tarjeta: "cambia el corte de la black al 25" · "la black corta el 25" · "la black se paga el 5" ----
    m = t.match(/^(?:cambia|pon|ajusta|corrige)\s+(?:el\s+|la\s+)?(?:dia de\s+|fecha de\s+)?(corte|cierre|pago|vencimiento)\s+(?:de|en)\s+(?:la\s+|mi\s+|el\s+)?(.+?)\s+(?:al|a|el|para el)\s+(?:dia\s+)?(\d{1,2})$/)
      ?? (() => { const x = t.match(/^(?:la |mi |el )?(.+?)\s+(corta|cierra|se paga|vence)\s+(?:el|los|cada)\s+(?:dia\s+)?(\d{1,2})$/); return x ? [x[0], /corta|cierra/.test(x[2]) ? 'corte' : 'pago', x[1], x[3]] as RegExpMatchArray : null; })();
    if (m) {
      const acc = tarjeta(ctx, m[2]); const dia = Number(m[3]);
      if (acc) {
        if (dia < 1 || dia > 31) return say('El día tiene que estar entre 1 y 31.');
        const corte = /corte|cierre/.test(m[1]);
        await updateAccount(db, ctx.user.id, acc.id, corte ? { credit_cut_day: dia } : { credit_pay_day: dia });
        return say(`💳 *${acc.name}*: ${corte ? 'corta' : 'se paga'} el ${dia} de cada mes.`, { buttons: [{ id: 'q:saldo', title: 'Ver mi plata' }] });
      }
      if (/^(cambia|pon|ajusta|corrige)/.test(t)) return say(`No encontré la tarjeta "${m[2]}". Tus tarjetas de crédito: ${ctx.accounts.filter((a) => a.type === 'credito').map((a) => a.name).join(', ') || 'ninguna todavía'}.`);
    }
    // "cuánto debo en la black" · "qué día corta mi black" · "cuándo vence la visa" · "cuánto debo de mis tarjetas"
    if (/^cuanto (debo|es mi deuda|tengo que pagar)( en total)?( en| de| con)? (mis |las )?tarjetas( de credito)?$|^cuanto debo$/.test(t)) return (await metasTarjetas(ctx, api));
    m = t.match(/^(?:cuanto (?:debo|tengo que pagar|pago)(?: en| de| con| por)?|(?:que dia|cuando) (?:corta|cierra|vence|pago|se paga|tengo que pagar|es el corte de|es el pago de)|cuanto (?:me queda|tengo disponible|credito tengo)(?: en| de)?|cuando es el (?:corte|pago) de)\s+(?:la |mi |el )?(?:tarjeta )?(.+)$/);
    if (m) { const acc = tarjeta(ctx, m[1]); if (acc) { const d = await detallePorNombre(ctx, acc.name, api) ?? await detallePorNombre(ctx, m[1], api); if (d) { await api.reply(ctx, d); return true; } } }

    // ---- "recuérdame pagar la luz el 5" (con o sin monto): es un compromiso, no un gasto ----
    m = t.match(/^recuerdame\s+(?:que\s+)?(?:tengo que\s+|debo\s+)?(?:pagar|el pago de|pago de)?\s*(.+)$/);
    if (m) {
      const dia = m[1].match(/\b(?:el|cada|los)\s+(?:dia\s+)?(\d{1,2}|lunes|martes|miercoles|jueves|viernes|sabado|domingo)\b/);
      const sin = m[1].replace(dia?.[0] ?? '\u0000', ' ').replace(/\s+(?:de )?cada mes\b/, ' ');
      const monto = sin.match(/(?:s\/\.?\s*)?(\d[\d.,]*)(?:\s*soles)?/);
      const nombre = stripSymbols(sin.replace(monto?.[0] ?? '\u0000', ' ')).replace(/^(?:de |del |la |el |los |las |mi )+/, '').replace(/\s+(?:de|del|la|el)$/, '').trim();
      if (nombre && monto) { await (frases as unknown as { crearCompromiso: (c: BotCtx, a: BotApi, n: string, x: string, d?: string) => Promise<void> }).crearCompromiso(ctx, api, nombre, monto[1], dia?.[1]); return true; }
      return say(nombre ? `📌 ¿Cuánto pagas de *${nombre}*? Escríbemelo así y te aviso el día antes: *"compromiso ${nombre} 80 ${dia ? `el ${dia[1]}` : 'el 5'}"*.` : '📌 ¿Qué pago te recuerdo? Por ejemplo: *"compromiso luz 80 el 5"* y te aviso el día antes.');
    }

    // ---- "no me avises de los pagos" · "avísame de los pagos" ----
    m = t.match(/^(no\s+)?(?:me\s+)?(avises|avisame|avisa|recuerdes|notifiques)\s+(?:mas\s+)?(?:de|del|sobre|por|cuando)?\s*(?:los |las |el |la |mis )?(.+)$/);
    if (m && (m[1] || m[2] === 'avisame')) {
      const on = !m[1];
      if (/pagos?|vencimientos?|compromisos?/.test(m[3])) { await setPrefs(db, ctx.user.id, { pago_proximo: on, pago_atrasado: on }); return say(on ? '🔔 Listo: te aviso el día antes de cada pago y si uno se atrasa.' : '🔕 Listo: no te aviso más de los pagos. Para prenderlo: *"avísame de los pagos"*.'); }
      const { module: notif } = await import('./notificaciones.js');
      if (await notif.handleText!(ctx, `${on ? 'activa' : 'silencia'} ${m[3]}`, api)) return true;
    }

    // ---- "crea la categoría Gym en salud" ----
    m = t.match(/^(?:crea(?:r|me)?|agrega(?:r|me)?|nueva|anade)\s+(?:la\s+|una\s+|un\s+)?(?:nueva\s+)?(sub)?categoria\s+(?:de\s+|llamada\s+)?(.+?)(?:\s+(?:en|dentro de|bajo)\s+(.+))?$/);
    if (m) {
      const orig = text.match(/categor[ií]a\s+(?:de\s+|llamada\s+)?(.+?)(?:\s+(?:en|dentro de|bajo)\s+.+)?$/i)?.[1] ?? m[2];
      const name = capital(orig.trim()).slice(0, 30);
      const ya = ctx.idx.all.find((c) => !ctx.idx.isHidden(c) && normalizeText(c.name) === normalizeText(name));
      if (ya) return say(`Ya tienes la categoría ${ya.emoji} *${ctx.idx.label(ya.id)}* 👍`);
      const padre = m[3] ? ctx.idx.byName(m[3].trim(), 'gasto') : null;
      if (m[3] && !padre) return say(`No encontré la categoría "${m[3]}". Las tuyas: ${ctx.idx.roots('gasto').map((c) => c.name).join(', ')}.`);
      const raiz = padre ? ctx.idx.root(padre.id) : null;
      const c = await createCategory(db, ctx.user.id, { name, kind: 'gasto', emoji: raiz?.emoji ?? '🏷️', parent_id: raiz?.id ?? null, nature: raiz?.nature ?? 'gusto' });
      return say(`✅ Creé la categoría ${c.emoji} *${raiz ? `${raiz.name} › ` : ''}${c.name}*. Para usarla, después de un gasto dime "${c.name.toLowerCase()}".`);
    }

    // ---- "era transferencia de bbva a bcp" · "era transferencia" · "era de bbva a bcp": lo último pasa a ser entre sus cuentas ----
    m = t.match(/^(?:no[, ]+)?(?:eso\s+)?(?:era|fue|es|ponlo como|cambialo a)\s+(?:un\s+|una\s+)?(transferencia|movimiento|traspaso|pase|de)\b(.*)$/);
    if (m) {
      const d = dosCuentas(t, ctx.accounts);
      if (d || m[1] !== 'de') {
        const row = await lastWhatsappTx(db, ctx.user.id, 24);
        if (!row) return say('No encuentro un movimiento reciente para cambiar. Puedes hacerlo en la web, tocando el movimiento.');
        if (d) return pasarATransferencia(ctx, api, row, d.from, d.to);
        const otras = ctx.accounts.filter((a) => a.is_active && a.id !== row.account_id && !a.linked_to).slice(0, 10);
        const de = ctx.accounts.find((a) => a.id === row.account_id);
        return say(`🔄 ${row.merchant ?? row.payee ?? 'El movimiento'} de ${S(row.amount_home_cents)} salió de *${de?.name ?? 'tu cuenta'}*. ¿A cuál de tus cuentas llegó?\nSi salió de otra, escríbeme "era transferencia de bbva a bcp".`, { list: { button: 'Elegir cuenta', rows: otras.map((a) => ({ id: `cons:tr:${row.id}:${a.id}`, title: a.name.slice(0, 24) })) } });
      }
    }

    // ---- corregir por nombre: "el taxi era con efectivo" · "el taxi era de ayer" · "el taxi era de comida" ----
    m = t.match(/^(?:el|la|los|las)\s+([a-z ]{3,30}?)\s+(?:era|fue|fueron|eran)\s+(?:con|de|en)\s+(?:la |el |mi )?([a-z ]+)$/);
    if (m) {
      const row = await lastWhatsappTx(db, ctx.user.id, 72, m[1].trim());
      const acc = matchAccount(ctx.accounts, m[2]); const cat = ctx.idx.byName(m[2].trim(), 'gasto');
      if (row && /^(ayer|anteayer|antier|hoy)$/.test(m[2])) {
        const d = m[2] === 'hoy' ? 0 : m[2] === 'ayer' ? -1 : -2; const base = new Date(row.occurred_at); const cur = new Intl.DateTimeFormat('en-CA', { timeZone: ctx.tz }).format(base);
        const dif = (Date.parse(addDays(today, d)) - Date.parse(cur)) / 864e5;
        await updateTx(db, ctx.user.id, row.id, { occurred_at: new Date(base.getTime() + dif * 864e5) });
        return say(`✏️ ${row.merchant ?? row.payee ?? 'El gasto'} quedó con fecha de ${m[2]}.`);
      }
      if (row && acc && !cat) { await updateTx(db, ctx.user.id, row.id, { account_id: acc.id }); const s = await monthSummary(db, ctx.user, api.now()); return say(`✏️ ${row.merchant ?? row.payee ?? 'El gasto'} ahora salió de *${acc.name}*.\n${s.libre_cents < 0 ? '🔴' : '🟢'} Libre para gastar: ${S(s.libre_cents)}.`); }
      if (row && cat) { await updateTx(db, ctx.user.id, row.id, { category_id: cat.id }); return say(`✏️ ${row.merchant ?? row.payee ?? 'El gasto'} ahora es ${cat.emoji} *${ctx.idx.label(cat.id)}*.`); }
      if (!row && (acc || cat)) return say(`No encuentro un movimiento reciente de "${m[1].trim()}". Mira los últimos con /movimientos.`);
    }

    // ---- "en qué se me va la plata" · "en qué gasto más" ----
    if (/^(en que|donde|a donde) (se (me )?(va|fue)|gasto|gaste|estoy gastando)( (la|mi|mas|toda la|todo el))?( mas)?( plata| dinero)?( este mes)?$/.test(t)) { await frases.handleButton!(ctx, 'fr:rep:comercios', api); return true; }

    // ---- "cuánto gasté en taxi la semana pasada" · "gastos de noviembre" · "cuánto gasté ayer" ----
    const q = t.match(/^(?:cuanto (?:he gastado|gaste|gasto|llevo gastado|llevo|se me fue|voy)|gastos|mis gastos|dame (?:los |mis )?gastos|muestrame (?:los |mis )?gastos|que gaste|que compre|en que gaste|cuales son mis gastos)\b\s*(.*)$/);
    if (q && !/\bpdf\b|\bmenor|\bmayor|\btope\b|\bpresupuesto\b/.test(t)) {
      const per = periodoDe(t, today);
      const que = q[1].replace(/ultimos \d+ dias|semana (pasada|anterior)|mes (pasado|anterior)|ano (pasado|anterior)|(el|este) (lunes|martes|miercoles|jueves|viernes|sabado|domingo)|\b(hoy|ayer|anteayer|antier|esta semana|la semana|este mes|del mes|el mes|este ano|del ano|en el ano|el ano)\b/g, ' ').replace(new RegExp(`\\b(${MESES})\\b`), ' ').replace(/\b(en|de|del|con|la|el|los|las|mi|mis|por|durante|gastado)\b/g, ' ').replace(/\s+/g, ' ').trim();
      if (!que && !per) return false;                                   // "cuánto gasté": lo atiende el resumen del mes
      if (!que && per!.label === 'hoy') return (await comoSi(ctx, api, '/dia'));
      if (!que && per!.label === 'este mes') return false; // ya hay comando con más detalle
      const p = per ?? { ...periodoDe('este mes', today)! };
      const todas = await rows(ctx, api, p);
      if (!que) {
        if (!todas.length) return say(`No tienes gastos anotados ${p.label}.`);
        const by = new Map<string, number>();
        for (const r of todas) { const c = ctx.idx.root(r.category_id); const k = c ? `${c.emoji} ${c.name}` : '❔ Por clasificar'; by.set(k, (by.get(k) ?? 0) + r.amount_home_cents); }
        const total = suma(todas); const uno = p.from === p.to;
        return say([`📊 *Gastaste ${S(total)} ${p.label}* · ${todas.length} ${todas.length === 1 ? 'gasto' : 'gastos'}`, ...[...by.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, v]) => `· ${k}: ${S(v)} (${Math.round((v / total) * 100)} %)`), ...(uno ? ['', ...todas.slice(0, 8).map((x) => `${F.txLine(x, ctx.tz)}`)] : [])].join('\n'), 'month' in p && p.month && p.month !== monthOf(today) ? { buttons: [{ id: 'q:mes_vs', title: 'Comparar meses' }] } : {});
      }
      const acc = /\bcon\b/.test(q[1]) || /^(yape|plin|efectivo|black|visa)\b/.test(que) ? matchAccount(ctx.accounts, que) : null;
      const n = normalizeText(que);
      const cat = acc ? null : ctx.idx.byName(que, 'gasto');
      const porNombre = todas.filter((r) => normalizeText(`${r.merchant ?? ''} ${r.payee ?? ''} ${r.note ?? ''}`).includes(n.replace(/s$/, '')));
      const cat2 = cat ?? (porNombre.length || acc ? null : categorize({ type: 'gasto', amount: null, currency: 'PEN', merchant: que }, ctx.idx, ctx.rules).category);
      const hijos = cat2 ? new Set(ctx.idx.all.filter((c) => c.id === cat2.id || c.parent_id === cat2.id).map((c) => c.id)) : null;
      const sel = acc ? todas.filter((r) => r.account_id === acc.id) : hijos ? todas.filter((r) => r.category_id && hijos.has(r.category_id)) : porNombre;
      const nombre = acc ? `con ${acc.name}` : `en ${cat2 ? `${cat2.emoji} ${ctx.idx.label(cat2.id)}` : que}`;
      if (!sel.length) return say(`No encontré gastos ${nombre} ${p.label}.`);
      const total = suma(todas);
      return say([`📊 *${S(suma(sel))}* ${nombre} ${p.label} · ${sel.length} ${sel.length === 1 ? 'gasto' : 'gastos'}${total > 0 ? ` (${Math.round((suma(sel) / total) * 100)} % de lo que gastaste)` : ''}`, ...sel.slice(0, 6).map((x) => `· ${dayLabel(new Intl.DateTimeFormat('en-CA', { timeZone: ctx.tz }).format(x.occurred_at))} ${x.merchant ?? x.cat_name ?? 'Gasto'} ${S(x.amount_home_cents)}`), ...(sel.length > 6 ? [`… y ${sel.length - 6} más`] : [])].join('\n'), { buttons: [{ id: 'q:mes', title: 'Ver mes' }] });
    }
    // "cuánto me pagaron este mes" · "mis ingresos de noviembre"
    m = t.match(/^(?:cuanto (?:gane|me pagaron|me entro|entro|ingrese|recibi)|(?:mis )?ingresos)\b\s*(.*)$/);
    if (m && !/\d/.test(t)) {
      const p = periodoDe(t, today) ?? periodoDe('este mes', today)!;
      const r = (await listTx(db, ctx.user.id, ctx.tz, { period: 'custom', from: p.from, to: p.to, type: 'ingreso', limit: 200 })).rows.filter((x) => !ctx.idx.isNonIncome(x.category_id));
      return say(r.length ? [`💼 *Entró ${S(suma(r))} ${p.label}*`, ...r.slice(0, 8).map((x) => `· ${dayLabel(new Intl.DateTimeFormat('en-CA', { timeZone: ctx.tz }).format(x.occurred_at))} ${x.merchant ?? x.cat_name ?? 'Ingreso'} ${S(x.amount_home_cents)}`)].join('\n') : `No tienes ingresos anotados ${p.label}. Escríbeme "me pagaron 3500 sueldo" cuando entre.`);
    }

    // ---- "aporté 100 a cusco" y no hay meta, cuenta ni inversión con ese nombre ----
    m = t.match(/^(?:aporte|aporto)\s+(?:s\/\.?\s*)?(\d[\d.,]*)(?:\s*soles)?\s+(?:a|para|en)\s+(?:la\s+|el\s+|mi\s+)?(?:meta\s+)?(.+)$/);
    if (m) {
      const { listGoalsExt, listInvestments } = await import('@lucabot/core');
      const n = normalizeText(m[2]); const hay = [...(await listGoalsExt(db, ctx.user.id)).map((g) => g.name), ...(await listInvestments(db, ctx.user.id)).map((i) => i.name), ...ctx.accounts.map((a) => a.name)].some((x) => normalizeText(x).includes(n) || n.includes(normalizeText(x)));
      if (!hay && !/ahorro/.test(n)) return say(`No tengo una meta ni una inversión llamada *${capital(m[2])}*. Créala con *"meta ${m[2]} 2000 julio"* y luego repíteme el aporte.`);
    }

    // ---- comando desconocido: decirlo, no saludar ----
    m = t.match(/^\/([a-z0-9]{2,20})$/);
    if (m && !CONOCIDOS.includes(m[1])) { const p = parecido(m[1]); if (p && p !== m[1] && !(await esDeOtro(ctx, m[1]))) return say(`No conozco */${m[1]}*. ¿Quisiste decir */${p}*?`, { buttons: [{ id: 'q:menu', title: 'Menú' }] }); }
    if (m && !CONOCIDOS.includes(m[1]) && !(await esDeOtro(ctx, m[1]))) return say(`No conozco */${m[1]}*. Los comandos están en */menu*, o escríbemelo con tus palabras.`, { buttons: [{ id: 'q:menu', title: 'Menú' }] });
    return false;
  }
};

/** Preguntas frecuentes → comando que ya las contesta */
const ATAJOS: [RegExp, string][] = [
  [/^(cual es|cuanto es|como va|ver) mi patrimonio( neto)?$|^cuanto valgo$/, '/patrimonio'],
  [/^(que|cuales son mis|cuantas) (suscripciones|recurrentes)( tengo)?$/, '/suscripciones'],
  [/^que (me toca|tengo que|debo|toca) pagar\b.*$|^que pagos (tengo|me tocan)\b.*$|^cuando pago\b.*$/, '/compromisos'],
  [/^cuanto (me )?falta para (la|mi|mis) metas?$|^como va(n)? (la|mi|mis) metas?$/, '/metas'],
  [/^(dame|quiero|necesito) (un |algun )?consejos?$|^(en que|como|donde) puedo ahorrar( mas)?$|^como ahorro( mas)?$|^que me recomiendas$/, '/asesor'],
  [/^(estoy|voy) (gastando mucho|bien|mal|gastando demasiado)$|^como voy de gastos$/, '/mes'],
  [/^(exporta|descarga|baja)(r|me)? (todos )?mis (datos|movimientos|gastos)$/, '/exportar']
];
/** Atiende `texto` como si lo hubiera escrito (módulos y, si ninguno lo toma, el comando base) */
async function comoSi(ctx: BotCtx, api: BotApi, texto: string): Promise<boolean> {
  const { BOT_MODULES } = await import('./index.js');
  if (norm(texto) === norm(ctx.msg.text ?? '')) return false; // nunca se llama a sí mismo con lo mismo
  for (const x of BOT_MODULES) if (x.handleText && (await x.handleText(ctx, texto, api))) return true;
  if (api.command) { await api.command(ctx, texto); return true; }
  return false;
}

async function pasarATransferencia(ctx: BotCtx, api: BotApi, row: TxRow, from: Account, to: Account): Promise<boolean> {
  await updateTx(api.db, ctx.user.id, row.id, { type: 'transferencia', account_id: from.id, to_account_id: to.id, merchant: null, payee: null });
  const s = await monthSummary(api.db, ctx.user, api.now());
  await api.reply(ctx, { text: `🔄 Listo, lo cambié: ${S(row.amount_home_cents)} de *${from.name}* a *${to.name}*. Ya no cuenta como gasto.\nDisponible ${S(s.money.disponible_cents)} · Ahorrado ${S(s.money.ahorrado_cents)}`, buttons: [{ id: 'q:saldo', title: 'Ver mi plata' }] });
  return true;
}

async function metasTarjetas(ctx: BotCtx, api: BotApi): Promise<boolean> { const { module: metas } = await import('./metas.js'); return metas.handleText!(ctx, '/tarjetas', api); }
/** Alias que otros módulos sí atienden (no se corrigen): puntos, liga, medallas, semana, topes… */
async function esDeOtro(_ctx: BotCtx, cmd: string): Promise<boolean> { return /^(puntos|pl|liga|medallas|gamificacion|semana|topes|presupuestos|pagos|notificaciones|planes|reportes|tarjeta|hoy|link|enlace|start|help|opciones|comandos|cambios|resumen|recurrentes|pronostico|proyeccion|borrar|eliminar|deshacer|grupo|inversion|billeteras|cartera|estado|categoria|plata|entrar|pagina|dashboard|funciones|hola)$/.test(cmd); }
