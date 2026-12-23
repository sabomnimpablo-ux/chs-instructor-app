import { checkRateLimit, computeSubscriptionState, hashPinWithSalt, normalizeHandle, randomHex, resolveFormalAddress, resolveRegionPreset, timingSafeEqualHex, verifyPin } from './auth.js';
import { createCatalogOrder, getPublicCatalogForTenant } from './catalog.js';
import { EXPRESS_TRIAL_DAYS, PLAN_CODE_DEFAULT, SUBSCRIPTION_PRICE_LABEL, SUBSCRIPTION_TRIAL_DAYS } from './billing.js';
import { readDojangsWithTurnos, syncInstructorDojangsAndGroups } from './handlers.js';
import { getDobokCatalogPrice, parsePaymentPlans } from './paymentPlans.js';
import { refreshTenantRollup, syncExamToNetworkEvents } from './rollup.js';
import {
  BELT_LADDER_ES,
  computeAge,
  formatDateIso,
  getNextBelt,
  isMinorBoolean,
  isWhiteBelt,
  normalizeBeltGup
} from './studentRules.js';

const CREST_URL = 'https://chs-instructor.pages.dev/assets/CHS_web_optimized.png';
const PWA_PUBLIC_URL = 'https://chs-instructor.pages.dev/';

const GUP_GRADES = BELT_LADDER_ES;

function todayIsoForTz(timezone = 'America/Argentina/Mendoza') {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).formatToParts(new Date());
    const m = Object.fromEntries(parts.map((p) => [p.type, p.value]));
    return `${m.year}-${m.month}-${m.day}`;
  } catch (_) {
    return new Date().toISOString().slice(0, 10);
  }
}

function escHtml(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function cleanText(v) {
  let s = String(v ?? '').trim();
  if (/^[=+\-@]/.test(s)) s = "'" + s;
  return s;
}

function fmtArs(n) {
  const num = Math.round(Number(n || 0));
  return `$ ${num.toLocaleString('es-AR')} ARS`;
}

function fmtMoneyForUser(n, user) {
  if (user?.currency === 'EUR') {
    const num = Number(n || 0);
    return `${num.toLocaleString('es-AR', { minimumFractionDigits: 0, maximumFractionDigits: 2 })} €`;
  }
  return fmtArs(n);
}

function normalizePageKey(rawPage) {
  const p = String(rawPage || '')
    .trim()
    .toLowerCase();
  if (!p || p === 'portal' || p === 'dojang') return 'portal';
  if (p === 'birthday' || p === 'cumpleanos') return 'cumple';
  if (p === 'iscrizione_form') return 'inscripcion';
  if (p === 'prova_form') return 'prueba';
  if (p === 'esame') return 'examen';
  if (p === 'esame_form') return 'examen_form';
  if (p === 'torneo') return 'torneo_form';
  if (p === 'abbonamenti') return 'cuotas';
  if (p === 'catalogo' || p === 'material' || p === 'materiale' || p === 'pedidos' || p === 'indumentaria') return 'catalogo';
  if (p === 'instructor' || p === 'instructores' || p === 'alta_instructor') return 'alta_instructor';
  return p;
}

function normPortalName(str) {
  return String(str || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function portalLevenshtein(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  if (Math.abs(a.length - b.length) > 3) return 99;
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const curr = [i];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= b.length; j++) prev[j] = curr[j];
  }
  return prev[b.length];
}

function isStudentNameMatch(typedName, candidateName) {
  const q = normPortalName(typedName);
  const c = normPortalName(candidateName);
  if (!q || !c || q.length < 3) return false;
  if (q === c) return true;

  const qTokens = q.split(' ').filter((t) => t.length >= 2);
  const cTokens = c.split(' ').filter((t) => t.length >= 2);
  if (!qTokens.length || !cTokens.length) return false;

  if ([...qTokens].reverse().join(' ') === c || [...qTokens].sort().join(' ') === [...cTokens].sort().join(' ')) {
    return true;
  }
  if (q.length >= 5 && c.length >= 5 && portalLevenshtein(q, c) <= 1) {
    return true;
  }
  if (qTokens.length >= 2) {
    const allIn = qTokens.every((qt) =>
      cTokens.some((ct) => ct === qt || (qt.length >= 4 && ct.length >= 4 && portalLevenshtein(qt, ct) <= 1))
    );
    if (allIn) return true;
  }
  if (qTokens.length === 1 && cTokens.length === 1 && portalLevenshtein(qTokens[0], cTokens[0]) <= 1) {
    return true;
  }
  return false;
}

async function checkPublicRateLimit(db, tenantId, ip) {
  const bucket = `pub:${tenantId}:${ip || 'anon'}`;
  const now = new Date();
  const row = await db.prepare('SELECT count, reset_at FROM rate_limits WHERE bucket_key = ?').bind(bucket).first();
  if (row && new Date(row.reset_at).getTime() > now.getTime()) {
    if (Number(row.count) >= 30) return false;
    await db.prepare('UPDATE rate_limits SET count = count + 1 WHERE bucket_key = ?').bind(bucket).run();
    return true;
  }
  const resetAt = new Date(now.getTime() + 60 * 60 * 1000).toISOString();
  await db
    .prepare(
      'INSERT INTO rate_limits (bucket_key, count, reset_at) VALUES (?, 1, ?) ON CONFLICT(bucket_key) DO UPDATE SET count = 1, reset_at = excluded.reset_at'
    )
    .bind(bucket, resetAt)
    .run();
  return true;
}

async function resolveActiveTenant(db, rawSlug) {
  const cleanSlug = String(rawSlug || '')
    .trim()
    .toLowerCase();
  if (!cleanSlug) return null;

  const direct = await db
    .prepare("SELECT * FROM users WHERE (public_slug = ? OR id = ?) AND status = 'Activo' LIMIT 1")
    .bind(cleanSlug, cleanSlug)
    .first();
  if (direct) {
    const canonical = direct.public_slug || direct.id;
    return { user: direct, canonical, redirected: cleanSlug !== canonical };
  }

  try {
    const redir = await db
      .prepare("SELECT u.* FROM slug_redirects sr JOIN users u ON u.id = sr.tenant_id WHERE sr.old_slug = ? AND u.status = 'Activo' LIMIT 1")
      .bind(cleanSlug)
      .first();
    if (redir) {
      const canonical = redir.public_slug || redir.id;
      return { user: redir, canonical, redirected: true };
    }
  } catch (_) {}

  return null;
}

async function getTenantGroups(db, tenantId) {
  return (
    (
      await db
        .prepare('SELECT id, label, sede, schedule_time FROM groups_turnos WHERE tenant_id = ? AND active = 1 ORDER BY sede ASC, label ASC')
        .bind(tenantId)
        .all()
    )?.results || []
  );
}

const PUBLIC_SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Cache-Control': 'no-store'
};

const PUBLIC_HTML_CSP =
  "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' https: data:; connect-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'";

const PUBLIC_FORM_RATE_LIMITS = {
  inscripcion: { max: 8, windowMs: 15 * 60 * 1000 },
  prueba: { max: 8, windowMs: 15 * 60 * 1000 },
  examen_form: { max: 8, windowMs: 15 * 60 * 1000 },
  torneo_form: { max: 8, windowMs: 15 * 60 * 1000 },
  catalogo: { max: 10, windowMs: 15 * 60 * 1000 },
  alta_instructor: { max: 8, windowMs: 15 * 60 * 1000 },
  portal_verify: { max: 15, windowMs: 5 * 60 * 1000 }
};

function htmlResponse(html, status = 200) {
  return new Response(html, {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      ...PUBLIC_SECURITY_HEADERS,
      'Content-Security-Policy': PUBLIC_HTML_CSP
    }
  });
}

function jsonResponse(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...PUBLIC_SECURITY_HEADERS,
      ...extraHeaders
    }
  });
}

function renderShell({ title, subtitle, badge, instructorName, usted, bodyHtml, scriptJs = '', kicker = 'CHUL HAK SAN · ITFU ARGENTINA', lang = 'es-AR', wizardSteps = 0, hideHero = false, darkPage = false }) {
  const saludoFooter = 'Dojang Chul Hak San · Taekwon-Do ITFU';
  return `<!DOCTYPE html>
<html lang="${escHtml(lang)}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
  <meta name="referrer" content="no-referrer">
  <title>${escHtml(title)} — CHUL HAK SAN</title>
  <style>
    :root {
      --bg: #F8FAFC;
      --surface: #FFFFFF;
      --surface-2: #F1F5F9;
      --ink: #0F172A;
      --ink-2: #334155;
      --muted: #64748B;
      --navy: #080808;
      --accent: #ED3237;
      --accent-dark: #C8232A;
      --gold: #B45309;
      --gold-soft: #FEF3C7;
      --green: #15803D;
      --green-soft: #DCFCE7;
      --border: #E2E8F0;
      --radius: 16px;
    }
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      background: var(--bg);
      color: var(--ink);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      line-height: 1.45;
      -webkit-font-smoothing: antialiased;
    }
    .topbar {
      background: var(--navy);
      color: #F8FAFC;
      padding: 16px;
      border-bottom: 3px solid var(--accent);
    }
    .topbar-inner {
      max-width: 560px;
      margin: 0 auto;
      display: flex;
      align-items: center;
      gap: 12px;
    }
    .crest {
      width: 46px;
      height: 46px;
      border-radius: 12px;
      object-fit: cover;
      background: #18181B;
      border: 1px solid rgba(255,255,255,0.16);
      flex-shrink: 0;
    }
    .topbar-meta { min-width: 0; flex: 1; }
    .topbar-kicker {
      font-size: 0.72rem;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      color: #CBD5E1;
      font-weight: 700;
    }
    .topbar-title {
      margin: 2px 0 0;
      font-size: 1.08rem;
      font-weight: 800;
      color: #FFFFFF;
    }
    .wrap {
      max-width: 560px;
      margin: 0 auto;
      padding: 16px 14px 40px;
    }
    .card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      padding: 16px;
      margin-bottom: 14px;
      box-shadow: 0 2px 10px rgba(15, 23, 42, 0.04);
    }
    .hero {
      background: #080808;
      color: #F8FAFC;
      border-color: #18181B;
      border-top: 4px solid var(--accent);
    }
    .hero h2 { margin: 4px 0 6px; font-size: 1.25rem; }
    .hero p { margin: 0; color: #CBD5E1; font-size: 0.92rem; }
    .badge {
      display: inline-block;
      padding: 4px 10px;
      border-radius: 999px;
      font-size: 0.74rem;
      font-weight: 700;
      background: var(--surface-2);
      color: var(--ink-2);
    }
    .badge-red { background: #FFF1F2; color: var(--accent-dark); border: 1px solid #FECDD3; }
    .badge-gold { background: var(--gold-soft); color: var(--gold); }
    .badge-green { background: var(--green-soft); color: var(--green); }
    .form-stack { display: flex; flex-direction: column; gap: 12px; }
    .grid-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
    @media (max-width: 460px) { .grid-2 { grid-template-columns: 1fr; } }
    .field { display: flex; flex-direction: column; gap: 5px; }
    .field label { font-size: 0.84rem; font-weight: 700; color: var(--ink-2); }
    .field input, .field select, .field textarea {
      width: 100%;
      min-height: 48px;
      padding: 10px 12px;
      border: 1px solid #CBD5E1;
      border-radius: 12px;
      font-size: 1rem;
      color: var(--ink);
      background: #FFFFFF;
      font-family: inherit;
    }
    .field textarea { min-height: 82px; resize: vertical; }
    .field input:focus, .field select:focus, .field textarea:focus {
      outline: 2px solid var(--accent);
      border-color: var(--accent);
    }
    .minor-box {
      background: #FFFBEB;
      border: 1.5px solid #F59E0B;
      border-radius: 14px;
      padding: 14px;
      display: none;
      flex-direction: column;
      gap: 11px;
    }
    .minor-box.open { display: flex; }
    .minor-title {
      font-size: 0.9rem;
      font-weight: 800;
      color: #92400E;
      margin: 0;
    }
    .check-row {
      display: flex;
      align-items: flex-start;
      gap: 10px;
      padding: 10px 12px;
      border: 1px solid var(--border);
      border-radius: 12px;
      background: var(--surface-2);
      font-size: 0.92rem;
    }
    .check-row input[type="checkbox"] {
      width: 22px;
      height: 22px;
      min-height: 22px;
      margin: 0;
      accent-color: var(--accent);
      flex-shrink: 0;
    }
    .btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-height: 50px;
      padding: 12px 18px;
      border-radius: 12px;
      border: 0;
      font-size: 1rem;
      font-weight: 800;
      cursor: pointer;
      text-decoration: none;
      width: 100%;
    }
    .btn-primary { background: var(--accent); color: #FFFFFF; }
    .btn-primary:hover { background: var(--accent-dark); }
    .btn-dark { background: var(--navy); color: #FFFFFF; }
    .btn-outline { background: #FFFFFF; color: var(--ink); border: 1px solid #CBD5E1; }
    .btn:disabled { opacity: 0.6; cursor: wait; }
    .alert {
      border-radius: 12px;
      padding: 12px 14px;
      font-size: 0.92rem;
      font-weight: 600;
    }
    .alert-err { background: #FEE2E2; color: #991B1B; border: 1px solid #FECACA; }
    .alert-ok { background: var(--green-soft); color: #14532D; border: 1px solid #BBF7D0; }
    .alert-info { background: #F1F5F9; color: var(--ink-2); border: 1px solid var(--border); }
    .kv-list { display: flex; flex-direction: column; gap: 8px; }
    .kv-row {
      display: flex;
      justify-content: space-between;
      gap: 12px;
      padding: 10px 12px;
      background: var(--surface-2);
      border-radius: 10px;
      font-size: 0.92rem;
    }
    .kv-row span { color: var(--muted); }
    .kv-row strong { text-align: right; color: var(--ink); }
    .hint { font-size: 0.84rem; color: var(--muted); }
    .bday-card {
      text-align: center;
      padding: 28px 18px;
      background: linear-gradient(160deg, #080808 0%, #18181B 100%);
      color: #FFFFFF;
      border: 2px solid var(--gold);
      border-top: 4px solid #ED3237;
    }
    .bday-logos {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 12px;
      margin: 12px auto 10px;
      flex-wrap: wrap;
    }
    .bday-logo-slot {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      height: 76px;
      max-width: 140px;
    }
    .bday-logo-slot img {
      max-height: 72px;
      max-width: 132px;
      width: auto;
      height: auto;
      object-fit: contain;
      display: block;
    }
    .bday-logo-pill {
      background: #FFFFFF;
      padding: 6px 12px;
      border-radius: 14px;
      box-shadow: 0 2px 10px rgba(0, 0, 0, 0.35);
    }
    .bday-logo-x {
      font-size: 1.1rem;
      font-weight: 800;
      color: #F59E0B;
      opacity: 0.9;
    }
    .bday-kicker {
      font-size: 0.78rem;
      font-weight: 800;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      color: #FDE68A;
      margin-top: 4px;
    }
    .bday-name { font-size: 1.7rem; font-weight: 900; color: #FDE68A; margin: 10px 0; }
    .bday-dl-btn {
      margin-top: 14px;
      width: 100%;
      background: #ED3237;
      color: #FFFFFF;
    }
    .bday-dl-btn:hover { background: #C81E23; }
    .bday-footer {
      margin-top: 14px;
      font-size: 0.76rem;
      color: #94A3B8;
      letter-spacing: 0.03em;
    }
    .topbar-wiz { padding: 14px 16px; }
    .wiz-pill {
      display: inline-block;
      padding: 4px 10px;
      border-radius: 999px;
      font-size: 0.74rem;
      font-weight: 800;
      background: #18181B;
      color: #FDE68A;
      border: 1px solid #334155;
      flex-shrink: 0;
      white-space: nowrap;
    }
    .wiz-track {
      max-width: 560px;
      margin: 12px auto 0;
      height: 6px;
      background: #27272A;
      border-radius: 999px;
      overflow: hidden;
    }
    .wiz-fill {
      height: 100%;
      background: var(--accent);
      border-radius: 999px;
      transition: width 220ms ease;
    }
    .wiz-step { display: none; flex-direction: column; gap: 12px; }
    .wiz-step.active { display: flex; }
    .wiz-head h2 { margin: 0; font-size: 1.06rem; font-weight: 800; color: var(--ink); }
    .wiz-head p { margin: 3px 0 0; font-size: 0.86rem; color: var(--muted); }
    .chip-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
    .chip-btn {
      min-height: 48px;
      padding: 10px 12px;
      border-radius: 12px;
      border: 1px solid #CBD5E1;
      background: #FFFFFF;
      color: var(--ink-2);
      font-size: 0.86rem;
      font-weight: 700;
      line-height: 1.25;
      text-align: left;
      cursor: pointer;
      font-family: inherit;
      transition: all 140ms ease;
    }
    .chip-btn.active {
      border-color: var(--accent);
      background: #FFF1F2;
      color: #991B1B;
      box-shadow: inset 0 0 0 1px var(--accent);
    }
    .turno-list { display: flex; flex-direction: column; gap: 8px; }
    .turno-card {
      width: 100%;
      min-height: 54px;
      padding: 12px;
      border-radius: 12px;
      border: 1px solid #CBD5E1;
      background: #FFFFFF;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      text-align: left;
      cursor: pointer;
      font-family: inherit;
      transition: all 140ms ease;
    }
    .turno-card.active {
      border-color: var(--accent);
      background: #FFF1F2;
      box-shadow: inset 0 0 0 1px var(--accent);
    }
    .turno-title { font-size: 0.92rem; font-weight: 800; color: var(--ink); }
    .turno-sub { font-size: 0.8rem; color: var(--muted); margin-top: 2px; }
    .turno-dot {
      width: 18px;
      height: 18px;
      border-radius: 999px;
      border: 2px solid #CBD5E1;
      flex-shrink: 0;
      display: inline-flex;
      align-items: center;
      justify-content: center;
    }
    .turno-card.active .turno-dot { border-color: var(--accent); }
    .turno-card.active .turno-dot::after {
      content: "";
      width: 8px;
      height: 8px;
      border-radius: 999px;
      background: var(--accent);
    }
    .wiz-nav { display: flex; gap: 10px; padding-top: 6px; }
    .wiz-prev { flex: 0 0 38%; }
    .wiz-next { flex: 1; }
    .field-invalid { border-color: #DC2626 !important; box-shadow: 0 0 0 2px rgba(220, 38, 38, 0.18); }
    footer {
      text-align: center;
      color: var(--muted);
      font-size: 0.78rem;
      margin-top: 22px;
    }
    body.chs-dark-page {
      background: #080808;
      color: #F8FAFC;
    }
    body.chs-dark-page .card {
      background: #121216;
      border-color: #27272E;
      color: #F8FAFC;
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35);
    }
    body.chs-dark-page .hint { color: #A1A1AA; }
    body.chs-dark-page .kv-row {
      background: #1A1A22;
      border: 1px solid #2A2A34;
    }
    body.chs-dark-page .kv-row span { color: #CBD5E1; }
    body.chs-dark-page .kv-row strong { color: #FFFFFF; }
    body.chs-dark-page .kv-row small { color: #94A3B8; }
    body.chs-dark-page .alert-info {
      background: #18181F;
      color: #E2E8F0;
      border-color: #2E2E3A;
    }
    .chs-plan-sec {
      font-size: 0.78rem;
      font-weight: 900;
      letter-spacing: 0.06em;
      text-transform: uppercase;
      color: #FBBF24;
      margin: 4px 0 10px;
      display: flex;
      align-items: center;
      gap: 6px;
    }
    .pack-list { display: flex; flex-direction: column; gap: 10px; }
    .pack-card {
      background: #18181F;
      border: 1px solid #2A2A34;
      border-radius: 14px;
      padding: 13px 14px;
    }
    .pack-card.pack-featured {
      border-color: #F59E0B;
      background: linear-gradient(155deg, #1E1912 0%, #16161C 100%);
    }
    .pack-card.pack-promo {
      border-color: #ED3237;
      background: linear-gradient(155deg, #211216 0%, #16161C 100%);
    }
    .pack-tag {
      display: inline-block;
      padding: 3px 9px;
      border-radius: 999px;
      font-size: 0.72rem;
      font-weight: 800;
      margin-bottom: 6px;
      background: rgba(245, 158, 11, 0.16);
      color: #FDE68A;
      border: 1px solid rgba(245, 158, 11, 0.35);
    }
    .pack-promo .pack-tag {
      background: rgba(237, 50, 55, 0.18);
      color: #FCA5A5;
      border-color: rgba(237, 50, 55, 0.45);
    }
    .pack-head {
      display: flex;
      justify-content: space-between;
      align-items: baseline;
      gap: 10px;
    }
    .pack-name { font-size: 1.02rem; font-weight: 800; color: #FFFFFF; }
    .pack-price { font-size: 1.24rem; font-weight: 900; color: #FFFFFF; white-space: nowrap; }
    .pack-desc { font-size: 0.85rem; color: #CBD5E1; margin-top: 5px; line-height: 1.4; }
    .pack-extra { font-size: 0.79rem; color: #FDE68A; margin-top: 5px; font-weight: 600; }
    .pack-fam { font-size: 0.78rem; color: #A1A1AA; margin-top: 6px; padding-top: 6px; border-top: 1px solid rgba(255,255,255,0.08); }
    .abb-grid {
      display: grid;
      gap: 8px;
    }
    .abb-box {
      background: #18181F;
      border: 1px solid #2A2A34;
      border-radius: 13px;
      padding: 11px 7px;
      text-align: center;
      min-width: 0;
    }
    .abb-box.abb-featured {
      border-color: #ED3237;
      background: linear-gradient(170deg, #221317 0%, #16161C 100%);
    }
    .abb-badge {
      display: inline-block;
      font-size: 0.64rem;
      font-weight: 800;
      color: #FDE68A;
      background: rgba(237, 50, 55, 0.22);
      border: 1px solid rgba(237, 50, 55, 0.45);
      border-radius: 999px;
      padding: 2px 6px;
      margin-bottom: 4px;
      max-width: 100%;
    }
    .abb-title { font-size: 0.84rem; font-weight: 800; color: #F8FAFC; }
    .abb-sub { font-size: 0.7rem; color: #94A3B8; margin-top: 1px; }
    .abb-price { font-size: 1.16rem; font-weight: 900; color: #FFFFFF; margin-top: 6px; }
    .abb-eq { font-size: 0.69rem; color: #CBD5E1; margin-top: 2px; }
    .abb-save {
      display: inline-block;
      margin-top: 4px;
      padding: 2px 6px;
      border-radius: 999px;
      font-size: 0.66rem;
      font-weight: 800;
      background: rgba(34, 197, 94, 0.16);
      color: #86EFAC;
    }
    .fam-box { display: flex; flex-direction: column; gap: 8px; }
    .fam-row {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 10px;
      padding: 10px 12px;
      border-radius: 11px;
      background: #18181F;
      border: 1px solid #2A2A34;
      font-size: 0.86rem;
      flex-wrap: wrap;
    }
    .fam-row strong { color: #FDE68A; }
    .fam-row span { color: #F8FAFC; font-weight: 700; text-align: right; }
    .mat-box {
      background: linear-gradient(155deg, #1C1810 0%, #141418 100%);
      border: 1px solid rgba(245, 158, 11, 0.4);
      border-radius: 14px;
      padding: 13px 14px;
    }
    .mat-head {
      display: flex;
      justify-content: space-between;
      align-items: baseline;
      gap: 10px;
    }
    .cta-stack { display: flex; flex-direction: column; gap: 10px; margin-top: 14px; }
    .btn-wa { background: #16A34A; color: #FFFFFF; }
    .btn-wa:hover { background: #15803D; }
  </style>
</head>
<body class="${darkPage ? 'chs-dark-page' : ''}">
  ${
    wizardSteps > 0
      ? `<header class="topbar topbar-wiz">
    <div class="topbar-inner">
      <img class="crest" src="${CREST_URL}" alt="Escudo CHS" onerror="this.style.display='none'">
      <div class="topbar-meta">
        <div class="topbar-kicker">${escHtml(kicker)}</div>
        <h1 class="topbar-title">${escHtml(title)}</h1>
        <div class="hint" style="color:#CBD5E1;margin-top:2px;">${escHtml(badge ? `${badge} · ${instructorName}` : instructorName)}</div>
      </div>
      <span id="wiz-step-badge" class="wiz-pill">Paso 1 de ${wizardSteps}</span>
    </div>
    <div class="wiz-track">
      <div id="wiz-progress-fill" class="wiz-fill" style="width:${Math.round(100 / wizardSteps)}%;"></div>
    </div>
  </header>

  <main class="wrap">
    ${bodyHtml}`
      : `<header class="topbar">
    <div class="topbar-inner">
      <img class="crest" src="${CREST_URL}" alt="Escudo CHS" onerror="this.style.display='none'">
      <div class="topbar-meta">
        <div class="topbar-kicker">${escHtml(kicker)}</div>
        <h1 class="topbar-title">${escHtml(title)}</h1>
      </div>
      ${badge ? `<span class="badge badge-red">${escHtml(badge)}</span>` : ''}
    </div>
  </header>

  <main class="wrap">
    ${
      hideHero
        ? `<div class="hint" style="margin:0 0 8px;font-weight:700;">Instructor responsable: ${escHtml(instructorName)}</div>`
        : `<div class="card hero">
      <div class="hint" style="color:#FDE68A;font-weight:700;">Instructor responsable: ${escHtml(instructorName)}</div>
      <h2>${escHtml(title)}</h2>
      <p>${escHtml(subtitle)}</p>
    </div>`
    }

    ${bodyHtml}`
  }

    <footer>${escHtml(saludoFooter)} · ${escHtml(instructorName)}</footer>
  </main>
  <script>
    (function () {
      try {
        var al = new URLSearchParams(window.location.search).get('alumno');
        if (!al) return;
        ['f-name', 'co-name', 'ex-name', 't-name'].forEach(function (id) {
          var el = document.getElementById(id);
          if (el && !el.value) el.value = al;
        });
      } catch (_) {}
    })();
  </script>
  ${scriptJs ? `<script>${scriptJs}</script>` : ''}
</body>
</html>`;
}

