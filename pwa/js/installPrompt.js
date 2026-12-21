import { tr } from './i18n.js';
import { getProfile, isCloudflareBackendUrl } from './profile.js';
import { getConfig } from './storage.js';

const DISMISS_KEY = 'chs_install_banner_dismissed_until';
const DISMISS_MS = 7 * 24 * 60 * 60 * 1000;

let deferredPrompt = null;
let initialized = false;
const listeners = new Set();

function notifyListeners() {
  for (const fn of listeners) {
    try {
      fn();
    } catch (_) {}
  }
}

export function isStandalone() {
  if (typeof window === 'undefined') return false;
  return Boolean(
    window.matchMedia?.('(display-mode: standalone)')?.matches ||
    window.matchMedia?.('(display-mode: fullscreen)')?.matches ||
    window.matchMedia?.('(display-mode: minimal-ui)')?.matches ||
    window.navigator?.standalone === true
  );
}

export function isInAppBrowser() {
  if (typeof navigator === 'undefined') return false;
  return /WhatsApp|FBAN|FBAV|Instagram|Line|MicroMessenger|Snapchat/i.test(navigator.userAgent || '');
}

export function isIos() {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  return /iphone|ipad|ipod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

export function isAndroid() {
  if (typeof navigator === 'undefined') return false;
  return /android/i.test(navigator.userAgent || '');
}

export function isBannerDismissed() {
  try {
    const raw = localStorage.getItem(DISMISS_KEY);
    if (raw === 'forever') return true;
    const until = Number(raw || 0);
    return Number.isFinite(until) && until > Date.now();
  } catch (_) {
    return false;
  }
}

export function dismissInstallBanner() {
  try {
    localStorage.setItem(DISMISS_KEY, 'forever');
  } catch (_) {}
  notifyListeners();
}

export function hasNativePrompt() {
  return Boolean(deferredPrompt);
}

export function canOfferInstall() {
  return !isStandalone();
}

export function shouldShowInstallBanner() {
  return !isStandalone() && !isBannerDismissed();
}

export function shouldShowLoginInstallBtn() {
  return !isStandalone() && !isBannerDismissed();
}

export function initInstallPrompt(onChange) {
  if (typeof onChange === 'function') listeners.add(onChange);
  if (initialized || typeof window === 'undefined') return;
  initialized = true;

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e;
    notifyListeners();
  });

  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    notifyListeners();
  });
}

function resolveBestShareUrl() {
  try {
    const cfg = getConfig();
    const apiUrl = String(cfg.apiUrl || '').trim();
    if (apiUrl && /^https:\/\/(script\.google\.com|[a-z0-9.-]+\.workers\.dev)(?:\/|$)/i.test(apiUrl)) {
      const profile = getProfile();
      const loginAlias = profile.loginHandle || profile.userId || cfg.userId || '';
      const userParam = isCloudflareBackendUrl(apiUrl) && loginAlias ? `&u=${encodeURIComponent(loginAlias)}` : '';
      return `${window.location.origin}${window.location.pathname}#url=${encodeURIComponent(apiUrl)}${userParam}`;
    }
  } catch (_) {}
  return window.location.href;
}

