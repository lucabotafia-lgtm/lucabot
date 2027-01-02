// Módulo reportes · acceso a datos: agregados SQL para Reportes (por mes, categoría, medio, día de semana, hormiga),
// patrimonio (manuales + snapshots), Asesor IA (mensajes, decisiones, sugerencias) y diagnóstico.
// Regla: todo se agrupa en Postgres; nunca se traen miles de filas a memoria.
import { DEST_SQL } from './transactions.js';
import type { Db } from './pool.js';
import { many, one } from './pool.js';
import type { TxType } from '../types.js';

const COUNTED = `t.status in ('confirmada', 'por_clasificar')`;

export interface RepFilter { from: Date; to: Date; account?: string | null }

function baseWhere(userId: string, f: RepFilter, type: TxType | null, vals: unknown[]): string {
  vals.push(userId, f.from, f.to);
  const w = [`t.user_id = $1`, COUNTED, `t.occurred_at >= $2`, `t.occurred_at < $3`];
  if (type) { vals.push(type); w.push(`t.type = $${vals.length}`); }
  if (f.account) { vals.push(f.account); w.push(`(t.account_id = $${vals.length} or t.to_account_id = $${vals.length})`); }
  return w.join(' and ');
}

export interface MonthCatAgg { month: string; category_id: string | null; amount_cents: number; count: number }

/** Suma por mes local y categoría (hoja) de un tipo de movimiento. La jerarquía raíz/hija se arma arriba con CategoryIndex. */
export async function sumByMonthCategory(db: Db, userId: string, tz: string, f: RepFilter, type: 'gasto' | 'ingreso'): Promise<MonthCatAgg[]> {
  const vals: unknown[] = [];
  const where = baseWhere(userId, f, type, vals);
  vals.push(tz);
  return many<MonthCatAgg>(
    db,
    `select to_char(t.occurred_at at time zone $${vals.length}, 'YYYY-MM') as month, t.category_id, sum(t.amount_home_cents) as amount_cents, count(*)::int as count
     from transactions t where ${where} group by 1, 2 order by 1`,
    vals
  );
}

export interface MonthTransferAgg { month: string; account_id: string | null; to_account_id: string | null; passthrough: boolean; amount_cents: number; count: number }

export async function sumTransfersByMonth(db: Db, userId: string, tz: string, f: RepFilter): Promise<MonthTransferAgg[]> {
  const vals: unknown[] = [];
  const where = baseWhere(userId, f, 'transferencia', vals);
  vals.push(tz);
  return many<MonthTransferAgg>(
    db,
    `select to_char(t.occurred_at at time zone $${vals.length}, 'YYYY-MM') as month, t.account_id, ${DEST_SQL} as to_account_id, t.passthrough, sum(t.amount_home_cents) as amount_cents, count(*)::int as count
     from transactions t where ${where} group by 1, 2, 3, 4 order by 1`,
    vals
  );
}

export interface AccountAgg { account_id: string | null; amount_cents: number; count: number }

/** Gastos por cuenta de salida ("por dónde pagas") */
export async function sumExpenseByAccount(db: Db, userId: string, f: RepFilter): Promise<AccountAgg[]> {
  const vals: unknown[] = [];
  const where = baseWhere(userId, { ...f, account: null }, 'gasto', vals);
  return many<AccountAgg>(db, `select t.account_id, sum(t.amount_home_cents) as amount_cents, count(*)::int as count from transactions t where ${where} group by 1 order by 2 desc`, vals);
}

/** Cómo agrupar un gasto: por la tienda; si le pagó a una persona, por lo que compró */
const QUIEN = `case when t.payee_person then coalesce(t.merchant, t.payee) else coalesce(t.payee, t.merchant) end`;

export interface MerchantAgg { merchant: string; amount_cents: number; count: number }

