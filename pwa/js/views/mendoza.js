import { callApi, callRedAdminApi } from '../api.js';
import { fmtArs as fmtCatArs, openBulkCatalogPctModal, openSaveCatalogItemModal } from '../catalogAdmin.js';
import { tr } from '../i18n.js';
import { getProfile, isCloudflareBackendUrl, isFeatureEnabled, isUsted } from '../profile.js';
import {
  clearRedAdminSession,
  getConfig,
  getModuleCache,
  getRedAdminSession,
  setModuleCache,
  setRedAdminSession
} from '../storage.js';
import { playError, playSuccess, playTap } from '../sound.js';

const DEFAULT_RED_API_URL = 'https://chs-red-api.chs-red-api.workers.dev';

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

function fmtInstMoney(n, currency) {
  const num = Number(n || 0);
  if (currency === 'EUR') {
    return `${num.toLocaleString('es-AR', { minimumFractionDigits: 0, maximumFractionDigits: 2 })} €`;
  }
  return fmtArs(num);
}

function hasValidSecondarySession() {
  const rs = getRedAdminSession();
  return Boolean(rs && rs.token && rs.apiUrl && new Date(rs.expiresAt || 0).getTime() > Date.now());
}

export async function renderMendozaView(container, ctx) {
  const profile = getProfile();
  const isMaster = profile.role === 'master';
  const isDirectD1 = isCloudflareBackendUrl();
  const isDemo = getConfig().mode === 'demo';
  const usted = isUsted();
  let subTab = isMaster ? 'global' : 'red';
  let data = getModuleCache('mendoza')?.data || null;
  let globalData = isMaster ? getModuleCache('red_global')?.data || null : null;
  let secondaryMzaData = null;
  let feedbackData = null;
  let notice = '';
  let showInformativos = false;
  let destroyed = false;

  const isMiRed = !isMaster && profile.networkView?.tabTitle === 'Mi Red';
  ctx.setSubtitle?.(
    isMaster
      ? 'Tablero Internacional y Red Mendoza'
      : isMiRed
        ? 'Mi Red en vivo y liquidaciones'
        : tr('Red Argentina en vivo y liquidación ARS', 'Rete Argentina live e rendiconto ARS')
  );

  function getAdminContext() {
    if (isDirectD1 && isFeatureEnabled('canManageInstructors')) {
      return {
        mode: 'direct',
        apiUrl: String(getConfig().apiUrl || '').trim(),
        userId: profile.userId,
        publicSlug: profile.publicSlug || profile.userId,
        inviteCode: secondaryMzaData?.inviteCode || data?.inviteCode || profile.inviteCode || '',
        call: (act, p) => callApi(act, p)
      };
    }
    if (!isDirectD1 && !isDemo && hasValidSecondarySession()) {
      const rs = getRedAdminSession();
      return {
        mode: 'secondary',
        apiUrl: rs.apiUrl,
        userId: rs.profile?.userId || rs.userId || 'pablo',
        publicSlug: rs.profile?.publicSlug || rs.profile?.userId || rs.userId || 'pablo',
        inviteCode: secondaryMzaData?.inviteCode || rs.profile?.inviteCode || '',
        call: (act, p) => callRedAdminApi(act, p)
      };
    }
    return null;
  }

  function buildInviteUrl(adminCtx) {
    if (!adminCtx?.apiUrl || !adminCtx?.inviteCode || !adminCtx?.userId) return '';
    try {
      const origin = new URL(adminCtx.apiUrl).origin;
      const slug = adminCtx.publicSlug || adminCtx.userId;
      return `${origin}/f/${encodeURIComponent(slug)}/alta_instructor?k=${encodeURIComponent(adminCtx.inviteCode)}`;
    } catch (_) {
      return '';
    }
  }

  async function copyText(text, label) {
    if (!text) {
      ctx.toast('Falta URL o código de invitación.', 'warn');
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      playSuccess();
      ctx.toast(`${label} copiado.`, 'ok');
    } catch (_) {
      ctx.toast('No se pudo copiar automáticamente.', 'warn');
    }
  }

  function openConnectRedModal() {
    const prev = getRedAdminSession();
    const html = `
      <form id="mza-connect-form" class="form-stack">
        <p class="hint" style="margin:0;">${tr('Conectá tu usuario de gestión Red CHS (<strong>pablo</strong>) dentro de Arezzo por 30 días para crear instructores, copiar tu enlace de alta y ver fichas/salones en vivo.', 'Collega il tuo utente di gestione Red CHS (<strong>pablo</strong>) dentro Arezzo per 30 giorni per creare istruttori, copiare il link di iscrizione e vedere schede/Dojang in tempo reale.')}</p>
        <div class="field">
          <label for="rc-url">${tr('Servidor Red CHS', 'Server Red CHS')}</label>
          <input id="rc-url" type="url" value="${esc(prev?.apiUrl || DEFAULT_RED_API_URL)}" required>
        </div>
        <div class="grid-2">
          <div class="field">
            <label for="rc-uid">${tr('Usuario ID', 'ID Utente')}</label>
            <input id="rc-uid" type="text" value="${esc(prev?.userId || 'pablo')}" required>
          </div>
          <div class="field">
            <label for="rc-pin">PIN Red CHS</label>
            <input id="rc-pin" type="password" inputmode="numeric" required placeholder="••••">
          </div>
        </div>
        <button type="submit" id="rc-submit" class="btn btn-primary">${tr('Conectar Gestión Red Mendoza', 'Collega Gestione Rete Mendoza')}</button>
      </form>
    `;
    ctx.openModal(tr('Conectar Red Mendoza', 'Collega Rete Mendoza'), html, (modalEl) => {
      modalEl.querySelector('#mza-connect-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const btn = modalEl.querySelector('#rc-submit');
        if (btn) btn.disabled = true;
        try {
          const apiUrl = modalEl.querySelector('#rc-url').value.trim();
          const userId = modalEl.querySelector('#rc-uid').value.trim().toLowerCase();
          const pin = modalEl.querySelector('#rc-pin').value.trim();
          const res = await callRedAdminApi('PWA_LOGIN', { userId, pin }, { apiUrl, token: '' });
          setRedAdminSession({
            apiUrl,
            userId,
            token: res.data.token,
            expiresAt: res.data.expiresAt,
            profile: res.data.profile || null
          });
          playSuccess();
          ctx.closeModal();
          ctx.toast('Gestión Red Mendoza conectada.', 'ok');
          await load(false);
        } catch (err) {
          playError();
          ctx.toast(err.message || 'No se pudo conectar.', 'err');
        } finally {
          if (btn) btn.disabled = false;
        }
      });
    });
  }

  function openBillingInstructionsModal(adminCtx) {
    const currentInstr = secondaryMzaData?.billingInstructions ?? data?.billingInstructions ?? profile.billingInstructions ?? '';
    const html = `
      <form id="mza-billing-form" class="form-stack">
        <p class="hint" style="margin:0;">Este texto lo ven tus instructores dentro de <strong>Ajustes → Mi Suscripción</strong> para saber dónde transferir o pagar.</p>
        <div class="field">
          <label for="mza-bi-txt">Alias / CVU / Link de pago y referencia mensual</label>
          <textarea id="mza-bi-txt" rows="4" placeholder="Ej. Alias: pablo.chs.mp · Valor mensual Red CHS: $... ARS · Enviar comprobante por WhatsApp.">${esc(currentInstr)}</textarea>
        </div>
        <button type="submit" id="mza-bi-save" class="btn btn-primary">Guardar datos de cobro</button>
      </form>
    `;
    ctx.openModal('Datos de Cobro (Suscripciones)', html, (modalEl) => {
      modalEl.querySelector('#mza-billing-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const btn = modalEl.querySelector('#mza-bi-save');
        if (btn) btn.disabled = true;
        try {
          await adminCtx.call('PWA_SAVE_BILLING_INSTRUCTIONS', {
            billingInstructions: modalEl.querySelector('#mza-bi-txt').value.trim()
          });
          playSuccess();
          ctx.closeModal();
          ctx.toast('Datos de cobro guardados.', 'ok');
          await load(false);
        } catch (err) {
          playError();
          ctx.toast(err.message || 'No se pudieron guardar los datos.', 'err');
        } finally {
          if (btn) btn.disabled = false;
        }
      });
    });
  }

  function openNewInstructorModal(adminCtx) {
    const html = `
      <form id="mza-new-inst-form" class="form-stack">
        <div class="grid-2">
          <div class="field">
            <label for="ni-id">Usuario ID (sin espacios)</label>
            <input id="ni-id" type="text" placeholder="ej: rocio_ar" required>
          </div>
          <div class="field">
            <label for="ni-dan">Grado Dan</label>
            <select id="ni-dan">
              <option value="1">1° Dan</option>
              <option value="2">2° Dan</option>
              <option value="3">3° Dan</option>
              <option value="4">4° Dan</option>
              ${isMaster ? '<option value="5">5° Dan</option>' : ''}
            </select>
          </div>
        </div>
        <div class="field">
          <label for="ni-name">Nombre completo</label>
          <input id="ni-name" type="text" placeholder="Sabonim / Instructor..." required>
        </div>
        <div class="grid-2">
          <div class="field">
            <label for="ni-sede">Sede inicial</label>
            <input id="ni-sede" type="text" placeholder="Ej: Sede Godoy Cruz" required>
          </div>
          <div class="field">
            <label for="ni-pin">PIN inicial (4-6 dígitos)</label>
            <input id="ni-pin" type="password" inputmode="numeric" minlength="4" maxlength="6" required>
          </div>
        </div>
        <div class="grid-2">
          <div class="field">
            <label for="ni-region">País / Moneda</label>
            <select id="ni-region">
              <option value="AR"${profile.currency !== 'EUR' ? ' selected' : ''}>Argentina (ARS $)</option>
              <option value="ES"${profile.currency === 'EUR' ? ' selected' : ''}>España / Europa (EUR €)</option>
            </select>
          </div>
          <div class="field">
            <label for="ni-cuota" id="ni-cuota-lbl">Cuota mensual base (${profile.currency === 'EUR' ? 'EUR €' : 'ARS'})</label>
            <input id="ni-cuota" type="number" value="${profile.currency === 'EUR' ? 50 : 35000}" min="0" step="${profile.currency === 'EUR' ? 5 : 500}">
          </div>
        </div>
        <label style="display:flex;align-items:center;gap:8px;font-size:0.86rem;cursor:pointer;">
          <input id="ni-has-line" type="checkbox">
          <span>Tiene instructores a cargo (habilitar Mi Red e invitación)</span>
        </label>
        <button type="submit" class="btn btn-primary">Crear Instructor en Red CHS</button>
      </form>
    `;
    ctx.openModal('Alta Rápida de Instructor', html, (modalEl) => {
      const regSel = modalEl.querySelector('#ni-region');
      const cuotaIn = modalEl.querySelector('#ni-cuota');
      const cuotaLbl = modalEl.querySelector('#ni-cuota-lbl');
      regSel?.addEventListener('change', () => {
        const isEur = regSel.value === 'ES';
        if (cuotaLbl) cuotaLbl.textContent = isEur ? 'Cuota mensual base (EUR €)' : 'Cuota mensual base (ARS)';
        if (cuotaIn) {
          cuotaIn.step = isEur ? '5' : '500';
          cuotaIn.value = isEur ? '50' : '35000';
        }
      });
      modalEl.querySelector('#mza-new-inst-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          const userId = modalEl.querySelector('#ni-id').value.trim().toLowerCase();
          const res = await adminCtx.call('PWA_ADMIN_CREATE_INSTRUCTOR', {
            userId,
            danRank: Number(modalEl.querySelector('#ni-dan').value),
            displayName: modalEl.querySelector('#ni-name').value.trim(),
            sede: modalEl.querySelector('#ni-sede').value.trim(),
            pin: modalEl.querySelector('#ni-pin').value.trim(),
            region: regSel?.value || 'AR',
            hasSubLine: Boolean(modalEl.querySelector('#ni-has-line')?.checked),
            cuotaDefault: Number(cuotaIn?.value || 0)
          });
          playSuccess();
          ctx.closeModal();
          ctx.toast(`Instructor ${res?.data?.instructor?.displayName || userId} creado.`, 'ok');
          await load(false);
        } catch (err) {
          playError();
          ctx.toast(err.message || 'No se pudo crear el instructor.', 'err');
        }
      });
    });
  }

  async function openInstructorDetailModal(adminCtx, targetUserId) {
    ctx.openModal('Ficha y Dojangs', `<div class="loading-state">Cargando ficha del instructor...</div>`);
    try {
      const res = await adminCtx.call('PWA_ADMIN_GET_INSTRUCTOR_DETAIL', { userId: targetUserId });
      const { instructor: inst, dojangs = [], rollup } = res.data;
      const studentFormUrl = `${new URL(adminCtx.apiUrl).origin}/f/${encodeURIComponent(inst.publicSlug || inst.userId)}/inscripcion`;
      const appUrl = `${window.location.origin}${window.location.pathname}#url=${encodeURIComponent(adminCtx.apiUrl)}&u=${encodeURIComponent(inst.loginHandle || inst.userId)}`;

      const dojangsHtml = dojangs.length
        ? dojangs
            .map(
              (d) => `
              <div class="dojang-edit-card">
                <div style="display:flex;justify-content:space-between;gap:6px;align-items:center;">
                  <strong>${esc(d.nombre)}</strong>
                  ${d.condicionSalon ? `<span class="badge badge-gray">${esc(d.condicionSalon)}</span>` : ''}
                </div>
                ${d.direccion ? `<div class="hint">📍 ${esc(d.direccion)}</div>` : ''}
                ${d.contactoSalon ? `<div class="hint">📞 Salón: ${esc(d.contactoSalon)}</div>` : ''}
                ${d.notas ? `<div class="hint">📝 ${esc(d.notas)}</div>` : ''}
                <div class="hint" style="margin-top:4px;">
                  <strong>Turnos (${(d.turnos || []).length}):</strong>
                  ${(d.turnos || []).map((t) => `${esc(t.label)}${t.scheduleTime ? ` (${esc(t.scheduleTime)})` : ''}`).join(' · ') || '—'}
                </div>
              </div>`
            )
            .join('')
        : `<div class="hint">Sin salones detallados aún.</div>`;

      const html = `
        <div class="form-stack">
          <div class="kv-grid">
            <div class="kv-item"><small>Instructor</small><strong>${esc(inst.displayName)} (${inst.danRank}° Dan)</strong></div>
            <div class="kv-item"><small>Usuario / Enlace / Estado</small><strong>${esc(inst.loginHandle || inst.userId)} · /f/${esc(inst.publicSlug || inst.userId)} · ${esc(inst.status)}</strong></div>
            <div class="kv-item"><small>Localidad</small><strong>${esc(inst.localidad || '—')}</strong></div>
            <div class="kv-item"><small>Último examen Dan</small><strong>${esc(inst.lastDanExamDate || '—')}</strong></div>
            <div class="kv-item"><small>WhatsApp / Email</small><strong>${esc(inst.phone || '—')} ${inst.email ? `· ${esc(inst.email)}` : ''}</strong></div>
            <div class="kv-item"><small>DNI / Nac.</small><strong>${esc(inst.dni || '—')} ${inst.fechaNacimiento ? `· ${esc(inst.fechaNacimiento)}` : ''}</strong></div>
            <div class="kv-item"><small>Alumnos cargados / declarados</small><strong>${rollup?.activeStudents ?? 0} en App · ~${inst.declaredStudentsTotal} declarados</strong></div>
            <div class="kv-item"><small>Cuota base (${esc(inst.currency || 'ARS')})</small><strong>${fmtInstMoney(inst.cuotaDefault, inst.currency)}</strong></div>
            <div class="kv-item"><small>Escalón Catálogo</small><strong>Escalón ${inst.catalogTier || inst.danRank || 1}${inst.catalogTierOverride ? ' (manual)' : ' (auto Dan)'}</strong></div>
          </div>
          ${inst.onboardingNotes ? `<div class="alert-box alert-blue">${esc(inst.onboardingNotes)}</div>` : ''}

          <div class="section-label" style="margin-top:4px;">Salones / Dojangs (${dojangs.length})</div>
          ${dojangsHtml}

          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <button type="button" id="id-copy-app" class="btn btn-outline btn-sm" style="flex:1;">Copiar App (#url=&u=)</button>
            <button type="button" id="id-copy-stu" class="btn btn-outline btn-sm" style="flex:1;">Copiar Enlace Alumnos</button>
            ${inst.phone ? `<a href="https://wa.me/${esc(inst.phone.replace(/\D+/g, ''))}" target="_blank" rel="noopener" class="btn btn-success btn-sm">WhatsApp</a>` : ''}
          </div>

          <form id="id-sub-upd" class="card form-stack" style="margin:4px 0 0;padding:12px;">
            <strong style="font-size:0.86rem;">Suscripción (${esc(inst.subscription?.label || 'Prueba')}${inst.subscription?.paidUntil ? ` · hasta ${esc(inst.subscription.paidUntil)}` : ''})</strong>
            <div style="display:flex;gap:6px;flex-wrap:wrap;">
              <button type="button" id="ids-plus30" class="btn btn-primary btn-sm" style="flex:1;">+30 días</button>
              <button type="button" id="ids-exempt" class="btn btn-outline btn-sm">${inst.subscription?.billingExempt ? 'Quitar cortesía' : 'Cortesía'}</button>
              <button type="button" id="ids-suspend" class="btn btn-outline btn-sm">${inst.subscription?.status === 'suspended' ? 'Reactivar' : 'Suspender'}</button>
            </div>
            <div style="display:flex;gap:6px;align-items:flex-end;">
              <div class="field" style="flex:1;">
                <label for="ids-date">Válido hasta (YYYY-MM-DD)</label>
                <input id="ids-date" type="date" value="${esc(inst.subscription?.paidUntil || '')}">
              </div>
              <button type="submit" class="btn btn-outline btn-sm">Fijar fecha</button>
            </div>
          </form>

          <form id="id-admin-upd" class="card form-stack" style="margin:4px 0 0;padding:12px;">
            <strong style="font-size:0.86rem;">Administrar acceso</strong>
            <div class="grid-2">
              <div class="field">
                <label for="idu-status">Estado</label>
                <select id="idu-status">
                  <option value="Activo" ${inst.status === 'Activo' ? 'selected' : ''}>Activo</option>
                  <option value="Pausado" ${inst.status === 'Pausado' ? 'selected' : ''}>Pausado</option>
                </select>
              </div>
              <div class="field">
                <label for="idu-dan">Grado Dan</label>
                <select id="idu-dan">
                  ${[1, 2, 3, 4, 5].map((d) => `<option value="${d}" ${inst.danRank === d ? 'selected' : ''}>${d}° Dan</option>`).join('')}
                </select>
              </div>
            </div>
            <div class="grid-2">
              <div class="field">
                <label for="idu-region">País / Moneda</label>
                <select id="idu-region">
                  <option value="AR" ${inst.currency !== 'EUR' ? 'selected' : ''}>Argentina (ARS $)</option>
                  <option value="ES" ${inst.currency === 'EUR' ? 'selected' : ''}>España / Europa (EUR €)</option>
                </select>
              </div>
              ${
                inst.role !== 'master'
                  ? `<div class="field">
                      <label for="idu-role">Rol en la Red</label>
                      <select id="idu-role">
                        <option value="instructor_ar" ${inst.role !== 'director_line' ? 'selected' : ''}>Instructor (Dojang propio)</option>
                        <option value="director_line" ${inst.role === 'director_line' ? 'selected' : ''}>Director de Línea (con Mi Red)</option>
                      </select>
                    </div>`
                  : '<div></div>'
              }
            </div>
            <div class="field">
              <label for="idu-tier">Escalón Catálogo AR</label>
              <select id="idu-tier">
                <option value="" ${!inst.catalogTierOverride ? 'selected' : ''}>Automático (según Dan: Escalón ${Math.min(5, Math.max(1, Number(inst.danRank || 1)))})</option>
                ${[1, 2, 3, 4, 5].map((t) => `<option value="${t}" ${Number(inst.catalogTierOverride) === t ? 'selected' : ''}>Escalón ${t} (manual)</option>`).join('')}
              </select>
            </div>
            <div class="field">
              <label for="idu-pin">Resetear PIN (opcional, 4-6 dígitos)</label>
              <input id="idu-pin" type="password" inputmode="numeric" minlength="4" maxlength="6" placeholder="Dejar vacío para no cambiar">
            </div>
            <button type="submit" class="btn btn-primary btn-sm">Guardar cambios de acceso</button>
          </form>
        </div>
      `;

      ctx.openModal(`Ficha · ${inst.displayName}`, html, (modalEl) => {
        modalEl.querySelector('#id-copy-app')?.addEventListener('click', () => copyText(appUrl, 'Acceso a la App'));
        modalEl.querySelector('#id-copy-stu')?.addEventListener('click', () => copyText(studentFormUrl, 'Enlace para alumnos'));

        const runSubUpdate = async (subPayload, okMsg) => {
          try {
            await adminCtx.call('PWA_ADMIN_UPDATE_SUBSCRIPTION', { userId: inst.userId, ...subPayload });
            playSuccess();
            ctx.closeModal();
            ctx.toast(okMsg, 'ok');
            await load(false);
          } catch (err) {
            playError();
            ctx.toast(err.message || 'No se pudo actualizar la suscripción.', 'err');
          }
        };
        modalEl.querySelector('#ids-plus30')?.addEventListener('click', () => runSubUpdate({ extendDays: 30 }, 'Suscripción extendida +30 días.'));
        modalEl.querySelector('#ids-exempt')?.addEventListener('click', () =>
          runSubUpdate(
            { billingExempt: !inst.subscription?.billingExempt, status: 'active' },
            inst.subscription?.billingExempt ? 'Cortesía removida.' : 'Cuenta marcada como cortesía exenta.'
          )
        );
        modalEl.querySelector('#ids-suspend')?.addEventListener('click', () =>
          runSubUpdate(
            { status: inst.subscription?.status === 'suspended' ? 'active' : 'suspended', billingExempt: false },
            inst.subscription?.status === 'suspended' ? 'Cuenta reactivada.' : 'Cuenta suspendida (solo lectura).'
          )
        );
        modalEl.querySelector('#id-sub-upd')?.addEventListener('submit', (ev) => {
          ev.preventDefault();
          const dt = modalEl.querySelector('#ids-date').value;
          if (!dt) return;
          runSubUpdate({ paidUntil: dt, status: 'active', billingExempt: false }, `Vencimiento fijado: ${dt}.`);
        });
        modalEl.querySelector('#id-admin-upd')?.addEventListener('submit', async (ev) => {
          ev.preventDefault();
          try {
            await adminCtx.call('PWA_ADMIN_UPDATE_INSTRUCTOR', {
              userId: inst.userId,
              status: modalEl.querySelector('#idu-status').value,
              danRank: Number(modalEl.querySelector('#idu-dan').value),
              region: modalEl.querySelector('#idu-region')?.value || undefined,
              role: modalEl.querySelector('#idu-role')?.value || undefined,
              catalogTier: modalEl.querySelector('#idu-tier').value ? Number(modalEl.querySelector('#idu-tier').value) : null,
              newPin: modalEl.querySelector('#idu-pin').value.trim()
            });
            playSuccess();
            ctx.closeModal();
            ctx.toast('Instructor actualizado.', 'ok');
            await load(false);
          } catch (err) {
            playError();
            ctx.toast(err.message || 'No se pudo actualizar.', 'err');
          }
        });
      });
    } catch (err) {
      playError();
      ctx.closeModal();
      ctx.toast(err.message || 'No se pudo abrir la ficha.', 'err');
    }
  }

  async function openNetworkCatalogModal(adminCtx, initialTab = 'orders') {
    ctx.openModal('Catálogo y Pedidos Red AR', `<div class="loading-state">Cargando pedidos consolidados y lista de precios...</div>`);
    try {
      const [ordRes, catRes] = await Promise.all([
        adminCtx.call('PWA_ADMIN_GET_NETWORK_ORDERS', {}),
        adminCtx.call('PWA_GET_CATALOG', { includeAllTiers: true, includeInactive: true })
      ]);
      let netOrders = ordRes.data || { orders: [], consolidated: [] };
      let netCatalog = catRes.data || { items: [] };
      let modalTab = initialTab;
      let searchTxt = '';

      const renderModalBody = (modalEl) => {
        const body = modalEl.querySelector('#mza-cat-modal-root');
        if (!body) return;
        const orders = netOrders.orders || [];
        const consolidated = netOrders.consolidated || [];
        const items = netCatalog.items || [];
        const q = searchTxt.trim().toLowerCase();
        const filteredItems = q
          ? items.filter((i) => `${i.nombre} ${i.categoria} ${i.subcategoria}`.toLowerCase().includes(q))
          : items;

        body.innerHTML = `
          <div class="mode-switch" style="margin-bottom:10px;">
            <button type="button" class="mode-btn ${modalTab === 'orders' ? 'active' : ''}" data-nc-tab="orders">Pedidos Red (${orders.length})</button>
            <button type="button" class="mode-btn ${modalTab === 'prices' ? 'active' : ''}" data-nc-tab="prices">Precios AR (${items.length})</button>
          </div>
          ${
            modalTab === 'orders'
              ? `
                <div class="alert-box alert-blue" style="margin-bottom:10px;">
                  Consolidado logístico ascendente: <strong>0 datos de alumnos</strong> y <strong>0 caja privada</strong>. Solo artículos, talles, cantidad y costo de escalón ($0 comisión de red).
                </div>
                <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px;">
                  <strong>Resumen Consolidado Activo (${consolidated.length})</strong>
                  ${consolidated.length ? `<button type="button" id="nc-copy-summary" class="btn btn-outline btn-sm">Copiar logística</button>` : ''}
                </div>
                ${
                  consolidated.length
                    ? `<div class="kv-list" style="margin-bottom:12px;">
                        ${consolidated
                          .map(
                            (c) => `
                            <div class="list-item">
                              <div><strong>${c.qty}× ${esc(c.nombre)}</strong><div class="hint">${esc(c.variante)}</div></div>
                              <span class="badge badge-gold">${esc(fmtCatArs(c.subtotalARS))}</span>
                            </div>`
                          )
                          .join('')}
                      </div>`
                    : `<p class="hint" style="margin-bottom:12px;">No hay artículos pendientes consolidados todavía.</p>`
                }
                <strong style="display:block;margin-bottom:6px;">Pedidos Elevados por Instructor (${orders.length})</strong>
                ${
                  orders.length
                    ? orders
                        .map(
                          (o) => `
                          <div class="dojang-edit-card">
                            <div style="display:flex;justify-content:space-between;gap:6px;align-items:center;">
                              <strong>${esc(o.instructorName)} (${o.danRank}° Dan)</strong>
                              <span class="badge badge-gray">${esc(o.stato)}</span>
                            </div>
                            <div class="hint">${esc(o.pedidoId)} · ${esc(o.sede)}${o.escalonApplied ? ` · Esc. ${o.escalonApplied}` : ''} · <strong>${esc(fmtCatArs(o.instructorCostARS))}</strong></div>
                            <div style="font-size:0.86rem;margin-top:4px;">${esc(o.detalle || o.resumen)}</div>
                          </div>`
                        )
                        .join('')
                    : `<p class="hint">Ningún instructor elevó pedidos a Dirección todavía.</p>`
                }
              `
              : `
                <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px;">
                  <button type="button" id="nc-bulk-pct" class="btn btn-outline btn-sm" style="flex:1;">Ajuste % inflación</button>
                  <button type="button" id="nc-add-item" class="btn btn-primary btn-sm" style="flex:1;">+ Nuevo artículo</button>
                </div>
                <div class="field" style="margin-bottom:8px;">
                  <input id="nc-search" type="search" value="${esc(searchTxt)}" placeholder="Buscar artículo para editar precios...">
                </div>
                <div class="form-stack">
                  ${filteredItems
                    .slice(0, 65)
                    .map((it) => {
                      const e = it.escalones || {};
                      return `
                        <div class="dojang-edit-card" style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
                          <div style="min-width:0;flex:1;">
                            <strong>${esc(it.nombre)}</strong> ${it.soloInstructor ? '<span class="badge badge-amber">Solo inst.</span>' : ''}
                            <div class="hint">${esc(it.categoria)} · Púb: ${it.precioPublicoARS === null ? '—' : fmtCatArs(it.precioPublicoARS)}</div>
                            <div class="hint">E1: ${e['1'] ?? '—'} · E2: ${e['2'] ?? '—'} · E3: ${e['3'] ?? '—'} · E4: ${e['4'] ?? 'est.'} · E5: ${e['5'] ?? '—'}</div>
                          </div>
                          <button type="button" class="btn btn-outline btn-sm" data-nc-edit="${esc(it.id)}">Editar</button>
                        </div>`;
                    })
                    .join('')}
                </div>
              `
          }
        `;

        body.querySelectorAll('[data-nc-tab]').forEach((b) => {
          b.addEventListener('click', () => {
            playTap();
            modalTab = b.getAttribute('data-nc-tab');
            renderModalBody(modalEl);
          });
        });

        body.querySelector('#nc-copy-summary')?.addEventListener('click', () => {
          playTap();
          const lines = consolidated.map((c) => `• ${c.qty}x ${c.nombre} (${c.variante}) — ${fmtCatArs(c.subtotalARS)}`);
          copyText(lines.join('\n'), 'Resumen consolidado');
        });

        body.querySelector('#nc-search')?.addEventListener('input', (ev) => {
          searchTxt = ev.target.value || '';
          const pos = ev.target.selectionStart;
          renderModalBody(modalEl);
          const inp = modalEl.querySelector('#nc-search');
          if (inp) {
            inp.focus();
            if (typeof pos === 'number') inp.setSelectionRange(pos, pos);
          }
        });

        body.querySelector('#nc-bulk-pct')?.addEventListener('click', () => {
          playTap();
          openBulkCatalogPctModal({
            ctx,
            callFn: (action, payload) => adminCtx.call(action, payload),
            onSaved: () => openNetworkCatalogModal(adminCtx, 'prices')
          });
        });

        body.querySelector('#nc-add-item')?.addEventListener('click', () => {
          playTap();
          openSaveCatalogItemModal({
            ctx,
            callFn: (action, payload) => adminCtx.call(action, payload),
            onSaved: () => openNetworkCatalogModal(adminCtx, 'prices')
          });
        });

        body.querySelectorAll('[data-nc-edit]').forEach((b) => {
          b.addEventListener('click', () => {
            playTap();
            const id = b.getAttribute('data-nc-edit');
            const item = (netCatalog.items || []).find((x) => x.id === id);
            if (!item) return;
            openSaveCatalogItemModal({
              ctx,
              callFn: (action, payload) => adminCtx.call(action, payload),
              item,
              onSaved: () => openNetworkCatalogModal(adminCtx, 'prices')
            });
          });
        });
      };

      ctx.openModal('Catálogo y Pedidos Red AR', `<div id="mza-cat-modal-root"></div>`, (modalEl) => {
        renderModalBody(modalEl);
      });
    } catch (err) {
      playError();
      ctx.closeModal();
      ctx.toast(err.message || 'No se pudo cargar Catálogo Red.', 'err');
    }
  }

  function openManageFeedbackModal(adminCtx, item) {
    const html = `
      <form id="mza-fb-form" class="form-stack">
        <div class="alert-box alert-blue" style="margin:0;">
          <strong>${esc(item.userDisplayName)}</strong> (${esc(item.category)})<br>
          <strong>${esc(item.title)}</strong><br>
          <span style="font-size:0.84rem;">${esc(item.detail)}</span>
        </div>
        <div class="field">
          <label for="mfb-status">Estado</label>
          <select id="mfb-status">
            ${['Pendiente', 'En curso', 'Resuelto'].map((st) => `<option value="${st}" ${item.status === st ? 'selected' : ''}>${st}</option>`).join('')}
          </select>
        </div>
        <div class="field">
          <label for="mfb-reply">Respuesta para el instructor</label>
          <textarea id="mfb-reply" rows="3" placeholder="Ej. Listo, ya cargamos tus protecciones o ajustamos el formulario.">${esc(item.adminReply || '')}</textarea>
        </div>
        <button type="submit" class="btn btn-primary btn-lg">Guardar respuesta</button>
      </form>
    `;
    ctx.openModal(`Buzón App · ${item.id}`, html, (modalEl) => {
      modalEl.querySelector('#mza-fb-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        playTap();
        try {
          const res = await adminCtx.call('PWA_ADMIN_UPDATE_FEEDBACK', {
            id: item.id,
            status: modalEl.querySelector('#mfb-status').value,
            adminReply: modalEl.querySelector('#mfb-reply').value.trim()
          });
          feedbackData = res?.data || feedbackData;
          playSuccess();
          ctx.closeModal();
          ctx.toast('Buzón actualizado.', 'ok');
          render();
        } catch (err) {
          playError();
          ctx.toast(err.message || 'No se pudo actualizar el pedido.', 'err');
        }
      });
    });
  }

  function render() {
    if (destroyed) return;
    if (!data) {
      container.innerHTML = `<div class="card"><div class="loading-state">Cargando Red Argentina...</div></div>`;
      return;
    }

    const adminCtx = getAdminContext();
    const liveInstructors = secondaryMzaData?.liveInstructors || (Array.isArray(data.liveInstructors) ? data.liveInstructors : []);
    const mendoza = Array.isArray(data.mendoza) ? data.mendoza : [];
    const isBridgeMode = data.bridgeConnected === true || Boolean(secondaryMzaData);
    const liq = data.mendozaLiq || { saldoPendienteARS: 0, totalDevengadoARS: 0, eventos: [], informativos: [] };
    const eventos = Array.isArray(liq.eventos) ? liq.eventos : [];
    const informativos = Array.isArray(liq.informativos) ? liq.informativos : [];
    const censoGlobal = Array.isArray(globalData?.censoGlobal) ? globalData.censoGlobal : [];
    const manageable = secondaryMzaData?.manageableInstructors || (Array.isArray(data.manageableInstructors) ? data.manageableInstructors : []);
    const inviteUrl = buildInviteUrl(adminCtx);

    const liveCardsHtml = liveInstructors
      .map((r) => {
        const instMeta = manageable.find((m) => m.userId === r.userId);
        const canManage = Boolean(adminCtx && (instMeta || adminCtx.mode === 'direct' || adminCtx.mode === 'secondary'));
        const declared = Number(r.declaredStudentsTotal || 0);
        const loaded = Number(r.activosCount || 0);
        const alumText = declared > 0 && loaded < declared ? `${loaded} App / ~${declared} decl.` : `${loaded} alum.`;
        const sub = r.subscription || null;
        const subBadgeCls =
          sub?.status === 'suspended'
            ? 'badge-red'
            : sub?.status === 'grace'
              ? 'badge-amber'
              : sub?.status === 'active' || sub?.status === 'exempt'
                ? 'badge-green'
                : 'badge-blue';
        return `
          <div class="card">
            <div class="card-header" style="margin-bottom:8px;">
              <div>
                <h3 class="card-title">${esc(r.nombre)} (${r.gradoDan}° Dan)</h3>
                <p class="card-sub">${r.localidad ? `${esc(r.localidad)} · ` : ''}Últ. act: ${esc(r.ultimaActividad || r.updatedAt || '—')}</p>
              </div>
              <div style="display:flex;gap:4px;flex-wrap:wrap;justify-content:flex-end;">
                <span class="badge badge-gold">${Number(r.sedesCount || 0)} sedes · ${esc(alumText)}</span>
                ${sub ? `<span class="badge ${subBadgeCls}">${esc(sub.label)}${sub.daysLeft !== null && sub.daysLeft >= 0 ? ` (${sub.daysLeft}d)` : ''}</span>` : ''}
              </div>
            </div>
            <div class="kv-grid" style="margin-bottom:8px;">
              <div class="kv-item"><small>Asistencia mes</small><strong>${Number(r.asistenciaMesPct || 0)}%</strong></div>
              <div class="kv-item"><small>Alertas cuota / faltas</small><strong>${Number(r.alertasCuotaCount || 0)} / ${Number(r.lowAttendanceAlerts || 0)}</strong></div>
              <div class="kv-item"><small>Pruebas mes</small><strong>${Number(r.pruebasMesCount || 0)}</strong></div>
              <div class="kv-item"><small>Volanteo mes</small><strong>${Number(r.volanteoMes || 0)} vol.</strong></div>
            </div>
            ${
              canManage
                ? `<div style="display:flex;gap:6px;flex-wrap:wrap;">
                     <button type="button" class="btn btn-primary btn-sm" data-inst-detail="${esc(r.userId)}">Ficha y Dojangs</button>
                     ${sub && !sub.billingExempt ? `<button type="button" class="btn btn-outline btn-sm" data-inst-plus30="${esc(r.userId)}">+30d</button>` : ''}
                     <button type="button" class="btn btn-outline btn-sm" data-copy-inst="${esc(r.loginHandle || r.userId)}">App</button>
                     <button type="button" class="btn btn-outline btn-sm" data-copy-stu="${esc(r.publicSlug || r.userId)}">Enlace Alumnos</button>
                     ${r.phone ? `<a href="https://wa.me/${esc(String(r.phone).replace(/\D+/g, ''))}" target="_blank" rel="noopener" class="btn btn-success btn-sm">WA</a>` : ''}
                   </div>`
                : ''
            }
          </div>
        `;
      })
      .join('');

    const sheetCardsHtml = mendoza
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
      .join('');

    const redCardsHtml = isBridgeMode
      ? `${
          liveInstructors.length
            ? `<div class="section-label" style="margin:6px 0 8px;">App Red CHS · En Vivo (0 PII)</div>${liveCardsHtml}`
            : ''
        }${
          mendoza.length
            ? `<div class="section-label" style="margin:12px 0 8px;">Hoja RETE_ARGENTINA</div>${sheetCardsHtml}`
            : ''
        }` || `<div class="card"><div class="empty-state">Sin instructores cargados en Red Argentina.</div></div>`
      : liveInstructors.length
        ? liveCardsHtml
        : mendoza.length
          ? sheetCardsHtml
          : `<div class="card"><div class="empty-state">Sin instructores cargados en Red Argentina.</div></div>`;

    container.innerHTML = `
      ${
        usted && globalData?.saludoFormal
          ? `<div class="alert-box alert-blue" style="margin-bottom:10px;">${esc(globalData.saludoFormal)}</div>`
          : ''
      }

      <div class="card hero-card mendoza-hero">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;flex-wrap:wrap;">
          <div>
            <div class="hero-label">${isMaster ? 'Tablero Global y Línea Red' : isMiRed ? 'Saldo Pendiente Mi Red' : tr('Saldo Pendiente Línea Mendoza', 'Saldo in Sospeso Linea Mendoza')}</div>
            <div class="hero-amount">${fmtArs(liq.saldoPendienteARS)}</div>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            ${
              adminCtx
                ? `<button type="button" id="mza-new-inst-btn" class="btn btn-outline btn-sm" style="background:rgba(255,255,255,0.12);color:#F8FAFC;border-color:rgba(255,255,255,0.28);">+ ${tr('Instructor', 'Istruttore')}</button>`
                : !isDirectD1 && !isDemo
                  ? `<button type="button" id="mza-connect-btn" class="btn btn-outline btn-sm" style="background:rgba(255,255,255,0.16);color:#F8FAFC;border-color:rgba(245,158,11,0.65);">${tr('Conectar Gestión Red CHS', 'Collega Gestione Red CHS')}</button>`
                  : ''
            }
          </div>
        </div>
        <div class="hint" style="color:rgba(248,250,252,0.75);margin-top:4px;">
          ${tr('Total devengado:', 'Totale maturato:')} <strong>${fmtArs(liq.totalDevengadoARS)}</strong>${data.updatedAt ? ` · ${tr('Act.', 'Agg.')} ${esc(data.updatedAt)}` : ''}${isBridgeMode ? tr(' · Puente D1 en vivo', ' · Ponte D1 live') : ''}
        </div>
        ${
          isBridgeMode && (secondaryMzaData || data.liveTotalArgAlumnos !== undefined) && data.sheetTotalArgAlumnos !== undefined
            ? `<div class="hint" style="color:rgba(248,250,252,0.75);margin-top:4px;">
                App D1: ${Number(secondaryMzaData?.totalArgSedes ?? data.liveTotalArgSedes ?? 0)} ${tr('sedes', 'sedi')} · ${Number(secondaryMzaData?.totalArgAlumnos ?? data.liveTotalArgAlumnos ?? 0)} ${tr('alum.', 'all.')} | ${tr('Hoja:', 'Foglio:')} ${Number(data.sheetTotalArgSedes || 0)} ${tr('sedes', 'sedi')} · ${Number(data.sheetTotalArgAlumnos || 0)} ${tr('alum.', 'all.')}
              </div>`
            : ''
        }
        <div class="kv-grid" style="margin-top:12px;">
          <div class="kv-item" style="background:rgba(255,255,255,0.06);border-color:rgba(255,255,255,0.14);">
            <small style="color:rgba(248,250,252,0.7);">${tr('Instructores', 'Istruttori')}</small>
            <strong style="color:#F8FAFC;">${isBridgeMode ? `${liveInstructors.length} app · ${mendoza.length} ${tr('hoja', 'foglio')}` : liveInstructors.length || mendoza.length}</strong>
          </div>
          <div class="kv-item" style="background:rgba(255,250,252,0.06);border-color:rgba(255,255,255,0.14);">
            <small style="color:rgba(248,250,252,0.7);">${tr('Sedes / Alumnos', 'Sedi / Allievi')}</small>
            <strong style="color:#F8FAFC;">${Number(secondaryMzaData?.totalArgSedes ?? data.totalArgSedes ?? 0)} · ${Number(secondaryMzaData?.totalArgAlumnos ?? data.totalArgAlumnos ?? 0)}</strong>
          </div>
        </div>
      </div>

      ${
        adminCtx
          ? `<div class="card dobok-accent">
               <div class="card-header" style="margin-bottom:8px;">
                 <div>
                   <h3 class="card-title">${tr('Enlace para Instructores', 'Link per Istruttori')}</h3>
                   <p class="card-sub">${tr('Mandáselo por WhatsApp para que carguen salones, Dojangs, alumnos base y armen su App.', 'Invia su WhatsApp per registrare Dojang, orari, allievi base e attivare la loro App.')}</p>
                 </div>
                 ${adminCtx.mode === 'secondary' ? `<button type="button" id="mza-disconnect-btn" class="btn btn-outline btn-sm">${tr('Desconectar', 'Scollega')}</button>` : ''}
               </div>
               <div style="display:flex;gap:6px;flex-wrap:wrap;">
                 ${inviteUrl ? `<a href="${esc(inviteUrl)}" target="_blank" rel="noopener" class="btn btn-outline btn-sm">${tr('Abrir', 'Apri')}</a>` : ''}
                 <button type="button" id="mza-copy-invite" class="btn btn-outline btn-sm" style="flex:1;">${tr('Copiar enlace instructores', 'Copia link istruttori')}</button>
                 <button type="button" id="mza-wa-invite" class="btn btn-success btn-sm" style="flex:1;">${tr('Enviar por WA', 'Invia su WA')}</button>
                 <button type="button" id="mza-billing-btn" class="btn btn-outline btn-sm">${tr('Datos de cobro', 'Dati incasso')}</button>
                 <button type="button" id="mza-catalog-btn" class="btn btn-primary btn-sm" style="flex:1;">${tr('Catálogo y Pedidos Red', 'Catalogo e Ordini Rete')}</button>
               </div>
             </div>`
          : ''
      }

      ${notice ? `<div class="alert-box alert-amber" style="margin-bottom:12px;">${esc(notice)}</div>` : ''}

      <div class="subtabs">
        ${
          isMaster
            ? `<button type="button" class="subtab-btn ${subTab === 'global' ? 'active' : ''}" data-mza-tab="global">
                Internacional (${censoGlobal.length})
              </button>`
            : ''
        }
        <button type="button" class="subtab-btn ${subTab === 'red' ? 'active' : ''}" data-mza-tab="red">
          ${tr('Red en Vivo', 'Rete Live')} (${isBridgeMode ? liveInstructors.length + mendoza.length : liveInstructors.length || mendoza.length})
        </button>
        <button type="button" class="subtab-btn ${subTab === 'liq' ? 'active' : ''}" data-mza-tab="liq">
          ${tr('Liquidación', 'Rendiconto')} (${eventos.length})
        </button>
        ${
          adminCtx?.userId === 'pablo'
            ? `<button type="button" class="subtab-btn ${subTab === 'buzon' ? 'active' : ''}" data-mza-tab="buzon">
                 💬 Buzón App (${Number(feedbackData?.pendingCount ?? 0)})
               </button>`
            : ''
        }
      </div>

      ${
        subTab === 'buzon' && adminCtx?.userId === 'pablo'
          ? (() => {
              const fbItems = Array.isArray(feedbackData?.items) ? feedbackData.items : [];
              if (!fbItems.length) {
                return `<div class="card"><div class="empty-state">No hay sugerencias ni pedidos de ajuste en el Buzón App todavía.</div></div>`;
              }
              return fbItems
                .map((fb) => {
                  const stCls = fb.status === 'Resuelto' ? 'badge-green' : fb.status === 'En curso' ? 'badge-blue' : 'badge-amber';
                  return `
                    <div class="card">
                      <div class="card-header" style="margin-bottom:6px;">
                        <div>
                          <strong>${esc(fb.title)}</strong>
                          <div class="hint">${esc(fb.userDisplayName)}${fb.localidad ? ` · ${esc(fb.localidad)}` : ''} · ${esc(fb.category)}</div>
                        </div>
                        <span class="badge ${stCls}">${esc(fb.status)}</span>
                      </div>
                      <p style="margin:0 0 8px;font-size:0.88rem;">${esc(fb.detail)}</p>
                      ${fb.adminReply ? `<div class="alert-box alert-blue" style="margin:0 0 8px;padding:7px 10px;font-size:0.82rem;"><strong>Tu respuesta:</strong> ${esc(fb.adminReply)}</div>` : ''}
                      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
                        <span class="hint">${esc(fb.id)} · ${esc(String(fb.createdAt || '').slice(0, 10))}</span>
                        <button type="button" class="btn btn-primary btn-sm" data-fb-manage="${esc(fb.id)}">Responder / Estado</button>
                      </div>
                    </div>`;
                })
                .join('');
            })()
          : subTab === 'global' && isMaster
          ? censoGlobal
              .map(
                (c) => `
              <div class="card">
                <div class="card-header" style="margin-bottom:6px;">
                  <div>
                    <h3 class="card-title">${esc(c.pais)}</h3>
                    <p class="card-sub">${esc(c.responsable)} · Act. ${esc(c.updatedAt)}</p>
                  </div>
                  <span class="badge badge-gold">${c.sedes} sedes · ${c.activos} alum.</span>
                </div>
                <div class="hint" style="margin:0;">Inf/Cad: ${c.kids} · Ad/Juv: ${c.adultos} · Instructores: ${c.instructores}</div>
                ${c.notas ? `<div class="hint" style="margin-top:4px;">${esc(c.notas)}</div>` : ''}
              </div>
            `
              )
              .join('')
          : subTab === 'red'
            ? redCardsHtml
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
                    : `<div class="empty-state">Sin movimientos de liquidación aún.</div>`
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

    container.querySelector('#mza-connect-btn')?.addEventListener('click', () => {
      playTap();
      openConnectRedModal();
    });

    container.querySelector('#mza-disconnect-btn')?.addEventListener('click', () => {
      playTap();
      clearRedAdminSession();
      secondaryMzaData = null;
      ctx.toast('Gestión Red CHS desconectada.', 'ok');
      render();
    });

    container.querySelector('#mza-new-inst-btn')?.addEventListener('click', () => {
      playTap();
      if (adminCtx) openNewInstructorModal(adminCtx);
    });

    container.querySelector('#mza-billing-btn')?.addEventListener('click', () => {
      playTap();
      if (adminCtx) openBillingInstructionsModal(adminCtx);
    });

    container.querySelector('#mza-catalog-btn')?.addEventListener('click', () => {
      playTap();
      if (adminCtx) openNetworkCatalogModal(adminCtx, 'orders');
    });

    container.querySelectorAll('[data-inst-plus30]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        playTap();
        const uid = btn.getAttribute('data-inst-plus30');
        if (!adminCtx || !uid) return;
        if (!window.confirm(`¿Acreditar +30 días de suscripción a ${uid}?`)) return;
        try {
          await adminCtx.call('PWA_ADMIN_UPDATE_SUBSCRIPTION', { userId: uid, extendDays: 30 });
          playSuccess();
          ctx.toast(`+30 días acreditados a ${uid}.`, 'ok');
          await load(false);
        } catch (err) {
          playError();
          ctx.toast(err.message || 'No se pudo extender.', 'err');
        }
      });
    });

    container.querySelector('#mza-copy-invite')?.addEventListener('click', () => {
      playTap();
      copyText(inviteUrl, 'Enlace de instructores');
    });

    container.querySelector('#mza-wa-invite')?.addEventListener('click', () => {
      playTap();
      if (!inviteUrl) {
        ctx.toast('No se encontró el enlace de invitación.', 'warn');
        return;
      }
      const msg = usted
        ? `Estimado/a, le comparto el enlace de Red CHS Argentina para cargar o actualizar sus salones/Dojangs, turnos y activar su App CHS:\n🔗 ${inviteUrl}\n¡Saludos cordiales!`
        : `¡Hola! Te paso el enlace de Red CHS Argentina para cargar o actualizar tus salones/Dojangs, turnos y armar tu App CHS + enlace para alumnos:\n🔗 ${inviteUrl}\nCualquier duda avisame. ¡Un abrazo! 🥋`;
      window.open(`https://wa.me/?text=${encodeURIComponent(msg)}`, '_blank', 'noopener');
    });

    container.querySelectorAll('[data-inst-detail]').forEach((btn) => {
      btn.addEventListener('click', () => {
        playTap();
        if (adminCtx) openInstructorDetailModal(adminCtx, btn.getAttribute('data-inst-detail'));
      });
    });

    container.querySelectorAll('[data-copy-inst]').forEach((btn) => {
      btn.addEventListener('click', () => {
        playTap();
        const uid = btn.getAttribute('data-copy-inst');
        const apiUrl = adminCtx?.apiUrl || String(getConfig().apiUrl || '').trim();
        const link = `${window.location.origin}${window.location.pathname}#url=${encodeURIComponent(apiUrl)}&u=${encodeURIComponent(uid)}`;
        copyText(link, `Acceso rápido de ${uid}`);
      });
    });

    container.querySelectorAll('[data-copy-stu]').forEach((btn) => {
      btn.addEventListener('click', () => {
        playTap();
        const uid = btn.getAttribute('data-copy-stu');
        const apiUrl = adminCtx?.apiUrl || String(getConfig().apiUrl || '').trim();
        try {
          const link = `${new URL(apiUrl).origin}/f/${encodeURIComponent(uid)}/inscripcion`;
          copyText(link, `Enlace alumnos de ${uid}`);
        } catch (_) {
          ctx.toast('Falta URL de Red CHS.', 'warn');
        }
      });
    });

    container.querySelector('#mza-toggle-info')?.addEventListener('click', () => {
      playTap();
      showInformativos = !showInformativos;
      render();
    });

    container.querySelectorAll('[data-fb-manage]').forEach((btn) => {
      btn.addEventListener('click', () => {
        playTap();
        const id = btn.getAttribute('data-fb-manage');
        const item = (feedbackData?.items || []).find((x) => x.id === id);
        if (adminCtx && item) openManageFeedbackModal(adminCtx, item);
      });
    });
  }

  async function load(showToast = false) {
    render();
    try {
      const res = await callApi('PWA_GET_MENDOZA', {});
      data = res.data;
      notice = '';
      setModuleCache('mendoza', data);
      if (isMaster) {
        try {
          const gRes = await callApi('PWA_GET_RED_GLOBAL', {});
          globalData = gRes.data;
          setModuleCache('red_global', globalData);
        } catch (_) {}
      }
      if (!isDirectD1 && !isDemo && hasValidSecondarySession()) {
        try {
          const secRes = await callRedAdminApi('PWA_GET_MENDOZA', {});
          secondaryMzaData = secRes.data;
        } catch (_) {
          secondaryMzaData = null;
        }
      } else {
        secondaryMzaData = null;
      }
      const postAdminCtx = getAdminContext();
      if (postAdminCtx?.userId === 'pablo') {
        try {
          const fbRes = await postAdminCtx.call('PWA_GET_FEEDBACK', {});
          feedbackData = fbRes?.data || null;
        } catch (_) {}
      }
      render();
      if (showToast) ctx.toast('Red actualizada.', 'ok');
    } catch (err) {
      if (err.errorCode === 'UNKNOWN_ACTION') {
        data = data || {
          mendoza: [],
          mendozaLiq: { saldoPendienteARS: 0, totalDevengadoARS: 0, eventos: [], informativos: [] },
          totalArgAlumnos: 0,
          totalArgSedes: 0
        };
        notice = 'El WebApp /exec necesita actualización para leer Red Argentina en vivo.';
      } else if (err.isNetworkError && data) {
        notice = 'Sin señal: mostrando último snapshot guardado en caché.';
      } else {
        notice = err.message || 'No se pudo cargar Red Argentina.';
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
