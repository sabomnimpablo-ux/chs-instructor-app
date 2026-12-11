import { callApi, isOfflineEffective, onAuthExpired, testLiveConnection } from './api.js';
import { applyShellTranslations, getTabTitle, isIt, tr } from './i18n.js';
import {
  canOfferInstall,
  dismissInstallBanner,
  hasNativePrompt,
  initInstallPrompt,
  shouldShowInstallBanner,
  triggerInstallApp
} from './installPrompt.js';
import { getProfile, isCloudflareBackendUrl, isFeatureEnabled, isUsted } from './profile.js';
import {
  clearSession,
  getConfig,
  getOfflineQueue,
  getSession,
  setConfig,
  setSession
} from './storage.js';
import { resetDemoDb } from './mockData.js';
import {
  flushQueue,
  getPendingCount,
  initOfflineSyncListener,
  subscribeQueueChange
} from './offlineQueue.js';
import { playCash, playError, playSuccess, playTap, unlockAudio } from './sound.js';
import { renderAsistenciaView } from './views/asistencia.js';
import { renderCajaView } from './views/caja.js';
import { renderInfoView } from './views/info.js';
import { renderExamenView } from './views/examen.js';
import { renderStockView } from './views/stock.js';
import { renderIaView } from './views/ia.js';
import { renderMendozaView } from './views/mendoza.js';
import { renderVolanteoView } from './views/volanteo.js';
import { renderMasView } from './views/mas.js';
import { renderEnlacesView, renderReportesView } from './views/herramientas.js';
import { openHoyModal } from './views/hoy.js';
import { openDojangProfileModal } from './dojangProfileModal.js';

const PWA_VERSION = 'v27';
const BACKEND_VERSION = 'gas_bot v8.22 / Red CHS D1 v1.11.0';

let currentTab = 'asistencia';
let currentViewController = null;
let navEpoch = 0;

const loginScreen = document.getElementById('login-screen');
const appShell = document.getElementById('app-shell');
const viewContainer = document.getElementById('view-container');
const topbarTitle = document.getElementById('topbar-title');
const topbarSubtitle = document.getElementById('topbar-subtitle');
const statusPill = document.getElementById('status-pill');
const statusText = document.getElementById('status-text');
const queueBadge = document.getElementById('queue-badge');
const themeToggleBtn = document.getElementById('theme-toggle-btn');
const soundToggleBtn = document.getElementById('sound-toggle-btn');
const modalRoot = document.getElementById('modal-root');
const toastRoot = document.getElementById('toast-root');

const SVG_SUN = '<svg class="topbar-svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/></svg>';
const SVG_MOON = '<svg class="topbar-svg" viewBox="0 0 24 24"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>';
const SVG_VOL_ON = '<svg class="topbar-svg" viewBox="0 0 24 24"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>';
const SVG_VOL_OFF = '<svg class="topbar-svg" viewBox="0 0 24 24"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>';

function applyTheme() {
  const cfg = getConfig();
  const isDark = cfg.theme === 'dark';
  document.documentElement.setAttribute('data-theme', isDark ? 'dark' : 'light');
  if (themeToggleBtn) {
    themeToggleBtn.innerHTML = isDark ? SVG_SUN : SVG_MOON;
    themeToggleBtn.title = isDark
      ? tr('Cambiar a Modo Claro Editorial', 'Passa a Tema Chiaro')
      : tr('Cambiar a Modo Oscuro Editorial', 'Passa a Tema Scuro');
  }
}

function updateSoundButton() {
  if (!soundToggleBtn) return;
  const cfg = getConfig();
  soundToggleBtn.classList.toggle('is-muted', !cfg.soundEnabled);
  soundToggleBtn.innerHTML = cfg.soundEnabled ? SVG_VOL_ON : SVG_VOL_OFF;
  soundToggleBtn.title = cfg.soundEnabled
    ? tr('Sonidos activados (tocar para silenciar)', 'Suoni attivi (tocca per silenziare)')
    : tr('Sonidos silenciados', 'Suoni disattivati');
}

function toast(msg, type = 'ok') {
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = msg;
  toastRoot.appendChild(el);
  setTimeout(() => {
    el.remove();
  }, 2200);
}

function closeModal() {
  modalRoot.classList.add('hidden');
  modalRoot.innerHTML = '';
}

function openModal(title, bodyHtml, onMount) {
  modalRoot.innerHTML = `
    <div class="modal-sheet">
      <div class="modal-header">
        <h3>${title}</h3>
        <button type="button" class="modal-close" aria-label="Cerrar">✕</button>
      </div>
      <div class="modal-body">${bodyHtml}</div>
    </div>
  `;
  modalRoot.classList.remove('hidden');

  modalRoot.querySelector('.modal-close')?.addEventListener('click', () => {
    playTap();
    closeModal();
  });
  modalRoot.onclick = (e) => {
    if (e.target === modalRoot) closeModal();
  };

  if (onMount) {
    onMount(modalRoot.querySelector('.modal-sheet'));
  }
}

