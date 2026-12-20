# Traspaso Técnico para el Agente `App` — Arquitectura Real del Ecosistema CHUL HAK SAN (3 Niveles)

> **Origen:** `Segretaria` (Centro de Mando de Sabonim Juan Pablo Gil)  
> **Fecha:** 08/12/2026  
> **Política de privacidad y seguridad aplicada:** Este documento es 100% libre de secretos, PINs, URLs `/exec`, tokens, API keys, IDs reales de planillas y PII/saldos reales. Usa exclusivamente referencias simbólicas (`DATABASE_SHEET_ID`, `MZA_SHEET_ID`, `CHS_INT_SHEET_ID`, `MZA_CENSO_SHEET_ID`, `ASD_CONTROL_SHEET_ID`).  
> **Protocolo marcial obligatorio (para prompts de IA, UI y comunicados):** A **Sabomnim Emanuel Fernández**, **Sabonim Tomás Martini**, **Gran Maestro Neldo Sacheto** y a toda persona nombrada como *Sabom, Sabonim, Sabomnim, Sabum, Sabumnim, Maestro o Gran Maestro*, tratarla **SIEMPRE de `usted`** y con respeto formal (nunca voseo/tuteo ni apodos). Usar vocabulario **ITFU** (`Dojang`, `Dobok`, `Tul`, `Chagi`; nunca `tatami` ni `Oss`).

---

## 1. Propósito y alcance del pedido de Pablo

Sabonim Juan Pablo Gil necesita evaluar y diseñar la evolución de `PWA CHS Instructor` para conectar **3 niveles jerárquicos** (con posible extensión a España — Sabonim Tomás Martini), manteniendo **100% intacta y sin degradación** su operación actual en Arezzo, Italia:

1. **Nivel 1 — Director / Maestro (Argentina):** **Sabomnim Emanuel Fernández**
   - Gestiona sus clases directas en Mendoza y tiene visibilidad consolidada de toda su red (`10` grupos únicos, `28` instructores, `~836` alumnos activos al censo nov-2026) más la red internacional con Europa.
2. **Nivel 2 — Directores de Línea / Sedes Internacionales:**
   - **Sabonim Juan Pablo Gil** (`5° Dan`, Arezzo, Italia): mantiene intacta su gestión completa de Arezzo (`Database 2026` + `gas_bot`) y recibe automáticamente en su vista **Red Mendoza** la información agregada, retención y eventos de sus instructores en Argentina.
   - *(Extensible a **Sabonim Tomás Martini**, Barcelona, España — ya integrado en `CHS Internacional`).*
3. **Nivel 3 — Instructores de la línea de Pablo en Argentina (Mendoza):**
   - `6` instructores activos + `1` en pausa docente (`8` centros, `~127` alumnos activos a nov-2026).
   - Necesitan gestionar sus propias clases **igual que Pablo gestiona Arezzo**: sumar/editar alumnos, tomar lista, llevar caja/cuotas en `ARS $`, gestionar exámenes/torneos/indumentaria, captación/volanteo y usar **Chat IA** aislado a sus propios datos, reportando hacia arriba al **Nivel 2 (Sabonim Pablo)** sin exponer su caja privada ni mezclar datos entre instructores.

---

## 2. Mapa real del ecosistema actual (3 Apps Script + 4 Planillas)

### Sistema A — Arezzo / Italia (`gas_bot v8.16`, `@88`)
- **Código:** `c:\Users\gilme\Desktop\Segretaria\scripts\gas_bot\` (incluye `15_PWA_API.gs` con `30` endpoints JSON activos).
- **Planilla:** `DATABASE_SHEET_ID` (`Database 2026`, `18` pestañas, zona `Europe/Rome`, moneda `EUR €`, idioma italiano).
- **Clientes conectados:**
  - `PWA CHS Instructor v14` (`https://chs-instructor.pages.dev`, `Content-Type: text/plain;charset=utf-8`, `reqId` idempotente 6h, `LockService`, tokens SHA-256 en `ScriptProperties` por 30 días).
  - Bot Telegram `@pablo_segretaria_bot` + `Tablero.html` + `4` formularios públicos GDPR (`prova_form`, `iscrizione_form`, `esame_form`, `materiale`).
  - Puente `ASD-Control` (`ASD_CONTROL_SHEET_ID` lectura cacheada `Soci` + cola saliente `ASD_OUTBOX`), Google Calendar, Gmail, Drive Markdown (`pendientes.md`, `inbox`) y `2` triggers diarios (`08:00` y `22:30`).
