// Textos del bot: mismo vocabulario del Preview (Libre para gastar, Hoy, Compromisos pendientes, Por confirmar, Por clasificar)
import {
  formatMoney, colorEmoji, monthLabel, dayLabel, timeLabel, todayYmd, budgetItems, forecastView, creditSpentPct, type MonthSummary, type TxRow, type UserRow, type Tx,
  type SubscriptionsView, type UpcomingChatView as UpcomingView, type UpcomingView as UpcomingWebView, type HormigaReport, type BudgetItem
} from '@lucabot/core';
import type { OutMessage } from '../wa/types.js';

export const S = (cents: number) => formatMoney(cents, { compact: true });
const N = (cents: number) => formatMoney(cents, { compact: true }).replace(/^(-?)\D+/, '$1');

export function hoyLine(s: MonthSummary): string {
  const t = s.today;
  if (t.has_goal && t.goal_cents <= 0) return `Hoy llevas ${S(t.spent_cents)} 🔴 Ya usaste todo tu presupuesto variable del mes.`;
  if (!t.has_goal) return `Hoy llevas ${S(t.spent_cents)} · aún no tienes presupuesto. Ponlo en la web (Presupuestos) y te aviso antes de pasarte.`;
  return `Hoy llevas ${S(t.spent_cents)} de ${S(t.goal_cents)} ${colorEmoji(t.color)}`;
}

export function saldoText(s: MonthSummary): string {
  const lines = [
    `💰 *Tu plata hoy*`,
    `Disponible: *${S(s.money.disponible_cents)}*`,
    `Ahorrado: ${S(s.money.ahorrado_cents)}`,
    `Total: ${S(s.money.total_cents)}`,
    ``,
    `${s.libre_cents < 0 ? "🔴" : "🟢"} *Libre para gastar*: *${S(s.libre_cents)}* hasta el ${s.info.days_in_month}`,
    `Por día: ${S(s.libre_per_day_cents)} (${s.info.days_left} días, hoy incluido)`,
    ...(s.expected_income_cents > 0 ? [`Ya cuenta tu sueldo de ${S(s.expected_income_cents)}, que ${s.expected_income_late ? 'se atrasó' : 'aún no entra'}.`] : [])
  ];
  // cuentas ligadas (módulo cuentas): Yape muestra el saldo de su madre, se aclara para no leerlo dos veces
  const cuentas = s.accounts.filter((a) => a.is_active).map((a) => `· ${a.name}: ${a.currency === 'USD' ? formatMoney(a.balance_cents, { currency: 'USD' }) : S(a.balance_cents)}${a.linked_to ? ` (mismo saldo que ${s.accounts.find((m) => m.id === a.linked_to)?.name ?? 'su cuenta madre'})` : ''}`);
  if (cuentas.length) lines.push('', ...cuentas);
  return lines.join('\n');
}

/** El sueldo fijo que aún no entra ya está contado en el Libre: se dice siempre para que no confunda */
export const sueldoLinea = (s: MonthSummary): string[] => s.expected_income_cents > 0 ? [`+ Sueldo que ${s.expected_income_late ? 'se atrasó' : 'aún no entra'} ${S(s.expected_income_cents)}`] : [];

export function libreText(s: MonthSummary): string {
  return [
    `${s.libre_cents < 0 ? "🔴" : "🟢"} *Libre para gastar*: *${S(s.libre_cents)}*`,
    `Por día: ${S(s.libre_per_day_cents)} · faltan ${s.info.days_left} días`,
    ``,
    `Disponible ${S(s.money.disponible_cents)}`,
    ...sueldoLinea(s),
    `− Compromisos pendientes ${S(s.commitments_pending_cents)}`,
    `− Aportes a metas ${S(s.goals_pending_cents)}`
  ].join('\n');
}

export function txLine(t: TxRow, tz: string, withTime = true): string {
  const name = (t.merchant && t.payee ? `${t.merchant} (${t.payee})` : t.merchant ?? t.payee) ?? t.cat_name ?? (t.passthrough ? 'Plata de paso' : t.type === 'ingreso' ? 'Ingreso' : t.type === 'transferencia' ? 'Transferencia' : 'Gasto');
  const sign = t.type === 'ingreso' ? '+' : t.type === 'transferencia' ? '↔' : '−';
  const time = withTime ? `${timeLabel(t.occurred_at, tz)} · ` : '';
  const cat = t.cat_name ? ` · ${t.cat_name}` : t.type === 'gasto' && t.status !== 'por_confirmar' ? ' · Por clasificar' : '';
  return `${time}${name} ${sign}${S(t.amount_home_cents)}${cat}`;
}

