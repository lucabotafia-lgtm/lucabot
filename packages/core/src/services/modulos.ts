// Módulos apagables (M6): el usuario apaga lo que no usa en Configuración › Módulos; el menú Más respeta `isModuleOn(user, key)`.
// Las claves coinciden con `ModuleEntry.key` de la web (apps/web/lib/modules.ts) y con el orden del menú de docs/RONDA_FINAL.md.

export interface ModuleDef { key: string; label: string; emoji: string; hint: string; fixed?: boolean }

export const MODULE_DEFS: ModuleDef[] = [
  { key: 'metas', label: 'Metas', emoji: '🏁', hint: 'Siempre recomendado' },
  { key: 'prestamos', label: 'Préstamos', emoji: '🤝', hint: 'Si no prestas ni debes, apágalo' },
  { key: 'tarjetas', label: 'Tarjetas', emoji: '💳', hint: 'No usas crédito: apágalo' },
  { key: 'patrimonio', label: 'Patrimonio', emoji: '💎', hint: '' },
  { key: 'inversiones', label: 'Inversiones', emoji: '📈', hint: 'Fondos, acciones, depósitos, cripto' },
  { key: 'reportes', label: 'Reportes', emoji: '📋', hint: '' },
  { key: 'gamificacion', label: 'Gamificación', emoji: '🏆', hint: 'Puntos, ligas y medallas' },
  { key: 'compartidos', label: 'Compartidos', emoji: '👥', hint: 'Ultra' },
  { key: 'importar', label: 'Importar', emoji: '📥', hint: '' }
];

/** No se pueden apagar: Home, Transacciones, Flujo, Presupuestos, Calendario, Asesor IA, Notificaciones, Categorías, Configuración y Mi plan
 *  (Calendario y Asesor pasaron a fijos en la ronda de completitud, sección D.17 de la auditoría: así están en el Preview) */
export const FIXED_MODULES = new Set(['home', 'transacciones', 'flujo', 'presupuestos', 'calendario', 'asesor', 'notificaciones', 'categorias', 'configuracion', 'plan', 'cuentas']);

export interface ModulesUser { modules_off?: unknown }

export function modulesOff(user: ModulesUser): string[] {
  const v = user.modules_off;
  if (Array.isArray(v)) return v.filter((x): x is string => typeof x === 'string');
  if (typeof v === 'string') { try { const p = JSON.parse(v); return Array.isArray(p) ? p.filter((x): x is string => typeof x === 'string') : []; } catch { return []; } }
  return [];
}

/** true si el módulo está prendido para el usuario (los fijos siempre lo están) */
export function isModuleOn(user: ModulesUser, key: string): boolean {
  if (FIXED_MODULES.has(key)) return true;
  return !modulesOff(user).includes(key);
}
