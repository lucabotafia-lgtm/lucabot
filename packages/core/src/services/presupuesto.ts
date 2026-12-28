// Módulo onboarding · Presupuesto 50/30/20 y perfiles para arrancar (funciones puras, sin BD).
// Necesidades 50 % del ingreso (menos los pagos fijos, que ya son necesidades) · Gustos 30 % · Ahorro 20 % (informativo).
// El reparto entre categorías usa una tabla de pesos por perfil; las categorías que no están en la tabla reciben un peso base.
import type { Category, Nature } from '../types.js';

export type Perfil = 'estudiante' | 'familia' | 'profesional' | 'cero';

export interface PerfilDef {
  key: Perfil;
  emoji: string;
  label: string;
  hint: string;
  /** claves del catálogo de cuentas (BANKS del bot) que se preseleccionan */
  cuentas: string[];
  /** nombres de categorías globales que se ocultan */
  oculta: string[];
}

export const PERFILES: PerfilDef[] = [
  { key: 'estudiante', emoji: '🎓', label: 'Estudiante', hint: 'Yape y efectivo; sin vivienda ni cuotas', cuentas: ['yape', 'efectivo'], oculta: ['Vivienda', 'Mascotas', 'Cuotas y deudas'] },
  { key: 'familia', emoji: '👨‍👩‍👧', label: 'Familia', hint: 'BCP, Yape y efectivo; todas las categorías', cuentas: ['bcp', 'yape', 'efectivo'], oculta: [] },
  { key: 'profesional', emoji: '💼', label: 'Profesional', hint: 'BCP, Yape y BBVA; sin educación', cuentas: ['bcp', 'yape', 'bbva'], oculta: ['Educación'] },
  { key: 'cero', emoji: '⏭️', label: 'Empezar desde cero', hint: 'Sin preselección, tú eliges todo', cuentas: [], oculta: [] }
];
const HINT_GEN: Record<string, string> = { estudiante: 'Débito y efectivo; sin vivienda ni cuotas', familia: 'Débito, ahorro y efectivo; todas las categorías', profesional: 'Débito, billetera y efectivo; sin educación' };
const CUENTAS_GEN: Record<string, string[]> = { estudiante: ['g-debito', 'efectivo'], familia: ['g-debito', 'ahorro', 'efectivo'], profesional: ['g-debito', 'g-billetera', 'efectivo'] };
/** Los perfiles preseleccionan bancos del Perú; con otra moneda, cuentas genéricas */
export const perfilesPara = (currency: string): PerfilDef[] => (currency === 'PEN' ? PERFILES : PERFILES.map((p) => ({ ...p, hint: HINT_GEN[p.key] ?? p.hint, cuentas: CUENTAS_GEN[p.key] ?? p.cuentas })));
export const perfilByKey = (k: string | null | undefined): PerfilDef | null => PERFILES.find((p) => p.key === k) ?? null;

/** Pesos por perfil (relativos dentro de cada bloque). Comida es la mayor necesidad variable y Transporte la segunda. */
const PESOS: Record<Perfil, Record<string, number>> = {
  estudiante: { Comida: 50, Transporte: 30, Salud: 10, 'Cuidado personal': 10, Salidas: 35, Delivery: 25, Entretenimiento: 25, Ropa: 15 },
  familia: { Comida: 50, Transporte: 20, Salud: 15, 'Cuidado personal': 10, Mascotas: 5, Salidas: 30, Delivery: 20, Entretenimiento: 25, Ropa: 15, Regalos: 10 },
  profesional: { Comida: 45, Transporte: 30, Salud: 12, 'Cuidado personal': 13, Salidas: 35, Delivery: 25, Entretenimiento: 20, Ropa: 15, Tecnología: 5 },
  cero: { Comida: 45, Transporte: 30, Salud: 13, 'Cuidado personal': 12, Salidas: 30, Delivery: 25, Entretenimiento: 25, Ropa: 20 }
};
/** Categorías que no reciben tope automático (cajón de sastre o se controlan aparte) */
const SIN_TOPE = new Set(['Otros', 'Hormiga', 'Cuotas y deudas']);
// Solo reciben tope las categorías con peso en la tabla del perfil; las fijas (Vivienda, Servicios, Suscripciones…) no,
// porque esos montos ya van como pagos fijos (compromisos) y se restan del 50 %.

export interface CatIn { id: string; name: string; emoji?: string; nature: Nature | null; is_fixed?: boolean; parent_id?: string | null }
export interface PropuestaItem { category_id: string; name: string; emoji: string; nature: Nature; limit_cents: number }
export interface Propuesta {
  income_cents: number;
  fixed_cents: number;
  /** 50 % del ingreso (objetivo del bloque, incluye los pagos fijos) */
  necesidades_objetivo_cents: number;
  /** lo que se reparte entre categorías de necesidad = objetivo − pagos fijos (nunca negativo) */
  necesidades_cents: number;
  gustos_cents: number;
  ahorro_cents: number;
  items: PropuestaItem[];
  /** suma de todos los topes propuestos (lo que se guarda en budgets) */
  total_cents: number;
}

/** Redondea hacia arriba a soles enteros (céntimos múltiplo de 100). */
export const aSolesEnteros = (cents: number): number => Math.ceil(Math.max(0, cents) / 100) * 100;

