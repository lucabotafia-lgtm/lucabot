// Frente home · "Foto del recibo" desde la web (A.5 #9): usa el mismo lector del bot (Gemini visión + categorizador por reglas).
// Sin Gemini, el movimiento queda Por confirmar con S/ 0 y nota "Foto de voucher (pendiente de leer)", igual que por WhatsApp.
import type { FastifyInstance } from 'fastify';
import { matchAccount, entrada, categoryIndex, listAccounts, listRules, createTx, principalAccount, todayYmd, atTime, resolveCard, parseDateHint, toCents, type UserRow, type TxRow } from '@lucabot/core';
import { usdRate } from '../env.js';
import { createGeminiClient, type GeminiClient } from '../bot/gemini.js';
import { categorize, pickAccount, withCaption, transferenciaPorTexto } from '../bot/categorize.js';
import { sugerirPorPersona } from '../bot/sugerir.js';
import { stripSymbols } from '../bot/rules-parser.js';

let cached: { key: string; client: GeminiClient | null } | null = null;
export function geminiFor(app: FastifyInstance): GeminiClient | null {
  const key = `${app.env.GEMINI_API_KEY ?? ''}|${app.env.GEMINI_MODEL}`;
  if (!cached || cached.key !== key) cached = { key, client: createGeminiClient(app.env.GEMINI_API_KEY, app.env.GEMINI_MODEL, app.log) };
  return cached.client;
}

export interface FotoInput { data: string; mime: string; caption?: string | null; account_id?: string | null }
export interface FotoResult { tx: TxRow; leida: boolean; mensaje: string }

/** Lee el recibo y crea el movimiento. `leida` = Gemini extrajo monto; si no, queda Por confirmar para completarlo a mano. */
export async function registrarFoto(app: FastifyInstance, user: UserRow, input: FotoInput, now = new Date()): Promise<FotoResult> {
  const db = app.db;
  const [accounts, idx, rules] = await Promise.all([listAccounts(db, user.id), categoryIndex(db, user.id), listRules(db, user.id)]);
  const tz = user.timezone;
  const today = todayYmd(now, tz);
  const gemini = geminiFor(app);
  const fallbackAccount = input.account_id ? accounts.find((a) => a.id === input.account_id) ?? null : principalAccount(accounts);
  const pendiente = async (note: string, mensaje: string): Promise<FotoResult> => {
    const tx = await createTx(db, user.id, { type: 'gasto', amount_cents: 0, account_id: fallbackAccount?.id ?? null, note, status: 'por_confirmar', source: 'whatsapp_foto', occurred_at: now });
    return { tx, leida: false, mensaje };
  };
  if (!gemini) return pendiente(input.caption ? `Foto: ${input.caption}` : 'Foto de voucher (pendiente de leer)', 'Guardé la foto como Por confirmar. Ponle monto y categoría para que entre a tu mes.');

  const context = { categories: idx.all.filter((c) => c.kind === 'gasto' && !idx.isHidden(c)).map((c) => idx.label(c.id)), accounts: accounts.map((a) => a.name), today };
  if (input.caption) input = { ...input, caption: entrada(input.caption, user) };
  const u = await gemini.understand({ text: input.caption ?? undefined, image: { data: input.data, mime: input.mime } }, context);
  const item = u?.intent === 'registrar' ? transferenciaPorTexto(withCaption(u.items, input.caption, idx), input.caption, accounts).find((i) => i.amount !== null && i.amount > 0) ?? null : null;
  if (!item) return pendiente(input.caption ? `Foto: ${input.caption}` : 'Foto de voucher (no se pudo leer)', 'No logré leer el voucher. Lo dejé Por confirmar: ponle el monto y el comercio.');

  const amount_cents = toCents(item.amount!);
  const currency = (item.currency ?? 'PEN').toUpperCase() === 'USD' ? 'USD' : 'PEN';
  const fx_rate = currency === 'USD' ? usdRate(user, app.env) : null;
  const card = !input.account_id && item.card_label && item.type === 'gasto' ? await resolveCard(db, user.id, item.card_label, accounts).catch(() => null) : null;
  const account = (input.account_id ? accounts.find((a) => a.id === input.account_id) : null) ?? (card?.status === 'ok' ? card.account : card?.provisional ?? null) ?? (item.type === 'transferencia' ? null : pickAccount(item, accounts));
  const cat = item.type === 'transferencia' ? { category: null } : categorize(item, idx, rules);
  const day = parseDateHint(item.date_hint, today) ?? today;
  const occurred = item.time_hint && /^\d{1,2}:\d{2}$/.test(item.time_hint) ? atTime(day, item.time_hint, tz) : day === today ? now : atTime(day, '12:00', tz);
  const merchant = item.merchant ? stripSymbols(item.merchant).trim().slice(0, 120) || null : null;
  const note = [item.note, item.operation_number ? `Op. ${item.operation_number}` : null].filter(Boolean).join(' · ') || null;
  if (item.type === 'transferencia') { // con las dos cuentas claras entra como transferencia; si no, sigue abajo
    const from = matchAccount(accounts, item.account_hint); const to = matchAccount(accounts, item.to_account_hint);
    if (from && to && from.id !== to.id) {
      const tx = await createTx(db, user.id, { type: 'transferencia', amount_cents, currency, fx_rate, account_id: from.id, to_account_id: to.id, category_id: null, merchant: null, note, occurred_at: occurred, status: 'por_confirmar', source: 'whatsapp_foto' });
      return { tx, leida: true, mensaje: `Leí un movimiento entre tus cuentas: ${from.name} → ${to.name}. Revisa y confirma.` };
    }
  }
  const type = item.type === 'ingreso' ? 'ingreso' : 'gasto'; // una transferencia leída de foto se guarda como gasto por confirmar: falta el destino
  const tx = await createTx(db, user.id, {
    type, amount_cents, currency, fx_rate, account_id: account?.id ?? fallbackAccount?.id ?? null, category_id: cat.category?.id ?? null,
    merchant, note, occurred_at: occurred, status: cat.category || type === 'ingreso' ? 'por_confirmar' : 'por_clasificar', source: 'whatsapp_foto'
  });
  const antes = type === 'gasto' && !cat.category ? await sugerirPorPersona(db, user.id, tx, idx) : null;
  return { tx, leida: true, mensaje: `Leí ${merchant ?? 'el voucher'}: ${currency === 'USD' ? 'US$' : 'S/.'} ${(amount_cents / 100).toFixed(2)}${cat.category ? ` · ${idx.label(cat.category.id)}` : antes ? ` · la vez pasada fue ${idx.label(antes.cat.id)}` : ' · sin categoría'}. Revisa y confirma.` };
}
