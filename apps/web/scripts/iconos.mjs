// Genera los íconos de la PWA (letra "L" en teal → morado). Usa sharp si está disponible; si no, deja solo el SVG.
import { writeFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const dir = new URL('../public/icons/', import.meta.url);
mkdirSync(dir, { recursive: true });
const svg = (pad = 0) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#1AAB8A"/><stop offset="1" stop-color="#5B4B9E"/></linearGradient></defs><rect width="512" height="512" rx="${pad ? 0 : 112}" fill="url(#g)"/><text x="256" y="${256 + 84 - pad * 0.4}" text-anchor="middle" font-family="Space Grotesk, Inter, Arial, Helvetica, sans-serif" font-weight="700" font-size="${300 - pad}" fill="#fff">L</text></svg>`;
writeFileSync(new URL('icon.svg', dir), svg());
let sharp = null;
try { sharp = require('sharp'); } catch { try { sharp = require(require.resolve('sharp', { paths: [process.cwd(), new URL('../../../node_modules/.pnpm/node_modules', import.meta.url).pathname] })); } catch { /* sin sharp */ } }
if (!sharp) { console.log('sharp no disponible: queda solo icon.svg'); process.exit(0); }
for (const [name, size, pad] of [['icon-192.png', 192, 0], ['icon-512.png', 512, 0], ['icon-maskable-512.png', 512, 60], ['apple-touch-icon.png', 180, 0]]) {
  await sharp(Buffer.from(svg(pad))).resize(size, size).png().toFile(new URL(name, dir).pathname);
  console.log('ok', name);
}
