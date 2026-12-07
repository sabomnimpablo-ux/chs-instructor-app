import { getConfig, getSession, clearSession } from './storage.js';
import { handleMockApi } from './mockData.js';

let authExpiredHandler = null;

export function onAuthExpired(cb) {
  authExpiredHandler = cb;
}

export function generateReqId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'req-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
}

export function isOfflineEffective() {
  const cfg = getConfig();
  if (cfg.simulateOffline) return true;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  return false;
}

export function buildPwaEndpoint(rawUrl) {
  const clean = String(rawUrl || '').trim();
  if (!clean) return '';
  if (/[?&]api=pwa\b/i.test(clean)) return clean;
  const sep = clean.includes('?') ? '&' : '?';
  return `${clean}${sep}api=pwa`;
}

function mapFriendlyApiError(data) {
  const code = data?.errorCode || 'API_ERROR';
  if (code === 'RATE_LIMITED') {
    return 'Demasiados intentos de PIN. Esperá 5 minutos antes de reintentar.';
  }
  if (code === 'PIN_NOT_CONFIGURED') {
    return 'Falta configurar PWA_PIN o PERSONAL_PIN en ScriptProperties de Apps Script.';
  }
  if (code === 'SERVER_BUSY') {
    return 'El servidor está ocupado con otro guardado. Reintentá en unos segundos.';
  }
  if (code === 'CONFLICT') {
    return data?.error || 'La tabla cambió desde tu última carga. Actualizá y volvé a intentar.';
  }
  return data?.error || 'Error del servidor';
}

export async function testLiveConnection(rawUrl) {
  const endpoint = buildPwaEndpoint(rawUrl);
  if (!endpoint) {
    return { ok: false, message: 'Ingresá la URL /exec de Google Apps Script.' };
  }

  let response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain;charset=utf-8'
      },
      redirect: 'follow',
      body: JSON.stringify({
        channel: 'pwa',
        action: 'PWA_GET_HOY',
        token: '',
        reqId: generateReqId(),
        payload: {}
      })
    });
  } catch (err) {
    return {
      ok: false,
      message: 'No se pudo conectar (revisá la URL o tu conexión).'
    };
  }

  if (!response.ok) {
    return { ok: false, message: `HTTP ${response.status} al consultar el WebApp.` };
  }

  let data;
  try {
    data = await response.json();
  } catch (_) {
    return { ok: false, message: 'La URL respondió HTML en vez de JSON. Verificá que sea la WebApp v8.16.' };
  }

  if (data && (data.errorCode === 'AUTH_EXPIRED' || data.ok === true)) {
    return { ok: true, message: 'Backend v8.16 conectado (CORS OK).' };
  }
  return { ok: false, message: mapFriendlyApiError(data) };
}

export async function callApi(action, payload = {}, options = {}) {
  const cfg = getConfig();
  const session = getSession();
  const reqId = options.reqId || generateReqId();
  const token = options.token ?? session?.token ?? '';

  if (cfg.mode === 'demo') {
    if (cfg.simulateOffline && !options.allowWhenSimulatedOffline) {
      const err = new Error('Sin conexión (modo offline simulado)');
      err.isNetworkError = true;
      throw err;
    }
    const res = handleMockApi(action, payload, reqId, token);
    if (!res.ok && res.errorCode === 'AUTH_EXPIRED') {
      clearSession();
      if (authExpiredHandler) authExpiredHandler(res.error);
    }
    if (!res.ok) {
      const err = new Error(mapFriendlyApiError(res));
      err.errorCode = res.errorCode;
      throw err;
    }
    return res;
  }

  const baseUrl = (options.apiUrl || cfg.apiUrl || '').trim();
  const endpoint = buildPwaEndpoint(baseUrl);
  if (!endpoint) {
    const err = new Error('Falta configurar la URL /exec de Google Apps Script');
    err.errorCode = 'MISSING_URL';
    throw err;
  }

  if (isOfflineEffective()) {
    const err = new Error('Sin conexión a internet');
    err.isNetworkError = true;
    throw err;
  }

  let response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain;charset=utf-8'
      },
      redirect: 'follow',
      body: JSON.stringify({
        channel: 'pwa',
        action,
        token,
        reqId,
        payload
      })
    });
  } catch (networkErr) {
    const err = new Error('Error de red al conectar con Apps Script');
    err.isNetworkError = true;
    err.cause = networkErr;
    throw err;
  }

  if (!response.ok) {
    const err = new Error(`HTTP ${response.status}`);
    if (response.status >= 500) err.isNetworkError = true;
    throw err;
  }

  const data = await response.json();
  if (!data || !data.ok) {
    if (data?.errorCode === 'AUTH_EXPIRED') {
      clearSession();
      if (authExpiredHandler) authExpiredHandler(data.error);
    }
    const err = new Error(mapFriendlyApiError(data));
    err.errorCode = data?.errorCode || 'API_ERROR';
    if (err.errorCode === 'SERVER_BUSY') {
      err.isNetworkError = true;
    }
    throw err;
  }

  return data;
}
