import type { BotModule, BotCtx, BotApi } from './index.js';
import { cardsView, createPendingAction, getPendingAction, latestPendingAction, deletePendingAction, createAccount, updateAccount, updateTx, findTx, listAccounts, normalizeText, formatMoney, parseAmount, toCents, dayLabel, todayYmd, type Account } from '@lucabot/core';
import { norm } from '../rules-parser.js';
import { S } from '../format.js';
import type { OutMessage } from '../../wa/types.js';
import { billetera, guardarLeidas, type BilleteraCard, type CuentaLeida } from '../../services/billetera.js';
import { cuentasListMessage } from '../onboarding.js';

// Mi billetera en WhatsApp. Ids de botón con prefijo "bill:".
//  · "mi billetera", "cuentas"      → resumen por tarjeta + [Ver una tarjeta] [+ Agregar]
//  · "bbva débito", "black"         → detalle de esa tarjeta (lo llama el bot después de mapear opciones numeradas)
//  · foto de "mis cuentas" del banco → lista leída + [Guardar] [Corregir] [Cancelar]
const cut = (s: string, n: number) => (Array.from(s).length > n ? Array.from(s).slice(0, n - 1).join('') + '…' : s);
const usd = (c: number) => formatMoney(c, { currency: 'USD' });
const plata = (c: number, cur: string) => (cur === 'USD' ? usd(c) : S(c));
const EMOJI: Record<BilleteraCard['kind'], string> = { debito: '🏦', credito: '💳', billetera: '📱', ahorro: '🏦', efectivo: '💵' };
const fin = (l4: string | null | undefined) => (l4 ? ` ·${l4}` : '');

const SECCIONES: [BilleteraCard['kind'], string][] = [['debito', 'Débito'], ['credito', 'Crédito'], ['billetera', 'Yape y Plin'], ['ahorro', 'Ahorro'], ['efectivo', 'Efectivo']];

async function resumen(ctx: BotCtx, api: BotApi): Promise<OutMessage> {
  const b = await billetera(api.db, ctx.user, api.now());
  if (!b.cards.length) return { text: '👛 *Mi billetera*\nTodavía está vacía. Agrega tu primera tarjeta o cuenta.', buttons: [{ id: 'bill:agregar', title: '+ Agregar' }] };
  const linea = (c: BilleteraCard) => (c.credit
    ? `💳 ${c.title}${fin(c.last4)}: ${c.credit.debt_cents > 0 ? `debes ${S(c.credit.debt_cents)}` : 'sin deuda'}${c.credit.due_cents > 0 && c.credit.pay_date ? `, paga ${S(c.credit.due_cents)} el ${dayLabel(c.credit.pay_date)}` : ''}`
    : `${EMOJI[c.kind]} ${c.title}${fin(c.last4)}: ${S(c.balance_cents)}${c.usd_cents ? ` + ${usd(c.usd_cents)}` : ''}${c.accounts.length > 1 ? ` (${c.accounts.length} cuentas)` : ''}${c.savings_cents ? `, ahorro ${S(c.savings_cents)}` : ''}`);
  const lines = SECCIONES.flatMap(([k, t]) => { const xs = b.cards.filter((c) => c.kind === k); return xs.length ? ['', `*${t}*`, ...xs.map(linea)] : []; });
  const aparte = [b.usd_cents ? usd(b.usd_cents) : null, b.cts_cents ? `CTS ${S(b.cts_cents)}` : null].filter(Boolean).join(' · ');
  return {
    text: [`👛 *Mi billetera*`, `Disponible para gastar: *${S(b.disponible_cents)}*`, ...(b.credit_available_cents !== null ? [`Crédito disponible: ${S(b.credit_available_cents)} (prestado, no suma)`] : []), ...(b.ahorrado_cents ? [`Ahorrado: ${S(b.ahorrado_cents)}`] : []), ...(aparte ? [`Aparte: ${aparte}`] : []), ...lines].join('\n'),
    buttons: [{ id: 'bill:ver', title: 'Ver una tarjeta' }, { id: 'bill:agregar', title: '+ Agregar' }]
  };
}

