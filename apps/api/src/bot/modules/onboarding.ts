// Módulo "onboarding" en WhatsApp. Solo este módulo edita este archivo.
// Atiende la pregunta final del registro por chat ("¿Te armo un presupuesto 50/30/20?") y el comando "armar presupuesto".
// Con historial, primero propone topes según lo que gasta de verdad (PR1) y no guarda nada hasta que acepta.
import type { BotModule, BotCtx, BotApi } from './index.js';
import { formatMoney, type Propuesta, type PropuestaGasto } from '@lucabot/core';
import { propuestaParaUsuario, propuestaSegunGasto, guardarPresupuesto } from '../../modules/onboarding.js';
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

const lista = (g: PropuestaGasto, k: 'limit_cents' | 'fitted_cents') => g.items.map((i) => `${i.emoji} ${i.name}: ${S(i[k])} (sueles ${S(i.typical_cents)})`);

/** Propone según el gasto real; sin historial, sigue el 50/30/20 de siempre */
async function proponer(ctx: BotCtx, api: BotApi, ajustado = false): Promise<void> {
  const g = await propuestaSegunGasto(api.db, ctx.user, api.now());
  if (!g) return armar(ctx, api);
  const total = ajustado ? g.fitted_total_cents : g.total_cents;
  const meses = g.months === 1 ? 'tu último mes' : `tus últimos ${g.months} meses`;
  const estado = g.income_cents <= 0 ? 'No sé tu ingreso, así que no puedo decirte si te alcanza. Dímelo con "/ingreso 3500".'
    : ajustado ? (g.fitted_ok ? `✅ Ya entra: después de tus pagos fijos y cuotas te quedan ${S(g.available_cents)}.` : `⚠️ Aun así te pasas por ${S(total - g.available_cents)}. Revisa tus pagos fijos o tus cuotas.`)
    : g.over_cents > 0 ? `⚠️ Te pasas por *${S(g.over_cents)}*: después de tus pagos fijos y cuotas te quedan ${S(g.available_cents)}.` : `✅ Entra en lo que te queda: ${S(g.available_cents)}.`;
  await api.reply(ctx, {
    text: [ajustado ? `🎯 *Ajustado para que entre* · primero recorté los gustos${g.cut_needs ? ' y después un poco lo demás' : ''}` : `🎯 *Según ${meses}*, con 10 % menos de lo que sueles gastar`, ...lista(g, ajustado ? 'fitted_cents' : 'limit_cents'), `*Total ${S(total)}*`, estado, '', 'Todavía no cambié nada.'].join('\n'),
    buttons: !ajustado && g.over_cents > 0 ? [{ id: 'onboarding:presu:ajustar', title: 'Ajustar' }, { id: 'onboarding:presu:usar', title: 'Usar así' }, { id: 'onboarding:presu:5030', title: 'Ver el 50/30/20' }]
      : [{ id: ajustado ? 'onboarding:presu:usaraj' : 'onboarding:presu:usar', title: 'Usar estos topes' }, { id: 'onboarding:presu:5030', title: 'Ver el 50/30/20' }, { id: 'onboarding:presu:no', title: 'Ahora no' }]
  });
}

async function usarGasto(ctx: BotCtx, api: BotApi, k: 'limit_cents' | 'fitted_cents'): Promise<void> {
  const g = await propuestaSegunGasto(api.db, ctx.user, api.now());
  if (!g) return armar(ctx, api);
  const r = await guardarPresupuesto(api.db, ctx.user, g.items.map((i) => ({ category_id: i.category_id, limit_cents: i[k] })), api.now());
  await api.reply(ctx, { text: `✅ Listo, quedaron ${r.count} topes por *${S(r.total_cents)}* al mes. Te aviso cuando te acerques a cada uno.`, buttons: [{ id: 'q:presupuesto', title: 'Ver mis topes' }, { id: 'q:web', title: 'Abrir la web' }] });
}

/** El 50/30/20 para comparar: con historial se muestra y no se guarda hasta que acepta */
async function ver5030(ctx: BotCtx, api: BotApi): Promise<void> {
  const p = await propuestaParaUsuario(api.db, ctx.user);
  if (p.income_cents <= 0 || !p.items.length) return armar(ctx, api);
  await api.reply(ctx, { text: resumenPropuesta(p).replace('Te aviso cuando te acerques a cada tope. Cámbialos cuando quieras en la web › Presupuestos.', 'Todavía no cambié nada.'), buttons: [{ id: 'onboarding:presu:si', title: 'Usar el 50/30/20' }, { id: 'onboarding:presu:gasto', title: 'Según lo que gasto' }, { id: 'onboarding:presu:no', title: 'Ahora no' }] });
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
    if (/^\/?presupuesto 50 ?\/? ?30 ?\/? ?20$/.test(t)) { if (await propuestaSegunGasto(api.db, ctx.user, api.now())) await ver5030(ctx, api); else await armar(ctx, api); return true; }
    if (!/^\/?(armar presupuesto|arma(me)? (mi|un|el) presupuesto)$/.test(t)) return false;
    await proponer(ctx, api);
    return true;
  },
  async handleButton(ctx, id, api) {
    const [mod, kind, val] = id.split(':');
    if (mod !== 'onboarding' || kind !== 'presu') return false;
    if (val === 'si') { await armar(ctx, api); return true; }
    if (val === 'gasto') { await proponer(ctx, api); return true; }
    if (val === 'ajustar') { await proponer(ctx, api, true); return true; }
    if (val === 'usar' || val === 'usaraj') { await usarGasto(ctx, api, val === 'usar' ? 'limit_cents' : 'fitted_cents'); return true; }
    if (val === '5030') { await ver5030(ctx, api); return true; }
    await api.reply(ctx, { text: 'Ok. Cuando quieras lo armamos: escríbeme "armar presupuesto" o entra a la web › Presupuestos.', buttons: [{ id: 'q:saldo', title: 'Ver mi plata' }, { id: 'q:web', title: 'Abrir la web' }] });
    return true;
  }
};
