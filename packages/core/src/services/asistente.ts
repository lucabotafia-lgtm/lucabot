// Asistente (A1 / R7.8): qué hace solo y qué pregunta, por tipo de acción. Lo respetan el asistente de la web
// (apps/api/src/modules/asistente.ts) y el bot de WhatsApp (getAsistentePermisos / aplicarPermisosFrase).
// Se guarda en users.asistente_permisos (jsonb, migración 0038); vacío = valores por defecto.
import type { Db } from '../db/pool.js';
import { normalizeText } from '../db/accounts.js';

export type PermisoModo = 'solo' | 'pregunta';
export type AccionKey = 'registrar' | 'clasificar' | 'mover' | 'topes' | 'metas' | 'borrar' | 'pagos';
export type AsistentePermisos = Record<AccionKey, PermisoModo>;

export interface AccionDef { key: AccionKey; label: string; emoji: string; hint: string; default: PermisoModo; mueve_plata: boolean }

/** Tipos de acción del asistente, en el orden de Configuración › Asistente. `mueve_plata` marca las que se resaltan en la tarjeta de cambios (R7.7). */
export const ASISTENTE_ACCIONES: AccionDef[] = [
  { key: 'registrar', label: 'Registrar gastos e ingresos', emoji: '✍️', hint: '"café 12 con yape", "me pagaron 3500"', default: 'solo', mueve_plata: false },
  { key: 'clasificar', label: 'Clasificar y corregir', emoji: '🏷️', hint: 'categoría, monto o fecha de un movimiento', default: 'solo', mueve_plata: false },
  { key: 'mover', label: 'Mover plata entre cuentas', emoji: '🔁', hint: '"pasé 500 a ahorro", retiros de cajero', default: 'pregunta', mueve_plata: true },
  { key: 'pagos', label: 'Pagos de tarjeta y compromisos', emoji: '💳', hint: '"pagué 1000 de la tarjeta", "pagué el alquiler"', default: 'pregunta', mueve_plata: true },
  { key: 'topes', label: 'Cambiar topes de presupuesto', emoji: '🎯', hint: '"sube comida a 900"', default: 'pregunta', mueve_plata: false },
  { key: 'metas', label: 'Metas y aportes', emoji: '🏁', hint: 'crear metas, aportar, adelantar', default: 'pregunta', mueve_plata: true },
  { key: 'borrar', label: 'Borrar movimientos', emoji: '🗑️', hint: '"deshacer", "borra el último"', default: 'pregunta', mueve_plata: false }
];

export const PERMISOS_DEFAULT: AsistentePermisos = Object.fromEntries(ASISTENTE_ACCIONES.map((a) => [a.key, a.default])) as AsistentePermisos;

export function accionDef(key: AccionKey): AccionDef {
  return ASISTENTE_ACCIONES.find((a) => a.key === key)!;
}

/** Completa un jsonb parcial o inválido con los valores por defecto */
export function normalizarPermisos(raw: unknown): AsistentePermisos {
  const out = { ...PERMISOS_DEFAULT };
  if (raw && typeof raw === 'object') {
    for (const a of ASISTENTE_ACCIONES) {
      const v = (raw as Record<string, unknown>)[a.key];
      if (v === 'solo' || v === 'pregunta') out[a.key] = v;
    }
  }
  return out;
}

export async function getAsistentePermisos(db: Db, userId: string): Promise<AsistentePermisos> {
  const r = await db.query<{ asistente_permisos: unknown }>('select asistente_permisos from users where id = $1', [userId]);
  return normalizarPermisos(r.rows[0]?.asistente_permisos);
}

/** Solo lo que el usuario configuró explícitamente (Configuración › Asistente o la frase por chat); vacío si nunca tocó nada.
 *  El bot de WhatsApp respeta estas; los valores por defecto los aplica solo el asistente de la web, para no cambiar el
 *  comportamiento del bot a quien nunca pidió confirmaciones. */
export async function getAsistentePermisosExplicitos(db: Db, userId: string): Promise<Partial<AsistentePermisos>> {
  const r = await db.query<{ asistente_permisos: unknown }>('select asistente_permisos from users where id = $1', [userId]);
  const raw = r.rows[0]?.asistente_permisos;
  const out: Partial<AsistentePermisos> = {};
  if (raw && typeof raw === 'object') for (const a of ASISTENTE_ACCIONES) { const v = (raw as Record<string, unknown>)[a.key]; if (v === 'solo' || v === 'pregunta') out[a.key] = v; }
  return out;
}

export async function setAsistentePermisos(db: Db, userId: string, patch: Partial<AsistentePermisos>): Promise<AsistentePermisos> {
  const cur = await getAsistentePermisos(db, userId);
  const next = normalizarPermisos({ ...cur, ...patch });
  await db.query('update users set asistente_permisos = $2::jsonb where id = $1', [userId, JSON.stringify(next)]);
  return next;
}

/** Acción que implica un movimiento según su tipo y destino: gasto/ingreso → registrar; transferencia → mover; pago de tarjeta/compromiso → pagos */
export function accionDeMovimiento(tipo: 'gasto' | 'ingreso' | 'transferencia', opts: { pago_tarjeta?: boolean; compromiso?: boolean } = {}): AccionKey {
  if (opts.pago_tarjeta || opts.compromiso) return 'pagos';
  return tipo === 'transferencia' ? 'mover' : 'registrar';
}

