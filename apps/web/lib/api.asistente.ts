// Cliente del módulo "asistente": POST /api/asistente (una pregunta → una respuesta tipada), aprobar / rechazar / deshacer
// y los permisos de Configuración › Asistente (R7.8). Mismo proxy y manejo de errores que lib/api.ts.
import { ApiFail, IS_DEMO } from "./api";
import type { ApiError } from "./types";

export type AccionKey = "registrar" | "clasificar" | "mover" | "topes" | "metas" | "borrar" | "pagos";
export type PermisoModo = "solo" | "pregunta";
export type Accion =
  | { tipo: "navegar"; label: string; href: string }
  | { tipo: "enviar"; label: string; texto: string }
  | { tipo: "aprobar"; label: string; propuesta_id: string; solo?: number }
  | { tipo: "rechazar"; label: string; propuesta_id: string }
  | { tipo: "deshacer"; label: string; tx_ids: string[] }
  | { tipo: "asesor"; label: string; href: string };
export type PropuestaItem = {
  n: number; accion: AccionKey; tipo: "gasto" | "ingreso" | "transferencia"; descripcion: string; monto_cents: number; cuenta: string | null; categoria: string | null;
  fecha: string; mueve_plata: boolean; requiere_ok: boolean; aviso: string | null; tx_id?: string;
};
export type Respuesta =
  | { tipo: "navegar"; texto: string; href: string; acciones: Accion[] }
  | { tipo: "tarjeta"; texto: string; titulo: string; lineas: { a: string; b?: string }[]; acciones: Accion[] }
  | { tipo: "registro"; texto: string; propuesta: PropuestaItem; requiere_ok: boolean; propuesta_id?: string; tx_ids?: string[]; acciones: Accion[] }
  | { tipo: "cambios"; texto: string; items: PropuestaItem[]; requiere_ok: boolean; propuesta_id?: string; tx_ids?: string[]; acciones: Accion[] }
  | { tipo: "texto"; texto: string; acciones: Accion[]; esperando?: { monto_para: string; prefijo: string } };
