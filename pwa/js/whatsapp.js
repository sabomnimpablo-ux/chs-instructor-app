import { callApi } from './api.js';
import { tr } from './i18n.js';
import { getProfile, isCloudflareBackendUrl, isUsted } from './profile.js';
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
  if (/script\.google\.com/i.test(raw)) {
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
  if (isCloudflareBackendUrl(raw)) {
    try {
      const origin = new URL(raw).origin;
      const profile = getProfile();
      const uid = String(profile.publicSlug || profile.userId || '').trim().toLowerCase();
      if (!uid || uid === 'arezzo') return '';
      const qp = new URLSearchParams();
      for (const [k, v] of Object.entries(params || {})) {
        const clean = String(v ?? '').trim();
        if (clean) qp.set(k, clean);
      }
      const qs = qp.toString();
      return `${origin}/f/${encodeURIComponent(uid)}/${encodeURIComponent(page)}${qs ? `?${qs}` : ''}`;
    } catch (_) {
      return '';
    }
  }
  return '';
}

export function firstName(fullName) {
  const clean = String(fullName || '').trim();
  if (!clean) return getProfile().locale === 'es-AR' ? 'hola' : 'ciao';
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

function buildEsArMessage(templateKey, opts, first, full, sede, turno, periodo, profile) {
  const sender = profile.displayName || 'tu instructor';
  const usted = isUsted();

  if (templateKey === 'faltas') {
    return usted
      ? `Estimado/a ${first}, ¿cómo se encuentra? Notamos que no pudo asistir a las últimas clases en el Dojang CHUL HAK SAN. Esperamos que esté todo bien. ¡Lo/la esperamos en clase!`
      : `¡Hola ${first}! ¿Todo bien? No te vimos en las últimas clases en el Dojang CHUL HAK SAN. ¡Ojalá esté todo bien! Te esperamos en el Dojang. ¡Un abrazo! 🥋`;
  }
  if (templateKey === 'cuota') {
    return usted
      ? `Estimado/a ${first}, le enviamos un recordatorio cordial sobre la cuota${periodo ? ` (${periodo})` : ''} del Dojang CHUL HAK SAN. Cuando guste lo vemos en el Dojang. ¡Saludos cordiales!`
      : `¡Hola ${first}! Te paso un recordatorio amable por la cuota${periodo ? ` (${periodo})` : ''} del Dojang CHUL HAK SAN. Cuando quieras lo vemos en clase, sin apuro. ¡Un abrazo!`;
  }
  if (templateKey === 'certificado') {
    return `¡Hola ${first}! Te recuerdo cuando puedas acercarnos la ficha médica / datos actualizados para tener todo al día en el Dojang CHUL HAK SAN. ¡Muchas gracias!`;
  }
  if (templateKey === 'prueba') {
    return `¡Hola! Soy ${sender} de Taekwon-Do ITFU CHUL HAK SAN. Te escribo para confirmar la clase de prueba de ${full || first}${sede ? ` (${sede}${turno ? ` · ${turno}` : ''})` : ''}. ¡Te esperamos en el Dojang! 🥋`;
  }
  if (templateKey === 'cumpleanos') {
    const cardUrl = buildPublicWebAppUrl('cumple', { name: first, sede });
    return usted
      ? `¡Feliz cumpleaños ${first}! 🎉 Le deseamos un excelente día de parte de todo el Dojang CHUL HAK SAN.${cardUrl ? `\n🔗 ${cardUrl}` : ''}\n¡Nos vemos en clase!`
      : `¡Feliz cumpleaños ${first}! 🎉 ¡Muy feliz día de parte mía y de todo el Dojang CHUL HAK SAN!${cardUrl ? `\n🔗 ${cardUrl}` : ''}\n¡Te esperamos en clase!`;
  }
  if (templateKey === 'examen') {
    const cardUrl = buildPublicWebAppUrl('examen');
    return usted
      ? `Estimado/a ${first}, le compartimos la información del próximo examen del Dojang CHUL HAK SAN.${cardUrl ? `\n🔗 ${cardUrl}` : ''}\nAnte cualquier consulta lo conversamos en el Dojang.`
      : `¡Hola ${first}! Te comparto la información del próximo examen del Dojang CHUL HAK SAN.${cardUrl ? `\n🔗 ${cardUrl}` : ''}\nCualquier duda lo charlamos en el Dojang. ¡Un abrazo! 🥋`;
  }
  if (templateKey === 'torneo') {
    const formUrl = buildPublicWebAppUrl('torneo_form');
    return usted
      ? `Estimado/a ${first}, le compartimos el enlace oficial para inscribirse al próximo torneo ITFU CHUL HAK SAN:${formUrl ? `\n🔗 ${formUrl}` : ''}\n¡Saludos cordiales!`
      : `¡Hola ${first}! Acá tenés el formulario para anotarte al próximo torneo ITFU CHUL HAK SAN:${formUrl ? `\n🔗 ${formUrl}` : ''}\n¡Nos vemos en el Dojang! 🥋`;
  }
  if (templateKey === 'inscripcion') {
    const formUrl = buildPublicWebAppUrl('inscripcion');
    return usted
      ? `Estimado/a ${first}, le compartimos el formulario de inscripción al Dojang CHUL HAK SAN:${formUrl ? `\n🔗 ${formUrl}` : ''}\n¡Saludos cordiales!`
      : `¡Hola ${first}! Acá tenés el enlace para completar la ficha de inscripción al Dojang CHUL HAK SAN:${formUrl ? `\n🔗 ${formUrl}` : ''}\nSi necesitás una mano lo vemos en el Dojang. ¡Un abrazo!`;
  }
  return `¡Hola ${first}! ¡Nos vemos en el Dojang CHUL HAK SAN!`;
}

export function buildChsMessage(templateKey, opts = {}) {
  const profile = getProfile();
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

  if (profile.locale === 'es-AR') {
    return buildEsArMessage(templateKey, opts, first, full, sede, turno, periodo, profile);
  }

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
      name: found.cognomeNome,
      phone: found.cellulare || '',
      student: found
    };
  }
  return {
    id: studentId || '',
    name: fallbackName || '',
    phone: '',
    student: null
  };
}

