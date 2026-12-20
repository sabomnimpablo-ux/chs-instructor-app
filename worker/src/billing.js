// Red CHS — Suscripción App CHS (11,17 €/mes) con Stripe Checkout + Portal + Webhooks.
// Sin dependencias externas: fetch + Web Crypto (HMAC-SHA256) nativos del runtime Workers.
import { buildUserProfile, computeSubscriptionState, timingSafeEqualHex } from './auth.js';

export const SUBSCRIPTION_PRICE_CENTS = 1117;
export const SUBSCRIPTION_PRICE_LABEL = '11,17 €/mes';
export const SUBSCRIPTION_TRIAL_DAYS = 30;
export const EXPRESS_TRIAL_DAYS = 7;
export const MAX_STRIPE_TRIAL_DAYS = SUBSCRIPTION_TRIAL_DAYS + EXPRESS_TRIAL_DAYS;
export const PLAN_CODE_DEFAULT = 'red_chs_1117';
const SIGNATURE_TOLERANCE_SEC = 300;
const STRIPE_API = 'https://api.stripe.com/v1';
const DEFAULT_PWA_ORIGIN = 'https://chs-instructor.pages.dev';

export function isStripeConfigured(env) {
  return Boolean(String(env?.STRIPE_SECRET_KEY || '').trim() && String(env?.STRIPE_PRICE_ID || '').trim());
}

// Stripe Tax se activa solo con la variable STRIPE_AUTOMATIC_TAX = "true" (requiere registro fiscal en el Dashboard).
export function isAutomaticTaxEnabled(env) {
  return String(env?.STRIPE_AUTOMATIC_TAX || '').trim().toLowerCase() === 'true';
}

// ---------------------------------------------------------------------------
// Firma de webhooks (cabecera Stripe-Signature: t=...,v1=...)
// ---------------------------------------------------------------------------
async function hmacSha256Hex(secret, message) {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(String(secret)),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message));
  return Array.from(new Uint8Array(sig), (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function verifyStripeSignature(rawBody, sigHeader, secret, nowSec = Math.floor(Date.now() / 1000)) {
  if (!secret || !sigHeader) return { ok: false, reason: 'missing' };
  let timestamp = '';
  const v1 = [];
  for (const part of String(sigHeader).split(',')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k === 't') timestamp = v;
    if (k === 'v1' && v) v1.push(v);
  }
  const ts = Number(timestamp);
  if (!timestamp || !Number.isFinite(ts) || !v1.length) return { ok: false, reason: 'malformed' };
  if (Math.abs(nowSec - ts) > SIGNATURE_TOLERANCE_SEC) return { ok: false, reason: 'expired' };
  const expected = await hmacSha256Hex(secret, `${timestamp}.${rawBody}`);
  const match = v1.some((sig) => timingSafeEqualHex(sig.toLowerCase(), expected));
  return match ? { ok: true } : { ok: false, reason: 'mismatch' };
}

// ---------------------------------------------------------------------------
// Cliente Stripe mínimo (application/x-www-form-urlencoded)
// ---------------------------------------------------------------------------
function encodeForm(obj, prefix = '', out = []) {
  for (const [k, v] of Object.entries(obj || {})) {
    if (v === undefined || v === null) continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (Array.isArray(v)) {
      v.forEach((item, i) => {
        if (item !== null && typeof item === 'object') encodeForm(item, `${key}[${i}]`, out);
        else out.push(`${encodeURIComponent(`${key}[]`)}=${encodeURIComponent(String(item))}`);
      });
    } else if (typeof v === 'object') {
      encodeForm(v, key, out);
    } else {
      out.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(v))}`);
    }
  }
  return out;
}

async function stripeRequest(env, method, path, params = null, idempotencyKey = '') {
  const headers = {
    Authorization: `Bearer ${String(env.STRIPE_SECRET_KEY).trim()}`
  };
  let url = `${STRIPE_API}${path}`;
  let body;
  if (params && method === 'GET') {
    const qs = encodeForm(params).join('&');
    if (qs) url += (url.includes('?') ? '&' : '?') + qs;
  } else if (params) {
    headers['Content-Type'] = 'application/x-www-form-urlencoded';
    body = encodeForm(params).join('&');
  }
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
  const res = await fetch(url, { method, headers, body });
  let json = {};
  try {
    json = await res.json();
  } catch (_) {}
  if (!res.ok) {
    const msg = json?.error?.message || `Stripe HTTP ${res.status}`;
    const err = new Error(msg);
    err.stripeStatus = res.status;
    throw err;
  }
  return json;
}

// ---------------------------------------------------------------------------
// Utilidades de fechas / estado
// ---------------------------------------------------------------------------
function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

function unixToIsoDate(sec) {
  const n = Number(sec || 0);
  if (!n) return '';
  return new Date(n * 1000).toISOString().slice(0, 10);
}

function daysBetween(fromIso, toIso) {
  return Math.floor((Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`)) / 86400000);
}

