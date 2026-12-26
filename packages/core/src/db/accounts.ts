import type { Db } from './pool.js';
import { one, many } from './pool.js';
import type { Account, AccountKind, AccountType } from '../types.js';

// balance = apertura + ingresos − gastos − transferencias salientes + transferencias entrantes (confirmadas y por clasificar; las por confirmar no mueven saldo)
const BALANCE_SQL = `
  a.opening_balance_cents
  + coalesce((select sum(case when t.type = 'ingreso' then t.amount_home_cents
                              when t.type = 'gasto' then -t.amount_home_cents
                              when t.type = 'transferencia' then -t.amount_home_cents end)
              from transactions t where t.account_id = a.id and t.user_id = a.user_id and t.status in ('confirmada', 'por_clasificar')), 0)
  + coalesce((select sum(t.amount_home_cents) from transactions t where t.to_account_id = a.id and t.user_id = a.user_id and t.type = 'transferencia' and t.status in ('confirmada', 'por_clasificar')), 0)
  as balance_cents`;

const SELECT = `select a.id, a.user_id, a.name, a.bank, a.kind, a.type, a.currency, a.opening_balance_cents, a.credit_cut_day, a.credit_pay_day,
  a.credit_limit_cents, a.last4, a.is_active, a.sort_order, ${BALANCE_SQL} from accounts a`;

export async function listAccounts(db: Db, userId: string, includeInactive = false): Promise<Account[]> {
  return many<Account>(db, `${SELECT} where a.user_id = $1 ${includeInactive ? '' : 'and a.is_active'} order by a.sort_order, a.created_at`, [userId]);
}

export async function findAccount(db: Db, userId: string, id: string): Promise<Account | null> {
  return one<Account>(db, `${SELECT} where a.user_id = $1 and a.id = $2`, [userId, id]);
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
}

export async function createAccount(db: Db, userId: string, a: NewAccount): Promise<Account> {
  const r = await one<{ id: string }>(
    db,
    `insert into accounts (user_id, name, bank, kind, type, currency, opening_balance_cents, credit_cut_day, credit_pay_day, credit_limit_cents, last4, sort_order)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) returning id`,
    [userId, a.name, a.bank ?? null, a.kind, a.type, a.currency ?? 'PEN', a.opening_balance_cents ?? 0, a.credit_cut_day ?? null, a.credit_pay_day ?? null, a.credit_limit_cents ?? null, a.last4 ?? null, a.sort_order ?? 0]
  );
  return (await findAccount(db, userId, r!.id))!;
}

export type AccountPatch = Partial<NewAccount> & { is_active?: boolean };

export async function updateAccount(db: Db, userId: string, id: string, p: AccountPatch): Promise<Account | null> {
  const fields: string[] = [];
  const vals: unknown[] = [];
  const allowed: (keyof AccountPatch)[] = ['name', 'bank', 'kind', 'type', 'currency', 'opening_balance_cents', 'credit_cut_day', 'credit_pay_day', 'credit_limit_cents', 'last4', 'sort_order', 'is_active'];
  for (const k of allowed) {
    if (p[k] !== undefined) {
      vals.push(p[k]);
      fields.push(`${k} = $${vals.length}`);
    }
  }
  if (!fields.length) return findAccount(db, userId, id);
  vals.push(userId, id);
  await db.query(`update accounts set ${fields.join(', ')} where user_id = $${vals.length - 1} and id = $${vals.length}`, vals);
  return findAccount(db, userId, id);
}

/** Cuenta principal para registrar gastos: primera billetera o débito activa "para gastar"; si no, la primera "para gastar". */
export function principalAccount(accounts: Account[]): Account | null {
  const gastar = accounts.filter((a) => a.kind === 'gastar' && a.is_active);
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
  const active = accounts.filter((a) => a.is_active);
  const byName = active.find((a) => normalizeText(a.name) === h) ?? active.find((a) => normalizeText(a.name).includes(h) || h.includes(normalizeText(a.name)));
  if (byName) return byName;
  const byBank = active.find((a) => a.bank && normalizeText(a.bank) === h);
  if (byBank) return byBank;
  if (/tarjeta|credito|tc\b/.test(h)) return active.find((a) => a.type === 'credito') ?? null;
  if (/efectivo|cash|plata/.test(h)) return active.find((a) => a.type === 'efectivo') ?? null;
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
