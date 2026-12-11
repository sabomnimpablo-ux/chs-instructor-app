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
   Confirmá que termine con código `0` (todos los `.js` de `pwa/` y `worker/src/` pasan `node --check`, `APP_SHELL` en [sw.js](../../../../pwa/sw.js) incluye todos los `.js`/`.css` sin `./index.html`, versiones alineadas, `manifest.json` válido y `0` fugas de secretos en el workspace).

2. **Bump de caché y sincronía de versión/perfil:**
   - Si modificaste cualquier archivo cacheado en `pwa/`, incrementá `CACHE_NAME` en [sw.js](../../../../pwa/sw.js) antes de cerrar.
   - Verificá que `PWA_VERSION` y `BACKEND_VERSION` en [app.js](../../../../pwa/js/app.js), `CACHE_NAME` en [sw.js](../../../../pwa/sw.js) y los flags de `buildUserProfile` en [auth.js](../../../../worker/src/auth.js) estén alineados.

3. **No regresión dual (`gas_bot` Arezzo vs `chs-red-api` Red CHS):**
   - Confirmá que cambios pensados para Red CHS (`!isAsd`, `AR / ARS` y `ES / EUR`) no alteren vistas ni textos en italiano de Arezzo (`isAsd`).
   - Al tocar el puente híbrido (`bridgeConnected === true` en [mendoza.js](../../../../pwa/js/views/mendoza.js)), verificá que muestre tanto D1 en vivo como `RETE_ARGENTINA` sin ocultar ni duplicar instructores en login directo D1.

4. **Pruebas funcionales y visuales:**
   - Probá el flujo afectado en **Modo Demo** (`PIN 1234`).
   - Si hubo cambios visuales o de layout, corré QA móvil (`390×844`) usando el subagente `browser` verificando `0` errores de consola y `0` overflow horizontal.
   - Si cambió `buildUserProfile` en el Worker, cerrá sesión y volvé a iniciar sesión en el navegador de QA para validar el perfil fresco.

5. **Memoria viva:**
   Actualizá [estado_proyecto.md](../../../../Memoria/estado_proyecto.md) con el nuevo estado o versión de despliegue.
