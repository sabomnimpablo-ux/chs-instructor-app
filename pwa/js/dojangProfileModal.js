import { callApi } from './api.js';
import { getSession, setSession } from './storage.js';
import { playError, playSuccess, playTap } from './sound.js';

function esc(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function processDojangLogoFile(file) {
  if (!file) throw new Error('No se seleccionó ningún archivo.');
  const allowed = ['image/png', 'image/jpeg', 'image/webp'];
  if (!allowed.includes(file.type)) {
    throw new Error('Formato no soportado. Usá PNG, JPG o WebP.');
  }
  if (file.size > 8 * 1024 * 1024) {
    throw new Error('La imagen supera los 8 MB.');
  }

  const dataUrl = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('No se pudo leer la imagen.'));
    reader.readAsDataURL(file);
  });

  const img = await new Promise((resolve, reject) => {
    const i = new Image();
    i.onload = () => resolve(i);
    i.onerror = () => reject(new Error('Imagen inválida o dañada.'));
    i.src = dataUrl;
  });

  function renderScaled(maxDim) {
    const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
    const w = Math.max(1, Math.round((img.width || 1) * scale));
    const h = Math.max(1, Math.round((img.height || 1) * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, w, h);
    return { canvas, ctx, w, h };
  }

  const { canvas, ctx, w, h } = renderScaled(320);
  const pixels = ctx.getImageData(0, 0, w, h).data;
  let hasAlpha = false;
  let lumSum = 0;
  let opaqueCount = 0;
  for (let p = 0; p < pixels.length; p += 4) {
    const a = pixels[p + 3];
    if (a < 245) hasAlpha = true;
    if (a > 40) {
      lumSum += 0.299 * pixels[p] + 0.587 * pixels[p + 1] + 0.114 * pixels[p + 2];
      opaqueCount++;
    }
  }
  const avgLum = opaqueCount ? lumSum / opaqueCount : 200;
  const logoBg = avgLum < 145 ? 'light' : 'dark';

  const attempts = hasAlpha
    ? [
        () => canvas.toDataURL('image/png'),
        () => canvas.toDataURL('image/webp', 0.86),
        () => renderScaled(240).canvas.toDataURL('image/png'),
        () => renderScaled(240).canvas.toDataURL('image/webp', 0.8)
      ]
    : [
        () => canvas.toDataURL('image/webp', 0.86),
        () => canvas.toDataURL('image/jpeg', 0.84),
        () => renderScaled(240).canvas.toDataURL('image/webp', 0.8),
        () => renderScaled(240).canvas.toDataURL('image/jpeg', 0.78)
      ];

  let outUri = '';
  for (const fn of attempts) {
    const candidate = fn();
    if (candidate && candidate.length <= 95000) {
      outUri = candidate;
      break;
    }
  }
  if (!outUri) {
    throw new Error('El logo sigue siendo muy pesado. Probá con una imagen más simple.');
  }
  return { logoDataUri: outUri, logoBg };
}

const DAYS = [
  { d: 1, l: 'Lun' },
  { d: 2, l: 'Mar' },
  { d: 3, l: 'Mié' },
  { d: 4, l: 'Jue' },
  { d: 5, l: 'Vie' },
  { d: 6, l: 'Sáb' }
];

const COND_OPTS = [
  'Alquiler fijo',
  'Porcentaje / Convenio',
  'Club / Gimnasio',
  'Polideportivo / Municipal',
  'Propio',
  'Otro'
];

