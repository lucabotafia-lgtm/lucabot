// Simulador de WhatsApp (solo desarrollo): página /sim, POST /sim/send, GET /sim/messages
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { listWaMessages, listUsers } from '@lucabot/core';
import { parseMetaWebhook, normalizePhone } from '../wa/inbound.js';
import { processInBackground } from './webhook.js';
import { badRequest } from '../errors.js';
import { SIM_HTML } from '../sim-page.js';

let seq = 0;

export async function simRoutes(app: FastifyInstance) {
  app.get('/sim', async (_req, reply) => reply.type('text/html; charset=utf-8').send(SIM_HTML));

  app.get('/sim/users', async () => ({ items: (await listUsers(app.db)).map((u) => ({ phone: u.phone, name: u.name })) }));

  app.get('/sim/messages', async (req) => {
    const q = z.object({ phone: z.string().min(5), limit: z.coerce.number().int().min(1).max(200).optional() }).safeParse(req.query);
    if (!q.success) throw badRequest('Falta phone');
    const items = await listWaMessages(app.db, normalizePhone(q.data.phone), q.data.limit ?? 60);
    return { items };
  });

  app.post('/sim/send', async (req) => {
    const b = z.object({
      phone: z.string().min(5), text: z.string().optional(), image_base64: z.string().optional(), mime: z.string().optional(),
      button_id: z.string().optional(), button_title: z.string().optional(), name: z.string().optional(), audio: z.boolean().optional()
    }).safeParse(req.body);
    if (!b.success) throw badRequest('Cuerpo inválido');
    const { phone, text, image_base64, mime, button_id, button_title, audio } = b.data;
    const from = normalizePhone(phone);
    const id = `wamid.sim.${Date.now()}.${++seq}`;
    let message: Record<string, unknown>;
    if (button_id) message = { type: 'interactive', interactive: button_id.startsWith('setcat:') ? { type: 'list_reply', list_reply: { id: button_id, title: button_title ?? button_id } } : { type: 'button_reply', button_reply: { id: button_id, title: button_title ?? button_id } } };
    else if (image_base64) message = { type: 'image', image: { id: `sim-media-${seq}`, mime_type: mime ?? 'image/jpeg', caption: text || undefined, _data: image_base64.replace(/^data:[^;]+;base64,/, '') } };
    else if (audio) message = { type: 'audio', audio: { id: `sim-audio-${seq}`, mime_type: 'audio/ogg', _data: 'c2ltdWxhZG8=' } }; // audio simulado: el lector de pruebas decide el texto
    else message = { type: 'text', text: { body: text ?? '' } };
    const webhook = {
      object: 'whatsapp_business_account',
      entry: [{ id: 'sim', changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata: { phone_number_id: 'sim' }, contacts: [{ wa_id: from, profile: { name: b.data.name ?? 'Sim' } }], messages: [{ id, from, timestamp: String(Math.floor(Date.now() / 1000)), ...message }] } }] }]
    };
    const messages = parseMetaWebhook(webhook, 'sim');
    await processInBackground(app, messages); // en el simulador esperamos para devolver la respuesta ya lista
    const items = await listWaMessages(app.db, from, 60);
    return { ok: true, wa_id: id, items };
  });
}
