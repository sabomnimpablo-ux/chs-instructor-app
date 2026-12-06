# Relevamiento Técnico — Traspaso de Apps Script (`gas_bot`) a App de Instructor

> **Fecha de relevamiento:** 06/12/2026  
> **Propósito:** Documentar la arquitectura real, esquemas de datos, flujos de negocio, automatizaciones y restricciones del sistema actual en Google Apps Script + Google Sheets para evaluar la construcción de la app móvil de instructor (AppSheet vs. PWA) con foco inicial en **Asistencia**, **Caja** e **Información**.  
> **Política de privacidad aplicada:** Este documento contiene exclusivamente esquemas, nombres de pestañas/columnas, tipos, fórmulas genéricas, lógica de negocio y nombres simbólicos de variables o integraciones (cero PII, cero importes reales, cero credenciales o IDs secretos).

---

## 1. Mapa del proyecto

### 1.1 Ubicación, versionado y configuración de runtime
- **Ruta local del proyecto principal:** `c:\Users\gilme\Desktop\Segretaria\scripts\gas_bot\`
- **Herramienta de deploy:** **`clasp`** (configurado en `.clasp.json`, con despliegues versionados manteniendo fija la URL pública `/exec` vía `clasp update-deployment`; versión funcional vigente `v8.11`).
- **Control de versiones Git:** **No utiliza Git** (no existe repositorio `.git` en el workspace).
- **Proyectos Apps Script hermanos (separados, fuera de alcance directo):**
  - `c:\Users\gilme\Desktop\Segretaria\scripts\gas_chs_internacional\` (tablero/gestión internacional sin PII).
  - `c:\Users\gilme\Desktop\Segretaria\scripts\gas_mendoza\` (sistema espejo para la red de Argentina).
- **Manifiesto (`appsscript.json`):**
  - `runtimeVersion`: `"V8"`
  - `timeZone`: `"Europe/Rome"`
  - `exceptionLogging`: `"STACKDRIVER"`
  - `webapp`: `{ "executeAs": "USER_DEPLOYING", "access": "ANYONE_ANONYMOUS" }` (necesario para servir tarjetas y formularios públicos sin login Google; el `Tablero` privado valida un PIN en backend).

### 1.2 Inventario completo de archivos (`23` archivos en `scripts/gas_bot/`)

| Archivo | Tamaño / Líneas | Resumen en 1 línea |
|---|---:|---|
| `.clasp.json` | 196 B | Configuración local de vinculación con el proyecto de Google Apps Script (`clasp`). |
| `appsscript.json` | 10 L | Manifiesto V8, zona horaria `Europe/Rome`, logging Stackdriver y permisos de WebApp pública (`USER_DEPLOYING` / `ANYONE_ANONYMOUS`). |
| `01_Config.gs` | 94 L | Constantes globales, referencias simbólicas a planillas/archivos Drive, teclado Telegram, perfil público (`PABLO_PROFILE`) y lectura segura de `SEG_BOT_TOKEN`. |
| `02_Telegram.gs` | 629 L | Webhook `doPost` de Telegram con deduplicación (`LAST_UPDATE_ID`), control de acceso (`ALLOWED_USER_ID`), comandos rápidos, flujo de gastos/cobros y router de callbacks inline. |
| `03_Dojang_Sheets.gs` | 375 L | Helpers núcleo de Sheets para menú de alumnos/stock, lectura/escritura de `CAJA` y `MOVIMENTI`, y sincronización numérica sin PII hacia `CHS_INT_SHEET_ID`. |
| `04_Gemini_IA.gs` | 402 L | Agente conversacional Gemini con armado de contexto vivo, 12 herramientas ejecutables (`CREATE_CALENDAR_EVENT`, `RECORD_ATTENDANCE`, `UPDATE_CAJA`, etc.), transcripción de audios `.ogg` y lectura de fotos. |
| `05_Calendar_Gmail_Drive.gs` | 897 L | Integraciones con Google Calendar (lectura/alta/baja), Gmail (búsqueda/resumen/envío), Drive Markdown (`FILE_IDS.*`), espejo de `CAJA` a Drive, radar de vuelos y envío de PDFs a Telegram. |
| `06_Cumpleanos.gs` | 370 L | Detección de cumpleaños en `ALUNNI_AREZZO`, rutina matutina silenciosa (`08:00`), previa nocturna (`22:30`) e instalador de triggers por tiempo (`setupDailyBirthdayTrigger`). |
| `07_WebApp.gs` | 721 L | Router `doGet` que sirve las 9 vistas públicas (tarjetas digitales y formularios HTML) o el `Tablero` privado con PIN, además de plantillas de WhatsApp. |
| `07b_BrandAssets.gs` | 12 L | Devuelve el Data URI Base64 del logotipo oficial para incrustar en HTML/PDF sin depender de URLs externas. |
| `07c_MaterialAssets.gs` | 22 L | Mapa de imágenes Base64 de artículos e indumentaria para el catálogo digital (`?page=materiale`). |
| `08_Cuotas.gs` | 350 L | Lectura del catálogo `PLANES`, alertas de vencimientos de `CUOTAS` agrupadas por familia y motor único `executeRegisterAbbonamento` (actualiza `CUOTAS`, `MOVIMENTI`, `CAJA`, Drive y `STOCK_AREZZO`). |
| `09_Tablero_API.gs` | 873 L | Backend autenticado por PIN (`apiPersonalLogin`, `apiPersonalRefresh`, `apiPersonalAction`, `apiPersonalChat`, `apiDownloadDrivePdf`) con `LockService` y caché de idempotencia por `reqId`. |
| `10_Asistencia.gs` | 730 L | Motor de asistencia de los 8 turnos oficiales: armado de roster desde `ALUNNI_AREZZO`, detección automática por horario, escritura atómica en `PRESENZE`, matriz `ASISTENCIA_MES`, rachas de faltas y carga por voz. |
| `11_Examen.gs` | 1945 L | Gestión integral de exámenes (`ESAME_EVENTOS`, `ESAME_ISCRITTI`, `ESAME_DOMANDE_PRIV`): lista blanca, lookup público tolerante a errores, generación de PDF *Domanda*, promoción de cinturones y cola `ASD_OUTBOX`. |
| `12_Formularios.gs` | 928 L | APIs públicas de admisión ASD (`iscrizione_form`) y reserva de prueba (`prova_form`), subida privada de certificados médicos a Drive, emails de confirmación y sincronización agregada para marketing. |
| `13_Materiale.gs` | 547 L | Gestión del catálogo `CATALOGO_MATERIAL`, interruptor de precios (`MATERIAL_SHOW_PRICES`) y recepción de solicitudes internas de equipamiento (`PEDIDOS_MATERIAL`). |
| `14_ASD_Bridge.gs` | 279 L | Puente de solo lectura hacia la planilla externa de `ASD-Control` (pestaña `Soci`, caché 10 min, semáforo GDPR) y gestor de la cola saliente `ASD_OUTBOX`. |
| `Tablero.html` | ~170 KB | SPA móvil/web protegida con PIN (barra inferior tipo app y 9 pestañas operativas: Hoy, Lista, Examen, Caja, Alumnos, Cuotas, Stock, Chat IA, Mendoza). |
| `ProvaForm.html` | ~24 KB | Formulario público para solicitar encuentro conoscitivo / clase de prueba en las 3 sedes sin prometer gratuidad indebida ni exponer precios. |
| `IscrizioneForm.html` | ~42 KB | Formulario público de solicitud de admisión a socio ASD e inscripción a cursos (con sección menor/tutor, carga de certificado médico y consentimientos GDPR). |
| `EsameForm.html` | ~55 KB | Formulario público de inscripción a examen con pre-verificación por nombre y generación automática de *Domanda* legal en PDF. |
| `Materiale.html` | ~46 KB | Catálogo público de Doboks y protecciones con calculadora interactiva de talles y solicitud de reserva sin carrito ni pago online. |

---

## 2. Estructura del Google Sheet (`Database 2026 (Risposte)`)

- **Libro principal:** `Database 2026 (Risposte)` (referenciado por `DATABASE_SHEET_ID`).
- **Propiedades del libro:** `locale: it_IT` (coma decimal `,` y separador `;` en fórmulas), `timeZone: Africa/Ceuta` *(mismo huso horario CET/CEST que `Europe/Rome`, aunque conviene unificarlo a `Europe/Rome`)*.
- **Cantidad de pestañas:** **17 pestañas activas** en el libro + **1 pestaña bajo demanda** (`ASD_OUTBOX`, creada automáticamente por `14_ASD_Bridge.gs` cuando se encola un pago de examen).
- **Rangos protegidos actuales:** **0** en todas las pestañas.

### 2.1 Resumen rápido de aptitud para AppSheet / PWA

| Pestaña | Filas típicas | Clave única (`Key`) | Tipo de tabla | ¿Apta para AppSheet directo? |
|---|---:|---|---|---|
| `ALUNNI_AREZZO` | ~46 | `ID` (`AR-XXX`) | Maestra relacional | Solo lectura (el bot lee por índice fijo; no tiene email) |
| `CUOTAS` | ~53 | `ID` (`AR-XXX`) en filas de alumno | **Híbrida rota** (alumnos + fila `GASTO` + bloque `RESUMEN`) | **No** sin separar alumnos del resumen |
| `CAJA` | ~9 | Ninguna | **Cuadro fijo llave-valor** (filas 2–10 fijas) | **No** (no es tabla de registros) |
| `MOVIMENTI` | ~59+ | **Ninguna** (usa número de fila + fecha/tipo) | Ledger transaccional | Riesgoso sin columna `ID_Movimiento` |
| `PRESENZE` | ~59+ | **Ninguna** (usa `Data+Turno+ID`) | Registro de asistencia | **No** (`10_Asistencia.gs` ejecuta `clearContents()` total) |
| `ASISTENCIA_MES` | ~59 | Ninguna | **Reporte visual dinámico** (`sh.clear()` cada guardado) | **No** (se destruye y reconstruye entera) |
| `PLANES` | ~10 | `Codigo` | Catálogo maestro | Sí (lectura) |
| `STOCK_AREZZO` | ~30 | **Ninguna** (usa número de fila) | Inventario mixto | Riesgoso sin `ID` |
| `PROVE_PRENOTATE` | Variable | `Prova ID` (`PRV-2026-XXX`) | Leads / pruebas | Sí (con precaución por índices fijos) |
| `ISCRIZIONI_PRIV` | Variable | `Domanda ID` (`ISC-2026-XXX`) | Admisiones GDPR | No recomendado en app abierta (datos Art. 9) |
| `ESAME_EVENTOS` | ~6 | Ninguna | **Doble tabla** (fila 2 config + fila 4+ gastos) | **No** (doble cabecera en misma hoja) |
| `ESAME_ISCRITTI` | ~20 | Compuesta (`Fecha Examen` + `ID Alumno`) | Inscriptos a examen | Parcial (faltaría ID único simple) |
| `ESAME_DOMANDE_PRIV` | ~15 | `Domanda ID` (`DOM-2026-XXX`) | Formularios examen GDPR | No recomendado en app abierta (datos Art. 9) |
| `CATALOGO_MATERIAL` | ~11 | `ID` | Catálogo público | Sí (lectura; ya replicada en prototipo AppSheet) |
| `PEDIDOS_MATERIAL` | ~9 | `Pedido ID` (`MAT-2026-XXX`) | Pedidos de material | Sí (lectura/estado) |
| `RETE_ARGENTINA` | ~7 | `Istruttore` (salvo fila final `TOTALE`) | Resumen externo | Solo lectura (filtrar fila total) |
| `Risposte del modulo 1` | ~19 | Ninguna (`Timestamp`) | Respuestas históricas Google Forms | Solo archivo histórico |
| `ASD_OUTBOX` *(bajo demanda)* | Variable | `Concepto` (clave idempotente) | Cola hacia ASD-Control | No tocar manualmente |

---

### 2.2 Detalle columna por columna de cada pestaña

#### 1. `ALUNNI_AREZZO` *(20 columnas `A–T`, fila 1 congelada)*
Maestro único del alumnado en Arezzo. **No tiene columna específica de Email** (a veces se anota como texto en `S`).

| Col | Encabezado (Fila 1) | Tipo de dato | Origen del valor |
|---|---|---|---|
| `A` (1) | `ID` | Texto (`AR-XXX`) | **Clave única (`Key`)**. Autogenerado secuencial por `09_Tablero_API.gs` / `12_Formularios.gs` o manual. |
| `B` (2) | `Cognome e Nome` | Texto | Manual, `12_Formularios.gs` o `09_Tablero_API.gs` (`ADD_STUDENT`/`UPDATE_STUDENT`). |
| `C` (3) | `Nome Breve` | Texto | Primer token del nombre; generado por Apps Script o manual. |
| `D` (4) | `Sede` | Texto | Manual, `12_Formularios.gs` o Tablero (`Paso Pa'Lante`, `Panta Sport`, `Gold Star Gym`). |
| `E` (5) | `Turno` | Texto | Manual, `12_Formularios.gs` o Tablero (soporta múltiples turnos separados por `+`). |
| `F` (6) | `Grado / Cintura` | Texto | Manual, Tablero o promoción automática de `11_Examen.gs` (`examCloseAndPromote`). |
| `G` (7) | `Stato` | Texto | Manual, Tablero o `12_Formularios.gs` (`Attivo`, `Inattivo`, `Istruttrice`). |
| `H` (8) | `Modalità Pagamento` | Texto | Manual, Tablero o `12_Formularios.gs`. |
| `I` (9) | `Data di Nascita` | Fecha / Texto `@` (`dd/MM/yyyy`) | Manual, Tablero o `12_Formularios.gs`. |
| `J` (10) | `Età` | Número | Manual o calculado al enviar `iscrizione_form` / `esame_form`. |
| `K` (11) | `Codice Fiscale` | Texto | Manual, `12_Formularios.gs` o `11_Examen.gs`. |
| `L` (12) | `Cellulare` | Número / Texto `@` | Manual, Tablero o formularios web. |
| `M` (13) | `Contatto Emergenza` | Texto / Número | Manual o formularios web. |
| `N` (14) | `Salute / Note Mediche` | Texto (Art. 9 GDPR) | Manual o formularios web. |
| `O` (15) | `Indirizzo` | Texto | Manual o formularios web. |
| `P` (16) | `Certificato Medico` | Texto | Manual, Tablero o formularios (`Consegnato...`, `Da consegnare...`, `Esente 0-6 anni`). |
| `Q` (17) | `Tesseramento UISP` | Texto | Manual, `12_Formularios.gs` o `11_Examen.gs`. |
| `R` (18) | `Stato Quota Nov 2026` | Texto | Manual o valor inicial en alta (`Nuovo iscritto`). |
| `S` (19) | `Note / Famiglia` | Texto | Manual o construido por `12_Formularios.gs` (datos tutor/email). |
| `T` (20) | `Passaporto Sportivo` | Lista desplegable (**única Validación de Datos viva**) | Manual, Tablero o `11_Examen.gs`. Opciones: `Consegnato in palestra`, `Da consegnare in palestra`, `Pagato (in arrivo)`, `Da richiedere`, `Da rinnovare`, `In attesa verifica`. |

