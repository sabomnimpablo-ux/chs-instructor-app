# Arquitectura Integral — Red CHS 3 Niveles (Taekwon-Do ITFU · CHUL HAK SAN)

> **Fecha:** 2026-12-08  
> **Estado:** Propuesta arquitectónica completa (sin cambios aplicados en producción)  
> **Principio rector:** **Arezzo (`PWA v14` + `gas_bot v8.16`) es 100% intocable.** Ningún experimento o alta de red altera ni comparte ejecución con tu sistema actual en Italia.

---

## 1. Resumen Ejecutivo y Recomendación Principal

Para conectar los **3 niveles** de la escuela (Maestro en Mendoza, vos en Italia + tu línea en Mendoza, y tus instructores en Argentina) manteniendo costo **€0**, privacidad estricta y la misma experiencia ágil de tu App actual:

1. **Frontend — 1 sola PWA unificada multi-rol (`https://chs-instructor.pages.dev`):**
   - Mismo código estático gratuito en Cloudflare Pages.
   - Al iniciar sesión, el backend devuelve un `profile` que adapta automáticamente moneda (`EUR` vs `ARS`), idioma (`it-IT` vs `es-AR`), cuentas de caja, plantillas de WhatsApp, trato (`usted` obligatorio para el Nivel 1) y pestañas visibles.
   - Un instructor de Argentina ve **solo su escuela** (Asistencia, Caja/Cuotas ARS, Alumnos, Asistente IA, Exámenes, Volanteo/Enlaces). Vos ves tu gestión de Arezzo + tu **Red Mendoza en vivo**. El Maestro ve su gestión + el **Tablero Global de la Escuela**.
2. **Backend para Instructores AR — Modelo B2 (Federado €0 en Apps Script + 1 Sheet privado por instructor + 1 Hub de Red):**
   - Se crea un proyecto Apps Script separado llamado **`gas_red_ar`** (no toca `gas_bot` de Arezzo).
   - Cada instructor en Argentina tiene **su propio Google Sheet privado** (su base de alumnos, asistencias, caja ARS y cuotas le pertenecen y quedan aisladas).
   - Un único deploy de `gas_red_ar` atiende a todos los instructores mediante su token de sesión (`userId` + `sheetId`) y reporta **únicamente totales agregados y eventos/exámenes** hacia una planilla central llamada **`CHS_RED_HUB`**, que alimenta en vivo tu pestaña **Mendoza** en la PWA.
3. **Nivel 1 (Maestro — Sabomnim Emanuel Fernández):**
   - Se conecta a la misma PWA mediante endpoints `PWA_*` livianos agregados sobre **`gas_mendoza`** y **`gas_chs_internacional`**, respetando intacta su planilla actual y aplicando el **protocolo marcial de trato formal de `usted`** en toda pantalla, saludo, alerta y respuesta de IA.
4. **Garantía Arezzo Intocable:**
   - `gas_bot v8.16`, `Database 2026`, `ASD-Control`, los formularios GDPR italianos (`iscrizione_form`, `prova_form`, `esame_form`) y tu bot personal de Telegram permanecen completamente aislados.

---

## 2. Diagnóstico del Ecosistema Actual vs. Arquitectura Propuesta

### 2.1 Ecosistema Actual (4 piezas hoy desconectadas en la base)

```mermaid
flowchart TB
    subgraph IT["Italia · Arezzo (Producción Intocable)"]
        PWA["PWA v14 (Cloudflare Pages)"] --> GAS_IT["gas_bot v8.16 (30 endpoints)"]
        GAS_IT --> DB_IT[("Database 2026 (EUR · GDPR IT)")]
        GAS_IT -.->|"Solo lectura"| ASD[("ASD-Control")]
        DB_IT -->|"RETE_ARGENTINA (estática/manual)"| GAS_IT
    end

    subgraph INT["Red Central Internacional"]
        GAS_INT["gas_chs_internacional"] --> DB_INT[("CHS Internacional (CENSO + LIQUIDACION_MENDOZA_PABLO)")]
    end

    subgraph MZA["Mendoza · Sabomnim Emanuel Fernández"]
        GAS_MZA["gas_mendoza (Tablero HTML + Bot)"] --> DB_MZA[("Planilla Mendoza (ARS)")]
        GAS_MZA -->|"Sync totales + línea Pablo (sin PII)"| DB_INT
    end

    subgraph AR_INST["Instructores Línea Pablo en Argentina (hoy 6, 1° a 4° Dan)"]
        HOY["Sin App unificada · Carga manual / censo periódico"]
    end

    GAS_IT -->|"Lee LIQUIDACION_MENDOZA_PABLO + RETE_ARGENTINA"| DB_INT
    GAS_IT -->|"Censo agregado sin PII"| DB_INT
```

