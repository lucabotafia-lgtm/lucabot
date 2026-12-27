// Módulo "onboarding" en WhatsApp. Solo este módulo edita este archivo.
// Atiende la pregunta final del registro por chat ("¿Te armo un presupuesto 50/30/20?") y el comando "armar presupuesto".
import type { BotModule, BotCtx, BotApi } from './index.js';
import { formatMoney, type Propuesta } from '@lucabot/core';
import { propuestaParaUsuario, guardarPresupuesto } from '../../modules/onboarding.js';
import { norm } from '../rules-parser.js';

const S = (c: number) => formatMoney(c, { compact: true });

function resumenPropuesta(p: Propuesta): string {
  const nec = p.items.filter((i) => i.nature === 'necesidad');
  const gus = p.items.filter((i) => i.nature === 'gusto');
  const fmt = (xs: typeof nec) => xs.map((i) => `${i.emoji} ${i.name} ${S(i.limit_cents)}`).join(' · ');
  return [
    `🎯 *Tu presupuesto 50/30/20 de este mes* (ingreso ${S(p.income_cents)})`,
    `*Necesidades 50 %* · ${S(p.necesidades_objetivo_cents)}${p.fixed_cents ? ` (${S(p.fixed_cents)} ya van en pagos fijos)` : ''}`,
    nec.length ? fmt(nec) : '',
    `*Gustos 30 %* · ${S(p.gustos_cents)}`,
    gus.length ? fmt(gus) : '',
    `*Ahorro 20 %* · ${S(p.ahorro_cents)} (lo que deberías guardar)`,
    '',
    'Te aviso cuando te acerques a cada tope. Cámbialos cuando quieras en la web › Presupuestos.'
  ].filter((l) => l !== '').join('\n');
}

async function armar(ctx: BotCtx, api: BotApi): Promise<void> {
  const p = await propuestaParaUsuario(api.db, ctx.user);
  if (p.income_cents <= 0) {
    await api.reply(ctx, { text: 'Para armar tu 50/30/20 necesito tu ingreso mensual. Escríbeme por ejemplo "/ingreso 3500" y luego "armar presupuesto".' });
    return;
  }
  if (!p.items.length) {
    await api.reply(ctx, { text: 'Tus pagos fijos ya se llevan todo el 50 % de necesidades, así que no me queda nada que repartir. Revisa tu ingreso con /ingreso o ajusta tus topes en la web › Presupuestos.' });
    return;
  }
  await guardarPresupuesto(api.db, ctx.user, p.items.map((i) => ({ category_id: i.category_id, limit_cents: i.limit_cents })), api.now());
  await api.reply(ctx, { text: resumenPropuesta(p), buttons: [{ id: 'q:saldo', title: 'Ver mi plata' }, { id: 'q:web', title: 'Abrir la web' }] });
}

export const module: BotModule = {
  name: 'onboarding',
  async handleText(ctx, text, api) {
    const t = norm(text);
    if (!/^\/?(armar presupuesto|arma(me)? (mi|un|el) presupuesto|presupuesto 50 ?\/? ?30 ?\/? ?20)$/.test(t)) return false;
    await armar(ctx, api);
    return true;
  },
  async handleButton(ctx, id, api) {
    const [mod, kind, val] = id.split(':');
    if (mod !== 'onboarding' || kind !== 'presu') return false;
    if (val === 'si') { await armar(ctx, api); return true; }
    await api.reply(ctx, { text: 'Ok. Cuando quieras lo armamos: escríbeme "armar presupuesto" o entra a la web › Presupuestos.', buttons: [{ id: 'q:saldo', title: 'Ver mi plata' }, { id: 'q:web', title: 'Abrir la web' }] });
    return true;
  }
};
