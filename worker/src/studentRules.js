export const BELT_LADDER_ES = [
  '10° Gup (Blanco)',
  '9° Gup (Blanco punta amarilla)',
  '8° Gup (Amarillo)',
  '7° Gup (Amarillo punta verde)',
  '6° Gup (Verde)',
  '5° Gup (Verde punta azul)',
  '4° Gup (Azul)',
  '3° Gup (Azul punta roja)',
  '2° Gup (Rojo)',
  '1° Gup (Rojo punta negra)',
  '1° Dan',
  '2° Dan',
  '3° Dan',
  '4° Dan',
  '5° Dan',
  '6° Dan'
];

export const BELT_LADDER_IT = [
  'Bianca',
  'Bianca punta gialla',
  'Gialla',
  'Gialla punta verde',
  'Verde',
  'Verde punta blu',
  'Blu',
  'Blu punta rossa',
  'Rossa',
  'Rossa punta nera',
  'I Dan',
  'II Dan',
  'III Dan',
  'IV Dan',
  'V Dan',
  'VI Dan'
];

export const GUP_TABLE_ES = {
  10: '10° Gup (Blanco)',
  9: '9° Gup (Blanco punta amarilla)',
  8: '8° Gup (Amarillo)',
  7: '7° Gup (Amarillo punta verde)',
  6: '6° Gup (Verde)',
  5: '5° Gup (Verde punta azul)',
  4: '4° Gup (Azul)',
  3: '3° Gup (Azul punta roja)',
  2: '2° Gup (Rojo)',
  1: '1° Gup (Rojo punta negra)'
};

const ROMAN_MAP = { i: 1, ii: 2, iii: 3, iv: 4, v: 5, vi: 6, vii: 7, viii: 8, ix: 9 };
const MONTHS_ES_SHORT = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

