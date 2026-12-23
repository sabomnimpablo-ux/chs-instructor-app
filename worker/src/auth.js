import { resolveEffectiveCatalogTier } from './catalog.js';
import { resolveInternacionalAccess } from './internacional.js';

export const SESSION_DAYS = 90;
const SESSION_RENEW_THRESHOLD_MS = 45 * 24 * 60 * 60 * 1000;
const PIN_RATE_MAX = 10;
const PIN_RATE_WINDOW_MS = 5 * 60 * 1000;

/**
 * Resuelve la configuración regional (moneda, idioma, zona horaria y cuentas) a partir del código de región.
 */
export function resolveRegionPreset(rawRegion, fallbackUser = null) {
  const norm = String(rawRegion || '').trim().toUpperCase();
  const isEur =
    norm === 'ES' ||
    norm === 'EUR' ||
    norm === 'EU' ||
    (!norm && fallbackUser?.currency === 'EUR');
  if (isEur) {
    return {
      region: 'ES',
      locale: 'es-ES',
      currency: 'EUR',
      currencySymbol: '€',
      timezone: 'Europe/Madrid',
      defaultCuota: 50,
      defaultAccounts: ['Efectivo', 'Transferencia / Bizum', 'Banco'],
      paymentMethods: ['Efectivo', 'Transferencia / Bizum', 'Banco', 'Bonificado'],
      countryBadge: 'Europa · EUR'
    };
  }
  return {
    region: 'AR',
    locale: 'es-AR',
    currency: 'ARS',
    currencySymbol: '$',
    timezone: 'America/Argentina/Mendoza',
    defaultCuota: 35000,
    defaultAccounts: ['Efectivo', 'Transferencia / MP', 'Banco'],
    paymentMethods: ['Efectivo', 'Transferencia / MP', 'Banco', 'Bonificado'],
    countryBadge: 'Argentina'
  };
}

/**
 * Determina el tratamiento formal ('usted' obligatorio para 4° Dan o superior / autoridades marciales).
 */
export function resolveFormalAddress(danRank, displayName, current = '') {
  if (Number(danRank || 1) >= 4) return 'usted';
  if (/\b(sabom|sabonim|sabomnim|sabum|sabumnim|maestro)\b/i.test(String(displayName || ''))) {
    return 'usted';
  }
  return current === 'usted' ? 'usted' : 'vos';
}

