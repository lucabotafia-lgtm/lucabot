// Cerebro de LucaBot: recibe un IncomingMessage, entiende, actúa y responde por el transporte.
import {
  type Db, type UserRow, type Account, type CategoryIndex, type Rule, type TxRow, type TxStatus, type Tx,
  findUserByPhone, logWaMessage, countWaOut, wasWaMessageProcessed, listAccounts, categoryIndex, listRules, createRule, bumpRule,
  createTx, updateTx, deleteTx, toTx, lastWhatsappTx, findTx, findDuplicates, dedupeHash, listTx, listConfirmedRows, aggregateByDay,
  createPendingAction, getPendingAction, latestPendingAction, deletePendingAction, createLoginToken, monthSummary, type MonthSummary,
  todayYmd, parseDateHint, atTime, dayStart, dayEnd, addDays, timeLabel, formatMoney, color, colorEmoji, parseAmount, matchAccount, principalAccount, toCents, classifyAgg,
  createUser, redeemInvite
} from '@lucabot/core';
import { startOnboarding, pendingOnboarding, advanceOnboarding } from './onboarding.js';
import type { Env } from '../env.js';
import type { IncomingMessage, OutMessage, Transport, Button } from '../wa/types.js';
import { optionsOf } from '../wa/types.js';
import type { GeminiClient } from './gemini.js';
import { parseByRules, norm } from './rules-parser.js';
import { categorize, pickAccount, pickToAccount } from './categorize.js';
import { type Item, type Understanding, type QueryKind } from './understanding.js';
import { upcomingCommitments } from '../services/views.js';
import * as F from './format.js';

export interface Logger { info: (o: unknown, m?: string) => void; warn: (o: unknown, m?: string) => void; error: (o: unknown, m?: string) => void }

export interface BotDeps { db: Db; env: Env; transport: Transport; gemini: GeminiClient | null; log: Logger; now?: () => Date }

interface Prepared {
  type: 'gasto' | 'ingreso' | 'transferencia';
  amount_cents: number;
  account_id: string | null;
  to_account_id: string | null;
  category_id: string | null;
  merchant: string | null;
  note: string | null;
  occurred_at: string; // ISO
  status: TxStatus;
  installments_total: number | null;
  source: 'whatsapp_texto' | 'whatsapp_foto';
  label: string;       // "Comida › Cafés"
  account_name: string | null;
  rule_id?: string;
}

interface Ctx { user: UserRow; accounts: Account[]; idx: CategoryIndex; rules: Rule[]; msg: IncomingMessage; tz: string; today: string }

const UNKNOWN_TEXT = 'Hola 👋 Soy LucaBot. Esta es una beta privada; pídele acceso a Brandon';
const INVITE_TEXT = 'Hola 👋 Soy LucaBot. Para entrar necesitas un código de invitación. Escríbelo aquí.';
const INVITE_BAD = 'Ese código no es válido o ya venció. Revisa y escríbelo de nuevo.';
const MAX_BUTTONS = 3;

export class Bot {
  constructor(private d: BotDeps) {}

  private now(): Date {
    return this.d.now ? this.d.now() : new Date();
  }

  // ---------- entrada ----------
  async handle(msg: IncomingMessage): Promise<void> {
    const { db, log } = this.d;
    if (await wasWaMessageProcessed(db, msg.id)) {
      log.info({ wa_id: msg.id }, 'mensaje repetido, se ignora');
      return;
    }
    let user = await findUserByPhone(db, msg.phone);
    await logWaMessage(db, { user_id: user?.id ?? null, phone: msg.phone, direction: 'in', wa_id: msg.id, kind: msg.kind, body: msg.text ?? null, payload: stripImageData(msg.raw) });
    if (this.d.transport.markRead && msg.channel === 'meta') await this.d.transport.markRead(msg.id).catch(() => undefined);
    if (!user) {
      user = await this.admit(msg);
      if (!user) return;
      const first = await startOnboarding(db, user);
      return this.send(msg.phone, user.id, first);
    }
    const onboarding = await pendingOnboarding(db, user.id);
    if (onboarding) {
      const out = await advanceOnboarding(db, user, onboarding, { text: msg.text, buttonId: msg.button?.id });
      return this.send(msg.phone, user.id, out);
    }

    const [accounts, idx, rules] = await Promise.all([listAccounts(db, user.id), categoryIndex(db, user.id), listRules(db, user.id)]);
    const ctx: Ctx = { user, accounts, idx, rules, msg, tz: user.timezone, today: todayYmd(this.now(), user.timezone) };
    try {
      await this.dispatch(ctx);
    } catch (e) {
      log.error({ err: (e as Error).message, stack: (e as Error).stack?.split('\n').slice(0, 3) }, 'error procesando mensaje');
      await this.saveUnparsed(ctx, 'Tuve un problema procesando tu mensaje.');
    }
  }

