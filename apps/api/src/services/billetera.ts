// Mi billetera: agrupa las cuentas como tarjetas (débito por banco, cada crédito aparte, Yape sin ligar, efectivo) y aplica lo leído de una captura.
// La usan la web (/api/billetera) y el bot ("mi billetera").
import { listAccounts, createAccount, updateAccount, findAccount, cardsView, normalizeText, countsInTotals, toCents, type Account, type CardView, type Db, type UserRow } from '@lucabot/core';
import { cuentaView } from '../modules/cuentas.js';
import type { LecturaCuentas } from '../bot/understanding.js';

export type TarjetaKind = 'debito' | 'credito' | 'billetera' | 'efectivo';
export interface BilleteraCard {
  key: string; kind: TarjetaKind; title: string; bank: string | null; last4: string | null; subtitle: string;
  balance_cents: number;        // soles que suman (en crédito, lo que debes en negativo)
  usd_cents: number; cts_cents: number;
  accounts: ReturnType<typeof cuentaView>[];
  needs_main: boolean;          // varias cuentas en soles y ninguna principal
  credit: null | {
    account_id: string; debt_cents: number; limit_cents: number | null; available_cents: number | null; cut_day: number | null; pay_day: number | null;
    due_cents: number; pay_date: string | null; pay_in_days: number | null; people: { name: string; amount_cents: number; me: boolean }[];
  };
}
export interface Billetera { disponible_cents: number; ahorrado_cents: number; usd_cents: number; cts_cents: number; cards: BilleteraCard[]; hidden: ReturnType<typeof cuentaView>[]; }

const sum = (xs: Account[]) => xs.reduce((s, a) => s + a.balance_cents, 0);
const bankOf = (a: Account) => { const b = (a.bank ?? '').trim(); return b && !/^otro$/i.test(b) ? b : null; };

/** Quién consumió: lo del ciclo en curso más lo del último corte si sigue pendiente (así cuadra con lo que se debe) */
function porPersona(v: CardView | undefined): { person: string; amount_cents: number }[] {
  if (!v) return [];
  const m = new Map(v.by_person.map((p) => [p.person, p.amount_cents]));
  if (v.closed && v.closed.pending_cents > 0) for (const [k, c] of Object.entries(v.closed.by_person)) m.set(k, (m.get(k) ?? 0) + c);
  return [...m].map(([person, amount_cents]) => ({ person, amount_cents })).sort((a, b) => Number(b.person === 'yo') - Number(a.person === 'yo') || b.amount_cents - a.amount_cents);
}

