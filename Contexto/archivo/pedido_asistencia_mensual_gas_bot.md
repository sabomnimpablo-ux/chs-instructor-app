# Pedido para `Segretaria` — Endpoints de Planilla Mensual de Asistencia (`gas_bot v8.18`)

> **Proyecto destino:** `c:\Users\gilme\Desktop\Segretaria\scripts\gas_bot\` (`15_PWA_API.gs`)  
> **Motivo:** La `PWA v17` ya incluye la pestaña **Asistencia → Planilla Mensual** (grilla visual interactiva por turno y mes) junto con `Tomar Lista`. En `chs-red-api` (Argentina) ya está activa en vivo; para activarla también en Arezzo (`gas_bot`) se requieren estos **2 endpoints** en `15_PWA_API.gs` respetando `LockService`, `reqId` y `syncMonthlyAttendanceSheet()`.  
> **Privacidad:** Cero PII, cero tokens, cero URLs reales `/exec`.

---

## 1. Contrato de Endpoints a agregar en `15_PWA_API.gs`

### A. `PWA_GET_ATTENDANCE_MONTH` *(Lectura)*
- **Payload de entrada:** `{ monthStr?: "YYYY-MM", groupId?: "<GROUP_ID>" }`
  - Si falta `monthStr` o no matchea `/^\d{4}-\d{2}$/`, usar el mes actual en zona `Europe/Rome`.
  - Si falta `groupId`, usar el turno sugerido actual (`getSuggestedGroupId_()`).
- **Lógica sobre `ALUNNI_AREZZO` y `PRESENZE`:**
  1. Obtener la lista de alumnos activos asignados a `groupId` (usando el mismo criterio de `10_Asistencia.gs` con soporte de multi-turno `+`) más cualquier `ID Allievo` que aparezca registrado en `PRESENZE` para ese `groupId` y `monthStr` (para no perder históricos).
  2. Filtrar filas de `PRESENZE` donde `Col C (Turno) === groupId` y `Col A (Data)` comience con `monthStr` (`YYYY-MM`).
  3. Separar filas con `Col F === 'PRUEBA'` o `Col D === 'PRUEBA'` en `trialsByDate: { [dateStr]: string[] }`.
  4. Armar `dates: string[]` ordenadas ascendentemente (`YYYY-MM-DD`).
  5. Para cada alumno del turno, construir:
     ```json
     {
       "id": "AR-001",
       "name": "Apellido Nombre",
       "nomeBreve": "Nombre",
       "belt": "8° Kup (Gialla)",
       "cells": { "2026-12-02": "SÍ", "2026-12-04": "NO" },
       "present": 1,
       "absent": 1,
       "total": 2,
       "pct": 50,
       "streak": 1
     }
     ```
- **Respuesta (`data`):**
  ```json
  {
    "monthStr": "2026-12",
    "groupId": "PPL_KIDS",
    "groups": [ ...ATTENDANCE_GROUPS ],
    "dates": ["2026-12-02", "2026-12-04"],
    "rows": [ ... ],
    "trialsByDate": {}
  }
  ```

### B. `PWA_TOGGLE_ATTENDANCE_CELL` *(Escritura con `LockService` + `reqId`)*
- **Payload de entrada:** `{ dateStr: "YYYY-MM-DD", groupId: string, studentId: string, studentName: string, status: "SÍ" | "NO" | "" }`
- **Validaciones:**
  - `dateStr` debe cumplir `/^\d{4}-\d{2}-\d{2}$/`.
  - `groupId` y `studentId` obligatorios.
  - `status` permitido: `"SÍ"`, `"NO"` o `""` (vacío = borrar registro de ese alumno en esa fecha y turno).
- **Lógica atómica (`LockService` + idempotencia por `reqId` de 6h):**
  1. Leer `PRESENZE` completa, eliminar cualquier fila existente donde `Data === dateStr && Turno === groupId && ID Allievo === studentId` (evita duplicados al editar).
  2. Si `status === "SÍ"` o `"NO"`, agregar fila `[dateStr, sedeDelTurno, groupId, studentId, studentName, status, "Planilla Mensual"]`.
  3. Persistir `PRESENZE` respetando formato texto (`@`) en `Data` y orden/limpieza existente en `10_Asistencia.gs`.
  4. Llamar a `syncMonthlyAttendanceSheet()` para que la pestaña visual `ASISTENCIA_MES` del Google Sheet quede idéntica al instante.
  5. Calcular `rowStats` del alumno en ese `monthStr` y `groupId`: `{ present, absent, total, pct, streak }`.
- **Respuesta (`data`):**
  ```json
  {
    "dateStr": "2026-12-04",
    "groupId": "PPL_KIDS",
    "studentId": "AR-001",
    "status": "SÍ",
    "rowStats": { "present": 2, "absent": 0, "total": 2, "pct": 100, "streak": 0 }
  }
  ```

---

## 2. Reglas de verificación en `Segretaria`
- Todas las funciones nuevas en `15_PWA_API.gs` deben terminar con guion bajo (`_`).
- Reutilizar el helper existente de `10_Asistencia.gs` sin romper `Tablero.html` ni los comandos de Telegram.
- Desplegar manteniendo fijo el deployment productivo (`clasp deploy -i <DEPLOYMENT_ID_FIJO>`) a `gas_bot v8.18`.
