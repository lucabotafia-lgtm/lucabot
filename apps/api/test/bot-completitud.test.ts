// Frente bot · ronda de completitud: frases de configuración que no deben crear gastos, comandos nuevos, R7.6, pago de tarjeta por chat.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { closePool, getPool, findUserByPhone, lastWhatsappTx, listCommitments, listTx, getPrefs, listGoalsExt, listLoans, listNetWorthItems, latestPendingAction, monthLastDay, monthOf, todayYmd } from '@lucabot/core';
import { makeApp, reseed, say, BRANDON } from './helpers.js';
import { parseByRules, isConfigPhrase } from '../src/bot/rules-parser.js';
import { WA_COMMANDS } from '../src/wa/comandos.js';

let app: FastifyInstance;
const db = () => getPool();
const brandon = async () => (await findUserByPhone(db(), BRANDON))!;
/** Cuenta de movimientos del usuario (para probar que una frase NO creó nada) */
async function txCount(): Promise<number> {
  const u = await brandon();
  const r = await db().query<{ n: string }>('select count(*)::text as n from transactions where user_id = $1', [u.id]);
  return Number(r.rows[0].n);
}
const click = (r: { options: { id: string; title: string }[] }, title: RegExp) => {
  const o = r.options.find((x) => title.test(x.title));
  if (!o) throw new Error(`sin botón ${title}: ${r.options.map((x) => x.title).join(' | ')}`);
  return { button_id: o.id, button_title: o.title };
};

beforeAll(async () => {
  await reseed();
  app = await makeApp();
});
afterAll(async () => {
  await app.close();
  await closePool();
});

describe('parser: frases de configuración y pago de tarjeta por nombre', () => {
  it('isConfigPhrase reconoce las frases del Prio 1 y el parser no las vuelve gasto', () => {
    for (const t of ['compromiso alquiler 1400 el 21', 'netflix subió a 35', 'cierre del día a las 22', 'mis gastos menores a 5 soles guárdalos en hormiga', 'mándame los gastos de abril con la black en pdf', 'tope comida 500', 'tengo una moto de 6000']) {
      expect(isConfigPhrase(t), t).toBe(true);
      expect(parseByRules(t).intent, t).toBe('otro');
    }
    expect(isConfigPhrase('café 12')).toBe(false);
    expect(parseByRules('café 12').intent).toBe('registrar');
  });
  it('"pagué 1000 de la black" es un pago a la tarjeta; "pagué 50 de luz con la bbva" sigue siendo gasto', () => {
    const names = ['Efectivo', 'Yape', 'Débito BCP', 'Crédito BBVA Black', 'Ahorro BCP'];
    const u = parseByRules('pagué 1000 de la black', names, ['Crédito BBVA Black']);
    expect(u.items[0]).toMatchObject({ type: 'transferencia', amount: 1000, merchant: 'Pago de tarjeta', to_account_hint: 'tarjeta black' });
    expect(parseByRules('pago black 300 con el bcp', names, ['Crédito BBVA Black']).items[0]).toMatchObject({ type: 'transferencia', amount: 300 });
    const g = parseByRules('pagué 50 de luz con la bbva', names, ['Crédito BBVA Black']);
    expect(g.items[0]).toMatchObject({ type: 'gasto', amount: 50, merchant: 'Luz' });
  });
  it('consultas nuevas del parser', () => {
    expect(parseByRules('/inicio').query?.kind).toBe('inicio');
    expect(parseByRules('/presupuesto').query?.kind).toBe('presupuesto');
    expect(parseByRules('qué pagos vienen').query?.kind).toBe('proximos_pagos');
    expect(parseByRules('/forecast').query?.kind).toBe('forecast');
    expect(parseByRules('/suscripciones').query?.kind).toBe('suscripciones');
    expect(parseByRules('/registro').query?.kind).toBe('registro');
    expect(parseByRules('solo tarjeta').query?.kind).toBe('mes_tarjeta');
    expect(parseByRules('¿cómo voy este mes comparado con el anterior?').query?.kind).toBe('mes_vs');
    expect(parseByRules('/menu').query?.kind).toBe('menu');
  });
  it('la lista de comandos de WhatsApp no pasa de 30 e incluye los nuevos', () => {
    expect(WA_COMMANDS.length).toBeLessThanOrEqual(30);
    for (const n of ['inicio', 'presupuesto', 'forecast', 'suscripciones', 'registro']) expect(WA_COMMANDS.some((c) => c.name === n), n).toBe(true);
  });
});

