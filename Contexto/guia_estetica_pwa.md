# Guía de Identidad Visual — PWA de Instructor CHS

**Taekwon-Do Chul Hak San · ITFU (Arezzo)** — Estética operativa para uso diario en el Dojang.

> **Privacidad y fuente canónica (`0 PII`):** Esta guía contiene únicamente criterios estéticos, tokens CSS, micro-interacciones, parámetros Web Audio y rutas locales a assets oficiales de marca (sin datos personales de alumnos, credenciales, URLs privadas ni tokens). Basada en `C:\Users\gilme\Desktop\IA\data\chs_canonical_facts.json`, `C:\Users\gilme\Desktop\IA\assets\brand_kit_webapp\chs_tokens.css`, `C:\Users\gilme\Desktop\IA\docs\marca_personal_sabonim.md` y `C:\Users\gilme\Desktop\IA\data\moodboard_referencias\registro_referencias.md`, y alineada con la estructura actual de `pwa/` (`css/styles.css`, `index.html`, `js/sound.js`).

---

## 1. Preferencias estéticas de Sabonim Juan Pablo Gil

### Nivel de minimalismo ("Editorial limpio, cero ruido")
- **Lectura en 2 segundos entre clases:** Sabonim rechaza sistemáticamente diseños recargados, stickers visuales, párrafos densos y cajas de bajo contraste. Cada tarjeta debe mostrar **1 dato protagonista** y una acción obvia.
- **Respiración y densidad equilibrada:** Aire generoso entre bloques (`12–16px`), listas escaneables con **filas táctiles cómodas (`>= 48px` de altura)** para operar a una mano con el celular, y una jerarquía limpia de revista heredada de la tríada visual de marca (`@taekwondochs.ggl` + `@taekwondo_inteligente`).
- **Cero adornos innecesarios:** Nada de gradientes llamativos, brillos artificiales o bordes múltiples en tarjetas operativas.

### Tema principal recomendado: Híbrido (Claro por defecto + Oscuro Editorial en 1 toque)
- **Tema principal diario — Modo Claro Editorial CHS (`:root, [data-theme="light"]`):**
  - Ya validado por Sabonim en `chs_tokens.css` para herramientas operativas y formularios.
  - Garantiza **máxima legibilidad bajo luz intensa de gimnasio** (turnos de mañana, tarde y pausas rápidas) y transmite orden inmediato al pasar lista o revisar fichas.
- **Tema secundario integrado — Modo Oscuro Editorial CHS (`[data-theme="dark"]`):**
  - Coherente con la estética editorial oscura oficial (`#080808`, nunca azul marino genérico `#0b1120` como el actual de `pwa/css/styles.css`).
  - Ideal para los **turnos nocturnos** (19:30, 21:00, 21:30) y el cierre de Caja al terminar la jornada, sin encandilar. Conviene ofrecer un toggle directo en Ajustes o cabecera (y opcionalmente respetar `prefers-color-scheme`).

### Detalles que transmiten orden, calma y placer táctil
- **Disciplina cromática 60–30–10:** 60 % fondos neutros limpios (`#F8FAFC` / `#FFFFFF` o `#080808` / `#121316`), 30 % negro institucional y tipografía de alto contraste, y <= 10 % de **Rojo Oficial CHS (`#ED3237`)** más acentos semánticos estrictos. **Eliminar el azul corporativo genérico (`#1d4ed8`)** presente en `pwa/css/styles.css`.
- **Contraste alto verificado siempre:** Por aprendizaje expreso del Sabonim, está prohibido usar texto gris demasiado apagado sobre fondo claro o etiquetas pastel de bajo contraste (amarillos/verdes lavados con texto ilegible).
- **Micro-feedback sereno e inmediato:** Transiciones rápidas (`140–180ms`), leve compresión táctil al tocar tarjetas o botones (`scale(0.985)`) y un indicador discreto de estado (`Sincronizado`) que dé tranquilidad sin robar protagonismo.

---

## 2. Paleta exacta de marca (CSS Variables)

