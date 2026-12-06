# Pedido Técnico — Creación de API Modular para PWA (`15_PWA_API.gs`)

## Contexto y objetivo
Se va a construir una **PWA móvil** para uso exclusivo de Pablo (instructor) centrada en **Asistencia**, **Caja** e **Información** ([plan_fase1_pwa.md](file:///c:/Users/gilme/Desktop/App/Contexto/plan_fase1_pwa.md)).
Para evitar la lentitud de `Tablero.html` (que recarga `readPersonalDashboardData()` en cada acción) y no romper AppSheet/Sheets/Telegram, el backend de `gas_bot` (`c:\Users\gilme\Desktop\Segretaria\scripts\gas_bot\`) debe exponer **12 endpoints JSON livianos y modulares** reutilizando la lógica de negocio ya validada.

---

## Entregables esperados
1. **Crear el archivo `15_PWA_API.gs`** en `c:\Users\gilme\Desktop\Segretaria\scripts\gas_bot\`.
2. **Agregar un desvío mínimo (~5 líneas) al inicio de `doPost(e)` en `02_Telegram.gs`** para enrutar hacia `handlePwaPost_(e)` cuando `e.parameter.api === 'pwa'` o `payload.channel === 'pwa'`, dejando intacto todo el flujo actual de Telegram.
3. **Desplegar manteniendo fija la URL `/exec`:** ejecutar `clasp push` y `clasp update-deployment` (actualizar el deployment existente, no crear uno nuevo).
4. **Guardar un reporte de verificación** en `c:\Users\gilme\Desktop\App\Contexto\estado_endpoints_pwa.md` indicando los 12 actions implementados, cómo configurar `PWA_PIN` en `ScriptProperties` (si aún no existe) y el resultado del despliegue — **sin incluir PINs, tokens, IDs secretos ni PII**.

---

## Requisitos obligatorios de transporte, seguridad y rendimiento

### 1. Transporte CORS-safe (`doPost`)
- Todas las llamadas de la PWA (lecturas y escrituras) llegan vía `POST <EXEC_URL>?api=pwa` con `Content-Type: text/plain;charset=utf-8` y cuerpo JSON:
  ```json
  {
    "channel": "pwa",
    "action": "PWA_GET_ATTENDANCE",
    "token": "<session_token>",
    "reqId": "<uuid_opcional_en_lecturas_obligatorio_en_escrituras>",
    "payload": {}
  }
  ```
- Responder **siempre** con `ContentService.createTextOutput(JSON.stringify(res)).setMimeType(ContentService.MimeType.JSON)`.
- Estructura estándar de respuesta:
  - Éxito: `{ "ok": true, "action": "...", "reqId": "...", "serverTime": "...", "data": { ... } }`
  - Error: `{ "ok": false, "action": "...", "reqId": "...", "errorCode": "...", "error": "..." }`
- **Importante:** No exigir headers HTTP personalizados ni `Authorization` (porque Google Apps Script rechaza peticiones preflight CORS `OPTIONS`).

### 2. Autenticación por PIN y Token de Sesión (30 días)
- **PIN:** Leer desde `PropertiesService.getScriptProperties().getProperty('PWA_PIN')` (o la propiedad de ScriptProperties donde ya resida el PIN del tablero si se comparte, **prohibido** dejar PINs hardcoded como fallback en el código). Si no está configurado, devolver error claro `PIN_NOT_CONFIGURED`.
- **Tokens:** Al validar `PWA_LOGIN`, generar token aleatorio (`Utilities.getUuid() + Utilities.getUuid()`), almacenar su hash SHA-256 + `expiresAt` (+30 días) en `ScriptProperties` bajo una clave de sesiones (soportando al menos **2 sesiones activas simultáneas**, ej. celular y PC, limpiando expirados).
- **Expiración / rechazo:** Si el token falta, no coincide o expiró, responder `{ "ok": false, "errorCode": "AUTH_EXPIRED", "error": "Sesión expirada o inválida" }`.
- **Cierre de sesión:** `PWA_LOGOUT` elimina el hash de ese token de `ScriptProperties`.

### 3. Privacidad de funciones en Apps Script
- Todos los helpers internos en `15_PWA_API.gs` deben terminar con guion bajo (`_`), por ejemplo `handlePwaPost_`, `verifyPwaToken_`, `jsonResponse_`, para no quedar expuestos innecesariamente a `google.script.run`.

### 4. Rendimiento estricto
- **PROHIBIDO llamar a `readPersonalDashboardData()`** dentro de `15_PWA_API.gs`.
- Cada endpoint debe leer y devolver **únicamente** las pestañas/rangos necesarios para su módulo.

### 5. Concurrencia e Idempotencia Offline
- Toda acción de escritura (`PWA_SAVE_ATTENDANCE`, `PWA_CAJA_MOVEMENT`, `PWA_CAJA_SET_EXACT`, `PWA_REGISTER_ABBONAMENTO`, `PWA_UPSERT_STUDENT`, `PWA_PROVA_UPDATE_STATUS`) debe:
  1. Adquirir `LockService.getScriptLock()` (`waitLock(15000)`), liberándolo siempre en `finally`.
  2. Verificar `reqId` en `CacheService.getScriptCache()` con clave `'pwa_req_' + reqId`: si existe, devolver exactamente la respuesta cacheada sin volver a escribir en Sheets/Drive.
  3. Tras ejecutar con éxito, guardar la respuesta serializada en caché por **6 horas** (`21600` segundos) bajo `'pwa_req_' + reqId`.

---

## Contrato de los 12 Endpoints (Fase 1)

### Autenticación
1. **`PWA_LOGIN`** *(no requiere token)*
   - `payload`: `{ "pin": "string" }`
   - `data`: `{ "token": "string", "expiresAt": "ISO-8601" }`
2. **`PWA_LOGOUT`** *(requiere token)*
   - `payload`: `{}`
   - `data`: `{ "revoked": true }`

### Módulo 1 — Asistencia
3. **`PWA_GET_ATTENDANCE`** *(lectura)*
   - `payload`: `{ "dateStr"?: "YYYY-MM-DD", "groupId"?: "string" }` *(si faltan, usa fecha actual `Europe/Rome` y `getAutoAttendanceGroupId()`)*.
   - `data`:
     - `serverDate`: `"YYYY-MM-DD"`
     - `suggestedGroupId`: string (turno auto-detectado)
     - `groups`: array de los 8 turnos de `ATTENDANCE_GROUPS` (`id`, `label`, `sede`, `days`, etc.)
     - `rosterByGroup`: mapa `{ [groupId]: [{ id, name, nomeBreve, belt, turnoAmbiguo }] }` desde `ALUNNI_AREZZO` (`Stato === "Attivo"`)
     - `sessionRecords`: registros existentes en `PRESENZE` para `dateStr` + `groupId` resuelto (`[{ id, name, status, note }]`)
     - `streaks`: mapa `{ [studentId]: number }` de faltas seguidas (`absStreak`)
     - `monthlyStats`: `{ [studentId]: { present: number, total: number, pct: number } }`
     - `cuotaAlertsByStudent`: mapa resumido `{ [studentId]: { status, proximoCobro, level: "vencida"|"mes"|"proxima" } }`
     - `pendingTrials`: lista de `PROVE_PRENOTATE` con `Stato === "Prenotata"` (`provaId`, `nome`, `sede`, `turno`, `telefono`, `fasciaEta`)
4. **`PWA_SAVE_ATTENDANCE`** *(escritura con `LockService` + `reqId`)*
   - `payload`: `{ "dateStr": "YYYY-MM-DD", "groupId": "string", "records": [{ "id": "AR-XXX"|"PRUEBA", "name": "string", "status": "SÍ"|"NO"|"PRUEBA", "note"?: "string" }], "classNote"?: "string" }`
   - Lógica: Reutilizar `saveAttendanceSession` de `10_Asistencia.gs` (validando literales exactos `"SÍ"`, `"NO"`, `"PRUEBA"`, conversión automática de `Prenotata` -> `Provato`, `syncMarketingAggregateSheet()` y `syncMonthlyAttendanceSheet()`).
   - `data`: `{ "savedCount": number, "dateStr": "YYYY-MM-DD", "groupId": "string", "updatedStreaks": { [studentId]: number } }`

### Módulo 2 — Caja y Cuotas
5. **`PWA_GET_CAJA`** *(lectura)*
   - `payload`: `{ "limitMovements"?: 40 }`
   - `data`:
     - `cuentas`: `{ "Cuenta ASD": number, "Efectivo": number, "Banco Personal": number, "updatedAt": string }` (filas `2..4` de `CAJA`)
     - `totalDisponible`: number (fila `5` de `CAJA`)
     - `compromisos`: array filas `6..10` de `CAJA` (`cuenta`, `saldo`, `updatedAt`, `notas`)
     - `movimientos`: últimos `N` movimientos de `MOVIMENTI` ordenados del más reciente al más antiguo (`row`, `fecha`, `alumnoId`, `alumno`, `sede`, `tipo`, `importe`, `metodo`, `detalle`, `mesCompetencia`)
     - `planesActivos`: catálogo de `PLANES` donde `Activo === "Sí"` (`codigo`, `nombreIt`, `tipo`, `sede`, `meses`, `incluyeDobok`, `incluyePassaporto`, `precioInd`, `precioFam2`, `precioFam3`, `parteCuota`, `parteDobok`)
     - `cuotasAlertas`: salida de `getCuotasAlertas()` agrupada por `Familia` (`vencidos`, `esteMes`, `proximoMes`)
     - `cuotasAlumnos`: lista ligera de filas de alumno en `CUOTAS` (excluyendo fila `GASTO` y bloque `RESUMEN`: `id`, `alumno`, `dojang`, `familia`, `modalidad`, `cuotaMensual`, `pagadoHasta`, `proximoCobro`, `estado`)
6. **`PWA_CAJA_MOVEMENT`** *(escritura con `LockService` + `reqId`)*
   - `payload`: `{ "tipo": "INGRESO"|"GASTO", "cuenta": "Efectivo"|"Banco Personal"|"Cuenta ASD", "monto": number, "concepto": "string", "metodo": "string", "alumnoId"?: "string", "sede"?: "string", "mesCompetencia"?: "string" }`
   - Lógica: Reutilizar la lógica validada de `03_Dojang_Sheets.gs` / `09_Tablero_API.gs` (actualizar filas `2..4` y timestamp en `CAJA`, insertar en `MOVIMENTI`, actualizar espejo Drive `FILE_IDS.pendientes` + `FILE_IDS.inbox`, respetar `CAJA!B5` fórmula).
   - `data`: `{ "cuentas": {...}, "totalDisponible": number, "movement": {...} }`
7. **`PWA_CAJA_SET_EXACT`** *(escritura con `LockService` + `reqId`)*
   - `payload`: `{ "cuenta": "Efectivo"|"Banco Personal"|"Cuenta ASD", "saldoReal": number, "nota"?: "string" }`
   - Lógica: Reutilizar lógica de `CAJA_SET_EXACT` (genera movimiento `AJUSTE ARQUEO: ...` por la diferencia, actualiza `CAJA` y espejo Drive).
   - `data`: `{ "cuentas": {...}, "totalDisponible": number, "movement": {...} }`
8. **`PWA_REGISTER_ABBONAMENTO`** *(escritura con `LockService` + `reqId`)*
   - `payload`: `{ "alumnoId": "AR-XXX", "planCode": "string", "tier": "ind"|"fam2"|"fam3", "metodo": "Contanti"|"Conto ASD"|"Banco Personal"|"Recepción Gym"|"Bonifico", "montoCustom"?: number, "fechaInicio"?: "YYYY-MM-DD", "notas"?: "string" }`
   - Lógica: Reutilizar `executeRegisterAbbonamento` de `08_Cuotas.gs` (preservando `CUOTAS!H`, desdoblando `MOVIMENTI` cuando incluye Dobok, anotando `STOCK_AREZZO` `In Arrivo = 1`, y **no** sumando a `CAJA` cuando `metodo === "Recepción Gym"`).
   - `data`: `{ "cuentas": {...}, "totalDisponible": number, "cuotaRow": {...}, "dobokRegistered": boolean }`

### Módulo 3 — Información (Alumnos y Pruebas)
9. **`PWA_GET_STUDENTS`** *(lectura ligera)*
   - `payload`: `{ "includeInactive"?: false }`
   - `data`:
     - `students`: array desde `ALUNNI_AREZZO` + cruce rápido de `CUOTAS` y semáforo `ASD-Control` (`Soci`, cacheado 10 min) con campos de listado (`id`, `cognomeNome`, `nomeBreve`, `sede`, `turno`, `turnoAmbiguo`, `grado`, `stato`, `modalitaPagamento`, `cellulare`, `certificatoMedico`, `certOk`, `tesseramentoUisp`, `passaportoSportivo`, `cuotaEstado`, `cuotaProximoCobro`, `asdSemaforo`)
     - `pendingTrials`: lista de `PROVE_PRENOTATE` activos (ej. `Prenotata`, `Provato`) con `provaId`, `stato`, `perChi`, `nomeAllievo`, `eta`, `fasciaEta`, `sedeScelta`, `turnoOrario`, `telefono`, `genitoreTutore`, `note`, `noteInterne`
     - `asdSemaforoCachedAt`: timestamp o indicador de disponibilidad del puente `14_ASD_Bridge.gs`
10. **`PWA_GET_STUDENT_DETAIL`** *(lectura bajo demanda)*
    - `payload`: `{ "id": "AR-XXX" }`
    - `data`:
      - Ficha completa de las **20 columnas (`A–T`)** de `ALUNNI_AREZZO` incluyendo los campos que hoy no se muestran en el Tablero: `dataDiNascita`, `eta`, `codiceFiscale`, `cellulare`, `contattoEmergenza`, `saluteNoteMediche`, `indirizzo`, `certificatoMedico`, `tesseramentoUisp`, `statoQuota`, `noteFamiglia`, `passaportoSportivo`.
      - `cuota`: fila completa de `CUOTAS` para ese alumno (`estado`, `modalidad`, `cuotaMensual`, `pagadoHasta`, `proximoCobro`, `familia`, `notas`) — sin exponer `% Pablo` si no hace falta, o como lectura.
      - `recentPresenze`: últimas 15 filas de `PRESENZE` del alumno + `absStreak`.
      - `recentMovimenti`: últimos 10 filas de `MOVIMENTI` asociadas a `alumnoId`.
      - `asdStatus`: detalle de `ASD-Control` (`tesseraOk`, `certOk`, `ammissioneOk`) y links privados a PDF/certificado en `ISCRIZIONI_PRIV` / `ESAME_DOMANDE_PRIV` si existen.
11. **`PWA_UPSERT_STUDENT`** *(escritura con `LockService` + `reqId`)*
    - `payload`: `{ "mode": "CREATE"|"UPDATE", "id"?: "AR-XXX", "fields": { "cognomeNome", "nomeBreve"?, "sede", "turno", "grado", "stato", "modalitaPagamento"?, "dataDiNascita"?, "codiceFiscale"?, "cellulare"?, "contattoEmergenza"?, "saluteNoteMediche"?, "indirizzo"?, "certificatoMedico"?, "tesseramentoUisp"?, "noteFamiglia"?, "passaportoSportivo"? } }`
    - Lógica: Reutilizar la lógica de `ADD_STUDENT` / `UPDATE_STUDENT` en `09_Tablero_API.gs` respetando estrictamente los índices `1..20` de `ALUNNI_AREZZO` y disparando `syncMarketingAggregateSheet()` y `syncArezzoCensoToCHSInternacional()` sin PII.
    - `data`: `{ "student": { ... } }`
12. **`PWA_PROVA_UPDATE_STATUS`** *(escritura con `LockService` + `reqId`)*
    - `payload`: `{ "provaId": "PRV-2026-XXX", "stato": "Prenotata"|"Provato"|"Iscritto ✅"|"Non interessato"|"Annullato", "noteInterne"?: "string" }`
    - Lógica: Reutilizar `PROVA_UPDATE_STATUS` de `09_Tablero_API.gs` + `syncMarketingAggregateSheet()`.
    - `data`: `{ "prova": { ... } }`

---

## Invariantes Críticas que NO se deben romper
1. **No agregar, mover ni reordenar columnas/filas** de `Database 2026 (Risposte)` (`ALUNNI_AREZZO`, `CUOTAS`, `CAJA`, `MOVIMENTI`, `PRESENZE`, `STOCK_AREZZO`).
2. **Jamás sobrescribir fórmulas:** `CUOTAS!H` (`=F{row}*G{row}`), bloque `RESUMEN` de `CUOTAS`, `CAJA!B5` (`=SUM(B2:B4)`), `PLANES!N`.
3. **Literales y formatos exactos (`it_IT`):** preservar `"SÍ"` (con tilde), `"NO"`, `"PRUEBA"`, `"Attivo"`, `"Inattivo"`, `"Prenotata"`, `"Provato"`, `"Mmm AAAA"`, fechas texto `"@"` (`YYYY-MM-DD` en `PRESENZE`, `dd/MM/yyyy` en `ALUNNI_AREZZO`/`MOVIMENTI`).
4. **Reglas de negocio:** desdoble obligatorio Dobok vs. Cuota en `MOVIMENTI` + alta `In Arrivo` en `STOCK_AREZZO`; `"Recepción Gym"` no suma a `CAJA`; nunca escribir fuera de `ASD_OUTBOX` hacia `ASD-Control`.
5. **Sin regresiones:** Bot de Telegram (`02_Telegram.gs`), formularios públicos (`12_Formularios.gs`, `11_Examen.gs`, `13_Materiale.gs`), tarjetas `doGet` y `Tablero.html` deben seguir funcionando idénticos.
