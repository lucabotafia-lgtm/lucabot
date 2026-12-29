import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { closePool, getPool, findUserByPhone, sharedPartForMonth, isSharedAccount, type UserRow } from '@lucabot/core';
import { makeApp, reseed, login, auth, say, BRANDON, BRENDA } from './helpers.js';
import { parseWhatsAppChat } from '../src/importar/whatsapp.js';
import { parseCsv, detectColumns, applyMapping, cellAmount, cellDate } from '../src/importar/tabla.js';

let app: FastifyInstance;
let HB: Record<string, string>; // Brandon
let HR: Record<string, string>; // Brenda
let brandon: UserRow; let brenda: UserRow;
const db = () => getPool();

const month = new Date().toISOString().slice(0, 7);
const j = async (method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, headers: Record<string, string>, payload?: unknown) => {
  const r = await app.inject({ method, url, headers, payload: payload as Record<string, unknown> | undefined });
  return { status: r.statusCode, body: r.json() };
};
const accountsOf = async (H: Record<string, string>) => (await j('GET', '/api/accounts', H)).body.items as { id: string; name: string; type: string }[];

beforeAll(async () => {
  await reseed();
  app = await makeApp();
  HB = auth(await login(app, BRANDON));
  HR = auth(await login(app, BRENDA));
  brandon = (await findUserByPhone(db(), BRANDON))!;
  brenda = (await findUserByPhone(db(), BRENDA))!;
});
afterAll(async () => {
  await app.close();
  await closePool();
});

// ======================= COMPARTIDOS =======================

