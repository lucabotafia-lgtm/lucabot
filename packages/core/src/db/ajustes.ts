// Ajustes de saldo: el usuario dice cuánto tiene de verdad y la diferencia queda anotada aparte. Nunca es gasto, ingreso ni transferencia.
import type { Db } from './pool.js';
import { many, one } from './pool.js';
import { findAccount, updateAccount } from './accounts.js';
import { createTx } from './transactions.js';

export interface BalanceAdjustment { id: string; account_id: string; account_name: string; currency: string; is_credit: boolean; before_cents: number; after_cents: number; diff_cents: number; explained_cents: number; pending_cents: number; created_at: string; explained_at: string | null; removed_at: string | null }
const SEL = `select b.id, b.account_id, a.name as account_name, a.currency, (a.type = 'credito') as is_credit, b.before_cents::float8 as before_cents, b.after_cents::float8 as after_cents, b.diff_cents::float8 as diff_cents,
  b.explained_cents::float8 as explained_cents, (case when b.removed_at is null then b.diff_cents - b.explained_cents else 0 end)::float8 as pending_cents, b.created_at, b.explained_at, b.removed_at from balance_adjustments b join accounts a on a.id = b.account_id`;
const fila = (r: BalanceAdjustment): BalanceAdjustment => ({ ...r, created_at: new Date(r.created_at).toISOString(), explained_at: r.explained_at && new Date(r.explained_at).toISOString(), removed_at: r.removed_at && new Date(r.removed_at).toISOString() });

/** Diferencia que quedaría si el saldo de hoy fuera `target` (la cuenta ligada usa el saldo de su madre) */
export async function diferenciaSaldo(db: Db, userId: string, accountId: string, target: number): Promise<{ account_id: string; before_cents: number; diff_cents: number; primera: boolean } | null> {
  const cur = await findAccount(db, userId, accountId); if (!cur) return null;
  const id = cur.linked_to ?? cur.id;
  const usada = await one<{ n: number }>(db, `select ((select count(*) from balance_adjustments where account_id = $1) + (select count(*) from transactions where user_id = $2 and (account_id = $1 or to_account_id = $1)))::int as n from accounts where id = $1`, [id, userId]);
  return { account_id: id, before_cents: cur.balance_cents, diff_cents: target - cur.balance_cents, primera: cur.balance_cents === 0 && !usada?.n };
}

/** Deja el saldo de hoy en `target` y anota la diferencia. La primera vez que se pone saldo a una cuenta vacía es su saldo inicial: no se anota. */
export async function ajustarSaldo(db: Db, userId: string, accountId: string, target: number): Promise<BalanceAdjustment | null> {
  const d = await diferenciaSaldo(db, userId, accountId, target);
  if (!d || d.diff_cents === 0) return null;
  const acc = (await findAccount(db, userId, d.account_id))!;
  await updateAccount(db, userId, acc.id, { opening_balance_cents: acc.opening_balance_cents + d.diff_cents });
  if (d.primera) return null;
  const r = await one<{ id: string }>(db, `insert into balance_adjustments (user_id, account_id, before_cents, after_cents, diff_cents) values ($1,$2,$3,$4,$5) returning id`, [userId, acc.id, d.before_cents, target, d.diff_cents]);
  return findAjuste(db, userId, r!.id);
}

export async function findAjuste(db: Db, userId: string, id: string): Promise<BalanceAdjustment | null> {
  const r = await one<BalanceAdjustment>(db, `${SEL} where b.user_id = $1 and b.id = $2`, [userId, id]); return r ? fila(r) : null;
}
export async function listAjustes(db: Db, userId: string, f: { account_id?: string; from?: Date; to?: Date } = {}): Promise<BalanceAdjustment[]> {
  return (await many<BalanceAdjustment>(db, `${SEL} where b.user_id = $1 and ($2::uuid is null or b.account_id = $2) and ($3::timestamptz is null or b.created_at >= $3) and ($4::timestamptz is null or b.created_at < $4) order by b.created_at desc limit 200`, [userId, f.account_id ?? null, f.from ?? null, f.to ?? null])).map(fila);
}

