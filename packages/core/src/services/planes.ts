// Planes Free / Pro / Ultra: matriz de funciones y helper `can(user, feature)`.
// Decisiones aprobadas P4/P4b/P4c/P5: "Todo lo de Free, más:" / "Todo lo incluido en Pro, más:"; invitados manejan su propio plan;
// candados visibles en Free con el nombre del plan; contador de transacciones restantes en Free (50 al mes).
import type { Plan } from '../types.js';

export const FREE_TX_LIMIT = 50;          // transacciones al mes en Free
export const PRO_ASESOR_LIMIT = 10;       // consultas al Asesor IA al mes en Pro
export const ULTRA_COMPARTIDOS_MAX = 5;   // personas en Compartidos (Ultra)
export const TRIAL_DAYS = 7;
/** Beta abierta: nada se bloquea por plan; /plan y la web lo dicen. Cuando lleguen los cobros, pasa a false. */
export const BETA_ABIERTA = true;
export const BETA_TEXT = 'En la beta todo está incluido';

export type Feature =
  | 'whatsapp'            // bot completo
  | 'tx_ilimitadas'       // sin tope de 50 al mes
  | 'sin_anuncios'        // web sin banner
  | 'asesor'              // Asesor IA (Pro: 10 al mes, Ultra: ilimitado)
  | 'asesor_ilimitado'
  | 'resumen_anual'
  | 'metas' | 'prestamos' | 'calendario' | 'presupuestos' | 'reportes' | 'notificaciones' | 'gamificacion'
  | 'compartidos'         // hasta 5 personas
  | 'bot_grupo'           // bot en grupo de WhatsApp
  | 'conciliacion'        // conciliación con el estado de cuenta
  | 'importar_historial'; // importar historial / barrer el correo

const ORDER: Record<Plan, number> = { free: 0, pro: 1, ultra: 2 };

/** Plan mínimo que incluye cada función */
export const FEATURE_MIN_PLAN: Record<Feature, Plan> = {
  whatsapp: 'free', metas: 'free', prestamos: 'free', calendario: 'free', presupuestos: 'free', reportes: 'free', notificaciones: 'free', gamificacion: 'free',
  tx_ilimitadas: 'pro', sin_anuncios: 'pro', asesor: 'pro', resumen_anual: 'pro',
  asesor_ilimitado: 'ultra', compartidos: 'ultra', bot_grupo: 'ultra', conciliacion: 'ultra', importar_historial: 'ultra'
};

export interface PlanInfo {
  key: Plan;
  name: string;
  price_cents: number;      // al mes, en soles
  price_label: string;      // "S/. 0" · "S/. 15 / mes"
  intro: string | null;     // "Todo lo de Free, más:"
  features: string[];
}

/** Redacción aprobada de la página de planes (P4) */
export const PLANS: PlanInfo[] = [
  { key: 'free', name: 'Free', price_cents: 0, price_label: 'S/. 0', intro: null, features: ['WhatsApp completo', `${FREE_TX_LIMIT} transacciones al mes`, 'Metas, préstamos, calendario, presupuestos', 'Web y app con un banner'] },
  { key: 'pro', name: 'Pro', price_cents: 1500, price_label: 'S/. 15 / mes', intro: 'Todo lo de Free, más:', features: ['Transacciones ilimitadas', 'Sin anuncios', `Asesor IA: ${PRO_ASESOR_LIMIT} consultas al mes`, 'Resumen anual compartible'] },
  { key: 'ultra', name: 'Ultra', price_cents: 2500, price_label: 'S/. 25 / mes', intro: 'Todo lo incluido en Pro, más:', features: ['Asesor IA ilimitado', `Compartidos hasta ${ULTRA_COMPARTIDOS_MAX} personas`, 'Bot en tu grupo de WhatsApp', 'Conciliación con el estado de cuenta', 'Importar historial'] }
];

export const PLAN_NAME: Record<Plan, string> = { free: 'Free', pro: 'Pro', ultra: 'Ultra' };

export interface PlanUser { plan: Plan; plan_trial_until?: string | Date | null }

/** Plan vigente: si la prueba de Pro sigue activa, cuenta como Pro aunque `plan` diga free */
export function effectivePlan(user: PlanUser, now = new Date()): Plan {
  const until = user.plan_trial_until ? new Date(user.plan_trial_until) : null;
  if (until && until.getTime() > now.getTime() && ORDER[user.plan] < ORDER.pro) return 'pro';
  return user.plan;
}

export function trialActive(user: PlanUser, now = new Date()): boolean {
  const until = user.plan_trial_until ? new Date(user.plan_trial_until) : null;
  return !!until && until.getTime() > now.getTime();
}

export function planAtLeast(plan: Plan, min: Plan): boolean {
  return ORDER[plan] >= ORDER[min];
}

/** ¿El usuario puede usar la función? Respeta la prueba gratis de Pro. */
export function can(user: PlanUser, feature: Feature, now = new Date()): boolean {
  return planAtLeast(effectivePlan(user, now), FEATURE_MIN_PLAN[feature]);
}

/** Plan que desbloquea la función (para el candado: "Disponible en Pro") */
export function planFor(feature: Feature): Plan {
  return FEATURE_MIN_PLAN[feature];
}

/** Transacciones que le quedan este mes a un usuario Free (null = ilimitadas) */
export function freeRemaining(user: PlanUser, usedThisMonth: number, now = new Date()): number | null {
  if (can(user, 'tx_ilimitadas', now)) return null;
  return Math.max(0, FREE_TX_LIMIT - usedThisMonth);
}
