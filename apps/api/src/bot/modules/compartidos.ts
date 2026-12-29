import type { BotModule, BotApi, BotCtx } from './index.js';
import type { OutMessage } from '../../wa/types.js';
import {
  listSpaces, findSpace, listMembers, createSpace, joinSpaceByCode, shareExpense, findSpaceExpenseByTx, isSharedAccount, cardsForAccount, findAdditionalCard, findTx,
  createPendingAction, getPendingAction, latestPendingAction, deletePendingAction, many, normalizeMerchant, partCents, type Db, type TxRow
} from '@lucabot/core';
import { norm } from '../rules-parser.js';
import { spacesOverview, spaceDetail, inviteText, ensureInvite, registerCardConsumo, currentMonth, S } from '../../services/compartidos.js';
import { cut } from '../../wa/transports.js';

// Módulo "compartidos" en WhatsApp. Solo este módulo edita este archivo.
// Comandos: /compartidos · "comparte el gasto de metro con brenda 50/50" · "invita a brenda" · "código ABCDEF" / "unirme ABCDEF" · /importar
// Expuesto para el integrador (bot/index.ts): sharedAccountQuestion(), importDocumentMessage(), cardQuestion().

const cap = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

function spaceLine(s: { emoji: string; name: string; total_cents: number; my_part_cents: number }): string {
  return `${s.emoji} *${s.name}* · ${S(s.total_cents)} · tu parte ${S(s.my_part_cents)}`;
}

async function overviewMessage(ctx: BotCtx, api: BotApi): Promise<OutMessage> {
  const month = currentMonth(api.now(), ctx.tz);
  const o = await spacesOverview(api.db, ctx.user, month);
  const link = await api.loginLink(ctx.user.id, '/compartidos');
  if (!o.spaces.length) {
    return { text: `👥 Aún no compartes gastos con nadie. ¿Creamos un espacio? Por ejemplo "${ctx.user.name} y Brenda" para el mercado y la casa.\n\nEscríbeme "invita a <nombre>" y te doy el código.\n${link}`, buttons: [{ id: 'compartidos:crear', title: 'Crear espacio' }, { id: 'compartidos:unirme', title: 'Tengo un código' }] };
  }
  const lines = [`👥 *Compartidos · ${monthName(month)}*`, ...o.spaces.map(spaceLine)];
  const d = await spaceDetail(api.db, ctx.user, o.spaces[0].id, month);
  if (d?.summary.debts.length) for (const x of d.summary.debts) lines.push(x.to_user_id === ctx.user.id ? `💸 ${x.from_name} te debe ${S(x.amount_cents)}` : x.from_user_id === ctx.user.id ? `💸 Le debes ${S(x.amount_cents)} a ${x.to_name}` : '');
  lines.push(`\nTu parte en total: *${S(o.my_part_total_cents)}*`, `Para marcar un gasto: "comparte el gasto de metro con ${otherName(o.spaces[0].members, ctx.user.id) ?? 'brenda'} 50/50".`, link);
  return { text: lines.filter(Boolean).join('\n'), buttons: [{ id: 'compartidos:ver', title: 'Ver espacios' }, { id: 'compartidos:invitar', title: 'Invitar' }] };
}

function otherName(members: { user_id: string; name: string }[], me: string): string | null {
  return members.find((m) => m.user_id !== me)?.name.split(' ')[0].toLowerCase() ?? null;
}

function monthName(month: string): string {
  const M = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'setiembre', 'octubre', 'noviembre', 'diciembre'];
  return M[Number(month.slice(5, 7)) - 1] ?? month;
}

async function inviteMessage(ctx: BotCtx, api: BotApi, name: string | null): Promise<OutMessage> {
  const spaces = (await listSpaces(api.db, ctx.user.id)).filter((s) => s.role === 'owner');
  let space: { id: string; name: string } | null = name ? spaces.find((s) => norm(s.name).includes(norm(name))) ?? null : null;
  if (!space && spaces.length === 1 && !name) space = spaces[0];
  if (!space) {
    const who = name ? cap(name) : 'alguien';
    space = await createSpace(api.db, ctx.user.id, { name: name ? `${ctx.user.name.split(' ')[0]} y ${cap(name)}` : `Espacio de ${ctx.user.name.split(' ')[0]}`, emoji: '👫' });
    const code = await ensureInvite(api.db, space.id, ctx.user.id, name ? cap(name) : null);
    return { text: `Listo, creé el espacio *${space.name}* 👫\n\nReenvíale esto a ${who}:\n\n${inviteText(space.name, code, api.webUrl(), ctx.user.name)}\n\nEl código vence en 14 días. Reparto inicial 50/50; lo cambias en la web.` };
  }
  const code = await ensureInvite(api.db, space.id, ctx.user.id, name ? cap(name) : null);
  return { text: `Código del espacio *${space.name}*: *${code}*\n\nReenvía esto:\n\n${inviteText(space.name, code, api.webUrl(), ctx.user.name)}` };
}

