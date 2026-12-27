// Parser del .txt que exporta WhatsApp (iOS y Android, en español e inglés). Devuelve mensajes con fecha, hora, autor y texto;
// detecta adjuntos de imagen ("<adjunto: IMG…>", "IMG-….jpg (archivo adjunto)", "<attached: …>", "(file attached)").

export interface WaChatMessage { date: string; time: string | null; author: string; text: string; image: string | null; line: number }

const LRM = /[\u200e\u200f\u202a-\u202e\ufeff]/g;

// iOS:     [12/03/24, 10:15:32 p. m.] Brandon: texto      |  [12/3/2024 22:15:32] Brandon: texto
// Android: 12/3/24, 10:15 p. m. - Brandon: texto          |  12/03/2024 22:15 - Brandon: texto
const HEAD = /^\[?(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2,4})[,]?\s+(\d{1,2}):(\d{2})(?::\d{2})?\s*([ap])?\.?\s*(?:m\.?)?\]?\s*(?:-\s*)?(.*)$/i;
const ATTACH = [
  /<\s*(?:adjunto|attached|anexado|archivo adjunto)\s*:\s*([^>]+?)\s*>/i,
  /^([\w.-]+\.(?:jpe?g|png|webp|heic))\s*\((?:archivo adjunto|file attached|arquivo anexado)\)/i
];
const IMG_EXT = /\.(jpe?g|png|webp|heic)$/i;

function yearOf(y: string): number {
  const n = Number(y);
  return y.length === 2 ? 2000 + n : n;
}

function toYmd(d: string, m: string, y: string): string | null {
  const dd = Number(d), mm = Number(m), yy = yearOf(y);
  if (dd < 1 || dd > 31 || mm < 1 || mm > 12 || yy < 2000 || yy > 2100) return null;
  return `${yy}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
}

function toTime(h: string, min: string, ap: string | undefined): string {
  let hh = Number(h);
  if (ap) { const p = ap.toLowerCase(); if (p === 'p' && hh < 12) hh += 12; if (p === 'a' && hh === 12) hh = 0; }
  return `${String(hh).padStart(2, '0')}:${min}`;
}

export function parseWhatsAppChat(raw: string): WaChatMessage[] {
  const text = raw.replace(/\r\n?/g, '\n').replace(LRM, '');
  const out: WaChatMessage[] = [];
  let cur: WaChatMessage | null = null;
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const m = line.match(HEAD);
    if (m) {
      const date = toYmd(m[1], m[2], m[3]);
      const rest = m[7] ?? '';
      // "Autor: texto" (el autor no lleva ':' pero puede tener espacios, emojis o '+51 999…')
      const colon = rest.indexOf(': ');
      if (date && colon > 0 && colon < 60) {
        if (cur) out.push(cur);
        cur = { date, time: toTime(m[4], m[5], m[6]), author: rest.slice(0, colon).trim(), text: rest.slice(colon + 2).trim(), image: null, line: i + 1 };
        continue;
      }
      // mensaje del sistema ("Los mensajes están cifrados…", "X creó el grupo"): se ignora
      if (date) { if (cur) out.push(cur); cur = null; continue; }
    }
    if (cur) cur.text = cur.text ? `${cur.text}\n${line}` : line.trim();
  }
  if (cur) out.push(cur);
  for (const msg of out) {
    for (const re of ATTACH) {
      const a = msg.text.match(re);
      if (a) {
        const name = a[1].trim();
        if (IMG_EXT.test(name)) msg.image = name;
        msg.text = msg.text.replace(a[0], '').trim();
        break;
      }
    }
    if (!msg.image && /\b(imagen|image|photo|foto) omitid[ao]\b/i.test(msg.text)) { msg.image = 'omitida'; msg.text = msg.text.replace(/<?\s*(?:imagen|image|photo|foto) omitid[ao]\s*>?/i, '').trim(); }
    msg.text = msg.text.replace(/\s*\(archivo adjunto\)|\s*\(file attached\)/i, '').trim();
  }
  return out;
}

/** Nombre base de un adjunto para buscarlo dentro del zip (iOS guarda "00000012-PHOTO-2024-03-12-22-15-32.jpg") */
export function attachmentKey(name: string): string {
  return name.split('/').pop()!.toLowerCase();
}
