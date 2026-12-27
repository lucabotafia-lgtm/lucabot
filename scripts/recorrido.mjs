// Recorre todas las rutas de la web en modo real y reporta errores de consola, respuestas 4xx/5xx,
// textos "undefined"/"NaN" y bloques vacíos. Uso: node scripts/recorrido.mjs [--shots]
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require("playwright")); } catch { ({ chromium } = require(process.env.PLAYWRIGHT_PATH ?? "/opt/npm-tools/node_modules/playwright")); }

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const PHONE = process.env.PHONE ?? "51999000001";
const RUTAS = ["/bienvenida?paso=presupuesto", "/bienvenida?paso=meta", "/", "/transacciones", "/nuevo", "/flujo?p=hoy", "/flujo?p=7dias", "/flujo?p=mes", "/flujo?p=anio", "/presupuestos", "/mas", "/mas#compromisos", "/mas#cuentas", "/mas#metas", "/mas#config"];
const VISTAS = [["celular", { width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true }], ["pc", { width: 1366, height: 800 }]];

const browser = await chromium.launch();
const problemas = [];
for (const [vista, vp] of VISTAS) {
  const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, isMobile: vp.isMobile, hasTouch: vp.hasTouch, locale: "es-PE", timezoneId: "America/Lima" });
  const page = await ctx.newPage();
  let ruta = "";
  page.on("console", (m) => { if (["error", "warning"].includes(m.type())) problemas.push({ vista, ruta, tipo: `console.${m.type()}`, det: m.text().slice(0, 300) }); });
  page.on("pageerror", (e) => problemas.push({ vista, ruta, tipo: "pageerror", det: String(e).slice(0, 300) }));
  page.on("response", (r) => { if (r.status() >= 400) problemas.push({ vista, ruta, tipo: `http ${r.status()}`, det: r.url().replace(BASE, "") }); });
  await page.goto(`${BASE}/entrar/dev?phone=${PHONE}`, { waitUntil: "networkidle" });
  for (ruta of RUTAS) {
    await page.goto(`${BASE}${ruta}`, { waitUntil: "networkidle" });
    await page.waitForTimeout(800);
    const texto = await page.evaluate(() => document.body.innerText);
    for (const malo of ["undefined", "NaN", "null", "[object Object]", "Invalid Date"]) {
      if (texto.includes(malo)) problemas.push({ vista, ruta, tipo: "texto", det: `aparece "${malo}"` });
    }
    const vacios = await page.evaluate(() => [...document.querySelectorAll("section, .card")].filter((c) => c.innerText.trim() === "" && c.getClientRects().length > 0).length);
    if (vacios) problemas.push({ vista, ruta, tipo: "bloque vacío", det: `${vacios} bloques sin texto` });
    if (process.argv.includes("--shots")) await page.screenshot({ path: `/tmp/rec-${vista}-${ruta.replace(/[\/?=#]/g, "_") || "home"}.png`, fullPage: true });
  }
  await ctx.close();
}
await browser.close();
if (!problemas.length) console.log("Sin problemas detectados");
for (const p of problemas) console.log(`${p.vista}\t${p.ruta}\t${p.tipo}\t${p.det}`);