export function agrupar(all: Account[], cards: CardView[], extras: { account_id: string; person_name: string }[] = []): BilleteraCard[] {
  const activas = all.filter((a) => a.is_active);
  const madres = activas.filter((a) => !a.linked_to);
  const hijas = (id: string) => activas.filter((a) => a.linked_to === id);
  const out: BilleteraCard[] = []; const porBanco = new Map<string, Account[]>();
  const slots: { key: string; accounts: Account[]; kind: TarjetaKind }[] = [];
  for (const a of madres) {
    if (a.type === 'credito' || a.type === 'efectivo' || a.type === 'billetera') { slots.push({ key: a.id, accounts: [a], kind: a.type }); continue; }
    const k = `banco:${normalizeText(bankOf(a) ?? a.name)}`;
    const g = porBanco.get(k);
    if (g) { g.push(a); continue; }
    const arr = [a]; porBanco.set(k, arr); slots.push({ key: k, accounts: arr, kind: 'debito' });
  }
  for (const s of slots) {
    const a = s.accounts[0]; const base = { key: s.key, kind: s.kind, usd_cents: 0, cts_cents: 0, needs_main: false, credit: null };
    if (s.kind === 'credito') {
      const v = cards.find((c) => c.account.id === a.id);
      const debt = Math.max(0, -a.balance_cents);
      const people = porPersona(v).map((p) => ({ name: p.person === 'yo' ? 'Tú' : p.person, amount_cents: p.amount_cents, me: p.person === 'yo' }));
      for (const e of extras.filter((x) => x.account_id === a.id)) if (!people.some((p) => normalizeText(p.name) === normalizeText(e.person_name))) people.push({ name: e.person_name, amount_cents: 0, me: false });
      if (people.length && !people.some((p) => p.me)) people.unshift({ name: 'Tú', amount_cents: 0, me: true });
      const ad = people.filter((p) => !p.me).length;
      out.push({ ...base, title: a.name, bank: bankOf(a), last4: a.last4, subtitle: `crédito${ad ? ` · ${ad} adicional${ad > 1 ? 'es' : ''}` : ''}`, balance_cents: a.balance_cents, accounts: [cuentaView(a, all)],
        credit: { account_id: a.id, debt_cents: debt, limit_cents: a.credit_limit_cents, available_cents: a.credit_limit_cents ? a.credit_limit_cents - debt : null, cut_day: a.credit_cut_day, pay_day: a.credit_pay_day,
          due_cents: v?.closed?.pending_cents ?? 0, pay_date: v?.closed?.pay_date ?? null, pay_in_days: v?.pay_in_days ?? null, people } });
      continue;
    }
    const kids = s.accounts.flatMap((x) => hijas(x.id));
    const con = kids.length ? ` · con ${kids.map((k) => k.name).join(' y ')}` : '';
    if (s.kind !== 'debito') { out.push({ ...base, title: a.name, bank: bankOf(a), last4: a.last4, subtitle: (s.kind === 'efectivo' ? 'en mano' : 'billetera digital') + con, balance_cents: a.balance_cents, accounts: [a, ...kids].map((x) => cuentaView(x, all)) }); continue; }
    const orden = [...s.accounts].sort((x, y) => Number(y.is_main) - Number(x.is_main));
    const pen = orden.filter((x) => countsInTotals(x)); const deb = pen.filter((x) => x.type === 'debito'); const main = orden.find((x) => x.is_main) ?? null;
    const bank = bankOf(a);
    const soloAhorro = s.accounts.every((x) => x.kind === 'guardar');
    const title = bank ? `${bank} ${soloAhorro ? 'ahorro' : 'débito'}` : a.name;
    out.push({ ...base, title, bank, last4: main?.last4 ?? (s.accounts.length === 1 ? a.last4 : null), subtitle: `${s.accounts.length === 1 ? '1 cuenta' : `${s.accounts.length} cuentas`}${con}`,
      balance_cents: sum(pen), usd_cents: sum(orden.filter((x) => x.currency === 'USD')), cts_cents: sum(orden.filter((x) => x.is_cts && x.currency === 'PEN')),
      needs_main: deb.length > 1 && !main, accounts: orden.flatMap((x) => [x, ...hijas(x.id)]).map((x) => cuentaView(x, all)) });
  }
  return out;
}

export async function billetera(db: Db, user: UserRow, now = new Date()): Promise<Billetera> {
  const all = await listAccounts(db, user.id, true);
  const activas = all.filter((a) => a.is_active);
  const [cards, extras] = await Promise.all([
    cardsView(db, user, now, activas),
    db.query<{ account_id: string; person_name: string }>('select k.account_id, k.person_name from additional_cards k join accounts a on a.id = k.account_id where a.user_id = $1 and k.is_active', [user.id]).then((r) => r.rows)
  ]);
  const madres = activas.filter((a) => !a.linked_to && a.type !== 'credito');
  return {
    disponible_cents: sum(madres.filter((a) => a.kind === 'gastar' && countsInTotals(a))), ahorrado_cents: sum(madres.filter((a) => a.kind === 'guardar' && countsInTotals(a))),
    usd_cents: sum(madres.filter((a) => a.currency === 'USD')), cts_cents: sum(madres.filter((a) => a.is_cts && a.currency === 'PEN')),
    cards: agrupar(all, cards, extras), hidden: all.filter((a) => !a.is_active).map((a) => cuentaView(a, all))
  };
}

// ---------- captura de la app del banco ----------
export interface CuentaLeida { name: string; last4: string | null; currency: 'PEN' | 'USD'; balance_cents: number; type: 'debito' | 'cts' | 'credito' | 'ahorro'; account_id: string | null }
const BANCOS = ['BCP', 'BBVA', 'Interbank', 'Scotiabank'];
export const bancoLimpio = (b: string | null | undefined) => { const t = (b ?? '').trim(); return BANCOS.find((x) => normalizeText(t).includes(normalizeText(x))) ?? (t || null); };
const tieneNumero = (a: Account, l4: string) => a.last4 === l4 || new RegExp(`\\b${l4}\\b`).test(a.name);