function updateStatusBar() {
  const cfg = getConfig();
  const offline = isOfflineEffective();
  const pending = getPendingCount();

  statusPill.classList.remove('is-demo', 'is-offline');
  if (offline) {
    statusPill.classList.add('is-offline');
    statusText.textContent = cfg.simulateOffline ? tr('Offline (Sim)', 'Offline (Sim)') : tr('Sin señal', 'Offline');
  } else if (cfg.mode === 'demo') {
    statusPill.classList.add('is-demo');
    statusText.textContent = 'Demo';
  } else {
    statusText.textContent = tr('En Vivo', 'Live');
  }

  if (pending > 0) {
    queueBadge.textContent = String(pending);
    queueBadge.classList.remove('hidden');
  } else {
    queueBadge.classList.add('hidden');
  }
}

async function switchToDemoMode() {
  setConfig({ mode: 'demo' });
  const res = await callApi('PWA_LOGIN', { pin: '1234' }, { allowWhenSimulatedOffline: true });
  setSession({ token: res.data.token, expiresAt: res.data.expiresAt });
  updateStatusBar();
  await switchTab(currentTab);
}

async function switchTab(tab) {
  const epoch = ++navEpoch;
  currentViewController?.destroy?.();
  currentViewController = null;
  currentTab = tab;
  const tabTitle = getTabTitle(tab);
  topbarTitle.textContent = tabTitle;

  const masChildren = new Set(['mas', 'volanteo', 'examen', 'stock', 'mendoza', 'enlaces', 'reportes']);
  const navHighlight = masChildren.has(tab) ? 'mas' : tab;
  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.classList.toggle('active', btn.getAttribute('data-tab') === navHighlight);
  });

  viewContainer.classList.remove('view-fade');
  void viewContainer.offsetWidth;
  viewContainer.classList.add('view-fade');

  const ctx = {
    openModal,
    closeModal,
    toast,
    switchToDemoMode,
    openSettings: openSettingsModal,
    openHoy: () =>
      openHoyModal({
        openModal,
        closeModal,
        toast,
        navigateTo: (t) => switchTab(t)
      }),
    navigateTo: (t) => switchTab(t),
    isActive: () => epoch === navEpoch,
    setSubtitle: (txt) => {
      if (epoch === navEpoch) topbarSubtitle.textContent = txt;
    }
  };

  let targetEl = viewContainer;
  const profileNow = getProfile();
  const sub = profileNow.subscription;
  const needsSubBanner =
    isFeatureEnabled('showSubscription') &&
    sub &&
    (sub.status === 'suspended' || sub.status === 'grace' || (sub.status === 'trial' && sub.daysLeft !== null && sub.daysLeft <= 5));

  const subBannerHtml = needsSubBanner
    ? `<div class="alert-box ${sub.status === 'suspended' ? 'alert-red' : 'alert-amber'}" style="margin-bottom:10px;display:flex;justify-content:space-between;align-items:center;gap:8px;">
         <span>${
           sub.status === 'suspended'
             ? 'Suscripción vencida (solo lectura).'
             : sub.status === 'grace'
               ? 'Suscripción en período de gracia.'
               : `Prueba gratis: quedan ${sub.daysLeft} días.`
         }</span>
         <button type="button" id="top-sub-btn" class="btn btn-outline btn-sm">Mi Suscripción</button>
       </div>`
    : '';

  if (tab === 'volanteo' || tab === 'examen' || tab === 'stock' || tab === 'mendoza' || tab === 'enlaces' || tab === 'reportes') {
    viewContainer.innerHTML = `
      ${subBannerHtml}
      <div class="subview-backbar">
        <button type="button" id="subview-back-btn" class="btn btn-outline btn-sm">${tr('← Más', '← Altro')}</button>
        <span class="hint" style="font-weight:700;">${tabTitle}</span>
      </div>
      <div id="subview-body"></div>
    `;
    viewContainer.querySelector('#subview-back-btn')?.addEventListener('click', () => {
      playTap();
      switchTab('mas');
    });
    targetEl = viewContainer.querySelector('#subview-body');
  } else if (subBannerHtml) {
    viewContainer.innerHTML = `${subBannerHtml}<div id="main-sub-body"></div>`;
    targetEl = viewContainer.querySelector('#main-sub-body');
  }

  viewContainer.querySelector('#top-sub-btn')?.addEventListener('click', () => {
    playTap();
    openSubscriptionModal();
  });

  let controller = null;
  if (tab === 'asistencia') {
    controller = await renderAsistenciaView(targetEl, ctx);
  } else if (tab === 'caja') {
    controller = await renderCajaView(targetEl, ctx);
  } else if (tab === 'info') {
    controller = await renderInfoView(targetEl, ctx);
  } else if (tab === 'ia') {
    controller = await renderIaView(targetEl, ctx);
  } else if (tab === 'mas') {
    controller = await renderMasView(targetEl, ctx);
  } else if (tab === 'volanteo') {
    controller = await renderVolanteoView(targetEl, ctx);
  } else if (tab === 'mendoza') {
    controller = await renderMendozaView(targetEl, ctx);
  } else if (tab === 'examen') {
    controller = await renderExamenView(targetEl, ctx);
  } else if (tab === 'enlaces') {
    controller = await renderEnlacesView(targetEl, ctx);
  } else if (tab === 'reportes') {
    controller = await renderReportesView(targetEl, ctx);
  } else {
    controller = await renderStockView(targetEl, ctx);
  }

  if (epoch !== navEpoch) {
    controller?.destroy?.();
    return;
  }
  currentViewController = controller;
}

