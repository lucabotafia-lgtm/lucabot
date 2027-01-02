// Formato LucaBot: la tabla ya trae tipo, cuentas, categoría y un código por movimiento. Entra tal cual (sin adivinar) y se puede volver a subir sin repetir nada.
import { matchAccount, toCents, categoryIndex, createCategory, type Db, type Account, type CategoryIndex, type ExistingTx, type ImportRow } from '@lucabot/core';
import { norm } from '../bot/rules-parser.js';
import type { Table, Cell } from './tabla.js';

const COLS = { key: 'codigo', fecha: 'fecha', hora: 'hora', tipo: 'tipo', monto: 'monto', moneda: 'moneda', tc: 'tipo de cambio', cuenta: 'cuenta', destino: 'cuenta destino', cat: 'categoria', sub: 'subcategoria', desc: 'descripcion', quien: 'pagado a', nota: 'nota', cuotas: 'cuotas' } as const;
type Col = keyof typeof COLS;

function mapa(h: Cell[] | undefined): Partial<Record<Col, number>> { const t = (h ?? []).map((c) => norm(String(c ?? ''))); const out: Partial<Record<Col, number>> = {}; for (const k of Object.keys(COLS) as Col[]) { const i = t.indexOf(COLS[k]); if (i >= 0) out[k] = i; } return out; }
export function esFormatoLucaBot(table: Table): boolean { const m = mapa(table[0]); return ['key', 'fecha', 'tipo', 'monto', 'cuenta', 'destino'].every((k) => m[k as Col] !== undefined); }

const s = (c: Cell | undefined) => String(c ?? '').trim();
export function cuentaExacta(accounts: Account[], name: string): Account | null {
  const n = norm(name); if (!n) return null;
  const d = n.match(/\b(\d{4})\b/)?.[1];
  return accounts.find((a) => norm(a.name) === n) ?? (d ? accounts.find((a) => a.last4 === d) ?? null : matchAccount(accounts, name));
}

export function rowsFromFormato(table: Table, idx: CategoryIndex, accounts: Account[]): { rows: ImportRow[]; faltan: string[]; sinCategoria: string[]; errores: string[] } {
  const m = mapa(table[0]); const faltan = new Set<string>(); const sinCat = new Set<string>(); const errores: string[] = []; const rows: ImportRow[] = []; const keys = new Set<string>();
  const byName = new Map<string, Account | null>();
  const acc = (name: string) => { if (!name) return null; if (!byName.has(name)) byName.set(name, cuentaExacta(accounts, name)); const a = byName.get(name)!; if (!a) faltan.add(name); return a; };
  table.slice(1).forEach((r, i) => {
    const v = (k: Col) => (m[k] === undefined ? '' : s(r[m[k]!]));
    const t = norm(v('tipo')); const paso = t === 'plata de paso'; const type = paso ? 'transferencia' : (t as ImportRow['type']);
    const monto = Number(v('monto').replace(',', '.')); const date = v('fecha').slice(0, 10); const key = v('key');
    const malo = !/^\d{4}-\d\d-\d\d$/.test(date) ? 'fecha' : !['gasto', 'ingreso', 'transferencia'].includes(type) ? 'tipo' : !(monto > 0) ? 'monto' : !key || keys.has(key) ? 'código' : null;
    if (malo) { if (errores.length < 20) errores.push(`Fila ${i + 2}: revisa ${malo}`); return; }
    keys.add(key);
    const from = acc(v('cuenta')), to = type === 'transferencia' ? acc(v('destino')) : null;
    const kind = type === 'ingreso' ? 'ingreso' : 'gasto'; let cat = null as ReturnType<CategoryIndex['byName']>; let falta: [string, string] | null = null;
    if (type !== 'transferencia' && v('cat')) {
      const raiz = idx.roots(kind).find((c) => norm(c.name) === norm(v('cat'))) ?? null;
      cat = v('sub') && raiz ? idx.all.find((c) => c.parent_id === raiz.id && norm(c.name) === norm(v('sub'))) ?? null : raiz;
      if (!cat) { sinCat.add([v('cat'), v('sub')].filter(Boolean).join(' › ')); cat = raiz; falta = [v('cat'), v('sub')]; }
    }
    const moneda = v('moneda') || 'PEN'; const fx = Number(v('tc').replace(',', '.')) || null; const cents = toCents(monto); const cuotas = Number(v('cuotas')) || null;
    rows.push({ i, key, date, time: /^\d\d:\d\d/.test(v('hora')) ? v('hora').slice(0, 5) : null, type, passthrough: paso, amount_cents: moneda !== 'PEN' && fx ? Math.round(cents * fx) : cents, currency: moneda, orig_cents: cents, fx_rate: moneda !== 'PEN' ? fx : null,
      description: v('desc').slice(0, 120), payee: v('quien').slice(0, 120) || null, note: v('nota').slice(0, 500) || null, category_id: cat?.id ?? null, category_label: cat ? idx.label(cat.id) : null, cat_text: falta, account_id: from?.id ?? null, to_account_id: to?.id ?? null,
      installments: type === 'gasto' && cuotas && cuotas > 1 && from?.type === 'credito' ? cuotas : null, state: 'nuevo', include: true });
  });
  return { rows, faltan: [...faltan], sinCategoria: [...sinCat], errores };
}

