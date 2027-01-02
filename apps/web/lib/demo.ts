// Datos de ejemplo (modo demo, NEXT_PUBLIC_DEMO=1) con la misma forma del contrato docs/API.md.
// "Hoy" en la demo es el miércoles 15 de abril de 2026, igual que el Preview v39.
// Todo vive en memoria: las ediciones duran mientras la pestaña esté abierta.

import type {
  Account, Budgets, BudgetItem, Category, Commitment, Flow, Goal, Home, Period, Tx, TxInput, TxList, TxQuery, User,
} from "./types";
import { colorPct, mensajePresupuesto, mesNombre, periodoDeHora, soles } from "./format";

export const DEMO_TODAY = new Date(2026, 3, 15, 14, 20, 0); // miércoles 15 de abril de 2026

export const demoUser: User = {
  id: "u_demo",
  name: "Brandon",
  phone: "+51 999 000 001",
  currency: "PEN",
  timezone: "America/Lima",
  income_variable: false,
  plan: "pro",
};

/* ---------- catálogos ---------- */

export const demoAccounts: Account[] = [
  { id: "a_efe", name: "Efectivo", bank: "", type: "efectivo", purpose: "gastar", emoji: "💵", balance_cents: 35000, currency: "PEN" },
  { id: "a_yape", name: "Yape", bank: "BCP", type: "billetera", purpose: "gastar", emoji: "📱", balance_cents: 23000, currency: "PEN" },
  { id: "a_bcp", name: "Débito BCP", bank: "BCP", type: "debito", purpose: "gastar", emoji: "💳", balance_cents: 162000, currency: "PEN" },
  { id: "a_bbva", name: "BBVA Black", bank: "BBVA", type: "credito", purpose: "gastar", emoji: "💳", balance_cents: -183900, currency: "PEN" },
  { id: "a_aho", name: "Ahorro BCP", bank: "BCP", type: "ahorro", purpose: "guardar", emoji: "🏦", balance_cents: 300000, currency: "PEN" },
];

const cat = (id: string, name: string, emoji: string, is_fixed = false, kind: "gasto" | "ingreso" = "gasto"): Category =>
  ({ id, name, emoji, kind, is_fixed, parent_id: null });

export const demoCategories: Category[] = [
  cat("c_comida", "Comida", "🍔"),
  cat("c_super", "Supermercado", "🛒"),
  cat("c_trans", "Transporte", "🚗"),
  cat("c_deliv", "Delivery", "📦"),
  cat("c_entre", "Entretenimiento", "🎬"),
  cat("c_ropa", "Ropa", "👕"),
  cat("c_cuid", "Cuidado personal", "💇"),
  cat("c_salud", "Salud", "💊"),
  cat("c_edu", "Educación", "🎓"),
  cat("c_regalos", "Regalos", "🎁"),
  cat("c_viv", "Vivienda", "🏠", true),
  cat("c_sumi", "Suministros", "💡", true),
  cat("c_susc", "Suscripciones", "📺", true),
  cat("c_cuotas", "Cuotas", "🕶️", true),
  cat("c_sueldo", "Sueldo", "💼", false, "ingreso"),
  cat("c_aportes", "Aportes de otros", "🎁", false, "ingreso"),
  cat("c_reint", "Reintegros", "↩️", false, "ingreso"),
  cat("c_otros_ing", "Otros ingresos", "💰", false, "ingreso"),
];

export const demoGoals: Goal[] = [
  { id: "g_emer", name: "Fondo de emergencia", emoji: "💎", target_cents: 600000, saved_cents: 300000, monthly_cents: 15000, next_date: "2026-05-02", priority: 1 },
  { id: "g_cusco", name: "Viaje a Cusco", emoji: "✈️", target_cents: 200000, saved_cents: 130000, monthly_cents: 20000, next_date: "2026-05-02", priority: 2 },
  { id: "g_casa", name: "Inicial casa", emoji: "🏠", target_cents: 5000000, saved_cents: 900000, monthly_cents: 20000, next_date: "2026-05-04", priority: 3 },
];

