# Contrato API (web ↔ api) · v0.1

Base: `API_URL` (local `http://localhost:4000`). Todas las respuestas JSON. Montos en **centavos** (`_cents`) salvo que se indique; la web formatea `S/. 1,234.50`.

## Autenticación

- `GET /auth/link/:token` → canjea un enlace de un solo uso (viene por WhatsApp con `/web`). Respuesta `{ session: string, user: User }`. El token vence a los 15 minutos y se usa una sola vez.
- Después, cada llamada lleva `Authorization: Bearer <session>`. Sesión de 30 días.
- `GET /auth/me` → `User`. 401 si la sesión no vale.
- `POST /auth/logout`.
- **Modo desarrollo** (`NODE_ENV !== 'production'` y `DEV_LOGIN=1`): `POST /auth/dev { phone }` abre sesión sin enlace, para probar la web sin WhatsApp.

```ts
type User = { id: string; name: string; phone: string; currency: 'PEN'; timezone: string; income_variable: boolean; plan: 'free'|'pro'|'ultra' }
```

## Home

`GET /api/home` →
```ts
{
  user: User,
  greeting: { text: string; period: 'manana'|'tarde'|'noche' },        // "Buenas noches, Brandon"
  month: {
    label: string;                 // "abril"
    day: number; days_in_month: number; days_left: number;             // días que faltan incluye hoy
    libre_cents: number;           // Libre para gastar hasta fin de mes
    libre_per_day_cents: number;
    libre_month_start_cents: number;   // Libre al inicio del mes (para el anillo "del Libre ya usado")
    libre_used_pct: number;        // 0..100
    income_cents: number; expense_cents: number;                        // Ingresos / Gastos de este mes
    budget_total_cents: number; budget_used_cents: number; budget_pct: number;
    status: { color: 'verde'|'amarillo'|'rojo'; title: string; detail: string };   // "Vas ganando el mes" + "150 bajo presupuesto · a este ritmo ahorras 320"
    curve: { day: number; libre_cents: number }[];                      // curva del Libre que te queda, día 1..hoy
    curve_forecast: { day: number; libre_cents: number }[];             // punteado hoy..fin de mes
    red_days: number[];            // días que se pasaron de la meta diaria
  },
  today: {
    spent_cents: number; goal_cents: number; pct: number; color: 'verde'|'amarillo'|'rojo'; left_cents: number;
    streak_days: number;           // días seguidos en verde
    week: { weekday: 'L'|'M'|'X'|'J'|'V'|'S'|'D'; color: 'verde'|'amarillo'|'rojo'|null; is_today: boolean }[]
  },
  pending: { por_confirmar: number; por_clasificar: number; total: number; card_payment?: { name: string; due_in_days: number; amount_cents: number } },
  money: { disponible_cents: number; ahorrado_cents: number; total_cents: number },
  commitments: { id: string; name: string; emoji: string; amount_cents: number; due_date: string; paid: boolean }[],   // próximos del mes, máx 3 + total
  commitments_total: number
}
```

## Transacciones

`GET /api/transactions?period=hoy|7dias|mes|anio|custom&from=&to=&type=todo|gasto|ingreso|transferencia&account=<id>&status=&q=&limit=&cursor=` →
```ts
{ items: Tx[], total_cents: number, count: number, next_cursor?: string }
type Tx = { id; type; amount_cents; currency; amount_home_cents; account: {id,name,bank,type}|null; to_account: ...|null;
            category: {id,name,emoji,parent_name?}|null; merchant; note; occurred_at; status; source; person_tag;
            installment?: { n: number; total: number } }
```
- `POST /api/transactions` body `{ type, amount_cents, currency?, account_id?, to_account_id?, category_id?, merchant?, note?, occurred_at?, status? }` → `Tx`.
- `PATCH /api/transactions/:id` mismos campos opcionales; `status:'confirmada'` confirma. → `Tx`.
- `DELETE /api/transactions/:id`.
- `POST /api/transactions/confirm-all { status: 'por_confirmar' }` confirma todas las pendientes de ese estado.

## Catálogos

