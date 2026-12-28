import type { BotModule, BotCtx, BotApi } from './index.js';
import { listGroups, groupView, createGroup, joinGroup, previewGroup, normalizeGroupCode, GroupError, GROUP_GOALS, normalizeText, type GroupView, type RankRow } from '@lucabot/core';

// Grupos de reto en WhatsApp. Ids "grp:". "mis grupos" · "crear grupo Los Ahorradores" · "unirme LUCA-7XK9"
const dato = (v: GroupView, r: RankRow) => (v.goal === 'ahorro' ? (r.saving_pct === null ? 'sin ingreso' : `${r.saving_pct} %`) : v.goal === 'verdes' ? `${r.green_days} en verde` : `${r.pl} PL`);
export function rankingText(v: GroupView): string {
  return [`👥 *${v.name}* · ${v.month_label}`, `${v.goal_emoji} ${v.goal_label}`, ...v.rows.slice(0, 10).map((r) => `${r.medal || `${r.pos}.`} ${r.me ? '*Tú*' : r.alias}: ${dato(v, r)} · 🔥 ${r.streak} d${v.goal === 'pl' ? '' : ` · ${r.pl} PL`}`), v.tip].join('\n');
}
/** El código va solo en la última línea para poder reenviarlo tal cual */
const invitacion = (name: string, code: string) => `Reenvía esto a quien quieras invitar:\n\n👥 Únete a mi grupo *${name}* en LucaBot. Vemos quién ahorra mejor, sin mostrar montos.\nEscríbele a LucaBot: *unirme ${code}*`;

async function mostrar(ctx: BotCtx, api: BotApi): Promise<void> {
  const gs = await listGroups(api.db, ctx.user.id);
  if (!gs.length) { await api.reply(ctx, { text: '👥 *Grupos de reto*\nCompite con tus amigos por quién ahorra mejor en el mes. Solo se ven %, rachas y PL, nunca montos.\n\n· Para crear uno: *"crear grupo Los Ahorradores"*\n· Para entrar a uno: *"unirme LUCA-7XK9"*' }); return; }
  const vs: GroupView[] = []; for (const g of gs.slice(0, 3)) vs.push(await groupView(api.db, ctx.user, g, api.now()));
  await api.reply(ctx, { text: `${vs.map(rankingText).join('\n\n')}\n\n${await api.loginLink(ctx.user.id, '/gamificacion?t=grupos')}`.slice(0, 1020), buttons: [{ id: `grp:inv:${gs[0].id}`, title: 'Compartir código' }, { id: 'notif:web:/gamificacion?t=grupos', title: 'Ver en la web' }] });
}

export const module: BotModule = {
  name: 'grupos',
  commands: [{ match: /^\/?(mis )?grupos?$/, moduleKey: 'gamificacion' }],
  async handleText(ctx, text, api) {
    const t = normalizeText(text).replace(/\s+/g, ' ').trim();
    if (/^\/?(mis grupos|grupos?|grupos? de reto|ranking)$/.test(t)) { await mostrar(ctx, api); return true; }
    const c = text.trim().match(/^\/?(?:crear?|nuevo|arma(?:r)?)\s+(?:un\s+)?grupo(?:\s+de\s+reto)?(?:\s+(?:llamado\s+)?["“]?(.+?)["”]?)?$/i);
    if (c) {
      if (!c[1] || c[1].length < 2) { await api.reply(ctx, { text: '¿Cómo se llama? Escríbelo así: *"crear grupo Los Ahorradores"*.' }); return true; }
      try { const g = await createGroup(api.db, ctx.user, c[1]); await api.reply(ctx, { text: `✅ Grupo *${g.name}* creado. Reto del mes: ${GROUP_GOALS[g.goal].label.toLowerCase()}.\nSolo se ven %, rachas y PL, nunca montos.` }); await api.reply(ctx, { text: invitacion(g.name, g.code) }); }
      catch (e) { if (!(e instanceof GroupError)) throw e; await api.reply(ctx, { text: e.message }); }
      return true;
    }
    const u = t.match(/^\/?(?:unirme|unir me|unete|entrar|me uno|codigo)?\s*(?:a|al|con|el)?\s*(?:grupo|codigo)?\s*(luca[\s-]*[a-z0-9]{4})$/);
    if (u && normalizeGroupCode(u[1])) {
      const p = await previewGroup(api.db, ctx.user.id, u[1]);
      if (!p) { await api.reply(ctx, { text: `No encontré un grupo con el código *${normalizeGroupCode(u[1])}*. Pídelo de nuevo a quien te invitó.` }); return true; }
      if (p.already) { await mostrar(ctx, api); return true; }
      await api.reply(ctx, { text: `👥 *${p.name}* · ${p.members} ${p.members === 1 ? 'persona' : 'personas'}\nReto: ${GROUP_GOALS[p.goal].label.toLowerCase()}\n\nSi entras, los demás verán tu nombre (*${ctx.user.name.split(' ')[0]}*), tu % de ahorro, tus días en verde, tu racha y tus PL. *Nunca tus montos.*`, buttons: [{ id: `grp:join:${p.code}`, title: 'Entrar' }, { id: 'grp:no', title: 'Ahora no' }] });
      return true;
    }
    return false;
  },
  async handleButton(ctx, id, api) {
    if (!id.startsWith('grp:')) return false;
    const [, que, x] = id.split(':');
    if (que === 'ver') { await mostrar(ctx, api); return true; }
    if (que === 'no') { await api.reply(ctx, { text: 'Listo. Si cambias de idea, vuelve a mandarme el código.' }); return true; }
    if (que === 'join') { try { await joinGroup(api.db, ctx.user, x); await mostrar(ctx, api); } catch (e) { if (!(e instanceof GroupError)) throw e; await api.reply(ctx, { text: e.message }); } return true; }
    if (que === 'inv') { const g = (await listGroups(api.db, ctx.user.id)).find((z) => z.id === x); await api.reply(ctx, { text: g ? invitacion(g.name, g.code) : 'Ya no estás en ese grupo.' }); return true; }
    return false;
  }
};
