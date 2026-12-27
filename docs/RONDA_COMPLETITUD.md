# Ronda de completitud · guía para los cinco frentes en paralelo

Lee primero `docs/RONDA_FINAL.md` (reglas de convivencia, estilo, límites de WhatsApp) y `docs/AUDITORIA_COMPLETITUD.md` (la matriz de lo que falta, con evidencia archivo:línea y la sección D de inconsistencias). Esta ronda cierra TODO lo marcado 🟡 y ❌ en la auditoría, salvo lo ⏭ (etapa 4, app nativa, pagos reales, comunidad, inversiones como módulo, mascota).

Estado de partida: main en v0.7.3 (seis módulos integrados, 222 tests verdes). Dos usuarios reales usan la beta HOY: nada de lo que funciona puede romperse. Cada frente trabaja en su worktree y rama (`mod2/<frente>` en `/home/claude/wt2/<frente>`), sin push ni merge.

## Rangos de migraciones (idempotentes)
bot `0034-0037` · asistente `0038-0041` · calendario `0042-0046` · home `0047-0050` · reportes `0051-0055`. Última aplicada en main: 0033.

## Bases de prueba
`createdb -h localhost -p 5433 -U postgres lucabot_test_<frente>` y `DATABASE_URL=postgres://postgres@localhost:5433/lucabot_test_<frente> node scripts/migrate.mjs` (aplica 0001 a 0033 y las tuyas). Tests: `DATABASE_URL_TEST=... npx vitest run` en apps/api. Puertos para pruebas manuales: bot 4310/3310, asistente 4320/3320, calendario 4330/3330, home 4340/3340, reportes 4350/3350. Nunca mates procesos ajenos: cierra solo por PID los tuyos.

## Quién es dueño de qué archivo (para no chocar al mezclar)
| Frente | Archivos que puede editar | No toca |
|---|---|---|
| **bot** | `apps/api/src/bot/rules-parser.ts`, `bot/understanding.ts`, `bot/gemini.ts` (prompt), `bot/format.ts`, `bot/index.ts` (dispatch, replyRegistered, corrección del último registro), `bot/modules/*.ts` SOLO en `handleText`/comandos de texto, `apps/api/src/wa/comandos.ts`, `apps/api/test/bot*.test.ts` | pantallas web, `modules/*.ts` de API, core salvo funciones nuevas en `services/bot-*.ts` |
| **asistente** | NUEVOS: `apps/api/src/modules/asistente.ts`, `packages/core/src/services/asistente.ts`, `apps/web/components/Asistente*.tsx`, `apps/web/app/configuracion/asistente/*`, `apps/web/lib/api.asistente.ts`; en `apps/web/components/Shell.tsx` SOLO el Sheet de "Pregúntale" (sustituirlo por el componente nuevo) | `bot/index.ts` (si necesita exponer el entendimiento del bot, lo hace importando funciones ya exportadas o agregando un export en `bot/understanding.ts` de una línea y lo declara) |
| **calendario** | `apps/web/app/calendario/*`, `app/tarjetas/*`, `app/metas/*`, `app/prestamos/*`, `app/mas/page.tsx` (pestaña Compromisos), `apps/api/src/modules/metas.ts`, `packages/core/src/db/commitments.ts`, `db/metas.ts`, `services/metas.ts`, `services/summary.ts` SOLO para compromisos recurrentes y saldo de tarjeta, `apps/api/test/metas*.test.ts`, `bot/modules/metas.ts` SOLO `handleButton` y textos que el frente bot le pida | Home, Flujo, Presupuestos |
| **home** | `apps/web/app/page.tsx`, `app/flujo/*`, `app/presupuestos/*`, `app/transacciones/*` (filtro por tipo, tipo de cambio, foto), `components/NuevoGastoForm.tsx`, `components/TxEditor.tsx`, `components/BankBadge.tsx`, `apps/api/src/services/views.ts`, `routes/api.ts` (mínimo), `packages/core/src/services/presupuesto.ts`, `db/budgets*.ts`, `apps/api/test/api*.test.ts`, `test/home*.test.ts` | Shell, módulos de otros |
| **reportes** | `apps/web/app/reportes/*`, `app/patrimonio/*`, `app/asesor/*`, `app/gamificacion/*`, `app/notificaciones/*`, `apps/api/src/modules/reportes.ts`, `modules/notificaciones*.ts`, `packages/core/src/services/reportes.ts`, `services/asesor.ts`, `db/reportes.ts`, `db/notificaciones.ts`, PDF (`apps/api/src/services/pdf.ts` nuevo + ruta `/api/reportes/pdf` y `/api/transacciones.pdf`), `apps/api/test/reportes*.test.ts`, `test/notificaciones*.test.ts` | Home, Flujo |

