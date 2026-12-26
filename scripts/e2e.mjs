#!/usr/bin/env node
// Prueba de punta a punta REAL: WhatsApp (simulador del API) + web (Playwright) contra Postgres con el seed.
//
// Requiere el API y la web levantados en modo real:
//   DATABASE_URL=postgres://postgres@localhost:5433/lucabot WA_TRANSPORT=fake DEV_LOGIN=1 PORT=4000 WEB_URL=http://localhost:3000 pnpm --filter @lucabot/api dev
//   NEXT_PUBLIC_DEMO=0 NEXT_PUBLIC_API_URL=http://localhost:4000 pnpm --filter @lucabot/web dev
// Uso: node scripts/e2e.mjs            (sale con código 1 si algo falla)
// Variables: API_URL (http://localhost:4000), BASE_URL (http://localhost:3000), PHONE (51999000001), PLAYWRIGHT_PATH, E2E_SHOTS=1 (guarda capturas en /tmp/e2e-*.png)

import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require("playwright")); } catch { ({ chromium } = require(process.env.PLAYWRIGHT_PATH ?? "/opt/npm-tools/node_modules/playwright")); }

const API = process.env.API_URL ?? "http://localhost:4000";
const WEB = process.env.BASE_URL ?? "http://localhost:3000";
const PHONE = process.env.PHONE ?? "51999000001";
const SHOTS = process.env.E2E_SHOTS === "1";

