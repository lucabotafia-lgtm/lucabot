# @lucabot/web · Web de LucaBot

Next.js 15 (App Router) + React 19 + TypeScript estricto + Tailwind CSS 4. Pantallas: Home, Transacciones, Nuevo gasto, Flujo de caja, Presupuestos y Más (Compromisos, Cuentas, Metas, Configuración). Diseño del Preview v39 (paleta teal/morado, Inter + Space Grotesk, modo claro/oscuro/auto).

## Variables

| Variable | Qué hace | Ejemplo |
|---|---|---|
| `NEXT_PUBLIC_API_URL` | URL del API (`apps/api`). El navegador nunca la llama directo: la web pasa por `/api/proxy/*`, que agrega `Authorization: Bearer <sesión>` desde la cookie httpOnly `lb_session`. | `http://localhost:4000` · en Vercel, la URL de Render |
| `NEXT_PUBLIC_DEMO` | `1` = modo demo: datos de ejemplo de `lib/demo.ts` (Brandon, 15 de abril), sin API ni sesión. Vacío o `0` = modo real. | `1` |
| `NEXT_PUBLIC_WA_NUMBER` (opcional) | Número de WhatsApp de LucaBot (solo dígitos, con código de país). Muestra el botón "Escríbele a LucaBot por WhatsApp" en Más › Configuración; vacío = oculto. | `51999000001` |
| `API_URL` (opcional) | Si el servidor de Next debe llamar al API por otra URL interna. Si falta, usa `NEXT_PUBLIC_API_URL`. | |

Copia `.env.example` a `.env.local` para empezar (queda en **modo real** contra `http://localhost:4000`). Qué variable manda: `NEXT_PUBLIC_DEMO` decide el modo (`1` demo, cualquier otra cosa real) y `NEXT_PUBLIC_API_URL` (o `API_URL` en el servidor) la URL del API. Las `NEXT_PUBLIC_*` se fijan al compilar: si cambias el modo, reinicia `next dev` o vuelve a hacer `build`. Para ver la demo: `NEXT_PUBLIC_DEMO=1 pnpm --filter @lucabot/web dev`.

## Correr

```bash
pnpm install                          # desde la raíz del monorepo
pnpm --filter @lucabot/web dev        # http://localhost:3000
pnpm --filter @lucabot/web build      # build de producción (incluye chequeo de tipos)
pnpm --filter @lucabot/web start
```

- Demo: con `NEXT_PUBLIC_DEMO=1`, abre `http://localhost:3000/entrar/dev` y entras con datos de ejemplo.
- Real sin WhatsApp: con el API corriendo con `DEV_LOGIN=1`, abre `http://localhost:3000/entrar/dev?phone=51999000001`.
- Real con WhatsApp: el usuario escribe `/web` a LucaBot y recibe `https://<web>/entrar/<token>`; la web canjea el token (`GET /auth/link/:token`), guarda la sesión en cookie httpOnly por 30 días y redirige a `/`. Si el token no vale, muestra "Este enlace venció…".
- Sin sesión (y sin demo) el `middleware.ts` redirige todo a `/entrar/vencido`.

## Capturas

Con el servidor levantado (dev o start) y Playwright instalado (`npm i -g playwright && npx playwright install chromium`):

```bash
pnpm --filter @lucabot/web capturas   # escribe apps/web/capturas/*.png
```

Captura cada ruta en celular (390×844) y PC (1366×800), en claro y oscuro, más las hojas de Nuevo gasto, Pregúntale y edición. Si Playwright está en otra ruta: `PLAYWRIGHT_PATH=/ruta/node_modules/playwright`.

Capturas en **modo real** (web + API con el seed, incluye el simulador `/sim`): `pnpm --filter @lucabot/web capturas:real` → `capturas/real-*.png`. Corre antes `node scripts/e2e.mjs` (desde la raíz) para que haya movimientos de hoy y conversación en el simulador.

## Desplegar en Vercel

1. Importa el repo `lucabot` en Vercel.
2. **Root Directory**: `apps/web`. Framework: Next.js (lo detecta solo).
3. Como es un workspace de pnpm, el install y el build deben correr desde la raíz del monorepo. `apps/web/vercel.json` ya lo deja configurado:
   - `installCommand`: `cd ../.. && corepack enable && pnpm install --frozen-lockfile --filter @lucabot/web...`
   - `buildCommand`: `cd ../.. && pnpm --filter @lucabot/web build`
   - `outputDirectory`: `.next`
   Si prefieres ponerlo en el panel de Vercel (Settings › Build and Output), usa esos mismos comandos. Vercel detecta pnpm por el `pnpm-lock.yaml` de la raíz; asegúrate de que el lockfile esté commiteado.
4. Variables de entorno en Vercel: `NEXT_PUBLIC_API_URL=https://<api en Render>` y `NEXT_PUBLIC_DEMO=` (vacío) para producción. Para una vista previa con datos de ejemplo, un segundo proyecto o rama con `NEXT_PUBLIC_DEMO=1`.
5. En el API, `WEB_URL` debe apuntar al dominio de Vercel para que el enlace de `/web` abra la web correcta. La cookie de sesión es `Secure` en producción, así que el dominio debe servirse por HTTPS (Vercel lo hace).

## Estructura

```
app/                 rutas (page.tsx por pantalla), layout, globals.css
  entrar/[token]/    route handler: canjea el enlace y fija la cookie
  entrar/vencido/    pantalla "Este enlace venció"
  api/proxy/[...]/   reenvía al API con Bearer desde la cookie
  salir/             cierra sesión
components/          Shell (menú lateral / barra inferior / FAB / Pregúntale), Sheet, charts SVG, formularios, ui
lib/                 types.ts (contrato), api.ts (cliente), demo.ts (datos de ejemplo), format.ts (S/. y fechas), session.ts
scripts/capturas.mjs capturas con Playwright
capturas/            PNG generados
```
