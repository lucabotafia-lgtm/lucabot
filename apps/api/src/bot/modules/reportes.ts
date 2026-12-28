import type { BotModule, BotCtx, BotApi } from './index.js';
import {
  formatMoney, parseAmount, toCents, resumenReportes, reporteHormiga, patrimonio, simularCompra, simulacionTexto, contextoSimulacion, createDecision,
  listDecisions, setDecisionStatus, findDecision, listSuggestions, listDiagnostics, listGoalsExt, ENFRIAMIENTO_HORAS, type Simulation
} from '@lucabot/core';

// Módulo "reportes" en WhatsApp: /reporte, /patrimonio, /asesor, /diagnostico y "¿me alcanza una moto de 8000?". Solo este módulo edita este archivo.
const S = (c: number) => formatMoney(c, { compact: true });
const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();

/** "¿me alcanza una moto de 8000?" · "me alcanza para un iphone de 4,500 en 12 cuotas" → { what, amount_cents, installments } */
export function parseAlcanza(text: string): { what: string; amount_cents: number; installments: number | null } | null {
  const t = norm(text).replace(/[¿?¡!]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!/\bme alcanza\b|\balcanza para\b|\bpuedo comprar(me)?\b|\bquiero comprar(me)?\b|\bme compro\b/.test(t)) return null;
  const cuotas = t.match(/en (\d{1,2}) cuotas/);
  const body = t.replace(/en \d{1,2} cuotas/, ' ');
  const m = body.match(/(?:s\/\.?|soles)?\s*(\d[\d,.]*)\s*(?:soles|lucas|mil)?/);
  if (!m) return null;
  let amount = parseAmount(m[1]);
  if (amount === null) return null;
  if (/\bmil\b/.test(body.slice(m.index ?? 0, (m.index ?? 0) + m[0].length + 5)) && amount < 1000) amount *= 1000;
  if (/\blucas\b/.test(body) && amount < 1000) amount *= 1000;
  let what = body.replace(m[0], ' ').replace(/\b(me alcanza|alcanza para|puedo comprar(me)?|quiero comprar(me)?|me compro|para|una?|unos?|el|la|los|las|de|por|hoy|comprar(me)?|quiero|s\/\.?|soles|lucas|mil)\b/g, ' ').replace(/\s+/g, ' ').trim();
  if (!what) what = 'esa compra';
  what = what.charAt(0).toUpperCase() + what.slice(1);
  return { what: what.slice(0, 40), amount_cents: toCents(amount), installments: cuotas ? Number(cuotas[1]) : null };
}

async function simular(api: BotApi, ctx: BotCtx, what: string, amount_cents: number, installments: number | null): Promise<Simulation> {
  const c = await contextoSimulacion(api.db, ctx.user, api.now());
  return simularCompra({ what, amount_cents, mode: installments ? 'cuotas' : 'contado', installments }, c);
}

function resumenSim(sim: Simulation): string {
  const [c, q, e] = sim.paths;
  return [
    `🧮 *¿Me alcanza? · ${sim.what} · ${S(sim.amount_cents)}*`,
    `💵 Libre de ${sim.context.month_label}: ${S(sim.context.libre_cents)} → *${S(c.libre_this_cents)}* al contado`,
    `🛟 Fondo: ${sim.fondo_meses_antes} → *${c.fondo_meses_despues} meses*`,
    sim.goal && sim.goal.delay_months > 0 ? `🏁 Meta ${sim.goal.name}: se atrasa ${sim.goal.delay_months} mes(es)` : null,
    '',
    `1. Contado: ${c.label}${c.recommended ? ' ✅' : ''}`,
    `2. ${q.title}: ${S(q.installment_cents ?? 0)} al mes${q.recommended ? ' ✅' : ''}`,
    `3. ${e.title}: 0 impacto${e.recommended ? ' ✅' : ''}`,
    sim.cooling ? `\n⏳ Pasa el 30 % de tu ingreso. ¿Esperamos ${ENFRIAMIENTO_HORAS} h?` : null
  ].filter((l): l is string => l !== null).join('\n');
}

