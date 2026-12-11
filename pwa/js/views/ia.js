import { callApi } from '../api.js';
import { isIt, tr } from '../i18n.js';
import { getCurrencySymbol, getProfile, isArsProfile, isCloudflareBackendUrl, isFeatureEnabled, isUsted } from '../profile.js';
import { getAiChatHistory, getConfig, setAiChatHistory } from '../storage.js';
import { playError, playSuccess, playTap } from '../sound.js';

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

function describeAction(act) {
  const cur = getCurrencySymbol();
  if (!act || !act.tool) return 'Acción desconocida';
  if (act.tool === 'ADD_TASK') return `Agregar tarea en Drive: "${act.taskText || act.text || ''}"`;
  if (act.tool === 'COMPLETE_TASK') return `Completar tarea que contenga: "${act.keyword || ''}"`;
  if (act.tool === 'UPDATE_CAJA') {
    const sign = act.isIncome ? '+' : '-';
    return `Caja (${String(act.account || 'efectivo').toUpperCase()}): ${sign}${act.amount} ${cur} — ${act.concept || ''}`;
  }
  if (act.tool === 'CREATE_CALENDAR_EVENT') {
    return `Calendar: ${act.title || 'Evento'} (${act.date || ''} ${act.startTime || ''})`;
  }
  if (act.tool === 'DELETE_CALENDAR_EVENT') {
    return `Eliminar evento Calendar: "${act.titleKeyword || ''}" (${act.date || ''})`;
  }
  if (act.tool === 'RECORD_STUDENT_FEE') {
    return `Registrar cuota: ${act.studentName || ''} · ${act.amount || ''} ${cur} (${act.month || ''})`;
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
    return `Guardar alumno: ${act.cognomeNome || ''} (${act.sede || ''})`;
  }
  if (act.tool === 'ADD_EXAM_CANDIDATE') {
    return `Anotar a examen: ${act.alumno || act.studentId || ''} (${act.gradoAspira || ''})`;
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
      { label: '💡 Pedir ajuste', text: 'Quiero enviar una sugerencia o pedido de ajuste para mi cuenta en la app.' }
    ];
  }
  if (isRedChs) {
    return [
      { label: 'Resumen hoy', text: '¿Cómo está mi caja hoy y cuántas cuotas tengo pendientes?' },
      { label: '¿Quién debe cuota?', text: '¿Qué alumnos tienen la cuota vencida o pendiente?' },
      { label: '+ Gasto rápido', text: 'Registrar gasto 20 EUR en Efectivo por material de Dojang' },
      { label: '+ Cobro cuota', text: 'Registrar cuota mensual 50 EUR en Efectivo' },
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
    { label: '+ Gasto rápido', text: 'Registrar gasto 20 € efectivo material de entrenamiento' }
  ];
}

