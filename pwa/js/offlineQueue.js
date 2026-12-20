import { callApi, generateReqId, isOfflineEffective } from './api.js';
import {
  appendSyncHistory,
  getFailedQueue,
  getOfflineQueue,
  setFailedQueue,
  setOfflineQueue
} from './storage.js';

const listeners = new Set();
const syncCompleteListeners = new Set();
const BACKOFF_MS = [2000, 5000, 15000, 30000];

let flushing = false;
let inFlightReqId = null;
let retryTimer = null;
let activeFlushPromise = null;

function notify() {
  const snapshot = getSyncStatusSnapshot();
  listeners.forEach((fn) => {
    try {
      fn(snapshot.pendingCount, snapshot.flushing, snapshot);
    } catch (_) {}
  });
}

function notifySyncComplete(summary) {
  syncCompleteListeners.forEach((fn) => {
    try {
      fn(summary);
    } catch (_) {}
  });
}

function clearRetryTimer() {
  if (retryTimer !== null) {
    clearTimeout(retryTimer);
    retryTimer = null;
  }
}

function scheduleRetry(attempts) {
  clearRetryTimer();
  const idx = Math.min(Math.max(0, Number(attempts || 1) - 1), BACKOFF_MS.length - 1);
  const delay = BACKOFF_MS[idx];
  retryTimer = setTimeout(() => {
    retryTimer = null;
    if (!isOfflineEffective()) {
      flushQueue().catch(() => {});
    }
  }, delay);
}

function kickSyncWorker(delayMs = 0) {
  if (isOfflineEffective()) return;
  if (delayMs <= 0 && !flushing) {
    Promise.resolve().then(() => {
      flushQueue().catch(() => {});
    });
    return;
  }
  clearRetryTimer();
  retryTimer = setTimeout(() => {
    retryTimer = null;
    if (!isOfflineEffective()) {
      flushQueue().catch(() => {});
    }
  }, Math.max(0, delayMs));
}

export function getSyncStatusSnapshot() {
  const pendingCount = getOfflineQueue().length;
  const failedCount = getFailedQueue().length;
  return {
    pendingCount,
    failedCount,
    flushing,
    inFlightReqId
  };
}

export function subscribeQueueChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function subscribeSyncComplete(fn) {
  syncCompleteListeners.add(fn);
  return () => syncCompleteListeners.delete(fn);
}

export function getPendingCount() {
  return getOfflineQueue().length;
}

export function getFailedCount() {
  return getFailedQueue().length;
}

export function getPendingItems(moduleName = null) {
  const list = getOfflineQueue().map((item) => ({
    ...item,
    inFlight: item.reqId === inFlightReqId
  }));
  if (!moduleName) return list;
  return list.filter((item) => (item.module || 'general') === moduleName);
}

export function hasPendingForModule(moduleName) {
  return getPendingItems(moduleName).length > 0;
}

export function getFailedItems(moduleName = null) {
  const list = getFailedQueue();
  if (!moduleName) return list;
  return list.filter((item) => (item.module || 'general') === moduleName);
}

/**
 * Envuelve acciones o submits async para bloquear doble toque fisico hasta finalizar.
 */
export async function withSubmitLock(targetEl, asyncFn) {
  if (!targetEl) {
    return asyncFn();
  }
  if (targetEl.dataset?.submitting === '1') {
    return undefined;
  }
  if (targetEl.dataset) targetEl.dataset.submitting = '1';

  const buttons = [];
  if (typeof targetEl.disabled === 'boolean') {
    buttons.push({ el: targetEl, prevDisabled: targetEl.disabled });
    targetEl.disabled = true;
  } else if (typeof targetEl.querySelectorAll === 'function') {
    targetEl.querySelectorAll('button[type="submit"], button[data-lock-submit]').forEach((btn) => {
      buttons.push({ el: btn, prevDisabled: btn.disabled });
      btn.disabled = true;
    });
  }

  try {
    return await asyncFn();
  } finally {
    if (targetEl.dataset) delete targetEl.dataset.submitting;
    for (const entry of buttons) {
      if (entry.el && entry.el.isConnected !== false) {
        entry.el.disabled = entry.prevDisabled;
      }
    }
  }
}

