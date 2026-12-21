function escBelt(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const COLORS = {
  white: '#F8FAFC',
  yellow: '#FACC15',
  green: '#16A34A',
  blue: '#1D4ED8',
  red: '#ED3237',
  black: '#080808',
  gold: '#F59E0B'
};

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

const ROMAN_MAP = { i: 1, ii: 2, iii: 3, iv: 4, v: 5, vi: 6, vii: 7, viii: 8, ix: 9 };
const MONTHS_ES_SHORT = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

function normBeltText(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[,.;:]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function getBeltLadder(isAsd = false, serverLadder = null) {
  if (Array.isArray(serverLadder) && serverLadder.length >= 10) return serverLadder;
  return isAsd ? BELT_LADDER_IT : BELT_LADDER_ES;
}

export function getBeltIndex(beltText) {
  const s = normBeltText(beltText);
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

export function normalizeBeltForScale(beltText, isAsd = false, serverLadder = null) {
  const cleaned = String(beltText || '').trim();
  const ladder = getBeltLadder(isAsd, serverLadder);
  if (!cleaned) return ladder[0];
  const idx = getBeltIndex(cleaned);
  if (idx >= 0 && idx < ladder.length) return ladder[idx];
  return cleaned.replace(/\bKup\b/g, 'Gup').replace(/\bkup\b/g, 'gup');
}

export function isWhiteBelt(beltText) {
  return getBeltIndex(beltText) === 0;
}

export function isDanBelt(beltText) {
  return getBeltIndex(beltText) >= 10;
}

export function getNextBelt(beltText, steps = 1, isAsd = false, serverLadder = null) {
  const ladder = getBeltLadder(isAsd, serverLadder);
  const idx = getBeltIndex(beltText);
  if (idx < 0) return ladder[0];
  const nextIdx = Math.min(ladder.length - 1, Math.max(0, idx + Number(steps || 1)));
  return ladder[nextIdx];
}

export function daysInMonth(year, month1Based) {
  return new Date(Date.UTC(year, month1Based, 0)).getUTCDate();
}

export function todayLocalIso() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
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
  if (day > daysInMonth(year, month)) return null;

  const mm = String(month).padStart(2, '0');
  const dd = String(day).padStart(2, '0');
  return { year, month, day, iso: `${year}-${mm}-${dd}`, display: `${dd}/${mm}/${year}` };
}

export function formatDateIso(raw) {
  const p = parseFlexibleDate(raw);
  return p ? p.iso : '';
}

export function formatDateDisplay(raw) {
  const p = parseFlexibleDate(raw);
  return p ? p.display : String(raw || '').trim();
}

export function computeAge(dobRaw, refIso = todayLocalIso()) {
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

export function parseBoolFlag(val) {
  if (val === true || val === 1) return true;
  if (val === false || val === 0 || val === null || val === undefined) return false;
  const s = normBeltText(val);
  return s === 'si' || s === 'yes' || s === 'true' || s === '1';
}

export function isMinorFlag(esMenorVal, dobRaw = '', refIso = todayLocalIso()) {
  const age = computeAge(dobRaw, refIso);
  if (age !== null) return age < 18;
  if (typeof esMenorVal === 'boolean') return esMenorVal;
  const s = normBeltText(esMenorVal);
  if (s === 'si' || s === 'yes' || s === 'true' || s === '1' || s === 'menor') return true;
  if (s === 'no' || s === 'false' || s === '0' || s === 'mayor') return false;
  return null;
}

export function computeMonthsElapsed(fromRaw, toRaw = todayLocalIso()) {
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

export function computeExamReadiness(student, refIso = todayLocalIso()) {
  const idx = getBeltIndex(student?.grado);
  if (idx < 0 || idx >= 10) {
    return { listoExamen: false, examRequiredMonths: null };
  }
  const hasMencion = parseBoolFlag(student?.mencionEspecial);
  const requiredMonths = idx <= 5 ? 2 : hasMencion ? 2 : 4;
  const baseRaw = idx === 0 ? student?.fechaIngreso : student?.fechaUltimaGraduacion;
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
  const s = normBeltText(label);
  if (!s) return null;
  const m = s.match(/^([a-z]{3,})\s+(\d{4})$/);
  if (!m) return null;
  const idx = MONTHS_ES_SHORT.indexOf(m[1].slice(0, 3));
  if (idx < 0) return null;
  return Number(m[2]) * 12 + idx;
}

export function getCuotaAlertLevel(student, refIso = todayLocalIso()) {
  if (student?.cuotaAlertLevel === 'vencida' || student?.cuotaAlertLevel === 'mes' || student?.cuotaAlertLevel === 'proxima') {
    return student.cuotaAlertLevel;
  }
  const est = normBeltText(student?.cuotaEstado || student?.statoQuota);
  if (est === 'bonificado' || est === 'esente' || est === 'inactivo' || est === 'inattivo' || est === 'baja' || est === 'sospeso') {
    return '';
  }
  if (est === 'vencida' || est === 'scaduta') return 'vencida';
  if (est === 'este mes' || est === 'pendiente') return 'mes';
  if (est === 'proximo mes') return 'proxima';

  const ref = parseFlexibleDate(refIso);
  const dueKey = parseMonthLabelKey(student?.cuotaProximoCobro || student?.proximoCobro);
  if (ref && dueKey !== null) {
    const curKey = ref.year * 12 + (ref.month - 1);
    if (dueKey < curKey) return 'vencida';
    if (dueKey === curKey) return 'mes';
    if (dueKey === curKey + 1) return 'proxima';
  }
  return '';
}

export function buildBirthdaysMonth(students, refIso = todayLocalIso()) {
  const ref = parseFlexibleDate(refIso);
  if (!ref) return [];
  const list = [];
  for (const s of students || []) {
    const stLow = normBeltText(s?.stato);
    if (stLow === 'baja' || stLow === 'inactivo' || stLow === 'inattivo') continue;
    const dob = parseFlexibleDate(s?.dataDiNascitaIso || s?.dataDiNascita);
    if (!dob || dob.month !== ref.month) continue;
    list.push({
      id: s.id,
      nome: s.cognomeNome || s.nome || '',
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

export function resolveBeltColors(beltText) {
  const s = String(beltText || '').toLowerCase();

  // Primero Dan y grados combinados (bipartitos) para evitar colisión por palabras sueltas
  if (s.includes('dan')) {
    return { base: COLORS.black, tip: COLORS.gold, isDan: true };
  }
  if (/\b1\s*[°ºo]?\s*(?:gup|kup)\b/.test(s) || ((s.includes('ross') || s.includes('roj')) && s.includes('ner'))) {
    return { base: COLORS.red, tip: COLORS.black, isDan: false };
  }
  if (/\b3\s*[°ºo]?\s*(?:gup|kup)\b/.test(s) || ((s.includes('blu') || s.includes('azul')) && (s.includes('ross') || s.includes('roj')))) {
    return { base: COLORS.blue, tip: COLORS.red, isDan: false };
  }
  if (/\b5\s*[°ºo]?\s*(?:gup|kup)\b/.test(s) || (s.includes('verd') && (s.includes('blu') || s.includes('azul')))) {
    return { base: COLORS.green, tip: COLORS.blue, isDan: false };
  }
  if (/\b7\s*[°ºo]?\s*(?:gup|kup)\b/.test(s) || ((s.includes('giall') || s.includes('amarill')) && s.includes('verd'))) {
    return { base: COLORS.yellow, tip: COLORS.green, isDan: false };
  }
  if (/\b9\s*[°ºo]?\s*(?:gup|kup)\b/.test(s) || ((s.includes('bianc') || s.includes('blanc')) && (s.includes('giall') || s.includes('amarill')))) {
    return { base: COLORS.white, tip: COLORS.yellow, isDan: false };
  }

  // Luego grados sólidos
  if (s.includes('nera') || s.includes('negr')) {
    return { base: COLORS.black, tip: COLORS.gold, isDan: true };
  }
  if (/\b2\s*[°ºo]?\s*(?:gup|kup)\b/.test(s) || s.includes('rossa') || s.includes('roja') || s.includes('rojo')) {
    return { base: COLORS.red, tip: null, isDan: false };
  }
  if (/\b4\s*[°ºo]?\s*(?:gup|kup)\b/.test(s) || s.includes('blu') || s.includes('azul')) {
    return { base: COLORS.blue, tip: null, isDan: false };
  }
  if (/\b6\s*[°ºo]?\s*(?:gup|kup)\b/.test(s) || s.includes('verde')) {
    return { base: COLORS.green, tip: null, isDan: false };
  }
  if (/\b8\s*[°ºo]?\s*(?:gup|kup)\b/.test(s) || s.includes('gialla') || s.includes('amarill')) {
    return { base: COLORS.yellow, tip: null, isDan: false };
  }
  return { base: COLORS.white, tip: null, isDan: false };
}

export function renderBeltBadge(beltText) {
  const label = String(beltText || '—').trim() || '—';
  const { base, tip, isDan } = resolveBeltColors(label);
  const bgStyle = tip
    ? `background: linear-gradient(90deg, ${base} 0%, ${base} 70%, ${tip} 70%, ${tip} 100%);`
    : `background: ${base};`;
  const pillClass = isDan ? 'belt-pill is-dan' : 'belt-pill';

  return `<span class="${pillClass}"><span class="belt-swatch" style="${bgStyle}" aria-hidden="true"></span><span>${escBelt(label)}</span></span>`;
}
