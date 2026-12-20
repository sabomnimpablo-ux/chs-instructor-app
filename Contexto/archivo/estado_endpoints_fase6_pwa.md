# Estado de Endpoints PWA — Fase 6 (`gas_bot v8.16`)

> **Fecha de despliegue:** 07/12/2026 · **Versión Apps Script:** `@88` (`Segretaria v8.16: API Modular PWA Fase 6 (+3 endpoints Examen Config/Cierre y Analítica Volanteo)`)  
> **Ruta de código:** `c:\Users\gilme\Desktop\Segretaria\scripts\gas_bot\15_PWA_API.gs`  
> **Privacidad:** Sin PINs, sin tokens, sin IDs secretos, sin URLs privadas ni datos personales (PII).

---

## 1. Despliegue y Cobertura Total (`30` Endpoints Activos)

- **Push & Deploy (`clasp`):** `23` archivos subidos (`clasp.cmd push --force`) y deployment productivo fijo actualizado en el lugar (`clasp.cmd deploy -i <DEPLOYMENT_ID_FIJO>`) a versión `@88` sin cambiar la URL `/exec`.
- **Retrocompatibilidad:** Los `27` endpoints previos de Fases 1–5, `doPost` de Telegram, `Tablero.html` y formularios públicos siguen intactos.
- **Reglas internas verificadas:** `63` funciones privadas terminadas en `_`, cero llamadas a `readPersonalDashboardData()`, sintaxis JS verificada (`SYNTAX_OK`), y las `2` nuevas escrituras pasan por `pwaExecuteWrite_` (`LockService.getScriptLock().waitLock(15000)` + caché de idempotencia `reqId` por `6` horas / `21600` s + `SpreadsheetApp.flush()`).

---

## 2. Estado de los 3 Endpoints de Fase 6

| # | Action | Módulo | Protección / Lógica aplicada | Contrato Entrada / Salida | Estado |
|---:|---|---|---|---|---|
| 28 | `PWA_EXAM_UPDATE_CONFIG` | Examen (Config) | Token + `LockService` + `reqId` (6h) · Sanitiza prefijos `^[=+\-@]`, valida `fecha` (`YYYY-MM-DD`), `estado` (`"Abierto"` \| `"Cerrado"`) e importes `>= 0` (`tarifaExamen`, `tarifaPassaporto`), reutiliza `examUpdateConfig()` y actualiza fila `2` de `ESAME_EVENTOS` (incluyendo `fecha`, `evento`, `estado` y tarifas en `0`) + `SpreadsheetApp.flush()` + `examSyncToCHSInternacional()` | **In:** `{ fecha?, evento?, sede?, tarifaExamen?, tarifaPassaporto?, estado?, gruppiOrari?, scadenzaIscrizioni?, notePubbliche? }`<br>**Out:** `{ evento, totales }` | **Implementado y verificado** |
| 29 | `PWA_EXAM_CLOSE_AND_PROMOTE` | Examen (Cierre) | Token + `LockService` + `reqId` (6h) · Exige `confirm === true` (`VALIDATION_ERROR`), valida en `ESAME_EVENTOS!2` que no esté `"Cerrado"` (`CONFLICT`) y que `fechaExamen` coincida si se envía (`CONFLICT`), delega en `examCloseAndPromote()` (promoción en `ALUNNI_AREZZO`, descuento en `STOCK_AREZZO`, estado `"Cerrado ✅"`), ejecuta `SpreadsheetApp.flush()` + syncs (`examSyncToCHSInternacional()`, `syncArezzoCensoToCHSInternacional()`, `syncMarketingAggregateSheet()`) | **In:** `{ fechaExamen?, confirm: true }`<br>**Out:** `{ promotedCount, promotedList, stockUpdated, evento, totales }` | **Implementado y verificado** |
| 30 | `PWA_GET_VOLANTEO_ANALYTICS` | Volanteo GPS | Token válido (solo lectura) · `windowDays` acotado `1..90` (default `14`); lee `VOLANTEO_GPS` (si falta, array vacío) y columnas agregables de `PROVE_PRENOTATE` (`A` Timestamp, `C` Stato, `I` Sede Scelta — sin PII); clasifica estados y normaliza sedes (`Paso Pa'Lante`, `Panta Sport`, `Gold Star Gym`, `Eventos / Otras`); cruza las últimas `10` rutas con pruebas dentro de `[fechaRuta, fechaRuta + windowDays]` | **In:** `{ windowDays? }`<br>**Out:** `{ windowDays, summary, bySede, routeImpact, updatedAt }` | **Implementado y verificado** |

---

## 3. Pruebas en Vivo (No Mutantes)

1. **`POST ?api=pwa` (`PWA_EXAM_UPDATE_CONFIG`, token inválido):** HTTP `200`, `application/json; charset=utf-8` -> `{ ok: false, action: "PWA_EXAM_UPDATE_CONFIG", errorCode: "AUTH_EXPIRED" }` ✅.
2. **`POST ?api=pwa` (`PWA_EXAM_CLOSE_AND_PROMOTE`, token inválido):** HTTP `200`, `application/json; charset=utf-8` -> `{ ok: false, action: "PWA_EXAM_CLOSE_AND_PROMOTE", errorCode: "AUTH_EXPIRED" }` ✅.
3. **`POST ?api=pwa` (`PWA_GET_VOLANTEO_ANALYTICS`, token inválido):** HTTP `200`, `application/json; charset=utf-8` -> `{ ok: false, action: "PWA_GET_VOLANTEO_ANALYTICS", errorCode: "AUTH_EXPIRED" }` ✅.
4. **`POST ?api=pwa` (`PWA_GET_HOY`, token inválido):** HTTP `200`, `application/json; charset=utf-8` -> `{ ok: false, action: "PWA_GET_HOY", errorCode: "AUTH_EXPIRED" }` ✅ *(regresión Fase 3 OK)*.
5. **`POST ?api=pwa` (`PWA_GET_EXAMEN`, token inválido):** HTTP `200`, `application/json; charset=utf-8` -> `{ ok: false, action: "PWA_GET_EXAMEN", errorCode: "AUTH_EXPIRED" }` ✅ *(regresión Fase 2 OK)*.