**Diagnóstico clave:**
- Tu `PWA v14` + `gas_bot v8.16` ya resuelve el 100% de la gestión de clase en campo (offline, WhatsApp en 1 toque, voz con IA, caja, alumnos, exámenes, volanteo).
- `gas_mendoza` ya tiene el motor arancelario (`ARANCELES_CHS`) y el puente de liquidación sin PII (`LIQUIDACION_MENDOZA_PABLO`).
- `RETE_ARGENTINA` en tu planilla de Arezzo hoy es estática: **no recibe datos en vivo** de lo que cargan tus instructores día a día.

### 2.2 Flujo Propuesto — Red CHS 3 Niveles (Datos Privados Abajo · Solo Totales Arriba)

```mermaid
flowchart BT
    subgraph N3["Nivel 3 · Instructores Línea Pablo (Argentina)"]
        I1["Instructor AR #1 (Sheet Propio ARS)"]
        I2["Instructor AR #2 (Sheet Propio ARS)"]
        IN["Instructor AR #N (Sheet Propio ARS)"]
        PWA3["Misma PWA · Perfil Instructor AR"] --> GAS_AR["gas_red_ar (1 backend central €0)"]
        GAS_AR --> I1
        GAS_AR --> I2
        GAS_AR --> IN
    end

    subgraph HUB["Hub de Red (Sin PII de alumnos ni caja privada)"]
        RED_HUB[("CHS_RED_HUB: RESUMEN_RED_EN_VIVO + EVENTOS_RED_LINEA")]
    end

    subgraph N2["Nivel 2 · Sabonim Pablo Gil (Arezzo + Línea Mendoza)"]
        PWA2["Misma PWA · Perfil Arezzo + Red"] --> GAS_IT2["gas_bot v8.16 (Arezzo intocable)"]
        GAS_IT2 -->|"Lectura rollup en vivo"| RED_HUB
        GAS_IT2 --> DB_IT2[("Database 2026 (Arezzo)")]
    end

    subgraph N1["Nivel 1 · Sabomnim Emanuel Fernández (Maestro · Trato Usted)"]
        PWA1["Misma PWA · Perfil Maestro"] --> GAS_MZA2["gas_mendoza (endpoints PWA_*)"]
        GAS_MZA2 --> DB_MZA2[("Planilla Mendoza")]
        GAS_MZA2 -->|"Totales netos sin PII"| DB_INT2[("CHS Internacional")]
        GAS_IT2 -->|"Censo Arezzo sin PII"| DB_INT2
    end

    GAS_AR -->|"Rollup automático: activos, sedes, % asist., exámenes"| RED_HUB
    RED_HUB -->|"Conciliación aranceles / exámenes línea Pablo"| DB_INT2
```

---

## 3. Comparativa Técnica de Arquitecturas

### 3.1 Frontend: ¿1 App Multi-Rol o Apps Separadas?

| Criterio | 1 PWA Multi-Rol *(Recomendada)* | 3 Apps Separadas |
|---|---|---|
| **Mantenimiento** | **1 solo código base.** Toda mejora (ej. mejoras de asistencia o IA) llega a los 3 niveles a la vez. | 3 repositorios o carpetas que divergen y multiplican bugs por 3. |
| **Seguridad y vistas** | El backend controla qué devuelve según el token; el frontend oculta pestañas que no corresponden al rol. | Aislado por URL distinta, pero mismo nivel de seguridad real que un token por rol. |
| **Instalación móvil** | Mismo enlace PWA (`chs-instructor.pages.dev`) parametrizado con `#url=...&u=...` para cada usuario. | 3 dominios o proyectos Cloudflare distintos. |
| **Costo** | **€0** (Cloudflare Pages). | €0, pero triple trabajo operativo. |

### 3.2 Backend para Instructores AR: B1 vs B2 vs B3

