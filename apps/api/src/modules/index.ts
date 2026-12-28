// Registro de rutas por módulo. Cada módulo exporta `register(app)` desde src/modules/<modulo>.ts
// y se añade aquí en UNA línea. app.ts llama registerModules(app) después de las rutas base.
import type { FastifyInstance } from 'fastify';
import { register as metas } from './metas.js';
import { register as cuentas } from './cuentas.js';
import { register as reportes } from './reportes.js';
import { register as notificaciones } from './notificaciones.js';
import { register as compartidos } from './compartidos.js';
import { register as onboarding } from './onboarding.js';
import { register as asistente } from './asistente.js';
import { register as billetera } from './billetera.js';
import { register as inversiones } from './inversiones.js';
import { register as grupos } from './grupos.js';
import { register as calendario } from './calendario.js';

export async function registerModules(app: FastifyInstance): Promise<void> {
  for (const r of [onboarding, cuentas, billetera, inversiones, metas, calendario, reportes, notificaciones, grupos, compartidos, asistente]) await r(app);
}
