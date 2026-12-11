import { callApi } from '../api.js';
import { tr } from '../i18n.js';
import { formatMoney, getCurrencySymbol, getProfile, isFeatureEnabled } from '../profile.js';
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
  return formatMoney(n);
}

function getAccountsList(data) {
  const keys = Object.keys(data?.cuentas || {}).filter((k) => k !== 'updatedAt');
  if (keys.length) return keys;
  return getProfile().accounts || ['Efectivo', 'Banco Personal', 'Cuenta ASD'];
}

function getMetodosList() {
  return getProfile().paymentMethods || ['Contanti', 'Conto ASD', 'Banco Personal', 'Bonifico', 'Recepción Gym'];
}

function planHasDobok(plan) {
  if (!plan) return false;
  if (plan.incluyeDobok === true) return true;
  return String(plan.incluyeDobok || '').trim().toLowerCase().startsWith('s');
}

export async function renderCajaView(container, ctx) {
  let destroyed = false;
  const isAlive = () => !destroyed && (ctx.isActive ? ctx.isActive() : true);
  let data = getModuleCache('caja')?.data || null;
  let showCompromisos = false;
  let showAlertas = true;

  function render() {
    if (!isAlive()) return;
    if (!data) {
      container.innerHTML = `<div class="card"><p>${tr('Cargando saldos y movimientos...', 'Caricamento saldi e movimenti...')}</p></div>`;
      return;
    }

    const isAsd = isFeatureEnabled('asdCompliance');
    const c = data.cuentas || {};
    const accountKeys = getAccountsList(data);
    const alertas = data.cuotasAlertas || { vencidos: [], esteMes: [], proximoMes: [] };
    const totalAlertas =
      (alertas.vencidos?.length || 0) +
      (alertas.esteMes?.length || 0) +
      (alertas.proximoMes?.length || 0);

    container.innerHTML = `
      <div class="card hero-card">
        <div class="hero-label">${tr('Total Disponible', 'Totale Disponibile')}</div>
        <div class="hero-amount">${fmtEur(data.totalDisponible)}</div>
        <div class="accounts-grid">
          ${accountKeys
            .slice(0, 3)
            .map(
              (acc) => `
              <div class="account-box">
                <small>${esc(acc)}</small>
                <strong>${fmtEur(c[acc])}</strong>
              </div>`
            )
            .join('')}
        </div>
        <div class="hint" style="color:#94a3b8;margin-top:8px;">${tr('Última act.:', 'Ultimo agg.:')} ${esc(c.updatedAt || '—')}</div>
      </div>

      <div class="grid-2" style="margin-bottom:12px;">
        <button type="button" id="caja-btn-ingreso" class="btn btn-success">+ ${tr('Ingreso', 'Entrata')}</button>
        <button type="button" id="caja-btn-gasto" class="btn btn-danger">- ${tr('Gasto', 'Uscita')}</button>
        <button type="button" id="caja-btn-cuota" class="btn btn-primary">${tr('Cobrar Cuota', 'Incassa Quota')}</button>
        <button type="button" id="caja-btn-arqueo" class="btn btn-outline">${tr('Arqueo Exacto', 'Verifica Cassa')}</button>
      </div>

      <div class="card">
        <div class="card-header">
          <h3 class="card-title">${tr('Cuotas por Cobrar', 'Quote da Incassare')} (${totalAlertas})</h3>
          <button type="button" id="toggle-alertas" class="btn btn-ghost btn-sm">${showAlertas ? tr('Ocultar', 'Nascondi') : tr('Ver', 'Vedi')}</button>
        </div>
        ${
          showAlertas
            ? renderAlertasHtml(alertas)
            : `<p class="hint" style="margin:0;">${tr('Vencidas:', 'Scadute:')} ${alertas.vencidos?.length || 0} · ${tr('Este mes:', 'Questo mese:')} ${alertas.esteMes?.length || 0}</p>`
        }
      </div>

      <div class="card">
        <div class="card-header">
          <h3 class="card-title">${tr('Apartados / Compromisos', 'Accantonamenti')} (${data.compromisos?.length || 0})</h3>
          <button type="button" id="toggle-compromisos" class="btn btn-ghost btn-sm">${showCompromisos ? tr('Ocultar', 'Nascondi') : tr('Ver', 'Vedi')}</button>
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
            : `<p class="hint" style="margin:0;">${
                isAsd
                  ? tr('Tocá "Ver" para consultar fondos apartados (filas 6–10 de CAJA).', 'Tocca "Vedi" per consultare i fondi accantonati.')
                  : 'Tocá "Ver" para consultar fondos apartados.'
              }</p>`
        }
      </div>

      <div class="card">
        <div class="card-header">
          <h3 class="card-title">${tr('Últimos Movimientos', 'Ultimi Movimenti')}</h3>
          <span class="badge badge-gray">${(data.movimientos || []).length}</span>
        </div>
        ${
          (data.movimientos || []).length === 0
            ? `<p class="hint">${tr('Sin movimientos registrados.', 'Nessun movimento registrato.')}</p>`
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
      { title: tr('Vencidos', 'Scaduti'), items: alertas.vencidos || [], badge: 'badge-red' },
      { title: tr('Vence este mes', 'Scade questo mese'), items: alertas.esteMes || [], badge: 'badge-amber' },
      { title: tr('Próximo mes', 'Prossimo mese'), items: alertas.proximoMes || [], badge: 'badge-blue' }
    ];
    const hasAny = groups.some((g) => g.items.length > 0);
    if (!hasAny) return `<p class="hint" style="margin:0;">${tr('Todas las cuotas al día.', 'Tutte le quote in regola.')}</p>`;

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
                  <div class="hint">${esc(a.dojang)}${mod} · ${tr('Cobro:', 'Scad.:')} ${esc(cobro)}</div>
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
                    data-alert-dojang="${esc(a.dojang || '')}">${tr('Cobrar', 'Incassa')}</button>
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
    const isAsd = isFeatureEnabled('asdCompliance');
    const metodos = getMetodosList();
    const metodoOptions =
      mov.metodo && !metodos.includes(mov.metodo)
        ? [mov.metodo, ...metodos]
        : metodos;

    const html = `
      <form id="edit-mov-form" class="form-stack">
        <div class="kv-item">
          <small>${tr('Registro original', 'Voce originale')} (#${esc(mov.row)})</small>
          <strong>${esc(mov.fecha)} · ${esc(mov.alumno)}</strong>
        </div>
        <div class="field">
          <label for="emov-tipo">${tr('Tipo / Concepto', 'Tipo / Causale')}</label>
          <input id="emov-tipo" type="text" required value="${esc(mov.tipo)}">
        </div>
        <div class="grid-2">
          <div class="field">
            <label for="emov-importe">${tr('Importe', 'Importo')} (${esc(getCurrencySymbol())}, ${tr('negativo si egreso', 'negativo se uscita')})</label>
            <input id="emov-importe" type="number" step="0.01" inputmode="decimal" required value="${esc(mov.importe)}">
          </div>
          <div class="field">
            <label for="emov-metodo">${tr('Método', 'Metodo')}</label>
            <select id="emov-metodo">
              ${metodoOptions.map((m) => `<option value="${esc(m)}" ${mov.metodo === m ? 'selected' : ''}>${esc(m)}</option>`).join('')}
            </select>
          </div>
        </div>
        <div class="field">
          <label for="emov-detalle">${tr('Detalle', 'Dettaglio')}</label>
          <input id="emov-detalle" type="text" value="${esc(mov.detalle || '')}">
        </div>
        <label style="display:flex;align-items:center;gap:8px;font-weight:600;font-size:0.86rem;">
          <input id="emov-adj" type="checkbox" checked>
          ${tr('Ajustar saldo correspondiente en Caja', 'Aggiorna saldo corrispondente in Cassa')}
        </label>
        <div class="grid-2">
          <button type="submit" class="btn btn-primary">${tr('Guardar Cambios', 'Salva Modifiche')}</button>
          <button type="button" id="emov-delete-btn" class="btn btn-danger">${tr('Eliminar', 'Elimina')}</button>
        </div>
      </form>
    `;

    ctx.openModal(tr('Editar / Eliminar Movimiento', 'Modifica / Elimina Movimento'), html, (modalEl) => {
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
          if (res.queued) ctx.toast(tr('Sin señal: edición en cola offline.', 'Offline: modifica in coda.'), 'warn');
          else {
            ctx.toast(tr('Movimiento actualizado.', 'Movimento aggiornato.'), 'ok');
            await loadRemote();
          }
        } catch (err) {
          playError();
          if (err.errorCode === 'CONFLICT') {
            ctx.closeModal();
            ctx.toast(tr('La planilla cambió: actualizando movimientos...', 'Il foglio è cambiato: aggiornamento...'), 'warn');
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
        const confirmTxt = isAsd
          ? tr('¿Eliminar este movimiento de MOVIMENTI?', 'Eliminare questo movimento da MOVIMENTI?')
          : '¿Eliminar este movimiento?';
        if (typeof window !== 'undefined' && !window.confirm(confirmTxt)) {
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
          if (res.queued) ctx.toast(tr('Sin señal: eliminación en cola offline.', 'Offline: eliminazione in coda.'), 'warn');
          else {
            ctx.toast(tr('Movimiento eliminado.', 'Movimento eliminato.'), 'ok');
            await loadRemote();
          }
        } catch (err) {
          playError();
          if (err.errorCode === 'CONFLICT') {
            ctx.closeModal();
            ctx.toast(tr('La planilla cambió: actualizando movimientos...', 'Il foglio è cambiato: aggiornamento...'), 'warn');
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
    const cuentas = getAccountsList(data);
    const sedes = getProfile().sedes || ['Dojang'];
    const cur = getCurrencySymbol();
    const isAsd = isFeatureEnabled('asdCompliance');
    const html = `
      <form id="mov-form" class="form-stack">
        <div class="field">
          <label for="mov-cuenta">${tr('Cuenta', 'Conto')}</label>
          <select id="mov-cuenta">
            ${cuentas.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join('')}
          </select>
        </div>
        <div class="field">
          <label for="mov-monto">${tr('Monto', 'Importo')} (${esc(cur)})</label>
          <input id="mov-monto" type="number" step="0.01" min="0.01" inputmode="decimal" required placeholder="${cur === '$' ? 'Ej. 15000' : 'Es. 55'}">
        </div>
        <div class="field">
          <label for="mov-concepto">${tr('Concepto', 'Causale')}</label>
          <input id="mov-concepto" type="text" required placeholder="${isIngreso ? tr('Ej. Venta camiseta', 'Es. Vendita t-shirt') : tr('Ej. Alquiler sala', 'Es. Affitto palestra')}">
        </div>
        <div class="field">
          <label for="mov-sede">Sede</label>
          <select id="mov-sede">
            ${isAsd ? '<option value="Arezzo">Arezzo (General)</option>' : '<option value="Dojang">General</option>'}
            ${sedes.map((s) => `<option value="${esc(s)}">${esc(s)}</option>`).join('')}
          </select>
        </div>
        <button type="submit" class="btn ${isIngreso ? 'btn-success' : 'btn-danger'} btn-lg">
          ${isIngreso ? tr('Confirmar Ingreso', 'Conferma Entrata') : tr('Confirmar Gasto', 'Conferma Uscita')}
        </button>
      </form>
    `;

    ctx.openModal(isIngreso ? tr('Registrar Ingreso', 'Registra Entrata') : tr('Registrar Gasto', 'Registra Uscita'), html, (modalEl) => {
      modalEl.querySelector('#mov-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const cuenta = modalEl.querySelector('#mov-cuenta').value;
        const monto = Number(modalEl.querySelector('#mov-monto').value);
        const concepto = modalEl.querySelector('#mov-concepto').value.trim();
        const sede = modalEl.querySelector('#mov-sede').value;
        const metodo = isAsd
          ? cuenta === 'Efectivo'
            ? 'Contanti'
            : cuenta === 'Cuenta ASD'
              ? 'Conto ASD'
              : 'Banco Personal'
          : cuenta;

        try {
          const res = await executeOrQueue(
            'PWA_CAJA_MOVEMENT',
            { tipo, cuenta, monto, concepto, metodo, sede },
            `${tipo} ${monto}${cur}`
          );
          ctx.closeModal();
          if (isIngreso) playCash();
          else playSuccess();
          if (res.queued) {
            ctx.toast(tr('Sin señal: movimiento en cola offline.', 'Offline: movimento salvato in coda.'), 'warn');
          } else {
            ctx.toast(tr('Movimiento registrado en Caja.', 'Movimento registrato in Cassa.'), 'ok');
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
    const metodos = getMetodosList();
    const cur = getCurrencySymbol();
    const isAsd = isFeatureEnabled('asdCompliance');

    const html = `
      <form id="cuota-form" class="form-stack">
        <div class="field">
          <label for="cuota-alumno">${tr('Alumno', 'Allievo')}</label>
          <select id="cuota-alumno" required>
            <option value="">${tr('Seleccionar alumno...', 'Seleziona allievo...')}</option>
            ${alumnos
              .map(
                (a) =>
                  `<option value="${esc(a.id)}" ${a.id === preselectedId ? 'selected' : ''}>${esc(a.alumno)} (${esc(a.id)})</option>`
              )
              .join('')}
          </select>
        </div>

        <div class="field">
          <label for="cuota-plan">${isAsd ? tr('Plan / Abbonamento', 'Piano / Abbonamento') : 'Plan de Cuota'}</label>
          <select id="cuota-plan" required>
            ${planes
              .map(
                (p) =>
                  `<option value="${esc(p.codigo)}">${esc(isAsd ? (p.nombreIt || p.nombre) : (p.nombre || p.nombreIt))} — ${p.precioInd}${cur}</option>`
              )
              .join('')}
          </select>
        </div>

        <div class="grid-2">
          <div class="field">
            <label for="cuota-tier">${tr('Tarifa', 'Tariffa')}</label>
            <select id="cuota-tier">
              <option value="ind">${tr('Individual', 'Individuale')}</option>
              <option value="fam2">${tr('Familia 2', 'Famiglia 2')}</option>
              <option value="fam3">${tr('Familia 3+', 'Famiglia 3+')}</option>
            </select>
          </div>
          <div class="field">
            <label for="cuota-monto">${tr('Importe', 'Importo')} (${esc(cur)})</label>
            <input id="cuota-monto" type="number" step="0.01" inputmode="decimal">
          </div>
        </div>

        <div class="field">
          <label for="cuota-metodo">${tr('Medio de pago', 'Metodo di pagamento')}</label>
          <select id="cuota-metodo">
            ${metodos.map((m) => `<option value="${esc(m)}">${esc(m)}</option>`).join('')}
          </select>
        </div>

        <div id="cuota-dobok-group" class="field hidden">
          <label for="cuota-dobok-size">${tr('Talle Dobok (opcional)', 'Taglia Dobok (opzionale)')}</label>
          <input id="cuota-dobok-size" type="text" placeholder="${tr('Ej. 140 cm / 170 cm', 'Es. 140 cm / 170 cm')}">
        </div>

        <div id="cuota-warnings"></div>

        <div class="field">
          <label for="cuota-notas">${tr('Notas (opcional)', 'Note (opzionale)')}</label>
          <input id="cuota-notas" type="text" placeholder="${tr('Ej. Pago en clase', 'Es. Pagato a lezione')}">
        </div>

        <button type="submit" class="btn btn-primary btn-lg">${tr('Registrar Cobro', 'Registra Pagamento')}</button>
      </form>
    `;

    ctx.openModal(tr('Cobrar Cuota / Pack', 'Incassa Quota / Pack'), html, (modalEl) => {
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
          notes.push(
            `<div class="alert-box alert-blue">${
              isAsd
                ? tr('Incluye Dobok: se desdobla en 2 líneas en MOVIMENTI y suma 1 a STOCK In Arrivo.', 'Include Dobok: registrato in 2 righe nei Movimenti e +1 in Arrivo.')
                : 'Incluye Dobok en el cobro.'
            }</div>`
          );
        }
        if (metodoSel.value === 'Recepción Gym') {
          notes.push(`<div class="alert-box alert-amber">${tr('Recepción Gym: actualiza CUOTAS y MOVIMENTI sin sumar al saldo de CAJA.', 'Reception Gym: aggiorna Quote e Movimenti senza sommare al saldo Cassa.')}</div>`);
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
            ctx.toast(tr('Sin señal: cobro guardado en cola offline.', 'Offline: pagamento salvato in coda.'), 'warn');
          } else {
            const extra = res.response.data.dobokRegistered ? tr(' (Dobok anotado en Stock)', ' (Dobok segnato in Magazzino)') : '';
            ctx.toast(`${tr('Cobro registrado', 'Pagamento registrato')}${extra}.`, 'ok');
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
    const cuentas = getAccountsList(data);
    const cur = getCurrencySymbol();
    const html = `
      <form id="arqueo-form" class="form-stack">
        <div class="field">
          <label for="arq-cuenta">${tr('Cuenta a arquear', 'Conto da verificare')}</label>
          <select id="arq-cuenta">
            ${cuentas.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join('')}
          </select>
        </div>
        <div id="arq-diff-info" class="alert-box alert-blue"></div>
        <div class="field">
          <label for="arq-saldo">${tr('Saldo real contado', 'Saldo reale contato')} (${esc(cur)})</label>
          <input id="arq-saldo" type="number" step="0.01" inputmode="decimal" required>
        </div>
        <div class="field">
          <label for="arq-nota">${tr('Motivo / Nota', 'Motivo / Nota')}</label>
          <input id="arq-nota" type="text" placeholder="${tr('Ej. Arqueo cierre semana', 'Es. Verifica chiusura settimana')}">
        </div>
        <button type="submit" class="btn btn-amber btn-lg">${tr('Aplicar Arqueo', 'Applica Verifica')}</button>
      </form>
    `;

    ctx.openModal(tr('Arqueo Exacto de Caja', 'Verifica Esatta Cassa'), html, (modalEl) => {
      const cuentaSel = modalEl.querySelector('#arq-cuenta');
      const saldoInput = modalEl.querySelector('#arq-saldo');
      const infoEl = modalEl.querySelector('#arq-diff-info');

      function updateDiff() {
        const cuenta = cuentaSel.value;
        const actual = Number(data.cuentas?.[cuenta] || 0);
        const real = Number(saldoInput.value);
        if (saldoInput.value === '' || Number.isNaN(real)) {
          infoEl.textContent = `${tr('Saldo actual en sistema:', 'Saldo attuale a sistema:')} ${fmtEur(actual)}`;
        } else {
          const diff = real - actual;
          infoEl.textContent = `${tr('Sistema:', 'Sistema:')} ${fmtEur(actual)} → ${tr('Ajuste automático:', 'Rettifica automatica:')} ${diff >= 0 ? '+' : ''}${fmtEur(diff)}`;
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
            ctx.toast(tr('Sin señal: arqueo guardado en cola offline.', 'Offline: verifica salvata in coda.'), 'warn');
          } else {
            ctx.toast(tr('Saldo ajustado con éxito.', 'Saldo aggiornato.'), 'ok');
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
    if (!isAlive()) return;
    try {
      const res = await callApi('PWA_GET_CAJA', { limitMovements: 40 });
      if (!isAlive()) return;
      data = res.data;
      setModuleCache('caja', data);
      render();
      ctx.setSubtitle(tr('Actualizado ahora', 'Aggiornato ora'));
    } catch (err) {
      if (!isAlive()) return;
      if (data) {
        ctx.setSubtitle(tr('Usando caché local', 'Cache locale'));
      } else {
        container.innerHTML = `<div class="card"><div class="alert-box alert-red">${esc(err.message)}</div></div>`;
      }
    }
  }

  render();
  await loadRemote();
  return {
    refresh: loadRemote,
    destroy: () => {
      destroyed = true;
    }
  };
}