export function randomHex(byteLength = 24) {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function sha256Hex(text) {
  const data = new TextEncoder().encode(String(text ?? ''));
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export function timingSafeEqualHex(a, b) {
  const sa = String(a || '');
  const sb = String(b || '');
  if (sa.length !== sb.length || sa.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < sa.length; i++) {
    diff |= sa.charCodeAt(i) ^ sb.charCodeAt(i);
  }
  return diff === 0;
}

const PBKDF2_PREFIX = 'pbkdf2_sha256';
const PBKDF2_ITERATIONS = 100_000;
const PBKDF2_KEY_BITS = 256;

async function derivePbkdf2Hex(pin, salt, iterations = PBKDF2_ITERATIONS) {
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(String(pin ?? '').trim()),
    { name: 'PBKDF2' },
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: new TextEncoder().encode(String(salt ?? '')), iterations, hash: 'SHA-256' },
    keyMaterial,
    PBKDF2_KEY_BITS
  );
  return Array.from(new Uint8Array(bits), (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function hashPinWithSalt(pin, saltOpt) {
  const salt = saltOpt || randomHex(16);
  const derived = await derivePbkdf2Hex(pin, salt, PBKDF2_ITERATIONS);
  return { salt, hash: `${PBKDF2_PREFIX}$${PBKDF2_ITERATIONS}$${derived}` };
}

export async function verifyPin(pin, salt, storedHash) {
  const cleanPin = String(pin ?? '').trim();
  const stored = String(storedHash ?? '').trim();
  if (!cleanPin || !salt || !stored) return { valid: false, needsUpgrade: false };
  if (stored.startsWith(`${PBKDF2_PREFIX}$`)) {
    const [, iterStr, expectedHex] = stored.split('$');
    const iter = Number(iterStr);
    if (!Number.isFinite(iter) || iter < 10_000 || iter > 500_000 || !expectedHex) {
      return { valid: false, needsUpgrade: false };
    }
    const computed = await derivePbkdf2Hex(cleanPin, salt, iter);
    const valid = timingSafeEqualHex(computed, expectedHex);
    return { valid, needsUpgrade: valid && iter < PBKDF2_ITERATIONS };
  }
  const legacy = await sha256Hex(`${salt}:${cleanPin}`);
  const valid = timingSafeEqualHex(legacy, stored);
  return { valid, needsUpgrade: valid };
}

export async function checkRateLimit(db, bucketKey, maxCount, windowMs) {
  const now = Date.now();
  const row = await db
    .prepare('SELECT count, reset_at FROM rate_limits WHERE bucket_key = ?')
    .bind(bucketKey)
    .first();

  if (!row || new Date(row.reset_at).getTime() <= now) {
    const nextReset = new Date(now + windowMs).toISOString();
    await db
      .prepare(
        'INSERT INTO rate_limits (bucket_key, count, reset_at) VALUES (?, 1, ?) ON CONFLICT(bucket_key) DO UPDATE SET count = 1, reset_at = excluded.reset_at'
      )
      .bind(bucketKey, nextReset)
      .run();
    return { allowed: true, count: 1 };
  }

  if (Number(row.count) >= maxCount) {
    return { allowed: false, count: Number(row.count), resetAt: row.reset_at };
  }

  await db
    .prepare('UPDATE rate_limits SET count = count + 1 WHERE bucket_key = ?')
    .bind(bucketKey)
    .run();
  return { allowed: true, count: Number(row.count) + 1 };
}

const RESERVED_HANDLES = new Set([
  'admin',
  'api',
  'health',
  'login',
  'logout',
  'f',
  'webhooks',
  'root',
  'system',
  'arezzo',
  'chs'
]);

export function normalizeHandle(raw) {
  const clean = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '');
  if (!/^[a-z0-9][a-z0-9_-]{2,29}$/.test(clean) || RESERVED_HANDLES.has(clean)) {
    return '';
  }
  return clean;
}

export const SUBSCRIPTION_PRICE_EUR = 11.17;
export const SUBSCRIPTION_PRICE_TEXT = '11,17 €/mes';
const GRACE_DAYS = 7;

/** Solo el Maestro y Pablo administran cobros (días extra, Cortesía, suspensión y datos de cobro). */
export function isBillingAdmin(user) {
  return Boolean(user) && (user.role === 'master' || user.id === 'pablo');
}

/**
 * Estado de suscripción de una cuenta.
 * Estados: exempt · trial (7d sin tarjeta) · trial_card_required · active · past_due / grace (7d) · suspended.
 */
export function computeSubscriptionState(user, todayOpt = '') {
  const role = user?.role || 'instructor_ar';
  const stripeStatus = String(user?.stripe_status || '').trim().toLowerCase();
  const common = {
    priceEur: SUBSCRIPTION_PRICE_EUR,
    priceLabel: SUBSCRIPTION_PRICE_TEXT,
    trialEligible: Number(user?.trial_used || 0) !== 1,
    hasStripeCustomer: Boolean(user?.stripe_customer_id),
    hasStripeSubscription: Boolean(user?.stripe_subscription_id) && ['trialing', 'active', 'past_due', 'unpaid'].includes(stripeStatus),
    stripeStatus,
    cancelAtPeriodEnd: Number(user?.stripe_cancel_at_period_end || 0) === 1
  };

  if (Number(user?.billing_exempt || 0) === 1 || role === 'master' || user?.id === 'pablo') {
    return {
      ...common,
      status: 'exempt',
      label: 'Cortesía / Exento',
      source: 'exempt',
      billingExempt: true,
      planCode: user?.plan_code || 'exempt',
      paidUntil: '',
      daysLeft: null,
      isGrace: false,
      isWriteBlocked: false
    };
  }

  const rawStatus = String(user?.subscription_status || 'trial').trim().toLowerCase();
  const paidUntil = String(user?.paid_until || '').trim();
  const planCode = String(user?.plan_code || 'red_chs').trim();
  const source = common.hasStripeSubscription ? 'stripe' : rawStatus === 'trial' ? 'trial' : 'manual';
  const base = { ...common, source, billingExempt: false, planCode };

  if (rawStatus === 'suspended') {
    return { ...base, status: 'suspended', label: 'Suspendida (Solo lectura)', paidUntil, daysLeft: 0, isGrace: false, isWriteBlocked: true };
  }

  if (!/^\d{4}-\d{2}-\d{2}$/.test(paidUntil)) {
    const st = rawStatus === 'active' ? 'active' : 'trial';
    return { ...base, status: st, label: st === 'active' ? 'Activa' : 'Prueba gratis', paidUntil: '', daysLeft: null, isGrace: false, isWriteBlocked: false };
  }

  const todayStr = /^\d{4}-\d{2}-\d{2}$/.test(String(todayOpt)) ? String(todayOpt) : new Date().toISOString().slice(0, 10);
  const diffDays = Math.floor((Date.parse(`${paidUntil}T00:00:00Z`) - Date.parse(`${todayStr}T00:00:00Z`)) / 86400000);

  if (rawStatus === 'trial') {
    if (diffDays >= 0) {
      return {
        ...base,
        status: 'trial',
        label: diffDays <= 2 ? `Prueba gratis (últimos ${diffDays + 1}d)` : 'Prueba gratis',
        paidUntil,
        daysLeft: diffDays,
        expressEndingSoon: diffDays <= 2,
        isGrace: false,
        isWriteBlocked: false
      };
    }
    // Fin de la prueba sin tarjeta: solo lectura hasta activar el mes gratis (sin gracia adicional).
    return {
      ...base,
      status: 'trial_card_required',
      label: common.trialEligible ? 'Falta activar tarjeta' : 'Pendiente de pago',
      paidUntil,
      daysLeft: diffDays,
      isGrace: false,
      isWriteBlocked: true
    };
  }

  if (diffDays >= 0 && rawStatus !== 'past_due') {
    const inStripeTrial = stripeStatus === 'trialing';
    return {
      ...base,
      status: 'active',
      label: inStripeTrial ? 'Mes gratis activo' : common.cancelAtPeriodEnd ? 'Activa (cancelación programada)' : 'Activa',
      paidUntil,
      daysLeft: diffDays,
      isGrace: false,
      isWriteBlocked: false
    };
  }

  // Pago pendiente o vencido sobre una suscripción ya activa: 7 días de gracia sin cortar la app.
  const overdue = Math.max(0, -diffDays);
  if (overdue <= GRACE_DAYS) {
    const isPastDue = rawStatus === 'past_due';
    return {
      ...base,
      status: isPastDue ? 'past_due' : 'grace',
      label: isPastDue ? `Pago fallido (gracia ${GRACE_DAYS - overdue}d)` : `Gracia (${GRACE_DAYS - overdue}d)`,
      paidUntil,
      daysLeft: diffDays,
      graceDaysLeft: GRACE_DAYS - overdue,
      isGrace: true,
      isWriteBlocked: false
    };
  }

  return { ...base, status: 'suspended', label: 'Vencida (Solo lectura)', paidUntil, daysLeft: diffDays, isGrace: false, isWriteBlocked: true };
}

export async function ensureInviteCode(db, user) {
  if (!user || (user.role !== 'director_line' && user.role !== 'master')) return '';
  const current = String(user.invite_code || '').trim();
  if (current) return current;
  const generated = randomHex(8);
  await db
    .prepare("UPDATE users SET invite_code = ?, updated_at = datetime('now') WHERE id = ?")
    .bind(generated, user.id)
    .run();
  user.invite_code = generated;
  return generated;
}

export async function buildUserProfile(db, user, env = null) {
  const inviteCode = await ensureInviteCode(db, user);
  const groupsRes = await db
    .prepare('SELECT id, label, sede, days_json, schedule_time FROM groups_turnos WHERE tenant_id = ? AND active = 1 ORDER BY sede, label')
    .bind(user.id)
    .all();
  const groups = groupsRes?.results || [];
  let dojangRows = [];
  try {
    const dojRes = await db
      .prepare('SELECT nombre FROM dojangs WHERE tenant_id = ? AND active = 1 ORDER BY nombre ASC')
      .bind(user.id)
      .all();
    dojangRows = dojRes?.results || [];
  } catch (_) {}
  const sedes = [...new Set([...dojangRows.map((d) => d.nombre), ...groups.map((g) => g.sede)].filter(Boolean))];
  const accRes = await db
    .prepare('SELECT account_name, is_apartado FROM caja_accounts WHERE tenant_id = ? ORDER BY is_apartado ASC, rowid ASC')
    .bind(user.id)
    .all();
  const accounts = (accRes?.results || []).filter((a) => !a.is_apartado).map((a) => a.account_name);
  const role = user.role;
  const subscription = computeSubscriptionState(user);
  subscription.stripeEnabled = Boolean(
    String(env?.STRIPE_SECRET_KEY || '').trim() && String(env?.STRIPE_PRICE_ID || '').trim()
  );
  if (!subscription.billingExempt) {
    // Respaldo manual: prioriza los datos de cobro de Pablo; si no están cargados, usa los del superior directo.
    try {
      const billingAdmin = await db
        .prepare('SELECT display_name, phone, billing_instructions FROM users WHERE id = ?')
        .bind('pablo')
        .first();
      let sup = billingAdmin && String(billingAdmin.billing_instructions || '').trim() ? billingAdmin : null;
      if (!sup && user.superior_id) {
        sup = await db
          .prepare('SELECT display_name, phone, billing_instructions FROM users WHERE id = ?')
          .bind(user.superior_id)
          .first();
      }
      if (!sup) sup = billingAdmin;
      if (sup) {
        subscription.superiorBilling = {
          name: sup.display_name || 'Dirección Red CHS',
          phone: sup.phone || '',
          instructions: sup.billing_instructions || ''
        };
      }
    } catch (_) {}
  }

  const reg = resolveRegionPreset(null, user);
  const intAccess = resolveInternacionalAccess(user);
  const currency = user.currency || reg.currency;
  const networkTabTitle =
    role === 'master'
      ? 'Red Global'
      : user.id === 'pablo' || (role === 'director_line' && currency === 'EUR')
        ? 'Red Mendoza'
        : 'Mi Red';

  return {
    userId: user.id,
    loginHandle: user.login_handle || user.id,
    publicSlug: user.public_slug || user.id,
    displayName: user.display_name,
    role,
    danRank: Number(user.dan_rank || 1),
    superiorId: user.superior_id || null,
    formalAddress: user.formal_address || 'vos',
    locale: user.locale || reg.locale,
    currency,
    currencySymbol: user.currency_symbol || reg.currencySymbol,
    studentIdPrefix: user.student_id_prefix || 'AR01-',
    timezone: user.timezone || reg.timezone,
    phone: user.phone || '',
    localidad: user.localidad || '',
    ...(inviteCode ? { inviteCode } : {}),
    ...(isBillingAdmin(user) ? { billingInstructions: user.billing_instructions || '' } : {}),
    catalogTier: resolveEffectiveCatalogTier(user),
    catalogTierOverride: user.catalog_tier !== null && user.catalog_tier !== undefined ? Number(user.catalog_tier) : null,
    catalogShowPrices: Number(user.catalog_show_prices ?? 1) === 1,
    subscription,
    sedes: sedes.length ? sedes : ['Sede Principal'],
    accounts: accounts.length ? accounts : reg.defaultAccounts,
    paymentMethods: reg.paymentMethods,
    features: {
      asistencia: true,
      caja: true,
      alumnos: true,
      ia: true,
      volanteo: true,
      examen: true,
      stock: true,
      catalogAr: currency === 'ARS' || role === 'master',
      enlaces: true,
      reportes: true,
      asdCompliance: false,
      dynamicGroups: true,
      canChangePin: true,
      canChangeHandle: true,
      showSubscription: !subscription.billingExempt,
      canManageBilling: isBillingAdmin(user),
      mendozaRed: role === 'director_line' || role === 'master',
      redGlobal: role === 'master',
      canManageInstructors: role === 'director_line' || role === 'master',
      instructorInviteLink: role === 'director_line' || role === 'master',
      studentPublicLinks: user.id !== 'pablo',
      bulkImportStudents: true,
      catalogLocalEur: currency === 'EUR' && role !== 'master',
      feedbackInbox: true,
      canManageFeedback: user.id === 'pablo',
      canManageMasterReceipts: role === 'master',
      canEditDojangProfile: true,
      internacional: intAccess.allowed,
      internacionalFullArg: intAccess.canSeePabloArg
    },
    networkView: {
      tabTitle: networkTabTitle,
      mode: role === 'master' ? 'global_chs' : 'mendoza_line'
    }
  };
}

export async function handleLogin(db, payload, env = null) {
  const userId = String(payload?.userId || '').trim().toLowerCase();
  const pin = String(payload?.pin || '').trim();
  if (!userId) {
    return {
      ok: false,
      errorCode: 'VALIDATION_ERROR',
      error: 'Ingresá tu Usuario / ID (ej. pablo o tu_usuario).'
    };
  }
  if (!pin) {
    return { ok: false, errorCode: 'INVALID_PIN', error: 'Ingresá tu PIN de acceso.' };
  }

  const rl = await checkRateLimit(db, `login:${userId}`, PIN_RATE_MAX, PIN_RATE_WINDOW_MS);
  if (!rl.allowed) {
    return {
      ok: false,
      errorCode: 'RATE_LIMITED',
      error: 'Demasiados intentos de PIN. Esperá 5 minutos antes de reintentar.'
    };
  }

  const user = await db
    .prepare('SELECT * FROM users WHERE (login_handle = ? OR id = ?) LIMIT 1')
    .bind(userId, userId)
    .first();
  if (!user || user.status !== 'Activo') {
    return { ok: false, errorCode: 'INVALID_PIN', error: 'Usuario o PIN inválido.' };
  }

  const pinCheck = await verifyPin(pin, user.pin_salt, user.pin_hash);
  if (!pinCheck.valid) {
    return { ok: false, errorCode: 'INVALID_PIN', error: 'PIN incorrecto.' };
  }
  if (pinCheck.needsUpgrade) {
    try {
      const upgraded = await hashPinWithSalt(pin);
      await db
        .prepare("UPDATE users SET pin_salt = ?, pin_hash = ?, updated_at = datetime('now') WHERE id = ?")
        .bind(upgraded.salt, upgraded.hash, user.id)
        .run();
      user.pin_salt = upgraded.salt;
      user.pin_hash = upgraded.hash;
    } catch (_) {}
  }

  const rawToken = randomHex(24);
  const tokenHash = await sha256Hex(rawToken);
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000).toISOString();

  await db.prepare('DELETE FROM sessions WHERE expires_at <= ?').bind(new Date().toISOString()).run();
  await db
    .prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)')
    .bind(tokenHash, user.id, expiresAt)
    .run();

  const profile = await buildUserProfile(db, user, env);
  return {
    ok: true,
    data: {
      token: rawToken,
      expiresAt,
      profile
    }
  };
}