#### 2. `PRESENZE` *(7 columnas `A–G`, fila 1 congelada)*
Base transaccional de asistencia. **No posee columna ID de registro**; su clave lógica compuesta es `Data + Turno + ID Allievo`.

| Col | Encabezado (Fila 1) | Tipo de dato | Origen del valor |
|---|---|---|---|
| `A` (1) | `Data` | Texto fecha (`YYYY-MM-DD`, formato `@`) | Escrito por `10_Asistencia.gs` (`saveAttendanceSession`). |
| `B` (2) | `Sede` | Texto | Escrito por `10_Asistencia.gs` desde `ATTENDANCE_GROUPS`. |
| `C` (3) | `Turno` | Texto | Escrito por `10_Asistencia.gs` desde `ATTENDANCE_GROUPS`. |
| `D` (4) | `ID Allievo` | Texto (`Ref` lógico -> `ALUNNI_AREZZO.ID`, o literal `"PRUEBA"`) | Escrito por `10_Asistencia.gs`. |
| `E` (5) | `Allievo` | Texto | Escrito por `10_Asistencia.gs`. |
| `F` (6) | `Presente` | Texto (`"SÍ"`, `"NO"`, `"PRUEBA"`) | Escrito por `10_Asistencia.gs`. |
| `G` (7) | `Note` | Texto | Escrito por `10_Asistencia.gs` (observación de clase o fuente: `"Tablero Web"`, `"Telegram IA"`). |

