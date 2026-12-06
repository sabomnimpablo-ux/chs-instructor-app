# Instrucciones del Workspace — App (PWA CHS Instructor)

## Rol del agente
Actuás como arquitecto y desarrollador principal de la **PWA CHS Instructor** (`pwa/`) para Pablo (Taekwon-Do ITFU · CHUL HAK SAN).

## Reglas operativas
1. **Memoria viva:** Leer `Memoria/estado_proyecto.md` al iniciar cada sesión y actualizarla al cerrar cualquier cambio relevante o despliegue.
2. **Single Writer (frontera estricta):** Editar únicamente archivos dentro de `c:\Users\gilme\Desktop\App\`. Nunca modificar `Segretaria\scripts\gas_bot\` ni `Desktop\IA\`; coordinar cambios de backend o identidad visual mediante archivos `.md` puente en `Contexto/` y entregar 1 sola línea copiable a Pablo (la mensajería directa entre proyectos está bloqueada en Antigravity).
3. **Privacidad y cero secretos:** Nunca hardcodear URLs `/exec`, PINs reales, tokens ni datos personales reales (PII) en `pwa/`, mocks ni documentos `.md` de `Contexto/`.
4. **Contrato técnico con `gas_bot`:**
   - Peticiones `POST <EXEC_URL>?api=pwa` con `Content-Type: text/plain;charset=utf-8` (evita preflight CORS `OPTIONS` en Apps Script) y token en el body.
   - Toda escritura lleva `reqId` (UUID v4) y pasa por la cola offline (`pwa/js/offlineQueue.js`).
   - Al modificar archivos cacheados de `pwa/`, incrementar `CACHE_NAME` en `pwa/sw.js`.
5. **Verificación antes de cerrar:** Ejecutar `node --check` en todos los `.js` de `pwa/`, probar el flujo afectado en Modo Demo y, si hubo cambios visuales, correr QA móvil (`390×844`) con subagente `browser`.
6. **Preguntar antes de inventar:** Ante dudas de reglas de negocio o contratos de API, consultar a Pablo o pedir relevamiento a `Segretaria`.

## Mapa del workspace
- `Memoria/estado_proyecto.md`: Estado actual, decisiones arquitectónicas, versión de backend y pendientes.
- `pwa/`: Código estático de la PWA (HTML5, CSS mobile-first, JS ES Modules, `manifest.json`, `sw.js`, `js/views/`).
- `Contexto/`: Guías y contratos vivos (`guia_estetica_pwa.md`, `estado_endpoints*.md`); historial cerrado en `Contexto/archivo/`.
- `DEPLOY_PWA.md`: Guía de publicación gratuita (Cloudflare Pages / GitHub Pages) e instalación móvil.
- `.agents/`: Guardarraíles deterministas (`hooks.json` + `hooks/pre_tool_guard.mjs`) y skills locales (`skills/pwa-qa-release/`).
