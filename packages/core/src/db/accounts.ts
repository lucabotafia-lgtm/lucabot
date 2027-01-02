import { ensureCardPayment } from './commitments.js';
import type { Db } from './pool.js';
import { one, many } from './pool.js';
import type { Account, AccountKind, AccountType } from '../types.js';

// Importe de un movimiento en la moneda de la cuenta: en soles es amount_home_cents; en una cuenta en dólares, el importe original si ya
// venía en dólares o los soles convertidos con el tipo de cambio del movimiento (3.75 si no trae).
const AMT = `(case when a.currency = 'PEN' then t.amount_home_cents when t.currency = a.currency then t.amount_cents else round(t.amount_home_cents / coalesce(nullif(t.fx_rate, 0), (select u.fx_usd from users u where u.id = a.user_id), 3.75))::bigint end)`;

// saldo propio = apertura + ingresos − gastos − transferencias salientes + transferencias entrantes (confirmadas y por clasificar; las por confirmar no mueven saldo)
const OWN_BALANCE_SQL = `
  a.opening_balance_cents
  + coalesce((select sum(case when t.type = 'ingreso' then ${AMT}
                              when t.type = 'gasto' then -${AMT}
                              when t.type = 'transferencia' then -${AMT} end)
              from transactions t where t.account_id = a.id and t.user_id = a.user_id and t.status in ('confirmada', 'por_clasificar')), 0)
  + coalesce((select sum(${AMT}) from transactions t where t.to_account_id = a.id and t.user_id = a.user_id and t.type = 'transferencia' and t.status in ('confirmada', 'por_clasificar')), 0)
  as own_balance_cents`;

const SELECT = `select a.id, a.user_id, a.name, a.bank, a.kind, a.type, a.currency, a.opening_balance_cents, a.credit_cut_day, a.credit_pay_day,
  a.credit_limit_cents, a.last4, a.is_active, a.sort_order, a.linked_to, a.is_main, a.is_cts, a.pocket_of, ${OWN_BALANCE_SQL} from accounts a`;

type AccountRow = Omit<Account, 'balance_cents'> & { own_balance_cents: number };

/**
 * Cuentas ligadas (Yape → Débito BCP): la madre suma los movimientos de sus hijas (la apertura de la hija no cuenta:
 * es la misma plata) y cada hija muestra el saldo de la madre. Una cuenta sin ligar conserva su saldo propio.
 */
export function resolveLinkedBalances(rows: AccountRow[]): Account[] {
  const own = new Map(rows.map((r) => [r.id, Number(r.own_balance_cents)]));
  const motherOf = (r: { linked_to: string | null }) => (r.linked_to && own.has(r.linked_to) ? r.linked_to : null);
  const group = new Map<string, number>();
  for (const r of rows) {
    const m = motherOf(r);
    if (!m) { group.set(r.id, (group.get(r.id) ?? 0) + own.get(r.id)!); continue; }
    group.set(m, (group.get(m) ?? 0) + own.get(r.id)! - Number(r.opening_balance_cents));
  }
  return rows.map(({ own_balance_cents: _o, ...r }) => ({ ...r, linked_to: motherOf(r), balance_cents: group.get(motherOf(r) ?? r.id) ?? 0 }));
}

async function allAccounts(db: Db, userId: string): Promise<Account[]> {
  const rows = await many<AccountRow>(db, `${SELECT} where a.user_id = $1 order by a.sort_order, a.created_at`, [userId]);
  return resolveLinkedBalances(rows);
}

export async function listAccounts(db: Db, userId: string, includeInactive = false): Promise<Account[]> {
  const all = await allAccounts(db, userId);
  return includeInactive ? all : all.filter((a) => a.is_active);
}

export async function findAccount(db: Db, userId: string, id: string): Promise<Account | null> {
  return (await allAccounts(db, userId)).find((a) => a.id === id) ?? null;
}

