/**
 * Parser puro de planillas (.xlsx, .csv, .tsv y texto pegado desde Excel/Sheets)
 * Sin dependencias externas ni CDN: 100% compatible offline en PWA CHS Instructor.
 */

export const IMPORT_FIELDS = [
  { key: '', label: '— Ignorar columna —' },
  { key: 'cognomeNome', label: 'Apellido y Nombre (completo)' },
  { key: 'apellido', label: 'Apellido' },
  { key: 'nombre', label: 'Nombre' },
  { key: 'grado', label: 'Grado / Cinturón' },
  { key: 'cellulare', label: 'Teléfono / WhatsApp' },
  { key: 'dni', label: 'DNI / Documento' },
  { key: 'dataDiNascita', label: 'Fecha de nacimiento' },
  { key: 'sede', label: 'Sede / Dojang' },
  { key: 'turno', label: 'Turno / Clase' },
  { key: 'cuotaMonto', label: 'Cuota / Arancel' },
  { key: 'tutor', label: 'Tutor / Responsable' },
  { key: 'tutorTelefono', label: 'Teléfono Tutor' },
  { key: 'email', label: 'Correo electrónico' },
  { key: 'obraSocial', label: 'Obra Social / Cobertura' },
  { key: 'direccion', label: 'Dirección / Domicilio' },
  { key: 'saluteNoteMediche', label: 'Salud / Notas médicas' },
  { key: 'contactoEmergencia', label: 'Contacto emergencia' },
  { key: 'stato', label: 'Estado (Activo / Inactivo)' },
  { key: 'noteFamiglia', label: 'Notas / Observaciones' }
];

const HEADER_RULES = [
  { key: 'cognomeNome', exact: ['nombre completo', 'apellido y nombre', 'nombre y apellido', 'apellidos y nombres', 'alumno', 'alumnos', 'allievo', 'estudiante', 'cognome e nome', 'nome e cognome', 'full name', 'nombre_completo'], contains: ['apellido y nombre', 'nombre y apellido', 'nombre completo', 'cognome e nome'] },
  { key: 'apellido', exact: ['apellido', 'apellidos', 'cognome', 'last name', 'surname'], contains: ['apellido', 'cognome'] },
  { key: 'nombre', exact: ['nombre', 'nombres', 'nome', 'first name'], contains: ['nombre', 'nome'] },
  { key: 'grado', exact: ['grado', 'cinturon', 'cinturón', 'cinto', 'faja', 'cintura', 'gup', 'kup', 'dan', 'graduacion', 'graduación', 'categoria', 'belt'], contains: ['cintur', 'graduac', 'grado', 'belt', 'gup', 'kup'] },
  { key: 'tutorTelefono', exact: ['tel tutor', 'telefono tutor', 'celular tutor', 'whatsapp tutor'], contains: ['tel tutor', 'telefono tutor', 'celular tutor', 'whatsapp tutor'] },
  { key: 'cellulare', exact: ['telefono', 'teléfono', 'tel', 'celular', 'cel', 'whatsapp', 'wsp', 'wp', 'movil', 'móvil', 'cellulare', 'phone'], contains: ['whatsapp', 'celular', 'telefono', 'teléfono', 'movil', 'móvil', 'phone'] },
  { key: 'dni', exact: ['dni', 'documento', 'nro documento', 'doc', 'cedula', 'cédula', 'nie', 'nif', 'pasaporte', 'id', 'codice fiscale'], contains: ['dni', 'documento', 'cedula', 'cédula', 'nif', 'nie'] },
  { key: 'dataDiNascita', exact: ['fecha nacimiento', 'fecha de nacimiento', 'nacimiento', 'f nac', 'fnac', 'dob', 'data di nascita', 'cumpleanos', 'cumpleaños'], contains: ['nacimiento', 'nascita', 'f. nac', 'f nac', 'cumple'] },
  { key: 'sede', exact: ['sede', 'dojang', 'gimnasio', 'sucursal', 'club', 'filial', 'lugar'], contains: ['sede', 'dojang', 'sucursal', 'gimnasio'] },
  { key: 'turno', exact: ['turno', 'clase', 'horario', 'grupo', 'turnos', 'dias y horario', 'comision'], contains: ['turno', 'clase', 'horario', 'grupo'] },
  { key: 'cuotaMonto', exact: ['cuota', 'arancel', 'mensualidad', 'importe', 'valor cuota', 'abono', 'precio', 'quota'], contains: ['cuota', 'arancel', 'mensualidad', 'importe'] },
  { key: 'tutor', exact: ['tutor', 'padre', 'madre', 'responsable', 'padre madre tutor', 'genitore', 'acudiente', 'apoderado'], contains: ['tutor', 'responsable', 'genitore', 'acudiente'] },
  { key: 'email', exact: ['email', 'e-mail', 'correo', 'correo electronico', 'mail'], contains: ['email', 'correo', 'mail'] },
  { key: 'obraSocial', exact: ['obra social', 'prepaga', 'seguro medico', 'cobertura', 'mutual'], contains: ['obra social', 'prepaga', 'mutual', 'cobertura'] },
  { key: 'direccion', exact: ['direccion', 'dirección', 'domicilio', 'calle', 'indirizzo'], contains: ['direccion', 'dirección', 'domicilio', 'indirizzo'] },
  { key: 'saluteNoteMediche', exact: ['salud', 'notas medicas', 'observaciones medicas', 'alergias', 'apto medico', 'apto fisico', 'salute'], contains: ['salud', 'medic', 'alerg', 'apto', 'patolog'] },
  { key: 'contactoEmergencia', exact: ['emergencia', 'contacto emergencia', 'contacto de emergencia', 'tel emergencia'], contains: ['emergencia'] },
  { key: 'stato', exact: ['estado', 'stato', 'activo', 'situacion'], contains: ['estado', 'stato'] },
  { key: 'noteFamiglia', exact: ['notas', 'nota', 'observaciones', 'comentarios', 'obs', 'familia'], contains: ['observa', 'coment', 'nota'] }
];

