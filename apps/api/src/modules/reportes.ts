import { formatMoney } from '@lucabot/core';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  resumenReportes, reporteHormiga, exportarCsv, repRange, patrimonio, createNetWorthItem, updateNetWorthItem, deleteNetWorthItem, emojiPorTipo,
  listAdvisorMessages, addAdvisorMessage, contextoAsesor, asesorSystemPrompt, generarSugerencias, setSuggestionStatus, listSuggestions,
  simularCompra, simulacionTexto, contextoSimulacion, createDecision, listDecisions, setDecisionStatus, findDecision, ENFRIAMIENTO_HORAS,
  vistaDiagnostico, guardarDiagnostico, todayYmd, type Simulation,
  reporteAnual, listTx, periodRange, dayLabel, timeLabel, monthLabel, listAccounts, type Tx, type TxFilter,
  reacomodo, listChallenges, monthInfo, getUserSettings, BETA_ABIERTA, type Db
} from '@lucabot/core';

/** Preguntas al Asesor (mensajes del usuario en el chat) desde `from`: contador del cupo Pro (10 al mes) */
async function countAdvisorQuestions(db: Db, userId: string, from: Date): Promise<number> {
  const r = await db.query<{ n: number }>(`select count(*)::int as n from advisor_messages where user_id = $1 and role = 'user' and created_at >= $2 and coalesce(meta->>'kind', '') <> 'simulacion'`, [userId, from]);
  return r.rows[0]?.n ?? 0;
}
import { pdfTransacciones, pdfResumenMensual, type PdfTxRow } from '../services/pdf.js';
import { accountsForMedio } from '../services/views.js';
import { badRequest, notFound } from '../errors.js';
import { currentUser, requireAuth } from '../plugins/auth.js';

// Módulo "reportes": Reportes (/api/reportes), Patrimonio (/api/patrimonio), Asesor IA (/api/asesor) y Diagnóstico (/api/diagnostico).
// Los comandos de WhatsApp del módulo van en src/bot/modules/reportes.ts (ver docs/RONDA_FINAL.md).

const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, 'id inválido');
const cents = z.coerce.number().int();