export async function requireSession(db, token) {
  const clean = String(token || '').trim();
  if (!clean) {
    return { ok: false, errorCode: 'AUTH_EXPIRED', error: 'Sesión requerida o expirada.' };
  }
  const tokenHash = await sha256Hex(clean);
  const row = await db
    .prepare(
      'SELECT s.expires_at, u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?'
    )
    .bind(tokenHash)
    .first();

  if (!row || row.status !== 'Activo' || new Date(row.expires_at).getTime() <= Date.now()) {
    if (row) {
      await db.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(tokenHash).run();
    }
    return { ok: false, errorCode: 'AUTH_EXPIRED', error: 'Sesión expirada. Ingresá nuevamente.' };
  }

  if (new Date(row.expires_at).getTime() - Date.now() < SESSION_RENEW_THRESHOLD_MS) {
    try {
      const renewed = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000).toISOString();
      await db.prepare('UPDATE sessions SET expires_at = ? WHERE token_hash = ?').bind(renewed, tokenHash).run();
      row.expires_at = renewed;
    } catch (_) {}
  }

  return { ok: true, user: row, tokenHash, expiresAt: row.expires_at };
}

export async function handleLogout(db, tokenHash) {
  await db.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(tokenHash).run();
  return { ok: true, data: { loggedOut: true } };
}