// Compatibilidad con versiones de API donde current_period_* vive en los items de la suscripción.
function subPeriod(sub, field) {
  return Number(sub?.[field] || sub?.items?.data?.[0]?.[field] || 0);
}

function idOf(ref) {
  if (!ref) return '';
  return typeof ref === 'string' ? ref : String(ref.id || '');
}

/**
 * Días de prueba Stripe para un usuario: 30 días + días restantes de la prueba express (tope 37).
 * Devuelve 0 si ya utilizó el mes gratis (trial_used = 1).
 */
export function computeStripeTrialDays(user, today = todayIso()) {
  if (Number(user?.trial_used || 0) === 1) return 0;
  let remaining = 0;
  const raw = String(user?.subscription_status || '').toLowerCase();
  const paidUntil = String(user?.paid_until || '');
  if (raw === 'trial' && /^\d{4}-\d{2}-\d{2}$/.test(paidUntil)) {
    remaining = Math.max(0, daysBetween(today, paidUntil));
  }
  return Math.min(MAX_STRIPE_TRIAL_DAYS, SUBSCRIPTION_TRIAL_DAYS + Math.min(EXPRESS_TRIAL_DAYS, remaining));
}

/**
 * Traduce el estado de una suscripción Stripe a las columnas de users.
 */
export function mapStripeSubscriptionToUserFields(sub, current = {}) {
  const status = String(sub?.status || '').toLowerCase();
  const fields = {
    stripe_subscription_id: idOf(sub),
    stripe_customer_id: idOf(sub?.customer) || current.stripe_customer_id || null,
    stripe_status: status,
    stripe_cancel_at_period_end: sub?.cancel_at_period_end ? 1 : 0
  };
  if (status === 'trialing') {
    fields.subscription_status = 'active';
    fields.paid_until = unixToIsoDate(sub.trial_end) || unixToIsoDate(subPeriod(sub, 'current_period_end'));
    fields.trial_used = 1;
    fields.billing_exempt = 0;
    fields.plan_code = PLAN_CODE_DEFAULT;
  } else if (status === 'active') {
    fields.subscription_status = 'active';
    fields.paid_until = unixToIsoDate(subPeriod(sub, 'current_period_end'));
    fields.trial_used = 1;
    fields.billing_exempt = 0;
    fields.plan_code = PLAN_CODE_DEFAULT;
  } else if (status === 'past_due' || status === 'unpaid') {
    // El período impago empieza en current_period_start: desde allí corren los 7 días de gracia.
    fields.subscription_status = 'past_due';
    fields.paid_until = unixToIsoDate(subPeriod(sub, 'current_period_start')) || current.paid_until || todayIso();
    fields.trial_used = 1;
  } else if (status === 'canceled' || status === 'incomplete_expired') {
    // Conserva paid_until: al vencer aplica la gracia de 7 días y luego solo lectura (sin pérdida de datos).
    if (String(current.subscription_status || '') === 'trial') fields.subscription_status = 'trial';
    else fields.subscription_status = 'active';
    if (status === 'canceled') fields.trial_used = 1;
  }
  return fields;
}

