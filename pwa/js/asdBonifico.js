import { callApi } from './api.js';
import { tr } from './i18n.js';
import { isFeatureEnabled } from './profile.js';
import { getAsdBankLocal, getModuleCache, setAsdBankLocal, setModuleCache } from './storage.js';
import { playError, playSuccess, playTap } from './sound.js';

function esc(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export const BONIFICO_REASONS = [
  {
    id: 'quota_uisp',
    label: 'Quota associativa 2026/27 + UISP (€ 30)',
    defaultAmount: 30,
    requiresAsdCourseSede: false,
    deductible19: true,
    periodPlaceholder: '2026/2027'
  },
  {
    id: 'abbonamento_mensile',
    label: 'Abbonamento Mensile Corso',
    defaultAmount: '',
    requiresAsdCourseSede: true,
    deductible19: true,
    periodPlaceholder: 'es. Gennaio 2027'
  },
  {
    id: 'abbonamento_trimestrale',
    label: 'Abbonamento Trimestrale Corso',
    defaultAmount: '',
    requiresAsdCourseSede: true,
    deductible19: true,
    periodPlaceholder: 'es. Gen-Mar 2027'
  },
  {
    id: 'abbonamento_semestrale',
    label: 'Abbonamento Semestrale Corso',
    defaultAmount: '',
    requiresAsdCourseSede: true,
    deductible19: true,
    periodPlaceholder: 'es. Gen-Giu 2027'
  },
  {
    id: 'abbonamento_fratelli',
    label: 'Abbonamento Fratelli / Famiglia',
    defaultAmount: '',
    requiresAsdCourseSede: true,
    deductible19: true,
    periodPlaceholder: 'es. Gennaio 2027'
  },
  {
    id: 'esame',
    label: 'Esame passaggio di grado (€ 50)',
    defaultAmount: 50,
    requiresAsdCourseSede: false,
    deductible19: false,
    periodPlaceholder: 'es. 18/12/2026'
  },
  {
    id: 'esame_quota',
    label: 'Quota UISP (€ 30) + Esame (€ 50) = € 80',
    defaultAmount: 80,
    requiresAsdCourseSede: false,
    deductible19: false,
    periodPlaceholder: 'es. 18/12/2026'
  },
  {
    id: 'materiale',
    label: 'Rimborso materiale (Dobok / Protezioni)',
    defaultAmount: '',
    requiresAsdCourseSede: false,
    deductible19: false,
    periodPlaceholder: 'es. Dobok T3 / Protezioni'
  },
  {
    id: 'stage_gara',
    label: 'Stage / Gara / Evento istituzionale',
    defaultAmount: '',
    requiresAsdCourseSede: false,
    deductible19: false,
    periodPlaceholder: 'es. Stage Arezzo 18/01/2027'
  }
];

const FORBIDDEN_ASD_TERMS = [
  'vendita',
  'acquisto da asd',
  'negozio',
  'merce',
  'fattura',
  'scontrino',
  'iva',
  'lezione privata',
  'personal trainer',
  'consulenza',
  'stipendio',
  'salario'
];

function normalizeBankPayload(raw, source) {
  const src = raw && typeof raw === 'object' ? raw : {};
  return {
    intestatario: String(src.intestatario || 'TAEKWONDO ITALIA A.S.D.').trim(),
    iban: String(src.iban || '').replace(/\s+/g, '').toUpperCase(),
    banca: String(src.banca || 'Banca Monte dei Paschi di Siena S.p.A. (MPS)').trim(),
    bic: String(src.bic || '').replace(/\s+/g, '').toUpperCase(),
    codiceFiscale: String(src.codiceFiscale || '').trim(),
    sedeLegale: String(src.sedeLegale || '').trim(),
    uisp: String(src.uisp || '').trim(),
    rasd: String(src.rasd || '').trim(),
    safeguardingName: String(src.safeguardingName || '').trim(),
    safeguardingEmail: String(src.safeguardingEmail || '').trim(),
    source
  };
}

export function getCachedAsdBankInfo() {
  const serverCached = getModuleCache('asd_bank')?.data || null;
  const localSaved = getAsdBankLocal() || null;

  if (serverCached && String(serverCached.iban || '').trim()) {
    return normalizeBankPayload(
      {
        ...localSaved,
        ...serverCached
      },
      'server'
    );
  }
  if (localSaved && String(localSaved.iban || '').trim()) {
    return normalizeBankPayload(localSaved, 'local');
  }
  return normalizeBankPayload(localSaved || serverCached || {}, 'empty');
}

export async function fetchAsdBankInfo(force = false) {
  const cachedEntry = getModuleCache('asd_bank');
  const freshMs = 15 * 60 * 1000;
  const isFresh =
    !force &&
    cachedEntry?.savedAt &&
    cachedEntry?.data?.iban &&
    Date.now() - new Date(cachedEntry.savedAt).getTime() < freshMs;

  if (isFresh) {
    return getCachedAsdBankInfo();
  }

  try {
    const res = await callApi('PWA_GET_ASD_BANK_INFO', {});
    if (res?.data && typeof res.data === 'object') {
      setModuleCache('asd_bank', res.data);
    }
  } catch (_) {
    // Si gas_bot aún no expone PWA_GET_ASD_BANK_INFO o no hay red, usamos caché o configuración local
  }
  return getCachedAsdBankInfo();
}

export function evaluateSedeBonificoGuard(sede, reasonId) {
  const reason = BONIFICO_REASONS.find((r) => r.id === reasonId) || BONIFICO_REASONS[0];
  const sedeStr = String(sede || '').trim();
  const isExternalGym = /paso|gold\s*star/i.test(sedeStr);

  if (reason.requiresAsdCourseSede && isExternalGym) {
    return {
      blocked: true,
      severity: 'red',
      message:
        "⚠️ Blocco sede: gli abbonamenti corso di Paso Pa'Lante e Gold Star Gym vanno pagati alla palestra, NON sul conto Taekwondo Italia A.S.D. Usa questo IBAN solo per Panta Sport, Esami ASD, Quota UISP o Rimborso materiale."
    };
  }
  if ((reasonId === 'esame' || reasonId === 'esame_quota') && isExternalGym) {
    return {
      blocked: false,
      severity: 'amber',
      message: `ℹ️ Allievo di ${sedeStr}: OK bonifico Esame ASD (verificare prima Domanda Socio + UISP + Certificato Medico).`
    };
  }
  return { blocked: false, severity: 'ok', message: '' };
}

export function detectForbiddenAsdTerms(text) {
  const raw = String(text || '').toLowerCase();
  if (!raw) return [];
  const found = [];
  for (const term of FORBIDDEN_ASD_TERMS) {
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`\\b${escaped}\\b`, 'i');
    if (re.test(raw)) found.push(term);
  }
  return found;
}

