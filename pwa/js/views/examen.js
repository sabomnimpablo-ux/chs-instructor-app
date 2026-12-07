import { callApi, isOfflineEffective } from '../api.js';
import { executeOrQueue } from '../offlineQueue.js';
import { getModuleCache, setModuleCache } from '../storage.js';
import { playTap, playToggle, playCash, playSuccess, playError } from '../sound.js';
import { renderBeltBadge } from '../belts.js';

function esc(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtEur(n) {
  const num = Number(n || 0);
  return `${num.toLocaleString('es-AR', { minimumFractionDigits: 0, maximumFractionDigits: 2 })} €`;
}

export async function renderExamenView(container, ctx) {
  let data = getModuleCache('examen')?.data || null;
  let showGastos = false;
  let backendPending = false;

  function render() {
    if (backendPending) {
      container.innerHTML = `
        <div class="card">
          <div class="card-header">
            <h3 class="card-title">Módulo Examen (Fase 2)</h3>
            <span class="badge badge-amber">Requiere v8.13</span>
          </div>
          <p class="hint" style="margin-top:0;">
            El endpoint desplegado no respondió a las acciones de Fase 2. Verificá que tu WebApp esté actualizada a <code>gas_bot v8.13</code>.
          </p>
          <button type="button" id="ex-preview-demo" class="btn btn-primary">Previsualizar en Modo Demo</button>
        </div>
      `;
      container.querySelector('#ex-preview-demo')?.addEventListener('click', () => {
        playTap();
        ctx.switchToDemoMode?.();
      });
      return;
    }

    if (!data) {
      container.innerHTML = `<div class="card"><p>Cargando examen activo...</p></div>`;
      return;
    }

    const ev = data.evento || {};
    const tot = data.totales || {};
    const cands = data.candidatos || [];
    const gastos = data.gastos || [];
    const isClosed = String(ev.estado || '').toLowerCase().includes('cerrad');
    const isOpen = !isClosed && String(ev.estado || '').toLowerCase().includes('abiert');
    const aprobados = cands.filter((c) => c.aprobado === 'SÍ');
    const noAprobados = cands.filter((c) => c.aprobado === 'NO');
    const pendientesRes = cands.filter((c) => c.aprobado !== 'SÍ' && c.aprobado !== 'NO');

    container.innerHTML = `
      <div class="card hero-card">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;">
          <div>
            <div class="hero-label">${esc(ev.fecha || '—')} · ${esc(ev.sede || '—')}</div>
            <h3 style="margin:4px 0 6px;font-size:1.1rem;">${esc(ev.evento || 'Sin evento activo')}</h3>
          </div>
          <div style="display:flex;align-items:center;gap:6px;">
            <span class="badge ${isOpen ? 'badge-green' : 'badge-gray'}">${esc(ev.estado || '—')}</span>
            <button type="button" id="ex-edit-config" class="btn btn-outline btn-sm" style="background:rgba(255,255,255,0.1);color:#F8FAFC;border-color:rgba(255,255,255,0.22);">Config.</button>
          </div>
        </div>
        <div class="accounts-grid">
          <div class="account-box">
            <small>Inscriptos</small>
            <strong>${tot.pagados || 0}/${tot.totalCandidatos || 0} pag.</strong>
          </div>
          <div class="account-box">
            <small>Recaudado</small>
            <strong>${fmtEur(tot.recaudado)}</strong>
          </div>
          <div class="account-box">
            <small>Neto Est.</small>
            <strong>${fmtEur(tot.neto)}</strong>
          </div>
        </div>
      </div>

      <div class="card dobok-accent">
        <div class="card-header" style="margin-bottom:8px;">
          <div>
            <h3 class="card-title">Cierre y Promoción en Sala</h3>
            <p class="card-sub">${aprobados.length} aprob. · ${noAprobados.length} no aprob. · ${pendientesRes.length} pend.</p>
          </div>
          <span class="badge ${isClosed ? 'badge-green' : 'badge-gold'}">${isClosed ? 'Cerrado' : 'En curso'}</span>
        </div>
        ${
          isClosed
            ? `<div class="badge badge-green" style="margin-bottom:6px;">Examen cerrado · Promociones aplicadas</div>
               <p class="hint" style="margin:0;">Si necesitás reabrirlo o editar fechas/tarifas, usá el botón <strong>Config.</strong> arriba.</p>`
            : `<button type="button" id="ex-close-promote" class="btn btn-primary" style="width:100%;">Cerrar y Promover Examen</button>`
        }
      </div>

      <div class="card">
        <div class="card-header">
          <h3 class="card-title">Gastos del Examen (${gastos.length})</h3>
          <div style="display:flex;gap:6px;">
            <button type="button" id="ex-add-gasto" class="btn btn-outline btn-sm">+ Gasto</button>
            <button type="button" id="ex-toggle-gastos" class="btn btn-ghost btn-sm">${showGastos ? 'Ocultar' : 'Ver'}</button>
          </div>
        </div>
        ${
          showGastos
            ? gastos.length
              ? gastos
                  .map(
                    (g) => `
                    <div class="list-item">
                      <div>
                        <strong>${esc(g.concepto)}</strong>
                        <div class="hint">${esc(g.categoria)} ${g.notas ? `· ${esc(g.notas)}` : ''}</div>
                      </div>
                      <div style="display:flex;align-items:center;gap:8px;">
                        <span class="amount-neg">-${fmtEur(g.costo)}</span>
                        <button type="button" class="btn btn-outline btn-sm" data-del-gasto="${g.row}">✕</button>
                      </div>
                    </div>`
                  )
                  .join('')
              : `<p class="hint" style="margin:0;">Sin gastos cargados.</p>`
            : `<p class="hint" style="margin:0;">Total gastos: ${fmtEur(tot.totalGastos)}</p>`
        }
      </div>

      <div class="card">
        <div class="card-header">
          <h3 class="card-title">Candidatos (${cands.length})</h3>
          <div style="display:flex;align-items:center;gap:6px;">
            <span class="badge badge-blue">${tot.pendientesPago || 0} sin pagar</span>
            <button type="button" id="ex-add-cand" class="btn btn-primary btn-sm">+ Candidato</button>
          </div>
        </div>
        ${
          !cands.length
            ? `<p class="hint">No hay candidatos inscriptos.</p>`
            : cands
                .map((c) => {
                  const isPaid = c.pagado === 'SÍ';
                  const isPlanilla = c.planilla === 'SÍ';
                  const hasDomanda = c.hasDomanda !== false;
                  const isFirma = c.firmaCartacea === 'SÍ';
                  const isPass = c.passaporto === 'SÍ';
                  return `
                  <div style="padding:10px 0;border-bottom:1px solid var(--border);">
                    <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;margin-bottom:6px;">
                      <div>
                        <strong>${esc(c.alumno)}</strong> <span class="hint">(${esc(c.idAlumno)})</span>
                        <div class="student-meta" style="margin:4px 0;">
                          ${renderBeltBadge(c.gradoActual)}
                          <span class="hint">→</span>
                          ${renderBeltBadge(c.gradoAspira)}
                        </div>
                        <div class="hint">${esc(c.sede)} · ${esc(c.grupo)} · ${fmtEur(c.total)}</div>
                      </div>
                      <span class="badge ${c.aprobado === 'SÍ' ? 'badge-green' : c.aprobado === 'NO' ? 'badge-red' : 'badge-gray'}">${esc(c.aprobado)}</span>
                    </div>
                    <div style="display:flex;gap:6px;flex-wrap:wrap;">
                      <button type="button" class="btn btn-sm ${isPaid ? 'btn-success' : 'btn-outline'}"
                        data-ex-toggle="pagado" data-id="${esc(c.idAlumno)}" data-val="${isPaid ? 'NO' : 'SÍ'}">
                        ${isPaid ? '✓ Pagado' : 'Cobrar'}
                      </button>
                      <button type="button" class="btn btn-sm ${isPlanilla ? 'btn-primary' : 'btn-outline'}"
                        data-ex-toggle="planilla" data-id="${esc(c.idAlumno)}" data-val="${isPlanilla ? 'NO' : 'SÍ'}">
                        Planilla: ${isPlanilla ? 'SÍ' : 'NO'}
                      </button>
                      ${
                        hasDomanda
                          ? `<button type="button" class="btn btn-sm ${isFirma ? 'btn-primary' : 'btn-outline'}"
                               data-ex-toggle="firmaCartacea" data-id="${esc(c.idAlumno)}" data-val="${isFirma ? 'NO' : 'SÍ'}">
                               Firma: ${isFirma ? 'SÍ' : 'NO'}
                             </button>`
                          : `<button type="button" class="btn btn-sm btn-outline" disabled title="Aún no envió formulario esame_form">Sin Domanda</button>`
                      }
                      <button type="button" class="btn btn-sm ${isPass ? 'btn-amber' : 'btn-outline'}"
                        data-ex-toggle="passaporto" data-id="${esc(c.idAlumno)}" data-val="${isPass ? 'NO' : 'SÍ'}">
                        Passaporto: ${isPass ? 'SÍ' : 'NO'}
                      </button>
                      <button type="button" class="btn btn-sm btn-outline" data-ex-approve="${esc(c.idAlumno)}">Resultado</button>
                    </div>
                  </div>`;
                })
                .join('')
        }
      </div>
    `;

    bindEvents();
  }

  function bindEvents() {
    container.querySelector('#ex-toggle-gastos')?.addEventListener('click', () => {
      playTap();
      showGastos = !showGastos;
      render();
    });

    container.querySelector('#ex-add-gasto')?.addEventListener('click', () => {
      playTap();
      openAddExpenseModal();
    });

    container.querySelector('#ex-add-cand')?.addEventListener('click', () => {
      playTap();
      openAddCandidateModal();
    });

    container.querySelector('#ex-edit-config')?.addEventListener('click', () => {
      playTap();
      openEditConfigModal();
    });

    container.querySelector('#ex-close-promote')?.addEventListener('click', () => {
      playTap();
      openClosePromoteModal();
    });

    container.querySelectorAll('[data-del-gasto]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const row = Number(btn.getAttribute('data-del-gasto'));
        try {
          const res = await executeOrQueue('PWA_EXAM_SAVE_EXPENSE', { mode: 'DELETE', row }, 'Borrar gasto examen');
          playToggle(false);
          if (res.queued) ctx.toast('Sin señal: eliminación en cola offline.', 'warn');
          else {
            ctx.toast('Gasto eliminado.', 'ok');
            await loadRemote();
          }
        } catch (err) {
          playError();
          ctx.toast(err.message, 'err');
        }
      });
    });

    container.querySelectorAll('[data-ex-toggle]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const idAlumno = btn.getAttribute('data-id');
        const field = btn.getAttribute('data-ex-toggle');
        const nextVal = btn.getAttribute('data-val');
        const fechaExamen = data?.evento?.fecha || '';

        try {
          const res = await executeOrQueue(
            'PWA_EXAM_UPDATE_CANDIDATE',
            { idAlumno, fechaExamen, fields: { [field]: nextVal } },
            `Examen ${idAlumno}`
          );
          if (field === 'pagado' && nextVal === 'SÍ') playCash();
          else playToggle(nextVal === 'SÍ');

          if (res.queued) ctx.toast('Sin señal: cambio en cola offline.', 'warn');
          else {
            ctx.toast(`Actualizado ${field} (${nextVal}).`, 'ok');
            await loadRemote();
          }
        } catch (err) {
          playError();
          ctx.toast(err.message, 'err');
        }
      });
    });

    container.querySelectorAll('[data-ex-approve]').forEach((btn) => {
      btn.addEventListener('click', () => {
        playTap();
        const idAlumno = btn.getAttribute('data-ex-approve');
        const cand = (data?.candidatos || []).find((c) => c.idAlumno === idAlumno);
        if (!cand) return;
        const fechaExamen = data?.evento?.fecha || '';
        const html = `
          <div class="form-stack">
            <p style="margin:0;"><strong>${esc(cand.alumno)}</strong> → ${esc(cand.gradoAspira)}</p>
            <div class="grid-3">
              <button type="button" class="btn btn-success" data-res="SÍ">Aprobado (SÍ)</button>
              <button type="button" class="btn btn-danger" data-res="NO">No Aprob. (NO)</button>
              <button type="button" class="btn btn-outline" data-res="Pendiente">Pendiente</button>
            </div>
          </div>
        `;
        ctx.openModal('Resultado de Examen', html, (modalEl) => {
          modalEl.querySelectorAll('[data-res]').forEach((rBtn) => {
            rBtn.addEventListener('click', async () => {
              const aprobado = rBtn.getAttribute('data-res');
              try {
                const res = await executeOrQueue(
                  'PWA_EXAM_UPDATE_CANDIDATE',
                  { idAlumno, fechaExamen, fields: { aprobado } },
                  `Resultado ${idAlumno}`
                );
                ctx.closeModal();
                playSuccess();
                if (res.queued) ctx.toast('Sin señal: resultado en cola.', 'warn');
                else {
                  ctx.toast(`Resultado: ${aprobado}.`, 'ok');
                  await loadRemote();
                }
              } catch (err) {
                playError();
                ctx.toast(err.message, 'err');
              }
            });
          });
        });
      });
    });
  }

  function openEditConfigModal() {
    const ev = data?.evento || {};
    const isClosed = String(ev.estado || '').toLowerCase().includes('cerrad');
    const html = `
      <form id="ex-cfg-form" class="form-stack">
        <div class="grid-2">
          <div class="field">
            <label for="ex-cfg-fecha">Fecha del examen</label>
            <input id="ex-cfg-fecha" type="date" value="${esc(ev.fecha || '')}" required>
          </div>
          <div class="field">
            <label for="ex-cfg-estado">Estado</label>
            <select id="ex-cfg-estado">
              <option value="Abierto" ${!isClosed ? 'selected' : ''}>Abierto</option>
              <option value="Cerrado" ${isClosed ? 'selected' : ''}>Cerrado</option>
            </select>
          </div>
        </div>
        <div class="field">
          <label for="ex-cfg-evento">Nombre del evento</label>
          <input id="ex-cfg-evento" type="text" value="${esc(ev.evento || '')}" required>
        </div>
        <div class="field">
          <label for="ex-cfg-sede">Sede / Salón</label>
          <input id="ex-cfg-sede" type="text" value="${esc(ev.sede || '')}" required>
        </div>
        <div class="grid-2">
          <div class="field">
            <label for="ex-cfg-tarifa">Tarifa Examen (€)</label>
            <input id="ex-cfg-tarifa" type="number" step="0.01" min="0" value="${Number(ev.tarifaExamen ?? 50)}" required>
          </div>
          <div class="field">
            <label for="ex-cfg-pass">Passaporto (€)</label>
            <input id="ex-cfg-pass" type="number" step="0.01" min="0" value="${Number(ev.tarifaPassaporto ?? 30)}" required>
          </div>
        </div>
        <div class="grid-2">
          <div class="field">
            <label for="ex-cfg-grupos">Grupos / Horarios</label>
            <input id="ex-cfg-grupos" type="text" value="${esc(ev.gruppiOrari || '')}" placeholder="15:30 Bambini · 17:00 Adulti">
          </div>
          <div class="field">
            <label for="ex-cfg-scadenza">Cierre inscripciones</label>
            <input id="ex-cfg-scadenza" type="text" value="${esc(ev.scadenzaIscrizioni || '')}" placeholder="dd/MM/yyyy">
          </div>
        </div>
        <div class="field">
          <label for="ex-cfg-notas">Notas públicas</label>
          <input id="ex-cfg-notas" type="text" value="${esc(ev.notePubbliche || '')}" placeholder="Dobok pulito, cintura e protezioni.">
        </div>
        <button type="submit" class="btn btn-primary btn-lg">Guardar Configuración</button>
      </form>
    `;

    ctx.openModal('Configuración del Examen', html, (modalEl) => {
      modalEl.querySelector('#ex-cfg-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const payload = {
          fecha: modalEl.querySelector('#ex-cfg-fecha').value.trim(),
          estado: modalEl.querySelector('#ex-cfg-estado').value,
          evento: modalEl.querySelector('#ex-cfg-evento').value.trim(),
          sede: modalEl.querySelector('#ex-cfg-sede').value.trim(),
          tarifaExamen: Number(modalEl.querySelector('#ex-cfg-tarifa').value || 0),
          tarifaPassaporto: Number(modalEl.querySelector('#ex-cfg-pass').value || 0),
          gruppiOrari: modalEl.querySelector('#ex-cfg-grupos').value.trim(),
          scadenzaIscrizioni: modalEl.querySelector('#ex-cfg-scadenza').value.trim(),
          notePubbliche: modalEl.querySelector('#ex-cfg-notas').value.trim()
        };
        try {
          const res = await executeOrQueue('PWA_EXAM_UPDATE_CONFIG', payload, 'Config. Examen');
          ctx.closeModal();
          playSuccess();
          if (res.queued) ctx.toast('Sin señal: configuración en cola offline.', 'warn');
          else {
            ctx.toast('Configuración del examen guardada.', 'ok');
            await loadRemote();
          }
        } catch (err) {
          playError();
          ctx.toast(
            err.errorCode === 'UNKNOWN_ACTION'
              ? 'Configurar examen requiere gas_bot v8.16.'
              : err.message,
            'err'
          );
        }
      });
    });
  }

  function openClosePromoteModal() {
    const ev = data?.evento || {};
    const cands = data?.candidatos || [];
    const aprobados = cands.filter((c) => c.aprobado === 'SÍ');
    const pendientes = cands.filter((c) => c.aprobado !== 'SÍ' && c.aprobado !== 'NO');

    const html = `
      <div class="form-stack">
        <p style="margin:0;"><strong>${esc(ev.evento || 'Examen')}</strong> · ${esc(ev.fecha || '')}</p>

        ${
          pendientes.length > 0
            ? `<div class="alert-box alert-amber">Hay <strong>${pendientes.length}</strong> candidato(s) con resultado Pendiente: no serán promovidos al cerrar.</div>`
            : ''
        }

        ${
          aprobados.length > 0
            ? `<div>
                <div class="hint" style="margin-bottom:6px;">Ascensos a aplicar en <code>ALUNNI_AREZZO</code> (${aprobados.length}):</div>
                <div style="max-height:220px;overflow-y:auto;border:1px solid var(--border);border-radius:11px;padding:6px 10px;">
                  ${aprobados
                    .map(
                      (c) => `
                    <div class="list-item" style="padding:7px 0;">
                      <div>
                        <strong>${esc(c.alumno)}</strong>
                        <div class="student-meta" style="margin-top:4px;">
                          ${renderBeltBadge(c.gradoActual)}
                          <span class="hint">→</span>
                          ${renderBeltBadge(c.gradoAspira)}
                        </div>
                      </div>
                    </div>`
                    )
                    .join('')}
                </div>
              </div>`
            : `<div class="alert-box alert-blue">No hay alumnos marcados como <strong>Aprobado (SÍ)</strong>. Al confirmar se cerrará el evento sin promover cinturones.</div>`
        }

        <label class="confirm-check">
          <input type="checkbox" id="ex-confirm-close-chk">
          <span>Confirmo cerrar el examen y promover los cinturones aprobados en la planilla oficial.</span>
        </label>

        <button type="button" id="ex-confirm-close-btn" class="btn btn-danger btn-lg" disabled>
          Confirmar Cierre y Promoción
        </button>
      </div>
    `;

    ctx.openModal('Cerrar y Promover Examen', html, (modalEl) => {
      const chk = modalEl.querySelector('#ex-confirm-close-chk');
      const btn = modalEl.querySelector('#ex-confirm-close-btn');

      chk?.addEventListener('change', () => {
        btn.disabled = !chk.checked;
      });

      btn?.addEventListener('click', async () => {
        if (!chk.checked) return;
        if (isOfflineEffective()) {
          playError();
          ctx.toast('El cierre y promoción requiere conexión activa.', 'err');
          return;
        }
        playTap();
        btn.disabled = true;
        btn.textContent = 'Cerrando y promoviendo...';
        try {
          const res = await callApi('PWA_EXAM_CLOSE_AND_PROMOTE', {
            fechaExamen: ev.fecha || '',
            confirm: true
          });
          ctx.closeModal();
          playSuccess();
          const count = res?.data?.promotedCount ?? aprobados.length;
          ctx.toast(`Examen cerrado. ${count} alumno(s) promovido(s).`, 'ok');
          await loadRemote();
        } catch (err) {
          playError();
          btn.disabled = false;
          btn.textContent = 'Confirmar Cierre y Promoción';
          ctx.toast(
            err.errorCode === 'UNKNOWN_ACTION'
              ? 'Cierre y promoción requieren gas_bot v8.16.'
              : err.message || 'No se pudo cerrar el examen.',
            'err'
          );
        }
      });
    });
  }

  async function openAddCandidateModal() {
    let students = getModuleCache('students')?.data?.students || [];
    if (!students.length) {
      try {
        const stRes = await callApi('PWA_GET_STUDENTS', { includeInactive: false });
        students = stRes.data?.students || [];
        setModuleCache('students', stRes.data);
      } catch (_) {}
    }

    const existingIds = new Set((data?.candidatos || []).map((c) => c.idAlumno));
    const available = students.filter((s) => !existingIds.has(s.id));
    const firstGroup = String(data?.evento?.gruppiOrari || '').split(',')[0].trim();

    const html = `
      <form id="ex-cand-form" class="form-stack">
        <div class="field">
          <label for="ex-c-id">Alumno</label>
          <select id="ex-c-id" required>
            <option value="">Seleccionar alumno...</option>
            ${available.map((s) => `<option value="${esc(s.id)}">${esc(s.cognomeNome)} (${esc(s.grado)})</option>`).join('')}
          </select>
        </div>
        <div class="grid-2">
          <div class="field">
            <label for="ex-c-grupo">Grupo / Horario</label>
            <input id="ex-c-grupo" type="text" placeholder="${esc(firstGroup ? `Auto (ej. ${firstGroup})` : 'Auto (ej. 1° Grupo (19:30))')}">
          </div>
          <div class="field">
            <label for="ex-c-pass">Passaporto (+30 €)</label>
            <select id="ex-c-pass">
              <option value="AUTO" selected>Auto (según ficha)</option>
              <option value="NO">NO</option>
              <option value="SÍ">SÍ</option>
            </select>
          </div>
        </div>
        <div class="field">
          <label for="ex-c-grado">Grado al que aspira (opcional, auto-sugiere)</label>
          <input id="ex-c-grado" type="text" placeholder="Ej. 7° Kup (Gialla/Verde)">
        </div>
        <button type="submit" class="btn btn-primary btn-lg">Sumar al Examen</button>
      </form>
    `;

    ctx.openModal('Sumar Candidato al Examen', html, (modalEl) => {
      modalEl.querySelector('#ex-cand-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const idAlumno = modalEl.querySelector('#ex-c-id').value;
        const grupo = modalEl.querySelector('#ex-c-grupo').value.trim();
        const passaporto = modalEl.querySelector('#ex-c-pass').value;
        const gradoAspira = modalEl.querySelector('#ex-c-grado').value.trim();

        const payload = { idAlumno };
        if (passaporto !== 'AUTO') payload.passaporto = passaporto;
        if (grupo) payload.grupo = grupo;
        if (gradoAspira) payload.gradoAspira = gradoAspira;

        try {
          const res = await executeOrQueue('PWA_EXAM_ADD_CANDIDATE', payload, `Candidato ${idAlumno}`);
          ctx.closeModal();
          playSuccess();
          if (res.queued) ctx.toast('Sin señal: candidato en cola offline.', 'warn');
          else {
            ctx.toast('Candidato sumado al examen.', 'ok');
            await loadRemote();
          }
        } catch (err) {
          playError();
          ctx.toast(
            err.errorCode === 'UNKNOWN_ACTION'
              ? 'Alta de candidatos requiere gas_bot v8.14.'
              : err.message,
            'err'
          );
        }
      });
    });
  }

  function openAddExpenseModal() {
    const html = `
      <form id="ex-gasto-form" class="form-stack">
        <div class="field">
          <label for="ex-g-concepto">Concepto</label>
          <input id="ex-g-concepto" type="text" required placeholder="Ej. Diplomas y cinturones">
        </div>
        <div class="grid-2">
          <div class="field">
            <label for="ex-g-cat">Categoría</label>
            <input id="ex-g-cat" type="text" value="Material">
          </div>
          <div class="field">
            <label for="ex-g-costo">Costo (€)</label>
            <input id="ex-g-costo" type="number" step="0.01" min="0.01" required inputmode="decimal">
          </div>
        </div>
        <div class="field">
          <label for="ex-g-notas">Notas</label>
          <input id="ex-g-notas" type="text" placeholder="Opcional">
        </div>
        <button type="submit" class="btn btn-primary btn-lg">Guardar Gasto</button>
      </form>
    `;
    ctx.openModal('Agregar Gasto de Examen', html, (modalEl) => {
      modalEl.querySelector('#ex-gasto-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const concepto = modalEl.querySelector('#ex-g-concepto').value.trim();
        const categoria = modalEl.querySelector('#ex-g-cat').value.trim();
        const costo = Number(modalEl.querySelector('#ex-g-costo').value);
        const notas = modalEl.querySelector('#ex-g-notas').value.trim();
        try {
          const res = await executeOrQueue(
            'PWA_EXAM_SAVE_EXPENSE',
            { mode: 'ADD', concepto, categoria, costo, notas },
            `Gasto examen ${costo}€`
          );
          ctx.closeModal();
          playSuccess();
          if (res.queued) ctx.toast('Sin señal: gasto en cola offline.', 'warn');
          else {
            ctx.toast('Gasto agregado.', 'ok');
            await loadRemote();
          }
        } catch (err) {
          playError();
          ctx.toast(err.message, 'err');
        }
      });
    });
  }

  async function loadRemote() {
    try {
      const res = await callApi('PWA_GET_EXAMEN', {});
      backendPending = false;
      data = res.data;
      setModuleCache('examen', data);
      render();
      ctx.setSubtitle('Actualizado ahora');
    } catch (err) {
      if (err.errorCode === 'UNKNOWN_ACTION') {
        backendPending = true;
        render();
        ctx.setSubtitle('Requiere v8.13');
      } else if (data) {
        ctx.setSubtitle('Usando caché local');
      } else {
        container.innerHTML = `<div class="card"><div class="alert-box alert-red">${esc(err.message)}</div></div>`;
      }
    }
  }

  render();
  await loadRemote();
  return { refresh: loadRemote };
}