async function applyUserFields(db, userId, fields) {
  const allowed = [
    'stripe_subscription_id',
    'stripe_customer_id',
    'stripe_status',
    'stripe_cancel_at_period_end',
    'subscription_status',
    'paid_until',
    'trial_used',
    'billing_exempt',
    'plan_code'
  ];
  const keys = Object.keys(fields).filter((k) => allowed.includes(k) && fields[k] !== undefined);
  if (!keys.length) return;
  const setSql = keys.map((k) => `${k} = ?`).join(', ');
  await db
    .prepare(`UPDATE users SET ${setSql}, updated_at = datetime('now') WHERE id = ?`)
    .bind(...keys.map((k) => fields[k]), userId)
    .run();
}

async function findUserForStripeObject(db, obj) {
  const metaUser = String(obj?.metadata?.user_id || obj?.client_reference_id || '').trim().toLowerCase();
  if (metaUser) {
    const u = await db.prepare('SELECT * FROM users WHERE id = ?').bind(metaUser).first();
    if (u) return u;
  }
  const subId = obj?.object === 'subscription' ? idOf(obj) : '';
  if (subId) {
    const u = await db.prepare('SELECT * FROM users WHERE stripe_subscription_id = ? LIMIT 1').bind(subId).first();
    if (u) return u;
  }
  const custId = idOf(obj?.customer);
  if (custId) {
    const u = await db.prepare('SELECT * FROM users WHERE stripe_customer_id = ? LIMIT 1').bind(custId).first();
    if (u) return u;
  }
  return null;
}

async function applySubscriptionObject(db, sub, userOpt = null) {
  const user = userOpt || (await findUserForStripeObject(db, sub));
  if (!user) return null;
  if (Number(user.billing_exempt || 0) === 1 && (user.role === 'master' || user.id === 'pablo')) {
    // Autoridades exentas: solo se registran los identificadores Stripe, nunca se altera el estado exento.
    await applyUserFields(db, user.id, {
      stripe_subscription_id: idOf(sub),
      stripe_customer_id: idOf(sub?.customer) || user.stripe_customer_id || null,
      stripe_status: String(sub?.status || '')
    });
    return user.id;
  }
  const fields = mapStripeSubscriptionToUserFields(sub, user);
  await applyUserFields(db, user.id, fields);
  return user.id;
}

// ---------------------------------------------------------------------------
// URLs de retorno permitidas (evita open-redirects)
// ---------------------------------------------------------------------------
export function resolveReturnBase(env, rawReturnUrl) {
  const allowedOrigins = new Set([DEFAULT_PWA_ORIGIN]);
  if (env?.PWA_ORIGIN) {
    try {
      allowedOrigins.add(new URL(String(env.PWA_ORIGIN)).origin);
    } catch (_) {}
  }
  try {
    const u = new URL(String(rawReturnUrl || ''));
    const isLocal = (u.hostname === 'localhost' || u.hostname === '127.0.0.1') && (u.protocol === 'http:' || u.protocol === 'https:');
    const isPagesPreview = u.protocol === 'https:' && /^[a-z0-9-]+\.chs-instructor\.pages\.dev$/i.test(u.hostname);
    if (allowedOrigins.has(u.origin) || isLocal || isPagesPreview) {
      return `${u.origin}${u.pathname}`;
    }
  } catch (_) {}
  return `${DEFAULT_PWA_ORIGIN}/`;
}

function withQuery(base, query) {
  return `${base}${base.includes('?') ? '&' : '?'}${query}`;
}

