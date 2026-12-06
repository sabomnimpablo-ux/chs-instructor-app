# Estado de Endpoints PWA — `gas_bot` (`v8.12`)

> **Fecha de despliegue:** 06/12/2026 · **Versión Apps Script:** `@84` (`Segretaria v8.12: API Modular PWA (12 endpoints)`)  
> **Ruta de código:** `c:\Users\gilme\Desktop\Segretaria\scripts\gas_bot\` (`15_PWA_API.gs` + desvío en `02_Telegram.gs` + soporte opcional en `08_Cuotas.gs`)  
> **Privacidad:** Sin PINs, sin tokens, sin IDs secretos, sin URLs privadas ni datos personales.

---

## 1. Despliegue y Transporte Verificados

- **Push & Deploy (`clasp`):** `23` archivos subidos (`clasp push --force`) y deployment productivo fijo actualizado en el lugar (`clasp deploy -i <DEPLOYMENT_ID_FIJO>`) a versión `@84` sin cambiar la URL `/exec`.
- **Transporte CORS-safe (`POST <EXEC_URL>?api=pwa`):**
  - Acepta `Content-Type: text/plain;charset=utf-8` sin headers personalizados ni preflight `OPTIONS`.
  - `doPost(e)` en `02_Telegram.gs` enruta hacia `handlePwaPost_(e)` cuando `e.parameter.api === 'pwa'` o `payload.channel === 'pwa'`, dejando intacto todo el webhook de Telegram.
  - Responde siempre `application/json` con sobre estándar (`{ ok, action, reqId, serverTime, data }` o `{ ok: false, action, reqId, serverTime, errorCode, error }`).
- **Seguridad y rendimiento:**
  - Todas las funciones de `15_PWA_API.gs` terminan en `_` (ocultas a `google.script.run`).
  - Cero llamadas a `readPersonalDashboardData()` y cero PINs hardcodeados de respaldo.
  - Sesiones de 30 días guardadas como hash SHA-256 en `ScriptProperties` (`PWA_SESSIONS_JSON`, hasta `5` sesiones activas simultáneas con limpieza automática de expiradas) y rate-limit de PIN (`10` intentos / 5 min en `CacheService`).
  - Las 6 acciones de escritura exigen `reqId`, adquieren `LockService.getScriptLock().waitLock(15000)` (liberado en `finally`) y cachean la respuesta por `6` horas (`21600` s) en `CacheService` (`pwa_req_<reqId>`).

---

## 2. Estado de los 12 Endpoints Implementados

| # | Action | Tipo | Protección / Idempotencia | Estado |
|---:|---|---|---|---|
| 1 | `PWA_LOGIN` | Auth | Rate-limit PIN + token 30 días (SHA-256 en `ScriptProperties`) | **Implementado y verificado** |
| 2 | `PWA_LOGOUT` | Auth | Token de sesión (`AUTH_EXPIRED` si falta o expiró) | **Implementado** |
| 3 | `PWA_GET_ATTENDANCE` | Lectura | Token válido (reutiliza `10_Asistencia.gs`, suma `fasciaEta`, `turnoAmbiguo` y `cuotaAlertsByStudent`) | **Implementado** |
| 4 | `PWA_SAVE_ATTENDANCE` | Escritura | Token + `LockService` + `reqId` (6h) + valida `"SÍ"` / `"NO"` / `"PRUEBA"` | **Implementado** |
| 5 | `PWA_GET_CAJA` | Lectura | Token válido (lee solo `CAJA`, `MOVIMENTI`, `PLANES`, `CUOTAS`) | **Implementado** |
| 6 | `PWA_CAJA_MOVEMENT` | Escritura | Token + `LockService` + `reqId` (6h) + actualiza `CAJA` (`2..4`), `MOVIMENTI` y Drive | **Implementado** |
| 7 | `PWA_CAJA_SET_EXACT` | Escritura | Token + `LockService` + `reqId` (6h) + genera `AJUSTE ARQUEO` y actualiza Drive | **Implementado** |
| 8 | `PWA_REGISTER_ABBONAMENTO` | Escritura | Token + `LockService` + `reqId` (6h) + `executeRegisterAbbonamento` (`08_Cuotas.gs`, soporta `montoCustom` y `notas`) | **Implementado** |
| 9 | `PWA_GET_STUDENTS` | Lectura | Token válido (cruce `ALUNNI_AREZZO` + `CUOTAS` + `PROVE_PRENOTATE` + semáforo `ASD-Control`) | **Implementado** |
| 10 | `PWA_GET_STUDENT_DETAIL` | Lectura | Token válido (20 cols `A–T` de `ALUNNI_AREZZO` + `CUOTAS` + 15 `PRESENZE` + 10 `MOVIMENTI` + `ASD` + links privados) | **Implementado** |
| 11 | `PWA_UPSERT_STUDENT` | Escritura | Token + `LockService` + `reqId` (6h) + respeta cols `1..20` y dispara syncs sin PII | **Implementado** |
| 12 | `PWA_PROVA_UPDATE_STATUS` | Escritura | Token + `LockService` + `reqId` (6h) + `provaUpdateStatus` + `syncMarketingAggregateSheet` | **Implementado** |

---

## 3. Pruebas en Vivo (No Mutantes)

1. **`POST ?api=pwa` con `PWA_GET_CAJA` y token inválido:** HTTP `200`, `Content-Type: application/json; charset=utf-8` -> `{ ok: false, errorCode: "AUTH_EXPIRED" }` ✅.
2. **`POST ?api=pwa` con `PWA_LOGIN` y PIN ficticio:** HTTP `200`, `Content-Type: application/json; charset=utf-8` -> `{ ok: false, errorCode: "INVALID_PIN" }` ✅ *(confirma que el endpoint está vivo y que ya existe un PIN configurado en `ScriptProperties`)*.
3. **`GET ?page=prova_form`:** HTTP `200`, HTML completo (`85.750` bytes) ✅ *(confirma que `doGet` y las vistas públicas siguen intactas)*.

---

## 4. Configuración de `PWA_PIN` en `ScriptProperties`

- `15_PWA_API.gs` busca primero la propiedad **`PWA_PIN`** y, si no existe, usa **`PERSONAL_PIN`** en `PropertiesService.getScriptProperties()`.
- En las pruebas en vivo ya respondió `INVALID_PIN` (no `PIN_NOT_CONFIGURED`), lo que indica que actualmente ya hay un PIN activo (`PERSONAL_PIN` o `PWA_PIN`).
- Si en algún momento querés definir un PIN exclusivo para la PWA distinto al del Tablero:
  1. Abrí el proyecto en Google Apps Script (`clasp open-script` o desde el editor web).
  2. Entrá a **Configuración del proyecto** (ícono de engranaje) -> **Propiedades de secuencia de comandos** (*Script Properties*).
  3. Agregá la propiedad **`PWA_PIN`** con el PIN elegido y guardá. El cambio aplica de inmediato sin redesplegar.
- Si ningún PIN estuviera configurado, el endpoint respondería explícitamente `errorCode: "PIN_NOT_CONFIGURED"`.

---

## 5. Notas de Integración para el Frontend PWA
- Enviar **siempre** `reqId` (UUID v4) en las 6 acciones de escritura; si falta, responde `MISSING_REQ_ID`.
- En `PWA_REGISTER_ABBONAMENTO`, si el plan incluye Dobok, podés incluir opcionalmente `dobokSize` en `payload` para que quede asentado en `MOVIMENTI` y `STOCK_AREZZO`.
- Para probar desde `App/pwa/` en Modo Real, la URL destino es la misma `OFFICIAL_WEBAPP_URL` fija de producción con el parámetro `?api=pwa` (configurada localmente en el navegador del dispositivo, nunca guardada en el repo estático).
