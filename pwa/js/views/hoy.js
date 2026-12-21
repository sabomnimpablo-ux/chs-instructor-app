import { callApi } from '../api.js';
import { tr } from '../i18n.js';
import { formatMoney, getProfile, isUsted } from '../profile.js';
import { getModuleCache, setModuleCache } from '../storage.js';
import { playTap } from '../sound.js';
import { buildChsMessage, waHref } from '../whatsapp.js';

function esc(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function waBirthdayHref(b) {
  return waHref(b.cellulare, buildChsMessage('cumpleanos', { nome: b.nome, sede: b.sede }));
}

function buildFallbackHoyFromCaches() {
  const att = getModuleCache('attendance')?.data;
  const caja = getModuleCache('caja')?.data;
  const stu = getModuleCache('students')?.data;
  const ex = getModuleCache('examen')?.data;

  const grp = (att?.groups || []).find((g) => g.id === att?.suggestedGroupId) || att?.groups?.[0] || null;
  const alertas = caja?.cuotasAlertas || {};

  return {
    _fallback: true,
    serverDate: att?.serverDate || new Date().toISOString().slice(0, 10),
    suggestedGroup: grp ? { id: grp.id, label: grp.label, sede: grp.sede } : null,
    birthdaysToday: [],
    birthdaysMonth: Array.isArray(stu?.birthdaysMonth) ? stu.birthdaysMonth : [],
    calendarToday: [],
    cajaResumen: {
      totalDisponible: caja?.totalDisponible ?? 0
    },
    cuotasCounts: {
      vencidos: (alertas.vencidos || []).length,
      esteMes: (alertas.esteMes || []).length,
      proximoMes: (alertas.proximoMes || []).length
    },
    pendingTrialsCount: (stu?.pendingTrials || []).filter((t) => ['prenotata', 'reservada'].includes(String(t.stato || '').toLowerCase())).length,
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

export async function openHoyModal(ctx) {
  const profile = getProfile();
  const usted = isUsted();
  let hoyData = getModuleCache('hoy')?.data || buildFallbackHoyFromCaches();

  function renderModalContent(data, note = '') {
    const grp = data.suggestedGroup;
    const bdays = data.birthdaysToday || [];
    const bdaysMonth = Array.isArray(data.birthdaysMonth) ? data.birthdaysMonth : [];
    const cal = data.calendarToday || [];
    const caja = data.cajaResumen || {};
    const cuo = data.cuotasCounts || {};
    const nextEx = data.nextExamen;

    const html = `
      <div class="form-stack">
        ${
          usted
            ? `<div class="alert-box alert-blue">Bienvenido, <strong>${esc(profile.displayName)}</strong>. Su resumen operativo de hoy:</div>`
            : ''
        }
        ${note ? `<div class="alert-box alert-amber">${esc(note)}</div>` : ''}

        <div class="card dobok-accent" style="margin-bottom:0;">
          <div class="hero-label">${tr('Turno sugerido hoy', 'Turno suggerito oggi')} (${esc(data.serverDate || '—')})</div>
          <strong style="display:block;font-size:1rem;margin:4px 0 10px;">
            ${grp ? esc(grp.label) : tr('Sin turno sugerido', 'Nessun turno suggerito')}
          </strong>
          <button type="button" id="hoy-go-lista" class="btn btn-primary btn-sm" style="width:100%;">
            ${tr('Ir a Tomar Lista', 'Vai alle Presenze')}
          </button>
        </div>

        <div class="kv-grid">
          <button type="button" class="kv-item" id="hoy-go-caja" style="text-align:left;cursor:pointer;">
            <small>${tr('Caja Disponible', 'Cassa Disponibile')}</small>
            <strong>${formatMoney(caja.totalDisponible)}</strong>
          </button>
          <button type="button" class="kv-item" id="hoy-go-cuotas" style="text-align:left;cursor:pointer;">
            <small>${tr('Cuotas Alertas', 'Quote in Scadenza')}</small>
            <strong>${Number(cuo.vencidos || 0)} ${tr('venc.', 'scad.')} · ${Number(cuo.esteMes || 0)} ${tr('mes', 'mese')}</strong>
          </button>
          <button type="button" class="kv-item" id="hoy-go-pruebas" style="text-align:left;cursor:pointer;">
            <small>${tr('Pruebas Pendientes', 'Prove in Attesa')}</small>
            <strong>${Number(data.pendingTrialsCount || 0)} ${tr('reservas', 'prenotazioni')}</strong>
          </button>
          <button type="button" class="kv-item" id="hoy-go-examen" style="text-align:left;cursor:pointer;">
            <small>${tr('Próximo Examen', 'Prossimo Esame')}</small>
            <strong>${nextEx ? `${esc(nextEx.fecha)} (${nextEx.pagados}/${nextEx.totalCandidatos})` : tr('Sin fecha', 'Da definire')}</strong>
          </button>
        </div>

        <div class="card" style="margin-bottom:0;">
          <div class="card-header" style="margin-bottom:6px;">
            <h4 class="card-title">${tr('Cumpleaños de hoy', 'Compleanni di oggi')} (${bdays.length})</h4>
          </div>
          ${
            bdays.length
              ? bdays
                  .map((b) => {
                    const wa = waBirthdayHref(b);
                    return `
                    <div class="list-item" style="padding:6px 0;">
                      <div>
                        <strong>${esc(b.nome)}</strong>
                        <div class="hint">${esc(b.sede)}${b.eta ? ` · ${b.eta} ${tr('años', 'anni')}` : ''}</div>
                      </div>
                      ${wa ? `<a href="${esc(wa)}" target="_blank" rel="noopener" class="btn btn-success btn-sm">${tr('Saludar', 'Auguri')}</a>` : ''}
                    </div>`;
                  })
                  .join('')
              : `<p class="hint" style="margin:0;">${tr('Hoy no hay cumpleaños registrados.', 'Nessun compleanno registrato oggi.')}</p>`
          }
        </div>

        <div class="card" style="margin-bottom:0;">
          <div class="card-header" style="margin-bottom:6px;">
            <h4 class="card-title">🎂 ${tr('Cumpleaños del mes', 'Compleanni del mese')} (${bdaysMonth.length})</h4>
          </div>
          ${
            bdaysMonth.length
              ? bdaysMonth
                  .map((b) => {
                    const wa = waBirthdayHref(b);
                    return `
                    <div class="bday-row">
                      <span class="bday-day-pill ${b.isToday ? 'is-today' : ''}">${b.isToday ? tr('Hoy', 'Oggi') : esc(String(b.day))}</span>
                      <div style="min-width:0;flex:1;">
                        <strong style="display:block;font-size:0.9rem;">${esc(b.nome)}</strong>
                        <div class="hint">${esc(b.sede || '—')}${b.eta ? ` · ${tr('Cumple', 'Compie')} ${esc(b.eta)}` : ''}</div>
                      </div>
                      ${wa ? `<a href="${esc(wa)}" target="_blank" rel="noopener" class="btn btn-success btn-sm">${tr('Saludar', 'Auguri')}</a>` : ''}
                    </div>`;
                  })
                  .join('')
              : `<p class="hint" style="margin:0;">${tr('No hay cumpleaños este mes.', 'Nessun compleanno questo mese.')}</p>`
          }
        </div>

        ${
          cal.length
            ? `<div class="card" style="margin-bottom:0;">
                <div class="card-header" style="margin-bottom:6px;">
                  <h4 class="card-title">${tr('Agenda de hoy', 'Agenda di oggi')} (${cal.length})</h4>
                </div>
                ${cal
                  .map(
                    (ev) => `
                    <div class="list-item" style="padding:6px 0;">
                      <div>
                        <strong>${esc(ev.title)}</strong>
                        <div class="hint">${esc(ev.start)}${ev.end ? ` – ${esc(ev.end)}` : ''}${ev.location ? ` · ${esc(ev.location)}` : ''}</div>
                      </div>
                    </div>`
                  )
                  .join('')}
              </div>`
            : ''
        }

        <div style="display:flex;gap:8px;">
          <button type="button" id="hoy-go-ia" class="btn btn-outline btn-sm" style="flex:1;">${tr('Asistente IA', 'Assistente IA')}</button>
          <button type="button" id="hoy-go-volanteo" class="btn btn-outline btn-sm" style="flex:1;">${tr('Volanteo GPS', 'Volantinaggio GPS')}</button>
        </div>
      </div>
    `;

    ctx.openModal(tr('Resumen de Hoy', 'Riepilogo di Oggi'), html, (modalEl) => {
      modalEl.querySelector('#hoy-go-lista')?.addEventListener('click', () => {
        playTap();
        ctx.closeModal();
        ctx.navigateTo?.('asistencia');
      });
      modalEl.querySelector('#hoy-go-caja')?.addEventListener('click', () => {
        playTap();
        ctx.closeModal();
        ctx.navigateTo?.('caja');
      });
      modalEl.querySelector('#hoy-go-cuotas')?.addEventListener('click', () => {
        playTap();
        ctx.closeModal();
        ctx.navigateTo?.('caja');
      });
      modalEl.querySelector('#hoy-go-pruebas')?.addEventListener('click', () => {
        playTap();
        ctx.closeModal();
        ctx.navigateTo?.('info');
      });
      modalEl.querySelector('#hoy-go-examen')?.addEventListener('click', () => {
        playTap();
        ctx.closeModal();
        ctx.navigateTo?.('examen');
      });
      modalEl.querySelector('#hoy-go-ia')?.addEventListener('click', () => {
        playTap();
        ctx.closeModal();
        ctx.navigateTo?.('ia');
      });
      modalEl.querySelector('#hoy-go-volanteo')?.addEventListener('click', () => {
        playTap();
        ctx.closeModal();
        ctx.navigateTo?.('volanteo');
      });
    });
  }

  function isHoyModalOpen() {
    return typeof document !== 'undefined' && Boolean(document.getElementById('modal-root')?.querySelector('#hoy-go-lista'));
  }

  renderModalContent(hoyData);

  try {
    const res = await callApi('PWA_GET_HOY', {});
    hoyData = res.data;
    setModuleCache('hoy', hoyData);
    if (isHoyModalOpen()) {
      renderModalContent(hoyData);
    }
  } catch (err) {
    if (!isHoyModalOpen()) return;
    if (err.errorCode === 'UNKNOWN_ACTION') {
      renderModalContent(
        buildFallbackHoyFromCaches(),
        tr('Resumen armado con caché local.', 'Riepilogo creato dalla cache locale.')
      );
    } else if (err.isNetworkError) {
      renderModalContent(hoyData, tr('Sin señal: mostrando datos desde caché local.', 'Offline: dati dalla cache locale.'));
    }
  }
}
