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

function fmtArs(n) {
  const num = Number(n || 0);
  return `$ ${num.toLocaleString('es-AR', { minimumFractionDigits: 0, maximumFractionDigits: 0 })} ARS`;
}

export async function renderMendozaView(container, ctx) {
  let subTab = 'red';
  let data = getModuleCache('mendoza')?.data || null;
  let notice = '';
  let showInformativos = false;
  let destroyed = false;

  ctx.setSubtitle?.('Red Argentina y liquidación ARS');

  function render() {
    if (destroyed) return;
    if (!data) {
      container.innerHTML = `<div class="card"><div class="loading-state">Cargando Red Argentina (Mendoza)...</div></div>`;
      return;
    }

    const mendoza = Array.isArray(data.mendoza) ? data.mendoza : [];
    const liq = data.mendozaLiq || { saldoPendienteARS: 0, totalDevengadoARS: 0, eventos: [], informativos: [] };
    const eventos = Array.isArray(liq.eventos) ? liq.eventos : [];
    const informativos = Array.isArray(liq.informativos) ? liq.informativos : [];

    container.innerHTML = `
      <div class="card hero-card mendoza-hero">
        <div class="hero-label">Saldo Pendiente Línea Mendoza</div>
        <div class="hero-amount">${fmtArs(liq.saldoPendienteARS)}</div>
        <div class="hint" style="color:rgba(248,250,252,0.75);margin-top:4px;">
          Total devengado: <strong>${fmtArs(liq.totalDevengadoARS)}</strong>${data.updatedAt ? ` · Act. ${esc(data.updatedAt)}` : ''}
        </div>
        <div class="kv-grid" style="margin-top:12px;">
          <div class="kv-item" style="background:rgba(255,255,255,0.06);border-color:rgba(255,255,255,0.14);">
            <small style="color:rgba(248,250,252,0.7);">Instructores</small>
            <strong style="color:#F8FAFC;">${mendoza.length}</strong>
          </div>
          <div class="kv-item" style="background:rgba(255,255,255,0.06);border-color:rgba(255,255,255,0.14);">
            <small style="color:rgba(248,250,252,0.7);">Sedes / Alumnos</small>
            <strong style="color:#F8FAFC;">${Number(data.totalArgSedes || 0)} · ${Number(data.totalArgAlumnos || 0)}</strong>
          </div>
        </div>
      </div>

      ${notice ? `<div class="alert-box alert-amber" style="margin-bottom:12px;">${esc(notice)}</div>` : ''}

      <div class="subtabs">
        <button type="button" class="subtab-btn ${subTab === 'red' ? 'active' : ''}" data-mza-tab="red">
          Red Argentina (${mendoza.length})
        </button>
        <button type="button" class="subtab-btn ${subTab === 'liq' ? 'active' : ''}" data-mza-tab="liq">
          Liquidación (${eventos.length})
        </button>
      </div>

      ${
        subTab === 'red'
          ? mendoza.length
            ? mendoza
                .map(
                  (r) => `
                  <div class="card">
                    <div class="card-header" style="margin-bottom:8px;">
                      <div>
                        <h3 class="card-title">${esc(r.instructor)}</h3>
                        <p class="card-sub">${esc(r.examenes || 'Ciclo anual')}</p>
                      </div>
                      <span class="badge badge-gold">${Number(r.sedes || 0)} sedes · ${Number(r.allievi || 0)} alum.</span>
                    </div>
                    ${r.focus ? `<div class="hint" style="margin:0;">${esc(r.focus)}</div>` : ''}
                  </div>
                `
                )
                .join('')
            : `<div class="card"><div class="empty-state">Sin instructores cargados en RETE_ARGENTINA.</div></div>`
          : `
            <div class="card">
              <div class="card-header">
                <h3 class="card-title">Eventos y Comisiones ARS</h3>
                <span class="badge badge-gray">${eventos.length}</span>
              </div>
              ${
                eventos.length
                  ? eventos
                      .map((ev) => {
                        const isPaid = String(ev.estado || '').toLowerCase().includes('pag');
                        return `
                        <div class="list-item">
                          <div>
                            <strong>${esc(ev.evento || ev.tipo)}</strong>
                            <div class="hint">${esc(ev.fecha)} · ${esc(ev.instructor)} · ${Number(ev.cantidad || 0)} alum.</div>
                            ${ev.detalle ? `<div class="hint">${esc(ev.detalle)}</div>` : ''}
                          </div>
                          <div style="text-align:right;">
                            <div style="font-weight:800;">${fmtArs(ev.comision)}</div>
                            <span class="badge ${isPaid ? 'badge-green' : 'badge-amber'}">${esc(ev.estado || 'Pendiente')}</span>
                          </div>
                        </div>
                      `;
                      })
                      .join('')
                  : `<div class="empty-state">Sin movimientos en LIQUIDACION_MENDOZA_PABLO.</div>`
              }
            </div>

            ${
              informativos.length
                ? `
                <div class="card">
                  <div class="card-header" style="margin-bottom:0;">
                    <div>
                      <h3 class="card-title">Informativos (Indumentaria / Libretas)</h3>
                      <p class="card-sub">${informativos.length} registros sin comisión</p>
                    </div>
                    <button type="button" id="mza-toggle-info" class="btn btn-outline btn-sm">
                      ${showInformativos ? 'Ocultar' : 'Ver'}
                    </button>
                  </div>
                  ${
                    showInformativos
                      ? `<div style="margin-top:10px;">
                          ${informativos
                            .map(
                              (inf) => `
                              <div class="list-item">
                                <div>
                                  <strong>${esc(inf.evento || inf.tipo)}</strong>
                                  <div class="hint">${esc(inf.fecha)} · ${esc(inf.instructor)} · Cant: ${Number(inf.cantidad || 0)}</div>
                                </div>
                                <span class="badge badge-gray">${esc(inf.estado || 'Info')}</span>
                              </div>
                            `
                            )
                            .join('')}
                        </div>`
                      : ''
                  }
                </div>
              `
                : ''
            }
          `
      }
    `;

    container.querySelectorAll('[data-mza-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        playTap();
        subTab = btn.getAttribute('data-mza-tab');
        render();
      });
    });

    container.querySelector('#mza-toggle-info')?.addEventListener('click', () => {
      playTap();
      showInformativos = !showInformativos;
      render();
    });
  }

  async function load(showToast = false) {
    render();
    try {
      const res = await callApi('PWA_GET_MENDOZA', {});
      data = res.data;
      notice = '';
      setModuleCache('mendoza', data);
      render();
      if (showToast) ctx.toast('Mendoza actualizado.', 'ok');
    } catch (err) {
      if (err.errorCode === 'UNKNOWN_ACTION') {
        data = data || {
          mendoza: [],
          mendozaLiq: { saldoPendienteARS: 0, totalDevengadoARS: 0, eventos: [], informativos: [] },
          totalArgAlumnos: 0,
          totalArgSedes: 0
        };
        notice = 'El WebApp /exec está en v8.14. Aplicá Contexto/pedido_endpoints_fase5_pwa.md en Segretaria para leer RETE_ARGENTINA y LIQUIDACION_MENDOZA_PABLO en vivo.';
      } else if (err.isNetworkError && data) {
        notice = 'Sin señal: mostrando último snapshot guardado en caché.';
      } else {
        notice = err.message || 'No se pudo cargar Mendoza.';
      }
      render();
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
