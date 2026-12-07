import { callApi } from '../api.js';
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
  if (!act || !act.tool) return 'Acción desconocida';
  if (act.tool === 'ADD_TASK') return `Agregar tarea en Drive: "${act.taskText || act.text || ''}"`;
  if (act.tool === 'COMPLETE_TASK') return `Completar tarea que contenga: "${act.keyword || ''}"`;
  if (act.tool === 'UPDATE_CAJA') {
    const sign = act.isIncome ? '+' : '-';
    return `Caja (${String(act.account || 'efectivo').toUpperCase()}): ${sign}${act.amount} € — ${act.concept || ''}`;
  }
  if (act.tool === 'CREATE_CALENDAR_EVENT') {
    return `Calendar: ${act.title || 'Evento'} (${act.date || ''} ${act.startTime || ''})`;
  }
  if (act.tool === 'DELETE_CALENDAR_EVENT') {
    return `Eliminar evento Calendar: "${act.titleKeyword || ''}" (${act.date || ''})`;
  }
  if (act.tool === 'RECORD_STUDENT_FEE') {
    return `Registrar cuota: ${act.studentName || ''} · ${act.amount || ''} € (${act.month || ''})`;
  }
  if (act.tool === 'RECORD_ATTENDANCE') {
    return `Registrar asistencia: ${act.sede || ''} ${act.turno || act.groupId || ''} (${act.date || ''})`;
  }
  if (act.tool === 'REGISTER_ABBONAMENTO') {
    const plan = act.planCode || act.plan || 'Abono';
    const amt = act.amount !== undefined && act.amount !== '' ? ` · ${act.amount} €` : '';
    return `Registrar abono: ${act.studentName || ''} (${plan})${amt}`;
  }
  return `${act.tool}`;
}

const QUICK_PROMPTS = [
  { label: 'Resumen hoy', text: 'Dame el resumen de hoy y saldos de caja' },
  { label: 'Tareas urgentes', text: '¿Qué tareas pendientes tengo hoy?' },
  { label: '¿Quién debe cuota?', text: '¿Quién debe cuota o tiene abono vencido?' },
  { label: '+ Agregar tarea', text: 'Agregar tarea revisar certificados médicos' },
  { label: '+ Gasto rápido', text: 'Registrar gasto 20 € efectivo material de entrenamiento' }
];

export async function renderIaView(container, ctx) {
  let messages = getAiChatHistory();
  if (!messages.length) {
    messages = [
      {
        id: 'welcome',
        role: 'assistant',
        text: 'Hola Sabonim. Soy tu **Asistente IA CHS**: consultá resúmenes, cuotas, agenda o pedime anotar tareas en **pendientes.md** y movimientos en **Caja**.',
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
  let voiceLang = 'es-AR';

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

  ctx.setSubtitle?.(getConfig().mode === 'demo' ? 'Chat IA · Demo interactivo' : 'Gemini + Drive + Sheets');

  function renderThreadHtml() {
    return messages
      .map((m, idx) => {
        const isUser = m.role === 'user';
        const actions = Array.isArray(m.actions) ? m.actions : [];
        const actionsHtml =
          !isUser && actions.length
            ? `
            <div class="ai-action-card">
              <div class="ai-action-title">Acciones propuestas (${actions.length})</div>
              <ul class="ai-action-list">
                ${actions.map((a) => `<li>${esc(describeAction(a))}</li>`).join('')}
              </ul>
              ${
                m.executed
                  ? `<div class="badge badge-green">Ejecutado${m.execSummary ? `: ${esc(m.execSummary)}` : ''}</div>`
                  : `<button type="button" class="btn btn-primary btn-sm" data-exec-idx="${idx}" style="width:100%;">Confirmar y Ejecutar</button>`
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
    container.innerHTML = `
      <div class="chat-wrap">
        <div class="card" style="padding:12px 14px;margin-bottom:8px;">
          <div class="card-header" style="margin-bottom:0;">
            <div>
              <h3 class="card-title">Asistente IA · Dojang</h3>
              <p class="card-sub">${isDemo ? 'Modo Demo local (acciones simuladas)' : 'Conectado a 04_Gemini_IA + pendientes.md'}</p>
            </div>
            <div style="display:flex;gap:6px;align-items:center;">
              <button type="button" id="ia-lang-btn" class="btn btn-outline btn-sm" title="Idioma de dictado">${voiceLang === 'it-IT' ? 'IT' : 'ES'}</button>
              <button type="button" id="ia-clear-btn" class="btn btn-outline btn-sm">Limpiar</button>
            </div>
          </div>
        </div>

        ${backendNotice ? `<div class="alert-box alert-amber" style="margin-bottom:8px;">${esc(backendNotice)}</div>` : ''}

        <div id="ia-thread" class="chat-thread">${renderThreadHtml()}</div>

        <div class="chat-chips" aria-label="Consultas rápidas">
          ${QUICK_PROMPTS.map(
            (q) => `<button type="button" class="chip" data-prompt="${esc(q.text)}">${esc(q.label)}</button>`
          ).join('')}
        </div>

        <form id="ia-form" class="chat-composer">
          <input id="ia-input" type="text" placeholder="Ej: Anotá tarea comprar tizas..." autocomplete="off" ${busy ? 'disabled' : ''}>
          <button type="button" id="ia-mic-btn" class="btn ${listening ? 'btn-danger is-listening' : 'btn-outline'} btn-sm mic-btn" aria-label="Dictar por voz" aria-pressed="${listening ? 'true' : 'false'}" ${busy ? 'disabled' : ''}>
            <svg class="topbar-svg" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="23"/><line x1="8" y1="23" x2="16" y2="23"/></svg>
          </button>
          <button type="submit" id="ia-send-btn" class="btn btn-primary btn-sm" ${busy ? 'disabled' : ''}>
            ${busy ? '...' : 'Enviar'}
          </button>
        </form>
      </div>
    `;

    const threadEl = container.querySelector('#ia-thread');
    if (threadEl) threadEl.scrollTop = threadEl.scrollHeight;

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
          text: 'Conversación reiniciada. ¿Qué necesitás consultar o gestionar hoy?',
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
        btn.textContent = 'Ejecutando...';
        try {
          const res = await callApi('PWA_AI_EXECUTE', { actions: targetMsg.actions });
          const summary = res?.data?.message || 'Acción aplicada.';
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
          ctx.toast('Acción ejecutada.', 'ok');
          render();
        } catch (err) {
          playError();
          btn.disabled = false;
          btn.textContent = 'Confirmar y Ejecutar';
          ctx.toast(err.message || 'No se pudo ejecutar la acción.', 'err');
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

  return {
    refresh: async () => {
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
