import { BELT_LADDER_ES, BELT_LADDER_IT, getBeltIndex } from './belts.js';
import { downloadCsv } from './examExport.js';
import { isPedidoPending, normalizeSearchText } from './viewFilters.js';

/**
 * Parses numeric price strings (supports EUR/ARS separators like "1.200,50" or "$ 65.000").
 */
export function parseNumericPrice(raw) {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw > 0 ? raw : 0;
  }
  let s = String(raw ?? '')
    .replace(/[^\d.,-]/g, '')
    .trim();
  if (!s) return 0;
  if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(s)) {
    s = s.replace(/\./g, '').replace(',', '.');
  } else if (/^\d+(,\d{1,2})$/.test(s)) {
    s = s.replace(',', '.');
  } else {
    s = s.replace(/,/g, '');
  }
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

/**
 * Computes operational KPIs for inventory items (excluding archived items).
 */
export function computeInventoryKpis(items = []) {
  const active = (items || []).filter((i) => i && i.archived !== true);
  let totalUnits = 0;
  let inStockCount = 0;
  let incomingItemsCount = 0;
  let incomingUnits = 0;
  let lowOrOutCount = 0;
  let outOfStockCount = 0;
  let reservedCount = 0;
  let estimatedValue = 0;

  for (const item of active) {
    const disp = Math.max(0, Number(item.disponible || 0));
    const inc = Math.max(0, Number(item.inArrivo || 0));
    const price = parseNumericPrice(item.precio);
    const nota = String(item.asignadoNota || item.asignado || '').trim();

    totalUnits += disp;
    if (disp > 0) inStockCount += 1;
    if (inc > 0) {
      incomingItemsCount += 1;
      incomingUnits += inc;
    }
    if (disp <= 1) lowOrOutCount += 1;
    if (disp === 0) outOfStockCount += 1;
    if (nota) reservedCount += 1;
    estimatedValue += disp * price;
  }

  return {
    totalSkus: active.length,
    totalUnits,
    inStockCount,
    incomingItemsCount,
    incomingUnits,
    lowOrOutCount,
    outOfStockCount,
    reservedCount,
    estimatedValue: Math.round(estimatedValue * 100) / 100
  };
}

/**
 * Computes operational KPIs for material orders.
 */
export function computePedidosKpis(pedidos = []) {
  const list = Array.isArray(pedidos) ? pedidos : [];
  let pendingCount = 0;
  let readyCount = 0;
  let deliveredCount = 0;
  let notElevatedCount = 0;

  for (const p of list) {
    if (!p) continue;
    const st = normalizeSearchText(p.stato);
    if (isPedidoPending(p)) {
      pendingCount += 1;
      if (!p.submittedToSuperior) notElevatedCount += 1;
    }
    if (st.includes('listo') || st.includes('pronto')) {
      readyCount += 1;
    }
    if (st === 'entregado' || st === 'consegnato') {
      deliveredCount += 1;
    }
  }

  return {
    totalCount: list.length,
    pendingCount,
    readyCount,
    deliveredCount,
    notElevatedCount
  };
}

