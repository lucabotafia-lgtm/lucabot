import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { makeApp, reseed, say, BRANDON } from './helpers.js';
import { tituloDicho, withCaption, quienYQue } from '../src/bot/categorize.js';
import { getPool, closePool, categoryIndex } from '@lucabot/core';
import type { GeminiClient } from '../src/bot/gemini.js';

const lector = (merchant: string, amount: number): GeminiClient => ({
  async understand(input) {
    if (!input.image) return null;
    return { intent: 'registrar', source: 'gemini', items: [{ type: 'gasto', amount, currency: 'PEN', merchant, category_hint: 'Comida › Supermercado', account_hint: 'BBVA' }] };
  }
});
const foto = Buffer.alloc(300, 1).toString('base64');
const uid = async () => (await getPool().query('select id from users where phone=$1', [BRANDON])).rows[0].id as string;
const ultimo = async () => (await getPool().query(`select c.name cat, t.note, t.merchant, t.payee, t.payee_person from transactions t left join categories c on c.id=t.category_id where t.user_id=$1 order by t.created_at desc limit 1`, [await uid()])).rows[0];

describe('Texto junto a la foto', () => {
  let app: FastifyInstance;
  beforeAll(async () => { await reseed(); });
  afterAll(async () => { await app?.close(); await closePool(); });

  it.each([['Regalo amochito', 89.9, 'Regalos'], ['cena con brenda', 71.3, 'Restaurantes'], ['🎁', 64.2, 'Supermercado'], [undefined, 53.1, 'Supermercado']])('Metro + %s → %s %s', async (caption, monto, cat) => {
    app = await makeApp({ gemini: lector('Metro', monto as number) });
    const r = await say(app, BRANDON, { image_base64: foto, mime: 'image/png', ...(caption ? { text: caption } : {}) });
    const t = await ultimo();
    expect(r.text).toContain('Metro');
    expect(t.cat).toBe(cat);
    expect(t).toMatchObject({ payee: 'Metro', payee_person: false, merchant: caption && caption !== '🎁' ? caption[0].toUpperCase() + caption.slice(1) : null, note: caption === '🎁' ? '🎁' : null });
    await app.close();
  });

  it('cambiar a Regalos no aprende el comercio', async () => {
    app = await makeApp({ gemini: lector('Tienda Rara', 41) });
    await say(app, BRANDON, { image_base64: foto, mime: 'image/png' });
    const r = await say(app, BRANDON, { text: 'era regalos' });
    expect((await ultimo()).cat).toBe('Regalos');
    expect(r.text).not.toMatch(/La próxima vez/);
    await app.close();
  });

  it('/dia y /mes sin presupuesto no muestran "de S/. 0.00"', async () => {
    await getPool().query('delete from budgets where user_id=$1', [await uid()]);
    app = await makeApp();
    for (const q of ['/dia', '/mes']) {
      const r = await say(app, BRANDON, { text: q });
      expect(r.text).toMatch(/Aún no tienes presupuesto/);
      expect(r.text).not.toMatch(/de S\/\. 0\.00\b/);
    }
  });
});

