// Procesa un lote en segundo plano: lee el archivo, arma la vista previa y, si hay fotos y Gemini, las lee en cola con tope por minuto.
import type { FastifyInstance } from 'fastify';
import {
  categoryIndex, listAccounts, listRules, updateImportBatch, findImportBatch, existingForReconcile, atTime,
  type ImportRow, type ImportKind, type Db, type UserRow
} from '@lucabot/core';
import { usdRate } from '../env.js';
import { createGeminiClient, type GeminiClient } from '../bot/gemini.js';
import { listZip, readZipEntry, isZip } from './zip.js';
import { parseWhatsAppChat, attachmentKey, type WaChatMessage } from './whatsapp.js';
import { parseTable, detectColumns, applyMapping, type Mapping, type Table } from './tabla.js';
import { esFormatoLucaBot, rowsFromFormato, conciliarFormato } from './formato.js';
import { rowsFromChat, rowsFromTable, applyImageItem, reconcile, summarize, type PreviewCtx } from './preview.js';

const MAX_TABLE_ROWS = 5000;
const IMAGES_PER_MIN = Math.max(1, Number(process.env.IMPORT_IMAGES_PER_MIN ?? 12));

let gemini: GeminiClient | null | undefined;
function geminiOf(app: FastifyInstance): GeminiClient | null {
  if (gemini === undefined) gemini = createGeminiClient(app.env.GEMINI_API_KEY, app.env.GEMINI_MODEL, app.log);
  return gemini;
}

export async function previewCtx(db: Db, user: UserRow, defaultAccountId: string | null, fxUsdPen: number): Promise<PreviewCtx> {
  const [idx, rules, accounts] = await Promise.all([categoryIndex(db, user.id), listRules(db, user.id), listAccounts(db, user.id)]);
  return { idx, rules, accounts, defaultAccountId, fxUsdPen };
}

export function toInstant(date: string, time: string | null | undefined, tz: string): Date {
  return atTime(date, time && /^\d{2}:\d{2}$/.test(time) ? time : '12:00', tz);
}

export async function reconcileRows(db: Db, user: UserRow, rows: ImportRow[]): Promise<ImportRow[]> {
  const dates = rows.filter((r) => r.amount_cents > 0).map((r) => r.date).sort();
  if (!dates.length) return rows;
  const existing = await existingForReconcile(db, user.id, dates[0], dates[dates.length - 1], user.timezone);
  return reconcile(rows, existing);
}

/** Lanza el procesamiento sin esperar; el estado se consulta por GET /api/importar/lotes/:id */
export function startBatchJob(app: FastifyInstance, user: UserRow, batchId: string, kind: ImportKind, file: Buffer, filename: string): void {
  const p = processBatch(app, user, batchId, kind, file, filename).catch(async (e) => {
    app.log.warn({ err: (e as Error).message, batchId }, 'importar: lote falló');
    await updateImportBatch(app.db, batchId, { status: 'error', error: (e as Error).message, stage: null }).catch(() => undefined);
  });
  const tracked = p.finally(() => app.inflight.delete(tracked));
  app.inflight.add(tracked);
}

export async function processBatch(app: FastifyInstance, user: UserRow, batchId: string, kind: ImportKind, file: Buffer, filename: string): Promise<void> {
  const db = app.db;
  const batch = await findImportBatch(db, user.id, batchId);
  if (!batch) return;
  const opts = batch.options as { account_id?: string | null; signo?: 'normal' | 'invertido' };
  const ctx = await previewCtx(db, user, opts.account_id ?? null, usdRate(user, app.env));

  if (kind === 'whatsapp') {
    await updateImportBatch(db, batchId, { stage: 'Leyendo el chat' });
    let chatText: string | null = null;
    const images = new Map<string, () => Buffer>();
    if (isZip(file)) {
      const entries = listZip(file).filter((e) => !e.isDir);
      const txts = entries.filter((e) => /\.txt$/i.test(e.name)).sort((a, b) => b.size - a.size);
      if (!txts.length) throw new Error('El ZIP no trae el archivo .txt del chat. Exporta el chat desde WhatsApp (con o sin archivos).');
      chatText = readZipEntry(file, txts[0]).toString('utf8');
      for (const e of entries) if (/\.(jpe?g|png|webp)$/i.test(e.name) && e.size < 12 * 1024 * 1024) images.set(attachmentKey(e.name), () => readZipEntry(file, e));
    } else {
      chatText = file.toString('utf8');
    }
    const msgs = parseWhatsAppChat(chatText);
    if (!msgs.length) throw new Error('No reconocí el formato del chat. Debe ser el .txt que exporta WhatsApp (iOS o Android).');
    const built = rowsFromChat(msgs, ctx);
    let rows = await reconcileRows(db, user, built.rows);
    const pending = built.images.filter((x) => x.msg.image && x.msg.image !== 'omitida' && images.has(attachmentKey(x.msg.image)));
    const g = geminiOf(app);
    const summary = { ...summarize(rows), mensajes: msgs.length, fotos_en_zip: images.size, fotos_por_leer: g ? pending.length : 0, sin_gemini: !g && pending.length > 0 };
    await updateImportBatch(db, batchId, { rows, summary, progress_done: 0, progress_total: g ? pending.length : 0, stage: g && pending.length ? `Leyendo fotos 0/${pending.length}` : null, status: g && pending.length ? 'procesando' : 'listo' });
    if (!g || !pending.length) return;
    await readImages(app, user, batchId, rows, pending, images, ctx, g, msgs);
    return;
  }

  // tablas: Excel / CSV de gastos o estado de cuenta
  await updateImportBatch(db, batchId, { stage: 'Leyendo la tabla' });
  if (/\.pdf$/i.test(filename) || file.subarray(0, 5).toString() === '%PDF-') {
    const text = await pdfText(file);
    if (!text) throw new Error('Por ahora no leo PDF en este servidor. Descarga el estado de cuenta en Excel o CSV desde la web de tu banco y súbelo aquí.');
    throw new Error('El PDF se leyó como texto pero no tiene una tabla clara. Descárgalo en Excel o CSV desde la web de tu banco.');
  }
  const completa = parseTable(file, filename);
  if (esFormatoLucaBot(completa)) {
    const f = rowsFromFormato(completa, ctx.idx, ctx.accounts);
    const ds = f.rows.map((r) => r.date).sort();
    const rows = ds.length ? conciliarFormato(f.rows, await existingForReconcile(db, user.id, ds[0], ds[ds.length - 1], user.timezone), ctx.accounts) : f.rows;
    await updateImportBatch(db, batchId, { rows, options: { ...opts, formato: 'lucabot' }, summary: { ...summarize(rows), cuentas_faltan: f.faltan, categorias_faltan: f.sinCategoria, errores: f.errores }, status: 'listo', stage: null });
    return;
  }
  const table = completa.slice(0, MAX_TABLE_ROWS);
  if (table.length < 2) throw new Error('La tabla está vacía o no se pudo leer.');
  const det = detectColumns(table);
  const mapping: Mapping = { ...det.mapping, ...((batch.mapping ?? {}) as Partial<Mapping>) };
  const rows = await buildTableRows(db, user, table, mapping, ctx, kind, opts);
  await updateImportBatch(db, batchId, { columns: { columns: det.columns, table }, mapping, rows, summary: summarize(rows), status: 'listo', stage: null });
}