  /** Número desconocido según ACCESS_MODE: cerrado → aviso una vez; invitacion → pide/valida código; abierto → crea el usuario */
  private async admit(msg: IncomingMessage): Promise<UserRow | null> {
    const { db, env } = this.d;
    const mode = env.ACCESS_MODE;
    const name = (msg.profileName ?? '').trim().slice(0, 40) || 'Nuevo';
    if (mode === 'abierto') return createUser(db, { phone: msg.phone, name });
    if (mode === 'invitacion') {
      const text = (msg.text ?? '').trim();
      const already = (await countWaOut(db, msg.phone)) > 0;
      if (text && (await redeemInvite(db, text))) return createUser(db, { phone: msg.phone, name });
      await this.send(msg.phone, null, { text: already ? INVITE_BAD : INVITE_TEXT });
      return null;
    }
    if ((await countWaOut(db, msg.phone)) === 0) await this.send(msg.phone, null, { text: UNKNOWN_TEXT });
    return null;
  }

  private async dispatch(ctx: Ctx): Promise<void> {
    const { msg } = ctx;
    if (msg.kind === 'audio') return this.reply(ctx, { text: '🎙️ Los audios llegan pronto. Por ahora escríbeme el gasto, por ejemplo "café 12".' });
    if (msg.kind === 'other') return this.reply(ctx, { text: 'Ese tipo de mensaje aún no lo leo. Escríbeme el gasto o mándame la foto del voucher.' });
    if (msg.kind === 'interactive' && msg.button) return this.handleButton(ctx, msg.button.id);
    if (msg.kind === 'image') return this.handleImage(ctx);

    const text = (msg.text ?? '').trim();
    if (!text) return this.reply(ctx, F.menuMessage());

    // respuesta numerada o por título a los últimos botones ofrecidos (Twilio / sin interactivos)
    const mapped = await this.mapTextToButton(ctx, text);
    if (mapped) return this.handleButton(ctx, mapped.id);

    // ¿estaba esperando un monto?
    const waitingAmount = await latestPendingAction<{ item: Item; source: Prepared['source'] }>(this.d.db, ctx.user.id, 'pregunta_monto');
    if (waitingAmount) {
      const amount = parseAmount(text.replace(/soles?$/i, '').trim());
      if (amount !== null && amount > 0) {
        await deletePendingAction(this.d.db, ctx.user.id, waitingAmount.id);
        return this.registerItems(ctx, [{ ...waitingAmount.payload.item, amount }], waitingAmount.payload.source);
      }
    }

    const u = await this.understand(ctx, { text });
    return this.act(ctx, u, text, 'whatsapp_texto');
  }

  private async act(ctx: Ctx, u: Understanding, text: string, source: Prepared['source']): Promise<void> {
    switch (u.intent) {
      case 'consulta': return this.query(ctx, u.query?.kind ?? 'menu');
      case 'ayuda': return this.reply(ctx, F.ayudaMessage(ctx.user.name));
      case 'deshacer': return this.undo(ctx);
      case 'confirmar': return this.confirmByText(ctx, u.confirm ?? 'si');
      case 'corregir': return u.correction ? this.correct(ctx, u.correction) : this.saveUnparsed(ctx, 'No entendí qué corregir.');
      case 'registrar': return u.items.length ? this.registerItems(ctx, u.items, source) : this.saveUnparsed(ctx);
      default: return this.saveUnparsed(ctx);
    }
  }

  // ---------- entendimiento ----------
  private async understand(ctx: Ctx, input: { text?: string; image?: { data: string; mime: string } }): Promise<Understanding> {
    const context = { categories: ctx.idx.all.filter((c) => c.kind === 'gasto').map((c) => ctx.idx.label(c.id)), accounts: ctx.accounts.map((a) => a.name), today: ctx.today };
    if (this.d.gemini) {
      const g = await this.d.gemini.understand(input, context);
      if (g) return g;
    }
    if (input.text) return parseByRules(input.text);
    return { intent: 'otro', items: [], source: 'reglas' };
  }