describe('Prio 1: ninguna frase de configuración crea un gasto', () => {
  it('"cierre del día a las 22" ajusta la hora', async () => {
    const before = await txCount();
    const r = await say(app, BRANDON, { text: 'cierre del día a las 22' });
    expect(r.text).toContain('22:00');
    expect(await txCount()).toBe(before);
    const u = await brandon();
    expect((await getPrefs(db(), u.id)).cierre_dia_hora).toBe(22);
  });

  it('"compromiso alquiler 1400 el 21" actualiza el que ya existe; "compromiso internet 120 el 10" lo crea', async () => {
    const before = await txCount();
    const r = await say(app, BRANDON, { text: 'compromiso alquiler 1400 el 21' });
    expect(r.text).toMatch(/Alquiler.*ya existía/);
    const r2 = await say(app, BRANDON, { text: 'compromiso internet 120 el 10' });
    expect(r2.text).toMatch(/Compromiso \*Internet\* · S\/\. 120\.00 · cada 10/);
    expect(r2.options.map((o) => o.title).slice(0, 2)).toEqual(['Ver compromisos', 'Deshacer']);
    expect(await txCount()).toBe(before);
    const u = await brandon();
    const c = (await listCommitments(db(), u.id)).find((x) => x.name === 'Internet');
    expect(c).toMatchObject({ amount_cents: 12000, due_day: 10, frequency: 'mensual' });
    // Deshacer lo desactiva
    const undo = await say(app, BRANDON, click(r2, /Deshacer/));
    expect(undo.text).toMatch(/quité/);
    expect((await listCommitments(db(), u.id)).some((x) => x.name === 'Internet')).toBe(false);
  });

  it('"netflix subió a 35" pregunta ¿Desde cuándo? con 3 botones; "Desde ahora" cambia el monto', async () => {
    const before = await txCount();
    const r = await say(app, BRANDON, { text: 'netflix subió a 35' });
    expect(r.text).toMatch(/Netflix\*: de S\/\. 30\.00 a \*S\/\. 35\.00\*/);
    expect(r.options.map((o) => o.title)).toEqual(['Solo este mes', 'Desde ahora', 'Todos']);
    expect(await txCount()).toBe(before);
    const ok = await say(app, BRANDON, click(r, /Desde ahora/));
    expect(ok.text).toMatch(/Netflix\* ahora es S\/\. 35\.00/);
    const u = await brandon();
    expect((await listCommitments(db(), u.id)).find((x) => x.name === 'Netflix')?.amount_cents).toBe(3500);
  });

  it('"Solo este mes" con la tabla de overrides del calendario: el monto del mes se propone al decir "pagué agua"', async () => {
    await say(app, BRANDON, { text: 'compromiso agua 60 el 28' });
    const r = await say(app, BRANDON, { text: 'agua subió a 70' });
    const ok = await say(app, BRANDON, click(r, /Solo este mes/));
    expect(ok.text).toMatch(/solo en .*vuelve a S\/\. 60\.00/);
    const u = await brandon();
    expect((await listCommitments(db(), u.id)).find((x) => x.name === 'Agua')?.amount_cents).toBe(6000);
    // con commitment_overrides (frente calendario) la excepción vive en la tabla, no en una acción pendiente
    const pay = await say(app, BRANDON, { text: 'pagué agua' });
    expect(pay.text).toMatch(/Agua está pendiente este mes por S\/\. 70\.00/);
    await say(app, BRANDON, click(pay, /Cancelar/));
  });

  it('"pausa spotify" lo saca de los compromisos y "reanuda spotify" lo devuelve', async () => {
    const r = await say(app, BRANDON, { text: 'pausa spotify' });
    expect(r.text).toMatch(/Spotify\* queda en pausa/);
    const u = await brandon();
    // revisión v0.9: la pausa por chat es la misma que la de Calendario web (paused_at): sigue en la lista, en pausa y sin ocurrencias
    const paused = (await listCommitments(db(), u.id)).find((x) => x.name === 'Spotify');
    expect(paused?.paused_at).toBeTruthy();
    const { commitmentOccurrences, monthFirstDay, monthLastDay, monthOf, todayYmd } = await import('@lucabot/core');
    const m = monthOf(todayYmd(new Date(), u.timezone));
    expect((await commitmentOccurrences(db(), u.id, monthFirstDay(m), monthLastDay(m))).some((o) => o.name === 'Spotify')).toBe(false);
    const r2 = await say(app, BRANDON, { text: 'reanuda spotify' });
    expect(r2.text).toMatch(/Spotify\* vuelve/);
    expect((await listCommitments(db(), u.id)).find((x) => x.name === 'Spotify')?.paused_at).toBeNull();
  });

  it('"mis gastos menores a 5 soles guárdalos en hormiga" responde la consulta y no registra S/. 5.00', async () => {
    const before = await txCount();
    const r = await say(app, BRANDON, { text: 'mis gastos menores a 5 soles guárdalos en hormiga' });
    expect(r.text).toMatch(/Gastos de hasta S\/\. 5\.00 este mes|no tienes gastos de S\/\. 5\.00/);
    expect(r.text).toContain('Hormiga');
    expect(await txCount()).toBe(before);
  });

  it('"qué pagos vienen" lista los próximos 30 días con los 3 más grandes', async () => {
    const r = await say(app, BRANDON, { text: 'qué pagos vienen' });
    expect(r.text).toMatch(/Próximos 30 días/);
    expect(r.text).toMatch(/Los 3 más grandes/);
  });

  it('"modo discreto" oculta los montos y "mostrar" los devuelve', async () => {
    const on = await say(app, BRANDON, { text: 'modo discreto' });
    expect(on.text).toContain('Modo discreto');
    const saldo = await say(app, BRANDON, { text: '/saldo' });
    expect(saldo.text).toContain('S/. •••');
    expect(saldo.text).not.toMatch(/S\/\. \d/);
    const off = await say(app, BRANDON, { text: 'mostrar' });
    expect(off.text).toMatch(/vuelvo a mostrar/);
    expect((await say(app, BRANDON, { text: '/saldo' })).text).toMatch(/S\/\. \d/);
  });

  it('"pagué 1000 de la black" registra el pago a la tarjeta (nombre "Pago de tarjeta") y avisa el saldo que queda', async () => {
    const u = await brandon();
    // el saldo de la tarjeta viene del seed; para el aviso basta con que sea un pago parcial o total
    const r = await say(app, BRANDON, { text: 'pagué 1000 de la black' });
    expect(r.text).toMatch(/^✅ Pago de tarjeta · S\/\. 1,000\.00 · .* → Crédito BBVA Black/);
    expect(r.text).toMatch(/💳 Crédito BBVA Black/);
    const last = await lastWhatsappTx(db(), u.id);
    expect(last).toMatchObject({ type: 'transferencia', amount_cents: 100000, merchant: 'Pago de tarjeta' });
    expect(r.text).toMatch(/Quedan \*S\/\. [\d,.]+\* del cierre|al día|en cero/);
    if (/Quedan/.test(r.text)) {
      expect(r.text).toMatch(/intereses/);
      expect(r.options.map((o) => o.title)).toContain('Pagar el resto');
    }
    await say(app, BRANDON, { text: 'deshacer' });
  });

  it('"pagué la tarjeta bbva 500" ya no pierde la palabra "tarjeta" (bug "Pago de")', async () => {
    const r = await say(app, BRANDON, { text: 'pagué la tarjeta bbva 500' });
    expect(r.text).toMatch(/^✅ Pago de tarjeta · S\/\. 500\.00/);
    await say(app, BRANDON, { text: 'deshacer' });
  });

  it('"mándame los gastos de abril con la black en pdf" responde con el enlace (PDF si existe la ruta; si no, Transacciones)', async () => {
    const before = await txCount();
    const r = await say(app, BRANDON, { text: 'mándame los gastos de abril con la black en pdf' });
    expect(r.text).toMatch(/📄 Gastos de abril \d{4} con Crédito BBVA Black/);
    expect(r.text).toMatch(/\/entrar\//);
    expect(await txCount()).toBe(before);
  });

  it('"tengo una moto de 6,000" entra al patrimonio como activo', async () => {
    const before = await txCount();
    const r = await say(app, BRANDON, { text: 'tengo una moto de 6,000' });
    expect(r.text).toMatch(/Anoté \*Moto\* por S\/\. 6,000\.00 como activo/);
    expect(r.text).toMatch(/Patrimonio neto/);
    expect(await txCount()).toBe(before);
    const u = await brandon();
    expect((await listNetWorthItems(db(), u.id)).some((i) => i.name === 'Moto' && i.type === 'vehiculo')).toBe(true);
  });

  it('"tope comida 500" cambia el tope de la categoría', async () => {
    const before = await txCount();
    const r = await say(app, BRANDON, { text: 'tope comida 500' });
    expect(r.text).toMatch(/Tope de \*🍔 Comida\*: S\/\. 500\.00/);
    expect(await txCount()).toBe(before);
    const p = await say(app, BRANDON, { text: '/presupuesto' });
    expect(p.text).toMatch(/Comida: S\/\. [\d,.]+ de S\/\. 500\.00/);
  });

  it('"no me preguntes para registrar gastos, pero sí para mover plata" no crea nada y responde el ajuste', async () => {
    const before = await txCount();
    const r = await say(app, BRANDON, { text: 'no me preguntes para registrar gastos, pero sí para mover plata' });
    // la frase la responde la tarjeta de permisos del asistente (una sola salida)
    expect(r.text).toMatch(/Registrar gastos e ingresos: lo hago solo/);
    expect(r.text).toMatch(/Mover plata entre cuentas: te pregunto/);
    expect(await txCount()).toBe(before);
  });

  it('"/inversiones" abre el módulo y "no uso inversiones, sácalo" lo apaga', async () => {
    expect((await say(app, BRANDON, { text: '/inversiones' })).text).toMatch(/Inversiones/);
    await say(app, BRANDON, { text: 'no uso inversiones, sácalo' });
    expect((await say(app, BRANDON, { text: '/inversiones' })).text).toMatch(/apagad/i);
    await say(app, BRANDON, { text: 'prende inversiones' });
    expect((await say(app, BRANDON, { text: '/inversiones' })).text).toMatch(/Todavía no tienes/);
  });

  it('una frase de configuración que nadie entiende no se guarda como gasto por confirmar', async () => {
    const before = await txCount();
    const r = await say(app, BRANDON, { text: 'recurrente 99 cosas raras subió a 12 al mes xq' });
    expect(r.text).toMatch(/parece un ajuste|Compromiso|compromiso/);
    expect(await txCount()).toBe(before);
  });
});

describe('Prio 2: comandos nuevos', () => {
  it('/presupuesto: topes con semáforo, 50/30/20 y botones', async () => {
    const r = await say(app, BRANDON, { text: '/presupuesto' });
    expect(r.text).toMatch(/🎯 \*Presupuesto · /);
    expect(r.text).toMatch(/[🔴🟡🟢] 🏠 Vivienda/);
    expect(r.text).toMatch(/50\/30\/20/);
    expect(r.options.map((o) => o.title)).toEqual(['Ajustar un tope', 'Ver 50/30/20', 'Cierre estimado']);
    const regla = await say(app, BRANDON, click(r, /50\/30\/20/));
    expect(regla.text).toMatch(/⚖️ \*50\/30\/20/);
  });
  it('/inicio: resumen del Home con Libre, Hoy y pendientes', async () => {
    const r = await say(app, BRANDON, { text: '/inicio' });
    expect(r.text).toMatch(/Brandon 👋/);
    expect(r.text).toMatch(/Libre para gastar\*: \*S\/\. /);
    expect(r.text).toMatch(/Hoy llevas/);
    expect(r.text).toMatch(/Disponible S\/\. /);
    expect(r.options.length).toBeGreaterThan(0);
  });
  it('/suscripciones: recurrentes con estimado anual', async () => {
    const r = await say(app, BRANDON, { text: '/suscripciones' });
    expect(r.text).toMatch(/Suscripciones y recurrentes\* · S\/\. [\d,.]+ al mes · \*S\/\. [\d,.]+ al año\*/);
    expect(r.text).toMatch(/Netflix: S\/\. 35\.00\/mes \(día 17\) → S\/\. 420\.00\/año/);
  });
  it('/registro y /forecast', async () => {
    expect((await say(app, BRANDON, { text: '/registro' })).text).toMatch(/Cómo registrar/);
    const f = await say(app, BRANDON, { text: '/forecast' });
    expect(f.text).toMatch(/Cierre estimado|El mes ya cerró/);
    if (/Cierre estimado/.test(f.text)) expect(f.text).toMatch(/Libre al cierre: \*S\/\. /);
  });
  it('/mes trae "Con tarjeta", hormiga y forecast, con botones Solo tarjeta / vs mes anterior / Mis metas', async () => {
    const r = await say(app, BRANDON, { text: '/mes' });
    expect(r.text).toMatch(/💳 Con tarjeta: \d+ % de lo gastado/);
    expect(r.options.map((o) => o.title)).toEqual(['Solo tarjeta', 'vs mes anterior', 'Mis metas']);
    const t = await say(app, BRANDON, click(r, /Solo tarjeta/));
    expect(t.text).toMatch(/solo tarjeta\*/);
    expect(t.text).toMatch(/Crédito BBVA Black: S\/\. /);
    const vs = await say(app, BRANDON, { text: 'vs mes anterior' });
    expect(vs.text).toMatch(/📊 \*\w+ vs \w+\*/);
    expect(vs.text).toMatch(/Gastos: S\/\. [\d,.]+ vs S\/\. [\d,.]+/);
    const m = await say(app, BRANDON, click(r, /Mis metas/));
    expect(m.text).toMatch(/Tus metas/);
  });
  it('/reporte ofrece la lista 1-5 y "2" abre "Dónde se te va"', async () => {
    const r = await say(app, BRANDON, { text: '/reporte' });
    expect(r.options.map((o) => o.title).slice(0, 5)).toEqual(['1. Tipos y categorías', '2. Dónde se te va', '3. Hormiga', expect.stringMatching(/^4\. Tu \d{4}$/), '5. Mandar PDF']);
    const d = await say(app, BRANDON, { text: '2' });
    expect(d.text).toMatch(/Dónde se te va/);
    const t = await say(app, BRANDON, click(r, /Tipos/));
    expect(t.text).toMatch(/Tipos y categorías/);
    expect(t.text).toMatch(/% del ingreso|Tasa de ahorro/);
    const a = await say(app, BRANDON, click(r, /^4\. Tu/));
    expect(a.text).toMatch(/🎉 \*Tu \d{4}\*/);
  });
  it('/calendario muestra las bolitas por semana y los días en verde', async () => {
    const r = await say(app, BRANDON, { text: '/calendario' });
    expect(r.text).toMatch(/L M X J V S D/);
    expect(r.text).toMatch(/Días en verde: \d+ de \d+ · meta de hoy S\/\. /);
  });
  it('/tarjetas trae Mes a mes y Por persona; /asesor sus 3 botones; /racha el patrón', async () => {
    const t = await say(app, BRANDON, { text: '/tarjetas' });
    expect(t.options.map((o) => o.title)).toEqual(expect.arrayContaining(['Mes a mes', 'Por persona']));
    const mm = await say(app, BRANDON, click(t, /Mes a mes/));
    expect(mm.text).toMatch(/mes a mes\*/);
    const a = await say(app, BRANDON, { text: '/asesor' });
    expect(a.options.map((o) => o.title)).toEqual(['Ver sugerencias', '¿Me alcanza…?', 'Preguntar']);
    const s = await say(app, BRANDON, click(a, /Ver sugerencias/));
    expect(s.text).toMatch(/Sugerencias nuevas|No hay sugerencias nuevas/);
    const rc = await say(app, BRANDON, { text: '/racha' });
    expect(rc.text).toMatch(/Patrón: los \w+ son tu día flojo|Sin días en rojo/);
  });
  it('/diagnostico se puede hacer por chat: 8 preguntas y puntaje', async () => {
    const r = await say(app, BRANDON, { text: '/diagnostico' });
    let q = await say(app, BRANDON, click(r, /Hacerlo aquí|Repetir aquí/));
    for (let i = 0; i < 8; i++) {
      expect(q.text).toMatch(new RegExp(`\\*${i + 1} de 8 · `));
      expect(q.options.length).toBe(4);
      q = await say(app, BRANDON, { button_id: q.options[3].id, button_title: q.options[3].title });
    }
    expect(q.text).toMatch(/Tu salud financiera: 100 \/ 100/);
    expect(q.text).toMatch(/3 acciones/);
    expect(q.options.map((o) => o.title)).toContain('Ver la rueda');
  });
});

describe('R7.6: corrección del último registro con efecto y huella', () => {
  it('"no, eran 30" corrige, responde el efecto en el presupuesto y marca edited_from_whatsapp', async () => {
    await say(app, BRANDON, { text: 'pollo a la brasa 20 con yape' });
    const u = await brandon();
    const before = await lastWhatsappTx(db(), u.id);
    const r = await say(app, BRANDON, { text: 'no, eran 30' });
    expect(r.text).toMatch(/ahora es S\/\. 30\.00/);
    expect(r.text).toMatch(/Comida: S\/\. [\d,.]+ de S\/\. /);
    expect(r.text).toMatch(/Libre para gastar: S\/\. /);
    const row = await db().query<{ edited_from_whatsapp: { antes: { amount_cents: number }; despues: { amount_cents: number }; fecha: string } | null }>('select edited_from_whatsapp from transactions where id = $1', [before!.id]);
    expect(row.rows[0].edited_from_whatsapp?.antes.amount_cents).toBe(2000);
    expect(row.rows[0].edited_from_whatsapp?.despues.amount_cents).toBe(3000);
    expect(row.rows[0].edited_from_whatsapp?.fecha).toBeTruthy();
    const r2 = await say(app, BRANDON, { text: 'era de ayer' });
    expect(r2.text).toMatch(/quedó con fecha Ayer/);
    const row2 = await db().query<{ e: { antes: { amount_cents: number } } }>('select edited_from_whatsapp as e from transactions where id = $1', [before!.id]);
    expect(row2.rows[0].e.antes.amount_cents).toBe(2000); // el "antes" original se conserva
    await say(app, BRANDON, { text: 'deshacer' });
  });
});

describe('clasificación en lote y metas/préstamos por chat', () => {
  it('"1 comida, 2 ropa" clasifica los pendientes numerados de /pendientes', async () => {
    await say(app, BRANDON, { text: 'zzkprimero 7' });
    await say(app, BRANDON, { text: 'zzksegundo 9' });
    const p = await say(app, BRANDON, { text: '/pendientes' });
    expect(p.text).toMatch(/1\. .*Zzk/);
    expect(p.text).toMatch(/"1 comida, 2 ropa"/);
    const r = await say(app, BRANDON, { text: '1 comida, 2 ropa' });
    expect(r.text).toMatch(/Clasifiqué 2/);
    const u = await brandon();
    const l = await listTx(db(), u.id, u.timezone, { period: 'anio', q: 'Zzk' });
    expect(l.items.every((t) => t.status === 'confirmada' && t.category)).toBe(true);
    for (const t of l.items) await db().query('delete from transactions where id = $1', [t.id]);
  });
  it('"quiero ahorrar para cusco, 2000 para julio" crea la meta en el orden del Preview', async () => {
    const r = await say(app, BRANDON, { text: 'quiero ahorrar para cusco, 2000 para julio' });
    expect(r.text).toMatch(/Meta \*Cusco\* · S\/\. 2,000\.00/);
    expect(r.options.length).toBe(3);
    const u = await brandon();
    expect((await listGoalsExt(db(), u.id)).some((g) => g.name === 'Cusco')).toBe(true);
  });
  it('"le presté 150 a maria" pregunta ¿para cuándo? y "Fin de mes" guarda la fecha', async () => {
    const r = await say(app, BRANDON, { text: 'le presté 150 a maria' });
    expect(r.text).toMatch(/¿Para cuándo te lo devuelve\?/);
    expect(r.options.map((o) => o.title)).toEqual(['Esta semana', 'Fin de mes', 'Sin fecha']);
    const ok = await say(app, BRANDON, click(r, /Fin de mes/));
    expect(ok.text).toMatch(/Maria te devuelve S\/\. 150\.00 el/);
    const u = await brandon();
    const l = (await listLoans(db(), u.id, { person: 'maria', status: 'activo' }))[0];
    expect(l.due_date).toBe(monthLastDay(monthOf(todayYmd(new Date(), u.timezone))));
  });
  it('"quiero comprarme una moto de 8,000 hoy" simula; "¿me alcanza para el viaje a cusco en julio?" usa la meta', async () => {
    const r = await say(app, BRANDON, { text: 'quiero comprarme una moto de 8,000 hoy' });
    expect(r.text).toMatch(/¿Me alcanza\? · Moto · S\/\. 8,000\.00/);
    const g = await say(app, BRANDON, { text: '¿me alcanza para el viaje a cusco en julio?' });
    expect(g.text).toMatch(/¿Me alcanza\?/);
    expect(g.text).toMatch(/Usé lo que le falta a tu meta/);
  });
  it('"cómo se calculó" explica el Libre con los números del mes', async () => {
    const r = await say(app, BRANDON, { text: 'cómo se calculó' });
    expect(r.text).toMatch(/Cómo se calcula tu Libre/);
    expect(r.text).toMatch(/= \*Libre: S\/\. /);
  });
});