Lista para reemplazar el bloque `:root` y `[data-theme="dark"]` de `pwa/css/styles.css`. Mantiene compatibilidad con los nombres de variables existentes (`--navy`, `--primary`, `--accent`, `--belt-crimson`, `--surface-2`, `--green`, `--amber`, `--red`) y suma tokens semánticos `-soft`, `-solid` y de texto secundario.

> **Nota crítica de marca:** El Rojo Oficial CHS medido directamente del escudo `assets/CHS.png` es **`#ED3237`**. Reemplaza en toda pieza nueva a rojos anteriores (`#D90429`, `#ED1C24`, `#dc2626`). Para estados semánticos de error/ausencia se usa `#B91C1C` (claro) y `#F87171` (oscuro) para diferenciar alerta de identidad y asegurar contraste WCAG AA.

```css
/* ==========================================================================
   PALETA OFICIAL CHS — PWA INSTRUCTOR (Modo Claro por defecto + Modo Oscuro)
   ========================================================================== */

:root,
[data-theme="light"] {
  /* Superficies y fondos (60% neutro limpio bajo luz de gimnasio) */
  --bg: #F8FAFC;
  --surface: #FFFFFF;
  --surface-2: #F1F5F9;

  /* Institucional CHS (30% estructura y jerarquía) */
  --navy: #080808;            /* Negro Institucional CHS (topbar / marca) */
  --navy-2: #18181B;          /* Negro suave para hovers / bloques secundarios */
  --primary: #0F172A;         /* Acción principal sobria (máximo contraste) */
  --primary-text: #FFFFFF;    /* Texto sobre botón --primary */
  --primary-soft: #F1F5F9;

  /* Acento marcial CHS (<=10% uso moderado) */
  --accent: #ED3237;          /* Rojo Oficial CHS */
  --accent-hover: #C8232A;
  --accent-soft: #FFF1F2;
  --belt-crimson: #ED3237;

  /* Mérito / Dan / Exámenes */
  --gold: #B45309;
  --gold-soft: #FEF3C7;

  /* Tipografía y bordes */
  --text: #0F172A;            /* Contraste máximo ~17:1 sobre --surface */
  --text-secondary: #334155;
  --muted: #64748B;           /* Contrastado (>=4.6:1 sobre blanco) */
  --border: #E2E8F0;
  --border-strong: #CBD5E1;

  /* Semánticos de operación (Asistencia, Caja, Stock) */
  --green: #15803D;
  --green-solid: #16A34A;
  --green-soft: #DCFCE7;

  --amber: #B45309;
  --amber-solid: #D97706;
  --amber-soft: #FEF3C7;

  --red: #B91C1C;             /* Error / Ausente / Deuda (distinto al rojo marca) */
  --red-solid: #DC2626;
  --red-soft: #FEE2E2;

  /* Geometría y elevación */
  --radius: 16px;
  --radius-md: 12px;
  --radius-sm: 8px;
  --shadow: 0 1px 2px rgba(15, 23, 42, 0.04), 0 4px 12px rgba(15, 23, 42, 0.04);
  --nav-h: 66px;
  --top-h: 60px;
}

[data-theme="dark"] {
  /* Oscuro Editorial CHS neutro (sin tinte azulado) */
  --bg: #080808;
  --surface: #121316;
  --surface-2: #1C1E22;

  /* Institucional CHS en oscuro */
  --navy: #080808;
  --navy-2: #121316;
  --primary: #F8FAFC;         /* Botón primario claro de alto contraste */
  --primary-text: #080808;
  --primary-soft: rgba(255, 255, 255, 0.08);

  /* Acento marcial CHS */
  --accent: #ED3237;
  --accent-text: #F87171;     /* Usar cuando el rojo va como texto pequeño sobre oscuro */
  --accent-hover: #C8232A;
  --accent-soft: rgba(237, 50, 55, 0.16);
  --belt-crimson: #ED3237;

  /* Mérito / Dan / Exámenes */
  --gold: #F59E0B;
  --gold-soft: rgba(245, 158, 11, 0.16);

  /* Tipografía y bordes */
  --text: #F8FAFC;
  --text-secondary: #CBD5E1;
  --muted: #94A3B8;
  --border: #272A30;
  --border-strong: #3F444E;

  /* Semánticos de alto contraste sobre oscuro */
  --green: #4ADE80;
  --green-solid: #22C55E;
  --green-soft: rgba(34, 197, 94, 0.16);

  --amber: #FBBF24;
  --amber-solid: #F59E0B;
  --amber-soft: rgba(245, 158, 11, 0.16);

  --red: #F87171;
  --red-solid: #EF4444;
  --red-soft: rgba(239, 68, 68, 0.16);

  --shadow: 0 2px 10px rgba(0, 0, 0, 0.45);
}
```

