import type { BotModule, BotCtx, BotApi } from './index.js';
import { portafolio, createInvestment, addInvestmentMove, findInvestment, guessInvestmentKind, formatMoney, parseAmount, toCents, normalizeText, createPendingAction, getPendingAction, deletePendingAction, InvestmentError, INVESTMENT_KINDS, type InvestmentView, type InvestmentKind, type Account } from '@lucabot/core';

// Inversiones en WhatsApp. Ids de botón con prefijo "inv:".
//  · "/inversiones"                  → portafolio con lo ganado
//  · "tengo un fondo mutuo de 5000"  → la crea
//  · "aporté 200 al fondo"           → pregunta de qué cuenta salió y lo anota
//  · "retiré 100 del fondo"          → pregunta a qué cuenta entró
//  · "el fondo vale 5200"            → actualiza el valor y dice cómo le fue en el mes
const M = (c: number, cur = 'PEN') => formatMoney(c, { compact: true, currency: cur });
const signo = (c: number, cur = 'PEN') => `${c < 0 ? '−' : '+'}${M(Math.abs(c), cur)}`;
const porc = (p: number | null) => (p === null ? '' : ` (${p > 0 ? '+' : ''}${p} %)`);
const NUM = '(?:s\\/\\.?|us\\$|\\$)?\\s*(\\d[\\d.,]*)(?:\\s*(mil|k))?(?:\\s*(?:soles|d[oó]lares|usd))?';
const monto = (n: string, mil?: string) => { const v = parseAmount(n) ?? 0; return toCents(mil && v < 1000 ? v * 1000 : v); };

const VACIO = /\b(el|la|los|las|mi|mis|un|una|de|del|al|en|a)\b/g;
/** "el fondo" → la inversión que lo contiene. Con una sola inversión, "mi inversión" también vale. */
function buscar(items: InvestmentView[], texto: string): InvestmentView[] {
  const t = normalizeText(texto).replace(VACIO, ' ').replace(/\s+/g, ' ').trim();
  if (!t) return [];
  if (/^inversi(on|ones)$/.test(t)) return items;
  const exact = items.filter((i) => normalizeText(i.name) === t);
  if (exact.length) return exact;
  const ws = t.split(' ');
  return items.filter((i) => { const n = `${normalizeText(i.name)} ${normalizeText(i.kind_label)}`; return ws.every((w) => new RegExp(`\\b${w.replace(/[^a-z0-9&]/g, '')}`).test(n)); });
}

async function resumen(ctx: BotCtx, api: BotApi): Promise<void> {
  const p = await portafolio(api.db, ctx.user, api.now());
  if (!p.items.length) {
    await api.reply(ctx, { text: '📈 *Inversiones*\nTodavía no tienes ninguna. Dímelo como te salga, por ejemplo *"tengo un fondo mutuo de 5000"* o *"tengo bitcoin por 800"*.', buttons: [{ id: 'notif:web:/inversiones', title: 'Agregar en la web' }] });
    return;
  }
  const link = await api.loginLink(ctx.user.id, '/inversiones');
  const ej = p.items[0].name.toLowerCase();
  await api.reply(ctx, {
    text: [`📈 *Inversiones: ${M(p.value_cents)}*`, `Pusiste ${M(p.contributed_cents)} · ganancia ${signo(p.gain_cents)}${porc(p.gain_pct)}`, `En ${p.month_label}: ${signo(p.month_gain_cents)}${porc(p.month_pct)}`, '',
      ...p.items.slice(0, 8).map((i) => `${i.emoji} ${i.name}: *${M(i.value_cents, i.currency)}* · ${signo(i.gain_cents, i.currency)}${porc(i.gain_pct)}${(i.stale_days ?? 0) >= 28 ? ` · valor de hace ${i.stale_days} días` : ''}`),
      '', `Para actualizar: *"${ej} vale ${Math.round(p.items[0].value_cents / 100)}"*. Para aportar: *"aporté 200 a ${ej}"*.`, `Mes a mes: ${link}`].join('\n')
  });
}

async function cual(ctx: BotCtx, api: BotApi, hits: InvestmentView[], accion: string, cents: number): Promise<InvestmentView | null> {
  if (hits.length === 1) return hits[0];
  await api.reply(ctx, { text: '¿A cuál te refieres?', list: { button: 'Elegir', rows: hits.slice(0, 10).map((i) => ({ id: `inv:${accion}:${i.id}:${cents}`, title: Array.from(i.name).slice(0, 24).join(''), description: M(i.value_cents, i.currency) })) } });
  return null;
}
const cuentasDe = (accs: Account[]) => accs.filter((a) => a.is_active && a.type !== 'credito' && !a.linked_to && !a.is_cts && !a.pocket_of).sort((a, b) => Number(b.is_main) - Number(a.is_main) || Number(a.kind === 'guardar') - Number(b.kind === 'guardar'));

