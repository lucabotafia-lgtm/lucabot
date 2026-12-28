// Convierte los webhooks de Meta y Twilio al formato interno IncomingMessage, y valida firmas
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from './types.js';

export function normalizePhone(raw: string | undefined | null): string {
  return String(raw ?? '').replace(/^whatsapp:/i, '').replace(/^\+/, '').replace(/\D/g, '');
}

// ---------- Meta ----------
interface MetaMessage {
  id: string; from?: string; from_user_id?: string; timestamp?: string; type: string;
  text?: { body: string };
  image?: { id: string; mime_type?: string; caption?: string; _data?: string };
  audio?: { id: string; mime_type?: string; _data?: string };
  document?: { id: string; mime_type?: string; caption?: string; filename?: string };
  interactive?: { type: string; button_reply?: { id: string; title: string }; list_reply?: { id: string; title: string; description?: string } };
  button?: { payload: string; text: string };
}

/** Época en segundos de Meta → Date. Si no es un número razonable (vacío, texto, milisegundos, fuera de ±1 día/10 años) se usa ahora: una Invalid Date tumba el registro del gasto. */
export function metaTimestamp(raw: string | number | undefined | null, now = new Date()): Date {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return now;
  const d = new Date(n * 1000);
  const tenYears = 10 * 365 * 86400_000;
  if (!Number.isFinite(d.getTime()) || d.getTime() > now.getTime() + 86400_000 || d.getTime() < now.getTime() - tenYears) return now;
  return d;
}

export function parseMetaWebhook(body: unknown, channel: 'meta' | 'sim' = 'meta'): IncomingMessage[] {
  const out: IncomingMessage[] = [];
  const b = body as { entry?: { changes?: { field?: string; value?: { messages?: MetaMessage[]; contacts?: { wa_id?: string; user_id?: string; profile?: { name?: string; username?: string } }[]; statuses?: unknown[] } }[] }[] };
  for (const entry of b?.entry ?? []) {
    for (const change of entry.changes ?? []) {
      const v = change.value;
      if (!v?.messages?.length) continue; // statuses y otros eventos se ignoran
      const contacts = v.contacts ?? [];
      const nameOf = (m: MetaMessage) => {
        const c = contacts.find((x) => (m.from && x.wa_id === m.from) || (m.from_user_id && x.user_id === m.from_user_id));
        return c?.profile?.name ?? c?.profile?.username;
      };
      for (const m of v.messages) {
        if (!m || typeof m !== 'object' || !m.id || (!m.from && !m.from_user_id)) continue; // eventos sin remitente: se ignoran
        if (m.type === 'reaction' || m.type === 'system' || m.type === 'request_welcome') continue; // reacciones y avisos: no se responden
        // Con nombre de usuario de WhatsApp, Meta no manda el número: la dirección es el BSUID y se responde con `recipient`
        const phone = m.from ? normalizePhone(m.from) : m.from_user_id!;
        const base = { id: m.id, phone, waUserId: m.from_user_id, profileName: nameOf(m), timestamp: metaTimestamp(m.timestamp), channel, raw: m } as const;
        if (m.type === 'text' && m.text) out.push({ ...base, kind: 'text', text: m.text.body });
        else if (m.type === 'image' && m.image) out.push({ ...base, kind: 'image', text: m.image.caption, image: { id: m.image.id, mime: m.image.mime_type ?? 'image/jpeg', caption: m.image.caption, data: m.image._data } });
        else if (m.type === 'audio' && m.audio) out.push({ ...base, kind: 'audio', audio: { id: m.audio.id, mime: m.audio.mime_type ?? 'audio/ogg', data: m.audio._data } });
        else if (m.type === 'audio') out.push({ ...base, kind: 'audio' });
        else if (m.type === 'document' && m.document && /^image\//.test(m.document.mime_type ?? '')) out.push({ ...base, kind: 'image', text: m.document.caption, image: { id: m.document.id, mime: m.document.mime_type ?? 'image/jpeg', caption: m.document.caption } });
        else if (m.type === 'interactive' && m.interactive) {
          const r = m.interactive.button_reply ?? m.interactive.list_reply;
          if (r) out.push({ ...base, kind: 'interactive', button: { id: r.id, title: r.title }, text: r.title });
          else out.push({ ...base, kind: 'other' });
        } else if (m.type === 'button' && m.button) out.push({ ...base, kind: 'interactive', button: { id: m.button.payload, title: m.button.text }, text: m.button.text });
        else out.push({ ...base, kind: 'other' });
      }
    }
  }
  return out;
}

/** X-Hub-Signature-256: "sha256=<hmac del cuerpo crudo con el app secret>" */
export function verifyMetaSignature(rawBody: string | Buffer, header: string | undefined, appSecret: string): boolean {
  if (!header || !header.startsWith('sha256=')) return false;
  const expected = createHmac('sha256', appSecret).update(rawBody).digest('hex');
  const got = header.slice(7);
  if (got.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(got, 'hex'), Buffer.from(expected, 'hex'));
}

// ---------- Twilio ----------
export function parseTwilioForm(form: Record<string, string>, channel: 'twilio' | 'sim' = 'twilio'): IncomingMessage | null {
  const from = form.From;
  const sid = form.MessageSid ?? form.SmsMessageSid;
  if (!from || !sid) return null;
  const base = { id: sid, phone: normalizePhone(from), profileName: form.ProfileName, timestamp: new Date(), channel, raw: form } as const;
  const numMedia = Number(form.NumMedia ?? '0');
  if (numMedia > 0 && form.MediaUrl0) {
    const mime = form.MediaContentType0 ?? 'application/octet-stream';
    if (mime.startsWith('image/')) return { ...base, kind: 'image', text: form.Body || undefined, image: { id: sid, mime, caption: form.Body || undefined, url: form.MediaUrl0 } };
    if (mime.startsWith('audio/')) return { ...base, kind: 'audio', audio: { id: sid, mime, url: form.MediaUrl0 } };
    return { ...base, kind: 'other' };
  }
  if (form.Body !== undefined) return { ...base, kind: 'text', text: form.Body };
  return { ...base, kind: 'other' };
}

/** Firma de Twilio: base64(HMAC-SHA1(authToken, url + params ordenados por clave concatenados)) */
export function twilioSignature(url: string, params: Record<string, string>, authToken: string): string {
  const data = url + Object.keys(params).sort().map((k) => k + params[k]).join('');
  return createHmac('sha1', authToken).update(data).digest('base64');
}

export function verifyTwilioSignature(url: string, params: Record<string, string>, header: string | undefined, authToken: string): boolean {
  if (!header) return false;
  const expected = twilioSignature(url, params, authToken);
  const a = Buffer.from(expected);
  const b = Buffer.from(header);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** BSUID de Meta: dos letras de país, punto y dígitos (ej. PE.1653657059841050). Se envía con `recipient`, no con `to`. */
export function isBsuid(address: string): boolean { return /^[A-Z]{2}(\.[A-Z]+)?\.\d+$/.test(address); }
