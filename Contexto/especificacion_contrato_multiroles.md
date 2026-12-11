# Especificación Técnica y Contrato Multi-Rol — Red CHS 3 Niveles

> **Fecha:** 2026-12-08  
> **Propósito:** Definir el contrato técnico exacto entre la PWA (`App/pwa/`) y los backends (`gas_bot v8.16`, `gas_red_ar` y `gas_mendoza`) con **100% de retrocompatibilidad** para Arezzo.  
> **Política de privacidad:** Cero URLs `/exec`, cero PINs reales, cero IDs de planillas, cero tokens y cero nombres personales de instructores o alumnos.

---

## 1. Objeto `profile` en `PWA_LOGIN` (Retrocompatible)

Al validar el PIN en `PWA_LOGIN`, el backend devuelve `data.profile` junto a `token` y `expiresAt`.  
Si un backend previo (como `gas_bot v8.16` actual en Arezzo) no envía `profile`, la PWA aplica automáticamente `DEFAULT_AREZZO_PROFILE`.

### 1.1 Esquema JSON estándar

```json
{
  "token": "<session_token>",
  "expiresAt": "2027-01-07T15:00:00.000Z",
  "profile": {
    "userId": "pablo",
    "displayName": "Sabonim Pablo Gil",
    "role": "director_regional",
    "formalAddress": "vos",
    "locale": "it-IT",
    "currency": "EUR",
    "currencySymbol": "€",
    "studentIdPrefix": "AR-",
    "sedes": ["Paso Pa'Lante", "Panta Sport", "Gold Star Gym"],
    "accounts": ["Efectivo", "Banco Personal", "Cuenta ASD"],
    "paymentMethods": ["Contanti", "Conto ASD", "Banco Personal", "Bonifico", "Recepción Gym"],
    "features": {
      "asistencia": true,
      "caja": true,
      "alumnos": true,
      "ia": true,
      "volanteo": true,
      "examen": true,
      "stock": true,
      "enlaces": true,
      "reportes": true,
      "asdCompliance": true,
      "mendozaRed": true,
      "redGlobal": false
    },
    "networkView": {
      "tabTitle": "Mendoza",
      "mode": "mendoza_line"
    }
  }
}
```

### 1.2 Perfiles por Nivel

| Campo | Nivel 3 (`instructor_ar`) | Nivel 2 (`director_regional` · `DEFAULT_AREZZO_PROFILE`) | Nivel 1 (`master`) |
|---|---|---|---|
| `role` | `"instructor_ar"` | `"director_regional"` | `"master"` |
| `formalAddress` | `"vos"` | `"vos"` | **`"usted"`** *(obligatorio)* |
| `locale` | `"es-AR"` | `"it-IT"` (WA) / `"es-AR"` (UI) | `"es-AR"` |
| `currency` | `"ARS"` (`"$"`) | `"EUR"` (`"€"`) | `"ARS"` (`"$"` · Red mixta `ARS`/`EUR`) |
| `studentIdPrefix` | `"AR01-"` *(dinámico)* | `"AR-"` | `"MZA-"` |
| `accounts` | `["Efectivo", "Transferencia / MP", "Banco"]` | `["Efectivo", "Banco Personal", "Cuenta ASD"]` | `["Efectivo Mendoza", "Transferencia / Banco"]` |
| `paymentMethods` | `["Efectivo", "Transferencia", "Mercado Pago"]` | `["Contanti", "Conto ASD", "Banco Personal", "Bonifico", "Recepción Gym"]` | `["Efectivo", "Transferencia", "Bonificado"]` |
| `features.asdCompliance` | `false` | `true` | `false` |
| `features.stock` | `false` *(o local opcional)* | `true` | `false` *(o lectura Europa en Red)* |
| `features.mendozaRed` | `false` | `true` (`"mendoza_line"`) | `false` |
| `features.redGlobal` | `false` | `false` | `true` (`"global_chs"`) |

