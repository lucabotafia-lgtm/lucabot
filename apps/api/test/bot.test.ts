import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { closePool, getPool, listTx, findUserByPhone, lastWhatsappTx, todayYmd, addDays, createInvite, listAccounts, commitmentOccurrences, monthInfo, listRules, createUser } from '@lucabot/core';
import { makeApp, reseed, cleanPhones, say, settle, login, auth, MemoryTransport, BRANDON, BRENDA } from './helpers.js';
import { twilioSignature } from '../src/wa/inbound.js';
import { createHmac } from 'node:crypto';

let app: FastifyInstance;
const db = () => getPool();

beforeAll(async () => {
  await reseed();
  await cleanPhones(['51900000111', '51900000222', '51900000223', '51900000333', '51900000444', '51900000334', '51900000555', '51900000666', '51900000667', '51900000668']);
  app = await makeApp();
});
afterAll(async () => {
  await app.close();
  await closePool();
});

async function brandon() {
  return (await findUserByPhone(db(), BRANDON))!;
}

describe('registro por WhatsApp (transporte fake)', () => {
  it('"café 12 con yape" se registra de una vez con Hoy y botones Deshacer / Cambiar categoría', async () => {
    const r = await say(app, BRANDON, { text: 'café 12 con yape' });
    expect(r.text).toMatch(/^✅ Café · S\/\. 12\.00 · Yape · Comida › Cafés\./);
    expect(r.text).toMatch(/Hoy llevas S\/\. \d/);
    expect(r.options.map((o) => o.title)).toEqual(['Deshacer', 'Cambiar categoría']);
    const u = await brandon();
    const last = await lastWhatsappTx(db(), u.id);
    expect(last).toMatchObject({ amount_cents: 1200, merchant: 'Café', acc_name: 'Yape', cat_name: 'Cafés', status: 'confirmada', source: 'whatsapp_texto' });
  });

  it('el mismo gasto en menos de 10 minutos pregunta por duplicado y respeta la respuesta', async () => {
    const r = await say(app, BRANDON, { text: 'café 12 con yape' });
    expect(r.text).toMatch(/Ya lo tenía registrado hoy a las \d{1,2}:\d{2}/);
    expect(r.options.map((o) => o.title)).toEqual(['No, es el mismo', 'Sí, es otro']);
    const same = await say(app, BRANDON, { button_id: r.options[0].id, button_title: r.options[0].title });
    expect(same.text).toMatch(/no lo repito/);
    const u = await brandon();
    const list = await listTx(db(), u.id, u.timezone, { period: 'hoy', q: 'Café' });
    expect(list.items.filter((t) => t.amount_cents === 1200).length).toBe(1);
    // y si es otro, se registra
    const r2 = await say(app, BRANDON, { text: 'café 12 con yape' });
    const other = await say(app, BRANDON, { button_id: r2.options[1].id, button_title: r2.options[1].title });
    expect(other.text).toMatch(/^✅ Café/);
    const list2 = await listTx(db(), u.id, u.timezone, { period: 'hoy', q: 'Café' });
    expect(list2.items.filter((t) => t.amount_cents === 1200).length).toBe(2);
  });

  it('deshacer borra el último registrado por WhatsApp', async () => {
    const r = await say(app, BRANDON, { text: 'deshacer' });
    expect(r.text).toMatch(/borré Café · S\/\. 12\.00/i);
    const u = await brandon();
    const list = await listTx(db(), u.id, u.timezone, { period: 'hoy', q: 'Café' });
    expect(list.items.filter((t) => t.amount_cents === 1200).length).toBe(1);
  });

  it('varios gastos piden confirmación; "Sí, los 3" los registra', async () => {
    const r = await say(app, BRANDON, { text: 'café 12, taxi 18 y almuerzo 25 con la tarjeta' });
    expect(r.text).toMatch(/^Entendí 3 gastos · S\/\. 55\.00/);
    expect(r.text).toContain('Crédito BBVA Black');
    expect(r.options.map((o) => o.title)).toEqual(['Sí, los 3', 'Corregir uno', 'Después']);
    const ok = await say(app, BRANDON, { button_id: r.options[0].id, button_title: r.options[0].title });
    expect(ok.text).toMatch(/Registré 3 movimientos · S\/\. 55\.00/);
    const u = await brandon();
    const taxi = await lastWhatsappTx(db(), u.id, 2, 'taxi');
    expect(taxi).toMatchObject({ amount_cents: 1800, acc_name: 'Crédito BBVA Black', cat_name: 'Transporte', status: 'confirmada' });
  });

  it('"Después" los deja Por confirmar', async () => {
    const r = await say(app, BRANDON, { text: 'pan 5 y leche 8' });
    const later = await say(app, BRANDON, { button_id: r.options[2].id, button_title: 'Después' });
    expect(later.text).toMatch(/Por confirmar/);
    const u = await brandon();
    const list = await listTx(db(), u.id, u.timezone, { status: 'por_confirmar', q: 'leche' });
    expect(list.count).toBe(1);
  });

  it('corrección de monto ("no, eran 30") y de fecha ("era de ayer") sobre el último movimiento', async () => {
    await say(app, BRANDON, { text: 'menú 14 con efectivo' });
    const r = await say(app, BRANDON, { text: 'no, eran 30' });
    expect(r.text).toMatch(/Menú ahora es S\/\. 30\.00/);
    const u = await brandon();
    let last = await lastWhatsappTx(db(), u.id, 2, 'menú');
    expect(last?.amount_cents).toBe(3000);
    const r2 = await say(app, BRANDON, { text: 'era de ayer' });
    expect(r2.text).toMatch(/quedó con fecha Ayer/);
    last = await lastWhatsappTx(db(), u.id, 2, 'menú');
    expect(todayYmd(last!.occurred_at, u.timezone)).toBe(addDays(todayYmd(new Date(), u.timezone), -1));
  });

  it('"cambia el taxi a 20" corrige por comercio', async () => {
    const r = await say(app, BRANDON, { text: 'cambia el taxi a 20' });
    expect(r.text).toMatch(/Taxi ahora es S\/\. 20\.00/);
  });

  it('gasto sin monto pregunta y acepta el número', async () => {
    const r = await say(app, BRANDON, { text: 'gasté en farmacia' });
    expect(r.text).toMatch(/¿Cuánto fue el farmacia\?/);
    const r2 = await say(app, BRANDON, { text: '23.50' });
    expect(r2.text).toMatch(/^✅ Farmacia · S\/\. 23\.50 · Yape · Salud\./);
  });

  it('texto sin monto que no se entiende: pregunta, no crea un Por confirmar vacío', async () => {
    const r = await say(app, BRANDON, { text: 'oye qué tal todo' });
    expect(r.text).toMatch(/No vi ningún monto/);
    const u = await brandon();
    const list = await listTx(db(), u.id, u.timezone, { status: 'por_confirmar', q: 'oye qué tal' });
    expect(list.count).toBe(0);
  });

  it('ingreso y transferencia a ahorro', async () => {
    const r = await say(app, BRANDON, { text: 'me pagaron 3500 sueldo' });
    expect(r.text).toMatch(/^✅ Sueldo · S\/\. 3,500\.00 · /);
    expect(r.text).toMatch(/Libre para gastar/);
    const t = await say(app, BRANDON, { text: 'pasé 200 a ahorro' });
    expect(t.text).toMatch(/Débito BCP → Ahorro BCP/);
  });

  it('Por clasificar: la lista de categorías sale de frente, con subcategorías, y aprende una regla', async () => {
    const r = await say(app, BRANDON, { text: 'Don Lucho 35 con yape' });
    expect(r.text).toMatch(/Por clasificar/);
    expect(r.text).toMatch(/¿En qué categoría va\?/);
    // la lista viene en el mismo mensaje (9 categorías + "Más categorías")
    expect(r.options.length).toBe(10);
    expect(r.options.find((o) => /Más categorías/.test(o.title))).toBeTruthy();
    const comida = r.options.find((o) => /Comida/.test(o.title))!;
    const sub = await say(app, BRANDON, { button_id: comida.id, button_title: comida.title });
    expect(sub.text).toMatch(/Comida\. ¿Cuál exactamente\?/);
    expect(sub.options.find((o) => /Antojos/.test(o.title))).toBeTruthy();
    expect(sub.options.find((o) => /Comida en general/.test(o.title))).toBeTruthy();
    const rest = sub.options.find((o) => /Restaurantes/.test(o.title))!;
    const done = await say(app, BRANDON, { button_id: rest.id, button_title: rest.title });
    expect(done.text).toMatch(/Don Lucho → Comida › Restaurantes/);
    expect(done.text).toMatch(/La próxima vez "Don Lucho" va directo/);
    const again = await say(app, BRANDON, { text: 'Don Lucho 40 con yape' });
    expect(again.text).toMatch(/Restaurantes/);
  });

  it('"Más categorías" pagina; "Cambiar categoría" en un gasto ya clasificado abre la lista', async () => {
    const r = await say(app, BRANDON, { text: 'Zeta Zeta 35 con yape' });
    const more = r.options.find((o) => /Más categorías/.test(o.title))!;
    const p2 = await say(app, BRANDON, { button_id: more.id, button_title: more.title });
    expect(p2.options.find((o) => /Hormiga|Otros|Mascotas/.test(o.title))).toBeTruthy();
    const r2 = await say(app, BRANDON, { text: 'Inkafarma 41.90 con yape' });
    const cat = r2.options.find((o) => o.title === 'Cambiar categoría');
    expect(cat, r2.text).toBeTruthy();
    const list = await say(app, BRANDON, { button_id: cat!.id, button_title: cat!.title });
    expect(list.options.length).toBe(10);
  });

  it('la categoría escrita en texto se aplica al último gasto por clasificar', async () => {
    const r = await say(app, BRANDON, { text: 'Chisitos 2 yape' });
    expect(r.text).toMatch(/^✅ Chisitos · S\/\. 2\.00 · /); // "yape" no es parte del comercio
    expect(r.text).toMatch(/Por clasificar/);
    const ask = await say(app, BRANDON, { text: 'Antojos que sería la subcategoría de comida' });
    expect(ask.text).toMatch(/Chisitos → Comida › Antojos/);
    const u = await brandon();
    const pend = await listTx(db(), u.id, u.timezone, { status: 'por_confirmar', q: 'Antojos que' });
    expect(pend.count).toBe(0);
    // solo el padre: pregunta cuál
    const r2 = await say(app, BRANDON, { text: 'Cosa rara 9 efectivo' });
    expect(r2.text).toMatch(/Por clasificar/);
    const q2 = await say(app, BRANDON, { text: 'era comida' });
    expect(q2.text).toMatch(/Comida\. ¿Cuál exactamente\?/);
    const gen = q2.options.find((o) => /en general/.test(o.title))!;
    const d2 = await say(app, BRANDON, { button_id: gen.id, button_title: gen.title });
    expect(d2.text).toMatch(/Cosa Rara → Comida\./);
  });

  it('sin presupuesto no hay semáforo rojo en la línea de hoy', async () => {
    const r = await say(app, BRANDON, { text: 'taxi 12 con yape' });
    expect(r.text).not.toMatch(/de S\/\. 0\.00/);
  });

  it('audio sin lector (sin Gemini) queda Por confirmar y lo dice', async () => {
    const r = await say(app, BRANDON, { audio: true });
    expect(r.text).toMatch(/🎙️ .*Por confirmar/);
  });

  it('foto sin Gemini queda Por confirmar', async () => {
    const r = await say(app, BRANDON, { image_base64: Buffer.from('fake').toString('base64'), mime: 'image/png' });
    expect(r.text).toMatch(/Recibí la foto/);
  });
});

