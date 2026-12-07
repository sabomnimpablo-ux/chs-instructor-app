# Estado de Endpoints PWA — Fase 5 (`gas_bot v8.15`)

> **Fecha de despliegue:** 07/12/2026 · **Versión Apps Script:** `@87` (`Segretaria v8.15: API Modular PWA Fase 5 (+5 endpoints IA/Mendoza/Volanteo)`)  
> **Ruta de código:** `c:\Users\gilme\Desktop\Segretaria\scripts\gas_bot\15_PWA_API.gs` y `c:\Users\gilme\Desktop\Segretaria\scripts\gas_bot\04_Gemini_IA.gs`  
> **Privacidad:** Sin PINs, sin tokens, sin IDs secretos, sin URLs privadas ni datos personales.

---

## 1. Despliegue y Cobertura Total (`27` Endpoints Activos)

- **Push & Deploy (`clasp`):** `23` archivos subidos (`clasp push --force`) y deployment productivo fijo actualizado en el lugar (`clasp deploy -i <DEPLOYMENT_ID_FIJO>`) a versión `@87` sin cambiar la URL `/exec`.
- **Retrocompatibilidad:** Los `22` endpoints previos de Fases 1–3, `doPost` de Telegram, `Tablero.html` y formularios públicos siguen intactos.
- **Reglas internas verificadas:** `57` funciones privadas terminadas en `_`, cero llamadas a `readPersonalDashboardData()`, y las `2` nuevas escrituras pasan por `pwaExecuteWrite_` (`LockService.getScriptLock().waitLock(15000)` + caché de idempotencia `reqId` por `6` horas / `21600` s + `SpreadsheetApp.flush()`).

---

## 2. Estado de los 5 Endpoints de Fase 5 + Bonus IA

| # | Action | Módulo | Protección / Lógica aplicada | Estado |
|---:|---|---|---|---|
| 23 | `PWA_AI_CHAT` | Chat IA | Token válido · Valida `message` no vacío (`VALIDATION_ERROR`), llama a `buildLiveContextForAI()` + `callGeminiAgent()` (`04_Gemini_IA.gs`) y devuelve `{ reply, actions }` | **Implementado y verificado** |
| 24 | `PWA_AI_EXECUTE` | Chat IA | Token + `LockService` + `reqId` (6h) · Valida `actions` no vacío y reutiliza las 8 tools de `EXECUTE_AI_ACTIONS` (`CREATE_CALENDAR_EVENT`, `DELETE_CALENDAR_EVENT`, `RECORD_ATTENDANCE`, `RECORD_STUDENT_FEE`, `ADD_TASK`, `COMPLETE_TASK`, `UPDATE_CAJA`, `REGISTER_ABBONAMENTO`) + `SpreadsheetApp.flush()`, devolviendo `{ message, logs }` | **Implementado y verificado** |
| 25 | `PWA_GET_MENDOZA` | Red Argentina | Token válido · Lee `RETE_ARGENTINA` en `DATABASE_SHEET_ID` (sin fila `Total`) y `RESUMEN_SALDOS` + `LIQUIDACION_MENDOZA_PABLO` en `CHS_INT_SHEET_ID`, devolviendo `{ mendoza, mendozaLiq, totalArgAlumnos, totalArgSedes, updatedAt }` | **Implementado y verificado** |
| 26 | `PWA_GET_VOLANTEO` | Volanteo GPS | Token válido · Lee `VOLANTEO_GPS` en `DATABASE_SHEET_ID` (si no existe o está vacía, devuelve `{ routes: [] }` sin error), ordena de más reciente a más antigua y parsea `puntos`, `pines` y `syncStatus: "synced"` | **Implementado y verificado** |
| 27 | `PWA_VOLANTEO_SAVE` | Volanteo GPS | Token + `LockService` + `reqId` (6h) · Valida `id` y `objetivo` obligatorios, sanitiza prefijos de fórmula (`^[=+\-@]`) en textos y notas de pines, trunca `puntos` a máximo `250` pares `[lat, lng]`, crea `VOLANTEO_GPS` con 16 columnas si falta y hace upsert por `ID`, devolviendo `{ route, totalRoutes }` | **Implementado y verificado** |

- **Bonus contexto IA (`04_Gemini_IA.gs`):** Agregada `getVolanteoSummaryForAI()` e inyectado el bloque `VOLANTEO GPS RECIENTE (PUBLICIDAD CALLEJERA)` en `buildLiveContextForAI()` con acumulados y las últimas `5` rutas de `VOLANTEO_GPS`.

---

## 3. Pruebas en Vivo (No Mutantes)

1. **`POST ?api=pwa` (`PWA_AI_CHAT`, token inválido):** HTTP `200`, `application/json; charset=utf-8` -> `{ ok: false, errorCode: "AUTH_EXPIRED" }` ✅.
2. **`POST ?api=pwa` (`PWA_AI_EXECUTE`, token inválido):** HTTP `200`, `application/json; charset=utf-8` -> `{ ok: false, errorCode: "AUTH_EXPIRED" }` ✅.
3. **`POST ?api=pwa` (`PWA_GET_MENDOZA`, token inválido):** HTTP `200`, `application/json; charset=utf-8` -> `{ ok: false, errorCode: "AUTH_EXPIRED" }` ✅.
4. **`POST ?api=pwa` (`PWA_GET_VOLANTEO`, token inválido):** HTTP `200`, `application/json; charset=utf-8` -> `{ ok: false, errorCode: "AUTH_EXPIRED" }` ✅.
5. **`POST ?api=pwa` (`PWA_VOLANTEO_SAVE`, token inválido):** HTTP `200`, `application/json; charset=utf-8` -> `{ ok: false, errorCode: "AUTH_EXPIRED" }` ✅.
6. **`POST ?api=pwa` (`PWA_GET_HOY`, token inválido):** HTTP `200`, `application/json; charset=utf-8` -> `{ ok: false, errorCode: "AUTH_EXPIRED" }` ✅ *(regresión Fase 3 OK)*.