function buildGuideHtml(usted) {
  if (isInAppBrowser()) {
    const browserName = isIos() ? 'Safari' : 'Chrome';
    return `
      <div class="form-stack">
        <div class="alert-box alert-amber">
          <strong>${tr('Abrí primero en ' + browserName, 'Apri prima in ' + browserName)}</strong><br>
          ${tr(
            usted
              ? `Está viendo la app dentro de WhatsApp u otra app interna. Para instalar el ícono en su pantalla de inicio, ábrala primero en <strong>${browserName}</strong>.`
              : `Estás viendo la app dentro de WhatsApp u otra app interna. Para instalar el ícono en tu pantalla de inicio, abrila primero en <strong>${browserName}</strong>.`,
            `Stai visualizzando l'app dentro WhatsApp o un'app interna. Per installare l'icona sulla schermata Home, aprila prima in <strong>${browserName}</strong>.`
          )}
        </div>
        <ol class="install-steps">
          <li>${tr(
            usted ? `Copie el enlace con el botón de abajo o toque el menú de opciones → <strong>Abrir en ${browserName}</strong>.` : `Copiá el enlace con el botón de abajo o tocá el menú de opciones → <strong>Abrir en ${browserName}</strong>.`,
            `Copia il link con il pulsante qui sotto o tocca il menu opzioni → <strong>Apri in ${browserName}</strong>.`
          )}</li>
          <li>${tr(
            isIos()
              ? 'Ya en Safari, tocá <strong>Compartir (□↑)</strong> → <strong>Agregar a pantalla de inicio</strong> (dejá activado <em>"Abrir como app web"</em>) y abrí siempre desde ese ícono.'
              : 'Ya en Chrome, tocá <strong>Instalar App</strong> (o menú <strong>⋮ → Instalar aplicación</strong>).',
            isIos()
              ? 'Una volta in Safari, tocca <strong>Condividi (□↑)</strong> → <strong>Aggiungi alla schermata Home</strong> (lascia attivo <em>"Apri come app web"</em>) e apri sempre da quell\'icona.'
              : 'Una volta in Chrome, tocca <strong>Installa App</strong> (o menu <strong>⋮ → Installa app</strong>).'
          )}</li>
        </ol>
        <button type="button" id="inst-copy-url" class="btn btn-outline">${tr('Copiar enlace de la App', 'Copia link dell\'App')}</button>
        <button type="button" id="inst-already-installed" class="btn btn-outline">${tr(usted ? 'Ya la tengo instalada (ocultar aviso)' : 'Ya la tengo instalada (no volver a mostrar)', 'Già installata (non mostrare più)')}</button>
        <button type="button" id="inst-guide-ok" class="btn btn-primary">${tr('Entendido', 'Capito')}</button>
      </div>
    `;
  }

  if (isIos()) {
    return `
      <div class="form-stack">
        <p class="hint" style="margin:0;">${tr(
          usted
            ? 'En iPhone / iPad, Apple instala las Apps web en 3 toques desde Safari:'
            : 'En iPhone / iPad, Apple instala las Apps web en 3 toques desde Safari:',
          'Su iPhone / iPad, Apple installa le Web App in 3 tocchi da Safari:'
        )}</p>
        <ol class="install-steps">
          <li>${tr(
            usted ? 'Toque el botón <strong>Compartir (□↑)</strong> en la barra inferior de Safari.' : 'Tocá el botón <strong>Compartir (□↑)</strong> en la barra inferior de Safari.',
            'Tocca il pulsante <strong>Condividi (□↑)</strong> nella barra inferiore di Safari.'
          )}</li>
          <li>${tr(
            usted ? 'Deslice hacia abajo, elija <strong>Agregar a pantalla de inicio</strong>, deje activado <strong>"Abrir como app web"</strong> y toque <strong>Agregar</strong>.' : 'Deslizá hacia abajo, elegí <strong>Agregar a pantalla de inicio</strong>, dejá activado <strong>"Abrir como app web"</strong> y tocá <strong>Agregar</strong>.',
            'Scorri verso il basso, scegli <strong>Aggiungi alla schermata Home</strong>, lascia attivo <strong>"Apri come app web"</strong> e tocca <strong>Aggiungi</strong>.'
          )}</li>
          <li>${tr(
            usted ? 'Abra siempre el ícono nuevo <strong>CHS Dojang</strong> (no desde WhatsApp) e ingrese por única vez con su Usuario ID y PIN.' : 'Abrí siempre el ícono nuevo <strong>CHS Dojang</strong> (no desde WhatsApp) e ingresá por única vez con tu Usuario ID y PIN.',
            'Apri sempre la nuova icona <strong>CHS Dojang</strong> (non da WhatsApp) e accedi una sola volta con il tuo ID e PIN.'
          )}</li>
        </ol>
        <button type="button" id="inst-already-installed" class="btn btn-outline">${tr(usted ? 'Ya la tengo instalada (ocultar aviso)' : 'Ya la tengo instalada (no volver a mostrar)', 'Già installata (non mostrare più)')}</button>
        <button type="button" id="inst-guide-ok" class="btn btn-primary">${tr('Entendido', 'Capito')}</button>
      </div>
    `;
  }

  if (isAndroid()) {
    return `
      <div class="form-stack">
        <p class="hint" style="margin:0;">${tr(
          usted ? 'Si no apareció la ventana automática, siga estos 2 pasos en Chrome:' : 'Si no apareció la ventana automática, seguí estos 2 pasos en Chrome:',
          'Se non è apparso il popup automatico, segui questi 2 passaggi su Chrome:'
        )}</p>
        <ol class="install-steps">
          <li>${tr(
            usted ? 'Toque el menú <strong>⋮</strong> arriba a la derecha en Chrome.' : 'Tocá el menú <strong>⋮</strong> arriba a la derecha en Chrome.',
            'Tocca il menu <strong>⋮</strong> in alto a destra su Chrome.'
          )}</li>
          <li>${tr(
            usted ? 'Elija <strong>Instalar aplicación</strong> (o <em>Agregar a pantalla principal</em>) y confirme.' : 'Elegí <strong>Instalar aplicación</strong> (o <em>Agregar a pantalla principal</em>) y confirmá.',
            'Scegli <strong>Installa app</strong> (o <em>Aggiungi a schermata Home</em>) e conferma.'
          )}</li>
        </ol>
        <button type="button" id="inst-guide-ok" class="btn btn-primary">${tr('Entendido', 'Capito')}</button>
      </div>
    `;
  }

  return `
    <div class="form-stack">
      <p class="hint" style="margin:0;">${tr(
        usted ? 'Para instalar CHS Instructor en su computadora:' : 'Para instalar CHS Instructor en tu computadora:',
        'Per installare CHS Instructor sul tuo computer:'
      )}</p>
      <ol class="install-steps">
        <li>${tr(
          usted ? 'Haga clic en el ícono de instalar en la barra de direcciones (arriba a la derecha) o en el menú <strong>⋮</strong>.' : 'Hacé clic en el ícono de instalar en la barra de direcciones (arriba a la derecha) o en el menú <strong>⋮</strong>.',
          'Fai clic sull\'icona di installazione nella barra degli indirizzi (in alto a destra) o nel menu <strong>⋮</strong>.'
        )}</li>
        <li>${tr(
          usted ? 'Seleccione <strong>Instalar CHS Instructor</strong> para abrirla como app independiente.' : 'Seleccioná <strong>Instalar CHS Instructor</strong> para abrirla como app independiente.',
          'Seleziona <strong>Installa CHS Instructor</strong> per aprirla come app autonoma.'
        )}</li>
      </ol>
      <button type="button" id="inst-guide-ok" class="btn btn-primary">${tr('Entendido', 'Capito')}</button>
    </div>
  `;
}

export async function triggerInstallApp({ openModal, closeModal, toast, usted = false }) {
  if (deferredPrompt) {
    try {
      deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      deferredPrompt = null;
      notifyListeners();
      if (choice?.outcome === 'accepted') {
        toast?.(tr('¡App CHS instalada en tu pantalla de inicio!', 'App CHS installata nella schermata Home!'), 'ok');
      }
      return;
    } catch (_) {
      deferredPrompt = null;
      notifyListeners();
    }
  }

  if (typeof openModal !== 'function') return;
  openModal(tr('Instalar App CHS', 'Installa App CHS'), buildGuideHtml(usted), (modalEl) => {
    modalEl.querySelector('#inst-copy-url')?.addEventListener('click', async () => {
      const shareUrl = resolveBestShareUrl();
      try {
        if (navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(shareUrl);
        } else {
          const ta = document.createElement('textarea');
          ta.value = shareUrl;
          ta.setAttribute('readonly', '');
          ta.style.position = 'fixed';
          ta.style.opacity = '0';
          document.body.appendChild(ta);
          ta.select();
          document.execCommand('copy');
          ta.remove();
        }
        toast?.(tr('Enlace copiado. Abrilo en Chrome o Safari.', 'Link copiato. Aprilo in Chrome o Safari.'), 'ok');
      } catch (_) {
        toast?.(tr('No se pudo copiar automáticamente.', 'Impossibile copiare automaticamente.'), 'warn');
      }
    });
    modalEl.querySelector('#inst-already-installed')?.addEventListener('click', () => {
      dismissInstallBanner();
      closeModal?.();
      toast?.(tr('Aviso de instalación ocultado.', 'Avviso di installazione nascosto.'), 'ok');
    });
    modalEl.querySelector('#inst-guide-ok')?.addEventListener('click', () => {
      closeModal?.();
    });
  });
}
