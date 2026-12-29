import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import pg from 'pg';
import { getPool } from '@lucabot/core';
import { loadEnv, type Env } from './env.js';
import { ApiError } from './errors.js';
import { registerAuth } from './plugins/auth.js';
import { authRoutes } from './routes/auth.js';
import { onboardingRoutes } from './routes/onboarding.js';
import { apiRoutes } from './routes/api.js';
import { registerModules } from './modules/index.js';
import { webhookRoutes } from './routes/webhook.js';
import { simRoutes } from './routes/sim.js';
import { createTransport } from './wa/transports.js';
import type { Transport } from './wa/types.js';
import { Bot } from './bot/index.js';
import { createGeminiClient } from './bot/gemini.js';

declare module 'fastify' {
  interface FastifyInstance {
    db: pg.Pool;
    env: Env;
    transport: Transport;
    bot: Bot;
    gemini: import('./bot/gemini.js').GeminiClient | null;
    inflight: Set<Promise<void>>;
  }
}

export const VERSION = '0.17.0';

/** Códigos SQLSTATE de datos mal formados: 22P02 texto inválido (uuid), 22007/22008 fecha, 22003 número fuera de rango */
const PG_INPUT_ERRORS = new Set(['22P02', '22007', '22008', '22003']);

export interface BuildOptions {
  env?: Partial<Record<string, string>>;
  transport?: Transport;
  now?: () => Date;
  /** Lector de IA de reemplazo (pruebas): si se pasa, no se crea el de Gemini */
  gemini?: import('./bot/gemini.js').GeminiClient | null;
}

export async function buildApp(opts: BuildOptions = {}): Promise<FastifyInstance> {
  const env = loadEnv(opts.env);
  const app = Fastify({
    logger: {
      level: env.LOG_LEVEL,
      redact: { paths: ['req.headers.authorization', 'req.headers["x-hub-signature-256"]', 'req.headers["x-twilio-signature"]'], censor: '[oculto]' },
      ...(env.isProd || env.NODE_ENV === 'test' ? {} : { transport: { target: 'pino-pretty', options: { translateTime: 'HH:MM:ss', ignore: 'pid,hostname' } } })
    },
    trustProxy: true
  });

  app.decorate('env', env);
  app.decorate('db', getPool(env.DATABASE_URL));
  app.decorate('transport', opts.transport ?? createTransport(env));
  app.decorate('inflight', new Set<Promise<void>>());
  const gemini = opts.gemini !== undefined ? opts.gemini : createGeminiClient(env.GEMINI_API_KEY, env.GEMINI_MODEL, app.log);
  app.decorate('gemini', gemini);
  app.decorate('bot', new Bot({ db: app.db, env, transport: app.transport, gemini, log: app.log, now: opts.now }));

  await app.register(cors, { origin: env.isProd ? [env.WEB_URL] : [env.WEB_URL, /^http:\/\/localhost(:\d+)?$/], credentials: true, methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'] });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof ApiError) return reply.code(err.status).send({ error: { code: err.code, message: err.message } });
    const anyErr = err as { statusCode?: number; validation?: unknown; message: string };
    if (anyErr.statusCode && anyErr.statusCode < 500) return reply.code(anyErr.statusCode).send({ error: { code: 'bad_request', message: anyErr.message } });
    // Postgres: entrada con forma inválida (id que no es UUID en la ruta, fecha o número fuera de rango) es culpa del cliente, no del servidor
    if (PG_INPUT_ERRORS.has((err as { code?: string }).code ?? '')) return reply.code(400).send({ error: { code: 'bad_request', message: 'Dato con formato inválido' } });
    req.log.error({ err: anyErr.message }, 'error no controlado');
    return reply.code(500).send({ error: { code: 'internal', message: 'Algo salió mal. Inténtalo de nuevo.' } });
  });
  app.setNotFoundHandler((_req, reply) => reply.code(404).send({ error: { code: 'not_found', message: 'Ruta no encontrada' } }));

  registerAuth(app);
  app.get('/health', async () => {
    await app.db.query('select 1');
    return { ok: true, version: VERSION };
  });
  await app.register(authRoutes);
  await app.register(apiRoutes);
  await app.register(onboardingRoutes);
  await registerModules(app);
  await app.register(webhookRoutes);
  if (!env.isProd) await app.register(simRoutes);

  app.addHook('onClose', async () => {
    await Promise.allSettled([...app.inflight]);
  });
  return app;
}
