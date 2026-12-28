// Inversiones: valor de hoy, ganancia y rendimiento mes a mes a partir de tres hechos: aportes, retiros y "hoy vale X".
// El rendimiento de un mes aparece cuando actualizas el valor: LucaBot no consulta precios de mercado.
import type { Db } from '../db/pool.js';
import { many, one, withTransaction } from '../db/pool.js';
import { createTx } from '../db/transactions.js';
import { addDays, addMonths, monthLabel, monthLastDay, monthOf, todayYmd, type Ymd } from '../dates.js';
import { patrimonioFx } from './patrimonio.js';
import type { UserRow } from '../types.js';

export type InvestmentKind = 'fondo' | 'accion' | 'cripto' | 'deposito' | 'otro';
export const INVESTMENT_KINDS: Record<InvestmentKind, { emoji: string; label: string }> = {
  fondo: { emoji: '🏦', label: 'Fondo mutuo' }, accion: { emoji: '📊', label: 'Acciones o ETF' }, cripto: { emoji: '🪙', label: 'Cripto' },
  deposito: { emoji: '🔒', label: 'Depósito a plazo' }, otro: { emoji: '📈', label: 'Otra inversión' }
};
export type InvestmentMoveType = 'aporte' | 'retiro' | 'valor';
export interface InvestmentMove { id: string; investment_id: string; type: InvestmentMoveType; amount_cents: number; date: Ymd; tx_id: string | null; account_name: string | null }
export interface InvestmentRow { id: string; user_id: string; name: string; kind: InvestmentKind; currency: string; note: string | null; monthly_cents: number | null; monthly_day: number | null; is_active: boolean; created_at: Date }
export interface InvestmentMonth { month: string; label: string; value_cents: number; contributed_cents: number; net_flow_cents: number; gain_cents: number; pct: number | null }
export interface InvestmentCalc { value_cents: number; contributed_cents: number; withdrawn_cents: number; gain_cents: number; gain_pct: number | null; month_gain_cents: number; month_pct: number | null; value_date: Ymd | null; months: InvestmentMonth[] }
export interface InvestmentView extends InvestmentRow, InvestmentCalc { emoji: string; kind_label: string; value_home_cents: number; gain_home_cents: number; moves: InvestmentMove[]; stale_days: number | null }
export interface Portafolio {
  value_cents: number; contributed_cents: number; gain_cents: number; gain_pct: number | null; month_gain_cents: number; month_pct: number | null; month_label: string;
  items: InvestmentView[]; closed: InvestmentView[]; months: InvestmentMonth[];
}

const pct = (gain: number, base: number) => (base > 0 ? Math.round((gain / base) * 1000) / 10 : null);

/** Cálculo puro. `moves` en orden (fecha y, el mismo día, orden de registro). */
export function calcInvestment(moves: Pick<InvestmentMove, 'type' | 'amount_cents' | 'date'>[], today: Ymd, maxMonths = 12): InvestmentCalc {
  const ms = moves.filter((m) => m.date <= today);
  const at = (d: Ymd) => {
    let value = 0, inn = 0, out = 0;
    for (const m of ms) {
      if (m.date > d) break;
      if (m.type === 'aporte') { value += m.amount_cents; inn += m.amount_cents; } else if (m.type === 'retiro') { value = Math.max(0, value - m.amount_cents); out += m.amount_cents; } else value = m.amount_cents;
    }
    return { value, inn, out };
  };
  const now = at(today);
  const months: InvestmentMonth[] = [];
  if (ms.length) {
    const cur = monthOf(today);
    for (let m = monthOf(ms[0].date); m <= cur; m = addMonths(m, 1)) {
      const a = at(addDays(`${m}-01`, -1)); const b = at(m === cur ? today : monthLastDay(m));
      const inn = b.inn - a.inn, out = b.out - a.out;
      const gain = b.value - a.value - inn + out;
      months.push({ month: m, label: monthLabel(m).slice(0, 3), value_cents: b.value, contributed_cents: b.inn - b.out, net_flow_cents: inn - out, gain_cents: gain, pct: pct(gain, a.value + inn) });
    }
  }
  const gain = now.value + now.out - now.inn;
  const last = months[months.length - 1];
  const val = [...ms].reverse().find((m) => m.type === 'valor') ?? ms[0] ?? null;
  return { value_cents: now.value, contributed_cents: now.inn, withdrawn_cents: now.out, gain_cents: gain, gain_pct: pct(gain, now.inn), month_gain_cents: last?.gain_cents ?? 0, month_pct: last?.pct ?? null, value_date: val?.date ?? null, months: months.slice(-maxMonths) };
}

