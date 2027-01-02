// Plata de paso (1 ene 2027): mueve el saldo, pero no es gasto, ingreso ni ahorro. Y el historial en formato LucaBot: no repite ni cambia los saldos de hoy.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { getPool, closePool, createUser, deleteUserByPhone, createAccount, listAccounts, listTx, monthSummary, findUserById, passthroughHeld, createTx, reporteTransferencias, repRange, buildCardView, cardTransactions, ajustarSaldo, todayYmd, type Account } from '@lucabot/core';
import { parsePaso } from '../src/bot/paso.js';
import { makeApp, say, settle, MemoryTransport, login, auth } from './helpers.js';

const TEL = '51900000873';
let app: FastifyInstance; let uid: string; let H: Record<string, string>; let deb: Account; let card: Account; const wa = new MemoryTransport(true); const db = getPool();
const bal = async (id: string) => (await listAccounts(db, uid, true)).find((a) => a.id === id)!.balance_cents;
const mes = async () => { const s = await monthSummary(db, (await findUserById(db, uid))!); return s; };
const bot = async (t: string) => { const r = await say(app, TEL, { text: t }); await settle(app); return r.text; };

beforeAll(async () => {
  await deleteUserByPhone(db, TEL);
  app = await makeApp({ transport: wa, env: { ACCESS_MODE: 'abierto' } });
  uid = (await createUser(db, { phone: TEL, name: 'Paso', monthly_income_cents: 500000 })).id;
  await db.query('update users set onboarded_at = now() where id = $1', [uid]);
  deb = await createAccount(db, uid, { name: 'BCP Yape', bank: 'BCP', kind: 'gastar', type: 'debito', opening_balance_cents: 100000, last4: '3014', sort_order: 1 } as never);
  card = await createAccount(db, uid, { name: 'Black', bank: 'BBVA', kind: 'gastar', type: 'credito', opening_balance_cents: -50000, sort_order: 2 });
  H = auth(await login(app, TEL)) as Record<string, string>;
});
afterAll(async () => { await deleteUserByPhone(db, TEL); await app.close(); await closePool(); });

describe('lo que entiende', () => {
  it.each([
    ['Brenda me pasó 200 para pagar su universidad, es plata de paso', 'registrar', 'entra', 200, 'Brenda', 'Su universidad'],
    ['pagué 200 de la universidad de Brenda, plata de paso', 'registrar', 'sale', 200, 'Brenda', 'La universidad de brenda'],
    ['mi mamá me yapeó 50 plata de paso', 'registrar', 'entra', 50, 'Mama', null],
    ['recibí 269 soles de Ana, plata de paso', 'registrar', 'entra', 269, 'Ana', null],
    ['yapeé 269 a Luis plata de paso', 'registrar', 'sale', 269, 'Luis', null],
    ['era plata de paso', 'corregir', 'entra', null, null, null],
    ['¿cuánta plata de paso tengo?', 'consulta', 'entra', null, null, null]
  ])('%s', (t, kind, dir, amount, person, desc) => { expect(parsePaso(t)).toMatchObject({ kind, dir, amount, person, desc }); });
  it('no se mete con lo demás', () => { for (const t of ['café 12', 'pasaje 2.50', 'mi plata', 'pasé 100 a ahorro', 'paseo 30']) expect(parsePaso(t)).toBeNull(); });
});

