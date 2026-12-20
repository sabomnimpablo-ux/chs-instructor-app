import { callApi } from '../api.js';
import { tr } from '../i18n.js';
import { formatMoney, getProfile, isArsProfile, isFeatureEnabled } from '../profile.js';
import { enqueueAndSync, hasPendingForModule, subscribeSyncComplete, withSubmitLock } from '../offlineQueue.js';
import { getConfig, getModuleCache, isModuleCacheFresh, setModuleCache } from '../storage.js';
import { LIBRETA_ITFU_OPTIONS, PASSAPORTO_OPTIONS, SEDES } from '../mockData.js';
import { playTap, playSuccess, playError } from '../sound.js';
import { renderBeltBadge } from '../belts.js';
import { openQuickStudentModal } from '../quickStudentModal.js';
import { detectDuplicatePairs, dismissDupPair, findSimilarStudents, mergeStudentObjects } from '../studentDuplicates.js';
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
  return formatMoney(n);
}

function getAvailableSedes(data) {
  if (Array.isArray(data?.sedes) && data.sedes.length) return data.sedes;
  const pSedes = getProfile().sedes;
  if (Array.isArray(pSedes) && pSedes.length) return pSedes;
  return SEDES;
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

function displayTrialStatus(raw, isAsd) {
  const s = String(raw || '').trim();
  if (isAsd) return s;
  const low = s.toLowerCase();
  if (low === 'prenotata') return 'Reservada';
  if (low === 'provato') return 'Probó';
  if (low.startsWith('iscritto')) return 'Inscripto ✅';
  if (low === 'non interessato') return 'No interesado';
  if (low === 'annullato') return 'Cancelada';
  return s;
}

function trialBadgeClass(raw) {
  const s = String(raw || '').toLowerCase();
  if (s.includes('reservad') || s.includes('prenotat')) return 'badge-blue';
  if (s.includes('prob') || s.includes('provat')) return 'badge-amber';
  if (s.includes('no interes') || s.includes('non interes') || s.includes('cancel') || s.includes('annull')) return 'badge-gray';
  return 'badge-green';
}

export async function renderInfoView(container, ctx) {
  let destroyed = false;
  const isAlive = () => !destroyed && (ctx.isActive ? ctx.isActive() : true);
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
    if (!isAlive()) return;
    if (!data) {
      container.innerHTML = `<div class="card"><p>${tr('Cargando alumnos y pruebas...', 'Caricamento allievi e prove...')}</p></div>`;
      return;
    }

    const isAsd = isFeatureEnabled('asdCompliance');
    const trialsCount = (data.pendingTrials || []).length;
    const sedesList = getAvailableSedes(data);
    const chips = [
      { id: 'all', label: `${tr('Todos', 'Tutti')} (${(data.students || []).length})` },
      { id: 'alertas', label: `⚠ ${tr('Alertas', 'Avvisi')}` },
      { id: 'pruebas', label: `${tr('Pruebas', 'Prove')} (${trialsCount})` },
      ...sedesList.map((s) => ({ id: s, label: s }))
    ];

    const q = search.trim().toLowerCase();
    const searchPlaceholder = isAsd ? tr('Buscar alumno o ID (AR-...)', 'Cerca allievo o ID (AR-...)') : 'Buscar alumno o ID';

    const topActionHtml = `<div style="display:flex;flex-direction:column;gap:8px;margin-bottom:10px;">
           <input id="info-search" type="search" placeholder="${esc(searchPlaceholder)}" value="${esc(search)}"
             style="width:100%;min-height:44px;padding:8px 12px;border:1px solid #cbd5e1;border-radius:10px;font-size:0.95rem;">
           <div style="display:flex;gap:8px;">
             <button type="button" id="info-new-btn" class="btn btn-primary btn-sm" style="flex:1;">+ ${tr('Nuevo', 'Nuovo')}</button>
             <button type="button" id="info-quick-btn" class="btn btn-outline btn-sm" style="flex:1;">⚡ ${tr('Carga rápida', 'Rapido')}</button>
           </div>
         </div>`;

    container.innerHTML = `
      <div class="card">
        ${topActionHtml}

        <div class="chips-row">
          ${chips
            .map(
              (c) => `<button type="button" class="chip ${filter === c.id ? 'active' : ''}" data-filter="${esc(c.id)}">${esc(c.label)}</button>`
            )
            .join('')}
        </div>

        <label style="display:flex;align-items:center;gap:8px;font-size:0.82rem;color:var(--muted);">
          <input id="info-inactive-chk" type="checkbox" ${includeInactive ? 'checked' : ''}>
          ${tr('Incluir alumnos inactivos', 'Includi allievi non attivi')}
        </label>
      </div>

      ${filter === 'pruebas' ? '' : renderDuplicatesBanner()}
      ${filter === 'pruebas' ? renderTrialsList(q) : renderStudentsList(q)}
    `;

    bindEvents();
  }

  function renderDuplicatesBanner() {
    const pairs = detectDuplicatePairs(data?.students || []);
    if (!pairs.length) return '';
    return `
      <div class="card" style="border-left:4px solid var(--amber-solid);background:var(--amber-soft);">
        <div class="card-header" style="margin-bottom:6px;">
          <strong style="color:var(--amber);">⚠️ ${tr('Posibles alumnos duplicados', 'Possibili duplicati')} (${pairs.length})</strong>
        </div>
        <p class="hint" style="margin:0 0 8px;">${tr('Detectamos fichas con nombre igual/parecido, DNI o teléfono.', 'Rilevate schede con nome, documento o telefono simili.')}</p>
        <div style="display:flex;flex-direction:column;gap:8px;">
          ${pairs
            .slice(0, 4)
            .map(
              (p) => `
              <div style="padding:8px 10px;border:1px solid var(--border);border-radius:10px;background:var(--surface);">
                <div style="font-size:0.86rem;font-weight:700;">${esc(p.keep.cognomeNome)} <span class="hint">(${esc(p.keep.id)})</span> ↔ ${esc(p.incoming.cognomeNome)} <span class="hint">(${esc(p.incoming.id)})</span></div>
                <div class="hint" style="margin:2px 0 8px;">${p.reasons.map((r) => esc(r)).join(' · ')}</div>
                <div style="display:flex;gap:8px;flex-wrap:wrap;">
                  <button type="button" class="btn btn-primary btn-sm" data-dup-merge="${esc(p.keep.id)}|${esc(p.incoming.id)}">${tr('Combinar y actualizar', 'Unisci e aggiorna')}</button>
                  <button type="button" class="btn btn-outline btn-sm" data-dup-dismiss="${esc(p.keep.id)}|${esc(p.incoming.id)}">${tr('Son personas distintas', 'Persone diverse')}</button>
                </div>
              </div>`
            )
            .join('')}
        </div>
      </div>
    `;
  }

  function renderTrialsList(q) {
    const isAsd = isFeatureEnabled('asdCompliance');
    const trials = (data.pendingTrials || []).filter(
      (t) =>
        !q ||
        t.nomeAllievo.toLowerCase().includes(q) ||
        t.sedeScelta.toLowerCase().includes(q) ||
        t.provaId.toLowerCase().includes(q)
    );

    if (!trials.length) {
      return `<div class="card"><p class="hint">${tr('No hay solicitudes de prueba para mostrar.', 'Nessuna richiesta di prova da mostrare.')}</p></div>`;
    }

    return trials
      .map((t) => {
        const wa = waHref(
          t.telefono,
          buildChsMessage('prueba', { nome: t.nomeAllievo, sede: t.sedeScelta, turno: t.turnoOrario })
        );
        const stLabel = displayTrialStatus(t.stato, isAsd);
        return `
          <div class="card">
            <div class="card-header">
              <div>
                <strong>${esc(t.nomeAllievo)}</strong>
                <div class="hint">${esc(t.provaId)} · ${esc(t.sedeScelta)} (${esc(t.turnoOrario)})</div>
              </div>
              <span class="badge ${trialBadgeClass(t.stato)}">${esc(stLabel)}</span>
            </div>
            <p class="hint" style="margin:0 0 8px;">
              ${t.genitoreTutore || t.tutor ? `${tr('Tutor', 'Genitore/Tutore')}: ${esc(t.genitoreTutore || t.tutor)} · ` : ''}${tr('Edad', 'Età')}: ${esc(t.eta || t.fasciaEta)}
              ${t.email ? ` · ${esc(t.email)}` : ''}
              ${t.note ? ` · "${esc(t.note)}"` : ''}
            </p>
            <div style="display:flex;gap:8px;flex-wrap:wrap;">
              ${wa ? `<a href="${esc(wa)}" target="_blank" rel="noopener" class="btn btn-success btn-sm">WhatsApp</a>` : ''}
              <button type="button" class="btn btn-outline btn-sm" data-prova-status="${esc(t.provaId)}">${tr('Cambiar estado', 'Cambia stato')}</button>
            </div>
          </div>
        `;
      })
      .join('');
  }

  function renderStudentsList(q) {
    const isAsd = isFeatureEnabled('asdCompliance');
    const sedesList = getAvailableSedes(data);
    const students = (data.students || []).filter((s) => {
      if (filter === 'alertas' && !hasAlert(s)) return false;
      if (sedesList.includes(filter) && normSede(s.sede) !== normSede(filter)) return false;
      if (!q) return true;
      return (
        s.cognomeNome.toLowerCase().includes(q) ||
        s.id.toLowerCase().includes(q) ||
        s.sede.toLowerCase().includes(q)
      );
    });

    if (!students.length) {
      return `<div class="card"><p class="hint">${tr('No hay alumnos que coincidan con la búsqueda.', 'Nessun allievo trovato.')}</p></div>`;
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
              <span class="badge ${s.stato === 'Attivo' || s.stato === 'Activo' ? 'badge-green' : s.stato === 'Istruttrice' ? 'badge-blue' : 'badge-gray'}">${esc(s.stato)}</span>
            </div>
            <div class="student-meta" style="margin-bottom:10px;">
              ${renderBeltBadge(s.grado)}
              ${
                isAsd
                  ? `<span class="badge ${s.certOk ? 'badge-green' : 'badge-red'}">${s.certOk ? tr('Certificado OK', 'Certificato OK') : tr('Certificado Pendiente', 'Certificato Mancante')}</span>`
                  : s.obraSocial
                    ? `<span class="badge badge-gray">${esc(s.obraSocial)}</span>`
                    : ''
              }
              <span class="badge ${s.cuotaEstado === 'Pendiente' || s.cuotaEstado === 'Vencida' ? 'badge-red' : 'badge-blue'}">${tr('Cuota', 'Quota')}: ${esc(s.cuotaProximoCobro || s.cuotaEstado || '—')}</span>
              ${isAsd ? renderAsdBadge(s.asdSemaforo) : ''}
            </div>
            <div style="display:flex;gap:8px;">
              <button type="button" class="btn btn-primary btn-sm" style="flex:1;" data-open-detail="${esc(s.id)}">${tr('Ver Ficha Completa', 'Vedi Scheda Completa')}</button>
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

    container.querySelector('#info-quick-btn')?.addEventListener('click', () => {
      playTap();
      openQuickStudentModal(ctx, {
        sedes: getAvailableSedes(data),
        groups: Array.isArray(data?.groups) ? data.groups : [],
        existingStudents: Array.isArray(data?.students) ? data.students : [],
        onStudentSaved: (optimistic) => {
          if (data?.students && optimistic) {
            data.students.unshift(optimistic);
            setModuleCache('students', data);
            render();
          }
        }
      });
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

    container.querySelectorAll('[data-dup-dismiss]').forEach((btn) => {
      btn.addEventListener('click', () => {
        playTap();
        const [idA, idB] = String(btn.getAttribute('data-dup-dismiss') || '').split('|');
        dismissDupPair(idA, idB);
        render();
      });
    });

    container.querySelectorAll('[data-dup-merge]').forEach((btn) => {
      btn.addEventListener('click', () => {
        playTap();
        const [keepId, mergeId] = String(btn.getAttribute('data-dup-merge') || '').split('|');
        openMergeModal(keepId, mergeId);
      });
    });
  }

  function openMergeModal(keepId, mergeId) {
    const keep = (data?.students || []).find((s) => s.id === keepId);
    const source = (data?.students || []).find((s) => s.id === mergeId);
    if (!keep || !source) return;
    const isAsd = isFeatureEnabled('asdCompliance');
    const docLabel = isAsd ? 'CF' : (getProfile().currency === 'EUR' ? 'DNI/NIE' : 'DNI');
    const docVal = isAsd ? (source.codiceFiscale || source.dni || '—') : (source.dni || '—');
    const dirVal = isAsd ? (source.indirizzo || source.direccion || '—') : (source.direccion || '—');

    const html = `
      <div style="display:flex;flex-direction:column;gap:10px;">
        <div class="card" style="padding:10px;background:var(--surface-2);">
          <div class="hint"><strong>${tr('Se conserva ficha e historial', 'Si conserva scheda e storico')}:</strong> ${esc(keep.cognomeNome)} (${esc(keep.id)})</div>
          <div class="hint" style="margin-top:4px;">${esc(keep.grado || '—')} · ${esc(keep.sede || '—')} · ${tr('Cuota', 'Quota')}: ${esc(keep.cuotaEstado || keep.statoQuota || '—')}</div>
        </div>
        <div class="card" style="padding:10px;background:var(--amber-soft);border-color:var(--amber-solid);">
          <div class="hint"><strong>${tr('Se toman datos nuevos de', 'Si aggiornano i dati da')}:</strong> ${esc(source.cognomeNome)} (${esc(source.id)})</div>
          <div class="hint" style="margin-top:4px;">Tel: ${esc(source.cellulare || '—')} · ${docLabel}: ${esc(docVal)} · ${tr('Dir', 'Ind')}: ${esc(dirVal)}</div>
        </div>
        <p class="hint" style="margin:0;">${tr('Se conservarán asistencias, pagos, pedidos y exámenes de', 'Verranno mantenuti presenze, pagamenti, ordini ed esami di')} <strong>${esc(keep.id)}</strong>.</p>
        <button type="button" id="confirm-merge-btn" class="btn btn-primary btn-lg">${tr('Confirmar combinación', 'Conferma unione')}</button>
      </div>
    `;
    ctx.openModal(tr('Combinar fichas', 'Unisci schede'), html, (modalEl) => {
      modalEl.querySelector('#confirm-merge-btn')?.addEventListener('click', async () => {
        const btn = modalEl.querySelector('#confirm-merge-btn');
        if (btn) btn.disabled = true;
        try {
          const res = await callApi('PWA_MERGE_STUDENTS', { keepId, mergeId });
          const idx = data.students.findIndex((s) => s.id === keepId);
          if (idx >= 0) {
            const mergedLocal = mergeStudentObjects(data.students[idx], source);
            const serverStudent = res?.data?.student && typeof res.data.student === 'object' ? res.data.student : null;
            data.students[idx] = serverStudent ? { ...mergedLocal, ...serverStudent } : mergedLocal;
          }
          data.students = data.students.filter((s) => s.id !== mergeId);
          setModuleCache('students', data);
          playSuccess();
          ctx.closeModal();
          ctx.toast(tr('Fichas combinadas correctamente', 'Schede unite correttamente'), 'ok');
          render();
        } catch (err) {
          playError();
          if (btn) btn.disabled = false;
          ctx.toast(err?.message || tr('No se pudo combinar', 'Errore'), 'err');
        }
      });
    });
  }

  async function openDetailModal(id) {
    ctx.openModal(tr('Ficha de Alumno', 'Scheda Allievo'), `<p>${tr('Cargando ficha completa de', 'Caricamento scheda completa di')} ${esc(id)}...</p>`);
    try {
      const res = await callApi('PWA_GET_STUDENT_DETAIL', { id });
      const d = res.data || {};
      const s = d.student || d;
      const isAsd = isFeatureEnabled('asdCompliance');
      const cuota = d.cuota || null;
      const presenze = d.recentPresenze || d.recentAttendance || [];
      const movimenti = d.recentMovimenti || d.recentMovements || [];
      const asd = d.asdStatus || {};
      const absStreak = Number(d.absStreak || 0);
      const wa = waHref(s.cellulare);

      const asdLine =
        asd.status === 'unknown'
          ? tr('Sin datos en ASD-Control', 'Nessun dato in ASD-Control')
          : `Tessera: ${asd.tesseraOk ? 'OK' : 'Pend.'} · Cert.: ${asd.certOk ? 'OK' : 'Pend.'} · Amm.: ${asd.ammissioneOk ? 'OK' : 'Pend.'}${asd.motivo ? ` (${asd.motivo})` : ''}`;

      const html = `
        <div class="form-stack">
          <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;">
            <div>
              <strong style="font-size:1.1rem;">${esc(s.cognomeNome)}</strong>
              <div class="hint" style="margin-bottom:4px;">${esc(s.id)} · ${esc(s.sede)}</div>
              ${renderBeltBadge(s.grado)}
            </div>
            <button type="button" id="detail-edit-btn" class="btn btn-outline btn-sm">${tr('Editar', 'Modifica')}</button>
          </div>

          <div class="alert-box ${s.saluteNoteMediche && !s.saluteNoteMediche.toLowerCase().startsWith('nessuna') ? 'alert-red' : 'alert-blue'}">
            <strong>${tr('Salud / Notas Médicas:', 'Salute / Note Mediche:')}</strong> ${esc(s.saluteNoteMediche || tr('Sin notas declaradas', 'Nessuna nota'))}<br>
            <strong>${isAsd ? tr('Contacto Emergencia:', 'Contatto Emergenza:') : 'Tutor / Responsable:'}</strong> ${esc(isAsd ? (s.contattoEmergenza || tr('No informado', 'Non indicato')) : `${s.esMenor === 'Sí' ? 'Menor · ' : ''}${s.tutor || 'Mayor / Sin tutor'}${s.tutorTelefono ? ` (${s.tutorTelefono})` : ''}`)}
            ${!isAsd && s.retiroAutorizados ? `<br><strong>Autorizados a retirar:</strong> ${esc(s.retiroAutorizados)}` : ''}
          </div>

          <div class="kv-grid">
            <div class="kv-item"><small>${tr('Teléfono', 'Telefono')}</small><strong>${esc(s.cellulare || '—')}</strong></div>
            <div class="kv-item"><small>${tr('Fecha Nac.', 'Data di Nascita')}${isAsd ? tr(' / Edad', ' / Età') : ''}</small><strong>${esc(s.dataDiNascita || '—')}${isAsd && s.eta ? ` (${esc(s.eta)})` : ''}</strong></div>
            ${
              isAsd
                ? `<div class="kv-item"><small>Codice Fiscale</small><strong>${esc(s.codiceFiscale || '—')}</strong></div>
                   <div class="kv-item"><small>Passaporto Sportivo</small><strong>${esc(s.passaportoSportivo || '—')}</strong></div>
                   <div class="kv-item"><small>${tr('Certificado Médico', 'Certificato Medico')}</small><strong>${esc(s.certificatoMedico || '—')}</strong></div>
                   <div class="kv-item"><small>UISP</small><strong>${esc(s.tesseramentoUisp || '—')}</strong></div>`
                : `<div class="kv-item"><small>${getProfile().currency === 'EUR' ? 'DNI / NIE' : 'DNI'}</small><strong>${esc(s.dni || '—')}</strong></div>
                   <div class="kv-item"><small>${getProfile().currency === 'EUR' ? 'Seguro / Mutua' : 'Obra Social'}</small><strong>${esc(s.obraSocial || '—')}</strong></div>
                   <div class="kv-item"><small>Correo</small><strong>${esc(s.email || '—')}</strong></div>
                   <div class="kv-item"><small>Emergencia</small><strong>${esc(s.contactoEmergencia || '—')}</strong></div>
                   <div class="kv-item"><small>Bonificado</small><strong>${esc(s.bonificado || 'No')}</strong></div>
                   <div class="kv-item"><small>Cuota Base</small><strong>${fmtEur(s.cuotaMonto || 0)}</strong></div>
                   <div class="kv-item"><small>Apto médico</small><strong>${s.aptoMedico === 'OK' ? '🩺 OK' : '⏳ Pendiente'}</strong></div>
                   <div class="kv-item"><small>Libreta ITFU</small><strong>${esc(s.libretaEstado || 'Falta traer')}</strong></div>
                   ${s.autorizaImagen ? `<div class="kv-item"><small>Autoriza imagen</small><strong>${esc(s.autorizaImagen)}${s.rgpdAceptado === 'Sí' ? ' · RGPD OK' : ''}</strong></div>` : ''}`
            }
          </div>

          ${
            isAsd
              ? `<div class="kv-item"><small>${tr('Dirección', 'Indirizzo')}</small><strong>${esc(s.indirizzo || '—')}</strong></div>`
              : s.direccion
                ? `<div class="kv-item"><small>Dirección</small><strong>${esc(s.direccion)}</strong></div>`
                : ''
          }
          <div class="kv-item">
            <small>${tr('Notas / Familia', 'Note / Famiglia')}</small>
            <strong>${esc(s.noteFamiglia || '—')}</strong>
          </div>

          <div class="kv-item">
            <small>${tr('Estado de Cuota', 'Stato Abbonamento')}</small>
            <strong>${cuota ? `${esc(cuota.modalidad)} · ${tr('Pagado hasta', 'Pagato fino a')} ${esc(cuota.pagadoHasta)} · ${tr('Próximo:', 'Prossimo:')} ${esc(cuota.proximoCobro)}` : `${esc(s.cuotaEstado || s.statoQuota || '—')}${s.cuotaPagadoHasta ? ` · ${tr('Hasta', 'Fino a')} ${esc(s.cuotaPagadoHasta)}` : ''}`}</strong>
          </div>

          ${
            isAsd
              ? `<div class="kv-item">
                  <small>${tr('Cumplimiento ASD-Control', 'Conformità ASD-Control')}</small>
                  <strong>${esc(asdLine)}</strong>
                  ${
                    asd.certDriveUrl || asd.domandaPdfUrl
                      ? `<div style="display:flex;gap:8px;margin-top:6px;flex-wrap:wrap;">
                           ${asd.certDriveUrl ? `<a href="${esc(asd.certDriveUrl)}" target="_blank" rel="noopener" class="btn btn-outline btn-sm">${tr('Ver Certificado', 'Vedi Certificato')}</a>` : ''}
                           ${asd.domandaPdfUrl ? `<a href="${esc(asd.domandaPdfUrl)}" target="_blank" rel="noopener" class="btn btn-outline btn-sm">${tr('Ver Domanda PDF', 'Vedi Domanda PDF')}</a>` : ''}
                         </div>`
                      : ''
                  }
                </div>`
              : ''
          }

          <div>
            <small class="hint" style="display:block;margin-bottom:4px;">${tr('Últimas asistencias', 'Ultime presenze')} (${tr('Racha faltas:', 'Assenze consecutive:')} ${absStreak})</small>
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
                : `<span class="hint">${tr('Sin registros recientes', 'Nessuna presenza recente')}</span>`
            }
          </div>

          ${
            movimenti.length
              ? `<div>
                   <small class="hint" style="display:block;margin-bottom:4px;">${tr('Últimos movimientos', 'Ultimi movimenti')}</small>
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

          ${wa ? `<a href="${esc(wa)}" target="_blank" rel="noopener" class="btn btn-success btn-lg">${tr('Abrir WhatsApp', 'Apri WhatsApp')}</a>` : ''}
        </div>
      `;

      ctx.openModal(`${tr('Ficha', 'Scheda')} · ${s.id}`, html, (modalEl) => {
        modalEl.querySelector('#detail-edit-btn')?.addEventListener('click', () => openUpsertModal(s));
      });
    } catch (err) {
      ctx.toast(err.message, 'err');
      ctx.closeModal();
    }
  }

  function openUpsertModal(existing) {
    const ars = isArsProfile();
    const profileCurrency = getProfile().currency || (ars ? 'ARS' : 'EUR');
    const isEs = profileCurrency === 'EUR';
    const defaultCuotaVal = ars ? 35000 : 50;
    const isEdit = Boolean(existing);
    const isAsd = isFeatureEnabled('asdCompliance');
    const sedesList = getAvailableSedes(data);
    const groupsList = Array.isArray(data?.groups) ? data.groups : [];
    const estadosList = isAsd ? ['Attivo', 'Inattivo', 'Istruttrice'] : ['Activo', 'Inactivo', 'Baja'];
    const html = `
      <form id="student-form" class="form-stack">
        <div class="field">
          <label for="st-name">${tr('Apellido y Nombre', 'Cognome e Nome')}</label>
          <input id="st-name" type="text" required value="${esc(existing?.cognomeNome || '')}">
        </div>
        <div class="grid-2">
          <div class="field">
            <label for="st-sede">Sede</label>
            <select id="st-sede">
              ${sedesList.map((s) => `<option value="${esc(s)}" ${normSede(existing?.sede) === normSede(s) ? 'selected' : ''}>${esc(s)}</option>`).join('')}
            </select>
          </div>
          <div class="field">
            <label for="st-stato">${tr('Estado', 'Stato')}</label>
            <select id="st-stato">
              ${estadosList.map((st) => `<option value="${st}" ${existing?.stato === st ? 'selected' : ''}>${st}</option>`).join('')}
            </select>
          </div>
        </div>
        <div class="grid-2">
          <div class="field">
            <label for="st-turno">Turno ${groupsList.length ? '' : tr('(usar + si tiene varios)', '(usa + se più turni)')}</label>
            ${
              !isAsd && groupsList.length
                ? `<select id="st-turno">
                    ${groupsList.map((g) => `<option value="${esc(g.id)}" ${existing?.turno === g.id ? 'selected' : ''}>${esc(g.label)}</option>`).join('')}
                  </select>`
                : `<input id="st-turno" type="text" value="${esc(existing?.turno || (isAsd ? 'Adulti' : 'Adultos'))}">`
            }
          </div>
          <div class="field">
            <label for="st-dob">${tr('Fecha Nac. (dd/MM/yyyy)', 'Data Nascita (gg/MM/aaaa)')}</label>
            <input id="st-dob" type="text" placeholder="${tr('dd/MM/yyyy', 'gg/MM/aaaa')}" value="${esc(existing?.dataDiNascita || '')}">
          </div>
        </div>
        <div class="grid-2">
          <div class="field">
            <label for="st-grado">${tr('Grado / Cinturón', 'Grado / Cintura')}</label>
            <input id="st-grado" type="text" value="${esc(existing?.grado || (isAsd ? '10° Kup (Bianca)' : '10° Kup (Blanco)'))}">
          </div>
          <div class="field">
            <label for="st-tel">${tr('Teléfono / WhatsApp', 'Telefono / WhatsApp')}</label>
            <input id="st-tel" type="tel" value="${esc(existing?.cellulare || '')}">
          </div>
        </div>
        ${
          isAsd
            ? `<div class="field">
                <label for="st-emerg">${tr('Contacto de Emergencia', 'Contatto Emergenza')}</label>
                <input id="st-emerg" type="text" value="${esc(existing?.contattoEmergenza || '')}">
              </div>`
            : `<div class="grid-2">
                <div class="field">
                  <label for="st-dni">${isEs ? 'DNI / NIE / Pasaporte' : 'DNI'}</label>
                  <input id="st-dni" type="text" value="${esc(existing?.dni || '')}">
                </div>
                <div class="field">
                  <label for="st-menor">¿Es menor de 18?</label>
                  <select id="st-menor">
                    <option value="No" ${existing?.esMenor !== 'Sí' ? 'selected' : ''}>No (Mayor)</option>
                    <option value="Sí" ${existing?.esMenor === 'Sí' ? 'selected' : ''}>Sí (Menor)</option>
                  </select>
                </div>
              </div>
              <div class="grid-2">
                <div class="field">
                  <label for="st-tutor">Tutor (si menor)</label>
                  <input id="st-tutor" type="text" value="${esc(existing?.tutor || '')}">
                </div>
                <div class="field">
                  <label for="st-tutor-tel">Tel. Tutor</label>
                  <input id="st-tutor-tel" type="tel" value="${esc(existing?.tutorTelefono || '')}">
                </div>
              </div>
              <div class="field">
                <label for="st-retiro">Personas autorizadas a retirarlo</label>
                <input id="st-retiro" type="text" value="${esc(existing?.retiroAutorizados || '')}" placeholder="Nombres, vínculo y tel/DNI">
              </div>
              <div class="grid-2">
                <div class="field">
                  <label for="st-email">Correo electrónico</label>
                  <input id="st-email" type="email" value="${esc(existing?.email || '')}">
                </div>
                <div class="field">
                  <label for="st-emerg-ar">Contacto emergencia</label>
                  <input id="st-emerg-ar" type="text" value="${esc(existing?.contactoEmergencia || '')}">
                </div>
              </div>
              <div class="field">
                <label for="st-dir-ar">Dirección / Domicilio</label>
                <input id="st-dir-ar" type="text" value="${esc(existing?.direccion || '')}">
              </div>
              <div class="grid-2">
                <div class="field">
                  <label for="st-obra">${isEs ? 'Seguro / Mutua' : 'Obra Social'}</label>
                  <input id="st-obra" type="text" value="${esc(existing?.obraSocial || '')}">
                </div>
                <div class="field">
                  <label for="st-cuota-monto">Cuota Base (${esc(profileCurrency)})</label>
                  <input id="st-cuota-monto" type="number" min="0" step="${ars ? '500' : '5'}" value="${Number(existing?.cuotaMonto || defaultCuotaVal)}">
                </div>
              </div>
              <div class="grid-2">
                <div class="field">
                  <label for="st-apto">Apto médico</label>
                  <select id="st-apto">
                    <option value="Pendiente" ${existing?.aptoMedico !== 'OK' ? 'selected' : ''}>Pendiente</option>
                    <option value="OK" ${existing?.aptoMedico === 'OK' ? 'selected' : ''}>OK</option>
                  </select>
                </div>
                <div class="field">
                  <label for="st-libreta">Libreta ITFU</label>
                  <select id="st-libreta">
                    ${LIBRETA_ITFU_OPTIONS.map((op) => `<option value="${esc(op)}" ${(existing?.libretaEstado || 'Falta traer') === op ? 'selected' : ''}>${esc(op)}</option>`).join('')}
                  </select>
                </div>
              </div>`
        }
        <div class="field">
          <label for="st-salute">${tr('Salud / Notas Médicas', 'Salute / Note Mediche')}</label>
          <textarea id="st-salute">${esc(existing?.saluteNoteMediche || '')}</textarea>
        </div>
        ${
          isAsd
            ? `<div class="grid-2">
                <div class="field">
                  <label for="st-cert">${tr('Certificado Médico', 'Certificato Medico')}</label>
                  <input id="st-cert" type="text" value="${esc(existing?.certificatoMedico || 'Da consegnare')}">
                </div>
                <div class="field">
                  <label for="st-pass">Passaporto Sportivo</label>
                  <select id="st-pass">
                    ${PASSAPORTO_OPTIONS.map((p) => `<option value="${esc(p)}" ${existing?.passaportoSportivo === p ? 'selected' : ''}>${esc(p)}</option>`).join('')}
                  </select>
                </div>
              </div>`
            : ''
        }
        <div class="field">
          <label for="st-fam">${tr('Notas / Familia', 'Note / Famiglia')}</label>
          <input id="st-fam" type="text" value="${esc(existing?.noteFamiglia || '')}">
        </div>
        <div id="st-dup-warn" class="alert" style="display:none;margin-bottom:10px;padding:8px 10px;border-radius:10px;background:var(--amber-soft);border:1px solid var(--amber-solid);color:var(--amber);font-size:0.84rem;"></div>
        <button type="submit" class="btn btn-primary btn-lg">${isEdit ? tr('Guardar Cambios', 'Salva Modifiche') : tr('Crear Alumno', 'Crea Allievo')}</button>
      </form>
    `;

    ctx.openModal(isEdit ? `${tr('Editar', 'Modifica')} ${existing.id}` : tr('Nuevo Alumno', 'Nuovo Allievo'), html, (modalEl) => {
      const formEl = modalEl.querySelector('#student-form');
      let dupWarnKey = '';
      formEl?.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (!isEdit) {
          const probe = {
            cognomeNome: modalEl.querySelector('#st-name')?.value.trim() || '',
            dni: modalEl.querySelector('#st-dni')?.value.trim() || '',
            cellulare: modalEl.querySelector('#st-tel')?.value.trim() || ''
          };
          const matches = findSimilarStudents(probe, data?.students || []);
          const keyNow = `${probe.cognomeNome.toLowerCase()}|${probe.dni}|${probe.cellulare}`;
          if (matches.length && dupWarnKey !== keyNow) {
            dupWarnKey = keyNow;
            const warnEl = modalEl.querySelector('#st-dup-warn');
            if (warnEl) {
              const top = matches[0];
              warnEl.style.display = 'block';
              warnEl.innerHTML = `⚠️ ${tr('Posible coincidencia con', 'Possibile duplicato con')} <strong>${esc(top.student.cognomeNome)}</strong> (${top.reasons.join(' · ')}). ${tr('Tocá de nuevo para crear igual.', 'Premi di nuovo per creare comunque.')}`;
            }
            playTap();
            return;
          }
        }
        await withSubmitLock(formEl, async () => {
          const baseFields = {
            cognomeNome: modalEl.querySelector('#st-name').value.trim(),
            sede: modalEl.querySelector('#st-sede').value,
            stato: modalEl.querySelector('#st-stato').value,
            turno: modalEl.querySelector('#st-turno').value.trim(),
            dataDiNascita: modalEl.querySelector('#st-dob').value.trim(),
            grado: modalEl.querySelector('#st-grado').value.trim(),
            cellulare: modalEl.querySelector('#st-tel').value.trim(),
            saluteNoteMediche: modalEl.querySelector('#st-salute').value.trim(),
            noteFamiglia: modalEl.querySelector('#st-fam').value.trim()
          };
          const fields = isAsd
            ? {
                ...baseFields,
                contattoEmergenza: modalEl.querySelector('#st-emerg')?.value.trim() || '',
                certificatoMedico: modalEl.querySelector('#st-cert')?.value.trim() || '',
                passaportoSportivo: modalEl.querySelector('#st-pass')?.value || ''
              }
            : {
                ...baseFields,
                dni: modalEl.querySelector('#st-dni')?.value.trim() || '',
                esMenor: modalEl.querySelector('#st-menor')?.value || 'No',
                tutor: modalEl.querySelector('#st-tutor')?.value.trim() || '',
                tutorTelefono: modalEl.querySelector('#st-tutor-tel')?.value.trim() || '',
                retiroAutorizados: modalEl.querySelector('#st-retiro')?.value.trim() || '',
                email: modalEl.querySelector('#st-email')?.value.trim() || '',
                contactoEmergencia: modalEl.querySelector('#st-emerg-ar')?.value.trim() || '',
                direccion: modalEl.querySelector('#st-dir-ar')?.value.trim() || '',
                obraSocial: modalEl.querySelector('#st-obra')?.value.trim() || '',
                cuotaMonto: Number(modalEl.querySelector('#st-cuota-monto')?.value || defaultCuotaVal),
                aptoMedico: modalEl.querySelector('#st-apto')?.value || 'Pendiente',
                libretaEstado: modalEl.querySelector('#st-libreta')?.value || 'Falta traer'
              };

          const payload = isAsd
            ? { mode: isEdit ? 'UPDATE' : 'CREATE', id: existing?.id, fields }
            : { mode: isEdit ? 'UPDATE' : 'CREATE', id: existing?.id, ...fields };

          enqueueAndSync(
            'PWA_UPSERT_STUDENT',
            payload,
            isEdit ? `Editar ${baseFields.cognomeNome}` : `Nuevo alumno: ${baseFields.cognomeNome}`,
            {
              module: 'students',
              coalesceKey: isEdit && existing?.id ? `student:${existing.id}` : ''
            }
          );

          if (data?.students) {
            if (isEdit && existing?.id) {
              const target = data.students.find((s) => s.id === existing.id);
              if (target) {
                Object.assign(target, {
                  cognomeNome: baseFields.cognomeNome,
                  sede: baseFields.sede,
                  stato: baseFields.stato,
                  turno: baseFields.turno,
                  grado: baseFields.grado,
                  cellulare: baseFields.cellulare
                });
              }
            } else {
              data.students.unshift({
                id: 'PEND',
                cognomeNome: baseFields.cognomeNome,
                sede: baseFields.sede,
                stato: baseFields.stato,
                turno: baseFields.turno,
                grado: baseFields.grado,
                cellulare: baseFields.cellulare
              });
            }
            setModuleCache('students', data);
          }

          ctx.closeModal();
          playSuccess();
          ctx.toast(
            isEdit
              ? tr('Alumno actualizado (subiendo en segundo plano).', 'Allievo aggiornato (invio in corso).')
              : tr('Alumno guardado (subiendo en segundo plano).', 'Allievo salvato (invio in corso).'),
            'ok'
          );
          render();
        });
      });
    });
  }

  function openTrialStatusModal(provaId) {
    const prova = (data?.pendingTrials || []).find((t) => t.provaId === provaId);
    if (!prova) return;
    const isAsd = isFeatureEnabled('asdCompliance');
    const estados = isAsd
      ? ['Prenotata', 'Provato', 'Iscritto ✅', 'Non interessato', 'Annullato']
      : ['Reservada', 'Probó', 'Inscripto ✅', 'No interesado', 'Cancelada'];
    const currentDisplay = displayTrialStatus(prova.stato, isAsd);

    const html = `
      <form id="prova-form" class="form-stack">
        <p style="margin:0;"><strong>${esc(prova.nomeAllievo)}</strong> (${esc(prova.provaId)})</p>
        <div class="field">
          <label for="pr-stato">${tr('Estado', 'Stato')}</label>
          <select id="pr-stato">
            ${estados.map((s) => `<option value="${esc(s)}" ${currentDisplay === s || prova.stato === s ? 'selected' : ''}>${esc(s)}</option>`).join('')}
          </select>
        </div>
        <div class="field">
          <label for="pr-nota">${tr('Notas internas', 'Note interne')}</label>
          <textarea id="pr-nota">${esc(prova.noteInterne || '')}</textarea>
        </div>
        <button type="submit" class="btn btn-primary btn-lg">${tr('Actualizar Estado', 'Aggiorna Stato')}</button>
      </form>
    `;

    ctx.openModal(tr('Estado de Prueba', 'Stato Prova'), html, (modalEl) => {
      const formEl = modalEl.querySelector('#prova-form');
      formEl?.addEventListener('submit', async (e) => {
        e.preventDefault();
        await withSubmitLock(formEl, async () => {
          const stato = modalEl.querySelector('#pr-stato').value;
          const noteInterne = modalEl.querySelector('#pr-nota').value.trim();
          enqueueAndSync(
            'PWA_PROVA_UPDATE_STATUS',
            { provaId, stato, noteInterne },
            `Prueba ${prova.nomeAllievo} (${stato})`,
            { module: 'students', coalesceKey: `prova:${provaId}` }
          );
          if (data?.pendingTrials) {
            const target = data.pendingTrials.find((t) => t.provaId === provaId);
            if (target) {
              target.stato = stato;
              target.noteInterne = noteInterne;
            }
            setModuleCache('students', data);
          }
          ctx.closeModal();
          playSuccess();
          ctx.toast(tr('Prueba actualizada (subiendo en segundo plano).', 'Prova aggiornata (invio in corso).'), 'ok');
          render();
        });
      });
    });
  }

  async function loadRemote(force = false) {
    if (!isAlive()) return;
    if (!force && data && isModuleCacheFresh('students', 30000) && !hasPendingForModule('students')) {
      ctx.setSubtitle(tr('Actualizado recientemente', 'Aggiornato di recente'));
      return;
    }
    try {
      const res = await callApi('PWA_GET_STUDENTS', { includeInactive });
      if (!isAlive()) return;
      data = res.data;
      setModuleCache('students', data);
      render();
      ctx.setSubtitle(tr('Actualizado ahora', 'Aggiornato ora'));
    } catch (err) {
      if (!isAlive()) return;
      if (data) {
        ctx.setSubtitle(tr('Usando caché local', 'Cache locale'));
      } else {
        container.innerHTML = `<div class="card"><div class="alert-box alert-red">${esc(err.message)}</div></div>`;
      }
    }
  }

  const unsubSync = subscribeSyncComplete((info) => {
    if (isAlive() && info.modules.includes('students')) {
      loadRemote(true);
    }
  });

  render();
  await loadRemote(false);
  return {
    refresh: () => loadRemote(true),
    destroy: () => {
      destroyed = true;
      unsubSync();
    }
  };
}