async function detalle(ctx: BotCtx, api: BotApi, c: BilleteraCard): Promise<OutMessage> {
  if (c.credit) {
    const k = c.credit;
    const people = k.people.filter((p) => p.amount_cents > 0 || !p.me);
    return {
      text: [`💳 *${c.title}*${fin(c.last4)}`, `Debes en total: *${S(k.debt_cents)}*`, ...(k.limit_cents ? [`Línea ${S(k.limit_cents)}, te quedan ${S(k.available_cents ?? 0)}`] : []),
        ...(k.due_cents > 0 && k.pay_date ? [`Pagas ${S(k.due_cents)} el ${dayLabel(k.pay_date)}`] : k.pay_day ? [`Corte el ${k.cut_day ?? '?'} y pago el ${k.pay_day} de cada mes`] : []),
        ...(people.length > 1 || people.some((p) => !p.me) ? ['', '*Quién consumió*', ...k.people.map((p) => `· ${p.name}: ${S(p.amount_cents)}`)] : [])].join('\n'),
      buttons: [...(k.due_cents > 0 ? [{ id: `metas:tarjeta:pagar:${k.account_id}`, title: 'Pagar' }] : []), { id: `bill:cons:${k.account_id}`, title: 'Ver consumos' }]
    };
  }
  const linea = (a: BilleteraCard['accounts'][number]) => `${a.is_main ? '⭐' : a.pocket_of ? '🐷' : '·'} ${a.name}${a.last4 && !a.name.includes(a.last4) ? fin(a.last4) : ''}: ${plata(a.balance_cents, a.currency)}${a.linked_to ? ' (mismo saldo)' : ''}`;
  const suelto = c.kind !== 'debito'; const pen = c.accounts.filter((a) => a.currency === 'PEN' && !a.is_cts && (suelto || a.kind === 'gastar')), aho = suelto ? [] : c.accounts.filter((a) => a.currency === 'PEN' && !a.is_cts && a.kind === 'guardar'), dol = c.accounts.filter((a) => a.currency === 'USD'), cts = c.accounts.filter((a) => a.is_cts && a.currency === 'PEN');
  return {
    text: [`${EMOJI[c.kind]} *${c.title}*${fin(c.last4)}: ${S(c.balance_cents)}`, ...pen.map(linea), ...(aho.length ? ['', '*Ahorro, no suma a tu disponible*', ...aho.map(linea)] : []), ...(dol.length ? ['', '*Dólares, se ven aparte*', ...dol.map(linea)] : []), ...(cts.length ? ['', '*CTS, no suma a tu disponible*', ...cts.map(linea)] : []),
      ...(c.accounts.some((a) => a.is_main) ? ['', '⭐ Principal: de aquí sale lo que pagas con la tarjeta.'] : c.needs_main ? ['', 'Falta decirme de cuál sale lo que pagas con la tarjeta.'] : [])].join('\n'),
    buttons: [...(c.needs_main ? [{ id: `bill:main:${c.accounts[0].id}`, title: 'Elegir principal' }] : []), { id: 'bill:ver', title: 'Ver otra' }, { id: 'bill:agregar', title: '+ Agregar' }]
  };
}