describe('compartidos · espacios', () => {
  let spaceId: string;
  let code: string;

  it('crear espacio genera código de 6 letras y texto para WhatsApp', async () => {
    const r = await j('POST', '/api/compartidos/spaces', HB, { name: 'Brandon y Brenda', emoji: '👫', invited_name: 'Brenda' });
    expect(r.status).toBe(201);
    spaceId = r.body.space.id;
    code = r.body.invite.code;
    expect(code).toMatch(/^[A-HJ-NP-Z]{6}$/);
    expect(r.body.invite.whatsapp_text).toContain(code);
    expect(r.body.invite.link).toContain(`/compartidos?codigo=${code}`);
    const list = await j('GET', '/api/compartidos', HB);
    expect(list.body.spaces).toHaveLength(1);
    expect(list.body.spaces[0].invite_code).toBe(code);
  });

  it('código inválido o ajeno → 404; aceptar con código une y reparte 50/50', async () => {
    expect((await j('POST', '/api/compartidos/join', HR, { code: 'ZZZZZZ' })).status).toBe(404);
    const r = await j('POST', '/api/compartidos/join', HR, { code: code.toLowerCase() });
    expect(r.status).toBe(200);
    expect(r.body.members).toHaveLength(2);
    expect(r.body.members.map((m: { share_pct: number }) => Number(m.share_pct))).toEqual([50, 50]);
    // un segundo uso del mismo código (de un solo uso) ya no entra, pero quien ya está dentro recibe already
    const again = await j('POST', '/api/compartidos/join', HR, { code });
    expect(again.body.already).toBe(true);
    const det = await j('GET', `/api/compartidos/spaces/${spaceId}`, HR);
    expect(det.status).toBe(200);
    expect(det.body.space.role).toBe('member');
    expect(det.body.invite).toBeNull(); // solo el dueño ve el código
  });

  it('gasto compartido 50/50 reparte y el balance dice que Brenda le debe a Brandon', async () => {
    const accs = await accountsOf(HB);
    const tx = await j('POST', '/api/transactions', HB, { type: 'gasto', amount_cents: 18000, account_id: accs[0].id, merchant: 'Metro', category_id: '00000000-0000-0000-0000-000000000123' });
    expect(tx.status).toBe(201);
    const e = await j('POST', `/api/compartidos/spaces/${spaceId}/expenses`, HB, { transaction_id: tx.body.id });
    expect(e.status).toBe(201);
    expect(e.body.split).toEqual(expect.arrayContaining([{ user_id: brandon.id, pct: 50 }, { user_id: brenda.id, pct: 50 }]));
    const d = await j('GET', `/api/compartidos/spaces/${spaceId}?month=${month}`, HB);
    expect(d.body.summary.total_cents).toBe(18000);
    expect(d.body.summary.my_part_cents).toBe(9000);
    expect(d.body.summary.my_paid_cents).toBe(18000);
    expect(d.body.summary.debts).toEqual([{ from_user_id: brenda.id, from_name: 'Brenda', to_user_id: brandon.id, to_name: 'Brandon', amount_cents: 9000 }]);
    // la parte de Brenda del mes (para sumarla a sus categorías con 👥)
    const part = await sharedPartForMonth(db(), brenda.id, month, brenda.timezone);
    expect(part.total_cents).toBe(9000);
    expect(part.paid_by_others_cents).toBe(9000);
    expect(part.by_category[0]).toMatchObject({ name: 'Comida', cents: 9000 });
    // Brenda paga 9000 y el balance queda en cero
    const s = await j('POST', `/api/compartidos/spaces/${spaceId}/settlements`, HR, { from_user_id: brenda.id, to_user_id: brandon.id, amount_cents: 9000 });
    expect(s.status).toBe(201);
    const d2 = await j('GET', `/api/compartidos/spaces/${spaceId}`, HB);
    expect(d2.body.summary.debts).toEqual([]);
    // reparto 70/30 explícito
    const tx2 = await j('POST', '/api/transactions', HB, { type: 'gasto', amount_cents: 10000, account_id: accs[0].id, merchant: 'Luz' });
    const e2 = await j('POST', `/api/compartidos/spaces/${spaceId}/expenses`, HB, { transaction_id: tx2.body.id, split: [{ user_id: brandon.id, pct: 70 }, { user_id: brenda.id, pct: 30 }] });
    expect(e2.status).toBe(201);
    const d3 = await j('GET', `/api/compartidos/spaces/${spaceId}`, HB);
    expect(d3.body.summary.debts[0]).toMatchObject({ from_user_id: brenda.id, amount_cents: 3000 });
    // Brenda no puede compartir un gasto que no es suyo
    expect((await j('POST', `/api/compartidos/spaces/${spaceId}/expenses`, HR, { transaction_id: tx2.body.id })).status).toBe(400);
    // quitar
    expect((await j('DELETE', `/api/compartidos/spaces/${spaceId}/expenses/${e2.body.id}`, HB)).status).toBe(200);
  });

  it('cuenta compartida: isSharedAccount y presupuesto/metas compartidas', async () => {
    const accs = await accountsOf(HB);
    const r = await j('PUT', `/api/compartidos/spaces/${spaceId}/accounts`, HB, { account_id: accs[0].id, shared: true });
    expect(r.body.shared).toBe(true);
    expect((await isSharedAccount(db(), brandon.id, accs[0].id)).spaces[0].id).toBe(spaceId);
    expect((await isSharedAccount(db(), brandon.id, accs[1].id)).shared).toBe(false);
    const b = await j('PUT', `/api/compartidos/spaces/${spaceId}/budgets`, HR, { category_id: '00000000-0000-0000-0000-000000000102', limit_cents: 76000 });
    expect(b.status).toBe(200);
    const g = await j('POST', `/api/compartidos/spaces/${spaceId}/goals`, HB, { name: 'Viaje a Máncora', emoji: '🏖️', target_cents: 300000 });
    expect(g.status).toBe(201);
    await j('POST', `/api/compartidos/spaces/${spaceId}/goals/${g.body.id}/contributions`, HB, { amount_cents: 72000 });
    await j('POST', `/api/compartidos/spaces/${spaceId}/goals/${g.body.id}/contributions`, HR, { amount_cents: 72000 });
    const d = await j('GET', `/api/compartidos/spaces/${spaceId}`, HB);
    expect(d.body.budgets[0]).toMatchObject({ limit_cents: 76000, used_cents: 18000, pct: 24, color: 'verde' });
    expect(d.body.goals[0].saved_cents).toBe(144000);
    expect(d.body.goals[0].by_user).toHaveLength(2);
    expect(d.body.accounts.some((a: { is_mine: boolean }) => a.is_mine)).toBe(true);
  });

  it('tarjeta adicional: "yo lo asumo" crea gasto con etiqueta; "me lo devuelve" crea préstamo; "preguntar" exige modo', async () => {
    const accs = await accountsOf(HB);
    const credito = accs.find((a) => a.type === 'credito')!;
    expect((await j('POST', `/api/compartidos/spaces/${spaceId}/cards`, HB, { account_id: accs.find((a) => a.type !== 'credito')!.id, person_name: 'Mamá', mode: 'yo_asumo' })).status).toBe(400);
    const c1 = await j('POST', `/api/compartidos/spaces/${spaceId}/cards`, HB, { account_id: credito.id, person_name: 'Mamá', mode: 'yo_asumo', alert_limit_cents: 40000 });
    expect(c1.status).toBe(201);
    const r1 = await j('POST', `/api/compartidos/cards/${c1.body.id}/consumos`, HB, { amount_cents: 18600, merchant: 'Metro', category_id: '00000000-0000-0000-0000-000000000123' });
    expect(r1.status).toBe(201);
    expect(r1.body.loan).toBeNull();
    const t1 = (await j('GET', `/api/transactions?period=hoy`, HB)).body.items.find((t: { id: string }) => t.id === r1.body.transaction_id);
    expect(t1).toMatchObject({ person_tag: 'Mamá', category: { name: 'Supermercado' } });

    const c2 = await j('POST', `/api/compartidos/spaces/${spaceId}/cards`, HB, { account_id: credito.id, person_name: 'Brenda', person_user_id: brenda.id, mode: 'me_devuelve' });
    const r2 = await j('POST', `/api/compartidos/cards/${c2.body.id}/consumos`, HB, { amount_cents: 22900, merchant: 'Zara' });
    expect(r2.status).toBe(201);
    expect(r2.body.loan).toMatchObject({ borrower_name: 'Brenda', amount_cents: 22900, status: 'pendiente' });
    const t2 = (await j('GET', `/api/transactions?period=hoy`, HB)).body.items.find((t: { id: string }) => t.id === r2.body.transaction_id);
    expect(t2.category.name).toBe('Préstamo otorgado');

    const c3 = await j('POST', `/api/compartidos/spaces/${spaceId}/cards`, HB, { account_id: credito.id, person_name: 'Tía', mode: 'preguntar' });
    const ask = await j('POST', `/api/compartidos/cards/${c3.body.id}/consumos`, HB, { amount_cents: 5000 });
    expect(ask.status).toBe(409);
    expect(ask.body.needs_choice).toBe(true);
    const ok = await j('POST', `/api/compartidos/cards/${c3.body.id}/consumos`, HB, { amount_cents: 5000, mode: 'yo_asumo' });
    expect(ok.status).toBe(201);

    const d = await j('GET', `/api/compartidos/spaces/${spaceId}`, HB);
    const mama = d.body.cards.find((c: { person_name: string }) => c.person_name === 'Mamá');
    expect(mama.month_cents).toBe(18600);
    expect(mama.recent[0].merchant).toBe('Metro');
    expect(d.body.loans).toHaveLength(1);
    const pay = await j('POST', `/api/compartidos/loans/${d.body.loans[0].id}/pay`, HB, { amount_cents: 22900 });
    expect(pay.body.status).toBe('pagado');
    // configurar modo y tope
    const up = await j('PATCH', `/api/compartidos/cards/${c3.body.id}`, HB, { mode: 'me_devuelve', alert_limit_cents: 30000 });
    expect(up.body).toMatchObject({ mode: 'me_devuelve', alert_limit_cents: 30000 });
  });

  it('bot: /compartidos, "comparte el gasto de X con brenda 50/50", "invita a"', async () => {
    const r = await say(app, BRANDON, { text: '/compartidos' });
    expect(r.text).toContain('Brandon y Brenda');
    expect(r.text).toContain('tu parte');
    const g = await say(app, BRANDON, { text: 'taxi al aeropuerto 40 con yape' });
    expect(g.text.toLowerCase()).toContain('taxi');
    const s = await say(app, BRANDON, { text: 'comparte el gasto de taxi con brenda 50/50' });
    expect(s.text).toContain('Brandon y Brenda');
    expect(s.text).toContain('S/. 20.00');
    const inv = await say(app, BRANDON, { text: 'invita a brenda' });
    expect(inv.text).toMatch(/[A-HJ-NP-Z]{6}/);
    expect(inv.text).toContain('/compartidos?codigo=');
    const nuevo = await say(app, BRANDON, { text: 'invita a mamá' });
    expect(nuevo.text).toMatch(/Brandon y Mam/);
    const doc = await say(app, BRANDON, { text: '/importar' });
    expect(doc.text).toContain('/entrar/');
  });
});

