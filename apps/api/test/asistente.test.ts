// Módulo asistente (A1 · R7.7 · R7.8): POST /api/asistente y sus respuestas tipadas, aprobar/rechazar/deshacer,
// permisos "Solo | Pregunta" en Configuración › Asistente, la frase de permisos por WhatsApp y el parser de la frase.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { closePool, getPool, findUserByPhone, getAsistentePermisos, parsePermisosFrase, normalizarPermisos, PERMISOS_DEFAULT, type UserRow } from '@lucabot/core';
import { makeApp, reseed, login, auth, say, BRANDON, BRENDA } from './helpers.js';

let app: FastifyInstance;
let H: Record<string, string>;
let HR: Record<string, string>;
let brandon: UserRow;
const db = () => getPool();
const post = async (url: string, headers: Record<string, string>, payload: unknown) => {
  const r = await app.inject({ method: 'POST', url, headers, payload: payload as Record<string, unknown> });
  return { status: r.statusCode, body: r.json() };
};
const ask = (texto: string, headers = H, historial = 0) => post('/api/asistente', headers, { texto, historial });
const txCount = async (uid: string) => (await db().query('select count(*)::int as n from transactions where user_id = $1', [uid])).rows[0].n as number;
const lastTx = async (uid: string) => (await db().query('select * from transactions where user_id = $1 order by created_at desc limit 1', [uid])).rows[0];

beforeAll(async () => {
  await reseed();
  app = await makeApp();
  H = auth(await login(app, BRANDON));
  HR = auth(await login(app, BRENDA));
  brandon = (await findUserByPhone(db(), BRANDON))!;
});
afterAll(async () => {
  await app.close();
  await closePool();
});

describe('1 · parser de la frase de permisos (core)', () => {
  it('"no me preguntes para registrar gastos, pero sí para mover plata" → registrar solo, mover pregunta', () => {
    expect(parsePermisosFrase('no me preguntes para registrar gastos, pero sí para mover plata')).toEqual({ registrar: 'solo', mover: 'pregunta' });
  });
  it('"pregúntame siempre antes de borrar" → borrar pregunta; "hazlo solo con los pagos" → pagos solo', () => {
    expect(parsePermisosFrase('pregúntame siempre antes de borrar')).toEqual({ borrar: 'pregunta' });
    expect(parsePermisosFrase('hazlo solo con los pagos de tarjeta')).toEqual({ pagos: 'solo' });
  });
  it('una frase que no habla de preguntar o confirmar no es de permisos', () => {
    expect(parsePermisosFrase('café 12 con yape')).toBeNull();
    expect(parsePermisosFrase('registra 25 de almuerzo')).toBeNull();
  });
  it('normalizarPermisos completa lo que falta con los valores por defecto', () => {
    expect(normalizarPermisos({ mover: 'solo', basura: 'x' })).toEqual({ ...PERMISOS_DEFAULT, mover: 'solo' });
    expect(normalizarPermisos(null)).toEqual(PERMISOS_DEFAULT);
  });
});

