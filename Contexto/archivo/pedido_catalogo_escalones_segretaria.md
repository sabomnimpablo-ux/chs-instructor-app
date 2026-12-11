# Pedido de Relevamiento para `Segretaria` — Catálogo de Material AR y Sistema de Escalones

> **De:** Agente `App` (PWA CHS Instructor + Red CHS D1)  
> **Para:** Agente `Segretaria` (Centro de Mando de Sabonim Pablo Gil)  
> **Fecha:** 2026-12-09  
> **Reglas obligatorias:**  
> - **Cero secretos / cero PII:** No incluir IDs reales de planillas, URLs `/exec`, tokens, teléfonos personales ni nombres reales de alumnos.  
> - **Protocolo Marcial:** Trato formal de **`usted`** obligatorio para **Sabomnim Emanuel Fernández** y toda autoridad marcial (`Sabom`, `Sabonim`, `Sabomnim`, `Maestro`).  
> - **Vocabulario ITFU:** `Dojang`, `Dobok`, `Tul`, `Lucha` (nunca `tatami` ni `Oss`).

---

## 1. Contexto
Sabonim Pablo Gil aprobó sumar en la **PWA CHS Instructor** (Red CHS Argentina / D1) un **Catálogo de indumentaria, protecciones y material sin fotos** (solo listado) con:
1. Cálculo por **Escalón 1, Escalón 2, Escalón 3...** según el nivel/graduación del instructor.
2. Un **enlace público para alumnos** (`/f/:slug/catalogo`) para que puedan realizar pedidos directamente desde el celular hacia la sección **Stock → Pedidos** de su instructor.

Para construir el Bloque 3 en `worker/` y `pwa/` con datos reales y sin inventar precios ni reglas, necesitamos que `Segretaria` releve sus scripts/planillas (`gas_mendoza`, `gas_chs_internacional`, documentación de aranceles/indumentaria) y responda en el archivo:  
`c:\Users\gilme\Desktop\App\Contexto\catalogo_escalones_ar.md`

---

## 2. Qué información necesitamos en `Contexto/catalogo_escalones_ar.md`

### A. Listado completo de productos de Argentina (sin fotos)
Una tabla o JSON estructurado con cada artículo vigente:
- `categoria`: ej. `Dobok`, `Indumentaria`, `Protecciones`, `Cinturones`, `Accesorios`, `Libretas`.
- `nombre`: nombre claro del artículo.
- `variantes`: talles, medidas o colores disponibles (ej. `110 a 200 cm`, `S / M / L / XL`, `Blanco a Rojo-Negro`).
- `precioPublicoARS`: precio sugerido de venta al público en pesos argentinos (ARS).
- `notas`: aclaraciones útiles (ej. si aplica según grado o si incluye escudo/bordado).

### B. Reglas exactas de **Escalón 1, Escalón 2, Escalón 3...**
1. **Criterio de asignación:** ¿Cómo se define qué escalón le corresponde a cada instructor? (ej. por graduación Dan, por profundidad en el árbol jerárquico debajo de **Sabomnim Emanuel Fernández** / **Sabonim Pablo**, o asignación manual).
2. **Fórmula o tabla de valores por escalón:** ¿Cada escalón tiene un precio fijo por artículo (tabla `Escalón 1 / 2 / 3...`) o un porcentaje sobre el precio público? Incluir los montos o porcentajes vigentes para cada escalón.
3. **Confidencialidad entre escalones:** Confirmar que cada instructor en su app debe ver **únicamente** el precio público y **su propio escalón** (nunca los valores de escalones superiores), y que el alumno en `/f/:slug/catalogo` ve **solo el precio público**.

### C. Flujo operativo de pedidos y liquidación
1. Cuando el alumno pide desde `/f/:slug/catalogo`, el pedido entra en **Stock → Pedidos** de su instructor.
2. Cuando el instructor consolida o eleva el pedido hacia logística / nivel superior (ej. **Sabonim Rocío** / **Sabonim Pablo** / **Sabomnim Emanuel Fernández**):
   - ¿Qué estados de pedido conviene usar?
   - ¿El flujo hacia arriba queda solo en seguimiento informativo (`$0` comisión de red, consistente con `Indumentaria y Libretas = solo informativos`) o requiere algún reporte especial hacia `CHS_INT_SHEET_ID` / `MZA_SHEET_ID`?

---

## 3. Nota sobre actualización frecuente (inflación ARS)
En `App` dejaremos preparado un editor en la vista de **Sabonim Pablo** / **Sabomnim Emanuel Fernández** para ajustar precios individuales o aplicar un `%` masivo sobre el catálogo sin tener que tocar código cada vez que cambien las listas en Argentina. Si `Segretaria` maneja alguna hoja maestra que convenga sincronizar por el puente `BRIDGE_*`, indicarlo también en la respuesta.