  // ---------- imágenes ----------
  private async handleImage(ctx: Ctx): Promise<void> {
    const img = ctx.msg.image!;
    let media: { data: string; mime: string } | null = null;
    if (this.d.transport.downloadMedia) media = await this.d.transport.downloadMedia(img).catch(() => null);
    if (!media || !this.d.gemini) {
      await createTx(this.d.db, ctx.user.id, { type: 'gasto', amount_cents: 0, account_id: principalAccount(ctx.accounts)?.id ?? null, note: img.caption ? `Foto: ${img.caption}` : 'Foto de voucher (pendiente de leer)', status: 'por_confirmar', source: 'whatsapp_foto', wa_message_id: ctx.msg.id, occurred_at: this.now() });
      return this.reply(ctx, { text: '📸 Recibí la foto y la dejé *Por confirmar*. Escríbeme el monto y el comercio (ej. "Plaza Vea 85 con la tarjeta") y lo registro.' });
    }
    const u = await this.understand(ctx, { text: img.caption, image: media });
    if (u.intent === 'registrar' && u.items.length) return this.registerItems(ctx, u.items, 'whatsapp_foto');
    await createTx(this.d.db, ctx.user.id, { type: 'gasto', amount_cents: 0, account_id: principalAccount(ctx.accounts)?.id ?? null, note: img.caption ? `Foto: ${img.caption}` : 'Foto de voucher (no se pudo leer)', status: 'por_confirmar', source: 'whatsapp_foto', wa_message_id: ctx.msg.id, occurred_at: this.now() });
    return this.reply(ctx, { text: 'No logré leer el voucher 😕 Lo dejé *Por confirmar*. Escríbeme el monto y el comercio y lo registro.' });
  }

  // ---------- registro ----------
  private async prepare(ctx: Ctx, item: Item, source: Prepared['source']): Promise<Prepared> {
    const amount_cents = item.amount !== null ? toCents(item.amount) : 0;
    const account = item.type === 'transferencia' ? matchAccount(ctx.accounts, item.account_hint) ?? ctx.accounts.find((a) => a.kind === 'gastar' && a.type === 'debito') ?? principalAccount(ctx.accounts) : pickAccount(item, ctx.accounts);
    const to = item.type === 'transferencia' ? pickToAccount(item, ctx.accounts) : null;
    const cat = item.type === 'transferencia' ? { category: null, via: 'ninguna' as const } : categorize(item, ctx.idx, ctx.rules);
    const day = parseDateHint(item.date_hint, ctx.today) ?? ctx.today;
    let occurred: Date;
    if (item.time_hint && /^\d{1,2}:\d{2}$/.test(item.time_hint)) occurred = atTime(day, item.time_hint, ctx.tz);
    else if (day === ctx.today) occurred = this.now();
    else occurred = atTime(day, '12:00', ctx.tz);
    const status: TxStatus = item.type === 'gasto' && !cat.category ? 'por_clasificar' : 'confirmada';
    const note = [item.note, item.operation_number ? `Op. ${item.operation_number}` : null].filter(Boolean).join(' · ') || null;
    return {
      type: item.type, amount_cents, account_id: account?.id ?? null, to_account_id: to?.id ?? null, category_id: cat.category?.id ?? null,
      merchant: item.merchant ?? null, note, occurred_at: occurred.toISOString(), status, installments_total: item.installments ?? null, source,
      label: cat.category ? ctx.idx.label(cat.category.id) : 'Por clasificar', account_name: account?.name ?? null, rule_id: cat.rule?.id
    };
  }