export function diaText(s: MonthSummary, todayRows: TxRow[], tz: string): string {
  const t = s.today;
  const lines = [
    t.has_goal ? `${colorEmoji(t.color)} *Hoy* · ${dayLabel(s.info.today)}` : `📅 *Hoy* · ${dayLabel(s.info.today)}`,
    t.goal_cents > 0 ? `Gastado: *${S(t.spent_cents)}* de ${S(t.goal_cents)} (${t.pct} %)` : `Gastado: *${S(t.spent_cents)}*`,
    !t.has_goal ? 'Aún no tienes presupuesto. Ponlo en la web (Presupuestos) y te digo cuánto te queda por día.' : t.goal_cents <= 0 ? 'Ya usaste todo tu presupuesto variable del mes: lo de hoy sale de más.' : t.left_cents >= 0 ? `Te quedan ${S(t.left_cents)} para hoy` : `Te pasaste por ${S(-t.left_cents)}`,
    s.streak_days > 1 ? `🔥 ${s.streak_days} días seguidos en verde` : ''
  ].filter(Boolean);
  const gastos = todayRows.filter((r) => r.type === 'gasto');
  // tope de filas: el cuerpo de un mensaje con botones no puede pasar de 1024 caracteres en Meta
  const MAX = 15;
  if (gastos.length) lines.push('', ...gastos.slice(0, MAX).map((r) => `· ${txLine(r, tz)}`));
  else lines.push('', 'Aún no registras gastos hoy.');
  if (gastos.length > MAX) lines.push(`… y ${gastos.length - MAX} más (los ves todos en la web con /web)`);
  return lines.join('\n');
}

export function sieteDiasText(user: UserRow, days: { day: string; spent: number }[], total: number, topCats: { name: string; amount: number }[]): string {
  const lines = [`📆 *Últimos 7 días* · gastaste *${S(total)}*`, `Promedio: ${S(Math.round(total / 7))} por día`, ''];
  for (const d of days) lines.push(`${dayLabel(d.day)}: ${S(d.spent)}`);
  if (topCats.length) lines.push('', 'Top categorías:', ...topCats.map((c) => `· ${c.name} ${S(c.amount)}`));
  return lines.join('\n');
}

export function mesText(s: MonthSummary, extra?: { hormiga?: HormigaReport | null }): string {
  const top = [...s.spent_by_category.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([id, amt]) => {
    const c = s.idx.get(id);
    return `· ${c ? `${c.emoji} ${c.name}` : '❔ Por clasificar'} ${S(amt)}`;
  });
  const credit = creditSpentPct(s);
  const f = forecastView(s);
  const h = extra?.hormiga;
  return [
    `📊 *${capital(monthLabel(s.info.month))}* · día ${s.info.day} de ${s.info.days_in_month}`,
    `Ingresos: ${S(s.income_cents)}`,
    `Gastos: ${S(s.expense_cents)}`,
    `Ahorro: ${S(s.saving_cents)}${s.saving_out_cents > 0 ? ` (guardaste ${S(s.saving_in_cents)}, retiraste ${S(s.saving_out_cents)})` : ''}`,
    ...(s.income_other_cents > 0 ? [`Entró además ${S(s.income_other_cents)} que no es ingreso (préstamo recuperado / deuda)`] : []),
    ...(s.expense_other_cents > 0 ? [`Además prestaste o devolviste ${S(s.expense_other_cents)} (no cuenta como gasto)`] : []),
    `Libre que te queda: *${S(s.libre_cents)}* (${S(s.libre_per_day_cents)} por día)`,
    ``,
    `${colorEmoji(s.status.color)} *${s.status.title}*`,
    s.status.detail,
    ``,
    s.budget_total_cents > 0 ? `Presupuesto usado: ${Math.round((s.expense_cents / s.budget_total_cents) * 100)} % (${S(s.expense_cents)} de ${S(s.budget_total_cents)})` : 'Aún no tienes presupuesto. Ponlo en la web (Presupuestos).',
    ...(s.expense_cents > 0 ? [`💳 Con tarjeta: ${credit} % de lo gastado`] : []),
    ...(h && h.count ? [`🐜 Hormiga: ${S(h.total_cents)} en ${h.count} gastos chicos (${h.pct_of_expense} %)`] : []),
    ...(s.info.days_left > 0 && s.income_cents > 0 ? [`🔮 A este ritmo cierras con ${S(f.libre_end_cents)} libres y ${f.saving_projected_cents >= 0 ? 'te sobran' : 'te faltan'} ${S(Math.abs(f.saving_projected_cents))} de tu ingreso`] : []),
    ...(top.length ? ['', 'Top 3:', ...top] : [])
  ].join('\n');
}