const EXCEL_DATE_FMT_IDS = new Set([
  14, 15, 16, 17, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 50, 51, 52, 53, 54, 55, 56, 57, 58
]);

export function normHeaderStr(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[_\-/.:;()]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function buildNameKeys(fullName) {
  const exact = normHeaderStr(fullName);
  if (!exact) return [];
  const tokens = exact.split(' ').filter(Boolean);
  if (tokens.length < 2) return [exact];
  const sorted = [...tokens].sort().join(' ');
  return sorted !== exact ? [exact, sorted] : [exact];
}

export function normalizeBeltPreview(raw) {
  const cleaned = String(raw || '').trim();
  if (!cleaned) return '10° Gup (Blanco)';
  const s = normHeaderStr(cleaned);

  const romanMap = { i: 1, ii: 2, iii: 3, iv: 4, v: 5, vi: 6, vii: 7, viii: 8, ix: 9 };
  const danNumMatch = s.match(/\b(\d|i{1,3}|iv|vi{0,3}|ix)\s*(?:o|°|er|do|to|mo)?\s*dan\b/);
  if (danNumMatch) {
    const rawNum = danNumMatch[1];
    const danNum = romanMap[rawNum] || Number(rawNum);
    if (danNum >= 1 && danNum <= 9) return `${danNum}° Dan`;
  }
  if (/\bdan\b/.test(s) || /\bnegr[oa]\b/.test(s) || /\bnera\b/.test(s)) {
    if (s.includes('roj') || s.includes('ross') || s.includes('punta negr') || s.includes('punta ner') || /\b1\s*[°o]?\s*(?:gup|kup)\b/.test(s)) {
      return '1° Gup (Rojo punta negra)';
    }
    return '1° Dan';
  }

  const gupTable = {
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
  const gupMatch = s.match(/\b(10|1|2|3|4|5|6|7|8|9)\s*(?:o|°)?\s*(?:gup|kup)\b/);
  if (gupMatch) {
    const k = Number(gupMatch[1]);
    if (gupTable[k]) return gupTable[k];
  }

  if ((s.includes('roj') || s.includes('ross')) && (s.includes('negr') || s.includes('ner'))) return gupTable[1];
  if ((s.includes('azul') || s.includes('blu')) && (s.includes('roj') || s.includes('ross'))) return gupTable[3];
  if (s.includes('verd') && (s.includes('azul') || s.includes('blu'))) return gupTable[5];
  if ((s.includes('amarill') || s.includes('giall')) && s.includes('verd')) return gupTable[7];
  if ((s.includes('blanc') || s.includes('bianc')) && (s.includes('amarill') || s.includes('giall'))) return gupTable[9];

  if (s.includes('roj') || s.includes('ross')) return gupTable[2];
  if (s.includes('azul') || s.includes('blu')) return gupTable[4];
  if (s.includes('verd')) return gupTable[6];
  if (s.includes('amarill') || s.includes('giall')) return gupTable[8];
  if (s.includes('blanc') || s.includes('bianc')) return gupTable[10];

  return cleaned;
}

export function normalizeDateValue(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  const isoMatch = s.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})$/);
  if (isoMatch) {
    return `${isoMatch[3].padStart(2, '0')}/${isoMatch[2].padStart(2, '0')}/${isoMatch[1]}`;
  }
  const latMatch = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})$/);
  if (latMatch) {
    const yy = latMatch[3].length === 2 ? (Number(latMatch[3]) > 35 ? `19${latMatch[3]}` : `20${latMatch[3]}`) : latMatch[3];
    return `${latMatch[1].padStart(2, '0')}/${latMatch[2].padStart(2, '0')}/${yy}`;
  }
  return s;
}

