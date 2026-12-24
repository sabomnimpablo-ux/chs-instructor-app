import { callApi, isOfflineEffective } from '../api.js';
import { callContextualAi, openQuickRedAiConnectModal } from '../contextualAi.js';
import { isIt, tr } from '../i18n.js';
import { withSubmitLock } from '../offlineQueue.js';
import { ITFU_BELT_OPTIONS, compressImageFile } from '../photoImport.js';
import { getCurrencySymbol, getProfile, isArsProfile, isCloudflareBackendUrl, isFeatureEnabled, isUsted } from '../profile.js';
import { playError, playSuccess, playTap } from '../sound.js';
import { parseSpreadsheetFile } from '../spreadsheetParser.js';
import { getAiChatHistory, getConfig, getModuleCache, setAiChatHistory, setModuleCache } from '../storage.js';
import { openStudentImportModal } from '../studentImportModal.js';
import { mountJarvisLiveView } from './jarvisLive.js';

const sessionThumbs = new Map();
const sessionWorkbooks = new Map();

function esc(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatChatText(raw) {
  return esc(raw)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\n/g, '<br>');
}

function saveHistorySafe(list) {
  const safe = (Array.isArray(list) ? list : []).slice(-40).map((m) => {
    const copy = {
      id: m.id,
      role: m.role,
      text: m.text,
      actions: Array.isArray(m.actions) ? m.actions : [],
      executed: Boolean(m.executed),
      execSummary: m.execSummary || '',
      ts: m.ts || new Date().toISOString()
    };
    if (m.thumbCount) copy.thumbCount = m.thumbCount;
    if (m.reviewPayload) {
      copy.reviewPayload = {
        aiOrigin: m.reviewPayload.aiOrigin || 'photo',
        aiRows: Array.isArray(m.reviewPayload.aiRows) ? m.reviewPayload.aiRows : [],
        aiWarnings: Array.isArray(m.reviewPayload.aiWarnings) ? m.reviewPayload.aiWarnings : []
      };
    }
    if (m.workbookMeta) copy.workbookMeta = m.workbookMeta;
    return copy;
  });
  setAiChatHistory(safe);
}

function buildHistoryPayload(list, maxTurns = 6, maxChars = 400) {
  const safe = (Array.isArray(list) ? list : [])
    .filter((m) => {
      if (!m || (m.role !== 'user' && m.role !== 'assistant')) return false;
      const id = String(m.id || '');
      if (id === 'welcome' || id.startsWith('welcome-')) return false;
      if (m.workbookMeta || m.thumbCount) return false;
      const txt = String(m.text || '').trim();
      if (!txt || txt.startsWith('⚠️')) return false;
      return true;
    })
    .slice(-maxTurns)
    .map((m) => ({
      id: m.id,
      role: m.role,
      text: String(m.text || '').replace(/\s+/g, ' ').trim().slice(0, maxChars)
    }));
  return safe;
}

function describeAction(act) {
  const cur = getCurrencySymbol();
  if (!act || !act.tool) return 'Acción desconocida';
  if (act.tool === 'ADD_TASK') return `Agregar tarea en Drive: "${act.taskText || act.text || ''}"`;
  if (act.tool === 'COMPLETE_TASK') return `Completar tarea que contenga: "${act.keyword || ''}"`;
  if (act.tool === 'UPDATE_CAJA') {
    const sign = act.isIncome ? '+' : '-';
    const label = act.isIncome ? 'Ingreso Caja' : 'Gasto Caja';
    return `${label} (${String(act.account || 'Efectivo')}): ${sign}${act.amount} ${cur} — ${act.concept || ''}`;
  }
  if (act.tool === 'CREATE_CALENDAR_EVENT') {
    return `Calendar: ${act.title || 'Evento'} (${act.date || ''} ${act.startTime || ''})`;
  }
  if (act.tool === 'DELETE_CALENDAR_EVENT') {
    return `Eliminar evento Calendar: "${act.titleKeyword || ''}" (${act.date || ''})`;
  }
  if (act.tool === 'RECORD_STUDENT_FEE') {
    const met = act.metodo ? ` · ${act.metodo}` : '';
    return `Cobro cuota: ${act.studentName || act.studentId || ''} · ${act.amount || ''} ${cur}${met}`;
  }
  if (act.tool === 'RECORD_ATTENDANCE') {
    return `Registrar asistencia: ${act.sede || ''} ${act.turno || act.groupId || ''} (${act.date || ''})`;
  }
  if (act.tool === 'REGISTER_ABBONAMENTO') {
    const plan = act.planCode || act.plan || 'Abono';
    const amt = act.amount !== undefined && act.amount !== '' ? ` · ${act.amount} ${cur}` : '';
    return `Registrar abono: ${act.studentName || ''} (${plan})${amt}`;
  }
  if (act.tool === 'UPSERT_STUDENT') {
    const sid = act.studentId || act.id || '';
    const extras = [act.grado, act.sede, act.turno, act.cellulare].filter(Boolean).join(' · ');
    if (sid) {
      return `Editar alumno (${sid}): ${act.cognomeNome || 'datos'}${extras ? ` (${extras})` : ''}`;
    }
    return `Alta alumno: ${act.cognomeNome || ''}${extras ? ` (${extras})` : ''}`;
  }
  if (act.tool === 'ADD_EXAM_CANDIDATE') {
    return `Anotar a examen: ${act.alumno || act.studentId || ''} (${act.gradoAspira || ''})`;
  }
  if (act.tool === 'ADD_TRIAL') {
    const extras = [act.sedeScelta || act.sede, act.turnoOrario || act.turno, act.fasciaEta].filter(Boolean).join(' · ');
    return `Clase de prueba: ${act.nomeAllievo || act.nombre || ''}${extras ? ` (${extras})` : ''}`;
  }
  if (act.tool === 'UPSERT_STOCK_ITEM') {
    const parts = [];
    if (act.deltaDisponible !== undefined && act.deltaDisponible !== '') {
      const d = Number(act.deltaDisponible);
      parts.push(`${d >= 0 ? '+' : ''}${d} disp.`);
    } else if (act.disponible !== undefined && act.disponible !== '') {
      parts.push(`disp: ${act.disponible}`);
    }
    if (act.deltaEnCamino !== undefined && act.deltaEnCamino !== '') {
      const d = Number(act.deltaEnCamino);
      parts.push(`${d >= 0 ? '+' : ''}${d} en camino`);
    } else if (act.inArrivo !== undefined && act.inArrivo !== '') {
      parts.push(`en camino: ${act.inArrivo}`);
    }
    const cat = act.categoria ? ` · ${act.categoria}` : '';
    return `Stock: ${act.articulo || ''}${cat}${parts.length ? ` (${parts.join(', ')})` : ''}`;
  }
  if (act.tool === 'CREATE_MATERIAL_ORDER') {
    const sede = act.sede ? ` (${act.sede})` : '';
    return `Pedido material: ${act.allievo || act.alumno || ''} — ${act.resumen || ''}${sede}`;
  }
  if (act.tool === 'CREATE_SUPERIOR_NOTICE') {
    return `Aviso al superior (${act.category || 'Novedad'} · ${act.priority || 'normal'}): "${act.title || ''}"`;
  }
  if (act.tool === 'SUBMIT_FEEDBACK') {
    return `Enviar al Buzón (${act.category || 'Mejora'}): "${act.title || ''}"`;
  }
  return `${act.tool}`;
}

