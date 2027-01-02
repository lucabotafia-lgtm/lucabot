// Módulo "asistente" (A1 · R7.7 · R7.8): el "Pregúntale" de la web (hoja en celular, buscador en PC) habla con el mismo
// entendimiento del bot de WhatsApp (Gemini + parser por reglas, categorize, pickAccount) y las mismas consultas del core
// (monthSummary, listConfirmedRows, aggregateByDay, upcomingCommitments). Prefijo /api/asistente/...
//
// Respuestas (una por mensaje):
//   navegar  → te lleva a una pantalla (href)
//   tarjeta  → título + líneas [a, b] + acciones (ej. "Ver en Transacciones")
//   registro → un movimiento: propuesta; si requiere_ok, Aprobar / Rechazar; si no, ya registrado con Deshacer
//   cambios  → varios movimientos (R7.7): los que mueven plata van marcados; Aprobar los N / Rechazar / Solo uno; luego Deshacer
//   texto    → respuesta corta, con chips (tipo "enviar") cuando duda
// Lo que requiere OK se guarda en pending_actions (kind "asistente_propuesta", 30 min) y se ejecuta en /aprobar.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { entrada, formatMoney,
  type Db, type UserRow, type Account, type CategoryIndex, type Rule, type TxRow, type TxStatus, type TxType, type MonthSummary,
  type AsistentePermisos, type AccionKey,
  listAccounts, categoryIndex, listRules, createTx, updateTx, deleteTx, findTx, findDuplicates, dedupeHash, listConfirmedRows, aggregateByDay, listTx,
  createPendingAction, getPendingAction, latestPendingAction, deletePendingAction, bumpRule, monthSummary, commitmentOccurrences, payCommitment, resolveCommitmentAmount, cardDueByAccount, upcomingPayments,
  todayYmd, parseDateHint, atTime, dayStart, dayEnd, addDays, timeLabel, dayLabel, monthLabel, monthInfo, monthFirstDay, monthLastDay, monthOf,
  toCents, parseAmount, matchAccount, principalAccount, classifyAgg, colorEmoji,
  getAsistentePermisos, setAsistentePermisos, aplicarPermisosFrase, accionDeMovimiento, accionDef, debePreguntar, ASISTENTE_ACCIONES, PERMISOS_DEFAULT
} from '@lucabot/core';
import { badRequest, notFound } from '../errors.js';
import { usdRate } from '../env.js';
import { currentUser, requireAuth } from '../plugins/auth.js';
import { parseByRules, norm, stripSymbols } from '../bot/rules-parser.js';
import { parsePaso } from '../bot/paso.js';
import { categorize, quienYQue, pickAccount, pickToAccount, looksLikePerson } from '../bot/categorize.js';
import { createGeminiClient, type GeminiClient } from '../bot/gemini.js';
import type { Item, Understanding, QueryKind } from '../bot/understanding.js';
import { upcomingCommitments } from '../services/views.js';
import { onExpenseRegistered } from './notificaciones.js';
import * as F from '../bot/format.js';

// ---------- tipos de la respuesta ----------
export type Accion =
  | { tipo: 'navegar'; label: string; href: string }
  | { tipo: 'enviar'; label: string; texto: string }                       // chip que manda otro texto al asistente (dudas)
  | { tipo: 'aprobar'; label: string; propuesta_id: string; solo?: number } // solo = n del item (Solo uno)
  | { tipo: 'rechazar'; label: string; propuesta_id: string }
  | { tipo: 'deshacer'; label: string; tx_ids: string[] }
  | { tipo: 'asesor'; label: string; href: string };

export interface PropuestaItem {
  n: number; accion: AccionKey; tipo: TxType; descripcion: string; monto_cents: number; cuenta: string | null; categoria: string | null;
  fecha: string; mueve_plata: boolean; requiere_ok: boolean; aviso: string | null; tx_id?: string;
}

export type Respuesta =
  | { tipo: 'navegar'; texto: string; href: string; acciones: Accion[] }
  | { tipo: 'tarjeta'; texto: string; titulo: string; lineas: { a: string; b?: string }[]; acciones: Accion[] }
  | { tipo: 'registro'; texto: string; propuesta: PropuestaItem; requiere_ok: boolean; propuesta_id?: string; tx_ids?: string[]; acciones: Accion[] }
  | { tipo: 'cambios'; texto: string; items: PropuestaItem[]; requiere_ok: boolean; propuesta_id?: string; tx_ids?: string[]; acciones: Accion[] }
  | { tipo: 'texto'; texto: string; acciones: Accion[]; esperando?: { monto_para: string; prefijo: string } };

/** Movimiento listo para insertar (misma información que el Prepared del bot, con la acción de permisos ya resuelta) */
interface Preparado {
  type: TxType; amount_cents: number; currency: string; fx_rate: number | null; amount_home_cents: number;
  account_id: string | null; to_account_id: string | null; category_id: string | null; merchant: string | null; payee: string | null; payee_person?: boolean; payee_phone?: string | null; operation?: string | null; note: string | null;
  occurred_at: string; status: TxStatus; installments_total: number | null; cuotas_fuera?: number; label: string; account_name: string | null; passthrough?: boolean; rule_id?: string;
  accion: AccionKey; commitment?: { id: string; period: string } | null;
}

interface Ctx { user: UserRow; accounts: Account[]; idx: CategoryIndex; rules: Rule[]; permisos: AsistentePermisos; tz: string; today: string; now: Date }

const PENDING_KIND = 'asistente_propuesta';
const PENDING_TTL_MIN = 30;
const PreparadoSchema = z.looseObject({
  type: z.enum(['gasto', 'ingreso', 'transferencia']), amount_cents: z.number(), amount_home_cents: z.number(), status: z.string(), label: z.string(),
  merchant: z.string().nullable().optional(), accion: z.string()
});
const PropuestaPayload = z.discriminatedUnion('op', [
  z.object({ op: z.literal('registrar'), items: z.array(PreparadoSchema).min(1), vista: z.array(z.looseObject({ n: z.number() })) }),
  z.object({ op: z.literal('borrar'), tx_ids: z.array(z.string().uuid()).min(1), descripcion: z.string() }),
  z.object({ op: z.literal('corregir'), tx_id: z.string().uuid(), patch: z.record(z.string(), z.unknown()), descripcion: z.string() })
]);
type PropuestaPayload = z.infer<typeof PropuestaPayload>;