describe('Movimiento entre mis cuentas', () => {
  const yo = (): GeminiClient => ({ async understand(input) { return input.image ? { intent: 'registrar', source: 'gemini', items: [{ type: 'gasto', amount: 70, currency: 'PEN', merchant: 'Brandon r rimac a', account_hint: 'BCP' }] } : null; } });
  const tx = async () => (await getPool().query(`select t.*, a.bank de, b.bank a from transactions t left join accounts a on a.id=t.account_id left join accounts b on b.id=t.to_account_id where t.user_id=$1 order by t.created_at desc limit 1`, [await uid()])).rows[0];
  it('el texto de la foto manda; sin texto se avisa y "era transferencia" lo arregla; la web cambia el tipo', async () => {
    await reseed(); const app = await makeApp({ gemini: yo() });
    const r = await say(app, BRANDON, { image_base64: foto, mime: 'image/png', text: 'Movimiento de BBVA a BCP' });
    expect(r.text).toContain('→'); expect(await tx()).toMatchObject({ type: 'transferencia', de: 'BBVA', a: 'BCP', status: 'confirmada', category_id: null });
    await getPool().query("update transactions set occurred_at = occurred_at - interval '1 hour'");
    const r2 = await say(app, BRANDON, { image_base64: foto, mime: 'image/png' }); expect(r2.text).toContain('era transferencia');
    const p = await say(app, BRANDON, { text: 'era transferencia' }); expect(p.text).toContain('¿A cuál de tus cuentas llegó?'); expect(p.options.length).toBeGreaterThan(1);
    await say(app, BRANDON, { text: 'era transferencia de bbva a bcp' }); const t = await tx(); expect(t).toMatchObject({ type: 'transferencia', de: 'BBVA', a: 'BCP' });
    const s = (await app.inject({ method: 'POST', url: '/auth/dev', payload: { phone: BRANDON } })).json().session; const H = { authorization: `Bearer ${s}` };
    const patch = (payload: object) => app.inject({ method: 'PATCH', url: `/api/transactions/${t.id}`, headers: H, payload });
    expect((await patch({ type: 'gasto' })).json()).toMatchObject({ type: 'gasto', status: 'por_clasificar' }); expect((await tx()).to_account_id).toBeNull();
    expect((await patch({ type: 'transferencia' })).statusCode).toBe(400);
    expect((await patch({ type: 'transferencia', to_account_id: t.to_account_id })).json()).toMatchObject({ type: 'transferencia', status: 'confirmada' });
    await app.close();
  });

  it('de BBVA a BBVA: la misma cuenta no se anota ni cae en Ahorro; con las dos agregadas, va de una a otra por sus 4 dígitos', async () => {
    await reseed(); const db = getPool(); const u = await uid();
    await db.query("insert into accounts (user_id,name,bank,kind,type,sort_order) values ($1,'Débito BBVA','BBVA','gastar','debito',49)", [u]);
    const v: GeminiClient = { async understand(i) { return i.image ? { intent: 'registrar', source: 'gemini', items: [{ type: 'transferencia', amount: 300, currency: 'PEN', merchant: null, own_transfer: true, account_hint: 'BBVA Sueldo Ccecc 2185', to_account_hint: 'BBVA Plin 3498' }] } : null; } };
    const malo: GeminiClient = { async understand(i) { return i.image ? { intent: 'registrar', source: 'gemini', items: [{ type: 'transferencia', amount: 300, currency: 'PEN', merchant: null, account_hint: 'BBVA', to_account_hint: 'Ahorro' }] } : null; } };
    const n = async () => Number((await db.query('select count(*) from transactions where user_id=$1', [u])).rows[0].count); const antes = await n();
    for (const [g, text] of [[v, 'Movimiento de BBVA a BBVA'], [v, undefined], [malo, 'Movimiento de BBVA a BBVA']] as const) {
      const app = await makeApp({ gemini: g }); const r = await say(app, BRANDON, { image_base64: foto, mime: 'image/png', ...(text ? { text } : {}) });
      expect(r.text).toMatch(/no anoté nada/); expect(await n()).toBe(antes); await app.close();
    }
    const deb = (await db.query("select id, name from accounts where user_id=$1 and bank='BBVA' and type='debito' limit 1", [u])).rows[0];
    await db.query("update accounts set last4='3498' where id=$1", [deb.id]);
    await db.query("insert into accounts (user_id,name,bank,kind,type,last4,sort_order) values ($1,'Sueldo','BBVA','gastar','debito','2185',50)", [u]);
    const app = await makeApp({ gemini: v }); await say(app, BRANDON, { image_base64: foto, mime: 'image/png', text: 'Movimiento de BBVA a BBVA' }); await app.close();
    const t = (await db.query('select a.name de, b.name a from transactions t join accounts a on a.id=t.account_id join accounts b on b.id=t.to_account_id where t.user_id=$1 order by t.created_at desc limit 1', [u])).rows[0];
    expect(t).toEqual({ de: 'Sueldo', a: deb.name });
  });
});

