// Arma las filas de la vista previa: categoriza (reglas del usuario → palabras clave), asigna cuenta y concilia con lo que ya existe.
import { matchAccount, normalizeMerchant, parseDateHint, toCents, type Account, type CategoryIndex, type Rule, type ImportRow, type ExistingTx, type RowState } from '@lucabot/core';
import { parseByRules, stripSymbols } from '../bot/rules-parser.js';
import { categorize } from '../bot/categorize.js';
import type { Item } from '../bot/understanding.js';
import type { WaChatMessage } from './whatsapp.js';
import type { TableRow } from './tabla.js';

export interface PreviewCtx { idx: CategoryIndex; rules: Rule[]; accounts: Account[]; defaultAccountId: string | null; fxUsdPen: number }

function clean(s: string | null | undefined): string {
  return (s ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
}

function itemToRow(item: Item, base: { date: string; time: string | null; author?: string | null; source_line?: string | null; image?: string | null }, ctx: PreviewCtx, i: number): ImportRow {
  const usd = (item.currency ?? 'PEN').toUpperCase() === 'USD';
  const raw = item.amount !== null && item.amount !== undefined ? toCents(item.amount) : 0;
  const amount = usd ? Math.round(raw * ctx.fxUsdPen) : raw;
  const cat = item.type === 'transferencia' ? null : categorize(item, ctx.idx, ctx.rules).category;
  const account = matchAccount(ctx.accounts, item.account_hint) ?? (ctx.defaultAccountId ? ctx.accounts.find((a) => a.id === ctx.defaultAccountId) ?? null : null);
  const day = parseDateHint(item.date_hint, base.date) ?? base.date;
  const time = item.time_hint && /^\d{1,2}:\d{2}$/.test(item.time_hint) ? item.time_hint.padStart(5, '0') : base.time;
  return {
    i, date: day, time, type: item.type, amount_cents: amount, currency: 'PEN',
    description: clean(stripSymbols([item.merchant, item.payee].filter(Boolean).join(' en '))) || (base.image ? 'Voucher' : ''),
    note: [item.note, usd ? `US$ ${item.amount}` : null].filter(Boolean).join(' · ') || null,
    category_id: cat?.id ?? null, category_label: cat ? ctx.idx.label(cat.id) : null,
    account_id: account?.id ?? null, author: base.author ?? null, source_line: base.source_line ?? null, image: base.image ?? null,
    operation: item.operation_number ?? null, state: amount > 0 ? 'nuevo' : 'sin_monto', include: amount > 0
  };
}

/** Mensajes de texto del chat → filas (solo los que parecen un gasto, ingreso o transferencia con monto) */
export function rowsFromChat(msgs: WaChatMessage[], ctx: PreviewCtx, startIndex = 0): { rows: ImportRow[]; images: { msg: WaChatMessage; row_index: number }[] } {
  const rows: ImportRow[] = [];
  const images: { msg: WaChatMessage; row_index: number }[] = [];
  let i = startIndex;
  for (const m of msgs) {
    if (m.image) {
      // la foto se lee después con Gemini; el texto que la acompaña sirve de pista
      const row: ImportRow = { i: i++, date: m.date, time: m.time, type: 'gasto', amount_cents: 0, currency: 'PEN', description: clean(m.text) || 'Voucher', category_id: null, account_id: ctx.defaultAccountId, author: m.author, source_line: m.text || null, image: m.image, state: 'sin_monto', include: false };
      images.push({ msg: m, row_index: rows.length });
      rows.push(row);
      continue;
    }
    let text = m.text.trim();
    if (!text || text.length > 160 || !/\d/.test(text)) continue;
    // "yape 15 taxi" / "plin 20 menú": la billetera al inicio es el medio de pago, no el comercio
    const wallet = text.match(/^(yape|yapee|yapeé|plin|plinee|plineé|efectivo|tarjeta)\s+(.+)$/i);
    if (wallet) text = `${wallet[2]} con ${wallet[1].toLowerCase().replace(/^yape.*/, 'yape').replace(/^plin.*/, 'plin')}`;
    const u = parseByRules(text);
    if (u.intent !== 'registrar' || !u.items.length) continue;
    for (const item of u.items) {
      if (item.amount === null || item.amount === undefined || item.amount <= 0) continue;
      rows.push(itemToRow(item, { date: m.date, time: m.time, author: m.author, source_line: text }, ctx, i++));
    }
  }
  return { rows, images };
}

/** Resultado de Gemini sobre una foto → actualiza la fila de esa foto */
export function applyImageItem(row: ImportRow, item: Item | null, ctx: PreviewCtx): ImportRow {
  if (!item || item.amount === null || item.amount === undefined || item.amount <= 0) return { ...row, state: 'sin_monto', include: false, note: 'No se pudo leer el voucher' };
  const r = itemToRow(item, { date: parseDateHint(item.date_hint, row.date) ?? row.date, time: row.time ?? null, author: row.author, source_line: row.source_line, image: row.image }, ctx, row.i);
  if (!r.description || r.description === 'Voucher') r.description = clean(row.source_line) || 'Voucher';
  if (!r.account_id) r.account_id = row.account_id;
  return r;
}

/** Filas de una tabla (Excel/CSV/estado de cuenta) → filas de vista previa */
export function rowsFromTable(trs: TableRow[], ctx: PreviewCtx, forcedAccountId: string | null): ImportRow[] {
  return trs.map((t, i) => {
    const item: Item = { type: t.type, amount: t.amount_cents / 100, currency: 'PEN', merchant: t.description || null, category_hint: t.category_text, account_hint: t.account_text, note: null, operation_number: t.operation };
    const row = itemToRow(item, { date: t.date, time: t.time, source_line: t.source_line }, ctx, i);
    row.description = clean(t.description) || row.description; // detalle del banco tal cual (sin quitar puntos ni guiones)
    if (forcedAccountId) row.account_id = forcedAccountId;
    else if (t.account_text && !matchAccount(ctx.accounts, t.account_text)) row.note = `Cuenta en el archivo: ${t.account_text}`;
    if (!row.description) row.description = t.category_text ?? '';
    return row;
  });
}

const dayDiff = (a: string, b: string) => Math.abs((Date.parse(a) - Date.parse(b)) / 86400000);

/**
 * Conciliación: misma fecha ±1 día y mismo monto. Si además el comercio se parece (o la cuenta coincide), es `duplicado`;
 * si solo calzan monto y fecha, `dudoso`. También detecta repetidos dentro del mismo archivo.
 */
export function reconcile(rows: ImportRow[], existing: ExistingTx[]): ImportRow[] {
  const used = new Set<string>();
  const seen = new Map<string, number>();
  return rows.map((r) => {
    if (r.amount_cents <= 0) return r;
    const key = `${r.date}|${r.amount_cents}|${normalizeMerchant(r.description)}|${r.type}`;
    if (seen.has(key)) return { ...r, state: 'duplicado' as RowState, include: false, match_id: null, note: [r.note, 'Repetido en el archivo'].filter(Boolean).join(' · ') };
    seen.set(key, r.i);
    const cands = existing.filter((e) => !used.has(e.id) && e.type === r.type && e.amount_home_cents === r.amount_cents && dayDiff(e.day, r.date) <= 1);
    if (!cands.length) return { ...r, state: r.state === 'omitido' ? 'omitido' : 'nuevo', match_id: null };
    const mine = normalizeMerchant(r.description);
    const strong = cands.find((e) => {
      const theirs = normalizeMerchant(e.merchant);
      const similar = !!mine && !!theirs && (mine.includes(theirs) || theirs.includes(mine));
      return similar || (e.account_id && r.account_id && e.account_id === r.account_id && e.day === r.date);
    });
    const hit = strong ?? cands[0];
    used.add(hit.id);
    const state: RowState = strong ? 'duplicado' : 'dudoso';
    return { ...r, state, match_id: hit.id, include: state === 'dudoso' ? r.include : false };
  });
}

export function summarize(rows: ImportRow[]): Record<string, unknown> {
  const by = (k: RowState) => rows.filter((r) => r.state === k).length;
  const authors = new Map<string, number>();
  for (const r of rows) if (r.author) authors.set(r.author, (authors.get(r.author) ?? 0) + 1);
  const dates = rows.filter((r) => r.amount_cents > 0).map((r) => r.date).sort();
  return {
    total: rows.length, nuevo: by('nuevo'), duplicado: by('duplicado'), dudoso: by('dudoso'), sin_monto: by('sin_monto'), omitido: by('omitido'),
    a_importar: rows.filter((r) => r.include && r.amount_cents > 0).length,
    monto_a_importar_cents: rows.filter((r) => r.include && r.amount_cents > 0 && r.type === 'gasto').reduce((a, r) => a + r.amount_cents, 0),
    fotos: rows.filter((r) => r.image).length, fotos_leidas: rows.filter((r) => r.image && r.amount_cents > 0).length,
    sin_categoria: rows.filter((r) => r.include && r.type === 'gasto' && !r.category_id).length,
    autores: [...authors.entries()].map(([name, n]) => ({ name, n })),
    desde: dates[0] ?? null, hasta: dates[dates.length - 1] ?? null
  };
}