/** "bbva débito", "black": el mensaje entero tiene que ser el nombre de una tarjeta. null = no era eso. */
export async function detallePorNombre(ctx: BotCtx, text: string, api: BotApi): Promise<OutMessage | null> {
  const t = norm(text).replace(/^\//, '').replace(/^(ver|mi|la|tarjeta)\s+/, '').trim();
  if (t.length < 3 || t.length > 40 || /\d/.test(t.replace(/\b\d{4}\b/, ''))) return null;
  if (!ctx.accounts.some((a) => normalizeText(`${a.bank ?? ''} ${a.name} debito credito ahorro`).includes(t.split(' ')[0]))) return null;
  const b = await billetera(api.db, ctx.user, api.now());
  const sin = (s: string) => normalizeText(s).replace(/\b(credito|tarjeta)\b/g, '').replace(/\s+/g, ' ').trim();
  const hit = b.cards.find((c) => normalizeText(c.title) === t) ?? b.cards.find((c) => c.kind === 'debito' && [normalizeText(`debito ${c.bank ?? ''}`), normalizeText(c.bank ?? '')].includes(t))
    ?? b.cards.find((c) => c.kind === 'credito' && (sin(c.title) === t || sin(c.title).split(' ').includes(t) && b.cards.filter((x) => sin(x.title).split(' ').includes(t)).length === 1));
  return hit ? detalle(ctx, api, hit) : null;
}

// ---------- captura con la lista de cuentas ----------
interface Leidas { bank: string | null; items: CuentaLeida[]; editando?: boolean }
function leidasMsg(id: string, l: Leidas, accounts: Account[]): OutMessage {
  const dif = (i: CuentaLeida) => { const a = accounts.find((x) => x.id === i.account_id); if (!a) return 'ya la tenías, solo cambia el saldo'; const d = (i.type === 'credito' ? -Math.abs(i.balance_cents) : i.balance_cents) - a.balance_cents; return d === 0 ? 'ya cuadra ✅' : `ya la tenías, ajuste de ${d < 0 ? '−' : '+'}${plata(Math.abs(d), i.currency)}`; };
  const pista = (i: CuentaLeida) => (i.account_id ? dif(i) : i.type === 'cts' ? 'nueva, CTS, no suma' : i.currency === 'USD' ? 'nueva, dólares aparte' : i.type === 'credito' ? 'nueva, tarjeta de crédito' : 'nueva');
  return {
    text: [`📸 Leí ${l.items.length === 1 ? '1 cuenta' : `${l.items.length} cuentas`}${l.bank ? ` de ${l.bank}` : ''}:`, ...l.items.map((i, n) => `${n + 1}. ${i.name}${i.last4 && !i.name.includes(i.last4) ? fin(i.last4) : ''}: ${i.type === 'credito' ? 'debes ' : ''}${plata(i.balance_cents, i.currency)} (${pista(i)})`), '', '¿Las guardo? Todavía no cambié nada.'].join('\n'),
    buttons: [{ id: `bill:ok:${id}`, title: '✅ Guardar' }, { id: `bill:edit:${id}`, title: 'Corregir' }, { id: `bill:no:${id}`, title: 'Cancelar' }]
  };
}
export async function proponerLeidas(ctx: BotCtx, api: BotApi, l: Leidas): Promise<OutMessage> {
  const pa = await createPendingAction(api.db, ctx.user.id, 'cuentas_leidas', { ...l }, 60 * 24);
  return leidasMsg(pa.id, l, ctx.accounts);
}
/** ¿Tocó "Con una captura" hace poco? Entonces la siguiente foto es la lista de cuentas. */
export async function esperaCaptura(ctx: BotCtx, api: BotApi): Promise<boolean> {
  const pa = await latestPendingAction(api.db, ctx.user.id, 'billetera_captura');
  if (pa) await deletePendingAction(api.db, ctx.user.id, pa.id);
  return !!pa;
}

// ---------- "con la 1234" y no existe ----------
const L4_RE = /\s*\b(?:con|desde)\s+(?:(?:la|el|mi)\s+(?:(?:cuenta|tarjeta)\s+)?|(?:cuenta|tarjeta)\s+)(?:(?:que\s+)?termina(?:da)?\s+en\s+)?(\d{4})\b/i;
/** Números de una cuenta que no existe: se quitan del texto para que no se lean como monto. null si no hay. */
export function last4Desconocido(text: string): { last4: string; resto: string } | null {
  const m = text.match(L4_RE);
  if (!m) return null;
  const resto = text.replace(L4_RE, '').trim();
  return /\d/.test(resto) ? { last4: m[1], resto } : null; // "pagué con la 1234": sin otro número no se toca
}
export async function preguntarLast4(ctx: BotCtx, api: BotApi, last4: string, txId: string): Promise<OutMessage | null> {
  const b = await billetera(api.db, ctx.user, api.now());
  const deb = b.cards.filter((c) => c.kind === 'debito' && c.bank).slice(0, 2);
  if (!deb.length) return null;
  const pa = await createPendingAction(api.db, ctx.user.id, 'last4_nueva', { tx_id: txId, last4 }, 60 * 24 * 7);
  return { text: `No tengo una cuenta que termine en *${last4}*. ¿La agrego?`, buttons: [...deb.map((c) => ({ id: `bill:l4:${pa.id}:${c.accounts[0].id}`, title: cut(`A ${c.title}`, 20) })), { id: `bill:l4:${pa.id}:no`, title: 'No' }] };
}

export const module: BotModule = {
  name: 'billetera',
  async handleText(ctx, text, api) {
    const t = norm(text);
    if (/^\/?(?:ver )?(?:mi )?billetera$|^\/?(?:mis )?cuentas$/.test(t)) { await api.reply(ctx, await resumen(ctx, api)); return true; }
    if (/^(?:agregar|agrega|nueva|anadir) (?:una )?(?:cuenta|tarjeta|cuenta o tarjeta)$/.test(t)) return module.handleButton!(ctx, 'bill:agregar', api);
    // corrigiendo lo leído de la captura: "2 350" cambia el saldo de la 2, "quita 3" la saca
    const edit = t.match(/^(?:la\s+)?(\d{1,2})(?:\s+(?:es|tiene|son|:)?\s*|\s*[:=]\s*)(?:s\/\.?\s*|us\$\s*|\$\s*)?(\d[\d.,]*)$/), quita = t.match(/^(?:quita|quitar|saca|sacar|borra)\s+(?:la\s+)?(\d{1,2})$/);
    if (edit || quita) {
      const pa = await latestPendingAction<Leidas & Record<string, unknown>>(api.db, ctx.user.id, 'cuentas_leidas');
      if (!pa?.payload.editando) return false;
      const n = Number((edit ?? quita)![1]) - 1; const items = [...pa.payload.items];
      if (!items[n]) { await api.reply(ctx, { text: `Solo hay ${items.length} en la lista. Dime el número, por ejemplo "2 350".` }); return true; }
      if (quita) items.splice(n, 1);
      else { const v = parseAmount(edit![2]); if (v === null) return false; items[n] = { ...items[n], balance_cents: toCents(v) }; }
      await deletePendingAction(api.db, ctx.user.id, pa.id);
      await api.reply(ctx, items.length ? await proponerLeidas(ctx, api, { bank: pa.payload.bank, items, editando: true }) : { text: 'Quedó vacía, así que no guardé nada.' });
      return true;
    }
    return false;
  },
  async handleButton(ctx, id, api) {
    const [k, a, p, q] = id.split(':');
    if (k !== 'bill') return false;
    const { db } = api; const say = async (m: OutMessage) => { await api.reply(ctx, m); return true; };
    if (a === 'mia') return say(await resumen(ctx, api));
    if (a === 'ver') {
      const b = await billetera(db, ctx.user, api.now());
      if (!b.cards.length) return say(await resumen(ctx, api));
      return say({ text: '¿Cuál quieres ver?', list: { button: 'Mis tarjetas', rows: b.cards.slice(0, 10).map((c) => ({ id: `bill:card:${c.accounts[0].id}`, title: cut(c.title, 24), description: c.credit ? (c.credit.debt_cents > 0 ? `debes ${S(c.credit.debt_cents)}` : 'sin deuda') : S(c.balance_cents) })) } });
    }
    if (a === 'card') {
      const c = (await billetera(db, ctx.user, api.now())).cards.find((x) => x.accounts.some((y) => y.id === p));
      return say(c ? await detalle(ctx, api, c) : { text: 'Esa tarjeta ya no está en tu billetera.' });
    }
    if (a === 'cons') {
      const c = (await cardsView(db, ctx.user, api.now())).find((x) => x.account.id === p);
      if (!c) return say({ text: 'Esa tarjeta ya no está en tu billetera.' });
      const txs = c.cycle_txs.slice(0, 12);
      return say({ text: txs.length ? [`💳 *${c.account.name}*, consumos de este ciclo`, ...txs.map((x) => `· ${dayLabel(todayYmd(new Date(x.occurred_at), ctx.tz))} ${x.merchant} ${S(x.amount_cents)}${x.person_tag ? ` (${x.person_tag})` : ''}`), ...(c.cycle_txs.length > txs.length ? [`y ${c.cycle_txs.length - txs.length} más en la web`] : [])].join('\n') : `${c.account.name} no tiene consumos en este ciclo.` });
    }
    if (a === 'agregar') return say({ text: '👛 ¿Qué quieres agregar?', buttons: [{ id: 'bill:como:deb', title: 'Débito o cuenta' }, { id: 'bill:como:tc', title: 'Tarjeta de crédito' }, { id: 'bill:mano:efe', title: 'Efectivo o Yape' }] });
    if (a === 'como') return say({ text: '¿Cómo la agregamos?', buttons: [{ id: `bill:mano:${p}`, title: 'A mano' }, { id: 'bill:captura', title: 'Con una captura' }] });
    if (a === 'mano') {
      const m = cuentasListMessage(ctx.accounts); const link = await api.loginLink(ctx.user.id, '/billetera');
      const es = (r: string) => (/cr[eé]dito/i.test(r) ? 'tc' : /yape|plin|efectivo/i.test(r) ? 'efe' : 'deb');
      const rows = (m.list?.rows ?? []).filter((r) => !p || es(r.title) === p);
      return say(rows.length ? { text: `Elige qué agregas y te pregunto el saldo. Si es otro banco o una segunda cuenta, hazlo aquí:\n${link}`, list: { button: 'Elegir', rows } } : { text: `Agrégala aquí:\n${link}` });
    }
    if (a === 'captura') {
      await createPendingAction(db, ctx.user.id, 'billetera_captura', {}, 60);
      return say({ text: '📸 Mándame la captura de la pantalla de tu banco donde salen todas tus cuentas con su saldo. Tapa lo que no quieras mostrar; solo uso el nombre, los 4 últimos números y el saldo.' });
    }
    if (a === 'main') {
      const c = (await billetera(db, ctx.user, api.now())).cards.find((x) => x.accounts.some((y) => y.id === p));
      const ops = (c?.accounts ?? []).filter((x) => x.type === 'debito' && x.currency === 'PEN' && !x.is_cts && !x.linked_to);
      return say(ops.length ? { text: `¿De cuál sale lo que pagas con la tarjeta de ${c!.bank ?? c!.title}?`, list: { button: 'Elegir cuenta', rows: ops.slice(0, 10).map((x) => ({ id: `bill:setmain:${x.id}`, title: cut(x.name, 24), description: S(x.balance_cents) })) } } : { text: 'Esa tarjeta no tiene una cuenta de débito en soles.' });
    }
    if (a === 'setmain') {
      const acc = ctx.accounts.find((x) => x.id === p && x.type === 'debito' && x.currency === 'PEN' && !x.is_cts && !x.linked_to);
      if (!acc) return say({ text: 'Esa cuenta no puede ser la principal.' });
      await updateAccount(db, ctx.user.id, acc.id, { is_main: true });
      return say({ text: `⭐ Listo. Lo que pagues con la tarjeta de ${acc.bank ?? acc.name} sale de *${acc.name}*.` });
    }
    if (a === 'ok' || a === 'edit' || a === 'no') {
      const pa = await getPendingAction<Leidas & Record<string, unknown>>(db, ctx.user.id, p);
      if (!pa || pa.kind !== 'cuentas_leidas') return say({ text: 'Esa lista ya venció o ya la guardaste. Mándame la captura de nuevo.' });
      await deletePendingAction(db, ctx.user.id, pa.id);
      if (a === 'no') return say({ text: 'Cancelado. No cambié ninguna cuenta.' });
      if (a === 'edit') {
        await createPendingAction(db, ctx.user.id, 'cuentas_leidas', { ...pa.payload, editando: true }, 60 * 24);
        return say({ text: 'Dime el número y el saldo correcto, por ejemplo "2 350". Para sacar una de la lista: "quita 3".' });
      }
      const r = await guardarLeidas(db, ctx.user.id, pa.payload.bank, pa.payload.items);
      const m = await resumen(ctx, api);
      const hecho = [r.updated ? `${r.updated} con saldo al día` : null, r.created ? `${r.created} ${r.created === 1 ? 'nueva' : 'nuevas'}` : null].filter(Boolean).join(' y ');
      return say({ ...m, text: `✅ Guardado: ${hecho}.\n\n${m.text}` });
    }
    if (a === 'l4') {
      const pa = await getPendingAction<{ tx_id: string; last4: string }>(db, ctx.user.id, p);
      if (!pa || pa.kind !== 'last4_nueva') return say({ text: 'Esa pregunta ya venció.' });
      await deletePendingAction(db, ctx.user.id, pa.id);
      if (q === 'no') return say({ text: 'Está bien, el gasto se queda donde lo anoté.' });
      const all = await listAccounts(db, ctx.user.id, true); const base = all.find((x) => x.id === q);
      if (!base) return say({ text: 'Esa cuenta ya no está en tu billetera.' });
      const { last4, tx_id } = pa.payload; const bank = base.bank ?? base.name;
      const delBanco = all.filter((x) => x.is_active && !x.linked_to && x.type === 'debito' && normalizeText(x.bank ?? x.name) === normalizeText(bank));
      let acc: Account | null;
      if (delBanco.length === 1 && !base.last4 && !/\b\d{4}\b/.test(base.name)) acc = await updateAccount(db, ctx.user.id, base.id, { last4 });
      else { let name = `${bank} ${last4}`; for (let n = 2; all.some((x) => normalizeText(x.name) === normalizeText(name)); n++) name = `${bank} ${last4} (${n})`; acc = await createAccount(db, ctx.user.id, { name, bank, type: 'debito', kind: 'gastar', last4, sort_order: all.length + 1 }); }
      const tx = await findTx(db, ctx.user.id, tx_id);
      if (tx && acc) await updateTx(db, ctx.user.id, tx.id, { account_id: acc.id });
      return say({ text: `✅ Listo: ·${last4} es *${acc?.name}*.${tx ? ` ${tx.merchant ?? tx.payee ?? 'Tu gasto'} ${S(tx.amount_home_cents)} quedó ahí.` : ''}${acc && acc.id !== base.id ? `\nPonle su saldo cuando puedas: "saldo ${acc.name.toLowerCase()} 350".` : ''}` });
    }
    return false;
  }
};