const COLS = 'id, user_id, name, kind, currency, note, monthly_cents, monthly_day, is_active, created_at';
export async function listInvestments(db: Db, userId: string, includeInactive = false): Promise<InvestmentRow[]> {
  return many<InvestmentRow>(db, `select ${COLS} from investments where user_id = $1 ${includeInactive ? '' : 'and is_active'} order by created_at`, [userId]);
}
export async function findInvestment(db: Db, userId: string, id: string): Promise<InvestmentRow | null> {
  return one<InvestmentRow>(db, `select ${COLS} from investments where user_id = $1 and id = $2`, [userId, id]);
}
/** Si el aporte salió de una cuenta, manda el movimiento: corregir su monto o su fecha en Transacciones corrige la inversión */
async function listMoves(db: Db, userId: string, tz: string): Promise<InvestmentMove[]> {
  return many<InvestmentMove>(db,
    `select m.id, m.investment_id, m.type, case when t.id is null then m.amount_cents when t.currency = i.currency then t.amount_cents else m.amount_cents end as amount_cents,
            to_char(case when t.id is null then m.move_date else (t.occurred_at at time zone $2)::date end, 'YYYY-MM-DD') as date, m.tx_id, coalesce(a.name, b.name) as account_name
     from investment_moves m join investments i on i.id = m.investment_id left join transactions t on t.id = m.tx_id left join accounts a on a.id = t.account_id left join accounts b on b.id = t.to_account_id
     where m.user_id = $1 order by 5, m.created_at`, [userId, tz]);
}

const toHome = (cents: number, currency: string) => (currency === 'USD' ? Math.round(cents * patrimonioFx()) : cents);
const daysBetween = (a: Ymd, b: Ymd) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);

export async function portafolio(db: Db, user: Pick<UserRow, 'id' | 'timezone'>, now = new Date()): Promise<Portafolio> {
  const today = todayYmd(now, user.timezone);
  const [rows, moves] = await Promise.all([listInvestments(db, user.id, true), listMoves(db, user.id, user.timezone)]);
  const views = rows.map((r): InvestmentView => {
    const mine = moves.filter((m) => m.investment_id === r.id);
    const c = calcInvestment(mine, today);
    const k = INVESTMENT_KINDS[r.kind];
    return { ...r, ...c, emoji: k.emoji, kind_label: k.label, value_home_cents: toHome(c.value_cents, r.currency), gain_home_cents: toHome(c.gain_cents, r.currency), moves: [...mine].reverse(), stale_days: c.value_date ? daysBetween(c.value_date, today) : null };
  });
  const items = views.filter((v) => v.is_active).sort((a, b) => b.value_home_cents - a.value_home_cents);
  const sum = (f: (v: InvestmentView) => number) => items.reduce((s, v) => s + toHome(f(v), v.currency), 0);
  const cur = monthOf(today);
  const first = items.map((v) => v.months[0]?.month).filter(Boolean).sort()[0] ?? cur;
  const months: InvestmentMonth[] = [];
  for (let m = first, prev = 0; m <= cur; m = addMonths(m, 1)) {
    const xs = items.map((v) => ({ cur: v.currency, x: v.months.find((y) => y.month === m) })).filter((y) => y.x);
    const s = (k: 'value_cents' | 'contributed_cents' | 'net_flow_cents' | 'gain_cents') => xs.reduce((t, y) => t + toHome(y.x![k], y.cur), 0);
    const value = s('value_cents'), flow = s('net_flow_cents'), gain = s('gain_cents');
    const base = months.length ? prev + Math.max(0, flow) : value - gain; // en el primer mes visible la base es lo que valía antes de ganar
    months.push({ month: m, label: monthLabel(m).slice(0, 3), value_cents: value, contributed_cents: s('contributed_cents'), net_flow_cents: flow, gain_cents: gain, pct: pct(gain, base) });
    prev = value;
  }
  const inn = sum((v) => v.contributed_cents), gain = sum((v) => v.gain_cents), last = months[months.length - 1];
  return { value_cents: sum((v) => v.value_cents), contributed_cents: inn, gain_cents: gain, gain_pct: pct(gain, inn), month_gain_cents: last?.gain_cents ?? 0, month_pct: last?.pct ?? null, month_label: monthLabel(cur), items, closed: views.filter((v) => !v.is_active), months };
}

export interface NewInvestment { name: string; kind?: InvestmentKind; currency?: string; note?: string | null; invested_cents: number; value_cents?: number | null; date?: Ymd; monthly_cents?: number | null; monthly_day?: number | null; account_id?: string | null }
export interface NewInvestmentMove { type: InvestmentMoveType; amount_cents: number; date?: Ymd; account_id?: string | null; source?: 'web' | 'whatsapp_texto' }

export class InvestmentError extends Error {}

async function insertMove(db: Db, user: Pick<UserRow, 'id' | 'timezone'>, inv: InvestmentRow, m: NewInvestmentMove, now: Date): Promise<string> {
  const today = todayYmd(now, user.timezone);
  const date = m.date ?? today;
  if (date > today) throw new InvestmentError('La fecha no puede ser futura.');
  let tx_id: string | null = null;
  if (m.account_id && m.type !== 'valor') {
    const tx = await createTx(db, user.id, {
      type: 'transferencia', amount_cents: m.amount_cents, currency: inv.currency, fx_rate: inv.currency === 'USD' ? patrimonioFx() : null,
      account_id: m.type === 'aporte' ? m.account_id : null, to_account_id: m.type === 'retiro' ? m.account_id : null,
      merchant: m.type === 'aporte' ? `Inversión: ${inv.name}` : `Retiro de ${inv.name}`, note: 'Inversión', status: 'confirmada', source: m.source ?? 'web', occurred_at: date === today ? now : new Date(`${date}T17:00:00Z`)
    });
    tx_id = tx.id;
  }
  return (await one<{ id: string }>(db, `insert into investment_moves (user_id, investment_id, type, amount_cents, move_date, tx_id) values ($1,$2,$3,$4,$5,$6) returning id`, [user.id, inv.id, m.type, m.amount_cents, date, tx_id]))!.id;
}