- `GET /api/accounts` → `{ items: Account[] }` con `balance_cents` calculado. `POST`, `PATCH /:id`.
- `GET /api/categories?kind=gasto|ingreso` → árbol `{ items: Category[] }` (base + del usuario).
- `GET /api/commitments` · `POST` · `PATCH /:id` · `POST /:id/pay { transaction_id? }`.
- `GET /api/goals` · `POST` · `PATCH /:id`.

## Flujo de caja

`GET /api/flow?period=hoy|7dias|mes|anio&ref=YYYY-MM-DD&account=` →
```ts
{
  period, label: string, prev_label: string,
  totals: { income_cents; expense_cents; saving_cents; budget_cents },
  series: { label: string; income_cents; expense_cents; saving_cents; budget_cents; is_today?: boolean }[],   // por día (hoy/7días/mes) o por mes (año)
  libre_curve?: { day: number; libre_cents: number; forecast: boolean }[],   // solo mes
  by_category: { category: {id,name,emoji}; amount_cents; pct: number; budget_cents?: number }[],
  by_account: { account: {id,name,bank}; amount_cents; pct: number }[],
  rule_503020?: { necesidad_pct: number; gusto_pct: number; ahorro_pct: number },
  hormiga: { amount_cents: number; count: number },
  status: { color; title; detail }
}
```

## Presupuestos

`GET /api/budgets?month=YYYY-MM` → `{ month, total_cents, used_cents, pct, items: { category; limit_cents; used_cents; pct; color; message }[] }`
`PUT /api/budgets { month, category_id, limit_cents }` (month `'base'` = tope base).

## Semáforo (lo usa el API internamente y lo expone para pruebas)

`color(pct, income_variable)`: verde < 70, amarillo 70–89, rojo ≥ 90; variable: 60 / 80.

## Webhook de WhatsApp (Meta Cloud API)

- `GET /webhook/whatsapp?hub.mode=subscribe&hub.verify_token=...&hub.challenge=...` → devuelve el challenge si el token coincide con `WA_VERIFY_TOKEN`.
- `POST /webhook/whatsapp` recibe el JSON de Meta. Responde 200 de inmediato y procesa en segundo plano.
- Salida por `WA_TRANSPORT=meta|fake`. Con `fake`, los mensajes se guardan en `wa_messages` y se ven en `/sim`.

## Simulador (solo desarrollo)

- `GET /sim` página con un chat falso: elige usuario, escribe texto o sube una foto; muestra lo que LucaBot responde, con sus botones.
- `POST /sim/send { phone, text? , image_base64?, button_id? }` → inyecta un webhook de Meta equivalente.
- `GET /sim/messages?phone=` → últimos mensajes in/out.

## Errores

`{ error: { code: string, message: string } }` con 400/401/404/409/500. Mensajes en español.

## PEDIDO WEB: lo que la web necesita y el contrato no precisa

Escrito por el frontend (apps/web). Mientras no exista en el API, la web usa estos campos solo en modo demo y los trata como opcionales (si no vienen, oculta el bloque).