function normStr(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[,.;:]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeBeltGup(raw, { preserveUnknown = false } = {}) {
  const cleaned = String(raw || '').trim();
  if (!cleaned) return GUP_TABLE_ES[10];
  const s = normStr(cleaned);

  const danNumMatch = s.match(/\b(\d|i{1,3}|iv|vi{0,3}|ix)\s*(?:o|°|º|er|do|to|mo)?\s*dan\b/);
  if (danNumMatch) {
    const rawNum = danNumMatch[1];
    const danNum = ROMAN_MAP[rawNum] || Number(rawNum);
    if (danNum >= 1 && danNum <= 6) return `${danNum}° Dan`;
    if (danNum >= 7 && danNum <= 9) return `${danNum}° Dan`;
  }
  if (/\bdan\b/.test(s) || /\bnegr[oa]\b/.test(s) || /\bnera\b/.test(s)) {
    if (
      s.includes('roj') ||
      s.includes('ross') ||
      s.includes('punta negr') ||
      s.includes('punta ner') ||
      /\b1\s*[°ºo]?\s*(?:gup|kup)\b/.test(s)
    ) {
      return GUP_TABLE_ES[1];
    }
    return '1° Dan';
  }

  // Parser tolerante a registros legacy con "Kup" o "Gup", salida siempre en "Gup".
  const gupMatch = s.match(/\b(10|[1-9])\s*(?:o|°|º)?\s*(?:gup|kup)\b/);
  if (gupMatch) {
    const k = Number(gupMatch[1]);
    if (GUP_TABLE_ES[k]) return GUP_TABLE_ES[k];
  }

  if ((s.includes('roj') || s.includes('ross')) && (s.includes('negr') || s.includes('ner'))) return GUP_TABLE_ES[1];
  if ((s.includes('azul') || s.includes('blu')) && (s.includes('roj') || s.includes('ross'))) return GUP_TABLE_ES[3];
  if (s.includes('verd') && (s.includes('azul') || s.includes('blu'))) return GUP_TABLE_ES[5];
  if ((s.includes('amarill') || s.includes('giall')) && s.includes('verd')) return GUP_TABLE_ES[7];
  if ((s.includes('blanc') || s.includes('bianc')) && (s.includes('amarill') || s.includes('giall'))) return GUP_TABLE_ES[9];

  if (s.includes('roj') || s.includes('ross')) return GUP_TABLE_ES[2];
  if (s.includes('azul') || s.includes('blu')) return GUP_TABLE_ES[4];
  if (s.includes('verd')) return GUP_TABLE_ES[6];
  if (s.includes('amarill') || s.includes('giall')) return GUP_TABLE_ES[8];
  if (s.includes('blanc') || s.includes('bianc')) return GUP_TABLE_ES[10];

  return preserveUnknown ? cleaned : GUP_TABLE_ES[10];
}

export function getBeltIndex(beltText) {
  const s = normStr(beltText);
  if (!s) return -1;

  const danNumMatch = s.match(/\b(\d|i{1,3}|iv|vi{0,3}|ix)\s*(?:o|°|º|er|do|to|mo)?\s*dan\b/);
  if (danNumMatch) {
    const rawNum = danNumMatch[1];
    const danNum = ROMAN_MAP[rawNum] || Number(rawNum);
    if (danNum >= 1 && danNum <= 9) return 9 + danNum;
  }
  if (/\bdan\b/.test(s) || /\bnegr[oa]\b/.test(s) || /\bnera\b/.test(s)) {
    if (
      s.includes('roj') ||
      s.includes('ross') ||
      s.includes('punta negr') ||
      s.includes('punta ner') ||
      /\b1\s*[°ºo]?\s*(?:gup|kup)\b/.test(s)
    ) {
      return 9;
    }
    return 10;
  }

  const gupMatch = s.match(/\b(10|[1-9])\s*(?:o|°|º)?\s*(?:gup|kup)\b/);
  if (gupMatch) {
    const k = Number(gupMatch[1]);
    if (k >= 1 && k <= 10) return 10 - k;
  }

  if ((s.includes('roj') || s.includes('ross')) && (s.includes('negr') || s.includes('ner'))) return 9;
  if ((s.includes('azul') || s.includes('blu')) && (s.includes('roj') || s.includes('ross'))) return 7;
  if (s.includes('verd') && (s.includes('azul') || s.includes('blu'))) return 5;
  if ((s.includes('amarill') || s.includes('giall')) && s.includes('verd')) return 3;
  if ((s.includes('blanc') || s.includes('bianc')) && (s.includes('amarill') || s.includes('giall'))) return 1;

  if (s.includes('roj') || s.includes('ross')) return 8;
  if (s.includes('azul') || s.includes('blu')) return 6;
  if (s.includes('verd')) return 4;
  if (s.includes('amarill') || s.includes('giall')) return 2;
  if (s.includes('blanc') || s.includes('bianc')) return 0;

  return -1;
}

export function isWhiteBelt(beltText) {
  return getBeltIndex(beltText) === 0;
}

export function isDanBelt(beltText) {
  return getBeltIndex(beltText) >= 10;
}

export function getNextBelt(beltText, steps = 1, ladder = BELT_LADDER_ES) {
  const list = Array.isArray(ladder) && ladder.length ? ladder : BELT_LADDER_ES;
  const idx = getBeltIndex(beltText);
  if (idx < 0) return list[0];
  const nextIdx = Math.min(list.length - 1, Math.max(0, idx + Number(steps || 1)));
  return list[nextIdx];
}

export function parseFlexibleDate(raw) {
  const s = String(raw || '').trim();
  if (!s) return null;

  let year = 0;
  let month = 0;
  let day = 0;

  const iso = s.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})(?:[T\s].*)?$/);
  if (iso) {
    year = Number(iso[1]);
    month = Number(iso[2]);
    day = Number(iso[3]);
  } else {
    const lat = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})$/);
    if (!lat) return null;
    day = Number(lat[1]);
    month = Number(lat[2]);
    const yRaw = lat[3];
    year = yRaw.length === 2 ? (Number(yRaw) > 35 ? 1900 + Number(yRaw) : 2000 + Number(yRaw)) : Number(yRaw);
  }

  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return null;
  if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1) return null;
  const maxDay = daysInMonth(year, month);
  if (day > maxDay) return null;

  const mm = String(month).padStart(2, '0');
  const dd = String(day).padStart(2, '0');
  return { year, month, day, iso: `${year}-${mm}-${dd}`, display: `${dd}/${mm}/${year}` };
}

export function daysInMonth(year, month1Based) {
  return new Date(Date.UTC(year, month1Based, 0)).getUTCDate();
}

export function formatDateIso(raw) {
  const p = parseFlexibleDate(raw);
  return p ? p.iso : '';
}

export function formatDateDisplay(raw) {
  const p = parseFlexibleDate(raw);
  return p ? p.display : String(raw || '').trim();
}

export function computeAge(dobRaw, refIso) {
  const dob = parseFlexibleDate(dobRaw);
  const ref = parseFlexibleDate(refIso);
  if (!dob || !ref) return null;
  let age = ref.year - dob.year;
  if (ref.month < dob.month || (ref.month === dob.month && ref.day < dob.day)) {
    age -= 1;
  }
  if (age < 0 || age > 120) return null;
  return age;
}

export function isMinorBoolean(dobRaw, fallbackEsMenor, refIso) {
  const age = computeAge(dobRaw, refIso);
  if (age !== null) return age < 18;
  const s = normStr(fallbackEsMenor);
  if (!s) return null;
  if (s === 'si' || s === 'yes' || s === 'true' || s === '1' || s === 'menor') return true;
  if (s === 'no' || s === 'false' || s === '0' || s === 'mayor') return false;
  return null;
}