export async function createInvestment(user: Pick<UserRow, 'id' | 'timezone'>, n: NewInvestment, now = new Date(), source: 'web' | 'whatsapp_texto' = 'web'): Promise<InvestmentRow> {
  return withTransaction(async (db) => {
    const inv = (await one<InvestmentRow>(db, `insert into investments (user_id, name, kind, currency, note, monthly_cents, monthly_day) values ($1,$2,$3,$4,$5,$6,$7) returning ${COLS}`,
      [user.id, n.name, n.kind ?? 'otro', n.currency ?? 'PEN', n.note ?? null, n.monthly_cents ?? null, n.monthly_cents ? n.monthly_day ?? 2 : null]))!;
    await insertMove(db, user, inv, { type: 'aporte', amount_cents: n.invested_cents, date: n.date, account_id: n.account_id, source }, now);
    if (n.value_cents != null && n.value_cents !== n.invested_cents) await insertMove(db, user, inv, { type: 'valor', amount_cents: n.value_cents }, now);
    return inv;
  });
}
export async function addInvestmentMove(db: Db, user: Pick<UserRow, 'id' | 'timezone'>, inv: InvestmentRow, m: NewInvestmentMove, now = new Date()): Promise<string> {
  if (m.type === 'retiro') {
    const v = (await portafolio(db, user, now)).items.find((x) => x.id === inv.id)?.value_cents ?? 0;
    if (m.amount_cents > v) throw new InvestmentError('No puedes retirar más de lo que vale. Si subió de valor, actualízalo primero.');
  }
  return withTransaction((t) => insertMove(t, user, inv, m, now));
}
export async function updateInvestment(db: Db, userId: string, id: string, p: Partial<Pick<InvestmentRow, 'name' | 'kind' | 'note' | 'monthly_cents' | 'monthly_day' | 'is_active'>>): Promise<InvestmentRow | null> {
  const f: string[] = []; const v: unknown[] = [];
  for (const k of ['name', 'kind', 'note', 'monthly_cents', 'monthly_day', 'is_active'] as const) if (p[k] !== undefined) { v.push(p[k]); f.push(`${k} = $${v.length}`); }
  if (!f.length) return findInvestment(db, userId, id);
  v.push(userId, id);
  return one<InvestmentRow>(db, `update investments set ${f.join(', ')}, updated_at = now() where user_id = $${v.length - 1} and id = $${v.length} returning ${COLS}`, v);
}
/** Borra un aporte, retiro o valor. Si movió una cuenta, también borra ese movimiento y la plata vuelve a su sitio. */
export async function deleteInvestmentMove(userId: string, investmentId: string, moveId: string): Promise<boolean> {
  return withTransaction(async (db) => {
    const m = await one<{ tx_id: string | null }>(db, 'delete from investment_moves where user_id = $1 and investment_id = $2 and id = $3 returning tx_id', [userId, investmentId, moveId]);
    if (m?.tx_id) await db.query('delete from transactions where user_id = $1 and id = $2', [userId, m.tx_id]);
    return !!m;
  });
}
/** "Fue un error": borra la inversión y los movimientos que hizo en tus cuentas. Para una que ya cerraste se usa is_active = false. */
export async function deleteInvestment(userId: string, id: string): Promise<boolean> {
  return withTransaction(async (db) => {
    const txs = await many<{ tx_id: string }>(db, 'select tx_id from investment_moves where user_id = $1 and investment_id = $2 and tx_id is not null', [userId, id]);
    const r = await db.query('delete from investments where user_id = $1 and id = $2', [userId, id]);
    if (txs.length) await db.query('delete from transactions where user_id = $1 and id = any($2::uuid[])', [userId, txs.map((t) => t.tx_id)]);
    return (r.rowCount ?? 0) > 0;
  });
}

/** Tipo de inversión por el nombre que escribió la persona. null = no parece una inversión. */
export function guessInvestmentKind(name: string): InvestmentKind | null {
  const n = name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  if (/fondo de emergencia/.test(n)) return null;
  return /\bfondo/.test(n) ? 'fondo' : /accion|bolsa|\betf|s&p|sp500/.test(n) ? 'accion' : /cripto|bitcoin|\bbtc\b|ethereum|\beth\b/.test(n) ? 'cripto' : /plazo fijo|deposito/.test(n) ? 'deposito' : /inversion|\bafp\b/.test(n) ? 'otro' : null;
}
