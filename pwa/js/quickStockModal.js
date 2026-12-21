import { tr } from './i18n.js';
import { executeOrQueue, withSubmitLock } from './offlineQueue.js';
import { getCurrencySymbol, isFeatureEnabled } from './profile.js';
import { playError, playSuccess, playTap } from './sound.js';
import { findDuplicateStockItem, parseNumericPrice } from './stockHelpers.js';

function esc(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function openQuickStockModal(ctx, { categories = [], existingItems = [], onItemCreated, onItemMerged } = {}) {
  const isAsd = isFeatureEnabled('asdCompliance');
  const cur = getCurrencySymbol();
  const catOptions = categories.filter((c) => c && c !== 'Todos');
  const defaultCat = catOptions[0] || 'Dobok';
  const defaultPrice = cur === '€' ? 60 : 65000;

  const presets = isAsd
    ? [
        { label: 'Dobok', prefix: 'Dobok ITFU Taglia ', cat: 'Dobok', price: 60 },
        { label: 'Cintura', prefix: 'Cintura ', cat: 'Cinture', price: 10 },
        { label: 'Guantoni', prefix: 'Guantoni ', cat: 'Accessori', price: 35 },
        { label: 'Calzari', prefix: 'Calzari ', cat: 'Accessori', price: 35 },
        { label: 'Maglietta', prefix: 'Maglietta CHS ', cat: 'Abbigliamento', price: 20 }
      ]
    : [
        { label: 'Dobok', prefix: 'Dobok ITFU Talle ', cat: 'Dobok', price: defaultPrice },
        { label: 'Cinturón', prefix: 'Cinturón ', cat: catOptions.find((c) => /cintur/i.test(c)) || defaultCat, price: cur === '€' ? 10 : 12000 },
        { label: 'Guantes', prefix: 'Guantes ', cat: catOptions.find((c) => /protecc|acces/i.test(c)) || defaultCat, price: cur === '€' ? 35 : 45000 },
        { label: 'Pies', prefix: 'Pies ', cat: catOptions.find((c) => /protecc|acces/i.test(c)) || defaultCat, price: cur === '€' ? 35 : 45000 },
        { label: 'Remera', prefix: 'Remera CHS ', cat: catOptions.find((c) => /indument/i.test(c)) || defaultCat, price: cur === '€' ? 20 : 25000 }
      ];

  const state = {
    categoria: defaultCat,
    precio: defaultPrice,
    savedList: [],
    dupMatch: null,
    pendingPayload: null
  };

  function renderModal(focusArt = true) {
    const savedChipsHtml = state.savedList.length
      ? `<div class="quick-burst-box">
           <div class="hint" style="margin:0 0 6px;"><strong>${tr('Cargados ahora', 'Inseriti ora')} (${state.savedList.length}):</strong></div>
           <div class="quick-burst-list">
             ${state.savedList
               .slice(0, 8)
               .map(
                 (s) => `<span class="quick-burst-chip"><strong>${esc(s.articulo)}</strong> · ${s.merged ? '+' : ''}${s.disponible}u</span>`
               )
               .join('')}
           </div>
         </div>`
      : '';

    const html = `
      <form id="quick-stock-form" class="form-stack">
        <div class="alert-box alert-blue" style="margin:0;padding:8px 10px;font-size:0.83rem;">
          ${tr(
            'Cargá varios artículos seguidos. Categoría y precio quedan fijos entre cada alta.',
            'Inserisci più articoli in sequenza. Categoria e prezzo restano impostati tra un invio e l\'altro.'
          )}
        </div>

        <div class="stock-preset-row">
          ${presets
            .map(
              (p, idx) =>
                `<button type="button" class="btn btn-outline btn-sm" data-stk-preset="${idx}">${esc(p.label)}</button>`
            )
            .join('')}
        </div>

        <div class="grid-2">
          <div class="field">
            <label for="qstk-cat">${tr('Categoría', 'Categoria')}</label>
            <select id="qstk-cat">
              ${catOptions.map((c) => `<option value="${esc(c)}" ${state.categoria === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}
            </select>
          </div>
          <div class="field">
            <label for="qstk-precio">${tr('Precio', 'Prezzo')} (${esc(cur)})</label>
            <input id="qstk-precio" type="number" min="0" step="0.01" inputmode="decimal" value="${Number(state.precio || 0)}">
          </div>
        </div>

        <div class="field">
          <label for="qstk-art">${tr('Artículo / Talle', 'Articolo / Taglia')} *</label>
          <input id="qstk-art" type="text" autocomplete="off" placeholder="${tr('Ej: Dobok ITFU Talle 150', 'Es: Dobok ITFU Taglia 150')}">
        </div>

        <div class="grid-2">
          <div class="field">
            <label for="qstk-disp">${isAsd ? tr('Disponible Arezzo', 'Disponibile Arezzo') : tr('Disponible Dojang', 'Disponibile Dojang')}</label>
            <input id="qstk-disp" type="number" min="0" value="1">
          </div>
          <div class="field">
            <label for="qstk-arr">${isAsd ? tr('En camino', 'In arrivo') : tr('Pedido en curso', 'Ordinati')}</label>
            <input id="qstk-arr" type="number" min="0" value="0">
          </div>
        </div>

        <div class="field">
          <label for="qstk-nota">${tr('Asignado a / Nota', 'Assegnato a / Nota')}</label>
          <input id="qstk-nota" type="text" placeholder="${tr('Opcional', 'Opzionale')}">
        </div>

        <div id="qstk-dup-warn" class="alert" style="display:none;padding:8px 10px;border-radius:10px;background:var(--amber-soft);border:1px solid var(--amber-solid);color:var(--amber);font-size:0.84rem;"></div>

        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button type="submit" id="qstk-save-next" class="btn btn-primary btn-lg" style="flex:1;">${tr('Guardar y cargar otro', 'Salva e aggiungi altro')} ⚡</button>
          <button type="button" id="qstk-save-close" class="btn btn-outline btn-lg">${tr('Guardar y cerrar', 'Salva e chiudi')}</button>
        </div>

        ${savedChipsHtml}
      </form>
    `;

    ctx.openModal(tr('⚡ Carga Rápida de Stock', '⚡ Carico Rapido Magazzino'), html, (modalEl) => {
      const formEl = modalEl.querySelector('#quick-stock-form');
      const artEl = modalEl.querySelector('#qstk-art');
      const catEl = modalEl.querySelector('#qstk-cat');
      const priceEl = modalEl.querySelector('#qstk-precio');
      const dispEl = modalEl.querySelector('#qstk-disp');
      const arrEl = modalEl.querySelector('#qstk-arr');
      const notaEl = modalEl.querySelector('#qstk-nota');
      const dupWarnEl = modalEl.querySelector('#qstk-dup-warn');

      if (focusArt) setTimeout(() => artEl?.focus(), 40);

      modalEl.querySelectorAll('[data-stk-preset]').forEach((btn) => {
        btn.addEventListener('click', () => {
          playTap();
          const p = presets[Number(btn.getAttribute('data-stk-preset'))];
          if (!p) return;
          if (catEl && catOptions.includes(p.cat)) {
            catEl.value = p.cat;
            state.categoria = p.cat;
          }
          if (priceEl && p.price > 0) {
            priceEl.value = String(p.price);
            state.precio = p.price;
          }
          if (artEl) {
            artEl.value = p.prefix;
            artEl.focus();
            artEl.setSelectionRange(p.prefix.length, p.prefix.length);
          }
          if (dupWarnEl) dupWarnEl.style.display = 'none';
        });
      });

      const resetDupWarn = () => {
        state.dupMatch = null;
        state.pendingPayload = null;
        if (dupWarnEl) dupWarnEl.style.display = 'none';
      };

      artEl?.addEventListener('input', resetDupWarn);
      catEl?.addEventListener('change', () => {
        state.categoria = catEl.value;
        resetDupWarn();
      });

      async function createNewItem(payload, closeAfter) {
        try {
          const res = await executeOrQueue('PWA_STOCK_UPDATE', payload, `Stock ${payload.articulo}`, { module: 'stock' });
          state.savedList.unshift({ ...payload, merged: false });
          if (typeof onItemCreated === 'function') {
            onItemCreated({ ...payload, row: Date.now() }, res?.data?.items || null);
          }
          playSuccess();
          ctx.toast(tr(`${payload.articulo} agregado.`, `${payload.articulo} aggiunto.`), 'ok');
          if (closeAfter) ctx.closeModal();
          else renderModal(true);
        } catch (err) {
          playError();
          ctx.toast(err.message || tr('No se pudo guardar.', 'Errore salvataggio.'), 'err');
        }
      }

      async function submitQuick(closeAfter, forceCreate = false) {
        await withSubmitLock(formEl, async () => {
          const articulo = artEl?.value.trim() || '';
          if (!articulo) {
            playError();
            ctx.toast(tr('Escribí el nombre o talle del artículo.', 'Inserisci articolo o taglia.'), 'warn');
            artEl?.focus();
            return;
          }
          const categoria = catEl?.value || defaultCat;
          const precio = parseNumericPrice(priceEl?.value || 0);
          const disponible = Math.max(0, Math.round(Number(dispEl?.value || 0)));
          const inArrivo = Math.max(0, Math.round(Number(arrEl?.value || 0)));
          const asignadoNota = notaEl?.value.trim() || '';

          state.categoria = categoria;
          state.precio = precio;

          const payload = {
            mode: 'CREATE',
            articulo,
            categoria,
            precio,
            disponible,
            inArrivo,
            asignadoNota
          };

          if (!forceCreate) {
            const match = findDuplicateStockItem(existingItems, articulo, categoria);
            if (match && Number(match.item?.row) > 0 && dupWarnEl) {
              state.dupMatch = match.item;
              state.pendingPayload = payload;
              dupWarnEl.style.display = 'block';
              dupWarnEl.innerHTML = `
                <div>⚠️ ${tr('Ya existe', 'Esiste già')}: <strong>${esc(match.item.articulo)}</strong> (Disp: ${Number(match.item.disponible || 0)} · ${tr('En camino', 'In arrivo')}: ${Number(match.item.inArrivo || 0)}).</div>
                <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px;">
                  <button type="button" id="qstk-merge-btn" class="btn btn-primary btn-sm">+ ${tr('Sumar al existente', 'Somma all\'esistente')}</button>
                  <button type="button" id="qstk-force-btn" class="btn btn-outline btn-sm">${tr('Crear fila nueva igual', 'Crea comunque nuovo')}</button>
                </div>
              `;
              dupWarnEl.querySelector('#qstk-merge-btn')?.addEventListener('click', async () => {
                const ex = state.dupMatch;
                if (!ex) return;
                const nextDisp = Math.max(0, Number(ex.disponible || 0) + disponible);
                const nextArr = Math.max(0, Number(ex.inArrivo || 0) + inArrivo);
                const prevNota = String(ex.asignadoNota || ex.asignado || '').trim();
                const mergedNota =
                  asignadoNota && prevNota && !prevNota.toLowerCase().includes(asignadoNota.toLowerCase())
                    ? `${prevNota} · ${asignadoNota}`
                    : prevNota || asignadoNota;
                try {
                  const res = await executeOrQueue(
                    'PWA_STOCK_UPDATE',
                    {
                      mode: 'UPDATE',
                      row: ex.row,
                      articulo: ex.articulo,
                      categoria: ex.categoria,
                      disponible: nextDisp,
                      inArrivo: nextArr,
                      asignadoNota: mergedNota,
                      precio: ex.precio
                    },
                    `Sumar stock ${ex.articulo}`,
                    { module: 'stock', coalesceKey: `stock:${ex.row}:merge` }
                  );
                  state.savedList.unshift({ articulo: ex.articulo, disponible, merged: true });
                  if (typeof onItemMerged === 'function') {
                    onItemMerged(ex.row, { disponible: nextDisp, inArrivo: nextArr, asignadoNota: mergedNota }, res?.data?.items || null);
                  }
                  playSuccess();
                  ctx.toast(tr(`Sumado a ${ex.articulo} (Disp: ${nextDisp}).`, `Sommato a ${ex.articulo} (Disp: ${nextDisp}).`), 'ok');
                  if (closeAfter) ctx.closeModal();
                  else renderModal(true);
                } catch (err) {
                  playError();
                  ctx.toast(err.message || tr('No se pudo sumar.', 'Errore.'), 'err');
                }
              });
              dupWarnEl.querySelector('#qstk-force-btn')?.addEventListener('click', () => {
                submitQuick(closeAfter, true);
              });
              playTap();
              return;
            }
          }

          await createNewItem(payload, closeAfter);
        });
      }

      formEl?.addEventListener('submit', (e) => {
        e.preventDefault();
        submitQuick(false, false);
      });

      modalEl.querySelector('#qstk-save-close')?.addEventListener('click', () => {
        submitQuick(true, false);
      });
    });
  }

  renderModal(true);
}