describe('2 · POST /api/asistente: navegar y tarjetas', () => {
  it('sin sesión → 401; sin texto ni imagen → 400', async () => {
    expect((await post('/api/asistente', {}, { texto: 'hola' })).status).toBe(401);
    expect((await post('/api/asistente', H, {})).status).toBe(400);
  });
  it('"dame el flujo del mes" → navegar a /flujo?p=mes', async () => {
    const r = await ask('dame el flujo del mes');
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ tipo: 'navegar', href: '/flujo?p=mes' });
    expect(r.body.acciones[0]).toMatchObject({ tipo: 'navegar', href: '/flujo?p=mes' });
  });
  it('"abre transacciones" y "presupuestos" a secas también navegan; "pendientes" va filtrado', async () => {
    expect((await ask('abre transacciones')).body).toMatchObject({ tipo: 'navegar', href: '/transacciones' });
    expect((await ask('presupuestos')).body).toMatchObject({ tipo: 'navegar', href: '/presupuestos' });
    expect((await ask('llévame a los pendientes')).body).toMatchObject({ tipo: 'navegar', href: '/transacciones?estado=por_confirmar' });
  });
  it('"¿cuánto gasté hoy?" → tarjeta "Hoy · N gastos" con "Ver en Transacciones"', async () => {
    const r = await ask('¿cuánto gasté hoy?');
    expect(r.body.tipo).toBe('tarjeta');
    expect(r.body.titulo).toMatch(/^Hoy · \d+ gastos?$/);
    expect(r.body.texto).toMatch(/Hoy llevas S\/\. /);
    expect(r.body.acciones).toContainEqual({ tipo: 'navegar', label: 'Ver en Transacciones', href: '/transacciones?p=hoy' });
  });
  it('saldo, libre, mes, 7 días, pendientes y compromisos responden con tarjeta y líneas', async () => {
    for (const [q, titulo] of [['saldo', /Tu plata hoy/], ['cuánto me queda', /Libre para gastar/], ['cómo voy', /día \d+ de \d+/], ['semana', /Últimos 7 días/], ['pendientes', /Pendientes/], ['qué debo pagar', /Próximos pagos/]] as const) {
      const r = await ask(q);
      expect(r.body.tipo, q).toBe('tarjeta');
      expect(r.body.titulo, q).toMatch(titulo);
      expect(Array.isArray(r.body.lineas), q).toBe(true);
    }
  });
  it('"gastos de abril" → tarjeta del periodo; "gastos del semestre" → duda con dos chips', async () => {
    const a = await ask('mis gastos de abril');
    expect(a.body).toMatchObject({ tipo: 'tarjeta', titulo: 'Gastos · abril' });
    const d = await ask('dame los gastos del semestre');
    expect(d.body.tipo).toBe('texto');
    expect(d.body.texto).toBe('¿Cuál semestre?');
    expect(d.body.acciones.map((x: { label: string }) => x.label)).toEqual(['Últimos 6 meses', 'Enero a junio']);
    const seis = await ask(d.body.acciones[0].texto);
    expect(seis.body).toMatchObject({ tipo: 'tarjeta', titulo: 'Gastos · últimos 6 meses' });
  });
  it('"hola" → ayuda con chips de ejemplo; un texto sin monto no crea nada', async () => {
    const n = await txCount(brandon.id);
    const h = await ask('hola');
    expect(h.body.tipo).toBe('texto');
    expect(h.body.acciones.length).toBeGreaterThanOrEqual(3);
    const x = await ask('bla bla bla qué tal');
    expect(x.body.tipo).toBe('texto');
    expect(x.body.texto).toMatch(/No vi ningún monto/);
    expect(await txCount(brandon.id)).toBe(n);
  });
  it('conversación larga y no entendida → ofrece pasar a Asesor IA con el texto', async () => {
    const r = await ask('bla bla bla qué tal', H, 8);
    expect(r.body.acciones).toContainEqual(expect.objectContaining({ tipo: 'asesor', href: expect.stringMatching(/^\/asesor\?t=chat&q=/) }));
  });
});

