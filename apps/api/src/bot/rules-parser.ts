// Parser de respaldo por reglas (español peruano). Funciona sin Gemini y como red cuando Gemini falla.
import { parseAmount } from '@lucabot/core';
import type { Item, QueryKind, Understanding } from './understanding.js';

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
  [/^\/?(menu|menú|opciones|start|inicio)$/, 'menu'],
  [/^\/?(web|link|enlace|entrar|pagina|dashboard)$/, 'web'],
  [/^\/?(ayuda|help|hola|holi|buenas|buenos dias|buenas tardes|buenas noches|hi|hey|que haces|que puedes hacer)$/, 'ayuda']
];

const ACCOUNT_WORDS = '(tarjeta(?: de credito)?(?: (?:black|bbva|bcp|interbank|scotiabank|platinum|oro|visa|mastercard))?|yape|plin|efectivo|cash|credito|debito|bcp|bbva|interbank|scotiabank|black|ahorro|ahorros|billetera|tunki)';
const ACCOUNT_RE = new RegExp(`\\b(?:con|en|desde|por|de)\\s+(?:la\\s+|el\\s+|mi\\s+)?${ACCOUNT_WORDS}\\b`, 'g');
const DATE_RE = /\b(ayer|anteayer|antier|hoy|hace \d+ dias?|el (lunes|martes|miercoles|jueves|viernes|sabado|domingo)|\d{1,2}\/\d{1,2}(?:\/\d{2,4})?)\b/;
const AMOUNT_RE = /(?:s\/\.?\s*)?(\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?)(?:\s*(?:soles|sol|lucas|pe))?/;
const FILLER = new Set(['gaste', 'pague', 'compre', 'me', 'gasto', 'gastos', 'pago', 'un', 'una', 'unos', 'unas', 'el', 'la', 'los', 'las', 'en', 'de', 'del', 'por', 'para', 'a', 'al', 'soles', 'sol', 'lucas', 'pe', 's/', 'fue', 'fueron', 'hoy', 'con', 'y', 'tambien', 'mas', 'otro', 'otra', 'registra', 'anota', 'apunta', 'agrega']);

function cleanWords(s: string): string {
  return s.split(' ').filter((w) => w && !FILLER.has(w)).join(' ').replace(/^[\s,.;:-]+|[\s,.;:-]+$/g, '');
}

const ACCENTS: Record<string, string> = { cafe: 'café', menu: 'menú', peluqueria: 'peluquería', panaderia: 'panadería', farmacia: 'farmacia', taxi: 'taxi', desayuno: 'desayuno', telefono: 'teléfono', gasolina: 'gasolina', medico: 'médico', cine: 'cine', futbol: 'fútbol', lavanderia: 'lavandería', electricidad: 'electricidad', grifo: 'grifo', sanguche: 'sánguche', jugo: 'jugo', helado: 'helado', cancha: 'cancha', gym: 'gym' };

function titleCase(s: string): string {
  if (!s) return s;
  const small = new Set(['de', 'la', 'el', 'del', 'y', 'los', 'las', 'en', 'a']);
  const words = s.split(' ').map((w) => ACCENTS[w] ?? w).map((w, i) => (i > 0 && small.has(w) ? w : w.charAt(0).toUpperCase() + w.slice(1)));
  return words.join(' ');
}

function extractAccount(s: string): { rest: string; hint: string | null } {
  let hint: string | null = null;
  const rest = s.replace(ACCOUNT_RE, (_m, acc: string) => { hint = hint ?? acc; return ' '; });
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
  const parts = s.split(/\s*(?:,|;|\s+y\s+|\s+\+\s+|\s+mas\s+)\s*/).map((p) => p.trim()).filter(Boolean);
  const withAmount = parts.filter((p) => AMOUNT_RE.test(p));
  if (withAmount.length >= 2) return parts.filter((p) => AMOUNT_RE.test(p));
  return [s];
}