function parse<T>(schema: z.ZodType<T>, data: unknown): T {
  const r = schema.safeParse(data);
  if (!r.success) throw badRequest(r.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '), 'validation');
  return r.data;
}

/** Cliente de texto para el Asesor. Reutiliza el SDK y el modelo del entendimiento (GEMINI_MODEL) con otro system prompt. */
export interface AsesorLlm { chat(system: string, history: { role: 'user' | 'assistant'; content: string }[], message: string): Promise<string | null> }

export function createAsesorLlm(apiKey: string | undefined, model: string, log: { warn: (o: unknown, m?: string) => void }): AsesorLlm | null {
  if (!apiKey) return null;
  let sdk: Promise<{ GoogleGenAI: new (o: { apiKey: string }) => { models: { generateContent: (r: unknown) => Promise<{ text?: string }> } } }> | null = null;
  const load = () => (sdk ??= import('@google/genai') as unknown as typeof sdk);
  return {
    async chat(system, history, message) {
      try {
        const { GoogleGenAI } = await load()!;
        const ai = new GoogleGenAI({ apiKey });
        const contents = [...history.slice(-10).map((m) => ({ role: m.role === 'user' ? 'user' : 'model', parts: [{ text: m.content }] })), { role: 'user', parts: [{ text: message }] }];
        const res = await Promise.race([
          ai.models.generateContent({ model, contents, config: { systemInstruction: system, temperature: 0.4, ...(/2\.5/.test(model) ? { thinkingConfig: { thinkingBudget: 0 } } : {}) } }),
          new Promise<never>((_, rej) => setTimeout(() => rej(new Error('gemini timeout 20000 ms')), 20000))
        ]);
        const t = (res.text ?? '').trim();
        return t || null;
      } catch (e) {
        log.warn({ err: (e as Error).message }, 'asesor: gemini falló; se responde con el texto determinista');
        return null;
      }
    }
  };
}

let llmOverride: AsesorLlm | null | undefined;
/** Solo pruebas: inyecta un cliente falso (o null para simular "sin Gemini") antes de construir la app */
export function setAsesorLlmForTests(llm: AsesorLlm | null | undefined): void { llmOverride = llm; }

const SIN_LLM = 'El Asesor con IA no está activo en este servidor. Igual puedes usar "¿Me alcanza?" y las Sugerencias: salen de tus números, sin modelo.';

export async function register(app: FastifyInstance): Promise<void> {
  const llm = llmOverride !== undefined ? llmOverride : createAsesorLlm(app.env.GEMINI_API_KEY, app.env.GEMINI_MODEL, app.log);

  await app.register(async (r) => {
    r.addHook('preHandler', requireAuth);

    // ---------- Reportes ----------
    const repQ = z.object({ period: z.enum(['mes', 'anio']).default('mes'), ref: z.string().regex(/^\d{4}(-\d{2})?$/).optional(), account: uuid.optional() });
    r.get('/api/reportes/resumen', async (req) => {
      const u = currentUser(req); const q = parse(repQ, req.query);
      return resumenReportes(app.db, u, q.period, q.ref, new Date(), q.account ?? null);
    });
    r.get('/api/reportes/hormiga', async (req) => {
      const u = currentUser(req);
      const q = parse(z.object({ period: z.enum(['hoy', '7dias', 'mes', 'anio']).default('7dias'), ref: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), account: uuid.optional() }), req.query);
      return reporteHormiga(app.db, u, q.period, new Date(), q.account ?? null, q.ref);
    });
    r.get('/api/reportes/anual', async (req) => {
      const u = currentUser(req); const q = parse(z.object({ year: z.string().regex(/^\d{4}$/).optional() }), req.query);
      return reporteAnual(app.db, u, q.year ?? todayYmd(new Date(), u.timezone).slice(0, 4), new Date());
    });
    // R7.10 · PDF del resumen mensual (mismo contenido que las pestañas de Reportes para ese mes)
    r.get('/api/reportes/pdf', async (req, reply) => {
      const u = currentUser(req);
      const q = parse(z.object({ mes: z.string().regex(/^\d{4}-\d{2}$/).optional(), account: uuid.optional() }), req.query);
      const mes = q.mes ?? todayYmd(new Date(), u.timezone).slice(0, 7);
      const [res, horm] = await Promise.all([resumenReportes(app.db, u, 'mes', mes, new Date(), q.account ?? null), reporteHormiga(app.db, u, 'mes', new Date(), q.account ?? null, `${mes}-01`)]);
      const buf = await pdfResumenMensual(u.name, res, horm);
      reply.header('Content-Type', 'application/pdf');
      reply.header('Content-Disposition', `attachment; filename="lucabot_reporte_${mes}.pdf"`);
      return reply.send(buf);
    });
    // R7.10 · PDF del listado de Transacciones con los mismos filtros de la lista (periodo, from/to, tipo, medio, categoría, búsqueda)
    const txPdfQ = z.object({
      period: z.enum(['hoy', '7dias', 'mes', 'anio', 'custom', 'todo']).optional(), from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      type: z.enum(['todo', 'gasto', 'ingreso', 'transferencia']).optional(), account: uuid.optional(), category: uuid.optional(), q: z.string().max(100).optional(),
      status: z.enum(['confirmada', 'por_confirmar', 'por_clasificar']).optional(),
      medio: z.enum(['debito', 'credito', 'efectivo', 'yape', 'otro']).optional() // mismo filtro por tipo de medio que la lista (botón ⬇ PDF de Transacciones)
    });
    r.get('/api/transacciones.pdf', async (req, reply) => {
      const u = currentUser(req);
      const { medio, ...q } = parse(txPdfQ, req.query);
      const MAX = 1500;
      const cuentas = await listAccounts(app.db, u.id, true);
      const porMedio = medio ? [...accountsForMedio(cuentas.filter((a) => a.is_active), medio)] : undefined;
      const f: TxFilter = { ...q, period: q.period ?? 'mes', limit: 500, ...(porMedio ? { accounts: porMedio.length ? porMedio : ['00000000-0000-0000-0000-000000000000'] } : {}) };
      const items: Tx[] = []; let count = 0; let cursor: string | undefined;
      do {
        const page = await listTx(app.db, u.id, u.timezone, { ...f, cursor });
        count = page.count; items.push(...page.items); cursor = page.next_cursor;
      } while (cursor && items.length < MAX);
      const rows: PdfTxRow[] = items.slice(0, MAX).map((t) => {
        const d = new Date(t.occurred_at);
        const medio = t.passthrough ? (t.to_account ? `Entró a ${t.to_account.name}` : `Salió de ${t.account?.name ?? '—'}`) : t.type === 'transferencia' ? `${t.account?.name ?? '—'} → ${t.to_account?.name ?? '—'}` : t.account?.name ?? '—';
        const cat = t.category ? (t.category.parent_name ? `${t.category.parent_name} › ${t.category.name}` : t.category.name) : (t.status === 'por_clasificar' ? 'Por clasificar' : '—');
        return { fecha: dayLabel(todayYmd(d, u.timezone)), hora: timeLabel(d, u.timezone), tipo: t.type, descripcion: [t.merchant ?? (t.passthrough ? 'Plata de paso' : t.category?.name ?? t.payee ?? 'Movimiento'), t.payee ? `${t.type === 'ingreso' ? 'de' : 'a'} ${t.payee}` : null, t.note].filter(Boolean).join(' · '), categoria: t.passthrough ? 'Plata de paso' : cat, medio, monto_cents: t.amount_home_cents, estado: t.status };
      });
      const sum = (tp: Tx['type']) => items.filter((t) => t.type === tp).reduce((s, t) => s + t.amount_home_cents, 0);
      const { from, to } = periodRange({ ...f, now: new Date() }, u.timezone);
      const per = f.period === 'custom' || f.period === 'todo' ? (from && to ? `${dayLabel(todayYmd(from, u.timezone))} al ${dayLabel(todayYmd(new Date(to.getTime() - 1), u.timezone))}` : 'todo el historial')
        : f.period === 'hoy' ? `hoy, ${dayLabel(todayYmd(new Date(), u.timezone))}` : f.period === '7dias' ? 'últimos 7 días' : f.period === 'anio' ? todayYmd(new Date(), u.timezone).slice(0, 4) : monthLabel(todayYmd(new Date(), u.timezone).slice(0, 7));
      const filtros: string[] = [];
      if (q.type && q.type !== 'todo') filtros.push(q.type === 'gasto' ? 'solo gastos' : q.type === 'ingreso' ? 'solo ingresos' : 'solo transferencias');
      if (q.account) { const a = cuentas.find((x) => x.id === q.account); if (a) filtros.push(`medio: ${a.name}`); }
      if (medio) filtros.push(`medio: ${{ debito: 'débito', credito: 'tarjeta de crédito', efectivo: 'efectivo', yape: 'Yape / Plin', otro: 'otros' }[medio]}`);
      if (q.q) filtros.push(`búsqueda: "${q.q}"`);
      if (q.status) filtros.push(q.status === 'por_clasificar' ? 'por clasificar' : q.status === 'por_confirmar' ? 'por confirmar' : 'confirmadas');
      const buf = await pdfTransacciones({ usuario: u.name, periodo: per, filtros, rows, count, truncado: count > rows.length, gastos_cents: sum('gasto'), ingresos_cents: sum('ingreso'), transferencias_cents: sum('transferencia') });
      reply.header('Content-Type', 'application/pdf');
      reply.header('Content-Disposition', `attachment; filename="lucabot_transacciones_${(f.period ?? 'mes')}.pdf"`);
      return reply.send(buf);
    });
    r.get('/api/reportes/export.csv', async (req, reply) => {
      const u = currentUser(req);
      const q = parse(repQ.extend({ type: z.enum(['gasto', 'ingreso', 'transferencia', 'todo']).default('todo') }), req.query);
      const range = repRange(q.period, q.ref, new Date(), u.timezone);
      const csv = await exportarCsv(app.db, u, range, q.type === 'todo' ? null : q.type, q.account ?? null);
      reply.header('Content-Type', 'text/csv; charset=utf-8');
      reply.header('Content-Disposition', `attachment; filename="lucabot_${q.type}_${range.ref}.csv"`);
      return reply.send(csv);
    });

    // ---------- Patrimonio ----------
    r.get('/api/patrimonio', async (req) => patrimonio(app.db, currentUser(req), new Date()));
    const nwBody = z.object({
      side: z.enum(['activo', 'pasivo']), type: z.enum(['inmueble', 'vehiculo', 'inversion', 'deposito', 'otro_activo', 'prestamo', 'deuda', 'otro_pasivo']),
      name: z.string().min(1).max(60), emoji: z.string().max(8).optional(), amount_cents: cents.min(0), note: z.string().max(200).nullable().optional()
    });
    r.post('/api/patrimonio/items', async (req, reply) => {
      const b = parse(nwBody, req.body);
      const item = await createNetWorthItem(app.db, currentUser(req).id, { ...b, emoji: b.emoji ?? emojiPorTipo(b.type) });
      reply.code(201); return item;
    });
    r.patch<{ Params: { id: string } }>('/api/patrimonio/items/:id', async (req) => {
      const b = parse(nwBody.partial().extend({ is_active: z.boolean().optional() }), req.body);
      const item = await updateNetWorthItem(app.db, currentUser(req).id, req.params.id, b);
      if (!item) throw notFound('No encontré ese activo o pasivo');
      return item;
    });
    r.delete<{ Params: { id: string } }>('/api/patrimonio/items/:id', async (req) => {
      if (!(await deleteNetWorthItem(app.db, currentUser(req).id, req.params.id))) throw notFound('No encontré ese activo o pasivo');
      return { ok: true };
    });

    // ---------- Asesor IA ----------
    r.get('/api/asesor', async (req) => {
      const u = currentUser(req);
      const [messages, decisions, suggestions, retos] = await Promise.all([listAdvisorMessages(app.db, u.id), listDecisions(app.db, u.id), listSuggestions(app.db, u.id), listChallenges(app.db, u.id, 'en_curso')]);
      const info = monthInfo(new Date(), u.timezone);
      const used = await countAdvisorQuestions(app.db, u.id, info.start);
      const plan = await getUserSettings(app.db, u.id);
      const quota = BETA_ABIERTA ? null : plan.plan === 'ultra' ? null : plan.plan === 'pro' ? 10 : 0;
      return { has_llm: !!llm, messages, decisions, suggestions_new: suggestions.filter((s) => s.status === 'nueva').length, cooling_hours: ENFRIAMIENTO_HORAS,
        retos_en_curso: retos.map((r) => ({ id: r.id, name: r.name, end_date: r.end_date, points: r.points })),
        quota: { used, limit: quota, beta: BETA_ABIERTA, plan: plan.plan } };
    });
    r.post('/api/asesor/mensajes', async (req) => {
      const u = currentUser(req);
      const b = parse(z.object({ text: z.string().min(1).max(1000) }), req.body);
      const history = await listAdvisorMessages(app.db, u.id, 10);
      const userMsg = await addAdvisorMessage(app.db, u.id, 'user', b.text, { source: 'web' });
      let answer: string | null = null;
      if (llm) {
        const ctx = await contextoAsesor(app.db, u, new Date());
        answer = await llm.chat(asesorSystemPrompt(ctx.texto, todayYmd(new Date(), u.timezone)), history.map((m) => ({ role: m.role, content: m.content })), b.text);
      }
      const reply = await addAdvisorMessage(app.db, u.id, 'assistant', answer ?? SIN_LLM, { model: answer ? app.env.GEMINI_MODEL : null });
      return { user: userMsg, assistant: reply, has_llm: !!llm };
    });

    const simBody = z.object({ what: z.string().min(1).max(80), amount_cents: cents.positive(), mode: z.enum(['contado', 'cuotas']).default('contado'), installments: z.number().int().min(2).max(60).nullable().optional(), tea_pct: z.number().min(0).max(200).nullable().optional() });
    r.post('/api/asesor/simular', async (req) => {
      const u = currentUser(req);
      const b = parse(simBody, req.body);
      const ctx = await contextoSimulacion(app.db, u, new Date());
      const sim = simularCompra(b, ctx);
      const plain = simulacionTexto(sim);
      let text: string | null = null;
      if (llm) {
        const system = asesorSystemPrompt(`Simulación determinista de "¿Me alcanza?" (usa SOLO estos números, no cambies ninguno):\n${plain}`, todayYmd(new Date(), u.timezone));
        text = await llm.chat(system, [], `Redacta en 3 frases, de tú y sin inventar cifras, qué pasa si compro ${b.what} por ${formatMoney(Math.round(b.amount_cents))} y cuál de los tres caminos conviene y por qué.`);
      }
      await addAdvisorMessage(app.db, u.id, 'user', `¿Me alcanza ${b.what} de ${formatMoney(Math.round(b.amount_cents))}${b.mode === 'cuotas' ? ` en ${sim.installments} cuotas` : ''}?`, { source: 'web', kind: 'simulacion' });
      await addAdvisorMessage(app.db, u.id, 'assistant', text ?? plain.replace(/\*/g, ''), { kind: 'simulacion', simulation: sim });
      return { simulation: sim, text: text ?? plain.replace(/\*/g, ''), plain };
    });

    // "Comprar igual y reacomodar": propuestas concretas a partir de la simulación (no cambia nada solo)
    r.post('/api/asesor/reacomodar', async (req) => {
      const b = parse(z.object({ simulation: z.unknown() }), req.body);
      return reacomodo(b.simulation as Simulation);
    });
    r.get('/api/asesor/decisiones', async (req) => ({ items: await listDecisions(app.db, currentUser(req).id) }));
    r.post('/api/asesor/decisiones', async (req, reply) => {
      const u = currentUser(req);
      const b = parse(simBody.extend({ simulation: z.unknown().optional() }), req.body);
      const sim = (b.simulation as Simulation | undefined) ?? simularCompra(b, await contextoSimulacion(app.db, u, new Date()));
      const remind_at = new Date(Date.now() + ENFRIAMIENTO_HORAS * 3600 * 1000);
      const d = await createDecision(app.db, u.id, { what: b.what, amount_cents: b.amount_cents, mode: b.mode, installments: b.installments ?? null, simulation: sim, remind_at });
      reply.code(201); return d;
    });
    r.patch<{ Params: { id: string } }>('/api/asesor/decisiones/:id', async (req) => {
      const u = currentUser(req);
      const b = parse(z.object({ status: z.enum(['esperando', 'comprar', 'esperar_meta', 'descartada']) }), req.body);
      if (!(await findDecision(app.db, u.id, req.params.id))) throw notFound('No encontré esa decisión');
      return setDecisionStatus(app.db, u.id, req.params.id, b.status);
    });

    r.get('/api/asesor/sugerencias', async (req) => ({ items: await generarSugerencias(app.db, currentUser(req), new Date()) }));
    r.patch<{ Params: { id: string } }>('/api/asesor/sugerencias/:id', async (req) => {
      const b = parse(z.object({ status: z.enum(['nueva', 'vista', 'aplicada', 'descartada']) }), req.body);
      const s = await setSuggestionStatus(app.db, currentUser(req).id, req.params.id, b.status);
      if (!s) throw notFound('No encontré esa sugerencia');
      return s;
    });

    // ---------- Diagnóstico ----------
    r.get('/api/diagnostico', async (req) => vistaDiagnostico(app.db, currentUser(req), new Date()));
    r.post('/api/diagnostico', async (req, reply) => {
      const u = currentUser(req);
      const b = parse(z.object({ answers: z.record(z.string(), z.number().int().min(0).max(3)) }), req.body);
      const faltan = ['ingresos', 'gastos', 'ahorro', 'deudas', 'emergencia', 'metas', 'seguros', 'habitos'].filter((k) => b.answers[k] === undefined);
      if (faltan.length) throw badRequest(`Faltan respuestas: ${faltan.join(', ')}`);
      const row = await guardarDiagnostico(app.db, u, b.answers, new Date());
      reply.code(201); return row;
    });
  });
}
