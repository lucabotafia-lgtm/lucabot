// Extensiones del bot por módulo. Cada módulo exporta un BotModule desde src/bot/modules/<modulo>.ts
// y se añade aquí en UNA línea. El bot las consulta antes de su manejo normal (comandos, botones y listas).
import type { OutMessage, IncomingMessage } from '../../wa/types.js';
import type { Db, UserRow, Account, CategoryIndex, Rule } from '@lucabot/core';

export interface BotCtx { user: UserRow; accounts: Account[]; idx: CategoryIndex; rules: Rule[]; msg: IncomingMessage; tz: string; today: string; discreet?: boolean }
export interface BotApi {
  db: Db;
  now(): Date;
  reply(ctx: BotCtx, msg: OutMessage): Promise<void>;
  /** Consulta base del bot (/dia, /mes, /compromisos…) */
  command?(ctx: BotCtx, cmd: string): Promise<void>;
  webUrl(): string;                                   // URL de la web (para enlaces con sesión usa loginLink)
  loginLink(userId: string, next?: string): Promise<string>; // enlace /entrar/<token>?next=… válido 24 h
}
/** Línea de /menu; con moduleKey solo aparece si ese módulo apagable (MODULE_DEFS) está prendido para el usuario */
export interface MenuLine { text: string; moduleKey?: string }
/** Comando ligado a un módulo apagable: si el usuario lo apagó, el bot no lo atiende y le dice cómo prenderlo */
export interface GatedCommand { match: RegExp; moduleKey: string }
export interface BotModule {
  name: string;
  /** Texto libre o comando (/metas, "meta cusco 2000 julio"). Devuelve true si lo atendió. */
  handleText?(ctx: BotCtx, text: string, api: BotApi): Promise<boolean>;
  /** Botón o fila de lista con id propio del módulo (prefijo recomendado: "<modulo>:"). Devuelve true si lo atendió. */
  handleButton?(ctx: BotCtx, id: string, api: BotApi): Promise<boolean>;
  /** Líneas extra para /menu (ej. "🏁 /metas · tus metas"); las que llevan moduleKey se ocultan si el módulo está apagado */
  menuLines?(): (string | MenuLine)[];
  /** Comandos por módulo apagable (se evalúan sobre el texto normalizado, antes de handleText) */
  commands?: GatedCommand[];
}

import { module as metas } from './metas.js';
import { module as cuentas } from './cuentas.js';
import { module as billetera } from './billetera.js';
import { module as inversiones } from './inversiones.js';
import { module as grupos } from './grupos.js';
import { module as reportes } from './reportes.js';
import { module as notificaciones } from './notificaciones.js';
import { module as compartidos } from './compartidos.js';
import { module as onboarding } from './onboarding.js';
import { module as frases } from './frases.js';
import { module as paso } from './paso.js';
import { module as ajustes } from './ajustes.js';
import { module as consultas } from './consultas.js';

export const BOT_MODULES: BotModule[] = [onboarding, paso, ajustes, consultas, grupos, billetera, cuentas, metas, inversiones, reportes, notificaciones, compartidos, frases];
