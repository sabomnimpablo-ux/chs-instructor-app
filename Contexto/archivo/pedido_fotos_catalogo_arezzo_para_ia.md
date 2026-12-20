# Pedido Puente para `IA` — Optimización Fiel de Fotos del Catálogo (Fase 1: Arezzo)

> **Origen:** `App` · **Destino:** `IA` (Identidad visual y assets) → luego traspaso de `07c_MaterialAssets.gs` hacia `Segretaria`  
> **Fecha:** 2026-12-12  
> **Regla no negociable de Pablo:** **NO modificar, redibujar ni recrear productos con IA generativa.** Quien compra debe ver **exactamente el mismo producto físico real** (mismo corte, parches, costuras y marca Fujimae / Nikko) que recibirá en el Dojang.

---

## 1. Contexto

El catálogo público de Arezzo (`?page=materiale`) fue rediseñado a una **vitrina visual-first** (tarjeta protagonista de Dobok, tarjetas de Pack con tira de 5 ítems incluidos y grilla de 2 columnas para individuales). En este nuevo diseño la foto ocupa mucho más tamaño en pantalla, por lo que los defectos de recorte actuales quedan visibles.

Las 9 fotos reales vigentes viven en:
`c:\Users\gilme\Desktop\Segretaria\scripts\gas_bot\07c_MaterialAssets.gs` (`MATERIAL_IMAGES_MAP`, todas actualmente en `380×380 px` JPEG).

---

## 2. Auditoría real de las 9 imágenes actuales

| Key en `MATERIAL_IMAGES_MAP` | Dimensiones / Peso actual | Qué muestra la foto real | Hallazgo visual observado | Acción fiel solicitada |
| :--- | :--- | :--- | :--- | :--- |
| `dobok` | `380×380` · `17.5 KB` | Dobok Fujimae blanco doblado con escudo CHUL HAK SAN y parches ITF/ITFU | Fondo blanco limpio; muy buena autenticidad, pero resolución justa (`380px`) y bordes justos | Centrar en lienzo `#FFFFFF` con `8%` de aire; si existe foto original de mayor resolución del mismo doblado, re-exportar a `560×560` |
| `casco` | `380×380` · `16.0 KB` | Casco Nikko Fighting Style azul | Recorte limpio; leve halo gris en parte inferior | Limpiar halo a `#FFFFFF` puro y dar `8%` de margen uniforme |
| `casco_maschera` | `380×380` · `20.9 KB` | Casco Nikko azul con máscara transparente sobre cabezal | Sombra gris rectangular muy marcada en el borde izquierdo | Eliminar sombra gris externa dejando fondo `#FFFFFF` puro sin tocar casco ni máscara |
| `guanti` | `380×380` · `24.8 KB` | Guantes Nikko Fighting Style ITFU azules | **Sticker dorado `"NEW PRODUCT"`** abajo a la izquierda y mancha de sombra cortada a la derecha | **Prioridad Alta:** quitar sticker `"NEW PRODUCT"` y sombra cortada; dejar solo los guantes reales sobre `#FFFFFF` |
| `calzari` | `380×380` · `18.0 KB` | Calzari Nikko Fighting Style ITFU azules | **Sticker dorado `"NEW PRODUCT"`** arriba a la izquierda + **línea negra horizontal** abajo | **Prioridad Alta:** quitar sticker `"NEW PRODUCT"` y línea negra inferior; dejar solo los calzari reales sobre `#FFFFFF` |
| `conchiglia` | `380×380` · `7.1 KB` | Conchiglia blanca Nikko Sport | Fondo blanco limpio; archivo muy comprimido (`7.1 KB`) con leve suavizado | Mejorar nitidez/compresión limpia sin alterar forma ni etiqueta |
| `corazza` | `380×380` · `16.9 KB` | Paraseno blanco Nikko sobre torso maniquí negro | Recorte limpio sobre blanco; usable tal cual | Estandarizar márgenes (`8%`) sobre `#FFFFFF` |
| `maschera_singola` | `380×380` · `15.9 KB` | Máscara protectora transparente | **Fragmento de foto de fondo** (personas con dobok desenfocadas) detrás del lateral superior izquierdo | **Prioridad Alta:** limpiar el recorte detrás de la máscara y sus tiras para que quede sobre `#FFFFFF` puro |
| `paradenti` | `380×380` · `17.5 KB` | Paradenti Nikko dentro de estuche circular | Recorte limpio sobre blanco | Estandarizar margen `8%` sobre `#FFFFFF` |