- **Flujo con `CHS Internacional`:**
  - **Sube (sin PII):** `CENSO_EJECUTIVO` (fila Italia), `EXAMENES_EUROPA`, `RESUMEN_SALDOS`.
  - **Lee en `PWA_GET_MENDOZA`:** pestaña `RETE_ARGENTINA` de `DATABASE_SHEET_ID` (hoy cargada manualmente/por script local) + `RESUMEN_SALDOS` y `LIQUIDACION_MENDOZA_PABLO` de `CHS_INT_SHEET_ID`.

### Sistema B — Mendoza Director (`gas_mendoza v1.0`)
- **Código:** `c:\Users\gilme\Desktop\Segretaria\scripts\gas_mendoza\Codigo.gs` + `Index.html`.
- **Planilla:** `MZA_SHEET_ID` (zona `America/Argentina/Mendoza`, moneda `ARS $`, español formal de `usted`).
- **Estado actual:** En vivo para **Sabomnim Emanuel Fernández** con bot `@sabunimemanuelbot` y WebApp monolítica `Index.html` (`google.script.run`). **Todavía NO tiene una API JSON modular tipo `15_PWA_API.gs` ni soporte CORS para la PWA externa.**
- **Pestañas originales intactas (`4`):**
  - `Respuestas de formulario 1`
  - `ALUMNOS`: `ID`, `Nombre`, `NombreCorto`, `Nacimiento`, `Sede`, `Cinturón`, `Estado` (`Activo`/`Baja`/`Inactivo`), `Tutor`, `Celular`, `Bonificado`, `Condición Médica`, `Obra Social`.
  - `MOVIMIENTOS`: `Fecha`, `ID`, `Alumno`, `Tipo`, `Monto`, `Detalle`, `Mes`.
  - `CONFIG`: `CUOTA_VALOR`, `RECARGO_PCT`, `DIA_LIMITE_BONIF`, `DIA_AVISO_CUOTA`, `MESES_SIN_EXAMEN`, `DIAS_AVISO_VENC`, `LIBRETA_DIAS`.
- **Pestañas auxiliares (`6`):**
  - `ASISTENCIA` (`Fecha | Sede | Turno | ID | Alumno | Estado | Notas` — idempotente por `Fecha + Sede`)
  - `CAJA_ARS` (`Efectivo Mendoza`, `Transferencia / Banco`, `TOTAL DISPONIBLE`, `Fondo Exámenes`, `Fondo Torneos`)
  - `EXAMENES_TORNEOS`
  - `NOTAS_BOT`
  - `ARANCELES_CHS` (parámetros configurables de aranceles e instructores de línea Pablo)
  - `DETALLE_EVENTOS_RED` (registro de eventos de red y cálculo automático de comisiones)
- **Censo consolidado (`MZA_CENSO_SHEET_ID`):** Lee `10` grupos únicos aplicando regla de deduplicación (los subgrupos de `Rocío Bonvecino` y `Oliver Marín` ya viven dentro del bloque de `Juan Pablo Gil` para no sumarlos doble).
- **Motor Arancelario y Comisiones Línea Pablo (`calculatePabloCommissionARS`):**
  - Calcula en `ARS $` la comisión diferencial según grado Dan (`PABLO_DAN = 5`, instructores `1°` a `4°` Dan):
    - *Examen Gup:* arancel base menos descuento fijo (`GUP_BASE_DESC`) y `1` alumno libre por gastos por instructor; diferencial = `(PABLO_DAN - instructorDan) × 10%`.
    - *Examen Dan:* `1°–3° Dan` con descuento `AATEE` + diferencial (`1°–2° Dan` presentan directo vía Sabonim Pablo `5° Dan`); `4°–6° Dan` monto fijo por escalón.
    - *Otros conceptos:* `Cuota AATEE`, `Curso Pre-Dan`, `Curso de Juez`, `Seminario` (monto fijo por escalón); `Torneo` (sin alumno libre general; solo exentos Danes >18 años que trabajen como staff/árbitros); `Indumentaria` y `Libreta` son solo informativos (`$0` comisión).
