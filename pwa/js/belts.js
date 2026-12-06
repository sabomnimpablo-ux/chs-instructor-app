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

export function resolveBeltColors(beltText) {
  const s = String(beltText || '').toLowerCase();

  // Primero Dan y grados combinados (bipartitos) para evitar colisión por palabras sueltas
  if (s.includes('dan')) {
    return { base: COLORS.black, tip: COLORS.gold, isDan: true };
  }
  if (s.includes('1° kup') || ((s.includes('ross') || s.includes('roj')) && s.includes('ner'))) {
    return { base: COLORS.red, tip: COLORS.black, isDan: false };
  }
  if (s.includes('3° kup') || ((s.includes('blu') || s.includes('azul')) && (s.includes('ross') || s.includes('roj')))) {
    return { base: COLORS.blue, tip: COLORS.red, isDan: false };
  }
  if (s.includes('5° kup') || (s.includes('verd') && (s.includes('blu') || s.includes('azul')))) {
    return { base: COLORS.green, tip: COLORS.blue, isDan: false };
  }
  if (s.includes('7° kup') || ((s.includes('giall') || s.includes('amarill')) && s.includes('verd'))) {
    return { base: COLORS.yellow, tip: COLORS.green, isDan: false };
  }
  if (s.includes('9° kup') || ((s.includes('bianc') || s.includes('blanc')) && (s.includes('giall') || s.includes('amarill')))) {
    return { base: COLORS.white, tip: COLORS.yellow, isDan: false };
  }

  // Luego grados sólidos
  if (s.includes('nera') || s.includes('negr')) {
    return { base: COLORS.black, tip: COLORS.gold, isDan: true };
  }
  if (s.includes('2° kup') || s.includes('rossa') || s.includes('roja')) {
    return { base: COLORS.red, tip: null, isDan: false };
  }
  if (s.includes('4° kup') || s.includes('blu') || s.includes('azul')) {
    return { base: COLORS.blue, tip: null, isDan: false };
  }
  if (s.includes('6° kup') || s.includes('verde')) {
    return { base: COLORS.green, tip: null, isDan: false };
  }
  if (s.includes('8° kup') || s.includes('gialla') || s.includes('amarill')) {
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