describe('3 · registro con permisos (registrar: solo por defecto)', () => {
  it('"registra 25 de almuerzo con yape" se registra de frente (source web) y devuelve Deshacer', async () => {
    const n = await txCount(brandon.id);
    const r = await ask('registra 25 de almuerzo con yape');
    expect(r.body.tipo).toBe('registro');
    expect(r.body.requiere_ok).toBe(false);
    expect(r.body.propuesta).toMatchObject({ tipo: 'gasto', monto_cents: 2500, cuenta: 'Yape', accion: 'registrar', mueve_plata: false });
    expect(r.body.propuesta.categoria).toMatch(/Comida/);
    expect(r.body.tx_ids).toHaveLength(1);
    expect(r.body.acciones[0]).toMatchObject({ tipo: 'deshacer', tx_ids: r.body.tx_ids });
    expect(await txCount(brandon.id)).toBe(n + 1);
    const row = await lastTx(brandon.id);
    expect(row.source).toBe('web');
    expect(row.amount_cents).toBe(2500);
    // deshacer
    const u = await post('/api/asistente/deshacer', H, { tx_ids: r.body.tx_ids });
    expect(u.body.tipo).toBe('texto');
    expect(u.body.texto).toMatch(/↩️ Listo, borré Almuerzo · S\/\. 25\.00/);
    expect(await txCount(brandon.id)).toBe(n);
  });
  it('corrección "no, eran 30" sobre el último registro de la web (clasificar: solo)', async () => {
    await ask('taxi 18 con efectivo');
    const r = await ask('no, eran 30');
    expect(r.body.tipo).toBe('texto');
    expect(r.body.texto).toMatch(/Taxi ahora es S\/\. 30\.00/);
    expect((await lastTx(brandon.id)).amount_cents).toBe(3000);
    const d = await ask('era de ayer');
    expect(d.body.texto).toMatch(/quedó con fecha ayer/);
  });
  it('"deshacer" escrito pide confirmación (borrar: pregunta) y "sí" la ejecuta', async () => {
    const n = await txCount(brandon.id);
    const r = await ask('deshacer');
    expect(r.body).toMatchObject({ tipo: 'registro', requiere_ok: true });
    expect(r.body.propuesta.accion).toBe('borrar');
    expect(r.body.acciones.map((a: { tipo: string }) => a.tipo)).toEqual(['aprobar', 'rechazar']);
    expect(await txCount(brandon.id)).toBe(n);
    const si = await ask('sí');
    expect(si.body.texto).toMatch(/↩️ Borré Taxi/);
    expect(await txCount(brandon.id)).toBe(n - 1);
  });
  it('una transferencia (mover: pregunta) devuelve propuesta con requiere_ok y no registra hasta aprobar', async () => {
    const n = await txCount(brandon.id);
    const r = await ask('pasé 200 a ahorro');
    expect(r.body).toMatchObject({ tipo: 'registro', requiere_ok: true });
    expect(r.body.propuesta).toMatchObject({ tipo: 'transferencia', accion: 'mover', mueve_plata: true, monto_cents: 20000 });
    expect(r.body.propuesta_id).toBeTruthy();
    expect(await txCount(brandon.id)).toBe(n);
    const ok = await post('/api/asistente/aprobar', H, { propuesta_id: r.body.propuesta_id });
    expect(ok.body).toMatchObject({ tipo: 'registro', requiere_ok: false });
    expect(ok.body.tx_ids).toHaveLength(1);
    expect(await txCount(brandon.id)).toBe(n + 1);
    expect((await lastTx(brandon.id)).type).toBe('transferencia');
    // una propuesta aprobada no se puede volver a aprobar
    expect((await post('/api/asistente/aprobar', H, { propuesta_id: r.body.propuesta_id })).status).toBe(404);
  });
  it('rechazar borra la propuesta sin registrar', async () => {
    const n = await txCount(brandon.id);
    const r = await ask('pasé 50 a ahorro');
    const no = await post('/api/asistente/rechazar', H, { propuesta_id: r.body.propuesta_id });
    expect(no.body.texto).toMatch(/no hice nada/);
    expect(await txCount(brandon.id)).toBe(n);
  });
  it('gasto repetido → requiere_ok con aviso "Ya registrado"', async () => {
    await ask('cine 40 con yape');
    const r = await ask('cine 40 con yape');
    expect(r.body).toMatchObject({ tipo: 'registro', requiere_ok: true });
    expect(r.body.propuesta.aviso).toMatch(/^Ya registrado/);
    await post('/api/asistente/rechazar', H, { propuesta_id: r.body.propuesta_id });
  });
  it('gasto sin monto → pregunta el monto y manda el prefijo para completar', async () => {
    const r = await ask('gasté en farmacia');
    expect(r.body.tipo).toBe('texto');
    expect(r.body.texto).toMatch(/¿Cuánto fue el farmacia\?/);
    expect(r.body.esperando).toMatchObject({ monto_para: 'Farmacia' });
  });
  it('la propuesta de otro usuario no se puede aprobar', async () => {
    const r = await ask('pasé 10 a ahorro');
    expect((await post('/api/asistente/aprobar', HR, { propuesta_id: r.body.propuesta_id })).status).toBe(404);
    await post('/api/asistente/rechazar', H, { propuesta_id: r.body.propuesta_id });
  });
});

describe('4 · R7.7 varios movimientos en un mensaje', () => {
  it('con registrar en Pregunta, "café 12, taxi 18 y almuerzo 25" → tarjeta de cambios; Aprobar los 3 / Rechazar / Solo uno', async () => {
    await app.inject({ method: 'PUT', url: '/api/asistente/permisos', headers: H, payload: { registrar: 'pregunta' } });
    const n = await txCount(brandon.id);
    const r = await ask('café 12, taxi 18 y almuerzo 25');
    expect(r.body.tipo).toBe('cambios');
    expect(r.body.requiere_ok).toBe(true);
    expect(r.body.items).toHaveLength(3);
    expect(r.body.items.map((i: { mueve_plata: boolean }) => i.mueve_plata)).toEqual([false, false, false]);
    expect(r.body.items.map((i: { requiere_ok: boolean }) => i.requiere_ok)).toEqual([true, true, true]);
    const labels = r.body.acciones.map((a: { label: string }) => a.label);
    expect(labels[0]).toBe('Aprobar los 3');
    expect(labels[1]).toBe('Rechazar');
    expect(r.body.acciones.filter((a: { solo?: number }) => a.solo).map((a: { solo: number }) => a.solo)).toEqual([1, 2, 3]);
    expect(await txCount(brandon.id)).toBe(n);
    // Solo uno: el café
    const uno = await post('/api/asistente/aprobar', H, { propuesta_id: r.body.propuesta_id, solo: [1] });
    expect(uno.body.tipo).toBe('registro');
    expect(uno.body.texto).toMatch(/Registré solo 1 de 3/);
    expect(await txCount(brandon.id)).toBe(n + 1);
    await app.inject({ method: 'PUT', url: '/api/asistente/permisos', headers: H, payload: { registrar: 'solo' } });
  });
  it('una transferencia dentro de la propuesta va marcada como "mueve plata" (R7.7)', async () => {
    const r = await ask('pasé 80 a ahorro');
    expect(r.body.propuesta).toMatchObject({ mueve_plata: true, accion: 'mover', requiere_ok: true });
    await post('/api/asistente/rechazar', H, { propuesta_id: r.body.propuesta_id });
  });
  it('cuando ninguno requiere OK (dos gastos) se registran de frente y devuelve "Deshacer los 2"; deshacer los borra', async () => {
    const n = await txCount(brandon.id);
    const r = await ask('chicles 2 y agua 3');
    expect(r.body).toMatchObject({ tipo: 'cambios', requiere_ok: false });
    expect(r.body.tx_ids).toHaveLength(2);
    expect(r.body.acciones[0]).toMatchObject({ tipo: 'deshacer', label: 'Deshacer los 2' });
    expect(await txCount(brandon.id)).toBe(n + 2);
    const u = await post('/api/asistente/deshacer', H, { tx_ids: r.body.tx_ids });
    expect(u.body.texto).toMatch(/borré 2 movimientos · S\/\. 5\.00/);
    expect(await txCount(brandon.id)).toBe(n);
  });
});