export let demoCommitments: Commitment[] = [
  { id: "k_alq", name: "Alquiler", emoji: "🏠", amount_cents: 140000, due_date: "2026-04-21", paid: false },
  { id: "k_ray", name: "Cuota Rayban 3/6", emoji: "🕶️", amount_cents: 11300, due_date: "2026-04-25", paid: false },
  { id: "k_bbva", name: "Pago tarjeta BBVA", emoji: "💳", amount_cents: 28000, due_date: "2026-05-05", paid: false },
  { id: "k_luz", name: "Luz", emoji: "💡", amount_cents: 7700, due_date: "2026-04-03", paid: true },
  { id: "k_net", name: "Netflix", emoji: "📺", amount_cents: 3000, due_date: "2026-04-13", paid: true },
  { id: "k_gym", name: "Gimnasio", emoji: "🏋️", amount_cents: 34000, due_date: "2026-04-01", paid: true },
];

/* ---------- transacciones ---------- */

const A = Object.fromEntries(demoAccounts.map((a) => [a.id, a])) as Record<string, Account>;
const C = Object.fromEntries(demoCategories.map((c) => [c.id, c])) as Record<string, Category>;

const ref = (a: Account) => ({ id: a.id, name: a.name, bank: a.bank, type: a.type });
const cref = (c: Category) => ({ id: c.id, name: c.name, emoji: c.emoji });

let seq = 1;
type Row = [day: number, time: string, type: Tx["type"], soles: number, acc: string, catId: string | null, merchant: string, source: Tx["source"], status?: Tx["status"], to?: string];

