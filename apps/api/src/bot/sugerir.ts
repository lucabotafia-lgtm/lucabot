// Sugerencia de categoría para un pago a una persona: no se pone sola, se propone según lo que ya le pagaste antes.
// La persona se reconoce por su nombre y los 3 últimos números de su celular (el voucher de Yape los muestra): dos "Melissa Car" no se mezclan.
import type { CategoryIndex, Category, Db, TxRow } from '@lucabot/core';

/** `nombre` = lo que compró esa vez ("Pasaje"), si lo dijo */
export interface Sugerencia { cat: Category; nombre: string | null }

export async function sugerirPorPersona(db: Db, userId: string, row: Pick<TxRow, 'id' | 'payee' | 'payee_person' | 'payee_phone' | 'amount_home_cents'>, idx: CategoryIndex): Promise<Sugerencia | null> {
  if (!row.payee || !row.payee_person) return null;
  const { rows } = await db.query<{ category_id: string; merchant: string | null; payee_phone: string | null; cents: string }>(
    `select category_id, merchant, payee_phone, amount_home_cents::text as cents from transactions
      where user_id = $1 and id <> $2 and type = 'gasto' and status = 'confirmada' and category_id is not null and lower(payee) = lower($3)
        and (payee_phone is null or $4::text is null or payee_phone = $4) order by occurred_at desc limit 200`, [userId, row.id, row.payee, row.payee_phone]);
  const previos = rows.map((r) => ({ cat: idx.get(r.category_id), nombre: r.merchant, cel: r.payee_phone, cents: Number(r.cents) })).filter((x): x is typeof x & { cat: Category } => !!x.cat && !idx.isHidden(x.cat));
  const seguros = row.payee_phone ? previos.filter((x) => x.cel === row.payee_phone) : [];
  const base = seguros.length ? seguros : previos;
  if (!base.length) return null;
  // si le pagó por cosas distintas, gana la de monto más parecido; si empatan, la más reciente (ya vienen en ese orden)
  const lejos = (c: number) => Math.abs(Math.log(Math.max(c, 1) / Math.max(Number(row.amount_home_cents), 1)));
  const { cat, nombre } = base.reduce((a, b) => (lejos(b.cents) < lejos(a.cents) - 0.01 ? b : a));
  return { cat, nombre };
}