export const module: BotModule = {
  name: 'reportes',
  menuLines: () => [
    { text: '📋 /reporte · Gastos por categoría, hormiga y más', moduleKey: 'reportes' }, { text: '💎 /patrimonio · Activos, pasivos y neto', moduleKey: 'patrimonio' },
    { text: '🧠 /asesor · Sugerencias y "¿me alcanza una moto de 8000?"', moduleKey: 'asesor' }, { text: '🩺 /diagnostico · Tu salud financiera', moduleKey: 'diagnostico' }
  ],
  commands: [
    { match: /^\/?(reporte|reportes)\b/, moduleKey: 'reportes' }, { match: /^\/?patrimonio\b/, moduleKey: 'patrimonio' },
    { match: /^\/?asesor\b/, moduleKey: 'asesor' }, { match: /^\/?diagnostico\b/, moduleKey: 'diagnostico' }
  ],

  async handleText(ctx, text, api) {
    const t = norm(text);
    const db = api.db;
    if (/^\/?(reporte|reportes)\b/.test(t)) {
      const [r, h] = await Promise.all([resumenReportes(db, ctx.user, 'mes', undefined, api.now()), reporteHormiga(db, ctx.user, 'mes', api.now())]);
      const link = await api.loginLink(ctx.user.id, '/reportes');
      const lines = [
        `📋 *Reportes · ${r.gastos.range.label}*`,
        r.gastos.total_cents > 0 ? `Gastaste *${S(r.gastos.total_cents)}*` : 'Aún no hay gastos este mes.',
        ...r.gastos.top3.map((c, i) => `${i + 1}. ${c.emoji} ${c.name} ${S(c.total_cents)} (${c.pct} %)`),
        h.count ? `🐜 Hormiga: ${S(h.total_cents)} en ${h.count} gastos chicos (${h.pct_of_expense} %)` : '🐜 Sin gastos hormiga.',
        r.medios.items[0] ? `💳 ${r.medios.tip}` : '',
        r.regla.income_cents > 0 ? `⚖️ 50/30/20: ${r.regla.parts.map((p) => p.real_pct).join(' / ')}` : '',
        '', `Completo (año, ingresos, transferencias, CSV): ${link}`
      ].filter((l) => l !== '');
      lines.push('', '¿Qué quieres ver? Toca una opción o responde con el número (1-5).');
      await api.reply(ctx, { text: lines.join('\n'), list: { button: 'Ver más', rows: [
        { id: 'fr:rep:tipos', title: '1. Tipos y categorías', description: 'Por categoría, % del total y del ingreso' },
        { id: 'fr:rep:comercios', title: '2. Dónde se te va', description: 'Top comercios del mes' },
        { id: 'reportes:hormiga', title: '3. Hormiga', description: 'Gastos chicos de los últimos 7 días' },
        { id: 'fr:rep:anio', title: `4. Tu ${r.gastos.range.ref.slice(0, 4)}`, description: 'Resumen del año' },
        { id: 'fr:rep:pdf', title: '5. Mandar PDF', description: 'Movimientos del mes en PDF' },
        { id: 'reportes:patrimonio', title: '💎 Patrimonio' }, { id: 'reportes:asesor', title: '🧠 Asesor' }
      ] } });
      return true;
    }
    if (/^\/?patrimonio\b/.test(t) || t === 'reportes:patrimonio') {
      const p = await patrimonio(db, ctx.user, api.now());
      const link = await api.loginLink(ctx.user.id, '/patrimonio');
      const sign = p.delta_cents == null ? '' : p.delta_cents >= 0 ? ` (+${S(p.delta_cents)} vs mes anterior)` : ` (−${S(-p.delta_cents)} vs mes anterior)`;
      const text = [
        `💎 *Patrimonio neto ${S(p.net_cents)}*${sign}`,
        `Activos ${S(p.assets_cents)} · Pasivos ${S(p.liabilities_cents)}`,
        p.tip, '', `Detalle y edición: ${link}`
      ].join('\n');
      await api.reply(ctx, { text, buttons: [{ id: 'reportes:activos', title: 'Ver activos' }, { id: 'reportes:pasivos', title: 'Ver pasivos' }, { id: 'reportes:reporte', title: '📋 Reportes' }] });
      return true;
    }
    if (/^\/?asesor\b/.test(t)) {
      const [sug, dec] = await Promise.all([listSuggestions(db, ctx.user.id), listDecisions(db, ctx.user.id)]);
      const nuevas = sug.filter((s) => s.status === 'nueva').length;
      const esperando = dec.filter((d) => d.status === 'esperando');
      const link = await api.loginLink(ctx.user.id, '/asesor');
      const text = [
        '🧠 *Tu Asesor IA*',
        nuevas ? `💡 ${nuevas} sugerencia(s) nueva(s)` : '💡 Sin sugerencias nuevas por ahora',
        esperando.length ? `⏳ ${esperando.length} decisión(es) en espera: ${esperando.map((d) => `${d.what} ${S(d.amount_cents)}`).join(', ')}` : '',
        '🧮 Pregúntame "¿me alcanza una moto de 8000?" y lo simulo con tus números.',
        '', `Chat y simulación completa: ${link}`
      ].filter((l) => l !== '').join('\n');
      await api.reply(ctx, { text, buttons: [{ id: 'fr:asesor:sug', title: 'Ver sugerencias' }, { id: 'fr:asesor:alcanza', title: '¿Me alcanza…?' }, { id: 'notif:web:/asesor', title: 'Preguntar' }] });
      return true;
    }
    if (/^\/?diagnostico\b/.test(t)) {
      const rows = await listDiagnostics(db, ctx.user.id, 1);
      const link = await api.loginLink(ctx.user.id, '/diagnostico');
      const last = rows[0];
      const text = last
        ? `🩺 *Tu salud financiera: ${last.total} / 100* (${last.month})\nAcciones: ${last.actions.map((a, i) => `${i + 1}. ${a.text}`).join(' ')}\n\nRepetir o ver la rueda: ${link}`
        : `🩺 *Tu salud financiera*\n8 preguntas, 5 minutos: rueda de 8 áreas, puntaje y 3 acciones.\n\nHazlo aquí mismo o en la web: ${link}`;
      await api.reply(ctx, { text, buttons: [{ id: 'fr:diag:start', title: last ? 'Repetir aquí' : 'Hacerlo aquí' }, { id: 'notif:web:/diagnostico', title: 'Ver la rueda' }] });
      return true;
    }
    // "¿me alcanza para el viaje a Cusco en julio?" sin monto: si hay una meta con ese nombre se usa lo que le falta; si no, se pide el monto
    if (/\bme alcanza\b|\balcanza para\b|\bpuedo comprar(me)?\b/.test(t) && !/\d/.test(t)) {
      const goals = (await listGoalsExt(db, ctx.user.id)).filter((g) => g.status !== 'completada');
      const g = goals.find((x) => { const n = norm(x.name).split(' ').filter((w) => w.length > 3); return n.some((w) => t.includes(w)); });
      if (g && g.target_cents - g.saved_cents > 0) {
        const falta = g.target_cents - g.saved_cents;
        const sim = await simular(api, ctx, g.name, falta, null);
        await api.reply(ctx, { text: `${resumenSim(sim)}\n\n(Usé lo que le falta a tu meta ${g.emoji} ${g.name}: ${S(falta)}.)`, buttons: [{ id: `reportes:caminos:${falta}:0:${g.name.slice(0, 30)}`, title: 'Ver caminos' }, { id: 'reportes:asesor', title: '🧠 Asesor' }] });
        return true;
      }
      await api.reply(ctx, { text: '🧮 ¿De cuánto hablamos? Dímelo con el monto, por ejemplo *"me alcanza un viaje de 2000"* o *"me alcanza una moto de 8000 en 12 cuotas"*, y lo simulo con tus números.' });
      return true;
    }
    const alc = parseAlcanza(text);
    if (alc) {
      const sim = await simular(api, ctx, alc.what, alc.amount_cents, alc.installments);
      const buttons = sim.cooling
        ? [{ id: `reportes:e48:${alc.amount_cents}:${alc.installments ?? 0}:${alc.what.slice(0, 30)}`, title: `⏳ Esperar ${ENFRIAMIENTO_HORAS} h` }, { id: `reportes:caminos:${alc.amount_cents}:${alc.installments ?? 0}:${alc.what.slice(0, 30)}`, title: 'Ver caminos' }, { id: 'reportes:asesor', title: '🧠 Asesor' }]
        : [{ id: `reportes:caminos:${alc.amount_cents}:${alc.installments ?? 0}:${alc.what.slice(0, 30)}`, title: 'Ver caminos' }, { id: 'reportes:asesor', title: '🧠 Asesor' }];
      await api.reply(ctx, { text: resumenSim(sim), buttons });
      return true;
    }
    return false;
  },

  async handleButton(ctx, id, api) {
    if (!id.startsWith('reportes:')) return false;
    const [, kind, ...rest] = id.split(':');
    const db = api.db;
    if (kind === 'hormiga') {
      const h = await reporteHormiga(db, ctx.user, '7dias', api.now());
      const text = h.count
        ? [`🐜 *Hormiga · ${h.label}* · ${S(h.total_cents)}`, `${h.count} gastos de ${S(h.threshold_cents)} o menos (${h.pct_of_expense} % de lo gastado)`, ...h.groups.slice(0, 4).map((g) => `· ${g.emoji} ${g.name} (${g.count}) ${S(g.amount_cents)}`), '', h.tip].join('\n')
        : `🐜 Sin gastos hormiga en los últimos 7 días. Bien ahí.`;
      await api.reply(ctx, { text });
      return true;
    }
    if (kind === 'patrimonio' || kind === 'reporte' || kind === 'asesor') return this.handleText!(ctx, `/${kind}`, api);
    if (kind === 'activos' || kind === 'pasivos') {
      const p = await patrimonio(db, ctx.user, api.now());
      const list = kind === 'activos' ? p.assets : p.liabilities;
      const total = kind === 'activos' ? p.assets_cents : p.liabilities_cents;
      const text = list.length ? [`${kind === 'activos' ? '📈 *Activos*' : '📉 *Pasivos*'} · ${S(total)}`, ...list.slice(0, 10).map((l) => `· ${l.emoji} ${l.name}: ${S(l.amount_cents)}`)].join('\n') : kind === 'activos' ? 'Aún no hay activos: tus cuentas están en cero.' : 'Sin pasivos. 🎉';
      await api.reply(ctx, { text });
      return true;
    }
    if (kind === 'caminos' || kind === 'e48') {
      const amount_cents = Number(rest[0]); const inst = Number(rest[1]) || null; const what = rest.slice(2).join(':') || 'esa compra';
      if (!amount_cents) return false;
      const sim = await simular(api, ctx, what, amount_cents, inst);
      if (kind === 'caminos') { await api.reply(ctx, { text: simulacionTexto(sim) }); return true; }
      const remind_at = new Date(api.now().getTime() + ENFRIAMIENTO_HORAS * 3600 * 1000);
      const d = await createDecision(db, ctx.user.id, { what, amount_cents, mode: inst ? 'cuotas' : 'contado', installments: inst, simulation: sim, remind_at });
      const when = remind_at.toLocaleString('es-PE', { timeZone: ctx.tz, weekday: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' });
      await api.reply(ctx, { text: `Listo. *${what} · ${S(amount_cents)}* queda en Decisiones en espera. Te escribo el ${when} con la simulación actualizada. Buena parte de las compras impulsivas no sobreviven dos días.`, buttons: [{ id: `reportes:dec:${d.id}:descartada`, title: 'Ya no la quiero' }, { id: `reportes:dec:${d.id}:comprar`, title: 'Comprar igual' }] });
      return true;
    }
    if (kind === 'dec') {
      const [decId, status] = rest;
      const d = await findDecision(db, ctx.user.id, decId);
      if (!d) { await api.reply(ctx, { text: 'Esa decisión ya no existe.' }); return true; }
      if (status === 'descartada' || status === 'comprar' || status === 'esperar_meta') await setDecisionStatus(db, ctx.user.id, decId, status);
      const msg = status === 'descartada' ? `Anotado: ${d.what} descartada. Ese dinero sigue en tu plan.` : status === 'comprar' ? `Ok, es tu decisión. Regístrala cuando la hagas ("${d.what.toLowerCase()} ${Math.round(d.amount_cents / 100)}") y te ayudo a reacomodar topes y metas.` : `Listo: ${d.what} espera a su meta. 0 impacto hoy.`;
      await api.reply(ctx, { text: msg });
      return true;
    }
    return false;
  }
};