describe('5 · R7.8 permisos: Configuración › Asistente y la frase por chat', () => {
  it('GET devuelve los 7 tipos con su modo por defecto', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/asistente/permisos', headers: H });
    expect(r.statusCode).toBe(200);
    const b = r.json();
    expect(b.acciones).toHaveLength(7);
    expect(b.permisos).toEqual(PERMISOS_DEFAULT);
    expect(b.acciones.find((a: { key: string }) => a.key === 'mover').modo).toBe('pregunta');
  });
  it('PUT cambia registrar a pregunta y el asistente pide OK antes de registrar un gasto', async () => {
    const r = await app.inject({ method: 'PUT', url: '/api/asistente/permisos', headers: H, payload: { registrar: 'pregunta' } });
    expect(r.json().permisos.registrar).toBe('pregunta');
    const n = await txCount(brandon.id);
    const g = await ask('menú 15 con yape');
    expect(g.body).toMatchObject({ tipo: 'registro', requiere_ok: true });
    expect(g.body.texto).toMatch(/¿Confirmo\?/);
    expect(await txCount(brandon.id)).toBe(n);
    const ok = await post('/api/asistente/aprobar', H, { propuesta_id: g.body.propuesta_id });
    expect(ok.body.requiere_ok).toBe(false);
    expect(await txCount(brandon.id)).toBe(n + 1);
    // valor inválido → 400
    expect((await app.inject({ method: 'PUT', url: '/api/asistente/permisos', headers: H, payload: { registrar: 'nunca' } })).statusCode).toBe(400);
  });
  it('la frase por la web "no me preguntes para registrar gastos, pero sí para mover plata" actualiza y responde con la tarjeta de permisos', async () => {
    const r = await ask('no me preguntes para registrar gastos, pero sí para mover plata');
    expect(r.body.tipo).toBe('tarjeta');
    expect(r.body.titulo).toBe('Asistente · permisos');
    const p = await getAsistentePermisos(db(), brandon.id);
    expect(p.registrar).toBe('solo');
    expect(p.mover).toBe('pregunta');
    // ahora registra de frente otra vez
    const g = await ask('menú 16 con yape');
    expect(g.body.requiere_ok).toBe(false);
  });
  it('la misma frase por WhatsApp la atiende el bot con aplicarPermisosFrase y no crea ningún gasto', async () => {
    await app.inject({ method: 'PUT', url: '/api/asistente/permisos', headers: HR, payload: { borrar: 'solo' } });
    const brenda = (await findUserByPhone(db(), BRENDA))!;
    const n = await txCount(brenda.id);
    const r = await say(app, BRENDA, { text: 'pregúntame siempre antes de borrar, pero no para registrar gastos' });
    expect(r.text).toMatch(/^✅ Listo\./);
    expect(r.text).toMatch(/Borrar movimientos: te pregunto/);
    expect(r.text).toMatch(/Registrar gastos e ingresos: lo hago solo/);
    expect(await txCount(brenda.id)).toBe(n);
    const p = await getAsistentePermisos(db(), brenda.id);
    expect(p.borrar).toBe('pregunta');
    expect(p.registrar).toBe('solo');
  });
});