#### 3. `ASISTENCIA_MES` *(matriz visual dinámica)*
- **Estructura:** No es una tabla plana; se borra por completo (`sh.clear()`) y se regenera en bloques por turno mediante `syncMonthlyAttendanceSheet()` (`10_Asistencia.gs`).
- **Fila 1:** Título del mes (`📋 ASISTENCIA MENSUAL — <MES>`), timestamp de actualización, `"Fuente: PRESENZE"`, contador `"Alertas ≥2 faltas: N"`.
- **Subtablas por turno:** Fila título de turno combinada -> Cabecera `[ID, ALUMNO, CINTURA, dd/MM..., CLASES, % ASIST., FALTAS SEG.]` -> Filas de alumnos con marcas `✅` / `❌` / `·` y formato condicional manual por script.

#### 4. `CAJA` *(4 columnas `A–D`, sin congelado)*
Cuadro de saldos actuales y compromisos por **posición fija de fila**.

| Col | Encabezado (Fila 1) | Tipo de dato | Origen del valor |
|---|---|---|---|
| `A` (1) | `Cuenta` | Texto | Etiquetas fijas por fila: R2 `Cuenta ASD`, R3 `Efectivo`, R4 `Banco Personal`, R5 `TOTAL DISPONIBLE`, R6–R10 compromisos/deudas/fondos apartados. |
| `B` (2) | `Saldo (€)` | Número / Moneda / **Fórmula en R5** | R2–R4 actualizadas por `03_Dojang_Sheets.gs`, `08_Cuotas.gs`, `09_Tablero_API.gs`; R9 por `11_Examen.gs`; **R5 formula:** `=SUM(B2:B4)`. |
| `C` (3) | `Última Actualización` | Fecha / Texto (`dd/MM/yyyy HH:mm`) | Escrito por Apps Script al actualizar R2–R5. |
| `D` (4) | `Notas` | Texto | Manual o descripción de compromiso/apartado. |

#### 5. `MOVIMENTI` *(9 columnas `A–I`, fila 1 congelada)*
Libro diario de ingresos, gastos, cuotas, arqueos y fondos. **Sin ID único de fila** (el Tablero edita/elimina por `row` validando `origFecha + origTipo`).

| Col | Encabezado (Fila 1) | Tipo de dato | Origen del valor |
|---|---|---|---|
| `A` (1) | `Data e Ora` | Texto fecha-hora (`dd/MM/yyyy HH:mm`) | Escrito por Apps Script (`03`, `08`, `09`, `11`). |
| `B` (2) | `ID Allievo` | Texto (`AR-XXX` o etiqueta de origen: `"CAJA"`, `"ABB"`, `"EXA"`, `"PABLO-PERS"`, `"—"`) | Escrito por Apps Script o manual. |
| `C` (3) | `Allievo` | Texto (nombre alumno o titular del movimiento) | Escrito por Apps Script o manual. |
| `D` (4) | `Sede` | Texto | Escrito por Apps Script (`"Arezzo"` o sede del alumno). |
| `E` (5) | `Tipo Operazione` | Texto (`"INGRESO: ..."`, `"GASTO: ..."`, `"AJUSTE ARQUEO: ..."`, `"ABBONAMENTO: ..."`, `"DOBOK..."`, `"ESAME..."`, `"QUOTA"`) | Escrito por Apps Script o manual. |
| `F` (6) | `Importo (€)` | Número (positivo ingreso / negativo egreso) | Escrito por Apps Script o manual. |
| `G` (7) | `Metodo` | Texto (`"Contanti"`, `"Conto ASD"`, `"Banco Personal"`, `"Recepción Gym"`, `"Bonifico"`) | Escrito por Apps Script (`detectCajaAccountFromMetodo` mapea el impacto en `CAJA`). |
| `H` (8) | `Dettaglio` | Texto | Escrito por `08_Cuotas.gs` / `11_Examen.gs` o manual. |
| `I` (9) | `Mese Competenza` | Texto / Número | Escrito por `03_Dojang_Sheets.gs` / `08_Cuotas.gs` (`MMMM yyyy`) o manual. |

#### 6. `CUOTAS` *(12 columnas `A–L`, fila 1 congelada)*
Tabla híbrida: filas de alumnos (`A = AR-XXX`) + 1 fila de gasto fijo (`A = "GASTO"`, alquiler sede) + bloque inferior `RESUMEN` (fila donde `B = "RESUMEN"` hasta `B = "TOTAL MENSUAL"`).

| Col | Encabezado (Fila 1) | Tipo de dato | Origen del valor |
|---|---|---|---|
| `A` (1) | `ID` | Texto (`AR-XXX` o `"GASTO"`) | **Clave única** en filas de alumno (Ref lógico -> `ALUNNI_AREZZO.ID`). |
| `B` (2) | `Alumno` | Texto (o etiqueta de resumen) | Manual / sincronizado por alumno. |
| `C` (3) | `Dojang` | Texto | Manual (`Paso Pa'Lante`, `PantaSport`, `Gold Star Gym`). |
| `D` (4) | `Familia` | Texto (`"—"` o apellido de grupo familiar) | Manual; usado por `08_Cuotas.gs` para agrupar alertas. |
| `E` (5) | `Modalidad de pago` | Texto (`Mensual`, `Trimestral`, `Semestral`, `Pack ...`) | Manual o escrito por `08_Cuotas.gs` / `09_Tablero_API.gs`. |
| `F` (6) | `Cuota mensual (€)` | Número / **Fórmula en `RESUMEN`** | Manual o calculado en `08_Cuotas.gs` (`executeRegisterAbbonamento`). En filas resumen: `=SUMIF(C2:C48;"<Dojang>";F2:F48)`. |
| `G` (7) | `% Pablo` | Número (decimal, ej. `0.5`, `1`) | Manual (regla de reparto por sede/acuerdo). |
| `H` (8) | `Ganancia Pablo (€)` | **Fórmula** | **Fórmula por fila:** `=F{row}*G{row}`. En bloque resumen: `=SUMIF(C2:C48;"<Dojang>";H2:H48)` y `=SUM(H51:H53)`. **Nunca sobrescribir.** |
| `I` (9) | `Pagado hasta` | Texto / Número (`"Mmm AAAA"`) | Manual, `08_Cuotas.gs` (`computeCoverageLabels`) o `09_Tablero_API.gs`. |
| `J` (10) | `Próximo cobro` | Texto / Número (`"Mmm AAAA"` o `"Mensual"`) | Manual, `08_Cuotas.gs` o `09_Tablero_API.gs`. Dispara alertas en `getCuotasAlertas()`. |
| `K` (11) | `Estado` | Texto (`Activo`, `Inactivo`, `Pendiente`) | Manual, `08_Cuotas.gs` o Tablero. |
| `L` (12) | `Notas` | Texto | Manual o timestamp de cobro agregado por `08_Cuotas.gs`. |

#### 7. `PLANES` *(15 columnas `A–O`, sin congelado)*
Catálogo maestro de tarifas, packs iniciales, renovaciones y exámenes consumido por `08_Cuotas.gs` y `?page=abbonamenti`.

