import { callApi } from '../api.js';
import { getModuleCache, setModuleCache } from '../storage.js';
import { playTap } from '../sound.js';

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

function waBirthdayHref(b) {
  const digits = String(b.cellulare || '').replace(/\D+/g, '');
  if (!digits) return '';
  const first = String(b.nome || '').split(' ')[0] || '';
  const msg = `Buon compleanno ${first}! Tanti auguri da tutto il Dojang Chul Hak San!`;
  return `https://wa.me/${digits}?text=${encodeURIComponent(msg)}`;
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
    calendarToday: [],
    cajaResumen: {
      totalDisponible: caja?.totalDisponible ?? 0,
      efectivo: caja?.cuentas?.['Efectivo'] ?? 0,
      banco: caja?.cuentas?.['Banco Personal'] ?? 0,
      asd: caja?.cuentas?.['Cuenta ASD'] ?? 0
    },
    cuotasCounts: {
      vencidos: (alertas.vencidos || []).length,
      esteMes: (alertas.esteMes || []).length,
      proximoMes: (alertas.proximoMes || []).length
    },
    pendingTrialsCount: (stu?.pendingTrials || []).filter((t) => t.stato === 'Prenotata').length,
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
  let hoyData = getModuleCache('hoy')?.data || buildFallbackHoyFromCaches();

  function renderModalContent(data, note = '') {
    const grp = data.suggestedGroup;
    const bdays = data.birthdaysToday || [];
    const cal = data.calendarToday || [];
    const caja = data.cajaResumen || {};
    const cuo = data.cuotasCounts || {};
    const nextEx = data.nextExamen;

    const html = `
      <div class="form-stack">
        ${note ? `<div class="alert-box alert-amber">${esc(note)}</div>` : ''}

        <div class="card dobok-accent" style="margin-bottom:0;">
          <div class="hero-label">Turno sugerido hoy (${esc(data.serverDate || '—')})</div>
          <strong style="display:block;font-size:1rem;margin:4px 0 10px;">
            ${grp ? esc(grp.label) : 'Sin turno sugerido'}
          </strong>
          <button type="button" id="hoy-go-lista" class="btn btn-primary btn-sm" style="width:100%;">
            Ir a Tomar Lista
          </button>
        </div>

        <div class="kv-grid">
          <button type="button" class="kv-item" id="hoy-go-caja" style="text-align:left;cursor:pointer;">
            <small>Caja Disponible</small>
            <strong>${fmtEur(caja.totalDisponible)}</strong>
          </button>
          <button type="button" class="kv-item" id="hoy-go-cuotas" style="text-align:left;cursor:pointer;">
            <small>Cuotas Alertas</small>
            <strong>${Number(cuo.vencidos || 0)} venc. · ${Number(cuo.esteMes || 0)} mes</strong>
          </button>
          <button type="button" class="kv-item" id="hoy-go-pruebas" style="text-align:left;cursor:pointer;">
            <small>Pruebas Pendientes</small>
            <strong>${Number(data.pendingTrialsCount || 0)} reservas</strong>
          </button>
          <button type="button" class="kv-item" id="hoy-go-examen" style="text-align:left;cursor:pointer;">
            <small>Próximo Examen</small>
            <strong>${nextEx ? `${esc(nextEx.fecha)} (${nextEx.pagados}/${nextEx.totalCandidatos})` : 'Sin fecha'}</strong>
          </button>
        </div>

        <div class="card" style="margin-bottom:0;">
          <div class="card-header" style="margin-bottom:6px;">
            <h4 class="card-title">Cumpleaños de hoy (${bdays.length})</h4>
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
                        <div class="hint">${esc(b.sede)}${b.eta ? ` · ${b.eta} años` : ''}</div>
                      </div>
                      ${wa ? `<a href="${esc(wa)}" target="_blank" rel="noopener" class="btn btn-success btn-sm">Saludar</a>` : ''}
                    </div>`;
                  })
                  .join('')
              : `<p class="hint" style="margin:0;">Hoy no hay cumpleaños registrados.</p>`
          }
        </div>

        <div class="card" style="margin-bottom:0;">
          <div class="card-header" style="margin-bottom:6px;">
            <h4 class="card-title">Agenda de hoy (${cal.length})</h4>
          </div>
          ${
            cal.length
              ? cal
                  .map(
                    (ev) => `
                    <div class="list-item" style="padding:6px 0;">
                      <div>
                        <strong>${esc(ev.title)}</strong>
                        <div class="hint">${esc(ev.start)}${ev.end ? ` – ${esc(ev.end)}` : ''}${ev.location ? ` · ${esc(ev.location)}` : ''}</div>
                      </div>
                    </div>`
                  )
                  .join('')
              : `<p class="hint" style="margin:0;">Sin eventos adicionales en Calendar hoy.</p>`
          }
        </div>

        <div style="display:flex;gap:8px;">
          <button type="button" id="hoy-go-ia" class="btn btn-outline btn-sm" style="flex:1;">Asistente IA</button>
          <button type="button" id="hoy-go-volanteo" class="btn btn-outline btn-sm" style="flex:1;">Volanteo GPS</button>
        </div>
      </div>
    `;

    ctx.openModal('Resumen de Hoy', html, (modalEl) => {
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
        'Resumen armado con caché local (actualizá gas_bot a v8.14 para ver cumpleaños y Calendar en vivo).'
      );
    } else if (err.isNetworkError) {
      renderModalContent(hoyData, 'Sin señal: mostrando datos desde caché local.');
    }
  }
}