/** /mes solo tarjeta: lo gastado con tarjetas de crédito este mes, por tarjeta */
export function mesTarjetaText(s: MonthSummary): string {
  const cards = s.accounts.filter((a) => a.type === 'credito');
  if (!cards.length) return '💳 No tienes tarjetas de crédito registradas, así que todo este mes fue con débito, billetera o efectivo.';
  const lines = [`💳 *${capital(monthLabel(s.info.month))} · solo tarjeta*`];
  let total = 0;
  for (const c of cards) { const v = s.spent_by_account.get(c.id) ?? 0; total += v; lines.push(`· ${c.name}: ${S(v)}`); }
  lines.push(`Total con tarjeta: *${S(total)}* (${creditSpentPct(s)} % de tus gastos del mes)`);
  if (s.expense_cents > 0 && creditSpentPct(s) >= 50) lines.push('Más de la mitad va a la tarjeta: lo que pagues en la fecha de pago ya está contado en tus compromisos.');
  return lines.join('\n');
}

/** /mes vs mes anterior: comparación de ingresos, gastos y ahorro */
export function mesVsText(cur: MonthSummary, prev: MonthSummary): string {
  const d = (a: number, b: number) => { const diff = a - b; const pct = b > 0 ? Math.round((diff / b) * 100) : null; return `${diff >= 0 ? '+' : '−'}${S(Math.abs(diff))}${pct !== null ? ` (${diff >= 0 ? '+' : ''}${pct} %)` : ''}`; };
  // el mes anterior completo contra lo que va de este: se compara también con el mismo día del mes anterior
  const dayPrev = prev.expense_by_day.slice(0, cur.info.day).reduce((x, y) => x + y, 0);
  const lines = [
    `📊 *${capital(monthLabel(cur.info.month))} vs ${monthLabel(prev.info.month)}*`,
    `Gastos: ${S(cur.expense_cents)} vs ${S(prev.expense_cents)} → ${d(cur.expense_cents, prev.expense_cents)}`,
    `Al día ${cur.info.day} del mes pasado llevabas ${S(dayPrev)}: ${cur.expense_cents <= dayPrev ? 'vas mejor 🟢' : `vas ${S(cur.expense_cents - dayPrev)} arriba 🟡`}`,
    `Ingresos: ${S(cur.income_cents)} vs ${S(prev.income_cents)}`,
    `Ahorro: ${S(cur.income_cents - cur.expense_cents)} vs ${S(prev.income_cents - prev.expense_cents)}`
  ];
  const topCur = [...cur.spent_by_category.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3);
  if (topCur.length) {
    lines.push('', 'Por categoría:');
    for (const [id, amt] of topCur) { const c = cur.idx.get(id); const p = prev.spent_by_category.get(id) ?? 0; lines.push(`· ${c ? `${c.emoji} ${c.name}` : '❔ Por clasificar'}: ${S(amt)} vs ${S(p)}`); }
  }
  return lines.join('\n');
}

/** /presupuesto: topes del mes con semáforo y 50/30/20 */
export function presupuestoText(s: MonthSummary, incomeVariable: boolean, regla: { necesidad: number; gusto: number; ahorro: number } | null): string {
  const b = budgetItems(s, incomeVariable);
  if (!b.items.length) return '🎯 Aún no tienes topes. Escríbeme *"armar presupuesto"* y te propongo uno con la regla 50/30/20, o ponlos en la web (Presupuestos).';
  const emo = (i: BudgetItem) => (i.color === 'rojo' ? '🔴' : i.color === 'amarillo' ? '🟡' : '🟢');
  const lines = [`🎯 *Presupuesto · ${capital(monthLabel(s.info.month))}* · ${b.pct} % usado (${S(b.used_cents)} de ${S(b.total_cents)})`];
  for (const i of b.items.slice(0, 12)) lines.push(`${emo(i)} ${i.category.emoji} ${i.category.name}: ${S(i.used_cents)} de ${S(i.limit_cents)} (${i.pct} %)${i.category.is_fixed ? '' : ` · ${i.message.charAt(0).toLowerCase() + i.message.slice(1)}`}`);
  if (b.items.length > 12) lines.push(`… y ${b.items.length - 12} más en la web`);
  if (regla) lines.push('', `⚖️ 50/30/20 real: ${regla.necesidad} / ${regla.gusto} / ${regla.ahorro} (necesidades / gustos / ahorro)`);
  lines.push('', 'Para mover un tope: *"tope comida 500"*.');
  return lines.join('\n');
}

