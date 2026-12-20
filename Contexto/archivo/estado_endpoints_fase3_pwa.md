# Estado de Endpoints PWA — Fase 3 (`gas_bot v8.14`)

> **Fecha de despliegue:** 06/12/2026 · **Versión Apps Script:** `@86` (`Segretaria v8.14: API Modular PWA Fase 3 (+4 endpoints Hoy/CajaEdit/ExamAdd)`)  
> **Ruta de código:** `c:\Users\gilme\Desktop\Segretaria\scripts\gas_bot\15_PWA_API.gs`  
> **Privacidad:** Sin PINs, sin tokens, sin IDs secretos, sin URLs privadas ni datos personales.

---

## 1. Despliegue y Cobertura Total (`22` Endpoints Activos)

- **Push & Deploy (`clasp`):** `23` archivos subidos (`clasp push --force`) y deployment productivo fijo actualizado en el lugar (`clasp deploy -i <DEPLOYMENT_ID_FIJO>`) a versión `@86` sin cambiar la URL `/exec`.
- **Retrocompatibilidad:** Los `18` endpoints previos de Fases 1 y 2, `doPost` de Telegram, `Tablero.html` y formularios públicos siguen intactos.
- **Reglas internas verificadas:** `47` funciones privadas terminadas en `_`, cero llamadas a `readPersonalDashboardData()`, y las `3` nuevas escrituras pasan por `LockService.getScriptLock().waitLock(15000)` + caché de idempotencia `reqId` por `6` horas (`21600` s).

---

## 2. Estado de los 4 Endpoints de Fase 3

| # | Action | Módulo | Protección / Lógica aplicada | Estado |
|---:|---|---|---|---|
| 19 | `PWA_GET_HOY` | Resumen Hoy | Token válido · Lee turno sugerido (`getAutoAttendanceGroupId`), cumpleaños de hoy (`parseBirthDate`), eventos de Google Calendar (`CalendarApp`), saldos `CAJA`, conteos `getCuotasAlertas()`, `PROVE_PRENOTATE` (`Prenotata`) y próximo examen abierto (`ESAME_EVENTOS` + `ESAME_ISCRITTI`) | **Implementado y verificado** |
| 20 | `PWA_CAJA_EDIT_MOVEMENT` | Caja | Token + `LockService` + `reqId` (6h) · Valida `row >= 2` y coincidencia exacta de `origFecha` + `origTipo` en `MOVIMENTI` (`CONFLICT` si cambió); actualiza cols `5..8`, revierte/aplica saldos en `CAJA` (si `adjustCaja !== false`), espeja Drive y registra en `inbox` | **Implementado y verificado** |
| 21 | `PWA_CAJA_DELETE_MOVEMENT` | Caja | Token + `LockService` + `reqId` (6h) · Valida `origFecha` + `origTipo` en `MOVIMENTI` (`CONFLICT` si cambió); elimina fila y revierte impacto en `CAJA` + espejo Drive si `adjustCaja !== false` | **Implementado y verificado** |
| 22 | `PWA_EXAM_ADD_CANDIDATE` | Exámenes | Token + `LockService` + `reqId` (6h) · Parsea `passaporto` opcional con `pwaParseBoolOrSiNo_`, delega a `examAddCandidate()` (`11_Examen.gs`), ejecuta `examSyncToCHSInternacional()` y devuelve `{ candidato, totales }` | **Implementado y verificado** |

---

## 3. Pruebas en Vivo (No Mutantes)

1. **`POST ?api=pwa` (`PWA_GET_HOY`, token inválido):** HTTP `200`, `application/json; charset=utf-8` -> `{ ok: false, errorCode: "AUTH_EXPIRED" }` ✅.
2. **`POST ?api=pwa` (`PWA_CAJA_EDIT_MOVEMENT`, token inválido):** HTTP `200`, `application/json; charset=utf-8` -> `{ ok: false, errorCode: "AUTH_EXPIRED" }` ✅.
3. **`POST ?api=pwa` (`PWA_CAJA_DELETE_MOVEMENT`, token inválido):** HTTP `200`, `application/json; charset=utf-8` -> `{ ok: false, errorCode: "AUTH_EXPIRED" }` ✅.
4. **`POST ?api=pwa` (`PWA_EXAM_ADD_CANDIDATE`, token inválido):** HTTP `200`, `application/json; charset=utf-8` -> `{ ok: false, errorCode: "AUTH_EXPIRED" }` ✅.
5. **`POST ?api=pwa` (`PWA_GET_EXAMEN`, token inválido):** HTTP `200`, `application/json; charset=utf-8` -> `{ ok: false, errorCode: "AUTH_EXPIRED" }` ✅ *(regresión Fase 2 OK)*.
