# Auditoría de completitud · LucaBot · 27/12/2026

Fuentes de lo previsto: `docs/preview_v39_referencia.html` (Preview v39, líneas citadas como P:nnn), `docs/GUIA_MAESTRA_V04.txt` (Guía), `docs/RONDA_FINAL.md` (Ronda), `/tmp/tablero_decisiones.md` (Tablero, R7.x y "Otras decisiones").
Fuentes de lo existente: código en `apps/api/src`, `apps/web/app`, `apps/web/components`, `apps/web/lib`, `packages/core/src`, más pruebas en vivo de la API (puerto 4300, usuario 51999000001) y del bot por `/sim/send` sin Gemini (`gemini: false` en este servidor; lo que dependa del modelo se marca).

Estados: ✅ Hecha · 🟡 Parcial · ❌ Falta · ⏭ Prevista para después (Fase 2, pagos, app nativa, correo) · ? No interpretable.

Regla que apliqué: una fila es ✅ solo si la pantalla o el comando existe, el bloque se renderiza con datos reales del API y el backend lo calcula. Nombre de archivo no basta.

---

## A) Matriz por pantalla / área (web y celular)

### A.1 Onboarding (Preview P:212-237, 14 pasos; Ronda módulo onboarding)

| # | Funcionalidad (Preview) | Prevista en | Estado | Evidencia | Qué falta |
|---|---|---|---|---|---|
| 1 | Bienvenida (logo, "Empezar", "Ya tienes cuenta") | P:213 paso 1 | 🟡 | `apps/web/app/bienvenida/page.tsx:14-17` paso `hola` | No hay "Inicia sesión" alterno: el acceso es por enlace de WhatsApp (`/entrar/<token>`) |
| 2 | Celular + SMS + código de 6 dígitos | P:218-219 pasos 2-3 | ⏭ | `apps/api/src/routes/auth.ts` (login por token de WhatsApp) | Decidido así: la llave es WhatsApp, no SMS. Solo pide el celular si entró por BSUID (`bienvenida/page.tsx:387`) |
| 3 | Cuéntanos de ti (nombre, email, nacimiento) | P:220 paso 4 | 🟡 | paso `tu` y paso `correo` en bienvenida | Falta fecha de nacimiento (opcional en el Preview) |
| 4 | Monedas (principal + secundarias, "ver más") | P:221 paso 5 | ❌ | no hay paso ni campo; `users.currency` fijo PEN; USD solo al registrar | Paso de monedas y preferencia de secundarias |
| 5 | Modo Global / Detallado | P:222 paso 6 | ❌ | sin rastro en web ni core | Preferencia y su efecto en agrupaciones |
| 6 | Perfil para arrancar (Estudiante, Familia, Profesional, desde cero) | P:223 paso 7 | ✅ | paso `perfil` en bienvenida; `supabase/migrations/0006_onboarding_perfil.sql`; `0013_category_prefs_profile.sql` | |
| 7 | ¿Dónde guardas tu dinero? (cuentas gastar/guardar, agregar otro) | P:224-225 paso 8 | ✅ | paso `cuentas`; bot `onboarding.ts` paso `cuentas` | |
| 8 | Saldos actuales (opcional, saltar) | P:226 paso 9 | ✅ | paso `saldos`; bot paso `saldos`; "saldo yape 350" probado | |
| 9 | Ingreso mensual + "No tengo ingreso fijo" → promedio 3 meses y alertas 60/80 | P:227 paso 10 | 🟡 | paso `ingreso`; bot botones Fijo/Varía (`bot/onboarding.ts:70`); `/ingreso variable` probado: "alertas al 60 % y 80 %" | Se guarda la bandera y los umbrales cambian, pero no vi el recálculo mensual con el promedio de 3 meses (`income_cents` fijo) |
| 10 | ¿Para qué ahorras? (meta principal, "Definirla después") | P:228 paso 11 | ✅ | paso `meta` en bienvenida | |
| 11 | Diagnóstico inicial (8 preguntas) como paso | P:229 paso 12 | 🟡 | existe `/diagnostico` completo pero no está en el flujo de bienvenida | Enlazar o saltar desde el onboarding |
| 12 | Elige tu plan (Free/Pro/Ultra, 7 días de prueba) | P:230-234 paso 13 | 🟡 | `/plan` con `POST /api/plan/probar`; no es paso del onboarding | Paso y botón "Empezar prueba"; pagos ⏭ |
| 13 | Pantalla final "Todo listo" con 3 caminos (WhatsApp, web, app) | P:235 paso 14 | 🟡 | paso `listo` con botón "Seguir en WhatsApp" (`bienvenida/page.tsx:394-418`) | Faltan "Usar la web" y "Seguir en la app" (app ⏭); no muestra ID LUCA-xxxx |
| 14 | Pasos extra que el código agregó: Pagos fijos del mes y Presupuesto 50/30/20 | Ronda (módulo onboarding) | ✅ | pasos `fijos` y `presupuesto`; bot "armar presupuesto" probado | Ver sección D (orden distinto al Preview) |
| 15 | Onboarding por chat de WhatsApp (5 preguntas: fijo/varía, cuentas, marcar "para guardar") | P:641 WAF.onboarding | ✅ | `bot/onboarding.ts` pasos inicio→nombre→ingreso→monto→cuentas→saldos→compromisos | |

### A.2 Home (P:470-493, 672, 708)

| # | Funcionalidad | Prevista en | Estado | Evidencia | Qué falta |
|---|---|---|---|---|---|
| 1 | Hero: saludo por hora + nombre, liga + PL, racha y récord, barra de nivel | P:470 heroP | ✅ | `apps/web/app/page.tsx` Hero; `GET /api/home` devuelve `gamification` | |
| 2 | Libre para gastar (monto, por día, días, anillo "% del Libre usado") | P:476 libreH6 | ✅ | `page.tsx` LibreCard; `services/summary.ts:134-136` | |
| 3 | Ingresos y Gastos del mes (dos casillas) | P:476 | ✅ | LibreCard tiles → `/flujo?p=mes` | |
| 4 | Curva del Libre que te queda (real, forecast, ritmo ideal, días en rojo) | P:473-476 libreChartP; Tablero H8 | ✅ | `components/charts.tsx` LibreCurve; `summary.ts` libreCurve/redDays | |
| 5 | Semáforo "Vas ganando el mes" + detalle + enlace a Flujo | P:482 estadoV3 | ✅ | LibreCard pie; `m.status` del API | |
| 6 | Hoy (gastado de meta, medidor, chip, quedan, racha, bolitas de la semana) | P:479 hoyCardP | ✅ | HoyCard; `summary.ts` hoy()/dayColors | |
| 7 | Pendientes / "Qué tengo que hacer hoy": por confirmar, por clasificar | P:480/483 | ✅ | PendientesCard | |
| 8 | Pendientes: "2 del correo" | P:480 | ⏭ | Tablero B1 (correo → Fase 2) | |
| 9 | Pendientes: "N sugerencias nuevas → Asesor IA" | P:480/483 | ❌ | PendientesCard no consulta `suggestions_new` (el API `/api/asesor` sí lo devuelve) | Línea con contador y enlace a `/asesor` |
| 10 | Pendientes: "Pago Black en 2 días" | P:480 | ✅ | `p.card_payment` en PendientesCard | Enlaza a `/mas#compromisos`, no a `/tarjetas` (ver D) |
| 11 | "Hoy del coach → ver sugerencias" | P:483 | ❌ | no está | |
| 12 | Tu plata hoy (Disponible, Ahorrado, Total) con destino de cada casilla | P:484 plataHoyP | 🟡 | PlataCard | Total dice "disponible + ahorrado" (sin inversiones) y lleva a `/cuentas`, no a `/patrimonio`; sin "+ $350 USD ≈ S/." |
| 13 | Compromisos pendientes (3 filas, "ver todos") | P:485 compV3 | ✅ | CompromisosCard | Enlaza a `/mas#compromisos` en vez de Calendario (ver D) |
| 14 | "Tu reporte de abril está listo" (tarjeta del 1 al 7) | P:493 reporteListo; Tablero R3.2 | ❌ | no hay tarjeta en Home; existe el aviso `reporte_mensual` en el motor (`notificaciones-motor.ts:253`) | Tarjeta en Home los primeros días del mes |
| 15 | FAB "+" con hoja: Nuevo gasto, Nuevo ingreso, Transferencia, ¿Me alcanza? | P:427/606 fabSheet | 🟡 | `components/Shell.tsx` FAB abre directamente `NuevoGastoForm` (que sí tiene pestañas gasto/ingreso/transferencia) | Falta la opción "¿Me alcanza?" en la hoja y el menú intermedio |
| 16 | Tarjeta "Aún no tienes presupuesto · Armar" (agregada por el código) | Ronda onboarding | ✅ | SinPresupuestoCard | No está en el Preview (D) |
| 17 | Bolitas (badges) en la barra inferior y en el menú lateral | P:446 BADGES, 698, 704; Tablero N2 | 🟡 | `NotifBadge` en Más y `MetasBadge` en entradas del menú Más | Sin badge en pestañas inferiores (Trans., Más) ni en la barra lateral |

### A.3 Flujo de caja (P:615 flujoMob, 617 flujoWebP)