/** Primero por código (mismo movimiento de una subida anterior) y luego uno a uno contra lo anotado en la app: mismo tipo, monto y cuenta, el mismo día y después ±1 día.
 *  Cuenta cantidades: dos pasajes de S/ 1 iguales solo se descartan si en la app también hay dos. */
export function conciliarFormato(rows: ImportRow[], existing: ExistingTx[], accounts: Account[]): ImportRow[] {
  const byKey = new Map(existing.filter((e) => e.import_key).map((e) => [e.import_key!, e]));
  const raiz = new Map(accounts.map((a) => [a.id, a.linked_to ?? a.id])); const g = (id: string | null | undefined) => (id ? raiz.get(id) ?? id : null);
  const out = rows.map((r) => { const e = r.key ? byKey.get(r.key) : undefined; return e ? { ...r, state: 'duplicado' as const, include: false, match_id: e.id } : r; });
  const libres = new Map<number, ExistingTx[]>(); for (const e of existing) if (!e.import_key) libres.set(e.amount_home_cents, [...(libres.get(e.amount_home_cents) ?? []), e]);
  const dif = (a: string, b: string) => Math.abs((Date.parse(a) - Date.parse(b)) / 864e5);
  for (const [dias, cuenta] of [[0, true], [1, true], [0, false]] as const) for (const r of out) {
    if (r.match_id) continue; const c = libres.get(r.amount_cents); if (!c?.length) continue;
    const k = c.findIndex((e) => e.type === r.type && dif(e.day, r.date) <= dias && (!cuenta || (g(e.account_id) === g(r.account_id) && g(e.to_account_id) === g(r.to_account_id)))); if (k < 0) continue;
    const [hit] = c.splice(k, 1); r.match_id = hit.id; r.state = cuenta ? 'duplicado' : 'dudoso'; r.include = false;
  }
  return out;
}

const EMOJI: Record<string, string> = { viajes: '✈️', 'hogar y muebles': '🛋️', emprendimiento: '🚀', inversiones: '📈', pasajes: '🚌', taxi: '🚕', 'comisiones bancarias': '🏦', farmacia: '💊', consultas: '🩺', lavanderia: '🧺', telefonia: '📱', mantenimiento: '🔧', hospedaje: '🏨' };
/** Crea las categorías y subcategorías del archivo que el usuario todavía no tiene y las pone en sus filas */
export async function crearCategorias(db: Db, userId: string, rows: ImportRow[]): Promise<ImportRow[]> {
  if (!rows.some((r) => r.include && r.cat_text)) return rows;
  let idx = await categoryIndex(db, userId); const hechas = new Map<string, string>();
  for (const r of rows) {
    if (!r.include || !r.cat_text) continue;
    const kind = r.type === 'ingreso' ? 'ingreso' : 'gasto'; const [c, s2] = r.cat_text; const k = `${kind}|${norm(c)}|${norm(s2)}`; if (hechas.has(k)) continue;
    let raiz = idx.roots(kind).find((x) => norm(x.name) === norm(c)) ?? null;
    if (!raiz) { const n = await createCategory(db, userId, { name: c, kind, emoji: EMOJI[norm(c)] ?? '🏷️', parent_id: null, nature: kind === 'gasto' ? 'gusto' : null }); idx = await categoryIndex(db, userId); raiz = idx.roots(kind).find((x) => x.id === n.id) ?? n; }
    let id = raiz.id;
    if (s2) { const ya = idx.all.find((x) => x.parent_id === raiz!.id && norm(x.name) === norm(s2)); id = ya?.id ?? (await createCategory(db, userId, { name: s2, kind, emoji: EMOJI[norm(s2)] ?? raiz.emoji, parent_id: raiz.id, nature: raiz.nature })).id; idx = await categoryIndex(db, userId); }
    hechas.set(k, id);
  }
  return rows.map((r) => (r.include && r.cat_text ? { ...r, category_id: hechas.get(`${r.type === 'ingreso' ? 'ingreso' : 'gasto'}|${norm(r.cat_text[0])}|${norm(r.cat_text[1])}`) ?? r.category_id, cat_text: null } : r));
}