/** Empareja lo leído con las cuentas que ya existen: primero por sus 4 números, después la única cuenta del banco que aún no tiene número */
export function emparejar(l: LecturaCuentas, accounts: Account[]): { bank: string | null; items: CuentaLeida[] } {
  const bank = bancoLimpio(l.bank); const usados = new Set<string>();
  const delBanco = accounts.filter((a) => a.is_active && !a.linked_to && a.type !== 'efectivo' && a.type !== 'billetera' && (!bank || normalizeText(bankOf(a) ?? a.name).includes(normalizeText(bank))));
  const esTipo = (a: Account, x: LecturaCuentas['accounts'][number]) => (a.type === 'credito') === (x.type === 'credito') && a.currency === x.currency;
  const items: CuentaLeida[] = l.accounts.map((x) => {
    const hit = delBanco.find((a) => !usados.has(a.id) && esTipo(a, x) && (x.last4 ? tieneNumero(a, x.last4) : normalizeText(a.name) === normalizeText(x.name)));
    if (hit) usados.add(hit.id);
    return { name: x.name, last4: x.last4, currency: x.currency, balance_cents: toCents(x.balance), type: x.type, account_id: hit?.id ?? null };
  });
  for (const credito of [false, true]) {
    const libres = delBanco.filter((a) => !usados.has(a.id) && a.currency === 'PEN' && !a.is_cts && !a.last4 && !/\b\d{4}\b/.test(a.name) && (a.type === 'credito') === credito);
    const destino = items.filter((i) => !i.account_id && i.currency === 'PEN' && i.type === (credito ? 'credito' : 'debito'));
    if (libres.length === 1 && destino.length) { destino[0].account_id = libres[0].id; usados.add(libres[0].id); }
  }
  return { bank, items };
}

/** Guarda lo confirmado: a las que ya existían solo les pone saldo (y sus 4 números); las demás se crean. Nada de esto toca movimientos. */
export async function guardarLeidas(db: Db, userId: string, bankIn: string | null, items: CuentaLeida[]): Promise<{ created: number; updated: number; bank: string | null }> {
  const bank = bancoLimpio(bankIn);
  let created = 0, updated = 0; const usados = new Set<string>();
  for (const it of items) {
    const all = await listAccounts(db, userId, true);
    const saldo = it.type === 'credito' ? -Math.abs(it.balance_cents) : it.balance_cents;
    const cur = it.account_id && !usados.has(it.account_id) ? await findAccount(db, userId, it.account_id) : null;
    if (cur && (cur.type === 'credito') === (it.type === 'credito') && cur.currency === it.currency && !cur.linked_to) {
      usados.add(cur.id);
      await updateAccount(db, userId, cur.id, { opening_balance_cents: cur.opening_balance_cents + (saldo - cur.balance_cents), ...(it.last4 ? { last4: it.last4 } : {}), ...(it.type === 'cts' ? { is_cts: true } : {}), is_active: true });
      updated++; continue;
    }
    const libre = (n: string) => !all.some((a) => normalizeText(a.name) === normalizeText(n));
    const base = it.name.trim().slice(0, 48) || `${bank ?? 'Cuenta'}`;
    const opciones = [base, it.last4 ? `${base} ${it.last4}` : `${base} ${bank ?? ''}`.trim(), ...Array.from({ length: 30 }, (_, k) => `${base} ${k + 2}`)];
    const name = opciones.find(libre)!;
    const guardar = it.type === 'cts' || it.type === 'ahorro';
    await createAccount(db, userId, { name, bank, type: it.type === 'credito' ? 'credito' : guardar ? 'ahorro' : 'debito', kind: guardar ? 'guardar' : 'gastar', currency: it.currency, last4: it.last4, opening_balance_cents: saldo, is_cts: it.type === 'cts', sort_order: all.length + 1 });
    created++;
  }
  return { created, updated, bank };
}
