// Cerebro de LucaBot: recibe un IncomingMessage, entiende, actúa y responde por el transporte.
import {
  type Db, type UserRow, type Account, type CategoryIndex, type Rule, type TxRow, type TxStatus, type Tx,
  resolveCard, saveCardLabel, expandLast4, findUserByPhone, findUserByWaUserId, logWaMessage, countWaOut, wasWaMessageProcessed, listAccounts, findAccount, categoryIndex, listRules, createRule, bumpRule,
  createTx, updateTx, deleteTx, toTx, lastWhatsappTx, findTx, findDuplicates, dedupeHash, listTx, listConfirmedRows, aggregateByDay, savingDelta,
  createPendingAction, getPendingAction, latestPendingAction, deletePendingAction, createLoginToken, monthSummary, type MonthSummary,
  todayYmd, parseDateHint, atTime, dayStart, dayEnd, addDays, timeLabel, formatMoney, color, colorEmoji, parseAmount, matchAccount, principalAccount, toCents, classifyAgg,
  findUserById, entrada, salida, runHome,
  createUser, updateUser, createAccount, redeemInvite, commitmentOccurrences, payCommitment, resolveCommitmentAmount, cardDueByAccount, dayLabel, monthInfo,
  getUserSettings, isModuleOn, MODULE_DEFS, aplicarPermisosFrase, getAsistentePermisosExplicitos, monthLabel,
  getDiscreet, maskAmounts, maskDigits, markEditedFromWhatsapp, cardsView, cardInterestEstimate, cardTea, listCommitments, subscriptionsView, upcomingPaymentsView, upcomingPayments, reporteHormiga, reporteRegla, repRange, listSuggestions, greeting, addMonths, monthOf
} from '@lucabot/core';
import { startOnboarding, pendingOnboarding, advanceOnboarding, setBalanceByText, cuentasListMessage, bankByKey } from './onboarding.js';
import { NOVEDADES } from './novedades.js';
import { usdRate, type Env } from '../env.js';
import type { IncomingMessage, OutMessage, Transport, Button } from '../wa/types.js';
import { optionsOf } from '../wa/types.js';
import { cut } from '../wa/transports.js';
import { isBsuid } from '../wa/inbound.js';
import { sharedAccountQuestion, cardQuestion, importDocumentMessage } from './modules/compartidos.js';
import { detallePorNombre, esperaCaptura, last4Desconocido, preguntarLast4, proponerLeidas } from './modules/billetera.js';
import { emparejar } from '../services/billetera.js';
import { flushPending, onExpenseRegistered } from '../modules/notificaciones.js';
import type { GeminiClient } from './gemini.js';
import { parseByRules, norm, isConfigPhrase, NO_GASTO_RE } from './rules-parser.js';
import { sugerirPorPersona } from './sugerir.js';
import { categorize, pickAccount, pickToAccount, looksLikePerson, quienYQue, tituloDicho, withCaption, transferenciaPorTexto } from './categorize.js';
import { stripSymbols } from './rules-parser.js';
import { PASO_RE } from './paso.js';
import { type Item, type Understanding, type QueryKind } from './understanding.js';
import { upcomingCommitments, nextTaken } from '../services/views.js';
import * as F from './format.js';
import { BOT_MODULES, type BotApi } from './modules/index.js';
import { z } from 'zod';

export interface Logger { info: (o: unknown, m?: string) => void; warn: (o: unknown, m?: string) => void; error: (o: unknown, m?: string) => void }

export interface BotDeps { db: Db; env: Env; transport: Transport; gemini: GeminiClient | null; log: Logger; now?: () => Date }

interface Prepared {
  type: 'gasto' | 'ingreso' | 'transferencia';
  amount_cents: number;          // en la moneda del movimiento
  currency: string;              // PEN | USD
  fx_rate: number | null;
  amount_home_cents: number;     // en soles
  account_id: string | null;
  to_account_id: string | null;
  category_id: string | null;
  merchant: string | null; payee: string | null; payee_person?: boolean; payee_phone?: string | null; operation?: string | null;
  note: string | null;
  occurred_at: string; // ISO
  status: TxStatus;
  installments_total: number | null; cuotas_fuera?: number;
  source: 'whatsapp_texto' | 'whatsapp_foto' | 'whatsapp_audio';
  label: string;       // "Comida › Cafés"
  account_name: string | null;
  rule_id?: string;
  passthrough?: boolean;
}

interface Ctx { user: UserRow; accounts: Account[]; idx: CategoryIndex; rules: Rule[]; msg: IncomingMessage; tz: string; today: string; discreet?: boolean; cardAsk?: { label: string; options: Account[] } | null; fromAudio?: boolean; last4Ask?: string | null }

// ---- payloads de pending_actions (validación mínima con zod: el kind y los campos que de verdad se usan; el resto pasa tal cual) ----
const PendingKind = z.enum(['registrar_multi', 'duplicado', 'persona', 'cantidad', 'compromiso_monto', 'confirmar_lote', 'pregunta_monto', 'foto_pendiente']);
/** Lo que resolvePending lee de un Prepared guardado; los demás campos se conservan sin validar (sin reescribir Prepared) */
const PreparedSchema = z.looseObject({
  type: z.enum(['gasto', 'ingreso', 'transferencia']), amount_cents: z.number(), amount_home_cents: z.number(), status: z.string(),
  merchant: z.string().nullable().optional(), note: z.string().nullable().optional(), payee: z.string().nullable().default(null), label: z.string(), account_id: z.string().nullable().optional(), category_id: z.string().nullable().optional()
});
const SourceSchema = z.enum(['whatsapp_texto', 'whatsapp_foto']);
const PendingPayload = {
  registrar_multi: z.object({ items: z.array(PreparedSchema).min(1) }),
  duplicado: z.object({ prepared: PreparedSchema, existing_id: z.string().optional() }),
  persona: z.object({ prepared: PreparedSchema }),
  cantidad: z.object({ prepared: PreparedSchema, quantity: z.number().int().min(1) }),
  compromiso_monto: z.object({ item: z.looseObject({ type: z.enum(['gasto', 'ingreso', 'transferencia']) }), source: SourceSchema, commitment_id: z.string(), period: z.string(), amount_cents: z.number().int().positive() }),
  confirmar_lote: z.object({ tx_ids: z.array(z.string()) }),
  pregunta_monto: z.object({ item: z.looseObject({ type: z.enum(['gasto', 'ingreso', 'transferencia']) }), source: SourceSchema }),
  foto_pendiente: z.object({ tx_id: z.string().uuid() })
} as const;
const FotoPendientePayload = PendingPayload.foto_pendiente;

const UNKNOWN_TEXT = 'Hola 👋 Soy LucaBot. Esta es una beta privada; pídele acceso a Brandon';
const INVITE_TEXT = 'Hola 👋 Soy LucaBot. Para entrar necesitas un código de invitación. Escríbelo aquí.';
const INVITE_BAD = 'Ese código no es válido o ya venció. Revisa y escríbelo de nuevo.';
const MAX_BUTTONS = 3;
const MAX_BODY_TEXT = 4096;         // Meta: cuerpo de un mensaje de texto
const MAX_BODY_INTERACTIVE = 1024;  // Meta: cuerpo de botones y listas
const FOTO_PENDIENTE_MIN = 120;     // una foto sin monto espera 2 h a que llegue el gasto que la completa

/** Mensaje entero que solo es saludo, risa, agradecimiento o llamado. null si puede ser otra cosa. */
export function charlaCorta(cmd: string): OutMessage | null {
  const t = cmd.replace(/[^a-zñ ]/g, ' ').replace(/\s+/g, ' ').trim();
  const ayuda = { text: '¡Hola! 👋 Aquí estoy. Mándame un gasto como "café 12 con yape", una foto o un audio.', buttons: [{ id: 'q:saldo', title: 'Ver mi plata' }, { id: 'q:menu', title: 'Menú' }] };
  if (/\d/.test(cmd) || !t) return null;
  if (/^(h+o+l+i+s*|h+o+l+a+s+|h+o+l+a{2,}|a+l+o+|(h+o+l+[ai]+s* )?l+u+c+a+s*b+o+t+|h+o+l+[ai]+s* l+u+c+a+|responde|contesta|estas ahi|sigues ahi)$/.test(t)) return ayuda;
  if (/^(x+d+|(ja|je|ji|jo|ha){2,}j?|l+o+l+)$/.test(t)) return { text: '😄' };
  if (/^(muchas )?gracias+( lucabot| luca)?$/.test(t)) return { text: '¡De nada! 🙌' };
  return null;
}

/** Parte un texto en trozos de hasta `max` puntos de código, cortando por párrafo o línea cuando se puede */
export function splitText(text: string, max: number): string[] {
  const out: string[] = [];
  let rest = text;
  while (Array.from(rest).length > max) {
    const head = Array.from(rest).slice(0, max).join('');
    let at = head.lastIndexOf('\n\n');
    if (at < max / 3) at = head.lastIndexOf('\n');
    if (at < max / 3) at = head.lastIndexOf(' ');
    if (at < max / 3) at = head.length;
    out.push(rest.slice(0, at).trimEnd());
    rest = rest.slice(at).trimStart();
  }
  if (rest) out.push(rest);
  return out;
}

export class Bot {
  constructor(private d: BotDeps) {}

  private now(): Date {
    return this.d.now ? this.d.now() : new Date();
  }

  // ---------- entrada ----------
  async handle(msg: IncomingMessage): Promise<void> {
    try {
      await this.handleInner(msg);
    } catch (e) {
      // Falla antes de tener contexto (BD caída, usuario no cargado): se avisa al usuario sin depender de la BD y no se tumba el webhook.
      this.d.log.error({ err: (e as Error).message, stack: (e as Error).stack?.split('\n').slice(0, 3), wa_id: msg.id }, 'error antes de procesar el mensaje');
      try { await this.d.transport.send(msg.phone, { text: 'Tuve un problema por un momento. Vuelve a mandarme tu mensaje en un ratito 🙏' }); } catch { /* sin salida posible */ }
    }
  }

  private async handleInner(msg: IncomingMessage): Promise<void> {
    const { db, log } = this.d;
    if (await wasWaMessageProcessed(db, msg.id)) {
      log.info({ wa_id: msg.id }, 'mensaje repetido, se ignora');
      return;
    }
    let user = await findUserByPhone(db, msg.phone);
    if (!user && msg.waUserId) user = await findUserByWaUserId(db, msg.waUserId);
    // enlaza el BSUID la primera vez que lo vemos (usuarios con nombre de usuario de WhatsApp no mandan su número)
    if (user && msg.waUserId && user.wa_user_id !== msg.waUserId) user = (await updateUser(db, user.id, { wa_user_id: msg.waUserId })) ?? user;
    // Si llegó por BSUID pero conocemos su número, respondemos al número: el número de prueba de Meta solo permite destinatarios por teléfono
    if (user && isBsuid(msg.phone) && /^\d{8,15}$/.test(user.phone)) msg = { ...msg, phone: user.phone };
    const logged = await logWaMessage(db, { user_id: user?.id ?? null, phone: msg.phone, direction: 'in', wa_id: msg.id, kind: msg.kind, body: msg.text ?? null, payload: stripImageData(msg.raw) });
    if (!logged) { log.info({ wa_id: msg.id }, 'mensaje repetido (llegó dos veces a la vez), se ignora'); return; }
    if (this.d.transport.markRead && msg.channel === 'meta') await this.d.transport.markRead(msg.id).catch(() => undefined);
    const knownUserId = user?.id ?? null;
    try {
      await this.handleTurn(msg, user);
    } finally {
      // Módulo notificaciones: el usuario acaba de escribir, se abre la ventana de 24 h; se sueltan los avisos que esperaban.
      // Va DESPUÉS de responder (y se espera) para que un aviso con botones no se cuele en medio del turno y pise "las últimas
      // opciones" del mapeo 1/2/3 antes de que salga la respuesta del bot (antes corría en paralelo, sin orden garantizado).
      if (knownUserId) await flushPending(knownUserId, this.now()).catch((e) => log.warn({ err: (e as Error).message }, 'flushPending falló'));
    }
  }

  private async handleTurn(msg: IncomingMessage, user: UserRow | null): Promise<void> {
    const { db, log } = this.d;
    if (!user) {
      user = await this.admit(msg);
      if (!user) return;
      const first = await startOnboarding(db, user, { webUrl: this.webOnboardingUrl() });
      return this.send(msg.phone, user.id, first);
    }
    if (msg.text) msg = { ...msg, text: entrada(msg.text, user) };
    const u = user;
    return runHome(u, () => this.turn(msg, u));
  }