/** ¿El asistente debe preguntar antes de hacer esta acción? */
export function debePreguntar(permisos: AsistentePermisos, accion: AccionKey): boolean {
  return permisos[accion] === 'pregunta';
}

// ---- frase en lenguaje natural: "no me preguntes para registrar gastos, pero sí para mover plata" ----
const ACCION_WORDS: [RegExp, AccionKey][] = [
  [/\b(registrar|registro|anotar|apuntar|gastos?|ingresos?)\b/, 'registrar'],
  [/\b(clasificar|categor[ií]as?|corregir|correcciones)\b/, 'clasificar'],
  [/\b(mover|mueva|pasar|transferir|transferencias?|plata entre)\b/, 'mover'],
  [/\b(topes?|presupuestos?)\b/, 'topes'],
  [/\b(metas?|aportes?)\b/, 'metas'],
  [/\b(borrar|borre|eliminar|deshacer)\b/, 'borrar'],
  [/\b(pagos?|pagar|tarjetas?|compromisos?)\b/, 'pagos']
];

/**
 * Interpreta una frase de permisos. Devuelve el parche o null si la frase no habla de preguntar/confirmar.
 * Soporta: "no me preguntes para X", "pregúntame (siempre) para/antes de X", "sí para X", "hazlo solo con X", "sin preguntar para X",
 * y la combinación "no me preguntes para registrar gastos, pero sí para mover plata".
 */
export function parsePermisosFrase(texto: string): Partial<AsistentePermisos> | null {
  const t = normalizeText(texto).replace(/[¿?¡!.,;]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!/\b(pregunt|confirm|sin avisar|hazlo solo|hagas solo|haz solo|de frente|directo)\w*/.test(t)) return null;
  // separa en tramos por "pero" / "y" / ";" manteniendo la polaridad de cada uno
  const tramos = t.split(/\s+(?:pero|aunque|y|e)\s+(?=(?:si|no|pregunt|sin|hazlo|haz|solo))/);
  const patch: Partial<AsistentePermisos> = {};
  let ultimoModo: PermisoModo | null = null;
  for (const tr of tramos) {
    let modo: PermisoModo | null = null;
    if (/\b(no me preguntes|no preguntes|no me consultes|sin preguntar|sin preguntarme|sin confirmar|sin avisar|hazlo solo|haz solo|hagas solo|de frente|directo|no hace falta (?:que )?pregunt\w*)\b/.test(tr) || /^no (?:para|con|al|cuando|antes|en)\b/.test(tr)) modo = 'solo';
    else if (/\b(preguntame|pregunta|preguntes|consultame|confirma|confirmame|confirmar|avisame|si para|si antes de|si cuando|si al)\b/.test(tr)) modo = 'pregunta';
    if (!modo) continue;
    // "sí para X" a secas hereda la polaridad contraria al tramo anterior ("no me preguntes para A, pero sí para B")
    if (/^\s*si\b/.test(tr) && !/\bpregunt|confirm/.test(tr) && ultimoModo === 'solo') modo = 'pregunta';
    const hits = ACCION_WORDS.filter(([re]) => re.test(tr)).map(([, k]) => k);
    if (!hits.length && /\b(nada|todo|siempre|nunca)\b/.test(tr)) { for (const a of ASISTENTE_ACCIONES) patch[a.key] = modo; ultimoModo = modo; continue; }
    for (const k of new Set(hits)) patch[k] = modo;
    ultimoModo = modo;
  }
  return Object.keys(patch).length ? patch : null;
}

/** Texto corto con lo que quedó configurado (para el bot y la tarjeta de la web) */
export function permisosTexto(p: AsistentePermisos): string {
  const solo = ASISTENTE_ACCIONES.filter((a) => p[a.key] === 'solo').map((a) => a.label.toLowerCase());
  const preg = ASISTENTE_ACCIONES.filter((a) => p[a.key] === 'pregunta').map((a) => a.label.toLowerCase());
  const lines: string[] = [];
  if (solo.length) lines.push(`Hago solo: ${solo.join(', ')}.`);
  if (preg.length) lines.push(`Te pregunto antes de: ${preg.join(', ')}.`);
  return lines.join('\n');
}

/**
 * Para el bot (una línea en dispatch): si el texto es una frase de permisos la aplica y devuelve la respuesta; si no, null.
 * Ej.: const perm = await aplicarPermisosFrase(db, user.id, text); if (perm) return reply({ text: perm });
 */
export async function aplicarPermisosFrase(db: Db, userId: string, texto: string): Promise<string | null> {
  const patch = parsePermisosFrase(texto);
  if (!patch) return null;
  const next = await setAsistentePermisos(db, userId, patch);
  const cambios = (Object.keys(patch) as AccionKey[]).map((k) => `${accionDef(k).emoji} ${accionDef(k).label}: ${patch[k] === 'solo' ? 'lo hago solo' : 'te pregunto'}`);
  return `✅ Listo.\n${cambios.join('\n')}\n\n${permisosTexto(next)}\nLo cambias cuando quieras en Configuración › Asistente.`;
}