/** Pide el código y deja la acción pendiente "esperando_codigo" para aceptar las 6 letras sueltas en el siguiente mensaje */
async function askCodeMessage(ctx: BotCtx, api: BotApi): Promise<OutMessage> {
  await createPendingAction(api.db, ctx.user.id, 'esperando_codigo', {}, 120);
  return { text: 'Escríbeme el código de 6 letras que te pasaron (por ejemplo ABCDEF). También vale "código ABCDEF".' };
}

async function joinMessage(ctx: BotCtx, api: BotApi, code: string): Promise<OutMessage> {
  const r = await joinSpaceByCode(api.db, ctx.user.id, code);
  if (!r.ok) return { text: r.reason === 'vencido' ? 'Ese código ya se usó o venció. Pídele uno nuevo a quien te invitó.' : 'No encontré ese código 🤔 Revisa las 6 letras (sin ceros ni la letra O).' };
  const members = await listMembers(api.db, r.space.id);
  const link = await api.loginLink(ctx.user.id, '/compartidos');
  return { text: `${r.already ? 'Ya estabas' : 'Ya estás'} en *${r.space.name}* ${r.space.emoji} con ${members.filter((m) => m.user_id !== ctx.user.id).map((m) => m.name).join(', ')}.\nReparto: ${members.map((m) => `${m.name.split(' ')[0]} ${Number(m.share_pct)} %`).join(' · ')}.\n\nTu plan y tus demás gastos siguen siendo tuyos; aquí solo se ve lo del espacio.\n${link}` };
}