const rows: Row[] = [
  // 1 de abril
  [1, "9:00", "ingreso", 3500, "a_bcp", "c_sueldo", "Sueldo", "web"],
  [1, "10:30", "gasto", 340, "a_bcp", "c_cuid", "Gimnasio", "web"],
  // 2
  [2, "8:40", "gasto", 36, "a_yape", "c_trans", "Taxi", "whatsapp_texto"],
  [2, "21:10", "gasto", 170, "a_bbva", "c_edu", "Curso Udemy", "correo"],
  // 3
  [3, "9:15", "gasto", 77, "a_bcp", "c_sumi", "Luz", "web"],
  [3, "13:30", "gasto", 28, "a_yape", "c_comida", "Menú", "whatsapp_texto"],
  // 4
  [4, "12:20", "gasto", 22, "a_efe", "c_comida", "Almuerzo", "whatsapp_texto"],
  [4, "17:00", "gasto", 180, "a_bbva", "c_ropa", "Zara", "correo"],
  [4, "20:30", "gasto", 50, "a_bbva", "c_entre", "Bowling", "whatsapp_texto"],
  // 5
  [5, "11:00", "ingreso", 120, "a_yape", "c_aportes", "Aporte mamá", "whatsapp_texto"],
  [5, "18:40", "gasto", 39, "a_bcp", "c_super", "Metro", "whatsapp_foto"],
  // 6
  [6, "8:00", "gasto", 80, "a_bbva", "c_trans", "Gasolina", "whatsapp_foto"],
  [6, "13:10", "gasto", 18, "a_yape", "c_comida", "Sándwich", "whatsapp_texto"],
  [6, "19:00", "gasto", 60, "a_efe", "c_cuid", "Barbería", "whatsapp_texto"],
  // 7
  [7, "16:00", "gasto", 150, "a_bcp", "c_salud", "Dentista", "web"],
  [7, "21:00", "gasto", 42, "a_bbva", "c_deliv", "Rappi", "correo"],
  // 8
  [8, "21:30", "gasto", 96, "a_bbva", "c_comida", "Edo Sushi", "correo"],
  // 9
  [9, "9:10", "transferencia", 200, "a_bcp", null, "Retiro de efectivo", "web", "confirmada", "a_efe"],
  [9, "12:00", "ingreso", 37, "a_yape", "c_reint", "Reintegro Juan", "whatsapp_texto"],
  [9, "13:20", "gasto", 38, "a_yape", "c_comida", "Menú", "whatsapp_texto"],
  [9, "19:30", "gasto", 100, "a_bbva", "c_ropa", "Adidas", "correo"],
  // 10
  [10, "10:00", "gasto", 113, "a_bbva", "c_cuotas", "Cuota Rayban 2/6", "correo"],
  [10, "13:00", "gasto", 36, "a_bcp", "c_comida", "Almuerzo", "whatsapp_foto"],
  [10, "18:30", "gasto", 15, "a_yape", "c_trans", "Taxi", "whatsapp_texto"],
  // 11
  [11, "14:00", "gasto", 55, "a_bcp", "c_comida", "Pardos", "whatsapp_foto"],
  [11, "20:00", "gasto", 40, "a_bbva", "c_entre", "Cine", "whatsapp_texto"],
  // 12
  [12, "11:30", "gasto", 86, "a_bcp", "c_super", "Plaza Vea", "whatsapp_foto"],
  [12, "15:00", "gasto", 24, "a_yape", "c_trans", "Uber", "whatsapp_texto"],
  [12, "21:15", "gasto", 38, "a_bbva", "c_deliv", "PedidosYa", "correo"],
  // 13
  [13, "7:50", "gasto", 30, "a_bbva", "c_susc", "Netflix", "correo"],
  [13, "16:40", "gasto", 20, "a_yape", null, "Yape", "whatsapp_texto", "por_clasificar"],
  // 14
  [14, "8:30", "gasto", 22, "a_yape", "c_trans", "Taxi", "whatsapp_texto"],
  [14, "10:00", "transferencia", 500, "a_bcp", null, "Pasé a Ahorro BCP", "web", "confirmada", "a_aho"],
  [14, "17:20", "gasto", 40, "a_efe", null, "Tienda", "whatsapp_texto", "por_clasificar"],
  [14, "19:40", "gasto", 35, "a_yape", null, "Yape a Juan Pérez", "whatsapp_texto", "por_clasificar"],
  [14, "21:00", "gasto", 30, "a_bbva", "c_deliv", "Rappi", "correo"],
  // 15 (hoy)
  [15, "8:12", "gasto", 12, "a_yape", "c_comida", "Café Starbucks", "whatsapp_foto"],
  [15, "9:40", "gasto", 18, "a_bbva", "c_trans", "Uber al centro", "web"],
  [15, "13:05", "gasto", 15, "a_bcp", "c_comida", "Almuerzo", "whatsapp_foto"],
  // por confirmar (nota de voz de las 13:10)
  [15, "13:12", "gasto", 12, "a_yape", "c_comida", "Café", "whatsapp_audio", "por_confirmar"],
  [15, "13:11", "gasto", 18, "a_yape", "c_trans", "Taxi", "whatsapp_audio", "por_confirmar"],
  [15, "13:10", "gasto", 25, "a_bcp", "c_comida", "Almuerzo", "whatsapp_audio", "por_confirmar"],
];

function mk(r: Row): Tx {
  const [day, time, type, s, acc, catId, merchant, source, status = "confirmada", to] = r;
  const [h, m] = time.split(":").map(Number);
  const d = new Date(2026, 3, day, h ?? 0, m ?? 0, 0);
  const account = A[acc];
  const c = catId ? C[catId] : undefined;
  return {
    id: `t_${String(seq++).padStart(3, "0")}`,
    type,
    amount_cents: Math.round(s * 100),
    currency: "PEN",
    amount_home_cents: Math.round(s * 100),
    account: account ? ref(account) : null,
    to_account: to && A[to] ? ref(A[to] as Account) : null,
    category: c ? cref(c) : null,
    merchant,
    note: null,
    occurred_at: isoLocal(d),
    status,
    source,
    person_tag: null,
  };
}

