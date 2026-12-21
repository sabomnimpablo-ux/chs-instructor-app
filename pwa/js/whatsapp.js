import { callApi } from './api.js';
import {
  BONIFICO_REASONS,
  buildAsdBonificoMessage,
  detectForbiddenAsdTerms,
  evaluateSedeBonificoGuard,
  fetchAsdBankInfo,
  getCachedAsdBankInfo,
  openAsdBankConfigModal
} from './asdBonifico.js';
import { tr } from './i18n.js';
import { getProfile, isCloudflareBackendUrl, isFeatureEnabled, isUsted } from './profile.js';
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
      if (!page || page === 'portal') {
        return `${origin}/f/${encodeURIComponent(uid)}${qs ? `?${qs}` : ''}`;
      }
      return `${origin}/f/${encodeURIComponent(uid)}/${encodeURIComponent(page)}${qs ? `?${qs}` : ''}`;
    } catch (_) {
      return '';
    }
  }
  return '';
}

function isEsLocale(locale) {
  return String(locale || '').toLowerCase().startsWith('es');
}

function cleanCoBrandingSede(rawSede) {
  const s = String(rawSede || '').trim();
  if (!s) return '';
  if (/^(dojang\s+chul\s+hak\s+san|sede\s+principal|socio\s+diretto)/i.test(s)) return '';
  return s;
}