| Opción | Descripción | Costo | Ventajas | Riesgos / Límites | Veredicto |
|---|---|---|---|---|---|
| **B1: Clonación pura** | 1 proyecto Apps Script + 1 Sheet + 1 Gemini Key por instructor | €0 | Aislamiento físico total entre instructores | Si tenés 10 instructores y mejorás 1 bug, tenés que desplegar 10 veces. Límite de triggers por cuenta Google y gestión manual de N URLs/claves. | Descartada para escalar |
| **B2: Federado en Apps Script + Sheets** | **1 `gas_red_ar` central** + **1 Google Sheet privado por instructor** + **`CHS_RED_HUB`** | **€0** | **1 solo deploy** para todos; cada instructor tiene su planilla Google exportable/auditada; 100% compatible con Sheets/Telegram/Mendoza; fácil onboarding en 2 minutos. | Latencia típica Apps Script (~1–2.5 s, mitigada con caché + cola offline de la PWA). Ideal hasta **30–40 instructores**. | **RECOMENDADA HOY** |
| **B3: Cloudflare Workers + D1 (SQLite)** | API serverless en el edge + base relacional única multi-tenant | €0 (Free tier: 100k req/día) | Respuesta <150 ms, escala a 500+ instructores, consultas cruzadas instantáneas. | Los instructores no ven una planilla Google Sheets nativa salvo que se construya un exportador/espejo. Requiere cuenta/configuración extra en Workers + almacenamiento de secretos. | **Evolución futura** |

> [!TIP]
> **Diseño a prueba de futuro:** Al respetar exactamente el mismo contrato JSON `PWA_*` en la PWA, podemos arrancar hoy con **B2 (Apps Script + Sheets, €0)** y, si la escuela crece a más de 30–40 instructores, migrar el backend a **B3 (Cloudflare Workers + D1)** sin cambiar la interfaz de la App.

---

## 4. Mapa de los 3 Niveles y Matriz de Permisos / Privacidad

| Dimensión | Nivel 3 — Instructores AR *(Línea Pablo)* | Nivel 2 — Sabonim Pablo Gil *(Italia + Red)* | Nivel 1 — Sabomnim Emanuel Fernández *(Maestro)* |
|---|---|---|---|
| **Trato y tono** | Español argentino cercano (`vos` / `Sabonim`) | Italiano en WA alumnos + español en gestión | **Español formal de `usted` obligatorio** (sin voseo ni apodos) |
| **Moneda y cuentas** | **ARS ($)** · Efectivo, Transferencia/MP, Banco | **EUR (€)** · Efectivo, Banco Personal, Cuenta ASD | **ARS ($)** propio + lectura **EUR/ARS** en Red Global |
| **Gestión propia** | Alumnos, Asistencia (offline), Caja/Cuotas ARS, Exámenes, Volanteo, Enlaces | Todo Arezzo (`PWA v14` completa) | Sus alumnos Mendoza, Asistencia, Caja ARS, Cuotas, Eventos |
| **Asistente IA** | **Sí** (voz `es-AR`, consultas, altas, lista, cuotas ARS, caja ARS) | **Sí** (`gas_bot` + Drive `pendientes.md` + Calendar) | **Sí** (voz `es-AR`, acciones Mendoza + consultas Red, trato de `usted`) |
| **Qué ve de otros** | **Nada.** Aislamiento total; solo ve su propia escuela. | **Ve su línea en Mendoza en vivo** (totales por instructor, alertas, exámenes y liquidación ARS) + su Arezzo. | **Ve su planilla Mendoza + Red Global** (Argentina total neto, Italia censo sin PII, España censo sin PII, saldos ARS/EUR). |
| **Qué sube al nivel superior** | **Solo totales agregados** (activos, sedes, asistencia %, vencimientos) + **eventos/exámenes** para liquidación arancelaria. | **Solo censo agregado de Arezzo** (sin PII) hacia `CHS_INT_SHEET_ID`. | N/A (nivel superior de la escuela). |
| **Qué NUNCA sube** | Teléfonos, DNI, salud/patologías, movimientos privados de caja ni cuotas personales del instructor. | Datos GDPR de Arezzo (`ALUNNI_AREZZO`, certificados, caja personal, `ASD-Control`). | Datos privados de sus alumnos directos hacia instructores inferiores. |

---

## 5. Asistente IA para Instructores (Control, UX y Costos)

