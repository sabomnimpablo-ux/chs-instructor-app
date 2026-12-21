import { getBeltIndex, getBeltLadder } from './belts.js';

/**
 * Escapes HTML special characters for safe template interpolation.
 */
export function escFilterHtml(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Normalizes text for accent-insensitive, case-insensitive search and comparisons.
 */
export function normalizeSearchText(v) {
  return String(v ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Returns true if every whitespace-separated search token appears in the combined fields.
 */
export function matchesSearch(query, fields) {
  const qNorm = normalizeSearchText(query);
  if (!qNorm) return true;
  const tokens = qNorm.split(' ').filter(Boolean);
  if (!tokens.length) return true;
  const haystack = normalizeSearchText(Array.isArray(fields) ? fields.filter(Boolean).join(' ') : fields);
  return tokens.every((t) => haystack.includes(t));
}

/**
 * Collects unique non-empty trimmed strings from a list using a field getter.
 */
export function collectUniqueSorted(list, getter) {
  const seen = new Map();
  for (const item of list || []) {
    const raw = String(getter(item) ?? '').trim();
    if (!raw) continue;
    const key = normalizeSearchText(raw);
    if (!seen.has(key)) seen.set(key, raw);
  }
  return [...seen.values()].sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));
}

/**
 * Parses ISO, YYYY-MM-DD, DD/MM/YYYY (with optional HH:mm[:ss]) timestamps into epoch ms.
 * Returns 0 when unparseable.
 */
export function parseTimestampMs(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return 0;

  // ISO / YYYY-MM-DD [T| ] HH:mm[:ss]
  const isoMatch = s.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})(?:[T\s](\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2]) - 1;
    const d = Number(isoMatch[3]);
    const hh = Number(isoMatch[4] || 0);
    const mm = Number(isoMatch[5] || 0);
    const ss = Number(isoMatch[6] || 0);
    const ms = Date.UTC(y, m, d, hh, mm, ss);
    return Number.isFinite(ms) ? ms : 0;
  }

  // DD/MM/YYYY [HH:mm[:ss]]
  const latMatch = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (latMatch) {
    const d = Number(latMatch[1]);
    const m = Number(latMatch[2]) - 1;
    const yRaw = latMatch[3];
    const y = yRaw.length === 2 ? (Number(yRaw) > 35 ? 1900 + Number(yRaw) : 2000 + Number(yRaw)) : Number(yRaw);
    const hh = Number(latMatch[4] || 0);
    const mm = Number(latMatch[5] || 0);
    const ss = Number(latMatch[6] || 0);
    const ms = Date.UTC(y, m, d, hh, mm, ss);
    return Number.isFinite(ms) ? ms : 0;
  }

  const parsed = Date.parse(s);
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * Renders the compact Option B search + filter toggle bar.
 */
export function renderOptionBBar({
  inputId,
  btnId,
  placeholder,
  searchValue = '',
  showFilters = false,
  activeCount = 0,
  filterLabel = 'Filtros',
  extraHtml = ''
}) {
  return `
    <div class="info-top-bar">
      <input id="${escFilterHtml(inputId)}" type="search" placeholder="${escFilterHtml(placeholder)}" value="${escFilterHtml(searchValue)}"
        style="flex:1;min-width:0;min-height:44px;padding:8px 12px;border:1px solid var(--border-strong);border-radius:10px;font-size:0.95rem;background:var(--surface);color:var(--text);">
      <button type="button" id="${escFilterHtml(btnId)}" class="btn btn-outline btn-sm info-icon-btn ${showFilters || activeCount > 0 ? 'is-active' : ''}" aria-expanded="${Boolean(showFilters)}">
        🎛️ ${escFilterHtml(filterLabel)}${activeCount > 0 ? ` <span class="info-dot">${activeCount}</span>` : ''}
      </button>
      ${extraHtml}
    </div>
  `;
}

/**
 * Renders the compact "Mostrando X de Y" + optional "Limpiar filtros" status strip.
 */
export function renderFilterMetaBar({
  shownCount,
  totalCount,
  hasActive = false,
  resetBtnId = '',
  mostrandoLabel = 'Mostrando',
  deLabel = 'de',
  resetLabel = 'Limpiar filtros'
}) {
  return `
    <div class="filter-meta-bar">
      <span class="hint">${escFilterHtml(mostrandoLabel)} <strong>${shownCount}</strong> ${escFilterHtml(deLabel)} <strong>${totalCount}</strong></span>
      ${
        hasActive && resetBtnId
          ? `<button type="button" id="${escFilterHtml(resetBtnId)}" class="btn btn-ghost btn-sm">${escFilterHtml(resetLabel)}</button>`
          : ''
      }
    </div>
  `;
}

