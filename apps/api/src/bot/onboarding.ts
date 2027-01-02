// Onboarding por WhatsApp (Ronda 2, según el Preview v39):
// nombre → ingreso fijo/variable → monto del ingreso → cuentas (lista, varias) → saldo de cada cuenta → pagos fijos del mes → resumen con Libre para gastar.
// Reglas: la última respuesta válida de un paso anterior manda (si en "cuentas" llega "Varía", se actualiza el ingreso y se repregunta cuentas);
// cada paso que no sea esencial acepta "después"; nada se pierde.
import { home,
  type Db, type UserRow, type PendingAction, type Account, createAccount, listAccounts, updateAccount, createCommitment, createPendingAction, deletePendingAction, latestPendingAction, updateUser, findUserById,
  parseAmount, toCents, formatMoney, monthSummary, createLoginToken, ajustarSaldo, diferenciaSaldo
} from '@lucabot/core';
import type { OutMessage, ListRow } from '../wa/types.js';
import { norm } from './rules-parser.js';

export type OnboardingStep = 'inicio' | 'nombre' | 'ingreso' | 'monto' | 'cuentas' | 'saldos' | 'compromisos';
export interface OnboardingState {
  step: OnboardingStep;
  known?: boolean;                   // ya sabemos su nombre (pre-registrado)
  picked?: string[];                 // claves de BANKS elegidas en "cuentas"
  extra?: string[];                  // cuentas escritas a mano fuera del catálogo (Banco de la Nación, cajas…)
  saldos?: { id: string; name: string }[]; // cuentas pendientes de saldo (en orden)
  i?: number;                        // índice de la cuenta que se está preguntando
}

export const ONBOARDING_KIND = 'onboarding';
const TTL = 60 * 24 * 7;
const S = (c: number) => formatMoney(c, { compact: true });

const HOLA = '¡Hola! Soy *LucaBot*, tu coach financiero 👋\nTe anoto los gastos por WhatsApp y te digo cuánto te queda libre.';

/**
 * Arranque: ofrece la bienvenida web (enlace con sesión, 24 h) y la alternativa por chat.
 * `webUrl` vacío = sin web (pruebas): va directo al chat.
 */
export async function startOnboarding(db: Db, user: UserRow, opts: { skipName?: boolean; webUrl?: string } = {}): Promise<OutMessage> {
  const known = !!opts.skipName;
  if (opts.webUrl) {
    const token = await createLoginToken(db, user.id, 60 * 24);
    const link = `${opts.webUrl.replace(/\/$/, '')}/entrar/${token}?next=/bienvenida`;
    await createPendingAction<OnboardingState>(db, user.id, ONBOARDING_KIND, { step: 'inicio', known }, TTL);
    return {
      text: `${HOLA}${known ? `\n\nMucho gusto, ${user.name} 🙌` : ''}\n\nConfigura tu cuenta en 2 minutos desde aquí (cuentas, saldos y pagos fijos en una sola pantalla):\n${link}\n\nSi prefieres, lo hacemos por chat: toca *Por aquí*.`,
      buttons: [{ id: 'ob:modo:chat', title: 'Por aquí' }]
    };
  }
  const step: OnboardingStep = known ? 'ingreso' : 'nombre';
  await createPendingAction<OnboardingState>(db, user.id, ONBOARDING_KIND, { step }, TTL);
  if (known) return { text: `${HOLA}\n\nMucho gusto, ${user.name} 🙌 Son 4 preguntas cortas y arrancamos.\n¿Tu ingreso es fijo o varía mes a mes?`, buttons: INGRESO_BTNS };
  return { text: `${HOLA}\n\nPrimero, ¿cómo te llamas?` };
}

export async function pendingOnboarding(db: Db, userId: string): Promise<PendingAction<OnboardingState> | null> {
  return latestPendingAction<OnboardingState>(db, userId, ONBOARDING_KIND);
}

/** Nombres escritos que son una tarjeta de crédito ("Tarjeta Black", "Visa Interbank", "crédito BBVA") */
const ES_TARJETA = /\b(tarjeta|credito|visa|mastercard|amex|black|platinum|signature|cmr|oh)\b/;