1. **`GET /api/home` · `gamification?`** (opcional): `{ level_name: string; points: number; streak_days: number; record_days: number; level_pct: number }`. La franja del Home muestra racha y nivel; si falta, solo saludo y fecha.
2. **`GET /api/flow` · `income_by_type?`**: `{ name; emoji; amount_cents }[]` para el bloque "Ingresos por tipo" (el contrato solo trae `totals.income_cents`).
3. **`GET /api/flow` · `day_timeline?`** (solo `period=hoy`): `{ time: "8:12"; label; emoji; amount_cents }[]` para la línea de tiempo del día. Alternativa: la web lo arma desde `/api/transactions?period=hoy`.
4. **Forma de `Account`** (no está en el contrato). La web asume: `{ id; name; bank; type: 'efectivo'|'billetera'|'debito'|'credito'|'ahorro'|'inversion'; purpose: 'gastar'|'guardar'; emoji; balance_cents; currency }`. `purpose` separa Disponible de Ahorrado; las de `type='credito'` se muestran como deuda y no suman al Total.
5. **Forma de `Category`**: `{ id; name; emoji; kind: 'gasto'|'ingreso'; is_fixed; parent_id; children? }`. La web agrupa Presupuestos en "Variables" y "Fijos" con `is_fixed`.
6. **Forma de `Goal`**: `{ id; name; emoji; target_cents; saved_cents; monthly_cents; next_date; priority }`.
7. **`GET /api/commitments`**: misma forma que `home.commitments` (`id, name, emoji, amount_cents, due_date, paid`), incluyendo los ya pagados del mes. `POST /api/commitments/:id/pay` sin `transaction_id` debe crear el gasto correspondiente y responder el `Commitment` actualizado.
8. **`GET /api/budgets` · `items[].category.is_fixed?`** y `message` para fijos: "Pagado ✓" cuando ya se pagó, "Pendiente" cuando aún no (la web lo muestra tal cual).
9. **`GET /api/transactions` con `status=por_confirmar`**: devolver las pendientes sin filtrar por periodo (son pocas y la web las muestra arriba de cualquier lista). Las `por_confirmar` no deben entrar en las listas normales ni en `total_cents`; las `por_clasificar` sí (ya cuentan en el Libre).
10. **Navegación de periodo** (‹ ›): la web manda `period=custom&from&to` en Transacciones y `ref=YYYY-MM-DD` (último día del periodo) en Flow. Confirmar que `ref` se interpreta como "un día dentro del periodo".
11. **Errores de `GET /auth/link/:token`**: basta con 404/410 y `{ error: { code: 'enlace_vencido' | 'enlace_usado' } }`; la web muestra la misma pantalla en ambos casos.
12. **`GET /auth/me`**: la web muestra `name`, `phone`, `plan`, `currency`, `timezone` en Más › Configuración; no edita nada (el cambio de nombre va por WhatsApp).

## Notas del backend (v0.1, 26 dic 2026)

Precisiones de implementación sobre el contrato; donde el contrato cambia está marcado con **CAMBIO:** para la web.

- `GET /api/transactions`: `total_cents` es el neto de lo filtrado (ingresos − gastos; las transferencias no suman). `count` es el total de filas que cumplen el filtro, sin paginar. Filtros extra aceptados: `period=todo`, `category=<id>` (incluye hijas). `type=todo` equivale a no filtrar.
- `POST /api/transactions`: un gasto sin `category_id` nace `por_clasificar`; al asignarle categoría por `PATCH` pasa a `confirmada` salvo que mandes `status`. Las transferencias exigen `to_account_id`. Respuesta `201`.
- `POST /api/transactions/confirm-all` acepta `status: 'por_confirmar' | 'por_clasificar'` y devuelve `{ ok, confirmed }`.
- **CAMBIO:** `GET /api/commitments` devuelve `{ items: CommitmentView[] }` donde cada item es una *ocurrencia* (todas las del mes en curso, pagadas y pendientes, más las que vencen en los próximos 30 días) con `next_due` (YYYY-MM-DD), `paid`, `category`, `account` y los campos de la tabla. Un mismo compromiso puede aparecer dos veces (diciembre y enero): la web usa `id + next_due` como clave. Un compromiso con `amount_cents = 0` y `account_id` de una tarjeta de crédito es el "pago de tarjeta": su monto es la deuda actual de esa tarjeta.
- **CAMBIO:** `POST /api/commitments/:id/pay { transaction_id?, period?, amount_cents? }`: si no mandas `transaction_id` el API crea el movimiento (gasto con la categoría y cuenta del compromiso; si es pago de tarjeta, transferencia débito → tarjeta). `period` acepta la fecha de la ocurrencia (`next_due`) y se normaliza al periodo del compromiso. Devuelve `{ ok, transaction_id, period }`.
- `GET /api/home`: `pending.card_payment` sale de las tarjetas de crédito con deuda y `credit_pay_day`. `money.disponible_cents` suma las cuentas "para gastar" **sin** las de crédito (la deuda de tarjeta no es plata disponible; se cubre con el compromiso de pago). `month.libre_month_start_cents = libre_cents + gasto variable del mes`, y `curve_forecast` baja al ritmo real de gasto variable (promedio por día del mes), empalmando en hoy.
- `month.status`: verde si el gasto del mes ≤ tope prorrateado a hoy, amarillo hasta +15 %, rojo pasado eso. `detail` = "150 bajo presupuesto · a este ritmo ahorras 320" (forecast lineal; el ahorro se calcula contra los ingresos del mes o, si aún no hay, contra `users.monthly_income_cents`).
- `GET /api/flow`: `series[].budget_cents` es el tope diario (tope del mes ÷ días) o el tope mensual en `anio`; `by_category` agrupa por categoría de primer nivel; `rule_503020.ahorro_pct` suma transferencias a cuentas "para guardar" + categorías de naturaleza ahorro; `hormiga` = gastos variables < S/. 15.
- `GET /api/budgets`: los topes se leen por categoría de primer nivel (el gasto de las hijas suma al padre). `items[].message` = "Te quedan S/. X" o "Te pasaste por S/. X".
- Errores de validación: `{ error: { code: 'validation', message } }` con 400. Enlace vencido: 401 `link_invalid`.
- Extras de desarrollo: `GET /sim/users` lista los usuarios para el selector del simulador. `POST /sim/send` acepta además `audio: true` y `name` (nombre de perfil para el onboarding).
- Webhook alternativo `POST /webhook/twilio` (form-urlencoded, TwiML vacío) para el Sandbox de Twilio; con `WA_TRANSPORT=twilio` los botones se emulan como texto numerado y el bot acepta "1", "2", "3" o el título.
- Acceso de números nuevos por `ACCESS_MODE` (cerrado | invitacion | abierto); tabla `invites` en la migración 0002. El onboarding por WhatsApp guarda su estado en `pending_actions` (kind `onboarding`).
- Migración 0002: `transactions.amount_cents` acepta 0 solo cuando `status = 'por_confirmar'` (mensajes no entendidos y fotos sin leer se guardan ahí con `note` = texto). La web debe tolerar `amount_cents = 0` en *Por confirmar*.