export type AccionPermiso = { key: AccionKey; label: string; emoji: string; hint: string; default: PermisoModo; mueve_plata: boolean; modo: PermisoModo };
export type Permisos = { permisos: Record<AccionKey, PermisoModo>; acciones: AccionPermiso[] };

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api/proxy${path}`, { method, headers: body ? { "Content-Type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined, credentials: "same-origin" });
  if (res.status === 401 && typeof window !== "undefined") window.location.href = "/entrar/vencido?motivo=sesion";
  const text = await res.text();
  const json = text ? (JSON.parse(text) as T | ApiError) : ({} as T);
  if (!res.ok) { const e = json as ApiError; throw new ApiFail(res.status, e?.error?.code ?? "error", e?.error?.message ?? "Algo falló. Inténtalo de nuevo."); }
  return json as T;
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const d = async <T,>(v: T, ms = 250): Promise<T> => { await wait(ms); return v; };

const DEMO_ACCIONES: AccionPermiso[] = [
  { key: "registrar", label: "Registrar gastos e ingresos", emoji: "✍️", hint: '"café 12 con yape", "me pagaron 3500"', default: "solo", mueve_plata: false, modo: "solo" },
  { key: "clasificar", label: "Clasificar y corregir", emoji: "🏷️", hint: "categoría, monto o fecha de un movimiento", default: "solo", mueve_plata: false, modo: "solo" },
  { key: "mover", label: "Mover plata entre cuentas", emoji: "🔁", hint: '"pasé 500 a ahorro", retiros de cajero', default: "pregunta", mueve_plata: true, modo: "pregunta" },
  { key: "pagos", label: "Pagos de tarjeta y compromisos", emoji: "💳", hint: '"pagué 1000 de la tarjeta"', default: "pregunta", mueve_plata: true, modo: "pregunta" },
  { key: "topes", label: "Cambiar topes de presupuesto", emoji: "🎯", hint: '"sube comida a 900"', default: "pregunta", mueve_plata: false, modo: "pregunta" },
  { key: "metas", label: "Metas y aportes", emoji: "🏁", hint: "crear metas, aportar, adelantar", default: "pregunta", mueve_plata: true, modo: "pregunta" },
  { key: "borrar", label: "Borrar movimientos", emoji: "🗑️", hint: '"deshacer", "borra el último"', default: "pregunta", mueve_plata: false, modo: "pregunta" },
];
const demoPermisos = (): Permisos => ({ permisos: Object.fromEntries(DEMO_ACCIONES.map((a) => [a.key, a.modo])) as Record<AccionKey, PermisoModo>, acciones: DEMO_ACCIONES });

/** Respuestas de muestra para el modo demo (sin API): navegación, una tarjeta y un registro */
function demoResponder(texto: string): Respuesta {
  const t = texto.toLowerCase();
  if (/flujo/.test(t)) return { tipo: "navegar", texto: "Listo, te llevo a Flujo › Mes.", href: "/flujo?p=mes", acciones: [{ tipo: "navegar", label: "Abrir Flujo › Mes", href: "/flujo?p=mes" }] };
  if (/hoy/.test(t)) return { tipo: "tarjeta", texto: "Hoy llevas S/. 45 de 75, dentro de meta.", titulo: "Hoy · 3 gastos", lineas: [{ a: "☕ Café Starbucks · Yape", b: "S/. 12" }, { a: "🚗 Uber al centro · BBVA", b: "S/. 18" }, { a: "🍔 Almuerzo · BCP", b: "S/. 25" }], acciones: [{ tipo: "navegar", label: "Ver en Transacciones", href: "/transacciones?p=hoy" }] };
  if (/semestre/.test(t)) return { tipo: "texto", texto: "¿Cuál semestre?", acciones: [{ tipo: "enviar", label: "Últimos 6 meses", texto: "gastos de los últimos 6 meses" }, { tipo: "enviar", label: "Enero a junio", texto: "gastos de enero a junio" }] };
  if (/\d/.test(t)) return { tipo: "registro", texto: "Voy a registrar Almuerzo · S/. 25 · Yape · Comida. ¿Confirmo?", propuesta: { n: 1, accion: "registrar", tipo: "gasto", descripcion: "Almuerzo", monto_cents: 2500, cuenta: "Yape", categoria: "Comida › Almuerzo trabajo", fecha: "2026-04-15", mueve_plata: false, requiere_ok: true, aviso: null }, requiere_ok: true, propuesta_id: "demo", acciones: [{ tipo: "aprobar", label: "✅ Sí", propuesta_id: "demo" }, { tipo: "rechazar", label: "Cancelar", propuesta_id: "demo" }] };
  return { tipo: "texto", texto: "Modo demo: prueba \"dame el flujo del mes\", \"¿cuánto gasté hoy?\" o \"registra 25 de almuerzo con Yape\".", acciones: [] };
}

export const apiAsistente = {
  preguntar(body: { texto?: string; imagen?: { data: string; mime: string }; historial?: number }): Promise<Respuesta> {
    return IS_DEMO ? d(demoResponder(body.texto ?? "")) : call("POST", "/api/asistente", body);
  },
  aprobar(propuesta_id: string, solo?: number[]): Promise<Respuesta> {
    return IS_DEMO ? d({ tipo: "texto", texto: "✅ Registré Almuerzo · S/. 25 · Yape · Comida.\nHoy llevas S/. 70 de 75 🟡", acciones: [{ tipo: "deshacer", label: "Deshacer", tx_ids: [] }] } as Respuesta) : call("POST", "/api/asistente/aprobar", { propuesta_id, solo });
  },
  rechazar(propuesta_id: string): Promise<Respuesta> {
    return IS_DEMO ? d({ tipo: "texto", texto: "Ok, no hice nada.", acciones: [] } as Respuesta) : call("POST", "/api/asistente/rechazar", { propuesta_id });
  },
  deshacer(tx_ids: string[]): Promise<Respuesta> {
    return IS_DEMO ? d({ tipo: "texto", texto: "↩️ Listo, lo borré.", acciones: [] } as Respuesta) : call("POST", "/api/asistente/deshacer", { tx_ids });
  },
  permisos(): Promise<Permisos> { return IS_DEMO ? d(demoPermisos()) : call("GET", "/api/asistente/permisos"); },
  setPermisos(patch: Partial<Record<AccionKey, PermisoModo>>): Promise<Permisos> {
    if (IS_DEMO) { const p = demoPermisos(); for (const a of p.acciones) if (patch[a.key]) { a.modo = patch[a.key]!; p.permisos[a.key] = a.modo; } return d(p); }
    return call("PUT", "/api/asistente/permisos", patch);
  },
};