  private async registerItems(ctx: Ctx, items: Item[], source: Prepared['source']): Promise<void> {
    const prepared: Prepared[] = [];
    for (const it of items) prepared.push(await this.prepare(ctx, it, source));

    // falta monto → preguntar
    const sinMonto = prepared.findIndex((p) => p.amount_cents <= 0);
    if (sinMonto >= 0) {
      const item = items[sinMonto];
      await createPendingAction(this.d.db, ctx.user.id, 'pregunta_monto', { item, source });
      const que = item.merchant ? `el ${item.merchant.toLowerCase()}` : 'ese gasto';
      return this.reply(ctx, { text: `¿Cuánto fue ${que}? Escríbeme solo el monto, por ejemplo "12".` });
    }

    if (prepared.length === 1) {
      const p = prepared[0];
      if (p.type === 'transferencia' && !p.to_account_id) return this.reply(ctx, { text: 'No encontré la cuenta de destino. Dime a cuál, por ejemplo "pasé 500 a Ahorro BCP".' });
      // duplicado
      if (p.type === 'gasto') {
        const dups = await findDuplicates(this.d.db, ctx.user.id, dedupeHash(p.amount_cents, p.account_id, p.merchant), new Date(p.occurred_at));
        if (dups.length) {
          const pa = await createPendingAction(this.d.db, ctx.user.id, 'duplicado', { prepared: p, existing_id: dups[0].id });
          const when = todayYmd(dups[0].occurred_at, ctx.tz) === ctx.today ? `hoy a las ${timeLabel(dups[0].occurred_at, ctx.tz)}` : `el ${todayYmd(dups[0].occurred_at, ctx.tz)} a las ${timeLabel(dups[0].occurred_at, ctx.tz)}`;
          return this.reply(ctx, {
            text: `Ya lo tenía registrado ${when}: ${dups[0].merchant ?? p.merchant ?? 'gasto'} · ${F.S(p.amount_cents)}. ¿Es otro pago igual?`,
            buttons: [{ id: `pa:${pa.id}:mismo`, title: 'No, es el mismo' }, { id: `pa:${pa.id}:otro`, title: 'Sí, es otro' }]
          });
        }
      }
      const tx = await this.insert(ctx, p);
      return this.replyRegistered(ctx, tx, p);
    }

    // varios → confirmar en lote
    const total = prepared.reduce((s, p) => s + p.amount_cents, 0);
    const pa = await createPendingAction(this.d.db, ctx.user.id, 'registrar_multi', { items: prepared });
    const lines = prepared.map((p, i) => `${i + 1}. ${p.merchant ?? p.label} · ${F.S(p.amount_cents)} · ${p.account_name ?? ''}${p.type === 'gasto' ? ` · ${p.label}` : p.type === 'ingreso' ? ' · Ingreso' : ' · Transferencia'}`);
    const n = prepared.length;
    return this.reply(ctx, {
      text: `Entendí ${n} ${n === 1 ? 'movimiento' : 'gastos'} · ${F.S(total)}\n${lines.join('\n')}`,
      buttons: [{ id: `pa:${pa.id}:si`, title: `Sí, los ${n}` }, { id: `pa:${pa.id}:corregir`, title: 'Corregir uno' }, { id: `pa:${pa.id}:despues`, title: 'Después' }]
    });
  }

  private async insert(ctx: Ctx, p: Prepared, statusOverride?: TxStatus): Promise<TxRow> {
    const row = await createTx(this.d.db, ctx.user.id, {
      type: p.type, amount_cents: p.amount_cents, account_id: p.account_id, to_account_id: p.to_account_id, category_id: p.category_id,
      merchant: p.merchant, note: p.note, occurred_at: p.occurred_at, status: statusOverride ?? p.status, source: p.source, wa_message_id: ctx.msg.id,
      installments_total: p.installments_total, installment_n: p.installments_total ? 1 : null
    });
    if (p.rule_id) await bumpRule(this.d.db, p.rule_id);
    return row;
  }

  private async replyRegistered(ctx: Ctx, row: TxRow, p: Prepared): Promise<void> {
    const tx = toTx(row);
    const s = await monthSummary(this.d.db, ctx.user, this.now());
    const extra: string[] = [];
    if (tx.type === 'gasto' && tx.status === 'confirmada' && p.category_id) extra.push(...this.impactLines(s, p.category_id, p.amount_cents, ctx.user.income_variable));
    if (tx.type === 'ingreso') extra.push(`Libre para gastar: ${F.S(s.libre_cents)} (${F.S(s.libre_per_day_cents)} por día)`);
    if (tx.type === 'transferencia') extra.push(`Disponible ${F.S(s.money.disponible_cents)} · Ahorrado ${F.S(s.money.ahorrado_cents)}`);
    const buttons: Button[] = [{ id: `undo:${tx.id}`, title: 'Deshacer' }];
    if (tx.type === 'gasto') buttons.push({ id: `cat:${tx.id}`, title: 'Cambiar categoría' });
    return this.reply(ctx, { text: F.registeredText(tx, p.label, F.hoyLine(s), extra), buttons });
  }

  /** "🟡 Comida al 80 %" cuando la categoría cruza el 70 % o el 90 % del tope del mes con este gasto */
  private impactLines(s: MonthSummary, categoryId: string, amountCents: number, variable: boolean): string[] {
    const root = s.idx.root(categoryId);
    if (!root) return [];
    const limit = s.budgets.get(root.id);
    if (!limit) return [];
    const after = s.spent_by_category.get(root.id) ?? 0;
    const before = after - amountCents;
    const pctAfter = Math.round((after / limit) * 100);
    const pctBefore = Math.round((before / limit) * 100);
    const [y, r] = variable ? [60, 80] : [70, 90];
    const cAfter = color(pctAfter, variable);
    if (pctAfter >= 100 && pctBefore < 100) return [`🔴 ${root.name} superó el tope del mes (${pctAfter} %)`];
    if (pctAfter >= r && pctBefore < r) return [`🔴 ${root.name} al ${pctAfter} %`];
    if (pctAfter >= y && pctBefore < y) return [`${colorEmoji(cAfter)} ${root.name} al ${pctAfter} %`];
    return [];
  }