  private async turn(msg: IncomingMessage, user: UserRow): Promise<void> {
    const { db, log } = this.d;
    const onboarding = await pendingOnboarding(db, user.id);
    if (onboarding) {
      const out = await advanceOnboarding(db, user, onboarding, { text: msg.text, buttonId: msg.button?.id, webUrl: this.webOnboardingUrl() }, this.now());
      return this.send(msg.phone, user.id, out);
    }

    const [accounts, idx, rules] = await Promise.all([listAccounts(db, user.id), categoryIndex(db, user.id), listRules(db, user.id)]);
    // usuario pre-registrado (modo cerrado) que escribe por primera vez, o cuyo registro por chat venció (7 días) sin terminar:
    // se le saluda y se arranca el registro sin consumir su mensaje. Sin cuentas no hay dónde anotar nada.
    if (!accounts.length && !user.onboarded_at) {
      const first = await startOnboarding(db, user, { skipName: user.name !== 'Nuevo' && user.name.length >= 2, webUrl: this.webOnboardingUrl() });
      return this.send(msg.phone, user.id, first);
    }
    const ctx: Ctx = { user, accounts, idx, rules, msg, tz: user.timezone, today: todayYmd(this.now(), user.timezone), discreet: await getDiscreet(db, user.id).catch(() => false) };
    try {
      await this.dispatch(ctx);
    } catch (e) {
      log.error({ err: (e as Error).message, stack: (e as Error).stack?.split('\n').slice(0, 3) }, 'error procesando mensaje');
      await this.saveUnparsed(ctx, 'Tuve un problema procesando tu mensaje.');
    }
  }

  /** URL de la web para la bienvenida; vacía si WEB_ONBOARDING=0 (pruebas del flujo por chat) */
  private webOnboardingUrl(): string {
    if (process.env.WEB_ONBOARDING === '0') return '';
    return this.d.env.WEB_URL || '';
  }

  /** Número desconocido según ACCESS_MODE: cerrado → aviso una vez; invitacion → pide/valida código; abierto → crea el usuario */
  private async admit(msg: IncomingMessage): Promise<UserRow | null> {
    const { db, env } = this.d;
    const mode = env.ACCESS_MODE;
    const name = (msg.profileName ?? '').trim().slice(0, 40) || 'Nuevo';
    if (mode === 'abierto') return createUser(db, { phone: msg.phone, name, wa_user_id: msg.waUserId ?? null });
    if (mode === 'invitacion') {
      const text = (msg.text ?? '').trim();
      const already = (await countWaOut(db, msg.phone)) > 0;
      if (text && (await redeemInvite(db, text))) return createUser(db, { phone: msg.phone, name, wa_user_id: msg.waUserId ?? null });
      await this.send(msg.phone, null, { text: already ? INVITE_BAD : INVITE_TEXT });
      return null;
    }
    if ((await countWaOut(db, msg.phone)) === 0) await this.send(msg.phone, null, { text: UNKNOWN_TEXT });
    return null;
  }

  private async dispatch(ctx: Ctx): Promise<void> {
    const { msg } = ctx;
    if (msg.kind === 'audio') {
      // Audio → texto con Gemini y se atiende como si lo hubiera escrito ("café 12 con yape", "/saldo", "cuánto gasté hoy")
      const texto = await this.transcribeAudio(ctx);
      if (texto) {
        await this.reply(ctx, { text: `🎙️ Entendí: _"${texto.slice(0, 200)}"_` });
        ctx.msg = { ...msg, kind: 'text', text: texto, audio: undefined }; ctx.fromAudio = true;
        return this.dispatch(ctx);
      }
      await createTx(this.d.db, ctx.user.id, { type: 'gasto', amount_cents: 0, account_id: principalAccount(ctx.accounts)?.id ?? null, note: 'Audio pendiente de transcribir', status: 'por_confirmar', source: 'whatsapp_audio', wa_message_id: msg.id, occurred_at: msg.timestamp });
      return this.reply(ctx, { text: this.d.gemini ? '🎙️ No logré entender el audio. Lo dejé *Por confirmar*; escríbeme el gasto, por ejemplo "café 12", o mándalo de nuevo más cerca del micrófono.' : '🎙️ Los audios se entienden cuando el lector está activo. Lo dejé *Por confirmar*; por ahora escríbeme el gasto, por ejemplo "café 12".' });
    }
    if (msg.kind === 'other' && (msg.raw as { document?: { filename?: string } })?.document)
      return this.reply(ctx, await importDocumentMessage(this.moduleApi(), ctx.user.id, (msg.raw as { document?: { filename?: string } }).document?.filename));
    if (msg.kind === 'other') return this.reply(ctx, { text: 'Ese tipo de mensaje aún no lo leo. Escríbeme el gasto o mándame la foto del voucher.' });
    if (msg.kind === 'interactive' && msg.button) return this.handleButton(ctx, msg.button.id);
    if (msg.kind === 'image') return this.handleImage(ctx);

    const text = expandLast4((msg.text ?? '').trim(), ctx.accounts);
    if (!text) return this.reply(ctx, F.menuMessage());

    // módulos apagados (Configuración › Módulos): el comando no se atiende, se dice cómo prenderlo. Las rutas API no se bloquean.
    const offKey = await this.moduleOffFor(ctx, norm(text));
    if (offKey) return this.reply(ctx, { text: moduleOffText(offKey) });

    // módulos (metas, cuentas, reportes, notificaciones, compartidos…): primero ellos
    for (const m of BOT_MODULES) if (m.handleText && (await m.handleText(ctx, text, this.moduleApi()))) return;

    // comandos de configuración (Ronda 2)
    const cmd = norm(text);
    const ingreso = cmd.match(/^\/?ingreso(?:\s+(fijo|variable|varia|var[ií]a))?(?:\s+(\d[\d.,]*))?$/);
    if (ingreso) return this.setIngreso(ctx, ingreso[1] ?? null, ingreso[2] ?? null);
    if (/^\/?(cuentas|mis cuentas)$/.test(cmd)) return this.reply(ctx, cuentasListMessage(ctx.accounts));
    if (/^\/?(novedades|que hay de nuevo|qué hay de nuevo|cambios)$/.test(cmd)) return this.reply(ctx, { text: NOVEDADES });
    const saldoSet = await setBalanceByText(this.d.db, ctx.user, ctx.accounts, text);
    if (saldoSet) return this.reply(ctx, saldoSet);

    // ¿estaba esperando un monto? un número es el monto aunque el último mensaje tuviera botones
    const waitingAmount = await latestPendingAction<Record<string, unknown>>(this.d.db, ctx.user.id, 'pregunta_monto');
    if (waitingAmount) {
      const v = PendingPayload.pregunta_monto.safeParse(waitingAmount.payload);
      if (!v.success) await deletePendingAction(this.d.db, ctx.user.id, waitingAmount.id); // payload viejo o corrupto: se descarta
      const amount = parseAmount(text.replace(/^(s\/\.?|fue|fueron|eran|era)\s*/i, '').replace(/\s*soles?$/i, '').trim());
      if (v.success && amount !== null && amount > 0) {
        await deletePendingAction(this.d.db, ctx.user.id, waitingAmount.id);
        return this.registerItems(ctx, [{ ...(v.data.item as unknown as Item), amount }], v.data.source);
      }
    }

    // respuesta numerada o por título a los últimos botones ofrecidos (Twilio / sin interactivos)
    const mapped = await this.mapTextToButton(ctx, text);
    if (mapped) return this.handleButton(ctx, mapped.id);

    // "antojos" / "ponlo en comida" justo después de un gasto por clasificar
    if (await this.categoryByText(ctx, text)) return;

    // módulo asistente (R7.8): "no me preguntes para registrar gastos, pero sí para mover plata"
    const perm = await aplicarPermisosFrase(this.d.db, ctx.user.id, text); if (perm) return this.reply(ctx, { text: perm });

    // saludos y charla corta ("holis", "xd", "lucaboooot", "gracias"): se contestan, nunca son un gasto ni un "no entendí"
    const charla = charlaCorta(cmd); if (charla) return this.reply(ctx, charla);

    // Mi billetera: "bbva débito" o "black" muestra esa tarjeta
    const tarjeta = await detallePorNombre(ctx, text, this.moduleApi()); if (tarjeta) return this.reply(ctx, tarjeta);
    // "café 12 con la 1234" y no hay cuenta 1234: se anota igual y se pregunta si la agrega
    const l4 = last4Desconocido(text);
    if (l4) { ctx.last4Ask = l4.last4; const u4 = await this.understand(ctx, { text: l4.resto }); return this.act(ctx, u4, l4.resto, ctx.fromAudio ? 'whatsapp_audio' : 'whatsapp_texto'); }

    const u = await this.understand(ctx, { text });
    return this.act(ctx, u, text, ctx.fromAudio ? 'whatsapp_audio' : 'whatsapp_texto');
  }

  private async act(ctx: Ctx, u: Understanding, text: string, source: Prepared['source']): Promise<void> {
    switch (u.intent) {
      case 'consulta': return this.query(ctx, u.query?.kind ?? 'menu');
      case 'ayuda': return this.reply(ctx, F.ayudaMessage(ctx.user.name));
      case 'deshacer': return this.undo(ctx);
      case 'confirmar': return this.confirmByText(ctx, u.confirm ?? 'si');
      case 'corregir': return u.correction ? this.correct(ctx, u.correction) : this.saveUnparsed(ctx, 'No entendí qué corregir.');
      case 'registrar': return u.items.length ? this.registerItems(ctx, u.items, source) : this.saveUnparsed(ctx);
      default:
        // frase de configuración que ningún módulo atendió: se explica, no se guarda como gasto "por confirmar"
        if (isConfigPhrase(text) || NO_GASTO_RE.test(norm(text).replace(/[¿?¡!]/g, '').trim())) return this.reply(ctx, { text: 'Eso parece un ajuste, no un gasto, pero no lo entendí del todo 🤔 Prueba: "compromiso alquiler 1400 el 21", "netflix subió a 35", "tope comida 500", "cierre del día a las 22" o /registro para ver más.', buttons: [{ id: 'q:registro', title: 'Cómo registrar' }, { id: 'q:menu', title: 'Menú' }] });
        return this.saveUnparsed(ctx);
    }
  }

  // ---------- entendimiento ----------
  private async understand(ctx: Ctx, input: { text?: string; image?: { data: string; mime: string } }): Promise<Understanding> {
    const context = { categories: ctx.idx.all.filter((c) => c.kind === 'gasto' && !ctx.idx.isHidden(c)).map((c) => ctx.idx.label(c.id)), accounts: ctx.accounts.map((a) => a.name), today: ctx.today };
    if (this.d.gemini) {
      const g = await this.d.gemini.understand(input, context);
      // Gemini a veces lee un ajuste con número como gasto ("cambia el corte al 25"): si la frase es de ajuste, no se anota
      if (g && g.intent === 'registrar' && NO_GASTO_RE.test(norm(input.text ?? ''))) return { ...g, intent: 'otro', items: [] };
      if (g) return g;
    }
    if (input.text) return parseByRules(input.text, ctx.accounts.map((a) => a.name), ctx.accounts.filter((a) => a.type === 'credito' && a.is_active).map((a) => a.name));
    return { intent: 'otro', items: [], source: 'reglas' };
  }

  // ---------- imágenes ----------
  /** Descarga el audio de WhatsApp y lo pasa a texto con Gemini. null si no hay lector, no se pudo bajar o no se entendió. */
  private async transcribeAudio(ctx: Ctx): Promise<string | null> {
    const a = ctx.msg.audio;
    if (!a || !this.d.gemini?.transcribe || !this.d.transport.downloadMedia) return null;
    const media = await this.d.transport.downloadMedia(a).catch(() => null);
    if (!media) return null;
    return this.d.gemini.transcribe(media);
  }