## Integración web ↔ api (v0.1, 26 dic 2026, QA de punta a punta)

Resultado de levantar la web en modo real contra el API con el seed. Lo que la web pidió en PEDIDO WEB quedó así:

| # | Pedido | Cómo quedó |
|---|---|---|
| 1 | `home.gamification` | No se agrega. La franja muestra solo saludo y fecha. |
| 2 | `flow.income_by_type` | **Agregado**: `{ id, name, emoji, amount_cents }[]` por categoría de ingreso, de mayor a menor. |
| 3 | `flow.day_timeline` | **Agregado** solo con `period=hoy`: `{ time: "8:12", label, emoji, amount_cents }[]` (gastos del día en hora local del usuario, en orden). |
| 4 | Forma de `Account` | El API devuelve los campos de la tabla **más** `purpose` (= `kind`) y `emoji` (por tipo: 💵 📱 💳 🏦 📈); `bank` nunca es `null` (cadena vacía). `POST/PATCH /api/accounts` aceptan `purpose` como alias de `kind`. |
| 5 | Forma de `Category` | Ya coincidía (`kind`, `is_fixed`, `parent_id`, `children`). |
| 6 | Forma de `Goal` | Se agrega `next_date`: día 1 del mes siguiente si hay `monthly_cents` y la meta no está completa; si no, `deadline`. |
| 7 | `GET /api/commitments` | Se mantiene el CAMBIO (`next_due`); la web lo traduce a `due_date`. Ahora incluye los ya pagados del mes. `pay` sin `transaction_id` crea el gasto. |
| 8 | `budgets.items[].category.is_fixed` y mensaje | **Agregado**. Fijos: `"Pagado ✓"` (gasto ≥ tope), `"Pagado X de Y"` (parcial) o `"Pendiente"`; su `color` es verde salvo que se pase del tope. |
| 9 | `status=por_confirmar` sin periodo | **Hecho**: con `status=por_confirmar` se ignora el periodo. Sin `status`, las *por confirmar* no entran en `items`, `count` ni `total_cents`; las *por clasificar* sí entran (y cuentan en el Libre, en el flujo y en los saldos de cuentas). |
| 10 | `ref` en Flow | Confirmado: `ref` es un día dentro del periodo. |
| 11 | Errores de `/auth/link` | El API responde 401 `link_invalid`; la web muestra la misma pantalla para cualquier error. |
| 12 | `/auth/me` | Sin cambios. |

