import { callApi } from '../api.js';
import { getConfig, getModuleCache, getVolanteoRoutes, setModuleCache } from '../storage.js';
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
  const num = Number(n || 0);
  return `${num.toLocaleString('es-AR', { minimumFractionDigits: 0, maximumFractionDigits: 2 })} €`;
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

async function copyToClipboard(text, ctx, label = 'Texto') {
  if (!text) {
    ctx.toast('Configurá tu URL /exec en Ajustes (Modo En Vivo) para generar enlaces.', 'warn');
    return;
  }
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      playSuccess();
      ctx.toast(`${label} copiado.`, 'ok');
      return;
    }
  } catch (_) {}
  ctx.toast('No se pudo copiar automáticamente.', 'warn');
}

const PUBLIC_PAGES = [
  {
    page: 'prova_form',
    title: 'Reserva Clase de Prueba',
    desc: 'Formulario público para encuentro conoscitivo.',
    badge: 'Público',
    badgeClass: 'badge-green',
    waIntro: 'Ciao! Ecco il link per prenotare la lezione conoscitiva al Dojang CHUL HAK SAN:'
  },
  {
    page: 'iscrizione_form',
    title: 'Admisión e Inscripción ASD',
    desc: 'Solicitud oficial de socio + certificado médico.',
    badge: 'Público',
    badgeClass: 'badge-green',
    waIntro: 'Ciao! Ecco il link al modulo di iscrizione al Dojang CHUL HAK SAN:'
  },
  {
    page: 'esame',
    title: 'Tarjeta Digital Examen',
    desc: 'Información del próximo examen (sin precios).',
    badge: 'Tarjeta',
    badgeClass: 'badge-blue',
    waIntro: 'Ciao! Ti mando la scheda informativa del prossimo esame del Dojang CHUL HAK SAN:'
  },
  {
    page: 'esame_form',
    title: 'Inscripción a Examen',
    desc: 'Formulario oficial + Domanda PDF para convocados.',
    badge: 'Convocados',
    badgeClass: 'badge-blue',
    waIntro: 'Ciao! Ecco il modulo ufficiale per iscriversi al prossimo esame CHUL HAK SAN:'
  },
  {
    page: 'materiale',
    title: 'Catálogo de Material',
    desc: 'Doboks y protecciones con guía de talles.',
    badge: 'Catálogo',
    badgeClass: 'badge-blue',
    waIntro: 'Ciao! Qui puoi vedere il catalogo Dobok e protezioni del Dojang CHUL HAK SAN:'
  },
  {
    page: 'abbonamenti',
    title: 'Planes y Cuotas',
    desc: 'Tarjeta privada de packs y cuotas (compartir solo 1 a 1).',
    badge: 'Privado',
    badgeClass: 'badge-amber',
    waIntro: 'Ciao! Ti mando il riepilogo dei piani del Dojang CHUL HAK SAN:'
  }
];

