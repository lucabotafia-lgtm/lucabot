// Módulo reportes · Patrimonio: activos (saldos de cuentas gastar + guardar, metas acumuladas, "Por cobrar" = préstamos me_deben pendientes,
// manuales) y pasivos (deuda de tarjetas, sobregiros, "Por pagar" = préstamos debo pendientes, manuales). Los préstamos salen de la tabla
// loans (incluye los espejos de tarjetas adicionales de compartidos). Snapshot mensual al consultar (si no hay del mes, se calcula y guarda;
// mientras el mes corre se refresca).
// Gráfico: barras activos/pasivos por mes + curva del neto + forecast punteado de 3 meses.
import type { Db } from '../db/pool.js';
import { listAccounts } from '../db/accounts.js';
import { listGoals } from '../db/misc.js';
import { listNetWorthItems, listSnapshots, upsertSnapshot, type NetWorthItem, type NetWorthSnapshot } from '../db/reportes.js';
import { listLoans } from '../db/metas.js';
import { cardsView, cardsNextCycle } from './metas.js';
import { portafolio } from './inversiones.js';
import type { Account, UserRow } from '../types.js';
import { addMonths, monthInfo, monthLabel, todayYmd } from '../dates.js';
import { formatMoney } from '../money.js';
import { home } from '../moneda.js';

export interface NetWorthLine { key: string; name: string; emoji: string; amount_cents: number; kind: 'cuenta' | 'meta' | 'manual' | 'tarjeta' | 'prestamo' | 'cuotas' | 'inversion'; editable: boolean; id?: string; type?: string; note?: string | null; href?: string; origin?: string }

/** Pantalla de origen de cada línea ("Patrimonio es el resumen; cada línea abre su detalle") */
export const NW_ORIGIN: Record<NetWorthLine['kind'], { href: string; label: string }> = {
  cuenta: { href: '/billetera', label: 'Mi billetera' }, meta: { href: '/metas', label: 'Metas' }, manual: { href: '/patrimonio', label: 'Patrimonio' },
  tarjeta: { href: '/tarjetas', label: 'Tarjetas' }, prestamo: { href: '/prestamos', label: 'Préstamos' }, cuotas: { href: '/tarjetas', label: 'Tarjetas › cuotas' }, inversion: { href: '/inversiones', label: 'Inversiones' }
};

/** Lo mínimo de un préstamo (tabla loans) que necesita el patrimonio */
export interface PatrimonioLoan { direction: 'me_deben' | 'debo'; amount_cents: number; paid_cents: number; status: 'activo' | 'saldado' }

export interface Patrimonio {
  month: string; month_label: string;
  assets_cents: number; liabilities_cents: number; net_cents: number;
  assets: NetWorthLine[]; liabilities: NetWorthLine[];
  series: { month: string; label: string; assets_cents: number; liabilities_cents: number; net_cents: number; forecast: boolean }[];
  delta_cents: number | null;        // neto vs el mes anterior con snapshot
  monthly_trend_cents: number;       // cuánto sube o baja el neto al mes (promedio de los últimos snapshots)
  tip: string;
}

const TYPE_EMOJI: Record<string, string> = { inmueble: '🏠', vehiculo: '🛵', inversion: '📈', deposito: '🏦', otro_activo: '💎', prestamo: '🏦', deuda: '📉', otro_pasivo: '📉' };
/** Cambio para mostrar en soles una cuenta en dólares */
export const patrimonioFx = () => home().fx;
export function emojiPorTipo(type: string): string { return TYPE_EMOJI[type] ?? '💎'; }