  private async handleImage(ctx: Ctx): Promise<void> {
    const img = ctx.msg.image!;
    let media: { data: string; mime: string } | null = null;
    if (this.d.transport.downloadMedia) media = await this.d.transport.downloadMedia(img).catch(() => null);
    if (!media || !this.d.gemini) {
      await this.photoPlaceholder(ctx, img.caption ? `Foto: ${img.caption}` : 'Foto de voucher (pendiente de leer)');
      return this.reply(ctx, { text: '📸 Recibí la foto y la dejé *Por confirmar*. Escríbeme el monto y el comercio (ej. "Plaza Vea 85 con la tarjeta") y lo completo.' });
    }
    const esperada = await esperaCaptura(ctx, this.moduleApi());
    const u: Understanding = esperada ? { intent: 'cuentas', items: [], source: 'reglas' } : await this.understand(ctx, { text: img.caption, image: media });
    if (u.intent === 'cuentas') {
      // pantalla del banco con la lista de cuentas: se propone y no se guarda nada hasta que confirme
      const l = (await this.d.gemini.readAccounts?.(media)) ?? null;
      if (l) return this.reply(ctx, await proponerLeidas(ctx, this.moduleApi(), emparejar(l, ctx.accounts)));
      return this.reply(ctx, { text: 'No encontré cuentas con saldo en esa captura 😕 Prueba con la pantalla donde salen todas tus cuentas, o agrégala a mano.', buttons: [{ id: 'bill:mano', title: 'A mano' }, { id: 'bill:captura', title: 'Otra captura' }] });
    }
    if (u.intent === 'registrar' && u.items.length) return this.registerItems(ctx, await this.resolveCardItem(ctx, transferenciaPorTexto(withCaption(u.items, img.caption, ctx.idx), img.caption, ctx.accounts)), 'whatsapp_foto');
    await this.photoPlaceholder(ctx, img.caption ? `Foto: ${img.caption}` : 'Foto de voucher (no se pudo leer)');
    return this.reply(ctx, { text: 'No logré leer el voucher 😕 Lo dejé *Por confirmar*. Escríbeme el monto y el comercio y lo completo.' });
  }

  /** Captura con nombre de tarjeta ("BBVA COMPRAS"): lo que el usuario escribió manda; si no, el nombre aprendido; si no se sabe, se anota y se pregunta una vez */
  private async resolveCardItem(ctx: Ctx, items: Item[]): Promise<Item[]> {
    ctx.cardAsk = null;
    if (items.length !== 1 || items[0].type !== 'gasto') return items;
    const it = items[0];
    const dicho = expandLast4(it.caption ?? '', ctx.accounts).match(/\b(?:con|desde)\s+(?:(?:la|el|mi)\s+)?(.+)$/i)?.[1];
    const porTexto = dicho ? matchAccount(ctx.accounts, dicho) : null;
    if (porTexto) return [{ ...it, account_hint: porTexto.name }];
    if (!it.card_label) return items;
    const r = await resolveCard(this.d.db, ctx.user.id, it.card_label, ctx.accounts).catch(() => null);
    if (!r) return items;
    if (r.status === 'ok') return [{ ...it, account_hint: r.account.name }];
    ctx.cardAsk = { label: it.card_label.trim().slice(0, 40), options: r.options.slice(0, 10) };
    return [{ ...it, account_hint: r.provisional?.name ?? it.account_hint }];
  }

  /** Tras registrar: "¿qué cuenta es BBVA COMPRAS?" (solo la primera vez que aparece ese nombre) */
  private async askCard(ctx: Ctx, ask: { label: string; options: Account[] }, row: TxRow): Promise<void> {
    const pa = await createPendingAction(this.d.db, ctx.user.id, 'tarjeta_nombre', { tx_id: row.id, label: ask.label }, 60 * 24 * 7);
    await this.reply(ctx, {
      text: `💳 Es la primera vez que veo la tarjeta *${ask.label}*. ¿De qué cuenta sale? Lo recuerdo para las próximas.\n\nPor ahora lo dejé en ${ctx.accounts.find((a) => a.id === row.account_id)?.name ?? 'tu cuenta principal'}.`,
      list: { button: 'Elegir cuenta', rows: ask.options.map((a) => ({ id: `tarjnom:${pa.id}:${a.id}`, title: a.name, description: a.type === 'credito' ? 'Tarjeta de crédito' : a.last4 ? `Termina en ${a.last4}` : undefined })) }
    });
  }

  /** Foto sin monto: movimiento de S/ 0 por confirmar + acción pendiente "foto_pendiente" (2 h) para que el siguiente gasto con monto lo complete en vez de crear otro */
  private async photoPlaceholder(ctx: Ctx, note: string): Promise<TxRow> {
    const row = await createTx(this.d.db, ctx.user.id, { type: 'gasto', amount_cents: 0, account_id: principalAccount(ctx.accounts)?.id ?? null, note, status: 'por_confirmar', source: 'whatsapp_foto', wa_message_id: ctx.msg.id, occurred_at: this.now() });
    await createPendingAction(this.d.db, ctx.user.id, 'foto_pendiente', { tx_id: row.id }, FOTO_PENDIENTE_MIN);
    return row;
  }

  /** Si hay una foto sin monto reciente (≤ 2 h) y llega un gasto con monto, se completa ese movimiento. Devuelve true si respondió. */
  private async completePhoto(ctx: Ctx, p: Prepared): Promise<boolean> {
    if (p.type !== 'gasto') return false;
    const pa = await latestPendingAction<{ tx_id?: unknown }>(this.d.db, ctx.user.id, 'foto_pendiente');
    if (!pa) return false;
    const parsed = FotoPendientePayload.safeParse(pa.payload);
    await deletePendingAction(this.d.db, ctx.user.id, pa.id);
    if (!parsed.success) return false;
    const cur = await findTx(this.d.db, ctx.user.id, parsed.data.tx_id);
    if (!cur || cur.amount_cents !== 0 || cur.status !== 'por_confirmar' || cur.source !== 'whatsapp_foto') return false;
    const note = [cur.note, p.note].filter(Boolean).join(' · ') || null;
    const row = await updateTx(this.d.db, ctx.user.id, cur.id, {
      amount_cents: p.amount_cents, currency: p.currency, fx_rate: p.fx_rate, amount_home_cents: p.amount_home_cents, account_id: p.account_id,
      category_id: p.category_id, merchant: p.merchant, ...(p.payee ? { payee: p.payee, payee_person: !!p.payee_person, payee_phone: p.payee_phone ?? null } : {}), operation: p.operation ?? cur.operation, note, status: p.status, occurred_at: p.occurred_at
    });
    if (!row) return false;
    if (p.rule_id) await bumpRule(this.d.db, p.rule_id);
    void onExpenseRegistered(this.d.db, ctx.user, row, this.now()).catch(() => undefined);
    await this.replyRegistered(ctx, row, p, '✅ Completé la foto: ');
    return true;
  }

  // ---------- registro ----------
  private async prepare(ctx: Ctx, item: Item, source: Prepared['source']): Promise<Prepared> {
    const amount_cents = item.amount !== null ? toCents(item.amount) : 0;
    const currency = (item.currency ?? 'PEN').toUpperCase() === 'USD' ? 'USD' : 'PEN';
    const fx_rate = currency === 'USD' ? usdRate(ctx.user, this.d.env) : null;
    const amount_home_cents = fx_rate ? Math.round(amount_cents * fx_rate) : amount_cents;
    let account = item.type === 'transferencia' ? matchAccount(ctx.accounts, item.account_hint) ?? (/ahorr/.test(norm(item.account_hint ?? '')) ? ctx.accounts.find((a) => a.kind === 'guardar' && a.is_active) : null) ?? ctx.accounts.find((a) => a.is_main) ?? ctx.accounts.find((a) => a.kind === 'gastar' && a.type === 'debito' && a.currency === 'PEN') ?? principalAccount(ctx.accounts) : pickAccount(item, ctx.accounts);
    // cuotas solo con tarjeta de crédito: si no dijo con cuál y tiene una sola, es esa; si pagó con otra cosa, va como un solo pago
    const pideCuotas = item.type === 'gasto' && (item.installments ?? 0) > 1;
    if (pideCuotas && account?.type !== 'credito' && !item.account_hint) { const cr = ctx.accounts.filter((a) => a.type === 'credito' && a.is_active); if (cr.length === 1) account = cr[0]; }
    const cuotas = pideCuotas && account?.type === 'credito' ? item.installments! : null;
    const to = item.type === 'transferencia' ? pickToAccount(item, ctx.accounts) : null;
    const cat = item.type === 'transferencia' ? { category: null, via: 'ninguna' as const } : categorize(item, ctx.idx, ctx.rules);
    const day = parseDateHint(item.date_hint, ctx.today) ?? ctx.today;
    let occurred: Date;
    if (item.time_hint && /^\d{1,2}:\d{2}$/.test(item.time_hint)) occurred = atTime(day, item.time_hint, ctx.tz);
    else if (day === ctx.today) occurred = todayYmd(ctx.msg.timestamp, ctx.tz) === ctx.today ? ctx.msg.timestamp : this.now(); // hora real del mensaje (medianoche)
    else occurred = atTime(day, '12:00', ctx.tz);
    const status: TxStatus = item.type === 'gasto' && !cat.category ? 'por_clasificar' : 'confirmada';
    const note = item.note?.trim() || null; const q = quienYQue(item);
    return {
      type: item.type, amount_cents, currency, fx_rate, amount_home_cents, account_id: account?.id ?? null, to_account_id: to?.id ?? null, category_id: cat.category?.id ?? null,
      ...q, merchant: q.merchant ? (item.type === 'transferencia' ? q.merchant : cleanMerchant(q.merchant)) || null : null, operation: item.operation_number ?? null, note, occurred_at: occurred.toISOString(), status, installments_total: cuotas, cuotas_fuera: pideCuotas && !cuotas ? item.installments! : undefined, source,
      label: cat.category ? ctx.idx.label(cat.category.id) : 'Por clasificar', account_name: account?.name ?? null, rule_id: cat.rule?.id
    };
  }

  private async registerItems(ctx: Ctx, items: Item[], source: Prepared['source']): Promise<void> {
    // 1) los que no traen monto se preguntan aparte; los demás se registran igual (nada se pierde)
    const conMonto = items.filter((i) => i.amount !== null && i.amount > 0);
    const sinMonto = items.filter((i) => !(i.amount !== null && i.amount > 0));
    if (conMonto.length) await this.registerPrepared(ctx, conMonto, source);
    for (const item of sinMonto) {
      // "pagué el alquiler": si hay un compromiso pendiente con ese nombre, se propone su monto
      if (item.type === 'gasto' && (item.merchant ?? item.payee) && (await this.proposeCommitment(ctx, item, source))) continue;
      await createPendingAction(this.d.db, ctx.user.id, 'pregunta_monto', { item, source });
      const que = item.merchant ? `el ${item.merchant.toLowerCase()}` : item.payee ? `lo de ${item.payee}` : 'ese gasto';
      await this.reply(ctx, { text: `¿Cuánto fue ${que}? Escríbeme solo el monto, por ejemplo "12".` });
    }
  }

  /** Compromiso pendiente del mes cuyo nombre coincide con el texto ("alquiler", "netflix") */
  private async matchingCommitment(ctx: Ctx, name: string, amountCents?: number, categoryId?: string | null) {
    const info = monthInfo(this.now(), ctx.tz);
    const occ = (await commitmentOccurrences(this.d.db, ctx.user.id, info.first, info.last)).filter((o) => !o.paid);
    const dueByCard = await cardDueByAccount(this.d.db, ctx.user, this.now(), ctx.accounts).catch(() => undefined);
    const n = norm(name);
    for (const o of occ) {
      const amount = resolveCommitmentAmount(o, ctx.accounts, dueByCard);
      const byName = norm(o.name) === n || norm(o.name).includes(n) || n.includes(norm(o.name));
      if (amountCents === undefined) { if (byName) return { o, amount }; continue; }
      const sameCat = categoryId && o.category_id && (ctx.idx.root(o.category_id)?.id === ctx.idx.root(categoryId)?.id);
      const closeAmount = amount > 0 && Math.abs(amount - amountCents) <= amount * 0.05;
      if ((byName || sameCat) && closeAmount) return { o, amount };
    }
    return null;
  }