/** /inicio: resumen del Home (Libre, Hoy, pendientes, compromisos) */
export function inicioText(s: MonthSummary, name: string, saludo: string, compromisos: { name: string; emoji: string; amount_cents: number; next_due: string; paid: boolean; on_card?: boolean }[], sugerencias: number): string {
  const pend = compromisos.filter((c) => !c.paid && !c.on_card).slice(0, 3);
  const lines = [
    `${saludo}, ${name} 👋`,
    `${s.libre_cents < 0 ? "🔴" : "🟢"} *Libre para gastar*: *${S(s.libre_cents)}* · ${S(s.libre_per_day_cents)} por día (${s.info.days_left} días)`,
    hoyLine(s),
    `${colorEmoji(s.status.color)} ${s.status.title}`
  ];
  if (s.pending.total) lines.push(`📝 ${s.pending.total} pendiente${s.pending.total === 1 ? '' : 's'}: ${s.pending.por_confirmar} por confirmar · ${s.pending.por_clasificar} por clasificar`);
  if (s.card_payment && !pend.some((c) => c.emoji === '💳' && c.name.endsWith(s.card_payment!.name))) lines.push(`💳 ${s.card_payment.name}: ${S(s.card_payment.amount_cents)} ${s.card_payment.due_in_days <= 0 ? 'vence hoy' : `en ${s.card_payment.due_in_days} día${s.card_payment.due_in_days === 1 ? '' : 's'}`}`);
  if (pend.length) lines.push(`📅 Próximos: ${pend.map((c) => `${c.emoji} ${c.name} ${S(c.amount_cents)} (${dayLabel(c.next_due)})`).join(' · ')}`);
  if (sugerencias) lines.push(`💡 ${sugerencias} sugerencia${sugerencias === 1 ? '' : 's'} nueva${sugerencias === 1 ? '' : 's'} del coach`);
  lines.push(`💰 Disponible ${S(s.money.disponible_cents)} · Ahorrado ${S(s.money.ahorrado_cents)}`);
  return lines.join('\n');
}

/** /forecast: cierre estimado del mes */
export function forecastText(s: MonthSummary): string {
  const f = forecastView(s);
  if (s.info.days_left <= 0) return `🔮 El mes ya cerró: gastaste ${S(s.expense_cents)} y te quedaron ${S(s.libre_cents)} libres.`;
  const lines = [
    `🔮 *Cierre estimado · ${capital(monthLabel(s.info.month))}*`,
    `Ritmo actual: ${S(f.ritmo_per_day_cents)} por día en gasto variable (día ${s.info.day} de ${s.info.days_in_month})`,
    `Gasto proyectado: *${S(f.expense_projected_cents)}*${s.budget_total_cents > 0 ? ` de ${S(s.budget_total_cents)} de presupuesto (${Math.round((f.expense_projected_cents / s.budget_total_cents) * 100)} %)` : ''}`,
    `Libre al cierre: *${S(f.libre_end_cents)}*${f.libre_end_cents < 0 ? ' 🔴 te pasarías' : f.libre_end_cents < s.libre_per_day_cents * 3 ? ' 🟡 justo' : ' 🟢'}`,
    s.income_cents > 0 ? `${f.saving_projected_cents >= 0 ? 'Te sobrarían' : 'Te faltarían'} ${S(Math.abs(f.saving_projected_cents))} de tu ingreso (${Math.round((Math.abs(f.saving_projected_cents) / s.income_cents) * 100)} %)` : 'Aún no registras ingresos este mes.'
  ];
  if (f.libre_end_cents < 0) lines.push('', `Para cerrar en cero: baja a ${S(Math.max(0, Math.round((s.libre_cents) / Math.max(1, s.info.days_left))))} por día desde hoy.`);
  return lines.join('\n');
}