export async function handleChangePin(db, user, payload) {
  const currentPin = String(payload?.currentPin || '').trim();
  const newPin = String(payload?.newPin || '').trim();
  if (!currentPin) {
    return {
      ok: false,
      errorCode: 'INVALID_PIN',
      error: 'Ingresá tu PIN actual para confirmar el cambio.'
    };
  }
  if (!/^\d{4,6}$/.test(newPin)) {
    return {
      ok: false,
      errorCode: 'VALIDATION_ERROR',
      error: 'El nuevo PIN debe tener entre 4 y 6 dígitos numéricos.'
    };
  }
  const rl = await checkRateLimit(db, `pin_change:${user.id}`, PIN_RATE_MAX, PIN_RATE_WINDOW_MS);
  if (!rl.allowed) {
    return {
      ok: false,
      errorCode: 'RATE_LIMITED',
      error: 'Demasiados intentos de PIN. Esperá 5 minutos antes de reintentar.'
    };
  }
  const pinCheck = await verifyPin(currentPin, user.pin_salt, user.pin_hash);
  if (!pinCheck.valid) {
    return {
      ok: false,
      errorCode: 'INVALID_PIN',
      error: 'El PIN actual no coincide.'
    };
  }
  const { salt, hash } = await hashPinWithSalt(newPin);
  await db
    .prepare("UPDATE users SET pin_salt = ?, pin_hash = ?, updated_at = datetime('now') WHERE id = ?")
    .bind(salt, hash, user.id)
    .run();
  return {
    ok: true,
    data: {
      changed: true,
      message:
        user.formal_address === 'usted'
          ? 'Su PIN fue actualizado correctamente.'
          : 'PIN actualizado correctamente.'
    }
  };
}