export function isoLocal(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

export let demoTxs: Tx[] = rows.map(mk).sort((a, b) => (a.occurred_at < b.occurred_at ? 1 : -1));

/* ---------- presupuestos ---------- */

export const demoLimits: Record<string, number> = {
  c_comida: 40000, c_super: 20000, c_trans: 30000, c_deliv: 10000, c_entre: 15000, c_ropa: 30000,
  c_cuid: 50000, c_salud: 20000, c_edu: 20000, c_regalos: 10000, c_viv: 140000, c_sumi: 8000, c_susc: 3000, c_cuotas: 11300,
};

/* ---------- helpers de periodo ---------- */

function sameDay(a: Date, b: Date) {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}
function addDays(d: Date, n: number) { const x = new Date(d); x.setDate(x.getDate() + n); return x; }

export function rangoPeriodo(period: Period, offset = 0, today = DEMO_TODAY): { from: Date; to: Date; label: string; prev_label: string } {
  if (period === "hoy") {
    const d = addDays(today, offset);
    return { from: startOf(d), to: endOf(d), label: offset === 0 ? "Hoy" : etiqueta(d), prev_label: "ayer" };
  }
  if (period === "7dias") {
    const to = addDays(today, offset * 7);
    const from = addDays(to, -6);
    return { from: startOf(from), to: endOf(to), label: `${from.getDate()} al ${to.getDate()} de ${mesNombre(to.getMonth())}`, prev_label: "semana pasada" };
  }
  if (period === "mes") {
    const d = new Date(today.getFullYear(), today.getMonth() + offset, 1);
    const end = new Date(d.getFullYear(), d.getMonth() + 1, 0);
    const prev = new Date(d.getFullYear(), d.getMonth() - 1, 1);
    return { from: startOf(d), to: endOf(end), label: `${cap(mesNombre(d.getMonth()))} ${d.getFullYear()}`, prev_label: mesNombre(prev.getMonth()) };
  }
  const y = today.getFullYear() + offset;
  return { from: new Date(y, 0, 1), to: new Date(y, 11, 31, 23, 59, 59), label: String(y), prev_label: String(y - 1) };
}
const startOf = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const endOf = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59);
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const etiqueta = (d: Date) => `${d.getDate()} de ${mesNombre(d.getMonth())}`;

/* ---------- API demo ---------- */

export function demoHome(): Home {
  const today = DEMO_TODAY;
  const inMonth = demoTxs.filter((t) => new Date(t.occurred_at).getMonth() === today.getMonth() && t.status !== "por_confirmar");
  const income = inMonth.filter((t) => t.type === "ingreso").reduce((s, t) => s + t.amount_home_cents, 0);
  const expense = inMonth.filter((t) => t.type === "gasto").reduce((s, t) => s + t.amount_home_cents, 0);
  const disponible = demoAccounts.filter((a) => a.purpose === "gastar" && a.type !== "credito").reduce((s, a) => s + a.balance_cents, 0);
  const ahorrado = demoAccounts.filter((a) => a.purpose === "guardar").reduce((s, a) => s + a.balance_cents, 0);
  const pendientes = demoCommitments.filter((k) => !k.paid);
  const compPend = pendientes.reduce((s, k) => s + k.amount_cents, 0);
  const metasPlan = 20000; // aporte a Cusco planeado y no hecho
  const libre = disponible - compPend - metasPlan; // 2,200 − 1,793 − 200 = 207
  const daysLeft = 30 - today.getDate() + 1; // 16 → el Preview aprobado dice 15: se cuenta hasta el 29 porque el 30 cae el aporte
  const dl = 15;
  const todayTx = demoTxs.filter((t) => t.type === "gasto" && t.status === "confirmada" && sameDay(new Date(t.occurred_at), today) && !C[t.category?.id ?? ""]?.is_fixed);
  const spentToday = todayTx.reduce((s, t) => s + t.amount_home_cents, 0);
  const goal = 7500;
  const pctToday = Math.round((spentToday / goal) * 100);
  const budgetTotal = Object.values(demoLimits).reduce((s, v) => s + v, 0);
  const budgetUsed = inMonth.filter((t) => t.type === "gasto" && t.category).reduce((s, t) => s + t.amount_home_cents, 0);
  const porConfirmar = demoTxs.filter((t) => t.status === "por_confirmar").length;
  const porClasificar = demoTxs.filter((t) => t.status === "por_clasificar").length;
  const curve = [154400, 150000, 143000, 139000, 132000, 125000, 120000, 112000, 103000, 98000, 90000, 76000, 64000, 52000, 42000, libre]
    .map((v, i) => ({ day: i, libre_cents: v }));
  const fc = Array.from({ length: 16 }, (_, i) => ({ day: 15 + i, libre_cents: Math.round(libre - (libre / 15) * i) }));
  void daysLeft;
  return {
    user: demoUser,
    greeting: { text: "", period: periodoDeHora(new Date().getHours()) },
    month: {
      label: "abril",
      day: 15, days_in_month: 30, days_left: dl,
      libre_cents: libre,
      libre_per_day_cents: Math.floor(libre / dl),
      libre_month_start_cents: 154400,
      libre_used_pct: 42,
      income_cents: income, expense_cents: expense, saving_cents: 50000,
      budget_total_cents: budgetTotal, budget_used_cents: budgetUsed, budget_pct: Math.round((budgetUsed / budgetTotal) * 100),
      status: { color: "verde", title: "Vas ganando el mes", detail: "150 bajo presupuesto · a este ritmo te sobran 320" },
      curve, curve_forecast: fc, red_days: [3, 8, 11],
    },
    today: {
      spent_cents: spentToday, goal_cents: goal, has_goal: true, pct: pctToday, color: colorPct(pctToday), left_cents: goal - spentToday,
      streak_days: 6,
      week: [
        { weekday: "L", color: "verde", is_today: false },
        { weekday: "M", color: "verde", is_today: false },
        { weekday: "X", color: "verde", is_today: true },
        { weekday: "J", color: null, is_today: false },
        { weekday: "V", color: null, is_today: false },
        { weekday: "S", color: null, is_today: false },
        { weekday: "D", color: null, is_today: false },
      ],
    },
    pending: {
      por_confirmar: porConfirmar, por_clasificar: porClasificar, total: porConfirmar + porClasificar,
      card_payment: { name: "BBVA Black", due_in_days: 20, amount_cents: 183900 },
    },
    money: { disponible_cents: disponible, ahorrado_cents: ahorrado, total_cents: disponible + ahorrado },
    commitments: pendientes.slice(0, 3),
    commitments_total: pendientes.length,
    gamification: { level_name: "Inversor III", points: 7250, streak_days: 12, record_days: 21, level_pct: 72 },
  };
}

