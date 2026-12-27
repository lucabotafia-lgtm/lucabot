import type { FastifyInstance } from 'fastify';
// Módulo "reportes": rutas HTTP del módulo (prefijo /api/...). Solo este módulo edita este archivo.
// Los comandos de WhatsApp del módulo van en src/bot/modules/reportes.ts (ver docs/RONDA_FINAL.md).
export async function register(_app: FastifyInstance): Promise<void> {}
