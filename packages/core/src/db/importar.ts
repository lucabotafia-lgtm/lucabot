// Importar historial: lotes (import_batches) y filas de vista previa. El parseo de archivos vive en apps/api/src/importar/*.
import type { Db } from './pool.js';
import { many, one } from './pool.js';
import { createTx } from './transactions.js';
import { esTienda } from '../tiendas.js';
import type { TxType } from '../types.js';
import { dedupeHash } from '../calc.js';
import { listAccounts } from './accounts.js';
import { dayStart, dayEnd, addDays } from '../dates.js';

export type ImportKind = 'whatsapp' | 'tabla' | 'estado_cuenta';
export type ImportStatus = 'procesando' | 'listo' | 'importando' | 'importado' | 'deshecho' | 'error';
export type RowState = 'nuevo' | 'duplicado' | 'dudoso' | 'sin_monto' | 'omitido';

/** Una fila de la vista previa (se guarda en import_batches.rows) */
export interface ImportRow {
  i: number;                       // índice estable dentro del lote
  date: string;                    // YYYY-MM-DD
  time?: string | null;            // HH:mm
  type: TxType;
  amount_cents: number;            // 0 = sin monto (no se importa)
  currency: string;
  description: string;             // comercio o detalle
  note?: string | null;
  category_id: string | null;
  category_label?: string | null;  // "Comida › Cafés" (para mostrar)
  account_id: string | null;
  author?: string | null;          // WhatsApp: quién escribió
  source_line?: string | null;     // texto original (o nombre de la foto)
  image?: string | null;           // WhatsApp: nombre del adjunto
  operation?: string | null;       // número de operación del voucher
  state: RowState;
  match_id?: string | null;        // movimiento ya existente con el que calza
  include: boolean;                // se importa o no (el usuario puede cambiarlo)
  tx_id?: string | null;           // id creado al importar
  // formato LucaBot (lo demás no los usa)
  key?: string; cat_text?: [string, string] | null; to_account_id?: string | null; passthrough?: boolean; payee?: string | null; orig_cents?: number; fx_rate?: number | null; installments?: number | null;
}

export interface ImportBatch {
  id: string; user_id: string; kind: ImportKind; filename: string; size_bytes: number; status: ImportStatus; stage: string | null;
  progress_done: number; progress_total: number; options: Record<string, unknown>; mapping: Record<string, unknown> | null;
  columns: unknown | null; rows: ImportRow[]; summary: Record<string, unknown>; error: string | null; imported_count: number;
  created_at: string; updated_at: string; imported_at: string | null; undone_at: string | null;
}

export async function createImportBatch(db: Db, userId: string, b: { kind: ImportKind; filename: string; size_bytes: number; options?: Record<string, unknown> }): Promise<ImportBatch> {
  return (await one<ImportBatch>(db, `insert into import_batches (user_id, kind, filename, size_bytes, options, stage) values ($1,$2,$3,$4,$5,'En cola') returning *`,
    [userId, b.kind, b.filename, b.size_bytes, JSON.stringify(b.options ?? {})]))!;
}

export async function findImportBatch(db: Db, userId: string, id: string): Promise<ImportBatch | null> {
  return one(db, `select * from import_batches where user_id = $1 and id = $2`, [userId, id]);
}

export async function listImportBatches(db: Db, userId: string): Promise<Omit<ImportBatch, 'rows' | 'columns'>[]> {
  return many(db, `select id, user_id, kind, filename, size_bytes, status, stage, progress_done, progress_total, options, mapping, summary, error, imported_count, created_at, updated_at, imported_at, undone_at
    from import_batches where user_id = $1 order by created_at desc limit 30`, [userId]);
}

export async function updateImportBatch(db: Db, id: string, p: Partial<{ status: ImportStatus; stage: string | null; progress_done: number; progress_total: number; mapping: unknown; columns: unknown; rows: ImportRow[]; summary: unknown; error: string | null; imported_count: number; imported_at: Date | null; undone_at: Date | null; options: unknown }>): Promise<void> {
  const fields: string[] = ['updated_at = now()'];
  const vals: unknown[] = [id];
  const set = (k: string, v: unknown, cast = '') => { vals.push(v); fields.push(`${k} = $${vals.length}${cast}`); };
  if (p.status !== undefined) set('status', p.status);
  if (p.stage !== undefined) set('stage', p.stage);
  if (p.progress_done !== undefined) set('progress_done', p.progress_done);
  if (p.progress_total !== undefined) set('progress_total', p.progress_total);
  if (p.mapping !== undefined) set('mapping', JSON.stringify(p.mapping), '::jsonb');
  if (p.columns !== undefined) set('columns', JSON.stringify(p.columns), '::jsonb');
  if (p.rows !== undefined) set('rows', JSON.stringify(p.rows), '::jsonb');
  if (p.summary !== undefined) set('summary', JSON.stringify(p.summary), '::jsonb');
  if (p.options !== undefined) set('options', JSON.stringify(p.options), '::jsonb');
  if (p.error !== undefined) set('error', p.error);
  if (p.imported_count !== undefined) set('imported_count', p.imported_count);
  if (p.imported_at !== undefined) set('imported_at', p.imported_at);
  if (p.undone_at !== undefined) set('undone_at', p.undone_at);
  await db.query(`update import_batches set ${fields.join(', ')} where id = $1`, vals);
}

export async function deleteImportBatch(db: Db, userId: string, id: string): Promise<boolean> {
  const r = await db.query(`delete from import_batches where user_id = $1 and id = $2 and status <> 'importado'`, [userId, id]);
  return (r.rowCount ?? 0) > 0;
}