- **Puente ascendente (`syncMendozaTotalsToCHSInternacional`):** Sube a `CHS_INT_SHEET_ID` totales netos de red (`CENSO_EJECUTIVO`) y exclusivamente registros filtrados de la línea de Pablo (`LIQUIDACION_MENDOZA_PABLO`, cero PII de otros instructores).

### Sistema C — Hub Internacional Compartido (`gas_chs_internacional v2.0/v3.0`)
- **Código:** `c:\Users\gilme\Desktop\Segretaria\scripts\gas_chs_internacional\Codigo.gs`.
- **Planilla:** `CHS_INT_SHEET_ID` (`CHS Internacional - Red Central ARG/ESP/ITA`).
- **Usuarios con PIN en `ScriptProperties`:** `pablo` (`admin`, Italia), `emanuel` (`master`, Argentina), `tomas` (`instructor`, España).
- **Pestañas:** `RESUMEN_SALDOS`, `ARGENTINA_EMANUEL`, `EXAMENES_EUROPA`, `STOCK_EUROPA`, `PEDIDOS_Y_COMPRAS_EU`, `CENSO_EJECUTIVO`, `LIQUIDACION_MENDOZA_PABLO`.
- **Regla financiera Europa (`EUR €`):** Separa estrictamente `Sabomnim Emanuel (Arg)` vs `Proveedor Europeo` (no suma deuda con Sabomnim Emanuel) vs `Cruce Pablo ↔ Tomás`.

### Sistema D — Nivel 3 (Instructores de Pablo en Argentina)
- Hoy **no tienen sistema ni app propia**: llevan planillas/notas sueltas y reportan novedades en la reunión semanal de equipo (sábados `16:00` ARG / `20:00` ITA).

---

## 3. Realidad operativa de Nivel 3 (Argentina) vs Arezzo (Italia)

La PWA debe adaptar idioma, moneda, validaciones y módulos según el perfil/región del usuario (`locale`, `currency`, `timezone`, `featureFlags`):

| Dimensión | Arezzo — Italia (Nivel 2 Pablo) | Mendoza — Argentina (Nivel 3 Instructores / Nivel 1 Maestro) |
|---|---|---|
| **Idioma / WhatsApp** | Italiano (`ITFU`, sin `Oss`, sin precios públicos) | Español argentino (`ITFU`, trato formal `usted` a Sabonim/Maestro en IA y reportes) |
| **Moneda / Cuentas** | `EUR €` (`Cuenta ASD`, `Efectivo`, `Banco Personal`) | `ARS $` (`Efectivo`, `Transferencia / Alias / Mercado Pago`, `Fondo Exámenes`, `Fondo Torneos`) |
| **Cumplimiento / Ficha** | A.S.D. italiana: `Codice Fiscale`, `Tesseramento UISP`, `Certificato Medico` Drive, `Passaporto`, `ASD_OUTBOX`, `Domanda PDF` | Argentina: `DNI` / `Nacimiento`, `Tutor` (si menor), `Obra Social`, `Condición Médica`, `Bonificado`, `Recargo por mora` tras día límite (`CONFIG`) |
| **Sedes y Turnos** | `8` turnos fijos en `ATTENDANCE_GROUPS` (`10_Asistencia.gs`) | **100% dinámicos/configurables** por cada instructor (cada uno abre/cierra sedes y horarios) |
| **Módulos activos en App** | Hoy, Lista, Caja EUR, Info/Alumnos, IA, Volanteo GPS, Examen, Stock, Mendoza, Herramientas | Hoy, Lista (turnos propios), Alumnos + Pruebas + Cumpleaños + WA en ES, Caja/Cuotas ARS, Exámenes/Torneos, Pedidos Indumentaria/Libretas, Volanteo/Captación, Chat IA aislado |

