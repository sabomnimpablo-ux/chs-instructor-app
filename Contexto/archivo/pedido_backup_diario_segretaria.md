# Pedido para `Segretaria` — Backup Diario Doble (`09:00 Europe/Rome`)

> **Origen:** Workspace `App` (PWA CHS Instructor `v29`)  
> **Fecha:** 2026-12-12  
> **Prioridad:** Alta (blindaje ante cortes o errores operativos, complemento al modo Local-First de la PWA)

---

## Objetivo
Reemplazar el respaldo semanal actual (domingos `04:00`) por un **respaldo diario automático a las `09:00` (`Europe/Rome`)** que resguarde tanto la **planilla de Arezzo** como la **base de datos completa de Red CHS (D1)** en Google Drive, con retención rolling de `30` días y **silencio total si sale OK** (alerta por Telegram a Pablo únicamente si algo falla).

*(Horario elegido: `09:00` hora Italia equivale a `04:00–05:00` en Argentina; cero clases activas en Italia, España y Argentina).*

---

## Cambios requeridos en `Segretaria\scripts\gas_bot\`

1. **Rutina unificada diaria (`runDailyMasterBackups_()`):**
   - **Carpeta destino en Drive:** usar una carpeta fija `CHS_Backups_Diarios` (guardar/leer su ID en `ScriptProperties` como `BACKUP_FOLDER_ID`; crearla una única vez si no existe).
   - **Backup 1 — Planilla Arezzo (Google Sheets):**
     - Hacer una copia completa del Spreadsheet activo (`SpreadsheetApp.getActiveSpreadsheet()`, o `SPREADSHEET_ID` de `ScriptProperties`) dentro de `CHS_Backups_Diarios`.
     - Nombre exacto: `YYYY-MM-DD_Arezzo_Backup` (ej. `2026-12-12_Arezzo_Backup`).
     - Si en el mismo día se vuelve a correr manualmente, evitar duplicar o reemplazar con sufijo horario `_HHmm`.
   - **Backup 2 — Base Red CHS D1 (`BRIDGE_EXPORT_BACKUP`):**
     - Reutilizar la lógica existente de `/backup_d1` (`BRIDGE_EXPORT_BACKUP`) y guardar el JSON completo en la misma carpeta `CHS_Backups_Diarios` con nombre `YYYY-MM-DD_RedCHS_D1_Backup.json`.
   - **Retención rolling de 30 días:**
     - Al finalizar, recorrer los archivos dentro de `CHS_Backups_Diarios` cuyo nombre empiece con `YYYY-MM-DD_` y enviar a la papelera (`file.setTrashed(true)`) únicamente los que superen `30` días desde la fecha del prefijo (no tocar archivos sin ese prefijo).

2. **Política de notificaciones (silencio si OK, alerta si falla):**
   - Registrar siempre el resultado en `ScriptProperties` (`LAST_BACKUP_STATUS_JSON` con fecha, estado de Arezzo, estado de D1 y conteo de purgados).
   - **Si ambos backups salieron OK:** no enviar mensaje de Telegram (cero ruido diario).
   - **Si falla Arezzo, D1 o ambos:** enviar alerta inmediata por Telegram al chat de Pablo indicando exactamente cuál falló y el mensaje de error.

3. **Trigger automático diario (`09:00` `Europe/Rome`):**
   - Actualizar el instalador de triggers para eliminar triggers previos del respaldo semanal (y evitar duplicados del diario) y dejar **1 solo trigger diario** con `.everyDays(1).atHour(9).inTimezone('Europe/Rome')` (o equivalente en Apps Script).

4. **Comandos manuales en Telegram:**
   - Mantener `/backup_d1` funcionando.
   - Sumar `/backup_ahora` (opcional/recomendado) para disparar `runDailyMasterBackups_()` bajo demanda y devolver un resumen corto por Telegram cuando se invoca manualmente.

---

## Checklist de despliegue y verificación en `Segretaria`
1. `clasp push --force` y `clasp deploy -i <DEPLOYMENT_ID_FIJO>` (subiendo versión de `gas_bot`, manteniendo intacta la URL `/exec` de producción).
2. Ejecutar una vez la función instaladora de triggers en Apps Script para activar el trigger diario `09:00 Europe/Rome` sin duplicar el semanal anterior.
3. Correr una prueba manual de `runDailyMasterBackups_()` (o `/backup_ahora`) y verificar en Drive que aparecen los 2 archivos del día dentro de `CHS_Backups_Diarios`.
4. Confirmar que **no hay secretos, URLs `/exec` ni IDs privados** commiteados en repositorios.