/** Gasto por comercio ("Dónde se te va"): agrupa sin mayúsculas ni espacios de más, excluye salidas que no son gasto (`excludeCategoryIds`) */
export async function sumExpenseByMerchant(db: Db, userId: string, f: RepFilter, excludeCategoryIds: string[], limit = 10): Promise<MerchantAgg[]> {
  const vals: unknown[] = [];
  const where = baseWhere(userId, f, 'gasto', vals);
  vals.push(excludeCategoryIds); const ex = `$${vals.length}::uuid[]`;
  vals.push(limit);
  return many<MerchantAgg>(
    db,
    `select min(trim(${QUIEN})) as merchant, sum(t.amount_home_cents) as amount_cents, count(*)::int as count
     from transactions t where ${where} and trim(coalesce(${QUIEN}, '')) <> '' and not (coalesce(t.category_id, '00000000-0000-0000-0000-000000000000'::uuid) = any(${ex}))
     group by lower(trim(${QUIEN})) order by 2 desc limit $${vals.length}`,
    vals
  );
}

/** Pagos de préstamos que debo (cuotas devueltas) entre [from, to): "deuda pagada" del resumen anual */
export async function loanPaymentsBetween(db: Db, userId: string, from: Date, to: Date): Promise<{ total_cents: number; count: number; people: string[] }> {
  const r = await one<{ total_cents: number; count: number; people: string[] }>(
    db,
    `select coalesce(sum(p.amount_cents), 0) as total_cents, count(*)::int as count, coalesce(array_agg(distinct l.person), '{}') as people
     from loan_payments p join loans l on l.id = p.loan_id where l.user_id = $1 and l.direction = 'debo' and p.paid_at >= $2 and p.paid_at < $3`,
    [userId, from, to]
  );
  return r ?? { total_cents: 0, count: 0, people: [] };
}

/** Días con al menos un movimiento en [from, to] (Ymd), para la racha de registro y el mapa de 12 meses */
export async function registeredDaysBetween(db: Db, userId: string, tz: string, from: Date, to: Date): Promise<string[]> {
  const rows = await many<{ day: string }>(db, `select distinct to_char(occurred_at at time zone $2, 'YYYY-MM-DD') as day from transactions where user_id = $1 and occurred_at >= $3 and occurred_at < $4 order by 1`, [userId, tz, from, to]);
  return rows.map((r) => r.day);
}

/** Racha de registro: días seguidos con algún movimiento contando hacia atrás desde `today` (o desde ayer si hoy aún no hay nada) */
export function registroStreak(days: string[], today: string, addDay: (d: string, n: number) => string): number {
  const set = new Set(days);
  let d = set.has(today) ? today : addDay(today, -1);
  let n = 0;
  while (set.has(d)) { n++; d = addDay(d, -1); }
  return n;
}

export interface WeekdayAgg { dow: number; amount_cents: number; count: number; days: number }

/** Gasto por día de la semana (0 = domingo … 6 = sábado) con cuántos días distintos hubo gasto, para el promedio por día */
export async function sumExpenseByWeekday(db: Db, userId: string, tz: string, f: RepFilter): Promise<WeekdayAgg[]> {
  const vals: unknown[] = [];
  const where = baseWhere(userId, f, 'gasto', vals);
  vals.push(tz);
  const tzp = `$${vals.length}`;
  return many<WeekdayAgg>(
    db,
    `select extract(dow from (t.occurred_at at time zone ${tzp}))::int as dow, sum(t.amount_home_cents) as amount_cents, count(*)::int as count,
            count(distinct (t.occurred_at at time zone ${tzp})::date)::int as days
     from transactions t where ${where} group by 1 order by 1`,
    vals
  );
}

export interface HormigaGroup { category_id: string | null; merchant: string | null; amount_cents: number; count: number }
export interface HormigaBucket { bucket: string; amount_cents: number; count: number }