/** "comparte el gasto de metro con brenda 50/50" · "comparte metro con brenda" · "compartir el último con brenda 60/40" */
async function shareByText(ctx: BotCtx, api: BotApi, text: string): Promise<OutMessage | null> {
  const t = norm(text);
  const m = t.match(/^(?:comparte|compartir|comparto|marca como compartido)\s+(?:el\s+)?(?:gasto\s+(?:de\s+|del\s+)?)?(.+?)\s+con\s+([a-z]+)(?:\s+(\d{1,3})\s*[\/-]\s*(\d{1,3}))?$/);
  if (!m) return null;
  const target = m[1].replace(/^(el|la|lo|los|las)\s+/, '').trim();
  const who = m[2];
  const spaces = await listSpaces(api.db, ctx.user.id);
  if (!spaces.length) return { text: `Aún no tienes un espacio con ${cap(who)}. Escríbeme "invita a ${who}" y te doy el código.` };
  let space = null as (typeof spaces)[number] | null;
  let members: Awaited<ReturnType<typeof listMembers>> = [];
  for (const s of spaces) {
    const ms = await listMembers(api.db, s.id);
    if (ms.some((x) => x.user_id !== ctx.user.id && norm(x.name).split(' ')[0] === who) || norm(s.name).includes(who)) { space = s; members = ms; break; }
  }
  if (!space) { space = spaces[0]; members = await listMembers(api.db, space.id); }
  // último gasto con ese comercio (o el último gasto si dice "último")
  const rows = await many<TxRow>(api.db, `select * from transactions where user_id = $1 and type = 'gasto' and status <> 'por_confirmar' and amount_cents > 0 order by occurred_at desc limit 60`, [ctx.user.id]);
  const isLast = /^(ultimo|el ultimo|ese|eso|este)$/.test(target);
  const tx = isLast ? rows[0] : rows.find((r) => normalizeMerchant(r.merchant ?? r.payee).includes(normalizeMerchant(target)) || normalizeMerchant(target).includes(normalizeMerchant(r.merchant ?? r.payee) || '\u0000'));
  if (!tx) return { text: `No encontré un gasto reciente de "${target}". Si es nuevo, regístralo primero ("${target} 50") y luego me dices "comparte el gasto de ${target} con ${who}".` };
  const me = members.find((x) => x.user_id === ctx.user.id);
  const others = members.filter((x) => x.user_id !== ctx.user.id);
  if (!others.length) return { text: `En *${space.name}* todavía estás solo. Cuando ${cap(who)} entre con el código, me vuelves a pedir que lo comparta.` };
  let split = members.map((x) => ({ user_id: x.user_id, pct: Number(x.share_pct) }));
  if (m[3] && m[4]) {
    const a = Number(m[3]), b = Number(m[4]);
    if (a + b !== 100) return { text: `El reparto ${a}/${b} no suma 100. Prueba 50/50 o 60/40.` };
    const other = others.find((x) => norm(x.name).split(' ')[0] === who) ?? others[0];
    split = [{ user_id: ctx.user.id, pct: a }, { user_id: other.user_id, pct: b }, ...others.filter((x) => x.user_id !== other.user_id).map((x) => ({ user_id: x.user_id, pct: 0 }))];
  }
  const already = await findSpaceExpenseByTx(api.db, tx.id);
  const e = await shareExpense(api.db, space.id, ctx.user.id, { id: tx.id, amount_home_cents: tx.amount_home_cents }, split);
  const myPart = partCents(e.amount_cents, split.find((p) => p.user_id === ctx.user.id)?.pct ?? 0);
  const lines = [`${already ? 'Actualicé' : 'Listo'} 👥 *${tx.merchant ?? tx.payee ?? 'Gasto'}* ${S(tx.amount_home_cents)} va a *${space.name}*.`,
    `Reparto: ${split.filter((p) => p.pct > 0).map((p) => `${members.find((x) => x.user_id === p.user_id)?.name.split(' ')[0]} ${p.pct} %`).join(' · ')} → tu parte ${S(myPart)}${me ? '' : ''}.`,
    `Lo pagaste tú, así que ${others.map((x) => x.name.split(' ')[0]).join(' y ')} te ${others.length > 1 ? 'deben' : 'debe'} ${S(e.amount_cents - myPart)}.`];
  return { text: lines.join('\n'), buttons: [{ id: `compartidos:quitar:${e.id}:${space.id}`, title: 'Deshacer' }, { id: 'compartidos:ver', title: 'Ver espacio' }] };
}

/**
 * Para el integrador: al registrar un gasto desde una cuenta marcada como compartida, preguntar "¿Es compartido?".
 * Devuelve null si la cuenta no es compartida. Llamar después de insertar el gasto (txId) y antes de responder.
 */
export async function sharedAccountQuestion(db: Db, userId: string, accountId: string | null | undefined, txId: string, merchant: string | null, amountCents: number): Promise<OutMessage | null> {
  const r = await isSharedAccount(db, userId, accountId);
  if (!r.shared) return null;
  const sp = r.spaces[0];
  const members = await listMembers(db, sp.id);
  const others = members.filter((m) => m.user_id !== userId);
  if (!others.length) return null;
  const me = members.find((m) => m.user_id === userId);
  return {
    text: `👥 Esa cuenta es compartida (${sp.name}). ¿${merchant ?? 'Este gasto'} ${S(amountCents)} es compartido?`,
    buttons: [{ id: `compartidos:si:${txId}:${sp.id}`, title: cut(`Sí, ${Number(me?.share_pct ?? 50)}/${Number(others[0].share_pct)}`, 20) }, { id: `compartidos:no:${txId}`, title: 'No, es mío' }]
  };
}

/** Para el integrador: cuando el gasto sale de una tarjeta con adicionales, preguntar quién consumió. null si no hay adicionales. */
export async function cardQuestion(db: Db, userId: string, accountId: string | null | undefined, txId: string, amountCents: number): Promise<OutMessage | null> {
  if (!accountId) return null;
  const cards = await cardsForAccount(db, userId, accountId);
  if (!cards.length) return null;
  const buttons = cards.slice(0, 2).map((c) => ({ id: `compartidos:tarjeta:${txId}:${c.id}`, title: cut(`Fue ${c.person_name}`, 20) }));
  return { text: `💳 Esa tarjeta tiene adicional${cards.length > 1 ? 'es' : ''} (${cards.map((c) => c.person_name).join(', ')}). ¿Quién consumió los ${S(amountCents)}?`, buttons: [...buttons, { id: `compartidos:tarjeta:${txId}:yo`, title: 'Fui yo' }] };
}