/** Movimientos existentes del usuario en un rango (para conciliar: misma fecha ±1 día y mismo monto) */
export interface ExistingTx { id: string; type: TxType; amount_home_cents: number; day: string; merchant: string | null; account_id: string | null; import_batch_id: string | null; to_account_id?: string | null; import_key?: string | null }

export async function existingForReconcile(db: Db, userId: string, from: string, to: string, tz: string): Promise<ExistingTx[]> {
  return many(db, `select id, type, amount_home_cents, to_char(occurred_at at time zone $4, 'YYYY-MM-DD') as day, nullif(concat_ws(' ', payee, merchant), '') as merchant, account_id, import_batch_id, to_account_id, import_key
    from transactions where user_id = $1 and status <> 'por_confirmar' and amount_cents > 0 and occurred_at between $2 and $3`,
    [userId, dayStart(addDays(from, -1), tz), dayEnd(addDays(to, 1), tz), tz]);
}

/** Inserta las filas incluidas con source 'importado' y el id del lote. Devuelve las filas con tx_id. */
export async function insertImportRows(db: Db, userId: string, batchId: string, rows: ImportRow[], tz: string, toInstant: (date: string, time: string | null | undefined, tz: string) => Date): Promise<{ rows: ImportRow[]; count: number }> {
  let count = 0;
  const out: ImportRow[] = [];
  for (const r of rows) {
    if (!r.include || r.amount_cents <= 0 || r.tx_id) { out.push(r); continue; }
    const row = await createTx(db, userId, {
      type: r.type, amount_cents: r.amount_cents, currency: r.currency || 'PEN', account_id: r.account_id, category_id: r.type === 'gasto' ? r.category_id : (r.category_id ?? null),
      ...(r.type === 'gasto' && esTienda(r.description) ? { payee: r.description } : { merchant: r.description || null }), note: r.note ?? (r.image ? `Voucher ${r.image}` : null), occurred_at: toInstant(r.date, r.time, tz), source: 'importado',
      status: r.type === 'gasto' && !r.category_id ? 'por_clasificar' : 'confirmada'
    });
    await db.query(`update transactions set import_batch_id = $2 where id = $1`, [row.id, batchId]);
    count++;
    out.push({ ...r, tx_id: row.id });
  }
  return { rows: out, count };
}

export async function undoImportBatch(db: Db, userId: string, batchId: string): Promise<number> {
  const r = await db.query(`delete from transactions where user_id = $1 and import_batch_id = $2`, [userId, batchId]);
  return r.rowCount ?? 0;
}

/** Historial en formato LucaBot: inserta por bloques y mueve la apertura de cada cuenta para que el saldo de hoy quede igual (lo que el usuario puso es lo real).
 *  Devuelve cuánto movió cada saldo, para poder deshacerlo. */
export async function insertHistorial(db: Db, userId: string, batchId: string, rows: ImportRow[], tz: string, toInstant: (date: string, time: string | null | undefined, tz: string) => Date): Promise<{ rows: ImportRow[]; count: number; ajustes: Record<string, number> }> {
  const antes = new Map((await listAccounts(db, userId, true)).map((a) => [a.id, a.balance_cents]));
  const sel = rows.filter((r) => r.include && r.amount_cents > 0 && !r.tx_id); const ids = new Map<string, string>();
  for (let i = 0; i < sel.length; i += 500) {
    const data = sel.slice(i, i + 500).map((r) => ({ k: r.key ?? null, type: r.type, amount: r.orig_cents ?? r.amount_cents, cur: r.currency || 'PEN', fx: r.fx_rate ?? null, home: r.amount_cents, acc: r.account_id, dest: r.to_account_id ?? null, cat: r.category_id, merchant: r.description || null, payee: r.payee ?? null, note: r.note ?? null,
      at: toInstant(r.date, r.time, tz).toISOString(), status: r.type === 'gasto' && !r.category_id ? 'por_clasificar' : 'confirmada', hash: dedupeHash(r.amount_cents, r.account_id, r.payee ?? r.description), cuotas: r.installments ?? null, paso: !!r.passthrough }));
    const ins = await many<{ id: string; import_key: string }>(db, `insert into transactions (user_id, type, amount_cents, currency, fx_rate, amount_home_cents, account_id, to_account_id, category_id, merchant, payee, note, occurred_at, status, source, dedupe_hash, installments_total, installment_n, passthrough, import_key, import_batch_id)
      select $1, x.type, x.amount, x.cur, x.fx, x.home, x.acc, x.dest, x.cat, x.merchant, x.payee, x.note, x.at, x.status, 'importado', x.hash, x.cuotas, case when x.cuotas is null then null else 1 end, x.paso, x.k, $2
      from jsonb_to_recordset($3::jsonb) as x(k text, type text, amount bigint, cur text, fx numeric, home bigint, acc uuid, dest uuid, cat uuid, merchant text, payee text, note text, at timestamptz, status text, hash text, cuotas int, paso boolean) returning id, import_key`, [userId, batchId, JSON.stringify(data)]);
    for (const x of ins) ids.set(x.import_key, x.id);
  }
  const ajustes: Record<string, number> = {};
  for (const a of await listAccounts(db, userId, true)) { const d = a.balance_cents - (antes.get(a.id) ?? a.balance_cents); if (d && !a.linked_to) ajustes[a.id] = d; }
  await ajustarAperturas(db, userId, ajustes, -1);
  return { rows: rows.map((r) => (r.key && ids.has(r.key) ? { ...r, tx_id: ids.get(r.key)! } : r)), count: ids.size, ajustes };
}

export async function ajustarAperturas(db: Db, userId: string, ajustes: Record<string, number>, signo: 1 | -1): Promise<void> {
  for (const [id, d] of Object.entries(ajustes)) await db.query('update accounts set opening_balance_cents = opening_balance_cents + $3 where id = $1 and user_id = $2', [id, userId, signo * d]);
}
