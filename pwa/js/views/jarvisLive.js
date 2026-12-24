import { callApi, callJarvisEndpoint, isOfflineEffective } from '../api.js';
import { getProfile, isCloudflareBackendUrl, isFeatureEnabled, isUsted } from '../profile.js';
import { playError, playSuccess, playTap } from '../sound.js';
import { getConfig, setModuleCache } from '../storage.js';
import { GoogleGenAI, InteractionWebRTCTransport } from '../vendor/genai-live.bundle.js';

function esc(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const MAX_RECONNECT_ATTEMPTS = 3;
const STATE_LABELS = {
  idle: 'Listo para hablar',
  connecting: 'Conectando...',
  listening: 'Escuchando',
  thinking: 'Procesando...',
  speaking: 'Hablando',
  reconnecting: 'Reconectando...',
  muted: 'Micrófono silenciado',
  standby: 'En espera de activación',
  error: 'Sin conexión'
};

function formatToolLabel(act) {
  if (!act || !act.tool) return 'Acción propuesta';
  return act.summary ? `${act.tool}: ${act.summary}` : act.tool;
}

export function mountJarvisLiveView(container, ctx, { autoFocus = false, onBackToChat, onActionExecuted } = {}) {
  const profile = getProfile();
  const usted = isUsted();
  const isAsd = isFeatureEnabled('asdCompliance');
  const isRedChs = !isAsd && isCloudflareBackendUrl();
  const isDemo = getConfig().mode === 'demo';
  const expectedVoice = profile.role === 'master' ? 'Charon' : 'Fola';

  let state = 'idle';
  let statusMessage = '';
  let muted = false;
  let active = false;
  let destroyed = false;
  let reconnectAttempts = 0;

  let sessionData = null;
  let session = null;
  let transport = null;
  let mediaStream = null;
  let audioEl = null;
  let wakeLock = null;
  let audioCtx = null;
  let rafId = 0;
  let demoTimers = [];
  let revoking = false;

  const transcripts = [];
  const transcriptMap = new Map();
  const proposals = [];

  function setState(nextState, msg = '') {
    state = nextState;
    if (msg !== undefined) statusMessage = msg;
    updateDynamicDom();
  }

  function upsertTranscript(id, source, text, isFinal = true) {
    const cleanId = String(id || `${source}-${Date.now()}`);
    const cleanText = String(text || '').trim();
    if (!cleanText) return;
    const key = `${source}:${cleanId}`;
    const existing = transcriptMap.get(key);
    if (existing) {
      existing.text = isFinal ? cleanText : cleanText;
      existing.final = isFinal;
    } else {
      const entry = { id: cleanId, key, source: source === 'user' ? 'user' : 'model', text: cleanText, final: isFinal };
      transcriptMap.set(key, entry);
      transcripts.push(entry);
      if (transcripts.length > 24) {
        const removed = transcripts.shift();
        if (removed) transcriptMap.delete(removed.key);
      }
    }
    updateTranscriptDom();
  }

  function appendTranscriptDelta(id, source, delta) {
    const cleanId = String(id || `${source}-live`);
    const key = `${source}:${cleanId}`;
    const existing = transcriptMap.get(key);
    const nextText = `${existing ? existing.text : ''}${String(delta || '')}`;
    upsertTranscript(cleanId, source, nextText, false);
  }

  function addProposal(actionObj, origin = 'jarvis_live') {
    if (!actionObj || !actionObj.tool) return;
    proposals.unshift({
      id: `prop-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      action: actionObj,
      origin,
      status: 'pending_approval',
      summary: ''
    });
    if (proposals.length > 5) proposals.pop();
    updateProposalsDom();
  }

  async function acquireWakeLock() {
    try {
      if (typeof navigator !== 'undefined' && navigator.wakeLock?.request && active && document.visibilityState === 'visible') {
        wakeLock = await navigator.wakeLock.request('screen');
        wakeLock.addEventListener?.('release', () => {
          wakeLock = null;
        });
      }
    } catch (_) {}
  }

  async function releaseWakeLock() {
    try {
      if (wakeLock) {
        await wakeLock.release();
        wakeLock = null;
      }
    } catch (_) {}
  }

  function handleVisibilityChange() {
    if (document.visibilityState === 'visible' && active && !wakeLock && !destroyed) {
      acquireWakeLock();
    }
  }

  function startAudioVisualizer(stream) {
    stopAudioVisualizer();
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC || !stream) return;
      audioCtx = new AC();
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 128;
      const source = audioCtx.createMediaStreamSource(stream);
      source.connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);
      const loop = () => {
        if (destroyed || !active) return;
        analyser.getByteFrequencyData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i++) sum += data[i];
        const norm = Math.min(1, sum / (data.length * 110));
        const orb = container.querySelector('.jl-orb');
        if (orb) orb.style.setProperty('--orb-level', norm.toFixed(3));
        rafId = requestAnimationFrame(loop);
      };
      rafId = requestAnimationFrame(loop);
    } catch (_) {}
  }

  function stopAudioVisualizer() {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    const orb = container.querySelector('.jl-orb');
    if (orb) orb.style.setProperty('--orb-level', '0');
    if (audioCtx) {
      try {
        audioCtx.close();
      } catch (_) {}
      audioCtx = null;
    }
  }

  function clearDemoTimers() {
    for (const id of demoTimers) clearTimeout(id);
    demoTimers = [];
  }

  function stopLocalTracks() {
    if (mediaStream) {
      for (const track of mediaStream.getTracks()) {
        try {
          track.stop();
        } catch (_) {}
      }
      mediaStream = null;
    }
  }

  async function revokeServerToken(currentData) {
    if (!currentData || isDemo || revoking) return;
    if (!currentData.interactionId || !currentData.authToken) return;
    revoking = true;
    try {
      await callJarvisEndpoint('/api/jarvis/revoke', {
        interactionId: currentData.interactionId,
        authToken: currentData.authToken,
        sessionSig: currentData.sessionSig || ''
      });
    } catch (_) {
      // Best-effort revocation; server TTL bounds exposure.
    } finally {
      revoking = false;
    }
  }

  async function endSession({ nextState = 'idle', msg = '' } = {}) {
    active = false;
    muted = false;
    reconnectAttempts = 0;
    clearDemoTimers();
    stopAudioVisualizer();
    await releaseWakeLock();

    const prevSession = session;
    const prevTransport = transport;
    const prevData = sessionData;
    session = null;
    transport = null;
    sessionData = null;

    if (prevSession) {
      try {
        await prevSession.complete?.();
      } catch (_) {}
      try {
        prevSession.detach?.();
      } catch (_) {}
    }
    if (prevTransport) {
      try {
        prevTransport.close?.();
      } catch (_) {}
    }
    stopLocalTracks();
    if (audioEl) {
      try {
        audioEl.srcObject = null;
      } catch (_) {}
    }
    if (prevData) {
      await revokeServerToken(prevData);
    }
    if (!destroyed) {
      setState(nextState, msg);
    }
  }

  async function handleToolCallEvent(ev) {
    const callId = ev.call_id || '';
    const name = ev.name || '';
    const args = ev.arguments && typeof ev.arguments === 'object' ? ev.arguments : {};
    if (!session) return;

    try {
      const res = await callJarvisEndpoint('/api/jarvis/tool-call', {
        callId,
        name,
        arguments: args
      });
      const result = res?.data?.result || {};
      if (result?.status === 'pending_approval' && result?.action) {
        addProposal(result.action);
        playTap();
      }
      await session?.send?.({
        event_type: 'function_result',
        call_id: callId,
        name,
        is_error: false,
        result
      });
    } catch (err) {
      try {
        await session?.send?.({
          event_type: 'function_result',
          call_id: callId,
          name,
          is_error: true,
          result: { error: err?.message || 'Error al ejecutar herramienta.' }
        });
      } catch (_) {}
    }
  }

  async function consumeSessionEvents(conn) {
    try {
      for await (const event of conn.receive()) {
        if (destroyed || session !== conn) return;
        const type = event?.event_type || '';

        if (type === 'interaction.requires_reconnection') {
          if (reconnectAttempts >= MAX_RECONNECT_ATTEMPTS || !sessionData) {
            await endSession({
              nextState: 'error',
              msg: 'Se interrumpió la sesión de voz. Tocá Iniciar para retomar.'
            });
            return;
          }
          reconnectAttempts += 1;
          setState('reconnecting', `Reconectando (${reconnectAttempts}/${MAX_RECONNECT_ATTEMPTS})...`);
          try {
            conn.detach?.();
          } catch (_) {}
          session = null;
          await new Promise((r) => setTimeout(r, 800 * reconnectAttempts));
          if (destroyed || !active || !sessionData) return;
          try {
            await connectWebRtcAttempt();
            return;
          } catch (_) {
            await endSession({
              nextState: 'error',
              msg: 'No se pudo reconectar la sesión de voz.'
            });
            return;
          }
        }

        if (type === 'interaction.status_update') {
          const st = String(event?.status || '').toLowerCase();
          if (st === 'in_progress' || st === 'requires_action') {
            setState('thinking', statusMessage);
          } else if (st === 'idle') {
            setState(muted ? 'muted' : 'listening', '');
          } else if (st === 'failed' || st === 'cancelled') {
            await endSession({ nextState: 'error', msg: 'La sesión finalizó por un error del servicio.' });
            return;
          }
        } else if (type === 'output.transcript.start' || type === 'output.transcript.final') {
          upsertTranscript(event.transcript_id, event.source, event.text, event.transcription_type !== 'interim');
          if (event.source === 'model') setState('speaking', '');
        } else if (type === 'output.transcript.delta') {
          appendTranscriptDelta(event.transcript_id, event.source, event.text);
          if (event.source === 'model') setState('speaking', '');
        } else if (type === 'output.transcript.stop') {
          upsertTranscript(event.transcript_id, event.source, event.text, true);
        } else if (type === 'output.interrupted') {
          setState(muted ? 'muted' : 'listening', 'Turno interrumpido');
        } else if (type === 'function_call') {
          setState('thinking', `Consultando ${event.name || 'herramienta'}...`);
          await handleToolCallEvent(event);
        } else if (type === 'error') {
          const msg = event?.error?.code === 'quota_exceeded'
            ? 'Se alcanzó la cuota gratuita de Gemini Live por hoy.'
            : 'Ocurrió un error en la sesión de voz.';
          setState('error', msg);
        } else if (type === 'interaction.completed') {
          await endSession({ nextState: 'idle', msg: 'Sesión finalizada.' });
          return;
        }
      }
    } catch (_) {
      if (!destroyed && active) {
        await endSession({ nextState: 'error', msg: 'Conexión de voz cerrada.' });
      }
    }
  }

  async function connectWebRtcAttempt() {
    if (!sessionData || !mediaStream) return;
    if (!audioEl) {
      audioEl = container.querySelector('#jl-remote-audio');
    }
    const clientAi = new GoogleGenAI({ apiKey: sessionData.authToken, apiVersion: 'v1beta' });
    transport = new InteractionWebRTCTransport({ mediaStream, audioElement: audioEl });
    const conn = await clientAi.interactions.connect(
      sessionData.interactionId,
      { transport, api_version: 'v1beta' },
      { timeout_ms: 30_000 }
    );
    session = conn;
    reconnectAttempts = 0;
    setState(muted ? 'muted' : 'listening', `Voz ${sessionData.voice || expectedVoice} · 0_PII`);
    consumeSessionEvents(conn);
  }

  async function startDemoSession() {
    active = true;
    setState('connecting', 'Iniciando simulación local (0 llamadas a Gemini)...');
    const res = await callJarvisEndpoint('/api/jarvis/session', {});
    sessionData = res?.data || { voice: expectedVoice, privacy: '0_PII', simulated: true };
    playSuccess();
    setState('listening', `Demo local · Voz ${sessionData.voice || expectedVoice} · 0_PII`);
    demoTimers.push(
      setTimeout(() => {
        if (!active || destroyed) return;
        setState('speaking', 'Simulación local');
        upsertTranscript(
          'demo-u1',
          'user',
          usted ? '¿Cómo está el resumen de hoy?' : '¿Cómo está el resumen del Dojang hoy?',
          true
        );
      }, 650)
    );
    demoTimers.push(
      setTimeout(() => {
        if (!active || destroyed) return;
        const reply = usted
          ? `Resumen 0_PII listo: ${sessionData?.brief?.redChs?.networkActivos ?? 38} alumnos activos en la red y 0 datos personales expuestos. Puedo preparar acciones para su confirmación.`
          : `Resumen 0_PII listo: ${sessionData?.brief?.totals?.activeStudentsCount ?? 38} alumnos activos, sin datos personales enviados. Podés probar escribir abajo para interrumpir (barge-in).`;
        upsertTranscript('demo-m1', 'model', reply, true);
        setState('listening', `Demo local · Voz ${sessionData.voice || expectedVoice}`);
      }, 1500)
    );
  }

  async function startLiveSession() {
    if (active) return;
    playTap();

    if (isDemo) {
      await startDemoSession();
      return;
    }

    if (!isRedChs) {
      setState(
        'standby',
        'Jarvis Live requiere conexión a Red CHS (Workers). En Arezzo seguís con el Chat IA habitual.'
      );
      return;
    }

    if (isOfflineEffective()) {
      playError();
      setState('error', 'Jarvis Live requiere conexión a internet.');
      return;
    }

    active = true;
    setState('connecting', 'Solicitando sesión 0_PII...');

    try {
      const res = await callJarvisEndpoint('/api/jarvis/session', {});
      sessionData = res?.data || null;
      if (!sessionData?.interactionId || !sessionData?.authToken) {
        throw new Error('Respuesta incompleta del servidor de voz.');
      }
    } catch (err) {
      active = false;
      const code = err?.errorCode || '';
      if (code === 'JARVIS_LIVE_DISABLED' || code === 'GEMINI_KEY_MISSING') {
        setState(
          'standby',
          err?.message || 'Jarvis Live está en espera de activación. El Chat IA €0 sigue activo.'
        );
      } else {
        playError();
        setState('error', err?.message || 'No se pudo iniciar Jarvis Live.');
      }
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      await endSession({ nextState: 'error', msg: 'Este navegador no permite audio WebRTC.' });
      return;
    }

    try {
      mediaStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true
        }
      });
    } catch (_) {
      await endSession({
        nextState: 'error',
        msg: 'Permiso de micrófono denegado. Habilitalo en el navegador para usar voz.'
      });
      return;
    }

    startAudioVisualizer(mediaStream);
    await acquireWakeLock();

    try {
      await connectWebRtcAttempt();
      playSuccess();
    } catch (err) {
      playError();
      await endSession({
        nextState: 'error',
        msg: err?.message || 'No se pudo abrir el canal WebRTC con Gemini Live.'
      });
    }
  }

  async function sendBargeInText(rawText) {
    const text = String(rawText || '').trim();
    if (!text) return;
    playTap();

    if (isDemo) {
      if (!active) await startDemoSession();
      upsertTranscript(`demo-u-${Date.now()}`, 'user', text, true);
      setState('thinking', 'Procesando interrupción (mode: immediate)...');
      const toolCall = /stock|dobok/i.test(text)
        ? { tool: 'UPSERT_STOCK_ITEM', summary: text, args: { articulo: 'Dobok ITFU', deltaDisponible: 1 } }
        : /aviso|superior/i.test(text)
          ? { tool: 'CREATE_SUPERIOR_NOTICE', summary: text, args: { category: 'Novedad', title: 'Novedad operativa', message: text } }
          : { tool: 'ADD_TASK', summary: text, args: { taskText: text } };
      try {
        const res = await callJarvisEndpoint('/api/jarvis/tool-call', {
          callId: `demo-${Date.now()}`,
          name: 'proponer_accion_app',
          arguments: toolCall
        });
        const result = res?.data?.result;
        if (result?.status === 'pending_approval' && result?.action) {
          addProposal(result.action);
        }
        upsertTranscript(
          `demo-m-${Date.now()}`,
          'model',
          'Listo, preparé la tarjeta de confirmación arriba. Nada se guarda hasta que confirmes.',
          true
        );
      } catch (err) {
        upsertTranscript(`demo-m-${Date.now()}`, 'model', err?.message || 'Simulación completada.', true);
      }
      setState('listening', `Demo local · Voz ${expectedVoice}`);
      return;
    }

    if (!session) {
      ctx.toast('Iniciá Jarvis Live primero para enviar un mensaje.', 'warn');
      return;
    }

    try {
      upsertTranscript(`u-${Date.now()}`, 'user', text, true);
      await session.send({
        event_type: 'input',
        content: [{ type: 'text', text }],
        mode: 'immediate'
      });
      setState('thinking', 'Interrumpiendo turno...');
    } catch (_) {
      playError();
      ctx.toast('No se pudo enviar el texto al canal de voz.', 'err');
    }
  }

  async function executeProposal(idx, btnEl) {
    const prop = proposals[idx];
    if (!prop || prop.status !== 'pending_approval') return;
    playTap();
    if (btnEl) {
      btnEl.disabled = true;
      btnEl.textContent = 'Guardando...';
    }
    try {
      const res = await callApi('PWA_AI_EXECUTE', { actions: [prop.action] });
      const summary = res?.data?.message || 'Acción confirmada y guardada.';
      prop.status = 'executed';
      prop.summary = summary;
      if (['UPSERT_STUDENT', 'RECORD_STUDENT_FEE'].includes(prop.action.tool)) setModuleCache('students', null);
      if (['UPDATE_CAJA', 'RECORD_STUDENT_FEE'].includes(prop.action.tool)) setModuleCache('caja', null);
      if (['UPSERT_STOCK_ITEM', 'CREATE_MATERIAL_ORDER'].includes(prop.action.tool)) setModuleCache('stock', null);
      if (['ADD_EXAM_CANDIDATE'].includes(prop.action.tool)) setModuleCache('examen', null);
      setModuleCache('hoy', null);
      playSuccess();
      ctx.toast('Acción confirmada y guardada.', 'ok');
      onActionExecuted?.(prop.action, summary);
      updateProposalsDom();
    } catch (err) {
      playError();
      if (btnEl) {
        btnEl.disabled = false;
        btnEl.textContent = 'Confirmar y guardar';
      }
      ctx.toast(err?.message || 'No se pudo ejecutar la acción.', 'err');
    }
  }

  function updateDynamicDom() {
    const orb = container.querySelector('.jl-orb');
    if (orb) orb.dataset.state = state;
    const stateTxt = container.querySelector('#jl-state-label');
    if (stateTxt) stateTxt.textContent = STATE_LABELS[state] || state;
    const msgEl = container.querySelector('#jl-status-msg');
    if (msgEl) {
      msgEl.textContent = statusMessage;
      msgEl.classList.toggle('hidden', !statusMessage);
    }
    const callBtn = container.querySelector('#jl-call-btn');
    if (callBtn) {
      const idleLabel = autoFocus ? '🎙️ Empezar a hablar' : (isDemo ? 'Probar voz (Demo)' : 'Iniciar Jarvis Live');
      const focusCls = !active && autoFocus ? ' jl-call-autofocus' : '';
      callBtn.className = `btn ${active ? 'btn-danger' : 'btn-primary'} btn-lg jl-call-btn${focusCls}`;
      callBtn.textContent = active ? 'Colgar' : idleLabel;
      callBtn.disabled = state === 'connecting';
    }
    const muteBtn = container.querySelector('#jl-mute-btn');
    if (muteBtn) {
      muteBtn.disabled = !active || isDemo;
      muteBtn.className = `btn ${muted ? 'btn-danger' : 'btn-outline'} btn-sm`;
      muteBtn.textContent = muted ? 'Activar mic' : 'Silenciar';
      muteBtn.setAttribute('aria-pressed', muted ? 'true' : 'false');
    }
    const standbyEl = container.querySelector('#jl-standby-box');
    if (standbyEl) standbyEl.classList.toggle('hidden', state !== 'standby');
  }

  function updateTranscriptDom() {
    const listEl = container.querySelector('#jl-transcript');
    if (!listEl) return;
    if (!transcripts.length) {
      listEl.innerHTML = `<div class="hint" style="text-align:center;margin:10px 0;">${
        usted
          ? 'Toque Iniciar para conversar por voz. No se envían nombres ni datos privados.'
          : 'Tocá Iniciar para conversar por voz. Solo viajan totales agregados (0_PII).'
      }</div>`;
      return;
    }
    listEl.innerHTML = transcripts
      .map(
        (t) => `
          <div class="jl-line ${t.source === 'user' ? 'is-user' : 'is-model'}">
            <span class="jl-who">${t.source === 'user' ? 'Vos' : 'Jarvis'}</span>
            <span class="jl-txt">${esc(t.text)}</span>
          </div>
        `
      )
      .join('');
    listEl.scrollTop = listEl.scrollHeight;
  }

  function updateProposalsDom() {
    const box = container.querySelector('#jl-proposals');
    if (!box) return;
    if (!proposals.length) {
      box.innerHTML = '';
      box.classList.add('hidden');
      return;
    }
    box.classList.remove('hidden');
    box.innerHTML = proposals
      .map((p, idx) => `
        <div class="ai-action-card jl-proposal-card">
          <div class="ai-action-title">Confirmación requerida</div>
          <div style="font-size:0.84rem;margin-bottom:8px;">${esc(formatToolLabel(p.action))}</div>
          ${
            p.status === 'executed'
              ? `<span class="badge badge-green">Guardado: ${esc(p.summary)}</span>`
              : p.status === 'discarded'
                ? `<span class="badge">Descartado</span>`
                : `<div class="ai-action-btns">
                     <button type="button" class="btn btn-primary btn-sm" data-jl-confirm="${idx}" style="flex:1;">Confirmar y guardar</button>
                     <button type="button" class="btn btn-outline btn-sm" data-jl-discard="${idx}">Descartar</button>
                   </div>`
          }
        </div>
      `)
      .join('');
    box.querySelectorAll('[data-jl-confirm]').forEach((b) => {
      b.addEventListener('click', () => executeProposal(Number(b.getAttribute('data-jl-confirm')), b));
    });
    box.querySelectorAll('[data-jl-discard]').forEach((b) => {
      b.addEventListener('click', () => {
        playTap();
        const idx = Number(b.getAttribute('data-jl-discard'));
        if (proposals[idx]) {
          proposals[idx].status = 'discarded';
          updateProposalsDom();
        }
      });
    });
  }

  function renderInitial() {
    container.innerHTML = `
      <div class="jl-wrap">
        <div class="jl-stage card">
          <div class="jl-meta-row">
            <span class="badge ${isDemo ? 'badge-blue' : 'badge-green'}">${isDemo ? 'Demo local' : '0_PII · Solo voz'}</span>
            <span class="hint" style="margin:0;font-variant-numeric:tabular-nums;">Voz: ${esc(expectedVoice)}</span>
          </div>

          <div class="jl-orb-wrap">
            <div class="jl-orb" data-state="${esc(state)}" aria-hidden="true">
              <div class="jl-orb-core"></div>
            </div>
            <div id="jl-state-label" class="jl-state-label">${esc(STATE_LABELS[state])}</div>
            <p id="jl-status-msg" class="jl-status-msg hidden"></p>
          </div>

          <div id="jl-standby-box" class="alert-box alert-amber hidden" style="margin:0;">
            <div>Jarvis Live se activa al configurar <code>GEMINI_API_KEY</code> y habilitar la bandera del servidor. Mientras tanto, el Chat IA sigue disponible.</div>
            <div style="display:flex;gap:8px;margin-top:8px;flex-wrap:wrap;">
              <button type="button" id="jl-go-chat-btn" class="btn btn-primary btn-sm">Volver al Chat IA</button>
              <button type="button" id="jl-go-demo-btn" class="btn btn-outline btn-sm">Probar Demo</button>
            </div>
          </div>

          <div class="jl-controls">
            <button type="button" id="jl-call-btn" class="btn btn-primary btn-lg jl-call-btn${autoFocus ? ' jl-call-autofocus' : ''}">
              ${autoFocus ? '🎙️ Empezar a hablar' : (isDemo ? 'Probar voz (Demo)' : 'Iniciar Jarvis Live')}
            </button>
            <button type="button" id="jl-mute-btn" class="btn btn-outline btn-sm" disabled aria-pressed="false">Silenciar</button>
          </div>

          <audio id="jl-remote-audio" autoplay playsinline class="sr-only"></audio>
        </div>

        <div id="jl-proposals" class="jl-proposals hidden"></div>

        <div id="jl-transcript" class="jl-transcript card"></div>

        <form id="jl-barge-form" class="chat-composer">
          <input id="jl-barge-input" type="text" placeholder="Interrumpir o pedir acción por texto..." autocomplete="off">
          <button type="submit" class="btn btn-primary btn-sm">Interrumpir</button>
        </form>
      </div>
    `;

    audioEl = container.querySelector('#jl-remote-audio');

    container.querySelector('#jl-call-btn')?.addEventListener('click', () => {
      if (active) endSession({ nextState: 'idle', msg: 'Llamada finalizada.' });
      else startLiveSession();
    });

    container.querySelector('#jl-mute-btn')?.addEventListener('click', () => {
      if (!transport || !active) return;
      playTap();
      muted = !muted;
      transport.setAudioEnabled(!muted);
      setState(muted ? 'muted' : 'listening', muted ? 'Micrófono en silencio' : '');
    });

    container.querySelector('#jl-go-chat-btn')?.addEventListener('click', () => {
      playTap();
      onBackToChat?.();
    });

    container.querySelector('#jl-go-demo-btn')?.addEventListener('click', () => {
      playTap();
      ctx.switchToDemoMode?.();
    });

    container.querySelector('#jl-barge-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const input = container.querySelector('#jl-barge-input');
      const txt = String(input?.value || '').trim();
      if (!txt) return;
      if (input) input.value = '';
      await sendBargeInText(txt);
    });

    updateDynamicDom();
    updateTranscriptDom();
    updateProposalsDom();
    if (autoFocus && !active) {
      requestAnimationFrame(() => {
        if (!destroyed) container.querySelector('#jl-call-btn')?.focus({ preventScroll: true });
      });
    }
  }

  document.addEventListener('visibilitychange', handleVisibilityChange);
  renderInitial();

  return {
    destroy: () => {
      destroyed = true;
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      endSession({ nextState: 'idle', msg: '' });
    }
  };
}
