# Guía de Publicación Gratuita (0 €) e Instalación en Celular — CHS Instructor PWA

Tu PWA (`c:\Users\gilme\Desktop\App\pwa\`) es 100 % estática: no necesita servidor pago ni tienda de aplicaciones. Solo requiere **HTTPS** para activar el Service Worker offline (`chs-instructor-pwa-v25`) y el botón *"Instalar app"*.

---

## Opción 1 (Más rápida — 30 segundos): Cloudflare Pages
1. Entrá a [dash.cloudflare.com](https://dash.cloudflare.com) → **Workers & Pages** → **Create** → **Pages** → **Direct Upload**.
2. Poné nombre del proyecto (`chs-instructor`).
3. Arrastrá la carpeta completa `c:\Users\gilme\Desktop\App\pwa\` (incluye `_headers` para actualizar el Service Worker al instante y reforzar privacidad) y tocá **Deploy site**.
4. Cloudflare publica `https://chs-instructor.pages.dev` con HTTPS gratis.

> **Alternativa de 1 comando para futuras actualizaciones (Windows PowerShell 5.1):**
> `npx.cmd wrangler pages deploy pwa --project-name=chs-instructor`

---

## Opción 2: GitHub Pages
1. Subí el contenido de `c:\Users\gilme\Desktop\App\pwa\` a un repositorio de GitHub (recomendado privado o público, ya que **no contiene PINs, URLs ni datos de alumnos**).
2. En el repo: **Settings → Pages → Deploy from a branch** (`main` / root).
3. En 1 minuto queda online en `https://<tu-usuario>.github.io/<repo>/`.

---

## Acceso diario según tu backend

### A. Arezzo (`gas_bot`) — Enlace rápido `#url=` (sin guardar URL en código)
Podés abrir la PWA y pegar tu `/exec` en **Modo En Vivo**, o armar un acceso rápido usando el hash `#url=`:

- **Desde la misma PWA:** una vez conectada en **Modo En Vivo**, entrá a **Ajustes** → tocá **"Copiar enlace rápido móvil (#url=)"** y pegalo en tus *Mensajes Guardados* de Telegram/WhatsApp.
- **Formato manual del enlace:**

```text
https://chs-instructor.pages.dev/#url=TU_URL_EXEC_DE_APPS_SCRIPT
```

Al abrir ese enlace una sola vez en el celular, la PWA guarda la URL `/exec` localmente, limpia la barra de direcciones para que no quede visible y pide tu **PIN** (sesión de **30 días**).

### B. Red CHS (`chs-red-api`, Argentina / España / Maestro)
1. Abrí `https://chs-instructor.pages.dev` en **Modo En Vivo**.
2. Pegá la URL del Worker (`https://chs-red-api.chs-red-api.workers.dev`) o el acceso directo compartido al instructor.
3. Ingresá con tu **Usuario/ID** (ej. `emanuel`, `pablo` o tu alias) + **PIN** personal. La app detecta automáticamente tu región (`AR ARS $` o `ES EUR €`) y habilita el banner inteligente de instalación.

---

## Cómo instalarla como App nativa en tu celular

### En Android (Chrome / Edge)
1. Abrí la URL HTTPS de tu PWA.
2. Usá el banner integrado de instalación o tocá el menú **`⋮`** → **"Instalar aplicación"** (o *"Agregar a la pantalla principal"*).
3. Aparecerá el ícono oficial **CHS Dojang** en tu pantalla de inicio y se abrirá a pantalla completa sin barra de navegador.

### En iPhone / iPad (Safari)
1. Abrí la URL HTTPS en **Safari**.
2. Tocá el botón **Compartir** (cuadrado con flecha hacia arriba) → **"Agregar a inicio"**.
3. Confirmá con **Agregar**.

---

## Checklist post-instalación en celular
1. Abrí tu enlace rápido `#url=` (Arezzo) o conectate con tu **Usuario + PIN** (Red CHS).
2. Verificá que cargue **Hoy** y **Lista** sin errores.
3. Instalá el ícono **CHS Dojang** en la pantalla de inicio y abrila desde ahí (si venías de una versión previa a `v10`, desinstalá el acceso directo viejo una sola vez y volvé a instalarlo desde `https://chs-instructor.pages.dev` para tomar `"start_url": "./"`).
4. Activá el **Modo Avión** un segundo y confirmá que la app abre al instante desde el Service Worker `chs-instructor-pwa-v25`.
