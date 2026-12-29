// Categoría y cuenta de un item: reglas del usuario → palabras clave → sugerencia de Gemini → por clasificar
import { matchAccount, principalAccount, savingsAccount, type Account, type Category, type CategoryIndex, type Rule } from '@lucabot/core';
import { norm } from './rules-parser.js';
import type { Item } from './understanding.js';

// [patrón, etiqueta de categoría]
const KEYWORDS: [RegExp, string][] = [
  [/\brecargas?\b/, 'Servicios › Recargas'],
  [/\b(cuota del gym|cuota del gimnasio|gym|gimnasio|smart fit|bodytech)\b/, 'Suscripciones'],
  [/\b(uber|taxi|cabify|didi|indriver|beat|bus|combi|micro|metropolitano|metro de lima|tren|corredor|pasaje|pasajes|gasolina|grifo|primax|repsol|peaje|estacionamiento|parking|cochera|peru rail|moto)\b/, 'Transporte'],
  [/\b(cafe|cafes|starbucks|juan valdez|tostado|capuchino|cappuccino|latte|espresso|americano|frappe)\b/, 'Comida › Cafés'],
  [/\b(rappi|pedidosya|pedidos ya|didi food|delivery)\b/, 'Delivery'],
  [/\b(netflix|spotify|disney|hbo|max|prime video|amazon prime|youtube premium|apple music|icloud|google one|chatgpt|claude|crunchyroll|suscripcion|suscripciones|paramount|deezer|canva|office 365|microsoft 365|gym|gimnasio|smart fit)\b/, 'Suscripciones'],
  [/\b(metro|tottus|plaza vea|plazavea|wong|vivanda|makro|mass|supermercado|super|mercado|bodega|minimarket|tambo|oxxo|listo|minimarket|verduras|frutas|pollo|carne|pan|huevos|leche|arroz)\b/, 'Comida › Supermercado'],
  [/\b(almuerzo|almorzar|menu|almuerzos|lonche|desayuno|comida|menu del dia)\b/, 'Comida › Almuerzo trabajo'],
  [/\b(cena|cenar|chifa|polleria|pollo a la brasa|ceviche|cevicheria|sanguche|sandwich|hamburguesa|pizza|bembos|kfc|mcdonalds|mc donalds|burger king|popeyes|papa johns|dominos|tanta|pardos|norkys|rokys|la lucha)\b/, 'Comida › Restaurantes'],
  [/\b(restaurante|restaurant|cumpleanos en|salida a comer|brunch|parrilla|sushi|makis|nikkei|comida con)\b/, 'Comida › Restaurantes'],
  [/\b(antojo|antojos|helado|heladeria|chocolate|galleta|galletas|gaseosa|coca cola|inca kola|snack|snacks|dulce|dulces|golosinas|chicle|caramelo|donut|donas|churro|churros|cupcake|pastel|torta|keke)\b/, 'Comida › Antojos'],
  [/\b(alquiler|renta|arriendo|departamento|hipoteca|mantenimiento del edificio|condominio)\b/, 'Vivienda'],
  [/\b(luz|agua|gas|internet|telefono|celular|plan|recibo|movistar|claro|entel|bitel|sedapal|luz del sur|enel|pluz|calidda|cable|wifi|recarga)\b/, 'Servicios'],
  [/\b(farmacia|inkafarma|mifarma|boticas|botica|medicina|medicinas|pastillas|doctor|doctora|medico|medica|clinica|consulta|dentista|odontologo|lentes|optica|seguro|eps|laboratorio|analisis|vitaminas)\b/, 'Salud'],
  [/\b(curso|cursos|universidad|instituto|colegio|matricula|pension|libro|libros|udemy|coursera|platzi|clase|clases|maestria|diplomado|certificacion|examen|ingles)\b/, 'Educación'],
  [/\b(cine|cineplanet|cinemark|uvk|concierto|entrada|entradas|teatro|juego|juegos|steam|playstation|ps5|xbox|nintendo|bowling|karaoke|museo|parque|evento|partido|teleticket|joinnus)\b/, 'Entretenimiento'],
  [/\b(bar|bares|cerveza|cervezas|chela|chelas|trago|tragos|pisco|vino|discoteca|disco|tono|salida|salidas|juerga|birra|chupeta|previa|cumple|cumpleanos|fiesta|antro|pub|wiski|whisky|ron|vodka|gin|coctel|cocteles)\b/, 'Salidas'],
  [/\b(ropa|polo|polos|pantalon|pantalones|jean|jeans|zapatillas|zapatos|zapato|camisa|camisas|vestido|falda|casaca|chompa|medias|ropa interior|calzado|zara|h&m|hym|saga|falabella|ripley|oechsle|adidas|nike|puma|forever 21|shein|gorra|lentes de sol)\b/, 'Ropa'],
  [/\b(laptop|computadora|pc|celular nuevo|iphone|samsung|audifonos|auriculares|cargador|cable usb|mouse|teclado|monitor|tablet|ipad|smartwatch|apple watch|tecnologia|gadget|software|app|licencia|dominio|hosting|servidor|vercel|render|supabase|openai|aws)\b/, 'Tecnología'],
  [/\b(regalo|regalos|detalle|flores|rosas|ramo|obsequio|sorpresa|cumple de|san valentin|dia de la madre|navidad|aguinaldo|propina|donacion|colecta)\b/, 'Regalos'],
  [/\b(barberia|barbero|peluqueria|corte de pelo|corte|cabello|salon|spa|manicure|pedicure|unas|cejas|depilacion|crema|shampoo|perfume|desodorante|jabon|maquillaje|skincare|cuidado personal|afeitar|gillette|masaje)\b/, 'Cuidado personal'],
  [/\b(perro|perra|gato|gata|mascota|mascotas|veterinario|veterinaria|comida de perro|comida de gato|arena|croquetas|petshop|pet shop|vacuna del)\b/, 'Mascotas'],
  [/\b(cuota|cuotas|prestamo|deuda|interes|intereses|letra|letras|credito vehicular|rayban|cuota del|pago del prestamo)\b/, 'Cuotas y deudas'],
  [/\b(propina|vuelto|cigarro|cigarros|chicles|agua mineral|agua chica|caramelos)\b/, 'Hormiga']
];