- **Experiencia idéntica a la tuya:** Pestaña `IA` con dictado por voz (`es-AR`), chips rápidos adaptados a Argentina (*"¿Quién debe cuota?"*, *"Resumen hoy"*, *"Anotar gasto"*, *"Pasar lista"*) y tarjetas de confirmación **`Confirmar y Ejecutar`** antes de escribir en la planilla del instructor.
- **Acciones permitidas para Nivel 3:**
  1. Consultas en vivo sobre su alumnado, cuotas pendientes, cumpleaños y caja ARS.
  2. `RECORD_ATTENDANCE` (tomar lista por voz o texto contra su propio roster).
  3. `RECORD_PAYMENT` / `REGISTER_ABBONAMENTO` (cobrar cuota mensual en ARS).
  4. `UPDATE_CAJA` (ingresos/egresos en ARS).
  5. `UPSERT_STUDENT` (alta o edición rápida de alumno propio).
  6. `ADD_EXAM_CANDIDATE` (anotar postulante a examen).
- **Seguridad de la API Key:** La clave de Gemini vive **exclusivamente** en `ScriptProperties` de `gas_red_ar`. Ningún instructor la ve ni necesita cuenta de Google Cloud.
- **Control de cuota y costos:**
  - Modelo principal: **Gemini Flash-Lite** (con fallback a Flash).
  - Costo estimado para 6–15 instructores en uso diario de clase: **\$0 a \$2 USD/mes** en capa paga estándar (o dentro de cuota gratuita si aplica).
  - **Rate limit por instructor en backend:** tope configurable (ej. `40` consultas/día por `userId` en `CacheService`) para evitar abuso accidental o bucles.

---

## 6. Estructura de Datos: Sheet por Instructor AR y `CHS_RED_HUB`

### 6.1 Plantilla de Planilla por Instructor (`CHS_AR_<ID_INSTRUCTOR>`) — 7 Pestañas

Sin columnas legales italianas (`Codice Fiscale`, `UISP`, `ASD-Control`, `Passaporto Sportivo`), optimizada para Argentina y Pesos Argentinos (`ARS`):

| Pestaña | Columnas clave | Uso en la PWA |
|---|---|---|
| `ALUMNOS` | `ID` (`AR01-001`), `Apellido y Nombre`, `Nombre Corto`, `Sede`, `Turno`, `Grado / Cinturón`, `Estado`, `Fecha Nacimiento`, `DNI`, `Celular WA`, `Tutor`, `Salud / Obra Social`, `Notas` | Ficha de alumnos, cumpleaños sin edad, WhatsApp en 1 toque |
| `ASISTENCIA` | `Fecha` (`YYYY-MM-DD`), `Sede`, `Turno`, `ID Alumno`, `Alumno`, `Estado` (`SÍ`/`NO`/`PRUEBA`), `Notas` | Toma de lista offline + cálculo de rachas (`>=2` faltas) |
| `CUOTAS` | `ID Alumno`, `Alumno`, `Sede`, `Familia`, `Modalidad`, `Cuota Base (ARS)`, `Pagado Hasta`, `Próximo Cobro`, `Estado`, `Notas` | Alertas de vencimiento y cobro en 1 toque |
| `CAJA_ARS` | Filas fijas: `Efectivo`, `Transferencia / MP`, `Banco`, `TOTAL DISPONIBLE` (`=SUM(...)`), `Apartado Exámenes/Torneos` | Hero card de Caja ARS + Arqueo exacto |
| `MOVIMIENTOS` | `Fecha y Hora`, `ID Alumno`, `Alumno`, `Sede`, `Tipo`, `Importe (ARS)`, `Cuenta`, `Detalle`, `Mes` | Libro diario de cobros, gastos y ajustes |
| `EXAMENES` | `Evento ID`, `Fecha`, `Tipo` (`Examen Gup`/`Examen Dan`/`Torneo`), `Sede`, `ID Alumno`, `Alumno`, `Grado Actual`, `Grado Aspira`, `Pagado`, `Importe (ARS)`, `Aprobado`, `Reportado Hub` | Gestión en mesa + reporte automático de totales al Hub |
| `CONFIG` | `Clave`, `Valor` (`INSTRUCTOR_NOMBRE`, `SEDES_JSON`, `TURNOS_JSON`, `CUOTA_DEFAULT_ARS`, `RECARGO_MORA_PCT`, `DIA_VENCIMIENTO`, `ALIAS_PAGO`, `WA_FIRMA`) | Personaliza sedes, turnos y precios sin tocar código |

