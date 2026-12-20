# Pedido Técnico para `Segretaria` — Puente Seguro en `gas_chs_internacional`

> **Origen:** `App` (PWA CHS Instructor · `chs-red-api v1.18.0`)  
> **Fecha:** 2026-12-16  
> **Privacidad:** 0 secretos, 0 PINs, 0 URLs `/exec` reales y 0 PII.  
> **Objetivo:** Exponer una rama JSON `channel === 'bridge_int'` en `scripts/gas_chs_internacional/Codigo.gs` para que `chs-red-api` lea y actualice en tiempo real la planilla `CHS_SHEET_ID` sin tocar `gas_bot` ni `Database 2026`.

---

## 1. Reglas de arquitectura e invariantes

1. **Intocables:** No modificar `gas_bot` ni `Database 2026`. Dentro de `gas_chs_internacional/Codigo.gs`, mantener 100% intactos `doGet` (tablero web actual), `chs_admin_broadcast` y todos los comandos/handlers del bot de Telegram en `doPost(e)`.
2. **Protocolo marcial (`usted`):** Todo texto o mensaje devuelto para **Sabomnim Emanuel Fernández** o **Sabonim Tomás Martini** mantiene trato formal de `usted`.
3. **Aislamiento de secretos:** Nunca hardcodear secretos en `Codigo.gs`. Leer `CHS_RED_BRIDGE_SECRET` desde `PropertiesService.getScriptProperties()`.

---

## 2. Seguridad, concurrencia e idempotencia en `gas_chs_internacional/Codigo.gs`

1. **Detección al inicio de `doPost(e)`:**
   - Tras parsear `e.postData.contents` como JSON `body`, si `body && body.channel === 'bridge_int'`, derivar a `handleBridgeIntPost_(body)` y **retornar `ContentService.createTextOutput(JSON.stringify(res)).setMimeType(ContentService.MimeType.JSON)`** antes de cualquier lógica de Telegram.
2. **Autenticación por secreto compartido (`CHS_RED_BRIDGE_SECRET`):**
   - Comparar `body.bridgeSecret` contra `PropertiesService.getScriptProperties().getProperty('CHS_RED_BRIDGE_SECRET')` usando digest SHA-256 (`Utilities.computeDigest`) y comparación en tiempo constante.
   - Si falta la propiedad en servidor → `{ ok: false, errorCode: 'BRIDGE_NOT_CONFIGURED', error: 'Falta configurar CHS_RED_BRIDGE_SECRET en ScriptProperties.' }`.
   - Si no coincide → `{ ok: false, errorCode: 'BRIDGE_UNAUTHORIZED', error: 'Secreto de puente inválido.' }`.
   - Agregar helper manual `configurarPuenteInternacional(bridgeSecret)` (sin secreto hardcodeado) para cargarlo o sincronizarlo con el mismo valor usado en `BRIDGE_SYNC_SECRET` de `chs-red-api`.
3. **Concurrencia e idempotencia en escrituras:**
   - Usar `LockService.getScriptLock().waitLock(15000)` en las 3 acciones de escritura.
   - Si llega `body.reqId`, deduplicar usando `CacheService.getScriptCache()` con clave `bridge_int_req_<reqId>` durante 6 horas (`21600` s), igual que `gas_bot/15_PWA_API.gs`.
   - Sanitizar todo texto escrito en celdas anteponiendo `'` si comienza con `=`, `+`, `-` o `@` (anti-inyección de fórmulas).

---

## 3. Contrato JSON exacto de las 4 acciones (`body.action` + `body.payload`)

Formato de respuesta estándar: `{ ok: true, data: ... }` o `{ ok: false, errorCode, error }`.