describe('consultas', () => {
  it('/saldo', async () => {
    const r = await say(app, BRANDON, { text: '/saldo' });
    expect(r.text).toContain('*Tu plata hoy*');
    expect(r.text).toMatch(/Disponible: \*S\/\. [\d,.]+\*/);
    expect(r.text).toContain('Ahorrado:');
    expect(r.text).toContain('*Libre para gastar*');
    expect(r.text).toMatch(/Por día: S\/\. /);
  });
  it('/dia', async () => {
    const r = await say(app, BRANDON, { text: '/dia' });
    expect(r.text).toMatch(/\*Hoy\*/);
    expect(r.text).toMatch(/Gastado: \*S\/\. [\d,.]+\* de S\/\. /);
    expect(r.text).toContain('Café');
  });
  it('/mes', async () => {
    const r = await say(app, BRANDON, { text: '/mes' });
    expect(r.text).toContain('Ingresos: S/. 3,500.00');
    expect(r.text).toMatch(/Libre que te queda: \*S\/\. /);
    expect(r.text).toMatch(/Vas ganando el mes|Baja el ritmo|Frena/);
    expect(r.text).toContain('Top 3:');
  });
  it('/7dias, /libre, /pendientes, /compromisos, /menu, hola', async () => {
    expect((await say(app, BRANDON, { text: '/7dias' })).text).toContain('*Últimos 7 días*');
    expect((await say(app, BRANDON, { text: 'libre' })).text).toContain('Compromisos pendientes');
    expect((await say(app, BRANDON, { text: '/pendientes' })).text).toMatch(/Por confirmar: \d/);
    expect((await say(app, BRANDON, { text: '/compromisos' })).text).toMatch(/Alquiler/);
    const menu = await say(app, BRANDON, { text: 'menu' });
    expect(menu.options.length).toBe(3);
    expect((await say(app, BRANDON, { text: 'hola' })).text).toMatch(/Hola, Brandon/);
  });
  it('/web genera un enlace de un solo uso que abre sesión', async () => {
    const r = await say(app, BRANDON, { text: '/web' });
    const m = r.text.match(/http:\/\/localhost:3000\/entrar\/(\S+)/);
    expect(m).toBeTruthy();
    const link = await app.inject({ method: 'GET', url: `/auth/link/${m![1]}` });
    expect(link.statusCode).toBe(200);
    const home = await app.inject({ method: 'GET', url: '/api/home', headers: auth(link.json().session) });
    expect(home.statusCode).toBe(200);
  });
  it('los botones de las consultas funcionan (q:*)', async () => {
    const r = await say(app, BRANDON, { button_id: 'q:dia', button_title: 'Hoy' });
    expect(r.text).toMatch(/\*Hoy\*/);
  });
});