### 6.2 Planilla Hub de Red (`CHS_RED_HUB`) — 3 Pestañas

| Pestaña | Propósito | Contenido |
|---|---|---|
| `INSTRUCTORES` | Directorio y seguridad multi-tenant | `userId`, `nombre`, `gradoDan`, `lineaSuperior` (`pablo`), `sedesResumen`, `sheetId`, `pinHashSha256`, `estado` (`Activo`/`Pausado`), `aiQuotaDia` |
| `RESUMEN_RED_EN_VIVO` | Snapshot agregado por instructor (0 PII) | `userId`, `nombre`, `sedesCount`, `activosCount`, `bajasCount`, `asistenciaMesPct`, `alertasCuotaCount`, `pruebasMesCount`, `ultimaActividad`, `updatedAt` |
| `EVENTOS_RED_LINEA` | Reporte de exámenes/torneos de la línea | `registroId`, `fecha`, `tipo`, `evento`, `userId`, `instructor`, `gradoDan`, `cantidad`, `libres`, `comisionables`, `comisionPabloARS`, `estado` (`Reportado`/`Conciliado`/`Pagado`) |

> [!NOTE]
> **Conexión directa con tu liquidación:** Al usar las mismas reglas de escalón Dan que `gas_mendoza` (`ARANCELES_CHS`), cuando un instructor cierra un examen en su App, `CHS_RED_HUB` calcula automáticamente la cantidad comisionable y deja el evento listo para conciliar con `LIQUIDACION_MENDOZA_PABLO`.

---

## 7. Hoja de Ruta en 4 Fases (Segura e Incremental)

| Fase | Alcance | Qué se toca | Resultado verificable |
|---|---|---|---|
| **Fase 1** | **PWA Multi-Perfil retrocompatible + Demo 3 Niveles** | Solo `App/pwa/` (`PWA v15`). Cero cambios en `gas_bot`. | Podés probar los 3 perfiles (**Maestro**, **Pablo**, **Instructor AR**) en Modo Demo desde tu celular y verificar que tu Arezzo en vivo sigue idéntico. |
| **Fase 2** | **Backend `gas_red_ar` + 1 Instructor Piloto** | Nuevo proyecto Apps Script `gas_red_ar` + `CHS_RED_HUB` + 1 Sheet piloto (coordinado vía archivo puente para `Segretaria`). | 1 instructor de confianza en Argentina usa la App real con su propia planilla, IA por voz, asistencia offline y WhatsApp ES-AR. |
| **Fase 3** | **Red Mendoza en vivo + Onboarding de instructores** | Lectura opcional en `PWA_GET_MENDOZA` de `RESUMEN_RED_EN_VIVO` + alta de los demás instructores. | Tu pestaña **Mendoza** muestra en vivo alumnos, sedes, actividad y exámenes de toda tu línea junto a tu liquidación ARS. |
| **Fase 4** | **Nivel 1 — App del Maestro** | Endpoints `PWA_*` en `gas_mendoza` + vista **Red Global** en la PWA (con trato formal de **usted** auditado). | Sabomnim Emanuel Fernández accede desde la misma PWA a su gestión en Mendoza + tablero internacional en vivo. |

---

## 8. Cómo Mantener Comunicación Fluida Mientras Estás en Clase

- **Realidad técnica:** Esta sesión de Antigravity corre localmente en tu PC y **no tiene un canal entrante en vivo desde Telegram**. Es decir, un mensaje que mandes por Telegram no despierta automáticamente esta conversación.
- **Mejor flujo práctico entre clases:**
  1. **Opción más rápida (directa):** Dejame tus respuestas cortas (`1A, 2A, 3A` o una nota de audio transcrita por el teclado del celular) en el chat de Antigravity apenas salgas de clase.
  2. **Opción desde la calle (vía Telegram -> PC):** Si estás en el auto o en el dojang y querés dictar una idea o decisión larga por voz, mandale un audio a tu bot `@pablo_segretaria_bot` diciendo *"Anotá en inbox decisión sobre App instructores: ..."*; al llegar a tu computadora copiás esa nota acá en 5 segundos.
  3. *(Opcional futuro)* Si quisieras automatizarlo después, podría armarse un lector bajo demanda de una carpeta/nota puente en Drive cuando abras una sesión en PC, pero para avanzar hoy lo más ágil es responder directo con las opciones cortas.
