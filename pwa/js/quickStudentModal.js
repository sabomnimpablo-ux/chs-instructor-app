import { isIt, tr } from './i18n.js';
import { enqueueAndSync, withSubmitLock } from './offlineQueue.js';
import { getProfile, isArsProfile, isFeatureEnabled, isUsted } from './profile.js';
import {
  BELT_LADDER_ES,
  BELT_LADDER_IT,
  computeAge,
  formatDateIso,
  renderBeltBadge,
  todayLocalIso
} from './belts.js';
import { playError, playSuccess, playTap } from './sound.js';
import { buildNameKeys } from './spreadsheetParser.js';

const BELT_OPTIONS_ES = BELT_LADDER_ES;
const BELT_OPTIONS_IT = BELT_LADDER_IT.map((v) => ({ value: v, label: v }));

function esc(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function openQuickStudentModal(ctx, { sedes = [], groups = [], existingStudents = [], onStudentSaved } = {}) {
  const isAsd = isFeatureEnabled('asdCompliance');
  const usted = isUsted();
  const it = isIt();
  const ars = isArsProfile();
  const profile = getProfile();
  const currencyLabel = profile.currency || (ars ? 'ARS' : 'EUR');
  const isEs = currencyLabel === 'EUR' && !isAsd;
  const availableSedes = sedes.length ? sedes : ['Sede Principal'];
  const availableGroups = Array.isArray(groups) ? groups : [];
  const beltOpts = it ? BELT_OPTIONS_IT : BELT_OPTIONS_ES.map((v) => ({ value: v, label: v }));

  const state = {
    sede: availableGroups[0]?.sede || availableSedes[0] || 'Sede Principal',
    turno: availableGroups[0]?.id || (isAsd ? 'Adulti' : 'Adultos'),
    cuotaMonto: ars ? 35000 : 50,
    grado: beltOpts[0].value,
    savedList: [],
    dupWarnKey: '',
    dupWarnName: ''
  };

  function isDuplicateName(fullName) {
    const keys = buildNameKeys(fullName);
    if (!keys.length) return false;
    const pool = [...existingStudents, ...state.savedList];
    return pool.some((s) => buildNameKeys(s.cognomeNome).some((k) => keys.includes(k)));
  }

  function renderModal(focusName = true) {
    const turnoFieldHtml =
      !isAsd && availableGroups.length
        ? `<select id="qs-turno">
             ${availableGroups
               .map((g) => `<option value="${esc(g.id)}" ${state.turno === g.id ? 'selected' : ''}>${esc(g.label)} · ${esc(g.sede)}</option>`)
               .join('')}
           </select>`
        : `<input id="qs-turno" type="text" value="${esc(state.turno)}" placeholder="${isAsd ? 'Adulti / Ragazzi' : 'Infantil / Adultos'}">`;

    const savedChipsHtml = state.savedList.length
      ? `<div class="quick-burst-box">
           <div class="hint" style="margin:0 0 6px;"><strong>${tr('Cargados ahora', 'Inseriti ora')} (${state.savedList.length}):</strong></div>
           <div class="quick-burst-list">
             ${state.savedList
               .slice(0, 8)
               .map(
                 (s) => `<span class="quick-burst-chip">${renderBeltBadge(s.grado)} <span>${esc(s.cognomeNome)}</span></span>`
               )
               .join('')}
           </div>
         </div>`
      : '';

    const optionalFieldsHtml = isAsd
      ? `<div class="grid-2">
           <div class="field">
             <label for="qs-dob">${tr('Fecha Nac.', 'Data Nascita')}</label>
             <input id="qs-dob" type="date">
             <div id="qs-dob-age" class="hint" style="margin-top:4px;"></div>
           </div>
           <div class="field">
             <label for="qs-notes">${tr('Notas', 'Note')}</label>
             <input id="qs-notes" type="text" placeholder="${tr('Opcional', 'Opzionale')}">
           </div>
         </div>`
      : `<div class="grid-2">
           <div class="field">
             <label for="qs-dni">${isEs ? 'DNI / NIE' : 'DNI'}</label>
             <input id="qs-dni" type="text" placeholder="Opcional">
           </div>
           <div class="field">
             <label for="qs-dob">Fecha Nac.</label>
             <input id="qs-dob" type="date">
             <div id="qs-dob-age" class="hint" style="margin-top:4px;"></div>
           </div>
         </div>
         <div id="qs-minor-fallback-wrap" class="field">
           <label style="display:flex;align-items:center;gap:8px;font-size:0.84rem;font-weight:500;">
             <input id="qs-minor-fallback" type="checkbox">
             <span>Menor de 18 (sin fecha de nacimiento)</span>
           </label>
         </div>
         <div id="qs-tutor-wrap" class="grid-2" style="display:none;">
           <div class="field">
             <label for="qs-tutor">Tutor / Responsable</label>
             <input id="qs-tutor" type="text" placeholder="Nombre del responsable">
           </div>
           <div class="field">
             <label for="qs-tutor-tel">Tel. Tutor</label>
             <input id="qs-tutor-tel" type="tel" placeholder="Opcional">
           </div>
         </div>
         <div class="grid-2">
           <div class="field">
             <label for="qs-cuota">Cuota Base (${esc(currencyLabel)})</label>
             <input id="qs-cuota" type="number" min="0" step="${ars ? '500' : '5'}" value="${Number(state.cuotaMonto || 0)}">
           </div>
           <div class="field">
             <label for="qs-notes">Notas</label>
             <input id="qs-notes" type="text" placeholder="Opcional">
           </div>
         </div>`;

    const introText = usted
      ? 'Cargue varios alumnos seguidos. Sede y turno quedan fijos entre cada alta.'
      : tr(
          'Cargá varios alumnos seguidos. La sede y el turno quedan fijos entre cada alta.',
          'Inserisci più allievi in sequenza. Sede e turno restano impostati tra un invio e l\'altro.'
        );

    const html = `
      <form id="quick-student-form" class="form-stack">
        <div class="alert-box alert-blue" style="margin:0;padding:8px 10px;font-size:0.83rem;">
          ${esc(introText)}
        </div>

        <div class="grid-2">
          <div class="field">
            <label for="qs-sede">Sede</label>
            <select id="qs-sede">
              ${availableSedes.map((s) => `<option value="${esc(s)}" ${state.sede === s ? 'selected' : ''}>${esc(s)}</option>`).join('')}
            </select>
          </div>
          <div class="field">
            <label for="qs-turno">${tr('Turno', 'Turno')}</label>
            ${turnoFieldHtml}
          </div>
        </div>

        <div class="field">
          <label for="qs-name">${tr('Apellido y Nombre', 'Cognome e Nome')} *</label>
          <input id="qs-name" type="text" autocomplete="off" placeholder="${tr('Ej: Pérez Lucas', 'Es: Rossi Luca')}">
        </div>

        <div class="grid-2">
          <div class="field">
            <label for="qs-grado">${tr('Grado / Cinturón', 'Grado / Cintura')}</label>
            <select id="qs-grado">
              ${beltOpts.map((o) => `<option value="${esc(o.value)}" ${state.grado === o.value ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}
            </select>
          </div>
          <div class="field">
            <label for="qs-tel">${tr('Teléfono / WhatsApp', 'Telefono / WhatsApp')}</label>
            <input id="qs-tel" type="tel" autocomplete="off" placeholder="${ars ? '2615551234' : 'Opcional'}">
          </div>
        </div>

        <details class="import-map-box">
          <summary>${tr('Más datos opcionales', 'Altri dati opzionali')} (${isAsd ? tr('F. Nac., Notas', 'Data Nascita, Note') : 'DNI, F. Nac., Tutor'})</summary>
          <div class="form-stack" style="margin-top:8px;">
            ${optionalFieldsHtml}
          </div>
        </details>

        <div id="qs-dup-box" class="alert-box alert-amber ${state.dupWarnName ? '' : 'hidden'}" style="margin:0;">
          ${
            state.dupWarnName
              ? `Ya existe un alumno llamado <strong>${esc(state.dupWarnName)}</strong>. Tocá de nuevo para guardarlo igual.`
              : ''
          }
        </div>

        <div style="display:flex;flex-direction:column;gap:8px;">
          <button type="submit" id="qs-save-next-btn" data-mode="next" class="btn btn-primary btn-lg">
            ⚡ ${tr('Guardar y cargar otro', 'Salva e inserisci altro')}
          </button>
          <button type="button" id="qs-save-close-btn" class="btn btn-outline btn-sm">
            ${state.savedList.length ? `${tr('Listo', 'Fatto')} (${state.savedList.length})` : tr('Guardar y cerrar', 'Salva e chiudi')}
          </button>
        </div>

        ${savedChipsHtml}
      </form>
    `;

    ctx.openModal(`⚡ ${tr('Carga Rápida', 'Inserimento Rapido')}`, html, (modalEl) => {
      const formEl = modalEl.querySelector('#quick-student-form');
      const nameEl = modalEl.querySelector('#qs-name');
      const sedeEl = modalEl.querySelector('#qs-sede');
      const turnoEl = modalEl.querySelector('#qs-turno');
      const gradoEl = modalEl.querySelector('#qs-grado');
      const cuotaEl = modalEl.querySelector('#qs-cuota');
      const dobEl = modalEl.querySelector('#qs-dob');
      const dobAgeEl = modalEl.querySelector('#qs-dob-age');
      const minorFallbackWrap = modalEl.querySelector('#qs-minor-fallback-wrap');
      const minorFallbackChk = modalEl.querySelector('#qs-minor-fallback');
      const tutorWrap = modalEl.querySelector('#qs-tutor-wrap');
      const saveCloseBtn = modalEl.querySelector('#qs-save-close-btn');

      const syncQsAgeMinor = () => {
        const rawDob = String(dobEl?.value || '').trim();
        const hasDob = Boolean(rawDob);
        const age = hasDob ? computeAge(rawDob) : null;
        const isMinor = age !== null ? age < 18 : Boolean(minorFallbackChk?.checked);
        if (dobAgeEl) {
          dobAgeEl.textContent =
            age !== null
              ? `${tr('Edad', 'Età')}: ${age} ${tr('años', 'anni')}${isMinor ? ` · ${tr('Menor de 18', 'Minorenne')}` : ''}`
              : '';
        }
        if (minorFallbackWrap) {
          minorFallbackWrap.style.display = hasDob ? 'none' : '';
        }
        if (tutorWrap) {
          tutorWrap.style.display = isMinor ? '' : 'none';
        }
      };
      dobEl?.addEventListener('input', syncQsAgeMinor);
      dobEl?.addEventListener('change', syncQsAgeMinor);
      minorFallbackChk?.addEventListener('change', syncQsAgeMinor);
      syncQsAgeMinor();

      const updateCloseBtnLabel = () => {
        const hasText = Boolean(nameEl?.value.trim());
        if (saveCloseBtn) {
          saveCloseBtn.textContent = hasText
            ? tr('Guardar y cerrar', 'Salva e chiudi')
            : state.savedList.length
              ? `${tr('Listo', 'Fatto')} (${state.savedList.length})`
              : tr('Cerrar', 'Chiudi');
        }
      };

      sedeEl?.addEventListener('change', (e) => {
        state.sede = e.target.value;
        if (!isAsd && availableGroups.length) {
          const matchGrp = availableGroups.find((g) => g.sede === state.sede);
          if (matchGrp && turnoEl) {
            state.turno = matchGrp.id;
            turnoEl.value = matchGrp.id;
          }
        }
      });

      turnoEl?.addEventListener('change', (e) => {
        state.turno = e.target.value;
      });

      gradoEl?.addEventListener('change', (e) => {
        state.grado = e.target.value;
      });

      cuotaEl?.addEventListener('input', (e) => {
        state.cuotaMonto = Number(e.target.value || 0);
      });

      nameEl?.addEventListener('input', () => {
        state.dupWarnKey = '';
        state.dupWarnName = '';
        modalEl.querySelector('#qs-dup-box')?.classList.add('hidden');
        updateCloseBtnLabel();
      });

      async function commitStudent(closeAfter) {
        const fullName = String(nameEl?.value || '').trim();
        if (!fullName) {
          if (closeAfter) {
            playTap();
            ctx.closeModal();
            return;
          }
          playError();
          ctx.toast(usted ? 'Ingrese el Apellido y Nombre del alumno.' : 'Ingresá el Apellido y Nombre del alumno.', 'warn');
          nameEl?.focus();
          return;
        }

        const nameKey = buildNameKeys(fullName)[0] || fullName.toLowerCase();
        if (isDuplicateName(fullName) && state.dupWarnKey !== nameKey) {
          playTap();
          state.dupWarnKey = nameKey;
          state.dupWarnName = fullName;
          const dupBox = modalEl.querySelector('#qs-dup-box');
          if (dupBox) {
            dupBox.innerHTML = `Ya existe un alumno similar a <strong>${esc(fullName)}</strong>. Tocá de nuevo para guardarlo igual.`;
            dupBox.classList.remove('hidden');
          }
          return;
        }

        await withSubmitLock(formEl, async () => {
          const sede = sedeEl?.value || state.sede;
          const turno = String(turnoEl?.value || state.turno || '').trim();
          const grado = gradoEl?.value || state.grado;
          const cellulare = String(modalEl.querySelector('#qs-tel')?.value || '').trim();
          const rawDob = String(modalEl.querySelector('#qs-dob')?.value || '').trim();
          const dataDiNascita = formatDateIso(rawDob) || rawDob;
          const computedAge = computeAge(dataDiNascita);
          const derivedMinor =
            computedAge !== null
              ? computedAge < 18
              : Boolean(modalEl.querySelector('#qs-minor-fallback')?.checked);
          const noteFamiglia = String(modalEl.querySelector('#qs-notes')?.value || '').trim();
          const dni = String(modalEl.querySelector('#qs-dni')?.value || '').trim();
          const tutor = derivedMinor ? String(modalEl.querySelector('#qs-tutor')?.value || '').trim() : '';
          const tutorTelefono = derivedMinor ? String(modalEl.querySelector('#qs-tutor-tel')?.value || '').trim() : '';
          const cuotaMonto = Number(cuotaEl?.value ?? state.cuotaMonto);
          const fechaIngreso = todayLocalIso();

          state.sede = sede;
          state.turno = turno;
          state.grado = grado;
          state.cuotaMonto = cuotaMonto;
          state.dupWarnKey = '';
          state.dupWarnName = '';

          const payload = isAsd
            ? {
                mode: 'CREATE',
                fields: {
                  cognomeNome: fullName,
                  sede,
                  stato: 'Attivo',
                  turno,
                  grado,
                  cellulare,
                  dataDiNascita,
                  fechaIngreso,
                  mencionEspecial: false,
                  dobleGraduacion: false,
                  saluteNoteMediche: '',
                  noteFamiglia,
                  contattoEmergenza: '',
                  certificatoMedico: 'Da consegnare',
                  passaportoSportivo: 'Non richiesto'
                }
              }
            : {
                mode: 'CREATE',
                cognomeNome: fullName,
                sede,
                stato: 'Activo',
                turno,
                grado,
                cellulare,
                dni,
                dataDiNascita,
                fechaIngreso,
                mencionEspecial: false,
                dobleGraduacion: false,
                tutor,
                tutorTelefono,
                esMenor: derivedMinor ? 'Sí' : 'No',
                cuotaMonto,
                noteFamiglia,
                aptoMedico: 'Pendiente',
                libretaEstado: 'Falta traer'
              };

          enqueueAndSync('PWA_UPSERT_STUDENT', payload, `Carga rápida: ${fullName}`, {
            module: 'students'
          });

          const optimistic = {
            id: 'PEND',
            cognomeNome: fullName,
            sede,
            stato: isAsd ? 'Attivo' : 'Activo',
            turno,
            grado,
            cellulare,
            dni,
            dataDiNascitaIso: dataDiNascita,
            eta: computedAge,
            esMenor: derivedMinor,
            fechaIngreso,
            mencionEspecial: false,
            dobleGraduacion: false,
            listoExamen: false,
            absStreak: 0,
            cuotaEstado: 'Pendiente',
            cuotaAlertLevel: 'mes',
            certOk: !isAsd
          };

          state.savedList.unshift(optimistic);
          if (typeof onStudentSaved === 'function') {
            onStudentSaved(optimistic);
          }

          playSuccess();
          ctx.toast(`${fullName} guardado (${state.savedList.length}).`, 'ok');

          if (closeAfter) {
            ctx.closeModal();
          } else {
            renderModal(true);
          }
        });
      }

      formEl?.addEventListener('submit', async (e) => {
        e.preventDefault();
        await commitStudent(false);
      });

      saveCloseBtn?.addEventListener('click', async () => {
        await commitStudent(true);
      });

      updateCloseBtnLabel();
      if (focusName && nameEl) {
        setTimeout(() => nameEl.focus(), 40);
      }
    });
  }

  renderModal(true);
}
