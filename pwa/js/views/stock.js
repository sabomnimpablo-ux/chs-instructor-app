import { callApi } from '../api.js';
import { fmtArs, openBulkCatalogPctModal, openLocalCatalogItemModal, openSaveCatalogItemModal } from '../catalogAdmin.js';
import { tr } from '../i18n.js';
import { formatMoney, getCurrencySymbol, getProfile, isFeatureEnabled, isUsted } from '../profile.js';
import { enqueueAndSync, executeOrQueue, subscribeSyncComplete, withSubmitLock } from '../offlineQueue.js';
import { getModuleCache, setModuleCache } from '../storage.js';
import { playTap, playToggle, playSuccess, playError } from '../sound.js';
import { buildPublicWebAppUrl, waHref } from '../whatsapp.js';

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
  let includeArchived = false;
  let backendPending = false;
  const cart = new Map(); // `${id}::${variante}` -> { catalogId, nombre, variante, qty, precioPublicoARS, miPrecioARS }

  const categories = isAsd
    ? ['Todos', 'Dobok', 'Abbigliamento', 'Accessori', 'Cinture', 'Punte']
    : ['Todos', 'Dobok', 'Indumentaria', 'Protecciones', 'Cinturones', 'Accesorios', 'Libretas'];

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
        <div class="mode-switch" style="margin-bottom:${subtab !== 'pedidos' ? '10px' : '0'};">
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
            ? renderCatalogControls(catalogItems, isLocalEur)
            : subtab === 'inventario'
              ? `<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px;">
                   <div class="chips-row" style="margin-bottom:0;flex:1;">
                     ${categories
                       .map(
                         (c) =>
                           `<button type="button" class="chip ${catFilter === c ? 'active' : ''}" data-cat="${esc(c)}">${esc(c === 'Todos' ? tr('Todos', 'Tutti') : c)}</button>`
                       )
                       .join('')}
                   </div>
                   <button type="button" id="stock-new-btn" class="btn btn-primary btn-sm">+ ${tr('Nuevo', 'Nuovo')}</button>
                 </div>
                 <label style="display:flex;align-items:center;gap:8px;font-size:0.8rem;color:var(--muted);">
                   <input id="stock-archived-chk" type="checkbox" ${includeArchived ? 'checked' : ''}>
                   ${tr('Incluir archivados / entregados', 'Includi archiviati / consegnati')}
                 </label>`
              : `<div style="display:flex;justify-content:flex-end;gap:8px;flex-wrap:wrap;">
                   <button type="button" id="stock-new-order-btn" class="btn btn-primary btn-sm">+ ${tr('Nuevo Pedido', 'Nuovo Ordine')}</button>
                 </div>`
        }
      </div>

      ${
        subtab === 'catalogo' && hasCatalog
          ? renderCatalogoAr()
          : subtab === 'inventario'
            ? renderInventario(items)
            : renderPedidos(pedidos)
      }
    `;

    bindEvents();
  }

  function renderCatalogControls(_, isLocalEur = false) {
    const prof = getProfile();
    const isMasterUser = prof.role === 'master';
    const tier = catalogData?.effectiveTier || prof.catalogTier || (isMasterUser ? 5 : 1);
    const canAdmin = Boolean(catalogData?.canManageCatalog);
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
        ${categories
          .map((c) => `<button type="button" class="chip ${catFilter === c ? 'active' : ''}" data-cat="${esc(c)}">${esc(c)}</button>`)
          .join('')}
      </div>
    `;
  }

  function renderCatalogoAr() {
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
    const items = catalogData.items || [];
    const tier = catalogData.effectiveTier || (isMasterUser ? 5 : 1);
    const canAdmin = Boolean(catalogData.canManageCatalog);
    const fmtCatMoney = (val) => (isLocalEur ? formatMoney(val) : fmtArs(val));

    const q = catalogSearch.trim().toLowerCase();
    const filtered = items.filter((it) => {
      if (catFilter !== 'Todos' && it.categoria !== catFilter) return false;
      if (!q) return true;
      return `${it.nombre} ${it.subcategoria || ''} ${it.categoria || ''} ${it.notas || ''}`.toLowerCase().includes(q);
    });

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

  function renderInventario(items) {
    const filtered = items.filter((i) => catFilter === 'Todos' || i.categoria === catFilter);
    if (!filtered.length) {
      return `<div class="card"><p class="hint">${tr('Sin artículos en esta categoría.', 'Nessun articolo in questa categoria.')}</p></div>`;
    }

    const dispLabel = isAsd ? tr('Disponible Arezzo', 'Disponibile Arezzo') : tr('Disponible Dojang', 'Disponibile Dojang');
    const arrivoLabel = isAsd ? tr('En camino', 'In arrivo') : tr('Pedido en curso', 'Ordinati');

    return filtered
      .map((item) => {
        const precioTxt = formatPrecio(item.precio);
        const nota = item.asignadoNota || item.asignado || '';
        return `
        <div class="card" style="padding:12px;">
          <div class="card-header" style="margin-bottom:6px;">
            <div>
              <strong>${esc(item.articulo)}</strong>
              <div class="hint">${esc(item.categoria || tr('Sin cat.', 'Senza cat.'))}${precioTxt ? ` · ${esc(precioTxt)}` : ''}${nota ? ` · ${esc(nota)}` : ''}</div>
            </div>
            <span class="badge ${item.disponible > 0 ? 'badge-green' : 'badge-amber'}">Disp: ${item.disponible}</span>
          </div>
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-top:8px;">
            <div>
              <small class="hint" style="display:block;">${esc(dispLabel)}</small>
              <div class="stepper">
                <button type="button" class="stepper-btn" data-step="disponible" data-row="${item.row}" data-delta="-1">−</button>
                <strong>${item.disponible}</strong>
                <button type="button" class="stepper-btn" data-step="disponible" data-row="${item.row}" data-delta="1">+</button>
              </div>
            </div>
            <div>
              <small class="hint" style="display:block;">${esc(arrivoLabel)}</small>
              <div class="stepper">
                <button type="button" class="stepper-btn" data-step="inArrivo" data-row="${item.row}" data-delta="-1">−</button>
                <strong>${item.inArrivo}</strong>
                <button type="button" class="stepper-btn" data-step="inArrivo" data-row="${item.row}" data-delta="1">+</button>
              </div>
            </div>
          </div>
        </div>`;
      })
      .join('');
  }

  function renderPedidos(pedidos) {
    if (!pedidos.length) {
      return `<div class="card"><p class="hint">${tr('No hay pedidos de material registrados.', 'Nessun ordine di materiale registrato.')}</p></div>`;
    }

    const isEs = getProfile().locale === 'es-AR' || getProfile().locale === 'es-ES';

    return pedidos
      .map((p) => {
        const resumen = p.resumenArticulos || p.resumen || '';
        const detalle = p.detalleTalles || p.detalle || '';
        const waText = isEs
          ? `¡Hola ${p.allievo || ''}! Te actualizamos sobre tu pedido de material (${resumen}). ¡Nos vemos en el Dojang!`
          : `Ciao! Ti aggiorniamo sul tuo ordine di materiale (${resumen}).`;
        const wa = waHref(p.telefono, waText);
        const quotaTxt = p.quotaIndicativa ? formatMoney(p.quotaIndicativa) : '';
        const hasTierBreakdown = hasCatalogAr && (p.instructorCostARS > 0 || p.publicTotalARS > 0);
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

    container.querySelector('#cat-ar-search')?.addEventListener('input', (e) => {
      catalogSearch = e.target.value || '';
      const pos = e.target.selectionStart;
      render();
      const nextInput = container.querySelector('#cat-ar-search');
      if (nextInput) {
        nextInput.focus();
        if (typeof pos === 'number') nextInput.setSelectionRange(pos, pos);
      }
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
          <input id="cc-allievo" type="text" required value="Pedido Propio / Reposición">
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

  function openNewOrderModal() {
    const cur = getCurrencySymbol();
    const html = `
      <form id="stock-order-form" class="form-stack">
        <div class="field">
          <label for="ord-allievo">${tr('Alumno', 'Allievo')}</label>
          <input id="ord-allievo" type="text" required placeholder="${tr('Nombre del alumno', "Nome dell'allievo")}">
        </div>
        <div class="field">
          <label for="ord-resumen">${tr('Artículo / Talle / Libreta', 'Articolo / Taglia / Materiale')}</label>
          <input id="ord-resumen" type="text" required placeholder="${tr('Ej. Dobok ITFU 150 cm / Libreta', 'Es. Dobok ITFU 150 cm')}">
        </div>
        <div class="grid-2">
          <div class="field">
            <label for="ord-sede">Sede</label>
            <input id="ord-sede" type="text" placeholder="Sede">
          </div>
          <div class="field">
            <label for="ord-quota">${tr('Monto', 'Importo')} (${esc(cur)})</label>
            <input id="ord-quota" type="number" min="0" value="0">
          </div>
        </div>
        <button type="submit" class="btn btn-primary btn-lg">${tr('Registrar Pedido', 'Registra Ordine')}</button>
      </form>
    `;
    ctx.openModal(tr('Nuevo Pedido de Material', 'Nuovo Ordine Materiale'), html, (modalEl) => {
      const formEl = modalEl.querySelector('#stock-order-form');
      formEl?.addEventListener('submit', async (e) => {
        e.preventDefault();
        await withSubmitLock(formEl, async () => {
          try {
            await executeOrQueue(
              'PWA_MATERIAL_UPDATE_STATUS',
              {
                mode: 'CREATE',
                allievo: modalEl.querySelector('#ord-allievo').value.trim(),
                resumen: modalEl.querySelector('#ord-resumen').value.trim(),
                sede: modalEl.querySelector('#ord-sede').value.trim(),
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

  function openNewStockModal() {
    const cur = getCurrencySymbol();
    const dispLabel = isAsd ? tr('Disponible Arezzo', 'Disponibile Arezzo') : tr('Disponible Dojang', 'Disponibile Dojang');
    const arrivoLabel = isAsd ? tr('En camino', 'In arrivo') : tr('Pedido en curso', 'Ordinati');
    const defaultPrice = cur === '€' ? '60' : '65000';
    const html = `
      <form id="stock-new-form" class="form-stack">
        <div class="field">
          <label for="stk-art">${tr('Artículo / Talle', 'Articolo / Taglia')}</label>
          <input id="stk-art" type="text" required placeholder="${isAsd ? tr('Ej. Dobok ITFU Talle 160', 'Es. Dobok ITFU Taglia 160') : 'Ej. Dobok ITFU Talle 160'}">
        </div>
        <div class="grid-2">
          <div class="field">
            <label for="stk-cat">${tr('Categoría', 'Categoria')}</label>
            <select id="stk-cat">
              ${categories.filter((c) => c !== 'Todos').map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join('')}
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
            <input id="stk-disp" type="number" min="0" value="1">
          </div>
          <div class="field">
            <label for="stk-arr">${esc(arrivoLabel)}</label>
            <input id="stk-arr" type="number" min="0" value="0">
          </div>
        </div>
        <div class="field">
          <label for="stk-nota">${tr('Asignado a / Nota', 'Assegnato a / Nota')}</label>
          <input id="stk-nota" type="text" placeholder="${tr('Opcional', 'Opzionale')}">
        </div>
        <button type="submit" class="btn btn-primary btn-lg">${tr('Agregar al Inventario', 'Aggiungi a Inventario')}</button>
      </form>
    `;
    ctx.openModal(tr('Nuevo Artículo en Stock', 'Nuovo Articolo in Magazzino'), html, (modalEl) => {
      const formEl = modalEl.querySelector('#stock-new-form');
      formEl?.addEventListener('submit', async (e) => {
        e.preventDefault();
        await withSubmitLock(formEl, async () => {
          const payload = {
            mode: 'CREATE',
            articulo: modalEl.querySelector('#stk-art').value.trim(),
            categoria: modalEl.querySelector('#stk-cat').value,
            precio: Number(modalEl.querySelector('#stk-precio').value || 0),
            disponible: Number(modalEl.querySelector('#stk-disp').value || 0),
            inArrivo: Number(modalEl.querySelector('#stk-arr').value || 0),
            asignadoNota: modalEl.querySelector('#stk-nota').value.trim()
          };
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
