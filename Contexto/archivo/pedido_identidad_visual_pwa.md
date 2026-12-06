# Pedido de Identidad Visual — PWA de Instructor CHS

## Contexto y objetivo
Estamos construyendo la **PWA móvil de uso diario para Sabonim Pablo Gil** (`c:\Users\gilme\Desktop\App\pwa\`) para gestionar **Asistencia**, **Caja**, **Información de alumnos**, **Exámenes** y **Stock**.
Pablo pidió que la estética sea **minimalista, placentera al tacto, con detalles finos y soniditos sutiles** que reflejen su estilo y la identidad de **Taekwon-Do ITFU · Chul Hak San (CHS)**.

**Entregable esperado:** Generá una guía clara y aplicable en:
`c:\Users\gilme\Desktop\App\Contexto\guia_estetica_pwa.md`

---

## Regla de privacidad
- Incluí **solo** criterios estéticos, paleta de colores, tipografía, estilo de iconografía, micro-interacciones y rutas locales a assets gráficos de marca (si existen).
- **NO** incluyas datos personales de alumnos, credenciales, URLs privadas ni tokens.

---

## Qué necesitamos que definas en `guia_estetica_pwa.md`

### 1. Preferencias estéticas de Pablo (según lo que conocés de él)
- Nivel de minimalismo (espacios en blanco, densidad de tarjetas, jerarquía visual).
- Preferencia principal para uso diario en gimnasio: **Tema Claro**, **Tema Oscuro**, o ambos con uno principal.
- Qué detalles visuales le dan sensación de orden, calma y placer al usar la app entre clases.

### 2. Paleta exacta de marca (formato CSS Variables)
Definí los códigos hex exactos pensados para legibilidad en celular bajo luz de gimnasio:
- `--bg` (fondo principal)
- `--surface` y `--surface-2` (tarjetas y superficies secundarias)
- `--navy` / `--primary` (color principal institucional)
- `--accent` (acento marcial / dorado / rojo CHS usado con moderación)
- `--text` y `--muted` (texto principal y secundario)
- `--border` (bordes finos minimalistas)
- Estados semánticos (`--green`, `--amber`, `--red`) en versión suave y contraste alto.
- Versiones para `[data-theme="dark"]` si recomendás modo oscuro.

### 3. Tipografía, bordes y micro-detalles marciales
- Fuente recomendada (sistema o Google Fonts livianas para carga instantánea en 4G).
- Radios de tarjetas/botones (`border-radius`), grosor de bordes y sombras.
- Cómo integrar **sutilmente** la identidad de Taekwon-Do / Chul Hak San sin recargar la pantalla (ej. línea de cinturón en cabecera, emblema minimalista, iconografía lineal fina).

### 4. Personalidad de sonidos táctiles y micro-interacciones
Ya implementamos un sintetizador Web Audio (`pwa/js/sound.js`) con 5 eventos:
1. `playTap` (navegación / filtros)
2. `playToggle` (marcar Presente `SÍ` / Ausente `NO`)
3. `playSuccess` (guardar lista / ficha)
4. `playCash` (cobrar cuota / registrar ingreso)
5. `playError` (alerta suave)

Indicá qué **carácter sonoro** le gusta más a Pablo (ej.: madera/bambú orgánico, cristal suave tipo iOS/Apple, tono cálido minimalista, o más seco y silencioso) y en qué acciones conviene vibración háptica sutil.

### 5. Assets gráficos oficiales (si existen)
- Si en tu workspace hay rutas locales al **logo oficial de Chul Hak San** en SVG/PNG limpio (para usarlo como ícono instalable de la PWA en `pwa/assets/`), listá las rutas exactas.