/** Activos y pasivos de hoy a partir de cuentas, metas, préstamos pendientes y manuales */
export function calcularPatrimonio(accounts: Account[], goals: { id: string; name: string; emoji: string; saved_cents: number; account_id: string | null; is_active: boolean }[], items: NetWorthItem[], loans: PatrimonioLoan[] = [], committedByCard: Map<string, number> = new Map(), cardInterest: { account_id: string; name: string; interest_cents: number }[] = [], investments: { id: string; name: string; emoji: string; value_home_cents: number }[] = []): { assets: NetWorthLine[]; liabilities: NetWorthLine[]; assets_cents: number; liabilities_cents: number; net_cents: number; detail: Record<string, number> } {
  const assets: NetWorthLine[] = []; const liabilities: NetWorthLine[] = [];
  const detail: Record<string, number> = { cuentas: 0, ahorro: 0, metas: 0, por_cobrar: 0, manuales_activo: 0, inversiones: 0, tarjetas: 0, cuotas: 0, por_pagar: 0, manuales_pasivo: 0 };
  let cuotas = 0;
  for (const a of accounts) {
    // una cuenta ligada (Yape → Débito BCP) muestra el saldo de su madre: contarla sumaría la misma plata dos veces
    if (!a.is_active || a.linked_to) continue;
    if (a.type === 'credito') {
      if (a.balance_cents < 0) {
        // las cuotas que aún no se cortan van en una línea aparte ("Cuotas comprometidas"): la deuda total no cambia, solo se separa
        const fut = Math.min(-a.balance_cents, Math.max(0, committedByCard.get(a.id) ?? 0));
        const porPagar = -a.balance_cents - fut;
        if (porPagar > 0) { liabilities.push({ key: `acc:${a.id}`, name: a.name, emoji: '💳', amount_cents: porPagar, kind: 'tarjeta', editable: false }); detail.tarjetas += porPagar; }
        cuotas += fut;
      }
      else if (a.balance_cents > 0) { assets.push({ key: `acc:${a.id}`, name: `${a.name} (saldo a favor)`, emoji: '💳', amount_cents: a.balance_cents, kind: 'cuenta', editable: false }); detail.cuentas += a.balance_cents; }
      continue;
    }
    if (a.balance_cents === 0) continue;
    const usd = a.currency === 'USD';
    const soles = usd ? Math.round(a.balance_cents * patrimonioFx()) : a.balance_cents;
    const line: NetWorthLine = { key: `acc:${a.id}`, name: usd ? `${a.name} (${formatMoney(Math.abs(a.balance_cents), { currency: 'USD' })})` : a.name, emoji: a.kind === 'guardar' ? '💜' : a.type === 'efectivo' ? '💵' : a.type === 'billetera' ? '📱' : '🏦', amount_cents: Math.abs(soles), kind: 'cuenta', editable: false };
    if (a.balance_cents > 0) { assets.push(line); detail[a.kind === 'guardar' ? 'ahorro' : 'cuentas'] += soles; }
    else { liabilities.push({ ...line, name: `${a.name} (sobregiro)` }); detail.manuales_pasivo += -soles; }
  }
  // metas: lo acumulado sin cuenta propia (si tiene cuenta, ya está en el saldo de esa cuenta)
  const accountIds = new Set(accounts.map((a) => a.id));
  for (const g of goals) {
    if (!g.is_active || g.saved_cents <= 0) continue;
    if (g.account_id && accountIds.has(g.account_id)) continue;
    assets.push({ key: `goal:${g.id}`, name: `Meta ${g.name}`, emoji: g.emoji, amount_cents: g.saved_cents, kind: 'meta', editable: false }); detail.metas += g.saved_cents;
  }
  // préstamos pendientes: lo que me deben es un activo (ya salió de mis cuentas) y lo que debo, un pasivo (ya entró a mis cuentas)
  const saldo = (l: PatrimonioLoan) => Math.max(0, l.amount_cents - l.paid_cents);
  const porCobrar = loans.filter((l) => l.status === 'activo' && l.direction === 'me_deben').reduce((s, l) => s + saldo(l), 0);
  const porPagar = loans.filter((l) => l.status === 'activo' && l.direction === 'debo').reduce((s, l) => s + saldo(l), 0);
  if (porCobrar > 0) { assets.push({ key: 'loans:me_deben', name: 'Por cobrar (préstamos)', emoji: '🤝', amount_cents: porCobrar, kind: 'prestamo', editable: false }); detail.por_cobrar = porCobrar; }
  if (porPagar > 0) { liabilities.push({ key: 'loans:debo', name: 'Por pagar (préstamos)', emoji: '📤', amount_cents: porPagar, kind: 'prestamo', editable: false }); detail.por_pagar = porPagar; }
  if (cuotas > 0) { liabilities.push({ key: 'cards:cuotas', name: 'Cuotas comprometidas', emoji: '📦', amount_cents: cuotas, kind: 'cuotas', editable: false }); detail.cuotas = cuotas; }
  // R7.2: interés estimado del saldo que pasa al siguiente ciclo (módulo calendario/tarjetas)
  for (const c of cardInterest) if (c.interest_cents > 0) liabilities.push({ key: `card-int:${c.account_id}`, name: `Interés estimado ${c.name}`, emoji: '💳', amount_cents: c.interest_cents, kind: 'tarjeta', editable: false });
  for (const i of investments) if (i.value_home_cents > 0) { assets.push({ key: `inv:${i.id}`, name: i.name, emoji: i.emoji, amount_cents: i.value_home_cents, kind: 'inversion', editable: false }); detail.inversiones += i.value_home_cents; }
  for (const i of items) {
    if (!i.is_active || i.amount_cents <= 0) continue;
    const line: NetWorthLine = { key: `item:${i.id}`, id: i.id, name: i.name, emoji: i.emoji, amount_cents: i.amount_cents, kind: 'manual', editable: true, type: i.type, note: i.note };
    if (i.side === 'activo') { assets.push(line); detail.manuales_activo += i.amount_cents; } else { liabilities.push(line); detail.manuales_pasivo += i.amount_cents; }
  }
  const assets_cents = assets.reduce((s, l) => s + l.amount_cents, 0);
  const liabilities_cents = liabilities.reduce((s, l) => s + l.amount_cents, 0);
  assets.sort((a, b) => b.amount_cents - a.amount_cents); liabilities.sort((a, b) => b.amount_cents - a.amount_cents);
  for (const l of [...assets, ...liabilities]) { const o = NW_ORIGIN[l.kind]; l.href = l.kind === 'manual' ? undefined : o.href; l.origin = o.label; }
  return { assets, liabilities, assets_cents, liabilities_cents, net_cents: assets_cents - liabilities_cents, detail };
}

