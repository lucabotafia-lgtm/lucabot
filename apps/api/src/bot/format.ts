// Textos del bot: mismo vocabulario del Preview (Libre para gastar, Hoy, Compromisos pendientes, Por confirmar, Por clasificar)
import {
  formatMoney, colorEmoji, monthLabel, dayLabel, timeLabel, todayYmd, type MonthSummary, type TxRow, type UserRow, type Tx
} from '@lucabot/core';
import type { OutMessage } from '../wa/types.js';

export const S = (cents: number) => formatMoney(cents, { compact: true });
const N = (cents: number) => formatMoney(cents, { compact: true }).replace('S/. ', '');

export function hoyLine(s: MonthSummary): string {
  const t = s.today;
  if (t.goal_cents <= 0) return `Hoy llevas ${S(t.spent_cents)} · aún no tienes presupuesto. Ponlo en la web (Presupuestos) y te aviso antes de pasarte.`;
  return `Hoy llevas ${S(t.spent_cents)} de ${S(t.goal_cents)} ${colorEmoji(t.color)}`;
}

export function saldoText(s: MonthSummary): string {
  const lines = [
    `💰 *Tu plata hoy*`,
    `Disponible: *${S(s.money.disponible_cents)}*`,
    `Ahorrado: ${S(s.money.ahorrado_cents)}`,
    `Total: ${S(s.money.total_cents)}`,
    ``,
    `🟢 *Libre para gastar*: *${S(s.libre_cents)}* hasta el ${s.info.days_in_month}`,
    `Por día: ${S(s.libre_per_day_cents)} (${s.info.days_left} días, hoy incluido)`
  ];
  // cuentas ligadas (módulo cuentas): Yape muestra el saldo de su madre, se aclara para no leerlo dos veces
  const cuentas = s.accounts.filter((a) => a.is_active).map((a) => `· ${a.name}: ${S(a.balance_cents)}${a.linked_to ? ` (mismo saldo que ${s.accounts.find((m) => m.id === a.linked_to)?.name ?? 'su cuenta madre'})` : ''}`);
  if (cuentas.length) lines.push('', ...cuentas);
  return lines.join('\n');
}

export function libreText(s: MonthSummary): string {
  return [
    `🟢 *Libre para gastar*: *${S(s.libre_cents)}*`,
    `Por día: ${S(s.libre_per_day_cents)} · faltan ${s.info.days_left} días`,
    ``,
    `Disponible ${S(s.money.disponible_cents)}`,
    `− Compromisos pendientes ${S(s.commitments_pending_cents)}`,
    `− Aportes a metas ${S(s.goals_pending_cents)}`
  ].join('\n');
}

export function txLine(t: TxRow, tz: string, withTime = true): string {
  const name = t.merchant ?? t.cat_name ?? (t.type === 'ingreso' ? 'Ingreso' : t.type === 'transferencia' ? 'Transferencia' : 'Gasto');
  const sign = t.type === 'ingreso' ? '+' : t.type === 'transferencia' ? '↔' : '−';
  const time = withTime ? `${timeLabel(t.occurred_at, tz)} · ` : '';
  const cat = t.cat_name ? ` · ${t.cat_name}` : t.type === 'gasto' && t.status !== 'por_confirmar' ? ' · Por clasificar' : '';
  return `${time}${name} ${sign}${S(t.amount_home_cents)}${cat}`;
}

