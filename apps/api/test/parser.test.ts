import { describe, it, expect } from 'vitest';
import { parseByRules } from '../src/bot/rules-parser.js';

const one = (t: string) => parseByRules(t).items[0];

describe('parser de respaldo', () => {
  it('"café 12" → gasto 12 comercio Café', () => {
    const u = parseByRules('café 12');
    expect(u.intent).toBe('registrar');
    expect(one('café 12')).toMatchObject({ type: 'gasto', amount: 12, merchant: 'Café' });
  });
  it('"gasté 40 en taxi"', () => expect(one('gasté 40 en taxi')).toMatchObject({ amount: 40, merchant: 'Taxi' }));
  it('"almuerzo 25 con yape" trae la cuenta', () => expect(one('almuerzo 25 con yape')).toMatchObject({ amount: 25, merchant: 'Almuerzo', account_hint: 'yape' }));
  it('varios gastos con cuenta compartida', () => {
    const u = parseByRules('café 12, taxi 18 y almuerzo 25 con la tarjeta');
    expect(u.items.map((i) => i.amount)).toEqual([12, 18, 25]);
    expect(u.items.every((i) => i.account_hint === 'tarjeta')).toBe(true);
  });
  it('"me pagaron 3500 sueldo" → ingreso', () => expect(one('me pagaron 3500 sueldo')).toMatchObject({ type: 'ingreso', amount: 3500, category_hint: 'sueldo' }));
  it('"pasé 500 a ahorro" → transferencia', () => expect(one('pasé 500 a ahorro')).toMatchObject({ type: 'transferencia', amount: 500, to_account_hint: 'ahorro' }));
  it('"pagué la tarjeta 500" → transferencia a la tarjeta', () => expect(one('pagué la tarjeta 500')).toMatchObject({ type: 'transferencia', amount: 500, to_account_hint: 'tarjeta' }));
  it('"no, eran 30" → corregir monto', () => expect(parseByRules('no, eran 30')).toMatchObject({ intent: 'corregir', correction: { field: 'amount', value: '30' } }));
  it('"era de ayer" → corregir fecha', () => expect(parseByRules('era de ayer')).toMatchObject({ intent: 'corregir', correction: { field: 'date', value: 'ayer' } }));
  it('"cambia el uber a 20" → corregir monto con objetivo', () => expect(parseByRules('cambia el uber a 20')).toMatchObject({ intent: 'corregir', correction: { field: 'amount', value: '20', target: 'uber' } }));
  it('"era con efectivo" → corregir cuenta', () => expect(parseByRules('era con efectivo')).toMatchObject({ intent: 'corregir', correction: { field: 'account', value: 'efectivo' } }));
  it('"era transporte" → corregir categoría', () => expect(parseByRules('era transporte')).toMatchObject({ intent: 'corregir', correction: { field: 'category', value: 'transporte' } }));
  it('"deshacer" y "borra el último"', () => {
    expect(parseByRules('deshacer').intent).toBe('deshacer');
    expect(parseByRules('borra el último').intent).toBe('deshacer');
    expect(parseByRules('Borrar el ultimo').intent).toBe('deshacer');
  });
  it('comandos con y sin barra', () => {
    expect(parseByRules('/saldo').query?.kind).toBe('saldo');
    expect(parseByRules('saldo').query?.kind).toBe('saldo');
    expect(parseByRules('/dia').query?.kind).toBe('dia');
    expect(parseByRules('/mes').query?.kind).toBe('mes');
    expect(parseByRules('/7dias').query?.kind).toBe('7dias');
    expect(parseByRules('/libre').query?.kind).toBe('libre');
    expect(parseByRules('/pendientes').query?.kind).toBe('pendientes');
    expect(parseByRules('/compromisos').query?.kind).toBe('compromisos');
    expect(parseByRules('menu').query?.kind).toBe('menu');
    expect(parseByRules('/web').query?.kind).toBe('web');
    expect(parseByRules('/ayuda').query?.kind).toBe('ayuda');
    expect(parseByRules('hola').query?.kind).toBe('ayuda');
  });
  it('preguntas en lenguaje natural', () => {
    expect(parseByRules('cuánto gasté hoy').query?.kind).toBe('dia');
    expect(parseByRules('qué debo pagar').query?.kind).toBe('compromisos');
    expect(parseByRules('cuánto me queda').query?.kind).toBe('libre');
  });
  it('confirmaciones', () => {
    expect(parseByRules('sí')).toMatchObject({ intent: 'confirmar', confirm: 'si' });
    expect(parseByRules('dale')).toMatchObject({ intent: 'confirmar', confirm: 'si' });
    expect(parseByRules('después')).toMatchObject({ intent: 'confirmar', confirm: 'no' });
  });
  it('monto con decimales, S/ y fecha', () => expect(one('Uber S/ 18.50 ayer')).toMatchObject({ amount: 18.5, merchant: 'Uber', date_hint: 'ayer' }));
  it('cuotas y banco', () => expect(one('compré zapatillas 250 en 3 cuotas con la bbva')).toMatchObject({ amount: 250, merchant: 'Zapatillas', installments: 3, account_hint: 'bbva' }));
  it('gasto sin monto queda para preguntar', () => expect(one('gasté en taxi')).toMatchObject({ amount: null, merchant: 'Taxi' }));
  it('"12 café" también funciona', () => expect(one('12 café')).toMatchObject({ amount: 12, merchant: 'Café' }));
  it('texto que no es nada → otro', () => expect(parseByRules('jajaja qué tal').intent).toBe('otro'));
  it('"hoy almuerzo 15 y taxi 10" reparte la fecha', () => {
    const u = parseByRules('hoy almuerzo 15 y taxi 10');
    expect(u.items.length).toBe(2);
    expect(u.items.every((i) => i.date_hint === 'hoy')).toBe(true);
  });
});
