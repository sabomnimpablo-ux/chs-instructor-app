# Nota Informativa y Sugerencias para `Segretaria` (`PWA v17` + `chs-red-api v1.3.0`)

> **Fecha:** 2026-12-09  
> **Origen:** Workspace `App` (`PWA v17` / `chs-instructor-pwa-v17` + `chs-red-api v1.3.0`)  
> **Destino:** Workspace `Segretaria` (`gas_bot` + `Tablero.html`)  
> **Privacidad:** Cero secretos, cero PINs, cero URLs reales `/exec` y cero PII.

---

## 1. Qué ya se actualizó en `App` (`PWA v17` + `chs-red-api v1.3.0`)

1. **Conexión unificada desde Arezzo → `Más → Mendoza`:**
   - Pablo ya no necesita cambiar de app ni de URL para gestionar Argentina. Desde su único acceso diario de Arezzo (`gas_bot`), en **Más → Mendoza** puede conectar una sesión secundaria de 30 días hacia `chs-red-api` (`red_admin_session`), ver instructores en vivo, usar `+ Instructor`, copiar su enlace de alta/actualización y consultar fichas y salones (`0` PII de alumnos y `0` caja privada).
   - `gas_bot v8.17` y los enlaces italianos de Arezzo permanecen intactos (no regresión verificada).

2. **Enlace de Alta y Actualización de Instructores (`/f/:superior/alta_instructor?k=<codigo>`):**
   - Migración D1 `0004_instructor_onboarding_dojangs.sql` (24 tablas): tabla `dojangs` (dirección, condición/alquiler, contacto del salón), fecha de último examen Dan, censo declarado y `invite_code` rotable por director.
   - Al completar el formulario público, la App del instructor se arma al instante (`#url=...&u=<uid>`) y genera su propio enlace de inscripción de alumnos (`/f/<uid>/inscripcion`) precargado con sus salones y turnos.
   - Incluye actualización pública por `Usuario ID + PIN` y edición directa dentro de la App en **Mi Perfil y Dojangs**.

3. **Asistencia — Claridad de edición diaria + Planilla Mensual interactiva:**
   - **Tomar Lista:** ahora muestra un banner explícito (`Lista ya guardada` vs `Lista nueva`) dejando claro que editar una fecha ya guardada la actualiza sin duplicar.
   - **Planilla Mensual:** nueva subpestaña en `views/asistencia.js` que muestra la grilla del mes por turno, permite tocar casillas (`· → ✓ → ✕ → ·`), agregar una fecha con `+ Día` y saltar a editar cualquier día. Ya funciona en vivo en **Red CHS D1** y en **Modo Demo**.

---

## 2. Qué se sugiere actualizar en `Segretaria` para quedar 100% alineados

### Prioridad 1 — Activar Planilla Mensual en vivo en Arezzo (`gas_bot v8.18`)
- Implementar en `scripts/gas_bot/15_PWA_API.gs` los 2 endpoints documentados en `c:\Users\gilme\Desktop\App\Contexto\pedido_asistencia_mensual_gas_bot.md`:
  - `PWA_GET_ATTENDANCE_MONTH`
  - `PWA_TOGGLE_ATTENDANCE_CELL` (con `LockService`, `reqId` de 6h, actualización sin duplicar en `PRESENZE` y llamada a `syncMonthlyAttendanceSheet()`).
- Con eso la PWA en Arezzo deja de mostrar el fallback de `v8.17` y activa la misma grilla interactiva en vivo sincronizada con `ASISTENCIA_MES` del Google Sheet.

### Prioridad 2 — Aprovechar los nuevos campos opcionales del puente `BRIDGE_PULL_LINE_MENDOZA`
- `chs-red-api v1.3.0` ya devuelve sin romper compatibilidad estos campos adicionales en cada elemento de `liveInstructors` (siempre `0` PII de alumnos):
  - `declaredStudentsTotal`, `declaredStudentsKids`, `declaredStudentsAdults`
  - `localidad`, `phone`
- `gas_bot` sigue funcionando hoy sin cambios; se sugiere evaluar mostrarlos opcionalmente en `Tablero.html` (pestaña Mendoza) o resúmenes de Telegram para comparar alumnos declarados vs. cargados en App y facilitar contacto por localidad.

### Prioridad 3 — Paridad visual en `Tablero.html` (Asistencia diaria)
- Agregar en `Tablero.html` el mismo aviso visual de estado que ya tiene la PWA (`Lista ya guardada para esta fecha — al guardar se actualiza sin duplicar`), eliminando la duda al editar una clase pasada cuando llega un alumno tarde.