function showLogin() {
  appShell.classList.add('hidden');
  loginScreen.classList.remove('hidden');

  const cfg = getConfig();
  const demoBtn = document.getElementById('login-mode-demo');
  const liveBtn = document.getElementById('login-mode-live');
  const urlGroup = document.getElementById('live-url-group');
  const urlInput = document.getElementById('login-api-url');
  const userGroup = document.getElementById('login-user-group');
  const userInput = document.getElementById('login-user-id');
  const testUrlBtn = document.getElementById('login-test-url');
  const urlStatus = document.getElementById('login-url-status');
  const pinHint = document.getElementById('login-pin-hint');
  const quickDemoBtn = document.getElementById('quick-demo-btn');

  urlInput.value = cfg.apiUrl || '';
  if (userInput) userInput.value = cfg.userId || '';

  function syncUserFieldVisibility(mode, urlVal) {
    if (!userGroup) return;
    const showUser = mode === 'live' && isCloudflareBackendUrl(urlVal);
    userGroup.classList.toggle('hidden', !showUser);
  }

  function syncModeUi(mode) {
    const langHint = isCloudflareBackendUrl(urlInput.value) && getConfig().language === 'auto' ? 'es' : null;
    applyShellTranslations(langHint);
    demoBtn.classList.toggle('active', mode === 'demo');
    liveBtn.classList.toggle('active', mode === 'live');
    urlGroup.classList.toggle('hidden', mode !== 'live');
    syncUserFieldVisibility(mode, urlInput.value);
    if (testUrlBtn) testUrlBtn.textContent = tr('Probar', 'Testa', langHint);
    if (urlStatus) {
      urlStatus.textContent = isCloudflareBackendUrl(urlInput.value)
        ? tr('Servidor Red CHS listo. Ingresá tu Usuario y PIN.', 'Server Red CHS pronto. Inserisci ID e PIN.', langHint)
        : tr(
            'Pegá tu URL /exec de Arezzo o la URL de Red CHS (Workers).',
            'Incolla il tuo URL /exec di Arezzo o quello di Red CHS (Workers).',
            langHint
          );
    }
    pinHint.innerHTML =
      mode === 'demo'
        ? tr('En Modo Demo el PIN es <strong>1234</strong>.', 'In Modalità Demo il PIN è <strong>1234</strong>.', langHint)
        : isCloudflareBackendUrl(urlInput.value)
          ? tr('Ingresá tu Usuario ID y tu PIN de Red CHS.', 'Inserisci il tuo ID utente e il tuo PIN Red CHS.', langHint)
          : tr(
              'Ingresá el PIN configurado en <code>PWA_PIN</code> o <code>PERSONAL_PIN</code>.',
              'Inserisci il PIN configurato in <code>PWA_PIN</code> o <code>PERSONAL_PIN</code>.',
              langHint
            );
  }

  syncModeUi(cfg.mode);

  urlInput.oninput = () => {
    syncModeUi(getConfig().mode);
  };

  demoBtn.onclick = () => {
    playTap();
    setConfig({ mode: 'demo' });
    syncModeUi('demo');
  };
  liveBtn.onclick = () => {
    playTap();
    setConfig({ mode: 'live' });
    syncModeUi('live');
  };

  if (testUrlBtn) {
    testUrlBtn.onclick = async () => {
      playTap();
      const candidate = urlInput.value.trim();
      const langHint = isCloudflareBackendUrl(candidate) && getConfig().language === 'auto' ? 'es' : null;
      testUrlBtn.disabled = true;
      testUrlBtn.textContent = '...';
      const res = await testLiveConnection(candidate);
      testUrlBtn.disabled = false;
      testUrlBtn.textContent = tr('Probar', 'Testa', langHint);
      urlStatus.textContent = res.message;
      urlStatus.style.color = res.ok ? 'var(--green)' : 'var(--red)';
      if (res.ok) {
        setConfig({ apiUrl: candidate, mode: 'live' });
        syncModeUi('live');
        playSuccess();
        toast(res.message, 'ok');
      } else {
        playError();
        toast(res.message, 'err');
      }
    };
  }

  async function doLogin(pinValue) {
    unlockAudio();
    const latestCfg = getConfig();
    const userIdVal = (userInput?.value || '').trim().toLowerCase();
    if (latestCfg.mode === 'live') {
      const apiUrl = urlInput.value.trim();
      if (!apiUrl) {
        playError();
        toast(tr('Pegá la URL /exec o de Red CHS Workers.', 'Incolla l\'URL /exec o Red CHS Workers.'), 'warn');
        return;
      }
      setConfig({ apiUrl, userId: userIdVal });
    }

    try {
      const res = await callApi(
        'PWA_LOGIN',
        { pin: pinValue, ...(userIdVal ? { userId: userIdVal } : {}) },
        { allowWhenSimulatedOffline: true }
      );
      setSession({
        token: res.data.token,
        expiresAt: res.data.expiresAt,
        profile: res.data.profile || null
      });
      playSuccess();
      showApp();
    } catch (err) {
      playError();
      toast(err.message || tr('PIN inválido', 'PIN non valido'), 'err');
    }
  }

  document.getElementById('login-form').onsubmit = async (e) => {
    e.preventDefault();
    const pin = document.getElementById('login-pin').value.trim();
    await doLogin(pin);
  };

  quickDemoBtn.onclick = async () => {
    setConfig({ mode: 'demo' });
    syncModeUi('demo');
    await doLogin('1234');
  };
  syncInstallUi();
}

