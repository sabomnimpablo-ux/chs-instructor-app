import { getModuleCache } from '../storage.js';
import { playTap } from '../sound.js';

export async function renderMasView(container, ctx) {
  ctx.setSubtitle?.('Módulos adicionales y herramientas');

  const exCache = getModuleCache('examen')?.data;
  const stkCache = getModuleCache('stock')?.data;
  const mzaCache = getModuleCache('mendoza')?.data;
  const volCache = getModuleCache('volanteo')?.data;

  const exCount = exCache?.totales?.totalCandidatos;
  const stkPending = stkCache?.pedidos ? stkCache.pedidos.filter((p) => p.stato === 'Pendiente').length : null;
  const mzaAlum = mzaCache?.totalArgAlumnos;
  const volCount = Array.isArray(volCache) ? volCache.length : null;

  container.innerHTML = `
    <div class="hub-grid">
      <button type="button" class="hub-card dobok-accent" data-hub-nav="volanteo">
        <div class="hub-icon">
          <svg class="topbar-svg" viewBox="0 0 24 24"><path d="M12 22s7-6.2 7-12a7 7 0 1 0-14 0c0 5.8 7 12 7 12z"/><circle cx="12" cy="10" r="2.5"/></svg>
        </div>
        <div class="hub-title">Volanteo GPS</div>
        <div class="hub-desc">Rutas offline estilo Relive, volantes, afiches y mapa.</div>
        ${volCount !== null ? `<span class="badge badge-blue">${volCount} rutas</span>` : '<span class="badge badge-gold">Nuevo · Offline</span>'}
      </button>

      <button type="button" class="hub-card" data-hub-nav="examen">
        <div class="hub-icon">
          <svg class="topbar-svg" viewBox="0 0 24 24"><circle cx="12" cy="8" r="6"/><path d="M15.477 12.89L17 22l-5-3-5 3 1.523-9.11"/></svg>
        </div>
        <div class="hub-title">Exámenes</div>
        <div class="hub-desc">Postulantes, pagos, firmas, gastos y alta rápida.</div>
        ${exCount !== undefined ? `<span class="badge badge-blue">${exCount} postul.</span>` : ''}
      </button>

      <button type="button" class="hub-card" data-hub-nav="stock">
        <div class="hub-icon">
          <svg class="topbar-svg" viewBox="0 0 24 24"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><path d="M3.27 6.96L12 12.01l8.73-5.05"/><path d="M12 22.08V12"/></svg>
        </div>
        <div class="hub-title">Stock</div>
        <div class="hub-desc">Inventario Arezzo, stock en camino y pedidos web.</div>
        ${stkPending !== null ? `<span class="badge ${stkPending > 0 ? 'badge-amber' : 'badge-green'}">${stkPending} pend.</span>` : ''}
      </button>

      <button type="button" class="hub-card" data-hub-nav="mendoza">
        <div class="hub-icon">
          <svg class="topbar-svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>
        </div>
        <div class="hub-title">Mendoza</div>
        <div class="hub-desc">Red Argentina, eventos y liquidación ARS.</div>
        ${mzaAlum !== undefined ? `<span class="badge badge-blue">${mzaAlum} alum.</span>` : ''}
      </button>

      <button type="button" class="hub-card" data-hub-nav="enlaces">
        <div class="hub-icon">
          <svg class="topbar-svg" viewBox="0 0 24 24"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>
        </div>
        <div class="hub-title">Enlaces y Tarjetas</div>
        <div class="hub-desc">Formularios, tarjetas digitales y cumpleaños en 1 toque.</div>
      </button>

      <button type="button" class="hub-card" data-hub-nav="reportes">
        <div class="hub-icon">
          <svg class="topbar-svg" viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>
        </div>
        <div class="hub-title">Reportes CSV</div>
        <div class="hub-desc">Exportar Caja, Alumnos, Volanteo y resumen mensual.</div>
      </button>
    </div>

    <div class="card">
      <div class="card-header" style="margin-bottom:8px;">
        <h3 class="card-title">Atajos rápidos</h3>
      </div>
      <div style="display:flex;gap:8px;">
        <button type="button" id="hub-hoy-btn" class="btn btn-outline btn-sm" style="flex:1;">Resumen de Hoy</button>
        <button type="button" id="hub-settings-btn" class="btn btn-outline btn-sm" style="flex:1;">Ajustes y Cola</button>
      </div>
    </div>
  `;

  container.querySelectorAll('[data-hub-nav]').forEach((btn) => {
    btn.addEventListener('click', () => {
      playTap();
      const target = btn.getAttribute('data-hub-nav');
      if (target) ctx.navigateTo?.(target);
    });
  });

  container.querySelector('#hub-hoy-btn')?.addEventListener('click', () => {
    playTap();
    ctx.openHoy?.();
  });

  container.querySelector('#hub-settings-btn')?.addEventListener('click', () => {
    playTap();
    ctx.openSettings?.();
  });

  return {
    refresh: async () => renderMasView(container, ctx),
    destroy: () => {}
  };
}
