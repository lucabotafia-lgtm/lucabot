// Cliente del API para el navegador.
// - Modo demo (NEXT_PUBLIC_DEMO=1): responde desde lib/demo.ts, sin red.
// - Modo real: llama a /api/proxy/<ruta>, un route handler de Next que agrega
//   "Authorization: Bearer <session>" leyendo la cookie httpOnly y reenvía a NEXT_PUBLIC_API_URL.

import type {
  Account, ApiError, Budgets, Category, Commitment, CommitmentView, Flow, Goal, Home, Period, Tx, TxInput, TxList, TxQuery, User,
} from "./types";
import * as demo from "./demo";
import { isoLocal } from "./demo";

export const IS_DEMO = process.env.NEXT_PUBLIC_DEMO === "1";
export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

export class ApiFail extends Error {
  code: string;
  status: number;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

/** Fecha "de hoy" para la web: en demo es el 15 de abril de 2026; en real, el reloj. */
export function hoy(): Date {
  return IS_DEMO ? new Date(demo.DEMO_TODAY) : new Date();
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api/proxy${path}`, {
    method,
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    credentials: "same-origin",
  });
  if (res.status === 401 && typeof window !== "undefined") {
    window.location.href = "/entrar/vencido?motivo=sesion";
  }
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  const json = text ? (JSON.parse(text) as T | ApiError) : ({} as T);
  if (!res.ok) {
    const e = json as ApiError;
    throw new ApiFail(res.status, e?.error?.code ?? "error", e?.error?.message ?? "Algo falló. Inténtalo de nuevo.");
  }
  return json as T;
}

const qs = (o: Record<string, string | number | undefined>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== "" && v !== null) p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : "";
};

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const d = async <T,>(v: T, ms = 220): Promise<T> => { await wait(ms); return v; };

const ymd = (x: Date) => isoLocal(x).slice(0, 10);

/** Soles enteros: redondea hacia abajo a múltiplos de 100 céntimos (metas y "al día" se muestran sin céntimos). */
const enteros = (c: number) => Math.floor(c / 100) * 100;

/** Pendientes primero (por fecha), pagados después, aunque el API los mande en otro orden. */
export function ordenarCompromisos<T extends { paid: boolean; due_date: string }>(xs: T[]): T[] {
  return [...xs].sort((a, b) => (a.paid === b.paid ? (a.due_date < b.due_date ? -1 : a.due_date > b.due_date ? 1 : 0) : a.paid ? 1 : -1));
}

/** Ajustes de presentación sobre la respuesta de /api/home: enteros donde el Preview los muestra enteros y compromisos ordenados. */
function normalizarHome(h: Home): Home {
  return {
    ...h,
    month: { ...h.month, libre_per_day_cents: enteros(h.month.libre_per_day_cents) },
    today: { ...h.today, goal_cents: enteros(h.today.goal_cents), left_cents: Math.trunc(h.today.left_cents / 100) * 100 },
    commitments: ordenarCompromisos(h.commitments),
  };
}

function normalizarFlow(f: Flow): Flow {
  if (f.period !== "hoy" && f.period !== "7dias") return f;
  return { ...f, totals: { ...f.totals, budget_cents: enteros(f.totals.budget_cents) }, series: f.series.map((x) => ({ ...x, budget_cents: enteros(x.budget_cents) })) };
}

export const api = {
  me(): Promise<User> {
    return IS_DEMO ? d(demo.demoUser) : call("GET", "/auth/me");
  },

  async home(): Promise<Home> {
    const h = IS_DEMO ? await d(demo.demoHome(), 350) : await call<Home>("GET", "/api/home");
    return normalizarHome(h);
  },

  /** `offset` mueve el periodo (0 = actual, −1 = anterior). En modo real se traduce a period=custom&from&to. */
  transactions(q: TxQuery & { period: Period; offset?: number }): Promise<TxList> {
    if (IS_DEMO) return d(demo.demoTransactions(q), 250);
    const { offset = 0, period, ...rest } = q;
    if (offset === 0) return call("GET", `/api/transactions${qs({ period, ...rest })}`);
    const r = demo.rangoPeriodo(period, offset, new Date());
    return call("GET", `/api/transactions${qs({ period: "custom", from: ymd(r.from), to: ymd(r.to), ...rest })}`);
  },

  createTx(b: TxInput): Promise<Tx> {
    return IS_DEMO ? d(demo.demoCreateTx(b)) : call("POST", "/api/transactions", b);
  },

  patchTx(id: string, b: Partial<TxInput>): Promise<Tx> {
    return IS_DEMO ? d(demo.demoPatchTx(id, b)) : call("PATCH", `/api/transactions/${id}`, b);
  },

  deleteTx(id: string): Promise<void> {
    return IS_DEMO ? d(demo.demoDeleteTx(id)) : call("DELETE", `/api/transactions/${id}`);
  },

  /** El API responde { ok, confirmed }; la web usa { count }. Las pendientes sin monto (amount_cents = 0) no se confirman en bloque. */
  async confirmAll(): Promise<{ count: number }> {
    if (IS_DEMO) return d(demo.demoConfirmAll("por_confirmar"));
    const r = await call<{ ok: boolean; confirmed: number }>("POST", "/api/transactions/confirm-all", { status: "por_confirmar" });
    return { count: r.confirmed };
  },

  accounts(): Promise<{ items: Account[] }> {
    return IS_DEMO ? d({ items: demo.demoAccounts }) : call("GET", "/api/accounts");
  },

  // ---- bienvenida (Ronda 3) ----
  onboardingState(): Promise<OnboardingState> {
    if (IS_DEMO) return d({ user: { id: "demo", name: "Brandon", phone: "51999000001", income_variable: false, monthly_income_cents: 350000, pay_day: 30, email: null, onboarded_at: null }, pending: true, accounts: [], catalog: DEMO_CATALOG });
    return call("GET", "/api/onboarding");
  },
  finishOnboarding(b: OnboardingInput): Promise<{ ok: boolean; summary: OnboardingSummary }> {
    if (IS_DEMO) return d({ ok: true, summary: { disponible_cents: 220000, ahorrado_cents: 300000, commitments_pending_cents: 199300, libre_cents: 20700, libre_per_day_cents: 1400, days_left: 15 } });
    return call("POST", "/api/onboarding", b);
  },

  /** Fija el saldo de hoy de una cuenta: el API guarda la apertura ajustada (saldo deseado − movimientos). */
  async setAccountBalance(a: Account, balance_cents: number): Promise<Account> {
    if (IS_DEMO) return d({ ...a, balance_cents });
    const cur = await call<{ opening_balance_cents?: number } & Account>("GET", `/api/accounts/${a.id}`).catch(() => null);
    const opening = cur?.opening_balance_cents ?? 0;
    return call("PATCH", `/api/accounts/${a.id}`, { opening_balance_cents: opening + (balance_cents - a.balance_cents) });
  },

  createAccount(b: { name: string; bank?: string; purpose: "gastar" | "guardar"; type: Account["type"]; opening_balance_cents?: number }): Promise<Account> {
    return IS_DEMO ? d({ id: `demo-${Date.now()}`, bank: b.bank ?? "", emoji: "💳", balance_cents: b.opening_balance_cents ?? 0, currency: "PEN", ...b }) : call("POST", "/api/accounts", b);
  },

  categories(kind?: "gasto" | "ingreso"): Promise<{ items: Category[] }> {
    return IS_DEMO
      ? d({ items: demo.demoCategories.filter((c) => !kind || c.kind === kind) })
      : call("GET", `/api/categories${qs({ kind })}`);
  },

  /** CAMBIO del backend: cada item trae `next_due` (la ocurrencia próxima); la web lo expone como `due_date`. */
  async commitments(): Promise<{ items: Commitment[] }> {
    if (IS_DEMO) return d({ items: ordenarCompromisos(demo.demoCommitments) });
    const r = await call<{ items: CommitmentView[] }>("GET", "/api/commitments");
    return { items: ordenarCompromisos(r.items.map(({ next_due, due_date: _d, ...k }) => ({ ...k, due_date: next_due }))) };
  },

  /** CAMBIO del backend: sin transaction_id el API crea el gasto y responde { ok, transaction_id, period }. */
  async payCommitment(id: string, due_date?: string): Promise<{ ok: boolean; transaction_id: string | null; period: string }> {
    if (IS_DEMO) { await d(demo.demoPayCommitment(id)); return { ok: true, transaction_id: null, period: "" }; }
    return call("POST", `/api/commitments/${id}/pay`, due_date ? { period: due_date } : {});
  },

  goals(): Promise<{ items: Goal[] }> {
    return IS_DEMO ? d({ items: demo.demoGoals }) : call("GET", "/api/goals");
  },

  async flow(period: Period, offset = 0, account?: string): Promise<Flow> {
    if (IS_DEMO) return normalizarFlow(await d(demo.demoFlow(period, offset, account), 300));
    const r = demo.rangoPeriodo(period, offset, new Date());
    return normalizarFlow(await call<Flow>("GET", `/api/flow${qs({ period, ref: offset === 0 ? undefined : ymd(r.to), account })}`));
  },

  budgets(month: string): Promise<Budgets> {
    return IS_DEMO ? d(demo.demoBudgets(), 300) : call("GET", `/api/budgets${qs({ month })}`);
  },

  putBudget(month: string, category_id: string, limit_cents: number): Promise<Budgets> {
    return IS_DEMO ? d(demo.demoPutBudget(category_id, limit_cents)) : call("PUT", "/api/budgets", { month, category_id, limit_cents });
  },

  async logout(): Promise<void> {
    await fetch("/salir", { method: "POST" });
    window.location.href = "/entrar/vencido?motivo=salida";
  },
};

// ---- bienvenida ----
export type CatalogItem = { key: string; name: string; bank: string; type: Account["type"]; kind: "gastar" | "guardar" };
export type OnboardingState = {
  user: { id: string; name: string; phone: string; income_variable: boolean; monthly_income_cents: number | null; pay_day: number | null; email: string | null; onboarded_at: string | null };
  pending: boolean;
  accounts: { id: string; name: string; type: Account["type"]; kind: "gastar" | "guardar"; balance_cents: number }[];
  catalog: CatalogItem[];
};
export type OnboardingInput = {
  name: string; income_variable: boolean; monthly_income_cents?: number | null; pay_day?: number | null;
  accounts: { key?: string; name?: string; type?: Account["type"]; balance_cents: number }[];
  commitments: { name: string; amount_cents: number; due_day: number }[];
  email?: string | null;
};
export type OnboardingSummary = { disponible_cents: number; ahorrado_cents: number; commitments_pending_cents: number; libre_cents: number; libre_per_day_cents: number; days_left: number };
const DEMO_CATALOG: CatalogItem[] = [
  { key: "yape", name: "Yape", bank: "BCP", type: "billetera", kind: "gastar" }, { key: "plin", name: "Plin", bank: "Plin", type: "billetera", kind: "gastar" },
  { key: "bcp", name: "Débito BCP", bank: "BCP", type: "debito", kind: "gastar" }, { key: "bbva", name: "Débito BBVA", bank: "BBVA", type: "debito", kind: "gastar" },
  { key: "interbank", name: "Débito Interbank", bank: "Interbank", type: "debito", kind: "gastar" }, { key: "scotiabank", name: "Débito Scotiabank", bank: "Scotiabank", type: "debito", kind: "gastar" },
  { key: "efectivo", name: "Efectivo", bank: "Efectivo", type: "efectivo", kind: "gastar" }, { key: "ahorro", name: "Ahorro", bank: "Otro", type: "ahorro", kind: "guardar" }
];