/** Gastos hormiga (≤ umbral) agrupados por categoría y comercio, y su serie por día | semana | mes */
export async function hormigaAggs(db: Db, userId: string, tz: string, f: RepFilter, thresholdCents: number, bucket: 'day' | 'week' | 'month'): Promise<{ groups: HormigaGroup[]; series: HormigaBucket[]; total_cents: number; count: number; all_expense_cents: number }> {
  const vals: unknown[] = [];
  const where = baseWhere(userId, f, 'gasto', vals);
  vals.push(thresholdCents);
  const thr = `$${vals.length}`;
  vals.push(tz);
  const tzp = `$${vals.length}`;
  const fmt = bucket === 'day' ? 'YYYY-MM-DD' : bucket === 'month' ? 'YYYY-MM' : 'IYYY-IW';
  const valsSinTz = vals.slice(0, -1); // las consultas sin cubo de tiempo no usan el parámetro de zona
  const [groups, series, tot] = await Promise.all([
    many<HormigaGroup>(db, `select t.category_id, ${QUIEN} as merchant, sum(t.amount_home_cents) as amount_cents, count(*)::int as count from transactions t where ${where} and t.amount_home_cents <= ${thr} group by 1, 2 order by 3 desc limit 60`, valsSinTz),
    many<HormigaBucket>(db, `select to_char(t.occurred_at at time zone ${tzp}, '${fmt}') as bucket, sum(t.amount_home_cents) as amount_cents, count(*)::int as count from transactions t where ${where} and t.amount_home_cents <= ${thr} group by 1 order by 1`, vals),
    one<{ total_cents: number; count: number; all_expense_cents: number }>(db, `select coalesce(sum(case when t.amount_home_cents <= ${thr} then t.amount_home_cents end), 0) as total_cents, count(*) filter (where t.amount_home_cents <= ${thr})::int as count, coalesce(sum(t.amount_home_cents), 0) as all_expense_cents from transactions t where ${where}`, valsSinTz)
  ]);
  return { groups, series, total_cents: tot?.total_cents ?? 0, count: tot?.count ?? 0, all_expense_cents: tot?.all_expense_cents ?? 0 };
}

export interface MonthTotals { month: string; income_cents: number; expense_cents: number; saving_cents: number }

/** Ingreso, gasto y ahorro (lo que entró a sus cuentas "para guardar" menos lo que salió) por mes (para 50/30/20 por mes y forecast del patrimonio). `nonIncomeIds` = categorías que entran pero no son ingreso. */
export async function monthTotals(db: Db, userId: string, tz: string, f: RepFilter, nonIncomeIds: string[]): Promise<MonthTotals[]> {
  const vals: unknown[] = [];
  const where = baseWhere(userId, f, null, vals);
  vals.push(tz); const tzp = `$${vals.length}`;
  vals.push(nonIncomeIds); const non = `$${vals.length}::uuid[]`;
  return many<MonthTotals>(
    db,
    `select to_char(t.occurred_at at time zone ${tzp}, 'YYYY-MM') as month,
            coalesce(sum(case when t.type = 'ingreso' and not (t.category_id = any(${non})) then t.amount_home_cents end), 0) as income_cents,
            coalesce(sum(case when t.type = 'gasto' then t.amount_home_cents end), 0) as expense_cents,
            coalesce(sum(case when t.type = 'transferencia' and not t.passthrough then t.amount_home_cents * (
                (case when (b.kind = 'guardar' and not b.is_cts) or (t.to_account_id is null and exists (select 1 from investment_moves im where im.tx_id = t.id and im.type = 'aporte')) then 1 else 0 end)
              - (case when (a.kind = 'guardar' and not a.is_cts) or exists (select 1 from investment_moves im where im.tx_id = t.id and im.type = 'retiro') then 1 else 0 end))
              when t.type = 'gasto' and a.kind = 'guardar' and not a.is_cts then -t.amount_home_cents end), 0)::bigint as saving_cents
     from transactions t left join accounts a on a.id = t.account_id left join accounts b on b.id = t.to_account_id
     where ${where} group by 1 order by 1`,
    vals
  );
}

export interface ExportRow { fecha: string; tipo: string; monto: number; cuenta: string | null; destino: string | null; categoria: string | null; subcategoria: string | null; descripcion: string | null; pagado_a: string | null; nota: string | null }