export function demoTransactions(q: TxQuery = {}): TxList {
  const period = (q.period ?? "mes") as Period;
  const { from, to } = rangoPeriodo(period === ("custom" as Period) ? "mes" : period, q.offset ?? 0);
  let items = demoTxs.filter((t) => {
    const d = new Date(t.occurred_at);
    if (t.status === "por_confirmar") return q.status === "por_confirmar";
    return d >= from && d <= to;
  });
  if (q.status) items = items.filter((t) => t.status === q.status);
  if (q.type && q.type !== "todo") items = items.filter((t) => t.type === q.type);
  if (q.account) items = items.filter((t) => t.account?.id === q.account || t.to_account?.id === q.account);
  if (q.q) {
    const s = q.q.toLowerCase();
    items = items.filter((t) => [t.merchant, t.payee, t.note, t.category?.name, t.account?.name].some((x) => x?.toLowerCase().includes(s)));
  }
  const total = items.filter((t) => t.type === "gasto").reduce((s, t) => s + t.amount_home_cents, 0);
  return { items, total_cents: total, count: items.length };
}

export function demoCreateTx(b: TxInput): Tx {
  const account = b.account_id ? A[b.account_id] : undefined;
  const to = b.to_account_id ? A[b.to_account_id] : undefined;
  const c = b.category_id ? C[b.category_id] : undefined;
  const tx: Tx = {
    id: `t_${String(seq++).padStart(3, "0")}`,
    type: b.type,
    amount_cents: b.amount_cents,
    currency: b.currency ?? "PEN",
    amount_home_cents: b.currency === "USD" ? Math.round(b.amount_cents * 3.78) : b.amount_cents,
    account: account ? ref(account) : null,
    to_account: to ? ref(to) : null,
    ...(b.passthrough ? { passthrough: true } : {}),
    category: c ? cref(c) : null,
    merchant: b.merchant ?? null,
    payee: b.payee ?? null,
    note: b.note ?? null,
    occurred_at: b.occurred_at ?? isoLocal(DEMO_TODAY),
    status: b.status ?? "confirmada",
    source: "web",
    person_tag: null,
  };
  demoTxs = [tx, ...demoTxs].sort((a, b2) => (a.occurred_at < b2.occurred_at ? 1 : -1));
  if (b.passthrough) { if (account) account.balance_cents -= tx.amount_home_cents; if (to) to.balance_cents += tx.amount_home_cents; }
  else if (account) {
    if (b.type === "gasto") account.balance_cents -= tx.amount_home_cents;
    if (b.type === "ingreso") account.balance_cents += tx.amount_home_cents;
    if (b.type === "transferencia" && to) { account.balance_cents -= tx.amount_home_cents; to.balance_cents += tx.amount_home_cents; }
  }
  return tx;
}