const uuid = z.string().uuid();
function parse<T>(schema: z.ZodType<T>, data: unknown): T {
  const r = schema.safeParse(data);
  if (!r.success) throw badRequest(r.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '), 'validation');
  return r.data;
}

// ---------- navegación ("dame el flujo del mes", "abre transacciones") ----------
const NAV_VERB = /^(?:dame|abre|abrir|abreme|ve a|vete a|llevame a?|muestrame|mostrar|ver|quiero ver|ir a|entra a|entrar a|pasame|anda a|ensename|mira)\s+/;
const NAV: [RegExp, string, string][] = [
  [/\bflujo\b.*\b(hoy|dia)\b/, '/flujo?p=hoy', 'Flujo › Hoy'],
  [/\bflujo\b.*\b(semana|7 dias|siete dias)\b/, '/flujo?p=7dias', 'Flujo › 7 días'],
  [/\bflujo\b.*\b(ano|anio|anual)\b/, '/flujo?p=anio', 'Flujo › Año'],
  [/\bflujo\b/, '/flujo?p=mes', 'Flujo › Mes'],
  [/\b(pendientes|por confirmar|por clasificar)\b/, '/transacciones?estado=por_confirmar', 'Transacciones › Pendientes'],
  [/\b(transacciones|movimientos|historial)\b/, '/transacciones', 'Transacciones'],
  [/\b(presupuestos?|topes)\b/, '/presupuestos', 'Presupuestos'],
  [/\bcalendario\b/, '/calendario', 'Calendario'],
  [/\bmetas?\b/, '/metas', 'Metas'],
  [/\btarjetas?\b/, '/tarjetas', 'Tarjetas'],
  [/\bprestamos?\b/, '/prestamos', 'Préstamos'],
  [/\bpatrimonio\b/, '/patrimonio', 'Patrimonio'],
  [/\breportes?\b/, '/reportes', 'Reportes'],
  [/\basesor\b/, '/asesor', 'Asesor IA'],
  [/\bcompartidos?\b/, '/compartidos', 'Compartidos'],
  [/\b(notificaciones|avisos)\b/, '/notificaciones', 'Notificaciones'],
  [/\b(configuracion|ajustes)\b/, '/configuracion', 'Configuración'],
  [/\b(cuentas|mis cuentas|billetera)\b/, '/billetera', 'Mi billetera'],
  [/\bcategorias\b/, '/categorias', 'Categorías'],
  [/\b(diagnostico|salud financiera)\b/, '/diagnostico', 'Diagnóstico'],
  [/\b(inicio|home|principal)\b/, '/', 'Home']
];

function navegarPor(texto: string): { href: string; label: string; conVerbo: boolean } | null {
  const t = norm(texto).replace(/[¿?¡!.]/g, '').trim();
  const conVerbo = NAV_VERB.test(t);
  const cuerpo = t.replace(NAV_VERB, '').replace(/^(el|la|los|las|mi|mis)\s+/, '');
  // sin verbo solo vale si el texto es casi el nombre de la pantalla ("transacciones", "flujo del mes")
  if (!conVerbo && cuerpo.split(' ').length > 4) return null;
  if (!conVerbo && /\d/.test(cuerpo)) return null;
  for (const [re, href, label] of NAV) if (re.test(cuerpo)) return { href, label, conVerbo };
  return null;
}

// ---------- periodos para "gastos de <periodo>" ----------
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'setiembre', 'octubre', 'noviembre', 'diciembre'];
function mesIndex(nombre: string): number { const i = MESES.indexOf(nombre); return i === 9 ? 8 : i > 9 ? i - 1 : i; }