  private async proposeCommitment(ctx: Ctx, item: Item, source: Prepared['source']): Promise<boolean> {
    const hit = await this.matchingCommitment(ctx, (item.merchant ?? item.payee)!);
    if (!hit || hit.amount <= 0) return false;
    // "netflix subió a 35 · Solo este mes" sin tabla de overrides: el módulo frases dejó el monto del mes como acción pendiente
    const mes = await latestPendingAction<{ commitment_id?: string; period?: string; amount_cents?: number }>(this.d.db, ctx.user.id, 'compromiso_mes');
    if (mes && mes.payload.commitment_id === hit.o.id && mes.payload.period === hit.o.period && typeof mes.payload.amount_cents === 'number' && mes.payload.amount_cents > 0) hit.amount = mes.payload.amount_cents;
    const pa = await createPendingAction(this.d.db, ctx.user.id, 'compromiso_monto', { item, source, commitment_id: hit.o.id, period: hit.o.period, amount_cents: hit.amount });
    await this.reply(ctx, {
      text: `${hit.o.emoji} ${hit.o.name} está pendiente este mes por ${F.S(hit.amount)}. ¿Lo registro con ese monto?`,
      buttons: [{ id: `pa:${pa.id}:si`, title: `Sí, ${F.N(hit.amount)}` }, { id: `pa:${pa.id}:otro`, title: 'Otro monto' }, { id: `pa:${pa.id}:cancelar`, title: 'Cancelar' }]
    });
    return true;
  }

  private async registerPrepared(ctx: Ctx, items: Item[], source: Prepared['source']): Promise<void> {
    const ask = ctx.cardAsk; ctx.cardAsk = null;
    const prepared: Prepared[] = [];
    for (const it of items) prepared.push(await this.prepare(ctx, it, source));

    if (prepared.length === 1) {
      // foto con el texto "plata de paso": entra o sale de la cuenta, pero no es gasto ni ingreso
      if (PASO_RE.test(norm(ctx.msg.text ?? '')) && ctx.accounts.find((a) => a.id === prepared[0].account_id)?.type !== 'credito') {
        const q = prepared[0]; const entra = q.type === 'ingreso' || (q.type === 'transferencia' && !!q.to_account_id);
        prepared[0] = { ...q, type: 'transferencia', passthrough: true, account_id: entra ? null : q.account_id, to_account_id: entra ? q.to_account_id ?? q.account_id : null, category_id: null, status: 'confirmada', merchant: q.merchant && PASO_RE.test(norm(q.merchant)) ? null : q.merchant, rule_id: undefined };
      }
      const p = prepared[0];
      const item = items[0];
      // cantidad × precio: "2 polos a 30" → ¿30 en total o cada uno?
      if (item.quantity && item.quantity > 1 && item.quantity <= 10) {
        const pa = await createPendingAction(this.d.db, ctx.user.id, 'cantidad', { prepared: p, quantity: item.quantity });
        return this.reply(ctx, {
          text: `¿Fueron ${F.S(p.amount_cents)} en total por ${item.quantity} ${(p.merchant ?? p.payee)?.toLowerCase() ?? 'unidades'}?`,
          buttons: [{ id: `pa:${pa.id}:total`, title: `Sí, ${F.N(p.amount_cents)} total` }, { id: `pa:${pa.id}:cada`, title: `No, ${F.N(p.amount_cents)} c/u` }, { id: `pa:${pa.id}:cancelar`, title: 'Cancelar' }]
        });
      }
      // las dos puntas son la misma cuenta en LucaBot ("de BBVA a BBVA"): la plata no se movió para él
      if (p.type === 'transferencia' && p.to_account_id && p.to_account_id === p.account_id) {
        return this.reply(ctx, {
          text: `🔄 Esos ${F.S(p.amount_home_cents)} se movieron dentro de tu *${p.account_name}*. Aquí las llevas como una sola cuenta, así que tu plata no cambia y no anoté nada.\nSi quieres verlas por separado, agrégalas en Mi billetera con sus 4 últimos números y desde ahí distingo de cuál a cuál fue.`,
          buttons: [{ id: 'notif:web:/billetera', title: 'Ir a Mi billetera' }, { id: 'q:saldo', title: 'Ver mi plata' }]
        });
      }
      if (p.type === 'transferencia' && !p.to_account_id && !p.passthrough) {
        if (looksLikePerson(item, ctx.accounts)) {
          // "yapeé 20 a mi mamá": un pago a una persona es un gasto, salvo que diga lo contrario
          const regalo = /regalo|cumple|detalle/.test(norm(`${item.merchant ?? ''} ${item.note ?? ''} ${ctx.msg.text ?? ''}`));
          const cat = ctx.idx.byName(regalo ? 'Regalos' : 'Otros', 'gasto');
          const gasto: Prepared = { ...p, type: 'gasto', to_account_id: null, category_id: cat?.id ?? null, status: cat ? 'confirmada' : 'por_clasificar', label: cat ? ctx.idx.label(cat.id) : 'Por clasificar', merchant: null, payee: p.merchant ?? p.payee ?? stripSymbols(item.to_account_hint ?? 'Alguien'), payee_person: true };
          const pa = await createPendingAction(this.d.db, ctx.user.id, 'persona', { prepared: gasto });
          return this.reply(ctx, {
            text: `Entendí un pago a ${gasto.payee} · ${F.S(p.amount_home_cents)} desde ${p.account_name ?? 'tu cuenta'}. Lo anoto como gasto en ${gasto.label}.`,
            buttons: [{ id: `pa:${pa.id}:si`, title: '✅ Sí' }, { id: `pa:${pa.id}:transferencia`, title: 'Era transferencia' }, { id: `pa:${pa.id}:cancelar`, title: 'Cancelar' }]
          });
        }
        return this.reply(ctx, { text: `No encontré la cuenta de destino. Tus cuentas: ${ctx.accounts.map((a) => a.name).join(', ')}. Dime a cuál, por ejemplo "pasé 500 a Ahorro BCP".` });
      }
      // R7.8 en el bot: si el usuario pidió que se le pregunte antes de mover plata o pagar la tarjeta, se confirma primero
      if (p.type === 'transferencia' && p.to_account_id) {
        const accion = ctx.accounts.find((a) => a.id === p.to_account_id)?.type === 'credito' ? 'pagos' : 'mover';
        const explicit = await getAsistentePermisosExplicitos(this.d.db, ctx.user.id).catch(() => ({} as Record<string, string>));
        if (explicit[accion] === 'pregunta') {
          const pa = await createPendingAction(this.d.db, ctx.user.id, 'persona', { prepared: p });
          return this.reply(ctx, {
            text: `${accion === 'pagos' ? '💳 Voy a anotar un pago de tarjeta' : '🔁 Voy a anotar un movimiento'} de *${F.S(p.amount_home_cents)}*: sale de *${p.account_name ?? 'tu cuenta'}* y va a *${ctx.accounts.find((a) => a.id === p.to_account_id)?.name ?? 'destino'}*. ¿Lo confirmo?`,
            buttons: [{ id: `pa:${pa.id}:si`, title: '✅ Sí' }, { id: `pa:${pa.id}:cancelar`, title: 'Cancelar' }]
          });
        }
      }
      // foto sin monto hace menos de 2 h: este gasto la completa en vez de crear otro movimiento
      if (await this.completePhoto(ctx, p)) return;
      // duplicado
      const dup = await this.duplicateOf(ctx, p);
      if (dup) {
        const pa = await createPendingAction(this.d.db, ctx.user.id, 'duplicado', { prepared: p, existing_id: dup.id }, 10);
        return this.reply(ctx, {
          text: `Ya lo tenía registrado ${this.whenLabel(ctx, dup.occurred_at)}: ${dup.merchant ?? dup.payee ?? p.merchant ?? p.payee ?? 'gasto'} · ${F.S(p.amount_home_cents)}. ¿Es otro pago igual?`,
          buttons: [{ id: `pa:${pa.id}:mismo`, title: 'No, es el mismo' }, { id: `pa:${pa.id}:otro`, title: 'Sí, es otro' }]
        });
      }
      const tx = await this.insert(ctx, p);
      await this.replyRegistered(ctx, tx, p);
      if (ask) await this.askCard(ctx, ask, tx);
      if (ctx.last4Ask) { const m = await preguntarLast4(ctx, this.moduleApi(), ctx.last4Ask, tx.id); ctx.last4Ask = null; if (m) await this.reply(ctx, m); }
      return;
    }

    // varios → confirmar en lote (se avisa de los que parecen duplicados)
    const flags: string[] = [];
    for (const p of prepared) {
      const dup = await this.duplicateOf(ctx, p);
      flags.push(dup ? ` ⚠️ ya registrado ${this.whenLabel(ctx, dup.occurred_at)}` : '');
    }
    const total = prepared.reduce((s, p) => s + p.amount_home_cents, 0);
    const pa = await createPendingAction(this.d.db, ctx.user.id, 'registrar_multi', { items: prepared });
    const lines = prepared.map((p, i) => `${i + 1}. ${p.merchant ?? p.payee ?? p.label} · ${F.S(p.amount_home_cents)} · ${p.account_name ?? ''}${p.type === 'gasto' ? ` · ${p.label}` : p.type === 'ingreso' ? ' · Ingreso' : ' · Transferencia'}${flags[i]}`);
    const n = prepared.length;
    const mixed = prepared.some((p) => p.type !== 'gasto');
    const dupNote = flags.some(Boolean) ? '\nLos marcados con ⚠️ no se repetirán al confirmar; si eran otros pagos, escríbelos solos.' : '';
    return this.reply(ctx, {
      text: `Entendí ${n} ${mixed ? 'movimientos' : 'gastos'} · ${F.S(total)}\n${lines.join('\n')}${dupNote}`,
      buttons: [{ id: `pa:${pa.id}:si`, title: `Sí, los ${n}` }, { id: `pa:${pa.id}:corregir`, title: 'Corregir uno' }, { id: `pa:${pa.id}:despues`, title: 'Después' }]
    });
  }

  private async duplicateOf(ctx: Ctx, p: Prepared): Promise<TxRow | null> {
    if (p.type !== 'gasto' && p.type !== 'ingreso') return null;
    const dups = await findDuplicates(this.d.db, ctx.user.id, dedupeHash(p.amount_home_cents, p.account_id, p.payee ?? p.merchant), new Date(p.occurred_at), p.type);
    return dups[0] ?? null;
  }

  private whenLabel(ctx: Ctx, at: Date): string {
    const d = todayYmd(at, ctx.tz);
    const hora = timeLabel(at, ctx.tz);
    if (d === ctx.today) return `hoy a las ${hora}`;
    if (d === addDays(ctx.today, -1)) return `ayer a las ${hora}`;
    return `el ${dayLabel(d)} a las ${hora}`;
  }

  /** Inserta el movimiento; si es un gasto confirmado que calza con un compromiso pendiente del mes (categoría o nombre y monto ±5 %), lo marca pagado */
  private async insert(ctx: Ctx, p: Prepared, statusOverride?: TxStatus, commitment?: { id: string; period: string }): Promise<TxRow> {
    const status = statusOverride ?? p.status;
    const row = await createTx(this.d.db, ctx.user.id, {
      type: p.type, amount_cents: p.amount_cents, currency: p.currency, fx_rate: p.fx_rate, amount_home_cents: p.amount_home_cents,
      account_id: p.account_id, to_account_id: p.to_account_id, category_id: p.category_id,
      merchant: p.merchant, payee: p.payee, payee_person: p.payee_person, payee_phone: p.payee_phone, operation: p.operation, note: p.note, occurred_at: p.occurred_at, status, source: p.source, wa_message_id: ctx.msg.id,
      installments_total: p.installments_total, installment_n: p.installments_total ? 1 : null, passthrough: p.passthrough
    });
    if (p.rule_id) await bumpRule(this.d.db, p.rule_id);
    void onExpenseRegistered(this.d.db, ctx.user, row, this.now()).catch(() => undefined);
    let paidName: string | null = null;
    if (commitment) {
      await payCommitment(this.d.db, ctx.user.id, commitment.id, commitment.period, row.id);
      paidName = p.merchant ?? p.payee;
    } else if (p.type === 'gasto' && status === 'confirmada') {
      const hit = await this.matchingCommitment(ctx, p.payee ?? p.merchant ?? '', p.amount_home_cents, p.category_id);
      if (hit) { await payCommitment(this.d.db, ctx.user.id, hit.o.id, hit.o.period, row.id); paidName = hit.o.name; }
    }
    this.lastPaidCommitment = paidName;
    return row;
  }

  private lastPaidCommitment: string | null = null;