const INCOME_KEYWORDS: [RegExp, string][] = [
  [/\b(sueldo|salario|quincena|pago del trabajo|planilla|haberes)\b/, 'Sueldo'],
  [/\b(gratificacion|grati|cts|bono|utilidades|vacaciones|liquidacion|escolaridad)\b/, 'Beneficios laborales'],
  [/\b(venta|ventas|vendi|negocio|tienda|cliente)\b/, 'Negocio o ventas'],
  [/\b(freelance|clase|clases|asesoria|consultoria|proyecto|servicio|honorarios|recibo por honorarios|rxh)\b/, 'Servicios (freelance, clases)'],
  [/\b(alquiler|renta|arriendo|inquilino)\b/, 'Rentas'],
  [/\b(dividendo|dividendos|intereses|inversion|bolsa|cripto|fondo)\b/, 'Inversiones'],
  [/\b(me regalaron|regalo|aporte|mi mama|mi papa|mis papas|familia)\b/, 'Aportes de otros'],
  [/\b(prestamo que (le |les )?(hice|di|preste)|me devolvi(o|eron) (el |la |mi )?(prestamo|plata)|prestamo recuperado|me pago lo que (le )?preste|lo que (le )?preste|me pago|me pagaron lo que)\b/, 'Préstamo recuperado'],
  [/\b(reintegro|devolucion|devolvieron|reembolso|me devolvieron|extorno)\b/, 'Reintegros'],
  [/\b(prestamo|me prestaron|me presto|credito|desembolso)\b/, 'Deuda contraída']
];

/** Una foto con un solo movimiento: el texto que la acompaña decide la categoría y queda como nota */
export function withCaption(items: Item[], caption?: string | null): Item[] {
  const c = caption?.trim().slice(0, 200);
  if (!c || items.length !== 1) return items;
  const it = items[0];
  const note = it.note && norm(it.note).includes(norm(c)) ? it.note : [c, it.note].filter(Boolean).join(' · ');
  return [{ ...it, caption: c, note }];
}