export function openWhatsAppModal(ctx, opts = {}) {
  const profile = getProfile();
  const isEsAr = profile.locale === 'es-AR';
  const student = opts.student || null;
  const studentName = opts.nome || student?.cognomeNome || student?.alumno || 'Alumno';
  const defaultTemplate = opts.template || 'faltas';
  const initialPhone = opts.phone ?? student?.cellulare ?? '';
  const initialText = buildChsMessage(defaultTemplate, {
    student,
    nome: studentName,
    sede: opts.sede || student?.sede || '',
    turno: opts.turno || '',
    periodo: opts.periodo || student?.cuotaProximoCobro || ''
  });

  const templates = [
    { id: 'faltas', label: tr('Faltas / Seguimiento', 'Assenze / Contatto') },
    { id: 'cuota', label: tr('Recordatorio cuota', 'Promemoria abbonamento') },
    { id: 'certificado', label: isEsAr ? 'Ficha médica / Datos' : tr('Certificado médico', 'Certificato medico') },
    { id: 'prueba', label: tr('Confirmar prueba', 'Conferma lezione prova') },
    { id: 'cumpleanos', label: tr('Feliz cumpleaños', 'Buon compleanno') },
    { id: 'examen', label: tr('Info examen', 'Info esame') },
    { id: 'inscripcion', label: isEsAr ? 'Ayuda inscripción' : tr('Link inscripción', 'Link iscrizione') }
  ];

  const html = `
    <div class="form-stack">
      <div class="kv-item">
        <small>${tr('Destinatario', 'Destinatario')} (${isEsAr ? 'Español Argentino · ITFU' : 'Italiano CHS · ITFU'})</small>
        <strong>${esc(studentName)}</strong>
      </div>

      <div class="field">
        <label for="wa-template">${tr('Plantilla CHS', 'Modello CHS')}</label>
        <select id="wa-template">
          ${templates
            .map(
              (t) => `<option value="${esc(t.id)}" ${t.id === defaultTemplate ? 'selected' : ''}>${esc(t.label)}</option>`
            )
            .join('')}
        </select>
      </div>

      <div class="field">
        <label for="wa-phone">${tr('Celular / WhatsApp (con código país)', 'Cellulare / WhatsApp (con prefisso)')}</label>
        <input id="wa-phone" type="tel" value="${esc(initialPhone)}" placeholder="${isEsAr ? '549261...' : '39340...'}">
      </div>

      <div class="field">
        <label for="wa-message">${tr('Mensaje editable', 'Messaggio modificabile')}</label>
        <textarea id="wa-message" rows="5">${esc(initialText)}</textarea>
      </div>

      <div style="display:flex;gap:8px;">
        <button type="button" id="wa-copy-btn" class="btn btn-outline" style="flex:1;">${tr('Copiar texto', 'Copia testo')}</button>
        <a id="wa-send-link" href="${esc(waHref(initialPhone, initialText) || '#')}" target="_blank" rel="noopener" class="btn btn-success" style="flex:1;">${tr('Abrir WhatsApp', 'Apri WhatsApp')}</a>
      </div>
    </div>
  `;

  ctx.openModal('WhatsApp Express CHS', html, (modalEl) => {
    const tplSel = modalEl.querySelector('#wa-template');
    const phoneIn = modalEl.querySelector('#wa-phone');
    const msgIn = modalEl.querySelector('#wa-message');
    const sendLink = modalEl.querySelector('#wa-send-link');

    function syncLink() {
      const href = waHref(phoneIn.value, msgIn.value);
      sendLink.setAttribute('href', href || '#');
      sendLink.classList.toggle('disabled', !href);
    }

    tplSel.addEventListener('change', () => {
      playTap();
      msgIn.value = buildChsMessage(tplSel.value, {
        student,
        nome: studentName,
        sede: opts.sede || student?.sede || '',
        turno: opts.turno || '',
        periodo: opts.periodo || student?.cuotaProximoCobro || ''
      });
      syncLink();
    });

    phoneIn.addEventListener('input', syncLink);
    msgIn.addEventListener('input', syncLink);
    syncLink();

    sendLink.addEventListener('click', (e) => {
      if (!waHref(phoneIn.value, msgIn.value)) {
        e.preventDefault();
        ctx.toast(tr('Falta ingresar un número de teléfono válido.', 'Inserisci un numero di telefono valido.'), 'warn');
        return;
      }
      playTap();
    });

    modalEl.querySelector('#wa-copy-btn')?.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(msgIn.value);
        playSuccess();
        ctx.toast(tr('Mensaje copiado.', 'Messaggio copiato.'), 'ok');
      } catch (_) {
        ctx.toast(tr('No se pudo copiar automáticamente.', 'Impossibile copiare automaticamente.'), 'warn');
      }
    });
  });
}