describe('plata de paso', () => {
  it('entra y sale: mueve el saldo, no toca gasto, ingreso ni ahorro', async () => {
    const a = await mes(); const b0 = await bal(deb.id);
    expect(await bot('Brenda me pasó 200 para pagar su universidad, es plata de paso')).toMatch(/Plata de paso/);
    expect(await bal(deb.id)).toBe(b0 + 20000); expect(await passthroughHeld(db, uid, new Date())).toBe(20000);
    await bot('pagué 200 de la universidad de Brenda, plata de paso');
    expect(await bal(deb.id)).toBe(b0); expect(await passthroughHeld(db, uid, new Date())).toBe(0);
    const s = await mes(); expect([s.saving_cents, s.money.disponible_cents]).toEqual([a.saving_cents, a.money.disponible_cents]);
    const f = (await app.inject({ method: 'GET', url: '/api/flow?period=mes', headers: H })).json(); expect(f.totals).toMatchObject({ income_cents: 0, expense_cents: 0, saving_cents: 0 });
    const r = await reporteTransferencias(db, (await findUserById(db, uid))!, repRange('mes', undefined, new Date(), 'America/Lima')); expect(r.lines).toMatchObject([{ kind: 'paso', count: 2 }]);
  });
  it('"era plata de paso" cambia el último gasto', async () => {
    const b0 = await bal(deb.id); await bot('taxi 30'); expect(await bot('era plata de paso')).toMatch(/Ya no cuenta/);
    const t = (await listTx(db, uid, 'America/Lima', { period: 'todo' })).rows.find((r) => r.amount_cents === 3000)!; expect(t).toMatchObject({ type: 'transferencia', passthrough: true, to_account_id: null }); expect(await bal(deb.id)).toBe(b0 - 3000);
  });
  it('API: una sola cuenta, sin tarjeta; editar y volver a gasto', async () => {
    const post = (p: object) => app.inject({ method: 'POST', url: '/api/transactions', headers: H, payload: { type: 'transferencia', amount_cents: 1000, passthrough: true, ...p } });
    expect((await post({})).statusCode).toBe(400); expect((await post({ account_id: card.id })).statusCode).toBe(400); expect((await post({ account_id: deb.id, to_account_id: card.id })).statusCode).toBe(400);
    const t = (await post({ to_account_id: deb.id, payee: 'Ana' })).json(); expect(t).toMatchObject({ passthrough: true, payee: 'Ana' });
    const patch = (p: object) => app.inject({ method: 'PATCH', url: `/api/transactions/${t.id}`, headers: H, payload: p });
    expect((await patch({ amount_cents: 1500 })).json()).toMatchObject({ amount_cents: 1500, passthrough: true });
    expect((await patch({ passthrough: true, account_id: deb.id, to_account_id: null })).statusCode).toBe(200);
    const g = (await patch({ type: 'gasto', passthrough: false, account_id: deb.id, to_account_id: null })).json(); expect(g.type).toBe('gasto'); expect(g.passthrough).toBeUndefined();
  });
});