/**
 * Binds live search input while preserving focus and caret selection across full re-renders.
 */
export function bindSearchInputWithFocus(container, selector, onUpdate) {
  const el = container?.querySelector(selector);
  if (!el) return;
  el.addEventListener('input', (e) => {
    const val = e.target.value;
    const start = e.target.selectionStart;
    const end = e.target.selectionEnd;
    onUpdate(val);
    const next = container.querySelector(selector);
    if (next) {
      next.focus();
      const posStart = typeof start === 'number' ? Math.min(start, val.length) : val.length;
      const posEnd = typeof end === 'number' ? Math.min(end, val.length) : posStart;
      try {
        next.setSelectionRange(posStart, posEnd);
      } catch (_) {}
    }
  });
}

// ============================================================================
// Exámenes: Candidatos, Gastos y Torneo
// ============================================================================

/**
 * Computes documentation and alert flags for an exam candidate across Arezzo (ASD) and Red CHS.
 */
export function getCandMissingFlags(c, isAsd = false) {
  if (isAsd) {
    const dom = c?.domanda || null;
    const noDomanda = c?.hasDomanda === false;
    const missingFirma = !noDomanda && c?.firmaCartacea !== 'SÍ';
    const certOk =
      c?.certOk === true ||
      Boolean(dom?.certUploaded && dom?.certDriveUrl) ||
      String(dom?.certTipo || '').includes('0-6');
    const missingCert = !certOk;
    const segLow = String(c?.seguroUisp || '').toLowerCase();
    const uispOk = segLow.includes('regola') || segLow === 'ok';
    const pendingSeguro =
      c?.asd?.status === 'pending' ||
      c?.asd?.status === 'unknown' ||
      ((c?.seguroUisp !== undefined || Boolean(dom)) && !uispOk);
    const giaUisp = Boolean(dom?.giaUisp);
    const withPassaportoFee = c?.passaporto === 'SÍ';
    const alertCount = [noDomanda, missingFirma, missingCert, pendingSeguro, giaUisp].filter(Boolean).length;
    return {
      noDomanda,
      missingFirma,
      missingCert,
      pendingSeguro,
      giaUisp,
      withPassaportoFee,
      alertCount,
      hasAlert: alertCount > 0
    };
  }

  const missingApto = !(c?.aptoMedico === 'OK' || c?.certOk === true);
  const cuotaStr = String(c?.cuotaEstado || '').trim();
  const pendingCuota = Boolean(cuotaStr) && !/al d[ií]a|pagad|bonific/i.test(cuotaStr);
  const incompleteFicha =
    (c?.dniOk !== undefined || c?.obraSocialOk !== undefined) && (!c?.dniOk || !c?.obraSocialOk);
  const libStr = String(c?.libretaEstado || '').trim();
  const missingLibreta = !libStr || /falta|pedir|renovar/i.test(libStr);
  const alertCount = [missingApto, pendingCuota, incompleteFicha, missingLibreta].filter(Boolean).length;
  return {
    missingApto,
    pendingCuota,
    incompleteFicha,
    missingLibreta,
    alertCount,
    hasAlert: alertCount > 0
  };
}

/**
 * Extracts dynamic group options and whether empty/unassigned groups exist.
 */
export function getCandidateGroupOptions(cands) {
  const groups = collectUniqueSorted(cands, (c) => c?.grupo);
  const hasNoGroup = (cands || []).some((c) => !String(c?.grupo ?? '').trim());
  return { groups, hasNoGroup };
}

/**
 * Extracts unique candidate grades ordered by belt rank using getBeltLadder/getBeltIndex.
 */
export function getCandidateGradeOptions(cands, isAsd = false, serverLadder = null) {
  const ladder = getBeltLadder(isAsd, serverLadder);
  const byIdx = new Map();
  const unknown = new Map();

  for (const c of cands || []) {
    const raw = String(c?.gradoActual ?? '').trim();
    if (!raw) continue;
    const idx = getBeltIndex(raw);
    if (idx >= 0) {
      if (!byIdx.has(idx)) {
        byIdx.set(idx, ladder[idx] || raw);
      }
    } else {
      const k = normalizeSearchText(raw);
      if (!unknown.has(k)) unknown.set(k, raw);
    }
  }

  const ordered = [...byIdx.entries()].sort((a, b) => a[0] - b[0]).map(([, label]) => label);
  const extra = [...unknown.values()].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
  return [...ordered, ...extra];
}

