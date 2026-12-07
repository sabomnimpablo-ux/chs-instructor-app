import { callApi, isOfflineEffective, onAuthExpired, testLiveConnection } from './api.js';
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

const PWA_VERSION = 'v12';
const BACKEND_VERSION = 'gas_bot v8.16';

const TAB_TITLES = {
  asistencia: 'Asistencia',
  caja: 'Caja',
  info: 'Alumnos',
  ia: 'Asistente IA',
  mas: 'Más módulos',
  volanteo: 'Volanteo GPS',
  mendoza: 'Mendoza',
  examen: 'Exámenes',
  stock: 'Stock',
  enlaces: 'Enlaces y Tarjetas',
  reportes: 'Reportes'
};

let currentTab = 'asistencia';
let currentViewController = null;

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
    themeToggleBtn.title = isDark ? 'Cambiar a Modo Claro Editorial' : 'Cambiar a Modo Oscuro Editorial';
  }
}

function updateSoundButton() {
  if (!soundToggleBtn) return;
  const cfg = getConfig();
  soundToggleBtn.classList.toggle('is-muted', !cfg.soundEnabled);
  soundToggleBtn.innerHTML = cfg.soundEnabled ? SVG_VOL_ON : SVG_VOL_OFF;
  soundToggleBtn.title = cfg.soundEnabled ? 'Sonidos activados (tocar para silenciar)' : 'Sonidos silenciados';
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
    statusText.textContent = cfg.simulateOffline ? 'Offline (Sim)' : 'Sin señal';
  } else if (cfg.mode === 'demo') {
    statusPill.classList.add('is-demo');
    statusText.textContent = 'Demo';
  } else {
    statusText.textContent = 'En Vivo';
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
  currentViewController?.destroy?.();
  currentTab = tab;
  topbarTitle.textContent = TAB_TITLES[tab] || 'CHS';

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
    setSubtitle: (txt) => {
      topbarSubtitle.textContent = txt;
    }
  };

  let targetEl = viewContainer;
  if (tab === 'volanteo' || tab === 'examen' || tab === 'stock' || tab === 'mendoza' || tab === 'enlaces' || tab === 'reportes') {
    viewContainer.innerHTML = `
      <div class="subview-backbar">
        <button type="button" id="subview-back-btn" class="btn btn-outline btn-sm">← Más</button>
        <span class="hint" style="font-weight:700;">${TAB_TITLES[tab] || ''}</span>
      </div>
      <div id="subview-body"></div>
    `;
    viewContainer.querySelector('#subview-back-btn')?.addEventListener('click', () => {
      playTap();
      switchTab('mas');
    });
    targetEl = viewContainer.querySelector('#subview-body');
  }

  if (tab === 'asistencia') {
    currentViewController = await renderAsistenciaView(targetEl, ctx);
  } else if (tab === 'caja') {
    currentViewController = await renderCajaView(targetEl, ctx);
  } else if (tab === 'info') {
    currentViewController = await renderInfoView(targetEl, ctx);
  } else if (tab === 'ia') {
    currentViewController = await renderIaView(targetEl, ctx);
  } else if (tab === 'mas') {
    currentViewController = await renderMasView(targetEl, ctx);
  } else if (tab === 'volanteo') {
    currentViewController = await renderVolanteoView(targetEl, ctx);
  } else if (tab === 'mendoza') {
    currentViewController = await renderMendozaView(targetEl, ctx);
  } else if (tab === 'examen') {
    currentViewController = await renderExamenView(targetEl, ctx);
  } else if (tab === 'enlaces') {
    currentViewController = await renderEnlacesView(targetEl, ctx);
  } else if (tab === 'reportes') {
    currentViewController = await renderReportesView(targetEl, ctx);
  } else {
    currentViewController = await renderStockView(targetEl, ctx);
  }
}