export interface BankDef { key: string; re: RegExp; make: () => { name: string; bank: string; type: 'billetera' | 'debito' | 'efectivo' | 'ahorro'; kind: 'gastar' | 'guardar' } }
export const BANKS: BankDef[] = [
  { key: 'yape', re: /\byape\b/, make: () => ({ name: 'Yape', bank: 'BCP', type: 'billetera', kind: 'gastar' }) },
  { key: 'plin', re: /\bplin\b/, make: () => ({ name: 'Plin', bank: 'Plin', type: 'billetera', kind: 'gastar' }) },
  { key: 'bcp', re: /\bbcp\b/, make: () => ({ name: 'Débito BCP', bank: 'BCP', type: 'debito', kind: 'gastar' }) },
  { key: 'bbva', re: /\bbbva\b/, make: () => ({ name: 'Débito BBVA', bank: 'BBVA', type: 'debito', kind: 'gastar' }) },
  { key: 'interbank', re: /\binterbank\b|\bibk\b/, make: () => ({ name: 'Débito Interbank', bank: 'Interbank', type: 'debito', kind: 'gastar' }) },
  { key: 'scotiabank', re: /\bscotia(bank)?\b/, make: () => ({ name: 'Débito Scotiabank', bank: 'Scotiabank', type: 'debito', kind: 'gastar' }) },
  { key: 'efectivo', re: /\befectivo\b|\bcash\b/, make: () => ({ name: 'Efectivo', bank: 'Efectivo', type: 'efectivo', kind: 'gastar' }) },
  { key: 'ahorro', re: /\bahorro(s)?\b/, make: () => ({ name: 'Ahorro', bank: 'Otro', type: 'ahorro', kind: 'guardar' }) }
];
/** Fuera del Perú no hay catálogo de bancos: se ofrecen cuentas genéricas y la persona les pone nombre (28/12/2026) */
export const GENERICAS: BankDef[] = [
  { key: 'g-debito', re: /\bdebito\b|\bbanco\b|\bcuenta\b/, make: () => ({ name: 'Tarjeta de débito', bank: 'Otro', type: 'debito', kind: 'gastar' }) },
  { key: 'g-billetera', re: /\bbilletera\b|\bwallet\b/, make: () => ({ name: 'Billetera digital', bank: 'Otro', type: 'billetera', kind: 'gastar' }) },
  BANKS.find((b) => b.key === 'efectivo')!, BANKS.find((b) => b.key === 'ahorro')!
];
export const bancos = (): BankDef[] => (home().code === 'PEN' ? BANKS : GENERICAS);
export const bankByKey = (k: string) => BANKS.find((b) => b.key === k) ?? GENERICAS.find((b) => b.key === k) ?? null;
export function banksInText(text: string): BankDef[] {
  const t = norm(text);
  return bancos().filter((b) => b.re.test(t));
}

const INGRESO_BTNS = [{ id: 'ob:ingreso:fijo', title: 'Fijo' }, { id: 'ob:ingreso:varia', title: 'Varía' }];
const GREETING = /^(h+o+l+a+\w*|holi+s?|buen[ao]s?( d[ií]as| tardes| noches)?|hey+|hi+|hello|ok+|oka?y|si+|s[ií]|no+|web|enlace|link|gracias|listo|ya|dale|hola que tal|que tal|alo+)$/;
const DESPUES = /^(despues|después|luego|no se|no sé|skip|saltar|paso|omitir|mas tarde|más tarde)$/;
// En el paso "inicio" un texto suelto se toma como el nombre; estas frases no lo son ("hola lucabot", "cómo funciona esto", "quiero empezar")
const NOT_A_NAME = /^(hola|holi|buenas|buenos|hey|hi|hello|como|cómo|que|qué|quiero|puedo|necesito|cuanto|cuánto|donde|dónde|ayuda|empezar|empecemos|comenzar|gracias|ok|dale|listo|si|sí|no)\b/;

export function ingresoMessage(name: string, prefix?: string): OutMessage {
  return { text: `${prefix ? prefix + '\n' : ''}Mucho gusto, ${name} 🙌\n¿Tu ingreso es fijo o varía mes a mes?`, buttons: INGRESO_BTNS };
}

export function montoMessage(variable: boolean, prefix?: string): OutMessage {
  const q = variable ? '¿Cuánto te entra al mes, más o menos? Un promedio sirve (ej. 3000).' : '¿Cuánto te entra al mes? (ej. 3500)';
  return { text: `${prefix ? prefix + '\n' : ''}${q}\nSolo lo uso para calcular tu Libre para gastar; puedes responder "después".`, buttons: [{ id: 'ob:monto:despues', title: 'Después' }] };
}

