# @lucabot/api

Bot de WhatsApp + API JSON de LucaBot. Un solo proceso Node 22 + Fastify 5. El dominio (cálculos, repos, seed) vive en `packages/core`.

## Correr local

```bash
# 1. Postgres con el esquema (una vez)
DATABASE_URL=postgres://postgres@localhost:5433/lucabot node scripts/migrate.mjs

# 2. Variables: copia .env.example a .env en la raíz y ajusta DATABASE_URL (el API lee process.env; usa `node --env-file` o exporta)
# 3. Núcleo compilado + datos de ejemplo (Brandon 51999000001 y Brenda 51999000002)
pnpm --filter @lucabot/core build
DATABASE_URL=... pnpm --filter @lucabot/core seed            # SEED_PHONES="51...,51..." SEED_NAMES="Brandon,Brenda" para teléfonos reales

# 4. API en http://localhost:4000 (tsx watch)
DATABASE_URL=... WA_TRANSPORT=fake DEV_LOGIN=1 pnpm --filter @lucabot/api dev
```

Producción: `pnpm install && pnpm -r build && pnpm --filter @lucabot/api start` (eso corre `render.yaml`).

## Variables

| Variable | Qué hace |
|---|---|
| `DATABASE_URL` | Postgres (Supabase modo Session o local) |
| `PORT` | 4000 por defecto |
| `WEB_URL` | Origen permitido para CORS y base del enlace `/web` (`${WEB_URL}/entrar/<token>`) |
| `DEV_LOGIN` | `1` habilita `POST /auth/dev { phone }` (nunca en producción) |
| `ACCESS_MODE` | `cerrado` (aviso de beta privada una sola vez) · `invitacion` (pide un código de la tabla `invites`) · `abierto` (crea el usuario y arranca el onboarding) |
| `WA_TRANSPORT` | `fake` (simulador, guarda en `wa_messages`) · `meta` (Cloud API, botones nativos) · `twilio` (Sandbox, botones como texto numerado) |
| `WA_PHONE_NUMBER_ID`, `WA_ACCESS_TOKEN`, `WA_VERIFY_TOKEN`, `WA_APP_SECRET` | Meta. Con `WA_APP_SECRET` se valida `X-Hub-Signature-256` |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_WHATSAPP_FROM` | Twilio. Con `TWILIO_AUTH_TOKEN` se valida `X-Twilio-Signature` |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | Entendimiento con Gemini (texto y fotos). Sin clave, todo funciona con el parser por reglas; las fotos quedan *Por confirmar* |
| `LOG_LEVEL` | pino (`info`) |

## Probar con el simulador

1. Levanta el API con `WA_TRANSPORT=fake` y abre `http://localhost:4000/sim`.
2. Elige Brandon o Brenda, escribe `café 12 con yape`, `/saldo`, `/mes`, `/web`, o sube una foto. Los botones son clicables; en **modo Twilio** aparecen numerados y se responde con `1`, `2`, `3`.
3. Por curl:

```bash
curl -s localhost:4000/sim/send -H 'content-type: application/json' -d '{"phone":"51999000001","text":"café 12 con yape"}'
curl -s "localhost:4000/sim/messages?phone=51999000001"
# sesión web sin WhatsApp
S=$(curl -s localhost:4000/auth/dev -H 'content-type: application/json' -d '{"phone":"51999000001"}' | jq -r .session)
curl -s localhost:4000/api/home -H "authorization: Bearer $S"
```

`POST /sim/send` arma un webhook idéntico al de Meta y lo pasa por el mismo manejador; espera la respuesta y devuelve los últimos mensajes.

## Invitaciones

```sql
insert into invites (code, max_uses, expires_at) values ('LUCA-2026', 5, now() + interval '30 days');
```
El código se compara sin mayúsculas ni guiones ni espacios.

## Pruebas

```bash
pnpm --filter @lucabot/core test     # cálculos, fechas, repos (usa lucabot_test)
pnpm --filter @lucabot/api test      # parser, API JSON, bot de punta a punta, webhooks, acceso y onboarding
```
`DATABASE_URL_TEST` cambia la base de pruebas (por defecto `postgres://postgres@localhost:5433/lucabot_test`). Las pruebas del bot recrean el seed.

Prueba de punta a punta real (WhatsApp simulado + web con Playwright), con el API y la web levantados en modo real:

```bash
node scripts/e2e.mjs            # desde la raíz; sale con código 1 si algo falla
node scripts/recorrido.mjs      # recorre todas las rutas de la web en celular y PC y reporta errores de consola, 4xx/5xx y textos "undefined"/"NaN"
```

## Estructura

```
src/
  app.ts            buildApp(): Fastify + db + transporte + bot
  server.ts         arranque y apagado limpio
  env.ts            variables validadas con zod
  routes/           auth, api (home, transactions, accounts, categories, commitments, goals, flow, budgets), webhook (Meta y Twilio), sim
  services/views.ts arma /api/home, /api/flow, /api/budgets desde el resumen del núcleo
  wa/               types (OutMessage, Transport), transports (meta, twilio, fake), inbound (parseo y firmas)
  bot/              index (cerebro), rules-parser (respaldo), gemini, categorize, onboarding, format (textos)
```
