// Cliente del API del módulo notificaciones (Notificaciones, Configuración, Gamificación, Mi plan).
// Mismo mecanismo que lib/api.ts: /api/proxy/<ruta> con la cookie de sesión. En modo demo responde datos de muestra.
import type { Moneda } from "./moneda";
import { ApiFail, IS_DEMO } from "./api";

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api/proxy${path}`, { method, headers: body ? { "Content-Type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined, credentials: "same-origin" });
  if (res.status === 401 && typeof window !== "undefined") window.location.href = "/entrar/vencido?motivo=sesion";
  const text = await res.text();
  const json = text ? JSON.parse(text) : {};
  if (!res.ok) throw new ApiFail(res.status, json?.error?.code ?? "error", json?.error?.message ?? "Algo falló. Inténtalo de nuevo.");
  return json as T;
}
const d = async <T,>(v: T, ms = 200): Promise<T> => { await new Promise((r) => setTimeout(r, ms)); return v; };

// ---------- tipos ----------
export type NotifKind = "cierre_dia" | "cierre_semana" | "pago_proximo" | "pago_atrasado" | "presupuesto" | "reporte_mensual" | "meta_aporte" | "grupo" | "inversion" | "regla_48h" | "racha" | "medalla" | "liga" | "sistema"
  | "sugerencias" | "por_clasificar" | "compartido" | "prestamo_cobro" | "tarjeta_corte" | "sueldo" | "decision" | "seguimiento" | "ingreso_grande";
export type Notif = {
  id: string; kind: NotifKind; at: string; read: boolean; status: string; channel: "whatsapp" | "web";
  payload: { title: string; text: string; emoji?: string; href?: string; options?: { id: string; title: string }[]; data?: Record<string, unknown> };
};
export type Prefs = {
  cierre_dia: boolean; cierre_dia_hora: number; cierre_semana: boolean; presupuesto: boolean; pago_proximo: boolean; pago_atrasado: boolean;
  meta_aporte: boolean; inversiones: boolean; reporte_mensual: boolean; regla_48h: boolean; regla_48h_pct: number; gamificacion: boolean;
  sugerencias: boolean; ingreso_grande: boolean; compartidos: boolean; prestamos: boolean; tarjeta_corte: boolean; sueldo: boolean; por_clasificar: boolean;
};
export type PrefLabel = { key: keyof Prefs; label: string; detail: string };
export type Perfil = { id: string; name: string; phone: string; email: string | null; contact_phone: string | null; timezone: string; currency: string; fx_usd?: number; currency_locked?: boolean; income_variable: boolean; monthly_income_cents: number | null; pay_day?: number | null; day_close_hour: number; font_size: "normal" | "grande"; created_at: string };
export type ModuleItem = { key: string; label: string; emoji: string; hint: string; on: boolean };
export type Modules = { off: string[]; items: ModuleItem[] };
export type SessionInfo = { id: string; created_at: string; expires_at: string; last_seen_at: string | null; user_agent: string | null; current: boolean };
export type PlanKey = "free" | "pro" | "ultra";
export type PlanInfo = { key: PlanKey; name: string; price_cents: number; price_label: string; intro: string | null; features: string[] };
export type PlanView = {
  plan: PlanKey; effective: PlanKey; name: string; trial_until: string | null; trial_active: boolean; trial_used: boolean;
  plans: PlanInfo[]; free_limit: number; used_tx: number; remaining_tx: number | null; features: Record<string, boolean>;
  beta?: boolean; beta_text?: string; // beta abierta: nada se bloquea por plan
};
export type Config = { currencies?: Moneda[];  user: Perfil; settings: { modules_off: string[]; streak_record: number; plan: PlanKey; plan_trial_until: string | null }; modules: Modules; plan: PlanView };
export type League = { key: string; name: string; emoji: string; min: number; max: number | null };
export type Challenge = { id: string; name: string; kind: "sin_categoria" | "dias_verdes" | "tope_diario"; category_id: string | null; target_days: number; limit_cents: number | null; start_date: string; end_date: string; status: "en_curso" | "cumplido" | "fallido" | "abandonado"; points: number; progress: { done: number; target: number; failed: boolean; days_left: number } | null };
export type Rachas = { months: { month: string; days: { d: string; color: "verde" | "amarillo" | "rojo" | null; reg: boolean }[] }[]; greens: number; total: number; green_pct: number; record: number; registered_days: number };
export type Gami = {
  points: number; month_points: number; league: { league: League; next: League | null; points: number; to_next: number; pct: number }; leagues: League[];
  actions: { kind: string; label: string; points: number }[];
  streak: { current: number; record: number; record_at: string | null };
  registro_streak: { current: number; record: number };
  missions: { key: string; label: string; points: number; done: boolean; pending?: string }[]; weekend: boolean; weekend_multiplier: number;
  logros: { families: { key: string; name: string; emoji: string; unit: string; value: number; levels: { name: string; emoji: string; min: number; earned: boolean }[]; earned: number; next: { name: string; emoji: string; min: number } | null }[]; earned: number; total: number; next: { family: string; name: string; emoji: string; missing: number; unit: string } | null };
  month: { month: string; day: number; days_in_month: number; green_days: number; green_pct: number; budget_ok: boolean; day_colors: ("verde" | "amarillo" | "rojo")[] };
  medals: { id: string; month: string; medal: string; name: string; emoji: string; rule: string; detail: Record<string, number | boolean> }[];
  medal_defs: Record<string, { name: string; emoji: string; rule: string }>;
  challenges: Challenge[];
  ledger: { id: string; kind: string; points: number; ref: string | null; note: string | null; created_at: string }[];
};

// ---------- demo ----------
const DEMO_PLANS: PlanInfo[] = [
  { key: "free", name: "Free", price_cents: 0, price_label: "S/. 0", intro: null, features: ["WhatsApp completo", "50 transacciones al mes", "Metas, préstamos, calendario, presupuestos", "Web y app con un banner"] },
  { key: "pro", name: "Pro", price_cents: 1500, price_label: "S/. 15 / mes", intro: "Todo lo de Free, más:", features: ["Transacciones ilimitadas", "Sin anuncios", "Asesor IA: 10 consultas al mes", "Resumen anual compartible"] },
  { key: "ultra", name: "Ultra", price_cents: 2500, price_label: "S/. 25 / mes", intro: "Todo lo incluido en Pro, más:", features: ["Asesor IA ilimitado", "Compartidos hasta 5 personas", "Bot en tu grupo de WhatsApp", "Conciliación con el estado de cuenta", "Importar historial"] },
];
const DEMO_PLAN: PlanView = { plan: "pro", effective: "pro", name: "Pro", trial_until: null, trial_active: false, trial_used: false, plans: DEMO_PLANS, free_limit: 50, used_tx: 38, remaining_tx: null, features: { asesor: true, tx_ilimitadas: true, compartidos: false } };
const DEMO_PREFS: Prefs = { cierre_dia: true, cierre_dia_hora: 21, cierre_semana: true, presupuesto: true, pago_proximo: true, pago_atrasado: true, meta_aporte: true, inversiones: true, reporte_mensual: true, regla_48h: true, regla_48h_pct: 30, gamificacion: true, sugerencias: true, ingreso_grande: true, compartidos: true, prestamos: true, tarjeta_corte: true, sueldo: true, por_clasificar: true };
const DEMO_LABELS: PrefLabel[] = [
  { key: "cierre_dia", label: "Cierre del día", detail: "Cómo cerraste el día, a la hora que elijas" }, { key: "cierre_semana", label: "Cierre de semana", detail: "Domingo 20:00" },
  { key: "presupuesto", label: "Alertas de presupuesto", detail: "Al 70 % y 90 % (60 % y 80 % si tu ingreso varía)" }, { key: "pago_proximo", label: "Pagos próximos", detail: "1 día antes, 9:00" },
  { key: "pago_atrasado", label: "Pagos atrasados", detail: "Al día siguiente, 9:00" }, { key: "meta_aporte", label: "Metas: recordatorio de aporte", detail: "Día 2 de cada mes" },
  { key: "reporte_mensual", label: "Reporte mensual", detail: "Día 1, 9:00" }, { key: "regla_48h", label: "Regla de 48 h", detail: "Gasto grande: te sugiero esperar antes de decidir" }, { key: "gamificacion", label: "Rachas, medallas y ligas", detail: "Récords, medalla del mes y cambios de liga" },
];
const DEMO_NOTIFS: Notif[] = [
  { id: "n1", kind: "cierre_dia", at: "2026-04-15T21:00:00-05:00", read: false, status: "enviada", channel: "whatsapp", payload: { title: "Cerraste el día en verde: 45 de 75", emoji: "🌙", href: "/flujo?p=hoy", text: "🌙 Cierre de hoy · miércoles 15 abr\n🟢 Cerraste el día en verde: 45 de 75\n13 % menos que tu promedio diario (52)\n🟢🟢🔴🟢⚪⚪⚪ · 🔥 6 días en verde\nMañana: Netflix S/. 30.\n¡Buenas noches!", data: { spent_cents: 4500, goal_cents: 7500, color: "verde", streak: 6 } } },
  { id: "n2", kind: "presupuesto", at: "2026-04-15T13:10:00-05:00", read: false, status: "enviada", channel: "web", payload: { title: "Comida al 80 %", emoji: "🟡", href: "/presupuestos", text: "🟡 Comida al 80 % · S/. 320 de S/. 400\nTe quedan S/. 80 para 16 días (S/. 5 por día)." } },
  { id: "n3", kind: "pago_proximo", at: "2026-04-14T09:00:00-05:00", read: true, status: "enviada", channel: "whatsapp", payload: { title: "Mañana pagas Netflix S/. 30", emoji: "📅", href: "/mas#compromisos", text: "📅 Mañana vence\n📺 Netflix S/. 30\nYa está descontado de tu Libre para gastar." } },
  { id: "n4", kind: "cierre_semana", at: "2026-04-12T20:00:00-05:00", read: true, status: "enviada", channel: "whatsapp", payload: { title: "Semana: 380 en variables · 5 de 7 en verde", emoji: "📆", href: "/flujo?p=7dias", text: "📆 Cierre de semana · 6 abr al 12 abr\nGastaste S/. 380 en variables.\nSemana anterior 420: bajaste 10 % 👏\n🟢🟢🔴🟢🟢🟢🟡 · 5 en verde · 1 amarillo · 1 rojo" } },
];
const DEMO_GAMI: Gami = {
  points: 1240, month_points: 180, league: { league: { key: "ahorrador", name: "Ahorrador", emoji: "🥉", min: 500, max: 1500 }, next: { key: "inversor1", name: "Inversor I", emoji: "🥈", min: 1500, max: 3500 }, points: 1240, to_next: 260, pct: 74 },
  leagues: [{ key: "aprendiz", name: "Aprendiz", emoji: "🌱", min: 0, max: 500 }, { key: "ahorrador", name: "Ahorrador", emoji: "🥉", min: 500, max: 1500 }, { key: "inversor1", name: "Inversor I", emoji: "🥈", min: 1500, max: 3500 }, { key: "inversor2", name: "Inversor II", emoji: "🥇", min: 3500, max: 7000 }, { key: "inversor3", name: "Inversor III", emoji: "💎", min: 7000, max: 12500 }, { key: "elite", name: "Élite", emoji: "⭐", min: 12500, max: 25000 }, { key: "magnate", name: "Magnate", emoji: "👑", min: 25000, max: null }],
  actions: [{ kind: "registro", label: "Registrar un gasto", points: 2 }, { kind: "dia_verde", label: "Día en verde", points: 10 }, { kind: "semana_verde", label: "Semana en verde (7 días seguidos)", points: 50 }, { kind: "presupuesto_armado", label: "Armar tu presupuesto del mes", points: 80 }, { kind: "presupuesto_cumplido", label: "Cumplir el presupuesto del mes", points: 80 }, { kind: "pago_a_tiempo", label: "Pagar un compromiso a tiempo", points: 20 }, { kind: "reto_cumplido", label: "Cumplir un reto", points: 20 }, { kind: "racha_record", label: "Nuevo récord de racha", points: 30 }, { kind: "meta_cumplida", label: "Completar una meta", points: 200 }],
  streak: { current: 6, record: 12, record_at: "2026-03-20" },
  registro_streak: { current: 27, record: 27 },
  missions: [{ key: "registro", label: "Registra tus gastos del día", points: 5, done: true }, { key: "dia_verde", label: "Mantente en verde", points: 10, done: false }, { key: "cero_delivery", label: "Cero delivery hoy", points: 15, done: false }], weekend: false, weekend_multiplier: 1.5,
  logros: { families: [], earned: 0, total: 24, next: null },
  month: { month: "2026-04", day: 15, days_in_month: 30, green_days: 12, green_pct: 80, budget_ok: true, day_colors: ["verde", "verde", "amarillo", "verde", "verde", "verde", "verde", "verde", "verde", "rojo", "verde", "verde", "amarillo", "verde", "verde"] },
  medals: [{ id: "m1", month: "2026-03-01", medal: "destacado", name: "Destacado", emoji: "🥈", rule: "60 % o más de días en verde", detail: { green_days: 20, days: 31, green_pct: 65 } }, { id: "m2", month: "2026-02-01", medal: "logrado", name: "Logrado", emoji: "🥉", rule: "40 % o más de días en verde", detail: { green_days: 13, days: 28, green_pct: 46 } }],
  medal_defs: { campeon: { name: "Campeón", emoji: "🥇", rule: "80 % o más de días en verde y presupuesto cumplido" }, destacado: { name: "Destacado", emoji: "🥈", rule: "60 % o más de días en verde" }, logrado: { name: "Logrado", emoji: "🥉", rule: "40 % o más de días en verde" }, resiliente: { name: "Resiliente", emoji: "🎯", rule: "Mes difícil, pero terminaste mejor de lo que empezaste" }, evolucionando: { name: "Evolucionando", emoji: "💪", rule: "Registraste todo el mes: el hábito ya está" } },
  challenges: [{ id: "c1", name: "7 días sin Delivery", kind: "sin_categoria", category_id: null, target_days: 7, limit_cents: null, start_date: "2026-04-12", end_date: "2026-04-18", status: "en_curso", points: 20, progress: { done: 4, target: 7, failed: false, days_left: 3 } }],
  ledger: [{ id: "l1", kind: "dia_verde", points: 10, ref: "2026-04-14", note: "Día en verde", created_at: "2026-04-14T21:00:00-05:00" }, { id: "l2", kind: "registro", points: 2, ref: "t1", note: "Gasto registrado", created_at: "2026-04-14T13:00:00-05:00" }],
};
const DEMO_PERFIL: Perfil = { id: "demo", name: "Brandon", phone: "51999000001", email: "brandon@correo.com", contact_phone: null, timezone: "America/Lima", currency: "PEN", income_variable: false, monthly_income_cents: 350000, day_close_hour: 21, font_size: "normal", created_at: "2026-01-10" };
const DEMO_MODULES: Modules = { off: ["tarjetas"], items: ([["metas", "Metas", "🏁", "Siempre recomendado"], ["calendario", "Calendario", "📆", ""], ["prestamos", "Préstamos", "🤝", "Si no prestas ni debes, apágalo"], ["tarjetas", "Tarjetas", "💳", "No usas crédito: apágalo"], ["patrimonio", "Patrimonio", "💎", ""], ["reportes", "Reportes", "📋", ""], ["asesor", "Asesor IA", "🧠", "Pro"], ["gamificacion", "Gamificación", "🏆", "Puntos, ligas y medallas"], ["compartidos", "Compartidos", "👥", "Ultra"], ["importar", "Importar", "📥", ""]] as [string, string, string, string][]).map(([key, label, emoji, hint]) => ({ key, label, emoji, hint, on: key !== "tarjetas" })) };

// ---------- API ----------
export const apiNotif = {
  list(q: { unread?: boolean; kind?: string } = {}): Promise<{ items: Notif[]; unread: number }> {
    if (IS_DEMO) return d({ items: DEMO_NOTIFS.filter((n) => (!q.unread || !n.read) && (!q.kind || n.kind === q.kind)), unread: DEMO_NOTIFS.filter((n) => !n.read).length });
    const p = new URLSearchParams(); if (q.unread) p.set("unread", "1"); if (q.kind) p.set("kind", q.kind);
    return call("GET", `/api/notificaciones${p.toString() ? `?${p}` : ""}`);
  },
  badge(): Promise<{ unread: number }> { return IS_DEMO ? d({ unread: 2 }, 50) : call("GET", "/api/notificaciones/badge"); },
  read(id?: string): Promise<{ ok: boolean; marked: number }> { return IS_DEMO ? d({ ok: true, marked: 1 }) : call("POST", "/api/notificaciones/leer", id ? { id } : {}); },
  prefs(): Promise<{ prefs: Prefs; labels: PrefLabel[]; defaults: Prefs }> { return IS_DEMO ? d({ prefs: DEMO_PREFS, labels: DEMO_LABELS, defaults: DEMO_PREFS }) : call("GET", "/api/notificaciones/preferencias"); },
  setPrefs(p: Partial<Prefs>): Promise<{ prefs: Prefs }> { return IS_DEMO ? d({ prefs: { ...DEMO_PREFS, ...p } }) : call("PUT", "/api/notificaciones/preferencias", p); },

  config(): Promise<Config> { return IS_DEMO ? d({ user: DEMO_PERFIL, settings: { modules_off: ["tarjetas"], streak_record: 12, plan: "pro", plan_trial_until: null }, modules: DEMO_MODULES, plan: DEMO_PLAN }) : call("GET", "/api/configuracion"); },
  patchConfig(b: Partial<Pick<Perfil, "name" | "email" | "contact_phone" | "timezone" | "font_size" | "income_variable" | "currency" | "monthly_income_cents" | "pay_day">> & { fx_usd?: number }): Promise<{ user: Perfil }> { return IS_DEMO ? d({ user: { ...DEMO_PERFIL, ...b } }) : call("PATCH", "/api/configuracion", b); },
  modules(): Promise<Modules> { return IS_DEMO ? d(DEMO_MODULES) : call("GET", "/api/configuracion/modulos"); },
  setModules(off: string[]): Promise<Modules> { return IS_DEMO ? d({ off, items: DEMO_MODULES.items.map((m) => ({ ...m, on: !off.includes(m.key) })) }) : call("PUT", "/api/configuracion/modulos", { off }); },
  sessions(): Promise<{ items: SessionInfo[] }> { return IS_DEMO ? d({ items: [{ id: "demo", created_at: "2026-04-01", expires_at: "2026-05-01", last_seen_at: "2026-04-15T10:00:00", user_agent: "Chrome · Android", current: true }] }) : call("GET", "/api/configuracion/sesiones"); },
  closeSessions(keep_current = true): Promise<{ ok: boolean; closed: number }> { return IS_DEMO ? d({ ok: true, closed: 1 }) : call("POST", "/api/configuracion/sesiones/cerrar-todas", { keep_current }); },
  exportUrl(): string { return "/api/proxy/api/configuracion/exportar"; },
  deleteAccount(step: "pedir" | "confirmar", b: { code?: string; confirm?: string } = {}): Promise<{ ok: boolean; sent_to?: string; deleted?: boolean }> { return IS_DEMO ? d({ ok: true, sent_to: "WhatsApp (demo)", deleted: step === "confirmar" }) : call("POST", "/api/configuracion/borrar-cuenta", { step, ...b }); },

  gami(): Promise<Gami> { return IS_DEMO ? d(DEMO_GAMI, 300) : call("GET", "/api/gamificacion"); },
  rachas(): Promise<Rachas> { return IS_DEMO ? d({ months: [], greens: 0, total: 0, green_pct: 0, record: 12, registered_days: 0 }, 200) : call("GET", "/api/gamificacion/rachas"); },
  createChallenge(b: { kind: Challenge["kind"]; category_id?: string | null; target_days?: number; limit_cents?: number | null; name?: string }): Promise<Challenge> {
    const base: Challenge = DEMO_GAMI.challenges[0]!;
    return IS_DEMO ? d<Challenge>({ ...base, id: `c${Date.now()}`, name: b.name ?? "Nuevo reto", kind: b.kind, progress: { done: 0, target: b.target_days ?? 7, failed: false, days_left: (b.target_days ?? 7) - 1 } }) : call("POST", "/api/gamificacion/retos", b);
  },
  abandonChallenge(id: string): Promise<Challenge> { return IS_DEMO ? d<Challenge>({ ...DEMO_GAMI.challenges[0]!, id, status: "abandonado" }) : call("POST", `/api/gamificacion/retos/${id}/abandonar`); },

  plan(): Promise<PlanView> { return IS_DEMO ? d(DEMO_PLAN) : call("GET", "/api/plan"); },
  tryPro(): Promise<PlanView> { return IS_DEMO ? d({ ...DEMO_PLAN, trial_active: true, trial_until: "2026-04-22" }) : call("POST", "/api/plan/probar"); },
  changePlan(plan: PlanKey): Promise<PlanView> { return IS_DEMO ? d({ ...DEMO_PLAN, plan, effective: plan }) : call("POST", "/api/plan/cambiar", { plan }); },
};

/** Ajustes locales de apariencia (R7.1 ocultar importes, tamaño de letra). Se aplican como atributos en <html>. */
export const AJUSTES = {
  ocultar: { key: "lb_ocultar", attr: "data-ocultar" },
  letra: { key: "lb_letra", attr: "data-letra" },
};
export function leerAjuste(k: keyof typeof AJUSTES): string | null { try { return localStorage.getItem(AJUSTES[k].key); } catch { return null; } }
export function fijarAjuste(k: keyof typeof AJUSTES, v: string | null) {
  try { if (v) localStorage.setItem(AJUSTES[k].key, v); else localStorage.removeItem(AJUSTES[k].key); } catch { /* sin storage */ }
  const root = document.documentElement;
  if (v) root.setAttribute(AJUSTES[k].attr, v); else root.removeAttribute(AJUSTES[k].attr);
  window.dispatchEvent(new Event("lb:ajustes"));
}
export { AJUSTES_BOOT } from "./ajustes-boot";

/** ¿Está prendido el módulo para este usuario? Espejo de `isModuleOn` del core, para el menú Más (lo conecta el integrador). */
export function isModuleOn(modulesOff: string[] | undefined, key: string): boolean {
  const fixed = ["home", "transacciones", "flujo", "presupuestos", "notificaciones", "categorias", "configuracion", "plan", "cuentas"];
  return fixed.includes(key) || !(modulesOff ?? []).includes(key);
}