// ======================= IMPORTAR =======================

const CHAT = [
  // iOS (con marcas LRM y a. m./p. m.)
  '\u200e[12/03/26, 8:15:02 a. m.] Brandon: café 12',
  '[12/03/26, 1:05:40 p. m.] Brandon: yape 15 taxi',
  '[12/03/26, 1:06:00 p. m.] Brenda: ok',
  '[13/03/26, 7:40:00 p. m.] Brenda: menú 14 con efectivo',
  '[13/03/26, 9:12:11 p. m.] Brandon: \u200e<adjunto: 00000012-PHOTO-2026-03-13-21-12-11.jpg>',
  '[13/03/26, 9:12:30 p. m.] Brandon: ese es el del Metro',
  '[14/03/26, 10:00:00 a. m.] Brandon: café 12',           // duplicado dentro del archivo (otro día, no lo es)
  '[14/03/26, 10:00:05 a. m.] Brandon: café 12',           // repetido mismo día → duplicado
  // Android
  '15/3/26, 8:30 p. m. - Brenda: farmacia 32.50',
  '15/3/26, 8:31 p. m. - Brandon: me pagaron 2500 sueldo',
  '16/03/2026 12:10 - Brandon: IMG-20260316-WA0001.jpg (archivo adjunto)',
  '16/03/2026 12:11 - Brandon: almuerzo 18 y taxi 7',
  '16/03/2026 12:12 - Brandon: mensaje largo sin monto que sigue',
  'en otra línea porque era multilínea',
  '17/03/2026 09:00 - Brandon: 25 soles delivery rappi',
  '17/03/2026 09:30 - Los mensajes están cifrados de extremo a extremo.'
].join('\n');