`globals.css`: cada frente agrega SOLO al final, dentro de un bloque comentado `/* === <frente> === */`. `packages/core/src/index.ts` y `db/index.ts`: una línea por archivo nuevo.

## Qué construye cada frente (de la auditoría C.2 y de la matriz; busca en AUDITORIA_COMPLETITUD.md la fila con su evidencia)
### bot
1. Prio 1: ninguna frase de configuración o pregunta debe crear un gasto: "cierre del día a las 22", "compromiso alquiler 1400 el 21" (debe crear el compromiso), "netflix subió a 35" (debe editar el compromiso y preguntar ¿Desde cuándo? con 3 botones: Solo este mes / Desde ahora / Todos), "mis gastos menores a 5 soles" (consulta hormiga), "qué pagos vienen", "modo discreto"/"mostrar", "pagué 1000 de la black" (pago parcial con aviso del saldo e interés), "mándame los gastos de abril con la black en pdf" (responde con el enlace al PDF que construye el frente reportes: ruta `/api/transacciones.pdf?...` con sesión; si la ruta no existe aún, responde con el enlace a Transacciones filtrado).
2. Prio 2: `/presupuesto` (topes del mes con 🔴🟡🟢 + 50/30/20), `/inicio` (resumen del Home: libre, hoy, pendientes), `/suscripciones` (R7.4 lado chat), `/registro` → cómo registrar, `/forecast` → cierre estimado del mes.
3. R7.6 completo: "no, eran 30", "era de ayer", "deshacer" sobre el último registro sin nombrarlo, y el bot responde con el efecto en el presupuesto; marcar la transacción con `edited_from_whatsapp` (columna nueva en tu rango, jsonb con {antes, despues, fecha}).
4. Todos los comandos y frases de B.1 y B.2 de la auditoría marcados 🟡/❌ que sean del bot. Actualiza `wa/comandos.ts` y `/menu`.
5. Corrige el bug "Pago de" al pagar tarjeta por chat (sección D).
### asistente
1. A1 completo: `POST /api/asistente` recibe texto (y opcionalmente una imagen base64) y devuelve una de: `{tipo:'navegar', href}`, `{tipo:'tarjeta', titulo, lineas, acciones[]}`, `{tipo:'registro', propuesta, requiere_ok}`, `{tipo:'cambios', items[], requiere_ok}` (R7.7), `{tipo:'texto'}`. Reutiliza el entendimiento del bot (reglas + Gemini) y las consultas (`query` kinds) sin duplicar lógica: expón desde `bot/understanding.ts`/`bot/index.ts` lo mínimo. Dos chips cuando duda. Confirmación antes de modificar según permisos.
2. Web: el Sheet "Pregúntale" del celular y el buscador de la web (en `Shell.tsx`, barra superior) con historial corto de la sesión, respuesta en tarjeta, botones Aprobar/Rechazar/Deshacer (R7.7), "Pasar a Asesor IA" si se alarga (enlace a /asesor con el texto).
3. R7.8 Configuración › Asistente: lista por tipo de acción con Solo | Pregunta (registrar, clasificar: solo; mover plata, topes, metas, borrar, pagos: pregunta), guardada en `users` (columna jsonb en tu rango) y respetada por el asistente web Y por el bot (expón `getAsistentePermisos(db,userId)` en core para que bot lo use; el frente bot lo llama en una línea si existe, si no, lo aplicas tú en `bot/index.ts` en una sola línea y lo declaras). Frase "no me preguntes para registrar gastos, pero sí para mover plata" la atiende el bot con tu función.
4. Dictado: el micrófono del Sheet usa la API de voz del navegador si existe (español); si no, se oculta.
### calendario
1. R7.3 compromisos recurrentes: crear/editar/pausar desde la web (Calendario y Más › Compromisos), con alcance Solo este · Este y los siguientes · Todos (modelo: `commitment_overrides` por periodo en tu rango). Backend en `modules/metas.ts` o nuevo `modules/calendario.ts` (prefijo `/api/calendario`).
2. R7.4 Suscripciones y recurrentes con estimado anual: bloque en Calendario debajo de Próximos pagos (día, mes, año, total anual, pausar). R7.5 selector Mes | Próximos 30 días con los 3 pagos más grandes y si el sueldo del día de pago alcanza.
3. R7.2 Tarjetas: pago Mínimo con interés, tarjeta "Lo que pasa al siguiente ciclo" (saldo, interés TEA de la tarjeta configurable, cuánto será en la fecha de pago); el saldo entra a Compromisos del mes y a Pasivos (expón una función que Patrimonio use); aviso de corte lo genera notificaciones (expón `cardCycleInfo`).
4. Metas: gráfico real vs plan, historial de aportes, botón "Simular adelanto" → /asesor?simular=.
5. Préstamos: gráfico de reducción por persona; Calendario y Asesor no apagables (sección D).
6. Filas 🟡/❌ de A.7, A.9, A.10, A.11 de la auditoría.
### home
1. Prio 6: Home con tarjeta "Reporte listo" (R3.2, aparece el día 1 hasta que se abre), línea "N sugerencias nuevas", badges (bolitas) en la barra inferior y lateral (expón `GET /api/badges` → {trans, mas, asesor}; Shell ya pinta `m.badge` en Más; para la barra inferior crea `components/NavBadges.tsx` y dile al integrador la línea para Shell).
2. Prio 7: Flujo › Hoy tarjeta "Cierre de hoy" (F22) y comparación "vs periodo anterior" en Hoy/7 días/Mes/Año; F21 ajustar presupuesto desde Flujo.
3. Prio 8: Flujo toggle "Incluir mi parte de compartidos" (`sharedPartForMonth` ya existe en core) y bloque "Movimientos entre cuentas".
4. Prio 9: tipo de cambio editable al registrar (K1.2) en NuevoGastoForm/TxEditor; botón "Foto del recibo" en la web (sube la imagen a `POST /api/transactions/foto`, usa el mismo lector del bot; sin Gemini queda Por confirmar).
5. Prio 10 + 13: Presupuestos como el Preview: 50/30/20 arriba, grupos Necesidades/Gustos/Ahorro (por `nature`), "+ Poner tope", repaso del mes anterior con sugerencias (P12: Aplicar sugerencias / Ajustar yo), topes por mes (F14, excepciones en tabla nueva en tu rango), "Cómo vienes" 6 meses (F16), cierre de mes con sobrante (F5: tarjeta en Home los primeros 3 días del mes con "Mover a meta / Dejarlo"). Mantén la pantalla actual funcionando mientras no haya datos (estados vacíos del Tablero).
6. R7.1 ojo "Ocultar importes" en la barra superior (celular) y buscador (web): usa el mismo mecanismo local que Configuración › Apariencia (atributo en `<html>`), recordado. R7.9 BankBadge en el selector de cuenta de NuevoGastoForm y en "Tu plata hoy".
7. Filas 🟡/❌ de A.2 a A.6 y de A.21 que sean de Home/Flujo/Presupuestos/Transacciones. Sección D: filtro de medio de pago por tipo (Yape/BCP/efectivo…), filtro de tipo en Flujo (opción B del Tablero).
### reportes
1. R7.10 PDF: `GET /api/transacciones.pdf` con los mismos filtros de la lista (periodo, tipo, medio) y `GET /api/reportes/pdf?mes=` (resumen mensual). Genera con pdfkit o similar (agrega la dependencia a apps/api/package.json) en español, con la paleta de la marca (sin logos de bancos). Botón ⬇ PDF en Transacciones (coordina: el botón lo pone el frente home si tú le das la ruta; si no, ponlo tú en una sola línea y decláralo) y en Reportes.
2. Reportes: "Dónde se te va" (top comercios, ya calculado en core), "Tu 2026" (resumen anual tipo cierre de año), pestañería como el Preview y "% del ingreso" (sección D), etiqueta "corregido por WhatsApp" en Transacciones (lee `edited_from_whatsapp` que crea el frente bot; si no existe la columna, la UI simplemente no la muestra).
3. Prio 12: avisos faltantes del coach en el motor: sugerencias nuevas, domingo "tienes N por clasificar", actividad del espacio compartido ("Brenda registró…"), cobro de préstamo pendiente, corte de tarjeta en 3 días (usa `cardCycleInfo` del frente calendario si existe; si no, el corte de `accounts`), sueldo no llegó en el día de pago, recordatorio de decisión a 48 h del Asesor (ya hay `dueDecisions()` en core).
4. Gamificación y Asesor: lo 🟡/❌ de A.13, A.15, A.16; retos también visibles en Asesor (enlace), valores de ligas/PL/medallas como el Preview (sección D) si el cambio es solo de constantes.
5. "Pronto en LucaBot" en Más ya no debe listar cosas construidas: el filtro está en `mas/page.tsx` (frente calendario es dueño): dile la línea.

## Cierre de cada frente
`pnpm -r build` limpio; `npx vitest run` completo verde (los 222 previos + los tuyos); commit(s) en tu rama; informe en español con: hecho (archivo), migraciones, decisiones tomadas sin el dueño, qué quedó parcial, líneas exactas que el integrador debe agregar fuera de tus archivos, y 5 pasos para probar a mano.
