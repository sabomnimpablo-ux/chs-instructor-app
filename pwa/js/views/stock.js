import { callApi } from '../api.js';
import { fmtArs, openBulkCatalogPctModal, openLocalCatalogItemModal, openSaveCatalogItemModal } from '../catalogAdmin.js';
import { tr } from '../i18n.js';
import { formatMoney, getCurrencySymbol, getProfile, isFeatureEnabled, isUsted } from '../profile.js';
import { callContextualAi, matchStudentByName, openContextualAiCaptureModal, openQuickRedAiConnectModal } from '../contextualAi.js';
import { enqueueAndSync, executeOrQueue, subscribeSyncComplete, withSubmitLock } from '../offlineQueue.js';
import { getModuleCache, setModuleCache } from '../storage.js';
import { playTap, playToggle, playSuccess, playError } from '../sound.js';
import { buildPublicWebAppUrl, waHref } from '../whatsapp.js';
import { openQuickStockModal } from '../quickStockModal.js';
import {
  buildPedidoWaMessage,
  computeExamBeltForecast,
  computeInventoryKpis,
  computePedidosKpis,
  exportInventoryCsv,
  findDuplicateStockItem,
  findMatchingStockItemForPedido,
  parseNumericPrice
} from '../stockHelpers.js';
import {
  bindSearchInputWithFocus,
  buildInventoryCategories,
  collectUniqueSorted,
  filterAndSortCatalog,
  filterAndSortInventory,
  filterAndSortPedidos,
  renderFilterMetaBar,
  renderOptionBBar
} from '../viewFilters.js';

