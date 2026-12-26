// Captura cada ruta en celular (390×844) y PC (1366×800), claro y oscuro, en modo demo.
// Uso: pnpm --filter @lucabot/web dev   (en otra terminal)   y luego   pnpm --filter @lucabot/web capturas
// Requiere playwright instalado (global o local): npm i -g playwright && npx playwright install chromium
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require("playwright")); }
catch { ({ chromium } = require(process.env.PLAYWRIGHT_PATH ?? "/opt/npm-tools/node_modules/playwright")); }

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "capturas");
mkdirSync(OUT, { recursive: true });

const RUTAS = [
  ["home", "/"],
  ["transacciones", "/transacciones"],
  ["nuevo", "/nuevo"],
  ["flujo-mes", "/flujo?p=mes"],
  ["flujo-hoy", "/flujo?p=hoy"],
  ["flujo-7dias", "/flujo?p=7dias"],
  ["flujo-anio", "/flujo?p=anio"],
  ["presupuestos", "/presupuestos"],
  ["mas", "/mas"],
  ["mas-config", "/mas#config"],
  ["entrar-vencido", "/entrar/vencido"],
];
const VISTAS = [
  ["celular", { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true }],
  ["pc", { width: 1366, height: 800, deviceScaleFactor: 1 }],
];
const TEMAS = ["claro", "oscuro"];
const soloFull = process.argv.includes("--full");

async function ir(page, url) {
  for (let i = 0; i < 3; i++) {
    try { await page.goto(url, { waitUntil: "networkidle" }); return; }
    catch (e) { if (i === 2) throw e; await page.waitForTimeout(800); }
  }
}

const browser = await chromium.launch();
for (const [vista, vp] of VISTAS) {
  for (const tema of TEMAS) {
    const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, deviceScaleFactor: vp.deviceScaleFactor, isMobile: vp.isMobile, hasTouch: vp.hasTouch, colorScheme: tema === "oscuro" ? "dark" : "light", locale: "es-PE" });
    const page = await ctx.newPage();
    await page.goto(`${BASE}/entrar/dev`, { waitUntil: "networkidle" });
    // En captura de página completa las barras fijas se verían a media página: se anclan al final del documento.
    await ctx.addInitScript(() => { document.addEventListener("DOMContentLoaded", () => { const st = document.createElement("style"); st.textContent = "html.full .tabbar,html.full .fab{display:none!important}"; document.head.appendChild(st); }); });
    await page.evaluate((t) => localStorage.setItem("lb_theme", t), tema);
    for (const [nombre, ruta] of RUTAS) {
      await ir(page, `${BASE}${ruta}`);
      if (ruta.includes("#")) await page.reload({ waitUntil: "networkidle" });
      await page.waitForTimeout(1500);
      const file = path.join(OUT, `${nombre}-${vista}-${tema}.png`);
      if (nombre === "home" && vista === "celular") await page.screenshot({ path: path.join(OUT, `home-pantalla-${vista}-${tema}.png`) });
      await page.evaluate(() => document.documentElement.classList.add("full"));
      await page.screenshot({ path: file, fullPage: true });
      await page.evaluate(() => document.documentElement.classList.remove("full"));
      console.log("ok", path.basename(file));
    }
    // Hojas: Nuevo gasto (FAB) y Pregúntale, solo en claro
    if (tema === "claro") {
      await ir(page, `${BASE}/`);
      await page.waitForTimeout(800);
      await page.click(".fab");
      await page.waitForTimeout(600);
      await page.screenshot({ path: path.join(OUT, `hoja-nuevo-${vista}-${tema}.png`), fullPage: !soloFull });
      await page.keyboard.press("Escape");
      await page.click(".askbtn");
      await page.waitForTimeout(500);
      await page.screenshot({ path: path.join(OUT, `hoja-preguntale-${vista}-${tema}.png`) });
      await page.keyboard.press("Escape");
      await ir(page, `${BASE}/transacciones`);
      await page.waitForTimeout(1200);
      const fila = vista === "pc" ? "table.mt tbody tr" : ".card button.row";
      await page.click(fila);
      await page.waitForTimeout(600);
      await page.screenshot({ path: path.join(OUT, `hoja-editar-${vista}-${tema}.png`) });
      console.log("ok hojas", vista);
    }
    await ctx.close();
  }
}
await browser.close();