function getQuickPrompts(isRedChs) {
  if (isArsProfile()) {
    return [
      { label: 'Resumen hoy', text: '¿Cómo está mi caja hoy y cuántas cuotas tengo pendientes?' },
      { label: '¿Quién debe cuota?', text: '¿Qué alumnos tienen la cuota vencida o pendiente?' },
      { label: 'Mis aranceles', text: '¿Cuáles son los aranceles y mi participación para mi graduación?' },
      { label: '+ Gasto rápido', text: 'Registrar gasto 15000 ARS en Efectivo por material de Dojang' },
      { label: '+ Cobro cuota', text: 'Registrar cuota mensual de Gómez Mateo 35000 ARS en Efectivo' },
      { label: '+ Cargar alumno', text: 'Agregar alumno Lucas Pérez, 8° Gup, turno infantil, tel 2615551234' },
      { label: '+ Prueba', text: 'Anotar clase de prueba para Sofía Ruiz, Infantil, sede principal, tel 2615559876' },
      { label: '+ Stock', text: 'Sumar 2 Dobok ITFU Talle 160 al stock disponible' },
      { label: '💡 Pedir ajuste', text: 'Quiero enviar una sugerencia o pedido de ajuste para mi cuenta en la app.' }
    ];
  }
  if (isRedChs) {
    return [
      { label: 'Resumen hoy', text: '¿Cómo está mi caja hoy y cuántas cuotas tengo pendientes?' },
      { label: '¿Quién debe cuota?', text: '¿Qué alumnos tienen la cuota vencida o pendiente?' },
      { label: '+ Gasto rápido', text: 'Registrar gasto 20 EUR en Efectivo por material de Dojang' },
      { label: '+ Cobro cuota', text: 'Registrar cuota mensual 50 EUR en Efectivo' },
      { label: '+ Cargar alumno', text: 'Agregar alumno Lucas Pérez, 8° Gup, turno infantil, tel 612345678' },
      { label: '+ Prueba', text: 'Anotar clase de prueba para Sofía Ruiz, Infantil, sede principal, tel 612345679' },
      { label: '+ Stock', text: 'Sumar 2 Dobok ITFU Talle 160 al stock disponible' },
      { label: '💡 Pedir ajuste', text: 'Quiero enviar una sugerencia o pedido de ajuste para mi cuenta (catálogo/formularios).' }
    ];
  }
  if (isIt()) {
    return [
      { label: 'Riepilogo oggi', text: 'Fammi il riepilogo di oggi e i saldi di cassa' },
      { label: 'Attività urgenti', text: 'Che attività in sospeso ho oggi?' },
      { label: 'Quote scadute', text: 'Chi deve pagare o ha l\'abbonamento scaduto?' },
      { label: '+ Aggiungi attività', text: 'Aggiungi attività controllare certificati medici' },
      { label: '+ Spesa rapida', text: 'Registra spesa 20 € contanti materiale Dojang' }
    ];
  }
  return [
    { label: 'Resumen hoy', text: 'Dame el resumen de hoy y saldos de caja' },
    { label: 'Tareas urgentes', text: '¿Qué tareas pendientes tengo hoy?' },
    { label: '¿Quién debe cuota?', text: '¿Quién debe cuota o tiene abono vencido?' },
    { label: '+ Agregar tarea', text: 'Agregar tarea revisar certificados médicos' },
    { label: '+ Gasto rápido', text: 'Registrar gasto 20 € efectivo material de entrenamiento' },
    { label: '+ Cargar alumno', text: 'Agregar alumno Lucas Pérez, 8° Gup, tel 612345678' }
  ];
}

