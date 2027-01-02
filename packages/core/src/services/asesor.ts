// Módulo reportes · Asesor IA: contexto compacto con los números reales del usuario (solo los suyos) para el modelo,
// y sugerencias por reglas simples con estado y "cómo se calculó" (categoría en rojo, hormiga alta, sin presupuesto, meta atrasada).
import type { Db } from '../db/pool.js';
import { listTx } from '../db/transactions.js';
import { upsertSuggestion, listSuggestions, type AdvisorSuggestion } from '../db/reportes.js';
import { portafolio } from './inversiones.js';
import type { UserRow } from '../types.js';
import { formatMoney } from '../money.js';
import { color, hormigaMax } from '../calc.js';
import { home } from '../moneda.js';
import { monthSummary, budgetItems, type MonthSummary } from './summary.js';
import { addMonths, monthLabel, monthInfo } from '../dates.js';
import { monthTotals } from '../db/reportes.js';
import type { Simulation } from './simulacion.js';
import { reporteHormiga } from './reportes.js';
import { contextoSimulacion, type SimContext } from './simulacion.js';

const S = (c: number) => formatMoney(c, { compact: true });

export interface AsesorContexto { texto: string; sim: SimContext; summary: MonthSummary }

/** Resumen en texto plano (≈ 1 500 caracteres) que va al modelo: mes, Libre, presupuestos, metas, compromisos y los últimos 30 movimientos agregados */
export async function contextoAsesor(db: Db, user: UserRow, now = new Date()): Promise<AsesorContexto> {
  const [s, sim, ult, inv] = await Promise.all([monthSummary(db, user, now), contextoSimulacion(db, user, now), listTx(db, user.id, user.timezone, { period: 'todo', limit: 30, now }), portafolio(db, user, now)]);
  const b = budgetItems(s, user.income_variable);
  const lines: string[] = [];
  lines.push(`Usuario: ${user.name}. Mes: ${s.info.month} (día ${s.info.day} de ${s.info.days_in_month}, faltan ${s.info.days_left}).`);
  lines.push(`Ingreso real del mes: ${S(s.income_cents)} (declarado ${S(user.monthly_income_cents ?? 0)}). Gastado: ${S(s.expense_cents)} (variable ${S(s.variable_cents)}).`);
  lines.push(`Disponible en cuentas para gastar: ${S(s.money.disponible_cents)}. Ahorrado (cuentas para guardar): ${S(s.money.ahorrado_cents)}.`);
  lines.push(`Libre para gastar hoy: ${S(s.libre_cents)} (${S(s.libre_per_day_cents)} por día${s.expected_income_cents > 0 ? `; ya incluye el sueldo de ${S(s.expected_income_cents)} que todavía no entra` : ''}). Forecast de cierre del mes: ${S(sim.forecast_close_cents)}. Libre estimado del mes siguiente: ${S(sim.libre_next_cents)}.`);
  lines.push(`Fondo de emergencia: ${(s.money.ahorrado_cents / Math.max(1, sim.avg_monthly_expense_cents)).toFixed(1)} meses (gasto mensual promedio ${S(sim.avg_monthly_expense_cents)}).`);
  lines.push(`Compromisos pendientes del mes: ${S(s.commitments_pending_cents)}${s.commitments.filter((c) => !c.paid).slice(0, 6).map((c) => ` · ${c.name} ${S(c.amount_cents)} (${c.next_due})`).join('')}.`);
  if (b.items.length) lines.push(`Presupuestos: ${b.items.slice(0, 8).map((i) => `${i.category.name} ${S(i.used_cents)}/${S(i.limit_cents)} (${i.pct} %, ${i.color})`).join(' · ')}.`);
  else lines.push('Presupuestos: no tiene topes por categoría.');
  const cats = [...s.spent_by_category.entries()].sort((a, c) => c[1] - a[1]).slice(0, 6).map(([id, v]) => `${s.idx.get(id)?.name ?? 'Por clasificar'} ${S(v)}`);
  if (cats.length) lines.push(`Gasto por categoría: ${cats.join(' · ')}.`);
  if (s.goals.length) lines.push(`Metas: ${s.goals.map((g) => `${g.name} ${S(g.saved_cents)}/${S(g.target_cents)}${g.monthly_cents ? ` (${S(g.monthly_cents)} al mes)` : ''}${g.deadline ? ` para ${g.deadline}` : ''}`).join(' · ')}.`);
  else lines.push('Metas: ninguna.');
  if (inv.items.length) lines.push(`Inversiones: ${S(inv.value_cents)} (puso ${S(inv.contributed_cents)}, ganancia ${S(inv.gain_cents)}): ${inv.items.map((i) => `${i.name} ${S(i.value_home_cents)}`).join(' · ')}.`);
  if (ult.items.length) {
    const agg = new Map<string, { n: number; total: number }>();
    for (const t of ult.items) { const k = `${t.type}:${t.category?.name ?? t.merchant ?? 'otro'}`; const a = agg.get(k) ?? { n: 0, total: 0 }; a.n++; a.total += t.amount_home_cents; agg.set(k, a); }
    lines.push(`Últimos ${ult.items.length} movimientos (agrupados): ${[...agg.entries()].sort((a, c) => c[1].total - a[1].total).slice(0, 10).map(([k, v]) => `${k.replace(':', ' ')} ×${v.n} ${S(v.total)}`).join(' · ')}.`);
  }
  return { texto: lines.join('\n'), sim, summary: s };
}

