# Guía de Publicación Gratuita (0 €) e Instalación en Celular — CHS Instructor PWA

Tu PWA (`c:\Users\gilme\Desktop\App\pwa\`) es 100 % estática: no necesita servidor pago ni tienda de aplicaciones. Solo requiere **HTTPS** para activar el Service Worker offline y el botón *"Instalar app"*.

---

## Opción 1 (Más rápida — 30 segundos): Cloudflare Pages
1. Entrá a [dash.cloudflare.com](https://dash.cloudflare.com) -> **Workers & Pages** -> **Create** -> **Pages** -> **Direct Upload**.
2. Poné nombre del proyecto (ej. `chs-instructor`).
3. Arrastrá la carpeta completa `c:\Users\gilme\Desktop\App\pwa\` (ya incluye el archivo `_headers` para actualizar el Service Worker al instante y reforzar privacidad) y tocá **Deploy site**.
4. Cloudflare te da al instante una URL `https://chs-instructor.pages.dev` con HTTPS gratis para siempre.

> **Alternativa de 1 comando para futuras actualizaciones:**
> `npx wrangler pages deploy pwa --project-name=chs-instructor`

---

## Opción 2: GitHub Pages
1. Subí el contenido de `c:\Users\gilme\Desktop\App\pwa\` a un repositorio de GitHub (recomendado privado o público, ya que **no contiene PINs, URLs ni datos de alumnos**).
2. En el repo: **Settings -> Pages -> Deploy from a branch** (`main` / root).
3. En 1 minuto queda online en `https://<tu-usuario>.github.io/<repo>/`.

---

## Cómo vincular tu celular en 1 toque (sin guardar la URL en el código)
Podés abrir tu URL publicada normalmente y pegar tu `/exec` en **Modo En Vivo**, o armar un acceso rápido usando el hash `#url=`:

- **Desde la misma PWA:** una vez conectada en **Modo En Vivo**, entrá a **Ajustes** (`⚙`) -> tocá **"Copiar enlace rápido móvil (#url=)"** y pegalo en tus *Mensajes Guardados* de Telegram/WhatsApp.
- **Formato manual del enlace:**

```text
https://TU-APP.pages.dev/#url=TU_URL_EXEC_DE_APPS_SCRIPT
```

Al abrir ese enlace una sola vez en el celular:
- La PWA guarda automáticamente la URL `/exec` en el almacenamiento local del navegador, limpia la barra de direcciones para que no quede visible y te pide tu **PIN**.
- La sesión dura **30 días** en ese dispositivo.

---

## Cómo instalarla como App nativa en tu celular

### En Android (Chrome / Edge)
1. Abrí la URL HTTPS de tu PWA.
2. Tocá el menú **`⋮`** -> **"Instalar aplicación"** (o *"Agregar a la pantalla principal"*).
3. Aparecerá el ícono oficial **CHS Dojang** en tu pantalla de inicio y se abrirá a pantalla completa sin barra de navegador.

### En iPhone / iPad (Safari)
1. Abrí la URL HTTPS en **Safari**.
2. Tocá el botón **Compartir** (cuadrado con flecha hacia arriba) -> **"Agregar a inicio"**.
3. Confirmá con **Agregar**.

---

## Checklist post-instalación en celular
1. Abrí tu enlace rápido `#url=` y confirmá el toast verde con **Probar**.
2. Ingresá tu PIN y verificá que cargue **Hoy** y **Lista** sin errores.
3. Instalá el ícono **CHS Dojang** en la pantalla de inicio y abrila desde ahí (si venías de `v9`, desinstalá el acceso directo viejo una sola vez y volvé a instalarlo desde `https://chs-instructor.pages.dev` para tomar `"start_url": "./"`).
4. Activá el **Modo Avión** un segundo y confirmá que la app abre al instante desde el Service Worker `v10b`.
