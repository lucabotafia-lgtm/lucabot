// Entendimiento con Gemini (texto y visión). Solo se usa si hay GEMINI_API_KEY; cualquier fallo cae al parser por reglas.
import { home, entrada } from '@lucabot/core';
import { UnderstandingSchema, LecturaCuentasSchema, type LecturaCuentas, type Understanding, type UnderstandContext } from './understanding.js';

export interface GeminiClient {
  understand(input: { text?: string; image?: { data: string; mime: string } }, ctx: UnderstandContext): Promise<Understanding | null>;
  /** Audio de WhatsApp (ogg/opus, mp4, mpeg) → texto en español. null si no se entiende o falla. */
  transcribe?(audio: { data: string; mime: string }): Promise<string | null>;
  /** Captura de la app del banco con la lista de cuentas y saldos (Mi billetera). null si no es eso o falla. */
  readAccounts?(image: { data: string; mime: string }): Promise<LecturaCuentas | null>;
}

const entradaHome = (t: string) => entrada(t, { currency: home().code, fx_usd: home().fx });
/** Quien no usa soles: en el JSON 'PEN' significa siempre la moneda principal de la persona */
const MONEDA = () => { const h = home(); return h.code === 'PEN' ? '' : `\nIMPORTANTE, moneda: esta persona NO usa soles. Su moneda principal es ${h.name} (${h.code}, símbolo ${h.symbol}). Escribe "currency": "PEN" para todo monto en ${h.plural}${h.symbol === '$' ? ', y el símbolo "$" solo significa ' + h.plural : ''}. ${h.code === 'USD' ? 'Nunca uses "USD".' : 'Usa "USD" solo si dice claramente dólares o US$.'} "amount" va en esa moneda, sin convertir.`; };
const SYSTEM = (ctx: UnderstandContext) => `Eres el motor de entendimiento de LucaBot, un coach de finanzas personales por WhatsApp para Perú (moneda soles, S/.).
Hoy es ${ctx.today} (zona America/Lima). Recibes un mensaje de texto o la foto de un voucher/comprobante y devuelves SOLO un JSON con esta forma exacta:
{
  "intent": "registrar" | "consulta" | "corregir" | "deshacer" | "confirmar" | "ayuda" | "cuentas" | "otro",
  "items": [ { "type": "gasto"|"ingreso"|"transferencia", "amount": number|null, "currency": "PEN", "merchant": string|null, "payee": string|null,
               "category_hint": string|null, "account_hint": string|null, "card_label": string|null, "to_account_hint": string|null,
               "date_hint": "hoy"|"ayer"|"YYYY-MM-DD"|null, "time_hint": "HH:mm"|null, "installments": number|null, "operation_number": string|null, "own_transfer": boolean|null, "to_person": boolean|null, "phone_last3": string|null, "note": string|null } ],
  "query": { "kind": "saldo"|"dia"|"mes"|"7dias"|"libre"|"pendientes"|"compromisos"|"menu"|"web"|"ayuda"|"inicio"|"presupuesto"|"forecast"|"suscripciones"|"proximos_pagos"|"registro"|"mes_tarjeta"|"mes_vs" } | null,
  "correction": { "field": "amount"|"date"|"category"|"account", "value": string, "target": string|null } | null,
  "confirm": "si"|"no"|null
}
Reglas:
- "merchant" es QUÉ se compró (Café, Pasaje, Cena) y "payee" es A QUIÉN se le pagó (una tienda o una persona): "cena en Metro 40" → merchant "Cena", payee "Metro". "le pagué 20 a Juan por el taxi" → merchant "Taxi", payee "Juan", to_person true. "metro 50" → merchant null, payee "Metro". "café 12" → merchant "Café", payee null. Servicios como Netflix, Uber o Rappi van en merchant.
- En fotos de vouchers: payee = el comercio o destinatario del voucher, y merchant = null salvo que el voucher traiga un mensaje o concepto escrito.
- "amount" en soles con decimales (no centavos). Si falta el monto, amount = null y el intent sigue siendo "registrar".
- Varios gastos en un mensaje → varios items. "con yape", "con la tarjeta", "efectivo" → account_hint con esa palabra.
- "me pagaron", "me depositaron", "sueldo" → ingreso. "pasé X a ahorro", "pagué la tarjeta" → transferencia (to_account_hint).
- "no, eran 30" → corregir amount. "era de ayer" → corregir date. "cambia el uber a 20" → corregir amount con target "uber". "era con efectivo" → corregir account. "era transporte" → corregir category.
- "deshacer", "borra el último" → deshacer. "sí", "ok", "dale" → confirmar si. "no", "después" → confirmar no.
- Saludos, "ayuda", "menú" → consulta con kind ayuda/menu. "saldo", "cuánto tengo" → saldo; "cómo voy", "este mes" → mes; "hoy" → dia; "semana" → 7dias; "qué debo pagar" → compromisos; "web", "link" → web.
- Más consultas: "cómo estoy", "resumen de hoy" → inicio; "mis topes", "cuánto me queda de tope", "presupuesto" → presupuesto; "cómo cierro el mes", "cuánto me va a quedar" → forecast; "mis suscripciones" → suscripciones; "qué pagos vienen", "qué viene este mes" → proximos_pagos; "cómo registro" → registro; "solo tarjeta" → mes_tarjeta; "comparado con el mes anterior" → mes_vs.
- NUNCA son un gasto, aunque traigan un número: ajustes y configuración ("compromiso alquiler 1400 el 21", "netflix subió a 35", "cierre del día a las 22", "tope comida 500", "modo discreto", "mándame los gastos de abril en pdf", "mis gastos menores a 5 soles", "tengo una moto de 6000", "quiero ahorrar 2000 para cusco", "le presté 150 a maría"). Para esas devuelve intent "otro" con items vacío; el bot las atiende con sus propias reglas.
- "pagué 1000 de la black" (black/visa/nombre de una tarjeta de crédito del usuario) → transferencia con to_account_hint "tarjeta black" y merchant "Pago de tarjeta".
- category_hint debe ser una de estas etiquetas, la más probable: ${ctx.categories.join(' | ')}. Si no estás seguro, null.
- account_hint: una de estas cuentas si se menciona o se deduce (ej. el banco del voucher): ${ctx.accounts.join(' | ')}. Si no, null.
- En fotos de vouchers (Yape, Plin, BCP, BBVA, Interbank, POS, boletas): extrae monto, comercio o destinatario, fecha y hora, medio de pago (banco/app) y número de operación. Un voucher de Yape/Plin a una persona es un gasto salvo que diga que recibiste dinero. Si el destinatario es el nombre de una PERSONA (ej. "Santiago Ter*", "Rosa M. Quispe") y no un negocio, to_person true, payee = ese nombre, phone_last3 = los 3 últimos dígitos del "Nro. de celular" si salen ("*** *** 706" → "706"; nunca el código de seguridad), y category_hint sale SOLO del texto que escribió el usuario (null si no escribió nada): el nombre no dice qué compró. Fecha en formato YYYY-MM-DD.
- Voucher que dice "transferencia a cuentas propias" / "entre mis cuentas" (o el mensaje dice "movimiento/transferencia de X a Y" con dos cuentas del usuario): type "transferencia", own_transfer true, merchant null, y en account_hint y to_account_hint copia el banco y lo que dice el voucher con sus 4 últimos dígitos, por ejemplo "BBVA Sueldo 2185" y "BBVA Plin 3498". NUNCA pongas "Ahorro" como destino si ni el voucher ni el mensaje hablan de ahorro.
- Si la foto es la pantalla de la app del banco con la LISTA DE CUENTAS o productos y sus saldos (no un pago ni una lista de movimientos): intent "cuentas" con items vacío.
- card_label: solo en capturas de Wallet / Apple Pay / Google Pay o vouchers que muestran el NOMBRE de la tarjeta (ej. "BBVA COMPRAS", "BBVA Signature", "Visa Débito BCP"): cópialo tal cual, sin dígitos. Si solo sale el banco sin nombre de tarjeta, es Yape/Plin o no hay foto, null.
- El medio de pago (Yape, Plin, BCP, BBVA, efectivo, tarjeta) va SOLO en account_hint, nunca dentro de merchant: "chisitos 2 yape" → merchant "Chisitos", account_hint "yape".
- Si el mensaje es solo el nombre de una categoría o dice "era X" / "ponlo en X" con X una categoría, es corregir category con value X.
- Nunca inventes montos. Responde únicamente el JSON, sin texto adicional.${MONEDA()}`;

