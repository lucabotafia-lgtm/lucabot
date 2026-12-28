// Modo de cuentas (Práctico / Detallado) y nombres de tarjeta aprendidos (migración 0048).
// La tarjeta de crédito nunca se mezcla con el débito, en ningún modo: es plata que todavía se debe.
import type { Db } from '../db/pool.js';
import type { Account } from '../types.js';
import { listAccounts, normalizeText } from '../db/accounts.js';

export type CuentasModo = 'practico' | 'detallado';
export interface CardLabel { id: string; label: string; label_norm: string; account_id: string }

export async function getCuentasModo(db: Db, userId: string): Promise<CuentasModo> {
  const r = await db.query<{ cuentas_modo: CuentasModo }>('select cuentas_modo from users where id = $1', [userId]);
  return r.rows[0]?.cuentas_modo ?? 'practico';
}
export async function setCuentasModo(db: Db, userId: string, modo: CuentasModo): Promise<void> {
  await db.query('update users set cuentas_modo = $2 where id = $1', [userId, modo]);
}

/** "BBVA  Compras ••8241" → "bbva compras": sin tildes, signos ni dígitos (Apple Pay muestra un número propio, no el de la tarjeta) */
export function normalizeCardLabel(s: string | null | undefined): string {
  return normalizeText(s ?? '').replace(/[^a-z\s]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
}

export async function listCardLabels(db: Db, userId: string): Promise<CardLabel[]> {
  return (await db.query<CardLabel>(
    `select l.id, l.label, l.label_norm, l.account_id from card_labels l join accounts a on a.id = l.account_id and a.user_id = l.user_id and a.is_active where l.user_id = $1 order by l.created_at`, [userId])).rows;
}

/** Recuerda (o cambia) a qué cuenta corresponde un nombre de tarjeta. false si la cuenta no es del usuario o el nombre está vacío. */
export async function saveCardLabel(db: Db, userId: string, label: string, accountId: string): Promise<boolean> {
  const n = normalizeCardLabel(label);
  if (!n) return false;
  const r = await db.query(
    `insert into card_labels (user_id, label, label_norm, account_id)
     select $1, $2, $3, a.id from accounts a where a.id = $4 and a.user_id = $1 and a.is_active
     on conflict (user_id, label_norm) do update set account_id = excluded.account_id, label = excluded.label`,
    [userId, label.trim().slice(0, 60), n, accountId]);
  return (r.rowCount ?? 0) > 0;
}
export async function deleteCardLabel(db: Db, userId: string, id: string): Promise<boolean> {
  return ((await db.query('delete from card_labels where user_id = $1 and id = $2', [userId, id])).rowCount ?? 0) > 0;
}

export type CardResolution =
  | { status: 'ok'; account: Account; learned: boolean }
  | { status: 'preguntar'; provisional: Account | null; options: Account[] };

const CREDITO = /\b(signature|black|platinum|infinite|gold|oro|clasica|credito|credit|amex|american express|cmr|oh)\b/;
const DEBITO = /\b(compras|debito|debit|sueldo|ahorros?)\b/;

/** Decide la cuenta de un nombre de tarjeta leído en una captura, sin tocar la base */
export function resolveCardLabel(label: string, accounts: Account[], labels: CardLabel[], modo: CuentasModo): CardResolution | null {
  const n = normalizeCardLabel(label);
  if (!n) return null;
  const cuentas = accounts.filter((a) => a.is_active && a.type !== 'efectivo' && a.type !== 'billetera' && !a.linked_to && a.currency === 'PEN' && !a.is_cts && !a.pocket_of);
  const known = labels.find((l) => l.label_norm === n);
  const saved = known ? cuentas.find((a) => a.id === known.account_id) : undefined;
  if (saved) return { status: 'ok', account: saved, learned: true };

  const words = n.split(' ');
  const delBanco = cuentas.filter((a) => { const b = normalizeCardLabel(a.bank); const nm = normalizeCardLabel(a.name).split(' '); return (!!b && ` ${n} `.includes(` ${b} `)) || nm.some((w) => w.length >= 3 && words.includes(w) && !CREDITO.test(w) && !DEBITO.test(w)); });
  const tipo = CREDITO.test(n) ? 'credito' : DEBITO.test(n) ? 'debito' : null;
  const esTipo = (a: Account) => (tipo === 'credito' ? a.type === 'credito' : a.type !== 'credito');
  // sin cuenta de crédito de ese banco, una tarjeta de crédito puede estar guardada solo con su nombre ("Tarjeta Black")
  const cand = tipo ? (delBanco.filter(esTipo).length ? delBanco.filter(esTipo) : tipo === 'credito' ? cuentas.filter(esTipo) : []) : delBanco;
  if (!cand.length) return cuentas.length ? { status: 'preguntar', provisional: delBanco[0] ?? null, options: cuentas } : null;
  const principal = cand.filter((a) => a.is_main);
  if (principal.length === 1 && tipo !== 'credito' && !cand.some((a) => a.type === 'credito')) return { status: 'ok', account: principal[0], learned: false }; // Mi billetera: la principal del banco ya responde
  if (cand.length === 1) return { status: 'ok', account: cand[0], learned: false };
  const mezcla = cand.some((a) => a.type === 'credito') && cand.some((a) => a.type !== 'credito');
  if (modo === 'practico' && !mezcla && tipo !== 'credito') return { status: 'ok', account: cand[0], learned: false };
  return { status: 'preguntar', provisional: cand.find((a) => a.type !== 'credito') ?? cand[0], options: cand };
}

/** Igual que resolveCardLabel pero leyendo modo y nombres aprendidos de la base */
export async function resolveCard(db: Db, userId: string, label: string, accounts?: Account[]): Promise<CardResolution | null> {
  const [acc, labels, modo] = await Promise.all([accounts ?? listAccounts(db, userId), listCardLabels(db, userId), getCuentasModo(db, userId)]);
  return resolveCardLabel(label, acc, labels, modo);
}

/** "café 12 con la 2185" → "café 12 con BBVA 2185": los 4 dígitos de una cuenta del usuario nunca son un monto */
export function expandLast4(text: string, accounts: Account[]): string {
  return text.replace(/\b(con|desde|de|en)\s+(?:(?:la|el|mi)\s+)?(?:(?:cuenta|tarjeta)\s+)?(?:(?:que\s+)?termina(?:da)?\s+en\s+)?(\d{4})\b/gi, (m, prep: string, d: string) => {
    const hits = accounts.filter((a) => a.is_active && (a.last4 === d || new RegExp(`\\b${d}\\b`).test(a.name)));
    return hits.length === 1 ? `${prep} ${hits[0].name}` : m;
  });
}
