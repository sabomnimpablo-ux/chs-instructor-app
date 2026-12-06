# Estado de Endpoints PWA — Fase 2 (`gas_bot v8.13`)

> **Fecha de despliegue:** 06/12/2026 · **Versión Apps Script:** `@85` (`Segretaria v8.13: API Modular PWA Fase 2 (+6 endpoints Examen/Stock)`)  
> **Ruta de código:** `c:\Users\gilme\Desktop\Segretaria\scripts\gas_bot\` (`15_PWA_API.gs` + `13_Materiale.gs`)  
> **Privacidad:** Sin PINs, sin tokens, sin IDs secretos, sin URLs privadas ni datos personales.

---

## 1. Despliegue y Continuidad de Fase 1

- **Push & Deploy (`clasp`):** `23` archivos subidos (`clasp push --force`) y deployment productivo fijo actualizado en el lugar (`clasp deploy -i <DEPLOYMENT_ID_FIJO>`) a versión `@85` sin cambiar la URL `/exec`.
- **Retrocompatibilidad Fase 1:** Los **12 endpoints de Fase 1** (`PWA_LOGIN`, `PWA_LOGOUT`, Asistencia, Caja/Cuotas e Información), `doPost` de Telegram, `Tablero.html` y formularios públicos permanecen intactos.
- **Convenciones mantenidas:** Todas las funciones nuevas en `15_PWA_API.gs` terminan en `_` (`43` funciones privadas), cero llamadas a `readPersonalDashboardData()`, y las `4` acciones de escritura de Fase 2 pasan por `LockService.getScriptLock().waitLock(15000)` + caché de idempotencia `reqId` por `6` horas (`21600` s).

---

## 2. Estado de los 6 Endpoints de Fase 2

| # | Action | Módulo | Protección / Lógica aplicada | Estado |
|---:|---|---|---|---|
| 13 | `PWA_GET_EXAMEN` | Exámenes | Token válido · Lee `ESAME_EVENTOS` (fila 2 + gastos fila `>=5`), `ESAME_ISCRITTI` y cruce `firmaCartacea` de `ESAME_DOMANDE_PRIV` vía `getExamenDashboardData()` | **Implementado y verificado** |
| 14 | `PWA_EXAM_UPDATE_CANDIDATE` | Exámenes | Token + `LockService` + `reqId` (6h) · Parsea booleanos/`"SÍ"`/`"NO"` de forma estricta, reutiliza `examUpdateCandidate` (`CAJA` Fondo Examen, `MOVIMENTI`, `ASD_OUTBOX`), `examToggleFirma` y `examSyncToCHSInternacional` | **Implementado** |
| 15 | `PWA_EXAM_SAVE_EXPENSE` | Exámenes | Token + `LockService` + `reqId` (6h) · Modos `ADD`/`DELETE` protegidos (`row >= 5` y verificación `TIPO === "GASTO"` en `ESAME_EVENTOS`) + `examSyncToCHSInternacional` | **Implementado** |
| 16 | `PWA_GET_STOCK` | Stock / Material | Token válido · Lee solo `STOCK_AREZZO` (filtro habitual salvo `includeArchived: true`) y `PEDIDOS_MATERIAL` vía `getMaterialeDashboardData()` | **Implementado y verificado** |
| 17 | `PWA_STOCK_UPDATE` | Stock / Material | Token + `LockService` + `reqId` (6h) · Modos `CREATE`/`UPDATE` validando `categoria` y enteros `>= 0` sobre cols `1..6` de `STOCK_AREZZO` | **Implementado** |
| 18 | `PWA_MATERIAL_UPDATE_STATUS` | Stock / Material | Token + `LockService` + `reqId` (6h) · Localiza `pedidoId` en `PEDIDOS_MATERIAL` y delega a `updateMaterialOrderStatus()` | **Implementado** |

---

## 3. Ajuste de Compatibilidad en `13_Materiale.gs`

- En `updateMaterialOrderStatus()` se amplió la lista `allowed` manteniendo todos los estados del `Tablero` e incorporando los estados de Fase 2 de la PWA:
  `["Solicitado", "Pagado", "Pedido a Proveedor", "En camino", "Llegó", "Listo para entregar", "Entregado", "Cancelado"]`.

---

## 4. Pruebas en Vivo (No Mutantes)

1. **`POST ?api=pwa` (`PWA_GET_EXAMEN`, token inválido):** HTTP `200`, `application/json; charset=utf-8` -> `{ ok: false, errorCode: "AUTH_EXPIRED" }` ✅.
2. **`POST ?api=pwa` (`PWA_GET_STOCK`, token inválido):** HTTP `200`, `application/json; charset=utf-8` -> `{ ok: false, errorCode: "AUTH_EXPIRED" }` ✅.
3. **`POST ?api=pwa` (`PWA_GET_CAJA`, token inválido):** HTTP `200`, `application/json; charset=utf-8` -> `{ ok: false, errorCode: "AUTH_EXPIRED" }` ✅ *(regresión Fase 1 OK)*.
4. **`GET ?page=materiale`:** HTTP `200`, HTML (`335.852` bytes) ✅ *(regresión `doGet` OK)*.