function excelSerialToDateString(serial) {
  const n = Math.floor(Number(serial));
  if (!Number.isFinite(n) || n < 1 || n > 2958466) return String(serial ?? '');
  const baseMs = n < 60 ? Date.UTC(1899, 11, 31) : Date.UTC(1899, 11, 30);
  const dt = new Date(baseMs + n * 86400000);
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const yyyy = String(dt.getUTCFullYear());
  return `${dd}/${mm}/${yyyy}`;
}

export function parseImportMoneyPreview(raw, fallback) {
  const txt = String(raw ?? '').trim();
  if (!txt) return fallback;
  let norm = txt.replace(/[^0-9.,-]/g, '');
  if (!norm) return fallback;
  if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(norm)) {
    norm = norm.replace(/\./g, '').replace(',', '.');
  } else if (/^\d+(,\d{1,2})$/.test(norm)) {
    norm = norm.replace(',', '.');
  } else {
    norm = norm.replace(/,/g, '');
  }
  const num = Number(norm);
  if (!Number.isFinite(num) || num <= 0) return fallback;
  return Math.round(num);
}

function detectDelimiter(text) {
  const sampleLines = String(text || '')
    .split(/\r\n|\n|\r/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 6);
  const candidates = ['\t', ';', ','];
  let best = ';';
  let bestScore = -1;

  for (const delim of candidates) {
    let total = 0;
    const counts = [];
    for (const line of sampleLines) {
      let count = 0;
      let inQuotes = false;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"') inQuotes = !inQuotes;
        else if (ch === delim && !inQuotes) count++;
      }
      counts.push(count);
      total += count;
    }
    if (total === 0) continue;
    const consistent = counts.filter((c) => c === counts[0] && c > 0).length;
    const score = total + consistent * 5 + (delim === '\t' ? 2 : 0);
    if (score > bestScore) {
      bestScore = score;
      best = delim;
    }
  }
  return best;
}

export function parseDelimitedText(rawText) {
  const text = String(rawText || '').replace(/^\uFEFF/, '');
  if (!text.trim()) return { sheets: [{ name: 'Datos', rows: [] }], activeSheetIndex: 0 };

  const delim = detectDelimiter(text);
  const rows = [];
  let row = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delim) {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell.trim());
      if (row.some((v) => v !== '')) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }

  row.push(cell.trim());
  if (row.some((v) => v !== '')) rows.push(row);

  return { sheets: [{ name: 'Datos', rows }], activeSheetIndex: 0 };
}

function decodeXmlEntities(str) {
  return String(str || '').replace(/&(#x[0-9a-fA-F]+|#\d+|lt|gt|amp|quot|apos);/g, (_, ent) => {
    if (ent === 'lt') return '<';
    if (ent === 'gt') return '>';
    if (ent === 'amp') return '&';
    if (ent === 'quot') return '"';
    if (ent === 'apos') return "'";
    if (ent.startsWith('#x') || ent.startsWith('#X')) {
      return String.fromCodePoint(parseInt(ent.slice(2), 16));
    }
    return String.fromCodePoint(parseInt(ent.slice(1), 10));
  });
}

