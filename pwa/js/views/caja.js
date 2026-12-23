import { callApi } from '../api.js';
import { tr } from '../i18n.js';
import { formatMoney, getCurrencySymbol, getProfile, isCloudflareBackendUrl, isFeatureEnabled } from '../profile.js';
import { callContextualAi, matchStudentByName, openContextualAiCaptureModal, openQuickRedAiConnectModal } from '../contextualAi.js';
import { openPaymentPlansModal } from '../paymentPlansModal.js';
import {
  cancelPendingItem,
  enqueueAndSync,
  flushQueue,
  getFailedItems,
  getPendingItems,
  hasPendingForModule,
  subscribeQueueChange,
  subscribeSyncComplete,
  withSubmitLock
} from '../offlineQueue.js';
import { getModuleCache, isModuleCacheFresh, setModuleCache } from '../storage.js';
import { playTap, playCash, playSuccess, playError } from '../sound.js';
import { openWhatsAppModal, resolveStudentPhone } from '../whatsapp.js';

const RECENT_DUP_WINDOW_MS = 120000;
const RECENT_DUP_STORAGE_KEY = 'chs_pwa_recent_money_fp';
const recentMemoryMap = new Map();

function esc(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtEur(n) {
  return formatMoney(n);
}

function getAccountsList(data) {
  const keys = Object.keys(data?.cuentas || {}).filter((k) => k !== 'updatedAt');
  if (keys.length) return keys;
  return getProfile().accounts || ['Efectivo', 'Banco Personal', 'Cuenta ASD'];
}

function getMetodosList() {
  return getProfile().paymentMethods || ['Contanti', 'Conto ASD', 'Banco Personal', 'Bonifico', 'Recepción Gym'];
}

function planHasDobok(plan) {
  if (!plan) return false;
  if (plan.incluyeDobok === true) return true;
  return String(plan.incluyeDobok || '').trim().toLowerCase().startsWith('s');
}

function resolveAccountForMetodo(metodo, cuentasObj) {
  const m = String(metodo || '').trim();
  if (!m || m === 'Recepción Gym') return null;
  if (cuentasObj && Object.prototype.hasOwnProperty.call(cuentasObj, m)) return m;
  const map = {
    Contanti: 'Efectivo',
    'Conto ASD': 'Cuenta ASD',
    'Banco Personal': 'Banco Personal',
    Bonifico: 'Banco Personal',
    Transferencia: 'Banco Personal',
    Efectivo: 'Efectivo'
  };
  const mapped = map[m];
  if (mapped && cuentasObj && Object.prototype.hasOwnProperty.call(cuentasObj, mapped)) {
    return mapped;
  }
  return mapped || null;
}

function recomputeTotalDisponible(cuentasObj) {
  let total = 0;
  for (const [k, v] of Object.entries(cuentasObj || {})) {
    if (k === 'updatedAt') continue;
    const num = Number(v);
    if (Number.isFinite(num)) total += num;
  }
  return total;
}

function readRecentFingerprints() {
  const now = Date.now();
  let mapObj = {};
  try {
    if (typeof sessionStorage !== 'undefined') {
      mapObj = JSON.parse(sessionStorage.getItem(RECENT_DUP_STORAGE_KEY) || '{}') || {};
    }
  } catch (_) {}
  for (const [k, ts] of recentMemoryMap.entries()) {
    mapObj[k] = Math.max(Number(mapObj[k] || 0), ts);
  }
  const clean = {};
  for (const [k, ts] of Object.entries(mapObj)) {
    if (now - Number(ts) < RECENT_DUP_WINDOW_MS) {
      clean[k] = Number(ts);
    }
  }
  return clean;
}

function isRecentDuplicateFingerprint(fp) {
  const mapObj = readRecentFingerprints();
  return Boolean(mapObj[fp]);
}

function recordRecentFingerprint(fp) {
  const now = Date.now();
  const clean = readRecentFingerprints();
  clean[fp] = now;
  recentMemoryMap.set(fp, now);
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem(RECENT_DUP_STORAGE_KEY, JSON.stringify(clean));
    }
  } catch (_) {}
}

function applyPendingCajaOverlay(base) {
  if (!base) return null;
  const pending = getPendingItems('caja');
  if (!pending.length) return base;

  const cuentas = { ...(base.cuentas || {}) };
  let movimientos = (base.movimientos || []).map((m) => ({ ...m }));
  const cuotasAlertas = {
    vencidos: [...(base.cuotasAlertas?.vencidos || [])],
    esteMes: [...(base.cuotasAlertas?.esteMes || [])],
    proximoMes: [...(base.cuotasAlertas?.proximoMes || [])]
  };
  let hasPendingArqueo = false;

  for (const item of pending) {
    const p = item.payload || {};
    const meta = item.meta || {};

    if (item.action === 'PWA_CAJA_MOVEMENT') {
      const signed = p.tipo === 'GASTO' ? -Math.abs(Number(p.monto || 0)) : Math.abs(Number(p.monto || 0));
      if (p.cuenta) {
        cuentas[p.cuenta] = Number(cuentas[p.cuenta] || 0) + signed;
      }
      movimientos.unshift({
        _pending: true,
        _reqId: item.reqId,
        _inFlight: item.inFlight,
        _action: item.action,
        row: null,
        fecha: tr('Ahora', 'Ora'),
        alumno: p.sede || '—',
        tipo: `${p.tipo}: ${p.concepto || ''}`,
        metodo: p.metodo || p.cuenta || '',
        importe: signed,
        detalle: p.concepto || ''
      });
    } else if (item.action === 'PWA_REGISTER_ABBONAMENTO') {
      const monto = Math.abs(Number(p.montoCustom || meta.monto || 0));
      const acc = resolveAccountForMetodo(p.metodo, cuentas);
      if (acc) {
        cuentas[acc] = Number(cuentas[acc] || 0) + monto;
      }
      movimientos.unshift({
        _pending: true,
        _reqId: item.reqId,
        _inFlight: item.inFlight,
        _action: item.action,
        row: null,
        fecha: tr('Ahora', 'Ora'),
        alumno: meta.alumnoNombre || p.alumnoId || '—',
        tipo: `${tr('Cuota', 'Quota')} ${p.planCode || ''}`.trim(),
        metodo: p.metodo || '',
        importe: monto,
        detalle: p.notas || ''
      });
      if (p.alumnoId) {
        cuotasAlertas.vencidos = cuotasAlertas.vencidos.filter((a) => a.id !== p.alumnoId);
        cuotasAlertas.esteMes = cuotasAlertas.esteMes.filter((a) => a.id !== p.alumnoId);
        cuotasAlertas.proximoMes = cuotasAlertas.proximoMes.filter((a) => a.id !== p.alumnoId);
      }
    } else if (item.action === 'PWA_CAJA_EDIT_MOVEMENT') {
      const target = movimientos.find((m) => !m._pending && Number(m.row) === Number(p.row));
      if (target) {
        const oldImp = Number(target.importe || 0);
        const newImp = Number(p.importe || 0);
        if (p.adjustCaja !== false) {
          const oldAcc = resolveAccountForMetodo(target.metodo, cuentas);
          const newAcc = resolveAccountForMetodo(p.metodo, cuentas);
          if (oldAcc) cuentas[oldAcc] = Number(cuentas[oldAcc] || 0) - oldImp;
          if (newAcc) cuentas[newAcc] = Number(cuentas[newAcc] || 0) + newImp;
        }
        target._pending = true;
        target._reqId = item.reqId;
        target._inFlight = item.inFlight;
        target._action = item.action;
        target.tipo = p.tipo || target.tipo;
        target.importe = newImp;
        target.metodo = p.metodo || target.metodo;
        target.detalle = p.detalle ?? target.detalle;
      }
    } else if (item.action === 'PWA_CAJA_DELETE_MOVEMENT') {
      const target = movimientos.find((m) => !m._pending && Number(m.row) === Number(p.row));
      if (target) {
        if (p.adjustCaja !== false) {
          const oldAcc = resolveAccountForMetodo(target.metodo, cuentas);
          if (oldAcc) cuentas[oldAcc] = Number(cuentas[oldAcc] || 0) - Number(target.importe || 0);
        }
        target._pending = true;
        target._pendingDelete = true;
        target._reqId = item.reqId;
        target._inFlight = item.inFlight;
        target._action = item.action;
      }
    } else if (item.action === 'PWA_CAJA_SET_EXACT') {
      if (p.cuenta && Number.isFinite(Number(p.saldoReal))) {
        cuentas[p.cuenta] = Number(p.saldoReal);
      }
      hasPendingArqueo = true;
    }
  }

  return {
    ...base,
    cuentas,
    totalDisponible: recomputeTotalDisponible(cuentas),
    movimientos,
    cuotasAlertas,
    _hasPendingArqueo: hasPendingArqueo
  };
}

