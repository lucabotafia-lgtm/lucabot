import type { FastifyInstance } from 'fastify';
import { parseMetaWebhook, parseTwilioForm, verifyMetaSignature, verifyTwilioSignature } from '../wa/inbound.js';
import type { IncomingMessage } from '../wa/types.js';

declare module 'fastify' {
  interface FastifyRequest {
    rawBody?: string;
  }
}

/** Procesa en segundo plano y registra errores; nunca rechaza el webhook */
export function processInBackground(app: FastifyInstance, messages: IncomingMessage[]): Promise<void> {
  const run = (async () => {
    for (const m of messages) {
      try {
        await app.bot.handle(m);
      } catch (e) {
        app.log.error({ err: (e as Error).message, wa_id: m.id }, 'fallo procesando mensaje entrante');
      }
    }
  })();
  app.inflight.add(run);
  run.finally(() => app.inflight.delete(run));
  return run;
}

export async function webhookRoutes(app: FastifyInstance) {
  // cuerpo crudo para validar firmas (JSON de Meta y form de Twilio)
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (req, body, done) => {
    req.rawBody = body as string;
    if (!body || (body as string).trim() === '') return done(null, {});
    try { done(null, JSON.parse(body as string)); } catch (e) { done(e as Error, undefined); }
  });
  app.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string' }, (req, body, done) => {
    req.rawBody = body as string;
    const out: Record<string, string> = {};
    for (const [k, v] of new URLSearchParams(body as string)) out[k] = v;
    done(null, out);
  });

  // ---------- Meta ----------
  app.get('/webhook/whatsapp', async (req, reply) => {
    const q = req.query as Record<string, string>;
    if (q['hub.mode'] === 'subscribe' && q['hub.verify_token'] === app.env.WA_VERIFY_TOKEN && q['hub.challenge']) {
      return reply.type('text/plain').send(q['hub.challenge']);
    }
    return reply.code(403).send({ error: { code: 'forbidden', message: 'Token de verificación incorrecto' } });
  });

  app.post('/webhook/whatsapp', async (req, reply) => {
    if (app.env.WA_APP_SECRET) {
      const ok = verifyMetaSignature(req.rawBody ?? '', req.headers['x-hub-signature-256'] as string | undefined, app.env.WA_APP_SECRET);
      if (!ok) return reply.code(401).send({ error: { code: 'bad_signature', message: 'Firma inválida' } });
    }
    let messages: IncomingMessage[] = [];
    try { messages = parseMetaWebhook(req.body); }
    catch (e) { app.log.error({ err: (e as Error).message, body: JSON.stringify(req.body).slice(0, 2000) }, 'webhook de Meta con forma inesperada'); }
    if (!messages.length) app.log.info({ body: JSON.stringify(req.body).slice(0, 1500) }, 'webhook de Meta sin mensajes');
    reply.code(200).send({ ok: true });
    if (messages.length) void processInBackground(app, messages);
  });

  // ---------- Twilio ----------
  app.post('/webhook/twilio', async (req, reply) => {
    const form = (req.body ?? {}) as Record<string, string>;
    if (app.env.TWILIO_AUTH_TOKEN) {
      const proto = (req.headers['x-forwarded-proto'] as string | undefined)?.split(',')[0] ?? req.protocol;
      const host = (req.headers['x-forwarded-host'] as string | undefined) ?? req.headers.host ?? '';
      const url = `${proto}://${host}${req.url}`;
      const ok = verifyTwilioSignature(url, form, req.headers['x-twilio-signature'] as string | undefined, app.env.TWILIO_AUTH_TOKEN);
      if (!ok) return reply.code(401).type('text/xml').send('<?xml version="1.0" encoding="UTF-8"?><Response/>');
    }
    const msg = parseTwilioForm(form);
    reply.code(200).type('text/xml').send('<?xml version="1.0" encoding="UTF-8"?><Response/>');
    if (msg) void processInBackground(app, [msg]);
  });
}
