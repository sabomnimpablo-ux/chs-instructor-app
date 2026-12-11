import { checkRateLimit, computeSubscriptionState, hashPinWithSalt, normalizeHandle, randomHex, resolveFormalAddress, resolveRegionPreset, timingSafeEqualHex } from './auth.js';
import { createCatalogOrder, getPublicCatalogForTenant } from './catalog.js';
import { readDojangsWithTurnos, syncInstructorDojangsAndGroups } from './handlers.js';
import { refreshTenantRollup, syncExamToNetworkEvents } from './rollup.js';

const CREST_URL = 'https://chs-instructor.pages.dev/assets/CHS_web_optimized.png';
const PWA_PUBLIC_URL = 'https://chs-instructor.pages.dev/';

const GUP_GRADES = [
  '10° Kup (Blanco)',
  '9° Kup (Blanco p/Amarillo)',
  '8° Kup (Amarillo)',
  '7° Kup (Amarillo p/Verde)',
  '6° Kup (Verde)',
  '5° Kup (Verde p/Azul)',
  '4° Kup (Azul)',
  '3° Kup (Azul p/Rojo)',
  '2° Kup (Rojo)',
  '1° Kup (Rojo p/Negro)',
  '1° Dan',
  '2° Dan',
  '3° Dan'
];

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
    .prepare('SELECT * FROM users WHERE (public_slug = ? OR id = ?) AND status = "Activo" LIMIT 1')
    .bind(cleanSlug, cleanSlug)
    .first();
  if (direct) {
    const canonical = direct.public_slug || direct.id;
    return { user: direct, canonical, redirected: cleanSlug !== canonical };
  }

  try {
    const redir = await db
      .prepare('SELECT u.* FROM slug_redirects sr JOIN users u ON u.id = sr.tenant_id WHERE sr.old_slug = ? AND u.status = "Activo" LIMIT 1')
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

function htmlResponse(html, status = 200) {
  return new Response(html, {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store'
    }
  });
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8'
    }
  });
}

function renderShell({ title, subtitle, badge, instructorName, usted, bodyHtml, scriptJs = '', kicker = 'CHUL HAK SAN · ITFU ARGENTINA', wizardSteps = 0 }) {
  const saludoFooter = 'Dojang Chul Hak San · Taekwon-Do ITFU';
  return `<!DOCTYPE html>
<html lang="es-AR">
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
    }
    .bday-name { font-size: 1.7rem; font-weight: 900; color: #FDE68A; margin: 10px 0; }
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
  </style>
</head>
<body>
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
    <div class="card hero">
      <div class="hint" style="color:#FDE68A;font-weight:700;">Instructor responsable: ${escHtml(instructorName)}</div>
      <h2>${escHtml(title)}</h2>
      <p>${escHtml(subtitle)}</p>
    </div>

    ${bodyHtml}`
  }

    <footer>${escHtml(saludoFooter)} · ${escHtml(instructorName)}</footer>
  </main>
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
            <input id="f-dob" name="dataDiNascita" type="text" required placeholder="dd/mm/aaaa">
          </div>
          <div class="field">
            <label for="f-dni">${isEs ? 'DNI / NIE / Pasaporte *' : 'DNI *'}</label>
            <input id="f-dni" name="dni" type="text" required placeholder="${isEs ? 'Ej. 12345678A o X1234567B' : 'Sin puntos'}">
          </div>
        </div>

        <div class="field">
          <label>¿El alumno es menor de 18 años? *</label>
          <input id="f-minor" name="esMenor" type="hidden" value="No">
          <div class="chip-grid">
            <button type="button" class="chip-btn active" data-chip-target="esMenor" data-chip-val="No">No (Mayor de edad)</button>
            <button type="button" class="chip-btn" data-chip-target="esMenor" data-chip-val="Sí">Sí (Menor de 18 años)</button>
          </div>
        </div>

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
      var sel = document.getElementById('f-minor');
      var box = document.getElementById('minor-section');
      var tutor = document.getElementById('f-tutor');
      var tutorTel = document.getElementById('f-tutor-tel');
      var retiro = document.getElementById('f-retiro');
      function syncMinor() {
        var isMinor = sel && sel.value === 'Sí';
        if (box) box.classList.toggle('open', isMinor);
        [tutor, tutorTel, retiro].forEach(function (el) {
          if (el) el.required = isMinor;
        });
      }
      if (sel) sel.addEventListener('change', syncMinor);
      syncMinor();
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
          <div class="field">
            <label for="p-tutor">Madre / Padre / Tutor (si es menor)</label>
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
    instructorName: user.display_name,
    usted,
    bodyHtml,
    scriptJs,
    wizardSteps: 2
  });
}