export interface NewAccount {
  name: string;
  bank?: string | null;
  kind: AccountKind;
  type: AccountType;
  currency?: string;
  opening_balance_cents?: number;
  credit_cut_day?: number | null;
  credit_pay_day?: number | null;
  credit_limit_cents?: number | null;
  last4?: string | null;
  sort_order?: number;
  linked_to?: string | null;
  is_main?: boolean;
  is_cts?: boolean;
  pocket_of?: string | null;
}

export async function createAccount(db: Db, userId: string, a: NewAccount): Promise<Account> {
  const r = await one<{ id: string }>(
    db,
    `insert into accounts (user_id, name, bank, kind, type, currency, opening_balance_cents, credit_cut_day, credit_pay_day, credit_limit_cents, last4, sort_order, linked_to, is_cts, pocket_of)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) returning id`,
    [userId, a.name, a.bank ?? null, a.kind, a.type, a.currency ?? 'PEN', a.opening_balance_cents ?? 0, a.credit_cut_day ?? null, a.credit_pay_day ?? null, a.credit_limit_cents ?? null, a.last4 ?? null, a.sort_order ?? 0, a.linked_to ?? null, a.is_cts ?? false, a.pocket_of ?? null]
  );
  if (a.is_main) await setMainAccount(db, userId, r!.id, true);
  if (a.type === 'credito') await ensureCardPayment(db, userId, r!.id);
  return (await findAccount(db, userId, r!.id))!;
}

export type AccountPatch = Partial<NewAccount> & { is_active?: boolean };

export async function updateAccount(db: Db, userId: string, id: string, p: AccountPatch): Promise<Account | null> {
  const fields: string[] = [];
  const vals: unknown[] = [];
  const allowed: (keyof AccountPatch)[] = ['name', 'bank', 'kind', 'type', 'currency', 'opening_balance_cents', 'credit_cut_day', 'credit_pay_day', 'credit_limit_cents', 'last4', 'sort_order', 'is_active', 'linked_to', 'is_cts'];
  for (const k of allowed) {
    if (p[k] !== undefined) {
      vals.push(p[k]);
      fields.push(`${k} = $${vals.length}`);
    }
  }
  if (p.is_main !== undefined) await setMainAccount(db, userId, id, p.is_main);
  if (!fields.length) return findAccount(db, userId, id);
  vals.push(userId, id);
  await db.query(`update accounts set ${fields.join(', ')} where user_id = $${vals.length - 1} and id = $${vals.length}`, vals);
  if (p.credit_pay_day) {
    // si cambia el día de pago de la tarjeta, su compromiso se mueve con ella
    await db.query(`update commitments set due_day = $3 where user_id = $1 and account_id = $2 and amount_cents = 0 and frequency = 'mensual'`, [userId, id, p.credit_pay_day]);
    await ensureCardPayment(db, userId, id);
  }
  return findAccount(db, userId, id);
}

/** Marca la cuenta principal de su banco: solo débito en soles, sin ligar, y una sola por banco */
export async function setMainAccount(db: Db, userId: string, id: string, main: boolean): Promise<void> {
  const key = (t: string) => `lower(trim(coalesce(nullif(${t}.bank, ''), ${t}.name)))`;
  await db.query(
    `update accounts x set is_main = ($3::boolean and x.id = a.id) from accounts a
     where a.id = $2 and a.user_id = $1 and x.user_id = $1 and (x.id = a.id or ($3::boolean and x.is_main and ${key('x')} = ${key('a')}))`,
    [userId, id, main]
  );
}

/** Cuenta que suma a Disponible o Ahorrado: en soles, con saldo propio y que no sea CTS ni crédito */
export function countsInTotals(a: Account): boolean {
  return a.is_active && !a.linked_to && a.type !== 'credito' && a.currency === 'PEN' && !a.is_cts;
}

/** Cuenta principal para registrar gastos: primera billetera o débito activa "para gastar"; si no, la primera "para gastar". */
export function principalAccount(accounts: Account[]): Account | null {
  const gastar = accounts.filter((a) => a.kind === 'gastar' && a.is_active && a.currency === 'PEN' && !a.is_cts);
  return gastar.find((a) => a.type === 'billetera' || a.type === 'debito') ?? gastar[0] ?? null;
}

