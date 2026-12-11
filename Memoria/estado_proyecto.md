# Estado del Proyecto — PWA CHS Instructor

> **Última actualización:** 2026-12-11 (`PWA v25` · `chs-red-api v1.9.0` · `gas_bot v8.17` `@89` · `gas_mendoza v1.1` `@6`)

## 1. Decisión arquitectónica
- Se descartó **AppSheet** y se eligió una **PWA propia estática (€0)** conectada a `gas_bot` (`15_PWA_API.gs`) para Arezzo y a `chs-red-api` (Cloudflare Workers + D1) para la Red CHS multi-región (`AR ARS $` / `ES EUR €`).
- **PWA ligera + fuente única:** Las tareas se consultan/agregan/completan desde **Chat IA** (`ADD_TASK` / `COMPLETE_TASK` sobre Drive `pendientes.md`), y las rutas de **Volanteo GPS** sincronizan hacia Sheets (`VOLANTEO_GPS`) o D1.
- **Prioridad operativa:** Estabilizar en campo con el equipo de Pablo y con **Sabomnim Emanuel Fernández** (árbol recursivo `superior_id` listo para crecer a `8+` escalones con **0 PII** y **0 caja privada** hacia arriba, y trato formal de **`usted`**).

## 2. Estado del Frontend (`pwa/`, publicado en producción)
- **URL productiva:** `https://chs-instructor.pages.dev` (`PWA v25`, Service Worker `chs-instructor-pwa-v25`, `32` entradas en `APP_SHELL`).
- **Hardening móvil y Android:** Eliminado `'./index.html'` de `APP_SHELL` (evita `ERR_FAILED` por `308 -> /` en Cloudflare Pages), `manifest.json` usa `"start_url": "./"`, `sw.js` limpia redirecciones con `cleanResponse()`, `pwa/_headers` habilita `microphone=(self)` + `geolocation=(self)` y `index.html` incluye `no-referrer`.
- **Bloques funcionales activos en `v25`:**
  - **Núcleo diario (5 tabs):** `Lista` (Asistencia + Planilla Mensual interactiva + `%` mes + `WA` en `≥2` faltas), `Caja` (cuotas, cuentas, `WA`), `Info` (ficha de alumnos + clases de prueba + **importación masiva** `.xlsx`/`.csv`/tabla sin CDN), `IA` (dictado por voz `ES`/`IT` + confirmación + `REGISTER_ABBONAMENTO` + `SUBMIT_FEEDBACK`) y `Más` (Hub 2×3).
  - **Catálogos duales y Modo España:** **Catálogo AR** (`65` artículos, Escalones `1..5` con confidencialidad por Dan y `/f/:slug/catalogo` solo precio público), **Catálogo Local EUR** (`tenant_catalog_items` precargado con Dobok `58 €`, 17 talles oficiales y calculador por estatura) y **Modo España automático** (`DNI/NIE/Pasaporte`, `+34`, `Código Postal`, `Seguridad Social/Mutua`, RGPD editable y `autoriza_imagen` opcional).
  - **Red, Perfil y Buzón:** **Mi Perfil y Dojangs** editable, **Directores de Línea** con sub-línea (`hasSubLine`), **Suscripciones Etapa 1** (30 días), `login_handle` + `public_slug` editables con `301`, **Buzón de sugerencias/ajustes** en D1 (gestión por `pablo`), **WhatsApp Express CHS** (7 plantillas ITFU sin edad en cumpleaños ni precios en exámenes), **Volanteo GPS** offline + mapa Canvas + subtab `Impacto`, **Exámenes** (cierre/promoción) y **Enlaces y Reportes CSV**.
- **Módulos en `pwa/js/` (`26` módulos + `pwa/sw.js` = `27` archivos JS verificados):**
  - **Núcleo:** `app.js`, `api.js`, `profile.js`, `storage.js`, `offlineQueue.js`, `i18n.js`, `installPrompt.js`, `sound.js`, `belts.js`, `mockData.js`, `whatsapp.js`.
  - **Modales / Utilidades:** `catalogAdmin.js`, `dojangProfileModal.js`, `spreadsheetParser.js`, `studentImportModal.js`.
  - **Vistas (`views/`):** `hoy.js`, `asistencia.js`, `caja.js`, `info.js`, `ia.js`, `mas.js`, `herramientas.js`, `volanteo.js`, `mendoza.js`, `examen.js`, `stock.js`.