| Col | Encabezado (Fila 1) | Tipo de dato | Origen del valor |
|---|---|---|---|
| `A` (1) | `Codigo` | Texto | **Clave única (`Key`)**. Manual (`PACK_BASE`, `MENSILE`, etc.). |
| `B` (2) | `Nombre_IT` | Texto | Manual. |
| `C` (3) | `Tipo` | Texto (`Pack Iniziale`, `Abbonamento`, `Federativo`) | Manual. |
| `D` (4) | `Sede` | Texto | Manual. |
| `E` (5) | `Meses` | Número | Manual. |
| `F` (6) | `Incluye_Dobok` | Texto (`Sí` / `No`) | Manual (dispara registro en `STOCK_AREZZO` y desglose en `MOVIMENTI`). |
| `G` (7) | `Incluye_Passaporto_UISP` | Texto (`Sí` / `No`) | Manual. |
| `H` (8) | `Precio_Ind` | Número | Manual. |
| `I` (9) | `Precio_Fam2` | Número | Manual. |
| `J` (10) | `Precio_Fam3` | Número | Manual. |
| `K` (11) | `Parte_Cuota` | Número | Manual. |
| `L` (12) | `Parte_Dobok` | Número | Manual. |
| `M` (13) | `Costo_Directo_Max` | Número | Manual. |
| `N` (14) | `Neto_Est_Pablo` | **Fórmula** | **Fórmula:** `=H{row}-M{row}`. |
| `O` (15) | `Activo` | Texto (`Sí` / `No`) | Manual (`getPlanesCatalog` filtra activos). |

#### 8. `STOCK_AREZZO` *(6 columnas `A–F`, fila 1 congelada)*
Inventario físico en Arezzo y encargos en tránsito. **No posee columna ID único** (el Tablero edita por número de fila).

| Col | Encabezado (Fila 1) | Tipo de dato | Origen del valor |
|---|---|---|---|
| `A` (1) | `Articolo / Taglia` | Texto | Manual, `08_Cuotas.gs`, `09_Tablero_API.gs` (`ADD_STOCK_ROW`). |
| `B` (2) | `Categoria` | Texto (`Dobok`, `Abbigliamento`, `Accessori`, `Cinture`, `Punte`) | Manual o Apps Script. |
| `C` (3) | `Disponibile ad Arezzo` | Número | Manual, Tablero o descontado en `11_Examen.gs` (`examCloseAndPromote`). |
| `D` (4) | `In Arrivo (Argentina)` | Número | Manual, Tablero o `08_Cuotas.gs` (`executeRegisterAbbonamento` suma `1` si incluye Dobok). |
| `E` (5) | `Assegnato a / Note` | Texto | Manual o Apps Script (`handleStockArezzo` oculta filas con `consegnato`/`uso personale`/`tarifa`). |
| `F` (6) | `Prezzo Indicativo` | Moneda (`€`) / Texto | Manual o Apps Script. |

#### 9. `PROVE_PRENOTATE` *(18 columnas `A–R`, fila 1 congelada)*
Solicitudes de encuentro conoscitivo / clase de prueba recibidas por `?page=prova_form`.

| Col | Encabezado (Fila 1) | Tipo de dato | Origen del valor |
|---|---|---|---|
| `A` (1) | `Timestamp` | Texto ISO-8601 (`@`) | `12_Formularios.gs`. |
| `B` (2) | `Prova ID` | Texto (`PRV-2026-XXX`) | **Clave única (`Key`)**. Autogenerado por `12_Formularios.gs`. |
| `C` (3) | `Stato` | Texto (`Prenotata`, `Provato`, `Iscritto ✅`, etc.) | `12_Formularios.gs`, `10_Asistencia.gs` (pasa a `Provato` al tomar lista), `09_Tablero_API.gs` (`PROVA_UPDATE_STATUS`). |
| `D` (4) | `Per Chi` | Texto (`Minorenne` / `Maggiorenne`) | `12_Formularios.gs`. |
| `E` (5) | `Nome Allievo` | Texto | Formulario web. |
| `F` (6) | `Data di Nascita (Fac.)` | Texto (`dd/MM/yyyy`) | Formulario web (opcional). |
| `G` (7) | `Età` | Texto numérico | Calculado por `12_Formularios.gs`. |
| `H` (8) | `Fascia d'età` | Texto | Formulario web. |
| `I` (9) | `Sede Scelta` | Texto | Derivado de `PROVA_SLOTS` en `12_Formularios.gs`. |
| `J` (10) | `Turno / Orario` | Texto | Derivado de `PROVA_SLOTS` en `12_Formularios.gs`. |
| `K` (11) | `Telefono / WhatsApp` | Texto / Número | Formulario web. |
| `L` (12) | `E-mail` | Texto | Formulario web. |
| `M` (13) | `Genitore / Tutore` | Texto | Formulario web (obligatorio si menor). |
| `N` (14) | `Note (no dati sanitari)` | Texto | Formulario web. |
| `O` (15) | `Privacy Art.13` | Texto (`SÍ`) | Formulario web. |
| `P` (16) | `Consenso Contatto/Promo` | Texto (`SÍ` / `NO`) | Formulario web. |
| `Q` (17) | `Audit Version` | Texto | `12_Formularios.gs` (`PROVA_CONSENT_VERSION`). |
| `R` (18) | `Note Interne` | Texto | Tablero (`PROVA_UPDATE_STATUS`), `10_Asistencia.gs`, `12_Formularios.gs`. |

#### 10. `ISCRIZIONI_PRIV` *(36 columnas `A–AJ`, fila 1 congelada — GDPR Sensible)*
Registro legal de admisión a socio ASD e inscripción a cursos (`?page=iscrizione_form`).

| Cols | Encabezados en orden (`A` -> `AJ`) | Tipos y Clave | Origen |
|---|---|---|---|
| `A–E` | `Timestamp` (A), `Domanda ID` (B), `Stagione` (C), `ID Alumno` (D), `Corso / Sede ASD` (E) | Texto `@`; **`Domanda ID` (`ISC-2026-XXX`) = Key**; `ID Alumno` = `Ref` -> `ALUNNI_AREZZO.ID` | `12_Formularios.gs`. |
| `F–T` | `Cognome` (F), `Nome` (G), `Sesso` (H), `Codice Fiscale` (I), `Data di Nascita` (J), `Luogo di Nascita` (K), `Provincia Nascita` (L), `Residenza Via/n.` (M), `Residenza CAP` (N), `Residenza Comune` (O), `Residenza Provincia` (P), `Cellulare` (Q), `E-mail` (R), `Contatto Emergenza` (S), `Grado Attuale` (T) | Texto `@` (fechas `dd/MM/yyyy`) | Formulario web `IscrizioneForm.html`. |
| `U–Z` | `Minorenne` (U), `Genitore/Tutore` (V), `Parentela` (W), `CF Genitore` (X), `Cellulare Genitore` (Y), `E-mail Genitore` (Z) | Texto (`SÍ`/`NO` en U) | Formulario web (sección tutor). |
| `AA–AF` | `Già Tessera UISP` (AA), `Dettaglio Tessera UISP` (AB), `Tipologia Certificato` (AC), `Scadenza Certificato` (AD), `Certificato Drive (Privato)` (AE), `Patologie / Allergie (Art.9 GDPR)` (AF) | Texto + URL privada Drive (AE) | Formulario web + subida Drive (`12_Formularios.gs`). |
| `AG–AJ` | `Modalità Pagamento` (AG), `Consensi & Audit` (AH), `Firma Cartacea` (AI), `Domanda PDF (Privato)` (AJ) | Texto + URL PDF privada (AJ); `AI` booleano `"SÍ"`/`"NO"` | `12_Formularios.gs` + Tablero (`ISCRIZIONE_TOGGLE_FIRMA` actualiza `AI`). |

#### 11. `ESAME_EVENTOS` *(14 columnas `A–N`, sin congelado — **Doble bloque en misma hoja**)*
- **Bloque superior (Filas 1–2):** Configuración del evento activo (sin clave única ID; fecha actúa como identificador).
  - Encabezados `A–N`: `Fecha` (fecha ISO `@`), `Evento` (texto), `Sede / Salón` (texto), `Tarifa Examen` (número), `Parte Pablo` (número), `Parte CHS` (número), `Tarifa Passaporto` (número), `Costo Libreta` (número), `Margen Pablo/UISP` (número), `Alumnos Libres` (número), `Estado` (texto: `Abierto`/`Cerrado`), `Gruppi / Orari` (texto), `Scadenza Iscrizioni` (texto/número), `Note Pubbliche` (texto).
  - Origen: seed de `11_Examen.gs`, edición vía Tablero (`EXAM_UPDATE_CONFIG`) o manual.