function examResultRank(aprobado) {
  if (aprobado === 'SÍ') return 1;
  if (aprobado === 'NO') return 2;
  return 0; // Pendiente
}

/**
 * Filters and sorts exam candidates without mutating the source array.
 */
export function filterAndSortCandidates(cands, state = {}, opts = {}) {
  const {
    search = '',
    grupo = 'all',
    sede = 'all',
    pago = 'all',
    resultado = 'all',
    docs = 'all',
    grado = 'all',
    sortBy = 'name_asc'
  } = state;
  const isAsd = Boolean(opts.isAsd);
  const sedeNorm = normalizeSearchText(sede);
  const grupoTrim = String(grupo || 'all').trim();
  const gradoIdxTarget = grado !== 'all' ? getBeltIndex(grado) : -1;

  const filtered = (cands || []).filter((c) => {
    if (grupoTrim !== 'all') {
      const cGroup = String(c?.grupo ?? '').trim();
      if (grupoTrim === '__none__') {
        if (cGroup) return false;
      } else if (cGroup !== grupoTrim) {
        return false;
      }
    }

    if (sede !== 'all' && normalizeSearchText(c?.sede) !== sedeNorm) {
      return false;
    }

    if (pago === 'paid' && c?.pagado !== 'SÍ') return false;
    if (pago === 'unpaid' && c?.pagado === 'SÍ') return false;

    if (resultado === 'approved' && c?.aprobado !== 'SÍ') return false;
    if (resultado === 'rejected' && c?.aprobado !== 'NO') return false;
    if (resultado === 'pending' && (c?.aprobado === 'SÍ' || c?.aprobado === 'NO')) return false;

    if (docs !== 'all') {
      const flags = getCandMissingFlags(c, isAsd);
      if (docs === 'alerts' && !flags.hasAlert) return false;
      if (docs === 'ok' && flags.hasAlert) return false;
      if (docs === 'missing_firma' && !flags.missingFirma) return false;
      if (docs === 'missing_cert' && !flags.missingCert) return false;
      if (docs === 'no_domanda' && !flags.noDomanda) return false;
      if (docs === 'pending_seguro' && !flags.pendingSeguro) return false;
      if (docs === 'gia_uisp' && !flags.giaUisp) return false;
      if (docs === 'with_passaporto_fee' && !flags.withPassaportoFee) return false;
      if (docs === 'missing_apto' && !flags.missingApto) return false;
      if (docs === 'pending_cuota' && !flags.pendingCuota) return false;
      if (docs === 'incomplete_ficha' && !flags.incompleteFicha) return false;
      if (docs === 'missing_libreta' && !flags.missingLibreta) return false;
    }

    if (grado !== 'all') {
      const cIdx = getBeltIndex(c?.gradoActual);
      if (gradoIdxTarget >= 0) {
        if (cIdx !== gradoIdxTarget) return false;
      } else if (String(c?.gradoActual ?? '').trim() !== grado) {
        return false;
      }
    }

    return matchesSearch(search, [
      c?.alumno,
      c?.idAlumno,
      c?.sede,
      c?.grupo,
      c?.gradoActual,
      c?.gradoAspira,
      c?.notas
    ]);
  });

  const nameCmp = (a, b) => String(a?.alumno || '').localeCompare(String(b?.alumno || ''), undefined, { sensitivity: 'base' });

  return [...filtered].sort((a, b) => {
    if (sortBy === 'name_desc') return nameCmp(b, a);
    if (sortBy === 'group_name') {
      const ga = String(a?.grupo ?? '').trim();
      const gb = String(b?.grupo ?? '').trim();
      if (!ga && gb) return 1;
      if (ga && !gb) return -1;
      const gCmp = ga.localeCompare(gb, undefined, { numeric: true, sensitivity: 'base' });
      return gCmp !== 0 ? gCmp : nameCmp(a, b);
    }
    if (sortBy === 'belt_asc') {
      const ia = getBeltIndex(a?.gradoActual);
      const ib = getBeltIndex(b?.gradoActual);
      const va = ia < 0 ? 999 : ia;
      const vb = ib < 0 ? 999 : ib;
      return va - vb || nameCmp(a, b);
    }
    if (sortBy === 'belt_desc') {
      return getBeltIndex(b?.gradoActual) - getBeltIndex(a?.gradoActual) || nameCmp(a, b);
    }
    if (sortBy === 'unpaid_first') {
      return Number(a?.pagado === 'SÍ') - Number(b?.pagado === 'SÍ') || nameCmp(a, b);
    }
    if (sortBy === 'alerts_first') {
      const fa = getCandMissingFlags(a, isAsd);
      const fb = getCandMissingFlags(b, isAsd);
      return fb.alertCount - fa.alertCount || nameCmp(a, b);
    }
    if (sortBy === 'result_order') {
      return examResultRank(a?.aprobado) - examResultRank(b?.aprobado) || nameCmp(a, b);
    }
    if (sortBy === 'classes_desc') {
      const ca = a?.clases !== undefined && a?.clases !== null ? Number(a.clases) : -1;
      const cb = b?.clases !== undefined && b?.clases !== null ? Number(b.clases) : -1;
      return cb - ca || nameCmp(a, b);
    }
    return nameCmp(a, b);
  });
}

