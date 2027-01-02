// Módulo "plata de paso": "Brenda me pasó 200 para pagar su universidad, es plata de paso" · "pagué 200 de la universidad de Brenda, plata de paso" · "era plata de paso"
import type { BotModule, BotCtx, BotApi } from './index.js';
import { createTx, updateTx, toTx, lastWhatsappTx, matchAccount, passthroughHeld, monthSummary, principalAccount, toCents, formatMoney, type Account } from '@lucabot/core';
import { parsePaso } from '../paso.js';
import * as F from '../format.js';

const S = (c: number) => formatMoney(c, { compact: true });

export const module: BotModule = {
  name: 'paso',
  async handleText(ctx: BotCtx, text: string, api: BotApi): Promise<boolean> {
    const p = parsePaso(text); if (!p) return false;
    const db = api.db; const uid = ctx.user.id;
    const cola = async () => { const [h, s] = await Promise.all([passthroughHeld(db, uid, api.now()), monthSummary(db, ctx.user, api.now())]); return [h > 0 ? `🤲 Aún tienes ${S(h)} que no son tuyos.` : '🤲 No te queda plata de paso.', `Disponible ${S(s.money.disponible_cents)}`]; };
    if (p.kind === 'consulta') {
      const h = await passthroughHeld(db, uid, api.now());
      await api.reply(ctx, { text: h > 0 ? `🤲 Tienes ${S(h)} de plata de paso en tus cuentas. No cuentan como ingreso tuyo.` : '🤲 No tienes plata de paso. Cuando alguien te mande plata para pagar algo suyo, escríbeme por ejemplo "Ana me pasó 200, es plata de paso".' });
      return true;
    }
    if (p.kind === 'corregir') {
      const row = await lastWhatsappTx(db, uid, 24);
      if (!row || row.type === 'transferencia' || row.amount_cents <= 0) { await api.reply(ctx, { text: row?.passthrough ? 'Ese movimiento ya está como plata de paso.' : 'No encuentro un gasto o ingreso reciente para cambiar. En la web, toca el movimiento y elige Plata de paso.' }); return true; }
      if (row.account_id && ctx.accounts.find((a) => a.id === row.account_id)?.type === 'credito') { await api.reply(ctx, { text: 'Ese fue con tu tarjeta de crédito, así que lo dejo como gasto: la deuda es tuya hasta que la pagues.' }); return true; }
      const cuenta = row.account_id ?? principalAccount(ctx.accounts)?.id ?? null; const entra = row.type === 'ingreso';
      const n = await updateTx(db, uid, row.id, { type: 'transferencia', passthrough: true, account_id: entra ? null : cuenta, to_account_id: entra ? cuenta : null, category_id: null, payee: row.payee });
      await api.reply(ctx, { text: F.registeredText(toTx(n!), '', '', ['Ya no cuenta como gasto ni como ingreso.', ...(await cola())]), buttons: [{ id: 'q:saldo', title: 'Ver mi plata' }] });
      return true;
    }
    const acc: Account | null = (p.account ? matchAccount(ctx.accounts, p.account) : null) ?? principalAccount(ctx.accounts);
    if (!acc) { await api.reply(ctx, { text: 'Primero agrega una cuenta en Mi billetera para saber a dónde entró.' }); return true; }
    const row = await createTx(db, uid, { type: 'transferencia', passthrough: true, amount_cents: toCents(p.amount!), account_id: p.dir === 'sale' ? acc.id : null, to_account_id: p.dir === 'entra' ? acc.id : null,
      merchant: p.desc, payee: p.person, payee_person: !!p.person, occurred_at: ctx.msg.timestamp, source: ctx.msg.kind === 'audio' ? 'whatsapp_audio' : 'whatsapp_texto', wa_message_id: ctx.msg.id });
    await api.reply(ctx, { text: F.registeredText(toTx(row), '', '', await cola()), buttons: [{ id: `undo:${row.id}`, title: 'Deshacer' }] });
    return true;
  }
};