- **Bloque inferior (Fila 4 en adelante):** Tabla de gastos del examen dentro de la misma pestaña.
  - Cabecera fila 4 (`A–E`): `TIPO` (`"GASTO"`), `Concepto`, `Categoría`, `Costo (€)`, `Notas`.
  - Origen: escrito/borrado por `11_Examen.gs` (`examSaveExpense`, `examDeleteExpense`).

#### 12. `ESAME_ISCRITTI` *(14 columnas `A–N`, sin congelado)*
Inscriptos al examen activo. Clave lógica compuesta: `Fecha Examen + ID Alumno` (`Ref` -> `ALUNNI_AREZZO.ID`).

| Col | Encabezado (Fila 1) | Tipo de dato | Origen del valor |
|---|---|---|---|
| `A` (1) | `Fecha Examen` | Texto fecha (`YYYY-MM-DD`, `@`) | `11_Examen.gs` (`examAddCandidate` / `apiPublicSubmitExamForm`). |
| `B` (2) | `ID Alumno` | Texto (`AR-XXX`) | `11_Examen.gs` (Ref a `ALUNNI_AREZZO`). |
| `C` (3) | `Alumno` | Texto | `11_Examen.gs`. |
| `D` (4) | `Sede` | Texto | `11_Examen.gs`. |
| `E` (5) | `Grupo` | Texto | `11_Examen.gs` / Tablero (`EXAM_UPDATE_CANDIDATE`). |
| `F` (6) | `Grado Actual` | Texto | `11_Examen.gs`. |
| `G` (7) | `Grado Aspira` | Texto | Sugerido por `suggestNextItfBelt()` en `11_Examen.gs`. |
| `H` (8) | `Planilla` | Texto (`"SÍ"` / `"NO"`) | Tablero / `11_Examen.gs`. |
| `I` (9) | `Pagado` | Texto (`"SÍ"` / `"NO"`) | Tablero (`EXAM_UPDATE_CANDIDATE` dispara actualización en `CAJA` y `ASD_OUTBOX`). |
| `J` (10) | `Passaporto (+30)` | Texto (`"SÍ"` / `"NO"`) | Tablero / `11_Examen.gs`. |
| `K` (11) | `Total (€)` | Número | Calculado en `11_Examen.gs` (tarifa examen + passaporto si aplica). |
| `L` (12) | `Seguro UISP` | Texto | `11_Examen.gs`. |
| `M` (13) | `Aprobado` | Texto (`"Pendiente"`, `"SÍ"`, `"NO"`) | Tablero (`EXAM_CLOSE_AND_PROMOTE` promueve aprobados en `ALUNNI_AREZZO`). |
| `N` (14) | `Notas` | Texto | Manual / `11_Examen.gs`. |

#### 13. `ESAME_DOMANDE_PRIV` *(37 columnas `A–AK`, fila 1 congelada — GDPR Sensible)*
Registro legal de inscripciones recibidas vía `?page=esame_form` (idempotente por `Fecha Examen + CF/ID Alumno`).

| Cols | Encabezados en orden (`A` -> `AK`) | Tipos y Clave | Origen |
|---|---|---|---|
| `A–E` | `Timestamp` (A), `Domanda ID` (B), `Fecha Examen` (C), `ID Alumno` (D), `Stato Socio` (E) | Texto `@`; **`Domanda ID` (`DOM-2026-XXX`) = Key**; `ID Alumno` = `Ref` -> `ALUNNI_AREZZO.ID` | `11_Examen.gs`. |
| `F–U` | `Cognome` (F), `Nome` (G), `Sesso` (H), `Codice Fiscale` (I), `Data di Nascita` (J), `Luogo di Nascita` (K), `Provincia Nascita` (L), `Residenza Via/n.` (M), `Residenza CAP` (N), `Residenza Comune` (O), `Residenza Provincia` (P), `Cellulare` (Q), `E-mail` (R), `Contatto Emergenza` (S), `Sede / Dojang` (T), `Grado Attuale` (U) | Texto `@` | `EsameForm.html` -> `11_Examen.gs`. |
| `V–AA` | `Minorenne` (V), `Genitore/Tutore` (W), `Parentela` (X), `CF Genitore` (Y), `Cellulare Genitore` (Z), `E-mail Genitore` (AA) | Texto (`SÍ`/`NO` en V) | `EsameForm.html`. |
| `AB–AG` | `Già Tessera UISP` (AB), `Dettaglio Tessera UISP` (AC), `Tipologia Certificato` (AD), `Scadenza Certificato` (AE), `Certificato Drive (Privato)` (AF), `Patologie / Allergie (Art.9 GDPR)` (AG) | Texto + URL privada Drive (AF) | `EsameForm.html` + subida Drive (`11_Examen.gs`). |
| `AH–AK` | `Modalità Pagamento` (AH), `Consensi & Audit` (AI), `Firma Cartacea` (AJ), `Domanda PDF (Privato)` (AK) | Texto + URL PDF privada (AK); `AJ` `"SÍ"`/`"NO"` | `11_Examen.gs` + Tablero (`EXAM_TOGGLE_FIRMA` actualiza `AJ`). |

#### 14. `CATALOGO_MATERIAL` *(10 columnas `A–J`, fila 1 congelada)*
- **Encabezados (`A–J`):** `ID` (Texto, **Key**), `Categoria` (Texto: `dobok`/`pack`/`singolo`), `Nome` (Texto), `Descrizione` (Texto), `Prezzo Indicativo (€)` (Número), `Immagine` (Texto: clave de `07c_MaterialAssets.gs`), `Taglie` (Texto separado por `|`), `Colori` (Texto separado por `|`), `Attivo` (Texto: `SI`/`NO`), `Ordine` (Número).
- **Origen:** Seed inicial desde `DEFAULT_MATERIAL_CATALOG` (`13_Materiale.gs`) y edición manual en Sheets.

#### 15. `PEDIDOS_MATERIAL` *(13 columnas `A–M`, fila 1 congelada)*
- **Encabezados (`A–M`):** `Timestamp` (Texto ISO `@`), `Pedido ID` (Texto `MAT-2026-XXX`, **Key**), `Stato` (Texto: `Solicitado`, etc.), `Allievo` (Texto), `Sede / Dojang` (Texto), `WhatsApp / Tel` (Texto/Número `@`), `E-mail` (Texto), `Riepilogo Articoli` (Texto), `Dettaglio Taglie e Colori` (Texto multilínea), `Quota Indicativa (€)` (Número, vacío si `MATERIAL_SHOW_PRICES=NO`), `Note Allievo` (Texto), `Privacy Art.13` (Texto audit), `Note Interne` (Texto).
- **Origen:** Escrito por `13_Materiale.gs` (`apiPublicSubmitMaterialRequest`); estado y notas internas actualizados desde Tablero (`MATERIAL_UPDATE_STATUS`).

#### 16. `RETE_ARGENTINA` *(5 columnas `A–E`, fila 1 congelada)*
- **Encabezados (`A–E`):** `Istruttore` (Texto, **Key** en filas 2–7; fila 8 = `TOTALE ARGENTINA`), `Sedi / Dojangs` (Texto), `Allievi Attivi (Nov 2026)` (Número; **R8 fórmula:** `=SUM(C2:C7)`), `Esami Ottobre` (Número/Texto), `Focus & Prossimi Passi` (Texto).
- **Origen:** Manual / scripts de sincronización local (`build_dojang_system.py`); leído como solo lectura por `09_Tablero_API.gs`.

