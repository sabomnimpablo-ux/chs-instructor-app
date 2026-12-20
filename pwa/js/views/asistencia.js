import { callApi } from '../api.js';
import { formatMonthLabel, tr } from '../i18n.js';
import { isFeatureEnabled } from '../profile.js';
import { enqueueAndSync, hasPendingForModule, subscribeSyncComplete, withSubmitLock } from '../offlineQueue.js';
import { getModuleCache, isModuleCacheFresh, setModuleCache } from '../storage.js';
import { playTap, playToggle, playSuccess, playError } from '../sound.js';
import { renderBeltBadge } from '../belts.js';
import { openWhatsAppModal, resolveStudentPhone } from '../whatsapp.js';
import { openDojangProfileModal } from '../dojangProfileModal.js';

function esc(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function localIsoToday() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function shiftMonth(monthStr, delta) {
  const [y, m] = String(monthStr || localIsoToday().slice(0, 7)).split('-').map(Number);
  const dt = new Date(y, (m - 1) + delta, 1);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
}

function formatShortDate(dateStr) {
  const p = String(dateStr || '').split('-');
  if (p.length !== 3) return dateStr;
  return `${p[2]}/${p[1]}`;
}

export async function renderAsistenciaView(container, ctx) {
  let destroyed = false;
  let hasLocalEdits = false;
  const isAlive = () => !destroyed && (ctx.isActive ? ctx.isActive() : true);

  let state = {
    subTab: 'daily', // 'daily' | 'month'
    data: getModuleCache('attendance')?.data || null,
    selectedDate: localIsoToday(),
    selectedGroupId: '',
    loadingSession: false,
    statuses: {}, // { [id]: 'SÍ' | 'NO' }
    trials: [],   // [{ id: 'PRUEBA', name, status: 'PRUEBA', note }]
    classNote: '',
    monthStr: localIsoToday().slice(0, 7),
    monthData: null,
    monthLoading: false,
    monthUnsupported: false,
    monthExtraDates: []
  };

  function hydrateSelection(data, keepChoice = false) {
    state.data = data;
    if (!keepChoice || !state.selectedDate) {
      state.selectedDate = data.serverDate || localIsoToday();
    }
    if (!keepChoice || !state.selectedGroupId) {
      state.selectedGroupId = data.suggestedGroupId || data.groups?.[0]?.id || '';
    }
    state.monthStr = state.selectedDate.slice(0, 7);
    buildWorkingRoster();
  }

  function hasSavedSessionForCurrent() {
    const data = state.data;
    if (!data) return false;
    const sameSession =
      (!data.dateStr || data.dateStr === state.selectedDate) &&
      (!data.groupId || data.groupId === state.selectedGroupId);
    if (!sameSession) return false;
    return (data.sessionRecords || []).some(
      (r) =>
        (!r.dateStr || r.dateStr === state.selectedDate) &&
        (!r.groupId || r.groupId === state.selectedGroupId)
    );
  }

  function buildWorkingRoster() {
    const data = state.data;
    if (!data) return;
    const roster = data.rosterByGroup?.[state.selectedGroupId] || [];
    const sameSession =
      (!data.dateStr || data.dateStr === state.selectedDate) &&
      (!data.groupId || data.groupId === state.selectedGroupId);
    const existing = sameSession
      ? (data.sessionRecords || []).filter(
          (r) =>
            (!r.dateStr || r.dateStr === state.selectedDate) &&
            (!r.groupId || r.groupId === state.selectedGroupId)
        )
      : [];
    const existingMap = new Map(existing.map((r) => [r.id, r.status]));

    const nextStatuses = {};
    for (const student of roster) {
      nextStatuses[student.id] = existingMap.get(student.id) || 'SÍ';
    }
    state.statuses = nextStatuses;
    state.trials = existing
      .filter((r) => r.status === 'PRUEBA' || r.id === 'PRUEBA')
      .map((r) => ({ id: 'PRUEBA', name: r.name, status: 'PRUEBA', note: r.note || '' }));
  }

  function renderSubtabsHtml() {
    return `
      <div class="subtabs">
        <button type="button" class="subtab-btn ${state.subTab === 'daily' ? 'active' : ''}" data-att-tab="daily">
          ${tr('Tomar Lista', 'Appello')}
        </button>
        <button type="button" class="subtab-btn ${state.subTab === 'month' ? 'active' : ''}" data-att-tab="month">
          ${tr('Planilla Mensual', 'Foglio Mensile')}
        </button>
      </div>
    `;
  }

  function renderDailyHtml() {
    const data = state.data;
    if (!data) {
      return `<div class="card"><p>${tr('Cargando lista de asistencia...', 'Caricamento lista presenze...')}</p></div>`;
    }

    const groups = data.groups || [];
    const roster = data.rosterByGroup?.[state.selectedGroupId] || [];
    const streaks = data.streaks || {};
    const alerts = data.cuotaAlertsByStudent || {};
    const pendingTrials = data.pendingTrials || [];
    const isSaved = hasSavedSessionForCurrent();

    const countSi = roster.filter((s) => state.statuses[s.id] === 'SÍ').length;
    const countNo = roster.filter((s) => state.statuses[s.id] === 'NO').length;
    const countPrueba = state.trials.length;

    return `
      <div class="card dobok-accent">
        <div class="grid-2">
          <div class="field">
            <label for="att-date">${tr('Fecha', 'Data')}</label>
            <input id="att-date" type="date" value="${esc(state.selectedDate)}">
          </div>
          <div class="field">
            <label for="att-group">Turno</label>
            <select id="att-group">
              ${groups
                .map(
                  (g) =>
                    `<option value="${esc(g.id)}" ${g.id === state.selectedGroupId ? 'selected' : ''}>${esc(g.label)}</option>`
                )
                .join('')}
            </select>
          </div>
        </div>

        <div class="att-session-banner ${isSaved ? 'is-saved' : 'is-new'}">
          ${
            state.loadingSession
              ? tr('⏳ Cargando registros guardados para esta fecha...', '⏳ Caricamento presenze salvate per questa data...')
              : isSaved
                ? tr(
                    `✅ Lista ya guardada (${esc(formatShortDate(state.selectedDate))}). Si editás y guardás de nuevo, actualiza este día sin duplicar.`,
                    `✅ Appello già salvato (${esc(formatShortDate(state.selectedDate))}). Modificando e salvando aggiorni il giorno senza duplicati.`
                  )
                : tr(
                    `📝 Lista nueva (${esc(formatShortDate(state.selectedDate))}) · Sin guardar aún.`,
                    `📝 Nuovo appello (${esc(formatShortDate(state.selectedDate))}) · Non ancora salvato.`
                  )
          }
        </div>

        <div class="summary-strip" style="margin-top:10px;">
          <div class="stat-pill"><strong id="att-count-si" style="color:var(--green)">${countSi}</strong><span>${tr('Presentes (SÍ)', 'Presenti (SÌ)')}</span></div>
          <div class="stat-pill"><strong id="att-count-no" style="color:var(--red)">${countNo}</strong><span>${tr('Ausentes (NO)', 'Assenti (NO)')}</span></div>
          <div class="stat-pill"><strong style="color:var(--primary)">${countPrueba}</strong><span>${tr('Pruebas', 'Prove')}</span></div>
        </div>

        <div class="grid-2">
          <button type="button" id="att-all-si" class="btn btn-outline btn-sm">✓ ${tr('Todos presentes', 'Tutti presenti')}</button>
          <button type="button" id="att-add-trial" class="btn btn-outline btn-sm">+ ${tr('Sumar Prueba', 'Aggiungi Prova')} (${pendingTrials.length})</button>
        </div>
        ${
          isFeatureEnabled('dynamicGroups')
            ? `<div style="display:flex;gap:8px;margin-top:8px;">
                 <button type="button" id="att-add-group" class="btn btn-outline btn-sm" style="flex:1;">+ ${tr('Nueva Sede / Turno', 'Nuova Sede / Turno')}</button>
                 ${isFeatureEnabled('canEditDojangProfile') ? `<button type="button" id="att-edit-dojangs" class="btn btn-outline btn-sm" style="flex:1;">${tr('Mis Dojangs', 'I Miei Dojang')}</button>` : ''}
               </div>`
            : ''
        }
      </div>

      ${
        roster.length === 0
          ? `<div class="card"><p class="hint">${tr('No hay alumnos activos asignados a este turno.', 'Nessun allievo attivo assegnato a questo turno.')}</p></div>`
          : roster
              .map((s) => {
                const st = state.statuses[s.id] || 'SÍ';
                const isSi = st === 'SÍ';
                const streak = Number(streaks[s.id] || 0);
                const mStat = data.monthlyStats?.[s.id];
                const cuotaAlert = alerts[s.id];
                return `
                  <div class="student-row ${isSi ? 'status-si' : 'status-no'}" data-student-id="${esc(s.id)}">
                    <div class="student-main">
                      <span class="student-name">${esc(s.name)}</span>
                      <div class="student-meta">
                        ${renderBeltBadge(s.belt)}
                        ${mStat && mStat.total > 0 ? `<span class="badge badge-gray">${mStat.pct}% ${tr('mes', 'mese')}</span>` : ''}
                        ${s.turnoAmbiguo ? `<span class="badge badge-blue">Multi-turno</span>` : ''}
                        ${streak >= 2 ? `<span class="badge badge-amber">⚠ ${streak} ${tr('faltas seguidas', 'assenze di fila')}</span><button type="button" class="btn btn-outline btn-sm wa-inline-btn" data-att-wa="${esc(s.id)}" data-att-name="${esc(s.name)}">WA</button>` : ''}
                        ${cuotaAlert ? `<span class="badge ${cuotaAlert.level === 'vencida' ? 'badge-red' : 'badge-amber'}">${tr('Cuota', 'Quota')}: ${esc(cuotaAlert.proximoCobro)}</span>` : ''}
                      </div>
                    </div>
                    <span class="status-toggle ${isSi ? 'si' : 'no'}">${isSi ? tr('SÍ', 'SÌ') : 'NO'}</span>
                  </div>
                `;
              })
              .join('')
      }

      ${
        state.trials.length
          ? `<div class="card">
               <div class="card-header"><h3 class="card-title">${tr('Invitados de Prueba hoy', 'Ospiti in Prova oggi')}</h3></div>
               ${state.trials
                 .map(
                   (t, idx) => `
                   <div class="student-row status-prueba" style="cursor:default;">
                     <div class="student-main">
                       <span class="student-name">${esc(t.name)}</span>
                       <div class="student-meta"><span class="badge badge-blue">${tr('PRUEBA', 'PROVA')}</span></div>
                     </div>
                     <button type="button" class="btn btn-outline btn-sm" data-remove-trial="${idx}">${tr('Quitar', 'Rimuovi')}</button>
                   </div>`
                 )
                 .join('')}
             </div>`
          : ''
      }

      <div class="card">
        <div class="field">
          <label for="att-note">${tr('Nota de clase (opcional)', 'Nota della lezione (opzionale)')}</label>
          <input id="att-note" type="text" placeholder="${tr('Ej. Repaso Tul y examen práctico', 'Es. Ripasso Tul e preparazione esame')}" value="${esc(state.classNote)}">
        </div>
      </div>

      <div class="sticky-save-bar">
        <button type="button" id="att-save-btn" class="btn btn-primary btn-lg" style="width:100%;">
          ${isSaved ? `${tr('Actualizar Asistencia', 'Aggiorna Presenze')} (${countSi + countNo + countPrueba})` : `${tr('Guardar Asistencia', 'Salva Presenze')} (${countSi + countNo + countPrueba})`}
        </button>
      </div>
    `;
  }

  function renderMonthHtml() {
    const groups = state.monthData?.groups || state.data?.groups || [];
    const headerControls = `
      <div class="card dobok-accent">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:10px;">
          <button type="button" id="att-m-prev" class="btn btn-outline btn-sm">◀</button>
          <strong style="font-size:1rem;">${esc(formatMonthLabel(state.monthStr))}</strong>
          <button type="button" id="att-m-next" class="btn btn-outline btn-sm">▶</button>
        </div>
        <div class="grid-2">
          <div class="field">
            <label for="att-m-group">Turno</label>
            <select id="att-m-group">
              ${groups
                .map(
                  (g) =>
                    `<option value="${esc(g.id)}" ${g.id === state.selectedGroupId ? 'selected' : ''}>${esc(g.label)}</option>`
                )
                .join('')}
            </select>
          </div>
          <div class="field">
            <label for="att-m-newdate">${tr('Agregar o abrir fecha', 'Aggiungi o apri data')}</label>
            <div style="display:flex;gap:6px;">
              <input id="att-m-newdate" type="date" value="${esc(state.monthStr === localIsoToday().slice(0, 7) ? localIsoToday() : `${state.monthStr}-01`)}" style="flex:1;min-width:0;">
              <button type="button" id="att-m-adddate" class="btn btn-outline btn-sm">+ ${tr('Día', 'Giorno')}</button>
            </div>
          </div>
        </div>
      </div>
    `;

    if (state.monthUnsupported) {
      return `
        ${headerControls}
        <div class="card">
          <div class="alert-box alert-amber" style="margin-bottom:10px;">
            ${tr(
              'Tu servidor todavía no tiene el endpoint de planilla mensual en grilla. Podés abrir y editar cualquier fecha directamente en <strong>Tomar Lista</strong>:',
              'Il tuo WebApp /exec (gas_bot v8.17) non ha ancora la griglia mensile. Puoi aprire e modificare qualsiasi data direttamente da <strong>Appello</strong>:'
            )}
          </div>
          <button type="button" id="att-m-open-daily" class="btn btn-primary" style="width:100%;">${tr('Editar fecha elegida en Tomar Lista', 'Apri data scelta in Appello')}</button>
        </div>
      `;
    }

    if (state.monthLoading && !state.monthData) {
      return `${headerControls}<div class="card"><div class="loading-state">${tr('Cargando planilla mensual...', 'Caricamento foglio mensile...')}</div></div>`;
    }

    const mData = state.monthData;
    const allDates = [...new Set([...(mData?.dates || []), ...state.monthExtraDates.filter((d) => d.startsWith(state.monthStr))])].sort();
    const rows = mData?.rows || [];
    const trialsByDate = mData?.trialsByDate || {};

    if (!rows.length) {
      return `
        ${headerControls}
        <div class="card"><div class="empty-state">${tr('No hay alumnos registrados en este turno para', 'Nessun allievo registrato in questo turno per')} ${esc(formatMonthLabel(state.monthStr))}.</div></div>
      `;
    }

    return `
      ${headerControls}
      <div class="card" style="padding:12px;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px;">
          <span class="hint" style="margin:0;">${tr('Tocá cada casilla para cambiar:', 'Tocca ogni casella per cambiare:')} <strong>· → ✓ → ✕ → ·</strong></span>
          <span class="badge badge-gray">${allDates.length} ${tr('clases', 'lezioni')}</span>
        </div>
        ${
          allDates.length === 0
            ? `<div class="empty-state" style="padding:16px 8px;">${tr('Aún no hay clases guardadas en', 'Nessuna lezione salvata in')} ${esc(formatMonthLabel(state.monthStr))}. ${tr('Tocá <strong>+ Día</strong> arriba para sumar una fecha.', 'Tocca <strong>+ Giorno</strong> sopra per aggiungere una data.')}</div>`
            : `<div class="att-month-scroll">
                 <table class="att-month-table">
                   <thead>
                     <tr>
                       <th class="att-sticky-col">${tr('Alumno', 'Allievo')} (${rows.length})</th>
                       ${allDates
                         .map(
                           (d) => `<th><button type="button" class="att-date-hdr" data-jump-date="${esc(d)}" title="${tr('Abrir día en Tomar Lista', 'Apri giorno in Appello')}">${esc(formatShortDate(d))}</button></th>`
                         )
                         .join('')}
                       <th>${tr('Asist.', 'Pres.')}</th>
                       <th>%</th>
                     </tr>
                   </thead>
                   <tbody>
                     ${rows
                       .map(
                         (r) => `
                         <tr data-m-row="${esc(r.id)}">
                           <td class="att-sticky-col">
                             <div class="att-m-name">${esc(r.name)}</div>
                             ${r.streak >= 2 ? `<span class="badge badge-amber" style="font-size:0.65rem;padding:1px 5px;">⚠ ${r.streak}</span>` : ''}
                           </td>
                           ${allDates
                             .map((d) => {
                               const val = r.cells?.[d] || '';
                               const cls = val === 'SÍ' ? 'is-si' : val === 'NO' ? 'is-no' : 'is-empty';
                               const sym = val === 'SÍ' ? '✓' : val === 'NO' ? '✕' : '·';
                               return `<td><button type="button" class="att-cell-btn ${cls}" data-cell-sid="${esc(r.id)}" data-cell-sname="${esc(r.name)}" data-cell-date="${esc(d)}" data-cell-val="${esc(val)}">${sym}</button></td>`;
                             })
                             .join('')}
                           <td class="att-stat-cell" data-row-count="${esc(r.id)}">${r.present}/${r.total}</td>
                           <td class="att-stat-cell" data-row-pct="${esc(r.id)}">${r.pct}%</td>
                         </tr>
                       `
                       )
                       .join('')}
                   </tbody>
                 </table>
               </div>`
        }
        ${
          Object.keys(trialsByDate).length
            ? `<div class="hint" style="margin-top:8px;"><strong>${tr('Pruebas del mes:', 'Prove del mese:')}</strong> ${Object.entries(trialsByDate)
                .map(([d, names]) => `${formatShortDate(d)}: ${names.join(', ')}`)
                .join(' · ')}</div>`
            : ''
        }
      </div>
    `;
  }

  function render() {
    if (!isAlive()) return;
    container.innerHTML = `
      ${renderSubtabsHtml()}
      ${state.subTab === 'month' ? renderMonthHtml() : renderDailyHtml()}
    `;
    bindEvents();
  }

  function bindEvents() {
    container.querySelectorAll('[data-att-tab]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        playTap();
        const nextTab = btn.getAttribute('data-att-tab');
        if (nextTab === state.subTab) return;
        state.subTab = nextTab;
        render();
        if (nextTab === 'month') {
          await loadMonthRemote();
        }
      });
    });

    if (state.subTab === 'month') {
      container.querySelector('#att-m-prev')?.addEventListener('click', async () => {
        playTap();
        state.monthStr = shiftMonth(state.monthStr, -1);
        await loadMonthRemote();
      });
      container.querySelector('#att-m-next')?.addEventListener('click', async () => {
        playTap();
        state.monthStr = shiftMonth(state.monthStr, 1);
        await loadMonthRemote();
      });
      container.querySelector('#att-m-group')?.addEventListener('change', async (e) => {
        state.selectedGroupId = e.target.value;
        await loadMonthRemote();
      });
      container.querySelector('#att-m-adddate')?.addEventListener('click', () => {
        playTap();
        const newD = container.querySelector('#att-m-newdate')?.value || '';
        if (!/^\d{4}-\d{2}-\d{2}$/.test(newD)) return;
        state.monthStr = newD.slice(0, 7);
        if (!state.monthExtraDates.includes(newD)) state.monthExtraDates.push(newD);
        render();
      });
      container.querySelector('#att-m-open-daily')?.addEventListener('click', async () => {
        playTap();
        const newD = container.querySelector('#att-m-newdate')?.value || state.selectedDate;
        if (/^\d{4}-\d{2}-\d{2}$/.test(newD)) state.selectedDate = newD;
        state.subTab = 'daily';
        hasLocalEdits = false;
        render();
        await loadRemote(true);
      });
      container.querySelectorAll('[data-jump-date]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          playTap();
          state.selectedDate = btn.getAttribute('data-jump-date');
          state.subTab = 'daily';
          hasLocalEdits = false;
          render();
          await loadRemote(true);
        });
      });
      container.querySelectorAll('[data-cell-sid]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const sid = btn.getAttribute('data-cell-sid');
          const sname = btn.getAttribute('data-cell-sname') || 'Alumno';
          const dateStr = btn.getAttribute('data-cell-date');
          const prevVal = btn.getAttribute('data-cell-val') || '';
          const nextVal = prevVal === '' ? 'SÍ' : prevVal === 'SÍ' ? 'NO' : '';

          const applyBtnVisual = (val) => {
            btn.setAttribute('data-cell-val', val);
            btn.classList.remove('is-si', 'is-no', 'is-empty');
            btn.classList.add(val === 'SÍ' ? 'is-si' : val === 'NO' ? 'is-no' : 'is-empty');
            btn.textContent = val === 'SÍ' ? '✓' : val === 'NO' ? '✕' : '·';
          };

          applyBtnVisual(nextVal);
          playToggle(nextVal === 'SÍ');

          const rowObj = state.monthData?.rows?.find((r) => r.id === sid);
          if (rowObj) {
            if (!rowObj.cells) rowObj.cells = {};
            if (nextVal) rowObj.cells[dateStr] = nextVal;
            else delete rowObj.cells[dateStr];

            const vals = Object.values(rowObj.cells);
            const present = vals.filter((v) => v === 'SÍ').length;
            const absent = vals.filter((v) => v === 'NO').length;
            const total = present + absent;
            const pct = total > 0 ? Math.round((present / total) * 100) : 0;
            rowObj.present = present;
            rowObj.absent = absent;
            rowObj.total = total;
            rowObj.pct = pct;
            const cEl = container.querySelector(`[data-row-count="${CSS.escape(sid)}"]`);
            const pEl = container.querySelector(`[data-row-pct="${CSS.escape(sid)}"]`);
            if (cEl) cEl.textContent = `${present}/${total}`;
            if (pEl) pEl.textContent = `${pct}%`;
          }

          enqueueAndSync(
            'PWA_TOGGLE_ATTENDANCE_CELL',
            {
              dateStr,
              groupId: state.selectedGroupId,
              studentId: sid,
              studentName: sname,
              status: nextVal
            },
            `Asistencia ${sname} (${formatShortDate(dateStr)})`,
            {
              module: 'attendance',
              coalesceKey: `att_cell:${dateStr}:${state.selectedGroupId}:${sid}`
            }
          );
        });
      });
      return;
    }

    container.querySelector('#att-date')?.addEventListener('change', async (e) => {
      hasLocalEdits = false;
      state.selectedDate = e.target.value;
      state.monthStr = state.selectedDate.slice(0, 7);
      state.loadingSession = true;
      buildWorkingRoster();
      render();
      await loadRemote(true);
    });

    container.querySelector('#att-group')?.addEventListener('change', async (e) => {
      hasLocalEdits = false;
      state.selectedGroupId = e.target.value;
      state.loadingSession = true;
      buildWorkingRoster();
      render();
      await loadRemote(true);
    });

    container.querySelector('#att-all-si')?.addEventListener('click', () => {
      hasLocalEdits = true;
      Object.keys(state.statuses).forEach((id) => {
        state.statuses[id] = 'SÍ';
      });
      playToggle(true);
      render();
    });

    container.querySelector('#att-note')?.addEventListener('input', (e) => {
      hasLocalEdits = true;
      state.classNote = e.target.value;
    });

    container.querySelectorAll('[data-att-wa]').forEach((btn) => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        playTap();
        const id = btn.getAttribute('data-att-wa') || '';
        const name = btn.getAttribute('data-att-name') || '';
        const resolved = await resolveStudentPhone(id, name);
        if (!isAlive()) return;
        openWhatsAppModal(ctx, resolved, 'faltas');
      });
    });

    container.querySelectorAll('[data-student-id]').forEach((el) => {
      el.addEventListener('click', () => {
        hasLocalEdits = true;
        const id = el.getAttribute('data-student-id');
        const nextIsSi = state.statuses[id] !== 'SÍ';
        state.statuses[id] = nextIsSi ? 'SÍ' : 'NO';
        playToggle(nextIsSi);

        el.classList.toggle('status-si', nextIsSi);
        el.classList.toggle('status-no', !nextIsSi);
        const toggleEl = el.querySelector('.status-toggle');
        if (toggleEl) {
          toggleEl.classList.toggle('si', nextIsSi);
          toggleEl.classList.toggle('no', !nextIsSi);
          toggleEl.textContent = nextIsSi ? tr('SÍ', 'SÌ') : 'NO';
        }

        const roster = state.data?.rosterByGroup?.[state.selectedGroupId] || [];
        const siCount = roster.filter((s) => state.statuses[s.id] === 'SÍ').length;
        const noCount = roster.filter((s) => state.statuses[s.id] === 'NO').length;
        const siEl = container.querySelector('#att-count-si');
        const noEl = container.querySelector('#att-count-no');
        const saveEl = container.querySelector('#att-save-btn');
        if (siEl) siEl.textContent = String(siCount);
        if (noEl) noEl.textContent = String(noCount);
        if (saveEl) {
          const verb = hasSavedSessionForCurrent() ? tr('Actualizar Asistencia', 'Aggiorna Presenze') : tr('Guardar Asistencia', 'Salva Presenze');
          saveEl.textContent = `${verb} (${siCount + noCount + state.trials.length})`;
        }
      });
    });

    container.querySelectorAll('[data-remove-trial]').forEach((btn) => {
      btn.addEventListener('click', () => {
        hasLocalEdits = true;
        const idx = Number(btn.getAttribute('data-remove-trial'));
        state.trials.splice(idx, 1);
        render();
      });
    });

    container.querySelector('#att-add-trial')?.addEventListener('click', openTrialModal);
    container.querySelector('#att-add-group')?.addEventListener('click', openGroupModal);
    container.querySelector('#att-edit-dojangs')?.addEventListener('click', () => {
      playTap();
      openDojangProfileModal(ctx, async () => {
        await loadRemote(true);
      });
    });

    container.querySelector('#att-save-btn')?.addEventListener('click', saveAttendance);
  }

  function openGroupModal() {
    const html = `
      <form id="att-group-form" class="form-stack">
        <div class="field">
          <label for="grp-sede">Sede / Dojang</label>
          <input id="grp-sede" type="text" placeholder="Ej: Sede Godoy Cruz" required>
        </div>
        <div class="field">
          <label for="grp-label">Nombre y horario del turno</label>
          <input id="grp-label" type="text" placeholder="Ej: Sede Godoy Cruz · Infantiles 18:00" required>
        </div>
        <div class="field">
          <label for="grp-time">Hora inicio</label>
          <input id="grp-time" type="text" placeholder="18:00">
        </div>
        <button type="submit" class="btn btn-primary">Guardar Sede / Turno</button>
      </form>
    `;
    ctx.openModal('Nueva Sede o Turno', html, (modalEl) => {
      const formEl = modalEl.querySelector('#att-group-form');
      formEl?.addEventListener('submit', async (e) => {
        e.preventDefault();
        await withSubmitLock(formEl, async () => {
          try {
            const res = await callApi('PWA_UPSERT_GROUP', {
              sede: modalEl.querySelector('#grp-sede').value.trim(),
              label: modalEl.querySelector('#grp-label').value.trim(),
              scheduleTime: modalEl.querySelector('#grp-time').value.trim(),
              days: [1, 3]
            });
            playSuccess();
            ctx.closeModal();
            state.selectedGroupId = res?.data?.id || state.selectedGroupId;
            ctx.toast('Turno creado.', 'ok');
            await loadRemote(true, true);
          } catch (err) {
            playError();
            ctx.toast(err.message || 'No se pudo crear el turno.', 'err');
          }
        });
      });
    });
  }

  function openTrialModal() {
    const isAsd = isFeatureEnabled('asdCompliance');
    const pending = [...(state.data?.pendingTrials || [])].sort((a, b) => {
      const aMatch = a.groupId === state.selectedGroupId ? 0 : 1;
      const bMatch = b.groupId === state.selectedGroupId ? 0 : 1;
      return aMatch - bMatch;
    });
    const html = `
      <div class="form-stack">
        ${
          pending.length
            ? `<div>
                 <p class="hint" style="margin:0 0 8px;">${tr('Reservas pendientes (1 toque para sumar):', 'Prenotazioni in attesa (1 tocco per aggiungere):')}</p>
                 ${pending
                   .map((t) => {
                     const nome = t.nome || t.nomeAllievo || '';
                     const sede = t.sede || t.sedeScelta || '';
                     const turno = t.turno || t.turnoOrario || '';
                     const sameGroup = t.groupId && t.groupId === state.selectedGroupId;
                     return `
                     <div class="list-item">
                       <div>
                         <strong>${esc(nome)}</strong> ${sameGroup ? `<span class="badge badge-blue">${tr('Este turno', 'Questo turno')}</span>` : ''}
                         <div class="hint">${esc(sede)} · ${esc(turno)}</div>
                       </div>
                       <button type="button" class="btn btn-primary btn-sm" data-pick-trial="${esc(nome)}">+ ${tr('Sumar', 'Aggiungi')}</button>
                     </div>`;
                   })
                   .join('')}
               </div>`
            : `<p class="hint">${isAsd ? tr('No hay reservas pendientes en PROVE_PRENOTATE.', 'Nessuna prenotazione in attesa in PROVE_PRENOTATE.') : 'No hay reservas de clase de prueba pendientes.'}</p>`
        }
        <hr style="border:0;border-top:1px solid var(--border);margin:4px 0;">
        <div class="field">
          <label for="manual-trial-name">${tr('O agregar invitado manual', 'Oppure aggiungi ospite manuale')}</label>
          <input id="manual-trial-name" type="text" placeholder="${tr('Nombre y apellido', 'Nome e cognome')}">
        </div>
        <button type="button" id="confirm-manual-trial" class="btn btn-outline">${tr('Agregar como PRUEBA', 'Aggiungi come PROVA')}</button>
      </div>
    `;

    ctx.openModal(tr('Sumar Alumno de Prueba', 'Aggiungi Ospite in Prova'), html, (modalEl) => {
      modalEl.querySelectorAll('[data-pick-trial]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const name = btn.getAttribute('data-pick-trial');
          if (!state.trials.some((t) => t.name.toLowerCase() === name.toLowerCase())) {
            state.trials.push({ id: 'PRUEBA', name, status: 'PRUEBA', note: 'Desde reserva' });
          }
          ctx.closeModal();
          render();
        });
      });

      modalEl.querySelector('#confirm-manual-trial')?.addEventListener('click', () => {
        const input = modalEl.querySelector('#manual-trial-name');
        const name = (input?.value || '').trim();
        if (!name) return;
        state.trials.push({ id: 'PRUEBA', name, status: 'PRUEBA', note: 'Invitado directo' });
        ctx.closeModal();
        render();
      });
    });
  }

  async function saveAttendance() {
    const btn = container.querySelector('#att-save-btn');
    await withSubmitLock(btn, async () => {
      const roster = state.data?.rosterByGroup?.[state.selectedGroupId] || [];
      const records = [
        ...roster.map((s) => ({
          id: s.id,
          name: s.name,
          status: state.statuses[s.id] || 'SÍ',
          note: state.classNote || ''
        })),
        ...state.trials.map((t) => ({
          id: 'PRUEBA',
          name: t.name,
          status: 'PRUEBA',
          note: t.note || state.classNote || ''
        }))
      ];

      enqueueAndSync(
        'PWA_SAVE_ATTENDANCE',
        {
          dateStr: state.selectedDate,
          groupId: state.selectedGroupId,
          records,
          classNote: state.classNote
        },
        `Asistencia ${formatShortDate(state.selectedDate)} (${records.length})`,
        {
          module: 'attendance',
          coalesceKey: `att_save:${state.selectedDate}:${state.selectedGroupId}`
        }
      );

      if (state.data) {
        state.data = {
          ...state.data,
          dateStr: state.selectedDate,
          groupId: state.selectedGroupId,
          sessionRecords: records.map((r) => ({
            ...r,
            dateStr: state.selectedDate,
            groupId: state.selectedGroupId
          }))
        };
        setModuleCache('attendance', state.data);
      }

      hasLocalEdits = false;
      playSuccess();
      ctx.toast(
        tr(
          `Asistencia guardada (${records.length} registros · subiendo en segundo plano).`,
          `Presenze salvate (${records.length} record · invio in corso).`
        ),
        'ok'
      );
      render();
    });
  }

  async function loadMonthRemote() {
    if (!isAlive()) return;
    state.monthLoading = true;
    state.monthUnsupported = false;
    render();
    try {
      const res = await callApi('PWA_GET_ATTENDANCE_MONTH', {
        monthStr: state.monthStr,
        groupId: state.selectedGroupId
      });
      if (!isAlive()) return;
      state.monthData = res.data;
      if (res.data?.groupId) state.selectedGroupId = res.data.groupId;
      state.monthLoading = false;
      render();
    } catch (err) {
      if (!isAlive()) return;
      state.monthLoading = false;
      if (err.errorCode === 'UNKNOWN_ACTION') {
        state.monthUnsupported = true;
      } else {
        ctx.toast(err.message || tr('No se pudo cargar la planilla mensual.', 'Impossibile caricare il foglio mensile.'), 'err');
      }
      render();
    }
  }

  async function loadRemote(keepChoice = false, force = false) {
    if (!isAlive()) return;
    if (!keepChoice && !force && state.data && isModuleCacheFresh('attendance', 30000) && !hasPendingForModule('attendance')) {
      ctx.setSubtitle(tr('Actualizado recientemente', 'Aggiornato di recente'));
      return;
    }
    try {
      const payload = keepChoice
        ? { dateStr: state.selectedDate, groupId: state.selectedGroupId }
        : {};
      const res = await callApi('PWA_GET_ATTENDANCE', payload);
      if (!isAlive()) return;
      state.loadingSession = false;
      setModuleCache('attendance', res.data);
      if (!keepChoice && hasLocalEdits) {
        state.data = res.data;
      } else {
        hydrateSelection(res.data, keepChoice);
        render();
      }
      ctx.setSubtitle(tr('Actualizado ahora', 'Aggiornato ora'));
    } catch (err) {
      if (!isAlive()) return;
      state.loadingSession = false;
      if (state.data) {
        ctx.setSubtitle(tr('Usando caché local', 'Cache locale'));
        render();
      } else {
        container.innerHTML = `<div class="card"><div class="alert-box alert-red">${esc(err.message)}</div></div>`;
      }
    }
  }

  const unsubSync = subscribeSyncComplete((info) => {
    if (!isAlive() || !info.modules.includes('attendance')) return;
    if (state.subTab === 'month') {
      loadMonthRemote();
    } else {
      loadRemote(true, true);
    }
  });

  if (state.data) {
    hydrateSelection(state.data, false);
  }
  render();
  await loadRemote(false, false);

  return {
    refresh: () => (state.subTab === 'month' ? loadMonthRemote() : loadRemote(true, true)),
    destroy: () => {
      destroyed = true;
      unsubSync();
    }
  };
}