/**
 * Reparte `monto` entre `cats` según los pesos del perfil; en soles enteros y ajustando el último para que cierre la suma.
 */
function repartir(monto: number, cats: CatIn[], pesos: Record<string, number>, nature: Nature): PropuestaItem[] {
  if (monto <= 0 || !cats.length) return [];
  const con = cats.filter((c) => (pesos[c.name] ?? 0) > 0);
  if (!con.length) return [];
  const w = con.map((c) => pesos[c.name]);
  const total = w.reduce((a, b) => a + b, 0);
  const items = con.map((c, i) => ({ category_id: c.id, name: c.name, emoji: c.emoji ?? '📦', nature, limit_cents: Math.floor((monto * w[i]) / total / 100) * 100 }));
  // el redondeo deja un resto: va a la categoría de mayor peso
  const asignado = items.reduce((a, b) => a + b.limit_cents, 0);
  const resto = monto - asignado;
  if (resto > 0) {
    let top = 0;
    for (let i = 1; i < w.length; i++) if (w[i] > w[top]) top = i;
    items[top].limit_cents += resto;
  }
  return items.filter((i) => i.limit_cents > 0);
}

/**
 * Propuesta 50/30/20. `categories` son las categorías de gasto visibles del usuario (planas o árbol: solo se usan las de primer nivel).
 * `fixed_cents` = suma de pagos fijos mensuales (ya son necesidades, se restan del 50 %).
 */
export function proponerPresupuesto(input: { income_cents: number; fixed_cents?: number; profile?: Perfil | null; categories: CatIn[] }): Propuesta {
  const income = Math.max(0, Math.round(input.income_cents || 0));
  const fixed = Math.max(0, Math.round(input.fixed_cents ?? 0));
  const perfil: Perfil = input.profile && PESOS[input.profile] ? input.profile : 'cero';
  const pesos = PESOS[perfil];
  const roots = input.categories.filter((c) => !c.parent_id && !c.is_fixed && !SIN_TOPE.has(c.name) && c.nature && c.nature !== 'ahorro');
  const necesidadesObjetivo = aSolesEnteros(income * 0.5);
  const gustos = aSolesEnteros(income * 0.3);
  const ahorro = Math.max(0, income - necesidadesObjetivo - gustos);
  const necesidades = Math.max(0, necesidadesObjetivo - aSolesEnteros(fixed));
  const items = [
    ...repartir(necesidades, roots.filter((c) => c.nature === 'necesidad'), pesos, 'necesidad'),
    ...repartir(gustos, roots.filter((c) => c.nature === 'gusto'), pesos, 'gusto')
  ];
  return {
    income_cents: income, fixed_cents: fixed,
    necesidades_objetivo_cents: necesidadesObjetivo, necesidades_cents: necesidades, gustos_cents: gustos, ahorro_cents: ahorro,
    items, total_cents: items.reduce((a, b) => a + b.limit_cents, 0)
  };
}

/** Ids de categorías globales que el perfil oculta (por nombre, solo de primer nivel y user_id null). */
export function categoriasOcultasPorPerfil(profile: Perfil | null | undefined, globales: Pick<Category, 'id' | 'name' | 'user_id' | 'parent_id'>[]): string[] {
  const p = perfilByKey(profile);
  if (!p || !p.oculta.length) return [];
  const names = new Set(p.oculta.map((n) => n.toLowerCase()));
  return globales.filter((c) => !c.user_id && !c.parent_id && names.has(c.name.toLowerCase())).map((c) => c.id);
}

// ---------- Meta principal ----------
export type MetaTipo = 'viaje' | 'casa' | 'estudios' | 'boda' | 'emergencia' | 'otra';
export const METAS: { key: MetaTipo; emoji: string; label: string }[] = [
  { key: 'viaje', emoji: '✈️', label: 'Viaje' }, { key: 'casa', emoji: '🏠', label: 'Casa' }, { key: 'estudios', emoji: '📚', label: 'Estudios' },
  { key: 'boda', emoji: '💍', label: 'Boda' }, { key: 'emergencia', emoji: '💎', label: 'Emergencia' }, { key: 'otra', emoji: '➕', label: 'Otra' }
];
export const metaByKey = (k: string | null | undefined) => METAS.find((m) => m.key === k) ?? null;

/** Meses que faltan desde `currentMonth` hasta `targetMonth` (ambos 'YYYY-MM'), mínimo 1. */
export function mesesRestantes(currentMonth: string, targetMonth: string): number {
  const [cy, cm] = currentMonth.slice(0, 7).split('-').map(Number);
  const [ty, tm] = targetMonth.slice(0, 7).split('-').map(Number);
  return Math.max(1, (ty - cy) * 12 + (tm - cm));
}

/** Aporte mensual sugerido = (monto − ahorrado) / meses restantes, redondeado hacia arriba a soles enteros. */
export function aporteMensualSugerido(targetCents: number, currentMonth: string, targetMonth: string, savedCents = 0): number {
  const falta = Math.max(0, targetCents - savedCents);
  return aSolesEnteros(falta / mesesRestantes(currentMonth, targetMonth));
}
