import { callApi } from '../api.js';
import { tr } from '../i18n.js';
import { formatMoney, getProfile, isCloudflareBackendUrl, isFeatureEnabled, isUsted } from '../profile.js';
import {
  cancelPendingItem,
  enqueueAndSync,
  flushQueue,
  getFailedItems,
  getPendingItems,
  subscribeQueueChange,
  subscribeSyncComplete,
  withSubmitLock
} from '../offlineQueue.js';
import { getModuleCache, setModuleCache } from '../storage.js';
import { playCash, playError, playSuccess, playTap, playToggle } from '../sound.js';

function esc(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtArs(n) {
  return formatMoney(n, { currency: 'ARS' });
}

function fmtEur(n) {
  return formatMoney(n, { currency: 'EUR' });
}

function todayDdMmYyyy() {
  const d = new Date();
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  return `${dd}/${mm}/${d.getFullYear()}`;
}

function cloneInternacionalBase(base) {
  return {
    updatedAt: base?.updatedAt || '',
    saldoPablo:
      base?.saldoPablo === null
        ? null
        : {
            devengado: Number(base?.saldoPablo?.devengado || 0),
            pagado: Number(base?.saldoPablo?.pagado || 0),
            pendiente: Number(base?.saldoPablo?.pendiente || 0),
            notas: String(base?.saldoPablo?.notas || '')
          },
    saldoTomas: {
      devengado: Number(base?.saldoTomas?.devengado || 0),
      pagado: Number(base?.saldoTomas?.pagado || 0),
      pendiente: Number(base?.saldoTomas?.pendiente || 0),
      notas: String(base?.saldoTomas?.notas || '')
    },
    eurEmanuel: {
      total: Number(base?.eurEmanuel?.total || 0),
      pagado: Number(base?.eurEmanuel?.pagado || 0),
      saldo: Number(base?.eurEmanuel?.saldo || 0)
    },
    eurProveedor: {
      total: Number(base?.eurProveedor?.total || 0),
      pagado: Number(base?.eurProveedor?.pagado || 0),
      saldo: Number(base?.eurProveedor?.saldo || 0)
    },
    eurCruces: {
      total: Number(base?.eurCruces?.total || 0),
      pagado: Number(base?.eurCruces?.pagado || 0),
      saldo: Number(base?.eurCruces?.saldo || 0)
    },
    movimientosArg: Array.isArray(base?.movimientosArg) ? base.movimientosArg.map((m) => ({ ...m })) : [],
    pedidosEuropa: Array.isArray(base?.pedidosEuropa) ? base.pedidosEuropa.map((p) => ({ ...p })) : [],
    stockLibre: Array.isArray(base?.stockLibre) ? base.stockLibre.map((s) => ({ ...s })) : [],
    paises: Array.isArray(base?.paises) ? base.paises.map((c) => ({ ...c })) : [],
    access: base?.access && typeof base.access === 'object' ? { ...base.access } : null
  };
}

function applyPendingInternacionalOverlay(base) {
  if (!base) return null;
  const pending = getPendingItems('internacional');
  if (!pending.length) return base;

  const next = cloneInternacionalBase(base);

  for (const item of pending) {
    const p = item.payload || {};

    if (item.action === 'PWA_INT_ADD_ARG_MOVEMENT') {
      const aFavor = Number(p.montoAFavor || 0);
      const pagado = Number(p.montoPagado || 0);
      const isTomas = next.saldoPablo === null || String(p.beneficiario || '').toLowerCase() === 'tomas';
      const targetSaldo = isTomas ? next.saldoTomas : next.saldoPablo;
      if (targetSaldo) {
        targetSaldo.devengado += aFavor;
        targetSaldo.pagado += pagado;
        targetSaldo.pendiente = targetSaldo.devengado - targetSaldo.pagado;
      }

      next.movimientosArg.unshift({
        _pending: true,
        _reqId: item.reqId,
        _inFlight: item.inFlight,
        row: null,
        fecha: p.fecha || todayDdMmYyyy(),
        beneficiario: isTomas ? 'Sabonim Tomás Martini (España)' : 'Sabonim Pablo (Italia)',
        concepto: p.concepto || '',
        aFavor,
        pagado,
        saldo: aFavor - pagado,
        estado: p.estado || (pagado > 0 && aFavor === 0 ? 'Cobrado' : 'Pendiente'),
        notas: p.notas || ''
      });
    } else if (item.action === 'PWA_INT_ADD_PEDIDO_EU') {
      const total = Number(p.total || 0);
      const pagado = Number(p.pagado || 0);
      const prov = String(p.proveedor || '');
      let bucket = next.eurProveedor;
      if (/emanuel/i.test(prov)) bucket = next.eurEmanuel;
      else if (/cruce/i.test(prov)) bucket = next.eurCruces;

      bucket.total += total;
      bucket.pagado += pagado;
      bucket.saldo = Math.round((bucket.total - bucket.pagado) * 100) / 100;

      next.pedidosEuropa.unshift({
        _pending: true,
        _reqId: item.reqId,
        _inFlight: item.inFlight,
        row: null,
        fecha: p.fecha || todayDdMmYyyy(),
        responsable:
          p.responsable === 'tomas'
            ? 'Sabonim Tomás Martini'
            : p.responsable === 'emanuel'
              ? 'Sabomnim Emanuel Fernández'
              : 'Sabonim Pablo Gil',
        proveedor: prov || 'Proveedor Europeo',
        categoria: p.categoria || 'Otros',
        detalle: p.detalle || '',
        estado: p.estado || 'Pedido',
        total,
        pagado,
        saldo: Math.round((total - pagado) * 100) / 100,
        notas: p.notas || ''
      });
    } else if (item.action === 'PWA_INT_UPDATE_STOCK_EU') {
      const rowNum = Number(p.row || 0);
      const target = rowNum > 0 ? next.stockLibre.find((s) => Number(s.row) === rowNum) : null;
      if (target) {
        if (p.setAbsolute !== null && p.setAbsolute !== undefined) {
          target.cantidad = Math.max(0, Number(p.setAbsolute || 0));
        } else {
          target.cantidad = Math.max(0, Number(target.cantidad || 0) + Number(p.delta || 0));
        }
        target._pending = true;
        target._reqId = item.reqId;
        target._inFlight = item.inFlight;
      } else {
        const qty =
          p.setAbsolute !== null && p.setAbsolute !== undefined
            ? Math.max(0, Number(p.setAbsolute || 0))
            : Math.max(0, Number(p.delta || 0));
        next.stockLibre.unshift({
          _pending: true,
          _reqId: item.reqId,
          _inFlight: item.inFlight,
          row: null,
          pais: p.pais || 'Italia - Arezzo',
          categoria: p.categoria || 'Dobok',
          item: p.item || 'Nuevo artículo',
          talle: p.talle || '',
          cantidad: qty,
          origen: p.origen || '',
          notas: p.notas || ''
        });
      }
    }
  }

  return next;
}

function estadoArgBadge(estado) {
  const s = String(estado || '').toLowerCase();
  if (s.includes('cobrad') || s.includes('pagad')) return 'badge-green';
  if (s.includes('parcial')) return 'badge-amber';
  return 'badge-blue';
}

function estadoEuBadge(estado) {
  const s = String(estado || '').toLowerCase();
  if (s.includes('entreg') || s.includes('pagad')) return 'badge-green';
  if (s.includes('camino') || s.includes('parcial')) return 'badge-amber';
  return 'badge-blue';
}

export async function renderInternacionalView(container, ctx) {
  let destroyed = false;
  const isAlive = () => !destroyed && (ctx.isActive ? ctx.isActive() : true);
  ctx.setSubtitle?.(tr('Saldos ARS, pedidos EUR, stock Europa y censo', 'Saldi ARS, ordini EUR, stock Europa e censimento'));

  let data = getModuleCache('internacional')?.data || null;
  const profile = getProfile();
  const usted = isUsted();
  const isRedChs = isCloudflareBackendUrl();
  const isMasterProfile = profile.role === 'master';
  let subtab = 'argentina'; // 'argentina' | 'europa' | 'censo'
  let argFilter = 'todos'; // 'todos' | 'pablo' | 'tomas'
  let euChannelFilter = 'todos'; // 'todos' | 'emanuel' | 'proveedor' | 'cruces'
  let stockPaisFilter = 'todos'; // 'todos' | 'Italia - Arezzo' | 'España - Barcelona'
  let backendPending = false;
  let pendingMessage = '';

  function canSeeFullArg(viewData) {
    if (viewData?.access && typeof viewData.access.canSeePabloArg === 'boolean') {
      return viewData.access.canSeePabloArg;
    }
    return isFeatureEnabled('internacionalFullArg');
  }

  function getDefaultActor(viewData) {
    if (viewData?.access?.defaultActor) return viewData.access.defaultActor;
    if (isMasterProfile) return 'emanuel';
    if (!canSeeFullArg(viewData) || profile.userId === 'tomas_martini') return 'tomas';
    return 'pablo';
  }

  function render() {
    if (!isAlive()) return;

    if (backendPending) {
      container.innerHTML = `
        <div class="card">
          <div class="card-header">
            <h3 class="card-title">${tr('Tablero CHS Internacional', 'Tabellone CHS Internazionale')}</h3>
            <span class="badge badge-amber">${tr('Conexión en curso', 'Connessione in corso')}</span>
          </div>
          <p class="hint" style="margin-top:0;">
            ${esc(
              pendingMessage ||
                (usted
                  ? 'El tablero CHS Internacional está terminando de vincularse. Intente nuevamente en unos minutos.'
                  : tr(
                      'El tablero CHS Internacional se está terminando de vincular. Intentá de nuevo en unos minutos.',
                      'Il tabellone CHS Internazionale è in fase di collegamento. Riprova tra qualche minuto.'
                    ))
            )}
          </p>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button type="button" id="int-retry-pending" class="btn btn-primary">${tr('Reintentar', 'Riprova')}</button>
            <button type="button" id="int-preview-demo" class="btn btn-outline">${tr('Previsualizar en Modo Demo', 'Anteprima in Modalità Demo')}</button>
          </div>
        </div>
      `;
      container.querySelector('#int-retry-pending')?.addEventListener('click', () => {
        playTap();
        load(false);
      });
      container.querySelector('#int-preview-demo')?.addEventListener('click', () => {
        playTap();
        ctx.switchToDemoMode?.();
      });
      return;
    }

    if (!data) {
      container.innerHTML = `<div class="card"><p>${tr('Cargando tablero CHS Internacional...', 'Caricamento tabellone CHS Internazionale...')}</p></div>`;
      return;
    }

    const viewData = applyPendingInternacionalOverlay(data);
    const pendingItems = getPendingItems('internacional');
    const failedItems = getFailedItems('internacional');

    const pendingBanner =
      pendingItems.length || failedItems.length
        ? `<div class="alert-box ${failedItems.length ? 'alert-red' : 'alert-amber'}" style="margin-bottom:12px;display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
             <span>${
               failedItems.length
                 ? tr(`${failedItems.length} envío(s) con aviso en Internacional.`, `${failedItems.length} invii con avviso.`)
                 : tr(`${pendingItems.length} cambio(s) guardado(s) en cola local.`, `${pendingItems.length} modifiche in coda locale.`)
             }</span>
             <button type="button" id="int-open-sync" class="btn btn-outline btn-sm">${tr('Ver cola', 'Vedi coda')}</button>
           </div>`
        : '';

    container.innerHTML = `
      ${pendingBanner}
      <div class="card">
        <div class="mode-switch" style="grid-template-columns:repeat(3,minmax(0,1fr));margin-bottom:8px;">
          <button type="button" class="mode-btn ${subtab === 'argentina' ? 'active' : ''}" data-int-tab="argentina" style="padding:8px 4px;font-size:0.8rem;">
            🇦🇷 Argentina
          </button>
          <button type="button" class="mode-btn ${subtab === 'europa' ? 'active' : ''}" data-int-tab="europa" style="padding:8px 4px;font-size:0.8rem;">
            🇪🇺 Europa
          </button>
          <button type="button" class="mode-btn ${subtab === 'censo' ? 'active' : ''}" data-int-tab="censo" style="padding:8px 4px;font-size:0.8rem;">
            🌍 ${tr('Censo', 'Censim.')}
          </button>
        </div>
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
          <span class="hint" style="font-size:0.76rem;">
            ${viewData.updatedAt ? `${tr('Actualizado:', 'Aggiornato:')} ${esc(viewData.updatedAt)}` : tr('Planilla CHS Internacional', 'Foglio CHS Internazionale')}
          </span>
          <button type="button" id="int-refresh-btn" class="btn btn-ghost btn-sm">${tr('Actualizar', 'Aggiorna')}</button>
        </div>
      </div>

      ${
        subtab === 'argentina'
          ? renderArgentinaTab(viewData)
          : subtab === 'europa'
            ? renderEuropaTab(viewData)
            : renderCensoTab(viewData)
      }
    `;

    bindEvents(viewData);
  }

  function renderArgentinaTab(viewData) {
    const fullArg = canSeeFullArg(viewData);
    const pablo = fullArg ? viewData.saldoPablo || { devengado: 0, pagado: 0, pendiente: 0, notas: '' } : null;
    const tomas = viewData.saldoTomas || { devengado: 0, pagado: 0, pendiente: 0, notas: '' };
    const movs = (viewData.movimientosArg || []).filter((m) => {
      const b = String(m.beneficiario || '').toLowerCase();
      if (!fullArg) return b.includes('tomás') || b.includes('tomas') || b.includes('espa');
      if (argFilter === 'todos') return true;
      if (argFilter === 'tomas') return b.includes('tomás') || b.includes('tomas');
      return b.includes('pablo');
    });

    const heroCardHtml = fullArg
      ? `
      <div class="card hero-card">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;flex-wrap:wrap;">
          <div>
            <div class="hero-label">${tr('Saldo Pendiente · Sabonim Pablo (ARS)', 'Saldo in sospeso · Sabonim Pablo (ARS)')}</div>
            <div class="hero-amount">${esc(fmtArs(pablo.pendiente))}</div>
            <div class="hint" style="color:#CBD5E1;margin-top:4px;">
              ${tr('A favor:', 'Maturato:')} ${esc(fmtArs(pablo.devengado))} · ${tr('Cobrado:', 'Incassato:')} ${esc(fmtArs(pablo.pagado))}
            </div>
            ${pablo.notas ? `<div class="hint" style="color:#94A3B8;margin-top:4px;">${esc(pablo.notas)}</div>` : ''}
          </div>
          <span class="badge ${Number(pablo.pendiente) > 0 ? 'badge-amber' : 'badge-green'}">
            ${Number(pablo.pendiente) > 0 ? tr('Por cobrar', 'Da incassare') : tr('Saldado', 'Saldato')}
          </span>
        </div>
        <button type="button" id="int-add-arg-btn" class="btn btn-primary" style="width:100%;margin-top:12px;">
          + ${tr('Registrar Pago / Movimiento ARS', 'Registra Pagamento / Movimento ARS')}
        </button>
      </div>

      <div class="card dobok-accent">
        <div class="card-header" style="margin-bottom:6px;">
          <div>
            <h3 class="card-title">Sabonim Tomás Martini (ARS)</h3>
            ${tomas.notas ? `<p class="card-sub">${esc(tomas.notas)}</p>` : ''}
          </div>
          <span class="badge ${Number(tomas.pendiente) > 0 ? 'badge-amber' : 'badge-green'}">${esc(fmtArs(tomas.pendiente))}</span>
        </div>
        <div class="kv-grid">
          <div class="kv-item"><small>${tr('A favor', 'Maturato')}</small><strong>${esc(fmtArs(tomas.devengado))}</strong></div>
          <div class="kv-item"><small>${tr('Pagado', 'Pagato')}</small><strong>${esc(fmtArs(tomas.pagado))}</strong></div>
        </div>
      </div>`
      : `
      <div class="card hero-card">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;flex-wrap:wrap;">
          <div>
            <div class="hero-label">Saldo Pendiente · Sabonim Tomás Martini (ARS)</div>
            <div class="hero-amount">${esc(fmtArs(tomas.pendiente))}</div>
            <div class="hint" style="color:#CBD5E1;margin-top:4px;">
              A favor: ${esc(fmtArs(tomas.devengado))} · Pagado: ${esc(fmtArs(tomas.pagado))}
            </div>
            ${tomas.notas ? `<div class="hint" style="color:#94A3B8;margin-top:4px;">${esc(tomas.notas)}</div>` : ''}
          </div>
          <span class="badge ${Number(tomas.pendiente) > 0 ? 'badge-amber' : 'badge-green'}">
            ${Number(tomas.pendiente) > 0 ? 'Pendiente' : 'Saldado'}
          </span>
        </div>
        <button type="button" id="int-add-arg-btn" class="btn btn-primary" style="width:100%;margin-top:12px;">
          + Registrar Pago / Movimiento ARS
        </button>
      </div>`;

    return `
      ${heroCardHtml}

      <div class="card">
        <div class="card-header" style="margin-bottom:8px;">
          <h3 class="card-title">${tr('Movimientos Argentina (ARS)', 'Movimenti Argentina (ARS)')}</h3>
          <span class="badge badge-gray">${movs.length}</span>
        </div>
        ${
          fullArg
            ? `<div class="chips-row">
                <button type="button" class="chip ${argFilter === 'todos' ? 'active' : ''}" data-arg-filter="todos">${tr('Todos', 'Tutti')}</button>
                <button type="button" class="chip ${argFilter === 'pablo' ? 'active' : ''}" data-arg-filter="pablo">Sabonim Pablo</button>
                <button type="button" class="chip ${argFilter === 'tomas' ? 'active' : ''}" data-arg-filter="tomas">Sabonim Tomás</button>
              </div>`
            : ''
        }
        ${
          movs.length === 0
            ? `<p class="hint" style="margin:6px 0 0;">${tr('Sin movimientos registrados en este filtro.', 'Nessun movimento in questo filtro.')}</p>`
            : movs
                .map(
                  (m) => `
              <div class="list-item" style="align-items:flex-start;">
                <div style="min-width:0;flex:1;">
                  <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                    <strong>${esc(m.concepto || 'Movimiento ARS')}</strong>
                    <span class="badge ${estadoArgBadge(m.estado)}">${esc(m.estado || 'Pendiente')}</span>
                    ${m._pending ? `<span class="badge badge-amber">⏳ ${m._inFlight ? tr('Subiendo', 'Invio') : tr('En cola', 'In coda')}</span>` : ''}
                  </div>
                  <div class="hint">${esc(m.fecha || '')} · ${esc(m.beneficiario || '')}</div>
                  ${m.notas ? `<div class="hint">${esc(m.notas)}</div>` : ''}
                </div>
                <div style="text-align:right;flex-shrink:0;">
                  ${Number(m.pagado || 0) > 0 ? `<div style="font-weight:700;color:var(--green);">+${esc(fmtArs(m.pagado))}</div>` : ''}
                  ${Number(m.aFavor || 0) > 0 ? `<div style="font-weight:700;color:var(--accent-text);">${esc(fmtArs(m.aFavor))}</div>` : ''}
                  ${m._pending && !m._inFlight ? `<button type="button" class="btn btn-ghost btn-sm" data-int-cancel="${esc(m._reqId)}" style="margin-top:4px;padding:2px 6px;">${tr('Cancelar', 'Annulla')}</button>` : ''}
                </div>
              </div>
            `
                )
                .join('')
        }
      </div>
    `;
  }

  function renderEuropaTab(viewData) {
    const emanuel = viewData.eurEmanuel || { total: 0, pagado: 0, saldo: 0 };
    const proveedor = viewData.eurProveedor || { total: 0, pagado: 0, saldo: 0 };
    const cruces = viewData.eurCruces || { total: 0, pagado: 0, saldo: 0 };

    const pedidos = (viewData.pedidosEuropa || []).filter((p) => {
      if (euChannelFilter === 'todos') return true;
      const prov = String(p.proveedor || '').toLowerCase();
      if (euChannelFilter === 'emanuel') return prov.includes('emanuel');
      if (euChannelFilter === 'cruces') return prov.includes('cruce');
      return !prov.includes('emanuel') && !prov.includes('cruce');
    });

    const stock = (viewData.stockLibre || []).filter((s) => {
      if (stockPaisFilter === 'todos') return true;
      return String(s.pais || '') === stockPaisFilter;
    });

    const renderChannelCard = (title, obj, badgeCls = 'badge-blue') => `
      <div class="kv-item" style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
        <div>
          <small style="display:block;font-weight:700;">${esc(title)}</small>
          <span class="hint">${tr('Total:', 'Totale:')} ${esc(fmtEur(obj.total))} · ${tr('Pagado:', 'Pagato:')} ${esc(fmtEur(obj.pagado))}</span>
        </div>
        <span class="badge ${Number(obj.saldo) > 0 ? badgeCls : 'badge-green'}">${tr('Saldo:', 'Saldo:')} ${esc(fmtEur(obj.saldo))}</span>
      </div>
    `;

    return `
      <div class="card dobok-accent">
        <div class="card-header" style="margin-bottom:8px;">
          <div>
            <h3 class="card-title">${tr('Canales Europa (EUR)', 'Canali Europa (EUR)')}</h3>
            <p class="card-sub">${tr('Cuentas separadas por canal (sin mezclar)', 'Conti separati per canale')}</p>
          </div>
          <button type="button" id="int-add-eu-btn" class="btn btn-primary btn-sm">+ ${tr('Pedido / Compra EUR', 'Ordine / Acquisto EUR')}</button>
        </div>
        <div class="form-stack" style="gap:8px;">
          ${renderChannelCard('Sabomnim Emanuel Fernández (Arg)', emanuel, 'badge-amber')}
          ${renderChannelCard(tr('Proveedor Europeo', 'Fornitore Europeo'), proveedor, 'badge-blue')}
          ${renderChannelCard('Cruce Pablo ↔ Tomás', cruces, 'badge-gold')}
        </div>
      </div>

      <div class="card">
        <div class="card-header" style="margin-bottom:8px;">
          <h3 class="card-title">${tr('Pedidos Europa', 'Ordini Europa')}</h3>
          <span class="badge badge-gray">${pedidos.length}</span>
        </div>
        <div class="chips-row">
          <button type="button" class="chip ${euChannelFilter === 'todos' ? 'active' : ''}" data-eu-filter="todos">${tr('Todos', 'Tutti')}</button>
          <button type="button" class="chip ${euChannelFilter === 'emanuel' ? 'active' : ''}" data-eu-filter="emanuel">Sabomnim Emanuel</button>
          <button type="button" class="chip ${euChannelFilter === 'proveedor' ? 'active' : ''}" data-eu-filter="proveedor">${tr('Proveedor EU', 'Fornitore EU')}</button>
          <button type="button" class="chip ${euChannelFilter === 'cruces' ? 'active' : ''}" data-eu-filter="cruces">${tr('Cruces', 'Incroci')}</button>
        </div>
        ${
          pedidos.length === 0
            ? `<p class="hint" style="margin:6px 0 0;">${tr('Sin pedidos EUR en este canal.', 'Nessun ordine EUR in questo canale.')}</p>`
            : pedidos
                .map(
                  (p) => `
              <div class="list-item" style="align-items:flex-start;">
                <div style="min-width:0;flex:1;">
                  <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                    <strong>${esc(p.detalle || p.categoria || 'Pedido EUR')}</strong>
                    <span class="badge ${estadoEuBadge(p.estado)}">${esc(p.estado || 'Pedido')}</span>
                    ${p._pending ? `<span class="badge badge-amber">⏳ ${p._inFlight ? tr('Subiendo', 'Invio') : tr('En cola', 'In coda')}</span>` : ''}
                  </div>
                  <div class="hint">${esc(p.fecha || '')} · ${esc(p.responsable || '')} · ${esc(p.proveedor || '')}</div>
                  ${p.notas ? `<div class="hint">${esc(p.notas)}</div>` : ''}
                </div>
                <div style="text-align:right;flex-shrink:0;">
                  <strong>${esc(fmtEur(p.total))}</strong>
                  <div class="hint">${tr('Pagado:', 'Pagato:')} ${esc(fmtEur(p.pagado))}</div>
                  ${Number(p.saldo) > 0 ? `<div class="hint" style="color:var(--amber);font-weight:700;">${tr('Saldo:', 'Saldo:')} ${esc(fmtEur(p.saldo))}</div>` : ''}
                  ${p._pending && !p._inFlight ? `<button type="button" class="btn btn-ghost btn-sm" data-int-cancel="${esc(p._reqId)}" style="margin-top:4px;padding:2px 6px;">${tr('Cancelar', 'Annulla')}</button>` : ''}
                </div>
              </div>
            `
                )
                .join('')
        }
      </div>

      <div class="card">
        <div class="card-header" style="margin-bottom:8px;">
          <div>
            <h3 class="card-title">${tr('Stock Libre Europa', 'Stock Libero Europa')}</h3>
            <p class="card-sub">${tr('Disponible sin asignar en Arezzo y Barcelona', 'Disponibile non assegnato')}</p>
          </div>
          <button type="button" id="int-add-stock-btn" class="btn btn-outline btn-sm">+ ${tr('Ítem', 'Voce')}</button>
        </div>
        <div class="chips-row">
          <button type="button" class="chip ${stockPaisFilter === 'todos' ? 'active' : ''}" data-stk-pais="todos">${tr('Todos', 'Tutti')}</button>
          <button type="button" class="chip ${stockPaisFilter === 'Italia - Arezzo' ? 'active' : ''}" data-stk-pais="Italia - Arezzo">🇮🇹 Arezzo</button>
          <button type="button" class="chip ${stockPaisFilter === 'España - Barcelona' ? 'active' : ''}" data-stk-pais="España - Barcelona">🇪🇸 Barcelona</button>
        </div>
        ${
          stock.length === 0
            ? `<p class="hint" style="margin:6px 0 0;">${tr('Sin ítems en este filtro.', 'Nessuna voce in questo filtro.')}</p>`
            : stock
                .map(
                  (s, idx) => `
              <div class="list-item" style="align-items:center;">
                <div style="min-width:0;flex:1;">
                  <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                    <strong>${esc(s.item)}${s.talle ? ` (${esc(s.talle)})` : ''}</strong>
                    <span class="badge badge-gray">${esc(s.categoria || 'Stock')}</span>
                    ${s._pending ? `<span class="badge badge-amber">⏳</span>` : ''}
                  </div>
                  <div class="hint">${esc(s.pais || '')}${s.origen ? ` · ${esc(s.origen)}` : ''}</div>
                  ${s.notas ? `<div class="hint">${esc(s.notas)}</div>` : ''}
                </div>
                <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;">
                  <button type="button" class="btn btn-outline btn-sm" data-stk-delta="-1" data-stk-idx="${idx}" ${!s.row || Number(s.cantidad || 0) <= 0 ? 'disabled' : ''}>-1</button>
                  <strong style="min-width:24px;text-align:center;">${Number(s.cantidad || 0)}</strong>
                  <button type="button" class="btn btn-outline btn-sm" data-stk-delta="1" data-stk-idx="${idx}" ${!s.row ? 'disabled' : ''}>+1</button>
                </div>
              </div>
            `
                )
                .join('')
        }
      </div>
    `;
  }

  function renderCensoTab(viewData) {
    const paises = viewData.paises || [];
    const totals = paises.reduce(
      (acc, p) => ({
        sedes: acc.sedes + Number(p.sedes || 0),
        activos: acc.activos + Number(p.activos || 0),
        kids: acc.kids + Number(p.kids || 0),
        adultos: acc.adultos + Number(p.adultos || 0),
        instructores: acc.instructores + Number(p.instructores || 0)
      }),
      { sedes: 0, activos: 0, kids: 0, adultos: 0, instructores: 0 }
    );

    return `
      <div class="card hero-card">
        <div class="hero-label">${tr('Censo Consolidado Internacional', 'Censimento Consolidato Internazionale')}</div>
        <div class="hero-amount">${totals.activos} <span style="font-size:1rem;font-weight:600;color:#CBD5E1;">${tr('activos', 'attivi')}</span></div>
        <div class="hint" style="color:#CBD5E1;margin-top:6px;">
          ${totals.sedes} Dojangs · ${totals.instructores} ${tr('instructores', 'istruttori')} · Kids ${totals.kids} / ${tr('Adultos', 'Adulti')} ${totals.adultos}
        </div>
      </div>

      ${
        paises.length === 0
          ? `<div class="card"><p class="hint" style="margin:0;">${tr('Sin filas de censo cargadas.', 'Nessun dato di censimento disponibile.')}</p></div>`
          : paises
              .map(
                (p) => `
            <div class="card dobok-accent">
              <div class="card-header" style="margin-bottom:8px;">
                <div>
                  <h3 class="card-title">${esc(p.pais || 'Región')}</h3>
                  <p class="card-sub">${esc(p.responsable || '')}</p>
                </div>
                <span class="badge badge-blue">${Number(p.activos || 0)} ${tr('activos', 'attivi')}</span>
              </div>
              <div class="kv-grid">
                <div class="kv-item"><small>${tr('Dojangs / Sedes', 'Dojang / Sedi')}</small><strong>${Number(p.sedes || 0)}</strong></div>
                <div class="kv-item"><small>${tr('Instructores', 'Istruttori')}</small><strong>${Number(p.instructores || 0)}</strong></div>
                <div class="kv-item"><small>Kids</small><strong>${Number(p.kids || 0)}</strong></div>
                <div class="kv-item"><small>${tr('Adultos', 'Adulti')}</small><strong>${Number(p.adultos || 0)}</strong></div>
              </div>
            </div>
          `
              )
              .join('')
      }
    `;
  }

  function openArgMovementModal(viewData) {
    const fullArg = canSeeFullArg(viewData);
    const benOptions = fullArg
      ? `<option value="pablo">Sabonim Pablo (Italia)</option><option value="tomas">Sabonim Tomás Martini</option>`
      : `<option value="tomas">Sabonim Tomás Martini</option>`;
    const html = `
      <form id="int-arg-form" class="form-stack">
        <div class="field">
          <label for="ia-mode">${tr('Tipo rápido', 'Tipo rapido')}</label>
          <select id="ia-mode">
            <option value="cobrado">${tr('Transferencia cobrada (a descontar)', 'Bonifico incassato (a scalare)')}</option>
            <option value="devengado">${tr('Nuevo monto a favor (devengado)', 'Nuovo importo maturato')}</option>
            <option value="mixto">${tr('Personalizado (a favor + pagado)', 'Personalizzato')}</option>
          </select>
        </div>
        <div class="grid-2">
          <div class="field">
            <label for="ia-ben">${tr('Beneficiario', 'Beneficiario')}</label>
            <select id="ia-ben" ${fullArg ? '' : 'disabled'}>
              ${benOptions}
            </select>
          </div>
          <div class="field">
            <label for="ia-fecha">${tr('Fecha (dd/MM/aaaa)', 'Data (gg/MM/aaaa)')}</label>
            <input id="ia-fecha" type="text" value="${esc(todayDdMmYyyy())}" required>
          </div>
        </div>
        <div class="field">
          <label for="ia-concepto">${tr('Concepto', 'Causale / Concetto')}</label>
          <input id="ia-concepto" type="text" placeholder="${tr('Ej. Transferencia Sabomnim Emanuel Fernández', 'Es. Bonifico Sabomnim Emanuel Fernández')}" required>
        </div>
        <div class="grid-2">
          <div class="field" id="ia-favor-wrap" style="display:none;">
            <label for="ia-favor">${tr('Monto a favor (ARS)', 'Importo maturato (ARS)')}</label>
            <input id="ia-favor" type="number" min="0" step="100" value="0">
          </div>
          <div class="field" id="ia-pagado-wrap">
            <label for="ia-pagado">${tr('Monto pagado / cobrado (ARS)', 'Importo pagato / incassato (ARS)')}</label>
            <input id="ia-pagado" type="number" min="0" step="100" placeholder="${tr('Ej. 250000', 'Es. 250000')}">
          </div>
        </div>
        <div class="field" id="ia-estado-wrap" style="display:none;">
          <label for="ia-estado">${tr('Estado', 'Stato')}</label>
          <select id="ia-estado">
            <option value="Cobrado">Cobrado</option>
            <option value="Parcial">Parcial</option>
            <option value="Pendiente">Pendiente</option>
          </select>
        </div>
        <div class="field">
          <label for="ia-notas">${tr('Notas', 'Note')}</label>
          <input id="ia-notas" type="text" placeholder="${tr('Referencia, banco o detalle opcional', 'Riferimento o dettaglio')}">
        </div>
        <button type="submit" class="btn btn-primary">${tr('Guardar Movimiento ARS', 'Salva Movimento ARS')}</button>
      </form>
    `;

    ctx.openModal(tr('Movimiento Argentina (ARS)', 'Movimento Argentina (ARS)'), html, (modalEl) => {
      const formEl = modalEl.querySelector('#int-arg-form');
      const modeSel = modalEl.querySelector('#ia-mode');
      const favorWrap = modalEl.querySelector('#ia-favor-wrap');
      const pagadoWrap = modalEl.querySelector('#ia-pagado-wrap');
      const estadoWrap = modalEl.querySelector('#ia-estado-wrap');
      const favorIn = modalEl.querySelector('#ia-favor');
      const pagadoIn = modalEl.querySelector('#ia-pagado');
      const estadoSel = modalEl.querySelector('#ia-estado');

      const syncModeFields = () => {
        const mode = modeSel.value;
        favorWrap.style.display = mode === 'cobrado' ? 'none' : '';
        pagadoWrap.style.display = mode === 'devengado' ? 'none' : '';
        estadoWrap.style.display = mode === 'mixto' ? '' : 'none';
        if (mode === 'cobrado') {
          favorIn.value = '0';
          estadoSel.value = 'Cobrado';
        } else if (mode === 'devengado') {
          pagadoIn.value = '0';
          estadoSel.value = 'Pendiente';
        }
      };
      modeSel.addEventListener('change', syncModeFields);
      syncModeFields();

      formEl?.addEventListener('submit', async (e) => {
        e.preventDefault();
        await withSubmitLock(formEl, async () => {
          const mode = modeSel.value;
          const montoAFavor = mode === 'cobrado' ? 0 : Math.max(0, Number(favorIn.value || 0));
          const montoPagado = mode === 'devengado' ? 0 : Math.max(0, Number(pagadoIn.value || 0));
          if (montoAFavor <= 0 && montoPagado <= 0) {
            playError();
            ctx.toast(
              usted
                ? 'Ingrese un monto mayor a cero.'
                : tr('Ingresá un monto mayor a cero.', 'Inserisci un importo maggiore di zero.'),
              'warn'
            );
            return;
          }
          const estado =
            mode === 'cobrado' ? 'Cobrado' : mode === 'devengado' ? 'Pendiente' : estadoSel.value;
          const payload = {
            beneficiario: fullArg ? modalEl.querySelector('#ia-ben').value : 'tomas',
            concepto: modalEl.querySelector('#ia-concepto').value.trim(),
            montoAFavor,
            montoPagado,
            estado,
            fecha: modalEl.querySelector('#ia-fecha').value.trim() || todayDdMmYyyy(),
            notas: modalEl.querySelector('#ia-notas').value.trim()
          };
          enqueueAndSync('PWA_INT_ADD_ARG_MOVEMENT', payload, `ARS: ${payload.concepto}`, {
            module: 'internacional'
          });
          playCash();
          ctx.closeModal();
          ctx.toast(tr('Movimiento ARS guardado.', 'Movimento ARS salvato.'), 'ok');
          render();
        });
      });
    });
  }

  function openEuPedidoModal(viewData) {
    const defaultActor = getDefaultActor(viewData);
    const respOptions = [
      { value: 'pablo', label: 'Sabonim Pablo Gil' },
      { value: 'tomas', label: 'Sabonim Tomás Martini' },
      ...(isRedChs || isMasterProfile ? [{ value: 'emanuel', label: 'Sabomnim Emanuel Fernández' }] : [])
    ];
    const html = `
      <form id="int-eu-form" class="form-stack">
        <div class="grid-2">
          <div class="field">
            <label for="ie-resp">${tr('Responsable', 'Responsabile')}</label>
            <select id="ie-resp">
              ${respOptions
                .map((o) => `<option value="${o.value}" ${o.value === defaultActor ? 'selected' : ''}>${esc(o.label)}</option>`)
                .join('')}
            </select>
          </div>
          <div class="field">
            <label for="ie-cat">${tr('Categoría', 'Categoria')}</label>
            <select id="ie-cat">
              <option value="Dobok">Dobok</option>
              <option value="Protecciones">Protecciones</option>
              <option value="Libretas">Libretas</option>
              <option value="Otros">Otros</option>
            </select>
          </div>
        </div>
        <div class="field">
          <label for="ie-prov">${tr('Canal / Proveedor', 'Canale / Fornitore')}</label>
          <select id="ie-prov">
            <option value="Sabomnim Emanuel (Arg)">Sabomnim Emanuel (Arg)</option>
            <option value="Proveedor Europeo">Proveedor Europeo</option>
            <option value="Cruce Pablo ↔ Tomás">Cruce Pablo ↔ Tomás</option>
          </select>
        </div>
        <div class="field">
          <label for="ie-detalle">${tr('Detalle del pedido', 'Dettaglio ordine')}</label>
          <input id="ie-detalle" type="text" placeholder="${tr('Ej. 4 Doboks ITFU + 2 pares protectores', 'Es. 4 Dobok ITFU + 2 paia protezioni')}" required>
        </div>
        <div class="grid-3" style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px;">
          <div class="field">
            <label for="ie-total">${tr('Total (€)', 'Totale (€)')}</label>
            <input id="ie-total" type="number" min="0" step="0.01" required>
          </div>
          <div class="field">
            <label for="ie-pagado">${tr('Pagado (€)', 'Pagato (€)')}</label>
            <input id="ie-pagado" type="number" min="0" step="0.01" value="0">
          </div>
          <div class="field">
            <label for="ie-estado">${tr('Estado', 'Stato')}</label>
            <select id="ie-estado">
              <option value="Pedido">Pedido</option>
              <option value="Pagado">Pagado</option>
              <option value="Entregado">Entregado</option>
            </select>
          </div>
        </div>
        <div class="grid-2">
          <div class="field">
            <label for="ie-fecha">${tr('Fecha', 'Data')}</label>
            <input id="ie-fecha" type="text" value="${esc(todayDdMmYyyy())}" required>
          </div>
          <div class="field">
            <label for="ie-notas">${tr('Notas', 'Note')}</label>
            <input id="ie-notas" type="text" placeholder="${tr('Opcional', 'Opzionale')}">
          </div>
        </div>
        <button type="submit" class="btn btn-primary">${tr('Guardar Pedido EUR', 'Salva Ordine EUR')}</button>
      </form>
    `;

    ctx.openModal(tr('Pedido / Compra Europa (EUR)', 'Ordine / Acquisto Europa (EUR)'), html, (modalEl) => {
      const formEl = modalEl.querySelector('#int-eu-form');
      formEl?.addEventListener('submit', async (e) => {
        e.preventDefault();
        await withSubmitLock(formEl, async () => {
          const total = Math.max(0, Number(modalEl.querySelector('#ie-total').value || 0));
          const pagado = Math.max(0, Number(modalEl.querySelector('#ie-pagado').value || 0));
          const detalle = modalEl.querySelector('#ie-detalle').value.trim();
          if (!detalle || total <= 0) {
            playError();
            ctx.toast(
              usted
                ? 'Complete detalle y total en EUR.'
                : tr('Completá detalle y total en EUR.', 'Completa dettaglio e totale in EUR.'),
              'warn'
            );
            return;
          }
          const payload = {
            responsable: modalEl.querySelector('#ie-resp').value,
            proveedor: modalEl.querySelector('#ie-prov').value,
            categoria: modalEl.querySelector('#ie-cat').value,
            detalle,
            total,
            pagado,
            estado: modalEl.querySelector('#ie-estado').value,
            fecha: modalEl.querySelector('#ie-fecha').value.trim() || todayDdMmYyyy(),
            notas: modalEl.querySelector('#ie-notas').value.trim()
          };
          enqueueAndSync('PWA_INT_ADD_PEDIDO_EU', payload, `EUR: ${detalle}`, {
            module: 'internacional'
          });
          playSuccess();
          ctx.closeModal();
          ctx.toast(tr('Pedido EUR guardado.', 'Ordine EUR salvato.'), 'ok');
          render();
        });
      });
    });
  }

  function openAddStockEuModal(viewData) {
    const defaultIsBarcelona = !canSeeFullArg(viewData) || profile.userId === 'tomas_martini';
    const html = `
      <form id="int-stk-form" class="form-stack">
        <div class="grid-2">
          <div class="field">
            <label for="is-pais">${tr('País / Sede', 'Paese / Sede')}</label>
            <select id="is-pais">
              <option value="Italia - Arezzo" ${!defaultIsBarcelona ? 'selected' : ''}>Italia - Arezzo</option>
              <option value="España - Barcelona" ${defaultIsBarcelona ? 'selected' : ''}>España - Barcelona</option>
            </select>
          </div>
          <div class="field">
            <label for="is-cat">${tr('Categoría', 'Categoria')}</label>
            <select id="is-cat">
              <option value="Dobok">Dobok</option>
              <option value="Protecciones">Protecciones</option>
              <option value="Libretas">Libretas</option>
              <option value="Otros">Otros</option>
            </select>
          </div>
        </div>
        <div class="field">
          <label for="is-item">${tr('Artículo', 'Articolo')}</label>
          <input id="is-item" type="text" placeholder="Ej. Dobok ITFU Gups" required>
        </div>
        <div class="grid-2">
          <div class="field">
            <label for="is-talle">${tr('Talle', 'Taglia')}</label>
            <input id="is-talle" type="text" placeholder="Ej. 150 / M">
          </div>
          <div class="field">
            <label for="is-qty">${tr('Cantidad inicial', 'Quantità iniziale')}</label>
            <input id="is-qty" type="number" min="0" value="1" required>
          </div>
        </div>
        <div class="grid-2">
          <div class="field">
            <label for="is-origen">${tr('Origen', 'Origine')}</label>
            <input id="is-origen" type="text" placeholder="Ej. Viaje / Proveedor EU">
          </div>
          <div class="field">
            <label for="is-notas">${tr('Notas', 'Note')}</label>
            <input id="is-notas" type="text" placeholder="${tr('Opcional', 'Opzionale')}">
          </div>
        </div>
        <button type="submit" class="btn btn-primary">${tr('Agregar a Stock Libre', 'Aggiungi a Stock Libero')}</button>
      </form>
    `;

    ctx.openModal(tr('Nuevo Stock Libre Europa', 'Nuovo Stock Libero Europa'), html, (modalEl) => {
      const formEl = modalEl.querySelector('#int-stk-form');
      formEl?.addEventListener('submit', async (e) => {
        e.preventDefault();
        await withSubmitLock(formEl, async () => {
          const item = modalEl.querySelector('#is-item').value.trim();
          const qty = Math.max(0, Number(modalEl.querySelector('#is-qty').value || 0));
          if (!item) {
            playError();
            ctx.toast(
              usted
                ? 'Ingrese el nombre del artículo.'
                : tr('Ingresá el nombre del artículo.', 'Inserisci il nome dell\'articolo.'),
              'warn'
            );
            return;
          }
          const payload = {
            row: 0,
            pais: modalEl.querySelector('#is-pais').value,
            categoria: modalEl.querySelector('#is-cat').value,
            item,
            talle: modalEl.querySelector('#is-talle').value.trim(),
            delta: qty,
            setAbsolute: qty,
            origen: modalEl.querySelector('#is-origen').value.trim(),
            notas: modalEl.querySelector('#is-notas').value.trim()
          };
          enqueueAndSync('PWA_INT_UPDATE_STOCK_EU', payload, `Stock EU: ${item}`, {
            module: 'internacional'
          });
          playSuccess();
          ctx.closeModal();
          ctx.toast(tr('Ítem agregado a Stock Europa.', 'Voce aggiunta a Stock Europa.'), 'ok');
          render();
        });
      });
    });
  }

  function bindEvents(viewData) {
    container.querySelectorAll('[data-int-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        playTap();
        subtab = btn.getAttribute('data-int-tab');
        render();
      });
    });

    container.querySelector('#int-refresh-btn')?.addEventListener('click', async () => {
      playTap();
      await load(false);
    });

    container.querySelector('#int-open-sync')?.addEventListener('click', () => {
      playTap();
      ctx.openSyncPanel?.();
    });

    container.querySelector('#int-add-arg-btn')?.addEventListener('click', () => {
      playTap();
      openArgMovementModal(viewData);
    });

    container.querySelector('#int-add-eu-btn')?.addEventListener('click', () => {
      playTap();
      openEuPedidoModal(viewData);
    });

    container.querySelector('#int-add-stock-btn')?.addEventListener('click', () => {
      playTap();
      openAddStockEuModal(viewData);
    });

    container.querySelectorAll('[data-arg-filter]').forEach((chip) => {
      chip.addEventListener('click', () => {
        playTap();
        argFilter = chip.getAttribute('data-arg-filter');
        render();
      });
    });

    container.querySelectorAll('[data-eu-filter]').forEach((chip) => {
      chip.addEventListener('click', () => {
        playTap();
        euChannelFilter = chip.getAttribute('data-eu-filter');
        render();
      });
    });

    container.querySelectorAll('[data-stk-pais]').forEach((chip) => {
      chip.addEventListener('click', () => {
        playTap();
        stockPaisFilter = chip.getAttribute('data-stk-pais');
        render();
      });
    });

    container.querySelectorAll('[data-int-cancel]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const reqId = btn.getAttribute('data-int-cancel');
        const res = cancelPendingItem(reqId);
        if (res.ok) {
          playTap();
          ctx.toast(tr('Operación cancelada.', 'Operazione annullata.'), 'ok');
          render();
        }
      });
    });

    const filteredStock = (viewData.stockLibre || []).filter((s) => {
      if (stockPaisFilter === 'todos') return true;
      return String(s.pais || '') === stockPaisFilter;
    });

    container.querySelectorAll('[data-stk-delta]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.getAttribute('data-stk-idx'));
        const delta = Number(btn.getAttribute('data-stk-delta') || 0);
        const s = filteredStock[idx];
        if (!s || !s.row) return;
        playToggle();
        enqueueAndSync(
          'PWA_INT_UPDATE_STOCK_EU',
          {
            row: Number(s.row),
            pais: s.pais || 'Italia - Arezzo',
            categoria: s.categoria || '',
            item: s.item || '',
            talle: s.talle || '',
            delta,
            setAbsolute: null,
            origen: s.origen || '',
            notas: s.notas || ''
          },
          `Stock EU ${delta > 0 ? '+1' : '-1'}: ${s.item}`,
          { module: 'internacional' }
        );
        render();
      });
    });
  }

  async function load(useCache = true) {
    if (useCache && data) render();
    try {
      const res = await callApi('PWA_GET_INTERNACIONAL', {});
      if (!isAlive()) return;
      backendPending = false;
      data = res.data;
      setModuleCache('internacional', data);
      render();
    } catch (err) {
      if (!isAlive()) return;
      if (err.errorCode === 'UNKNOWN_ACTION' || err.errorCode === 'INT_BRIDGE_PENDING') {
        backendPending = true;
        pendingMessage = err.errorCode === 'INT_BRIDGE_PENDING' ? err.message : '';
        render();
        return;
      }
      if (!data) {
        container.innerHTML = `
          <div class="card">
            <p>${tr('No se pudo cargar CHS Internacional:', 'Impossibile caricare CHS Internazionale:')} ${esc(err.message)}</p>
            <button type="button" id="int-retry" class="btn btn-outline">${tr('Reintentar', 'Riprova')}</button>
          </div>`;
        container.querySelector('#int-retry')?.addEventListener('click', () => load(false));
      } else {
        ctx.toast(tr('Mostrando tablero guardado (sin señal).', 'Mostrando tabellone salvato (offline).'), 'warn');
        render();
      }
    }
  }

  const unsubQueue = subscribeQueueChange(() => {
    if (isAlive() && data) render();
  });

  const unsubSync = subscribeSyncComplete((summary) => {
    if (!isAlive()) return;
    if (summary?.modules?.includes('internacional') && summary.processed > 0) {
      load(false).catch(() => {});
    }
  });

  await load(true);
  if (getPendingItems('internacional').length > 0) {
    flushQueue().catch(() => {});
  }

  return {
    refresh: async () => load(false),
    destroy: () => {
      destroyed = true;
      unsubQueue();
      unsubSync();
    }
  };
}