/**
 * Filters and sorts exam expenses without mutating the source array.
 */
export function filterAndSortGastos(gastos, { catFilter = 'all', sortBy = 'sheet' } = {}) {
  const catNorm = normalizeSearchText(catFilter);
  const filtered = (gastos || []).filter((g) => {
    if (catFilter === 'all') return true;
    return normalizeSearchText(g?.categoria) === catNorm;
  });

  if (sortBy === 'sheet') return [...filtered];

  return [...filtered].sort((a, b) => {
    if (sortBy === 'cost_desc') return Number(b?.costo || 0) - Number(a?.costo || 0);
    if (sortBy === 'cost_asc') return Number(a?.costo || 0) - Number(b?.costo || 0);
    if (sortBy === 'cat_asc') {
      const cCmp = String(a?.categoria || '').localeCompare(String(b?.categoria || ''), undefined, { sensitivity: 'base' });
      return cCmp !== 0
        ? cCmp
        : String(a?.concepto || '').localeCompare(String(b?.concepto || ''), undefined, { sensitivity: 'base' });
    }
    return 0;
  });
}

function isTorneoMinor(item) {
  const raw = normalizeSearchText(item?.esMenor);
  if (raw === 'si' || raw === 'yes' || raw === 'true' || raw === '1' || raw === 'menor') return true;
  if (raw === 'no' || raw === 'false' || raw === '0' || raw === 'mayor') return false;
  const age = Number(item?.edad);
  if (Number.isFinite(age) && age > 0) return age < 18;
  return null;
}

/**
 * Filters and sorts tournament entries without mutating the source array.
 */
export function filterAndSortTorneo(inscriptos, state = {}) {
  const {
    search = '',
    sede = 'all',
    pago = 'all',
    modalidad = 'all',
    edad = 'all',
    sortBy = 'name_asc'
  } = state;
  const sedeNorm = normalizeSearchText(sede);

  const filtered = (inscriptos || []).filter((item) => {
    if (sede !== 'all' && normalizeSearchText(item?.sede) !== sedeNorm) return false;
    if (pago === 'paid' && item?.pagado !== 'SÍ') return false;
    if (pago === 'pending' && item?.pagado === 'SÍ') return false;
    if (modalidad === 'tul' && !item?.modalidadTul) return false;
    if (modalidad === 'lucha' && !item?.modalidadLucha) return false;
    if (edad !== 'all') {
      const minor = isTorneoMinor(item);
      if (edad === 'minor' && minor !== true) return false;
      if (edad === 'adult' && minor !== false) return false;
    }
    return matchesSearch(search, [
      item?.alumno,
      item?.sede,
      item?.grado,
      item?.tutor,
      item?.dni,
      item?.notas
    ]);
  });

  const nameCmp = (a, b) => String(a?.alumno || '').localeCompare(String(b?.alumno || ''), undefined, { sensitivity: 'base' });

  return [...filtered].sort((a, b) => {
    if (sortBy === 'unpaid_first') {
      return Number(a?.pagado === 'SÍ') - Number(b?.pagado === 'SÍ') || nameCmp(a, b);
    }
    if (sortBy === 'belt_asc') {
      const ia = getBeltIndex(a?.grado);
      const ib = getBeltIndex(b?.grado);
      const va = ia < 0 ? 999 : ia;
      const vb = ib < 0 ? 999 : ib;
      return va - vb || nameCmp(a, b);
    }
    if (sortBy === 'sede_name') {
      const sCmp = String(a?.sede || '').localeCompare(String(b?.sede || ''), undefined, { sensitivity: 'base' });
      return sCmp !== 0 ? sCmp : nameCmp(a, b);
    }
    return nameCmp(a, b);
  });
}

