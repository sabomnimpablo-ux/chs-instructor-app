import { callApi, generateReqId, isOfflineEffective } from './api.js';
import { renderBeltBadge } from './belts.js';
import { tr } from './i18n.js';
import { isArsProfile, isUsted, getProfile } from './profile.js';
import { playError, playSuccess, playTap } from './sound.js';
import {
  IMPORT_FIELDS,
  autoDetectMapping,
  buildImportPreview,
  generateTemplateCsv,
  parseDelimitedText,
  parseSpreadsheetFile
} from './spreadsheetParser.js';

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

export function openStudentImportModal(ctx, { sedes = [], groups = [], existingStudents = [], onImported } = {}) {
  const usted = isUsted();
  const profile = getProfile();
  const ars = isArsProfile();
  const currencyLabel = profile.currency || (ars ? 'ARS' : 'EUR');
  const defaultCuotaInit = ars ? 35000 : 50;
  const availableSedes = sedes.length ? sedes : ['Sede Principal'];
  const availableGroups = Array.isArray(groups) ? groups : [];

  const state = {
    step: 1, // 1: origen, 2: mapeo y vista previa, 3: resultado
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
    errorMsg: '',
    importing: false,
    progressText: '',
    result: null
  };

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

  function renderModal() {
    let bodyHtml = '';

    if (state.step === 1) {
      const intro = usted
        ? 'Suba su Excel (.xlsx), archivo .csv o pegue la tabla directamente desde Google Sheets o Excel.'
        : 'Subí tu Excel (.xlsx), archivo .csv o pegá la tabla directamente desde Google Sheets o Excel.';
      const pasteHint = usted
        ? 'Seleccione las celdas en Excel / Sheets, copie y pegue aquí:'
        : 'Seleccioná las celdas en Excel / Sheets, copiá y pegá acá:';

      bodyHtml = `
        <div class="form-stack">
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
            <textarea id="import-paste-area" rows="4" placeholder="Apellido&#9;Nombre&#9;Grado&#9;Teléfono&#9;DNI&#10;Pérez&#9;Lucas&#9;8° Kup&#9;2615551234&#9;45123456">${esc(state.pasteValue)}</textarea>
          </div>

          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button type="button" id="import-parse-paste-btn" class="btn btn-primary" style="flex:1;min-width:170px;">Analizar filas pegadas</button>
            <button type="button" id="import-template-btn" class="btn btn-outline btn-sm">⬇ Planilla modelo (.csv)</button>
          </div>
        </div>
      `;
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
            <button type="button" id="import-back-btn" class="btn btn-outline btn-sm">← Cambiar planilla</button>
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

          <details open class="import-map-box">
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
      const doneMsg = usted
        ? `Se importaron <strong>${r.importedCount}</strong> alumno${r.importedCount === 1 ? '' : 's'} correctamente.`
        : `Se importaron <strong>${r.importedCount}</strong> alumno${r.importedCount === 1 ? '' : 's'} correctamente.`;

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
      modalEl.querySelector('#import-file-input')?.addEventListener('change', async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        playTap();
        try {
          const parsed = await parseSpreadsheetFile(file);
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
        state.step = 1;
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

        try {
          for (let idx = 0; idx < chunks.length; idx++) {
            state.progressText =
              chunks.length > 1 ? `Importando lote ${idx + 1}/${chunks.length}...` : `Importando ${chunks[idx].length} alumnos...`;
            renderModal();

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
          }

          state.importing = false;
          state.progressText = '';
          state.result = totalSummary;
          state.step = 3;
          playSuccess();
          if (typeof onImported === 'function') await onImported();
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

  renderModal();
}
