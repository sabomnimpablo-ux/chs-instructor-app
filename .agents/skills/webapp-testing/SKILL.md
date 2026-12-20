---
name: webapp-testing
description: >-
  Pruebas automatizadas de la PWA y flujos web locales con Playwright o Chrome
  DevTools antes de publicar en App. Úsala cuando el usuario pida probar la web,
  depurar un flujo UI, capturar pantallas o verificar errores de consola.
---

# WebApp Testing (Adaptada para App / PWA)

Adaptada de `anthropics/skills/webapp-testing` (usa `playwright` verificado en el entorno).

## 1. Elegir método según el caso
- **UI en vivo ya abierta o inspección visual rápida:** preferir **Chrome DevTools MCP** / subagente `browser` sobre la URL local o preview.
- **Suite repetible o flujo multi-paso con servidor local:** usar Playwright síncrono en Python (`sync_playwright`).

## 2. Patrón Reconocimiento → Acción (Playwright)
1. Esperar a que la app termine de cargar JS antes de inspeccionar:
   `page.wait_for_load_state("networkidle")`
2. Inspeccionar estado real: sacar captura (`full_page=True`), revisar `console` / errores de red y localizar selectores reales (`role=`, `text=`, IDs o CSS estables).
3. Ejecutar las interacciones (formularios, filtros, modal, móvil `390x844` y desktop) y verificar estado final + ausencia de errores en consola.
4. Cerrar siempre el navegador en `finally:`.

## 3. Reglas en `App`
- Nunca correr pruebas destructivas contra la base D1 de producción; usar servidor local o entorno de prueba.
- Coordinar con `pwa-qa-release` al cerrar una versión.