export async function buildTableRows(db: Db, user: UserRow, table: Table, mapping: Mapping, ctx: PreviewCtx, kind: ImportKind, opts: { account_id?: string | null; signo?: 'normal' | 'invertido' }): Promise<ImportRow[]> {
  const { rows: trs } = applyMapping(table, mapping, { signo: opts.signo ?? 'normal' });
  const forced = kind === 'estado_cuenta' ? opts.account_id ?? null : null;
  return reconcileRows(db, user, rowsFromTable(trs, ctx, forced));
}

async function pdfText(file: Buffer): Promise<string | null> {
  try {
    const mod = (await import('pdf-parse' as string)) as { default?: (b: Buffer) => Promise<{ text: string }> } & ((b: Buffer) => Promise<{ text: string }>);
    const fn = (mod.default ?? mod) as (b: Buffer) => Promise<{ text: string }>;
    const r = await fn(file);
    return r.text || null;
  } catch {
    return null;
  }
}

async function readImages(app: FastifyInstance, user: UserRow, batchId: string, rows: ImportRow[], pending: { msg: WaChatMessage; row_index: number }[], images: Map<string, () => Buffer>, ctx: PreviewCtx, g: GeminiClient, msgs: WaChatMessage[]): Promise<void> {
  const db = app.db;
  const context = { categories: ctx.idx.all.filter((c) => c.kind === 'gasto' && !ctx.idx.isHidden(c)).map((c) => ctx.idx.label(c.id)), accounts: ctx.accounts.map((a) => a.name), today: '' };
  const gap = Math.ceil(60000 / IMAGES_PER_MIN);
  let done = 0;
  for (const p of pending) {
    // ¿lo borraron mientras tanto?
    const cur = await findImportBatch(db, user.id, batchId);
    if (!cur || cur.status === 'deshecho' || cur.status === 'error') return;
    const t0 = Date.now();
    const key = attachmentKey(p.msg.image!);
    const buf = images.get(key)!();
    const mime = /\.png$/i.test(key) ? 'image/png' : /\.webp$/i.test(key) ? 'image/webp' : 'image/jpeg';
    const u = await g.understand({ image: { data: buf.toString('base64'), mime }, text: p.msg.text || undefined }, { ...context, today: p.msg.date });
    const item = u && u.intent === 'registrar' && u.items.length ? u.items[0] : null;
    rows[p.row_index] = applyImageItem(rows[p.row_index], item, ctx);
    done++;
    if (done % 5 === 0 || done === pending.length) {
      const rec = await reconcileRows(db, user, rows);
      rows.splice(0, rows.length, ...rec);
      await updateImportBatch(db, batchId, { rows, progress_done: done, stage: `Leyendo fotos ${done}/${pending.length}`, summary: { ...summarize(rows), mensajes: msgs.length, fotos_en_zip: images.size, fotos_por_leer: pending.length - done } });
    } else {
      await updateImportBatch(db, batchId, { progress_done: done, stage: `Leyendo fotos ${done}/${pending.length}` });
    }
    const wait = gap - (Date.now() - t0);
    if (wait > 0 && done < pending.length) await new Promise((r) => setTimeout(r, wait));
  }
  await updateImportBatch(db, batchId, { status: 'listo', stage: null, rows, summary: { ...summarize(rows), mensajes: msgs.length, fotos_en_zip: images.size, fotos_por_leer: 0 } });
}
