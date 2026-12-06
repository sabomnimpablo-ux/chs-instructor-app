# Estado del Proyecto — PWA CHS Instructor

> **Última actualización:** 2026-12-06

## 1. Decisión arquitectónica (`2026-12-06`)
- Se descartó **AppSheet** y se eligió una **PWA propia estática (€0)** conectada a `gas_bot` (`15_PWA_API.gs`).
- **Motivo:** El Google Sheet de `Segretaria` no es relacional (`PRESENZE` se reescribe completa en cada toma de lista, `CAJA`/`CUOTAS` usan filas y fórmulas fijas, y el bot de Telegram depende de textos exactos); la PWA reutiliza la lógica probada con `LockService`, soporta uso offline y escala sin costo por usuario.

## 2. Estado del Frontend (`pwa/`)
- **Estado:** Fases 1–4 terminadas (`PWA v9` + backend `gas_bot v8.14`).
- **Hardening de producción (`Fase 4`):** `pwa/_headers` para Cloudflare Pages (`no-cache` en `sw.js`/`manifest.json`, `Referrer-Policy: no-referrer`, `Permissions-Policy: geolocation=(self)`), meta `no-referrer` en `index.html`, `id: "./"` en `manifest.json`, fallback offline de navegación en `sw.js` (`chs-instructor-pwa-v9`), botón **Copiar enlace rápido móvil (`#url=`)** + versión visible en **Ajustes** (`app.js`), y eliminación del asset obsoleto `pwa/assets/icon.svg`.
- **Validaciones realizadas:** Script `verify_pwa.mjs` (`node --check` en 14 JS, `APP_SHELL`, `manifest.json`, 0 secretos), 22 endpoints integrados (Modo Demo PIN `1234` + Modo Vivo), identidad visual CHS (`Contexto/guia_estetica_pwa.md`), sonidos táctiles (`pwa/js/sound.js`) y QA móvil (`390×844`).
- **Vistas en `pwa/js/views/`:**
  - `hoy.js` (resumen ejecutivo diario)
  - `asistencia.js` (toma de lista, turnos y `% mes`)
  - `caja.js` (movimientos, cuotas y cuentas)
  - `info.js` (ficha rápida de alumnos)
  - `examen.js` (postulantes, firmas, gastos y alta rápida)
  - `stock.js` (inventario y pedidos de material)

## 3. Estado del Backend (`Segretaria\scripts\gas_bot\15_PWA_API.gs`)
- **Fases 1, 2 y 3 en producción (`v8.14`, `@86`):** `22` endpoints activos sobre deployment fijo con `clasp` (documentados en `Contexto/estado_endpoints_pwa.md`, `Contexto/estado_endpoints_fase2_pwa.md` y `Contexto/estado_endpoints_fase3_pwa.md`).

## 4. Arquitectura Antigravity (`2026-12-06`)
- **Guardarraíles deterministas (`.agents/hooks.json`):** `PreToolUse` fail-closed en `.agents/hooks/pre_tool_guard.mjs` que bloquea escrituras fuera de `c:\Users\gilme\Desktop\App\` (Single Writer) e inserción de secretos/PII técnica.
- **Skill local (`.agents/skills/pwa-qa-release/`):** Automatiza sintaxis JS (`node --check`), integridad de `APP_SHELL`/`CACHE_NAME` en `pwa/sw.js`, íconos en `pwa/manifest.json` y escaneo de secretos vía `scripts/verify_pwa.mjs`.
- **Higiene documental:** Carpeta vacía `skill/` eliminada, `memoria/` renombrada a `Memoria/`, `.gitignore` creado, `pwa/assets/icon.svg` eliminado e insumos históricos cerrados movidos a `Contexto/archivo/`.

## 5. Pendientes inmediatos
- [x] Pasar `Contexto/archivo/pedido_endpoints_fase3_pwa.md` al agente `Segretaria` y verificar recepción de `Contexto/estado_endpoints_fase3_pwa.md` (`v8.14`).
- [x] Inicializar repositorio Git en `c:\Users\gilme\Desktop\App\` (`main` + primer commit).
- [x] Subir `c:\Users\gilme\Desktop\App\pwa\` a Cloudflare Pages (`https://chs-instructor.pages.dev`, deployment `b6907732-a03c-471f-85fc-787ccdd2bced`, `2026-12-06`).
- [ ] Instalar en celular usando `#url=` desde `https://chs-instructor.pages.dev` -> **Ajustes (`⚙`) -> Copiar enlace rápido móvil (`#url=`)**.

## 6. Roadmap Futuro (Fase 5+)
- **Volanteo GPS (publicidad offline estilo Relive, costo €0):**
  - Grabación de trayectoria GPS en vivo (modo pantalla negra OLED con Wake Lock) + importador de archivos `.gpx` en 1 toque.
  - Registro obligatorio de **cantidad de volantes / afiches** entregados (por recorrido y por punto/pin).
  - Etiquetado de **qué se publicitó**: **escuela/sede específica** (`Paso Pa'Lante`, `Panta Sport`, `Gold Star Gym`, `Todas`) o **evento especial** (*Open Day*, *Stage*, *Torneo*, campaña puntual).
  - Mapa histórico de calles ya cubiertas en Arezzo (Leaflet + OpenStreetMap), mini-replay animado 2D y sincronización comprimida a Google Sheets para cruzar datos con `PROVE_PRENOTATE` y el agente `IA` (Publicidad).
- **Módulos restantes de `Tablero.html` (bajo demanda):** Chat IA, Mendoza, Tareas y cierre/promoción de Exámenes.

## 7. Referencia histórica
- Conversación de diseño y construcción inicial: `4719f72c-876d-4628-8062-52a2a2768772`.
