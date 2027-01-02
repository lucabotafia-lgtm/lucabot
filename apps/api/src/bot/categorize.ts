// Categoría y cuenta de un item: reglas del usuario → palabras clave → sugerencia de Gemini → por clasificar
import { esTienda, matchAccount, principalAccount, savingsAccount, type Account, type Category, type CategoryIndex, type Rule } from '@lucabot/core';
import { norm, stripSymbols } from './rules-parser.js';
import type { Item } from './understanding.js';

// [patrón, etiqueta de categoría]
const KEYWORDS: [RegExp, string][] = [
  [/\b(metropolitano|lima pass|linea 1|corredor(es)?)\b/, 'Transporte'], // "recarga metropolitano" es pasaje, no saldo de celular
  [/\brecargas?\b/, 'Servicios › Recargas'],
  [/\b(cuota del gym|cuota del gimnasio|gym|gimnasio|smart fit|bodytech)\b/, 'Suscripciones'],
  [/\b(uber|taxi|cabify|didi|indriver|beat|bus|combi|micro|metropolitano|metro de lima|tren|corredor|pasaje|pasajes|gasolina|grifo|primax|repsol|peaje|estacionamiento|parking|cochera|peru rail|moto)\b/, 'Transporte'],
  [/\b(cafe|cafes|starbucks|juan valdez|tostado|capuchino|cappuccino|latte|espresso|americano|frappe)\b/, 'Comida › Cafés'],
  [/\b(rappi|pedidosya|pedidos ya|didi food|delivery)\b/, 'Delivery'],
  [/\b(netflix|spotify|disney|hbo|max|prime video|amazon prime|youtube premium|apple music|icloud|google one|chatgpt|claude|crunchyroll|suscripcion|suscripciones|paramount|deezer|canva|office 365|microsoft 365|gym|gimnasio|smart fit)\b/, 'Suscripciones'],
  [/\b(metro|tottus|plaza vea|plazavea|wong|vivanda|makro|mass|supermercado|super|mercado|bodega|minimarket|tambo|oxxo|listo|minimarket|verduras|frutas|pollo|carne|pan|huevos|leche|arroz)\b/, 'Comida › Supermercado'],
  [/\b(almuerzo|almorzar|menu|almuerzos|lonche|desayuno|comida(?! (?:de|para) (?:mi |el |la )?(?:perr|gat|mascot))|menu del dia)\b/, 'Comida › Almuerzo trabajo'],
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

const rx = (name: string) => norm(name).replace(/[^a-z0-9ñ ]/g, ' ').trim().replace(/ +/g, ' ').replace(/s$/, 's?');

const COMER = /\b(comidas?|almuerzos?|cenas?|desayunos?|lonches?|parrillas?|menus?|chifas?|pollos?|restaurantes?)\b/;
/** Subcategorías que creó el usuario, escritas a su manera: "almuerzo grupal" y "cena en familia" → Comidas grupales y Comida en familia */
function propiaEscrita(text: string, idx: CategoryIndex, kind: 'gasto' | 'ingreso'): Category | null {
  const raiz = (w: string) => w.replace(/(ares|ales|ar|al|es|s|a|o)$/, '');
  const palabras = (t: string) => norm(t).split(/[^a-z0-9ñ]+/).filter((w) => w.length > 2 && !/^(con|del|las|los|para|por|una|uno)$/.test(w));
  const dichas = new Set(palabras(text).map(raiz));
  for (const c of idx.all) {
    if (!c.user_id || !c.parent_id || c.kind !== kind || idx.isHidden(c)) continue;
    const suyas = palabras(c.name); const propias = suyas.filter((w) => !COMER.test(w));
    if (propias.length && propias.length < suyas.length && propias.every((w) => dichas.has(raiz(w))) && COMER.test(norm(text))) return c;
  }
  return null;
}

/** Categoría que la persona escribió con su nombre dentro del texto: "pan con queso antojos comida" → Antojos. La subcategoría manda; la principal solo cuenta al final ("comida de perro" no es Comida). */
export function categoriaEscrita(text: string, idx: CategoryIndex, kind: Category['kind'] = 'gasto'): Category | null {
  const t = norm(text).replace(/[^a-z0-9ñ ]/g, ' ').replace(/ +/g, ' ').trim();
  const pasaje = /\b(metropolitano|lima pass|linea 1|corredor(es)?)\b/.test(t);
  const todas = idx.all.filter((c) => c.kind === kind && !idx.isHidden(c) && rx(c.name).length >= 4 && !(pasaje && norm(c.name) === 'recargas'));
  const hijas = todas.filter((c) => c.parent_id && new RegExp(`(^| )${rx(c.name)}( |$)`).test(t));
  const raiz = todas.find((c) => !c.parent_id && new RegExp(`(^| )${rx(c.name)}$`).test(t)) ?? null;
  if (hijas.length) return hijas.find((c) => raiz && c.parent_id === raiz.id) ?? hijas.sort((a, b) => b.name.length - a.name.length)[0];
  return raiz;
}

/** Lo que se compró, sin las categorías del final ni el medio de pago: "Pan con queso antojos comida" → "Pan con queso" */
function tituloDe(caption: string, idx: CategoryIndex): string {
  // el monto ya se sabe por el voucher: "20 de taxi", "taxi 15.50" → "Taxi"
  let t = caption.replace(/\s+/g, ' ').trim().replace(/^(?:s\/\.?\s*)?\d+(?:[.,]\d{1,2})?\s*(?:soles|sol|lucas)?\s+(?:de|en|del|para|por)\s+/i, '').replace(/\s+(?:s\/\.?\s*)?\d+(?:[.,]\d{1,2})?\s*(?:soles|sol|lucas)?$/i, (m) => (/s\/|sol|lucas|[.,]\d/i.test(m) ? '' : m));
  const nombres = idx.all.filter((c) => c.kind === 'gasto' && !idx.isHidden(c) && rx(c.name).length >= 4).map((c) => rx(c.name)).sort((a, b) => b.length - a.length);
  for (let n = 0; n < 6; n++) {
    const words = t.split(' ');
    let corte = /^(con|por) (yape|plin)$/.test(norm(words.slice(-2).join(' '))) ? 2 : 0;
    for (const nm of corte ? [] : nombres) {
      const k = nm.split(' ').length;
      if (k < words.length && new RegExp(`^${nm}$`).test(norm(words.slice(-k).join(' ')).replace(/[^a-z0-9ñ ]/g, '').trim())) { corte = k; break; }
    }
    if (!corte || corte >= words.length) break;
    const resto = words.slice(0, -corte).join(' ').replace(/[\s,.;:·>›/-]+$/, '');
    if (!resto || /(^| )(de|del|para|con|en|y|a|la|el|mi)$/i.test(resto)) break; // "torta de antojos" se queda completo
    t = resto;
  }
  return t.charAt(0).toUpperCase() + t.slice(1, 80);
}

/** Separa qué compró de a quién le pagó, justo antes de guardar: "metro 50" → pagado a Metro; "cena en metro" → Cena, pagado a Metro */
const NO_ES_COMPRA = /^(ok|okey|listo|ya|si|no|gracias|toma|aqui|aca|mira|esto|esta|este|voucher|foto|captura|pago|pague|yape|plin|yapeo|anota|anotalo|registra|registralo|hola)$/;

/** "KFC 003 AVIACION" → "KFC Aviacion": sin el número de local ni todo en mayúsculas */
function nombrePagado(v: string): string {
  let t = v.replace(/\s+0\d{1,4}(?=\s|$)/g, '').replace(/\s+com$/i, '').trim() || v;
  if (t.length > 4 && t === t.toUpperCase()) t = t.split(' ').map((w, i) => (w.length <= 4 && !/[AEIOUÁÉÍÓÚ]/.test(w) && w !== 'Y' ? w : i > 0 && /^(DE|DEL|LA|EL|LOS|LAS|Y)$/.test(w) ? w.toLowerCase() : w.charAt(0) + w.slice(1).toLowerCase())).join(' ');
  return t;
}

export function quienYQue(item: Item): { merchant: string | null; payee: string | null; payee_person: boolean; payee_phone: string | null } {
  const limpio = (v?: string | null) => stripSymbols(v ?? '').replace(/[*\s]+$/, '').trim().slice(0, 120) || null;
  let merchant = item.caption ? item.merchant?.trim().slice(0, 120) || null : limpio(item.merchant); let payee = item.type === 'transferencia' ? null : limpio(item.payee);
  if (payee) payee = nombrePagado(payee);
  if (item.type === 'gasto' && !payee && merchant) {
    const en = merchant.match(/^(.+?) (?:en (?:el |la )?)?(\S+(?: \S+)?)$/i);
    if (esTienda(merchant)) { payee = merchant; merchant = null; }
    else if (en && esTienda(en[2])) { payee = en[2].charAt(0).toUpperCase() + en[2].slice(1); merchant = en[1]; }
  }
  if (payee && merchant && norm(payee) === norm(merchant)) merchant = null;
  return { merchant, payee, payee_person: !!payee && !!item.to_person, payee_phone: payee && /^\d{3}$/.test(item.phone_last3 ?? '') ? item.phone_last3! : null };
}

/** "Lucabot" u "oye luca bot, pan" es hablarle al bot, no lo que se compró */
const sinSaludo = (t: string): string => t.replace(/(^|[\s,])(?:(?:hola|oye|hey)[\s,]+)?luca\s?bot(?=$|[\s,.!:])[\s,.!:]*/gi, '$1').replace(/^[\s,]+|[\s,]+$/g, '');

const RELLENO = 'alla|ah|ay|ya|si|no|ok|bueno|eso|esto|este|ese|era|eran|fue|fueron|es|son|de|del|por|para|mi|mis|un|una|unos|unas|el|la|los|las|lo|ponlo|pon|en|gaste|pague|compre|categoria|cambialo|cambia|a|mejor|pues|creo|que|como';
/** "antojos" a secas es la categoría, no lo que compró */
const esCategoria = (t: string, idx: CategoryIndex): boolean => idx.all.some((c) => rx(c.name).length >= 3 && new RegExp(`^${rx(c.name)}$`).test(norm(t)));

/** Lo que se compró, dicho después: "Allá, eso fue de mi pasaje, este, Luca Bot" → "Pasaje". null si es una frase larga o no dice nada. */
export function tituloDicho(text: string, idx: CategoryIndex): string | null {
  const words = sinSaludo(text).replace(/[.,;:!¡¿?"]/g, ' ').trim().split(/\s+/);
  const es = (w: string | undefined) => !!w && new RegExp(`^(${RELLENO})$`).test(norm(w));
  while (words.length && es(words[0])) words.shift();
  while (words.length && es(words[words.length - 1])) words.pop();
  const t = words.length && words.length <= 6 && !/\d/.test(words.join('')) ? tituloDe(words.join(' '), idx) : null;
  return t && !esCategoria(t, idx) ? t : null;
}

/** Yape corta el apellido a 3 letras ("Melissa Car*"): si el lector no avisó que era una persona, se nota por eso */
const yapeCortado = (n: string): boolean => /^[a-zñ]{3,} [a-zñ]{3}$/.test(norm(n).trim()) && !esTienda(n) && !KEYWORDS.some(([re]) => re.test(norm(n)));

/** Escribió el nombre de la tienda o persona ("KFC", "Carlos Ruiz"), no lo que compró */
const esElMismo = (t: string, quien: string | null): boolean => { const a = norm(t).trim(); const b = norm(quien ?? '').replace(/[*]/g, '').trim(); return !!b && (b === a || b.startsWith(`${a} `) || (b.length >= 6 && a.startsWith(b))); };

/** Lo que sale en el voucher es a quién se le pagó; lo que la persona escribió junto a la foto es qué compró, y manda para la categoría.
 *  Si no escribió nada, la descripción queda vacía: no se inventa. */
export function withCaption(items: Item[], caption: string | null | undefined, idx: CategoryIndex): Item[] {
  const c = sinSaludo(caption?.trim() ?? '').slice(0, 200);
  const solo = !!c && items.length === 1;
  return items.map((it) => {
    if (it.type === 'transferencia') return solo ? { ...it, caption: c, note: it.note && norm(it.note).includes(norm(c)) ? it.note : [c, it.note].filter(Boolean).join(' · ') } : it;
    const quien = it.payee ?? it.merchant ?? null;
    const to_person = !!quien && (!!it.to_person || /\*\s*$/.test(quien) || yapeCortado(quien));
    const letras = /[a-zñáéíóú0-9]/i.test(c);
    const titulo = solo && letras ? tituloDe(c, idx) : it.payee ? it.merchant ?? null : null;
    return { ...it, payee: quien, to_person, merchant: titulo && !esCategoria(titulo, idx) && !NO_ES_COMPRA.test(norm(titulo)) && !esElMismo(titulo, quien) ? titulo : null, caption: solo ? c : null, note: solo && !letras ? [c, it.note].filter(Boolean).join(' · ') : it.note, category_hint: to_person && !solo ? null : it.category_hint };
  });
}

export interface CategorizeResult { category: Category | null; via: 'regla' | 'palabras' | 'gemini' | 'ninguna'; rule?: Rule }

export function categorize(item: Item, idx: CategoryIndex, rules: Rule[]): CategorizeResult {
  const kind = item.type === 'ingreso' ? 'ingreso' : 'gasto';
  // a quién se le pagó no dice qué se compró: con una persona solo cuenta lo que escribió el usuario
  const text = norm(`${item.to_person ? '' : item.payee ?? ''} ${item.merchant ?? ''} ${item.note ?? ''}`).replace(/ +/g, ' ').trim();
  // la subcategoría que él mismo creó gana a todo: "almuerzo grupal" no es Almuerzo trabajo
  const propia = propiaEscrita(`${item.caption ?? ''} ${text}`, idx, kind);
  if (propia) return { category: propia, via: 'palabras' };
  // 0) lo que el usuario escribió junto a la foto manda sobre el comercio: Metro + "Regalo mamá" → Regalos
  if (item.caption) {
    const cap = norm(item.caption);
    const rule = rules.find((r) => r.match_kind === 'texto' && norm(r.match_value) && cap.includes(norm(r.match_value)) && idx.get(r.category_id)?.kind === kind);
    if (rule) return { category: idx.get(rule.category_id)!, via: 'regla', rule };
    const named = cap.trim().length >= 3 ? idx.byName(cap.replace(/[›>/]/g, ' ').trim(), kind) : null;
    if (named && rx(named.name).startsWith(rx(cap).replace(/s\?$/, ''))) return { category: named, via: 'palabras' }; // "comida de perro" empieza como Comida, pero no es Comida
    if (kind === 'gasto' && /\b(regalo|regalos|obsequio)\b/.test(cap)) {
      const c = idx.byName('Regalos', kind);
      if (c) return { category: c, via: 'palabras' };
    }
    const escrita = categoriaEscrita(item.caption, idx, kind);
    if (escrita?.parent_id) return { category: escrita, via: 'palabras' };
    for (const [re, label] of kind === 'ingreso' ? INCOME_KEYWORDS : KEYWORDS) {
      const c = re.test(cap) ? idx.byName(label, kind) : null;
      if (c && (!escrita || idx.root(c.id)?.id === escrita.id)) return { category: c, via: 'palabras' };
    }
    if (escrita) return { category: escrita, via: 'palabras' };
  }
  // 1) reglas del usuario
  for (const r of rules) {
    const c = idx.get(r.category_id);
    if (!c || c.kind !== kind) continue;
    if (r.match_kind === 'comercio' && text && norm(r.match_value) && (text.includes(norm(r.match_value)) || norm(r.match_value).includes(text))) return { category: c, via: 'regla', rule: r };
    if (r.match_kind === 'texto' && text.includes(norm(r.match_value))) return { category: c, via: 'regla', rule: r };
    if (r.match_kind === 'monto_menor' && item.amount !== null && item.amount < Number(r.match_value) && !text) return { category: c, via: 'regla', rule: r };
  }
  // lo que compró dice más que la tienda: "cena en metro" es una cena, no supermercado
  const q = quienYQue(item);
  if (q.payee && q.merchant && !item.caption) { const d = categorize({ ...item, payee: null, merchant: q.merchant, note: null, category_hint: null }, idx, []); if (d.category && d.via === 'palabras') return d; }
  // 2) palabras clave
  const table = kind === 'ingreso' ? INCOME_KEYWORDS : KEYWORDS;
  if (text) {
    const escrita = categoriaEscrita(text, idx, kind);
    if (escrita?.parent_id) return { category: escrita, via: 'palabras' };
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
  const como = (from: Account, to: Account): Item[] => [{ ...it, type: 'transferencia', merchant: null, payee: null, to_person: null, category_hint: null, account_hint: from.name, to_account_hint: to.name, looks_like_person: null, installments: null }];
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
  if (hint === 'principal') return principalAccount(accounts);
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