#### 17. `Risposte del modulo 1` *(35 columnas `A–AI`, fila 1 congelada — Google Forms histórico)*
- **Encabezados (`A–AI`):** `Informazioni cronologiche` (A), `Cognome` (B), `Nome` (C), `Codice Fiscale` (D), `Data di nascita` (E), `Luogo di nascita` (F), `Età` (G, **fórmula:** `=YEAR(TODAY()-E{row})-1900`), `Età` (H, texto duplicado del form), `Telefono / Cellulare ` (I), `Contatto di Emergenza ` (J), `Gruppo Sanguigno ` (K), `Patologie / Allergie ` (L), `Istituto, Azienda o Club di appartenenza:` (M), `Indirizzo di Residenza ` (N), `Certificato Medico Non Agonistico` (O), `E-Mail` (P), `Data di Inizio` (Q), `Passaporto Sportivo ` (R), `Dojang` (S), `Istruttore/Istruttrice` (T), `Cognome` (U, tutor 1), `Nome` (V), `Codice Fiscale` (W), `Telefono / Cellulare ` (X), `Data di Nascita ` (Y), `Desidera aggiungere un altro genitore o tutore legale?` (Z), `Cognome` (AA, tutor 2), `Nome` (AB), `Codice Fiscale` (AC), `Telefono / Cellulare ` (AD), `Data di Nascita ` (AE), `Autorizzo il trattamento dei dati personali...` (AF), `Indirizzo email` (AG), `Ammissione a Socio...` (AH), `Chiedo formalmente di essere ammesso/a...` (AI).
- **Origen:** Respuestas históricas del antiguo Google Form; **no es escrito por `gas_bot`**, solo permanece como archivo histórico.

#### 18. `ASD_OUTBOX` *(6 columnas `A–F`, creada bajo demanda por `14_ASD_Bridge.gs`)*
- **Encabezados (`A–F`):** `Fecha` (texto `dd/MM/yyyy` `@`), `Nombre_Cognome` (texto), `Importe` (número), `Metodo` (texto), `Concepto` (texto — **clave idempotente**), `Estado` (texto: `PENDIENTE`, `ANULADO`, `REGISTRADO` por `ASD-Control`).
- **Origen:** Cola unidireccional escrita por `11_Examen.gs` vía `enqueueAsdOutboxPayment` / `cancelAsdOutboxPayment` para que `ASD-Control` emita recibos oficiales sin que Segretaria escriba en la planilla fiscal.

### 2.3 Planillas externas integradas por `gas_bot`

| Variable en código | Rol de integración | Pestañas accedidas |
|---|---|---|
| `CHS_INT_SHEET_ID` | Escritura de totales agregados (sin PII) + lectura de liquidación Mendoza | Escribe: `CENSO_EJECUTIVO`, `EXAMENES_EUROPA`, `RESUMEN_SALDOS` · Lee: `RESUMEN_SALDOS`, `LIQUIDACION_MENDOZA_PABLO` |
| `MKT_AGGREGATE_SHEET_ID` | Escritura de métricas agregadas anónimas para agente `IA` | Escribe: `RESUMEN_AGREGADO_MKT` |
| `ASD_CONTROL_SHEET_ID` | Puente de solo lectura para semáforo de cumplimiento UISP/certificados/admisión | Lee: `Soci` (cacheado 10 min por `14_ASD_Bridge.gs`) |

---

## 3. Flujos de los 3 módulos clave

