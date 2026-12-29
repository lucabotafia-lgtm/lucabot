// Parser de respaldo por reglas (español peruano). Funciona sin Gemini y como red cuando Gemini falla.
import { parseAmount } from '@lucabot/core';
import type { Item, QueryKind, Understanding } from './understanding.js';

const UNI: Record<string, number> = { un: 1, uno: 1, una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10, once: 11, doce: 12, trece: 13, catorce: 14, quince: 15, dieciseis: 16, diecisiete: 17, dieciocho: 18, diecinueve: 19, veinte: 20, veintiun: 21, veintiuno: 21, veintidos: 22, veintitres: 23, veinticuatro: 24, veinticinco: 25, veintiseis: 26, veintisiete: 27, veintiocho: 28, veintinueve: 29, treinta: 30, cuarenta: 40, cincuenta: 50, sesenta: 60, setenta: 70, ochenta: 80, noventa: 90, cien: 100, ciento: 100, doscientos: 200, trescientos: 300, cuatrocientos: 400, quinientos: 500, seiscientos: 600, setecientos: 700, ochocientos: 800, novecientos: 900 };
const NUM_RE = new RegExp(`\\b((?:(?:${Object.keys(UNI).join('|')}|mil|y)\\s+)+)(soles|sol|lucas|dolares)\\b`, 'g');
/** "veinte soles" → "20 soles", "ciento cincuenta y dos soles" → "152 soles" (texto ya normalizado). Solo si sigue la moneda. */
export function numerosEnLetras(t: string): string {
  return t.replace(NUM_RE, (all, w: string, cur: string) => {
    let total = 0, cur0 = 0;
    for (const x of w.trim().split(' ')) { if (x === 'y') continue; if (x === 'mil') { total += (cur0 || 1) * 1000; cur0 = 0; } else cur0 += UNI[x]; }
    total += cur0; return total > 0 ? `${total} ${cur}` : all;
  });
}

export function norm(s: string): string {
  return s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();
}

const COMMANDS: [RegExp, QueryKind][] = [
  [/^\/?(saldo|cuanto tengo|mi plata|plata|cuentas)$/, 'saldo'],
  [/^\/?(dia|día|hoy|cuanto (gaste|llevo|va) hoy|como voy hoy)$/, 'dia'],
  [/^\/?(mes|este mes|como voy|como va el mes|resumen|cuanto gaste este mes)$/, 'mes'],
  [/^\/?(7dias|7 dias|semana|ultimos 7 dias|esta semana)$/, '7dias'],
  [/^\/?(libre|cuanto me queda|que me queda|libre para gastar|cuanto puedo gastar)$/, 'libre'],
  [/^\/?(pendientes|por confirmar|por clasificar)$/, 'pendientes'],
  [/^\/?(compromisos|pagos|que debo pagar|que tengo que pagar|proximos pagos)$/, 'compromisos'],
  [/^\/?(inicio|resumen de hoy|como estoy|como estoy hoy)$/, 'inicio'],
  [/^\/?(presupuesto|presupuestos|mis topes|topes|mi presupuesto|como voy con el presupuesto|cuanto me queda de tope)$/, 'presupuesto'],
  [/^\/?(forecast|pronostico|proyeccion|como cierro el mes|cuanto me va a quedar|cierre estimado)$/, 'forecast'],
  [/^\/?(suscripciones|mis suscripciones|recurrentes)$/, 'suscripciones'],
  [/^\/?(que pagos vienen|que pagos se vienen|proximos 30 dias|que viene|que tengo que pagar este mes|pagos que vienen)$/, 'proximos_pagos'],
  [/^\/?(registro|como registro|como registro un gasto|como anoto|como se registra)$/, 'registro'],
  [/^(solo tarjeta|solo con tarjeta|con tarjeta|mes solo tarjeta)$/, 'mes_tarjeta'],
  [/^(vs mes anterior|vs el mes anterior|comparado con el mes anterior|como voy comparado con el mes anterior|como voy este mes comparado con el anterior|comparame con el mes pasado|vs (?:enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre))$/, 'mes_vs'],
  [/^\/?(menu|menú|opciones|start|comandos|funciones|help)$/, 'menu'],
  [/^\/$/, 'menu'],
  [/^\/?(web|link|enlace|entrar|pagina|dashboard)$/, 'web'],
  [/^\/?(ayuda|help|hola|holi|buenas|buenos dias|buenas tardes|buenas noches|hi|hey|que haces|que puedes hacer)$/, 'ayuda']
];

