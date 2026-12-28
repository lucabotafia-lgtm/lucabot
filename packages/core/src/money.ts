// Utilidades de dinero: todo en centavos (enteros)
import { home } from './moneda.js';

export function toCents(amount: number | string): number {
  const n = typeof amount === 'string' ? parseAmount(amount) : amount;
  if (n === null || !Number.isFinite(n)) throw new Error('Monto inválido');
  return Math.round(n * 100);
}

export function fromCents(cents: number): number {
  return cents / 100;
}

/** Interpreta "1,234.50", "1234,50", "12", "S/ 12.5", "s/. 1 200" → número en soles (o null) */
export function parseAmount(raw: string): number | null {
  let s = raw.trim().toLowerCase().replace(/s\/\.?/g, '').replace(/soles?|pen|\$|usd/g, '').trim();
  s = s.replace(/\s+/g, '');
  if (!/^\d+([.,]\d+)*$/.test(s)) return null;
  // separa miles de decimales
  const lastSep = Math.max(s.lastIndexOf('.'), s.lastIndexOf(','));
  if (lastSep === -1) return Number(s);
  const decimals = s.slice(lastSep + 1);
  const intRaw = s.slice(0, lastSep);
  const intPart = intRaw.replace(/[.,]/g, '');
  if (decimals.length === 3 && /^[1-9]\d{0,2}$/.test(intRaw)) {
    // "1.200" / "1,200": entero de 1 a 3 cifras sin cero inicial + 3 dígitos → miles
    return Number(intPart + decimals);
  }
  if (decimals.length === 3) return null; // "0.125" o "12.345" no son montos válidos para el bot
  return Number(`${intPart}.${decimals}`);
}

/** "S/. 1,234.50" · con compact=true quita los .00 → "S/. 25" */
export function formatMoney(cents: number, opts: { compact?: boolean; currency?: string } = {}): string {
  const currency = opts.currency ?? 'PEN';
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  const int = Math.floor(abs / 100);
  const dec = abs % 100;
  const intStr = int.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const prefix = currency === 'PEN' ? `${home().symbol} ` : currency === 'USD' ? 'US$ ' : `${currency} `;
  if (opts.compact && dec === 0) return `${sign}${prefix}${intStr}`;
  return `${sign}${prefix}${intStr}.${dec.toString().padStart(2, '0')}`;
}

/** Solo el número, sin prefijo: "1,234.50" o "25" con compact */
export function formatNumber(cents: number, compact = true): string {
  return formatMoney(cents, { compact }).replace(/^(-?)\D+/, '$1');
}

export function pct(part: number, total: number): number {
  if (total <= 0) return part > 0 ? 100 : 0;
  return Math.round((part / total) * 100);
}
