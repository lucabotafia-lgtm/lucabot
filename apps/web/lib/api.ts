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

export const api = {
  me(): Promise<User> {
    return IS_DEMO ? d(demo.demoUser) : call("GET", "/auth/me");
  },

  home(): Promise<Home> {
    return IS_DEMO ? d(demo.demoHome(), 350) : call("GET", "/api/home");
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

  categories(kind?: "gasto" | "ingreso"): Promise<{ items: Category[] }> {
    return IS_DEMO
      ? d({ items: demo.demoCategories.filter((c) => !kind || c.kind === kind) })
      : call("GET", `/api/categories${qs({ kind })}`);
  },

  /** CAMBIO del backend: cada item trae `next_due` (la ocurrencia próxima); la web lo expone como `due_date`. */
  async commitments(): Promise<{ items: Commitment[] }> {
    if (IS_DEMO) return d({ items: demo.demoCommitments });
    const r = await call<{ items: CommitmentView[] }>("GET", "/api/commitments");
    return { items: r.items.map(({ next_due, due_date: _d, ...k }) => ({ ...k, due_date: next_due })) };
  },

  /** CAMBIO del backend: sin transaction_id el API crea el gasto y responde { ok, transaction_id, period }. */
  async payCommitment(id: string, due_date?: string): Promise<{ ok: boolean; transaction_id: string | null; period: string }> {
    if (IS_DEMO) { await d(demo.demoPayCommitment(id)); return { ok: true, transaction_id: null, period: "" }; }
    return call("POST", `/api/commitments/${id}/pay`, due_date ? { period: due_date } : {});
  },

  goals(): Promise<{ items: Goal[] }> {
    return IS_DEMO ? d({ items: demo.demoGoals }) : call("GET", "/api/goals");
  },

  flow(period: Period, offset = 0, account?: string): Promise<Flow> {
    if (IS_DEMO) return d(demo.demoFlow(period, offset, account), 300);
    const r = demo.rangoPeriodo(period, offset, new Date());
    return call("GET", `/api/flow${qs({ period, ref: offset === 0 ? undefined : ymd(r.to), account })}`);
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