export function enqueueAction(action, payload, label, reqId = generateReqId(), options = {}) {
  const queue = getOfflineQueue();
  const item = {
    reqId,
    action,
    payload,
    label: label || action,
    module: options.module || 'general',
    meta: options.meta || {},
    coalesceKey: options.coalesceKey || '',
    createdAt: new Date().toISOString(),
    attempts: 0
  };
  queue.push(item);
  setOfflineQueue(queue);
  notify();
  return reqId;
}

/**
 * Guarda inmediatamente en la cola local persistente y dispara el envio serie en segundo plano.
 */
export function enqueueAndSync(action, payload, label, options = {}) {
  const queue = getOfflineQueue();
  const moduleName = options.module || 'general';
  const coalesceKey = String(options.coalesceKey || '').trim();
  const nowIso = new Date().toISOString();

  let targetItem = null;
  if (coalesceKey) {
    const idx = queue.findIndex(
      (entry) => entry.coalesceKey === coalesceKey && entry.reqId !== inFlightReqId
    );
    if (idx !== -1) {
      targetItem = {
        ...queue[idx],
        reqId: generateReqId(),
        action,
        payload,
        label: label || queue[idx].label || action,
        module: moduleName,
        meta: options.meta || queue[idx].meta || {},
        coalesceKey,
        createdAt: nowIso,
        attempts: 0
      };
      queue[idx] = targetItem;
    }
  }

  if (!targetItem) {
    targetItem = {
      reqId: options.reqId || generateReqId(),
      action,
      payload,
      label: label || action,
      module: moduleName,
      meta: options.meta || {},
      coalesceKey,
      createdAt: nowIso,
      attempts: 0
    };
    queue.push(targetItem);
  }

  setOfflineQueue(queue);
  notify();
  kickSyncWorker(0);
  return { queued: true, background: true, reqId: targetItem.reqId, item: targetItem };
}

export function cancelPendingItem(reqId) {
  if (!reqId) return { ok: false, reason: 'INVALID_ID' };
  if (reqId === inFlightReqId) {
    return { ok: false, reason: 'IN_FLIGHT' };
  }
  const queue = getOfflineQueue();
  const idx = queue.findIndex((item) => item.reqId === reqId);
  if (idx === -1) {
    return { ok: false, reason: 'NOT_FOUND' };
  }
  const [removed] = queue.splice(idx, 1);
  setOfflineQueue(queue);
  notify();
  return { ok: true, item: removed };
}

export function retryFailedItem(reqId) {
  const failed = getFailedQueue();
  const idx = failed.findIndex((item) => item.reqId === reqId);
  if (idx === -1) return { ok: false };
  const [item] = failed.splice(idx, 1);
  setFailedQueue(failed);

  const queue = getOfflineQueue();
  queue.push({
    reqId: generateReqId(),
    action: item.action,
    payload: item.payload,
    label: item.label || item.action,
    module: item.module || 'general',
    meta: item.meta || {},
    coalesceKey: item.coalesceKey || '',
    createdAt: new Date().toISOString(),
    attempts: 0
  });
  setOfflineQueue(queue);
  notify();
  kickSyncWorker(0);
  return { ok: true };
}

export function discardFailedItem(reqId) {
  const failed = getFailedQueue();
  const next = failed.filter((item) => item.reqId !== reqId);
  if (next.length === failed.length) return { ok: false };
  setFailedQueue(next);
  notify();
  return { ok: true };
}

export function retryAllFailed() {
  const failed = getFailedQueue();
  if (!failed.length) return { count: 0 };
  const queue = getOfflineQueue();
  const nowIso = new Date().toISOString();
  for (const item of failed) {
    queue.push({
      reqId: generateReqId(),
      action: item.action,
      payload: item.payload,
      label: item.label || item.action,
      module: item.module || 'general',
      meta: item.meta || {},
      coalesceKey: item.coalesceKey || '',
      createdAt: nowIso,
      attempts: 0
    });
  }
  setFailedQueue([]);
  setOfflineQueue(queue);
  notify();
  kickSyncWorker(0);
  return { count: failed.length };
}

export async function executeOrQueue(action, payload, label, options = {}) {
  if (options.background === true) {
    return enqueueAndSync(action, payload, label, options);
  }

  const reqId = options.reqId || generateReqId();

  if (isOfflineEffective()) {
    enqueueAction(action, payload, label, reqId, options);
    return { queued: true, reqId };
  }

  if (activeFlushPromise) {
    try {
      await activeFlushPromise;
    } catch (_) {}
  }

  try {
    const res = await callApi(action, payload, { reqId });
    return { queued: false, reqId, response: res };
  } catch (err) {
    if (err.isNetworkError) {
      enqueueAction(action, payload, label, reqId, options);
      return { queued: true, reqId };
    }
    throw err;
  }
}