/** Filas para exportar a CSV (tope 20 000, de la más reciente a la más antigua) */
export async function exportRows(db: Db, userId: string, tz: string, f: RepFilter, type: TxType | null, limit = 20000): Promise<ExportRow[]> {
  const vals: unknown[] = [];
  const where = baseWhere(userId, f, type, vals);
  vals.push(tz); const tzp = `$${vals.length}`;
  vals.push(limit);
  return many<ExportRow>(
    db,
    `select to_char(t.occurred_at at time zone ${tzp}, 'YYYY-MM-DD HH24:MI') as fecha, t.type as tipo, t.amount_home_cents as monto,
            a.name as cuenta, b.name as destino, case when t.passthrough then 'Plata de paso' else coalesce(p.name, c.name) end as categoria, case when p.id is null then null else c.name end as subcategoria, t.merchant as descripcion, t.payee as pagado_a, t.note as nota
     from transactions t left join accounts a on a.id = t.account_id left join accounts b on b.id = t.to_account_id
     left join categories c on c.id = t.category_id left join categories p on p.id = c.parent_id
     where ${where} order by t.occurred_at desc limit $${vals.length}`,
    vals
  );
}

/** Promedio de gasto mensual de los últimos `months` meses completos (para el fondo de emergencia) */
export async function avgMonthlyExpense(db: Db, userId: string, tz: string, from: Date, to: Date): Promise<{ total_cents: number; months: number }> {
  const r = await one<{ total_cents: number; months: number }>(
    db,
    `select coalesce(sum(t.amount_home_cents), 0) as total_cents, count(distinct to_char(t.occurred_at at time zone $4, 'YYYY-MM'))::int as months
     from transactions t where t.user_id = $1 and t.type = 'gasto' and ${COUNTED} and t.occurred_at >= $2 and t.occurred_at < $3`,
    [userId, from, to, tz]
  );
  return r ?? { total_cents: 0, months: 0 };
}

// ---------- patrimonio: manuales ----------
export type NetWorthSide = 'activo' | 'pasivo';
export type NetWorthType = 'inmueble' | 'vehiculo' | 'inversion' | 'deposito' | 'otro_activo' | 'prestamo' | 'deuda' | 'otro_pasivo';
export interface NetWorthItem { id: string; user_id: string; side: NetWorthSide; type: NetWorthType; name: string; emoji: string; amount_cents: number; note: string | null; is_active: boolean; created_at: Date; updated_at: Date }
const NW_COLS = 'id, user_id, side, type, name, emoji, amount_cents, note, is_active, created_at, updated_at';

export async function listNetWorthItems(db: Db, userId: string): Promise<NetWorthItem[]> {
  return many<NetWorthItem>(db, `select ${NW_COLS} from net_worth_items where user_id = $1 and is_active order by side, amount_cents desc, created_at`, [userId]);
}
export interface NewNetWorthItem { side: NetWorthSide; type: NetWorthType; name: string; emoji?: string; amount_cents: number; note?: string | null }
export async function createNetWorthItem(db: Db, userId: string, i: NewNetWorthItem): Promise<NetWorthItem> {
  return (await one<NetWorthItem>(db, `insert into net_worth_items (user_id, side, type, name, emoji, amount_cents, note) values ($1,$2,$3,$4,$5,$6,$7) returning ${NW_COLS}`,
    [userId, i.side, i.type, i.name, i.emoji ?? (i.side === 'activo' ? '💎' : '📉'), i.amount_cents, i.note ?? null]))!;
}
export async function updateNetWorthItem(db: Db, userId: string, id: string, p: Partial<NewNetWorthItem> & { is_active?: boolean }): Promise<NetWorthItem | null> {
  const fields: string[] = []; const vals: unknown[] = [];
  for (const k of ['side', 'type', 'name', 'emoji', 'amount_cents', 'note', 'is_active'] as const) if (p[k] !== undefined) { vals.push(p[k]); fields.push(`${k} = $${vals.length}`); }
  if (!fields.length) return one<NetWorthItem>(db, `select ${NW_COLS} from net_worth_items where user_id = $1 and id = $2`, [userId, id]);
  fields.push('updated_at = now()');
  vals.push(userId, id);
  return one<NetWorthItem>(db, `update net_worth_items set ${fields.join(', ')} where user_id = $${vals.length - 1} and id = $${vals.length} returning ${NW_COLS}`, vals);
}
export async function deleteNetWorthItem(db: Db, userId: string, id: string): Promise<boolean> {
  const r = await db.query('delete from net_worth_items where user_id = $1 and id = $2', [userId, id]);
  return (r.rowCount ?? 0) > 0;
}

