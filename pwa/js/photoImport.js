import { callApi, isOfflineEffective } from './api.js';
import { BELT_LADDER_ES } from './belts.js';
import { normalizeBeltPreview, normalizeDateValue } from './spreadsheetParser.js';

export const ITFU_BELT_OPTIONS = BELT_LADDER_ES;

const IMAGE_EXT_RE = /\.(jpe?g|png|webp|gif|bmp|avif|heic|heif)$/i;

function loadImageViaObjectUrl(file) {
  return new Promise((resolve, reject) => {
    if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
      reject(new Error('NO_OBJECT_URL'));
      return;
    }
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      resolve({
        source: img,
        width: img.naturalWidth || img.width || 1,
        height: img.naturalHeight || img.height || 1,
        cleanup: () => URL.revokeObjectURL(url)
      });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('OBJECT_URL_ERROR'));
    };
    img.src = url;
  });
}

function loadImageViaFileReader(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        resolve({
          source: img,
          width: img.naturalWidth || img.width || 1,
          height: img.naturalHeight || img.height || 1,
          cleanup: () => {}
        });
      };
      img.onerror = () => reject(new Error(`No se pudo abrir la imagen ${file?.name || ''}. Probá sacar la foto directo con la cámara o elegir JPG/PNG.`));
      img.src = String(reader.result || '');
    };
    reader.onerror = () => reject(new Error('No se pudo leer el archivo de imagen.'));
    reader.readAsDataURL(file);
  });
}

async function decodeImageSource(file) {
  if (typeof createImageBitmap === 'function') {
    try {
      const bmp = await createImageBitmap(file);
      return {
        source: bmp,
        width: bmp.width || 1,
        height: bmp.height || 1,
        cleanup: () => {
          try { bmp.close(); } catch (_) {}
        }
      };
    } catch (_) {}
  }

  try {
    return await loadImageViaObjectUrl(file);
  } catch (_) {}

  return loadImageViaFileReader(file);
}