function esc(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatPrecio(raw) {
  if (raw === '' || raw === null || raw === undefined) return '';
  const n = Number(raw);
  if (Number.isFinite(n)) return formatMoney(n);
  return String(raw).trim();
}

const PEDIDO_ESTADOS_IT = [
  'Solicitado',
  'Pagado',
  'Pedido a Proveedor',
  'En camino',
  'Llegó',
  'Listo para entregar',
  'Entregado',
  'Cancelado'
];

const PEDIDO_ESTADOS_AR = [
  'Pedido',
  'Confirmado',
  'En camino',
  'Listo para entregar',
  'Entregado',
  'Cancelado'
];

function estadoLabel(st) {
  const mapIt = {
    Solicitado: 'Richiesto',
    Pagado: 'Pagato',
    'Pedido a Proveedor': 'Ordinato',
    'En camino': 'In arrivo',
    'Llegó': 'Arrivato',
    'Listo para entregar': 'Pronto',
    Entregado: 'Consegnato',
    Cancelado: 'Annullato'
  };
  return tr(st, mapIt[st] || st);
}

export async function renderStockView(container, ctx) {
  let destroyed = false;
  const isAlive = () => !destroyed && (ctx.isActive ? ctx.isActive() : true);
  const isAsd = isFeatureEnabled('asdCompliance');
  const hasCatalogAr = !isAsd && isFeatureEnabled('catalogAr');
  const hasLocalEurCatalog = !isAsd && isFeatureEnabled('catalogLocalEur');
  const hasCatalog = hasCatalogAr || hasLocalEurCatalog;

  let data = getModuleCache('stock')?.data || null;
  let catalogData = hasCatalog ? (getModuleCache('catalog')?.data || null) : null;
  let subtab = hasCatalog ? 'catalogo' : 'inventario'; // 'catalogo' | 'pedidos' | 'inventario'
  let catFilter = 'Todos';
  let catalogSearch = '';
  let catQuickFilter = 'all';
  let catSortBy = 'default';
  let includeArchived = false;
  let backendPending = false;
  const cart = new Map(); // `${id}::${variante}` -> { catalogId, nombre, variante, qty, precioPublicoARS, miPrecioARS }

  // Filtros y ordenamiento: Inventario
  let invSearch = '';
  let invAvailFilter = 'all';
  let invSortBy = 'avail_desc';
  let showInvFilters = false;

  // Filtros y ordenamiento: Pedidos
  let pedSearch = '';
  let pedEstadoFilter = 'all';
  let pedSedeFilter = 'all';
  let pedOrigenFilter = 'all';
  let pedElevadoFilter = 'all';
  let pedSortBy = 'pending_first';
  let showPedFilters = false;
  let showExamBelts = false;
  let examData = getModuleCache('examen')?.data || null;
  let studentsCacheList = getModuleCache('students')?.data?.students || [];
  let examLoading = false;

  const categories = isAsd
    ? ['Todos', 'Dobok', 'Abbigliamento', 'Accessori', 'Cinture', 'Punte']
    : ['Todos', 'Dobok', 'Indumentaria', 'Protecciones', 'Cinturones', 'Accesorios', 'Libretas'];

  function countActiveInvFilters() {
    let cnt = 0;
    if (invAvailFilter !== 'all') cnt++;
    if (invSortBy !== 'avail_desc') cnt++;
    if (includeArchived) cnt++;
    return cnt;
  }

  function countActivePedFilters() {
    let cnt = 0;
    if (pedEstadoFilter !== 'all') cnt++;
    if (pedSedeFilter !== 'all') cnt++;
    if (hasCatalog && pedOrigenFilter !== 'all') cnt++;
    if (hasCatalogAr && pedElevadoFilter !== 'all') cnt++;
    if (pedSortBy !== 'pending_first') cnt++;
    return cnt;
  }

  function getCartEntries() {
    return [...cart.values()].filter((e) => e.qty > 0);
  }

  function itemCartQty(catalogId) {
    let total = 0;
    for (const entry of cart.values()) {
      if (entry.catalogId === catalogId) total += entry.qty;
    }
    return total;
  }

  function render() {
    if (!isAlive()) return;
    if (backendPending) {
      container.innerHTML = `
        <div class="card">
          <div class="card-header">
            <h3 class="card-title">${tr('Módulo Stock y Pedidos', 'Modulo Magazzino e Ordini')}</h3>
            <span class="badge badge-amber">${tr('Requiere v8.13', 'Richiede v8.13')}</span>
          </div>
          <p class="hint" style="margin-top:0;">
            ${tr('El endpoint desplegado no respondió a las acciones de Stock.', "L'endpoint non ha risposto alle azioni di Magazzino.")}
          </p>
          <button type="button" id="st-preview-demo" class="btn btn-primary">${tr('Previsualizar en Modo Demo', 'Anteprima in Modalità Demo')}</button>
        </div>
      `;
      container.querySelector('#st-preview-demo')?.addEventListener('click', () => {
        playTap();
        ctx.switchToDemoMode?.();
      });
      return;
    }

    if (!data && (!hasCatalog || !catalogData)) {
      container.innerHTML = `<div class="card"><p>${tr('Cargando inventario y pedidos...', 'Caricamento inventario e ordini...')}</p></div>`;
      return;
    }

    const items = data?.items || [];
    const pedidos = data?.pedidos || [];
    const catalogItems = catalogData?.items || [];
    const isLocalEur = hasLocalEurCatalog || catalogData?.mode === 'local_eur';
    const invCategories = buildInventoryCategories(categories, items);
    const catCategories = buildInventoryCategories(categories, catalogItems);
    if (subtab === 'inventario' && !invCategories.includes(catFilter)) catFilter = 'Todos';
    if (subtab === 'catalogo' && !catCategories.includes(catFilter)) catFilter = 'Todos';

    const filteredInv = filterAndSortInventory(items, {
      search: invSearch,
      category: catFilter,
      availability: invAvailFilter,
      sortBy: invSortBy
    });
    const activeInvCount = countActiveInvFilters();
    const hasInvActive = activeInvCount > 0 || invSearch.trim() !== '' || catFilter !== 'Todos';
    const invKpis = computeInventoryKpis(items);
    const beltForecast = computeExamBeltForecast(examData, items, isAsd);
    const pedKpis = computePedidosKpis(pedidos);

    const pedSedes = collectUniqueSorted(pedidos, (p) => p?.sede);
    if (pedSedeFilter !== 'all' && !pedSedes.includes(pedSedeFilter)) pedSedeFilter = 'all';
    const basePedEstados = hasCatalog ? PEDIDO_ESTADOS_AR : PEDIDO_ESTADOS_IT;
    const pedEstados = [...basePedEstados];
    for (const st of collectUniqueSorted(pedidos, (p) => p?.stato)) {
      if (!pedEstados.includes(st)) pedEstados.push(st);
    }
    const filteredPedidos = filterAndSortPedidos(pedidos, {
      search: pedSearch,
      estado: pedEstadoFilter,
      sede: pedSedeFilter,
      origen: hasCatalog ? pedOrigenFilter : 'all',
      elevado: hasCatalogAr ? pedElevadoFilter : 'all',
      sortBy: pedSortBy
    });
    const activePedCount = countActivePedFilters();
    const hasPedActive = activePedCount > 0 || pedSearch.trim() !== '';

    const filteredCatalog = filterAndSortCatalog(
      catalogItems,
      {
        search: catalogSearch,
        category: catFilter,
        quickFilter: catQuickFilter,
        sortBy: catSortBy
      },
      { getCartQty: itemCartQty }
    );
    const hasAsdPriceFlag = isAsd && typeof data?.materialShowPrices === 'boolean';
    const asdShowPrices = Boolean(data?.materialShowPrices);
    const asdCatalogUrl = isAsd ? buildPublicWebAppUrl('materiale') : '';
    const asdCatalogCard = isAsd
      ? `
        <div class="card dobok-accent" style="padding:12px 14px;">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
            <div style="min-width:0;">
              <strong style="font-size:0.9rem;display:block;">${tr('Precios en el catálogo web', 'Prezzi nel catalogo web')}</strong>
              <span class="hint" style="margin:0;">${
                hasAsdPriceFlag
                  ? asdShowPrices
                    ? tr('Los alumnos ven los precios en € en ?page=materiale.', 'Gli allievi vedono i prezzi in € su ?page=materiale.')
                    : tr('Ocultos: se muestra "In palestra" en ?page=materiale.', 'Nascosti: appare "In palestra" su ?page=materiale.')
                  : tr('Activá o escondé los precios en ?page=materiale.', 'Mostra o nascondi i prezzi su ?page=materiale.')
              }</span>
            </div>
            <button type="button" id="asd-toggle-prices-btn" class="btn ${hasAsdPriceFlag && asdShowPrices ? 'btn-success' : 'btn-outline'} btn-sm" style="white-space:nowrap;">
              ${
                hasAsdPriceFlag
                  ? asdShowPrices
                    ? tr('Precios: VISIBLES', 'Prezzi: VISIBILI')
                    : tr('Precios: OCULTOS', 'Prezzi: NASCOSTI')
                  : tr('Alternar precios', 'Cambia prezzi')
              }
            </button>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:10px;">
            ${asdCatalogUrl ? `<a href="${esc(asdCatalogUrl)}" target="_blank" rel="noopener" class="btn btn-outline btn-sm">${tr('Abrir', 'Apri')}</a>` : ''}
            <button type="button" id="asd-cat-copy-link" class="btn btn-outline btn-sm" style="flex:1;">${tr('Copiar enlace', 'Copia link')}</button>
            <button type="button" id="asd-cat-wa-link" class="btn btn-success btn-sm" style="flex:1;">${tr('Enviar por WA', 'Invia su WA')}</button>
          </div>
        </div>
      `
      : '';

    container.innerHTML = `
      ${asdCatalogCard}
      <div class="card">
        <div class="mode-switch" style="margin-bottom:10px;">
          ${
            hasCatalog
              ? `<button type="button" class="mode-btn ${subtab === 'catalogo' ? 'active' : ''}" data-subtab="catalogo">
                   Catálogo (${catalogItems.length})
                 </button>`
              : ''
          }
          <button type="button" class="mode-btn ${subtab === 'pedidos' ? 'active' : ''}" data-subtab="pedidos">
            ${tr('Pedidos', 'Ordini')} (${pedidos.length})
          </button>
          <button type="button" class="mode-btn ${subtab === 'inventario' ? 'active' : ''}" data-subtab="inventario">
            ${hasCatalog ? 'Mi Stock' : tr('Inventario', 'Inventario')} (${items.length})
          </button>
        </div>

        ${
          subtab === 'catalogo' && hasCatalog
            ? renderCatalogControls(catalogItems, isLocalEur, catCategories, filteredCatalog.length)
            : subtab === 'inventario'
              ? `${
                  items.length
                    ? `<div class="stock-summary-strip">
                         <button type="button" class="stock-summary-pill ${invAvailFilter === 'all' ? 'is-active' : ''}" data-inv-pill="all">
                           📦 ${invKpis.totalUnits} u.${invKpis.estimatedValue > 0 ? ` · ${esc(formatMoney(invKpis.estimatedValue))}` : ''}
                         </button>
                         <button type="button" class="stock-summary-pill ${invAvailFilter === 'incoming' ? 'is-active' : ''}" data-inv-pill="incoming">
                           🚚 ${invKpis.incomingUnits} ${tr('en camino', 'in arrivo')}
                         </button>
                         <button type="button" class="stock-summary-pill ${invAvailFilter === 'low_or_out' ? 'is-active' : invKpis.lowOrOutCount > 0 ? 'is-warn' : ''}" data-inv-pill="low_or_out">
                           ⚠️ ${invKpis.lowOrOutCount} ${tr('bajo/0', 'basso/0')}
                         </button>
                       </div>`
                    : ''
                }
                 <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:8px;">
                   <button type="button" id="stock-new-btn" class="btn btn-primary btn-sm" style="flex:1;">+ ${tr('Nuevo', 'Nuovo')}</button>
                   <button type="button" id="stock-quick-btn" class="btn btn-outline btn-sm" style="flex:1;">⚡ ${tr('Carga rápida', 'Rapido')}</button>
                   <button type="button" id="stock-ia-inv-btn" class="btn btn-ia btn-sm" style="flex:1;">✨ IA</button>
                   ${items.length ? `<button type="button" id="stock-csv-btn" class="btn btn-outline btn-sm">📥 CSV</button>` : ''}
                 </div>
                 <div class="chips-row" style="margin-bottom:8px;">
                   ${invCategories
                     .map(
                       (c) =>
                         `<button type="button" class="chip ${catFilter === c ? 'active' : ''}" data-cat="${esc(c)}">${esc(c === 'Todos' ? tr('Todos', 'Tutti') : c)}</button>`
                     )
                     .join('')}
                 </div>
                 ${renderOptionBBar({
                   inputId: 'inv-search',
                   btnId: 'inv-filters-btn',
                   placeholder: tr('Buscar artículo o nota...', 'Cerca articolo o nota...'),
                   searchValue: invSearch,
                   showFilters: showInvFilters,
                   activeCount: activeInvCount,
                   filterLabel: tr('Filtros', 'Filtri'),
                   extraHtml: `<button type="button" id="inv-exam-belts-btn" class="btn btn-outline btn-sm info-icon-btn ${showExamBelts ? 'is-active' : ''}" aria-expanded="${showExamBelts}" title="${tr('Cinturones próximo examen', 'Cinture prossimo esame')}">🥋${beltForecast.hasExam ? (beltForecast.totalMissing > 0 ? ` <span class="info-dot">${beltForecast.totalMissing}</span>` : ' ✓') : ''}</button>`
                 })}
                 ${
                   showInvFilters
                     ? `<div class="info-filter-panel">
                         <div class="info-kpi-grid">
                           <button type="button" class="info-kpi-card is-ready ${invAvailFilter === 'in_stock' ? 'active' : ''}" data-inv-kpi="in_stock">
                             <strong>${invKpis.inStockCount}</strong>
                             <span>${tr('Con stock (>0)', 'Con stock (>0)')}</span>
                           </button>
                           <button type="button" class="info-kpi-card ${invAvailFilter === 'incoming' ? 'active' : ''}" data-inv-kpi="incoming">
                             <strong>${invKpis.incomingItemsCount}</strong>
                             <span>${tr('En camino', 'In arrivo')}</span>
                           </button>
                           <button type="button" class="info-kpi-card is-warn ${invAvailFilter === 'low_or_out' ? 'active' : ''}" data-inv-kpi="low_or_out">
                             <strong>${invKpis.lowOrOutCount}</strong>
                             <span>${tr('Bajo / Sin stock', 'Basso / Esaurito')}</span>
                           </button>
                           <button type="button" class="info-kpi-card ${invAvailFilter === 'reserved' ? 'active' : ''}" data-inv-kpi="reserved">
                             <strong>${invKpis.reservedCount}</strong>
                             <span>${tr('Con nota / Reserv.', 'Con nota / Riserv.')}</span>
                           </button>
                         </div>
                         <div class="grid-2">
                           <div class="field" style="margin:0;">
                             <label for="inv-avail-sel">${tr('Disponibilidad', 'Disponibilità')}</label>
                             <select id="inv-avail-sel">
                               <option value="all" ${invAvailFilter === 'all' ? 'selected' : ''}>${tr('Todos', 'Tutti')}</option>
                               <option value="in_stock" ${invAvailFilter === 'in_stock' ? 'selected' : ''}>${tr('Con stock (>0)', 'Disponibile (>0)')}</option>
                               <option value="incoming" ${invAvailFilter === 'incoming' ? 'selected' : ''}>${tr('En camino (>0)', 'In arrivo (>0)')}</option>
                               <option value="low_or_out" ${invAvailFilter === 'low_or_out' ? 'selected' : ''}>${tr('Bajo o sin stock (≤1)', 'Basso o esaurito (≤1)')}</option>
                               <option value="out_of_stock" ${invAvailFilter === 'out_of_stock' ? 'selected' : ''}>${tr('Sin stock (=0)', 'Esaurito (=0)')}</option>
                               <option value="reserved" ${invAvailFilter === 'reserved' ? 'selected' : ''}>${tr('Reservados / Con nota', 'Riservati / Con nota')}</option>
                             </select>
                           </div>
                           <div class="field" style="margin:0;">
                             <label for="inv-sort-sel">${tr('Ordenar por', 'Ordina per')}</label>
                             <select id="inv-sort-sel">
                               <option value="avail_desc" ${invSortBy === 'avail_desc' ? 'selected' : ''}>${tr('Disponibles primero (mayor → menor)', 'Disponibili prima (alto → basso)')}</option>
                               <option value="name_asc" ${invSortBy === 'name_asc' ? 'selected' : ''}>${tr('Nombre (A–Z)', 'Nome (A–Z)')}</option>
                               <option value="name_desc" ${invSortBy === 'name_desc' ? 'selected' : ''}>${tr('Nombre (Z–A)', 'Nome (Z–A)')}</option>
                               <option value="avail_asc" ${invSortBy === 'avail_asc' ? 'selected' : ''}>${tr('Menor stock primero', 'Meno stock prima')}</option>
                               <option value="incoming_desc" ${invSortBy === 'incoming_desc' ? 'selected' : ''}>${tr('En camino primero', 'In arrivo prima')}</option>
                               <option value="cat_name" ${invSortBy === 'cat_name' ? 'selected' : ''}>${tr('Categoría y Nombre', 'Categoria e Nome')}</option>
                             </select>
                           </div>
                         </div>
                         <label style="display:flex;align-items:center;gap:8px;font-size:0.82rem;color:var(--muted);">
                           <input id="stock-archived-chk" type="checkbox" ${includeArchived ? 'checked' : ''}>
                           ${tr('Incluir archivados / entregados', 'Includi archiviati / consegnati')}
                         </label>
                       </div>`
                     : ''
                 }
                 ${renderFilterMetaBar({
                   shownCount: filteredInv.length,
                   totalCount: items.length,
                   hasActive: hasInvActive,
                   resetBtnId: 'inv-reset-filters',
                   mostrandoLabel: tr('Mostrando', 'Visualizzati'),
                   deLabel: tr('de', 'su'),
                   resetLabel: tr('Limpiar filtros', 'Azzera filtri')
                 })}`
              : `${
                  pedidos.length
                    ? `<div class="stock-summary-strip">
                         <button type="button" class="stock-summary-pill ${pedEstadoFilter === 'pending_active' ? 'is-active' : ''}" data-ped-pill="pending_active">
                           ⏳ ${pedKpis.pendingCount} ${tr('activos', 'attivi')}
                         </button>
                         <button type="button" class="stock-summary-pill ${pedEstadoFilter === 'ready' ? 'is-active' : ''}" data-ped-pill="ready">
                           ✅ ${pedKpis.readyCount} ${tr('listos', 'pronti')}
                         </button>
                         <button type="button" class="stock-summary-pill ${pedEstadoFilter === 'Entregado' ? 'is-active' : ''}" data-ped-pill="Entregado">
                           📦 ${pedKpis.deliveredCount} ${tr('entregados', 'consegnati')}
                         </button>
                       </div>`
                    : ''
                }
                 <div style="display:flex;justify-content:flex-end;gap:8px;flex-wrap:wrap;margin-bottom:8px;">
                   <button type="button" id="stock-ia-ped-btn" class="btn btn-ia btn-sm">✨ IA</button>
                   <button type="button" id="stock-new-order-btn" class="btn btn-primary btn-sm">+ ${tr('Nuevo Pedido', 'Nuovo Ordine')}</button>
                 </div>
                 ${renderOptionBBar({
                   inputId: 'ped-search',
                   btnId: 'ped-filters-btn',
                   placeholder: tr('Buscar alumno, ID o artículo...', 'Cerca allievo, ID o articolo...'),
                   searchValue: pedSearch,
                   showFilters: showPedFilters,
                   activeCount: activePedCount,
                   filterLabel: tr('Filtros', 'Filtri')
                 })}
                 ${
                   showPedFilters
                     ? `<div class="info-filter-panel">
                         <div class="info-kpi-grid">
                           <button type="button" class="info-kpi-card is-warn ${pedEstadoFilter === 'pending_active' ? 'active' : ''}" data-ped-kpi="pending_active">
                             <strong>${pedKpis.pendingCount}</strong>
                             <span>${tr('Pendientes', 'In corso')}</span>
                           </button>
                           <button type="button" class="info-kpi-card is-ready ${pedEstadoFilter === 'ready' ? 'active' : ''}" data-ped-kpi="ready">
                             <strong>${pedKpis.readyCount}</strong>
                             <span>${tr('Listos', 'Pronti')}</span>
                           </button>
                           <button type="button" class="info-kpi-card ${pedEstadoFilter === 'Entregado' ? 'active' : ''}" data-ped-kpi="Entregado">
                             <strong>${pedKpis.deliveredCount}</strong>
                             <span>${tr('Entregados', 'Consegnati')}</span>
                           </button>
                           ${
                             hasCatalogAr
                               ? `<button type="button" class="info-kpi-card ${pedElevadoFilter === 'not_elevated' ? 'active' : ''}" data-ped-elev-kpi="not_elevated">
                                    <strong>${pedKpis.notElevatedCount}</strong>
                                    <span>Sin elevar</span>
                                  </button>`
                               : `<button type="button" class="info-kpi-card ${pedEstadoFilter === 'all' ? 'active' : ''}" data-ped-kpi="all">
                                    <strong>${pedKpis.totalCount}</strong>
                                    <span>${tr('Todos', 'Tutti')}</span>
                                  </button>`
                           }
                         </div>
                         <div class="grid-2">
                           <div class="field" style="margin:0;">
                             <label for="ped-estado-sel">${tr('Estado', 'Stato')}</label>
                             <select id="ped-estado-sel">
                               <option value="all" ${pedEstadoFilter === 'all' ? 'selected' : ''}>${tr('Todos', 'Tutti')}</option>
                               <option value="pending_active" ${pedEstadoFilter === 'pending_active' ? 'selected' : ''}>${tr('Solo pendientes (activos)', 'Solo attivi (in corso)')}</option>
                               <option value="ready" ${pedEstadoFilter === 'ready' ? 'selected' : ''}>${tr('Listos para entregar', 'Pronti per consegna')}</option>
                               ${pedEstados.map((st) => `<option value="${esc(st)}" ${pedEstadoFilter === st ? 'selected' : ''}>${esc(estadoLabel(st))}</option>`).join('')}
                             </select>
                           </div>
                           <div class="field" style="margin:0;">
                             <label for="ped-sede-sel">Sede</label>
                             <select id="ped-sede-sel">
                               <option value="all" ${pedSedeFilter === 'all' ? 'selected' : ''}>${tr('Todas', 'Tutte')}</option>
                               ${pedSedes.map((s) => `<option value="${esc(s)}" ${pedSedeFilter === s ? 'selected' : ''}>${esc(s)}</option>`).join('')}
                             </select>
                           </div>
                         </div>
                         ${
                           hasCatalog
                             ? `<div class="grid-2">
                                 <div class="field" style="margin:0;">
                                   <label for="ped-origen-sel">Origen</label>
                                   <select id="ped-origen-sel">
                                     <option value="all" ${pedOrigenFilter === 'all' ? 'selected' : ''}>Todos</option>
                                     <option value="alumno_link" ${pedOrigenFilter === 'alumno_link' ? 'selected' : ''}>Link alumnos</option>
                                     <option value="propio" ${pedOrigenFilter === 'propio' ? 'selected' : ''}>Propio</option>
                                   </select>
                                 </div>
                                 ${
                                   hasCatalogAr
                                     ? `<div class="field" style="margin:0;">
                                         <label for="ped-elevado-sel">Elevado</label>
                                         <select id="ped-elevado-sel">
                                           <option value="all" ${pedElevadoFilter === 'all' ? 'selected' : ''}>Todos</option>
                                           <option value="not_elevated" ${pedElevadoFilter === 'not_elevated' ? 'selected' : ''}>Sin elevar</option>
                                           <option value="elevated" ${pedElevadoFilter === 'elevated' ? 'selected' : ''}>Elevado ✓</option>
                                         </select>
                                       </div>`
                                     : ''
                                 }
                               </div>`
                             : ''
                         }
                         <div class="field" style="margin:0;">
                           <label for="ped-sort-sel">${tr('Ordenar por', 'Ordina per')}</label>
                           <select id="ped-sort-sel">
                             <option value="pending_first" ${pedSortBy === 'pending_first' ? 'selected' : ''}>${tr('Pendientes primero', 'In corso prima')}</option>
                             <option value="newest" ${pedSortBy === 'newest' ? 'selected' : ''}>${tr('Más recientes primero', 'Più recenti prima')}</option>
                             <option value="oldest" ${pedSortBy === 'oldest' ? 'selected' : ''}>${tr('Más antiguos primero', 'Più vecchi prima')}</option>
                             <option value="name_asc" ${pedSortBy === 'name_asc' ? 'selected' : ''}>${tr('Alumno (A–Z)', 'Allievo (A–Z)')}</option>
                             <option value="sede_name" ${pedSortBy === 'sede_name' ? 'selected' : ''}>${tr('Sede y Alumno', 'Sede e Allievo')}</option>
                           </select>
                         </div>
                       </div>`
                     : ''
                 }
                 ${renderFilterMetaBar({
                   shownCount: filteredPedidos.length,
                   totalCount: pedidos.length,
                   hasActive: hasPedActive,
                   resetBtnId: 'ped-reset-filters',
                   mostrandoLabel: tr('Mostrando', 'Visualizzati'),
                   deLabel: tr('de', 'su'),
                   resetLabel: tr('Limpiar filtros', 'Azzera filtri')
                 })}`
        }
      </div>

      ${subtab === 'inventario' && showExamBelts ? renderExamBeltsCard(beltForecast) : ''}
      ${
        subtab === 'catalogo' && hasCatalog
          ? renderCatalogoAr(filteredCatalog)
          : subtab === 'inventario'
            ? renderInventario(filteredInv, items.length)
            : renderPedidos(filteredPedidos, pedidos.length)
      }
    `;

    bindEvents();
  }

  function renderCatalogControls(catalogItems = [], isLocalEur = false, catCategories = categories, shownCount = 0) {
    const prof = getProfile();
    const isMasterUser = prof.role === 'master';
    const tier = catalogData?.effectiveTier || prof.catalogTier || (isMasterUser ? 5 : 1);
    const canAdmin = Boolean(catalogData?.canManageCatalog);
    const hasSoloInst = (catalogItems || []).some((i) => Boolean(i?.soloInstructor));
    const hasCatActive =
      catFilter !== 'Todos' ||
      catalogSearch.trim() !== '' ||
      catQuickFilter !== 'all' ||
      catSortBy !== 'default';
    return `
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px;">
        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
          ${
            isLocalEur
              ? '<span class="badge badge-gold">Catálogo EUR · Editable</span>'
              : isMasterUser
                ? '<span class="badge badge-gold">Escalón 5 · Sahyonim (sin traslado)</span>'
                : `<span class="badge badge-gold">Escalón ${tier}</span>`
          }
          ${!isLocalEur && catalogData?.vigencia ? `<span class="hint" style="font-size:0.76rem;">Lista ${esc(catalogData.vigencia)}</span>` : ''}
        </div>
        ${
          isLocalEur
            ? `<button type="button" id="cat-local-new-btn" class="btn btn-primary btn-sm">+ Artículo / Protección</button>`
            : `<div style="display:flex;gap:6px;flex-wrap:wrap;">
                 ${isMasterUser ? `<button type="button" id="cat-open-receipts-btn" class="btn btn-outline btn-sm">Recepción / Sahyonim</button>` : ''}
                 ${
                   canAdmin
                     ? `<button type="button" id="cat-bulk-btn" class="btn btn-outline btn-sm">% Inflación</button>
                        <button type="button" id="cat-new-item-btn" class="btn btn-primary btn-sm">+ Artículo</button>`
                     : ''
                 }
               </div>`
        }
      </div>
      <div class="field" style="margin-bottom:8px;">
        <input id="cat-ar-search" type="search" value="${esc(catalogSearch)}" placeholder="${isLocalEur ? 'Buscar Dobok, casco, guantes, talle...' : 'Buscar artículo (ej. Dobok T3, Bucal, Libreta)...'}">
      </div>
      <div class="chips-row" style="margin-bottom:0;">
        ${catCategories
          .map((c) => `<button type="button" class="chip ${catFilter === c ? 'active' : ''}" data-cat="${esc(c)}">${esc(c)}</button>`)
          .join('')}
      </div>
      <div class="filter-inline-bar">
        <div class="field" style="margin:0;">
          <label for="cat-sort-sel">Ordenar</label>
          <select id="cat-sort-sel">
            <option value="default" ${catSortBy === 'default' ? 'selected' : ''}>Predeterminado</option>
            <option value="name_asc" ${catSortBy === 'name_asc' ? 'selected' : ''}>Nombre (A–Z)</option>
            <option value="price_asc" ${catSortBy === 'price_asc' ? 'selected' : ''}>Precio menor → mayor</option>
            <option value="price_desc" ${catSortBy === 'price_desc' ? 'selected' : ''}>Precio mayor → menor</option>
            <option value="cart_first" ${catSortBy === 'cart_first' ? 'selected' : ''}>En carrito primero</option>
          </select>
        </div>
        <div class="field" style="margin:0;">
          <label for="cat-quick-sel">Filtro rápido</label>
          <select id="cat-quick-sel">
            <option value="all" ${catQuickFilter === 'all' ? 'selected' : ''}>Todos</option>
            <option value="in_cart" ${catQuickFilter === 'in_cart' ? 'selected' : ''}>En carrito</option>
            ${hasSoloInst ? `<option value="solo_instructor" ${catQuickFilter === 'solo_instructor' ? 'selected' : ''}>Solo instructor</option>` : ''}
          </select>
        </div>
      </div>
      ${renderFilterMetaBar({
        shownCount,
        totalCount: catalogItems.length,
        hasActive: hasCatActive,
        resetBtnId: 'cat-reset-filters'
      })}
    `;
  }

  function renderCatalogoAr(filtered) {
    if (!catalogData) {
      return `
        <div class="card">
          <h3 class="card-title" style="margin-bottom:6px;">Catálogo de Material</h3>
          <p class="hint" style="margin:0;">No pudimos cargar el catálogo en este momento. Verificá tu conexión o actualizá desde Arriba.</p>
        </div>
      `;
    }

    const isLocalEur = hasLocalEurCatalog || catalogData?.mode === 'local_eur';
    const isMasterUser = getProfile().role === 'master';
    const publicCatalogUrl = buildPublicWebAppUrl('catalogo');
    const showPublicPrices = catalogData.showPublicPrices !== false;
    const tier = catalogData.effectiveTier || (isMasterUser ? 5 : 1);
    const canAdmin = Boolean(catalogData.canManageCatalog);
    const fmtCatMoney = (val) => (isLocalEur ? formatMoney(val) : fmtArs(val));

    const entries = getCartEntries();
    const cartQty = entries.reduce((acc, e) => acc + e.qty, 0);
    const cartCost = entries.reduce((acc, e) => acc + Number(e.miPrecioARS || 0) * e.qty, 0);
    const cartPub = entries.reduce((acc, e) => acc + Number(e.precioPublicoARS || 0) * e.qty, 0);

    const publicLinkCard = publicCatalogUrl
      ? `
        <div class="card dobok-accent" style="padding:12px 14px;">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px;">
            <div>
              <strong style="font-size:0.92rem;">Enlace Catálogo Alumnos</strong>
              <div class="hint" style="margin:0;">${isLocalEur ? 'Tus alumnos ven el Dobok Fujimae con guía de talles y tus protecciones en €.' : 'Tus alumnos ven solo artículos públicos y precios de lista.'}</div>
            </div>
          </div>
          <label style="display:flex;align-items:center;gap:8px;font-size:0.82rem;margin:6px 0 10px;cursor:pointer;">
            <input id="cat-show-prices-chk" type="checkbox" ${showPublicPrices ? 'checked' : ''}>
            Mostrar precios públicos en el enlace (desmarcar = "A consultar")
          </label>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <a href="${esc(publicCatalogUrl)}" target="_blank" rel="noopener" class="btn btn-outline btn-sm">Abrir</a>
            <button type="button" id="cat-copy-link" class="btn btn-outline btn-sm" style="flex:1;">Copiar enlace</button>
            <button type="button" id="cat-wa-link" class="btn btn-success btn-sm" style="flex:1;">Enviar por WA</button>
          </div>
        </div>
      `
      : '';

    const cartBanner =
      cartQty > 0
        ? `
          <div class="card" style="border:2px solid var(--accent);background:#080808;color:#F8FAFC;padding:12px 14px;">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">
              <div>
                <strong style="color:#FFFFFF;">Pedido en armado · ${cartQty} ${cartQty === 1 ? 'ítem' : 'ítems'}</strong>
                <div class="hint" style="color:#CBD5E1;margin:2px 0 0;">
                  ${
                    isLocalEur
                      ? `Total estimado: <strong style="color:#FDE68A;">${esc(fmtCatMoney(cartPub))}</strong>`
                      : isMasterUser
                        ? `Costo Esc. 5 (sin traslado): <strong style="color:#FDE68A;">${esc(fmtArs(cartCost))}</strong>${cartPub > 0 ? ` · Público: ${esc(fmtArs(cartPub))}` : ''}`
                        : `Tu costo (Esc. ${tier}): <strong style="color:#FDE68A;">${esc(fmtArs(cartCost))}</strong>${cartPub > 0 ? ` · Público: ${esc(fmtArs(cartPub))}` : ''}`
                  }
                </div>
              </div>
              <div style="display:flex;gap:6px;">
                <button type="button" id="cat-clear-cart-btn" class="btn btn-outline btn-sm" style="color:#F8FAFC;border-color:rgba(255,255,255,0.28);">Vaciar</button>
                <button type="button" id="cat-checkout-btn" class="btn btn-primary btn-sm">Armar pedido (${cartQty})</button>
              </div>
            </div>
          </div>
        `
        : '';

    const listHtml = filtered.length
      ? filtered
          .map((item) => {
            const vars = Array.isArray(item.variantes) && item.variantes.length ? item.variantes : ['Único'];
            const qty = itemCartQty(item.id);
            const rawPub = item.precioPublico ?? item.precioPublicoARS;
            const pubTxt =
              rawPub === null || rawPub === undefined
                ? 'Solo instructor'
                : Number(rawPub) === 0
                  ? 'A consultar'
                  : fmtCatMoney(rawPub);
            const myCostTxt =
              item.miPrecioARS === null || item.miPrecioARS === undefined || item.miPrecioARS === 0
                ? 'A consultar'
                : fmtArs(item.miPrecioARS);

            return `
              <div class="card" style="padding:12px;">
                <div class="card-header" style="margin-bottom:6px;">
                  <div style="min-width:0;flex:1;">
                    <div class="hint" style="font-size:0.72rem;text-transform:uppercase;margin-bottom:2px;">
                      ${esc(item.categoria)}${item.subcategoria && item.subcategoria !== item.categoria ? ` · ${esc(item.subcategoria)}` : ''}
                    </div>
                    <strong>${esc(item.nombre)}</strong>
                    ${item.notas ? `<div class="hint" style="margin:2px 0 0;">${esc(item.notas)}</div>` : ''}
                  </div>
                  <div style="display:flex;flex-direction:column;align-items:flex-end;gap:4px;">
                    ${item.soloInstructor ? `<span class="badge badge-amber">Solo inst.</span>` : ''}
                    ${item.active === false ? `<span class="badge badge-red">${isLocalEur ? 'Oculto' : 'Inactivo'}</span>` : ''}
                    ${qty > 0 ? `<span class="badge badge-green">×${qty}</span>` : ''}
                  </div>
                </div>

                ${
                  isLocalEur
                    ? `<div class="kv-grid" style="margin:8px 0;">
                         <div class="kv-item">
                           <small>Precio Público (EUR)</small>
                           <strong>${esc(pubTxt)}</strong>
                         </div>
                         <div class="kv-item">
                           <small>Talles / Variantes</small>
                           <strong>${vars.length} ${vars.length === 1 ? 'opción' : 'opciones'}</strong>
                         </div>
                       </div>`
                    : `<div class="kv-grid" style="margin:8px 0;">
                         <div class="kv-item">
                           <small>Público</small>
                           <strong>${esc(pubTxt)}</strong>
                         </div>
                         <div class="kv-item">
                           <small>${isMasterUser ? 'Esc. 5 (Sahyonim)' : `Tu Esc. ${tier}`}</small>
                           <strong>${esc(myCostTxt)}${item.margenARS > 0 ? ` · +${esc(fmtArs(item.margenARS))}` : ''}</strong>
                           ${
                             isMasterUser
                               ? `<div class="hint" style="font-size:0.72rem;margin-top:2px;">${item.trasladoARS > 0 ? `Sin traslado · Traslado red: +${esc(fmtArs(item.trasladoARS))}` : 'Sin traslado'}</div>`
                               : item.miTrasladoARS > 0
                                 ? `<div class="hint" style="font-size:0.72rem;margin-top:2px;">Base ${esc(fmtArs(item.miPrecioBaseARS))} + Traslado ${esc(fmtArs(item.miTrasladoARS))}</div>`
                                 : ''
                           }
                         </div>
                       </div>`
                }

                <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-top:8px;">
                  <div style="display:flex;align-items:center;gap:6px;flex:1;min-width:130px;">
                    ${
                      vars.length > 1
                        ? `<select class="cat-var-sel" data-var-for="${esc(item.id)}" style="min-height:36px;padding:4px 8px;">
                             ${vars.map((v) => `<option value="${esc(v)}">${esc(v)}</option>`).join('')}
                           </select>`
                        : `<span class="badge badge-gray">${esc(vars[0])}</span>`
                    }
                    ${
                      isLocalEur
                        ? `<button type="button" class="btn btn-outline btn-sm" data-cat-local-edit="${esc(item.id)}">Editar</button>`
                        : canAdmin
                          ? `<button type="button" class="btn btn-outline btn-sm" data-cat-edit="${esc(item.id)}">Editar</button>`
                          : ''
                    }
                  </div>
                  <div class="stepper">
                    <button type="button" class="stepper-btn" data-cat-step="${esc(item.id)}" data-delta="-1">−</button>
                    <strong>${qty}</strong>
                    <button type="button" class="stepper-btn" data-cat-step="${esc(item.id)}" data-delta="1">+</button>
                  </div>
                </div>
              </div>
            `;
          })
          .join('')
      : `<div class="card"><p class="hint">Sin artículos para esa búsqueda o categoría.</p></div>`;

    return `${publicLinkCard}${cartBanner}${listHtml}`;
  }

  function renderExamBeltsCard(forecast) {
    return `
      <div class="card bday-month-box">
        <div class="card-header" style="margin-bottom:8px;">
          <h4 class="card-title">🥋 ${tr('Cinturones próximo examen', 'Cinture prossimo esame')}</h4>
          <button type="button" id="inv-exam-belts-close" class="btn btn-ghost btn-sm">${tr('Ocultar', 'Nascondi')}</button>
        </div>
        ${
          examLoading
            ? `<p class="hint" style="margin:0;">${tr('Consultando candidatos del examen...', 'Caricamento candidati esame...')}</p>`
            : !forecast.hasExam
              ? `<p class="hint" style="margin:0;">${tr('No hay un examen abierto con candidatos cargados.', 'Nessun esame aperto con candidati.')}</p>`
              : `${forecast.examTitle ? `<div class="hint" style="margin-bottom:6px;"><strong>${esc(forecast.examTitle)}</strong>${forecast.examDate ? ` · ${esc(forecast.examDate)}` : ''} (${forecast.totalCandidates} ${tr('cand.', 'cand.')})</div>` : ''}
                 ${
                   forecast.belts.length
                     ? forecast.belts
                         .map((b) => {
                           const badge =
                             b.missing === 0
                               ? `<span class="badge badge-green">✅ OK</span>`
                               : b.missingAfterIncoming === 0
                                 ? `<span class="badge badge-blue">🚚 ${tr('Cubierto en camino', 'In arrivo')}</span>`
                                 : `<span class="badge badge-red">⚠️ ${tr('Faltan', 'Mancano')} ${b.missing}</span>`;
                           return `
                             <div class="stock-exam-row">
                               <div style="min-width:0;">
                                 <strong>${esc(b.label)}</strong>
                                 <div class="hint">${tr('Necesarios', 'Necessari')}: ${b.needed} · ${tr('En stock', 'In stock')}: ${b.available}${b.incoming > 0 ? ` · ${tr('En camino', 'In arrivo')}: ${b.incoming}` : ''}</div>
                               </div>
                               ${badge}
                             </div>
                           `;
                         })
                         .join('')
                     : `<p class="hint" style="margin:0;">${tr('Ningún candidato requiere cinturón completo nuevo.', 'Nessun candidato richiede cintura intera nuova.')}</p>`
                 }
                 ${
                   forecast.tipsCount > 0
                     ? `<div class="hint" style="margin-top:8px;">🎗️ ${tr(`Además se requieren ${forecast.tipsCount} puntas (cinta).`, `Inoltre servono ${forecast.tipsCount} punte (nastro).`)}</div>`
                     : ''
                 }`
        }
      </div>
    `;
  }

  function renderInventario(filtered, totalCount) {
    if (!totalCount) {
      return `<div class="card"><p class="hint">${tr('No hay artículos en inventario.', 'Nessun articolo in inventario.')}</p></div>`;
    }
    if (!filtered.length) {
      return `<div class="card"><p class="hint">${tr('Sin artículos que coincidan con los filtros actuales.', 'Nessun articolo corrisponde ai filtri selezionati.')}</p></div>`;
    }

    const dispLabel = isAsd ? tr('Disponible Arezzo', 'Disponibile Arezzo') : tr('Disponible Dojang', 'Disponibile Dojang');
    const arrivoLabel = isAsd ? tr('En camino', 'In arrivo') : tr('Pedido en curso', 'Ordinati');

    return filtered
      .map((item) => {
        const precioTxt = formatPrecio(item.precio);
        const nota = item.asignadoNota || item.asignado || '';
        const dispNum = Number(item.disponible || 0);
        const arrNum = Number(item.inArrivo || 0);
        const dispBadgeCls = dispNum === 0 ? 'badge-red' : dispNum === 1 ? 'badge-amber' : 'badge-green';
        const dispBadgeTxt =
          dispNum === 0
            ? tr('Sin stock', 'Esaurito')
            : dispNum === 1
              ? `${tr('Bajo', 'Basso')}: 1`
              : `Disp: ${dispNum}`;
        return `
        <div class="card" style="padding:12px;">
          <div class="card-header" style="margin-bottom:6px;">
            <div style="min-width:0;flex:1;">
              <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                <strong>${esc(item.articulo)}</strong>
                ${includeArchived && item.archived === true ? `<span class="badge badge-gray">${tr('Archivado', 'Archiviato')}</span>` : ''}
              </div>
              <div class="hint">${esc(item.categoria || tr('Sin cat.', 'Senza cat.'))}${precioTxt ? ` · ${esc(precioTxt)}` : ''}${nota ? ` · ${esc(nota)}` : ''}</div>
            </div>
            <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;">
              <span class="badge ${dispBadgeCls}">${esc(dispBadgeTxt)}</span>
              <button type="button" class="btn btn-outline btn-sm" data-stock-edit="${item.row}" aria-label="${tr('Editar', 'Modifica')}" title="${tr('Editar', 'Modifica')}">✏️</button>
            </div>
          </div>
          <div style="display:flex;justify-content:space-between;align-items:flex-end;gap:8px;flex-wrap:wrap;margin-top:8px;">
            <div>
              <small class="hint" style="display:block;">${esc(dispLabel)}</small>
              <div class="stepper">
                <button type="button" class="stepper-btn" data-step="disponible" data-row="${item.row}" data-delta="-1">−</button>
                <strong>${dispNum}</strong>
                <button type="button" class="stepper-btn" data-step="disponible" data-row="${item.row}" data-delta="1">+</button>
              </div>
            </div>
            <div style="display:flex;align-items:flex-end;gap:8px;">
              <div>
                <small class="hint" style="display:block;">${esc(arrivoLabel)}</small>
                <div class="stepper">
                  <button type="button" class="stepper-btn" data-step="inArrivo" data-row="${item.row}" data-delta="-1">−</button>
                  <strong>${arrNum}</strong>
                  <button type="button" class="stepper-btn" data-step="inArrivo" data-row="${item.row}" data-delta="1">+</button>
                </div>
              </div>
              ${arrNum > 0 ? `<button type="button" class="btn btn-outline btn-sm" data-stock-receive="${item.row}" title="${tr('Pasar de En camino a Disponible', 'Sposta da In arrivo a Disponibile')}">📦 ${tr('Recibir', 'Ricevi')}</button>` : ''}
            </div>
          </div>
        </div>`;
      })
      .join('');
  }

  function renderPedidos(pedidos, totalCount) {
    if (!totalCount) {
      return `<div class="card"><p class="hint">${tr('No hay pedidos de material registrados.', 'Nessun ordine di materiale registrato.')}</p></div>`;
    }
    if (!pedidos.length) {
      return `<div class="card"><p class="hint">${tr('No hay pedidos que coincidan con los filtros actuales.', 'Nessun ordine corrisponde ai filtri selezionati.')}</p></div>`;
    }

    const isEs = getProfile().locale === 'es-AR' || getProfile().locale === 'es-ES';

    return pedidos
      .map((p) => {
        const resumen = p.resumenArticulos || p.resumen || '';
        const detalle = p.detalleTalles || p.detalle || '';
        const waText = buildPedidoWaMessage(p, { isEs, usted: isUsted() });
        const wa = waHref(p.telefono, waText);
        const quotaTxt = p.quotaIndicativa ? formatMoney(p.quotaIndicativa) : '';
        const hasTierBreakdown = hasCatalogAr && (p.instructorCostARS > 0 || p.publicTotalARS > 0);
        const stLow = String(p.stato || '').toLowerCase();
        const isClosedPed = stLow === 'entregado' || stLow === 'consegnato' || stLow === 'cancelado' || stLow === 'annullato';
        const isReadyPed = stLow.includes('listo') || stLow.includes('pronto');
        return `
          <div class="card">
            <div class="card-header">
              <div>
                <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                  <strong>${esc(p.allievo)}</strong>
                  ${
                    hasCatalog && p.source === 'alumno_link'
                      ? '<span class="badge badge-blue">Link alumnos</span>'
                      : hasCatalog && p.escalonApplied
                        ? '<span class="badge badge-gray">Propio</span>'
                        : ''
                  }
                </div>
                <div class="hint">${esc(p.pedidoId)} · ${esc(p.sede)}${p.fecha ? ` · ${esc(p.fecha)}` : ''}</div>
              </div>
              <span class="badge ${p.stato === 'Entregado' ? 'badge-green' : p.stato === 'Listo para entregar' ? 'badge-blue' : p.stato === 'Cancelado' ? 'badge-red' : 'badge-amber'}">${esc(estadoLabel(p.stato))}</span>
            </div>
            <p style="margin:0 0 6px;font-size:0.9rem;"><strong>${esc(resumen)}</strong></p>
            <p class="hint" style="margin:0 0 8px;">
              ${esc(detalle)}
              ${
                hasTierBreakdown
                  ? `<br>Costo Esc. ${p.escalonApplied || catalogData?.effectiveTier || 1}: <strong>${esc(fmtArs(p.instructorCostARS))}</strong>${p.publicTotalARS > 0 ? ` · Público: ${esc(fmtArs(p.publicTotalARS))}` : ''}`
                  : quotaTxt
                    ? ` · ~${esc(quotaTxt)}`
                    : ''
              }
            </p>
            ${p.noteAllievo ? `<p class="hint" style="margin:0 0 6px;">${tr('Alumno', 'Allievo')}: "${esc(p.noteAllievo)}"</p>` : ''}
            ${p.noteInterne ? `<p class="hint" style="margin:0 0 8px;"><strong>${tr('Nota interna:', 'Nota interna:')}</strong> ${esc(p.noteInterne)}</p>` : ''}
            <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
              ${wa ? `<a href="${esc(wa)}" target="_blank" rel="noopener" class="btn btn-success btn-sm">WhatsApp</a>` : ''}
              ${!isClosedPed && !isReadyPed ? `<button type="button" class="btn btn-outline btn-sm" data-ped-quick-ready="${esc(p.pedidoId)}">✓ ${tr('Listo', 'Pronto')}</button>` : ''}
              ${!isClosedPed ? `<button type="button" class="btn btn-primary btn-sm" data-ped-quick-deliver="${esc(p.pedidoId)}">✓ ${tr('Entregado', 'Consegnato')}</button>` : ''}
              <button type="button" class="btn btn-outline btn-sm" data-ped-status="${esc(p.pedidoId)}">${tr('Cambiar estado', 'Cambia stato')}</button>
              ${
                hasCatalogAr
                  ? p.submittedToSuperior
                    ? `<button type="button" class="btn btn-outline btn-sm" data-ped-elevate="${esc(p.pedidoId)}" data-undo="1" title="Elevado a Dirección sin datos del alumno">Elevado ✓</button>`
                    : `<button type="button" class="btn btn-primary btn-sm" data-ped-elevate="${esc(p.pedidoId)}">Elevar a Dirección</button>`
                  : ''
              }
            </div>
          </div>
        `;
      })
      .join('');
  }

  function bindEvents() {
    container.querySelectorAll('[data-subtab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        playTap();
        subtab = btn.getAttribute('data-subtab');
        render();
      });
    });

    container.querySelectorAll('[data-cat]').forEach((btn) => {
      btn.addEventListener('click', () => {
        playTap();
        catFilter = btn.getAttribute('data-cat');
        render();
      });
    });

    bindSearchInputWithFocus(container, '#cat-ar-search', (val) => {
      catalogSearch = val;
      render();
    });

    container.querySelector('#cat-sort-sel')?.addEventListener('change', (e) => {
      playTap();
      catSortBy = e.target.value;
      render();
    });

    container.querySelector('#cat-quick-sel')?.addEventListener('change', (e) => {
      playTap();
      catQuickFilter = e.target.value;
      render();
    });

    container.querySelector('#cat-reset-filters')?.addEventListener('click', () => {
      playTap();
      catFilter = 'Todos';
      catalogSearch = '';
      catQuickFilter = 'all';
      catSortBy = 'default';
      render();
    });

    bindSearchInputWithFocus(container, '#inv-search', (val) => {
      invSearch = val;
      render();
    });

    container.querySelector('#inv-filters-btn')?.addEventListener('click', () => {
      playTap();
      showInvFilters = !showInvFilters;
      render();
    });

    container.querySelector('#inv-avail-sel')?.addEventListener('change', (e) => {
      playTap();
      invAvailFilter = e.target.value;
      render();
    });

    container.querySelector('#inv-sort-sel')?.addEventListener('change', (e) => {
      playTap();
      invSortBy = e.target.value;
      render();
    });

    container.querySelector('#inv-reset-filters')?.addEventListener('click', () => {
      playTap();
      catFilter = 'Todos';
      invSearch = '';
      invAvailFilter = 'all';
      invSortBy = 'avail_desc';
      if (includeArchived) {
        includeArchived = false;
        loadRemote();
      } else {
        render();
      }
    });

    container.querySelectorAll('[data-inv-pill]').forEach((btn) => {
      btn.addEventListener('click', () => {
        playTap();
        const next = btn.getAttribute('data-inv-pill');
        invAvailFilter = invAvailFilter === next && next !== 'all' ? 'all' : next;
        render();
      });
    });

    container.querySelectorAll('[data-inv-kpi]').forEach((btn) => {
      btn.addEventListener('click', () => {
        playTap();
        const next = btn.getAttribute('data-inv-kpi');
        invAvailFilter = invAvailFilter === next ? 'all' : next;
        render();
      });
    });

    container.querySelector('#inv-exam-belts-btn')?.addEventListener('click', async () => {
      playTap();
      showExamBelts = !showExamBelts;
      render();
      if (showExamBelts && !examData && !examLoading) {
        examLoading = true;
        render();
        try {
          const res = await callApi('PWA_GET_EXAMEN', {});
          if (res?.data) {
            examData = res.data;
            setModuleCache('examen', examData);
          }
        } catch (_) {
          // ignore silent exam load error
        } finally {
          examLoading = false;
          if (isAlive()) render();
        }
      }
    });

    container.querySelector('#inv-exam-belts-close')?.addEventListener('click', () => {
      playTap();
      showExamBelts = false;
      render();
    });

    container.querySelector('#stock-quick-btn')?.addEventListener('click', () => {
      playTap();
      openQuickStockModal(ctx, {
        categories: buildInventoryCategories(categories, data?.items || []),
        existingItems: data?.items || [],
        onItemCreated: (optimistic, serverItems) => {
          if (serverItems && data) {
            data.items = serverItems;
          } else if (data?.items && optimistic) {
            data.items.unshift(optimistic);
          }
          if (data) setModuleCache('stock', data);
          render();
        },
        onItemMerged: (row, patch, serverItems) => {
          if (serverItems && data) {
            data.items = serverItems;
          } else if (data?.items) {
            const target = data.items.find((i) => Number(i.row) === Number(row));
            if (target) Object.assign(target, patch);
          }
          if (data) setModuleCache('stock', data);
          render();
        }
      });
    });

    container.querySelector('#stock-csv-btn')?.addEventListener('click', () => {
      playTap();
      exportInventoryCsv(data?.items || [], { isAsd });
      playSuccess();
      ctx.toast(tr('Inventario exportado en CSV.', 'Inventario esportato in CSV.'), 'ok');
    });

    bindSearchInputWithFocus(container, '#ped-search', (val) => {
      pedSearch = val;
      render();
    });

    container.querySelector('#ped-filters-btn')?.addEventListener('click', () => {
      playTap();
      showPedFilters = !showPedFilters;
      render();
    });

    container.querySelector('#ped-estado-sel')?.addEventListener('change', (e) => {
      playTap();
      pedEstadoFilter = e.target.value;
      render();
    });

    container.querySelector('#ped-sede-sel')?.addEventListener('change', (e) => {
      playTap();
      pedSedeFilter = e.target.value;
      render();
    });

    container.querySelector('#ped-origen-sel')?.addEventListener('change', (e) => {
      playTap();
      pedOrigenFilter = e.target.value;
      render();
    });

    container.querySelector('#ped-elevado-sel')?.addEventListener('change', (e) => {
      playTap();
      pedElevadoFilter = e.target.value;
      render();
    });

    container.querySelector('#ped-sort-sel')?.addEventListener('change', (e) => {
      playTap();
      pedSortBy = e.target.value;
      render();
    });

    container.querySelector('#ped-reset-filters')?.addEventListener('click', () => {
      playTap();
      pedSearch = '';
      pedEstadoFilter = 'all';
      pedSedeFilter = 'all';
      pedOrigenFilter = 'all';
      pedElevadoFilter = 'all';
      pedSortBy = 'pending_first';
      render();
    });

    container.querySelectorAll('[data-ped-pill], [data-ped-kpi]').forEach((btn) => {
      btn.addEventListener('click', () => {
        playTap();
        const next = btn.getAttribute('data-ped-pill') || btn.getAttribute('data-ped-kpi');
        pedEstadoFilter = pedEstadoFilter === next && next !== 'all' ? 'all' : next;
        render();
      });
    });

    container.querySelectorAll('[data-ped-elev-kpi]').forEach((btn) => {
      btn.addEventListener('click', () => {
        playTap();
        const next = btn.getAttribute('data-ped-elev-kpi');
        pedElevadoFilter = pedElevadoFilter === next ? 'all' : next;
        render();
      });
    });

    container.querySelector('#cat-show-prices-chk')?.addEventListener('change', async (e) => {
      playTap();
      const showPublicPrices = e.target.checked;
      try {
        await executeOrQueue('PWA_CATALOG_SAVE_SETTINGS', { showPublicPrices }, 'Ajuste precios catálogo');
        if (catalogData) catalogData.showPublicPrices = showPublicPrices;
        playSuccess();
        ctx.toast(
          showPublicPrices ? 'El enlace ahora muestra precios públicos.' : 'Precios ocultos en el enlace ("A consultar").',
          'ok'
        );
      } catch (err) {
        e.target.checked = !showPublicPrices;
        playError();
        ctx.toast(err.message || 'No se pudo actualizar.', 'err');
      }
    });

    container.querySelector('#cat-copy-link')?.addEventListener('click', async () => {
      playTap();
      const url = buildPublicWebAppUrl('catalogo');
      if (!url) return;
      try {
        await navigator.clipboard.writeText(url);
        playSuccess();
        ctx.toast('Enlace de catálogo copiado.', 'ok');
      } catch (_) {
        ctx.toast('No se pudo copiar automáticamente.', 'warn');
      }
    });

    container.querySelector('#cat-wa-link')?.addEventListener('click', () => {
      playTap();
      const url = buildPublicWebAppUrl('catalogo');
      if (!url) return;
      const msg = isUsted()
        ? `Estimado/a, le compartimos el catálogo oficial de equipo y Dobok CHUL HAK SAN para realizar su pedido:\n🔗 ${url}`
        : `¡Hola! Te paso el catálogo oficial del Dojang CHUL HAK SAN para pedir Dobok, protecciones o indumentaria:\n🔗 ${url}`;
      window.open(`https://wa.me/?text=${encodeURIComponent(msg)}`, '_blank', 'noopener');
    });

    container.querySelectorAll('[data-cat-step]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-cat-step');
        const delta = Number(btn.getAttribute('data-delta') || 0);
        const item = (catalogData?.items || []).find((i) => i.id === id);
        if (!item) return;
        const sel = container.querySelector(`select[data-var-for="${id}"]`);
        const variante = sel ? sel.value : (item.variantes?.[0] || 'Único');
        const key = `${id}::${variante}`;
        const cur = cart.get(key)?.qty || 0;
        const next = Math.max(0, Math.min(99, cur + delta));
        if (next === 0) {
          cart.delete(key);
        } else {
          cart.set(key, {
            catalogId: item.id,
            nombre: item.nombre,
            variante,
            qty: next,
            precioPublicoARS: item.precioPublicoARS,
            miPrecioARS: item.miPrecioARS
          });
        }
        playToggle(delta > 0);
        render();
      });
    });

    container.querySelector('#cat-clear-cart-btn')?.addEventListener('click', () => {
      playTap();
      cart.clear();
      render();
    });

    container.querySelector('#cat-checkout-btn')?.addEventListener('click', () => {
      playTap();
      openCatalogCheckoutModal();
    });

    container.querySelector('#cat-open-receipts-btn')?.addEventListener('click', () => {
      playTap();
      try {
        sessionStorage.setItem('chs_open_mza_modal', 'receipts');
      } catch (_) {}
      ctx.navigateTo?.('mendoza');
    });

    container.querySelector('#cat-bulk-btn')?.addEventListener('click', () => {
      playTap();
      openBulkCatalogPctModal({
        ctx,
        callFn: (action, payload) => callApi(action, payload),
        onSaved: (nextCat) => {
          if (nextCat?.items) {
            catalogData = nextCat;
            setModuleCache('catalog', catalogData);
            render();
          } else {
            return loadRemote();
          }
        }
      });
    });

    container.querySelector('#cat-new-item-btn')?.addEventListener('click', () => {
      playTap();
      openSaveCatalogItemModal({
        ctx,
        callFn: (action, payload) => callApi(action, payload),
        onSaved: (nextCat) => {
          if (nextCat?.items) {
            catalogData = nextCat;
            setModuleCache('catalog', catalogData);
            render();
          } else {
            return loadRemote();
          }
        }
      });
    });

    container.querySelector('#cat-local-new-btn')?.addEventListener('click', () => {
      playTap();
      openLocalCatalogItemModal({
        ctx,
        callFn: (action, payload) => callApi(action, payload),
        onSaved: (nextCat) => {
          if (nextCat?.items) {
            catalogData = nextCat;
            setModuleCache('catalog', catalogData);
            render();
          } else {
            return loadRemote();
          }
        }
      });
    });

    container.querySelectorAll('[data-cat-local-edit]').forEach((btn) => {
      btn.addEventListener('click', () => {
        playTap();
        const id = btn.getAttribute('data-cat-local-edit');
        const item = (catalogData?.items || []).find((i) => i.id === id);
        if (!item) return;
        openLocalCatalogItemModal({
          ctx,
          callFn: (action, payload) => callApi(action, payload),
          item,
          onSaved: (nextCat) => {
            if (nextCat?.items) {
              catalogData = nextCat;
              setModuleCache('catalog', catalogData);
              render();
            } else {
              return loadRemote();
            }
          }
        });
      });
    });

    container.querySelectorAll('[data-cat-edit]').forEach((btn) => {
      btn.addEventListener('click', () => {
        playTap();
        const id = btn.getAttribute('data-cat-edit');
        const item = (catalogData?.items || []).find((i) => i.id === id);
        if (!item) return;
        openSaveCatalogItemModal({
          ctx,
          callFn: (action, payload) => callApi(action, payload),
          item,
          onSaved: (nextCat) => {
            if (nextCat?.items) {
              catalogData = nextCat;
              setModuleCache('catalog', catalogData);
              render();
            } else {
              return loadRemote();
            }
          }
        });
      });
    });

    container.querySelector('#asd-cat-copy-link')?.addEventListener('click', async () => {
      playTap();
      const url = buildPublicWebAppUrl('materiale');
      if (!url) {
        ctx.toast(tr('Configurá tu URL en Ajustes (Modo En Vivo) para copiar el enlace.', 'Configura il tuo URL in Impostazioni (Live) per copiare il link.'), 'warn');
        return;
      }
      try {
        await navigator.clipboard.writeText(url);
        playSuccess();
        ctx.toast(tr('Enlace de catálogo copiado.', 'Link catalogo copiato.'), 'ok');
      } catch (_) {
        ctx.toast(tr('No se pudo copiar automáticamente.', 'Impossibile copiare automaticamente.'), 'warn');
      }
    });

    container.querySelector('#asd-cat-wa-link')?.addEventListener('click', () => {
      playTap();
      const url = buildPublicWebAppUrl('materiale');
      if (!url) {
        ctx.toast(tr('Configurá tu URL en Ajustes (Modo En Vivo) para compartir el enlace.', 'Configura il tuo URL in Impostazioni (Live) per condividere il link.'), 'warn');
        return;
      }
      const msg = `Ciao! Qui puoi vedere il catalogo Dobok e protezioni del Dojang CHUL HAK SAN:\n🔗 ${url}`;
      window.open(`https://wa.me/?text=${encodeURIComponent(msg)}`, '_blank', 'noopener');
    });

    container.querySelector('#asd-toggle-prices-btn')?.addEventListener('click', async (ev) => {
      const btn = ev.currentTarget;
      await withSubmitLock(btn, async () => {
        playTap();
        const prevVal = typeof data?.materialShowPrices === 'boolean' ? data.materialShowPrices : null;
        const payload = prevVal === null ? {} : { showPrices: !prevVal };
        try {
          const res = await callApi('PWA_TOGGLE_MATERIAL_PRICES', payload);
          const nextVal = Boolean(res?.data?.materialShowPrices);
          data = { ...(data || { items: [], pedidos: [] }), materialShowPrices: nextVal };
          setModuleCache('stock', data);
          playToggle(nextVal);
          ctx.toast(
            nextVal
              ? tr('Precios del catálogo ACTIVADOS.', 'Prezzi del catalogo ATTIVATI.')
              : tr('Precios del catálogo OCULTOS.', 'Prezzi del catalogo NASCOSTI.'),
            'ok'
          );
          render();
        } catch (err) {
          playError();
          ctx.toast(
            err.errorCode === 'UNKNOWN_ACTION'
              ? tr('Falta desplegar PWA_TOGGLE_MATERIAL_PRICES en gas_bot.', 'Aggiorna gas_bot per cambiare i prezzi dall\'App.')
              : err.message || tr('No se pudo actualizar el estado de precios.', 'Impossibile aggiornare i prezzi.'),
            'err'
          );
        }
      });
    });

    container.querySelector('#stock-archived-chk')?.addEventListener('change', async (e) => {
      playTap();
      includeArchived = e.target.checked;
      await loadRemote();
    });

    container.querySelector('#stock-new-btn')?.addEventListener('click', () => {
      playTap();
      openNewStockModal();
    });

    container.querySelector('#stock-new-order-btn')?.addEventListener('click', () => {
      playTap();
      openNewOrderModal();
    });
    container.querySelector('#stock-ia-inv-btn')?.addEventListener('click', () => {
      playTap();
      const meta = {
        categories: categories.filter((c) => c !== 'Todos'),
        currency: getProfile().currency || 'EUR',
        currencySymbol: getCurrencySymbol(),
        locale: getProfile().locale || 'it-IT',
        formalAddress: getProfile().formalAddress || 'vos'
      };
      const handleInvResult = (aiData) => {
        const list = Array.isArray(aiData?.items) ? aiData.items : [];
        if (!list.length) {
          playError();
          const msg = aiData?.reply || tr('No se detectaron artículos.', 'Nessun articolo rilevato.');
          ctx.toast(msg, 'warn');
          return { error: msg };
        }
        ctx.closeModal();
        const hasDoubts = list.some((it) => Array.isArray(it.dudosos) && it.dudosos.length > 0);
        if (list.length === 1 && !hasDoubts) {
          openNewStockModal(list[0]);
        } else {
          openStockInventoryBatchModal(list);
        }
      };
      const runInvAi = async ({ images = [], text = '', caption = '' }) => {
        const res = await callContextualAi({ context: 'stock_inventory', images, text, caption, statelessMeta: meta });
        if (res?.needsRedConnect) {
          openQuickRedAiConnectModal(ctx, async () => {
            const retryRes = await callContextualAi({ context: 'stock_inventory', images, text, caption, statelessMeta: meta });
            if (retryRes?.data) handleInvResult(retryRes.data);
          });
          return;
        }
        return handleInvResult(res?.data || {});
      };
      openContextualAiCaptureModal(ctx, {
        title: tr('Cargar Inventario con IA', 'Carica Magazzino con IA'),
        hint: tr(
          'Sacá foto a un remito/lista de stock o dictá los artículos y cantidades.',
          'Scatta una foto a una bolla/lista o detta gli articoli e le quantità.'
        ),
        voicePlaceholder: tr('Ej. 3 Dobok Talle 160 y 2 Cinturones Amarillos en camino', 'Es. 3 Dobok Taglia 160 e 2 Cinture Gialle in arrivo'),
        allowExcel: false,
        onPhotos: (imgs, cap) => runInvAi({ images: imgs, caption: cap }),
        onVoiceText: (txt) => runInvAi({ text: txt })
      });
    });

    container.querySelector('#stock-ia-ped-btn')?.addEventListener('click', () => {
      playTap();
      const meta = {
        sedes: getProfile().sedes || [],
        currency: getProfile().currency || 'EUR',
        currencySymbol: getCurrencySymbol(),
        locale: getProfile().locale || 'it-IT',
        formalAddress: getProfile().formalAddress || 'vos'
      };
      const handlePedResult = (aiData) => {
        const list = Array.isArray(aiData?.items) ? aiData.items : [];
        if (!list.length) {
          playError();
          const msg = aiData?.reply || tr('No se detectaron pedidos.', 'Nessun ordine rilevato.');
          ctx.toast(msg, 'warn');
          return { error: msg };
        }
        ctx.closeModal();
        const hasDoubts = list.some((it) => Array.isArray(it.dudosos) && it.dudosos.length > 0);
        if (list.length === 1 && !hasDoubts) {
          openNewOrderModal(list[0]);
        } else {
          openStockOrdersBatchModal(list);
        }
      };
      const runPedAi = async ({ images = [], text = '', caption = '' }) => {
        const res = await callContextualAi({ context: 'stock_order', images, text, caption, statelessMeta: meta });
        if (res?.needsRedConnect) {
          openQuickRedAiConnectModal(ctx, async () => {
            const retryRes = await callContextualAi({ context: 'stock_order', images, text, caption, statelessMeta: meta });
            if (retryRes?.data) handlePedResult(retryRes.data);
          });
          return;
        }
        return handlePedResult(res?.data || {});
      };
      openContextualAiCaptureModal(ctx, {
        title: tr('Cargar Pedidos con IA', 'Carica Ordini con IA'),
        hint: tr(
          'Sacá foto a tu lista de pedidos o dictá alumno y artículo.',
          'Scatta una foto alla lista ordini o detta allievo e articolo.'
        ),
        voicePlaceholder: tr('Ej. Lucas Pérez: Dobok ITFU 150 cm', 'Es. Rossi Lorenzo: Dobok ITFU 150 cm'),
        allowExcel: false,
        onPhotos: (imgs, cap) => runPedAi({ images: imgs, caption: cap }),
        onVoiceText: (txt) => runPedAi({ text: txt })
      });
    });

    container.querySelectorAll('[data-step]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await withSubmitLock(btn, async () => {
          const row = Number(btn.getAttribute('data-row'));
          const field = btn.getAttribute('data-step');
          const delta = Number(btn.getAttribute('data-delta'));
          const item = (data?.items || []).find((i) => Number(i.row) === row);
          if (!item) return;

          const nextVal = Math.max(0, Number(item[field] || 0) + delta);
          item[field] = nextVal;
          setModuleCache('stock', data);

          enqueueAndSync(
            'PWA_STOCK_UPDATE',
            { mode: 'UPDATE', row, [field]: nextVal },
            `Stock ${item.articulo}: ${nextVal}`,
            { module: 'stock', coalesceKey: `stock:${row}:${field}` }
          );
          playToggle(delta > 0);
          render();
        });
      });
    });

    container.querySelectorAll('[data-stock-edit]').forEach((btn) => {
      btn.addEventListener('click', () => {
        playTap();
        const row = Number(btn.getAttribute('data-stock-edit'));
        const item = (data?.items || []).find((i) => Number(i.row) === row);
        if (item) openEditStockModal(item);
      });
    });

    container.querySelectorAll('[data-stock-receive]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        playTap();
        const row = Number(btn.getAttribute('data-stock-receive'));
        const item = (data?.items || []).find((i) => Number(i.row) === row);
        if (!item) return;
        const inc = Number(item.inArrivo || 0);
        if (inc <= 0) return;
        if (inc === 1) {
          await applyReceiveStock(item, 1);
        } else {
          openReceiveStockModal(item);
        }
      });
    });

    container.querySelectorAll('[data-ped-quick-ready]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await withSubmitLock(btn, async () => {
          playTap();
          const pedidoId = btn.getAttribute('data-ped-quick-ready');
          const ped = (data?.pedidos || []).find((p) => p.pedidoId === pedidoId);
          if (!ped) return;
          ped.stato = 'Listo para entregar';
          setModuleCache('stock', data);
          try {
            const res = await executeOrQueue(
              'PWA_MATERIAL_UPDATE_STATUS',
              { pedidoId, stato: 'Listo para entregar', noteInterne: ped.noteInterne || '' },
              `Pedido ${pedidoId}: Listo`,
              { module: 'stock' }
            );
            playSuccess();
            ctx.toast(res?.queued ? tr('Sin señal: cambio en cola offline.', 'Offline: modifica in coda.') : tr('Pedido marcado como Listo.', 'Ordine segnato come Pronto.'), 'ok');
            if (!res?.queued && res?.data?.pedidos) {
              data = res.data;
              setModuleCache('stock', data);
            }
            render();
          } catch (err) {
            playError();
            ctx.toast(err.message || tr('No se pudo actualizar.', 'Errore.'), 'err');
          }
        });
      });
    });

    container.querySelectorAll('[data-ped-quick-deliver]').forEach((btn) => {
      btn.addEventListener('click', () => {
        playTap();
        const pedidoId = btn.getAttribute('data-ped-quick-deliver');
        const ped = (data?.pedidos || []).find((p) => p.pedidoId === pedidoId);
        if (ped) openDeliverPedidoModal(ped);
      });
    });

    container.querySelectorAll('[data-ped-status]').forEach((btn) => {
      btn.addEventListener('click', () => {
        playTap();
        openPedidoStatusModal(btn.getAttribute('data-ped-status'));
      });
    });

    container.querySelectorAll('[data-ped-elevate]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await withSubmitLock(btn, async () => {
          playTap();
          const pedidoId = btn.getAttribute('data-ped-elevate');
          const undo = btn.getAttribute('data-undo') === '1';
          try {
            await executeOrQueue(
              'PWA_MATERIAL_SUBMIT_SUPERIOR',
              { pedidoId, undo },
              undo ? `Quitar elevación ${pedidoId}` : `Elevar pedido ${pedidoId}`,
              { module: 'stock' }
            );
            playSuccess();
            ctx.toast(
              undo ? 'Pedido retirado del consolidado de Dirección.' : 'Pedido elevado a Dirección (sin datos del alumno).',
              'ok'
            );
            await loadRemote();
          } catch (err) {
            playError();
            ctx.toast(err.message || 'No se pudo elevar el pedido.', 'err');
          }
        });
      });
    });
  }

  async function ensureStudentsListLoaded(onLoaded) {
    if (studentsCacheList.length) return studentsCacheList;
    try {
      const res = await callApi('PWA_GET_STUDENTS', {});
      const list = Array.isArray(res?.data?.students) ? res.data.students : [];
      if (list.length) {
        studentsCacheList = list;
        setModuleCache('students', res.data);
        if (typeof onLoaded === 'function') onLoaded(list);
      }
    } catch (_) {}
    return studentsCacheList;
  }

  async function applyReceiveStock(item, qty) {
    const move = Math.max(1, Math.min(Number(item.inArrivo || 0), Math.round(Number(qty || 1))));
    const nextDisp = Math.max(0, Number(item.disponible || 0) + move);
    const nextArr = Math.max(0, Number(item.inArrivo || 0) - move);
    item.disponible = nextDisp;
    item.inArrivo = nextArr;
    setModuleCache('stock', data);
    enqueueAndSync(
      'PWA_STOCK_UPDATE',
      { mode: 'UPDATE', row: item.row, disponible: nextDisp, inArrivo: nextArr, includeArchived },
      `Recibir ${move}× ${item.articulo}`,
      { module: 'stock', coalesceKey: `stock:${item.row}:receive` }
    );
    playSuccess();
    ctx.toast(tr(`Recibidas ${move} u. de ${item.articulo}.`, `Ricevute ${move} u. di ${item.articulo}.`), 'ok');
    render();
  }

  function openReceiveStockModal(item) {
    const inc = Math.max(1, Number(item.inArrivo || 0));
    const html = `
      <form id="stk-receive-form" class="form-stack">
        <p style="margin:0;"><strong>${esc(item.articulo)}</strong> · ${tr('En camino', 'In arrivo')}: <strong>${inc}</strong></p>
        <div class="field">
          <label for="stk-recv-qty">${tr('Cantidad recibida', 'Quantità ricevuta')}</label>
          <input id="stk-recv-qty" type="number" min="1" max="${inc}" value="${inc}">
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button type="submit" class="btn btn-primary btn-lg" style="flex:1;">📦 ${tr(`Recibir todos (${inc})`, `Ricevi tutti (${inc})`)}</button>
          <button type="button" id="stk-recv-one" class="btn btn-outline btn-lg">${tr('Recibir 1', 'Ricevi 1')}</button>
        </div>
      </form>
    `;
    ctx.openModal(tr('Recibir Mercadería', 'Ricevi Merce'), html, (modalEl) => {
      modalEl.querySelector('#stk-receive-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const qty = Number(modalEl.querySelector('#stk-recv-qty')?.value || inc);
        ctx.closeModal();
        await applyReceiveStock(item, qty);
      });
      modalEl.querySelector('#stk-recv-one')?.addEventListener('click', async () => {
        ctx.closeModal();
        await applyReceiveStock(item, 1);
      });
    });
  }

  function openEditStockModal(item) {
    const cur = getCurrencySymbol();
    const dispLabel = isAsd ? tr('Disponible Arezzo', 'Disponibile Arezzo') : tr('Disponible Dojang', 'Disponibile Dojang');
    const arrivoLabel = isAsd ? tr('En camino', 'In arrivo') : tr('Pedido en curso', 'Ordinati');
    const baseCats = categories.filter((c) => c !== 'Todos');
    const catOpts = item.categoria && !baseCats.includes(item.categoria) ? [item.categoria, ...baseCats] : baseCats;
    const html = `
      <form id="stock-edit-form" class="form-stack">
        <div class="field">
          <label for="stk-e-art">${tr('Artículo / Talle', 'Articolo / Taglia')}</label>
          <input id="stk-e-art" type="text" required value="${esc(item.articulo || '')}">
        </div>
        <div class="grid-2">
          <div class="field">
            <label for="stk-e-cat">${tr('Categoría', 'Categoria')}</label>
            <select id="stk-e-cat">
              ${catOpts.map((c) => `<option value="${esc(c)}" ${item.categoria === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}
            </select>
          </div>
          <div class="field">
            <label for="stk-e-precio">${tr('Precio', 'Prezzo')} (${esc(cur)})</label>
            <input id="stk-e-precio" type="number" min="0" step="0.01" inputmode="decimal" value="${parseNumericPrice(item.precio)}">
          </div>
        </div>
        <div class="grid-2">
          <div class="field">
            <label for="stk-e-disp">${esc(dispLabel)}</label>
            <input id="stk-e-disp" type="number" min="0" value="${Number(item.disponible || 0)}">
          </div>
          <div class="field">
            <label for="stk-e-arr">${esc(arrivoLabel)}</label>
            <input id="stk-e-arr" type="number" min="0" value="${Number(item.inArrivo || 0)}">
          </div>
        </div>
        <div class="field">
          <label for="stk-e-nota">${tr('Asignado a / Nota', 'Assegnato a / Nota')}</label>
          <input id="stk-e-nota" type="text" value="${esc(item.asignadoNota || item.asignado || '')}">
        </div>
        ${
          !isAsd
            ? `<label style="display:flex;align-items:center;gap:8px;font-size:0.86rem;font-weight:600;">
                 <input id="stk-e-archived" type="checkbox" ${item.archived === true ? 'checked' : ''}>
                 <span>${tr('Archivar artículo (ocultar de la lista activa)', 'Archivia articolo')}</span>
               </label>`
            : ''
        }
        <button type="submit" class="btn btn-primary btn-lg">${tr('Guardar Cambios', 'Salva Modifiche')}</button>
      </form>
    `;
    ctx.openModal(tr('Editar Artículo', 'Modifica Articolo'), html, (modalEl) => {
      const formEl = modalEl.querySelector('#stock-edit-form');
      formEl?.addEventListener('submit', async (e) => {
        e.preventDefault();
        await withSubmitLock(formEl, async () => {
          const payload = {
            mode: 'UPDATE',
            row: item.row,
            articulo: modalEl.querySelector('#stk-e-art').value.trim(),
            categoria: modalEl.querySelector('#stk-e-cat').value,
            precio: parseNumericPrice(modalEl.querySelector('#stk-e-precio').value || 0),
            disponible: Math.max(0, Math.round(Number(modalEl.querySelector('#stk-e-disp').value || 0))),
            inArrivo: Math.max(0, Math.round(Number(modalEl.querySelector('#stk-e-arr').value || 0))),
            asignadoNota: modalEl.querySelector('#stk-e-nota').value.trim(),
            includeArchived
          };
          if (!isAsd) {
            payload.archived = Boolean(modalEl.querySelector('#stk-e-archived')?.checked);
          }
          try {
            const res = await executeOrQueue('PWA_STOCK_UPDATE', payload, `Editar ${payload.articulo}`, {
              module: 'stock',
              coalesceKey: `stock:${item.row}:edit`
            });
            Object.assign(item, payload);
            if (!includeArchived && payload.archived === true && data?.items) {
              data.items = data.items.filter((x) => Number(x.row) !== Number(item.row));
            }
            setModuleCache('stock', data);
            ctx.closeModal();
            playSuccess();
            if (res?.queued) {
              ctx.toast(tr('Sin señal: cambios en cola offline.', 'Offline: modifiche in coda.'), 'warn');
              render();
            } else {
              ctx.toast(tr('Artículo actualizado.', 'Articolo aggiornato.'), 'ok');
              await loadRemote();
            }
          } catch (err) {
            playError();
            ctx.toast(err.message || tr('No se pudo actualizar.', 'Errore.'), 'err');
          }
        });
      });
    });
  }

  function openDeliverPedidoModal(ped) {
    const items = data?.items || [];
    const inStockItems = items.filter((i) => i && i.archived !== true && Number(i.disponible || 0) > 0);
    const match = findMatchingStockItemForPedido(items, ped);
    const resumen = ped.resumenArticulos || ped.resumen || '';
    const html = `
      <form id="ped-deliver-form" class="form-stack">
        <p style="margin:0;"><strong>${esc(ped.allievo)}</strong> — ${esc(resumen)}</p>
        ${
          inStockItems.length
            ? `<div class="card" style="padding:10px;background:var(--surface-2);">
                 <label style="display:flex;align-items:flex-start;gap:8px;font-size:0.86rem;font-weight:600;margin-bottom:8px;">
                   <input id="deliv-dec-chk" type="checkbox" ${match?.confident ? 'checked' : ''}>
                   <span>${tr('Descontar 1 unidad de mi inventario', 'Scala 1 unità dal mio inventario')}</span>
                 </label>
                 <div class="field" style="margin:0;">
                   <label for="deliv-stock-row">${tr('Artículo a descontar', 'Articolo da scalare')}</label>
                   <select id="deliv-stock-row">
                     ${inStockItems
                       .map(
                         (i) =>
                           `<option value="${i.row}" ${match && Number(match.item.row) === Number(i.row) ? 'selected' : ''}>${esc(i.articulo)} (Disp: ${i.disponible})</option>`
                       )
                       .join('')}
                   </select>
                 </div>
               </div>`
            : `<p class="hint" style="margin:0;">${tr('No hay artículos con stock disponible para descontar.', 'Nessun articolo disponibile da scalare.')}</p>`
        }
        <button type="submit" class="btn btn-primary btn-lg">✓ ${tr('Confirmar Entrega', 'Conferma Consegna')}</button>
      </form>
    `;
    ctx.openModal(tr('Entregar Pedido', 'Consegna Ordine'), html, (modalEl) => {
      const formEl = modalEl.querySelector('#ped-deliver-form');
      formEl?.addEventListener('submit', async (e) => {
        e.preventDefault();
        await withSubmitLock(formEl, async () => {
          const shouldDec = Boolean(modalEl.querySelector('#deliv-dec-chk')?.checked);
          const stockRow = Number(modalEl.querySelector('#deliv-stock-row')?.value || 0);
          try {
            await executeOrQueue(
              'PWA_MATERIAL_UPDATE_STATUS',
              { pedidoId: ped.pedidoId, stato: 'Entregado', noteInterne: ped.noteInterne || '' },
              `Entregar ${ped.pedidoId}`,
              { module: 'stock' }
            );
            ped.stato = 'Entregado';

            if (shouldDec && stockRow > 0) {
              const stItem = (data?.items || []).find((i) => Number(i.row) === stockRow);
              if (stItem) {
                const nextDisp = Math.max(0, Number(stItem.disponible || 0) - 1);
                stItem.disponible = nextDisp;
                await executeOrQueue(
                  'PWA_STOCK_UPDATE',
                  { mode: 'UPDATE', row: stItem.row, disponible: nextDisp, includeArchived },
                  `Descontar 1× ${stItem.articulo}`,
                  { module: 'stock', coalesceKey: `stock:${stItem.row}:deliver` }
                );
              }
            }

            setModuleCache('stock', data);
            ctx.closeModal();
            playSuccess();
            ctx.toast(tr('Pedido marcado como Entregado.', 'Ordine segnato come Consegnato.'), 'ok');
            render();
          } catch (err) {
            playError();
            ctx.toast(err.message || tr('No se pudo confirmar la entrega.', 'Errore.'), 'err');
          }
        });
      });
    });
  }

  function openCatalogCheckoutModal() {
    const entries = getCartEntries();
    if (!entries.length) return;
    const isLocalEur = hasLocalEurCatalog || catalogData?.mode === 'local_eur';
    const tier = catalogData?.effectiveTier || 1;
    const totalCost = entries.reduce((acc, e) => acc + Number(e.miPrecioARS || 0) * e.qty, 0);
    const totalPub = entries.reduce((acc, e) => acc + Number(e.precioPublicoARS || 0) * e.qty, 0);
    const fmtCatMoney = (v) => (isLocalEur ? formatMoney(v) : fmtArs(v));
    const sedes = Array.isArray(getProfile().sedes) && getProfile().sedes.length ? getProfile().sedes : ['Sede Principal'];

    const html = `
      <form id="cat-checkout-form" class="form-stack">
        <div class="kv-list">
          ${entries
            .map(
              (e) =>
                `<div class="list-item"><span>${e.qty}× ${esc(e.nombre)} (${esc(e.variante)})</span><strong>${esc(fmtCatMoney(Number((isLocalEur ? e.precioPublicoARS : e.miPrecioARS) || 0) * e.qty))}</strong></div>`
            )
            .join('')}
        </div>
        ${
          isLocalEur
            ? `<div class="kv-item"><small>Total estimado (EUR)</small><strong>${esc(fmtCatMoney(totalPub))}</strong></div>`
            : `<div class="kv-grid">
                 <div class="kv-item"><small>Costo Escalón ${tier}</small><strong>${esc(fmtArs(totalCost))}</strong></div>
                 <div class="kv-item"><small>Referencia Público</small><strong>${esc(totalPub > 0 ? fmtArs(totalPub) : '—')}</strong></div>
               </div>`
        }
        <div class="field">
          <label for="cc-allievo">Alumno o referencia interna *</label>
          <input id="cc-allievo" list="cc-students-dl" type="text" required value="Pedido Propio / Reposición">
          <datalist id="cc-students-dl">
            ${studentsCacheList.map((s) => `<option value="${esc(s.cognomeNome)}"></option>`).join('')}
          </datalist>
        </div>
        <div class="grid-2">
          <div class="field">
            <label for="cc-sede">Sede</label>
            <select id="cc-sede">
              ${sedes.map((s) => `<option value="${esc(s)}">${esc(s)}</option>`).join('')}
            </select>
          </div>
          <div class="field">
            <label for="cc-tel">WhatsApp (opcional)</label>
            <input id="cc-tel" type="tel" placeholder="${isLocalEur ? '+34 6...' : '+54 9 ...'}">
          </div>
        </div>
        <div class="field">
          <label for="cc-notas">Notas internas</label>
          <input id="cc-notas" type="text" placeholder="Ej. Para clase del jueves">
        </div>
        ${
          isLocalEur
            ? ''
            : `<label style="display:flex;align-items:flex-start;gap:8px;font-size:0.84rem;background:var(--surface-2);padding:10px;border-radius:10px;">
                 <input id="cc-elevate" type="checkbox" checked>
                 <span><strong>Elevar a Dirección / Logística</strong> (sube solo artículos, talles, cantidad y costo de escalón; 0 datos del alumno).</span>
               </label>`
        }
        <button type="submit" class="btn btn-primary btn-lg">Confirmar Pedido</button>
      </form>
    `;

    ctx.openModal('Confirmar Pedido de Catálogo', html, (modalEl) => {
      const formEl = modalEl.querySelector('#cat-checkout-form');
      const allievoEl = modalEl.querySelector('#cc-allievo');
      const sedeEl = modalEl.querySelector('#cc-sede');
      const telEl = modalEl.querySelector('#cc-tel');
      const dlEl = modalEl.querySelector('#cc-students-dl');

      ensureStudentsListLoaded((list) => {
        if (dlEl) dlEl.innerHTML = list.map((s) => `<option value="${esc(s.cognomeNome)}"></option>`).join('');
      });

      allievoEl?.addEventListener('input', () => {
        const val = allievoEl.value.trim().toLowerCase();
        const st = studentsCacheList.find((s) => String(s.cognomeNome || '').trim().toLowerCase() === val);
        if (!st) return;
        if (st.cellulare && telEl && !telEl.value.trim()) telEl.value = st.cellulare;
        if (st.sede && sedeEl) {
          const opt = Array.from(sedeEl.options).find((o) => o.value.toLowerCase() === String(st.sede).toLowerCase());
          if (opt) sedeEl.value = opt.value;
        }
      });

      formEl?.addEventListener('submit', async (e) => {
        e.preventDefault();
        await withSubmitLock(formEl, async () => {
          const payload = {
            allievo: modalEl.querySelector('#cc-allievo').value.trim() || 'Pedido Propio / Reposición',
            sede: modalEl.querySelector('#cc-sede').value,
            telefono: modalEl.querySelector('#cc-tel').value.trim(),
            notas: modalEl.querySelector('#cc-notas').value.trim(),
            submitToSuperior: !isLocalEur && Boolean(modalEl.querySelector('#cc-elevate')?.checked),
            items: entries.map((x) => ({ catalogId: x.catalogId, variante: x.variante, qty: x.qty }))
          };
          try {
            const res = await executeOrQueue('PWA_CATALOG_CREATE_ORDER', payload, 'Pedido Catálogo', { module: 'stock' });
            cart.clear();
            ctx.closeModal();
            playSuccess();
            subtab = 'pedidos';
            if (res.queued) {
              ctx.toast('Sin señal: pedido guardado en cola offline.', 'warn');
              render();
            } else {
              ctx.toast('Pedido registrado en Pedidos.', 'ok');
              await loadRemote();
            }
          } catch (err) {
            playError();
            ctx.toast(err.message || 'No se pudo registrar el pedido.', 'err');
          }
        });
      });
    });
  }

  function openStockInventoryBatchModal(items) {
    const cur = getCurrencySymbol();
    const catOpts = categories.filter((c) => c !== 'Todos');
    const cardsHtml = items.map((it, idx) => {
      const cat = catOpts.includes(it.categoria) ? it.categoria : catOpts[0];
      const dup = findDuplicateStockItem(data?.items || [], it.articulo || '', cat);
      const hasDup = Boolean(dup && Number(dup.item?.row) > 0);
      return `
        <div class="ai-batch-card" data-stk-idx="${idx}">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
            <label style="display:flex;align-items:center;gap:6px;font-weight:700;font-size:0.86rem;">
              <input type="checkbox" class="sb-keep" checked>
              <span>#${idx + 1}</span>
            </label>
            ${hasDup ? `<span class="badge badge-amber">Ya existe (Disp: ${Number(dup.item.disponible || 0)})</span>` : '<span class="badge badge-green">Nuevo</span>'}
          </div>
          <div class="field" style="margin:0;">
            <label>Artículo / Talle</label>
            <input type="text" class="sb-art" value="${esc(it.articulo || '')}" required>
          </div>
          <div class="grid-2">
            <div class="field" style="margin:0;">
              <label>Categoría</label>
              <select class="sb-cat">
                ${catOpts.map((c) => `<option value="${esc(c)}" ${c === cat ? 'selected' : ''}>${esc(c)}</option>`).join('')}
              </select>
            </div>
            <div class="field" style="margin:0;">
              <label>Precio (${esc(cur)})</label>
              <input type="number" step="0.01" min="0" class="sb-precio" value="${Number(it.precio || 0)}">
            </div>
          </div>
          <div class="grid-2">
            <div class="field" style="margin:0;">
              <label>Disponible</label>
              <input type="number" min="0" class="sb-disp" value="${Number(it.disponible ?? 1)}">
            </div>
            <div class="field" style="margin:0;">
              <label>En camino</label>
              <input type="number" min="0" class="sb-arr" value="${Number(it.inArrivo ?? 0)}">
            </div>
          </div>
          ${
            hasDup
              ? `<div class="field" style="margin:0;">
                   <label>Acción</label>
                   <select class="sb-mode" data-dup-row="${Number(dup.item.row)}">
                     <option value="merge" selected>+ Sumar al existente (${esc(dup.item.articulo)})</option>
                     <option value="create">Crear fila nueva igual</option>
                   </select>
                 </div>`
              : ''
          }
        </div>
      `;
    }).join('');

    ctx.openModal(tr('Revisar Stock IA', 'Controlla Magazzino IA'), `
      <form id="stock-batch-form" class="form-stack">
        <div class="ai-prefill-banner">✨ ${tr(`Se detectaron ${items.length} artículos. Revisá y guardá.`, `Rilevati ${items.length} articoli. Controlla e salva.`)}</div>
        ${cardsHtml}
        <button type="submit" class="btn btn-primary btn-lg">${tr('Guardar seleccionados', 'Salva selezionati')}</button>
      </form>
    `, (modalEl) => {
      modalEl.querySelector('#stock-batch-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        let count = 0;
        for (const card of modalEl.querySelectorAll('.ai-batch-card')) {
          if (!card.querySelector('.sb-keep')?.checked) continue;
          const articulo = card.querySelector('.sb-art')?.value.trim() || '';
          if (!articulo) continue;
          const categoria = card.querySelector('.sb-cat')?.value || catOpts[0];
          const precio = parseNumericPrice(card.querySelector('.sb-precio')?.value || 0);
          const disponible = Math.max(0, Math.round(Number(card.querySelector('.sb-disp')?.value || 0)));
          const inArrivo = Math.max(0, Math.round(Number(card.querySelector('.sb-arr')?.value || 0)));
          const modeSel = card.querySelector('.sb-mode');
          const dupRow = modeSel && modeSel.value === 'merge' ? Number(modeSel.getAttribute('data-dup-row')) : 0;

          if (dupRow > 0) {
            const ex = (data?.items || []).find((x) => Number(x.row) === dupRow);
            if (ex) {
              const nextDisp = Math.max(0, Number(ex.disponible || 0) + disponible);
              const nextArr = Math.max(0, Number(ex.inArrivo || 0) + inArrivo);
              await executeOrQueue('PWA_STOCK_UPDATE', {
                mode: 'UPDATE',
                row: ex.row,
                articulo: ex.articulo,
                categoria: ex.categoria,
                disponible: nextDisp,
                inArrivo: nextArr,
                asignadoNota: ex.asignadoNota || '',
                precio: precio > 0 ? precio : ex.precio
              }, `Sumar stock ${ex.articulo}`, { module: 'stock', coalesceKey: `stock:${ex.row}:merge` });
              count += 1;
              continue;
            }
          }
          await executeOrQueue('PWA_STOCK_UPDATE', {
            mode: 'CREATE',
            articulo,
            categoria,
            precio,
            disponible,
            inArrivo,
            asignadoNota: ''
          }, `Stock ${articulo}`, { module: 'stock' });
          count += 1;
        }
        if (!count) {
          playError();
          ctx.toast(tr('Seleccioná al menos un artículo válido.', 'Seleziona almeno un articolo valido.'), 'warn');
          return;
        }
        ctx.closeModal();
        playSuccess();
        ctx.toast(tr(`${count} artículo(s) guardado(s).`, `${count} articoli salvati.`), 'ok');
        await loadRemote();
      });
    });
  }

  function openStockOrdersBatchModal(items) {
    const cur = getCurrencySymbol();
    const sedesList = Array.isArray(getProfile().sedes) && getProfile().sedes.length ? getProfile().sedes : [];
    const cardsHtml = items.map((it, idx) => {
      const st = matchStudentByName(it.allievo, studentsCacheList);
      return `
        <div class="ai-batch-card" data-ord-idx="${idx}">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
            <label style="display:flex;align-items:center;gap:6px;font-weight:700;font-size:0.86rem;">
              <input type="checkbox" class="ob-keep" checked>
              <span>Pedido #${idx + 1}</span>
            </label>
            ${st ? `<span class="badge badge-green">Alumno vinculado</span>` : '<span class="badge badge-gray">Manual</span>'}
          </div>
          <div class="field" style="margin:0;">
            <label>Alumno</label>
            <input type="text" class="ob-allievo" list="ord-batch-dl" value="${esc(st?.cognomeNome || it.allievo || '')}" required>
          </div>
          <div class="field" style="margin:0;">
            <label>Artículo / Talle</label>
            <input type="text" class="ob-resumen" value="${esc(it.resumen || '')}" required>
          </div>
          <div class="grid-2">
            <div class="field" style="margin:0;">
              <label>Sede</label>
              <input type="text" class="ob-sede" value="${esc(it.sede || st?.sede || sedesList[0] || '')}">
            </div>
            <div class="field" style="margin:0;">
              <label>Monto (${esc(cur)})</label>
              <input type="number" min="0" class="ob-quota" value="${Number(it.quotaIndicativa || 0)}">
            </div>
          </div>
          <input type="hidden" class="ob-tel" value="${esc(it.telefono || st?.cellulare || '')}">
        </div>
      `;
    }).join('');

    ctx.openModal(tr('Revisar Pedidos IA', 'Controlla Ordini IA'), `
      <form id="ord-batch-form" class="form-stack">
        <div class="ai-prefill-banner">✨ ${tr(`Se detectaron ${items.length} pedidos. Revisá y confirmá.`, `Rilevati ${items.length} ordini. Controlla e conferma.`)}</div>
        <datalist id="ord-batch-dl">
          ${studentsCacheList.map((s) => `<option value="${esc(s.cognomeNome)}"></option>`).join('')}
        </datalist>
        ${cardsHtml}
        <button type="submit" class="btn btn-primary btn-lg">${tr('Registrar pedidos', 'Registra ordini')}</button>
      </form>
    `, (modalEl) => {
      modalEl.querySelector('#ord-batch-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        let count = 0;
        for (const card of modalEl.querySelectorAll('.ai-batch-card')) {
          if (!card.querySelector('.ob-keep')?.checked) continue;
          const allievo = card.querySelector('.ob-allievo')?.value.trim() || '';
          const resumen = card.querySelector('.ob-resumen')?.value.trim() || '';
          if (!allievo || !resumen) continue;
          await executeOrQueue('PWA_MATERIAL_UPDATE_STATUS', {
            mode: 'CREATE',
            allievo,
            resumen,
            sede: card.querySelector('.ob-sede')?.value.trim() || '',
            telefono: card.querySelector('.ob-tel')?.value.trim() || '',
            quotaIndicativa: Number(card.querySelector('.ob-quota')?.value || 0)
          }, `Pedido ${allievo}`, { module: 'stock' });
          count += 1;
        }
        if (!count) {
          playError();
          ctx.toast(tr('Completá alumno y artículo en al menos un pedido.', 'Completa allievo e articolo in almeno un ordine.'), 'warn');
          return;
        }
        ctx.closeModal();
        playSuccess();
        ctx.toast(tr(`${count} pedido(s) registrado(s).`, `${count} ordini registrati.`), 'ok');
        await loadRemote();
      });
    });
  }

  function openNewOrderModal(prefill = null) {
    const cur = getCurrencySymbol();
    const sedesList = Array.isArray(getProfile().sedes) && getProfile().sedes.length ? getProfile().sedes : [];
    const matchedPre = prefill?.allievo ? matchStudentByName(prefill.allievo, studentsCacheList) : null;
    const preAllievo = matchedPre?.cognomeNome || prefill?.allievo || '';
    const preSede = prefill?.sede || matchedPre?.sede || sedesList[0] || '';
    const preTel = prefill?.telefono || matchedPre?.cellulare || '';
    const html = `
      <form id="stock-order-form" class="form-stack">
        ${prefill ? `<div class="ai-prefill-banner">✨ ${tr('Pedido leído por IA — revisá y confirmá.', 'Ordine letto dall\'IA — controlla e conferma.')}</div>` : ''}
        <div class="field">
          <label for="ord-allievo">${tr('Alumno', 'Allievo')}</label>
          <input id="ord-allievo" list="ord-students-dl" type="text" required value="${esc(preAllievo)}" placeholder="${tr('Buscar o escribir alumno...', "Cerca o scrivi allievo...")}">
          <datalist id="ord-students-dl">
            ${studentsCacheList.map((s) => `<option value="${esc(s.cognomeNome)}"></option>`).join('')}
          </datalist>
        </div>
        <div class="field">
          <label for="ord-resumen">${tr('Artículo / Talle / Libreta', 'Articolo / Taglia / Materiale')}</label>
          <input id="ord-resumen" type="text" required value="${esc(prefill?.resumen || '')}" placeholder="${tr('Ej. Dobok ITFU 150 cm / Libreta', 'Es. Dobok ITFU 150 cm')}">
        </div>
        <div class="grid-2">
          <div class="field">
            <label for="ord-sede">Sede</label>
            <input id="ord-sede" list="ord-sedes-dl" type="text" placeholder="Sede" value="${esc(preSede)}">
            <datalist id="ord-sedes-dl">
              ${sedesList.map((s) => `<option value="${esc(s)}"></option>`).join('')}
            </datalist>
          </div>
          <div class="field">
            <label for="ord-tel">WhatsApp / ${tr('Teléfono', 'Telefono')}</label>
            <input id="ord-tel" type="tel" value="${esc(preTel)}" placeholder="${tr('Opcional (para botón WA)', 'Opzionale (per WA)')}">
          </div>
        </div>
        <div class="field">
          <label for="ord-quota">${tr('Monto', 'Importo')} (${esc(cur)})</label>
          <input id="ord-quota" type="number" min="0" value="${Number(prefill?.quotaIndicativa || 0)}">
        </div>
        <button type="submit" class="btn btn-primary btn-lg">${tr('Registrar Pedido', 'Registra Ordine')}</button>
      </form>
    `;
    ctx.openModal(tr('Nuevo Pedido de Material', 'Nuovo Ordine Materiale'), html, (modalEl) => {
      const formEl = modalEl.querySelector('#stock-order-form');
      const allievoEl = modalEl.querySelector('#ord-allievo');
      const sedeEl = modalEl.querySelector('#ord-sede');
      const telEl = modalEl.querySelector('#ord-tel');
      const dlEl = modalEl.querySelector('#ord-students-dl');

      ensureStudentsListLoaded((list) => {
        if (dlEl) dlEl.innerHTML = list.map((s) => `<option value="${esc(s.cognomeNome)}"></option>`).join('');
      });

      allievoEl?.addEventListener('input', () => {
        const val = allievoEl.value.trim().toLowerCase();
        const st = studentsCacheList.find((s) => String(s.cognomeNome || '').trim().toLowerCase() === val);
        if (!st) return;
        if (st.sede && sedeEl) sedeEl.value = st.sede;
        if (st.cellulare && telEl) telEl.value = st.cellulare;
      });

      formEl?.addEventListener('submit', async (e) => {
        e.preventDefault();
        await withSubmitLock(formEl, async () => {
          try {
            await executeOrQueue(
              'PWA_MATERIAL_UPDATE_STATUS',
              {
                mode: 'CREATE',
                allievo: allievoEl.value.trim(),
                resumen: modalEl.querySelector('#ord-resumen').value.trim(),
                sede: sedeEl.value.trim(),
                telefono: telEl.value.trim(),
                quotaIndicativa: Number(modalEl.querySelector('#ord-quota').value || 0)
              },
              tr('Nuevo pedido material', 'Nuovo ordine materiale'),
              { module: 'stock' }
            );
            ctx.closeModal();
            playSuccess();
            ctx.toast(tr('Pedido registrado.', 'Ordine registrato.'), 'ok');
            await loadRemote();
          } catch (err) {
            playError();
            ctx.toast(err.message, 'err');
          }
        });
      });
    });
  }

  function openNewStockModal(prefill = null) {
    const cur = getCurrencySymbol();
    const dispLabel = isAsd ? tr('Disponible Arezzo', 'Disponibile Arezzo') : tr('Disponible Dojang', 'Disponibile Dojang');
    const arrivoLabel = isAsd ? tr('En camino', 'In arrivo') : tr('Pedido en curso', 'Ordinati');
    const defaultPrice = prefill?.precio && Number(prefill.precio) > 0 ? String(prefill.precio) : (cur === '€' ? '60' : '65000');
    const preCat = prefill?.categoria && categories.includes(prefill.categoria) ? prefill.categoria : '';
    const html = `
      <form id="stock-new-form" class="form-stack">
        ${prefill ? `<div class="ai-prefill-banner">✨ ${tr('Artículo leído por IA — revisá y agregá.', 'Articolo letto dall\'IA — controlla e aggiungi.')}</div>` : ''}
        <div class="field">
          <label for="stk-art">${tr('Artículo / Talle', 'Articolo / Taglia')}</label>
          <input id="stk-art" type="text" required value="${esc(prefill?.articulo || '')}" placeholder="${isAsd ? tr('Ej. Dobok ITFU Talle 160', 'Es. Dobok ITFU Taglia 160') : 'Ej. Dobok ITFU Talle 160'}">
        </div>
        <div class="grid-2">
          <div class="field">
            <label for="stk-cat">${tr('Categoría', 'Categoria')}</label>
            <select id="stk-cat">
              ${categories.filter((c) => c !== 'Todos').map((c) => `<option value="${esc(c)}" ${c === preCat ? 'selected' : ''}>${esc(c)}</option>`).join('')}
            </select>
          </div>
          <div class="field">
            <label for="stk-precio">${tr('Precio', 'Prezzo')} (${esc(cur)})</label>
            <input id="stk-precio" type="number" step="0.01" inputmode="decimal" value="${defaultPrice}">
          </div>
        </div>
        <div class="grid-2">
          <div class="field">
            <label for="stk-disp">${esc(dispLabel)}</label>
            <input id="stk-disp" type="number" min="0" value="${prefill ? Number(prefill.disponible ?? 1) : 1}">
          </div>
          <div class="field">
            <label for="stk-arr">${esc(arrivoLabel)}</label>
            <input id="stk-arr" type="number" min="0" value="${prefill ? Number(prefill.inArrivo ?? 0) : 0}">
          </div>
        </div>
        <div class="field">
          <label for="stk-nota">${tr('Asignado a / Nota', 'Assegnato a / Nota')}</label>
          <input id="stk-nota" type="text" value="${esc(prefill?.asignadoNota || '')}" placeholder="${tr('Opcional', 'Opzionale')}">
        </div>
        <div id="stk-dup-warn" class="alert" style="display:none;padding:8px 10px;border-radius:10px;background:var(--amber-soft);border:1px solid var(--amber-solid);color:var(--amber);font-size:0.84rem;"></div>
        <button type="submit" class="btn btn-primary btn-lg">${tr('Agregar al Inventario', 'Aggiungi a Inventario')}</button>
      </form>
    `;
    ctx.openModal(tr('Nuevo Artículo en Stock', 'Nuovo Articolo in Magazzino'), html, (modalEl) => {
      const formEl = modalEl.querySelector('#stock-new-form');
      const dupWarnEl = modalEl.querySelector('#stk-dup-warn');
      let forceCreate = false;
      modalEl.querySelector('#stk-art')?.addEventListener('input', () => {
        forceCreate = false;
        if (dupWarnEl) dupWarnEl.style.display = 'none';
      });
      formEl?.addEventListener('submit', async (e) => {
        e.preventDefault();
        await withSubmitLock(formEl, async () => {
          const payload = {
            mode: 'CREATE',
            articulo: modalEl.querySelector('#stk-art').value.trim(),
            categoria: modalEl.querySelector('#stk-cat').value,
            precio: parseNumericPrice(modalEl.querySelector('#stk-precio').value || 0),
            disponible: Math.max(0, Math.round(Number(modalEl.querySelector('#stk-disp').value || 0))),
            inArrivo: Math.max(0, Math.round(Number(modalEl.querySelector('#stk-arr').value || 0))),
            asignadoNota: modalEl.querySelector('#stk-nota').value.trim()
          };
          if (!forceCreate) {
            const match = findDuplicateStockItem(data?.items || [], payload.articulo, payload.categoria);
            if (match && Number(match.item?.row) > 0 && dupWarnEl) {
              dupWarnEl.style.display = 'block';
              dupWarnEl.innerHTML = `
                <div>⚠️ ${tr('Ya existe', 'Esiste già')}: <strong>${esc(match.item.articulo)}</strong> (Disp: ${Number(match.item.disponible || 0)}).</div>
                <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px;">
                  <button type="button" id="stk-dup-merge" class="btn btn-primary btn-sm">+ ${tr('Sumar al existente', "Somma all'esistente")}</button>
                  <button type="button" id="stk-dup-force" class="btn btn-outline btn-sm">${tr('Crear fila nueva igual', 'Crea comunque nuovo')}</button>
                </div>
              `;
              dupWarnEl.querySelector('#stk-dup-merge')?.addEventListener('click', async () => {
                const ex = match.item;
                const nextDisp = Math.max(0, Number(ex.disponible || 0) + payload.disponible);
                const nextArr = Math.max(0, Number(ex.inArrivo || 0) + payload.inArrivo);
                try {
                  await executeOrQueue(
                    'PWA_STOCK_UPDATE',
                    {
                      mode: 'UPDATE',
                      row: ex.row,
                      articulo: ex.articulo,
                      categoria: ex.categoria,
                      disponible: nextDisp,
                      inArrivo: nextArr,
                      asignadoNota: ex.asignadoNota || payload.asignadoNota,
                      precio: ex.precio
                    },
                    `Sumar stock ${ex.articulo}`,
                    { module: 'stock', coalesceKey: `stock:${ex.row}:merge` }
                  );
                  ex.disponible = nextDisp;
                  ex.inArrivo = nextArr;
                  setModuleCache('stock', data);
                  ctx.closeModal();
                  playSuccess();
                  ctx.toast(tr(`Sumado a ${ex.articulo} (Disp: ${nextDisp}).`, `Sommato a ${ex.articulo}.`), 'ok');
                  render();
                } catch (err) {
                  playError();
                  ctx.toast(err.message, 'err');
                }
              });
              dupWarnEl.querySelector('#stk-dup-force')?.addEventListener('click', () => {
                forceCreate = true;
                formEl.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
              });
              playTap();
              return;
            }
          }
          try {
            const res = await executeOrQueue('PWA_STOCK_UPDATE', payload, `Stock ${payload.articulo}`, { module: 'stock' });
            ctx.closeModal();
            playSuccess();
            if (res.queued) ctx.toast(tr('Sin señal: artículo en cola offline.', 'Offline: articolo in coda.'), 'warn');
            else {
              ctx.toast(tr('Artículo agregado.', 'Articolo aggiunto.'), 'ok');
              await loadRemote();
            }
          } catch (err) {
            playError();
            ctx.toast(err.message, 'err');
          }
        });
      });
    });
  }

  function openPedidoStatusModal(pedidoId) {
    const ped = (data?.pedidos || []).find((p) => p.pedidoId === pedidoId);
    if (!ped) return;
    const resumen = ped.resumenArticulos || ped.resumen || '';
    const estados = hasCatalog ? PEDIDO_ESTADOS_AR : PEDIDO_ESTADOS_IT;
    const allOpts = estados.includes(ped.stato) || !ped.stato ? estados : [ped.stato, ...estados];
    const html = `
      <form id="ped-status-form" class="form-stack">
        <p style="margin:0;"><strong>${esc(ped.allievo)}</strong> — ${esc(resumen)}</p>
        <div class="field">
          <label for="ped-stato">${tr('Estado', 'Stato')}</label>
          <select id="ped-stato">
            ${allOpts.map((s) => `<option value="${esc(s)}" ${ped.stato === s ? 'selected' : ''}>${esc(estadoLabel(s))}</option>`).join('')}
          </select>
        </div>
        <div class="field">
          <label for="ped-nota">${tr('Notas internas', 'Note interne')}</label>
          <textarea id="ped-nota">${esc(ped.noteInterne || '')}</textarea>
        </div>
        <button type="submit" class="btn btn-primary btn-lg">${tr('Actualizar Pedido', 'Aggiorna Ordine')}</button>
      </form>
    `;
    ctx.openModal(`${tr('Pedido', 'Ordine')} ${pedidoId}`, html, (modalEl) => {
      const formEl = modalEl.querySelector('#ped-status-form');
      formEl?.addEventListener('submit', async (e) => {
        e.preventDefault();
        await withSubmitLock(formEl, async () => {
          const stato = modalEl.querySelector('#ped-stato').value;
          const noteInterne = modalEl.querySelector('#ped-nota').value.trim();
          try {
            const res = await executeOrQueue(
              'PWA_MATERIAL_UPDATE_STATUS',
              { pedidoId, stato, noteInterne },
              `Pedido ${pedidoId}`,
              { module: 'stock' }
            );
            ctx.closeModal();
            playSuccess();
            if (res.queued) ctx.toast(tr('Sin señal: cambio en cola offline.', 'Offline: modifica in coda.'), 'warn');
            else {
              ctx.toast(tr('Pedido actualizado.', 'Ordine aggiornato.'), 'ok');
              await loadRemote();
            }
          } catch (err) {
            playError();
            ctx.toast(err.message, 'err');
          }
        });
      });
    });
  }

  async function loadRemote() {
    if (!isAlive()) return;
    const prof = getProfile();
    const wantAllTiers = hasCatalogAr && (prof.role === 'master' || prof.userId === 'pablo');

    const stockPromise = callApi('PWA_GET_STOCK', { includeArchived });
    const catalogPromise = hasCatalog
      ? callApi('PWA_GET_CATALOG', hasLocalEurCatalog ? { includeInactive: true } : wantAllTiers ? { includeAllTiers: true, includeInactive: true } : {})
      : Promise.resolve(null);

    const [stockRes, catalogRes] = await Promise.allSettled([stockPromise, catalogPromise]);
    if (!isAlive()) return;

    if (stockRes.status === 'fulfilled') {
      backendPending = false;
      data = stockRes.value.data;
      setModuleCache('stock', data);
      if (catalogRes.status === 'fulfilled' && catalogRes.value?.data) {
        catalogData = catalogRes.value.data;
        setModuleCache('catalog', catalogData);
      }
      render();
      ctx.setSubtitle(tr('Actualizado ahora', 'Aggiornato ora'));
      return;
    }

    const err = stockRes.reason || {};
    if (err.errorCode === 'UNKNOWN_ACTION') {
      backendPending = true;
      render();
      ctx.setSubtitle(tr('Requiere v8.13', 'Richiede v8.13'));
    } else if (data || catalogData) {
      render();
      ctx.setSubtitle(tr('Usando caché local', 'Cache locale'));
    } else {
      container.innerHTML = `<div class="card"><div class="alert-box alert-red">${esc(err.message || 'Error cargando Stock.')}</div></div>`;
    }
  }

  const unsubSync = subscribeSyncComplete((info) => {
    if (isAlive() && info.modules.includes('stock')) {
      loadRemote();
    }
  });

  render();
  await loadRemote();
  return {
    refresh: loadRemote,
    destroy: () => {
      destroyed = true;
      unsubSync();
    }
  };
}