/** Cuenta para guardar por defecto (metas, "pasé 500 a ahorro") */
export function savingsAccount(accounts: Account[]): Account | null {
  return accounts.find((a) => a.kind === 'guardar' && a.is_active) ?? null;
}

export function normalizeText(s: string): string {
  return s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
}

/** Busca una cuenta por pista ("yape", "tarjeta", "bbva", "black", "efectivo", "bcp", "ahorro") */
export function matchAccount(accounts: Account[], hint: string | null | undefined): Account | null {
  if (!hint) return null;
  const h = normalizeText(hint);
  // la principal de cada banco va primero: "bbva" es la cuenta de donde sale la tarjeta. Dólares y CTS al final (solo si se nombran).
  const peso = (a: Account) => (a.is_main ? 0 : a.currency !== 'PEN' || a.is_cts || a.pocket_of ? 3 : a.kind === 'guardar' || a.type === 'credito' ? 2 : 1); // "bbva" a secas es la de débito; la de crédito se nombra
  const active = accounts.filter((a) => a.is_active).sort((a, b) => peso(a) - peso(b));
  const main = active.find((a) => a.is_main && a.bank && [normalizeText(a.bank), `debito ${normalizeText(a.bank)}`, `${normalizeText(a.bank)} debito`].includes(h));
  if (main) return main;
  const byName = active.find((a) => normalizeText(a.name) === h) ?? active.find((a) => normalizeText(a.name).includes(h) || ` ${h} `.includes(` ${normalizeText(a.name)} `)); // el nombre entero, no letras sueltas: una cuenta "D" no es "sueldo"
  if (byName) return byName;
  const byBank = active.find((a) => a.bank && normalizeText(a.bank) === h);
  if (byBank) return byBank;
  // varias cuentas del mismo banco con nombres distintos ("BCP sueldo", "BCP ahorro"): gana la que más palabras de la pista comparte
  const scored = scoreByWords(active, h);
  if (scored) return scored;
  if (/tarjeta|credito|tc\b/.test(h)) return active.find((a) => a.type === 'credito') ?? null;
  if (/efectivo|cash|plata/.test(h)) return active.find((a) => a.type === 'efectivo') ?? null;
  if (/dolar/.test(h)) return active.find((a) => a.currency === 'USD') ?? null;
  if (/debito/.test(h)) return active.find((a) => a.type === 'debito') ?? null;
  if (/ahorro/.test(h)) return active.find((a) => a.kind === 'guardar') ?? null;
  if (/yape|plin|billetera/.test(h)) return active.find((a) => a.type === 'billetera') ?? null;
  const words = h.split(/\s+/);
  for (const w of words) {
    if (w.length < 3) continue;
    const hit = active.find((a) => normalizeText(a.name).split(/\s+/).includes(w) || (a.bank && normalizeText(a.bank) === w));
    if (hit) return hit;
  }
  return null;
}

const STOP = new Set(['con', 'la', 'el', 'los', 'las', 'mi', 'de', 'del', 'en', 'desde', 'por', 'cuenta', 'tarjeta']);

/** Mejor cuenta por palabras compartidas entre la pista y el nombre o banco; null si hay empate o ninguna coincide */
function scoreByWords(accounts: Account[], h: string): Account | null {
  const words = h.split(/\s+/).filter((w) => w.length >= 3 && !STOP.has(w));
  if (!words.length) return null;
  let best: Account | null = null;
  let bestScore = 0;
  let tie = false;
  for (const a of accounts) {
    const nameWords = normalizeText(a.name).split(/\s+/);
    const bank = a.bank ? normalizeText(a.bank) : '';
    const score = words.filter((w) => nameWords.includes(w) || (bank && bank === w)).length;
    if (score > bestScore) { best = a; bestScore = score; tie = false; }
    else if (score === bestScore && score > 0) tie = true;
  }
  return bestScore > 0 && !tie ? best : null;
}
