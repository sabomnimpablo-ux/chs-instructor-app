import { callApi } from './api.js';
import { getConfig, getModuleCache, setModuleCache } from './storage.js';
import { playSuccess, playTap } from './sound.js';

function esc(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function normalizePhoneDigits(raw) {
  return String(raw || '').replace(/\D+/g, '');
}

export function waHref(phone, text = '') {
  const digits = normalizePhoneDigits(phone);
  if (!digits) return '';
  const q = text ? `?text=${encodeURIComponent(text)}` : '';
  return `https://wa.me/${digits}${q}`;
}

export function buildPublicWebAppUrl(page, params = {}) {
  const raw = String(getConfig().apiUrl || '').trim();
  if (!raw) return '';
  const base = raw.split('?')[0].split('#')[0].trim();
  if (!base) return '';
  const qp = new URLSearchParams();
  if (page) qp.set('page', page);
  for (const [k, v] of Object.entries(params || {})) {
    const clean = String(v ?? '').trim();
    if (clean) qp.set(k, clean);
  }
  return `${base}?${qp.toString()}`;
}

export function firstName(fullName) {
  const clean = String(fullName || '').trim();
  if (!clean) return 'ciao';
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return parts[parts.length - 1];
  return parts[0];
}

export function resolveFirstName(studentOrName) {
  if (studentOrName && typeof studentOrName === 'object') {
    const breve = String(studentOrName.nomeBreve || '').trim();
    if (breve) return breve;
    const raw = studentOrName.nome || studentOrName.alumno || studentOrName.cognomeNome || studentOrName.name || '';
    return firstName(raw);
  }
  return firstName(studentOrName);
}

export function buildChsMessage(templateKey, opts = {}) {
  const first = resolveFirstName(opts.student || opts.nome || opts.name || '');
  const full = String(
    opts.nome ||
      opts.student?.cognomeNome ||
      opts.student?.alumno ||
      opts.student?.nome ||
      opts.name ||
      first
  ).trim();
  const sede = String(opts.sede || opts.student?.sede || '').trim();
  const turno = String(opts.turno || '').trim();
  const periodo = String(opts.periodo || opts.student?.cuotaProximoCobro || '').trim();

  if (templateKey === 'faltas') {
    return `Ciao ${first}! Tutto bene? Non ti abbiamo visto nelle ultime lezioni al Dojang CHUL HAK SAN. Spero sia tutto ok! Ci vediamo a lezione, ti aspetto in palestra. Un abbraccio grande! 🥋`;
  }
  if (templateKey === 'cuota') {
    return `Ciao ${first}! Un piccolo promemoria per l'abbonamento${periodo ? ` (${periodo})` : ''} al Dojang CHUL HAK SAN. Quando vuoi ne parliamo in palestra, senza fretta. Ci vediamo a lezione, ti aspetto in palestra. Un abbraccio grande!`;
  }
  if (templateKey === 'certificado') {
    return `Ciao ${first}! Ti ricordo appena riesci di portarci o inviarci il certificato medico aggiornato per tenere tutto in ordine al Dojang CHUL HAK SAN. Grazie mille! Ci vediamo a lezione, ti aspetto in palestra. Un abbraccio grande!`;
  }
  if (templateKey === 'prueba') {
    return `Ciao! Sono Pablo di Taekwon-Do ITFU CHUL HAK SAN. Ti scrivo per confermare l'incontro conoscitivo di ${full || first}${sede ? ` (${sede}${turno ? ` · ${turno}` : ''})` : ''}. Ti aspetto in palestra! 🥋`;
  }
  if (templateKey === 'cumpleanos') {
    const cardUrl = buildPublicWebAppUrl('birthday', { name: first, sede });
    return `Buon compleanno ${first}! 🎉 Tanti auguri da parte mia e di tutto il Dojang CHUL HAK SAN!${cardUrl ? `\n🔗 ${cardUrl}` : ''}\nCi vediamo a lezione, ti aspetto in palestra. Un abbraccio grande!`;
  }
  if (templateKey === 'examen') {
    const cardUrl = buildPublicWebAppUrl('esame');
    return `Ciao ${first}! Ti mando la scheda informativa del prossimo esame del Dojang CHUL HAK SAN: è un'occasione per divertirci, imparare e crescere insieme.${cardUrl ? `\n🔗 ${cardUrl}` : ''}\nPer qualsiasi dubbio ne parliamo a lezione. Un abbraccio grande! 🥋`;
  }
  if (templateKey === 'inscripcion') {
    const formUrl = buildPublicWebAppUrl('iscrizione_form');
    return `Ciao ${first}! Ecco il link al modulo di iscrizione al Dojang CHUL HAK SAN:${formUrl ? `\n🔗 ${formUrl}` : ''}\nSe hai bisogno di una mano lo vediamo insieme in palestra. Un abbraccio grande!`;
  }
  return `Ciao ${first}! Ci vediamo a lezione, ti aspetto in palestra. Un abbraccio grande!`;
}

export async function resolveStudentPhone(studentId, fallbackName = '') {
  const cached = getModuleCache('students')?.data?.students || [];
  let found =
    (studentId && cached.find((s) => s.id === studentId)) ||
    (fallbackName &&
      cached.find((s) => String(s.cognomeNome || '').toLowerCase() === String(fallbackName).toLowerCase())) ||
    null;

  if (!found && (studentId || fallbackName)) {
    try {
      const res = await callApi('PWA_GET_STUDENTS', { includeInactive: false });
      const list = res?.data?.students || [];
      if (list.length) setModuleCache('students', res.data);
      found =
        (studentId && list.find((s) => s.id === studentId)) ||
        (fallbackName &&
          list.find((s) => String(s.cognomeNome || '').toLowerCase() === String(fallbackName).toLowerCase())) ||
        null;
    } catch (_) {}
  }

  if (found) {
    return {
      id: found.id,
      cognomeNome: found.cognomeNome,
      nomeBreve: found.nomeBreve,
      cellulare: found.cellulare || '',
      sede: found.sede || '',
      cuotaProximoCobro: found.cuotaProximoCobro || '',
      certOk: found.certOk
    };
  }

  return {
    id: studentId || '',
    cognomeNome: fallbackName || 'Allievo',
    nomeBreve: '',
    cellulare: '',
    sede: '',
    cuotaProximoCobro: '',
    certOk: true
  };
}

const TEMPLATE_OPTS = [
  { id: 'faltas', label: 'Faltas' },
  { id: 'cuota', label: 'Cuota' },
  { id: 'certificado', label: 'Certificado' },
  { id: 'examen', label: 'Examen' },
  { id: 'inscripcion', label: 'Inscripción' },
  { id: 'cumpleanos', label: 'Cumpleaños' }
];

export function openWhatsAppModal(ctx, target = {}, defaultTemplate = 'faltas') {
  const phone = normalizePhoneDigits(target.cellulare || target.telefono || '');
  const displayName = target.cognomeNome || target.alumno || target.nome || target.name || 'Allievo';
  let activeKey = TEMPLATE_OPTS.some((t) => t.id === defaultTemplate) ? defaultTemplate : 'faltas';

  const makeText = (key) =>
    buildChsMessage(key, {
      student: target,
      nome: displayName,
      sede: target.sede || '',
      periodo: target.periodo || target.cuotaProximoCobro || ''
    });

  const html = `
    <div class="form-stack">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
        <div>
          <strong>${esc(displayName)}</strong>
          <div class="hint">${phone ? `Tel: ${esc(phone)}` : 'Sin número cargado en ALUNNI_AREZZO'}</div>
        </div>
        ${target.sede ? `<span class="badge badge-gray">${esc(target.sede)}</span>` : ''}
      </div>

      <div class="chips-row" id="wa-tpl-chips" style="margin-bottom:0;">
        ${TEMPLATE_OPTS.map(
          (t) => `<button type="button" class="chip ${t.id === activeKey ? 'active' : ''}" data-wa-tpl="${esc(t.id)}">${esc(t.label)}</button>`
        ).join('')}
      </div>

      <div class="field">
        <label for="wa-msg-text">Mensaje (editable antes de enviar)</label>
        <textarea id="wa-msg-text" class="wa-textarea" rows="5">${esc(makeText(activeKey))}</textarea>
      </div>

      ${
        !phone
          ? `<div class="alert-box alert-amber">Este alumno no tiene teléfono cargado; podés copiar el texto o abrir WhatsApp para elegir el contacto.</div>`
          : ''
      }

      <div style="display:flex;gap:8px;">
        <button type="button" id="wa-copy-btn" class="btn btn-outline" style="flex:1;">Copiar texto</button>
        <a id="wa-open-link" class="btn btn-success" style="flex:1;" target="_blank" rel="noopener"
          href="${esc(phone ? waHref(phone, makeText(activeKey)) : `https://wa.me/?text=${encodeURIComponent(makeText(activeKey))}`)}">
          Abrir WhatsApp
        </a>
      </div>
    </div>
  `;

  ctx.openModal('WhatsApp Express · CHS', html, (modalEl) => {
    const textarea = modalEl.querySelector('#wa-msg-text');
    const openLink = modalEl.querySelector('#wa-open-link');

    function syncHref() {
      const text = textarea?.value || '';
      if (!openLink) return;
      openLink.href = phone
        ? waHref(phone, text)
        : `https://wa.me/?text=${encodeURIComponent(text)}`;
    }

    textarea?.addEventListener('input', syncHref);

    modalEl.querySelectorAll('[data-wa-tpl]').forEach((btn) => {
      btn.addEventListener('click', () => {
        playTap();
        activeKey = btn.getAttribute('data-wa-tpl') || 'faltas';
        modalEl.querySelectorAll('[data-wa-tpl]').forEach((b) => {
          b.classList.toggle('active', b.getAttribute('data-wa-tpl') === activeKey);
        });
        if (textarea) textarea.value = makeText(activeKey);
        syncHref();
      });
    });

    modalEl.querySelector('#wa-copy-btn')?.addEventListener('click', async () => {
      playTap();
      const text = textarea?.value || '';
      try {
        if (navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(text);
          playSuccess();
          ctx.toast('Mensaje copiado.', 'ok');
        } else {
          textarea?.select();
          ctx.toast('Seleccionado: usá Copiar.', 'warn');
        }
      } catch (_) {
        ctx.toast('No se pudo copiar automáticamente.', 'warn');
      }
    });
  });
}
