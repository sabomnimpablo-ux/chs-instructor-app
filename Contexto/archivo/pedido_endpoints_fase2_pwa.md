# Pedido Técnico Fase 2 — Endpoints de Examen y Stock para PWA (`15_PWA_API.gs`)

## Contexto y objetivo
La Fase 1 de la PWA ya está conectada a `gas_bot` v8.12 (`estado_endpoints_pwa.md`).
Este documento define los **6 endpoints opcionales de Fase 2** para conectar en vivo las pestañas **Examen** y **Stock / Pedidos** de la PWA (`App/pwa/`), **sin modificar ni perjudicar ninguno de los 12 endpoints ya operativos de Fase 1**.

**Entregable esperado cuando decidas implementarlo en `c:\Users\gilme\Desktop\Segretaria\scripts\gas_bot\`:**
1. Agregar las 6 acciones en `15_PWA_API.gs` reutilizando `11_Examen.gs`, `09_Tablero_API.gs` y `13_Materiale.gs`.
2. Desplegar con `clasp push` + actualización del mismo deployment fijo `/exec` (v8.13).
3. Guardar reporte en `c:\Users\gilme\Desktop\App\Contexto\estado_endpoints_fase2_pwa.md` (sin PINs, tokens ni PII).

---

## Reglas obligatorias (mismas que Fase 1)
- Transporte `POST <EXEC_URL>?api=pwa` con `Content-Type: text/plain;charset=utf-8` y validación de token.
- Prohibido llamar a `readPersonalDashboardData()`.
- Todas las funciones nuevas deben terminar en `_`.
- Las 4 acciones de escritura exigen `reqId` (UUID v4) + `LockService.getScriptLock().waitLock(15000)` + caché de idempotencia de 6 horas (`pwa_req_<reqId>`).
- Preservar intactos índices de columnas de `ESAME_EVENTOS` (doble bloque fila 2 + fila 4+), `ESAME_ISCRITTI`, `STOCK_AREZZO`, `PEDIDOS_MATERIAL`, `CAJA` y cola `ASD_OUTBOX`.

---

## Contrato de los 6 Endpoints (Fase 2)

### Módulo 4 — Exámenes
13. **`PWA_GET_EXAMEN`** *(lectura)*
    - `payload`: `{}`
    - `data`:
      - `evento`: `{ fecha, evento, sede, tarifaExamen, partePablo, parteChs, tarifaPassaporto, estado, gruppiOrari, scadenzaIscrizioni, notePubbliche }` (fila 2 de `ESAME_EVENTOS`)
      - `gastos`: lista del bloque inferior (`row >= 5` de `ESAME_EVENTOS`): `[{ row, concepto, categoria, costo, notas }]`
      - `candidatos`: filas de `ESAME_ISCRITTI` para la fecha activa + cruce `firmaCartacea` de `ESAME_DOMANDE_PRIV`:
        `[{ idAlumno, alumno, sede, grupo, gradoActual, gradoAspira, planilla, pagado, passaporto, total, seguroUisp, aprobado, firmaCartacea, notas }]`
      - `totales`: `{ totalCandidatos, pagados, pendientesPago, recaudado, totalGastos, neto }`

14. **`PWA_EXAM_UPDATE_CANDIDATE`** *(escritura con `LockService` + `reqId`)*
    - `payload`: `{ "idAlumno": "AR-XXX", "fechaExamen"?: "YYYY-MM-DD", "fields": { "grupo"?, "gradoAspira"?, "planilla"?, "pagado"?, "passaporto"?, "aprobado"?, "firmaCartacea"?, "notas"? } }`
    - Lógica: Reutilizar `EXAM_UPDATE_CANDIDATE` / `EXAM_TOGGLE_FIRMA` de `11_Examen.gs` + `09_Tablero_API.gs` (al cambiar `pagado` a `"SÍ"` o `"NO"`, actualiza apartado en `CAJA`, `MOVIMENTI` y encola/anula `ASD_OUTBOX`).
    - `data`: `{ "candidato": { ... }, "totales": { ... } }`

15. **`PWA_EXAM_SAVE_EXPENSE`** *(escritura con `LockService` + `reqId`)*
    - `payload`: `{ "mode": "ADD"|"DELETE", "row"?: number, "concepto"?: "string", "categoria"?: "string", "costo"?: number, "notas"?: "string" }`
    - Lógica: Reutilizar `examSaveExpense` / `examDeleteExpense` de `11_Examen.gs` (cuidando el bloque inferior fila 4+ de `ESAME_EVENTOS`).
    - `data`: `{ "gastos": [...], "totales": { ... } }`

### Módulo 5 — Stock y Pedidos de Material
16. **`PWA_GET_STOCK`** *(lectura)*
    - `payload`: `{ "includeArchived"?: false }`
    - `data`:
      - `items`: filas de `STOCK_AREZZO` (`[{ row, articulo, categoria, disponible, inArrivo, asignadoNota, precio }]`, respetando filtro habitual salvo `includeArchived: true`)
      - `pedidos`: filas de `PEDIDOS_MATERIAL` (`[{ pedidoId, timestamp, stato, allievo, sede, telefono, email, resumenArticulos, detalleTalles, quotaIndicativa, noteAllievo, noteInterne }]`)

17. **`PWA_STOCK_UPDATE`** *(escritura con `LockService` + `reqId`)*
    - `payload`: `{ "mode": "CREATE"|"UPDATE", "row"?: number, "articulo": "string", "categoria": "Dobok"|"Abbigliamento"|"Accessori"|"Cinture"|"Punte", "disponible": number, "inArrivo": number, "asignadoNota"?: "string", "precio"?: number }`
    - Lógica: Reutilizar `ADD_STOCK_ROW` / actualización por `row` de `09_Tablero_API.gs` respetando cols `1..6` de `STOCK_AREZZO`.
    - `data`: `{ "item": { ... } }`

18. **`PWA_MATERIAL_UPDATE_STATUS`** *(escritura con `LockService` + `reqId`)*
    - `payload`: `{ "pedidoId": "MAT-2026-XXX", "stato": "Solicitado"|"En camino"|"Listo para entregar"|"Entregado"|"Cancelado", "noteInterne"?: "string" }`
    - Lógica: Reutilizar `MATERIAL_UPDATE_STATUS` de `13_Materiale.gs` / `09_Tablero_API.gs`.
    - `data`: `{ "pedido": { ... } }`