### Criterio de uso por token
| Token | Dónde usarlo | Qué evitar |
| :--- | :--- | :--- |
| `--navy` (`#080808`) | Topbar, pantalla de Login, acentos estructurales | No usar azul marino `#0f172a`/`#0b1120` en modo oscuro |
| `--primary` (`#0F172A` / `#F8FAFC`) | Botón principal de guardar/confirmar, texto de títulos | No sustituir por azul `#1d4ed8` |
| `--accent` (`#ED3237`) | Tab activa en `bottom-nav`, línea sutil de marca, foco puntual | No llenar tarjetas enteras de rojo ni usarlo para errores de formulario |
| `--gold` (`#B45309` / `#F59E0B`) | Badges de mérito, grados Dan y vista de **Exámenes** | No usar amarillo chillón sin fondo de contraste |
| `--green` / `--amber` / `--red` | Presente/Cobrado, Pendiente/Stock bajo, Ausente/Error | Usar `--*-soft` solo como fondo de pill con `--*` de texto encima |

> **Meta tags recomendados:** En `pwa/index.html` y `pwa/manifest.json`, actualizar `<meta name="theme-color" content="#080808">` y el fondo oscuro de `.login-screen` a un degradado sutil neutro (`radial-gradient(circle at top right, #18181B 0%, #080808 75%)`).

---

## 3. Tipografía, bordes y micro-detalles marciales

### Tipografía (carga instantánea en 4G y offline)
- **Pila principal (0 ms de carga, 100 % offline):**
  ```css
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
  ```
- **Fuente opcional para encabezados/KPIs (solo si se cachea localmente en `sw.js`):** `Inter` (pesos `500, 600, 700, 800`, `font-display: swap`), alineada a `--chs-font-heading` de `chs_tokens.css`. Si no está en caché local, usar siempre el stack nativo sin bloquear el render.
- **Regla numérica obligatoria:** Aplicar `font-variant-numeric: tabular-nums;` en montos de **Caja**, totales de **Asistencia**, **Stock** y fechas para evitar saltos horizontales al actualizar números.
- **Escala móvil compacta:**
  - Cuerpo base: `15px` (`line-height: 1.42`)
  - Metadatos / etiquetas: `12–13px` (`font-weight: 600`)
  - Títulos de vista / alumno: `18–20px` (`font-weight: 700–800`, `letter-spacing: -0.02em`)
  - Cifras KPI (Caja / Asistencia): `24–28px` (`font-weight: 800`, `tabular-nums`)

### Radios, bordes y sombras
- **Tarjetas y modales:** `border-radius: 16px` (`--radius`), borde `1px solid var(--border)` y sombra muy sutil (`--shadow`).
- **Botones, inputs y switches segmentados:** `border-radius: 10–12px` (`--radius-md`), con altura mínima táctil `44–48px`.
- **Pills, badges de estado y cinturones:** `border-radius: 9999px`.
- **Jerarquía en Modo Oscuro:** Priorizar la separación por **escalón de superficie** (`#080808` → `#121316` → `#1C1E22`) + borde nítido `#272A30` antes que sombras pesadas.

