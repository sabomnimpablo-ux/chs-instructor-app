import { getProfile, isCloudflareBackendUrl } from './profile.js';
import { getConfig, getSession } from './storage.js';

export function getLang(langOverride = null) {
  if (langOverride === 'it' || langOverride === 'es') return langOverride;
  const cfg = getConfig();
  if (cfg.language === 'it' || cfg.language === 'es') return cfg.language;
  const session = getSession();
  if (!session) {
    return isCloudflareBackendUrl(cfg.apiUrl) ? 'es' : 'it';
  }
  return getProfile().locale === 'it-IT' ? 'it' : 'es';
}

export function isIt(langOverride = null) {
  return getLang(langOverride) === 'it';
}

export function tr(es, it, langOverride = null) {
  return isIt(langOverride) ? it : es;
}

export function getTabTitle(tab) {
  const profile = getProfile();
  if (tab === 'mendoza' && profile.networkView?.tabTitle) {
    return profile.networkView.tabTitle;
  }
  const it = isIt();
  const map = it
    ? {
        inicio: 'Home',
        asistencia: 'Presenze',
        caja: 'Cassa',
        info: 'Allievi',
        ia: 'Assistente IA',
        mas: 'Altro',
        volanteo: 'Volantinaggio GPS',
        mendoza: 'Mendoza',
        internacional: 'CHS Internazionale',
        examen: 'Esami',
        stock: 'Magazzino',
        enlaces: 'Link e Schede',
        reportes: 'Report'
      }
    : {
        inicio: 'Inicio',
        asistencia: 'Asistencia',
        caja: 'Caja',
        info: 'Alumnos',
        ia: 'Asistente IA',
        mas: 'Más',
        volanteo: 'Volanteo GPS',
        mendoza: 'Mendoza',
        internacional: 'CHS Internacional',
        examen: 'Exámenes',
        stock: 'Stock',
        enlaces: 'Enlaces y Tarjetas',
        reportes: 'Reportes'
      };
  return map[tab] || 'CHS';
}

export function formatMonthLabel(monthStr) {
  const MONTHS_ES = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
  const MONTHS_IT = ['Gen', 'Feb', 'Mar', 'Apr', 'Mag', 'Giu', 'Lug', 'Ago', 'Set', 'Ott', 'Nov', 'Dic'];
  const list = isIt() ? MONTHS_IT : MONTHS_ES;
  const [y, m] = String(monthStr || '').split('-').map(Number);
  if (!y || !m) return monthStr;
  return `${list[m - 1] || m} ${y}`;
}

export function applyShellTranslations(langOverride = null) {
  if (typeof document === 'undefined') return;
  const it = isIt(langOverride);
  document.documentElement.lang = it ? 'it' : 'es';

  const setText = (sel, esTxt, itTxt) => {
    const el = document.querySelector(sel);
    if (el) el.textContent = it ? itTxt : esTxt;
  };
  const setAttr = (sel, attr, esVal, itVal) => {
    const el = document.querySelector(sel);
    if (el) el.setAttribute(attr, it ? itVal : esVal);
  };

  // Bottom / sidebar nav
  setText('.nav-item[data-tab="inicio"] .nav-label', 'Inicio', 'Home');
  setText('.nav-item[data-tab="asistencia"] .nav-label', 'Lista', 'Presenze');
  setText('.nav-item[data-tab="caja"] .nav-label', 'Caja', 'Cassa');
  setText('.nav-item[data-tab="info"] .nav-label', 'Alumnos', 'Allievi');
  setText('.nav-item[data-tab="mas"] .nav-label', 'Más', 'Altro');
  setAttr('.bottom-nav', 'aria-label', 'Navegación principal', 'Navigazione principale');

  // Topbar
  setText('#hoy-btn', 'Hoy', 'Oggi');
  setAttr('#hoy-btn', 'title', 'Resumen ejecutivo de Hoy', 'Riepilogo operativo di Oggi');
  setAttr('#status-pill', 'title', 'Estado de red y cola offline', 'Stato rete e coda offline');
  setAttr('#topbar-ia-btn', 'aria-label', 'Asistente IA', 'Assistente IA');
  setAttr('#topbar-ia-btn', 'title', 'Asistente IA', 'Assistente IA');
  setAttr('#refresh-btn', 'aria-label', 'Actualizar datos', 'Aggiorna dati');
  setAttr('#refresh-btn', 'title', 'Actualizar', 'Aggiorna');
  setAttr('#settings-btn', 'aria-label', 'Ajustes', 'Impostazioni');
  setAttr('#settings-btn', 'title', 'Ajustes', 'Impostazioni');
  setAttr('.modal-close', 'aria-label', 'Cerrar', 'Chiudi');

  // Login screen
  setText('#login-mode-live', 'Modo En Vivo', 'Modalità Live');
  setText('#login-mode-demo', 'Modo Demo', 'Modalità Demo');
  setText('label[for="login-api-url"]', 'URL Backend (/exec o Red CHS Workers)', 'URL Backend (/exec o Red CHS Workers)');
  setText('#login-test-url', 'Probar', 'Testa');
  setText('label[for="login-user-id"]', 'Usuario / ID (Red CHS)', 'Utente / ID (Red CHS)');
  setAttr('#login-user-id', 'placeholder', 'Ej: tu_usuario', 'Es: tuo_utente, pablo o emanuel');
  setText('#login-user-group small.hint', 'Para Red CHS ingresá tu Usuario de instructor.', 'In Arezzo (/exec) lascia vuoto. Per Red CHS inserisci il tuo ID.');
  setText('label[for="login-pin"]', 'PIN de acceso', 'PIN di accesso');
  setAttr('#login-pin', 'placeholder', 'Tu PIN habitual', 'Il tuo PIN abituale');
  setText('#login-submit', 'Ingresar', 'Accedi');
  setText('#quick-demo-btn', 'Probar primero en Modo Demo (PIN 1234)', 'Prova prima in Modalità Demo (PIN 1234)');
  setText('#login-install-btn', 'Instalar App en este dispositivo', 'Installa App su questo dispositivo');
  setText('#install-banner-text', 'Instalá la App CHS en tu pantalla de inicio', 'Installa l\'App CHS nella schermata Home');
  setText('#install-banner-btn', 'Instalar', 'Installa');
}
