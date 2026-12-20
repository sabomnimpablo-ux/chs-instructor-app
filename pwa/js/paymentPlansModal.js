import { callApi } from './api.js';
import { getProfile } from './profile.js';
import { getModuleCache, getSession, setModuleCache, setSession } from './storage.js';
import { playError, playSuccess, playTap } from './sound.js';
import { buildPublicWebAppUrl } from './whatsapp.js';

function esc(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getBaseDefaults(currency = 'EUR', baseCuota = 50) {
  if (currency === 'EUR') {
    return {
      enabledPacks: true,
      enabledAbonos: true,
      enabledFamilyDiscount: true,
      enabledMatricula: true,
      matriculaTitle: 'Matrícula / Inscripción anual',
      matriculaAmount: 30,
      matriculaNote: 'Incluida en todos los Packs Iniciales · Renovación anual',
      dobokPrice: 58,
      paymentMethodsText: 'Efectivo en el Dojang · Transferencia / Bizum',
      footerNote: '',
      packs: [
        {
          codigo: 'PACK_BASE',
          active: true,
          nombre: 'Pack Base',
          badge: '',
          featured: false,
          promo: false,
          meses: 1,
          incluyeDobok: false,
          precioInd: 88,
          precioFam2: 83,
          precioFam3: 78,
          descripcion: '1° mes de clases + Matrícula / Inscripción anual (sin Dobok).'
        },
        {
          codigo: 'PACK_INTERMEDIO',
          active: true,
          nombre: 'Pack Intermedio (con Dobok)',
          badge: '⭐ Más elegido · 1° Mes al 50%',
          featured: true,
          promo: false,
          meses: 1,
          incluyeDobok: true,
          precioInd: 113,
          precioFam2: 103,
          precioFam3: 93,
          descripcion: 'Dobok Oficial ITFU + Cinturón + 1° mes al 50% + Matrícula / Inscripción anual.'
        },
        {
          codigo: 'PACK_TRIMESTRAL',
          active: true,
          nombre: 'Pack Trimestral (con Dobok)',
          badge: '🔥 1° Mes GRATIS',
          featured: false,
          promo: true,
          meses: 3,
          incluyeDobok: true,
          precioInd: 197,
          precioFam2: 182,
          precioFam3: 167,
          descripcion: '3 meses de clases (1° mes gratis) + Dobok Oficial ITFU + Cinturón + Matrícula / Inscripción anual.'
        }
      ],
      abonos: [
        { codigo: 'MENSUAL', active: true, nombre: 'Mensual', subtitulo: '1 mes', badge: '', featured: false, meses: 1, precioInd: 50, precioFam2: 45, precioFam3: 40 },
        { codigo: 'TRIMESTRAL', active: true, nombre: 'Trimestral', subtitulo: '3 meses', badge: '⭐ Más elegido', featured: true, meses: 3, precioInd: 135, precioFam2: 120, precioFam3: 105 },
        { codigo: 'SEMESTRAL', active: true, nombre: 'Semestral', subtitulo: '6 meses', badge: '', featured: false, meses: 6, precioInd: 240, precioFam2: 210, precioFam3: 180 }
      ]
    };
  }
  const base = Math.max(0, Math.round(Number(baseCuota || 35000)));
  return {
    enabledPacks: false,
    enabledAbonos: true,
    enabledFamilyDiscount: false,
    enabledMatricula: false,
    matriculaTitle: 'Matrícula / Inscripción anual',
    matriculaAmount: 0,
    matriculaNote: '',
    dobokPrice: 0,
    paymentMethodsText: 'Efectivo en el Dojang · Transferencia / Mercado Pago',
    footerNote: '',
    packs: [
      { codigo: 'PACK_BASE', active: false, nombre: 'Pack Base', badge: '', featured: false, promo: false, meses: 1, incluyeDobok: false, precioInd: base, precioFam2: base, precioFam3: base, descripcion: '1° mes de clases.' },
      { codigo: 'PACK_INTERMEDIO', active: false, nombre: 'Pack Intermedio (con Dobok)', badge: '⭐ Más elegido', featured: true, promo: false, meses: 1, incluyeDobok: true, precioInd: base, precioFam2: base, precioFam3: base, descripcion: 'Dobok Oficial ITFU + 1° mes de clases.' },
      { codigo: 'PACK_TRIMESTRAL', active: false, nombre: 'Pack Trimestral (con Dobok)', badge: '🔥 Promo', featured: false, promo: true, meses: 3, incluyeDobok: true, precioInd: Math.round(base * 2.8), precioFam2: Math.round(base * 2.8), precioFam3: Math.round(base * 2.8), descripcion: '3 meses de clases + Dobok Oficial ITFU.' }
    ],
    abonos: [
      { codigo: 'MENSUAL', active: true, nombre: 'Mensual', subtitulo: '1 mes', badge: '', featured: false, meses: 1, precioInd: base, precioFam2: base, precioFam3: base },
      { codigo: 'TRIMESTRAL', active: true, nombre: 'Trimestral', subtitulo: '3 meses', badge: '⭐ Más elegido', featured: true, meses: 3, precioInd: Math.round(base * 2.8), precioFam2: Math.round(base * 2.8), precioFam3: Math.round(base * 2.8) },
      { codigo: 'SEMESTRAL', active: false, nombre: 'Semestral', subtitulo: '6 meses', badge: '', featured: false, meses: 6, precioInd: Math.round(base * 5.2), precioFam2: Math.round(base * 5.2), precioFam3: Math.round(base * 5.2) }
    ]
  };
}

export async function openPaymentPlansModal(ctx, { onSaved } = {}) {
  ctx.openModal('Editar Planes y Cuotas', `<div class="loading-state">Cargando planes y precios...</div>`);

  let payloadData;
  try {
    const res = await callApi('PWA_GET_PAYMENT_PLANS', {});
    payloadData = res?.data;
  } catch (err) {
    playError();
    ctx.closeModal();
    ctx.toast(err.message || 'No se pudieron cargar los planes.', 'err');
    return;
  }

  const profile = getProfile();
  const currency = payloadData?.currency || profile.currency || 'EUR';
  const curSym = payloadData?.currencySymbol || (currency === 'EUR' ? '€' : '$');
  const stepAttr = currency === 'EUR' ? '1' : '500';
  let plans = JSON.parse(JSON.stringify(payloadData?.plans || getBaseDefaults(currency)));
  const publicUrl = buildPublicWebAppUrl('cuotas');

  function renderFormHtml() {
    const packs = Array.isArray(plans.packs) ? plans.packs : [];
    const abonos = Array.isArray(plans.abonos) ? plans.abonos : [];

    return `
      <form id="pp-form" class="form-stack">
        <div class="alert-box alert-blue" style="font-size:0.84rem;">
          Lo que configures acá actualiza al instante tu tarjeta pública <strong>Planes y Cuotas</strong> y las opciones de <strong>Caja → Cobrar Cuota</strong>.
        </div>

        <div class="card" style="padding:12px;margin:0;border:1px solid var(--border);">
          <strong style="display:block;margin-bottom:8px;font-size:0.9rem;">Secciones visibles en tu enlace</strong>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;font-size:0.86rem;">
            <label style="display:flex;align-items:center;gap:6px;cursor:pointer;">
              <input id="pp-en-packs" type="checkbox" ${plans.enabledPacks ? 'checked' : ''}>
              <span>Packs Iniciales</span>
            </label>
            <label style="display:flex;align-items:center;gap:6px;cursor:pointer;">
              <input id="pp-en-abonos" type="checkbox" ${plans.enabledAbonos !== false ? 'checked' : ''}>
              <span>Planes / Abonos</span>
            </label>
            <label style="display:flex;align-items:center;gap:6px;cursor:pointer;">
              <input id="pp-en-fam" type="checkbox" ${plans.enabledFamilyDiscount ? 'checked' : ''}>
              <span>Descuento Familiar</span>
            </label>
            <label style="display:flex;align-items:center;gap:6px;cursor:pointer;">
              <input id="pp-en-mat" type="checkbox" ${plans.enabledMatricula ? 'checked' : ''}>
              <span>Matrícula anual</span>
            </label>
          </div>
        </div>

        <div class="card" style="padding:12px;margin:0;border:1px solid var(--border);">
          <strong style="display:block;margin-bottom:8px;font-size:0.9rem;">📅 Planes Mensuales y Abonos</strong>
          <div class="form-stack" style="gap:10px;">
            ${abonos
              .map(
                (a, idx) => `
              <div style="padding:10px;border:1px solid var(--border);border-radius:10px;background:var(--surface-2);">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px;">
                  <label style="display:flex;align-items:center;gap:6px;font-weight:700;font-size:0.88rem;cursor:pointer;">
                    <input type="checkbox" data-ab-active="${idx}" ${a.active ? 'checked' : ''}>
                    <span>${esc(a.nombre)} (${Number(a.meses || 1)} mes${Number(a.meses || 1) > 1 ? 'es' : ''})</span>
                  </label>
                </div>
                <div class="field" style="margin-bottom:6px;">
                  <label>Nombre visible</label>
                  <input type="text" data-ab-name="${idx}" value="${esc(a.nombre)}" required>
                </div>
                <div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px;">
                  <div class="field">
                    <label>Ind. (${esc(curSym)})</label>
                    <input type="number" min="0" step="${stepAttr}" data-ab-ind="${idx}" value="${Number(a.precioInd || 0)}">
                  </div>
                  <div class="field">
                    <label>2° Fam.</label>
                    <input type="number" min="0" step="${stepAttr}" data-ab-f2="${idx}" value="${Number(a.precioFam2 || 0)}">
                  </div>
                  <div class="field">
                    <label>3°+ Fam.</label>
                    <input type="number" min="0" step="${stepAttr}" data-ab-f3="${idx}" value="${Number(a.precioFam3 || 0)}">
                  </div>
                </div>
              </div>
            `
              )
              .join('')}
          </div>
        </div>

        <div class="card" style="padding:12px;margin:0;border:1px solid var(--border);">
          <strong style="display:block;margin-bottom:8px;font-size:0.9rem;">🎁 Packs Iniciales (Nuevos alumnos)</strong>
          <div class="field" style="margin-bottom:10px;">
            <label for="pp-dobok-price">Precio Dobok aparte (${esc(curSym)})</label>
            <input id="pp-dobok-price" type="number" min="0" step="${stepAttr}" value="${Number(plans.dobokPrice || 0)}">
          </div>
          <div class="form-stack" style="gap:10px;">
            ${packs
              .map(
                (p, idx) => `
              <div style="padding:10px;border:1px solid var(--border);border-radius:10px;background:var(--surface-2);">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px;">
                  <label style="display:flex;align-items:center;gap:6px;font-weight:700;font-size:0.88rem;cursor:pointer;">
                    <input type="checkbox" data-pk-active="${idx}" ${p.active ? 'checked' : ''}>
                    <span>${esc(p.nombre)}</span>
                  </label>
                  <span class="badge ${p.incluyeDobok ? 'badge-blue' : 'badge-gray'}">${p.incluyeDobok ? 'Con Dobok' : 'Sin Dobok'}</span>
                </div>
                <div class="field" style="margin-bottom:6px;">
                  <label>Nombre visible</label>
                  <input type="text" data-pk-name="${idx}" value="${esc(p.nombre)}" required>
                </div>
                <div class="field" style="margin-bottom:6px;">
                  <label>Descripción</label>
                  <input type="text" data-pk-desc="${idx}" value="${esc(p.descripcion || '')}">
                </div>
                <div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px;">
                  <div class="field">
                    <label>Ind. (${esc(curSym)})</label>
                    <input type="number" min="0" step="${stepAttr}" data-pk-ind="${idx}" value="${Number(p.precioInd || 0)}">
                  </div>
                  <div class="field">
                    <label>2° Fam.</label>
                    <input type="number" min="0" step="${stepAttr}" data-pk-f2="${idx}" value="${Number(p.precioFam2 || 0)}">
                  </div>
                  <div class="field">
                    <label>3°+ Fam.</label>
                    <input type="number" min="0" step="${stepAttr}" data-pk-f3="${idx}" value="${Number(p.precioFam3 || 0)}">
                  </div>
                </div>
              </div>
            `
              )
              .join('')}
          </div>
        </div>

        <div class="card" style="padding:12px;margin:0;border:1px solid var(--border);">
          <strong style="display:block;margin-bottom:8px;font-size:0.9rem;">📋 Matrícula / Inscripción anual</strong>
          <div class="grid-2">
            <div class="field">
              <label for="pp-mat-title">Título</label>
              <input id="pp-mat-title" type="text" value="${esc(plans.matriculaTitle || 'Matrícula / Inscripción anual')}">
            </div>
            <div class="field">
              <label for="pp-mat-amt">Importe anual (${esc(curSym)})</label>
              <input id="pp-mat-amt" type="number" min="0" step="${stepAttr}" value="${Number(plans.matriculaAmount || 0)}">
            </div>
          </div>
          <div class="field" style="margin-top:6px;">
            <label for="pp-mat-note">Nota explicativa</label>
            <input id="pp-mat-note" type="text" value="${esc(plans.matriculaNote || '')}" placeholder="Incluida en todos los Packs Iniciales · Renovación anual">
          </div>
        </div>

        <div class="field">
          <label for="pp-methods">Medios de pago mostrados</label>
          <input id="pp-methods" type="text" value="${esc(plans.paymentMethodsText || '')}">
        </div>
        <div class="field">
          <label for="pp-footer">Nota adicional al pie (opcional)</label>
          <input id="pp-footer" type="text" value="${esc(plans.footerNote || '')}" placeholder="Ej. Primer mes proporcional según fecha de ingreso">
        </div>

        <button type="submit" id="pp-save-btn" class="btn btn-primary btn-lg">Guardar planes</button>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          ${publicUrl ? `<a href="${esc(publicUrl)}" target="_blank" rel="noopener" class="btn btn-outline btn-sm" style="flex:1;text-align:center;">Ver enlace</a>` : ''}
          <button type="button" id="pp-reset-btn" class="btn btn-outline btn-sm" style="flex:1;">Restaurar valores base</button>
        </div>
      </form>
    `;
  }

  function collectFormPlans(modalEl) {
    const abonos = (plans.abonos || []).map((a, idx) => ({
      ...a,
      active: Boolean(modalEl.querySelector(`[data-ab-active="${idx}"]`)?.checked),
      nombre: modalEl.querySelector(`[data-ab-name="${idx}"]`)?.value?.trim() || a.nombre,
      precioInd: Number(modalEl.querySelector(`[data-ab-ind="${idx}"]`)?.value || 0),
      precioFam2: Number(modalEl.querySelector(`[data-ab-f2="${idx}"]`)?.value || 0),
      precioFam3: Number(modalEl.querySelector(`[data-ab-f3="${idx}"]`)?.value || 0)
    }));

    const packs = (plans.packs || []).map((p, idx) => ({
      ...p,
      active: Boolean(modalEl.querySelector(`[data-pk-active="${idx}"]`)?.checked),
      nombre: modalEl.querySelector(`[data-pk-name="${idx}"]`)?.value?.trim() || p.nombre,
      descripcion: modalEl.querySelector(`[data-pk-desc="${idx}"]`)?.value?.trim() || '',
      precioInd: Number(modalEl.querySelector(`[data-pk-ind="${idx}"]`)?.value || 0),
      precioFam2: Number(modalEl.querySelector(`[data-pk-f2="${idx}"]`)?.value || 0),
      precioFam3: Number(modalEl.querySelector(`[data-pk-f3="${idx}"]`)?.value || 0)
    }));

    return {
      ...plans,
      enabledPacks: Boolean(modalEl.querySelector('#pp-en-packs')?.checked),
      enabledAbonos: Boolean(modalEl.querySelector('#pp-en-abonos')?.checked),
      enabledFamilyDiscount: Boolean(modalEl.querySelector('#pp-en-fam')?.checked),
      enabledMatricula: Boolean(modalEl.querySelector('#pp-en-mat')?.checked),
      dobokPrice: Number(modalEl.querySelector('#pp-dobok-price')?.value || 0),
      matriculaTitle: modalEl.querySelector('#pp-mat-title')?.value?.trim() || 'Matrícula / Inscripción anual',
      matriculaAmount: Number(modalEl.querySelector('#pp-mat-amt')?.value || 0),
      matriculaNote: modalEl.querySelector('#pp-mat-note')?.value?.trim() || '',
      paymentMethodsText: modalEl.querySelector('#pp-methods')?.value?.trim() || '',
      footerNote: modalEl.querySelector('#pp-footer')?.value?.trim() || '',
      abonos,
      packs
    };
  }

  function bindModalEvents(modalEl) {
    modalEl.querySelector('#pp-reset-btn')?.addEventListener('click', () => {
      playTap();
      const mensualVal = plans.abonos?.find((a) => a.codigo === 'MENSUAL')?.precioInd || 50;
      plans = getBaseDefaults(currency, mensualVal);
      const bodyHost = modalEl.querySelector('#pp-form')?.parentElement;
      if (bodyHost) {
        bodyHost.innerHTML = renderFormHtml();
        bindModalEvents(modalEl);
      }
      ctx.toast('Valores base restaurados. Tocá "Guardar planes" para aplicarlos.', 'ok');
    });

    modalEl.querySelector('#pp-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const saveBtn = modalEl.querySelector('#pp-save-btn');
      if (saveBtn) saveBtn.disabled = true;
      try {
        const nextPlans = collectFormPlans(modalEl);
        const res = await callApi('PWA_SAVE_PAYMENT_PLANS', { plans: nextPlans });
        const saved = res?.data || {};
        if (Array.isArray(saved.planesActivos)) {
          const cajaCache = getModuleCache('caja');
          if (cajaCache?.data) {
            setModuleCache('caja', {
              ...cajaCache.data,
              planes: saved.planesActivos,
              planesActivos: saved.planesActivos
            });
          }
        }
        const sess = getSession();
        if (sess?.profile && saved.cuotaDefault !== undefined) {
          setSession({
            ...sess,
            profile: { ...sess.profile, cuotaDefault: saved.cuotaDefault }
          });
        }
        playSuccess();
        ctx.closeModal();
        ctx.toast('Planes y cuotas actualizados.', 'ok');
        await onSaved?.(saved);
      } catch (err) {
        playError();
        ctx.toast(err.message || 'No se pudieron guardar los planes.', 'err');
      } finally {
        if (saveBtn) saveBtn.disabled = false;
      }
    });
  }

  ctx.openModal('Editar Planes y Cuotas', renderFormHtml(), (modalEl) => {
    bindModalEvents(modalEl);
  });
}