### Roster actual de la línea de Pablo en Mendoza (referencia sin PII)
- **Sabonim Rocío Bonvecino** (`4° Dan` · `2` sedes · rol interno: logística, censo y pedidos de indumentaria)
- **Quilla Moreno** (`2° Dan` · `1` sede · rol interno: imagen institucional, volantes y redes)
- **Agustina Resa** (`1° Dan` · `1` sede · rol interno: información interna/externa y exhibiciones)
- **Fabricio Martínez** (`1° Dan` · `1` sede · rol interno: tablas, accesorios y publicidad)
- **Daniel Barros** (`1° Dan` · `2` sedes · foco: acompañamiento pedagógico y anímico)
- **Oliver Marín** (`1° Dan` · `1` sede · foco: inicio docente y captación)
- *(En pausa docente temporal: Ezequiel Guzzanti)*

---

## 4. Flujo de datos ascendente (Pirámide de visibilidad y privacidad estricta)

### Regla inviolable de privacidad (Zero PII cross-tenant + GDPR Italia)
- `Database 2026` (Arezzo) contiene datos sensibles Art. 9 GDPR bajo una A.S.D. italiana: **PROHIBIDO** dar acceso de lectura o escritura a `Database 2026` o `gas_bot` a instructores de Argentina o terceros.
- Cada instructor es dueño privado de sus alumnos (teléfonos, salud, obra social) y de su caja personal / cuotas cobradas. **Ningún par ve los datos de otro instructor, y arriba sube solo lo necesario para coordinación y liquidación.**

### Qué sube de Nivel 3 (Instructor AR) → Nivel 2 (Sabonim Pablo — `Red Mendoza`)
1. **Censo vivo por instructor:** sedes activas, turnos, total alumnos activos, altas/bajas del mes, distribución kids/adultos y por cinturón *(reemplaza la carga manual de `RETE_ARGENTINA`)*.
2. **Salud operativa y retención:** `%` asistencia mensual promedio y alertas de deserción / baja de actividad para acompañamiento temprano (ej. detectar rápido si un instructor está cayendo en alumnos).
3. **Eventos y coordinación operativa:** postulantes a Examen Gup/Dan, competidores a Torneos y pedidos de indumentaria/libretas (alimentando a Rocío/Pablo/Sabomnim Emanuel).
4. **Captación:** actividad de volanteo (meta grupal `300` volantes `3×/sem`) y clases de prueba/conversión.

### Qué sube de Nivel 2 → Nivel 1 (Sabomnim Emanuel Fernández) y baja de Nivel 1 → Nivel 2
- **Nivel 2 → Nivel 1:** Censo consolidado de red (con deduplicación de subgrupos para no duplicar la línea de Pablo), resúmenes de eventos y saldos/pedidos en `CHS Internacional` (sin PII de alumnos).
- **Nivel 1 → Nivel 2:** Liquidación de comisiones `LIQUIDACION_MENDOZA_PABLO` ya implementada en `gas_mendoza` → `CHS_INT_SHEET_ID` → `PWA_GET_MENDOZA`.

---

## 5. Requisitos críticos de IA multi-usuario

Para que los instructores usen la IA *"igual que Pablo"* sin riesgos ni fugas:
1. **Aislamiento estricto por tenant:** El `systemPrompt` y las herramientas de un instructor SOLO pueden leer/escribir sus propios alumnos, asistencia, caja ARS, eventos y tareas. Jamás accede a Calendar/Gmail/Drive personales de Pablo ni a datos de otros instructores.
2. **Confirmación humana obligatoria:** Mantener el patrón actual (`proposedActions` + botón `Confirmar y Ejecutar`) antes de toda mutación en base de datos/planilla.
3. **Gobernanza de API Key y cuotas:** Hoy `gas_bot` consume Gemini Flash-Lite/Flash desde `ScriptProperties`. Al pasar de `1` usuario a `6–28` instructores hace falta rate-limit por usuario/día y decidir si la key corre centralizada en backend/proxy con límites o por grupo.
4. **Reglas del prompt:** Vocabulario ITFU obligatorio (`Dojang`, `Dobok`, `Tul`, `Chagi`; sin `tatami`/`Oss`) y trato formal de `usted` a todo `Sabom/Sabonim/Sabomnim/Maestro/Gran Maestro`.

---

## 6. Restricciones técnicas y puntos de decisión para aconsejar a Pablo

Pablo pidió consejo expreso sobre si conviene **1 sola app multi-rol** o **apps separadas** y cómo estructurar los 3 niveles sin dañar Arezzo:

