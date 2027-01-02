// Ajuste de saldo por WhatsApp. El aviso con la diferencia sale de setBalanceByText ("en bcp tengo 1200"); aquí se atienden sus botones (prefijo "aj:").
import type { BotModule } from './index.js';
import { ajustarSaldo, diferenciaSaldo, listAjustes, findAccount, getPendingAction, deletePendingAction, formatMoney, dayLabel, todayYmd } from '@lucabot/core';
import { norm } from '../rules-parser.js';
import type { OutMessage } from '../../wa/types.js';

const m2 = (c: number, cur: string) => formatMoney(Math.abs(c), cur === 'USD' ? { currency: 'USD' } : undefined);
const conSigno = (c: number, cur: string) => `${c < 0 ? '−' : '+'}${m2(c, cur)}`;

export const module: BotModule = {
  name: 'ajustes',
  async handleText(ctx, text, api) {
    if (!/^\/?(?:ver )?(?:mis )?ajustes(?: de saldo)?$/.test(norm(text))) return false;
    const l = (await listAjustes(api.db, ctx.user.id)).slice(0, 8);
    await api.reply(ctx, { text: l.length ? ['⚖️ *Ajustes de saldo*', ...l.map((a) => `· ${dayLabel(todayYmd(new Date(a.created_at), ctx.tz))} ${a.account_name}: ${conSigno(a.diff_cents, a.currency)}${a.removed_at ? ', quitado' : a.pending_cents === 0 ? ', explicado ✅' : a.explained_cents ? `, falta explicar ${m2(a.pending_cents, a.currency)}` : ', falta explicar'}`), '', 'No cuentan como gasto ni como ingreso.'].join('\n') : '⚖️ No tienes ajustes de saldo. Si tu banco dice otra cosa, escríbeme por ejemplo "en bcp tengo 1200".' });
    return true;
  },
  async handleButton(ctx, id, api) {
    const [k, a, p] = id.split(':'); if (k !== 'aj') return false;
    const { db } = api; const say = async (m: OutMessage) => { await api.reply(ctx, m); return true; };
    const pa = await getPendingAction<{ account_id: string; target: number }>(db, ctx.user.id, p);
    const acc = pa?.kind === 'ajuste_saldo' ? await findAccount(db, ctx.user.id, pa.payload.account_id) : null;
    if (!pa || !acc) return say({ text: 'Ese ajuste ya venció o ya lo hiciste. Escríbeme de nuevo tu saldo, por ejemplo "en bcp tengo 1200".' });
    const { target } = pa.payload; const d = (await diferenciaSaldo(db, ctx.user.id, acc.id, target))!; const cur = acc.currency; const debe = acc.type === 'credito';
    if (a === 'no') { await deletePendingAction(db, ctx.user.id, pa.id); return say({ text: 'Listo, no cambié nada.' }); }
    if (a === 'ok') {
      await deletePendingAction(db, ctx.user.id, pa.id); await ajustarSaldo(db, ctx.user.id, acc.id, target);
      return say({ text: `✅ ${acc.name}: ahora ${debe ? 'debes' : 'tienes'} ${m2(target, cur)}.${d.diff_cents ? `\n⚖️ Quedó un ajuste de ${conSigno(d.diff_cents, cur)}. No es gasto ni ingreso. Si recuerdas qué fue, tócalo en Transacciones.` : ''}`, buttons: [{ id: 'q:saldo', title: 'Ver mi plata' }] });
    }
    const botones = [{ id: `aj:ver:${pa.id}`, title: 'Volver a comparar' }, { id: `aj:ok:${pa.id}`, title: 'Dejar como ajuste' }];
    if (a === 'anotar') return say({ text: `Escríbeme lo que falta, uno por uno, por ejemplo "${d.diff_cents < 0 ? 'almuerzo 25' : 'me pagaron 100'} ${d.diff_cents < 0 ? 'con' : 'en'} ${acc.name.toLowerCase()}". Cuando termines, toca *Volver a comparar*.`, buttons: botones });
    if (a === 'ver') {
      if (!d.diff_cents) { await deletePendingAction(db, ctx.user.id, pa.id); return say({ text: `🎉 ${acc.name} ya cuadra: ${m2(target, cur)}. No hizo falta ajustar.` }); }
      return say({ text: `⚖️ ${acc.name}: todavía ${d.diff_cents < 0 ? 'faltan anotar' : 'hay de más'} ${m2(d.diff_cents, cur)}.`, buttons: botones });
    }
    return false;
  }
};
