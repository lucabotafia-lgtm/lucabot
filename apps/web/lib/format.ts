import { sym } from "./moneda";
// Formato: "S/. 1,234.50", fechas "miércoles 15 de abril".

const DIAS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
const MESES = [
  "enero", "febrero", "marzo", "abril", "mayo", "junio",
  "julio", "agosto", "setiembre", "octubre", "noviembre", "diciembre",
];
const MESES_CORTO = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "set", "oct", "nov", "dic"];

export function soles(cents: number, opts: { decimals?: "auto" | "always" | "never"; sign?: boolean } = {}): string {
  const { decimals = "always", sign = false } = opts; // 2 decimales en toda la app, para que los números cuadren uno debajo del otro
  const abs = Math.abs(cents);
  const hasCents = abs % 100 !== 0;
  const showDec = decimals === "always" || (decimals === "auto" && hasCents);
  const n = abs / 100;
  const body = n.toLocaleString("en-US", {
    minimumFractionDigits: showDec ? 2 : 0,
    maximumFractionDigits: showDec ? 2 : 0,
  });
  const prefix = sign ? (cents < 0 ? "−" : cents > 0 ? "+" : "") : cents < 0 ? "−" : "";
  return `${prefix}${sym()}\u00a0${body}`; // espacio que no se corta: "S/." nunca queda solo en un renglón
}

/** Solo el número, sin "S/.": "150.00". */
export function num(cents: number): string {
  return (Math.abs(cents) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** Ahorro con su signo siempre a la vista: "+S/. 300.00" si guardó, "−S/. 300.00" si retiró más de lo que guardó. */
export function conSigno(cents: number): string {
  return `${cents < 0 ? "" : "+"}${soles(cents)}`;
}

/** Como `num`, con el signo: "+300.00", "−300.00". */
export function numSigno(cents: number): string {
  return `${cents < 0 ? "−" : "+"}${num(cents)}`;
}

/** Número corto para ejes y barras de gráficos, donde no hay espacio: "407", "61.5". */
export function numEje(cents: number): string {
  const n = Math.abs(cents) / 100;
  return n.toLocaleString("en-US", { maximumFractionDigits: n % 1 ? 2 : 0 });
}

export function dolares(cents: number): string {
  return `US$ ${(Math.abs(cents) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function parseDate(iso: string): Date {
  // Acepta "YYYY-MM-DD" (fecha local) o ISO completo.
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) {
    const [y, m, d] = iso.split("-").map(Number);
    return new Date(y ?? 1970, (m ?? 1) - 1, d ?? 1);
  }
  return new Date(iso);
}

/** "miércoles 15 de abril" */
export function fechaLarga(d: Date | string): string {
  const x = typeof d === "string" ? parseDate(d) : d;
  return `${DIAS[x.getDay()]} ${x.getDate()} de ${MESES[x.getMonth()]}`;
}

/** "miércoles 15" */
export function diaSemanaNum(d: Date | string): string {
  const x = typeof d === "string" ? parseDate(d) : d;
  return `${DIAS[x.getDay()]} ${x.getDate()}`;
}

/** "21 abr" */
export function fechaCorta(d: Date | string): string {
  const x = typeof d === "string" ? parseDate(d) : d;
  return `${x.getDate()} ${MESES_CORTO[x.getMonth()]}`;
}

/** "15/04" */
export function fechaNum(d: Date | string): string {
  const x = typeof d === "string" ? parseDate(d) : d;
  return `${String(x.getDate()).padStart(2, "0")}/${String(x.getMonth() + 1).padStart(2, "0")}`;
}

/** "8:12" */
export function hora(d: Date | string): string {
  const x = typeof d === "string" ? parseDate(d) : d;
  return `${x.getHours()}:${String(x.getMinutes()).padStart(2, "0")}`;
}

export function mesNombre(i: number): string {
  return MESES[i] ?? "";
}

export function capitalizar(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function esHoy(d: Date | string, hoy: Date = new Date()): boolean {
  const x = typeof d === "string" ? parseDate(d) : d;
  return x.toDateString() === hoy.toDateString();
}

export function esAyer(d: Date | string, hoy: Date = new Date()): boolean {
  const x = typeof d === "string" ? parseDate(d) : d;
  const a = new Date(hoy);
  a.setDate(a.getDate() - 1);
  return x.toDateString() === a.toDateString();
}

/** Etiqueta de grupo por día: "Hoy · miércoles 15", "Ayer · martes 14", "lunes 13 de abril". */
export function etiquetaDia(d: Date | string, hoy: Date = new Date()): string {
  if (esHoy(d, hoy)) return `Hoy · ${diaSemanaNum(d)}`;
  if (esAyer(d, hoy)) return `Ayer · ${diaSemanaNum(d)}`;
  return fechaLarga(d);
}

export function saludo(period: "manana" | "tarde" | "noche"): { text: string; icon: string } {
  if (period === "manana") return { text: "Buenos días", icon: "☀️" };
  if (period === "tarde") return { text: "Buenas tardes", icon: "👋" };
  return { text: "Buenas noches", icon: "🌙" };
}

export function periodoDeHora(h: number): "manana" | "tarde" | "noche" {
  return h < 12 ? "manana" : h < 19 ? "tarde" : "noche";
}

export function colorPct(pct: number, variable = false): "verde" | "amarillo" | "rojo" {
  const [y, r] = variable ? [60, 80] : [70, 90];
  return pct >= r ? "rojo" : pct >= y ? "amarillo" : "verde";
}

export function semaforoEmoji(c: "verde" | "amarillo" | "rojo"): string {
  return c === "verde" ? "🟢" : c === "amarillo" ? "🟡" : "🔴";
}

export function mensajePresupuesto(pct: number, used: number, limit: number): string {
  if (used > limit) return `Excedido en ${soles(used - limit)}`;
  if (pct >= 90) return "Frena";
  if (pct >= 70) return "Baja el ritmo";
  return "Vas bien";
}

/** "1 movimiento" / "3 movimientos". Pasa el plural solo si no es sumar "s". */
export function plural(n: number, singular: string, pluralForm?: string): string {
  return `${n} ${n === 1 ? singular : (pluralForm ?? `${singular}s`)}`;
}

/** Título de un movimiento: lo que compró; si no lo dijo, la categoría. A quién le pagó va aparte. */
export function nombreTx(t: { type?: string; passthrough?: boolean; merchant: string | null; payee?: string | null; category?: { name: string } | null; note?: string | null }): string {
  if (t.passthrough) return t.merchant ?? "Plata de paso";
  return t.merchant ?? t.category?.name ?? (t.payee && t.type === "gasto" ? "Por clasificar" : t.payee) ?? (t.type === "transferencia" ? "Entre mis cuentas" : t.note ?? "Movimiento");
}

/** "hoy", "mañana", "en 16 días" o "venció" */
export function enDias(d: string): string {
  const h = new Date();
  const n = Math.round((Date.parse(d.slice(0, 10)) - Date.UTC(h.getFullYear(), h.getMonth(), h.getDate())) / 86400000);
  return n < 0 ? "venció" : n === 0 ? "hoy" : n === 1 ? "mañana" : `en ${n} días`;
}