  private async replyRegistered(ctx: Ctx, row: TxRow, p: Prepared, prefix = ''): Promise<void> {
    const tx = toTx(row);
    const s = await monthSummary(this.d.db, ctx.user, this.now());
    const extra: string[] = [];
    if (tx.type === 'gasto' && tx.status === 'confirmada' && p.category_id) extra.push(...this.impactLines(s, p.category_id, p.amount_cents, ctx.user.income_variable));
    if (tx.type === 'gasto' && tx.status !== 'por_confirmar' && ctx.accounts.find((a) => a.id === row.account_id)?.type === 'credito') {
      const nt = await nextTaken(this.d.db, ctx.user, this.now()).catch(() => null);
      if (nt) extra.push(`${s.libre_cents < 0 ? '🔴' : '💚'} Tu Libre de ${monthLabel(s.info.month)} sigue en ${F.S(s.libre_cents)}`, `💳 Ya tomaste de ${nt.label}: ${F.S(nt.total_cents)}`);
    }
    if (tx.type === 'ingreso') extra.push(`Libre para gastar: ${F.S(s.libre_cents)} (${F.S(s.libre_per_day_cents)} por día)`);
    if (tx.type === 'transferencia') extra.push(`Disponible ${F.S(s.money.disponible_cents)} · Ahorrado ${F.S(s.money.ahorrado_cents)}`);
    const ah = savingDelta(ctx.accounts, { type: tx.type, account_id: row.account_id, to_account_id: row.to_account_id, amount_cents: row.amount_home_cents, passthrough: row.passthrough });
    if (ah !== 0 && tx.status !== 'por_confirmar') extra.push(s.saving_cents >= 0 ? `💜 Tu ahorro de ${monthLabel(s.info.month).split(' ')[0]} queda en ${F.S(s.saving_cents)}` : `💜 Este mes retiraste ${F.S(-s.saving_cents)} más de lo que guardaste`);
    if (this.lastPaidCommitment) { extra.push(`✅ ${this.lastPaidCommitment} marcado como pagado`); this.lastPaidCommitment = null; }
    // R7.2 lado chat: pago (parcial o total) a una tarjeta de crédito → saldo que queda, fecha e interés estimado
    let cardButton: Button | null = null;
    if (tx.type === 'transferencia' && row.to_account_id && ctx.accounts.find((a) => a.id === row.to_account_id)?.type === 'credito') {
      const notice = await this.cardPaymentNotice(ctx, row.to_account_id, row).catch(() => null);
      if (notice) { extra.push(...notice.lines); cardButton = notice.button; }
    }
    if (p.cuotas_fuera) extra.push(ctx.accounts.some((a) => a.type === 'credito' && a.is_active) ? `Lo anoté como un solo pago: las cuotas van con tarjeta de crédito. Si fue con tarjeta, escribe *deshacer* y mándalo así: "${(tx.merchant ?? tx.payee ?? 'tele').toLowerCase()} ${Math.round(p.amount_cents / 100)} en ${p.cuotas_fuera} cuotas con la ${stripSymbols(ctx.accounts.find((a) => a.type === 'credito' && a.is_active)!.name).toLowerCase()}".` : 'Lo anoté como un solo pago: para llevar cuotas, agrega primero tu tarjeta de crédito en */billetera*.');
    if (tx.type === 'gasto' && (p.installments_total ?? 0) > 1) extra.push(`🗓️ En ${p.installments_total} cuotas de ${F.S(Math.round(p.amount_home_cents / p.installments_total!))} al mes.`);
    if (tx.currency === 'USD' && row.fx_rate) extra.push(`Tasa usada: ${Number(row.fx_rate).toFixed(2)} (referencial). Si te cobraron otra, toca "Otra tasa".`);
    const text = prefix ? F.registeredText(tx, p.label, F.hoyLine(s), extra).replace(/^✅ /, prefix) : F.registeredText(tx, p.label, F.hoyLine(s), extra);
    // el comprobante va a su propio nombre: casi seguro es plata entre sus cuentas
    const propio = ctx.user.name.length > 2 && norm(row.payee ?? row.merchant ?? row.payee ?? '').split(' ')[0] === norm(ctx.user.name).split(' ')[0];
    const antes = tx.type === 'gasto' && tx.status === 'por_clasificar' && !propio ? await sugerirPorPersona(this.d.db, ctx.user.id, row, ctx.idx) : null;
    if (antes) return this.reply(ctx, {
      text: `${text.split('\n')[0]}\n¿Es ${antes.nombre && norm(antes.nombre) !== norm(antes.cat.name) ? `*${antes.nombre}* (${ctx.idx.label(antes.cat.id)})` : `*${ctx.idx.label(antes.cat.id)}*`}, como cuando le pagaste antes?${extra.length ? `\n${extra.join('\n')}` : ''}`,
      buttons: [{ id: `setcat:${tx.id}:${antes.cat.id}:g:s`, title: 'Sí' }, { id: `cat:${tx.id}`, title: 'Otra' }, { id: `undo:${tx.id}`, title: 'Deshacer' }]
    });
    if (tx.type === 'gasto' && tx.status === 'por_clasificar') return this.reply(ctx, { text: propio ? `${text}\n🔄 ¿Era entre tus cuentas? Escribe *era transferencia* y lo cambio.` : text, list: this.categoryList(ctx, row, 0) });
    const buttons: Button[] = [{ id: `undo:${tx.id}`, title: 'Deshacer' }];
    if (tx.type === 'gasto') buttons.push({ id: `cat:${tx.id}`, title: 'Cambiar categoría' });
    if (tx.currency === 'USD') buttons.push({ id: `fr:fx:${tx.id}`, title: 'Otra tasa' });
    if (cardButton) buttons.push(cardButton);
    await this.reply(ctx, { text, buttons });
    // Módulo compartidos: si la cuenta es una tarjeta adicional o una cuenta compartida, pregunta quién/cómo
    if (tx.type === 'gasto' && tx.status === 'confirmada') {
      try {
        const qCard = await cardQuestion(this.d.db, ctx.user.id, row.account_id, row.id, row.amount_home_cents);
        if (qCard) await this.reply(ctx, qCard);
        else { const qSh = await sharedAccountQuestion(this.d.db, ctx.user.id, row.account_id, row.id, row.merchant ?? row.payee, row.amount_home_cents); if (qSh) await this.reply(ctx, qSh); }
      } catch (e) { this.d.log.warn({ err: (e as Error).message }, 'compartidos: pregunta tras registrar falló'); }
    }
  }