function syncInstallUi() {
  const loginBtn = document.getElementById('login-install-btn');
  const banner = document.getElementById('install-banner');
  const bannerTxt = document.getElementById('install-banner-text');
  const bannerBtn = document.getElementById('install-banner-btn');
  const offer = canOfferInstall();
  const nativeReady = hasNativePrompt();

  if (loginBtn) {
    loginBtn.classList.toggle('hidden', !offer);
    loginBtn.textContent = nativeReady
      ? tr('Instalar App CHS (1 toque)', 'Installa App CHS (1 tocco)')
      : tr('Instalar App en este dispositivo', 'Installa App su questo dispositivo');
  }

  if (banner) {
    banner.classList.toggle('hidden', !shouldShowInstallBanner());
    if (bannerTxt) {
      bannerTxt.textContent = isIt()
        ? "Installa l'App CHS nella schermata Home"
        : isUsted()
          ? 'Instale la App CHS en su pantalla de inicio'
          : 'Instalá la App CHS en tu pantalla de inicio';
    }
    if (bannerBtn) {
      bannerBtn.textContent = tr('Instalar', 'Installa');
    }
  }
}

function showApp() {
  loginScreen.classList.add('hidden');
  appShell.classList.remove('hidden');
  applyShellTranslations();
  applyTheme();
  syncInstallUi();
  const profile = getProfile();
  const sideTitle = document.querySelector('.sidebar-brand strong');
  const sideSub = document.querySelector('.sidebar-brand small');
  if (sideTitle) sideTitle.textContent = profile.displayName || 'CHS Instructor';
  if (sideSub) sideSub.textContent = `${profile.danRank ? `${profile.danRank}° Dan · ` : ''}ITFU · ${profile.currency || 'EUR'}`;
  updateStatusBar();
  updateSoundButton();
  switchTab(currentTab);
}

function openSubscriptionModal() {
  const profile = getProfile();
  const sub = profile.subscription || { status: 'trial', label: tr('Prueba gratis', 'Prova gratuita'), paidUntil: '', daysLeft: 30 };
  const sup = sub.superiorBilling || {};
  const badgeCls =
    sub.status === 'suspended' ? 'badge-red' : sub.status === 'grace' ? 'badge-amber' : sub.status === 'active' ? 'badge-green' : 'badge-blue';
  const waMsg = `¡Hola${sup.name ? ` ${sup.name}` : ''}! Te envío el comprobante para renovar la suscripción de mi App CHS (${profile.loginHandle || profile.userId} · ${profile.displayName}).`;
  const digits = String(sup.phone || '').replace(/\D+/g, '');
  const waUrl = digits ? `https://wa.me/${digits}?text=${encodeURIComponent(waMsg)}` : `https://wa.me/?text=${encodeURIComponent(waMsg)}`;

  const html = `
    <div class="form-stack">
      <div class="kv-grid">
        <div class="kv-item"><small>${tr('Estado', 'Stato')}</small><span class="badge ${badgeCls}">${sub.label || tr('Prueba', 'Prova')}</span></div>
        <div class="kv-item"><small>${tr('Válido hasta', 'Valido fino al')}</small><strong>${sub.paidUntil || tr('30 días prueba', '30 giorni prova')}</strong></div>
      </div>
      <div class="alert-box alert-blue">
        <strong>${tr('Cómo renovar tu suscripción:', 'Come rinnovare l\'abbonamento:')}</strong><br>
        ${sup.instructions ? sup.instructions.replace(/</g, '&lt;').replace(/>/g, '&gt;') : tr('Consultá el Alias / link de pago directamente con tu Sabonim director de línea.', 'Richiedi i dati di pagamento al tuo Sabonim direttore di linea.')}
      </div>
      <a href="${waUrl}" target="_blank" rel="noopener" class="btn btn-success" style="width:100%;">${tr('Avisar pago por WhatsApp', 'Invia ricevuta su WhatsApp')}</a>
    </div>
  `;
  openModal(tr('Mi Suscripción CHS', 'Il Mio Abbonamento CHS'), html);
}

