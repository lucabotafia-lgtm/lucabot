// Sugerencia de categoría para un pago a una persona: no se pone sola, se propone según lo que ya le pagaste antes.
// La persona se reconoce por su nombre y los 3 últimos números de su celular (el voucher de Yape los muestra): dos "Melissa Car" no se mezclan.
import type { CategoryIndex, Category, Db, TxRow } from '@lucabot/core';
import { norm } from './rules-parser.js';

/** "Pago a Melissa Car (…706) · Op. 123" → { nombre, cel } */
export function personaDeNota(note: string | null | undefined): { nombre: string; cel: string | null } | null {
  const m = (note ?? '').match(/(?:^|· )Pago a ([^·(]+?)(?: \(…(\d{3})\))?(?= ·|$)/);
  return m ? { nombre: m[1].trim(), cel: m[2] ?? null } : null;
}

/** `nombre` = cómo se llamó ese gasto ("Pasaje"), si no era solo el nombre de la persona */
export interface Sugerencia { cat: Category; nombre: string | null }

export async function sugerirPorPersona(db: Db, userId: string, row: Pick<TxRow, 'id' | 'note' | 'amount_home_cents'>, idx: CategoryIndex): Promise<Sugerencia | null> {
  const p = personaDeNota(row.note);
  if (!p) return null;
  const { rows } = await db.query<{ category_id: string; note: string | null; merchant: string | null; cents: string }>(
    `select category_id, note, merchant, amount_home_cents::text as cents from transactions
      where user_id = $1 and id <> $2 and type = 'gasto' and status = 'confirmada' and category_id is not null
        and (note ilike '%Pago a %' or lower(merchant) = lower($3)) order by occurred_at desc limit 400`, [userId, row.id, p.nombre]);
  const previos = rows.map((r) => {
    const q = personaDeNota(r.note) ?? (r.merchant ? { nombre: r.merchant, cel: null } : null);
    const cat = idx.get(r.category_id);
    return q && cat && !idx.isHidden(cat) && norm(q.nombre) === norm(p.nombre) ? { cat, nombre: r.merchant && norm(r.merchant) !== norm(p.nombre) ? r.merchant : null, cel: q.cel, cents: Number(r.cents) } : null;
  }).filter((x): x is NonNullable<typeof x> => !!x && !(x.cel && p.cel && x.cel !== p.cel));
  const seguros = p.cel ? previos.filter((x) => x.cel === p.cel) : [];
  const base = seguros.length ? seguros : previos;
  if (!base.length) return null;
  // si le pagó por cosas distintas, gana la de monto más parecido; si empatan, la más reciente (ya vienen en ese orden)
  const lejos = (c: number) => Math.abs(Math.log(Math.max(c, 1) / Math.max(Number(row.amount_home_cents), 1)));
  const { cat, nombre } = base.reduce((a, b) => (lejos(b.cents) < lejos(a.cents) - 0.01 ? b : a));
  return { cat, nombre };
}