/** /registro: cómo registrar */
export function registroText(): string {
  return [
    '✍️ *Cómo registrar*',
    '· Gasto: "café 12" · "gasté 40 en taxi" · "almuerzo 25 con yape"',
    '· Varios: "café 12, taxi 18 y almuerzo 25 con la tarjeta"',
    '· Cantidad: "2 polos a 30" → te pregunto si es total o c/u',
    '· Dólares: "50 dólares audífonos con la bbva"',
    '· Cuotas: "tele 1200 en 12 cuotas con la tarjeta"',
    '· Ingreso: "me pagaron 3500 sueldo" · Ahorro: "pasé 500 a ahorro"',
    '· Tarjeta: "pagué 1000 de la black" · Cajero: "saqué 200 del cajero"',
    '· Préstamos: "le presté 150 a María" · "María me pagó 50"',
    '· Compromiso: "compromiso alquiler 1400 el 21" · "netflix subió a 35"',
    '· Foto del voucher 📸 (Yape, Plin, POS, boleta)',
    '',
    'Corrige al toque: "no, eran 30" · "era de ayer" · "cambia el uber a 20" · "era con efectivo" · "deshacer".',
    'Para clasificar varios pendientes: "1 comida, 2 ropa, 3 transporte" (los números de /pendientes).'
  ].join('\n');
}

/** /suscripciones (R7.4 lado chat) */
export function suscripcionesText(v: SubscriptionsView): string {
  if (!v.items.length) return '📺 No encontré suscripciones ni recurrentes. Agrégalas como compromiso: *"compromiso netflix 35 el 17"*.';
  const lines = [`📺 *Suscripciones y recurrentes* · ${S(v.monthly_cents)} al mes · *${S(v.annual_cents)} al año*`];
  for (const i of v.items.slice(0, 10)) lines.push(`· ${i.emoji} ${i.name}: ${S(i.monthly_cents)}/mes${i.due_day ? ` (día ${i.due_day})` : ''} → ${S(i.annual_cents)}/año`);
  if (v.items.length > 10) lines.push(`… y ${v.items.length - 10} más`);
  lines.push('', 'Para cambiar una: *"netflix subió a 35"*. Para pausarla: *"pausa netflix"*.');
  return lines.join('\n');
}

/** "qué pagos vienen" (R7.5 lado chat) */
export function proximosPagosText(v: UpcomingView, today: string): string {
  if (!v.items.length) return `📅 No tienes pagos pendientes entre hoy y el ${dayLabel(v.until)}.`;
  const lines = [`📅 *Próximos 30 días* (hasta el ${dayLabel(v.until)}) · ${v.items.length} pagos · *${S(v.total_cents)}*`];
  for (const i of v.items.slice(0, 10)) lines.push(`· ${i.next_due === today ? 'hoy' : dayLabel(i.next_due)} · ${i.emoji} ${i.name} · ${S(i.amount_cents)}`);
  if (v.items.length > 10) lines.push(`… y ${v.items.length - 10} más`);
  lines.push('', `Los 3 más grandes: ${v.top3.map((t) => `${t.name} ${S(t.amount_cents)}`).join(' · ')}`);
  if (v.alcanza !== null) lines.push(v.alcanza ? `✅ Tu ingreso del mes (${S(v.income_cents)}) los cubre; te quedan ${S(v.income_cents - v.total_cents)} para lo demás.` : `⚠️ Tu ingreso del mes (${S(v.income_cents)}) no alcanza para todos: faltan ${S(v.total_cents - v.income_cents)}.`);
  return lines.join('\n');
}