export async function renderCajaView(container, ctx) {
  let destroyed = false;
  const isAlive = () => !destroyed && (ctx.isActive ? ctx.isActive() : true);
  let serverData = getModuleCache('caja')?.data || null;
  let data = applyPendingCajaOverlay(serverData);
  let showCompromisos = false;
  let showAlertas = true;

  function render() {
    if (!isAlive()) return;
    data = applyPendingCajaOverlay(serverData);

    if (!data) {
      container.innerHTML = `<div class="card"><p>${tr('Cargando saldos y movimientos...', 'Caricamento saldi e movimenti...')}</p></div>`;
      return;
    }

    const isAsd = isFeatureEnabled('asdCompliance');
    const c = data.cuentas || {};
    const accountKeys = getAccountsList(data);
    const alertas = data.cuotasAlertas || { vencidos: [], esteMes: [], proximoMes: [] };
    const totalAlertas =
      (alertas.vencidos?.length || 0) +
      (alertas.esteMes?.length || 0) +
      (alertas.proximoMes?.length || 0);

    const pendingCaja = getPendingItems('caja');
    const failedCaja = getFailedItems('caja');

    let syncBannerHtml = '';
    if (failedCaja.length > 0) {
      syncBannerHtml = `
        <div class="sync-banner alert-box alert-red">
          <span>⚠ ${tr(`${failedCaja.length} operación(es) de Caja con aviso.`, `${failedCaja.length} operazioni Cassa con avviso.`)}</span>
          <button type="button" id="caja-open-sync" class="btn btn-outline btn-sm">${tr('Revisar', 'Controlla')}</button>
        </div>
      `;
    } else if (pendingCaja.length > 0) {
      syncBannerHtml = `
        <div class="sync-banner alert-box alert-blue">
          <span>⏳ ${tr(`${pendingCaja.length} cambio(s) subiendo en segundo plano...`, `${pendingCaja.length} modifiche in invio in background...`)}</span>
          <button type="button" id="caja-open-sync" class="btn btn-outline btn-sm">${tr('Ver cola', 'Vedi coda')}</button>
        </div>
      `;
    }

    container.innerHTML = `
      <div class="card hero-card">
        <div class="hero-label">${tr('Total Disponible', 'Totale Disponibile')}</div>
        <div class="hero-amount">${fmtEur(data.totalDisponible)}</div>
        <div class="accounts-grid">
          ${accountKeys
            .slice(0, 3)
            .map(
              (acc) => `
              <div class="account-box">
                <small>${esc(acc)}</small>
                <strong>${fmtEur(c[acc])}</strong>
              </div>`
            )
            .join('')}
        </div>
        <div class="hint" style="color:#94a3b8;margin-top:8px;">
          ${tr('Última act.:', 'Ultimo agg.:')} ${esc(c.updatedAt || '—')}${data._hasPendingArqueo ? ` · ⏳ ${tr('Arqueo pendiente', 'Verifica in coda')}` : ''}
        </div>
      </div>

      ${syncBannerHtml}

      <div class="grid-2" style="margin-bottom:8px;">
        <button type="button" id="caja-btn-ingreso" class="btn btn-success">+ ${tr('Ingreso', 'Entrata')}</button>
        <button type="button" id="caja-btn-gasto" class="btn btn-danger">- ${tr('Gasto', 'Uscita')}</button>
        <button type="button" id="caja-btn-cuota" class="btn btn-primary">${tr('Cobrar Cuota', 'Incassa Quota')}</button>
        <button type="button" id="caja-btn-arqueo" class="btn btn-outline">${tr('Arqueo Exacto', 'Verifica Cassa')}</button>
      </div>
      <button type="button" id="caja-btn-ia" class="btn btn-ia" style="width:100%;margin-bottom:12px;">✨ ${tr('Cargar ticket o comprobante con IA (Foto / Voz)', 'Carica scontrino o ricevuta con IA (Foto / Voce)')}</button>

      <div class="card">
        <div class="card-header">
          <h3 class="card-title">${tr('Cuotas por Cobrar', 'Quote da Incassare')} (${totalAlertas})</h3>
          <button type="button" id="toggle-alertas" class="btn btn-ghost btn-sm">${showAlertas ? tr('Ocultar', 'Nascondi') : tr('Ver', 'Vedi')}</button>
        </div>
        ${
          showAlertas
            ? renderAlertasHtml(alertas)
            : `<p class="hint" style="margin:0;">${tr('Vencidas:', 'Scadute:')} ${alertas.vencidos?.length || 0} · ${tr('Este mes:', 'Questo mese:')} ${alertas.esteMes?.length || 0}</p>`
        }
      </div>

      <div class="card">
        <div class="card-header">
          <h3 class="card-title">${tr('Apartados / Compromisos', 'Accantonamenti')} (${data.compromisos?.length || 0})</h3>
          <button type="button" id="toggle-compromisos" class="btn btn-ghost btn-sm">${showCompromisos ? tr('Ocultar', 'Nascondi') : tr('Ver', 'Vedi')}</button>
        </div>
        ${
          showCompromisos
            ? (data.compromisos || [])
                .map(
                  (item) => `
                  <div class="list-item">
                    <div>
                      <strong>${esc(item.cuenta)}</strong>
                      <div class="hint">${esc(item.notas || '')}</div>
                    </div>
                    <strong>${fmtEur(item.saldo)}</strong>
                  </div>`
                )
                .join('')
            : `<p class="hint" style="margin:0;">${
                isAsd
                  ? tr('Tocá "Ver" para consultar fondos apartados (filas 6–10 de CAJA).', 'Tocca "Vedi" per consultare i fondi accantonati.')
                  : 'Tocá "Ver" para consultar fondos apartados.'
              }</p>`
        }
      </div>

      <div class="card">
        <div class="card-header">
          <h3 class="card-title">${tr('Últimos Movimientos', 'Ultimi Movimenti')}</h3>
          <span class="badge badge-gray">${(data.movimientos || []).length}</span>
        </div>
        ${
          (data.movimientos || []).length === 0
            ? `<p class="hint">${tr('Sin movimientos registrados.', 'Nessun movimento registrato.')}</p>`
            : (data.movimientos || [])
                .map((m, idx) => {
                  const pos = Number(m.importe) >= 0;
                  const pendingCls = m._pending ? (m._pendingDelete ? 'mov-pending mov-pending-delete' : 'mov-pending') : '';
                  const pendingBadge = m._pending
                    ? `<span class="badge badge-amber" style="margin-left:4px;">⏳ ${
                        m._inFlight
                          ? tr('Enviando...', 'Invio...')
                          : m._pendingDelete
                            ? tr('Eliminando...', 'Eliminazione...')
                            : tr('Subiendo', 'In coda')
                      }</span>`
                    : '';
                  return `
                    <div class="list-item ${pendingCls}" data-edit-mov="${idx}" style="cursor:pointer;">
                      <div style="min-width:0;flex:1;">
                        <strong style="display:block;font-size:0.9rem;">${esc(m.tipo)} ${pendingBadge}</strong>
                        <div class="hint">${esc(m.fecha)} · ${esc(m.alumno)} · <span class="badge badge-gray">${esc(m.metodo)}</span></div>
                      </div>
                      <span class="${pos ? 'amount-pos' : 'amount-neg'}" style="white-space:nowrap;">
                        ${pos ? '+' : ''}${fmtEur(m.importe)}
                      </span>
                    </div>
                  `;
                })
                .join('')
        }
      </div>
    `;

    bindEvents();
  }

  function renderAlertasHtml(alertas) {
    const groups = [
      { title: tr('Vencidos', 'Scaduti'), items: alertas.vencidos || [], badge: 'badge-red' },
      { title: tr('Vence este mes', 'Scade questo mese'), items: alertas.esteMes || [], badge: 'badge-amber' },
      { title: tr('Próximo mes', 'Prossimo mese'), items: alertas.proximoMes || [], badge: 'badge-blue' }
    ];
    const hasAny = groups.some((g) => g.items.length > 0);
    if (!hasAny) return `<p class="hint" style="margin:0;">${tr('Todas las cuotas al día.', 'Tutte le quote in regola.')}</p>`;

    return groups
      .filter((g) => g.items.length > 0)
      .map(
        (g) => `
        <div style="margin-top:8px;">
          <span class="badge ${g.badge}" style="margin-bottom:6px;">${g.title} (${g.items.length})</span>
          ${g.items
            .map((a) => {
              const title = a.nombre || a.alumno || '—';
              const integr = Array.isArray(a.alumnos) && a.alumnos.length > 1 ? ` (${a.alumnos.join(', ')})` : '';
              const cobro = a.cobro || a.proximoCobro || '—';
              const mod = a.modalidad ? ` · ${esc(a.modalidad)}` : '';
              return `
              <div class="list-item">
                <div>
                  <strong>${esc(title)}${esc(integr)}</strong>
                  <div class="hint">${esc(a.dojang)}${mod} · ${tr('Cobro:', 'Scad.:')} ${esc(cobro)}</div>
                </div>
                <div style="display:flex;gap:6px;flex-shrink:0;">
                  <button type="button" class="btn btn-outline btn-sm"
                    data-alert-wa="${esc(a.id || '')}"
                    data-alert-nombre="${esc(title)}"
                    data-alert-dojang="${esc(a.dojang || '')}"
                    data-alert-cobro="${esc(cobro)}">WA</button>
                  <button type="button" class="btn btn-primary btn-sm"
                    data-quick-pay="${esc(a.id || '')}"
                    data-alert-nombre="${esc(title)}"
                    data-alert-dojang="${esc(a.dojang || '')}">${tr('Cobrar', 'Incassa')}</button>
                </div>
              </div>`;
            })
            .join('')}
        </div>`
      )
      .join('');
  }

  function resolveStudentIdFromAlert(presetId, alertNombre, alertDojang) {
    if (presetId) return presetId;
    const list = data?.cuotasAlumnos || [];
    const rawName = String(alertNombre || '').trim();
    if (!rawName) return '';
    if (rawName.toLowerCase().startsWith('familia ')) {
      const fam = rawName.replace(/^familia\s+/i, '').trim().toLowerCase();
      const matchFam = list.find(
        (c) =>
          String(c.familia || '').trim().toLowerCase() === fam &&
          (!alertDojang || String(c.dojang || '').trim().toLowerCase() === alertDojang.toLowerCase())
      );
      if (matchFam) return matchFam.id;
    }
    const matchName = list.find(
      (c) => String(c.alumno || '').trim().toLowerCase() === rawName.toLowerCase()
    );
    return matchName ? matchName.id : '';
  }

  function bindEvents() {
    container.querySelector('#caja-open-sync')?.addEventListener('click', () => {
      playTap();
      ctx.openSyncPanel?.();
    });

    container.querySelector('#toggle-alertas')?.addEventListener('click', () => {
      showAlertas = !showAlertas;
      render();
    });

    container.querySelector('#toggle-compromisos')?.addEventListener('click', () => {
      showCompromisos = !showCompromisos;
      render();
    });

    container.querySelector('#caja-btn-ingreso')?.addEventListener('click', () => openMovementModal('INGRESO'));
    container.querySelector('#caja-btn-gasto')?.addEventListener('click', () => openMovementModal('GASTO'));
    container.querySelector('#caja-btn-ia')?.addEventListener('click', () => {
      playTap();
      const cuentas = getAccountsList(data);
      const alumnos = data?.cuotasAlumnos || [];
      const meta = {
        accounts: cuentas,
        currency: getProfile().currency || 'EUR',
        currencySymbol: getCurrencySymbol(),
        locale: getProfile().locale || 'it-IT',
        formalAddress: getProfile().formalAddress || 'vos'
      };

      const handleCajaAiResult = (aiData) => {
        const items = Array.isArray(aiData?.items) && aiData.items.length
          ? aiData.items
          : Array.isArray(aiData?.actions)
            ? aiData.actions.map((a) => ({
                kind: a.tool === 'RECORD_STUDENT_FEE' ? 'cuota' : a.isIncome ? 'ingreso' : 'gasto',
                amount: a.amount,
                account: a.account || a.metodo || cuentas[0],
                metodo: a.metodo || a.account || cuentas[0],
                concept: a.concept || '',
                studentId: a.studentId || '',
                studentName: a.studentName || '',
                notes: a.concept || ''
              }))
            : [];
        if (!items.length) {
          playError();
          const msg = aiData?.reply || tr('No se detectaron movimientos de Caja.', 'Nessun movimento rilevato.');
          ctx.toast(msg, 'warn');
          return { error: msg };
        }
        ctx.closeModal();
        if (items.length === 1) {
          const it = items[0];
          if (it.kind === 'cuota') {
            const matched = it.studentId ? alumnos.find((a) => a.id === it.studentId) : matchStudentByName(it.studentName, alumnos);
            openCuotaModal(matched?.id || '', it);
          } else {
            openMovementModal(it.kind === 'ingreso' ? 'INGRESO' : 'GASTO', it);
          }
        } else {
          openCajaBatchReviewModal(items);
        }
      };

      const runCajaAi = async ({ images = [], text = '', caption = '' }) => {
        const res = await callContextualAi({ context: 'caja', images, text, caption, statelessMeta: meta });
        if (res?.needsRedConnect) {
          openQuickRedAiConnectModal(ctx, async () => {
            const retryRes = await callContextualAi({ context: 'caja', images, text, caption, statelessMeta: meta });
            if (retryRes?.data) handleCajaAiResult(retryRes.data);
          });
          return;
        }
        return handleCajaAiResult(res?.data || {});
      };

      openContextualAiCaptureModal(ctx, {
        title: tr('Cargar Caja con IA', 'Carica Cassa con IA'),
        hint: tr(
          'Sacá foto a un ticket de gasto, comprobante de transferencia/Bizum o dictá el movimiento.',
          'Scatta una foto a uno scontrino, ricevuta di bonifico o detta il movimento.'
        ),
        voicePlaceholder: tr('Ej. Gasto 25 € efectivo material Dojang · o Cuota Rossi Lorenzo 50 € banco', 'Es. Uscita 25 € contanti materiale · o Quota Rossi Lorenzo 50 € bonifico'),
        allowExcel: false,
        onPhotos: (imgs, cap) => runCajaAi({ images: imgs, caption: cap }),
        onVoiceText: (txt) => runCajaAi({ text: txt })
      });
    });
    container.querySelector('#caja-btn-cuota')?.addEventListener('click', () => openCuotaModal(''));
    container.querySelector('#caja-btn-arqueo')?.addEventListener('click', openArqueoModal);

    container.querySelectorAll('[data-alert-wa]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        playTap();
        const nombre = btn.getAttribute('data-alert-nombre') || '';
        const cobro = btn.getAttribute('data-alert-cobro') || '';
        const resolvedId = resolveStudentIdFromAlert(
          btn.getAttribute('data-alert-wa'),
          nombre,
          btn.getAttribute('data-alert-dojang')
        );
        const resolved = await resolveStudentPhone(resolvedId, nombre);
        openWhatsAppModal(ctx, { ...resolved, periodo: cobro }, 'cuota');
      });
    });

    container.querySelectorAll('[data-quick-pay]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const resolvedId = resolveStudentIdFromAlert(
          btn.getAttribute('data-quick-pay'),
          btn.getAttribute('data-alert-nombre'),
          btn.getAttribute('data-alert-dojang')
        );
        openCuotaModal(resolvedId);
      });
    });

    container.querySelectorAll('[data-edit-mov]').forEach((el) => {
      el.addEventListener('click', () => {
        playTap();
        const idx = Number(el.getAttribute('data-edit-mov'));
        const mov = (data?.movimientos || [])[idx];
        if (!mov) return;

        if (mov._pending) {
          openPendingMovementModal(mov);
          return;
        }

        if (hasPendingForModule('caja') || getFailedItems('caja').length > 0) {
          playError();
          ctx.toast(
            tr(
              'Esperá unos segundos a que terminen de subir los movimientos pendientes antes de editar o eliminar filas anteriores.',
              'Attendi il caricamento dei movimenti in coda prima di modificare o eliminare righe precedenti.'
            ),
            'warn'
          );
          return;
        }

        openEditMovementModal(mov);
      });
    });
  }

  function openPendingMovementModal(mov) {
    const html = `
      <div class="form-stack">
        <div class="kv-item">
          <small>${mov._inFlight ? tr('Estado: enviándose al servidor', 'Stato: invio in corso') : tr('Estado: en cola para subir', 'Stato: in coda per l\'invio')}</small>
          <strong>${esc(mov.tipo)}</strong>
        </div>
        <div class="kv-grid">
          <div class="kv-item">
            <small>${tr('Importe', 'Importo')}</small>
            <strong>${Number(mov.importe) >= 0 ? '+' : ''}${fmtEur(mov.importe)}</strong>
          </div>
          <div class="kv-item">
            <small>${tr('Método', 'Metodo')}</small>
            <strong>${esc(mov.metodo || '—')}</strong>
          </div>
        </div>
        ${
          mov._inFlight
            ? `<div class="alert-box alert-blue">${tr('Este movimiento ya se está guardando en este instante. Esperá un segundo.', 'Questo movimento è in fase di salvataggio proprio ora. Attendi un secondo.')}</div>`
            : `<button type="button" id="pending-mov-cancel" class="btn btn-danger">${tr('Cancelar antes de subir', 'Annulla prima dell\'invio')}</button>`
        }
      </div>
    `;

    ctx.openModal(tr('Movimiento pendiente', 'Movimento in coda'), html, (modalEl) => {
      const cancelBtn = modalEl.querySelector('#pending-mov-cancel');
      cancelBtn?.addEventListener('click', async () => {
        await withSubmitLock(cancelBtn, async () => {
          const res = cancelPendingItem(mov._reqId);
          ctx.closeModal();
          if (res.ok) {
            playTap();
            ctx.toast(tr('Movimiento cancelado antes de subir. Saldo restaurado.', 'Movimento annullato prima dell\'invio. Saldo ripristinato.'), 'ok');
            render();
          } else {
            playError();
            ctx.toast(tr('Ya comenzó a enviarse al servidor.', 'Invio già avviato verso il server.'), 'warn');
          }
        });
      });
    });
  }

  function openEditMovementModal(mov) {
    const isAsd = isFeatureEnabled('asdCompliance');
    const metodos = getMetodosList();
    const metodoOptions =
      mov.metodo && !metodos.includes(mov.metodo)
        ? [mov.metodo, ...metodos]
        : metodos;

    const html = `
      <form id="edit-mov-form" class="form-stack">
        <div class="kv-item">
          <small>${tr('Registro original', 'Voce originale')} (#${esc(mov.row)})</small>
          <strong>${esc(mov.fecha)} · ${esc(mov.alumno)}</strong>
        </div>
        <div class="field">
          <label for="emov-tipo">${tr('Tipo / Concepto', 'Tipo / Causale')}</label>
          <input id="emov-tipo" type="text" required value="${esc(mov.tipo)}">
        </div>
        <div class="grid-2">
          <div class="field">
            <label for="emov-importe">${tr('Importe', 'Importo')} (${esc(getCurrencySymbol())}, ${tr('negativo si egreso', 'negativo se uscita')})</label>
            <input id="emov-importe" type="number" step="0.01" inputmode="decimal" required value="${esc(mov.importe)}">
          </div>
          <div class="field">
            <label for="emov-metodo">${tr('Método', 'Metodo')}</label>
            <select id="emov-metodo">
              ${metodoOptions.map((m) => `<option value="${esc(m)}" ${mov.metodo === m ? 'selected' : ''}>${esc(m)}</option>`).join('')}
            </select>
          </div>
        </div>
        <div class="field">
          <label for="emov-detalle">${tr('Detalle', 'Dettaglio')}</label>
          <input id="emov-detalle" type="text" value="${esc(mov.detalle || '')}">
        </div>
        <label style="display:flex;align-items:center;gap:8px;font-weight:600;font-size:0.86rem;">
          <input id="emov-adj" type="checkbox" checked>
          ${tr('Ajustar saldo correspondiente en Caja', 'Aggiorna saldo corrispondente in Cassa')}
        </label>
        <div class="grid-2">
          <button type="submit" class="btn btn-primary">${tr('Guardar Cambios', 'Salva Modifiche')}</button>
          <button type="button" id="emov-delete-btn" class="btn btn-danger">${tr('Eliminar', 'Elimina')}</button>
        </div>
      </form>
    `;

    ctx.openModal(tr('Editar / Eliminar Movimiento', 'Modifica / Elimina Movimento'), html, (modalEl) => {
      const formEl = modalEl.querySelector('#edit-mov-form');
      formEl?.addEventListener('submit', async (e) => {
        e.preventDefault();
        await withSubmitLock(formEl, async () => {
          const payload = {
            row: mov.row,
            origFecha: mov.fecha,
            origTipo: mov.tipo,
            tipo: modalEl.querySelector('#emov-tipo').value.trim(),
            importe: Number(modalEl.querySelector('#emov-importe').value),
            metodo: modalEl.querySelector('#emov-metodo').value,
            detalle: modalEl.querySelector('#emov-detalle').value.trim(),
            adjustCaja: modalEl.querySelector('#emov-adj').checked
          };
          enqueueAndSync('PWA_CAJA_EDIT_MOVEMENT', payload, `Editar mov. #${mov.row}`, {
            module: 'caja',
            coalesceKey: `caja_edit:${mov.row}`
          });
          ctx.closeModal();
          playSuccess();
          ctx.toast(tr('Cambio aplicado (subiendo en segundo plano).', 'Modifica applicata (invio in corso).'), 'ok');
          render();
        });
      });

      const delBtn = modalEl.querySelector('#emov-delete-btn');
      delBtn?.addEventListener('click', async () => {
        await withSubmitLock(delBtn, async () => {
          const adj = modalEl.querySelector('#emov-adj').checked;
          const confirmTxt = isAsd
            ? tr('¿Eliminar este movimiento de MOVIMENTI?', 'Eliminare questo movimento da MOVIMENTI?')
            : '¿Eliminar este movimiento?';
          if (typeof window !== 'undefined' && !window.confirm(confirmTxt)) {
            return;
          }
          enqueueAndSync(
            'PWA_CAJA_DELETE_MOVEMENT',
            { row: mov.row, origFecha: mov.fecha, origTipo: mov.tipo, adjustCaja: adj },
            `Eliminar mov. #${mov.row}`,
            { module: 'caja', coalesceKey: `caja_del:${mov.row}` }
          );
          ctx.closeModal();
          playSuccess();
          ctx.toast(tr('Eliminación en curso (subiendo en segundo plano).', 'Eliminazione in coda (invio in corso).'), 'ok');
          render();
        });
      });
    });
  }

  function openCajaBatchReviewModal(items) {
    const cuentas = getAccountsList(data);
    const metodos = getMetodosList();
    const alumnos = data?.cuotasAlumnos || [];
    const cur = getCurrencySymbol();
    const planes = data?.planesActivos || [];
    const defaultPlanCode = planes[0]?.codigo || 'MENSUAL';

    const rowsHtml = items.map((it, idx) => {
      const matched = it.kind === 'cuota'
        ? (it.studentId ? alumnos.find((a) => a.id === it.studentId) : matchStudentByName(it.studentName, alumnos))
        : null;
      return `
        <div class="ai-batch-card" data-batch-idx="${idx}">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
            <label style="display:flex;align-items:center;gap:6px;font-weight:700;font-size:0.86rem;">
              <input type="checkbox" class="cb-keep" checked>
              <span>#${idx + 1}</span>
            </label>
            <select class="cb-kind" style="max-width:140px;">
              <option value="gasto" ${it.kind === 'gasto' ? 'selected' : ''}>Gasto</option>
              <option value="ingreso" ${it.kind === 'ingreso' ? 'selected' : ''}>Ingreso</option>
              <option value="cuota" ${it.kind === 'cuota' ? 'selected' : ''}>Cobro cuota</option>
            </select>
          </div>
          <div class="grid-2">
            <div class="field" style="margin:0;">
              <label>Monto (${esc(cur)})</label>
              <input type="number" step="0.01" min="0.01" class="cb-amount" value="${Number(it.amount || 0)}">
            </div>
            <div class="field" style="margin:0;">
              <label>Cuenta / Método</label>
              <select class="cb-account">
                ${[...new Set([...cuentas, ...metodos])].map((a) => `<option value="${esc(a)}" ${(it.account === a || it.metodo === a) ? 'selected' : ''}>${esc(a)}</option>`).join('')}
              </select>
            </div>
          </div>
          <div class="field cb-stu-wrap ${it.kind === 'cuota' ? '' : 'hidden'}" style="margin:0;">
            <label>Alumno</label>
            <select class="cb-student">
              <option value="">— Elegir alumno —</option>
              ${alumnos.map((a) => `<option value="${esc(a.id)}" ${matched?.id === a.id ? 'selected' : ''}>${esc(a.alumno)} (${esc(a.id)})</option>`).join('')}
            </select>
          </div>
          <div class="field" style="margin:0;">
            <label>Concepto</label>
            <input type="text" class="cb-concept" value="${esc(it.concept || '')}">
          </div>
        </div>
      `;
    }).join('');

    ctx.openModal(tr('Revisar movimientos IA', 'Controlla movimenti IA'), `
      <form id="caja-batch-form" class="form-stack">
        <div class="ai-prefill-banner">✨ ${tr(`Se detectaron ${items.length} movimientos. Revisá y confirmá.`, `Rilevati ${items.length} movimenti. Controlla e conferma.`)}</div>
        ${rowsHtml}
        <button type="submit" class="btn btn-primary btn-lg">${tr('Guardar seleccionados', 'Salva selezionati')}</button>
      </form>
    `, (modalEl) => {
      modalEl.querySelectorAll('.cb-kind').forEach((sel) => {
        sel.addEventListener('change', () => {
          const card = sel.closest('.ai-batch-card');
          card?.querySelector('.cb-stu-wrap')?.classList.toggle('hidden', sel.value !== 'cuota');
        });
      });

      modalEl.querySelector('#caja-batch-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        let saved = 0;
        modalEl.querySelectorAll('.ai-batch-card').forEach((card) => {
          if (!card.querySelector('.cb-keep')?.checked) return;
          const kind = card.querySelector('.cb-kind')?.value || 'gasto';
          const amount = Number(card.querySelector('.cb-amount')?.value || 0);
          const acc = card.querySelector('.cb-account')?.value || cuentas[0];
          const concept = card.querySelector('.cb-concept')?.value.trim() || 'Movimiento IA';
          if (amount <= 0) return;
          if (kind === 'cuota') {
            const alumnoId = card.querySelector('.cb-student')?.value || '';
            if (!alumnoId) return;
            const al = alumnos.find((a) => a.id === alumnoId);
            enqueueAndSync('PWA_REGISTER_ABBONAMENTO', {
              alumnoId,
              planCode: defaultPlanCode,
              tier: 'ind',
              metodo: acc,
              montoCustom: amount,
              dobokSize: '',
              notas: concept
            }, `Cuota ${al?.alumno || alumnoId} (${amount}${cur})`, { module: 'caja' });
            saved += 1;
          } else {
            const tipo = kind === 'ingreso' ? 'INGRESO' : 'GASTO';
            enqueueAndSync('PWA_CAJA_MOVEMENT', {
              tipo,
              cuenta: acc,
              monto: amount,
              concepto: concept,
              metodo: acc,
              sede: getProfile().sedes?.[0] || 'Dojang'
            }, `${tipo} ${amount}${cur} · ${concept}`, { module: 'caja' });
            saved += 1;
          }
        });
        if (!saved) {
          playError();
          ctx.toast(tr('Revisá que haya al menos un movimiento válido (y alumno elegido en cuotas).', 'Controlla che ci sia almeno un movimento valido.'), 'warn');
          return;
        }
        ctx.closeModal();
        playCash();
        ctx.toast(tr(`${saved} movimiento(s) guardado(s) en Caja.`, `${saved} movimenti salvati in Cassa.`), 'ok');
        render();
      });
    });
  }

  function openMovementModal(tipo, prefill = null) {
    const isIngreso = tipo === 'INGRESO';
    const cuentas = getAccountsList(data);
    const sedes = getProfile().sedes || ['Dojang'];
    const cur = getCurrencySymbol();
    const isAsd = isFeatureEnabled('asdCompliance');
    const canEditPlans = isCloudflareBackendUrl() && getProfile().currency === 'EUR';
    const preAccount = prefill?.account && cuentas.includes(prefill.account) ? prefill.account : cuentas[0];
    const html = `
      <form id="mov-form" class="form-stack">
        ${prefill ? `<div class="ai-prefill-banner">✨ ${tr('Datos leídos por IA — revisá y confirmá.', 'Dati letti dall\'IA — controlla e conferma.')}</div>` : ''}
        <div class="field">
          <label for="mov-cuenta">${tr('Cuenta', 'Conto')}</label>
          <select id="mov-cuenta">
            ${cuentas.map((c) => `<option value="${esc(c)}" ${c === preAccount ? 'selected' : ''}>${esc(c)}</option>`).join('')}
          </select>
        </div>
        <div class="field">
          <label for="mov-monto">${tr('Monto', 'Importo')} (${esc(cur)})</label>
          <input id="mov-monto" type="number" step="0.01" min="0.01" inputmode="decimal" required value="${prefill?.amount ? Number(prefill.amount) : ''}" placeholder="${cur === '$' ? 'Ej. 15000' : 'Es. 55'}">
        </div>
        <div class="field">
          <label for="mov-concepto">${tr('Concepto', 'Causale')}</label>
          <input id="mov-concepto" type="text" required value="${esc(prefill?.concept || '')}" placeholder="${isIngreso ? tr('Ej. Venta camiseta', 'Es. Vendita t-shirt') : tr('Ej. Alquiler sala', 'Es. Affitto palestra')}">
        </div>
        <div class="field">
          <label for="mov-sede">Sede</label>
          <select id="mov-sede">
            ${isAsd ? '<option value="Arezzo">Arezzo (General)</option>' : '<option value="Dojang">General</option>'}
            ${sedes.map((s) => `<option value="${esc(s)}">${esc(s)}</option>`).join('')}
          </select>
        </div>
        <button type="submit" class="btn ${isIngreso ? 'btn-success' : 'btn-danger'} btn-lg">
          ${isIngreso ? tr('Confirmar Ingreso', 'Conferma Entrata') : tr('Confirmar Gasto', 'Conferma Uscita')}
        </button>
      </form>
    `;

    ctx.openModal(isIngreso ? tr('Registrar Ingreso', 'Registra Entrata') : tr('Registrar Gasto', 'Registra Uscita'), html, (modalEl) => {
      const formEl = modalEl.querySelector('#mov-form');
      formEl?.addEventListener('submit', async (e) => {
        e.preventDefault();
        await withSubmitLock(formEl, async () => {
          const cuenta = modalEl.querySelector('#mov-cuenta').value;
          const monto = Number(modalEl.querySelector('#mov-monto').value);
          const concepto = modalEl.querySelector('#mov-concepto').value.trim();
          const sede = modalEl.querySelector('#mov-sede').value;
          const metodo = isAsd
            ? cuenta === 'Efectivo'
              ? 'Contanti'
              : cuenta === 'Cuenta ASD'
                ? 'Conto ASD'
                : 'Banco Personal'
            : cuenta;

          const fp = `MOV|${tipo}|${cuenta}|${monto}|${concepto.toLowerCase()}`;
          if (isRecentDuplicateFingerprint(fp)) {
            const okDup =
              typeof window === 'undefined' ||
              window.confirm(
                tr(
                  `Ya cargaste hace menos de 2 minutos un ${tipo} igual (${monto}${cur} · "${concepto}"). ¿Confirmás que es otro distinto y querés cargarlo igual?`,
                  `Hai già inserito meno di 2 minuti fa un movimento uguale (${monto}${cur} · "${concepto}"). Confermi di volerlo registrare di nuovo?`
                )
              );
            if (!okDup) return;
          }

          recordRecentFingerprint(fp);
          enqueueAndSync(
            'PWA_CAJA_MOVEMENT',
            { tipo, cuenta, monto, concepto, metodo, sede },
            `${tipo} ${monto}${cur} · ${concepto}`,
            { module: 'caja', meta: { cuenta, monto, concepto } }
          );

          ctx.closeModal();
          if (isIngreso) playCash();
          else playSuccess();
          ctx.toast(tr('Guardado en Caja (subiendo en segundo plano).', 'Salvato in Cassa (invio in corso).'), 'ok');
          render();
        });
      });
    });
  }

  function openCuotaModal(preselectedId = '', prefill = null) {
    const alumnos = data?.cuotasAlumnos || [];
    const planes = data?.planesActivos || [];
    const metodos = getMetodosList();
    const cur = getCurrencySymbol();
    const isAsd = isFeatureEnabled('asdCompliance');
    const canEditPlans = isCloudflareBackendUrl() && getProfile().currency === 'EUR';
    const matchedPre = !preselectedId && prefill?.studentName ? matchStudentByName(prefill.studentName, alumnos) : null;
    const effectiveSelectedId = preselectedId || matchedPre?.id || '';
    const preMetodo = prefill?.metodo || prefill?.account || '';

    const html = `
      <form id="cuota-form" class="form-stack">
        ${prefill ? `<div class="ai-prefill-banner">✨ ${effectiveSelectedId ? tr('Comprobante leído por IA — revisá y registrá.', 'Ricevuta letta dall\'IA — controlla e registra.') : tr('Comprobante leído por IA — elegí el alumno abajo y registrá.', 'Ricevuta letta dall\'IA — scegli l\'allievo sotto e registra.')}</div>` : ''}
        <div class="field">
          <label for="cuota-alumno">${tr('Alumno', 'Allievo')}</label>
          <select id="cuota-alumno" required>
            <option value="">${tr('Seleccionar alumno...', 'Seleziona allievo...')}</option>
            ${alumnos
              .map(
                (a) =>
                  `<option value="${esc(a.id)}" ${a.id === effectiveSelectedId ? 'selected' : ''}>${esc(a.alumno)} (${esc(a.id)})</option>`
              )
              .join('')}
          </select>
        </div>

        <div class="field">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
            <label for="cuota-plan" style="margin:0;">${isAsd ? tr('Plan / Abbonamento', 'Piano / Abbonamento') : 'Plan / Pack'}</label>
            ${canEditPlans ? `<button type="button" id="cuota-edit-plans-btn" class="btn btn-ghost btn-sm" style="padding:4px 8px;">⚙️ Editar planes</button>` : ''}
          </div>
          <select id="cuota-plan" required>
            ${planes
              .map(
                (p) =>
                  `<option value="${esc(p.codigo)}">${esc(isAsd ? (p.nombreIt || p.nombre) : (p.nombre || p.nombreIt))} — ${p.precioInd}${cur}</option>`
              )
              .join('')}
          </select>
        </div>

        <div class="grid-2">
          <div class="field">
            <label for="cuota-tier">${tr('Tarifa', 'Tariffa')}</label>
            <select id="cuota-tier">
              <option value="ind">${tr('Individual', 'Individuale')}</option>
              <option value="fam2">${tr('Familia 2', 'Famiglia 2')}</option>
              <option value="fam3">${tr('Familia 3+', 'Famiglia 3+')}</option>
            </select>
          </div>
          <div class="field">
            <label for="cuota-monto">${tr('Importe', 'Importo')} (${esc(cur)})</label>
            <input id="cuota-monto" type="number" step="0.01" inputmode="decimal">
          </div>
        </div>

        <div class="field">
          <label for="cuota-metodo">${tr('Medio de pago', 'Metodo di pagamento')}</label>
          <select id="cuota-metodo">
            ${metodos.map((m) => `<option value="${esc(m)}" ${m === preMetodo ? 'selected' : ''}>${esc(m)}</option>`).join('')}
          </select>
        </div>

        <div id="cuota-dobok-group" class="field hidden">
          <label for="cuota-dobok-size">${tr('Talle Dobok (opcional)', 'Taglia Dobok (opzionale)')}</label>
          <input id="cuota-dobok-size" type="text" placeholder="${tr('Ej. 140 cm / 170 cm', 'Es. 140 cm / 170 cm')}">
        </div>

        <div id="cuota-warnings"></div>

        <div class="field">
          <label for="cuota-notas">${tr('Notas (opcional)', 'Note (opzionale)')}</label>
          <input id="cuota-notas" type="text" value="${esc(prefill?.notes || prefill?.concept || '')}" placeholder="${tr('Ej. Pago en clase', 'Es. Pagato a lezione')}">
        </div>

        <button type="submit" class="btn btn-primary btn-lg">${tr('Registrar Cobro', 'Registra Pagamento')}</button>
      </form>
    `;

    ctx.openModal(tr('Cobrar Cuota / Pack', 'Incassa Quota / Pack'), html, (modalEl) => {
      const formEl = modalEl.querySelector('#cuota-form');
      const planSel = modalEl.querySelector('#cuota-plan');
      const tierSel = modalEl.querySelector('#cuota-tier');
      const montoInput = modalEl.querySelector('#cuota-monto');
      const metodoSel = modalEl.querySelector('#cuota-metodo');
      const dobokGroup = modalEl.querySelector('#cuota-dobok-group');
      const dobokSizeInput = modalEl.querySelector('#cuota-dobok-size');
      const warningsEl = modalEl.querySelector('#cuota-warnings');

      function syncPlanDetails() {
        const plan = planes.find((p) => p.codigo === planSel.value);
        const tier = tierSel.value;
        if (plan) {
          const price = tier === 'fam3' ? plan.precioFam3 : tier === 'fam2' ? plan.precioFam2 : plan.precioInd;
          montoInput.value = price;
        }
        const includesDobok = planHasDobok(plan);
        dobokGroup.classList.toggle('hidden', !includesDobok);
        const notes = [];
        if (includesDobok) {
          notes.push(
            `<div class="alert-box alert-blue">${
              isAsd
                ? tr('Incluye Dobok: se desdobla en 2 líneas en MOVIMENTI y suma 1 a STOCK In Arrivo.', 'Include Dobok: registrato in 2 righe nei Movimenti e +1 in Arrivo.')
                : 'Incluye Dobok en el pack (podés anotar el talle abajo).'
            }</div>`
          );
        }
        if (metodoSel.value === 'Recepción Gym') {
          notes.push(`<div class="alert-box alert-amber">${tr('Recepción Gym: actualiza CUOTAS y MOVIMENTI sin sumar al saldo de CAJA.', 'Reception Gym: aggiorna Quote e Movimenti senza sommare al saldo Cassa.')}</div>`);
        }
        warningsEl.innerHTML = notes.join('');
      }

      planSel.addEventListener('change', syncPlanDetails);
      tierSel.addEventListener('change', syncPlanDetails);
      metodoSel.addEventListener('change', syncPlanDetails);
      syncPlanDetails();
      if (prefill?.amount && Number(prefill.amount) > 0) {
        montoInput.value = Number(prefill.amount);
      }

      modalEl.querySelector('#cuota-edit-plans-btn')?.addEventListener('click', () => {
        playTap();
        const curStudent = modalEl.querySelector('#cuota-alumno')?.value || preselectedId;
        openPaymentPlansModal(ctx, {
          onSaved: async (savedData) => {
            if (Array.isArray(savedData?.planesActivos)) {
              serverData = {
                ...(serverData || {}),
                planes: savedData.planesActivos,
                planesActivos: savedData.planesActivos
              };
              setModuleCache('caja', serverData);
              render();
            } else {
              await loadRemote(true);
            }
            openCuotaModal(curStudent);
          }
        });
      });

      formEl?.addEventListener('submit', async (e) => {
        e.preventDefault();
        await withSubmitLock(formEl, async () => {
          const alumnoId = modalEl.querySelector('#cuota-alumno').value;
          const alumnoObj = alumnos.find((a) => a.id === alumnoId);
          const alumnoNombre = alumnoObj?.alumno || alumnoId;
          const planCode = planSel.value;
          const tier = tierSel.value;
          const metodo = metodoSel.value;
          const montoCustom = montoInput.value;
          const dobokSize = dobokGroup.classList.contains('hidden') ? '' : dobokSizeInput.value.trim();
          const notas = modalEl.querySelector('#cuota-notas').value.trim();

          const fp = `CUOTA|${alumnoId}|${planCode}|${montoCustom}|${metodo}`;
          if (isRecentDuplicateFingerprint(fp)) {
            const okDup =
              typeof window === 'undefined' ||
              window.confirm(
                tr(
                  `Ya cobraste hace menos de 2 minutos una cuota igual a ${alumnoNombre} (${montoCustom}${cur}). ¿Confirmás que querés cobrarla de nuevo?`,
                  `Hai già incassato meno di 2 minuti fa una quota uguale per ${alumnoNombre} (${montoCustom}${cur}). Confermi di volerla registrare di nuovo?`
                )
              );
            if (!okDup) return;
          }

          recordRecentFingerprint(fp);
          enqueueAndSync(
            'PWA_REGISTER_ABBONAMENTO',
            { alumnoId, planCode, tier, metodo, montoCustom, dobokSize, notas },
            `Cuota ${alumnoNombre} (${montoCustom}${cur})`,
            { module: 'caja', meta: { alumnoNombre, monto: Number(montoCustom || 0) } }
          );

          ctx.closeModal();
          playCash();
          ctx.toast(tr('Cobro registrado (subiendo en segundo plano).', 'Pagamento registrato (invio in corso).'), 'ok');
          render();
        });
      });
    });
  }

  function openArqueoModal() {
    const cuentas = getAccountsList(data);
    const cur = getCurrencySymbol();
    const pendingCajaCount = getPendingItems('caja').length + getFailedItems('caja').length;

    const html = `
      <form id="arqueo-form" class="form-stack">
        ${
          pendingCajaCount > 0
            ? `<div class="alert-box alert-amber">
                 <div>${tr(`Hay ${pendingCajaCount} movimiento(s) de Caja pendientes de subir. Sincronizá antes de arquear para no desfasar el saldo.`, `Ci sono ${pendingCajaCount} movimenti di Cassa in attesa. Sincronizza prima della verifica per evitare differenze.`)}</div>
                 <button type="button" id="arq-sync-first" class="btn btn-primary btn-sm" style="margin-top:8px;">${tr('Sincronizar ahora', 'Sincronizza ora')}</button>
               </div>`
            : ''
        }
        <div class="field">
          <label for="arq-cuenta">${tr('Cuenta a arquear', 'Conto da verificare')}</label>
          <select id="arq-cuenta" ${pendingCajaCount > 0 ? 'disabled' : ''}>
            ${cuentas.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join('')}
          </select>
        </div>
        <div id="arq-diff-info" class="alert-box alert-blue"></div>
        <div class="field">
          <label for="arq-saldo">${tr('Saldo real contado', 'Saldo reale contato')} (${esc(cur)})</label>
          <input id="arq-saldo" type="number" step="0.01" inputmode="decimal" required ${pendingCajaCount > 0 ? 'disabled' : ''}>
        </div>
        <div class="field">
          <label for="arq-nota">${tr('Motivo / Nota', 'Motivo / Nota')}</label>
          <input id="arq-nota" type="text" placeholder="${tr('Ej. Arqueo cierre semana', 'Es. Verifica chiusura settimana')}" ${pendingCajaCount > 0 ? 'disabled' : ''}>
        </div>
        <button type="submit" class="btn btn-amber btn-lg" ${pendingCajaCount > 0 ? 'disabled' : ''}>${tr('Aplicar Arqueo', 'Applica Verifica')}</button>
      </form>
    `;

    ctx.openModal(tr('Arqueo Exacto de Caja', 'Verifica Esatta Cassa'), html, (modalEl) => {
      const formEl = modalEl.querySelector('#arqueo-form');
      const cuentaSel = modalEl.querySelector('#arq-cuenta');
      const saldoInput = modalEl.querySelector('#arq-saldo');
      const infoEl = modalEl.querySelector('#arq-diff-info');
      const syncFirstBtn = modalEl.querySelector('#arq-sync-first');

      syncFirstBtn?.addEventListener('click', async () => {
        await withSubmitLock(syncFirstBtn, async () => {
          playTap();
          const res = await flushQueue({ force: true });
          await loadRemote(true);
          if (res.remaining === 0 && res.failedCount === 0) {
            playSuccess();
            ctx.closeModal();
            openArqueoModal();
          } else {
            playError();
            ctx.toast(tr('Todavía quedan pendientes o avisos. Revisá la cola.', 'Ci sono ancora movimenti in coda o con avviso.'), 'warn');
          }
        });
      });

      function updateDiff() {
        const cuenta = cuentaSel.value;
        const actual = Number(data.cuentas?.[cuenta] || 0);
        const real = Number(saldoInput.value);
        if (saldoInput.value === '' || Number.isNaN(real)) {
          infoEl.textContent = `${tr('Saldo actual en sistema:', 'Saldo attuale a sistema:')} ${fmtEur(actual)}`;
        } else {
          const diff = real - actual;
          infoEl.textContent = `${tr('Sistema:', 'Sistema:')} ${fmtEur(actual)} → ${tr('Ajuste automático:', 'Rettifica automatica:')} ${diff >= 0 ? '+' : ''}${fmtEur(diff)}`;
        }
      }

      cuentaSel.addEventListener('change', () => {
        saldoInput.value = Number(data.cuentas?.[cuentaSel.value] || 0);
        updateDiff();
      });
      saldoInput.addEventListener('input', updateDiff);
      saldoInput.value = Number(data.cuentas?.[cuentaSel.value] || 0);
      updateDiff();

      formEl?.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (getPendingItems('caja').length + getFailedItems('caja').length > 0) {
          playError();
          ctx.toast(tr('Sincronizá los pendientes antes de aplicar el arqueo.', 'Sincronizza la coda prima di applicare la verifica.'), 'warn');
          return;
        }
        await withSubmitLock(formEl, async () => {
          const cuenta = cuentaSel.value;
          const saldoReal = Number(saldoInput.value);
          const nota = modalEl.querySelector('#arq-nota').value.trim();

          enqueueAndSync(
            'PWA_CAJA_SET_EXACT',
            { cuenta, saldoReal, nota },
            `Arqueo ${cuenta} (${saldoReal}${cur})`,
            { module: 'caja', meta: { cuenta, saldoReal } }
          );
          ctx.closeModal();
          playSuccess();
          ctx.toast(tr('Arqueo aplicado (subiendo en segundo plano).', 'Verifica applicata (invio in corso).'), 'ok');
          render();
        });
      });
    });
  }

  async function loadRemote(force = false) {
    if (!isAlive()) return;
    if (!force && serverData && isModuleCacheFresh('caja', 30000) && !hasPendingForModule('caja')) {
      render();
      ctx.setSubtitle(tr('Actualizado recientemente', 'Aggiornato di recente'));
      return;
    }
    try {
      const res = await callApi('PWA_GET_CAJA', { limitMovements: 40 });
      if (!isAlive()) return;
      serverData = res.data;
      setModuleCache('caja', serverData);
      render();
      ctx.setSubtitle(tr('Actualizado ahora', 'Aggiornato ora'));
    } catch (err) {
      if (!isAlive()) return;
      if (serverData) {
        render();
        ctx.setSubtitle(tr('Usando caché local', 'Cache locale'));
      } else {
        container.innerHTML = `<div class="card"><div class="alert-box alert-red">${esc(err.message)}</div></div>`;
      }
    }
  }

  const unsubQueue = subscribeQueueChange(() => {
    if (isAlive()) render();
  });
  const unsubSync = subscribeSyncComplete((info) => {
    if (isAlive() && info.modules.includes('caja')) {
      loadRemote(true);
    }
  });

  render();
  await loadRemote(false);

  return {
    refresh: () => loadRemote(true),
    destroy: () => {
      destroyed = true;
      unsubQueue();
      unsubSync();
    }
  };
}
