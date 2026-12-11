---
name: cloudflare-red-chs-deploy
description: >-
  Use this skill when modifying, migrating, testing, or deploying the Red CHS
  Cloudflare Worker backend (worker/), D1 database (chs-red-db), public Argentina
  and Spain forms/catalogs (/f/:tenant/:page), instructor onboarding, or Cloudflare
  Pages (chs-instructor) from Windows PowerShell.
---

# Cloudflare Red CHS Deploy & E2E Runbook

Ejecutá este runbook al tocar `worker/`, migraciones D1 o publicar cambios sincronizados entre `chs-red-api` y `chs-instructor.pages.dev`.

## 1. Particularidades obligatorias en Windows PowerShell 5.1
- **CLI:** Usar siempre `npx.cmd` (PowerShell bloquea `npx.ps1`).
- **Encadenar comandos:** No usar `&&` directo en PowerShell 5.1; usar `;` o `cmd /c "... && ..."`.
- **Fetch directo en Node hacia `workers.dev` / `pages.dev`:** Limpiar variables de proxy antes de correr scripts E2E (`$env:HTTP_PROXY=""; $env:HTTPS_PROXY=""; $env:ALL_PROXY=""`).
- **Wrangler stderr:** Wrangler imprime avisos de proxy en stderr; verificar la salida stdout/JSON en lugar de asumir fallo solo por stderr.
- **SQL remoto en D1:** Pasar siempre un archivo `.sql` con `--file=<ruta> -y` en lugar de `--command` con comillas anidadas:
  ```powershell
  npx.cmd wrangler d1 execute chs-red-db --remote -y --file=ruta.sql
  ```

## 2. Invariantes de dominio Red CHS (verificar siempre antes de desplegar)
- **Aislamiento multi-tenant:** Toda lectura/escritura filtra estrictamente por `tenant_id`.
- **Visibilidad por Dan:** `tariff_rules` y el contexto de IA aplican `min_dan_visible <= user.dan_rank` en servidor.
- **Rollup ascendente 0 PII:** Hacia niveles superiores solo suben conteos agregados, alertas, totales de volanteo y eventos de examen (cero datos personales de alumnos y cero caja privada).
- **Respeto formal y vocabulario ITFU:** Si `formal_address === 'usted'` (ej. Sabomnim Emanuel Fernández), usar `usted` en toda UI pública, mensajes y contexto IA. Nunca usar `tatami` ni `Oss`.
- **Páginas públicas (`/f/:tenant/:page`):**
  - `examen`: **cero precios ni aranceles internos**.
  - `cumple`: **cero edad**.
  - `inscripcion`: incluir `email`, `direccion`, `es_menor` y campos condicionales de menor (`tutor`, `tutor_telefono`, `retiro_autorizados`). En **Modo España (`ES / EUR`)** validar `DNI/NIE/Pasaporte`, `+34`, `Código Postal`, `Seguridad Social/Mutua`, texto RGPD (`legal_notice_text` editable desde `Mi Perfil y Dojangs`) y `autoriza_imagen` opcional.
  - `/f/:slug/catalogo`: ocultar artículos marcados `soloInstructor`, aplicar escalones `1..5` (respetando `catalog_show_prices`) y soportar catálogo local EUR (`tenant_catalog_items`) con calculador de talles por estatura.
  - `/f/:superior/alta_instructor?k=<codigo>`: validar código de invitación vigente y crear `tenant` + Dojang inicial con aislamiento estricto.
- **Buzón App (`feedback_requests`):** Cada instructor solo ve sus propios pedidos/sugerencias; la gestión global está restringida a `pablo`.

## 3. Secuencia de despliegue y verificación
1. **Verificación integral local:** Ejecutar `node .agents/skills/pwa-qa-release/scripts/verify_pwa.mjs` (valida sintaxis JS de `pwa/` y `worker/src/`, `APP_SHELL`, sincronía de versiones y secretos).
2. **Migraciones D1 (si hay `.sql` nuevo):** Aplicar con `npx.cmd wrangler d1 migrations apply chs-red-db --remote` desde `worker/`.
3. **Desplegar Worker:** `npx.cmd wrangler deploy` desde `worker/`.
4. **Sincronía con Frontend (si cambió perfil o contrato):** Revisar flags de `buildUserProfile` en `worker/src/auth.js`, `PWA_VERSION`/`BACKEND_VERSION` en `pwa/js/app.js`, `version` en `worker/package.json` y bump de `CACHE_NAME` en `pwa/sw.js`.
5. **Desplegar Pages (si cambió `pwa/`):** `npx.cmd wrangler pages deploy pwa --project-name=chs-instructor`.
6. **Verificación en vivo:**
   - Consultar `GET /health` del Worker y validar versión esperada.
   - Consultar `/sw.js` en Pages y validar `CACHE_NAME` actualizado.
   - Correr pruebas E2E en el directorio efímero de artefactos (`<appDataDir>/brain/<conversation-id>/scratch/`, nunca dentro del repo) cubriendo GET/POST afectados y aislamiento entre tenants.
   - **Limpieza obligatoria:** Borrar cualquier registro de prueba en D1 remoto con script `.sql` vía `--file=` y recalcular/verificar rollups.