// ---------------------------------------------------------------------------
// Acciones PWA
// ---------------------------------------------------------------------------
function notConfigured(user) {
  const usted = user?.formal_address === 'usted';
  return {
    ok: false,
    errorCode: 'STRIPE_NOT_CONFIGURED',
    error: usted
      ? 'El pago con tarjeta todavía no está habilitado. Puede regularizar por transferencia desde las opciones de pago manual.'
      : 'El pago con tarjeta todavía no está habilitado. Podés regularizar por transferencia desde las opciones de pago manual.'
  };
}

export async function ensureStripeCustomer(db, env, user) {
  const current = String(user?.stripe_customer_id || '').trim();
  if (current) return current;
  const customer = await stripeRequest(
    env,
    'POST',
    '/customers',
    {
      name: String(user.display_name || user.id).slice(0, 120),
      ...(user.email ? { email: String(user.email).slice(0, 200) } : {}),
      metadata: { user_id: user.id, app: 'chs-instructor' }
    },
    `chs-customer-${user.id}`
  );
  await db
    .prepare('UPDATE users SET stripe_customer_id = ?, updated_at = datetime(\'now\') WHERE id = ?')
    .bind(customer.id, user.id)
    .run();
  user.stripe_customer_id = customer.id;
  return customer.id;
}

export async function createCheckoutSessionForUser(db, env, user, payload = {}) {
  if (!isStripeConfigured(env)) return notConfigured(user);
  const fresh = (await db.prepare('SELECT * FROM users WHERE id = ?').bind(user.id).first()) || user;
  const state = computeSubscriptionState(fresh);
  if (state.billingExempt) {
    return { ok: false, errorCode: 'VALIDATION_ERROR', error: 'Esta cuenta está exenta de cobro (Cortesía).' };
  }
  const liveStripe = ['trialing', 'active', 'past_due', 'unpaid'].includes(String(fresh.stripe_status || '').toLowerCase());
  if (liveStripe && fresh.stripe_subscription_id) {
    return {
      ok: false,
      errorCode: 'ALREADY_SUBSCRIBED',
      error: 'Ya hay una suscripción con tarjeta activa. Usá "Gestionar tarjeta" para cambiar el medio de pago o cancelar.'
    };
  }

  const customerId = await ensureStripeCustomer(db, env, fresh);
  const trialDays = computeStripeTrialDays(fresh);
  const base = resolveReturnBase(env, payload?.returnUrl);
  const params = {
    mode: 'subscription',
    customer: customerId,
    client_reference_id: fresh.id,
    line_items: [{ price: String(env.STRIPE_PRICE_ID).trim(), quantity: 1 }],
    payment_method_collection: 'always',
    allow_promotion_codes: 'true',
    locale: 'auto',
    billing_address_collection: 'required',
    customer_update: { address: 'auto', name: 'auto' },
    tax_id_collection: { enabled: 'true' },
    ...(isAutomaticTaxEnabled(env) ? { automatic_tax: { enabled: 'true' } } : {}),
    success_url: withQuery(base, 'billing=success&session_id={CHECKOUT_SESSION_ID}'),
    cancel_url: withQuery(base, 'billing=cancel'),
    metadata: { user_id: fresh.id, plan_code: PLAN_CODE_DEFAULT },
    subscription_data: {
      billing_mode: { type: 'flexible' },
      metadata: { user_id: fresh.id, plan_code: PLAN_CODE_DEFAULT },
      ...(trialDays > 0 ? { trial_period_days: trialDays } : {})
    }
  };
  const session = await stripeRequest(env, 'POST', '/checkout/sessions', params);
  return { ok: true, data: { url: session.url, sessionId: session.id, trialDays } };
}