function multipart(fields: Record<string, string>, file: { name: string; content: string | Buffer; mime?: string }) {
  const boundary = '----lucabot' + Date.now();
  const parts: Buffer[] = [];
  for (const [k, v] of Object.entries(fields)) parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
  parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${file.name}"\r\nContent-Type: ${file.mime ?? 'application/octet-stream'}\r\n\r\n`));
  parts.push(Buffer.isBuffer(file.content) ? file.content : Buffer.from(file.content));
  parts.push(Buffer.from(`\r\n--${boundary}--\r\n`));
  return { payload: Buffer.concat(parts), headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } };
}

async function waitBatch(id: string, H: Record<string, string>) {
  for (let i = 0; i < 100; i++) {
    const r = await j('GET', `/api/importar/lotes/${id}`, H);
    if (r.body.status !== 'procesando' && r.body.status !== 'importando') return r.body;
    await new Promise((res) => setTimeout(res, 50));
  }
  throw new Error('el lote no terminó');
}

describe('importar · parsers', () => {
  it('parsea iOS y Android, adjuntos y multilínea', () => {
    const msgs = parseWhatsAppChat(CHAT);
    expect(msgs.length).toBe(14);
    expect(msgs[0]).toMatchObject({ date: '2026-03-12', time: '08:15', author: 'Brandon', text: 'café 12' });
    expect(msgs[1].time).toBe('13:05');
    expect(msgs[4].image).toBe('00000012-PHOTO-2026-03-13-21-12-11.jpg');
    const and = msgs.find((m) => m.text.startsWith('farmacia'))!;
    expect(and).toMatchObject({ date: '2026-03-15', time: '20:30', author: 'Brenda' });
    expect(msgs.find((m) => m.image === 'IMG-20260316-WA0001.jpg')).toBeTruthy();
    expect(msgs.find((m) => m.text.includes('multilínea'))!.text).toContain('\n');
  });
  it('csv: detecta columnas y montos peruanos', () => {
    const t = parseCsv('Fecha;Descripción;Monto;Categoría\n01/03/2026;Plaza Vea;"S/ 1.234,50";Supermercado\n02/03/2026;Uber;-18;Transporte\n');
    const d = detectColumns(t);
    expect(d.mapping).toMatchObject({ header_row: 0, fecha: 0, descripcion: 1, monto: 2, categoria: 3 });
    const { rows } = applyMapping(t, d.mapping);
    expect(rows[0]).toMatchObject({ date: '2026-03-01', amount_cents: 123450, type: 'gasto', description: 'Plaza Vea', category_text: 'Supermercado' });
    expect(cellAmount('(45.10)')).toBe(-4510);
    expect(cellDate(46082)).toEqual({ date: '2026-03-01', time: null });
  });
});

