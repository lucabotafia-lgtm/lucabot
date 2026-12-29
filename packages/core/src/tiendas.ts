import { normalizeText } from './db/accounts.js';
/** Tiendas y locales conocidos: si alguien escribe "metro 50", Metro es a quién le pagó, no lo que compró. Misma lista que la migración 0054. */
const TIENDAS = /^(metro|tottus|plaza ?vea|wong|vivanda|makro|mass|tambo|oxxo|inkafarma|mifarma|farmacia inkafarma|saga|falabella|saga falabella|ripley|oechsle|promart|sodimac|zara|h&m|adidas|nike|miniso|coolbox|hiraoka|starbucks|juan valdez|kfc|bembos|mcdonalds|mc donalds|burger king|popeyes|papa johns|pizza hut|norkys|rokys|pardos|china wok|repsol|primax|cineplanet|cinemark|uvk|precio uno|aruma|tailoy|tai loy)$/;
export const esTienda = (name: string | null | undefined): boolean => TIENDAS.test(normalizeText(name ?? '').trim());