describe('acceso y webhooks', () => {
  it('número desconocido en modo cerrado recibe el aviso una sola vez', async () => {
    const r1 = await say(app, '51900000111', { text: 'hola' });
    expect(r1.text).toMatch(/beta privada/);
    const r2 = await say(app, '51900000111', { text: 'hola?' });
    expect(r2.items.filter((m) => m.direction === 'out').length).toBe(1);
  });

  it('webhook de Meta: verificación GET y firma', async () => {
    const ok = await app.inject({ method: 'GET', url: '/webhook/whatsapp?hub.mode=subscribe&hub.verify_token=test-verify&hub.challenge=abc123' });
    expect(ok.statusCode).toBe(200);
    expect(ok.body).toBe('abc123');
    const bad = await app.inject({ method: 'GET', url: '/webhook/whatsapp?hub.mode=subscribe&hub.verify_token=otro&hub.challenge=abc123' });
    expect(bad.statusCode).toBe(403);
    const signed = await makeApp({ env: { WA_APP_SECRET: 'secreto' } });
    const body = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ changes: [{ value: { messages: [{ id: 'wamid.sig1', from: BRANDON, type: 'text', text: { body: 'agua 3 con efectivo' } }] } }] }] });
    const sig = 'sha256=' + createHmac('sha256', 'secreto').update(body).digest('hex');
    const r = await signed.inject({ method: 'POST', url: '/webhook/whatsapp', headers: { 'content-type': 'application/json', 'x-hub-signature-256': sig }, payload: body });
    expect(r.statusCode).toBe(200);
    await settle(signed);
    const u = await brandon();
    expect((await lastWhatsappTx(db(), u.id, 2, 'agua'))?.amount_cents).toBe(300);
    const r2 = await signed.inject({ method: 'POST', url: '/webhook/whatsapp', headers: { 'content-type': 'application/json', 'x-hub-signature-256': 'sha256=00' }, payload: body });
    expect(r2.statusCode).toBe(401);
    // idempotencia: el mismo wa_id no se procesa dos veces
    const r3 = await signed.inject({ method: 'POST', url: '/webhook/whatsapp', headers: { 'content-type': 'application/json', 'x-hub-signature-256': sig }, payload: body });
    expect(r3.statusCode).toBe(200);
    await settle(signed);
    const list = await listTx(db(), u.id, u.timezone, { period: 'hoy', q: 'agua' });
    expect(list.count).toBe(1);
    // statuses se ignoran
    const st = await signed.inject({ method: 'POST', url: '/webhook/whatsapp', headers: { 'content-type': 'application/json', 'x-hub-signature-256': 'sha256=' + createHmac('sha256', 'secreto').update('{"entry":[{"changes":[{"value":{"statuses":[{}]}}]}]}').digest('hex') }, payload: '{"entry":[{"changes":[{"value":{"statuses":[{}]}}]}]}' });
    expect(st.statusCode).toBe(200);
    await signed.close();
  });

  it('webhook de Meta con nombre de usuario (sin número, solo BSUID): se enlaza al usuario y se le responde por recipient', async () => {
    const tr = new MemoryTransport(true);
    const signed = await makeApp({ env: { WA_APP_SECRET: 'secreto', WEB_ONBOARDING: '0' }, transport: tr });
    const BSUID = 'PE.1653657059841050';
    await db().query('delete from wa_messages where phone = $1', [BSUID]);
    await db().query('update users set wa_user_id = null where phone = $1', [BRENDA]);
    // Brenda existe por teléfono pero su WhatsApp usa nombre de usuario: Meta no manda `from`, solo `from_user_id`
    const mk = (id: string, text: string) => JSON.stringify({ object: 'whatsapp_business_account', entry: [{ changes: [{ value: {
      contacts: [{ profile: { name: 'Brenda', username: 'alizonvera' }, user_id: BSUID, country_code: 'PE' }],
      messages: [{ from_user_id: BSUID, id, timestamp: '1798389177', type: 'text', text: { body: text } }] } }] }] });
    const post = (body: string) => signed.inject({ method: 'POST', url: '/webhook/whatsapp', headers: { 'content-type': 'application/json', 'x-hub-signature-256': 'sha256=' + createHmac('sha256', 'secreto').update(body).digest('hex') }, payload: body });
    // antes de enlazar, no se puede saber quién es: en modo cerrado recibe el aviso de beta privada (no un 500)
    const first = await post(mk('wamid.bs1', 'Holaaaaa'));
    expect(first.statusCode).toBe(200);
    await settle(signed);
    expect(tr.sent.at(-1)?.phone).toBe(BSUID);
    expect(tr.sent.at(-1)?.msg.text).toMatch(/beta privada/);
    // Brandon enlaza el BSUID a la cuenta de Brenda (lo que hacemos a mano la primera vez)
    await db().query('update users set wa_user_id = $1 where phone = $2', [BSUID, BRENDA]);
    const second = await post(mk('wamid.bs2', 'hola'));
    expect(second.statusCode).toBe(200);
    await settle(signed);
    const last = tr.sent.at(-1)!;
    expect(last.phone).toBe(BRENDA); // conocemos su número: se responde al número (la lista de permitidos de Meta es por teléfono)
    expect(last.msg.text).toMatch(/Soy \*LucaBot\*/);
    await signed.close();
  });

  it('webhook de Twilio: firma válida procesa "café 12", inválida devuelve 401, y "1" responde a una confirmación', async () => {
    const mem = new MemoryTransport(false);
    const tw = await makeApp({ env: { TWILIO_AUTH_TOKEN: 'tok', TWILIO_ACCOUNT_SID: 'AC1', TWILIO_WHATSAPP_FROM: 'whatsapp:+14155238886' }, transport: mem });
    const url = 'https://lucabot.test/webhook/twilio';
    const post = async (form: Record<string, string>, sign = true) => {
      const headers: Record<string, string> = { 'content-type': 'application/x-www-form-urlencoded', host: 'lucabot.test', 'x-forwarded-proto': 'https' };
      if (sign) headers['x-twilio-signature'] = twilioSignature(url, form, 'tok');
      const r = await tw.inject({ method: 'POST', url: '/webhook/twilio', headers, payload: new URLSearchParams(form).toString() });
      await settle(tw);
      return r;
    };
    const base = { From: `whatsapp:+${BRANDON}`, To: 'whatsapp:+14155238886', NumMedia: '0' };
    const bad = await post({ ...base, Body: 'café 12', MessageSid: 'SM0' }, false);
    expect(bad.statusCode).toBe(401);
    const ok = await post({ ...base, Body: 'chicha 4 con efectivo', MessageSid: 'SM1' });
    expect(ok.statusCode).toBe(200);
    expect(ok.headers['content-type']).toMatch(/xml/);
    expect(mem.sent[mem.sent.length - 1].msg.text).toMatch(/^✅ Chicha · S\/\. 4\.00 · Efectivo/);
    // multi + "1"
    await post({ ...base, Body: 'pan 3 y jugo 6 con efectivo', MessageSid: 'SM2' });
    const offer = mem.sent[mem.sent.length - 1].msg;
    expect(offer.buttons?.[0].title).toBe('Sí, los 2');
    await post({ ...base, Body: '1', MessageSid: 'SM3' });
    expect(mem.sent[mem.sent.length - 1].msg.text).toMatch(/Registré 2 movimientos · S\/\. 9\.00/);
    await tw.close();
  });

  it('ACCESS_MODE=invitacion pide código, rechaza el malo y con el bueno arranca el onboarding', async () => {
    const inv = await makeApp({ env: { ACCESS_MODE: 'invitacion' } });
    await createInvite(db(), 'LUCA-2026', { max_uses: 1 });
    const phone = '51900000222';
    const r1 = await say(inv, phone, { text: 'hola' });
    expect(r1.text).toMatch(/código de invitación/);
    const r2 = await say(inv, phone, { text: 'NOPE' });
    expect(r2.text).toMatch(/no es válido/);
    const r3 = await say(inv, phone, { text: 'luca 2026' });
    expect(r3.text).toMatch(/¿cómo te llamas\?/i);
    expect(await findUserByPhone(db(), phone)).toBeTruthy();
    // el código ya no sirve para otro número
    const r4 = await say(inv, '51900000223', { text: 'LUCA-2026' });
    expect(r4.text).toMatch(/código de invitación/);
    await inv.close();
  });

  it('ACCESS_MODE=abierto crea el usuario y completa el onboarding completo (ingreso, monto, cuentas, saldos, pagos fijos)', async () => {
    const open = await makeApp({ env: { ACCESS_MODE: 'abierto' } });
    const phone = '51900000333';
    const r1 = await say(open, phone, { text: 'hola', name: 'Caro' });
    expect(r1.text).toMatch(/¿cómo te llamas\?/i);
    const r1b = await say(open, phone, { text: 'Hola' });
    expect(r1b.text).toMatch(/cómo te llamas/i); // "hola" no es un nombre
    const r2 = await say(open, phone, { text: 'me llamo carolina' });
    expect(r2.text).toMatch(/Mucho gusto, Carolina/);
    expect(r2.options.map((o) => o.title)).toEqual(['Fijo', 'Varía']);
    const r3 = await say(open, phone, { button_id: 'ob:ingreso:varia', button_title: 'Varía' });
    expect(r3.text).toMatch(/Cuánto te entra al mes/);
    const r4 = await say(open, phone, { text: '3000' });
    expect(r4.text).toMatch(/Ingreso: S\/\. 3,000\.00 al mes/);
    expect(r4.text).toMatch(/¿Dónde guardas tu plata\?/);
    expect(r4.options.length).toBeGreaterThan(3); // lista, no botones
    // una por lista, otras por texto, y "Listo"
    const r5 = await say(open, phone, { button_id: 'ob:cuentas:yape', button_title: 'Yape' });
    expect(r5.text).toMatch(/Tienes: Yape/);
    const r6 = await say(open, phone, { text: 'bcp y ahorro' });
    expect(r6.text).toMatch(/Tienes: Yape, Débito BCP, Ahorro/);
    const r7 = await say(open, phone, { button_id: 'ob:cuentas:listo', button_title: 'Listo' });
    expect(r7.text).toMatch(/Cuentas: Yape, Débito BCP, Ahorro/);
    expect(r7.text).toMatch(/Cuánto tienes hoy en \*Yape\*/);
    const r8 = await say(open, phone, { text: '350' });
    expect(r8.text).toMatch(/Yape: S\/\. 350\.00/);
    expect(r8.text).toMatch(/Débito BCP/);
    const r9 = await say(open, phone, { text: '1200' });
    expect(r9.text).toMatch(/Ahorro/);
    const r10 = await say(open, phone, { button_id: 'ob:saldo:despues', button_title: 'Después' });
    expect(r10.text).toMatch(/pagos fijos/);
    const r11 = await say(open, phone, { text: 'alquiler 1400 el 21, netflix 45 el 5' });
    expect(r11.text).toMatch(/Pagos fijos: 🏠 Alquiler S\/\. 1,400\.00 el 21 · 📺 Netflix S\/\. 45\.00 el 5/);
    expect(r11.text).toMatch(/Disponible: \*S\/\. 1,550\.00\*/);
    expect(r11.text).toMatch(/Libre para gastar/);
    const u = (await findUserByPhone(db(), phone))!;
    expect(u.name).toBe('Carolina');
    expect(u.income_variable).toBe(true);
    expect(u.monthly_income_cents).toBe(300000);
    const accs = await listAccounts(db(), u.id);
    expect(accs.map((a) => `${a.name}:${a.balance_cents}`).sort()).toEqual(['Ahorro:0', 'Débito BCP:120000', 'Yape:35000']);
    const r12 = await say(open, phone, { text: 'café 12 con yape' });
    expect(r12.text).toMatch(/^✅ Café · S\/\. 12\.00 · Yape/);
    await open.close();
  });

  it('la última respuesta manda: un "Fijo" tardío en el paso de cuentas actualiza el ingreso y repregunta', async () => {
    const open = await makeApp({ env: { ACCESS_MODE: 'abierto' } });
    const phone = '51900000334';
    await say(open, phone, { text: 'hola' });
    await say(open, phone, { text: 'Pedro' });
    await say(open, phone, { button_id: 'ob:ingreso:fijo', button_title: 'Fijo' });
    await say(open, phone, { button_id: 'ob:monto:despues', button_title: 'Después' });
    const late = await say(open, phone, { button_id: 'ob:ingreso:varia', button_title: 'Varía' });
    expect(late.text).toMatch(/Anotado: ingreso variable/);
    expect(late.text).toMatch(/¿Dónde guardas tu plata\?/);
    expect((await findUserByPhone(db(), phone))!.income_variable).toBe(true);
    // repetir el mismo botón de cuentas no duplica
    await say(open, phone, { button_id: 'ob:cuentas:efectivo', button_title: 'Efectivo' });
    const again = await say(open, phone, { button_id: 'ob:cuentas:efectivo', button_title: 'Efectivo' });
    expect(again.text).toMatch(/Tienes: Efectivo\./);
    await say(open, phone, { text: 'listo' });
    await say(open, phone, { text: 'despues' });
    const fin = await say(open, phone, { button_id: 'ob:comp:ninguno', button_title: 'Ninguno' });
    expect(fin.text).toMatch(/quedaste configurado/);
    // un botón viejo del onboarding ya no rompe nada
    const stale = await say(open, phone, { button_id: 'ob:ingreso:fijo', button_title: 'Fijo' });
    expect(stale.text).toMatch(/Ese paso ya quedó/);
    await open.close();
  });

  it('usuario pre-registrado (modo cerrado) sin cuentas: su primer mensaje dispara el saludo sin tomarlo como nombre', async () => {
    const phone = '51900000555';
    await createUser(db(), { phone, name: 'Brenda' });
    const r1 = await say(app, phone, { text: 'hola' });
    expect(r1.text).toMatch(/Mucho gusto, Brenda/);
    expect(r1.options.map((o) => o.title)).toEqual(['Fijo', 'Varía']);
    expect((await findUserByPhone(db(), phone))!.name).toBe('Brenda');
  });

  it('/ingreso, /cuentas y "saldo yape 350" para usuarios ya registrados', async () => {
    const r1 = await say(app, BRANDON, { text: '/ingreso' });
    expect(r1.text).toMatch(/Tu ingreso/);
    const r2 = await say(app, BRANDON, { text: '/ingreso variable 4200' });
    expect(r2.text).toMatch(/Ingreso variable .* S\/\. 4,200\.00 al mes/);
    const u = (await findUserByPhone(db(), BRANDON))!;
    expect(u.income_variable).toBe(true);
    expect(u.monthly_income_cents).toBe(420000);
    await say(app, BRANDON, { text: '/ingreso fijo' });
    expect((await findUserByPhone(db(), BRANDON))!.income_variable).toBe(false);
    const r3 = await say(app, BRANDON, { text: '/cuentas' });
    expect(r3.text).toMatch(/Mi billetera/);
    expect(r3.text).toMatch(/Yape: S\/\./);
    const before = (await listAccounts(db(), u.id)).find((a) => a.name === 'Yape')!;
    const r4 = await say(app, BRANDON, { text: 'saldo yape 350' });
    expect(r4.text).toMatch(/Según|LucaBot tiene/); expect((await listAccounts(db(), u.id)).find((a) => a.name === 'Yape')!.balance_cents).toBe(before.balance_cents);
    const r4b = await say(app, BRANDON, { text: '2' });
    expect(r4b.text).toMatch(/Yape: ahora tienes S\/\. 350\.00/);
    const after = (await listAccounts(db(), u.id)).find((a) => a.name === 'Yape')!;
    expect(after.balance_cents).toBe(35000);
    expect(after.opening_balance_cents - before.opening_balance_cents).toBe(35000 - before.balance_cents);
    const r5 = await say(app, BRANDON, { text: 'tengo 80 en efectivo' });
    expect(r5.text).toMatch(/LucaBot tiene/);
    const r5b = await say(app, BRANDON, { text: '2' });
    expect(r5b.text).toMatch(/Efectivo: ahora tienes S\/\. 80\.00/);
    const r6 = await say(app, BRANDON, { text: '/novedades' });
    // el texto pasa de 4096: sale en varios mensajes; el encabezado va en el primero y nada se corta
    const outs = r6.items.slice(r6.items.map((m) => m.direction).lastIndexOf('in') + 1).filter((m) => m.direction === 'out');
    expect(String((outs[0].payload as { text: string }).text)).toMatch(/Novedades de LucaBot/);
    expect(r6.text).toMatch(/Primera beta privada/);
  });

  it('bienvenida web: el primer mensaje trae el enlace /entrar/<token>?next=/bienvenida y "Por aquí" sigue por chat', async () => {
    process.env.WEB_ONBOARDING = '1';
    try {
      const open = await makeApp({ env: { ACCESS_MODE: 'abierto', WEB_URL: 'http://localhost:3000' } });
      const phone = '51900000666';
      const r1 = await say(open, phone, { text: 'hola' });
      expect(r1.text).toMatch(/Configura tu cuenta en 2 minutos/);
      const link = (r1.text.match(/http:\/\/localhost:3000\/entrar\/\S+/) ?? [])[0]!;
      expect(link).toMatch(/\?next=\/bienvenida$/);
      expect(r1.options.map((o) => o.title)).toEqual(['Por aquí']);
      // cualquier otra cosa repite el enlace completo (nuevo) y el botón
      const r2 = await say(open, phone, { text: 'ok' });
      expect(r2.text).toMatch(/Configura tu cuenta en 2 minutos/);
      expect(r2.text).toMatch(/\/entrar\/\S+\?next=\/bienvenida/);
      expect(r2.options.map((o) => o.title)).toEqual(['Por aquí']);
      // la web canjea el enlace y completa el registro con POST /api/onboarding
      const token = link.split('/entrar/')[1].split('?')[0];
      const l = await open.inject({ method: 'GET', url: `/auth/link/${token}` });
      expect(l.statusCode).toBe(200);
      const session = l.json().session as string;
      const st = await open.inject({ method: 'GET', url: '/api/onboarding', headers: { authorization: `Bearer ${session}` } });
      expect(st.json().pending).toBe(true);
      expect(st.json().catalog.map((c: { key: string }) => c.key)).toContain('yape');
      const r = await open.inject({ method: 'POST', url: '/api/onboarding', headers: { authorization: `Bearer ${session}` }, payload: {
        name: 'lucía', income_variable: false, monthly_income_cents: 400000, pay_day: 30,
        accounts: [{ key: 'yape', balance_cents: 25000 }, { key: 'bcp', balance_cents: 150000 }, { name: 'Caja chica', type: 'efectivo', balance_cents: 5000 }],
        commitments: [{ name: 'Alquiler', amount_cents: 140000, due_day: 21 }],
        email: 'lucia@example.com'
      } });
      expect(r.statusCode).toBe(200);
      expect(r.json().summary.disponible_cents).toBe(180000);
      await settle(open);
      const u = (await findUserByPhone(db(), phone))!;
      expect(u.name).toBe('Lucía');
      expect(u.email).toBe('lucia@example.com');
      expect(u.pay_day).toBe(30);
      expect(u.onboarded_at).toBeTruthy();
      expect((await listAccounts(db(), u.id)).map((a) => a.name).sort()).toEqual(['Caja chica', 'Débito BCP', 'Yape']);
      // le llegó el resumen por WhatsApp y el onboarding por chat quedó cerrado
      const last = await say(open, phone, { text: '/saldo' });
      expect(last.text).toMatch(/Tu plata hoy/);
      const st2 = await open.inject({ method: 'GET', url: '/api/onboarding', headers: { authorization: `Bearer ${session}` } });
      expect(st2.json().pending).toBe(false);
      await open.close();
    } finally { process.env.WEB_ONBOARDING = '0'; }
  });

  it('bienvenida web: "Por aquí" pasa al chat; un nombre escrito directo también', async () => {
    process.env.WEB_ONBOARDING = '1';
    try {
      const open = await makeApp({ env: { ACCESS_MODE: 'abierto', WEB_URL: 'http://localhost:3000' } });
      await say(open, '51900000667', { text: 'hola' });
      const r = await say(open, '51900000667', { button_id: 'ob:modo:chat', button_title: 'Por aquí' });
      expect(r.text).toMatch(/¿Cómo te llamas\?/);
      await say(open, '51900000668', { text: 'hola' });
      const saludo = await say(open, '51900000668', { text: 'Holaaa' });
      expect(saludo.text).toMatch(/Configura tu cuenta en 2 minutos/); // un saludo no es un nombre: repite el enlace
      const r2 = await say(open, '51900000668', { text: 'Rosa' });
      expect(r2.text).toMatch(/Mucho gusto, Rosa/);
      await open.close();
    } finally { process.env.WEB_ONBOARDING = '0'; }
  });

  it('ACCESS_MODE=cerrado (por defecto) no crea usuarios', async () => {
    await say(app, '51900000444', { text: 'hola' });
    expect(await findUserByPhone(db(), '51900000444')).toBeNull();
  });
});