export async function compressImageFile(file, { maxDim = 1400, quality = 0.78, maxBase64Len = 1200000 } = {}) {
  if (!file) throw new Error('Seleccioná una foto primero.');
  const hasMime = Boolean(file.type && String(file.type).trim());
  if (hasMime && !/^image\//i.test(file.type)) {
    throw new Error(`El archivo "${file.name || ''}" no es una imagen.`);
  }
  if (!hasMime && file.name && !IMAGE_EXT_RE.test(file.name)) {
    throw new Error(`El archivo "${file.name}" no es una imagen válida.`);
  }

  const decoded = await decodeImageSource(file);
  const renderScaled = (limitDim, q) => {
    const scale = Math.min(1, limitDim / Math.max(decoded.width, decoded.height));
    const targetW = Math.max(1, Math.round(decoded.width * scale));
    const targetH = Math.max(1, Math.round(decoded.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx2d = canvas.getContext('2d');
    if (!ctx2d) throw new Error('El navegador no pudo preparar la foto.');
    ctx2d.fillStyle = '#FFFFFF';
    ctx2d.fillRect(0, 0, targetW, targetH);
    ctx2d.drawImage(decoded.source, 0, 0, targetW, targetH);
    const dataUrl = canvas.toDataURL('image/jpeg', q);
    canvas.width = 0;
    canvas.height = 0;
    const base64 = dataUrl.replace(/^data:image\/jpeg;base64,/, '');
    return { dataUrl, base64 };
  };

  try {
    let out = renderScaled(maxDim, quality);
    if (out.base64.length > maxBase64Len) {
      out = renderScaled(Math.min(maxDim, 1024), 0.68);
    }
    if (out.base64.length > 1900000) {
      out = renderScaled(800, 0.6);
    }
    const sizeBytes = Math.round((out.base64.length * 3) / 4);

    return {
      id: 'img-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6),
      name: file.name || 'foto.jpg',
      mimeType: 'image/jpeg',
      data: out.base64,
      dataUrl: out.dataUrl,
      sizeBytes
    };
  } finally {
    decoded.cleanup();
  }
}

function splitNamePair(rawName) {
  const clean = String(rawName || '').replace(/\s+/g, ' ').trim();
  if (!clean) return { apellido: '', nombre: '' };
  if (clean.includes(',')) {
    const [ap, nom] = clean.split(',').map((p) => p.trim());
    return { apellido: ap || '', nombre: nom || '' };
  }
  const parts = clean.split(' ').filter(Boolean);
  if (parts.length === 1) return { apellido: '', nombre: parts[0] };
  if (parts.length === 2) return { apellido: parts[0], nombre: parts[1] };
  return { apellido: parts[0], nombre: parts.slice(1).join(' ') };
}

export function parseSpokenStudentsLocal(rawText, { defaultSede = '', defaultTurno = '' } = {}) {
  const txt = String(rawText || '').trim();
  if (!txt) {
    return { docType: 'voice', rows: [], advertencias: ['Escribí o dictá al menos un alumno.'], engine: 'local' };
  }

  const normalizedSeparators = txt
    .replace(/\b(?:siguiente\s+alumno|pr[oó]ximo\s+alumno|otro\s+alumno|siguiente|pr[oó]ximo)\b/gi, '\n')
    .replace(/[;\r]+/g, '\n')
    .replace(/\.\s+(?=[A-ZÁÉÍÓÚÑa-záéíóúñ])/g, '\n');

  const chunks = normalizedSeparators
    .split('\n')
    .map((s) => s.trim())
    .filter((s) => s.length >= 2);

  const rows = [];
  for (const chunk of chunks) {
    let work = chunk;
    const dudosos = [];

    let dni = '';
    const dniMatch = work.match(/\b(?:dni|doc(?:umento)?|nie|nif)\s*:?\s*([0-9.\-A-Za-z]{6,12})\b/i);
    if (dniMatch) {
      dni = dniMatch[1].replace(/\./g, '').trim();
      work = work.replace(dniMatch[0], ' ');
    }

    let dataDiNascita = '';
    const dobMatch = work.match(/\b(\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4})\b/);
    if (dobMatch) {
      dataDiNascita = normalizeDateValue(dobMatch[1]);
      work = work.replace(dobMatch[0], ' ');
    }

    let cellulare = '';
    const telPrefMatch = work.match(/\b(?:tel[eé]fono|telefono|tel|cel(?:ular)?|whatsapp|wsp|wp|m[oó]vil)\s*:?\s*(\+?[0-9][0-9\s\-]{5,16}[0-9])\b/i);
    if (telPrefMatch) {
      cellulare = telPrefMatch[1].replace(/\s+/g, '').trim();
      work = work.replace(telPrefMatch[0], ' ');
    } else {
      const barePhone = work.match(/(\+?\d[\d\s\-]{6,15}\d)/);
      if (barePhone) {
        const digits = barePhone[1].replace(/\D/g, '');
        if (digits.length >= 7) {
          cellulare = barePhone[1].replace(/\s+/g, '').trim();
          work = work.replace(barePhone[0], ' ');
        }
      }
    }

    let grado = '10° Gup (Blanco)';
    const beltRegex = /\b(?:(?:10|[1-9])\s*[°oº]?\s*(?:kup|gup|dan)|(?:cintur[oó]n|cintura|grado)\s+[a-záéíóúñ]+(?:\s+punta\s+[a-záéíóúñ]+)?|(?:blanco|amarillo|verde|azul|rojo|negro|bianca|gialla|blu|rossa|nera)(?:\s+punta\s+(?:amarill[ao]|verde|azul|roj[ao]|negr[ao]|gialla|blu|rossa|nera))?)\b/i;
    const beltMatch = work.match(beltRegex);
    if (beltMatch) {
      grado = normalizeBeltPreview(beltMatch[0]);
      work = work.replace(beltMatch[0], ' ');
    }

    let turno = defaultTurno || '';
    const turnoMatch = work.match(/\b(?:turno|clase|horario|grupo)\s+([a-záéíóúñ0-9\s]{2,24}?)(?=,|\s+(?:tel|dni|cintur|grado|\d)|$)/i);
    if (turnoMatch) {
      turno = turnoMatch[1].trim();
      work = work.replace(turnoMatch[0], ' ');
    } else if (/\binfantil(?:es)?\b/i.test(work)) {
      turno = 'Infantil';
      work = work.replace(/\b(?:turno\s+)?infantil(?:es)?\b/i, ' ');
    } else if (/\badultos?\b/i.test(work)) {
      turno = 'Adultos';
      work = work.replace(/\b(?:turno\s+)?adultos?\b/i, ' ');
    } else if (/\bjuvenil(?:es)?\b/i.test(work)) {
      turno = 'Juveniles';
      work = work.replace(/\b(?:turno\s+)?juvenil(?:es)?\b/i, ' ');
    }

    const cleanedName = work
      .replace(/\b(?:cintur[oó]n|cintura|grado|alumno|alumna|agregar|cargar|nuevo|nueva)\b/gi, ' ')
      .replace(/[,:\-]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    if (!cleanedName) continue;
    const { apellido, nombre } = splitNamePair(cleanedName);
    if (!apellido) dudosos.push('apellido');

    rows.push({
      apellido,
      nombre,
      cognomeNome: [apellido, nombre].filter(Boolean).join(' '),
      grado,
      cellulare,
      dni,
      dataDiNascita,
      sede: defaultSede || '',
      turno,
      tutor: '',
      tutorTelefono: '',
      email: '',
      noteFamiglia: '',
      dudosos
    });
  }

  return {
    docType: 'voice',
    rows,
    advertencias: ['Interpretación rápida local: revisá cada campo antes de continuar.'],
    engine: 'local'
  };
}

export async function extractStudentsFromPhotos(images, { docType = 'auto' } = {}) {
  const list = Array.isArray(images) ? images : [];
  if (!list.length) throw new Error('Seleccioná al menos una foto.');
  const res = await callApi(
    'PWA_AI_EXTRACT_STUDENTS',
    {
      mode: docType,
      images: list.map((im) => ({ mimeType: im.mimeType, data: im.data }))
    },
    { timeoutMs: 45000 }
  );
  return res?.data || { docType, rows: [], advertencias: [] };
}

export async function extractStudentsFromVoice(text, { defaultSede = '', defaultTurno = '' } = {}) {
  const clean = String(text || '').trim();
  if (!clean) throw new Error('Dictá o escribí los alumnos primero.');

  if (!isOfflineEffective()) {
    try {
      const res = await callApi(
        'PWA_AI_EXTRACT_STUDENTS',
        { mode: 'voice', text: clean },
        { timeoutMs: 25000 }
      );
      if (res?.data && Array.isArray(res.data.rows) && res.data.rows.length > 0) {
        return res.data;
      }
    } catch (err) {
      if (err?.errorCode === 'RATE_LIMITED') {
        const localFallback = parseSpokenStudentsLocal(clean, { defaultSede, defaultTurno });
        localFallback.advertencias.unshift(err.message);
        return localFallback;
      }
      // Para UNKNOWN_ACTION (gas_bot), AI_UNAVAILABLE o error de red, usar parser local
    }
  }

  return parseSpokenStudentsLocal(clean, { defaultSede, defaultTurno });
}

export function aiRowsToWorkbook(rows) {
  const headers = [
    'Apellido',
    'Nombre',
    'Grado',
    'Teléfono',
    'DNI',
    'Fecha de nacimiento',
    'Sede',
    'Turno',
    'Tutor',
    'Teléfono Tutor',
    'Correo electrónico',
    'Notas'
  ];

  const matrix = [headers];
  for (const r of Array.isArray(rows) ? rows : []) {
    const ap = String(r?.apellido || '').trim();
    const nom = String(r?.nombre || '').trim();
    const fallbackName = String(r?.cognomeNome || '').trim();
    if (!ap && !nom && !fallbackName) continue;

    let finalAp = ap;
    let finalNom = nom;
    if (!finalAp && !finalNom && fallbackName) {
      const split = splitNamePair(fallbackName);
      finalAp = split.apellido;
      finalNom = split.nombre;
    }

    matrix.push([
      finalAp,
      finalNom,
      String(r?.grado || '10° Gup (Blanco)').trim(),
      String(r?.cellulare || '').trim(),
      String(r?.dni || '').trim(),
      String(r?.dataDiNascita || '').trim(),
      String(r?.sede || '').trim(),
      String(r?.turno || '').trim(),
      String(r?.tutor || '').trim(),
      String(r?.tutorTelefono || '').trim(),
      String(r?.email || '').trim(),
      String(r?.noteFamiglia || '').trim()
    ]);
  }

  return {
    sheets: [{ name: 'Importación IA', rows: matrix }],
    activeSheetIndex: 0
  };
}
