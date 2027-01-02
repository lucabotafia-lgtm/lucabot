// Plata de paso: lo que otra persona te manda para que pagues algo suyo. Entra y sale de tus cuentas, pero no es gasto ni ingreso.
import { parseAmount } from '@lucabot/core';
import { norm, numerosEnLetras } from './rules-parser.js';

export const PASO_RE = /\b(?:plata|dinero)\s+de\s+paso\b|\bes(?:ta)?\s+de\s+paso\b/;
const SIN_MONTO = /^(?:no[, ]+)?(?:eso\s+)?(?:(?:era|fue|es|ponlo como|cambialo a)\s+)?(?:plata|dinero)\s+de\s+paso$/;
const SALE = /\b(pague|pago|pase|yapee|plinee|transferi|mande|envie|salio|salieron|le di|devolvi|di|use)\b/;
const ENTRA = /\b(me|entro|entraron|recibi|llego|llegaron)\b/;
const CUENTA = /\b(?:a|en|con|por|desde|al|del)\s+(?:mi\s+|la\s+|el\s+)?(yape|plin|bcp|bbva|interbank|scotiabank|efectivo)\b/;

export interface Paso { kind: 'registrar' | 'corregir' | 'consulta'; dir: 'entra' | 'sale'; amount: number | null; person: string | null; desc: string | null; account: string | null }

const capital = (s: string) => s.replace(/(^|\s)([a-zñ])/g, (_, a: string, b: string) => a + b.toUpperCase());

/** null si el mensaje no habla de plata de paso */
export function parsePaso(input: string): Paso | null {
  const t = numerosEnLetras(norm(input).replace(/[¿?¡!]/g, '').replace(/[.,]+$/, '').trim());
  if (!PASO_RE.test(t)) return null;
  const base = { person: null, desc: null, account: null };
  if (/^(?:cuanta|cuanto|tengo|que|ver|mi)\b/.test(t) && !/\d/.test(t)) return { kind: 'consulta', dir: 'entra', amount: null, ...base };
  if (SIN_MONTO.test(t)) return { kind: 'corregir', dir: 'entra', amount: null, ...base };
  const sin = t.replace(/[,;.]?\s*(?:(?:que|y)\s+)?(?:(?:es|era|fue|como|esta|de)\s+)?(?:plata|dinero)\s+de\s+paso\b[:,]?|[,;.]?\s*\bes(?:ta)?\s+de\s+paso\b/g, ' ').replace(/\s+/g, ' ').trim();
  const mm = sin.match(/(?:s\/\.?\s*)?(\d[\d.,]*)(?:\s*soles)?/);
  const amount = mm ? parseAmount(mm[1].replace(/[.,]+$/, '')) : null;
  if (!amount) return { kind: 'corregir', dir: 'entra', amount: null, ...base };
  const dir = ENTRA.test(sin) ? 'entra' : SALE.test(sin) || /^\S*\s*(?:a|para)\s/.test(sin.slice(mm!.index! + mm![0].length).trim() + ' ') ? 'sale' : 'entra';
  const account = sin.match(CUENTA)?.[1] ?? (/\byape(?:o|aron|e)\b/.test(sin) ? 'yape' : /\bpline(?:o|aron|e)\b/.test(sin) ? 'plin' : null);
  let person: string | null = null;
  const antes = sin.match(/^(?:mi\s+|el\s+|la\s+)?([a-zñ]+(?:\s[a-zñ]+)?)\s+me\s+/);
  if (antes) person = antes[1];
  else { const p = sin.replace(CUENTA, ' ').match(dir === 'entra' ? /\bde\s+(?:mi\s+)?([a-zñ]{3,})\b/ : /\b(?:a|de)\s+(?:mi\s+)?([a-zñ]{3,})$/); if (p && !/^(soles|paso|la|el)$/.test(p[1])) person = p[1]; }
  const para = sin.replace(CUENTA, ' ').match(/\bpara\s+(?:que\s+(?:le\s+)?)?(?:pagar?|pague|comprar|compre)?\s*(.{3,60})$/)?.[1] ?? (dir === 'sale' ? sin.replace(CUENTA, ' ').match(/(?:\d[\d.,]*(?:\s*soles)?\s+)(?:de|por|en)\s+(.{3,60})$/)?.[1] : undefined);
  const desc = para ? para.replace(/\s+/g, ' ').trim() : null;
  return { kind: 'registrar', dir, amount, person: person ? capital(person) : null, desc: desc ? desc.charAt(0).toUpperCase() + desc.slice(1) : null, account };
}
