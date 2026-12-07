# Pedido de Endpoints PWA — Fase 6 (`gas_bot v8.16`)

> **Proyecto destino:** `Segretaria\scripts\gas_bot\15_PWA_API.gs`  
> **Canal:** `POST <EXEC_URL>?api=pwa` (JSON con `{ channel: "pwa", action, token, reqId, payload }`)  
> **Seguridad / Privacidad:** Cero PINs, cero URLs reales, cero tokens ni PII. Toda escritura pasa por `pwaExecuteWrite_` (`LockService` 15s + idempotencia `reqId` 6h).

---

## Objetivo
Habilitar desde la **PWA CHS Instructor (`v11`)** el ciclo completo de **cierre/promoción de exámenes en sala** y la **analítica cruzada Volanteo GPS vs Clases de Prueba**, manteniendo a Google Apps Script + Google Sheets como única fuente de verdad.

---

## Nuevos Actions (`3` endpoints aditivos -> `30` totales)

### 1. `PWA_EXAM_UPDATE_CONFIG` *(escritura idempotente)*
- **Protección:** `pwaExecuteWrite_` (`LockService` 15s + `reqId` 6h).
- **Payload:** `{ fecha?, evento?, sede?, tarifaExamen?, tarifaPassaporto?, estado?, gruppiOrari?, scadenzaIscrizioni?, notePubbliche? }`.
- **Validaciones:**
  - Sanitizar prefijos de fórmula (`^[=+\-@]`) en campos de texto.
  - Validar `estado` permitido (`"Abierto"` o `"Cerrado"`) si se envía.
  - Validar importes `>= 0` para `tarifaExamen` / `tarifaPassaporto` si se envían.
- **Lógica:** Actualizar fila `2` de `ESAME_EVENTOS` reutilizando la lógica de `EXAM_UPDATE_CONFIG` (`11_Examen.gs` / `09_Tablero_API.gs`), ejecutar `SpreadsheetApp.flush()` y `examSyncToCHSInternacional()`, y recalcular totales con `getExamenDashboardData()`.
- **Respuesta `data`:** `{ evento, totales }`.

### 2. `PWA_EXAM_CLOSE_AND_PROMOTE` *(escritura idempotente crítica)*
- **Protección:** `pwaExecuteWrite_` (`LockService` 15s + `reqId` 6h).
- **Payload:** `{ fechaExamen?: string, confirm: true }`.
- **Validaciones:**
  - Rechazar con `VALIDATION_ERROR` si `payload.confirm !== true`.
  - Verificar en `ESAME_EVENTOS` (fila 2) que `Estado` no sea ya `"Cerrado"` (si ya está cerrado, responder `CONFLICT`).
  - Si se envía `fechaExamen`, verificar coincidencia con el examen activo de `ESAME_EVENTOS!A2` (`CONFLICT` si difiere).
- **Lógica:**
  - Delegar en `examCloseAndPromote()` (`11_Examen.gs`) para promover cinturones de candidatos con `Aprobado === "SÍ"` en `ALUNNI_AREZZO`, descontar cinturones en `STOCK_AREZZO` si corresponde, marcar el evento como `"Cerrado"` y sincronizar `CHS_INT_SHEET_ID` / `MKT_AGGREGATE_SHEET_ID` + `SpreadsheetApp.flush()`.
- **Respuesta `data`:** `{ promotedCount, promotedList, stockUpdated, evento, totales }`.

### 3. `PWA_GET_VOLANTEO_ANALYTICS` *(solo lectura)*
- **Autenticación:** `pwaVerifyToken_(token)`.
- **Payload:** `{ windowDays?: number }` *(default `14`, rango acotado `1..90`)*.
- **Lógica:**
  - Leer rutas desde `VOLANTEO_GPS` en `DATABASE_SHEET_ID` (si la hoja no existe, usar array vacío sin error).
  - Leer todas las filas de `PROVE_PRENOTATE` (`2..N`) usando únicamente columnas agregables: `Timestamp` (`A`), `Stato` (`C`), `Sede Scelta` (`I`) — **sin exponer PII** (sin nombres, teléfonos ni emails).
  - Clasificar cada prueba por estado (`iscritto` si contiene `"iscritt"`, `provato` si contiene `"provat"`, resto `prenotata`) y normalizar sede (`Paso Pa'Lante`, `Panta Sport`, `Gold Star Gym`, o `Eventos / Otras`).
  - Calcular acumulados (`summary`: `totalRoutes`, `totalVolantes`, `totalAfiches`, `totalKm`, `totalTrials`, `prenotate`, `provati`, `iscritti`, `volantesPorPrueba`, `conversionPct`), agrupación por sede (`bySede`) y cruce por recorrido (`routeImpact`, últimas `10` rutas ordenadas de más reciente a más antigua contando pruebas dentro de `[fechaRuta, fechaRuta + windowDays días]` de la misma sede, o todas las sedes cuando `Tipo_Objetivo === "evento"` u `Objetivo === "Todas las sedes"`).
- **Respuesta `data`:** `{ windowDays, summary, bySede, routeImpact, updatedAt }`.

---

## Criterios de cierre en `Segretaria`
1. `clasp push --force` y `clasp deploy -i <DEPLOYMENT_ID_FIJO>` sin modificar la URL `/exec`.
2. Pruebas no mutantes (`AUTH_EXPIRED` con token inválido) para las `3` nuevas `actions` + regresión de `PWA_GET_HOY` y `PWA_GET_EXAMEN`.
3. Responder en `c:\Users\gilme\Desktop\App\Contexto\estado_endpoints_fase6_pwa.md` con versión desplegada (`v8.16`).