describe('Yape a una persona', () => {
  const yape = (merchant = 'Santiago Ter', to_person: boolean | null = true): GeminiClient => ({ async understand(i) { return i.image ? { intent: 'registrar', source: 'gemini', items: [{ type: 'gasto', amount: 10, currency: 'PEN', merchant, to_person, category_hint: 'Comida › Supermercado', account_hint: 'BCP', operation_number: String(Math.random()).slice(2, 10) }] } : null; } });
  it.each([
    ['Pan con queso antojos comida', 'Pan con queso', 'Antojos'], ['Pan con queso', 'Pan con queso', 'Supermercado'], ['almuerzo con yape', 'Almuerzo', 'Almuerzo trabajo'],
    ['antojos', null, 'Antojos'], ['comida de perro', 'Comida de perro', 'Mascotas'], [undefined, null, null], ['Lucabot', null, null], ['Lucabot, pasaje', 'Pasaje', 'Transporte']
  ])('"%s" → %s · %s', async (text, nombre, cat) => {
    await reseed(); const app = await makeApp({ gemini: yape() });
    await say(app, BRANDON, { image_base64: foto, mime: 'image/png', ...(text ? { text } : {}) });
    const t = await ultimo(); expect(t).toMatchObject({ merchant: nombre, cat, payee: 'Santiago Ter', payee_person: true, note: null });
    await app.close();
  });
  it('no aprende la categoría con el nombre de la persona, ni usa la que ya había aprendido', async () => {
    await reseed(); const app = await makeApp({ gemini: yape('Santiago Ter*', null) }); const db = getPool();
    await say(app, BRANDON, { image_base64: foto, mime: 'image/png' });
    const r = await say(app, BRANDON, { text: 'era antojos' }); expect((await ultimo()).cat).toBe('Antojos'); expect(r.text).not.toMatch(/La próxima vez/);
    await db.query("insert into rules (user_id, match_kind, match_value, category_id) select $1,'comercio','Santiago Ter', id from categories where name='Transporte' limit 1", [await uid()]);
    await db.query("update transactions set occurred_at = occurred_at - interval '1 hour'");
    await say(app, BRANDON, { image_base64: foto, mime: 'image/png', text: 'pan con queso' }); expect((await ultimo()).cat).toBe('Supermercado');
    await app.close();
  });
  it('un yape viejo sin la marca tampoco se aprende; una tienda sí', async () => {
    for (const [nombre, aprende] of [['Melissa Car', false], ['Plaza Vea', true], ['Librería Lima', true]] as const) {
      await reseed(); const app = await makeApp({ gemini: yape(nombre, null) });
      await say(app, BRANDON, { image_base64: foto, mime: 'image/png' });
      const r = await say(app, BRANDON, { text: 'era transporte' }); expect(/La próxima vez/.test(r.text), nombre).toBe(aprende);
      await app.close();
    }
  });
});

describe('Sugerir por lo que ya le pagaste', () => {
  const v = { amount: 1.5, phone: '706' as string | null };
  const g: GeminiClient = { async understand(i) { return i.image ? { intent: 'registrar', source: 'gemini', items: [{ type: 'gasto', amount: v.amount, currency: 'PEN', merchant: 'Melissa Car', to_person: true, phone_last3: v.phone, account_hint: 'BCP', operation_number: String(Math.random()).slice(2, 10) }] } : null; } };
  const n = async () => (await getPool().query(`select t.status, t.merchant, t.payee, t.payee_phone, c.name cat, t.note from transactions t left join categories c on c.id=t.category_id where t.user_id=$1 order by t.created_at desc limit 1`, [await uid()])).rows[0];
  it('propone, no pone; por celular y monto; el texto claro no pregunta; "sí" lo aplica', async () => {
    await reseed(); const app = await makeApp({ gemini: g });
    const yape = async (amount: number, phone: string | null, text?: string) => {
      await getPool().query("update transactions set occurred_at = occurred_at - interval '1 hour'"); Object.assign(v, { amount, phone });
      return say(app, BRANDON, { image_base64: foto, mime: 'image/png', ...(text ? { text } : {}) });
    };
    let r = await yape(1.5, '706'); expect(r.text).toContain('¿En qué categoría va?');          // persona nueva
    await say(app, BRANDON, { text: 'eso fue de mi pasaje' }); expect(await n()).toMatchObject({ cat: 'Transporte', merchant: 'Pasaje' }); expect(await n()).toMatchObject({ payee: 'Melissa Car', payee_phone: '706', note: null });
    r = await yape(2, '706'); expect(r.text).toContain('¿Es *Pasaje* (Transporte)'); expect(await n()).toMatchObject({ status: 'por_clasificar', cat: null });
    await say(app, BRANDON, { text: 'sí' }); expect(await n()).toMatchObject({ status: 'confirmada', cat: 'Transporte', merchant: 'Pasaje' });
    r = await yape(25, '706', 'almuerzo'); expect(r.text).not.toContain('¿Es'); expect((await n()).cat).toBe('Almuerzo trabajo'); // manda el texto
    r = await yape(24, '706'); expect(r.text).toContain('Almuerzo trabajo');                     // monto parecido
    r = await yape(1.8, '706', 'lo de ayer'); expect(r.text).toContain('¿Es *Pasaje* (Transporte)');      // texto que no dice qué fue
    r = await yape(1.5, '515'); expect(r.text).not.toContain('¿Es');                             // otra Melissa
    r = await yape(1.5, null); expect(r.text).toContain('¿Es *Pasaje* (Transporte)');                    // sin celular: por nombre
    const id = (r as { options?: { id: string; title: string }[] }).options?.find((o) => o.title === 'Sí')?.id; expect(id).toMatch(/^setcat:/);
    await say(app, BRANDON, { button_id: id } as never); expect(await n()).toMatchObject({ cat: 'Transporte', merchant: 'Pasaje' });
    await app.close();
  });
});