  // ---------- botones ----------
  private async mapTextToButton(ctx: Ctx, text: string): Promise<Button | null> {
    const t = norm(text);
    const last = await this.lastOptions(ctx.msg.phone);
    if (!last) return null;
    const idx = /^[1-9]$/.test(t) ? Number(t) - 1 : /^(opcion|opción)\s+([1-9])$/.test(t) ? Number(t.match(/([1-9])$/)![1]) - 1 : -1;
    if (idx >= 0 && idx < last.length) return last[idx];
    const byTitle = last.find((o) => norm(o.title) === t);
    return byTitle ?? null;
  }

  private async lastOptions(phone: string): Promise<Button[] | null> {
    const r = await this.d.db.query<{ payload: { options?: Button[] } }>(
      `select payload from wa_messages where phone = $1 and direction = 'out' and created_at > now() - interval '2 hours' order by id desc limit 1`, [phone]);
    const opts = r.rows[0]?.payload?.options;
    return opts?.length ? opts : null;
  }

  private async handleButton(ctx: Ctx, id: string): Promise<void> {
    const [kind, a, b] = id.split(':');
    const db = this.d.db;
    if (kind === 'q') return this.query(ctx, a as QueryKind);
    if (kind === 'undo') {
      const row = await findTx(db, ctx.user.id, a);
      if (!row) return this.reply(ctx, { text: 'Ese movimiento ya no existe.' });
      await deleteTx(db, ctx.user.id, a);
      return this.reply(ctx, { text: `↩️ Listo, borré ${row.merchant ?? row.cat_name ?? 'el movimiento'} · ${F.S(row.amount_home_cents)}.` });
    }
    if (kind === 'cat') {
      const row = await findTx(db, ctx.user.id, a);
      if (!row) return this.reply(ctx, { text: 'Ese movimiento ya no existe.' });
      const roots = ctx.idx.roots('gasto').filter((c) => c.id !== row.category_id).slice(0, 10);
      return this.reply(ctx, {
        text: `¿En qué categoría va ${row.merchant ?? 'este gasto'} · ${F.S(row.amount_home_cents)}?`,
        list: { button: 'Elegir categoría', rows: roots.map((c) => ({ id: `setcat:${row.id}:${c.id}`, title: `${c.emoji} ${c.name}` })) }
      });
    }
    if (kind === 'setcat') {
      const cat = ctx.idx.get(b);
      const row = cat ? await updateTx(db, ctx.user.id, a, { category_id: cat.id }) : null;
      if (!row || !cat) return this.reply(ctx, { text: 'No pude cambiar la categoría.' });
      if (row.merchant) {
        const exists = ctx.rules.some((r) => r.match_kind === 'comercio' && norm(r.match_value) === norm(row.merchant!));
        if (!exists) await createRule(db, ctx.user.id, { match_kind: 'comercio', match_value: row.merchant, category_id: cat.id });
      }
      const s = await monthSummary(db, ctx.user, this.now());
      return this.reply(ctx, { text: `✅ ${row.merchant ?? 'Gasto'} ahora es ${ctx.idx.label(cat.id)}.${row.merchant ? ` Lo recordaré para la próxima.` : ''}\n${F.hoyLine(s)}` });
    }
    if (kind === 'pa') {
      const pa = await getPendingAction<Record<string, unknown>>(db, ctx.user.id, a);
      if (!pa) return this.reply(ctx, { text: 'Esa acción ya venció o ya la resolvimos. Si quieres, escríbeme el gasto de nuevo.' });
      return this.resolvePending(ctx, pa.id, pa.kind, pa.payload, b);
    }
    return this.reply(ctx, { text: 'No reconocí esa opción.' });
  }