function renderExamenInfoPage(user, exam) {
  const usted = user.formal_address === 'usted';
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
    instructorName: user.display_name,
    usted,
    bodyHtml
  });
}

function renderExamenFormPage(user, exam, groups) {
  const usted = user.formal_address === 'usted';
  const isEs = user.currency === 'EUR';
  const gradeOptions = GUP_GRADES.map((g) => `<option value="${escHtml(g)}">${escHtml(g)}</option>`).join('');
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
          <select id="ex-gasp" name="gradoAspira">${gradeOptions}</select>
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

  return renderShell({
    title: 'Inscripción a Examen',
    subtitle: usted
      ? 'Complete los datos del practicante convocado para confirmar su planilla.'
      : 'Completá tu solicitud para quedar anotado en la planilla del examen.',
    badge: 'Convocados',
    instructorName: user.display_name,
    usted,
    bodyHtml,
    scriptJs: ajaxFormScript('chs-examen-form')
  });
}

function renderTorneoFormPage(user, torneo, groups) {
  const usted = user.formal_address === 'usted';
  const gradeOptions = GUP_GRADES.map((g) => `<option value="${escHtml(g)}">${escHtml(g)}</option>`).join('');
  const bodyHtml = `
    <div class="card kv-list">
      <div class="kv-row"><span>Torneo</span><strong>${escHtml(torneo?.nombre || 'Torneo ITFU')}</strong></div>
      <div class="kv-row"><span>Fecha</span><strong>${escHtml(torneo?.fecha || 'A confirmar')}</strong></div>
      <div class="kv-row"><span>Sede</span><strong>${escHtml(torneo?.sede || 'Mendoza')}</strong></div>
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
          <label for="t-dni">DNI</label>
          <input id="t-dni" name="dni" type="text" placeholder="Sin puntos">
        </div>
        <div class="field">
          <label for="t-dob">Fecha nacimiento / Edad *</label>
          <input id="t-dob" name="edad" type="text" required placeholder="Ej. 12 años (14/05/2014)">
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
      <div class="grid-2">
        <div class="field">
          <label for="t-minor">¿Es menor de 18 años?</label>
          <select id="t-minor" name="esMenor">
            <option value="No">No</option>
            <option value="Sí">Sí</option>
          </select>
        </div>
        <div class="field">
          <label for="t-tutor">Tutor (si es menor)</label>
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
          <input id="t-tel" name="telefono" type="tel" required placeholder="+54 9 261 ...">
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

  return renderShell({
    title: 'Inscripción a Torneo ITFU',
    subtitle: usted
      ? 'Registre su participación en Tul y/o Lucha para el torneo seleccionado.'
      : 'Anotate para competir en Tul (Formas) y/o Lucha en el próximo torneo.',
    badge: 'Torneo',
    instructorName: user.display_name,
    usted,
    bodyHtml,
    scriptJs: ajaxFormScript('chs-torneo-form')
  });
}

function renderCumplePage(user, url) {
  const usted = user.formal_address === 'usted';
  const name = cleanText(url.searchParams.get('name') || url.searchParams.get('nombre') || 'Practicante');
  const sede = cleanText(url.searchParams.get('sede') || user.sedes_note || 'Dojang CHUL HAK SAN');
  const msg = usted
    ? 'Le deseamos un muy feliz cumpleaños en nombre de toda la escuela Taekwon-Do ITFU Chul Hak San. ¡Que disfrute un excelente día junto a sus seres queridos y nos vemos en el Dojang!'
    : '¡Muy feliz cumpleaños de parte de todo tu Dojang Taekwon-Do ITFU Chul Hak San! Que tengas un gran día, sigamos entrenando y creciendo juntos dentro y fuera del Dojang.';

  const bodyHtml = `
    <div class="card bday-card">
      <div class="badge badge-gold">TAEKWON-DO ITFU · CHUL HAK SAN</div>
      <div style="font-size:2.4rem;margin-top:10px;">🥋🎉</div>
      <h2 style="margin:6px 0 0;color:#FFFFFF;">¡Feliz Cumpleaños!</h2>
      <div class="bday-name">${escHtml(name)}</div>
      <p style="color:#E2E8F0;margin:0 0 14px;">${escHtml(msg)}</p>
      <div class="badge" style="background:rgba(255,255,255,0.12);color:#F8FAFC;">${escHtml(sede)}</div>
    </div>
  `;

  return renderShell({
    title: 'Saludo de Cumpleaños',
    subtitle: 'Tarjeta digital oficial del Dojang Chul Hak San.',
    badge: 'Cumpleaños',
    instructorName: user.display_name,
    usted,
    bodyHtml
  });
}

function renderCuotasPage(user, groups, dojangs = []) {
  const usted = user.formal_address === 'usted';
  const isEur = user.currency === 'EUR';
  const cuota = Number(user.cuota_default_ars ?? (isEur ? 50 : 35000));
  const dirBySede = new Map((dojangs || []).map((d) => [String(d.nombre || '').toLowerCase(), d.direccion || '']));
  const bodyHtml = `
    <div class="card">
      <div class="hint">Cuota mensual de referencia</div>
      <div style="font-size:1.9rem;font-weight:900;color:#0F172A;margin:4px 0 8px;">${escHtml(fmtMoneyForUser(cuota, user))}</div>
      <p class="hint" style="margin:0;">${isEur ? 'Medios habilitados: Efectivo en el Dojang · Transferencia / Bizum.' : 'Medios habilitados: Efectivo en el Dojang · Transferencia / Mercado Pago.'}</p>
    </div>

    <div class="card">
      <h3 style="margin:0 0 10px;">Sedes y Horarios activos</h3>
      <div class="kv-list">
        ${
          groups.length
            ? groups
                .map((g) => {
                  const dir = dirBySede.get(String(g.sede || '').toLowerCase()) || '';
                  return `<div class="kv-row"><span>${escHtml(g.sede)}${dir ? `<br><small>${escHtml(dir)}</small>` : ''}</span><strong>${escHtml(g.label)}</strong></div>`;
                })
                .join('')
            : '<div class="hint">Horarios a confirmar directamente con su instructor.</div>'
        }
      </div>
    </div>

    <div class="alert alert-info">
      Tarjeta informativa 1 a 1 · ${
        usted
          ? 'Consulte bonificaciones familiares o planes especiales directamente en el Dojang.'
          : 'Consultá bonificaciones familiares o planes especiales directamente en el Dojang.'
      }
    </div>
  `;

  return renderShell({
    title: isEur ? 'Planes y Cuotas (EUR)' : 'Planes y Cuotas ARS',
    subtitle: 'Resumen privado 1 a 1 de cuota mensual y horarios.',
    badge: 'Privado 1 a 1',
    kicker: isEur ? 'CHUL HAK SAN · ITFU' : 'CHUL HAK SAN · ITFU ARGENTINA',
    instructorName: user.display_name,
    usted,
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
  const cats = isEur
    ? ['Todos', ...['Dobok', 'Protecciones', 'Cinturones', 'Indumentaria', 'Accesorios'].filter((c) => dynamicCats.includes(c))]
    : ['Todos', 'Dobok', 'Indumentaria', 'Protecciones', 'Cinturones', 'Accesorios', 'Libretas'];

  const sizeCalcCard = isEur
    ? `<div class="card" style="padding:12px 14px;border-left:4px solid #F59E0B;">
         <strong style="display:block;font-size:0.9rem;margin-bottom:4px;">📏 Calculador rápido de talle de Dobok</strong>
         <div class="hint" style="margin-bottom:8px;">Indique la estatura aproximada en centímetros para recomendar el talle ITFU.</div>
         <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
           <input id="cat-height-cm" type="number" min="90" max="210" placeholder="Ej. 165 cm" style="width:130px;min-height:38px;padding:6px 10px;border:1px solid #CBD5E1;border-radius:10px;font-size:0.9rem;">
           <span id="cat-height-out" class="badge" style="font-size:0.82rem;">Ingresá altura en cm</span>
         </div>
       </div>`
    : '';

  const bodyHtml = `
    <div class="card" style="padding:12px 14px;">
      <div class="field" style="margin-bottom:10px;">
        <label for="cat-search">${usted ? 'Buscar artículo o talle' : 'Buscar artículo'}</label>
        <input id="cat-search" type="search" placeholder="${isEur ? 'Ej. Dobok, Casco, Guantes, Talle...' : 'Ej. Dobok T3, Bucal, Prot. Sparring, Libreta...'}">
      </div>
      <div id="cat-chips" style="display:flex;gap:6px;flex-wrap:wrap;">
        ${cats
          .map(
            (c, i) =>
              `<button type="button" class="cat-chip${i === 0 ? ' active' : ''}" data-cat="${escHtml(c)}" style="border:1px solid #CBD5E1;border-radius:999px;padding:6px 12px;font-size:0.8rem;font-weight:700;cursor:pointer;background:${
                i === 0 ? '#080808' : '#FFFFFF'
              };color:${i === 0 ? '#FFFFFF' : '#334155'};">${escHtml(c)}</button>`
          )
          .join('')}
      </div>
    </div>

    ${sizeCalcCard}

    <div id="cat-list" class="form-stack"></div>

    <div class="card" id="cat-cart-card" style="border-top:3px solid var(--accent);margin-top:14px;">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px;">
        <h3 style="margin:0;font-size:1.02rem;">${usted ? 'Su pedido de equipo' : 'Tu pedido de equipo'}</h3>
        <span class="badge badge-red" id="cat-cart-count">0 ítems</span>
      </div>
      <div id="cat-cart-summary" class="hint" style="margin-bottom:12px;">
        ${usted ? 'Agregue artículos desde el listado superior usando el botón +.' : 'Agregá artículos desde el listado superior usando el botón +.'}
      </div>

      <div id="cat-result"></div>

      <form id="chs-catalogo-form" class="form-stack">
        <div class="field">
          <label for="co-name">${usted ? 'Nombre y apellido del practicante *' : 'Nombre y apellido *'}</label>
          <input id="co-name" name="allievo" type="text" required placeholder="${usted ? 'Nombre completo del alumno' : 'Tu nombre completo'}">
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
            <input id="co-tel" name="telefono" type="tel" required placeholder="${isEur ? 'Ej. +34 612 345 678' : '+54 9 261 ...'}">
          </div>
        </div>
        <div class="field">
          <label for="co-notes">Observaciones / Altura o talle aproximado</label>
          <textarea id="co-notes" name="notas" placeholder="Ej. Mide 1,62 m · Retira en clase del martes"></textarea>
        </div>
        <button id="cat-submit-btn" type="submit" class="btn btn-primary" disabled>
          ${usted ? 'Enviar Solicitud de Material' : 'Enviar Pedido al Dojang'}
        </button>
      </form>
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
      var cart = {}; // key: id + '::' + variante -> { catalogId, nombre, variante, qty, precioPublicoARS }

      function esc(s) {
        return String(s == null ? '' : s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
      }
      function ars(n) {
        if (n === null || n === undefined) return 'A consultar';
        if (IS_EUR) {
          return Number(n || 0).toLocaleString('es-AR', { minimumFractionDigits: 0, maximumFractionDigits: 2 }) + ' €';
        }
        return '$ ' + Math.round(Number(n || 0)).toLocaleString('es-AR') + ' ARS';
      }
      var heightEl = document.getElementById('cat-height-cm');
      var heightOut = document.getElementById('cat-height-out');
      if (heightEl && heightOut) {
        var recommendSize = function(cm) {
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
        };
        heightEl.addEventListener('input', function() {
          var cm = Number(heightEl.value || 0);
          if (!cm || cm < 90 || cm > 215) {
            heightOut.textContent = 'Ingresá altura (90-210 cm)';
            heightOut.style.background = '';
            heightOut.style.color = '';
            return;
          }
          var size = recommendSize(cm);
          heightOut.textContent = 'Talle recomendado: ' + size;
          heightOut.style.background = '#FEF3C7';
          heightOut.style.color = '#92400E';
          var dobokSel = document.querySelector('select[data-var-for="DOBOK_ITFU"]');
          if (dobokSel) {
            for (var i = 0; i < dobokSel.options.length; i++) {
              if (dobokSel.options[i].value === size) {
                dobokSel.selectedIndex = i;
                break;
              }
            }
          }
        });
      }
      function selectedVariantFor(it) {
        var sel = document.querySelector('select[data-var-for="' + it.id + '"]');
        return sel ? sel.value : (it.variantes && it.variantes[0]) || 'Único';
      }
      function cartEntries() {
        return Object.keys(cart).map(function(k){ return cart[k]; }).filter(function(e){ return e && e.qty > 0; });
      }

      function updateCartUI() {
        var entries = cartEntries();
        var totalQty = entries.reduce(function(acc, e){ return acc + e.qty; }, 0);
        var totalArs = entries.reduce(function(acc, e){ return acc + (Number(e.precioPublicoARS || 0) * e.qty); }, 0);
        var countEl = document.getElementById('cat-cart-count');
        var sumEl = document.getElementById('cat-cart-summary');
        var btnEl = document.getElementById('cat-submit-btn');

        if (countEl) countEl.textContent = totalQty + (totalQty === 1 ? ' ítem' : ' ítems');
        if (btnEl) btnEl.disabled = entries.length === 0;

        if (!sumEl) return;
        if (!entries.length) {
          sumEl.innerHTML = USTED
            ? 'Agregue artículos desde el listado superior usando el botón +.'
            : 'Agregá artículos desde el listado superior usando el botón +.';
          return;
        }
        var lines = entries.map(function(e){
          var sub = showPrices && e.precioPublicoARS ? ' — ' + ars(e.precioPublicoARS * e.qty) : '';
          return '<div class="kv-row"><span>' + e.qty + '× ' + esc(e.nombre) + ' (' + esc(e.variante) + ')</span><strong>' + (sub ? esc(sub.replace(/^ — /, '')) : 'A consultar') + '</strong></div>';
        }).join('');
        var totalLine = '<div class="kv-row" style="background:#080808;color:#fff;"><span style="color:#CBD5E1;">Total estimado</span><strong style="color:#FDE68A;">' + (showPrices ? esc(ars(totalArs)) : 'A consultar con el instructor') + '</strong></div>';
        sumEl.innerHTML = '<div class="kv-list">' + lines + totalLine + '</div>';
      }

      function adjustQty(it, variante, delta) {
        var key = it.id + '::' + variante;
        var cur = cart[key] ? cart[key].qty : 0;
        var next = Math.max(0, Math.min(20, cur + delta));
        if (next === 0) {
          delete cart[key];
        } else {
          cart[key] = {
            catalogId: it.id,
            nombre: it.nombre,
            variante: variante,
            qty: next,
            precioPublicoARS: it.precioPublicoARS
          };
        }
        renderList();
        updateCartUI();
      }

      function renderList() {
        var listEl = document.getElementById('cat-list');
        if (!listEl) return;
        var q = query.trim().toLowerCase();
        var filtered = items.filter(function(it){
          if (activeCat !== 'Todos' && it.categoria !== activeCat) return false;
          if (!q) return true;
          return (it.nombre + ' ' + it.subcategoria + ' ' + it.categoria + ' ' + (it.notas || '')).toLowerCase().indexOf(q) >= 0;
        });

        if (!filtered.length) {
          listEl.innerHTML = '<div class="card"><div class="hint">No encontramos artículos con ese filtro.</div></div>';
          return;
        }

        listEl.innerHTML = filtered.map(function(it){
          var vars = (it.variantes && it.variantes.length) ? it.variantes : ['Único'];
          var varCtrl = vars.length > 1
            ? '<select data-var-for="' + esc(it.id) + '" style="min-height:38px;padding:6px 10px;border-radius:10px;border:1px solid #CBD5E1;font-size:0.88rem;background:#fff;">' +
                vars.map(function(v){ return '<option value="' + esc(v) + '">' + esc(v) + '</option>'; }).join('') +
              '</select>'
            : '<span class="badge">' + esc(vars[0]) + '</span>';

          var activeQty = 0;
          Object.keys(cart).forEach(function(k){
            if (cart[k] && cart[k].catalogId === it.id) activeQty += cart[k].qty;
          });

          return '<div class="card" style="margin-bottom:10px;padding:14px;">' +
            '<div style="display:flex;justify-content:space-between;gap:10px;align-items:flex-start;">' +
              '<div style="min-width:0;flex:1;">' +
                '<div class="hint" style="font-size:0.74rem;text-transform:uppercase;font-weight:700;">' + esc(it.categoria) + (it.subcategoria && it.subcategoria !== it.categoria ? ' · ' + esc(it.subcategoria) : '') + '</div>' +
                '<strong style="font-size:0.98rem;display:block;margin:2px 0 4px;">' + esc(it.nombre) + '</strong>' +
                (it.notas ? '<div class="hint" style="font-size:0.8rem;">' + esc(it.notas) + '</div>' : '') +
              '</div>' +
              '<div style="text-align:right;flex-shrink:0;">' +
                '<div style="font-weight:900;font-size:0.98rem;color:' + (showPrices ? '#0F172A' : '#64748B') + ';">' + (showPrices ? esc(ars(it.precioPublicoARS)) : 'A consultar') + '</div>' +
                (activeQty > 0 ? '<span class="badge badge-green" style="margin-top:4px;">En pedido: ' + activeQty + '</span>' : '') +
              '</div>' +
            '</div>' +
            '<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;margin-top:10px;padding-top:10px;border-top:1px solid #F1F5F9;">' +
              '<div>' + varCtrl + '</div>' +
              '<div style="display:flex;align-items:center;gap:8px;">' +
                '<button type="button" data-step="-1" data-id="' + esc(it.id) + '" style="width:38px;height:38px;border-radius:10px;border:1px solid #CBD5E1;background:#F8FAFC;font-size:1.1rem;font-weight:800;cursor:pointer;">−</button>' +
                '<span style="min-width:22px;text-align:center;font-weight:800;">' + activeQty + '</span>' +
                '<button type="button" data-step="1" data-id="' + esc(it.id) + '" style="width:38px;height:38px;border-radius:10px;border:0;background:#ED3237;color:#fff;font-size:1.1rem;font-weight:800;cursor:pointer;">+</button>' +
              '</div>' +
            '</div>' +
          '</div>';
        }).join('');

        listEl.querySelectorAll('button[data-step]').forEach(function(btn){
          btn.addEventListener('click', function(){
            var id = btn.getAttribute('data-id');
            var step = Number(btn.getAttribute('data-step') || 0);
            var item = items.find(function(x){ return x.id === id; });
            if (!item) return;
            var v = selectedVariantFor(item);
            adjustQty(item, v, step);
          });
        });
      }

      document.getElementById('cat-search').addEventListener('input', function(e){
        query = e.target.value || '';
        renderList();
      });

      document.querySelectorAll('.cat-chip').forEach(function(chip){
        chip.addEventListener('click', function(){
          activeCat = chip.getAttribute('data-cat') || 'Todos';
          document.querySelectorAll('.cat-chip').forEach(function(c){
            var on = c === chip;
            c.style.background = on ? '#080808' : '#FFFFFF';
            c.style.color = on ? '#FFFFFF' : '#334155';
          });
          renderList();
        });
      });

      document.getElementById('chs-catalogo-form').addEventListener('submit', async function(ev){
        ev.preventDefault();
        var entries = cartEntries();
        if (!entries.length) return;
        var resBox = document.getElementById('cat-result');
        var btn = document.getElementById('cat-submit-btn');
        btn.disabled = true;
        var oldTxt = btn.textContent;
        btn.textContent = 'Enviando pedido...';
        resBox.innerHTML = '';

        var fd = new FormData(ev.target);
        var grupoRaw = String(fd.get('grupoSel') || '');
        var sede = grupoRaw.indexOf('::') >= 0 ? grupoRaw.split('::')[0] : (grupoRaw || 'Sede Principal');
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
          resBox.innerHTML = '<div class="alert alert-ok" style="margin-bottom:12px;">' + esc(json.message || 'Pedido enviado.') + waBtn + '</div>';
          cart = {};
          ev.target.reset();
          renderList();
          updateCartUI();
          resBox.scrollIntoView({ behavior: 'smooth', block: 'center' });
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
      : 'Elegí tu equipo oficial CHS sin fotos y enviá el pedido directo al Dojang.',
    badge: isEur ? 'España / Europa' : 'Catálogo AR',
    kicker: isEur ? 'CHUL HAK SAN · ITFU' : 'CHUL HAK SAN · ITFU ARGENTINA',
    instructorName: user.display_name,
    usted,
    bodyHtml,
    scriptJs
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

    <div class="inst-tabs">
      <button type="button" class="inst-tab active" data-inst-tab="register">Soy instructor nuevo</button>
      <button type="button" class="inst-tab" data-inst-tab="update">Ya tengo mi App</button>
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
    return new Response(null, {
      status: 301,
      headers: {
        Location: `/f/${encodeURIComponent(resolved.canonical)}/${encodeURIComponent(rawPage)}${url.search}`,
        'Cache-Control': 'no-store'
      }
    });
  }
  const user = resolved.user;
  const page = normalizePageKey(rawPage);
  if (page !== 'alta_instructor' && ['inscripcion', 'prueba', 'examen_form', 'torneo_form', 'catalogo'].includes(page)) {
    const sub = computeSubscriptionState(user);
    if (sub.status === 'suspended') {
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
  if (page === 'cumple') return htmlResponse(renderCumplePage(user, url));
  if (page === 'cuotas') {
    const dojangs = await readDojangsWithTurnos(db, user.id);
    return htmlResponse(renderCuotasPage(user, groups, dojangs));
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
  const allowed = await checkPublicRateLimit(db, user.id, ip);
  if (!allowed) {
    return jsonResponse({ ok: false, error: 'Demasiados envíos en poco tiempo. Esperá unos minutos.' }, 429);
  }

  let body;
  try {
    body = await request.json();
  } catch (_) {
    return jsonResponse({ ok: false, error: 'Datos inválidos.' }, 400);
  }

  const page = normalizePageKey(rawPage);
  const usted = user.formal_address === 'usted';

  if (page !== 'alta_instructor' && ['inscripcion', 'prueba', 'examen_form', 'torneo_form', 'catalogo'].includes(page)) {
    const sub = computeSubscriptionState(user);
    if (sub.status === 'suspended') {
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
        .prepare('SELECT * FROM users WHERE (login_handle = ? OR id = ?) AND status = "Activo" LIMIT 1')
        .bind(targetId, targetId)
        .first();
      if (!target || (user.role !== 'master' && target.superior_id !== user.id)) {
        return jsonResponse({ ok: false, error: 'Usuario no encontrado en esta línea.' }, 404);
      }
      const computed = await (async () => {
        const data = new TextEncoder().encode(`${target.pin_salt}:${pin}`);
        const digest = await crypto.subtle.digest('SHA-256', data);
        return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
      })();
      if (!timingSafeEqualHex(computed, target.pin_hash)) {
        return jsonResponse({ ok: false, error: 'PIN incorrecto.' }, 401);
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
          billing_exempt, subscription_status, paid_until, plan_code
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Activo', 50, '', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'trial', date('now', '+30 days'), 'red_chs')`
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
        ? `¡Bienvenido/a a Red CHS, ${displayName}! Su App CHS quedó armada con ${syncRes.dojangsCount} Dojangs y ${syncRes.turnosCount} turnos.`
        : `¡Listo, ${displayName}! Tu App CHS quedó armada con ${syncRes.dojangsCount} salones y ${syncRes.turnosCount} turnos (30 días de prueba gratis activos), lista para recibir a tus alumnos.`
    });
  }

  if (page === 'inscripcion') {
    const fullName = cleanText(body?.cognomeNome);
    const dob = cleanText(body?.dataDiNascita);
    const dni = cleanText(body?.dni);
    const esMenor = body?.esMenor === 'Sí' ? 'Sí' : 'No';
    const tutor = cleanText(body?.tutor || '');
    const tutorTel = cleanText(body?.tutorTelefono || '');
    const retiro = cleanText(body?.retiroAutorizados || '');
    const tel = cleanText(body?.cellulare);
    const email = cleanText(body?.email);
    const dir = cleanText(body?.direccion);
    const emerg = cleanText(body?.contactoEmergencia);
    const rgpdOk = body?.rgpdAceptado === 'Sí' || body?.rgpdAceptado === 'on' || body?.rgpdAceptado === true;
    const autorizaImagen =
      user.currency === 'EUR'
        ? (body?.autorizaImagen === 'Sí' || body?.autorizaImagen === 'on' || body?.autorizaImagen === true ? 'Sí' : 'No')
        : '';
    const rgpdAceptado = user.currency === 'EUR' && rgpdOk ? 'Sí' : '';

    if (!fullName || !dob || !dni || !tel || !email || !dir || !emerg) {
      return jsonResponse({ ok: false, error: 'Completá todos los campos obligatorios marcados con *.' }, 400);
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
          tutor_telefono, retiro_autorizados, contacto_emergencia, autoriza_imagen, rgpd_aceptado, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'Activo', 'Mensual', ?, ?, ?, ?, ?, ?, 'No', ?, 'Pendiente', ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`
      )
      .bind(
        studentId,
        user.id,
        fullName,
        nomeBreve,
        grp.sede,
        grp.groupId || grp.label,
        cleanText(body?.grado || '10° Kup (Blanco)'),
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
        rgpdAceptado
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
        cleanText(body?.tutor || ''),
        cleanText(body?.fasciaEta || 'Infantil'),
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
      const newId = `EX-${user.id.toUpperCase()}-${new Date().getFullYear()}`;
      await db
        .prepare(
          'INSERT INTO exams (id, tenant_id, fecha, tipo, evento, sede, tarifa_examen, estado) VALUES (?, ?, ?, "Examen Gup", "Próximo Examen Gup", "Mendoza", 80000, "Abierto")'
        )
        .bind(newId, user.id, new Date().toISOString().slice(0, 10))
        .run();
      exam = await db.prepare('SELECT * FROM exams WHERE tenant_id = ? AND id = ?').bind(user.id, newId).first();
    }

    const matched = await db
      .prepare('SELECT id FROM students WHERE tenant_id = ? AND LOWER(cognome_nome) = LOWER(?) LIMIT 1')
      .bind(user.id, alumno)
      .first();
    const studentId = matched?.id || `EXT-${Date.now().toString(36).toUpperCase()}`;
    const grp = parseGroupSelection(body?.grupoSel);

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
        cleanText(body?.gradoActual || '10° Kup (Blanco)'),
        cleanText(body?.gradoAspira || '9° Kup (Blanco p/Amarillo)'),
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
    const alumno = cleanText(body?.alumno);
    const edad = cleanText(body?.edad);
    const tel = cleanText(body?.telefono);
    const tul = body?.modalidadTul === true || body?.modalidadTul === 'on' || body?.modalidadTul === 'true' ? 1 : 0;
    const lucha = body?.modalidadLucha === true || body?.modalidadLucha === 'on' || body?.modalidadLucha === 'true' ? 1 : 0;

    if (!alumno || !edad || !tel) {
      return jsonResponse({ ok: false, error: 'Completá nombre, edad/fecha de nacimiento y teléfono.' }, 400);
    }
    if (!tul && !lucha) {
      return jsonResponse({ ok: false, error: 'Seleccioná al menos una modalidad (Tul o Lucha).' }, 400);
    }

    let torneo = await db
      .prepare('SELECT * FROM tournaments WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 1')
      .bind(user.id)
      .first();
    if (!torneo) {
      const tid = `TOR-${user.id.toUpperCase()}-${new Date().getFullYear()}`;
      await db
        .prepare(
          'INSERT INTO tournaments (id, tenant_id, fecha, nombre, sede, estado) VALUES (?, ?, ?, "Torneo Provincial ITFU", "Mendoza", "Abierto")'
        )
        .bind(tid, user.id, new Date().toISOString().slice(0, 10))
        .run();
      torneo = await db.prepare('SELECT * FROM tournaments WHERE tenant_id = ? AND id = ?').bind(user.id, tid).first();
    }

    const grp = parseGroupSelection(body?.grupoSel);
    const entryId = `TEN-${Date.now().toString(36).toUpperCase()}`;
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
        cleanText(body?.edad || ''),
        edad,
        cleanText(body?.grado || '10° Kup (Blanco)'),
        cleanText(body?.pesoKg || ''),
        grp.sede,
        tel,
        cleanText(body?.email || ''),
        body?.esMenor === 'Sí' ? 'Sí' : 'No',
        cleanText(body?.tutor || ''),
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

  return jsonResponse({ ok: false, error: 'Este enlace no admite envíos.' }, 400);
}
