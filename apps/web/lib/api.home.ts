// Cliente del API del frente home (Home · Flujo · Presupuestos · Transacciones · Nuevo gasto). Rutas vía el proxy con sesión.
// En modo demo (NEXT_PUBLIC_DEMO=1) responde con valores vacíos para que las pantallas sigan cargando con lib/demo.ts.
import { ApiFail, IS_DEMO, api } from "./api";
import { rangoPeriodo, isoLocal } from "./demo";
import type { Budgets, BudgetItem, Color, Flow, Home, Period, Tx, TxList, TxQuery } from "./types";

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api/proxy${path}`, {
    method,
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    credentials: "same-origin",
  });
  if (res.status === 401 && typeof window !== "undefined") window.location.href = "/entrar/vencido?motivo=sesion";
  const text = await res.text();
  const json = text ? JSON.parse(text) : {};
  if (!res.ok) throw new ApiFail(res.status, json?.error?.code ?? "error", json?.error?.message ?? "Algo falló. Inténtalo de nuevo.");
  return json as T;
}
const qs = (o: Record<string, string | number | undefined>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== "") p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : "";
};
const d = async <T,>(v: T, ms = 150): Promise<T> => { await new Promise((r) => setTimeout(r, ms)); return v; };

// ---------- tipos ----------
export type Badges = { trans: number; mas: number; asesor: number };
export type Medio = "debito" | "credito" | "efectivo" | "yape" | "otro";
export const MEDIOS: { key: Medio | ""; label: string }[] = [{ key: "", label: "Todos" }, { key: "debito", label: "Débito" }, { key: "credito", label: "Crédito" }, { key: "efectivo", label: "Efectivo" }, { key: "yape", label: "Yape" }];

export type ReportReady = { month: string; label: string; expense_cents: number; prev_expense_cents: number; delta_pct: number | null; saving_pct: number; detail: string; href: string };
export type MonthClose = { month: string; label: string; income_cents: number; expense_cents: number; saving_cents: number; sobrante_cents: number; goal: { id: string; name: string; emoji: string; target_cents: number; saved_cents: number; account_id: string | null } | null };
/** Lo que /api/home trae de más desde el frente home. */
export type HomeExtra = Home & {
  pending: Home["pending"] & { suggestions_new?: number };
  money: Home["money"] & { usd_cents?: number };
  report_ready?: ReportReady | null;
  month_close?: MonthClose | null;
};

export type CierreHoy = {
  date: string; date_label: string; hour: number; spent_cents: number; has_goal: boolean; goal_cents: number; pct: number; color: Color; left_cents: number;
  avg_day_cents: number; vs_avg_pct: number | null; streak_days: number; hormiga: { count: number; amount_cents: number };
  week: { weekday: string; color: Color | null; is_today: boolean }[]; how: [string, string][];
};
export type FlowExtra = Omit<Flow, "by_account" | "by_category" | "income_by_type" | "rule_503020"> & {
  totals: Flow["totals"] & { credit_pct?: number; shared_cents?: number };
  by_account: { account: { id: string; name: string; bank: string; type?: string }; amount_cents: number; pct: number }[];
  by_category: (Flow["by_category"][number] & { shared_cents?: number })[];
  income_by_type?: { name: string; emoji: string; amount_cents: number; is_income?: boolean }[];
  rule_503020?: Flow["rule_503020"] & { necesidad_fija_pct?: number; necesidad_variable_pct?: number };
  prev?: { label: string; totals: { income_cents: number; expense_cents: number; saving_cents: number; expense_to_date_cents: number }; series: number[]; delta_pct: number | null; diff_cents: number };
  quick?: { avg_per_day_cents: number; avg_unit: "día" | "mes"; goal_cents: number; top_category: { name: string; emoji: string; pct: number } | null; top_day: { name: string; avg_cents: number } | null; prev: { label: string; delta_pct: number | null; diff_cents: number } | null };
  cierre_hoy?: CierreHoy;
  transfers?: { total_cents: number; count: number; items: { id: string; from: string; to: string; to_saving: boolean; label: string; when: string; amount_cents: number }[] };
  shared?: { total_cents: number; paid_by_me_cents: number; paid_by_others_cents: number; spaces: string[] } | null;
  forecast_expense_cents?: number;
  days_elapsed?: number;
  medio?: Medio | null;
};

export type Nature = "necesidad" | "gusto" | "ahorro";
export type GrupoCat = { id: string; name: string; emoji: string; limit_cents: number; used_cents: number; pct: number; color: Color; message: string; is_fixed: boolean; origin?: "mes" | "regla" | "base"; base_cents?: number | null };
export type FijoItem = { id: string; commitment_id: string; name: string; emoji: string; amount_cents: number; paid: boolean; day: number; with_card: boolean; account: string | null };
export type Grupo = { key: Nature; title: string; meta_pct: number; pct: number; amount_cents: number; limit_cents: number; plan_cents: number; plan_pct: number; subgroups: { key: "obligatorios" | "necesarios" | "membresias" | "discrecionales" | "ahorro"; title: string; items: GrupoCat[]; fijos?: FijoItem[]; plan_cents?: number }[] };
export type RepasoItem = { category: { id: string; name: string; emoji: string; nature: Nature | null; is_fixed: boolean }; used_cents: number; limit_cents: number; pct: number; estado: "cumplida" | "excedida" | "holgada"; suggested_cents: number | null; reason: string };
export type Repaso = { prev_month: string; prev_label: string; month: string; label: string; items: RepasoItem[]; cumplidas: RepasoItem[]; excedidas: RepasoItem[]; sugerencias: { category_id: string; name: string; emoji: string; from_cents: number; to_cents: number; reason: string }[]; has_data: boolean };
export type Cumplimiento = { months: { month: string; label: string }[]; rows: { category: { id: string; name: string; emoji: string }; cells: { month: string; pct: number | null; color: Color | null }[]; alerta: string | null }[]; months_with_data: number };
export type ExcepcionFila = { category: { id: string; name: string; emoji: string }; base_cents: number | null; rules: { id: string; month_of_year: number; label: string; limit_cents: number; note: string | null }[] };
export type ExcepcionPropuesta = { category: { id: string; name: string; emoji: string }; month_of_year: number; label: string; suggested_cents: number; base_cents: number; veces: number };
export type BudgetItemFull = BudgetItem & { origin?: "mes" | "regla" | "base"; base_cents?: number | null };
export type BudgetsFull = Budgets & {
  items: BudgetItemFull[];
  income_cents: number;
  plan_income_cents: number;
  groups: Grupo[];
  rule_503020: { necesidad_pct: number; gusto_pct: number; ahorro_pct: number };
  repaso: Repaso;
  history: Cumplimiento;
  exceptions: ExcepcionFila[];
  exception_proposals: ExcepcionPropuesta[];
  without_budget: { id: string; name: string; emoji: string; nature: Nature | null; is_fixed: boolean; used_cents: number }[];
  day: number; days_in_month: number;
};

const vacioFull = (b: Budgets): BudgetsFull => ({
  ...b, income_cents: 0, plan_income_cents: 0, groups: [], rule_503020: { necesidad_pct: 0, gusto_pct: 0, ahorro_pct: 0 },
  repaso: { prev_month: "", prev_label: "", month: b.month, label: "", items: [], cumplidas: [], excedidas: [], sugerencias: [], has_data: false },
  history: { months: [], rows: [], months_with_data: 0 }, exceptions: [], exception_proposals: [], without_budget: [], day: 15, days_in_month: 30,
});

const enteros = (c: number) => Math.floor(c);
const ymd = (x: Date) => isoLocal(x).slice(0, 10);

export const apiHome = {
  badges(): Promise<Badges> { return IS_DEMO ? d({ trans: 2, mas: 1, asesor: 3 }) : call("GET", "/api/badges"); },
  marcar(key: string): Promise<{ ok: boolean }> { return IS_DEMO ? d({ ok: true }) : call("POST", "/api/home/marcar", { key }); },
  home(): Promise<HomeExtra> { return api.home() as Promise<HomeExtra>; },

  /** Flujo con los filtros nuevos (medio por tipo, mi parte de compartidos). Mismo desplazamiento de periodo que api.flow. */
  async flow(period: Period, offset = 0, o: { account?: string; medio?: Medio; compartidos?: boolean } = {}): Promise<FlowExtra> {
    if (IS_DEMO) return api.flow(period, offset, o.account) as Promise<FlowExtra>;
    const r = rangoPeriodo(period, offset, new Date());
    const f = await call<FlowExtra>("GET", `/api/flow${qs({ period, ref: offset === 0 ? undefined : ymd(r.to), account: o.account, medio: o.medio, compartidos: o.compartidos ? "1" : undefined })}`);
    if (period !== "hoy" && period !== "7dias") return f;
    return { ...f, totals: { ...f.totals, budget_cents: enteros(f.totals.budget_cents) }, series: f.series.map((x) => ({ ...x, budget_cents: enteros(x.budget_cents) })) };
  },

  /** Transacciones con medio por tipo y origen. */
  transactions(q: TxQuery & { period: Period; offset?: number; medio?: Medio; source?: string; category?: string }): Promise<TxList> {
    if (IS_DEMO) { const { medio: _m, source: _s, category: _c, ...rest } = q; return api.transactions(rest); }
    const { offset = 0, period, ...rest } = q;
    if (offset === 0) return call("GET", `/api/transactions${qs({ period, ...rest })}`);
    const r = rangoPeriodo(period, offset, new Date());
    return call("GET", `/api/transactions${qs({ period: "custom", from: ymd(r.from), to: ymd(r.to), ...rest })}`);
  },

  async budgetsFull(month: string): Promise<BudgetsFull> {
    if (IS_DEMO) return vacioFull(await api.budgets(month));
    return call("GET", `/api/budgets/full${qs({ month })}`);
  },
  aplicarSugerencias(month: string, only?: string[]): Promise<{ ok: boolean; aplicadas: { category_id: string; name: string; from_cents: number; to_cents: number }[]; view: BudgetsFull }> {
    return call("POST", "/api/budgets/aplicar-sugerencias", { month, only });
  },
  putRegla(category_id: string, month_of_year: number, limit_cents: number, note?: string | null): Promise<{ ok: boolean }> {
    return call("PUT", "/api/budgets/regla", { category_id, month_of_year, limit_cents, note: note ?? null });
  },
  deleteRegla(id: string): Promise<{ ok: boolean }> { return call("DELETE", `/api/budgets/regla/${id}`); },
  deleteMes(month: string, category_id: string): Promise<{ ok: boolean }> { return call("DELETE", "/api/budgets/mes", { month, category_id }); },

  /** Foto del recibo: la imagen ya reducida en el navegador, en base64. */
  foto(b: { data: string; mime: "image/jpeg" | "image/png" | "image/webp"; caption?: string | null; account_id?: string | null }): Promise<{ ok: boolean; leida: boolean; mensaje: string; tx: Tx }> {
    return call("POST", "/api/transactions/foto", b);
  },

  /** Ruta del PDF del listado (la construye el frente reportes en /api/transacciones.pdf con los mismos filtros). */
  pdfUrl(q: { period: Period; offset?: number; type?: string; medio?: string; account?: string; q?: string }): string {
    const { offset = 0, period, ...rest } = q;
    if (offset === 0) return `/api/proxy/api/transacciones.pdf${qs({ period, ...rest })}`;
    const r = rangoPeriodo(period, offset, new Date());
    return `/api/proxy/api/transacciones.pdf${qs({ period: "custom", from: ymd(r.from), to: ymd(r.to), ...rest })}`;
  },
};

/** Reduce una imagen a ≤ 1280 px de lado y JPEG 0.82 para mandarla al API sin pasar del límite. */
export async function reducirImagen(file: File): Promise<{ data: string; mime: "image/jpeg" }> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => bad(new Error("No pude abrir la imagen")); i.src = url; });
    const k = Math.min(1, 1280 / Math.max(img.width, img.height));
    const c = document.createElement("canvas");
    c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
    c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
    const dataUrl = c.toDataURL("image/jpeg", 0.82);
    return { data: dataUrl.split(",")[1] ?? "", mime: "image/jpeg" };
  } finally { URL.revokeObjectURL(url); }
}