const ACCOUNT_WORDS = '(tarjeta(?: de credito)?(?: (?:black|bbva|bcp|interbank|scotiabank|platinum|oro|visa|mastercard))?|yape|plin|efectivo|cash|credito|debito|bcp|bbva|interbank|scotiabank|black|ahorro|ahorros|billetera|tunki)';
const ACCOUNT_RE = new RegExp(`\\b(?:con|en|desde|por|de)\\s+(?:la\\s+|el\\s+|mi\\s+)?${ACCOUNT_WORDS}\\b`, 'g');
const DATE_RE = /\b(ayer|anteayer|antier|hoy|hace \d+ dias?|el (lunes|martes|miercoles|jueves|viernes|sabado|domingo)|\d{1,2}\/\d{1,2}(?:\/\d{2,4})?)\b/;
const AMOUNT_RE = /(?:s\/\.?\s*|us\$\s*|\$\s*)?([1-9]\d{0,2}(?:[.,]\d{3})+(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?)(?:\s*(?:soles|sol|lucas|pe|dolares|usd))?/;
const USD_RE = /(\$\s*\d|\d\s*(?:dolares|usd|d[oó]lar)\b|\busd\b|\bdolares\b)/;
const FILLER = new Set(['gaste', 'pague', 'compre', 'cobraron', 'fui', 'fuimos', 'salio', 'costo', 'me', 'gasto', 'gastos', 'pago', 'un', 'una', 'unos', 'unas', 'el', 'la', 'los', 'las', 'en', 'de', 'del', 'por', 'para', 'a', 'al', 'soles', 'sol', 'lucas', 'pe', 's/', 'fue', 'fueron', 'hoy', 'con', 'y', 'tambien', 'mas', 'otro', 'otra', 'registra', 'anota', 'apunta', 'agrega', 'como', 'casi', 'mi', 'mis', 'tu', 'su', 'le', 'les', 'yapee', 'plinee', 'saque', 'retire', 'dolares', 'usd']);

/** Quita emojis y símbolos; deja letras, números y espacios */
export function stripSymbols(s: string): string {
  return s.replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
}

function cleanWords(s: string): string {
  return stripSymbols(s).split(' ').filter((w) => w && !FILLER.has(w)).join(' ').trim();
}

const ACCENTS: Record<string, string> = { cafe: 'café', menu: 'menú', menus: 'menús', mama: 'mamá', papa: 'papá', tia: 'tía', tio: 'tío', devolucion: 'devolución', peluqueria: 'peluquería', panaderia: 'panadería', farmacia: 'farmacia', taxi: 'taxi', desayuno: 'desayuno', telefono: 'teléfono', gasolina: 'gasolina', medico: 'médico', cine: 'cine', futbol: 'fútbol', lavanderia: 'lavandería', electricidad: 'electricidad', grifo: 'grifo', sanguche: 'sánguche', jugo: 'jugo', helado: 'helado', cancha: 'cancha', gym: 'gym' };

function titleCase(s: string): string {
  if (!s) return s;
  const small = new Set(['de', 'la', 'el', 'del', 'y', 'los', 'las', 'en', 'a']);
  const words = s.split(' ').map((w) => ACCENTS[w] ?? w).map((w, i) => (i > 0 && small.has(w) ? w : w.charAt(0).toUpperCase() + w.slice(1)));
  return words.join(' ');
}

// Módulo cuentas: nombres de cuentas del usuario ("BCP sueldo", "BCP ahorro") para que "con bcp sueldo" se entienda entero.
// parseByRules los recibe por llamada; se guardan aquí mientras dura esa llamada (el parser es síncrono).
let userAccountRe: RegExp | null = null;
// Frente bot: nombres (y palabras propias) de las tarjetas de crédito del usuario, para "pagué 1000 de la black"
let userCreditAlts: string[] = [];
const GENERIC_CARD_WORDS = new Set(['credito', 'tarjeta', 'visa', 'mastercard', 'amex', 'cuenta']);
function creditAlternatives(creditNames: string[], allNames: string[]): string[] {
  const credit = creditNames.map((n) => norm(stripSymbols(n))).filter(Boolean);
  const others = allNames.map((n) => norm(stripSymbols(n))).filter((n) => !credit.includes(n));
  const alts = new Set<string>(credit);
  for (const c of credit) for (const w of c.split(' ')) {
    if (w.length < 3 || GENERIC_CARD_WORDS.has(w)) continue;
    // una palabra sirve de alias solo si ninguna otra cuenta (no tarjeta) la usa: "bbva" no vale si también hay "Débito BBVA"
    if (!others.some((o) => o.split(' ').includes(w))) alts.add(w);
  }
  return [...alts].sort((a, b) => b.length - a.length).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
}
function accountNamesRe(names: string[]): RegExp | null {
  const alts = [...new Set(names.map((n) => norm(stripSymbols(n))).filter((n) => n.length >= 3))].sort((a, b) => b.length - a.length).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return alts.length ? new RegExp(`\\b(?:con|en|desde|por|de)\\s+(?:la\\s+|el\\s+|mi\\s+)?(${alts.join('|')})\\b`, 'g') : null;
}

function extractAccount(s: string): { rest: string; hint: string | null } {
  let hint: string | null = null;
  let rest = s;
  if (userAccountRe) rest = rest.replace(userAccountRe, (_m, acc: string) => { hint = hint ?? acc; return ' '; });
  // "en la cuenta sueldo", "en mi cuenta de ahorros": la palabra que sigue a "cuenta" es la pista
  rest = rest.replace(/\b(?:con|en|desde|de|a)\s+(?:la\s+|mi\s+)?cuenta\s+(?:de\s+)?([a-z]{3,})\b/, (_m, acc: string) => { hint = hint ?? acc; return ' '; });
  rest = rest.replace(ACCOUNT_RE, (_m, acc: string) => { hint = hint ?? acc; return ' '; });
  // "tarjeta 50" o "yape 20" al inicio sin preposición no se toca (podría ser comercio)
  return { rest: rest.replace(/\s+/g, ' ').trim(), hint };
}

function extractDate(s: string): { rest: string; hint: string | null } {
  const m = s.match(DATE_RE);
  if (!m) return { rest: s, hint: null };
  const h = m[1].replace(/^el /, '').replace('antier', 'anteayer');
  return { rest: s.replace(m[0], ' ').replace(/\s+/g, ' ').trim(), hint: h };
}

function extractAmount(s: string): { rest: string; amount: number | null } {
  const m = s.match(AMOUNT_RE);
  if (!m) return { rest: s, amount: null };
  const amount = parseAmount(m[1]);
  return { rest: (s.slice(0, m.index) + ' ' + s.slice(m.index! + m[0].length)).replace(/\s+/g, ' ').trim(), amount };
}

function extractInstallments(s: string): { rest: string; n: number | null } {
  const m = s.match(/\b(?:en\s+)?(\d{1,2})\s*cuotas\b/);
  if (!m) return { rest: s, n: null };
  return { rest: s.replace(m[0], ' ').replace(/\s+/g, ' ').trim(), n: Number(m[1]) };
}

/** Divide "café 12, taxi 18 y almuerzo 25" en segmentos, solo si más de uno trae monto */
function splitSegments(s: string): string[] {
  // la coma solo separa si va seguida de espacio y letra ("12,50" es decimal)
  const parts = s.split(/\s*(?:,(?=\s+[a-z])|;|\s+y\s+|\s+\+\s+|\s+mas\s+)\s*/).map((p) => p.trim()).filter(Boolean);
  // un segmento vale si trae monto o empieza con un verbo de gasto ("gasté en taxi" sin monto se pregunta aparte)
  const valid = parts.filter((p) => AMOUNT_RE.test(p) || /^(gaste|pague|compre|me costo|se fue)\b/.test(p));
  if (valid.length >= 2) return valid;
  return [s];
}

function expenseItem(segment: string, sharedAccount: string | null, sharedDate: string | null, usd: boolean): Item {
  let s = segment;
  const acc = extractAccount(s); s = acc.rest;
  const dt = extractDate(s); s = dt.rest;
  const inst = extractInstallments(s); s = inst.rest;
  // cantidad × precio: "2 polos a 30", "3 menus 36" → el último número es el total y el primero (≤ 10) la cantidad
  let quantity: number | null = null;
  // quién paga la mitad no es parte del nombre
  if (/\ba medias\b/.test(s)) s = s.replace(/\s+con\s+[a-z]+\b/, ' ');
  s = s.replace(/\s+(?:con\s+[a-z]+\s+)?a medias\b|\s+(?:y\s+)?la mitad (?:es |la paga )?(?:de |a )?[a-z]+/g, ' ').replace(/\s+/g, ' ').trim();
  s = s.replace(/^(?:me\s+)?(?:compre|compramos|gaste en|pague)\s+(?=\d)/, '');
  const qty = s.match(/^(\d{1,2})\s+([a-z][a-z ]*?)\s+(?:a\s+|de\s+)?(?:s\/\.?\s*)?(\d+(?:[.,]\d{1,2})?)(?:\s*(?:soles|sol|cada uno|c\/u))?$/);
  if (qty && Number(qty[1]) >= 1) {
    quantity = Number(qty[1]);
    const merchant = cleanWords(qty[2]);
    return { type: 'gasto', amount: parseAmount(qty[3]), currency: usd ? 'USD' : 'PEN', merchant: merchant ? titleCase(merchant) : null, account_hint: acc.hint ?? sharedAccount, date_hint: dt.hint ?? sharedDate, installments: inst.n, quantity };
  }
  const am = extractAmount(s); s = am.rest;
  const merchant = cleanWords(s);
  return {
    type: 'gasto', amount: am.amount, currency: usd ? 'USD' : 'PEN',
    merchant: merchant ? titleCase(merchant) : null,
    account_hint: acc.hint ?? sharedAccount,
    date_hint: dt.hint ?? sharedDate,
    installments: inst.n
  };
}

export function parseByRules(input: string, accountNames: string[] = [], creditNames: string[] = []): Understanding {
  userAccountRe = accountNamesRe(accountNames);
  userCreditAlts = creditAlternatives(creditNames, accountNames);
  try { return parseByRulesInner(input); } finally { userAccountRe = null; userCreditAlts = []; }
}

// Frases de configuración o de consulta que llevan un número pero NO son un gasto (las atiende el módulo "frases" antes de llegar aquí;
// esta guarda evita que el parser de respaldo las convierta en gasto si llegan por otro camino)
const CONFIG_RE = /^(compromiso|pago fijo|gasto fijo|recurrente)\b|\b(subio|bajo|cambio|ahora cuesta|ahora es|ahora son)\s+a?\s*(?:s\/\.?\s*)?\d|^(cierre|cierra|cierrame)\s+(?:el|del)?\s*dia\s+a\s+las?\s+\d|\bmenores?\s+(?:a|de|que)\s+(?:s\/\.?\s*)?\d|\bmayores?\s+(?:a|de|que)\s+(?:s\/\.?\s*)?\d|^(modo discreto|mostrar|mostrar montos)$|\bde\s+\w+\s+con\s+(?:la\s+)?\w+\s+en\s+pdf\b|\ben\s+pdf\b|^tope\s+(?:de\s+)?[a-z ]+\s+\d|^tengo\s+(?:una?|unos?)\s+.+\s+de\s+(?:s\/\.?\s*)?\d/;
export function isConfigPhrase(text: string): boolean {
  return CONFIG_RE.test(norm(text).replace(/[¿?¡!]/g, '').trim());
}

/** Verbos de pedido o ajuste al inicio ("cambia", "simula", "recuérdame"…) o frases de saldo: llevan número, pero no son gasto */
export const NO_GASTO_RE = /^(?:(?:pon(?:le|me)?|crea|crear|dame|sube|baja)\b(?!\s+(?:un\s+|el\s+)?(?:gasto|\d))|(?:cambia|cambiar|ajusta|corrige|modifica|actualiza|simula|simular|recuerdame|avisame|configura|activa|desactiva|reduce|aumenta|elimina|borra|quita|mi saldo|el saldo|saldo|meta|aporte|debo|me deben?|muestrame|dime|calcula|proyecta)\b)/;

function parseByRulesInner(input: string): Understanding {
  const text = numerosEnLetras(norm(input).replace(/[¿?¡!]/g, '').replace(/\.$/, '').trim());
  const u = (partial: Partial<Understanding>): Understanding => ({ intent: 'otro', items: [], source: 'reglas', ...partial });
  if (!text) return u({ intent: 'otro' });

  // comandos y consultas
  for (const [re, kind] of COMMANDS) if (re.test(text)) return u({ intent: 'consulta', query: { kind } });
  if (text.startsWith('/') && !/^\/(borrar|eliminar|deshacer)$/.test(text)) return u({ intent: 'ayuda' });
  // frases de configuración con número: nunca son un gasto
  if (isConfigPhrase(text)) return u({ intent: 'otro' });

  // deshacer
  if (/^(deshacer|deshace|undo|borra(?:r|lo)? (?:el |lo )?ultimo|elimina(?:r|lo)? (?:el |lo )?ultimo|cancela(?:r|lo)? (?:el |lo )?ultimo|borra eso|no era un gasto|eso no era un gasto|no fue un gasto|borralo|eliminalo|quitalo|cancelalo|borrar|eliminar|(?:borra|elimina|quita|cancela|deshaz)(?:r|me)? (?:el |la |mi )?ultim[oa] (?:gasto|movimiento|registro|ingreso|compra|transferencia|cosa))$/.test(text.replace(/^\//, ''))) return u({ intent: 'deshacer' });

  // confirmar / rechazar
  if (/^(si|sii+|ok|oka|dale|confirmo|confirmar|listo|ya|yes|correcto|exacto|asi es|va|de una|si los \d+|si todos|si el mismo|es el mismo)$/.test(text)) return u({ intent: 'confirmar', confirm: 'si' });
  if (/^(no|nop|nope|cancelar|cancela|despues|luego|mas tarde|ahora no|no es|es otro)$/.test(text)) return u({ intent: 'confirmar', confirm: 'no' });

  // correcciones
  let m = text.match(/^(?:corrige|cambia|pon)(?:r|le|lo)?\s+(?:el\s+)?(?:ultimo|eso|monto)(?:\s+(?:gasto|movimiento))?\s+(?:a|en|por)\s+(?:s\/\.?\s*)?([\d.,]+)(?:\s*soles)?$/) ?? text.match(/^(?:no|nop)[, ]+\s*(?:eran?|fue(?:ron)?|es|son|era de|fue de)\s+(?:s\/\.?\s*)?([\d.,]+)(?:\s*soles)?$/);
  if (m) return u({ intent: 'corregir', correction: { field: 'amount', value: String(parseAmount(m[1]) ?? m[1]) } });
  m = text.match(/^(?:era|fue|es)\s+(?:de\s+)?(ayer|anteayer|antier|hoy|hace \d+ dias?|(?:el )?(?:lunes|martes|miercoles|jueves|viernes|sabado|domingo)|\d{1,2}\/\d{1,2}(?:\/\d{2,4})?)$/);
  if (m) return u({ intent: 'corregir', correction: { field: 'date', value: m[1].replace(/^el /, '').replace('antier', 'anteayer') } });
  m = text.match(/^cambia(?:r|lo|le)?\s+(?:el|la|los|las)?\s*(.+?)\s+a\s+(?:s\/\.?\s*)?([\d.,]+)(?:\s*soles)?$/);
  if (m) return u({ intent: 'corregir', correction: { field: 'amount', value: String(parseAmount(m[2]) ?? m[2]), target: cleanWords(m[1]) || null } });
  m = text.match(/^(?:(?:no|nop)[, ]+)?(?:eso\s+)?(?:era|fue|es|pon(?:lo)?|cambia(?:lo)?(?: a)?|paga(?:do)?)\s+(?:con|de|en|a)\s+(?:la\s+|el\s+|mi\s+)?([a-z ]+)$/);
  if (m && new RegExp(`^${ACCOUNT_WORDS}$`).test(m[1].trim())) return u({ intent: 'corregir', correction: { field: 'account', value: m[1].trim() } });
  m = text.match(/^(?:(?:no|nop)[, ]+)?(?:eso\s+)?(?:era|fue|es|ponlo en|pon en|categoria|cambia(?:lo)? a|mejor)\s+(?:de\s+|en\s+)?([a-z› >]+)$/);
  if (m && !AMOUNT_RE.test(m[1])) return u({ intent: 'corregir', correction: { field: 'category', value: m[1].trim() } });
  m = text.match(/^(?:no[, ]+)?(?:era|fue|es)\s+(?:un\s+|una\s+)?(.+?)\s+(?:de|por)\s+(?:s\/\.?\s*)?([\d.,]+)$/);
  if (m) return u({ intent: 'corregir', correction: { field: 'amount', value: String(parseAmount(m[2]) ?? m[2]), target: cleanWords(m[1]) || null } });

  // transferencia / ahorro / pago de tarjeta / cajero / yapeé a alguien
  m = text.match(/^(?:saque|retire)\s+(?:s\/\.?\s*)?([\d.,]+)(?:\s*soles)?(?:\s+(?:del|en el|en|de la|de)\s+(?:cajero|atm|banco|agente)(?:\s+(?:del?\s+)?(\w+))?)?$/);
  if (m) return u({ intent: 'registrar', items: [{ type: 'transferencia', amount: parseAmount(m[1]), currency: 'PEN', merchant: 'Retiro de cajero', to_account_hint: 'efectivo', account_hint: m[2] ?? 'debito' }] });
  // "saqué 200 de mi ahorro" · "retiré 200 de mis ahorros a yape": sale del ahorro y llega a la cuenta que dijo, o a la principal
  m = text.match(/^(?:saque|retire|agarre|tome|use)\s+(?:s\/\.?\s*)?([\d.,]+)(?:\s*soles)?\s+(?:de|del|desde)\s+(?:mis?\s+|el\s+|la\s+|los\s+)?(?:cuenta\s+(?:de\s+)?)?ahorros?(?:\s+(?:a|al|para)\s+(?:la\s+|el\s+|mi\s+)?(.+))?$/);
  if (m) return u({ intent: 'registrar', items: [{ type: 'transferencia', amount: parseAmount(m[1]), currency: 'PEN', merchant: null, to_account_hint: m[2]?.trim() ?? 'principal', account_hint: 'ahorro' }] });
  // "pasé 100 de efectivo a yape" · "transferí 300 de sueldo a bcp": las dos puntas son cuentas
  m = text.match(/^(?:pase|transferi|movi|mande)\s+(?:s\/\.?\s*)?([\d.,]+)(?:\s*soles)?\s+(?:de|del|desde)\s+(?:la\s+|el\s+|mi\s+)?(?:cuenta\s+)?(.+?)\s+(?:a|al|para)\s+(?:la\s+|el\s+|mi\s+)?(.+)$/);
  if (m) return u({ intent: 'registrar', items: [{ type: 'transferencia', amount: parseAmount(m[1]), currency: 'PEN', merchant: null, to_account_hint: m[3].trim(), account_hint: m[2].trim() }] });
  m = text.match(/^(?:le\s+)?(pase|transferi|movi|mande|guarde|ahorre|puse|deposite|meti|yapee|plinee|yapie|plinie|envie)\s+(?:s\/\.?\s*)?([\d.,]+)(?:\s*soles)?\s+(?:a|al|para|en)\s+(.+)$/);
  if (m) {
    const verb = m[1];
    const dest = m[3].trim();
    const viaWallet = /^yap|^plin/.test(verb) ? (verb.startsWith('yap') ? 'yape' : 'plin') : null;
    const person = /^(mi |la |el |los |las |un |una |don |dona |sr |sra |tio |tia )|^(mama|papa|herman[oa]|ti[oa]|amig[oa]|novi[oa]|espos[oa]|abuel[oa]|prim[oa]|suegr[oa]|cunad[oa]|sobrin[oa]|hij[oa]|jefe|jefa|vecin[oa])\b/.test(dest);
    const cleanDest = dest.replace(/^(la |el |mi )/, '');
    return u({ intent: 'registrar', items: [{ type: 'transferencia', amount: parseAmount(m[2]), currency: 'PEN', merchant: person || viaWallet ? titleCase(cleanWords(dest) || dest) : null, to_account_hint: cleanDest, account_hint: viaWallet, looks_like_person: person || null }] });
  }
  m = text.match(/^(?:pague|pago de)\s+(?:la\s+|mi\s+)?tarjeta(?:\s+(\w+))?\s+(?:s\/\.?\s*)?([\d.,]+)(?:\s*soles)?$/) ?? text.match(/^(?:pague|pago de)\s+(?:s\/\.?\s*)?([\d.,]+)(?:\s*soles)?\s+(?:de|a)\s+(?:la\s+|mi\s+)?tarjeta(?:\s+(\w+))?$/);
  if (m) {
    const amountStr = /^\d/.test(m[1] ?? '') ? m[1] : m[2];
    const which = /^\d/.test(m[1] ?? '') ? m[2] : m[1];
    return u({ intent: 'registrar', items: [{ type: 'transferencia', amount: parseAmount(amountStr), currency: 'PEN', merchant: 'Pago de tarjeta', to_account_hint: which ? `tarjeta ${which}` : 'tarjeta', account_hint: null }] });
  }
  // "pagué 1000 de la black" · "pagué 1000 a la black con el bcp" · "pago black 1000": el nombre es una tarjeta de crédito del usuario (R7.2)
  if (userCreditAlts.length) {
    const cards = userCreditAlts.join('|');
    m = text.match(new RegExp(`^(?:pague|pago|abone|amortice)\\s+(?:s\\/\\.?\\s*)?([\\d.,]+)(?:\\s*soles)?\\s+(?:de|a|en)\\s+(?:la\\s+|mi\\s+|el\\s+)?(?:tarjeta\\s+)?(${cards})(?:\\s+(?:con|desde)\\s+(?:la\\s+|el\\s+|mi\\s+)?(.+))?$`))
      ?? (() => { const x = text.match(new RegExp(`^(?:pague|pago|abone)\\s+(?:la\\s+|mi\\s+|el\\s+)?(?:tarjeta\\s+)?(${cards})\\s+(?:s\\/\\.?\\s*)?([\\d.,]+)(?:\\s*soles)?(?:\\s+(?:con|desde)\\s+(?:la\\s+|el\\s+|mi\\s+)?(.+))?$`)); return x ? [x[0], x[2], x[1], x[3]] as unknown as RegExpMatchArray : null; })();
    if (m) return u({ intent: 'registrar', items: [{ type: 'transferencia', amount: parseAmount(m[1]), currency: 'PEN', merchant: 'Pago de tarjeta', to_account_hint: `tarjeta ${m[2]}`, account_hint: m[3] ?? null }] });
  }

  // ingreso
  m = text.match(/^(me pagaron|me depositaron|me devolvieron|me reembolsaron|me extornaron|me cayo|me llego|me transfirieron|me regalaron|me mandaron|cobre|recibi|ingreso de|ingreso|entro|me dieron|gane|vendi)\s+(?:s\/\.?\s*)?([\d.,]+)(?:\s*soles)?\s*(?:del|de la|de mi|de|por|en una|en un|en)?\b\s*(.*)$/)
    // "vendí mi bici en 300"
    ?? (() => { const x = text.match(/^(vendi)\s+(?:mi\s+|mis\s+|el\s+|la\s+|un\s+|una\s+)?(.+?)\s+(?:en|a|por)\s+(?:s\/\.?\s*)?([\d.,]+)(?:\s*soles)?$/); return x ? [x[0], x[1], x[3], `venta ${x[2]}`] as unknown as RegExpMatchArray : null; })()
    ?? text.match(/^(?:s\/\.?\s*)?([\d.,]+)(?:\s*soles)?\s+(?:de\s+)?(sueldo|freelance|venta|ventas|quincena|gratificacion|grati|cts|bono|alquiler cobrado|renta)$/)
    ?? text.match(/^(sueldo|quincena|gratificacion|grati|cts|bono|freelance|venta)\s+(?:de\s+)?(?:s\/\.?\s*)?([\d.,]+)(?:\s*soles)?$/);
  if (m) {
    const groups = m.slice(1).filter((g) => g !== undefined);
    const amountStr = groups.find((g) => /^[\d.,]+$/.test(g))!;
    const verb = groups.length === 3 ? groups[0] : '';
    const rest = groups.filter((g) => g !== amountStr && g !== verb).join(' ');
    const { rest: r2, hint } = extractAccount(rest ?? '');
    const desc = cleanWords(r2);
    // sin descripción: "me devolvieron / reembolsaron / extornaron / pagaron / depositaron N" es un reintegro, no un sueldo
    const hintCat = desc ? (/sueldo|quincena|salario|planilla/.test(desc) ? 'Sueldo' : /devolv|reembols|extorn/.test(verb) ? 'Reintegros' : verb === 'me regalaron' ? 'Aportes de otros' : desc) : /devolv|reembols|extorn|pagaron|depositaron/.test(verb) ? 'Reintegros' : verb === 'me regalaron' ? 'Aportes de otros' : 'Sueldo';
    const name = desc ? titleCase(desc) : hintCat === 'Reintegros' ? 'Devolución' : 'Ingreso';
    return u({ intent: 'registrar', items: [{ type: 'ingreso', amount: parseAmount(amountStr), currency: 'PEN', merchant: name, category_hint: hintCat, account_hint: hint }] });
  }

  // "Pablito me devolvió 20" · "mi mamá me dio 100": entra plata, no es un gasto
  m = text.match(/^(.{2,30}?)\s+me\s+(pago|devolvio|dio|deposito|yapeo|plineo|transfirio|paso|mando|regalo|reembolso)\s+(?:s\/\.?\s*)?([\d.,]+)(?:\s*soles)?(?:\s+(?:en|a|al|por|con)\s+(?:la\s+|el\s+|mi\s+)?(.+))?$/);
  if (m) return u({ intent: 'registrar', items: [{ type: 'ingreso', amount: parseAmount(m[3]), currency: 'PEN', merchant: titleCase(m[1].replace(/^(el|la|mi)\s+/, '')), category_hint: /pago|devolvio|reembolso/.test(m[2]) ? 'Reintegros' : m[2] === 'regalo' ? 'Aportes de otros' : 'Aportes de otros', account_hint: m[4] ?? (m[2] === 'yapeo' ? 'yape' : m[2] === 'plineo' ? 'plin' : null) }] });

  // ajustes o pedidos con un número que no son un gasto: mejor preguntar que anotar mal
  if (NO_GASTO_RE.test(text)) return u({ intent: 'otro' });

  // gastos (uno o varios)
  const hasAmount = AMOUNT_RE.test(text);
  const looksLikeExpense = hasAmount || /^(gaste|pague|compre|me costo|se fue|salio|me cobraron)\b/.test(text);
  if (looksLikeExpense) {
    // pista de cuenta/fecha compartida al final ("... con la tarjeta", "... ayer")
    const shared = extractAccount(text);
    const sharedDate = extractDate(shared.rest);
    const usd = USD_RE.test(text);
    const body = sharedDate.rest;
    const segments = splitSegments(body);
    const items = segments.map((seg) => expenseItem(seg, shared.hint, sharedDate.hint, usd));
    const valid = items.filter((i) => i.amount !== null || i.merchant);
    if (valid.length) return u({ intent: 'registrar', items: valid });
  }

  // texto suelto con una pregunta sobre dinero
  if (/cuanto (gast|llevo|voy)|como voy|resumen/.test(text)) return u({ intent: 'consulta', query: { kind: 'mes' } });
  return u({ intent: 'otro' });
}