function openSettingsModal() {
  const cfg = getConfig();
  const queue = getOfflineQueue();
  const isWorkers = isCloudflareBackendUrl(cfg.apiUrl);

  const html = `
    <div class="form-stack">
      <div class="grid-2">
        <div class="field">
          <label for="cfg-mode">${tr('Modo', 'Modalità')}</label>
          <select id="cfg-mode">
            <option value="live" ${cfg.mode === 'live' ? 'selected' : ''}>${isWorkers ? tr('En Vivo (Red CHS)', 'Live (Red CHS)') : tr('En Vivo (GAS)', 'Live (GAS)')}</option>
            <option value="demo" ${cfg.mode === 'demo' ? 'selected' : ''}>${tr('Demo (Ficticio)', 'Demo (Simulato)')}</option>
          </select>
        </div>
        <div class="field">
          <label for="cfg-theme">${tr('Estética / Tema', 'Tema')}</label>
          <select id="cfg-theme">
            <option value="light" ${cfg.theme !== 'dark' ? 'selected' : ''}>${tr('Claro minimalista', 'Chiaro minimalista')}</option>
            <option value="dark" ${cfg.theme === 'dark' ? 'selected' : ''}>${tr('Oscuro minimalista', 'Scuro minimalista')}</option>
          </select>
        </div>
      </div>

      <div class="field">
        <label for="cfg-lang">${tr('Idioma de la App', 'Lingua App')}</label>
        <select id="cfg-lang">
          <option value="auto" ${cfg.language === 'auto' || !cfg.language ? 'selected' : ''}>${tr('Automático (según perfil)', 'Automatico (in base al profilo)')}</option>
          <option value="it" ${cfg.language === 'it' ? 'selected' : ''}>Italiano</option>
          <option value="es" ${cfg.language === 'es' ? 'selected' : ''}>Español</option>
        </select>
      </div>

      <div class="field">
        <label for="cfg-url">${isWorkers ? tr('URL Servidor Red CHS', 'URL Server Red CHS') : tr('URL WebApp (/exec)', 'URL WebApp (/exec)')}</label>
        <div style="display:flex;gap:6px;align-items:center;">
          <input id="cfg-url" type="url" value="${cfg.apiUrl || ''}" placeholder="${isWorkers ? 'https://chs-red-api.chs-red-api.workers.dev' : 'https://script.google.com/macros/s/.../exec'}" style="flex:1;">
          <button type="button" id="cfg-test-url" class="btn btn-outline btn-sm">${tr('Probar', 'Testa')}</button>
        </div>
      </div>

      <div class="grid-2">
        <label style="display:flex;align-items:center;gap:8px;font-weight:600;font-size:0.86rem;">
          <input id="cfg-sound" type="checkbox" ${cfg.soundEnabled ? 'checked' : ''}>
          ${tr('Sonidos táctiles', 'Suoni tattili')}
        </label>
        <label style="display:flex;align-items:center;gap:8px;font-weight:600;font-size:0.86rem;">
          <input id="cfg-haptics" type="checkbox" ${cfg.hapticsEnabled ? 'checked' : ''}>
          ${tr('Vibración háptica', 'Vibrazione aptica')}
        </label>
      </div>

      <label style="display:flex;align-items:center;gap:8px;font-weight:600;font-size:0.88rem;">
        <input id="cfg-sim-offline" type="checkbox" ${cfg.simulateOffline ? 'checked' : ''}>
        ${tr('Simular sin señal (probar cola offline)', 'Simula offline (testa coda)')}
      </label>

      <button type="button" id="cfg-save-btn" class="btn btn-primary">${tr('Guardar Ajustes', 'Salva Impostazioni')}</button>

      <div class="kv-item">
        <small>${tr('Operaciones en cola offline', 'Operazioni in coda offline')} (${queue.length})</small>
        <strong>${queue.length ? queue.map((q) => q.label).join(', ') : tr('Ninguna pendiente', 'Nessuna in attesa')}</strong>
      </div>

      <button type="button" id="cfg-sync-btn" class="btn btn-outline">${tr('Sincronizar Cola Ahora', 'Sincronizza Coda Ora')} (${queue.length})</button>
      <button type="button" id="cfg-copy-link" class="btn btn-outline">${tr('Copiar enlace rápido móvil (#url=)', 'Copia link rapido mobile (#url=)')}</button>
      ${
        canOfferInstall()
          ? `<button type="button" id="cfg-install-app" class="btn btn-outline">${tr('Instalar App en este dispositivo', 'Installa App su questo dispositivo')}</button>`
          : ''
      }
      ${
        isFeatureEnabled('canEditDojangProfile')
          ? `<button type="button" id="cfg-dojang-profile" class="btn btn-outline">${tr('Mi Perfil y Dojangs', 'Il Mio Profilo e Dojang')}</button>`
          : ''
      }
      ${
        isFeatureEnabled('canChangePin')
          ? `<button type="button" id="cfg-change-pin" class="btn btn-outline">${tr('Cambiar mi PIN', 'Cambia PIN')}</button>`
          : ''
      }
      ${
        isFeatureEnabled('showSubscription')
          ? `<button type="button" id="cfg-subscription" class="btn btn-outline">${tr('Mi Suscripción', 'Il Mio Abbonamento')}</button>`
          : ''
      }
      ${
        isFeatureEnabled('canChangeHandle')
          ? `<button type="button" id="cfg-change-handle" class="btn btn-outline">${tr('Cambiar Usuario y Enlace', 'Cambia Utente e Link')}</button>`
          : ''
      }
      ${
        cfg.mode === 'demo'
          ? `<button type="button" id="cfg-reset-demo" class="btn btn-outline">${tr('Reiniciar Datos Demo', 'Ripristina Dati Demo')}</button>`
          : ''
      }
      <button type="button" id="cfg-logout-btn" class="btn btn-danger">${tr('Cerrar Sesión', 'Esci')}</button>
      <small class="hint" style="text-align:center;display:block;margin-top:4px;">CHS Instructor PWA ${PWA_VERSION} · ${BACKEND_VERSION}</small>
    </div>
  `;

  openModal(tr('Ajustes de la App', 'Impostazioni App'), html, (modalEl) => {
    modalEl.querySelector('#cfg-test-url')?.addEventListener('click', async () => {
      playTap();
      const candidate = modalEl.querySelector('#cfg-url').value.trim();
      const res = await testLiveConnection(candidate);
      if (res.ok) playSuccess();
      else playError();
      toast(res.message, res.ok ? 'ok' : 'err');
    });

    modalEl.querySelector('#cfg-save-btn').onclick = () => {
      const nextMode = modalEl.querySelector('#cfg-mode').value;
      const nextTheme = modalEl.querySelector('#cfg-theme').value;
      const nextLang = modalEl.querySelector('#cfg-lang')?.value || 'auto';
      const nextUrl = modalEl.querySelector('#cfg-url').value.trim();
      const simOffline = modalEl.querySelector('#cfg-sim-offline').checked;
      const soundEnabled = modalEl.querySelector('#cfg-sound').checked;
      const hapticsEnabled = modalEl.querySelector('#cfg-haptics').checked;
      const prevMode = getConfig().mode;
      const prevLang = getConfig().language || 'auto';

      setConfig({
        mode: nextMode,
        theme: nextTheme,
        language: nextLang,
        apiUrl: nextUrl,
        simulateOffline: simOffline,
        soundEnabled,
        hapticsEnabled
      });
      applyShellTranslations();
      applyTheme();
      updateSoundButton();
      updateStatusBar();
      closeModal();
      playSuccess();

      if (prevMode !== nextMode) {
        clearSession();
        toast(tr('Cambiaste de modo: ingresá el PIN correspondiente.', 'Modalità cambiata: inserisci il PIN corrispondente.'), 'warn');
        showLogin();
      } else {
        toast(tr('Ajustes guardados.', 'Impostazioni salvate.'), 'ok');
        if (prevLang !== nextLang) {
          switchTab(currentTab);
        }
      }
    };

    modalEl.querySelector('#cfg-sync-btn').onclick = async () => {
      if (isOfflineEffective()) {
        playError();
        toast(tr('Desactivá "Simular sin señal" o conectate para sincronizar.', 'Disattiva "Simula offline" o connettiti per sincronizzare.'), 'warn');
        return;
      }
      const res = await flushQueue();
      updateStatusBar();
      closeModal();
      if (res.processed > 0) playCash();
      else playTap();
      toast(
        res.processed > 0
          ? tr(`Sincronizadas ${res.processed} operaciones.`, `Sincronizzate ${res.processed} operazioni.`)
          : tr('No había operaciones pendientes.', 'Nessuna operazione in attesa.'),
        'ok'
      );
      if (currentViewController?.refresh) currentViewController.refresh();
    };

    modalEl.querySelector('#cfg-copy-link')?.addEventListener('click', async () => {
      const candidateUrl = (modalEl.querySelector('#cfg-url')?.value || getConfig().apiUrl || '').trim();
      if (!candidateUrl || !/^https:\/\/(script\.google\.com|[a-z0-9.-]+\.workers\.dev)(?:\/|$)/i.test(candidateUrl)) {
        playError();
        toast(tr('Primero pegá una URL válida (/exec o Workers).', 'Prima incolla un URL valido (/exec o Workers).'), 'warn');
        return;
      }
      const profile = getProfile();
      const loginAlias = profile.loginHandle || profile.userId;
      const userParam = isCloudflareBackendUrl(candidateUrl) && loginAlias ? `&u=${encodeURIComponent(loginAlias)}` : '';
      const quickLink = `${window.location.origin}${window.location.pathname}#url=${encodeURIComponent(candidateUrl)}${userParam}`;
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(quickLink);
        } else {
          const ta = document.createElement('textarea');
          ta.value = quickLink;
          ta.setAttribute('readonly', '');
          ta.style.position = 'fixed';
          ta.style.opacity = '0';
          document.body.appendChild(ta);
          ta.select();
          document.execCommand('copy');
          ta.remove();
        }
        playSuccess();
        toast(tr('Enlace privado copiado. Pegalo en tus Mensajes Guardados para abrir en el celular.', 'Link privato copiato. Incollalo nei tuoi Messaggi Salvati per aprirlo dal telefono.'), 'ok');
      } catch (_) {
        playError();
        toast(tr('No se pudo copiar al portapapeles en este navegador.', 'Impossibile copiare negli appunti.'), 'err');
      }
    });

    modalEl.querySelector('#cfg-install-app')?.addEventListener('click', () => {
      playTap();
      closeModal();
      triggerInstallApp({ openModal, closeModal, toast, usted: isUsted() });
    });

    modalEl.querySelector('#cfg-dojang-profile')?.addEventListener('click', () => {
      playTap();
      openDojangProfileModal(
        { openModal, closeModal, toast },
        () => {
          if (currentViewController?.refresh) currentViewController.refresh();
        }
      );
    });

    modalEl.querySelector('#cfg-change-pin')?.addEventListener('click', () => {
      playTap();
      const pinTitle = isUsted() ? 'Actualizar su PIN personal' : tr('Cambiar mi PIN', 'Cambia PIN');
      openModal(
        pinTitle,
        `
        <form id="change-pin-form" class="form-stack">
          <div class="field">
            <label for="cp-current">${tr('PIN actual', 'PIN attuale')}</label>
            <input id="cp-current" type="password" inputmode="numeric" required>
          </div>
          <div class="field">
            <label for="cp-new">${tr('Nuevo PIN (4 a 6 dígitos)', 'Nuovo PIN (4-6 cifre)')}</label>
            <input id="cp-new" type="password" inputmode="numeric" minlength="4" maxlength="6" required>
          </div>
          <button type="submit" class="btn btn-primary">${tr('Guardar Nuevo PIN', 'Salva Nuovo PIN')}</button>
        </form>
      `,
        (mEl) => {
          mEl.querySelector('#change-pin-form')?.addEventListener('submit', async (ev) => {
            ev.preventDefault();
            try {
              const res = await callApi('PWA_CHANGE_PIN', {
                currentPin: mEl.querySelector('#cp-current').value.trim(),
                newPin: mEl.querySelector('#cp-new').value.trim()
              });
              playSuccess();
              closeModal();
              toast(res?.data?.message || tr('PIN actualizado.', 'PIN aggiornato.'), 'ok');
            } catch (err) {
              playError();
              toast(err.message || tr('No se pudo cambiar el PIN.', 'Impossibile cambiare PIN.'), 'err');
            }
          });
        }
      );
    });

    modalEl.querySelector('#cfg-subscription')?.addEventListener('click', () => {
      playTap();
      openSubscriptionModal();
    });

    modalEl.querySelector('#cfg-change-handle')?.addEventListener('click', () => {
      playTap();
      const profile = getProfile();
      const curHandle = profile.loginHandle || profile.userId || '';
      const curSlug = profile.publicSlug || profile.userId || '';
      const sameInit = curHandle === curSlug;
      const title = isUsted() ? 'Actualizar su Usuario y Enlace' : tr('Cambiar Usuario y Enlace', 'Cambia Utente e Link');
      openModal(
        title,
        `
        <form id="change-handle-form" class="form-stack">
          <div class="alert-box alert-blue">
            ${tr('Los enlaces anteriores que ya compartiste con tus alumnos redirigen automáticamente al nuevo sin romperse.', 'I link precedenti già condivisi con gli allievi reindirizzano automaticamente al nuovo.')}
          </div>
          <div class="field">
            <label for="ch-login">${tr('Usuario de ingreso (minúsculas, sin espacios)', 'Utente di accesso (minuscolo, senza spazi)')}</label>
            <input id="ch-login" type="text" minlength="3" maxlength="30" value="${curHandle}" required>
          </div>
          <label class="confirm-check">
            <input id="ch-same-slug" type="checkbox" ${sameInit ? 'checked' : ''}>
            <span>${tr('Usar el mismo nombre para mi enlace público (<code>/f/...</code>)', 'Usa lo stesso nome per il link pubblico (<code>/f/...</code>)')}</span>
          </label>
          <div class="field ${sameInit ? 'hidden' : ''}" id="ch-slug-wrap">
            <label for="ch-slug">${tr('Enlace corto público (<code>/f/tu_enlace/...</code>)', 'Link breve pubblico (<code>/f/tuo_link/...</code>)')}</label>
            <input id="ch-slug" type="text" minlength="3" maxlength="30" value="${curSlug}">
          </div>
          <div class="field">
            <label for="ch-pin">${tr('PIN actual (para confirmar)', 'PIN attuale (per confermare)')}</label>
            <input id="ch-pin" type="password" inputmode="numeric" required>
          </div>
          <button type="submit" id="ch-submit-btn" class="btn btn-primary">${tr('Guardar Nuevo Usuario y Enlace', 'Salva Nuovo Utente e Link')}</button>
        </form>
      `,
        (mEl) => {
          const sameCb = mEl.querySelector('#ch-same-slug');
          const slugWrap = mEl.querySelector('#ch-slug-wrap');
          const loginIn = mEl.querySelector('#ch-login');
          const slugIn = mEl.querySelector('#ch-slug');
          sameCb?.addEventListener('change', () => {
            slugWrap?.classList.toggle('hidden', sameCb.checked);
            if (sameCb.checked && slugIn) slugIn.value = loginIn.value.trim().toLowerCase();
          });

          mEl.querySelector('#change-handle-form')?.addEventListener('submit', async (ev) => {
            ev.preventDefault();
            const btn = mEl.querySelector('#ch-submit-btn');
            if (btn) btn.disabled = true;
            try {
              const nextLogin = loginIn.value.trim().toLowerCase();
              const nextSlug = sameCb.checked ? nextLogin : slugIn.value.trim().toLowerCase();
              const res = await callApi('PWA_CHANGE_HANDLE', {
                newLoginHandle: nextLogin,
                newPublicSlug: nextSlug,
                currentPin: mEl.querySelector('#ch-pin').value.trim()
              });
              const curSess = getSession();
              if (curSess && res?.data?.profile) {
                setSession({ ...curSess, profile: res.data.profile });
              }
              setConfig({ userId: res?.data?.loginHandle || nextLogin });
              playSuccess();
              closeModal();
              toast(res?.data?.message || tr('Usuario y enlace actualizados.', 'Utente e link aggiornati.'), 'ok');
              if (currentViewController?.refresh) currentViewController.refresh();
            } catch (err) {
              playError();
              toast(err.message || tr('No se pudo actualizar.', 'Impossibile aggiornare.'), 'err');
            } finally {
              if (btn) btn.disabled = false;
            }
          });
        }
      );
    });

    modalEl.querySelector('#cfg-reset-demo')?.addEventListener('click', () => {
      resetDemoDb();
      clearSession();
      closeModal();
      playTap();
      toast(tr('Datos Demo reiniciados. Ingresá con PIN 1234.', 'Dati Demo ripristinati. Accedi con PIN 1234.'), 'ok');
      showLogin();
    });

    modalEl.querySelector('#cfg-logout-btn').onclick = async () => {
      playTap();
      try {
        await callApi('PWA_LOGOUT', {});
      } catch (_) {}
      clearSession();
      closeModal();
      showLogin();
    };
  });
}

