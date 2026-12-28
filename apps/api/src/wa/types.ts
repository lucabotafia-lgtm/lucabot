// Tipos de la capa de mensajería (independientes del proveedor)

export interface Button { id: string; title: string }
export interface ListRow { id: string; title: string; description?: string }

export interface OutMessage {
  text: string;
  buttons?: Button[];                          // máx. 3
  list?: { button: string; rows: ListRow[] };  // máx. 10 filas
}

export type Channel = 'meta' | 'twilio' | 'sim';

export interface IncomingImage { id: string; mime: string; caption?: string; data?: string; url?: string }

export interface IncomingMessage {
  id: string;                 // id del proveedor (idempotencia)
  phone: string;              // E.164 sin '+', como users.phone; si Meta no manda número (usuario con nombre de usuario), aquí va el BSUID (ej. PE.1653…)
  waUserId?: string;          // BSUID de Meta (business-scoped user id) cuando viene
  profileName?: string;
  kind: 'text' | 'image' | 'audio' | 'interactive' | 'other';
  text?: string;
  image?: IncomingImage;
  audio?: IncomingImage; // mismo molde: id + mime (+ url en Twilio); se descarga con downloadMedia
  button?: Button;            // button_reply o list_reply
  timestamp: Date;
  channel: Channel;
  raw: unknown;
}

export interface Transport {
  readonly name: 'meta' | 'twilio' | 'fake';
  /** true = botones interactivos nativos; false = se emulan como texto numerado */
  readonly supportsButtons: boolean;
  send(phone: string, msg: OutMessage): Promise<{ provider_id?: string }>;
  markRead?(messageId: string): Promise<void>;
  downloadMedia?(img: IncomingImage): Promise<{ data: string; mime: string } | null>;
}

/** Opciones ofrecidas en un mensaje (botones o filas de lista) en orden, para mapear respuestas "1", "2", "3" o el título */
export function optionsOf(msg: OutMessage): Button[] {
  if (msg.buttons?.length) return msg.buttons;
  if (msg.list?.rows.length) return msg.list.rows.map((r) => ({ id: r.id, title: r.title }));
  return [];
}

/** Texto plano con las opciones numeradas (Twilio Sandbox / fake en modo Twilio) */
export function renderNumbered(msg: OutMessage): string {
  const opts = optionsOf(msg);
  if (!opts.length) return msg.text;
  const lines = opts.map((o, i) => `${i + 1}) ${o.title}`);
  return `${msg.text}\n\n${lines.join('\n')}`;
}
