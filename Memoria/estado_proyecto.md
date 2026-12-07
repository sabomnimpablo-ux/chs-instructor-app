# Estado del Proyecto — PWA CHS Instructor

> **Última actualización:** 2026-12-07

## 1. Decisión arquitectónica (`2026-12-06`)
- Se descartó **AppSheet** y se eligió una **PWA propia estática (€0)** conectada a `gas_bot` (`15_PWA_API.gs`).
- **Motivo:** El Google Sheet de `Segretaria` no es relacional (`PRESENZE` se reescribe completa en cada toma de lista, `CAJA`/`CUOTAS` usan filas y fórmulas fijas, y el bot de Telegram depende de textos exactos); la PWA reutiliza la lógica probada con `LockService`, soporta uso offline y escala sin costo por usuario.
- **PWA ligera + fuente única:** Las tareas no tienen pestaña propia pesada; se consultan/agregan/completan desde **Chat IA** (`ADD_TASK` / `COMPLETE_TASK` sobre Drive `pendientes.md`), y las rutas de **Volanteo GPS** sincronizan hacia Google Sheets (`VOLANTEO_GPS`) para que Telegram, `Tablero.html`, Antigravity y `IA` consuman todo directo.

## 2. Estado del Frontend (`pwa/`)
- **Estado:** Producción en `https://chs-instructor.pages.dev` (`8fb5b089-2fe8-4be9-bc77-4af2ccbec2ff`, `PWA v10` / `chs-instructor-pwa-v10b`) operando en vivo contra `gas_bot v8.15`. Código local actualizado a **Fase 6 (`PWA v11`, `chs-instructor-pwa-v11`)**, listo para publicar en Cloudflare Pages junto con `gas_bot v8.16`.
- **Corrección `ERR_FAILED` en Android:** Eliminado `'./index.html'` de `APP_SHELL` (Cloudflare Pages devuelve `308 -> /`, y Android/Chrome rechaza respuestas cacheadas con `redirected: true` en navegaciones). `manifest.json` ahora usa `"start_url": "./"` y `sw.js` limpia respuestas con `cleanResponse()` y sirve `./` en `navigate`.
- **Hardening y UX móvil:** `pwa/_headers`, meta `no-referrer`, botón **Copiar enlace rápido móvil (`#url=`)** y barra inferior de 5 accesos (`Lista`, `Caja`, `Info`, `IA`, `Más`).
- **Validaciones realizadas:** Script `verify_pwa.mjs` (`node --check` en 18 JS, `APP_SHELL` 23 entradas, `manifest.json`, 0 secretos) y QA móvil (`390×844`) en Modo Demo sobre `PWA v11` (`0` errores de consola, `0` overflow horizontal, cierre/promoción de Exámenes y subtab `Impacto` de Volanteo verificados).
- **Vistas en `pwa/js/views/`:**
  - `hoy.js` (resumen ejecutivo diario + atajos IA / Volanteo)
  - `asistencia.js` (toma de lista, turnos y `% mes`)
  - `caja.js` (movimientos, cuotas y cuentas)
  - `info.js` (ficha rápida de alumnos)
  - `ia.js` (**Asistente IA**, acciones con confirmación `Confirmar y Ejecutar`, soporte `REGISTER_ABBONAMENTO` e historial local)
  - `mas.js` (**Hub Más**: Volanteo GPS, Exámenes, Stock, Mendoza y atajos)
  - `volanteo.js` (**Volanteo GPS offline estilo Relive**: tracking GPS + filtro de ruido, Modo OLED con Wake Lock, conteo de volantes/afiches, etiquetado Escuela/Evento, mapa Canvas con tiles Esri World Street Map + modo todas las calles + replay animado 2D + importar/exportar `.gpx` + **subtab `Impacto` Volanteo vs Clases de Prueba**)
  - `mendoza.js` (**Red Argentina** y **Liquidación ARS**)
  - `examen.js` (postulantes, firmas, gastos, alta rápida, **configuración de evento** y **cierre/promoción en sala** con confirmación explícita)
  - `stock.js` (inventario y pedidos de material)

## 3. Estado del Backend (`Segretaria\scripts\gas_bot\15_PWA_API.gs`)
- **Fases 1, 2, 3 y 5 en producción (`v8.15`, `@87`):** `27` endpoints activos sobre deployment fijo con `clasp` (verificado en `Contexto/estado_endpoints_fase5_pwa.md`).
- **Fase 6 especificada (`v8.16` pendiente en `Segretaria`):** Pedido listo en `Contexto/pedido_endpoints_fase6_pwa.md` para activar `PWA_EXAM_UPDATE_CONFIG`, `PWA_EXAM_CLOSE_AND_PROMOTE` y `PWA_GET_VOLANTEO_ANALYTICS` (`30` endpoints totales).

## 4. Arquitectura Antigravity (`2026-12-06`)
- **Guardarraíles deterministas (`.agents/hooks.json`):** `PreToolUse` fail-closed en `.agents/hooks/pre_tool_guard.mjs` que bloquea escrituras fuera de `c:\Users\gilme\Desktop\App\` (Single Writer) e inserción de secretos/PII técnica.
- **Skill local (`.agents/skills/pwa-qa-release/`):** Automatiza sintaxis JS (`node --check`), integridad de `APP_SHELL`/`CACHE_NAME` en `pwa/sw.js`, íconos en `pwa/manifest.json` y escaneo de secretos vía `scripts/verify_pwa.mjs`.

## 5. Pendientes inmediatos
- [x] Pasar `Contexto/archivo/pedido_endpoints_fase3_pwa.md` al agente `Segretaria` y verificar recepción de `Contexto/estado_endpoints_fase3_pwa.md` (`v8.14`).
- [x] Inicializar repositorio Git en `c:\Users\gilme\Desktop\App\` (`main`).
- [x] Corregir `ERR_FAILED`, sumar **Chat IA**, **Mendoza**, **Volanteo GPS** y **Más**, y desplegar `PWA v10` en `https://chs-instructor.pages.dev` (`8fb5b089-2fe8-4be9-bc77-4af2ccbec2ff`).
- [x] Pedir a `Segretaria` implementar `Contexto/archivo/pedido_endpoints_fase5_pwa.md` (`gas_bot v8.15`, `@87`) para conectar IA, Mendoza y Volanteo GPS en vivo con Sheets/Drive (`Contexto/estado_endpoints_fase5_pwa.md`).
- [x] Construir **Fase 6 (`PWA v11`)**: cierre/promoción y configuración de Exámenes + analítica cruzada Volanteo vs Clases de Prueba (`Impacto`).
- [ ] Pedir a `Segretaria` implementar `Contexto/pedido_endpoints_fase6_pwa.md` (`gas_bot v8.16`) para activar los `3` endpoints de Fase 6 en vivo.
- [ ] Publicar `PWA v11` (`chs-instructor-pwa-v11`) en Cloudflare Pages (`https://chs-instructor.pages.dev`).
- [ ] Reinstalar/actualizar acceso directo en el celular con `#url=` para tomar `"start_url": "./"` y probar en campo.

## 6. Roadmap Futuro (Fase 7+)
- **Analítica avanzada de retención / asistencia** o exportación de reportes desde la PWA según uso en campo.

## 7. Referencia histórica
- Conversación de diseño y construcción: `4719f72c-876d-4628-8062-52a2a2768772`.