/** Lista de cuentas: las que faltan por elegir + "Listo". Se repite hasta que diga Listo. */
export function cuentasMessage(picked: string[] = [], prefix?: string, extra: string[] = []): OutMessage {
  const rows: ListRow[] = bancos().filter((b) => !picked.includes(b.key)).map((b) => ({ id: `ob:cuentas:${b.key}`, title: b.make().name, description: b.key === 'ahorro' ? 'Cuenta para guardar (no cuenta como Disponible)' : undefined }));
  rows.push({ id: 'ob:cuentas:otra', title: '➕ Otra (escribir)', description: home().code === 'PEN' ? 'Banco de la Nación, Mibanco, cajas, otra billetera' : 'El nombre de tu banco o billetera' });
  const has = picked.length + extra.length > 0;
  if (has) rows.push({ id: 'ob:cuentas:listo', title: '✅ Listo, ya están todas' });
  const names = [...picked.map((k) => bankByKey(k)?.make().name).filter(Boolean), ...extra];
  const tienes = has ? `Tienes: ${names.join(', ')}.\n` : '';
  const text = has
    ? `${prefix ? prefix + '\n' : ''}${tienes}¿Alguna más? Elige otra de la lista o toca *Listo*.`
    : `${prefix ? prefix + '\n' : ''}¿Dónde guardas tu plata? Elige una por una de la lista (puedes poner varias) o escríbelas juntas: "Yape, BCP y efectivo".`;
  return { text, list: { button: 'Elegir cuenta', rows: rows.slice(0, 10) } };
}

export function saldoMessage(name: string, prefix?: string): OutMessage {
  return { text: `${prefix ? prefix + '\n' : ''}¿Cuánto tienes hoy en *${name}*? Escríbeme el monto (ej. 350). Si no lo sabes, "después" y lo pones luego con "saldo ${name.toLowerCase()} 350".`, buttons: [{ id: 'ob:saldo:despues', title: 'Después' }] };
}

export function compromisosMessage(prefix?: string): OutMessage {
  return {
    text: `${prefix ? prefix + '\n' : ''}Último paso. ¿Tienes pagos fijos cada mes? Escríbelos con monto y día, separados por coma:\n"alquiler 1400 el 21, netflix 45 el 5, cuota auto 650 el 15"\n\nSi no tienes, toca *Ninguno*.`,
    buttons: [{ id: 'ob:comp:ninguno', title: 'Ninguno' }, { id: 'ob:comp:despues', title: 'Después' }]
  };
}

/** "alquiler 1400 el 21, netflix 45 el 5" → [{name, amount_cents, due_day}] */
export function parseCompromisos(text: string): { name: string; amount_cents: number; due_day: number | null }[] {
  const out: { name: string; amount_cents: number; due_day: number | null }[] = [];
  for (const raw of text.split(/,|;|\n| y (?=[a-záéíóúñ])/i)) {
    const part = raw.trim();
    if (!part) continue;
    const m = part.match(/^(.+?)\s+(?:s\/\.?\s*)?(\d+(?:[.,]\d{1,3})?)(?:\s*soles)?(?:\s+(?:el|los|cada|dia|día)\s*(\d{1,2}))?\s*$/i);
    if (!m) continue;
    const amount = parseAmount(m[2]);
    if (amount === null || amount <= 0) continue;
    const day = m[3] ? Math.min(31, Math.max(1, Number(m[3]))) : null;
    const name = m[1].replace(/^(pago de|pago|cuota de|el|la|mi)\s+/i, '').trim();
    if (!name) continue;
    out.push({ name: name.charAt(0).toUpperCase() + name.slice(1), amount_cents: toCents(amount), due_day: day });
  }
  return out;
}

const EMOJI_BY_NAME: [RegExp, string][] = [[/alquiler|renta|departamento|casa/i, '🏠'], [/luz|agua|gas|internet|cable|claro|movistar|entel|bitel/i, '💡'], [/netflix|spotify|disney|hbo|prime|youtube|suscrip/i, '📺'], [/cuota|prestamo|préstamo|auto|carro|moto/i, '🚗'], [/tarjeta|visa|mastercard/i, '💳'], [/colegio|universidad|pension|pensión|estudio/i, '🎓'], [/seguro|eps|salud/i, '🩺'], [/gym|gimnasio/i, '🏋️']];
const emojiFor = (name: string) => EMOJI_BY_NAME.find(([re]) => re.test(name))?.[1] ?? '📌';