export function diaText(s: MonthSummary, todayRows: TxRow[], tz: string): string {
  const t = s.today;
  const lines = [
    `${colorEmoji(t.color)} *Hoy* · ${dayLabel(s.info.today)}`,
    `Gastado: *${S(t.spent_cents)}* de ${S(t.goal_cents)} (${t.pct} %)`,
    t.left_cents >= 0 ? `Te quedan ${S(t.left_cents)} para hoy` : `Te pasaste por ${S(-t.left_cents)}`,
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

export function mesText(s: MonthSummary): string {
  const top = [...s.spent_by_category.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([id, amt]) => {
    const c = s.idx.get(id);
    return `· ${c ? `${c.emoji} ${c.name}` : '❔ Por clasificar'} ${S(amt)}`;
  });
  return [
    `📊 *${capital(monthLabel(s.info.month))}* · día ${s.info.day} de ${s.info.days_in_month}`,
    `Ingresos: ${S(s.income_cents)}`,
    `Gastos: ${S(s.expense_cents)}`,
    `Ahorro: ${S(s.income_cents - s.expense_cents)}`,
    ...(s.income_other_cents > 0 ? [`Entró además ${S(s.income_other_cents)} que no es ingreso (préstamo recuperado / deuda)`] : []),
    ...(s.expense_other_cents > 0 ? [`Además prestaste o devolviste ${S(s.expense_other_cents)} (no cuenta como gasto)`] : []),
    `Libre que te queda: *${S(s.libre_cents)}* (${S(s.libre_per_day_cents)} por día)`,
    ``,
    `${colorEmoji(s.status.color)} *${s.status.title}*`,
    s.status.detail,
    ``,
    `Presupuesto usado: ${s.budget_total_cents > 0 ? Math.round((s.expense_cents / s.budget_total_cents) * 100) : 0} % (${S(s.expense_cents)} de ${S(s.budget_total_cents)})`,
    ...(top.length ? ['', 'Top 3:', ...top] : [])
  ].join('\n');
}

export function pendientesText(s: MonthSummary, rows: TxRow[], tz: string, webUrl: string): string {
  const pc = rows.filter((r) => r.status === 'por_confirmar');
  const pcl = rows.filter((r) => r.status === 'por_clasificar');
  const lines = [`📝 *Pendientes* · ${s.pending.total}`];
  lines.push(`Por confirmar: ${pc.length}`, ...pc.slice(0, 5).map((r) => `· ${dayLabel(todayYmdOf(r, tz))} ${txLine(r, tz, false)}${r.note ? ` ("${r.note}")` : ''}`));
  lines.push(`Por clasificar: ${pcl.length}`, ...pcl.slice(0, 5).map((r) => `· ${dayLabel(todayYmdOf(r, tz))} ${txLine(r, tz, false)}`));
  if (s.pending.total) lines.push('', `Los resuelves con un toque en ${webUrl} (pide el enlace con /web).`);
  else lines[0] = '✅ *Pendientes* · nada por confirmar ni clasificar.';
  return lines.join('\n');
}

function todayYmdOf(r: TxRow, tz: string) {
  return todayYmd(r.occurred_at, tz);
}

export function compromisosText(items: { name: string; emoji: string; amount_cents: number; next_due: string; paid: boolean }[], total: number): string {
  if (!items.length) return '📅 *Compromisos* · no tienes pagos en los próximos 30 días.';
  const pend = items.filter((i) => !i.paid);
  const lines = [`📅 *Compromisos pendientes* · ${S(pend.reduce((a, i) => a + i.amount_cents, 0))} en ${pend.length} pagos`];
  for (const i of items.slice(0, 10)) lines.push(`${i.paid ? '✅' : i.emoji} ${dayLabel(i.next_due)} · ${i.name} · ${S(i.amount_cents)}${i.paid ? ' (pagado)' : ''}`);
  if (total > 10) lines.push(`… y ${total - 10} más`);
  return lines.join('\n');
}

export function menuMessage(): OutMessage {
  return {
    text: [
      '📋 *Menú*',
      '/saldo · Tu plata hoy y Libre para gastar',
      '/dia · Hoy: gastado vs meta',
      '/7dias · Últimos 7 días',
      '/mes · Resumen del mes',
      '/libre · Libre para gastar',
      '/pendientes · Por confirmar y Por clasificar',
      '/compromisos · Próximos pagos',
      '/web · Enlace a tu panel',
      '/cuentas · Tus cuentas y saldos · "saldo yape 350"',
      '/ingreso · Fijo o variable y monto',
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

export function registeredText(t: Tx, idxLabel: string, hoy: string, extra: string[] = []): string {
  const name = t.merchant ?? t.category?.name ?? (t.type === 'ingreso' ? 'Ingreso' : t.type === 'transferencia' ? 'Transferencia' : 'Gasto');
  const parts = [name, t.currency === 'USD' ? `${formatMoney(t.amount_cents, { compact: true, currency: 'USD' })} ≈ ${S(t.amount_home_cents)}` : S(t.amount_home_cents)];
  if (t.type === 'transferencia') parts.push(`${t.account?.name ?? '?'} → ${t.to_account?.name ?? '?'}`);
  else {
    if (t.account) parts.push(t.account.name);
    parts.push(t.type === 'ingreso' ? `Ingreso${t.category ? ` › ${t.category.name}` : ''}` : idxLabel);
  }
  const head = `✅ ${parts.join(' · ')}.`;
  const lines = [head];
  if (t.type === 'gasto' && t.status === 'confirmada') lines.push(hoy);
  if (t.status === 'por_clasificar') lines.push('¿En qué categoría va? Elígela abajo (o escríbela, ej. "antojos"). Si no era, escribe *deshacer*.');
  lines.push(...extra);
  return lines.join('\n');
}

export function capital(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export { N };