export interface CategorizeResult { category: Category | null; via: 'regla' | 'palabras' | 'gemini' | 'ninguna'; rule?: Rule }

export function categorize(item: Item, idx: CategoryIndex, rules: Rule[]): CategorizeResult {
  const kind = item.type === 'ingreso' ? 'ingreso' : 'gasto';
  const text = norm(`${item.merchant ?? ''} ${item.note ?? ''}`);
  // 0) lo que el usuario escribió junto a la foto manda sobre el comercio: Metro + "Regalo mamá" → Regalos
  if (item.caption) {
    const cap = norm(item.caption);
    const rule = rules.find((r) => r.match_kind === 'texto' && norm(r.match_value) && cap.includes(norm(r.match_value)) && idx.get(r.category_id)?.kind === kind);
    if (rule) return { category: idx.get(rule.category_id)!, via: 'regla', rule };
    const named = cap.trim().length >= 3 ? idx.byName(cap.replace(/[›>/]/g, ' ').trim(), kind) : null;
    if (named) return { category: named, via: 'palabras' };
    if (kind === 'gasto' && /\b(regalo|regalos|obsequio)\b/.test(cap)) {
      const c = idx.byName('Regalos', kind);
      if (c) return { category: c, via: 'palabras' };
    }
    for (const [re, label] of kind === 'ingreso' ? INCOME_KEYWORDS : KEYWORDS) {
      const c = re.test(cap) ? idx.byName(label, kind) : null;
      if (c) return { category: c, via: 'palabras' };
    }
  }
  // 1) reglas del usuario
  for (const r of rules) {
    const c = idx.get(r.category_id);
    if (!c || c.kind !== kind) continue;
    if (r.match_kind === 'comercio' && text && norm(r.match_value) && (text.includes(norm(r.match_value)) || norm(r.match_value).includes(text))) return { category: c, via: 'regla', rule: r };
    if (r.match_kind === 'texto' && text.includes(norm(r.match_value))) return { category: c, via: 'regla', rule: r };
    if (r.match_kind === 'monto_menor' && item.amount !== null && item.amount < Number(r.match_value) && !text) return { category: c, via: 'regla', rule: r };
  }
  // 2) palabras clave
  const table = kind === 'ingreso' ? INCOME_KEYWORDS : KEYWORDS;
  if (text) {
    for (const [re, label] of table) {
      if (re.test(text)) {
        const c = idx.byName(label, kind);
        if (c) return { category: c, via: 'palabras' };
      }
    }
  }
  // 3) sugerencia de Gemini
  if (item.category_hint) {
    const c = idx.byName(item.category_hint, kind);
    if (c) return { category: c, via: 'gemini' };
  }
  if (kind === 'ingreso') return { category: (/sueldo/i.test(item.category_hint ?? '') ? null : item.category_hint ? idx.byName('Aportes de otros', 'ingreso') : null) ?? idx.byName('Sueldo', 'ingreso'), via: 'ninguna' };
  return { category: null, via: 'ninguna' };
}

export function pickAccount(item: Item, accounts: Account[]): Account | null {
  return matchAccount(accounts, item.account_hint) ?? principalAccount(accounts);
}

/** "de BBVA a BCP": a qué cuentas suyas corresponde cada punta (puede ser la misma: "de BBVA a BBVA"). null si alguna no es suya ("pasaje de Lima a Cusco"). */
function puntas(text: string, accounts: Account[]): { from: Account; to: Account } | null {
  const m = norm(text).replace(/[.!¡¿?]/g, '').match(/\b(?:de|del|desde)\s+(?:la\s+|el\s+|mi\s+)?(?:cuenta\s+(?:de\s+)?)?(.{2,30}?)\s+(?:a|al|para|hacia)\s+(?:la\s+|el\s+|mi\s+)?(?:cuenta\s+(?:de\s+)?)?(.{2,30})$/);
  if (!m) return null;
  const from = matchAccount(accounts, m[1]); const to = matchAccount(accounts, m[2]);
  return from && to ? { from, to } : null;
}
/** Las dos puntas son cuentas suyas y distintas */
export function dosCuentas(text: string, accounts: Account[]): { from: Account; to: Account } | null {
  const p = puntas(text, accounts); return p && p.from.id !== p.to.id ? p : null;
}

