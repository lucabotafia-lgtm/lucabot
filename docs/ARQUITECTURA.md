# LucaBot · Arquitectura y base técnica

Versión 0.1 · beta privada (Brandon y Brenda) · 26 dic 2026

## 1. Qué se construye primero

La beta hace tres cosas bien y nada más:

1. **Registrar por WhatsApp**: texto ("café 12 con yape", "gasté 40 en taxi"), foto de voucher, varios gastos en un mensaje. LucaBot entiende, propone categoría y cuenta, y el usuario confirma con botones. Detecta duplicados.
2. **Responder por WhatsApp**: `/saldo`, `/dia`, `/mes`, `/menu`, `/web`, correcciones ("no, eran 30", "era de ayer", "deshacer", "cambia el uber a 20").
3. **Web**: Home (Libre para gastar, Hoy, Pendientes, Tu plata hoy, Compromisos), Transacciones (lista, filtros, corregir), Flujo de caja (Hoy · 7 días · Mes), Presupuestos. Acceso sin contraseña: se pide `/web` por WhatsApp y llega un enlace.

Lo demás del Preview (Metas, Préstamos, Tarjetas, Reportes, Gamificación, Asesor IA, Compartidos) entra por rondas sobre esta base.

## 2. Piezas: beta hoy vs producción con usuarios

| Pieza | Beta (tú y Brenda) | Producción (usuarios) | Cambia |
|---|---|---|---|
| WhatsApp | **Meta Cloud API** con el número de prueba de Meta (gratis, hasta 5 celulares) | **Meta Cloud API** con número propio de LucaBot, cuenta de WhatsApp Business verificada y plantillas aprobadas para los avisos (cierre del día, pagos). Costo: Meta cobra por conversación iniciada por LucaBot; las que inicia el usuario son gratis en ventana de 24 h | Solo el número y la verificación. El código no cambia. Twilio no se usa: es Meta por debajo más una comisión |
| Entender texto y fotos | **Gemini 2.5 Flash** (Google AI Studio, cuota gratis) | **Gemini 2.5 Flash** con facturación activa; Flash-Lite para lo trivial | Solo la facturación |
| Base de datos y acceso | **Supabase** plan gratis (Postgres + Storage para fotos) | **Supabase Pro** (US$ 25/mes) con respaldos diarios y punto de restauración | Solo el plan |
| Servidor del bot y API | **Render** (plan gratis se duerme a los 15 min; para la beta vale, el primer mensaje demora 30 s) | **Render Starter** (US$ 7/mes, siempre despierto) o Railway. Dos instancias cuando pase de ~2,000 usuarios | Solo el plan |
| Web | **Vercel** Hobby (gratis) | **Vercel Pro** (US$ 20/mes) cuando haya tráfico; dominio lucabot.pe | Dominio y plan |
| Código | **GitHub** lucabotafia-lgtm, repo privado `lucabot` | Igual, con ramas protegidas y despliegue automático desde `main` | Nada |
| Fotos de vouchers | Supabase Storage | Igual, con borrado a los 90 días | Política de borrado |
| Errores y avisos de caída | Logs de Render | **Sentry** (gratis hasta 5k errores) + UptimeRobot | Se agrega |
| Cobros de planes Pro/Ultra | No hay | **Culqi** o **Mercado Pago** (Perú, tarjetas y Yape) · suscripciones mensuales | Se agrega |
| Correo (enlaces, recibos) | No hay (todo va por WhatsApp) | **Resend** (gratis 3k correos/mes) | Se agrega |
| Analítica de uso | No hay | **PostHog** (gratis 1M eventos) | Se agrega |
| Lo que se apaga | Firebase (proyecto lucabot-4d000), Twilio, ngrok, OpenAI | | Quedan dormidos, no se borran |

Regla: lo que está en la columna Beta es lo mismo que en Producción salvo el plan de pago. No se reescribe nada para crecer; se suben planes y se agregan las filas marcadas "Se agrega".

## 3. Cómo está armado el código

```
lucabot/
  apps/api      Node 22 + TypeScript + Fastify. Webhook de WhatsApp, lógica del coach, API JSON para la web, simulador /sim
  apps/web      Next.js 15 (App Router) + Tailwind. Home, Transacciones, Flujo, Presupuestos
  packages/core Dominio compartido: cálculos (Libre para gastar, Hoy, semáforo), tipos, acceso a datos (pg)
  supabase/migrations  SQL del esquema (se aplica igual en Supabase y en Postgres local)
  docs          Este archivo, API.md (contrato), DESPLIEGUE.md (pasos)
```

- Un solo Postgres (Supabase). El API escribe y lee; la web lee a través del API (nunca va directo a la base).
- El bot y el API son el mismo proceso: menos cosas que desplegar.
- Sin contraseñas: la identidad es el número de WhatsApp. `/web` manda un enlace de un solo uso que abre sesión 30 días.
- Montos en centavos (enteros). Moneda del usuario PEN; USD y otras se guardan con su tipo de cambio.
- Todo texto que ve el usuario en español, con las mismas palabras del Preview (Libre para gastar, Hoy, Compromisos pendientes, Por confirmar, Por clasificar).

## 4. Reglas de negocio que el código aplica (ya aprobadas en el Tablero)

- Tres tipos de movimiento: Gasto, Ingreso, Transferencia. El pago de tarjeta es Transferencia.
- Disponible = suma de cuentas "para gastar". Ahorrado = cuentas "para guardar". Total = ambas.
- **Libre para gastar del mes** = Disponible − compromisos pendientes del mes (no pagados aún) − aportes a metas planeados y no hechos. Por día = Libre ÷ días que faltan (incluye hoy).
- **Hoy** = gastos variables de hoy (categorías con `is_fixed = false`) contra la **meta diaria** = (presupuesto variable del mes − gastado variable hasta ayer) ÷ días que faltan. Verde hasta 69 %, amarillo 70–89 %, rojo 90 % o más. Si el ingreso es variable: 60 / 80.
- Semáforo por categoría: mismos cortes sobre el tope del mes.
- Cero campos: registrar nunca pide llenar formularios; LucaBot propone y el usuario confirma o corrige con un toque.
- Duplicados: mismo monto, misma cuenta, mismo comercio y menos de 10 minutos de diferencia → se pregunta antes de registrar.
- Lo que LucaBot entendió y no está confirmado vive en Transacciones como "Por confirmar"; lo que ya es gasto sin categoría, "Por clasificar". Nunca se pierde.
- El día cierra a las 23:59:59; el cierre de las 21:00 es la foto "hasta ahora".
