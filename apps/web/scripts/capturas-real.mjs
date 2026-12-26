// Capturas en MODO REAL (web contra el API con el seed) → apps/web/capturas/real-*.png
// Requiere el API (DEV_LOGIN=1, WA_TRANSPORT=fake) y la web en modo real levantados. Corre antes scripts/e2e.mjs
// si quieres que la conversación del simulador y los movimientos de hoy (café, almuerzo) estén en pantalla.
// Uso: pnpm --filter @lucabot/web capturas:real
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require("playwright")); }
catch { ({ chromium } = require(process.env.PLAYWRIGHT_PATH ?? "/opt/npm-tools/node_modules/playwright")); }

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const API = process.env.API_URL ?? "http://localhost:4000";
const PHONE = process.env.PHONE ?? "51999000001";
const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "capturas");
mkdirSync(OUT, { recursive: true });

const CEL = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
const PC = { viewport: { width: 1366, height: 800 }, deviceScaleFactor: 1 };
const CAPTURAS = [
  ["real-home-celular-claro", "/", CEL],
  ["real-home-pc-claro", "/", PC],
  ["real-transacciones-celular-claro", "/transacciones", CEL],
  ["real-flujo-mes-pc-claro", "/flujo?p=mes", PC],
  ["real-presupuestos-celular-claro", "/presupuestos", CEL],
];

const TEMAS = ["claro", "oscuro"]; // cada captura sale en los dos temas: *-claro.png y *-oscuro.png

const browser = await chromium.launch();
for (const [nombreBase, ruta, vp] of CAPTURAS) for (const tema of TEMAS) {
  const nombre = nombreBase.replace(/-claro$/, `-${tema}`);
  const ctx = await browser.newContext({ ...vp, locale: "es-PE", timezoneId: "America/Lima", colorScheme: tema === "oscuro" ? "dark" : "light" });
  const page = await ctx.newPage();
  await page.goto(`${BASE}/entrar/dev?phone=${PHONE}`, { waitUntil: "networkidle" });
  // El tema se fija como lo haría el usuario en Más › Configuración (data-theme vía localStorage).
  await page.evaluate((t) => localStorage.setItem("lb_theme", t), tema);
  await page.goto(`${BASE}${ruta}`, { waitUntil: "networkidle" });
  await page.waitForTimeout(1500); // animaciones de entrada (curvas, anillos)
  if (vp.isMobile) {
    // en celular: pantalla tal cual se ve (con barra inferior) y además la página completa sin los elementos fijos
    await page.screenshot({ path: path.join(OUT, `${nombre.replace("-celular", "-pantalla-celular")}.png`), fullPage: false });
    await page.evaluate(() => { for (const el of document.querySelectorAll("body *")) if (getComputedStyle(el).position === "fixed" || el.tagName === "NEXTJS-PORTAL") el.style.visibility = "hidden"; });
  }
  await page.screenshot({ path: path.join(OUT, `${nombre}.png`), fullPage: true });
  console.log("✔", nombre);
  await ctx.close();
}

// simulador /sim en PC con la conversación del usuario
{
  const ctx = await browser.newContext({ ...PC, locale: "es-PE", timezoneId: "America/Lima" });
  const page = await ctx.newPage();
  await page.goto(`${API}/sim`, { waitUntil: "networkidle" });
  await page.waitForSelector("#user option", { state: "attached", timeout: 15000 });
  await page.selectOption("#user", PHONE);
  await page.waitForTimeout(1500);
  await page.evaluate(() => { const c = document.querySelector("#chat"); if (c) c.scrollTop = c.scrollHeight; });
  await page.screenshot({ path: path.join(OUT, "real-sim-pc.png"), fullPage: false });
  console.log("✔ real-sim-pc");
  await ctx.close();
}
await browser.close();