/** "Qué pagos vienen" con la MISMA vista que Calendario › Próximos 30 días de la web (compromisos, aportes a metas, pago de tarjeta, pospuestos) */
export function proximosPagosWebText(v: UpcomingWebView, today: string): string {
  if (!v.items.length) return `📅 No tienes pagos pendientes entre hoy y el ${dayLabel(v.to)}.`;
  const lines = [`📅 *Próximos ${v.days} días* (hasta el ${dayLabel(v.to)}) · ${v.items.length} pago${v.items.length === 1 ? '' : 's'} · *${S(v.total_cents)}*`];
  for (const i of v.items.slice(0, 10)) lines.push(`· ${i.due === today ? 'hoy' : dayLabel(i.due)} · ${i.emoji} ${i.name} · ${S(i.amount_cents)}${i.postponed ? ' (pospuesto)' : ''}`);
  if (v.items.length > 10) lines.push(`… y ${v.items.length - 10} más`);
  if (v.top.length > 1) lines.push('', `Los ${v.top.length} más grandes: ${v.top.map((t) => `${t.name} ${S(t.amount_cents)}`).join(' · ')}`);
  const c = v.cash;
  const base = c.income_in_window ? `lo que tienes (${S(c.disponible_cents)}) más tu sueldo del ${dayLabel(c.pay_date!)} (${S(c.income_cents)})` : `lo que tienes (${S(c.disponible_cents)})`;
  lines.push(c.enough ? `✅ Alcanza: ${base} cubre estos pagos.` : `⚠️ Con ${base} faltan ${S(c.gap_cents)} para cubrirlos.`);
  return lines.join('\n');
}

export function pendientesText(s: MonthSummary, rows: TxRow[], tz: string, webUrl: string): string {
  const pc = rows.filter((r) => r.status === 'por_confirmar');
  const pcl = rows.filter((r) => r.status === 'por_clasificar');
  const lines = [`📝 *Pendientes* · ${s.pending.total}`];
  lines.push(`Por confirmar: ${pc.length}`, ...pc.slice(0, 5).map((r) => `· ${dayLabel(todayYmdOf(r, tz))} ${txLine(r, tz, false)}${r.note ? ` ("${r.note}")` : ''}`));
  lines.push(`Por clasificar: ${pcl.length}`, ...pcl.slice(0, 10).map((r, i) => `${i + 1}. ${dayLabel(todayYmdOf(r, tz))} ${txLine(r, tz, false)}`));
  if (pcl.length) lines.push('Clasifícalos aquí mismo: *"1 comida, 2 ropa"* (número y categoría).');
  if (s.pending.total) lines.push('', `También con un toque en ${webUrl} (pide el enlace con /web).`);
  else lines[0] = '✅ *Pendientes* · nada por confirmar ni clasificar.';
  return lines.join('\n');
}

function todayYmdOf(r: TxRow, tz: string) {
  return todayYmd(r.occurred_at, tz);
}

export function compromisosText(todos: { name: string; emoji: string; amount_cents: number; next_due: string; paid: boolean; on_card?: boolean; account?: { name: string } | null }[]): string {
  const items = todos.filter((i) => !i.on_card); const total = items.length;
  const enTarjeta = todos.filter((i) => i.on_card && !i.paid);
  const nota = enTarjeta.length ? `\n\n💳 *Va a tus tarjetas* · ${S(enTarjeta.reduce((a, i) => a + i.amount_cents, 0))}\n${enTarjeta.slice(0, 8).map((i) => `${i.emoji} ${dayLabel(i.next_due)} · ${i.name} · ${S(i.amount_cents)}`).join('\n')}\nEsto no se resta de tu Libre: lo pagas con la tarjeta.` : '';
  if (!items.length) return '📅 *Compromisos* · no tienes pagos en los próximos 30 días.' + nota;
  const pend = items.filter((i) => !i.paid);
  const lines = [`📅 *Compromisos pendientes* · ${S(pend.reduce((a, i) => a + i.amount_cents, 0))} en ${pend.length} ${pend.length === 1 ? "pago" : "pagos"}`];
  for (const i of items.slice(0, 10)) lines.push(`${i.paid ? '✅' : i.emoji} ${dayLabel(i.next_due)} · ${i.name} · ${S(i.amount_cents)}${i.paid ? ' (pagado)' : ''}`);
  if (total > 10) lines.push(`… y ${total - 10} más`);
  return lines.join('\n') + nota;
}

export function menuMessage(): OutMessage {
  return {
    text: [
      '📋 *Menú*',
      '/inicio · Tu día en un vistazo · /saldo · Tu plata hoy',
      '/dia · Hoy · /7dias · Últimos 7 días · /mes · El mes',
      '/libre · Libre para gastar · /pendientes · Por confirmar',
      '/compromisos · Próximos pagos · /suscripciones · Al año',
      '/presupuesto · Topes 🔴🟡🟢 · /forecast · Cierre estimado',
      '/registro · Cómo anotar · /web · Enlace a tu panel',
      '/billetera · Tarjetas y saldos · /ingreso · Fijo o variable',
      '/novedades · Qué cambió',
      '',
      'O escríbeme el gasto: "café 12 con yape".'
    ].join('\n'),
    buttons: [{ id: 'q:saldo', title: 'Saldo' }, { id: 'q:dia', title: 'Hoy' }, { id: 'q:mes', title: 'Mes' }]
  };
}

