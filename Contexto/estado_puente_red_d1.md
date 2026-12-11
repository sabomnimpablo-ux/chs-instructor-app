# Estado del Puente *Fail-Open* — `Segretaria` (`gas_bot` + `gas_mendoza`) ↔ `chs-red-api` (D1)

> **Fecha de despliegue:** 08/12/2026  
> **Versiones desplegadas:** `gas_bot v8.17` (`@89`, `Segretaria`) · `gas_mendoza v1.1` (`@6`, **Sabomnim Emanuel Fernández**)  
> **Privacidad:** Cero secretos, cero PINs, cero tokens, cero URLs `/exec` y cero PII.  
> **Principio rector cumplido:** **Arezzo (`gas_bot`) permanece 100% intocable y en modo *fail-open*.** Si faltan `ScriptProperties` o falla la red, retorna `null` sin lanzar error ni afectar la operación diaria.

---

## 1. Cambios implementados y desplegados

### A. `gas_bot v8.17` (`@89` en deployment fijo)
- **`scripts/gas_bot/03_Dojang_Sheets.gs`:**
  - Agregado `callChsRedBridge_(action, payload)` (*fail-open*, lee `CHS_RED_BRIDGE_URL` y `CHS_RED_BRIDGE_SECRET` desde `ScriptProperties`, retorna `null` si faltan o si la respuesta no es HTTP `200` + `ok: true`).
  - Agregado `configurarPuenteChsRed(bridgeSecret, bridgeUrlOpt)` (sin secretos hardcodeados).
  - En `syncArezzoCensoToCHSInternacional()`: envía automáticamente en modo *fail-open* el snapshot agregado sin PII (`regionKey: "ITA_AREZZO"`, `sedes: 3`, `activos`, `kids`, `adultos`, `instructores: 1`) mediante `BRIDGE_PUSH_SNAPSHOT`.
- **`scripts/gas_bot/15_PWA_API.gs`:**
  - Agregado `pwaFetchBridgeMendoza_()` con caché de `5` minutos (`300` s) en `CacheService.getScriptCache()` (clave `chs_bridge_mza_pull`).
  - En `pwaGetMendoza_()`: mantiene intactas las lecturas de `RETE_ARGENTINA` y `LIQUIDACION_MENDOZA_PABLO`, suma `liveInstructors`, `liveTotalArgAlumnos`, `liveTotalArgSedes`, `sheetTotalArgAlumnos`, `sheetTotalArgSedes` y `bridgeConnected`, y fusiona eventos de `bridge.mendozaLiq.eventos` sin duplicar por `id`.
  - Reglas internas verificadas: `64` funciones en `15_PWA_API.gs`, `0` sin sufijo `_`, `0` llamadas a `readPersonalDashboardData()`.
- **`scripts/gas_bot/02_Telegram.gs`:**
  - Agregado comando exclusivo de `ALLOWED_USER_ID` `/set_bridge` para configurar `CHS_RED_BRIDGE_URL` y `CHS_RED_BRIDGE_SECRET` de forma segura desde `@pablo_segretaria_bot` (sin exponer secretos en código) y disparar prueba inmediata de lectura/snapshot.

### B. `gas_mendoza v1.1` (`@6` en deployment fijo)
- **`scripts/gas_mendoza/Codigo.gs`:**
  - Agregados `callChsRedBridgeMza_(action, payload)` (*fail-open*) y `configurarPuenteChsRed(bridgeSecret, bridgeUrlOpt)`.
  - En `syncMendozaTotalsToCHSInternacional()`: envía snapshot agregado sin PII (`regionKey: "ARG_MENDOZA"`, `responsable: "Sabomnim Emanuel Fernández"`, `sedes`, `activos`, `instructores`) mediante `BRIDGE_PUSH_SNAPSHOT`.
  - En `syncRedPabloToCHSInternacional()`: envía registros filtrados de la línea de Sabonim Pablo (`0` PII) mediante `BRIDGE_PUSH_LIQ_EVENTS`.
  - Protocolo marcial respetado: trato formal de **usted** mantenido en toda la UI/IA.

---

## 2. Pruebas en vivo no mutantes (`08/12/2026`)

1. **`POST ?api=pwa` (`PWA_GET_MENDOZA`, token inválido):** HTTP `200`, `application/json; charset=utf-8` → `ok: false`, `errorCode: "AUTH_EXPIRED"` ✅.
2. **`POST ?api=pwa` (`PWA_GET_HOY`, token inválido):** HTTP `200`, `application/json; charset=utf-8` → `ok: false`, `errorCode: "AUTH_EXPIRED"` ✅.
3. **`GET ?page=prova_form`:** HTTP `200`, HTML completo (`85.820` bytes) ✅ *(regresión `doGet` OK)*.
4. **`POST https://chs-red-api.chs-red-api.workers.dev` (`channel: "bridge"`, `action: "BRIDGE_PULL_LINE_MENDOZA"`, `superiorId: "pablo"`):** HTTP `200`, `ok: true`, lectura en vivo de `liveInstructors` (`1` instructor, `6` alumnos, `2` sedes, `0` PII) ✅.

---

## 3. Estado de activación en `ScriptProperties` (completado y verificado)

La sincronización en vivo ya está activa y verificada (`ITA_AREZZO`: `3` sedes, `38` activos, `0` PII): `/set_bridge` fue ejecutado en `gas_bot` por `@pablo_segretaria_bot` y `ScriptProperties` fue configurado en `gas_mendoza`. Se conserva el procedimiento debajo solo como referencia de recuperación:
1. **En `gas_bot` (Arezzo):** enviar por `@pablo_segretaria_bot`:
   `/set_bridge <SECRETO_DEL_PUENTE>`
2. **En `gas_mendoza` (Sabomnim Emanuel Fernández):** en Apps Script → *Configuración del proyecto* → *Propiedades de secuencia de comandos*, agregar:
   - `CHS_RED_BRIDGE_URL` = `https://chs-red-api.chs-red-api.workers.dev`
   - `CHS_RED_BRIDGE_SECRET` = `<SECRETO_DEL_PUENTE>`
   *(o ejecutar una vez `configurarPuenteChsRed("<SECRETO_DEL_PUENTE>")` desde el editor de Apps Script).*