export async function renderIaView(container, ctx) {
  const profile = getProfile();
  const usted = isUsted();
  const isAsd = isFeatureEnabled('asdCompliance');
  const isRedChs = !isAsd && (isCloudflareBackendUrl() || isFeatureEnabled('feedbackInbox'));
  const curCode = profile.currency || 'ARS';
  let messages = getAiChatHistory();
  if (!messages.length) {
    messages = [
      {
        id: 'welcome',
        role: 'assistant',
        text: usted
          ? `Bienvenido, **${profile.displayName}**. Soy su **Asistente IA CHS**: puede consultarme en vivo por sus alumnos, cuotas ${curCode}, asistencia, caja o enviarme pedidos de ajuste y sugerencias para su cuenta.`
          : isRedChs
            ? `Hola ${profile.displayName}. Soy tu **Asistente IA CHS**: consultá resúmenes, cuotas ${curCode}, aranceles o pedime registrar cobros, gastos, alumnos, asistencia y ajustes de la app.`
            : tr(
                'Hola Sabonim. Soy tu **Asistente IA CHS**: consultá resúmenes, cuotas, agenda o pedime anotar tareas en **pendientes.md** y movimientos en **Caja**.',
                'Ciao Sabonim! Sono il tuo **Assistente IA CHS**: chiedimi il riepilogo di oggi, scadenze, agenda o dimmi di annotare attività e movimenti in **Cassa**.'
              ),
        actions: [],
        ts: new Date().toISOString()
      }
    ];
    setAiChatHistory(messages);
  }

  let busy = false;
  let backendNotice = '';
  let destroyed = false;
  let listening = false;
  let recognition = null;
  let voiceLang = isIt() ? 'it-IT' : 'es-AR';
  let feedbackItems = [];

  async function loadFeedback() {
    if (!isRedChs && getConfig().mode !== 'demo') return;
    try {
      const res = await callApi('PWA_GET_FEEDBACK', {});
      feedbackItems = Array.isArray(res?.data?.items) ? res.data.items : [];
      if (!destroyed) render();
    } catch (_) {}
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
      modalEl.querySelector('#ia-fb-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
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
        const actionsHtml =
          !isUser && actions.length
            ? `
            <div class="ai-action-card">
              <div class="ai-action-title">${tr('Acciones propuestas', 'Azioni proposte')} (${actions.length})</div>
              <ul class="ai-action-list">
                ${actions.map((a) => `<li>${esc(describeAction(a))}</li>`).join('')}
              </ul>
              ${
                m.executed
                  ? `<div class="badge badge-green">${tr('Ejecutado', 'Eseguito')}${m.execSummary ? `: ${esc(m.execSummary)}` : ''}</div>`
                  : `<button type="button" class="btn btn-primary btn-sm" data-exec-idx="${idx}" style="width:100%;">${tr('Confirmar y Ejecutar', 'Conferma ed Esegui')}</button>`
              }
            </div>
          `
            : '';

        return `
          <div class="chat-msg ${isUser ? 'is-user' : 'is-ai'}">
            <div class="chat-bubble ${isUser ? 'is-user' : 'is-ai'}">${formatChatText(m.text)}</div>
            ${actionsHtml}
          </div>
        `;
      })
      .join('');
  }

  function render() {
    if (destroyed) return;
    const isDemo = getConfig().mode === 'demo';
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

    container.innerHTML = `
      <div class="chat-wrap">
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
            <div style="display:flex;gap:6px;align-items:center;">
              ${isAsd ? `<button type="button" id="ia-lang-btn" class="btn btn-outline btn-sm" title="${tr('Idioma de dictado', 'Lingua dettatura')}">${voiceLang === 'it-IT' ? 'IT' : 'ES'}</button>` : ''}
              <button type="button" id="ia-clear-btn" class="btn btn-outline btn-sm">${tr('Limpiar', 'Pulisci')}</button>
            </div>
          </div>
        </div>

        ${feedbackBoxHtml}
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
          <input id="ia-input" type="text" placeholder="${tr('Ej: ¿Quién debe cuota este mes?', 'Es: Chi ha la quota scaduta?')}" autocomplete="off" ${busy ? 'disabled' : ''}>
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

    container.querySelector('#ia-new-fb-btn')?.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      playTap();
      openDirectFeedbackModal();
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
      setAiChatHistory(messages);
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
          setAiChatHistory(messages);
          playSuccess();
          ctx.toast(tr('Acción ejecutada.', 'Azione eseguita.'), 'ok');
          if (targetMsg.actions.some((a) => a.tool === 'SUBMIT_FEEDBACK')) {
            await loadFeedback();
          } else {
            render();
          }
        } catch (err) {
          playError();
          btn.disabled = false;
          btn.textContent = tr('Confirmar y Ejecutar', 'Conferma ed Esegui');
          ctx.toast(err.message || tr('No se pudo ejecutar la acción.', 'Impossibile eseguire l\'azione.'), 'err');
        }
      });
    });

    container.querySelector('#ia-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (busy) return;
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
      setAiChatHistory(messages);
      busy = true;
      backendNotice = '';
      render();

      try {
        const res = await callApi('PWA_AI_CHAT', { message: text });
        const reply = res?.data?.reply || 'Listo.';
        const actions = Array.isArray(res?.data?.actions) ? res.data.actions : [];
        messages.push({
          id: 'a-' + Date.now(),
          role: 'assistant',
          text: reply,
          actions,
          ts: new Date().toISOString()
        });
        setAiChatHistory(messages);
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
        setAiChatHistory(messages);
      } finally {
        busy = false;
        render();
      }
    });
  }

  render();
  loadFeedback();

  return {
    refresh: async () => {
      await loadFeedback();
      render();
    },
    destroy: () => {
      destroyed = true;
      if (recognition) {
        try {
          recognition.abort();
        } catch (_) {}
      }
    }
  };
}