## 3. Estado del Backend Dual
- **Arezzo (`gas_bot v8.17` `@89` — intocable, `30` endpoints):** Fases 1–6 en producción + puente *fail-open* (`callChsRedBridge_` / `pwaFetchBridgeMendoza_` caché `5` min + `/set_bridge` por Telegram).
- **Red CHS (`worker/` — `chs-red-api v1.9.0`, `9` archivos JS en `worker/src/`):** Desplegado en `https://chs-red-api.chs-red-api.workers.dev` sobre D1 (`chs-red-db`, migraciones `0001..0008`) y Workers AI.
  - **Niveles configurados en D1:** `emanuel` (Nivel 1 Maestro, `6° Dan`, trato **`usted`** obligatorio), `pablo` (Nivel 2 Dirección de Línea, `5° Dan`, operable desde Arezzo vía `Más → Mendoza` o login directo) y `modelo_ar` (Nivel 3 Instructor Modelo, `2° Dan`).
  - **Puente `BRIDGE_*` (`gas_bot v8.17` + `gas_mendoza v1.1` `@6` ↔ `chs-red-api`):** Activo y verificado en vivo (`ITA_AREZZO` en `international_snapshots`: `3` sedes, `38` activos, `0` PII; **Sabomnim Emanuel Fernández** no requiere configuración técnica). Ver [estado_puente_red_d1.md](../Contexto/estado_puente_red_d1.md).

## 4. Guardarraíles y Verificación (`2026-12-11`)
- **Hooks (`.agents/hooks.json` + `pre_tool_guard.mjs` + `secret_rules.mjs`):** `PreToolUse` fail-closed para herramientas de edición **y** `run_command`; valida *Single Writer*, canonicalización con `realpathSync` y `7` reglas de secretos.
- **Script unificado (`verify_pwa.mjs`):** Verifica `36` JS (`27` `pwa/` + `9` `worker/src/`), `32` entradas en `APP_SHELL` (prohibiendo `./index.html`), sincronía `PWA v25` ↔ `CACHE_NAME` ↔ `chs-red-api v1.9.0` ↔ `worker/package.json`, `manifest.json` y `0` secretos en `77` archivos.
- **Hitos completados:** Fases 1–7 (`v10`–`v12`), Bloques 1–3 (`v21`, catálogo AR y `Contexto/catalogo_escalones_ar.md`), migraciones D1 `0001..0008` hasta `PWA v25` / `chs-red-api v1.9.0`, auditoría integral de arquitectura y respaldo Git en `main`.

## 5. Pendientes abiertos
- [ ] Reinstalar/actualizar acceso directo en el celular con `#url=` para tomar `"start_url": "./"` y probar en campo.
- [ ] **3 definiciones de precios AR con Pablo (`26/06/2026`):** (1) confirmar si se aplica `%` de inflación desde `Más → Red Mendoza → Catálogo y Pedidos Red`, (2) cargar valores exactos de `Escalón 4` (hoy interpolado entre `3` y `5` con aviso `(est.)`), y (3) confirmar regla `Escalón 1..5` vs `grado Dan`.
- [ ] Implementar `gas_bot v8.18` en `Segretaria` (`Contexto/pedido_asistencia_mensual_gas_bot.md`) para activar la Planilla Mensual en vivo también en Arezzo.
- [ ] En el próximo release funcional de `pwa/`, sumar `catalogAr: false` explícito en `DEFAULT_AREZZO_PROFILE.features` (`pwa/js/profile.js`) por paridad de flags con `worker/src/auth.js`.

## 6. Referencia histórica
- Conversación inicial de diseño y construcción: `4719f72c-876d-4628-8062-52a2a2768772`.
