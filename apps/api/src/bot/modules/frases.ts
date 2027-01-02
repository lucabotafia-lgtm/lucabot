// Módulo "frases" (frente bot, ronda de completitud): frases de configuración y consultas que antes se registraban como gasto
// o no se entendían. Ids de botón y lista con prefijo "fr:". Corre antes del entendimiento (Gemini / reglas), así ninguna de estas
// frases llega a crear un movimiento.
import type { BotModule, BotCtx, BotApi } from './index.js';
import type { OutMessage } from '../../wa/types.js';
import { CURRENCIES, homeOf, hasMoneyData, updateUser,
  listCommitments, createCommitment, updateCommitment, findCommitment, commitmentOccurrences, monthSummary, monthInfo, monthOf, monthLastDay, monthFirstDay, addDays, addMonths, dayLabel, todayYmd, dayStart, dayEnd,
  formatMoney, parseAmount, toCents, normalizeText, upsertBudget, budgetItems, createNetWorthItem, patrimonio, listTx, updateTx, findTx, matchAccount, deleteMonthBudget,
  createPendingAction, latestPendingAction, deletePendingAction, getPendingAction, guardarDiagnostico, DIAG_QUESTIONS, DIAG_AREAS, cardsView, listLoans, loanView,
  resumenReportes, reporteGastos, repRange, reporteHormiga, listSuggestions, getDiscreet, setDiscreet, smallExpenses, upsertCommitmentOverride, setLoanDueDate, parseBatchClassify, pauseCommitment, resumeCommitment, applyCommitmentChange,
  type Commitment, type NetWorthType, type Db, type UserRow
} from '@lucabot/core';
import { norm, stripSymbols } from '../rules-parser.js';
import { categorize } from '../categorize.js';
import * as F from '../format.js';
import { module as metas } from './metas.js';

const S = (c: number) => formatMoney(c, { compact: true });
const N = (c: number) => formatMoney(c, { compact: true }).replace(/^(-?)\D+/, '$1');
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const MES_ALIAS: Record<string, number> = { setiembre: 8, sep: 8, set: 8, ene: 0, feb: 1, mar: 2, abr: 3, may: 4, jun: 5, jul: 6, ago: 7, oct: 9, nov: 10, dic: 11 };
const DIAS = ['lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado', 'domingo'];
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function monthIndex(word: string): number {
  const w = normalizeText(word);
  const i = MESES.indexOf(w);
  return i >= 0 ? i : MES_ALIAS[w] ?? -1;
}

/** "abril" → "YYYY-04" (del año en curso o, si ese mes aún no llega, del año pasado) */
function monthFromName(word: string, today: string): string | null {
  const i = monthIndex(word);
  if (i < 0) return null;
  let y = Number(today.slice(0, 4));
  const m = `${y}-${String(i + 1).padStart(2, '0')}`;
  if (m > monthOf(today)) y--;
  return `${y}-${String(i + 1).padStart(2, '0')}`;
}

async function findCommitmentByName(db: Db, userId: string, hint: string, includeInactive = false): Promise<Commitment | null> {
  const h = normalizeText(stripSymbols(hint)).replace(/^(el|la|mi|los|las)\s+/, '').trim();
  if (!h) return null;
  const list = await listCommitments(db, userId, includeInactive);
  return list.find((c) => normalizeText(c.name) === h) ?? list.find((c) => normalizeText(c.name).includes(h) || h.includes(normalizeText(c.name))) ?? null;
}

/** ¿Existe la ruta del PDF (frente reportes)? Se detecta cargando su servicio; si no está, el bot manda a Transacciones. */
let pdfAvailable: boolean | null = null;
async function hasPdfRoute(): Promise<boolean> {
  if (pdfAvailable !== null) return pdfAvailable;
  try { await import('../../services/pdf.js' as string); pdfAvailable = true; } catch { pdfAvailable = false; }
  return pdfAvailable;
}

// ---------- R7.8: permisos del asistente por chat (función del frente asistente si existe) ----------
type Permiso = 'solo' | 'pregunta';
const PERMISO_KEYS: { re: RegExp; key: string; label: string }[] = [
  { re: /registrar|anotar|gastos?/, key: 'registrar', label: 'registrar gastos' },
  { re: /clasificar|categori/, key: 'clasificar', label: 'clasificar' },
  { re: /mover (la )?plata|transferir|transferencias?|pasar plata/, key: 'mover', label: 'mover plata' },
  { re: /topes?|presupuesto/, key: 'topes', label: 'cambiar topes' },
  { re: /metas?/, key: 'metas', label: 'tocar metas' },
  { re: /borrar|eliminar/, key: 'borrar', label: 'borrar' },
  { re: /pagos?|pagar/, key: 'pagos', label: 'registrar pagos' }
];

function parsePermisos(t: string): Record<string, Permiso> | null {
  if (!/pregunt/.test(t)) return null;
  const out: Record<string, Permiso> = {};
  // trozos: "no me preguntes para registrar gastos" · "pero sí para mover plata" · "pregúntame antes de borrar"
  for (const part of t.split(/\s*(?:,|;|\bpero\b|\by\b)\s*/)) {
    const solo = /^(no (me )?preguntes|sin preguntar|no preguntes|hazlo (solo|directo))/.test(part);
    const pregunta = /^(si|sí)\b|pregunta(me)?|consulta(me)?|avisa(me)?/.test(part) && !solo;
    if (!solo && !pregunta) continue;
    for (const k of PERMISO_KEYS) if (k.re.test(part)) out[k.key] = solo ? 'solo' : 'pregunta';
  }
  return Object.keys(out).length ? out : null;
}