function normalizeStockName(str) {
  return normalizeSearchText(str)
    .replace(/\b(taglia|talle|talla)\b/g, 't')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Finds an active stock item matching the given article name/category to avoid duplicates.
 */
export function findDuplicateStockItem(items = [], articulo = '', categoria = '', excludeRow = null) {
  const targetNorm = normalizeStockName(articulo);
  if (!targetNorm) return null;
  const targetTokens = targetNorm.split(' ').filter(Boolean).sort().join(' ');
  const catNorm = normalizeSearchText(categoria);

  for (const item of items || []) {
    if (!item || item.archived === true) continue;
    if (excludeRow !== null && Number(item.row) === Number(excludeRow)) continue;
    const itemNorm = normalizeStockName(item.articulo);
    if (!itemNorm) continue;

    if (itemNorm === targetNorm) {
      return { item, reason: 'Artículo idéntico' };
    }
    const itemCatNorm = normalizeSearchText(item.categoria);
    const sameCat = !catNorm || !itemCatNorm || catNorm === itemCatNorm;
    const itemTokens = itemNorm.split(' ').filter(Boolean).sort().join(' ');
    if (sameCat && itemTokens === targetTokens) {
      return { item, reason: 'Mismo artículo y talle' };
    }
  }
  return null;
}

const BELT_COLOR_DEFS = [
  { key: 'yellow', idx: 2, labelEs: 'Amarillo', labelIt: 'Gialla', tokens: ['giall', 'amarill'] },
  { key: 'green', idx: 4, labelEs: 'Verde', labelIt: 'Verde', tokens: ['verd'] },
  { key: 'blue', idx: 6, labelEs: 'Azul', labelIt: 'Blu', tokens: ['blu', 'azul'] },
  { key: 'red', idx: 8, labelEs: 'Rojo', labelIt: 'Rossa', tokens: ['ross', 'roj'] },
  { key: 'black', idx: 10, labelEs: 'Negro / Dan', labelIt: 'Nera / Dan', tokens: ['ner', 'negr', 'dan'] }
];

const ALL_TIP_OR_OTHER_TOKENS = ['punta', 'punte'];

/**
 * Cross-references active exam candidates against belt stock, separating full belts from tips (puntas).
 */
export function computeExamBeltForecast(examData, stockItems = [], isAsd = false) {
  const cands = Array.isArray(examData?.candidatos) ? examData.candidatos : null;
  const estadoLow = String(examData?.evento?.estado || '').toLowerCase();
  if (!examData || !cands || estadoLow.includes('cerrad')) {
    return { hasExam: false, belts: [], tipsCount: 0, tipsList: [], totalMissing: 0, totalCandidates: 0 };
  }

  const activeCands = cands.filter((c) => String(c?.aprobado || '').toUpperCase() !== 'NO');
  const neededByKey = new Map();
  const tipsMap = new Map();
  let tipsCount = 0;

  for (const c of activeCands) {
    const idx = getBeltIndex(c?.gradoAspira);
    if (idx < 0) continue;
    if (idx === 1 || idx === 3 || idx === 5 || idx === 7 || idx === 9) {
      tipsCount += 1;
      const tipLabel = (isAsd ? BELT_LADDER_IT[idx] : BELT_LADDER_ES[idx]) || String(c?.gradoAspira || '');
      tipsMap.set(tipLabel, (tipsMap.get(tipLabel) || 0) + 1);
      continue;
    }
    const def = idx >= 10 ? BELT_COLOR_DEFS[4] : BELT_COLOR_DEFS.find((d) => d.idx === idx);
    if (def) {
      neededByKey.set(def.key, (neededByKey.get(def.key) || 0) + 1);
    }
  }

  const activeStock = (stockItems || []).filter((i) => i && i.archived !== true);
  const belts = [];
  let totalMissing = 0;

  for (const def of BELT_COLOR_DEFS) {
    const needed = neededByKey.get(def.key) || 0;
    if (!needed) continue;

    let available = 0;
    let incoming = 0;
    for (const item of activeStock) {
      const catN = normalizeSearchText(item.categoria);
      const artN = normalizeSearchText(item.articulo);
      const isBeltItem = catN.includes('cintur') || artN.includes('cintur');
      if (!isBeltItem) continue;
      if (ALL_TIP_OR_OTHER_TOKENS.some((t) => artN.includes(t))) continue;
      if (def.tokens.some((t) => artN.includes(t))) {
        available += Math.max(0, Number(item.disponible || 0));
        incoming += Math.max(0, Number(item.inArrivo || 0));
      }
    }

    const missing = Math.max(0, needed - available);
    const missingAfterIncoming = Math.max(0, needed - (available + incoming));
    totalMissing += missing;

    belts.push({
      key: def.key,
      label: isAsd ? def.labelIt : def.labelEs,
      needed,
      available,
      incoming,
      missing,
      missingAfterIncoming
    });
  }

  return {
    hasExam: activeCands.length > 0,
    examTitle: examData.evento?.evento || '',
    examDate: examData.evento?.fecha || '',
    totalCandidates: activeCands.length,
    belts,
    tipsCount,
    tipsList: [...tipsMap.entries()].map(([label, count]) => ({ label, count })),
    totalMissing
  };
}

function tokenizeForMatch(str) {
  return normalizeStockName(str)
    .split(' ')
    .filter((t) => t.length >= 2 || /^(s|m|l|\d+)$/.test(t));
}

/**
 * Finds the best in-stock item matching a material order for optional 1-click deduction on delivery.
 */
export function findMatchingStockItemForPedido(stockItems = [], pedido = {}) {
  const pedText = [pedido?.resumenArticulos || pedido?.resumen, pedido?.detalleTalles || pedido?.detalle]
    .filter(Boolean)
    .join(' ');
  const pedTokens = new Set(tokenizeForMatch(pedText));
  if (!pedTokens.size) return null;

  let best = null;
  for (const item of stockItems || []) {
    if (!item || item.archived === true || Number(item.disponible || 0) <= 0) continue;
    const itemTokens = tokenizeForMatch(item.articulo);
    if (!itemTokens.length) continue;

    let hits = 0;
    let weightSum = 0;
    let hitWeight = 0;
    for (const tk of itemTokens) {
      const isSize = /^(\d{2,3}|xs|s|m|l|xl|xxl|t\d+)$/.test(tk);
      const w = isSize ? 2 : 1;
      weightSum += w;
      if (pedTokens.has(tk)) {
        hits += 1;
        hitWeight += w;
      }
    }
    if (!hits) continue;
    const score = weightSum > 0 ? hitWeight / weightSum : 0;
    if (score >= 0.35 && (!best || score > best.score)) {
      best = { item, score, confident: score >= 0.55 };
    }
  }
  return best;
}

function shortFirstName(fullName) {
  const clean = String(fullName || '').trim();
  if (!clean) return '';
  const parts = clean.split(/\s+/).filter(Boolean);
  return parts.length >= 2 ? parts[parts.length - 1] : parts[0];
}

/**
 * Builds a status-aware WhatsApp message for a material order (respects usted / vos / IT).
 */
export function buildPedidoWaMessage(pedido = {}, { isEs = true, usted = false } = {}) {
  const first = shortFirstName(pedido.allievo);
  const resumen = String(pedido.resumenArticulos || pedido.resumen || '').trim() || (isEs ? 'tu material' : 'il tuo materiale');
  const st = normalizeSearchText(pedido.stato);

  if (st.includes('listo') || st.includes('pronto') || st.includes('llego') || st.includes('arrivat')) {
    if (isEs) {
      return usted
        ? `Estimado/a${first ? ` ${first}` : ''}, le informamos que su pedido de material (${resumen}) ya llegó y está listo para retirar en el Dojang. ¡Saludos cordiales!`
        : `¡Hola${first ? ` ${first}` : ''}! Tu pedido de material (${resumen}) ya llegó y está listo para retirar en el Dojang. ¡Nos vemos en clase!`;
    }
    return `Ciao${first ? ` ${first}` : ''}! Il tuo ordine di materiale (${resumen}) è arrivato ed è pronto per il ritiro in palestra. Ci vediamo a lezione!`;
  }

  if (st.includes('camino') || st.includes('arrivo') || st.includes('proveedor') || st.includes('ordinat')) {
    if (isEs) {
      return usted
        ? `Estimado/a${first ? ` ${first}` : ''}, le avisamos que su pedido de material (${resumen}) ya está en camino. Apenas llegue al Dojang le confirmaremos.`
        : `¡Hola${first ? ` ${first}` : ''}! Te avisamos que tu pedido de material (${resumen}) ya está en camino. Apenas llegue al Dojang te confirmamos.`;
    }
    return `Ciao${first ? ` ${first}` : ''}! Ti avvisiamo che il tuo ordine di materiale (${resumen}) è in arrivo. Appena arriva in palestra ti confermiamo.`;
  }

  if (st === 'entregado' || st === 'consegnato') {
    if (isEs) {
      return usted
        ? `Estimado/a${first ? ` ${first}` : ''}, confirmamos la entrega de su pedido de material (${resumen}). ¡Muchas gracias!`
        : `¡Hola${first ? ` ${first}` : ''}! Confirmamos la entrega de tu pedido (${resumen}). ¡Que lo disfrutes en el Dojang!`;
    }
    return `Ciao${first ? ` ${first}` : ''}! Confermiamo la consegna del tuo ordine (${resumen}). Buon allenamento!`;
  }

  if (isEs) {
    return usted
      ? `Estimado/a${first ? ` ${first}` : ''}, le actualizamos el estado de su pedido de material (${resumen}): ${pedido.stato || 'en gestión'}. ¡Nos vemos en el Dojang!`
      : `¡Hola${first ? ` ${first}` : ''}! Te actualizamos sobre tu pedido de material (${resumen}): ${pedido.stato || 'en gestión'}. ¡Nos vemos en el Dojang!`;
  }
  return `Ciao${first ? ` ${first}` : ''}! Ti aggiorniamo sul tuo ordine di materiale (${resumen}). Ci vediamo in palestra!`;
}

/**
 * Exports current inventory items to a UTF-8 BOM CSV file.
 */
export function exportInventoryCsv(items = [], { isAsd = false } = {}) {
  const today = new Date().toISOString().slice(0, 10);
  const filename = `${isAsd ? 'magazzino' : 'inventario'}_chs_${today}.csv`;
  const headers = isAsd
    ? ['Articolo', 'Categoria', 'Disponibile', 'In arrivo', 'Prezzo', 'Valore totale', 'Assegnato / Nota', 'Stato']
    : ['Artículo', 'Categoría', 'Disponible', 'En camino', 'Precio', 'Valor total', 'Asignado / Nota', 'Estado'];

  const rows = (items || []).map((i) => {
    const disp = Math.max(0, Number(i.disponible || 0));
    const inc = Math.max(0, Number(i.inArrivo || 0));
    const price = parseNumericPrice(i.precio);
    return [
      i.articulo || '',
      i.categoria || '',
      disp,
      inc,
      price,
      Math.round(disp * price * 100) / 100,
      i.asignadoNota || i.asignado || '',
      i.archived === true ? (isAsd ? 'Archiviato' : 'Archivado') : (isAsd ? 'Attivo' : 'Activo')
    ];
  });

  downloadCsv(filename, headers, rows);
}
