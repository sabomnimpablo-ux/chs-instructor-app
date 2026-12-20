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
import { withSubmitLock } from '../offlineQueue.js';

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
  const isEurDirect = isDirectD1 && profile.currency === 'EUR';
  const isDemo = getConfig().mode === 'demo';
  const usted = isUsted();
  let subTab = isMaster ? 'global' : 'red';
  let data = getModuleCache('mendoza')?.data || null;
  let globalData = isMaster ? getModuleCache('red_global')?.data || null : null;
  let secondaryMzaData = null;
  // Solo el Maestro y Pablo administran cobros (Datos de cobro, +30d, Cortesía, Suspender).
  const canManageBilling = () =>
    Boolean(
      secondaryMzaData?.canManageBilling ||
        getRedAdminSession()?.profile?.features?.canManageBilling ||
        data?.canManageBilling ||
        globalData?.canManageBilling ||
        profile.features?.canManageBilling
    );
  const subBadgeClass = (sub) =>
    sub?.status === 'suspended' || sub?.status === 'trial_card_required'
      ? 'badge-red'
      : sub?.status === 'grace' || sub?.status === 'past_due'
        ? 'badge-amber'
        : sub?.status === 'active' || sub?.status === 'exempt'
          ? 'badge-green'
          : 'badge-blue';
  const subOriginLabel = (sub) => {
    if (!sub) return '';
    if (sub.status === 'exempt') return 'Cortesía';
    if (sub.status === 'trial_card_required') return 'Falta tarjeta';
    if (sub.status === 'past_due') return 'Pago fallido';
    if (sub.cancelAtPeriodEnd) return 'Cancelación programada';
    if (sub.status === 'trial') return 'Prueba 7d';
    if (sub.source === 'stripe') return 'Stripe automático';
    if (sub.source === 'manual') return 'Manual';
    return '';
  };
  let feedbackData = null;
  let noticesData = null;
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
      const formEl = modalEl.querySelector('#mza-connect-form');
      formEl?.addEventListener('submit', async (e) => {
        e.preventDefault();
        await withSubmitLock(formEl, async () => {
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
      const formEl = modalEl.querySelector('#mza-billing-form');
      formEl?.addEventListener('submit', async (e) => {
        e.preventDefault();
        await withSubmitLock(formEl, async () => {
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
        ${
          canManageBilling()
            ? `<label style="display:flex;align-items:center;gap:8px;font-size:0.86rem;cursor:pointer;">
                 <input id="ni-courtesy" type="checkbox">
                 <span>Alta con Cortesía (exento de suscripción)</span>
               </label>`
            : ''
        }
        <div class="hint" style="margin:0;">Las cuentas nuevas empiezan con 7 días gratis sin tarjeta.</div>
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
      const newInstForm = modalEl.querySelector('#mza-new-inst-form');
      newInstForm?.addEventListener('submit', async (e) => {
        e.preventDefault();
        await withSubmitLock(newInstForm, async () => {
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
              ...(canManageBilling() && modalEl.querySelector('#ni-courtesy')?.checked ? { billingExempt: true } : {}),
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
            <div class="kv-item"><small>Escalón Catálogo</small><strong>${inst.role === 'master' ? 'Escalón 5 (Sahyonim · sin traslado)' : `Escalón ${inst.catalogTier || 1} (manual)`}</strong></div>
          </div>
          ${inst.onboardingNotes ? `<div class="alert-box alert-blue">${esc(inst.onboardingNotes)}</div>` : ''}

          <div class="section-label" style="margin-top:4px;">Salones / Dojangs (${dojangs.length})</div>
          ${dojangsHtml}

          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <button type="button" id="id-copy-app" class="btn btn-outline btn-sm" style="flex:1;">Copiar App (#url=&u=)</button>
            <button type="button" id="id-copy-stu" class="btn btn-outline btn-sm" style="flex:1;">Copiar Enlace Alumnos</button>
            ${inst.phone ? `<a href="https://wa.me/${esc(inst.phone.replace(/\D+/g, ''))}" target="_blank" rel="noopener" class="btn btn-success btn-sm">WhatsApp</a>` : ''}
          </div>

          ${
            canManageBilling()
              ? `<form id="id-sub-upd" class="card form-stack" style="margin:4px 0 0;padding:12px;">
            <strong style="font-size:0.86rem;">Suscripción (${esc(inst.subscription?.label || 'Prueba')}${inst.subscription?.paidUntil ? ` · hasta ${esc(inst.subscription.paidUntil)}` : ''})${subOriginLabel(inst.subscription) ? ` <span class="badge ${subBadgeClass(inst.subscription)}">${esc(subOriginLabel(inst.subscription))}</span>` : ''}</strong>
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
          </form>`
              : `<div class="card" style="margin:4px 0 0;padding:12px;">
            <strong style="font-size:0.86rem;">Suscripción: ${esc(inst.subscription?.label || 'Prueba')}${inst.subscription?.paidUntil ? ` · hasta ${esc(inst.subscription.paidUntil)}` : ''}</strong>
            ${subOriginLabel(inst.subscription) ? `<div style="margin-top:6px;"><span class="badge ${subBadgeClass(inst.subscription)}">${esc(subOriginLabel(inst.subscription))}</span></div>` : ''}
          </div>`
          }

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
            ${
              inst.role === 'master'
                ? `<div class="field">
                     <label>Escalón Catálogo AR</label>
                     <input type="text" value="Escalón 5 (Sahyonim · sin traslado)" disabled>
                   </div>`
                : `<div class="field">
                     <label for="idu-tier">Escalón Catálogo AR</label>
                     <select id="idu-tier">
                       <option value="1" ${Number(inst.catalogTier || 1) === 1 ? 'selected' : ''}>Escalón 1 (por defecto)</option>
                       <option value="2" ${Number(inst.catalogTier) === 2 ? 'selected' : ''}>Escalón 2 (manual)</option>
                       <option value="3" ${Number(inst.catalogTier) === 3 ? 'selected' : ''}>Escalón 3 (manual)</option>
                     </select>
                   </div>`
            }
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
        const subUpdForm = modalEl.querySelector('#id-sub-upd');
        subUpdForm?.addEventListener('submit', async (ev) => {
          ev.preventDefault();
          await withSubmitLock(subUpdForm, async () => {
            const dt = modalEl.querySelector('#ids-date').value;
            if (!dt) return;
            await runSubUpdate({ paidUntil: dt, status: 'active', billingExempt: false }, `Vencimiento fijado: ${dt}.`);
          });
        });
        const adminUpdForm = modalEl.querySelector('#id-admin-upd');
        adminUpdForm?.addEventListener('submit', async (ev) => {
          ev.preventDefault();
          await withSubmitLock(adminUpdForm, async () => {
            try {
              await adminCtx.call('PWA_ADMIN_UPDATE_INSTRUCTOR', {
                userId: inst.userId,
                status: modalEl.querySelector('#idu-status').value,
                danRank: Number(modalEl.querySelector('#idu-dan').value),
                region: modalEl.querySelector('#idu-region')?.value || undefined,
                role: modalEl.querySelector('#idu-role')?.value || undefined,
                catalogTier: inst.role === 'master' ? 5 : Number(modalEl.querySelector('#idu-tier')?.value || 1),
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
      const [ordRes, catRes, recRes] = await Promise.all([
        adminCtx.call('PWA_ADMIN_GET_NETWORK_ORDERS', {}),
        adminCtx.call('PWA_GET_CATALOG', { includeAllTiers: true, includeInactive: true }),
        isMaster ? adminCtx.call('PWA_MASTER_GET_RECEIPTS', {}) : Promise.resolve(null)
      ]);
      let netOrders = ordRes.data || { orders: [], consolidated: [] };
      let netCatalog = catRes.data || { items: [] };
      let masterReceiptsData = recRes?.data || { summary: { pendingARS: 0, paidARS: 0, count: 0 }, receipts: [] };
      const canManagePrices = Boolean(netCatalog.canManageCatalog);
      const canMasterReceipts = isMaster || Boolean(netCatalog.canManageMasterReceipts);
      let modalTab =
        initialTab === 'receipts' && canMasterReceipts
          ? 'receipts'
          : initialTab === 'prices' && canManagePrices
            ? 'prices'
            : 'orders';
      let searchTxt = '';
      let receiptSearch = '';
      const todayDefault = new Date().toISOString().slice(0, 10);
      let draftFechaPedido = todayDefault;
      let draftFechaLlegada = todayDefault;
      let draftNotas = '';
      let draftSyncStock = true;
      let draftLines = [];
      let selectedCatalogId = (netCatalog.items || [])[0]?.id || '';
      let selectedVariante = ((netCatalog.items || [])[0]?.variantes || ['Único'])[0] || 'Único';
      let receiptBusy = false;

      const getEsc5Unit = (it) => {
        if (!it) return 0;
        const e5 = it.escalones?.['5'];
        if (e5 !== null && e5 !== undefined && Number.isFinite(Number(e5))) {
          return Math.max(0, Math.round(Number(e5)));
        }
        return Math.max(0, Math.round(Number(it.miPrecioBaseARS ?? it.miPrecioARS ?? 0)));
      };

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

        const rq = receiptSearch.trim().toLowerCase();
        const receiptCatalogItems = rq
          ? items.filter((i) => i.active !== false && `${i.nombre} ${i.categoria} ${i.subcategoria}`.toLowerCase().includes(rq))
          : items.filter((i) => i.active !== false);
        const activePickItem =
          receiptCatalogItems.find((i) => i.id === selectedCatalogId) || receiptCatalogItems[0] || null;
        if (activePickItem && activePickItem.id !== selectedCatalogId) {
          selectedCatalogId = activePickItem.id;
          selectedVariante = (activePickItem.variantes || ['Único'])[0] || 'Único';
        }
        const activeVars = activePickItem && Array.isArray(activePickItem.variantes) && activePickItem.variantes.length
          ? activePickItem.variantes
          : ['Único'];
        if (!activeVars.includes(selectedVariante)) {
          selectedVariante = activeVars[0];
        }

        const receipts = masterReceiptsData.receipts || [];
        const recSummary = masterReceiptsData.summary || { pendingARS: 0, paidARS: 0, count: 0 };
        const draftTotal = draftLines.reduce((acc, l) => acc + Number(l.subtotalARS || 0), 0);

        body.innerHTML = `
          <div class="mode-switch" style="margin-bottom:10px;">
            <button type="button" class="mode-btn ${modalTab === 'orders' ? 'active' : ''}" data-nc-tab="orders">Pedidos Red (${orders.length})</button>
            ${canManagePrices ? `<button type="button" class="mode-btn ${modalTab === 'prices' ? 'active' : ''}" data-nc-tab="prices">Precios AR (${items.length})</button>` : ''}
            ${canMasterReceipts ? `<button type="button" class="mode-btn ${modalTab === 'receipts' ? 'active' : ''}" data-nc-tab="receipts">Recepción / Sahyonim (${receipts.length})</button>` : ''}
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
              : modalTab === 'prices' && canManagePrices
                ? `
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
                        const pubBase = it.precioPublicoBaseARS ?? it.precioPublicoARS;
                        return `
                          <div class="dojang-edit-card" style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
                            <div style="min-width:0;flex:1;">
                              <strong>${esc(it.nombre)}</strong> ${it.soloInstructor ? '<span class="badge badge-amber">Solo inst.</span>' : ''}
                              <div class="hint">${esc(it.categoria)} · Púb Base: ${pubBase === null ? '—' : fmtCatArs(pubBase)} · Traslado: +${fmtCatArs(it.trasladoARS || 0)}</div>
                              <div class="hint">E1: ${e['1'] ?? '—'} · E2: ${e['2'] ?? '—'} · E3: ${e['3'] ?? '—'} · E5: ${e['5'] ?? '—'}</div>
                            </div>
                            <button type="button" class="btn btn-outline btn-sm" data-nc-edit="${esc(it.id)}">Editar</button>
                          </div>`;
                      })
                      .join('')}
                  </div>
                `
                : `
                  <div class="alert-box alert-blue" style="margin-bottom:10px;">
                    Cálculo exclusivo en <strong>Escalón 5 (sin traslado)</strong> para liquidar a <strong>Sahyonim Mariano Saez</strong>. Al guardar, las cantidades se suman automáticamente a <strong>Mi Stock</strong>.
                  </div>
                  <div class="kv-grid" style="margin-bottom:10px;">
                    <div class="kv-item">
                      <small>Pendiente a Sahyonim</small>
                      <strong>${esc(fmtCatArs(recSummary.pendingARS || 0))}</strong>
                    </div>
                    <div class="kv-item">
                      <small>Pagado a Sahyonim</small>
                      <strong>${esc(fmtCatArs(recSummary.paidARS || 0))}</strong>
                    </div>
                  </div>

                  <div class="dojang-edit-card form-stack" style="margin-bottom:12px;">
                    <strong style="font-size:0.9rem;">+ Registrar llegada de mercadería</strong>
                    <div class="grid-2">
                      <div class="field">
                        <label for="mr-fecha-ped">Fecha de pedido</label>
                        <input id="mr-fecha-ped" type="date" value="${esc(draftFechaPedido)}">
                      </div>
                      <div class="field">
                        <label for="mr-fecha-lleg">Fecha de llegada</label>
                        <input id="mr-fecha-lleg" type="date" value="${esc(draftFechaLlegada)}">
                      </div>
                    </div>
                    <div class="field">
                      <label for="mr-item-search">Buscar artículo del catálogo</label>
                      <input id="mr-item-search" type="search" value="${esc(receiptSearch)}" placeholder="Ej. Dobok, Tibial, Libreta...">
                    </div>
                    <div class="field">
                      <label for="mr-item-select">Artículo (Esc. 5 sin traslado)</label>
                      <select id="mr-item-select">
                        ${
                          receiptCatalogItems.length
                            ? receiptCatalogItems
                                .map((it) => `<option value="${esc(it.id)}" ${it.id === selectedCatalogId ? 'selected' : ''}>${esc(it.nombre)} — ${esc(fmtCatArs(getEsc5Unit(it)))}</option>`)
                                .join('')
                            : '<option value="">Sin artículos</option>'
                        }
                      </select>
                    </div>
                    <div style="display:flex;gap:8px;align-items:flex-end;flex-wrap:wrap;">
                      <div class="field" style="flex:1;min-width:110px;">
                        <label for="mr-var-select">Variante / Talle</label>
                        <select id="mr-var-select">
                          ${activeVars.map((v) => `<option value="${esc(v)}" ${v === selectedVariante ? 'selected' : ''}>${esc(v)}</option>`).join('')}
                        </select>
                      </div>
                      <div class="field" style="width:76px;">
                        <label for="mr-qty">Cant.</label>
                        <input id="mr-qty" type="number" min="1" max="999" value="1">
                      </div>
                      <button type="button" id="mr-add-line" class="btn btn-outline btn-sm" style="min-height:42px;">+ Agregar</button>
                    </div>

                    ${
                      draftLines.length
                        ? `<div class="kv-list" style="margin-top:4px;">
                            ${draftLines
                              .map(
                                (l, idx) => `
                                <div class="list-item" style="gap:8px;">
                                  <div style="min-width:0;flex:1;">
                                    <strong>${l.qty}× ${esc(l.nombre)}</strong>
                                    <div class="hint">${esc(l.variante)} · Esc. 5: ${esc(fmtCatArs(l.esc5Unit))} c/u</div>
                                  </div>
                                  <div style="display:flex;align-items:center;gap:6px;">
                                    <strong>${esc(fmtCatArs(l.subtotalARS))}</strong>
                                    <button type="button" class="btn btn-outline btn-sm" data-mr-rm-idx="${idx}" aria-label="Quitar">✕</button>
                                  </div>
                                </div>`
                              )
                              .join('')}
                          </div>
                          <div class="kv-item" style="background:#080808;color:#F8FAFC;">
                            <small style="color:#CBD5E1;">Total a pagar a Sahyonim Mariano Saez (Esc. 5 sin traslado)</small>
                            <strong style="color:#FDE68A;">${esc(fmtCatArs(draftTotal))}</strong>
                          </div>`
                        : `<p class="hint" style="margin:0;">Agregue los artículos recibidos para calcular el total automático a Sahyonim Mariano Saez.</p>`
                    }

                    <label style="display:flex;align-items:center;gap:8px;font-size:0.84rem;">
                      <input id="mr-sync-stock" type="checkbox" ${draftSyncStock ? 'checked' : ''}>
                      Sumar cantidades automáticamente a <strong>Mi Stock</strong>
                    </label>
                    <div class="field">
                      <label for="mr-notas">Notas (opcional)</label>
                      <input id="mr-notas" type="text" value="${esc(draftNotas)}" placeholder="Ej. Encomienda / remito">
                    </div>
                    <button type="button" id="mr-save-btn" class="btn btn-primary" ${receiptBusy || !draftLines.length ? 'disabled' : ''}>
                      ${receiptBusy ? 'Guardando...' : `Guardar recepción (${draftLines.length})`}
                    </button>
                  </div>

                  <strong style="display:block;margin-bottom:6px;">Historial de Recepciones (${receipts.length})</strong>
                  ${
                    receipts.length
                      ? receipts
                          .map((r) => {
                            const isPaid = r.estadoPago === 'Pagado';
                            const itemsTxt = (r.items || []).map((x) => `${x.qty}× ${x.nombre} (${x.variante})`).join(' · ');
                            return `
                              <div class="dojang-edit-card">
                                <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
                                  <strong>Llegó ${esc(r.fechaLlegada)}</strong>
                                  <span class="badge ${isPaid ? 'badge-green' : 'badge-amber'}">${esc(r.estadoPago)}</span>
                                </div>
                                <div class="hint">${esc(r.id)} · Pedido: ${esc(r.fechaPedido)}${isPaid && r.fechaPago ? ` · Pagado: ${esc(r.fechaPago)}` : ''} · <strong>${esc(fmtCatArs(r.totalSahyonimARS))}</strong></div>
                                <div style="font-size:0.85rem;margin-top:4px;">${esc(itemsTxt)}</div>
                                ${r.notas ? `<div class="hint" style="margin-top:4px;">Nota: ${esc(r.notas)}</div>` : ''}
                                <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px;">
                                  <button type="button" class="btn btn-outline btn-sm" data-mr-toggle="${esc(r.id)}">${isPaid ? 'Pasar a Pendiente' : 'Marcar Pagado'}</button>
                                  <button type="button" class="btn btn-outline btn-sm" data-mr-wa="${esc(r.id)}">Copiar detalle WA</button>
                                  <button type="button" class="btn btn-outline btn-sm" style="color:#DC2626;border-color:#FCA5A5;" data-mr-del="${esc(r.id)}">Eliminar</button>
                                </div>
                              </div>`;
                          })
                          .join('')
                      : `<p class="hint">Todavía no registró recepciones de mercadería.</p>`
                  }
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

        // Eventos pestaña Recepción / Sahyonim
        body.querySelector('#mr-fecha-ped')?.addEventListener('change', (ev) => {
          draftFechaPedido = ev.target.value || todayDefault;
        });
        body.querySelector('#mr-fecha-lleg')?.addEventListener('change', (ev) => {
          draftFechaLlegada = ev.target.value || todayDefault;
        });
        body.querySelector('#mr-sync-stock')?.addEventListener('change', (ev) => {
          draftSyncStock = ev.target.checked;
        });
        body.querySelector('#mr-notas')?.addEventListener('input', (ev) => {
          draftNotas = ev.target.value || '';
        });

        body.querySelector('#mr-item-search')?.addEventListener('input', (ev) => {
          receiptSearch = ev.target.value || '';
          const pos = ev.target.selectionStart;
          renderModalBody(modalEl);
          const inp = modalEl.querySelector('#mr-item-search');
          if (inp) {
            inp.focus();
            if (typeof pos === 'number') inp.setSelectionRange(pos, pos);
          }
        });

        body.querySelector('#mr-item-select')?.addEventListener('change', (ev) => {
          selectedCatalogId = ev.target.value;
          const chosen = items.find((i) => i.id === selectedCatalogId);
          selectedVariante = (chosen?.variantes || ['Único'])[0] || 'Único';
          renderModalBody(modalEl);
        });

        body.querySelector('#mr-var-select')?.addEventListener('change', (ev) => {
          selectedVariante = ev.target.value;
        });

        body.querySelector('#mr-add-line')?.addEventListener('click', () => {
          const cid = modalEl.querySelector('#mr-item-select')?.value || selectedCatalogId;
          const item = items.find((i) => i.id === cid);
          if (!item) return;
          const variante = modalEl.querySelector('#mr-var-select')?.value || selectedVariante || 'Único';
          const qty = Math.max(1, Math.min(999, Math.round(Number(modalEl.querySelector('#mr-qty')?.value || 1))));
          const esc5Unit = getEsc5Unit(item);
          const existing = draftLines.find((l) => l.catalogId === item.id && l.variante === variante);
          if (existing) {
            existing.qty += qty;
            existing.subtotalARS = existing.qty * existing.esc5Unit;
          } else {
            draftLines.push({
              catalogId: item.id,
              nombre: item.nombre,
              variante,
              qty,
              esc5Unit,
              subtotalARS: qty * esc5Unit
            });
          }
          playTap();
          renderModalBody(modalEl);
        });

        body.querySelectorAll('[data-mr-rm-idx]').forEach((b) => {
          b.addEventListener('click', () => {
            const idx = Number(b.getAttribute('data-mr-rm-idx'));
            draftLines.splice(idx, 1);
            playTap();
            renderModalBody(modalEl);
          });
        });

        body.querySelector('#mr-save-btn')?.addEventListener('click', async () => {
          if (!draftLines.length || receiptBusy) return;
          receiptBusy = true;
          renderModalBody(modalEl);
          try {
            const res = await adminCtx.call('PWA_MASTER_CREATE_RECEIPT', {
              fechaPedido: draftFechaPedido,
              fechaLlegada: draftFechaLlegada,
              syncStock: draftSyncStock,
              notas: draftNotas,
              items: draftLines.map((l) => ({ catalogId: l.catalogId, variante: l.variante, qty: l.qty }))
            });
            masterReceiptsData = res.data || masterReceiptsData;
            draftLines = [];
            draftNotas = '';
            receiptBusy = false;
            playSuccess();
            ctx.toast(draftSyncStock ? 'Recepción guardada y sumada a Mi Stock.' : 'Recepción guardada.', 'ok');
            renderModalBody(modalEl);
          } catch (err) {
            receiptBusy = false;
            playError();
            ctx.toast(err.message || 'No se pudo guardar la recepción.', 'err');
            renderModalBody(modalEl);
          }
        });

        body.querySelectorAll('[data-mr-toggle]').forEach((b) => {
          b.addEventListener('click', async () => {
            const id = b.getAttribute('data-mr-toggle');
            const rec = (masterReceiptsData.receipts || []).find((x) => x.id === id);
            if (!rec) return;
            const nextStatus = rec.estadoPago === 'Pagado' ? 'Pendiente' : 'Pagado';
            try {
              const res = await adminCtx.call('PWA_MASTER_UPDATE_RECEIPT_STATUS', { id, estadoPago: nextStatus });
              masterReceiptsData = res.data || masterReceiptsData;
              playSuccess();
              ctx.toast(`Recepción marcada como ${nextStatus}.`, 'ok');
              renderModalBody(modalEl);
            } catch (err) {
              playError();
              ctx.toast(err.message || 'No se pudo actualizar el estado.', 'err');
            }
          });
        });

        body.querySelectorAll('[data-mr-wa]').forEach((b) => {
          b.addEventListener('click', () => {
            const id = b.getAttribute('data-mr-wa');
            const rec = (masterReceiptsData.receipts || []).find((x) => x.id === id);
            if (!rec) return;
            const lines = (rec.items || []).map((x) => `• ${x.qty}× ${x.nombre} (${x.variante}) — ${fmtCatArs(x.subtotalARS)}`);
            const msg = [
              `Estimado Sahyonim Mariano Saez, le comparto el detalle de mercadería recibida el ${rec.fechaLlegada} (pedido ${rec.fechaPedido}):`,
              ...lines,
              `Total Escalón 5 (sin traslado): ${fmtCatArs(rec.totalSahyonimARS)}.`,
              `Estado: ${rec.estadoPago}.`
            ].join('\n');
            copyText(msg, 'Detalle formal para Sahyonim');
          });
        });

        body.querySelectorAll('[data-mr-del]').forEach((b) => {
          b.addEventListener('click', async () => {
            const id = b.getAttribute('data-mr-del');
            const rec = (masterReceiptsData.receipts || []).find((x) => x.id === id);
            if (!rec) return;
            const msg = rec.stockSynced
              ? `¿Eliminar recepción ${id}? También se descontarán esas cantidades de Mi Stock.`
              : `¿Eliminar recepción ${id}?`;
            if (!window.confirm(msg)) return;
            try {
              const res = await adminCtx.call('PWA_MASTER_DELETE_RECEIPT', { id, revertStock: rec.stockSynced });
              masterReceiptsData = res.data || masterReceiptsData;
              playSuccess();
              ctx.toast('Recepción eliminada.', 'ok');
              renderModalBody(modalEl);
            } catch (err) {
              playError();
              ctx.toast(err.message || 'No se pudo eliminar.', 'err');
            }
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

  function openManageNoticeModal(callNoticeApi, item) {
    const html = `
      <form id="mza-notice-form" class="form-stack">
        <div class="alert-box alert-blue" style="margin:0;">
          <strong>${esc(item.instructorName)}</strong> · ${esc(item.category)}${item.priority === 'alta' ? ' · 🔴 Prioridad alta' : ''}<br>
          <strong>${esc(item.title)}</strong><br>
          <span style="font-size:0.84rem;">${esc(item.message)}</span>
        </div>
        <div class="field">
          <label for="mn-status">Estado</label>
          <select id="mn-status">
            ${['Pendiente', 'Leído', 'Resuelto'].map((st) => `<option value="${st}" ${item.status === st ? 'selected' : ''}>${st}</option>`).join('')}
          </select>
        </div>
        <div class="field">
          <label for="mn-reply">${usted ? 'Su respuesta para el instructor' : 'Respuesta para el instructor'}</label>
          <textarea id="mn-reply" rows="3" maxlength="1000" placeholder="${usted ? 'Escriba una respuesta breve...' : 'Ej. Recibido, lo coordinamos esta semana.'}">${esc(item.reply || '')}</textarea>
        </div>
        <button type="submit" class="btn btn-primary btn-lg">${usted ? 'Guardar actualización' : 'Guardar respuesta'}</button>
      </form>
    `;
    ctx.openModal(`Aviso · ${item.id}`, html, (modalEl) => {
      const ntForm = modalEl.querySelector('#mza-notice-form');
      ntForm?.addEventListener('submit', async (e) => {
        e.preventDefault();
        await withSubmitLock(ntForm, async () => {
          playTap();
          try {
            const res = await callNoticeApi('PWA_UPDATE_SUPERIOR_NOTICE_STATUS', {
              id: item.id,
              status: modalEl.querySelector('#mn-status').value,
              reply: modalEl.querySelector('#mn-reply').value.trim()
            });
            noticesData = res?.data || noticesData;
            playSuccess();
            ctx.closeModal();
            ctx.toast('Aviso actualizado.', 'ok');
            render();
          } catch (err) {
            playError();
            ctx.toast(err.message || 'No se pudo actualizar el aviso.', 'err');
          }
        });
      });
    });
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
      const fbForm = modalEl.querySelector('#mza-fb-form');
      fbForm?.addEventListener('submit', async (e) => {
        e.preventDefault();
        await withSubmitLock(fbForm, async () => {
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
        const subBadgeCls = subBadgeClass(sub);
        const subOrigin = subOriginLabel(sub);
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
                ${subOrigin && subOrigin !== 'Cortesía' ? `<span class="badge">${esc(subOrigin)}</span>` : ''}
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
                     ${sub && !sub.billingExempt && canManageBilling() ? `<button type="button" class="btn btn-outline btn-sm" data-inst-plus30="${esc(r.userId)}">+30d</button>` : ''}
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
            <div class="hero-label">${isMaster ? 'Tablero Global y Línea Red' : isEurDirect ? 'Saldo Pendiente Red Mendoza' : isMiRed ? 'Saldo Pendiente Mi Red' : tr('Saldo Pendiente Línea Mendoza', 'Saldo in Sospeso Linea Mendoza')}</div>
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
                   <p class="card-sub">${tr('Exclusivo para instructores directos de tu línea (al abrirlo verán tu nombre como Sabonim superior).', 'Esclusivo per istruttori diretti della tua linea (vedranno il tuo nome come Sabonim superiore).')}</p>
                 </div>
                 ${adminCtx.mode === 'secondary' ? `<button type="button" id="mza-disconnect-btn" class="btn btn-outline btn-sm">${tr('Desconectar', 'Scollega')}</button>` : ''}
               </div>
               <div style="display:flex;gap:6px;flex-wrap:wrap;">
                 ${inviteUrl ? `<a href="${esc(inviteUrl)}" target="_blank" rel="noopener" class="btn btn-outline btn-sm">${tr('Abrir', 'Apri')}</a>` : ''}
                 <button type="button" id="mza-copy-invite" class="btn btn-outline btn-sm" style="flex:1;">${tr('Copiar enlace instructores', 'Copia link istruttori')}</button>
                 <button type="button" id="mza-wa-invite" class="btn btn-success btn-sm" style="flex:1;">${tr('Enviar por WA', 'Invia su WA')}</button>
                 ${canManageBilling() ? `<button type="button" id="mza-billing-btn" class="btn btn-outline btn-sm">${tr('Datos de cobro', 'Dati incasso')}</button>` : ''}
                 ${!isEurDirect ? `<button type="button" id="mza-catalog-btn" class="btn btn-primary btn-sm" style="flex:1;">${tr('Catálogo y Pedidos Red', 'Catalogo e Ordini Rete')}</button>` : ''}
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
          adminCtx || isDemo
            ? `<button type="button" class="subtab-btn ${subTab === 'avisos' ? 'active' : ''}" data-mza-tab="avisos">
                 📣 Avisos (${Number(noticesData?.pendingCount ?? 0)})
               </button>`
            : ''
        }
        ${
          adminCtx?.userId === 'pablo'
            ? `<button type="button" class="subtab-btn ${subTab === 'buzon' ? 'active' : ''}" data-mza-tab="buzon">
                 💬 Buzón App (${Number(feedbackData?.pendingCount ?? 0)})
               </button>`
            : ''
        }
      </div>

      ${
        subTab === 'avisos' && (adminCtx || isDemo)
          ? (() => {
              const ntItems = Array.isArray(noticesData?.inboxItems)
                ? noticesData.inboxItems
                : Array.isArray(noticesData?.items)
                  ? noticesData.items
                  : [];
              const sentItems = Array.isArray(noticesData?.sentItems) ? noticesData.sentItems : [];
              const inboxHtml = ntItems.length
                ? ntItems
                    .map((nt) => {
                      const stCls = nt.status === 'Resuelto' ? 'badge-green' : nt.status === 'Leído' ? 'badge-blue' : 'badge-amber';
                      return `
                        <div class="card">
                          <div class="card-header" style="margin-bottom:6px;">
                            <div>
                              <strong>${nt.priority === 'alta' ? '🔴 ' : ''}${esc(nt.title)}</strong>
                              <div class="hint">${esc(nt.instructorName)} · ${esc(nt.category)}</div>
                            </div>
                            <span class="badge ${stCls}">${esc(nt.status)}</span>
                          </div>
                          <p style="margin:0 0 8px;font-size:0.88rem;">${esc(nt.message)}</p>
                          ${nt.reply ? `<div class="alert-box alert-blue" style="margin:0 0 8px;padding:7px 10px;font-size:0.82rem;"><strong>${usted ? 'Su respuesta:' : 'Tu respuesta:'}</strong> ${esc(nt.reply)}</div>` : ''}
                          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
                            <span class="hint">${esc(nt.id)} · ${esc(String(nt.createdAt || '').slice(0, 10))}</span>
                            <button type="button" class="btn btn-primary btn-sm" data-nt-manage="${esc(nt.id)}">Responder / Estado</button>
                          </div>
                        </div>`;
                    })
                    .join('')
                : `<div class="card"><div class="empty-state">${usted ? 'No hay avisos recibidos de su línea todavía.' : 'No hay avisos de tu línea todavía.'}</div></div>`;
              const sentHtml = sentItems.length
                ? `<details class="card" style="padding:10px 12px;margin-top:8px;">
                     <summary style="cursor:pointer;font-size:0.86rem;font-weight:700;">Mis avisos enviados (${sentItems.length})</summary>
                     <div class="form-stack" style="margin-top:8px;">
                       ${sentItems
                         .map((s) => {
                           const stCls = s.status === 'Resuelto' ? 'badge-green' : s.status === 'Leído' ? 'badge-blue' : 'badge-amber';
                           return `<div class="dojang-edit-card" style="padding:8px 10px;">
                             <div style="display:flex;justify-content:space-between;gap:6px;align-items:center;">
                               <strong>${esc(s.title)}</strong><span class="badge ${stCls}">${esc(s.status)}</span>
                             </div>
                             <div class="hint" style="margin:3px 0 0;">${esc(s.message)}</div>
                             ${s.reply ? `<div class="alert-box alert-blue" style="margin:6px 0 0;padding:6px 8px;font-size:0.78rem;"><strong>Respuesta:</strong> ${esc(s.reply)}</div>` : ''}
                           </div>`;
                         })
                         .join('')}
                     </div>
                   </details>`
                : '';
              return `${inboxHtml}${sentHtml}`;
            })()
          : subTab === 'buzon' && adminCtx?.userId === 'pablo'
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
      const redLabel = isEurDirect ? 'Red CHS' : 'Red CHS Argentina';
      const msg = usted
        ? `Estimado/a, le comparto el enlace de ${redLabel} para cargar o actualizar sus salones/Dojangs, turnos y activar su App CHS:\n🔗 ${inviteUrl}\n¡Saludos cordiales!`
        : `¡Hola! Te paso el enlace de ${redLabel} para cargar o actualizar tus salones/Dojangs, turnos y armar tu App CHS + enlace para alumnos:\n🔗 ${inviteUrl}\nCualquier duda avisame. ¡Un abrazo! 🥋`;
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

    container.querySelectorAll('[data-nt-manage]').forEach((btn) => {
      btn.addEventListener('click', () => {
        playTap();
        const id = btn.getAttribute('data-nt-manage');
        const list = Array.isArray(noticesData?.inboxItems) ? noticesData.inboxItems : Array.isArray(noticesData?.items) ? noticesData.items : [];
        const item = list.find((x) => x.id === id);
        const callNoticeApi = adminCtx ? (act, p) => adminCtx.call(act, p) : isDemo ? (act, p) => callApi(act, p) : null;
        if (callNoticeApi && item) openManageNoticeModal(callNoticeApi, item);
      });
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
      if (postAdminCtx || isDemo) {
        try {
          const ntRes = postAdminCtx
            ? await postAdminCtx.call('PWA_GET_SUPERIOR_NOTICES', {})
            : await callApi('PWA_GET_SUPERIOR_NOTICES', {});
          noticesData = ntRes?.data || null;
        } catch (_) {}
      }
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

  try {
    const pendingModal = sessionStorage.getItem('chs_open_mza_modal');
    if (pendingModal) {
      sessionStorage.removeItem('chs_open_mza_modal');
      const postCtx = getAdminContext();
      if (postCtx && !destroyed && (ctx.isActive ? ctx.isActive() : true)) {
        openNetworkCatalogModal(postCtx, pendingModal);
      }
    }
  } catch (_) {}

  return {
    refresh: () => load(true),
    destroy: () => {
      destroyed = true;
    }
  };
}
