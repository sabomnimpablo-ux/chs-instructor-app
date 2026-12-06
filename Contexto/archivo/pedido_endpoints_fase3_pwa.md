# Pedido Técnico Fase 3 — Endpoints Finales para PWA (`gas_bot v8.14`)

## Contexto y objetivo
Las Fases 1 y 2 de la PWA ya están operativas contra `gas_bot v8.13` (`18` endpoints).
Este documento solicita los **4 endpoints finales de cierre (`v8.14`)** en `c:\Users\gilme\Desktop\Segretaria\scripts\gas_bot\15_PWA_API.gs` para habilitar:
1. El resumen ejecutivo **`Hoy`** (`PWA_GET_HOY`: cumpleaños, agenda, turno sugerido y pulso rápido).
2. Edición y borrado seguro de movimientos en **Caja** (`PWA_CAJA_EDIT_MOVEMENT` / `PWA_CAJA_DELETE_MOVEMENT`).
3. Alta rápida de postulantes en **Exámenes** (`PWA_EXAM_ADD_CANDIDATE`).

**Entregables esperados:**
1. Agregar las 4 acciones en `15_PWA_API.gs` manteniendo intactos los 18 endpoints actuales, sin llamar a `readPersonalDashboardData()` y con todas las funciones terminadas en `_`.
2. Desplegar con `clasp push --force` y actualizar el **mismo deployment productivo fijo** (`v8.14`) sin cambiar la URL `/exec`.
3. Guardar reporte de verificación (sin PINs, tokens ni PII) en:
   `c:\Users\gilme\Desktop\App\Contexto\estado_endpoints_fase3_pwa.md`

---

## Reglas obligatorias (iguales a Fases 1 y 2)
- Transporte `POST <EXEC_URL>?api=pwa` con `Content-Type: text/plain;charset=utf-8` y token válido.
- Las 3 acciones de escritura exigen `reqId` (UUID v4) + `LockService.getScriptLock().waitLock(15000)` + caché de idempotencia de 6 horas (`pwa_req_<reqId>`).
- No romper `CAJA` (`B5 =SUM(B2:B4)`), `CUOTAS!H`, `MOVIMENTI`, `ESAME_ISCRITTI`, Telegram ni `Tablero.html`.

---

## Contrato de los 4 Endpoints (Fase 3)

### 19. `PWA_GET_HOY` *(lectura liviana)*
- `payload`: `{}`
- `data`:
  - `serverDate`: `"YYYY-MM-DD"`
  - `suggestedGroup`: `{ "id": "string", "label": "string", "sede": "string" }` *(usando `getAutoAttendanceGroupId()` y `ATTENDANCE_GROUPS`)*
  - `birthdaysToday`: array de cumpleaños del día en `ALUNNI_AREZZO` (`[{ "id": "AR-XXX", "nome": "string", "eta": number, "sede": "string", "cellulare": "string" }]`, reutilizando lógica de `06_Cumpleanos.gs`)
  - `calendarToday`: eventos de hoy en Google Calendar (`[{ "title": "string", "start": "HH:mm", "end": "HH:mm", "location": "string" }]`, con try/catch seguro)
  - `cajaResumen`: `{ "totalDisponible": number, "efectivo": number, "banco": number, "asd": number }`
  - `cuotasCounts`: `{ "vencidos": number, "esteMes": number, "proximoMes": number }` *(desde `getCuotasAlertas()`)*
  - `pendingTrialsCount`: cantidad de `PROVE_PRENOTATE` con `Stato === "Prenotata"`
  - `nextExamen`: `{ "fecha": "YYYY-MM-DD", "evento": "string", "sede": "string", "pagados": number, "totalCandidatos": number } | null`

### 20. `PWA_CAJA_EDIT_MOVEMENT` *(escritura con `LockService` + `reqId`)*
- `payload`: `{ "row": number, "origFecha": "string", "origTipo": "string", "tipo"?: "string", "importe"?: number, "metodo"?: "string", "concepto"?: "string", "detalle"?: "string", "adjustCaja"?: true }`
- Lógica: Reutilizar la validación anti-concurrencia de `CAJA_EDIT_MOVEMENT` en `09_Tablero_API.gs` (`row >= 2`, validar que `origFecha` y `origTipo` coincidan con la fila real en `MOVIMENTI` antes de editar; actualizar `CAJA` + espejo Drive si `adjustCaja !== false`).
- `data`: `{ "cuentas": {...}, "totalDisponible": number, "movement": { "row", "fecha", "alumnoId", "alumno", "sede", "tipo", "importe", "metodo", "detalle", "mesCompetencia" } }`

### 21. `PWA_CAJA_DELETE_MOVEMENT` *(escritura con `LockService` + `reqId`)*
- `payload`: `{ "row": number, "origFecha": "string", "origTipo": "string", "adjustCaja"?: true }`
- Lógica: Reutilizar `CAJA_DELETE_MOVEMENT` en `09_Tablero_API.gs` (validar `origFecha` + `origTipo` en `MOVIMENTI` antes de eliminar la fila y revertir impacto en `CAJA` + espejo Drive si `adjustCaja !== false`).
- `data`: `{ "cuentas": {...}, "totalDisponible": number, "deletedRow": number }`

### 22. `PWA_EXAM_ADD_CANDIDATE` *(escritura con `LockService` + `reqId`)*
- `payload`: `{ "idAlumno": "AR-XXX", "grupo"?: "string", "gradoAspira"?: "string", "passaporto"?: "SÍ"|"NO" }`
- Lógica: Reutilizar `examAddCandidate` de `11_Examen.gs` (calcula total con tarifa examen + passaporto si aplica, sugiere siguiente cinturón con `suggestNextItfBelt()` si falta `gradoAspira`, sincroniza CHS Internacional).
- `data`: `{ "candidato": { ... }, "totales": { ... } }`