Otros ajustes encontrados en la prueba:

- `occurred_at` en `POST/PATCH /api/transactions` acepta hora local sin zona (`"2026-04-15T13:05:00"`) y la interpreta en la zona del usuario; con `Z` u offset se respeta.
- `POST /api/transactions/confirm-all` no toca las *por confirmar* con `amount_cents = 0` (mensajes no entendidos): esas se confirman una por una con `PATCH` dándoles monto.
- `home.pending.card_payment.name` es el nombre de la tarjeta (sin "Pago": la web ya lo antepone).
- `flow.totals.saving_cents` y `series[].saving_cents` son las transferencias a cuentas "para guardar" del periodo (no `ingresos − gastos`), que es lo que la web rotula como "Ahorro".
- `source` de un movimiento toma los valores reales del núcleo: `whatsapp_texto | whatsapp_foto | whatsapp_audio | web | importado | correo`.
- Fastify rechaza `Content-Type: application/json` con cuerpo vacío; el proxy de la web (`/api/proxy/*`) solo reenvía el tipo cuando hay cuerpo (importa para `DELETE`).


## Revisión de reglas v0.1.1 (26 dic 2026)

Correcciones del backend tras la auditoría; donde cambia la forma está marcado con **CAMBIO:**.

- **CAMBIO:** `GET /api/home` agrega `month.libre_used_color` (semáforo del anillo según `income_variable`: 70/90 o 60/80) y `month.income_total_cents`. `month.income_cents` es el **ingreso real**: excluye *Préstamo recuperado* y *Deuda contraída*, que sí entran en `income_total_cents`. Lo mismo en `GET /api/flow` (`totals.income_cents` real, `totals.income_total_cents` total); el estado del mes, "ahorras" y 50/30/20 usan el real.
- `today.goal_cents`, `today.left_cents` y `month.libre_per_day_cents` vienen redondeados hacia abajo a soles enteros (múltiplos de 100); el color de Hoy se calcula con el porcentaje exacto.
- `home.commitments`: primero los pendientes del mes por fecha, luego los pagados.
- `budgets.items[].message` usa el formato de dinero (`Te quedan S/. 1,234.50`, nunca `1,234.5`).
- Aislamiento: `to_account_id` en `POST/PATCH /api/transactions` se valida contra el usuario (400 `La cuenta de destino no existe`); `account_id`/`category_id` también en `POST/PATCH` de compromisos y metas. El saldo de una cuenta solo suma movimientos del mismo usuario.
- Seguridad: tokens de enlace y sesiones se guardan como sha256 (el enlace sigue yendo en claro al usuario; sesiones anteriores a este cambio dejan de valer). `/health` solo devuelve `{ ok, version }`. En producción con `WA_TRANSPORT=meta` se exige `WA_APP_SECRET` y un `WA_VERIFY_TOKEN` distinto del default; CORS solo acepta `WEB_URL`.
- Dólares: `FX_USD_PEN` (default 3.75). Un gasto en USD se guarda con `currency='USD'`, `fx_rate` y `amount_home_cents` en soles; la web ya muestra `amount_home_cents`.
- Migración 0003: subcategoría base `Servicios › Recargas` (id `…0141`, `is_fixed=false`). `is_fixed` ahora es el de la propia categoría (una hija puede ser variable bajo un padre fijo).
- Bot: ítems sin monto se preguntan aparte y los demás se registran; pagos a personas ("yapeé 20 a mi mamá") se proponen como gasto (Regalos/Otros) con [✅ Sí] [Era transferencia] [Cancelar]; duplicados también en lotes; "2 polos a 30" pregunta si es el total; "pagué el alquiler" propone el monto del compromiso pendiente y lo marca pagado; un gasto que calza con un compromiso pendiente (categoría o nombre y monto ±5 %) lo marca pagado solo; audio y texto no entendido se guardan *Por confirmar* con monto 0; `occurred_at` toma la hora real del mensaje si es del día en curso.
- `ACCESS_MODE` documentado: `cerrado` | `abierto` (el modo por invitación queda en el código, sin soporte documentado).