export async function handleChangeHandle(db, user, payload, env = null) {
  const currentPin = String(payload?.currentPin || '').trim();
  if (!currentPin) {
    return { ok: false, errorCode: 'INVALID_PIN', error: 'Ingresá tu PIN actual para confirmar el cambio.' };
  }

  const rl = await checkRateLimit(db, `pin_handle:${user.id}`, PIN_RATE_MAX, PIN_RATE_WINDOW_MS);
  if (!rl.allowed) {
    return {
      ok: false,
      errorCode: 'RATE_LIMITED',
      error: 'Demasiados intentos de PIN. Esperá 5 minutos antes de reintentar.'
    };
  }

  const pinCheck = await verifyPin(currentPin, user.pin_salt, user.pin_hash);
  if (!pinCheck.valid) {
    return { ok: false, errorCode: 'INVALID_PIN', error: 'El PIN actual no coincide.' };
  }
  if (pinCheck.needsUpgrade) {
    try {
      const upgraded = await hashPinWithSalt(currentPin);
      await db
        .prepare("UPDATE users SET pin_salt = ?, pin_hash = ?, updated_at = datetime('now') WHERE id = ?")
        .bind(upgraded.salt, upgraded.hash, user.id)
        .run();
      user.pin_salt = upgraded.salt;
      user.pin_hash = upgraded.hash;
    } catch (_) {}
  }

  const currentLogin = user.login_handle || user.id;
  const currentSlug = user.public_slug || user.id;
  const rawNewLogin = payload?.newLoginHandle !== undefined ? String(payload.newLoginHandle) : currentLogin;
  const rawNewSlug = payload?.newPublicSlug !== undefined ? String(payload.newPublicSlug) : currentSlug;

  const nextLogin = normalizeHandle(rawNewLogin);
  const nextSlug = normalizeHandle(rawNewSlug);
  if (!nextLogin || !nextSlug) {
    return {
      ok: false,
      errorCode: 'VALIDATION_ERROR',
      error: 'Usá entre 3 y 30 caracteres (solo letras minúsculas, números, guión o guión bajo) sin palabras reservadas.'
    };
  }

  const loginTaken = await db
    .prepare('SELECT id FROM users WHERE id != ? AND (id = ? OR login_handle = ?) LIMIT 1')
    .bind(user.id, nextLogin, nextLogin)
    .first();
  if (loginTaken) {
    return {
      ok: false,
      errorCode: 'CONFLICT',
      error: `El usuario "${nextLogin}" ya está en uso por otra cuenta.`
    };
  }

  const slugTakenUser = await db
    .prepare('SELECT id FROM users WHERE id != ? AND (id = ? OR public_slug = ?) LIMIT 1')
    .bind(user.id, nextSlug, nextSlug)
    .first();
  const slugTakenRedirect = await db
    .prepare('SELECT tenant_id FROM slug_redirects WHERE old_slug = ? AND tenant_id != ? LIMIT 1')
    .bind(nextSlug, user.id)
    .first();
  if (slugTakenUser || slugTakenRedirect) {
    return {
      ok: false,
      errorCode: 'CONFLICT',
      error: `El enlace "${nextSlug}" ya está ocupado. Elegí otro nombre.`
    };
  }

  if (nextSlug !== currentSlug) {
    await db
      .prepare("INSERT OR REPLACE INTO slug_redirects (old_slug, tenant_id, created_at) VALUES (?, ?, datetime('now'))")
      .bind(currentSlug, user.id)
      .run();
    await db
      .prepare('DELETE FROM slug_redirects WHERE old_slug = ? AND tenant_id = ?')
      .bind(nextSlug, user.id)
      .run();
  }

  await db
    .prepare("UPDATE users SET login_handle = ?, public_slug = ?, updated_at = datetime('now') WHERE id = ?")
    .bind(nextLogin, nextSlug, user.id)
    .run();

  const updatedUser = await db.prepare('SELECT * FROM users WHERE id = ?').bind(user.id).first();
  const profile = await buildUserProfile(db, updatedUser, env);

  return {
    ok: true,
    data: {
      profile,
      previousSlug: currentSlug,
      loginHandle: nextLogin,
      publicSlug: nextSlug,
      message:
        user.formal_address === 'usted'
          ? 'Su usuario y enlace fueron actualizados. Sus enlaces anteriores siguen funcionando mediante redirección automática.'
          : 'Usuario y enlace actualizados. Los enlaces anteriores redirigen solos sin romperse.'
    }
  };
}
