import { callApi, callRedAdminApi, isOfflineEffective } from './api.js';
import { isIt, tr } from './i18n.js';
import { compressImageFile, parseSpokenStudentsLocal } from './photoImport.js';
import { getCurrencySymbol, getProfile, isCloudflareBackendUrl, isFeatureEnabled, isUsted } from './profile.js';
import { playError, playSuccess, playTap } from './sound.js';
import { getConfig, getRedAdminSession, setRedAdminSession } from './storage.js';

export const DEFAULT_RED_API_URL = 'https://chs-red-api.chs-red-api.workers.dev';
let gasBotVisionUnsupported = false;

function esc(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function normStr(v) {
  return String(v || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function hasValidRedAiSession() {
  const rs = getRedAdminSession();
  return Boolean(rs && rs.token && rs.apiUrl && new Date(rs.expiresAt || 0).getTime() > Date.now());
}

export function matchStudentByName(rawName, studentsList) {
  const q = normStr(rawName);
  if (!q || !Array.isArray(studentsList) || !studentsList.length) return null;
  const qTokens = q.split(' ').filter(Boolean).sort().join(' ');

  for (const s of studentsList) {
    const label = normStr(s.cognomeNome || s.alumno || s.name || '');
    if (!label) continue;
    if (label === q) return s;
    const lTokens = label.split(' ').filter(Boolean).sort().join(' ');
    if (lTokens && lTokens === qTokens) return s;
  }

  for (const s of studentsList) {
    const label = normStr(s.cognomeNome || s.alumno || s.name || '');
    if (!label) continue;
    if (label.includes(q) || q.includes(label)) return s;
  }

  const qParts = q.split(' ').filter((p) => p.length >= 3);
  if (qParts.length) {
    for (const s of studentsList) {
      const label = normStr(s.cognomeNome || s.alumno || s.name || '');
      if (qParts.every((p) => label.includes(p))) return s;
    }
  }
  return null;
}

export function parseSpokenCajaLocal(text, { accounts = ['Efectivo', 'Banco Personal', 'Cuenta ASD'] } = {}) {
  const raw = String(text || '').trim();
  const low = normStr(raw);
  const numMatch = raw.match(/(\d+(?:[.,]\d{1,2})?)/);
  const amount = numMatch ? Math.abs(Number(numMatch[1].replace(',', '.'))) : 0;

  let kind = 'gasto';
  if (/\b(cuota|abono|quota|abbonamento|mensual)\b/.test(low)) kind = 'cuota';
  else if (/\b(ingreso|entrata|venta|vendita|cobro|incasso)\b/.test(low)) kind = 'ingreso';

  let account = accounts[0] || 'Efectivo';
  if (/\b(banco|transf|bonifico|mp|mercado|tarjeta|bizum)\b/.test(low)) {
    account = accounts.find((a) => /banco|transf|mp|bizum/i.test(a)) || account;
  } else if (/\b(asd|cuenta asd|conto asd)\b/.test(low)) {
    account = accounts.find((a) => /asd/i.test(a)) || account;
  } else if (/\b(efectivo|contanti|cash)\b/.test(low)) {
    account = accounts.find((a) => /efect|cont/i.test(a)) || account;
  }

  let studentName = '';
  if (kind === 'cuota') {
    const m = raw.match(/(?:de|di|para|per|alumno|allievo)\s+([A-Za-zÁÉÍÓÚÑáéíóúñ\s]{3,40}?)(?=\s+\d|\s+en\s|\s+por\s|$)/i);
    if (m) studentName = m[1].trim();
  }

  const concept = raw
    .replace(/\b(registrar|cargar|anotar|gasto|ingreso|cuota|abono|en|por|de|pesos|euros|ars|eur)\b/gi, ' ')
    .replace(/\d+(?:[.,]\d{1,2})?/g, ' ')
    .replace(/\s+/g, ' ')
    .trim() || (kind === 'cuota' ? 'Cuota mensual' : kind === 'ingreso' ? 'Ingreso Caja' : 'Gasto Caja');

  const items = amount > 0
    ? [{ kind, amount, account, metodo: account, concept, studentId: '', studentName, notes: '', dudosos: [] }]
    : [];

  return {
    intent: items.length ? (kind === 'cuota' ? 'caja_fee' : kind === 'ingreso' ? 'caja_income' : 'caja_expense') : 'unknown',
    docType: 'voice',
    reply: items.length ? `Interpreté ${kind} por ${amount} (${account}).` : 'No detecté el importe en el texto.',
    rows: [],
    items,
    actions: [],
    advertencias: ['Interpretación local rápida: revisá antes de guardar.'],
    engine: 'local'
  };
}

export function parseSpokenStockLocal(text, { categories = ['Dobok', 'Indumentaria', 'Protecciones', 'Cinturones', 'Accesorios', 'Libretas'] } = {}) {
  const chunks = String(text || '')
    .split(/[\n;]+|\s+\by\b\s+|\s+\be\b\s+/i)
    .map((s) => s.trim())
    .filter((s) => s.length >= 2);

  const items = [];
  for (const chunk of chunks) {
    const low = normStr(chunk);
    const isIncoming = /\b(camino|arrivo|pedido|ordinat|encarg)\b/.test(low);
    const qtyMatch = chunk.match(/^\s*(\d+)\s+(?:x\s+)?(.+)$/i) || chunk.match(/\b(\d+)\s*(?:u|unid|unidades|pz|pezzi)\b/i);
    const qty = qtyMatch ? Math.max(1, Math.round(Number(qtyMatch[1]))) : 1;
    const priceMatch = chunk.match(/(?:\$|€|eur|ars|precio|prezzo)\s*(\d+(?:[.,]\d{1,2})?)/i);
    const precio = priceMatch ? Math.abs(Number(priceMatch[1].replace(',', '.'))) : 0;

    let cleanArt = chunk
      .replace(/^\s*\d+\s+(?:x\s+)?/i, '')
      .replace(/\b(\d+)\s*(?:u|unid|unidades|pz|pezzi)\b/gi, '')
      .replace(/(?:\$|€|eur|ars|precio|prezzo)\s*\d+(?:[.,]\d{1,2})?/gi, '')
      .replace(/\b(en camino|in arrivo|pedido|ordinati|sumar|cargar|agregar)\b/gi, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!cleanArt) cleanArt = chunk.trim();

    let categoria = categories[0] || 'Accesorios';
    if (/\bdobok\b/i.test(low)) categoria = categories.find((c) => /dobok/i.test(c)) || categoria;
    else if (/\bcintur/i.test(low)) categoria = categories.find((c) => /cintur/i.test(c)) || categoria;
    else if (/\bpunta|punte\b/i.test(low)) categoria = categories.find((c) => /punt/i.test(c)) || categoria;
    else if (/\bprotec|guant|casco|tibial\b/i.test(low)) categoria = categories.find((c) => /protec|abbigl|acces/i.test(c)) || categoria;
    else if (/\blibr|estamp|diplom\b/i.test(low)) categoria = categories.find((c) => /libr|acces/i.test(c)) || categoria;

    items.push({
      articulo: cleanArt,
      categoria,
      precio,
      disponible: isIncoming ? 0 : qty,
      inArrivo: isIncoming ? qty : 0,
      asignadoNota: '',
      dudosos: []
    });
  }

  return {
    intent: items.length ? 'stock_inventory' : 'unknown',
    docType: 'voice',
    reply: items.length ? `Interpreté ${items.length} artículo${items.length === 1 ? '' : 's'}.` : 'No detecté artículos.',
    rows: [],
    items,
    actions: [],
    advertencias: ['Interpretación local rápida: revisá antes de guardar.'],
    engine: 'local'
  };
}

export function parseSpokenOrderLocal(text, { defaultSede = '' } = {}) {
  const raw = String(text || '').trim();
  if (!raw) {
    return { intent: 'unknown', docType: 'voice', reply: 'Escribí o dictá el pedido.', rows: [], items: [], actions: [], advertencias: [], engine: 'local' };
  }
  const parts = raw.split(/\s*[:\-–]\s*/);
  const allievo = parts.length > 1 ? parts[0].trim() : '';
  const resumen = parts.length > 1 ? parts.slice(1).join(' - ').trim() : raw;
  const priceMatch = raw.match(/(?:\$|€|eur|ars)\s*(\d+(?:[.,]\d{1,2})?)/i);
  const quotaIndicativa = priceMatch ? Math.abs(Number(priceMatch[1].replace(',', '.'))) : 0;

  return {
    intent: 'stock_order',
    docType: 'voice',
    reply: 'Interpreté 1 pedido de material.',
    rows: [],
    items: [{ allievo, resumen, sede: defaultSede, telefono: '', quotaIndicativa, dudosos: allievo ? [] : ['allievo'] }],
    actions: [],
    advertencias: ['Interpretación local rápida: revisá antes de guardar.'],
    engine: 'local'
  };
}

function runLocalFallback(context, text, statelessMeta) {
  const sedes = statelessMeta?.sedes || [];
  const accounts = statelessMeta?.accounts || ['Efectivo', 'Banco Personal', 'Cuenta ASD'];
  const categories = statelessMeta?.categories || [];
  if (context === 'alumnos') {
    const out = parseSpokenStudentsLocal(text, { defaultSede: sedes[0] || '' });
    return { intent: out.rows.length ? 'students' : 'unknown', docType: 'voice', reply: `Interpreté ${out.rows.length} alumno(s).`, rows: out.rows, items: out.rows, actions: [], advertencias: out.advertencias, engine: 'local' };
  }
  if (context === 'caja') return parseSpokenCajaLocal(text, { accounts });
  if (context === 'stock_inventory') return parseSpokenStockLocal(text, { categories });
  if (context === 'stock_order') return parseSpokenOrderLocal(text, { defaultSede: sedes[0] || '' });
  return { intent: 'unknown', docType: 'voice', reply: 'No se pudo interpretar.', rows: [], items: [], actions: [], advertencias: [], engine: 'local' };
}

export function openQuickRedAiConnectModal(ctx, onConnected) {
  const html = `
    <form id="red-ai-connect-form" class="form-stack">
      <div class="alert-box alert-blue" style="margin:0;font-size:0.84rem;">
        ${tr(
          'Para leer fotos con IA desde Arezzo hoy, vinculá por única vez tu usuario de Red CHS (no se guardan datos de Arezzo en la nube).',
          'Per leggere le foto con l\'IA da Arezzo oggi, collega una sola volta il tuo utente Red CHS (nessun dato di Arezzo viene salvato nel cloud).'
        )}
      </div>
      <div class="field">
        <label for="red-ai-uid">${tr('Usuario ID (Red CHS)', 'ID Utente (Red CHS)')}</label>
        <input id="red-ai-uid" type="text" value="pablo" required autocomplete="username">
      </div>
      <div class="field">
        <label for="red-ai-pin">${tr('PIN de Red CHS', 'PIN Red CHS')}</label>
        <input id="red-ai-pin" type="password" inputmode="numeric" required placeholder="••••" autocomplete="current-password">
      </div>
      <button type="submit" class="btn btn-primary btn-lg">${tr('Conectar y analizar', 'Connetti e analizza')}</button>
    </form>
  `;
  ctx.openModal(tr('Conectar motor IA', 'Collega motore IA'), html, (modalEl) => {
    const formEl = modalEl.querySelector('#red-ai-connect-form');
    formEl?.addEventListener('submit', async (e) => {
      e.preventDefault();
      playTap();
      const userId = modalEl.querySelector('#red-ai-uid').value.trim().toLowerCase();
      const pin = modalEl.querySelector('#red-ai-pin').value.trim();
      const btn = formEl.querySelector('button[type="submit"]');
      if (btn) {
        btn.disabled = true;
        btn.textContent = tr('Conectando...', 'Connessione...');
      }
      try {
        const res = await callRedAdminApi('PWA_LOGIN', { userId, pin }, { apiUrl: DEFAULT_RED_API_URL });
        setRedAdminSession({
          apiUrl: DEFAULT_RED_API_URL,
          userId,
          token: res.data.token,
          expiresAt: res.data.expiresAt,
          profile: res.data.profile
        });
        playSuccess();
        if (btn) {
          btn.textContent = tr('Analizando con IA...', 'Analisi con IA...');
        }
        if (typeof onConnected === 'function') await onConnected();
        if (document.body.contains(formEl)) {
          ctx.closeModal();
        }
      } catch (err) {
        playError();
        if (document.body.contains(formEl) && btn) {
          btn.disabled = false;
          btn.textContent = tr('Conectar y analizar', 'Connetti e analizza');
        }
        ctx.toast(err?.message || tr('No se pudo conectar.', 'Connessione non riuscita.'), 'err');
      }
    });
  });
}

export async function callContextualAi({ context = 'auto', images = [], text = '', caption = '', statelessMeta = null } = {}) {
  const cfg = getConfig();
  const isDemo = cfg.mode === 'demo';
  const isCloudflare = isCloudflareBackendUrl();
  const hasImgs = Array.isArray(images) && images.length > 0;
  const cleanText = String(text || '').trim();

  if (isOfflineEffective() && !isDemo) {
    if (hasImgs) {
      throw new Error(tr('Analizar fotos con IA requiere conexión a internet.', 'L\'analisi delle foto con IA richiede connessione internet.'));
    }
    return { data: runLocalFallback(context, cleanText, statelessMeta) };
  }

  const bodyPayload = {
    context,
    images: hasImgs ? images.map((im) => ({ mimeType: im.mimeType, data: im.data })) : [],
    text: cleanText,
    caption: String(caption || '').trim()
  };

  if (isDemo || isCloudflare) {
    try {
      const res = await callApi('PWA_AI_ANALYZE_IMAGE', bodyPayload, { timeoutMs: 45000 });
      return { data: res?.data || {} };
    } catch (err) {
      if (!hasImgs && cleanText) {
        return { data: runLocalFallback(context, cleanText, statelessMeta) };
      }
      throw err;
    }
  }

  // Arezzo (gas_bot): intentar nativo primero; si no existe, usar Red CHS stateless
  if (!gasBotVisionUnsupported) {
    try {
      const res = await callApi('PWA_AI_ANALYZE_IMAGE', bodyPayload, { timeoutMs: 45000 });
      return { data: res?.data || {} };
    } catch (err) {
      const isUnsupported = err?.errorCode === 'UNKNOWN_ACTION' || /desconocida|unknown/i.test(String(err?.message || ''));
      if (!isUnsupported) {
        if (!hasImgs && cleanText) {
          return { data: runLocalFallback(context, cleanText, statelessMeta) };
        }
        throw err;
      }
      gasBotVisionUnsupported = true;
    }
  }

  if (!hasValidRedAiSession()) {
    return { needsRedConnect: true };
  }
  try {
    const redRes = await callRedAdminApi(
      'PWA_AI_ANALYZE_IMAGE',
      {
        ...bodyPayload,
        stateless: true,
        statelessContext: statelessMeta || {
          sedes: getProfile().sedes || [],
          accounts: getProfile().accounts || [],
          currency: getProfile().currency || 'EUR',
          currencySymbol: getCurrencySymbol(),
          locale: getProfile().locale || 'it-IT',
          formalAddress: getProfile().formalAddress || 'vos'
        }
      },
      { timeoutMs: 45000 }
    );
    return { data: redRes?.data || {} };
  } catch (redErr) {
    if (redErr?.errorCode === 'AUTH_EXPIRED') {
      return { needsRedConnect: true };
    }
    if (!hasImgs && cleanText) {
      return { data: runLocalFallback(context, cleanText, statelessMeta) };
    }
    throw redErr;
  }
}

export function openContextualAiCaptureModal(
  ctx,
  {
    title = 'Cargar con IA',
    subtitle = '',
    hint = 'Sacá una foto, elegí de galería o dictá por voz.',
    voicePlaceholder = 'Escribí o dictá por micrófono...',
    allowExcel = false,
    onPhotos,
    onVoiceText,
    onExcelFile,
    onPasteTable
  } = {}
) {
  const isAsd = isFeatureEnabled('asdCompliance');
  const usted = isUsted();
  let voiceLang = isIt() ? 'it-IT' : 'es-AR';
  let listening = false;
  let recognition = null;
  let busy = false;

  const html = `
    <div id="ctx-ai-modal" class="form-stack">
      ${subtitle ? `<p class="hint" style="margin:0;">${esc(subtitle)}</p>` : ''}
      <div class="alert-box alert-blue" style="margin:0;font-size:0.83rem;">${esc(hint)}</div>

      <div class="grid-2">
        <label class="btn btn-primary btn-lg btn-file-label">
          📸 ${tr('Sacar foto', 'Scatta foto')}
          <input id="ctx-ai-cam-in" type="file" accept="image/*" capture="environment">
        </label>
        <label class="btn btn-outline btn-lg btn-file-label">
          🖼️ ${tr('Galería (máx. 5)', 'Galleria (max 5)')}
          <input id="ctx-ai-gal-in" type="file" accept="image/*" multiple>
        </label>
      </div>

      <div class="field" style="margin-top:4px;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:4px;">
          <label for="ctx-ai-voice-txt" style="margin:0;">🎤 ${tr('Dictar o escribir', 'Detta o scrivi')}</label>
          ${isAsd ? `<button type="button" id="ctx-ai-lang-btn" class="btn btn-outline btn-sm" style="min-height:28px;padding:2px 8px;">${voiceLang === 'it-IT' ? 'IT' : 'ES'}</button>` : ''}
        </div>
        <div class="ai-capture-voice">
          <textarea id="ctx-ai-voice-txt" rows="2" placeholder="${esc(voicePlaceholder)}" style="flex:1;"></textarea>
          <button type="button" id="ctx-ai-mic-btn" class="btn btn-outline btn-sm mic-btn" aria-label="${tr('Dictar por voz', 'Dettatura vocale')}" aria-pressed="false">
            <svg class="topbar-svg" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="23"/><line x1="8" y1="23" x2="16" y2="23"/></svg>
          </button>
        </div>
        <button type="button" id="ctx-ai-voice-go" class="btn btn-outline btn-sm" style="margin-top:6px;width:100%;">✨ ${tr('Interpretar texto / dictado', 'Interpreta testo / dettatura')}</button>
      </div>

      ${
        allowExcel
          ? `<div class="grid-2" style="margin-top:2px;">
               <label class="btn btn-outline btn-sm btn-file-label">
                 📄 ${tr('Subir Excel / CSV', 'Carica Excel / CSV')}
                 <input id="ctx-ai-xls-in" type="file" accept=".xlsx,.csv,.tsv,.txt">
               </label>
               <button type="button" id="ctx-ai-paste-btn" class="btn btn-outline btn-sm">📋 ${tr('Pegar tabla', 'Incolla tabella')}</button>
             </div>`
          : ''
      }

      <div id="ctx-ai-status" class="alert-box alert-blue hidden" style="margin:0;"></div>
      <div id="ctx-ai-err" class="alert-box alert-red hidden" style="margin:0;"></div>
    </div>
  `;

  ctx.openModal(title, html, (modalEl) => {
    const camIn = modalEl.querySelector('#ctx-ai-cam-in');
    const galIn = modalEl.querySelector('#ctx-ai-gal-in');
    const xlsIn = modalEl.querySelector('#ctx-ai-xls-in');
    const voiceTxt = modalEl.querySelector('#ctx-ai-voice-txt');
    const micBtn = modalEl.querySelector('#ctx-ai-mic-btn');
    const langBtn = modalEl.querySelector('#ctx-ai-lang-btn');
    const statusEl = modalEl.querySelector('#ctx-ai-status');
    const errEl = modalEl.querySelector('#ctx-ai-err');

    const setBusy = (flag, msg = '') => {
      busy = flag;
      modalEl.querySelectorAll('button').forEach((b) => {
        b.disabled = flag;
      });
      modalEl.querySelectorAll('input[type="file"]').forEach((inp) => {
        inp.disabled = flag;
      });
      modalEl.querySelectorAll('.btn-file-label').forEach((lbl) => {
        lbl.classList.toggle('is-disabled', flag);
      });
      if (statusEl) {
        statusEl.textContent = msg;
        statusEl.classList.toggle('hidden', !flag || !msg);
      }
      if (flag && errEl) errEl.classList.add('hidden');
    };

    const showErr = (msg) => {
      if (errEl) {
        errEl.textContent = msg;
        errEl.classList.remove('hidden');
      }
    };

    const processPhotoFiles = async (fileList) => {
      const files = Array.from(fileList || []).slice(0, 5);
      if (!files.length || busy) return;
      playTap();
      setBusy(true, tr('Preparando imagen...', 'Preparazione immagine...'));
      try {
        const compressed = [];
        for (const f of files) {
          compressed.push(await compressImageFile(f));
        }
        setBusy(true, tr('Analizando con IA...', 'Analisi con IA...'));
        const caption = String(voiceTxt?.value || '').trim();
        if (typeof onPhotos === 'function') {
          const outcome = await onPhotos(compressed, caption);
          if (outcome?.error && document.body.contains(modalEl)) {
            showErr(outcome.error);
          }
        }
      } catch (err) {
        playError();
        if (document.body.contains(modalEl)) {
          showErr(err?.message || (usted ? 'No se pudo procesar la foto.' : 'No pude procesar la foto.'));
        }
      } finally {
        if (document.body.contains(modalEl)) {
          setBusy(false);
        }
      }
    };

    camIn?.addEventListener('change', (e) => {
      const files = Array.from(e.target.files || []);
      e.target.value = '';
      processPhotoFiles(files);
    });
    galIn?.addEventListener('change', (e) => {
      const files = Array.from(e.target.files || []);
      e.target.value = '';
      processPhotoFiles(files);
    });

    if (allowExcel) {
      xlsIn?.addEventListener('change', async (e) => {
        const f = e.target.files?.[0];
        e.target.value = '';
        if (f && typeof onExcelFile === 'function') {
          await onExcelFile(f);
        }
      });
      modalEl.querySelector('#ctx-ai-paste-btn')?.addEventListener('click', () => {
        playTap();
        if (typeof onPasteTable === 'function') onPasteTable();
      });
    }

    langBtn?.addEventListener('click', () => {
      playTap();
      voiceLang = voiceLang === 'es-AR' ? 'it-IT' : 'es-AR';
      langBtn.textContent = voiceLang === 'it-IT' ? 'IT' : 'ES';
    });

    micBtn?.addEventListener('click', () => {
      playTap();
      if (listening && recognition) {
        try { recognition.stop(); } catch (_) {}
        return;
      }
      const SpeechRec = typeof window !== 'undefined' && (window.SpeechRecognition || window.webkitSpeechRecognition);
      if (!SpeechRec) {
        ctx.toast(tr('Tu navegador no soporta dictado directo; usá el micrófono del teclado.', 'Il browser non supporta la dettatura; usa il microfono della tastiera.'), 'warn');
        return;
      }
      const baseText = (voiceTxt?.value || '').trim();
      try {
        recognition = new SpeechRec();
        recognition.lang = voiceLang;
        recognition.interimResults = true;
        recognition.continuous = false;
        recognition.onstart = () => {
          listening = true;
          micBtn.className = 'btn btn-danger is-listening btn-sm mic-btn';
          micBtn.setAttribute('aria-pressed', 'true');
        };
        recognition.onresult = (ev) => {
          let spoken = '';
          for (let i = 0; i < ev.results.length; i++) spoken += ev.results[i][0]?.transcript || '';
          if (voiceTxt) voiceTxt.value = baseText ? `${baseText} ${spoken.trim()}`.trim() : spoken.trim();
        };
        recognition.onerror = () => {
          listening = false;
          micBtn.className = 'btn btn-outline btn-sm mic-btn';
          micBtn.setAttribute('aria-pressed', 'false');
        };
        recognition.onend = () => {
          listening = false;
          micBtn.className = 'btn btn-outline btn-sm mic-btn';
          micBtn.setAttribute('aria-pressed', 'false');
        };
        recognition.start();
      } catch (_) {
        listening = false;
      }
    });

    modalEl.querySelector('#ctx-ai-voice-go')?.addEventListener('click', async () => {
      if (busy) return;
      const txt = String(voiceTxt?.value || '').trim();
      if (!txt) {
        playError();
        showErr(tr('Escribí o dictá algo primero.', 'Scrivi o detta qualcosa prima.'));
        return;
      }
      playTap();
      setBusy(true, tr('Interpretando con IA...', 'Analisi con IA...'));
      try {
        if (typeof onVoiceText === 'function') {
          const outcome = await onVoiceText(txt);
          if (outcome?.error && document.body.contains(modalEl)) {
            showErr(outcome.error);
          }
        }
      } catch (err) {
        playError();
        if (document.body.contains(modalEl)) {
          showErr(err?.message || tr('No se pudo interpretar.', 'Impossibile interpretare.'));
        }
      } finally {
        if (document.body.contains(modalEl)) {
          setBusy(false);
        }
      }
    });
  });
}