export function parseBoolFlag(val) {
  if (val === true || val === 1) return true;
  if (val === false || val === 0 || val === null || val === undefined) return false;
  const s = normStr(val);
  return s === 'si' || s === 'yes' || s === 'true' || s === '1';
}

export function computeMonthsElapsed(fromRaw, toRaw) {
  const from = typeof fromRaw === 'object' && fromRaw?.iso ? fromRaw : parseFlexibleDate(fromRaw);
  const to = typeof toRaw === 'object' && toRaw?.iso ? toRaw : parseFlexibleDate(toRaw);
  if (!from || !to) return null;
  if (to.iso < from.iso) return 0;

  let months = (to.year - from.year) * 12 + (to.month - from.month);
  const targetTotalMonths = from.year * 12 + (from.month - 1) + months;
  const targetYear = Math.floor(targetTotalMonths / 12);
  const targetMonth = (targetTotalMonths % 12) + 1;
  const clampedTargetDay = Math.min(from.day, daysInMonth(targetYear, targetMonth));

  if (to.day < clampedTargetDay) {
    months -= 1;
  }
  return Math.max(0, months);
}

/**
 * Regla oficial Listos Examen:
 * - Danes (1° Dan .. 6° Dan / I..VI Dan): excluidos (listoExamen = false, examRequiredMonths = null)
 * - 10° Gup (Blanco / Bianca): mínimo 2 meses desde fechaIngreso
 * - 9° Gup .. 5° Gup: mínimo 2 meses desde fechaUltimaGraduacion
 * - 4° Gup .. 1° Gup: mínimo 4 meses desde fechaUltimaGraduacion (2 meses si mencionEspecial === true)
 * - Piso absoluto: siempre mínimo 2 meses.
 * - Fecha base vacía o inválida: listoExamen = false.
 */
export function computeExamReadiness({ grado, fechaIngreso, fechaUltimaGraduacion, mencionEspecial }, refIso) {
  const idx = getBeltIndex(grado);
  if (idx < 0 || idx >= 10) {
    return { listoExamen: false, examRequiredMonths: null };
  }
  const hasMencion = parseBoolFlag(mencionEspecial);
  const requiredMonths = idx <= 5 ? 2 : hasMencion ? 2 : 4;
  const baseRaw = idx === 0 ? fechaIngreso : fechaUltimaGraduacion;
  const base = parseFlexibleDate(baseRaw);
  if (!base) {
    return { listoExamen: false, examRequiredMonths: requiredMonths };
  }
  const elapsed = computeMonthsElapsed(base, refIso);
  return {
    listoExamen: elapsed !== null && elapsed >= requiredMonths,
    examRequiredMonths: requiredMonths
  };
}

function parseMonthLabelKey(label) {
  const s = normStr(label);
  if (!s) return null;
  const m = s.match(/^([a-z]{3,})\s+(\d{4})$/);
  if (!m) return null;
  const prefix = m[1].slice(0, 3);
  const idx = MONTHS_ES_SHORT.indexOf(prefix);
  if (idx < 0) return null;
  return Number(m[2]) * 12 + idx;
}

export function computeCuotaAlertLevel(cuotaEstado, proximoCobro, refIso) {
  const est = normStr(cuotaEstado);
  if (est === 'bonificado' || est === 'esente' || est === 'inactivo' || est === 'inattivo' || est === 'baja') {
    return '';
  }
  if (est === 'vencida' || est === 'scaduta') return 'vencida';
  if (est === 'este mes' || est === 'pendiente') return 'mes';
  if (est === 'proximo mes') return 'proxima';

  const ref = parseFlexibleDate(refIso);
  const dueKey = parseMonthLabelKey(proximoCobro);
  if (ref && dueKey !== null) {
    const curKey = ref.year * 12 + (ref.month - 1);
    if (dueKey < curKey) return 'vencida';
    if (dueKey === curKey) return 'mes';
    if (dueKey === curKey + 1) return 'proxima';
  }
  return '';
}

export function buildBirthdaysMonth(students, refIso) {
  const ref = parseFlexibleDate(refIso);
  if (!ref) return [];
  const list = [];
  for (const s of students || []) {
    const stLow = normStr(s.stato);
    if (stLow === 'baja' || stLow === 'inactivo' || stLow === 'inattivo') continue;
    const dob = parseFlexibleDate(s.fecha_nacimiento ?? s.dataDiNascita);
    if (!dob || dob.month !== ref.month) continue;
    list.push({
      id: s.id,
      nome: s.cognome_nome || s.cognomeNome || '',
      day: dob.day,
      month: dob.month,
      eta: ref.year - dob.year,
      sede: s.sede || '',
      cellulare: s.cellulare || '',
      isToday: dob.day === ref.day
    });
  }
  return list.sort((a, b) => a.day - b.day || String(a.nome).localeCompare(String(b.nome)));
}
