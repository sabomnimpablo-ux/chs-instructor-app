# Plan Técnico Fase 1 — PWA de Instructor (`App/pwa/`)

> **Objetivo:** Reemplazar la fricción móvil de `Tablero.html` por una **Progressive Web App (PWA)** rápida, instalable en el celular de Pablo, capaz de operar **offline** en la palestra y con **0 € de costo**, enfocada en **Asistencia**, **Caja** e **Información**, consumiendo endpoints modulares de `gas_bot` sin alterar las reglas ni automatizaciones existentes en Google Sheets, Telegram, Drive o `ASD_OUTBOX`.

---

## 1. Alcance de Fase 1 (uso exclusivo de Pablo)
- **Módulos incluidos:**
  1. **Asistencia** (toma de lista ágil, invitados de prueba, alertas de cuota/faltas).
  2. **Caja** (saldos en tiempo real, ingresos/gastos, cobro de cuotas/packs y arqueo).
  3. **Información** (buscador de alumnos, ficha completa incluyendo salud/emergencia, alta/edición y seguimiento de pruebas).
- **Fuera de Fase 1 (reservado para Fase 2):** Exámenes, Stock completo, Chat IA, Mendoza y vistas/accesos para alumnos (los alumnos siguen usando los formularios web actuales de `gas_bot`).

---

## 2. Arquitectura Técnica Recomendada

### 2.1 Frontend liviano en `c:\Users\gilme\Desktop\App\pwa\`
- **Stack:** HTML5 + CSS3 mobile-first + JavaScript ES Modules puros (sin build complejo ni frameworks pesados), facilitando despliegue inmediato en hosting estático y carga instantánea en 4G/3G.
- **Estructura de carpetas sugerida:**
  ```text
  pwa/
  ├── index.html          # App shell con barra superior de estado + navegación inferior (3 pestañas)
  ├── manifest.json       # Metadatos PWA (nombre, íconos, display: standalone, orientación portrait)
  ├── sw.js               # Service Worker para cachear App Shell y assets estáticos
  ├── css/
  │   └── styles.css      # Diseño táctil, botones grandes (>= 44px), modo oscuro/claro legible en gimnasio
  ├── js/
  │   ├── app.js          # Router de pestañas, login con PIN, estado global e interruptor Mock/Live
  │   ├── api.js          # Cliente POST CORS-safe (Content-Type: text/plain;charset=utf-8)
  │   ├── offlineQueue.js # Cola persistente (IndexedDB/localStorage) con reqId (UUID) y auto-reintento
  │   ├── mockData.js     # Datos ficticios realistas para probar toda la UI sin conectar el backend
  │   └── views/
  │       ├── asistencia.js
  │       ├── caja.js
  │       └── info.js
  └── assets/             # Íconos PWA (192x192, 512x512) y logo
  ```

### 2.2 Comunicación CORS-safe con Google Apps Script
- **Transporte:** Todas las llamadas (lectura y escritura) se envían como `POST <EXEC_URL>?api=pwa` usando `Content-Type: text/plain;charset=utf-8` y cuerpo JSON `{ channel: "pwa", action, token, reqId, payload }`.
- **Por qué `text/plain`:** Evita el preflight CORS `OPTIONS` que Google Apps Script rechaza por defecto, permitiendo alojar la PWA en cualquier dominio HTTPS externo sin proxy.
- **Autenticación:** Pantalla inicial de PIN (`PWA_LOGIN`), que devuelve un token de sesión con vigencia de **30 días** guardado en almacenamiento local (se envía dentro del body JSON, nunca en headers custom). Si el backend responde `AUTH_EXPIRED`, la PWA solicita reingresar el PIN conservando la cola offline pendiente.

### 2.3 Caché local y Modo Offline
- **Lectura optimista:** Cada pestaña guarda su última respuesta válida en almacenamiento local (`lastSyncAt`) para abrir en <100 ms incluso sin señal dentro de la palestra.
- **Cola de escrituras (`offlineQueue.js`):**
  - Toda acción de escritura (`PWA_SAVE_ATTENDANCE`, `PWA_CAJA_MOVEMENT`, `PWA_CAJA_SET_EXACT`, `PWA_REGISTER_ABBONAMENTO`, `PWA_UPSERT_STUDENT`, `PWA_PROVA_UPDATE_STATUS`) genera un `reqId` único (UUID v4) antes de enviarse.
  - Si falla la red o no hay señal, la operación queda en cola con un badge visible en la barra superior (`Pendientes: N`).
  - Al volver la conexión (`online` event o botón manual "Sincronizar"), se reenvían en orden FIFO; el backend garantiza idempotencia por `reqId` (no duplica cobros ni movimientos).

### 2.4 Modo Demo / Mock integrado
- Selector en pantalla de configuración/login para alternar entre **Modo Demo (Mock)** y **Modo Real (`gas_bot`)**, permitiendo validar ergonomía, flujos y diseño antes de conectar la URL `/exec` de producción.

---

## 3. Diseño de las 3 Pantallas

### Barra superior común + Navegación inferior
- **Top bar:** Título de sección, indicador de estado (`Online` / `Offline` / `Sincronizando...`), badge de cola pendiente y acceso rápido a Ajustes (URL `/exec`, Modo Demo, Cerrar sesión).
- **Bottom nav (3 pestañas fijas):** `Asistencia` | `Caja` | `Info`.