describe('sesión desde la web tras el bot', () => {
  it('/api/home refleja lo registrado por WhatsApp', async () => {
    const s = await login(app, BRANDON);
    const h = (await app.inject({ method: 'GET', url: '/api/home', headers: auth(s) })).json();
    expect(h.month.income_cents).toBe(350000);
  });

});

describe('revisión v0.1.1 (bot)', () => {
  it('varios ítems y uno sin monto: registra los que tienen monto y pregunta solo el que falta; un número responde aunque haya botones', async () => {
    const r = await say(app, BRANDON, { text: 'pan 4 y gasté en taxi con efectivo' });
    expect(r.text).toMatch(/¿Cuánto fue el taxi\?/);
    const u = await brandon();
    expect((await lastWhatsappTx(db(), u.id, 2, 'pan'))?.amount_cents).toBe(400);
    const yes = await say(app, BRANDON, { text: 'sí' });
    expect(yes.text).toMatch(/Dime el monto/);
    const r2 = await say(app, BRANDON, { text: '2' }); // "2" es el monto, no la opción 2 del último mensaje
    expect(r2.text).toMatch(/^✅ Taxi · S\/\. 2\.00 · Efectivo · Transporte/);
  });

  it('"yapeé 20 a mi mamá" propone gasto (no cae a Ahorro) y "pasé 50 a ahorro" sí transfiere', async () => {
    const r = await say(app, BRANDON, { text: 'yapeé 20 a mi mamá' });
    expect(r.text).toMatch(/pago a Mamá · S\/\. 20\.00 desde Yape/);
    expect(r.options.map((o) => o.title)).toEqual(['✅ Sí', 'Era transferencia', 'Cancelar']);
    const ok = await say(app, BRANDON, { button_id: r.options[0].id, button_title: r.options[0].title });
    expect(ok.text).toMatch(/^✅ S\/\. 20\.00 a Mamá · Yape · Otros/);
    const g = await say(app, BRANDON, { text: 'plineé 30 a juan por su regalo' });
    expect(g.text).toMatch(/Regalos/);
    const t = await say(app, BRANDON, { text: 'pasé 50 a ahorro' });
    expect(t.text).toMatch(/→ Ahorro BCP/);
  });

  it('préstamo recuperado entra pero no es ingreso real en /mes', async () => {
    const before = (await say(app, BRANDON, { text: '/mes' })).text.match(/Ingresos: (S\/\. [\d,.]+)/)![1];
    await say(app, BRANDON, { text: 'me devolvieron 100 del préstamo que le hice a luis' });
    const u = await brandon();
    const last = await lastWhatsappTx(db(), u.id, 2, 'luis');
    expect(last?.type).toBe('ingreso');
    expect(last?.cat_name).toBe('Préstamo recuperado');
    const after = await say(app, BRANDON, { text: '/mes' });
    expect(after.text.match(/Ingresos: (S\/\. [\d,.]+)/)![1]).toBe(before);
    expect(after.text).toMatch(/Entró además S\/\. 100\.00 que no es ingreso/);
  });

  it('duplicados en el lote: se marcan y no se repiten al confirmar', async () => {
    await say(app, BRANDON, { text: 'chifa 28 con yape' });
    const r = await say(app, BRANDON, { text: 'chifa 28 con yape y gaseosa 3 con yape' });
    expect(r.text).toMatch(/1\. Chifa · S\/\. 28\.00 · Yape · [^\n]*⚠️ ya registrado hoy/);
    const ok = await say(app, BRANDON, { button_id: r.options[0].id, button_title: r.options[0].title });
    expect(ok.text).toMatch(/Registré 1 movimientos · S\/\. 3\.00/);
    expect(ok.text).toMatch(/No repetí Chifa/);
  });

  it('cantidad × precio pregunta si es el total', async () => {
    const r = await say(app, BRANDON, { text: '2 polos a 30 con la tarjeta' });
    expect(r.text).toMatch(/¿Fueron S\/\. 30\.00 en total por 2 polos\?/);
    const cada = await say(app, BRANDON, { button_id: r.options[1].id, button_title: r.options[1].title });
    expect(cada.text).toMatch(/^✅ Polos · S\/\. 60\.00 · Crédito BBVA Black · Ropa/);
  });

  it('"pagué el alquiler" propone el monto del compromiso y lo marca pagado', async () => {
    const u = await brandon();
    const info = monthInfo(new Date(), u.timezone);
    // el seed ya pagó el alquiler de este mes si venció; creamos uno pendiente con otro nombre
    const { createCommitment } = await import('@lucabot/core');
    await createCommitment(db(), u.id, { name: 'Internet', emoji: '📡', amount_cents: 8900, category_id: '00000000-0000-0000-0000-000000000104', frequency: 'mensual', due_day: 28 });
    const r = await say(app, BRANDON, { text: 'pagué el internet' });
    expect(r.text).toMatch(/Internet está pendiente este mes por S\/\. 89\.00/);
    expect(r.options.map((o) => o.title)).toEqual(['Sí, 89.00', 'Otro monto', 'Cancelar']);
    const ok = await say(app, BRANDON, { button_id: r.options[0].id, button_title: r.options[0].title });
    expect(ok.text).toMatch(/^✅ Internet · S\/\. 89\.00 · /);
    expect(ok.text).toMatch(/Internet marcado como pagado/);
    const occ = await commitmentOccurrences(db(), u.id, info.first, info.last);
    expect(occ.find((o) => o.name === 'Internet')?.paid).toBe(true);
  });

  it('un gasto que calza con un compromiso pendiente (categoría y monto ±5 %) lo marca pagado solo', async () => {
    const u = await brandon();
    const { createCommitment } = await import('@lucabot/core');
    await createCommitment(db(), u.id, { name: 'Luz', emoji: '💡', amount_cents: 12000, category_id: '00000000-0000-0000-0000-000000000104', frequency: 'mensual', due_day: 28 });
    const r = await say(app, BRANDON, { text: 'recibo de luz 118 con la bcp' });
    expect(r.text).toMatch(/Luz marcado como pagado/);
  });

  it('dólares: se registra con tipo de cambio y responde US$ ≈ S/.', async () => {
    const r = await say(app, BRANDON, { text: 'libros 20 dólares con la tarjeta' });
    expect(r.text).toMatch(/^✅ Libros · US\$ 20\.00 ≈ S\/\. 75\.00 · Crédito BBVA Black/);
    const u = await brandon();
    const last = await lastWhatsappTx(db(), u.id, 2, 'libros');
    expect(last).toMatchObject({ currency: 'USD', amount_cents: 2000, amount_home_cents: 7500 });
    expect(Number(last!.fx_rate)).toBe(3.75);
  });

  it('audio guarda un por_confirmar y el texto no entendido va con monto 0', async () => {
    await say(app, BRANDON, { audio: true });
    const u = await brandon();
    const a = await listTx(db(), u.id, u.timezone, { status: 'por_confirmar', q: 'Audio pendiente' });
    expect(a.count).toBeGreaterThanOrEqual(1);
    expect(a.items[0].source).toBe('whatsapp_audio');
    const r2 = await say(app, BRANDON, { text: 'jaja no sé qué es esto' });
    expect(r2.text).toMatch(/No vi ningún monto/);
    const b = await listTx(db(), u.id, u.timezone, { status: 'por_confirmar', q: 'jaja no' });
    expect(b.count).toBe(0);
  });

  it('las reglas aprendidas se guardan sin emojis y la meta diaria viene al céntimo', async () => {
    const r = await say(app, BRANDON, { text: '🍣 Sushi Bar 55 con yape' });
    const cat = r.options.find((o) => o.title === 'Cambiar categoría')!;
    const list = await say(app, BRANDON, { button_id: cat.id, button_title: cat.title });
    const rest = list.options.find((o) => /Restaurantes|Salidas/.test(o.title))!;
    await say(app, BRANDON, { button_id: rest.id, button_title: rest.title });
    const u = await brandon();
    const rules = await listRules(db(), u.id);
    expect(rules.some((x) => x.match_value === 'Sushi Bar')).toBe(true);
    const dia = await say(app, BRANDON, { text: '/dia' });
    const goal = dia.text.match(/de S\/\. ([\d,]+)(\.\d+)? \(/);
    expect(goal).toBeTruthy();
    expect(goal![2]).toMatch(/^\.\d\d$/);
  });

  it('"recarga 20 claro" va a Servicios › Recargas y cuenta como variable en Hoy', async () => {
    const before = (await say(app, BRANDON, { text: '/dia' })).text.match(/Gastado: \*S\/\. ([\d,.]+)\*/)![1];
    const r = await say(app, BRANDON, { text: 'recarga 20 claro con yape' });
    expect(r.text).toMatch(/^✅ Recarga Claro · S\/\. 20\.00 · Yape · Servicios › Recargas/);
    const after = (await say(app, BRANDON, { text: '/dia' })).text.match(/Gastado: \*S\/\. ([\d,.]+)\*/)![1];
    expect(Number(after.replace(/,/g, ''))).toBeCloseTo(Number(before.replace(/,/g, '')) + 20, 2);
  });

  it('un mensaje del día en curso se registra con la hora real del mensaje (medianoche)', async () => {
    const u = await brandon();
    const ts = new Date(Date.now() - 60 * 60 * 1000); // hace una hora
    const today = todayYmd(new Date(), u.timezone);
    if (todayYmd(ts, u.timezone) !== today) return; // muy cerca de medianoche: no aplica
    const body = JSON.stringify({ entry: [{ changes: [{ value: { messages: [{ id: 'wamid.ts1.' + Date.now(), from: BRANDON, timestamp: String(Math.floor(ts.getTime() / 1000)), type: 'text', text: { body: 'galletas 2 con efectivo' } }] } }] }] });
    await app.inject({ method: 'POST', url: '/webhook/whatsapp', headers: { 'content-type': 'application/json' }, payload: body });
    await settle(app);
    const last = await lastWhatsappTx(db(), u.id, 2, 'galletas');
    expect(Math.abs(last!.occurred_at.getTime() - ts.getTime())).toBeLessThan(1500);
  });
});
