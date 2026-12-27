import { isBsuid } from './inbound.js';
import type { Env } from '../env.js';
import type { IncomingImage, OutMessage, Transport } from './types.js';
import { renderNumbered } from './types.js';

const GRAPH = 'https://graph.facebook.com/v21.0';

/** Corta a `n` caracteres contando puntos de código (un emoji = 1), sin partir pares sustitutos: `String.slice` puede dejar medio emoji y Meta rechaza el mensaje */
export function cut(s: string, n: number): string {
  const cps = Array.from(s);
  return cps.length <= n ? s : cps.slice(0, n).join('');
}

async function fetchJson(url: string, init: RequestInit, timeoutMs = 15000): Promise<{ ok: boolean; status: number; json: unknown }> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { ...init, signal: ctl.signal });
    let json: unknown = null;
    try { json = await r.json(); } catch { /* sin cuerpo */ }
    return { ok: r.ok, status: r.status, json };
  } finally {
    clearTimeout(t);
  }
}

// ---------- Meta Cloud API ----------
export class MetaTransport implements Transport {
  readonly name = 'meta' as const;
  readonly supportsButtons = true;
  constructor(private env: Env) {
    if (!env.WA_PHONE_NUMBER_ID || !env.WA_ACCESS_TOKEN) throw new Error('WA_TRANSPORT=meta necesita WA_PHONE_NUMBER_ID y WA_ACCESS_TOKEN');
  }
  private headers() {
    return { Authorization: `Bearer ${this.env.WA_ACCESS_TOKEN}`, 'Content-Type': 'application/json' };
  }
  /**
   * Comandos nativos de WhatsApp: al escribir "/" en el chat, WhatsApp muestra esta lista (Meta: conversational_automation).
   * Idempotente; se llama al arrancar. Máximo 30 comandos, nombre ≤ 32, descripción ≤ 256. También los "rompehielos" del primer chat.
   */
  async setupCommands(commands: { name: string; description: string }[], prompts: string[]) {
    const r = await fetchJson(`https://graph.facebook.com/v21.0/${this.env.WA_PHONE_NUMBER_ID}/conversational_automation`, {
      method: 'POST', headers: this.headers(),
      body: JSON.stringify({ enable_welcome_message: true, commands: commands.slice(0, 30).map((c) => ({ command_name: c.name.slice(0, 32), command_description: c.description.slice(0, 256) })), prompts: prompts.slice(0, 4).map((p) => p.slice(0, 80)) })
    });
    if (!r.ok) throw new Error(`Meta (comandos) respondió ${r.status}: ${JSON.stringify(r.json).slice(0, 300)}`);
    return r.json;
  }
  async send(phone: string, msg: OutMessage) {
    let body: Record<string, unknown>;
    if (msg.buttons?.length) {
      body = {
        type: 'interactive',
        interactive: {
          type: 'button',
          body: { text: cut(msg.text, 1024) },
          action: { buttons: msg.buttons.slice(0, 3).map((b) => ({ type: 'reply', reply: { id: cut(b.id, 256), title: cut(b.title, 20) } })) }
        }
      };
    } else if (msg.list?.rows.length) {
      body = {
        type: 'interactive',
        interactive: {
          type: 'list',
          body: { text: cut(msg.text, 1024) },
          action: { button: cut(msg.list.button, 20), sections: [{ title: 'Opciones', rows: msg.list.rows.slice(0, 10).map((r) => ({ id: cut(r.id, 200), title: cut(r.title, 24), ...(r.description ? { description: cut(r.description, 72) } : {}) })) }] }
        }
      };
    } else {
      body = { type: 'text', text: { body: cut(msg.text, 4096), preview_url: false } };
    }
    const payload = JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', ...(isBsuid(phone) ? { recipient: phone } : { to: phone }), ...body });
    let r = await fetchJson(`${GRAPH}/${this.env.WA_PHONE_NUMBER_ID}/messages`, { method: 'POST', headers: this.headers(), body: payload });
    if (!r.ok && (r.status === 429 || r.status >= 500)) {
      await new Promise((res) => setTimeout(res, 1500));
      r = await fetchJson(`${GRAPH}/${this.env.WA_PHONE_NUMBER_ID}/messages`, { method: 'POST', headers: this.headers(), body: payload });
    }
    if (r.status === 401) {
      // Token vencido o revocado: sin él LucaBot queda mudo. Log destacado para que se vea de frente en Render.
      console.error('[ALERTA] Meta respondió 401: el WA_ACCESS_TOKEN venció o fue revocado. Genera uno nuevo (usuario del sistema) y reemplázalo en Render.');
    }
    if (!r.ok) throw new Error(`Meta respondió ${r.status}: ${JSON.stringify(r.json).slice(0, 300)}`);
    const id = (r.json as { messages?: { id: string }[] })?.messages?.[0]?.id;
    return { provider_id: id };
  }
  async markRead(messageId: string) {
    await fetchJson(`${GRAPH}/${this.env.WA_PHONE_NUMBER_ID}/messages`, {
      method: 'POST', headers: this.headers(), body: JSON.stringify({ messaging_product: 'whatsapp', status: 'read', message_id: messageId })
    }).catch(() => undefined);
  }
  async downloadMedia(img: IncomingImage) {
    if (img.data) return { data: img.data, mime: img.mime };
    const meta = await fetchJson(`${GRAPH}/${img.id}`, { headers: { Authorization: `Bearer ${this.env.WA_ACCESS_TOKEN}` } });
    const url = (meta.json as { url?: string; mime_type?: string })?.url;
    if (!meta.ok || !url) return null;
    const r = await fetch(url, { headers: { Authorization: `Bearer ${this.env.WA_ACCESS_TOKEN}` } });
    if (!r.ok) return null;
    const buf = Buffer.from(await r.arrayBuffer());
    return { data: buf.toString('base64'), mime: (meta.json as { mime_type?: string }).mime_type ?? img.mime };
  }
}