  private async resolvePending(ctx: Ctx, paId: string, kind: string, payload: Record<string, unknown>, choice: string): Promise<void> {
    const db = this.d.db;
    if (kind === 'registrar_multi') {
      const items = payload.items as Prepared[];
      if (choice === 'si') {
        await deletePendingAction(db, ctx.user.id, paId);
        const rows: TxRow[] = [];
        for (const p of items) rows.push(await this.insert(ctx, p));
        const s = await monthSummary(db, ctx.user, this.now());
        const total = items.reduce((t, p) => t + p.amount_cents, 0);
        const porClasificar = rows.filter((r) => r.status === 'por_clasificar').length;
        const lines = [`✅ Registré ${rows.length} movimientos · ${F.S(total)}`, F.hoyLine(s)];
        if (porClasificar) lines.push(`${porClasificar} quedó${porClasificar > 1 ? 'aron' : ''} *Por clasificar* (los ves con /pendientes).`);
        return this.reply(ctx, { text: lines.join('\n'), buttons: [{ id: 'q:dia', title: 'Ver hoy' }] });
      }
      if (choice === 'despues') {
        await deletePendingAction(db, ctx.user.id, paId);
        for (const p of items) await this.insert(ctx, p, 'por_confirmar');
        return this.reply(ctx, { text: `Ok, dejé los ${items.length} como *Por confirmar*. Los confirmas con un toque en la web (/web) o con /pendientes.` });
      }
      if (choice === 'corregir') {
        await deletePendingAction(db, ctx.user.id, paId);
        const ids: string[] = [];
        for (const p of items) ids.push((await this.insert(ctx, p, 'por_confirmar')).id);
        await createPendingAction(db, ctx.user.id, 'confirmar_lote', { tx_ids: ids });
        return this.reply(ctx, { text: `Dime cuál cambio, por ejemplo "cambia el ${(items[0].merchant ?? 'café').toLowerCase()} a 10" o "el taxi era con efectivo". Cuando esté bien, respóndeme *listo* y los confirmo.` });
      }
    }
    if (kind === 'duplicado') {
      await deletePendingAction(db, ctx.user.id, paId);
      if (choice === 'mismo') return this.reply(ctx, { text: 'Perfecto, no lo repito 👍' });
      const p = payload.prepared as Prepared;
      const row = await this.insert(ctx, p);
      return this.replyRegistered(ctx, row, p);
    }
    if (kind === 'confirmar_lote') {
      await deletePendingAction(db, ctx.user.id, paId);
      const ids = payload.tx_ids as string[];
      let n = 0;
      for (const id of ids) {
        const row = await findTx(db, ctx.user.id, id);
        if (row && row.status === 'por_confirmar') { await updateTx(db, ctx.user.id, id, { status: row.category_id || row.type !== 'gasto' ? 'confirmada' : 'por_clasificar' }); n++; }
      }
      const s = await monthSummary(db, ctx.user, this.now());
      return this.reply(ctx, { text: `✅ Confirmé ${n} movimientos.\n${F.hoyLine(s)}` });
    }
    await deletePendingAction(db, ctx.user.id, paId);
    return this.reply(ctx, { text: 'Listo.' });
  }

  /** "sí" / "no" escritos sin botón: aplican a la última acción pendiente */
  private async confirmByText(ctx: Ctx, confirm: 'si' | 'no'): Promise<void> {
    const pa = await latestPendingAction<Record<string, unknown>>(this.d.db, ctx.user.id);
    if (!pa) return this.reply(ctx, confirm === 'si' ? { text: '👍' } : { text: 'Ok. Si quieres cambiar algo, dime por ejemplo "no, eran 30" o "deshacer".' });
    if (pa.kind === 'registrar_multi') return this.resolvePending(ctx, pa.id, pa.kind, pa.payload, confirm === 'si' ? 'si' : 'despues');
    if (pa.kind === 'duplicado') return this.resolvePending(ctx, pa.id, pa.kind, pa.payload, confirm === 'si' ? 'otro' : 'mismo');
    if (pa.kind === 'confirmar_lote') return this.resolvePending(ctx, pa.id, pa.kind, pa.payload, 'si');
    if (pa.kind === 'pregunta_monto') {
      await deletePendingAction(this.d.db, ctx.user.id, pa.id);
      return this.reply(ctx, { text: confirm === 'si' ? 'Dime el monto y lo registro.' : 'Ok, lo dejo.' });
    }
    return this.reply(ctx, { text: '👍' });
  }