> [!IMPORTANT]
> **Protocolo marcial de `usted` en Nivel 1:** Cuando `profile.formalAddress === "usted"`, todos los textos de bienvenida, subtítulos, mensajes de error amigables, plantillas de chat IA y respuestas del backend deben usar tratamiento formal de **usted** (ej. *"Bienvenido, Sabomnim Emanuel Fernández. ¿Qué gestión desea consultar hoy?"*), sin voseo ni apodos.

---

## 2. Mapa de Refactorización en `pwa/js/` (Fase 1)

Ningún archivo en `pwa/` se toca todavía; este mapa guía la implementación limpia cuando se apruebe:

| Archivo en `pwa/js/` | Hardcode actual de Arezzo | Cambio parametrizado por `profile` |
|---|---|---|
| `storage.js` | `session` solo guarda `{ token, expiresAt }`; cache compartido por nombre | Guardar `profile` dentro de `session` (`getProfile()` con fallback `DEFAULT_AREZZO_PROFILE`). Prefijar claves de caché (`cache_<userId>_<module>`) y `offline_queue` para evitar mezcla si se cambia de usuario o modo Demo. |
| `app.js` | `login-form` pide solo `PIN`; `TAB_TITLES` y navbar asumen vistas de Arezzo; `#url=` solo lee `url` | Soportar parámetro opcional `userId` (visible cuando el modo o URL usa backend multi-tenant, o prellenado con `#url=...&u=...`). Mostrar/ocultar tarjetas en `mas.js` y `hoy.js` según `profile.features`. Selector de rol en **Modo Demo** (`Nivel 1 Maestro`, `Nivel 2 Pablo`, `Nivel 3 Instructor AR`). |
| `views/caja.js` | `fmtEur()`, `CUENTAS = ['Efectivo', 'Banco Personal', 'Cuenta ASD']`, `METODOS_CUOTA` en italiano, `Dobok / Passaporto` | Leer `profile.currency` / `currencySymbol`, `profile.accounts`, `profile.paymentMethods`. Ocultar lógica `Dobok/UISP` si `features.asdCompliance === false`. |
| `views/info.js` | `SEDES` importado fijo de `mockData.js`, semáforo `ASD`, `Codice Fiscale`, `Passaporto` | Leer `sedes` desde `data.sedes || profile.sedes`. Mostrar badge ASD/Passaporto solo si `features.asdCompliance === true`; en AR mostrar `DNI / Obra Social / Tutor`. |
| `views/asistencia.js` | Textos de prueba (`PRUEBA`), badge cuota en `€` | Usar moneda del perfil en alertas y etiquetas adaptadas al locale (`Prueba` / `Clase de Prueba`). |
| `views/examen.js` | `fmtEur()`, `Passaporto (+30)`, `Seguro UISP`, botón sync `ASD_OUTBOX` | Usar moneda del perfil; en Nivel 3 mostrar `Tipo (Gup/Dan/Torneo)` y botón de reporte agregado al Hub (`Reportado Hub`). |
| `views/ia.js` | `QUICK_PROMPTS` con `€`, voz por defecto `es-AR`/`it-IT`, saludo fijo | Adaptar saludo (`vos` vs `usted`), moneda en ejemplos rápidos y descripción de acciones (`UPDATE_CAJA`, `REGISTER_ABBONAMENTO`). |
| `whatsapp.js` | 7 plantillas solo en italiano (`Ciao ...`) y firma `Pablo` | Selector por `profile.locale`: mantener **intactas** las 7 plantillas italianas para Arezzo y agregar juego de plantillas naturales en español argentino para Nivel 3 (`faltas`, `cuota`, `certificado`, `prueba`, `cumpleanos`, `examen`, `inscripcion`) con firma configurable del instructor. |
| `views/mas.js` | Card fija `Mendoza` | Mostrar card `Mendoza` si `features.mendozaRed`, o card `Red Global CHS` si `features.redGlobal`; ocultar cards desactivadas por `features`. |
| `views/mendoza.js` | Lee solo `mendoza[]` (estático) + `mendozaLiq` | Renderizar bloque **Red en Vivo (`liveInstructors[]`)** cuando exista en la respuesta de `PWA_GET_MENDOZA`, manteniendo `mendoza[]` y `mendozaLiq` intactos. En Nivel 1, soportar vista de `PWA_GET_RED_GLOBAL` (Argentina neto, Italia, España, saldos EUR/ARS). |