/** Forecast lineal de 3 meses con la tendencia de los últimos snapshots (hasta 6) */
export function forecastPatrimonio(hist: { month: string; assets_cents: number; liabilities_cents: number; net_cents: number }[], months = 3): { month: string; assets_cents: number; liabilities_cents: number; net_cents: number }[] {
  if (!hist.length) return [];
  const last = hist[hist.length - 1];
  const base = hist.slice(-6);
  const slope = (k: 'assets_cents' | 'liabilities_cents') => (base.length < 2 ? 0 : Math.round((base[base.length - 1][k] - base[0][k]) / (base.length - 1)));
  const dA = slope('assets_cents'), dL = slope('liabilities_cents');
  const out = [] as { month: string; assets_cents: number; liabilities_cents: number; net_cents: number }[];
  for (let i = 1; i <= months; i++) {
    const sol = (c: number) => Math.round(c / 100) * 100; // en soles enteros
    const a = Math.max(0, sol(last.assets_cents + dA * i)); const l = Math.max(0, sol(last.liabilities_cents + dL * i));
    out.push({ month: addMonths(last.month, i), assets_cents: a, liabilities_cents: l, net_cents: a - l });
  }
  return out;
}

export async function patrimonio(db: Db, user: UserRow, now = new Date()): Promise<Patrimonio> {
  const info = monthInfo(now, user.timezone);
  const [accounts, goals, items, snaps, loans, cards, nextCycle, inv] = await Promise.all([listAccounts(db, user.id), listGoals(db, user.id), listNetWorthItems(db, user.id), listSnapshots(db, user.id), listLoans(db, user.id, { status: 'activo' }), cardsView(db, user, now).catch(() => []), cardsNextCycle(db, user, now).catch(() => []), portafolio(db, user, now)]);
  const committed = new Map(cards.map((c) => [c.account.id, c.installments.reduce((s, i) => s + Math.max(0, i.installments - i.paid_n) * i.cuota_cents, 0)]));
  // el interés estimado entra recién cuando ya pasó la fecha de pago y quedó saldo (antes todavía puedes pagar todo sin intereses)
  const hoy = todayYmd(now, user.timezone);
  const vencidas = new Set(cards.filter((c) => c.closed && c.closed.pending_cents > 0 && c.closed.pay_date < hoy).map((c) => c.account.id));
  const cur = calcularPatrimonio(accounts, goals, items, loans, committed, nextCycle.filter((c) => vencidas.has(c.account_id)).map((c) => ({ account_id: c.account_id, name: c.name, interest_cents: c.interest_cents })), inv.items);
  // snapshot del mes: se crea si no existe y se refresca mientras el mes corre
  const snap: NetWorthSnapshot = { month: info.month, assets_cents: cur.assets_cents, liabilities_cents: cur.liabilities_cents, net_cents: cur.net_cents, detail: cur.detail };
  const existing = snaps.find((s) => s.month === info.month);
  if (!existing || existing.net_cents !== snap.net_cents || existing.assets_cents !== snap.assets_cents || existing.liabilities_cents !== snap.liabilities_cents) await upsertSnapshot(db, user.id, snap);
  const hist = [...snaps.filter((s) => s.month !== info.month), snap].sort((a, b) => (a.month < b.month ? -1 : 1)).slice(-12);
  const fc = forecastPatrimonio(hist);
  const prev = hist.length > 1 ? hist[hist.length - 2] : null;
  const trend = hist.length > 1 ? Math.round((hist[hist.length - 1].net_cents - hist[0].net_cents) / (hist.length - 1)) : 0;
  const L = (c: number) => `S/. ${Math.round(Math.abs(c) / 100).toLocaleString('en-US')}`;
  const tip = hist.length < 2
    ? (cur.liabilities_cents > 0 ? `Tus deudas son el ${Math.round((cur.liabilities_cents / Math.max(1, cur.assets_cents)) * 100)} % de tus activos. La evolución aparece desde el segundo mes.` : 'Por ahora tu patrimonio son tus cuentas. Agrega bienes o inversiones y el neto se completa; la curva aparece desde el segundo mes.')
    : trend >= 0 ? `A este ritmo (+${L(trend)} al mes) llegas a ${L(fc[fc.length - 1]?.net_cents ?? cur.net_cents)} en ${monthLabel(fc[fc.length - 1]?.month ?? info.month)}.` : `Tu neto baja ${L(trend)} al mes. Lo que más pesa: ${cur.liabilities[0] ? `${cur.liabilities[0].name} (${L(cur.liabilities[0].amount_cents)})` : 'el gasto por encima del ingreso'}.`;
  return {
    month: info.month, month_label: monthLabel(info.month),
    assets_cents: cur.assets_cents, liabilities_cents: cur.liabilities_cents, net_cents: cur.net_cents, assets: cur.assets, liabilities: cur.liabilities,
    series: [...hist.map((h) => ({ month: h.month, label: monthLabel(h.month).slice(0, 3), assets_cents: h.assets_cents, liabilities_cents: h.liabilities_cents, net_cents: h.net_cents, forecast: false })), ...fc.map((h) => ({ ...h, label: monthLabel(h.month).slice(0, 3), forecast: true }))],
    delta_cents: prev ? cur.net_cents - prev.net_cents : null, monthly_trend_cents: trend, tip
  };
}
