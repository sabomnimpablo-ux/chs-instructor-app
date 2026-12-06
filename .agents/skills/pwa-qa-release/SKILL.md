---
name: pwa-qa-release
description: >-
  Use this skill before closing code changes in pwa/ or preparing a release
  of the PWA CHS Instructor to verify JS syntax, Service Worker cache integrity,
  manifest icons, secret hygiene, Demo Mode flow, and mobile QA.
---

# PWA QA & Release — CHS Instructor

Ejecutá este checklist cada vez que modifiques archivos dentro de `pwa/` o prepares una publicación en Cloudflare Pages / GitHub Pages.

## Pasos

1. **Verificación técnica automatizada:**
   Ejecutá el script de control desde la raíz del workspace:
   ```powershell
   node .agents/skills/pwa-qa-release/scripts/verify_pwa.mjs
   ```
   Confirmá que termine con código `0` (todos los `.js` pasan `node --check`, `APP_SHELL` en [sw.js](../../../../pwa/sw.js) incluye todos los `.js`/`.css`, `manifest.json` tiene íconos válidos y hay `0` fugas de secretos).

2. **Bump de caché del Service Worker:**
   Si modificaste cualquier archivo cacheado en `pwa/`, incrementá `CACHE_NAME` en [sw.js](../../../../pwa/sw.js) antes de cerrar.

3. **Pruebas funcionales y visuales:**
   - Probá el flujo afectado en **Modo Demo** (`PIN 1234`).
   - Si hubo cambios visuales o de layout, corré QA móvil (`390×844`) usando el subagente `browser`.

4. **Memoria viva:**
   Actualizá [estado_proyecto.md](../../../../Memoria/estado_proyecto.md) con el nuevo estado o versión de despliegue.