describe('tituloDicho', () => {
  it.each([['Allá, eso fue de mi pasaje, este, Luca Bot.', 'Pasaje'], ['era antojos', null], ['ponlo en transporte', null], ['fue pan con queso', 'Pan con queso'], ['no', null], ['fue algo que compramos ayer con mi hermano en el centro', null]])('%s → %s', async (t, r) => {
    const idx = await categoryIndex(getPool(), await uid()); expect(tituloDicho(t, idx)).toBe(r);
  });
});

describe('Descripción y pagado a', () => {
  it('por texto: la tienda va en pagado a; lo que compró, en descripción; sin tienda queda vacío', async () => {
    await reseed(); const app = await makeApp();
    for (const [t, merchant, payee] of [['metro 50', null, 'Metro'], ['cena en metro 41', 'Cena', 'Metro'], ['cena en plaza vea 42', 'Cena', 'Plaza Vea'], ['café 12', 'Café', null]] as const) { const r = await say(app, BRANDON, { text: t }); expect(await ultimo()).toMatchObject({ merchant, payee }); if (payee) expect(r.text).toContain(`en ${payee}`); if (merchant === 'Cena') expect((await ultimo()).cat).toBe('Restaurantes'); }
    await app.close();
  });
  it('la web los edita por separado, los encuentra y salen en reportes y CSV', async () => {
    const app = await makeApp(); const s = (await app.inject({ method: 'POST', url: '/auth/dev', payload: { phone: BRANDON } })).json().session; const headers = { authorization: `Bearer ${s}` };
    const q = async (x: string) => (await app.inject({ url: `/api/transactions?period=todo&q=${encodeURIComponent(x)}`, headers })).json().items;
    const acc = (await app.inject({ url: '/api/accounts', headers })).json().items[0].id;
    const t = (await app.inject({ method: 'POST', url: '/api/transactions', headers, payload: { type: 'gasto', amount_cents: 777, account_id: acc, merchant: null, payee: 'Doña Pepa' } })).json();
    expect(t).toMatchObject({ merchant: null, payee: 'Doña Pepa' }); expect((await q('pepa'))[0].id).toBe(t.id);
    expect((await app.inject({ method: 'PATCH', url: `/api/transactions/${t.id}`, headers, payload: { merchant: 'Turrón', payee: '' } })).json()).toMatchObject({ merchant: 'Turrón' });
    expect((await app.inject({ method: 'PATCH', url: `/api/transactions/${t.id}`, headers, payload: { type: 'transferencia', to_account_id: (await app.inject({ url: '/api/accounts', headers })).json().items[1].id } })).json().type).toBe('transferencia');
    await app.close();
  });
});

it('la recarga del Metropolitano es Transporte, no Recargas', async () => {
  await reseed(); const app = await makeApp({ gemini: lector('Metropolitano y Corredores', 30) });
  await say(app, BRANDON, { image_base64: foto, mime: 'image/png', text: 'Recarga metropolitano' });
  expect(await ultimo()).toMatchObject({ cat: 'Transporte', merchant: 'Recarga metropolitano', payee: 'Metropolitano y Corredores' }); await app.close();
});

describe('cada dato en su campo, con vouchers de todo tipo', () => {
  it.each([
    ['KFC 003 AVIACION', 'KFC', null, 'KFC Aviacion'], ['BODEGA DON PEPE', 'gaseosa', 'Gaseosa', 'Bodega Don Pepe'], ['PLAZA VEA RISSO', null, null, 'Plaza Vea Risso'], ['NETFLIX.COM', null, null, 'Netflix'], ['Uber *Trip', null, null, 'Uber Trip'], ['Carlos Rui*', '20 de taxi', 'Taxi', 'Carlos Rui'], ['Carlos Rui*', 'taxi 15.50', 'Taxi', 'Carlos Rui'],
    ['Carlos Rui*', 'Carlos Ruiz', null, 'Carlos Rui'], ['Maria Lop*', 'ok', null, 'Maria Lop'], ['Maria Lop*', 'comida', null, 'Maria Lop'], ['Tambo', 'agua, galletas y un chocolate', 'Agua, galletas y un chocolate', 'Tambo'], ['Maria Lop*', 'piso 3', 'Piso 3', 'Maria Lop'], ['Metro', 'metro', null, 'Metro']
  ])('%s + "%s"', async (voucher, texto, que, quien) => {
    const idx = await categoryIndex(getPool(), await uid());
    const [it] = withCaption([{ type: 'gasto', amount: 20, currency: 'PEN', merchant: null, payee: voucher }] as never, texto, idx);
    expect(quienYQue(it)).toMatchObject({ merchant: que, payee: quien });
  });
});