function expenseItem(segment: string, sharedAccount: string | null, sharedDate: string | null): Item {
  let s = segment;
  const acc = extractAccount(s); s = acc.rest;
  const dt = extractDate(s); s = dt.rest;
  const inst = extractInstallments(s); s = inst.rest;
  const am = extractAmount(s); s = am.rest;
  const merchant = cleanWords(s);
  return {
    type: 'gasto', amount: am.amount, currency: 'PEN',
    merchant: merchant ? titleCase(merchant) : null,
    account_hint: acc.hint ?? sharedAccount,
    date_hint: dt.hint ?? sharedDate,
    installments: inst.n
  };
}

export function parseByRules(input: string): Understanding {
  const text = norm(input).replace(/[¿?¡!]/g, '').replace(/\.$/, '').trim();
  const u = (partial: Partial<Understanding>): Understanding => ({ intent: 'otro', items: [], source: 'reglas', ...partial });
  if (!text) return u({ intent: 'otro' });

  // comandos y consultas
  for (const [re, kind] of COMMANDS) if (re.test(text)) return u({ intent: 'consulta', query: { kind } });
  if (text.startsWith('/')) return u({ intent: 'ayuda' });

  // deshacer
  if (/^(deshacer|deshace|undo|borra(?:r|lo)? (?:el |lo )?ultimo|elimina(?:r|lo)? (?:el |lo )?ultimo|cancela(?:r|lo)? (?:el |lo )?ultimo|borra eso|borralo|eliminalo|quitalo|cancelalo|borrar|eliminar)$/.test(text)) return u({ intent: 'deshacer' });

  // confirmar / rechazar
  if (/^(si|sii+|ok|oka|dale|confirmo|confirmar|listo|ya|yes|correcto|exacto|asi es|va|de una|si los \d+|si todos|si el mismo|es el mismo)$/.test(text)) return u({ intent: 'confirmar', confirm: 'si' });
  if (/^(no|nop|nope|cancelar|cancela|despues|luego|mas tarde|ahora no|no es|es otro)$/.test(text)) return u({ intent: 'confirmar', confirm: 'no' });

  // correcciones
  let m = text.match(/^(?:no|nop)[, ]+\s*(?:eran?|fue(?:ron)?|es|son|era de|fue de)\s+(?:s\/\.?\s*)?([\d.,]+)(?:\s*soles)?$/);
  if (m) return u({ intent: 'corregir', correction: { field: 'amount', value: String(parseAmount(m[1]) ?? m[1]) } });
  m = text.match(/^(?:era|fue|es)\s+(?:de\s+)?(ayer|anteayer|antier|hoy|hace \d+ dias?|(?:el )?(?:lunes|martes|miercoles|jueves|viernes|sabado|domingo)|\d{1,2}\/\d{1,2}(?:\/\d{2,4})?)$/);
  if (m) return u({ intent: 'corregir', correction: { field: 'date', value: m[1].replace(/^el /, '').replace('antier', 'anteayer') } });
  m = text.match(/^cambia(?:r|lo|le)?\s+(?:el|la|los|las)?\s*(.+?)\s+a\s+(?:s\/\.?\s*)?([\d.,]+)(?:\s*soles)?$/);
  if (m) return u({ intent: 'corregir', correction: { field: 'amount', value: String(parseAmount(m[2]) ?? m[2]), target: cleanWords(m[1]) || null } });
  m = text.match(/^(?:era|fue|es|pon(?:lo)?|cambia(?:lo)?(?: a)?|paga(?:do)?)\s+(?:con|de|en|a)\s+(?:la\s+|el\s+|mi\s+)?([a-z ]+)$/);
  if (m && new RegExp(`^${ACCOUNT_WORDS}$`).test(m[1].trim())) return u({ intent: 'corregir', correction: { field: 'account', value: m[1].trim() } });
  m = text.match(/^(?:era|fue|es|ponlo en|pon en|categoria|cambia(?:lo)? a|mejor)\s+(?:de\s+|en\s+)?([a-z› >]+)$/);
  if (m && !AMOUNT_RE.test(m[1])) return u({ intent: 'corregir', correction: { field: 'category', value: m[1].trim() } });
  m = text.match(/^(?:no[, ]+)?(?:era|fue|es)\s+(?:un\s+|una\s+)?(.+?)\s+(?:de|por)\s+(?:s\/\.?\s*)?([\d.,]+)$/);
  if (m) return u({ intent: 'corregir', correction: { field: 'amount', value: String(parseAmount(m[2]) ?? m[2]), target: cleanWords(m[1]) || null } });

  // transferencia / ahorro / pago de tarjeta
  m = text.match(/^(?:pase|transferi|movi|mande|guarde|ahorre|puse|deposite|meti)\s+(?:s\/\.?\s*)?([\d.,]+)(?:\s*soles)?\s+(?:a|al|para|en)\s+(?:la\s+|el\s+|mi\s+)?(.+)$/);
  if (m) return u({ intent: 'registrar', items: [{ type: 'transferencia', amount: parseAmount(m[1]), currency: 'PEN', merchant: null, to_account_hint: m[2].trim(), account_hint: null }] });
  m = text.match(/^(?:pague|pago de)\s+(?:la\s+|mi\s+)?tarjeta(?:\s+(\w+))?\s+(?:s\/\.?\s*)?([\d.,]+)(?:\s*soles)?$/) ?? text.match(/^(?:pague|pago de)\s+(?:s\/\.?\s*)?([\d.,]+)(?:\s*soles)?\s+(?:de|a)\s+(?:la\s+|mi\s+)?tarjeta(?:\s+(\w+))?$/);
  if (m) {
    const amountStr = /^\d/.test(m[1] ?? '') ? m[1] : m[2];
    const which = /^\d/.test(m[1] ?? '') ? m[2] : m[1];
    return u({ intent: 'registrar', items: [{ type: 'transferencia', amount: parseAmount(amountStr), currency: 'PEN', merchant: 'Pago de tarjeta', to_account_hint: which ? `tarjeta ${which}` : 'tarjeta', account_hint: null }] });
  }

  // ingreso
  m = text.match(/^(?:me pagaron|me depositaron|me cayo|me llego|me transfirieron|cobre|recibi|ingreso de|ingreso|entro|me dieron|gane|vendi)\s+(?:s\/\.?\s*)?([\d.,]+)(?:\s*soles)?\s*(?:de|por|del|de la|de mi)?\s*(.*)$/)
    ?? text.match(/^(?:s\/\.?\s*)?([\d.,]+)(?:\s*soles)?\s+(?:de\s+)?(sueldo|freelance|venta|ventas|quincena|gratificacion|grati|cts|bono|alquiler cobrado|renta)$/)
    ?? text.match(/^(sueldo|quincena|gratificacion|grati|cts|bono|freelance|venta)\s+(?:de\s+)?(?:s\/\.?\s*)?([\d.,]+)(?:\s*soles)?$/);
  if (m) {
    const amountStr = /^[\d.,]+$/.test(m[1]) ? m[1] : m[2];
    const rest = /^[\d.,]+$/.test(m[1]) ? m[2] : m[1];
    const { rest: r2, hint } = extractAccount(rest ?? '');
    const desc = cleanWords(r2);
    return u({ intent: 'registrar', items: [{ type: 'ingreso', amount: parseAmount(amountStr), currency: 'PEN', merchant: desc ? titleCase(desc) : 'Ingreso', category_hint: desc || 'Sueldo', account_hint: hint }] });
  }

  // gastos (uno o varios)
  const hasAmount = AMOUNT_RE.test(text);
  const looksLikeExpense = hasAmount || /^(gaste|pague|compre|me costo|se fue|salio|me cobraron)\b/.test(text);
  if (looksLikeExpense) {
    // pista de cuenta/fecha compartida al final ("... con la tarjeta", "... ayer")
    const shared = extractAccount(text);
    const sharedDate = extractDate(shared.rest);
    const body = sharedDate.rest;
    const segments = splitSegments(body);
    const items = segments.map((seg) => expenseItem(seg, segments.length > 1 || !shared.rest.includes(seg) ? shared.hint : shared.hint, sharedDate.hint));
    const valid = items.filter((i) => i.amount !== null || items.length === 1);
    if (valid.length) return u({ intent: 'registrar', items: valid });
  }

  // texto suelto con una pregunta sobre dinero
  if (/cuanto|como voy|resumen|saldo|gaste/.test(text)) return u({ intent: 'consulta', query: { kind: 'mes' } });
  return u({ intent: 'otro' });
}