### Cómo integrar la identidad Taekwon-Do Chul Hak San (ITFU) con sutileza
1. **Línea de identidad en cabecera:** Un borde inferior fino de `2px solid var(--accent)` (`#ED3237`) en `.topbar`, o una barra corta centrada de `44px × 3px` en `#ED3237` debajo del título en la pantalla de Login (heredada de `.chs-brand-stripe` de `chs_tokens.css`).
2. **Filete lateral tipo Dobok:** En tarjetas prioritarias (ej. resumen de Caja del día o turno activo en Asistencia), usar un acento izquierdo discreto de `3px` (`border-left: 3px solid var(--accent)` o `var(--navy)`), evocando la sobriedad lineal del Dobok oficial de Sabum V Dan sin recargar el layout.
3. **Iconografía lineal uniforme:** Mantener SVGs limpios (`stroke-width: 1.75`, `stroke-linecap: round`, `stroke-linejoin: round`) en toda la interfaz. Conviene migrar los 3 caracteres tipográficos actuales de la topbar (`♪`, `↻`, `⚙` en `pwa/index.html`) a iconos SVG lineales con el mismo trazo que la `bottom-nav` para lograr acabado nativo.
4. **Indicadores geométricos de cinturón (Exámenes / Info):** Mostrar el grado con una **píldora o barra bipartita geométrica limpia** (ej. barra blanca con punta amarilla, azul con punta roja, negra con ribete dorado) en lugar de emojis Unicode.
5. **Escudo oficial limpio:** Usar el logotipo derivado de `CHS.png` en el Login y como ícono instalable de la PWA. Nunca dibujar un escudo alternativo ni deformarlo.
6. **Micro-copy fiel a la marca:** Donde aparezcan textos de interfaz o subtítulos institucionales, usar siempre **`Taekwon-Do Chul Hak San`**, **`ITFU`** (nunca `ITF` a secas) y **`Dojang`** (evitar términos ajenos a la escuela).

---

## 4. Personalidad de sonidos táctiles y micro-interacciones (`pwa/js/sound.js`)

### Carácter sonoro recomendado: "Cristal mate + madera seca" (minimalista tipo iOS / Dojang sereno)
- **Por qué este carácter:** Entre clases hay alumnos, padres y silencio o música de Dojang. A Sabonim le calza un feedback **orgánico, seco, breve y elegante** —sin pitidos agudos de juguete ni estridencias tipo arcade— que se sienta como una confirmación física sutil en la palma de la mano.
- **Reglas generales de síntesis:**
  - Envolvente suave de ataque (`5–6ms`) para evitar clics digitales duros.
  - Duraciones muy cortas (`24–130ms`) y frecuencias cálidas (`165–990 Hz`).
  - Ganancia contenida (`gain: 0.025–0.042`), respetando siempre el toggle de silencio rápido en la topbar.

### Calibración recomendada para los 5 eventos de `pwa/js/sound.js`

| Evento | Uso en la PWA | Carácter sonoro | Parámetros Web Audio sugeridos | Háptica (`navigator.vibrate`) |
| :--- | :--- | :--- | :--- | :--- |
| **`playTap`** | Cambio de tab, filtros de sede/turno, abrir ficha | Clic seco de madera suave (muy breve) | `sine`, `460 -> 340 Hz`, `24ms`, `gain: 0.025` | `5ms` (muy sutil; omitir en scroll/tecleo) |
| **`playToggle`** | Marcar Presente (`SÍ`) / Ausente (`NO`) en lista | `SÍ`: pulso ascendente limpio<br>`NO`: pulso mate descendente suave | `SÍ`: `sine`, `500 -> 720 Hz`, `55ms`, `gain: 0.040`<br>`NO`: `triangle`, `320 -> 230 Hz`, `60ms`, `gain: 0.032` | `SÍ`: `10ms`<br>`NO`: `8ms` (distinto al éxito, no punitivo) |
| **`playSuccess`** | Guardar lista de asistencia, ficha o examen | Intervalo armónico cálido de 2 notas (Do5 → Mi5) | Nota 1: `sine`, `523.25 Hz`, `75ms`, `gain: 0.038`<br>Nota 2 (`+55ms`): `sine`, `659.25 Hz`, `120ms`, `gain: 0.040` | `[10, 22, 12]` |
| **`playCash`** | Cobrar cuota / registrar ingreso en Caja | Doble toque cristalino sobrio (bajar agudos actuales `880/1174 Hz` a Mi5 → Si5 para evitar estridencia en parlante móvil) | Nota 1: `sine`, `659.25 Hz`, `60ms`, `gain: 0.036`<br>Nota 2 (`+55ms`): `sine`, `987.77 Hz`, `130ms`, `gain: 0.038` | `[10, 18, 16]` |
| **`playError`** | Validación fallida / alerta de red o PIN | Golpe grave suave y respetuoso (cero alarma agresiva) | `triangle`, `210 -> 165 Hz`, `110ms`, `gain: 0.038` | `[18, 28, 18]` |

