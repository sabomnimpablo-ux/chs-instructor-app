import { isOfflineEffective } from './api.js';
import { tr } from './i18n.js';
import {
  cancelPendingItem,
  discardFailedItem,
  flushQueue,
  getFailedItems,
  getPendingItems,
  getSyncStatusSnapshot,
  retryAllFailed,
  retryFailedItem,
  subscribeQueueChange
} from './offlineQueue.js';
import { playError, playSuccess, playTap } from './sound.js';
import { exportLocalBackupSnapshot, getConfig, getSyncHistory } from './storage.js';

function esc(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtTime(isoStr) {
  if (!isoStr) return '—';
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return String(isoStr);
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function downloadJsonBackup() {
  const snapshot = exportLocalBackupSnapshot();
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`;
  const filename = `chs-backup-local-${stamp}.json`;
  const blob = new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    URL.revokeObjectURL(url);
    a.remove();
  }, 500);
  return filename;
}

export function openSyncPanelModal(ctx) {
  const buildBodyHtml = () => {
    const cfg = getConfig();
    const offline = isOfflineEffective();
    const snap = getSyncStatusSnapshot();
    const pending = getPendingItems();
    const failed = getFailedItems();
    const history = getSyncHistory().slice(0, 10);

    let stateBadge = `<span class="badge badge-green">${tr('En Vivo · Todo al día', 'Live · Tutto aggiornato')}</span>`;
    if (failed.length > 0) {
      stateBadge = `<span class="badge badge-red">${tr(`${failed.length} envío(s) con aviso`, `${failed.length} invii con avviso`)}</span>`;
    } else if (offline) {
      stateBadge = `<span class="badge badge-amber">${cfg.simulateOffline ? tr('Offline Simulado', 'Offline Simulato') : tr('Sin señal', 'Offline')}</span>`;
    } else if (snap.flushing || pending.length > 0) {
      stateBadge = `<span class="badge badge-blue">⏳ ${tr(`Subiendo (${pending.length})`, `Invio (${pending.length})`)}</span>`;
    } else if (cfg.mode === 'demo') {
      stateBadge = `<span class="badge badge-amber">Modo Demo</span>`;
    }

    return `
      <div class="form-stack">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
          ${stateBadge}
          <button type="button" id="sync-now-btn" class="btn btn-primary btn-sm" ${offline || snap.flushing || (!pending.length && !failed.length) ? 'disabled' : ''}>
            ${snap.flushing ? tr('Sincronizando...', 'Sincronizzazione...') : tr('Sincronizar ahora', 'Sincronizza ora')}
          </button>
        </div>

        <div class="card" style="margin:0;padding:12px;">
          <div class="card-header" style="margin-bottom:6px;">
            <h4 class="card-title">${tr('Pendientes de subir', 'In attesa di invio')} (${pending.length})</h4>
          </div>
          ${
            pending.length === 0
              ? `<p class="hint" style="margin:0;">${tr('No hay cambios pendientes en el celular.', 'Nessuna modifica in attesa.')}</p>`
              : pending
                  .map(
                    (item) => `
                    <div class="list-item">
                      <div style="min-width:0;flex:1;">
                        <strong style="display:block;font-size:0.88rem;">${esc(item.label || item.action)}</strong>
                        <div class="hint">${esc(fmtTime(item.createdAt))} · ${
                          item.inFlight
                            ? tr('⏳ Enviando ahora...', '⏳ Invio in corso...')
                            : item.attempts > 0
                              ? tr(`🕒 Reintento #${item.attempts}`, `🕒 Tentativo #${item.attempts}`)
                              : tr('🕒 En cola', '🕒 In coda')
                        }</div>
                      </div>
                      ${
                        item.inFlight
                          ? `<span class="badge badge-blue">⏳</span>`
                          : `<button type="button" class="btn btn-outline btn-sm" data-sync-cancel="${esc(item.reqId)}">${tr('Cancelar', 'Annulla')}</button>`
                      }
                    </div>`
                  )
                  .join('')
          }
        </div>

        ${
          failed.length > 0
            ? `<div class="card" style="margin:0;padding:12px;border-color:rgba(239,68,68,0.4);">
                 <div class="card-header" style="margin-bottom:6px;">
                   <h4 class="card-title" style="color:var(--red);">${tr('Con aviso / Error', 'Con avviso / Errore')} (${failed.length})</h4>
                   ${failed.length > 1 ? `<button type="button" id="sync-retry-all" class="btn btn-outline btn-sm">${tr('Reintentar todo', 'Riprova tutto')}</button>` : ''}
                 </div>
                 ${failed
                   .map(
                     (item) => `
                     <div style="padding:8px 0;border-bottom:1px solid var(--border);">
                       <strong style="font-size:0.88rem;">${esc(item.label || item.action)}</strong>
                       <div class="hint" style="color:var(--red);margin:2px 0 6px;">${esc(item.error || 'Error al guardar')}</div>
                       <div style="display:flex;gap:6px;">
                         <button type="button" class="btn btn-primary btn-sm" data-sync-retry="${esc(item.reqId)}">${tr('Reintentar', 'Riprova')}</button>
                         <button type="button" class="btn btn-outline btn-sm" data-sync-discard="${esc(item.reqId)}">${tr('Descartar', 'Scarta')}</button>
                       </div>
                     </div>`
                   )
                   .join('')}
               </div>`
            : ''
        }

        <div class="card" style="margin:0;padding:12px;">
          <div class="card-header" style="margin-bottom:6px;">
            <h4 class="card-title">${tr('Últimos envíos', 'Ultimi invii')}</h4>
          </div>
          ${
            history.length === 0
              ? `<p class="hint" style="margin:0;">${tr('Sin envíos recientes en esta sesión.', 'Nessun invio recente.')}</p>`
              : history
                  .map(
                    (h) => `
                    <div class="list-item" style="padding:6px 0;">
                      <div style="min-width:0;flex:1;">
                        <span style="font-size:0.85rem;font-weight:600;">${esc(h.label || h.action)}</span>
                        <div class="hint">${esc(fmtTime(h.syncedAt))}${h.detail ? ` · ${esc(h.detail)}` : ''}</div>
                      </div>
                      <span class="badge ${h.status === 'ok' ? 'badge-green' : 'badge-red'}">${h.status === 'ok' ? '✓' : '⚠'}</span>
                    </div>`
                  )
                  .join('')
          }
        </div>

        <div class="card" style="margin:0;padding:12px;">
          <div class="card-header" style="margin-bottom:6px;">
            <h4 class="card-title">${tr('Respaldo local de emergencia', 'Backup locale di emergenza')}</h4>
          </div>
          <p class="hint" style="margin:0 0 8px;">
            ${tr(
              'El respaldo automático diario en Google Drive corre a las 09:00 (hora Italia). Si querés guardar una copia instantánea en este dispositivo:',
              'Il backup automatico giornaliero su Google Drive viene eseguito alle 09:00 (ora Italia). Puoi scaricare qui una copia istantanea:'
            )}
          </p>
          <button type="button" id="sync-download-backup" class="btn btn-outline" style="width:100%;">
            ${tr('Descargar respaldo local (JSON)', 'Scarica backup locale (JSON)')}
          </button>
        </div>
      </div>
    `;
  };

  ctx.openModal(tr('Sincronización y Respaldo', 'Sincronizzazione e Backup'), buildBodyHtml(), (modalEl) => {
    const bodyEl = modalEl.querySelector('.modal-body');

    const bindPanelEvents = () => {
      if (!bodyEl) return;

      bodyEl.querySelector('#sync-now-btn')?.addEventListener('click', async () => {
        playTap();
        const failed = getFailedItems();
        if (failed.length > 0 && getPendingItems().length === 0) {
          retryAllFailed();
        }
        const res = await flushQueue({ force: true });
        if (res.processed > 0) {
          playSuccess();
          ctx.toast(tr(`Sincronizadas ${res.processed} operaciones.`, `Sincronizzate ${res.processed} operazioni.`), 'ok');
          ctx.refreshCurrentView?.();
        } else if (res.movedToFailed > 0) {
          playError();
          ctx.toast(tr('Hay operaciones que requieren revisión.', 'Ci sono operazioni da controllare.'), 'warn');
        }
        reRender();
      });

      bodyEl.querySelector('#sync-retry-all')?.addEventListener('click', () => {
        playTap();
        retryAllFailed();
        reRender();
      });

      bodyEl.querySelectorAll('[data-sync-cancel]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const reqId = btn.getAttribute('data-sync-cancel');
          const res = cancelPendingItem(reqId);
          if (res.ok) {
            playTap();
            ctx.toast(tr('Envío cancelado antes de subir.', 'Invio annullato prima del caricamento.'), 'ok');
            ctx.refreshCurrentView?.();
          } else {
            playError();
            ctx.toast(tr('Ya se está enviando en este momento.', 'Invio già in corso.'), 'warn');
          }
          reRender();
        });
      });

      bodyEl.querySelectorAll('[data-sync-retry]').forEach((btn) => {
        btn.addEventListener('click', () => {
          playTap();
          retryFailedItem(btn.getAttribute('data-sync-retry'));
          reRender();
        });
      });

      bodyEl.querySelectorAll('[data-sync-discard]').forEach((btn) => {
        btn.addEventListener('click', () => {
          playTap();
          discardFailedItem(btn.getAttribute('data-sync-discard'));
          ctx.toast(tr('Aviso descartado.', 'Avviso rimosso.'), 'ok');
          reRender();
        });
      });

      bodyEl.querySelector('#sync-download-backup')?.addEventListener('click', () => {
        playTap();
        const file = downloadJsonBackup();
        playSuccess();
        ctx.toast(`${tr('Respaldo descargado:', 'Backup scaricato:')} ${file}`, 'ok');
      });
    };

    const reRender = () => {
      if (!modalEl.isConnected || !bodyEl) return;
      bodyEl.innerHTML = buildBodyHtml();
      bindPanelEvents();
    };

    bindPanelEvents();

    const unsub = subscribeQueueChange(() => {
      if (!modalEl.isConnected) {
        unsub();
        return;
      }
      reRender();
    });
  });
}
