import { callApi } from '../api.js';
import { executeOrQueue } from '../offlineQueue.js';
import { getModuleCache, setModuleCache } from '../storage.js';
import { PASSAPORTO_OPTIONS, SEDES } from '../mockData.js';
import { playTap, playSuccess, playError } from '../sound.js';
import { renderBeltBadge } from '../belts.js';
import { buildChsMessage, openWhatsAppModal, waHref } from '../whatsapp.js';

function esc(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function normSede(v) {
  return String(v || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function fmtEur(n) {
  const num = Number(n || 0);
  return `${num.toLocaleString('es-AR', { minimumFractionDigits: 0, maximumFractionDigits: 2 })} €`;
}

function renderAsdBadge(asdSemaforo) {
  const val = typeof asdSemaforo === 'string'
    ? asdSemaforo
    : asdSemaforo && asdSemaforo.tesseraOk && asdSemaforo.ammissioneOk
      ? 'ok'
      : asdSemaforo
        ? 'pending'
        : 'unknown';

  if (val === 'ok') return '<span class="badge badge-green">ASD OK</span>';
  if (val === 'pending') return '<span class="badge badge-amber">ASD Pend.</span>';
  return '<span class="badge badge-gray">ASD ?</span>';
}

export async function renderInfoView(container, ctx) {
  let data = getModuleCache('students')?.data || null;
  let search = '';
  let filter = 'all'; // 'all' | sede | 'alertas' | 'pruebas'
  let includeInactive = false;

  function hasAlert(s) {
    const cuotaBad = ['Vencida', 'Pendiente', 'Este mes'].includes(s.cuotaEstado) || s.cuotaProximoCobro === 'Nov 2026';
    const certBad = !s.certOk;
    const asdBad =
      s.asdSemaforo === 'pending' ||
      (typeof s.asdSemaforo === 'object' && s.asdSemaforo && (!s.asdSemaforo.tesseraOk || !s.asdSemaforo.certOk || !s.asdSemaforo.ammissioneOk));
    return cuotaBad || certBad || asdBad;
  }

  function render() {
    if (!data) {
      container.innerHTML = `<div class="card"><p>Cargando alumnos y pruebas...</p></div>`;
      return;
    }

    const trialsCount = (data.pendingTrials || []).length;
    const chips = [
      { id: 'all', label: `Todos (${(data.students || []).length})` },
      { id: 'alertas', label: '⚠ Alertas' },
      { id: 'pruebas', label: `Pruebas (${trialsCount})` },
      ...SEDES.map((s) => ({ id: s, label: s }))
    ];

    const q = search.trim().toLowerCase();

    container.innerHTML = `
      <div class="card">
        <div style="display:flex;gap:8px;align-items:center;margin-bottom:10px;">
          <input id="info-search" type="search" placeholder="Buscar alumno o ID (AR-...)" value="${esc(search)}"
            style="flex:1;min-height:44px;padding:8px 12px;border:1px solid #cbd5e1;border-radius:10px;font-size:0.95rem;">
          <button type="button" id="info-new-btn" class="btn btn-primary btn-sm">+ Nuevo</button>
        </div>

        <div class="chips-row">
          ${chips
            .map(
              (c) => `<button type="button" class="chip ${filter === c.id ? 'active' : ''}" data-filter="${esc(c.id)}">${esc(c.label)}</button>`
            )
            .join('')}
        </div>

        <label style="display:flex;align-items:center;gap:8px;font-size:0.82rem;color:var(--muted);">
          <input id="info-inactive-chk" type="checkbox" ${includeInactive ? 'checked' : ''}>
          Incluir alumnos inactivos
        </label>
      </div>

      ${filter === 'pruebas' ? renderTrialsList(q) : renderStudentsList(q)}
    `;

    bindEvents();
  }

  function renderTrialsList(q) {
    const trials = (data.pendingTrials || []).filter(
      (t) =>
        !q ||
        t.nomeAllievo.toLowerCase().includes(q) ||
        t.sedeScelta.toLowerCase().includes(q) ||
        t.provaId.toLowerCase().includes(q)
    );

    if (!trials.length) {
      return `<div class="card"><p class="hint">No hay solicitudes de prueba para mostrar.</p></div>`;
    }

    return trials
      .map((t) => {
        const wa = waHref(
          t.telefono,
          buildChsMessage('prueba', { nome: t.nomeAllievo, sede: t.sedeScelta, turno: t.turnoOrario })
        );
        return `
          <div class="card">
            <div class="card-header">
              <div>
                <strong>${esc(t.nomeAllievo)}</strong>
                <div class="hint">${esc(t.provaId)} · ${esc(t.sedeScelta)} (${esc(t.turnoOrario)})</div>
              </div>
              <span class="badge ${t.stato === 'Prenotata' ? 'badge-blue' : t.stato === 'Provato' ? 'badge-amber' : 'badge-green'}">${esc(t.stato)}</span>
            </div>
            <p class="hint" style="margin:0 0 8px;">
              ${t.genitoreTutore ? `Tutor: ${esc(t.genitoreTutore)} · ` : ''}Edad: ${esc(t.eta || t.fasciaEta)}
              ${t.note ? ` · "${esc(t.note)}"` : ''}
            </p>
            <div style="display:flex;gap:8px;flex-wrap:wrap;">
              ${wa ? `<a href="${esc(wa)}" target="_blank" rel="noopener" class="btn btn-success btn-sm">WhatsApp</a>` : ''}
              <button type="button" class="btn btn-outline btn-sm" data-prova-status="${esc(t.provaId)}">Cambiar estado</button>
            </div>
          </div>
        `;
      })
      .join('');
  }

  function renderStudentsList(q) {
    const students = (data.students || []).filter((s) => {
      if (filter === 'alertas' && !hasAlert(s)) return false;
      if (SEDES.includes(filter) && normSede(s.sede) !== normSede(filter)) return false;
      if (!q) return true;
      return (
        s.cognomeNome.toLowerCase().includes(q) ||
        s.id.toLowerCase().includes(q) ||
        s.sede.toLowerCase().includes(q)
      );
    });

    if (!students.length) {
      return `<div class="card"><p class="hint">No hay alumnos que coincidan con la búsqueda.</p></div>`;
    }

    return students
      .map((s) => {
        return `
          <div class="card" style="padding:12px;">
            <div class="card-header" style="margin-bottom:6px;">
              <div style="min-width:0;">
                <strong style="font-size:0.98rem;">${esc(s.cognomeNome)}</strong>
                <div class="hint">${esc(s.id)} · ${esc(s.sede)}</div>
              </div>
              <span class="badge ${s.stato === 'Attivo' ? 'badge-green' : s.stato === 'Istruttrice' ? 'badge-blue' : 'badge-gray'}">${esc(s.stato)}</span>
            </div>
            <div class="student-meta" style="margin-bottom:10px;">
              ${renderBeltBadge(s.grado)}
              <span class="badge ${s.certOk ? 'badge-green' : 'badge-red'}">${s.certOk ? 'Certificado OK' : 'Certificado Pendiente'}</span>
              <span class="badge ${s.cuotaEstado === 'Pendiente' ? 'badge-red' : 'badge-blue'}">Cuota: ${esc(s.cuotaProximoCobro || s.cuotaEstado || '—')}</span>
              ${renderAsdBadge(s.asdSemaforo)}
            </div>
            <div style="display:flex;gap:8px;">
              <button type="button" class="btn btn-primary btn-sm" style="flex:1;" data-open-detail="${esc(s.id)}">Ver Ficha Completa</button>
              <button type="button" class="btn btn-outline btn-sm" data-wa-student="${esc(s.id)}">WhatsApp</button>
            </div>
          </div>
        `;
      })
      .join('');
  }

  function bindEvents() {
    const searchEl = container.querySelector('#info-search');
    searchEl?.addEventListener('input', (e) => {
      search = e.target.value;
      render();
      const nextInput = container.querySelector('#info-search');
      if (nextInput) {
        nextInput.focus();
        nextInput.setSelectionRange(search.length, search.length);
      }
    });

    container.querySelectorAll('[data-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        playTap();
        filter = btn.getAttribute('data-filter');
        render();
      });
    });

    container.querySelector('#info-inactive-chk')?.addEventListener('change', async (e) => {
      playTap();
      includeInactive = e.target.checked;
      await loadRemote();
    });

    container.querySelector('#info-new-btn')?.addEventListener('click', () => {
      playTap();
      openUpsertModal(null);
    });

    container.querySelectorAll('[data-open-detail]').forEach((btn) => {
      btn.addEventListener('click', () => {
        playTap();
        openDetailModal(btn.getAttribute('data-open-detail'));
      });
    });

    container.querySelectorAll('[data-wa-student]').forEach((btn) => {
      btn.addEventListener('click', () => {
        playTap();
        const id = btn.getAttribute('data-wa-student');
        const st = (data?.students || []).find((x) => x.id === id);
        if (!st) return;
        const cuotaBad =
          ['Vencida', 'Pendiente', 'Este mes'].includes(st.cuotaEstado) ||
          st.cuotaProximoCobro === 'Nov 2026';
        const autoTpl = !st.certOk ? 'certificado' : cuotaBad ? 'cuota' : 'faltas';
        openWhatsAppModal(ctx, st, autoTpl);
      });
    });

    container.querySelectorAll('[data-prova-status]').forEach((btn) => {
      btn.addEventListener('click', () => {
        playTap();
        openTrialStatusModal(btn.getAttribute('data-prova-status'));
      });
    });
  }

  async function openDetailModal(id) {
    ctx.openModal('Ficha de Alumno', `<p>Cargando ficha completa de ${esc(id)}...</p>`);
    try {
      const res = await callApi('PWA_GET_STUDENT_DETAIL', { id });
      const d = res.data || {};
      const s = d.student || d;
      const cuota = d.cuota || null;
      const presenze = d.recentPresenze || [];
      const movimenti = d.recentMovimenti || [];
      const asd = d.asdStatus || {};
      const absStreak = Number(d.absStreak || 0);
      const wa = waHref(s.cellulare);

      const asdLine =
        asd.status === 'unknown'
          ? 'Sin datos en ASD-Control'
          : `Tessera: ${asd.tesseraOk ? 'OK' : 'Pend.'} · Cert.: ${asd.certOk ? 'OK' : 'Pend.'} · Amm.: ${asd.ammissioneOk ? 'OK' : 'Pend.'}${asd.motivo ? ` (${asd.motivo})` : ''}`;

      const html = `
        <div class="form-stack">
          <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;">
            <div>
              <strong style="font-size:1.1rem;">${esc(s.cognomeNome)}</strong>
              <div class="hint" style="margin-bottom:4px;">${esc(s.id)} · ${esc(s.sede)}</div>
              ${renderBeltBadge(s.grado)}
            </div>
            <button type="button" id="detail-edit-btn" class="btn btn-outline btn-sm">Editar</button>
          </div>

          <div class="alert-box ${s.saluteNoteMediche && !s.saluteNoteMediche.toLowerCase().startsWith('nessuna') ? 'alert-red' : 'alert-blue'}">
            <strong>Salud / Notas Médicas:</strong> ${esc(s.saluteNoteMediche || 'Sin notas declaradas')}<br>
            <strong>Contacto Emergencia:</strong> ${esc(s.contattoEmergenza || 'No informado')}
          </div>

          <div class="kv-grid">
            <div class="kv-item"><small>Teléfono</small><strong>${esc(s.cellulare || '—')}</strong></div>
            <div class="kv-item"><small>Fecha Nac. / Edad</small><strong>${esc(s.dataDiNascita || '—')} (${esc(s.eta || '—')})</strong></div>
            <div class="kv-item"><small>Codice Fiscale</small><strong>${esc(s.codiceFiscale || '—')}</strong></div>
            <div class="kv-item"><small>Passaporto Sportivo</small><strong>${esc(s.passaportoSportivo || '—')}</strong></div>
            <div class="kv-item"><small>Certificado Médico</small><strong>${esc(s.certificatoMedico || '—')}</strong></div>
            <div class="kv-item"><small>UISP</small><strong>${esc(s.tesseramentoUisp || '—')}</strong></div>
          </div>

          <div class="kv-item">
            <small>Dirección</small>
            <strong>${esc(s.indirizzo || '—')}</strong>
          </div>
          <div class="kv-item">
            <small>Notas / Familia</small>
            <strong>${esc(s.noteFamiglia || '—')}</strong>
          </div>

          <div class="kv-item">
            <small>Estado de Cuota</small>
            <strong>${cuota ? `${esc(cuota.modalidad)} · Pagado hasta ${esc(cuota.pagadoHasta)} · Próximo: ${esc(cuota.proximoCobro)}` : esc(s.statoQuota || '—')}</strong>
          </div>

          <div class="kv-item">
            <small>Cumplimiento ASD-Control</small>
            <strong>${esc(asdLine)}</strong>
            ${
              asd.certDriveUrl || asd.domandaPdfUrl
                ? `<div style="display:flex;gap:8px;margin-top:6px;flex-wrap:wrap;">
                     ${asd.certDriveUrl ? `<a href="${esc(asd.certDriveUrl)}" target="_blank" rel="noopener" class="btn btn-outline btn-sm">Ver Certificado</a>` : ''}
                     ${asd.domandaPdfUrl ? `<a href="${esc(asd.domandaPdfUrl)}" target="_blank" rel="noopener" class="btn btn-outline btn-sm">Ver Domanda PDF</a>` : ''}
                   </div>`
                : ''
            }
          </div>

          <div>
            <small class="hint" style="display:block;margin-bottom:4px;">Últimas asistencias (Racha faltas: ${absStreak})</small>
            ${
              presenze.length
                ? presenze
                    .slice(0, 8)
                    .map((p) => {
                      const fecha = p.data || p.dateStr || '';
                      const mark = p.presente || p.status || '';
                      const isSi = mark === 'SÍ' || mark === 'SI';
                      return `<span class="badge ${isSi ? 'badge-green' : 'badge-red'}" style="margin:2px;">${esc(fecha)}: ${esc(mark)}</span>`;
                    })
                    .join('')
                : `<span class="hint">Sin registros recientes</span>`
            }
          </div>

          ${
            movimenti.length
              ? `<div>
                   <small class="hint" style="display:block;margin-bottom:4px;">Últimos movimientos</small>
                   ${movimenti
                     .slice(0, 5)
                     .map(
                       (m) => `
                       <div class="list-item" style="padding:6px 0;">
                         <div style="min-width:0;flex:1;">
                           <strong style="font-size:0.84rem;display:block;">${esc(m.tipo)}</strong>
                           <span class="hint">${esc(m.fecha)} · ${esc(m.metodo)}</span>
                         </div>
                         <strong style="white-space:nowrap;">${fmtEur(m.importe)}</strong>
                       </div>`
                     )
                     .join('')}
                 </div>`
              : ''
          }

          ${wa ? `<a href="${esc(wa)}" target="_blank" rel="noopener" class="btn btn-success btn-lg">Abrir WhatsApp</a>` : ''}
        </div>
      `;

      ctx.openModal(`Ficha · ${s.id}`, html, (modalEl) => {
        modalEl.querySelector('#detail-edit-btn')?.addEventListener('click', () => openUpsertModal(s));
      });
    } catch (err) {
      ctx.toast(err.message, 'err');
      ctx.closeModal();
    }
  }

  function openUpsertModal(existing) {
    const isEdit = Boolean(existing);
    const html = `
      <form id="student-form" class="form-stack">
        <div class="field">
          <label for="st-name">Apellido y Nombre</label>
          <input id="st-name" type="text" required value="${esc(existing?.cognomeNome || '')}">
        </div>
        <div class="grid-2">
          <div class="field">
            <label for="st-sede">Sede</label>
            <select id="st-sede">
              ${SEDES.map((s) => `<option value="${esc(s)}" ${normSede(existing?.sede) === normSede(s) ? 'selected' : ''}>${esc(s)}</option>`).join('')}
            </select>
          </div>
          <div class="field">
            <label for="st-stato">Estado</label>
            <select id="st-stato">
              ${['Attivo', 'Inattivo', 'Istruttrice'].map((st) => `<option value="${st}" ${existing?.stato === st ? 'selected' : ''}>${st}</option>`).join('')}
            </select>
          </div>
        </div>
        <div class="grid-2">
          <div class="field">
            <label for="st-turno">Turno (usar + si tiene varios)</label>
            <input id="st-turno" type="text" value="${esc(existing?.turno || 'Adulti')}">
          </div>
          <div class="field">
            <label for="st-dob">Fecha Nac. (dd/MM/yyyy)</label>
            <input id="st-dob" type="text" placeholder="dd/MM/yyyy" value="${esc(existing?.dataDiNascita || '')}">
          </div>
        </div>
        <div class="grid-2">
          <div class="field">
            <label for="st-grado">Grado / Cintura</label>
            <input id="st-grado" type="text" value="${esc(existing?.grado || '10° Kup (Bianca)')}">
          </div>
          <div class="field">
            <label for="st-tel">Teléfono</label>
            <input id="st-tel" type="tel" value="${esc(existing?.cellulare || '')}">
          </div>
        </div>
        <div class="field">
          <label for="st-emerg">Contacto de Emergencia</label>
          <input id="st-emerg" type="text" value="${esc(existing?.contattoEmergenza || '')}">
        </div>
        <div class="field">
          <label for="st-salute">Salud / Notas Médicas</label>
          <textarea id="st-salute">${esc(existing?.saluteNoteMediche || '')}</textarea>
        </div>
        <div class="grid-2">
          <div class="field">
            <label for="st-cert">Certificado Médico</label>
            <input id="st-cert" type="text" value="${esc(existing?.certificatoMedico || 'Da consegnare')}">
          </div>
          <div class="field">
            <label for="st-pass">Passaporto Sportivo</label>
            <select id="st-pass">
              ${PASSAPORTO_OPTIONS.map((p) => `<option value="${esc(p)}" ${existing?.passaportoSportivo === p ? 'selected' : ''}>${esc(p)}</option>`).join('')}
            </select>
          </div>
        </div>
        <div class="field">
          <label for="st-fam">Notas / Familia</label>
          <input id="st-fam" type="text" value="${esc(existing?.noteFamiglia || '')}">
        </div>
        <button type="submit" class="btn btn-primary btn-lg">${isEdit ? 'Guardar Cambios' : 'Crear Alumno'}</button>
      </form>
    `;

    ctx.openModal(isEdit ? `Editar ${existing.id}` : 'Nuevo Alumno', html, (modalEl) => {
      modalEl.querySelector('#student-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const fields = {
          cognomeNome: modalEl.querySelector('#st-name').value.trim(),
          sede: modalEl.querySelector('#st-sede').value,
          stato: modalEl.querySelector('#st-stato').value,
          turno: modalEl.querySelector('#st-turno').value.trim(),
          dataDiNascita: modalEl.querySelector('#st-dob').value.trim(),
          grado: modalEl.querySelector('#st-grado').value.trim(),
          cellulare: modalEl.querySelector('#st-tel').value.trim(),
          contattoEmergenza: modalEl.querySelector('#st-emerg').value.trim(),
          saluteNoteMediche: modalEl.querySelector('#st-salute').value.trim(),
          certificatoMedico: modalEl.querySelector('#st-cert').value.trim(),
          passaportoSportivo: modalEl.querySelector('#st-pass').value,
          noteFamiglia: modalEl.querySelector('#st-fam').value.trim()
        };

        try {
          const res = await executeOrQueue(
            'PWA_UPSERT_STUDENT',
            { mode: isEdit ? 'UPDATE' : 'CREATE', id: existing?.id, fields },
            isEdit ? `Editar ${existing.id}` : 'Nuevo alumno'
          );
          ctx.closeModal();
          playSuccess();
          if (res.queued) {
            ctx.toast('Sin señal: cambios en cola offline.', 'warn');
          } else {
            ctx.toast(isEdit ? 'Alumno actualizado.' : 'Alumno creado.', 'ok');
            await loadRemote();
          }
        } catch (err) {
          playError();
          ctx.toast(err.message, 'err');
        }
      });
    });
  }

  function openTrialStatusModal(provaId) {
    const prova = (data?.pendingTrials || []).find((t) => t.provaId === provaId);
    if (!prova) return;
    const estados = ['Prenotata', 'Provato', 'Iscritto ✅', 'Non interessato', 'Annullato'];

    const html = `
      <form id="prova-form" class="form-stack">
        <p style="margin:0;"><strong>${esc(prova.nomeAllievo)}</strong> (${esc(prova.provaId)})</p>
        <div class="field">
          <label for="pr-stato">Estado</label>
          <select id="pr-stato">
            ${estados.map((s) => `<option value="${esc(s)}" ${prova.stato === s ? 'selected' : ''}>${esc(s)}</option>`).join('')}
          </select>
        </div>
        <div class="field">
          <label for="pr-nota">Notas internas</label>
          <textarea id="pr-nota">${esc(prova.noteInterne || '')}</textarea>
        </div>
        <button type="submit" class="btn btn-primary btn-lg">Actualizar Estado</button>
      </form>
    `;

    ctx.openModal('Estado de Prueba', html, (modalEl) => {
      modalEl.querySelector('#prova-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const stato = modalEl.querySelector('#pr-stato').value;
        const noteInterne = modalEl.querySelector('#pr-nota').value.trim();
        try {
          const res = await executeOrQueue(
            'PWA_PROVA_UPDATE_STATUS',
            { provaId, stato, noteInterne },
            `Prueba ${provaId}`
          );
          ctx.closeModal();
          playSuccess();
          if (res.queued) {
            ctx.toast('Sin señal: actualización en cola offline.', 'warn');
          } else {
            ctx.toast('Prueba actualizada.', 'ok');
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
      const res = await callApi('PWA_GET_STUDENTS', { includeInactive });
      data = res.data;
      setModuleCache('students', data);
      render();
      ctx.setSubtitle('Actualizado ahora');
    } catch (err) {
      if (data) {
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