/** Aporte o retiro: siempre se pregunta la cuenta, porque eso mueve tu saldo */
async function preguntarCuenta(ctx: BotCtx, api: BotApi, tipo: 'aporte' | 'retiro', i: { id: string; name: string; currency: string }, cents: number): Promise<void> {
  const pa = await createPendingAction(api.db, ctx.user.id, 'inversion_mov', { tipo, inv: i.id, cents }, 60 * 24);
  await api.reply(ctx, {
    text: tipo === 'aporte' ? `📈 Aporte de *${M(cents, i.currency)}* a *${i.name}*.\n¿De qué cuenta salió?` : `📤 Retiro de *${M(cents, i.currency)}* de *${i.name}*.\n¿A qué cuenta entró?`,
    list: { button: 'Elegir cuenta', rows: [...cuentasDe(ctx.accounts).slice(0, 8).map((a) => ({ id: `inv:cta:${pa.id}:${a.id}`, title: Array.from(a.name).slice(0, 24).join('') })), { id: `inv:cta:${pa.id}:no`, title: 'Solo anótalo', description: 'No mueve ninguna cuenta' }, { id: `inv:cta:${pa.id}:x`, title: 'Cancelar' }] }
  });
}
async function valor(ctx: BotCtx, api: BotApi, i: InvestmentView, cents: number): Promise<void> {
  const row = await findInvestment(api.db, ctx.user.id, i.id); if (!row) return;
  await addInvestmentMove(api.db, ctx.user, row, { type: 'valor', amount_cents: cents }, api.now());
  const v = (await portafolio(api.db, ctx.user, api.now())).items.find((x) => x.id === i.id)!;
  await api.reply(ctx, { text: `${v.emoji} *${v.name}* vale *${M(v.value_cents, v.currency)}* (antes ${M(i.value_cents, i.currency)}).\nEste mes: ${signo(v.month_gain_cents, v.currency)}${porc(v.month_pct)} · en total: ${signo(v.gain_cents, v.currency)}${porc(v.gain_pct)}`, buttons: [{ id: 'inv:ver', title: 'Ver todas' }] });
}
async function accion(ctx: BotCtx, api: BotApi, que: 'ap' | 're' | 'va', i: InvestmentView, cents: number): Promise<void> {
  if (que === 'va') return valor(ctx, api, i, cents);
  if (que === 're' && cents > i.value_cents) return api.reply(ctx, { text: `${i.name} vale ${M(i.value_cents, i.currency)}, así que no puedo anotar un retiro de ${M(cents, i.currency)}. Si subió, dime primero cuánto vale hoy.` });
  return preguntarCuenta(ctx, api, que === 'ap' ? 'aporte' : 'retiro', i, cents);
}

