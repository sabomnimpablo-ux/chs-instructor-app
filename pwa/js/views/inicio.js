import { callApi } from '../api.js';
import { tr } from '../i18n.js';
import { formatMoney, getProfile, isFeatureEnabled, isUsted } from '../profile.js';
import { getModuleCache, setModuleCache } from '../storage.js';
import { playTap } from '../sound.js';
import { detectDuplicatePairs } from '../studentDuplicates.js';
import { buildChsMessage, waHref } from '../whatsapp.js';

function esc(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildFallbackInicioData() {
  const att = getModuleCache('attendance')?.data;
  const caja = getModuleCache('caja')?.data;
  const stu = getModuleCache('students')?.data;
  const ex = getModuleCache('examen')?.data;

  const grp = (att?.groups || []).find((g) => g.id === att?.suggestedGroupId) || att?.groups?.[0] || null;
  const alertas = caja?.cuotasAlertas || {};
  const activeStudentsCount = Array.isArray(stu?.students)
    ? stu.students.filter((s) => !s.archived && String(s.estado || '').toLowerCase() !== 'baja').length
    : null;

  return {
    _fallback: true,
    serverDate: att?.serverDate || new Date().toISOString().slice(0, 10),
    suggestedGroup: grp ? { id: grp.id, label: grp.label, sede: grp.sede } : null,
    birthdaysToday: [],
    calendarToday: [],
    cajaResumen: {
      totalDisponible: caja?.totalDisponible ?? null
    },
    cuotasCounts: {
      vencidos: (alertas.vencidos || []).length,
      esteMes: (alertas.esteMes || []).length,
      proximoMes: (alertas.proximoMes || []).length
    },
    pendingTrialsCount: (stu?.pendingTrials || []).filter((t) =>
      ['prenotata', 'reservada'].includes(String(t.stato || '').toLowerCase())
    ).length,
    activeStudentsCount,
    nextExamen: ex?.evento
      ? {
          fecha: ex.evento.fecha,
          evento: ex.evento.evento,
          sede: ex.evento.sede,
          pagados: ex.totales?.pagados || 0,
          totalCandidatos: ex.totales?.totalCandidatos || 0
        }
      : null
  };
}

function formatShortDate(iso) {
  const parts = String(iso || '').split('-');
  if (parts.length !== 3) return iso || '';
  return `${parts[2]}/${parts[1]}`;
}

export async function renderInicioView(container, ctx) {
  const profile = getProfile();
  const usted = isUsted();
  let destroyed = false;
  const isAlive = () => !destroyed && (ctx.isActive ? ctx.isActive() : true);
  let hoyData = getModuleCache('hoy')?.data || buildFallbackInicioData();

  function render(data, notice = '') {
    if (!isAlive()) return;
    const grp = data?.suggestedGroup || null;
    const bdays = Array.isArray(data?.birthdaysToday) ? data.birthdaysToday : [];
    const cal = Array.isArray(data?.calendarToday) ? data.calendarToday : [];
    const caja = data?.cajaResumen || {};
    const cuo = data?.cuotasCounts || {};
    const nextEx = data?.nextExamen || null;
    const pendingTrials = Number(data?.pendingTrialsCount || 0);
    const vencidos = Number(cuo.vencidos || 0);
    const esteMes = Number(cuo.esteMes || 0);

    const stuCache = getModuleCache('students')?.data;
    const activeCount = Array.isArray(stuCache?.students)
      ? stuCache.students.length
      : data?.activeStudentsCount;

    const showMendoza = isFeatureEnabled('mendozaRed') || isFeatureEnabled('redGlobal');
    const mendozaLabel = profile.networkView?.tabTitle || (profile.role === 'master' ? 'Red Global' : 'Mendoza');

    const dateLabel = formatShortDate(data?.serverDate);
    ctx.setSubtitle?.(
      grp?.label
        ? `${dateLabel ? `${dateLabel} · ` : ''}${grp.label}`
        : tr('Taekwon-Do Chul Hak San · ITFU', 'Taekwon-Do Chul Hak San · ITFU')
    );

    const greetingTitle = usted
      ? `Bienvenido, ${esc(profile.displayName || 'Sabomnim')}`
      : tr(`Hola, ${esc(profile.shortName || profile.displayName || 'Sabonim')}`, `Ciao, ${esc(profile.shortName || profile.displayName || 'Sabonim')}`);

    const greetingSub = usted
      ? 'Elija qué operación desea realizar ahora.'
      : tr('¿Qué querés hacer ahora?', 'Cosa vuoi fare adesso?');

    const cajaSub =
      caja.totalDisponible !== null && caja.totalDisponible !== undefined && !data?._fallback
        ? formatMoney(caja.totalDisponible)
        : tr('Cuotas y gastos', 'Quote e spese');

    const alumnosSub =
      activeCount !== null && activeCount !== undefined
        ? `${activeCount} ${tr('en ficha', 'attivi')}${pendingTrials > 0 ? ` · ${pendingTrials} ${tr('pruebas', 'prove')}` : ''}`
        : pendingTrials > 0
          ? `${pendingTrials} ${tr('clases de prueba', 'prove in attesa')}`
          : tr('Fichas y carga rápida', 'Schede e carica rapida');

    const alertRows = [];
    const dupPairs = Array.isArray(stuCache?.students) ? detectDuplicatePairs(stuCache.students) : [];
    if (dupPairs.length > 0) {
      const dupTxt =
        dupPairs.length === 1
          ? tr('1 posible alumno duplicado', '1 possibile allievo duplicato')
          : `${dupPairs.length} ${tr('posibles alumnos duplicados', 'possibili allievi duplicati')}`;
      alertRows.push(`
        <button type="button" class="home-alert-row" data-home-nav="info">
          <div class="home-alert-main">
            <span class="home-alert-dot is-warn"></span>
            <span class="home-alert-text">${esc(dupTxt)}</span>
          </div>
          <span class="home-alert-cta">${tr('Revisar', 'Controlla')} ›</span>
        </button>
      `);
    }

    if (vencidos > 0 || esteMes > 0) {
      const vencLbl = vencidos === 1 ? tr('cuota vencida', 'quota scaduta') : tr('cuotas vencidas', 'quote scadute');
      const mesLbl = esteMes === 1 ? tr('cuota por vencer', 'quota in scadenza') : tr('cuotas por vencer', 'quote in scadenza');
      const txt =
        vencidos > 0
          ? `${vencidos} ${vencLbl}${esteMes > 0 ? ` · ${esteMes} ${tr('por vencer', 'in scadenza')}` : ''}`
          : `${esteMes} ${mesLbl}`;
      alertRows.push(`
        <button type="button" class="home-alert-row" data-home-nav="caja">
          <div class="home-alert-main">
            <span class="home-alert-dot is-warn"></span>
            <span class="home-alert-text">${esc(txt)}</span>
          </div>
          <span class="home-alert-cta">${tr('Ver Caja', 'Vedi Cassa')} ›</span>
        </button>
      `);
    }

    if (pendingTrials > 0) {
      const trialLbl = pendingTrials === 1 ? tr('clase de prueba reservada', 'prova prenotata') : tr('clases de prueba reservadas', 'prove prenotate');
      alertRows.push(`
        <button type="button" class="home-alert-row" data-home-nav="info">
          <div class="home-alert-main">
            <span class="home-alert-dot is-accent"></span>
            <span class="home-alert-text">${pendingTrials} ${trialLbl}</span>
          </div>
          <span class="home-alert-cta">${tr('Ver', 'Vedi')} ›</span>
        </button>
      `);
    }

    if (nextEx?.fecha) {
      alertRows.push(`
        <button type="button" class="home-alert-row" data-home-nav="examen">
          <div class="home-alert-main">
            <span class="home-alert-dot is-gold"></span>
            <span class="home-alert-text">${tr('Próximo examen', 'Prossimo esame')}: ${esc(nextEx.fecha)} (${Number(nextEx.pagados || 0)}/${Number(nextEx.totalCandidatos || 0)})</span>
          </div>
          <span class="home-alert-cta">${tr('Abrir', 'Apri')} ›</span>
        </button>
      `);
    }

    if (showMendoza) {
      alertRows.push(`
        <button type="button" class="home-alert-row" data-home-nav="mendoza">
          <div class="home-alert-main">
            <span class="home-alert-dot is-ok"></span>
            <span class="home-alert-text">${esc(mendozaLabel)}: ${tr('Red en vivo, Cobros y Alias', 'Rete live, Dati incasso e Istruttori')}</span>
          </div>
          <span class="home-alert-cta">${tr('Abrir', 'Apri')} ›</span>
        </button>
      `);
    }

    if (cal.length > 0) {
      const firstEv = cal[0];
      alertRows.push(`
        <button type="button" class="home-alert-row" id="home-open-hoy-cal">
          <div class="home-alert-main">
            <span class="home-alert-dot"></span>
            <span class="home-alert-text">${tr('Agenda hoy', 'Agenda oggi')}: ${esc(firstEv.title)}${cal.length > 1 ? ` (+${cal.length - 1})` : ''}</span>
          </div>
          <span class="home-alert-cta">${tr('Agenda', 'Agenda')} ›</span>
        </button>
      `);
    }

    container.innerHTML = `
      <div class="home-wrap">
        <div class="home-greeting">
          <h3 class="home-greeting-title">${greetingTitle}</h3>
          <p class="home-greeting-sub">${greetingSub}</p>
        </div>

        ${notice ? `<div class="alert-box alert-amber" style="margin-bottom:12px;">${esc(notice)}</div>` : ''}

        <div class="home-grid">
          <button type="button" class="home-tile home-tile-hero" data-home-nav="asistencia">
            <div class="home-tile-icon is-hero">
              <svg class="topbar-svg" viewBox="0 0 24 24"><path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>
            </div>
            <div class="home-tile-copy">
              <strong class="home-tile-title">${tr('Tomar Lista', 'Prendi Presenze')}</strong>
              <span class="home-tile-sub">${esc(grp?.label || tr('Asistencia de hoy', 'Appello di oggi'))}</span>
            </div>
          </button>

          <button type="button" class="home-tile" data-home-nav="caja">
            <div class="home-tile-icon is-green">
              <svg class="topbar-svg" viewBox="0 0 24 24"><rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20"/><path d="M6 15h4"/></svg>
            </div>
            <div class="home-tile-copy">
              <strong class="home-tile-title">${tr('Cobrar Cuota', 'Incassa Quota')}</strong>
              <span class="home-tile-sub tnum">${esc(cajaSub)}</span>
            </div>
          </button>

          <button type="button" class="home-tile" data-home-nav="info">
            <div class="home-tile-icon">
              <svg class="topbar-svg" viewBox="0 0 24 24"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>
            </div>
            <div class="home-tile-copy">
              <strong class="home-tile-title">${tr('Mis Alumnos', 'I Miei Allievi')}</strong>
              <span class="home-tile-sub">${esc(alumnosSub)}</span>
            </div>
          </button>

          <button type="button" class="home-tile" data-home-nav="ia">
            <div class="home-tile-icon is-accent">
              <svg class="topbar-svg" viewBox="0 0 24 24"><path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="23"/><line x1="8" y1="23" x2="16" y2="23"/></svg>
            </div>
            <div class="home-tile-copy">
              <strong class="home-tile-title">${tr('Dictar / Foto IA', 'Detta / Foto IA')}</strong>
              <span class="home-tile-sub">${tr('Voz, foto o Excel', 'Voce, foto o Excel')}</span>
            </div>
          </button>
        </div>

        ${
          bdays.length > 0
            ? `<div class="card home-panel">
                <div class="home-panel-head">
                  <strong>${tr('Cumpleaños de hoy', 'Compleanni di oggi')} (${bdays.length})</strong>
                </div>
                ${bdays
                  .map((b) => {
                    const wa = waHref(b.cellulare, buildChsMessage('cumpleanos', { nome: b.nome, sede: b.sede }));
                    return `
                      <div class="home-bday-row">
                        <div class="min-w-0">
                          <strong>${esc(b.nome)}</strong>
                          <div class="hint">${esc(b.sede || '')}</div>
                        </div>
                        ${wa ? `<a href="${esc(wa)}" target="_blank" rel="noopener" class="btn btn-success btn-sm">${tr('Saludar', 'Auguri')}</a>` : ''}
                      </div>
                    `;
                  })
                  .join('')}
              </div>`
            : ''
        }

        <div class="card dobok-accent home-panel">
          <div class="home-panel-head">
            <strong>${tr('Para revisar hoy', 'Da controllare oggi')}</strong>
            <button type="button" id="home-open-hoy-btn" class="home-panel-link">${tr('Ver todo Hoy ›', 'Dettaglio Oggi ›')}</button>
          </div>
          ${
            alertRows.length
              ? `<div class="home-alerts-list">${alertRows.join('')}</div>`
              : `<p class="hint" style="margin:6px 0 2px;">${tr('Todo al día por hoy. Podés ir directo a tu clase.', 'Tutto aggiornato per oggi. Puoi andare direttamente a lezione.')}</p>`
          }
        </div>
      </div>
    `;

    container.querySelectorAll('[data-home-nav]').forEach((btn) => {
      btn.addEventListener('click', () => {
        playTap();
        const target = btn.getAttribute('data-home-nav');
        if (target) ctx.navigateTo?.(target);
      });
    });

    container.querySelector('#home-open-hoy-btn')?.addEventListener('click', () => {
      playTap();
      ctx.openHoy?.();
    });

    container.querySelector('#home-open-hoy-cal')?.addEventListener('click', () => {
      playTap();
      ctx.openHoy?.();
    });
  }

  async function load(showToast = false) {
    render(hoyData);
    try {
      const res = await callApi('PWA_GET_HOY', {});
      if (!isAlive()) return;
      hoyData = res.data;
      setModuleCache('hoy', hoyData);
      render(hoyData);
      if (showToast) ctx.toast(tr('Inicio actualizado.', 'Home aggiornata.'), 'ok');
    } catch (err) {
      if (!isAlive()) return;
      if (err.errorCode === 'UNKNOWN_ACTION') {
        hoyData = buildFallbackInicioData();
        render(hoyData);
      } else if (err.isNetworkError) {
        render(hoyData, tr('Sin señal: mostrando datos desde caché local.', 'Offline: dati dalla cache locale.'));
      }
    }
  }

  await load(false);

  return {
    refresh: () => load(true),
    destroy: () => {
      destroyed = true;
    }
  };
}
