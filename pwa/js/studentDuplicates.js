import { getProfile } from './profile.js';

const DISMISSED_PREFIX = 'chs_dismissed_dup_pairs:';

function clean(v) {
  return String(v || '').trim();
}

export function normalizeText(str) {
  return clean(str)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeDni(str) {
  return clean(str).toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function normalizePhone(str) {
  const digits = clean(str).replace(/\D/g, '');
  if (digits.length < 7) return '';
  return digits.length > 8 ? digits.slice(-8) : digits;
}

function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  if (Math.abs(a.length - b.length) > 3) return 99;
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let curr = [i];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= b.length; j++) prev[j] = curr[j];
  }
  return prev[b.length];
}

function buildNameKeys(fullName) {
  const norm = normalizeText(fullName);
  if (!norm) return [];
  const tokens = norm.split(' ').filter(Boolean);
  const keys = [norm];
  if (tokens.length >= 2) {
    keys.push([...tokens].reverse().join(' '));
    keys.push([...tokens].sort().join(' '));
  }
  return Array.from(new Set(keys));
}

function compareNames(nameA, nameB) {
  const normA = normalizeText(nameA);
  const normB = normalizeText(nameB);
  if (!normA || !normB) return null;

  const keysA = buildNameKeys(nameA);
  const keysB = buildNameKeys(nameB);
  if (keysA.some((k) => keysB.includes(k))) {
    return { reason: 'Nombre idéntico', score: 95 };
  }

  const tokensA = normA.split(' ').filter((t) => t.length >= 2);
  const tokensB = normB.split(' ').filter((t) => t.length >= 2);

  // Coincidencia con 1-2 letras de diferencia (ej. tilde/error de tipeo)
  if (normA.length >= 5 && normB.length >= 5) {
    for (const ka of keysA) {
      for (const kb of keysB) {
        const dist = levenshtein(ka, kb);
        if (dist > 0 && dist <= 2) {
          return { reason: 'Nombre parecido', score: 82 };
        }
      }
    }
  }

  // Todos los tokens de un nombre incluidos en el otro (ej. "Juan Carlos" vs "Juan Carlos Pérez")
  if (tokensA.length >= 2 && tokensB.length >= 2) {
    const [shorter, longer] = tokensA.length <= tokensB.length ? [tokensA, tokensB] : [tokensB, tokensA];
    const allIncluded = shorter.every((t) => longer.some((lt) => lt === t || (t.length >= 4 && lt.length >= 4 && levenshtein(t, lt) <= 1)));
    if (allIncluded) {
      return { reason: 'Nombre parecido', score: 80 };
    }
  }

  return null;
}

export function matchStudentPair(a, b) {
  const reasons = [];
  let score = 0;

  const dniA = normalizeDni(a?.dni || a?.codiceFiscale);
  const dniB = normalizeDni(b?.dni || b?.codiceFiscale);
  if (dniA && dniB && dniA.length >= 6 && dniA === dniB) {
    reasons.push('Mismo DNI / CF');
    score = Math.max(score, 100);
  }

  const nameMatch = compareNames(a?.cognomeNome || a?.cognome_nome || '', b?.cognomeNome || b?.cognome_nome || '');
  if (nameMatch) {
    reasons.push(nameMatch.reason);
    score = Math.max(score, nameMatch.score);
  }

  const phonesA = [normalizePhone(a?.cellulare), normalizePhone(a?.tutorTelefono), normalizePhone(a?.contattoEmergenza)].filter(Boolean);
  const phonesB = [normalizePhone(b?.cellulare), normalizePhone(b?.tutorTelefono), normalizePhone(b?.contattoEmergenza)].filter(Boolean);
  if (phonesA.length && phonesB.length && phonesA.some((p) => phonesB.includes(p))) {
    reasons.push('Mismo teléfono (posible familiar)');
    score = Math.max(score, 70);
  }

  return reasons.length ? { reasons, score } : null;
}

export function findSimilarStudents(candidate, students = [], excludeId = '') {
  const results = [];
  for (const s of students) {
    if (!s || (excludeId && s.id === excludeId)) continue;
    const match = matchStudentPair(candidate, s);
    if (match) results.push({ student: s, ...match });
  }
  return results.sort((x, y) => y.score - x.score);
}

function pairKey(idA, idB) {
  return [String(idA || ''), String(idB || '')].sort().join('|');
}

function getStorageKey() {
  const prof = getProfile();
  return `${DISMISSED_PREFIX}${prof?.userId || prof?.tenantId || 'default'}`;
}

export function getDismissedDupPairs() {
  try {
    const raw = localStorage.getItem(getStorageKey());
    const arr = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(arr) ? arr : []);
  } catch {
    return new Set();
  }
}

