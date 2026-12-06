import { callApi, generateReqId, isOfflineEffective } from './api.js';
import { getOfflineQueue, setOfflineQueue } from './storage.js';

const listeners = new Set();
let flushing = false;

export function subscribeQueueChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function notify() {
  const count = getOfflineQueue().length;
  listeners.forEach((fn) => {
    try {
      fn(count, flushing);
    } catch (_) {}
  });
}

export function getPendingCount() {
  return getOfflineQueue().length;
}

export function enqueueAction(action, payload, label, reqId = generateReqId()) {
  const queue = getOfflineQueue();
  queue.push({
    reqId,
    action,
    payload,
    label: label || action,
    createdAt: new Date().toISOString()
  });
  setOfflineQueue(queue);
  notify();
  return reqId;
}

export async function executeOrQueue(action, payload, label) {
  const reqId = generateReqId();

  if (isOfflineEffective()) {
    enqueueAction(action, payload, label, reqId);
    return { queued: true, reqId };
  }

  try {
    const res = await callApi(action, payload, { reqId });
    return { queued: false, reqId, response: res };
  } catch (err) {
    if (err.isNetworkError) {
      enqueueAction(action, payload, label, reqId);
      return { queued: true, reqId };
    }
    throw err;
  }
}

export async function flushQueue() {
  if (flushing || isOfflineEffective()) {
    return { processed: 0, remaining: getOfflineQueue().length };
  }

  const queue = getOfflineQueue();
  if (!queue.length) return { processed: 0, remaining: 0 };

  flushing = true;
  notify();

  let processed = 0;
  const remaining = [];

  for (let i = 0; i < queue.length; i++) {
    const item = queue[i];
    try {
      await callApi(item.action, item.payload, { reqId: item.reqId });
      processed++;
    } catch (err) {
      if (err.isNetworkError || err.errorCode === 'AUTH_EXPIRED') {
        remaining.push(...queue.slice(i));
        break;
      }
      // Si el servidor rechazó por validación de negocio, se descarta para no trabar la cola FIFO
    }
  }

  setOfflineQueue(remaining);
  flushing = false;
  notify();
  return { processed, remaining: remaining.length };
}

export function initOfflineSyncListener(onSynced) {
  if (typeof window === 'undefined') return;
  window.addEventListener('online', async () => {
    const res = await flushQueue();
    if (res.processed > 0 && onSynced) {
      onSynced(res);
    }
  });
}