export function buildAsdCausale(reasonId, opts = {}) {
  const student = String(opts.studentName || '[Cognome Nome Allievo]').trim() || '[Cognome Nome Allievo]';
  const period = String(opts.period || '').trim();
  const detail = String(opts.detail || period || '').trim();

  if (reasonId === 'quota_uisp') {
    return `Quota associativa annuale 2026/2027 e tesseramento UISP - ${student}`;
  }
  if (reasonId === 'abbonamento_mensile') {
    return `Abbonamento mensile corso Taekwondo ${period || '[Mese Anno]'} - ${student}`;
  }
  if (reasonId === 'abbonamento_trimestrale') {
    return `Abbonamento trimestrale corso Taekwondo ${period || '[Periodo]'} - ${student}`;
  }
  if (reasonId === 'abbonamento_semestrale') {
    return `Abbonamento semestrale corso Taekwondo ${period || '[Periodo]'} - ${student}`;
  }
  if (reasonId === 'abbonamento_fratelli') {
    const full = `Abbonamento ${period || '[Mese/Periodo]'} corso Taekwondo - ${student}`;
    if (full.length <= 135) return full;
    return `Corso Taekwondo ${period || '[Periodo]'} - Fam. ${student}`;
  }
  if (reasonId === 'esame') {
    return `Quota partecipazione esame passaggio di grado Taekwondo ${period || '[Data]'} - ${student}`;
  }
  if (reasonId === 'esame_quota') {
    return `Quota associativa UISP 2026/27 (30 EUR) + Esame passaggio di grado ${period || '[Data]'} (50 EUR) - ${student}`;
  }
  if (reasonId === 'materiale') {
    return `Rimborso spese acquisto materiale sportivo (${detail || '[Taglia/Articolo]'}) per conto del socio - ${student}`;
  }
  if (reasonId === 'stage_gara') {
    return `Contributo partecipazione ${detail || '[stage / gara / evento Taekwondo]'} - ${student}`;
  }
  return `Quota associativa e attività Taekwondo - ${student}`;
}

