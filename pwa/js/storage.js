const PREFIX = 'chs_pwa_v1_';
const memoryStore = new Map();

function getBackend() {
  try {
    if (typeof globalThis !== 'undefined' && globalThis.localStorage) {
      return globalThis.localStorage;
    }
  } catch (_) {
    // Fallback en memoria si localStorage no está disponible
  }
  return {
    getItem: (k) => (memoryStore.has(k) ? memoryStore.get(k) : null),
    setItem: (k, v) => memoryStore.set(k, String(v)),
    removeItem: (k) => memoryStore.delete(k)
  };
}

function readJson(key, fallback) {
  try {
    const raw = getBackend().getItem(PREFIX + key);
    return raw ? JSON.parse(raw) : fallback;
  } catch (_) {
    return fallback;
  }
}

function writeJson(key, value) {
  getBackend().setItem(PREFIX + key, JSON.stringify(value));
}

function removeKey(key) {
  getBackend().removeItem(PREFIX + key);
}

const DEFAULT_CONFIG = {
  mode: 'live',
  apiUrl: '',
  userId: '',
  language: 'auto',
  simulateOffline: false,
  soundEnabled: true,
  hapticsEnabled: true,
  theme: 'light'
};

export function getConfig() {
  return { ...DEFAULT_CONFIG, ...readJson('config', {}) };
}

export function setConfig(patch) {
  const next = { ...getConfig(), ...patch };
  writeJson('config', next);
  return next;
}

export function getSession() {
  return readJson('session', null);
}

export function setSession(session) {
  writeJson('session', session);
}

export function clearSession() {
  removeKey('session');
}

export function getRedAdminSession() {
  return readJson('red_admin_session', null);
}

export function setRedAdminSession(session) {
  writeJson('red_admin_session', session);
}

export function clearRedAdminSession() {
  removeKey('red_admin_session');
}

function getCacheScope() {
  const session = getSession();
  const cfg = getConfig();
  const raw = session?.profile?.userId || (cfg.mode === 'demo' ? 'demo' : cfg.userId || 'arezzo');
  return String(raw).toLowerCase().replace(/[^a-z0-9_-]/g, '_');
}

export function getModuleCache(moduleName) {
  return readJson(`cache_${getCacheScope()}_${moduleName}`, null);
}

export function setModuleCache(moduleName, data) {
  writeJson(`cache_${getCacheScope()}_${moduleName}`, {
    savedAt: new Date().toISOString(),
    data
  });
}

export function getOfflineQueue() {
  return readJson(`offline_queue_${getCacheScope()}`, []);
}

export function setOfflineQueue(items) {
  writeJson(`offline_queue_${getCacheScope()}`, items);
}

export function getDemoDbRaw() {
  return readJson('demo_db', null);
}

export function setDemoDbRaw(db) {
  writeJson('demo_db', db);
}

export function clearDemoDb() {
  removeKey('demo_db');
}

export function getVolanteoRoutes() {
  return readJson(`volanteo_routes_${getCacheScope()}`, []);
}

export function setVolanteoRoutes(routes) {
  const list = Array.isArray(routes) ? routes : [];
  writeJson(`volanteo_routes_${getCacheScope()}`, list);
  return list;
}

export function getVolanteoDraft() {
  return readJson(`volanteo_draft_${getCacheScope()}`, null);
}

export function setVolanteoDraft(draft) {
  if (!draft) {
    removeKey(`volanteo_draft_${getCacheScope()}`);
    return null;
  }
  writeJson(`volanteo_draft_${getCacheScope()}`, draft);
  return draft;
}

export function clearVolanteoDraft() {
  removeKey(`volanteo_draft_${getCacheScope()}`);
}

export function getAiChatHistory() {
  return readJson(`ai_chat_history_${getCacheScope()}`, []);
}

export function setAiChatHistory(messages) {
  const trimmed = Array.isArray(messages) ? messages.slice(-30) : [];
  writeJson(`ai_chat_history_${getCacheScope()}`, trimmed);
  return trimmed;
}