/** Punta leída del voucher ("Sueldo Ccecc 2185"): primero por sus 4 dígitos, luego por el banco. No adivina: null si no es suya. */
function puntaVoucher(hint: string | null | undefined, accounts: Account[]): Account | null {
  if (!hint) return null;
  const act = accounts.filter((a) => a.is_active);
  const d = hint.match(/\b(\d{4})\b/)?.[1];
  const porNum = d ? act.filter((a) => a.last4 === d || new RegExp(`\\b${d}\\b`).test(a.name)) : [];
  if (porNum.length === 1) return porNum[0];
  const h = norm(hint).replace(/\b\d{4}\b/g, ' ').replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim();
  const banco = d ? h.match(/\b(bbva|bcp|interbank|scotiabank)\b/)?.[1] : null; // "Plin 3498" en un voucher del BBVA es el apodo de una cuenta, no Plin
  return matchAccount(accounts, banco ?? h);
}

/**
 * Movimientos entre cuentas propias leídos de un voucher (hallazgos de Brandon, 28/12): manda lo que la persona escribió; si los dos lados
 * son del mismo banco, deciden los 4 dígitos. Si terminan siendo la misma cuenta, el bot lo dice y no anota nada (nunca cae en Ahorro).
 */
export function transferenciaPorTexto(items: Item[], text: string | null | undefined, accounts: Account[]): Item[] {
  if (items.length !== 1 || items[0].type === 'ingreso') return items;
  const it = items[0];
  const a = puntaVoucher(it.account_hint, accounts); const b = puntaVoucher(it.to_account_hint, accounts);
  const como = (from: Account, to: Account): Item[] => [{ ...it, type: 'transferencia', merchant: null, category_hint: null, account_hint: from.name, to_account_hint: to.name, looks_like_person: null, installments: null }];
  const d = text ? puntas(text, accounts) : null;
  if (d) return d.from.id === d.to.id && a && b && a.id !== b.id && a.bank === d.from.bank && b.bank === d.from.bank ? como(a, b) : como(d.from, d.to);
  // "transferencia a mi bcp" · "movimiento a yape": el origen es el del voucher
  const m = text ? norm(text).match(/^(?:movimiento|transferencia|traspaso|pase)\b.*?\b(?:a|al|para|hacia)\s+(?:la\s+|el\s+|mi\s+)?(?:cuenta\s+(?:de\s+)?)?(.{2,30})$/) : null;
  const to = m ? matchAccount(accounts, m[1]) : null;
  if (to && a) return como(a, to);
  if (it.own_transfer && a && b) return como(a, b);
  return items;
}

/** Cuenta destino de una transferencia: solo cae a la cuenta de Ahorro si la pista habla de ahorrar/guardar/meta/fondo */
export function pickToAccount(item: Item, accounts: Account[]): Account | null {
  const hint = item.to_account_hint ?? '';
  const direct = matchAccount(accounts, hint);
  if (direct) return direct;
  if (/ahorr|guardar|meta|fondo/.test(norm(hint))) return savingsAccount(accounts);
  return null;
}

/** El destino de "pasé/yapeé N a X" parece una persona (no es ninguna cuenta ni palabra de ahorro) */
export function looksLikePerson(item: Item, accounts: Account[]): boolean {
  if (item.looks_like_person) return true;
  const hint = norm(item.to_account_hint ?? '');
  if (!hint) return false;
  if (matchAccount(accounts, hint)) return false;
  if (/ahorr|guardar|meta|fondo|tarjeta|cuenta|banco|cajero|efectivo/.test(hint)) return false;
  return true;
}