export function buildAsdBonificoMessage(bankInfo, opts = {}) {
  const info = bankInfo || getCachedAsdBankInfo();
  const reasonId = opts.reasonId || 'abbonamento_mensile';
  const reason = BONIFICO_REASONS.find((r) => r.id === reasonId) || BONIFICO_REASONS[0];
  const studentLabel = String(opts.firstName || opts.studentName || '').trim();
  const causale = buildAsdCausale(reasonId, opts);
  const rawAmt = String(opts.amount ?? '').trim();
  const amountNum = Number(rawAmt.replace(',', '.'));
  const hasAmount = rawAmt !== '' && Number.isFinite(amountNum) && amountNum > 0;
  const amountLine = hasAmount
    ? `💶 Importo: € ${amountNum.toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}\n`
    : '';

  const bankLines = [
    `Intestatario: ${info.intestatario || 'TAEKWONDO ITALIA A.S.D.'}`,
    `IBAN: ${info.iban || '[IBAN NON CONFIGURATO]'}`,
    info.banca ? `Banca: ${info.banca}` : '',
    info.bic ? `BIC/SWIFT (per bonifici esteri/Revolut): ${info.bic}` : '',
    info.codiceFiscale ? `Codice Fiscale: ${info.codiceFiscale}` : ''
  ]
    .filter(Boolean)
    .join('\n');

  let extraNote = '';
  if (reason.deductible19) {
    extraNote =
      'Ricorda che per i ragazzi dai 5 ai 18 anni il pagamento tracciabile (bonifico) + la nostra ricevuta sono validi per la detrazione fiscale del 19% (Mod. 730 - fino a € 210 annui per figlio, esclusi esami e materiale sportivo).';
  } else if (reasonId === 'esame_quota') {
    extraNote =
      'Nota: se la tua banca non ha commissioni SEPA puoi anche fare 2 bonifici separati (€ 30 Quota associativa/UISP + € 50 Esame), oppure 1 unico bonifico da € 80 con questa causale dettagliata.';
  } else {
    extraNote = 'Dopo l\'accredito emetteremo la ricevuta non fiscale dell\'Associazione.';
  }

  return [
    `Ciao${studentLabel ? ` ${studentLabel}` : ''}! Ecco i dati ufficiali per effettuare il bonifico a TAEKWONDO ITALIA A.S.D.:`,
    '',
    bankLines,
    `${amountLine}📝 Causale esatta da inserire:\n${causale}`,
    '',
    '📌 Importante dopo il bonifico:',
    'Ti chiediamo gentilmente di inviarci qui su WhatsApp la contabile/ricevuta in PDF del bonifico effettuato, così possiamo abbinare correttamente il pagamento all\'allievo/a ed emettere la ricevuta non fiscale dell\'Associazione.',
    extraNote,
    'Grazie mille! Un abbraccio grande! 🥋'
  ].join('\n');
}

