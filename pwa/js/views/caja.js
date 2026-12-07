import { callApi } from '../api.js';
import { executeOrQueue } from '../offlineQueue.js';
import { getModuleCache, setModuleCache } from '../storage.js';
import { playTap, playCash, playSuccess, playError } from '../sound.js';
import { openWhatsAppModal, resolveStudentPhone } from '../whatsapp.js';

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

const CUENTAS = ['Efectivo', 'Banco Personal', 'Cuenta ASD'];
const METODOS_CUOTA = ['Contanti', 'Conto ASD', 'Banco Personal', 'Bonifico', 'Recepción Gym'];

function planHasDobok(plan) {
  if (!plan) return false;
  if (plan.incluyeDobok === true) return true;
  return String(plan.incluyeDobok || '').trim().toLowerCase().startsWith('s');
}

export async function renderCajaView(container, ctx) {
  let data = getModuleCache('caja')?.data || null;
  let showCompromisos = false;
  let showAlertas = true;

  function render() {
    if (!data) {
      container.innerHTML = `<div class="card"><p>Cargando saldos y movimientos...</p></div>`;
      return;
    }

    const c = data.cuentas || {};
    const alertas = data.cuotasAlertas || { vencidos: [], esteMes: [], proximoMes: [] };
    const totalAlertas =
      (alertas.vencidos?.length || 0) +
      (alertas.esteMes?.length || 0) +
      (alertas.proximoMes?.length || 0);

    container.innerHTML = `
      <div class="card hero-card">
        <div class="hero-label">Total Disponible</div>
        <div class="hero-amount">${fmtEur(data.totalDisponible)}</div>
        <div class="accounts-grid">
          <div class="account-box">
            <small>Efectivo</small>
            <strong>${fmtEur(c['Efectivo'])}</strong>
          </div>
          <div class="account-box">
            <small>Banco Pers.</small>
            <strong>${fmtEur(c['Banco Personal'])}</strong>
          </div>
          <div class="account-box">
            <small>Cuenta ASD</small>
            <strong>${fmtEur(c['Cuenta ASD'])}</strong>
          </div>
        </div>
        <div class="hint" style="color:#94a3b8;margin-top:8px;">Última act.: ${esc(c.updatedAt || '—')}</div>
      </div>

      <div class="grid-2" style="margin-bottom:12px;">
        <button type="button" id="caja-btn-ingreso" class="btn btn-success">+ Ingreso</button>
        <button type="button" id="caja-btn-gasto" class="btn btn-danger">- Gasto</button>
        <button type="button" id="caja-btn-cuota" class="btn btn-primary">Cobrar Cuota</button>
        <button type="button" id="caja-btn-arqueo" class="btn btn-outline">Arqueo Exacto</button>
      </div>

      <div class="card">
        <div class="card-header">
          <h3 class="card-title">Cuotas por Cobrar (${totalAlertas})</h3>
          <button type="button" id="toggle-alertas" class="btn btn-ghost btn-sm">${showAlertas ? 'Ocultar' : 'Ver'}</button>
        </div>
        ${
          showAlertas
            ? renderAlertasHtml(alertas)
            : `<p class="hint" style="margin:0;">Vencidas: ${alertas.vencidos?.length || 0} · Este mes: ${alertas.esteMes?.length || 0}</p>`
        }
      </div>

      <div class="card">
        <div class="card-header">
          <h3 class="card-title">Apartados / Compromisos (${data.compromisos?.length || 0})</h3>
          <button type="button" id="toggle-compromisos" class="btn btn-ghost btn-sm">${showCompromisos ? 'Ocultar' : 'Ver'}</button>
        </div>
        ${
          showCompromisos
            ? (data.compromisos || [])
                .map(
                  (item) => `
                  <div class="list-item">
                    <div>
                      <strong>${esc(item.cuenta)}</strong>
                      <div class="hint">${esc(item.notas || '')}</div>
                    </div>
                    <strong>${fmtEur(item.saldo)}</strong>
                  </div>`
                )
                .join('')
            : `<p class="hint" style="margin:0;">Tocá "Ver" para consultar fondos apartados (filas 6–10 de CAJA).</p>`
        }
      </div>

      <div class="card">
        <div class="card-header">
          <h3 class="card-title">Últimos Movimientos</h3>
          <span class="badge badge-gray">${(data.movimientos || []).length}</span>
        </div>
        ${
          (data.movimientos || []).length === 0
            ? `<p class="hint">Sin movimientos registrados.</p>`
            : (data.movimientos || [])
                .map((m, idx) => {
                  const pos = Number(m.importe) >= 0;
                  return `
                    <div class="list-item" data-edit-mov="${idx}" style="cursor:pointer;">
                      <div style="min-width:0;flex:1;">
                        <strong style="display:block;font-size:0.9rem;">${esc(m.tipo)}</strong>
                        <div class="hint">${esc(m.fecha)} · ${esc(m.alumno)} · <span class="badge badge-gray">${esc(m.metodo)}</span></div>
                      </div>
                      <span class="${pos ? 'amount-pos' : 'amount-neg'}" style="white-space:nowrap;">
                        ${pos ? '+' : ''}${fmtEur(m.importe)}
                      </span>
                    </div>
                  `;
                })
                .join('')
        }
      </div>
    `;

    bindEvents();
  }

  function renderAlertasHtml(alertas) {
    const groups = [
      { title: 'Vencidos', items: alertas.vencidos || [], badge: 'badge-red' },
      { title: 'Vence este mes', items: alertas.esteMes || [], badge: 'badge-amber' },
      { title: 'Próximo mes', items: alertas.proximoMes || [], badge: 'badge-blue' }
    ];
    const hasAny = groups.some((g) => g.items.length > 0);
    if (!hasAny) return `<p class="hint" style="margin:0;">Todas las cuotas al día.</p>`;

    return groups
      .filter((g) => g.items.length > 0)
      .map(
        (g) => `
        <div style="margin-top:8px;">
          <span class="badge ${g.badge}" style="margin-bottom:6px;">${g.title} (${g.items.length})</span>
          ${g.items
            .map((a) => {
              const title = a.nombre || a.alumno || '—';
              const integr = Array.isArray(a.alumnos) && a.alumnos.length > 1 ? ` (${a.alumnos.join(', ')})` : '';
              const cobro = a.cobro || a.proximoCobro || '—';
              const mod = a.modalidad ? ` · ${esc(a.modalidad)}` : '';
              return `
              <div class="list-item">
                <div>
                  <strong>${esc(title)}${esc(integr)}</strong>
                  <div class="hint">${esc(a.dojang)}${mod} · Cobro: ${esc(cobro)}</div>
                </div>
                <div style="display:flex;gap:6px;flex-shrink:0;">
                  <button type="button" class="btn btn-outline btn-sm"
                    data-alert-wa="${esc(a.id || '')}"
                    data-alert-nombre="${esc(title)}"
                    data-alert-dojang="${esc(a.dojang || '')}"
                    data-alert-cobro="${esc(cobro)}">WA</button>
                  <button type="button" class="btn btn-primary btn-sm"
                    data-quick-pay="${esc(a.id || '')}"
                    data-alert-nombre="${esc(title)}"
                    data-alert-dojang="${esc(a.dojang || '')}">Cobrar</button>
                </div>
              </div>`;
            })
            .join('')}
        </div>`
      )
      .join('');
  }

  function resolveStudentIdFromAlert(presetId, alertNombre, alertDojang) {
    if (presetId) return presetId;
    const list = data?.cuotasAlumnos || [];
    const rawName = String(alertNombre || '').trim();
    if (!rawName) return '';
    if (rawName.toLowerCase().startsWith('familia ')) {
      const fam = rawName.replace(/^familia\s+/i, '').trim().toLowerCase();
      const matchFam = list.find(
        (c) => String(c.familia || '').trim().toLowerCase() === fam &&
               (!alertDojang || String(c.dojang || '').trim().toLowerCase() === alertDojang.toLowerCase())
      );
      if (matchFam) return matchFam.id;
    }
    const matchName = list.find(
      (c) => String(c.alumno || '').trim().toLowerCase() === rawName.toLowerCase()
    );
    return matchName ? matchName.id : '';
  }

  function bindEvents() {
    container.querySelector('#toggle-alertas')?.addEventListener('click', () => {
      showAlertas = !showAlertas;
      render();
    });

    container.querySelector('#toggle-compromisos')?.addEventListener('click', () => {
      showCompromisos = !showCompromisos;
      render();
    });

    container.querySelector('#caja-btn-ingreso')?.addEventListener('click', () => openMovementModal('INGRESO'));
    container.querySelector('#caja-btn-gasto')?.addEventListener('click', () => openMovementModal('GASTO'));
    container.querySelector('#caja-btn-cuota')?.addEventListener('click', () => openCuotaModal(''));
    container.querySelector('#caja-btn-arqueo')?.addEventListener('click', openArqueoModal);

    container.querySelectorAll('[data-alert-wa]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        playTap();
        const nombre = btn.getAttribute('data-alert-nombre') || '';
        const cobro = btn.getAttribute('data-alert-cobro') || '';
        const resolvedId = resolveStudentIdFromAlert(
          btn.getAttribute('data-alert-wa'),
          nombre,
          btn.getAttribute('data-alert-dojang')
        );
        const resolved = await resolveStudentPhone(resolvedId, nombre);
        openWhatsAppModal(ctx, { ...resolved, periodo: cobro }, 'cuota');
      });
    });

    container.querySelectorAll('[data-quick-pay]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const resolvedId = resolveStudentIdFromAlert(
          btn.getAttribute('data-quick-pay'),
          btn.getAttribute('data-alert-nombre'),
          btn.getAttribute('data-alert-dojang')
        );
        openCuotaModal(resolvedId);
      });
    });

    container.querySelectorAll('[data-edit-mov]').forEach((el) => {
      el.addEventListener('click', () => {
        playTap();
        const idx = Number(el.getAttribute('data-edit-mov'));
        const mov = (data?.movimientos || [])[idx];
        if (mov) openEditMovementModal(mov);
      });
    });
  }

  function openEditMovementModal(mov) {
    const metodoOptions =
      mov.metodo && !METODOS_CUOTA.includes(mov.metodo)
        ? [mov.metodo, ...METODOS_CUOTA]
        : METODOS_CUOTA;

    const html = `
      <form id="edit-mov-form" class="form-stack">
        <div class="kv-item">
          <small>Registro original (fila ${esc(mov.row)})</small>
          <strong>${esc(mov.fecha)} · ${esc(mov.alumno)}</strong>
        </div>
        <div class="field">
          <label for="emov-tipo">Tipo / Concepto</label>
          <input id="emov-tipo" type="text" required value="${esc(mov.tipo)}">
        </div>
        <div class="grid-2">
          <div class="field">
            <label for="emov-importe">Importe (€, negativo si egreso)</label>
            <input id="emov-importe" type="number" step="0.01" inputmode="decimal" required value="${esc(mov.importe)}">
          </div>
          <div class="field">
            <label for="emov-metodo">Método</label>
            <select id="emov-metodo">
              ${metodoOptions.map((m) => `<option value="${esc(m)}" ${mov.metodo === m ? 'selected' : ''}>${esc(m)}</option>`).join('')}
            </select>
          </div>
        </div>
        <div class="field">
          <label for="emov-detalle">Detalle</label>
          <input id="emov-detalle" type="text" value="${esc(mov.detalle || '')}">
        </div>
        <label style="display:flex;align-items:center;gap:8px;font-weight:600;font-size:0.86rem;">
          <input id="emov-adj" type="checkbox" checked>
          Ajustar saldo correspondiente en CAJA
        </label>
        <div class="grid-2">
          <button type="submit" class="btn btn-primary">Guardar Cambios</button>
          <button type="button" id="emov-delete-btn" class="btn btn-danger">Eliminar</button>
        </div>
      </form>
    `;

    ctx.openModal('Editar / Eliminar Movimiento', html, (modalEl) => {
      modalEl.querySelector('#edit-mov-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const payload = {
          row: mov.row,
          origFecha: mov.fecha,
          origTipo: mov.tipo,
          tipo: modalEl.querySelector('#emov-tipo').value.trim(),
          importe: Number(modalEl.querySelector('#emov-importe').value),
          metodo: modalEl.querySelector('#emov-metodo').value,
          detalle: modalEl.querySelector('#emov-detalle').value.trim(),
          adjustCaja: modalEl.querySelector('#emov-adj').checked
        };
        try {
          const res = await executeOrQueue('PWA_CAJA_EDIT_MOVEMENT', payload, `Editar mov. #${mov.row}`);
          ctx.closeModal();
          playSuccess();
          if (res.queued) ctx.toast('Sin señal: edición en cola offline.', 'warn');
          else {
            ctx.toast('Movimiento actualizado.', 'ok');
            await loadRemote();
          }
        } catch (err) {
          playError();
          if (err.errorCode === 'CONFLICT') {
            ctx.closeModal();
            ctx.toast('La planilla cambió: actualizando movimientos...', 'warn');
            await loadRemote();
          } else {
            ctx.toast(
              err.errorCode === 'UNKNOWN_ACTION'
                ? 'Edición de movimientos requiere gas_bot v8.14.'
                : err.message,
              'err'
            );
          }
        }
      });

      modalEl.querySelector('#emov-delete-btn')?.addEventListener('click', async () => {
        const adj = modalEl.querySelector('#emov-adj').checked;
        if (typeof window !== 'undefined' && !window.confirm('¿Eliminar este movimiento de MOVIMENTI?')) {
          return;
        }
        try {
          const res = await executeOrQueue(
            'PWA_CAJA_DELETE_MOVEMENT',
            { row: mov.row, origFecha: mov.fecha, origTipo: mov.tipo, adjustCaja: adj },
            `Eliminar mov. #${mov.row}`
          );
          ctx.closeModal();
          playSuccess();
          if (res.queued) ctx.toast('Sin señal: eliminación en cola offline.', 'warn');
          else {
            ctx.toast('Movimiento eliminado.', 'ok');
            await loadRemote();
          }
        } catch (err) {
          playError();
          if (err.errorCode === 'CONFLICT') {
            ctx.closeModal();
            ctx.toast('La planilla cambió: actualizando movimientos...', 'warn');
            await loadRemote();
          } else {
            ctx.toast(
              err.errorCode === 'UNKNOWN_ACTION'
                ? 'Borrado de movimientos requiere gas_bot v8.14.'
                : err.message,
              'err'
            );
          }
        }
      });
    });
  }

  function openMovementModal(tipo) {
    const isIngreso = tipo === 'INGRESO';
    const html = `
      <form id="mov-form" class="form-stack">
        <div class="field">
          <label for="mov-cuenta">Cuenta</label>
          <select id="mov-cuenta">
            ${CUENTAS.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join('')}
          </select>
        </div>
        <div class="field">
          <label for="mov-monto">Monto (€)</label>
          <input id="mov-monto" type="number" step="0.01" min="0.01" inputmode="decimal" required placeholder="Ej. 55">
        </div>
        <div class="field">
          <label for="mov-concepto">Concepto</label>
          <input id="mov-concepto" type="text" required placeholder="${isIngreso ? 'Ej. Venta camiseta' : 'Ej. Alquiler sala'}">
        </div>
        <div class="field">
          <label for="mov-sede">Sede</label>
          <select id="mov-sede">
            <option value="Arezzo">Arezzo (General)</option>
            <option value="Paso Pa'Lante">Paso Pa'Lante</option>
            <option value="Panta Sport">Panta Sport</option>
            <option value="Gold Star Gym">Gold Star Gym</option>
          </select>
        </div>
        <button type="submit" class="btn ${isIngreso ? 'btn-success' : 'btn-danger'} btn-lg">
          Confirmar ${isIngreso ? 'Ingreso' : 'Gasto'}
        </button>
      </form>
    `;

    ctx.openModal(isIngreso ? 'Registrar Ingreso' : 'Registrar Gasto', html, (modalEl) => {
      modalEl.querySelector('#mov-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const cuenta = modalEl.querySelector('#mov-cuenta').value;
        const monto = Number(modalEl.querySelector('#mov-monto').value);
        const concepto = modalEl.querySelector('#mov-concepto').value.trim();
        const sede = modalEl.querySelector('#mov-sede').value;
        const metodo = cuenta === 'Efectivo' ? 'Contanti' : cuenta === 'Cuenta ASD' ? 'Conto ASD' : 'Banco Personal';

        try {
          const res = await executeOrQueue(
            'PWA_CAJA_MOVEMENT',
            { tipo, cuenta, monto, concepto, metodo, sede },
            `${tipo} ${monto}€`
          );
          ctx.closeModal();
          if (isIngreso) playCash();
          else playSuccess();
          if (res.queued) {
            ctx.toast('Sin señal: movimiento en cola offline.', 'warn');
          } else {
            ctx.toast('Movimiento registrado en Caja.', 'ok');
            await loadRemote();
          }
        } catch (err) {
          playError();
          ctx.toast(err.message, 'err');
        }
      });
    });
  }

  function openCuotaModal(preselectedId = '') {
    const alumnos = data?.cuotasAlumnos || [];
    const planes = data?.planesActivos || [];

    const html = `
      <form id="cuota-form" class="form-stack">
        <div class="field">
          <label for="cuota-alumno">Alumno</label>
          <select id="cuota-alumno" required>
            <option value="">Seleccionar alumno...</option>
            ${alumnos
              .map(
                (a) =>
                  `<option value="${esc(a.id)}" ${a.id === preselectedId ? 'selected' : ''}>${esc(a.alumno)} (${esc(a.id)})</option>`
              )
              .join('')}
          </select>
        </div>

        <div class="field">
          <label for="cuota-plan">Plan / Abbonamento</label>
          <select id="cuota-plan" required>
            ${planes
              .map(
                (p) =>
                  `<option value="${esc(p.codigo)}">${esc(p.nombreIt)} — ${p.precioInd}€</option>`
              )
              .join('')}
          </select>
        </div>

        <div class="grid-2">
          <div class="field">
            <label for="cuota-tier">Tarifa</label>
            <select id="cuota-tier">
              <option value="ind">Individual</option>
              <option value="fam2">Familia 2</option>
              <option value="fam3">Familia 3+</option>
            </select>
          </div>
          <div class="field">
            <label for="cuota-monto">Importe (€)</label>
            <input id="cuota-monto" type="number" step="0.01" inputmode="decimal">
          </div>
        </div>

        <div class="field">
          <label for="cuota-metodo">Medio de pago</label>
          <select id="cuota-metodo">
            ${METODOS_CUOTA.map((m) => `<option value="${esc(m)}">${esc(m)}</option>`).join('')}
          </select>
        </div>

        <div id="cuota-dobok-group" class="field hidden">
          <label for="cuota-dobok-size">Talle Dobok (opcional)</label>
          <input id="cuota-dobok-size" type="text" placeholder="Ej. 140 cm / 170 cm">
        </div>

        <div id="cuota-warnings"></div>

        <div class="field">
          <label for="cuota-notas">Notas (opcional)</label>
          <input id="cuota-notas" type="text" placeholder="Ej. Pago en clase">
        </div>

        <button type="submit" class="btn btn-primary btn-lg">Registrar Cobro</button>
      </form>
    `;

    ctx.openModal('Cobrar Cuota / Pack', html, (modalEl) => {
      const planSel = modalEl.querySelector('#cuota-plan');
      const tierSel = modalEl.querySelector('#cuota-tier');
      const montoInput = modalEl.querySelector('#cuota-monto');
      const metodoSel = modalEl.querySelector('#cuota-metodo');
      const dobokGroup = modalEl.querySelector('#cuota-dobok-group');
      const dobokSizeInput = modalEl.querySelector('#cuota-dobok-size');
      const warningsEl = modalEl.querySelector('#cuota-warnings');

      function syncPlanDetails() {
        const plan = planes.find((p) => p.codigo === planSel.value);
        const tier = tierSel.value;
        if (plan) {
          const price = tier === 'fam3' ? plan.precioFam3 : tier === 'fam2' ? plan.precioFam2 : plan.precioInd;
          montoInput.value = price;
        }
        const includesDobok = planHasDobok(plan);
        dobokGroup.classList.toggle('hidden', !includesDobok);
        const notes = [];
        if (includesDobok) {
          notes.push(`<div class="alert-box alert-blue">Incluye Dobok: se desdobla en 2 líneas en MOVIMENTI y suma 1 a STOCK In Arrivo.</div>`);
        }
        if (metodoSel.value === 'Recepción Gym') {
          notes.push(`<div class="alert-box alert-amber">Recepción Gym: actualiza CUOTAS y MOVIMENTI sin sumar al saldo de CAJA.</div>`);
        }
        warningsEl.innerHTML = notes.join('');
      }

      planSel.addEventListener('change', syncPlanDetails);
      tierSel.addEventListener('change', syncPlanDetails);
      metodoSel.addEventListener('change', syncPlanDetails);
      syncPlanDetails();

      modalEl.querySelector('#cuota-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const alumnoId = modalEl.querySelector('#cuota-alumno').value;
        const planCode = planSel.value;
        const tier = tierSel.value;
        const metodo = metodoSel.value;
        const montoCustom = montoInput.value;
        const dobokSize = dobokGroup.classList.contains('hidden') ? '' : dobokSizeInput.value.trim();
        const notas = modalEl.querySelector('#cuota-notas').value.trim();

        try {
          const res = await executeOrQueue(
            'PWA_REGISTER_ABBONAMENTO',
            { alumnoId, planCode, tier, metodo, montoCustom, dobokSize, notas },
            `Cuota ${alumnoId}`
          );
          ctx.closeModal();
          playCash();
          if (res.queued) {
            ctx.toast('Sin señal: cobro guardado en cola offline.', 'warn');
          } else {
            const extra = res.response.data.dobokRegistered ? ' (Dobok anotado en Stock)' : '';
            ctx.toast(`Cobro registrado${extra}.`, 'ok');
            await loadRemote();
          }
        } catch (err) {
          playError();
          ctx.toast(err.message, 'err');
        }
      });
    });
  }

  function openArqueoModal() {
    const html = `
      <form id="arqueo-form" class="form-stack">
        <div class="field">
          <label for="arq-cuenta">Cuenta a arquear</label>
          <select id="arq-cuenta">
            ${CUENTAS.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join('')}
          </select>
        </div>
        <div id="arq-diff-info" class="alert-box alert-blue"></div>
        <div class="field">
          <label for="arq-saldo">Saldo real contado (€)</label>
          <input id="arq-saldo" type="number" step="0.01" inputmode="decimal" required>
        </div>
        <div class="field">
          <label for="arq-nota">Motivo / Nota</label>
          <input id="arq-nota" type="text" placeholder="Ej. Arqueo cierre semana">
        </div>
        <button type="submit" class="btn btn-amber btn-lg">Aplicar Arqueo</button>
      </form>
    `;

    ctx.openModal('Arqueo Exacto de Caja', html, (modalEl) => {
      const cuentaSel = modalEl.querySelector('#arq-cuenta');
      const saldoInput = modalEl.querySelector('#arq-saldo');
      const infoEl = modalEl.querySelector('#arq-diff-info');

      function updateDiff() {
        const cuenta = cuentaSel.value;
        const actual = Number(data.cuentas?.[cuenta] || 0);
        const real = Number(saldoInput.value);
        if (saldoInput.value === '' || Number.isNaN(real)) {
          infoEl.textContent = `Saldo actual en sistema: ${fmtEur(actual)}`;
        } else {
          const diff = real - actual;
          infoEl.textContent = `Sistema: ${fmtEur(actual)} → Ajuste automático: ${diff >= 0 ? '+' : ''}${fmtEur(diff)}`;
        }
      }

      cuentaSel.addEventListener('change', () => {
        saldoInput.value = Number(data.cuentas?.[cuentaSel.value] || 0);
        updateDiff();
      });
      saldoInput.addEventListener('input', updateDiff);
      saldoInput.value = Number(data.cuentas?.[cuentaSel.value] || 0);
      updateDiff();

      modalEl.querySelector('#arqueo-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const cuenta = cuentaSel.value;
        const saldoReal = Number(saldoInput.value);
        const nota = modalEl.querySelector('#arq-nota').value.trim();

        try {
          const res = await executeOrQueue(
            'PWA_CAJA_SET_EXACT',
            { cuenta, saldoReal, nota },
            `Arqueo ${cuenta}`
          );
          ctx.closeModal();
          playSuccess();
          if (res.queued) {
            ctx.toast('Sin señal: arqueo guardado en cola offline.', 'warn');
          } else {
            ctx.toast('Saldo ajustado con éxito.', 'ok');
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
      const res = await callApi('PWA_GET_CAJA', { limitMovements: 40 });
      data = res.data;
      setModuleCache('caja', data);
      render();
      ctx.setSubtitle('Actualizado ahora');
    } catch (err) {
      if (data) {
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