function parseAttributes(attrStr) {
  const attrs = {};
  if (!attrStr) return attrs;
  const re = /([A-Za-z0-9_:\-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m;
  while ((m = re.exec(attrStr)) !== null) {
    const full = m[1];
    const short = full.includes(':') ? full.split(':').pop() : full;
    const val = decodeXmlEntities(m[2] ?? m[3] ?? '');
    attrs[full] = val;
    if (!(short in attrs)) attrs[short] = val;
  }
  return attrs;
}

function parseXmlFallback(xmlText) {
  const clean = String(xmlText || '')
    .replace(/<\?[\s\S]*?\?>/g, '')
    .replace(/<!--[\s\S]*?-->/g, '');
  const root = { tag: '#root', attrs: {}, children: [], text: '' };
  const stack = [root];
  const tokenRe = /<(\/?)([A-Za-z0-9_:\-]+)([^>]*?)(\/?)>|([^<]+)/g;
  let m;
  while ((m = tokenRe.exec(clean)) !== null) {
    if (m[5] !== undefined) {
      const txt = decodeXmlEntities(m[5]);
      stack[stack.length - 1].text += txt;
      continue;
    }
    const isClose = m[1] === '/';
    const rawName = m[2];
    const tag = rawName.includes(':') ? rawName.split(':').pop() : rawName;
    const attrs = parseAttributes(m[3]);
    const selfClosing = m[4] === '/';

    if (isClose) {
      while (stack.length > 1 && stack[stack.length - 1].tag !== tag) {
        stack.pop();
      }
      if (stack.length > 1) stack.pop();
    } else {
      const node = { tag, attrs, children: [], text: '' };
      stack[stack.length - 1].children.push(node);
      if (!selfClosing) stack.push(node);
    }
  }
  return root;
}

function wrapDomNode(el) {
  return {
    tag: el.localName || el.tagName,
    getAttribute: (name) => {
      if (el.hasAttribute(name)) return el.getAttribute(name);
      for (const attr of Array.from(el.attributes || [])) {
        if (attr.localName === name || attr.name.endsWith(`:${name}`)) return attr.value;
      }
      return '';
    },
    getText: () => el.textContent || '',
    findAll: (localTag) => Array.from(el.getElementsByTagNameNS('*', localTag)).map(wrapDomNode),
    findFirst: (localTag) => {
      const list = el.getElementsByTagNameNS('*', localTag);
      return list && list.length ? wrapDomNode(list[0]) : null;
    }
  };
}

function wrapFallbackNode(node) {
  const collectText = (n) => {
    let out = n.text || '';
    for (const ch of n.children || []) out += collectText(ch);
    return out;
  };
  const walk = (n, localTag, out) => {
    for (const ch of n.children || []) {
      if (ch.tag === localTag) out.push(wrapFallbackNode(ch));
      walk(ch, localTag, out);
    }
  };
  return {
    tag: node.tag,
    getAttribute: (name) => node.attrs[name] ?? '',
    getText: () => collectText(node),
    findAll: (localTag) => {
      const out = [];
      walk(node, localTag, out);
      return out;
    },
    findFirst: (localTag) => {
      const out = [];
      walk(node, localTag, out);
      return out[0] || null;
    }
  };
}

function parseXmlRoot(xmlText) {
  if (typeof DOMParser !== 'undefined') {
    try {
      const doc = new DOMParser().parseFromString(xmlText, 'text/xml');
      if (doc?.documentElement && !doc.getElementsByTagName('parsererror').length) {
        return wrapDomNode(doc.documentElement);
      }
    } catch (_) {}
  }
  return wrapFallbackNode(parseXmlFallback(xmlText));
}

async function inflateRawBytes(bytes) {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('Este navegador no soporta leer archivos .xlsx comprimidos. Guardalo como CSV o copiá y pegá las filas.');
  }
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  const ab = await new Response(stream).arrayBuffer();
  return new Uint8Array(ab);
}

function readZipCentralDirectory(arrayBuffer) {
  const bytes = new Uint8Array(arrayBuffer);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 22) throw new Error('Archivo ZIP/XLSX inválido o vacío.');

  let eocdOffset = -1;
  const minScan = Math.max(0, bytes.length - 65557);
  for (let i = bytes.length - 22; i >= minScan; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) throw new Error('El archivo no es un Excel (.xlsx) válido.');

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);
  const decoder = new TextDecoder('utf-8');
  const entries = new Map();

  let ptr = cdOffset;
  for (let idx = 0; idx < totalEntries && ptr + 46 <= bytes.length; idx++) {
    if (view.getUint32(ptr, true) !== 0x02014b50) break;
    const method = view.getUint16(ptr + 10, true);
    const compSize = view.getUint32(ptr + 20, true);
    const nameLen = view.getUint16(ptr + 28, true);
    const extraLen = view.getUint16(ptr + 30, true);
    const commentLen = view.getUint16(ptr + 32, true);
    const localOffset = view.getUint32(ptr + 42, true);
    const name = decoder.decode(bytes.subarray(ptr + 46, ptr + 46 + nameLen)).replace(/^\/+/, '');
    entries.set(name, { name, method, compSize, localOffset });
    ptr += 46 + nameLen + extraLen + commentLen;
  }

  return { bytes, view, entries };
}