export function demoPatchTx(id: string, b: Partial<TxInput>): Tx {
  const i = demoTxs.findIndex((t) => t.id === id);
  const old = demoTxs[i];
  if (!old) throw new Error("No encontré ese movimiento");
  const account = b.account_id !== undefined ? (b.account_id ? A[b.account_id] : undefined) : undefined;
  const c = b.category_id !== undefined ? (b.category_id ? C[b.category_id] : undefined) : undefined;
  const tx: Tx = {
    ...old,
    ...(b.type ? { type: b.type } : {}),
    ...(b.amount_cents !== undefined ? { amount_cents: b.amount_cents, amount_home_cents: b.amount_cents } : {}),
    ...(b.account_id !== undefined ? { account: account ? ref(account) : null } : {}),
    ...(b.category_id !== undefined ? { category: c ? cref(c) : null } : {}),
    ...(b.merchant !== undefined ? { merchant: b.merchant } : {}),
    ...(b.payee !== undefined ? { payee: b.payee } : {}),
    ...(b.note !== undefined ? { note: b.note } : {}),
    ...(b.occurred_at ? { occurred_at: b.occurred_at } : {}),
    ...(b.status ? { status: b.status } : {}),
  };
  if (tx.status === "por_clasificar" && tx.category) tx.status = "confirmada";
  demoTxs = demoTxs.map((t) => (t.id === id ? tx : t)).sort((a, b2) => (a.occurred_at < b2.occurred_at ? 1 : -1));
  return tx;
}

export function demoDeleteTx(id: string): void {
  demoTxs = demoTxs.filter((t) => t.id !== id);
}

export function demoConfirmAll(status: "por_confirmar"): { count: number } {
  let n = 0;
  demoTxs = demoTxs.map((t) => (t.status === status ? (n++, { ...t, status: "confirmada" as const }) : t));
  return { count: n };
}

export function demoBudgets(): Budgets {
  const inMonth = demoTxs.filter((t) => t.type === "gasto" && t.status !== "por_confirmar" && new Date(t.occurred_at).getMonth() === 3);
  const items: BudgetItem[] = Object.entries(demoLimits).map(([cid, limit]) => {
    const c = C[cid] as Category;
    const used = inMonth.filter((t) => t.category?.id === cid).reduce((s, t) => s + t.amount_home_cents, 0);
    const pct = limit ? Math.round((used / limit) * 100) : 0;
    const fijoPagado = c.is_fixed && used >= limit * 0.95 && used <= limit;
    const fijoPend = c.is_fixed && used === 0;
    return {
      category: { ...cref(c), is_fixed: c.is_fixed }, limit_cents: limit, used_cents: used, pct,
      color: fijoPagado || fijoPend ? "verde" : colorPct(pct),
      message: fijoPagado ? "Pagado ✓" : fijoPend ? "Pendiente" : mensajePresupuesto(pct, used, limit),
    };
  });
  const total = items.reduce((s, i) => s + i.limit_cents, 0);
  const used = items.reduce((s, i) => s + i.used_cents, 0);
  return { month: "2026-04", total_cents: total, used_cents: used, pct: Math.round((used / total) * 100), items };
}

export function demoPutBudget(category_id: string, limit_cents: number): Budgets {
  demoLimits[category_id] = limit_cents;
  return demoBudgets();
}