export async function createPortalSessionForUser(db, env, user, payload = {}) {
  if (!isStripeConfigured(env)) return notConfigured(user);
  const fresh = (await db.prepare('SELECT * FROM users WHERE id = ?').bind(user.id).first()) || user;
  if (!fresh.stripe_customer_id) {
    return { ok: false, errorCode: 'VALIDATION_ERROR', error: 'Todavía no hay una tarjeta registrada para esta cuenta.' };
  }
  const base = resolveReturnBase(env, payload?.returnUrl);
  const portal = await stripeRequest(env, 'POST', '/billing_portal/sessions', {
    customer: fresh.stripe_customer_id,
    return_url: withQuery(base, 'billing=portal_return')
  });
  return { ok: true, data: { url: portal.url } };
}

export async function syncCheckoutSessionStatus(db, env, user, payload = {}) {
  const sessionId = String(payload?.sessionId || '').trim();
  if (sessionId && isStripeConfigured(env)) {
    if (!/^cs_[A-Za-z0-9_]+$/.test(sessionId)) {
      return { ok: false, errorCode: 'VALIDATION_ERROR', error: 'Sesión de pago inválida.' };
    }
    const session = await stripeRequest(env, 'GET', `/checkout/sessions/${encodeURIComponent(sessionId)}`, { expand: ['subscription'] });
    const owner = String(session?.client_reference_id || session?.metadata?.user_id || '').toLowerCase();
    if (owner !== user.id) {
      return { ok: false, errorCode: 'FORBIDDEN', error: 'La sesión de pago no corresponde a esta cuenta.' };
    }
    if (session.customer) {
      await applyUserFields(db, user.id, { stripe_customer_id: idOf(session.customer) });
    }
    if (session.subscription && typeof session.subscription === 'object') {
      await applySubscriptionObject(db, session.subscription, { ...user, stripe_customer_id: idOf(session.customer) });
    }
  } else if (isStripeConfigured(env)) {
    const fresh = await db.prepare('SELECT * FROM users WHERE id = ?').bind(user.id).first();
    if (fresh?.stripe_subscription_id) {
      const sub = await stripeRequest(env, 'GET', `/subscriptions/${encodeURIComponent(fresh.stripe_subscription_id)}`);
      await applySubscriptionObject(db, sub, fresh);
    }
  }
  const updated = (await db.prepare('SELECT * FROM users WHERE id = ?').bind(user.id).first()) || user;
  const profile = await buildUserProfile(db, updated, env);
  return { ok: true, data: { profile, subscription: profile.subscription } };
}

// ---------------------------------------------------------------------------
// Webhook Stripe (POST /webhooks/stripe)
// ---------------------------------------------------------------------------
function webhookJson(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' }
  });
}

function invoiceSubscriptionId(inv) {
  return idOf(inv?.subscription) || idOf(inv?.parent?.subscription_details?.subscription) || '';
}

async function recordStripePayment(db, invoice) {
  const amount = Number(invoice?.amount_paid || 0);
  if (amount <= 0) return;
  const user = await findUserForStripeObject(db, {
    customer: invoice.customer,
    metadata: invoice?.parent?.subscription_details?.metadata || invoice?.subscription_details?.metadata || {}
  });
  if (!user) return;
  const periodEnd = unixToIsoDate(invoice?.lines?.data?.[0]?.period?.end || invoice?.period_end);
  await db
    .prepare(
      `INSERT OR IGNORE INTO subscription_payments (tenant_id, source, amount_cents, currency, period_end, external_ref, note, created_by)
       VALUES (?, 'stripe', ?, ?, ?, ?, ?, 'stripe')`
    )
    .bind(user.id, amount, String(invoice.currency || 'eur').toUpperCase(), periodEnd, String(invoice.id), 'Cobro automático Stripe')
    .run();
}

async function refreshSubscriptionById(db, env, subId) {
  if (!subId || !isStripeConfigured(env)) return;
  const sub = await stripeRequest(env, 'GET', `/subscriptions/${encodeURIComponent(subId)}`);
  await applySubscriptionObject(db, sub);
}