  /** Tras pagar una tarjeta: cuánto queda del cierre, cuándo vence, interés estimado; si cubrió el cierre, marca pagado el compromiso "pago de tarjeta" */
  private async cardPaymentNotice(ctx: Ctx, cardId: string, row: TxRow): Promise<{ lines: string[]; button: Button | null } | null> {
    const cards = await cardsView(this.d.db, ctx.user, this.now());
    const c = cards.find((x) => x.account.id === cardId);
    if (!c) return null;
    const due = c.closed?.pending_cents ?? 0;
    const lines: string[] = [];
    let button: Button | null = null;
    if (due > 0 && c.closed) {
      const days = Math.max(1, Math.round((new Date(`${c.closed.pay_date}T12:00:00Z`).getTime() - this.now().getTime()) / 86400000));
      const tea = cardTea(c.account);
      const interest = cardInterestEstimate(due, tea, 30);
      lines.push(`💳 ${c.account.name}: pago parcial. Quedan *${F.S(due)}* del cierre, vencen el ${dayLabel(c.closed.pay_date)}${days <= 7 ? ` (en ${days} día${days === 1 ? '' : 's'})` : ''}.`);
      if (interest > 0) lines.push(`Si no lo cubres, el banco cobra intereses: ≈ ${F.S(interest)} al mes (TEA ${tea} %${tea === 60 ? ' de referencia' : ''}).`);
      button = { id: `fr:tarj:resto:${c.account.id}`, title: 'Pagar el resto' };
    } else {
      // cubrió el cierre: el compromiso "pago de tarjeta" (monto 0 apuntando a la tarjeta) queda pagado
      const info = monthInfo(this.now(), ctx.tz);
      const occ = await commitmentOccurrences(this.d.db, ctx.user.id, info.first, info.last);
      for (const o of occ) if (!o.paid && o.account_id === cardId && o.amount_cents === 0) { await payCommitment(this.d.db, ctx.user.id, o.id, o.period, row.id); lines.push(`✅ ${o.name} marcado como pagado`); }
      const fresh = await findAccount(this.d.db, ctx.user.id, cardId).catch(() => null);
      const aFavor = fresh && fresh.balance_cents > 0 ? fresh.balance_cents : 0;
      lines.push(c.debt_cents > 0 ? `💳 ${c.account.name} al día con el cierre 🎉 Deuda total ${F.S(c.debt_cents)} (consumos del ciclo actual y cuotas).` : aFavor > 0 ? `💳 ${c.account.name} en cero 🎉 Pagaste ${F.S(aFavor)} más que la deuda: queda como saldo a favor en la tarjeta.` : `💳 ${c.account.name} en cero 🎉`);
    }
    return { lines, button };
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

  /** Lista de WhatsApp con las categorías de primer nivel, de 9 en 9, con "Más categorías" al final de cada página */
  private categoryList(ctx: Ctx, row: TxRow, page: number): NonNullable<OutMessage['list']> {
    const roots = ctx.idx.roots('gasto');
    const PER = 9;
    const start = page * PER;
    const slice = roots.slice(start, start + PER);
    const rows = slice.map((c) => ({ id: `setcat:${row.id}:${c.id}`, title: `${c.emoji} ${c.name}`, description: ctx.idx.children(c.id).length ? ctx.idx.children(c.id).map((k) => k.name).join(' · ') : undefined }));
    if (start + PER < roots.length) rows.push({ id: `catp:${row.id}:${page + 1}`, title: '➡️ Más categorías', description: undefined });
    else if (page > 0) rows.push({ id: `catp:${row.id}:0`, title: '⬅️ Primeras categorías', description: undefined });
    return { button: 'Elegir categoría', rows };
  }

  /** Aplica la categoría a un gasto, aprende la regla por comercio y responde */
  private async applyCategory(ctx: Ctx, row0: TxRow, categoryId: string, nombre: string | null = null): Promise<void> {
    const db = this.d.db;
    const cat = ctx.idx.get(categoryId);
    // "eso fue de mi pasaje": además de la categoría, dijo qué compró. Solo se llena si estaba vacío.
    const renombra = !row0.merchant && nombre ? { merchant: nombre } : {};
    const row = cat ? await updateTx(db, ctx.user.id, row0.id, { category_id: cat.id, ...renombra }) : null;
    if (!row || !cat) return this.reply(ctx, { text: 'No pude cambiar la categoría.' });
    let learned = false;
    // un regalo depende de la ocasión, no del comercio: no se aprende "Metro = Regalos"
    // ni la persona a la que se le yapeó: hoy fue pan, mañana puede ser otra cosa
    // ni la persona a la que se le yapeó: hoy fue pan, mañana puede ser otra cosa. De una tienda sí se aprende.
    const clave = row.payee_person || !row.payee ? row.merchant : row.payee;
    if (clave && norm(cat.name) !== 'regalos') {
      const clean = stripSymbols(clave);
      const existing = ctx.rules.find((r) => r.match_kind === 'comercio' && norm(r.match_value) === norm(clean));
      if (clean && !existing) { await createRule(db, ctx.user.id, { match_kind: 'comercio', match_value: clean, category_id: cat.id }); learned = true; }
      else if (existing && existing.category_id !== cat.id) { await db.query('update rules set category_id = $1 where id = $2', [cat.id, existing.id]); learned = true; }
    }
    const s = await monthSummary(db, ctx.user, this.now());
    const label = ctx.idx.label(cat.id);
    return this.reply(ctx, { text: `✅ ${F.nombreYQuien(row, F.S(row.amount_home_cents))} → ${label}.${learned ? ` La próxima vez "${stripSymbols(clave!)}" va directo a ${label}.` : ''}\n${F.hoyLine(s)}` });
  }

  /** Texto que es solo una categoría ("antojos", "ponlo en antojos", "era comida"): la aplica al último gasto por clasificar */
  private async categoryByText(ctx: Ctx, text: string): Promise<boolean> {
    const t = norm(text);
    if (t.length > 60 || /\d/.test(t) || t.startsWith('/') || /^(cuanto|cuando|cual|que|como|donde|por que|en que|quien)\b|\?\s*$/.test(t)) return false;
    const last = await lastWhatsappTx(this.d.db, ctx.user.id, 6);
    if (!last || last.type !== 'gasto' || last.status !== 'por_clasificar') return false;
    const cats = ctx.idx.all.filter((c) => c.kind === 'gasto');
    const hits = cats.filter((c) => new RegExp(`(^|\\b)${norm(c.name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\b|$)`).test(t));
    if (!hits.length) return false;
    // prefiere la subcategoría si aparece; si solo aparece el padre y tiene hijas, pregunta cuál
    const child = hits.find((c) => c.parent_id);
    const cat = child ?? hits.find((c) => !c.parent_id)!;
    const kids = ctx.idx.children(cat.id);
    if (!child && kids.length) {
      await this.reply(ctx, { text: `${cat.emoji} ${cat.name}. ¿Cuál exactamente?`, list: { button: 'Elegir', rows: [...kids.slice(0, 9).map((c) => ({ id: `setcat:${last.id}:${c.id}`, title: `${c.emoji} ${c.name}` })), { id: `setcat:${last.id}:${cat.id}:g`, title: `${cat.emoji} ${cat.name} en general` }] } });
      return true;
    }
    await this.applyCategory(ctx, last, cat.id, tituloDicho(text, ctx.idx));
    return true;
  }

  /** Clave del módulo apagado que pide este texto, o null si no aplica o está prendido */
  private async moduleOffFor(ctx: Ctx, t: string): Promise<string | null> {
    const hits = BOT_MODULES.flatMap((m) => m.commands ?? []).filter((c) => c.match.test(t));
    if (!hits.length) return null;
    const settings = await getUserSettings(this.d.db, ctx.user.id);
    return hits.find((c) => !isModuleOn(settings, c.moduleKey))?.moduleKey ?? null;
  }

  private moduleApi(): BotApi {
    return {
      db: this.d.db,
      now: () => this.now(),
      reply: (ctx, msg) => this.reply(ctx, msg),
      command: async (ctx, cmd) => { const u = parseByRules(cmd); await this.act(ctx as Ctx, u, cmd, 'whatsapp_texto'); },
      webUrl: () => this.d.env.WEB_URL.replace(/\/$/, ''),
      loginLink: async (userId, next) => {
        const token = await createLoginToken(this.d.db, userId, 60 * 24);
        return `${this.d.env.WEB_URL.replace(/\/$/, '')}/entrar/${token}${next ? `?next=${next}` : ''}`;
      }
    };
  }

  private async handleButton(ctx: Ctx, id: string): Promise<void> {
    for (const m of BOT_MODULES) if (m.handleButton && (await m.handleButton(ctx, id, this.moduleApi()))) return;
    const [kind, a, b] = id.split(':');
    const db = this.d.db;
    if (kind === 'q') return this.query(ctx, a as QueryKind);
    if (kind === 'undo') {
      const row = await findTx(db, ctx.user.id, a);
      if (!row) return this.reply(ctx, { text: 'Ese movimiento ya no existe.' });
      await deleteTx(db, ctx.user.id, a);
      return this.reply(ctx, { text: `↩️ Listo, borré ${row.merchant ?? row.payee ?? row.cat_name ?? 'el movimiento'} · ${F.S(row.amount_home_cents)}.` });
    }
    if (kind === 'cat' || kind === 'catp') {
      const row = await findTx(db, ctx.user.id, a);
      if (!row) return this.reply(ctx, { text: 'Ese movimiento ya no existe.' });
      const page = kind === 'catp' ? Number(b) || 0 : 0;
      return this.reply(ctx, { text: `¿En qué categoría va ${row.merchant ?? row.payee ?? 'este gasto'} · ${F.S(row.amount_home_cents)}?`, list: this.categoryList(ctx, row, page) });
    }
    if (kind === 'tarjnom') {
      const pa = await getPendingAction<{ tx_id: string; label: string }>(db, ctx.user.id, a);
      const acc = ctx.accounts.find((x) => x.id === b);
      if (!pa || !acc) return this.reply(ctx, { text: 'Esa pregunta ya venció. La próxima captura con esa tarjeta te vuelvo a preguntar.' });
      await saveCardLabel(db, ctx.user.id, pa.payload.label, acc.id);
      const row = await updateTx(db, ctx.user.id, pa.payload.tx_id, { account_id: acc.id });
      await deletePendingAction(db, ctx.user.id, pa.id);
      return this.reply(ctx, { text: `✅ *${pa.payload.label}* → ${acc.name}. Desde ahora esas capturas van directo ahí.${row ? `\n${row.merchant ?? row.payee ?? 'Tu gasto'} · ${F.S(row.amount_home_cents)} quedó en ${acc.name}.` : ''}` });
    }
    if (kind === 'setcat') {
      const cat = ctx.idx.get(b);
      const row0 = await findTx(db, ctx.user.id, a);
      if (!cat || !row0) return this.reply(ctx, { text: 'No pude cambiar la categoría.' });
      const final = id.split(':')[3] === 'g';
      const kids = ctx.idx.children(cat.id);
      if (!final && kids.length) {
        return this.reply(ctx, {
          text: `${cat.emoji} ${cat.name}. ¿Cuál exactamente?`,
          list: { button: 'Elegir', rows: [
            ...kids.slice(0, 9).map((c) => ({ id: `setcat:${row0.id}:${c.id}`, title: `${c.emoji} ${c.name}` })),
            { id: `setcat:${row0.id}:${cat.id}:g`, title: `${cat.emoji} ${cat.name} en general` }
          ] }
        });
      }
      const antes = id.split(':')[4] === 's' ? await sugerirPorPersona(db, ctx.user.id, row0, ctx.idx) : null; // tocó "Sí" a la sugerencia
      return this.applyCategory(ctx, row0, cat.id, antes?.cat.id === cat.id ? antes.nombre : null);
    }
    if (kind === 'acc' && a === 'add') {
      const bank = bankByKey(b);
      if (!bank) return this.reply(ctx, { text: 'No reconocí esa cuenta.' });
      const def = bank.make();
      if (ctx.accounts.some((x) => norm(x.name) === norm(def.name))) return this.reply(ctx, { text: `${def.name} ya está en tus cuentas.` });
      const acc = await createAccount(db, ctx.user.id, { ...def, sort_order: ctx.accounts.length });
      return this.reply(ctx, { text: `✅ Creé ${acc.name}. ¿Cuánto tienes ahí hoy? Escríbeme "saldo ${acc.name.toLowerCase()} 350".` });
    }
    if (kind === 'ing') return this.setIngreso(ctx, a, null);
    if (kind === 'ob') return this.reply(ctx, { text: 'Ese paso ya quedó. Si quieres cambiar algo: /ingreso, /cuentas o "saldo yape 350".' });
    if (kind === 'pa') {
      const pa = await getPendingAction<Record<string, unknown>>(db, ctx.user.id, a);
      if (!pa) return this.reply(ctx, { text: 'Ya lo resolví con tu respuesta anterior 👍 Si no era eso, escríbeme el gasto de nuevo o "deshacer".' });
      return this.resolvePending(ctx, pa.id, pa.kind, pa.payload, b);
    }
    return this.reply(ctx, { text: 'No reconocí esa opción.' });
  }

  private async resolvePending(ctx: Ctx, paId: string, kind: string, payload: Record<string, unknown>, choice: string): Promise<void> {
    const db = this.d.db;
    const k = PendingKind.safeParse(kind);
    if (!k.success) {
      this.d.log.warn({ kind, paId }, 'pending_action con kind desconocido');
      await deletePendingAction(db, ctx.user.id, paId);
      return this.reply(ctx, { text: 'Esa acción ya no está vigente. Escríbeme el gasto de nuevo.' });
    }
    // payload corrupto o de una versión vieja: se descarta sin romper
    const bad = async () => {
      this.d.log.warn({ kind, paId }, 'pending_action con payload inválido');
      await deletePendingAction(db, ctx.user.id, paId);
      return this.reply(ctx, { text: 'No pude recuperar esa acción pendiente. Escríbeme el gasto de nuevo.' });
    };
    if (kind === 'registrar_multi') {
      const v = PendingPayload.registrar_multi.safeParse(payload);
      if (!v.success) return bad();
      const items = v.data.items as unknown as Prepared[];
      if (choice === 'si') {
        await deletePendingAction(db, ctx.user.id, paId);
        const rows: TxRow[] = [];
        const skipped: string[] = [];
        const paid: string[] = [];
        for (const p of items) {
          if (await this.duplicateOf(ctx, p)) { skipped.push(p.merchant ?? p.payee ?? p.label); continue; }
          rows.push(await this.insert(ctx, p));
          if (this.lastPaidCommitment) { paid.push(this.lastPaidCommitment); this.lastPaidCommitment = null; }
        }
        const s = await monthSummary(db, ctx.user, this.now());
        const total = items.filter((p) => !skipped.includes(p.merchant ?? p.payee ?? p.label)).reduce((t, p) => t + p.amount_home_cents, 0);
        const porClasificar = rows.filter((r) => r.status === 'por_clasificar').length;
        const lines = [`✅ Registré ${rows.length} movimientos · ${F.S(total)}`, F.hoyLine(s)];
        if (porClasificar) lines.push(`${porClasificar} ${porClasificar > 1 ? 'quedaron' : 'quedó'} *Por clasificar* (los ves con /pendientes).`);
        if (skipped.length) lines.push(`No repetí ${skipped.join(', ')}: ya ${skipped.length > 1 ? 'estaban' : 'estaba'} registrado${skipped.length > 1 ? 's' : ''}. Si era otro pago, escríbelo solo.`);
        for (const n of paid) lines.push(`✅ ${n} marcado como pagado`);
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
        return this.reply(ctx, { text: `Dime cuál cambio, por ejemplo "cambia el ${(items[0].merchant ?? items[0].payee ?? 'café').toLowerCase()} a 10" o "el taxi era con efectivo". Cuando esté bien, respóndeme *listo* y los confirmo.` });
      }
    }
    if (kind === 'duplicado') {
      const v = PendingPayload.duplicado.safeParse(payload);
      if (!v.success) return bad();
      await deletePendingAction(db, ctx.user.id, paId);
      if (choice === 'mismo') return this.reply(ctx, { text: 'Perfecto, no lo repito 👍' });
      const p = v.data.prepared as unknown as Prepared;
      const row = await this.insert(ctx, p);
      return this.replyRegistered(ctx, row, p);
    }
    if (kind === 'persona') {
      const v = PendingPayload.persona.safeParse(payload);
      if (!v.success) return bad();
      await deletePendingAction(db, ctx.user.id, paId);
      const p = v.data.prepared as unknown as Prepared;
      if (choice === 'cancelar') return this.reply(ctx, { text: 'Ok, no lo anoto.' });
      if (choice === 'transferencia') return this.reply(ctx, { text: `¿A cuál de tus cuentas fue? Tus cuentas: ${ctx.accounts.map((a) => a.name).join(', ')}. Escríbeme por ejemplo "pasé ${F.N(p.amount_cents)} a Ahorro".` });
      const row = await this.insert(ctx, p);
      return this.replyRegistered(ctx, row, p);
    }
    if (kind === 'cantidad') {
      const v = PendingPayload.cantidad.safeParse(payload);
      if (!v.success) return bad();
      await deletePendingAction(db, ctx.user.id, paId);
      const p = v.data.prepared as unknown as Prepared;
      const q = v.data.quantity;
      if (choice === 'cancelar') return this.reply(ctx, { text: 'Ok, no lo anoto.' });
      const final = choice === 'cada' ? { ...p, amount_cents: p.amount_cents * q, amount_home_cents: p.amount_home_cents * q, note: [p.note, `${q} × ${F.S(p.amount_cents)}`].filter(Boolean).join(' · ') } : p;
      const row = await this.insert(ctx, final);
      return this.replyRegistered(ctx, row, final);
    }
    if (kind === 'compromiso_monto') {
      const v = PendingPayload.compromiso_monto.safeParse(payload);
      if (!v.success) return bad();
      await deletePendingAction(db, ctx.user.id, paId);
      const item = v.data.item as unknown as Item;
      const source = v.data.source;
      if (choice === 'cancelar') return this.reply(ctx, { text: 'Ok, no lo anoto.' });
      if (choice === 'otro') {
        await createPendingAction(db, ctx.user.id, 'pregunta_monto', { item, source });
        return this.reply(ctx, { text: `¿Cuánto fue? Escríbeme solo el monto.` });
      }
      const amount_cents = v.data.amount_cents;
      const occ = (await commitmentOccurrences(db, ctx.user.id, v.data.period, v.data.period)).find((o) => o.id === v.data.commitment_id);
      const p = await this.prepare(ctx, { ...item, amount: amount_cents / 100 }, source);
      const cat = occ?.category_id ?? p.category_id;
      const final: Prepared = { ...p, category_id: cat, account_id: occ?.account_id ?? p.account_id, account_name: ctx.accounts.find((a) => a.id === (occ?.account_id ?? p.account_id))?.name ?? p.account_name, status: cat ? 'confirmada' : p.status, label: cat ? ctx.idx.label(cat) : p.label };
      const row = await this.insert(ctx, final, undefined, { id: v.data.commitment_id, period: v.data.period });
      return this.replyRegistered(ctx, row, final);
    }
    if (kind === 'confirmar_lote') {
      const v = PendingPayload.confirmar_lote.safeParse(payload);
      if (!v.success) return bad();
      await deletePendingAction(db, ctx.user.id, paId);
      let n = 0;
      for (const id of v.data.tx_ids) {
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
    if (!pa && confirm === 'si') { // "sí" escrito a "¿Es Transporte, como cuando le pagaste antes?"
      const last = await lastWhatsappTx(this.d.db, ctx.user.id, 2);
      const antes = last?.type === 'gasto' && last.status === 'por_clasificar' ? await sugerirPorPersona(this.d.db, ctx.user.id, last, ctx.idx) : null;
      if (last && antes) return this.applyCategory(ctx, last, antes.cat.id, antes.nombre);
    }
    if (!pa) return this.reply(ctx, confirm === 'si' ? { text: '👍' } : { text: 'Ok. Si quieres cambiar algo, dime por ejemplo "no, eran 30" o "deshacer".' });
    if (pa.kind === 'registrar_multi') return this.resolvePending(ctx, pa.id, pa.kind, pa.payload, confirm === 'si' ? 'si' : 'despues');
    if (pa.kind === 'duplicado') return this.resolvePending(ctx, pa.id, pa.kind, pa.payload, confirm === 'si' ? 'otro' : 'mismo');
    if (pa.kind === 'confirmar_lote') return this.resolvePending(ctx, pa.id, pa.kind, pa.payload, 'si');
    if (pa.kind === 'pregunta_monto') {
      if (confirm === 'no') { await deletePendingAction(this.d.db, ctx.user.id, pa.id); return this.reply(ctx, { text: 'Ok, lo dejo.' }); }
      return this.reply(ctx, { text: 'Dime el monto y lo registro, por ejemplo "12".' });
    }
    if (pa.kind === 'persona' || pa.kind === 'cantidad' || pa.kind === 'compromiso_monto') return this.resolvePending(ctx, pa.id, pa.kind, pa.payload, confirm === 'si' ? (pa.kind === 'cantidad' ? 'total' : 'si') : 'cancelar');
    return this.reply(ctx, { text: '👍' });
  }

  // ---------- correcciones ----------
  private async correct(ctx: Ctx, c: NonNullable<Understanding['correction']>): Promise<void> {
    const db = this.d.db;
    const target = c.target ? await lastWhatsappTx(db, ctx.user.id, 24, c.target) : null;
    // si nombró un movimiento y no existe, no se toca otro: antes "cambia el uber a 20" sin uber cambiaba el último
    const nombrado = !!c.target && !/^(ultimo|gasto|monto|eso|precio|total|valor|importe)$/.test(norm(c.target));
    const row = target ?? (nombrado ? null : await lastWhatsappTx(db, ctx.user.id, 2));
    if (!row) return this.reply(ctx, { text: c.target ? `No encuentro un movimiento reciente de "${c.target}". Mira los últimos con /movimientos.` : 'No encuentro un movimiento reciente (últimas 2 horas) para corregir. Puedes editarlo en la web con /web.' });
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
      if (row.type === 'ingreso' && !ctx.idx.byName(c.value, 'ingreso')) return this.reply(ctx, { text: `Lo último que anotaste es un ingreso (${row.merchant ?? row.payee ?? 'Ingreso'} ${F.S(row.amount_home_cents)}). Si era un gasto, escribe *deshacer* y anótalo de nuevo, por ejemplo "${c.value} ${Math.round(row.amount_home_cents / 100)}".` });
      if (!cat) return this.reply(ctx, { text: `No encontré la categoría "${c.value}". Elígela de la lista.`, list: this.categoryList(ctx, row, 0) });
      if (row.type === 'gasto') return this.applyCategory(ctx, row, cat.id, tituloDicho(ctx.msg.text ?? '', ctx.idx));
      updated = await updateTx(db, ctx.user.id, row.id, { category_id: cat.id });
      what = `ahora es ${ctx.idx.label(cat.id)}`;
    } else if (c.field === 'account') {
      const acc = matchAccount(ctx.accounts, c.value);
      if (!acc) return this.reply(ctx, { text: `No encontré la cuenta "${c.value}". Tus cuentas: ${ctx.accounts.map((a) => a.name).join(', ')}.` });
      updated = await updateTx(db, ctx.user.id, row.id, { account_id: acc.id });
      what = `ahora salió de ${acc.name}`;
    }
    if (!updated) return this.reply(ctx, { text: 'No pude aplicar la corrección.' });
    // R7.6: queda la huella de la corrección por chat (antes / después / fecha) para la etiqueta "corregido por WhatsApp"
    const antes = { amount_cents: row.amount_cents, occurred_at: row.occurred_at.toISOString(), category_id: row.category_id, account_id: row.account_id };
    const despues = { amount_cents: updated.amount_cents, occurred_at: updated.occurred_at.toISOString(), category_id: updated.category_id, account_id: updated.account_id };
    await markEditedFromWhatsapp(db, ctx.user.id, updated.id, { antes, despues, fecha: this.now().toISOString() }).catch(() => undefined);
    const s = await monthSummary(db, ctx.user, this.now());
    const name = updated.merchant ?? updated.payee ?? updated.cat_name ?? 'El movimiento';
    const lines = [`✏️ ${name} ${what}.`];
    if (updated.type === 'gasto' && updated.status === 'confirmada') {
      lines.push(F.hoyLine(s));
      // efecto en el presupuesto de la categoría
      const root = s.idx.root(updated.category_id);
      const limit = root ? s.budgets.get(root.id) : undefined;
      if (root && limit) { const used = s.spent_by_category.get(root.id) ?? 0; const pct = Math.round((used / limit) * 100); lines.push(`${colorEmoji(color(pct, ctx.user.income_variable))} ${root.name}: ${F.S(used)} de ${F.S(limit)} (${pct} %)`); }
      lines.push(`${s.libre_cents < 0 ? '🔴' : '🟢'} Libre para gastar: ${F.S(s.libre_cents)} (${F.S(s.libre_per_day_cents)} por día)`);
    }
    return this.reply(ctx, { text: lines.join('\n'), buttons: [{ id: `undo:${updated.id}`, title: 'Deshacer' }] });
  }

  private async undo(ctx: Ctx): Promise<void> {
    const row = await lastWhatsappTx(this.d.db, ctx.user.id, 24);
    if (!row) return this.reply(ctx, { text: 'No encuentro un movimiento reciente para deshacer.' });
    await deleteTx(this.d.db, ctx.user.id, row.id);
    const s = await monthSummary(this.d.db, ctx.user, this.now());
    return this.reply(ctx, { text: `↩️ Borré ${row.merchant ?? row.payee ?? row.cat_name ?? 'el último movimiento'} · ${F.S(row.amount_home_cents)}.\n${F.hoyLine(s)}` });
  }

  // ---------- consultas ----------
  private async query(ctx: Ctx, kind: QueryKind): Promise<void> {
    const db = this.d.db;
    const now = this.now();
    switch (kind) {
      case 'menu': {
        const m = F.menuMessage();
        const settings = await getUserSettings(db, ctx.user.id);
        // líneas de los módulos; las de módulos apagados no aparecen
        const extra = BOT_MODULES.flatMap((x) => x.menuLines?.() ?? []).filter((l) => typeof l === 'string' || !l.moduleKey || isModuleOn(settings, l.moduleKey)).map((l) => (typeof l === 'string' ? l : l.text));
        if (extra.length) m.text = m.text.replace('/novedades · Qué cambió', extra.join('\n') + '\n/novedades · Qué cambió');
        return this.reply(ctx, m);
      }
      case 'ayuda': return this.reply(ctx, F.ayudaMessage(ctx.user.name));
      case 'web': {
        const token = await createLoginToken(db, ctx.user.id, 15);
        const url = `${this.d.env.WEB_URL.replace(/\/$/, '')}/entrar/${token}`;
        return this.reply(ctx, { text: `🔗 Tu acceso a la web (vale 15 minutos, un solo uso):\n${url}` });
      }
      case 'saldo': return this.reply(ctx, { text: F.saldoText(await monthSummary(db, ctx.user, now)), buttons: [{ id: 'q:libre', title: 'Libre para gastar' }, { id: 'q:mes', title: 'Ver mes' }] });
      case 'libre': { const nt = await nextTaken(db, ctx.user, now).catch(() => null); return this.reply(ctx, { text: F.libreText(await monthSummary(db, ctx.user, now)) + (nt ? `\n\n💳 Ya tomaste de ${nt.label}: ${F.S(nt.total_cents)}${nt.income_pct !== null ? ` (${nt.income_pct} % de tu sueldo)` : ''}. No se resta de este mes.` : ''), buttons: [{ id: 'q:compromisos', title: 'Compromisos' }] }); }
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
      case 'mes': {
        const s = await monthSummary(db, ctx.user, now);
        const hormiga = await reporteHormiga(db, ctx.user, 'mes', now, null, undefined, ctx.idx).catch(() => null);
        return this.reply(ctx, { text: F.mesText(s, { hormiga }), buttons: [{ id: 'q:mes_tarjeta', title: 'Solo tarjeta' }, { id: 'q:mes_vs', title: 'vs mes anterior' }, { id: 'fr:metas', title: 'Mis metas' }] });
      }
      case 'mes_tarjeta': return this.reply(ctx, { text: F.mesTarjetaText(await monthSummary(db, ctx.user, now)), buttons: [{ id: 'q:mes', title: 'Ver mes' }] });
      case 'mes_vs': {
        const cur = await monthSummary(db, ctx.user, now);
        const prev = await monthSummary(db, ctx.user, now, addMonths(monthOf(ctx.today), -1));
        return this.reply(ctx, { text: F.mesVsText(cur, prev), buttons: [{ id: 'q:mes', title: 'Ver mes' }, { id: 'q:forecast', title: 'Cierre estimado' }] });
      }
      case 'inicio': {
        const s = await monthSummary(db, ctx.user, now);
        const items = await upcomingCommitments(db, ctx.user, 30, now);
        const nuevas = (await listSuggestions(db, ctx.user.id).catch(() => [])).filter((x) => x.status === 'nueva').length;
        const buttons: Button[] = [];
        if (s.pending.total) buttons.push({ id: 'q:pendientes', title: 'Confirmar pendientes' });
        if (nuevas) buttons.push({ id: 'fr:asesor:sug', title: 'Ver sugerencias' });
        const card = s.card_payment ? ctx.accounts.find((a) => a.type === 'credito' && a.name === s.card_payment!.name) : null;
        if (card && s.card_payment!.amount_cents > 0) buttons.push({ id: `metas:tarjeta:pagar:${card.id}`, title: cut(`Pagar ${card.name.replace(/^cr[ée]dito\s+/i, '')}`, 20) });
        for (const b of [{ id: 'q:saldo', title: 'Saldo' }, { id: 'q:dia', title: 'Hoy' }, { id: 'q:mes', title: 'Mes' }]) if (buttons.length < 3) buttons.push(b);
        return this.reply(ctx, { text: F.inicioText(s, ctx.user.name, greeting(ctx.user.name, now, ctx.tz).text.split(',')[0], items, nuevas), buttons });
      }
      case 'presupuesto': {
        const s = await monthSummary(db, ctx.user, now);
        const regla = await reporteRegla(db, ctx.user, repRange('mes', undefined, now, ctx.tz), null, ctx.idx).catch(() => null);
        const parts = regla?.parts ?? [];
        const r = regla && regla.income_cents > 0 ? { necesidad: parts[0]?.real_pct ?? 0, gusto: parts[1]?.real_pct ?? 0, ahorro: parts[2]?.real_pct ?? 0 } : null;
        return this.reply(ctx, { text: F.presupuestoText(s, ctx.user.income_variable, r), buttons: [{ id: 'q:ayuda_tope', title: 'Ajustar un tope' }, { id: 'q:regla', title: 'Ver 50/30/20' }, { id: 'q:forecast', title: 'Cierre estimado' }] });
      }
      case 'ayuda_tope': return this.reply(ctx, { text: `Dime la categoría y el monto: *"tope comida 500"* (desde este mes) o *"tope comida 500 este mes"* (solo este mes). Tus categorías: ${ctx.idx.roots('gasto').map((c) => c.name).join(', ')}.` });
      case 'regla': {
        const regla = await reporteRegla(db, ctx.user, repRange('mes', undefined, now, ctx.tz), null, ctx.idx);
        const lines = [`⚖️ *50/30/20 · ${capital(monthLabel(monthOf(ctx.today)))}*`, ...regla.parts.map((p) => `· ${p.name}: ${F.S(p.amount_cents)} → ${p.real_pct} % (meta ${p.goal_pct} %)`), regla.income_cents > 0 ? `Sobre un ingreso de ${F.S(regla.income_cents)}.` : 'Registra tu ingreso del mes para calcular los porcentajes.', regla.tip ?? ''].filter(Boolean);
        return this.reply(ctx, { text: lines.join('\n'), buttons: [{ id: 'q:presupuesto', title: 'Presupuesto' }] });
      }
      case 'forecast': return this.reply(ctx, { text: F.forecastText(await monthSummary(db, ctx.user, now)), buttons: [{ id: 'q:mes', title: 'Ver mes' }, { id: 'q:presupuesto', title: 'Presupuesto' }] });
      case 'registro': return this.reply(ctx, { text: F.registroText(), buttons: [{ id: 'q:menu', title: 'Menú' }] });
      case 'suscripciones': {
        const list = await listCommitments(db, ctx.user.id);
        const v = subscriptionsView(list, (cid) => norm(ctx.idx.root(cid)?.name ?? '') === 'suscripciones');
        return this.reply(ctx, { text: F.suscripcionesText(v), buttons: [{ id: 'q:compromisos', title: 'Compromisos' }, { id: 'q:proximos_pagos', title: 'Qué pagos vienen' }] });
      }
      case 'proximos_pagos': {
        // misma vista que Calendario › Próximos 30 días en la web (si falla, la versión de chat con solo compromisos)
        const s = await monthSummary(db, ctx.user, now);
        const web = await upcomingPayments(db, ctx.user, 30, now, s).catch(() => null);
        if (web) return this.reply(ctx, { text: F.proximosPagosWebText(web, ctx.today), buttons: [{ id: 'q:libre', title: 'Libre para gastar' }, { id: 'q:suscripciones', title: 'Suscripciones' }] });
        const items = await upcomingCommitments(db, ctx.user, 30, now);
        const v = upcomingPaymentsView(items.filter((i) => !i.on_card), ctx.today, 30, ctx.user.monthly_income_cents ?? 0);
        return this.reply(ctx, { text: F.proximosPagosText(v, ctx.today), buttons: [{ id: 'q:libre', title: 'Libre para gastar' }, { id: 'q:suscripciones', title: 'Suscripciones' }] });
      }
      case 'pendientes': {
        const s = await monthSummary(db, ctx.user, now);
        const rows = (await listTx(db, ctx.user.id, ctx.tz, { status: ['por_confirmar', 'por_clasificar'], limit: 20 })).rows;
        return this.reply(ctx, { text: F.pendientesText(s, rows, ctx.tz, this.d.env.WEB_URL), buttons: s.pending.total ? [{ id: 'q:web', title: 'Abrir web' }] : undefined });
      }
      case 'compromisos': {
        const items = await upcomingCommitments(db, ctx.user, 30, now);
        // la tarjeta por pagar también es un pago que viene, aunque no la hayan creado como compromiso
        for (const c of await cardsView(db, ctx.user, now)) if ((c.closed?.pending_cents ?? 0) > 0 && !items.some((i) => (i as { account_id?: string | null }).account_id === c.account.id && i.amount_cents > 0)) items.push({ name: `Pago ${c.account.name}`, emoji: '💳', amount_cents: c.closed!.pending_cents, next_due: c.closed!.pay_date, paid: false } as unknown as (typeof items)[number]);
        items.sort((a, b) => (a.next_due < b.next_due ? -1 : a.next_due > b.next_due ? 1 : 0));
        return this.reply(ctx, { text: F.compromisosText(items), buttons: [{ id: 'q:libre', title: 'Libre para gastar' }] });
      }
    }
  }

  /** /ingreso · /ingreso fijo|variable · /ingreso 3500 · /ingreso variable 3000 */
  private async setIngreso(ctx: Ctx, tipo: string | null, monto: string | null): Promise<void> {
    const patch: { income_variable?: boolean; monthly_income_cents?: number } = {};
    if (tipo) patch.income_variable = tipo !== 'fijo';
    if (monto) { const n = parseAmount(monto); if (n !== null && n > 0) patch.monthly_income_cents = toCents(n); }
    if (!Object.keys(patch).length) {
      const u = ctx.user;
      return this.reply(ctx, {
        text: `💼 Tu ingreso: *${u.income_variable ? 'variable' : 'fijo'}*${u.monthly_income_cents ? ` · ${F.S(u.monthly_income_cents)} al mes` : ' · monto sin definir'}.\nPara cambiarlo: "/ingreso fijo", "/ingreso variable" o "/ingreso 3500".`,
        buttons: [{ id: 'ing:fijo', title: 'Fijo' }, { id: 'ing:variable', title: 'Variable' }]
      });
    }
    await updateUser(this.d.db, ctx.user.id, patch);
    const u = { ...ctx.user, ...patch };
    return this.reply(ctx, { text: `✅ Ingreso ${u.income_variable ? 'variable (alertas al 60 % y 80 %)' : 'fijo (alertas al 70 % y 90 %)'}${u.monthly_income_cents ? ` · ${F.S(u.monthly_income_cents)} al mes` : ''}.` });
  }

  // ---------- nunca perder un mensaje ----------
  private async saveUnparsed(ctx: Ctx, prefix = 'No entendí del todo 🤔'): Promise<void> {
    const text = ctx.msg.text?.trim();
    if (!text || ctx.msg.kind === 'interactive') return this.reply(ctx, { text: `${prefix} Escríbeme el gasto así: "café 12 con yape", o /menu para ver opciones.` });
    const hasAmount = /\d/.test(text);
    // una pregunta no es un gasto mal escrito: se dice qué sí puede contestar
    if (!hasAmount && /^(que|cual|cuales|cuanto|cuanta|cuando|como|donde|por que|quien|en que|puedo|estoy|dime|dame)\b|\?\s*$/.test(norm(text).replace(/[¿¡]/g, ''))) return this.reply(ctx, { text: `${prefix} Puedo contestarte cosas como:\n· "cuánto gasté en comida la semana pasada"\n· "cuánto me queda" · "en qué se me va la plata"\n· "qué me toca pagar" · "cuánto debo en la black"\n· "¿me alcanza una tele de 2000?"`, buttons: [{ id: 'q:mes', title: 'Ver mes' }, { id: 'q:menu', title: 'Menú' }] });
    if (!hasAmount) {
      return this.reply(ctx, { text: `${prefix} No vi ningún monto en "${text.slice(0, 60)}". Si fue un gasto, escríbelo con el monto: "${text.split(/\s+/).slice(0, 3).join(' ').toLowerCase()} 12". Si querías otra cosa, /menu.`, buttons: [{ id: 'q:menu', title: 'Menú' }, { id: 'q:ayuda', title: 'Ayuda' }] });
    }
    await createTx(this.d.db, ctx.user.id, {
      type: 'gasto', amount_cents: 0, account_id: principalAccount(ctx.accounts)?.id ?? null,
      note: text, status: 'por_confirmar', source: 'whatsapp_texto', wa_message_id: ctx.msg.id, occurred_at: this.now()
    });
    return this.reply(ctx, { text: `${prefix} Lo dejé *Por confirmar* con tu texto para que no se pierda. Si era un gasto, escríbelo así: "café 12 con yape".`, buttons: [{ id: 'q:pendientes', title: 'Ver pendientes' }, { id: 'q:menu', title: 'Menú' }] });
  }

  // ---------- salida ----------
  private async reply(ctx: Ctx, msg: OutMessage): Promise<void> {
    if (ctx.discreet) msg = maskOutgoing(msg);
    return this.send(ctx.msg.phone, ctx.user.id, msg);
  }

  async send(phone: string, userId: string | null, msg: OutMessage): Promise<void> {
    const owner = userId ? await findUserById(this.d.db, userId).catch(() => null) : null;
    if (owner && owner.currency !== 'PEN') msg = { ...msg, text: salida(msg.text, owner), ...(msg.buttons ? { buttons: msg.buttons.map((b) => ({ ...b, title: salida(b.title, owner) })) } : {}), ...(msg.list ? { list: { ...msg.list, rows: msg.list.rows.map((r) => ({ ...r, title: salida(r.title, owner), ...(r.description ? { description: salida(r.description, owner) } : {}) })) } } : {}) };
    if (msg.buttons && msg.buttons.length > MAX_BUTTONS) msg.buttons = msg.buttons.slice(0, MAX_BUTTONS);
    // Límites de Meta en títulos y filas, contando puntos de código: un `, 20)` aguas arriba puede dejar medio emoji de un nombre de cuenta o persona
    if (msg.buttons) msg.buttons = msg.buttons.map((b) => ({ ...b, title: cut(b.title, 20) }));
    if (msg.list) msg.list = { ...msg.list, button: cut(msg.list.button, 20), rows: msg.list.rows.slice(0, 10).map((r) => ({ ...r, title: cut(r.title, 24), ...(r.description ? { description: cut(r.description, 72) } : {}) })) };
    // Límites de Meta: 4096 en texto plano, 1024 en el cuerpo de botones y listas. Si el texto pasa, va en partes
    // y los botones salen al final con un cuerpo corto; así nada se corta a la mitad (ej. /novedades).
    const interactive = !!(msg.buttons?.length || msg.list?.rows.length);
    const max = interactive ? MAX_BODY_INTERACTIVE : MAX_BODY_TEXT;
    if (Array.from(msg.text).length > max) {
      const parts = splitText(msg.text, MAX_BODY_TEXT);
      // el último trozo lleva los botones o la lista, así que debe caber en 1024
      if (interactive) { const last = parts.pop()!; parts.push(...splitText(last, MAX_BODY_INTERACTIVE)); }
      const tail = parts.pop()!;
      for (const part of parts) await this.sendOne(phone, userId, { text: part });
      return this.sendOne(phone, userId, { ...msg, text: tail });
    }
    return this.sendOne(phone, userId, msg);
  }

  private async sendOne(phone: string, userId: string | null, msg: OutMessage): Promise<void> {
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
      // si no salió, no se guardan opciones: un "1" posterior no debe mapear a botones que el usuario nunca vio
      payload: { text: msg.text, buttons: msg.buttons ?? null, list: msg.list ?? null, options: error ? null : optionsOf(msg), transport: this.d.transport.name, error: error ?? null }
    });
  }
}