/** "Ya sé qué fue": crea el movimiento que faltaba y lo descuenta del ajuste. El saldo de hoy no cambia. */
export async function explicarAjuste(db: Db, userId: string, a: BalanceAdjustment, b: { amount_cents: number; merchant: string | null; category_id: string | null; occurred_at?: Date }): Promise<{ tx_id: string; ajuste: BalanceAdjustment }> {
  const sale = a.pending_cents < 0; const efecto = sale ? -b.amount_cents : b.amount_cents;
  const acc = (await findAccount(db, userId, a.account_id))!;
  const tx = await createTx(db, userId, { type: sale ? 'gasto' : 'ingreso', amount_cents: b.amount_cents, currency: acc.currency, account_id: acc.id, category_id: b.category_id, merchant: b.merchant, source: 'web', occurred_at: b.occurred_at ?? new Date(new Date(a.created_at).getTime() - 60_000), status: sale && !b.category_id ? 'por_clasificar' : 'confirmada' });
  await updateAccount(db, userId, acc.id, { opening_balance_cents: acc.opening_balance_cents - efecto });
  await sumarExplicado(db, userId, { [a.id]: efecto }, 1);
  return { tx_id: tx.id, ajuste: (await findAjuste(db, userId, a.id))! };
}

/** Quita un ajuste: el saldo vuelve en lo que aún no estaba explicado. Queda en el historial como quitado. */
export async function borrarAjuste(db: Db, userId: string, a: BalanceAdjustment): Promise<void> {
  const acc = (await findAccount(db, userId, a.account_id))!;
  await updateAccount(db, userId, acc.id, { opening_balance_cents: acc.opening_balance_cents - a.pending_cents });
  await db.query('update balance_adjustments set removed_at = now() where id = $1 and user_id = $2', [a.id, userId]);
}

export async function sumarExplicado(db: Db, userId: string, m: Record<string, number>, signo: 1 | -1): Promise<void> {
  for (const [id, c] of Object.entries(m)) await db.query('update balance_adjustments set explained_cents = explained_cents + $3, explained_at = case when explained_cents + $3 = diff_cents then now() end where id = $1 and user_id = $2', [id, userId, signo * c]);
}

const DIAS = 62; // un ajuste se explica con lo que faltaba anotar desde el ajuste anterior, y como mucho de los últimos dos meses
/** Al importar: lo que entró antes de cada ajuste pendiente (y después del anterior) explica esa diferencia. Devuelve cuánto explicó de cada uno, para poder deshacerlo. */
export async function explicarConLote(db: Db, userId: string, batchId: string): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const a of (await listAjustes(db, userId)).filter((x) => x.pending_cents !== 0)) {
    const prev = await one<{ t: Date }>(db, 'select max(created_at) as t from balance_adjustments where account_id = $1 and created_at < $2 and removed_at is null', [a.account_id, a.created_at]);
    const hasta = new Date(a.created_at); const min = new Date(hasta.getTime() - DIAS * 86_400_000); let desde = prev?.t && new Date(prev.t) > min ? new Date(prev.t) : min;
    // una corrección de días que el historial ya cubría no explica la diferencia: ese saldo ya la traía
    const cub = await one<{ t: Date | null }>(db, `select least(max(t.occurred_at), (select created_at from accounts where id = $2)) as t from transactions t where t.user_id = $1 and (t.account_id = $2 or t.to_account_id = $2) and t.import_key is not null and t.import_batch_id is distinct from $3 having count(*) > 0`, [userId, a.account_id, batchId]);
    if (cub?.t && new Date(cub.t) > desde) desde = new Date(cub.t);
    const r = await one<{ e: number }>(db, `select coalesce(sum(case when t.to_account_id = x.id then 1 when t.type = 'ingreso' then 1 else -1 end * case when $6 = t.currency then t.amount_cents else t.amount_home_cents end), 0)::float8 as e
      from transactions t join accounts x on (x.id = $3 or x.linked_to = $3) and (x.id = t.account_id or x.id = t.to_account_id)
      where t.user_id = $1 and t.import_batch_id = $2 and t.occurred_at > $4 and t.occurred_at <= $5`, [userId, batchId, a.account_id, desde, hasta, a.currency]);
    if (r?.e) out[a.id] = r.e;
  }
  await sumarExplicado(db, userId, out, 1);
  return out;
}
