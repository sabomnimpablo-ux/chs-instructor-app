import { callApi } from '../api.js';
import { executeOrQueue } from '../offlineQueue.js';
import { getModuleCache, setModuleCache } from '../storage.js';
import { playTap, playToggle, playSuccess, playError } from '../sound.js';

function esc(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function waHref(phone, text = '') {
  const digits = String(phone || '').replace(/\D+/g, '');
  if (!digits) return '';
  const q = text ? `?text=${encodeURIComponent(text)}` : '';
  return `https://wa.me/${digits}${q}`;
}

function formatPrecio(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return '';
  return s.includes('€') ? s : `${s} €`;
}

const CATEGORIAS = ['Todos', 'Dobok', 'Abbigliamento', 'Accessori', 'Cinture', 'Punte'];

const PEDIDO_ESTADOS = [
  'Solicitado',
  'Pagado',
  'Pedido a Proveedor',
  'En camino',
  'Llegó',
  'Listo para entregar',
  'Entregado',
  'Cancelado'
];

export async function renderStockView(container, ctx) {
  let data = getModuleCache('stock')?.data || null;
  let subtab = 'inventario'; // 'inventario' | 'pedidos'
  let catFilter = 'Todos';
  let includeArchived = false;
  let backendPending = false;

  function render() {
    if (backendPending) {
      container.innerHTML = `
        <div class="card">
          <div class="card-header">
            <h3 class="card-title">Módulo Stock y Pedidos (Fase 2)</h3>
            <span class="badge badge-amber">Requiere v8.13</span>
          </div>
          <p class="hint" style="margin-top:0;">
            El endpoint desplegado no respondió a las acciones de Fase 2. Verificá que tu WebApp esté actualizada a <code>gas_bot v8.13</code>.
          </p>
          <button type="button" id="st-preview-demo" class="btn btn-primary">Previsualizar en Modo Demo</button>
        </div>
      `;
      container.querySelector('#st-preview-demo')?.addEventListener('click', () => {
        playTap();
        ctx.switchToDemoMode?.();
      });
      return;
    }

    if (!data) {
      container.innerHTML = `<div class="card"><p>Cargando inventario y pedidos...</p></div>`;
      return;
    }

    const items = data.items || [];
    const pedidos = data.pedidos || [];

    container.innerHTML = `
      <div class="card">
        <div class="mode-switch" style="margin-bottom:${subtab === 'inventario' ? '10px' : '0'};">
          <button type="button" class="mode-btn ${subtab === 'inventario' ? 'active' : ''}" data-subtab="inventario">
            Inventario (${items.length})
          </button>
          <button type="button" class="mode-btn ${subtab === 'pedidos' ? 'active' : ''}" data-subtab="pedidos">
            Pedidos (${pedidos.length})
          </button>
        </div>

        ${
          subtab === 'inventario'
            ? `<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px;">
                 <div class="chips-row" style="margin-bottom:0;flex:1;">
                   ${CATEGORIAS.map(
                     (c) => `<button type="button" class="chip ${catFilter === c ? 'active' : ''}" data-cat="${esc(c)}">${esc(c)}</button>`
                   ).join('')}
                 </div>
                 <button type="button" id="stock-new-btn" class="btn btn-primary btn-sm">+ Nuevo</button>
               </div>
               <label style="display:flex;align-items:center;gap:8px;font-size:0.8rem;color:var(--muted);">
                 <input id="stock-archived-chk" type="checkbox" ${includeArchived ? 'checked' : ''}>
                 Incluir archivados / consegnato
               </label>`
            : ''
        }
      </div>

      ${subtab === 'inventario' ? renderInventario(items) : renderPedidos(pedidos)}
    `;

    bindEvents();
  }

  function renderInventario(items) {
    const filtered = items.filter((i) => catFilter === 'Todos' || i.categoria === catFilter);
    if (!filtered.length) {
      return `<div class="card"><p class="hint">Sin artículos en esta categoría.</p></div>`;
    }

    return filtered
      .map((item) => {
        const precioTxt = formatPrecio(item.precio);
        return `
        <div class="card" style="padding:12px;">
          <div class="card-header" style="margin-bottom:6px;">
            <div>
              <strong>${esc(item.articulo)}</strong>
              <div class="hint">${esc(item.categoria || 'Sin cat.')}${precioTxt ? ` · ${esc(precioTxt)}` : ''}${item.asignadoNota ? ` · ${esc(item.asignadoNota)}` : ''}</div>
            </div>
            <span class="badge ${item.disponible > 0 ? 'badge-green' : 'badge-amber'}">Disp: ${item.disponible}</span>
          </div>
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-top:8px;">
            <div>
              <small class="hint" style="display:block;">Disponible Arezzo</small>
              <div class="stepper">
                <button type="button" class="stepper-btn" data-step="disponible" data-row="${item.row}" data-delta="-1">−</button>
                <strong>${item.disponible}</strong>
                <button type="button" class="stepper-btn" data-step="disponible" data-row="${item.row}" data-delta="1">+</button>
              </div>
            </div>
            <div>
              <small class="hint" style="display:block;">En camino (Arg.)</small>
              <div class="stepper">
                <button type="button" class="stepper-btn" data-step="inArrivo" data-row="${item.row}" data-delta="-1">−</button>
                <strong>${item.inArrivo}</strong>
                <button type="button" class="stepper-btn" data-step="inArrivo" data-row="${item.row}" data-delta="1">+</button>
              </div>
            </div>
          </div>
        </div>`;
      })
      .join('');
  }

  function renderPedidos(pedidos) {
    if (!pedidos.length) {
      return `<div class="card"><p class="hint">No hay pedidos de material registrados.</p></div>`;
    }

    return pedidos
      .map((p) => {
        const wa = waHref(p.telefono, `Ciao! Ti aggiorniamo sul tuo ordine di materiale (${p.resumenArticulos}).`);
        return `
          <div class="card">
            <div class="card-header">
              <div>
                <strong>${esc(p.allievo)}</strong>
                <div class="hint">${esc(p.pedidoId)} · ${esc(p.sede)}</div>
              </div>
              <span class="badge ${p.stato === 'Entregado' ? 'badge-green' : p.stato === 'Listo para entregar' ? 'badge-blue' : p.stato === 'Cancelado' ? 'badge-red' : 'badge-amber'}">${esc(p.stato)}</span>
            </div>
            <p style="margin:0 0 6px;font-size:0.9rem;"><strong>${esc(p.resumenArticulos)}</strong></p>
            <p class="hint" style="margin:0 0 8px;">${esc(p.detalleTalles)}${p.quotaIndicativa ? ` · ~${p.quotaIndicativa} €` : ''}</p>
            ${p.noteAllievo ? `<p class="hint" style="margin:0 0 6px;">Alumno: "${esc(p.noteAllievo)}"</p>` : ''}
            ${p.noteInterne ? `<p class="hint" style="margin:0 0 8px;"><strong>Nota interna:</strong> ${esc(p.noteInterne)}</p>` : ''}
            <div style="display:flex;gap:8px;flex-wrap:wrap;">
              ${wa ? `<a href="${esc(wa)}" target="_blank" rel="noopener" class="btn btn-success btn-sm">WhatsApp</a>` : ''}
              <button type="button" class="btn btn-outline btn-sm" data-ped-status="${esc(p.pedidoId)}">Cambiar estado</button>
            </div>
          </div>
        `;
      })
      .join('');
  }

  function bindEvents() {
    container.querySelectorAll('[data-subtab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        playTap();
        subtab = btn.getAttribute('data-subtab');
        render();
      });
    });

    container.querySelectorAll('[data-cat]').forEach((btn) => {
      btn.addEventListener('click', () => {
        playTap();
        catFilter = btn.getAttribute('data-cat');
        render();
      });
    });

    container.querySelector('#stock-archived-chk')?.addEventListener('change', async (e) => {
      playTap();
      includeArchived = e.target.checked;
      await loadRemote();
    });

    container.querySelector('#stock-new-btn')?.addEventListener('click', () => {
      playTap();
      openNewStockModal();
    });

    container.querySelectorAll('[data-step]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const row = Number(btn.getAttribute('data-row'));
        const field = btn.getAttribute('data-step');
        const delta = Number(btn.getAttribute('data-delta'));
        const item = (data?.items || []).find((i) => Number(i.row) === row);
        if (!item) return;

        const nextVal = Math.max(0, Number(item[field] || 0) + delta);
        // Actualización parcial segura en v8.13 (solo modifica la columna tocada)
        const payload = {
          mode: 'UPDATE',
          row,
          [field]: nextVal
        };

        try {
          const res = await executeOrQueue('PWA_STOCK_UPDATE', payload, `Stock ${item.articulo}`);
          playToggle(delta > 0);
          if (res.queued) {
            item[field] = nextVal;
            render();
            ctx.toast('Sin señal: stock en cola offline.', 'warn');
          } else {
            await loadRemote();
          }
        } catch (err) {
          playError();
          ctx.toast(err.message, 'err');
        }
      });
    });

    container.querySelectorAll('[data-ped-status]').forEach((btn) => {
      btn.addEventListener('click', () => {
        playTap();
        openPedidoStatusModal(btn.getAttribute('data-ped-status'));
      });
    });
  }

  function openNewStockModal() {
    const html = `
      <form id="stock-new-form" class="form-stack">
        <div class="field">
          <label for="stk-art">Artículo / Talle</label>
          <input id="stk-art" type="text" required placeholder="Ej. Dobok ITFU Taglia 160">
        </div>
        <div class="grid-2">
          <div class="field">
            <label for="stk-cat">Categoría</label>
            <select id="stk-cat">
              ${CATEGORIAS.filter((c) => c !== 'Todos').map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join('')}
            </select>
          </div>
          <div class="field">
            <label for="stk-precio">Precio (€)</label>
            <input id="stk-precio" type="number" step="0.01" inputmode="decimal" value="60">
          </div>
        </div>
        <div class="grid-2">
          <div class="field">
            <label for="stk-disp">Disponible Arezzo</label>
            <input id="stk-disp" type="number" min="0" value="1">
          </div>
          <div class="field">
            <label for="stk-arr">En camino (Arg.)</label>
            <input id="stk-arr" type="number" min="0" value="0">
          </div>
        </div>
        <div class="field">
          <label for="stk-nota">Asignado a / Nota</label>
          <input id="stk-nota" type="text" placeholder="Opcional">
        </div>
        <button type="submit" class="btn btn-primary btn-lg">Agregar al Inventario</button>
      </form>
    `;
    ctx.openModal('Nuevo Artículo en Stock', html, (modalEl) => {
      modalEl.querySelector('#stock-new-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const payload = {
          mode: 'CREATE',
          articulo: modalEl.querySelector('#stk-art').value.trim(),
          categoria: modalEl.querySelector('#stk-cat').value,
          precio: Number(modalEl.querySelector('#stk-precio').value || 0),
          disponible: Number(modalEl.querySelector('#stk-disp').value || 0),
          inArrivo: Number(modalEl.querySelector('#stk-arr').value || 0),
          asignadoNota: modalEl.querySelector('#stk-nota').value.trim()
        };
        try {
          const res = await executeOrQueue('PWA_STOCK_UPDATE', payload, `Nuevo stock ${payload.articulo}`);
          ctx.closeModal();
          playSuccess();
          if (res.queued) ctx.toast('Sin señal: artículo en cola offline.', 'warn');
          else {
            ctx.toast('Artículo agregado.', 'ok');
            await loadRemote();
          }
        } catch (err) {
          playError();
          ctx.toast(err.message, 'err');
        }
      });
    });
  }

  function openPedidoStatusModal(pedidoId) {
    const ped = (data?.pedidos || []).find((p) => p.pedidoId === pedidoId);
    if (!ped) return;
    const html = `
      <form id="ped-status-form" class="form-stack">
        <p style="margin:0;"><strong>${esc(ped.allievo)}</strong> — ${esc(ped.resumenArticulos)}</p>
        <div class="field">
          <label for="ped-stato">Estado</label>
          <select id="ped-stato">
            ${PEDIDO_ESTADOS.map((s) => `<option value="${esc(s)}" ${ped.stato === s ? 'selected' : ''}>${esc(s)}</option>`).join('')}
          </select>
        </div>
        <div class="field">
          <label for="ped-nota">Notas internas</label>
          <textarea id="ped-nota">${esc(ped.noteInterne || '')}</textarea>
        </div>
        <button type="submit" class="btn btn-primary btn-lg">Actualizar Pedido</button>
      </form>
    `;
    ctx.openModal(`Pedido ${pedidoId}`, html, (modalEl) => {
      modalEl.querySelector('#ped-status-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const stato = modalEl.querySelector('#ped-stato').value;
        const noteInterne = modalEl.querySelector('#ped-nota').value.trim();
        try {
          const res = await executeOrQueue(
            'PWA_MATERIAL_UPDATE_STATUS',
            { pedidoId, stato, noteInterne },
            `Pedido ${pedidoId}`
          );
          ctx.closeModal();
          playSuccess();
          if (res.queued) ctx.toast('Sin señal: cambio en cola offline.', 'warn');
          else {
            ctx.toast('Pedido actualizado.', 'ok');
            await loadRemote();
          }
        } catch (err) {
          playError();
          ctx.toast(err.message, 'err');
        }
      });
    });
  }

  async function loadRemote() {
    try {
      const res = await callApi('PWA_GET_STOCK', { includeArchived });
      backendPending = false;
      data = res.data;
      setModuleCache('stock', data);
      render();
      ctx.setSubtitle('Actualizado ahora');
    } catch (err) {
      if (err.errorCode === 'UNKNOWN_ACTION') {
        backendPending = true;
        render();
        ctx.setSubtitle('Requiere v8.13');
      } else if (data) {
        ctx.setSubtitle('Usando caché local');
      } else {
        container.innerHTML = `<div class="card"><div class="alert-box alert-red">${esc(err.message)}</div></div>`;
      }
    }
  }

  render();
  await loadRemote();
  return { refresh: loadRemote };
}