### 3.1 Asistencia (`10_Asistencia.gs` + `Tablero.html` + `04_Gemini_IA.gs`)
1. **Definición de turnos:** `ATTENDANCE_GROUPS` define los **8 turnos fijos** (3 en Paso Pa'Lante, 1 en Panta Sport, 4 en Gold Star Gym) con días de la semana y etiqueta corta.
2. **Carga inicial (`getAttendanceDashboardData`):**
   - `getAutoAttendanceGroupId()` preselecciona el turno sugerido según el día y hora actuales en `Europe/Rome`.
   - `readActiveRosterGrouped()` lee `ALUNNI_AREZZO` (filtrando `Stato === "Attivo"`, excluyendo inactivos/instructores), soporta multi-turno separado por `+` (`classifyStudentGroups`) y ordena alfabéticamente.
   - Cruza `CUOTAS` para mostrar alertas de cuota en la lista y lee `PROVE_PRENOTATE` (`Stato === "Prenotata"`) para sugerir invitados de prueba en 1 clic.
   - Lee todo `PRESENZE` para calcular sesiones del mes, matriz mensual y **racha de inasistencias consecutivas** (`absStreak >= 2`).
3. **Toma de lista (2 vías):**
   - **Vía táctil (Tablero Web):** Pablo marca presentes/ausentes (botón rápido "Todos Presentes" + ajustes), opcionalmente agrega invitados `"PRUEBA"` y notas, y envía acción `SAVE_ATTENDANCE_SESSION`.
   - **Vía voz/texto (Telegram IA):** Gemini invoca `RECORD_ATTENDANCE` -> `recordAttendanceSmart()`, que resuelve `"todos menos X"` o nombres parciales contra el roster del turno; los nombres no encontrados se cargan como invitados `"PRUEBA"`.
4. **Guardado atómico y efectos secundarios (`saveAttendanceSession`):**
   - Valida fecha `YYYY-MM-DD`, lee **todo** `PRESENZE`, descarta filas previas del mismo `dateStr + groupId`, reconstruye el array completo con `"SÍ"` / `"NO"` / `"PRUEBA"`, borra la hoja entera (`sh.clearContents()`) y la reescribe en bloque (`setValues`).
   - Si hubo invitados de prueba que figuraban `"Prenotata"` en `PROVE_PRENOTATE`, los pasa automáticamente a `"Provato"` y dispara `syncMarketingAggregateSheet()`.
   - Regenera por completo la pestaña visual `ASISTENCIA_MES` (`syncMonthlyAttendanceSheet`).

### 3.2 Caja / Cuotas (`03_Dojang_Sheets.gs`, `08_Cuotas.gs`, `09_Tablero_API.gs`, `02_Telegram.gs`, `11_Examen.gs`)
1. **Movimientos directos de Caja (`CAJA` + `MOVIMENTI` + Drive):**
   - **Por Tablero (`CAJA_MOVEMENT`):** Actualiza las filas fijas de `CAJA` (R2 `Cuenta ASD`, R3 `Efectivo`, R4 `Banco Personal`) y fecha R5 (`TOTAL DISPONIBLE`), agrega fila en `MOVIMENTI`, actualiza el bloque `CAJA DISPONIBLE ACTUAL` en Drive (`FILE_IDS.pendientes`) y registra en `FILE_IDS.inbox`.
   - **Por Telegram (`doPost` / `UPDATE_CAJA`):** Registra estado `WAIT_TX_ACCOUNT` y muestra 3 botones inline (`Efectivo`, `Banco Personal`, `Cuenta ASD`). Solo tras clic confirmado ejecuta `finalizeTransaction()`.
   - **Arqueo y correcciones (`Tablero`):** `CAJA_SET_EXACT` fija el saldo exacto generando movimiento `AJUSTE ARQUEO` con la diferencia; `CAJA_EDIT_MOVEMENT` y `CAJA_DELETE_MOVEMENT` operan por número de fila en `MOVIMENTI` (verificando fecha+tipo originales contra cambios concurrentes) con opción booleana `adjustCaja` para revertir o ajustar el saldo en `CAJA`.
2. **Cobro de Cuotas / Abbonamenti (`08_Cuotas.gs` — `executeRegisterAbbonamento`):**
   - Lee tarifas de `PLANES` según `planCode` y `tier` (`ind`, `fam2`, `fam3`).
   - Calcula `pagadoHasta` y `proximoCobro` (`computeCoverageLabels`).
   - Si `plan.meses > 0` y no es `Federativo`, actualiza `CUOTAS` (cols `E`, `F`, `I`, `J`, `K`, `L`) **preservando intacta la columna `H`** (fórmula de ganancia).
   - Registra en `MOVIMENTI`: si el pack incluye Dobok (`incluyeDobok` y `parteDobok > 0`), **desdobla en 2 filas** (parte cuota/passaporto + parte Dobok como entidad separada).
   - Si el medio de pago **no** es `"Recepción Gym"`, suma el total en `CAJA` y espeja a Drive (`pendientes` + `inbox`).
   - Si el pack incluye Dobok, anota `1` unidad en `STOCK_AREZZO` (`In Arrivo = 1`, `Disponibile = 0`).
3. **Alertas de vencimiento (`getCuotasAlertas`):**
   - Parsea `CUOTAS!J` (`"Mmm AAAA"`, ignorando `"Mensual"`), agrupa por `Familia` (si existe) para emitir 1 aviso por grupo familiar, y clasifica en **Vencidos** (`diff < 0`), **Este mes** (`diff === 0`) y **Próximo mes** (`diff === 1` desde el día 20).
4. **Flujo financiero de Exámenes (`11_Examen.gs` + `14_ASD_Bridge.gs`):**
   - Al marcar/desmarcar `Pagado` en `ESAME_ISCRITTI`, actualiza la fila fija del apartado de examen en `CAJA`, registra en `MOVIMENTI` y encola/anula el comprobante en `ASD_OUTBOX` (`PENDIENTE` / `ANULADO`) para `ASD-Control`.

### 3.3 Información / Ficha de alumno (`09_Tablero_API.gs`, `03_Dojang_Sheets.gs`, `14_ASD_Bridge.gs`, `Tablero.html`)
Cuando Pablo consulta un alumno desde el **Tablero** (pestaña `Alumnos` con búsqueda y filtros por sede/turno/turno ambiguo) o desde **Telegram** (`/alumnos`), la app cruza las siguientes fuentes:
- **Datos base (`ALUNNI_AREZZO`):** `ID` (`AR-XXX`), nombre completo y breve, `Sede`, `Turno` (y marca `turnoAmbiguo`), `Grado / Cintura`, `Stato`, `Modalità Pagamento`, `Data di Nascita`, `Cellulare`, `Certificato Medico` (semáforo `certOk`), `Tesseramento UISP`, `Passaporto Sportivo`.
- **Estado de cuota (`CUOTAS`):** `Estado`, `Modalidad`, `Pagado hasta`, `Próximo cobro` (visible también junto al nombre al tomar asistencia).
- **Asistencia (`PRESENZE`):** Cantidad de clases del mes, `%` de asistencia y racha de faltas seguidas (`absStreak`).
- **Cumplimiento legal/ASD (`ISCRIZIONI_PRIV`, `ESAME_DOMANDE_PRIV` y `ASD_CONTROL_SHEET_ID -> Soci`):** Estado de firma cartácea de *Domanda*, enlace privado al PDF generado, enlace privado al certificado médico subido en Drive, y semáforo unificado de `ASD-Control` (`tesseraOk`, `certOk`, `ammissioneOk`) en lectura cacheada de 10 min.
- **Pruebas pendientes (`PROVE_PRENOTATE`):** Lista de reservas activas para seguimiento por WhatsApp o conversión al pasar asistencia.
- **Edición rápida disponible hoy:** Alta (`ADD_STUDENT` con `AR-XXX` auto-incremental) y edición (`UPDATE_STUDENT`) de sede, turno, cinturón, estado, fecha nacimiento, teléfono, certificado y passaporto, disparando sync sin PII hacia `MKT_AGGREGATE_SHEET_ID` y `CHS_INT_SHEET_ID`. *(Nota: los campos `Salute / Note Mediche`, `Codice Fiscale`, `Contatto Emergenza` e `Indirizzo` existen en `ALUNNI_AREZZO` y `ISCRIZIONI_PRIV` pero hoy no se exponen en el listado rápido de `readPersonalDashboardData()`).*

---

## 4. Formularios y automatizaciones actuales

### 4.1 Formularios activos e históricos

| Formulario / Ruta | Destinatario | Campos principales solicitados | Pestaña(s) que impacta | Efectos adicionales |
|---|---|---|---|---|
| **Encuentro / Prueba** (`?page=prova_form` · `ProvaForm.html`) | Interesados nuevos | `perChi` (mayor/menor), nombre alumno, fascia edad, fecha nac. (opc.), tutor (si menor), teléfono, email, slot sede/horario, notas, privacy Art.13, consentimiento promo. | `PROVE_PRENOTATE` | Email italiano de confirmación al solicitante + sync a `MKT_AGGREGATE_SHEET_ID` y `CHS_INT_SHEET_ID`. |
| **Admisión ASD e Inscripción** (`?page=iscrizione_form` · `IscrizioneForm.html`) | Alumnos nuevos de ASD (PantaSport / otros cursos ASD) | Curso ASD, grado, apellido, nombre, sexo (M/F), fecha/lugar/prov. nac., Codice Fiscale, domicilio completo, celular, email, contacto emergencia, datos tutor (si menor), UISP previa, tipo/venc. cert. médico + archivo PDF/foto, patologías/alergias, modalidad pago, consentimientos socio + GDPR + foto. | `ALUNNI_AREZZO` (actualiza o crea `AR-XXX`), `ISCRIZIONI_PRIV`, `PROVE_PRENOTATE` (pasa a `Iscritto ✅` si coincide) | Sube certificado a carpeta Drive privada (`PRIVATE/NONE`), genera PDF A4 oficial *Domanda di Ammissione* en Drive privado, envía emails a usuario y a Pablo, sync MKT/CHS. |
| **Inscripción a Examen** (`?page=esame_form` · `EsameForm.html`) | Convocados a examen (validados en `EXAM_CONVOCADOS_WHITELIST` o lookup previo) | Búsqueda previa (`apiPublicLookupExamStatus`), sede, grado, datos personales/fiscales/residencia completos, contacto emergencia, tutor (si menor), estado socio ASD, UISP previa, certificado médico (archivo o ya entregado), patologías, modalidad pago, consentimientos. | `ESAME_DOMANDE_PRIV` (idempotente), `ESAME_ISCRITTI` (actualiza/agrega), `ALUNNI_AREZZO` (enriquece datos faltantes) | Sube certificado a Drive privado, genera PDF *Domanda* en Drive privado, envía email de confirmación con PDF adjunto y avisa a Pablo por Telegram/email. |
| **Reserva de Material** (`?page=materiale` · `Materiale.html`) | Alumnos y familias | Calculadora de talles (altura, calzado, palma, cabeza) + selección de artículos/packs, talle, color, cantidad, nombre, sede, teléfono, email, notas, consentimiento privacy. | `PEDIDOS_MATERIAL` (lee `CATALOGO_MATERIAL`) | Notificación instantánea a Pablo en Telegram con enlace directo `wa.me` + email resumen si el alumno cargó correo. |
| **Google Form histórico** *(legacy)* | Alumnos previos | 35 columnas en italiano (datos personales, sangre/patologías, residencia, certificado, 2 tutores, aceptación socio). | `Risposte del modulo 1` | Sin automatización activa en `gas_bot`; solo archivo histórico. |

### 4.2 Vistas públicas de tarjetas informativas (`doGet`)
- `?page=birthday`: Tarjeta personalizada de cumpleaños (nombre, edad, sede) sin almacenar datos.
- `?page=esame`: Tarjeta digital del próximo examen (lee `ESAME_EVENTOS`, incluye link directo a `esame_form`; **sin precios**).
- `?page=natale` / `?page=evento`: Tarjetas digitales para eventos sociales/especiales.
- `?page=abbonamenti`: Tarjeta pública de packs y planes (lee `PLANES`; uso solo compartido bajo demanda privada).
- `?tab=<hoy|asistencia|examen|finanzas|alumnos|cuotas|stock|chat|mendoza>`: Abre `Tablero.html` (protegido por PIN en el cliente/API).

### 4.3 Triggers activos y puntos de entrada
- **Triggers de hoja (`onEdit` / `onFormSubmit`):** **0 (ninguno activo)**. Todas las escrituras automáticas pasan por WebApp, Telegram o triggers horarios.
- **Triggers por tiempo (2 diarios, zona `Europe/Rome`):**
  1. `sendDailyMorningBriefing` (**08:00 AM diario**): verifica trigger nocturno, avisa cumpleaños del día en Telegram (`checkDailyBirthdays`), ejecuta `syncMarketingAggregateSheet()`, `syncArezzoCensoToCHSInternacional()` y `examSyncToCHSInternacional()`.
  2. `sendEveningPreviewBriefing` (**22:30 PM diario**): envía previa de mañana a Telegram (agenda Calendar + estado de `CAJA` + Top 3 de Drive + alertas de `CUOTAS`).
- **Endpoints HTTP WebApp:**
  - `doGet(e)`: enruta las 9 vistas públicas y el `Tablero`.
  - `doPost(e)`: recibe webhooks de Telegram (`ALLOWED_USER_ID` único).

### 4.4 Integraciones externas a conservar en Apps Script (si el frontend migra)
- **Bot de Telegram (`@pablo_segretaria_bot`):** Comandos de calle, notas de voz `.ogg` y flujo de caja con botones inline.
- **Gemini IA (`04_Gemini_IA.gs`):** Transcripción de audio y agente con 12 herramientas conectadas a Calendar/Gmail/Drive/Sheets.
- **Google Drive & Generación de PDF (`05_`, `11_`, `12_`):** Carpetas privadas `PRIVATE/NONE` para certificados y generación HTML->PDF de *Domande* oficiales ASD; sincronización bidireccional de archivos Markdown (`FILE_IDS.*`).
- **Gmail (`GmailApp`):** Confirmaciones automáticas de formularios en italiano y resúmenes/búsqueda de inbox.
- **Google Calendar (`CalendarApp`):** Lectura de agenda diaria/semanal y alta/baja de eventos desde Telegram o IA.
- **WhatsApp (`wa.me`):** Generación de enlaces prellenados y biblioteca de mensajes listos (`FILE_IDS.mensajes`).
- **Puentes multi-planilla (`03_`, `11_`, `12_`, `14_`):** Sincronización sin PII a `CHS_INT_SHEET_ID` y `MKT_AGGREGATE_SHEET_ID`, lectura de `ASD_CONTROL_SHEET_ID` y cola `ASD_OUTBOX`.

---

## 5. Restricciones, reglas críticas y dolores actuales

### 5.1 Dolores actuales en el uso diario desde el celular
1. **Lentitud en cada acción ("servidor ocupado"):** `Tablero.html` es un monolito de ~170 KB y, tras **cualquier** guardado en `apiPersonalAction()`, el backend vuelve a ejecutar `readPersonalDashboardData()` completo leyendo todas las pestañas, Drive, Calendar, `CHS_INT_SHEET_ID`, asistencia y exámenes.
2. **Ergonomía móvil limitada:** Tablas anchas con scroll horizontal y botones pequeños en listas de alumnos, cuotas y movimientos; no tiene ícono PWA instalable nativo ni soporte offline (si falla la señal en la palestra no se puede tomar lista).
3. **Falta de clave email y claves únicas en tablas clave:** `ALUNNI_AREZZO` no tiene columna de correo electrónico propia; `MOVIMENTI`, `PRESENZE` y `STOCK_AREZZO` carecen de ID único de fila, obligando a editar por número de fila (`row`) o reescribir hojas enteras.
4. **Doble registro / fricción operativa:** Al pasar una prueba o cobrar una cuota en recepción de un gimnasio tercero vs. directo ASD, hay que cuidar manualmente qué impacta `CAJA` y qué solo actualiza `CUOTAS`.
5. **Deuda técnica y seguridad ya detectada en el sistema actual:**
   - Secretos/IDs embebidos en el código fuente (`01_Config.gs`, `09_Tablero_API.gs` con `PERSONAL_DEFAULT_PIN` de fallback).
   - Webhook `doPost` sin token secreto en query string.
   - Funciones internas en `.gs` sin sufijo `_` que `google.script.run` podría exponer si no se auditan.
   - Buscador público de examen (`apiPublicLookupExamStatus`) expone estado de certificado/pago por nombre; `iscrizione_form` puede sobrescribir filas de `ALUNNI_AREZZO` por coincidencia de nombre/CF.

### 5.2 Reglas de negocio e invariantes que NO se deben romper
1. **Lectura y escritura por índice fijo de columna/fila:** Todo `gas_bot` lee/escribe `ALUNNI_AREZZO` (cols `1..20`), `CUOTAS` (cols `1..12`), `STOCK_AREZZO` (cols `1..6`), `MOVIMENTI` (cols `1..9`) y `CAJA` (filas `2..5` y `9`) por **posición numérica fija**. Insertar, mover o borrar columnas/filas rompe datos en silencio.
2. **`PRESENZE` es reescrita por completo en cada toma de lista:** `saveAttendanceSession()` hace `clearContents()` + `setValues()` sobre toda la pestaña. Ninguna app externa (como AppSheet) debe escribir directamente sobre `PRESENZE` mientras `10_Asistencia.gs` siga operando así.
3. **Preservación estricta de fórmulas en Sheets:**
   - `CUOTAS!H` (`=F{row}*G{row}`) y bloque `RESUMEN` inferior (`SUMIF` / `SUM` sobre filas `2:48`): **jamás sobrescribir valores** sobre esas celdas.
   - `CAJA!B5` (`=SUM(B2:B4)`), `PLANES!N` (`=H{row}-M{row}`), `RETE_ARGENTINA!C8` (`=SUM(C2:C7)`).
4. **Literales exactos y locale `it_IT`:**
   - El sistema depende de cadenas literales exactas en español/italiano: `"SÍ"` *(con tilde)*, `"NO"`, `"PRUEBA"`, `"Attivo"`, `"Inattivo"`, `"Consegnato"`, `"Prenotata"`, `"Provato"`, `"PENDIENTE"`, `"ANULADO"`, `"REGISTRADO"`, `"Mmm AAAA"` en `CUOTAS!J`. AppSheet guarda booleanos como `TRUE/FALSE` o `Y/N`, lo cual rompe los filtros del bot.
   - Fechas almacenadas como texto (`"@"`) en formatos `YYYY-MM-DD` (`PRESENZE`, `ESAME_*`) y `dd/MM/yyyy` (`ALUNNI_AREZZO`, `MOVIMENTI`, `ASD_OUTBOX`); decimales en `it_IT`.
5. **Separación estricta de entidades y canales financieros:**
   - **Dobok != Cuota:** En packs que incluyen Dobok, `MOVIMENTI` debe registrar 2 líneas separadas y `STOCK_AREZZO` recibe el pedido aparte.
   - **Canales de proveedores:** Mercadería de Argentina vs. proveedores europeos no deben mezclar saldos.
   - **Frontera `ASD-Control` (GDPR y contabilidad):** `gas_bot` nunca escribe en la planilla de `ASD-Control` ni asigna numeración oficial de recibos; solo encola en `ASD_OUTBOX` (`PENDIENTE` / `ANULADO`).
   - **Cero precios en vistas públicas** y **cero PII** en `CHS_INT_SHEET_ID` y `MKT_AGGREGATE_SHEET_ID`.
   - **Concurrencia y anti doble clic:** Toda escritura crítica debe respetar `LockService` + idempotencia (`reqId` / `Concepto`), y actualmente **no existen rangos protegidos** en el Sheet que frenen ediciones accidentales manuales.

### 5.3 Implicancia directa para elegir entre AppSheet y PWA (uso exclusivo de Pablo)

| Criterio (foco: Asistencia + Caja + Información) | AppSheet sobre `Database 2026` | AppSheet sobre planilla nueva normalizada + puente GAS | PWA propia (conectada a API GAS modular o backend propio) |
|---|---|---|---|
| **Compatibilidad con `gas_bot` actual** | **Inviable en escritura directa** (`PRESENZE` se borra, `CAJA`/`CUOTAS`/`ESAME_EVENTOS` no son relacionales, col `H` en riesgo, `TRUE/FALSE` rompe `"SÍ"`). | Viable si GAS sincroniza en segundo plano, pero exige duplicar/sincronizar tablas y cuidar conflictos. | **100% compatible** si consume endpoints ligeros/incrementales sobre la misma lógica validada (`LockService`, reglas de cuotas/doboks/ASD). |
| **Velocidad percibida en el celu** | Rápida tras sync inicial; sync en segundo plano. | Media/buena. | **Muy rápida** si se separa la API actual (evitando re-leer todo `readPersonalDashboardData()` en cada acción). |
| **Offline en palestra sin señal** | Nativo en AppSheet. | Nativo en AppSheet. | Implementable con Service Worker + cola offline con `reqId` (ya existe el concepto en el sistema). |
| **Costo** | Gratis hasta 10 usuarios (alcanza mientras sea solo Pablo; si luego entran alumnos, pasa a ~$50/mes Publisher Pro o ~$5–10/usuario/mes). | Igual. | **0 €** (hosting estático + Apps Script actual). |
| **Evolución futura hacia alumnos sin descargas** | Limitado por costo por usuario o falta de login por alumno en Publisher Pro. | Limitado por licenciamiento. | **Sin costo por usuario**, instalable sin tienda y reutiliza la estética pública actual. |