---

## 3. Qué optimizar (y qué NO hacer)

### Permitido y recomendado
1. **Limpieza de fondo y recorte fiel:** Llevar todas las piezas a fondo **blanco puro `#FFFFFF`**, centradas ópticamente con margen uniforme (`8–10%` por lado) en relación `1:1`.
2. **Mejora de resolución real (sin inventar detalles):**
   - Si en los archivos originales de Pablo (`Segretaria` / Drive / proveedor Fujimae y Nikko Sport) existen las fotos originales sin recorte chico, exportar a **`560×560 px`** o **`600×600 px`** JPEG (`quality 82–85`).
   - Peso objetivo: **`15–28 KB` por imagen** (para mantener `07c_MaterialAssets.gs` ágil en Google Apps Script, idealmente `<= 320 KB` en total).
3. **Opcional de alto impacto — 2 fotos armadas para Packs (100% reales):**
   - El nuevo `Materiale.html` ya está preparado para leer automáticamente las keys opcionales **`pack_completo`** y **`pack_junior`** desde `MATERIAL_IMAGES_MAP` (y si no existen, arma un montaje limpio con las fotos individuales).
   - Podés armar 2 composiciones tipo *kit* sobre fondo `#FFFFFF` **combinando exclusivamente los recortes limpios de las 5 piezas reales incluidas**:
     - `pack_completo`: `casco` + `guanti` + `calzari` + `conchiglia` + `paradenti`.
     - `pack_junior`: `casco_maschera` + `guanti` + `calzari` + `conchiglia` + `maschera_singola` (o `casco_maschera` destacando la máscara).
4. **Opcional colores reales (`Rosso`):** Hoy todas las fotos de protecciones muestran únicamente color azul. Si existen **fotos reales oficiales del fabricante Nikko** del mismo modelo en rojo (`casco`, `guanti`, `calzari`), se pueden documentar en este mismo flujo para futuras mejoras de selector visual; **nunca recolorear artificialmente si cambia el aspecto real del producto**.

### Prohibido
- **NO** generar productos nuevos con IA (ni reinterpretar doboks, escudos, costuras, guantes o cascos).
- **NO** usar fondos oscuros, degradados ni sombras pesadas tipo estudio falso.
- **NO** renombrar las 9 keys existentes (`dobok`, `casco`, `casco_maschera`, `guanti`, `calzari`, `conchiglia`, `corazza`, `maschera_singola`, `paradenti`).

---

## 4. Contrato de entrega y siguiente paso

1. Guardá las imágenes limpias y optimizadas (y opcionalmente `pack_completo` / `pack_junior`) como **Data URIs `data:image/jpeg;base64,...`** respetando las keys exactas de `MATERIAL_IMAGES_MAP`.
2. Como **`Segretaria`** es el workspace dueño de `scripts/gas_bot/07c_MaterialAssets.gs`, generá un archivo puente para `Segretaria` con el nuevo `MATERIAL_IMAGES_MAP` listo para reemplazar y desplegar con `clasp`.
3. **Fase 2 (próxima etapa):** Aplicaremos exactamente este mismo criterio de fidelidad para preparar las fotos reales del catálogo de **España y Argentina** (`App/pwa/assets/catalog/` en WebP).
