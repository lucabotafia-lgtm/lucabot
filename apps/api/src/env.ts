import { homeOf } from '@lucabot/core';
import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.string().default('development'),
  PORT: z.coerce.number().default(4000),
  DATABASE_URL: z.string().min(1, 'Falta DATABASE_URL'),
  WEB_URL: z.string().default('http://localhost:3000'),
  DEV_LOGIN: z.string().default('0'),
  SESSION_SECRET: z.string().optional(),
  WA_TRANSPORT: z.enum(['fake', 'meta', 'twilio']).default('fake'),
  ACCESS_MODE: z.enum(['cerrado', 'invitacion', 'abierto']).default('cerrado'),
  WA_PHONE_NUMBER_ID: z.string().optional(),
  WA_ACCESS_TOKEN: z.string().optional(),
  WA_VERIFY_TOKEN: z.string().default('lucabot-verifica-2026'),
  WA_APP_SECRET: z.string().optional(),
  TWILIO_ACCOUNT_SID: z.string().optional(),
  TWILIO_AUTH_TOKEN: z.string().optional(),
  TWILIO_WHATSAPP_FROM: z.string().optional(),
  GEMINI_API_KEY: z.string().optional(),
  GEMINI_MODEL: z.string().default('gemini-3.5-flash-lite'),
  /** Solo para quien no puso su propio tipo de cambio y usa soles */
  FX_USD_PEN: z.coerce.number().positive().default(3.75),
  LOG_LEVEL: z.string().default('info')
});

export type Env = z.infer<typeof schema> & { isProd: boolean; devLogin: boolean; hasGemini: boolean };

export function loadEnv(overrides: Partial<Record<keyof z.infer<typeof schema>, string>> = {}): Env {
  const raw = { ...process.env, ...overrides };
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const msg = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Configuración inválida: ${msg}`);
  }
  const e = parsed.data;
  const empty = (v?: string) => (v && v.trim() ? v.trim() : undefined);
  if (e.NODE_ENV === 'production' && e.WA_TRANSPORT === 'meta') {
    if (!empty(e.WA_APP_SECRET)) throw new Error('Configuración inválida: en producción con WA_TRANSPORT=meta se exige WA_APP_SECRET (firma del webhook)');
    if (e.WA_VERIFY_TOKEN === 'lucabot-verifica-2026') throw new Error('Configuración inválida: en producción WA_VERIFY_TOKEN no puede ser el valor por defecto');
  }
  return {
    ...e,
    WA_APP_SECRET: empty(e.WA_APP_SECRET),
    WA_ACCESS_TOKEN: empty(e.WA_ACCESS_TOKEN),
    TWILIO_AUTH_TOKEN: empty(e.TWILIO_AUTH_TOKEN),
    GEMINI_API_KEY: empty(e.GEMINI_API_KEY),
    isProd: e.NODE_ENV === 'production',
    devLogin: e.DEV_LOGIN === '1' && e.NODE_ENV !== 'production',
    hasGemini: Boolean(empty(e.GEMINI_API_KEY))
  };
}

/** Cuánto vale 1 dólar para esta persona: el suyo, o el de referencia de su moneda (en soles, el del servidor) */
export function usdRate(u: { currency?: string | null; fx_usd?: number | null }, env: { FX_USD_PEN: number }): number {
  return u.fx_usd || (u.currency ?? 'PEN') !== 'PEN' ? homeOf(u).fx : env.FX_USD_PEN;
}