/** Instrucción del sistema para el Asesor */
export function asesorSystemPrompt(contexto: string, today: string): string {
  return `Eres el Asesor IA de LucaBot, coach de finanzas personales para ${home().code === 'PEN' ? 'Perú (soles, S/.)' : `Latinoamérica (su moneda: ${home().name}, ${home().symbol})`}. Hoy es ${today}.
Hablas en español${home().code === 'PEN' ? ' peruano' : ' neutro'}, de tú, directo y corto (máximo 120 palabras), sin anglicismos ni listas largas. Usas SOLO los números del contexto; si falta un dato, lo dices y no lo inventas.
No das consejos de inversión específicos ni prometes rendimientos. No juzgas: muestras qué pasa con los números y propones un paso concreto.
Si preguntan si les alcanza algo, respondes con el impacto en el Libre, el fondo de emergencia y las metas, y recuerdas que la simulación completa está en "¿Me alcanza?".
Contexto del usuario (privado, solo de esta persona):
${contexto}`;
}

export interface SugerenciaDef { rule_key: string; title: string; body: string; how_calculated: string; data: Record<string, unknown> }

/** Reglas simples sobre el resumen del mes. Se recalculan al consultar; el estado (nueva/vista/aplicada/descartada) se conserva por regla y mes. */
export async function generarSugerencias(db: Db, user: UserRow, now = new Date()): Promise<AdvisorSuggestion[]> {
  const s = await monthSummary(db, user, now);
  const defs: SugerenciaDef[] = [];
  const b = budgetItems(s, user.income_variable);
  // 1) categoría en rojo
  for (const it of b.items) {
    if (it.category.is_fixed || it.color !== 'rojo' || it.limit_cents <= 0) continue;
    const left = it.limit_cents - it.used_cents;
    defs.push({
      rule_key: `categoria_roja:${it.category.id}`,
      title: `${it.category.emoji} ${it.category.name} va al ${it.pct} % del tope`,
      body: left >= 0 ? `Te quedan ${S(left)} para ${s.info.days_left} días: ${S(Math.floor(left / Math.max(1, s.info.days_left)))} al día. Si no frenas, cierras ${S(Math.round((it.used_cents / Math.max(1, s.info.day)) * s.info.days_in_month))}.` : `Ya te pasaste por ${S(-left)}. Lo que gastes aquí sale directo de tu Libre.`,
      how_calculated: `Gastado ${S(it.used_cents)} / tope ${S(it.limit_cents)} = ${it.pct} %. Rojo desde ${user.income_variable ? 80 : 90} % (${user.income_variable ? 'ingreso variable' : 'ingreso fijo'}). Proyección = gastado ÷ días transcurridos (${s.info.day}) × días del mes (${s.info.days_in_month}).`,
      data: { category_id: it.category.id, used_cents: it.used_cents, limit_cents: it.limit_cents, pct: it.pct }
    });
  }
  // 2) hormiga alta: ≥ 15 % del gasto variable del mes o ≥ S/. 200
  const h = await reporteHormiga(db, user, 'mes', now, null, undefined, s.idx);
  if (h.count >= 5 && (h.total_cents >= 20000 || (s.variable_cents > 0 && h.total_cents / s.variable_cents >= 0.15))) {
    const top = h.groups[0];
    defs.push({
      rule_key: 'hormiga_alta',
      title: `🐜 Hormiga de ${h.label}: ${S(h.total_cents)} en ${h.count} gastos chicos`,
      body: `Es el ${h.pct_of_expense} % de lo que gastaste. ${top ? `${top.name} pesa ${top.pct} %: si cortas la mitad, ahorras ≈ ${S(Math.round(top.amount_cents / 2))} al mes.` : ''}`,
      how_calculated: `Suma de gastos de ${S(hormigaMax())} o menos del mes = ${S(h.total_cents)} (${h.count} movimientos) ÷ gasto total ${S(h.all_expense_cents)} = ${h.pct_of_expense} %. Se sugiere desde 5 gastos y S/. 200 o 15 % del gasto variable.`,
      data: { total_cents: h.total_cents, count: h.count, pct: h.pct_of_expense }
    });
  }
  // 3) sin presupuesto en una categoría con gasto relevante
  const noBudget = [...s.spent_by_category.entries()].filter(([id, v]) => id !== 'sin' && !s.budgets.has(id) && v >= 10000).sort((a, c) => c[1] - a[1]).slice(0, 2);
  for (const [id, v] of noBudget) {
    const cat = s.idx.get(id); if (!cat || cat.is_fixed) continue;
    const sugerido = Math.ceil((v / Math.max(1, s.info.day)) * s.info.days_in_month / 1000) * 1000;
    defs.push({
      rule_key: `sin_presupuesto:${id}`,
      title: `${cat.emoji} ${cat.name} no tiene tope`,
      body: `Llevas ${S(v)} este mes sin un límite. Un tope de ${S(sugerido)} te avisa al 70 % y al 90 %.`,
      how_calculated: `Gasto del mes en ${cat.name} = ${S(v)} (≥ S/. 100) y no hay presupuesto para la categoría. Tope sugerido = ritmo actual (${S(v)} ÷ ${s.info.day} días) × ${s.info.days_in_month} días, redondeado a S/. 10.`,
      data: { category_id: id, spent_cents: v, suggested_limit_cents: sugerido }
    });
  }
  // 4) meta atrasada: con fecha límite y el ritmo mensual no alcanza
  for (const g of s.goals) {
    if (!g.is_active || !g.deadline || g.saved_cents >= g.target_cents) continue;
    const [y, m] = g.deadline.split('-').map(Number);
    const monthsLeft = Math.max(0, (y - Number(s.info.month.slice(0, 4))) * 12 + (m - Number(s.info.month.slice(5, 7))));
    const missing = g.target_cents - g.saved_cents;
    const needed = monthsLeft > 0 ? Math.ceil(missing / monthsLeft) : missing;
    if (needed <= g.monthly_cents) continue;
    defs.push({
      rule_key: `meta_atrasada:${g.id}`,
      title: `${g.emoji} ${g.name} va atrasada`,
      body: monthsLeft > 0 ? `Te faltan ${S(missing)} y ${monthsLeft} mes(es). Necesitas ${S(needed)} al mes; hoy aportas ${S(g.monthly_cents)}.` : `Venció el plazo y faltan ${S(missing)}. ¿Movemos la fecha o subimos el aporte?`,
      how_calculated: `Faltante = meta ${S(g.target_cents)} − ahorrado ${S(g.saved_cents)} = ${S(missing)}. Meses hasta ${g.deadline}: ${monthsLeft}. Aporte necesario = faltante ÷ meses = ${S(needed)} > aporte actual ${S(g.monthly_cents)}.`,
      data: { goal_id: g.id, missing_cents: missing, months_left: monthsLeft, needed_cents: needed }
    });
  }
  // 5) llegó tu sueldo: plan del mes (compromisos · ahorro · libre) los primeros días con ingreso real
  const inc = user.monthly_income_cents ?? 0;
  if (s.income_cents > 0 && s.info.day <= 10) {
    defs.push({
      rule_key: 'sueldo_llego',
      title: `💼 Llegó tu ingreso · ${S(s.income_cents)}`,
      body: `Así queda ${monthLabel(s.info.month)}: compromisos ${S(s.commitments_pending_cents + s.commitments.filter((c) => c.paid).reduce((a, c) => a + c.amount_cents, 0))} · aportes a metas ${S(s.goals_pending_cents)} · libre ${S(s.libre_cents)}. ¿Algo grande este mes? Simúlalo antes.`,
      how_calculated: `Ingreso real del mes = ${S(s.income_cents)}. Libre = disponible en cuentas para gastar + sueldo fijo que aún no entra − compromisos pendientes − aportes pendientes a metas = ${S(s.libre_cents)}. Se muestra los primeros 10 días del mes con ingreso registrado.`,
      data: { income_cents: s.income_cents, libre_cents: s.libre_cents }
    });
  }
  // 6) ingreso extra: lo que entró supera en 30 % o más el ingreso declarado (gratificación, bono, devolución)
  if (inc > 0 && s.income_cents >= inc * 1.3) {
    const extra = s.income_cents - inc;
    defs.push({
      rule_key: 'ingreso_extra',
      title: `💰 Te llegaron ${S(extra)} extra`,
      body: `Entró más que tu ingreso normal (${S(inc)}). Antes de decidir, ¿tienes algo en mente? Lo simulamos con tus números. Si no, una parte al fondo de emergencia y el resto sigue el plan.`,
      how_calculated: `Ingreso real del mes ${S(s.income_cents)} − ingreso declarado ${S(inc)} = ${S(extra)} (≥ 30 % de más).`,
      data: { extra_cents: extra }
    });
  }
  // 7) repaso del mes anterior: categorías variables que se pasaron del tope → tope sugerido para este mes (días 1 a 7)
  if (s.info.day <= 7) {
    const prevM = addMonths(s.info.month, -1);
    const p = await monthSummary(db, user, now, prevM);
    const pb = budgetItems(p, user.income_variable);
    const pasadas = pb.items.filter((i) => !i.category.is_fixed && i.limit_cents > 0 && i.used_cents > i.limit_cents * 1.05).slice(0, 3);
    if (pasadas.length) {
      const prop = pasadas.map((i) => ({ id: i.category.id, name: i.category.name, from: i.limit_cents, to: Math.ceil(i.used_cents / 1000) * 1000 }));
      defs.push({
        rule_key: `repaso:${prevM}`,
        title: `Repaso de ${monthLabel(prevM)} · topes para ${monthLabel(s.info.month)}`,
        body: prop.map((x) => `${x.name} ${S(x.from)} → ${S(x.to)}`).join(' · ') + '. Un tope realista avisa a tiempo; uno imposible solo se ignora.',
        how_calculated: `Categorías variables que cerraron ${monthLabel(prevM)} 5 % o más por encima de su tope. Tope sugerido = gasto real del mes anterior redondeado a S/. 10. Lo aplicas en Presupuestos.`,
        data: { month: prevM, proposals: prop }
      });
    }
    // 8) sobrante del mes anterior a la meta prioridad 1 (o al fondo)
    const sobrante = p.income_cents - p.expense_cents - p.goals.reduce((a, g) => a + (g.is_active ? g.monthly_cents : 0), 0);
    if (p.income_cents > 0 && sobrante >= 5000) {
      const meta = [...s.goals].filter((g) => g.is_active && g.saved_cents < g.target_cents).sort((a, b) => a.priority - b.priority)[0];
      defs.push({
        rule_key: `sobrante:${prevM}`,
        title: `Te sobraron ${S(sobrante)} de ${monthLabel(prevM)}`,
        body: meta ? `Pásalos a ${meta.emoji} ${meta.name}: adelantas ${S(sobrante)} y llegas antes. Si prefieres, al fondo de emergencia.` : `Pásalos a tu cuenta para guardar: es tu fondo de emergencia creciendo sin esfuerzo.`,
        how_calculated: `Ingreso ${S(p.income_cents)} − gasto ${S(p.expense_cents)} − aportes a metas ya planificados = ${S(sobrante)}. Se sugiere desde S/. 50. Cuando registres la transferencia queda confirmada; si la aceptas y no la veo en 2 días, te lo recuerdo.`,
        data: { month: prevM, amount_cents: sobrante, goal_id: meta?.id ?? null }
      });
    }
  }
  // 9) tope estacional: en este mismo mes del año pasado una categoría gastó 30 % más que su tope actual
  {
    const lastYear = addMonths(s.info.month, -12);
    const infoLY = monthInfo(now, user.timezone, lastYear);
    const ly = await monthTotals(db, user.id, user.timezone, { from: infoLY.start, to: infoLY.end }, []);
    if (ly.length) {
      const py = await monthSummary(db, user, now, lastYear);
      for (const [id, v] of [...py.spent_by_category.entries()].sort((a, c) => c[1] - a[1]).slice(0, 8)) {
        const lim = s.budgets.get(id); const cat = s.idx.get(id);
        if (!lim || !cat || cat.is_fixed || v < lim * 1.3) continue;
        const prop = Math.ceil(v / 1000) * 1000;
        defs.push({
          rule_key: `estacional:${s.info.month}:${id}`,
          title: `Tope de ${cat.name} en ${monthLabel(s.info.month).split(' ')[0]}`,
          body: `El año pasado gastaste ${S(v)} en ${cat.name} este mismo mes (tope actual ${S(lim)}). ¿Lo subimos a ${S(prop)} solo este mes?`,
          how_calculated: `Gasto en ${cat.name} en ${monthLabel(lastYear)} = ${S(v)} ≥ 130 % del tope actual ${S(lim)}. Tope sugerido solo para este mes = gasto del año pasado redondeado a S/. 10.`,
          data: { category_id: id, last_year_cents: v, limit_cents: lim, suggested_limit_cents: prop }
        });
        break;
      }
    }
  }
  for (const d of defs) await upsertSuggestion(db, user.id, { ...d, period: s.info.month });
  return listSuggestions(db, user.id);
}