async function extractZipEntryText(zip, entryName) {
  const entry = zip.entries.get(entryName) || zip.entries.get(entryName.replace(/^xl\//, ''));
  if (!entry) return null;
  const { bytes, view } = zip;
  const off = entry.localOffset;
  if (off + 30 > bytes.length || view.getUint32(off, true) !== 0x04034b50) return null;
  const lfNameLen = view.getUint16(off + 26, true);
  const lfExtraLen = view.getUint16(off + 28, true);
  const dataStart = off + 30 + lfNameLen + lfExtraLen;
  const slice = bytes.subarray(dataStart, dataStart + entry.compSize);
  let outBytes;
  if (entry.method === 0) {
    outBytes = slice;
  } else if (entry.method === 8) {
    outBytes = await inflateRawBytes(slice);
  } else {
    throw new Error(`Método ZIP no soportado (${entry.method}) en ${entryName}.`);
  }
  return new TextDecoder('utf-8').decode(outBytes);
}

function colLettersToIndex(ref) {
  const m = String(ref || '').match(/^([A-Z]+)\d+$/i);
  if (!m) return -1;
  const letters = m[1].toUpperCase();
  let col = 0;
  for (let i = 0; i < letters.length; i++) {
    col = col * 26 + (letters.charCodeAt(i) - 64);
  }
  return col - 1;
}

function isDateFormatCode(code) {
  const clean = String(code || '')
    .replace(/\[[^\]]*\]/g, '')
    .replace(/"[^"]*"/g, '');
  return /[ymd]/i.test(clean) && !/[#0?]/.test(clean.replace(/[ymdhs:/\-., ]/gi, ''));
}

function parseSharedStrings(xmlText) {
  if (!xmlText) return [];
  const root = parseXmlRoot(xmlText);
  return root.findAll('si').map((si) => {
    const ts = si.findAll('t');
    if (ts.length) return ts.map((t) => t.getText()).join('');
    return si.getText();
  });
}

function parseStyleDateFlags(xmlText) {
  if (!xmlText) return new Set();
  const root = parseXmlRoot(xmlText);
  const customDateFmtIds = new Set();
  for (const nf of root.findAll('numFmt')) {
    const id = Number(nf.getAttribute('numFmtId'));
    const code = nf.getAttribute('formatCode');
    if (Number.isFinite(id) && isDateFormatCode(code)) {
      customDateFmtIds.add(id);
    }
  }
  const dateStyleIndexes = new Set();
  const cellXfs = root.findFirst('cellXfs');
  if (!cellXfs) return dateStyleIndexes;
  const xfs = cellXfs.findAll('xf');
  xfs.forEach((xf, idx) => {
    const fmtId = Number(xf.getAttribute('numFmtId'));
    if (EXCEL_DATE_FMT_IDS.has(fmtId) || customDateFmtIds.has(fmtId)) {
      dateStyleIndexes.add(idx);
    }
  });
  return dateStyleIndexes;
}

function parseWorksheetRows(xmlText, sharedStrings, dateStyleIndexes) {
  const root = parseXmlRoot(xmlText);
  const rowNodes = root.findAll('row');
  const rows = [];

  for (const rNode of rowNodes) {
    const cells = rNode.findAll('c');
    const rowArr = [];
    let nextAutoCol = 0;

    for (const c of cells) {
      const refIdx = colLettersToIndex(c.getAttribute('r'));
      const colIdx = refIdx >= 0 ? refIdx : nextAutoCol;
      nextAutoCol = colIdx + 1;

      const tAttr = c.getAttribute('t');
      const sAttr = Number(c.getAttribute('s'));
      let val = '';

      if (tAttr === 'inlineStr') {
        const isNode = c.findFirst('is');
        if (isNode) {
          const ts = isNode.findAll('t');
          val = ts.length ? ts.map((t) => t.getText()).join('') : isNode.getText();
        }
      } else {
        const vNode = c.findFirst('v');
        const rawV = vNode ? vNode.getText() : '';
        if (tAttr === 's') {
          val = sharedStrings[Number(rawV)] ?? '';
        } else if (tAttr === 'b') {
          val = rawV === '1' ? 'Sí' : 'No';
        } else if (tAttr === 'str' || tAttr === 'e') {
          val = rawV;
        } else if (rawV !== '') {
          const num = Number(rawV);
          if (Number.isFinite(num) && Number.isFinite(sAttr) && dateStyleIndexes.has(sAttr) && num >= 1 && num < 2958466) {
            val = excelSerialToDateString(num);
          } else {
            val = rawV;
          }
        }
      }

      rowArr[colIdx] = String(val ?? '').trim();
    }

    for (let i = 0; i < rowArr.length; i++) {
      if (rowArr[i] === undefined) rowArr[i] = '';
    }
    if (rowArr.some((v) => v !== '')) rows.push(rowArr);
  }

  return rows;
}

export async function parseXlsxBuffer(arrayBuffer) {
  const zip = readZipCentralDirectory(arrayBuffer);
  const sharedStringsXml = await extractZipEntryText(zip, 'xl/sharedStrings.xml');
  const sharedStrings = parseSharedStrings(sharedStringsXml);
  const stylesXml = await extractZipEntryText(zip, 'xl/styles.xml');
  const dateStyleIndexes = parseStyleDateFlags(stylesXml);

  const workbookXml = await extractZipEntryText(zip, 'xl/workbook.xml');
  const relsXml = await extractZipEntryText(zip, 'xl/_rels/workbook.xml.rels');

  const relMap = new Map();
  if (relsXml) {
    const relsRoot = parseXmlRoot(relsXml);
    for (const rel of relsRoot.findAll('Relationship')) {
      const id = rel.getAttribute('Id');
      const target = rel.getAttribute('Target').replace(/^\/+/, '');
      if (id && target) {
        relMap.set(id, target.startsWith('xl/') ? target : `xl/${target.replace(/^\.?\//, '')}`);
      }
    }
  }

  const sheetSpecs = [];
  if (workbookXml) {
    const wbRoot = parseXmlRoot(workbookXml);
    for (const sh of wbRoot.findAll('sheet')) {
      const name = sh.getAttribute('name') || `Hoja ${sheetSpecs.length + 1}`;
      const rid = sh.getAttribute('id') || sh.getAttribute('r:id');
      const path = relMap.get(rid) || `xl/worksheets/sheet${sheetSpecs.length + 1}.xml`;
      sheetSpecs.push({ name, path });
    }
  }

  if (!sheetSpecs.length) {
    for (const key of zip.entries.keys()) {
      if (/^xl\/worksheets\/sheet\d+\.xml$/i.test(key)) {
        sheetSpecs.push({ name: key.split('/').pop().replace(/\.xml$/i, ''), path: key });
      }
    }
  }

  const sheets = [];
  for (const spec of sheetSpecs) {
    const sheetXml = await extractZipEntryText(zip, spec.path);
    if (!sheetXml) continue;
    const rows = parseWorksheetRows(sheetXml, sharedStrings, dateStyleIndexes);
    if (rows.length) sheets.push({ name: spec.name, rows });
  }

  if (!sheets.length) {
    throw new Error('No encontramos filas con datos dentro del archivo Excel (.xlsx).');
  }

  return { sheets, activeSheetIndex: 0 };
}

function decodeTextBuffer(arrayBuffer) {
  const bytes = new Uint8Array(arrayBuffer);
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder('utf-16le').decode(bytes);
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch (_) {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

export async function parseSpreadsheetFile(file) {
  if (!file) throw new Error('Seleccioná un archivo primero.');
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);

  // Firma OLE2 (.xls antiguo 97-2003)
  if (bytes.length >= 4 && bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0) {
    throw new Error(
      'Este archivo es Excel antiguo (.xls). Abrilo en Excel/Sheets y guardalo como .xlsx o .csv, o simplemente copiá y pegá las filas abajo.'
    );
  }

  // Firma ZIP (.xlsx)
  const isZip = bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && (bytes[2] === 0x03 || bytes[2] === 0x05);
  if (isZip || /\.xlsx$/i.test(file.name || '')) {
    return parseXlsxBuffer(buffer);
  }

  const text = decodeTextBuffer(buffer);
  const parsed = parseDelimitedText(text);
  if (!parsed.sheets[0].rows.length) {
    throw new Error('El archivo no contiene filas con datos.');
  }
  return parsed;
}

function matchHeaderField(cellText) {
  const norm = normHeaderStr(cellText);
  if (!norm || /^\d+$/.test(norm)) return '';
  for (const rule of HEADER_RULES) {
    if (rule.exact.includes(norm)) return rule.key;
  }
  for (const rule of HEADER_RULES) {
    if (rule.contains.some((kw) => norm.includes(kw))) return rule.key;
  }
  return '';
}

export function findHeaderRowIndex(rows) {
  if (!Array.isArray(rows) || !rows.length) return 0;
  const limit = Math.min(rows.length, 6);
  for (let i = 0; i < limit; i++) {
    const nonEmpty = (rows[i] || []).filter((c) => String(c || '').trim() !== '');
    if (nonEmpty.length === 0) continue;
    if (nonEmpty.length === 1 && i + 1 < rows.length) {
      const nextNonEmpty = (rows[i + 1] || []).filter((c) => String(c || '').trim() !== '');
      if (nextNonEmpty.length >= 2) continue;
    }
    return i;
  }
  return 0;
}

export function autoDetectMapping(rows) {
  if (!Array.isArray(rows) || !rows.length) {
    return { headerRowIndex: 0, hasHeader: false, mapping: [] };
  }
  const headerRowIndex = findHeaderRowIndex(rows);
  const firstRow = rows[headerRowIndex] || [];
  const colCount = rows.slice(headerRowIndex).reduce((m, r) => Math.max(m, r.length), firstRow.length);

  const candidateMap = [];
  const usedTargets = new Set();
  let matchedCount = 0;

  for (let c = 0; c < colCount; c++) {
    const guess = matchHeaderField(firstRow[c] || '');
    if (guess && !usedTargets.has(guess)) {
      candidateMap[c] = guess;
      usedTargets.add(guess);
      matchedCount++;
    } else {
      candidateMap[c] = '';
    }
  }

  const hasHeader = matchedCount > 0;
  if (!hasHeader) {
    // Fallback razonable si pegaron sin encabezados: Col 0 = Apellido y Nombre, Col 1 = Teléfono o Grado
    candidateMap[0] = 'cognomeNome';
    if (colCount >= 2) {
      const sample1 = String(firstRow[1] || '');
      if (/gup|kup|dan|blanc|amarill|verd|azul|roj|negr/i.test(sample1)) candidateMap[1] = 'grado';
      else if (/\d{6,}/.test(sample1)) candidateMap[1] = 'cellulare';
    }
  }

  return { headerRowIndex, hasHeader, mapping: candidateMap };
}

export function buildImportPreview(rows, opts = {}) {
  const headerRowIndex = Number(opts.headerRowIndex || 0);
  const hasHeader = opts.hasHeader !== false;
  const mapping = Array.isArray(opts.mapping) ? opts.mapping : [];
  const defaultSede = String(opts.defaultSede || 'Sede Principal').trim();
  const defaultTurno = String(opts.defaultTurno || '').trim();
  const defaultCuota = Number(opts.defaultCuota || 0);
  const skipDuplicates = opts.skipDuplicates !== false;
  const existingStudents = Array.isArray(opts.existingStudents) ? opts.existingStudents : [];

  const existingDniSet = new Set();
  const existingNameSet = new Set();
  for (const s of existingStudents) {
    const d = String(s.dni || '').replace(/\D/g, '');
    if (d.length >= 5) existingDniSet.add(d);
    for (const k of buildNameKeys(s.cognomeNome)) existingNameSet.add(k);
  }

  const startRow = hasHeader ? headerRowIndex + 1 : headerRowIndex;
  const items = [];
  let newCount = 0;
  let duplicateCount = 0;
  let invalidCount = 0;

  for (let r = startRow; r < rows.length; r++) {
    const rawRow = rows[r] || [];
    if (!rawRow.some((v) => String(v || '').trim() !== '')) continue;

    const record = {};
    for (let c = 0; c < mapping.length; c++) {
      const target = mapping[c];
      if (!target) continue;
      const val = String(rawRow[c] ?? '').trim();
      if (val !== '') record[target] = val;
    }

    const fullName =
      String(record.cognomeNome || '').trim() ||
      [record.apellido, record.nombre].filter(Boolean).join(' ').trim();

    if (!fullName) {
      invalidCount++;
      items.push({
        rowNum: r + 1,
        status: 'invalid',
        reason: 'Sin nombre',
        payload: null,
        preview: { cognomeNome: '—', grado: '—', sede: defaultSede, cellulare: record.cellulare || '' }
      });
      continue;
    }

    const dni = String(record.dni || '').trim();
    const dniDigits = dni.replace(/\D/g, '');
    const nameKeys = buildNameKeys(fullName);
    const isDup =
      (dniDigits.length >= 5 && existingDniSet.has(dniDigits)) ||
      nameKeys.some((k) => existingNameSet.has(k));

    if (dniDigits.length >= 5) existingDniSet.add(dniDigits);
    for (const k of nameKeys) existingNameSet.add(k);

    const gradoNorm = normalizeBeltPreview(record.grado);
    const dobNorm = normalizeDateValue(record.dataDiNascita);
    const cuotaNorm = parseImportMoneyPreview(record.cuotaMonto, defaultCuota);
    const sedeVal = String(record.sede || defaultSede || 'Sede Principal').trim();
    const turnoVal = String(record.turno || defaultTurno || '').trim();

    const cleanRecord = {
      cognomeNome: fullName,
      sede: sedeVal,
      turno: turnoVal,
      grado: gradoNorm,
      cellulare: String(record.cellulare || '').trim(),
      dni,
      dataDiNascita: dobNorm,
      cuotaMonto: cuotaNorm,
      tutor: String(record.tutor || '').trim(),
      tutorTelefono: String(record.tutorTelefono || '').trim(),
      email: String(record.email || '').trim(),
      obraSocial: String(record.obraSocial || '').trim(),
      direccion: String(record.direccion || '').trim(),
      saluteNoteMediche: String(record.saluteNoteMediche || '').trim(),
      contactoEmergencia: String(record.contactoEmergencia || '').trim(),
      stato: String(record.stato || 'Activo').trim(),
      noteFamiglia: String(record.noteFamiglia || '').trim()
    };

    if (skipDuplicates && isDup) {
      duplicateCount++;
      items.push({
        rowNum: r + 1,
        status: 'duplicate',
        reason: 'Ya existe',
        payload: cleanRecord,
        preview: cleanRecord
      });
      continue;
    }

    newCount++;
    items.push({
      rowNum: r + 1,
      status: 'new',
      reason: '',
      payload: cleanRecord,
      preview: cleanRecord
    });
  }

  return {
    items,
    toImport: items.filter((it) => it.status === 'new').map((it) => it.payload),
    counts: {
      total: items.length,
      newCount,
      duplicateCount,
      invalidCount
    }
  };
}

export function generateTemplateCsv(currency = 'ARS') {
  const cuota = currency === 'EUR' ? '50' : '35000';
  const rows = [
    ['Apellido', 'Nombre', 'Grado', 'Telefono', 'DNI', 'Fecha Nacimiento', 'Sede', 'Turno', 'Cuota', 'Tutor', 'Email'],
    ['Pérez', 'Lucas', '8° Gup (Amarillo)', '+54 9 261 555-1234', '45123456', '15/04/2014', 'Sede Principal', 'Infantil', cuota, 'María Pérez', 'familia.perez@ejemplo.com'],
    ['Gómez', 'Sofía', '10° Gup (Blanco)', '+54 9 261 555-9876', '38987654', '20/08/1996', 'Sede Principal', 'Adultos', cuota, '', 'sofia.gomez@ejemplo.com']
  ];
  const csvBody = rows
    .map((r) =>
      r
        .map((cell) => {
          const s = String(cell ?? '');
          return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
        })
        .join(';')
    )
    .join('\r\n');
  return '\uFEFF' + csvBody;
}
