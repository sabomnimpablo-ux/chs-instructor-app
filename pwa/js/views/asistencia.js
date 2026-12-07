import { callApi } from '../api.js';
import { executeOrQueue } from '../offlineQueue.js';
import { getModuleCache, setModuleCache } from '../storage.js';
import { playTap, playToggle, playSuccess, playError } from '../sound.js';
import { renderBeltBadge } from '../belts.js';
import { openWhatsAppModal, resolveStudentPhone } from '../whatsapp.js';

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

export async function renderAsistenciaView(container, ctx) {
  let state = {
    data: getModuleCache('attendance')?.data || null,
    selectedDate: localIsoToday(),
    selectedGroupId: '',
    statuses: {}, // { [id]: 'SÍ' | 'NO' }
    trials: [],   // [{ id: 'PRUEBA', name, status: 'PRUEBA', note }]
    classNote: ''
  };

  function hydrateSelection(data, keepChoice = false) {
    state.data = data;
    if (!keepChoice || !state.selectedDate) {
      state.selectedDate = data.serverDate || localIsoToday();
    }
    if (!keepChoice || !state.selectedGroupId) {
      state.selectedGroupId = data.suggestedGroupId || data.groups?.[0]?.id || '';
    }
    buildWorkingRoster();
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

  function render() {
    const data = state.data;
    if (!data) {
      container.innerHTML = `<div class="card"><p>Cargando lista de asistencia...</p></div>`;
      return;
    }

    const groups = data.groups || [];
    const roster = data.rosterByGroup?.[state.selectedGroupId] || [];
    const streaks = data.streaks || {};
    const alerts = data.cuotaAlertsByStudent || {};
    const pendingTrials = data.pendingTrials || [];

    const countSi = roster.filter((s) => state.statuses[s.id] === 'SÍ').length;
    const countNo = roster.filter((s) => state.statuses[s.id] === 'NO').length;
    const countPrueba = state.trials.length;

    container.innerHTML = `
      <div class="card dobok-accent">
        <div class="grid-2">
          <div class="field">
            <label for="att-date">Fecha</label>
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

        <div class="summary-strip" style="margin-top:12px;">
          <div class="stat-pill"><strong style="color:var(--green)">${countSi}</strong><span>Presentes (SÍ)</span></div>
          <div class="stat-pill"><strong style="color:var(--red)">${countNo}</strong><span>Ausentes (NO)</span></div>
          <div class="stat-pill"><strong style="color:var(--primary)">${countPrueba}</strong><span>Pruebas</span></div>
        </div>

        <div class="grid-2">
          <button type="button" id="att-all-si" class="btn btn-outline btn-sm">✓ Todos presentes</button>
          <button type="button" id="att-add-trial" class="btn btn-outline btn-sm">+ Sumar Prueba (${pendingTrials.length})</button>
        </div>
      </div>

      ${
        roster.length === 0
          ? `<div class="card"><p class="hint">No hay alumnos activos asignados a este turno.</p></div>`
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
                        ${mStat && mStat.total > 0 ? `<span class="badge badge-gray">${mStat.pct}% mes</span>` : ''}
                        ${s.turnoAmbiguo ? `<span class="badge badge-blue">Multi-turno</span>` : ''}
                        ${streak >= 2 ? `<span class="badge badge-amber">⚠ ${streak} faltas seguidas</span><button type="button" class="btn btn-outline btn-sm wa-inline-btn" data-att-wa="${esc(s.id)}" data-att-name="${esc(s.name)}">WA</button>` : ''}
                        ${cuotaAlert ? `<span class="badge ${cuotaAlert.level === 'vencida' ? 'badge-red' : 'badge-amber'}">Cuota: ${esc(cuotaAlert.proximoCobro)}</span>` : ''}
                      </div>
                    </div>
                    <span class="status-toggle ${isSi ? 'si' : 'no'}">${isSi ? 'SÍ' : 'NO'}</span>
                  </div>
                `;
              })
              .join('')
      }

      ${
        state.trials.length
          ? `<div class="card">
               <div class="card-header"><h3 class="card-title">Invitados de Prueba hoy</h3></div>
               ${state.trials
                 .map(
                   (t, idx) => `
                   <div class="student-row status-prueba" style="cursor:default;">
                     <div class="student-main">
                       <span class="student-name">${esc(t.name)}</span>
                       <div class="student-meta"><span class="badge badge-blue">PRUEBA</span></div>
                     </div>
                     <button type="button" class="btn btn-outline btn-sm" data-remove-trial="${idx}">Quitar</button>
                   </div>`
                 )
                 .join('')}
             </div>`
          : ''
      }

      <div class="card">
        <div class="field">
          <label for="att-note">Nota de clase (opcional)</label>
          <input id="att-note" type="text" placeholder="Ej. Repaso Tul y examen práctico" value="${esc(state.classNote)}">
        </div>
      </div>

      <div class="sticky-save-bar">
        <button type="button" id="att-save-btn" class="btn btn-primary btn-lg" style="width:100%;">
          Guardar Asistencia (${countSi + countNo + countPrueba})
        </button>
      </div>
    `;

    bindEvents();
  }

  function bindEvents() {
    container.querySelector('#att-date')?.addEventListener('change', async (e) => {
      state.selectedDate = e.target.value;
      buildWorkingRoster();
      render();
      await loadRemote(true);
    });

    container.querySelector('#att-group')?.addEventListener('change', async (e) => {
      state.selectedGroupId = e.target.value;
      buildWorkingRoster();
      render();
      await loadRemote(true);
    });

    container.querySelector('#att-all-si')?.addEventListener('click', () => {
      Object.keys(state.statuses).forEach((id) => {
        state.statuses[id] = 'SÍ';
      });
      playToggle(true);
      render();
    });

    container.querySelector('#att-note')?.addEventListener('input', (e) => {
      state.classNote = e.target.value;
    });

    container.querySelectorAll('[data-att-wa]').forEach((btn) => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        playTap();
        const id = btn.getAttribute('data-att-wa') || '';
        const name = btn.getAttribute('data-att-name') || '';
        const resolved = await resolveStudentPhone(id, name);
        openWhatsAppModal(ctx, resolved, 'faltas');
      });
    });

    container.querySelectorAll('[data-student-id]').forEach((el) => {
      el.addEventListener('click', () => {
        const id = el.getAttribute('data-student-id');
        const nextIsSi = state.statuses[id] !== 'SÍ';
        state.statuses[id] = nextIsSi ? 'SÍ' : 'NO';
        playToggle(nextIsSi);
        render();
      });
    });

    container.querySelectorAll('[data-remove-trial]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.getAttribute('data-remove-trial'));
        state.trials.splice(idx, 1);
        render();
      });
    });

    container.querySelector('#att-add-trial')?.addEventListener('click', openTrialModal);

    container.querySelector('#att-save-btn')?.addEventListener('click', saveAttendance);
  }

  function openTrialModal() {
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
                 <p class="hint" style="margin:0 0 8px;">Reservas pendientes (1 toque para sumar):</p>
                 ${pending
                   .map((t) => {
                     const nome = t.nome || t.nomeAllievo || '';
                     const sede = t.sede || t.sedeScelta || '';
                     const turno = t.turno || t.turnoOrario || '';
                     const sameGroup = t.groupId && t.groupId === state.selectedGroupId;
                     return `
                     <div class="list-item">
                       <div>
                         <strong>${esc(nome)}</strong> ${sameGroup ? '<span class="badge badge-blue">Este turno</span>' : ''}
                         <div class="hint">${esc(sede)} · ${esc(turno)}</div>
                       </div>
                       <button type="button" class="btn btn-primary btn-sm" data-pick-trial="${esc(nome)}">+ Sumar</button>
                     </div>`;
                   })
                   .join('')}
               </div>`
            : `<p class="hint">No hay reservas pendientes en PROVE_PRENOTATE.</p>`
        }
        <hr style="border:0;border-top:1px solid var(--border);margin:4px 0;">
        <div class="field">
          <label for="manual-trial-name">O agregar invitado manual</label>
          <input id="manual-trial-name" type="text" placeholder="Nombre y apellido">
        </div>
        <button type="button" id="confirm-manual-trial" class="btn btn-outline">Agregar como PRUEBA</button>
      </div>
    `;

    ctx.openModal('Sumar Alumno de Prueba', html, (modalEl) => {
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

    const btn = container.querySelector('#att-save-btn');
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Guardando...';
    }

    try {
      const result = await executeOrQueue(
        'PWA_SAVE_ATTENDANCE',
        {
          dateStr: state.selectedDate,
          groupId: state.selectedGroupId,
          records,
          classNote: state.classNote
        },
        `Asistencia ${state.selectedDate}`
      );

      if (result.queued) {
        playSuccess();
        ctx.toast('Sin señal: asistencia guardada en cola offline.', 'warn');
      } else {
        playSuccess();
        ctx.toast(`Asistencia guardada (${result.response.data.savedCount} registros).`, 'ok');
        await loadRemote(true);
      }
    } catch (err) {
      playError();
      ctx.toast(err.message || 'No se pudo guardar asistencia', 'err');
    } finally {
      if (btn) {
        btn.disabled = false;
        render();
      }
    }
  }

  async function loadRemote(keepChoice = false) {
    try {
      const payload = keepChoice
        ? { dateStr: state.selectedDate, groupId: state.selectedGroupId }
        : {};
      const res = await callApi('PWA_GET_ATTENDANCE', payload);
      setModuleCache('attendance', res.data);
      hydrateSelection(res.data, keepChoice);
      render();
      ctx.setSubtitle('Actualizado ahora');
    } catch (err) {
      if (state.data) {
        ctx.setSubtitle('Usando caché local');
      } else {
        container.innerHTML = `<div class="card"><div class="alert-box alert-red">${esc(err.message)}</div></div>`;
      }
    }
  }

  if (state.data) {
    hydrateSelection(state.data, false);
  }
  render();
  await loadRemote(false);

  return { refresh: () => loadRemote(true) };
}