export function ayudaMessage(name: string): OutMessage {
  return {
    text: [
      `Hola, ${name} 👋 Soy *LucaBot*, tu coach financiero.`,
      '',
      'Escríbeme lo que gastas y yo lo anoto:',
      '· "café 12" · "gasté 40 en taxi" · "almuerzo 25 con yape"',
      '· varios: "café 12, taxi 18 y almuerzo 25 con la tarjeta"',
      '· ingresos: "me pagaron 3500 sueldo" · ahorro: "pasé 500 a ahorro"',
      '· o mándame la foto del voucher 📸',
      '',
      'Corrige al toque: "no, eran 30" · "era de ayer" · "cambia el uber a 20" · "deshacer".',
      '',
      'Consultas: /saldo /dia /mes /7dias /libre /pendientes /compromisos /web /menu'
    ].join('\n'),
    buttons: [{ id: 'q:saldo', title: 'Saldo' }, { id: 'q:dia', title: 'Hoy' }, { id: 'q:menu', title: 'Menú' }]
  };
}

/** "Pasaje · a Melissa Car", "S/. 10 a Santiago Ter" o la categoría */
export function nombreYQuien(t: { merchant: string | null; payee: string | null; payee_person: boolean; type: string }, monto: string): string {
  const quien = t.payee ? `${t.type === 'ingreso' ? 'de' : t.payee_person ? 'a' : 'en'} ${t.payee}` : null;
  return t.merchant ? [t.merchant, quien].filter(Boolean).join(' ') : quien ? `${monto} ${quien}` : 'Gasto';
}

export function registeredText(t: Tx, idxLabel: string, hoy: string, extra: string[] = []): string {
  const monto = t.currency === 'USD' ? `${formatMoney(t.amount_cents, { compact: true, currency: 'USD' })} ≈ ${S(t.amount_home_cents)}` : S(t.amount_home_cents);
  const quien = t.payee ? `${t.type === 'ingreso' || (t.passthrough && t.to_account) ? 'de' : t.payee_person ? 'a' : 'en'} ${t.payee}` : null;
  // sin descripción no se inventa un nombre: "S/. 10 a Santiago Ter"
  const parts = t.merchant ? [t.merchant, monto, ...(quien ? [quien] : [])] : quien ? [`${monto} ${quien}`] : t.passthrough ? [monto] : [t.category?.name ?? (t.type === 'ingreso' ? 'Ingreso' : t.type === 'transferencia' ? 'Transferencia' : 'Gasto'), monto];
  if (t.passthrough) parts.push(t.to_account ? `entró a ${t.to_account.name}` : `salió de ${t.account?.name ?? 'tu cuenta'}`, 'Plata de paso');
  else if (t.type === 'transferencia') parts.push(`${t.account?.name ?? '?'} → ${t.to_account?.name ?? '?'}`);
  else {
    if (t.account) parts.push(t.account.name);
    parts.push(t.type === 'ingreso' ? `Ingreso${t.category ? ` › ${t.category.name}` : ''}` : idxLabel);
  }
  const head = `✅ ${parts.join(' · ')}.`;
  const lines = [head];
  if (t.type === 'gasto' && t.status === 'confirmada') lines.push(hoy);
  if (t.status === 'por_clasificar') lines.push('¿En qué categoría va? Elígela abajo (o escríbela, ej. "antojos"). Si no era, escribe *deshacer*.');
  lines.push(...extra.filter(Boolean));
  return lines.join('\n');
}

export function capital(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export { N };

/** Cómo va el ahorro del mes: "En diciembre llevas S/. 300.00 ahorrados: guardaste 500.00 y retiraste 200.00." */
export function ahorroText(label: string, inn: number, out: number): string {
  const neto = inn - out;
  const detalle = out > 0 ? `: guardaste ${S(inn)} y retiraste ${S(out)}` : '';
  if (inn === 0 && out === 0) return `${label} no moviste nada a tus ahorros.`;
  return neto >= 0 ? `${label} ahorraste *${S(neto)}*${detalle}.` : `${label} tu ahorro bajó *${S(-neto)}*${detalle}.`;
}
