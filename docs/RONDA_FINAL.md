# Ronda final · guía para los módulos en paralelo

LucaBot: coach de finanzas personales por WhatsApp (Perú, soles) con web complementaria. Beta privada en producción
(Render + Vercel + Supabase + Meta Cloud API). Dos usuarios reales la usan HOY: nada de lo que ya funciona puede romperse.

## Lo que ya existe (no reconstruir)
- `packages/core`: tipos, acceso a Postgres (`db/*.ts`), cálculo del mes (`services/summary.ts`, `calc.ts`), dinero (`money.ts`), fechas (`dates.ts`).
- `apps/api` (Fastify 5 + zod): bot de WhatsApp (`src/bot/*`), rutas JSON (`src/routes/api.ts`, `onboarding.ts`), webhook Meta/Twilio, simulador `/sim`.
- `apps/web` (Next.js 15 App Router, React 19, CSS propio en `app/globals.css`, SIN Tailwind en componentes): Home, Transacciones, Flujo, Presupuestos, Más (Compromisos, Cuentas, Metas vacío, Configuración), Bienvenida (`/bienvenida`), login por enlace (`/entrar/<token>`).
- Tablas: users, accounts, categories (árbol padre/hija, globales user_id null + propias), transactions, budgets, commitments(+payments), goals, wa_messages, pending_actions, login_tokens, sessions, rules, invites. Ver `supabase/migrations/0001..0005`.
- Diseño de referencia: `docs/preview_v39_referencia.html` (prototipo aprobado por el dueño). Las funciones JS dentro (`home`, `metas`, `calendario`, `prestamos`, `tarjetas`, `reportes`, `patrimonio`, `asesor`, `gami`, `notif`, `config`, `compart`, `diag`, `onboarding`) describen cada pantalla. Busca tu pantalla con grep y reprodúcela con los componentes y clases de la web actual (`.card`, `.row`, `.chips`, `.btn`, `.lbl`, `.kpi`, `.bar`, `Sheet`, `PageTitle`, `useQuery`).
- Identidad visual: teal `#1AAB8A`, morado `#5B4B9E`; variables CSS ya definidas en globals.css. Español peruano, tuteo, directo, sin anglicismos. Montos con `soles()` / `S()`.

## Reglas de convivencia (varios módulos a la vez)
1. **Migraciones**: cada módulo usa SOLO su rango de números y prefijo: onboarding `0006-0009`, cuentas `0010-0013`, metas `0014-0019`, reportes `0020-0024`, notificaciones `0025-0029`, compartidos `0030-0034`. Todo idempotente (`if not exists`, `on conflict do nothing`). Se aplican solas al arrancar el servidor (`scripts/migrate.mjs`).
2. **Rutas API**: tu módulo vive en `apps/api/src/modules/<modulo>.ts` (`export async function register(app)`), prefijo `/api/<modulo>/...`. Usa `currentUser(req)` y `parse(schema, data)` como en `routes/api.ts`. No toques `routes/api.ts` salvo para un cambio mínimo imprescindible (dilo en tu informe).
3. **Bot**: tu módulo vive en `apps/api/src/bot/modules/<modulo>.ts` (`BotModule`: `handleText`, `handleButton`, `menuLines`). Ids de botón/lista con prefijo `<modulo>:`. Límites de WhatsApp: 3 botones (título ≤20), listas ≤10 filas (título ≤24, descripción ≤72), cuerpo ≤1024.
4. **Web**: tus pantallas bajo `apps/web/app/<modulo>/...`; tu entrada en el menú Más en `apps/web/lib/modules/<modulo>.ts`; tus llamadas al API en `apps/web/lib/api.<modulo>.ts` (no edites `lib/api.ts` salvo un import). Shell y nav inferior no se tocan.
5. **core**: puedes agregar archivos nuevos en `packages/core/src/db/<modulo>.ts` y `services/<modulo>.ts` y exportarlos en `db/index.ts` / `index.ts` (una línea). Evita cambiar firmas existentes.
6. **Tests**: vitest en `apps/api/test/<modulo>.test.ts`. Base de pruebas: crea la tuya para no chocar: `createdb -h localhost -p 5433 -U postgres lucabot_test_<modulo>` y corre con `DATABASE_URL_TEST=postgres://postgres@localhost:5433/lucabot_test_<modulo> npx vitest run`. Si Postgres local está caído: `rm -f /home/claude/pgdata/postmaster.pid; su postgres -c "/usr/lib/postgresql/16/bin/pg_ctl -D /home/claude/pgdata -l /home/claude/pgdata/log start -o '-p 5433 -k /tmp'"`. Aplica migraciones a tu BD con `DATABASE_URL=... node scripts/migrate.mjs` (y las de la BD base: ejecuta primero `psql ... -f` de 0001 a 0005 si está vacía).
7. **Build**: `pnpm -r build` debe pasar sin errores de TypeScript. `pnpm --filter @lucabot/web build` también.
8. **Commits**: en tu rama, mensajes en español. No hagas push ni merge; el integrador mezcla.
9. **Datos sensibles**: nunca logos de bancos (marcas): usa inicial + color. Nunca claves en el código.
10. Español en todo (UI, mensajes del bot, comentarios).

## Orden del menú Más (campo `order`)
10 Metas · 20 Calendario · 30 Préstamos · 40 Tarjetas · 50 Patrimonio · 60 Reportes · 70 Asesor IA · 80 Gamificación · 90 Compartidos · 100 Notificaciones · 110 Categorías · 120 Configuración · 130 Importar · 140 Mi plan

## Informe final de cada módulo (en el mensaje de cierre)
- Qué quedó hecho (pantallas, rutas, comandos del bot), con rutas de archivo.
- Migraciones agregadas.
- Decisiones de diseño tomadas sin el dueño (para que las revise).
- Qué falta o quedó parcial, y por qué.
- Cómo probarlo a mano en 5 pasos.
