import { callApi } from '../api.js';
import {
  BONIFICO_REASONS,
  buildAsdBonificoMessage,
  detectForbiddenAsdTerms,
  evaluateSedeBonificoGuard,
  fetchAsdBankInfo,
  getAsdInfoKit,
  getCachedAsdBankInfo,
  openAsdBankConfigModal
} from '../asdBonifico.js';
import { tr } from '../i18n.js';
import { formatMoney, getCurrencySymbol, getProfile, isCloudflareBackendUrl, isFeatureEnabled, isUsted } from '../profile.js';
import { getConfig, getModuleCache, getVolanteoRoutes, setModuleCache } from '../storage.js';
import { playError, playSuccess, playTap } from '../sound.js';
import { buildChsMessage, buildPublicWebAppUrl } from '../whatsapp.js';
import { downloadCsv, downloadExamCsv, normalizeExamSummary, openExamSummaryModal } from '../examExport.js';
import { openPaymentPlansModal } from '../paymentPlansModal.js';

function esc(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtEur(n) {
  return formatMoney(n);
}

/**
 * Decodifica un payload base64 en Blob y dispara su descarga sin persistir el binario en almacenamiento local.
 */
function downloadBase64File(base64, filename, mimeType = 'application/pdf') {
  const cleanB64 = String(base64 || '').replace(/\s+/g, '');
  const binary = atob(cleanB64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: mimeType || 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename || 'documento.pdf';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function copyToClipboard(text, ctx, label = 'Texto') {
  if (!text) {
    ctx.toast(tr('Configurá tu URL en Ajustes (Modo En Vivo) para generar enlaces.', 'Configura il tuo URL in Impostazioni (Modalità Live) per generare link.'), 'warn');
    return;
  }
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      playSuccess();
      ctx.toast(`${label} ${tr('copiado.', 'copiato.')}`, 'ok');
      return;
    }
  } catch (_) {}
  ctx.toast(tr('No se pudo copiar automáticamente.', 'Impossibile copiare automaticamente.'), 'warn');
}

function getPublicPagesIt() {
  return [
    {
      page: 'prova_form',
      title: tr('Reserva Clase de Prueba', 'Prenotazione Lezione Prova'),
      desc: tr('Formulario público para encuentro conoscitivo.', 'Modulo pubblico per incontro conoscitivo.'),
      badge: tr('Público', 'Pubblico'),
      badgeClass: 'badge-green',
      waIntro: 'Ciao! Ecco il link per prenotare la lezione conoscitiva al Dojang CHUL HAK SAN:'
    },
    {
      page: 'iscrizione_form',
      title: tr('Admisión e Inscripción ASD', 'Ammissione e Iscrizione ASD'),
      desc: tr('Solicitud oficial de socio + certificado médico.', 'Domanda ufficiale socio + certificato medico.'),
      badge: tr('Público', 'Pubblico'),
      badgeClass: 'badge-green',
      waIntro: 'Ciao! Ecco il link al modulo di iscrizione al Dojang CHUL HAK SAN:'
    },
    {
      page: 'esame',
      title: tr('Tarjeta Digital Examen', 'Scheda Digitale Esame'),
      desc: tr('Información del próximo examen (sin precios).', 'Informazioni sul prossimo esame (senza prezzi).'),
      badge: tr('Tarjeta', 'Scheda'),
      badgeClass: 'badge-blue',
      waIntro: 'Ciao! Ti mando la scheda informativa del prossimo esame del Dojang CHUL HAK SAN:'
    },
    {
      page: 'esame_form',
      title: tr('Inscripción a Examen', 'Iscrizione Esame'),
      desc: tr('Formulario oficial + Domanda PDF para convocados.', 'Modulo ufficiale + Domanda PDF per convocati.'),
      badge: tr('Convocados', 'Convocati'),
      badgeClass: 'badge-blue',
      waIntro: 'Ciao! Ecco il modulo ufficiale per iscriversi al prossimo esame CHUL HAK SAN:'
    },
    {
      page: 'materiale',
      title: tr('Catálogo de Material', 'Catalogo Materiale'),
      desc: tr('Doboks y protecciones con guía de talles.', 'Dobok e protezioni con guida taglie.'),
      badge: tr('Catálogo', 'Catalogo'),
      badgeClass: 'badge-blue',
      waIntro: 'Ciao! Qui puoi vedere il catalogo Dobok e protezioni del Dojang CHUL HAK SAN:'
    },
    {
      page: 'abbonamenti',
      title: tr('Planes y Cuotas', 'Piani e Quote'),
      desc: tr('Tarjeta privada de packs y cuotas (compartir solo 1 a 1).', 'Scheda privata piani e quote (solo 1 a 1).'),
      badge: tr('Privado', 'Privato'),
      badgeClass: 'badge-amber',
      waIntro: 'Ciao! Ti mando il riepilogo dei piani del Dojang CHUL HAK SAN:'
    }
  ];
}

const PUBLIC_PAGES_AR = [
  {
    page: 'inscripcion',
    title: 'Ficha de Inscripción Argentina',
    desc: 'Datos completos, menor/mayor, tutor, autorizados a retirar, correo y dirección.',
    badge: 'Público',
    badgeClass: 'badge-green',
    waIntroVos: '¡Hola! Acá tenés el formulario oficial de inscripción al Dojang CHUL HAK SAN:',
    waIntroUsted: 'Estimado/a, le compartimos el formulario oficial de inscripción al Dojang CHUL HAK SAN:'
  },
  {
    page: 'prueba',
    title: 'Reserva Clase de Prueba',
    desc: 'Para nuevos interesados: elige sede y horario y entra en tu lista de Pruebas.',
    badge: 'Público',
    badgeClass: 'badge-green',
    waIntroVos: '¡Hola! Acá podés reservar tu clase de prueba en el Dojang CHUL HAK SAN:',
    waIntroUsted: 'Estimado/a, desde este enlace puede reservar su clase de prueba en el Dojang CHUL HAK SAN:'
  },
  {
    page: 'examen',
    title: 'Tarjeta Digital Examen',
    desc: 'Información oficial del próximo examen (sin precios ni comisiones internas).',
    badge: 'Tarjeta',
    badgeClass: 'badge-blue',
    waIntroVos: '¡Hola! Te comparto la tarjeta informativa del próximo examen CHUL HAK SAN:',
    waIntroUsted: 'Estimado/a, le compartimos la tarjeta informativa del próximo examen CHUL HAK SAN:'
  },
  {
    page: 'examen_form',
    title: 'Inscripción a Examen',
    desc: 'Formulario para convocados: entra directo en tu planilla de Examen.',
    badge: 'Convocados',
    badgeClass: 'badge-blue',
    waIntroVos: '¡Hola! Acá tenés el formulario para anotarte al próximo examen CHUL HAK SAN:',
    waIntroUsted: 'Estimado/a, le enviamos el formulario de inscripción al próximo examen CHUL HAK SAN:'
  },
  {
    page: 'torneo_form',
    title: 'Inscripción a Torneo',
    desc: 'Competidores Tul / Lucha, categoría, peso y grado; entra directo en Torneo.',
    badge: 'Torneo',
    badgeClass: 'badge-gold',
    waIntroVos: '¡Hola! Acá tenés el formulario de inscripción al próximo torneo ITFU CHUL HAK SAN:',
    waIntroUsted: 'Estimado/a, le compartimos el formulario de inscripción al próximo torneo ITFU CHUL HAK SAN:'
  },
  {
    page: 'cuotas',
    title: 'Planes y Cuotas ARS',
    desc: 'Tarjeta privada 1 a 1 con cuota mensual y horarios activos.',
    badge: 'Privado 1 a 1',
    badgeClass: 'badge-amber',
    waIntroVos: '¡Hola! Te paso el resumen de cuotas y horarios del Dojang CHUL HAK SAN:',
    waIntroUsted: 'Estimado/a, le compartimos el resumen de cuotas y horarios del Dojang CHUL HAK SAN:'
  },
  {
    page: 'catalogo',
    title: 'Catálogo y Pedidos',
    desc: 'Catálogo oficial para que tus alumnos pidan Dobok, protecciones e indumentaria.',
    badge: 'Público',
    badgeClass: 'badge-green',
    waIntroVos: '¡Hola! Te paso el catálogo oficial del Dojang CHUL HAK SAN para pedir Dobok, protecciones o indumentaria:',
    waIntroUsted: 'Estimado/a, le compartimos el catálogo oficial de equipo y Dobok CHUL HAK SAN para realizar su pedido:'
  }
];

function resolveDynamicSedes() {
  const cachedStudentsSedes = getModuleCache('students')?.data?.sedes;
  if (Array.isArray(cachedStudentsSedes) && cachedStudentsSedes.length) return cachedStudentsSedes;
  const cachedAttGroups = getModuleCache('attendance')?.data?.groups;
  if (Array.isArray(cachedAttGroups) && cachedAttGroups.length) {
    const uniq = [...new Set(cachedAttGroups.map((g) => g.sede).filter(Boolean))];
    if (uniq.length) return uniq;
  }
  const profileSedes = getProfile().sedes;
  if (Array.isArray(profileSedes) && profileSedes.length) return profileSedes;
  return ['Sede Principal'];
}

export async function renderEnlacesView(container, ctx) {
  ctx.setSubtitle?.(tr('Formularios y tarjetas en 1 toque', 'Moduli e schede in 1 tocco'));

  let profile = getProfile();
  const isAr = isCloudflareBackendUrl() || profile.locale === 'es-AR' || profile.locale === 'es-ES';
  const isEur = profile.currency === 'EUR';
  const isEurRed = isAr && isEur;
  const usted = isUsted();
  const showStudentLinks = isFeatureEnabled('studentPublicLinks');
  const hasCatalog = isFeatureEnabled('catalogAr') || isFeatureEnabled('catalogLocalEur');
  const sedesOpts = isAr ? resolveDynamicSedes() : ["Paso Pa'Lante", 'Panta Sport', 'Gold Star Gym'];
  const eurOrder = ['prueba', 'inscripcion', 'examen', 'examen_form', 'catalogo', 'cuotas'];
  const pagesList = isAr
    ? PUBLIC_PAGES_AR
        .filter((item) => (hasCatalog || item.page !== 'catalogo') && (!isEurRed || item.page !== 'torneo_form'))
        .map((item) => {
          if (!isEur) return item;
          if (item.page === 'inscripcion') {
            return {
              ...item,
              title: 'Ficha de Inscripción España · RGPD',
              desc: 'DNI/NIE, menores, autorización de imagen y consentimiento RGPD europeo.'
            };
          }
          if (item.page === 'prueba') {
            return {
              ...item,
              desc: 'Para nuevos interesados: elige Dojang/horario y RGPD; entra en tu lista de Pruebas.'
            };
          }
          if (item.page === 'cuotas') {
            return {
              ...item,
              title: 'Planes y Cuotas (EUR)',
              desc: 'Packs iniciales, abonos, descuento familiar y horarios (1 a 1).',
              waIntroUsted: 'Estimado/a, le compartimos el resumen de packs iniciales, planes de pago y horarios del Dojang CHUL HAK SAN:'
            };
          }
          if (item.page === 'catalogo') {
            return {
              ...item,
              title: 'Catálogo de Material (€)',
              desc: 'Dobok Fujimae con guía de talles y protecciones en EUR.'
            };
          }
          return item;
        })
        .sort((a, b) => (isEurRed ? eurOrder.indexOf(a.page) - eurOrder.indexOf(b.page) : 0))
    : getPublicPagesIt();
  const bdayPage = isAr ? 'cumple' : 'birthday';

  let bdayName = '';
  let bdaySede = sedesOpts[0] || 'Dojang CHUL HAK SAN';
  let busyPdfKey = '';
  const showArezzoPdfs = !isCloudflareBackendUrl() && !isAr;
  const showAsdCompliance = isFeatureEnabled('asdCompliance');
  let bankInfo = showAsdCompliance ? getCachedAsdBankInfo() : null;
  let bonStudentName = '';
  let bonSede = 'Panta Sport';
  let bonReasonId = 'abbonamento_mensile';
  let bonPeriod = '';
  let bonAmount = '';
  let bonCustomText = null;
  let bonExpanded = false;
  let bdayExpanded = false;

  function renderPortalCard(portalUrl) {
    return `
      <div class="card dobok-accent">
        <div class="card-header" style="margin-bottom:8px;">
          <div>
            <h3 class="card-title">${tr('Portal Único del Dojang', 'Portale Unico del Dojang')}</h3>
            <p class="card-sub">${isAr ? 'Un solo enlace para familias: Prueba, Inscripción, Catálogo y Examen sin claves.' : tr('Un solo enlace para familias: Prueba, Inscripción, Material y Examen sin claves.', 'Un unico link per le famiglie: Prova, Iscrizione, Materiale ed Esame senza password.')}</p>
          </div>
          <span class="badge badge-green">${tr('Familias', 'Famiglie')}</span>
        </div>
        <div class="alert-box alert-blue" style="margin-bottom:10px;word-break:break-all;font-size:0.78rem;">
          ${portalUrl ? esc(portalUrl) : isAr ? 'Conectá Red CHS en Ajustes para generar tu enlace único.' : tr('Conectá tu servidor en Ajustes para generar tu enlace único.', 'Collega gas_bot in Impostazioni (Modalità Live) per generare il link.')}
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;">
          ${portalUrl ? `<a href="${esc(portalUrl)}" target="_blank" rel="noopener" class="btn btn-outline btn-sm" style="flex:1;">${tr('Abrir', 'Apri')}</a>` : ''}
          <button type="button" id="lnk-portal-copy" class="btn btn-outline btn-sm" style="flex:1;">${tr('Copiar enlace', 'Copia link')}</button>
          <button type="button" id="lnk-portal-wa" class="btn btn-success btn-sm" style="flex:1;">${tr('Enviar por WA', 'Invia su WA')}</button>
        </div>
      </div>`;
  }

  function render() {
    const hasLiveUrl = Boolean(String(getConfig().apiUrl || '').trim());
    const portalUrl = buildPublicWebAppUrl('portal');
    const cuotasMeta = isAr ? pagesList.find((x) => x.page === 'cuotas') : null;
    const directPages = isAr ? pagesList.filter((x) => x.page !== 'cuotas') : pagesList;
    const bonGuard = showAsdCompliance ? evaluateSedeBonificoGuard(bonSede, bonReasonId) : { blocked: false, severity: 'ok', message: '' };
    const bonPreviewText = showAsdCompliance
      ? bonCustomText !== null
        ? bonCustomText
        : buildAsdBonificoMessage(bankInfo, {
            reasonId: bonReasonId,
            studentName: bonStudentName,
            firstName: bonStudentName.split(/\s+/).slice(-1)[0] || '',
            period: bonPeriod,
            detail: bonPeriod,
            amount: bonAmount
          })
      : '';
    const bonBlocked = showAsdCompliance && (bonGuard.blocked || !bankInfo?.iban);
    const bonForbidden = showAsdCompliance ? detectForbiddenAsdTerms(bonPreviewText) : [];
    const asdInfoKit = showAsdCompliance ? getAsdInfoKit(bankInfo) : [];

    container.innerHTML = `
      ${
        !hasLiveUrl
          ? `<div class="alert-box alert-blue" style="margin-bottom:12px;">
               ${tr('Modo Demo activo: conectá tu servidor en <strong>Ajustes</strong> (Modo En Vivo) para generar enlaces compartibles reales.', 'Modalità Demo attiva: collega il server in <strong>Impostazioni</strong> (Live) per generare link reali.')}
             </div>`
          : ''
      }

      ${
        !showStudentLinks
          ? `<div class="card">
               <div class="card-header" style="margin-bottom:6px;">
                 <div>
                   <h3 class="card-title">Gestión exclusiva de Instructores</h3>
                   <p class="card-sub">La invitación para sumar instructores a tu línea vive dentro de Red Mendoza.</p>
                 </div>
               </div>
               <button type="button" id="lnk-go-mendoza" class="btn btn-primary" style="width:100%;">Ir a Red Mendoza (Ver Instructores)</button>
             </div>`
          : isAr
            ? `
      ${renderPortalCard(portalUrl)}

      <div class="card">
        <div class="card-header" style="margin-bottom:8px;">
          <div>
            <h3 class="card-title">Envíos privados 1 a 1</h3>
            <p class="card-sub">Tarjetas para mandar de forma individual por WhatsApp.</p>
          </div>
          <span class="badge badge-gold">Privado</span>
        </div>
        ${
          cuotasMeta
            ? (() => {
                const cUrl = buildPublicWebAppUrl('cuotas');
                return `
              <div class="list-item" style="align-items:flex-start;margin-bottom:10px;">
                <div style="min-width:0;flex:1;">
                  <strong>${esc(cuotasMeta.title)}</strong>
                  <div class="hint">${esc(cuotasMeta.desc)}</div>
                </div>
                <div style="display:flex;gap:6px;flex-shrink:0;flex-wrap:wrap;">
                  ${isEurRed ? `<button type="button" class="btn btn-outline btn-sm" data-edit-plans="1">⚙️ Editar</button>` : ''}
                  ${cUrl ? `<a href="${esc(cUrl)}" target="_blank" rel="noopener" class="btn btn-outline btn-sm">Abrir</a>` : ''}
                  <button type="button" class="btn btn-outline btn-sm" data-copy-page="cuotas">Copiar</button>
                  <button type="button" class="btn btn-success btn-sm" data-wa-page="cuotas">WA</button>
                </div>
              </div>`;
              })()
            : ''
        }
        <div class="form-stack">
          <div class="grid-2">
            <div class="field">
              <label for="lnk-bday-name">Cumpleaños (sin edad)</label>
              <input id="lnk-bday-name" type="text" placeholder="Ej. Sofía" value="${esc(bdayName)}">
            </div>
            <div class="field">
              <label for="lnk-bday-sede">Dojang / Sede</label>
              <select id="lnk-bday-sede">
                ${sedesOpts.map((s) => `<option value="${esc(s)}" ${bdaySede === s ? 'selected' : ''}>${esc(s)}</option>`).join('')}
              </select>
            </div>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button type="button" id="lnk-bday-open" class="btn btn-outline btn-sm">Abrir</button>
            <button type="button" id="lnk-bday-copy" class="btn btn-outline btn-sm" style="flex:1;">Copiar enlace</button>
            <button type="button" id="lnk-bday-wa" class="btn btn-success btn-sm" style="flex:1;">Enviar por WA</button>
          </div>
        </div>
      </div>

      <details class="card">
        <summary style="cursor:pointer;font-weight:800;font-size:0.9rem;list-style:none;display:flex;align-items:center;justify-content:space-between;">
          <span>Enlaces directos individuales</span>
          <span class="badge badge-gray">${directPages.length}</span>
        </summary>
        <div style="margin-top:10px;">
          ${directPages
            .map((p) => {
              const url = buildPublicWebAppUrl(p.page);
              return `
            <div class="list-item" style="align-items:flex-start;">
              <div style="min-width:0;flex:1;">
                <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                  <strong>${esc(p.title)}</strong>
                  <span class="badge ${p.badgeClass}">${esc(p.badge)}</span>
                </div>
                <div class="hint">${esc(p.desc)}</div>
              </div>
              <div style="display:flex;gap:6px;flex-shrink:0;flex-wrap:wrap;">
                ${url ? `<a href="${esc(url)}" target="_blank" rel="noopener" class="btn btn-outline btn-sm">Abrir</a>` : ''}
                <button type="button" class="btn btn-outline btn-sm" data-copy-page="${esc(p.page)}">Copiar</button>
                <button type="button" class="btn btn-success btn-sm" data-wa-page="${esc(p.page)}">WA</button>
              </div>
            </div>`;
            })
            .join('')}
        </div>
      </details>
      `
            : `
      ${
        showAsdCompliance
          ? `<div class="card dobok-accent">
               <div class="card-header" style="margin-bottom:8px;">
                 <div>
                   <h3 class="card-title">🏦 Dati Bonifico ASD</h3>
                   <p class="card-sub">IBAN ufficiale, causali 19% e blocco sede automatico.</p>
                 </div>
                 <span class="badge ${bankInfo?.iban ? 'badge-green' : 'badge-amber'}">${bankInfo?.iban ? 'IBAN pronto' : 'Configura IBAN'}</span>
               </div>
               <div style="display:flex;gap:6px;flex-wrap:wrap;${bonExpanded ? 'margin-bottom:10px;' : ''}">
                 <button type="button" id="lnk-bon-toggle" class="btn btn-primary btn-sm" style="flex:1;">${bonExpanded ? tr('Ocultar', 'Nascondi') : tr('Agrandar', 'Espandi')}</button>
                 <button type="button" id="lnk-bon-copy-iban-quick" class="btn btn-outline btn-sm" ${!bankInfo?.iban ? 'disabled' : ''}>Copia IBAN</button>
                 <button type="button" id="lnk-asd-cfg-btn" class="btn btn-outline btn-sm">⚙️ Dati ASD</button>
               </div>
               ${
                 bonExpanded
                   ? `<div class="form-stack">
                 <div class="grid-2">
                   <div class="field">
                     <label for="lnk-bon-student">Allievo / Famiglia</label>
                     <input id="lnk-bon-student" type="text" value="${esc(bonStudentName)}" placeholder="Es. Rossi Lorenzo">
                   </div>
                   <div class="field">
                     <label for="lnk-bon-sede">Sede / Ambito</label>
                     <select id="lnk-bon-sede">
                       <option value="Panta Sport" ${bonSede === 'Panta Sport' ? 'selected' : ''}>Panta Sport</option>
                       <option value="Socio Diretto ASD" ${bonSede === 'Socio Diretto ASD' ? 'selected' : ''}>Socio Diretto ASD</option>
                       <option value="Paso Pa'Lante" ${bonSede === "Paso Pa'Lante" ? 'selected' : ''}>Paso Pa'Lante</option>
                       <option value="Gold Star Gym" ${bonSede === 'Gold Star Gym' ? 'selected' : ''}>Gold Star Gym</option>
                     </select>
                   </div>
                 </div>
                 <div class="field">
                   <label for="lnk-bon-reason">Causale ufficiale</label>
                   <select id="lnk-bon-reason">
                     ${BONIFICO_REASONS.map((r) => `<option value="${esc(r.id)}" ${r.id === bonReasonId ? 'selected' : ''}>${esc(r.label)}</option>`).join('')}
                   </select>
                 </div>
                 <div class="grid-2">
                   <div class="field">
                     <label for="lnk-bon-period">Periodo / Dettaglio</label>
                     <input id="lnk-bon-period" type="text" value="${esc(bonPeriod)}" placeholder="${esc(BONIFICO_REASONS.find((r) => r.id === bonReasonId)?.periodPlaceholder || 'es. Gennaio 2027')}">
                   </div>
                   <div class="field">
                     <label for="lnk-bon-amount">Importo (€ opz.)</label>
                     <input id="lnk-bon-amount" type="number" min="0" step="0.01" value="${esc(bonAmount)}" placeholder="es. 50">
                   </div>
                 </div>
                 ${
                   !bankInfo?.iban
                     ? `<div class="alert-box alert-amber">⚠️ IBAN ASD non ancora configurato. Tocca <strong>⚙️ Dati ASD</strong> per salvarlo sul dispositivo o sincronizzarlo da gas_bot.</div>`
                     : bonGuard.message
                       ? `<div class="alert-box ${bonGuard.severity === 'red' ? 'alert-red' : 'alert-amber'}">${esc(bonGuard.message)}</div>`
                       : ''
                 }
                 <div class="field">
                   <label for="lnk-bon-msg">Messaggio pronto (modificabile)</label>
                   <textarea id="lnk-bon-msg" class="wa-textarea" rows="6">${esc(bonPreviewText)}</textarea>
                 </div>
                 ${
                   bonForbidden.length > 0
                     ? `<div class="alert-box alert-amber">⚠️ Termini da evitare (no P.IVA): ${esc(bonForbidden.join(', '))}</div>`
                     : ''
                 }
                 <div style="display:flex;gap:6px;flex-wrap:wrap;">
                   <button type="button" id="lnk-bon-copy-iban" class="btn btn-outline btn-sm" style="flex:1;" ${!bankInfo?.iban ? 'disabled' : ''}>Copia IBAN</button>
                   <button type="button" id="lnk-bon-copy-msg" class="btn btn-outline btn-sm" style="flex:1;" ${bonBlocked ? 'disabled' : ''}>Copia messaggio</button>
                   <button type="button" id="lnk-bon-wa" class="btn btn-success btn-sm" style="flex:1;" ${bonBlocked ? 'disabled' : ''}>Invia su WA</button>
                 </div>
               </div>`
                   : ''
               }
             </div>`
          : ''
      }

      ${renderPortalCard(portalUrl)}

      <div class="card">
        <div class="card-header" style="margin-bottom:6px;">
          <h3 class="card-title">${tr('Páginas y Formularios CHS', 'Pagine e Moduli CHS')}</h3>
          <span class="badge badge-gray">${pagesList.length}</span>
        </div>
        ${pagesList
          .map((p) => {
            const url = buildPublicWebAppUrl(p.page);
            return `
          <div class="list-item" style="align-items:flex-start;">
            <div style="min-width:0;flex:1;">
              <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                <strong>${esc(p.title)}</strong>
                <span class="badge ${p.badgeClass}">${esc(p.badge)}</span>
              </div>
              <div class="hint">${esc(p.desc)}</div>
            </div>
            <div style="display:flex;gap:6px;flex-shrink:0;flex-wrap:wrap;">
              ${url ? `<a href="${esc(url)}" target="_blank" rel="noopener" class="btn btn-outline btn-sm">${tr('Abrir', 'Apri')}</a>` : ''}
              <button type="button" class="btn btn-outline btn-sm" data-copy-page="${esc(p.page)}">${tr('Copiar', 'Copia')}</button>
              <button type="button" class="btn btn-success btn-sm" data-wa-page="${esc(p.page)}">WA</button>
            </div>
          </div>
        `;
          })
          .join('')}
      </div>

      <div class="card">
        <div class="card-header" style="${bdayExpanded ? 'margin-bottom:8px;' : 'margin-bottom:0;'}">
          <div>
            <h3 class="card-title">${tr('Tarjeta Cumpleaños (sin edad)', 'Scheda Compleanno (senza età)')}</h3>
            <p class="card-sub">${tr('Saludo CHS + enlace personalizado', 'Auguri CHS + link personalizzato')}</p>
          </div>
          <button type="button" id="lnk-bday-toggle" class="btn btn-outline btn-sm">${bdayExpanded ? tr('Ocultar', 'Nascondi') : tr('Agrandar', 'Espandi')}</button>
        </div>
        ${
          bdayExpanded
            ? `<div class="form-stack">
          <div class="grid-2">
            <div class="field">
              <label for="lnk-bday-name">${tr('Nombre del alumno', 'Nome allievo')}</label>
              <input id="lnk-bday-name" type="text" placeholder="${tr('Ej. Sofía', 'Es. Giulia')}" value="${esc(bdayName)}">
            </div>
            <div class="field">
              <label for="lnk-bday-sede">Dojang / Sede</label>
              <select id="lnk-bday-sede">
                ${sedesOpts.map((s) => `<option value="${esc(s)}" ${bdaySede === s ? 'selected' : ''}>${esc(s)}</option>`).join('')}
              </select>
            </div>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button type="button" id="lnk-bday-open" class="btn btn-outline btn-sm">${tr('Abrir', 'Apri')}</button>
            <button type="button" id="lnk-bday-copy" class="btn btn-outline btn-sm" style="flex:1;">${tr('Copiar enlace', 'Copia link')}</button>
            <button type="button" id="lnk-bday-wa" class="btn btn-success btn-sm" style="flex:1;">${tr('Enviar por WhatsApp', 'Invia su WhatsApp')}</button>
          </div>
        </div>`
            : ''
        }
      </div>

      ${
        showArezzoPdfs || showAsdCompliance
          ? `<details class="card">
               <summary style="cursor:pointer;font-weight:800;font-size:0.9rem;list-style:none;display:flex;align-items:center;justify-content:space-between;">
                 <span>${tr('Cartas PDF y Kit Informativo ASD', 'Lettere PDF e Kit Informativo ASD')}</span>
                 <span class="badge badge-gray">${(showArezzoPdfs ? 2 : 0) + (showAsdCompliance ? asdInfoKit.length : 0)}</span>
               </summary>
               <div style="margin-top:10px;display:flex;flex-direction:column;gap:10px;">
                 ${
                   showArezzoPdfs
                     ? `<div class="form-stack">
                          <button type="button" id="lnk-pdf-medico" class="btn btn-outline" data-drive-pdf="lettera_medico" ${busyPdfKey ? 'disabled' : ''}>
                            ${busyPdfKey === 'lettera_medico' ? tr('Descargando PDF...', 'Scaricamento PDF...') : '🩺 Lettera Medico Curante (PDF)'}
                          </button>
                          <button type="button" id="lnk-pdf-famiglie" class="btn btn-outline" data-drive-pdf="lettera_famiglie" ${busyPdfKey ? 'disabled' : ''}>
                            ${busyPdfKey === 'lettera_famiglie' ? tr('Descargando PDF...', 'Scaricamento PDF...') : '👨‍👩‍👧 Lettera Famiglie (PDF)'}
                          </button>
                        </div>`
                     : ''
                 }
                 ${
                   showAsdCompliance
                     ? `<div>
                          ${asdInfoKit
                            .map(
                              (item) => `
                            <div class="list-item" style="align-items:flex-start;">
                              <div style="min-width:0;flex:1;">
                                <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                                  <strong>${esc(item.title)}</strong>
                                  <span class="badge ${item.badgeClass}">${esc(item.badge)}</span>
                                </div>
                                <div class="hint">${esc(item.desc)}</div>
                              </div>
                              <div style="display:flex;gap:6px;flex-shrink:0;">
                                <button type="button" class="btn btn-outline btn-sm" data-kit-copy="${esc(item.id)}">Copia</button>
                                <button type="button" class="btn btn-success btn-sm" data-kit-wa="${esc(item.id)}">WA</button>
                              </div>
                            </div>
                          `
                            )
                            .join('')}
                        </div>`
                     : ''
                 }
               </div>
             </details>`
          : ''
      }`
      }
    `;

    container.querySelector('#lnk-bon-toggle')?.addEventListener('click', () => {
      playTap();
      bonExpanded = !bonExpanded;
      render();
    });

    container.querySelector('#lnk-bon-copy-iban-quick')?.addEventListener('click', () => {
      playTap();
      copyToClipboard(bankInfo?.iban || '', ctx, 'IBAN ASD');
    });

    container.querySelector('#lnk-bday-toggle')?.addEventListener('click', () => {
      playTap();
      bdayExpanded = !bdayExpanded;
      render();
    });

    container.querySelector('#lnk-asd-cfg-btn')?.addEventListener('click', () => {
      playTap();
      openAsdBankConfigModal(ctx, (updated) => {
        bankInfo = updated;
        bonCustomText = null;
        render();
      });
    });

    const syncBonPreviewDom = () => {
      bonCustomText = null;
      const msgEl = container.querySelector('#lnk-bon-msg');
      if (msgEl) {
        msgEl.value = buildAsdBonificoMessage(bankInfo, {
          reasonId: bonReasonId,
          studentName: bonStudentName,
          firstName: bonStudentName.split(/\s+/).slice(-1)[0] || '',
          period: bonPeriod,
          detail: bonPeriod,
          amount: bonAmount
        });
      }
    };

    container.querySelector('#lnk-bon-student')?.addEventListener('input', (e) => {
      bonStudentName = e.target.value;
      syncBonPreviewDom();
    });
    container.querySelector('#lnk-bon-sede')?.addEventListener('change', (e) => {
      playTap();
      bonSede = e.target.value;
      bonCustomText = null;
      render();
    });
    container.querySelector('#lnk-bon-reason')?.addEventListener('change', (e) => {
      playTap();
      bonReasonId = e.target.value;
      const meta = BONIFICO_REASONS.find((r) => r.id === bonReasonId);
      if (meta && meta.defaultAmount !== '' && meta.defaultAmount !== undefined) {
        bonAmount = String(meta.defaultAmount);
      }
      bonCustomText = null;
      render();
    });
    container.querySelector('#lnk-bon-period')?.addEventListener('input', (e) => {
      bonPeriod = e.target.value;
      syncBonPreviewDom();
    });
    container.querySelector('#lnk-bon-amount')?.addEventListener('input', (e) => {
      bonAmount = e.target.value;
      syncBonPreviewDom();
    });
    container.querySelector('#lnk-bon-msg')?.addEventListener('input', (e) => {
      bonCustomText = e.target.value;
    });

    container.querySelector('#lnk-bon-copy-iban')?.addEventListener('click', () => {
      playTap();
      copyToClipboard(bankInfo?.iban || '', ctx, 'IBAN ASD');
    });
    container.querySelector('#lnk-bon-copy-msg')?.addEventListener('click', () => {
      playTap();
      const txt = container.querySelector('#lnk-bon-msg')?.value || bonPreviewText;
      copyToClipboard(txt, ctx, 'Dati Bonifico');
    });
    container.querySelector('#lnk-bon-wa')?.addEventListener('click', () => {
      playTap();
      const txt = container.querySelector('#lnk-bon-msg')?.value || bonPreviewText;
      window.open(`https://wa.me/?text=${encodeURIComponent(txt)}`, '_blank', 'noopener');
    });

    container.querySelectorAll('[data-kit-copy]').forEach((btn) => {
      btn.addEventListener('click', () => {
        playTap();
        const id = btn.getAttribute('data-kit-copy');
        const item = asdInfoKit.find((k) => k.id === id);
        if (item) copyToClipboard(item.text, ctx, item.title);
      });
    });

    container.querySelectorAll('[data-kit-wa]').forEach((btn) => {
      btn.addEventListener('click', () => {
        playTap();
        const id = btn.getAttribute('data-kit-wa');
        const item = asdInfoKit.find((k) => k.id === id);
        if (item) window.open(`https://wa.me/?text=${encodeURIComponent(item.text)}`, '_blank', 'noopener');
      });
    });

    container.querySelector('#lnk-portal-copy')?.addEventListener('click', () => {
      playTap();
      copyToClipboard(buildPublicWebAppUrl('portal'), ctx, tr('Portal del Dojang', 'Portale del Dojang'));
    });

    container.querySelector('#lnk-portal-wa')?.addEventListener('click', () => {
      playTap();
      const url = buildPublicWebAppUrl('portal');
      if (!url) {
        ctx.toast(tr('Conectá tu servidor en Ajustes (Modo En Vivo) para compartir enlaces.', 'Collega il server in Impostazioni (Modalità Live) per condividere link.'), 'warn');
        return;
      }
      const msg = isAr
        ? usted
          ? `Estimado/a, le compartimos el Portal del Dojang CHUL HAK SAN para reservar clase de prueba, inscribirse, pedir material o consultar novedades:\n🔗 ${url}\n¡Saludos cordiales!`
          : `¡Hola! Te paso el Portal del Dojang CHUL HAK SAN (clase de prueba, inscripción, catálogo y novedades en un solo lugar, sin claves):\n🔗 ${url}\n¡Nos vemos en el Dojang! 🥋`
        : `Ciao! Ecco il Portale Unico del Dojang CHUL HAK SAN (lezione prova, iscrizione, catalogo materiale ed esame in un solo link, senza password):\n🔗 ${url}\nTi aspettiamo in palestra! 🥋`;
      window.open(`https://wa.me/?text=${encodeURIComponent(msg)}`, '_blank', 'noopener');
    });

    container.querySelector('#lnk-go-mendoza')?.addEventListener('click', () => {
      playTap();
      ctx.navigateTo?.('mendoza');
    });

    container.querySelector('#lnk-bday-name')?.addEventListener('input', (e) => {
      bdayName = e.target.value;
    });
    container.querySelector('#lnk-bday-sede')?.addEventListener('change', (e) => {
      bdaySede = e.target.value;
    });

    container.querySelector('#lnk-bday-open')?.addEventListener('click', () => {
      playTap();
      const nameClean = bdayName.trim();
      if (!nameClean) {
        ctx.toast(tr('Escribí primero el nombre del alumno.', 'Inserisci prima il nome dell\'allievo.'), 'warn');
        return;
      }
      const url = buildPublicWebAppUrl(bdayPage, { name: nameClean, sede: bdaySede });
      if (!url) {
        ctx.toast(tr('Configurá tu URL en Ajustes (Modo En Vivo) para abrir enlaces.', 'Configura il tuo URL in Impostazioni (Modalità Live) per aprire link.'), 'warn');
        return;
      }
      window.open(url, '_blank', 'noopener');
    });

    container.querySelector('#lnk-bday-copy')?.addEventListener('click', () => {
      playTap();
      const nameClean = bdayName.trim();
      if (!nameClean) {
        ctx.toast('Escribí primero el nombre del alumno.', 'warn');
        return;
      }
      const url = buildPublicWebAppUrl(bdayPage, { name: nameClean, sede: bdaySede });
      copyToClipboard(url, ctx, 'Enlace de cumpleaños');
    });

    container.querySelector('#lnk-bday-wa')?.addEventListener('click', () => {
      playTap();
      const nameClean = bdayName.trim();
      if (!nameClean) {
        ctx.toast('Escribí primero el nombre del alumno.', 'warn');
        return;
      }
      const msg = buildChsMessage('cumpleanos', { nome: nameClean, sede: bdaySede });
      window.open(`https://wa.me/?text=${encodeURIComponent(msg)}`, '_blank', 'noopener');
    });

    container.querySelectorAll('[data-edit-plans]').forEach((btn) => {
      btn.addEventListener('click', () => {
        playTap();
        openPaymentPlansModal(ctx);
      });
    });

    container.querySelectorAll('[data-copy-page]').forEach((btn) => {
      btn.addEventListener('click', () => {
        playTap();
        const page = btn.getAttribute('data-copy-page');
        const url = buildPublicWebAppUrl(page);
        copyToClipboard(url, ctx, 'Enlace');
      });
    });

    container.querySelectorAll('[data-wa-page]').forEach((btn) => {
      btn.addEventListener('click', () => {
        playTap();
        const page = btn.getAttribute('data-wa-page');
        const meta = pagesList.find((x) => x.page === page);
        const url = buildPublicWebAppUrl(page);
        if (!url) {
          ctx.toast('Conectá tu servidor en Ajustes (Modo En Vivo) para compartir enlaces.', 'warn');
          return;
        }
        const text = isAr
          ? `${usted ? meta?.waIntroUsted : meta?.waIntroVos || 'Te comparto el enlace CHUL HAK SAN:'}\n🔗 ${url}\n${usted ? '¡Saludos cordiales!' : '¡Nos vemos en el Dojang! 🥋'}`
          : `${meta?.waIntro || 'Ecco il link CHUL HAK SAN:'}\n🔗 ${url}\nUn abbraccio grande!`;
        window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
      });
    });

    container.querySelectorAll('[data-drive-pdf]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (busyPdfKey) return;
        const docKey = btn.getAttribute('data-drive-pdf');
        if (!docKey) return;
        playTap();
        busyPdfKey = docKey;
        render();
        ctx.toast(tr('Descargando PDF...', 'Scaricamento PDF...'), 'ok');
        try {
          const res = await callApi('PWA_GET_DRIVE_PDF', { docKey });
          const pdfData = res?.data;
          if (!pdfData?.base64) {
            throw new Error(tr('El servidor no devolvió contenido PDF.', 'Il server non ha restituito il PDF.'));
          }
          downloadBase64File(
            pdfData.base64,
            pdfData.name || `${docKey}.pdf`,
            pdfData.mimeType || 'application/pdf'
          );
          playSuccess();
          ctx.toast(
            `${tr('PDF descargado:', 'PDF scaricato:')} ${pdfData.name || `${docKey}.pdf`}`,
            'ok'
          );
        } catch (err) {
          playError();
          ctx.toast(err.message || tr('No se pudo descargar el PDF.', 'Impossibile scaricare il PDF.'), 'err');
        } finally {
          busyPdfKey = '';
          render();
        }
      });
    });
  }

  render();
  if (showAsdCompliance) {
    fetchAsdBankInfo(false).then((fresh) => {
      if (fresh && fresh.iban && fresh.iban !== bankInfo?.iban) {
        bankInfo = fresh;
        render();
      }
    });
  }
  return {
    refresh: async () => render(),
    destroy: () => {}
  };
}