export const module: BotModule = {
  name: 'frases',
  menuLines: () => [],

  async handleText(ctx: BotCtx, text: string, api: BotApi): Promise<boolean> {
    const db = api.db;
    const t = norm(text).replace(/[¿?¡!]/g, '').replace(/\.$/, '').trim();
    const today = ctx.today;
    let m: RegExpMatchArray | null;

    // ---- tasa de cambio pendiente (K1.2 lado chat): "3.82" tras "Otra tasa" ----
    const fx = await latestPendingAction<{ tx_id?: string }>(db, ctx.user.id, 'fx');
    if (fx && /^(?:fue\s+|a\s+)?\d+(?:[.,]\d{1,3})?$/.test(t)) {
      await deletePendingAction(db, ctx.user.id, fx.id);
      const rate = Number(t.replace(/^(fue|a)\s+/, '').replace(',', '.'));
      const row = fx.payload.tx_id ? await findTx(db, ctx.user.id, fx.payload.tx_id) : null;
      if (row && rate > 0.5 && rate < 20) {
        const upd = await updateTx(db, ctx.user.id, row.id, { fx_rate: rate, amount_home_cents: Math.round(row.amount_cents * rate) });
        await api.reply(ctx, { text: `✅ Tasa ${rate.toFixed(2)}: ${row.merchant ?? row.payee ?? 'el gasto'} queda en ${S(upd?.amount_home_cents ?? Math.round(row.amount_cents * rate))}.` });
        return true;
      }
      await api.reply(ctx, { text: 'No pude aplicar esa tasa. Escríbeme por ejemplo "3.82".' });
      return true;
    }

    // ---- modo discreto (R7.1 lado chat) ----
    if (/^(modo discreto|modo privado|discreto|oculta(r)? (los )?montos|esconde(r)? (los )?montos|no muestres (los )?montos)$/.test(t)) {
      await setDiscreet(db, ctx.user.id, true);
      ctx.discreet = true;
      await api.reply(ctx, { text: '🙈 *Modo discreto*: desde ahora oculto los montos en mis respuestas (S/. •••). Para volver a verlos escribe *mostrar*.' });
      return true;
    }
    if (/^(mostrar|mostrar montos|muestra (los )?montos|modo normal|quita el modo discreto|salir del modo discreto|ver montos)$/.test(t)) {
      const was = await getDiscreet(db, ctx.user.id);
      await setDiscreet(db, ctx.user.id, false);
      ctx.discreet = false;
      await api.reply(ctx, { text: was ? '👀 Listo, vuelvo a mostrar los montos.' : 'Los montos ya se muestran 👍 Si quieres ocultarlos, escribe *modo discreto*.' });
      return true;
    }

    // ---- moneda principal: "moneda", "mi moneda es pesos mexicanos", "el dólar está a 3.82" ----
    m = t.match(/^\/?(?:mi |cambia(?:r)? (?:la |mi )?|usar? (?:la )?)?moneda(?: principal)?(?:\s+(?:es|a|en|son|el|al)?\s*(.+))?$/);
    if (m) {
      const h = homeOf(ctx.user); const q = (m[1] ?? '').replace(/^(el|la|los)\s+/, '');
      const c = q ? CURRENCIES.find((x) => x.code.toLowerCase() === q || normalizeText(x.name) === q || normalizeText(x.name) === q.replace(/^(\w+?)s (\w+?)s$/, '$1 $2') || (normalizeText(x.plural) === q && CURRENCIES.filter((y) => y.plural === x.plural).length === 1)) : null;
      if (!c) await api.reply(ctx, { text: `💱 Tu moneda principal es *${h.name}* (${h.symbol}).${h.code === 'USD' ? '' : ` Tomo el dólar a ${h.symbol} ${h.fx}; para cambiarlo dime *"el dólar está a ${h.fx}"*.`}\n${q ? `No reconocí "${q}". ` : ''}Puedo usar: ${CURRENCIES.map((x) => x.name.toLowerCase()).join(', ')}.` });
      else if (c.code === h.code) await api.reply(ctx, { text: `Ya usas *${c.name}* (${c.symbol}) 👍` });
      else if (await hasMoneyData(db, ctx.user.id)) await api.reply(ctx, { text: 'Ya tienes movimientos o saldos anotados. La moneda principal se elige antes de empezar, porque cambiarla no convierte lo que ya registraste.' });
      else { await updateUser(db, ctx.user.id, { currency: c.code, fx_usd: null }); await api.reply(ctx, { text: `✅ Desde ahora todo va en *${c.name}* (${c.symbol}).` }); }
      return true;
    }
    m = t.match(/^(?:el |tipo de cambio |1 )?(?:dolar|tipo de cambio)(?: esta| es| hoy)*(?: a| en)?\s+(?:s\/\.?\s*)?(\d+(?:[.,]\d+)?)(?: soles)?$/);
    if (m && ctx.user.currency !== 'USD') {
      const fx = Number(m[1].replace(',', '.')); const h = homeOf(ctx.user);
      if (!(fx > h.fx_usd / 3 && fx < h.fx_usd * 3)) { await api.reply(ctx, { text: `Ese cambio se ve raro: la referencia es ${h.symbol} ${h.fx_usd} por dólar. Si es correcto, ponlo en Configuración › Perfil.` }); return true; }
      await updateUser(db, ctx.user.id, { fx_usd: fx });
      await api.reply(ctx, { text: `✅ Tomo el dólar a ${h.symbol} ${fx} para tus cuentas, gastos e inversiones en dólares.` });
      return true;
    }

    // ---- compromisos: crear "compromiso alquiler 1400 el 21" ----
    m = t.match(/^(?:nuevo\s+|crear?\s+|agrega(?:r)?\s+|anota(?:r)?\s+)?(?:compromiso|pago fijo|gasto fijo|recurrente)\s+(?:de\s+)?(.+?)\s+(?:s\/\.?\s*)?(\d[\d.,]*)(?:\s*soles)?(?:\s+(?:el|los|cada|todos los)\s+(?:dia\s+)?(\d{1,2}|lunes|martes|miercoles|jueves|viernes|sabado|domingo)(?:\s+de cada mes)?)?$/);
    if (m) { await this.crearCompromiso!(ctx, api, m[1], m[2], m[3]); return true; }
    // con la cuenta con la que se paga: "compromiso netflix 45 el 30 con la black"
    m = t.match(/^(.*\b(?:compromiso|pago fijo|gasto fijo|recurrente)\b.+\d.*?)\s+(?:con|desde|a la|en)\s+(?:la\s+|el\s+|mi\s+)?([a-z][a-z0-9 ]+)$/);
    if (m) {
      const acc = matchAccount(ctx.accounts, m[2]);
      const x = m[1].match(/(?:compromiso|pago fijo|gasto fijo|recurrente)\s+(?:de\s+)?(.+?)\s+(?:s\/\.?\s*)?(\d[\d.,]*)(?:\s*soles)?(?:\s+(?:el|los|cada|todos los)\s+(?:dia\s+)?(\d{1,2}|lunes|martes|miercoles|jueves|viernes|sabado|domingo)(?:\s+de cada mes)?)?$/);
      if (acc && x) { await this.crearCompromiso!(ctx, api, x[1], x[2], x[3], acc.id); return true; }
    }

    // ---- compromisos: "netflix subió a 35" · "netflix ahora cuesta 35" · "el alquiler bajó a 1300" ----
    m = t.match(/^(?:el |la |mi )?(.+?)\s+(?:subio|bajo|cambio|paso|ahora cuesta|ahora es|ahora son|cuesta ahora|quedo en|sube|baja)\s+(?:a\s+)?(?:s\/\.?\s*)?(\d[\d.,]*)(?:\s*soles)?(?:\s+(?:al mes|mensual(?:es)?))?$/);
    if (m) {
      const amount = parseAmount(m[2]);
      const c = await findCommitmentByName(db, ctx.user.id, m[1]);
      if (!amount || amount <= 0) { await api.reply(ctx, { text: 'No entendí el monto nuevo.' }); return true; }
      if (!c) {
        await api.reply(ctx, { text: `No tengo un compromiso llamado *${capital(m[1])}*. Si quieres que lo cree, escríbeme *"compromiso ${m[1]} ${N(toCents(amount))} el día"* (ej. "el 17").` });
        return true;
      }
      const cents = toCents(amount);
      if (cents === c.amount_cents) { await api.reply(ctx, { text: `${c.emoji} ${c.name} ya está en ${S(cents)} 👍` }); return true; }
      const pa = await createPendingAction(db, ctx.user.id, 'compromiso_cambio', { commitment_id: c.id, amount_cents: cents, before_cents: c.amount_cents }, 60);
      await api.reply(ctx, {
        text: `${c.emoji} *${c.name}*: de ${S(c.amount_cents)} a *${S(cents)}*${c.due_day ? ` (cada ${c.due_day})` : ''}. ¿Desde cuándo aplica?`,
        buttons: [{ id: `fr:cmc:${pa.id}:mes`, title: 'Solo este mes' }, { id: `fr:cmc:${pa.id}:ahora`, title: 'Desde ahora' }, { id: `fr:cmc:${pa.id}:todos`, title: 'Todos' }]
      });
      return true;
    }

    // ---- compromisos: pausar / cancelar / reanudar ----
    m = t.match(/^(pausa(?:r)?|cancela(?:r)?|da de baja|elimina(?:r)?|borra(?:r)?|reanuda(?:r)?|reactiva(?:r)?|vuelve a activar|activa(?:r)?)\s+(?:el |la |mi )?(?:compromiso |suscripcion (?:de |a )?)?(.+)$/);
    if (m && !/^(el |lo |la )?ultimo\b/.test(m[2]) && !/^(?:el |la )?ultim[oa]/.test(m[2])) {
      const on = /^(reanuda|reactiva|vuelve|activa)/.test(m[1]);
      const baja = /^(cancela|da de baja|elimina|borra)/.test(m[1]);
      const c = await findCommitmentByName(db, ctx.user.id, m[2], true);
      // mismo modelo que Calendario web (R7.3): pausar = paused_at (sigue en Más › Compromisos como "en pausa"); cancelar = is_active false
      const pausado = !!c && (!!c.paused_at || !c.is_active);
      if (c && on && pausado) {
        if (!c.is_active) await updateCommitment(db, ctx.user.id, c.id, { is_active: true });
        if (c.paused_at) await resumeCommitment(db, ctx.user.id, c.id);
        await api.reply(ctx, { text: `▶️ ${c.emoji} *${c.name}* vuelve a tus compromisos (${S(c.amount_cents)}${c.due_day ? ` cada ${c.due_day}` : ''}).` });
        return true;
      }
      if (c && !on && c.is_active && (baja || !c.paused_at)) {
        if (baja) await updateCommitment(db, ctx.user.id, c.id, { is_active: false });
        else await pauseCommitment(db, ctx.user.id, c.id, 'desde_ahora', monthFirstDay(monthOf(ctx.today)));
        await api.reply(ctx, { text: baja ? `🗑️ ${c.emoji} *${c.name}* queda cancelado: ya no cuenta en tus compromisos ni en tu Libre (lo pagado se conserva). Para volver: *"reanuda ${c.name.toLowerCase()}"*.` : `⏸ ${c.emoji} *${c.name}* queda en pausa: ya no cuenta en tus compromisos ni en tu Libre. Para volver: *"reanuda ${c.name.toLowerCase()}"*.` });
        return true;
      }
      if (c && !on && pausado) { await api.reply(ctx, { text: `${c.emoji} ${c.name} ya está ${c.is_active ? 'en pausa' : 'cancelado'} 👍 Para volver: *"reanuda ${c.name.toLowerCase()}"*.` }); return true; }
      if (c && on) { await api.reply(ctx, { text: `${c.emoji} ${c.name} ya está activo 👍` }); return true; }
      if (!c && /^(pausa|reanuda|reactiva)/.test(m[1])) { const l = await listCommitments(db, ctx.user.id, true); await api.reply(ctx, { text: `No tengo un compromiso llamado *${capital(m[2])}*.${l.length ? ` Tienes: ${l.map((x) => x.name).join(', ')}.` : ' Créalo con "compromiso netflix 45 el 17".'}` }); return true; }
      // si no es un compromiso, sigue su camino normal (p. ej. "activa el cierre del día" lo ve notificaciones; "borrar" el bot base)
    }

    // ---- consulta hormiga: "mis gastos menores a 5 soles (guárdalos en hormiga)" ----
    m = t.match(/\b(?:gastos?|compras?|movimientos?)\b.*\b(?:menores?|menos|por debajo|debajo|inferiores?)\s+(?:a|de|que)\s+(?:s\/\.?\s*)?(\d[\d.,]*)/) ?? t.match(/^(?:que|cuales|cuanto)\b.*\b(?:menores?|menos)\s+(?:a|de|que)\s+(?:s\/\.?\s*)?(\d[\d.,]*)/);
    if (m) {
      const max = toCents(parseAmount(m[1]) ?? 0);
      if (max <= 0) { await api.reply(ctx, { text: 'No entendí el monto.' }); return true; }
      const info = monthInfo(api.now(), ctx.tz);
      const r = await smallExpenses(db, ctx.user.id, info.start, info.end, max);
      const lines = r.count
        ? [`🐜 *Gastos de hasta ${S(max)} este mes*: ${r.count} por *${S(r.total_cents)}*`, ...r.rows.slice(0, 12).map((x) => `· ${dayLabel(todayYmd(x.occurred_at, ctx.tz))} ${x.merchant ?? x.cat_name ?? 'Gasto'} ${S(x.amount_home_cents)}`), ...(r.count > 12 ? [`… y ${r.count - 12} más`] : [])]
        : [`🐜 Este mes no tienes gastos de ${S(max)} o menos.`];
      if (/hormiga|guarda|regla/.test(t)) lines.push('', `Los gastos hormiga (hasta ${S(1500)} y que no son fijos) ya se agrupan solos en Reportes › Hormiga: no hace falta una regla. Si quieres otro umbral, pregúntame "gastos menores a 10".`);
      await api.reply(ctx, { text: lines.join('\n'), buttons: [{ id: 'reportes:hormiga', title: '🐜 Hormiga 7 días' }, { id: 'q:mes', title: 'Ver mes' }] });
      return true;
    }

    // ---- "tope comida 500" · "pon tope de 500 a comida" · "sube el tope de comida a 500" ----
    m = t.match(/^(?:pon(?:le)?\s+|ponme\s+|cambia\s+|sube\s+|baja\s+|ajusta\s+)?(?:el\s+|un\s+)?tope\s+(?:de\s+|a\s+|para\s+)?([a-z ]+?)\s+(?:a\s+|de\s+|en\s+)?(?:s\/\.?\s*)?(\d[\d.,]*)(?:\s*soles)?(\s+(?:solo\s+)?este mes)?$/)
      ?? t.match(/^(?:pon(?:le)?|ponme|cambia|sube|baja|ajusta)\s+(?:el\s+|un\s+)?tope\s+de\s+(?:s\/\.?\s*)?(\d[\d.,]*)(?:\s*soles)?\s+(?:a|para|en)\s+([a-z ]+?)(\s+(?:solo\s+)?este mes)?$/);
    if (m) {
      const [a, b] = /^\d/.test(m[1]) ? [m[2], m[1]] : [m[1], m[2]];
      const amount = parseAmount(b);
      const cat = ctx.idx.byName(a.trim(), 'gasto') ?? categorize({ type: 'gasto', amount: null, currency: 'PEN', merchant: a.trim() }, ctx.idx, ctx.rules).category;
      const root = cat ? ctx.idx.root(cat.id) : null;
      if (!root || !amount || amount <= 0) { await api.reply(ctx, { text: `No encontré la categoría "${a.trim()}". Tus categorías: ${ctx.idx.roots('gasto').map((c) => c.name).join(', ')}.` }); return true; }
      const info = monthInfo(api.now(), ctx.tz);
      const soloMes = !!m[3];
      await upsertBudget(db, ctx.user.id, root.id, soloMes ? info.month : 'base', toCents(amount));
      // "desde este mes": si el mes ya tenía su propio tope (presupuesto armado), también cambia; si no, el nuevo no se notaría
      if (!soloMes) await deleteMonthBudget(db, ctx.user.id, root.id, info.month);
      const s = await monthSummary(db, ctx.user, api.now());
      const item = budgetItems(s, ctx.user.income_variable).items.find((i) => i.category.id === root.id);
      await api.reply(ctx, { text: `🎯 Tope de *${root.emoji} ${root.name}*: ${S(toCents(amount))}${soloMes ? ' solo este mes' : ' desde este mes'}.${item ? ` Llevas ${S(item.used_cents)} (${item.pct} %) · ${item.message.charAt(0).toLowerCase() + item.message.slice(1)}.` : ''}`, buttons: [{ id: 'q:presupuesto', title: 'Ver presupuesto' }] });
      return true;
    }

    // ---- patrimonio por chat: "tengo una moto de 6,000" · "tengo un depa que vale 300000" · "debo 5000 al banco" ----
    m = t.match(/^tengo\s+(?:una?|unos?|el|la|mi)\s+(.+?)\s+(?:de|que vale|valorizad[oa] en|por)\s+(?:s\/\.?\s*)?(\d[\d.,]*)(?:\s*(?:soles|mil|k))?$/);
    if (m) {
      let amount = parseAmount(m[2]) ?? 0;
      if (/\b(mil|k)$/.test(t) && amount < 1000) amount *= 1000;
      const name = capital(m[1].replace(/\s+(ahorrad[oa]s?|invertid[oa]s?|en el banco)$/, '').trim());
      const n = normalizeText(name);
      const type: NetWorthType = /depa|departamento|casa|terreno|local|inmueble|cuarto/.test(n) ? 'inmueble' : /moto|carro|auto|camioneta|bici|vehiculo/.test(n) ? 'vehiculo' : /fondo|accion|bolsa|cripto|bitcoin|inversion|afp|plazo fijo|deposito/.test(n) ? 'inversion' : 'otro_activo';
      const emoji = { inmueble: '🏠', vehiculo: '🏍️', inversion: '📈', otro_activo: '💎' }[type as 'inmueble' | 'vehiculo' | 'inversion' | 'otro_activo'] ?? '💎';
      if (amount <= 0) { await api.reply(ctx, { text: 'No entendí el valor.' }); return true; }
      await createNetWorthItem(db, ctx.user.id, { side: 'activo', type, name, emoji, amount_cents: toCents(amount) });
      const p = await patrimonio(db, ctx.user, api.now());
      await api.reply(ctx, { text: `${emoji} Anoté *${name}* por ${S(toCents(amount))} como activo.\n💎 Patrimonio neto: *${S(p.net_cents)}* (activos ${S(p.assets_cents)} · pasivos ${S(p.liabilities_cents)}).`, buttons: [{ id: 'reportes:patrimonio', title: '💎 Patrimonio' }] });
      return true;
    }
    m = t.match(/^(?:tengo una deuda|debo)\s+(?:de\s+)?(?:s\/\.?\s*)?(\d[\d.,]*)(?:\s*soles)?\s+(?:con|en|al|a la|del|de la|de)\s+(.+)$/);
    if (m && !/tarjeta|black|visa/.test(m[2])) {
      const amount = parseAmount(m[1]) ?? 0;
      const name = capital(m[2].trim());
      if (amount > 0) {
        await createNetWorthItem(db, ctx.user.id, { side: 'pasivo', type: /banco|caja|financiera|prestamo|credito/.test(normalizeText(name)) ? 'prestamo' : 'deuda', name, emoji: '📉', amount_cents: toCents(amount) });
        const p = await patrimonio(db, ctx.user, api.now());
        await api.reply(ctx, { text: `📉 Anoté una deuda de ${S(toCents(amount))} con *${name}* en tus pasivos.\n💎 Patrimonio neto: *${S(p.net_cents)}*.` });
        return true;
      }
    }

    // ---- clasificar en lote: "1 comida, 2 ropa, 3 transporte" (números de /pendientes) ----
    const batch = parseBatchClassify(t);
    if (batch) {
      const rows = (await listTx(db, ctx.user.id, ctx.tz, { status: 'por_clasificar', period: 'anio', limit: 10 })).rows;
      if (!rows.length) { await api.reply(ctx, { text: 'No tienes gastos por clasificar 👍' }); return true; }
      const done: string[] = [];
      const bad: string[] = [];
      for (const b of batch) {
        const row = rows[b.n - 1];
        const cat = ctx.idx.byName(b.name, 'gasto') ?? categorize({ type: 'gasto', amount: null, currency: 'PEN', merchant: b.name }, ctx.idx, ctx.rules).category;
        if (!row) { bad.push(`${b.n} (no hay ese número)`); continue; }
        if (!cat) { bad.push(`${b.n} ("${b.name}" no es una categoría)`); continue; }
        await updateTx(db, ctx.user.id, row.id, { category_id: cat.id });
        done.push(`${b.n}. ${row.merchant ?? row.payee ?? 'Gasto'} ${S(row.amount_home_cents)} → ${ctx.idx.label(cat.id)}`);
      }
      const s = await monthSummary(db, ctx.user, api.now());
      const lines = [done.length ? `✅ Clasifiqué ${done.length}:` : 'No pude clasificar ninguno.', ...done];
      if (bad.length) lines.push(`No entendí: ${bad.join(', ')}.`);
      if (s.pending.por_clasificar) lines.push(`Quedan ${s.pending.por_clasificar} por clasificar (/pendientes).`);
      await api.reply(ctx, { text: lines.join('\n') });
      return true;
    }

    // ---- "cómo se calculó" / "cómo calculas el libre" ----
    if (/^(como se calcul[oa]|como lo calculaste|de donde sale (ese numero|el libre|eso)|como calculas (el libre|eso|el libre para gastar)|explicame el libre)$/.test(t)) {
      const s = await monthSummary(db, ctx.user, api.now());
      await api.reply(ctx, { text: [
        '🧮 *Cómo se calcula tu Libre para gastar*',
        `Disponible en tus cuentas para gastar: ${S(s.money.disponible_cents)}`,
        ...(s.expected_income_cents > 0 ? [`+ Sueldo que ${s.expected_income_late ? 'se atrasó' : 'aún no entra'}: ${S(s.expected_income_cents)}`] : []),
        `− Compromisos pendientes del mes: ${S(s.commitments_pending_cents)}`,
        `− Aportes a metas que faltan: ${S(s.goals_pending_cents)}`,
        `= *Libre: ${S(s.libre_cents)}*`,
        `÷ ${s.info.days_left} días que quedan (hoy incluido) = ${S(s.libre_per_day_cents)} por día`,
        '',
        `Hoy: la meta del día es ${S(s.today.goal_cents)}; llevas ${S(s.today.spent_cents)} (${s.today.pct} %). El semáforo del mes compara tu ritmo de gasto variable con el presupuesto.`
      ].join('\n') });
      return true;
    }

    // ---- "vs marzo" · "comparado con marzo" → mes_vs con un mes específico ----
    m = t.match(/^(?:vs|versus|comparado con|comparame con|contra)\s+(?:el mes de\s+)?([a-z]+)$/);
    if (m && monthIndex(m[1]) >= 0) {
      const month = monthFromName(m[1], today)!;
      const cur = await monthSummary(db, ctx.user, api.now());
      const prev = await monthSummary(db, ctx.user, api.now(), month);
      await api.reply(ctx, { text: F.mesVsText(cur, prev), buttons: [{ id: 'q:mes', title: 'Ver mes' }, { id: 'q:forecast', title: 'Cierre estimado' }] });
      return true;
    }

    // ---- PDF por chat (R7.10): "mándame los gastos de abril con la black en pdf" ----
    if (/\bpdf\b/.test(t) && /gastos?|movimientos?|transacciones|reporte|resumen|estado/.test(t)) { await this.pdf!(ctx, api, t); return true; }

    // ---- R7.8: "no me preguntes para registrar gastos, pero sí para mover plata" ----
    const perms = parsePermisos(t);
    if (perms) {
      const core = (await import('@lucabot/core')) as unknown as Record<string, unknown>;
      // Si el frente asistente ya tiene la frase completa (tarjeta de permisos), manda esa y no se duplica
      const full = core.aplicarPermisosFrase as ((db: Db, userId: string, texto: string) => Promise<string | null>) | undefined;
      if (typeof full === 'function') { const r = await full(db, ctx.user.id, t); if (r) { await api.reply(ctx, { text: r }); return true; } }
      const fn = core.setAsistentePermisos as ((db: Db, userId: string, patch: Record<string, Permiso>) => Promise<unknown>) | undefined;
      const resumen = Object.entries(perms).map(([k, v]) => `${PERMISO_KEYS.find((p) => p.key === k)?.label ?? k}: ${v === 'solo' ? 'lo hago solo' : 'te pregunto'}`).join(' · ');
      if (typeof fn === 'function') {
        await fn(db, ctx.user.id, perms);
        await api.reply(ctx, { text: `⚙️ Listo: ${resumen}. Lo puedes cambiar en Configuración › Asistente.` });
      } else {
        await api.reply(ctx, { text: `⚙️ Entendí: ${resumen}. Por chat todavía no lo guardo; ajústalo aquí: ${await api.loginLink(ctx.user.id, '/configuracion/asistente')}` });
      }
      return true;
    }

    return false;
  },

  async handleButton(ctx: BotCtx, id: string, api: BotApi): Promise<boolean> {
    if (!id.startsWith('fr:')) return false;
    const db = api.db;
    const p = id.split(':');
    const kind = p[1];

    // "netflix subió a 35" → Solo este mes / Desde ahora / Todos
    if (kind === 'cmc') {
      const pa = await getPendingAction<{ commitment_id: string; amount_cents: number; before_cents: number }>(db, ctx.user.id, p[2]);
      if (!pa) { await api.reply(ctx, { text: 'Ese cambio ya no está vigente; vuelve a escribirme por ejemplo "netflix subió a 35".' }); return true; }
      await deletePendingAction(db, ctx.user.id, pa.id);
      const c = await findCommitment(db, ctx.user.id, pa.payload.commitment_id);
      if (!c) { await api.reply(ctx, { text: 'Ese compromiso ya no existe.' }); return true; }
      const cents = pa.payload.amount_cents;
      const info = monthInfo(api.now(), ctx.tz);
      if (p[3] === 'mes') {
        const period = monthFirstDay(info.month);
        const saved = await upsertCommitmentOverride(db, c.id, period, cents);
        if (!saved) {
          // sin la tabla del frente calendario: el bot guarda el monto del mes como acción pendiente (hasta fin de mes) y lo propone al pagar
          const minutes = Math.max(60, Math.ceil((dayEnd(info.last, ctx.tz).getTime() - api.now().getTime()) / 60000));
          await createPendingAction(db, ctx.user.id, 'compromiso_mes', { commitment_id: c.id, period, amount_cents: cents }, minutes);
        }
        await api.reply(ctx, { text: `✅ ${c.emoji} *${c.name}* queda en ${S(cents)} solo en ${F.capital(info.month ? MESES[Number(info.month.slice(5, 7)) - 1] : 'este mes')}; desde el próximo mes vuelve a ${S(c.amount_cents)}.${saved ? '' : ` Cuando lo pagues ("pagué ${c.name.toLowerCase()}") te lo propongo con ${S(cents)}.`}` });
        return true;
      }
      // mismo alcance que el editor de Calendario (R7.3): "Desde ahora" = siguientes, "Todos" = todos (borra las excepciones de monto)
      await applyCommitmentChange(db, ctx.user.id, c.id, { amount_cents: cents }, p[3] === 'todos' ? 'todos' : 'siguientes', monthFirstDay(info.month));
      const s = await monthSummary(db, ctx.user, api.now());
      await api.reply(ctx, { text: `✅ ${c.emoji} *${c.name}* ahora es ${S(cents)}${c.due_day ? ` cada ${c.due_day}` : ''}${p[3] === 'todos' ? ' (los meses ya pagados quedan con lo que registraste)' : ''}.\n${s.libre_cents < 0 ? "🔴" : "🟢"} Libre para gastar: ${S(s.libre_cents)} (${S(s.libre_per_day_cents)} por día).` });
      return true;
    }
    if (kind === 'cm' && p[2] === 'borrar') {
      const c = await findCommitment(db, ctx.user.id, p[3]);
      if (!c) { await api.reply(ctx, { text: 'Ese compromiso ya no existe.' }); return true; }
      await updateCommitment(db, ctx.user.id, c.id, { is_active: false });
      await api.reply(ctx, { text: `↩️ Listo, quité ${c.emoji} ${c.name}.` });
      return true;
    }

    // préstamo: ¿para cuándo?
    if (kind === 'pf') {
      const loans = await listLoans(db, ctx.user.id, { status: 'activo' });
      const l = loans.find((x) => x.id === p[2]);
      if (!l) { await api.reply(ctx, { text: 'Ese préstamo ya no está pendiente.' }); return true; }
      const when = p[3] === 'no' ? null : p[3] === 'fin' ? monthLastDay(monthOf(ctx.today)) : addDays(ctx.today, Number(p[3]) || 7);
      await setLoanDueDate(db, ctx.user.id, l.id, when);
      await api.reply(ctx, { text: when ? `📅 Listo: ${l.person} te devuelve ${S(loanView({ ...l, due_date: when }, ctx.today).balance_cents)} el ${dayLabel(when)}. Te aviso cuando se acerque.` : `👌 Sin fecha. Cuando te pague, escríbeme "${l.person} me pagó ${N(l.amount_cents)}".` });
      return true;
    }

    // tasa de cambio: "Otra tasa"
    if (kind === 'fx') {
      await createPendingAction(db, ctx.user.id, 'fx', { tx_id: p[2] }, 30);
      await api.reply(ctx, { text: '¿A qué tasa te lo cobraron? Escríbeme solo el número, por ejemplo "3.82".' });
      return true;
    }

    // tarjetas: Mes a mes / Por persona / Pagar el resto
    if (kind === 'tarj') {
      const cards = await cardsView(db, ctx.user, api.now());
      const c = cards.find((x) => x.account.id === p[3]);
      if (!c) { await api.reply(ctx, { text: 'No encontré esa tarjeta.' }); return true; }
      if (p[2] === 'meses') {
        const lines = c.statements.map((st) => `· ${dayLabel(st.cut)}: ${S(st.total_cents)}${st.closed ? (st.pending_cents > 0 ? ` · falta ${S(st.pending_cents)} (paga el ${dayLabel(st.pay_date)})` : ' · pagado') : ' · en curso'}${st.installments_cents ? ` · cuotas ${S(st.installments_cents)}` : ''}`);
        await api.reply(ctx, { text: `💳 *${c.account.name} · mes a mes*\n${lines.join('\n')}\n\nDeuda hoy: ${S(c.debt_cents)}${c.committed_monthly_cents ? ` · cuotas comprometidas: ${S(c.committed_monthly_cents)}/mes` : ''}` });
        return true;
      }
      if (p[2] === 'personas') {
        const by = new Map<string, number>();
        for (const tx of c.cycle_txs) by.set(tx.person_tag ?? 'Tú', (by.get(tx.person_tag ?? 'Tú') ?? 0) + tx.amount_cents);
        const lines = [...by.entries()].sort((a, b) => b[1] - a[1]).map(([k, v]) => `· ${k}: ${S(v)}`);
        await api.reply(ctx, { text: lines.length ? `💳 *${c.account.name} · ciclo actual por persona*\n${lines.join('\n')}\n\nLos consumos de otra persona se etiquetan al registrar (tarjeta adicional en Compartidos).` : `💳 ${c.account.name} no tiene consumos en el ciclo actual.` });
        return true;
      }
      if (p[2] === 'resto') {
        const due = c.closed?.pending_cents ?? 0;
        if (due <= 0) { await api.reply(ctx, { text: `💳 ${c.account.name} ya está al día 🎉` }); return true; }
        await api.reply(ctx, { text: `Para registrar el resto escríbeme *"pagué ${N(due)} de la ${normalizeText(c.account.name).split(' ').pop()}"* (o con la cuenta: "… con el bcp").` });
        return true;
      }
    }

    // asesor: Ver sugerencias / ¿Me alcanza?
    if (kind === 'asesor') {
      if (p[2] === 'sug') {
        const sug = (await listSuggestions(db, ctx.user.id)).filter((s) => s.status === 'nueva').slice(0, 5);
        const link = await api.loginLink(ctx.user.id, '/asesor');
        await api.reply(ctx, { text: sug.length ? `💡 *Sugerencias nuevas*\n${sug.map((s, i) => `${i + 1}. *${s.title}*: ${s.body}`).join('\n')}\n\nAceptar o descartar: ${link}` : `💡 No hay sugerencias nuevas. El coach las genera con tus cierres de semana y de mes. ${link}` });
        return true;
      }
      if (p[2] === 'alcanza') { await api.reply(ctx, { text: '🧮 Pregúntame con el monto: *"¿me alcanza una moto de 8000?"*, *"me alcanza un iphone de 4500 en 12 cuotas"* o *"quiero comprarme una tele de 2000"*. Te digo cómo queda tu Libre, tu fondo y tus metas al contado, en cuotas o esperando.' }); return true; }
    }

    // metas desde /mes
    if (kind === 'metas') { await metas.handleText!(ctx, '/metas', api); return true; }

    // /reporte: filas de la lista
    if (kind === 'rep') { await this.reporteOpcion!(ctx, api, p[2]); return true; }

    // diagnóstico por chat
    if (kind === 'diag') { await this.diagnostico!(ctx, api, p); return true; }

    return false;
  },

  // ---------- helpers del módulo (no forman parte de BotModule; se cuelgan del objeto para usar `this`) ----------
  async crearCompromiso(ctx: BotCtx, api: BotApi, nameRaw: string, amountRaw: string, dueRaw: string | undefined, accountId: string | null = null) {
    const db = api.db;
    const amount = parseAmount(amountRaw);
    if (!amount || amount <= 0) { await api.reply(ctx, { text: 'No entendí el monto del compromiso. Ej.: "compromiso alquiler 1400 el 21".' }); return; }
    const name = capital(stripSymbols(nameRaw).replace(/^(el|la|mi|de|del)\s+/, '').trim());
    const cents = toCents(amount);
    const weekday = dueRaw ? DIAS.indexOf(normalizeText(dueRaw)) : -1;
    const dueDay = dueRaw && /^\d+$/.test(dueRaw) ? Math.min(31, Math.max(1, Number(dueRaw))) : null;
    const existing = await findCommitmentByName(db, ctx.user.id, name, true);
    if (existing) {
      const patch: { amount_cents?: number; due_day?: number | null; is_active?: boolean; account_id?: string } = { is_active: true, ...(accountId ? { account_id: accountId } : {}) };
      if (existing.amount_cents !== cents) patch.amount_cents = cents;
      if (dueDay && existing.due_day !== dueDay) patch.due_day = dueDay;
      await updateCommitment(db, ctx.user.id, existing.id, patch);
      const s = await monthSummary(db, ctx.user, api.now());
      await api.reply(ctx, { text: `${existing.emoji} *${existing.name}* ya existía; lo dejé en ${S(cents)}${dueDay ? ` cada ${dueDay}` : existing.due_day ? ` cada ${existing.due_day}` : ''}.\n${s.libre_cents < 0 ? "🔴" : "🟢"} Libre para gastar: ${S(s.libre_cents)}.`, buttons: [{ id: 'q:compromisos', title: 'Ver compromisos' }] });
      return;
    }
    const cat = categorize({ type: 'gasto', amount: null, currency: 'PEN', merchant: name }, ctx.idx, ctx.rules).category;
    const root = cat ? ctx.idx.root(cat.id) : null;
    const c = await createCommitment(db, ctx.user.id, {
      name, emoji: root?.emoji ?? '📌', amount_cents: cents, category_id: cat?.id ?? null, account_id: accountId,
      frequency: weekday >= 0 ? 'semanal' : 'mensual', due_day: weekday >= 0 ? null : dueDay ?? Math.min(28, Number(ctx.today.slice(8, 10))), due_weekday: weekday >= 0 ? weekday + 1 : null
    });
    const s = await monthSummary(db, ctx.user, api.now());
    const cuando = weekday >= 0 ? `cada ${DIAS[weekday]}` : `cada ${c.due_day}`;
    await api.reply(ctx, {
      text: `📌 Compromiso *${c.name}* · ${S(cents)} · ${cuando}${cat ? ` · ${ctx.idx.label(cat.id)}` : ''}${accountId ? ` · con ${ctx.accounts.find((a) => a.id === accountId)?.name}` : ''}.${!dueDay && weekday < 0 ? ` No dijiste el día, así que lo puse el ${c.due_day}; cámbialo con "compromiso ${c.name.toLowerCase()} ${N(cents)} el 15".` : ''}\nYa está en tus compromisos del mes y se descuenta de tu Libre: ${S(s.libre_cents)}.\nCuando lo pagues, escríbeme "pagué ${c.name.toLowerCase()}".`,
      buttons: [{ id: 'q:compromisos', title: 'Ver compromisos' }, { id: `fr:cm:borrar:${c.id}`, title: 'Deshacer' }, ...(c.due_day && c.due_day < Number(ctx.today.slice(8, 10)) ? [{ id: `notif:pagado:${c.id}:${monthFirstDay(monthOf(ctx.today))}`, title: 'Ya lo pagué este mes' }] : [])]
    });
  },

  async pdf(ctx: BotCtx, api: BotApi, t: string) {
    const db = api.db;
    const monthWord = t.match(/\b(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)\b/)?.[1];
    const month = monthWord ? monthFromName(monthWord, ctx.today)! : /mes pasado|mes anterior/.test(t) ? addMonths(monthOf(ctx.today), -1) : monthOf(ctx.today);
    const type = /\bingresos?\b/.test(t) ? 'ingreso' : /\btodo\b|movimientos|transacciones/.test(t) ? null : 'gasto';
    const accHint = t.match(/\b(?:con|de|desde|por)\s+(?:la\s+|el\s+|mi\s+)?(tarjeta\s+\w+|[a-z]+(?:\s+[a-z]+)?)\s+en\s+pdf/)?.[1] ?? t.match(/\bcon\s+(?:la\s+|el\s+|mi\s+)?([a-z]+(?:\s+[a-z]+)?)\b/)?.[1];
    const account = accHint && !/pdf|gastos|mes|los|las|de/.test(accHint) ? matchAccount(ctx.accounts, accHint) : null;
    const from = monthFirstDay(month);
    const to = monthLastDay(month);
    const label = `${MESES[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;
    const list = await listTx(db, ctx.user.id, ctx.tz, { period: 'custom', from, to, type: type ?? 'todo', account: account?.id, limit: 1 });
    // total_cents de la lista es neto (ingresos − gastos): para "Gastos de…" se muestra el valor absoluto, no "-S/. 55"
    const desc = `${type === 'ingreso' ? 'Ingresos' : type === 'gasto' ? 'Gastos' : 'Movimientos'} de ${label}${account ? ` con ${account.name}` : ''}: ${list.count} movimiento${list.count === 1 ? '' : 's'} · ${type ? S(Math.abs(list.total_cents)) : `neto ${S(list.total_cents)}`}`;
    if (await hasPdfRoute()) {
      const qs = new URLSearchParams({ period: 'custom', from, to, ...(type ? { type } : {}), ...(account ? { account: account.id } : {}) }).toString();
      const link = await api.loginLink(ctx.user.id, encodeURIComponent(`/api/proxy/api/transacciones.pdf?${qs}`));
      await api.reply(ctx, { text: `📄 ${desc}.\nTu PDF (el enlace vale 24 h): ${link}` });
      return;
    }
    const isCurrent = month === monthOf(ctx.today);
    const link = await api.loginLink(ctx.user.id, encodeURIComponent(isCurrent ? `/transacciones?p=mes${type ? `&tipo=${type}` : ''}${account ? `&cuenta=${account.id}` : ''}` : `/reportes?period=mes&ref=${month}${account ? `&account=${account.id}` : ''}`));
    await api.reply(ctx, { text: `📄 ${desc}.\nEl PDF por chat llega pronto; mientras tanto los ves y descargas en CSV aquí: ${link}` });
  },

  async reporteOpcion(ctx: BotCtx, api: BotApi, op: string) {
    const db = api.db;
    const now = api.now();
    if (op === 'tipos') {
      const range = repRange('mes', undefined, now, ctx.tz);
      const [g, s] = await Promise.all([reporteGastos(db, ctx.user, range, null, ctx.idx), monthSummary(db, ctx.user, now)]);
      // base: el ingreso real del mes; si aún no cayó, el declarado (igual que la regla 50/30/20)
      const income = s.income_cents > 0 ? s.income_cents : ctx.user.monthly_income_cents ?? 0;
      const pctIng = (v: number) => (income > 0 ? ` · ${Math.round((v / income) * 100)} % del ingreso${s.income_cents > 0 ? '' : ' declarado'}` : '');
      const lines = [`📊 *Tipos y categorías · ${range.label}* · ${S(g.total_cents)}${pctIng(g.total_cents)}`];
      for (const l of g.lines.slice(0, 10)) lines.push(`· ${l.emoji} ${l.name}: ${S(l.total_cents)} (${l.pct} %)${l.children?.length ? ` → ${l.children.slice(0, 3).map((k) => `${k.name} ${S(k.total_cents)}`).join(', ')}` : ''}`);
      if (income > 0) lines.push('', `${s.income_cents > 0 ? 'Ingreso real' : 'Ingreso declarado'}: ${S(income)} · ${income >= g.total_cents ? 'Te quedó' : 'Gastaste de más'} el ${Math.round((Math.abs(income - g.total_cents) / income) * 100)} %`);
      await api.reply(ctx, { text: lines.join('\n') });
      return;
    }
    if (op === 'comercios') {
      const h = await reporteHormiga(db, ctx.user, 'mes', now, null, undefined, ctx.idx);
      const range = repRange('mes', undefined, now, ctx.tz);
      const rows = (await listTx(db, ctx.user.id, ctx.tz, { period: 'mes', type: 'gasto', limit: 500 })).rows.filter((r) => !ctx.idx.isNonExpense(r.category_id));
      const by = new Map<string, { n: number; total: number }>();
      for (const r of rows) { const k = (r.merchant ?? r.payee ?? r.cat_name ?? 'Sin nombre').trim(); const a = by.get(k) ?? { n: 0, total: 0 }; a.n++; a.total += r.amount_home_cents; by.set(k, a); }
      const top = [...by.entries()].sort((a, b) => b[1].total - a[1].total).slice(0, 8);
      const lines = [`🏪 *Dónde se te va · ${range.label}*`, ...top.map(([k, v], i) => `${i + 1}. ${k}: ${S(v.total)} (${v.n} ${v.n === 1 ? 'vez' : 'veces'})`)];
      if (h.by_merchant.length) lines.push('', `🐜 Hormiga más repetida: ${h.by_merchant.slice(0, 3).map((x) => `${x.name} ×${x.count}`).join(' · ')}`);
      await api.reply(ctx, { text: top.length ? lines.join('\n') : 'Aún no hay gastos este mes.' });
      return;
    }
    if (op === 'anio') {
      const r = await resumenReportes(db, ctx.user, 'anio', undefined, now);
      const year = r.gastos.range.ref.slice(0, 4);
      const months = r.gastos.totals_by_month.map((v, i) => ({ v, i })).filter((x) => x.v > 0);
      const max = months.length ? months.reduce((a, b) => (b.v > a.v ? b : a)) : null;
      const min = months.length ? months.reduce((a, b) => (b.v < a.v ? b : a)) : null;
      const saving = r.ingresos.total_cents - r.gastos.total_cents;
      const lines = [
        `🎉 *Tu ${year}*`,
        `Entró ${S(r.ingresos.total_cents)} · Salió ${S(r.gastos.total_cents)} · ${saving >= 0 ? `Te quedó *${S(saving)}*` : `Gastaste *${S(-saving)}* más de lo que entró`}${r.ingresos.total_cents > 0 && saving >= 0 ? ` (${Math.round((saving / r.ingresos.total_cents) * 100) } %)` : ''}`,
        ...(max ? [`Mes más caro: ${capital(MESES[max.i])} (${S(max.v)})${min!.i !== max.i ? ` · más tranquilo: ${capital(MESES[min!.i])} (${S(min!.v)})` : ''}`] : []),
        ...(r.gastos.top3.length ? ['Top 3 del año:', ...r.gastos.top3.map((c, i) => `${i + 1}. ${c.emoji} ${c.name} ${S(c.total_cents)} (${c.pct} %)`)] : []),
        r.medios.items[0] ? `💳 ${r.medios.tip}` : '',
        '', `Completo: ${await api.loginLink(ctx.user.id, '/reportes?period=anio')}`
      ].filter((l) => l !== '');
      await api.reply(ctx, { text: lines.join('\n') });
      return;
    }
    if (op === 'pdf') { await this.pdf!(ctx, api, 'reporte del mes en pdf'); return; }
  },

  async diagnostico(ctx: BotCtx, api: BotApi, p: string[]) {
    const db = api.db;
    const ask = async (i: number): Promise<OutMessage> => {
      const q = DIAG_QUESTIONS[i];
      const area = DIAG_AREAS.find((a) => a.key === q.area)!;
      return { text: `${area.emoji} *${i + 1} de ${DIAG_QUESTIONS.length} · ${area.name}*\n${q.text}`, list: { button: 'Responder', rows: q.options.map((o, k) => ({ id: `fr:diag:a:${i}:${k}`, title: o.text.slice(0, 24), description: o.text.length > 24 ? o.text.slice(0, 72) : undefined })) } };
    };
    if (p[2] === 'start') {
      const prev = await latestPendingAction(db, ctx.user.id, 'diag');
      if (prev) await deletePendingAction(db, ctx.user.id, prev.id);
      await createPendingAction(db, ctx.user.id, 'diag', { answers: {} }, 60);
      await api.reply(ctx, { text: '🩺 Vamos: 8 preguntas, una por mensaje. Responde tocando la opción (o con el número).' });
      await api.reply(ctx, await ask(0));
      return;
    }
    if (p[2] === 'a') {
      const i = Number(p[3]); const k = Number(p[4]);
      const pa = await latestPendingAction<{ answers: Record<string, number> }>(db, ctx.user.id, 'diag');
      if (!pa) { await api.reply(ctx, { text: 'El diagnóstico venció. Escribe /diagnostico para empezar de nuevo.' }); return; }
      const q = DIAG_QUESTIONS[i];
      if (!q) return;
      const answers = { ...(pa.payload.answers ?? {}), [q.area]: k };
      await deletePendingAction(db, ctx.user.id, pa.id);
      if (i + 1 < DIAG_QUESTIONS.length) {
        await createPendingAction(db, ctx.user.id, 'diag', { answers }, 60);
        await api.reply(ctx, await ask(i + 1));
        return;
      }
      const r = await guardarDiagnostico(db, ctx.user, answers, api.now());
      const areaName = (key: string) => DIAG_AREAS.find((a) => a.key === key);
      const sorted = Object.entries(r.scores).sort((a, b) => b[1] - a[1]);
      const strong = areaName(sorted[0][0]); const weak = areaName(sorted[sorted.length - 1][0]);
      await api.reply(ctx, {
        text: [
          `🩺 *Tu salud financiera: ${r.total} / 100*`,
          strong ? `Fuerte: ${strong.emoji} ${strong.name} (${sorted[0][1]})` : '', weak ? `A trabajar: ${weak.emoji} ${weak.name} (${sorted[sorted.length - 1][1]})` : '',
          '', '*3 acciones para este mes:*', ...r.actions.map((a, n) => `${n + 1}. ${a.text}`)
        ].filter((l) => l !== '').join('\n'),
        buttons: [{ id: 'notif:web:/diagnostico', title: 'Ver la rueda' }, { id: 'q:presupuesto', title: 'Mi presupuesto' }]
      });
    }
  }
} as BotModule & {
  crearCompromiso(ctx: BotCtx, api: BotApi, nameRaw: string, amountRaw: string, dueRaw: string | undefined, accountId?: string | null): Promise<void>;
  pdf(ctx: BotCtx, api: BotApi, t: string): Promise<void>;
  reporteOpcion(ctx: BotCtx, api: BotApi, op: string): Promise<void>;
  diagnostico(ctx: BotCtx, api: BotApi, p: string[]): Promise<void>;
};