export async function flushQueue(options = {}) {
  if (activeFlushPromise) {
    return activeFlushPromise;
  }
  if (isOfflineEffective()) {
    return { processed: 0, movedToFailed: 0, remaining: getOfflineQueue().length, modules: [] };
  }

  const initialQueue = getOfflineQueue();
  if (!initialQueue.length) {
    return { processed: 0, movedToFailed: 0, remaining: 0, modules: [] };
  }

  if (options.force) {
    clearRetryTimer();
  }

  flushing = true;
  notify();

  activeFlushPromise = (async () => {
    let processed = 0;
    let movedToFailed = 0;
    const modulesSynced = new Set();

    while (!isOfflineEffective()) {
      const currentQueue = getOfflineQueue();
      if (!currentQueue.length) break;

      const item = currentQueue[0];
      inFlightReqId = item.reqId;
      notify();

      try {
        await callApi(item.action, item.payload, { reqId: item.reqId });
        // Releer cola actual para no pisar items agregados o cancelados durante el await
        const latestQueue = getOfflineQueue();
        const nextQueue = latestQueue.filter((entry) => entry.reqId !== item.reqId);
        setOfflineQueue(nextQueue);
        appendSyncHistory({
          reqId: item.reqId,
          action: item.action,
          label: item.label || item.action,
          module: item.module || 'general',
          status: 'ok',
          detail: ''
        });
        modulesSynced.add(item.module || 'general');
        processed++;
      } catch (err) {
        if (err.isNetworkError || err.errorCode === 'SERVER_BUSY') {
          const latestQueue = getOfflineQueue();
          const targetIdx = latestQueue.findIndex((entry) => entry.reqId === item.reqId);
          let nextAttempts = (Number(item.attempts) || 0) + 1;
          if (targetIdx !== -1) {
            nextAttempts = (Number(latestQueue[targetIdx].attempts) || 0) + 1;
            latestQueue[targetIdx] = {
              ...latestQueue[targetIdx],
              attempts: nextAttempts,
              lastError: err.message
            };
            setOfflineQueue(latestQueue);
          }
          scheduleRetry(nextAttempts);
          break;
        }

        if (err.errorCode === 'AUTH_EXPIRED') {
          break;
        }

        // Error de validacion o conflicto: mover a cola de fallos visibles sin descartar en silencio
        const latestQueue = getOfflineQueue();
        const nextQueue = latestQueue.filter((entry) => entry.reqId !== item.reqId);
        setOfflineQueue(nextQueue);

        const failedQueue = getFailedQueue();
        failedQueue.unshift({
          ...item,
          error: err.message || 'Error al sincronizar',
          errorCode: err.errorCode || 'API_ERROR',
          failedAt: new Date().toISOString()
        });
        setFailedQueue(failedQueue.slice(0, 30));

        appendSyncHistory({
          reqId: item.reqId,
          action: item.action,
          label: item.label || item.action,
          module: item.module || 'general',
          status: 'error',
          detail: err.message || 'Error de negocio'
        });
        modulesSynced.add(item.module || 'general');
        movedToFailed++;
      }
    }

    inFlightReqId = null;
    flushing = false;
    notify();

    const summary = {
      processed,
      movedToFailed,
      remaining: getOfflineQueue().length,
      failedCount: getFailedQueue().length,
      modules: [...modulesSynced]
    };

    if (processed > 0 || movedToFailed > 0) {
      notifySyncComplete(summary);
    }

    return summary;
  })();

  try {
    return await activeFlushPromise;
  } finally {
    activeFlushPromise = null;
  }
}

export function initOfflineSyncListener(onSynced) {
  if (typeof window === 'undefined') return;

  window.addEventListener('online', async () => {
    const res = await flushQueue({ force: true });
    if (res.processed > 0 && onSynced) {
      onSynced(res);
    }
  });

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && !isOfflineEffective() && getPendingCount() > 0) {
        flushQueue().catch(() => {});
      }
    });
  }

  setTimeout(() => {
    if (!isOfflineEffective() && getPendingCount() > 0) {
      flushQueue().catch(() => {});
    }
  }, 600);
}