export function getAsdInfoKit(bankInfo) {
  const info = bankInfo || getCachedAsdBankInfo();
  const institutionalLines = [
    `🏛️ ${info.intestatario || 'TAEKWONDO ITALIA A.S.D.'}`,
    info.codiceFiscale ? `Codice Fiscale: ${info.codiceFiscale}` : '',
    info.sedeLegale ? `Sede Legale: ${info.sedeLegale}` : '',
    info.uisp ? `Affiliazione UISP: ${info.uisp}` : '',
    info.rasd ? `Iscrizione RASD: ${info.rasd}` : '',
    info.safeguardingName
      ? `\n🛡️ Tutela dei Minori e Safeguarding (D.Lgs. 39/2021):\nTaekwondo Italia A.S.D. adotta il Modello Organizzativo e di Controllo (MOC) e il Codice di Condotta a tutela di tutti i tesserati, in particolare dei minori.\nResponsabile Safeguarding: ${info.safeguardingName}${info.safeguardingEmail ? `\nE-mail dedicata (segnalazioni riservate): ${info.safeguardingEmail}` : ''}`
      : ''
  ]
    .filter(Boolean)
    .join('\n');

  return [
    {
      id: 'prova_pantasport',
      title: 'Regole Prova e Inizio (PantaSport)',
      desc: '1° incontro di osservazione gratuito, pratica sul Dojang con UISP + certificato, 1ª settimana gratuita.',
      badge: 'Prova / Dojang',
      badgeClass: 'badge-green',
      text: [
        "🥋 Regole per la prova e l'inizio dell'attività (PantaSport):",
        '1) Il primo incontro conoscitivo e di osservazione in palestra è sempre gratuito (senza pratica fisica sul Dojang).',
        '2) Per praticare sul Dojang sono obbligatori per legge e copertura assicurativa: Domanda di ammissione a socio firmata, attivazione tessera UISP (quota associativa € 30/anno) e copia del certificato medico in corso di validità (salvo esenzione 0-6 anni).',
        '3) I nuovi soci 2026/2027 regolarmente tesserati beneficiano della prima settimana di corso gratuita (7 giorni senza impegno).'
      ].join('\n')
    },
    {
      id: 'certificato_medico',
      title: 'Certificato Medico Sportivo (0-6 / Non Agon. / Agon.)',
      desc: 'Quando serve, validità annuale e divieto di autocertificazione.',
      badge: 'Medico',
      badgeClass: 'badge-blue',
      text: [
        '🩺 Certificato Medico (obbligatorio prima di praticare sul Dojang):',
        '• Fino a 6 anni non compiuti: esente per legge (salvo diversa indicazione del pediatra).',
        '• Dai 6 anni in su (corsi e passaggi di grado): Certificato Medico Sportivo NON AGONISTICO con ECG (rilasciato dal medico di base/pediatra, validità 1 anno).',
        '• Per gare agonistiche ufficiali: Certificato Medico AGONISTICO rilasciato da centro di Medicina dello Sport (validità 1 anno, valido anche per gli allenamenti).',
        'Non sono ammesse autocertificazioni.'
      ].join('\n')
    },
    {
      id: 'info_asd_safeguarding',
      title: 'Dati Ufficiali ASD & Safeguarding',
      desc: 'C.F., Sede Legale, UISP, RASD e contatto Responsabile Safeguarding.',
      badge: 'ASD / Tutela',
      badgeClass: 'badge-gold',
      text: institutionalLines
    }
  ];
}