function ajaxFormScript(formId, validateFnName = '', usted = false) {
  const errConn = usted ? 'Error de conexión. Intente nuevamente.' : 'Error de conexión. Intentá nuevamente.';
  return `
    (function () {
      var form = document.getElementById('${formId}');
      var box = document.getElementById('form-result');
      var submitBtn = document.getElementById('form-submit-btn');
      if (!form) return;
      form.addEventListener('submit', async function (e) {
        e.preventDefault();
        ${validateFnName ? `if (typeof ${validateFnName} === 'function' && !${validateFnName}()) return;` : ''}
        box.innerHTML = '';
        if (submitBtn) submitBtn.disabled = true;
        try {
          var fd = new FormData(form);
          var payload = {};
          fd.forEach(function (v, k) { payload[k] = v; });
          form.querySelectorAll('input[type="checkbox"]').forEach(function (cb) {
            payload[cb.name] = cb.checked;
          });
          var res = await fetch(window.location.href, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
          });
          var json = await res.json();
          if (!res.ok || !json.ok) {
            box.innerHTML = '<div class="alert alert-err">' + (json.error || 'No se pudo enviar el formulario.') + '</div>';
            window.scrollTo({ top: 0, behavior: 'smooth' });
          } else {
            form.style.display = 'none';
            var pill = document.getElementById('wiz-step-badge');
            if (pill) pill.textContent = 'Listo';
            var fill = document.getElementById('wiz-progress-fill');
            if (fill) fill.style.width = '100%';
            box.innerHTML = '<div class="card"><div class="alert alert-ok" style="margin-bottom:12px;">' + json.message + '</div>' +
              '<button type="button" class="btn btn-outline" onclick="window.location.reload()">Cargar otro registro</button></div>';
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }
        } catch (err) {
          box.innerHTML = '<div class="alert alert-err">${errConn}</div>';
        } finally {
          if (submitBtn) submitBtn.disabled = false;
        }
      });
    })();
  `;
}

function renderGroupOptions(groups) {
  if (!groups.length) {
    return '<option value="Sede Principal||Turno Único">Sede Principal · Turno Único</option>';
  }
  return groups
    .map((g) => {
      const val = `${g.sede}|||${g.id}|||${g.label}`;
      return `<option value="${escHtml(val)}">${escHtml(g.label)}${g.sede ? ` (${escHtml(g.sede)})` : ''}</option>`;
    })
    .join('');
}

function renderTurnoCards(groups, inputName = 'grupoSel') {
  const items = groups.length
    ? groups.map((g) => ({
        val: `${g.sede}|||${g.id}|||${g.label}`,
        title: g.label,
        sub: [g.sede, g.schedule_time && !String(g.label || '').includes(g.schedule_time) ? g.schedule_time : ''].filter(Boolean).join(' · ')
      }))
    : [{ val: 'Sede Principal|||default|||Turno Único', title: 'Turno Único', sub: 'Sede Principal' }];
  const firstVal = items[0].val;
  return `
    <input type="hidden" name="${escHtml(inputName)}" value="${escHtml(firstVal)}">
    <div class="turno-list">
      ${items
        .map(
          (item, idx) => `
            <button type="button" class="turno-card${idx === 0 ? ' active' : ''}" data-turno-target="${escHtml(inputName)}" data-turno-val="${escHtml(item.val)}">
              <div>
                <div class="turno-title">${escHtml(item.title)}</div>
                ${item.sub ? `<div class="turno-sub">${escHtml(item.sub)}</div>` : ''}
              </div>
              <span class="turno-dot" aria-hidden="true"></span>
            </button>
          `
        )
        .join('')}
    </div>
  `;
}

function wizardFormScript(formId, totalSteps, usted) {
  const msgRequired = usted
    ? 'Complete los campos obligatorios marcados con * para continuar.'
    : 'Completá los campos obligatorios marcados con * para continuar.';
  const msgEmail = usted ? 'Ingrese un correo electrónico válido.' : 'Ingresá un correo electrónico válido.';
  return `
    (function () {
      var form = document.getElementById('${formId}');
      if (!form) return;
      var total = ${Number(totalSteps) || 1};
      var current = 1;
      var errBox = document.getElementById('wiz-inline-err');
      var pill = document.getElementById('wiz-step-badge');
      var fill = document.getElementById('wiz-progress-fill');

      function clearErrors() {
        if (errBox) errBox.innerHTML = '';
        form.querySelectorAll('.field-invalid').forEach(function (el) {
          el.classList.remove('field-invalid');
        });
      }

      form.addEventListener('input', function (e) {
        var target = e.target;
        if (!target) return;
        target.classList.remove('field-invalid');
        var row = target.closest('.check-row');
        if (row) row.classList.remove('field-invalid');
        if (errBox) errBox.innerHTML = '';
      });

      form.addEventListener('change', function (e) {
        var target = e.target;
        if (!target) return;
        target.classList.remove('field-invalid');
        var row = target.closest('.check-row');
        if (row) row.classList.remove('field-invalid');
        if (errBox) errBox.innerHTML = '';
      });

      form.querySelectorAll('.chip-btn[data-chip-target]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          var targetName = btn.getAttribute('data-chip-target');
          var val = btn.getAttribute('data-chip-val');
          var input = form.querySelector('input[name="' + targetName + '"]');
          if (input) {
            input.value = val;
            input.dispatchEvent(new Event('change', { bubbles: true }));
          }
          form.querySelectorAll('.chip-btn[data-chip-target="' + targetName + '"]').forEach(function (other) {
            other.classList.toggle('active', other === btn);
          });
        });
      });

      form.querySelectorAll('.turno-card[data-turno-target]').forEach(function (card) {
        card.addEventListener('click', function () {
          var targetName = card.getAttribute('data-turno-target');
          var val = card.getAttribute('data-turno-val');
          var input = form.querySelector('input[name="' + targetName + '"]');
          if (input) input.value = val;
          form.querySelectorAll('.turno-card[data-turno-target="' + targetName + '"]').forEach(function (other) {
            other.classList.toggle('active', other === card);
          });
        });
      });

      function showStep(stepNum, skipScroll) {
        current = Math.max(1, Math.min(total, stepNum));
        form.querySelectorAll('.wiz-step[data-step]').forEach(function (stepEl) {
          var n = Number(stepEl.getAttribute('data-step'));
          stepEl.classList.toggle('active', n === current);
        });
        if (pill) pill.textContent = 'Paso ' + current + ' de ' + total;
        if (fill) fill.style.width = Math.round((current / total) * 100) + '%';
        clearErrors();
        if (!skipScroll) window.scrollTo({ top: 0, behavior: 'smooth' });
      }

      function validateStep(stepNum) {
        clearErrors();
        var stepEl = form.querySelector('.wiz-step[data-step="' + stepNum + '"]');
        if (!stepEl) return true;
        var invalidEls = [];
        var customMsg = '';
        stepEl.querySelectorAll('[required]').forEach(function (el) {
          var minorBox = el.closest('#minor-section');
          if (minorBox && !minorBox.classList.contains('open')) return;
          if (el.type === 'checkbox') {
            if (!el.checked) {
              invalidEls.push({ focusEl: el, markEl: el.closest('.check-row') || el });
            }
            return;
          }
          var val = String(el.value || '').trim();
          if (!val) {
            invalidEls.push({ focusEl: el, markEl: el });
            return;
          }
          if (el.type === 'email' && !/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(val)) {
            invalidEls.push({ focusEl: el, markEl: el });
            if (!customMsg) customMsg = '${msgEmail}';
          }
        });
        if (invalidEls.length > 0) {
          invalidEls.forEach(function (item) {
            item.markEl.classList.add('field-invalid');
          });
          if (errBox) {
            errBox.innerHTML = '<div class="alert alert-err">' + (customMsg || '${msgRequired}') + '</div>';
          }
          try {
            invalidEls[0].focusEl.focus();
          } catch (_) {}
          return false;
        }
        return true;
      }

      form.querySelectorAll('[data-wiz-next]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          if (validateStep(current)) showStep(current + 1, false);
        });
      });

      form.querySelectorAll('[data-wiz-prev]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          showStep(current - 1, false);
        });
      });

      window.__chsValidateWizard = function () {
        for (var s = 1; s <= total; s++) {
          if (!validateStep(s)) {
            if (s !== current) {
              showStep(s, false);
              validateStep(s);
            }
            return false;
          }
        }
        return true;
      };

      showStep(1, true);
    })();
  `;
}

function renderInscripcionPage(user, groups) {
  const usted = user.formal_address === 'usted';
  const isEs = user.currency === 'EUR';
  const telPlaceholder = isEs ? 'Ej. +34 612 345 678' : '+54 9 261 ...';
  const defaultRgpdText = `Información básica sobre protección de datos (RGPD UE 2016/679 y LOPDGDD): Los datos recogidos se utilizarán exclusivamente para gestionar la inscripción, asistencia, seguros deportivos y comunicaciones administrativas del Dojang Chul Hak San (${user.display_name || 'Instructor'}). Puede ejercer sus derechos de acceso, rectificación y supresión ante la dirección del Dojang.`;
  const legalNotice = String(user.legal_notice_text || '').trim() || defaultRgpdText;
  const gradeOptions = GUP_GRADES.map((g) => `<option value="${escHtml(g)}">${escHtml(g)}</option>`).join('');
  const bodyHtml = `
    <div id="form-result"></div>
    <form id="chs-inscripcion-form" class="card form-stack" novalidate>
      <div id="wiz-inline-err"></div>

      <section class="wiz-step active" data-step="1">
        <div class="wiz-head">
          <h2>Paso 1: Datos del alumno</h2>
          <p>${usted ? 'Identificación básica para su legajo en el Dojang.' : 'Identificación básica para el legajo en el Dojang.'}</p>
        </div>

        <div class="field">
          <label for="f-name">Apellido y Nombre completo *</label>
          <input id="f-name" name="cognomeNome" type="text" required placeholder="Ej. Gómez Lucía">
        </div>

        <div class="grid-2">
          <div class="field">
            <label for="f-dob">Fecha de nacimiento *</label>
            <input id="f-dob" name="dataDiNascita" type="date" required>
            <div id="f-dob-age" class="hint" style="margin-top:4px;"></div>
          </div>
          <div class="field">
            <label for="f-dni">${isEs ? 'DNI / NIE / Pasaporte *' : 'DNI *'}</label>
            <input id="f-dni" name="dni" type="text" required placeholder="${isEs ? 'Ej. 12345678A o X1234567B' : 'Sin puntos'}">
          </div>
        </div>

        <input id="f-minor" name="esMenor" type="hidden" value="No">

        <div id="minor-section" class="minor-box">
          <p class="minor-title">Datos obligatorios para menores de edad</p>
          <div class="field">
            <label for="f-tutor">Madre / Padre / Tutor responsable *</label>
            <input id="f-tutor" name="tutor" type="text" placeholder="Nombre y apellido del adulto">
          </div>
          <div class="field">
            <label for="f-tutor-tel">Teléfono del Tutor *</label>
            <input id="f-tutor-tel" name="tutorTelefono" type="tel" placeholder="${escHtml(telPlaceholder)}">
          </div>
          <div class="field">
            <label for="f-retiro">${isEs ? 'Personas autorizadas a recogerlo del Dojang *' : 'Personas autorizadas a retirarlo del Dojang *'}</label>
            <textarea id="f-retiro" name="retiroAutorizados" placeholder="${isEs ? 'Indicar Nombre completo, vínculo y DNI/NIE/teléfono de cada persona autorizada' : 'Indicar Nombre completo, vínculo y DNI/teléfono de cada persona autorizada'}"></textarea>
          </div>
        </div>

        <div class="wiz-nav">
          <button type="button" class="btn btn-primary wiz-next" data-wiz-next>Siguiente →</button>
        </div>
      </section>

      <section class="wiz-step" data-step="2">
        <div class="wiz-head">
          <h2>Paso 2: Contacto y emergencia</h2>
          <p>Medios de aviso ante cambios de horario o emergencias.</p>
        </div>

        <div class="grid-2">
          <div class="field">
            <label for="f-tel">Teléfono / WhatsApp *</label>
            <input id="f-tel" name="cellulare" type="tel" required placeholder="${escHtml(telPlaceholder)}">
          </div>
          <div class="field">
            <label for="f-email">Correo electrónico *</label>
            <input id="f-email" name="email" type="email" required placeholder="correo@ejemplo.com">
          </div>
        </div>

        <div class="field">
          <label for="f-dir">${isEs ? 'Dirección y Código Postal *' : 'Dirección / Domicilio *'}</label>
          <input id="f-dir" name="direccion" type="text" required placeholder="${isEs ? 'Calle, número, piso, Código Postal, ciudad' : 'Calle, número, localidad'}">
        </div>

        <div class="grid-2">
          <div class="field">
            <label for="f-emerg">Contacto de emergencia *</label>
            <input id="f-emerg" name="contactoEmergencia" type="text" required placeholder="Nombre y teléfono">
          </div>
          <div class="field">
            <label for="f-obra">${isEs ? 'Seguridad Social / Seguro médico / Mutua' : 'Obra Social / Cobertura médica'}</label>
            <input id="f-obra" name="obraSocial" type="text" placeholder="${isEs ? 'Ej. Seguridad Social, Sanitas, Adeslas, Seguro deportivo' : 'Ej. OSEP, OSDE, Particular'}">
          </div>
        </div>

        <div class="wiz-nav">
          <button type="button" class="btn btn-outline wiz-prev" data-wiz-prev>Anterior</button>
          <button type="button" class="btn btn-primary wiz-next" data-wiz-next>Siguiente →</button>
        </div>
      </section>

      <section class="wiz-step" data-step="3">
        <div class="wiz-head">
          <h2>Paso 3: Turno y confirmación</h2>
          <p>${usted ? 'Seleccione sede, horario y confirme los datos de la ficha.' : 'Elegí sede, horario y confirmá los datos de la ficha.'}</p>
        </div>

        <div class="field">
          <label>Sede y Turno *</label>
          ${renderTurnoCards(groups, 'grupoSel')}
        </div>

        <div class="field">
          <label for="f-grado">Grado / Cinturón actual</label>
          <select id="f-grado" name="grado">
            ${gradeOptions}
          </select>
        </div>

        <div id="f-grad-date-wrap" class="field" style="display:none;">
          <label for="f-grad-date">Fecha de última graduación (opcional)</label>
          <input id="f-grad-date" name="fechaUltimaGraduacion" type="date">
        </div>

        <div class="field">
          <label for="f-salud">${isEs ? 'Observaciones médicas / Alergias / Lesiones' : 'Observaciones médicas / Alergias / Retiro'}</label>
          <textarea id="f-salud" name="saluteNoteMediche" placeholder="Alergias, asma, medicación o aclaraciones importantes"></textarea>
        </div>

        ${
          isEs
            ? `<div class="alert alert-ok" style="background:#F8FAFC;border-color:#CBD5E1;color:#334155;font-size:0.82rem;line-height:1.45;font-weight:500;">
                 <strong>Protección de Datos (RGPD):</strong><br>${escHtml(legalNotice)}
               </div>
               <label class="check-row">
                 <input type="checkbox" name="rgpdAceptado" value="Sí" required>
                 <span>He leído y acepto la política de privacidad (RGPD) y confirmo que los datos aportados son reales. *</span>
               </label>
               <label class="check-row">
                 <input type="checkbox" name="autorizaImagen" value="Sí">
                 <span>Autorizo el uso de fotografías o vídeos realizados durante clases, exámenes y eventos deportivos del Dojang con fines informativos de la escuela (opcional).</span>
               </label>`
            : `<label class="check-row">
                 <input type="checkbox" name="acepta" required>
                 <span>Confirmo que los datos informados son reales para la inscripción en el Dojang Chul Hak San. *</span>
               </label>`
        }

        <div class="wiz-nav">
          <button type="button" class="btn btn-outline wiz-prev" data-wiz-prev>Anterior</button>
          <button id="form-submit-btn" type="submit" class="btn btn-primary wiz-next">Enviar Ficha de Inscripción</button>
        </div>
      </section>
    </form>
  `;

  const scriptJs = `
    (function () {
      var dob = document.getElementById('f-dob');
      var dobAge = document.getElementById('f-dob-age');
      var sel = document.getElementById('f-minor');
      var box = document.getElementById('minor-section');
      var tutor = document.getElementById('f-tutor');
      var tutorTel = document.getElementById('f-tutor-tel');
      var retiro = document.getElementById('f-retiro');
      var gradoSel = document.getElementById('f-grado');
      var gradWrap = document.getElementById('f-grad-date-wrap');
      var gradInput = document.getElementById('f-grad-date');
      function calcAge(val) {
        var m = String(val || '').trim().match(/^(\\d{4})-(\\d{2})-(\\d{2})$/);
        if (!m) return null;
        var y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
        var now = new Date();
        var age = now.getFullYear() - y;
        var cm = now.getMonth() + 1;
        var cd = now.getDate();
        if (cm < mo || (cm === mo && cd < d)) age -= 1;
        if (age < 0 || age > 120) return null;
        return age;
      }
      function syncMinor() {
        var age = calcAge(dob && dob.value);
        var isMinor = age !== null && age < 18;
        if (sel) sel.value = isMinor ? 'Sí' : 'No';
        if (dobAge) {
          dobAge.textContent = age !== null ? ('Edad: ' + age + ' años' + (isMinor ? ' · Menor de 18' : '')) : '';
        }
        if (box) box.classList.toggle('open', isMinor);
        [tutor, tutorTel, retiro].forEach(function (el) {
          if (el) el.required = isMinor;
        });
      }
      function syncGradDate() {
        var show = Boolean(gradoSel && gradoSel.selectedIndex > 0);
        if (gradWrap) gradWrap.style.display = show ? 'block' : 'none';
        if (!show && gradInput) gradInput.value = '';
      }
      if (dob) {
        dob.addEventListener('input', syncMinor);
        dob.addEventListener('change', syncMinor);
      }
      if (gradoSel) gradoSel.addEventListener('change', syncGradDate);
      syncMinor();
      syncGradDate();
    })();
    ${wizardFormScript('chs-inscripcion-form', 3, usted)}
    ${ajaxFormScript('chs-inscripcion-form', '__chsValidateWizard', usted)}
  `;

  return renderShell({
    title: 'Inscripción al Dojang',
    subtitle: usted
      ? 'Complete la ficha del alumno en 3 pasos para sumarse a las clases de Taekwon-Do ITFU.'
      : 'Completá la ficha del alumno en 3 pasos para sumarte a las clases de Taekwon-Do ITFU.',
    badge: isEs ? 'España / Europa' : 'Argentina',
    kicker: isEs ? 'CHUL HAK SAN · ITFU' : 'CHUL HAK SAN · ITFU ARGENTINA',
    lang: isEs ? 'es-ES' : 'es-AR',
    instructorName: user.display_name,
    usted,
    bodyHtml,
    scriptJs,
    wizardSteps: 3
  });
}

function renderPruebaPage(user, groups) {
  const usted = user.formal_address === 'usted';
  const isEs = user.currency === 'EUR';
  const telPlaceholder = isEs ? 'Ej. +34 612 345 678' : '+54 9 261 ...';
  const ageOptions = [
    { val: 'Infantil', label: 'Infantil (hasta 11 años)' },
    { val: 'Cadete', label: 'Cadete (12 a 14 años)' },
    { val: 'Juvenil', label: 'Juvenil (15 a 17 años)' },
    { val: 'Adulto', label: 'Adulto (18+ años)' }
  ];
  const bodyHtml = `
    <div id="form-result"></div>
    <form id="chs-prueba-form" class="card form-stack" novalidate>
      <div id="wiz-inline-err"></div>

      <section class="wiz-step active" data-step="1">
        <div class="wiz-head">
          <h2>${usted ? '¿Quién asistirá a probar?' : '¿Quién viene a probar?'}</h2>
          <p>${usted ? 'En 2 pasos rápidos coordinamos su primera clase en el Dojang.' : 'En 2 pasos rápidos coordinamos tu primera clase en el Dojang.'}</p>
        </div>

        <div class="field">
          <label for="p-name">Nombre y Apellido del interesado *</label>
          <input id="p-name" name="nomeAllievo" type="text" required placeholder="Ej. Mateo Pérez">
        </div>

        <div class="field">
          <label>Categoría / Edad *</label>
          <input id="p-edad" name="fasciaEta" type="hidden" value="Infantil">
          <div class="chip-grid">
            ${ageOptions
              .map(
                (opt, idx) =>
                  `<button type="button" class="chip-btn${idx === 0 ? ' active' : ''}" data-chip-target="fasciaEta" data-chip-val="${escHtml(opt.val)}">${escHtml(opt.label)}</button>`
              )
              .join('')}
          </div>
        </div>

        <div class="field">
          <label for="p-tel">Teléfono / WhatsApp *</label>
          <input id="p-tel" name="telefono" type="tel" required placeholder="${escHtml(telPlaceholder)}">
        </div>

        <div class="wiz-nav">
          <button type="button" class="btn btn-primary wiz-next" data-wiz-next>Siguiente →</button>
        </div>
      </section>

      <section class="wiz-step" data-step="2">
        <div class="wiz-head">
          <h2>${usted ? 'Seleccione sede y horario' : 'Elegí sede y horario'}</h2>
          <p>${usted ? 'Toque el turno preferido para coordinar la clase.' : 'Tocá el turno preferido para tu clase.'}</p>
        </div>

        <div class="field">
          <label>Sede y Turno preferido *</label>
          ${renderTurnoCards(groups, 'grupoSel')}
        </div>

        <div class="grid-2">
          <div id="p-tutor-wrap" class="field">
            <label for="p-tutor">Madre / Padre / Tutor responsable</label>
            <input id="p-tutor" name="tutor" type="text" placeholder="Nombre del adulto">
          </div>
          <div class="field">
            <label for="p-email">Correo electrónico</label>
            <input id="p-email" name="email" type="email" placeholder="Opcional">
          </div>
        </div>

        <div class="field">
          <label for="p-note">Consulta o comentario</label>
          <textarea id="p-note" name="noteInterne" placeholder="¿Entrenó artes marciales antes? ¿Alguna consulta?"></textarea>
        </div>

        ${
          isEs
            ? `<label class="check-row">
                 <input type="checkbox" name="rgpdAceptado" value="Sí" required>
                 <span>Acepto que el Dojang utilice estos datos únicamente para coordinar la clase de prueba (RGPD). *</span>
               </label>`
            : ''
        }

        <div class="wiz-nav">
          <button type="button" class="btn btn-outline wiz-prev" data-wiz-prev>Anterior</button>
          <button id="form-submit-btn" type="submit" class="btn btn-primary wiz-next">Reservar Clase de Prueba</button>
        </div>
      </section>
    </form>
  `;
  const scriptJs = `
    (function () {
      var edad = document.getElementById('p-edad');
      var tutorWrap = document.getElementById('p-tutor-wrap');
      var tutorInput = document.getElementById('p-tutor');
      function syncTutorByCategory() {
        var val = edad ? String(edad.value || '').trim() : '';
        var showTutor = val === 'Infantil' || val === 'Cadete' || val === 'Juvenil';
        if (tutorWrap) tutorWrap.style.display = showTutor ? '' : 'none';
        if (!showTutor && tutorInput) tutorInput.value = '';
      }
      if (edad) edad.addEventListener('change', syncTutorByCategory);
      syncTutorByCategory();
    })();
    ${wizardFormScript('chs-prueba-form', 2, usted)}
    ${ajaxFormScript('chs-prueba-form', '__chsValidateWizard', usted)}
  `;
  return renderShell({
    title: 'Reserva Clase de Prueba',
    subtitle: usted
      ? 'Coordine una primera clase en el Dojang Chul Hak San con ropa deportiva cómoda.'
      : 'Reservá tu primera clase en el Dojang Chul Hak San. Solo necesitás ropa cómoda y botella de agua.',
    badge: isEs ? 'España / Europa' : 'Clase de Prueba',
    kicker: isEs ? 'CHUL HAK SAN · ITFU' : 'CHUL HAK SAN · ITFU ARGENTINA',
    lang: isEs ? 'es-ES' : 'es-AR',
    instructorName: user.display_name,
    usted,
    bodyHtml,
    scriptJs,
    wizardSteps: 2
  });
}

function renderExamenInfoPage(user, exam) {
  const usted = user.formal_address === 'usted';
  const isEs = user.currency === 'EUR';
  const isOpen = String(exam?.estado || '').toLowerCase().includes('abiert');
  const bodyHtml = `
    <div class="card kv-list">
      <div class="kv-row"><span>Evento</span><strong>${escHtml(exam?.evento || 'Próximo Examen Gup')}</strong></div>
      <div class="kv-row"><span>Fecha</span><strong>${escHtml(exam?.fecha || 'A confirmar')}</strong></div>
      <div class="kv-row"><span>Sede</span><strong>${escHtml(exam?.sede || 'Dojang Principal')}</strong></div>
      ${exam?.gruppi_orari ? `<div class="kv-row"><span>Horarios por grupo</span><strong>${escHtml(exam.gruppi_orari)}</strong></div>` : ''}
      ${exam?.scadenza_iscrizioni ? `<div class="kv-row"><span>Cierre de inscripción</span><strong>${escHtml(exam.scadenza_iscrizioni)}</strong></div>` : ''}
      <div class="kv-row"><span>Estado</span><strong>${escHtml(exam?.estado || 'Abierto')}</strong></div>
    </div>

    <div class="card">
      <h3 style="margin:0 0 8px;">Indicaciones para el Examen</h3>
      <ul style="margin:0;padding-left:18px;color:#334155;">
        <li>Presentarse 15 minutos antes con <strong>Dobok limpio</strong> y cinturón actual bien atado.</li>
        <li>Repasar <strong>Tul</strong>, técnicas básicas, pasos y teoría correspondiente a su graduación.</li>
        <li>Ante cualquier duda sobre la convocatoria o preparación, ${usted ? 'consúltelo directamente en clase con su instructor' : 'charlalo directamente en clase con tu instructor'}.</li>
      </ul>
      ${exam?.note_pubbliche ? `<div class="alert alert-info" style="margin-top:12px;">${escHtml(exam.note_pubbliche)}</div>` : ''}
    </div>

    ${
      isOpen
        ? `<a class="btn btn-primary" href="/f/${encodeURIComponent(user.public_slug || user.id)}/examen_form">Ir al Formulario de Inscripción</a>`
        : `<div class="alert alert-info">La inscripción a este examen no se encuentra abierta actualmente.</div>`
    }
  `;

  return renderShell({
    title: 'Tarjeta Digital de Examen',
    subtitle: 'Información oficial y recomendaciones para el próximo examen ITFU.',
    badge: 'Examen ITFU',
    kicker: isEs ? 'CHUL HAK SAN · ITFU' : 'CHUL HAK SAN · ITFU ARGENTINA',
    lang: isEs ? 'es-ES' : 'es-AR',
    instructorName: user.display_name,
    usted,
    bodyHtml
  });
}

