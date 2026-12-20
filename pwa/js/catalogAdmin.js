import { playError, playSuccess, playTap } from './sound.js';

const CATALOG_CATEGORIES = ['Dobok', 'Indumentaria', 'Protecciones', 'Cinturones', 'Accesorios', 'Libretas'];

function esc(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function fmtArs(n) {
  if (n === null || n === undefined || !Number.isFinite(Number(n))) return 'A consultar';
  return `$ ${Math.round(Number(n)).toLocaleString('es-AR')} ARS`;
}

export function openBulkCatalogPctModal({ ctx, callFn, onSaved }) {
  const html = `
    <form id="cat-bulk-form" class="form-stack">
      <div class="alert-box alert-blue">
        Ajusta proporcionalmente los precios base (público y escalones 1, 2, 3 y 5). No modifica el monto de <strong>Traslado ARS</strong> ni precios en 0 / "A consultar".
      </div>
      <div class="grid-2">
        <div class="field">
          <label for="cb-pct">Ajuste % *</label>
          <input id="cb-pct" type="number" step="0.5" min="-50" max="200" value="10" required placeholder="Ej. 10">
        </div>
        <div class="field">
          <label for="cb-cat">Categoría</label>
          <select id="cb-cat">
            <option value="Todos">Todo el catálogo</option>
            ${CATALOG_CATEGORIES.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join('')}
          </select>
        </div>
      </div>
      <button type="submit" class="btn btn-primary btn-lg">Aplicar ajuste a precios AR</button>
    </form>
  `;

  ctx.openModal('Ajuste % por Inflación', html, (modalEl) => {
    modalEl.querySelector('#cat-bulk-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const pct = Number(modalEl.querySelector('#cb-pct').value);
      const categoria = modalEl.querySelector('#cb-cat').value;
      if (!Number.isFinite(pct) || pct === 0) {
        playError();
        ctx.toast('Ingresá un porcentaje distinto de 0.', 'err');
        return;
      }
      if (!window.confirm(`¿Aplicar ${pct > 0 ? '+' : ''}${pct}% a "${categoria}"?`)) return;
      try {
        const res = await callFn('PWA_ADMIN_BULK_CATALOG_PCT', { pct, categoria });
        playSuccess();
        ctx.closeModal();
        ctx.toast(`Actualizados ${res?.data?.updatedCount ?? 0} artículos (${pct > 0 ? '+' : ''}${pct}%).`, 'ok');
        await onSaved?.(res?.data);
      } catch (err) {
        playError();
        ctx.toast(err.message || 'No se pudo aplicar el ajuste.', 'err');
      }
    });
  });
}