let fallos = 0;
let paso = 0;
const ok = (msg) => console.log(`  ✔ ${msg}`);
const fail = (msg) => { fallos++; console.log(`  ✘ ${msg}`); };
function check(cond, msg) { (cond ? ok : fail)(msg); return cond; }
function titulo(t) { paso++; console.log(`\n${paso}. ${t}`); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- API ----------
async function json(method, path, body, headers = {}) {
  const r = await fetch(`${API}${path}`, { method, headers: { ...(body ? { "content-type": "application/json" } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { status: r.status, data };
}
async function say(body) {
  const r = await json("POST", "/sim/send", { phone: PHONE, ...body });
  if (r.status !== 200) throw new Error(`sim/send ${r.status}: ${JSON.stringify(r.data)}`);
  const outs = r.data.items.filter((m) => m.direction === "out");
  const last = outs[outs.length - 1];
  return { text: last?.payload?.text ?? "", options: last?.payload?.options ?? [], items: r.data.items };
}
async function ultimoBot() {
  const r = await json("GET", `/sim/messages?phone=${PHONE}`);
  const outs = r.data.items.filter((m) => m.direction === "out");
  return outs[outs.length - 1];
}

// sesión de desarrollo para limpiar y consultar
const dev = await json("POST", "/auth/dev", { phone: PHONE });
if (dev.status !== 200) { console.error("No se pudo abrir sesión dev en el API. ¿Está levantado con DEV_LOGIN=1?"); process.exit(1); }
const H = { authorization: `Bearer ${dev.data.session}` };
const api = (m, p, b) => json(m, p, b, H);

// ---------- limpieza: borra los movimientos de prueba de hoy para que la corrida sea repetible ----------
titulo("Preparación: limpio registros de prueba de hoy (Café, Almuerzo, xyz abc)");
{
  const hoy = (await api("GET", "/api/transactions?period=hoy&limit=200")).data.items;
  const pend = (await api("GET", "/api/transactions?status=por_confirmar&limit=200")).data.items;
  const esPrueba = (t) => ["Café", "Almuerzo", "Prueba xyz"].includes(t.merchant) || t.note === "xyz abc";
  let n = 0;
  for (const t of [...hoy, ...pend].filter(esPrueba)) { const r = await api("DELETE", `/api/transactions/${t.id}`); if (r.status === 200) n++; else fail(`no se pudo borrar ${t.merchant ?? t.note} (${r.status})`); }
  const quedan = (await api("GET", "/api/transactions?period=hoy&limit=200")).data.items.filter(esPrueba).length;
  check(quedan === 0, `${n} movimientos de prueba borrados; quedan ${quedan}`);
}

const libreAntes = (await api("GET", "/api/home")).data.month.libre_cents;

// ---------- a ----------
titulo('a. "café 12 con yape" por WhatsApp');
{
  const r = await say({ text: "café 12 con yape" });
  check(r.text.includes("✅") && r.text.includes("12"), `el bot confirma con ✅ y 12: "${r.text.split("\n")[0]}"`);
}

// ---------- b ----------
titulo("b. /saldo, /mes y /web");
let enlace = null;
{
  const s = await say({ text: "/saldo" });
  check(s.text.includes("Libre para gastar"), '/saldo contiene "Libre para gastar"');
  const m = await say({ text: "/mes" });
  const mes = new Date().toLocaleDateString("es-PE", { month: "long", timeZone: "America/Lima" });
  check(m.text.toLowerCase().includes(mes.toLowerCase()), `/mes menciona el mes (${mes})`);
  const w = await say({ text: "/web" });
  enlace = (w.text.match(/https?:\/\/\S+\/entrar\/\S+/) ?? [null])[0];
  check(enlace && enlace.startsWith(`${WEB}/entrar/`), `/web responde con un enlace ${WEB}/entrar/<token>: ${enlace}`);
}

// ---------- navegador ----------
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1366, height: 800 }, locale: "es-PE", timezoneId: "America/Lima" });
const page = await ctx.newPage();
const errores = [];
page.on("pageerror", (e) => errores.push(String(e)));
page.on("response", (r) => { if (r.status() >= 400 && r.url().startsWith(WEB)) errores.push(`${r.status()} ${r.url()}`); });
const shot = async (n) => { if (SHOTS) await page.screenshot({ path: `/tmp/e2e-${n}.png`, fullPage: true }); };
const texto = () => page.evaluate(() => document.body.innerText);

// ---------- c ----------
titulo("c. Abrir el enlace de /web: sesión, Home con Brandon, Café arriba en Transacciones");
{
  await page.goto(enlace, { waitUntil: "networkidle" });
  check(new URL(page.url()).pathname === "/", `redirige a / (${page.url()})`);
  await page.waitForSelector("text=Libre para gastar", { timeout: 15000 });
  const t = await texto();
  check(/Brandon/.test(t), "el Home saluda a Brandon");
  check(!/undefined|NaN/.test(t), "sin undefined/NaN en el Home");
  await shot("c-home");
  await page.goto(`${WEB}/transacciones`, { waitUntil: "networkidle" });
  await page.waitForSelector("text=Café", { timeout: 15000 });
  const filas = await page.$$eval("table tbody tr, button.row", (els) => els.map((e) => e.innerText.replace(/\s+/g, " ")));
  const primera = filas.find((f) => !/por confirmar/i.test(f)) ?? "";
  check(/Café/.test(primera) && /12/.test(primera), `la primera fila es el Café de S/. 12: "${primera.slice(0, 80)}"`);
  await shot("c-transacciones");
  // mismo enlace otra vez: ya se usó
  const r2 = await json("GET", `/auth/link/${enlace.split("/entrar/")[1]}`);
  check(r2.status === 401 || r2.status === 404 || r2.status === 410, `el enlace es de un solo uso (${r2.status})`);
}

// ---------- d ----------
titulo('d. Duplicado: "café 12 con yape" otra vez → pregunta → "Sí, es otro"');
{
  const r = await say({ text: "café 12 con yape" });
  check(/¿Es otro|otro pago|Ya lo tenía/i.test(r.text), `el bot pregunta por duplicado: "${r.text.split("\n")[0]}"`);
  const last = await ultimoBot();
  const btn = (last?.payload?.options ?? []).find((o) => /Sí, es otro/i.test(o.title));
  if (check(!!btn, `hay botón "Sí, es otro" (${btn?.id})`)) {
    const r2 = await say({ button_id: btn.id });
    check(r2.text.includes("✅"), `registrado el segundo: "${r2.text.split("\n")[0]}"`);
  }
  const hoy = (await api("GET", "/api/transactions?period=hoy&limit=200")).data.items;
  check(hoy.filter((t) => t.merchant === "Café" && t.amount_cents === 1200).length === 2, "hay dos cafés en la lista de hoy");
  await page.reload({ waitUntil: "networkidle" });
  const t = await texto();
  check((t.match(/Café/g) ?? []).length >= 2, "la web muestra los dos cafés");
}

// ---------- e ----------
titulo('e. "deshacer" borra el segundo café');
{
  const r = await say({ text: "deshacer" });
  check(/borré|Deshecho|↩️/i.test(r.text), `el bot deshace: "${r.text}"`);
  const hoy = (await api("GET", "/api/transactions?period=hoy&limit=200")).data.items;
  check(hoy.filter((t) => t.merchant === "Café" && t.amount_cents === 1200).length === 1, "queda un solo café");
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector("text=Café", { timeout: 15000 });
  const filas = await page.$$eval("table tbody tr, button.row", (els) => els.map((e) => e.innerText.replace(/\s+/g, " ")));
  check(filas.filter((f) => /Café/.test(f) && !/por confirmar/i.test(f)).length === 1, "la web muestra un solo café");
}

// ---------- f ----------
titulo("f. Desde la web: /nuevo almuerzo 25 con Débito BCP → aparece y el Libre baja");
{
  await page.goto(`${WEB}/nuevo`, { waitUntil: "networkidle" });
  await page.fill("#monto", "25");
  await page.fill("#desc", "Almuerzo");
  await page.waitForSelector("button:has-text('Débito BCP')", { timeout: 15000 });
  await page.click("button:has-text('Débito BCP')");
  await page.click("button:has-text('Guardar gasto')");
  await page.waitForURL(/\/transacciones/, { timeout: 15000 });
  await page.waitForSelector("text=Almuerzo", { timeout: 15000 });
  const filas = await page.$$eval("table tbody tr, button.row", (els) => els.map((e) => e.innerText.replace(/\s+/g, " ")));
  const fila = filas.find((f) => /Almuerzo/.test(f)) ?? "";
  check(/25/.test(fila) && /Débito BCP/.test(fila), `Almuerzo S/. 25 con Débito BCP en la lista: "${fila.slice(0, 80)}"`);
  const home = (await api("GET", "/api/home")).data;
  check(home.month.libre_cents === libreAntes - 1200 - 2500, `el Libre bajó 37 (de ${libreAntes / 100} a ${home.month.libre_cents / 100})`);
  await page.goto(WEB, { waitUntil: "networkidle" });
  await page.waitForSelector("text=Libre para gastar", { timeout: 15000 });
  const t = await texto();
  const libreFmt = (home.month.libre_cents / 100).toLocaleString("en-US", { maximumFractionDigits: 2 });
  check(t.includes(libreFmt), `el Home muestra el Libre nuevo S/. ${libreFmt}`);
  await shot("f-home");
}

// ---------- g ----------
titulo("g. /dia refleja café 12 + almuerzo 25 = 37");
{
  const r = await say({ text: "/dia" });
  check(/S\/\.\s?37\b/.test(r.text), `/dia dice S/. 37: "${r.text.split("\n").slice(0, 2).join(" | ")}"`);
}

// ---------- h ----------
titulo('h. "xyz abc" por WhatsApp → Por confirmar → confirmar desde la web → desaparece de la tarjeta');
{
  const r = await say({ text: "xyz abc" });
  check(/Por confirmar/i.test(r.text), `el bot lo deja Por confirmar: "${r.text.split("\n")[0]}"`);
  const pend = (await api("GET", "/api/transactions?status=por_confirmar&limit=200")).data.items;
  const mio = pend.find((t) => t.note === "xyz abc");
  check(!!mio && mio.amount_cents === 0, "está en el API con amount_cents = 0");
  await page.goto(`${WEB}/transacciones`, { waitUntil: "networkidle" });
  await page.waitForSelector("text=Por confirmar", { timeout: 15000 });
  const antes = await texto();
  check(/xyz abc/.test(antes) && !/undefined/.test(antes), "la tarjeta Por confirmar muestra el texto original sin undefined");
  await page.click("button:has-text('Revisar')");
  await page.click("button.row:has-text('xyz abc')");
  await page.waitForSelector("text=Confirmar movimiento", { timeout: 15000 });
  await page.fill("#e-monto", "15");
  await page.fill("#e-desc", "Prueba xyz");
  const cat = page.locator("button[aria-pressed]:has-text('Otros')").first();
  await cat.waitFor({ timeout: 15000 });
  await cat.click();
  await page.click("button:has-text('✅ Confirmar')");
  await page.waitForTimeout(1500);
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector("text=Transacciones", { timeout: 15000 });
  const pend2 = (await api("GET", "/api/transactions?status=por_confirmar&limit=200")).data.items;
  check(!pend2.some((t) => t.note === "xyz abc"), "ya no está Por confirmar en el API");
  const tarjeta = await page.evaluate(() => [...document.querySelectorAll(".card")].find((c) => /Por confirmar · \d+/.test(c.innerText))?.innerText ?? "");
  check(!/xyz abc/.test(tarjeta), tarjeta ? "ya no aparece en la tarjeta Por confirmar" : "la tarjeta Por confirmar ya no se muestra");
  const confirmado = (await api("GET", "/api/transactions?period=hoy&limit=200")).data.items.find((t) => t.note === "xyz abc");
  check(confirmado?.status === "confirmada" && confirmado.amount_cents === 1500 && confirmado.category?.name === "Otros", "quedó confirmado con S/. 15 y categoría Otros");
  // borrar desde la web pasa por el proxy con DELETE sin cuerpo
  if (confirmado) {
    const st = await page.evaluate(async (id) => (await fetch(`/api/proxy/api/transactions/${id}`, { method: "DELETE" })).status, confirmado.id);
    check(st === 200, `DELETE por el proxy de la web responde 200 (${st})`);
  }
  await shot("h-transacciones");
}

// ---------- cierre ----------
titulo("Errores de página y respuestas 4xx/5xx durante el recorrido");
check(errores.length === 0, errores.length ? `hubo ${errores.length}: ${errores.slice(0, 5).join(" | ")}` : "ninguno");

await browser.close();
console.log(`\n${fallos === 0 ? "TODO OK" : `${fallos} fallo(s)`}`);
process.exit(fallos === 0 ? 0 : 1);