| # | Funcionalidad | Prevista en | Estado | Evidencia | Qué falta |
|---|---|---|---|---|---|
| 1 | Toggles Hoy / 7 días / Mes / Año | P:280 | ✅ | `flujo/page.tsx` PeriodBar; `GET /api/flow?period=` | |
| 2 | Navegación ‹ periodo › | P:608 perNavP | ✅ | PeriodBar offset (`components/ui.tsx:183-196`) | |
| 3 | Chip "vs periodo anterior" (comparación) | P:608 cmp; mesSem2 con serie gris | ❌ | `flow.prev_label` existe en el API pero la web no compara ni dibuja la serie anterior | Toggle y serie gris del periodo previo |
| 4 | Filtro de medio de pago (Todos/Débito/Crédito/Efectivo/Yape) | P:608; Tablero T2 | 🟡 | chips por cuenta (`?account=`) | Es por cuenta, no por tipo de medio (D) |
| 5 | Botón "Ajustar presupuesto" | P:617; Tablero F21 | ✅ | PageTitle extra (solo PC) | En celular no aparece |
| 6 | Hoy: Cierre de hoy (21:00) arriba del todo | P:394 cierreDiaP; Tablero F22 | ❌ | la vista Hoy muestra medidor + línea de tiempo, no la tarjeta de cierre (promedio diario, % menos, racha, hormigas, "cómo se calculó") | Tarjeta de cierre en Flujo › Hoy |
| 7 | Hoy: medidor + línea de tiempo del día | P:380 hoyGauge | ✅ | Principal(period=hoy), `DayTimeline` | |
| 8 | "Vista rápida" (promedio por día, categoría top, día que más gastas, vs anterior) | P:613-614 | ❌ | no existe | Bloque de 4 casillas por periodo |
| 9 | 7 días: barras con hoy al centro (3 atrás, 3 adelante, forecast) + meta diaria | P:523-529 sem7 | 🟡 | Principal(7dias): barras de los últimos 7 días con meta | Sin días futuros ni forecast ni "S/. x bajo lo previsto" |
| 10 | Mes: semáforo + barras por semana (ingreso, gasto, ahorro) + acumulado + presupuesto acumulado + Libre que queda | P:531-537 mesSem2 | 🟡 | Estado + barras de gasto por semana + LibreCurve | Faltan ingreso/ahorro por semana, línea de gasto acumulado vs presupuesto acumulado, forecast del cierre |
| 11 | Año: ingresos, gastos y ahorro mes a mes + ahorro acumulado | P:376-378 anioTres | 🟡 | barras ingreso/gasto por mes | Falta serie de ahorro y acumulado |
| 12 | Ingresos por tipo + "entró, no es ingreso" aparte | P:360-361, 388 | 🟡 | Ingresos(): `income_by_type`; core separa `income_other_cents` | La web no muestra la fila "Préstamo recuperado · entró, no es ingreso" (sí en Reportes) |
| 13 | Gastos por categoría (donut + top + "ver las N") | P:503-504 gasCompact | ✅ | Gastos() | |
| 14 | Toggle "Incluir mi parte de compartidos" | P:259, 504 | ❌ | no hay toggle; `GET /api/compartidos/mi-parte` existe | Toggle y suma de la parte propia en Flujo |
| 15 | Año: top 3 del año con enlace a Reportes | P:496 top3Anio | 🟡 | misma tarjeta de categorías | Sin enlace a Reportes |
| 16 | Ahorro y metas por periodo (apartado, meta 20 %, barras, aportes por meta) | P:365-368, 385-387 ahorroA | 🟡 | Ahorro(): monto y % del ingreso | Sin meta semanal/mensual del 20 %, sin barras por semana ni aportes por meta |
| 17 | Tira: Por dónde pagas / 50-30-20 / Hormiga (abrir/cerrar) | P:505, 609-612 | ✅ | PorDonde, Regla, Hormiga (tres tarjetas) | Siempre abiertas, sin "abrir ›" (D) |
| 18 | Por dónde pagas: donut + "Ver tarjetas (cortes, pagos y cuotas)" + nota "38 % salió con tarjeta" | P:359 pagoBlk | 🟡 | PorDonde donut por cuenta | Sin enlace a Tarjetas ni nota del % en crédito |
| 19 | 50/30/20 con subtipos (Obligatorios/Necesarios dentro de Necesidades) | P:559-560 r5030T | 🟡 | Regla(): tres barras | Sin desglose Obligatorios/Necesarios |
| 20 | Movimientos entre tus cuentas (transferencias del periodo, nota "no cambian Entró ni Salió") | P:397-398 transfBlk | ❌ | no está en Flujo (sí hay pestaña Transferencias en Reportes) | Bloque en Flujo |
| 21 | Celular: bloques apilados en una columna; web: 2 columnas | P:615/617 | ✅ | `useIsPC` | |

### A.4 Transacciones (P:675, 711)

| # | Funcionalidad | Prevista en | Estado | Evidencia | Qué falta |
|---|---|---|---|---|---|
| 1 | Toggles Hoy / 7 días / Mes / Año + ‹ › | P:413 togglesT; Tablero T4 | ✅ | `transacciones/page.tsx` PeriodBar | |
| 2 | "📷 Nuevo desde WhatsApp" con impacto en el mes (78 %, a este ritmo 127 %, Ok/Corregir) | P:675 | 🟡 | tarjeta estática promocional | No muestra el último gasto real ni su impacto ni botones Ok/Corregir |
| 3 | "📧 Llegó del correo · 2" (Confirmar las 2 / Revisar) | P:458 correoCardP | ⏭ | B1 Fase 2 | |
| 4 | "🎙️ Por confirmar · N" (Confirmar los N / Corregir uno) | P:461 confirmarCardP | ✅ | tarjeta Por confirmar + `POST /api/transactions/confirm-all` | |
| 5 | "📥 Por clasificar · N" con chips tocables | P:675; Tablero K1.3 | ✅ | tarjeta Por clasificar → TxEditor | |
| 6 | Buscador por nombre, categoría o nota | P:675 | ✅ | input `q` → `?q=` | |
| 7 | Chips Todo / Gastos / Ingresos / Transf. + contadores 🎙️ 📥 | P:675 | 🟡 | chips de tipo | Sin contadores en los chips |
| 8 | Filtro de medio (Todos/Débito/Crédito/Efectivo/Yape) | P:390 chipsMedio; T2 | 🟡 | chips por cuenta | Por cuenta, no por tipo (D) |
| 9 | "⚙ Filtros" / "Todas las categorías ▾" / "Todas las cuentas ▾" | P:675, 711 | ❌ | no hay filtro por categoría | Filtro de categoría |
| 10 | Cabecera "Mes · Gastos · N movimientos · total · ¿voy bien? › Flujo" | P:419 transHead | ✅ | tarjeta enlazada a `/flujo?p=` | |
| 11 | Lista agrupada por día (celular) / tabla con Hora, Origen, Tipo, Descripción, Cuenta, Monto (web) | P:675/711 | ✅ | Fila y tabla; `origen()` distingue foto/voz/importado/a mano/WhatsApp | |
| 12 | Editar ✏️ y borrar 🗑️ | P:711 | ✅ | `components/TxEditor.tsx` (guardar, confirmar, eliminar con confirmación) | |
| 13 | Etiqueta "corregido por WhatsApp · era 25, ahora 30" | Tablero R7.6 | ❌ | `db/transactions.ts` no guarda el valor anterior; la web no lo muestra | Columna/nota de corrección y chip en la fila |
| 14 | Botón PDF con el listado filtrado | Tablero R7.10 | ❌ | solo CSV en Reportes (`/api/configuracion/exportar`, `apiReportes.csvUrl`) | Generador PDF y botón |
| 15 | Logo/inicial del banco en cada fila (R7.9) | Tablero R7.9 | ✅ | `BankBadge` en Fila y tabla (`transacciones/page.tsx` Medio) | Iniciales (logos oficiales cuando lleguen) |

### A.5 Nuevo gasto (P:605 nuevoGastoM, 710)

| # | Funcionalidad | Prevista en | Estado | Evidencia | Qué falta |
|---|---|---|---|---|---|
| 1 | Monto grande, selector de cuenta, fecha | P:605 | ✅ | `components/NuevoGastoForm.tsx` | |
| 2 | Chips de moneda PEN / USD / EUR | P:605 | 🟡 | PEN y USD (`:128`) | Sin EUR ni "más monedas" |
| 3 | Tipo de cambio editable (tasa del día, "si tu banco cobró otra") | P:604 tcCard; Tablero K1.2 | ❌ | tasa fija 3.78 en web (`:59`) y `FX_USD_PEN` del env en el bot | Campo editable y guardado de `fx_rate` por movimiento (la columna existe) |
| 4 | Descripción, categoría sugerida con chips, "más…" | P:605 | ✅ | selector de categoría (Sheet) | Sin "categoría sugerida" automática al escribir (la sugerencia vive en el bot) |
| 5 | Medio de pago con logo/inicial del banco | P:605; R7.9 | ❌ | el selector de cuenta del formulario no usa `BankBadge` (solo Cuentas, Transacciones y TxEditor) | Añadir BankBadge al selector |
| 6 | Impacto en tu presupuesto (chip Dentro/Al límite, te quedarán X de Y, %) | P:605 | ✅ | bloque "Impacto en tu presupuesto" (`:190-198`) | |
| 7 | Forecast en el impacto ("a este ritmo Comida llega a 97 % a fin de mes") | P:605; Tablero F4 | 🟡 | web solo muestra % actual; el bot sí avisa el % al registrar (`bot/index.ts` replyRegistered) pero sin "a este ritmo" | Proyección a fin de mes en web y bot |
| 8 | Guardar / Guardar y agregar otro | P:605 | ✅ | `:205-209` | |
| 9 | Botones "📷 Foto del recibo" y "🎙️ Dictar" | P:605 | ❌ | solo texto de ayuda "Más rápido por WhatsApp" | Subida de foto desde la web (el OCR ya existe en el bot) |
| 10 | Compra en cuotas desde la web | P:506 ("compra en 6 cuotas → 6 filas") | 🟡 | el bot entiende "en 6 cuotas" (`rules-parser.ts` extractInstallments); el formulario web no tiene el campo | Campo cuotas en web |
| 11 | Web: formulario al lado de "Últimos registros" | P:710 | ✅ | `app/nuevo/page.tsx` | |

### A.6 Presupuestos (P:683, 718)