### Pantalla 1: Asistencia
- **Selección inteligente de turno:** Al abrir, preselecciona el turno sugerido por `gas_bot` según día/hora (`Europe/Rome`) entre los 8 turnos oficiales (`Paso Pa'Lante`, `Panta Sport`, `Gold Star Gym`), con selector manual rápido y selector de fecha (por defecto hoy).
- **Acciones rápidas:** Botón **"Todos presentes"** en 1 toque y tarjetas táctiles por alumno con toggle directo `SÍ` / `NO`.
- **Badges informativos en cada alumno:**
  - Alerta de cuota (`Vencida` / `Vence este mes`).
  - Alerta de racha (`2+ faltas seguidas`).
- **Invitados / Pruebas:** Botón `+ Sumar Prueba`: muestra sugerencias en 1 clic desde `PROVE_PRENOTATE` (`Stato = Prenotata`) o carga manual de invitado libre (`PRUEBA`).
- **Cierre:** Campo opcional de nota de clase y botón fijo inferior **"Guardar Lista"** (actualiza `PRESENZE`, pasa pruebas a `Provato` y regenera `ASISTENCIA_MES` en el backend).

### Pantalla 2: Caja
- **Tarjetas de saldos:** Vista superior compacta con `Total Disponible` y desglose de las 3 cuentas (`Efectivo`, `Banco Personal`, `Cuenta ASD`), además de un acordeón opcional con compromisos/apartados (`CAJA` filas 6–10).
- **4 botones de acción rápida:**
  1. **`+ Ingreso`** y **`- Gasto`**: monto, cuenta/medio de pago, concepto, sede y alumno opcional.
  2. **`Cobrar Cuota / Pack`**: buscador de alumno, selector de plan desde `PLANES` (`Pack Iniziale`, `Abbonamento`, `Federativo`), selector de tarifa (`Ind`, `Fam2`, `Fam3`), medio de pago (con aviso claro cuando `"Recepción Gym"` no suma a `CAJA`) y alerta visual si el pack incluye **Dobok** (el backend lo desdobla en `MOVIMENTI` y lo anota en `STOCK_AREZZO`).
  3. **`Arqueo Exacto`**: selecciona cuenta, ingresa saldo real contado y genera automáticamente `AJUSTE ARQUEO`.
- **Alertas y Movimientos:**
  - Bloque colapsable **Cuotas por cobrar** (Vencidos, Este mes, Próximo mes) agrupado por `Familia`.
  - Lista de los últimos 40 movimientos con signo, monto, método y detalle.

### Pantalla 3: Información (Alumnos y Pruebas)
- **Buscador instantáneo + filtros:** Búsqueda por nombre/`ID` (`AR-XXX`) y chips de filtro por **Sede**, **Turno**, **Alertas** (cuota vencida, certificado médico pendiente/vencido, UISP, passaporto) y tab secundario o filtro de **Pruebas pendientes** (`PROVE_PRENOTATE`).
- **Ficha detallada bajo demanda (`PWA_GET_STUDENT_DETAIL`):**
  - Datos de contacto y botón directo a **WhatsApp (`wa.me`)**.
  - **Campos críticos recuperados** (hoy ausentes en el listado rápido del Tablero): `Salute / Note Mediche`, `Contatto Emergenza`, `Codice Fiscale`, `Indirizzo`, `Note / Famiglia`.
  - Estado de cuota actual (`CUOTAS`), últimas 15 asistencias (`PRESENZE`), últimos 10 movimientos (`MOVIMENTI`), semáforo `ASD-Control` y enlaces privados a PDF/*Certificato* si existen.
- **Edición y altas:** Botón `+ Nuevo Alumno` y `Editar` en la ficha (respetando columnas `1..20` de `ALUNNI_AREZZO` y manteniendo `Stato` / `Passaporto` con literales exactos), más actualización rápida de estado en `PROVE_PRENOTATE`.

---

## 4. Hosting y Despliegue (€0)
- **Opciones recomendadas:** **Cloudflare Pages** o **GitHub Pages** sirviendo directamente la carpeta `App/pwa/` por HTTPS (requisito obligatorio del navegador para habilitar Service Worker e instalación "Agregar a pantalla de inicio" en Android/iOS).
- **Seguridad:** El repositorio estático de la PWA **no contiene credenciales, ni PINs, ni URLs privadas hardcodeadas** si la URL `/exec` se guarda en configuración local o se inyecta al vincular la sesión.

---

## 5. Hitos de Implementación
1. **Fase 1A (Frontend + Mock Mode):** Construir `App/pwa/` completo con diseño móvil, Service Worker, cola offline y datos simulados navegables.
2. **Fase 1B (Integración `15_PWA_API.gs`):** Conectar los 12 endpoints creados por el agente de `gas_bot`, probar flujo real de Asistencia, Caja, Cobro de Cuota (incluyendo Dobok y `Recepción Gym`), Ficha de Alumno y reintento offline con `reqId`.
3. **Fase 1C (Deploy HTTPS e instalación):** Publicar en Cloudflare Pages / GitHub Pages, instalar en el celular de Pablo y validar funcionamiento en gimnasio.
4. **Fase 2 (Evolución futura):** Agregar Exámenes, Stock y evaluar módulo público/semi-público para alumnos sin obligar descargas ni licencias por usuario.