export function dismissDupPair(idA, idB) {
  const set = getDismissedDupPairs();
  set.add(pairKey(idA, idB));
  try {
    localStorage.setItem(getStorageKey(), JSON.stringify(Array.from(set)));
  } catch {
    // ignore storage quota
  }
  return set;
}

function historyPriority(s) {
  let pts = 0;
  const qStatus = s.cuotaEstado || s.statoQuota;
  if (qStatus && qStatus !== 'Pendiente') pts += 4;
  if (s.cuotaPagadoHasta || s.pagadoHasta) pts += 3;
  if (s.bonificado === 'Sí') pts += 2;
  if (s.aptoMedico === 'OK' || s.certOk) pts += 1;
  if (s.grado && !/10°\s*(?:gup|kup)|blanco|bianca/i.test(s.grado)) pts += 2;
  return pts;
}

export function detectDuplicatePairs(students = [], dismissedSet = getDismissedDupPairs()) {
  const list = Array.isArray(students) ? students : [];
  const pairs = [];
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      const a = list[i];
      const b = list[j];
      const key = pairKey(a.id, b.id);
      if (dismissedSet.has(key)) continue;
      const match = matchStudentPair(a, b);
      if (!match) continue;
      const scoreA = historyPriority(a);
      const scoreB = historyPriority(b);
      const keep = scoreA >= scoreB ? a : b;
      const incoming = keep === a ? b : a;
      pairs.push({ keep, incoming, pairKey: key, ...match });
    }
  }
  return pairs.sort((x, y) => y.score - x.score);
}

export function mergeStudentObjects(keep, source) {
  const pick = (srcVal, keepVal) => (clean(srcVal) ? clean(srcVal) : clean(keepVal));
  const keepWords = clean(keep.cognomeNome).split(/\s+/).filter(Boolean);
  const srcWords = clean(source.cognomeNome).split(/\s+/).filter(Boolean);
  const finalName = srcWords.length > keepWords.length ? clean(source.cognomeNome) : clean(keep.cognomeNome);
  const parts = finalName.split(/\s+/).filter(Boolean);
  const keepNote = clean(keep.noteFamiglia);
  const srcNote = clean(source.noteFamiglia);
  const finalNote =
    keepNote && srcNote && !keepNote.toLowerCase().includes(srcNote.toLowerCase())
      ? `${keepNote} · ${srcNote}`
      : keepNote || srcNote;

  return {
    ...keep,
    cognomeNome: finalName,
    nomeBreve: parts.length >= 2 ? parts[parts.length - 1] : parts[0] || keep.nomeBreve,
    dataDiNascita: pick(source.dataDiNascita, keep.dataDiNascita),
    eta: source.eta !== undefined && source.eta !== '' ? source.eta : keep.eta,
    dni: pick(source.dni, keep.dni),
    codiceFiscale: pick(source.codiceFiscale, keep.codiceFiscale),
    cellulare: pick(source.cellulare, keep.cellulare),
    email: pick(source.email, keep.email),
    direccion: pick(source.direccion, keep.direccion),
    indirizzo: pick(source.indirizzo, keep.indirizzo),
    esMenor: pick(source.esMenor, keep.esMenor) || 'No',
    tutor: pick(source.tutor, keep.tutor),
    tutorTelefono: pick(source.tutorTelefono, keep.tutorTelefono),
    retiroAutorizados: pick(source.retiroAutorizados, keep.retiroAutorizados),
    contactoEmergencia: pick(source.contactoEmergencia, keep.contactoEmergencia),
    contattoEmergenza: pick(source.contattoEmergenza, keep.contattoEmergenza),
    obraSocial: pick(source.obraSocial, keep.obraSocial),
    saluteNoteMediche: pick(source.saluteNoteMediche, keep.saluteNoteMediche),
    autorizaImagen: pick(source.autorizaImagen, keep.autorizaImagen),
    rgpdAceptado: pick(source.rgpdAceptado, keep.rgpdAceptado),
    noteFamiglia: finalNote,
    modalitaPagamento: pick(keep.modalitaPagamento, source.modalitaPagamento),
    certificatoMedico: pick(keep.certificatoMedico, source.certificatoMedico),
    tesseramentoUisp: pick(keep.tesseramentoUisp, source.tesseramentoUisp),
    statoQuota: pick(keep.statoQuota, source.statoQuota),
    passaportoSportivo: pick(keep.passaportoSportivo, source.passaportoSportivo),
    mencionEspecial: Boolean(keep.mencionEspecial || source.mencionEspecial),
    dobleGraduacion: Boolean(keep.dobleGraduacion || source.dobleGraduacion)
  };
}