export async function renderReportesView(container, ctx) {
  ctx.setSubtitle?.(tr('Exportación CSV y resumen', 'Esportazione CSV e riepilogo'));

  let busyAction = '';
  let volRoutesCache = getVolanteoRoutes();

  async function ensureCaja(force = false) {
    const cached = getModuleCache('caja')?.data;
    if (!force && cached) return cached;
    const res = await callApi('PWA_GET_CAJA', {});
    if (res?.data) setModuleCache('caja', res.data);
    return res?.data || cached || null;
  }

  async function ensureStudents(force = false) {
    const cached = getModuleCache('students')?.data;
    if (!force && cached) return cached;
    const res = await callApi('PWA_GET_STUDENTS', { includeInactive: false });
    if (res?.data) setModuleCache('students', res.data);
    return res?.data || cached || null;
  }

  async function ensureExamen(force = false) {
    const cached = getModuleCache('examen')?.data;
    if (!force && cached) return cached;
    const res = await callApi('PWA_GET_EXAMEN', {});
    if (res?.data) setModuleCache('examen', res.data);
    return res?.data || cached || null;
  }

  async function ensureVolanteo(force = false) {
    const local = getVolanteoRoutes();
    if (!force && Array.isArray(local) && local.length) {
      volRoutesCache = local;
      return local;
    }
    try {
      const res = await callApi('PWA_GET_VOLANTEO', {});
      const remote = Array.isArray(res?.data?.routes) ? res.data.routes : [];
      if (remote.length || !Array.isArray(local) || !local.length) {
        const localUnsynced = (Array.isArray(local) ? local : []).filter((r) => r.syncStatus !== 'synced');
        const remoteIds = new Set(remote.map((r) => r.id));
        volRoutesCache = [...localUnsynced.filter((r) => !remoteIds.has(r.id)), ...remote];
      } else {
        volRoutesCache = local;
      }
      return volRoutesCache;
    } catch (_) {
      volRoutesCache = Array.isArray(local) ? local : [];
      return volRoutesCache;
    }
  }

  function buildExecutiveText(cajaData, stuData, routes, examData) {
    const todayStr = new Date().toISOString().slice(0, 10);
    const totalCaja = cajaData ? fmtEur(cajaData.totalDisponible) : tr('sin cargar', 'non caricato');
    const accEntries = cajaData?.cuentas
      ? Object.entries(cajaData.cuentas)
          .filter(([k]) => k !== 'updatedAt')
          .slice(0, 3)
          .map(([k, v]) => `${k}: ${fmtEur(v)}`)
          .join(' · ')
      : '';
    const venc = cajaData?.cuotasAlertas?.vencidos?.length ?? '—';
    const mes = cajaData?.cuotasAlertas?.esteMes?.length ?? '—';

    const stuList = stuData?.students || [];
    const certPend = stuList.filter((s) => !s.certOk).length;
    const trialsPend = (stuData?.pendingTrials || []).filter((t) =>
      ['prenotata', 'reservada'].includes(String(t.stato || '').toLowerCase())
    ).length;

    const rList = Array.isArray(routes) ? routes : [];
    const vol = rList.reduce((s, r) => s + Number(r.volantes || 0), 0);
    const af = rList.reduce((s, r) => s + Number(r.afiches || 0), 0);

    const lines = [
      `📊 ${tr('Resumen CHS', 'Riepilogo CHS')} (${todayStr})`,
      `• ${tr('Caja disponible:', 'Cassa disponibile:')} ${totalCaja}${accEntries ? ` (${accEntries})` : ''}`,
      `• ${tr('Cuotas alerta:', 'Avvisi quote:')} ${venc} ${tr('vencidas', 'scadute')} · ${mes} ${tr('este mes', 'questo mese')}`,
      `• ${tr('Alumnos:', 'Allievi:')} ${stuList.length} ${tr('activos', 'attivi')}${isFeatureEnabled('asdCompliance') ? ` · ${tr('Certificados pend.:', 'Certificati manc.:')} ${certPend}` : ''} · ${tr('Pruebas pend.:', 'Prove in attesa:')} ${trialsPend}`,
      `• ${tr('Volanteo GPS:', 'Volantinaggio GPS:')} ${rList.length} ${tr('rutas', 'percorsi')} · ${vol} ${tr('volantes', 'volantini')} · ${af} ${tr('afiches', 'locandine')}`
    ];

    if (examData?.evento) {
      const ex = normalizeExamSummary(examData);
      lines.push(
        `• ${tr('Examen:', 'Esame:')} ${ex.ev.evento || '—'} (${ex.ev.fecha || '—'}) · ${ex.pagados}/${ex.totalCandidatos} ${tr('pag.', 'pag.')} · ${tr('Neto:', 'Netto:')} ${fmtEur(ex.neto)}`
      );
    }

    return lines.join('\n');
  }

  function render() {
    const cajaCache = getModuleCache('caja')?.data || null;
    const stuCache = getModuleCache('students')?.data || null;
    const examCache = getModuleCache('examen')?.data || null;
    const volRoutes = Array.isArray(volRoutesCache) && volRoutesCache.length ? volRoutesCache : getVolanteoRoutes();
    const summaryText = buildExecutiveText(cajaCache, stuCache, volRoutes, examCache);

    container.innerHTML = `
      <div class="card dobok-accent">
        <div class="card-header" style="margin-bottom:8px;">
          <div>
            <h3 class="card-title">${tr('Resumen Examen (Imagen / PDF)', 'Riepilogo Esame (Immagine / PDF)')}</h3>
            <p class="card-sub">${tr('Exámenes, libres, libretas nuevas, renovaciones, precios y notas', 'Esami, esenti, libretti nuovi, rinnovi, prezzi e note')}</p>
          </div>
          <span class="badge badge-gold">PNG + PDF</span>
        </div>
        <button type="button" id="rep-summary-examen" class="btn btn-primary" style="width:100%;" ${busyAction ? 'disabled' : ''}>
          ${busyAction === 'examen-visual' ? tr('Cargando examen...', 'Caricamento esame...') : `🖼️ ${tr('Generar Imagen o PDF del Examen', 'Genera Immagine o PDF Esame')}`}
        </button>
      </div>

      <div class="card">
        <div class="card-header" style="margin-bottom:8px;">
          <div>
            <h3 class="card-title">${tr('Exportar Planillas (.CSV)', 'Esporta Fogli (.CSV)')}</h3>
            <p class="card-sub">${tr('Compatible con Excel / Google Sheets (UTF-8)', 'Compatibile con Excel / Google Sheets (UTF-8)')}</p>
          </div>
          <span class="badge badge-blue">Local + Live</span>
        </div>
        <div class="form-stack">
          <button type="button" id="rep-csv-caja" class="btn btn-outline" ${busyAction ? 'disabled' : ''}>
            ${busyAction === 'caja' ? tr('Generando...', 'Generazione...') : tr('Exportar Caja y Movimientos (.csv)', 'Esporta Cassa e Movimenti (.csv)')}
          </button>
          <button type="button" id="rep-csv-alumnos" class="btn btn-outline" ${busyAction ? 'disabled' : ''}>
            ${busyAction === 'alumnos' ? tr('Generando...', 'Generazione...') : tr('Exportar Alumnos y Alertas (.csv)', 'Esporta Allievi e Scadenze (.csv)')}
          </button>
          <button type="button" id="rep-csv-volanteo" class="btn btn-outline" ${busyAction ? 'disabled' : ''}>
            ${busyAction === 'volanteo' ? tr('Generando...', 'Generazione...') : tr('Exportar Volanteo GPS (.csv)', 'Esporta Volantinaggio GPS (.csv)')}
          </button>
          <button type="button" id="rep-csv-examen" class="btn btn-outline" ${busyAction ? 'disabled' : ''}>
            ${busyAction === 'examen' ? tr('Generando...', 'Generazione...') : tr('Exportar Examen Completo (.csv)', 'Esporta Esame Completo (.csv)')}
          </button>
        </div>
      </div>

      <div class="card">
        <div class="card-header" style="margin-bottom:8px;">
          <div>
            <h3 class="card-title">${tr('Resumen Ejecutivo', 'Riepilogo Operativo')}</h3>
            <p class="card-sub">${tr('Listo para pegar en Notas o WhatsApp', 'Pronto da incollare su Note o WhatsApp')}</p>
          </div>
          <button type="button" id="rep-refresh-btn" class="btn btn-ghost btn-sm" ${busyAction ? 'disabled' : ''}>${tr('Actualizar', 'Aggiorna')}</button>
        </div>
        <textarea id="rep-summary-text" class="wa-textarea" rows="6" readonly>${esc(summaryText)}</textarea>
        <button type="button" id="rep-copy-summary" class="btn btn-primary" style="width:100%;margin-top:10px;">
          ${tr('Copiar resumen', 'Copia riepilogo')}
        </button>
      </div>
    `;

    container.querySelector('#rep-summary-examen')?.addEventListener('click', async () => {
      playTap();
      busyAction = 'examen-visual';
      render();
      try {
        const d = await ensureExamen();
        if (!d) throw new Error(tr('No hay datos de examen disponibles.', 'Nessun dato esame disponibile.'));
        openExamSummaryModal(d, ctx);
      } catch (err) {
        playError();
        ctx.toast(err.message || tr('No se pudo cargar el Examen.', 'Impossibile caricare l\'Esame.'), 'err');
      } finally {
        busyAction = '';
        render();
      }
    });

    container.querySelector('#rep-csv-caja')?.addEventListener('click', async () => {
      playTap();
      busyAction = 'caja';
      render();
      try {
        const d = await ensureCaja();
        const movs = d?.movimientos || [];
        const cur = getCurrencySymbol();
        const headers = [
          tr('Fecha', 'Data'),
          tr('ID Alumno', 'ID Allievo'),
          tr('Alumno', 'Allievo'),
          'Sede',
          'Tipo',
          tr(`Importe (${cur})`, `Importo (${cur})`),
          tr('Método', 'Metodo'),
          tr('Detalle', 'Dettaglio'),
          tr('Mes', 'Mese')
        ];
        const rows = movs.map((m) => [
          m.fecha,
          m.alumnoId ?? m.idAlumno ?? '',
          m.alumno,
          m.sede,
          m.tipo,
          m.importe,
          m.metodo,
          m.detalle,
          m.mesCompetencia ?? m.mes ?? ''
        ]);
        const todayStr = new Date().toISOString().slice(0, 10);
        downloadCsv(`chs_caja_movimientos_${todayStr}.csv`, headers, rows);
        playSuccess();
        ctx.toast(tr(`Exportados ${rows.length} movimientos.`, `Esportati ${rows.length} movimenti.`), 'ok');
      } catch (err) {
        playError();
        ctx.toast(err.message || tr('No se pudo exportar Caja.', 'Impossibile esportare Cassa.'), 'err');
      } finally {
        busyAction = '';
        render();
      }
    });

    container.querySelector('#rep-csv-alumnos')?.addEventListener('click', async () => {
      playTap();
      busyAction = 'alumnos';
      render();
      try {
        const d = await ensureStudents();
        const list = d?.students || [];
        const headers = [
          'ID',
          tr('Alumno', 'Allievo'),
          'Sede',
          'Turno',
          tr('Grado', 'Grado'),
          tr('Estado', 'Stato'),
          tr('Certificado OK', 'Certificato OK'),
          tr('Cuota Estado', 'Stato Quota'),
          tr('Próximo Cobro', 'Prossimo Rinnovo'),
          tr('Teléfono', 'Telefono')
        ];
        const rows = list.map((s) => [
          s.id,
          s.cognomeNome,
          s.sede,
          s.turno,
          s.grado,
          s.stato,
          s.certOk ? tr('SÍ', 'SÌ') : 'NO',
          s.cuotaEstado || '',
          s.cuotaProximoCobro || '',
          s.cellulare || ''
        ]);
        const todayStr = new Date().toISOString().slice(0, 10);
        downloadCsv(`chs_alumnos_${todayStr}.csv`, headers, rows);
        playSuccess();
        ctx.toast(tr(`Exportados ${rows.length} alumnos.`, `Esportati ${rows.length} allievi.`), 'ok');
      } catch (err) {
        playError();
        ctx.toast(err.message || tr('No se pudo exportar Alumnos.', 'Impossibile esportare Allievi.'), 'err');
      } finally {
        busyAction = '';
        render();
      }
    });

    container.querySelector('#rep-csv-volanteo')?.addEventListener('click', async () => {
      playTap();
      busyAction = 'volanteo';
      render();
      try {
        const list = await ensureVolanteo();
        const headers = [
          'ID',
          tr('Fecha', 'Data'),
          'Tipo',
          tr('Objetivo', 'Obiettivo'),
          'Zona',
          tr('Distancia (Km)', 'Distanza (Km)'),
          tr('Duración (Min)', 'Durata (Min)'),
          tr('Volantes', 'Volantini'),
          tr('Afiches', 'Locandine'),
          tr('Notas', 'Note')
        ];
        const rows = list.map((r) => [
          r.id,
          r.fecha,
          r.tipoObjetivo ?? (r.sede ? 'escuela' : ''),
          r.objetivo,
          r.zona ?? r.sede ?? '',
          r.distanciaKm ?? (r.distanciaM !== undefined ? Math.round((Number(r.distanciaM) / 1000) * 100) / 100 : ''),
          r.duracionMin ?? (r.duracionS !== undefined ? Math.round(Number(r.duracionS) / 60) : ''),
          r.volantes,
          r.afiches,
          r.notas
        ]);
        const todayStr = new Date().toISOString().slice(0, 10);
        downloadCsv(`chs_volanteo_${todayStr}.csv`, headers, rows);
        playSuccess();
        ctx.toast(tr(`Exportadas ${rows.length} rutas.`, `Esportati ${rows.length} percorsi.`), 'ok');
      } catch (err) {
        playError();
        ctx.toast(err.message || tr('No se pudo exportar Volanteo.', 'Impossibile esportare Volantinaggio.'), 'err');
      } finally {
        busyAction = '';
        render();
      }
    });

    container.querySelector('#rep-csv-examen')?.addEventListener('click', async () => {
      playTap();
      busyAction = 'examen';
      render();
      try {
        const d = await ensureExamen();
        if (!d) throw new Error(tr('No hay datos de examen disponibles.', 'Nessun dato esame disponibile.'));
        const res = downloadExamCsv(d, { isAsd: isFeatureEnabled('asdCompliance') });
        playSuccess();
        ctx.toast(
          tr(
            `Exportado examen (${res.candidatesCount} postulantes, ${res.expensesCount} gastos).`,
            `Esportato esame (${res.candidatesCount} candidati, ${res.expensesCount} spese).`
          ),
          'ok'
        );
      } catch (err) {
        playError();
        ctx.toast(err.message || tr('No se pudo exportar Examen.', 'Impossibile esportare Esame.'), 'err');
      } finally {
        busyAction = '';
        render();
      }
    });

    container.querySelector('#rep-refresh-btn')?.addEventListener('click', async () => {
      playTap();
      busyAction = 'refresh';
      render();
      try {
        await Promise.allSettled([ensureCaja(true), ensureStudents(true), ensureVolanteo(true), ensureExamen(true)]);
        playSuccess();
        ctx.toast(tr('Resumen actualizado.', 'Riepilogo aggiornato.'), 'ok');
      } finally {
        busyAction = '';
        render();
      }
    });

    container.querySelector('#rep-copy-summary')?.addEventListener('click', () => {
      playTap();
      const txt = container.querySelector('#rep-summary-text')?.value || '';
      copyToClipboard(txt, ctx, tr('Resumen ejecutivo', 'Riepilogo'));
    });
  }

  render();
  return {
    refresh: async () => render(),
    destroy: () => {}
  };
}
