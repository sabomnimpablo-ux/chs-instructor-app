import { getConfig, getSession, clearSession, getRedAdminSession, clearRedAdminSession } from './storage.js';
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
  if (/workers\.dev/i.test(clean) || !/script\.google\.com/i.test(clean)) {
    return clean;
  }
  if (/[?&]api=pwa\b/i.test(clean)) return clean;
  const sep = clean.includes('?') ? '&' : '?';
  return `${clean}${sep}api=pwa`;
}

function mapFriendlyApiError(data) {
  const code = data?.errorCode || 'API_ERROR';
  if (code === 'RATE_LIMITED') {
    return data?.error || 'Demasiados intentos de PIN. Esperá 5 minutos antes de reintentar.';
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
    return { ok: false, message: 'Ingresá la URL de backend (/exec o Workers).' };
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
    return { ok: false, message: `HTTP ${response.status} al consultar el backend.` };
  }

  let data;
  try {
    data = await response.json();
  } catch (_) {
    return { ok: false, message: 'La URL respondió HTML en vez de JSON. Verificá el endpoint.' };
  }

  if (data && (data.errorCode === 'AUTH_EXPIRED' || data.ok === true)) {
    const label = /workers\.dev/i.test(endpoint) ? 'Red CHS D1 (Workers) conectada.' : 'Backend gas_bot v8.30 conectado (CORS OK).';
    return { ok: true, message: label };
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
    if (typeof options.demoDelayMs === 'number' && options.demoDelayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, options.demoDelayMs));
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
    const err = new Error('Falta configurar la URL del servidor');
    err.errorCode = 'MISSING_URL';
    throw err;
  }

  if (isOfflineEffective()) {
    const err = new Error('Sin conexión a internet');
    err.isNetworkError = true;
    throw err;
  }

  const defaultTimeoutMs = /script\.google\.com/i.test(endpoint) ? 18000 : 12000;
  const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : defaultTimeoutMs;
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timerId = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;

  let response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain;charset=utf-8'
      },
      redirect: 'follow',
      signal: controller ? controller.signal : undefined,
      body: JSON.stringify({
        channel: 'pwa',
        action,
        token,
        reqId,
        payload
      })
    });
  } catch (networkErr) {
    if (networkErr && networkErr.name === 'AbortError') {
      const err = new Error('Tiempo de espera agotado (reintento automático)');
      err.isNetworkError = true;
      err.isTimeout = true;
      err.cause = networkErr;
      throw err;
    }
    const err = new Error('Error de red al conectar con el servidor');
    err.isNetworkError = true;
    err.cause = networkErr;
    throw err;
  } finally {
    if (timerId !== null) clearTimeout(timerId);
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

export async function callRedAdminApi(action, payload = {}, options = {}) {
  const redSession = getRedAdminSession();
  const baseUrl = String(options.apiUrl || redSession?.apiUrl || '').trim();
  const endpoint = buildPwaEndpoint(baseUrl);
  if (!endpoint) {
    const err = new Error('Falta la URL de Red CHS.');
    err.errorCode = 'MISSING_URL';
    throw err;
  }
  if (isOfflineEffective()) {
    const err = new Error('Sin conexión a internet');
    err.isNetworkError = true;
    throw err;
  }
  const token = options.token ?? redSession?.token ?? '';
  const reqId = options.reqId || generateReqId();

  const defaultTimeoutMs = /script\.google\.com/i.test(endpoint) ? 18000 : 12000;
  const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : defaultTimeoutMs;
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timerId = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;

  let response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      redirect: 'follow',
      signal: controller ? controller.signal : undefined,
      body: JSON.stringify({
        channel: 'pwa',
        action,
        token,
        reqId,
        payload
      })
    });
  } catch (networkErr) {
    if (networkErr && networkErr.name === 'AbortError') {
      const err = new Error('Tiempo de espera agotado al conectar con Red CHS');
      err.isNetworkError = true;
      err.isTimeout = true;
      err.cause = networkErr;
      throw err;
    }
    const err = new Error('Error de red al conectar con Red CHS');
    err.isNetworkError = true;
    err.cause = networkErr;
    throw err;
  } finally {
    if (timerId !== null) clearTimeout(timerId);
  }

  if (!response.ok) {
    const err = new Error(`HTTP ${response.status}`);
    if (response.status >= 500) err.isNetworkError = true;
    throw err;
  }

  const data = await response.json();
  if (!data || !data.ok) {
    if (data?.errorCode === 'AUTH_EXPIRED') {
      clearRedAdminSession();
    }
    const err = new Error(mapFriendlyApiError(data));
    err.errorCode = data?.errorCode || 'API_ERROR';
    throw err;
  }
  return data;
}

export async function callJarvisEndpoint(path, body = {}, options = {}) {
  const cfg = getConfig();
  const session = getSession();
  const cleanPath = String(path || '').trim();
  const token = options.token ?? session?.token ?? '';

  if (cfg.mode === 'demo') {
    const actionMap = {
      '/api/jarvis/session': 'JARVIS_LIVE_SESSION',
      '/api/jarvis/tool-call': 'JARVIS_LIVE_TOOL_CALL',
      '/api/jarvis/revoke': 'JARVIS_LIVE_REVOKE'
    };
    const mockAction = actionMap[cleanPath];
    if (!mockAction) {
      const err = new Error('Endpoint Jarvis desconocido.');
      err.errorCode = 'UNKNOWN_ACTION';
      throw err;
    }
    const res = handleMockApi(mockAction, body, options.reqId || generateReqId(), token);
    if (!res.ok) {
      const err = new Error(mapFriendlyApiError(res));
      err.errorCode = res.errorCode;
      throw err;
    }
    return res;
  }

  const baseUrl = String(options.apiUrl || cfg.apiUrl || '').trim().replace(/\/+$/, '');
  if (!baseUrl || !/workers\.dev|chs-red-api/i.test(baseUrl)) {
    const err = new Error('Jarvis Live requiere conexión a Red CHS (Workers).');
    err.errorCode = 'JARVIS_LIVE_DISABLED';
    throw err;
  }
  if (isOfflineEffective()) {
    const err = new Error('Sin conexión a internet');
    err.isNetworkError = true;
    throw err;
  }

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timerId = controller ? setTimeout(() => controller.abort(), Number(options.timeoutMs) || 15000) : null;
  let response;
  try {
    response = await fetch(`${baseUrl}${cleanPath}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {})
      },
      signal: controller ? controller.signal : undefined,
      body: JSON.stringify(body)
    });
  } catch (networkErr) {
    const err = new Error(
      networkErr?.name === 'AbortError'
        ? 'Tiempo de espera agotado al conectar con Jarvis Live.'
        : 'Error de red al conectar con Jarvis Live.'
    );
    err.isNetworkError = true;
    throw err;
  } finally {
    if (timerId !== null) clearTimeout(timerId);
  }

  let data = null;
  try {
    data = await response.json();
  } catch (_) {}

  if (!response.ok || !data?.ok) {
    if (data?.errorCode === 'AUTH_EXPIRED' || response.status === 401) {
      clearSession();
      if (authExpiredHandler) authExpiredHandler(data?.error);
    }
    const err = new Error(mapFriendlyApiError(data || { error: `HTTP ${response.status}` }));
    err.errorCode = data?.errorCode || (response.status === 503 ? 'JARVIS_LIVE_DISABLED' : 'API_ERROR');
    err.httpStatus = response.status;
    throw err;
  }
  return data;
}