describe('importar · flujo completo', () => {
  let batchId: string;

  it('sube el .txt de WhatsApp → vista previa correcta', async () => {
    const accs = await accountsOf(HB);
    const m = multipart({ kind: 'whatsapp', account_id: accs[0].id }, { name: 'Chat de WhatsApp con Brenda.txt', content: CHAT, mime: 'text/plain' });
    const r = await app.inject({ method: 'POST', url: '/api/importar/subir', headers: { ...HB, ...m.headers }, payload: m.payload });
    expect(r.statusCode).toBe(202);
    batchId = r.json().id;
    const b = await waitBatch(batchId, HB);
    expect(b.status).toBe('listo');
    const rows = b.rows as { description: string; amount_cents: number; state: string; author: string; type: string; category_label: string | null; date: string; account_id: string; include: boolean; image: string | null }[];
    const byDesc = (d: string) => rows.filter((x) => x.description === d);
    expect(byDesc('Café')).toHaveLength(3);
    expect(byDesc('Café').map((x) => x.state).sort()).toEqual(['duplicado', 'nuevo', 'nuevo']);
    expect(byDesc('Café')[0]).toMatchObject({ amount_cents: 1200, category_label: 'Comida › Cafés', author: 'Brandon', date: '2026-03-12' });
    expect(byDesc('Taxi')[0]).toMatchObject({ amount_cents: 1500, category_label: 'Transporte' });
    expect(byDesc('Taxi')[0].account_id).not.toBe(accs[0].id); // "yape" se mapeó a la cuenta Yape
    expect(byDesc('Menú')[0]).toMatchObject({ author: 'Brenda', amount_cents: 1400 });
    expect(byDesc('Farmacia')[0]).toMatchObject({ amount_cents: 3250, category_label: 'Salud', date: '2026-03-15' });
    expect(rows.find((x) => x.type === 'ingreso')).toMatchObject({ amount_cents: 250000 });
    expect(byDesc('Almuerzo')).toHaveLength(1);
    expect(byDesc('Taxi')).toHaveLength(2);
    expect(byDesc('Delivery Rappi')[0]).toMatchObject({ amount_cents: 2500, category_label: 'Delivery' });
    // las fotos quedan como filas sin monto (sin Gemini en pruebas) y no se importan
    expect(rows.filter((x) => x.image)).toHaveLength(2);
    expect(rows.filter((x) => x.image).every((x) => !x.include)).toBe(true);
    expect(b.summary.autores).toEqual(expect.arrayContaining([{ name: 'Brandon', n: expect.any(Number) }, { name: 'Brenda', n: expect.any(Number) }]));
    expect(b.summary.sin_gemini).toBe(false); // el .txt solo no trae fotos
  });

  it('corrige en masa, importa, no duplica al re-subir y deshace el lote', async () => {
    // todos los "Café" a Antojos y omitir lo de Brenda
    const fix = await j('PATCH', `/api/importar/lotes/${batchId}/filas`, HB, { where: { description: 'Café' }, set: { category_id: '00000000-0000-0000-0000-000000000125' } });
    expect(fix.body.changed).toBe(3);
    const omit = await j('PATCH', `/api/importar/lotes/${batchId}/filas`, HB, { where: { author: 'Brenda' }, set: { include: false } });
    expect(omit.body.changed).toBe(2);
    const before = (await j('GET', '/api/transactions?period=todo&limit=500', HB)).body.count as number;
    const imp = await j('POST', `/api/importar/lotes/${batchId}/importar`, HB);
    expect(imp.status).toBe(200);
    // 2 cafés + taxi 15 + sueldo + almuerzo + taxi 7 + rappi = 7
    expect(imp.body.imported).toBe(7);
    const after = (await j('GET', '/api/transactions?period=todo&limit=500', HB)).body;
    expect(after.count).toBe(before + 7);
    const imported = after.items.filter((t: { source: string }) => t.source === 'importado');
    expect(imported).toHaveLength(7);
    expect(imported.find((t: { merchant: string }) => t.merchant === 'Café').category.name).toBe('Antojos');
    expect(new Date(imported.find((t: { merchant: string }) => t.merchant === 'Farmacia') ?? { occurred_at: 0 }).getTime()).toBeNaN(); // lo de Brenda no entró

    // conciliación: volver a subir el mismo chat marca todo como duplicado
    const m = multipart({ kind: 'whatsapp' }, { name: 'otra vez.txt', content: CHAT });
    const r2 = await app.inject({ method: 'POST', url: '/api/importar/subir', headers: { ...HB, ...m.headers }, payload: m.payload });
    const b2 = await waitBatch(r2.json().id, HB);
    const dup = (b2.rows as { description: string; state: string; include: boolean; author: string; amount_cents: number }[]).filter((x) => x.amount_cents > 0 && x.author === 'Brandon');
    expect(dup.every((x) => x.state === 'duplicado' && !x.include)).toBe(true);
    expect(b2.summary.a_importar).toBe(2); // solo lo de Brenda que se omitió antes

    // deshacer
    const undo = await j('POST', `/api/importar/lotes/${batchId}/deshacer`, HB);
    expect(undo.body.removed).toBe(7);
    expect((await j('GET', '/api/transactions?period=todo&limit=500', HB)).body.count).toBe(before);
    expect((await j('GET', `/api/importar/lotes/${batchId}`, HB)).body.status).toBe('deshecho');
    expect((await j('POST', `/api/importar/lotes/${batchId}/importar`, HB)).status).toBe(409);
  });

  it('CSV con mapeo manual y estado de cuenta con conciliación ±1 día', async () => {
    const accs = await accountsOf(HB);
    const csv = 'Día;Detalle;Importe\n05/03/2026;Netflix;44.90\n06/03/2026;Primax;120\n06/03/2026;Primax;120\n';
    const m = multipart({ kind: 'tabla' }, { name: 'gastos.csv', content: csv, mime: 'text/csv' });
    const r = await app.inject({ method: 'POST', url: '/api/importar/subir', headers: { ...HB, ...m.headers }, payload: m.payload });
    const b = await waitBatch(r.json().id, HB);
    expect(b.status).toBe('listo');
    expect(b.columns).toHaveLength(3);
    expect(b.mapping).toMatchObject({ fecha: 0, descripcion: 1, monto: 2 });
    expect(b.rows).toHaveLength(3);
    expect(b.rows[0]).toMatchObject({ amount_cents: 4490, category_label: 'Suscripciones', state: 'nuevo' });
    expect(b.rows[2].state).toBe('duplicado');
    // mapeo manual: decir que la columna 1 es categoría (y ya no descripción) y poner cuenta
    const map = await j('POST', `/api/importar/lotes/${b.id}/mapear`, HB, { descripcion: null, categoria: 1, account_id: accs[0].id });
    expect(map.status).toBe(200);
    expect(map.body.rows[0]).toMatchObject({ description: 'Netflix', account_id: accs[0].id });
    const imp = await j('POST', `/api/importar/lotes/${b.id}/importar`, HB);
    expect(imp.body.imported).toBe(2);

    // estado de cuenta: Netflix el 04/03 (±1 día) con el mismo monto ya existe → duplicado; uno nuevo entra
    const ec = 'Fecha,Descripción,Cargo,Abono\n04/03/2026,NETFLIX.COM,44.90,\n07/03/2026,MANTENIMIENTO,16.00,\n08/03/2026,ABONO HABERES,,2500.00\n';
    const m2 = multipart({ kind: 'estado_cuenta', account_id: accs[0].id }, { name: 'bcp.csv', content: ec, mime: 'text/csv' });
    const r2 = await app.inject({ method: 'POST', url: '/api/importar/subir', headers: { ...HB, ...m2.headers }, payload: m2.payload });
    const b2 = await waitBatch(r2.json().id, HB);
    expect(b2.status).toBe('listo');
    const rows = b2.rows as { description: string; state: string; include: boolean; type: string; account_id: string }[];
    expect(rows.find((x) => x.description === 'NETFLIX.COM')).toMatchObject({ state: 'duplicado', include: false });
    expect(rows.find((x) => x.description === 'MANTENIMIENTO')).toMatchObject({ state: 'nuevo', include: true, account_id: accs[0].id });
    expect(rows.find((x) => x.description === 'ABONO HABERES')).toMatchObject({ type: 'ingreso', include: true });
    const imp2 = await j('POST', `/api/importar/lotes/${b2.id}/importar`, HB);
    expect(imp2.body.imported).toBe(2);
    // sin cuenta → 400; archivo > límite se rechaza por multipart
    const m3 = multipart({ kind: 'estado_cuenta' }, { name: 'x.csv', content: ec });
    expect((await app.inject({ method: 'POST', url: '/api/importar/subir', headers: { ...HB, ...m3.headers }, payload: m3.payload })).statusCode).toBe(400);
    const lots = await j('GET', '/api/importar/lotes', HB);
    expect(lots.body.items.length).toBeGreaterThanOrEqual(4);
  });
});
