import { getConfig, getSession } from './storage.js';

export const DEFAULT_AREZZO_PROFILE = {
  userId: 'arezzo',
  displayName: 'Sabonim Pablo Gil',
  role: 'director_ita',
  danRank: 5,
  formalAddress: 'vos',
  locale: 'it-IT',
  currency: 'EUR',
  currencySymbol: '€',
  studentIdPrefix: 'AR-',
  timezone: 'Europe/Rome',
  sedes: ["Paso Pa'Lante", 'Panta Sport', 'Gold Star Gym'],
  accounts: ['Efectivo', 'Banco Personal', 'Cuenta ASD'],
  paymentMethods: ['Contanti', 'Conto ASD', 'Banco Personal', 'Bonifico', 'Recepción Gym'],
  features: {
    asistencia: true,
    caja: true,
    alumnos: true,
    ia: true,
    volanteo: true,
    examen: true,
    stock: true,
    enlaces: true,
    reportes: true,
    asdCompliance: true,
    dynamicGroups: false,
    canChangePin: false,
    canChangeHandle: false,
    showSubscription: false,
    mendozaRed: true,
    redGlobal: false,
    canManageInstructors: false,
    instructorInviteLink: false,
    studentPublicLinks: true,
    bulkImportStudents: false,
    catalogAr: false,
    catalogLocalEur: false,
    feedbackInbox: false,
    canManageFeedback: false,
    canManageMasterReceipts: false,
    canEditDojangProfile: false,
    internacional: true,
    internacionalFullArg: true
  },
  networkView: {
    tabTitle: 'Mendoza',
    mode: 'mendoza_line'
  }
};

export function getProfile() {
  const session = getSession();
  if (session && session.profile && typeof session.profile === 'object') {
    const rawFeatures = session.profile.features || {};
    const merged = {
      ...DEFAULT_AREZZO_PROFILE,
      ...session.profile,
      features: {
        ...DEFAULT_AREZZO_PROFILE.features,
        ...rawFeatures
      },
      networkView: {
        ...DEFAULT_AREZZO_PROFILE.networkView,
        ...(session.profile.networkView || {})
      }
    };
    if (isCloudflareBackendUrl()) {
      if (merged.currency === 'EUR' && merged.role !== 'master' && rawFeatures.catalogLocalEur === undefined) {
        merged.features.catalogLocalEur = true;
      }
      if ((merged.currency === 'ARS' || merged.role === 'master') && rawFeatures.catalogAr === undefined) {
        merged.features.catalogAr = true;
      }
      if (rawFeatures.internacional === undefined) {
        merged.features.internacional =
          merged.role === 'master' || merged.userId === 'pablo' || merged.userId === 'tomas_martini';
      }
      if (rawFeatures.internacionalFullArg === undefined) {
        merged.features.internacionalFullArg = merged.role === 'master' || merged.userId === 'pablo';
      }
    }
    return merged;
  }
  return DEFAULT_AREZZO_PROFILE;
}

export function isFeatureEnabled(key) {
  const p = getProfile();
  return Boolean(p.features && p.features[key]);
}

export function isUsted() {
  return getProfile().formalAddress === 'usted';
}

export function getCurrencySymbol() {
  return getProfile().currencySymbol || '€';
}

export function isArsProfile() {
  return getProfile().currency === 'ARS';
}

export function formatMoney(amount, profileOpt = null) {
  const p = profileOpt || getProfile();
  const num = Number(amount || 0);
  if (p.currency === 'ARS') {
    const rounded = Math.round(num);
    return `$ ${rounded.toLocaleString('es-AR', { minimumFractionDigits: 0, maximumFractionDigits: 0 })} ARS`;
  }
  return `${num.toLocaleString('es-AR', { minimumFractionDigits: 0, maximumFractionDigits: 2 })} €`;
}

export function isCloudflareBackendUrl(rawUrl) {
  const cfg = getConfig();
  if (!rawUrl && cfg.mode === 'demo') return false;
  const clean = String(rawUrl || cfg.apiUrl || '').trim();
  return /workers\.dev|chs-red-api/i.test(clean);
}