export interface NetWorthSnapshot { month: string; assets_cents: number; liabilities_cents: number; net_cents: number; detail: Record<string, number> }
export async function listSnapshots(db: Db, userId: string, limit = 24): Promise<NetWorthSnapshot[]> {
  const rows = await many<NetWorthSnapshot>(db, `select to_char(month, 'YYYY-MM') as month, assets_cents, liabilities_cents, net_cents, detail from net_worth_snapshots where user_id = $1 order by month desc limit $2`, [userId, limit]);
  return rows.reverse();
}
export async function upsertSnapshot(db: Db, userId: string, s: NetWorthSnapshot): Promise<void> {
  await db.query(
    `insert into net_worth_snapshots (user_id, month, assets_cents, liabilities_cents, net_cents, detail) values ($1, ($2 || '-01')::date, $3, $4, $5, $6)
     on conflict (user_id, month) do update set assets_cents = excluded.assets_cents, liabilities_cents = excluded.liabilities_cents, net_cents = excluded.net_cents, detail = excluded.detail, updated_at = now()`,
    [userId, s.month, s.assets_cents, s.liabilities_cents, s.net_cents, JSON.stringify(s.detail)]
  );
}

// ---------- asesor ----------
export interface AdvisorMessage { id: number; role: 'user' | 'assistant'; content: string; meta: Record<string, unknown> | null; created_at: Date }
export async function listAdvisorMessages(db: Db, userId: string, limit = 40): Promise<AdvisorMessage[]> {
  const rows = await many<AdvisorMessage>(db, `select id, role, content, meta, created_at from advisor_messages where user_id = $1 order by id desc limit $2`, [userId, limit]);
  return rows.reverse();
}
export async function addAdvisorMessage(db: Db, userId: string, role: 'user' | 'assistant', content: string, meta?: Record<string, unknown>): Promise<AdvisorMessage> {
  return (await one<AdvisorMessage>(db, `insert into advisor_messages (user_id, role, content, meta) values ($1,$2,$3,$4) returning id, role, content, meta, created_at`, [userId, role, content, meta ? JSON.stringify(meta) : null]))!;
}

export type DecisionStatus = 'esperando' | 'comprar' | 'esperar_meta' | 'descartada';
export interface AdvisorDecision { id: string; what: string; amount_cents: number; mode: 'contado' | 'cuotas'; installments: number | null; simulation: Record<string, unknown>; status: DecisionStatus; remind_at: Date | null; reminded_at: Date | null; decided_at: Date | null; created_at: Date }
const DEC_COLS = 'id, what, amount_cents, mode, installments, simulation, status, remind_at, reminded_at, decided_at, created_at';
export async function createDecision(db: Db, userId: string, d: { what: string; amount_cents: number; mode: 'contado' | 'cuotas'; installments?: number | null; simulation: unknown; remind_at: Date }): Promise<AdvisorDecision> {
  return (await one<AdvisorDecision>(db, `insert into advisor_decisions (user_id, what, amount_cents, mode, installments, simulation, remind_at) values ($1,$2,$3,$4,$5,$6,$7) returning ${DEC_COLS}`,
    [userId, d.what, d.amount_cents, d.mode, d.installments ?? null, JSON.stringify(d.simulation), d.remind_at]))!;
}
export async function listDecisions(db: Db, userId: string, limit = 20): Promise<AdvisorDecision[]> {
  return many<AdvisorDecision>(db, `select ${DEC_COLS} from advisor_decisions where user_id = $1 order by (status = 'esperando') desc, created_at desc limit $2`, [userId, limit]);
}
export async function findDecision(db: Db, userId: string, id: string): Promise<AdvisorDecision | null> {
  return one<AdvisorDecision>(db, `select ${DEC_COLS} from advisor_decisions where user_id = $1 and id = $2`, [userId, id]);
}
export async function setDecisionStatus(db: Db, userId: string, id: string, status: DecisionStatus): Promise<AdvisorDecision | null> {
  return one<AdvisorDecision>(db, `update advisor_decisions set status = $3, decided_at = case when $3 <> 'esperando' then now() else decided_at end where user_id = $1 and id = $2 returning ${DEC_COLS}`, [userId, id, status]);
}
/** Decisiones cuyo recordatorio ya venció y no se avisó (para el job de notificaciones) */
export async function dueDecisions(db: Db, now: Date): Promise<(AdvisorDecision & { user_id: string })[]> {
  return many<AdvisorDecision & { user_id: string }>(db, `select user_id, ${DEC_COLS} from advisor_decisions where status = 'esperando' and remind_at <= $1 and reminded_at is null order by remind_at limit 50`, [now]);
}
export async function markDecisionReminded(db: Db, id: string): Promise<void> {
  await db.query(`update advisor_decisions set reminded_at = now() where id = $1`, [id]);
}

