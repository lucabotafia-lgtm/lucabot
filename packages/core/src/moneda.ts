// Moneda principal. El motor entero trabaja en "la moneda principal" (en la base se llama 'PEN' por historia); aquí vive la traducción:
//  · runHome(user, fn): dentro de fn, formatMoney, el cambio del dólar y el umbral de hormiga usan la moneda de esa persona
//  · entrada(): "café 50 pesos" / "$50" → "café 50 soles", que es lo que entienden el parser y las frases del bot
//  · salida(): "S/. 50" y "soles" escritos a mano en un texto → su símbolo y su nombre
import { AsyncLocalStorage } from 'node:async_hooks';

export interface Currency { code: string; symbol: string; name: string; plural: string; fx_usd: number; hormiga_cents: number; words: string }
/** fx_usd: referencia del 28/12/2026 (Banxico, TRM, Bloomberg Línea, BCP Paraguay); cada quien pone la suya en Configuración. */
export const CURRENCIES: Currency[] = [
  { code: 'PEN', symbol: 'S/.', name: 'Sol peruano', plural: 'soles', fx_usd: 3.75, hormiga_cents: 1500, words: 'soles|sol|pen' },
  { code: 'USD', symbol: 'US$', name: 'Dólar', plural: 'dólares', fx_usd: 1, hormiga_cents: 500, words: 'd[oó]lar(?:es)?|usd' },
  { code: 'MXN', symbol: '$', name: 'Peso mexicano', plural: 'pesos', fx_usd: 19.9, hormiga_cents: 8000, words: 'pesos?(?: mexicanos?)?|mxn' },
  { code: 'COP', symbol: '$', name: 'Peso colombiano', plural: 'pesos', fx_usd: 3400, hormiga_cents: 1500000, words: 'pesos?(?: colombianos?)?|cop' },
  { code: 'CLP', symbol: '$', name: 'Peso chileno', plural: 'pesos', fx_usd: 1018, hormiga_cents: 400000, words: 'pesos?(?: chilenos?)?|clp' },
  { code: 'ARS', symbol: '$', name: 'Peso argentino', plural: 'pesos', fx_usd: 1630, hormiga_cents: 650000, words: 'pesos?(?: argentinos?)?|ars' },
  { code: 'BOB', symbol: 'Bs', name: 'Boliviano', plural: 'bolivianos', fx_usd: 11.7, hormiga_cents: 4500, words: 'bolivianos?|bs|bob' },
  { code: 'PYG', symbol: '₲', name: 'Guaraní', plural: 'guaraníes', fx_usd: 6180, hormiga_cents: 2500000, words: 'guaran[ií](?:es)?|gs|pyg' },
  { code: 'EUR', symbol: '€', name: 'Euro', plural: 'euros', fx_usd: 0.94, hormiga_cents: 400, words: 'euros?|eur' }
];
export const currencyByCode = (code: string | null | undefined): Currency => CURRENCIES.find((c) => c.code === code) ?? CURRENCIES[0];

/** Según el número con el que escribe: moneda y zona horaria de arranque. Se cambian en Configuración. */
const BY_PREFIX: [string, string, string][] = [
  ['591', 'BOB', 'America/La_Paz'], ['593', 'USD', 'America/Guayaquil'], ['595', 'PYG', 'America/Asuncion'], ['503', 'USD', 'America/El_Salvador'], ['507', 'USD', 'America/Panama'],
  ['51', 'PEN', 'America/Lima'], ['52', 'MXN', 'America/Mexico_City'], ['54', 'ARS', 'America/Argentina/Buenos_Aires'], ['56', 'CLP', 'America/Santiago'], ['57', 'COP', 'America/Bogota'], ['34', 'EUR', 'Europe/Madrid']
];
export function localePorTelefono(phone: string): { currency: string; timezone: string } {
  const p = /^\+?\d{9,15}$/.test(phone) ? BY_PREFIX.find(([k]) => phone.replace(/^\+/, '').startsWith(k)) : undefined;
  return { currency: p?.[1] ?? 'PEN', timezone: p?.[2] ?? 'America/Lima' };
}

export interface HomeUser { currency?: string | null; fx_usd?: number | string | null }
interface Home extends Currency { fx: number }
const als = new AsyncLocalStorage<Home>();
const PEN: Home = { ...CURRENCIES[0], fx: CURRENCIES[0].fx_usd };
export function homeOf(u: HomeUser | null | undefined): Home {
  const c = currencyByCode(u?.currency);
  return { ...c, fx: c.code === 'USD' ? 1 : Number(u?.fx_usd) > 0 ? Number(u!.fx_usd) : c.fx_usd };
}
export const home = (): Home => als.getStore() ?? PEN;
export function runHome<T>(u: HomeUser | null | undefined, fn: () => T): T { return als.run(homeOf(u), fn); }

const esc = (s: string) => s.replace(/[$()*+.?[\\\]^{|}]/g, '\\$&');
/** Texto que escribe la persona → como si hablara en soles. En soles no toca nada. */
export function entrada(text: string, u: HomeUser): string {
  const h = homeOf(u);
  if (h.code === 'PEN') return text;
  let t = text;
  if (h.code === 'USD') t = t.replace(/(?:us)?\$\s*(?=\d)/gi, 's/ ');
  else t = t.replace(new RegExp(`(?<![a-z])${esc(h.symbol)}\\.?\\s*(?=\\d)`, 'gi'), 's/ ');
  // "25 mil", "25k": con pesos y guaraníes es lo normal
  t = t.replace(/(\d+(?:[.,]\d+)?)\s*(?:mil|k)\b/gi, (_, n: string) => String(Math.round(Number(n.replace(',', '.')) * 1000)));
  return t.replace(new RegExp(`(\\d)\\s*(?:de\\s+)?(?:${h.words})(?![a-záéíóúñ])`, 'gi'), '$1 soles');
}
/** Texto que sale (WhatsApp, avisos, consejos del API) → con su moneda. Los precios de los planes llevan espacio duro y no se tocan. */
export function salida(text: string, u: HomeUser): string {
  const h = homeOf(u);
  if (h.code === 'PEN') return text;
  return text.replace(/S\/\.?(?!\u00a0)(?=[ )"']|\d|$)/g, h.symbol).replace(/(\d|\ben|\bson|\bmonto en)( )soles\b/g, `$1$2${h.plural}`);
}