export interface Reacomodo { title: string; items: { emoji: string; text: string; href: string }[]; note: string }

/** "Comprar igual y reacomodar": con la simulación, propone mover la meta, bajar topes de gustos y reponer el fondo. No cambia nada solo. */
export function reacomodo(sim: Simulation): Reacomodo {
  const c = sim.paths[0];
  const hueco = Math.max(0, -Math.min(0, c?.libre_this_cents ?? 0));
  const items: Reacomodo['items'] = [];
  if (sim.goal && sim.goal.delay_months > 0) items.push({ emoji: '🏁', text: `Mover la meta ${sim.goal.emoji} ${sim.goal.name} ${sim.goal.delay_months} mes(es): el aporte de ${S(sim.goal.monthly_cents)} sigue igual, solo llega después.`, href: '/metas' });
  if (hueco > 0) items.push({ emoji: '🎯', text: `Bajar los topes de gustos ${S(hueco)} entre ${sim.context.month_label} y ${sim.context.next_month_label} para cubrir el rojo (${S(Math.ceil(hueco / 2 / 1000) * 1000)} por mes).`, href: '/presupuestos' });
  const usado = c?.savings_used_cents ?? 0;
  if (usado > 0) { const meses = Math.max(1, Math.ceil(usado / Math.max(1, Math.round(sim.context.income_monthly_cents * 0.1)))); items.push({ emoji: '🛟', text: `Reponer el fondo: ${S(usado)} salen del ahorro; con el 10 % de tu ingreso (${S(Math.round(sim.context.income_monthly_cents * 0.1))} al mes) lo recuperas en ${meses} mes(es).`, href: '/metas' }); }
  if (sim.mode === 'cuotas' && sim.paths[1]?.installment_cents) items.push({ emoji: '💳', text: `Armar la cuota de ${S(sim.paths[1].installment_cents)} como compromiso mensual por ${sim.paths[1].installments} meses para que el Libre ya la descuente.`, href: '/calendario' });
  if (!items.length) items.push({ emoji: '✅', text: 'Entra sin mover nada: regístrala como siempre y sigue el plan.', href: '/nuevo' });
  return { title: `Si compras ${sim.what} igual, esto es lo que reacomodamos`, items, note: 'LucaBot no bloquea: te muestra el costo de la decisión y tres cosas concretas para que no te deje en rojo. Las aplicas tú en cada pantalla.' };
}

export { color };
