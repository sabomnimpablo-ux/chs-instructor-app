import { callApi, isOfflineEffective } from '../api.js';
import { tr } from '../i18n.js';
import { formatMoney, getCurrencySymbol, getProfile, isFeatureEnabled } from '../profile.js';
import { enqueueAndSync, executeOrQueue, subscribeSyncComplete, withSubmitLock } from '../offlineQueue.js';
import { getModuleCache, setModuleCache } from '../storage.js';
import { playTap, playToggle, playCash, playSuccess, playError } from '../sound.js';
import { getBeltLadder, getNextBelt, normalizeBeltForScale, parseBoolFlag, renderBeltBadge } from '../belts.js';
import { LIBRETA_ITFU_OPTIONS, PASSAPORTO_OPTIONS } from '../mockData.js';
import { buildPublicWebAppUrl, waHref } from '../whatsapp.js';
import { openExamSummaryModal } from '../examExport.js';
import {
  bindSearchInputWithFocus,
  collectUniqueSorted,
  filterAndSortCandidates,
  filterAndSortGastos,
  filterAndSortTorneo,
  getCandidateGradeOptions,
  getCandidateGroupOptions,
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

function fmtEur(n) {
  return formatMoney(n);
}

function getPassaportoTone(val) {
  if (val === 'Consegnato in palestra' || val === 'Pagato (in arrivo)') return 'ex-select-ok';
  if (val === 'Da consegnare in palestra' || val === 'Da rinnovare' || val === 'In attesa verifica') return 'ex-select-warn';
  return 'ex-select-neutral';
}

function getLibretaTone(val) {
  if (val === 'Entregada' || val === 'En trámite / Pedida') return 'ex-select-ok';
  if (val === 'Falta traer' || val === 'Renovar') return 'ex-select-warn';
  return 'ex-select-neutral';
}

function renderAsdBadges(c) {
  const dom = c.domanda || null;
  const asd = c.asd || { status: 'unknown', motivo: 'ASD sin conexión' };
  const asdBadge =
    asd.status === 'ok'
      ? `<span class="badge badge-green" title="Tessera UISP + cert. médico vigentes">🟢 En regla ASD</span>`
      : asd.status === 'pending'
        ? `<span class="badge badge-red">🔴 Pendiente ${esc(asd.motivo || 'cert./tessera')}</span>`
        : `<span class="badge badge-gray" title="${esc(asd.motivo || '')}">⚪ ASD sin conexión</span>`;

  const domBadge = dom?.domandaId ? `<span class="badge badge-blue">📋 ${esc(dom.domandaId)}</span>` : '';

  let certBadge = '';
  if (dom?.certUploaded && dom?.certDriveUrl) {
    certBadge = `<a href="${esc(dom.certDriveUrl)}" target="_blank" rel="noopener" class="badge badge-green" style="text-decoration:none;">🩺 Ver Cert. Drive ↗</a>`;
  } else if (String(dom?.certTipo || '').includes('0-6')) {
    certBadge = `<span class="badge badge-green">🩺 Esente 0–6</span>`;
  } else if (c.certOk === true) {
    certBadge = `<span class="badge badge-green">🩺 Cert. OK</span>`;
  } else if (c.certOk === false || dom) {
    certBadge = `<span class="badge badge-red">🩺 Falta copia cert.</span>`;
  }

  let uispBadge = '';
  if (c.seguroUisp !== undefined || dom) {
    const low = String(c.seguroUisp || '').toLowerCase();
    const uispOk = low.includes('regola') || low === 'ok';
    uispBadge = `<span class="badge ${uispOk ? 'badge-green' : 'badge-red'}">${uispOk ? '🛡️ Seguro OK' : '⚠️ Seguro ASD pendiente'}</span>`;
  }

  const dupBadge = dom?.giaUisp ? `<span class="badge badge-red">🚨 GIÀ UISP: ${esc(dom.uispDettaglio || '')}</span>` : '';
  const pagBadge = dom?.modalitaPagamento ? `<span class="badge badge-gray">💳 ${esc(dom.modalitaPagamento)}</span>` : '';

  return [asdBadge, domBadge, certBadge, uispBadge, dupBadge, pagBadge].filter(Boolean).join('');
}

function renderRedChsBadges(c, isEs) {
  const badges = [];
  if (c.cuotaEstado) {
    const cuotaOk = /al d[ií]a|pagad|bonific/i.test(c.cuotaEstado);
    badges.push(`<span class="badge ${cuotaOk ? 'badge-green' : 'badge-red'}">${cuotaOk ? '🟢' : '🔴'} Cuota: ${esc(c.cuotaEstado)}</span>`);
  }
  if (c.dniOk !== undefined || c.obraSocialOk !== undefined) {
    const missing = [];
    if (!c.dniOk) missing.push(isEs ? 'DNI/NIE' : 'DNI');
    if (!c.obraSocialOk) missing.push(isEs ? 'Seg. Social/Mutua' : 'Obra Social');
    badges.push(
      missing.length === 0
        ? `<span class="badge badge-green">🟢 Ficha OK</span>`
        : `<span class="badge badge-amber">⚠️ Falta ${esc(missing.join(' y '))}</span>`
    );
  }
  const aptoOk = c.aptoMedico === 'OK' || c.certOk === true;
  badges.push(`<span class="badge ${aptoOk ? 'badge-green' : 'badge-red'}">${aptoOk ? '🩺 Apto médico OK' : '🩺 Falta Apto médico'}</span>`);
  return badges.join('');
}

export async function renderExamenView(container, ctx) {
  let destroyed = false;
  const isAlive = () => !destroyed && (ctx.isActive ? ctx.isActive() : true);
  let data = getModuleCache('examen')?.data || null;
  let torneoData = getModuleCache('torneo')?.data || null;
  let subTab = 'examen';
  let showGastos = false;
  let backendPending = false;

  // Filtros y ordenamiento: Candidatos
  let candSearch = '';
  let candGrupoFilter = 'all';
  let candSedeFilter = 'all';
  let candPagoFilter = 'all';
  let candResFilter = 'all';
  let candDocsFilter = 'all';
  let candGradoFilter = 'all';
  let candSortBy = 'name_asc';
  let showCandFilters = false;

  // Filtros y ordenamiento: Gastos del Examen
  let gastosCatFilter = 'all';
  let gastosSortBy = 'sheet';

  // Filtros y ordenamiento: Torneo
  let torSearch = '';
  let torSedeFilter = 'all';
  let torPagoFilter = 'all';
  let torModFilter = 'all';
  let torEdadFilter = 'all';
  let torSortBy = 'name_asc';
  let showTorFilters = false;

  function countActiveCandFilters() {
    let cnt = 0;
    if (candGrupoFilter !== 'all') cnt++;
    if (candSedeFilter !== 'all') cnt++;
    if (candPagoFilter !== 'all') cnt++;
    if (candResFilter !== 'all') cnt++;
    if (candDocsFilter !== 'all') cnt++;
    if (candGradoFilter !== 'all') cnt++;
    if (candSortBy !== 'name_asc') cnt++;
    return cnt;
  }

  function countActiveTorFilters() {
    let cnt = 0;
    if (torSedeFilter !== 'all') cnt++;
    if (torPagoFilter !== 'all') cnt++;
    if (torModFilter !== 'all') cnt++;
    if (torEdadFilter !== 'all') cnt++;
    if (torSortBy !== 'name_asc') cnt++;
    return cnt;
  }

  function render() {
    if (!isAlive()) return;
    if (backendPending) {
      container.innerHTML = `
        <div class="card">
          <div class="card-header">
            <h3 class="card-title">Módulo Examen (Fase 2)</h3>
            <span class="badge badge-amber">Requiere v8.13</span>
          </div>
          <p class="hint" style="margin-top:0;">
            El endpoint desplegado no respondió a las acciones de Fase 2. Verificá que tu WebApp esté actualizada a <code>gas_bot v8.13</code>.
          </p>
          <button type="button" id="ex-preview-demo" class="btn btn-primary">Previsualizar en Modo Demo</button>
        </div>
      `;
      container.querySelector('#ex-preview-demo')?.addEventListener('click', () => {
        playTap();
        ctx.switchToDemoMode?.();
      });
      return;
    }

    if (!data) {
      container.innerHTML = `<div class="card"><p>${tr('Cargando examen activo...', 'Caricamento esame attivo...')}</p></div>`;
      return;
    }

    const ev = data.evento || {};
    const tot = data.totales || {};
    const cands = data.candidatos || [];
    const gastos = data.gastos || [];
    const isAsd = isFeatureEnabled('asdCompliance');
    const visibleTariffs = Array.isArray(data.visibleTariffs) ? data.visibleTariffs : [];
    const miPart = data.miParticipacion || null;
    const isClosed = String(ev.estado || '').toLowerCase().includes('cerrad');
    const isOpen = !isClosed && String(ev.estado || '').toLowerCase().includes('abiert');
    const aprobados = cands.filter((c) => c.aprobado === 'SÍ');
    const noAprobados = cands.filter((c) => c.aprobado === 'NO');
    const pendientesRes = cands.filter((c) => c.aprobado !== 'SÍ' && c.aprobado !== 'NO');

    const subTabSwitcher = !isAsd
      ? `<div class="subtabs" style="margin-bottom:12px;">
          <button type="button" class="subtab-btn ${subTab === 'examen' ? 'active' : ''}" data-ex-subtab="examen">
            Examen (${cands.length})
          </button>
          <button type="button" class="subtab-btn ${subTab === 'torneo' ? 'active' : ''}" data-ex-subtab="torneo">
            Torneo (${torneoData?.totales?.totalInscriptos ?? 0})
          </button>
        </div>`
      : '';

    if (!isAsd && subTab === 'torneo') {
      const tor = torneoData?.torneo || {};
      const tTot = torneoData?.totales || {};
      const tList = torneoData?.inscriptos || [];
      const torUrl = buildPublicWebAppUrl('torneo_form');
      const torSedes = collectUniqueSorted(tList, (i) => i?.sede);
      if (torSedeFilter !== 'all' && !torSedes.includes(torSedeFilter)) torSedeFilter = 'all';
      const activeTorCount = countActiveTorFilters();
      const hasTorActive = activeTorCount > 0 || torSearch.trim() !== '';
      const filteredTor = filterAndSortTorneo(tList, {
        search: torSearch,
        sede: torSedeFilter,
        pago: torPagoFilter,
        modalidad: torModFilter,
        edad: torEdadFilter,
        sortBy: torSortBy
      });

      container.innerHTML = `
        ${subTabSwitcher}
        ${
          !torneoData
            ? `<div class="card"><div class="loading-state">Cargando datos de torneo...</div></div>`
            : `
          <div class="card hero-card">
            <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;">
              <div>
                <div class="hero-label">${esc(tor.fecha || '—')} · ${esc(tor.sede || '—')}</div>
                <h3 style="margin:4px 0 6px;font-size:1.1rem;">${esc(tor.nombre || 'Torneo ITFU')}</h3>
              </div>
              <div style="display:flex;align-items:center;gap:6px;">
                <span class="badge ${String(tor.estado || '').toLowerCase().includes('abiert') ? 'badge-green' : 'badge-gray'}">${esc(tor.estado || 'Abierto')}</span>
                <button type="button" id="tor-edit-config" class="btn btn-outline btn-sm" style="background:rgba(255,255,255,0.1);color:#F8FAFC;border-color:rgba(255,255,255,0.22);">Config.</button>
              </div>
            </div>
            <div class="accounts-grid">
              <div class="account-box"><small>Inscriptos</small><strong>${tTot.totalInscriptos || 0}</strong></div>
              <div class="account-box"><small>Tul / Lucha</small><strong>${tTot.tulCount || 0} / ${tTot.luchaCount || 0}</strong></div>
              <div class="account-box"><small>Pagados</small><strong>${tTot.pagados || 0}/${tTot.totalInscriptos || 0}</strong></div>
            </div>
            ${
              torUrl
                ? `<button type="button" id="tor-copy-link" class="btn btn-outline btn-sm" style="margin-top:10px;background:rgba(255,255,255,0.12);color:#F8FAFC;border-color:rgba(255,255,255,0.26);width:100%;">
                    Copiar link inscripción Torneo
                  </button>`
                : ''
            }
          </div>

          <div class="card">
            <div class="card-header">
              <h3 class="card-title">Inscriptos al Torneo (${tList.length})</h3>
              <span class="badge badge-amber">${tTot.pendientes || 0} pendientes</span>
            </div>
            ${
              tList.length
                ? `<div style="margin-bottom:10px;">
                    ${renderOptionBBar({
                      inputId: 'tor-search',
                      btnId: 'tor-filters-btn',
                      placeholder: 'Buscar competidor, sede, grado...',
                      searchValue: torSearch,
                      showFilters: showTorFilters,
                      activeCount: activeTorCount,
                      filterLabel: 'Filtros'
                    })}
                    ${
                      showTorFilters
                        ? `<div class="info-filter-panel">
                            <div class="grid-2">
                              <div class="field" style="margin:0;">
                                <label for="tor-sede-sel">Sede</label>
                                <select id="tor-sede-sel">
                                  <option value="all" ${torSedeFilter === 'all' ? 'selected' : ''}>Todas</option>
                                  ${torSedes.map((s) => `<option value="${esc(s)}" ${torSedeFilter === s ? 'selected' : ''}>${esc(s)}</option>`).join('')}
                                </select>
                              </div>
                              <div class="field" style="margin:0;">
                                <label for="tor-pago-sel">Pago</label>
                                <select id="tor-pago-sel">
                                  <option value="all" ${torPagoFilter === 'all' ? 'selected' : ''}>Todos</option>
                                  <option value="paid" ${torPagoFilter === 'paid' ? 'selected' : ''}>Pagado</option>
                                  <option value="pending" ${torPagoFilter === 'pending' ? 'selected' : ''}>Pendiente</option>
                                </select>
                              </div>
                            </div>
                            <div class="grid-2">
                              <div class="field" style="margin:0;">
                                <label for="tor-mod-sel">Modalidad</label>
                                <select id="tor-mod-sel">
                                  <option value="all" ${torModFilter === 'all' ? 'selected' : ''}>Todas</option>
                                  <option value="tul" ${torModFilter === 'tul' ? 'selected' : ''}>Tul</option>
                                  <option value="lucha" ${torModFilter === 'lucha' ? 'selected' : ''}>Lucha</option>
                                </select>
                              </div>
                              <div class="field" style="margin:0;">
                                <label for="tor-edad-sel">Edad</label>
                                <select id="tor-edad-sel">
                                  <option value="all" ${torEdadFilter === 'all' ? 'selected' : ''}>Todos</option>
                                  <option value="minor" ${torEdadFilter === 'minor' ? 'selected' : ''}>Menor</option>
                                  <option value="adult" ${torEdadFilter === 'adult' ? 'selected' : ''}>Mayor</option>
                                </select>
                              </div>
                            </div>
                            <div class="field" style="margin:0;">
                              <label for="tor-sort-sel">Ordenar por</label>
                              <select id="tor-sort-sel">
                                <option value="name_asc" ${torSortBy === 'name_asc' ? 'selected' : ''}>Nombre (A–Z)</option>
                                <option value="unpaid_first" ${torSortBy === 'unpaid_first' ? 'selected' : ''}>Pendientes de pago primero</option>
                                <option value="belt_asc" ${torSortBy === 'belt_asc' ? 'selected' : ''}>Grado</option>
                                <option value="sede_name" ${torSortBy === 'sede_name' ? 'selected' : ''}>Sede</option>
                              </select>
                            </div>
                          </div>`
                        : ''
                    }
                    ${renderFilterMetaBar({
                      shownCount: filteredTor.length,
                      totalCount: tList.length,
                      hasActive: hasTorActive,
                      resetBtnId: 'tor-reset-filters'
                    })}
                  </div>`
                : ''
            }
            ${
              !tList.length
                ? `<div class="empty-state">Todavía no hay competidores anotados. Compartí el link público para recibir inscripciones.</div>`
                : !filteredTor.length
                  ? `<p class="hint" style="margin:0;">No hay competidores que coincidan con los filtros actuales.</p>`
                  : filteredTor
                    .map((item) => {
                      const isPaid = item.pagado === 'SÍ';
                      const wa = waHref(item.telefono, `¡Hola ${item.alumno}! Te confirmo tu inscripción al ${tor.nombre || 'Torneo ITFU'}.`);
                      return `
                      <div style="padding:10px 0;border-bottom:1px solid var(--border);">
                        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;margin-bottom:6px;">
                          <div>
                            <strong>${esc(item.alumno)}</strong>
                            <div class="student-meta" style="margin:4px 0;">
                              ${renderBeltBadge(item.grado)}
                              ${item.modalidadTul ? '<span class="badge badge-blue">Tul</span>' : ''}
                              ${item.modalidadLucha ? '<span class="badge badge-red">Lucha</span>' : ''}
                              ${item.esMenor === 'Sí' ? '<span class="badge badge-amber">Menor</span>' : ''}
                            </div>
                            <div class="hint">${esc(item.sede || '—')} · Edad: ${esc(item.edad || '—')}${item.pesoKg ? ` · ${esc(item.pesoKg)}` : ''}</div>
                            ${item.tutor ? `<div class="hint">Tutor: ${esc(item.tutor)}</div>` : ''}
                          </div>
                          <span class="badge ${isPaid ? 'badge-green' : 'badge-amber'}">${isPaid ? 'Pagado' : 'Pendiente'}</span>
                        </div>
                        <div style="display:flex;gap:6px;flex-wrap:wrap;">
                          <button type="button" class="btn btn-sm ${isPaid ? 'btn-success' : 'btn-outline'}"
                            data-tor-toggle-paid="${esc(item.id)}" data-val="${isPaid ? 'NO' : 'SÍ'}">
                            ${isPaid ? '✓ Pagado' : 'Marcar Pagado'}
                          </button>
                          ${wa ? `<a href="${esc(wa)}" target="_blank" rel="noopener" class="btn btn-outline btn-sm">WhatsApp</a>` : ''}
                        </div>
                      </div>`;
                    })
                    .join('')
            }
          </div>
        `
        }
      `;
      bindEvents();
      return;
    }

    const gastosCats = collectUniqueSorted(gastos, (g) => g?.categoria);
    if (gastosCatFilter !== 'all' && !gastosCats.includes(gastosCatFilter)) gastosCatFilter = 'all';
    const visibleGastos = filterAndSortGastos(gastos, { catFilter: gastosCatFilter, sortBy: gastosSortBy });

    const { groups: candGrupos, hasNoGroup: candHasNoGroup } = getCandidateGroupOptions(cands);
    const candSedes = collectUniqueSorted(cands, (c) => c?.sede);
    const candGrados = getCandidateGradeOptions(cands, isAsd, data?.beltLadder);
    if (candGrupoFilter !== 'all' && candGrupoFilter !== '__none__' && !candGrupos.includes(candGrupoFilter)) candGrupoFilter = 'all';
    if (candGrupoFilter === '__none__' && !candHasNoGroup) candGrupoFilter = 'all';
    if (candSedeFilter !== 'all' && !candSedes.includes(candSedeFilter)) candSedeFilter = 'all';
    if (candGradoFilter !== 'all' && !candGrados.includes(candGradoFilter)) candGradoFilter = 'all';

    const activeCandCount = countActiveCandFilters();
    const hasCandActive = activeCandCount > 0 || candSearch.trim() !== '';
    const filteredCands = filterAndSortCandidates(
      cands,
      {
        search: candSearch,
        grupo: candGrupoFilter,
        sede: candSedeFilter,
        pago: candPagoFilter,
        resultado: candResFilter,
        docs: candDocsFilter,
        grado: candGradoFilter,
        sortBy: candSortBy
      },
      { isAsd }
    );

    container.innerHTML = `
      ${subTabSwitcher}
      <div class="card hero-card">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;">
          <div>
            <div class="hero-label">${esc(ev.fecha || '—')} · ${esc(ev.sede || '—')}</div>
            <h3 style="margin:4px 0 6px;font-size:1.1rem;">${esc(ev.evento || tr('Sin evento activo', 'Nessun evento attivo'))}</h3>
          </div>
          <div style="display:flex;align-items:center;gap:6px;">
            <span class="badge ${isOpen ? 'badge-green' : 'badge-gray'}">${esc(ev.estado || '—')}</span>
            <button type="button" id="ex-edit-config" class="btn btn-outline btn-sm" style="background:rgba(255,255,255,0.1);color:#F8FAFC;border-color:rgba(255,255,255,0.22);">Config.</button>
          </div>
        </div>
        <div class="accounts-grid">
          <div class="account-box">
            <small>${tr('Inscriptos', 'Iscritti')}</small>
            <strong>${tot.pagados || 0}/${tot.totalCandidatos || 0} ${tr('pag.', 'pag.')}</strong>
          </div>
          <div class="account-box">
            <small>${tr('Recaudado', 'Incassato')}</small>
            <strong>${fmtEur(tot.recaudado)}</strong>
          </div>
          <div class="account-box">
            <small>${tr('Neto Est.', 'Netto Stim.')}</small>
            <strong>${fmtEur(tot.neto)}</strong>
          </div>
        </div>
      </div>

      ${
        getProfile().currency !== 'EUR' && (miPart || visibleTariffs.length)
          ? `<div class="card">
              <div class="card-header" style="margin-bottom:8px;">
                <div>
                  <h3 class="card-title">Aranceles y Mi Participación (${getProfile().danRank || 1}° Dan)</h3>
                  <p class="card-sub">Información filtrada estrictamente hasta tu graduación</p>
                </div>
                <span class="badge badge-gold">${getProfile().danRank || 1}° Dan</span>
              </div>
              ${
                miPart
                  ? `<div class="kv-grid" style="margin-bottom:8px;">
                      <div class="kv-item">
                        <small>Comisionables (${miPart.libres || 0} libre)</small>
                        <strong>${miPart.comisionables || 0} alumnos</strong>
                      </div>
                      <div class="kv-item">
                        <small>Mi participación (${miPart.miPorcentaje || 0}%)</small>
                        <strong>${fmtEur(miPart.miComisionEstimadaARS)}</strong>
                      </div>
                    </div>`
                  : ''
              }
              ${visibleTariffs
                .map(
                  (t) => `
                  <div class="list-item">
                    <div>
                      <strong>${esc(t.title)}</strong>
                      <div class="hint">${esc(t.notes || '')}</div>
                    </div>
                    <div style="text-align:right;white-space:nowrap;">
                      ${t.publicArancelARS ? `<div class="hint">Arancel: ${fmtEur(t.publicArancelARS)}</div>` : ''}
                      <strong>${t.miPorcentaje ? `${t.miPorcentaje}% · ` : ''}${fmtEur(t.miComisionUnitariaARS)}</strong>
                    </div>
                  </div>`
                )
                .join('')}
            </div>`
          : ''
      }

      <div class="card dobok-accent">
        <div class="card-header" style="margin-bottom:8px;">
          <div>
            <h3 class="card-title">${tr('Cierre y Promoción en Sala', 'Chiusura e Promozione')}</h3>
            <p class="card-sub">${aprobados.length} ${tr('aprob.', 'prom.')} · ${noAprobados.length} ${tr('no aprob.', 'non prom.')} · ${pendientesRes.length} ${tr('pend.', 'in att.')}</p>
          </div>
          <span class="badge ${isClosed ? 'badge-green' : 'badge-gold'}">${isClosed ? tr('Cerrado', 'Chiuso') : tr('En curso', 'In corso')}</span>
        </div>
        ${
          isClosed
            ? `<div class="badge badge-green" style="margin-bottom:6px;">${tr('Examen cerrado · Promociones aplicadas', 'Esame chiuso · Promozioni applicate')}</div>
               <p class="hint" style="margin:0;">${tr('Si necesitás reabrirlo o editar fechas/tarifas, usá el botón <strong>Config.</strong> arriba.', 'Se devi riaprirlo o modificare date/quote, usa <strong>Config.</strong> in alto.')}</p>`
            : `<button type="button" id="ex-close-promote" class="btn btn-primary" style="width:100%;">${tr('Cerrar y Promover Examen', 'Chiudi e Promuovi Esame')}</button>`
        }
      </div>

      <div class="card">
        <div class="card-header">
          <h3 class="card-title">${tr('Gastos del Examen', 'Spese Esame')} (${gastos.length})</h3>
          <div style="display:flex;gap:6px;">
            <button type="button" id="ex-add-gasto" class="btn btn-outline btn-sm">+ ${tr('Gasto', 'Spesa')}</button>
            <button type="button" id="ex-toggle-gastos" class="btn btn-ghost btn-sm">${showGastos ? tr('Ocultar', 'Nascondi') : tr('Ver', 'Vedi')}</button>
          </div>
        </div>
        ${
          showGastos
            ? gastos.length
              ? `
                ${
                  gastos.length >= 2
                    ? `<div class="filter-inline-bar ${gastosCats.length > 1 ? '' : 'is-single'}" style="margin-top:0;margin-bottom:8px;">
                        ${
                          gastosCats.length > 1
                            ? `<div class="field" style="margin:0;">
                                <label for="ex-gastos-cat-sel">${tr('Categoría', 'Categoria')}</label>
                                <select id="ex-gastos-cat-sel">
                                  <option value="all" ${gastosCatFilter === 'all' ? 'selected' : ''}>${tr('Todas', 'Tutte')}</option>
                                  ${gastosCats.map((cat) => `<option value="${esc(cat)}" ${gastosCatFilter === cat ? 'selected' : ''}>${esc(cat)}</option>`).join('')}
                                </select>
                              </div>`
                            : ''
                        }
                        <div class="field" style="margin:0;">
                          <label for="ex-gastos-sort-sel">${tr('Ordenar gastos', 'Ordina spese')}</label>
                          <select id="ex-gastos-sort-sel">
                            <option value="sheet" ${gastosSortBy === 'sheet' ? 'selected' : ''}>${tr('Orden hoja', 'Ordine foglio')}</option>
                            <option value="cost_desc" ${gastosSortBy === 'cost_desc' ? 'selected' : ''}>${tr('Mayor costo', 'Costo maggiore')}</option>
                            <option value="cost_asc" ${gastosSortBy === 'cost_asc' ? 'selected' : ''}>${tr('Menor costo', 'Costo minore')}</option>
                            <option value="cat_asc" ${gastosSortBy === 'cat_asc' ? 'selected' : ''}>${tr('Categoría', 'Categoria')}</option>
                          </select>
                        </div>
                      </div>`
                    : ''
                }
                ${visibleGastos
                  .map(
                    (g) => `
                    <div class="list-item">
                      <div>
                        <strong>${esc(g.concepto)}</strong>
                        <div class="hint">${esc(g.categoria)} ${g.notas ? `· ${esc(g.notas)}` : ''}</div>
                      </div>
                      <div style="display:flex;align-items:center;gap:8px;">
                        <span class="amount-neg">-${fmtEur(g.costo)}</span>
                        <button type="button" class="btn btn-outline btn-sm" data-del-gasto="${g.row}">✕</button>
                      </div>
                    </div>`
                  )
                  .join('')}`
              : `<p class="hint" style="margin:0;">${tr('Sin gastos cargados.', 'Nessuna spesa registrata.')}</p>`
            : `<p class="hint" style="margin:0;">${tr('Total gastos:', 'Totale spese:')} ${fmtEur(tot.totalGastos)}</p>`
        }
      </div>

      <div class="card">
        <div class="card-header">
          <h3 class="card-title">${tr('Candidatos', 'Candidati')} (${cands.length})</h3>
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
            <span class="badge badge-blue">${tot.pendientesPago || 0} ${tr('sin pagar', 'da pagare')}</span>
            <button type="button" id="ex-print-mesa" class="btn btn-outline btn-sm">🖨️ ${tr('Planilla Mesa', 'Lista Tavolo')}</button>
            <button type="button" id="ex-export-btn" class="btn btn-primary btn-sm">📊 ${tr('Resumen Imagen/PDF', 'Riepilogo Immagine/PDF')}</button>
            <button type="button" id="ex-add-cand" class="btn btn-outline btn-sm">+ ${tr('Candidato', 'Candidato')}</button>
          </div>
        </div>
        ${
          cands.length
            ? `<div style="margin-bottom:8px;">
                ${renderOptionBBar({
                  inputId: 'ex-cand-search',
                  btnId: 'ex-cand-filters-btn',
                  placeholder: tr('Buscar alumno, ID, sede, grupo, nota...', 'Cerca allievo, ID, sede, gruppo, note...'),
                  searchValue: candSearch,
                  showFilters: showCandFilters,
                  activeCount: activeCandCount,
                  filterLabel: tr('Filtros', 'Filtri')
                })}
                ${
                  showCandFilters
                    ? `<div class="info-filter-panel">
                        <div class="grid-2">
                          <div class="field" style="margin:0;">
                            <label for="ex-cand-grupo-sel">${tr('Grupo', 'Gruppo')}</label>
                            <select id="ex-cand-grupo-sel">
                              <option value="all" ${candGrupoFilter === 'all' ? 'selected' : ''}>${tr('Todos', 'Tutti')}</option>
                              ${candGrupos.map((g) => `<option value="${esc(g)}" ${candGrupoFilter === g ? 'selected' : ''}>${esc(g)}</option>`).join('')}
                              ${candHasNoGroup ? `<option value="__none__" ${candGrupoFilter === '__none__' ? 'selected' : ''}>${tr('Sin grupo', 'Senza gruppo')}</option>` : ''}
                            </select>
                          </div>
                          <div class="field" style="margin:0;">
                            <label for="ex-cand-sede-sel">Sede</label>
                            <select id="ex-cand-sede-sel">
                              <option value="all" ${candSedeFilter === 'all' ? 'selected' : ''}>${tr('Todas', 'Tutte')}</option>
                              ${candSedes.map((s) => `<option value="${esc(s)}" ${candSedeFilter === s ? 'selected' : ''}>${esc(s)}</option>`).join('')}
                            </select>
                          </div>
                        </div>

                        <div class="grid-2">
                          <div class="field" style="margin:0;">
                            <label for="ex-cand-pago-sel">${tr('Pago', 'Pagamento')}</label>
                            <select id="ex-cand-pago-sel">
                              <option value="all" ${candPagoFilter === 'all' ? 'selected' : ''}>${tr('Todos', 'Tutti')}</option>
                              <option value="paid" ${candPagoFilter === 'paid' ? 'selected' : ''}>${tr('Pagado', 'Pagato')}</option>
                              <option value="unpaid" ${candPagoFilter === 'unpaid' ? 'selected' : ''}>${tr('Sin pagar', 'Da pagare')}</option>
                            </select>
                          </div>
                          <div class="field" style="margin:0;">
                            <label for="ex-cand-res-sel">${tr('Resultado', 'Esito')}</label>
                            <select id="ex-cand-res-sel">
                              <option value="all" ${candResFilter === 'all' ? 'selected' : ''}>${tr('Todos', 'Tutti')}</option>
                              <option value="approved" ${candResFilter === 'approved' ? 'selected' : ''}>${tr('Aprobado (SÍ)', 'Promosso (SÌ)')}</option>
                              <option value="pending" ${candResFilter === 'pending' ? 'selected' : ''}>${tr('Pendiente', 'In attesa')}</option>
                              <option value="rejected" ${candResFilter === 'rejected' ? 'selected' : ''}>${tr('No aprobado (NO)', 'Non promosso (NO)')}</option>
                            </select>
                          </div>
                        </div>

                        <div class="grid-2">
                          <div class="field" style="margin:0;">
                            <label for="ex-cand-docs-sel">${tr('Docs / Alertas', 'Doc. / Avvisi')}</label>
                            <select id="ex-cand-docs-sel">
                              <option value="all" ${candDocsFilter === 'all' ? 'selected' : ''}>${tr('Todos', 'Tutti')}</option>
                              <option value="alerts" ${candDocsFilter === 'alerts' ? 'selected' : ''}>${tr('Con faltantes / alertas', 'Con mancanti / avvisi')}</option>
                              <option value="ok" ${candDocsFilter === 'ok' ? 'selected' : ''}>${tr('Todo OK', 'Tutto OK')}</option>
                              ${
                                isAsd
                                  ? `<option value="missing_firma" ${candDocsFilter === 'missing_firma' ? 'selected' : ''}>${tr('Falta Firma Papel', 'Manca Firma Cartacea')}</option>
                                     <option value="missing_cert" ${candDocsFilter === 'missing_cert' ? 'selected' : ''}>${tr('Falta Cert. Médico', 'Manca Cert. Medico')}</option>
                                     <option value="no_domanda" ${candDocsFilter === 'no_domanda' ? 'selected' : ''}>${tr('Sin Domanda', 'Senza Domanda')}</option>
                                     <option value="pending_seguro" ${candDocsFilter === 'pending_seguro' ? 'selected' : ''}>${tr('Seguro ASD pend.', 'Assic. ASD in att.')}</option>
                                     <option value="gia_uisp" ${candDocsFilter === 'gia_uisp' ? 'selected' : ''}>GIÀ UISP</option>
                                     <option value="with_passaporto_fee" ${candDocsFilter === 'with_passaporto_fee' ? 'selected' : ''}>Con +30 € Quota/UISP</option>`
                                  : `<option value="missing_apto" ${candDocsFilter === 'missing_apto' ? 'selected' : ''}>Falta Apto médico</option>
                                     <option value="pending_cuota" ${candDocsFilter === 'pending_cuota' ? 'selected' : ''}>Cuota pendiente</option>
                                     <option value="incomplete_ficha" ${candDocsFilter === 'incomplete_ficha' ? 'selected' : ''}>Ficha incompleta</option>
                                     <option value="missing_libreta" ${candDocsFilter === 'missing_libreta' ? 'selected' : ''}>Falta Libreta</option>`
                              }
                            </select>
                          </div>
                          <div class="field" style="margin:0;">
                            <label for="ex-cand-grado-sel">${tr('Grado', 'Grado')}</label>
                            <select id="ex-cand-grado-sel">
                              <option value="all" ${candGradoFilter === 'all' ? 'selected' : ''}>${tr('Todos', 'Tutti')}</option>
                              ${candGrados.map((g) => `<option value="${esc(g)}" ${candGradoFilter === g ? 'selected' : ''}>${esc(g)}</option>`).join('')}
                            </select>
                          </div>
                        </div>

                        <div class="field" style="margin:0;">
                          <label for="ex-cand-sort-sel">${tr('Ordenar por', 'Ordina per')}</label>
                          <select id="ex-cand-sort-sel">
                            <option value="name_asc" ${candSortBy === 'name_asc' ? 'selected' : ''}>${tr('Nombre (A–Z)', 'Nome (A–Z)')}</option>
                            <option value="name_desc" ${candSortBy === 'name_desc' ? 'selected' : ''}>${tr('Nombre (Z–A)', 'Nome (Z–A)')}</option>
                            <option value="group_name" ${candSortBy === 'group_name' ? 'selected' : ''}>${tr('Grupo y Nombre', 'Gruppo e Nome')}</option>
                            <option value="belt_asc" ${candSortBy === 'belt_asc' ? 'selected' : ''}>${tr('Grado (menor → mayor)', 'Grado (basso → alto)')}</option>
                            <option value="belt_desc" ${candSortBy === 'belt_desc' ? 'selected' : ''}>${tr('Grado (mayor → menor)', 'Grado (alto → basso)')}</option>
                            <option value="unpaid_first" ${candSortBy === 'unpaid_first' ? 'selected' : ''}>${tr('Sin pagar primero', 'Da pagare prima')}</option>
                            <option value="alerts_first" ${candSortBy === 'alerts_first' ? 'selected' : ''}>${tr('Alertas / faltantes primero', 'Avvisi / mancanti prima')}</option>
                            <option value="result_order" ${candSortBy === 'result_order' ? 'selected' : ''}>${tr('Resultado (Pendiente → Aprobado → No)', 'Esito (In attesa → Promosso → No)')}</option>
                            <option value="classes_desc" ${candSortBy === 'classes_desc' ? 'selected' : ''}>${tr('Clases (mayor → menor)', 'Lezioni (alto → basso)')}</option>
                          </select>
                        </div>
                      </div>`
                    : ''
                }
                ${renderFilterMetaBar({
                  shownCount: filteredCands.length,
                  totalCount: cands.length,
                  hasActive: hasCandActive,
                  resetBtnId: 'ex-cand-reset-filters',
                  mostrandoLabel: tr('Mostrando', 'Visualizzati'),
                  deLabel: tr('de', 'su'),
                  resetLabel: tr('Limpiar filtros', 'Azzera filtri')
                })}
              </div>`
            : ''
        }
        ${
          !cands.length
            ? `<p class="hint">${tr('No hay candidatos inscriptos.', 'Nessun candidato iscritto.')}</p>`
            : !filteredCands.length
              ? `<p class="hint">${tr('No hay candidatos que coincidan con los filtros actuales.', 'Nessun candidato corrisponde ai filtri selezionati.')}</p>`
              : filteredCands
                .map((c) => {
                  const isEs = getProfile().currency === 'EUR';
                  const isPaid = c.pagado === 'SÍ';
                  const isPlanilla = c.planilla === 'SÍ';
                  const hasDomanda = c.hasDomanda !== false;
                  const isFirma = c.firmaCartacea === 'SÍ';
                  const isPass = c.passaporto === 'SÍ';
                  const dom = c.domanda || null;
                  const aptoOk = c.aptoMedico === 'OK' || c.certOk === true;
                  const passStuVal = c.passaportoStu || '';
                  const libVal = c.libretaEstado || 'Falta traer';
                  return `
                  <div style="padding:10px 0;border-bottom:1px solid var(--border);">
                    <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;margin-bottom:6px;">
                      <div style="min-width:0;">
                        <strong>${esc(c.alumno)}</strong> <span class="hint">(${esc(c.idAlumno)})</span>
                        ${c.dobleGraduacion ? `<span class="badge badge-amber" title="${tr('Doble Graduación en este examen', 'Doppia Graduazione in questo esame')}">⬆️⬆️</span>` : c.studentDobleGraduacion ? `<span class="badge badge-gray" title="${tr('Doble Graduación vigente del examen anterior', 'Doppia Graduazione precedente')}">⬆️⬆️ prev.</span>` : ''}
                        ${c.mencionEspecial ? `<span class="badge badge-gold" title="${tr('Mención Especial en este examen', 'Menzione Speciale in questo esame')}">⭐</span>` : c.studentMencionEspecial ? `<span class="badge badge-gray" title="${tr('Mención Especial vigente del examen anterior', 'Menzione Speciale precedente')}">⭐ prev.</span>` : ''}
                        <div class="student-meta" style="margin:4px 0;">
                          ${renderBeltBadge(c.gradoActual)}
                          <span class="hint">→</span>
                          ${renderBeltBadge(c.gradoAspira)}
                        </div>
                        <div class="hint">${esc(c.sede)} · ${esc(c.grupo || tr('Sin grupo', 'Senza gruppo'))}${c.clases !== undefined && c.clases !== null ? ` · ${Number(c.clases)} ${tr('clases reg.', 'lezioni reg.')}` : ''} · ${fmtEur(c.total)}</div>
                        <div class="ex-badges-row">${isAsd ? renderAsdBadges(c) : renderRedChsBadges(c, isEs)}</div>
                        ${c.notas ? `<div class="hint" style="margin-top:4px;">📝 ${esc(c.notas)}</div>` : ''}
                      </div>
                      <span class="badge ${c.aprobado === 'SÍ' ? 'badge-green' : c.aprobado === 'NO' ? 'badge-red' : 'badge-gray'}">${esc(c.aprobado === 'SÍ' ? tr('SÍ', 'SÌ') : c.aprobado === 'Pendiente' ? tr('Pendiente', 'In attesa') : c.aprobado)}</span>
                    </div>
                    <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
                      <button type="button" class="btn btn-sm ${isPaid ? 'btn-success' : 'btn-outline'}"
                        data-ex-toggle="pagado" data-id="${esc(c.idAlumno)}" data-val="${isPaid ? 'NO' : 'SÍ'}">
                        ${isPaid ? tr('✓ Pagado', '✓ Pagato') : tr('Cobrar', 'Incassa')}
                      </button>
                      <button type="button" class="btn btn-sm ${isPlanilla ? 'btn-primary' : 'btn-outline'}"
                        data-ex-toggle="planilla" data-id="${esc(c.idAlumno)}" data-val="${isPlanilla ? 'NO' : 'SÍ'}">
                        ${tr('Planilla', 'Lista')}: ${isPlanilla ? tr('SÍ', 'SÌ') : 'NO'}
                      </button>
                      ${
                        isAsd
                          ? `<select class="ex-pill-select ${passStuVal ? getPassaportoTone(passStuVal) : 'ex-select-neutral'}" data-ex-select="passaportoStu" data-id="${esc(c.idAlumno)}" aria-label="Estado Passaporto">
                               ${!passStuVal ? `<option value="" selected disabled>📘 Libreta...</option>` : ''}
                               ${PASSAPORTO_OPTIONS.map((op) => `<option value="${esc(op)}" ${passStuVal === op ? 'selected' : ''}>📘 ${esc(op)}</option>`).join('')}
                             </select>
                             <button type="button" class="btn btn-sm ${isPass ? 'btn-amber' : 'btn-outline'}"
                               data-ex-toggle="passaporto" data-id="${esc(c.idAlumno)}" data-val="${isPass ? 'NO' : 'SÍ'}">
                               ${isPass ? '📘 +30 € Quota/UISP' : '📘 Sin +30 €'}
                             </button>
                             ${
                               hasDomanda
                                 ? `<button type="button" class="btn btn-sm ${isFirma ? 'btn-primary' : 'btn-outline'}"
                                      data-ex-toggle="firmaCartacea" data-id="${esc(c.idAlumno)}" data-val="${isFirma ? 'NO' : 'SÍ'}">
                                      ${isFirma ? '✍️ Firma Papel OK' : '✍️ Falta Firma Papel'}
                                    </button>`
                                 : `<button type="button" class="btn btn-sm btn-outline" disabled title="${tr('Aún no envió formulario esame_form', 'Modulo esame_form non ancora inviato')}">${tr('Sin Domanda', 'Senza Domanda')}</button>`
                             }
                             <button type="button" class="btn btn-sm btn-outline" data-ex-domanda="${esc(c.idAlumno)}">🖨️ Domanda</button>
                             ${dom?.domandaPdfUrl ? `<a href="${esc(dom.domandaPdfUrl)}" target="_blank" rel="noopener" class="btn btn-sm btn-outline">📄 PDF Drive ↗</a>` : ''}`
                          : `<button type="button" class="btn btn-sm ${aptoOk ? 'btn-success' : 'btn-outline'}"
                               data-ex-toggle="aptoMedico" data-id="${esc(c.idAlumno)}" data-val="${aptoOk ? 'Pendiente' : 'OK'}">
                               ${aptoOk ? '🩺 Apto OK' : '🩺 Falta Apto'}
                             </button>
                             <select class="ex-pill-select ${getLibretaTone(libVal)}" data-ex-select="libretaEstado" data-id="${esc(c.idAlumno)}" aria-label="Estado Libreta ITFU">
                               ${LIBRETA_ITFU_OPTIONS.map((op) => `<option value="${esc(op)}" ${libVal === op ? 'selected' : ''}>📘 ${esc(op)}</option>`).join('')}
                             </select>`
                      }
                      <button type="button" class="btn btn-sm btn-outline" data-ex-approve="${esc(c.idAlumno)}">${tr('Resultado', 'Esito')}</button>
                    </div>
                  </div>`;
                })
                .join('')
        }
      </div>
    `;

    bindEvents();
  }

  function bindEvents() {
    container.querySelectorAll('[data-ex-subtab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        playTap();
        subTab = btn.getAttribute('data-ex-subtab');
          render();
        if (subTab === 'torneo' && !torneoData) loadTorneo();
      });
    });

    container.querySelector('#tor-copy-link')?.addEventListener('click', async () => {
      playTap();
      const url = buildPublicWebAppUrl('torneo_form');
      if (!url) return ctx.toast('Conectá tu servidor en Ajustes para generar enlaces.', 'warn');
      try {
        await navigator.clipboard.writeText(url);
        playSuccess();
        ctx.toast('Enlace de Torneo copiado.', 'ok');
      } catch (_) {
        ctx.toast('No se pudo copiar automáticamente.', 'warn');
      }
    });

    container.querySelector('#tor-edit-config')?.addEventListener('click', () => {
      playTap();
      openTorneoConfigModal();
    });

    container.querySelectorAll('[data-tor-toggle-paid]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-tor-toggle-paid');
        const pagado = btn.getAttribute('data-val');
        try {
          const res = await executeOrQueue('PWA_TORNEO_UPDATE_ENTRY', { id, pagado }, `Torneo ${id}`);
          if (pagado === 'SÍ') playCash();
          else playToggle(false);
          if (res.queued) ctx.toast('Sin señal: cambio en cola offline.', 'warn');
          else {
            torneoData = res.data || torneoData;
            if (torneoData) setModuleCache('torneo', torneoData);
            ctx.toast(`Pago ${pagado === 'SÍ' ? 'confirmado' : 'pendiente'}.`, 'ok');
              render();
          }
        } catch (err) {
          playError();
          ctx.toast(err.message, 'err');
        }
      });
    });

    container.querySelector('#ex-toggle-gastos')?.addEventListener('click', () => {
      playTap();
      showGastos = !showGastos;
      render();
    });

    container.querySelector('#ex-gastos-cat-sel')?.addEventListener('change', (e) => {
      playTap();
      gastosCatFilter = e.target.value;
      render();
    });

    container.querySelector('#ex-gastos-sort-sel')?.addEventListener('change', (e) => {
      playTap();
      gastosSortBy = e.target.value;
      render();
    });

    bindSearchInputWithFocus(container, '#ex-cand-search', (val) => {
      candSearch = val;
      render();
    });

    container.querySelector('#ex-cand-filters-btn')?.addEventListener('click', () => {
      playTap();
      showCandFilters = !showCandFilters;
      render();
    });

    container.querySelector('#ex-cand-reset-filters')?.addEventListener('click', () => {
      playTap();
      candSearch = '';
      candGrupoFilter = 'all';
      candSedeFilter = 'all';
      candPagoFilter = 'all';
      candResFilter = 'all';
      candDocsFilter = 'all';
      candGradoFilter = 'all';
      candSortBy = 'name_asc';
      render();
    });

    container.querySelector('#ex-cand-grupo-sel')?.addEventListener('change', (e) => {
      playTap();
      candGrupoFilter = e.target.value;
      render();
    });

    container.querySelector('#ex-cand-sede-sel')?.addEventListener('change', (e) => {
      playTap();
      candSedeFilter = e.target.value;
      render();
    });

    container.querySelector('#ex-cand-pago-sel')?.addEventListener('change', (e) => {
      playTap();
      candPagoFilter = e.target.value;
      render();
    });

    container.querySelector('#ex-cand-res-sel')?.addEventListener('change', (e) => {
      playTap();
      candResFilter = e.target.value;
      render();
    });

    container.querySelector('#ex-cand-docs-sel')?.addEventListener('change', (e) => {
      playTap();
      candDocsFilter = e.target.value;
      render();
    });

    container.querySelector('#ex-cand-grado-sel')?.addEventListener('change', (e) => {
      playTap();
      candGradoFilter = e.target.value;
      render();
    });

    container.querySelector('#ex-cand-sort-sel')?.addEventListener('change', (e) => {
      playTap();
      candSortBy = e.target.value;
      render();
    });

    bindSearchInputWithFocus(container, '#tor-search', (val) => {
      torSearch = val;
      render();
    });

    container.querySelector('#tor-filters-btn')?.addEventListener('click', () => {
      playTap();
      showTorFilters = !showTorFilters;
      render();
    });

    container.querySelector('#tor-reset-filters')?.addEventListener('click', () => {
      playTap();
      torSearch = '';
      torSedeFilter = 'all';
      torPagoFilter = 'all';
      torModFilter = 'all';
      torEdadFilter = 'all';
      torSortBy = 'name_asc';
      render();
    });

    container.querySelector('#tor-sede-sel')?.addEventListener('change', (e) => {
      playTap();
      torSedeFilter = e.target.value;
      render();
    });

    container.querySelector('#tor-pago-sel')?.addEventListener('change', (e) => {
      playTap();
      torPagoFilter = e.target.value;
      render();
    });

    container.querySelector('#tor-mod-sel')?.addEventListener('change', (e) => {
      playTap();
      torModFilter = e.target.value;
      render();
    });

    container.querySelector('#tor-edad-sel')?.addEventListener('change', (e) => {
      playTap();
      torEdadFilter = e.target.value;
      render();
    });

    container.querySelector('#tor-sort-sel')?.addEventListener('change', (e) => {
      playTap();
      torSortBy = e.target.value;
      render();
    });

    container.querySelector('#ex-add-gasto')?.addEventListener('click', () => {
      playTap();
      openAddExpenseModal();
    });

    container.querySelector('#ex-add-cand')?.addEventListener('click', () => {
      playTap();
      openAddCandidateModal();
    });

    container.querySelector('#ex-print-mesa')?.addEventListener('click', () => {
      playTap();
      openPrintableMesa();
    });

    container.querySelector('#ex-export-btn')?.addEventListener('click', () => {
      playTap();
      openExamSummaryModal(data, ctx);
    });

    container.querySelectorAll('[data-ex-domanda]').forEach((btn) => {
      btn.addEventListener('click', () => {
        playTap();
        const idAlumno = btn.getAttribute('data-ex-domanda');
        const cand = (data?.candidatos || []).find((c) => c.idAlumno === idAlumno);
        if (cand) openPrintableDomanda(cand, data?.evento || {});
      });
    });

    container.querySelector('#ex-edit-config')?.addEventListener('click', () => {
      playTap();
      openEditConfigModal();
    });

    container.querySelector('#ex-close-promote')?.addEventListener('click', () => {
      playTap();
      openClosePromoteModal();
    });

    container.querySelectorAll('[data-del-gasto]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await withSubmitLock(btn, async () => {
          const row = Number(btn.getAttribute('data-del-gasto'));
          try {
            const res = await executeOrQueue('PWA_EXAM_SAVE_EXPENSE', { mode: 'DELETE', row }, 'Borrar gasto examen', { module: 'examen' });
            playToggle(false);
            if (res.queued) ctx.toast('Sin señal: eliminación en cola offline.', 'warn');
            else {
              ctx.toast('Gasto eliminado.', 'ok');
              await loadRemote();
            }
          } catch (err) {
            playError();
            ctx.toast(err.message, 'err');
          }
        });
      });
    });

    container.querySelectorAll('[data-ex-toggle]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await withSubmitLock(btn, async () => {
          const idAlumno = btn.getAttribute('data-id');
          const field = btn.getAttribute('data-ex-toggle');
          const nextVal = btn.getAttribute('data-val');
          const fechaExamen = data?.evento?.fecha || '';

          const cand = (data?.candidatos || []).find((c) => c.idAlumno === idAlumno);
          if (cand) {
            cand[field] = nextVal;
            setModuleCache('examen', data);
          }

          enqueueAndSync(
            'PWA_EXAM_UPDATE_CANDIDATE',
            { idAlumno, fechaExamen, fields: { [field]: nextVal } },
            `Examen ${cand?.alumno || idAlumno} (${field})`,
            { module: 'examen', coalesceKey: `exam_cand:${idAlumno}:${field}` }
          );

          if (field === 'pagado' && nextVal === 'SÍ') playCash();
          else playToggle(nextVal === 'SÍ');

          ctx.toast(tr(`Actualizado ${field} (${nextVal}).`, `Aggiornato ${field} (${nextVal}).`), 'ok');
          render();
        });
      });
    });

    container.querySelectorAll('[data-ex-select]').forEach((sel) => {
      sel.addEventListener('change', async () => {
        const idAlumno = sel.getAttribute('data-id');
        const field = sel.getAttribute('data-ex-select');
        const nextVal = sel.value;
        const fechaExamen = data?.evento?.fecha || '';
        if (!nextVal) return;

        const cand = (data?.candidatos || []).find((c) => c.idAlumno === idAlumno);
        if (cand) {
          cand[field] = nextVal;
          setModuleCache('examen', data);
        }

        enqueueAndSync(
          'PWA_EXAM_UPDATE_CANDIDATE',
          { idAlumno, fechaExamen, fields: { [field]: nextVal } },
          `Examen ${cand?.alumno || idAlumno} (${nextVal})`,
          { module: 'examen', coalesceKey: `exam_cand:${idAlumno}:${field}` }
        );
        playToggle(true);
        ctx.toast(`${tr('Actualizado:', 'Aggiornato:')} ${nextVal}.`, 'ok');
        render();
      });
    });

    container.querySelectorAll('[data-ex-approve]').forEach((btn) => {
      btn.addEventListener('click', () => {
        playTap();
        const isAsd = isFeatureEnabled('asdCompliance');
        const idAlumno = btn.getAttribute('data-ex-approve');
        const cand = (data?.candidatos || []).find((c) => c.idAlumno === idAlumno);
        if (!cand) return;
        const fechaExamen = data?.evento?.fecha || '';
        const ladder = getBeltLadder(isAsd, data?.beltLadder);
        const normAspira = normalizeBeltForScale(cand.gradoAspira, isAsd, data?.beltLadder);
        const aspiraOpts = ladder.includes(normAspira) ? ladder : [cand.gradoAspira, ...ladder].filter(Boolean);
        const next1 = getNextBelt(cand.gradoActual, 1, isAsd, data?.beltLadder);
        const next2 = cand.gradoAspiraDoble || getNextBelt(cand.gradoActual, 2, isAsd, data?.beltLadder);
        const html = `
          <div class="form-stack">
            <p style="margin:0;"><strong>${esc(cand.alumno)}</strong> · ${esc(cand.gradoActual)} → <strong id="ex-res-aspira-lbl">${esc(cand.gradoAspira)}</strong></p>

            <div class="field">
              <label for="ex-res-grado">${tr('Grado al que promueve (editable)', 'Grado di destinazione (modificabile)')}</label>
              <select id="ex-res-grado">
                ${aspiraOpts.map((g) => `<option value="${esc(g)}" ${g === normAspira || g === cand.gradoAspira ? 'selected' : ''}>${esc(g)}</option>`).join('')}
              </select>
            </div>

            <label style="display:flex;align-items:center;gap:8px;font-size:0.9rem;font-weight:600;">
              <input type="checkbox" id="ex-res-mencion" ${parseBoolFlag(cand.mencionEspecial) ? 'checked' : ''}>
              <span>⭐ ${tr('Mención Especial (acorta próximo tramo 4°–1° Gup a 2m)', 'Menzione Speciale (riduce 4°–1° Gup a 2m)')}</span>
            </label>

            <label style="display:flex;align-items:center;gap:8px;font-size:0.9rem;font-weight:600;">
              <input type="checkbox" id="ex-res-doble" ${parseBoolFlag(cand.dobleGraduacion) ? 'checked' : ''}>
              <span>⬆️⬆️ ${tr('Doble Graduación (+2 grados automático)', 'Doppia Graduazione (+2 gradi automatico)')}</span>
            </label>

            <div class="grid-3">
              <button type="button" class="btn btn-success" data-res="SÍ">${tr('Aprobado (SÍ)', 'Promosso (SÌ)')}</button>
              <button type="button" class="btn btn-danger" data-res="NO">${tr('No Aprob. (NO)', 'Non Prom. (NO)')}</button>
              <button type="button" class="btn btn-outline" data-res="Pendiente">${tr('Pendiente', 'In attesa')}</button>
            </div>
          </div>
        `;
        ctx.openModal(tr('Resultado de Examen', 'Esito Esame'), html, (modalEl) => {
          const gradoSel = modalEl.querySelector('#ex-res-grado');
          const aspLbl = modalEl.querySelector('#ex-res-aspira-lbl');
          const mencionChk = modalEl.querySelector('#ex-res-mencion');
          const dobleChk = modalEl.querySelector('#ex-res-doble');

          const syncAspLbl = () => {
            if (aspLbl && gradoSel) aspLbl.textContent = gradoSel.value;
          };
          gradoSel?.addEventListener('change', syncAspLbl);

          dobleChk?.addEventListener('change', () => {
            const targetBelt = dobleChk.checked ? next2 : next1;
            if (gradoSel) {
              const hasOpt = Array.from(gradoSel.options).some((o) => o.value === targetBelt);
              if (hasOpt) gradoSel.value = targetBelt;
              syncAspLbl();
            }
          });

          modalEl.querySelectorAll('[data-res]').forEach((rBtn) => {
            rBtn.addEventListener('click', async () => {
              await withSubmitLock(rBtn, async () => {
                const aprobado = rBtn.getAttribute('data-res');
                const isNo = aprobado === 'NO';
                const mencionEspecial = isNo ? false : Boolean(mencionChk?.checked);
                const dobleGraduacion = isNo ? false : Boolean(dobleChk?.checked);
                const gradoAspira = isNo ? next1 : (gradoSel?.value || cand.gradoAspira);
                cand.aprobado = aprobado;
                cand.mencionEspecial = mencionEspecial;
                cand.dobleGraduacion = dobleGraduacion;
                cand.gradoAspira = gradoAspira;
                setModuleCache('examen', data);
                enqueueAndSync(
                  'PWA_EXAM_UPDATE_CANDIDATE',
                  { idAlumno, fechaExamen, fields: { aprobado, mencionEspecial, dobleGraduacion, gradoAspira } },
                  `Resultado ${cand.alumno}: ${aprobado}`,
                  { module: 'examen', coalesceKey: `exam_cand:${idAlumno}:aprobado` }
                );
                ctx.closeModal();
                playSuccess();
                ctx.toast(`${tr('Resultado:', 'Esito:')} ${aprobado}.`, 'ok');
                render();
              });
            });
          });
        });
      });
    });
  }

  function openEditConfigModal() {
    const ev = data?.evento || {};
    const isAsd = isFeatureEnabled('asdCompliance');
    const cur = getCurrencySymbol();
    const isClosed = String(ev.estado || '').toLowerCase().includes('cerrad');
    const html = `
      <form id="ex-cfg-form" class="form-stack">
        <div class="grid-2">
          <div class="field">
            <label for="ex-cfg-fecha">${tr('Fecha del examen', 'Data dell\'esame')}</label>
            <input id="ex-cfg-fecha" type="date" value="${esc(ev.fecha || '')}" required>
          </div>
          <div class="field">
            <label for="ex-cfg-estado">${tr('Estado', 'Stato')}</label>
            <select id="ex-cfg-estado">
              <option value="Abierto" ${!isClosed ? 'selected' : ''}>${tr('Abierto', 'Aperto')}</option>
              <option value="Cerrado" ${isClosed ? 'selected' : ''}>${tr('Cerrado', 'Chiuso')}</option>
            </select>
          </div>
        </div>
        ${
          !isAsd
            ? `<div class="field">
                <label for="ex-cfg-tipo">Tipo de Evento</label>
                <select id="ex-cfg-tipo">
                  <option value="Examen Gup" ${ev.tipo === 'Examen Gup' ? 'selected' : ''}>Examen Gup</option>
                  <option value="Examen Dan" ${ev.tipo === 'Examen Dan' ? 'selected' : ''}>Examen Dan</option>
                  <option value="Torneo" ${ev.tipo === 'Torneo' ? 'selected' : ''}>Torneo</option>
                </select>
              </div>`
            : ''
        }
        <div class="field">
          <label for="ex-cfg-evento">${tr('Nombre del evento', 'Nome evento')}</label>
          <input id="ex-cfg-evento" type="text" value="${esc(ev.evento || '')}" required>
        </div>
        <div class="field">
          <label for="ex-cfg-sede">${tr('Sede / Salón', 'Sede / Palestra')}</label>
          <input id="ex-cfg-sede" type="text" value="${esc(ev.sede || '')}" required>
        </div>
        <div class="grid-2">
          <div class="field">
            <label for="ex-cfg-tarifa">${tr('Tarifa / Arancel', 'Quota Esame')} (${esc(cur)})</label>
            <input id="ex-cfg-tarifa" type="number" step="0.01" min="0" value="${Number(ev.tarifaExamen ?? 50)}" required>
          </div>
          ${
            isAsd
              ? `<div class="field">
                  <label for="ex-cfg-pass">Passaporto (€)</label>
                  <input id="ex-cfg-pass" type="number" step="0.01" min="0" value="${Number(ev.tarifaPassaporto ?? 30)}" required>
                </div>`
              : `<div class="field">
                  <label for="ex-cfg-scadenza">Cierre inscripciones</label>
                  <input id="ex-cfg-scadenza" type="text" value="${esc(ev.scadenzaIscrizioni || '')}" placeholder="YYYY-MM-DD">
                </div>`
          }
        </div>
        <div class="grid-2">
          <div class="field">
            <label for="ex-cfg-grupos">${tr('Grupos / Horarios', 'Gruppi / Orari')}</label>
            <input id="ex-cfg-grupos" type="text" value="${esc(ev.gruppiOrari || '')}" placeholder="${tr('17:00 Infantiles · 18:30 Juveniles', '17:00 Bambini · 18:30 Adulti')}">
          </div>
          ${
            isAsd
              ? `<div class="field">
                  <label for="ex-cfg-scadenza">${tr('Cierre inscripciones', 'Chiusura iscrizioni')}</label>
                  <input id="ex-cfg-scadenza" type="text" value="${esc(ev.scadenzaIscrizioni || '')}" placeholder="${tr('dd/MM/yyyy', 'gg/MM/aaaa')}">
                </div>`
              : ''
          }
        </div>
        <div class="field">
          <label for="ex-cfg-notas">${tr('Notas públicas', 'Note pubbliche')}</label>
          <input id="ex-cfg-notas" type="text" value="${esc(ev.notePubbliche || '')}" placeholder="${tr('Dobok limpio y protecciones.', 'Dobok pulito e protezioni.')}">
        </div>
        <button type="submit" class="btn btn-primary btn-lg">${tr('Guardar Configuración', 'Salva Configurazione')}</button>
      </form>
    `;

    ctx.openModal(tr('Configuración del Examen', 'Configurazione Esame'), html, (modalEl) => {
      const formEl = modalEl.querySelector('#ex-cfg-form');
      formEl?.addEventListener('submit', async (e) => {
        e.preventDefault();
        await withSubmitLock(formEl, async () => {
          const payload = {
            fecha: modalEl.querySelector('#ex-cfg-fecha').value.trim(),
            estado: modalEl.querySelector('#ex-cfg-estado').value,
            ...(modalEl.querySelector('#ex-cfg-tipo') ? { tipo: modalEl.querySelector('#ex-cfg-tipo').value } : {}),
            evento: modalEl.querySelector('#ex-cfg-evento').value.trim(),
            sede: modalEl.querySelector('#ex-cfg-sede').value.trim(),
            tarifaExamen: Number(modalEl.querySelector('#ex-cfg-tarifa').value || 0),
            tarifaPassaporto: Number(modalEl.querySelector('#ex-cfg-pass')?.value || 0),
            gruppiOrari: modalEl.querySelector('#ex-cfg-grupos').value.trim(),
            scadenzaIscrizioni: modalEl.querySelector('#ex-cfg-scadenza')?.value.trim() || '',
            notePubbliche: modalEl.querySelector('#ex-cfg-notas').value.trim()
          };
          try {
            const res = await executeOrQueue('PWA_EXAM_UPDATE_CONFIG', payload, 'Config. Examen', { module: 'examen' });
            ctx.closeModal();
            playSuccess();
            if (res.queued) ctx.toast('Sin señal: configuración en cola offline.', 'warn');
            else {
              ctx.toast('Configuración del examen guardada.', 'ok');
              await loadRemote();
            }
          } catch (err) {
            playError();
            ctx.toast(
              err.errorCode === 'UNKNOWN_ACTION'
                ? 'Configurar examen requiere gas_bot v8.16.'
                : err.message,
              'err'
            );
          }
        });
      });
    });
  }

  function openClosePromoteModal() {
    const isAsd = isFeatureEnabled('asdCompliance');
    const ev = data?.evento || {};
    const cands = data?.candidatos || [];
    const aprobados = cands.filter((c) => c.aprobado === 'SÍ');
    const pendientes = cands.filter((c) => c.aprobado !== 'SÍ' && c.aprobado !== 'NO');

    const html = `
      <div class="form-stack">
        <p style="margin:0;"><strong>${esc(ev.evento || tr('Examen', 'Esame'))}</strong> · ${esc(ev.fecha || '')}</p>

        ${
          pendientes.length > 0
            ? `<div class="alert-box alert-amber">${tr('Hay', 'Ci sono')} <strong>${pendientes.length}</strong> ${tr('candidato(s) con resultado Pendiente: no serán promovidos al cerrar.', 'candidati con esito In attesa: non verranno promossi alla chiusura.')}</div>`
            : ''
        }

        ${
          aprobados.length > 0
            ? `<div>
                <div class="hint" style="margin-bottom:6px;">${
                  isAsd
                    ? tr(`Ascensos a aplicar en <code>ALUNNI_AREZZO</code> (${aprobados.length}):`, `Promozioni da applicare in <code>ALUNNI_AREZZO</code> (${aprobados.length}):`)
                    : `Ascensos a aplicar en tus Alumnos (${aprobados.length}):`
                }</div>
                <div style="max-height:220px;overflow-y:auto;border:1px solid var(--border);border-radius:11px;padding:6px 10px;">
                  ${aprobados
                    .map(
                      (c) => `
                    <div class="list-item" style="padding:7px 0;">
                      <div>
                        <strong>${esc(c.alumno)}</strong>
                        ${c.dobleGraduacion ? '<span class="badge badge-amber">⬆️⬆️</span>' : ''}
                        ${c.mencionEspecial ? '<span class="badge badge-gold">⭐</span>' : ''}
                        <div class="student-meta" style="margin-top:4px;">
                          ${renderBeltBadge(c.gradoActual)}
                          <span class="hint">→</span>
                          ${renderBeltBadge(c.gradoAspira)}
                        </div>
                      </div>
                    </div>`
                    )
                    .join('')}
                </div>
              </div>`
            : `<div class="alert-box alert-blue">${tr('No hay alumnos marcados como <strong>Aprobado (SÍ)</strong>. Al confirmar se cerrará el evento sin promover cinturones.', 'Nessun allievo segnato come <strong>Promosso (SÌ)</strong>. Confermando chiuderai l\'evento senza promozioni.')}</div>`
        }

        <label class="confirm-check">
          <input type="checkbox" id="ex-confirm-close-chk">
          <span>${tr('Confirmo cerrar el examen y promover los cinturones aprobados en la planilla oficial.', 'Confermo la chiusura dell\'esame e la promozione delle cinture approvate.')}</span>
        </label>

        <button type="button" id="ex-confirm-close-btn" class="btn btn-danger btn-lg" disabled>
          ${tr('Confirmar Cierre y Promoción', 'Conferma Chiusura e Promozione')}
        </button>
      </div>
    `;

    ctx.openModal(tr('Cerrar y Promover Examen', 'Chiudi e Promuovi Esame'), html, (modalEl) => {
      const chk = modalEl.querySelector('#ex-confirm-close-chk');
      const btn = modalEl.querySelector('#ex-confirm-close-btn');

      chk?.addEventListener('change', () => {
        btn.disabled = !chk.checked;
      });

      btn?.addEventListener('click', async () => {
        if (!chk.checked) return;
        if (isOfflineEffective()) {
          playError();
          ctx.toast('El cierre y promoción requiere conexión activa.', 'err');
          return;
        }
        playTap();
        btn.disabled = true;
        btn.textContent = 'Cerrando y promoviendo...';
        try {
          const res = await callApi('PWA_EXAM_CLOSE_AND_PROMOTE', {
            fechaExamen: ev.fecha || '',
            confirm: true
          });
          ctx.closeModal();
          playSuccess();
          const count = res?.data?.promotedCount ?? aprobados.length;
          ctx.toast(`Examen cerrado. ${count} alumno(s) promovido(s).`, 'ok');
          await loadRemote();
        } catch (err) {
          playError();
          btn.disabled = false;
          btn.textContent = 'Confirmar Cierre y Promoción';
          ctx.toast(
            err.errorCode === 'UNKNOWN_ACTION'
              ? 'Cierre y promoción requieren gas_bot v8.16.'
              : err.message || 'No se pudo cerrar el examen.',
            'err'
          );
        }
      });
    });
  }

  async function openAddCandidateModal() {
    let students = getModuleCache('students')?.data?.students || [];
    if (!students.length) {
      try {
        const stRes = await callApi('PWA_GET_STUDENTS', { includeInactive: false });
        students = stRes.data?.students || [];
        setModuleCache('students', stRes.data);
      } catch (_) {}
    }

    const existingIds = new Set((data?.candidatos || []).map((c) => c.idAlumno));
    const available = students.filter((s) => !existingIds.has(s.id));
    const firstGroup = String(data?.evento?.gruppiOrari || '').split(',')[0].trim();
    const isAsd = isFeatureEnabled('asdCompliance');
    const ladder = getBeltLadder(isAsd, data?.beltLadder);

    const html = `
      <form id="ex-cand-form" class="form-stack">
        <div class="field">
          <label for="ex-c-id">${tr('Alumno', 'Allievo')}</label>
          <select id="ex-c-id" required>
            <option value="">${tr('Seleccionar alumno...', 'Seleziona allievo...')}</option>
            ${available.map((s) => `<option value="${esc(s.id)}" data-grado="${esc(s.grado || '')}">${esc(s.cognomeNome)} (${esc(s.grado)})</option>`).join('')}
          </select>
        </div>
        <div class="grid-2">
          <div class="field">
            <label for="ex-c-grupo">${tr('Grupo / Horario', 'Gruppo / Orario')}</label>
            <input id="ex-c-grupo" type="text" placeholder="${esc(firstGroup ? `Auto (${firstGroup})` : 'Auto (1°)')}">
          </div>
          ${
            isAsd
              ? `<div class="field">
                  <label for="ex-c-pass">Passaporto (+30 €)</label>
                  <select id="ex-c-pass">
                    <option value="AUTO" selected>Auto</option>
                    <option value="NO">NO</option>
                    <option value="SÍ">${tr('SÍ', 'SÌ')}</option>
                  </select>
                </div>`
              : ''
          }
        </div>
        <div class="field">
          <label for="ex-c-grado">${tr('Grado al que aspira', 'Grado successivo')}</label>
          <select id="ex-c-grado">
            ${ladder.map((g) => `<option value="${esc(g)}">${esc(g)}</option>`).join('')}
          </select>
        </div>
        <div style="display:flex;gap:14px;flex-wrap:wrap;">
          <label style="display:flex;align-items:center;gap:6px;font-size:0.86rem;">
            <input id="ex-c-mencion" type="checkbox">
            <span>⭐ ${tr('Mención Especial', 'Menzione Speciale')}</span>
          </label>
          <label style="display:flex;align-items:center;gap:6px;font-size:0.86rem;">
            <input id="ex-c-doble" type="checkbox">
            <span>⬆️⬆️ ${tr('Doble Graduación (+2)', 'Doppia Graduazione (+2)')}</span>
          </label>
        </div>
        <button type="submit" class="btn btn-primary btn-lg">${tr('Sumar al Examen', 'Aggiungi all\'Esame')}</button>
      </form>
    `;

    ctx.openModal(tr('Sumar Candidato al Examen', 'Aggiungi Candidato all\'Esame'), html, (modalEl) => {
      const formEl = modalEl.querySelector('#ex-cand-form');
      const idSel = modalEl.querySelector('#ex-c-id');
      const gradoSel = modalEl.querySelector('#ex-c-grado');
      const dobleChk = modalEl.querySelector('#ex-c-doble');

      const syncSuggestedBelt = () => {
        const opt = idSel?.options[idSel.selectedIndex];
        const currBelt = opt?.getAttribute('data-grado') || '';
        if (!currBelt || !gradoSel) return;
        const target = getNextBelt(currBelt, dobleChk?.checked ? 2 : 1, isAsd, data?.beltLadder);
        if (ladder.includes(target)) gradoSel.value = target;
      };
      idSel?.addEventListener('change', syncSuggestedBelt);
      dobleChk?.addEventListener('change', syncSuggestedBelt);

      formEl?.addEventListener('submit', async (e) => {
        e.preventDefault();
        await withSubmitLock(formEl, async () => {
          const idAlumno = modalEl.querySelector('#ex-c-id').value;
          const grupo = modalEl.querySelector('#ex-c-grupo').value.trim();
          const passaporto = modalEl.querySelector('#ex-c-pass')?.value || 'NO';
          const gradoAspira = modalEl.querySelector('#ex-c-grado').value.trim();
          const mencionEspecial = Boolean(modalEl.querySelector('#ex-c-mencion')?.checked);
          const dobleGraduacion = Boolean(modalEl.querySelector('#ex-c-doble')?.checked);

          const payload = { idAlumno, studentId: idAlumno, mencionEspecial, dobleGraduacion };
          if (isAsd && passaporto !== 'AUTO') payload.passaporto = passaporto;
          if (grupo) payload.grupo = grupo;
          if (gradoAspira) payload.gradoAspira = gradoAspira;

          try {
            const res = await executeOrQueue('PWA_EXAM_ADD_CANDIDATE', payload, `Candidato ${idAlumno}`, { module: 'examen' });
            ctx.closeModal();
            playSuccess();
            if (res.queued) ctx.toast('Sin señal: candidato en cola offline.', 'warn');
            else {
              ctx.toast('Candidato sumado al examen.', 'ok');
              await loadRemote();
            }
          } catch (err) {
            playError();
            ctx.toast(
              err.errorCode === 'UNKNOWN_ACTION'
                ? 'Alta de candidatos requiere gas_bot v8.14.'
                : err.message,
              'err'
            );
          }
        });
      });
    });
  }

  function openAddExpenseModal() {
    const cur = getCurrencySymbol();
    const html = `
      <form id="ex-gasto-form" class="form-stack">
        <div class="field">
          <label for="ex-g-concepto">${tr('Concepto', 'Causale')}</label>
          <input id="ex-g-concepto" type="text" required placeholder="${tr('Ej. Diplomas y cinturones', 'Es. Diplomi e cinture')}">
        </div>
        <div class="grid-2">
          <div class="field">
            <label for="ex-g-cat">${tr('Categoría', 'Categoria')}</label>
            <input id="ex-g-cat" type="text" value="${tr('Material', 'Materiale')}">
          </div>
          <div class="field">
            <label for="ex-g-costo">${tr('Costo', 'Costo')} (${esc(cur)})</label>
            <input id="ex-g-costo" type="number" step="0.01" min="0.01" required inputmode="decimal">
          </div>
        </div>
        <div class="field">
          <label for="ex-g-notas">${tr('Notas', 'Note')}</label>
          <input id="ex-g-notas" type="text" placeholder="${tr('Opcional', 'Opzionale')}">
        </div>
        <button type="submit" class="btn btn-primary btn-lg">${tr('Guardar Gasto', 'Salva Spesa')}</button>
      </form>
    `;
    ctx.openModal(tr('Agregar Gasto de Examen', 'Aggiungi Spesa Esame'), html, (modalEl) => {
      const formEl = modalEl.querySelector('#ex-gasto-form');
      formEl?.addEventListener('submit', async (e) => {
        e.preventDefault();
        await withSubmitLock(formEl, async () => {
          const concepto = modalEl.querySelector('#ex-g-concepto').value.trim();
          const categoria = modalEl.querySelector('#ex-g-cat').value.trim();
          const costo = Number(modalEl.querySelector('#ex-g-costo').value);
          const notas = modalEl.querySelector('#ex-g-notas').value.trim();
          try {
            const res = await executeOrQueue(
              'PWA_EXAM_SAVE_EXPENSE',
              { mode: 'ADD', concepto, categoria, costo, notas },
              `Gasto examen ${costo}${cur}`,
              { module: 'examen' }
            );
            ctx.closeModal();
            playSuccess();
            if (res.queued) ctx.toast(tr('Sin señal: gasto en cola offline.', 'Offline: spesa in coda.'), 'warn');
            else {
              ctx.toast(tr('Gasto agregado.', 'Spesa aggiunta.'), 'ok');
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

  function openTorneoConfigModal() {
    const tor = torneoData?.torneo || {};
    const isClosedTor = String(tor.estado || '').toLowerCase().includes('cerrad');
    const html = `
      <form id="tor-cfg-form" class="form-stack">
        <div class="field">
          <label for="tor-cfg-nombre">Nombre del Torneo</label>
          <input id="tor-cfg-nombre" type="text" value="${esc(tor.nombre || '')}" required>
        </div>
        <div class="grid-2">
          <div class="field">
            <label for="tor-cfg-fecha">Fecha</label>
            <input id="tor-cfg-fecha" type="date" value="${esc(tor.fecha || '')}" required>
          </div>
          <div class="field">
            <label for="tor-cfg-estado">Estado</label>
            <select id="tor-cfg-estado">
              <option value="Abierto" ${!isClosedTor ? 'selected' : ''}>Abierto</option>
              <option value="Cerrado" ${isClosedTor ? 'selected' : ''}>Cerrado</option>
            </select>
          </div>
        </div>
        <div class="grid-2">
          <div class="field">
            <label for="tor-cfg-sede">Sede / Estadio</label>
            <input id="tor-cfg-sede" type="text" value="${esc(tor.sede || '')}" required>
          </div>
          <div class="field">
            <label for="tor-cfg-scad">Cierre inscripción</label>
            <input id="tor-cfg-scad" type="text" value="${esc(tor.scadenza || '')}" placeholder="Ej. 15/12/2026">
          </div>
        </div>
        <div class="field">
          <label for="tor-cfg-note">Notas públicas</label>
          <textarea id="tor-cfg-note">${esc(tor.notePubbliche || '')}</textarea>
        </div>
        <button type="submit" class="btn btn-primary btn-lg">Guardar Torneo</button>
      </form>
    `;
    ctx.openModal('Configurar Torneo', html, (modalEl) => {
      const formEl = modalEl.querySelector('#tor-cfg-form');
      formEl?.addEventListener('submit', async (e) => {
        e.preventDefault();
        await withSubmitLock(formEl, async () => {
          const payload = {
            nombre: modalEl.querySelector('#tor-cfg-nombre').value.trim(),
            fecha: modalEl.querySelector('#tor-cfg-fecha').value,
            estado: modalEl.querySelector('#tor-cfg-estado').value,
            sede: modalEl.querySelector('#tor-cfg-sede').value.trim(),
            scadenza: modalEl.querySelector('#tor-cfg-scad').value.trim(),
            notePubbliche: modalEl.querySelector('#tor-cfg-note').value.trim()
          };
          try {
            const res = await executeOrQueue('PWA_TORNEO_UPDATE_CONFIG', payload, 'Configurar Torneo', { module: 'examen' });
            ctx.closeModal();
            playSuccess();
            if (res.queued) ctx.toast('Sin señal: cambios en cola.', 'warn');
            else {
              torneoData = res.data || torneoData;
              if (torneoData) setModuleCache('torneo', torneoData);
              ctx.toast('Torneo actualizado.', 'ok');
              render();
            }
          } catch (err) {
            playError();
            ctx.toast(err.message, 'err');
          }
        });
      });
    });
  }

  async function loadTorneo() {
    if (!isAlive() || isFeatureEnabled('asdCompliance')) return;
    try {
      const res = await callApi('PWA_GET_TORNEO', {});
      if (!isAlive()) return;
      torneoData = res.data;
      setModuleCache('torneo', torneoData);
        render();
    } catch (_) {}
  }

  async function loadRemote() {
    if (!isAlive()) return;
    try {
      const res = await callApi('PWA_GET_EXAMEN', {});
      if (!isAlive()) return;
      backendPending = false;
      data = res.data;
      setModuleCache('examen', data);
      if (!isFeatureEnabled('asdCompliance')) {
        loadTorneo();
      }
        render();
      ctx.setSubtitle(tr('Actualizado ahora', 'Aggiornato ora'));
    } catch (err) {
      if (!isAlive()) return;
      if (err.errorCode === 'UNKNOWN_ACTION') {
        backendPending = true;
          render();
        ctx.setSubtitle(tr('Requiere v8.13', 'Richiede v8.13'));
      } else if (data) {
        ctx.setSubtitle(tr('Usando caché local', 'Cache locale'));
      } else {
        container.innerHTML = `<div class="card"><div class="alert-box alert-red">${esc(err.message)}</div></div>`;
      }
    }
  }

  function openPrintableDomanda(c, ev) {
    const dom = c.domanda || {};
    const asd = ev?.asdLegal || {
      name: 'TAEKWONDO ITALIA A.S.D.',
      fullName: 'Taekwondo Italia Associazione Sportiva Dilettantistica',
      address: 'Via Santa Maria delle Grazie 55, 52100 Arezzo (AR)',
      cf: '92103460512',
      uispCode: 'L012564',
      rasdId: '02119453',
      email: 'taekwondoitaliaasd@gmail.com'
    };
    const blank = '___________________________';
    const parts = String(c.alumno || '').trim().split(/\s+/).filter(Boolean);
    const cognome = dom.cognome || (parts.length > 1 ? parts.slice(-1).join(' ') : parts[0] || blank);
    const nome = dom.nome || (parts.length > 1 ? parts.slice(0, -1).join(' ') : blank);
    const sessoM = dom.sesso === 'M' ? '[X]' : '[ ]';
    const sessoF = dom.sesso === 'F' ? '[X]' : '[ ]';
    const fotoSi = dom.domandaId ? (dom.fotoConsent ? '[X]' : '[ ]') : '[ ]';
    const fotoNo = dom.domandaId ? (!dom.fotoConsent ? '[X]' : '[ ]') : '[ ]';
    const resFull = dom.resVia ? `${dom.resVia}${dom.resComune ? ` — ${dom.resComune}` : ''}` : blank;
    const fechaTxt = ev?.fecha || '_____ / _____ / 2026';

    const docHtml = `
      <div class="dom-paper">
        <div class="dom-hdr">
          <h4>${esc(asd.name)}</h4>
          <div class="dom-red">${esc(String(asd.fullName || '').toUpperCase())}</div>
          <div class="dom-sub">Sede Legale: ${esc(asd.address)} | C.F. ${esc(asd.cf)}</div>
          <div class="dom-sub">Affiliata UISP n. ${esc(asd.uispCode)} | Iscritta al RASD n. ${esc(asd.rasdId)} | E-mail: ${esc(asd.email)}</div>
        </div>
        <div class="dom-title">DOMANDA DI AMMISSIONE A SOCIO E TESSERAMENTO UISP</div>
        <div class="dom-season">STAGIONE SPORTIVA 2026 / 2027 ${dom.domandaId ? `· Rif. ${esc(dom.domandaId)}` : ''}</div>

        <div class="dom-sec">1. DATI ANAGRAFICI DEL RICHIEDENTE (ALLIEVO / ATLETA)</div>
        <div class="dom-grid">
          <div class="dom-row">
            <span><b>Cognome:</b> ${esc(cognome)}</span>
            <span><b>Nome:</b> ${esc(nome)}</span>
            <span style="flex:0 0 110px;"><b>Sesso:</b> ${sessoM} M &nbsp; ${sessoF} F</span>
          </div>
          <div class="dom-row">
            <span><b>Codice Fiscale:</b> ${esc(dom.codiceFiscale || blank)}</span>
            <span><b>Disciplina:</b> Taekwon-Do ITFU (UISP cod. 19Q)</span>
          </div>
          <div class="dom-row">
            <span><b>Nato/a a:</b> ${esc(dom.luogoNascita || blank)}</span>
            <span style="flex:0 0 80px;"><b>Prov:</b> ${esc(dom.provNascita || '____')}</span>
            <span><b>Data di Nascita:</b> ${esc(dom.dataNascita || '__/__/____')}</span>
          </div>
          <div class="dom-row">
            <span><b>Residenza:</b> ${esc(resFull)}</span>
            <span style="flex:0 0 85px;"><b>CAP:</b> ${esc(dom.resCap || '_____')}</span>
            <span style="flex:0 0 70px;"><b>Prov:</b> ${esc(dom.resProv || '___')}</span>
          </div>
          <div class="dom-row">
            <span><b>Cellulare:</b> ${esc(dom.cellulare || blank)}</span>
            <span><b>E-mail:</b> ${esc(dom.email || blank)}</span>
          </div>
          <div class="dom-row">
            <span><b>Contatto Emergenza:</b> ${esc(dom.contattoEmergenza || blank)}</span>
            <span><b>Certificato Medico:</b> ${esc(dom.certTipo || 'Non agonistico')}${dom.certScadenza ? ` (scad. ${esc(dom.certScadenza)})` : ''}</span>
          </div>
          ${dom.giaUisp ? `<div class="dom-row"><span style="color:#991b1b;"><b>⚠️ Tessera UISP 2026/2027 esistente segnalata:</b> ${esc(dom.uispDettaglio || '')}</span></div>` : ''}
        </div>

        <div class="dom-sec">2. DA COMPILARE SE IL RICHIEDENTE È MINORENNE (GENITORE O TUTORE LEGALE)</div>
        <div class="dom-grid">
          <div class="dom-row">
            <span><b>Genitore / Tutore:</b> ${esc(dom.genNome || blank)}</span>
            <span style="flex:0 0 140px;"><b>Parentela:</b> ${esc(dom.genParentela || '__________')}</span>
          </div>
          <div class="dom-row">
            <span><b>Codice Fiscale Genitore:</b> ${esc(dom.genCf || blank)}</span>
            <span><b>Cellulare / E-mail:</b> ${esc(dom.genCell || blank)}${dom.genEmail ? ` · ${esc(dom.genEmail)}` : ''}</span>
          </div>
        </div>

        <div class="dom-sec">3. DOMANDA DI AMMISSIONE AL CONSIGLIO DIRETTIVO E DICHIARAZIONI</div>
        <div class="dom-legal">
          Il/La sottoscritto/a chiede formalmente al Consiglio Direttivo l'ammissione quale <b>SOCIO di ${esc(asd.name)}</b> (per sé ovvero quale esercente la responsabilità genitoriale sul minore indicato, anche in accordo con l'altro genitore ex art. 316 c.c.) e il contestuale tesseramento all'EPS <b>UISP (disciplina Taekwondo – cod. 19Q)</b> per la stagione sportiva 2026/2027, ai fini della copertura assicurativa sportiva e della partecipazione all'esame (${esc(fechaTxt)}) e alle attività istituzionali. Dichiara di:<br>
          <b>(a)</b> conoscere e accettare lo Statuto, i regolamenti interni, le norme UISP nonché il Modello Organizzativo e di Controllo (MOC) e il Codice di Condotta Safeguarding (D.Lgs. 39/2021) adottati dall'associazione;<br>
          <b>(b)</b> essere consapevole che l'adesione associativa è disciplinata dallo Statuto (a tempo indeterminato, senza temporaneità) e <b>NON comporta alcun abbonamento mensile né obbligo di frequenza ai corsi ordinari</b>;<br>
          <b>(c)</b> consegnare copia del certificato medico di idoneità sportiva in corso di validità (salvo esenzione 0–6 anni ex D.M. 28/02/2018) prima dello svolgimento dell'esame, consapevole che in difetto non è consentita la partecipazione né opera la copertura UISP.
        </div>

        <div class="dom-sec">4. INFORMATIVA PRIVACY (ART. 13 &amp; ART. 9 GDPR) E LIBERATORIA IMMAGINI</div>
        <div class="dom-legal" style="font-size:9.5px;">
          Titolare: ${esc(asd.name)}, ${esc(asd.address)}, C.F. ${esc(asd.cf)}, e-mail: ${esc(asd.email)}. Trattamento dati comuni ex art. 6.1.b/c GDPR (ammissione socio, Libro Soci, tesseramento UISP, RASD, adempimenti fiscali; conservazione 10 anni; diritti artt. 15–22 GDPR e reclamo al Garante ex art. 77).<br>
          <b>[X] PRESA VISIONE ART. 13 E CONSENSO ESPLICITO EX ART. 9.2.A GDPR</b> per i dati relativi alla salute (patologie/allergie e idoneità medico-sportiva) esclusivamente per sicurezza in palestra, emergenze e adempimenti assicurativi UISP.<br>
          <b>Consenso Foto / Video (facoltativo):</b> &nbsp; ${fotoSi} ACCONSENTO &nbsp;&nbsp; ${fotoNo} NON ACCONSENTO
          ${dom.consensiAudit ? `<div class="dom-audit"><b>Audit invio web:</b> ${esc(dom.domandaId)} · ${esc(dom.timestamp || '')} · ${esc(dom.consensiAudit)}</div>` : ''}
        </div>

        <div class="dom-sign">
          <span>Arezzo, lì _____ / _____ / 2026</span>
          <span><b>Firma Richiedente (o Genitore/Tutore):</b> ______________________________</span>
        </div>

        <div class="dom-cd">
          <b>SPAZIO RISERVATO AL CONSIGLIO DIRETTIVO DI ${esc(asd.name)}</b><br>
          La presente domanda di ammissione a socio è stata: &nbsp; [ ] ACCOLTA nella seduta del Consiglio Direttivo del _____ / _____ / 2026<br>
          N° Libro Soci: <b>SOC-________</b> &nbsp;&nbsp;&nbsp; N° Tessera UISP: <b>____________________</b> &nbsp;&nbsp;&nbsp; Firma Presidente o Consigliere delegato: <b>______________________</b>
        </div>
      </div>
    `;

    const modalHtml = `
      <div class="form-stack">
        <div class="print-preview-scroll">${docHtml}</div>
        <button type="button" id="ex-print-dom-btn" class="btn btn-primary btn-lg">🖨️ Imprimir / Guardar PDF</button>
      </div>
    `;

    ctx.openModal(`🖨️ Domanda — ${esc(c.alumno)}`, modalHtml, (modalEl) => {
      modalEl.querySelector('#ex-print-dom-btn')?.addEventListener('click', () => {
        playTap();
        const root = document.getElementById('print-sheet-root');
        if (root) root.innerHTML = docHtml;
        window.print();
      });
    });
  }

  function openPrintableMesa() {
    const ev = data?.evento || {};
    const cands = [...(data?.candidatos || [])].sort((a, b) => {
      const ga = String(a.grupo || '').localeCompare(String(b.grupo || ''));
      return ga !== 0 ? ga : String(a.alumno || '').localeCompare(String(b.alumno || ''));
    });
    const isAsd = isFeatureEnabled('asdCompliance');
    const instructorName = getProfile().displayName || 'Instructor ITFU';

    const rowsHtml = cands.length
      ? cands
          .map((c, idx) => {
            const reqText = isAsd
              ? `${c.asd?.status === 'ok' ? 'ASD OK' : 'ASD Pend.'} · ${c.certOk ? 'Cert. OK' : 'Sin Cert.'} · ${c.passaportoStu || '—'}`
              : `${c.aptoMedico === 'OK' || c.certOk ? 'Apto OK' : 'Falta Apto'} · ${c.libretaEstado || 'Falta traer'}${c.cuotaEstado ? ` · ${c.cuotaEstado}` : ''}`;
            const resText = c.aprobado === 'SÍ' ? 'APROBADO' : c.aprobado === 'NO' ? 'NO APROB.' : '[ ] AP  [ ] NO';
            return `
              <tr>
                <td>${idx + 1}</td>
                <td><b>${esc(c.alumno)}</b><br><span class="mesa-sub">${esc(c.grupo || c.sede || '—')}</span></td>
                <td>${esc(c.gradoActual)} → <b>${esc(c.gradoAspira)}</b></td>
                <td style="text-align:center;">${c.clases !== undefined && c.clases !== null ? Number(c.clases) : '—'}</td>
                <td>${esc(reqText)}</td>
                <td style="text-align:center;">${c.pagado === 'SÍ' ? 'Pagado' : 'Pend.'}</td>
                <td style="text-align:center;">${resText}</td>
                <td>${esc(c.notas || '')}</td>
              </tr>
            `;
          })
          .join('')
      : `<tr><td colspan="8" style="text-align:center;padding:12px;">Sin candidatos inscriptos.</td></tr>`;

    const mesaHtml = `
      <div class="mesa-paper">
        <div class="mesa-hdr">
          <div>
            <strong>CHUL HAK SAN · TAEKWON-DO ITFU</strong>
            <h2>${esc(ev.evento || tr('Planilla de Mesa de Examen', 'Lista Tavolo Esame'))}</h2>
          </div>
          <div class="mesa-meta">
            <div><b>${tr('Fecha', 'Data')}:</b> ${esc(ev.fecha || '—')}</div>
            <div><b>${tr('Sede', 'Sede')}:</b> ${esc(ev.sede || '—')}</div>
            <div><b>Instructor:</b> ${esc(instructorName)} · <b>Postulantes:</b> ${cands.length}</div>
          </div>
        </div>
        <table class="mesa-table">
          <thead>
            <tr>
              <th>#</th>
              <th>${tr('Alumno / Grupo', 'Allievo / Gruppo')}</th>
              <th>${tr('Graduación', 'Grado')}</th>
              <th>${tr('Clases', 'Lez.')}</th>
              <th>${isAsd ? 'ASD · Cert. · Passaporto' : 'Apto · Libreta · Cuota'}</th>
              <th>${tr('Pago', 'Pag.')}</th>
              <th>${tr('Resultado', 'Esito')}</th>
              <th>${tr('Observaciones', 'Note')}</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
        <div class="mesa-signs">
          <span><b>Examinador / Mesa Examinadora:</b> _____________________________</span>
          <span><b>Instructor a cargo:</b> _____________________________</span>
        </div>
      </div>
    `;

    const modalHtml = `
      <div class="form-stack">
        <div class="print-preview-scroll">${mesaHtml}</div>
        <button type="button" id="ex-print-mesa-btn" class="btn btn-primary btn-lg">🖨️ ${tr('Imprimir / Guardar PDF', 'Stampa / Salva PDF')}</button>
      </div>
    `;

    ctx.openModal(`🖨️ ${tr('Planilla de Mesa de Examen', 'Lista Tavolo Esame')}`, modalHtml, (modalEl) => {
      modalEl.querySelector('#ex-print-mesa-btn')?.addEventListener('click', () => {
        playTap();
        const root = document.getElementById('print-sheet-root');
        if (root) root.innerHTML = mesaHtml;
        window.print();
      });
    });
  }

  const unsubSync = subscribeSyncComplete((info) => {
    if (isAlive() && info.modules.includes('examen')) {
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