// ============================================================================
// Stock: Inventario, Pedidos y Catálogo
// ============================================================================

/**
 * Merges base category chips with any dynamic categories present in items (e.g. archived Protezioni/Servizi).
 */
export function buildInventoryCategories(baseCategories, items) {
  const result = ['Todos'];
  const seen = new Set(['todos']);

  for (const cat of baseCategories || []) {
    const clean = String(cat ?? '').trim();
    if (!clean) continue;
    const key = normalizeSearchText(clean);
    if (!seen.has(key)) {
      seen.add(key);
      result.push(clean);
    }
  }

  const extras = [];
  for (const item of items || []) {
    const clean = String(item?.categoria ?? '').trim();
    if (!clean) continue;
    const key = normalizeSearchText(clean);
    if (!seen.has(key)) {
      seen.add(key);
      extras.push(clean);
    }
  }
  extras.sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));

  return [...result, ...extras];
}

/**
 * Filters and sorts inventory items without mutating the source array.
 */
export function filterAndSortInventory(items, state = {}) {
  const {
    search = '',
    category = 'Todos',
    availability = 'all',
    sortBy = 'avail_desc'
  } = state;
  const catNorm = normalizeSearchText(category);

  const filtered = (items || []).filter((item) => {
    if (category !== 'Todos' && normalizeSearchText(item?.categoria) !== catNorm) return false;
    const disp = Number(item?.disponible || 0);
    const inc = Number(item?.inArrivo || 0);
    if (availability === 'in_stock' && !(disp > 0)) return false;
    if (availability === 'incoming' && !(inc > 0)) return false;
    if (availability === 'out_of_stock' && disp > 0) return false;
    if (availability === 'low_or_out' && !(disp <= 1)) return false;
    if (availability === 'reserved' && !String(item?.asignadoNota || item?.asignado || '').trim()) return false;

    return matchesSearch(search, [
      item?.articulo,
      item?.categoria,
      item?.asignadoNota,
      item?.asignado
    ]);
  });

  const nameCmp = (a, b) => String(a?.articulo || '').localeCompare(String(b?.articulo || ''), undefined, { numeric: true, sensitivity: 'base' });

  return [...filtered].sort((a, b) => {
    const da = Number(a?.disponible || 0);
    const db = Number(b?.disponible || 0);
    const ia = Number(a?.inArrivo || 0);
    const ib = Number(b?.inArrivo || 0);

    if (sortBy === 'name_asc') return nameCmp(a, b);
    if (sortBy === 'name_desc') return nameCmp(b, a);
    if (sortBy === 'avail_asc') return da - db || nameCmp(a, b);
    if (sortBy === 'incoming_desc') return ib - ia || db - da || nameCmp(a, b);
    if (sortBy === 'cat_name') {
      const cCmp = String(a?.categoria || '').localeCompare(String(b?.categoria || ''), undefined, { sensitivity: 'base' });
      return cCmp !== 0 ? cCmp : nameCmp(a, b);
    }
    // 'avail_desc' default
    return db - da || ib - ia || nameCmp(a, b);
  });
}

/**
 * Returns true if a material order is active/pending (excludes Entregado and Cancelado).
 */
export function isPedidoPending(p) {
  const st = normalizeSearchText(p?.stato);
  return st !== 'entregado' && st !== 'cancelado' && st !== 'consegnato' && st !== 'annullato';
}

/**
 * Filters and sorts material orders without mutating the source array.
 */