/** Para el integrador: el usuario mandó un documento (.zip/.txt/.xlsx/.csv) al bot → enlace a Importar con sesión. */
export async function importDocumentMessage(api: BotApi, userId: string, filename?: string | null): Promise<OutMessage> {
  const link = await api.loginLink(userId, '/importar');
  const f = filename ? ` *${filename}*` : '';
  return { text: `📥 Veo que me mandaste un archivo${f}. Por aquí no lo puedo leer, pero en la web sí: súbelo en *Importar* y te muestro cada movimiento antes de guardarlo (sirve el export del chat de WhatsApp, un Excel o el estado de cuenta del banco).\n${link}` };
}

export const module: BotModule = {
  name: 'compartidos',
  menuLines: () => [{ text: '👥 /compartidos · gastos con tu pareja o familia', moduleKey: 'compartidos' }, { text: '📥 /importar · trae tu historial', moduleKey: 'importar' }],
  commands: [
    { match: /^\/?(compartidos?|espacios?|mis espacios|compartir)$/, moduleKey: 'compartidos' },
    { match: /^\/?(importar|importa|historial|subir historial|importar historial)$/, moduleKey: 'importar' }
  ],

  async handleText(ctx, text, api) {
    const t = norm(text);
    if (/^\/?(compartidos?|espacios?|mis espacios|compartir)$/.test(t)) { await api.reply(ctx, await overviewMessage(ctx, api)); return true; }
    if (/^\/?(importar|importa|historial|subir historial|importar historial)$/.test(t)) { await api.reply(ctx, await importDocumentMessage(api, ctx.user.id)); return true; }
    const inv = t.match(/^(?:invita(?:r)?|invitale|invitar)\s+(?:a\s+)?(?:mi\s+)?([a-z]+)(?:\s+al? espacio)?$/) ?? t.match(/^(?:nuevo espacio|crear espacio)(?:\s+con\s+([a-z]+))?$/);
    if (inv) { await api.reply(ctx, await inviteMessage(ctx, api, inv[1] ?? null)); return true; }
    // "código ABCDEF" explícito: entra sin estado previo
    const join = t.match(/^(?:codigo|unirme|unirme con|entrar con|usar codigo|tengo el codigo|tengo un codigo)\s*:?\s*([a-z]{6})$/);
    if (join) { await api.reply(ctx, await joinMessage(ctx, api, join[1])); return true; }
    // "tengo un código" / "código" sin letras: se queda esperando el código (acción pendiente "esperando_codigo", 2 h)
    if (/^\/?(?:codigo|tengo (?:un|el) codigo|unirme|unirme a un espacio)$/.test(t)) { await api.reply(ctx, await askCodeMessage(ctx, api)); return true; }
    const shared = await shareByText(ctx, api, text);
    if (shared) { await api.reply(ctx, shared); return true; }
    // 6 letras sueltas: solo cuentan como código si se lo pedimos (evita tomar palabras de 6 letras como códigos)
    if (/^[a-z]{6}$/.test(t)) {
      const waiting = await latestPendingAction(api.db, ctx.user.id, 'esperando_codigo');
      if (waiting) {
        await deletePendingAction(api.db, ctx.user.id, waiting.id);
        await api.reply(ctx, await joinMessage(ctx, api, t));
        return true;
      }
    }
    return false;
  },

  async handleButton(ctx, id, api) {
    if (!id.startsWith('compartidos:')) return false;
    const [, action, a, b] = id.split(':');
    const db = api.db;
    if (action === 'ver') { await api.reply(ctx, { text: `Tus espacios en la web:\n${await api.loginLink(ctx.user.id, '/compartidos')}` }); return true; }
    if (action === 'crear' || action === 'invitar') { await api.reply(ctx, { text: 'Dime a quién invitas, por ejemplo: "invita a Brenda". Te doy un código de 6 letras y el texto listo para reenviar.' }); return true; }
    if (action === 'unirme') { await api.reply(ctx, await askCodeMessage(ctx, api)); return true; }
    if (action === 'quitar') {
      const { unshareExpense } = await import('@lucabot/core');
      const ok = await unshareExpense(db, b, a, ctx.user.id);
      await api.reply(ctx, { text: ok ? 'Listo, ese gasto vuelve a ser solo tuyo.' : 'Ese gasto ya no estaba compartido.' });
      return true;
    }
    if (action === 'si') {
      const tx = await findTx(db, ctx.user.id, a);
      const space = await findSpace(db, ctx.user.id, b);
      if (!tx || !space) { await api.reply(ctx, { text: 'No encontré ese gasto o espacio.' }); return true; }
      const members = await listMembers(db, space.id);
      const e = await shareExpense(db, space.id, ctx.user.id, { id: tx.id, amount_home_cents: tx.amount_home_cents }, members.map((m) => ({ user_id: m.user_id, pct: Number(m.share_pct) })));
      const mine = partCents(e.amount_cents, Number(members.find((m) => m.user_id === ctx.user.id)?.share_pct ?? 0));
      await api.reply(ctx, { text: `👥 Compartido en *${space.name}*: tu parte ${S(mine)}, el resto lo deben los demás.`, buttons: [{ id: `compartidos:quitar:${e.id}:${space.id}`, title: 'Deshacer' }] });
      return true;
    }
    if (action === 'no') { await api.reply(ctx, { text: 'Ok, queda como gasto tuyo.' }); return true; }
    if (action === 'tarjeta') {
      // a = txId, b = cardId | 'yo'
      if (b === 'yo') { await api.reply(ctx, { text: 'Ok, consumo tuyo.' }); return true; }
      const tx = await findTx(db, ctx.user.id, a);
      const card = await findAdditionalCard(db, b);
      if (!tx || !card || card.owner_id !== ctx.user.id) { await api.reply(ctx, { text: 'No encontré ese consumo.' }); return true; }
      if (card.mode === 'preguntar') {
        const pa = await createPendingAction(db, ctx.user.id, 'compartidos_tarjeta', { tx_id: tx.id, card_id: card.id });
        await api.reply(ctx, { text: `${S(tx.amount_home_cents)} de ${card.person_name} con tu ${card.account_name}. ¿Quién lo paga?`, buttons: [{ id: `compartidos:modo:${pa.id}:yo_asumo`, title: 'Yo lo asumo' }, { id: `compartidos:modo:${pa.id}:me_devuelve`, title: 'Me lo devuelve' }] });
        return true;
      }
      await applyCardToTx(ctx, api, tx, card, card.mode === 'me_devuelve' ? 'me_devuelve' : 'yo_asumo');
      return true;
    }
    if (action === 'modo') {
      const pa = await getPendingAction<{ tx_id: string; card_id: string }>(db, ctx.user.id, a);
      if (!pa) { await api.reply(ctx, { text: 'Esa pregunta ya venció.' }); return true; }
      const tx = await findTx(db, ctx.user.id, pa.payload.tx_id);
      const card = await findAdditionalCard(db, pa.payload.card_id);
      await deletePendingAction(db, ctx.user.id, pa.id);
      if (!tx || !card) { await api.reply(ctx, { text: 'No encontré ese consumo.' }); return true; }
      await applyCardToTx(ctx, api, tx, card, b === 'me_devuelve' ? 'me_devuelve' : 'yo_asumo');
      return true;
    }
    return false;
  }
};

/** Convierte un gasto ya registrado en consumo de la tarjeta adicional: borra el original y lo vuelve a crear según el modo. */
async function applyCardToTx(ctx: BotCtx, api: BotApi, tx: TxRow, card: NonNullable<Awaited<ReturnType<typeof findAdditionalCard>>>, mode: 'yo_asumo' | 'me_devuelve') {
  const db = api.db;
  const r = await registerCardConsumo(db, ctx.user, card, { amount_cents: tx.amount_home_cents, merchant: tx.merchant ?? tx.payee, category_id: tx.category_id, occurred_at: tx.occurred_at, mode, note: tx.note, wa_message_id: tx.wa_message_id });
  if (r.needs_choice) return;
  await db.query(`delete from transactions where id = $1 and user_id = $2`, [tx.id, ctx.user.id]);
  const text = mode === 'yo_asumo'
    ? `Anotado como gasto tuyo con la etiqueta 👤 ${card.person_name} (${S(tx.amount_home_cents)}). Lo ves agrupado por persona en Compartidos.`
    : `Anotado como préstamo: ${card.person_name} te debe ${S(tx.amount_home_cents)} 🤝. Cuando te pague, lo marcas en Compartidos.`;
  await api.reply(ctx, { text });
}
