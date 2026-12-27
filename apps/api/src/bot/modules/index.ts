// Extensiones del bot por módulo. Cada módulo exporta un BotModule desde src/bot/modules/<modulo>.ts
// y se añade aquí en UNA línea. El bot las consulta antes de su manejo normal (comandos, botones y listas).
import type { OutMessage, IncomingMessage } from '../../wa/types.js';
import type { Db, UserRow, Account, CategoryIndex, Rule } from '@lucabot/core';

export interface BotCtx { user: UserRow; accounts: Account[]; idx: CategoryIndex; rules: Rule[]; msg: IncomingMessage; tz: string; today: string }
export interface BotApi {
  db: Db;
  now(): Date;
  reply(ctx: BotCtx, msg: OutMessage): Promise<void>;
  webUrl(): string;                                   // URL de la web (para enlaces con sesión usa loginLink)
  loginLink(userId: string, next?: string): Promise<string>; // enlace /entrar/<token>?next=… válido 24 h
}
export interface BotModule {
  name: string;
  /** Texto libre o comando (/metas, "meta cusco 2000 julio"). Devuelve true si lo atendió. */
  handleText?(ctx: BotCtx, text: string, api: BotApi): Promise<boolean>;
  /** Botón o fila de lista con id propio del módulo (prefijo recomendado: "<modulo>:"). Devuelve true si lo atendió. */
  handleButton?(ctx: BotCtx, id: string, api: BotApi): Promise<boolean>;
  /** Líneas extra para /menu (ej. "🏁 /metas · tus metas") */
  menuLines?(): string[];
}

import { module as metas } from './metas.js';
import { module as cuentas } from './cuentas.js';
import { module as reportes } from './reportes.js';
import { module as notificaciones } from './notificaciones.js';
import { module as compartidos } from './compartidos.js';
import { module as onboarding } from './onboarding.js';

export const BOT_MODULES: BotModule[] = [onboarding, cuentas, metas, reportes, notificaciones, compartidos];