export function demoPayCommitment(id: string): Commitment {
  const k = demoCommitments.find((x) => x.id === id);
  if (!k) throw new Error("No encontré ese compromiso");
  k.paid = true;
  const bcp = A["a_bcp"];
  if (bcp) bcp.balance_cents -= k.amount_cents;
  demoCreateTx({ type: "gasto", amount_cents: k.amount_cents, account_id: "a_bcp", category_id: k.name.startsWith("Alquiler") ? "c_viv" : "c_cuotas", merchant: k.name });
  return k;
}

const YEAR_SERIES = [
  { label: "Ene", income: 350000, expense: 250000, saving: 50000 },
  { label: "Feb", income: 390000, expense: 260000, saving: 50000 },
  { label: "Mar", income: 470000, expense: 240000, saving: 70000 },
];

export function demoFlow(period: Period, offset = 0, account?: string): Flow {
  const { from, to, label, prev_label } = rangoPeriodo(period, offset);
  let txs = demoTxs.filter((t) => t.status !== "por_confirmar" && new Date(t.occurred_at) >= from && new Date(t.occurred_at) <= to);
  if (account) txs = txs.filter((t) => t.account?.id === account);
  const sum = (arr: Tx[], type: Tx["type"]) => arr.filter((t) => t.type === type).reduce((s, t) => s + t.amount_home_cents, 0);
  const saving = (arr: Tx[]) => arr.filter((t) => t.type === "transferencia" && t.to_account && A[t.to_account.id]?.purpose === "guardar").reduce((s, t) => s + t.amount_home_cents, 0);
  const budgetMonth = Object.values(demoLimits).reduce((s, v) => s + v, 0);
  const dailyBudget = 7500;

  let series: Flow["series"] = [];
  if (period === "anio") {
    series = [
      ...YEAR_SERIES.map((m) => ({ label: m.label, income_cents: m.income, expense_cents: m.expense, saving_cents: m.saving, budget_cents: budgetMonth })),
      { label: "Abr", income_cents: sum(txs, "ingreso"), expense_cents: sum(txs, "gasto"), saving_cents: saving(txs), budget_cents: budgetMonth, is_today: true },
    ];
  } else {
    const days: Date[] = [];
    for (let d = new Date(from); d <= to; d = addDays(d, 1)) days.push(new Date(d));
    series = days.map((d) => {
      const dt = txs.filter((t) => sameDay(new Date(t.occurred_at), d));
      return {
        label: period === "hoy" ? "Hoy" : period === "7dias" ? ["D", "L", "M", "X", "J", "V", "S"][d.getDay()] ?? "" : String(d.getDate()),
        income_cents: sum(dt, "ingreso"), expense_cents: sum(dt, "gasto"), saving_cents: saving(dt), budget_cents: dailyBudget,
        is_today: sameDay(d, DEMO_TODAY),
      };
    });
  }

  const totals = period === "anio"
    ? series.reduce((a, s) => ({ income_cents: a.income_cents + s.income_cents, expense_cents: a.expense_cents + s.expense_cents, saving_cents: a.saving_cents + s.saving_cents, budget_cents: a.budget_cents + s.budget_cents }), { income_cents: 0, expense_cents: 0, saving_cents: 0, budget_cents: 0 })
    : { income_cents: sum(txs, "ingreso"), expense_cents: sum(txs, "gasto"), saving_cents: saving(txs), budget_cents: period === "mes" ? budgetMonth : dailyBudget * series.length };

  const gastos = txs.filter((t) => t.type === "gasto");
  const totalG = totals.expense_cents || 1;
  const byCatMap = new Map<string, { category: Flow["by_category"][number]["category"]; amount: number }>();
  for (const t of gastos) {
    const key = t.category?.id ?? "sin";
    const cur = byCatMap.get(key) ?? { category: t.category ?? { id: "sin", name: "Sin clasificar", emoji: "❓" }, amount: 0 };
    cur.amount += t.amount_home_cents;
    byCatMap.set(key, cur);
  }
  if (period === "anio") {
    // Año: se agregan los meses previos de forma proporcional a abril (dato de ejemplo).
    for (const [, v] of byCatMap) v.amount = Math.round(v.amount * (totals.expense_cents / (sum(txs, "gasto") || 1)));
  }
  const by_category = [...byCatMap.values()].sort((a, b) => b.amount - a.amount)
    .map((v) => ({ category: v.category, amount_cents: v.amount, pct: Math.round((v.amount / totalG) * 100), budget_cents: demoLimits[v.category.id] }));

  const byAccMap = new Map<string, { account: Flow["by_account"][number]["account"]; amount: number }>();
  for (const t of gastos) {
    if (!t.account) continue;
    const cur = byAccMap.get(t.account.id) ?? { account: { id: t.account.id, name: t.account.name, bank: t.account.bank }, amount: 0 };
    cur.amount += t.amount_home_cents;
    byAccMap.set(t.account.id, cur);
  }
  const by_account = [...byAccMap.values()].sort((a, b) => b.amount - a.amount)
    .map((v) => ({ account: v.account, amount_cents: v.amount, pct: Math.round((v.amount / (sum(txs, "gasto") || 1)) * 100) }));

  const horm = gastos.filter((t) => t.amount_home_cents < 1500);
  const ingresos = txs.filter((t) => t.type === "ingreso");
  const incomeByType = new Map<string, { name: string; emoji: string; amount: number }>();
  for (const t of ingresos) {
    const k = t.category?.id ?? "otro";
    const cur = incomeByType.get(k) ?? { name: t.category?.name ?? "Otros", emoji: t.category?.emoji ?? "💰", amount: 0 };
    cur.amount += t.amount_home_cents;
    incomeByType.set(k, cur);
  }

  const statusByPeriod: Record<Period, Flow["status"]> = {
    hoy: { color: colorPct(Math.round((sum(txs, "gasto") / dailyBudget) * 100)), title: sum(txs, "gasto") >= dailyBudget * 0.9 ? (sum(txs, "gasto") > dailyBudget ? "Te pasaste hoy" : "Al límite de hoy") : sum(txs, "gasto") >= dailyBudget * 0.7 ? "Cerca de la meta" : "Dentro de meta", detail: `${soles(sum(txs, "gasto"))} de ${soles(dailyBudget)} · te quedan ${soles(Math.max(0, dailyBudget - sum(txs, "gasto")))} hoy` },
    "7dias": { color: "verde", title: "Semana tranquila", detail: `${soles(sum(txs, "gasto"))} en 7 días · promedio ${soles(Math.round(sum(txs, "gasto") / 7))} al día · meta ${soles(dailyBudget)}` },
    mes: { color: "verde", title: "Vas ganando el mes", detail: "Llevas S/. 150 bajo presupuesto · a este ritmo te sobran S/. 320" },
    anio: { color: "verde", title: "Año en positivo", detail: `Ahorro del año ${soles(totals.saving_cents)} · tasa ${Math.round((totals.saving_cents / (totals.income_cents || 1)) * 100)} %` },
  };

  return {
    period, label, prev_label, totals, series,
    libre_curve: period === "mes" ? [...demoHome().month.curve.map((c) => ({ ...c, forecast: false })), ...demoHome().month.curve_forecast.map((c) => ({ ...c, forecast: true }))] : undefined,
    by_category, by_account,
    rule_503020: period === "hoy" ? undefined : { necesidad_pct: 56, gusto_pct: 24, ahorro_pct: 20 },
    hormiga: { amount_cents: horm.reduce((s, t) => s + t.amount_home_cents, 0), count: horm.length },
    status: statusByPeriod[period],
    income_by_type: [...incomeByType.values()].map((v) => ({ name: v.name, emoji: v.emoji, amount_cents: v.amount })),
    day_timeline: period === "hoy"
      ? gastos.sort((a, b) => (a.occurred_at < b.occurred_at ? -1 : 1)).map((t) => ({ time: t.occurred_at.slice(11, 16).replace(/^0/, ""), label: t.merchant ?? t.category?.name ?? "Gasto", emoji: t.category?.emoji ?? "❓", amount_cents: t.amount_home_cents }))
      : undefined,
  };
}

export function resetDemoCommitments(list: Commitment[]) { demoCommitments = list; }