export async function resumenInicial(db: Db, user: UserRow, now: Date): Promise<OutMessage> {
  const fresh = (await findUserById(db, user.id)) ?? { ...user };
  const s = await monthSummary(db, fresh, now);
  // Ronda final (módulo onboarding): si sabemos su ingreso, UNA pregunta más: armar el presupuesto 50/30/20 (lo atiende bot/modules/onboarding.ts)
  const ofrecePresupuesto = (fresh.monthly_income_cents ?? 0) > 0;
  const lines = [
    '🎉 *Listo, quedaste configurado*',
    `💵 Disponible: *${S(s.money.disponible_cents)}*` + (s.money.ahorrado_cents ? ` · 💎 Ahorrado ${S(s.money.ahorrado_cents)}` : ''),
    s.commitments_pending_cents ? `📌 Compromisos pendientes del mes: ${S(s.commitments_pending_cents)}` : '',
    `✅ *Libre para gastar: ${S(s.libre_cents)}* · ${S(s.libre_per_day_cents)} por día (${s.info.days_left} días)`,
    '',
    '⚡ Estás en *modo Práctico*: una cuenta por banco. Si quieres llevar cada cuenta por separado, escribe *modo detallado*.',
    'Mándame tu primer gasto: *café 12 con yape*. También puedes escribir /saldo, /web o /menu.',
    ofrecePresupuesto ? '\n¿Te armo un presupuesto 50/30/20 con lo que me diste?' : ''
  ].filter((l) => l !== '');
  const buttons = ofrecePresupuesto
    ? [{ id: 'onboarding:presu:si', title: 'Sí' }, { id: 'onboarding:presu:despues', title: 'Después' }, { id: 'q:saldo', title: 'Ver mi plata' }]
    : [{ id: 'q:saldo', title: 'Ver mi plata' }, { id: 'q:web', title: 'Abrir la web' }];
  return { text: lines.join('\n'), buttons };
}

interface Advance { db: Db; user: UserRow; pa: PendingAction<OnboardingState>; input: { text?: string; buttonId?: string; webUrl?: string }; now: Date }

/**
 * Avanza el onboarding con el texto o el id de botón/lista recibido. Devuelve el mensaje a responder.
 * El estado vive en pending_actions (kind 'onboarding').
 */
export async function advanceOnboarding(db: Db, user: UserRow, pa: PendingAction<OnboardingState>, input: { text?: string; buttonId?: string; webUrl?: string }, now = new Date()): Promise<OutMessage> {
  return advance({ db, user, pa, input, now });
}