1. **Invariante #1 — Arezzo intocable:** `gas_bot v8.16`, `Database 2026` y el flujo diario de Pablo en Arezzo no deben perder funcionalidades ni sufrir latencia ni conflictos de `LockService`.
2. **Invariante #2 — 1 sola PWA con RBAC vs múltiples apps:** Conviene evaluar fuertemente **1 sola PWA** (`https://chs-instructor.pages.dev` o evolución) donde el login resuelva rol + región + permisos (`instructor_ar`, `director_ita`, `master_ar`, `instructor_esp`), evitando mantener `3` frontends separados con el mismo código base.
3. **Invariante #3 — Límites de Google Apps Script al escalar:** Cada GAS tiene tope de 6 min, `LockService` serializado y cuotas diarias. Si se multiplican planillas individuales con `clasp`, mantener `6` instructores hoy (y hasta `28` mañana en toda la red de Sabomnim Emanuel) genera alta fricción de actualizaciones.
4. **Alternativas de topología backend para que `App` compare y recomiende a Pablo:**
   - **Opción A — GAS federado 100% Sheets:** `gas_bot` (Arezzo) + `gas_mendoza` con nueva API PWA (Sabomnim Emanuel) + 1 backend GAS multi-instructor AR (o plantilla por instructor) que sincronice agregados a `CHS_INT_SHEET_ID`. *Pros:* €0, respaldo visual en Sheets. *Contras:* mantenimiento manual/clasp y límites de concurrencia si sube a 28 instructores.
   - **Opción B — Backend multi-tenant moderno (ej. Cloudflare Workers + D1, aprovechando el stack Cloudflare ya usado en `Desktop\App`) + espejo/puente a Sheets:** Auth/RBAC real de 3 niveles, aislamiento por `tenant_id`, IA con rate-limit centralizado, escalable a 28+ instructores y 836+ alumnos, manteniendo `gas_bot` intacto para Arezzo en Fase 1 y sincronizando resúmenes hacia `CHS Internacional` / Sheets.
   - **Opción C — Estrategia híbrida por fases:** Fase 1 = unificar UI multi-rol en la PWA + exponer API PWA en `gas_mendoza` para **Sabomnim Emanuel** (Nivel 1) + lanzar módulo multi-instructor AR (Nivel 3) alimentando automáticamente `Red Mendoza` de Pablo, dejando `gas_bot` (Arezzo) intacto salvo ampliar `PWA_GET_MENDOZA` para leer el feed en vivo.
5. **Invariante #4 — Turnos dinámicos:** A diferencia de Arezzo (`8` turnos fijos en código), el modelo de datos para Nivel 1 y Nivel 3 debe permitir que cada instructor cree/edite sus propias sedes, días y horarios.

---

## 7. Canal de comunicación con Pablo (aclaración clave)

Pablo preguntó a `App` si podía responderle por Telegram o cómo mantener un contacto más fluido mientras da clases.
- **Hecho técnico del entorno:** El agente `App` dentro de Antigravity **NO** tiene conexión ni webhook de Telegram; los bots (`@pablo_segretaria_bot`, `@sabunimemanuelbot` y el de `CHS Internacional`) corren aislados en Google Apps Script.
- **Recomendación práctica:** Que `App` consolide sus preguntas de diseño en formato corto y numerado (con opciones `A / B / C` recomendadas) en su respuesta o en un archivo dentro de `App\Contexto\`, para que Pablo pueda responder rápido en 1 minuto al volver de dar clase (incluso dictando por voz en Antigravity).

---

## 8. Cómo coordinar cambios de backend con `Segretaria` (Single Writer)

Por regla de fronteras entre workspaces, `Segretaria` es el único agente autorizado a editar y desplegar con `clasp` los proyectos `scripts\gas_bot\`, `scripts\gas_mendoza\` y `scripts\gas_chs_internacional\`.
- Cuando `App` defina qué endpoints necesita en `gas_bot` (por ej. ampliar `PWA_GET_MENDOZA`), en `gas_mendoza` (API PWA para Sabomnim Emanuel) o en `gas_chs_internacional`, deberá documentar el contrato en `App\Contexto\pedido_<tema>.md` y dejarle a Pablo **1 sola línea copiable** para pasársela a `Segretaria`.
