import type { FastifyInstance } from 'fastify';
import { buildApp, type BuildOptions } from '../src/app.js';
import { seed, getPool, type WaMessage } from '@lucabot/core';
import type { OutMessage, Transport } from '../src/wa/types.js';

export const BRANDON = '51999000001';
export const BRENDA = '51999000002';

// Por defecto las pruebas del bot usan el onboarding por chat; la bienvenida web se prueba aparte con WEB_ONBOARDING=1
if (process.env.WEB_ONBOARDING === undefined) process.env.WEB_ONBOARDING = '0';

export async function makeApp(opts: BuildOptions = {}): Promise<FastifyInstance> {
  const app = await buildApp({ ...opts, env: { LOG_LEVEL: 'silent', ...(opts.env ?? {}) } });
  await app.ready();
  return app;
}

export async function reseed(): Promise<void> {
  await seed(getPool());
}

/** Borra usuarios y bitácora de teléfonos de prueba (números desconocidos, invitados) */
export async function cleanPhones(phones: string[]): Promise<void> {
  const db = getPool();
  await db.query('delete from users where phone = any($1::text[])', [phones]);
  await db.query('delete from wa_messages where phone = any($1::text[])', [phones]);
  await db.query('delete from invites');
}

export async function settle(app: FastifyInstance): Promise<void> {
  while (app.inflight.size) await Promise.allSettled([...app.inflight]);
}

/** Transporte en memoria sin botones nativos (como Twilio) */
export class MemoryTransport implements Transport {
  readonly name = 'fake' as const;
  readonly supportsButtons: boolean;
  sent: { phone: string; msg: OutMessage }[] = [];
  constructor(supportsButtons = true) {
    this.supportsButtons = supportsButtons;
  }
  async send(phone: string, msg: OutMessage) {
    this.sent.push({ phone, msg });
    return { provider_id: `mem-${this.sent.length}` };
  }
}

export interface SimReply { text: string; options: { id: string; title: string }[]; items: WaMessage[] }

/** Manda un mensaje por el simulador y devuelve la última respuesta del bot */
export async function say(app: FastifyInstance, phone: string, body: Record<string, unknown>): Promise<SimReply> {
  const r = await app.inject({ method: 'POST', url: '/sim/send', payload: { phone, ...body } });
  if (r.statusCode !== 200) throw new Error(`sim/send ${r.statusCode}: ${r.body}`);
  const items = r.json().items as WaMessage[];
  const outs = items.filter((m) => m.direction === 'out');
  const last = outs[outs.length - 1];
  const payload = (last?.payload ?? {}) as { text?: string; options?: { id: string; title: string }[] };
  return { text: payload.text ?? '', options: payload.options ?? [], items };
}

export async function login(app: FastifyInstance, phone = BRANDON): Promise<string> {
  const r = await app.inject({ method: 'POST', url: '/auth/dev', payload: { phone } });
  if (r.statusCode !== 200) throw new Error(`auth/dev ${r.statusCode}: ${r.body}`);
  return r.json().session as string;
}

export function auth(session: string) {
  return { authorization: `Bearer ${session}` };
}