function showLogin() {
  appShell.classList.add('hidden');
  loginScreen.classList.remove('hidden');

  const cfg = getConfig();
  const demoBtn = document.getElementById('login-mode-demo');
  const liveBtn = document.getElementById('login-mode-live');
  const urlGroup = document.getElementById('live-url-group');
  const urlInput = document.getElementById('login-api-url');
  const testUrlBtn = document.getElementById('login-test-url');
  const urlStatus = document.getElementById('login-url-status');
  const pinHint = document.getElementById('login-pin-hint');
  const quickDemoBtn = document.getElementById('quick-demo-btn');

  urlInput.value = cfg.apiUrl || '';

  function syncModeUi(mode) {
    demoBtn.classList.toggle('active', mode === 'demo');
    liveBtn.classList.toggle('active', mode === 'live');
    urlGroup.classList.toggle('hidden', mode !== 'live');
    pinHint.innerHTML =
      mode === 'demo'
        ? 'En Modo Demo el PIN es <strong>1234</strong>.'
        : 'Ingresá el PIN configurado en <code>PWA_PIN</code> o <code>PERSONAL_PIN</code>.';
  }

  syncModeUi(cfg.mode);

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
      testUrlBtn.disabled = true;
      testUrlBtn.textContent = '...';
      const res = await testLiveConnection(candidate);
      testUrlBtn.disabled = false;
      testUrlBtn.textContent = 'Probar';
      urlStatus.textContent = res.message;
      urlStatus.style.color = res.ok ? 'var(--green)' : 'var(--red)';
      if (res.ok) {
        setConfig({ apiUrl: candidate, mode: 'live' });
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
    if (latestCfg.mode === 'live') {
      const apiUrl = urlInput.value.trim();
      if (!apiUrl) {
        playError();
        toast('Pegá la URL /exec de Google Apps Script.', 'warn');
        return;
      }
      setConfig({ apiUrl });
    }

    try {
      const res = await callApi('PWA_LOGIN', { pin: pinValue }, { allowWhenSimulatedOffline: true });
      setSession({ token: res.data.token, expiresAt: res.data.expiresAt });
      playSuccess();
      showApp();
    } catch (err) {
      playError();
      toast(err.message || 'PIN inválido', 'err');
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
}

function showApp() {
  loginScreen.classList.add('hidden');
  appShell.classList.remove('hidden');
  updateStatusBar();
  updateSoundButton();
  switchTab(currentTab);
}

function openSettingsModal() {
  const cfg = getConfig();
  const queue = getOfflineQueue();

  const html = `
    <div class="form-stack">
      <div class="grid-2">
        <div class="field">
          <label for="cfg-mode">Modo</label>
          <select id="cfg-mode">
            <option value="live" ${cfg.mode === 'live' ? 'selected' : ''}>En Vivo (GAS)</option>
            <option value="demo" ${cfg.mode === 'demo' ? 'selected' : ''}>Demo (Ficticio)</option>
          </select>
        </div>
        <div class="field">
          <label for="cfg-theme">Estética / Tema</label>
          <select id="cfg-theme">
            <option value="light" ${cfg.theme !== 'dark' ? 'selected' : ''}>Claro minimalista</option>
            <option value="dark" ${cfg.theme === 'dark' ? 'selected' : ''}>Oscuro minimalista</option>
          </select>
        </div>
      </div>

      <div class="field">
        <label for="cfg-url">URL WebApp (/exec)</label>
        <div style="display:flex;gap:6px;align-items:center;">
          <input id="cfg-url" type="url" value="${cfg.apiUrl || ''}" placeholder="https://script.google.com/macros/s/.../exec" style="flex:1;">
          <button type="button" id="cfg-test-url" class="btn btn-outline btn-sm">Probar</button>
        </div>
      </div>

      <div class="grid-2">
        <label style="display:flex;align-items:center;gap:8px;font-weight:600;font-size:0.86rem;">
          <input id="cfg-sound" type="checkbox" ${cfg.soundEnabled ? 'checked' : ''}>
          Sonidos táctiles
        </label>
        <label style="display:flex;align-items:center;gap:8px;font-weight:600;font-size:0.86rem;">
          <input id="cfg-haptics" type="checkbox" ${cfg.hapticsEnabled ? 'checked' : ''}>
          Vibración háptica
        </label>
      </div>

      <label style="display:flex;align-items:center;gap:8px;font-weight:600;font-size:0.88rem;">
        <input id="cfg-sim-offline" type="checkbox" ${cfg.simulateOffline ? 'checked' : ''}>
        Simular sin señal (probar cola offline)
      </label>

      <button type="button" id="cfg-save-btn" class="btn btn-primary">Guardar Ajustes</button>

      <div class="kv-item">
        <small>Operaciones en cola offline (${queue.length})</small>
        <strong>${queue.length ? queue.map((q) => q.label).join(', ') : 'Ninguna pendiente'}</strong>
      </div>

      <button type="button" id="cfg-sync-btn" class="btn btn-outline">Sincronizar Cola Ahora (${queue.length})</button>
      <button type="button" id="cfg-copy-link" class="btn btn-outline">Copiar enlace rápido móvil (#url=)</button>
      ${
        cfg.mode === 'demo'
          ? `<button type="button" id="cfg-reset-demo" class="btn btn-outline">Reiniciar Datos Demo</button>`
          : ''
      }
      <button type="button" id="cfg-logout-btn" class="btn btn-danger">Cerrar Sesión</button>
      <small class="hint" style="text-align:center;display:block;margin-top:4px;">CHS Instructor PWA ${PWA_VERSION} · ${BACKEND_VERSION}</small>
    </div>
  `;

  openModal('Ajustes de la App', html, (modalEl) => {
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
      const nextUrl = modalEl.querySelector('#cfg-url').value.trim();
      const simOffline = modalEl.querySelector('#cfg-sim-offline').checked;
      const soundEnabled = modalEl.querySelector('#cfg-sound').checked;
      const hapticsEnabled = modalEl.querySelector('#cfg-haptics').checked;
      const prevMode = getConfig().mode;

      setConfig({
        mode: nextMode,
        theme: nextTheme,
        apiUrl: nextUrl,
        simulateOffline: simOffline,
        soundEnabled,
        hapticsEnabled
      });
      applyTheme();
      updateSoundButton();
      updateStatusBar();
      closeModal();
      playSuccess();

      if (prevMode !== nextMode) {
        clearSession();
        toast('Cambiaste de modo: ingresá el PIN correspondiente.', 'warn');
        showLogin();
      } else {
        toast('Ajustes guardados.', 'ok');
      }
    };

    modalEl.querySelector('#cfg-sync-btn').onclick = async () => {
      if (isOfflineEffective()) {
        playError();
        toast('Desactivá "Simular sin señal" o conectate para sincronizar.', 'warn');
        return;
      }
      const res = await flushQueue();
      updateStatusBar();
      closeModal();
      if (res.processed > 0) playCash();
      else playTap();
      toast(
        res.processed > 0
          ? `Sincronizadas ${res.processed} operaciones.`
          : 'No había operaciones pendientes.',
        'ok'
      );
      if (currentViewController?.refresh) currentViewController.refresh();
    };

    modalEl.querySelector('#cfg-copy-link')?.addEventListener('click', async () => {
      const candidateUrl = (modalEl.querySelector('#cfg-url')?.value || getConfig().apiUrl || '').trim();
      if (!candidateUrl || !/^https:\/\/script\.google\.com\//i.test(candidateUrl)) {
        playError();
        toast('Primero pegá una URL válida /exec de Apps Script.', 'warn');
        return;
      }
      const quickLink = `${window.location.origin}${window.location.pathname}#url=${encodeURIComponent(candidateUrl)}`;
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
        toast('Enlace privado copiado. Pegalo en tus Mensajes Guardados para abrir en el celular.', 'ok');
      } catch (_) {
        playError();
        toast('No se pudo copiar al portapapeles en este navegador.', 'err');
      }
    });

    modalEl.querySelector('#cfg-reset-demo')?.addEventListener('click', () => {
      resetDemoDb();
      clearSession();
      closeModal();
      playTap();
      toast('Datos Demo reiniciados. Ingresá con PIN 1234.', 'ok');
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
    toast(next ? 'Sonidos activados' : 'Sonidos silenciados', 'ok');
  });

  document.getElementById('refresh-btn').addEventListener('click', async () => {
    playTap();
    if (currentViewController?.refresh) {
      await currentViewController.refresh();
      playSuccess();
      toast('Vista actualizada.', 'ok');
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

  statusPill.addEventListener('click', async () => {
    playTap();
    const pending = getPendingCount();
    if (pending > 0 && !isOfflineEffective()) {
      const res = await flushQueue();
      updateStatusBar();
      playCash();
      toast(`Sincronizadas ${res.processed} operaciones.`, 'ok');
      if (currentViewController?.refresh) currentViewController.refresh();
    } else {
      openSettingsModal();
    }
  });

  subscribeQueueChange(() => updateStatusBar());
  initOfflineSyncListener((res) => {
    updateStatusBar();
    playSuccess();
    toast(`Conexión recuperada: ${res.processed} envíos sincronizados.`, 'ok');
    if (currentViewController?.refresh) currentViewController.refresh();
  });

  window.addEventListener('online', updateStatusBar);
  window.addEventListener('offline', updateStatusBar);

  onAuthExpired((msg) => {
    playError();
    toast(msg || 'Sesión expirada.', 'warn');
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
    if (rawUrl && /^https:\/\/script\.google\.com\//i.test(rawUrl.trim())) {
      setConfig({ apiUrl: rawUrl.trim(), mode: 'live' });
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