export function filterAndSortPedidos(pedidos, state = {}) {
  const {
    search = '',
    estado = 'all',
    sede = 'all',
    origen = 'all',
    elevado = 'all',
    sortBy = 'pending_first'
  } = state;
  const sedeNorm = normalizeSearchText(sede);

  const filtered = (pedidos || []).filter((p) => {
    if (estado === 'pending_active') {
      if (!isPedidoPending(p)) return false;
    } else if (estado === 'ready') {
      const stN = normalizeSearchText(p?.stato);
      if (!stN.includes('listo') && !stN.includes('pronto')) return false;
    } else if (estado !== 'all' && String(p?.stato || '') !== estado) {
      return false;
    }

    if (sede !== 'all' && normalizeSearchText(p?.sede) !== sedeNorm) return false;

    if (origen === 'alumno_link' && p?.source !== 'alumno_link') return false;
    if (origen === 'propio' && p?.source === 'alumno_link') return false;

    if (elevado === 'elevated' && !p?.submittedToSuperior) return false;
    if (elevado === 'not_elevated' && p?.submittedToSuperior) return false;

    return matchesSearch(search, [
      p?.allievo,
      p?.pedidoId,
      p?.resumenArticulos,
      p?.resumen,
      p?.detalleTalles,
      p?.detalle,
      p?.sede,
      p?.noteAllievo,
      p?.noteInterne
    ]);
  });

  const nameCmp = (a, b) => String(a?.allievo || '').localeCompare(String(b?.allievo || ''), undefined, { sensitivity: 'base' });
  const timeOf = (p) => parseTimestampMs(p?.timestamp || p?.fecha);

  return [...filtered].sort((a, b) => {
    if (sortBy === 'newest') {
      return timeOf(b) - timeOf(a) || String(b?.pedidoId || '').localeCompare(String(a?.pedidoId || '')) || nameCmp(a, b);
    }
    if (sortBy === 'oldest') {
      return timeOf(a) - timeOf(b) || String(a?.pedidoId || '').localeCompare(String(b?.pedidoId || '')) || nameCmp(a, b);
    }
    if (sortBy === 'name_asc') return nameCmp(a, b);
    if (sortBy === 'sede_name') {
      const sCmp = String(a?.sede || '').localeCompare(String(b?.sede || ''), undefined, { sensitivity: 'base' });
      return sCmp !== 0 ? sCmp : nameCmp(a, b);
    }
    // 'pending_first' default
    const pendDiff = Number(isPedidoPending(b)) - Number(isPedidoPending(a));
    if (pendDiff !== 0) return pendDiff;
    return timeOf(b) - timeOf(a) || nameCmp(a, b);
  });
}

function resolveCatalogSortPrice(item) {
  const pub = item?.precioPublico ?? item?.precioPublicoARS;
  if (pub !== null && pub !== undefined && Number(pub) > 0) return Number(pub);
  const mine = item?.miPrecioARS;
  if (mine !== null && mine !== undefined && Number(mine) > 0) return Number(mine);
  return null;
}

/**
 * Filters and sorts catalog items without mutating the source array.
 */
export function filterAndSortCatalog(items, state = {}, opts = {}) {
  const {
    search = '',
    category = 'Todos',
    quickFilter = 'all',
    sortBy = 'default'
  } = state;
  const getCartQty = typeof opts.getCartQty === 'function' ? opts.getCartQty : () => 0;
  const catNorm = normalizeSearchText(category);

  const filtered = (items || []).filter((it) => {
    if (category !== 'Todos' && normalizeSearchText(it?.categoria) !== catNorm) return false;
    if (quickFilter === 'in_cart' && !(getCartQty(it?.id) > 0)) return false;
    if (quickFilter === 'solo_instructor' && !it?.soloInstructor) return false;
    return matchesSearch(search, [it?.nombre, it?.subcategoria, it?.categoria, it?.notas]);
  });

  if (sortBy === 'default') return [...filtered];

  const nameCmp = (a, b) => String(a?.nombre || '').localeCompare(String(b?.nombre || ''), undefined, { numeric: true, sensitivity: 'base' });

  return [...filtered].sort((a, b) => {
    if (sortBy === 'name_asc') return nameCmp(a, b);
    if (sortBy === 'price_asc' || sortBy === 'price_desc') {
      const pa = resolveCatalogSortPrice(a);
      const pb = resolveCatalogSortPrice(b);
      if (pa === null && pb !== null) return 1;
      if (pa !== null && pb === null) return -1;
      if (pa !== null && pb !== null && pa !== pb) {
        return sortBy === 'price_asc' ? pa - pb : pb - pa;
      }
      return nameCmp(a, b);
    }
    if (sortBy === 'cart_first') {
      const qa = getCartQty(a?.id);
      const qb = getCartQty(b?.id);
      if (qb !== qa) return qb - qa;
      return nameCmp(a, b);
    }
    return 0;
  });
}