export async function renderEnlacesView(container, ctx) {
  ctx.setSubtitle?.('Formularios y tarjetas en 1 toque');

  let bdayName = '';
  let bdaySede = "Paso Pa'Lante";

  function render() {
    const hasLiveUrl = Boolean(String(getConfig().apiUrl || '').trim());
    container.innerHTML = `
      ${
        !hasLiveUrl
          ? `<div class="alert-box alert-blue" style="margin-bottom:12px;">
               Modo Demo activo: conectá tu URL <code>/exec</code> en <strong>Ajustes</strong> (Modo En Vivo) para generar enlaces compartibles reales.
             </div>`
          : ''
      }

      <div class="card dobok-accent">
        <div class="card-header" style="margin-bottom:8px;">
          <div>
            <h3 class="card-title">Tarjeta Cumpleaños (sin edad)</h3>
            <p class="card-sub">Saludo CHS + enlace personalizado</p>
          </div>
          <span class="badge badge-gold">Birthday</span>
        </div>
        <div class="form-stack">
          <div class="grid-2">
            <div class="field">
              <label for="lnk-bday-name">Nombre del alumno</label>
              <input id="lnk-bday-name" type="text" placeholder="Ej. Lorenzo" value="${esc(bdayName)}">
            </div>
            <div class="field">
              <label for="lnk-bday-sede">Dojang / Sede</label>
              <select id="lnk-bday-sede">
                <option value="Paso Pa'Lante" ${bdaySede === "Paso Pa'Lante" ? 'selected' : ''}>Paso Pa'Lante</option>
                <option value="Panta Sport" ${bdaySede === 'Panta Sport' ? 'selected' : ''}>Panta Sport</option>
                <option value="Gold Star Gym" ${bdaySede === 'Gold Star Gym' ? 'selected' : ''}>Gold Star Gym</option>
              </select>
            </div>
          </div>
          <div style="display:flex;gap:8px;">
            <button type="button" id="lnk-bday-copy" class="btn btn-outline btn-sm" style="flex:1;">Copiar enlace</button>
            <button type="button" id="lnk-bday-wa" class="btn btn-success btn-sm" style="flex:1;">Enviar por WhatsApp</button>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-header" style="margin-bottom:6px;">
          <h3 class="card-title">Páginas y Formularios CHS</h3>
          <span class="badge badge-gray">${PUBLIC_PAGES.length}</span>
        </div>
        ${PUBLIC_PAGES.map(
          (p) => `
          <div class="list-item" style="align-items:flex-start;">
            <div style="min-width:0;flex:1;">
              <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                <strong>${esc(p.title)}</strong>
                <span class="badge ${p.badgeClass}">${esc(p.badge)}</span>
              </div>
              <div class="hint">${esc(p.desc)}</div>
            </div>
            <div style="display:flex;gap:6px;flex-shrink:0;">
              <button type="button" class="btn btn-outline btn-sm" data-copy-page="${esc(p.page)}">Copiar</button>
              <button type="button" class="btn btn-success btn-sm" data-wa-page="${esc(p.page)}">WA</button>
            </div>
          </div>
        `
        ).join('')}
      </div>
    `;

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
      const url = buildPublicWebAppUrl('birthday', { name: nameClean, sede: bdaySede });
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
        const meta = PUBLIC_PAGES.find((x) => x.page === page);
        const url = buildPublicWebAppUrl(page);
        if (!url) {
          ctx.toast('Configurá tu URL /exec en Ajustes (Modo En Vivo) para compartir enlaces.', 'warn');
          return;
        }
        const text = `${meta?.waIntro || 'Ecco il link CHUL HAK SAN:'}\n🔗 ${url}\nUn abbraccio grande!`;
        window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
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
  ctx.setSubtitle?.('Exportación CSV y resumen');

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
    const totalCaja = cajaData ? fmtEur(cajaData.totalDisponible) : 'sin cargar';
    const ef = cajaData ? fmtEur(cajaData.cuentas?.['Efectivo']) : '—';
    const asd = cajaData ? fmtEur(cajaData.cuentas?.['Cuenta ASD']) : '—';
    const bco = cajaData ? fmtEur(cajaData.cuentas?.['Banco Personal']) : '—';
    const venc = cajaData?.cuotasAlertas?.vencidos?.length ?? '—';
    const mes = cajaData?.cuotasAlertas?.esteMes?.length ?? '—';

    const stuList = stuData?.students || [];
    const certPend = stuList.filter((s) => !s.certOk).length;
    const trialsPend = (stuData?.pendingTrials || []).filter((t) => t.stato === 'Prenotata').length;

    const rList = Array.isArray(routes) ? routes : [];
    const vol = rList.reduce((s, r) => s + Number(r.volantes || 0), 0);
    const af = rList.reduce((s, r) => s + Number(r.afiches || 0), 0);

    return [
      `📊 Resumen CHS (${todayStr})`,
      `• Caja disponible: ${totalCaja} (Efectivo ${ef} · ASD ${asd} · Banco ${bco})`,
      `• Cuotas alerta: ${venc} vencidas · ${mes} este mes`,
      `• Alumnos: ${stuList.length} activos · Certificados pend.: ${certPend} · Pruebas pend.: ${trialsPend}`,
      `• Volanteo GPS: ${rList.length} rutas · ${vol} volantes · ${af} afiches`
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
            <h3 class="card-title">Exportar Planillas (.CSV)</h3>
            <p class="card-sub">Compatible con Excel / Google Sheets (UTF-8)</p>
          </div>
          <span class="badge badge-blue">Local + Live</span>
        </div>
        <div class="form-stack">
          <button type="button" id="rep-csv-caja" class="btn btn-outline" ${busyAction ? 'disabled' : ''}>
            ${busyAction === 'caja' ? 'Generando...' : 'Exportar Caja y Movimientos (.csv)'}
          </button>
          <button type="button" id="rep-csv-alumnos" class="btn btn-outline" ${busyAction ? 'disabled' : ''}>
            ${busyAction === 'alumnos' ? 'Generando...' : 'Exportar Alumnos y Alertas (.csv)'}
          </button>
          <button type="button" id="rep-csv-volanteo" class="btn btn-outline" ${busyAction ? 'disabled' : ''}>
            ${busyAction === 'volanteo' ? 'Generando...' : 'Exportar Volanteo GPS (.csv)'}
          </button>
        </div>
      </div>

      <div class="card">
        <div class="card-header" style="margin-bottom:8px;">
          <div>
            <h3 class="card-title">Resumen Ejecutivo</h3>
            <p class="card-sub">Listo para pegar en Notas o WhatsApp</p>
          </div>
          <button type="button" id="rep-refresh-btn" class="btn btn-ghost btn-sm" ${busyAction ? 'disabled' : ''}>Actualizar</button>
        </div>
        <textarea id="rep-summary-text" class="wa-textarea" rows="6" readonly>${esc(summaryText)}</textarea>
        <button type="button" id="rep-copy-summary" class="btn btn-primary" style="width:100%;margin-top:10px;">
          Copiar resumen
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
        const headers = ['Fecha', 'ID Alumno', 'Alumno', 'Sede', 'Tipo', 'Importe (€)', 'Metodo', 'Detalle', 'Mes'];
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
        ctx.toast(`Exportados ${rows.length} movimientos.`, 'ok');
      } catch (err) {
        playError();
        ctx.toast(err.message || 'No se pudo exportar Caja.', 'err');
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
        const headers = ['ID', 'Alumno', 'Sede', 'Turno', 'Grado', 'Estado', 'Certificado OK', 'Cuota Estado', 'Próximo Cobro', 'Teléfono'];
        const rows = list.map((s) => [
          s.id,
          s.cognomeNome,
          s.sede,
          s.turno,
          s.grado,
          s.stato,
          s.certOk ? 'SÍ' : 'NO',
          s.cuotaEstado || '',
          s.cuotaProximoCobro || '',
          s.cellulare || ''
        ]);
        const todayStr = new Date().toISOString().slice(0, 10);
        downloadCsv(`chs_alumnos_${todayStr}.csv`, headers, rows);
        playSuccess();
        ctx.toast(`Exportados ${rows.length} alumnos.`, 'ok');
      } catch (err) {
        playError();
        ctx.toast(err.message || 'No se pudo exportar Alumnos.', 'err');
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
        const headers = ['ID', 'Fecha', 'Tipo', 'Objetivo', 'Zona', 'Distancia (Km)', 'Duración (Min)', 'Volantes', 'Afiches', 'Notas'];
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
        ctx.toast(`Exportadas ${rows.length} rutas.`, 'ok');
      } catch (err) {
        playError();
        ctx.toast(err.message || 'No se pudo exportar Volanteo.', 'err');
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
        ctx.toast('Resumen actualizado.', 'ok');
      } finally {
        busyAction = '';
        render();
      }
    });

    container.querySelector('#rep-copy-summary')?.addEventListener('click', () => {
      playTap();
      const txt = container.querySelector('#rep-summary-text')?.value || '';
      copyToClipboard(txt, ctx, 'Resumen ejecutivo');
    });
  }

  render();
  return {
    refresh: async () => render(),
    destroy: () => {}
  };
}