  // ---------- correcciones ----------
  private async correct(ctx: Ctx, c: NonNullable<Understanding['correction']>): Promise<void> {
    const db = this.d.db;
    const target = c.target ? await lastWhatsappTx(db, ctx.user.id, 24, c.target) : null;
    const row = target ?? (await lastWhatsappTx(db, ctx.user.id, 2));
    if (!row) return this.reply(ctx, { text: c.target ? `No encuentro un movimiento reciente de "${c.target}".` : 'No encuentro un movimiento reciente (últimas 2 horas) para corregir. Puedes editarlo en la web con /web.' });
    let updated: TxRow | null = null;
    let what = '';
    if (c.field === 'amount') {
      const amount = parseAmount(c.value);
      if (amount === null || amount <= 0) return this.reply(ctx, { text: 'No entendí el monto nuevo.' });
      updated = await updateTx(db, ctx.user.id, row.id, { amount_cents: toCents(amount) });
      what = `ahora es ${F.S(toCents(amount))}`;
    } else if (c.field === 'date') {
      const day = parseDateHint(c.value, ctx.today);
      if (!day) return this.reply(ctx, { text: 'No entendí la fecha. Prueba "era de ayer" o "era del 10/04".' });
      const hhmm = timeLabel(row.occurred_at, ctx.tz).padStart(5, '0');
      updated = await updateTx(db, ctx.user.id, row.id, { occurred_at: atTime(day, hhmm, ctx.tz) });
      what = `quedó con fecha ${F.capital(day === addDays(ctx.today, -1) ? 'ayer' : day)}`;
    } else if (c.field === 'category') {
      const cat = ctx.idx.byName(c.value, row.type === 'ingreso' ? 'ingreso' : 'gasto') ?? categorize({ type: row.type, amount: null, currency: 'PEN', merchant: c.value }, ctx.idx, ctx.rules).category;
      if (!cat) return this.reply(ctx, { text: `No encontré la categoría "${c.value}". Usa el botón *Cambiar categoría* para elegirla de la lista.`, buttons: [{ id: `cat:${row.id}`, title: 'Cambiar categoría' }] });
      updated = await updateTx(db, ctx.user.id, row.id, { category_id: cat.id });
      what = `ahora es ${ctx.idx.label(cat.id)}`;
    } else if (c.field === 'account') {
      const acc = matchAccount(ctx.accounts, c.value);
      if (!acc) return this.reply(ctx, { text: `No encontré la cuenta "${c.value}". Tus cuentas: ${ctx.accounts.map((a) => a.name).join(', ')}.` });
      updated = await updateTx(db, ctx.user.id, row.id, { account_id: acc.id });
      what = `ahora salió de ${acc.name}`;
    }
    if (!updated) return this.reply(ctx, { text: 'No pude aplicar la corrección.' });
    const s = await monthSummary(db, ctx.user, this.now());
    const name = updated.merchant ?? updated.cat_name ?? 'El movimiento';
    const lines = [`✏️ ${name} ${what}.`];
    if (updated.type === 'gasto' && updated.status === 'confirmada') lines.push(F.hoyLine(s));
    return this.reply(ctx, { text: lines.join('\n'), buttons: [{ id: `undo:${updated.id}`, title: 'Deshacer' }] });
  }

  private async undo(ctx: Ctx): Promise<void> {
    const row = await lastWhatsappTx(this.d.db, ctx.user.id, 24);
    if (!row) return this.reply(ctx, { text: 'No encuentro un movimiento reciente para deshacer.' });
    await deleteTx(this.d.db, ctx.user.id, row.id);
    const s = await monthSummary(this.d.db, ctx.user, this.now());
    return this.reply(ctx, { text: `↩️ Borré ${row.merchant ?? row.cat_name ?? 'el último movimiento'} · ${F.S(row.amount_home_cents)}.\n${F.hoyLine(s)}` });
  }