export async function renderIaView(container, ctx) {
  const profile = getProfile();
  const usted = isUsted();
  const isAsd = isFeatureEnabled('asdCompliance');
  const isRedChs = !isAsd && (isCloudflareBackendUrl() || isFeatureEnabled('feedbackInbox'));
  const canAttach = true;
  const curCode = profile.currency || 'ARS';

  let messages = getAiChatHistory();
  if (!messages.length) {
    messages = [
      {
        id: 'welcome',
        role: 'assistant',
        text: usted
          ? `Bienvenido, **${profile.displayName}**. Soy su **Asistente IA CHS**: puede consultarme en vivo, dictar por micrófono o tocar **📎** para enviar fotos de alumnos, tickets de Caja o un Excel.`
          : isRedChs
            ? `Hola ${profile.displayName}. Soy tu **Asistente IA CHS**: consultá o dictá por micrófono, y tocá **📎** para subir fotos de alumnos, tickets de Caja o un Excel.`
            : tr(
                'Hola Sabonim. Soy tu **Asistente IA CHS**: consultá resúmenes, cuotas, agenda o pedime anotar tareas en **pendientes.md** y movimientos en **Caja**.',
                'Ciao Sabonim! Sono il tuo **Assistente IA CHS**: chiedimi il riepilogo di oggi, scadenze, agenda o dimmi di annotare attività e movimenti in **Cassa**.'
              ),
        actions: [],
        ts: new Date().toISOString()
      }
    ];
    saveHistorySafe(messages);
  }

  let busy = false;
  let busyLabel = '';
  let backendNotice = '';
  let destroyed = false;
  let listening = false;
  let recognition = null;
  let voiceLang = isIt() ? 'it-IT' : 'es-AR';
  let feedbackItems = [];
  let superiorNotices = [];
  let superiorName = '';
  let iaMode = ctx?.routeParams?.iaMode === 'live' ? 'live' : 'chat';
  let jarvisAutoFocus = Boolean(ctx?.routeParams?.autoFocus);
  let jarvisController = null;

  async function loadStudentsContext() {
    let cached = getModuleCache('students')?.data || null;
    if (!cached && (!isOfflineEffective() || getConfig().mode === 'demo')) {
      try {
        const res = await callApi('PWA_GET_STUDENTS', { includeInactive: false });
        if (res?.data) {
          cached = res.data;
          setModuleCache('students', cached);
        }
      } catch (_) {}
    }
    const sedes = Array.isArray(cached?.sedes) && cached.sedes.length
      ? cached.sedes
      : (Array.isArray(profile.sedes) && profile.sedes.length ? profile.sedes : ['Sede Principal']);
    return {
      sedes,
      groups: Array.isArray(cached?.groups) ? cached.groups : [],
      existingStudents: Array.isArray(cached?.students) ? cached.students : []
    };
  }

  async function loadFeedback() {
    if (!isRedChs && getConfig().mode !== 'demo') return;
    try {
      const res = await callApi('PWA_GET_FEEDBACK', {});
      feedbackItems = Array.isArray(res?.data?.items) ? res.data.items : [];
      if (!destroyed && iaMode === 'chat') render();
    } catch (_) {}
  }

  async function loadSuperiorNotices() {
    if ((!isRedChs && getConfig().mode !== 'demo') || profile.role === 'master') return;
    try {
      const res = await callApi('PWA_GET_SUPERIOR_NOTICES', {});
      superiorNotices = Array.isArray(res?.data?.sentItems) ? res.data.sentItems : Array.isArray(res?.data?.items) ? res.data.items : [];
      superiorName = String(res?.data?.superiorName || '').trim();
      if (!destroyed && iaMode === 'chat') render();
    } catch (_) {}
  }

  function openDirectNoticeModal() {
    const destLabel = superiorName || 'su superior';
    const html = `
      <form id="ia-notice-form" class="form-stack">
        <div class="alert-box alert-amber" style="margin:0;font-size:0.82rem;">
          ${usted
            ? 'Por privacidad, <strong>no incluya</strong> nombres ni datos privados de alumnos (teléfonos, DNI, salud) ni movimientos de caja privada.'
            : 'Por privacidad, <strong>no incluyas</strong> nombres ni datos privados de alumnos (teléfonos, DNI, salud) ni movimientos de caja privada.'}
        </div>
        <div class="grid-2">
          <div class="field">
            <label for="nt-cat">Categoría</label>
            <select id="nt-cat">
              <option value="Novedad">Novedad</option>
              <option value="Consulta">Consulta</option>
              <option value="Logística">Logística</option>
              <option value="Evento">Evento</option>
              <option value="Otro">Otro</option>
            </select>
          </div>
          <div class="field">
            <label for="nt-prio">Prioridad</label>
            <select id="nt-prio">
              <option value="normal">Normal</option>
              <option value="alta">Alta</option>
              <option value="baja">Baja</option>
            </select>
          </div>
        </div>
        <div class="field">
          <label for="nt-title">Asunto breve *</label>
          <input id="nt-title" type="text" maxlength="140" required placeholder="Ej. Cambio de horario en sede centro">
        </div>
        <div class="field">
          <label for="nt-msg">Mensaje *</label>
          <textarea id="nt-msg" rows="4" maxlength="1000" required placeholder="${usted ? 'Escriba la novedad breve (sin datos de alumnos ni caja privada)...' : 'Escribí la novedad breve (sin datos de alumnos ni caja privada)...'}"></textarea>
        </div>
        <button type="submit" class="btn btn-primary btn-lg">${usted ? `Enviar aviso a ${esc(destLabel)}` : `Enviar aviso a ${esc(superiorName || 'mi superior')}`}</button>
      </form>
    `;
    ctx.openModal('Aviso al Superior', html, (modalEl) => {
      const formEl = modalEl.querySelector('#ia-notice-form');
      formEl?.addEventListener('submit', async (e) => {
        e.preventDefault();
        await withSubmitLock(formEl, async () => {
          playTap();
          try {
            await callApi('PWA_CREATE_SUPERIOR_NOTICE', {
              category: modalEl.querySelector('#nt-cat').value,
              priority: modalEl.querySelector('#nt-prio').value,
              title: modalEl.querySelector('#nt-title').value.trim(),
              message: modalEl.querySelector('#nt-msg').value.trim()
            });
            playSuccess();
            ctx.closeModal();
            ctx.toast('Aviso enviado correctamente.', 'ok');
            await loadSuperiorNotices();
          } catch (err) {
            playError();
            ctx.toast(err.message || 'No se pudo enviar el aviso.', 'err');
          }
        });
      });
    });
  }

  function openDirectFeedbackModal() {
    const html = `
      <form id="ia-fb-form" class="form-stack">
        <div class="field">
          <label for="fb-cat">Área</label>
          <select id="fb-cat">
            <option value="Catalogo">Catálogo / Protecciones</option>
            <option value="Formulario">Formularios / País</option>
            <option value="Mejora">Sugerencia de mejora</option>
            <option value="Soporte">Soporte / Duda</option>
            <option value="Otro">Otro</option>
          </select>
        </div>
        <div class="field">
          <label for="fb-title">Asunto breve *</label>
          <input id="fb-title" type="text" required placeholder="Ej. Sumar casco y guantes al catálogo EUR">
        </div>
        <div class="field">
          <label for="fb-detail">Detalle completo *</label>
          <textarea id="fb-detail" rows="4" required placeholder="${usted ? 'Describa exactamente qué necesita ajustar o sumar...' : 'Contanos qué necesitás ajustar o sumar...'}"></textarea>
        </div>
        <button type="submit" class="btn btn-primary btn-lg">Enviar al Buzón CHS</button>
      </form>
    `;
    ctx.openModal('Pedir ajuste o sugerencia', html, (modalEl) => {
      const formEl = modalEl.querySelector('#ia-fb-form');
      formEl?.addEventListener('submit', async (e) => {
        e.preventDefault();
        await withSubmitLock(formEl, async () => {
          playTap();
          try {
            await callApi('PWA_CREATE_FEEDBACK', {
              category: modalEl.querySelector('#fb-cat').value,
              title: modalEl.querySelector('#fb-title').value.trim(),
              detail: modalEl.querySelector('#fb-detail').value.trim()
            });
            playSuccess();
            ctx.closeModal();
            ctx.toast('Pedido enviado al Buzón CHS.', 'ok');
            await loadFeedback();
          } catch (err) {
            playError();
            ctx.toast(err.message || 'No se pudo enviar el pedido.', 'err');
          }
        });
      });
    });
  }

  async function openReviewForMessage(idx) {
    const targetMsg = messages[idx];
    if (!targetMsg) return;
    const studentsCtx = await loadStudentsContext();
    const fallbackSede = studentsCtx.sedes[0] || 'Sede Principal';

    let reviewObj = targetMsg.reviewPayload || null;
    if (!reviewObj && Array.isArray(targetMsg.actions) && targetMsg.actions.length) {
      reviewObj = {
        aiOrigin: 'photo',
        aiWarnings: [],
        aiRows: targetMsg.actions
          .filter((a) => a.tool === 'UPSERT_STUDENT')
          .map((a) => {
            const parts = String(a.cognomeNome || '').trim().split(/\s+/).filter(Boolean);
            return {
              apellido: parts.length > 1 ? parts[0] : '',
              nombre: parts.length > 1 ? parts.slice(1).join(' ') : (parts[0] || ''),
              grado: a.grado || '10° Gup (Blanco)',
              cellulare: a.cellulare || '',
              dni: a.dni || '',
              dataDiNascita: a.dataDiNascita || '',
              sede: a.sede || fallbackSede,
              turno: a.turno || '',
              tutor: a.tutor || '',
              tutorTelefono: a.tutorTelefono || '',
              email: a.email || '',
              noteFamiglia: a.noteFamiglia || '',
              dudosos: []
            };
          })
      };
    }

    const storedWb = sessionWorkbooks.get(targetMsg.id) || null;
    const photos = sessionThumbs.get(targetMsg.id) || [];

    const onImportedCb = (summary) => {
      const count = Number(summary?.importedCount || 0);
      targetMsg.executed = true;
      targetMsg.execSummary = `Importados ${count} alumno${count === 1 ? '' : 's'}`;
      messages.push({
        id: 'imp-' + Date.now(),
        role: 'assistant',
        text: `✅ Se importaron **${count}** alumno${count === 1 ? '' : 's'} correctamente.`,
        actions: [],
        ts: new Date().toISOString()
      });
      setModuleCache('students', null);
      saveHistorySafe(messages);
      if (!destroyed) render();
    };

    if (reviewObj) {
      openStudentImportModal(ctx, {
        ...studentsCtx,
        preloadedReview: {
          ...reviewObj,
          photos
        },
        onImported: onImportedCb
      });
    } else if (storedWb) {
      openStudentImportModal(ctx, {
        ...studentsCtx,
        preloadedWorkbook: storedWb,
        preloadedSourceName: targetMsg.workbookMeta?.fileName || 'Planilla',
        onImported: onImportedCb
      });
    }
  }

  async function openAdjustModal(idx) {
    const targetMsg = messages[idx];
    if (!targetMsg || !Array.isArray(targetMsg.actions) || !targetMsg.actions.length) return;
    const act = targetMsg.actions[0];

    if (act.tool === 'UPSERT_STUDENT' && targetMsg.actions.length === 1) {
      const studentsCtx = await loadStudentsContext();
      const beltOpts = ITFU_BELT_OPTIONS.includes(act.grado) ? ITFU_BELT_OPTIONS : [act.grado, ...ITFU_BELT_OPTIONS].filter(Boolean);
      const html = `
        <form id="ia-adj-st-form" class="form-stack">
          <div class="field">
            <label for="adj-st-name">Apellido y Nombre *</label>
            <input id="adj-st-name" type="text" required value="${esc(act.cognomeNome || '')}">
          </div>
          <div class="grid-2">
            <div class="field">
              <label for="adj-st-grado">Grado / Cinturón</label>
              <select id="adj-st-grado">
                ${beltOpts.map((b) => `<option value="${esc(b)}" ${b === act.grado ? 'selected' : ''}>${esc(b)}</option>`).join('')}
              </select>
            </div>
            <div class="field">
              <label for="adj-st-tel">Teléfono</label>
              <input id="adj-st-tel" type="tel" value="${esc(act.cellulare || '')}">
            </div>
          </div>
          <div class="grid-2">
            <div class="field">
              <label for="adj-st-sede">Sede</label>
              <select id="adj-st-sede">
                ${studentsCtx.sedes.map((s) => `<option value="${esc(s)}" ${s === act.sede ? 'selected' : ''}>${esc(s)}</option>`).join('')}
              </select>
            </div>
            <div class="field">
              <label for="adj-st-turno">Turno</label>
              <input id="adj-st-turno" type="text" value="${esc(act.turno || '')}">
            </div>
          </div>
          <button type="submit" class="btn btn-primary btn-lg">Aplicar ajuste</button>
        </form>
      `;
      ctx.openModal('Ajustar alumno', html, (modalEl) => {
        modalEl.querySelector('#ia-adj-st-form')?.addEventListener('submit', (e) => {
          e.preventDefault();
          playTap();
          targetMsg.actions[0] = {
            ...act,
            cognomeNome: modalEl.querySelector('#adj-st-name').value.trim(),
            grado: modalEl.querySelector('#adj-st-grado').value,
            cellulare: modalEl.querySelector('#adj-st-tel').value.trim(),
            sede: modalEl.querySelector('#adj-st-sede').value,
            turno: modalEl.querySelector('#adj-st-turno').value.trim()
          };
          saveHistorySafe(messages);
          ctx.closeModal();
          render();
        });
      });
      return;
    }

    if (act.tool === 'UPDATE_CAJA' || act.tool === 'RECORD_STUDENT_FEE') {
      const studentsCtx = await loadStudentsContext();
      const accountsList = Array.isArray(profile.accounts) && profile.accounts.length
        ? profile.accounts
        : ['Efectivo', 'Transferencia / MP', 'Banco'];
      const curType = act.tool === 'RECORD_STUDENT_FEE'
        ? 'cuota'
        : (act.isIncome ? 'ingreso' : 'gasto');
      const curAccount = act.tool === 'RECORD_STUDENT_FEE' ? (act.metodo || accountsList[0]) : (act.account || accountsList[0]);
      const accOptions = accountsList.includes(curAccount) ? accountsList : [curAccount, ...accountsList];

      const html = `
        <form id="ia-adj-caja-form" class="form-stack">
          <div class="grid-2">
            <div class="field">
              <label for="adj-tipo">Tipo</label>
              <select id="adj-tipo">
                <option value="gasto" ${curType === 'gasto' ? 'selected' : ''}>Gasto Caja</option>
                <option value="ingreso" ${curType === 'ingreso' ? 'selected' : ''}>Ingreso Caja</option>
                <option value="cuota" ${curType === 'cuota' ? 'selected' : ''}>Cobro de cuota</option>
              </select>
            </div>
            <div class="field">
              <label for="adj-amount">Monto (${esc(curCode)}) *</label>
              <input id="adj-amount" type="number" min="1" step="any" required value="${Number(act.amount || 0)}">
            </div>
          </div>

          <div class="field">
            <label for="adj-account">Cuenta / Método</label>
            <select id="adj-account">
              ${accOptions.map((a) => `<option value="${esc(a)}" ${a === curAccount ? 'selected' : ''}>${esc(a)}</option>`).join('')}
            </select>
          </div>

          <div id="adj-student-wrap" class="field ${curType === 'cuota' ? '' : 'hidden'}">
            <label for="adj-student">Alumno</label>
            <select id="adj-student">
              <option value="">— Elegir alumno —</option>
              ${studentsCtx.existingStudents
                .map((s) => {
                  const sel = (act.studentId && s.id === act.studentId) ||
                    (act.studentName && s.cognomeNome.toLowerCase().includes(act.studentName.toLowerCase()));
                  return `<option value="${esc(s.id)}" data-name="${esc(s.cognomeNome)}" ${sel ? 'selected' : ''}>${esc(s.cognomeNome)} (${esc(s.sede)})</option>`;
                })
                .join('')}
            </select>
          </div>

          <div class="field">
            <label for="adj-concept">Concepto / Detalle</label>
            <input id="adj-concept" type="text" value="${esc(act.concept || 'Cuota mensual')}">
          </div>

          <button type="submit" class="btn btn-primary btn-lg">Aplicar ajuste</button>
        </form>
      `;

      ctx.openModal('Ajustar movimiento', html, (modalEl) => {
        const tipoEl = modalEl.querySelector('#adj-tipo');
        const stWrap = modalEl.querySelector('#adj-student-wrap');
        tipoEl?.addEventListener('change', () => {
          if (stWrap) stWrap.classList.toggle('hidden', tipoEl.value !== 'cuota');
        });

        modalEl.querySelector('#ia-adj-caja-form')?.addEventListener('submit', (e) => {
          e.preventDefault();
          playTap();
          const tipo = tipoEl?.value || 'gasto';
          const amount = Math.abs(Number(modalEl.querySelector('#adj-amount')?.value || 0));
          const account = modalEl.querySelector('#adj-account')?.value || accountsList[0];
          const concept = modalEl.querySelector('#adj-concept')?.value.trim() || 'Movimiento Caja';

          if (tipo === 'cuota') {
            const stSel = modalEl.querySelector('#adj-student');
            const chosenOpt = stSel?.options[stSel.selectedIndex];
            const sid = stSel?.value || '';
            const sname = chosenOpt?.getAttribute('data-name') || act.studentName || '';
            if (!sid && !sname) {
              playError();
              ctx.toast('Elegí un alumno para el cobro de cuota.', 'warn');
              return;
            }
            targetMsg.actions[0] = {
              tool: 'RECORD_STUDENT_FEE',
              studentId: sid,
              studentName: sname,
              amount,
              metodo: account,
              concept
            };
          } else {
            targetMsg.actions[0] = {
              tool: 'UPDATE_CAJA',
              isIncome: tipo === 'ingreso',
              amount,
              account,
              concept
            };
          }

          saveHistorySafe(messages);
          ctx.closeModal();
          render();
        });
      });
    }
  }

  async function applyPhotoAnalyzeResult(res, compressed) {
    const d = res?.data || {};
    const intent = d.intent || 'unknown';
    const aId = 'a-img-' + Date.now();

    if (intent === 'students') {
      const rows = Array.isArray(d.rows) ? d.rows : [];
      const doubts = rows.reduce((s, r) => s + (Array.isArray(r.dudosos) ? r.dudosos.length : 0), 0);
      sessionThumbs.set(aId, compressed);
      const studentsCtx = await loadStudentsContext();
      const fallbackSede = studentsCtx.sedes[0] || 'Sede Principal';

      if (rows.length >= 1 && rows.length <= 3 && doubts === 0) {
        const actions = rows.map((r) => ({
          tool: 'UPSERT_STUDENT',
          cognomeNome: [r.apellido, r.nombre].filter(Boolean).join(' ').trim() || r.cognomeNome || '',
          sede: r.sede || fallbackSede,
          turno: r.turno || '',
          grado: r.grado || '10° Gup (Blanco)',
          cellulare: r.cellulare || '',
          dni: r.dni || '',
          dataDiNascita: r.dataDiNascita || '',
          tutor: r.tutor || '',
          tutorTelefono: r.tutorTelefono || '',
          noteFamiglia: r.noteFamiglia || ''
        }));
        messages.push({
          id: aId,
          role: 'assistant',
          text: d.reply || `Leí **${rows.length}** alumno${rows.length === 1 ? '' : 's'} de la foto. Podés confirmar directo o editar antes de guardar.`,
          actions,
          reviewPayload: {
            aiOrigin: 'photo',
            aiRows: rows,
            aiWarnings: Array.isArray(d.advertencias) ? d.advertencias : []
          },
          ts: new Date().toISOString()
        });
      } else {
        messages.push({
          id: aId,
          role: 'assistant',
          text:
            d.reply ||
            `Leí **${rows.length}** alumno${rows.length === 1 ? '' : 's'}${doubts > 0 ? ` (${doubts} dato${doubts === 1 ? '' : 's'} para revisar)` : ''}. Tocá el botón para revisar y confirmar.`,
          actions: [],
          reviewPayload: {
            aiOrigin: 'photo',
            aiRows: rows,
            aiWarnings: Array.isArray(d.advertencias) ? d.advertencias : []
          },
          ts: new Date().toISOString()
        });
      }
    } else {
      const actions = Array.isArray(d.actions) ? d.actions : [];
      messages.push({
        id: aId,
        role: 'assistant',
        text: d.reply || 'Analicé la imagen.',
        actions,
        ts: new Date().toISOString()
      });
    }

    saveHistorySafe(messages);
    playSuccess();
  }

  async function handleAttachPhotos(fileList, attachModalEl = null) {
    const files = Array.from(fileList || []).slice(0, 5);
    if (!files.length) return;
    if (isOfflineEffective() && getConfig().mode !== 'demo') {
      playError();
      ctx.toast('Analizar fotos con IA requiere conexión a internet.', 'warn');
      return;
    }

    const inputEl = container.querySelector('#ia-input');
    const caption = String(inputEl?.value || '').trim();
    if (inputEl) inputEl.value = '';

    playTap();
    const setAttachModalBusy = (flag, msg = '') => {
      if (!attachModalEl || !document.body.contains(attachModalEl)) return;
      attachModalEl.querySelectorAll('button').forEach((b) => { b.disabled = flag; });
      attachModalEl.querySelectorAll('input[type="file"]').forEach((inp) => { inp.disabled = flag; });
      attachModalEl.querySelectorAll('.btn-file-label').forEach((lbl) => { lbl.classList.toggle('is-disabled', flag); });
      const stEl = attachModalEl.querySelector('#ia-att-status');
      const errEl = attachModalEl.querySelector('#ia-att-err');
      if (stEl) {
        stEl.textContent = msg;
        stEl.classList.toggle('hidden', !flag || !msg);
      }
      if (flag && errEl) errEl.classList.add('hidden');
    };

    const showAttachModalErr = (msg) => {
      if (!attachModalEl || !document.body.contains(attachModalEl)) return false;
      const errEl = attachModalEl.querySelector('#ia-att-err');
      if (errEl) {
        errEl.textContent = msg;
        errEl.classList.remove('hidden');
        return true;
      }
      return false;
    };

    let compressed = [];
    setAttachModalBusy(true, 'Preparando imagen...');
    try {
      for (const f of files) {
        compressed.push(await compressImageFile(f));
      }
    } catch (prepErr) {
      playError();
      setAttachModalBusy(false);
      if (!showAttachModalErr(prepErr?.message || 'No se pudo procesar la foto.')) {
        ctx.toast(prepErr?.message || 'No se pudo procesar la foto.', 'err');
      }
      return;
    }

    ctx.closeModal();

    const uId = 'u-img-' + Date.now();
    sessionThumbs.set(uId, compressed);
    messages.push({
      id: uId,
      role: 'user',
      text: caption
        ? `📷 Foto enviada (${compressed.length}): ${caption}`
        : `📷 Foto${compressed.length > 1 ? `s (${compressed.length})` : ''} enviada${compressed.length > 1 ? 's' : ''}`,
      actions: [],
      thumbCount: compressed.length,
      ts: new Date().toISOString()
    });
    saveHistorySafe(messages);

    busy = true;
    busyLabel = 'Analizando foto con IA...';
    backendNotice = '';
    render();

    const statelessMeta = {
      sedes: profile.sedes || [],
      accounts: profile.accounts || [],
      currency: profile.currency || 'EUR',
      currencySymbol: getCurrencySymbol(),
      locale: profile.locale || 'it-IT',
      formalAddress: profile.formalAddress || 'vos'
    };

    try {
      const res = await callContextualAi({
        context: 'auto',
        images: compressed,
        caption,
        statelessMeta
      });
      if (res?.needsRedConnect) {
        busy = false;
        busyLabel = '';
        if (!destroyed) render();
        openQuickRedAiConnectModal(ctx, async () => {
          busy = true;
          busyLabel = 'Analizando foto con IA...';
          if (!destroyed) render();
          try {
            const retryRes = await callContextualAi({
              context: 'auto',
              images: compressed,
              caption,
              statelessMeta
            });
            await applyPhotoAnalyzeResult(retryRes, compressed);
          } catch (retryErr) {
            playError();
            messages.push({
              id: 'a-img-err-' + Date.now(),
              role: 'assistant',
              text: `⚠️ ${retryErr?.message || 'No se pudo analizar la foto.'}`,
              actions: [],
              ts: new Date().toISOString()
            });
            saveHistorySafe(messages);
          } finally {
            busy = false;
            busyLabel = '';
            if (!destroyed) render();
          }
        });
        return;
      }

      await applyPhotoAnalyzeResult(res, compressed);
    } catch (err) {
      playError();
      messages.push({
        id: 'a-img-err-' + Date.now(),
        role: 'assistant',
        text: `⚠️ ${err?.message || 'No se pudo analizar la foto.'}`,
        actions: [],
        ts: new Date().toISOString()
      });
      saveHistorySafe(messages);
    } finally {
      busy = false;
      busyLabel = '';
      if (!destroyed) render();
    }
  }

  async function handleAttachExcel(file) {
    if (!file) return;
    playTap();
    ctx.closeModal();
    busy = true;
    busyLabel = 'Leyendo planilla...';
    render();
    try {
      const parsed = await parseSpreadsheetFile(file);
      const studentsCtx = await loadStudentsContext();
      const firstSheetRows = parsed?.sheets?.[0]?.rows || [];
      const rowEstimate = Math.max(0, firstSheetRows.length - 1);

      messages.push({
        id: 'u-xls-' + Date.now(),
        role: 'user',
        text: `📄 Planilla adjunta: ${file.name}`,
        actions: [],
        ts: new Date().toISOString()
      });

      const aId = 'a-xls-' + Date.now();
      sessionWorkbooks.set(aId, parsed);
      const aMsg = {
        id: aId,
        role: 'assistant',
        text: `Planilla **${file.name}** leída (~${rowEstimate} filas). Revisá columnas, duplicados y confirmá para importar.`,
        actions: [],
        workbookMeta: { fileName: file.name, rowCount: rowEstimate },
        ts: new Date().toISOString()
      };
      messages.push(aMsg);
      saveHistorySafe(messages);
      busy = false;
      busyLabel = '';
      render();

      openStudentImportModal(ctx, {
        ...studentsCtx,
        preloadedWorkbook: parsed,
        preloadedSourceName: file.name,
        onImported: (summary) => {
          const count = Number(summary?.importedCount || 0);
          aMsg.executed = true;
          aMsg.execSummary = `Importados ${count} alumno${count === 1 ? '' : 's'}`;
          messages.push({
            id: 'imp-xls-' + Date.now(),
            role: 'assistant',
            text: `✅ Se importaron **${count}** alumno${count === 1 ? '' : 's'} desde **${file.name}**.`,
            actions: [],
            ts: new Date().toISOString()
          });
          setModuleCache('students', null);
          saveHistorySafe(messages);
          if (!destroyed) render();
        }
      });
    } catch (err) {
      busy = false;
      busyLabel = '';
      playError();
      messages.push({
        id: 'a-xls-err-' + Date.now(),
        role: 'assistant',
        text: `⚠️ ${err?.message || 'No se pudo leer la planilla.'}`,
        actions: [],
        ts: new Date().toISOString()
      });
      saveHistorySafe(messages);
      if (!destroyed) render();
    }
  }

  function openAttachMenuModal() {
    const html = `
      <div class="form-stack">
        <div class="alert-box alert-blue" style="margin:0;font-size:0.84rem;">
          ${usted
            ? 'Envíe una foto (lista de alumnos, ficha o ticket/comprobante de Caja) o suba su planilla Excel.'
            : 'Mandá una foto (lista de alumnos, ficha o ticket/comprobante de Caja) o subí tu planilla Excel.'}
        </div>
        <label class="btn btn-primary btn-lg btn-file-label">
          📸 Sacar foto (alumnos o ticket)
          <input id="ia-att-cam" type="file" accept="image/*" capture="environment">
        </label>
        <label class="btn btn-outline btn-lg btn-file-label">
          🖼️ Elegir foto(s) de galería (máx. 5)
          <input id="ia-att-gal" type="file" accept="image/*" multiple>
        </label>
        <label class="btn btn-outline btn-lg btn-file-label">
          📄 Subir Excel / CSV de alumnos
          <input id="ia-att-xls" type="file" accept=".xlsx,.csv,.tsv,.txt">
        </label>
        <button type="button" id="ia-att-paste" class="btn btn-outline btn-sm">
          📋 Pegar filas desde Excel / Google Sheets
        </button>
        <div id="ia-att-status" class="alert-box alert-blue hidden" style="margin:0;"></div>
        <div id="ia-att-err" class="alert-box alert-red hidden" style="margin:0;"></div>
      </div>
    `;
    ctx.openModal('Adjuntar al Chat IA', html, (modalEl) => {
      const camIn = modalEl.querySelector('#ia-att-cam');
      const galIn = modalEl.querySelector('#ia-att-gal');
      const xlsIn = modalEl.querySelector('#ia-att-xls');
      camIn?.addEventListener('change', (e) => {
        const files = Array.from(e.target.files || []);
        e.target.value = '';
        handleAttachPhotos(files, modalEl);
      });
      galIn?.addEventListener('change', (e) => {
        const files = Array.from(e.target.files || []);
        e.target.value = '';
        handleAttachPhotos(files, modalEl);
      });
      xlsIn?.addEventListener('change', (e) => {
        const f = e.target.files?.[0];
        e.target.value = '';
        handleAttachExcel(f);
      });
      modalEl.querySelector('#ia-att-paste')?.addEventListener('click', async () => {
        playTap();
        ctx.closeModal();
        const studentsCtx = await loadStudentsContext();
        openStudentImportModal(ctx, {
          ...studentsCtx,
          initialTab: 'file',
          onImported: (summary) => {
            const count = Number(summary?.importedCount || 0);
            messages.push({
              id: 'imp-paste-' + Date.now(),
              role: 'assistant',
              text: `✅ Se importaron **${count}** alumno${count === 1 ? '' : 's'} desde la tabla pegada.`,
              actions: [],
              ts: new Date().toISOString()
            });
            setModuleCache('students', null);
            saveHistorySafe(messages);
            if (!destroyed) render();
          }
        });
      });
    });
  }

  function updateMicUi() {
    const micBtn = container.querySelector('#ia-mic-btn');
    if (micBtn) {
      micBtn.className = `btn ${listening ? 'btn-danger is-listening' : 'btn-outline'} btn-sm mic-btn`;
      micBtn.setAttribute('aria-pressed', listening ? 'true' : 'false');
    }
    const langBtn = container.querySelector('#ia-lang-btn');
    if (langBtn) {
      langBtn.textContent = voiceLang === 'it-IT' ? 'IT' : 'ES';
    }
  }

  ctx.setSubtitle?.(
    getConfig().mode === 'demo'
      ? tr('Chat IA · Demo interactivo', 'Chat IA · Demo interattiva')
      : isRedChs
        ? 'IA Red CHS'
        : 'Gemini + Drive + Sheets'
  );

  function renderThreadHtml() {
    return messages
      .map((m, idx) => {
        const isUser = m.role === 'user';
        const actions = Array.isArray(m.actions) ? m.actions : [];
        const hasReview = Boolean(m.reviewPayload);
        const hasWorkbook = Boolean(m.workbookMeta && sessionWorkbooks.has(m.id));
        const thumbs = sessionThumbs.get(m.id);

        const thumbsHtml =
          isUser && Array.isArray(thumbs) && thumbs.length
            ? `<div class="chat-thumb-row">
                 ${thumbs.map((t, i) => `<img class="chat-thumb-mini" src="${esc(t.dataUrl)}" alt="Foto ${i + 1}">`).join('')}
               </div>`
            : '';

        let cardHtml = '';
        if (!isUser && actions.length) {
          const canAdjust =
            actions[0]?.tool === 'UPDATE_CAJA' ||
            actions[0]?.tool === 'RECORD_STUDENT_FEE' ||
            actions[0]?.tool === 'UPSERT_STUDENT';
          const useReviewBtn = hasReview || (actions.length > 1 && actions.every((a) => a.tool === 'UPSERT_STUDENT'));

          cardHtml = `
            <div class="ai-action-card">
              <div class="ai-action-title">${tr('Acciones propuestas', 'Azioni proposte')} (${actions.length})</div>
              <ul class="ai-action-list">
                ${actions.map((a) => `<li>${esc(describeAction(a))}</li>`).join('')}
              </ul>
              ${
                m.executed
                  ? `<div class="badge badge-green">${tr('Ejecutado', 'Eseguito')}${m.execSummary ? `: ${esc(m.execSummary)}` : ''}</div>`
                  : `<div class="ai-action-btns">
                       <button type="button" class="btn btn-primary btn-sm" data-exec-idx="${idx}" style="flex:1;">${tr('Confirmar y guardar', 'Conferma e salva')}</button>
                       ${
                         useReviewBtn
                           ? `<button type="button" class="btn btn-outline btn-sm" data-review-idx="${idx}">✏️ Editar</button>`
                           : canAdjust
                             ? `<button type="button" class="btn btn-outline btn-sm" data-adjust-idx="${idx}">✏️ Ajustar</button>`
                             : ''
                       }
                     </div>`
              }
            </div>
          `;
        } else if (!isUser && (hasReview || hasWorkbook)) {
          const count = hasReview ? (m.reviewPayload.aiRows?.length || 0) : (m.workbookMeta?.rowCount || 0);
          const btnLabel = hasWorkbook
            ? '✏️ Revisar y confirmar planilla'
            : `✏️ Revisar y confirmar (${count})`;
          cardHtml = `
            <div class="ai-action-card">
              <div class="ai-action-title">${hasWorkbook ? 'Planilla lista para revisar' : 'Alumnos detectados'}</div>
              ${
                m.executed
                  ? `<div class="badge badge-green">${esc(m.execSummary || 'Importado')}</div>`
                  : `<button type="button" class="btn btn-primary btn-sm" data-review-idx="${idx}" style="width:100%;">${esc(btnLabel)}</button>`
              }
            </div>
          `;
        }

        return `
          <div class="chat-msg ${isUser ? 'is-user' : 'is-ai'}">
            ${thumbsHtml}
            <div class="chat-bubble ${isUser ? 'is-user' : 'is-ai'}">${formatChatText(m.text)}</div>
            ${cardHtml}
          </div>
        `;
      })
      .join('');
  }

  function render() {
    if (destroyed) return;
    if (jarvisController && iaMode !== 'live') {
      try { jarvisController.destroy?.(); } catch (_) {}
      jarvisController = null;
    }
    const isDemo = getConfig().mode === 'demo';
    const modeSwitchHtml = `
      <div class="mode-switch" style="margin-bottom:8px;" role="tablist" aria-label="Modo IA">
        <button type="button" id="ia-mode-chat" class="mode-btn ${iaMode === 'chat' ? 'active' : ''}" role="tab" aria-selected="${iaMode === 'chat' ? 'true' : 'false'}">Chat IA</button>
        <button type="button" id="ia-mode-live" class="mode-btn ${iaMode === 'live' ? 'active' : ''}" role="tab" aria-selected="${iaMode === 'live' ? 'true' : 'false'}">Jarvis Live</button>
      </div>
    `;
    if (iaMode === 'live') {
      container.innerHTML = `
        <div class="chat-wrap">
          ${modeSwitchHtml}
          <div id="ia-jarvis-host" style="flex:1;min-height:0;"></div>
        </div>
      `;
      container.querySelector('#ia-mode-chat')?.addEventListener('click', () => {
        playTap();
        iaMode = 'chat';
        render();
      });
      const host = container.querySelector('#ia-jarvis-host');
      if (host) {
        const shouldAutoFocus = jarvisAutoFocus;
        jarvisAutoFocus = false;
        jarvisController = mountJarvisLiveView(host, ctx, {
          autoFocus: shouldAutoFocus,
          onBackToChat: () => {
            iaMode = 'chat';
            render();
          },
          onActionExecuted: (action, summary) => {
            messages.push({
              id: 'jl-exec-' + Date.now(),
              role: 'assistant',
              text: `✅ Confirmado desde Jarvis Live: ${summary}`,
              actions: [],
              executed: true,
              execSummary: summary,
              ts: new Date().toISOString()
            });
            saveHistorySafe(messages);
            if (action?.tool === 'SUBMIT_FEEDBACK') loadFeedback();
            if (action?.tool === 'CREATE_SUPERIOR_NOTICE') loadSuperiorNotices();
          }
        });
      }
      return;
    }
    const showFeedbackBox = isRedChs || isDemo;
    const feedbackBoxHtml = showFeedbackBox
      ? `<details class="card" style="padding:10px 12px;margin-bottom:8px;">
           <summary style="display:flex;justify-content:space-between;align-items:center;gap:8px;cursor:pointer;font-size:0.86rem;font-weight:700;">
             <span>📬 Mis sugerencias y pedidos (${feedbackItems.length})</span>
             <button type="button" id="ia-new-fb-btn" class="btn btn-outline btn-sm">+ Nuevo pedido</button>
           </summary>
           <div class="form-stack" style="margin-top:10px;">
             ${
               feedbackItems.length
                 ? feedbackItems
                     .slice(0, 8)
                     .map((it) => {
                       const stCls = it.status === 'Resuelto' ? 'badge-green' : it.status === 'En curso' ? 'badge-blue' : 'badge-amber';
                       return `
                         <div class="dojang-edit-card" style="padding:8px 10px;">
                           <div style="display:flex;justify-content:space-between;gap:6px;align-items:center;">
                             <strong style="font-size:0.84rem;">${esc(it.title)}</strong>
                             <span class="badge ${stCls}">${esc(it.status)}</span>
                           </div>
                           <div class="hint" style="margin:3px 0 0;">${esc(it.category)} · ${esc(it.detail)}</div>
                           ${it.adminReply ? `<div class="alert-box alert-blue" style="margin:6px 0 0;padding:6px 8px;font-size:0.78rem;"><strong>Respuesta Pablo:</strong> ${esc(it.adminReply)}</div>` : ''}
                         </div>`;
                     })
                     .join('')
                 : '<div class="hint">Todavía no enviaste pedidos ni sugerencias. Podés escribirle a la IA o tocar "+ Nuevo pedido".</div>'
             }
           </div>
         </details>`
      : '';

    const showSuperiorNoticesBox = (isRedChs || isDemo) && profile.role !== 'master';
    const superiorNoticesBoxHtml = showSuperiorNoticesBox
      ? `<details class="card" style="padding:10px 12px;margin-bottom:8px;">
           <summary style="display:flex;justify-content:space-between;align-items:center;gap:8px;cursor:pointer;font-size:0.86rem;font-weight:700;">
             <span>📣 Avisos al Superior (${superiorNotices.length})</span>
             <button type="button" id="ia-new-notice-btn" class="btn btn-outline btn-sm">+ Nuevo aviso</button>
           </summary>
           <div class="form-stack" style="margin-top:10px;">
             <div class="hint" style="margin:0;">${usted
               ? `Solo novedades operativas para ${esc(superiorName || 'su superior')}. No incluya datos privados de alumnos ni caja privada.`
               : `Solo novedades operativas para ${esc(superiorName || 'tu superior')}. No incluyas datos privados de alumnos ni caja privada.`}</div>
             ${
               superiorNotices.length
                 ? superiorNotices
                     .slice(0, 8)
                     .map((nt) => {
                       const stCls = nt.status === 'Resuelto' ? 'badge-green' : nt.status === 'Leído' ? 'badge-blue' : 'badge-amber';
                       return `
                         <div class="dojang-edit-card" style="padding:8px 10px;">
                           <div style="display:flex;justify-content:space-between;gap:6px;align-items:center;">
                             <strong style="font-size:0.84rem;">${nt.priority === 'alta' ? '🔴 ' : ''}${esc(nt.title)}</strong>
                             <span class="badge ${stCls}">${esc(nt.status)}</span>
                           </div>
                           <div class="hint" style="margin:3px 0 0;">${esc(nt.category)} · ${esc(nt.message)}</div>
                           ${nt.reply ? `<div class="alert-box alert-blue" style="margin:6px 0 0;padding:6px 8px;font-size:0.78rem;"><strong>Respuesta:</strong> ${esc(nt.reply)}</div>` : ''}
                         </div>`;
                     })
                     .join('')
                 : `<div class="hint">${usted ? 'Aún no ha enviado avisos a su superior.' : 'Todavía no enviaste avisos a tu superior.'}</div>`
             }
           </div>
         </details>`
      : '';

    container.innerHTML = `
      <div class="chat-wrap">
        ${modeSwitchHtml}
        <div class="card" style="padding:12px 14px;margin-bottom:8px;">
          <div class="card-header" style="margin-bottom:0;">
            <div>
              <h3 class="card-title">${tr('Asistente IA · Dojang', 'Assistente IA · Dojang')}</h3>
              <p class="card-sub">${
                isDemo
                  ? tr('Modo Demo local (acciones simuladas)', 'Modalità Demo locale (azioni simulate)')
                  : isRedChs
                    ? 'IA aislada a tu Dojang (Red CHS)'
                    : tr('Conectado a 04_Gemini_IA + pendientes.md', 'Connesso a Gemini IA + Cassa')
              }</p>
            </div>
            <div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;justify-content:flex-end;">
              ${isRedChs || isDemo ? `<span class="hint" style="margin:0;font-size:0.72rem;white-space:nowrap;">Memoria: últimos 6 turnos</span>` : ''}
              ${isAsd ? `<button type="button" id="ia-lang-btn" class="btn btn-outline btn-sm" title="${tr('Idioma de dictado', 'Lingua dettatura')}">${voiceLang === 'it-IT' ? 'IT' : 'ES'}</button>` : ''}
              <button type="button" id="ia-clear-btn" class="btn btn-outline btn-sm">${tr('Limpiar', 'Pulisci')}</button>
            </div>
          </div>
        </div>

        ${feedbackBoxHtml}
        ${superiorNoticesBoxHtml}
        ${backendNotice ? `<div class="alert-box alert-amber" style="margin-bottom:8px;">${esc(backendNotice)}</div>` : ''}

        <div id="ia-thread" class="chat-thread">${renderThreadHtml()}</div>

        <div class="chat-chips" aria-label="${tr('Consultas rápidas', 'Richieste rapide')}">
          ${getQuickPrompts(isRedChs)
            .map(
              (q) => `<button type="button" class="chip" data-prompt="${esc(q.text)}">${esc(q.label)}</button>`
            )
            .join('')}
        </div>

        <form id="ia-form" class="chat-composer">
          ${
            canAttach
              ? `<button type="button" id="ia-attach-btn" class="btn btn-outline btn-sm attach-btn" aria-label="Adjuntar foto o Excel" title="Adjuntar foto o Excel" ${busy ? 'disabled' : ''}>📎</button>`
              : ''
          }
          <input id="ia-input" type="text" placeholder="${tr(busy ? (busyLabel || 'Procesando...') : 'Escribí, dictá o adjuntá foto/Excel...', 'Es: Chi ha la quota scaduta?')}" autocomplete="off" ${busy ? 'disabled' : ''}>
          <button type="button" id="ia-mic-btn" class="btn ${listening ? 'btn-danger is-listening' : 'btn-outline'} btn-sm mic-btn" aria-label="${tr('Dictar por voz', 'Dettatura vocale')}" aria-pressed="${listening ? 'true' : 'false'}" ${busy ? 'disabled' : ''}>
            <svg class="topbar-svg" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="23"/><line x1="8" y1="23" x2="16" y2="23"/></svg>
          </button>
          <button type="submit" id="ia-send-btn" class="btn btn-primary btn-sm" ${busy ? 'disabled' : ''}>
            ${busy ? '...' : tr('Enviar', 'Invia')}
          </button>
        </form>
      </div>
    `;

    const threadEl = container.querySelector('#ia-thread');
    if (threadEl) threadEl.scrollTop = threadEl.scrollHeight;

    container.querySelector('#ia-mode-live')?.addEventListener('click', () => {
      playTap();
      if (listening && recognition) {
        try { recognition.stop(); } catch (_) {}
      }
      iaMode = 'live';
      render();
    });

    container.querySelector('#ia-attach-btn')?.addEventListener('click', () => {
      playTap();
      openAttachMenuModal();
    });

    container.querySelector('#ia-new-fb-btn')?.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      playTap();
      openDirectFeedbackModal();
    });

    container.querySelector('#ia-new-notice-btn')?.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      playTap();
      openDirectNoticeModal();
    });

    container.querySelector('#ia-lang-btn')?.addEventListener('click', () => {
      playTap();
      voiceLang = voiceLang === 'es-AR' ? 'it-IT' : 'es-AR';
      updateMicUi();
      ctx.toast(`Dictado en ${voiceLang === 'it-IT' ? 'Italiano' : 'Español'}.`, 'ok');
    });

    container.querySelector('#ia-mic-btn')?.addEventListener('click', () => {
      playTap();
      if (listening && recognition) {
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

      const input = container.querySelector('#ia-input');
      const baseText = (input?.value || '').trim();
      try {
        recognition = new SpeechRec();
        recognition.lang = voiceLang;
        recognition.interimResults = true;
        recognition.continuous = false;

        recognition.onstart = () => {
          listening = true;
          updateMicUi();
        };

        recognition.onresult = (event) => {
          let spoken = '';
          for (let i = 0; i < event.results.length; i++) {
            spoken += event.results[i][0]?.transcript || '';
          }
          const clean = spoken.trim();
          const currentInput = container.querySelector('#ia-input');
          if (currentInput) {
            currentInput.value = baseText ? `${baseText} ${clean}`.trim() : clean;
          }
        };

        recognition.onerror = (ev) => {
          listening = false;
          updateMicUi();
          if (ev?.error === 'not-allowed' || ev?.error === 'service-not-allowed') {
            ctx.toast('Permiso de micrófono denegado en el navegador.', 'err');
          } else if (ev?.error && ev.error !== 'aborted' && ev.error !== 'no-speech') {
            ctx.toast('No se pudo transcribir el audio.', 'warn');
          }
        };

        recognition.onend = () => {
          listening = false;
          updateMicUi();
          container.querySelector('#ia-input')?.focus();
        };

        recognition.start();
      } catch (_) {
        listening = false;
        updateMicUi();
        ctx.toast('No se pudo iniciar el micrófono.', 'warn');
      }
    });

    container.querySelector('#ia-clear-btn')?.addEventListener('click', () => {
      playTap();
      sessionThumbs.clear();
      sessionWorkbooks.clear();
      messages = [
        {
          id: 'welcome-' + Date.now(),
          role: 'assistant',
          text: tr('Conversación reiniciada. ¿Qué necesitás consultar o gestionar hoy?', 'Conversazione azzerata. Cosa ti serve oggi?'),
          actions: [],
          ts: new Date().toISOString()
        }
      ];
      backendNotice = '';
      saveHistorySafe(messages);
      render();
    });

    container.querySelectorAll('[data-prompt]').forEach((btn) => {
      btn.addEventListener('click', () => {
        playTap();
        const prompt = btn.getAttribute('data-prompt') || '';
        const input = container.querySelector('#ia-input');
        if (input) {
          input.value = prompt;
          input.focus();
        }
      });
    });

    container.querySelectorAll('[data-review-idx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        playTap();
        const idx = parseInt(btn.getAttribute('data-review-idx'), 10);
        openReviewForMessage(idx);
      });
    });

    container.querySelectorAll('[data-adjust-idx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        playTap();
        const idx = parseInt(btn.getAttribute('data-adjust-idx'), 10);
        openAdjustModal(idx);
      });
    });

    container.querySelectorAll('[data-exec-idx]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const idx = parseInt(btn.getAttribute('data-exec-idx'), 10);
        const targetMsg = messages[idx];
        if (!targetMsg || !Array.isArray(targetMsg.actions) || targetMsg.executed) return;
        playTap();
        btn.disabled = true;
        btn.textContent = tr('Ejecutando...', 'Esecuzione...');
        try {
          const res = await callApi('PWA_AI_EXECUTE', { actions: targetMsg.actions });
          const summary = res?.data?.message || tr('Acción aplicada.', 'Azione eseguita.');
          targetMsg.executed = true;
          targetMsg.execSummary = summary;
          messages.push({
            id: 'exec-' + Date.now(),
            role: 'assistant',
            text: summary.startsWith('✅') ? summary : `✅ ${summary}`,
            actions: [],
            ts: new Date().toISOString()
          });
          saveHistorySafe(messages);
          playSuccess();
          ctx.toast(tr('Acción ejecutada.', 'Azione eseguita.'), 'ok');
          if (targetMsg.actions.some((a) => a.tool === 'UPSERT_STUDENT' || a.tool === 'RECORD_STUDENT_FEE')) {
            setModuleCache('students', null);
          }
          if (targetMsg.actions.some((a) => a.tool === 'UPDATE_CAJA' || a.tool === 'RECORD_STUDENT_FEE')) {
            setModuleCache('caja', null);
          }
          if (targetMsg.actions.some((a) => a.tool === 'UPSERT_STOCK_ITEM' || a.tool === 'CREATE_MATERIAL_ORDER')) {
            setModuleCache('stock', null);
          }
          if (targetMsg.actions.some((a) => a.tool === 'ADD_EXAM_CANDIDATE')) {
            setModuleCache('examen', null);
          }
          if (targetMsg.actions.some((a) => ['ADD_TRIAL', 'RECORD_ATTENDANCE', 'RECORD_STUDENT_FEE', 'UPSERT_STUDENT', 'ADD_EXAM_CANDIDATE'].includes(a.tool))) {
            setModuleCache('hoy', null);
          }
          const reloadFeedback = targetMsg.actions.some((a) => a.tool === 'SUBMIT_FEEDBACK');
          const reloadNotices = targetMsg.actions.some((a) => a.tool === 'CREATE_SUPERIOR_NOTICE');
          if (reloadFeedback || reloadNotices) {
            await Promise.all([
              reloadFeedback ? loadFeedback() : Promise.resolve(),
              reloadNotices ? loadSuperiorNotices() : Promise.resolve()
            ]);
          } else {
            render();
          }
        } catch (err) {
          playError();
          btn.disabled = false;
          btn.textContent = tr('Confirmar y guardar', 'Conferma e salva');
          ctx.toast(err.message || tr('No se pudo ejecutar la acción.', 'Impossibile eseguire l\'azione.'), 'err');
        }
      });
    });

    const iaForm = container.querySelector('#ia-form');
    iaForm?.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (busy) return;
      await withSubmitLock(iaForm, async () => {
        const input = container.querySelector('#ia-input');
        const text = (input?.value || '').trim();
        if (!text) return;

        playTap();
        messages.push({
          id: 'u-' + Date.now(),
          role: 'user',
          text,
          actions: [],
          ts: new Date().toISOString()
        });
        saveHistorySafe(messages);
        busy = true;
        busyLabel = 'Pensando...';
        backendNotice = '';
        render();

        try {
          const historyPayload = buildHistoryPayload(messages.slice(0, -1), 6, 400);
          const res = await callApi('PWA_AI_CHAT', { message: text, history: historyPayload });
          const reply = res?.data?.reply || 'Listo.';
          const actions = Array.isArray(res?.data?.actions) ? res.data.actions : [];
          messages.push({
            id: 'a-' + Date.now(),
            role: 'assistant',
            text: reply,
            actions,
            ts: new Date().toISOString()
          });
          saveHistorySafe(messages);
          playSuccess();
        } catch (err) {
          playError();
          if (err.errorCode === 'UNKNOWN_ACTION') {
            backendNotice =
              'Tu WebApp /exec necesita gas_bot v8.15 para activar Chat IA en vivo; en Modo Demo podés probarlo ya.';
            messages.push({
              id: 'a-err-' + Date.now(),
              role: 'assistant',
              text: 'Todavía falta activar el endpoint `PWA_AI_CHAT` en tu Apps Script (`v8.15`). Mientras tanto podés usar el bot de Telegram o probar este chat en **Modo Demo**.',
              actions: [],
              ts: new Date().toISOString()
            });
          } else {
            messages.push({
              id: 'a-err-' + Date.now(),
              role: 'assistant',
              text: `⚠️ ${err.message || 'No se pudo consultar a la IA.'}`,
              actions: [],
              ts: new Date().toISOString()
            });
          }
          saveHistorySafe(messages);
        } finally {
          busy = false;
          busyLabel = '';
          render();
        }
      });
    });
  }

  render();
  loadFeedback();
  loadSuperiorNotices();

  return {
    refresh: async () => {
      await Promise.all([loadFeedback(), loadSuperiorNotices()]);
      render();
    },
    destroy: () => {
      destroyed = true;
      if (jarvisController) {
        try {
          jarvisController.destroy?.();
        } catch (_) {}
        jarvisController = null;
      }
      if (recognition) {
        try {
          recognition.abort();
        } catch (_) {}
      }
    }
  };
}