| # | Funcionalidad | Prevista en | Estado | Evidencia | Qué falta |
|---|---|---|---|---|---|
| 1 | Repaso del mes anterior con sugerencias (Aplicar / Ajustar yo) | P:257 repaso; Tablero P12 v4 | ❌ | sin rastro en `services/presupuesto.ts` ni en la página | Cálculo de cumplidas/excedidas y propuesta de topes |
| 2 | Regla 50/30/20 del mes | P:253 r503020; P12 v4 | 🟡 | está en Flujo y Reportes, no en Presupuestos | Tarjeta en Presupuestos |
| 3 | Topes por mes (excepciones estacionales: Regalos dic, Viajes jul) + propuesta por patrón | P:256 estacional; Tablero F14 | ❌ | `budgets` es por mes (`PUT /api/budgets`) pero no hay excepciones ni base/mes ni sugerencia | Modelo de excepciones y UI |
| 4 | Barra "Usado del mes" | P:683 | ✅ | `presupuestos/page.tsx:56-64` | |
| 5 | Grupos Necesidades (Obligatorios fijo · Necesarios variable) / Gustos / Ahorro con % y meta | P:563-565 presupGrupos | 🟡 | agrupa solo "Variables" y "Fijos" (`:21-27`); el modelo `categories` tiene necesidad/gusto (`categorias/page.tsx:142`) | Agrupación por tipo con % de meta; grupo Ahorro con "mínimo, no tope" |
| 6 | Tarjeta por categoría (chip %, barra, mensaje Vas bien/Baja el ritmo/Frena/Excedido, ✏️) | P:561-562 catCard | ✅ | tarjetas + Sheet de ajuste con atajos ±% | |
| 7 | "Cómo vienes · últimos 6 meses" (mapa de cumplimiento) | P:254-255 cumpl6; Tablero F16 | ❌ | no existe | Consulta histórica por categoría y tabla |
| 8 | "+ Agregar categoría" al presupuesto | P:683, 718 | 🟡 | vacío dice "Todavía no tienes topes" sin botón; las categorías se crean en `/categorias`; el bot arma el 50/30/20 | Botón para poner tope a una categoría sin tope |
| 9 | Sugerencia "Tope de Regalos en diciembre" por chat | P:654 | ❌ | no está (depende de #3) | |

### A.7 Calendario (P:676, 712)

| # | Funcionalidad | Prevista en | Estado | Evidencia | Qué falta |
|---|---|---|---|---|---|
| 1 | Cuadrícula del mes con color y gasto del día; ‹ mes › | P:294 cal | ✅ | `calendario/page.tsx` grid; `apiMetas.calendar` | |
| 2 | Meta diaria dinámica: sube los días con fijos; rojo solo si te pasas en lo variable | P:293-294, 712 | ✅ | `summary.ts` usa `variable_by_day` y `budget_variable` (fijos fuera del semáforo) | El texto "Meta de hoy: 75 variables + 450 cuota" no se muestra como tal |
| 3 | Racha actual, mejor del mes, días en verde | P:676 | ✅ | filas bajo la cuadrícula | |
| 4 | Detalle del día (gastos, cuota pagada tarde/temprano, +60 PL) | P:676 DiaCard | ✅ | DiaCard + `apiMetas.day`; PL `pago_a_tiempo` en `gamificacion.ts:11` (+20, no +60) | |
| 5 | Próximos pagos de la semana (Netflix, cuota BCP, corte de tarjeta) con Pagar / Posponer | P:676 | ✅ | "Próximos pagos · 14 días", `PagarSheet`, `PosponerSheet`, `0017_calendario_posponer.sql` | |
| 6 | Atrasados | agregado por módulo metas | ✅ | bloque Atrasados | No está en el Preview (D) |
| 7 | Mapa de rachas 12 meses, pestañas Presupuesto / Registro | P:478 mapaRachasP, 712 | 🟡 | mapa de 26 semanas, solo presupuesto | 12 meses y vista "Registro" |
| 8 | Suscripciones y recurrentes con estimado anual (pausar) | Tablero R7.4 | ❌ | compromisos recurrentes existen (`db/commitments.ts`) pero sin bloque ni total anual ni pausar | Bloque bajo Próximos pagos |
| 9 | Selector Mes · Próximos 30 días (3 pagos más grandes, si alcanza el sueldo) | Tablero R7.5 | ❌ | no existe | Vista "Próximos 30 días" |
| 10 | Editar un recurrente: solo este / este y siguientes / todos | Tablero R7.3 | ❌ | `commitments` no tiene edición por alcance; la web de compromisos (`/mas#compromisos`) solo paga | Editor de compromiso con alcance |
| 11 | Crear compromiso desde la web | Ronda (Más › Compromisos) | 🟡 | `POST /api/commitments` existe; `/mas` solo lista y paga; se crean en bienvenida paso `fijos` | Formulario "+ Compromiso" en Más/Calendario |

### A.8 Compartidos (P:686, 721; Ronda módulo compartidos)

| # | Funcionalidad | Prevista en | Estado | Evidencia | Qué falta |
|---|---|---|---|---|---|
| 1 | Selector Todos / espacio 1 / espacio 2 | P:315 espSel | ✅ | `compartidos/page.tsx:61-62` pestañas | |
| 2 | Resumen de todos los espacios + "Tu parte en total" + "Nuevo espacio" | P:316 cTodos | ✅ | `:68-79` | |
| 3 | Web: "Tu parte por espacio" con barras | P:721 | ✅ | `:82` | |
| 4 | Menú del espacio: cuentas compartidas, gastos del mes, presupuesto, metas, tarjetas adicionales | P:317 cMenu | ✅ | secciones y sheets "Cuentas compartidas", "Gastos compartidos", "Presupuesto compartido", "Metas compartidas", "Tarjetas adicionales" | |
| 5 | Presupuesto compartido (tú 50 % · Brenda 50 %) | P:318 | ✅ | `:249` + sheet "Tope compartido" + "Miembros y reparto" | |
| 6 | Tarjeta adicional: quién paga (me devuelve → préstamo automático / yo asumo), tope de aviso, consolidado | P:319, 322 cTarj/cMama | ✅ | sheet "Tarjeta adicional" (`:442-466`), "Te deben (préstamos por tarjeta)" (`:278`), `0033_loans_space_loan.sql` | |
| 7 | Metas compartidas | P:320 | ✅ | `:287` + sheet | |
| 8 | Privacidad + Balance de la pareja + "Registrar un pago entre ustedes" | P:321 cPriv | ✅ | `:220-229, 308` | |
| 9 | Invitar (código, enlace, mandar por WhatsApp) y entrar con código | P:316 | ✅ | sheets Nuevo espacio / Entrar con un código; `POST /api/compartidos/spaces`, `/join` | |
| 10 | Vista Todo / Solo yo / Solo Brenda / Lado a lado | P:324 compartList | ❌ | no existe el segmento | Filtro por miembro |
| 11 | Últimos consumos de la persona adicional agrupados | P:322 | 🟡 | gastos compartidos del mes con reparto | Sin vista por persona de la adicional |
| 12 | Bot en tu grupo de WhatsApp (Ultra) | P:233 | ⏭ | no existe | Previsto para Ultra |

### A.9 Metas (P:677, 713; Ronda módulo metas)

| # | Funcionalidad | Prevista en | Estado | Evidencia | Qué falta |
|---|---|---|---|---|---|
| 1 | Meta principal destacada | P:677 | ✅ | `metas/page.tsx:49` | |
| 2 | Lista de metas con prioridad, barra, %, faltan días, ritmo, "Aportar" | P:296 metasList | ✅ | `:63-93`; `0014_metas_ritmo.sql` | |
| 3 | Botón "🧮 Simular adelanto" por meta → Asesor | P:296 | ❌ | no hay enlace a `/asesor?t=alcanza&q=` desde la meta | Botón con prefill |
| 4 | "Cuando sobra plata a fin de mes" → prioridad 1, sugerencia por WhatsApp, "Cambiar orden" | P:297 sobrante; Tablero F17 | 🟡 | prioridad editable en el editor; sin sugerencia de sobrante ni reordenar | Regla de sobrante (cierre de mes F5) y arrastre |
| 5 | Pestañas por meta + gráfico real vs plan (hoy al centro, "a tu ritmo", "plan") | P:585-602 metaCurve | ❌ | solo texto "A este ritmo llegas el…" (`:81`) | Gráfico |
| 6 | Ritmo: llegas el…, te basta X, si apartas Y llegas en…, Subir aporte / Cambiar fecha | P:595 ritmo | 🟡 | `eta`, `on_track` en `services/metas.ts`; edición en GoalEditor | Sin los tres escenarios ni botones directos |
| 7 | Próximos aportes · todas las metas (tocar para adelantar o saltar) | P:596 | ✅ | `:98` + AporteSheet "saltar" | |
| 8 | Metas en el tiempo (Gantt anual) | P:384 gantt2 | ❌ | no existe | Gantt |
| 9 | Historial de aportes por meta | P:597 historial | ❌ | los aportes son transferencias en Transacciones; la meta no lista su historial | Lista en la ficha |
| 10 | Pausar / Reanudar / Completar / Editar | módulo metas | ✅ | `:88-91` | No está en el Preview (D) |
| 11 | "+ Nueva meta" con emoji, monto, ya tengo, fecha, prioridad, ritmo, cuenta de ahorro | P:677 | ✅ | GoalEditor | |

### A.10 Préstamos (P:678, 715)

| # | Funcionalidad | Prevista en | Estado | Evidencia | Qué falta |
|---|---|---|---|---|---|
| 1 | KPIs Debo / Me deben / Próxima cuota / Libre de deuda | P:715 | 🟡 | 4 KPIs: Me deben, Debo, Próxima fecha, Personas | Falta "Libre de deuda (año)" |
| 2 | Pestañas Por persona / Debo / Me deben | P:299 ptabs | 🟡 | seg Me deben / Debo + chips por persona | Sin vista tabla "Por persona" con tarjetas adicionales |
| 3 | Filas con Brenda/Mamá "con tu Black este mes" | P:300 PERS | 🟡 | `space_name` en préstamos de espacio (`0033`) | Sin "yo asumo" en préstamos |
| 4 | Ficha de la persona (prestaste, devolvió, debe hoy, vence, historial, Recordar, Pagado) | P:304 fichaCarlos | ✅ | FichaSheet (`prestamos/page.tsx`), bot "Texto para recordar" | |
| 5 | Préstamos de banco con cuotas (ESAN 4/24) | P:302 debo | 🟡 | campo `installments` en NuevoSheet | Sin barra de cuotas pagadas ni calendario de cuotas |
| 6 | Gráfico "Reducción de deudas · 12 meses" | P:715 | ❌ | no existe | |
| 7 | "+ Nuevo" (yo presté / me prestaron, fecha, vence, cuotas, nota) | P:715 | ✅ | NuevoSheet; `POST` préstamos en `modules/metas.ts` | |

### A.11 Tarjetas (P:679, 714)

| # | Funcionalidad | Prevista en | Estado | Evidencia | Qué falta |
|---|---|---|---|---|---|
| 1 | KPIs Por pagar / Cuotas comprometidas / Próximo pago / Con tarjeta este mes | P:714 | 🟡 | KPIs: Por pagar, Cuotas, Próximo pago, Deuda total | Falta "% con tarjeta este mes" |
| 2 | Chips Todas / tarjeta 1 / tarjeta 2 / + Agregar | P:507 | ✅ | `tarjetas/page.tsx:44-48` + botón Agregar | |
| 3 | Todas tus tarjetas · ciclo actual (+ cuotas comprometidas hasta mes X) | P:556 tarjTodas2 | ✅ | Todas() | Sin desglose por persona dentro de la fila (adicionales) |
| 4 | Detalle: corte, pago, consumido, cuotas pendientes; barras Gastaste / Salió de cuentas / En la tarjeta | P:506 tarjetasBlock | 🟡 | Detalle() con línea, deuda, A pagar este mes | Sin las tres barras "gastaste vs salió vs en tarjeta" |
| 5 | Mes a mes: consumos del ciclo + cuotas anteriores + total | P:509 tarjMesAMes | ✅ | `:139` | |
| 6 | Por persona · ciclo actual (tú, Brenda, mamá) | P:621 porPersonaTarj | 🟡 | está en Compartidos › Tarjetas adicionales, no en Tarjetas | Tabla por persona en Tarjetas |
| 7 | Mes a mes por persona | P:557 mesPersona | ❌ | | |
| 8 | Pagar: Total / Mínimo (con interés calculado) / Otro monto, desde cuenta | P:495 pagoTarjP | 🟡 | PagarSheet: Total / Otro monto, "Desde"; sin opción Mínimo ni monto de interés | Mínimo y cálculo de interés |
| 9 | Sincerar saldo (PDF Ultra / escribir total, diferencia, ajuste de conciliación, ¿qué fue?) | P:494 sincerarP | 🟡 | SincerarSheet: escribir total + motivo (`0016_tarjetas_sincerar.sql`) | Subir PDF del estado de cuenta (⏭ lectura PDF en servidor) |
| 10 | "Lo que pasa al siguiente ciclo" tras pago parcial (saldo, interés, fecha) → Compromisos y Pasivos | Tablero R7.2 | 🟡 | el pago parcial deja "resto como deuda" (`:32`) y la deuda va a Pasivos; sin tarjeta propia, sin interés ni compromiso del saldo | Tarjeta e interés |
| 11 | Cuotas automáticas: compra en 6 cuotas → 6 filas en Calendario | P:506 | ✅ | `installments_total` en `createTx`; "Cuotas vigentes" (`:125`); calendario `kind: tarjeta` | |
| 12 | Aviso "Hoy cerró tu Black · ¿coincide?" | P:649 | ❌ | el motor no genera aviso de corte | Generador `corte_tarjeta` |

### A.12 Patrimonio (P:680, 716)

| # | Funcionalidad | Prevista en | Estado | Evidencia | Qué falta |
|---|---|---|---|---|---|
| 1 | KPIs neto / activos / pasivos / variación | P:554 | ✅ | `patrimonio/page.tsx` Resumen; `services/patrimonio.ts` | |
| 2 | Gráfico activos, pasivos, neto + forecast 3 meses | P:542-551 patriBars | ✅ | Grafico() con `forecast` (desde el 2.º mes, igual que el Preview vacío P:437) | |
| 3 | Listas Activos/Pasivos con enlace a cada pantalla de detalle | P:566 listasLink | 🟡 | Lista(): líneas por tipo (cuenta, meta, manual, tarjeta, préstamo) | Sin enlace a la pantalla origen; sin "Cuotas comprometidas" como pasivo aparte |
| 4 | Agregar bien / inversión / depósito | P:437, 716 | ✅ | Editor; `0020_reportes_patrimonio.sql` | |
| 5 | Inversiones como módulo propio (portafolio, BTC, fondo, aporte automático, evolución) | P:313, 685, 720; SIDE | ❌ | no hay `/inversiones`; una inversión es una línea manual del patrimonio | Pantalla Inversiones (Guía la ubica en "futuras expansiones": podría tratarse como ⏭) |

### A.13 Asesor IA (P:681, 717)

| # | Funcionalidad | Prevista en | Estado | Evidencia | Qué falta |
|---|---|---|---|---|---|
| 1 | Pestañas Sugerencias · ¿Me alcanza? · Pregúntale | P:423 aseTabsP | ✅ | `asesor/page.tsx:24-28` | |
| 2 | Sugerencias con estado (Nueva/Vista/Aplicada/Descartada) y "¿Cómo se calculó?" | P:405-410; Tablero S1/S2 | ✅ | Sugerencias(); `services/asesor.ts`; `0021_reportes_asesor.sql` | |
| 3 | Tipos de sugerencia del Preview: ingreso extra (gratificación), llegó tu sueldo (plan del mes), repaso del mes, tope estacional, sobrante a prioridad 1, transferencia "por confirmar" | P:407-408 | ❌ | reglas actuales: `categoria_roja`, `hormiga_alta`, `sin_presupuesto`, `meta_atrasada` (`asesor.ts:64-105`) | Reglas de ingreso extra, sueldo, repaso, estacional, sobrante, confirmación de transferencia |
| 4 | Retos medidos desde los gastos (Taxis 30/día, 1 café/día) con "Aceptar el reto" | P:408-409; Tablero F7 | ✅ | Gamificación › Retos `POST /api/gamificacion/retos` (tipo, categoría, máximo por día, duración) | Viven en Gamificación, no en Asesor (D) |
| 5 | Cerradas con PL solo por resultado verificado | P:409 | ✅ | `reto_cumplido` +20 PL (`gamificacion.ts:12`) | |
| 6 | ¿Me alcanza?: simulación (Libre, fondo, meta, forecast), tres caminos, Esperar a julio / Comprar igual | P:424-425; Tablero C2 | ✅ | Alcanza(); `services/simulacion.ts` | |
| 7 | Regla 48 h: Esperar 48 h / Decidir ahora, Decisiones en espera, recordatorio con tres caminos | P:424-425; C1.3 | ✅ | `esperar48`, `decisions`, aviso `regla_48h` en motor | |
| 8 | "Comprar igual y reacomodar" (mover meta, bajar topes, reposición del fondo) | P:425, 652 | 🟡 | botón "Comprar igual" solo marca la decisión | Sin reacomodo automático propuesto |
| 9 | Simulaciones anteriores | P:425 | ✅ | `anteriores` | |
| 10 | Pregúntale (chat) con historial y cupo Pro (7 de 10) | P:426 chat | 🟡 | Chat(); `has_llm`; sin contador de consultas | Cupo por plan (beta: todo abierto) |
| 11 | Vacíos ("Todo al día", "Prueba con uno de estos") | P:439-440 | ✅ | Empty en Sugerencias; chips Moto/iPhone/Viaje | |

### A.14 Reportes (P:684, 719)

| # | Funcionalidad | Prevista en | Estado | Evidencia | Qué falta |
|---|---|---|---|---|---|
| 1 | Pestañas Tipos y categorías / Dónde se te va / Hormiga / Tu 2026 | P:582 repTabsP | 🟡 | pestañas Gastos / Ingresos / Transferencias / Hormiga / Por dónde pagas / 50-30-20 / Día de la semana (`reportes/page.tsx:14`) | Otra organización (D); faltan "Dónde se te va" y "Tu 2026" |
| 2 | Periodo Año / Mes ▾ + ‹ › | P:463 repPeriodo | ✅ | `:48-54` | |
| 3 | Filtro medio de pago | P:574; T3 | 🟡 | chips por cuenta (`:57-59`) | Por cuenta, no por tipo (D) |
| 4 | Segmento Gastos / Ingresos / Transferencias | P:498 segGI | ✅ | como pestañas | |
| 5 | Tabla por tipo › categoría, mes a mes, promedio, % del ingreso, filas desplegables, calor ±15 % | P:569-573 repTabla | 🟡 | TablaMeses: categoría › subcategoría, por mes, prom., total, % del total, calor ±15 % | Sin agrupación por tipo (Obligatorios/Necesarios/Discrecionales/Ahorro), sin "% del ingreso", sin filas "Ingreso real" y "Tasa de ahorro" |
| 6 | Ingresos mes a mes por tipo + "Entra, no es ingreso" | P:500 ingMesesP | ✅ | pestaña Ingresos (`:173-179`) | |
| 7 | Transferencias mes a mes (a ahorro, pago tarjeta, retiros, entre cuentas, dólares) | P:403 trfMesesP | ✅ | pestaña Transferencias (`:195`) | |
| 8 | Dónde se te va: top categorías + top comercios con veces y promedio + "Lo que esto te dice" | P:576-578 dondeVa | 🟡 | `by_merchant` existe en `services/reportes.ts:152,201` (solo dentro de hormiga) | Pestaña con top comercios general |
| 9 | De dónde te llega (fuentes de ingreso con veces) | P:501 dondeLlega | 🟡 | Ingresos por tipo | Sin "veces · promedio por vez" |
| 10 | Hormiga: Hoy/7 días/Mes/Año, por tipo, serie, "si cortas la mitad", reto, "también te llega solo" | P:400-402 hormigaRepP | ✅ | HormigaTab (`:205-257`) | |
| 11 | Tu 2026: 9 KPIs + tarjetas para compartir + Mandar por WhatsApp / Ocultar montos | P:579 tu2026b | ❌ | no existe (Pro "resumen anual compartible") | Pestaña anual |
| 12 | Exportar PDF · Excel | P:580 expBtn | 🟡 | CSV (`:45`) y `/api/configuracion/exportar` | PDF y Excel |
| 13 | Por dónde pagas y 50/30/20 como pestañas | agregado | ✅ | `:269-297` | No en Reportes del Preview (D) |
| 14 | Patrón por día de la semana | P:455 diaFuerteP; Tablero G2 | ✅ | pestaña "Día de la semana" (`:317-328`) | En el Preview vive en Gamificación › Retos (D) |
| 15 | Vacío "Tu primer reporte llega el 1 de…" | P:436 | 🟡 | Empty "Nada en este periodo" | Texto distinto |

### A.15 Gamificación (P:682, 726)

| # | Funcionalidad | Prevista en | Estado | Evidencia | Qué falta |
|---|---|---|---|---|---|
| 1 | Pestañas Liga / Medallas / Retos / Cómo ganar PL | P:626 gtabs; F7 | ✅ | `gamificacion/page.tsx:14` | |
| 2 | Hero liga + PL + barra + "faltan X PL" | P:633 | ✅ | pestaña liga; `services/gamificacion.ts` LEAGUES | Ligas: Aprendiz/Ahorrador/…/Élite/Magnate; sin "Inversor I/II/III" (D) |
| 3 | Mapa de rachas 12 meses (Presupuesto / Registro) | P:478 | 🟡 | racha en verde + enlace al mapa de 26 semanas del Calendario | 12 meses, racha de registro |
| 4 | Rachas Presupuesto y Registro | P:635 | 🟡 | solo racha en verde | Racha de registro diario |
| 5 | Medallas 24 (6 familias × 4 niveles) | P:630 medallas | 🟡 | medallas mensuales: Campeón/Destacado/Logrado/Resiliente/Evolucionando (`gamificacion.ts:45-75`) | Familias por logro (Ahorro, Presupuesto, Racha, Registro, Aprendizaje, Patrimonio) |
| 6 | Vitrina mensual (una medalla por mes) | P:629 vitrina | ✅ | `:88` | |
| 7 | Misiones de hoy (+5 registrar, +10 verde, +15 cero delivery, fin de semana ×1.5) | P:627 misiones | ❌ | no hay misiones diarias ni multiplicador | |
| 8 | Ranking de grupo (código, Compartir código, Crear grupo) | P:628 ranking; F7 "previsto" | ⏭ | no existe | Grupos de reto (previsto después) |
| 9 | Retos: en curso, anteriores, "+ Nuevo reto" (tipo, categoría, máximo/día, duración) | P:408 | ✅ | `:130-215`; `0027_gamificacion.sql` | |
| 10 | Tabla "Cómo se ganan los PL" + Ligas | P:631 plTable | ✅ | `:217-224` | Valores distintos (D) |
| 11 | Tu patrón de la semana (en Retos) | P:455 | 🟡 | está en Reportes › Día de la semana | Enlace desde Retos |

### A.16 Notificaciones (P:687, 722)

| # | Funcionalidad | Prevista en | Estado | Evidencia | Qué falta |
|---|---|---|---|---|---|
| 1 | Pestaña Avisos agrupados por día (Hoy / Ayer / Domingo) | P:512 avisos | ✅ | `notificaciones/page.tsx` filtros Todos/Sin leer/Cierres/Pagos/Presupuesto/Otros | Agrupa por filtro, no por día (D) |
| 2 | Línea "N sugerencias nuevas del coach → Asesor IA" | P:511 coachLine | ❌ | el motor no emite aviso de sugerencias nuevas | Generador |
| 3 | Cierre de hoy como tarjeta rica (promedio, racha, hormigas, bolitas, "cómo se calculó") | P:394 cierreDiaP | 🟡 | aviso `cierre_dia` en texto (`notificaciones-motor.ts:110`) | Tarjeta rica en web y "cómo se calculó" |
| 4 | Cierre de semana (mejor/peor día, hormiga, bolitas) | P:395; D1.2 | ✅ | `cierre_semana` (`:162`) | |
| 5 | Marcar leídas | P:722 | ✅ | `POST /api/notificaciones/leer` | |
| 6 | Reglas ¿Me alcanza? (48 h, umbral, avisar ingreso grande, sugerir simular al abrir Metas) | P:722 | 🟡 | `regla_48h`, `regla_48h_pct` en preferencias | Sin "avisar ingreso grande" ni "sugerir simular en Metas" |
| 7 | Qué recibir: Resumen diario 21:00, alertas 70/90, pagos 1 día antes, rachas y medallas, gastos de Brenda, tips semanales | P:722; D1.1 | 🟡 | prefs: cierre_dia(+hora), cierre_semana, presupuesto, pago_proximo, pago_atrasado, meta_aporte, reporte_mensual, gamificacion, regla_48h | Falta "gastos de pareja en compartidas" y "tips del Asesor" |
| 8 | Texto "Las sugerencias ya no están aquí → Asesor IA" | P:722 | 🟡 | implícito (no hay sugerencias en Notificaciones) | |

### A.17 Configuración (P:448-454, 624, 688, 723)

| # | Funcionalidad | Prevista en | Estado | Evidencia | Qué falta |
|---|---|---|---|---|---|
| 1 | Menú: Perfil, Cuentas y tarjetas, Categorías y reglas, Correos, Importar, Exportar, Módulos, Notificaciones, Apariencia, Seguridad, Mi plan | P:448 CFG_ITEMS | 🟡 | secciones Perfil, Módulos, Notificaciones, Apariencia, Seguridad, Mi plan, Exportar, Borrar cuenta (`configuracion/page.tsx:14-17`); Cuentas, Categorías e Importar son pantallas propias en Más | Entradas que lleven a Cuentas/Categorías/Importar desde Configuración |
| 2 | Perfil (nombre, email, celular vinculado, moneda principal/secundarias) | P:723 | 🟡 | nombre, correo, celular de contacto, zona horaria | Moneda principal y secundarias |
| 3 | Conciliar cuenta de débito con PDF | P:723 | ⏭ | B4 aprobado pero depende del lector PDF (`importar/jobs.ts:83-86` solo si hay `pdf-parse`) | |
| 4 | Categorías y reglas: reglas automáticas, reglas dictadas ("Rappi siempre es Delivery"), subcategorías, aplicar a lo pasado | P:452 reglasSec; Tablero B2 | 🟡 | `/categorias` con subcategorías y "Reglas aprendidas" (comercio → categoría, cambiar/borrar, `0012_rules_index.sql`) | Sin reglas por monto ("menos de 5 → Hormiga"), por cuenta+día, ni dictado libre, ni "aplicar a lo pasado" |
| 5 | Categorías › Ingresos (tipos; entra pero no es ingreso; ya es transferencia) | P:723 | ✅ | `/categorias#ingresos`; categorías "Préstamo recuperado", "Deuda contraída" | |
| 6 | Correos conectados (Gmail/Outlook, bancos detectados, cómo entran, barrer historial) | P:450 correosSec | ⏭ | B1 Fase 2 | |
| 7 | Importar: Excel/Sheet, capturas WhatsApp (zip), PDF tarjeta, PDF débito | P:451 importarSec; B4 | 🟡 | `/importar`: chat WhatsApp (zip con fotos), Excel/CSV, estado de cuenta; PDF solo si el servidor tiene lector | PDF estable |
| 8 | Exportar (Excel, CSV, PDF) | P:723 | 🟡 | CSV | Excel y PDF |
| 9 | Google Sheets en Drive / Google Calendar / Modo Viajero | P:723 | ⏭ | sin rastro | Integraciones futuras |
| 10 | Módulos apagables (desaparece del menú, Home y avisos) | P:453; M6 | ✅ | `services/modulos.ts`, `PUT /api/configuracion/modulos`, Shell filtra, bot bloquea comandos (`moduleOffFor`) | Lista de apagables distinta (D) |
| 11 | Apariencia: Auto / Claro / Oscuro | P:623 themeSeg | ✅ | `components/Theme.tsx` | |
| 12 | Ocultar importes (ojo de un toque) | Tablero R7.1 | 🟡 | interruptor en Configuración › Apariencia; borroso con `data-ocultar` (`globals.css:363`); recuerda estado (`ajustes-boot.ts`) | Sin "ojo" en la cabecera (un toque desde cualquier pantalla); sin "modo discreto" en WhatsApp |
| 13 | Tamaño de letra | agregado | ✅ | `:203` | No en Preview |
| 14 | Seguridad (Face ID en Preview) → dispositivos con sesión, cerrar todas, correo de recuperación | P:624 | ✅ | SeguridadSec; `/api/configuracion/sesiones` | Face ID ⏭ (app nativa) |
| 15 | Mi plan (actual, próximo cobro, cambiar a Ultra, planes Free/Pro/Ultra) | P:723 | 🟡 | `/plan`: planes, probar 7 días, volver a Free; "Pronto · pagos en camino" | Pagos ⏭; en beta todo abierto |
| 16 | Eliminar cuenta | P:624 | ✅ | `POST /api/configuracion/borrar-cuenta` | |
| 17 | Configuración › Asistente (qué hace solo y qué pregunta, por tipo de acción) | Tablero R7.8 | ❌ | no existe | Sección y respeto de la preferencia en bot/web |
| 18 | Idioma y moneda | P:624 | ❌ | no existe | |

### A.18 Diagnóstico (P:689, 724)

| # | Funcionalidad | Prevista en | Estado | Evidencia | Qué falta |
|---|---|---|---|---|---|
| 1 | 8 preguntas, rueda radar de 8 áreas, puntaje /10 | P:278 radar, 689 | ✅ | `/diagnostico`; `services/diagnostico.ts`; `0022_reportes_diagnostico.sql` | |
| 2 | Tus 3 acciones de la semana con PL; cantidad según puntaje | P:689 | 🟡 | "Tus 3 acciones" | Sin PL por acción ni marcar hecha |
| 3 | Repetir desde Asesor IA | P:689 | ✅ | botón en Asesor; una vez por mes (`can_repeat`) | |
| 4 | Historial y "Por área" | agregado | ✅ | `:90-103` | |

### A.19 Vista Free / planes (P:690, 725)

| # | Funcionalidad | Prevista en | Estado | Evidencia | Qué falta |
|---|---|---|---|---|---|
| 1 | Candados 🔒 en Pro/Ultra atenuados | P:690, 725 | 🟡 | `components/Candado.tsx`, `FranjaFree.tsx`, `services/planes.ts` | En beta todo abierto por decisión del 27/12 |
| 2 | "Te quedan 12 de 50 transacciones" + banner de anuncio | P:690 | ⏭ | beta sin topes | |
| 3 | Asesor IA bloqueado en Free con "Probar 7 días" | P:725 | 🟡 | `POST /api/plan/probar` | |

### A.20 Menú Más y navegación (Ronda "Orden del menú Más")

| # | Funcionalidad | Prevista en | Estado | Evidencia | Qué falta |
|---|---|---|---|---|---|
| 1 | Orden 10 Metas … 140 Mi plan | Ronda | ✅ | `lib/modules/*.ts` orders; `lib/modules.ts` ordena | Se agregaron Diagnóstico (75) y Cuentas (115) |
| 2 | Barra inferior Home · Flujo · Trans. · Calend. · Más | P:698 | ✅ | `Shell.tsx` MOBILE | |
| 3 | Barra lateral web igual a SIDE (con separadores) | P:209 | 🟡 | `Shell.tsx` SIDE | Sin Inversiones; se agrega "Más" |
| 4 | Sección "Pronto en LucaBot" en Más | agregado | ✅ | `mas/page.tsx:17-24` (filtra los módulos ya existentes) | Todos los de la lista ya existen: la sección queda vacía o engaña (D) |
| 5 | Más › Compromisos (lista, pagar) | Ronda | ✅ | `mas/page.tsx` Compromisos | Sin crear/editar (ver A.7 #11) |
| 6 | PWA | Tablero X1 | ✅ | `components/PwaRegistro.tsx` | |

### A.21 Decisiones del Tablero (una fila por cada una)

| Código | Decisión | Estado | Evidencia / qué falta |
|---|---|---|---|
| R7.1 | Ojo "Ocultar importes" un toque, recuerda estado; WhatsApp "modo discreto" | 🟡 | Interruptor en Configuración › Apariencia + CSS; falta el ojo en la cabecera y el comando "modo discreto" (probado: no entendido) |
| R7.2 | Pago parcial → "Lo que pasa al siguiente ciclo" + Compromisos + Pasivos; WhatsApp "pagué 1000 de la black" con saldo e interés | 🟡 | Pago parcial deja saldo como deuda (va a Pasivos); sin tarjeta, sin interés, sin compromiso del saldo. Bot: "pagué 1000 de la tarjeta bbva" registra la transferencia (nombre sale como "Pago de") pero no avisa saldo ni interés ni botones Pagar el resto / Ok |
| R7.3 | Editar recurrente: solo este / este y siguientes / todos; "netflix subió a 35" → ¿Desde cuándo? | ❌ | Bot registra "Netflix Subio S/. 35" como gasto nuevo (probado). Sin editor de alcance |
| R7.4 | Suscripciones y recurrentes con estimado anual en Calendario; /suscripciones | ❌ | Sin bloque; `/suscripciones` responde la ayuda genérica (probado) |
| R7.5 | Calendario Mes · Próximos 30 días; "qué pagos vienen" | ❌ | Sin selector; "qué pagos vienen" no se entiende (probado). Lo más cercano: `/compromisos` y `/calendario` (7 días) |
| R7.6 | "no, eran 30", "era de ayer", "deshacer" sobre el último sin nombrarlo; etiqueta "corregido por WhatsApp" | 🟡 | Las tres frases funcionan sobre el último registro (probado). Falta la etiqueta en Transacciones y guardar el valor anterior |
| R7.7 | Asistente: varias cosas en un mensaje → tarjeta de cambios, Aprobar los 2 / Rechazar / Solo uno; Deshacer los 2 | 🟡 | En WhatsApp "café 12, taxi 18 y almuerzo 25" → lista con "Sí, los 3 / Corregir uno / Después" (probado) y no marca cuáles mueven plata; después no hay "Deshacer los 3". En la web el Pregúntale no registra nada (solo atajos), así que ahí es ❌ |
| R7.8 | Configuración › Asistente: qué hace solo y qué pregunta; "no me preguntes para registrar, sí para mover plata" | ❌ | No existe la sección ni la preferencia; el bot registra sin preguntar y pregunta en duplicados/cantidad/persona por reglas fijas |
| R7.9 | Logo del banco (iniciales) en Cuentas, selector al registrar, Transacciones, Tu plata hoy | 🟡 | `BankBadge` en Cuentas, Transacciones y editor; falta en el selector de `NuevoGastoForm` y en "Tu plata hoy" del Home |
| R7.10 | PDF del listado filtrado en Transacciones; WhatsApp "mándame los gastos de abril con la black en pdf" | ❌ | Solo CSV; la frase no se entiende (probado) |
| A1 | Asistente global "Pregúntale" (barra en celular, buscador en web): te lleva, responde con tarjeta, registra y confirma, dos chips si duda, pasa a Asesor IA | ❌ | `Shell.tsx` hoja "Pregúntale": texto "Pronto", input con botón deshabilitado y 3 atajos fijos (Flujo del mes, ¿Cuánto gasté hoy?, Transacciones). No responde preguntas ni registra. El API tampoco expone un endpoint de "entender texto" para la web (el entendimiento vive solo en el bot) |
| B1 | Conectar correos | ⏭ | Fase 2 |
| B4 | PDF de débito como historial (Importar) | 🟡 | Ruta `estado_cuenta` acepta .pdf pero solo si `pdf-parse` está instalado; si no, pide Excel/CSV |
| B2 | Reglas dictadas + subcategorías | 🟡 | Subcategorías ✅; reglas comercio→categoría aprendidas ✅; reglas por monto/cuenta/día y dictado libre ❌ ("mis gastos menores a 5 soles…" se registró como gasto, probado) |
| K1.2 | Tipo de cambio editable | ❌ | Fijo 3.78 web / env en bot |
| K1.3 | Bandeja por clasificar | ✅ | Transacciones, Home, `/pendientes`, botón "Después lo veo" → por_clasificar |
| F14 | Presupuesto estacional | ❌ | Ver A.6 #3 |
| F16 | Mapa de cumplimiento 6 meses | ❌ | Ver A.6 #7 |
| F17 | Prioridad de metas, sugerir dónde guardar | 🟡 | Prioridad ✅; sugerencia de sobrante ❌ |
| F21 | Ajustar presupuesto desde Flujo | ✅ | Botón en Flujo (solo PC) |
| F22 | Cierre de hoy en Flujo › Hoy | ❌ | Ver A.3 #6 |
| P12 v4 | Presupuestos: repaso, 50/30/20, topes por mes, cómo vienes | ❌ | Solo la lista por categoría y la barra usada |
| F5 | Cierre de mes | ❌ | No hay proceso de cierre (sobrante, repaso, medalla sí se emite por mes) |
| F4 | Forecast de impacto al registrar | 🟡 | % actual sí; "a este ritmo llega a X %" no |
| R3.1 | Aviso mensual de reporte listo | ✅ | `reporte_mensual` (día 1) |
| R3.2 | Home "reporte listo" | ❌ | Ver A.2 #14 |
| T2/T3/T4 | Filtros de medio en Transacciones y Reportes; periodos en Transacciones | 🟡 | Periodos ✅; medio por cuenta, no por tipo |
| G2 | Patrón por día de la semana | ✅ | Reportes › Día de la semana |
| H8 | Curva del Libre | ✅ | Home y Flujo › Mes |
| H6/H7 | Home por niveles | ✅ | Orden del Home igual al Preview |
| N2 | Bolitas en el menú | 🟡 | Ver A.2 #17 |
| M6 | Módulos apagables | ✅ | |
| C1.3 | Regla de 48 h | ✅ | |
| C2 | ¿Me alcanza? | ✅ | |
| S1/S2 | Sugerencias con estado y "cómo se calculó" | ✅ | |
| D1.1 | Cierre del día 21:00 configurable | ✅ | Hora 18–23 en preferencias; bot "cierra el día a las 22" ✅ pero "cierre del día a las 22" (texto que la propia web sugiere) se registra como gasto (probado) |
| D1.2 | Cierre de semana | ✅ | |
| F7 | Gamificación: Liga, Medallas, Retos, Cómo ganar PL; grupos previsto | ✅ / ⏭ | Grupos ⏭ |
| F13 | Comunidad | ⏭ | Fase 2 |
| H4.6 | Mascota | ⏭ | Después |
| X1 | PWA | ✅ | |
| Planes | Free/Pro/Ultra con candados; beta todo abierto | ✅ | `services/planes.ts`, `/plan`; `/plan` por chat dice "En la beta todo está incluido" |

---

## B) WhatsApp: comandos, frases, botones, notificaciones y asistente

Probado en vivo por `/sim/send` sin Gemini. Con Gemini el modelo solo puede devolver los mismos `QueryKinds` (`understanding.ts:4`: saldo, dia, mes, 7dias, libre, pendientes, compromisos, menu, web, ayuda) e intenciones registrar/corregir/deshacer/confirmar/ayuda/otro: no amplía el catálogo de consultas.

### B.1 Comandos del menú del Preview (P:658 /menu) y del manual

| Comando | Preview | Estado | Evidencia / respuesta real |
|---|---|---|---|
| /inicio | P:642 | 🟡 | Responde el menú (`rules-parser.ts` COMMANDS `inicio` → menu), no el resumen del Home con pendientes y "Tu plata hoy" |
| /saldo | P:642 | ✅ | Disponible/Ahorrado/Total + Libre + por cuenta. Sin "Compromisos pendientes S/. x (lista)" ni botones "Ver compromisos / Ver por categoría" (tiene "Libre para gastar / Ver mes") |
| /dia | P:643 | ✅ | Hoy gastado/meta, racha, lista de gastos |
| /mes | P:643 | 🟡 | Ingresos, gastos, ahorro, libre, semáforo, presupuesto, top 3. Sin "con tarjeta 38 %", hormiga ni forecast; sin botones "Solo tarjeta / vs mes anterior / Mis metas" |
| /7dias | menú real | ✅ | agregado |
| /libre | menú real | ✅ | agregado |
| /pendientes | menú real | ✅ | agregado |
| /compromisos | menú real | ✅ | agregado |
| /web | menú real | ✅ | enlace 15 min |
| /presupuesto | P:654 | ❌ | Responde la ayuda genérica. Solo existe "armar presupuesto" (lo crea). Falta la consulta de topes por categoría con 🔴🟡🟢 y botones "Ajustar un tope / Ver 50/30/20" |
| /patrimonio | P:651 | ✅ | neto, activos, pasivos, enlace; botones Ver activos / Ver pasivos / Reportes (Preview: Forecast) |
| /prestamos | P:648 | ✅ | lista debo/me deben; vacío correcto |
| /calendario | P:646 | 🟡 | atrasados, próximos 7 días, racha. Sin la cuadrícula de bolitas por semana ni "días en verde 12/15" ni meta del día |
| /registro | P:658 | ❌ | no existe (ayuda genérica) |
| /inversiones | P:655 | ❌ | no existe |
| /forecast | P:658 | ❌ | no existe (el forecast va dentro de /mes como "a este ritmo ahorras") |
| /reporte | P:650 | 🟡 | resumen del mes con top 3, hormiga, medio, 50/30/20 y enlace. Sin menú 1-5 (Tipos, Dónde se te va, Hormiga, Tu 2026, Mandar PDF) ni respuesta por número |
| /metas | P:647 | ✅ | lista con % y aportes pendientes; botón Aportar |
| /diagnostico | P:659 | 🟡 | manda a la web; no hace las 8 preguntas por chat ni da el puntaje |
| /retos | P:653 | 🟡 | liga, PL, racha, retos en curso, cómo ganar PL. Sin ranking de grupo (⏭) ni misiones del día |
| /racha | P:653 | 🟡 | racha y récord, días en verde del mes. Sin patrón por día de semana ni botón "Reto: viernes en verde" |
| /asesor | P:652 | 🟡 | sugerencias nuevas, invitación a simular, enlace. Sin botones "Ver sugerencias / ¿Me alcanza…? / Preguntar" ni cupo de consultas |
| /tarjetas | P:649 | 🟡 | por tarjeta: deuda, a pagar, ciclo, corte. Sin botones Pagar / Mes a mes / Por persona |
| /compartidos | P:662 | ✅ | vacío con Crear espacio / Tengo un código |
| /menu, "menu", "hola", "/" | P:658 | ✅ | menú y ayuda |
| /avisos, /plan, /importar, /categorias, /cuentas, /ingreso, /novedades, /ayuda | `wa/comandos.ts` | ✅ | agregados por los módulos (no en Preview) |
| /suscripciones | R7.4 | ❌ | ayuda genérica |

### B.2 Frases de lenguaje natural de los diálogos WA_* (P:640-662)

| Frase | Diálogo | Estado | Resultado real |
|---|---|---|---|
| "café 12" | nuevo | ✅ | registra con categoría › subcategoría, cuenta, "Hoy llevas X de Y 🟢" y botones Deshacer / Cambiar categoría. Sin "Comida: te quedan 68 de 400 · a este ritmo 97 %" (sí avisa "🟡 Suscripciones al 89 %" cuando cruza umbral) |
| "50 dólares audífonos con la BBVA" + "Está bien / Fue 3.82 / Otra" | nuevo | 🟡 | registra US$ 50 ≈ S/. con tasa del env; sin preguntar la tasa ni botones (K1.2) |
| "cambia el uber a 20" | trans | ✅ | corrige por nombre |
| "no, eran 30" / "era de ayer" / "deshacer" | notif/R7.6 | ✅ | sobre el último registro |
| Foto voucher → impacto en el mes + Ok/Corregir | trans | 🟡 | OCR por Gemini (`handleImage`); sin Gemini queda "Por confirmar" y pide monto. Respuesta con impacto en %, no con "a este ritmo 127 %" |
| La misma captura otra vez → "Ya lo tenía (op. 4471) · ¿es otro?" | trans; Guía 5 | ✅ | `duplicateOf`, botones "No, es el mismo / Sí, es otro" (`bot/index.ts` kind duplicado); `Op.` en nota |
| Yape a persona → "¿Qué categoría?" Comida/Transporte/Después lo veo → Por clasificar | trans | ✅ | lista de categorías + por_clasificar; recordatorio del domingo ❌ (motor no lo genera) |
| "1 comida, 2 ropa, 3 transporte" para clasificar en lote | trans | ❌ | no existe; se clasifica uno a uno con lista |
| "solo tarjeta" / "vs marzo" tras /mes | flujo | ❌ | no entendido |
| "quiero ahorrar para Cusco, 2000 para julio" → ritmo Mensual/Semanal/Diario | metas | ✅ | "quiero ahorrar 2000 para cusco en julio" ✅; el orden "para Cusco, 2000 para julio" literal del Preview no lo acepta el regex (`modules/metas.ts:138-139`) |
| "le presté 150 a María" → ¿para cuándo? | prestamos | 🟡 | registra; en vez de preguntar fecha ofrece "Texto para recordar"; acepta "le presté 150 a María para el viernes" en el regex |
| "Carlos te devolvió 200 → préstamo recuperado, al día" (foto) | config | ✅ | "maria me pagó 50" ✅ |
| "pagué el alquiler" → propone monto del compromiso | metas/compromisos | 🟡 | con compromiso pendiente propone el monto (`proposeCommitment`); si ya está pagado pregunta el monto |
| "compromiso alquiler 1400 el 21" (texto que sugiere la web de Calendario) | web calendario | ❌ | se registra como gasto "Compromiso Alquiler 21 · S/. 1,400" (probado). Hay que crear el compromiso o quitar la sugerencia |
| Sobrante de marzo → "Sí, al fondo / Mejor a Cusco / Repartir" | metas | ❌ | sin cierre de mes (F5) |
| "mínimo" al pagar la tarjeta → interés y Pasivos | tarjetas | ❌ | ver R7.2 |
| PDF del estado de cuenta por chat → total y consumo faltante | tarjetas | ⏭ | documentos por chat → `importDocumentMessage` manda a la web; lectura PDF depende del servidor |
| "2" para elegir reporte / "Frenar Rappi / Ver categorías / Mandar PDF" | reportes | ❌ | ver /reporte |
| "¿me alcanza para el viaje a Cusco en julio?" (pregunta libre) | asesor | ❌ | sin monto no entra al regex `me alcanza` (`modules/reportes.ts:14`); sin Gemini no hay chat por WhatsApp. Con Gemini tampoco: el chat del Asesor solo está en la web (`POST /api/asesor/chat`) |
| "quiero comprarme una moto de 8,000 hoy" → simulación, 48 h | asesor | ✅ | "me alcanza una moto de 8000" ✅ con botones Esperar 48 h / Ver caminos / Asesor; la forma "quiero comprarme…" no la acepta el regex |
| "esperar 48" → recordatorio con tres caminos | asesor | ✅ | aviso `regla_48h` + decisión |
| "comprar igual" → reacomodo (meta cumplida, topes, reposición) | asesor | 🟡 | solo marca la decisión |
| "cómo se calculó" | notif | ❌ | no entendido |
| "acepto" el reto de taxis → reto medido en los cierres | notif | 🟡 | retos existen vía web/`notif:` botones; la sugerencia de reto por chat no se emite |
| "Sí, ya la hice / Hazlo tú (BCP)" transferencia por confirmar | notif | ❌ | sin seguimiento de sugerencias aceptadas |
| Foto abono sueldo → marcado recurrente día 30 | config | 🟡 | ingreso Sueldo ✅; recurrencia automática ❌ |
| "conectar mi correo" | config | ⏭ | B1 |
| "mis gastos menores a 5 soles guárdalos en hormiga" → regla + ¿aplico a lo pasado? | config; B2 | ❌ | se registró como gasto de S/. 5 (probado) |
| "no uso inversiones, sácalo" / "prende inversiones" | config | 🟡 | "no uso préstamos, sácalo" ✅ y "apaga/prende tarjetas" ✅ (`modules/notificaciones.ts:127`); "inversiones" no es módulo |
| "¿cómo voy este mes comparado con el anterior?" (Free → candado) | free | ❌ | no hay comparación ni candado por chat (beta abierta) |
| Onboarding: "hola" → Fijo/Varía → bancos → marcar "para guardar" | onboarding | ✅ | flujo por chat probado en tests `onboarding.test.ts` |
| Compartidos: foto de cuenta compartida → reparto 50/50, "Es solo mío / Otro reparto" | compart | 🟡 | `sharedAccountQuestion` en `modules/compartidos.ts` existe; "comparte el último con brenda 50/50" ✅ cuando hay miembro |
| Consumo de la adicional (mamá) → gasto tuyo con etiqueta y tope de aviso | compart | ✅ | `cardQuestion`, tope de aviso en tarjeta adicional |
| Varios en un mensaje "café 12, taxi 18 y almuerzo 25 con la tarjeta" | ayuda | ✅ | lista + "Sí, los 3 / Corregir uno / Después" |
| "2 polos a 30" cantidad × precio | código | ✅ | pregunta total o c/u |
| "saqué 200 del cajero", "pasé 500 a ahorro", "me pagaron 3500 sueldo" | ayuda | ✅ | |
| "saldo yape 350" | menú | ✅ | |
| "armar presupuesto" | onboarding | ✅ | 50/30/20 |
| "invita a brenda", "código ABCDEF" | compartidos | ✅ | |
| "silencia / activa el cierre del día", "cierra el día a las 22" | notificaciones | ✅ | ojo: "cierre del día a las 22" (con "del") falla |
| "modo discreto" | R7.1 | ❌ | |
| "netflix subió a 35" → ¿Desde cuándo? | R7.3 | ❌ | registra gasto |
| "qué pagos vienen" | R7.5 | ❌ | |
| "pagué 1000 de la black" → saldo con interés + Pagar el resto / Ok | R7.2 | 🟡 | registra la transferencia; sin aviso |
| "mándame los gastos de abril con la black en pdf" | R7.10 | ❌ | |
| "no me preguntes para registrar gastos, pero sí para mover plata" | R7.8 | ❌ | |
| "tengo una moto de 6,000" (agregar bien al patrimonio por chat) | P:662 patrimonio vacío | ❌ | "No encontré la cuenta 'una moto de'" |

### B.3 Botones y listas

| Elemento | Estado | Evidencia |
|---|---|---|
| Límite 3 botones, títulos ≤ 20, listas ≤ 10 filas | ✅ | `MAX_BUTTONS`, `categoryList` paginada (`cat`/`catp`), `optionsOf` |
| Respuesta numerada "1/2/3" o por título cuando no hay interactivos (Twilio) | ✅ | `mapTextToButton` |
| "Si tocas dos botones seguidos vale el último" | ✅ | `/novedades` v0.2 |
| Botones de las consultas (Libre, Ver mes, Compromisos, 7 días) | ✅ | `query()` |
| Botones Deshacer / Cambiar categoría tras registrar | ✅ | `replyRegistered` |
| Lista de cuentas para agregar (`acc:add`) | ✅ | `/cuentas` |
| Botones del Preview que no existen: "Confirmar pendientes / Ver sugerencias / Pagar Black" (/inicio), "Solo tarjeta / vs marzo / Mis metas" (/mes), "Pagar Black / Mes a mes / Por persona" (/tarjetas), "Frenar Rappi / Ver categorías / Mandar PDF" (/reporte), "Ver la rueda" (/diagnostico), "Reto: viernes en verde" (/racha) | ❌ | |

### B.4 Notificaciones automáticas (motor `modules/notificaciones-motor.ts`, despacho con ventana de 24 h)

| Aviso | Preview | Estado | Evidencia / qué falta |
|---|---|---|---|
| Cierre del día (21:00 configurable; cuenta hasta 23:59) | P:657 | ✅ | `cierre_dia` (`:110`), hora en prefs; botones "Ver el día / Mis 7 días" no, pero sí opciones `notif:` |
| Cierre de semana (domingo 20:00; mejor/peor día, hormiga, bolitas) | P:657; D1.2 | ✅ | `cierre_semana` (`:162`) |
| Pagos próximos (1 día antes) y atrasados | P:722 | ✅ | `pago_proximo`, `pago_atrasado` (`:214-231`) |
| Alertas de presupuesto 70/90 (60/80 si ingreso variable) | P:654, 722 | ✅ | `presupuesto` al cruzar umbral (`:347`), umbrales por `income_variable` |
| Reporte mensual listo (día 1) | P:657; R3.1 | ✅ | `reporte_mensual` (`:253`) |
| Aporte a metas (toca aportar) | módulo | ✅ | `meta_aporte` (`:302`) |
| Regla 48 h (gasto grande / decisión en espera) | P:657; C1.3 | ✅ | `regla_48h` (`:360`) y recordatorio de decisión |
| Medalla del mes / récord de racha / PL | P:512 "Subiste a Inversor III", "¡7 días en verde!" | 🟡 | `medalla` (`:287`), `racha_record` dentro del cierre (`:87-96`); sin aviso de cambio de liga |
| "N sugerencias nuevas del coach" | P:657 | ❌ | no se emite |
| "3 sugerencias esperan tu ok · Aplicar las 3" | P:657 | ❌ | |
| Sugerencia de reto por chat ("mantén taxis en 30") | P:657 | ❌ | |
| Seguimiento "aceptaste pasar 300 al fondo, no veo la transferencia" | P:657 | ❌ | |
| Domingo: "3 por clasificar, responde 1 comida 2 ropa…" | P:645 | ❌ | no se emite |
| "Hoy cerró tu Black, ¿coincide?" | P:649 | ❌ | |
| "Brenda registró Mercado S/. 86" | P:512 | ❌ | sin aviso de actividad del espacio compartido |
| "Carlos te paga en 3 días" | P:622 | ❌ | sin recordatorio de cobro de préstamos |
| Sueldo no llegó en la fecha esperada | P:723 | ❌ | |
| Tope estacional en diciembre | P:654 | ❌ | depende de F14 |
| "Tu repaso de marzo está listo" | P:512 | ❌ | depende de F5/P12 |

### B.5 Asistente global "Pregúntale" (web y celular) — A1, R7.7, R7.8

Lo que debía hacer según el Preview (P:132-145 estilos, P:158/172 barra y buscador, P:733-742 askConv, P:737 conversación de ejemplo) y el Tablero A1:
1. Llevarte a una pantalla ("dame el flujo del mes" → Flujo › Mes con filtro).
2. Responder con una tarjeta ("¿cuánto gasté hoy?" → S/. 45 de 75 + lista de 3 gastos + "Ver en Transacciones").
3. Registrar y confirmar ("registra 25 de almuerzo con Yape" → "¿Confirmo?" Sí / Cambiar categoría / Cancelar).
4. Dos chips cuando duda ("¿cuál semestre?").
5. Pasar a Asesor IA cuando se alarga.
6. Mismas intenciones que el WhatsApp; voz (🎙️) además de texto.
7. R7.7: varias cosas en un mensaje → tarjeta de cambios con las que mueven plata marcadas, Aprobar los 2 / Rechazar / Solo uno, luego Deshacer los 2 / solo uno.
8. R7.8: respetar la preferencia de qué hace solo y qué pregunta.

Lo que hay hoy (`apps/web/components/Shell.tsx`, hoja "🎙️ Pregúntale a LucaBot"): aviso "Pronto: pregúntale aquí. Mientras, escríbele por WhatsApp", un input cuyo botón Enviar está `disabled`, y tres atajos fijos (Flujo del mes, ¿Cuánto gasté hoy?, Transacciones). No hay endpoint en el API para que la web mande texto al mismo entendimiento del bot (`Bot.understand` es privado y solo se usa desde el webhook/sim).

Veredicto: **sí debía responder preguntas y registrar; hoy solo tiene atajos → ❌ Falta** (los 8 puntos). Es el hueco más grande entre Preview y código en la web. Tamaño: grande (endpoint `POST /api/asistente` que reutilice `parseByRules`/Gemini + acciones, hoja con conversación, tarjetas por tipo de respuesta, confirmación antes de modificar y tarjeta de cambios R7.7; la voz puede ir después).

---

## C) Resumen numérico y prioridades

### C.1 Conteo por área (filas de la sección A y B)

| Área | ✅ | 🟡 | ❌ | ⏭ | Total |
|---|---|---|---|---|---|
| A.1 Onboarding | 6 | 6 | 2 | 1 | 15 |
| A.2 Home | 10 | 3 | 3 | 1 | 17 |
| A.3 Flujo de caja | 7 | 9 | 5 | 0 | 21 |
| A.4 Transacciones | 8 | 3 | 3 | 1 | 15 |
| A.5 Nuevo gasto | 5 | 3 | 3 | 0 | 11 |
| A.6 Presupuestos | 2 | 3 | 4 | 0 | 9 |
| A.7 Calendario | 6 | 2 | 3 | 0 | 11 |
| A.8 Compartidos | 9 | 1 | 1 | 1 | 12 |
| A.9 Metas | 5 | 2 | 4 | 0 | 11 |
| A.10 Préstamos | 2 | 4 | 1 | 0 | 7 |
| A.11 Tarjetas | 4 | 6 | 2 | 0 | 12 |
| A.12 Patrimonio | 3 | 1 | 1 | 0 | 5 |
| A.13 Asesor IA | 8 | 2 | 1 | 0 | 11 |
| A.14 Reportes | 7 | 7 | 1 | 0 | 15 |
| A.15 Gamificación | 5 | 4 | 1 | 1 | 11 |
| A.16 Notificaciones | 3 | 4 | 1 | 0 | 8 |
| A.17 Configuración | 6 | 7 | 2 | 3 | 18 |
| A.18 Diagnóstico | 3 | 1 | 0 | 0 | 4 |
| A.19 Vista Free | 0 | 2 | 0 | 1 | 3 |
| A.20 Más y navegación | 5 | 1 | 0 | 0 | 6 |
| A.21 Decisiones del Tablero | 15 | 11 | 13 | 3 | 42 |
| B.1 Comandos | 13 | 9 | 5 | 0 | 27 |
| B.2 Frases naturales | 18 | 10 | 17 | 2 | 47 |
| B.3 Botones y listas | 6 | 0 | 1 | 0 | 7 |
| B.4 Notificaciones automáticas | 7 | 1 | 11 | 0 | 19 |
| B.5 Asistente global | 0 | 0 | 1 | 0 | 1 |
| **Total** | **163** | **102** | **86** | **14** | **365** |

Lectura rápida: lo estructural (pantallas, rutas, módulos, comandos base, registro por chat, cierres, 48 h, compartidos) está. Lo que falta se concentra en cuatro frentes: (1) el asistente global de la web, (2) Presupuestos "inteligentes" (repaso, estacional, 6 meses, cierre de mes), (3) la capa de avisos y sugerencias proactivas del coach, y (4) las 10 decisiones R7 (solo R7.6 y R7.9 están a medio camino; R7.1/R7.2/R7.7 parciales; R7.3/4/5/8/10 sin empezar).

### C.2 Prioridad para la beta de pareja (Brandon y Brenda)

Criterio: lo que dos personas que registran a diario por WhatsApp y miran la web juntos van a tocar primero. Tamaños: chico < 1 h de agente · mediano 1-4 h · grande > 4 h.

| Prio | Qué construir | Por qué primero | Tamaño |
|---|---|---|---|
| 1 | Corregir las frases que hoy se registran como gasto por error: "cierre del día a las 22", "compromiso alquiler 1400 el 21", "netflix subió a 35", "mis gastos menores a 5…" (al menos que no creen un gasto) | Pierden confianza en el primer uso; dos son textos que la propia web sugiere | chico |
| 2 | /presupuesto por chat (topes con 🔴🟡🟢 + 50/30/20) y /inicio con el resumen del Home | Es la consulta diaria de la pareja; hoy devuelve la ayuda | chico |
| 3 | Asistente global "Pregúntale" en web: endpoint que reutilice el entendimiento del bot + hoja con respuesta en tarjeta, navegación y registro con confirmación (A1, base de R7.7) | Único canal de la web para hablarle; hoy es un "Pronto" | grande |
| 4 | Calendario: crear/editar compromiso desde la web (Más/Calendario) y edición de recurrente con alcance (R7.3) | Alquiler, Netflix, cuotas: lo primero que una pareja mete y cambia | mediano |
| 5 | R7.4 Suscripciones con estimado anual + /suscripciones; R7.5 "Próximos 30 días" + "qué pagos vienen" | Vista de la quincena que decide si alcanza | mediano |
| 6 | Home: tarjeta "Reporte listo" (R3.2), línea "N sugerencias nuevas", badges en barra inferior | Cierra el ciclo mensual y lleva al coach | chico |
| 7 | Flujo › Hoy: tarjeta Cierre de hoy (F22) y "vs periodo anterior" en Flujo | Es la comparación que Brenda y Brandon se preguntan ("¿fue peor que la semana pasada?") | mediano |
| 8 | Toggle "Incluir mi parte de compartidos" en Flujo + bloque Movimientos entre cuentas | Sin esto el Flujo personal de cada uno no cuadra con el espacio compartido | mediano |
| 9 | Tipo de cambio editable (K1.2) y botón foto del recibo en web | Compras en dólares y recibos sin pasar por WhatsApp | chico + mediano |
| 10 | Presupuestos: 50/30/20 en la pantalla, agrupar por tipo (Obligatorios/Necesarios/Discrecionales/Ahorro) y "+ Poner tope" | Ordena la pantalla como el Preview sin tocar el modelo | mediano |
| 11 | Tarjetas: Mínimo con interés + "Lo que pasa al siguiente ciclo" + aviso de corte (R7.2) y aviso "pagué 1000 de la black" | La Black de Brandon es el caso real del Preview | mediano |
| 12 | Avisos faltantes del coach: sugerencias nuevas, domingo por clasificar, actividad del espacio compartido ("Brenda registró…"), cobro de préstamo | Son los que hacen que el bot "hable solo" | mediano |
| 13 | Presupuestos inteligentes: repaso del mes anterior (P12), topes por mes (F14), "cómo vienes" 6 meses (F16), cierre de mes con sobrante (F5) | Valor alto pero necesita 2-3 meses de datos para lucir | grande |
| 14 | Reportes: "Dónde se te va" (top comercios ya calculado en core), "Tu 2026", PDF (R7.10) y etiqueta "corregido por WhatsApp" (R7.6) | Útil a fin de año; el PDF también cubre Transacciones | mediano (comercios) · grande (anual + PDF) |
| 15 | Metas: gráfico real vs plan, historial de aportes, "Simular adelanto" → Asesor | Mejora la pantalla, no bloquea el uso | mediano |
| 16 | R7.1 ojo en cabecera + "modo discreto" por chat; R7.9 BankBadge en selector y Home | Cosméticos pero aprobados el 27/12 | chico |
| 17 | R7.8 Configuración › Asistente | Depende del asistente global (3) | mediano |
| 18 | Gamificación: misiones del día, racha de registro, familias de medallas; Préstamos: gráfico de reducción; Inversiones como módulo | Pueden esperar a después de la beta | grande |

---

## D) Inconsistencias Preview ↔ código que son "distinto", no "falta"

| # | Dónde | Preview | Código | Nota |
|---|---|---|---|---|
| 1 | Flujo, Transacciones, Reportes | Filtro de medio por tipo: Todos / Débito / Crédito / Efectivo / Yape | Chips por cuenta concreta (`?account=`) | Con dos cuentas BCP el filtro por tipo del Preview las junta; el actual las separa |
| 2 | Presupuestos | Grupos Necesidades (Obligatorios · Necesarios) / Gustos (Discrecionales) / Ahorro | Grupos "Variables · lo que puedes mover" / "Fijos · compromisos" | El modelo ya guarda necesidad/gusto y fijo/variable por categoría |
| 3 | Reportes | Pestañas: Tipos y categorías · Dónde se te va · Hormiga · Tu 2026 | Pestañas: Gastos · Ingresos · Transferencias · Hormiga · Por dónde pagas · 50/30/20 · Día de la semana | Por dónde pagas y 50/30/20 en el Preview están en Flujo; Día de la semana en Gamificación › Retos |
| 4 | Reportes tabla | Columna "% ing." (del ingreso) y filas Ingreso real / Tasa de ahorro | Columna "% del total" | |
| 5 | Home › Compromisos y Pendientes › pago de tarjeta | "ver todos" → Calendario; Pago Black → Tarjetas | → `/mas#compromisos` | El Preview no tiene pantalla "Compromisos" aparte; vive en Calendario |
| 6 | Home › Tu plata hoy | Total "con inversiones" → Patrimonio | Total "disponible + ahorrado" → Cuentas | |
| 7 | Home › FAB | Hoja con 4 opciones (gasto, ingreso, transferencia, ¿me alcanza?) | Abre el formulario (pestañas gasto/ingreso/transferencia) | Falta solo la 4.ª opción |
| 8 | Onboarding | Pasos: celular → código → perfil → monedas → modo → perfil inicial → cuentas → saldos → ingreso → meta → diagnóstico → plan → listo | Pasos: hola → tú → perfil → cuentas → saldos → ingreso → pagos fijos → presupuesto 50/30/20 → meta → correo → listo | Agrega fijos y presupuesto; quita SMS, monedas, modo, diagnóstico y plan |
| 9 | Préstamos | Pestañas Por persona / Debo / Me deben; KPIs Debo, Me deben, Próxima cuota, Libre de deuda | Seg Me deben / Debo + chips por persona; KPIs Me deben, Debo, Próxima fecha, Personas | |
| 10 | Tarjetas KPI | Por pagar / Cuotas / Próximo pago / Con tarjeta este mes (%) | Por pagar / Cuotas / Próximo pago / Deuda total | |
| 11 | Gamificación ligas | Aprendiz, Ahorrador, Estratega, Inversor (I-II-III), Élite, Magnate; hero "Inversor III · 7,250 PL" | Aprendiz 0-500, Ahorrador 500-1500, …, Élite 12,500-25,000, Magnate 25,000+ sin sub-niveles | |
| 12 | Gamificación PL | Día verde +10, registro +5, 7 verdes +30, semana sin hormiga +20, presupuesto del mes +80, ahorro 20-30 % +80, deudas a tiempo +60, meta +150, fin de semana ×1.5 | Registro +2, día verde +10, semana verde +50, armar presupuesto +80, cumplir presupuesto +80, pago a tiempo +20, reto +20, récord +30, meta +200; sin ×1.5 ni "semana sin hormiga" ni "tasa de ahorro" | |
| 13 | Gamificación medallas | 24 medallas por familia y nivel | 5 medallas mensuales por desempeño | |
| 14 | Retos | Viven en Asesor IA › Sugerencias (aceptar un consejo lo convierte en reto) | Viven en Gamificación › Retos y se crean a mano | |
| 15 | Notificaciones › Avisos | Agrupados por día (Hoy / Ayer / Domingo) | Filtros por tipo (Todos / Sin leer / Cierres / Pagos / Presupuesto / Otros) | |
| 16 | Configuración menú | 11 entradas incl. Cuentas y tarjetas, Categorías y reglas, Correos, Importar | 8 secciones; Cuentas, Categorías e Importar son pantallas del menú Más | |
| 17 | Módulos apagables | Tarjetas, Préstamos, Inversiones, Compartidos, Metas, Reportes; fijos: Home, Flujo, Trans., Presupuestos, Calendario, Asesor, Notificaciones | Metas, Calendario, Préstamos, Tarjetas, Patrimonio, Reportes, Asesor, Gamificación, Compartidos, Importar; fijos incluyen Categorías, Configuración, Plan, Cuentas | Calendario y Asesor se pueden apagar en el código y no en el Preview |
| 18 | Menú Más | No existe "Pronto en LucaBot" | Sección "Pronto" cuya lista ya está toda construida (se filtra sola y queda vacía o muestra "Préstamos y tarjetas") | Conviene quitarla o actualizarla |
| 19 | Calendario mapa de rachas | 12 meses, pestañas Presupuesto / Registro | 26 semanas, solo presupuesto | |
| 20 | Calendario | Sin bloque "Atrasados" | Bloque "Atrasados" con Pagar/Posponer | Mejora del módulo |
| 21 | Metas | Sin Pausar/Reanudar/Completar | Con esas acciones | Mejora del módulo |
| 22 | /inicio | Resumen tipo Home | Menú | |
| 23 | /reporte | Menú numerado 1-5 | Resumen directo + botones Hormiga / Patrimonio / Asesor | |
| 24 | /saldo botones | Ver compromisos / Ver por categoría | Libre para gastar / Ver mes | |
| 25 | /patrimonio botones | Ver activos / Ver pasivos / Forecast | Ver activos / Ver pasivos / 📋 Reportes | |
| 26 | Nuevo gasto web | Monedas PEN / USD / EUR | PEN / USD | |
| 27 | Gamificación título | "Gamificación" (web) / "Tu progreso" (celular) | "🏆 Tu progreso" en ambos | |
| 28 | Bot: nombre del pago de tarjeta | "Pago de tarjeta" | Responde "✅ Pago de · S/. 1,000 · Débito BCP → Crédito BBVA Black" (se pierde la palabra "tarjeta" al limpiar el comercio) | Bug menor de texto, no de registro |
| 29 | Sidebar web | Inversiones entre Patrimonio y Asesor | Sin Inversiones; con "Más" al final | |
| 30 | Diagnóstico acciones | Cada acción con PL (+40, +35, +20) | Sin PL | |

---

## Notas de método

- Entorno de prueba: API en 4300 con `WA_TRANSPORT=fake`, `ACCESS_MODE=abierto`, sin `GEMINI_API_KEY`; todas las frases se evaluaron contra `rules-parser.ts` y los módulos del bot. Con Gemini mejora la extracción de comercio/monto y la lectura de fotos, pero el catálogo de consultas y acciones es el mismo (ver `understanding.ts`).
- Los datos de prueba quedaron modificados en la BD local `lucabot` del usuario 51999000001 (gastos, préstamo a "Maria", meta "Cusco", espacio "Brandon y Brenda", tarjetas apagadas y prendidas): son datos de desarrollo, no de producción.
- No se tocó código. El proceso de la API en 4300 quedó levantado porque la herramienta bloqueó el cierre del proceso; se puede detener con `pkill -f "apps/api/dist/server.js"`.