function registerEvents() {
  document.addEventListener('pointerdown', unlockAudio, { once: true, passive: true });

  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tab = btn.getAttribute('data-tab');
      if (tab && tab !== currentTab) {
        playTap();
        switchTab(tab);
      }
    });
  });

  themeToggleBtn?.addEventListener('click', () => {
    const nextTheme = getConfig().theme === 'dark' ? 'light' : 'dark';
    setConfig({ theme: nextTheme });
    applyTheme();
    playTap();
  });

  soundToggleBtn?.addEventListener('click', () => {
    const next = !getConfig().soundEnabled;
    setConfig({ soundEnabled: next });
    updateSoundButton();
    if (next) playTap();
    toast(next ? tr('Sonidos activados', 'Suoni attivati') : tr('Sonidos silenciados', 'Suoni disattivati'), 'ok');
  });

  document.getElementById('refresh-btn').addEventListener('click', async () => {
    playTap();
    if (currentViewController?.refresh) {
      await currentViewController.refresh();
      playSuccess();
      toast(tr('Vista actualizada.', 'Vista aggiornata.'), 'ok');
    }
  });

  document.getElementById('hoy-btn')?.addEventListener('click', () => {
    playTap();
    openHoyModal({
      openModal,
      closeModal,
      toast,
      navigateTo: (t) => switchTab(t)
    });
  });

  document.getElementById('settings-btn').addEventListener('click', () => {
    playTap();
    openSettingsModal();
  });

  document.getElementById('login-install-btn')?.addEventListener('click', () => {
    playTap();
    triggerInstallApp({ openModal, closeModal, toast, usted: isUsted() });
  });

  document.getElementById('install-banner-btn')?.addEventListener('click', () => {
    playTap();
    triggerInstallApp({ openModal, closeModal, toast, usted: isUsted() });
  });

  document.getElementById('install-banner-close')?.addEventListener('click', () => {
    playTap();
    dismissInstallBanner();
    syncInstallUi();
  });

  statusPill.addEventListener('click', async () => {
    playTap();
    const pending = getPendingCount();
    if (pending > 0 && !isOfflineEffective()) {
      const res = await flushQueue();
      updateStatusBar();
      playCash();
      toast(tr(`Sincronizadas ${res.processed} operaciones.`, `Sincronizzate ${res.processed} operazioni.`), 'ok');
      if (currentViewController?.refresh) currentViewController.refresh();
    } else {
      openSettingsModal();
    }
  });

  subscribeQueueChange(() => updateStatusBar());
  initOfflineSyncListener((res) => {
    updateStatusBar();
    playSuccess();
    toast(tr(`Conexión recuperada: ${res.processed} envíos sincronizados.`, `Connessione ripristinata: ${res.processed} invii sincronizzati.`), 'ok');
    if (currentViewController?.refresh) currentViewController.refresh();
  });

  window.addEventListener('hashchange', () => {
    const prevUrl = getConfig().apiUrl;
    const prevUser = getConfig().userId;
    applyUrlBootstrapFromLocation();
    const nextCfg = getConfig();
    if (nextCfg.apiUrl !== prevUrl || nextCfg.userId !== prevUser) {
      showLogin();
    }
  });
  window.addEventListener('online', updateStatusBar);
  window.addEventListener('offline', updateStatusBar);

  onAuthExpired((msg) => {
    playError();
    toast(msg || tr('Sesión expirada.', 'Sessione scaduta.'), 'warn');
    showLogin();
  });
}