// ---------- Twilio (WhatsApp Sandbox) ----------
export class TwilioTransport implements Transport {
  readonly name = 'twilio' as const;
  readonly supportsButtons = false;
  constructor(private env: Env) {
    if (!env.TWILIO_ACCOUNT_SID || !env.TWILIO_AUTH_TOKEN || !env.TWILIO_WHATSAPP_FROM) throw new Error('WA_TRANSPORT=twilio necesita TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN y TWILIO_WHATSAPP_FROM');
  }
  private auth() {
    return 'Basic ' + Buffer.from(`${this.env.TWILIO_ACCOUNT_SID}:${this.env.TWILIO_AUTH_TOKEN}`).toString('base64');
  }
  async send(phone: string, msg: OutMessage) {
    const params = new URLSearchParams({ From: this.env.TWILIO_WHATSAPP_FROM!, To: `whatsapp:+${phone}`, Body: cut(renderNumbered(msg), 1600) });
    const r = await fetchJson(`https://api.twilio.com/2010-04-01/Accounts/${this.env.TWILIO_ACCOUNT_SID}/Messages.json`, {
      method: 'POST', headers: { Authorization: this.auth(), 'Content-Type': 'application/x-www-form-urlencoded' }, body: params.toString()
    });
    if (!r.ok) throw new Error(`Twilio respondió ${r.status}: ${JSON.stringify(r.json).slice(0, 300)}`);
    return { provider_id: (r.json as { sid?: string })?.sid };
  }
  async downloadMedia(img: IncomingImage) {
    if (img.data) return { data: img.data, mime: img.mime };
    if (!img.url) return null;
    const r = await fetch(img.url, { headers: { Authorization: this.auth() }, redirect: 'follow' });
    if (!r.ok) return null;
    const buf = Buffer.from(await r.arrayBuffer());
    return { data: buf.toString('base64'), mime: r.headers.get('content-type') ?? img.mime };
  }
}

// ---------- Fake (simulador): no manda nada; el bot ya guarda cada salida en wa_messages ----------
export class FakeTransport implements Transport {
  readonly name = 'fake' as const;
  readonly supportsButtons = true;
  async send(_phone: string, _msg: OutMessage) {
    return { provider_id: `fake-${Date.now()}-${Math.random().toString(36).slice(2, 8)}` };
  }
  async downloadMedia(img: IncomingImage) {
    return img.data ? { data: img.data, mime: img.mime } : null;
  }
}

export function createTransport(env: Env): Transport {
  if (env.WA_TRANSPORT === 'meta') return new MetaTransport(env);
  if (env.WA_TRANSPORT === 'twilio') return new TwilioTransport(env);
  return new FakeTransport();
}