## Ronda 2 · v0.2.0 (26/12/2026)
- Onboarding completo (bot/onboarding.ts): nombre → ingreso fijo/variable → monto mensual (opcional) → cuentas por lista desplegable (varias, "Listo") → saldo de cada cuenta (opcional) → pagos fijos ("alquiler 1400 el 21, netflix 45 el 5") → resumen con Libre para gastar.
- Regla "la última respuesta manda": un botón de un paso anterior (Fijo/Varía, una cuenta) actualiza el dato y repregunta el paso actual; botones repetidos no duplican; botones viejos (ob:*) responden "Ese paso ya quedó".
- Usuario pre-registrado (modo cerrado) sin cuentas: su primer mensaje dispara el saludo y el onboarding desde "ingreso" (no se toma el "hola" como nombre).
- Comandos nuevos: /ingreso [fijo|variable] [monto], /cuentas (lista + agregar), "saldo yape 350" / "tengo 80 en efectivo" (ajusta la apertura para que el saldo de hoy sea ese), /novedades.
- Web: Más › Cuentas permite corregir el saldo de hoy (toca la cuenta) y agregar cuentas; GET /api/accounts/:id devuelve la apertura.
- Pendiente: día de pago del ingreso; pantalla web de bienvenida (registro desde el celular).

## Ronda 3 · v0.3.0 (26/12/2026) · Bienvenida web
- Migración 0004: users.email, email_verified_at, pay_day, onboarded_at.
- Bot: a un usuario nuevo (o pre-registrado sin cuentas) le manda el enlace `WEB_URL/entrar/<token 24 h>?next=/bienvenida` y el botón "Por aquí" (chat). Estado 'inicio' del onboarding; un nombre escrito directo también arranca el chat. `WEB_ONBOARDING=0` desactiva el enlace (pruebas).
- `GET /api/onboarding` → { user, pending, accounts, catalog } · `POST /api/onboarding` { name, income_variable, monthly_income_cents?, pay_day?, accounts[{key|name,type,balance_cents}], commitments[{name,amount_cents,due_day}], email? } → crea/ajusta cuentas, pagos fijos, cierra el onboarding por chat, marca onboarded_at y manda el resumen por WhatsApp. Devuelve { summary }.
- Web `/bienvenida` (sin barra de navegación): Hola → Tú → Cuentas (catálogo + agregar otra) → Saldos → Ingreso (monto, variable, día de pago) → Pagos fijos → Correo opcional (sin confirmar aún) → Listo con Libre para gastar. `/entrar/:token?next=` respeta rutas internas.
- Pendiente: confirmación del correo por código (requiere servicio de envío), cambiar correo desde Configuración.

## Ronda 3.1 · v0.3.1 (27 dic 2026)
- Bot: `setcat:<tx>:<cat>` abre la lista de subcategorías si la categoría tiene hijas; `setcat:<tx>:<cat>:g` aplica el padre "en general". `catp:<tx>:<página>` pagina la lista de categorías de 9 en 9 (límite de WhatsApp: 10 filas).
- Bot: un gasto que queda Por clasificar responde con la lista de categorías en el mismo mensaje (sin el botón intermedio).
- Bot: texto que es solo una categoría ("antojos", "era comida") dentro de las 6 h siguientes a un gasto Por clasificar lo clasifica (`categoryByText`).
- Bot: `cleanMerchant` quita medios de pago del nombre del comercio. `saveUnparsed` ya no crea Por confirmar de S/ 0 cuando el texto no tiene números.
- Bot: `hoyLine` sin presupuesto (meta diaria 0) no muestra semáforo.
- Gemini: 25 s para imágenes, 15 s para texto, `thinkingBudget: 0`, un reintento, log de duración (`gemini: respondió`).
- Web: editor de movimiento muestra subcategorías al elegir un padre y la búsqueda encuentra hijas; la hoja no desborda en el celular; "Confirmar los 0" desaparece cuando no hay montos.