function renderExamenFormPage(user, exam, groups) {
  const usted = user.formal_address === 'usted';
  const isEs = user.currency === 'EUR';
  const gradeOptions = GUP_GRADES.map((g) => `<option value="${escHtml(g)}">${escHtml(g)}</option>`).join('');
  const aspiraOptions = GUP_GRADES.map((g, idx) => `<option value="${escHtml(g)}"${idx === 1 ? ' selected' : ''}>${escHtml(g)}</option>`).join('');
  const bodyHtml = `
    <div class="card">
      <div class="hint">Examen activo</div>
      <strong>${escHtml(exam?.evento || 'Examen Gup')} · ${escHtml(exam?.fecha || 'A confirmar')}</strong>
      <div class="hint">${escHtml(exam?.sede || 'Dojang Principal')}</div>
    </div>
    <div id="form-result"></div>
    <form id="chs-examen-form" class="card form-stack">
      <div class="field">
        <label for="ex-name">Apellido y Nombre del alumno *</label>
        <input id="ex-name" name="alumno" type="text" required placeholder="Tal como figura en el Dojang">
      </div>
      <div class="field">
        <label for="ex-grupo">Sede y Turno *</label>
        <select id="ex-grupo" name="grupoSel">
          ${renderGroupOptions(groups)}
        </select>
      </div>
      <div class="grid-2">
        <div class="field">
          <label for="ex-gact">Grado actual</label>
          <select id="ex-gact" name="gradoActual">${gradeOptions}</select>
        </div>
        <div class="field">
          <label for="ex-gasp">Grado al que aspira</label>
          <select id="ex-gasp" name="gradoAspira">${aspiraOptions}</select>
        </div>
      </div>
      <div class="field">
        <label for="ex-tel">Teléfono / WhatsApp de contacto *</label>
        <input id="ex-tel" name="telefono" type="tel" required placeholder="${isEs ? 'Ej. +34 612 345 678' : '+54 9 261 ...'}">
      </div>
      <div class="field">
        <label for="ex-note">Observaciones</label>
        <textarea id="ex-note" name="notas" placeholder="Horario preferido u observación para el instructor"></textarea>
      </div>
      <button id="form-submit-btn" type="submit" class="btn btn-primary">Confirmar Solicitud de Examen</button>
    </form>
  `;

  const scriptJs = `
    (function () {
      var gAct = document.getElementById('ex-gact');
      var gAsp = document.getElementById('ex-gasp');
      if (gAct && gAsp) {
        gAct.addEventListener('change', function () {
          var nextIdx = Math.min(gAsp.options.length - 1, gAct.selectedIndex + 1);
          if (nextIdx >= 0) gAsp.selectedIndex = nextIdx;
        });
      }
    })();
    ${ajaxFormScript('chs-examen-form')}
  `;

  return renderShell({
    title: 'Inscripción a Examen',
    subtitle: usted
      ? 'Complete los datos del practicante convocado para confirmar su planilla.'
      : 'Completá tu solicitud para quedar anotado en la planilla del examen.',
    badge: 'Convocados',
    kicker: isEs ? 'CHUL HAK SAN · ITFU' : 'CHUL HAK SAN · ITFU ARGENTINA',
    lang: isEs ? 'es-ES' : 'es-AR',
    instructorName: user.display_name,
    usted,
    bodyHtml,
    scriptJs
  });
}

function renderTorneoFormPage(user, torneo, groups) {
  const usted = user.formal_address === 'usted';
  const isEs = user.currency === 'EUR';
  const gradeOptions = GUP_GRADES.map((g) => `<option value="${escHtml(g)}">${escHtml(g)}</option>`).join('');
  const bodyHtml = `
    <div class="card kv-list">
      <div class="kv-row"><span>Torneo</span><strong>${escHtml(torneo?.nombre || 'Torneo ITFU')}</strong></div>
      <div class="kv-row"><span>Fecha</span><strong>${escHtml(torneo?.fecha || 'A confirmar')}</strong></div>
      <div class="kv-row"><span>Sede</span><strong>${escHtml(torneo?.sede || (isEs ? 'Dojang Principal' : 'Mendoza'))}</strong></div>
      ${torneo?.scadenza ? `<div class="kv-row"><span>Cierre de inscripción</span><strong>${escHtml(torneo.scadenza)}</strong></div>` : ''}
      ${torneo?.note_pubbliche ? `<div class="alert alert-info">${escHtml(torneo.note_pubbliche)}</div>` : ''}
    </div>

    <div id="form-result"></div>
    <form id="chs-torneo-form" class="card form-stack">
      <div class="field">
        <label for="t-name">Apellido y Nombre del competidor *</label>
        <input id="t-name" name="alumno" type="text" required placeholder="Nombre completo">
      </div>
      <div class="grid-2">
        <div class="field">
          <label for="t-dni">${isEs ? 'DNI / NIE / Pasaporte' : 'DNI'}</label>
          <input id="t-dni" name="dni" type="text" placeholder="${isEs ? 'Ej. 12345678A' : 'Sin puntos'}">
        </div>
        <div class="field">
          <label for="t-dob">Fecha de nacimiento *</label>
          <input id="t-dob" name="dataDiNascita" type="date" required>
          <div id="t-dob-age" class="hint" style="margin-top:4px;"></div>
        </div>
      </div>
      <div class="grid-2">
        <div class="field">
          <label for="t-grado">Grado / Cinturón *</label>
          <select id="t-grado" name="grado">${gradeOptions}</select>
        </div>
        <div class="field">
          <label for="t-peso">Peso aproximado (kg)</label>
          <input id="t-peso" name="pesoKg" type="text" placeholder="Ej. 52 kg">
        </div>
      </div>
      <input id="t-minor" name="esMenor" type="hidden" value="No">
      <div id="minor-section" class="minor-box">
        <p class="minor-title">Datos obligatorios para menores de 18 años</p>
        <div class="field">
          <label for="t-tutor">Madre / Padre / Tutor responsable *</label>
          <input id="t-tutor" name="tutor" type="text" placeholder="Nombre del responsable">
        </div>
      </div>
      <div class="field">
        <label for="t-grupo">Sede / Dojang donde entrena</label>
        <select id="t-grupo" name="grupoSel">
          ${renderGroupOptions(groups)}
        </select>
      </div>
      <div class="grid-2">
        <div class="field">
          <label for="t-tel">Teléfono / WhatsApp *</label>
          <input id="t-tel" name="telefono" type="tel" required placeholder="${isEs ? 'Ej. +34 612 345 678' : '+54 9 261 ...'}">
        </div>
        <div class="field">
          <label for="t-email">Correo electrónico</label>
          <input id="t-email" name="email" type="email" placeholder="Opcional">
        </div>
      </div>
      <div class="field">
        <label>Modalidades en las que participa *</label>
        <div class="grid-2">
          <label class="check-row"><input type="checkbox" name="modalidadTul" checked><span><strong>Tul</strong> (Formas)</span></label>
          <label class="check-row"><input type="checkbox" name="modalidadLucha"><span><strong>Lucha</strong> (Combate)</span></label>
        </div>
      </div>
      <div class="field">
        <label for="t-notas">Notas adicionales</label>
        <textarea id="t-notas" name="notas" placeholder="Aclaraciones sobre protecciones, horario o categoría"></textarea>
      </div>
      <button id="form-submit-btn" type="submit" class="btn btn-primary">Enviar Inscripción al Torneo</button>
    </form>
  `;

  const scriptJs = `
    (function () {
      var dob = document.getElementById('t-dob');
      var dobAge = document.getElementById('t-dob-age');
      var minorInput = document.getElementById('t-minor');
      var minorBox = document.getElementById('minor-section');
      var tutor = document.getElementById('t-tutor');
      function calcAge(val) {
        var m = String(val || '').trim().match(/^(\\d{4})-(\\d{2})-(\\d{2})$/);
        if (!m) return null;
        var y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
        var now = new Date();
        var age = now.getFullYear() - y;
        var cm = now.getMonth() + 1;
        var cd = now.getDate();
        if (cm < mo || (cm === mo && cd < d)) age -= 1;
        if (age < 0 || age > 120) return null;
        return age;
      }
      function syncMinor() {
        var age = calcAge(dob && dob.value);
        var isMinor = age !== null && age < 18;
        if (minorInput) minorInput.value = isMinor ? 'Sí' : 'No';
        if (dobAge) {
          dobAge.textContent = age !== null ? ('Edad: ' + age + ' años' + (isMinor ? ' · Menor de 18' : '')) : '';
        }
        if (minorBox) minorBox.classList.toggle('open', isMinor);
        if (tutor) tutor.required = isMinor;
      }
      if (dob) {
        dob.addEventListener('input', syncMinor);
        dob.addEventListener('change', syncMinor);
      }
      syncMinor();
    })();
    ${ajaxFormScript('chs-torneo-form')}
  `;

  return renderShell({
    title: 'Inscripción a Torneo ITFU',
    subtitle: usted
      ? 'Registre su participación en Tul y/o Lucha para el torneo seleccionado.'
      : 'Anotate para competir en Tul (Formas) y/o Lucha en el próximo torneo.',
    badge: 'Torneo',
    kicker: isEs ? 'CHUL HAK SAN · ITFU' : 'CHUL HAK SAN · ITFU ARGENTINA',
    lang: isEs ? 'es-ES' : 'es-AR',
    instructorName: user.display_name,
    usted,
    bodyHtml,
    scriptJs
  });
}