/** Rango [from, to] en Ymd para una frase de periodo, o 'duda' cuando es ambigua (semestre) */
function periodoDe(t: string, today: string): { from: string; to: string; label: string } | 'duda' | null {
  const m = monthOf(today);
  const y = Number(m.slice(0, 4));
  if (/\bsemestre\b/.test(t)) return 'duda';
  if (/\b(ultimos|los ultimos)?\s*6 meses|seis meses\b/.test(t)) { const from = monthFirstDay(addMonthsYm(m, -5)); return { from, to: today, label: 'últimos 6 meses' }; }
  const rango = t.match(/\b(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)\s+(?:a|hasta)\s+(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)\b/);
  if (rango) { const a = mesIndex(rango[1]); const b = mesIndex(rango[2]); const ya = a > Number(m.slice(5, 7)) - 1 ? y - 1 : y; return { from: monthFirstDay(`${ya}-${String(a + 1).padStart(2, '0')}`), to: monthLastDay(`${ya}-${String(b + 1).padStart(2, '0')}`), label: `${rango[1]} a ${rango[2]}` }; }
  if (/\bmes pasado\b/.test(t)) { const pm = addMonthsYm(m, -1); return { from: monthFirstDay(pm), to: monthLastDay(pm), label: monthLabel(pm) }; }
  if (/\b(este mes|del mes|el mes)\b/.test(t)) return { from: monthFirstDay(m), to: today, label: monthLabel(m) };
  const mes = t.match(/\b(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)\b/);
  if (mes) { const i = mesIndex(mes[1]); const yy = i > Number(m.slice(5, 7)) - 1 ? y - 1 : y; const mm = `${yy}-${String(i + 1).padStart(2, '0')}`; return { from: monthFirstDay(mm), to: monthLastDay(mm), label: monthLabel(mm) }; }
  if (/\b(hoy)\b/.test(t)) return { from: today, to: today, label: 'hoy' };
  if (/\bayer\b/.test(t)) { const a = addDays(today, -1); return { from: a, to: a, label: 'ayer' }; }
  if (/\b(semana|7 dias|siete dias)\b/.test(t)) return { from: addDays(today, -6), to: today, label: 'últimos 7 días' };
  if (/\b(este ano|este anio|del ano|del anio|anual)\b/.test(t)) return { from: `${y}-01-01`, to: today, label: String(y) };
  return null;
}
function addMonthsYm(ym: string, n: number): string {
  const y = Number(ym.slice(0, 4)); const mo = Number(ym.slice(5, 7)) - 1 + n;
  const d = new Date(Date.UTC(y, mo, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

// ---------- motor ----------
export class Asistente {
  private gemini: GeminiClient | null;
  constructor(private app: FastifyInstance, private now: () => Date = () => new Date()) {
    this.gemini = createGeminiClient(app.env.GEMINI_API_KEY, app.env.GEMINI_MODEL, app.log);
  }
  private get db(): Db { return this.app.db; }

  async ctx(user: UserRow): Promise<Ctx> {
    const [accounts, idx, rules, permisos] = await Promise.all([listAccounts(this.db, user.id), categoryIndex(this.db, user.id), listRules(this.db, user.id), getAsistentePermisos(this.db, user.id)]);
    const now = this.now();
    return { user, accounts, idx, rules, permisos, tz: user.timezone, today: todayYmd(now, user.timezone), now };
  }

  // ----- entrada principal -----
  async responder(ctx: Ctx, input: { texto?: string; imagen?: { data: string; mime: string }; historial: number }): Promise<Respuesta> {
    const texto = (input.texto ?? '').trim();
    const largo = input.historial >= 6;
    const r = await this.responderInner(ctx, texto, input.imagen);
    // conversación larga o no entendida: se ofrece seguir en Asesor IA con el contexto
    if ((largo && (r.tipo === 'texto' || input.historial >= 10)) && !r.acciones.some((a) => a.tipo === 'asesor')) {
      r.acciones.push({ tipo: 'asesor', label: 'Ir a Asesor IA', href: `/asesor?t=chat&q=${encodeURIComponent(texto.slice(0, 200))}` });
      if (r.tipo === 'texto') r.texto += '\nEsto se está alargando. ¿Seguimos en Asesor IA con todo el contexto?';
    }
    return r;
  }

  private async responderInner(ctx: Ctx, texto: string, imagen?: { data: string; mime: string }): Promise<Respuesta> {
    if (imagen) {
      if (!this.gemini) return this.texto('No puedo leer fotos en este servidor. Escríbeme el monto y el comercio, por ejemplo "Plaza Vea 85 con la tarjeta", y lo registro.');
      const u = await this.entender(ctx, { text: texto || undefined, image: imagen });
      if (u.intent === 'registrar' && u.items.length) return this.registrar(ctx, u.items, texto);
      return this.texto('No logré leer el voucher 😕 Escríbeme el monto y el comercio y lo registro.');
    }
    if (!texto) return this.ayuda(ctx);

    // R7.8: "no me preguntes para registrar gastos, pero sí para mover plata"
    const perm = await aplicarPermisosFrase(this.db, ctx.user.id, texto);
    if (perm) {
      ctx.permisos = await getAsistentePermisos(this.db, ctx.user.id);
      return { tipo: 'tarjeta', texto: perm.split('\n')[0], titulo: 'Asistente · permisos', lineas: ASISTENTE_ACCIONES.map((a) => ({ a: `${a.emoji} ${a.label}`, b: ctx.permisos[a.key] === 'solo' ? 'Solo' : 'Pregunta' })), acciones: [{ tipo: 'navegar', label: 'Configuración › Asistente', href: '/configuracion/asistente' }] };
    }

    // navegación
    // sin verbo ("pendientes", "compromisos") gana la consulta del bot si la hay; con verbo ("abre pendientes") se navega
    const nav = navegarPor(texto);
    if (nav && !nav.conVerbo && parseByRules(texto).intent === 'consulta') return this.actuar(ctx, await this.entender(ctx, { text: texto }), texto);
    if (nav) return { tipo: 'navegar', texto: `Listo, te llevo a ${nav.label}.`, href: nav.href, acciones: [{ tipo: 'navegar', label: `Abrir ${nav.label}`, href: nav.href }] };

    // "gastos de abril", "cuánto gasté la semana pasada", "dame los gastos del semestre" (duda → dos chips)
    const t = norm(texto).replace(/[¿?¡!.]/g, '').trim();
    if (/\b(gastos?|gaste|cuanto)\b/.test(t) && !/\d/.test(t.replace(/\b(7|6)\b/g, ''))) {
      const per = periodoDe(t, ctx.today);
      if (per === 'duda') return this.texto('¿Cuál semestre?', [{ tipo: 'enviar', label: 'Últimos 6 meses', texto: 'gastos de los últimos 6 meses' }, { tipo: 'enviar', label: 'Enero a junio', texto: 'gastos de enero a junio' }]);
      if (per && !(per.label === 'hoy' || per.label === monthLabel(monthOf(ctx.today)) && /\b(como voy|resumen)\b/.test(t))) return this.gastosDe(ctx, per);
    }

    const u = await this.entender(ctx, { text: texto });
    return this.actuar(ctx, u, texto);
  }

  private async entender(ctx: Ctx, input: { text?: string; image?: { data: string; mime: string } }): Promise<Understanding> {
    const context = { categories: ctx.idx.all.filter((c) => c.kind === 'gasto' && !ctx.idx.isHidden(c)).map((c) => ctx.idx.label(c.id)), accounts: ctx.accounts.map((a) => a.name), today: ctx.today };
    if (this.gemini) { const g = await this.gemini.understand(input, context); if (g) return g; }
    if (input.text) return parseByRules(input.text, ctx.accounts.map((a) => a.name));
    return { intent: 'otro', items: [], source: 'reglas' };
  }

  private async actuar(ctx: Ctx, u: Understanding, texto: string): Promise<Respuesta> {
    switch (u.intent) {
      case 'consulta': return this.consulta(ctx, u.query?.kind ?? 'menu');
      case 'ayuda': return this.ayuda(ctx);
      case 'deshacer': return this.deshacerUltimo(ctx);
      case 'confirmar': return this.confirmarPorTexto(ctx, u.confirm ?? 'si');
      case 'corregir': return u.correction ? this.corregir(ctx, u.correction) : this.texto('No entendí qué corregir. Prueba "no, eran 30" o "era de ayer".');
      case 'registrar': return u.items.length ? this.registrar(ctx, u.items, texto) : this.noEntendi(texto);
      default: return this.noEntendi(texto);
    }
  }

  // ----- respuestas cortas -----
  private texto(texto: string, acciones: Accion[] = []): Respuesta { return { tipo: 'texto', texto, acciones }; }

  private ayuda(ctx: Ctx): Respuesta {
    return this.texto(`Hola ${ctx.user.name.split(' ')[0]} 👋 Pregúntame o pídeme cosas como estas:`, [
      { tipo: 'enviar', label: '¿Cuánto gasté hoy?', texto: '¿cuánto gasté hoy?' },
      { tipo: 'enviar', label: 'Dame el flujo del mes', texto: 'dame el flujo del mes' },
      { tipo: 'enviar', label: 'Registra 25 de almuerzo con Yape', texto: 'registra 25 de almuerzo con yape' },
      { tipo: 'enviar', label: '¿Qué pagos vienen?', texto: 'próximos pagos' }
    ]);
  }

  private noEntendi(texto: string): Respuesta {
    const sinMonto = !/\d/.test(texto);
    return this.texto(sinMonto
      ? `No entendí del todo 🤔 No vi ningún monto en "${texto.slice(0, 60)}". Si fue un gasto, escríbelo con el monto, por ejemplo "${texto.split(/\s+/).slice(0, 3).join(' ').toLowerCase()} 12".`
      : 'No entendí del todo 🤔 Escríbeme el gasto así: "café 12 con yape", o pídeme una pantalla: "dame el flujo del mes".',
    [{ tipo: 'enviar', label: 'Ayuda', texto: 'ayuda' }, { tipo: 'navegar', label: 'Nuevo gasto', href: '/nuevo' }]);
  }

  // ----- consultas (mismas fuentes que el bot: monthSummary, listConfirmedRows, aggregateByDay, upcomingCommitments) -----
  private async consulta(ctx: Ctx, kind: QueryKind): Promise<Respuesta> {
    const db = this.db;
    const S = F.S;
    switch (kind) {
      case 'menu': case 'ayuda': return this.ayuda(ctx);
      case 'web': return { tipo: 'navegar', texto: 'Ya estás en la web 😉 Te llevo al Home.', href: '/', acciones: [{ tipo: 'navegar', label: 'Abrir Home', href: '/' }] };
      case 'saldo': {
        const s = await monthSummary(db, ctx.user, ctx.now);
        const cuentas = s.accounts.filter((a) => a.is_active).map((a) => ({ a: a.name, b: a.currency === 'USD' ? formatMoney(a.balance_cents, { currency: 'USD' }) : S(a.balance_cents) }));
        return { tipo: 'tarjeta', texto: `Tienes ${S(s.money.disponible_cents)} disponibles y ${S(s.money.ahorrado_cents)} ahorrados.`, titulo: 'Tu plata hoy', lineas: [{ a: 'Disponible', b: S(s.money.disponible_cents) }, { a: 'Ahorrado', b: S(s.money.ahorrado_cents) }, { a: 'Total', b: S(s.money.total_cents) }, ...cuentas], acciones: [{ tipo: 'navegar', label: 'Ver mi billetera', href: '/billetera' }, { tipo: 'enviar', label: 'Libre para gastar', texto: 'libre' }] };
      }
      case 'libre': {
        const s = await monthSummary(db, ctx.user, ctx.now);
        return { tipo: 'tarjeta', texto: `Te quedan ${S(s.libre_cents)} libres para gastar, ${S(s.libre_per_day_cents)} por día.`, titulo: `Libre para gastar · ${s.info.days_left} días`, lineas: [{ a: 'Disponible', b: S(s.money.disponible_cents) }, ...(s.expected_income_cents > 0 ? [{ a: s.expected_income_late ? '+ Sueldo que se atrasó' : '+ Sueldo que aún no entra', b: S(s.expected_income_cents) }] : []), { a: '− Compromisos pendientes', b: S(s.commitments_pending_cents) }, { a: '− Aportes a metas', b: S(s.goals_pending_cents) }, { a: 'Libre', b: S(s.libre_cents) }, { a: 'Por día', b: S(s.libre_per_day_cents) }], acciones: [{ tipo: 'navegar', label: 'Ver Flujo › Mes', href: '/flujo?p=mes' }] };
      }
      case 'dia': {
        const s = await monthSummary(db, ctx.user, ctx.now);
        const rows = (await listConfirmedRows(db, ctx.user.id, dayStart(ctx.today, ctx.tz), dayEnd(ctx.today, ctx.tz))).filter((r) => r.type === 'gasto');
        const t = s.today;
        const estado = !t.has_goal ? 'aún sin presupuesto' : t.goal_cents <= 0 ? 'ya usaste tu presupuesto variable del mes' : t.left_cents >= 0 ? 'dentro de meta' : `te pasaste por ${S(-t.left_cents)}`;
        const texto = t.goal_cents > 0 ? `Hoy llevas ${S(t.spent_cents)} de ${S(t.goal_cents)}, ${estado}.` : `Hoy llevas ${S(t.spent_cents)}, ${estado}.`;
        return { tipo: 'tarjeta', texto, titulo: `Hoy · ${rows.length} ${rows.length === 1 ? 'gasto' : 'gastos'}`, lineas: rows.length ? rows.slice(0, 8).map((r) => ({ a: `${r.cat_emoji ?? '💸'} ${r.merchant ?? r.payee ?? r.cat_name ?? 'Gasto'}${r.acc_name ? ` · ${r.acc_name}` : ''}`, b: S(r.amount_home_cents) })) : [{ a: 'Aún no registras gastos hoy.' }], acciones: [{ tipo: 'navegar', label: 'Ver en Transacciones', href: '/transacciones?p=hoy' }] };
      }
      case '7dias': {
        const from = addDays(ctx.today, -6);
        const aggs = await aggregateByDay(db, ctx.user.id, ctx.tz, dayStart(from, ctx.tz), dayEnd(ctx.today, ctx.tz));
        const byDay = new Map<string, number>(); const byCat = new Map<string, number>(); let total = 0;
        for (const a of aggs) { if (a.type !== 'gasto') continue; total += a.amount_cents; byDay.set(a.day, (byDay.get(a.day) ?? 0) + a.amount_cents); const root = classifyAgg(a, ctx.idx).root ?? 'sin'; byCat.set(root, (byCat.get(root) ?? 0) + a.amount_cents); }
        const dias = Array.from({ length: 7 }, (_, i) => addDays(from, i)).map((d) => ({ a: dayLabel(d), b: S(byDay.get(d) ?? 0) }));
        const top = [...byCat.entries()].sort((x, y) => y[1] - x[1]).slice(0, 3).map(([id, amt]) => ({ a: `· ${ctx.idx.get(id)?.name ?? 'Por clasificar'}`, b: S(amt) }));
        return { tipo: 'tarjeta', texto: `En los últimos 7 días gastaste ${S(total)}, ${S(Math.round(total / 7))} por día.`, titulo: `Últimos 7 días · ${S(total)}`, lineas: [...dias, ...(top.length ? [{ a: 'Top categorías' }, ...top] : [])], acciones: [{ tipo: 'navegar', label: 'Ver Flujo › 7 días', href: '/flujo?p=7dias' }] };
      }
      case 'mes': {
        const s = await monthSummary(db, ctx.user, ctx.now);
        const top = [...s.spent_by_category.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([id, amt]) => { const c = s.idx.get(id); return { a: c ? `${c.emoji} ${c.name}` : '❔ Por clasificar', b: S(amt) }; });
        const pct = s.budget_total_cents > 0 ? Math.round((s.expense_cents / s.budget_total_cents) * 100) : 0;
        return { tipo: 'tarjeta', texto: `${colorEmoji(s.status.color)} ${s.status.title}. ${s.status.detail}`, titulo: `${F.capital(monthLabel(s.info.month))} · día ${s.info.day} de ${s.info.days_in_month}`, lineas: [{ a: 'Ingresos', b: S(s.income_cents) }, { a: 'Gastos', b: S(s.expense_cents) }, { a: 'Ahorro', b: S(s.income_cents - s.expense_cents) }, { a: 'Libre que te queda', b: S(s.libre_cents) }, { a: 'Presupuesto usado', b: `${pct} %` }, ...(top.length ? [{ a: 'Top 3' }, ...top] : [])], acciones: [{ tipo: 'navegar', label: 'Ver Flujo › Mes', href: '/flujo?p=mes' }, { tipo: 'navegar', label: 'Reportes', href: '/reportes' }] };
      }
      case 'pendientes': {
        const s = await monthSummary(db, ctx.user, ctx.now);
        const rows = (await listTx(db, ctx.user.id, ctx.tz, { status: ['por_confirmar', 'por_clasificar'], limit: 20 })).rows;
        const pc = rows.filter((r) => r.status === 'por_confirmar'); const pcl = rows.filter((r) => r.status === 'por_clasificar');
        const lineas = [{ a: 'Por confirmar', b: String(pc.length) }, ...pc.slice(0, 4).map((r) => ({ a: `· ${dayLabel(todayYmd(r.occurred_at, ctx.tz))} ${r.merchant ?? r.payee ?? r.note ?? 'Movimiento'}`, b: S(r.amount_home_cents) })), { a: 'Por clasificar', b: String(pcl.length) }, ...pcl.slice(0, 4).map((r) => ({ a: `· ${dayLabel(todayYmd(r.occurred_at, ctx.tz))} ${r.merchant ?? r.payee ?? 'Gasto'}`, b: S(r.amount_home_cents) }))];
        return { tipo: 'tarjeta', texto: s.pending.total ? `Tienes ${s.pending.total} pendientes. Los resuelves con un toque en Transacciones.` : '✅ Nada por confirmar ni clasificar.', titulo: `Pendientes · ${s.pending.total}`, lineas, acciones: [{ tipo: 'navegar', label: 'Resolver en Transacciones', href: '/transacciones?estado=por_confirmar' }] };
      }
      case 'compromisos': {
        const items = (await upcomingCommitments(db, ctx.user, 30, ctx.now)).filter((i) => !i.on_card);
        const pend = items.filter((i) => !i.paid);
        const total = pend.reduce((a, i) => a + i.amount_cents, 0);
        return { tipo: 'tarjeta', texto: items.length ? `Tienes ${pend.length} pagos pendientes por ${S(total)} en los próximos 30 días.` : 'No tienes pagos en los próximos 30 días.', titulo: 'Próximos pagos', lineas: items.slice(0, 8).map((i) => ({ a: `${i.paid ? '✅' : i.emoji} ${dayLabel(i.next_due)} · ${i.name}`, b: `${S(i.amount_cents)}${i.paid ? ' · pagado' : ''}` })), acciones: [{ tipo: 'navegar', label: 'Ver Calendario', href: '/calendario' }] };
      }
      // "qué pagos vienen": la MISMA vista que Calendario › Próximos 30 días y que el bot (compromisos, aportes, pago de tarjeta)
      case 'proximos_pagos': {
        const v = await upcomingPayments(db, ctx.user, 30, ctx.now, await monthSummary(db, ctx.user, ctx.now));
        const c = v.cash;
        const base = c.income_in_window ? `lo que tienes más tu sueldo del ${dayLabel(c.pay_date!)}` : 'lo que tienes';
        return { tipo: 'tarjeta', texto: v.items.length ? `${v.items.length} pago${v.items.length === 1 ? '' : 's'} por ${S(v.total_cents)} hasta el ${dayLabel(v.to)}. ${c.enough ? `✅ Alcanza con ${base}.` : `⚠️ Con ${base} faltan ${S(c.gap_cents)}.`}` : `No tienes pagos pendientes hasta el ${dayLabel(v.to)}.`, titulo: 'Próximos 30 días', lineas: v.items.slice(0, 8).map((i) => ({ a: `${i.emoji} ${dayLabel(i.due)} · ${i.name}${i.postponed ? ' (pospuesto)' : ''}`, b: S(i.amount_cents) })), acciones: [{ tipo: 'navegar', label: 'Ver Calendario', href: '/calendario' }] };
      }
      case 'inicio': return { tipo: 'navegar', texto: 'Te llevo al Home.', href: '/', acciones: [{ tipo: 'navegar', label: 'Abrir Home', href: '/' }] };
      case 'presupuesto': case 'ayuda_tope': case 'regla': return { tipo: 'navegar', texto: 'Te llevo a Presupuestos.', href: '/presupuestos', acciones: [{ tipo: 'navegar', label: 'Abrir Presupuestos', href: '/presupuestos' }] };
      case 'forecast': case 'mes_tarjeta': case 'mes_vs': return { tipo: 'navegar', texto: 'Te llevo a Flujo › Mes.', href: '/flujo?p=mes', acciones: [{ tipo: 'navegar', label: 'Abrir Flujo', href: '/flujo?p=mes' }] };
      case 'suscripciones': return { tipo: 'navegar', texto: 'Te llevo a Calendario, donde están tus recurrentes.', href: '/calendario', acciones: [{ tipo: 'navegar', label: 'Abrir Calendario', href: '/calendario' }] };
      case 'registro': return { tipo: 'navegar', texto: 'Te llevo a Nuevo gasto.', href: '/nuevo', acciones: [{ tipo: 'navegar', label: 'Nuevo gasto', href: '/nuevo' }] };
      default: return this.ayuda(ctx);
    }
  }

  /** "gastos de abril", "gastos de los últimos 6 meses": total, promedio y top 3 por categoría */
  private async gastosDe(ctx: Ctx, per: { from: string; to: string; label: string }): Promise<Respuesta> {
    const aggs = await aggregateByDay(this.db, ctx.user.id, ctx.tz, dayStart(per.from, ctx.tz), dayEnd(per.to, ctx.tz));
    const byCat = new Map<string, number>(); let total = 0; let n = 0;
    for (const a of aggs) { if (a.type !== 'gasto') continue; total += a.amount_cents; n += a.count ?? 1; const root = classifyAgg(a, ctx.idx).root ?? 'sin'; byCat.set(root, (byCat.get(root) ?? 0) + a.amount_cents); }
    const top = [...byCat.entries()].sort((x, y) => y[1] - x[1]).slice(0, 3).map(([id, amt]) => ({ a: `· ${ctx.idx.get(id)?.emoji ?? '❔'} ${ctx.idx.get(id)?.name ?? 'Por clasificar'}`, b: F.S(amt) }));
    const href = per.from === per.to && per.to === ctx.today ? '/transacciones?p=hoy' : per.from === addDays(ctx.today, -6) ? '/transacciones?p=7dias' : per.from === monthFirstDay(monthOf(ctx.today)) ? '/transacciones?p=mes' : '/reportes?p=anio';
    return { tipo: 'tarjeta', texto: total ? `En ${per.label} gastaste ${F.S(total)} en ${n} ${n === 1 ? 'movimiento' : 'movimientos'}.` : `No tienes gastos registrados en ${per.label}.`, titulo: `Gastos · ${per.label}`, lineas: [{ a: 'Total', b: F.S(total) }, { a: 'Del', b: `${dayLabel(per.from)} al ${dayLabel(per.to)}` }, ...(top.length ? [{ a: 'Top categorías' }, ...top] : [])], acciones: [{ tipo: 'navegar', label: href.startsWith('/reportes') ? 'Ver en Reportes' : 'Ver en Transacciones', href }] };
  }

  // ----- registro -----
  private async preparar(ctx: Ctx, item: Item): Promise<Preparado> {
    const amount_cents = item.amount !== null ? toCents(item.amount) : 0;
    const currency = (item.currency ?? 'PEN').toUpperCase() === 'USD' ? 'USD' : 'PEN';
    const fx_rate = currency === 'USD' ? usdRate(ctx.user, this.app.env) : null;
    const amount_home_cents = fx_rate ? Math.round(amount_cents * fx_rate) : amount_cents;
    let account = item.type === 'transferencia' ? matchAccount(ctx.accounts, item.account_hint) ?? ctx.accounts.find((a) => a.kind === 'gastar' && a.type === 'debito') ?? principalAccount(ctx.accounts) : pickAccount(item, ctx.accounts);
    // cuotas solo con tarjeta de crédito: si no dijo con cuál y tiene una sola, es esa; si pagó con otra cosa, va como un solo pago
    const pideCuotas = item.type === 'gasto' && (item.installments ?? 0) > 1;
    if (pideCuotas && account?.type !== 'credito' && !item.account_hint) { const cr = ctx.accounts.filter((a) => a.type === 'credito' && a.is_active); if (cr.length === 1) account = cr[0]; }
    const cuotas = pideCuotas && account?.type === 'credito' ? item.installments! : null;
    const to = item.type === 'transferencia' ? pickToAccount(item, ctx.accounts) : null;
    const cat = item.type === 'transferencia' ? { category: null, via: 'ninguna' as const } : categorize(item, ctx.idx, ctx.rules);
    const day = parseDateHint(item.date_hint, ctx.today) ?? ctx.today;
    const occurred = item.time_hint && /^\d{1,2}:\d{2}$/.test(item.time_hint) ? atTime(day, item.time_hint, ctx.tz) : day === ctx.today ? ctx.now : atTime(day, '12:00', ctx.tz);
    const status: TxStatus = item.type === 'gasto' && !cat.category ? 'por_clasificar' : 'confirmada';
    const note = item.note?.trim() || null;
    const pagoTarjeta = item.type === 'transferencia' && (to?.type === 'credito' || /tarjeta/.test(norm(item.to_account_hint ?? '')));
    return {
      type: item.type, amount_cents, currency, fx_rate, amount_home_cents, account_id: account?.id ?? null, to_account_id: to?.id ?? null, category_id: cat.category?.id ?? null,
      ...quienYQue(item), operation: item.operation_number ?? null, note, occurred_at: occurred.toISOString(), status, installments_total: cuotas, cuotas_fuera: pideCuotas && !cuotas ? item.installments! : undefined,
      label: cat.category ? ctx.idx.label(cat.category.id) : 'Por clasificar', account_name: account?.name ?? null, rule_id: cat.rule?.id,
      accion: accionDeMovimiento(item.type, { pago_tarjeta: pagoTarjeta })
    };
  }

  private vista(ctx: Ctx, p: Preparado, n: number, aviso: string | null, requiere_ok: boolean): PropuestaItem {
    const destino = p.to_account_id ? ctx.accounts.find((a) => a.id === p.to_account_id)?.name ?? null : null;
    const descripcion = p.type === 'transferencia' ? `${p.merchant ?? p.payee ?? 'Transferencia'}${destino ? ` → ${destino}` : ''}` : p.merchant ?? p.payee ?? p.label;
    return { n, accion: p.accion, tipo: p.type, descripcion, monto_cents: p.amount_home_cents, cuenta: p.account_name, categoria: p.type === 'gasto' ? p.label : p.type === 'ingreso' ? 'Ingreso' : p.passthrough ? 'Plata de paso' : 'Transferencia', fecha: todayYmd(new Date(p.occurred_at), ctx.tz), mueve_plata: accionDef(p.accion).mueve_plata, requiere_ok, aviso };
  }

  private async duplicadoDe(ctx: Ctx, p: Preparado): Promise<TxRow | null> {
    if (p.type !== 'gasto' && p.type !== 'ingreso') return null;
    return (await findDuplicates(this.db, ctx.user.id, dedupeHash(p.amount_home_cents, p.account_id, p.payee ?? p.merchant), new Date(p.occurred_at), p.type))[0] ?? null;
  }

  private cuando(ctx: Ctx, at: Date): string {
    const d = todayYmd(at, ctx.tz); const h = timeLabel(at, ctx.tz);
    return d === ctx.today ? `hoy a las ${h}` : d === addDays(ctx.today, -1) ? `ayer a las ${h}` : `el ${dayLabel(d)} a las ${h}`;
  }

  /** Compromiso pendiente del mes que calza por nombre (y monto ±5 % si se da) */
  private async compromisoQueCalza(ctx: Ctx, name: string, amountCents?: number, categoryId?: string | null) {
    const info = monthInfo(ctx.now, ctx.tz);
    const occ = (await commitmentOccurrences(this.db, ctx.user.id, info.first, info.last)).filter((o) => !o.paid);
    const dueByCard = await cardDueByAccount(this.db, ctx.user, ctx.now, ctx.accounts).catch(() => undefined); // "pago de tarjeta" vale lo que vence del corte cerrado, igual que el bot y el Home
    const n = norm(name);
    for (const o of occ) {
      const amount = resolveCommitmentAmount(o, ctx.accounts, dueByCard);
      const byName = !!n && (norm(o.name) === n || norm(o.name).includes(n) || n.includes(norm(o.name)));
      if (amountCents === undefined) { if (byName) return { o, amount }; continue; }
      const sameCat = categoryId && o.category_id && ctx.idx.root(o.category_id)?.id === ctx.idx.root(categoryId)?.id;
      const close = amount > 0 && Math.abs(amount - amountCents) <= amount * 0.05;
      if ((byName || sameCat) && close) return { o, amount };
    }
    return null;
  }

  private async registrar(ctx: Ctx, items: Item[], textoOriginal: string): Promise<Respuesta> {
    const conMonto = items.filter((i) => i.amount !== null && i.amount > 0);
    const sinMonto = items.filter((i) => !(i.amount !== null && i.amount > 0));
    // sin monto: "pagué el alquiler" → si hay un compromiso pendiente con ese nombre se propone su monto; si no, se pide el monto
    if (!conMonto.length && sinMonto.length) {
      const it = sinMonto[0];
      if (it.type === 'gasto' && (it.merchant ?? it.payee)) {
        const hit = await this.compromisoQueCalza(ctx, (it.merchant ?? it.payee)!);
        if (hit && hit.amount > 0) {
          const p = await this.preparar(ctx, { ...it, amount: hit.amount / 100 });
          const final: Preparado = { ...p, category_id: hit.o.category_id ?? p.category_id, account_id: hit.o.account_id ?? p.account_id, account_name: ctx.accounts.find((a) => a.id === (hit.o.account_id ?? p.account_id))?.name ?? p.account_name, status: hit.o.category_id ? 'confirmada' : p.status, label: hit.o.category_id ? ctx.idx.label(hit.o.category_id) : p.label, accion: 'pagos', commitment: { id: hit.o.id, period: hit.o.period } };
          return this.proponer(ctx, [final], [`${hit.o.emoji} ${hit.o.name} está pendiente este mes por ${F.S(hit.amount)}.`], true);
        }
      }
      const que = it.merchant ? `el ${it.merchant.toLowerCase()}` : 'ese gasto';
      const prefijo = [it.merchant ?? it.payee ?? 'gasto', it.account_hint ? `con ${it.account_hint}` : '', it.date_hint ?? ''].filter(Boolean).join(' ');
      return { tipo: 'texto', texto: `¿Cuánto fue ${que}? Escríbeme solo el monto, por ejemplo "12".`, acciones: [], esperando: { monto_para: it.merchant ?? it.payee ?? 'Gasto', prefijo } };
    }
    const dePaso = conMonto.length === 1 ? parsePaso(textoOriginal) : null;
    const preparados: Preparado[] = [];
    const avisos: (string | null)[] = [];
    let forzarOk = false;
    for (const it of conMonto) {
      let p = await this.preparar(ctx, it);
      let aviso: string | null = null;
      // cantidad × precio: "2 polos a 30" → ¿en total o cada uno?
      if (conMonto.length === 1 && it.quantity && it.quantity > 1 && it.quantity <= 10) {
        const m = (p.merchant ?? p.payee)?.toLowerCase() ?? 'unidades';
        return this.texto(`¿Fueron ${F.S(p.amount_cents)} en total por ${it.quantity} ${m}?`, [{ tipo: 'enviar', label: `Sí, ${F.S(p.amount_cents)} total`, texto: `${m} ${p.amount_cents / 100}` }, { tipo: 'enviar', label: `No, ${F.S(p.amount_cents)} c/u`, texto: `${m} ${(p.amount_cents * it.quantity) / 100}` }]);
      }
      if (dePaso?.kind === 'registrar' && ctx.accounts.find((a) => a.id === p.account_id)?.type !== 'credito') {
        const entra = dePaso.dir === 'entra'; const cuenta = p.account_id ?? p.to_account_id;
        p = { ...p, type: 'transferencia', passthrough: true, account_id: entra ? null : cuenta, to_account_id: entra ? cuenta : null, category_id: null, status: 'confirmada', merchant: dePaso.desc ?? 'Plata de paso', payee: dePaso.person, payee_person: !!dePaso.person, rule_id: undefined, accion: 'mover' };
      }
      if (p.type === 'transferencia' && !p.to_account_id && !p.passthrough) {
        if (looksLikePerson(it, ctx.accounts)) {
          // pago a una persona: se anota como gasto (Regalos si lo parece, si no Otros) y siempre se confirma
          const regalo = /regalo|cumple|detalle/.test(norm(`${it.merchant ?? it.payee ?? ''} ${it.note ?? ''} ${textoOriginal}`));
          const cat = ctx.idx.byName(regalo ? 'Regalos' : 'Otros', 'gasto');
          p = { ...p, type: 'gasto', to_account_id: null, category_id: cat?.id ?? null, status: cat ? 'confirmada' : 'por_clasificar', label: cat ? ctx.idx.label(cat.id) : 'Por clasificar', merchant: null, payee: p.merchant ?? p.payee ?? stripSymbols(it.to_account_hint ?? 'Alguien'), payee_person: true, accion: 'registrar' };
          aviso = 'Pago a una persona: lo anoto como gasto';
          forzarOk = true;
        } else {
          return this.texto(`No encontré la cuenta de destino. Tus cuentas: ${ctx.accounts.map((a) => a.name).join(', ')}. Dime a cuál, por ejemplo "pasé 500 a Ahorro".`);
        }
      }
      const dup = await this.duplicadoDe(ctx, p);
      if (dup) { aviso = `Ya registrado ${this.cuando(ctx, dup.occurred_at)}`; forzarOk = true; }
      preparados.push(p); avisos.push(aviso);
    }
    return this.proponer(ctx, preparados, avisos, forzarOk);
  }

  /** Decide por permisos: registra de frente (y devuelve Deshacer) o guarda la propuesta y pide OK */
  private async proponer(ctx: Ctx, preparados: Preparado[], avisos: (string | null)[], forzarOk: boolean): Promise<Respuesta> {
    const requiere = preparados.map((p, i) => forzarOk && avisos[i] !== null || debePreguntar(ctx.permisos, p.accion) || avisos.length === 1 && forzarOk);
    const alguno = requiere.some(Boolean);
    const vista = preparados.map((p, i) => this.vista(ctx, p, i + 1, avisos[i] ?? null, requiere[i]));
    if (!alguno) {
      const rows: TxRow[] = [];
      for (const p of preparados) rows.push(await this.insertar(ctx, p));
      return this.registrado(ctx, rows, vista);
    }
    const pa = await createPendingAction(this.db, ctx.user.id, PENDING_KIND, { op: 'registrar', items: preparados, vista }, PENDING_TTL_MIN);
    const n = preparados.length;
    if (n === 1) {
      const v = vista[0];
      const motivo = v.aviso ? ` (${v.aviso.toLowerCase()})` : '';
      return { tipo: 'registro', texto: `Voy a registrar ${v.descripcion} · ${F.S(v.monto_cents)}${v.cuenta ? ` · ${v.cuenta}` : ''} · ${v.categoria}. ¿Confirmo?${motivo}`, propuesta: v, requiere_ok: true, propuesta_id: pa.id, acciones: [{ tipo: 'aprobar', label: '✅ Sí', propuesta_id: pa.id }, ...(v.tipo === 'gasto' ? [{ tipo: 'navegar' as const, label: 'Cambiar categoría', href: '/transacciones' }] : []), { tipo: 'rechazar', label: 'Cancelar', propuesta_id: pa.id }] };
    }
    const total = vista.reduce((s, v) => s + v.monto_cents, 0);
    const mueven = vista.filter((v) => v.mueve_plata).length;
    return {
      tipo: 'cambios', texto: `Entendí ${n} movimientos · ${F.S(total)}.${mueven ? ` ${mueven === 1 ? 'Uno mueve plata entre cuentas' : `${mueven} mueven plata entre cuentas`} (marcado${mueven === 1 ? '' : 's'}).` : ''} ¿Los registro?`, items: vista, requiere_ok: true, propuesta_id: pa.id,
      acciones: [{ tipo: 'aprobar', label: `Aprobar los ${n}`, propuesta_id: pa.id }, { tipo: 'rechazar', label: 'Rechazar', propuesta_id: pa.id }, ...vista.map((v) => ({ tipo: 'aprobar' as const, label: `Solo ${v.descripcion}`, propuesta_id: pa.id, solo: v.n }))]
    };
  }

  private async insertar(ctx: Ctx, p: Preparado): Promise<TxRow> {
    const row = await createTx(this.db, ctx.user.id, {
      type: p.type, amount_cents: p.amount_cents, currency: p.currency, fx_rate: p.fx_rate, amount_home_cents: p.amount_home_cents, account_id: p.account_id, to_account_id: p.to_account_id,
      category_id: p.category_id, merchant: p.merchant, payee: p.payee, payee_person: p.payee_person, payee_phone: p.payee_phone, operation: p.operation, note: p.note, occurred_at: p.occurred_at, status: p.status, source: 'web', installments_total: p.installments_total, installment_n: p.installments_total ? 1 : null, passthrough: p.passthrough
    });
    if (p.rule_id) await bumpRule(this.db, p.rule_id);
    void onExpenseRegistered(this.db, ctx.user, row, ctx.now).catch(() => undefined);
    if (p.commitment) await payCommitment(this.db, ctx.user.id, p.commitment.id, p.commitment.period, row.id);
    else if (p.type === 'gasto' && p.status === 'confirmada') {
      const hit = await this.compromisoQueCalza(ctx, p.payee ?? p.merchant ?? '', p.amount_home_cents, p.category_id);
      if (hit) await payCommitment(this.db, ctx.user.id, hit.o.id, hit.o.period, row.id);
    }
    return row;
  }

  private async registrado(ctx: Ctx, rows: TxRow[], vista: PropuestaItem[]): Promise<Respuesta> {
    const s = await monthSummary(this.db, ctx.user, ctx.now);
    const ids = rows.map((r) => r.id);
    const items = vista.map((v, i) => ({ ...v, requiere_ok: false, tx_id: rows[i]?.id }));
    const porClasificar = rows.filter((r) => r.status === 'por_clasificar').length;
    const extra = porClasificar ? ` ${porClasificar === 1 ? 'Quedó' : `${porClasificar} quedaron`} por clasificar.` : '';
    const acciones: Accion[] = [{ tipo: 'deshacer', label: rows.length > 1 ? `Deshacer los ${rows.length}` : 'Deshacer', tx_ids: ids }, { tipo: 'navegar', label: 'Ver en Transacciones', href: '/transacciones?p=hoy' }];
    if (rows.length === 1) {
      const v = items[0];
      return { tipo: 'registro', texto: `✅ Registré ${v.descripcion} · ${F.S(v.monto_cents)}${v.cuenta ? ` · ${v.cuenta}` : ''} · ${v.categoria}.${extra}\n${F.hoyLine(s)}`, propuesta: v, requiere_ok: false, tx_ids: ids, acciones };
    }
    const total = items.reduce((t, v) => t + v.monto_cents, 0);
    return { tipo: 'cambios', texto: `✅ Registré ${rows.length} movimientos · ${F.S(total)}.${extra}\n${F.hoyLine(s)}`, items, requiere_ok: false, tx_ids: ids, acciones };
  }

  // ----- aprobar / rechazar / deshacer -----
  async aprobar(ctx: Ctx, propuestaId: string, solo?: number[]): Promise<Respuesta> {
    const pa = await getPendingAction<Record<string, unknown>>(this.db, ctx.user.id, propuestaId);
    if (!pa || pa.kind !== PENDING_KIND) throw notFound('Esa propuesta ya no está vigente. Escríbeme de nuevo lo que quieres hacer.');
    const v = PropuestaPayload.safeParse(pa.payload);
    await deletePendingAction(this.db, ctx.user.id, pa.id);
    if (!v.success) throw badRequest('No pude recuperar la propuesta. Escríbemela de nuevo.');
    const p = v.data;
    if (p.op === 'registrar') {
      const items = p.items as unknown as Preparado[];
      const vista = p.vista as unknown as PropuestaItem[];
      const elegidos = solo?.length ? vista.map((x, i) => i).filter((i) => solo.includes(vista[i].n)) : vista.map((_, i) => i);
      if (!elegidos.length) throw badRequest('No elegiste ningún movimiento');
      const rows: TxRow[] = [];
      for (const i of elegidos) rows.push(await this.insertar(ctx, items[i]));
      const r = await this.registrado(ctx, rows, elegidos.map((i) => vista[i]));
      if (elegidos.length < vista.length) r.texto = r.texto.replace('✅ Registré', `✅ Registré solo ${elegidos.length} de ${vista.length}:`);
      return r;
    }
    if (p.op === 'borrar') {
      const n = await this.borrar(ctx, p.tx_ids);
      if (!n) return this.texto('Ese movimiento ya no existe.');
      const s = await monthSummary(this.db, ctx.user, ctx.now);
      return this.texto(`↩️ Borré ${p.descripcion}.\n${F.hoyLine(s)}`, [{ tipo: 'navegar', label: 'Ver en Transacciones', href: '/transacciones?p=hoy' }]);
    }
    const row = await updateTx(this.db, ctx.user.id, p.tx_id, p.patch as Parameters<typeof updateTx>[3]);
    if (!row) return this.texto('Ese movimiento ya no existe.');
    const s = await monthSummary(this.db, ctx.user, ctx.now);
    return this.texto(`✏️ ${p.descripcion}.\n${F.hoyLine(s)}`, [{ tipo: 'navegar', label: 'Ver en Transacciones', href: '/transacciones?p=hoy' }]);
  }

  async rechazar(ctx: Ctx, propuestaId: string): Promise<Respuesta> {
    const pa = await getPendingAction(this.db, ctx.user.id, propuestaId);
    if (pa && pa.kind === PENDING_KIND) await deletePendingAction(this.db, ctx.user.id, pa.id);
    return this.texto('Ok, no hice nada. Si quieres cambiar algo, escríbemelo de nuevo.');
  }

  /** Borra movimientos del usuario creados en las últimas 24 h (Deshacer de la web). Devuelve cuántos borró. */
  private async borrar(ctx: Ctx, ids: string[]): Promise<number> {
    let n = 0;
    for (const id of ids) {
      const row = await findTx(this.db, ctx.user.id, id);
      if (!row || Date.now() - new Date(row.created_at).getTime() > 24 * 3600_000) continue;
      if (await deleteTx(this.db, ctx.user.id, id)) n++;
    }
    return n;
  }

  async deshacer(ctx: Ctx, ids: string[]): Promise<Respuesta> {
    const rows: TxRow[] = [];
    for (const id of ids) { const r = await findTx(this.db, ctx.user.id, id); if (r) rows.push(r); }
    const n = await this.borrar(ctx, ids);
    if (!n) return this.texto('Esos movimientos ya no existen o son de hace más de un día. Los puedes borrar desde Transacciones.', [{ tipo: 'navegar', label: 'Ir a Transacciones', href: '/transacciones' }]);
    const s = await monthSummary(this.db, ctx.user, ctx.now);
    const total = rows.reduce((t, r) => t + r.amount_home_cents, 0);
    const que = n === 1 ? `${rows[0]?.merchant ?? rows[0]?.cat_name ?? 'el movimiento'} · ${F.S(total)}` : `${n} movimientos · ${F.S(total)}`;
    return this.texto(`↩️ Listo, borré ${que}.\n${F.hoyLine(s)}`);
  }

  /** Último movimiento reciente (24 h, cualquier canal) para corregir o deshacer; con `like` filtra por comercio */
  private async ultimo(ctx: Ctx, like?: string | null): Promise<TxRow | null> {
    const vals: unknown[] = [ctx.user.id];
    let extra = '';
    if (like) { vals.push(`%${like}%`); extra = ` and (t.merchant ilike $2 or t.payee ilike $2 or t.note ilike $2 or c.name ilike $2)`; }
    const r = await this.db.query<{ id: string }>(`select t.id from transactions t left join categories c on c.id = t.category_id where t.user_id = $1 and t.created_at >= now() - interval '24 hours'${extra} order by t.created_at desc limit 1`, vals);
    return r.rows[0] ? findTx(this.db, ctx.user.id, r.rows[0].id) : null;
  }

  private async deshacerUltimo(ctx: Ctx): Promise<Respuesta> {
    const row = await this.ultimo(ctx);
    if (!row) return this.texto('No encuentro un movimiento reciente para deshacer.', [{ tipo: 'navegar', label: 'Ir a Transacciones', href: '/transacciones' }]);
    const desc = `${row.merchant ?? row.payee ?? row.cat_name ?? 'el movimiento'} · ${F.S(row.amount_home_cents)}`;
    if (!debePreguntar(ctx.permisos, 'borrar')) return this.deshacer(ctx, [row.id]);
    const pa = await createPendingAction(this.db, ctx.user.id, PENDING_KIND, { op: 'borrar', tx_ids: [row.id], descripcion: desc } satisfies PropuestaPayload, PENDING_TTL_MIN);
    const v: PropuestaItem = { n: 1, accion: 'borrar', tipo: row.type, descripcion: desc, monto_cents: row.amount_home_cents, cuenta: row.acc_name, categoria: row.cat_name, fecha: todayYmd(row.occurred_at, ctx.tz), mueve_plata: false, requiere_ok: true, aviso: 'Se borra del todo', tx_id: row.id };
    return { tipo: 'registro', texto: `¿Borro ${desc} (${this.cuando(ctx, row.created_at)})?`, propuesta: v, requiere_ok: true, propuesta_id: pa.id, acciones: [{ tipo: 'aprobar', label: 'Sí, bórralo', propuesta_id: pa.id }, { tipo: 'rechazar', label: 'No', propuesta_id: pa.id }] };
  }

  private async confirmarPorTexto(ctx: Ctx, confirm: 'si' | 'no'): Promise<Respuesta> {
    const pa = await latestPendingAction(this.db, ctx.user.id, PENDING_KIND);
    if (!pa) return this.texto(confirm === 'si' ? '👍' : 'Ok. Si quieres cambiar algo, dime por ejemplo "no, eran 30" o "deshacer".');
    return confirm === 'si' ? this.aprobar(ctx, pa.id) : this.rechazar(ctx, pa.id);
  }

  // ----- correcciones ("no, eran 30", "era de ayer", "cambia el uber a 20", "era con efectivo", "era transporte") -----
  private async corregir(ctx: Ctx, c: NonNullable<Understanding['correction']>): Promise<Respuesta> {
    const row = await this.ultimo(ctx, c.target);
    if (!row) return this.texto(c.target ? `No encuentro un movimiento reciente de "${c.target}".` : 'No encuentro un movimiento reciente para corregir. Edítalo en Transacciones.', [{ tipo: 'navegar', label: 'Ir a Transacciones', href: '/transacciones' }]);
    let patch: Record<string, unknown> = {}; let que = '';
    const name = row.merchant ?? row.payee ?? row.cat_name ?? 'El movimiento';
    if (c.field === 'amount') {
      const amount = parseAmount(c.value);
      if (amount === null || amount <= 0) return this.texto('No entendí el monto nuevo.');
      patch = { amount_cents: toCents(amount), amount_home_cents: row.fx_rate ? Math.round(toCents(amount) * row.fx_rate) : toCents(amount) }; que = `${name} ahora es ${F.S(toCents(amount))}`;
    } else if (c.field === 'date') {
      const day = parseDateHint(c.value, ctx.today);
      if (!day) return this.texto('No entendí la fecha. Prueba "era de ayer" o "era del 10/04".');
      patch = { occurred_at: atTime(day, timeLabel(row.occurred_at, ctx.tz).padStart(5, '0'), ctx.tz).toISOString() }; que = `${name} quedó con fecha ${day === addDays(ctx.today, -1) ? 'ayer' : dayLabel(day)}`;
    } else if (c.field === 'category') {
      const cat = ctx.idx.byName(c.value, row.type === 'ingreso' ? 'ingreso' : 'gasto') ?? categorize({ type: row.type, amount: null, currency: 'PEN', merchant: c.value }, ctx.idx, ctx.rules).category;
      if (!cat) return this.texto(`No encontré la categoría "${c.value}". Cámbiala desde Transacciones.`, [{ tipo: 'navegar', label: 'Ir a Transacciones', href: '/transacciones' }]);
      patch = { category_id: cat.id, ...(row.status === 'por_clasificar' ? { status: 'confirmada' } : {}) }; que = `${name} → ${ctx.idx.label(cat.id)}`;
    } else {
      const acc = matchAccount(ctx.accounts, c.value);
      if (!acc) return this.texto(`No encontré la cuenta "${c.value}". Tus cuentas: ${ctx.accounts.map((a) => a.name).join(', ')}.`);
      patch = { account_id: acc.id }; que = `${name} ahora salió de ${acc.name}`;
    }
    if (debePreguntar(ctx.permisos, 'clasificar')) {
      const pa = await createPendingAction(this.db, ctx.user.id, PENDING_KIND, { op: 'corregir', tx_id: row.id, patch, descripcion: que } satisfies PropuestaPayload, PENDING_TTL_MIN);
      const v: PropuestaItem = { n: 1, accion: 'clasificar', tipo: row.type, descripcion: que, monto_cents: row.amount_home_cents, cuenta: row.acc_name, categoria: row.cat_name, fecha: todayYmd(row.occurred_at, ctx.tz), mueve_plata: false, requiere_ok: true, aviso: null, tx_id: row.id };
      return { tipo: 'registro', texto: `¿Lo cambio? ${que}.`, propuesta: v, requiere_ok: true, propuesta_id: pa.id, acciones: [{ tipo: 'aprobar', label: '✅ Sí', propuesta_id: pa.id }, { tipo: 'rechazar', label: 'No', propuesta_id: pa.id }] };
    }
    const updated = await updateTx(this.db, ctx.user.id, row.id, patch as Parameters<typeof updateTx>[3]);
    if (!updated) return this.texto('No pude aplicar la corrección.');
    const s = await monthSummary(this.db, ctx.user, ctx.now);
    return this.texto(`✏️ ${que}.\n${F.hoyLine(s)}`, [{ tipo: 'navegar', label: 'Ver en Transacciones', href: '/transacciones?p=hoy' }]);
  }
}

// ---------- rutas ----------
export async function register(app: FastifyInstance): Promise<void> {
  const motor = new Asistente(app);
  app.register(async (r) => {
    r.addHook('preHandler', requireAuth);

    const Body = z.object({
      texto: z.string().trim().max(500).optional(),
      imagen: z.object({ data: z.string().min(1).max(8_000_000), mime: z.string().regex(/^image\/(jpeg|png|webp|heic)$/) }).optional(),
      historial: z.number().int().min(0).max(1000).optional()
    });
    /** Un mensaje del usuario → una respuesta tipada */
    r.post('/api/asistente', async (req) => {
      const u = currentUser(req);
      const b = parse(Body, req.body ?? {});
      if (!b.texto && !b.imagen) throw badRequest('Escribe algo o manda una foto');
      const ctx = await motor.ctx(u);
      return motor.responder(ctx, { texto: b.texto === undefined ? undefined : entrada(b.texto, u), imagen: b.imagen, historial: b.historial ?? 0 });
    });

    r.post('/api/asistente/aprobar', async (req) => {
      const u = currentUser(req);
      const b = parse(z.object({ propuesta_id: uuid, solo: z.array(z.number().int().min(1)).optional() }), req.body ?? {});
      return motor.aprobar(await motor.ctx(u), b.propuesta_id, b.solo);
    });

    r.post('/api/asistente/rechazar', async (req) => {
      const u = currentUser(req);
      const b = parse(z.object({ propuesta_id: uuid }), req.body ?? {});
      return motor.rechazar(await motor.ctx(u), b.propuesta_id);
    });

    r.post('/api/asistente/deshacer', async (req) => {
      const u = currentUser(req);
      const b = parse(z.object({ tx_ids: z.array(uuid).min(1).max(20) }), req.body ?? {});
      return motor.deshacer(await motor.ctx(u), b.tx_ids);
    });

    // R7.8 · Configuración › Asistente
    r.get('/api/asistente/permisos', async (req) => {
      const u = currentUser(req);
      const permisos = await getAsistentePermisos(app.db, u.id);
      return { permisos, acciones: ASISTENTE_ACCIONES.map((a) => ({ key: a.key, label: a.label, emoji: a.emoji, hint: a.hint, default: a.default, mueve_plata: a.mueve_plata, modo: permisos[a.key] })) };
    });
    const Permisos = z.object(Object.fromEntries(ASISTENTE_ACCIONES.map((a) => [a.key, z.enum(['solo', 'pregunta']).optional()])) as Record<AccionKey, z.ZodOptional<z.ZodEnum<{ solo: 'solo'; pregunta: 'pregunta' }>>>);
    r.put('/api/asistente/permisos', async (req) => {
      const u = currentUser(req);
      const b = parse(Permisos, req.body ?? {});
      const permisos = await setAsistentePermisos(app.db, u.id, b as Partial<AsistentePermisos>);
      return { permisos, acciones: ASISTENTE_ACCIONES.map((a) => ({ key: a.key, label: a.label, emoji: a.emoji, hint: a.hint, default: a.default, mueve_plata: a.mueve_plata, modo: permisos[a.key] })) };
    });
  });
}

export { PERMISOS_DEFAULT };
