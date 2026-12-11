import { callApi } from '../api.js';
import { tr } from '../i18n.js';
import { formatMoney, getCurrencySymbol, getProfile, isCloudflareBackendUrl, isFeatureEnabled, isUsted } from '../profile.js';
import { getConfig, getModuleCache, getSession, getVolanteoRoutes, setModuleCache, setSession } from '../storage.js';
import { playError, playSuccess, playTap } from '../sound.js';
import { buildChsMessage, buildPublicWebAppUrl } from '../whatsapp.js';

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

function csvCell(val) {
  let s = String(val ?? '').replace(/\r?\n/g, ' ');
  if (/^[=+\-@]/.test(s)) s = "'" + s;
  return `"${s.replace(/"/g, '""')}"`;
}

function downloadCsv(filename, headers, rows) {
  const lines = [
    headers.map(csvCell).join(','),
    ...rows.map((r) => r.map(csvCell).join(','))
  ];
  const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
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
    desc: 'Enlace sin fotos para que tus alumnos pidan Dobok, protecciones e indumentaria.',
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
  const usted = isUsted();
  const showInstructorInvite = isFeatureEnabled('instructorInviteLink');
  const showStudentLinks = isFeatureEnabled('studentPublicLinks');
  const hasCatalog = isFeatureEnabled('catalogAr') || isFeatureEnabled('catalogLocalEur');
  const isEur = profile.currency === 'EUR';
  const sedesOpts = isAr ? resolveDynamicSedes() : ["Paso Pa'Lante", 'Panta Sport', 'Gold Star Gym'];
  const pagesList = isAr
    ? PUBLIC_PAGES_AR
        .filter((item) => hasCatalog || item.page !== 'catalogo')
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
          if (item.page === 'cuotas') return { ...item, title: 'Planes y Cuotas (EUR)' };
          if (item.page === 'catalogo') {
            return {
              ...item,
              title: 'Catálogo de Material (€)',
              desc: 'Doboks ITFU con calculador de talles y tus protecciones editables en EUR.'
            };
          }
          return item;
        })
    : getPublicPagesIt();
  const bdayPage = isAr ? 'cumple' : 'birthday';

  if (showInstructorInvite && isCloudflareBackendUrl() && !profile.inviteCode) {
    try {
      const pRes = await callApi('PWA_GET_PROFILE', {});
      if (pRes?.data?.profile) {
        const curSess = getSession();
        if (curSess) setSession({ ...curSess, profile: pRes.data.profile });
        profile = getProfile();
      }
    } catch (_) {}
  }

  let bdayName = '';
  let bdaySede = sedesOpts[0] || 'Dojang CHUL HAK SAN';
  let busyPdfKey = '';
  const showArezzoPdfs = !isCloudflareBackendUrl() && !isAr;

  function buildInstructorInviteUrl() {
    const rawApi = String(getConfig().apiUrl || '').trim();
    if (!isCloudflareBackendUrl(rawApi) || !profile.inviteCode) return '';
    try {
      const origin = new URL(rawApi).origin;
      const slug = profile.publicSlug || profile.userId;
      return `${origin}/f/${encodeURIComponent(slug)}/alta_instructor?k=${encodeURIComponent(profile.inviteCode)}`;
    } catch (_) {
      return '';
    }
  }

  function render() {
    const hasLiveUrl = Boolean(String(getConfig().apiUrl || '').trim());
    const inviteUrl = showInstructorInvite ? buildInstructorInviteUrl() : '';
    container.innerHTML = `
      ${
        !hasLiveUrl
          ? `<div class="alert-box alert-blue" style="margin-bottom:12px;">
               ${tr('Modo Demo activo: conectá tu servidor en <strong>Ajustes</strong> (Modo En Vivo) para generar enlaces compartibles reales.', 'Modalità Demo attiva: collega il server in <strong>Impostazioni</strong> (Live) per generare link reali.')}
             </div>`
          : ''
      }

      ${
        showInstructorInvite
          ? `<div class="card dobok-accent">
               <div class="card-header" style="margin-bottom:8px;">
                 <div>
                   <h3 class="card-title">Enlace para Instructores (Alta y Salones)</h3>
                   <p class="card-sub">Cargan ficha, Dojangs, turnos, alumnos base y se arma su App + enlace propio.</p>
                 </div>
                 <span class="badge badge-gold">Privado ?k=</span>
               </div>
               <div class="alert-box alert-blue" style="margin-bottom:10px;word-break:break-all;font-size:0.78rem;">
                 ${inviteUrl ? esc(inviteUrl) : 'Enlace disponible al iniciar sesión en Red CHS.'}
               </div>
               <div style="display:flex;gap:6px;flex-wrap:wrap;">
                 ${inviteUrl ? `<a href="${esc(inviteUrl)}" target="_blank" rel="noopener" class="btn btn-outline btn-sm" style="flex:1;">Abrir</a>` : ''}
                 <button type="button" id="lnk-inst-copy" class="btn btn-outline btn-sm" style="flex:1;">Copiar enlace</button>
                 <button type="button" id="lnk-inst-wa" class="btn btn-success btn-sm" style="flex:1;">Enviar por WA</button>
                 <button type="button" id="lnk-inst-rotate" class="btn btn-outline btn-sm">Rotar código</button>
               </div>
             </div>`
          : ''
      }

      ${
        !showStudentLinks
          ? `<div class="card">
               <div class="card-header" style="margin-bottom:6px;">
                 <div>
                   <h3 class="card-title">Gestión exclusiva de Instructores</h3>
                   <p class="card-sub">En tu perfil de Dirección de Línea Argentina solo ves el enlace de instructores (los enlaces de tus alumnos siguen en tu acceso de Arezzo).</p>
                 </div>
               </div>
               <button type="button" id="lnk-go-mendoza" class="btn btn-primary" style="width:100%;">Ir a Red Mendoza (Ver Instructores)</button>
             </div>`
          : `
      <div class="card dobok-accent">
        <div class="card-header" style="margin-bottom:8px;">
          <div>
            <h3 class="card-title">${tr('Tarjeta Cumpleaños (sin edad)', 'Scheda Compleanno (senza età)')}</h3>
            <p class="card-sub">${tr('Saludo CHS + enlace personalizado', 'Auguri CHS + link personalizzato')}</p>
          </div>
          <span class="badge badge-gold">${tr('Cumple', 'Auguri')}</span>
        </div>
        <div class="form-stack">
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
          <div style="display:flex;gap:8px;">
            <button type="button" id="lnk-bday-copy" class="btn btn-outline btn-sm" style="flex:1;">${tr('Copiar enlace', 'Copia link')}</button>
            <button type="button" id="lnk-bday-wa" class="btn btn-success btn-sm" style="flex:1;">${tr('Enviar por WhatsApp', 'Invia su WhatsApp')}</button>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-header" style="margin-bottom:6px;">
          <h3 class="card-title">${isAr ? 'Enlaces Públicos Argentina' : tr('Páginas y Formularios CHS', 'Pagine e Moduli CHS')}</h3>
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
              ${url && isAr ? `<a href="${esc(url)}" target="_blank" rel="noopener" class="btn btn-outline btn-sm">${tr('Abrir', 'Apri')}</a>` : ''}
              <button type="button" class="btn btn-outline btn-sm" data-copy-page="${esc(p.page)}">${tr('Copiar', 'Copia')}</button>
              <button type="button" class="btn btn-success btn-sm" data-wa-page="${esc(p.page)}">WA</button>
            </div>
          </div>
        `;
          })
          .join('')}
      </div>

      ${
        showArezzoPdfs
          ? `<div class="card dobok-accent">
               <div class="card-header" style="margin-bottom:8px;">
                 <div>
                   <h3 class="card-title">${tr('Cartas Informativas PDF (IT)', 'Lettere Informative PDF (IT)')}</h3>
                   <p class="card-sub">${tr('Descarga directa desde Drive oficial del Dojang.', 'Scaricamento diretto dal Drive ufficiale del Dojang.')}</p>
                 </div>
                 <span class="badge badge-blue">PDF</span>
               </div>
               <div class="form-stack">
                 <button type="button" id="lnk-pdf-medico" class="btn btn-outline" data-drive-pdf="lettera_medico" ${busyPdfKey ? 'disabled' : ''}>
                   ${busyPdfKey === 'lettera_medico' ? tr('Descargando PDF...', 'Scaricamento PDF...') : '🩺 Lettera Medico Curante (PDF)'}
                 </button>
                 <button type="button" id="lnk-pdf-famiglie" class="btn btn-outline" data-drive-pdf="lettera_famiglie" ${busyPdfKey ? 'disabled' : ''}>
                   ${busyPdfKey === 'lettera_famiglie' ? tr('Descargando PDF...', 'Scaricamento PDF...') : '👨‍👩‍👧 Lettera Famiglie (PDF)'}
                 </button>
               </div>
             </div>`
          : ''
      }`
      }
    `;

    container.querySelector('#lnk-inst-copy')?.addEventListener('click', () => {
      playTap();
      copyToClipboard(buildInstructorInviteUrl(), ctx, 'Enlace de instructores');
    });

    container.querySelector('#lnk-inst-wa')?.addEventListener('click', () => {
      playTap();
      const url = buildInstructorInviteUrl();
      if (!url) {
        ctx.toast('Iniciá sesión en Red CHS para compartir el enlace.', 'warn');
        return;
      }
      const msg = usted
        ? `Estimado/a, le comparto el enlace de Red CHS Argentina para registrar o actualizar sus salones, Dojangs, horarios y activar su App CHS:\n🔗 ${url}\n¡Saludos cordiales!`
        : `¡Hola! Te paso el enlace oficial de Red CHS Argentina para cargar o actualizar tus salones/Dojangs, turnos y armar tu App CHS + enlace para alumnos:\n🔗 ${url}\nCualquier duda avisame. ¡Un abrazo! 🥋`;
      window.open(`https://wa.me/?text=${encodeURIComponent(msg)}`, '_blank', 'noopener');
    });

    container.querySelector('#lnk-inst-rotate')?.addEventListener('click', async () => {
      playTap();
      if (!window.confirm('¿Querés generar un nuevo código privado? El enlace anterior dejará de funcionar.')) return;
      try {
        const res = await callApi('PWA_ADMIN_ROTATE_INVITE_CODE', {});
        const nextCode = res?.data?.inviteCode || '';
        const curSess = getSession();
        if (curSess?.profile && nextCode) {
          setSession({ ...curSess, profile: { ...curSess.profile, inviteCode: nextCode } });
          profile = getProfile();
        }
        playSuccess();
        ctx.toast('Código privado renovado.', 'ok');
        render();
      } catch (err) {
        playError();
        ctx.toast(err.message || 'No se pudo rotar el código.', 'err');
      }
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
  return {
    refresh: async () => render(),
    destroy: () => {}
  };
}

export async function renderReportesView(container, ctx) {
  ctx.setSubtitle?.(tr('Exportación CSV y resumen', 'Esportazione CSV e riepilogo'));

  let busyAction = '';

  async function ensureCaja() {
    const cached = getModuleCache('caja')?.data;
    if (cached) return cached;
    const res = await callApi('PWA_GET_CAJA', {});
    if (res?.data) setModuleCache('caja', res.data);
    return res?.data || null;
  }

  async function ensureStudents() {
    const cached = getModuleCache('students')?.data;
    if (cached) return cached;
    const res = await callApi('PWA_GET_STUDENTS', { includeInactive: false });
    if (res?.data) setModuleCache('students', res.data);
    return res?.data || null;
  }

  async function ensureVolanteo() {
    const local = getVolanteoRoutes();
    if (Array.isArray(local) && local.length) return local;
    try {
      const res = await callApi('PWA_GET_VOLANTEO', {});
      return res?.data?.routes || [];
    } catch (_) {
      return [];
    }
  }

  function buildExecutiveText(cajaData, stuData, routes) {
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

    return [
      `📊 ${tr('Resumen CHS', 'Riepilogo CHS')} (${todayStr})`,
      `• ${tr('Caja disponible:', 'Cassa disponibile:')} ${totalCaja}${accEntries ? ` (${accEntries})` : ''}`,
      `• ${tr('Cuotas alerta:', 'Avvisi quote:')} ${venc} ${tr('vencidas', 'scadute')} · ${mes} ${tr('este mes', 'questo mese')}`,
      `• ${tr('Alumnos:', 'Allievi:')} ${stuList.length} ${tr('activos', 'attivi')}${isFeatureEnabled('asdCompliance') ? ` · ${tr('Certificados pend.:', 'Certificati manc.:')} ${certPend}` : ''} · ${tr('Pruebas pend.:', 'Prove in attesa:')} ${trialsPend}`,
      `• ${tr('Volanteo GPS:', 'Volantinaggio GPS:')} ${rList.length} ${tr('rutas', 'percorsi')} · ${vol} ${tr('volantes', 'volantini')} · ${af} ${tr('afiches', 'locandine')}`
    ].join('\n');
  }

  function render() {
    const cajaCache = getModuleCache('caja')?.data || null;
    const stuCache = getModuleCache('students')?.data || null;
    const volRoutes = getVolanteoRoutes();
    const summaryText = buildExecutiveText(cajaCache, stuCache, volRoutes);

    container.innerHTML = `
      <div class="card dobok-accent">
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
          m.alumnoId,
          m.alumno,
          m.sede,
          m.tipo,
          m.importe,
          m.metodo,
          m.detalle,
          m.mesCompetencia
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
          r.tipoObjetivo,
          r.objetivo,
          r.zona,
          r.distanciaKm,
          r.duracionMin,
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

    container.querySelector('#rep-refresh-btn')?.addEventListener('click', async () => {
      playTap();
      busyAction = 'refresh';
      render();
      try {
        await Promise.allSettled([ensureCaja(), ensureStudents(), ensureVolanteo()]);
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