async function advance(a: Advance): Promise<OutMessage> {
  const { db, user, pa, input } = a;
  const st = pa.payload;
  const text = (input.text ?? '').trim();
  const t = norm(text);
  const btn = input.buttonId?.split(':') ?? [];
  const isBtn = (k: string) => btn[0] === 'ob' && btn[1] === k;
  const save = async (next: OnboardingState) => {
    await deletePendingAction(db, user.id, pa.id);
    await createPendingAction<OnboardingState>(db, user.id, ONBOARDING_KIND, next, TTL);
  };
  const finish = async () => { await deletePendingAction(db, user.id, pa.id); await updateUser(db, user.id, { onboarded_at: a.now.toISOString() }); };
  const stepMsg = (prefix?: string): Promise<OutMessage> | OutMessage => currentQuestion(db, user, st, prefix);

  // ---- "la última respuesta manda": botones de pasos anteriores que llegan tarde ----
  if (isBtn('ingreso') && st.step !== 'ingreso' && st.step !== 'nombre') {
    const variable = btn[2] === 'varia';
    await updateUser(db, user.id, { income_variable: variable });
    user.income_variable = variable;
    return stepMsg(`✏️ Anotado: ingreso ${variable ? 'variable' : 'fijo'}.`);
  }
  if (isBtn('cuentas') && btn[2] !== 'listo' && (st.step === 'saldos' || st.step === 'compromisos')) {
    const b = bankByKey(btn[2]);
    if (b) {
      const existing = await listAccounts(db, user.id);
      if (!existing.some((x) => norm(x.name) === norm(b.make().name))) {
        const acc = await createAccount(db, user.id, { ...b.make(), sort_order: existing.length });
        if (st.step === 'saldos') { st.saldos = [...(st.saldos ?? []), { id: acc.id, name: acc.name }]; await save(st); }
        return stepMsg(`✏️ Agregué ${acc.name}.`);
      }
    }
    return stepMsg();
  }

  if (st.step === 'inicio') {
    const quiereChat = isBtn('modo') || /^(por aqui|por aquí|aqui|aquí|chat|por chat|por el chat|whatsapp|por whatsapp)$/.test(t);
    const nameLike = !input.buttonId && text.length >= 2 && text.length <= 40 && /^[\p{L}\p{M} '-]+$/u.test(text) && !GREETING.test(t) && !NOT_A_NAME.test(t);
    if (!quiereChat && !nameLike) {
      // Repite el enlace completo (nuevo, 24 h): el anterior pudo no llegar o haber vencido
      if (input.webUrl) {
        const token = await createLoginToken(db, user.id, 60 * 24);
        const link = `${input.webUrl.replace(/\/$/, '')}/entrar/${token}?next=/bienvenida`;
        return { text: `Configura tu cuenta en 2 minutos desde aquí (cuentas, saldos y pagos fijos en una sola pantalla):\n${link}\n\nSi prefieres, lo hacemos por chat: toca *Por aquí*.`, buttons: [{ id: 'ob:modo:chat', title: 'Por aquí' }] };
      }
      return { text: 'Para configurar tu cuenta toca *Por aquí* y lo hacemos por chat.', buttons: [{ id: 'ob:modo:chat', title: 'Por aquí' }] };
    }
    if (st.known) { await save({ step: 'ingreso' }); return ingresoMessage(user.name, 'Dale, por aquí entonces.'); }
    if (nameLike && !quiereChat) {
      const pretty = text.split(/\s+/).map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join(' ');
      await updateUser(db, user.id, { name: pretty });
      user.name = pretty;
      await save({ step: 'ingreso' });
      return ingresoMessage(pretty);
    }
    await save({ step: 'nombre' });
    return { text: 'Dale, por aquí entonces. ¿Cómo te llamas?' };
  }

  if (st.step === 'nombre') {
    if (!text || input.buttonId) return { text: '¿Cómo te llamas? Escríbeme tu nombre 🙂' };
    const name = text.replace(/^(hola[,!]?\s*)?(me llamo|soy|mi nombre es)\s+/i, '').replace(/[^\p{L}\p{M} '-]/gu, '').trim().slice(0, 40);
    if (name.length < 2 || GREETING.test(norm(name))) return { text: 'Jaja, hola 👋 ¿Y cómo te llamas? Escríbeme tu nombre.' };
    const pretty = name.split(/\s+/).map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join(' ');
    await updateUser(db, user.id, { name: pretty });
    user.name = pretty;
    await save({ step: 'ingreso' });
    return ingresoMessage(pretty);
  }

  if (st.step === 'ingreso') {
    const choice = isBtn('ingreso') ? btn[2] : /fij|estable|sueldo|planilla|mensual|quincena/.test(t) ? 'fijo' : /vari|depende|cambia|freelance|negocio|independiente|comision/.test(t) ? 'varia' : null;
    if (!choice) return ingresoMessage(user.name, 'Toca una opción o escribe "fijo" o "varía".');
    const variable = choice === 'varia';
    await updateUser(db, user.id, { income_variable: variable });
    user.income_variable = variable;
    await save({ step: 'monto' });
    return montoMessage(variable);
  }

  if (st.step === 'monto') {
    if (isBtn('monto') || DESPUES.test(t)) { await save({ step: 'cuentas', picked: [] }); return cuentasMessage([], 'Ok, lo dejamos para después.'); }
    const amount = parseAmount(t.replace(/^(s\/\.?|unos|como|aprox\.?|aproximadamente)\s*/i, '').replace(/\s*(soles|al mes|mensual(es)?)$/i, '').trim());
    if (amount === null || amount <= 0) return montoMessage(user.income_variable, 'No entendí el monto. Escríbeme solo el número, por ejemplo 3500.');
    await updateUser(db, user.id, { monthly_income_cents: toCents(amount) });
    await save({ step: 'cuentas', picked: [] });
    return cuentasMessage([], `✅ Ingreso: ${S(toCents(amount))} al mes.`);
  }

  if (st.step === 'cuentas') {
    const picked = [...(st.picked ?? [])];
    const done = (isBtn('cuentas') && btn[2] === 'listo') || /^(listo|ya|ya esta|ya están|ya estan|nada mas|nada más|eso es todo|esas|solo esas)$/.test(t);
    if (!done) {
      if (isBtn('cuentas') && btn[2] === 'otra') return { text: 'Escríbeme el nombre de esa cuenta tal como la conoces, por ejemplo "Banco de la Nación", "Mibanco" o "Caja Arequipa".' };
      if (DESPUES.test(t) && !picked.length) { picked.push('efectivo'); }
      const add = isBtn('cuentas') ? [bankByKey(btn[2])].filter(Boolean) as BankDef[] : banksInText(text);
      if (!add.length && !DESPUES.test(t)) {
        // texto libre con nombre de banco/caja que no está en la lista: se crea como débito con ese nombre
        const custom = text.trim().replace(/^(en |el |la |mi |tengo |uso )+/i, '').slice(0, 40);
        if (!custom || custom.length < 3 || /\d{3,}/.test(custom) || GREETING.test(t)) return cuentasMessage(picked, 'No reconocí ninguna cuenta. Elige de la lista, toca *Otra* o escribe por ejemplo "Yape y BCP".');
        const extra = [...(st.extra ?? []), custom];
        await save({ step: 'cuentas', picked, extra });
        return cuentasMessage(picked, `✅ Anoté ${custom}.`, extra);
      }
      for (const b of add) if (!picked.includes(b.key)) picked.push(b.key);
      // "Yape, BCP y tarjeta black": la tarjeta no está en la lista; antes se perdía sin aviso. Se anota como cuenta escrita.
      const extra = [...(st.extra ?? [])];
      if (!isBtn('cuentas')) {
        for (const seg of text.split(/\s*(?:,|;|\by\b|\be\b)\s*/i)) {
          const c = seg.trim().replace(/^(en |el |la |mi |tengo |uso |una |un )+/i, '').slice(0, 40).replace(/\b\p{L}/gu, (ch) => ch.toUpperCase());
          if (c.length >= 3 && !banksInText(c).length && ES_TARJETA.test(norm(c)) && !extra.some((x) => norm(x) === norm(c))) extra.push(c);
        }
      }
      const all = BANKS.every((b) => picked.includes(b.key));
      if (!all) { await save({ step: 'cuentas', picked, extra }); return cuentasMessage(picked, extra.length > (st.extra ?? []).length ? `✅ Anoté ${extra[extra.length - 1]}.` : undefined, extra); }
    }
    if (!picked.length && !(st.extra ?? []).length) return cuentasMessage(picked, 'Necesito al menos una cuenta para empezar. Si no usas bancos, elige *Efectivo*.');
    // crear cuentas y pasar a saldos
    const existing = await listAccounts(db, user.id);
    const created: Account[] = [];
    let order = existing.length;
    for (const k of picked) {
      const b = bankByKey(k)!;
      const def = b.make();
      const prev = existing.find((x) => norm(x.name) === norm(def.name));
      created.push(prev ?? (await createAccount(db, user.id, { ...def, sort_order: order++ })));
    }
    for (const name of st.extra ?? []) {
      const prev = existing.find((x) => norm(x.name) === norm(name));
      // "Tarjeta Black", "Visa Interbank", "crédito BBVA": una tarjeta de crédito, no una cuenta de débito (si no, "pagué 1000 de la black" nunca la encuentra)
      const esTarjeta = ES_TARJETA.test(norm(name));
      created.push(prev ?? (await createAccount(db, user.id, { name, bank: name, type: esTarjeta ? 'credito' : 'debito', kind: 'gastar', sort_order: order++ })));
    }
    // a una tarjeta de crédito no se le pregunta "cuánto tienes": su deuda sale de los consumos
    const saldos = created.filter((c) => c.type !== 'credito').map((c) => ({ id: c.id, name: c.name }));
    if (!saldos.length) { await save({ step: 'compromisos' }); return compromisosMessage(`✅ Cuentas: ${created.map((c) => c.name).join(', ')}.`); }
    await save({ step: 'saldos', saldos, i: 0 });
    return saldoMessage(saldos[0].name, `✅ Cuentas: ${created.map((c) => c.name).join(', ')}.\nAhora los saldos, para que tu Libre para gastar sea real desde hoy.`);
  }

  if (st.step === 'saldos') {
    const saldos = st.saldos ?? [];
    const i = st.i ?? 0;
    const cur = saldos[i];
    if (!cur) { await save({ step: 'compromisos' }); return compromisosMessage(); }
    const skipAll = /^(despues todo|todos despues|ninguno|ninguna|no se ninguno)$/.test(t);
    const skip = (isBtn('saldo') && btn[2] === 'despues') || DESPUES.test(t);
    let prefix: string | undefined;
    if (!skip && !skipAll) {
      const amount = parseAmount(t.replace(/^(tengo|hay|unos|como|aprox\.?)\s*/i, '').replace(/\s*(soles|s\/\.?)$/i, '').replace(/^s\/\.?\s*/i, '').trim());
      if (amount === null || amount < 0) return saldoMessage(cur.name, 'No entendí el monto. Escríbeme solo el número, por ejemplo 350.');
      await updateAccount(db, user.id, cur.id, { opening_balance_cents: toCents(amount) });
      prefix = `✅ ${cur.name}: ${S(toCents(amount))}.`;
    } else prefix = skipAll ? 'Ok, los saldos los pones luego con "saldo yape 350".' : `Ok, ${cur.name} lo pones luego con "saldo ${cur.name.toLowerCase()} 350".`;
    const next = skipAll ? saldos.length : i + 1;
    if (next < saldos.length) { await save({ ...st, i: next }); return saldoMessage(saldos[next].name, prefix); }
    await save({ step: 'compromisos' });
    return compromisosMessage(prefix);
  }

  // compromisos
  if (isBtn('comp') || /^(no|nop|nel|ninguno|ninguna|nada|no tengo|todav[ií]a no|aun no|aún no)\b/.test(t) || DESPUES.test(t)) {
    await finish();
    const r = await resumenInicial(db, user, a.now);
    const nota = btn[2] === 'despues' || DESPUES.test(t) ? 'Ok. Cuando quieras, agrégalos desde la web (Más › Compromisos) o escríbeme "alquiler 1400 el 21".\n' : '';
    return { ...r, text: nota + r.text };
  }
  const items = parseCompromisos(text);
  if (!items.length) return compromisosMessage('No entendí. Escríbelos así: "alquiler 1400 el 21, netflix 45 el 5". O toca *Ninguno*.');
  const accounts = await listAccounts(db, user.id);
  const from = accounts.find((x) => x.kind === 'gastar' && x.type === 'debito') ?? accounts.find((x) => x.kind === 'gastar') ?? null;
  const sinDia: string[] = [];
  for (const c of items) {
    if (!c.due_day) sinDia.push(c.name);
    await createCommitment(db, user.id, { name: c.name, emoji: emojiFor(c.name), amount_cents: c.amount_cents, frequency: 'mensual', due_day: c.due_day ?? 1, account_id: from?.id ?? null });
  }
  await finish();
  const r = await resumenInicial(db, user, a.now);
  const lista = items.map((c) => `${emojiFor(c.name)} ${c.name} ${S(c.amount_cents)}${c.due_day ? ` el ${c.due_day}` : ' (día 1, cámbialo en la web)'}`).join(' · ');
  return { ...r, text: `✅ Pagos fijos: ${lista}\n\n${r.text}` };
}

async function currentQuestion(db: Db, user: UserRow, st: OnboardingState, prefix?: string): Promise<OutMessage> {
  switch (st.step) {
    case 'inicio': return { text: `${prefix ? prefix + '\n' : ''}Abre el enlace de bienvenida o toca *Por aquí*.`, buttons: [{ id: 'ob:modo:chat', title: 'Por aquí' }] };
    case 'nombre': return { text: `${prefix ? prefix + '\n' : ''}¿Cómo te llamas?` };
    case 'ingreso': return ingresoMessage(user.name, prefix);
    case 'monto': return montoMessage(user.income_variable, prefix);
    case 'cuentas': return cuentasMessage(st.picked ?? [], prefix);
    case 'saldos': { const cur = (st.saldos ?? [])[st.i ?? 0]; return cur ? saldoMessage(cur.name, prefix) : compromisosMessage(prefix); }
    default: return compromisosMessage(prefix);
  }
}

/** Para usuarios ya registrados: "saldo yape 350" / "tengo 230 en yape" → ajusta la apertura para que el saldo de hoy sea ese monto */
export async function setBalanceByText(db: Db, user: UserRow, accounts: Account[], text: string): Promise<OutMessage | null> {
  const t = norm(text);
  const m = t.match(/^(?:saldo|tengo|hay)\s+(?:en\s+)?(.+?)\s+(\d[\d.,]*)\s*(?:soles)?$/) ?? t.match(/^(?:saldo|tengo|hay)\s+(\d[\d.,]*)\s*(?:soles)?\s+en\s+(?:la\s+|el\s+|mi\s+)?(.+)$/);
  if (!m) return null;
  const [hint, num] = /^\d/.test(m[1]) ? [m[2], m[1]] : [m[1], m[2]];
  const amount = parseAmount(num);
  if (amount === null) return null;
  let acc = accounts.find((x) => norm(x.name) === norm(hint)) ?? accounts.find((x) => x.is_main && norm(x.bank ?? '') === norm(hint)) ?? accounts.find((x) => norm(x.name).includes(norm(hint)) || norm(hint).includes(norm(x.bank ?? '\u0000')));
  if (!acc) {
    const b = banksInText(hint)[0];
    if (!b) return { text: `No encontré la cuenta "${hint}". Tus cuentas: ${accounts.map((x) => x.name).join(', ')}. Para crear una nueva: /cuentas.` };
    acc = await createAccount(db, user.id, { ...b.make(), sort_order: accounts.length });
  }
  const debe = acc.type === 'credito'; // en una tarjeta de crédito, el saldo que dicta es lo que debe
  const target = debe ? -toCents(amount) : toCents(amount);
  const d = (await diferenciaSaldo(db, user.id, acc.id, target))!;
  const plata = (c: number) => (acc.currency === 'USD' ? formatMoney(c, { currency: 'USD' }) : S(c));
  if (d.diff_cents && !d.primera) {
    const pa = await createPendingAction(db, user.id, 'ajuste_saldo', { account_id: acc.id, target }, 60 * 24 * 3);
    return {
      text: [`⚖️ *${acc.name}*`, `${debe ? 'Según LucaBot debes' : 'LucaBot tiene'} ${plata(debe ? -d.before_cents : d.before_cents)} y tú dices ${plata(debe ? -target : target)}.`, d.diff_cents < 0 ? `Falta anotar ${plata(-d.diff_cents)} que ${debe ? 'gastaste' : 'salieron'}.` : `Hay ${plata(d.diff_cents)} de más que ${debe ? 'pagaste y no está anotado' : 'entraron y no están anotados'}.`, '', '¿Qué hacemos? Todavía no cambié nada.'].join('\n'),
      buttons: [{ id: `aj:anotar:${pa.id}`, title: 'Anotar lo olvidado' }, { id: `aj:ok:${pa.id}`, title: 'Dejar como ajuste' }, { id: `aj:no:${pa.id}`, title: 'Cancelar' }]
    };
  }
  await ajustarSaldo(db, user.id, acc.id, target);
  return { text: `✅ ${acc.name}: ${debe ? `ahora debes ${S(-target)}` : `ahora tienes ${acc.currency === 'USD' ? formatMoney(target, { currency: 'USD' }) : S(target)}`}.`, buttons: [{ id: 'q:saldo', title: 'Ver mi plata' }] };
}

/** /cuentas: lista las cuentas con saldo y ofrece agregar las que faltan */
export function cuentasListMessage(accounts: Account[]): OutMessage {
  const have = new Set(accounts.map((x) => norm(x.name)));
  const rows: ListRow[] = bancos().filter((b) => !have.has(norm(b.make().name))).map((b) => ({ id: `acc:add:${b.key}`, title: `+ ${b.make().name}` }));
  const lines = accounts.length ? accounts.map((x) => `· ${x.name}: ${S(x.balance_cents)}${x.linked_to ? ` (mismo saldo que ${accounts.find((m) => m.id === x.linked_to)?.name ?? 'su cuenta madre'})` : ''}`) : ['Aún no tienes cuentas.'];
  const text = [`🏦 *Tus cuentas*`, ...lines, '', 'Para corregir un saldo: "saldo yape 350". Para agregar una, elige de la lista.'].join('\n');
  return rows.length ? { text, list: { button: 'Agregar cuenta', rows: rows.slice(0, 10) } } : { text };
}