### A. `BRIDGE_INT_GET`
Devolver la misma estructura exacta que `gas_bot/15_PWA_API.gs` (`pwaGetInternacional_`):
```json
{
  "updatedAt": "...",
  "saldoPablo": { "devengado": 0, "pagado": 0, "pendiente": 0, "notas": "" },
  "saldoTomas": { "devengado": 0, "pagado": 0, "pendiente": 0, "notas": "" },
  "eurEmanuel": { "total": 0, "pagado": 0, "saldo": 0 },
  "eurProveedor": { "total": 0, "pagado": 0, "saldo": 0 },
  "eurCruces": { "total": 0, "pagado": 0, "saldo": 0 },
  "movimientosArg": [
    { "row": 6, "fecha": "dd/MM/yyyy", "beneficiario": "...", "concepto": "...", "aFavor": 0, "pagado": 0, "saldo": 0, "estado": "...", "notas": "" }
  ],
  "pedidosEuropa": [
    { "row": 7, "fecha": "dd/MM/yyyy", "responsable": "...", "proveedor": "...", "categoria": "...", "detalle": "...", "estado": "...", "total": 0, "pagado": 0, "saldo": 0, "notas": "" }
  ],
  "stockLibre": [
    { "row": 3, "pais": "...", "categoria": "...", "item": "...", "talle": "...", "cantidad": 0, "origen": "...", "notas": "" }
  ],
  "paises": [
    { "responsable": "...", "pais": "...", "sedes": 0, "activos": 0, "kids": 0, "adultos": 0, "instructores": 0 }
  ]
}
```
*Nota:* `paises` lee `CENSO_EJECUTIVO` filas 9–11 (índices `8..10`), columnas `A–G`, omitiendo filas vacías, igual que `pwaGetInternacional_`.

### B. `BRIDGE_INT_ADD_ARG_MOVEMENT`
- Payload: `{ beneficiario, concepto, montoAFavor, montoPagado, estado, fecha, notas }`.
- Mapear `beneficiario`: `'tomas'` → `'Sabonim Tomás Martini (España)'`, default `'Sabonim Pablo (Italia)'`.
- Escribir en `ARGENTINA_EMANUEL` y actualizar `RESUMEN_SALDOS!B2` igual que `pwaIntAddArgMovement_`.
- Retornar `{ message, row, saldoPendiente, internacional }` (donde `internacional` es el snapshot completo fresco de `BRIDGE_INT_GET`).

### C. `BRIDGE_INT_ADD_PEDIDO_EU`
- Payload: `{ responsable, proveedor, categoria, detalle, total, pagado, estado, fecha, notas }`.
- Mapear `responsable`:
  - `/tom|espa/i` → `'Sabonim Tomás Martini'`
  - `/emanuel|maestro|mendoza/i` → `'Sabomnim Emanuel Fernández'`
  - default → `'Sabonim Pablo Gil'`
- Normalizar `proveedor` por canal (`Sabomnim Emanuel (Arg)` / `Proveedor Europeo` / `Cruce Pablo ↔ Tomás`), escribir en `PEDIDOS_Y_COMPRAS_EU` y actualizar `RESUMEN_SALDOS!B2`.
- Retornar `{ message, row, internacional }`.

### D. `BRIDGE_INT_UPDATE_STOCK_EU`
- Payload: `{ row, pais, categoria, item, talle, delta, setAbsolute, origen, notas }`.
- Si `row > 0` existe en `STOCK_EUROPA`, actualizar cantidad (`setAbsolute` o `cantidad + delta`, mínimo `0`) y `notas` opcional; si no, agregar fila nueva.
- Retornar `{ message, internacional }`.

---

## 4. Despliegue y verificación solicitados a `Segretaria`

1. Aplicar los cambios en `scripts/gas_chs_internacional/Codigo.gs`, hacer `clasp push` y actualizar el **deployment WebApp fijo existente** (`clasp deploy -i <DEPLOYMENT_ID>`) sin crear uno nuevo.
2. Verificar con `POST` no-mutante (`{ channel: "bridge_int", action: "BRIDGE_INT_GET", bridgeSecret: "invalid" }`) que responde JSON `BRIDGE_UNAUTHORIZED` (o `BRIDGE_NOT_CONFIGURED`) sin romper `doGet` ni Telegram.
3. Confirmar en el acuse:
   - Si `CHS_RED_BRIDGE_SECRET` ya quedó configurado en `ScriptProperties` de `gas_chs_internacional` (si es el mismo `BRIDGE_SYNC_SECRET` ya usado por `gas_bot`/`gas_mendoza` o si falta cargarlo manualmente).
   - El `DEPLOYMENT_ID` actualizado (sin pegar URL `/exec` completa ni secretos en archivos).