function registerServiceWorker() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker
      .register('./sw.js')
      .then((reg) => {
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') {
            reg.update().catch(() => {});
          }
        });
      })
      .catch(() => {});
  }
}

function applyUrlBootstrapFromLocation() {
  try {
    const hashParams = new URLSearchParams(String(window.location.hash || '').replace(/^#/, ''));
    const queryParams = new URLSearchParams(window.location.search || '');
    const rawUrl = hashParams.get('url') || queryParams.get('url');
    const rawUser = (hashParams.get('u') || queryParams.get('u') || '').trim().toLowerCase();
    if (rawUrl && /^https:\/\/(script\.google\.com|[a-z0-9.-]+\.workers\.dev)(?:\/|$)/i.test(rawUrl.trim())) {
      const prevCfg = getConfig();
      const nextUrl = rawUrl.trim();
      const changedTarget = prevCfg.apiUrl !== nextUrl || (rawUser && prevCfg.userId !== rawUser);
      setConfig({
        apiUrl: nextUrl,
        mode: 'live',
        ...(rawUser ? { userId: rawUser } : {})
      });
      if (changedTarget) clearSession();
      const cleanPath = window.location.pathname;
      window.history.replaceState({}, document.title, cleanPath);
    }
  } catch (_) {}
}

function bootstrap() {
  applyUrlBootstrapFromLocation();
  applyTheme();
  registerServiceWorker();
  registerEvents();
  initInstallPrompt(syncInstallUi);

  const session = getSession();
  const valid = session && session.token && new Date(session.expiresAt).getTime() > Date.now();
  if (valid) {
    showApp();
  } else {
    clearSession();
    showLogin();
  }
}

bootstrap();