---

## 3. Contrato de Backend Multi-Tenant (`gas_red_ar`)

`gas_red_ar` será un proyecto Apps Script independiente conectado a `CHS_RED_HUB` y a las planillas privadas de cada instructor.

### 3.1 Autenticación y Aislamiento (`PWA_LOGIN`)

- **Transporte:** Igual que `gas_bot`: `POST <EXEC_URL>?api=pwa`, `Content-Type: text/plain;charset=utf-8`, body JSON `{ channel: 'pwa', action, token, reqId, payload }`.
- **Login:** `PWA_LOGIN` recibe `{ userId, pin }`:
  - Busca `userId` en `CHS_RED_HUB -> INSTRUCTORES`, verifica `estado === 'Activo'` y compara `SHA-256(pin)` contra `pinHashSha256`.
  - Aplica rate-limit por `userId` (`10` intentos / `5` min en `CacheService`).
  - Genera token aleatorio de 30 días y guarda en `ScriptProperties` (indexado por `SHA-256(token)`) el objeto `{ userId, role, sheetId, nombre, gradoDan, expiresAt }`.
- **Regla de hierro en servidor:** Ningún endpoint posterior acepta un `sheetId` enviado por el cliente. El backend **siempre** resuelve el Google Sheet del usuario a partir del `token` validado en servidor.

### 3.2 Endpoints Operativos (Mismos Nombres que `gas_bot`)

Para que la PWA funcione sin bifurcaciones complejas, `gas_red_ar` implementa los mismos nombres de `action` que `15_PWA_API.gs`:

| Action | Lectura / Escritura | Comportamiento en `gas_red_ar` |
|---|---|---|
| `PWA_LOGIN` / `PWA_LOGOUT` | Auth | Emite/revoca sesión ligada a `{ userId, sheetId }` y devuelve `profile`. |
| `PWA_GET_HOY` | Lectura | Resumen diario del instructor (clases hoy, presentes mes, caja ARS, cuotas vencidas, cumpleaños). |
| `PWA_GET_ATTENDANCE` | Lectura | Turnos desde `CONFIG`, roster de `ALUMNOS`, alertas `CUOTAS` y últimas asistencias. |
| `PWA_SAVE_ATTENDANCE` | Escritura (`LockService` + `reqId`) | Guarda en `ASISTENCIA` (idempotente por `Fecha + Turno`), recalcula `% asistencia` y dispara rollup sin PII a `CHS_RED_HUB`. |
| `PWA_GET_CAJA` | Lectura | Lee `CAJA_ARS`, `MOVIMIENTOS` recientes y alertas de vencimiento de `CUOTAS`. |
| `PWA_CAJA_MOVEMENT` | Escritura (`LockService` + `reqId`) | Actualiza saldo en `CAJA_ARS` y registra fila en `MOVIMIENTOS`. |
| `PWA_CAJA_SET_EXACT` | Escritura (`LockService` + `reqId`) | Arqueo exacto con movimiento `AJUSTE ARQUEO`. |
| `PWA_REGISTER_ABBONAMENTO` | Escritura (`LockService` + `reqId`) | Registra cuota ARS en `MOVIMIENTOS`, actualiza `CAJA_ARS` y actualiza `Pagado Hasta` / `Próximo Cobro` en `CUOTAS`. |
| `PWA_GET_STUDENTS` / `PWA_GET_STUDENT_DETAIL` | Lectura | Lee `ALUMNOS` + cruce `CUOTAS` + últimas asistencias y pagos del propio instructor. |
| `PWA_UPSERT_STUDENT` | Escritura (`LockService` + `reqId`) | Crea (`<PREFIX>-XXX`) o edita alumno en `ALUMNOS` y actualiza rollup de conteo en `CHS_RED_HUB`. |
| `PWA_GET_EXAMEN` / `PWA_EXAM_*` | Lectura / Escritura | Gestiona postulantes y pagos en `EXAMENES`; al cerrar o reportar envía **solo totales agregados** a `CHS_RED_HUB -> EVENTOS_RED_LINEA`. |
| `PWA_AI_CHAT` / `PWA_AI_EXECUTE` | IA / Escritura | Gemini con contexto de la planilla del `userId`, cuota diaria en `CacheService`, confirmación explícita antes de escribir. |
| `PWA_GET_VOLANTEO` / `PWA_VOLANTEO_SAVE` | Lectura / Escritura | Rutas locales de volanteo GPS del instructor en su propia planilla. |

