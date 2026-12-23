import { callApi, generateReqId, isOfflineEffective } from './api.js';
import { renderBeltBadge } from './belts.js';
import { callContextualAi, openQuickRedAiConnectModal } from './contextualAi.js';
import { isIt, tr } from './i18n.js';
import {
  ITFU_BELT_OPTIONS,
  aiRowsToWorkbook,
  compressImageFile,
  extractStudentsFromVoice
} from './photoImport.js';
import { getCurrencySymbol, getProfile, isArsProfile, isFeatureEnabled, isUsted } from './profile.js';
import { playError, playSuccess, playTap } from './sound.js';
import {
  IMPORT_FIELDS,
  autoDetectMapping,
  buildImportPreview,
  generateTemplateCsv,
  parseDelimitedText,
  parseSpreadsheetFile
} from './spreadsheetParser.js';
import { getConfig } from './storage.js';

function esc(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function downloadCsvFile(filename, content) {
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function openStudentImportModal(
  ctx,
  {
    sedes = [],
    groups = [],
    existingStudents = [],
    onImported,
    initialTab = 'file',
    preloadedWorkbook = null,
    preloadedSourceName = '',
    preloadedReview = null
  } = {}
) {
  const usted = isUsted();
  const profile = getProfile();
  const ars = isArsProfile();
  const currencyLabel = profile.currency || (ars ? 'ARS' : 'EUR');
  const defaultCuotaInit = ars ? 35000 : 50;
  const availableSedes = sedes.length ? sedes : ['Sede Principal'];
  const availableGroups = Array.isArray(groups) ? groups : [];
  const startTab = ['file', 'photo', 'voice'].includes(initialTab) ? initialTab : 'file';

  const state = {
    step: 1, // 1: origen, 'review': revisión IA/voz, 2: mapeo y vista previa, 3: resultado
    sourceTab: startTab,
    sourceName: '',
    sheets: [],
    activeSheetIndex: 0,
    headerRowIndex: 0,
    hasHeader: true,
    mapping: [],
    defaultSede: availableGroups[0]?.sede || availableSedes[0] || 'Sede Principal',
    defaultTurno: availableGroups[0]?.id || '',
    defaultCuota: defaultCuotaInit,
    skipDuplicates: true,
    pasteValue: '',
    photoDocType: 'lista',
    photos: [],
    voiceText: '',
    listening: false,
    aiOrigin: 'photo',
    aiRows: [],
    aiWarnings: [],
    aiEngine: '',
    busyText: '',
    errorMsg: '',
    importing: false,
    progressText: '',
    result: null
  };

  let recognition = null;
  let modalObserver = null;

  function stopVoiceRecognition() {
    state.listening = false;
    if (recognition) {
      try {
        recognition.abort();
      } catch (_) {}
      recognition = null;
    }
  }

  function applyParsedWorkbook(parsed, sourceName) {
    state.sheets = parsed.sheets || [];
    state.activeSheetIndex = Math.min(parsed.activeSheetIndex || 0, Math.max(0, state.sheets.length - 1));
    state.sourceName = sourceName || 'Planilla';
    state.errorMsg = '';
    initSheetMapping();
    state.step = 2;
  }

  function initSheetMapping() {
    const sheet = state.sheets[state.activeSheetIndex];
    const rows = sheet?.rows || [];
    const det = autoDetectMapping(rows);
    state.headerRowIndex = det.headerRowIndex;
    state.hasHeader = det.hasHeader;
    state.mapping = det.mapping;
  }

  function countDoubts() {
    return state.aiRows.reduce((sum, r) => sum + (Array.isArray(r.dudosos) ? r.dudosos.length : 0), 0);
  }

  function renderStep1Html() {
    const offline = isOfflineEffective() && getConfig().mode !== 'demo';
    const subtabsHtml = `
      <div class="subtabs" role="tablist" aria-label="Origen de importación">
        <button type="button" class="subtab-btn ${state.sourceTab === 'file' ? 'active' : ''}" data-source-tab="file">📄 Excel / CSV</button>
        <button type="button" class="subtab-btn ${state.sourceTab === 'photo' ? 'active' : ''}" data-source-tab="photo">📷 Foto (IA)</button>
        <button type="button" class="subtab-btn ${state.sourceTab === 'voice' ? 'active' : ''}" data-source-tab="voice">🎤 Por voz</button>
      </div>
    `;

    if (state.sourceTab === 'photo') {
      const photoNotice = usted
        ? 'Suba hasta 5 fotos de una lista o fichas. La imagen se usa solo para leer los datos y no queda guardada; luego podrá revisar y corregir fila por fila.'
        : 'Subí hasta 5 fotos de una lista o fichas. La imagen se usa solo para leer los datos y no queda guardada; después podés revisar y corregir fila por fila.';
      const thumbsHtml = state.photos.length
        ? `<div class="photo-thumb-strip">
             ${state.photos
               .map(
                 (p, idx) => `
               <div class="photo-thumb-item">
                 <img src="${esc(p.dataUrl)}" alt="Foto ${idx + 1}">
                 <button type="button" class="photo-thumb-remove" data-remove-photo="${esc(p.id)}" aria-label="Quitar foto">×</button>
               </div>`
               )
               .join('')}
           </div>`
        : '';

      return `
        <div class="form-stack">
          ${subtabsHtml}
          <div class="alert-box alert-blue" style="margin:0;font-size:0.84rem;">
            ${esc(photoNotice)}
          </div>
          ${offline ? `<div class="alert-box alert-amber" style="margin:0;">La lectura de fotos con IA requiere conexión a internet.</div>` : ''}
          ${state.errorMsg ? `<div class="alert-box alert-red" style="margin:0;">${esc(state.errorMsg)}</div>` : ''}

          <div class="field">
            <label for="import-photo-doctype">¿Qué muestra la foto?</label>
            <select id="import-photo-doctype">
              <option value="lista" ${state.photoDocType === 'lista' ? 'selected' : ''}>Lista o planilla (varios alumnos)</option>
              <option value="ficha" ${state.photoDocType === 'ficha' ? 'selected' : ''}>Ficha individual (1 alumno por foto)</option>
            </select>
          </div>

          <div class="grid-2">
            <label class="btn btn-outline btn-sm" style="position:relative;overflow:hidden;cursor:pointer;">
              📸 Sacar foto
              <input id="import-camera-input" type="file" accept="image/*" capture="environment" style="position:absolute;inset:0;opacity:0;cursor:pointer;">
            </label>
            <label class="btn btn-outline btn-sm" style="position:relative;overflow:hidden;cursor:pointer;">
              🖼️ Elegir fotos (${state.photos.length}/5)
              <input id="import-gallery-input" type="file" accept="image/*" multiple style="position:absolute;inset:0;opacity:0;cursor:pointer;">
            </label>
          </div>

          ${thumbsHtml}

          <button type="button" id="import-photo-read-btn" class="btn btn-primary btn-lg" ${!state.photos.length || Boolean(state.busyText) || offline ? 'disabled' : ''}>
            ${state.busyText ? esc(state.busyText) : `✨ Leer ${state.photos.length || ''} foto${state.photos.length === 1 ? '' : 's'} con IA`}
          </button>
        </div>
      `;
    }

    if (state.sourceTab === 'voice') {
      const voiceIntro = usted
        ? 'Dicte uno o varios alumnos seguidos con nombre, grado y teléfono. Podrá editar todo antes de guardar.'
        : 'Dictá uno o varios alumnos seguidos con nombre, grado y teléfono. Después podés editar todo antes de guardar.';
      return `
        <div class="form-stack">
          ${subtabsHtml}
          <div class="alert-box alert-blue" style="margin:0;font-size:0.84rem;">
            ${esc(voiceIntro)}
          </div>
          ${state.errorMsg ? `<div class="alert-box alert-red" style="margin:0;">${esc(state.errorMsg)}</div>` : ''}

          <button type="button" id="import-voice-mic-btn" class="btn ${state.listening ? 'btn-danger is-listening' : 'btn-outline'} btn-lg voice-mic-btn">
            ${state.listening ? '⏹ Detener dictado' : '🎤 Empezar a dictar'}
          </button>

          <div class="field">
            <label for="import-voice-text">Texto dictado (editable)</label>
            <textarea id="import-voice-text" rows="5" placeholder="Ej: Lucas Pérez, 8° Gup, tel 2615551234, turno infantil. Siguiente: Sofía Gómez, cinturón blanco, tel 2614449876.">${esc(state.voiceText)}</textarea>
          </div>

          <button type="button" id="import-voice-parse-btn" class="btn btn-primary btn-lg" ${Boolean(state.busyText) ? 'disabled' : ''}>
            ${state.busyText ? esc(state.busyText) : '✨ Interpretar dictado'}
          </button>
        </div>
      `;
    }

    const intro = usted
      ? 'Suba su Excel (.xlsx), archivo .csv o pegue la tabla directamente desde Google Sheets o Excel.'
      : 'Subí tu Excel (.xlsx), archivo .csv o pegá la tabla directamente desde Google Sheets o Excel.';
    const pasteHint = usted
      ? 'Seleccione las celdas en Excel / Sheets, copie y pegue aquí:'
      : 'Seleccioná las celdas en Excel / Sheets, copiá y pegá acá:';

    return `
      <div class="form-stack">
        ${subtabsHtml}
        <div class="alert-box alert-blue" style="margin:0;">
          ${esc(intro)}<br>
          <small>El archivo se procesa en este dispositivo; luego podrá revisar la vista previa antes de guardar.</small>
        </div>

        ${state.errorMsg ? `<div class="alert-box alert-red" style="margin:0;">${esc(state.errorMsg)}</div>` : ''}

        <label class="import-dropzone" for="import-file-input">
          <strong>📄 Elegir archivo .xlsx o .csv</strong>
          <span>Excel moderno (.xlsx), CSV o TSV exportado</span>
          <input id="import-file-input" type="file" accept=".xlsx,.csv,.tsv,.txt">
        </label>

        <div class="field">
          <label for="import-paste-area">${esc(pasteHint)}</label>
          <textarea id="import-paste-area" rows="4" placeholder="Apellido&#9;Nombre&#9;Grado&#9;Teléfono&#9;DNI&#10;Pérez&#9;Lucas&#9;8° Gup&#9;2615551234&#9;45123456">${esc(state.pasteValue)}</textarea>
        </div>

        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button type="button" id="import-parse-paste-btn" class="btn btn-primary" style="flex:1;min-width:170px;">Analizar filas pegadas</button>
          <button type="button" id="import-template-btn" class="btn btn-outline btn-sm">⬇ Planilla modelo (.csv)</button>
        </div>
      </div>
    `;
  }

  function renderReviewHtml() {
    const doubtsCount = countDoubts();
    const beltSelectList = (current) => {
      const list = ITFU_BELT_OPTIONS.includes(current) ? ITFU_BELT_OPTIONS : [current, ...ITFU_BELT_OPTIONS].filter(Boolean);
      return list.map((b) => `<option value="${esc(b)}" ${b === current ? 'selected' : ''}>${esc(b)}</option>`).join('');
    };

    const cardsHtml = state.aiRows.length
      ? state.aiRows
          .map((row, idx) => {
            const dudas = new Set(Array.isArray(row.dudosos) ? row.dudosos : []);
            const hasExtra = Boolean(row.sede || row.turno || row.tutor || row.tutorTelefono || row.email || row.noteFamiglia);
            const doubtInputCls = (k) => `ai-review-input${dudas.has(k) ? ' is-doubt' : ''}`;
            const doubtTag = (k) => (dudas.has(k) ? '<span class="doubt-pill">Revisar</span>' : '');
            return `
              <div class="ai-review-card" data-row-idx="${idx}">
                <div class="ai-review-head">
                  <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                    <strong>#${idx + 1}</strong>
                    <span class="ai-review-belt">${renderBeltBadge(row.grado || '10° Gup (Blanco)')}</span>
                  </div>
                  <button type="button" class="btn btn-outline btn-sm" data-del-ai-row="${idx}" aria-label="Quitar alumno">🗑️</button>
                </div>

                <div class="grid-2">
                  <div class="field">
                    <label>Apellido ${doubtTag('apellido')}</label>
                    <input type="text" class="${doubtInputCls('apellido')}" data-ai-field="apellido" data-row-idx="${idx}" value="${esc(row.apellido || '')}">
                  </div>
                  <div class="field">
                    <label>Nombre ${doubtTag('nombre')}</label>
                    <input type="text" class="${doubtInputCls('nombre')}" data-ai-field="nombre" data-row-idx="${idx}" value="${esc(row.nombre || '')}">
                  </div>
                </div>

                <div class="grid-2">
                  <div class="field">
                    <label>Grado ${doubtTag('grado')}</label>
                    <select class="${doubtInputCls('grado')}" data-ai-field="grado" data-row-idx="${idx}">
                      ${beltSelectList(row.grado || '10° Gup (Blanco)')}
                    </select>
                  </div>
                  <div class="field">
                    <label>Teléfono ${doubtTag('cellulare')}</label>
                    <input type="tel" class="${doubtInputCls('cellulare')}" data-ai-field="cellulare" data-row-idx="${idx}" value="${esc(row.cellulare || '')}">
                  </div>
                </div>

                <div class="grid-2">
                  <div class="field">
                    <label>DNI ${doubtTag('dni')}</label>
                    <input type="text" class="${doubtInputCls('dni')}" data-ai-field="dni" data-row-idx="${idx}" value="${esc(row.dni || '')}">
                  </div>
                  <div class="field">
                    <label>F. Nac. ${doubtTag('dataDiNascita')}</label>
                    <input type="text" class="${doubtInputCls('dataDiNascita')}" data-ai-field="dataDiNascita" data-row-idx="${idx}" placeholder="dd/MM/yyyy" value="${esc(row.dataDiNascita || '')}">
                  </div>
                </div>

                <details class="import-map-box" ${hasExtra ? 'open' : ''}>
                  <summary>Más campos (Sede, Turno, Tutor, Email, Notas)</summary>
                  <div class="form-stack" style="margin-top:8px;">
                    <div class="grid-2">
                      <div class="field">
                        <label>Sede ${doubtTag('sede')}</label>
                        <input type="text" class="${doubtInputCls('sede')}" data-ai-field="sede" data-row-idx="${idx}" value="${esc(row.sede || '')}">
                      </div>
                      <div class="field">
                        <label>Turno ${doubtTag('turno')}</label>
                        <input type="text" class="${doubtInputCls('turno')}" data-ai-field="turno" data-row-idx="${idx}" value="${esc(row.turno || '')}">
                      </div>
                    </div>
                    <div class="grid-2">
                      <div class="field">
                        <label>Tutor ${doubtTag('tutor')}</label>
                        <input type="text" class="${doubtInputCls('tutor')}" data-ai-field="tutor" data-row-idx="${idx}" value="${esc(row.tutor || '')}">
                      </div>
                      <div class="field">
                        <label>Tel. Tutor ${doubtTag('tutorTelefono')}</label>
                        <input type="tel" class="${doubtInputCls('tutorTelefono')}" data-ai-field="tutorTelefono" data-row-idx="${idx}" value="${esc(row.tutorTelefono || '')}">
                      </div>
                    </div>
                    <div class="grid-2">
                      <div class="field">
                        <label>Correo ${doubtTag('email')}</label>
                        <input type="email" class="${doubtInputCls('email')}" data-ai-field="email" data-row-idx="${idx}" value="${esc(row.email || '')}">
                      </div>
                      <div class="field">
                        <label>Notas ${doubtTag('noteFamiglia')}</label>
                        <input type="text" class="${doubtInputCls('noteFamiglia')}" data-ai-field="noteFamiglia" data-row-idx="${idx}" value="${esc(row.noteFamiglia || '')}">
                      </div>
                    </div>
                  </div>
                </details>
              </div>
            `;
          })
          .join('')
      : `<div class="alert-box alert-amber" style="margin:0;">No se detectaron alumnos. Tocá "+ Agregar alumno manualmente" o volvé para reintentar.</div>`;

    const refPhotosHtml =
      state.aiOrigin === 'photo' && state.photos.length
        ? `<details class="import-map-box">
             <summary>Ver fotos originales (${state.photos.length})</summary>
             <div class="photo-thumb-strip" style="margin-top:8px;">
               ${state.photos.map((p, i) => `<div class="photo-thumb-item"><img src="${esc(p.dataUrl)}" alt="Original ${i + 1}"></div>`).join('')}
             </div>
           </details>`
        : '';

    return `
      <div class="form-stack">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
          <span class="hint">
            <strong>${state.aiOrigin === 'voice' ? '🎤 Dictado por voz' : '📷 Lectura de foto'}:</strong>
            ${state.aiRows.length} alumno${state.aiRows.length === 1 ? '' : 's'}
            · <span id="ai-doubt-counter">${doubtsCount > 0 ? `${doubtsCount} dato${doubtsCount === 1 ? '' : 's'} para revisar` : 'Todo revisado'}</span>
          </span>
          <button type="button" id="ai-review-back-btn" class="btn btn-outline btn-sm">← Volver</button>
        </div>

        ${
          state.aiWarnings.length
            ? `<div class="alert-box alert-amber" style="margin:0;font-size:0.82rem;">${state.aiWarnings.map((w) => esc(w)).join('<br>')}</div>`
            : ''
        }

        ${refPhotosHtml}

        <div class="form-stack">${cardsHtml}</div>

        <button type="button" id="ai-add-row-btn" class="btn btn-outline btn-sm">+ Agregar alumno manualmente</button>

        <button type="button" id="ai-continue-btn" class="btn btn-primary btn-lg" ${state.aiRows.length ? '' : 'disabled'}>
          Continuar a vista previa (${state.aiRows.length}) →
        </button>
      </div>
    `;
  }

  function renderModal() {
    let bodyHtml = '';

    if (state.step === 1) {
      bodyHtml = renderStep1Html();
    } else if (state.step === 'review') {
      bodyHtml = renderReviewHtml();
    } else if (state.step === 2) {
      const sheet = state.sheets[state.activeSheetIndex] || { name: 'Datos', rows: [] };
      const rows = sheet.rows || [];
      const headerRow = rows[state.headerRowIndex] || [];
      const sampleRow = rows[state.hasHeader ? state.headerRowIndex + 1 : state.headerRowIndex] || [];
      const colCount = Math.max(state.mapping.length, headerRow.length, sampleRow.length);

      const preview = buildImportPreview(rows, {
        headerRowIndex: state.headerRowIndex,
        hasHeader: state.hasHeader,
        mapping: state.mapping,
        defaultSede: state.defaultSede,
        defaultTurno: state.defaultTurno,
        defaultCuota: state.defaultCuota,
        skipDuplicates: state.skipDuplicates,
        existingStudents
      });

      const hasNameMapped = state.mapping.some((m) => m === 'cognomeNome' || m === 'apellido' || m === 'nombre');
      const canSubmit = !state.importing && hasNameMapped && preview.toImport.length > 0;

      const sheetSelectHtml =
        state.sheets.length > 1
          ? `<div class="field">
               <label for="import-sheet-sel">Pestaña del Excel</label>
               <select id="import-sheet-sel">
                 ${state.sheets.map((sh, i) => `<option value="${i}" ${i === state.activeSheetIndex ? 'selected' : ''}>${esc(sh.name)} (${sh.rows.length} filas)</option>`).join('')}
               </select>
             </div>`
          : '';

      const turnoFieldHtml = availableGroups.length
        ? `<select id="import-def-turno">
             ${availableGroups.map((g) => `<option value="${esc(g.id)}" ${state.defaultTurno === g.id ? 'selected' : ''}>${esc(g.label)} · ${esc(g.sede)}</option>`).join('')}
           </select>`
        : `<input id="import-def-turno" type="text" value="${esc(state.defaultTurno)}" placeholder="Ej: Infantil / Adultos">`;

      const mapRowsHtml = Array.from({ length: colCount }, (_, c) => {
        const colTitle = state.hasHeader ? headerRow[c] || `Columna ${c + 1}` : `Columna ${c + 1}`;
        const sampleVal = sampleRow[c] || '';
        const selected = state.mapping[c] || '';
        return `
          <div class="import-map-row">
            <div class="import-map-src">
              <strong>${esc(colTitle)}</strong>
              <span>Ej: ${esc(sampleVal || '—')}</span>
            </div>
            <select class="import-col-select" data-col-idx="${c}">
              ${IMPORT_FIELDS.map((f) => `<option value="${esc(f.key)}" ${selected === f.key ? 'selected' : ''}>${esc(f.label)}</option>`).join('')}
            </select>
          </div>
        `;
      }).join('');

      const previewRowsHtml = preview.items
        .slice(0, 8)
        .map((it) => {
          const badge =
            it.status === 'new'
              ? '<span class="badge badge-green">Nuevo</span>'
              : it.status === 'duplicate'
                ? '<span class="badge badge-amber">Duplicado</span>'
                : '<span class="badge badge-red">Sin nombre</span>';
          return `
            <tr>
              <td>${badge}</td>
              <td><strong>${esc(it.preview.cognomeNome)}</strong><div class="hint">${esc(it.preview.sede)}</div></td>
              <td>${it.status === 'invalid' ? '—' : renderBeltBadge(it.preview.grado)}</td>
              <td>${esc(it.preview.cellulare || it.preview.dni || '—')}</td>
            </tr>
          `;
        })
        .join('');

      bodyHtml = `
        <div class="form-stack">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
            <span class="hint"><strong>Origen:</strong> ${esc(state.sourceName)}</span>
            <button type="button" id="import-back-btn" class="btn btn-outline btn-sm">← Cambiar origen</button>
          </div>

          ${state.errorMsg ? `<div class="alert-box alert-red" style="margin:0;">${esc(state.errorMsg)}</div>` : ''}
          ${sheetSelectHtml}

          <div class="grid-2">
            <div class="field">
              <label for="import-def-sede">Sede por defecto</label>
              <select id="import-def-sede">
                ${availableSedes.map((s) => `<option value="${esc(s)}" ${state.defaultSede === s ? 'selected' : ''}>${esc(s)}</option>`).join('')}
              </select>
            </div>
            <div class="field">
              <label for="import-def-cuota">Cuota base (${esc(currencyLabel)})</label>
              <input id="import-def-cuota" type="number" min="0" step="${ars ? '500' : '5'}" value="${Number(state.defaultCuota || 0)}">
            </div>
          </div>

          <div class="field">
            <label for="import-def-turno">Turno por defecto (si la fila no trae turno)</label>
            ${turnoFieldHtml}
          </div>

          <div style="display:flex;gap:14px;flex-wrap:wrap;font-size:0.84rem;">
            <label style="display:flex;align-items:center;gap:6px;cursor:pointer;">
              <input id="import-has-header" type="checkbox" ${state.hasHeader ? 'checked' : ''}>
              Primera fila son títulos
            </label>
            <label style="display:flex;align-items:center;gap:6px;cursor:pointer;">
              <input id="import-skip-dup" type="checkbox" ${state.skipDuplicates ? 'checked' : ''}>
              Omitir duplicados (DNI o nombre)
            </label>
          </div>

          <details ${state.aiRows.length ? '' : 'open'} class="import-map-box">
            <summary>Columnas detectadas (${colCount}) — tocá para ajustar</summary>
            <div class="import-map-grid">${mapRowsHtml}</div>
          </details>

          <div class="import-kpis">
            <div class="import-kpi is-ok"><strong>${preview.counts.newCount}</strong><span>Nuevos a importar</span></div>
            <div class="import-kpi is-warn"><strong>${preview.counts.duplicateCount}</strong><span>Duplicados omitidos</span></div>
            <div class="import-kpi is-err"><strong>${preview.counts.invalidCount}</strong><span>Sin nombre</span></div>
          </div>

          ${
            !hasNameMapped
              ? `<div class="alert-box alert-red" style="margin:0;">Elegí al menos una columna como <strong>Apellido y Nombre</strong> o <strong>Apellido / Nombre</strong>.</div>`
              : ''
          }

          <div class="import-preview-wrap">
            <table class="import-preview-table">
              <thead>
                <tr><th>Estado</th><th>Alumno</th><th>Grado</th><th>Tel / DNI</th></tr>
              </thead>
              <tbody>${previewRowsHtml || '<tr><td colspan="4" class="hint">Sin filas para mostrar.</td></tr>'}</tbody>
            </table>
          </div>
          ${preview.items.length > 8 ? `<div class="hint" style="margin:0;">Mostrando primeros 8 de ${preview.items.length} registros leídos.</div>` : ''}

          <button type="button" id="import-confirm-btn" class="btn btn-primary btn-lg" ${canSubmit ? '' : 'disabled'}>
            ${
              state.importing
                ? esc(state.progressText || 'Importando...')
                : `Importar ${preview.toImport.length} alumno${preview.toImport.length === 1 ? '' : 's'}`
            }
          </button>
        </div>
      `;
    } else if (state.step === 3 && state.result) {
      const r = state.result;
      const doneMsg = `Se importaron <strong>${r.importedCount}</strong> alumno${r.importedCount === 1 ? '' : 's'} correctamente.`;

      bodyHtml = `
        <div class="form-stack">
          <div class="alert-box alert-blue" style="margin:0;">
            ${doneMsg}<br>
            <small>Omitidos por duplicado: ${r.skippedCount} · Filas sin nombre: ${r.invalidCount}</small>
          </div>
          ${
            Array.isArray(r.imported) && r.imported.length
              ? `<div class="import-preview-wrap">
                   <table class="import-preview-table">
                     <thead><tr><th>ID</th><th>Alumno</th><th>Grado</th></tr></thead>
                     <tbody>
                       ${r.imported
                         .slice(0, 10)
                         .map((x) => `<tr><td><strong>${esc(x.id)}</strong></td><td>${esc(x.cognomeNome)}</td><td>${renderBeltBadge(x.grado)}</td></tr>`)
                         .join('')}
                     </tbody>
                   </table>
                 </div>`
              : ''
          }
          <button type="button" id="import-done-btn" class="btn btn-primary btn-lg">Listo, ver alumnos</button>
        </div>
      `;
    }

    ctx.openModal(tr('Importar Alumnos', 'Importa Allievi'), bodyHtml, (modalEl) => {
      if (modalObserver) modalObserver.disconnect();
      if (typeof MutationObserver !== 'undefined' && modalEl?.parentElement) {
        modalObserver = new MutationObserver(() => {
          if (!document.body.contains(modalEl)) {
            stopVoiceRecognition();
            modalObserver?.disconnect();
          }
        });
        modalObserver.observe(modalEl.parentElement, { childList: true });
      }

      modalEl.querySelectorAll('[data-source-tab]').forEach((btn) => {
        btn.addEventListener('click', () => {
          playTap();
          stopVoiceRecognition();
          state.sourceTab = btn.getAttribute('data-source-tab') || 'file';
          state.errorMsg = '';
          renderModal();
        });
      });

      const handlePhotoFiles = async (fileList) => {
        const files = Array.from(fileList || []);
        if (!files.length) return;
        const remaining = Math.max(0, 5 - state.photos.length);
        if (!remaining) {
          playError();
          ctx.toast('Máximo 5 fotos por envío.', 'warn');
          return;
        }
        playTap();
        state.busyText = 'Preparando fotos...';
        state.errorMsg = '';
        renderModal();
        try {
          for (const f of files.slice(0, remaining)) {
            const compressed = await compressImageFile(f);
            state.photos.push(compressed);
          }
          if (files.length > remaining) {
            ctx.toast('Se cargaron hasta 5 fotos (límite por envío).', 'warn');
          }
        } catch (err) {
          playError();
          state.errorMsg = err?.message || 'No se pudo procesar la foto.';
        } finally {
          state.busyText = '';
          renderModal();
        }
      };

      modalEl.querySelector('#import-camera-input')?.addEventListener('change', (e) => {
        const files = Array.from(e.target.files || []);
        e.target.value = '';
        handlePhotoFiles(files);
      });
      modalEl.querySelector('#import-gallery-input')?.addEventListener('change', (e) => {
        const files = Array.from(e.target.files || []);
        e.target.value = '';
        handlePhotoFiles(files);
      });

      modalEl.querySelectorAll('[data-remove-photo]').forEach((btn) => {
        btn.addEventListener('click', () => {
          playTap();
          const pid = btn.getAttribute('data-remove-photo');
          state.photos = state.photos.filter((p) => p.id !== pid);
          renderModal();
        });
      });

      modalEl.querySelector('#import-photo-doctype')?.addEventListener('change', (e) => {
        state.photoDocType = e.target.value;
      });

      modalEl.querySelector('#import-photo-read-btn')?.addEventListener('click', async () => {
        if (!state.photos.length) return;
        playTap();
        state.busyText = 'Leyendo foto con IA...';
        state.errorMsg = '';
        renderModal();
        const meta = {
          sedes: availableSedes,
          currency: getProfile().currency || 'EUR',
          currencySymbol: getCurrencySymbol(),
          locale: getProfile().locale || 'it-IT',
          formalAddress: getProfile().formalAddress || 'vos'
        };
        const applyAiOut = (out) => {
          state.aiOrigin = 'photo';
          state.aiRows = Array.isArray(out?.rows) ? out.rows : [];
          state.aiWarnings = Array.isArray(out?.advertencias) ? out.advertencias : [];
          state.aiEngine = out?.engine || '';
          state.busyText = '';
          if (!state.aiRows.length) {
            state.aiWarnings.unshift('No se detectaron alumnos legibles. Probá con más luz y la hoja derecha, o agregalos manualmente.');
          }
          state.step = 'review';
          playSuccess();
          renderModal();
        };
        try {
          const res = await callContextualAi({ context: 'alumnos', images: state.photos, statelessMeta: meta });
          if (res?.needsRedConnect) {
            state.busyText = '';
            openQuickRedAiConnectModal(ctx, async () => {
              const retryRes = await callContextualAi({ context: 'alumnos', images: state.photos, statelessMeta: meta });
              applyAiOut(retryRes?.data || {});
            });
            return;
          }
          applyAiOut(res?.data || {});
        } catch (err) {
          state.busyText = '';
          playError();
          state.errorMsg = err?.message || 'No se pudo leer la foto.';
          renderModal();
        }
      });

      modalEl.querySelector('#import-voice-text')?.addEventListener('input', (e) => {
        state.voiceText = e.target.value;
      });

      modalEl.querySelector('#import-voice-mic-btn')?.addEventListener('click', () => {
        playTap();
        if (state.listening && recognition) {
          try {
            recognition.stop();
          } catch (_) {}
          return;
        }
        const SpeechRec =
          typeof window !== 'undefined' && (window.SpeechRecognition || window.webkitSpeechRecognition);
        if (!SpeechRec) {
          ctx.toast('Tu navegador no soporta dictado directo; usá el micrófono del teclado.', 'warn');
          return;
        }
        const areaEl = modalEl.querySelector('#import-voice-text');
        const base = String(areaEl?.value || state.voiceText || '').trim();
        try {
          recognition = new SpeechRec();
          recognition.lang = isIt() ? 'it-IT' : 'es-AR';
          recognition.interimResults = true;
          recognition.continuous = true;

          recognition.onstart = () => {
            state.listening = true;
            const micBtn = modalEl.querySelector('#import-voice-mic-btn');
            if (micBtn) {
              micBtn.className = 'btn btn-danger is-listening btn-lg voice-mic-btn';
              micBtn.textContent = '⏹ Detener dictado';
            }
          };

          recognition.onresult = (event) => {
            let transcript = '';
            for (let i = 0; i < event.results.length; i++) {
              transcript += (event.results[i][0]?.transcript || '') + ' ';
            }
            const clean = transcript.replace(/\s+/g, ' ').trim();
            const combined = base ? `${base}. ${clean}` : clean;
            state.voiceText = combined;
            const curArea = modalEl.querySelector('#import-voice-text');
            if (curArea) curArea.value = combined;
          };

          recognition.onerror = (ev) => {
            state.listening = false;
            const micBtn = modalEl.querySelector('#import-voice-mic-btn');
            if (micBtn) {
              micBtn.className = 'btn btn-outline btn-lg voice-mic-btn';
              micBtn.textContent = '🎤 Empezar a dictar';
            }
            if (ev?.error === 'not-allowed' || ev?.error === 'service-not-allowed') {
              ctx.toast('Permiso de micrófono denegado en el navegador.', 'err');
            } else if (ev?.error && ev.error !== 'aborted' && ev.error !== 'no-speech') {
              ctx.toast('No se pudo transcribir el audio.', 'warn');
            }
          };

          recognition.onend = () => {
            state.listening = false;
            const micBtn = modalEl.querySelector('#import-voice-mic-btn');
            if (micBtn) {
              micBtn.className = 'btn btn-outline btn-lg voice-mic-btn';
              micBtn.textContent = '🎤 Empezar a dictar';
            }
          };

          recognition.start();
        } catch (_) {
          stopVoiceRecognition();
          ctx.toast('No se pudo iniciar el micrófono.', 'warn');
        }
      });

      modalEl.querySelector('#import-voice-parse-btn')?.addEventListener('click', async () => {
        stopVoiceRecognition();
        const txt = String(modalEl.querySelector('#import-voice-text')?.value || state.voiceText || '').trim();
        state.voiceText = txt;
        if (!txt) {
          playError();
          state.errorMsg = usted
            ? 'Dicte o escriba primero los datos de los alumnos.'
            : 'Dictá o escribí primero los datos de los alumnos.';
          renderModal();
          return;
        }
        playTap();
        state.busyText = 'Interpretando dictado...';
        state.errorMsg = '';
        renderModal();
        try {
          const out = await extractStudentsFromVoice(txt, {
            defaultSede: state.defaultSede,
            defaultTurno: state.defaultTurno
          });
          state.aiOrigin = 'voice';
          state.aiRows = Array.isArray(out.rows) ? out.rows : [];
          state.aiWarnings = Array.isArray(out.advertencias) ? out.advertencias : [];
          state.aiEngine = out.engine || '';
          state.busyText = '';
          if (!state.aiRows.length) {
            state.aiWarnings.unshift('No pudimos separar alumnos automáticamente. Podés agregarlos abajo.');
          }
          state.step = 'review';
          playSuccess();
          renderModal();
        } catch (err) {
          state.busyText = '';
          playError();
          state.errorMsg = err?.message || 'No se pudo interpretar el dictado.';
          renderModal();
        }
      });

      modalEl.querySelector('#ai-review-back-btn')?.addEventListener('click', () => {
        playTap();
        state.step = 1;
        state.errorMsg = '';
        renderModal();
      });

      modalEl.querySelectorAll('[data-ai-field]').forEach((inputEl) => {
        const eventType = inputEl.tagName === 'SELECT' ? 'change' : 'input';
        inputEl.addEventListener(eventType, () => {
          const idx = Number(inputEl.getAttribute('data-row-idx'));
          const field = inputEl.getAttribute('data-ai-field');
          const row = state.aiRows[idx];
          if (!row || !field) return;
          row[field] = inputEl.value;
          if (field === 'apellido' || field === 'nombre') {
            row.cognomeNome = [row.apellido, row.nombre].filter(Boolean).join(' ').trim();
          }
          if (Array.isArray(row.dudosos) && row.dudosos.includes(field)) {
            row.dudosos = row.dudosos.filter((k) => k !== field);
            inputEl.classList.remove('is-doubt');
            const labelEl = inputEl.closest('.field')?.querySelector('.doubt-pill');
            if (labelEl) labelEl.remove();
            const counterEl = modalEl.querySelector('#ai-doubt-counter');
            if (counterEl) {
              const d = countDoubts();
              counterEl.textContent = d > 0 ? `${d} dato${d === 1 ? '' : 's'} para revisar` : 'Todo revisado';
            }
          }
          if (field === 'grado') {
            const cardEl = inputEl.closest('.ai-review-card');
            const beltHolder = cardEl?.querySelector('.ai-review-belt');
            if (beltHolder) beltHolder.innerHTML = renderBeltBadge(row.grado || '10° Gup (Blanco)');
          }
        });
      });

      modalEl.querySelectorAll('[data-del-ai-row]').forEach((btn) => {
        btn.addEventListener('click', () => {
          playTap();
          const idx = Number(btn.getAttribute('data-del-ai-row'));
          state.aiRows.splice(idx, 1);
          renderModal();
        });
      });

      modalEl.querySelector('#ai-add-row-btn')?.addEventListener('click', () => {
        playTap();
        state.aiRows.push({
          apellido: '',
          nombre: '',
          grado: '10° Gup (Blanco)',
          cellulare: '',
          dni: '',
          dataDiNascita: '',
          sede: '',
          turno: '',
          tutor: '',
          tutorTelefono: '',
          email: '',
          noteFamiglia: '',
          dudosos: []
        });
        renderModal();
      });

      modalEl.querySelector('#ai-continue-btn')?.addEventListener('click', () => {
        playTap();
        const validRows = state.aiRows.filter(
          (r) => String(r?.apellido || '').trim() || String(r?.nombre || '').trim() || String(r?.cognomeNome || '').trim()
        );
        if (!validRows.length) {
          playError();
          ctx.toast('Completá al menos un nombre y apellido antes de continuar.', 'warn');
          return;
        }
        state.aiRows = validRows;
        const wb = aiRowsToWorkbook(validRows);
        applyParsedWorkbook(wb, state.aiOrigin === 'voice' ? 'Dictado por voz' : 'Foto (IA)');
        renderModal();
      });

      modalEl.querySelector('#import-file-input')?.addEventListener('change', async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        playTap();
        try {
          const parsed = await parseSpreadsheetFile(file);
          state.aiRows = [];
          applyParsedWorkbook(parsed, file.name);
          renderModal();
        } catch (err) {
          playError();
          state.errorMsg = err?.message || 'No se pudo leer el archivo.';
          renderModal();
        }
      });

      modalEl.querySelector('#import-paste-area')?.addEventListener('input', (e) => {
        state.pasteValue = e.target.value;
      });

      modalEl.querySelector('#import-parse-paste-btn')?.addEventListener('click', () => {
        playTap();
        const txt = String(modalEl.querySelector('#import-paste-area')?.value || '').trim();
        state.pasteValue = txt;
        if (!txt) {
          playError();
          state.errorMsg = usted
            ? 'Pegue primero al menos una fila copiada de Excel o Google Sheets.'
            : 'Pegá primero al menos una fila copiada de Excel o Google Sheets.';
          renderModal();
          return;
        }
        const parsed = parseDelimitedText(txt);
        if (!parsed.sheets[0].rows.length) {
          playError();
          state.errorMsg = 'No pudimos detectar filas válidas en el texto pegado.';
          renderModal();
          return;
        }
        state.aiRows = [];
        applyParsedWorkbook(parsed, 'Tabla pegada');
        renderModal();
      });

      modalEl.querySelector('#import-template-btn')?.addEventListener('click', () => {
        playTap();
        downloadCsvFile(`planilla_alumnos_chs_${currencyLabel.toLowerCase()}.csv`, generateTemplateCsv(currencyLabel));
        ctx.toast('Planilla modelo descargada (.csv)', 'ok');
      });

      modalEl.querySelector('#import-back-btn')?.addEventListener('click', () => {
        playTap();
        state.step = state.aiRows.length ? 'review' : 1;
        state.errorMsg = '';
        renderModal();
      });

      modalEl.querySelector('#import-sheet-sel')?.addEventListener('change', (e) => {
        playTap();
        state.activeSheetIndex = Number(e.target.value || 0);
        initSheetMapping();
        renderModal();
      });

      modalEl.querySelector('#import-def-sede')?.addEventListener('change', (e) => {
        state.defaultSede = e.target.value;
        renderModal();
      });

      modalEl.querySelector('#import-def-turno')?.addEventListener('change', (e) => {
        state.defaultTurno = e.target.value;
        renderModal();
      });

      modalEl.querySelector('#import-def-cuota')?.addEventListener('change', (e) => {
        state.defaultCuota = Number(e.target.value || defaultCuotaInit);
        renderModal();
      });

      modalEl.querySelector('#import-has-header')?.addEventListener('change', (e) => {
        state.hasHeader = e.target.checked;
        renderModal();
      });

      modalEl.querySelector('#import-skip-dup')?.addEventListener('change', (e) => {
        state.skipDuplicates = e.target.checked;
        renderModal();
      });

      modalEl.querySelectorAll('.import-col-select').forEach((sel) => {
        sel.addEventListener('change', () => {
          const idx = Number(sel.getAttribute('data-col-idx'));
          state.mapping[idx] = sel.value;
          renderModal();
        });
      });

      modalEl.querySelector('#import-confirm-btn')?.addEventListener('click', async () => {
        if (isOfflineEffective()) {
          playError();
          ctx.toast('La importación masiva requiere conexión a internet.', 'warn');
          return;
        }
        const sheet = state.sheets[state.activeSheetIndex] || { rows: [] };
        const preview = buildImportPreview(sheet.rows || [], {
          headerRowIndex: state.headerRowIndex,
          hasHeader: state.hasHeader,
          mapping: state.mapping,
          defaultSede: state.defaultSede,
          defaultTurno: state.defaultTurno,
          defaultCuota: state.defaultCuota,
          skipDuplicates: state.skipDuplicates,
          existingStudents
        });

        if (!preview.toImport.length) {
          playError();
          ctx.toast('No hay alumnos nuevos para importar.', 'warn');
          return;
        }

        playTap();
        state.importing = true;
        state.errorMsg = '';
        const chunks = [];
        for (let i = 0; i < preview.toImport.length; i += 200) {
          chunks.push(preview.toImport.slice(i, i + 200));
        }

        const totalSummary = {
          importedCount: 0,
          skippedCount: preview.counts.duplicateCount,
          invalidCount: preview.counts.invalidCount,
          imported: []
        };

        const isAsd = isFeatureEnabled('asdCompliance');
        const saveSequentialArezzo = async (list) => {
          for (let i = 0; i < list.length; i++) {
            const st = list[i];
            state.progressText = `Guardando alumno ${i + 1}/${list.length}...`;
            renderModal();
            const res = await callApi(
              'PWA_UPSERT_STUDENT',
              {
                cognomeNome: st.cognomeNome || [st.apellido, st.nombre].filter(Boolean).join(' ').trim(),
                sede: st.sede || state.defaultSede,
                turno: st.turno || state.defaultTurno,
                grado: st.grado || '10° Gup (Blanco)',
                cellulare: st.cellulare || '',
                dni: st.dni || '',
                dataDiNascita: st.dataDiNascita || '',
                tutor: st.tutor || '',
                tutorTelefono: st.tutorTelefono || '',
                email: st.email || '',
                noteFamiglia: st.noteFamiglia || '',
                stato: isAsd ? 'Attivo' : 'Activo',
                cuotaMonto: state.defaultCuota
              },
              { reqId: generateReqId() }
            );
            totalSummary.importedCount += 1;
            if (res?.data) totalSummary.imported.push(res.data);
          }
        };

        try {
          if (isAsd && !isFeatureEnabled('bulkImportStudents')) {
            await saveSequentialArezzo(preview.toImport);
          } else {
            for (let idx = 0; idx < chunks.length; idx++) {
              state.progressText =
                chunks.length > 1 ? `Importando lote ${idx + 1}/${chunks.length}...` : `Importando ${chunks[idx].length} alumnos...`;
              renderModal();

              try {
                const res = await callApi(
                  'PWA_IMPORT_STUDENTS',
                  {
                    students: chunks[idx],
                    defaultSede: state.defaultSede,
                    defaultTurno: state.defaultTurno,
                    defaultCuota: state.defaultCuota,
                    skipDuplicates: state.skipDuplicates
                  },
                  { reqId: generateReqId() }
                );
                const d = res?.data || {};
                totalSummary.importedCount += Number(d.importedCount || 0);
                totalSummary.skippedCount += Number(d.skippedCount || 0);
                totalSummary.invalidCount += Number(d.invalidCount || 0);
                if (Array.isArray(d.imported)) totalSummary.imported.push(...d.imported);
              } catch (batchErr) {
                if (batchErr?.errorCode === 'UNKNOWN_ACTION' && idx === 0) {
                  await saveSequentialArezzo(preview.toImport);
                  break;
                }
                throw batchErr;
              }
            }
          }

          state.importing = false;
          state.progressText = '';
          state.result = totalSummary;
          state.step = 3;
          playSuccess();
          if (typeof onImported === 'function') await onImported(totalSummary);
          renderModal();
        } catch (err) {
          state.importing = false;
          state.progressText = '';
          playError();
          state.errorMsg = err?.message || 'Error al importar los alumnos.';
          renderModal();
        }
      });

      modalEl.querySelector('#import-done-btn')?.addEventListener('click', () => {
        playTap();
        ctx.closeModal();
      });
    });
  }

  if (preloadedReview && Array.isArray(preloadedReview.aiRows)) {
    state.aiOrigin = preloadedReview.aiOrigin || 'photo';
    state.aiRows = preloadedReview.aiRows.map((r) => ({ ...r }));
    state.aiWarnings = Array.isArray(preloadedReview.aiWarnings) ? [...preloadedReview.aiWarnings] : [];
    state.photos = Array.isArray(preloadedReview.photos) ? [...preloadedReview.photos] : [];
    state.step = 'review';
  } else if (preloadedWorkbook && Array.isArray(preloadedWorkbook.sheets)) {
    applyParsedWorkbook(preloadedWorkbook, preloadedSourceName || 'Planilla');
  }

  renderModal();
}