### Micro-interacciones recomendadas en CSS/UI
- **Compresión táctil real:** `.btn:active, .tappable-card:active { transform: scale(0.985); transition: transform 80ms ease-out; }` en botones principales, pills de Asistencia y filas interactivas.
- **Transición de vistas:** Mantener `viewFadeIn` corto (`140–180ms`, `translateY(4px) -> 0`) y respetar `@media (prefers-reduced-motion: reduce)`.
- **Toasts discretos:** Duración de `2.2s`, fondo `--navy` con texto blanco y borde sutil, anclados justo encima de la `bottom-nav`.

---

## 5. Assets gráficos oficiales y rutas locales

### Rutas verificadas en el workspace `IA`
| Asset | Ruta exacta | Formato / Tamaño | Uso recomendado en `pwa/` |
| :--- | :--- | :--- | :--- |
| **Logo Master Oficial CHS** | `C:\Users\gilme\Desktop\IA\assets\CHS.png` | PNG RGBA transparente (`1538×1538 px`) | **Fuente única** para generar `pwa/assets/icon-192.png`, `pwa/assets/icon-512.png` y `apple-touch-icon` (copiar/redimensionar hacia `pwa/assets/`; **nunca editar ni mover el original**) |
| **Logo Optimizado Web** | `C:\Users\gilme\Desktop\IA\assets\brand_kit_webapp\CHS_web_optimized.png` | PNG (`400×400 px`, ~23 KB) | Copiar a `pwa/assets/` para la pantalla de **Login**, splash e ícono de cabecera |
| **Tokens CSS Canónicos** | `C:\Users\gilme\Desktop\IA\assets\brand_kit_webapp\chs_tokens.css` | CSS (referencia WebApp CHS) | Referencia oficial de Modo Claro/Oscuro editorial CHS |
| **Hechos Canónicos de Marca** | `C:\Users\gilme\Desktop\IA\data\chs_canonical_facts.json` | JSON (`0 PII`) | Fuente de verdad de nombres, sedes y paleta oficial |

### Notas técnicas sobre iconos y audio
- **Íconos instalables (`manifest.json`):** No existe actualmente un `.svg` vectorial oficial del escudo CHS en `IA\assets\`. Generar `icon-192.png` e `icon-512.png` a partir de `C:\Users\gilme\Desktop\IA\assets\CHS.png` dejando un **margen seguro (*safe zone*) de ~16–20 %** alrededor del escudo sobre fondo `#080808` (o `#FFFFFF` si se prefiere ícono claro) para que los recortes `maskable` de Android/iOS nunca corten el borde del emblema. No inventar ni vectorizar un escudo alternativo en SVG.
- **Audio en la PWA:** Existen muestras `.wav` de edición de video en `C:\Users\gilme\Desktop\IA\assets\sfx\` (`boom.wav`, `click.wav`, `ping.wav`, `pop.wav`, `shutter.wav`, `whoosh.wav`), pero para la PWA es muy superior mantener el sintetizador Web Audio de `pwa/js/sound.js`: pesa `0 KB`, responde con `0 ms` de latencia y funciona 100 % offline.
