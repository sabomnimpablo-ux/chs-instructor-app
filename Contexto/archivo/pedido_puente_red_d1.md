# Pedido de Conexión Puente — `Segretaria` (`gas_bot` + `gas_mendoza`) ↔ `chs-red-api` (D1)

> **Origen:** `App` (`PWA v15b` + `chs-red-api v1.1.0` en Cloudflare Workers & D1)  
> **Destino:** `Segretaria` (`scripts\gas_bot\` y `scripts\gas_mendoza\`)  
> **Privacidad:** Cero secretos, cero PINs, cero tokens, cero URLs `/exec` privadas y cero PII.  
> **Principio rector:** **Arezzo (`gas_bot`) debe quedar 100% intocable y en modo *fail-open*:** si el puente no está configurado o hay un timeout de red, Arezzo sigue funcionando exactamente igual sin lanzar errores al usuario.

---

## 1. Endpoint y Configuración en `ScriptProperties`

El Worker `chs-red-api` ya tiene desplegados y verificados los endpoints `BRIDGE_*` en:

- **URL Puente (`CHS_RED_BRIDGE_URL`):** `https://chs-red-api.chs-red-api.workers.dev`
- **Propiedades a configurar en `PropertiesService.getScriptProperties()`** (en `gas_bot` y en `gas_mendoza`):
  - `CHS_RED_BRIDGE_URL` = `https://chs-red-api.chs-red-api.workers.dev`
  - `CHS_RED_BRIDGE_SECRET` = *(secreto provisto por Pablo en el chat; nunca hardcodear en código)*

### Formato HTTP de llamada desde Apps Script (`UrlFetchApp.fetch`)
- **Método:** `POST`
- **Content-Type:** `text/plain;charset=utf-8` (o `application/json`)
- **Mute exceptions:** `muteHttpExceptions: true`
- **Body JSON:**
```json
{
  "channel": "bridge",
  "action": "BRIDGE_PULL_LINE_MENDOZA",
  "bridgeSecret": "<CHS_RED_BRIDGE_SECRET>",
  "reqId": "<Utilities.getUuid()>",
  "payload": {}
}
```

---

## 2. Cambios solicitados en `gas_bot` (Arezzo)

### 2.1 Helper privado *fail-open* (en `03_Dojang_Sheets.gs` o `15_PWA_API.gs`)
Crear `callChsRedBridge_(action, payload)` que:
1. Lea `CHS_RED_BRIDGE_URL` y `CHS_RED_BRIDGE_SECRET` de `ScriptProperties`. Si falta alguno, retorne `null` sin lanzar error.
2. Ejecute `UrlFetchApp.fetch(url, { method: 'post', contentType: 'text/plain;charset=utf-8', payload: JSON.stringify(...), muteHttpExceptions: true })` dentro de `try { ... } catch (e) { return null; }`.
3. Si HTTP `200` y `json.ok === true`, devuelva `json.data`; de lo contrario, retorne `null`.

### 2.2 Subir censo Arezzo sin PII hacia D1 (`03_Dojang_Sheets.gs`)
Dentro de `syncArezzoCensoToCHSInternacional()` (luego de calcular los totales de Arezzo sin PII):
- Llamar en modo *fail-open* a `BRIDGE_PUSH_SNAPSHOT`:
```json
{
  "regionKey": "ITA_AREZZO",
  "responsable": "Sabonim Pablo Gil",
  "pais": "Italia (Arezzo)",
  "sedes": 3,
  "activos": "<totalActivos>",
  "kids": "<totalKids>",
  "adultos": "<totalAdultos>",
  "instructores": 1,
  "notas": "Sincronizado desde gas_bot Arezzo (0 PII)."
}
```
*(Así el Maestro — Sabomnim Emanuel Fernández — ve automáticamente actualizado Arezzo en su `Red Global` sin exponer ningún dato de `Database 2026`.)*

### 2.3 Leer línea Mendoza en vivo en `pwaGetMendoza_()` (`15_PWA_API.gs`)
En `pwaGetMendoza_()`:
1. Mantener **intacta** la lectura actual de `RETE_ARGENTINA` y `LIQUIDACION_MENDOZA_PABLO` (`mendoza`, `mendozaLiq`, `totalArgAlumnos`, `totalArgSedes`).
2. Consultar `BRIDGE_PULL_LINE_MENDOZA` (`{ superiorId: "pablo" }`) con caché de `5` minutos (`300` s) en `CacheService.getScriptCache()` (clave `chs_bridge_mza_pull`).
3. Si devuelve datos (`liveInstructors`):
   - Agregar `liveInstructors: bridge.liveInstructors` al `data` devuelto por `PWA_GET_MENDOZA`.
   - Si `bridge.totalArgAlumnos > 0` o `bridge.totalArgSedes > 0`, sumarlos o exponerlos en `liveTotalArgAlumnos` / `totalArgAlumnos` (priorizando mostrar la red viva sin romper si `RETE_ARGENTINA` ya tiene filas).
   - Fusionar `bridge.mendozaLiq.eventos` que no estén duplicados por `id` en `mendozaLiq.eventos`.
4. **Recordatorio crítico de `15_PWA_API.gs`:** Todas las funciones nuevas deben terminar en `_` y cero llamadas a `readPersonalDashboardData()`.

---

## 3. Cambios solicitados en `gas_mendoza` (Sabomnim Emanuel Fernández)

En `c:\Users\gilme\Desktop\Segretaria\scripts\gas_mendoza\Codigo.gs`:
1. **Protocolo marcial obligatorio:** Mantener trato formal de **`usted`** en toda respuesta/UI.
2. En `syncMendozaTotalsToCHSInternacional()`: agregar envío *fail-open* de `BRIDGE_PUSH_SNAPSHOT` con:
   - `regionKey: "ARG_MENDOZA"`
   - `responsable: "Sabomnim Emanuel Fernández"`
   - `pais: "Argentina (Mendoza · Red Total)"`
   - `sedes: censo.sedesNetas`, `activos: censo.activosNetos`, `instructores: censo.instructoresNetos`.
3. En `syncRedPabloToCHSInternacional()`: agregar envío *fail-open* de `BRIDGE_PUSH_LIQ_EVENTS` (`events: [...]` con los registros filtrados de `DETALLE_EVENTOS_RED`, **0 PII**).

---

## 4. Despliegue y Verificación Esperada de `Segretaria`

1. Actualizar el deployment productivo fijo de `gas_bot` (`clasp deploy -i <DEPLOYMENT_ID_FIJO>`) sin cambiar la URL `/exec`.
2. Actualizar `gas_mendoza` (`clasp push --force` y deploy correspondiente).
3. Ejecutar pruebas no mutantes:
   - `POST ?api=pwa` (`PWA_GET_MENDOZA` con token inválido -> `AUTH_EXPIRED` ✅).
   - `POST ?api=pwa` (`PWA_GET_HOY` con token inválido -> `AUTH_EXPIRED` ✅).
   - `GET ?page=prova_form` -> HTTP `200` ✅.
   - Ejecutar una prueba de lectura/sincronización sin PII hacia `chs-red-api` y confirmar respuesta `ok: true`.
4. Documentar el resultado (sin secretos ni URLs `/exec`) en `c:\Users\gilme\Desktop\App\Contexto\estado_puente_red_d1.md`.
