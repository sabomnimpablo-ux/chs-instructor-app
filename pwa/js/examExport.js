import { tr } from './i18n.js';
import { formatMoney, getCurrencySymbol, getProfile, isFeatureEnabled } from './profile.js';
import { playError, playSuccess, playTap } from './sound.js';

const PREFS_STORAGE_KEY = 'chs_exam_shavanim_prefs_v1';

function esc(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function readSummaryPrefs() {
  try {
    const raw = localStorage.getItem(PREFS_STORAGE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch (_) {
    return {};
  }
}

function writeSummaryPrefs(patch) {
  try {
    const prev = readSummaryPrefs();
    localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify({ ...prev, ...patch }));
  } catch (_) {}
}

export function csvCell(val) {
  let s = String(val ?? '').replace(/\r?\n/g, ' ');
  if (/^[=+\-@]/.test(s)) s = "'" + s;
  return `"${s.replace(/"/g, '""')}"`;
}

function triggerBlobDownload(filename, blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function triggerCsvBlobDownload(filename, lines) {
  const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  triggerBlobDownload(filename, blob);
}

export function downloadCsv(filename, headers, rows) {
  const lines = [
    headers.map(csvCell).join(','),
    ...rows.map((r) => r.map(csvCell).join(','))
  ];
  triggerCsvBlobDownload(filename, lines);
}

export function downloadCsvRows(filename, rawRows) {
  const lines = rawRows.map((r) => (Array.isArray(r) && r.length ? r.map(csvCell).join(',') : ''));
  triggerCsvBlobDownload(filename, lines);
}

/**
 * Normaliza los totales y listas de un payload PWA_GET_EXAMEN para exportación consistente.
 */
export function normalizeExamSummary(examData) {
  const ev = examData?.evento || {};
  const tot = examData?.totales || {};
  const cands = Array.isArray(examData?.candidatos) ? examData.candidatos : [];
  const gastos = Array.isArray(examData?.gastos) ? examData.gastos : [];
  const visibleTariffs = Array.isArray(examData?.visibleTariffs) ? examData.visibleTariffs : [];
  const miParticipacion = examData?.miParticipacion || null;

  const totalCandidatos = Number(tot.totalCandidatos ?? cands.length);
  const pagados = Number(tot.pagados ?? cands.filter((c) => c.pagado === 'SÍ').length);
  const pendientesPago = Number(tot.pendientesPago ?? Math.max(0, totalCandidatos - pagados));
  const recaudado = Number(
    tot.recaudado ??
      cands.filter((c) => c.pagado === 'SÍ').reduce((acc, c) => acc + Number(c.total || 0), 0)
  );
  const totalGastos = Number(
    tot.totalGastos ?? tot.gastosTotal ?? gastos.reduce((acc, g) => acc + Number(g.costo || 0), 0)
  );
  const neto = Number(tot.neto ?? recaudado - totalGastos);

  const aprobados = cands.filter((c) => c.aprobado === 'SÍ').length;
  const noAprobados = cands.filter((c) => c.aprobado === 'NO').length;
  const pendientesRes = Math.max(0, cands.length - aprobados - noAprobados);

  return {
    ev,
    cands,
    gastos,
    visibleTariffs,
    miParticipacion,
    totalCandidatos,
    pagados,
    pendientesPago,
    recaudado,
    totalGastos,
    neto,
    aprobados,
    noAprobados,
    pendientesRes
  };
}

/**
 * Construye las notas cortas con los alumnos que faltan pagar o entregar documentación/libreta.
 */
export function buildExamPendingNotes(examData, { isAsd, lang = 'es' } = {}) {
  const cands = Array.isArray(examData?.candidatos) ? examData.candidatos : [];
  const it = lang === 'it';
  const unpaid = [];
  const missingItems = [];

  for (const c of cands) {
    const name = String(c.alumno || c.idAlumno || '').trim();
    if (!name) continue;
    if (c.pagado !== 'SÍ') {
      unpaid.push(name);
    }

    const faltas = [];
    if (isAsd) {
      if (c.certOk === false) faltas.push(it ? 'cert. medico' : 'cert. médico');
      if (c.hasDomanda === false) faltas.push('Domanda');
      else if (c.firmaCartacea !== 'SÍ') faltas.push(it ? 'firma modulo' : 'firma papel');
      if (c.passaportoStu === 'Da consegnare in palestra' || c.passaportoStu === 'In attesa verifica') {
        faltas.push(it ? 'consegnare passaporto' : 'traer libreta');
      } else if (c.passaportoStu === 'Da richiedere') {
        faltas.push(it ? 'richiedere passaporto' : 'libreta nueva');
      } else if (c.passaportoStu === 'Da rinnovare') {
        faltas.push(it ? 'rinnovare passaporto' : 'renovar libreta');
      }
      if (c.seguroUisp && !/regola|ok/i.test(c.seguroUisp)) {
        faltas.push(it ? 'tessera UISP' : 'seguro UISP');
      }
    } else {
      if (c.aptoMedico !== 'OK' && !c.certOk) faltas.push('apto médico');
      if (c.libretaEstado === 'Falta traer') faltas.push('traer libreta');
      else if (c.libretaEstado === 'Pedir nueva') faltas.push('libreta nueva');
      else if (c.libretaEstado === 'Renovar') faltas.push('renovar libreta');
      if (c.dniOk === false || c.obraSocialOk === false) faltas.push('ficha completa');
      if (c.cuotaEstado && !/al d[ií]a|pagad|bonific/i.test(c.cuotaEstado)) faltas.push(`cuota (${c.cuotaEstado})`);
    }

    if (faltas.length) {
      missingItems.push(`${name} (${faltas.join(', ')})`);
    }
  }

  const lines = [];
  if (unpaid.length) {
    lines.push(`${it ? 'Da pagare' : 'Falta pagar'}: ${unpaid.join(', ')}.`);
  }
  if (missingItems.length) {
    lines.push(`${it ? 'Documenti / libretti mancanti' : 'Falta entregar / revisar'}: ${missingItems.join('; ')}.`);
  }
  if (!lines.length) {
    lines.push(it ? 'Tutti i pagamenti e documenti risultano in regola.' : 'Todos los pagos y entregas están al día.');
  }
  return lines.join('\n');
}

/**
 * Extrae valores iniciales para el resumen compacto que se presenta a los Sabonim / Sahyonim.
 */
export function buildExecutiveReportDefaults(examData, { isAsd, lang = 'es' } = {}) {
  const s = normalizeExamSummary(examData);
  const prefs = readSummaryPrefs();

  const libresDetected =
    s.miParticipacion?.libres !== undefined
      ? Number(s.miParticipacion.libres)
      : s.ev.libres !== undefined
        ? Number(s.ev.libres)
        : s.cands.filter((c) => Number(c.total || 0) === 0).length;

  const libres = Math.max(0, Math.min(s.totalCandidatos, libresDetected));
  const examenes = Math.max(0, s.totalCandidatos - libres);

  const libretasNuevas = isAsd
    ? s.cands.filter((c) => c.passaportoStu === 'Da richiedere' || (c.passaporto === 'SÍ' && !c.passaportoStu)).length
    : s.cands.filter((c) => c.libretaEstado === 'Pedir nueva').length;

  const libretasRenovar = isAsd
    ? s.cands.filter((c) => c.passaportoStu === 'Da rinnovare').length
    : s.cands.filter((c) => c.libretaEstado === 'Renovar').length;

  const precioExamen = Number(s.ev.tarifaExamen ?? prefs.precioExamen ?? 0);
  const defaultNewBookPrice = isAsd ? Number(s.ev.tarifaPassaporto ?? 30) : 0;
  const precioLibretaNueva =
    prefs.precioLibretaNueva !== undefined && prefs.precioLibretaNueva !== null
      ? Number(prefs.precioLibretaNueva)
      : defaultNewBookPrice;
  const precioRenovacion =
    prefs.precioRenovacion !== undefined && prefs.precioRenovacion !== null ? Number(prefs.precioRenovacion) : 0;

  return {
    lang,
    evento: s.ev.evento || 'Examen Taekwon-Do ITFU',
    fecha: s.ev.fecha || new Date().toISOString().slice(0, 10),
    sede: s.ev.sede || '—',
    estado: s.ev.estado || '',
    totalPostulantes: s.totalCandidatos,
    examenes,
    libres,
    libretasNuevas,
    libretasRenovar,
    precioExamen,
    precioLibretaNueva,
    precioRenovacion,
    notas: buildExamPendingNotes(examData, { isAsd, lang })
  };
}

/**
 * Texto corto y limpio para copiar por WhatsApp o Notas.
 */
export function buildShortExecutiveText(model) {
  const it = model.lang === 'it';
  const exSub = Number(model.examenes || 0) * Number(model.precioExamen || 0);
  const newSub = Number(model.libretasNuevas || 0) * Number(model.precioLibretaNueva || 0);
  const renSub = Number(model.libretasRenovar || 0) * Number(model.precioRenovacion || 0);
  const total = exSub + newSub + renSub;

  const lines = [
    `🥋 ${it ? 'RIEPILOGO ESAME' : 'RESUMEN DE EXAMEN'} · ${model.evento}`,
    `📅 ${model.fecha} · ${model.sede}`,
    '',
    `• ${it ? 'Esami' : 'Exámenes'}: ${model.examenes} × ${formatMoney(model.precioExamen)} = ${formatMoney(exSub)}`,
    `• ${it ? 'Esenti / Libri' : 'Libres'}: ${model.libres} (${formatMoney(0)})`,
    `• ${it ? 'Libretti nuovi' : 'Libretas nuevas'}: ${model.libretasNuevas} × ${formatMoney(model.precioLibretaNueva)} = ${formatMoney(newSub)}`,
    `• ${it ? 'Rinnovi libretto' : 'Libretas a renovar'}: ${model.libretasRenovar} × ${formatMoney(model.precioRenovacion)} = ${formatMoney(renSub)}`,
    `💰 TOTAL: ${formatMoney(total)}`
  ];

  const notesClean = String(model.notas || '').trim();
  if (notesClean) {
    lines.push('', `📝 ${it ? 'Note' : 'Notas'}:`, notesClean);
  }
  return lines.join('\n');
}

function wrapCanvasText(ctx2d, text, maxWidth) {
  const out = [];
  const paragraphs = String(text || '').split(/\r?\n/);
  for (const p of paragraphs) {
    const trimmed = p.trim();
    if (!trimmed) {
      out.push('');
      continue;
    }
    const words = trimmed.split(/\s+/);
    let line = '';
    for (const w of words) {
      const candidate = line ? `${line} ${w}` : w;
      if (ctx2d.measureText(candidate).width <= maxWidth) {
        line = candidate;
      } else {
        if (line) out.push(line);
        if (ctx2d.measureText(w).width <= maxWidth) {
          line = w;
        } else {
          // Corte seguro para tokens largos sin espacios
          let chunk = '';
          for (const ch of w) {
            if (ctx2d.measureText(chunk + ch).width > maxWidth && chunk) {
              out.push(chunk);
              chunk = ch;
            } else {
              chunk += ch;
            }
          }
          line = chunk;
        }
      }
    }
    if (line) out.push(line);
  }
  return out;
}

function drawRoundedRect(ctx2d, x, y, w, h, r) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx2d.beginPath();
  ctx2d.moveTo(x + rad, y);
  ctx2d.lineTo(x + w - rad, y);
  ctx2d.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx2d.lineTo(x + w, y + h - rad);
  ctx2d.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx2d.lineTo(x + rad, y + h);
  ctx2d.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx2d.lineTo(x, y + rad);
  ctx2d.quadraticCurveTo(x, y, x + rad, y);
  ctx2d.closePath();
}

/**
 * Renderiza una tarjeta ejecutiva limpia en Canvas (1080px ancho) lista para PNG y PDF.
 */
export function renderExecutiveExamCanvas(model, instructorName = '') {
  const it = model.lang === 'it';
  const W = 1080;
  const padX = 54;
  const innerW = W - padX * 2;

  const exCount = Math.max(0, Number(model.examenes || 0));
  const freeCount = Math.max(0, Number(model.libres || 0));
  const newCount = Math.max(0, Number(model.libretasNuevas || 0));
  const renCount = Math.max(0, Number(model.libretasRenovar || 0));

  const pEx = Math.max(0, Number(model.precioExamen || 0));
  const pNew = Math.max(0, Number(model.precioLibretaNueva || 0));
  const pRen = Math.max(0, Number(model.precioRenovacion || 0));

  const subEx = exCount * pEx;
  const subNew = newCount * pNew;
  const subRen = renCount * pRen;
  const grandTotal = subEx + subNew + subRen;

  // Medición previa de líneas de notas para calcular altura exacta
  const probe = document.createElement('canvas');
  const pCtx = probe.getContext('2d');
  pCtx.font = '500 22px "Segoe UI", Arial, sans-serif';
  const noteLines = wrapCanvasText(pCtx, model.notas || (it ? 'Nessuna nota.' : 'Sin notas.'), innerW - 56);
  const notesBoxH = Math.max(120, 74 + noteLines.length * 32 + 24);

  const headerH = 196;
  const kpiH = 128;
  const tableH = 380;
  const footerH = 72;
  const H = headerH + 28 + kpiH + 28 + tableH + 26 + notesBoxH + footerH;

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const c = canvas.getContext('2d');

  // Fondo blanco sólido (necesario para JPEG en PDF)
  c.fillStyle = '#FFFFFF';
  c.fillRect(0, 0, W, H);

  // Cabecera oscura CHUL HAK SAN
  c.fillStyle = '#0F172A';
  c.fillRect(0, 0, W, headerH);
  c.fillStyle = '#DC2626';
  c.fillRect(0, headerH - 6, W, 6);

  c.fillStyle = '#FCA5A5';
  c.font = '700 18px "Segoe UI", Arial, sans-serif';
  c.fillText('TAEKWON-DO ITFU · CHUL HAK SAN', padX, 46);

  c.fillStyle = '#FFFFFF';
  c.font = '800 38px "Segoe UI", Arial, sans-serif';
  c.fillText(it ? 'RIEPILOGO ESAME' : 'RESUMEN DE EXAMEN', padX, 94);

  c.fillStyle = '#E2E8F0';
  c.font = '600 22px "Segoe UI", Arial, sans-serif';
  c.fillText(String(model.evento || '').slice(0, 56), padX, 132);

  c.fillStyle = '#94A3B8';
  c.font = '500 19px "Segoe UI", Arial, sans-serif';
  const metaParts = [model.fecha, model.sede, instructorName].filter(Boolean).join('  ·  ');
  c.fillText(metaParts.slice(0, 78), padX, 166);

  // Píldora derecha de total postulantes
  const totalPres = exCount + freeCount;
  const pillW = 198;
  const pillH = 72;
  const pillX = W - padX - pillW;
  const pillY = 44;
  c.fillStyle = 'rgba(255,255,255,0.09)';
  drawRoundedRect(c, pillX, pillY, pillW, pillH, 16);
  c.fill();
  c.strokeStyle = 'rgba(255,255,255,0.18)';
  c.lineWidth = 1.5;
  c.stroke();
  c.fillStyle = '#94A3B8';
  c.font = '700 15px "Segoe UI", Arial, sans-serif';
  c.textAlign = 'center';
  c.fillText(it ? 'ISCRITTI TOTALI' : 'PRESENTADOS', pillX + pillW / 2, pillY + 26);
  c.fillStyle = '#FFFFFF';
  c.font = '800 28px "Segoe UI", Arial, sans-serif';
  c.fillText(String(totalPres), pillX + pillW / 2, pillY + 58);
  c.textAlign = 'left';

  // 4 tarjetas KPI
  let curY = headerH + 28;
  const gap = 16;
  const cardW = (innerW - gap * 3) / 4;
  const kpis = [
    { label: it ? 'ESAMI' : 'EXÁMENES', val: String(exCount), accent: '#0F172A' },
    { label: it ? 'ESENTI / LIBRI' : 'LIBRES', val: String(freeCount), accent: '#2563EB' },
    { label: it ? 'LIBRETTI NUOVI' : 'LIBRETAS NUEVAS', val: String(newCount), accent: '#D97706' },
    { label: it ? 'RINNOVI LIB.' : 'RENOVACIONES', val: String(renCount), accent: '#DC2626' }
  ];

  kpis.forEach((k, i) => {
    const kx = padX + i * (cardW + gap);
    c.fillStyle = '#F8FAFC';
    drawRoundedRect(c, kx, curY, cardW, kpiH, 16);
    c.fill();
    c.strokeStyle = '#E2E8F0';
    c.lineWidth = 1.5;
    c.stroke();

    c.fillStyle = k.accent;
    c.fillRect(kx + 18, curY + 18, 42, 4);

    c.fillStyle = '#64748B';
    c.font = '700 15px "Segoe UI", Arial, sans-serif';
    c.fillText(k.label, kx + 18, curY + 48);

    c.fillStyle = '#0F172A';
    c.font = '800 42px "Segoe UI", Arial, sans-serif';
    c.fillText(k.val, kx + 18, curY + 102);
  });

  // Tabla de conceptos y precios
  curY += kpiH + 28;
  drawRoundedRect(c, padX, curY, innerW, tableH, 18);
  c.fillStyle = '#FFFFFF';
  c.fill();
  c.strokeStyle = '#CBD5E1';
  c.lineWidth = 1.5;
  c.stroke();

  // Encabezado de tabla
  c.fillStyle = '#F1F5F9';
  c.fillRect(padX + 1, curY + 1, innerW - 2, 54);
  c.fillStyle = '#475569';
  c.font = '800 16px "Segoe UI", Arial, sans-serif';

  const colConceptX = padX + 24;
  const colQtyX = padX + 520;
  const colPriceX = padX + 735;
  const colSubX = padX + innerW - 24;

  c.fillText(it ? 'CONCETTO' : 'CONCEPTO', colConceptX, curY + 34);
  c.textAlign = 'right';
  c.fillText(it ? 'QTÀ' : 'CANT.', colQtyX, curY + 34);
  c.fillText(it ? 'PREZZO UNIT.' : 'PRECIO UNIT.', colPriceX, curY + 34);
  c.fillText('SUBTOTAL', colSubX, curY + 34);
  c.textAlign = 'left';

  const tableRows = [
    {
      label: it ? 'Esami (a pagamento)' : 'Exámenes',
      qty: String(exCount),
      unit: formatMoney(pEx),
      sub: formatMoney(subEx)
    },
    {
      label: it ? 'Allievi esenti / libri' : 'Alumnos libres',
      qty: String(freeCount),
      unit: formatMoney(0),
      sub: formatMoney(0)
    },
    {
      label: it ? 'Libretti nuovi' : 'Libretas nuevas',
      qty: String(newCount),
      unit: formatMoney(pNew),
      sub: formatMoney(subNew)
    },
    {
      label: it ? 'Libretti da rinnovare' : 'Libretas que se renuevan',
      qty: String(renCount),
      unit: formatMoney(pRen),
      sub: formatMoney(subRen)
    }
  ];

  tableRows.forEach((r, idx) => {
    const ry = curY + 55 + idx * 62;
    if (idx % 2 === 1) {
      c.fillStyle = '#F8FAFC';
      c.fillRect(padX + 1, ry, innerW - 2, 62);
    }
    c.strokeStyle = '#E2E8F0';
    c.beginPath();
    c.moveTo(padX, ry);
    c.lineTo(padX + innerW, ry);
    c.stroke();

    c.fillStyle = '#0F172A';
    c.font = '600 22px "Segoe UI", Arial, sans-serif';
    c.fillText(r.label, colConceptX, ry + 39);

    c.textAlign = 'right';
    c.font = '700 22px "Segoe UI", Arial, sans-serif';
    c.fillText(r.qty, colQtyX, ry + 39);
    c.fillStyle = '#475569';
    c.font = '500 21px "Segoe UI", Arial, sans-serif';
    c.fillText(r.unit, colPriceX, ry + 39);
    c.fillStyle = '#0F172A';
    c.font = '700 22px "Segoe UI", Arial, sans-serif';
    c.fillText(r.sub, colSubX, ry + 39);
    c.textAlign = 'left';
  });

  // Fila Total
  const totalRowY = curY + tableH - 76;
  c.fillStyle = '#0F172A';
  drawRoundedRect(c, padX + 12, totalRowY + 8, innerW - 24, 58, 12);
  c.fill();

  c.fillStyle = '#E2E8F0';
  c.font = '800 21px "Segoe UI", Arial, sans-serif';
  c.fillText(it ? 'TOTALE GENERALE' : 'TOTAL GENERAL', colConceptX + 8, totalRowY + 45);
  c.textAlign = 'right';
  c.fillStyle = '#FFFFFF';
  c.font = '800 28px "Segoe UI", Arial, sans-serif';
  c.fillText(formatMoney(grandTotal), colSubX - 8, totalRowY + 47);
  c.textAlign = 'left';

  // Bloque Notas
  curY += tableH + 26;
  c.fillStyle = '#FFFBEB';
  drawRoundedRect(c, padX, curY, innerW, notesBoxH, 16);
  c.fill();
  c.strokeStyle = '#FCD34D';
  c.lineWidth = 1.5;
  c.stroke();

  c.fillStyle = '#D97706';
  c.fillRect(padX, curY + 14, 7, notesBoxH - 28);

  c.fillStyle = '#92400E';
  c.font = '800 17px "Segoe UI", Arial, sans-serif';
  c.fillText(it ? 'NOTE (DA PAGARE / DOCUMENTI MANCANTI)' : 'NOTAS (PENDIENTES DE PAGO Y ENTREGA)', padX + 26, curY + 38);

  c.fillStyle = '#1E293B';
  c.font = '500 22px "Segoe UI", Arial, sans-serif';
  noteLines.forEach((line, idx) => {
    c.fillText(line, padX + 26, curY + 74 + idx * 32);
  });

  // Pie de página
  c.fillStyle = '#94A3B8';
  c.font = '500 16px "Segoe UI", Arial, sans-serif';
  c.fillText(`CHS Instructor · ${new Date().toISOString().slice(0, 10)}`, padX, H - 28);

  return canvas;
}

function base64ToUint8Array(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

/**
 * Empaqueta un HTMLCanvasElement en un archivo PDF 1.4 válido A4 sin dependencias externas.
 */
export function canvasToPdfBlob(canvas) {
  const dataUrl = canvas.toDataURL('image/jpeg', 0.92);
  const b64 = dataUrl.split(',')[1] || '';
  const imgBytes = base64ToUint8Array(b64);
  const W = canvas.width;
  const H = canvas.height;

  const pageW = 595.28;
  const pageH = 841.89;
  const margin = 24;
  const scale = Math.min((pageW - margin * 2) / W, (pageH - margin * 2) / H);
  const drawW = W * scale;
  const drawH = H * scale;
  const x = (pageW - drawW) / 2;
  const y = pageH - margin - drawH;

  const encoder = new TextEncoder();
  const contentStr = `q\n${drawW.toFixed(2)} 0 0 ${drawH.toFixed(2)} ${x.toFixed(2)} ${y.toFixed(2)} cm\n/Im0 Do\nQ\n`;
  const contentBytes = encoder.encode(contentStr);

  const chunks = [];
  const offsets = [0];
  let pos = 0;

  const pushBytes = (u8) => {
    chunks.push(u8);
    pos += u8.length;
  };
  const pushText = (str) => pushBytes(encoder.encode(str));

  pushText('%PDF-1.4\n');
  pushBytes(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

  offsets[1] = pos;
  pushText('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

  offsets[2] = pos;
  pushText('2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n');

  offsets[3] = pos;
  pushText(
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.28 841.89] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>\nendobj\n'
  );

  offsets[4] = pos;
  pushText(
    `4 0 obj\n<< /Type /XObject /Subtype /Image /Width ${W} /Height ${H} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${imgBytes.length} >>\nstream\n`
  );
  pushBytes(imgBytes);
  pushText('\nendstream\nendobj\n');

  offsets[5] = pos;
  pushText(`5 0 obj\n<< /Length ${contentBytes.length} >>\nstream\n`);
  pushBytes(contentBytes);
  pushText('\nendstream\nendobj\n');

  const xrefPos = pos;
  let xrefStr = 'xref\n0 6\n0000000000 65535 f \n';
  for (let i = 1; i <= 5; i++) {
    xrefStr += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  xrefStr += `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  pushText(xrefStr);

  return new Blob(chunks, { type: 'application/pdf' });
}

function canvasToPngBlob(canvas) {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => {
      if (blob) return resolve(blob);
      const dataUrl = canvas.toDataURL('image/png');
      const b64 = dataUrl.split(',')[1] || '';
      resolve(new Blob([base64ToUint8Array(b64)], { type: 'image/png' }));
    }, 'image/png');
  });
}

/**
 * Abre el modal visual del Resumen Ejecutivo de Examen (Imagen PNG + PDF real + Notas cortas).
 */
export function openExamSummaryModal(examData, ctx) {
  if (!examData) return;
  const isAsd = isFeatureEnabled('asdCompliance');
  const instructorName = getProfile().displayName || 'Instructor ITFU';
  const cur = getCurrencySymbol();

  const model = buildExecutiveReportDefaults(examData, { isAsd, lang: 'es' });
  const rawDate = String(model.fecha || new Date().toISOString().slice(0, 10)).replace(/[^0-9A-Za-z_-]+/g, '-');
  const baseFile = `resumen_examen_${rawDate || 'activo'}`;

  const modalHtml = `
    <div class="form-stack">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
        <span class="hint" style="margin:0;">${tr('Vista previa lista para mandar o guardar', 'Anteprima pronta da inviare o salvare')}</span>
        <div style="display:flex;gap:4px;">
          <button type="button" class="btn btn-sm btn-primary" data-exsum-lang="es">Español</button>
          <button type="button" class="btn btn-sm btn-outline" data-exsum-lang="it">Italiano</button>
        </div>
      </div>

      <div style="border:1px solid var(--border);border-radius:14px;overflow:hidden;background:#fff;">
        <img id="exsum-preview-img" alt="Resumen de examen" style="display:block;width:100%;height:auto;">
      </div>

      <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;">
        <button type="button" id="exsum-dl-png" class="btn btn-primary">🖼️ ${tr('Descargar Imagen', 'Scarica Immagine')}</button>
        <button type="button" id="exsum-dl-pdf" class="btn btn-danger">📄 ${tr('Descargar PDF', 'Scarica PDF')}</button>
      </div>

      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <button type="button" id="exsum-share-btn" class="btn btn-success btn-sm" style="flex:1;">📤 ${tr('Compartir / WhatsApp', 'Condividi / WhatsApp')}</button>
        <button type="button" id="exsum-copy-txt" class="btn btn-outline btn-sm" style="flex:1;">📋 ${tr('Copiar texto', 'Copia testo')}</button>
      </div>

      <details style="border:1px solid var(--border);border-radius:12px;padding:10px 12px;">
        <summary style="cursor:pointer;font-weight:700;font-size:0.86rem;">✏️ ${tr('Ajustar cantidades, precios o notas', 'Modifica quantità, prezzi o note')}</summary>
        <div class="form-stack" style="margin-top:10px;">
          <div class="grid-2">
            <div class="field">
              <label for="exsum-q-ex">${tr('Exámenes (pagos)', 'Esami (pagati)')}</label>
              <input id="exsum-q-ex" type="number" min="0" step="1" value="${model.examenes}">
            </div>
            <div class="field">
              <label for="exsum-p-ex">${tr('Precio examen', 'Prezzo esame')} (${esc(cur)})</label>
              <input id="exsum-p-ex" type="number" min="0" step="0.01" value="${model.precioExamen}">
            </div>
          </div>
          <div class="grid-2">
            <div class="field">
              <label for="exsum-q-free">${tr('Alumnos libres', 'Allievi esenti/libri')}</label>
              <input id="exsum-q-free" type="number" min="0" step="1" value="${model.libres}">
            </div>
            <div class="field">
              <label>${tr('Total presentados', 'Totale iscritti')}</label>
              <input id="exsum-q-tot" type="text" value="${model.examenes + model.libres}" readonly>
            </div>
          </div>
          <div class="grid-2">
            <div class="field">
              <label for="exsum-q-new">${tr('Libretas nuevas', 'Libretti nuovi')}</label>
              <input id="exsum-q-new" type="number" min="0" step="1" value="${model.libretasNuevas}">
            </div>
            <div class="field">
              <label for="exsum-p-new">${tr('Precio libreta nueva', 'Prezzo libretto nuovo')} (${esc(cur)})</label>
              <input id="exsum-p-new" type="number" min="0" step="0.01" value="${model.precioLibretaNueva}">
            </div>
          </div>
          <div class="grid-2">
            <div class="field">
              <label for="exsum-q-ren">${tr('Libretas que se renuevan', 'Rinnovi libretto')}</label>
              <input id="exsum-q-ren" type="number" min="0" step="1" value="${model.libretasRenovar}">
            </div>
            <div class="field">
              <label for="exsum-p-ren">${tr('Precio renovación', 'Prezzo rinnovo')} (${esc(cur)})</label>
              <input id="exsum-p-ren" type="number" min="0" step="0.01" value="${model.precioRenovacion}">
            </div>
          </div>
          <div class="field">
            <label for="exsum-notes">${tr('Notas (quién falta pagar o entregar cosas)', 'Note (chi deve pagare o consegnare documenti)')}</label>
            <textarea id="exsum-notes" class="wa-textarea" rows="4">${esc(model.notas)}</textarea>
          </div>
          <button type="button" id="exsum-dl-csv" class="btn btn-outline btn-sm">${tr('Exportar tabla completa (.csv para Excel)', 'Esporta tabella completa (.csv per Excel)')}</button>
        </div>
      </details>
    </div>
  `;

  ctx.openModal(`📊 ${tr('Resumen de Examen', 'Riepilogo Esame')}`, modalHtml, (modalEl) => {
    let activeCanvas = null;
    const imgEl = modalEl.querySelector('#exsum-preview-img');
    const qExEl = modalEl.querySelector('#exsum-q-ex');
    const pExEl = modalEl.querySelector('#exsum-p-ex');
    const qFreeEl = modalEl.querySelector('#exsum-q-free');
    const qTotEl = modalEl.querySelector('#exsum-q-tot');
    const qNewEl = modalEl.querySelector('#exsum-q-new');
    const pNewEl = modalEl.querySelector('#exsum-p-new');
    const qRenEl = modalEl.querySelector('#exsum-q-ren');
    const pRenEl = modalEl.querySelector('#exsum-p-ren');
    const notesEl = modalEl.querySelector('#exsum-notes');
    let customNotesEdited = false;

    const refreshPreview = () => {
      model.examenes = Math.max(0, Number(qExEl?.value || 0));
      model.precioExamen = Math.max(0, Number(pExEl?.value || 0));
      model.libres = Math.max(0, Number(qFreeEl?.value || 0));
      model.libretasNuevas = Math.max(0, Number(qNewEl?.value || 0));
      model.precioLibretaNueva = Math.max(0, Number(pNewEl?.value || 0));
      model.libretasRenovar = Math.max(0, Number(qRenEl?.value || 0));
      model.precioRenovacion = Math.max(0, Number(pRenEl?.value || 0));
      model.notas = notesEl?.value ?? model.notas;
      if (qTotEl) qTotEl.value = String(model.examenes + model.libres);

      writeSummaryPrefs({
        precioExamen: model.precioExamen,
        precioLibretaNueva: model.precioLibretaNueva,
        precioRenovacion: model.precioRenovacion
      });

      activeCanvas = renderExecutiveExamCanvas(model, instructorName);
      if (imgEl) imgEl.src = activeCanvas.toDataURL('image/png');
    };

    refreshPreview();

    [qExEl, pExEl, qFreeEl, qNewEl, pNewEl, qRenEl, pRenEl].forEach((el) => {
      el?.addEventListener('input', refreshPreview);
    });
    notesEl?.addEventListener('input', () => {
      customNotesEdited = true;
      refreshPreview();
    });

    modalEl.querySelectorAll('[data-exsum-lang]').forEach((btn) => {
      btn.addEventListener('click', () => {
        playTap();
        const nextLang = btn.getAttribute('data-exsum-lang') || 'es';
        model.lang = nextLang;
        modalEl.querySelectorAll('[data-exsum-lang]').forEach((b) => {
          const active = b.getAttribute('data-exsum-lang') === nextLang;
          b.classList.toggle('btn-primary', active);
          b.classList.toggle('btn-outline', !active);
        });
        if (!customNotesEdited && notesEl) {
          notesEl.value = buildExamPendingNotes(examData, { isAsd, lang: nextLang });
        }
        refreshPreview();
      });
    });

    modalEl.querySelector('#exsum-dl-png')?.addEventListener('click', async () => {
      playTap();
      try {
        const blob = await canvasToPngBlob(activeCanvas);
        triggerBlobDownload(`${baseFile}.png`, blob);
        playSuccess();
        ctx.toast(tr(`Imagen descargada: ${baseFile}.png`, `Immagine scaricata: ${baseFile}.png`), 'ok');
      } catch (err) {
        playError();
        ctx.toast(err.message || tr('No se pudo generar la imagen.', 'Impossibile generare l\'immagine.'), 'err');
      }
    });

    modalEl.querySelector('#exsum-dl-pdf')?.addEventListener('click', () => {
      playTap();
      try {
        const pdfBlob = canvasToPdfBlob(activeCanvas);
        triggerBlobDownload(`${baseFile}.pdf`, pdfBlob);
        playSuccess();
        ctx.toast(tr(`PDF descargado: ${baseFile}.pdf`, `PDF scaricato: ${baseFile}.pdf`), 'ok');
      } catch (err) {
        playError();
        ctx.toast(err.message || tr('No se pudo generar el PDF.', 'Impossibile generare il PDF.'), 'err');
      }
    });

    modalEl.querySelector('#exsum-share-btn')?.addEventListener('click', async () => {
      playTap();
      const shortTxt = buildShortExecutiveText(model);
      try {
        const blob = await canvasToPngBlob(activeCanvas);
        const file = new File([blob], `${baseFile}.png`, { type: 'image/png' });
        if (navigator.canShare?.({ files: [file] })) {
          await navigator.share({
            files: [file],
            title: model.evento,
            text: shortTxt
          });
          playSuccess();
          return;
        }
      } catch (_) {}
      window.open(`https://wa.me/?text=${encodeURIComponent(shortTxt)}`, '_blank', 'noopener');
    });

    modalEl.querySelector('#exsum-copy-txt')?.addEventListener('click', async () => {
      playTap();
      const shortTxt = buildShortExecutiveText(model);
      try {
        if (navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(shortTxt);
          playSuccess();
          ctx.toast(tr('Resumen copiado.', 'Riepilogo copiato.'), 'ok');
          return;
        }
      } catch (_) {}
      ctx.toast(tr('No se pudo copiar automáticamente.', 'Impossibile copiare automaticamente.'), 'warn');
    });

    modalEl.querySelector('#exsum-dl-csv')?.addEventListener('click', () => {
      playTap();
      const res = downloadExamCsv(examData, { isAsd });
      playSuccess();
      ctx.toast(
        tr(
          `CSV descargado: ${res.filename} (${res.candidatesCount} postulantes).`,
          `CSV scaricato: ${res.filename} (${res.candidatesCount} candidati).`
        ),
        'ok'
      );
    });
  });
}

function formatAsdStatusLabel(c) {
  const status = c.asd?.status;
  if (status === 'ok') return 'OK';
  if (status === 'pending') return `${tr('Pendiente', 'In attesa')}${c.asd?.motivo ? ` (${c.asd.motivo})` : ''}`;
  return tr('Sin conexión', 'Non verificato');
}

function formatResultLabel(aprobado) {
  if (aprobado === 'SÍ') return tr('Aprobado (SÍ)', 'Promosso (SÌ)');
  if (aprobado === 'NO') return tr('No Aprobado (NO)', 'Non Promosso (NO)');
  return tr('Pendiente', 'In attesa');
}

/**
 * Descarga un archivo CSV completo con resumen del examen, candidatos, gastos y aranceles visibles.
 */
export function downloadExamCsv(examData, opts = {}) {
  const isAsd = opts.isAsd ?? isFeatureEnabled('asdCompliance');
  const cur = opts.currencySymbol || getCurrencySymbol();
  const s = normalizeExamSummary(examData);
  const rawDate = String(s.ev.fecha || new Date().toISOString().slice(0, 10)).replace(/[^0-9A-Za-z_-]+/g, '-');
  const filename = `chs_examen_${rawDate || 'activo'}.csv`;

  const rows = [
    [tr('=== RESUMEN DEL EXAMEN ===', '=== RIEPILOGO ESAME ===')],
    [tr('Campo', 'Campo'), tr('Valor', 'Valore')],
    [tr('Evento', 'Evento'), s.ev.evento || '—'],
    [tr('Fecha', 'Data'), s.ev.fecha || '—'],
    ['Sede', s.ev.sede || '—'],
    [tr('Estado', 'Stato'), s.ev.estado || '—'],
    [tr('Total Postulantes', 'Totale Candidati'), s.totalCandidatos],
    [tr('Pagados', 'Pagati'), s.pagados],
    [tr('Pendientes de Pago', 'Da Pagare'), s.pendientesPago],
    [tr('Aprobados', 'Promossi'), s.aprobados],
    [tr('No Aprobados', 'Non Promossi'), s.noAprobados],
    [tr('Pendientes Resultado', 'Esito In Attesa'), s.pendientesRes],
    [`${tr('Recaudado', 'Incassato')} (${cur})`, s.recaudado],
    [`${tr('Total Gastos', 'Totale Spese')} (${cur})`, s.totalGastos],
    [`${tr('Neto Estimado', 'Netto Stimato')} (${cur})`, s.neto]
  ];

  if (s.miParticipacion) {
    rows.push(
      [tr('Alumnos Comisionables', 'Allievi Commissionabili'), s.miParticipacion.comisionables ?? 0],
      [tr('Alumnos Libres', 'Allievi Esenti'), s.miParticipacion.libres ?? 0],
      [`${tr('Mi Participación', 'Mia Quota')} (%)`, s.miParticipacion.miPorcentaje ?? 0],
      [`${tr('Mi Participación Estimada', 'Mia Quota Stimata')} (${cur})`, s.miParticipacion.miComisionEstimadaARS ?? 0]
    );
  }

  rows.push([], [tr('=== CANDIDATOS ===', '=== CANDIDATI ===')]);

  const candHeaders = [
    '#',
    'ID',
    tr('Alumno', 'Allievo'),
    'Sede',
    tr('Grupo / Horario', 'Gruppo / Orario'),
    tr('Grado Actual', 'Grado Attuale'),
    tr('Grado Aspira', 'Grado Successivo'),
    tr('Clases Reg.', 'Lezioni Reg.'),
    tr('Planilla', 'Lista'),
    tr('Pagado', 'Pagato'),
    `${tr('Importe', 'Importo')} (${cur})`,
    tr('Resultado', 'Esito'),
    ...(isAsd
      ? ['Passaporto (+30)', 'Stato Passaporto', 'ASD', 'Certificato OK', 'Seguro UISP', 'Firma Cartacea', 'Domanda ID']
      : ['Cuota Estado', 'Apto Médico', 'Libreta ITFU', 'Ficha DNI/OS OK']),
    tr('Notas', 'Note')
  ];
  rows.push(candHeaders);

  s.cands.forEach((c, idx) => {
    const isOkFicha = c.dniOk && c.obraSocialOk;
    rows.push([
      idx + 1,
      c.idAlumno || '',
      c.alumno || '',
      c.sede || '',
      c.grupo || '',
      c.gradoActual || '',
      c.gradoAspira || '',
      c.clases ?? '',
      c.planilla || 'NO',
      c.pagado || 'NO',
      Number(c.total || 0),
      formatResultLabel(c.aprobado),
      ...(isAsd
        ? [
            c.passaporto || 'NO',
            c.passaportoStu || '',
            formatAsdStatusLabel(c),
            c.certOk ? tr('SÍ', 'SÌ') : 'NO',
            c.seguroUisp || '',
            c.firmaCartacea || 'NO',
            c.domanda?.domandaId || ''
          ]
        : [
            c.cuotaEstado || '',
            c.aptoMedico || (c.certOk ? 'OK' : 'Pendiente'),
            c.libretaEstado || '',
            c.dniOk !== undefined ? (isOkFicha ? 'OK' : 'Incompleta') : ''
          ]),
      c.notas || ''
    ]);
  });

  rows.push([], [tr('=== GASTOS DEL EXAMEN ===', '=== SPESE ESAME ===')]);
  rows.push([tr('Concepto', 'Causale'), tr('Categoría', 'Categoria'), `${tr('Costo', 'Costo')} (${cur})`, tr('Notas', 'Note')]);
  if (s.gastos.length) {
    for (const g of s.gastos) {
      rows.push([g.concepto || '', g.categoria || '', Number(g.costo || 0), g.notas || '']);
    }
  } else {
    rows.push([tr('Sin gastos registrados', 'Nessuna spesa registrata'), '', 0, '']);
  }
  rows.push([tr('TOTAL GASTOS', 'TOTALE SPESE'), '', s.totalGastos, '']);

  if (!isAsd && s.visibleTariffs.length) {
    rows.push([], ['=== ARANCELES / PARTICIPACIÓN ===']);
    rows.push(['Título', `Arancel Público (${cur})`, 'Mi %', `Comisión Unitaria (${cur})`, 'Notas']);
    for (const t of s.visibleTariffs) {
      rows.push([t.title || '', Number(t.publicArancelARS || 0), Number(t.miPorcentaje || 0), Number(t.miComisionUnitariaARS || 0), t.notes || '']);
    }
  }

  downloadCsvRows(filename, rows);
  return {
    filename,
    candidatesCount: s.cands.length,
    expensesCount: s.gastos.length
  };
}