const LEER_CUENTAS = `Esta es una captura de la app de un banco (Perú). Si muestra la lista de cuentas o tarjetas del usuario con sus saldos, devuelve SOLO este JSON:
{"bank": "BBVA"|"BCP"|"Interbank"|"Scotiabank"|otro|null, "accounts": [{"name": string, "last4": string|null, "currency": "PEN"|"USD", "balance": number, "type": "debito"|"cts"|"credito"|"ahorro"}]}
- name: el nombre tal como sale en la app ("Cuenta Sueldo", "Independencia"). No inventes nombres.
- last4: solo los últimos 4 dígitos visibles. Nunca devuelvas el número completo.
- balance: saldo disponible con decimales. En una tarjeta de crédito, lo que se debe, en positivo; si solo sale la línea disponible, pon 0.
- type: "cts" si es CTS; "credito" si es tarjeta de crédito; "ahorro" solo si es un depósito a plazo o meta de ahorro; lo demás "debito".
- Incluye también las que están en cero. Si la captura no muestra cuentas con saldo, devuelve {"bank": null, "accounts": []}.`;

export function createGeminiClient(apiKey: string | undefined, model: string, log: { warn: (o: unknown, msg?: string) => void; info?: (o: unknown, msg?: string) => void }): GeminiClient | null {
  if (!apiKey) return null;
  let sdk: Promise<{ GoogleGenAI: new (o: { apiKey: string }) => { models: { generateContent: (r: unknown) => Promise<{ text?: string }> } } }> | null = null;
  const load = () => (sdk ??= import('@google/genai') as unknown as typeof sdk);
  return {
    async transcribe(audio) {
      try {
        const { GoogleGenAI } = await load()!;
        const ai = new GoogleGenAI({ apiKey });
        const t0 = Date.now();
        const res = await Promise.race([
          ai.models.generateContent({
            model,
            contents: [{ role: 'user', parts: [{ inlineData: { mimeType: audio.mime.split(';')[0], data: audio.data } }, { text: 'Transcribe literalmente este audio en español (Perú). Devuelve solo el texto dicho, sin comillas ni comentarios. Si no hay voz o no se entiende, responde exactamente: [inaudible]' }] }],
            config: { temperature: 0, ...(/2\.5/.test(model) ? { thinkingConfig: { thinkingBudget: 0 } } : {}) }
          }),
          new Promise<never>((_, rej) => setTimeout(() => rej(new Error('gemini timeout 25000 ms')), 25000))
        ]);
        const text = (res.text ?? '').trim();
        (log.info ?? log.warn).call(log, { ms: Date.now() - t0, chars: text.length, model }, 'gemini: transcribió audio');
        if (!text || /\[inaudible\]/i.test(text)) return null;
        return entradaHome(text.slice(0, 1000));
      } catch (e) {
        log.warn({ err: (e as Error).message }, 'gemini: no pudo transcribir el audio');
        return null;
      }
    },
    async readAccounts(image) {
      try {
        const { GoogleGenAI } = await load()!;
        const ai = new GoogleGenAI({ apiKey });
        const t0 = Date.now();
        const res = await Promise.race([
          ai.models.generateContent({
            model, contents: [{ role: 'user', parts: [{ inlineData: { mimeType: image.mime, data: image.data } }, { text: LEER_CUENTAS + MONEDA() }] }],
            config: { responseMimeType: 'application/json', temperature: 0, ...(/2\.5/.test(model) ? { thinkingConfig: { thinkingBudget: 0 } } : {}) }
          }),
          new Promise<never>((_, rej) => setTimeout(() => rej(new Error('gemini timeout 30000 ms')), 30000))
        ]);
        const json = JSON.parse((res.text ?? '').trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim());
        const r = LecturaCuentasSchema.safeParse(json);
        (log.info ?? log.warn).call(log, { ms: Date.now() - t0, model, cuentas: r.success ? r.data.accounts.length : -1 }, 'gemini: leyó cuentas');
        if (r.success && home().code === 'USD') for (const a of r.data.accounts) a.currency = 'PEN';
        return r.success && r.data.accounts.length ? r.data : null;
      } catch (e) {
        log.warn({ err: (e as Error).message }, 'gemini: no pudo leer las cuentas');
        return null;
      }
    },
    async understand(input, ctx) {
      try {
        const { GoogleGenAI } = await load()!;
        const ai = new GoogleGenAI({ apiKey });
        const parts: unknown[] = [];
        if (input.image) parts.push({ inlineData: { mimeType: input.image.mime, data: input.image.data } });
        parts.push({ text: input.text && input.text.trim() ? `Mensaje del usuario: ${input.text}` : input.image ? 'Foto de un comprobante. Extrae el movimiento.' : '' });
        const limitMs = input.image ? 25000 : 15000;
        const call = () => Promise.race([
          ai.models.generateContent({
            model,
            contents: [{ role: 'user', parts }],
            config: { systemInstruction: SYSTEM(ctx), responseMimeType: 'application/json', temperature: 0.1, ...(/2\.5/.test(model) ? { thinkingConfig: { thinkingBudget: 0 } } : {}) }
          }),
          new Promise<never>((_, rej) => setTimeout(() => rej(new Error(`gemini timeout ${limitMs} ms`)), limitMs))
        ]);
        const t0 = Date.now();
        let res: { text?: string };
        try { res = await call(); }
        catch (e1) {
          // Reintento solo cuando vale la pena: timeout, 5xx o 429. Un 400/404 (modelo retirado, clave mala) falla igual la segunda vez.
          const m = (e1 as Error).message ?? '';
          const retriable = /timeout|429|5\d\d|RESOURCE_EXHAUSTED|UNAVAILABLE|DEADLINE|fetch failed|ECONNRESET/i.test(m);
          if (!retriable) throw e1;
          log.warn({ err: m, ms: Date.now() - t0, image: !!input.image }, 'gemini: primer intento falló, reintento');
          res = await call();
        }
        (log.info ?? log.warn).call(log, { ms: Date.now() - t0, image: !!input.image, model }, 'gemini: respondió');
        const raw = (res.text ?? '').trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
        const json = JSON.parse(raw);
        const parsed = UnderstandingSchema.safeParse({ ...json, source: 'gemini' });
        if (!parsed.success) {
          log.warn({ issues: parsed.error.issues.slice(0, 3) }, 'gemini devolvió un JSON fuera de forma');
          return null;
        }
        if (home().code === 'USD') for (const it of parsed.data.items) it.currency = 'PEN'; // su moneda principal ya es el dólar
        return parsed.data;
      } catch (e) {
        log.warn({ err: (e as Error).message }, 'gemini falló; se usa el parser por reglas');
        return null;
      }
    }
  };
}
