// Salida del entendimiento (Gemini o parser de respaldo)
import { z } from 'zod';

// Ronda de completitud (frente bot): inicio, presupuesto, forecast, suscripciones, proximos_pagos, registro y mes_tarjeta / mes_vs (variantes de /mes)
export const QueryKinds = ['saldo', 'dia', 'mes', '7dias', 'libre', 'pendientes', 'compromisos', 'menu', 'web', 'ayuda', 'inicio', 'presupuesto', 'forecast', 'suscripciones', 'proximos_pagos', 'registro', 'mes_tarjeta', 'mes_vs', 'ayuda_tope', 'regla'] as const;
export type QueryKind = (typeof QueryKinds)[number];

export const ItemSchema = z.object({
  type: z.enum(['gasto', 'ingreso', 'transferencia']).default('gasto'),
  amount: z.number().nullable().default(null),            // en soles (no centavos)
  currency: z.string().default('PEN'),
  merchant: z.string().nullable().optional(),
  category_hint: z.string().nullable().optional(),
  account_hint: z.string().nullable().optional(),
  card_label: z.string().nullable().optional(),            // nombre de la tarjeta tal como sale en la captura ("BBVA COMPRAS")
  to_account_hint: z.string().nullable().optional(),
  date_hint: z.string().nullable().optional(),             // 'hoy' | 'ayer' | 'YYYY-MM-DD' | 'dd/mm'
  time_hint: z.string().nullable().optional(),             // 'HH:mm'
  installments: z.number().int().nullable().optional(),
  operation_number: z.string().nullable().optional(),
  quantity: z.number().int().nullable().optional(),          // "2 polos a 30": cantidad detectada (el monto es el último número)
  looks_like_person: z.boolean().nullable().optional(),      // destino de transferencia que parece una persona ("a mi mamá")
  note: z.string().nullable().optional(),
  payee: z.string().nullable().optional(),                  // pagado a: tienda o persona (merchant = qué compró)
  to_person: z.boolean().nullable().optional(),             // voucher a una persona (Yape/Plin): merchant es a quién se le pagó, no qué se compró
  phone_last3: z.string().nullable().optional(),            // 3 últimos números del celular de esa persona, si el voucher los muestra
  own_transfer: z.boolean().nullable().optional(),          // el voucher dice que es entre cuentas del mismo titular
  caption: z.string().nullable().optional()                  // texto que el usuario escribió junto a la foto (lo pone el bot, no Gemini)
});
export type Item = z.infer<typeof ItemSchema>;

export const UnderstandingSchema = z.object({
  intent: z.enum(['registrar', 'consulta', 'corregir', 'deshacer', 'confirmar', 'ayuda', 'cuentas', 'otro']),
  items: z.array(ItemSchema).default([]),
  query: z.object({ kind: z.enum(QueryKinds) }).nullable().optional(),
  correction: z.object({
    field: z.enum(['amount', 'date', 'category', 'account']),
    value: z.string(),
    target: z.string().nullable().optional()               // "el uber" en "cambia el uber a 20"
  }).nullable().optional(),
  confirm: z.enum(['si', 'no']).nullable().optional(),
  source: z.enum(['gemini', 'reglas']).default('reglas')
});
export type Understanding = z.infer<typeof UnderstandingSchema>;

/** Cuentas leídas de una captura de la app del banco ("mis productos"). Solo los últimos 4 dígitos, nunca el número completo. */
export const LecturaCuentasSchema = z.object({
  bank: z.string().trim().min(1).max(40).nullable().default(null),
  accounts: z.array(z.object({
    name: z.string().trim().min(1).max(60),
    last4: z.string().nullable().default(null).transform((v) => { const d = (v ?? '').replace(/\D/g, ''); return d.length >= 4 ? d.slice(-4) : null; }),
    currency: z.string().default('PEN').transform((v) => (/usd|\$|d[oó]lar/i.test(v) ? 'USD' as const : 'PEN' as const)),
    balance: z.number().nullable().default(0).transform((v) => v ?? 0),   // en su moneda, con decimales; en tarjetas de crédito, lo que se debe (positivo)
    type: z.enum(['debito', 'cts', 'credito', 'ahorro']).catch('debito')
  })).max(20).default([])
});
export type LecturaCuentas = z.infer<typeof LecturaCuentasSchema>;

export interface UnderstandContext {
  categories: string[];   // etiquetas "Comida › Cafés"
  accounts: string[];     // nombres de cuentas
  today: string;          // YYYY-MM-DD en la zona del usuario
}