function normalizeSedeKey(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function isGenericSedeName(s) {
  const k = normalizeSedeKey(s);
  return !k || k === 'dojang chul hak san' || k === 'sede principal' || k.startsWith('socio diretto');
}

function renderCumplePage(user, url, dojangs = []) {
  const usted = user.formal_address === 'usted';
  const isEs = user.currency === 'EUR';
  const name = cleanText(url.searchParams.get('name') || url.searchParams.get('nombre') || 'Practicante');
  const rawSede = cleanText(url.searchParams.get('sede') || '');
  const venueName = isGenericSedeName(rawSede) ? '' : rawSede;

  let matchedDojang = null;
  if (venueName && Array.isArray(dojangs) && dojangs.length) {
    const vKey = normalizeSedeKey(venueName);
    matchedDojang = dojangs.find((d) => normalizeSedeKey(d.nombre) === vKey) || null;
    if (!matchedDojang) {
      const partial = dojangs.filter((d) => {
        const dk = normalizeSedeKey(d.nombre);
        return dk && (dk.includes(vKey) || vKey.includes(dk));
      });
      if (partial.length === 1) matchedDojang = partial[0];
    }
  }

  const venueLogoUri = matchedDojang?.logoDataUri || '';
  const venueNeedsLightPill = Boolean(venueLogoUri && matchedDojang?.logoBg !== 'dark');

  let msg = '';
  if (venueName) {
    msg = usted
      ? `Le deseamos un muy feliz cumpleaños en nombre de Taekwon-Do Chul Hak San y ${venueName}. ¡Que disfrute un excelente día junto a sus seres queridos y nos vemos en el Dojang!`
      : `¡Muy feliz cumpleaños de parte de toda la familia Taekwon-Do Chul Hak San y ${venueName}! Que tengas un gran día, sigamos entrenando y creciendo juntos dentro y fuera del Dojang.`;
  } else {
    msg = usted
      ? 'Le deseamos un muy feliz cumpleaños en nombre de toda la escuela Taekwon-Do Chul Hak San. ¡Que disfrute un excelente día junto a sus seres queridos y nos vemos en el Dojang!'
      : '¡Muy feliz cumpleaños de parte de todo el Dojang Taekwon-Do Chul Hak San! Que tengas un gran día, sigamos entrenando y creciendo juntos dentro y fuera del Dojang.';
  }

  const logosHtml = venueLogoUri
    ? `<div class="bday-logos">
         <div class="bday-logo-slot">
           <img src="${CREST_URL}" alt="Taekwon-Do Chul Hak San" onerror="this.style.display='none'">
         </div>
         <span class="bday-logo-x" aria-hidden="true">×</span>
         <div class="bday-logo-slot ${venueNeedsLightPill ? 'bday-logo-pill' : ''}">
           <img src="${escHtml(venueLogoUri)}" alt="${escHtml(venueName || 'Sede')}">
         </div>
       </div>`
    : `<div class="bday-logos">
         <div class="bday-logo-slot">
           <img src="${CREST_URL}" alt="Taekwon-Do Chul Hak San" style="max-height:84px;" onerror="this.style.display='none'">
         </div>
       </div>`;

  const bodyHtml = `
    <div class="card bday-card">
      <div class="badge badge-gold">TAEKWON-DO ITFU · CHUL HAK SAN</div>
      ${logosHtml}
      <div class="bday-kicker">★ FELIZ CUMPLEAÑOS ★</div>
      <h2 style="margin:6px 0 0;color:#FFFFFF;">¡Feliz Cumpleaños!</h2>
      <div class="bday-name">${escHtml(name)}</div>
      <p style="color:#E2E8F0;margin:0 0 14px;line-height:1.5;">${escHtml(msg)}</p>
      ${venueName ? `<div class="badge" style="background:rgba(255,255,255,0.12);color:#F8FAFC;">🥋 Dojang ${escHtml(venueName)}</div>` : ''}
      <div class="bday-footer">${escHtml(user.display_name)} · Taekwon-Do Chul Hak San · ITFU</div>
      <button type="button" id="bday-download-btn" class="btn bday-dl-btn">📥 Descargar imagen PNG (4:5)</button>
      <div id="bday-dl-note" class="hint" style="margin-top:6px;display:none;"></div>
    </div>
  `;

  const canvasCfg = JSON.stringify({
    name,
    venueName,
    msg,
    instructorName: user.display_name || 'Instructor CHS',
    crestUrl: CREST_URL,
    venueLogoUri,
    venueNeedsLightPill
  }).replace(/</g, '\\u003c').replace(/>/g, '\\u003e');

  const scriptJs = `
    (function () {
      var cfg = ${canvasCfg};
      var btn = document.getElementById('bday-download-btn');
      var note = document.getElementById('bday-dl-note');
      if (!btn) return;

      function loadImg(src, useCors) {
        return new Promise(function (resolve) {
          if (!src) return resolve(null);
          var img = new Image();
          if (useCors) img.crossOrigin = 'anonymous';
          img.onload = function () { resolve(img); };
          img.onerror = function () { resolve(null); };
          img.src = src;
        });
      }

      function roundRect(ctx, x, y, w, h, r) {
        ctx.beginPath();
        ctx.moveTo(x + r, y);
        ctx.arcTo(x + w, y, x + w, y + h, r);
        ctx.arcTo(x + w, y + h, x, y + h, r);
        ctx.arcTo(x, y + h, x, y, r);
        ctx.arcTo(x, y, x + w, y, r);
        ctx.closePath();
      }

      function drawContain(ctx, img, cx, cy, maxW, maxH) {
        if (!img || !img.width || !img.height) return;
        var ratio = Math.min(maxW / img.width, maxH / img.height);
        var dw = img.width * ratio;
        var dh = img.height * ratio;
        ctx.drawImage(img, cx - dw / 2, cy - dh / 2, dw, dh);
      }

      function wrapLines(ctx, text, maxW) {
        var words = String(text || '').split(/\\s+/);
        var lines = [];
        var cur = '';
        for (var i = 0; i < words.length; i++) {
          var test = cur ? cur + ' ' + words[i] : words[i];
          if (ctx.measureText(test).width > maxW && cur) {
            lines.push(cur);
            cur = words[i];
          } else {
            cur = test;
          }
        }
        if (cur) lines.push(cur);
        return lines;
      }

      btn.addEventListener('click', async function () {
        btn.disabled = true;
        btn.textContent = 'Generando imagen...';
        try {
          var imgs = await Promise.all([
            loadImg(cfg.crestUrl, true),
            loadImg(cfg.venueLogoUri, false)
          ]);
          var crestImg = imgs[0];
          var venueImg = imgs[1];

          var W = 1080, H = 1350;
          var canvas = document.createElement('canvas');
          canvas.width = W;
          canvas.height = H;
          var ctx = canvas.getContext('2d');

          var bg = ctx.createLinearGradient(0, 0, W, H);
          bg.addColorStop(0, '#080808');
          bg.addColorStop(1, '#141418');
          ctx.fillStyle = bg;
          ctx.fillRect(0, 0, W, H);

          // Marco editorial
          ctx.strokeStyle = '#F59E0B';
          ctx.lineWidth = 4;
          roundRect(ctx, 36, 36, W - 72, H - 72, 28);
          ctx.stroke();
          ctx.fillStyle = '#ED3237';
          ctx.fillRect(64, 36, W - 128, 8);

          // Pill superior
          ctx.fillStyle = 'rgba(245, 158, 11, 0.16)';
          roundRect(ctx, W / 2 - 230, 88, 460, 44, 22);
          ctx.fill();
          ctx.fillStyle = '#FDE68A';
          ctx.font = '800 22px system-ui, -apple-system, sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText('TAEKWON-DO ITFU · CHUL HAK SAN', W / 2, 118);

          // Cabecera logos
          var logoY = 265;
          if (venueImg) {
            drawContain(ctx, crestImg, W / 2 - 170, logoY, 190, 175);
            ctx.fillStyle = '#F59E0B';
            ctx.font = '800 42px system-ui, -apple-system, sans-serif';
            ctx.fillText('×', W / 2, logoY + 14);
            if (cfg.venueNeedsLightPill) {
              ctx.fillStyle = '#FFFFFF';
              roundRect(ctx, W / 2 + 62, logoY - 82, 224, 164, 22);
              ctx.fill();
              drawContain(ctx, venueImg, W / 2 + 174, logoY, 194, 138);
            } else {
              drawContain(ctx, venueImg, W / 2 + 174, logoY, 210, 165);
            }
          } else {
            drawContain(ctx, crestImg, W / 2, logoY, 200, 190);
          }

          ctx.fillStyle = '#FDE68A';
          ctx.font = '800 26px system-ui, -apple-system, sans-serif';
          ctx.fillText('★ FELIZ CUMPLEAÑOS ★', W / 2, 435);

          ctx.fillStyle = '#FFFFFF';
          ctx.font = '900 58px system-ui, -apple-system, sans-serif';
          ctx.fillText('¡Feliz Cumpleaños!', W / 2, 515);

          ctx.fillStyle = '#FDE68A';
          ctx.font = '900 72px system-ui, -apple-system, sans-serif';
          ctx.fillText(cfg.name, W / 2, 625);

          ctx.fillStyle = '#E2E8F0';
          ctx.font = '500 32px system-ui, -apple-system, sans-serif';
          var lines = wrapLines(ctx, cfg.msg, W - 180);
          var ty = 720;
          for (var i = 0; i < lines.length; i++) {
            ctx.fillText(lines[i], W / 2, ty);
            ty += 48;
          }

          if (cfg.venueName) {
            var chipY = Math.max(ty + 30, 960);
            ctx.fillStyle = 'rgba(255,255,255,0.12)';
            var chipTxt = '🥋 Dojang ' + cfg.venueName;
            var chipW = Math.min(W - 140, Math.max(300, ctx.measureText(chipTxt).width + 64));
            roundRect(ctx, W / 2 - chipW / 2, chipY, chipW, 56, 28);
            ctx.fill();
            ctx.fillStyle = '#F8FAFC';
            ctx.font = '700 26px system-ui, -apple-system, sans-serif';
            ctx.fillText(chipTxt, W / 2, chipY + 37);
          }

          ctx.fillStyle = '#94A3B8';
          ctx.font = '700 24px system-ui, -apple-system, sans-serif';
          ctx.fillText(cfg.instructorName + ' · TAEKWON-DO CHUL HAK SAN · ITFU', W / 2, H - 96);

          var dataUrl = canvas.toDataURL('image/png');
          var a = document.createElement('a');
          a.href = dataUrl;
          a.download = 'cumpleanos_' + cfg.name.toLowerCase().replace(/[^a-z0-9]+/g, '_') + '.png';
          document.body.appendChild(a);
          a.click();
          a.remove();
        } catch (err) {
          if (note) {
            note.style.display = 'block';
            note.textContent = 'No se pudo generar la descarga automática en este navegador.';
          }
        } finally {
          btn.disabled = false;
          btn.textContent = '📥 Descargar imagen PNG (4:5)';
        }
      });
    })();
  `;

  return renderShell({
    title: 'Saludo de Cumpleaños',
    subtitle: 'Tarjeta digital oficial de Taekwon-Do Chul Hak San.',
    badge: 'Cumpleaños',
    kicker: isEs ? 'TAEKWON-DO CHUL HAK SAN · ITFU' : 'TAEKWON-DO CHUL HAK SAN · ITFU ARGENTINA',
    lang: isEs ? 'es-ES' : 'es-AR',
    instructorName: user.display_name,
    usted,
    darkPage: true,
    hideHero: true,
    bodyHtml,
    scriptJs
  });
}

function renderDojangPortalPage(user, groups, dojangs = [], openExam = null, openTorneo = null) {
  const usted = user.formal_address === 'usted';
  const isEs = user.currency === 'EUR';
  const slug = encodeURIComponent(user.public_slug || user.id);
  const base = `/f/${slug}`;
  const instructorDigits = String(user.phone || '').replace(/\D+/g, '');
  const waMsg = usted
    ? 'Hola, deseo realizar una consulta sobre las clases del Dojang CHUL HAK SAN.'
    : 'Hola, quiero hacer una consulta sobre las clases del Dojang CHUL HAK SAN.';
  const waHref = instructorDigits.length >= 8 ? `https://wa.me/${instructorDigits}?text=${encodeURIComponent(waMsg)}` : '';
  const dirBySede = new Map((dojangs || []).map((d) => [String(d.nombre || '').toLowerCase(), d.direccion || '']));

  const horariosHtml = groups.length
    ? groups
        .slice(0, 8)
        .map((g) => {
          const dir = dirBySede.get(String(g.sede || '').toLowerCase()) || '';
          return `<div class="kv-row"><span>${escHtml(g.sede)}${dir ? `<br><small>${escHtml(dir)}</small>` : ''}</span><strong>${escHtml(g.label)}</strong></div>`;
        })
        .join('')
    : `<div class="hint">${usted ? 'Horarios a confirmar directamente con su instructor.' : 'Horarios a confirmar directamente con tu instructor.'}</div>`;

  const bodyHtml = `
    <style>
      .portal-tabs { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; margin-bottom: 14px; background: #E2E8F0; padding: 4px; border-radius: 14px; }
      .portal-tab { border: 0; border-radius: 10px; padding: 11px 8px; font-weight: 800; font-size: 0.92rem; background: transparent; color: #334155; cursor: pointer; }
      .portal-tab.active { background: #080808; color: #FFFFFF; }
      .portal-panel { display: none; }
      .portal-panel.active { display: block; }
      .portal-link-card {
        display: flex; align-items: center; justify-content: space-between; gap: 10px;
        padding: 13px 14px; border-radius: 14px; border: 1.5px solid var(--border);
        background: var(--surface); color: var(--ink); text-decoration: none; font-weight: 800;
      }
      .portal-link-card.is-hero {
        background: #080808; color: #FFFFFF; border-color: #18181B; border-left: 4px solid var(--accent);
      }
      .portal-link-card small { display: block; font-weight: 500; font-size: 0.8rem; opacity: 0.78; margin-top: 2px; }
    </style>

    <div class="portal-tabs" role="tablist">
      <button type="button" class="portal-tab active" data-portal-tab="nuevo">Soy Nuevo</button>
      <button type="button" class="portal-tab" data-portal-tab="actual">Ya Entreno</button>
    </div>

    <section id="portal-panel-nuevo" class="portal-panel active">
      <div class="card form-stack">
        <a href="${base}/prueba" class="portal-link-card is-hero">
          <div>
            <span>Reservar Clase de Prueba</span>
            <small>${usted ? 'Elija sede y horario para su primer encuentro.' : 'Elegí sede y horario para probar tu primera clase.'}</small>
          </div>
          <span>›</span>
        </a>
        <a href="${base}/inscripcion" class="portal-link-card">
          <div>
            <span>Inscribirme al Dojang</span>
            <small>${isEs ? 'Ficha de alta oficial y RGPD.' : 'Completar ficha oficial de ingreso.'}</small>
          </div>
          <span>›</span>
        </a>
        ${
          waHref
            ? `<a href="${escHtml(waHref)}" target="_blank" rel="noopener" class="btn btn-wa" style="text-decoration:none;">Consultar por WhatsApp</a>`
            : ''
        }
      </div>

      <div class="card">
        <h3 style="margin:0 0 10px;font-size:0.96rem;">Sedes y Horarios</h3>
        <div class="kv-list">${horariosHtml}</div>
      </div>
    </section>

    <section id="portal-panel-actual" class="portal-panel">
      <div id="pv-gate" class="card form-stack">
        <div>
          <h3 style="margin:0 0 4px;font-size:1rem;">Acceso rápido para alumnos</h3>
          <p class="hint" style="margin:0;">${usted ? 'Ingrese su nombre y apellido para ver pedidos, inscripciones y actualización de ficha (sin contraseñas).' : 'Escribí tu nombre y apellido para entrar a pedidos, exámenes y actualizar tus datos (sin contraseñas).'}</p>
        </div>
        <form id="portal-verify-form" class="form-stack">
          <div class="field">
            <label for="pv-name">Nombre y Apellido del alumno *</label>
            <input id="pv-name" name="name" type="text" required minlength="3" autocomplete="name" placeholder="Ej. Gómez Lucía">
          </div>
          <div id="pv-feedback"></div>
          <button id="pv-submit" type="submit" class="btn btn-primary">Continuar</button>
        </form>
      </div>

      <div id="pv-unlocked" class="card form-stack" style="display:none;">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
          <strong id="pv-greeting" style="font-size:1rem;"></strong>
          <button type="button" id="pv-reset" class="btn btn-outline" style="width:auto;min-height:36px;padding:6px 12px;font-size:0.82rem;">Cambiar alumno</button>
        </div>
        <div id="pv-links" class="form-stack"></div>
      </div>
    </section>
  `;

  const scriptJs = `
    (function () {
      var base = ${JSON.stringify(base)};
      var hasExam = ${Boolean(openExam)};
      var examTitle = ${JSON.stringify(openExam?.evento || 'Examen Gup')};
      var hasTorneo = ${Boolean(openTorneo && !isEs)};
      var torneoTitle = ${JSON.stringify(openTorneo?.nombre || 'Torneo ITFU')};
      var usted = ${Boolean(usted)};
      var waHref = ${JSON.stringify(waHref)};

      var tabs = document.querySelectorAll('[data-portal-tab]');
      var pNuevo = document.getElementById('portal-panel-nuevo');
      var pActual = document.getElementById('portal-panel-actual');
      tabs.forEach(function (btn) {
        btn.addEventListener('click', function () {
          var t = btn.getAttribute('data-portal-tab');
          tabs.forEach(function (x) { x.classList.toggle('active', x === btn); });
          if (pNuevo) pNuevo.classList.toggle('active', t === 'nuevo');
          if (pActual) pActual.classList.toggle('active', t === 'actual');
        });
      });

      var form = document.getElementById('portal-verify-form');
      var nameInput = document.getElementById('pv-name');
      var fb = document.getElementById('pv-feedback');
      var submitBtn = document.getElementById('pv-submit');
      var gate = document.getElementById('pv-gate');
      var unlocked = document.getElementById('pv-unlocked');
      var greeting = document.getElementById('pv-greeting');
      var linksBox = document.getElementById('pv-links');

      function esc(s) {
        return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
      }

      if (form) {
        form.addEventListener('submit', async function (e) {
          e.preventDefault();
          var val = (nameInput.value || '').trim();
          fb.innerHTML = '';
          if (val.length < 3) {
            fb.innerHTML = '<div class="alert alert-err">' + (usted ? 'Ingrese al menos 3 letras de su nombre y apellido.' : 'Escribí al menos 3 letras de tu nombre y apellido.') + '</div>';
            return;
          }
          if (submitBtn) submitBtn.disabled = true;
          try {
            var res = await fetch(base + '/portal_verify', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ name: val })
            });
            var json = await res.json();
            if (!res.ok || !json.ok) {
              fb.innerHTML = '<div class="alert alert-err">' + esc(json.error || 'No se pudo verificar el nombre.') + '</div>';
              return;
            }
            var qs = '?alumno=' + encodeURIComponent(val);
            if (!json.found) {
              fb.innerHTML = '<div class="alert alert-info" style="margin-bottom:8px;">' +
                (usted
                  ? 'No encontramos ese nombre exacto en la lista activa. Verifique el apellido o envíe su ficha actualizada:'
                  : 'No encontramos ese nombre exacto en la lista activa. Revisá el apellido o tocá abajo para enviar tu ficha actualizada:') +
                '</div>' +
                '<a href="' + base + '/inscripcion' + qs + '" class="portal-link-card is-hero" style="margin-bottom:8px;"><div><span>Inscribirme / Actualizar mis datos</span><small>Se enviará a su instructor sin trabas.</small></div><span>›</span></a>' +
                (waHref ? '<a href="' + esc(waHref) + '" target="_blank" rel="noopener" class="btn btn-wa" style="text-decoration:none;">Consultar por WhatsApp</a>' : '');
              return;
            }

            var hi = (usted ? 'Bienvenido/a, ' : '¡Hola, ') + esc(json.greetingName || val) + '!';
            if (greeting) greeting.textContent = hi;
            var html = '' +
              '<a href="' + base + '/catalogo' + qs + '" class="portal-link-card is-hero"><div><span>Catálogo Dobok y Material</span><small>Guía de talles y pedidos del Dojang.</small></div><span>›</span></a>';
            if (hasExam) {
              html += '<a href="' + base + '/examen_form' + qs + '" class="portal-link-card"><div><span>Inscripción a Examen · ' + esc(examTitle) + '</span><small>Confirmar solicitud para convocados.</small></div><span>›</span></a>';
              html += '<a href="' + base + '/examen" class="portal-link-card"><div><span>Información del Examen</span><small>Fecha, sede y detalles.</small></div><span>›</span></a>';
            }
            if (hasTorneo) {
              html += '<a href="' + base + '/torneo_form' + qs + '" class="portal-link-card"><div><span>Inscripción a Torneo · ' + esc(torneoTitle) + '</span><small>Tul, Lucha y categoría.</small></div><span>›</span></a>';
            }
            html += '<a href="' + base + '/inscripcion' + qs + '" class="portal-link-card"><div><span>Actualizar Mis Datos</span><small>Cambió teléfono, dirección o contacto.</small></div><span>›</span></a>';
            if (linksBox) linksBox.innerHTML = html;
            if (gate) gate.style.display = 'none';
            if (unlocked) unlocked.style.display = 'flex';
          } catch (_) {
            fb.innerHTML = '<div class="alert alert-err">' + (usted ? 'Error de conexión. Intente nuevamente.' : 'Error de conexión. Intentá nuevamente.') + '</div>';
          } finally {
            if (submitBtn) submitBtn.disabled = false;
          }
        });
      }

      document.getElementById('pv-reset')?.addEventListener('click', function () {
        if (unlocked) unlocked.style.display = 'none';
        if (gate) gate.style.display = 'flex';
        fb.innerHTML = '';
        if (nameInput) nameInput.focus();
      });
    })();
  `;

  return renderShell({
    title: 'Portal del Dojang',
    subtitle: usted
      ? 'Elija la opción que necesita para comenzar o continuar su trámite.'
      : 'Elegí la opción que necesitás en segundos y sin contraseñas.',
    badge: 'Portal',
    kicker: isEs ? 'CHUL HAK SAN · ITFU' : 'CHUL HAK SAN · ITFU ARGENTINA',
    lang: isEs ? 'es-ES' : 'es-AR',
    instructorName: user.display_name,
    usted,
    bodyHtml,
    scriptJs
  });
}

function renderCuotasPage(user, groups, dojangs = [], dobokPrice = null) {
  const usted = user.formal_address === 'usted';
  const isEur = user.currency === 'EUR';
  const useFullCard = isEur || Boolean(String(user.payment_plans_json || '').trim());
  const dirBySede = new Map((dojangs || []).map((d) => [String(d.nombre || '').toLowerCase(), d.direccion || '']));

  const horariosHtml = groups.length
    ? groups
        .map((g) => {
          const dir = dirBySede.get(String(g.sede || '').toLowerCase()) || '';
          return `<div class="kv-row"><span>${escHtml(g.sede)}${dir ? `<br><small>${escHtml(dir)}</small>` : ''}</span><strong>${escHtml(g.label)}</strong></div>`;
        })
        .join('')
    : `<div class="hint">${usted ? 'Horarios a confirmar directamente con su instructor.' : 'Horarios a confirmar directamente con tu instructor.'}</div>`;

  if (!useFullCard) {
    const cuota = Number(user.cuota_default_ars ?? 35000);
    const bodyHtml = `
    <div class="card">
      <div class="hint">Cuota mensual de referencia</div>
      <div style="font-size:1.9rem;font-weight:900;color:#0F172A;margin:4px 0 8px;">${escHtml(fmtMoneyForUser(cuota, user))}</div>
      <p class="hint" style="margin:0;">Medios habilitados: Efectivo en el Dojang · Transferencia / Mercado Pago.</p>
    </div>

    <div class="card">
      <h3 style="margin:0 0 10px;">Sedes y Horarios activos</h3>
      <div class="kv-list">
        ${horariosHtml}
      </div>
    </div>

    <div class="alert alert-info">
      ${
        usted
          ? 'Consulte bonificaciones familiares o planes especiales directamente en el Dojang.'
          : 'Consultá bonificaciones familiares o planes especiales directamente en el Dojang.'
      }
    </div>
  `;

    return renderShell({
      title: 'Planes y Cuotas',
      subtitle: 'Cuota mensual y horarios de clase.',
      badge: 'Cuotas y horarios',
      kicker: 'CHUL HAK SAN · ITFU ARGENTINA',
      lang: 'es-AR',
      instructorName: user.display_name,
      usted,
      bodyHtml
    });
  }

  const plans = parsePaymentPlans(user, dobokPrice);
  const activePacks = plans.enabledPacks ? (plans.packs || []).filter((p) => p.active) : [];
  const activeAbonos = plans.enabledAbonos !== false ? (plans.abonos || []).filter((a) => a.active) : [];
  const mensualBase = Number((plans.abonos || []).find((a) => a.codigo === 'MENSUAL')?.precioInd || user.cuota_default_ars || 50);
  const canonicalSlug = user.public_slug || user.id;
  const instructorDigits = String(user.phone || '').replace(/\D+/g, '');
  const pruebaUrl = `/f/${encodeURIComponent(canonicalSlug)}/prueba`;
  const waMsg = usted
    ? 'Hola, deseo consultar sobre los planes y horarios del Dojang CHUL HAK SAN.'
    : 'Hola, quiero consultar sobre los planes y horarios del Dojang CHUL HAK SAN.';
  const waHref = instructorDigits.length >= 8 ? `https://wa.me/${instructorDigits}?text=${encodeURIComponent(waMsg)}` : '';

  const packsHtml = activePacks.length
    ? `<div class="card">
         <div class="chs-plan-sec">🎁 Packs Iniciales · Para quienes comienzan</div>
         <div class="pack-list">
           ${activePacks
             .map((p) => {
               const cls = p.promo ? 'pack-promo' : p.featured ? 'pack-featured' : '';
               const dobokNote =
                 !p.incluyeDobok && Number(plans.dobokPrice || 0) > 0
                   ? `<div class="pack-extra">Dobok Oficial ITFU aparte: ${escHtml(fmtMoneyForUser(plans.dobokPrice, user))}</div>`
                   : '';
               const famNote = plans.enabledFamilyDiscount
                 ? `<div class="pack-fam">👨‍👩‍👧 2° familiar: <strong>${escHtml(fmtMoneyForUser(p.precioFam2, user))}</strong> · 3°+ familiar: <strong>${escHtml(fmtMoneyForUser(p.precioFam3, user))}</strong></div>`
                 : '';
               return `
                 <div class="pack-card ${cls}">
                   ${p.badge ? `<span class="pack-tag">${escHtml(p.badge)}</span>` : ''}
                   <div class="pack-head">
                     <span class="pack-name">${escHtml(p.nombre)}</span>
                     <span class="pack-price">${escHtml(fmtMoneyForUser(p.precioInd, user))}</span>
                   </div>
                   <div class="pack-desc">${escHtml(p.descripcion)}</div>
                   ${dobokNote}
                   ${famNote}
                 </div>
               `;
             })
             .join('')}
         </div>
       </div>`
    : '';

  const abonosHtml = activeAbonos.length
    ? `<div class="card">
         <div class="chs-plan-sec">📅 Planes Mensuales y Abonos · Desde el 2° mes</div>
         <div class="abb-grid" style="grid-template-columns:repeat(${activeAbonos.length}, minmax(0, 1fr));">
           ${activeAbonos
             .map((a) => {
               const months = Math.max(1, Number(a.meses || 1));
               const perMonth = Math.round((Number(a.precioInd || 0) / months) * 100) / 100;
               const fullCost = mensualBase * months;
               const savings = months > 1 && fullCost > Number(a.precioInd || 0) ? Math.round((fullCost - Number(a.precioInd || 0)) * 100) / 100 : 0;
               return `
                 <div class="abb-box ${a.featured ? 'abb-featured' : ''}">
                   ${a.badge ? `<span class="abb-badge">${escHtml(a.badge)}</span>` : ''}
                   <div class="abb-title">${escHtml(a.nombre)}</div>
                   <div class="abb-sub">${escHtml(a.subtitulo || `${months} mes${months > 1 ? 'es' : ''}`)}</div>
                   <div class="abb-price">${escHtml(fmtMoneyForUser(a.precioInd, user))}</div>
                   ${months > 1 ? `<div class="abb-eq">${escHtml(fmtMoneyForUser(perMonth, user))}/mes</div>` : '<div class="abb-eq">Por mes</div>'}
                   ${savings > 0 ? `<span class="abb-save">Ahorro ${escHtml(fmtMoneyForUser(savings, user))}</span>` : ''}
                 </div>
               `;
             })
             .join('')}
         </div>
       </div>`
    : '';

  const famHtml =
    plans.enabledFamilyDiscount && activeAbonos.length
      ? `<div class="card">
           <div class="chs-plan-sec">👨‍👩‍👧 Descuento Familiar · Planes</div>
           <div class="fam-box">
             <div class="fam-row">
               <strong>2° Familiar</strong>
               <span>${activeAbonos.map((a) => `${escHtml(a.nombre)} ${escHtml(fmtMoneyForUser(a.precioFam2, user))}`).join(' · ')}</span>
             </div>
             <div class="fam-row">
               <strong>3°+ Familiar</strong>
               <span>${activeAbonos.map((a) => `${escHtml(a.nombre)} ${escHtml(fmtMoneyForUser(a.precioFam3, user))}`).join(' · ')}</span>
             </div>
           </div>
         </div>`
      : '';

  const matriculaHtml = plans.enabledMatricula
    ? `<div class="card">
         <div class="mat-box">
           <div class="mat-head">
             <strong style="color:#FDE68A;font-size:0.95rem;">📋 ${escHtml(plans.matriculaTitle || 'Matrícula / Inscripción anual')}</strong>
             ${Number(plans.matriculaAmount || 0) > 0 ? `<strong style="color:#FFFFFF;font-size:1.1rem;white-space:nowrap;">${escHtml(fmtMoneyForUser(plans.matriculaAmount, user))}</strong>` : ''}
           </div>
           ${plans.matriculaNote ? `<div class="hint" style="margin-top:5px;color:#E2E8F0;">${escHtml(plans.matriculaNote)}</div>` : ''}
         </div>
       </div>`
    : '';

  const bodyHtml = `
    ${packsHtml}
    ${abonosHtml}
    ${famHtml}
    ${matriculaHtml}

    <div class="card">
      <div class="chs-plan-sec">📍 Sedes, Horarios y Medios de Pago</div>
      <div class="kv-list" style="margin-bottom:10px;">
        ${horariosHtml}
      </div>
      <div class="alert alert-info">
        <strong>Medios de pago:</strong> ${escHtml(plans.paymentMethodsText)}
        ${plans.footerNote ? `<div style="margin-top:6px;">${escHtml(plans.footerNote)}</div>` : ''}
      </div>
    </div>

    <div class="cta-stack">
      <a href="${escHtml(pruebaUrl)}" class="btn btn-primary">🤝 Reservar Clase de Prueba</a>
      ${waHref ? `<a href="${escHtml(waHref)}" target="_blank" rel="noopener" class="btn btn-wa">💬 Escribir por WhatsApp</a>` : ''}
    </div>
  `;

  return renderShell({
    title: 'Packs Iniciales y Planes de Pago',
    subtitle: 'Taekwon-Do ITFU · Dojang CHUL HAK SAN',
    badge: 'Planes y Cuotas',
    kicker: isEur ? 'CHUL HAK SAN · ITFU' : 'CHUL HAK SAN · ITFU ARGENTINA',
    lang: isEur ? 'es-ES' : 'es-AR',
    instructorName: user.display_name,
    usted,
    darkPage: true,
    bodyHtml
  });
}

function renderCatalogoPage(user, groups, catalogData) {
  const usted = user.formal_address === 'usted';
  const isEur = user.currency === 'EUR' || catalogData?.currency === 'EUR';
  const showPrices = catalogData?.showPrices === true;
  const items = Array.isArray(catalogData?.items) ? catalogData.items : [];
  const instructorDigits = String(user.phone || '').replace(/\D+/g, '');
  const safeCatalogJson = JSON.stringify({ showPrices, isEur, items }).replace(/</g, '\\u003c');
  const dynamicCats = [...new Set(items.map((it) => it.categoria).filter(Boolean))];
  const baseOrder = isEur
    ? ['Dobok', 'Protecciones', 'Cinturones', 'Indumentaria', 'Accesorios']
    : ['Dobok', 'Indumentaria', 'Protecciones', 'Cinturones', 'Accesorios', 'Libretas'];
  const cats = ['Todos', ...baseOrder.filter((c) => dynamicCats.includes(c)), ...dynamicCats.filter((c) => !baseOrder.includes(c))];
  const t = (formal, informal) => (usted ? formal : informal);
  const defaultRgpdText = `Información básica sobre protección de datos (RGPD UE 2016/679): los datos recogidos sirven únicamente para gestionar la solicitud informativa de talles y disponibilidad con su instructor del Dojang Chul Hak San (${user.display_name || 'Instructor'}). Sin pagos ni venta online.`;
  const legalNotice = String(user.legal_notice_text || '').trim() || defaultRgpdText;

  const bodyHtml = `
    <style>
      .vf-head { display:flex; align-items:center; justify-content:space-between; gap:10px; margin:2px 0 10px; }
      .vf-head h2 { margin:0; font-size:1.12rem; font-weight:900; }
      .vf-head p { margin:2px 0 0; font-size:0.82rem; color:var(--muted); }
      .vf-search { width:100%; min-height:44px; padding:10px 14px; border:1px solid #CBD5E1; border-radius:999px; font-size:0.95rem; background:#fff; font-family:inherit; }
      .vf-search:focus { outline:2px solid var(--accent); border-color:var(--accent); }
      .vf-chips { display:flex; gap:6px; overflow-x:auto; padding:10px 0 4px; scrollbar-width:none; -webkit-overflow-scrolling:touch; }
      .vf-chips::-webkit-scrollbar { display:none; }
      .vf-chip { flex-shrink:0; border:1px solid #CBD5E1; border-radius:999px; padding:8px 14px; font-size:0.82rem; font-weight:800; background:#fff; color:#334155; cursor:pointer; font-family:inherit; min-height:38px; }
      .vf-chip.active { background:#080808; color:#fff; border-color:#080808; }
      .vf-chip.vf-size { background:#FEF3C7; color:#92400E; border-color:#F59E0B; }
      .vf-grid { display:grid; grid-template-columns:repeat(2, minmax(0, 1fr)); gap:10px; margin-top:10px; }
      @media (min-width: 540px) { .vf-grid { grid-template-columns:repeat(3, minmax(0, 1fr)); } }
      .vf-card { position:relative; background:#fff; border:1px solid var(--border); border-radius:16px; overflow:hidden; cursor:pointer; text-align:left; padding:0; font-family:inherit; display:flex; flex-direction:column; box-shadow:0 2px 10px rgba(15,23,42,0.05); min-width:0; }
      .vf-card:active { transform:scale(0.98); }
      .vf-card.featured { grid-column:1 / -1; flex-direction:row; align-items:stretch; }
      .vf-media { aspect-ratio:1 / 1; display:flex; align-items:center; justify-content:center; font-size:2.6rem; overflow:hidden; }
      .vf-media.has-img { background:#FFFFFF !important; padding:10px; border-bottom:1px solid #F1F5F9; }
      .vf-card.featured .vf-media { width:38%; aspect-ratio:auto; min-height:126px; font-size:3.2rem; flex-shrink:0; }
      .vf-card.featured .vf-media.has-img { border-bottom:0; border-right:1px solid #F1F5F9; }
      .vf-media img { width:100%; height:100%; max-height:150px; object-fit:contain; display:block; }
      .vf-body { padding:9px 10px 11px; display:flex; flex-direction:column; gap:3px; min-width:0; flex:1; }
      .vf-cat { font-size:0.66rem; font-weight:800; text-transform:uppercase; letter-spacing:0.05em; color:var(--muted); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
      .vf-name { font-size:0.88rem; font-weight:800; color:var(--ink); line-height:1.2; display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden; }
      .vf-meta { font-size:0.74rem; color:var(--muted); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; display:flex; align-items:center; gap:5px; }
      .vf-price { font-size:0.9rem; font-weight:900; color:var(--ink); margin-top:auto; padding-top:4px; }
      .vf-price.muted { color:var(--muted); font-weight:700; font-size:0.8rem; }
      .vf-incart { position:absolute; top:8px; right:8px; background:var(--accent); color:#fff; border-radius:999px; min-width:24px; height:24px; padding:0 7px; display:flex; align-items:center; justify-content:center; font-size:0.76rem; font-weight:900; box-shadow:0 2px 6px rgba(0,0,0,0.2); z-index:2; }
      .vf-empty { grid-column:1 / -1; text-align:center; padding:26px 12px; color:var(--muted); font-size:0.9rem; }
      .vf-bar { position:fixed; left:0; right:0; bottom:0; z-index:40; padding:10px 14px calc(10px + env(safe-area-inset-bottom)); background:rgba(248,250,252,0.94); backdrop-filter:blur(8px); border-top:1px solid var(--border); transform:translateY(110%); transition:transform 200ms ease; }
      .vf-bar.show { transform:translateY(0); }
      .vf-bar-btn { max-width:560px; margin:0 auto; width:100%; display:flex; align-items:center; justify-content:space-between; gap:10px; min-height:54px; padding:10px 16px; border:0; border-radius:14px; background:#080808; color:#fff; font-family:inherit; font-size:0.95rem; font-weight:800; cursor:pointer; }
      .vf-bar-btn .vf-bar-total { color:#FDE68A; }
      .vf-backdrop { position:fixed; inset:0; background:rgba(8,8,8,0.55); z-index:50; opacity:0; pointer-events:none; transition:opacity 180ms ease; }
      .vf-backdrop.open { opacity:1; pointer-events:auto; }
      .vf-sheet { position:fixed; left:0; right:0; bottom:0; z-index:60; max-height:88vh; overflow-y:auto; background:#fff; border-radius:20px 20px 0 0; padding:8px 16px calc(18px + env(safe-area-inset-bottom)); transform:translateY(105%); transition:transform 220ms ease; max-width:560px; margin:0 auto; box-shadow:0 -10px 30px rgba(0,0,0,0.18); }
      .vf-sheet.open { transform:translateY(0); }
      .vf-grip { width:44px; height:5px; border-radius:999px; background:#CBD5E1; margin:4px auto 10px; }
      .vf-sheet-top { display:flex; align-items:flex-start; justify-content:space-between; gap:10px; }
      .vf-close { width:38px; height:38px; border-radius:999px; border:1px solid var(--border); background:#F8FAFC; font-size:1.1rem; cursor:pointer; flex-shrink:0; }
      .vf-hero { border-radius:16px; height:150px; display:flex; align-items:center; justify-content:center; font-size:4.2rem; margin:8px 0 12px; position:relative; overflow:hidden; border:1px solid var(--border); }
      .vf-hero.has-img { background:#FFFFFF !important; height:190px; padding:10px; cursor:zoom-in; }
      .vf-hero img { width:100%; height:100%; object-fit:contain; display:block; }
      .vf-zoom-pill { position:absolute; right:10px; bottom:10px; background:rgba(8,8,8,0.75); color:#fff; border-radius:999px; padding:3px 9px; font-size:0.72rem; font-weight:800; }
      .vf-opt-grid { display:flex; flex-wrap:wrap; gap:8px; margin:6px 0 4px; }
      .vf-opt { min-height:44px; min-width:52px; padding:8px 12px; border-radius:12px; border:1px solid #CBD5E1; background:#fff; font-weight:800; font-size:0.86rem; color:var(--ink-2); cursor:pointer; font-family:inherit; display:inline-flex; align-items:center; gap:6px; }
      .vf-opt.try-gym { border-style:dashed; border-color:#B45309; color:#92400E; background:#FFFBEB; }
      .vf-opt.active { border-color:var(--accent); background:#FFF1F2; color:#991B1B; box-shadow:inset 0 0 0 1px var(--accent); border-style:solid; }
      .vf-opt small { display:block; font-weight:700; font-size:0.7rem; color:var(--muted); }
      .vf-dot { width:10px; height:10px; border-radius:50%; border:1px solid rgba(15,23,42,0.2); display:inline-block; flex-shrink:0; }
      .vf-dot-red { background:#ED3237; }
      .vf-dot-blue { background:#1D4ED8; }
      .vf-dots { display:inline-flex; align-items:center; gap:3px; }
      .vf-step { display:flex; align-items:center; gap:10px; }
      .vf-step button { width:44px; height:44px; border-radius:12px; border:1px solid #CBD5E1; background:#F8FAFC; font-size:1.2rem; font-weight:900; cursor:pointer; }
      .vf-step span { min-width:26px; text-align:center; font-weight:900; font-size:1.05rem; }
      .vf-label { font-size:0.8rem; font-weight:800; color:var(--ink-2); margin-top:10px; }
      .vf-line { display:flex; align-items:center; justify-content:space-between; gap:8px; padding:10px 0; border-bottom:1px solid #F1F5F9; }
      .vf-line-main { min-width:0; flex:1; }
      .vf-line-name { font-weight:800; font-size:0.88rem; }
      .vf-line-sub { font-size:0.76rem; color:var(--muted); }
      .vf-line .vf-step button { width:36px; height:36px; font-size:1rem; border-radius:10px; }
      .vf-calc-grid { display:grid; grid-template-columns:1fr 1fr; gap:10px; margin-top:12px; }
      @media (max-width: 460px) { .vf-calc-grid { grid-template-columns:1fr; } }
      .vf-calc-box { background:#F8FAFC; border:1px solid var(--border); border-radius:14px; padding:11px; display:flex; flex-direction:column; gap:6px; }
      .vf-calc-box label { font-size:0.8rem; font-weight:800; color:var(--ink-2); }
      .vf-calc-box input { width:100%; min-height:42px; padding:8px 10px; border:1px solid #CBD5E1; border-radius:10px; font-size:0.95rem; background:#fff; }
      .vf-calc-res { font-size:0.82rem; font-weight:800; color:#92400E; background:#FEF3C7; padding:5px 9px; border-radius:8px; }
      .vf-size-details { margin-top:12px; border:1px solid var(--border); border-radius:12px; padding:10px 12px; background:#fff; }
      .vf-size-details summary { font-size:0.84rem; font-weight:800; cursor:pointer; color:var(--ink); }
      .vf-size-tbl { width:100%; border-collapse:collapse; font-size:0.76rem; margin-top:8px; }
      .vf-size-tbl th { background:#080808; color:#fff; text-align:left; padding:6px 7px; }
      .vf-size-tbl td { padding:6px 7px; border-bottom:1px solid var(--border); }
      .vf-inline-calc { display:flex; gap:8px; align-items:center; flex-wrap:wrap; margin:6px 0; background:#F8FAFC; border:1px solid var(--border); border-radius:12px; padding:8px 10px; }
      .vf-inline-calc input { width:104px; min-height:40px; padding:6px 10px; border:1px solid #CBD5E1; border-radius:10px; font-size:0.95rem; background:#fff; }
      .vf-reassure { background:#DCFCE7; color:#14532D; border-radius:10px; padding:8px 10px; font-size:0.82rem; font-weight:700; margin-top:8px; }
      .vf-rgpd-box { background:#F8FAFC; border:1px solid var(--border); border-radius:10px; padding:10px; font-size:0.76rem; color:var(--ink-2); line-height:1.4; }
      .vf-img-modal { position:fixed; inset:0; z-index:80; background:rgba(8,8,8,0.86); display:none; align-items:center; justify-content:center; padding:18px; }
      .vf-img-modal.open { display:flex; }
      .vf-img-box { background:#fff; border-radius:18px; padding:14px; max-width:420px; width:100%; text-align:center; }
      .vf-img-box img { width:100%; max-height:65vh; object-fit:contain; border-radius:10px; background:#fff; }
      body.vf-lock { overflow:hidden; }
    </style>

    <div class="vf-head">
      <div>
        <h2>${escHtml(t('Material oficial CHS', 'Material oficial CHS'))}</h2>
        <p>${escHtml(t('Toque un artículo para elegir talle y cantidad.', 'Tocá un artículo para elegir talle y cantidad.'))}</p>
      </div>
      <span class="badge badge-red">${isEur ? 'EUR € · Fujimae' : 'ARS $'}</span>
    </div>
    <input id="cat-search" class="vf-search" type="search" placeholder="${isEur ? 'Buscar: Dobok, casco, guantes, botines…' : 'Buscar: Dobok, bucal, protecciones…'}" aria-label="Buscar artículo">
    <div id="cat-chips" class="vf-chips">
      ${cats
        .map((c, i) => `<button type="button" class="vf-chip cat-chip${i === 0 ? ' active' : ''}" data-cat="${escHtml(c)}">${escHtml(c)}</button>`)
        .join('')}
      ${isEur ? '<button type="button" class="vf-chip vf-size" id="vf-size-btn">📏 Guía de talles Fujimae</button>' : ''}
    </div>

    <div id="cat-list" class="vf-grid" aria-live="polite"></div>
    <div id="cat-result"></div>
    <div style="height:84px;"></div>

    <div id="vf-bar" class="vf-bar">
      <button type="button" class="vf-bar-btn" id="vf-bar-btn">
        <span>🧾 <span id="cat-cart-count">0 ítems</span></span>
        <span class="vf-bar-total" id="vf-bar-total"></span>
        <span>${escHtml(t('Ver pedido', 'Ver pedido'))} →</span>
      </button>
    </div>

    <div id="vf-backdrop" class="vf-backdrop"></div>

    <section id="vf-item-sheet" class="vf-sheet" role="dialog" aria-modal="true" aria-label="Detalle del artículo">
      <div class="vf-grip"></div>
      <div id="vf-item-body"></div>
    </section>

    <section id="vf-size-sheet" class="vf-sheet" role="dialog" aria-modal="true" aria-label="Guía de talles Fujimae">
      <div class="vf-grip"></div>
      <div class="vf-sheet-top">
        <div><strong style="font-size:1.05rem;">📏 Calculador &amp; Guía de Talles Fujimae</strong>
          <div class="hint">${escHtml(t('Ingrese sus medidas para orientar el talle. Si duda, elija "A probar en el Dojang".', 'Ingresá tus medidas para ver el talle recomendado. Si dudás, elegí "A probar en el Dojang".'))}</div></div>
        <button type="button" class="vf-close" data-close="1" aria-label="Cerrar">✕</button>
      </div>
      <div class="vf-calc-grid">
        <div class="vf-calc-box">
          <label for="cat-height-cm">🥋 Altura descalzo (cm) → Dobok</label>
          <input id="cat-height-cm" type="number" inputmode="numeric" min="90" max="220" placeholder="Ej. 165">
          <div id="cat-height-out" class="vf-calc-res">${escHtml(t('Ingrese altura (90-210 cm)', 'Ingresá altura (90-210 cm)'))}</div>
          <button type="button" id="vf-apply-dobok" class="btn btn-dark" style="min-height:38px;padding:7px 12px;font-size:0.84rem;display:none;">Aplicar al Dobok →</button>
        </div>
        <div class="vf-calc-box">
          <label for="cat-head-cm">🛡️ Contorno cabeza (cm) → Casco</label>
          <input id="cat-head-cm" type="number" inputmode="numeric" min="44" max="68" placeholder="Ej. 56">
          <div id="cat-head-out" class="vf-calc-res">Sobre las cejas y orejas</div>
        </div>
        <div class="vf-calc-box">
          <label for="cat-hand-cm">🥊 Contorno mano (cm) → Guantes</label>
          <input id="cat-hand-cm" type="number" inputmode="decimal" step="0.5" min="13" max="28" placeholder="Ej. 19">
          <div id="cat-hand-out" class="vf-calc-res">Rodeando nudillos (sin pulgar)</div>
        </div>
        <div class="vf-calc-box">
          <label for="cat-shoe-eu">🦶 Número calzado (EU) → Botines</label>
          <input id="cat-shoe-eu" type="number" inputmode="numeric" min="25" max="50" placeholder="Ej. 40">
          <div id="cat-shoe-out" class="vf-calc-res">Talle europeo estándar</div>
        </div>
      </div>

      <details class="vf-size-details">
        <summary>Tablas oficiales Fujimae (Dobok y Protecciones ITF)</summary>
        <table class="vf-size-tbl">
          <thead><tr><th>Dobok</th><th>Altura</th><th>Referencia</th></tr></thead>
          <tbody>
            <tr><td><strong>0000 – 0</strong></td><td>100 – 130 cm</td><td>Infantiles</td></tr>
            <tr><td><strong>1 · 2 · 2.5</strong></td><td>140 · 150 · 155 cm</td><td>Pre-cadetes / Cadetes</td></tr>
            <tr><td><strong>3 · 3.5 · 4 · 4.5 · 5</strong></td><td>160 – 180 cm</td><td>Juveniles y Adultos</td></tr>
            <tr><td><strong>5.5 · 6 · 6.5 · 7</strong></td><td>185 – 200 cm</td><td>Adultos altos</td></tr>
          </tbody>
        </table>
        <table class="vf-size-tbl" style="margin-top:8px;">
          <thead><tr><th>Protección Fujimae</th><th>Medidas oficiales</th></tr></thead>
          <tbody>
            <tr><td><strong>Casco</strong></td><td>XS (&lt;52cm) · S (52–55) · M (55–58) · L (58–61) · XL (61–64)</td></tr>
            <tr><td><strong>Guantes ITF</strong></td><td>XS (16–17cm) · S (17–18) · M (18–20) · L (20–23) · XL (23–25)</td></tr>
            <tr><td><strong>Botines ITF</strong></td><td>S (36–38 EU) · M (39–41) · L (42–43) · XL (44–46)</td></tr>
          </tbody>
        </table>
      </details>
    </section>

    <section id="vf-cart-sheet" class="vf-sheet" role="dialog" aria-modal="true" aria-label="Pedido">
      <div class="vf-grip"></div>
      <div class="vf-sheet-top">
        <div><strong style="font-size:1.05rem;">${escHtml(t('Su solicitud de material', 'Tu pedido de equipo'))}</strong>
          <div class="hint" id="vf-cart-hint"></div></div>
        <button type="button" class="vf-close" data-close="1" aria-label="Cerrar">✕</button>
      </div>
      ${isEur ? '<div class="vf-reassure">✓ Sin pago online · Confirmamos talles y disponibilidad en el Dojang</div>' : ''}
      <div id="cat-cart-summary" style="margin:8px 0 12px;"></div>
      <div id="vf-cart-result"></div>
      <form id="chs-catalogo-form" class="form-stack">
        <div class="field">
          <label for="co-name">${t('Nombre y apellido del practicante *', 'Nombre y apellido *')}</label>
          <input id="co-name" name="allievo" type="text" required autocomplete="name" placeholder="${t('Nombre completo del alumno', 'Tu nombre completo')}">
        </div>
        <div class="grid-2">
          <div class="field">
            <label for="co-grupo">Sede / Turno *</label>
            <select id="co-grupo" name="grupoSel">
              ${renderGroupOptions(groups)}
            </select>
          </div>
          <div class="field">
            <label for="co-tel">WhatsApp / Teléfono *</label>
            <input id="co-tel" name="telefono" type="tel" required autocomplete="tel" placeholder="${isEur ? 'Ej. +34 612 345 678' : '+54 9 261 ...'}">
          </div>
        </div>
        <div class="field">
          <label for="co-notes">Observaciones / Altura o talle aproximado</label>
          <textarea id="co-notes" name="notas" placeholder="Ej. Mide 1,62 m · Retira en clase del martes"></textarea>
        </div>
        ${
          isEur
            ? `<div class="vf-rgpd-box">${escHtml(legalNotice)}</div>
               <label class="check-row"><input type="checkbox" id="co-rgpd" required><span>Confirmo la solicitud informativa y acepto el tratamiento de datos (RGPD). *</span></label>`
            : ''
        }
        <button id="cat-submit-btn" type="submit" class="btn btn-primary" disabled>
          ${t('Enviar Solicitud de Material', 'Enviar Pedido al Dojang')}
        </button>
      </form>
    </section>

    <div id="vf-img-modal" class="vf-img-modal" role="dialog" aria-modal="true">
      <div class="vf-img-box">
        <img id="vf-img-src" src="" alt="Vista ampliada">
        <div id="vf-img-title" style="font-weight:800;font-size:0.95rem;margin:8px 0 10px;"></div>
        <button type="button" id="vf-img-close" class="btn btn-dark" style="min-height:42px;">Cerrar</button>
      </div>
    </div>
  `;

  const scriptJs = `
    (function(){
      var BOOT = ${safeCatalogJson};
      var USTED = ${usted ? 'true' : 'false'};
      var IS_EUR = !!BOOT.isEur;
      var INST_PHONE = ${JSON.stringify(instructorDigits)};
      var INST_NAME = ${JSON.stringify(String(user.display_name || 'Instructor'))};
      var items = BOOT.items || [];
      var showPrices = !!BOOT.showPrices;
      var activeCat = 'Todos';
      var query = '';
      var recommendedSize = '';
      var cart = {}; // key: itemId + '::' + variante -> { catalogId, nombre, variante, qty, precioPublicoARS }
      var SIZE_SUFFIX = new RegExp('\\\\s+T\\\\d+(?:[.,]\\\\d+)?$', 'i');

      function esc(s) {
        return String(s == null ? '' : s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
      }
      function money(n) {
        if (n === null || n === undefined) return 'A consultar';
        if (IS_EUR) {
          return Number(n || 0).toLocaleString('es-ES', { minimumFractionDigits: 0, maximumFractionDigits: 2 }) + ' €';
        }
        return '$ ' + Math.round(Number(n || 0)).toLocaleString('es-AR');
      }
      function visualFor(p) {
        var n = (p.nombre + ' ' + (p.subcategoria || '')).toLowerCase();
        var c = String(p.categoria || '');
        var pick = function(e, bg){ return { e: e, bg: bg }; };
        if (c === 'Dobok' || n.indexOf('dobok') >= 0) return pick('🥋', 'linear-gradient(150deg,#F8FAFC,#E2E8F0)');
        if (n.indexOf('casco') >= 0 || n.indexOf('cabez') >= 0) return pick('⛑️', 'linear-gradient(150deg,#FEE2E2,#FECACA)');
        if (n.indexOf('guante') >= 0 || n.indexOf('mano') >= 0) return pick('🥊', 'linear-gradient(150deg,#FEE2E2,#FCA5A5)');
        if (n.indexOf('pie') >= 0 || n.indexOf('botin') >= 0 || n.indexOf('calza') >= 0) return pick('🦶', 'linear-gradient(150deg,#DBEAFE,#BFDBFE)');
        if (n.indexOf('bucal') >= 0) return pick('🦷', 'linear-gradient(150deg,#F1F5F9,#E2E8F0)');
        if (n.indexOf('tibia') >= 0 || n.indexOf('canill') >= 0 || n.indexOf('pierna') >= 0) return pick('🦵', 'linear-gradient(150deg,#DBEAFE,#93C5FD)');
        if (n.indexOf('pechera') >= 0 || n.indexOf('pecho') >= 0 || n.indexOf('peto') >= 0 || n.indexOf('inguinal') >= 0 || n.indexOf('coquilla') >= 0 || c === 'Protecciones') return pick('🛡️', 'linear-gradient(150deg,#FEF3C7,#FDE68A)');
        if (c === 'Cinturones' || n.indexOf('cintur') >= 0) return pick('🎗️', 'linear-gradient(150deg,#FEF9C3,#FDE047)');
        if (c === 'Libretas' || n.indexOf('libreta') >= 0) return pick('📘', 'linear-gradient(150deg,#E0E7FF,#C7D2FE)');
        if (n.indexOf('campera') >= 0 || n.indexOf('buzo') >= 0 || n.indexOf('chaqueta') >= 0) return pick('🧥', 'linear-gradient(150deg,#F1F5F9,#CBD5E1)');
        if (c === 'Indumentaria' || n.indexOf('remera') >= 0 || n.indexOf('camiseta') >= 0) return pick('👕', 'linear-gradient(150deg,#ECFDF5,#A7F3D0)');
        if (n.indexOf('bolso') >= 0 || n.indexOf('mochila') >= 0) return pick('🎒', 'linear-gradient(150deg,#F5F3FF,#DDD6FE)');
        return pick('🏷️', 'linear-gradient(150deg,#F8FAFC,#E2E8F0)');
      }
      function colorDotsHtml(colors) {
        if (!Array.isArray(colors) || colors.length < 2) return '';
        return '<span class="vf-dots">' + colors.map(function(c){
          var cls = /rojo/i.test(c) ? 'vf-dot-red' : 'vf-dot-blue';
          return '<span class="vf-dot ' + cls + '" title="' + esc(c) + '"></span>';
        }).join('') + '</span>';
      }

      // Agrupa artículos que solo cambian de talle (ej. "Dobok ... T1".."T10") en una sola tarjeta.
      var products = [];
      (function buildProducts(){
        var byKey = {};
        items.forEach(function(it){
          var vars = (it.variantes && it.variantes.length) ? it.variantes.slice() : ['Único'];
          vars.sort(function(a, b){
            var ap = /probar/i.test(a) ? 0 : 1;
            var bp = /probar/i.test(b) ? 0 : 1;
            return ap - bp;
          });
          var base = String(it.nombre || '').replace(SIZE_SUFFIX, '').trim() || it.nombre;
          var grouped = base !== it.nombre;
          var key = grouped ? (it.categoria + '|' + base) : ('id|' + it.id);
          if (!byKey[key]) {
            byKey[key] = {
              key: key,
              nombre: base,
              categoria: it.categoria,
              subcategoria: it.subcategoria || '',
              notas: it.notas || '',
              imageUrl: it.imageUrl || '',
              colors: Array.isArray(it.colors) ? it.colors : [],
              options: []
            };
            products.push(byKey[key]);
          }
          vars.forEach(function(v){
            byKey[key].options.push({ label: v, itemId: it.id, itemName: it.nombre, precio: it.precioPublicoARS });
          });
        });
        products.forEach(function(p, i){
          p.idx = i;
          var prices = p.options.map(function(o){ return Number(o.precio || 0); }).filter(function(x){ return x > 0; });
          p.minPrice = prices.length ? Math.min.apply(null, prices) : null;
          p.maxPrice = prices.length ? Math.max.apply(null, prices) : null;
          p.vis = visualFor(p);
        });
      })();

      function qtyForProduct(p) {
        var total = 0;
        var seenIds = {};
        p.options.forEach(function(o){ seenIds[o.itemId] = true; });
        Object.keys(cart).forEach(function(k){
          var e = cart[k];
          if (e && e.qty > 0 && seenIds[e.catalogId]) total += e.qty;
        });
        return total;
      }
      function cartEntries() {
        return Object.keys(cart).map(function(k){ return cart[k]; }).filter(function(e){ return e && e.qty > 0; });
      }
      function priceLabel(p) {
        if (!showPrices || p.minPrice === null) return '<div class="vf-price muted">A consultar</div>';
        var txt = p.minPrice === p.maxPrice ? money(p.minPrice) : ('desde ' + money(p.minPrice));
        return '<div class="vf-price">' + esc(txt) + '</div>';
      }

      var backdrop = document.getElementById('vf-backdrop');
      var openSheetEl = null;
      function openSheet(id) {
        if (openSheetEl) openSheetEl.classList.remove('open');
        openSheetEl = document.getElementById(id);
        if (!openSheetEl) return;
        openSheetEl.classList.add('open');
        openSheetEl.scrollTop = 0;
        backdrop.classList.add('open');
        document.body.classList.add('vf-lock');
      }
      function closeSheet() {
        if (openSheetEl) openSheetEl.classList.remove('open');
        openSheetEl = null;
        backdrop.classList.remove('open');
        document.body.classList.remove('vf-lock');
      }
      var imgModal = document.getElementById('vf-img-modal');
      function openImgZoom(src, title) {
        if (!src || !imgModal) return;
        document.getElementById('vf-img-src').src = src;
        document.getElementById('vf-img-title').textContent = title || '';
        imgModal.classList.add('open');
      }
      function closeImgZoom() {
        if (imgModal) imgModal.classList.remove('open');
      }
      if (imgModal) {
        imgModal.addEventListener('click', function(e){ if (e.target === imgModal) closeImgZoom(); });
        document.getElementById('vf-img-close').addEventListener('click', closeImgZoom);
      }

      backdrop.addEventListener('click', closeSheet);
      document.addEventListener('keydown', function(e){ if (e.key === 'Escape') { closeImgZoom(); closeSheet(); } });
      document.querySelectorAll('[data-close]').forEach(function(b){ b.addEventListener('click', closeSheet); });

      function recommendDobokSize(cm) {
        if (cm <= 104) return '0000 (100cm)';
        if (cm <= 114) return '000 (110cm)';
        if (cm <= 124) return '00 (120cm)';
        if (cm <= 134) return '0 (130cm)';
        if (cm <= 144) return '1 (140cm)';
        if (cm <= 152) return '2 (150cm)';
        if (cm <= 157) return '2.5 (155cm)';
        if (cm <= 162) return '3 (160cm)';
        if (cm <= 167) return '3.5 (165cm)';
        if (cm <= 172) return '4 (170cm)';
        if (cm <= 177) return '4.5 (175cm)';
        if (cm <= 182) return '5 (180cm)';
        if (cm <= 187) return '5.5 (185cm)';
        if (cm <= 192) return '6 (190cm)';
        if (cm <= 197) return '6.5 (195cm)';
        return '7 (200cm)';
      }

      function renderList() {
        var listEl = document.getElementById('cat-list');
        if (!listEl) return;
        var q = query.trim().toLowerCase();
        var filtered = products.filter(function(p){
          if (activeCat !== 'Todos' && p.categoria !== activeCat) return false;
          if (!q) return true;
          var hay = p.nombre + ' ' + p.subcategoria + ' ' + p.categoria + ' ' + p.notas + ' ' + p.options.map(function(o){ return o.label; }).join(' ');
          return hay.toLowerCase().indexOf(q) >= 0;
        });
        if (!filtered.length) {
          listEl.innerHTML = '<div class="vf-empty">No encontramos artículos con ese filtro.</div>';
          return;
        }
        var featuredDone = false;
        listEl.innerHTML = filtered.map(function(p){
          var featured = !featuredDone && !q && activeCat === 'Todos' && p.categoria === 'Dobok';
          if (featured) featuredDone = true;
          var inCart = qtyForProduct(p);
          var metaTxt = p.options.length > 1 ? (p.options.length + ' talles / opciones') : esc(p.options[0].label);
          var mediaHtml = p.imageUrl
            ? '<div class="vf-media has-img"><img src="' + esc(p.imageUrl) + '" alt="' + esc(p.nombre) + '" loading="lazy"></div>'
            : '<div class="vf-media" style="background:' + p.vis.bg + ';">' + p.vis.e + '</div>';
          return '<button type="button" class="vf-card' + (featured ? ' featured' : '') + '" data-p="' + p.idx + '">' +
            (inCart ? '<span class="vf-incart">' + inCart + '</span>' : '') +
            mediaHtml +
            '<div class="vf-body">' +
              '<div class="vf-cat">' + esc(p.subcategoria && p.subcategoria !== p.categoria ? p.subcategoria : p.categoria) + '</div>' +
              '<div class="vf-name">' + esc(p.nombre) + '</div>' +
              '<div class="vf-meta">' + colorDotsHtml(p.colors) + '<span>' + metaTxt + '</span></div>' +
              priceLabel(p) +
            '</div>' +
          '</button>';
        }).join('');
        listEl.querySelectorAll('.vf-card').forEach(function(card){
          card.addEventListener('click', function(){ openItem(Number(card.getAttribute('data-p'))); });
        });
      }

      function findRecommendedOption(p) {
        if (!recommendedSize || p.categoria !== 'Dobok') return -1;
        for (var i = 0; i < p.options.length; i++) {
          if (p.options[i].label === recommendedSize) return i;
        }
        return -1;
      }

      function openItem(idx) {
        var p = products[idx];
        if (!p) return;
        var sel = findRecommendedOption(p);
        if (sel < 0) sel = 0;
        var pickedColor = (Array.isArray(p.colors) && p.colors.length) ? p.colors[0] : '';
        var qty = 1;
        var box = document.getElementById('vf-item-body');
        function draw() {
          var opt = p.options[sel];
          var colorsHtml = (Array.isArray(p.colors) && p.colors.length > 1)
            ? '<div class="vf-label">Color</div><div class="vf-opt-grid">' +
                p.colors.map(function(c){
                  var dot = '<span class="vf-dot ' + (/rojo/i.test(c) ? 'vf-dot-red' : 'vf-dot-blue') + '"></span>';
                  return '<button type="button" class="vf-opt' + (c === pickedColor ? ' active' : '') + '" data-c="' + esc(c) + '">' + dot + esc(c) + '</button>';
                }).join('') + '</div>'
            : '';
          var optsHtml = p.options.length > 1
            ? '<div class="vf-label">' + (p.categoria === 'Dobok' ? 'Talle' : 'Talle / Opción') + '</div><div class="vf-opt-grid">' +
                p.options.map(function(o, i){
                  var isTry = /probar/i.test(o.label);
                  var pr = showPrices && p.minPrice !== p.maxPrice && o.precio ? '<small>' + esc(money(o.precio)) + '</small>' : '';
                  return '<button type="button" class="vf-opt' + (isTry ? ' try-gym' : '') + (i === sel ? ' active' : '') + '" data-o="' + i + '">' + esc(o.label) + pr + '</button>';
                }).join('') + '</div>'
            : '';
          var inlineDobokHtml = (p.categoria === 'Dobok' && IS_EUR)
            ? '<div class="vf-label">Calcular talle por altura (cm)</div>' +
              '<div class="vf-inline-calc">' +
                '<input id="vf-inline-h" type="number" inputmode="numeric" min="90" max="220" placeholder="Ej. 165">' +
                '<span id="vf-inline-rec" class="hint" style="font-weight:700;color:#92400E;">' +
                  (recommendedSize ? ('✓ Talle recomendado: ' + esc(recommendedSize)) : 'Ingresá tu altura descalzo') +
                '</span>' +
              '</div>'
            : '';
          var recHint = (p.categoria === 'Dobok' && !IS_EUR && recommendedSize && findRecommendedOption(p) >= 0)
            ? '<div class="hint" style="margin-top:4px;color:#92400E;">📏 Talle recomendado según altura: <strong>' + esc(recommendedSize) + '</strong></div>'
            : '';
          var priceTxt = showPrices && opt.precio ? money(opt.precio) : 'A consultar con el instructor';
          var fullVar = pickedColor ? (opt.label + ' · ' + pickedColor) : opt.label;
          var key = opt.itemId + '::' + fullVar;
          var already = cart[key] ? cart[key].qty : 0;
          var heroHtml = p.imageUrl
            ? '<div class="vf-hero has-img" id="vf-hero-zoom"><img src="' + esc(p.imageUrl) + '" alt="' + esc(p.nombre) + '"><span class="vf-zoom-pill">🔍 Ampliar</span></div>'
            : '<div class="vf-hero" style="background:' + p.vis.bg + ';">' + p.vis.e + '</div>';
          box.innerHTML =
            '<div class="vf-sheet-top">' +
              '<div style="min-width:0;"><div class="vf-cat">' + esc(p.categoria + (p.subcategoria && p.subcategoria !== p.categoria ? ' · ' + p.subcategoria : '')) + '</div>' +
              '<strong style="font-size:1.08rem;display:block;line-height:1.25;">' + esc(p.nombre) + '</strong></div>' +
              '<button type="button" class="vf-close" id="vf-item-close" aria-label="Cerrar">✕</button>' +
            '</div>' +
            heroHtml +
            (p.notas ? '<div class="hint" style="margin-bottom:6px;">' + esc(p.notas) + '</div>' : '') +
            colorsHtml + inlineDobokHtml + optsHtml + recHint +
            '<div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-top:14px;">' +
              '<div><div class="vf-label" style="margin-top:0;">Cantidad</div>' +
                '<div class="vf-step"><button type="button" id="vf-q-minus" aria-label="Restar">−</button><span id="vf-q">' + qty + '</span><button type="button" id="vf-q-plus" aria-label="Sumar">+</button></div></div>' +
              '<div style="text-align:right;"><div class="vf-label" style="margin-top:0;">Precio</div><strong style="font-size:1.05rem;">' + esc(priceTxt) + '</strong></div>' +
            '</div>' +
            (already ? '<div class="hint" style="margin-top:8px;">Ya en el pedido: ' + already + ' × ' + esc(fullVar) + '</div>' : '') +
            '<button type="button" class="btn btn-primary" id="vf-add" style="margin-top:14px;">Agregar al pedido</button>';
          var zoomEl = document.getElementById('vf-hero-zoom');
          if (zoomEl && p.imageUrl) zoomEl.addEventListener('click', function(){ openImgZoom(p.imageUrl, p.nombre); });
          box.querySelectorAll('.vf-opt[data-c]').forEach(function(b){
            b.addEventListener('click', function(){ pickedColor = b.getAttribute('data-c') || ''; draw(); });
          });
          box.querySelectorAll('.vf-opt[data-o]').forEach(function(b){
            b.addEventListener('click', function(){ sel = Number(b.getAttribute('data-o')); draw(); });
          });
          var inH = document.getElementById('vf-inline-h');
          if (inH) {
            inH.addEventListener('input', function(){
              var cm = Number(inH.value || 0);
              var recEl = document.getElementById('vf-inline-rec');
              if (!cm || cm < 90 || cm > 220) {
                if (recEl) recEl.textContent = 'Ingresá tu altura descalzo (90-220 cm)';
                return;
              }
              recommendedSize = recommendDobokSize(cm);
              var idxRec = findRecommendedOption(p);
              if (idxRec >= 0) {
                sel = idxRec;
                box.querySelectorAll('.vf-opt[data-o]').forEach(function(b){
                  b.classList.toggle('active', Number(b.getAttribute('data-o')) === sel);
                });
              }
              if (recEl) recEl.textContent = '✓ Talle recomendado: ' + recommendedSize;
            });
          }
          document.getElementById('vf-item-close').addEventListener('click', closeSheet);
          document.getElementById('vf-q-minus').addEventListener('click', function(){ qty = Math.max(1, qty - 1); document.getElementById('vf-q').textContent = qty; });
          document.getElementById('vf-q-plus').addEventListener('click', function(){ qty = Math.min(20, qty + 1); document.getElementById('vf-q').textContent = qty; });
          document.getElementById('vf-add').addEventListener('click', function(){
            var o = p.options[sel];
            var vLabel = pickedColor ? (o.label + ' · ' + pickedColor) : o.label;
            var k = o.itemId + '::' + vLabel;
            var cur = cart[k] ? cart[k].qty : 0;
            cart[k] = { catalogId: o.itemId, nombre: o.itemName, variante: vLabel, qty: Math.min(20, cur + qty), precioPublicoARS: o.precio };
            closeSheet();
            renderList();
            updateCartUI();
            var bar = document.getElementById('vf-bar-btn');
            if (bar && bar.animate) bar.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.04)' }, { transform: 'scale(1)' }], { duration: 260 });
          });
        }
        draw();
        openSheet('vf-item-sheet');
      }

      function setQty(key, delta) {
        var e = cart[key];
        if (!e) return;
        e.qty = Math.max(0, Math.min(20, e.qty + delta));
        if (!e.qty) delete cart[key];
        renderList();
        updateCartUI();
        if (!cartEntries().length) closeSheet();
      }

      function updateCartUI() {
        var entries = cartEntries();
        var totalQty = entries.reduce(function(acc, e){ return acc + e.qty; }, 0);
        var total = entries.reduce(function(acc, e){ return acc + (Number(e.precioPublicoARS || 0) * e.qty); }, 0);
        var countEl = document.getElementById('cat-cart-count');
        var totEl = document.getElementById('vf-bar-total');
        var bar = document.getElementById('vf-bar');
        var btnEl = document.getElementById('cat-submit-btn');
        var sumEl = document.getElementById('cat-cart-summary');
        var hintEl = document.getElementById('vf-cart-hint');
        if (countEl) countEl.textContent = totalQty + (totalQty === 1 ? ' ítem' : ' ítems');
        if (totEl) totEl.textContent = showPrices && total > 0 ? money(total) : '';
        if (bar) bar.classList.toggle('show', entries.length > 0);
        if (btnEl) btnEl.disabled = entries.length === 0;
        if (hintEl) hintEl.textContent = totalQty + (totalQty === 1 ? ' ítem' : ' ítems') + ' · ' + (USTED ? 'revise y complete sus datos' : 'revisá y completá tus datos');
        if (!sumEl) return;
        if (!entries.length) { sumEl.innerHTML = ''; return; }
        var keys = Object.keys(cart).filter(function(k){ return cart[k] && cart[k].qty > 0; });
        sumEl.innerHTML = keys.map(function(k){
          var e = cart[k];
          var sub = showPrices && e.precioPublicoARS ? money(e.precioPublicoARS * e.qty) : 'A consultar';
          return '<div class="vf-line">' +
            '<div class="vf-line-main"><div class="vf-line-name">' + esc(e.nombre) + '</div><div class="vf-line-sub">' + esc(e.variante) + ' · ' + esc(sub) + '</div></div>' +
            '<div class="vf-step"><button type="button" data-k="' + esc(k) + '" data-d="-1" aria-label="Restar">−</button><span>' + e.qty + '</span><button type="button" data-k="' + esc(k) + '" data-d="1" aria-label="Sumar">+</button></div>' +
          '</div>';
        }).join('') +
        '<div class="kv-row" style="background:#080808;color:#fff;margin-top:10px;"><span style="color:#CBD5E1;">Total estimado</span><strong style="color:#FDE68A;">' +
          (showPrices && total > 0 ? esc(money(total)) : 'A consultar con el instructor') + '</strong></div>';
        sumEl.querySelectorAll('button[data-k]').forEach(function(b){
          b.addEventListener('click', function(){ setQty(b.getAttribute('data-k'), Number(b.getAttribute('data-d'))); });
        });
      }

      document.getElementById('vf-bar-btn').addEventListener('click', function(){
        document.getElementById('vf-cart-result').innerHTML = '';
        openSheet('vf-cart-sheet');
      });

      var sizeBtn = document.getElementById('vf-size-btn');
      if (sizeBtn) sizeBtn.addEventListener('click', function(){ openSheet('vf-size-sheet'); });
      var heightEl = document.getElementById('cat-height-cm');
      var heightOut = document.getElementById('cat-height-out');
      var applyDobokBtn = document.getElementById('vf-apply-dobok');
      if (heightEl && heightOut) {
        heightEl.addEventListener('input', function() {
          var cm = Number(heightEl.value || 0);
          if (!cm || cm < 90 || cm > 220) {
            recommendedSize = '';
            heightOut.textContent = USTED ? 'Ingrese altura (90-220 cm)' : 'Ingresá altura (90-220 cm)';
            if (applyDobokBtn) applyDobokBtn.style.display = 'none';
            return;
          }
          recommendedSize = recommendDobokSize(cm);
          heightOut.textContent = '✓ Dobok recomendado: ' + recommendedSize;
          if (applyDobokBtn) applyDobokBtn.style.display = 'inline-flex';
        });
      }
      if (applyDobokBtn) {
        applyDobokBtn.addEventListener('click', function(){
          var dobIdx = -1;
          for (var i = 0; i < products.length; i++) {
            if (products[i].categoria === 'Dobok') { dobIdx = i; break; }
          }
          if (dobIdx >= 0) openItem(dobIdx);
          else closeSheet();
        });
      }

      var headEl = document.getElementById('cat-head-cm');
      var headOut = document.getElementById('cat-head-out');
      if (headEl && headOut) {
        headEl.addEventListener('input', function(){
          var c = Number(headEl.value || 0);
          if (!c || c < 44 || c > 68) { headOut.textContent = 'Sobre las cejas y orejas'; return; }
          var sz = c < 52 ? 'XS (<52cm)' : c <= 55 ? 'S (52-55cm)' : c <= 58 ? 'M (55-58cm)' : c <= 61 ? 'L (58-61cm)' : 'XL (61-64cm)';
          headOut.textContent = '✓ Casco Fujimae: ' + sz;
        });
      }

      var handEl = document.getElementById('cat-hand-cm');
      var handOut = document.getElementById('cat-hand-out');
      if (handEl && handOut) {
        handEl.addEventListener('input', function(){
          var m = Number(handEl.value || 0);
          if (!m || m < 13 || m > 28) { handOut.textContent = 'Rodeando nudillos (sin pulgar)'; return; }
          var sz = m < 17 ? 'XS (16-17cm)' : m <= 18 ? 'S (17-18cm)' : m <= 20 ? 'M (18-20cm)' : m <= 23 ? 'L (20-23cm)' : 'XL (23-25cm)';
          handOut.textContent = '✓ Guantes Fujimae: ' + sz;
        });
      }

      var shoeEl = document.getElementById('cat-shoe-eu');
      var shoeOut = document.getElementById('cat-shoe-out');
      if (shoeEl && shoeOut) {
        shoeEl.addEventListener('input', function(){
          var s = Number(shoeEl.value || 0);
          if (!s || s < 25 || s > 50) { shoeOut.textContent = 'Talle europeo estándar'; return; }
          var sz = s <= 38 ? 'S (36-38 EU)' : s <= 41 ? 'M (39-41 EU)' : s <= 43 ? 'L (42-43 EU)' : 'XL (44-46 EU)';
          shoeOut.textContent = '✓ Botines Fujimae: ' + sz;
        });
      }

      document.getElementById('cat-search').addEventListener('input', function(e){
        query = e.target.value || '';
        renderList();
      });

      document.querySelectorAll('.cat-chip').forEach(function(chip){
        chip.addEventListener('click', function(){
          activeCat = chip.getAttribute('data-cat') || 'Todos';
          document.querySelectorAll('.cat-chip').forEach(function(c){ c.classList.toggle('active', c === chip); });
          renderList();
        });
      });

      document.getElementById('chs-catalogo-form').addEventListener('submit', async function(ev){
        ev.preventDefault();
        var entries = cartEntries();
        if (!entries.length) return;
        var resBox = document.getElementById('vf-cart-result');
        var btn = document.getElementById('cat-submit-btn');
        btn.disabled = true;
        var oldTxt = btn.textContent;
        btn.textContent = 'Enviando pedido...';
        resBox.innerHTML = '';

        var fd = new FormData(ev.target);
        var grupoRaw = String(fd.get('grupoSel') || '');
        var sede = grupoRaw.split('|||')[0].split('||')[0].split('::')[0].trim() || 'Sede Principal';
        var body = {
          allievo: String(fd.get('allievo') || '').trim(),
          telefono: String(fd.get('telefono') || '').trim(),
          sede: sede,
          notas: String(fd.get('notas') || '').trim(),
          items: entries.map(function(e){ return { catalogId: e.catalogId, variante: e.variante, qty: e.qty }; })
        };

        try {
          var r = await fetch(window.location.href, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body)
          });
          var json = await r.json();
          if (!r.ok || !json.ok) {
            throw new Error(json.error || 'No se pudo enviar el pedido.');
          }
          var waBtn = '';
          if (INST_PHONE) {
            var greet = USTED
              ? ('Estimado ' + INST_NAME + ', realicé el pedido ' + json.pedidoId + ' para ' + body.allievo + ': ' + (json.resumen || '') + '.')
              : ('Hola ' + INST_NAME + ', hice el pedido ' + json.pedidoId + ' (' + body.allievo + '): ' + (json.resumen || '') + '.');
            waBtn = '<div style="margin-top:10px;"><a href="https://wa.me/' + INST_PHONE + '?text=' + encodeURIComponent(greet) + '" target="_blank" rel="noopener" class="btn btn-dark">Avisar por WhatsApp</a></div>';
          }
          cart = {};
          ev.target.reset();
          renderList();
          updateCartUI();
          closeSheet();
          var okBox = document.getElementById('cat-result');
          okBox.innerHTML = '<div class="alert alert-ok" style="margin-top:14px;">✅ ' + esc(json.message || 'Pedido enviado.') + waBtn + '</div>';
          okBox.scrollIntoView({ behavior: 'smooth', block: 'center' });
        } catch (err) {
          resBox.innerHTML = '<div class="alert alert-err" style="margin-bottom:12px;">' + esc(err.message || 'Error de conexión.') + '</div>';
        } finally {
          btn.disabled = cartEntries().length === 0;
          btn.textContent = oldTxt;
        }
      });

      renderList();
      updateCartUI();
    })();
  `;

  return renderShell({
    title: 'Catálogo de Equipo y Dobok',
    subtitle: usted
      ? 'Seleccione el material oficial CHS y envíe la solicitud a su instructor.'
      : 'Elegí tu equipo oficial CHS y enviá el pedido directo al Dojang.',
    badge: isEur ? 'España / Europa' : 'Catálogo AR',
    kicker: isEur ? 'CHUL HAK SAN · ITFU' : 'CHUL HAK SAN · ITFU ARGENTINA',
    lang: isEur ? 'es-ES' : 'es-AR',
    instructorName: user.display_name,
    usted,
    bodyHtml,
    scriptJs,
    hideHero: true
  });
}

function renderInstructorOnboardingPage(superior, workerOrigin, inviteCode) {
  const usted = superior.formal_address === 'usted';
  const defaultRegion = superior.currency === 'EUR' ? 'ES' : 'AR';
  const defaultIsEur = defaultRegion === 'ES';
  const maxDan = Math.max(1, Number(superior.dan_rank || 5) - 1);
  const danOpts = [];
  for (let d = 1; d <= maxDan; d++) {
    danOpts.push(`<option value="${d}">${d}° Dan</option>`);
  }

  const bodyHtml = `
    <style>
      .inst-tabs { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; margin-bottom: 14px; background: #E2E8F0; padding: 4px; border-radius: 14px; }
      .inst-tab { border: 0; border-radius: 10px; padding: 10px 8px; font-weight: 800; font-size: 0.86rem; background: transparent; color: #334155; cursor: pointer; }
      .inst-tab.active { background: #080808; color: #FFFFFF; }
      .doj-card { border: 1.5px solid #CBD5E1; border-radius: 14px; padding: 13px; background: #F8FAFC; display: flex; flex-direction: column; gap: 10px; }
      .doj-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
      .turno-card { border: 1px solid #CBD5E1; border-radius: 12px; padding: 10px; background: #FFFFFF; display: flex; flex-direction: column; gap: 8px; }
      .days-row { display: flex; flex-wrap: wrap; gap: 6px; }
      .day-chip { display: inline-flex; align-items: center; gap: 4px; padding: 5px 9px; border-radius: 999px; border: 1px solid #CBD5E1; background: #F8FAFC; font-size: 0.8rem; font-weight: 700; cursor: pointer; }
      .day-chip input { width: 15px; height: 15px; margin: 0; accent-color: var(--accent); }
      .btn-sm-inline { width: auto; min-height: 36px; padding: 6px 12px; font-size: 0.84rem; }
      .sec-title { margin: 2px 0 4px; font-size: 0.96rem; font-weight: 800; color: var(--ink); border-bottom: 1px solid var(--border); padding-bottom: 6px; }
    </style>

    <div class="card" style="border-left:4px solid var(--accent);padding:13px 14px;background:#FFFBFB;">
      <span class="badge badge-red" style="margin-bottom:6px;">Invitación de línea</span>
      <div style="font-size:1.05rem;font-weight:900;color:var(--ink);">Línea de: ${escHtml(superior.display_name)}</div>
      <div class="hint" style="margin-top:4px;">${Number(superior.dan_rank || 1)}° Dan · ${defaultIsEur ? 'Europa (EUR)' : 'Argentina (ARS)'} · Al completar este formulario quedás vinculado bajo su línea. Si tu instructor directo es otro, pedile su enlace propio antes de continuar.</div>
    </div>

    <div class="inst-tabs">
      <button type="button" class="inst-tab active" data-inst-tab="register">Soy instructor nuevo</button>
      <button type="button" class="inst-tab" data-inst-tab="update">Ya tengo mi App</button>
    </div>

    <div id="inst-plan-card" class="card" style="border-left:4px solid var(--accent);padding:12px 14px;">
      <strong style="display:block;font-size:0.95rem;margin-bottom:6px;">🎁 ${usted ? 'Empiece gratis' : 'Empezá gratis'}</strong>
      <div class="kv-list" style="gap:6px;">
        <div class="kv-row"><span>Días 1 a ${EXPRESS_TRIAL_DAYS}</span><strong>Gratis, solo con ${usted ? 'sus' : 'tus'} datos</strong></div>
        <div class="kv-row"><span>Siguientes ${SUBSCRIPTION_TRIAL_DAYS} días</span><strong>Gratis activando tarjeta</strong></div>
        <div class="kv-row"><span>Desde el día 31</span><strong>${SUBSCRIPTION_PRICE_LABEL}</strong></div>
      </div>
      <div class="hint" style="margin-top:6px;">${usted ? 'Puede cancelar en cualquier momento.' : 'Podés cancelar cuando quieras.'}</div>
    </div>

    <div id="inst-result"></div>

    <div id="inst-lookup-card" class="card form-stack" style="display:none;">
      <h3 class="sec-title">Ingresar para actualizar ${usted ? 'sus' : 'tus'} datos y salones</h3>
      <p class="hint" style="margin:0;">${usted ? 'Ingrese el Usuario ID y el PIN de su App CHS para cargar sus salones, turnos y ficha.' : 'Ingresá tu Usuario ID y tu PIN de la App CHS para cargar y actualizar tus salones, turnos o datos.'}</p>
      <div class="grid-2">
        <div class="field">
          <label for="lu-uid">Usuario ID *</label>
          <input id="lu-uid" type="text" placeholder="ej: rocio_ar">
        </div>
        <div class="field">
          <label for="lu-pin">PIN (4-6 dígitos) *</label>
          <input id="lu-pin" type="password" inputmode="numeric" maxlength="6" placeholder="••••">
        </div>
      </div>
      <div id="lu-err"></div>
      <button type="button" id="lu-load-btn" class="btn btn-dark">Cargar mis datos actuales</button>
    </div>

    <form id="chs-inst-form" class="form-stack">
      <div class="card form-stack">
        <h3 class="sec-title">1. Ficha del Instructor</h3>
        <div class="field">
          <label for="in-name">Nombre y Apellido completo *</label>
          <input id="in-name" name="displayName" type="text" required placeholder="Ej. Sabonim / Instructor Juan Pérez">
        </div>
        <div class="grid-2">
          <div class="field">
            <label for="in-dan">Graduación Dan *</label>
            <select id="in-dan" name="danRank">${danOpts.join('')}</select>
          </div>
          <div class="field">
            <label for="in-last-dan">Fecha último examen Dan *</label>
            <input id="in-last-dan" name="lastDanExamDate" type="text" required placeholder="Ej. 15/11/2024 o 2024-11-15">
          </div>
        </div>
        <div class="grid-2">
          <div class="field">
            <label for="in-dni">DNI *</label>
            <input id="in-dni" name="dni" type="text" required placeholder="Sin puntos">
          </div>
          <div class="field">
            <label for="in-dob">Fecha de nacimiento *</label>
            <input id="in-dob" name="fechaNacimiento" type="text" required placeholder="dd/mm/aaaa">
          </div>
        </div>
        <div class="grid-2">
          <div class="field">
            <label for="in-phone">WhatsApp / Celular *</label>
            <input id="in-phone" name="phone" type="tel" required placeholder="+54 9 261 ...">
          </div>
          <div class="field">
            <label for="in-email">Correo electrónico *</label>
            <input id="in-email" name="email" type="email" required placeholder="correo@ejemplo.com">
          </div>
        </div>
        <div class="grid-2">
          <div class="field">
            <label for="in-region">País / Moneda del Dojang *</label>
            <select id="in-region" name="region">
              <option value="AR"${!defaultIsEur ? ' selected' : ''}>Argentina (ARS $)</option>
              <option value="ES"${defaultIsEur ? ' selected' : ''}>España / Europa (EUR €)</option>
            </select>
          </div>
          <div class="field">
            <label for="in-loc">Localidad / Ciudad / Provincia *</label>
            <input id="in-loc" name="localidad" type="text" required placeholder="${defaultIsEur ? 'Ej. Barcelona, España' : 'Ej. Godoy Cruz, Mendoza'}">
          </div>
        </div>
        <label class="check-row" for="in-has-line">
          <input id="in-has-line" name="hasSubLine" type="checkbox">
          <span><strong>Tengo instructores a cargo</strong> (habilitar pestaña Mi Red y enlace propio para invitar mi línea)</span>
        </label>
      </div>

      <div class="card form-stack">
        <div class="doj-head">
          <div>
            <h3 class="sec-title" style="border:0;padding:0;margin:0;">2. Salones / Dojangs y Turnos</h3>
            <div class="hint">Cargá cada salón donde ${usted ? 'dicta' : 'das'} clases y sus horarios</div>
          </div>
          <button type="button" id="add-dojang-btn" class="btn btn-outline btn-sm-inline">+ Dojang</button>
        </div>
        <div id="dojangs-container" class="form-stack"></div>
      </div>

      <div class="card form-stack">
        <h3 class="sec-title">3. Base de Alumnos y Cuota</h3>
        <div class="grid-2">
          <div class="field">
            <label for="in-kids">Alumnos aprox. Infantiles/Cadetes</label>
            <input id="in-kids" name="declaredStudentsKids" type="number" min="0" value="0">
          </div>
          <div class="field">
            <label for="in-adults">Alumnos aprox. Juveniles/Adultos</label>
            <input id="in-adults" name="declaredStudentsAdults" type="number" min="0" value="0">
          </div>
        </div>
        <div class="field">
          <label id="in-cuota-label" for="in-cuota">${defaultIsEur ? 'Cuota mensual base (EUR €) *' : 'Cuota mensual base (ARS) *'}</label>
          <input id="in-cuota" name="cuotaDefault" type="number" min="0" step="${defaultIsEur ? '5' : '500'}" value="${defaultIsEur ? '50' : '35000'}" required>
        </div>
        <div class="field">
          <label for="in-notes">Observaciones sobre los salones o grupos</label>
          <textarea id="in-notes" name="onboardingNotes" placeholder="Aclaraciones sobre horarios, días especiales, proyecto de clases..."></textarea>
        </div>
      </div>

      <div id="inst-access-card" class="card form-stack">
        <h3 class="sec-title">4. Acceso a ${usted ? 'su' : 'tu'} App CHS</h3>
        <p class="hint" style="margin:0;">Con este Usuario ID y PIN ${usted ? 'quedará armada su App al instante' : 'se arma tu App al instante para tomar lista, cobrar cuotas y mandar tu propio enlace a tus alumnos'}.</p>
        <div class="field">
          <label for="in-uid">Usuario ID (sin espacios ni acentos) *</label>
          <input id="in-uid" name="userId" type="text" required minlength="3" placeholder="ej: juan_perez">
        </div>
        <div class="grid-2" id="in-pins-row">
          <div class="field">
            <label for="in-pin">PIN de acceso (4 a 6 números) *</label>
            <input id="in-pin" name="pin" type="password" inputmode="numeric" minlength="4" maxlength="6" required placeholder="4-6 dígitos">
          </div>
          <div class="field">
            <label for="in-pin2">Confirmar PIN *</label>
            <input id="in-pin2" name="pinConfirm" type="password" inputmode="numeric" minlength="4" maxlength="6" required placeholder="Repetir PIN">
          </div>
        </div>
      </div>

      <button id="inst-submit-btn" type="submit" class="btn btn-primary">Guardar y Armar mi App CHS</button>
    </form>
  `;

  const scriptJs = `
    (function () {
      var DAYS = [
        { d: 1, l: 'Lun' },
        { d: 2, l: 'Mar' },
        { d: 3, l: 'Mié' },
        { d: 4, l: 'Jue' },
        { d: 5, l: 'Vie' },
        { d: 6, l: 'Sáb' }
      ];
      var mode = 'register';
      var verifiedAuth = null;
      var uidTouched = false;
      var cuotaTouched = false;
      var hasLineTouched = false;
      var dojangs = [{
        id: '',
        nombre: '',
        direccion: '',
        localidad: '',
        condicionSalon: 'Alquiler fijo',
        contactoSalon: '',
        notas: '',
        turnos: [{ id: '', label: 'Infantiles', scheduleTime: '18:00', days: [1, 3, 5] }]
      }];

      var form = document.getElementById('chs-inst-form');
      var lookupCard = document.getElementById('inst-lookup-card');
      var accessCard = document.getElementById('inst-access-card');
      var pinsRow = document.getElementById('in-pins-row');
      var uidInput = document.getElementById('in-uid');
      var nameInput = document.getElementById('in-name');
      var regionSel = document.getElementById('in-region');
      var danSel = document.getElementById('in-dan');
      var hasLineChk = document.getElementById('in-has-line');
      var cuotaInput = document.getElementById('in-cuota');
      var cuotaLabel = document.getElementById('in-cuota-label');
      var phoneInput = document.getElementById('in-phone');
      var locInput = document.getElementById('in-loc');
      var submitBtn = document.getElementById('inst-submit-btn');
      var resultBox = document.getElementById('inst-result');
      var dojWrap = document.getElementById('dojangs-container');

      function applyRegionUi(preserveCuota) {
        var isEur = regionSel && regionSel.value === 'ES';
        if (cuotaLabel) cuotaLabel.textContent = isEur ? 'Cuota mensual base (EUR €) *' : 'Cuota mensual base (ARS) *';
        if (cuotaInput) {
          cuotaInput.step = isEur ? '5' : '500';
          if (!preserveCuota && !cuotaTouched) {
            cuotaInput.value = isEur ? '50' : '35000';
          }
        }
        if (phoneInput) phoneInput.placeholder = isEur ? '+34 600 ...' : '+54 9 261 ...';
        if (locInput) locInput.placeholder = isEur ? 'Ej. Barcelona, España' : 'Ej. Godoy Cruz, Mendoza';
      }

      if (cuotaInput) cuotaInput.addEventListener('input', function () { cuotaTouched = true; });
      if (hasLineChk) hasLineChk.addEventListener('change', function () { hasLineTouched = true; });
      if (regionSel) {
        regionSel.addEventListener('change', function () { applyRegionUi(false); });
        applyRegionUi(true);
      }
      if (danSel && hasLineChk) {
        danSel.addEventListener('change', function () {
          if (!hasLineTouched && Number(danSel.value || 1) >= 4) {
            hasLineChk.checked = true;
          }
        });
      }

      function esc(v) {
        return String(v == null ? '' : v)
          .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
      }

      function slugFromName(txt) {
        var clean = String(txt || '')
          .toLowerCase()
          .normalize('NFD').replace(/[\\u0300-\\u036f]/g, '')
          .replace(/\\b(sabonim|sabomnim|sabom|instructor|instructora)\\b/g, ' ')
          .replace(/[^a-z0-9]+/g, '_')
          .replace(/^_+|_+$/g, '')
          .slice(0, 18);
        return clean.length >= 3 ? clean : '';
      }

      if (uidInput) {
        uidInput.addEventListener('input', function () { uidTouched = true; });
      }
      if (nameInput) {
        nameInput.addEventListener('input', function () {
          if (mode === 'register' && !uidTouched && uidInput) {
            uidInput.value = slugFromName(nameInput.value);
          }
        });
      }

      function syncTabUi() {
        document.querySelectorAll('[data-inst-tab]').forEach(function (b) {
          b.classList.toggle('active', b.getAttribute('data-inst-tab') === mode);
        });
        resultBox.innerHTML = '';
        var planCard = document.getElementById('inst-plan-card');
        if (planCard) planCard.style.display = mode === 'register' ? 'block' : 'none';
        if (mode === 'register') {
          lookupCard.style.display = 'none';
          form.style.display = 'flex';
          accessCard.style.display = 'flex';
          pinsRow.style.display = 'grid';
          uidInput.readOnly = false;
          document.getElementById('in-pin').required = true;
          document.getElementById('in-pin2').required = true;
          submitBtn.textContent = 'Guardar y Armar mi App CHS';
        } else {
          lookupCard.style.display = verifiedAuth ? 'none' : 'flex';
          form.style.display = verifiedAuth ? 'flex' : 'none';
          accessCard.style.display = verifiedAuth ? 'flex' : 'none';
          pinsRow.style.display = 'none';
          uidInput.readOnly = true;
          document.getElementById('in-pin').required = false;
          document.getElementById('in-pin2').required = false;
          submitBtn.textContent = 'Actualizar mis Datos y Salones';
        }
      }

      function renderDojangs() {
        dojWrap.innerHTML = dojangs.map(function (d, di) {
          var condOpts = ['Alquiler fijo', 'Porcentaje / Convenio', 'Club / Gimnasio', 'Polideportivo / Municipal', 'Propio', 'Otro']
            .map(function (c) {
              return '<option value="' + esc(c) + '"' + (d.condicionSalon === c ? ' selected' : '') + '>' + esc(c) + '</option>';
            }).join('');

          var turnosHtml = d.turnos.map(function (t, ti) {
            var daysHtml = DAYS.map(function (dy) {
              var chk = Array.isArray(t.days) && t.days.indexOf(dy.d) !== -1;
              return '<label class="day-chip"><input type="checkbox" data-t-day="' + di + ':' + ti + ':' + dy.d + '"' + (chk ? ' checked' : '') + '><span>' + dy.l + '</span></label>';
            }).join('');
            return '<div class="turno-card">' +
              '<div class="doj-head"><strong style="font-size:0.86rem;">Turno ' + (ti + 1) + '</strong>' +
              (d.turnos.length > 1 ? '<button type="button" class="btn btn-outline btn-sm-inline" data-del-turno="' + di + ':' + ti + '">Quitar</button>' : '') +
              '</div>' +
              '<div class="grid-2">' +
              '<div class="field"><label>Nombre del grupo *</label><input type="text" required data-t-lbl="' + di + ':' + ti + '" value="' + esc(t.label) + '" placeholder="Ej. Infantiles / Adultos"></div>' +
              '<div class="field"><label>Horario *</label><input type="text" required data-t-time="' + di + ':' + ti + '" value="' + esc(t.scheduleTime) + '" placeholder="Ej. 18:00"></div>' +
              '</div>' +
              '<div class="field"><label>Días de clase</label><div class="days-row">' + daysHtml + '</div></div>' +
              '</div>';
          }).join('');

          return '<div class="doj-card">' +
            '<div class="doj-head"><strong>Dojang / Salón #' + (di + 1) + '</strong>' +
            (dojangs.length > 1 ? '<button type="button" class="btn btn-outline btn-sm-inline" data-del-doj="' + di + '">Quitar</button>' : '') +
            '</div>' +
            '<div class="grid-2">' +
            '<div class="field"><label>Nombre del Salón / Dojang *</label><input type="text" required data-d-name="' + di + '" value="' + esc(d.nombre) + '" placeholder="Ej. Club Pacífico"></div>' +
            '<div class="field"><label>Dirección completa *</label><input type="text" required data-d-dir="' + di + '" value="' + esc(d.direccion) + '" placeholder="Calle, número, barrio"></div>' +
            '</div>' +
            '<div class="grid-2">' +
            '<div class="field"><label>Condición del salón</label><select data-d-cond="' + di + '">' + condOpts + '</select></div>' +
            '<div class="field"><label>Contacto del salón / club</label><input type="text" data-d-cont="' + di + '" value="' + esc(d.contactoSalon) + '" placeholder="Nombre y tel. encargado"></div>' +
            '</div>' +
            '<div class="field"><label>Detalle del salón (valor alquiler / aclaraciones)</label><input type="text" data-d-notas="' + di + '" value="' + esc(d.notas) + '" placeholder="Ej. $... / mes o convenio 70/30"></div>' +
            '<div class="doj-head" style="margin-top:4px;"><span class="hint" style="font-weight:700;">Turnos en este salón</span>' +
            '<button type="button" class="btn btn-outline btn-sm-inline" data-add-turno="' + di + '">+ Turno</button></div>' +
            turnosHtml +
            '</div>';
        }).join('');

        dojWrap.querySelectorAll('[data-d-name]').forEach(function (el) { el.addEventListener('input', function () { dojangs[Number(el.getAttribute('data-d-name'))].nombre = el.value; }); });
        dojWrap.querySelectorAll('[data-d-dir]').forEach(function (el) { el.addEventListener('input', function () { dojangs[Number(el.getAttribute('data-d-dir'))].direccion = el.value; }); });
        dojWrap.querySelectorAll('[data-d-cond]').forEach(function (el) { el.addEventListener('change', function () { dojangs[Number(el.getAttribute('data-d-cond'))].condicionSalon = el.value; }); });
        dojWrap.querySelectorAll('[data-d-cont]').forEach(function (el) { el.addEventListener('input', function () { dojangs[Number(el.getAttribute('data-d-cont'))].contactoSalon = el.value; }); });
        dojWrap.querySelectorAll('[data-d-notas]').forEach(function (el) { el.addEventListener('input', function () { dojangs[Number(el.getAttribute('data-d-notas'))].notas = el.value; }); });

        dojWrap.querySelectorAll('[data-t-lbl]').forEach(function (el) {
          el.addEventListener('input', function () {
            var p = el.getAttribute('data-t-lbl').split(':');
            dojangs[Number(p[0])].turnos[Number(p[1])].label = el.value;
          });
        });
        dojWrap.querySelectorAll('[data-t-time]').forEach(function (el) {
          el.addEventListener('input', function () {
            var p = el.getAttribute('data-t-time').split(':');
            dojangs[Number(p[0])].turnos[Number(p[1])].scheduleTime = el.value;
          });
        });
        dojWrap.querySelectorAll('[data-t-day]').forEach(function (el) {
          el.addEventListener('change', function () {
            var p = el.getAttribute('data-t-day').split(':');
            var t = dojangs[Number(p[0])].turnos[Number(p[1])];
            var dayNum = Number(p[2]);
            var set = new Set(t.days || []);
            if (el.checked) set.add(dayNum); else set.delete(dayNum);
            t.days = Array.from(set).sort();
          });
        });

        dojWrap.querySelectorAll('[data-add-turno]').forEach(function (el) {
          el.addEventListener('click', function () {
            var di = Number(el.getAttribute('data-add-turno'));
            dojangs[di].turnos.push({ id: '', label: '', scheduleTime: '19:30', days: [1, 3] });
            renderDojangs();
          });
        });
        dojWrap.querySelectorAll('[data-del-turno]').forEach(function (el) {
          el.addEventListener('click', function () {
            var p = el.getAttribute('data-del-turno').split(':');
            dojangs[Number(p[0])].turnos.splice(Number(p[1]), 1);
            renderDojangs();
          });
        });
        dojWrap.querySelectorAll('[data-del-doj]').forEach(function (el) {
          el.addEventListener('click', function () {
            dojangs.splice(Number(el.getAttribute('data-del-doj')), 1);
            renderDojangs();
          });
        });
      }

      document.getElementById('add-dojang-btn').addEventListener('click', function () {
        dojangs.push({
          id: '',
          nombre: '',
          direccion: '',
          localidad: '',
          condicionSalon: 'Alquiler fijo',
          contactoSalon: '',
          notas: '',
          turnos: [{ id: '', label: 'Turno Único', scheduleTime: '19:00', days: [2, 4] }]
        });
        renderDojangs();
      });

      document.querySelectorAll('[data-inst-tab]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          mode = btn.getAttribute('data-inst-tab');
          syncTabUi();
        });
      });

      document.getElementById('lu-load-btn').addEventListener('click', async function () {
        var errBox = document.getElementById('lu-err');
        errBox.innerHTML = '';
        var uid = (document.getElementById('lu-uid').value || '').trim().toLowerCase();
        var pin = (document.getElementById('lu-pin').value || '').trim();
        if (!uid || !pin) {
          errBox.innerHTML = '<div class="alert alert-err">Ingresá tu Usuario ID y tu PIN.</div>';
          return;
        }
        var btn = this;
        btn.disabled = true;
        try {
          var res = await fetch(window.location.href, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ mode: 'load_existing', userId: uid, pin: pin, inviteCode: ${JSON.stringify(inviteCode)} })
          });
          var json = await res.json();
          if (!res.ok || !json.ok) {
            errBox.innerHTML = '<div class="alert alert-err">' + esc(json.error || 'No se pudo validar el usuario.') + '</div>';
          } else {
            verifiedAuth = { userId: uid, pin: pin };
            var d = json.data;
            nameInput.value = d.displayName || '';
            document.getElementById('in-dan').value = String(d.danRank || 1);
            document.getElementById('in-last-dan').value = d.lastDanExamDate || '';
            document.getElementById('in-dni').value = d.dni || '';
            document.getElementById('in-dob').value = d.fechaNacimiento || '';
            document.getElementById('in-phone').value = d.phone || '';
            document.getElementById('in-email').value = d.email || '';
            document.getElementById('in-loc').value = d.localidad || '';
            if (regionSel) regionSel.value = d.region === 'ES' ? 'ES' : 'AR';
            if (hasLineChk) {
              hasLineChk.checked = Boolean(d.hasSubLine);
              hasLineTouched = true;
            }
            cuotaTouched = true;
            applyRegionUi(true);
            document.getElementById('in-kids').value = String(d.declaredStudentsKids || 0);
            document.getElementById('in-adults').value = String(d.declaredStudentsAdults || 0);
            document.getElementById('in-cuota').value = String(d.cuotaDefault ?? (d.region === 'ES' ? 50 : 35000));
            document.getElementById('in-notes').value = d.onboardingNotes || '';
            uidInput.value = d.userId || uid;
            dojangs = (Array.isArray(d.dojangs) && d.dojangs.length) ? d.dojangs : dojangs;
            renderDojangs();
            syncTabUi();
          }
        } catch (e) {
          errBox.innerHTML = '<div class="alert alert-err">Error de conexión. Intentá nuevamente.</div>';
        } finally {
          btn.disabled = false;
        }
      });

      form.addEventListener('submit', async function (e) {
        e.preventDefault();
        resultBox.innerHTML = '';
        var pinVal = (document.getElementById('in-pin').value || '').trim();
        var pin2Val = (document.getElementById('in-pin2').value || '').trim();
        if (mode === 'register' && pinVal !== pin2Val) {
          resultBox.innerHTML = '<div class="alert alert-err" style="margin-bottom:12px;">Los dos PIN no coinciden.</div>';
          window.scrollTo({ top: 0, behavior: 'smooth' });
          return;
        }
        submitBtn.disabled = true;
        try {
          var payload = {
            mode: mode === 'update' ? 'update_existing' : 'register',
            inviteCode: ${JSON.stringify(inviteCode)},
            userId: (uidInput.value || '').trim().toLowerCase(),
            pin: mode === 'update' ? verifiedAuth.pin : pinVal,
            displayName: nameInput.value.trim(),
            danRank: Number(document.getElementById('in-dan').value || 1),
            lastDanExamDate: document.getElementById('in-last-dan').value.trim(),
            dni: document.getElementById('in-dni').value.trim(),
            fechaNacimiento: document.getElementById('in-dob').value.trim(),
            phone: document.getElementById('in-phone').value.trim(),
            email: document.getElementById('in-email').value.trim(),
            localidad: document.getElementById('in-loc').value.trim(),
            region: regionSel ? regionSel.value : 'AR',
            hasSubLine: Boolean(hasLineChk && hasLineChk.checked),
            declaredStudentsKids: Number(document.getElementById('in-kids').value || 0),
            declaredStudentsAdults: Number(document.getElementById('in-adults').value || 0),
            cuotaDefault: Number(document.getElementById('in-cuota').value || 0),
            onboardingNotes: document.getElementById('in-notes').value.trim(),
            dojangs: dojangs
          };
          var res = await fetch(window.location.href, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
          });
          var json = await res.json();
          if (!res.ok || !json.ok) {
            resultBox.innerHTML = '<div class="alert alert-err" style="margin-bottom:12px;">' + esc(json.error || 'No se pudo guardar.') + '</div>';
            window.scrollTo({ top: 0, behavior: 'smooth' });
          } else {
            form.style.display = 'none';
            lookupCard.style.display = 'none';
            var waText = '¡Hola! Acá tenés el enlace para completar tu ficha de inscripción al Dojang CHUL HAK SAN:\\n🔗 ' + json.studentFormUrl;
            var instBlock = json.instructorInviteUrl
              ? '<div class="alert alert-info" style="border-color:#F59E0B;background:#FFFBEB;color:#92400E;"><strong>Enlace privado para invitar a tus instructores (tu línea):</strong><br><span style="word-break:break-all;font-size:0.84rem;">' + esc(json.instructorInviteUrl) + '</span></div>' +
                '<button type="button" id="copy-inst-link" class="btn btn-dark">Copiar enlace para mis instructores</button>'
              : '';
            resultBox.innerHTML =
              '<div class="card form-stack">' +
                '<div class="alert alert-ok">' + esc(json.message) + '</div>' +
                '<div class="kv-list">' +
                  '<div class="kv-row"><span>Tu Usuario ID</span><strong>' + esc(json.userId) + '</strong></div>' +
                  '<div class="kv-row"><span>Dojangs / Turnos activos</span><strong>' + json.dojangsCount + ' salones · ' + json.turnosCount + ' turnos</strong></div>' +
                '</div>' +
                '<a href="' + esc(json.appUrl) + '" target="_blank" rel="noopener" class="btn btn-primary">Abrir mi App CHS ahora</a>' +
                instBlock +
                '<div class="alert alert-info"><strong>Enlace para tus alumnos:</strong><br><span style="word-break:break-all;font-size:0.84rem;">' + esc(json.studentFormUrl) + '</span></div>' +
                '<div class="grid-2">' +
                  '<button type="button" id="copy-stu-link" class="btn btn-outline">Copiar enlace alumnos</button>' +
                  '<a href="https://wa.me/?text=' + encodeURIComponent(waText) + '" target="_blank" rel="noopener" class="btn btn-dark">Enviar por WhatsApp</a>' +
                '</div>' +
                '<button type="button" class="btn btn-outline" onclick="window.location.reload()">Volver al formulario</button>' +
              '</div>';
            var cpInstBtn = document.getElementById('copy-inst-link');
            if (cpInstBtn && json.instructorInviteUrl) {
              cpInstBtn.addEventListener('click', function () {
                if (navigator.clipboard && navigator.clipboard.writeText) {
                  navigator.clipboard.writeText(json.instructorInviteUrl);
                  cpInstBtn.textContent = '¡Enlace de instructores copiado!';
                }
              });
            }
            var cpBtn = document.getElementById('copy-stu-link');
            if (cpBtn) {
              cpBtn.addEventListener('click', function () {
                if (navigator.clipboard && navigator.clipboard.writeText) {
                  navigator.clipboard.writeText(json.studentFormUrl);
                  cpBtn.textContent = '¡Enlace copiado!';
                }
              });
            }
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }
        } catch (err) {
          resultBox.innerHTML = '<div class="alert alert-err" style="margin-bottom:12px;">Error de conexión. Intentá nuevamente.</div>';
        } finally {
          submitBtn.disabled = false;
        }
      });

      renderDojangs();
      syncTabUi();
    })();
  `;

  return renderShell({
    title: 'Alta y Actualización de Instructores',
    subtitle: usted
      ? 'Cargue o actualice sus salones, Dojangs, turnos y ficha para activar su App CHS y su enlace de alumnos.'
      : 'Cargá o actualizá tus salones, Dojangs, turnos y ficha para armar tu App CHS y tu enlace de inscripción para alumnos.',
    badge: 'Red CHS',
    kicker: 'CHUL HAK SAN · RED ITFU',
    instructorName: superior.display_name,
    usted,
    bodyHtml,
    scriptJs
  });
}

function parseGroupSelection(raw) {
  const parts = String(raw || '').split('|||');
  return {
    sede: cleanText(parts[0] || 'Sede Principal'),
    groupId: cleanText(parts[1] || ''),
    label: cleanText(parts[2] || parts[0] || '')
  };
}

export async function handlePublicPageGet(db, tenantId, rawPage, url) {
  const resolved = await resolveActiveTenant(db, tenantId);
  if (!resolved) {
    return htmlResponse('<h1>Dojang no encontrado</h1><p>El enlace no corresponde a un instructor activo.</p>', 404);
  }
  if (resolved.redirected) {
    const canonPage = normalizePageKey(rawPage);
    const dest = canonPage === 'portal'
      ? `/f/${encodeURIComponent(resolved.canonical)}${url.search}`
      : `/f/${encodeURIComponent(resolved.canonical)}/${encodeURIComponent(rawPage)}${url.search}`;
    return new Response(null, {
      status: 301,
      headers: {
        Location: dest,
        ...PUBLIC_SECURITY_HEADERS
      }
    });
  }
  const user = resolved.user;
  const page = normalizePageKey(rawPage);
  if (page === 'portal') {
    const groups = await getTenantGroups(db, user.id);
    const dojangs = await readDojangsWithTurnos(db, user.id);
    const openExam = await db
      .prepare("SELECT id, evento, fecha, sede FROM exams WHERE tenant_id = ? AND lower(estado) = 'abierto' ORDER BY created_at DESC LIMIT 1")
      .bind(user.id)
      .first();
    let openTorneo = null;
    try {
      openTorneo = await db
        .prepare("SELECT id, nombre, fecha, sede FROM tournaments WHERE tenant_id = ? AND lower(estado) = 'abierto' ORDER BY created_at DESC LIMIT 1")
        .bind(user.id)
        .first();
    } catch (_) {}
    return htmlResponse(renderDojangPortalPage(user, groups, dojangs, openExam, openTorneo));
  }
  if (page !== 'alta_instructor' && ['inscripcion', 'prueba', 'examen_form', 'torneo_form', 'catalogo'].includes(page)) {
    const sub = computeSubscriptionState(user);
    if (sub.isWriteBlocked) {
      return htmlResponse(
        renderShell({
          title: 'Inscripciones en pausa',
          subtitle: 'Este enlace se encuentra pausado temporalmente.',
          badge: 'Aviso',
          instructorName: user.display_name,
          usted: user.formal_address === 'usted',
          bodyHtml: `<div class="card"><div class="alert alert-info">Las inscripciones online están pausadas temporalmente. Por favor, ${
            user.formal_address === 'usted' ? 'comuníquese directamente con su instructor' : 'consultá directamente con tu instructor'
          }.</div></div>`
        }),
        403
      );
    }
  }
  if (page === 'alta_instructor') {
    if (user.role !== 'director_line' && user.role !== 'master') {
      return htmlResponse('<h1>Enlace no habilitado</h1><p>Esta cuenta no administra alta de instructores.</p>', 403);
    }
    const providedKey = String(url.searchParams.get('k') || '').trim();
    const expectedKey = String(user.invite_code || '').trim();
    if (!expectedKey || !timingSafeEqualHex(providedKey, expectedKey)) {
      return htmlResponse('<h1>Acceso restringido</h1><p>El código de invitación es inválido o fue renovado. Solicitá el enlace actualizado a tu Sabonim.</p>', 403);
    }
    return htmlResponse(renderInstructorOnboardingPage(user, url.origin, expectedKey));
  }

  const groups = await getTenantGroups(db, user.id);

  if (page === 'inscripcion') return htmlResponse(renderInscripcionPage(user, groups));
  if (page === 'prueba') return htmlResponse(renderPruebaPage(user, groups));
  if (page === 'examen') {
    const exam = await db.prepare('SELECT * FROM exams WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 1').bind(user.id).first();
    return htmlResponse(renderExamenInfoPage(user, exam));
  }
  if (page === 'examen_form') {
    const exam = await db.prepare('SELECT * FROM exams WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 1').bind(user.id).first();
    return htmlResponse(renderExamenFormPage(user, exam, groups));
  }
  if (page === 'torneo_form') {
    const torneo = await db.prepare('SELECT * FROM tournaments WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 1').bind(user.id).first();
    return htmlResponse(renderTorneoFormPage(user, torneo, groups));
  }
  if (page === 'cumple') {
    const dojangs = await readDojangsWithTurnos(db, user.id);
    return htmlResponse(renderCumplePage(user, url, dojangs));
  }
  if (page === 'cuotas') {
    const dojangs = await readDojangsWithTurnos(db, user.id);
    const dobokPrice = user.currency === 'EUR' ? await getDobokCatalogPrice(db, user.id) : null;
    return htmlResponse(renderCuotasPage(user, groups, dojangs, dobokPrice));
  }
  if (page === 'catalogo') {
    const catalogData = await getPublicCatalogForTenant(db, user);
    return htmlResponse(renderCatalogoPage(user, groups, catalogData));
  }

  return htmlResponse('<h1>Página no encontrada</h1><p>Verificá el enlace recibido.</p>', 404);
}

export async function handlePublicPagePost(db, tenantId, rawPage, request, urlOpt = null) {
  const resolved = await resolveActiveTenant(db, tenantId);
  if (!resolved) {
    return jsonResponse({ ok: false, error: 'Instructor no encontrado.' }, 404);
  }
  const user = resolved.user;

  const ip = request.headers.get('CF-Connecting-IP') || 'anon';
  const page = normalizePageKey(rawPage);
  const allowed = await checkPublicRateLimit(db, user.id, ip);
  if (!allowed) {
    return jsonResponse(
      { ok: false, error: 'Demasiados envíos en poco tiempo. Esperá unos minutos.' },
      429,
      { 'Retry-After': '3600' }
    );
  }
  const formCfg = PUBLIC_FORM_RATE_LIMITS[page];
  if (formCfg) {
    const formRl = await checkRateLimit(db, `pub_form:${page}:${user.id}:${ip}`, formCfg.max, formCfg.windowMs);
    if (!formRl.allowed) {
      return jsonResponse(
        { ok: false, error: 'Demasiados envíos en este formulario. Esperá unos minutos antes de reintentar.' },
        429,
        { 'Retry-After': String(Math.ceil(formCfg.windowMs / 1000)) }
      );
    }
  }

  let body;
  try {
    body = await request.json();
  } catch (_) {
    return jsonResponse({ ok: false, error: 'Datos inválidos.' }, 400);
  }

  const usted = user.formal_address === 'usted';

  if (page !== 'alta_instructor' && ['inscripcion', 'prueba', 'examen_form', 'torneo_form', 'catalogo'].includes(page)) {
    const sub = computeSubscriptionState(user);
    if (sub.isWriteBlocked) {
      return jsonResponse({ ok: false, error: 'Este formulario está pausado temporalmente. Consultá con tu instructor.' }, 403);
    }
  }

  if (page === 'alta_instructor') {
    if (user.role !== 'director_line' && user.role !== 'master') {
      return jsonResponse({ ok: false, error: 'Esta cuenta no admite altas de instructores.' }, 403);
    }
    const reqUrl = urlOpt || new URL(request.url);
    const providedKey = String(body?.inviteCode || reqUrl.searchParams.get('k') || '').trim();
    const expectedKey = String(user.invite_code || '').trim();
    if (!expectedKey || !timingSafeEqualHex(providedKey, expectedKey)) {
      return jsonResponse({ ok: false, error: 'Código de invitación inválido o vencido.' }, 403);
    }

    const mode = String(body?.mode || 'register').trim();
    const workerOrigin = reqUrl.origin;

    if (mode === 'load_existing' || mode === 'update_existing') {
      const targetId = String(body?.userId || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
      const pin = String(body?.pin || '').trim();
      if (!targetId || !pin) {
        return jsonResponse({ ok: false, error: 'Ingresá tu Usuario ID y PIN.' }, 400);
      }
      const pinRl = await checkRateLimit(db, `pub_inst_pin:${targetId}`, 10, 5 * 60 * 1000);
      if (!pinRl.allowed) {
        return jsonResponse({ ok: false, error: 'Demasiados intentos de PIN. Esperá 5 minutos.' }, 429);
      }
      const target = await db
        .prepare("SELECT * FROM users WHERE (login_handle = ? OR id = ?) AND status = 'Activo' LIMIT 1")
        .bind(targetId, targetId)
        .first();
      if (!target || (user.role !== 'master' && target.superior_id !== user.id)) {
        return jsonResponse({ ok: false, error: 'Usuario no encontrado en esta línea.' }, 404);
      }
      const pinCheck = await verifyPin(pin, target.pin_salt, target.pin_hash);
      if (!pinCheck.valid) {
        return jsonResponse({ ok: false, error: 'PIN incorrecto.' }, 401);
      }
      if (pinCheck.needsUpgrade) {
        try {
          const upgraded = await hashPinWithSalt(pin);
          await db
            .prepare("UPDATE users SET pin_salt = ?, pin_hash = ?, updated_at = datetime('now') WHERE id = ?")
            .bind(upgraded.salt, upgraded.hash, target.id)
            .run();
          target.pin_salt = upgraded.salt;
          target.pin_hash = upgraded.hash;
        } catch (_) {}
      }

      if (mode === 'load_existing') {
        const dojangs = await readDojangsWithTurnos(db, target.id);
        return jsonResponse({
          ok: true,
          data: {
            userId: target.id,
            displayName: target.display_name,
            danRank: Number(target.dan_rank || 1),
            lastDanExamDate: target.last_dan_exam_date || '',
            dni: target.dni || '',
            fechaNacimiento: target.fecha_nacimiento || '',
            phone: target.phone || '',
            email: target.email || '',
            localidad: target.localidad || '',
            region: target.currency === 'EUR' ? 'ES' : 'AR',
            hasSubLine: target.role === 'director_line',
            declaredStudentsKids: Number(target.declared_students_kids || 0),
            declaredStudentsAdults: Number(target.declared_students_adults || 0),
            cuotaDefault: Number(target.cuota_default_ars ?? (target.currency === 'EUR' ? 50 : 35000)),
            onboardingNotes: target.onboarding_notes || '',
            dojangs
          }
        });
      }

      const displayName = cleanText(body?.displayName);
      if (!displayName) {
        return jsonResponse({ ok: false, error: 'El nombre completo es obligatorio.' }, 400);
      }
      const maxDan = Math.max(1, Number(user.dan_rank || 5) - 1);
      const danRank = Math.min(maxDan, Math.max(1, Math.round(Number(body?.danRank || target.dan_rank || 1))));
      const regUpd = resolveRegionPreset(body?.region, target);
      const formalAddressUpd = resolveFormalAddress(danRank, displayName, target.formal_address);
      const wantSubLine = body?.hasSubLine === true;
      const nextRoleUpd = target.role === 'master' ? 'master' : wantSubLine ? 'director_line' : target.role;
      const nextInviteCodeUpd =
        nextRoleUpd === 'director_line' || nextRoleUpd === 'master'
          ? String(target.invite_code || '').trim() || randomHex(8)
          : target.invite_code || null;
      const kids = Math.max(0, Math.round(Number(body?.declaredStudentsKids || 0)));
      const adults = Math.max(0, Math.round(Number(body?.declaredStudentsAdults || 0)));
      const totalDeclared = kids + adults;
      const rawCuotaUpd = body?.cuotaDefault;
      const cuotaDefault = Math.max(
        0,
        Math.round(Number(rawCuotaUpd !== undefined && rawCuotaUpd !== '' ? rawCuotaUpd : target.cuota_default_ars ?? regUpd.defaultCuota))
      );

      let syncRes;
      try {
        syncRes = await syncInstructorDojangsAndGroups(db, target.id, body?.dojangs);
      } catch (err) {
        return jsonResponse({ ok: false, error: err.message }, 400);
      }

      await db
        .prepare(
          `UPDATE users SET
             display_name = ?, dan_rank = ?, role = ?, invite_code = ?, formal_address = ?,
             locale = ?, currency = ?, currency_symbol = ?, timezone = ?,
             last_dan_exam_date = ?, dni = ?, fecha_nacimiento = ?,
             phone = ?, email = ?, localidad = ?, declared_students_kids = ?, declared_students_adults = ?,
             declared_students_total = ?, cuota_default_ars = ?, onboarding_notes = ?, updated_at = datetime('now')
           WHERE id = ?`
        )
        .bind(
          displayName,
          danRank,
          nextRoleUpd,
          nextInviteCodeUpd,
          formalAddressUpd,
          regUpd.locale,
          regUpd.currency,
          regUpd.currencySymbol,
          regUpd.timezone,
          cleanText(body?.lastDanExamDate || ''),
          cleanText(body?.dni || ''),
          cleanText(body?.fechaNacimiento || ''),
          cleanText(body?.phone || ''),
          cleanText(body?.email || ''),
          cleanText(body?.localidad || ''),
          kids,
          adults,
          totalDeclared,
          cuotaDefault,
          cleanText(body?.onboardingNotes || ''),
          target.id
        )
        .run();

      const updatedUser = await db.prepare('SELECT * FROM users WHERE id = ?').bind(target.id).first();
      await refreshTenantRollup(db, updatedUser);

      const targetSlug = target.public_slug || target.id;
      const targetHandle = target.login_handle || target.id;
      const instructorInviteUrlUpd =
        nextInviteCodeUpd && (nextRoleUpd === 'director_line' || nextRoleUpd === 'master')
          ? `${workerOrigin}/f/${encodeURIComponent(targetSlug)}/alta_instructor?k=${encodeURIComponent(nextInviteCodeUpd)}`
          : '';
      return jsonResponse({
        ok: true,
        mode: 'update_existing',
        userId: targetHandle,
        dojangsCount: syncRes.dojangsCount,
        turnosCount: syncRes.turnosCount,
        appUrl: `${PWA_PUBLIC_URL}#url=${encodeURIComponent(workerOrigin)}&u=${encodeURIComponent(targetHandle)}`,
        studentFormUrl: `${workerOrigin}/f/${encodeURIComponent(targetSlug)}/inscripcion`,
        ...(instructorInviteUrlUpd ? { instructorInviteUrl: instructorInviteUrlUpd } : {}),
        message: usted || formalAddressUpd === 'usted'
          ? `¡Datos actualizados! Su App CHS y su enlace de alumnos ya reflejan los ${syncRes.dojangsCount} salones y ${syncRes.turnosCount} turnos.`
          : `¡Datos actualizados! Tu App CHS y tu enlace de alumnos ya están sincronizados con ${syncRes.dojangsCount} salones y ${syncRes.turnosCount} turnos.`
      });
    }

    // Registro nuevo instructor (mode === 'register')
    const userId = normalizeHandle(body?.userId);
    const displayName = cleanText(body?.displayName);
    const pin = String(body?.pin || '').trim();
    const lastDanExamDate = cleanText(body?.lastDanExamDate);
    const dni = cleanText(body?.dni);
    const fechaNacimiento = cleanText(body?.fechaNacimiento);
    const phone = cleanText(body?.phone);
    const email = cleanText(body?.email);
    const localidad = cleanText(body?.localidad);

    if (!userId || !displayName || !/^\d{4,6}$/.test(pin) || !lastDanExamDate || !dni || !fechaNacimiento || !phone || !email || !localidad) {
      return jsonResponse({ ok: false, error: 'Completá todos los campos obligatorios marcados con * (Usuario ID >=3 caracteres válidos y PIN de 4-6 dígitos).' }, 400);
    }

    const exists = await db
      .prepare('SELECT id FROM users WHERE id = ? OR login_handle = ? OR public_slug = ? LIMIT 1')
      .bind(userId, userId, userId)
      .first();
    const existsRedirect = await db
      .prepare('SELECT tenant_id FROM slug_redirects WHERE old_slug = ? LIMIT 1')
      .bind(userId)
      .first();
    if (exists || existsRedirect) {
      return jsonResponse({ ok: false, error: `El Usuario ID "${userId}" ya está en uso. Elegí otro o usá la pestaña "Ya tengo mi App".` }, 409);
    }

    const maxDan = Math.max(1, Number(user.dan_rank || 5) - 1);
    const danRank = Math.min(maxDan, Math.max(1, Math.round(Number(body?.danRank || 1))));
    const reg = resolveRegionPreset(body?.region, user);
    const hasSubLine = Boolean(body?.hasSubLine);
    const newRole = hasSubLine ? 'director_line' : 'instructor_ar';
    const newInviteCode = hasSubLine ? randomHex(8) : null;
    const formalAddress = resolveFormalAddress(danRank, displayName);
    const kids = Math.max(0, Math.round(Number(body?.declaredStudentsKids || 0)));
    const adults = Math.max(0, Math.round(Number(body?.declaredStudentsAdults || 0)));
    const totalDeclared = kids + adults;
    const rawCuota = body?.cuotaDefault;
    const cuotaDefault = Math.max(
      0,
      Math.round(Number(rawCuota !== undefined && rawCuota !== '' ? rawCuota : reg.defaultCuota))
    );
    const { salt, hash } = await hashPinWithSalt(pin);
    const prefix = `${userId.slice(0, 4).toUpperCase()}-`;

    await db
      .prepare(
        `INSERT INTO users (
          id, login_handle, public_slug, display_name, role, dan_rank, superior_id, invite_code,
          formal_address, locale, currency, currency_symbol,
          student_id_prefix, timezone, pin_salt, pin_hash, status, ai_quota_day, sedes_note, cuota_default_ars,
          phone, email, dni, fecha_nacimiento, localidad, last_dan_exam_date,
          declared_students_kids, declared_students_adults, declared_students_total, onboarding_notes,
          billing_exempt, subscription_status, paid_until, plan_code, trial_used
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Activo', 50, '', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'trial', date('now', '+${EXPRESS_TRIAL_DAYS} days'), '${PLAN_CODE_DEFAULT}', 0)`
      )
      .bind(
        userId,
        userId,
        userId,
        displayName,
        newRole,
        danRank,
        user.id,
        newInviteCode,
        formalAddress,
        reg.locale,
        reg.currency,
        reg.currencySymbol,
        prefix,
        reg.timezone,
        salt,
        hash,
        cuotaDefault,
        phone,
        email,
        dni,
        fechaNacimiento,
        localidad,
        lastDanExamDate,
        kids,
        adults,
        totalDeclared,
        cleanText(body?.onboardingNotes || '')
      )
      .run();

    let syncRes;
    try {
      syncRes = await syncInstructorDojangsAndGroups(db, userId, body?.dojangs);
    } catch (err) {
      await db.prepare('DELETE FROM users WHERE id = ?').bind(userId).run();
      return jsonResponse({ ok: false, error: err.message }, 400);
    }

    for (const acc of reg.defaultAccounts) {
      await db
        .prepare('INSERT INTO caja_accounts (tenant_id, account_name, balance, is_apartado, notes) VALUES (?, ?, 0, 0, "Inicial")')
        .bind(userId, acc)
        .run();
    }

    const createdUser = await db.prepare('SELECT * FROM users WHERE id = ?').bind(userId).first();
    await refreshTenantRollup(db, createdUser);

    const instructorInviteUrl = newInviteCode
      ? `${workerOrigin}/f/${encodeURIComponent(userId)}/alta_instructor?k=${encodeURIComponent(newInviteCode)}`
      : '';

    return jsonResponse({
      ok: true,
      mode: 'register',
      userId,
      role: newRole,
      dojangsCount: syncRes.dojangsCount,
      turnosCount: syncRes.turnosCount,
      appUrl: `${PWA_PUBLIC_URL}#url=${encodeURIComponent(workerOrigin)}&u=${encodeURIComponent(userId)}`,
      studentFormUrl: `${workerOrigin}/f/${encodeURIComponent(userId)}/inscripcion`,
      ...(instructorInviteUrl ? { instructorInviteUrl } : {}),
      message: usted || formalAddress === 'usted'
        ? `¡Bienvenido/a a Red CHS, ${displayName}! Su App CHS quedó armada con ${syncRes.dojangsCount} Dojangs y ${syncRes.turnosCount} turnos. Tiene ${EXPRESS_TRIAL_DAYS} días gratis para empezar.`
        : `¡Listo, ${displayName}! Tu App CHS quedó armada con ${syncRes.dojangsCount} salones y ${syncRes.turnosCount} turnos (${EXPRESS_TRIAL_DAYS} días gratis para empezar), lista para recibir a tus alumnos.`
    });
  }

  if (page === 'inscripcion') {
    const refIso = todayIsoForTz(user.timezone);
    const fullName = cleanText(body?.cognomeNome);
    const rawDob = cleanText(body?.dataDiNascita);
    const dobIso = formatDateIso(rawDob);
    const dob = dobIso || rawDob;
    const dni = cleanText(body?.dni);
    const minorBool = isMinorBoolean(dob, body?.esMenor, refIso);
    const esMenor = minorBool === true ? 'Sí' : 'No';
    const tutor = cleanText(body?.tutor || '');
    const tutorTel = cleanText(body?.tutorTelefono || '');
    const retiro = cleanText(body?.retiroAutorizados || '');
    const tel = cleanText(body?.cellulare);
    const email = cleanText(body?.email);
    const dir = cleanText(body?.direccion);
    const emerg = cleanText(body?.contactoEmergencia);
    const grado = normalizeBeltGup(body?.grado || '10° Gup (Blanco)', { preserveUnknown: true });
    const fechaUltimaGraduacion = isWhiteBelt(grado) ? '' : formatDateIso(body?.fechaUltimaGraduacion);
    const rgpdOk = body?.rgpdAceptado === 'Sí' || body?.rgpdAceptado === 'on' || body?.rgpdAceptado === true;
    const autorizaImagen =
      user.currency === 'EUR'
        ? (body?.autorizaImagen === 'Sí' || body?.autorizaImagen === 'on' || body?.autorizaImagen === true ? 'Sí' : 'No')
        : '';
    const rgpdAceptado = user.currency === 'EUR' && rgpdOk ? 'Sí' : '';

    if (!fullName || !dobIso || !dni || !tel || !email || !dir || !emerg) {
      return jsonResponse({ ok: false, error: 'Completá todos los campos obligatorios marcados con * (verificá la fecha de nacimiento).' }, 400);
    }
    if (user.currency === 'EUR' && !rgpdOk) {
      return jsonResponse({ ok: false, error: 'Debe aceptar la política de protección de datos (RGPD) para continuar.' }, 400);
    }
    if (esMenor === 'Sí' && (!tutor || !tutorTel || !retiro)) {
      return jsonResponse(
        { ok: false, error: 'Para menores de edad es obligatorio completar Tutor, Teléfono del Tutor y Personas autorizadas a retirarlo.' },
        400
      );
    }

    const grp = parseGroupSelection(body?.grupoSel);
    const countRow = await db.prepare('SELECT COUNT(*) AS cnt FROM students WHERE tenant_id = ?').bind(user.id).first();
    const nextNum = Number(countRow?.cnt || 0) + 1;
    let studentId = `${user.student_id_prefix || 'AR01-'}${String(nextNum).padStart(3, '0')}`;
    const exists = await db.prepare('SELECT id FROM students WHERE tenant_id = ? AND id = ?').bind(user.id, studentId).first();
    if (exists) studentId = `${user.student_id_prefix || 'AR01-'}${Date.now().toString(36).slice(-4).toUpperCase()}`;

    const parts = fullName.split(/\s+/).filter(Boolean);
    const nomeBreve = parts.length >= 2 ? parts[parts.length - 1] : parts[0];

    await db
      .prepare(
        `INSERT INTO students (
          id, tenant_id, cognome_nome, nome_breve, sede, turno, grado, stato, modalidad_pago,
          fecha_nacimiento, dni, cellulare, tutor, salute_note, obra_social, bonificado,
          cuota_monto, cuota_estado, note_famiglia, email, direccion, es_menor,
          tutor_telefono, retiro_autorizados, contacto_emergencia, autoriza_imagen, rgpd_aceptado,
          fecha_ingreso, fecha_ultima_graduacion, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'Activo', 'Mensual', ?, ?, ?, ?, ?, ?, 'No', ?, 'Pendiente', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`
      )
      .bind(
        studentId,
        user.id,
        fullName,
        nomeBreve,
        grp.sede,
        grp.groupId || grp.label,
        grado,
        dob,
        dni,
        tel,
        tutor,
        cleanText(body?.saluteNoteMediche || ''),
        cleanText(body?.obraSocial || ''),
        Number(user.cuota_default_ars || (user.currency === 'EUR' ? 50 : 35000)),
        esMenor === 'Sí' ? `Retiro: ${retiro}` : '',
        email,
        dir,
        esMenor,
        tutorTel,
        retiro,
        emerg,
        autorizaImagen,
        rgpdAceptado,
        refIso,
        fechaUltimaGraduacion
      )
      .run();

    await refreshTenantRollup(db, user);
    return jsonResponse({
      ok: true,
      studentId,
      message: usted
        ? `¡Inscripción recibida! ${fullName} quedó registrado con el código ${studentId}.`
        : `¡Inscripción recibida! ${fullName} ya figura en el Dojang (${studentId}).`
    });
  }

  if (page === 'prueba') {
    const nombre = cleanText(body?.nomeAllievo);
    const tel = cleanText(body?.telefono);
    if (!nombre || !tel) {
      return jsonResponse({ ok: false, error: 'Nombre y teléfono son obligatorios.' }, 400);
    }
    const grp = parseGroupSelection(body?.grupoSel);
    const fasciaEta = cleanText(body?.fasciaEta || 'Infantil');
    const tutorVal = fasciaEta === 'Adulto' ? '' : cleanText(body?.tutor || '');
    const provaId = `PRV-${Date.now().toString(36).toUpperCase()}`;
    await db
      .prepare(
        'INSERT INTO trials (prova_id, tenant_id, nome_allievo, sede_scelta, turno_orario, telefono, email, tutor, fascia_eta, stato, note_interne) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, "Reservada", ?)'
      )
      .bind(
        provaId,
        user.id,
        nombre,
        grp.sede,
        grp.label,
        tel,
        cleanText(body?.email || ''),
        tutorVal,
        fasciaEta,
        cleanText(body?.noteInterne || '')
      )
      .run();

    await refreshTenantRollup(db, user);
    return jsonResponse({
      ok: true,
      provaId,
      message: usted
        ? `¡Reserva confirmada! ${user.display_name} se pondrá en contacto para coordinar su clase de prueba (${provaId}).`
        : `¡Clase de prueba reservada! ${user.display_name} te confirma por WhatsApp (${provaId}).`
    });
  }

  if (page === 'examen_form') {
    const alumno = cleanText(body?.alumno);
    const tel = cleanText(body?.telefono);
    if (!alumno || !tel) {
      return jsonResponse({ ok: false, error: 'Ingresá tu nombre completo y teléfono.' }, 400);
    }

    let exam = await db.prepare('SELECT * FROM exams WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 1').bind(user.id).first();
    if (!exam) {
      const isEsUser = user.currency === 'EUR';
      const defaultExamFee = isEsUser ? 50 : 80000;
      const defaultExamSede = isEsUser ? 'Dojang Principal' : 'Mendoza';
      const newId = `EX-${user.id.toUpperCase()}-${new Date().getFullYear()}`;
      await db
        .prepare(
          'INSERT INTO exams (id, tenant_id, fecha, tipo, evento, sede, tarifa_examen, estado) VALUES (?, ?, ?, "Examen Gup", "Próximo Examen Gup", ?, ?, "Abierto")'
        )
        .bind(newId, user.id, new Date().toISOString().slice(0, 10), defaultExamSede, defaultExamFee)
        .run();
      exam = await db.prepare('SELECT * FROM exams WHERE tenant_id = ? AND id = ?').bind(user.id, newId).first();
    }

    const matched = await db
      .prepare('SELECT id FROM students WHERE tenant_id = ? AND LOWER(cognome_nome) = LOWER(?) LIMIT 1')
      .bind(user.id, alumno)
      .first();
    const studentId = matched?.id || `EXT-${Date.now().toString(36).toUpperCase()}`;
    const grp = parseGroupSelection(body?.grupoSel);

    const gradoActual = normalizeBeltGup(body?.gradoActual || '10° Gup (Blanco)', { preserveUnknown: true });
    const gradoAspira = cleanText(body?.gradoAspira)
      ? normalizeBeltGup(body.gradoAspira, { preserveUnknown: true })
      : getNextBelt(gradoActual, 1, BELT_LADDER_ES);
    await db
      .prepare(
        `INSERT INTO exam_candidates (
          tenant_id, exam_id, student_id, alumno, sede, grupo, grado_actual, grado_aspira,
          planilla, pagado, total, aprobado, notas
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'SÍ', 'NO', ?, 'Pendiente', ?)
        ON CONFLICT(tenant_id, exam_id, student_id) DO UPDATE SET
          grado_actual = excluded.grado_actual,
          grado_aspira = excluded.grado_aspira,
          planilla = 'SÍ',
          notas = excluded.notas`
      )
      .bind(
        user.id,
        exam.id,
        studentId,
        alumno,
        grp.sede,
        grp.groupId || grp.label,
        gradoActual,
        gradoAspira,
        Number(exam.tarifa_examen || 80000),
        cleanText(`${body?.notas ? `${body.notas} · ` : ''}Tel: ${tel}`)
      )
      .run();

    const cands =
      (
        await db
          .prepare('SELECT * FROM exam_candidates WHERE tenant_id = ? AND exam_id = ?')
          .bind(user.id, exam.id)
          .all()
      )?.results || [];
    await syncExamToNetworkEvents(db, exam, cands, user);

    return jsonResponse({
      ok: true,
      studentId,
      message: usted
        ? `¡Solicitud registrada! ${alumno} quedó anotado en la planilla de ${exam.evento}.`
        : `¡Anotado! ${alumno} ya figura en la planilla del examen.`
    });
  }

  if (page === 'torneo_form') {
    const refIso = todayIsoForTz(user.timezone);
    const alumno = cleanText(body?.alumno);
    const rawDob = cleanText(body?.dataDiNascita || '');
    const dobIso = formatDateIso(rawDob);
    const computedAge = computeAge(dobIso || rawDob, refIso);
    const legacyEdad = cleanText(body?.edad || '');
    const edad = computedAge !== null ? `${computedAge} años` : legacyEdad;
    const tel = cleanText(body?.telefono);
    const tul = body?.modalidadTul === true || body?.modalidadTul === 'on' || body?.modalidadTul === 'true' ? 1 : 0;
    const lucha = body?.modalidadLucha === true || body?.modalidadLucha === 'on' || body?.modalidadLucha === 'true' ? 1 : 0;
    const minorBool = isMinorBoolean(dobIso || rawDob, body?.esMenor, refIso);
    const esMenor = minorBool === true ? 'Sí' : 'No';
    const tutor = cleanText(body?.tutor || '');

    if (!alumno || (!dobIso && !legacyEdad) || !tel) {
      return jsonResponse({ ok: false, error: 'Completá nombre, fecha de nacimiento y teléfono.' }, 400);
    }
    if (esMenor === 'Sí' && !tutor) {
      return jsonResponse({ ok: false, error: 'Para competidores menores de 18 años es obligatorio indicar Tutor responsable.' }, 400);
    }
    if (!tul && !lucha) {
      return jsonResponse({ ok: false, error: 'Seleccioná al menos una modalidad (Tul o Lucha).' }, 400);
    }

    let torneo = await db
      .prepare('SELECT * FROM tournaments WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 1')
      .bind(user.id)
      .first();
    if (!torneo) {
      const defaultTorSede = user.currency === 'EUR' ? 'Dojang Principal' : 'Mendoza';
      const tid = `TOR-${user.id.toUpperCase()}-${new Date().getFullYear()}`;
      await db
        .prepare(
          'INSERT INTO tournaments (id, tenant_id, fecha, nombre, sede, estado) VALUES (?, ?, ?, "Torneo Provincial ITFU", ?, "Abierto")'
        )
        .bind(tid, user.id, refIso, defaultTorSede)
        .run();
      torneo = await db.prepare('SELECT * FROM tournaments WHERE tenant_id = ? AND id = ?').bind(user.id, tid).first();
    }

    const grp = parseGroupSelection(body?.grupoSel);
    const entryId = `TEN-${Date.now().toString(36).toUpperCase()}`;
    const grado = normalizeBeltGup(body?.grado || '10° Gup (Blanco)', { preserveUnknown: true });
    await db
      .prepare(
        `INSERT INTO tournament_entries (
          id, tenant_id, tournament_id, student_id, alumno, dni, fecha_nacimiento, edad,
          grado, peso_kg, sede, telefono, email, es_menor, tutor, modalidad_tul, modalidad_lucha, pagado, notas
        ) VALUES (?, ?, ?, '', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'NO', ?)`
      )
      .bind(
        entryId,
        user.id,
        torneo.id,
        alumno,
        cleanText(body?.dni || ''),
        dobIso || legacyEdad,
        edad,
        grado,
        cleanText(body?.pesoKg || ''),
        grp.sede,
        tel,
        cleanText(body?.email || ''),
        esMenor,
        tutor,
        tul,
        lucha,
        cleanText(body?.notas || '')
      )
      .run();

    return jsonResponse({
      ok: true,
      entryId,
      message: usted
        ? `¡Inscripción al torneo confirmada! ${alumno} quedó registrado en ${torneo.nombre} (${entryId}).`
        : `¡Inscripción al torneo enviada! ${alumno} ya quedó registrado (${entryId}).`
    });
  }

  if (page === 'catalogo') {
    const result = await createCatalogOrder(db, user, body, 'alumno_link');
    if (!result.ok) {
      return jsonResponse({ ok: false, error: result.error || 'No se pudo registrar el pedido.' }, 400);
    }
    return jsonResponse({
      ok: true,
      pedidoId: result.data.pedidoId,
      resumen: result.data.resumen,
      detalle: result.data.detalle,
      publicTotalARS: result.data.publicTotalARS,
      message: result.data.message
    });
  }

  if (page === 'portal_verify') {
    const rawName = cleanText(body?.name);
    if (rawName.length < 3) {
      return jsonResponse({
        ok: false,
        error: usted ? 'Ingrese al menos 3 letras de su nombre y apellido.' : 'Escribí al menos 3 letras de tu nombre y apellido.'
      }, 400);
    }
    const rows = (
      await db
        .prepare("SELECT cognome_nome, nome_breve FROM students WHERE tenant_id = ? AND lower(stato) NOT IN ('baja', 'inactivo', 'inattivo')")
        .bind(user.id)
        .all()
    )?.results || [];
    const found = rows.some((r) => isStudentNameMatch(rawName, r.cognome_nome) || isStudentNameMatch(rawName, r.nome_breve));
    const rawWord = rawName.split(/\s+/).filter(Boolean)[0] || rawName;
    const greetingName = rawWord ? rawWord.charAt(0).toUpperCase() + rawWord.slice(1) : rawName;
    return jsonResponse({ ok: true, found, ...(found ? { greetingName } : {}) });
  }

  return jsonResponse({ ok: false, error: 'Este enlace no admite envíos.' }, 400);
}