export function openSaveCatalogItemModal({ ctx, callFn, item = null, onSaved }) {
  const isEdit = Boolean(item && item.id);
  const escMap = item?.escalones || {};
  const valOrEmpty = (v) => (v === null || v === undefined ? '' : String(v));
  const pubBaseVal = item ? (item.precioPublicoBaseARS !== undefined ? item.precioPublicoBaseARS : item.precioPublicoARS) : null;
  const trasladoVal = item && item.trasladoARS !== undefined ? Number(item.trasladoARS || 0) : 0;

  const html = `
    <form id="cat-item-form" class="form-stack">
      <div class="field">
        <label for="ci-nombre">Nombre del artículo *</label>
        <input id="ci-nombre" type="text" required value="${esc(item?.nombre || '')}" placeholder="Ej. Dobok Gups Gran Marc T3">
      </div>
      <div class="grid-2">
        <div class="field">
          <label for="ci-cat">Categoría *</label>
          <select id="ci-cat">
            ${CATALOG_CATEGORIES.map((c) => `<option value="${esc(c)}" ${item?.categoria === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}
          </select>
        </div>
        <div class="field">
          <label for="ci-subcat">Subcategoría</label>
          <input id="ci-subcat" type="text" value="${esc(item?.subcategoria || '')}" placeholder="Ej. Dobok Gups">
        </div>
      </div>
      <div class="field">
        <label for="ci-vars">Variantes / Talles (separados por coma)</label>
        <input id="ci-vars" type="text" value="${esc((item?.variantes || ['Único']).join(', '))}" placeholder="S, M, L, XL">
      </div>
      <div class="grid-2">
        <div class="field">
          <label for="ci-pub">Precio Público Base ARS (sin traslado)</label>
          <input id="ci-pub" type="number" min="0" value="${esc(valOrEmpty(pubBaseVal))}">
        </div>
        <div class="field">
          <label for="ci-traslado">Traslado / Flete ARS</label>
          <input id="ci-traslado" type="number" min="0" value="${esc(String(trasladoVal))}" placeholder="0, 1000 o 2000">
        </div>
      </div>
      <div class="hint" style="margin-top:-4px;">
        Se suma al precio del instructor (Esc. 1–3) y al Precio al Público. Escalón 5 (Sahyonim) siempre va sin traslado.
      </div>
      <div class="grid-2">
        <div class="field">
          <label for="ci-e1">Escalón 1 Base ARS</label>
          <input id="ci-e1" type="number" min="0" value="${esc(valOrEmpty(escMap['1']))}">
        </div>
        <div class="field">
          <label for="ci-e2">Escalón 2 Base ARS</label>
          <input id="ci-e2" type="number" min="0" value="${esc(valOrEmpty(escMap['2']))}">
        </div>
      </div>
      <div class="grid-2">
        <div class="field">
          <label for="ci-e3">Escalón 3 Base ARS</label>
          <input id="ci-e3" type="number" min="0" value="${esc(valOrEmpty(escMap['3']))}">
        </div>
        <div class="field">
          <label for="ci-e5">Escalón 5 Base ARS (Sahyonim · sin traslado)</label>
          <input id="ci-e5" type="number" min="0" value="${esc(valOrEmpty(escMap['5']))}">
        </div>
      </div>
      <div class="grid-2">
        <label style="display:flex;align-items:center;gap:8px;font-size:0.86rem;font-weight:600;">
          <input id="ci-solo" type="checkbox" ${item?.soloInstructor ? 'checked' : ''}>
          Solo instructores (oculto al alumno)
        </label>
        <label style="display:flex;align-items:center;gap:8px;font-size:0.86rem;font-weight:600;">
          <input id="ci-active" type="checkbox" ${item?.active !== false ? 'checked' : ''}>
          Artículo activo
        </label>
      </div>
      <div class="field">
        <label for="ci-notas">Notas</label>
        <input id="ci-notas" type="text" value="${esc(item?.notas || '')}" placeholder="Observación breve">
      </div>
      <button type="submit" class="btn btn-primary btn-lg">${isEdit ? 'Guardar cambios' : 'Crear artículo'}</button>
    </form>
  `;

  ctx.openModal(isEdit ? `Editar · ${item.nombre}` : 'Nuevo Artículo de Catálogo', html, (modalEl) => {
    modalEl.querySelector('#cat-item-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      playTap();
      const numOrNull = (sel) => {
        const raw = modalEl.querySelector(sel).value.trim();
        return raw === '' ? null : Number(raw);
      };
      const payload = {
        ...(isEdit ? { id: item.id, sortOrder: item.sortOrder } : {}),
        nombre: modalEl.querySelector('#ci-nombre').value.trim(),
        categoria: modalEl.querySelector('#ci-cat').value,
        subcategoria: modalEl.querySelector('#ci-subcat').value.trim(),
        variantes: modalEl.querySelector('#ci-vars').value,
        precioPublicoARS: numOrNull('#ci-pub'),
        trasladoARS: Math.max(0, Math.round(Number(modalEl.querySelector('#ci-traslado').value || 0))),
        escalones: {
          '1': numOrNull('#ci-e1'),
          '2': numOrNull('#ci-e2'),
          '3': numOrNull('#ci-e3'),
          '5': numOrNull('#ci-e5')
        },
        soloInstructor: modalEl.querySelector('#ci-solo').checked,
        active: modalEl.querySelector('#ci-active').checked,
        notas: modalEl.querySelector('#ci-notas').value.trim()
      };
      try {
        const res = await callFn('PWA_ADMIN_SAVE_CATALOG_ITEM', payload);
        playSuccess();
        ctx.closeModal();
        ctx.toast(isEdit ? 'Artículo actualizado.' : 'Artículo agregado al catálogo.', 'ok');
        await onSaved?.(res?.data);
      } catch (err) {
        playError();
        ctx.toast(err.message || 'No se pudo guardar el artículo.', 'err');
      }
    });
  });
}

const LOCAL_EUR_CATS = ['Protecciones', 'Dobok', 'Cinturones', 'Indumentaria', 'Accesorios'];

export function openLocalCatalogItemModal({ ctx, callFn, item = null, onSaved }) {
  const isEdit = Boolean(item && item.id);
  const html = `
    <form id="cat-local-form" class="form-stack">
      <div class="field">
        <label for="cl-nombre">Nombre del artículo *</label>
        <input id="cl-nombre" type="text" required value="${esc(item?.nombre || '')}" placeholder="Ej. Casco / Guantes / Dobok ITFU">
      </div>
      <div class="grid-2">
        <div class="field">
          <label for="cl-cat">Categoría *</label>
          <select id="cl-cat">
            ${LOCAL_EUR_CATS.map((c) => `<option value="${esc(c)}" ${item?.categoria === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}
          </select>
        </div>
        <div class="field">
          <label for="cl-pub">Precio (€) *</label>
          <input id="cl-pub" type="number" min="0" step="0.5" value="${Number(item?.precioPublico ?? item?.precioPublicoARS ?? 0)}">
        </div>
      </div>
      <div class="field">
        <label for="cl-vars">Talles / Variantes (separados por coma)</label>
        <input id="cl-vars" type="text" value="${esc((item?.variantes || ['S', 'M', 'L', 'XL']).join(', '))}" placeholder="S, M, L, XL o Rojo, Azul">
      </div>
      <div class="field">
        <label for="cl-notas">Descripción / Notas</label>
        <input id="cl-notas" type="text" value="${esc(item?.notas || '')}" placeholder="Ej. Homologado ITFU / Marca...">
      </div>
      <label style="display:flex;align-items:center;gap:8px;font-size:0.86rem;font-weight:600;">
        <input id="cl-active" type="checkbox" ${item?.active !== false ? 'checked' : ''}>
        Visible para pedidos de alumnos
      </label>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <button type="submit" class="btn btn-primary" style="flex:1;">${isEdit ? 'Guardar cambios' : 'Agregar artículo'}</button>
        ${isEdit ? '<button type="button" id="cl-del-btn" class="btn btn-outline" style="color:#DC2626;border-color:#FCA5A5;">Eliminar</button>' : ''}
      </div>
    </form>
  `;

  ctx.openModal(isEdit ? `Editar · ${item.nombre}` : 'Nuevo Artículo / Protección (€)', html, (modalEl) => {
    modalEl.querySelector('#cat-local-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      playTap();
      const payload = {
        ...(isEdit ? { id: item.id, sortOrder: item.sortOrder } : {}),
        nombre: modalEl.querySelector('#cl-nombre').value.trim(),
        categoria: modalEl.querySelector('#cl-cat').value,
        subcategoria: modalEl.querySelector('#cl-cat').value,
        precioPublico: Number(modalEl.querySelector('#cl-pub').value || 0),
        variantes: modalEl.querySelector('#cl-vars').value,
        notas: modalEl.querySelector('#cl-notas').value.trim(),
        active: modalEl.querySelector('#cl-active').checked
      };
      try {
        const res = await callFn('PWA_CATALOG_SAVE_LOCAL_ITEM', payload);
        playSuccess();
        ctx.closeModal();
        ctx.toast('Catálogo EUR actualizado.', 'ok');
        await onSaved?.(res?.data);
      } catch (err) {
        playError();
        ctx.toast(err.message || 'No se pudo guardar el artículo.', 'err');
      }
    });

    modalEl.querySelector('#cl-del-btn')?.addEventListener('click', async () => {
      if (!isEdit || !window.confirm(`¿Eliminar "${item.nombre}" de tu catálogo?`)) return;
      playTap();
      try {
        const res = await callFn('PWA_CATALOG_DELETE_LOCAL_ITEM', { id: item.id });
        playSuccess();
        ctx.closeModal();
        ctx.toast('Artículo eliminado.', 'ok');
        await onSaved?.(res?.data);
      } catch (err) {
        playError();
        ctx.toast(err.message || 'No se pudo eliminar.', 'err');
      }
    });
  });
}