---

## 4. Rollup Sin PII y Conexión con Nivel 2 y Nivel 1

### 4.1 Rollup hacia Nivel 2 (`PWA_GET_MENDOZA` enriquecido)

En `gas_bot` (Arezzo), `PWA_GET_MENDOZA` mantiene intactos los campos actuales (`mendoza`, `mendozaLiq`, `totalArgAlumnos`, `totalArgSedes`, `updatedAt`) y suma opcionalmente la propiedad:

```json
{
  "liveInstructors": [
    {
      "userId": "inst_ar_01",
      "nombre": "Instructor AR #1",
      "gradoDan": 4,
      "sedesCount": 3,
      "activosCount": 68,
      "asistenciaMesPct": 84,
      "alertasCuotaCount": 5,
      "pruebasMesCount": 4,
      "ultimaActividad": "2026-12-08",
      "updatedAt": "2026-12-08 20:15"
    }
  ],
  "liveEvents": [
    {
      "registroId": "RED-202612-01",
      "fecha": "2026-12-15",
      "tipo": "Examen Gup",
      "evento": "Examen Diciembre Sede Centro",
      "instructor": "Instructor AR #1",
      "gradoDan": 4,
      "cantidad": 18,
      "libres": 1,
      "comisionables": 17,
      "comisionPabloARS": 119000,
      "estado": "Reportado"
    }
  ]
}
```

- **Privacidad garantizada:** `liveInstructors` y `liveEvents` contienen **0** nombres de alumnos, **0** teléfonos, **0** DNI y **0** saldos de caja privada del instructor.

### 4.2 Vista Global para Nivel 1 (`PWA_GET_RED_GLOBAL` en `gas_mendoza` / `gas_chs_internacional`)

- **Acceso:** Exclusivo para `role === "master"` (Sabomnim Emanuel Fernández).
- **Datos devueltos:**
  - `censoGlobal`: totales netos sin duplicación de Argentina, Italia y España (desde `CENSO_EJECUTIVO`).
  - `saldosInternacionales`: resumen ARS/EUR por canal (`RESUMEN_SALDOS` y totales por proveedor en Europa).
  - `redMendozaGrupos`: grupos del censo local sin duplicación de subgrupos.
- **Idioma y protocolo:** Toda respuesta de texto o IA en `gas_mendoza` mantiene la regla estricta de trato formal de **usted**.

---

## 5. Checklist de Seguridad Multi-Tenant

1. **Token ligado a tenant:** El `token` en `ScriptProperties` resuelve `{ userId, sheetId, role }` en servidor; jamás confiar en un `sheetId` del request.
2. **Sanitización de celdas:** Toda cadena escrita en Sheets pasa por `sanitizeFormulaPrefix_` (`^[=+\-@]` -> anteponer `'`) para prevenir inyección de fórmulas.
3. **Concurrencia e idempotencia:** Todas las escrituras usan `LockService.getScriptLock().waitLock(15000)` y caché de respuesta `reqId` por `6` horas (`21600` s), igual que `15_PWA_API.gs`.
4. **Cero secretos en cliente:** Ni `GEMINI_API_KEY` ni IDs maestros de `CHS_RED_HUB` viajan a la PWA.
5. **Control de gasto IA:** Límite diario por `userId` (`aiQuotaDia`) + truncado de contexto (máx. 80 alumnos activos resumidos en el prompt).
6. **Aislamiento de Arezzo:** `gas_bot`, `Database 2026` y `ASD-Control` no reciben llamadas ni escrituras desde `gas_red_ar` ni desde `gas_mendoza`.
