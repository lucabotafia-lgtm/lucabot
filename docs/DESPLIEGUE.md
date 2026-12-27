# LucaBot · Despliegue de la beta (paso a paso)

Todo se hace desde el Chrome de LucaBot (Gmail lucabot.afia@gmail). Lo que dice **Brandon** lo haces tú (contraseñas, códigos, pegar claves); lo que dice **Claude** lo hago yo con tu Chrome una vez que la sesión esté abierta.

## 0. Sesiones (Brandon, 5 min)
- GitHub: github.com, usuario `lucabotafia-lgtm`.
- Supabase: supabase.com › Sign in › **Continue with GitHub**.
- Render: dashboard.render.com › **GitHub** (la cuenta ya existe; si pide vincular, acepta).
- Vercel: vercel.com › **Continue with GitHub**.
- Twilio (si la beta arranca por el sandbox): console.twilio.com.

## 1. Código en GitHub (Claude)
- Repo privado `lucabotafia-lgtm/lucabot` con este monorepo. Rama `main`.

## 2. Base de datos en Supabase (Claude crea, Brandon pega 1 clave)
1. New project › nombre `lucabot`, región `South America (São Paulo)`, contraseña de la base generada por Supabase (guárdala en tu gestor; no me la mandes por chat).
2. Settings › Database › Connection string › **Session pooler** (puerto 5432) → esa es `DATABASE_URL`.
3. SQL Editor › pegar `supabase/migrations/0001_schema.sql` › Run. (O desde tu PC: `DATABASE_URL=... node scripts/migrate.mjs`.)
4. Seed de tus datos: `SEED_PHONES="51<tu celular>,51<celular de Brenda>" DATABASE_URL=... pnpm --filter @lucabot/core seed`.

## 3. Servidor del bot en Render (Claude crea, Brandon pega claves)
1. New › **Blueprint** › repo `lucabot` › Render lee `render.yaml` y crea el servicio `lucabot-api`.
2. Environment › pegar:
   - `DATABASE_URL` (paso 2.2)
   - `GEMINI_API_KEY` (aistudio.google.com/apikey › clave "LucaBot beta (Render)" › Copiar)
   - `SESSION_SECRET` (cualquier frase larga)
   - `WEB_URL` (la URL de Vercel del paso 4)
   - WhatsApp, según el camino:
     - Twilio sandbox: `WA_TRANSPORT=twilio`, `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_WHATSAPP_FROM=whatsapp:+14155238886`
     - Meta: `WA_TRANSPORT=meta`, `WA_PHONE_NUMBER_ID`, `WA_ACCESS_TOKEN`, `WA_VERIFY_TOKEN`, `WA_APP_SECRET`
3. Deploy. Health: `https://lucabot-api.onrender.com/health` debe responder `{"ok":true}`.

## 4. Web en Vercel (Claude)
1. Add New › Project › repo `lucabot` › Root Directory `apps/web` › Framework Next.js.
2. Environment: `NEXT_PUBLIC_API_URL=https://lucabot-api.onrender.com`.
3. Deploy → URL tipo `lucabot-web.vercel.app`. Ponerla en `WEB_URL` de Render (paso 3.2) y redeploy.

## 5. Conectar WhatsApp
### Camino A · Twilio sandbox (10 min, para empezar hoy)
1. Twilio Console › Messaging › Try it out › Send a WhatsApp message: anota el número del sandbox y la palabra `join xxxx-xxxx`.
2. Desde tu celular y el de Brenda, mandar por WhatsApp a ese número: `join xxxx-xxxx`.
3. Sandbox settings › "When a message comes in": `https://lucabot-api.onrender.com/webhook/twilio` (POST). Guardar.
4. Account Info › copiar Account SID y Auth Token a Render (paso 3.2).
5. Escribir "hola" a LucaBot. Debe responder el menú.

### Camino B · Meta Cloud API (45 min, el definitivo)
1. Cuenta de Facebook de LucaBot (con el Gmail de LucaBot) › developers.facebook.com › My Apps › Create App › tipo Business › nombre "LucaBot".
2. Add product › WhatsApp › API Setup: ahí están `Phone number ID` (número de prueba) y el `Temporary access token` (dura 24 h; luego se crea un token permanente con un System User en Business Settings).
3. "To" › Manage phone number list › agregar tu celular y el de Brenda (llega un código a cada uno).
4. Configuration › Webhook: URL `https://lucabot-api.onrender.com/webhook/whatsapp`, Verify token = el valor de `WA_VERIFY_TOKEN` en Render › Verify and save › suscribir el campo `messages`.
5. App Settings › Basic › App Secret → `WA_APP_SECRET` en Render.
6. Escribir "hola" al número de prueba desde tu celular.

## 6. Primer uso
- "café 12 con yape" → registra y responde con el impacto del día.
- "/saldo", "/dia", "/mes" → resúmenes.
- "/web" → enlace de acceso a la web (30 días de sesión).
- Foto de un voucher → lo lee y pide confirmar.

## 7. Después
- Historial: exportar el chat del WhatsApp actual (Más › Exportar chat, con archivos) y los movimientos del banco (CSV o PDF); se importan con el módulo de importación (siguiente ronda).
- Pasar de Render gratis a Starter cuando moleste la espera de 30 s del primer mensaje.

## Estado del despliegue (26/12/2026)
- Meta app "Lucabot" ID 2092284148843308 · número de prueba +1 555 659 5265 · Phone Number ID 1513550915175944 · WABA 2347715862464498 · destinatarios verificados: Brandon y Brenda.
- WA_VERIFY_TOKEN (Render y webhook de Meta): 84963128c8401af1476218fddb83644e
- Render: Blueprint "lucabot" → servicio lucabot-api. Pendiente que Brandon pegue DATABASE_URL, GEMINI_API_KEY, WA_ACCESS_TOKEN, WA_APP_SECRET (hoy tienen "-").
- 26/12 10:10: Render lucabot-api desplegado OK (health 200 con Supabase). Web: https://lucabot-web.vercel.app. Webhook Meta verificado y suscrito (messages). Usuarios reales creados en Supabase (Brandon 51946101031, Brenda 51902314198) con onboarding pendiente.
- PENDIENTE: WA_ACCESS_TOKEN es temporal (24 h). Crear token permanente con usuario del sistema en business.facebook.com › Configuración › Usuarios del sistema, y reemplazarlo en Render.
- 26/12 10:20: PRIMER MENSAJE REAL OK. Hizo falta suscribir la WABA a la app (POST /{WABA_ID}/subscribed_apps desde el Explorador de la API Graph); el panel de Meta no lo hizo solo. Lección: en el seed de usuarios reales, no dejar pending onboarding en paso 'nombre' (el primer "hola" se toma como nombre); nombre corregido a mano en SQL.

### Identidad por BSUID (27 dic 2026)
- Usuarios con **nombre de usuario de WhatsApp** llegan sin `from`: solo `from_user_id` (BSUID, ej. `PE.1653657059841050`). El bot usa el BSUID como dirección (`wa_messages.phone`) y responde con `recipient` en vez de `to`.
- `users.wa_user_id` guarda el BSUID. Se enlaza solo cuando llega un mensaje con número y BSUID del mismo usuario; si el usuario solo manda BSUID (como Brenda), el enlace es manual: `update users set wa_user_id = 'PE.…' where phone = '519…'`.
- Lección: un webhook que lanza excepción devolvía 500 y Meta lo reintentaba cada pocos segundos; ahora el parser nunca tira y se registra el cuerpo inesperado.