export type SuggestionStatus = 'nueva' | 'vista' | 'aplicada' | 'descartada';
export interface AdvisorSuggestion { id: string; rule_key: string; period: string; title: string; body: string; how_calculated: string; status: SuggestionStatus; data: Record<string, unknown>; created_at: Date; updated_at: Date }
const SUG_COLS = 'id, rule_key, period, title, body, how_calculated, status, data, created_at, updated_at';
/** Inserta la sugerencia si no existe para ese periodo; si existe, refresca textos y datos sin tocar el estado */
export async function upsertSuggestion(db: Db, userId: string, s: { rule_key: string; period: string; title: string; body: string; how_calculated: string; data?: unknown }): Promise<void> {
  await db.query(
    `insert into advisor_suggestions (user_id, rule_key, period, title, body, how_calculated, data) values ($1,$2,$3,$4,$5,$6,$7)
     on conflict (user_id, rule_key, period) do update set title = excluded.title, body = excluded.body, how_calculated = excluded.how_calculated, data = excluded.data, updated_at = now()`,
    [userId, s.rule_key, s.period, s.title, s.body, s.how_calculated, JSON.stringify(s.data ?? {})]
  );
}
export async function listSuggestions(db: Db, userId: string, limit = 30): Promise<AdvisorSuggestion[]> {
  return many<AdvisorSuggestion>(db, `select ${SUG_COLS} from advisor_suggestions where user_id = $1 order by (status = 'nueva') desc, (status = 'vista') desc, created_at desc limit $2`, [userId, limit]);
}
export async function setSuggestionStatus(db: Db, userId: string, id: string, status: SuggestionStatus): Promise<AdvisorSuggestion | null> {
  return one<AdvisorSuggestion>(db, `update advisor_suggestions set status = $3, updated_at = now() where user_id = $1 and id = $2 returning ${SUG_COLS}`, [userId, id, status]);
}

// ---------- diagnóstico ----------
export interface DiagnosticRow { id: string; month: string; answers: Record<string, number>; scores: Record<string, number>; total: number; actions: { area: string; text: string }[]; created_at: Date }
const DIAG_COLS = `id, to_char(month, 'YYYY-MM') as month, answers, scores, total, actions, created_at`;
export async function saveDiagnostic(db: Db, userId: string, d: { month: string; answers: Record<string, number>; scores: Record<string, number>; total: number; actions: { area: string; text: string }[] }): Promise<DiagnosticRow> {
  return (await one<DiagnosticRow>(db, `insert into diagnostics (user_id, month, answers, scores, total, actions) values ($1, ($2 || '-01')::date, $3, $4, $5, $6) returning ${DIAG_COLS}`,
    [userId, d.month, JSON.stringify(d.answers), JSON.stringify(d.scores), d.total, JSON.stringify(d.actions)]))!;
}
export async function listDiagnostics(db: Db, userId: string, limit = 12): Promise<DiagnosticRow[]> {
  return many<DiagnosticRow>(db, `select ${DIAG_COLS} from diagnostics where user_id = $1 order by created_at desc limit $2`, [userId, limit]);
}