export function firstName(fullName) {
  const clean = String(fullName || '').trim();
  if (!clean) return isEsLocale(getProfile().locale) ? 'hola' : 'ciao';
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
    return usted
      ? `Estimado/a ${first}, le recordamos cuando guste acercarnos la ficha médica o datos actualizados para tener todo al día en el Dojang CHUL HAK SAN. ¡Muchas gracias!`
      : `¡Hola ${first}! Te recuerdo cuando puedas acercarnos la ficha médica / datos actualizados para tener todo al día en el Dojang CHUL HAK SAN. ¡Muchas gracias!`;
  }
  if (templateKey === 'prueba') {
    return usted
      ? `¡Hola! Le saluda ${sender} de Taekwon-Do ITFU CHUL HAK SAN. Le escribo para confirmar la clase de prueba de ${full || first}${sede ? ` (${sede}${turno ? ` · ${turno}` : ''})` : ''}. ¡Los esperamos en el Dojang! 🥋`
      : `¡Hola! Soy ${sender} de Taekwon-Do ITFU CHUL HAK SAN. Te escribo para confirmar la clase de prueba de ${full || first}${sede ? ` (${sede}${turno ? ` · ${turno}` : ''})` : ''}. ¡Te esperamos en el Dojang! 🥋`;
  }
  if (templateKey === 'cumpleanos') {
    const venue = cleanCoBrandingSede(sede);
    const cardUrl = buildPublicWebAppUrl('cumple', { name: first, sede: venue });
    if (usted) {
      return venue
        ? `¡Feliz cumpleaños ${first}! 🎉 Le deseamos un excelente día de parte de Taekwon-Do Chul Hak San y ${venue}.${cardUrl ? `\n🔗 ${cardUrl}` : ''}\n¡Nos vemos en clase!`
        : `¡Feliz cumpleaños ${first}! 🎉 Le deseamos un excelente día de parte de todo el Dojang Taekwon-Do Chul Hak San.${cardUrl ? `\n🔗 ${cardUrl}` : ''}\n¡Nos vemos en clase!`;
    }
    return venue
      ? `¡Feliz cumpleaños ${first}! 🎉 ¡Muy feliz día de parte mía, de Taekwon-Do Chul Hak San y de ${venue}!${cardUrl ? `\n🔗 ${cardUrl}` : ''}\n¡Te esperamos en clase!`
      : `¡Feliz cumpleaños ${first}! 🎉 ¡Muy feliz día de parte mía y de todo el Dojang Taekwon-Do Chul Hak San!${cardUrl ? `\n🔗 ${cardUrl}` : ''}\n¡Te esperamos en clase!`;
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

  if (isEsLocale(profile.locale)) {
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
    const venue = cleanCoBrandingSede(sede);
    const cardUrl = buildPublicWebAppUrl('birthday', { name: first, sede: venue || sede });
    return venue
      ? `Buon compleanno ${first}! 🎉 Tanti auguri da parte mia, di Taekwon-Do Chul Hak San e di ${venue}!${cardUrl ? `\n🔗 ${cardUrl}` : ''}\nCi vediamo a lezione, ti aspetto in palestra. Un abbraccio grande!`
      : `Buon compleanno ${first}! 🎉 Tanti auguri da parte mia e di tutto il Dojang Taekwon-Do Chul Hak San!${cardUrl ? `\n🔗 ${cardUrl}` : ''}\nCi vediamo a lezione, ti aspetto in palestra. Un abbraccio grande!`;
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

export function openWhatsAppModal(ctx, optsOrStudent = {}, templateOverride = null) {
  const opts = optsOrStudent && typeof optsOrStudent === 'object' ? optsOrStudent : {};
  const profile = getProfile();
  const isEs = isEsLocale(profile.locale);
  const isEsSpain = String(profile.locale || '').toLowerCase() === 'es-es' || (isEs && profile.currency === 'EUR');
  const isAsd = isFeatureEnabled('asdCompliance');
  const student = opts.student || (opts.cognomeNome ? opts : null);
  const studentName = opts.nome || opts.name || student?.cognomeNome || student?.alumno || 'Alumno';
  const studentSede = opts.sede || student?.sede || '';
  const defaultTemplate = templateOverride || opts.template || 'faltas';
  const initialPhone = opts.phone ?? opts.cellulare ?? student?.cellulare ?? '';
  let bankInfo = isAsd ? getCachedAsdBankInfo() : null;
  let bonReasonId = opts.bonificoReason || 'abbonamento_mensile';
  let bonPeriod = opts.periodo || student?.cuotaProximoCobro || '';
  let bonAmount = opts.amount !== undefined ? String(opts.amount) : '';

  const buildInitialText = () => {
    if (defaultTemplate === 'bonifico_asd' && isAsd) {
      return buildAsdBonificoMessage(bankInfo, {
        reasonId: bonReasonId,
        studentName,
        firstName: resolveFirstName(student || studentName),
        period: bonPeriod,
        detail: bonPeriod,
        amount: bonAmount
      });
    }
    return buildChsMessage(defaultTemplate, {
      student,
      nome: studentName,
      sede: studentSede,
      turno: opts.turno || '',
      periodo: opts.periodo || student?.cuotaProximoCobro || ''
    });
  };
  const initialText = buildInitialText();

  const templates = [
    { id: 'faltas', label: tr('Faltas / Seguimiento', 'Assenze / Contatto') },
    { id: 'cuota', label: tr('Recordatorio cuota', 'Promemoria abbonamento') },
    ...(isAsd ? [{ id: 'bonifico_asd', label: '🏦 Dati Bonifico / IBAN ASD' }] : []),
    { id: 'certificado', label: isEs ? 'Ficha médica / Datos' : tr('Certificado médico', 'Certificato medico') },
    { id: 'prueba', label: tr('Confirmar prueba', 'Conferma lezione prova') },
    { id: 'cumpleanos', label: tr('Feliz cumpleaños', 'Buon compleanno') },
    { id: 'examen', label: tr('Info examen', 'Info esame') },
    { id: 'inscripcion', label: isEs ? 'Ayuda inscripción' : tr('Link inscripción', 'Link iscrizione') }
  ];

  const html = `
    <div class="form-stack">
      <div class="kv-item">
        <small>${tr('Destinatario', 'Destinatario')} (${isEsSpain ? 'Español · ITFU' : isEs ? 'Español Argentino · ITFU' : 'Italiano CHS · ITFU'})</small>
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

      ${
        isAsd
          ? `<div id="wa-bonifico-panel" class="${defaultTemplate === 'bonifico_asd' ? '' : 'hidden'}" style="padding:10px;border:1px solid var(--border);border-radius:10px;background:var(--surface-2);">
               <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;margin-bottom:8px;flex-wrap:wrap;">
                 <strong style="font-size:0.84rem;">Dati Bonifico · TAEKWONDO ITALIA A.S.D.</strong>
                 <button type="button" id="wa-bon-cfg-btn" class="btn btn-outline btn-sm">⚙️ Configura IBAN ASD</button>
               </div>
               <div class="field" style="margin-bottom:8px;">
                 <label for="wa-bon-reason">Causale ufficiale</label>
                 <select id="wa-bon-reason">
                   ${BONIFICO_REASONS.map((r) => `<option value="${esc(r.id)}" ${r.id === bonReasonId ? 'selected' : ''}>${esc(r.label)}</option>`).join('')}
                 </select>
               </div>
               <div class="grid-2" style="margin-bottom:6px;">
                 <div class="field">
                   <label for="wa-bon-period">Periodo / Dettaglio</label>
                   <input id="wa-bon-period" type="text" value="${esc(bonPeriod)}" placeholder="es. Gennaio 2027">
                 </div>
                 <div class="field">
                   <label for="wa-bon-amount">Importo (€ opz.)</label>
                   <input id="wa-bon-amount" type="number" min="0" step="0.01" value="${esc(bonAmount)}" placeholder="es. 50">
                 </div>
               </div>
               <div id="wa-bon-guard" class="alert-box hidden" style="margin-top:6px;"></div>
             </div>`
          : ''
      }

      <div class="field">
        <label for="wa-phone">${tr('Celular / WhatsApp (con código país)', 'Cellulare / WhatsApp (con prefisso)')}</label>
        <input id="wa-phone" type="tel" value="${esc(initialPhone)}" placeholder="${isEsSpain ? '346...' : isEs ? '549261...' : '39340...'}">
      </div>

      <div class="field">
        <label for="wa-message">${tr('Mensaje editable', 'Messaggio modificabile')}</label>
        <textarea id="wa-message" rows="5">${esc(initialText)}</textarea>
        <div id="wa-forbidden-warn" class="alert-box alert-amber hidden" style="margin-top:6px;"></div>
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
    const copyBtn = modalEl.querySelector('#wa-copy-btn');
    const bonPanel = modalEl.querySelector('#wa-bonifico-panel');
    const bonReasonSel = modalEl.querySelector('#wa-bon-reason');
    const bonPeriodIn = modalEl.querySelector('#wa-bon-period');
    const bonAmountIn = modalEl.querySelector('#wa-bon-amount');
    const bonGuardEl = modalEl.querySelector('#wa-bon-guard');
    const forbiddenWarnEl = modalEl.querySelector('#wa-forbidden-warn');

    function isBonificoBlocked() {
      if (!isAsd || tplSel.value !== 'bonifico_asd') return false;
      const g = evaluateSedeBonificoGuard(studentSede, bonReasonSel?.value || bonReasonId);
      return Boolean(g.blocked || !bankInfo?.iban);
    }

    function syncBonificoUi(rebuildText = false) {
      if (!isAsd || !bonPanel) return;
      const active = tplSel.value === 'bonifico_asd';
      bonPanel.classList.toggle('hidden', !active);
      if (!active) {
        if (copyBtn) copyBtn.disabled = false;
        return;
      }
      bonReasonId = bonReasonSel?.value || 'abbonamento_mensile';
      bonPeriod = bonPeriodIn?.value.trim() || '';
      bonAmount = bonAmountIn?.value.trim() || '';

      const reasonMeta = BONIFICO_REASONS.find((r) => r.id === bonReasonId);
      if (bonPeriodIn && reasonMeta?.periodPlaceholder) {
        bonPeriodIn.placeholder = reasonMeta.periodPlaceholder;
      }

      if (rebuildText) {
        msgIn.value = buildAsdBonificoMessage(bankInfo, {
          reasonId: bonReasonId,
          studentName,
          firstName: resolveFirstName(student || studentName),
          period: bonPeriod,
          detail: bonPeriod,
          amount: bonAmount
        });
      }

      const guard = evaluateSedeBonificoGuard(studentSede, bonReasonId);
      if (!bankInfo?.iban) {
        bonGuardEl.className = 'alert-box alert-amber';
        bonGuardEl.textContent = '⚠️ IBAN ASD non ancora configurato su questo dispositivo. Tocca "⚙️ Configura IBAN ASD" qui sopra.';
        bonGuardEl.classList.remove('hidden');
      } else if (guard.message) {
        bonGuardEl.className = `alert-box ${guard.severity === 'red' ? 'alert-red' : 'alert-amber'}`;
        bonGuardEl.textContent = guard.message;
        bonGuardEl.classList.remove('hidden');
      } else {
        bonGuardEl.className = 'alert-box hidden';
        bonGuardEl.textContent = '';
      }
      if (copyBtn) copyBtn.disabled = isBonificoBlocked();
    }

    function syncForbiddenWarn() {
      if (!isAsd || !forbiddenWarnEl) return;
      const hits = detectForbiddenAsdTerms(msgIn.value);
      if (hits.length > 0) {
        forbiddenWarnEl.textContent = `⚠️ Attenzione fiscale ASD (no P.IVA): evita i termini "${hits.join(', ')}" nella causale o nel messaggio.`;
        forbiddenWarnEl.classList.remove('hidden');
      } else {
        forbiddenWarnEl.classList.add('hidden');
      }
    }

    function syncLink() {
      const blocked = isBonificoBlocked();
      const href = blocked ? '' : waHref(phoneIn.value, msgIn.value);
      sendLink.setAttribute('href', href || '#');
      sendLink.classList.toggle('disabled', !href);
      syncForbiddenWarn();
    }

    tplSel.addEventListener('change', async () => {
      playTap();
      if (tplSel.value === 'bonifico_asd' && isAsd) {
        const meta = BONIFICO_REASONS.find((r) => r.id === bonReasonId);
        if (meta && meta.defaultAmount && !bonAmountIn.value) {
          bonAmountIn.value = String(meta.defaultAmount);
        }
        syncBonificoUi(true);
        syncLink();
        const fresh = await fetchAsdBankInfo(false);
        if (fresh && fresh.iban && fresh.iban !== bankInfo?.iban) {
          bankInfo = fresh;
          syncBonificoUi(true);
          syncLink();
        }
        return;
      }
      syncBonificoUi(false);
      msgIn.value = buildChsMessage(tplSel.value, {
        student,
        nome: studentName,
        sede: studentSede,
        turno: opts.turno || '',
        periodo: opts.periodo || student?.cuotaProximoCobro || ''
      });
      syncLink();
    });

    bonReasonSel?.addEventListener('change', () => {
      playTap();
      const meta = BONIFICO_REASONS.find((r) => r.id === bonReasonSel.value);
      if (meta && meta.defaultAmount !== '' && meta.defaultAmount !== undefined) {
        bonAmountIn.value = String(meta.defaultAmount);
      }
      syncBonificoUi(true);
      syncLink();
    });
    bonPeriodIn?.addEventListener('input', () => {
      syncBonificoUi(true);
      syncLink();
    });
    bonAmountIn?.addEventListener('input', () => {
      syncBonificoUi(true);
      syncLink();
    });

    modalEl.querySelector('#wa-bon-cfg-btn')?.addEventListener('click', () => {
      playTap();
      openAsdBankConfigModal(ctx, (updated) => {
        bankInfo = updated;
        openWhatsAppModal(ctx, {
          ...opts,
          template: 'bonifico_asd',
          bonificoReason: bonReasonId,
          periodo: bonPeriod,
          amount: bonAmount
        });
      });
    });

    phoneIn.addEventListener('input', syncLink);
    msgIn.addEventListener('input', syncLink);
    syncBonificoUi(false);
    syncLink();

    if (defaultTemplate === 'bonifico_asd' && isAsd) {
      fetchAsdBankInfo(false).then((fresh) => {
        if (modalEl.isConnected && fresh && fresh.iban !== bankInfo?.iban) {
          bankInfo = fresh;
          syncBonificoUi(true);
          syncLink();
        }
      });
    }

    sendLink.addEventListener('click', (e) => {
      if (isBonificoBlocked()) {
        e.preventDefault();
        const g = evaluateSedeBonificoGuard(studentSede, bonReasonSel?.value || bonReasonId);
        ctx.toast(g.blocked ? g.message : 'Configura prima l\'IBAN ASD.', 'warn');
        return;
      }
      if (!waHref(phoneIn.value, msgIn.value)) {
        e.preventDefault();
        ctx.toast(tr('Falta ingresar un número de teléfono válido.', 'Inserisci un numero di telefono valido.'), 'warn');
        return;
      }
      playTap();
    });

    copyBtn?.addEventListener('click', async () => {
      if (isBonificoBlocked()) {
        ctx.toast('Sede bloccata o IBAN non configurato.', 'warn');
        return;
      }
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