export async function openDojangProfileModal(ctx, onSaved) {
  ctx.openModal(
    'Mi Perfil y Dojangs',
    `<div class="loading-state">Cargando datos de tu perfil y salones...</div>`
  );

  let cfg;
  try {
    const res = await callApi('PWA_GET_MY_DOJANG_CONFIG', {});
    cfg = res.data;
  } catch (err) {
    playError();
    ctx.closeModal();
    ctx.toast(err.message || 'No se pudo cargar tu configuración.', 'err');
    return;
  }

  let dojangs = Array.isArray(cfg.dojangs) && cfg.dojangs.length
    ? JSON.parse(JSON.stringify(cfg.dojangs))
    : [{
        id: '',
        nombre: 'Sede Principal',
        direccion: '',
        localidad: cfg.localidad || '',
        condicionSalon: 'Alquiler fijo',
        contactoSalon: '',
        notas: '',
        turnos: [{ id: '', label: 'Turno Único', scheduleTime: '19:00', days: [1, 3] }]
      }];

  const isEur = cfg.currency === 'EUR';
  const cuotaLabel = isEur ? 'Cuota mensual base (EUR €)' : 'Cuota mensual base (ARS)';
  const telPlaceholder = isEur ? '+34 612 345 678' : '+54 9 261 ...';

  const html = `
    <form id="doj-prof-form" class="form-stack">
      <div class="field">
        <label for="dp-name">Nombre y Apellido *</label>
        <input id="dp-name" type="text" value="${esc(cfg.displayName)}" required>
      </div>
      <div class="grid-2">
        <div class="field">
          <label for="dp-phone">WhatsApp</label>
          <input id="dp-phone" type="tel" value="${esc(cfg.phone)}" placeholder="${esc(telPlaceholder)}">
        </div>
        <div class="field">
          <label for="dp-email">Correo electrónico</label>
          <input id="dp-email" type="email" value="${esc(cfg.email)}">
        </div>
      </div>
      <div class="grid-2">
        <div class="field">
          <label for="dp-loc">Localidad / Provincia</label>
          <input id="dp-loc" type="text" value="${esc(cfg.localidad)}">
        </div>
        <div class="field">
          <label for="dp-last-dan">Último examen Dan</label>
          <input id="dp-last-dan" type="text" value="${esc(cfg.lastDanExamDate)}" placeholder="dd/mm/aaaa">
        </div>
      </div>
      <div class="grid-2">
        <div class="field">
          <label for="dp-kids">Alum. aprox. Inf/Cad</label>
          <input id="dp-kids" type="number" min="0" value="${Number(cfg.declaredStudentsKids || 0)}">
        </div>
        <div class="field">
          <label for="dp-adults">Alum. aprox. Juv/Ad</label>
          <input id="dp-adults" type="number" min="0" value="${Number(cfg.declaredStudentsAdults || 0)}">
        </div>
      </div>
      <div class="field">
        <label for="dp-cuota">${esc(cuotaLabel)}</label>
        <input id="dp-cuota" type="number" min="0" step="${isEur ? '5' : '500'}" value="${Number(cfg.cuotaDefault ?? (isEur ? 50 : 35000))}">
      </div>

      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-top:4px;">
        <strong>Salones / Dojangs y Turnos</strong>
        <button type="button" id="dp-add-doj" class="btn btn-outline btn-sm">+ Dojang</button>
      </div>
      <div id="dp-dojangs-list" class="form-stack"></div>

      <div class="field">
        <label for="dp-legal">Texto legal / RGPD para formularios (opcional)</label>
        <textarea id="dp-legal" rows="3" placeholder="Razón social / CIF / NIF del club y correo para derechos RGPD. Si queda vacío se usa el texto estándar.">${esc(cfg.legalNoticeText || '')}</textarea>
      </div>

      <div class="field">
        <label for="dp-notes">Observaciones</label>
        <textarea id="dp-notes" rows="2">${esc(cfg.onboardingNotes)}</textarea>
      </div>

      <button type="submit" id="dp-save-btn" class="btn btn-primary">Guardar Perfil y Dojangs</button>
    </form>
  `;

  ctx.openModal('Mi Perfil y Dojangs', html, (modalEl) => {
    const listWrap = modalEl.querySelector('#dp-dojangs-list');

    function renderDojangs() {
      listWrap.innerHTML = dojangs
        .map((d, di) => {
          const turnosHtml = (d.turnos || [])
            .map((t, ti) => {
              const daysHtml = DAYS.map((dy) => {
                const chk = Array.isArray(t.days) && t.days.includes(dy.d);
                return `<label class="day-chip"><input type="checkbox" data-dp-day="${di}:${ti}:${dy.d}" ${chk ? 'checked' : ''}><span>${dy.l}</span></label>`;
              }).join('');
              return `
                <div class="turno-edit-box">
                  <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
                    <small class="hint" style="font-weight:700;">Turno ${ti + 1}</small>
                    ${d.turnos.length > 1 ? `<button type="button" class="btn btn-outline btn-sm" data-dp-del-t="${di}:${ti}">Quitar</button>` : ''}
                  </div>
                  <div class="grid-2">
                    <div class="field">
                      <label>Nombre grupo *</label>
                      <input type="text" required data-dp-t-lbl="${di}:${ti}" value="${esc(t.label)}" placeholder="Infantiles">
                    </div>
                    <div class="field">
                      <label>Horario</label>
                      <input type="text" data-dp-t-time="${di}:${ti}" value="${esc(t.scheduleTime)}" placeholder="18:00">
                    </div>
                  </div>
                  <div class="days-chips">${daysHtml}</div>
                </div>
              `;
            })
            .join('');

          return `
            <div class="dojang-edit-card">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
                <strong>Dojang #${di + 1}</strong>
                ${dojangs.length > 1 ? `<button type="button" class="btn btn-outline btn-sm" data-dp-del-d="${di}">Quitar</button>` : ''}
              </div>
              <div class="grid-2">
                <div class="field">
                  <label>Nombre salón *</label>
                  <input type="text" required data-dp-d-name="${di}" value="${esc(d.nombre)}" placeholder="Club / Salón">
                </div>
                <div class="field">
                  <label>Dirección</label>
                  <input type="text" data-dp-d-dir="${di}" value="${esc(d.direccion)}" placeholder="Calle y nro">
                </div>
              </div>
              <div class="grid-2">
                <div class="field">
                  <label>Condición salón</label>
                  <select data-dp-d-cond="${di}">
                    ${COND_OPTS.map((c) => `<option value="${esc(c)}" ${d.condicionSalon === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}
                  </select>
                </div>
                <div class="field">
                  <label>Contacto salón</label>
                  <input type="text" data-dp-d-cont="${di}" value="${esc(d.contactoSalon)}" placeholder="Encargado / Tel">
                </div>
              </div>
              <div class="field">
                <label>Notas del salón</label>
                <input type="text" data-dp-d-notas="${di}" value="${esc(d.notas)}" placeholder="Alquiler, convenio, etc.">
              </div>
              <div class="field" style="padding:8px 10px;border:1px solid var(--border);border-radius:10px;background:var(--surface-2);">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
                  <small class="hint" style="font-weight:700;">Logo del salón / gimnasio (opcional · tarjetas)</small>
                  <div style="display:flex;gap:6px;align-items:center;">
                    <input type="file" accept="image/png,image/jpeg,image/webp" hidden data-dp-logo-file="${di}">
                    <button type="button" class="btn btn-outline btn-sm" data-dp-logo-pick="${di}">📷 ${d.logoDataUri ? 'Cambiar' : 'Subir logo'}</button>
                    ${d.logoDataUri ? `<button type="button" class="btn btn-outline btn-sm" data-dp-logo-del="${di}">Quitar</button>` : ''}
                  </div>
                </div>
                ${
                  d.logoDataUri
                    ? `<div style="display:flex;align-items:center;gap:10px;margin-top:8px;flex-wrap:wrap;">
                         <div style="background:#080808;padding:8px 10px;border-radius:10px;border:1px solid #334155;display:inline-flex;align-items:center;justify-content:center;">
                           <div style="${d.logoBg !== 'dark' ? 'background:#FFFFFF;padding:4px 8px;border-radius:8px;' : ''}display:inline-flex;">
                             <img src="${esc(d.logoDataUri)}" alt="Logo" style="max-height:42px;max-width:96px;object-fit:contain;display:block;">
                           </div>
                         </div>
                         <label style="display:inline-flex;align-items:center;gap:6px;font-size:0.8rem;cursor:pointer;">
                           <input type="checkbox" data-dp-logo-bg="${di}" ${d.logoBg !== 'dark' ? 'checked' : ''}>
                           <span>Fondo claro detrás del logo</span>
                         </label>
                       </div>`
                    : ''
                }
              </div>
              <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
                <small class="hint" style="font-weight:700;">Turnos</small>
                <button type="button" class="btn btn-outline btn-sm" data-dp-add-t="${di}">+ Turno</button>
              </div>
              ${turnosHtml}
            </div>
          `;
        })
        .join('');

      listWrap.querySelectorAll('[data-dp-d-name]').forEach((el) => {
        el.addEventListener('input', () => { dojangs[Number(el.dataset.dpDName)].nombre = el.value; });
      });
      listWrap.querySelectorAll('[data-dp-d-dir]').forEach((el) => {
        el.addEventListener('input', () => { dojangs[Number(el.dataset.dpDDir)].direccion = el.value; });
      });
      listWrap.querySelectorAll('[data-dp-d-cond]').forEach((el) => {
        el.addEventListener('change', () => { dojangs[Number(el.dataset.dpDCond)].condicionSalon = el.value; });
      });
      listWrap.querySelectorAll('[data-dp-d-cont]').forEach((el) => {
        el.addEventListener('input', () => { dojangs[Number(el.dataset.dpDCont)].contactoSalon = el.value; });
      });
      listWrap.querySelectorAll('[data-dp-d-notas]').forEach((el) => {
        el.addEventListener('input', () => { dojangs[Number(el.dataset.dpDNotas)].notas = el.value; });
      });

      listWrap.querySelectorAll('[data-dp-logo-pick]').forEach((btn) => {
        btn.addEventListener('click', () => {
          playTap();
          const di = Number(btn.dataset.dpLogoPick);
          listWrap.querySelector(`[data-dp-logo-file="${di}"]`)?.click();
        });
      });

      listWrap.querySelectorAll('[data-dp-logo-file]').forEach((input) => {
        input.addEventListener('change', async () => {
          const di = Number(input.dataset.dpLogoFile);
          const file = input.files?.[0];
          if (!file) return;
          try {
            const { logoDataUri, logoBg } = await processDojangLogoFile(file);
            dojangs[di].logoDataUri = logoDataUri;
            dojangs[di].logoBg = logoBg;
            playSuccess();
            renderDojangs();
          } catch (err) {
            playError();
            ctx.toast(err.message || 'No se pudo procesar el logo.', 'err');
          }
        });
      });

      listWrap.querySelectorAll('[data-dp-logo-del]').forEach((btn) => {
        btn.addEventListener('click', () => {
          playTap();
          const di = Number(btn.dataset.dpLogoDel);
          dojangs[di].logoDataUri = '';
          dojangs[di].logoBg = 'auto';
          renderDojangs();
        });
      });

      listWrap.querySelectorAll('[data-dp-logo-bg]').forEach((chk) => {
        chk.addEventListener('change', () => {
          const di = Number(chk.dataset.dpLogoBg);
          dojangs[di].logoBg = chk.checked ? 'light' : 'dark';
          renderDojangs();
        });
      });

      listWrap.querySelectorAll('[data-dp-t-lbl]').forEach((el) => {
        el.addEventListener('input', () => {
          const [di, ti] = el.dataset.dpTLbl.split(':').map(Number);
          dojangs[di].turnos[ti].label = el.value;
        });
      });
      listWrap.querySelectorAll('[data-dp-t-time]').forEach((el) => {
        el.addEventListener('input', () => {
          const [di, ti] = el.dataset.dpTTime.split(':').map(Number);
          dojangs[di].turnos[ti].scheduleTime = el.value;
        });
      });
      listWrap.querySelectorAll('[data-dp-day]').forEach((el) => {
        el.addEventListener('change', () => {
          const [di, ti, dayNum] = el.dataset.dpDay.split(':').map(Number);
          const set = new Set(dojangs[di].turnos[ti].days || []);
          if (el.checked) set.add(dayNum);
          else set.delete(dayNum);
          dojangs[di].turnos[ti].days = [...set].sort();
        });
      });

      listWrap.querySelectorAll('[data-dp-add-t]').forEach((el) => {
        el.addEventListener('click', () => {
          playTap();
          const di = Number(el.dataset.dpAddT);
          dojangs[di].turnos.push({ id: '', label: '', scheduleTime: '19:30', days: [1, 3] });
          renderDojangs();
        });
      });
      listWrap.querySelectorAll('[data-dp-del-t]').forEach((el) => {
        el.addEventListener('click', () => {
          playTap();
          const [di, ti] = el.dataset.dpDelT.split(':').map(Number);
          dojangs[di].turnos.splice(ti, 1);
          renderDojangs();
        });
      });
      listWrap.querySelectorAll('[data-dp-del-d]').forEach((el) => {
        el.addEventListener('click', () => {
          playTap();
          dojangs.splice(Number(el.dataset.dpDelD), 1);
          renderDojangs();
        });
      });
    }

    renderDojangs();

    modalEl.querySelector('#dp-add-doj')?.addEventListener('click', () => {
      playTap();
      dojangs.push({
        id: '',
        nombre: '',
        direccion: '',
        localidad: modalEl.querySelector('#dp-loc').value.trim(),
        condicionSalon: 'Alquiler fijo',
        contactoSalon: '',
        notas: '',
        logoDataUri: '',
        logoBg: 'auto',
        turnos: [{ id: '', label: 'Turno Único', scheduleTime: '19:00', days: [2, 4] }]
      });
      renderDojangs();
    });

    modalEl.querySelector('#doj-prof-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const saveBtn = modalEl.querySelector('#dp-save-btn');
      if (saveBtn) saveBtn.disabled = true;
      try {
        const res = await callApi('PWA_SAVE_MY_DOJANG_CONFIG', {
          displayName: modalEl.querySelector('#dp-name').value.trim(),
          phone: modalEl.querySelector('#dp-phone').value.trim(),
          email: modalEl.querySelector('#dp-email').value.trim(),
          localidad: modalEl.querySelector('#dp-loc').value.trim(),
          lastDanExamDate: modalEl.querySelector('#dp-last-dan').value.trim(),
          declaredStudentsKids: Number(modalEl.querySelector('#dp-kids').value || 0),
          declaredStudentsAdults: Number(modalEl.querySelector('#dp-adults').value || 0),
          cuotaDefault: Number(modalEl.querySelector('#dp-cuota').value || (isEur ? 50 : 35000)),
          legalNoticeText: modalEl.querySelector('#dp-legal')?.value.trim() || '',
          onboardingNotes: modalEl.querySelector('#dp-notes').value.trim(),
          dojangs
        });
        const curSession = getSession();
        if (curSession && res?.data?.profile) {
          setSession({ ...curSession, profile: res.data.profile });
        }
        playSuccess();
        ctx.closeModal();
        ctx.toast('Perfil y Dojangs actualizados.', 'ok');
        if (onSaved) await onSaved();
      } catch (err) {
        playError();
        ctx.toast(err.message || 'No se pudo guardar.', 'err');
      } finally {
        if (saveBtn) saveBtn.disabled = false;
      }
    });
  });
}