/** Modo discreto: montos ocultos en el texto, los títulos de botón y las filas de lista */
function maskOutgoing(msg: OutMessage): OutMessage {
  return {
    ...msg, text: maskAmounts(msg.text),
    ...(msg.buttons ? { buttons: msg.buttons.map((b) => ({ ...b, title: maskDigits(b.title) })) } : {}),
    ...(msg.list ? { list: { ...msg.list, rows: msg.list.rows.map((r) => ({ ...r, title: maskDigits(r.title), ...(r.description ? { description: maskAmounts(r.description) } : {}) })) } } : {})
  };
}

function moduleOffText(key: string): string {
  const def = MODULE_DEFS.find((d) => d.key === key);
  const label = def ? `${def.emoji} ${def.label}` : key;
  return `Tienes apagado ${label}. Lo prendes con "prende ${(def?.label ?? key).toLowerCase()}" o en Configuración › Módulos.`;
}

function stripImageData(raw: unknown): unknown {
  if (raw && typeof raw === 'object' && 'image' in (raw as Record<string, unknown>)) {
    const r = raw as { image?: { _data?: string } };
    if (r.image?._data) return { ...r, image: { ...r.image, _data: `[base64 ${r.image._data.length} chars]` } };
  }
  return raw;
}

export { formatMoney };
const capital = F.capital;

/** Quita el medio de pago del nombre del comercio: "Chisitos Yape" → "Chisitos", "con bcp" → "" */
const PAY_WORDS = /\b(con\s+)?(yape|plin|bcp|bbva|interbank|scotiabank|scotia|efectivo|cash|tarjeta|debito|débito|credito|crédito|tunki|lemon|agora|ágora)\b/giu;
function cleanMerchant(m: string): string {
  const out = m.replace(PAY_WORDS, ' ').replace(/\s{2,}/g, ' ').replace(/^[\s·,-]+|[\s·,-]+$/g, '').trim();
  return out || m;
}