  // ---------- consultas ----------
  private async query(ctx: Ctx, kind: QueryKind): Promise<void> {
    const db = this.d.db;
    const now = this.now();
    switch (kind) {
      case 'menu': return this.reply(ctx, F.menuMessage());
      case 'ayuda': return this.reply(ctx, F.ayudaMessage(ctx.user.name));
      case 'web': {
        const token = await createLoginToken(db, ctx.user.id, 15);
        const url = `${this.d.env.WEB_URL.replace(/\/$/, '')}/entrar/${token}`;
        return this.reply(ctx, { text: `🔗 Tu acceso a la web (vale 15 minutos, un solo uso):\n${url}` });
      }
      case 'saldo': return this.reply(ctx, { text: F.saldoText(await monthSummary(db, ctx.user, now)), buttons: [{ id: 'q:libre', title: 'Libre para gastar' }, { id: 'q:mes', title: 'Ver mes' }] });
      case 'libre': return this.reply(ctx, { text: F.libreText(await monthSummary(db, ctx.user, now)), buttons: [{ id: 'q:compromisos', title: 'Compromisos' }] });
      case 'dia': {
        const s = await monthSummary(db, ctx.user, now);
        const rows = await listConfirmedRows(db, ctx.user.id, dayStart(ctx.today, ctx.tz), dayEnd(ctx.today, ctx.tz));
        return this.reply(ctx, { text: F.diaText(s, rows, ctx.tz), buttons: [{ id: 'q:7dias', title: '7 días' }, { id: 'q:mes', title: 'Mes' }] });
      }
      case '7dias': {
        const from = addDays(ctx.today, -6);
        const aggs = await aggregateByDay(db, ctx.user.id, ctx.tz, dayStart(from, ctx.tz), dayEnd(ctx.today, ctx.tz));
        const byDay = new Map<string, number>();
        const byCat = new Map<string, number>();
        let total = 0;
        for (const a of aggs) {
          if (a.type !== 'gasto') continue;
          total += a.amount_cents;
          byDay.set(a.day, (byDay.get(a.day) ?? 0) + a.amount_cents);
          const root = classifyAgg(a, ctx.idx).root ?? 'sin';
          byCat.set(root, (byCat.get(root) ?? 0) + a.amount_cents);
        }
        const days = Array.from({ length: 7 }, (_, i) => addDays(from, i)).map((d) => ({ day: d, spent: byDay.get(d) ?? 0 }));
        const top = [...byCat.entries()].sort((x, y) => y[1] - x[1]).slice(0, 3).map(([id, amount]) => ({ name: ctx.idx.get(id)?.name ?? 'Por clasificar', amount }));
        return this.reply(ctx, { text: F.sieteDiasText(ctx.user, days, total, top), buttons: [{ id: 'q:mes', title: 'Ver mes' }] });
      }
      case 'mes': return this.reply(ctx, { text: F.mesText(await monthSummary(db, ctx.user, now)), buttons: [{ id: 'q:libre', title: 'Libre para gastar' }, { id: 'q:compromisos', title: 'Compromisos' }] });
      case 'pendientes': {
        const s = await monthSummary(db, ctx.user, now);
        const rows = (await listTx(db, ctx.user.id, ctx.tz, { status: ['por_confirmar', 'por_clasificar'], limit: 20 })).rows;
        return this.reply(ctx, { text: F.pendientesText(s, rows, ctx.tz, this.d.env.WEB_URL), buttons: s.pending.total ? [{ id: 'q:web', title: 'Abrir web' }] : undefined });
      }
      case 'compromisos': {
        const items = await upcomingCommitments(db, ctx.user, 30, now);
        return this.reply(ctx, { text: F.compromisosText(items, items.length), buttons: [{ id: 'q:libre', title: 'Libre para gastar' }] });
      }
    }
  }

  // ---------- nunca perder un mensaje ----------
  private async saveUnparsed(ctx: Ctx, prefix = 'No entendí del todo 🤔'): Promise<void> {
    const text = ctx.msg.text?.trim();
    if (!text || ctx.msg.kind === 'interactive') return this.reply(ctx, { text: `${prefix} Escríbeme el gasto así: "café 12 con yape", o /menu para ver opciones.` });
    const amount = parseAmount((text.match(/\d+(?:[.,]\d{1,2})?/) ?? [''])[0]);
    await createTx(this.d.db, ctx.user.id, {
      type: 'gasto', amount_cents: amount && amount > 0 ? toCents(amount) : 0, account_id: principalAccount(ctx.accounts)?.id ?? null,
      note: text, status: 'por_confirmar', source: 'whatsapp_texto', wa_message_id: ctx.msg.id, occurred_at: this.now()
    });
    return this.reply(ctx, { text: `${prefix} Lo dejé *Por confirmar* con tu texto para que no se pierda. Si era un gasto, escríbelo así: "café 12 con yape".`, buttons: [{ id: 'q:pendientes', title: 'Ver pendientes' }, { id: 'q:menu', title: 'Menú' }] });
  }

  // ---------- salida ----------
  private async reply(ctx: Ctx, msg: OutMessage): Promise<void> {
    return this.send(ctx.msg.phone, ctx.user.id, msg);
  }

  async send(phone: string, userId: string | null, msg: OutMessage): Promise<void> {
    if (msg.buttons && msg.buttons.length > MAX_BUTTONS) msg.buttons = msg.buttons.slice(0, MAX_BUTTONS);
    let provider_id: string | undefined;
    let error: string | undefined;
    try {
      provider_id = (await this.d.transport.send(phone, msg)).provider_id;
    } catch (e) {
      error = (e as Error).message;
      this.d.log.error({ err: error }, 'no se pudo enviar el mensaje');
    }
    await logWaMessage(this.d.db, {
      user_id: userId, phone, direction: 'out', wa_id: provider_id ?? null, kind: msg.list ? 'list' : msg.buttons?.length ? 'interactive' : 'text', body: msg.text,
      payload: { text: msg.text, buttons: msg.buttons ?? null, list: msg.list ?? null, options: optionsOf(msg), transport: this.d.transport.name, error: error ?? null }
    });
  }
}

function stripImageData(raw: unknown): unknown {
  if (raw && typeof raw === 'object' && 'image' in (raw as Record<string, unknown>)) {
    const r = raw as { image?: { _data?: string } };
    if (r.image?._data) return { ...r, image: { ...r.image, _data: `[base64 ${r.image._data.length} chars]` } };
  }
  return raw;
}

export { formatMoney };