describe('historial en formato LucaBot', () => {
  const CAB = 'Código,Fecha,Hora,Tipo,Monto,Moneda,Tipo de cambio,Cuenta,Cuenta destino,Categoría,Subcategoría,Descripción,Pagado a,Nota,Cuotas';
  const F = ['H1,2026-03-01,08:00,gasto,1,PEN,,BCP 3014,,Transporte,Pasajes,Pasaje,,,', 'H2,2026-03-01,08:10,gasto,1,PEN,,BCP 3014,,Transporte,Pasajes,Pasaje,,,', 'H3,2026-03-01,,ingreso,500,PEN,,BCP 3014,,Sueldo,,Sueldo,,,', 'H4,2026-03-02,,plata de paso,80,PEN,,,BCP 3014,,,Yape recibido,,,', 'H5,2026-03-03,,gasto,10,USD,3.5,Black,,Suscripciones,,Claude,,,', 'H6,2026-03-05,09:00,transferencia,35,PEN,,BCP 3014,Black,,,Pago Black,,,', 'H7,2026-03-06,09:00,gasto,120,PEN,,Black,,Ropa,,Zapatos,,,6'];
  const subir = async (rows: string[]) => {
    const bd = 'xxLB'; const payload = `--${bd}\r\nContent-Disposition: form-data; name="kind"\r\n\r\ntabla\r\n--${bd}\r\nContent-Disposition: form-data; name="file"; filename="h.csv"\r\nContent-Type: text/csv\r\n\r\n${[CAB, ...rows].join('\n')}\r\n--${bd}--\r\n`;
    const id = (await app.inject({ method: 'POST', url: '/api/importar/subir', headers: { ...H, 'content-type': `multipart/form-data; boundary=${bd}` }, payload })).json().id;
    await Promise.all([...(app as unknown as { inflight: Set<Promise<unknown>> }).inflight]);
    return (await app.inject({ method: 'GET', url: `/api/importar/lotes/${id}`, headers: H })).json();
  };
  const post = (id: string, x: string) => app.inject({ method: 'POST', url: `/api/importar/lotes/${id}/${x}`, headers: H });
  it('entra tal cual, no cambia los saldos, no se repite y se deshace', async () => {
    await createTx(db, uid, { type: 'gasto', amount_cents: 100, account_id: deb.id, occurred_at: '2026-03-01T13:00:00Z', merchant: 'bus' });
    const b0 = [await bal(deb.id), await bal(card.id)]; const n0 = (await listTx(db, uid, 'America/Lima', { period: 'todo' })).count;
    const b = await subir(F); expect(b.summary).toMatchObject({ total: 7, a_importar: 6, duplicado: 1, cuentas_faltan: [], categorias_faltan: ['Transporte › Pasajes'] });
    expect((await post(b.id, 'importar')).json().imported).toBe(6); expect([await bal(deb.id), await bal(card.id)]).toEqual(b0);
    const rows = (await listTx(db, uid, 'America/Lima', { period: 'custom', from: '2026-03-01', to: '2026-03-31' })).rows;
    expect(rows.find((r) => r.merchant === 'Claude')).toMatchObject({ currency: 'USD', amount_cents: 1000, amount_home_cents: 3500 }); expect(rows.find((r) => r.merchant === 'Zapatos')).toMatchObject({ installments_total: 6 }); expect(rows.find((r) => r.merchant === 'Yape recibido')).toMatchObject({ passthrough: true });
    expect(rows.find((r) => r.merchant === 'Pasaje')).toMatchObject({ cat_name: 'Pasajes', cat_parent_name: 'Transporte' }); expect(rows.map((r) => r.occurred_at.getTime())).toEqual(rows.map((r) => r.occurred_at.getTime()).sort((x, y) => y - x));
    // corregir o borrar algo del historial no mueve el saldo de hoy
    const z = rows.find((r) => r.merchant === 'Zapatos')!; expect((await app.inject({ method: 'PATCH', url: `/api/transactions/${z.id}`, headers: H, payload: { amount_cents: z.amount_cents + 500 } })).statusCode).toBe(200); expect([await bal(deb.id), await bal(card.id)]).toEqual(b0);
    const c = await subir([...F, 'H8,2026-04-01,10:00,gasto,9,PEN,,BCP 3014,,Comida,Cafés,Café,,,']); expect(c.summary).toMatchObject({ a_importar: 1, duplicado: 7 });
    expect((await post(c.id, 'importar')).json().imported).toBe(1); expect([await bal(deb.id), await bal(card.id)]).toEqual(b0);
    await post(c.id, 'deshacer'); await post(b.id, 'deshacer'); expect([await bal(deb.id), await bal(card.id)]).toEqual(b0); expect((await listTx(db, uid, 'America/Lima', { period: 'todo' })).count).toBe(n0);
  });
  it('la tarjeta: el último corte sale de la deuda de hoy, sin intereses inventados', async () => {
    const filas = Array.from({ length: 12 }, (_, k) => `T${k},2026-${String(k + 1).padStart(2, '0')}-05,10:00,gasto,1000,PEN,,Black,,Ropa,,Compra,,,`);
    const b = await subir(filas); await post(b.id, 'importar');
    const a = (await listAccounts(db, uid)).find((x) => x.id === card.id)!; const v = buildCardView(a, await cardTransactions(db, uid, card.id), '2027-01-10', 'America/Lima');
    expect(a.balance_cents).toBe(-50000); expect(v.closed!.pending_cents).toBe(50000); expect(v.statements.every((x) => x.interest_cents === 0)).toBe(true);
    // ajustar lo que debes después del corte no toca el pago ya facturado: va al ciclo en curso
    await ajustarSaldo(db, uid, card.id, a.balance_cents - 21592); const a2 = (await listAccounts(db, uid)).find((x) => x.id === card.id)!; const hoy = todayYmd(new Date(), 'America/Lima');
    const tx0 = (await cardTransactions(db, uid, card.id)); const v1 = buildCardView(a, tx0.filter((r) => (r.type as string) !== 'ajuste'), hoy, 'America/Lima'); const v2 = buildCardView(a2, tx0, hoy, 'America/Lima');
    expect(v2.closed!.total_cents).toBe(v1.closed!.total_cents); expect(v2.current!.purchases_cents).toBe(v1.current!.purchases_cents + 21592); expect(v2.debt_cents).toBe(v1.debt_cents + 21592); await post(b.id, 'deshacer');
  });
  it('avisa si falta una cuenta y no importa', async () => {
    const b = await subir(['Z1,2026-03-01,,gasto,1,PEN,,Interbank 3270,,Otros,,x,,,']); expect(b.summary.cuentas_faltan).toEqual(['Interbank 3270']); expect((await post(b.id, 'importar')).statusCode).toBe(400);
  });
});