export function openAsdBankConfigModal(ctx, onSaved) {
  if (!isFeatureEnabled('asdCompliance')) return;
  const current = getCachedAsdBankInfo();
  const local = getAsdBankLocal() || {};

  const html = `
    <form id="asd-bank-cfg-form" class="form-stack">
      <div class="alert-box alert-blue">
        ${tr(
          'Estos datos se guardan solo en este dispositivo (y se sincronizan desde gas_bot cuando esté disponible). Nunca se publican en código abierto.',
          'Questi dati restano salvati solo su questo dispositivo (o sincronizzati da gas_bot dietro il tuo PIN).'
        )}
      </div>
      <div class="field">
        <label for="ab-int">Intestatario / Beneficiario</label>
        <input id="ab-int" type="text" value="${esc(local.intestatario || current.intestatario || 'TAEKWONDO ITALIA A.S.D.')}" required>
      </div>
      <div class="field">
        <label for="ab-iban">IBAN ufficiale ASD</label>
        <input id="ab-iban" type="text" value="${esc(local.iban || current.iban || '')}" placeholder="IT..." autocomplete="off">
      </div>
      <div class="grid-2">
        <div class="field">
          <label for="ab-banca">Banca</label>
          <input id="ab-banca" type="text" value="${esc(local.banca || current.banca || '')}">
        </div>
        <div class="field">
          <label for="ab-bic">BIC / SWIFT</label>
          <input id="ab-bic" type="text" value="${esc(local.bic || current.bic || '')}">
        </div>
      </div>
      <div class="grid-2">
        <div class="field">
          <label for="ab-cf">Codice Fiscale ASD</label>
          <input id="ab-cf" type="text" value="${esc(local.codiceFiscale || current.codiceFiscale || '')}">
        </div>
        <div class="field">
          <label for="ab-uisp">Affiliazione UISP</label>
          <input id="ab-uisp" type="text" value="${esc(local.uisp || current.uisp || '')}">
        </div>
      </div>
      <div class="grid-2">
        <div class="field">
          <label for="ab-rasd">Iscrizione RASD</label>
          <input id="ab-rasd" type="text" value="${esc(local.rasd || current.rasd || '')}">
        </div>
        <div class="field">
          <label for="ab-sede">Sede Legale</label>
          <input id="ab-sede" type="text" value="${esc(local.sedeLegale || current.sedeLegale || '')}">
        </div>
      </div>
      <div class="grid-2">
        <div class="field">
          <label for="ab-sg-name">Responsabile Safeguarding</label>
          <input id="ab-sg-name" type="text" value="${esc(local.safeguardingName || current.safeguardingName || '')}">
        </div>
        <div class="field">
          <label for="ab-sg-email">E-mail Safeguarding</label>
          <input id="ab-sg-email" type="email" value="${esc(local.safeguardingEmail || current.safeguardingEmail || '')}">
        </div>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <button type="button" id="ab-sync-btn" class="btn btn-outline" style="flex:1;">Sincronizza da gas_bot</button>
        <button type="submit" class="btn btn-primary" style="flex:1;">Salva su dispositivo</button>
      </div>
    </form>
  `;

  ctx.openModal('Dati Bancari & Istituzionali ASD', html, (modalEl) => {
    const formEl = modalEl.querySelector('#asd-bank-cfg-form');

    modalEl.querySelector('#ab-sync-btn')?.addEventListener('click', async () => {
      playTap();
      const synced = await fetchAsdBankInfo(true);
      if (synced.source === 'server' && synced.iban) {
        modalEl.querySelector('#ab-int').value = synced.intestatario || '';
        modalEl.querySelector('#ab-iban').value = synced.iban || '';
        modalEl.querySelector('#ab-banca').value = synced.banca || '';
        modalEl.querySelector('#ab-bic').value = synced.bic || '';
        modalEl.querySelector('#ab-cf').value = synced.codiceFiscale || '';
        modalEl.querySelector('#ab-uisp').value = synced.uisp || '';
        modalEl.querySelector('#ab-rasd').value = synced.rasd || '';
        modalEl.querySelector('#ab-sede').value = synced.sedeLegale || '';
        modalEl.querySelector('#ab-sg-name').value = synced.safeguardingName || '';
        modalEl.querySelector('#ab-sg-email').value = synced.safeguardingEmail || '';
        playSuccess();
        ctx.toast('Dati ASD sincronizzati da gas_bot.', 'ok');
        if (onSaved) onSaved(synced);
      } else {
        playError();
        ctx.toast('gas_bot non espone ancora i dati ASD (puoi salvarli qui sul telefono).', 'warn');
      }
    });

    formEl?.addEventListener('submit', (e) => {
      e.preventDefault();
      const payload = {
        intestatario: modalEl.querySelector('#ab-int').value.trim(),
        iban: modalEl.querySelector('#ab-iban').value.replace(/\s+/g, '').toUpperCase(),
        banca: modalEl.querySelector('#ab-banca').value.trim(),
        bic: modalEl.querySelector('#ab-bic').value.replace(/\s+/g, '').toUpperCase(),
        codiceFiscale: modalEl.querySelector('#ab-cf').value.trim(),
        uisp: modalEl.querySelector('#ab-uisp').value.trim(),
        rasd: modalEl.querySelector('#ab-rasd').value.trim(),
        sedeLegale: modalEl.querySelector('#ab-sede').value.trim(),
        safeguardingName: modalEl.querySelector('#ab-sg-name').value.trim(),
        safeguardingEmail: modalEl.querySelector('#ab-sg-email').value.trim()
      };
      setAsdBankLocal(payload);
      playSuccess();
      ctx.closeModal();
      ctx.toast('Dati ASD salvati su questo dispositivo.', 'ok');
      if (onSaved) onSaved(getCachedAsdBankInfo());
    });
  });
}