// Devoluciones: registra un movimiento negativo idempotente por cada reembolso Stripe.
async function recordStripeRefunds(db, charge) {
  const user = await findUserForStripeObject(db, { customer: charge?.customer, metadata: charge?.metadata || {} });
  if (!user) return;
  const refunds = Array.isArray(charge?.refunds?.data) ? charge.refunds.data : [];
  const rows = refunds.length
    ? refunds.map((r) => ({ id: String(r.id), amount: Number(r.amount || 0) }))
    : [{ id: `charge:${String(charge?.id || '')}`, amount: Number(charge?.amount_refunded || 0) }];
  for (const row of rows) {
    if (!row.id || row.amount <= 0) continue;
    await db
      .prepare(
        `INSERT OR IGNORE INTO subscription_payments (tenant_id, source, amount_cents, currency, period_end, external_ref, note, created_by)
         VALUES (?, 'stripe', ?, ?, '', ?, ?, 'stripe')`
      )
      .bind(user.id, -row.amount, String(charge.currency || 'eur').toUpperCase(), `refund:${row.id}`, 'Reembolso Stripe')
      .run();
  }
}

export async function handleStripeWebhook(request, env) {
  const secret = String(env?.STRIPE_WEBHOOK_SECRET || '').trim();
  if (!secret) return webhookJson({ ok: false, error: 'Webhook no configurado.' }, 503);
  const rawBody = await request.text();
  const check = await verifyStripeSignature(rawBody, request.headers.get('Stripe-Signature'), secret);
  if (!check.ok) return webhookJson({ ok: false, error: 'Firma inválida.' }, 400);

  let event;
  try {
    event = JSON.parse(rawBody);
  } catch (_) {
    return webhookJson({ ok: false, error: 'JSON inválido.' }, 400);
  }
  const eventId = String(event?.id || '');
  const type = String(event?.type || '');
  if (!eventId) return webhookJson({ ok: false, error: 'Evento sin id.' }, 400);

  const db = env.DB;
  const ins = await db
    .prepare('INSERT OR IGNORE INTO stripe_events (event_id, event_type) VALUES (?, ?)')
    .bind(eventId, type)
    .run();
  if (Number(ins?.meta?.changes || 0) === 0) {
    return webhookJson({ ok: true, duplicate: true });
  }

  try {
    const obj = event?.data?.object || {};
    if (type === 'checkout.session.completed') {
      if (obj.mode === 'subscription') {
        const owner = await findUserForStripeObject(db, obj);
        if (owner && obj.customer) await applyUserFields(db, owner.id, { stripe_customer_id: idOf(obj.customer) });
        const subId = idOf(obj.subscription);
        if (subId) await refreshSubscriptionById(db, env, subId);
      }
    } else if (
      type === 'customer.subscription.created' ||
      type === 'customer.subscription.updated' ||
      type === 'customer.subscription.deleted'
    ) {
      // Stripe puede entregar eventos fuera de orden: se relee la suscripción actual en vez de usar el payload.
      if (isStripeConfigured(env) && obj?.id) await refreshSubscriptionById(db, env, idOf(obj));
      else await applySubscriptionObject(db, obj);
    } else if (type === 'charge.refunded') {
      await recordStripeRefunds(db, obj);
    } else if (type === 'invoice.paid') {
      await recordStripePayment(db, obj);
      await refreshSubscriptionById(db, env, invoiceSubscriptionId(obj));
    } else if (type === 'invoice.payment_failed') {
      await refreshSubscriptionById(db, env, invoiceSubscriptionId(obj));
    }
  } catch (err) {
    // Libera el evento para que Stripe reintente.
    await db.prepare('DELETE FROM stripe_events WHERE event_id = ?').bind(eventId).run();
    console.error(JSON.stringify({ event: 'stripe_webhook_error', type, error: err instanceof Error ? err.message : String(err) }));
    return webhookJson({ ok: false, error: 'Error procesando evento.' }, 500);
  }

  return webhookJson({ ok: true });
}
