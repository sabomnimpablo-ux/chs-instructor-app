import { tr } from '../i18n.js';
import { formatMoney, isFeatureEnabled, getProfile } from '../profile.js';
import { getModuleCache } from '../storage.js';
import { playTap } from '../sound.js';

const MAS_ICONS = {
  users: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>',
  award: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="6"/><path d="M15.477 12.89 17 22l-5-3-5 3 1.523-9.11"/></svg>',
  box: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5"/><path d="M12 22V12"/></svg>',
  link: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>',
  pin: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/></svg>',
  csv: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="M8 13h8"/><path d="M8 17h5"/></svg>',
  globe: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M2 12h20"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>',
  sparkle: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l1.8 4.2L18 9l-4.2 1.8L12 15l-1.8-4.2L6 9l4.2-1.8z"/><path d="M19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9z"/></svg>'
};

export async function renderMasView(container, ctx) {
  const profile = getProfile();
  ctx.setSubtitle?.(tr('Panel del Dojang', 'Pannello Dojang'));

  const stuCache = getModuleCache('students')?.data;
  const exCache = getModuleCache('examen')?.data;
  const stkCache = getModuleCache('stock')?.data;
  const mzaCache = getModuleCache('mendoza')?.data;
  const volCache = getModuleCache('volanteo')?.data;
  const intCache = getModuleCache('internacional')?.data;

  const stuCount = Array.isArray(stuCache?.students) ? stuCache.students.length : null;
  const exCount = exCache?.totales?.totalCandidatos;
  const stkPending = stkCache?.pedidos
    ? stkCache.pedidos.filter((p) => p.stato === 'Pendiente' || p.stato === 'Solicitado').length
    : null;
  const mzaAlum = mzaCache?.totalArgAlumnos;
  const volCount = Array.isArray(volCache) ? volCache.length : null;

  const showInternacional = isFeatureEnabled('internacional');
  const canSeeFullArg = isFeatureEnabled('internacionalFullArg');
  const intPendArs =
    profile.role === 'master'
      ? null
      : canSeeFullArg
        ? intCache?.saldoPablo?.pendiente
        : intCache?.saldoTomas?.pendiente;
  const showMendoza = isFeatureEnabled('mendozaRed') || isFeatureEnabled('redGlobal');
  const showEnlaces = isFeatureEnabled('enlaces');
  const mendozaTitle = profile.networkView?.tabTitle || (profile.role === 'master' ? 'Red Global' : 'Mendoza');

  const tile = ({ nav, icon, title, badge = '', badgeClass = 'badge-gray' }) => `
    <button type="button" class="mas-tile" data-hub-nav="${nav}">
      <div class="mas-tile-top">
        <span class="mas-icon-box">${MAS_ICONS[icon] || ''}</span>
        ${badge ? `<span class="badge ${badgeClass}">${badge}</span>` : ''}
      </div>
      <strong class="mas-tile-title">${title}</strong>
    </button>
  `;

  const dirRow = ({ nav, icon, title, badge = '', badgeClass = 'badge-gray' }) => `
    <button type="button" class="mas-dir-row" data-hub-nav="${nav}">
      <div class="mas-dir-main">
        <span class="mas-icon-box is-dir">${MAS_ICONS[icon] || ''}</span>
        <strong class="mas-tile-title">${title}</strong>
      </div>
      <div class="mas-row-meta">
        ${badge ? `<span class="badge ${badgeClass}">${badge}</span>` : ''}
        <span class="mas-chevron" aria-hidden="true">›</span>
      </div>
    </button>
  `;

  const dojangTiles = [
    tile({
      nav: 'ia',
      icon: 'sparkle',
      title: tr('Asistente IA', 'Assistente IA'),
      badge: 'Chat',
      badgeClass: 'badge-blue'
    }),
    tile({
      nav: 'examen',
      icon: 'award',
      title: tr('Exámenes', 'Esami'),
      badge: exCount !== undefined ? `${exCount}` : '',
      badgeClass: 'badge-blue'
    }),
    tile({
      nav: 'stock',
      icon: 'box',
      title: 'Stock',
      badge: stkPending !== null ? `${stkPending} ${tr('pend.', 'in att.')}` : '',
      badgeClass: stkPending > 0 ? 'badge-amber' : 'badge-green'
    }),
    showEnlaces
      ? tile({
          nav: 'enlaces',
          icon: 'link',
          title: tr('Enlaces', 'Link'),
          badge: tr('Portal', 'Portale')
        })
      : '',
    tile({
      nav: 'volanteo',
      icon: 'pin',
      title: tr('Volanteo', 'Volantini'),
      badge: volCount !== null ? `${volCount}` : 'GPS',
      badgeClass: volCount !== null ? 'badge-gray' : 'badge-gold'
    }),
    tile({
      nav: 'reportes',
      icon: 'csv',
      title: tr('Reportes', 'Report'),
      badge: 'CSV'
    })
  ].filter(Boolean);

  const hasRedBlock = showMendoza || showInternacional;

  container.innerHTML = `
    <div class="mas-stack">
      <div class="mas-section-label">${tr('Dojang', 'Dojang')}</div>
      <div class="mas-grid-2">
        ${dojangTiles.join('')}
      </div>

      ${
        hasRedBlock
          ? `<div class="mas-section-label">${tr('Red y Dirección', 'Rete e Direzione')}</div>
             <div class="mas-dir-stack">
               ${
                 showMendoza
                   ? dirRow({
                       nav: 'mendoza',
                       icon: 'globe',
                       title: mendozaTitle,
                       badge: mzaAlum !== undefined ? `${mzaAlum} ${tr('alum.', 'all.')}` : '',
                       badgeClass: 'badge-blue'
                     })
                   : ''
               }
               ${
                 showInternacional
                   ? dirRow({
                       nav: 'internacional',
                       icon: 'globe',
                       title: tr('CHS Internacional', 'CHS Internazionale'),
                       badge:
                         intPendArs !== undefined && intPendArs !== null
                           ? formatMoney(intPendArs, { currency: 'ARS' })
                           : 'ARS / EUR',
                       badgeClass:
                         intPendArs !== undefined && intPendArs !== null
                           ? Number(intPendArs) > 0
                             ? 'badge-amber'
                             : 'badge-green'
                           : 'badge-gray'
                     })
                   : ''
               }
             </div>`
          : ''
      }
    </div>
  `;

  container.querySelectorAll('[data-hub-nav]').forEach((btn) => {
    btn.addEventListener('click', () => {
      playTap();
      const target = btn.getAttribute('data-hub-nav');
      if (target) ctx.navigateTo?.(target);
    });
  });

  return {
    refresh: async () => renderMasView(container, ctx),
    destroy: () => {}
  };
}
