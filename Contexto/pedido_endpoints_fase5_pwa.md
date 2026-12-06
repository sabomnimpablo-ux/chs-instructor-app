# Pedido de Endpoints PWA — Fase 5 (`gas_bot v8.15`)

> **Proyecto destino:** `Segretaria\scripts\gas_bot\15_PWA_API.gs`  
> **Canal:** `POST <EXEC_URL>?api=pwa` (JSON con `{ channel: "pwa", action, token, reqId, payload }`)  
> **Seguridad / Privacidad:** Cero PINs, cero URLs reales, cero tokens ni PII. Toda escritura pasa por `pwaExecuteWrite_` (`LockService` 15s + idempotencia `reqId` 6h).

---

## Objetivo
Conectar en vivo los **3 módulos nuevos de `PWA v10`** (**Chat IA**, **Mendoza** y **Volanteo GPS**) y permitir que Telegram, `Tablero.html`, Antigravity y el agente `IA` consuman los datos de volanteo callejero desde una única fuente en `Database 2026`.

> **Nota arquitectónica:** No se crea endpoint de "Tareas" aparte para no duplicar UI; las tareas siguen viviendo en Drive `pendientes.md` y se consultan/agregan/completan desde **Chat IA** (`PWA_AI_CHAT` + `PWA_AI_EXECUTE`).

---

## Nuevos Actions (`5` endpoints aditivos)

### 1. `PWA_AI_CHAT` *(solo lectura / inferencia)*
- **Autenticación:** `pwaVerifyToken_(token)`.
- **Payload:** `{ message: string }` (rechazar vacío con `VALIDATION_ERROR`).
- **Lógica:** Reutilizar `buildLiveContextForAI()` y `callGeminiAgent([{ role: "user", parts: [{ text: message }] }], sysPrompt)` (`04_Gemini_IA.gs`), parseando `{ reply, actions }` igual que `apiPersonalChat`.
- **Respuesta `data`:** `{ reply: string, actions: Array<object> }`.

### 2. `PWA_AI_EXECUTE` *(escritura idempotente)*
- **Protección:** `pwaExecuteWrite_` (`LockService` + `reqId` 6h).
- **Payload:** `{ actions: Array<object> }`.
- **Lógica:** Reutilizar exactamente las mismas tools de `EXECUTE_AI_ACTIONS` (`09_Tablero_API.gs`): `CREATE_CALENDAR_EVENT`, `DELETE_CALENDAR_EVENT`, `RECORD_ATTENDANCE`, `RECORD_STUDENT_FEE`, `ADD_TASK`, `COMPLETE_TASK`, `UPDATE_CAJA`, `REGISTER_ABBONAMENTO`, más `SpreadsheetApp.flush()`.
- **Respuesta `data`:** `{ message: string, logs: Array<string> }`.

### 3. `PWA_GET_MENDOZA` *(solo lectura)*
- **Autenticación:** `pwaVerifyToken_(token)`.
- **Lógica:** Leer de `DATABASE_SHEET_ID` -> `RETE_ARGENTINA` (filas `2..N`, sin fila `Total`) y de `CHS_INT_SHEET_ID` -> `RESUMEN_SALDOS` y `LIQUIDACION_MENDOZA_PABLO` usando la misma estructura de `readPersonalDashboardData()` (`09_Tablero_API.gs` líneas 279–353).
- **Respuesta `data`:** `{ mendoza, mendozaLiq: { saldoResumenARS, saldoPendienteARS, totalDevengadoARS, eventos, informativos }, totalArgAlumnos, totalArgSedes, updatedAt }`.

### 4. `PWA_GET_VOLANTEO` *(solo lectura)*
- **Autenticación:** `pwaVerifyToken_(token)`.
- **Hoja:** `VOLANTEO_GPS` en `DATABASE_SHEET_ID`. Si no existe, devolver `{ routes: [] }` sin error (o inicializar encabezado lazily).
- **Columnas (`1..16`):**
  `ID | Fecha | Inicio | Fin | Duracion_Min | Distancia_Km | Volantes | Afiches | Tipo_Objetivo | Objetivo | Zona | Notas | Puntos_Count | Polyline_JSON | Pines_JSON | Updated_At`
- **Respuesta `data`:** `{ routes }` ordenadas de más reciente a más antigua, con `puntos` (`JSON.parse(Polyline_JSON || '[]')`), `pines` (`JSON.parse(Pines_JSON || '[]')`) y `syncStatus: "synced"`.

### 5. `PWA_VOLANTEO_SAVE` *(escritura idempotente)*
- **Protección:** `pwaExecuteWrite_` (`LockService` + `reqId` 6h).
- **Payload:** `{ route: { id, fecha, inicio, fin, duracionMin, distanciaKm, volantes, afiches, tipoObjetivo, objetivo, zona, notas, puntos, pines } }`.
- **Validaciones:** `id` y `objetivo` obligatorios; sanitizar prefijos de fórmula (`^[+=@-]`) en textos (`objetivo`, `zona`, `notas`). Truncar `puntos` a máximo `250` pares `[lat, lng]`.
- **Lógica:** Obtener o crear hoja `VOLANTEO_GPS` con encabezados si no existe; hacer upsert por `col 1 (ID)`; escribir fila + `Updated_At` (`pwaNowIso_()`).
- **Bonus opcional recomendado:** Exponer resumen de últimas rutas de `VOLANTEO_GPS` en `buildLiveContextForAI()` (`04_Gemini_IA.gs`) para que tanto el bot IA como Antigravity/Publicidad puedan cruzar volantes repartidos vs `PROVE_PRENOTATE`.
- **Respuesta `data`:** `{ route, totalRoutes }`.

---

## Criterios de cierre en `Segretaria`
1. `clasp push --force` y `clasp deploy -i <DEPLOYMENT_ID_FIJO>` sin modificar la URL `/exec`.
2. Pruebas no mutantes (`AUTH_EXPIRED` con token inválido) para las 5 nuevas `actions` + regresión de `PWA_GET_HOY`.
3. Responder en `c:\Users\gilme\Desktop\App\Contexto\estado_endpoints_fase5_pwa.md` con versión desplegada.