export const module: BotModule = {
  name: 'inversiones',
  menuLines: () => [{ text: '📈 /inversiones · cuánto valen', moduleKey: 'inversiones' }],
  commands: [{ match: /^\/?(mis )?inversiones$/, moduleKey: 'inversiones' }],

  async handleText(ctx, text, api) {
    const t = normalizeText(text).replace(/\s+/g, ' ').trim();
    if (/^\/?(mis )?inversiones$/.test(t)) { await resumen(ctx, api); return true; }

    // crear: "tengo un fondo mutuo de 5000", "tengo bitcoin por 800", "tengo 5000 en un fondo mutuo"
    const a = t.match(new RegExp(`^(?:tengo|abri|compre|inverti en)\\s+(?:(?:una?|unos|unas|el|la|mi)\\s+)?(.+?)\\s+(?:de|por|que vale|valorizad[oa] en|con)\\s+${NUM}$`));
    const b = a ? null : t.match(new RegExp(`^(?:tengo|inverti|puse)\\s+${NUM}\\s+en\\s+(?:(?:una?|unos|unas|el|la|mi)\\s+)?(.+)$`));
    const nombre = a?.[1] ?? b?.[3];
    if (nombre) {
      const k = guessInvestmentKind(nombre);
      const cents = a ? monto(a[2], a[3]) : monto(b![1], b![2]);
      if (k && cents > 0) {
        const ya = buscar((await portafolio(api.db, ctx.user, api.now())).items, nombre);
        // "invertí 200 en el fondo" con el fondo ya creado es un aporte, no otra inversión
        if (ya.length && !/^(tengo|abri)/.test(t)) { const i = await cual(ctx, api, ya, 'ap', cents); if (i) await accion(ctx, api, 'ap', i, cents); return true; }
        if (ya.length === 1) { await api.reply(ctx, { text: `Ya tienes *${ya[0].name}* por ${M(ya[0].value_cents, ya[0].currency)}. ¿Hoy vale ${M(cents, ya[0].currency)}?`, buttons: [{ id: `inv:va:${ya[0].id}:${cents}`, title: 'Sí, actualiza' }, { id: `inv:nueva:${k}:${cents}:${nombre.slice(0, 40)}`, title: 'Es otra' }] }); return true; }
        await crear(ctx, api, nombre, k, cents, /us\$|\$|dolar|usd/.test(t) ? 'USD' : 'PEN');
        return true;
      }
    }

    // aporte / retiro / valor: solo si el nombre calza con una inversión tuya; si no, sigue el flujo normal
    const ap = t.match(new RegExp(`^(?:aporte|aporta|agrega|agregue|meti|puse|inverti|invierte)\\s+(?:de\\s+)?${NUM}\\s+(?:a|al|en|para)\\s+(.+)$`));
    const re = ap ? null : t.match(new RegExp(`^(?:retire|retiro|retira|saque|rescate)\\s+(?:de\\s+)?${NUM}\\s+(?:de|del)\\s+(.+)$`));
    const va = ap || re ? null : t.match(new RegExp(`^(?:(?:actualiza|ahora|hoy)\\s+)?(.+?)\\s+(?:ya\\s+|hoy\\s+|ahora\\s+)*(?:vale|valen|esta en|van en|va en|subio a|bajo a)\\s+${NUM}$`));
    const m = ap ?? re ?? va;
    if (!m) return false;
    const items = (await portafolio(api.db, ctx.user, api.now())).items;
    if (!items.length) return false;
    const hits = buscar(items, va ? m[1] : m[3]);
    if (!hits.length) return false;
    const cents = va ? monto(m[2], m[3]) : monto(m[1], m[2]);
    if (cents <= 0) return false;
    const que = ap ? 'ap' : re ? 're' : 'va';
    const i = await cual(ctx, api, hits, que, cents);
    if (i) await accion(ctx, api, que, i, cents);
    return true;
  },

  async handleButton(ctx, id, api) {
    if (!id.startsWith('inv:')) return false;
    const [, que, x, y, ...rest] = id.split(':');
    if (que === 'ver') { await resumen(ctx, api); return true; }
    if (que === 'nueva') { await crear(ctx, api, rest.join(':'), (x in INVESTMENT_KINDS ? x : 'otro') as InvestmentKind, Number(y), 'PEN'); return true; }
    if (que === 'ap' || que === 're' || que === 'va') {
      const i = (await portafolio(api.db, ctx.user, api.now())).items.find((z) => z.id === x);
      if (!i || !(Number(y) > 0)) { await api.reply(ctx, { text: 'Esa inversión ya no está.' }); return true; }
      await accion(ctx, api, que, i, Number(y));
      return true;
    }
    if (que === 'cta') {
      const pa = await getPendingAction(api.db, ctx.user.id, x);
      if (!pa) { await api.reply(ctx, { text: 'Eso ya quedó resuelto 👍' }); return true; }
      await deletePendingAction(api.db, ctx.user.id, pa.id);
      if (y === 'x') { await api.reply(ctx, { text: 'Listo, no anoté nada.' }); return true; }
      const p = pa.payload as { tipo: 'aporte' | 'retiro'; inv: string; cents: number };
      const inv = await findInvestment(api.db, ctx.user.id, p.inv);
      const acc = y === 'no' ? null : ctx.accounts.find((a) => a.id === y) ?? null;
      if (!inv) { await api.reply(ctx, { text: 'Esa inversión ya no está.' }); return true; }
      try { await addInvestmentMove(api.db, ctx.user, inv, { type: p.tipo, amount_cents: p.cents, account_id: acc?.id ?? null, source: 'whatsapp_texto' }, api.now()); } catch (e) { if (!(e instanceof InvestmentError)) throw e; await api.reply(ctx, { text: e.message }); return true; }
      const v = (await portafolio(api.db, ctx.user, api.now())).items.find((z) => z.id === inv.id)!;
      await api.reply(ctx, { text: `✅ ${p.tipo === 'aporte' ? 'Aporte' : 'Retiro'} de ${M(p.cents, inv.currency)} anotado${acc ? `, ${p.tipo === 'aporte' ? 'salió de' : 'entró a'} *${acc.name}*` : ''}.\n${v.emoji} *${v.name}*: ${M(v.value_cents, v.currency)}${p.tipo === 'aporte' ? '\nCuenta como ahorro, no como gasto.' : ''}`, buttons: [{ id: 'inv:ver', title: 'Ver todas' }] });
      return true;
    }
    return false;
  }
};

async function crear(ctx: BotCtx, api: BotApi, nombre: string, kind: InvestmentKind, cents: number, currency: string): Promise<void> {
  const name = nombre.charAt(0).toUpperCase() + nombre.slice(1);
  await createInvestment(ctx.user, { name: name.slice(0, 60), kind, currency, invested_cents: cents }, api.now(), 'whatsapp_texto');
  await api.reply(ctx, { text: `${INVESTMENT_KINDS[kind].emoji} Anoté *${name}* por *${M(cents, currency)}* en tus inversiones. No moví ninguna cuenta.\nTomo ${M(cents, currency)} como lo que pusiste. Cuando cambie de valor dime *"${name.toLowerCase()} vale…"* y te digo cuánto ganaste.`, buttons: [{ id: 'inv:ver', title: 'Ver inversiones' }] });
}
