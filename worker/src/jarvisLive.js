import { checkRateLimit, sha256Hex, timingSafeEqualHex } from './auth.js';

export const JARVIS_LIVE_MODEL = 'gemini-live-1';
const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta';
const SESSION_RATE_MAX = 12;
const SESSION_RATE_WINDOW_MS = 60 * 60 * 1000;
const TOOL_RATE_MAX = 30;
const TOOL_RATE_WINDOW_MS = 60 * 1000;
const REVOKE_RATE_MAX = 20;
const REVOKE_RATE_WINDOW_MS = 60 * 1000;
const BRIEF_RATE_MAX = 20;
const BRIEF_RATE_WINDOW_MS = 60 * 60 * 1000;
const TOKEN_TTL_MS = 20 * 60 * 1000;

export const ALLOWED_PROPOSED_TOOLS = new Set([
  'ADD_TASK',
  'UPDATE_CAJA',
  'RECORD_STUDENT_FEE',
  'RECORD_ATTENDANCE',
  'UPSERT_STUDENT',
  'ADD_EXAM_CANDIDATE',
  'ADD_TRIAL',
  'UPSERT_STOCK_ITEM',
  'CREATE_MATERIAL_ORDER',
  'CREATE_SUPERIOR_NOTICE',
  'SUBMIT_FEEDBACK'
]);

const FORBIDDEN_PII_KEYS = new Set([
  'students',
  'alumnos',
  'allievi',
  'cognome_nome',
  'cognomenome',
  'nombre',
  'apellido',
  'name',
  'email',
  'correo',
  'phone',
  'telefono',
  'cellulare',
  'dni',
  'nie',
  'cf',
  'codicefiscale',
  'direccion',
  'address',
  'salute',
  'salutenote',
  'obrasocial',
  'tutor',
  'tutortelefono',
  'pin',
  'pin_hash',
  'pin_salt',
  'token',
  'auth_token',
  'secret',
  'apikey',
  'api_key'
]);

const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const PHONE_RE = /(?:\+?\d[\d\s\-()]{6,16}\d)/g;
const INTERACTION_ID_RE = /^[A-Za-z0-9_.:-]{6,128}$/;
const AUTH_TOKEN_RAW_RE = /^[A-Za-z0-9_-]{8,256}$/;

export function isJarvisLiveEnabled(env) {
  return String(env?.JARVIS_LIVE_ENABLED || 'false').trim().toLowerCase() === 'true';
}

export function resolveJarvisVoice(user) {
  return user?.role === 'master' ? 'Charon' : 'Fola';
}

export function resolveJarvisLanguage(user) {
  const loc = String(user?.locale || '').trim();
  if (loc) return loc;
  return user?.currency === 'EUR' ? 'es-ES' : 'es-AR';
}

export function stripAuthTokenPrefix(rawToken) {
  const clean = String(rawToken || '').trim();
  return clean.startsWith('auth_tokens/') ? clean.slice('auth_tokens/'.length) : clean;
}

export function redactPiiText(raw, maxLen = 220) {
  return String(raw ?? '')
    .replace(EMAIL_RE, '[email_redacted]')
    .replace(PHONE_RE, (m) => (m.replace(/\D/g, '').length >= 8 ? '[phone_redacted]' : m))
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

export function sanitizeBrief0Pii(value, depth = 0) {
  if (depth > 4) return null;
  if (value === null || value === undefined) return value;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  if (typeof value === 'string') return redactPiiText(value, 240);
  if (Array.isArray(value)) {
    return value.slice(0, 20).map((item) => sanitizeBrief0Pii(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      const low = String(k || '').toLowerCase();
      const isSafeAggregateNum =
        typeof v === 'number' &&
        Number.isFinite(v) &&
        /(count|total)$/i.test(low) &&
        !/(password|secret|token|pin|iban|email|phone|tel|dni|nie|nif|cuit|codice|salute|salud|medic|tutor|birth|address|contact)/i.test(low);
      if (!isSafeAggregateNum) {
        if (FORBIDDEN_PII_KEYS.has(low)) continue;
        if (/(password|secret|token|pin|iban|email|correo|phone|tel|cel|mobile|whatsapp|wsp|contact|dni|nie|nif|cuit|codice|salute|salud|medic|tutor|birth|nascita|direccion|address|student|alumno|alliev|cognom|apellido|nombre|name)/i.test(low)) {
          continue;
        }
      }
      out[k] = sanitizeBrief0Pii(v, depth + 1);
    }
    return out;
  }
  return null;
}

export async function signJarvisSession(secretKey, userId, interactionId, tokenRaw) {
  const rawSecret = String(secretKey || '').trim();
  if (!rawSecret) return '';
  const payload = `${String(userId || '')}|${String(interactionId || '')}|${stripAuthTokenPrefix(tokenRaw)}`;
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(rawSecret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload));
  return Array.from(new Uint8Array(sig), (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function verifyJarvisSessionSig(secretKey, userId, interactionId, tokenRaw, providedSig) {
  const expected = await signJarvisSession(secretKey, userId, interactionId, tokenRaw);
  if (!expected || !providedSig) return false;
  return timingSafeEqualHex(expected, String(providedSig || '').trim().toLowerCase());
}

function getSigningSecret(env) {
  return String(env?.BRIDGE_SYNC_SECRET || env?.GEMINI_API_KEY || '').trim();
}

export async function fetchSegretariaBrief0Pii(env, query = '', fetchImpl = fetch, timeoutMs = 4500) {
  const url = String(env?.SEGRETARIA_BRIDGE_URL || '').trim();
  const bridgeSecret = String(env?.BRIDGE_SYNC_SECRET || '').trim();
  if (!url || !bridgeSecret) {
    return {
      available: false,
      reason: 'not_configured',
      summary: null
    };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(1000, Number(timeoutMs) || 4500));
  try {
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      redirect: 'follow',
      signal: controller.signal,
      body: JSON.stringify({
        action: 'BRIDGE_GET_JARVIS_BRIEF_0PII',
        bridgeSecret,
        payload: { query: redactPiiText(query, 180) }
      })
    });
    if (!res.ok) {
      return { available: false, reason: `http_${res.status}`, summary: null };
    }
    const json = await res.json();
    if (!json || json.ok === false) {
      return { available: false, reason: 'bridge_error', summary: null };
    }
    return {
      available: true,
      reason: 'ok',
      summary: sanitizeBrief0Pii(json.data || {})
    };
  } catch (err) {
    return {
      available: false,
      reason: err?.name === 'AbortError' ? 'timeout' : 'network_error',
      summary: null
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function buildDojangBrief0Pii(
  db,
  env,
  user,
  { includeSegretaria = false, query = '', fetchImpl = fetch, segretariaTimeoutMs = 4500 } = {}
) {
  const tenantId = String(user?.id || '');
  const isMaster = user?.role === 'master';
  const currency = String(user?.currency || 'ARS');

  const safeFirstCount = async (sql, args = []) => {
    try {
      const row = await db.prepare(sql).bind(...args).first();
      return Number(row?.cnt ?? row?.total ?? 0);
    } catch (_) {
      return 0;
    }
  };

  if (isMaster) {
    let arezzoSnapshot = null;
    try {
      const snap = await db
        .prepare(
          "SELECT region_key, sedes, activos, kids, adultos, instructores, updated_at FROM international_snapshots WHERE region_key = 'ITA_AREZZO' LIMIT 1"
        )
        .first();
      if (snap) {
        arezzoSnapshot = {
          region: 'ITA_AREZZO',
          sedes: Number(snap.sedes || 0),
          activos: Number(snap.activos || 0),
          kids: Number(snap.kids || 0),
          adultos: Number(snap.adultos || 0),
          instructores: Number(snap.instructores || 0),
          updatedAt: String(snap.updated_at || '')
        };
      }
    } catch (_) {}

    const [
      instructorsActive,
      networkSedes,
      networkActivos,
      openExamsNetwork,
      pendingOrdersNetwork,
      pendingNotices
    ] = await Promise.all([
      safeFirstCount("SELECT COUNT(*) AS cnt FROM users WHERE status = 'Activo' AND role != 'master'"),
      safeFirstCount('SELECT COALESCE(SUM(sedes_count), 0) AS total FROM network_rollups'),
      safeFirstCount('SELECT COALESCE(SUM(active_students), 0) AS total FROM network_rollups'),
      safeFirstCount("SELECT COUNT(*) AS cnt FROM exams WHERE LOWER(estado) = 'abierto'"),
      safeFirstCount(
        "SELECT COUNT(*) AS cnt FROM material_orders WHERE submitted_to_superior = 1 AND LOWER(stato) NOT IN ('entregado', 'cancelado')"
      ),
      safeFirstCount("SELECT COUNT(*) AS cnt FROM superior_notices WHERE status = 'Pendiente'")
    ]);

    const brief = {
      privacy: '0_PII',
      scope: 'master_aggregate',
      generatedAt: new Date().toISOString(),
      arezzo: arezzoSnapshot,
      redChs: {
        instructorsActive,
        networkSedes,
        networkActivos,
        openExamsCount: openExamsNetwork,
        pendingOrdersCount: pendingOrdersNetwork,
        pendingNoticesCount: pendingNotices
      }
    };

    if (includeSegretaria) {
      brief.segretaria = await fetchSegretariaBrief0Pii(env, query, fetchImpl, segretariaTimeoutMs);
    }

    return sanitizeBrief0Pii(brief);
  }

  // Instructores y directores no-master: ESTRICTAMENTE totales agregados de su propio tenant_id
  const [
    activeStudentsCount,
    sedesCount,
    turnosCount,
    feeAlertsVencidas,
    feeAlertsEsteMes,
    pendingTrialsCount,
    openExamsCount,
    openExamCandidatesCount,
    pendingOrdersCount,
    stockLowCount,
    cajaDisponibleTotal
  ] = await Promise.all([
    safeFirstCount(
      "SELECT COUNT(*) AS cnt FROM students WHERE tenant_id = ? AND LOWER(stato) NOT IN ('baja', 'inactivo', 'inattivo')",
      [tenantId]
    ),
    safeFirstCount('SELECT COUNT(*) AS cnt FROM dojangs WHERE tenant_id = ? AND active = 1', [tenantId]),
    safeFirstCount('SELECT COUNT(*) AS cnt FROM groups_turnos WHERE tenant_id = ? AND active = 1', [tenantId]),
    safeFirstCount(
      "SELECT COUNT(*) AS cnt FROM students WHERE tenant_id = ? AND LOWER(stato) NOT IN ('baja', 'inactivo', 'inattivo') AND cuota_estado = 'Vencida'",
      [tenantId]
    ),
    safeFirstCount(
      "SELECT COUNT(*) AS cnt FROM students WHERE tenant_id = ? AND LOWER(stato) NOT IN ('baja', 'inactivo', 'inattivo') AND cuota_estado IN ('Este mes', 'Pendiente')",
      [tenantId]
    ),
    safeFirstCount(
      "SELECT COUNT(*) AS cnt FROM trials WHERE tenant_id = ? AND LOWER(stato) IN ('reservada', 'prenotata')",
      [tenantId]
    ),
    safeFirstCount("SELECT COUNT(*) AS cnt FROM exams WHERE tenant_id = ? AND LOWER(estado) = 'abierto'", [tenantId]),
    safeFirstCount(
      `SELECT COUNT(*) AS cnt
       FROM exam_candidates ec
       JOIN exams e ON e.tenant_id = ec.tenant_id AND e.id = ec.exam_id
       WHERE ec.tenant_id = ? AND LOWER(e.estado) = 'abierto'`,
      [tenantId]
    ),
    safeFirstCount(
      "SELECT COUNT(*) AS cnt FROM material_orders WHERE tenant_id = ? AND LOWER(stato) NOT IN ('entregado', 'cancelado')",
      [tenantId]
    ),
    safeFirstCount(
      'SELECT COUNT(*) AS cnt FROM stock_items WHERE tenant_id = ? AND archived = 0 AND disponible <= 1',
      [tenantId]
    ),
    safeFirstCount(
      'SELECT COALESCE(SUM(balance), 0) AS total FROM caja_accounts WHERE tenant_id = ? AND is_apartado = 0',
      [tenantId]
    )
  ]);

  return sanitizeBrief0Pii({
    privacy: '0_PII',
    scope: 'tenant_aggregate',
    generatedAt: new Date().toISOString(),
    currency,
    totals: {
      activeStudentsCount,
      sedesCount: Math.max(sedesCount, turnosCount > 0 ? 1 : 0),
      turnosCount,
      feeAlertsVencidas,
      feeAlertsEsteMes,
      pendingTrialsCount,
      openExamsCount,
      openExamCandidatesCount,
      pendingOrdersCount,
      stockLowCount,
      cajaDisponibleTotal
    }
  });
}

export function buildJarvisTools(user) {
  const isMaster = user?.role === 'master';
  const tools = [
    {
      type: 'function',
      name: 'refresh_dojang_brief',
      description: 'Actualiza los KPIs agregados 0_PII permitidos para esta cuenta (sin nombres ni datos privados).',
      parameters: {
        type: 'object',
        properties: {}
      }
    },
    {
      type: 'function',
      name: 'proponer_accion_app',
      description:
        'Propone una acción para que el usuario la revise y apruebe en pantalla. NUNCA escribe ni borra nada directamente en la base de datos.',
      parameters: {
        type: 'object',
        properties: {
          tool: {
            type: 'string',
            enum: isMaster
              ? [...ALLOWED_PROPOSED_TOOLS].filter((t) => t !== 'CREATE_SUPERIOR_NOTICE')
              : [...ALLOWED_PROPOSED_TOOLS]
          },
          summary: {
            type: 'string',
            description: 'Descripción breve de la acción propuesta para mostrar en pantalla.'
          },
          args: {
            type: 'object',
            description: 'Parámetros sugeridos (se revisan antes de ejecutar).'
          }
        },
        required: ['tool', 'summary']
      }
    }
  ];

  if (isMaster) {
    tools.push({
      type: 'function',
      name: 'consultar_segretaria_readonly',
      description: 'Consulta el resumen operativo 0_PII de Segretaria en modo solo lectura (exclusivo para Maestro).',
      parameters: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description: 'Tema agregado a consultar (sin nombres, correos ni datos personales).'
          }
        }
      }
    });
  }

  return tools;
}

export function buildJarvisSystemInstruction(user, brief) {
  const isMaster = user?.role === 'master';
  const isUsted = user?.formal_address === 'usted' || isMaster;
  const tone = isUsted
    ? 'PROTOCOLO MARCIAL OBLIGATORIO: Trate SIEMPRE DE USTED y con máximo respeto formal a Sabomnim Emanuel Fernández y a toda autoridad nombrada como Sabom, Sabonim, Sabomnim, Maestro o Gran Maestro. Nunca use voseo ni apodos.'
    : 'Trato respetuoso, breve y claro en español. Si menciona a cualquier Sabom, Sabonim, Sabomnim o Maestro, trátelo SIEMPRE de usted.';

  return [
    'Sos Jarvis Live, asistente de voz en modo 0_PII para Taekwon-Do ITFU · CHUL HAK SAN.',
    'IDIOMA: Respondé SIEMPRE en español con respuestas cortas y naturales para voz (máximo 2–3 frases por turno).',
    tone,
    'VOCABULARIO ITFU: usá Dojang (nunca tatami), Dobok, Tul, Gup (nunca Kup ni Oss).',
    'PRIVACIDAD ESTRICTA 0_PII: No conocés ni debés pedir nombres completos, DNI, teléfonos, correos, direcciones ni datos médicos de alumnos. Si el usuario menciona uno, no lo repitas ni lo guardes.',
    'CONFIRMACIÓN HUMANA: Nunca afirmes que ya guardaste un cambio en la base de datos. Para registrar cualquier movimiento, prueba, stock o aviso, usá proponer_accion_app para que aparezca la tarjeta de confirmación en pantalla.',
    isMaster
      ? 'Tenés acceso a refresh_dojang_brief, consultar_segretaria_readonly (solo lectura 0_PII) y proponer_accion_app.'
      : 'Solo ves los totales agregados propios de este Dojang. Tenés acceso a refresh_dojang_brief y proponer_accion_app.',
    `KPIs agregados actuales (0_PII): ${JSON.stringify(brief || {})}`
  ].join('\n');
}

export function validateProposedAction(user, rawArgs) {
  const obj = rawArgs && typeof rawArgs === 'object' ? rawArgs : {};
  const tool = String(obj.tool || '').trim().toUpperCase();
  if (!ALLOWED_PROPOSED_TOOLS.has(tool)) {
    return {
      ok: false,
      errorCode: 'DISALLOWED_TOOL',
      error: `La acción "${tool || 'desconocida'}" no está permitida en Jarvis Live.`
    };
  }
  if (tool === 'CREATE_SUPERIOR_NOTICE' && user?.role === 'master') {
    return {
      ok: false,
      errorCode: 'FORBIDDEN',
      error: 'Esta cuenta es la autoridad principal y no envía avisos a un superior.'
    };
  }
  const summary = redactPiiText(obj.summary || `Acción propuesta: ${tool}`, 180);
  const rawInner = obj.args && typeof obj.args === 'object' && !Array.isArray(obj.args) ? obj.args : {};
  const safeInner = {};
  for (const [k, v] of Object.entries(rawInner)) {
    const low = String(k).toLowerCase();
    if (/(delete|drop|sql|admin|billing|stripe|pin|password|secret|token)/i.test(low)) continue;
    safeInner[k] = typeof v === 'string' ? redactPiiText(v, 180) : typeof v === 'number' || typeof v === 'boolean' ? v : null;
  }
  return {
    ok: true,
    action: {
      tool,
      summary,
      ...safeInner
    }
  };
}

function logJarvisMetric(event, fields) {
  console.log(
    JSON.stringify({
      event,
      ...fields
    })
  );
}

function disabledResponse() {
  return {
    status: 503,
    body: {
      ok: false,
      errorCode: 'JARVIS_LIVE_DISABLED',
      error: 'Modo Jarvis Live aún no está habilitado. Podés seguir usando el Chat IA normal.'
    }
  };
}

function missingKeyResponse() {
  return {
    status: 503,
    body: {
      ok: false,
      errorCode: 'GEMINI_KEY_MISSING',
      error: 'Falta configurar GEMINI_API_KEY en el servidor para iniciar Jarvis Live.'
    }
  };
}

export async function handleJarvisSession(env, db, user, payload = {}, fetchImpl = fetch) {
  const startedAt = Date.now();
  if (!isJarvisLiveEnabled(env)) {
    logJarvisMetric('jarvis_live_session', { status: 'disabled', latencyMs: Date.now() - startedAt });
    return disabledResponse();
  }
  const apiKey = String(env?.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    logJarvisMetric('jarvis_live_session', { status: 'missing_key', latencyMs: Date.now() - startedAt });
    return missingKeyResponse();
  }

  const hourBucket = new Date().toISOString().slice(0, 13);
  const rl = await checkRateLimit(db, `jarvis_session:${user.id}:${hourBucket}`, SESSION_RATE_MAX, SESSION_RATE_WINDOW_MS);
  if (!rl.allowed) {
    logJarvisMetric('jarvis_live_session', { status: 'rate_limited', latencyMs: Date.now() - startedAt });
    return {
      status: 429,
      retryAfter: 3600,
      body: {
        ok: false,
        errorCode: 'RATE_LIMITED',
        error: 'Alcanzaste el límite por hora de sesiones Jarvis Live.'
      }
    };
  }

  const isMaster = user.role === 'master';
  const voice = resolveJarvisVoice(user);
  const language = resolveJarvisLanguage(user);
  const brief = await buildDojangBrief0Pii(db, env, user, { includeSegretaria: isMaster, fetchImpl });
  const systemInstruction = buildJarvisSystemInstruction(user, brief);
  const tools = buildJarvisTools(user);

  const createRes = await fetchImpl(`${GEMINI_API_BASE}/interactions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey
    },
    body: JSON.stringify({
      model: JARVIS_LIVE_MODEL,
      store: false,
      system_instruction: systemInstruction,
      tools,
      generation_config: {
        thinking_level: 'low',
        speech_config: [{ voice, language }]
      }
    })
  });

  if (!createRes.ok) {
    logJarvisMetric('jarvis_live_session', { status: `upstream_create_${createRes.status}`, latencyMs: Date.now() - startedAt });
    return {
      status: 502,
      body: {
        ok: false,
        errorCode: 'GEMINI_SESSION_ERROR',
        error: 'No se pudo iniciar la sesión de voz en Gemini Live.'
      }
    };
  }

  const interaction = await createRes.json();
  const interactionId = String(interaction?.id || '').trim();
  if (!interactionId || !INTERACTION_ID_RE.test(interactionId)) {
    logJarvisMetric('jarvis_live_session', { status: 'invalid_interaction_id', latencyMs: Date.now() - startedAt });
    return {
      status: 502,
      body: {
        ok: false,
        errorCode: 'GEMINI_SESSION_ERROR',
        error: 'Respuesta inválida al crear la sesión Live.'
      }
    };
  }

  const expireTime = new Date(Date.now() + TOKEN_TTL_MS).toISOString();
  const tokRes = await fetchImpl(`${GEMINI_API_BASE}/interactions/${encodeURIComponent(interactionId)}/auth_tokens`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey
    },
    body: JSON.stringify({ expire_time: expireTime })
  });

  if (!tokRes.ok) {
    logJarvisMetric('jarvis_live_session', { status: `upstream_token_${tokRes.status}`, latencyMs: Date.now() - startedAt });
    return {
      status: 502,
      body: {
        ok: false,
        errorCode: 'GEMINI_TOKEN_ERROR',
        error: 'No se pudo emitir el token efímero de voz.'
      }
    };
  }

  const tokenData = await tokRes.json();
  const authToken = String(tokenData?.auth_token || '').trim();
  const tokenRaw = stripAuthTokenPrefix(authToken);
  if (!authToken || !AUTH_TOKEN_RAW_RE.test(tokenRaw)) {
    logJarvisMetric('jarvis_live_session', { status: 'invalid_auth_token', latencyMs: Date.now() - startedAt });
    return {
      status: 502,
      body: {
        ok: false,
        errorCode: 'GEMINI_TOKEN_ERROR',
        error: 'Token efímero inválido.'
      }
    };
  }

  const sessionSig = await signJarvisSession(getSigningSecret(env), user.id, interactionId, tokenRaw);
  logJarvisMetric('jarvis_live_session', { status: 'ok', voice, latencyMs: Date.now() - startedAt });

  return {
    status: 200,
    body: {
      ok: true,
      data: {
        interactionId,
        authToken,
        expiresAt: tokenData?.expires_at || expireTime,
        sessionSig,
        model: JARVIS_LIVE_MODEL,
        voice,
        language,
        privacy: '0_PII',
        brief
      }
    }
  };
}

export async function handleJarvisToolCall(env, db, user, payload = {}, fetchImpl = fetch) {
  const startedAt = Date.now();
  if (!isJarvisLiveEnabled(env)) {
    logJarvisMetric('jarvis_live_tool', { tool: 'unknown', status: 'disabled', latencyMs: Date.now() - startedAt });
    return disabledResponse();
  }

  const minBucket = new Date().toISOString().slice(0, 16);
  const rl = await checkRateLimit(db, `jarvis_tool:${user.id}:${minBucket}`, TOOL_RATE_MAX, TOOL_RATE_WINDOW_MS);
  if (!rl.allowed) {
    logJarvisMetric('jarvis_live_tool', { tool: 'rate_limit', status: 'rate_limited', latencyMs: Date.now() - startedAt });
    return {
      status: 429,
      retryAfter: 60,
      body: {
        ok: false,
        errorCode: 'RATE_LIMITED',
        error: 'Demasiadas llamadas a herramientas en un minuto.'
      }
    };
  }

  const callId = String(payload?.callId || payload?.call_id || '').trim().slice(0, 128);
  const toolName = String(payload?.name || payload?.tool || '').trim();
  const rawArgs = payload?.arguments && typeof payload.arguments === 'object'
    ? payload.arguments
    : (payload?.args && typeof payload.args === 'object' ? payload.args : {});

  if (toolName === 'refresh_dojang_brief') {
    const brief = await buildDojangBrief0Pii(db, env, user, { includeSegretaria: user.role === 'master', fetchImpl });
    logJarvisMetric('jarvis_live_tool', { tool: toolName, status: 'ok', latencyMs: Date.now() - startedAt });
    return {
      status: 200,
      body: {
        ok: true,
        data: {
          callId,
          name: toolName,
          isError: false,
          result: brief
        }
      }
    };
  }

  if (toolName === 'consultar_segretaria_readonly') {
    if (user.role !== 'master') {
      logJarvisMetric('jarvis_live_tool', { tool: toolName, status: 'forbidden', latencyMs: Date.now() - startedAt });
      return {
        status: 403,
        body: {
          ok: false,
          errorCode: 'FORBIDDEN',
          error: 'Solo la cuenta Maestro puede consultar el resumen de Segretaria.'
        }
      };
    }
    const query = redactPiiText(rawArgs?.query || '', 180);
    const out = await fetchSegretariaBrief0Pii(env, query, fetchImpl);
    logJarvisMetric('jarvis_live_tool', { tool: toolName, status: out.available ? 'ok' : 'unavailable', latencyMs: Date.now() - startedAt });
    return {
      status: 200,
      body: {
        ok: true,
        data: {
          callId,
          name: toolName,
          isError: false,
          result: out
        }
      }
    };
  }

  if (toolName === 'proponer_accion_app') {
    const check = validateProposedAction(user, rawArgs);
    if (!check.ok) {
      logJarvisMetric('jarvis_live_tool', { tool: toolName, status: 'rejected', latencyMs: Date.now() - startedAt });
      return {
        status: 400,
        body: {
          ok: false,
          errorCode: check.errorCode,
          error: check.error
        }
      };
    }
    // NUNCA escribe en D1: devuelve la propuesta para confirmación humana explícita en pantalla.
    logJarvisMetric('jarvis_live_tool', { tool: toolName, status: 'pending_approval', latencyMs: Date.now() - startedAt });
    return {
      status: 200,
      body: {
        ok: true,
        data: {
          callId,
          name: toolName,
          isError: false,
          result: {
            status: 'pending_approval',
            requiresHumanApproval: true,
            action: check.action,
            message: 'Acción preparada en pantalla. Requiere confirmación humana para guardarse.'
          }
        }
      }
    };
  }

  logJarvisMetric('jarvis_live_tool', { tool: 'unknown', status: 'rejected', latencyMs: Date.now() - startedAt });
  return {
    status: 400,
    body: {
      ok: false,
      errorCode: 'UNKNOWN_TOOL',
      error: 'Herramienta no permitida en Jarvis Live.'
    }
  };
}

export async function handleJarvisRevoke(env, db, user, payload = {}, fetchImpl = fetch) {
  const startedAt = Date.now();
  if (!isJarvisLiveEnabled(env)) {
    logJarvisMetric('jarvis_live_revoke', { status: 'disabled', latencyMs: Date.now() - startedAt });
    return disabledResponse();
  }
  const apiKey = String(env?.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    logJarvisMetric('jarvis_live_revoke', { status: 'missing_key', latencyMs: Date.now() - startedAt });
    return missingKeyResponse();
  }

  const minBucket = new Date().toISOString().slice(0, 16);
  const rl = await checkRateLimit(db, `jarvis_revoke:${user.id}:${minBucket}`, REVOKE_RATE_MAX, REVOKE_RATE_WINDOW_MS);
  if (!rl.allowed) {
    logJarvisMetric('jarvis_live_revoke', { status: 'rate_limited', latencyMs: Date.now() - startedAt });
    return {
      status: 429,
      retryAfter: 60,
      body: {
        ok: false,
        errorCode: 'RATE_LIMITED',
        error: 'Demasiadas revocaciones en un minuto.'
      }
    };
  }

  const interactionId = String(payload?.interactionId || '').trim();
  const tokenRaw = stripAuthTokenPrefix(payload?.authToken || '');
  const sessionSig = String(payload?.sessionSig || '').trim();

  if (!INTERACTION_ID_RE.test(interactionId) || !AUTH_TOKEN_RAW_RE.test(tokenRaw)) {
    logJarvisMetric('jarvis_live_revoke', { status: 'invalid_params', latencyMs: Date.now() - startedAt });
    return {
      status: 400,
      body: {
        ok: false,
        errorCode: 'VALIDATION_ERROR',
        error: 'Parámetros de sesión inválidos.'
      }
    };
  }

  const validOwner = await verifyJarvisSessionSig(getSigningSecret(env), user.id, interactionId, tokenRaw, sessionSig);
  if (!validOwner) {
    logJarvisMetric('jarvis_live_revoke', { status: 'forbidden', latencyMs: Date.now() - startedAt });
    return {
      status: 403,
      body: {
        ok: false,
        errorCode: 'FORBIDDEN',
        error: 'Firma de sesión inválida para este usuario.'
      }
    };
  }

  const delRes = await fetchImpl(
    `${GEMINI_API_BASE}/interactions/${encodeURIComponent(interactionId)}/auth_tokens/${encodeURIComponent(tokenRaw)}`,
    {
      method: 'DELETE',
      headers: {
        'x-goog-api-key': apiKey
      }
    }
  );

  const ok = delRes.ok || delRes.status === 404;
  logJarvisMetric('jarvis_live_revoke', { status: ok ? 'ok' : `upstream_${delRes.status}`, latencyMs: Date.now() - startedAt });
  return {
    status: ok ? 200 : 502,
    body: ok
      ? { ok: true, data: { revoked: true } }
      : { ok: false, errorCode: 'REVOKE_FAILED', error: 'No se pudo revocar el token efímero.' }
  };
}

const BRIEF_SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Cache-Control': 'no-store',
  'Access-Control-Allow-Origin': '*'
};

function stripMarkdownAndEmojis(raw) {
  return String(raw ?? '')
    .replace(/\p{Extended_Pictographic}|\uFE0F|\u200D/gu, ' ')
    .replace(/[*_`~#>]+/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

export function formatSpokenJarvisBrief0Pii(brief) {
  const parts = ['Hola Pablo, acá tenés tu resumen operativo de Chul Hak San.'];
  const arezzo = brief?.arezzo;
  if (arezzo && (Number(arezzo.activos || 0) > 0 || Number(arezzo.sedes || 0) > 0)) {
    const activos = Number(arezzo.activos || 0);
    const sedes = Number(arezzo.sedes || 0);
    const kids = Number(arezzo.kids || 0);
    const adultos = Number(arezzo.adultos || 0);
    let line = `En Arezzo tenés ${activos} alumnos activos en ${sedes} sedes`;
    if (kids > 0 || adultos > 0) {
      line += `, con ${kids} infantiles y ${adultos} adultos`;
    }
    parts.push(`${line}.`);
  }

  const red = brief?.redChs || {};
  const netActivos = Number(red.networkActivos || 0);
  const netSedes = Number(red.networkSedes || 0);
  const instActivos = Number(red.instructorsActive || 0);
  parts.push(
    `En la Red CHS hay ${netActivos} alumnos activos en ${netSedes} sedes y ${instActivos} instructores activos.`
  );

  const openExams = Number(red.openExamsCount || 0);
  if (openExams > 0) {
    parts.push(`Tenés ${openExams} ${openExams === 1 ? 'examen abierto' : 'exámenes abiertos'}.`);
  }
  const pendingOrders = Number(red.pendingOrdersCount || 0);
  if (pendingOrders > 0) {
    parts.push(
      `Hay ${pendingOrders} ${pendingOrders === 1 ? 'pedido de material pendiente' : 'pedidos de material pendientes'}.`
    );
  }
  const pendingNotices = Number(red.pendingNoticesCount || 0);
  if (pendingNotices > 0) {
    parts.push(
      `Tenés ${pendingNotices} ${pendingNotices === 1 ? 'aviso pendiente' : 'avisos pendientes'} de instructores.`
    );
  }

  const seg = brief?.segretaria;
  if (seg?.available && seg?.summary && typeof seg.summary === 'object') {
    const s = seg.summary;
    const tasks = s.pendingTasksCount ?? s.pendientesCount ?? s.tareasPendientes;
    const events = s.todayEventsCount ?? s.eventosHoy ?? s.eventsCount;
    const segBits = [];
    if (Number.isFinite(Number(tasks))) {
      const n = Number(tasks);
      segBits.push(`${n} ${n === 1 ? 'tarea pendiente' : 'tareas pendientes'}`);
    }
    if (Number.isFinite(Number(events))) {
      const n = Number(events);
      segBits.push(`${n} ${n === 1 ? 'evento hoy' : 'eventos hoy'}`);
    }
    const rawNote = stripMarkdownAndEmojis(s.resumen ?? s.summary ?? s.summaryText ?? s.text ?? '');
    if (segBits.length) {
      parts.push(`En Segretaria tenés ${segBits.join(' y ')}.`);
    }
    if (rawNote) {
      parts.push(`${rawNote.replace(/[.!?]+$/, '')}.`);
    }
  } else {
    parts.push('Segretaria no envió novedades en este corte, pero los datos del Dojang están al día.');
  }

  parts.push('Cuando quieras hablar en vivo, abrí el acceso directo Jarvis Live en la app.');
  const combined = stripMarkdownAndEmojis(parts.join(' '));
  return redactPiiText(combined, 1200);
}

function briefJsonError(status, errorCode, error, extraHeaders = {}) {
  return new Response(JSON.stringify({ ok: false, errorCode, error }), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...BRIEF_SECURITY_HEADERS,
      ...extraHeaders
    }
  });
}

export async function handleJarvisBriefText(request, env, fetchImpl = fetch) {
  const startedAt = Date.now();
  const expectedSecret = String(env?.JARVIS_SHORTCUT_TOKEN || '').trim();
  if (!expectedSecret) {
    logJarvisMetric('jarvis_brief_text', { status: 'not_configured', latencyMs: Date.now() - startedAt });
    return briefJsonError(
      503,
      'SHORTCUT_NOT_CONFIGURED',
      'Falta configurar JARVIS_SHORTCUT_TOKEN en el servidor.'
    );
  }

  const reqUrl = new URL(request.url);
  const providedRaw = String(
    request.headers.get('X-Jarvis-Shortcut-Token') || reqUrl.searchParams.get('token') || ''
  ).trim();
  if (!providedRaw) {
    logJarvisMetric('jarvis_brief_text', { status: 'unauthorized_missing', latencyMs: Date.now() - startedAt });
    return briefJsonError(401, 'UNAUTHORIZED', 'Token de acceso directo inválido o faltante.');
  }

  const [expectedHex, providedHex] = await Promise.all([
    sha256Hex(expectedSecret),
    sha256Hex(providedRaw)
  ]);

  const ipRaw =
    request.headers.get('CF-Connecting-IP') ||
    String(request.headers.get('X-Forwarded-For') || '').split(',')[0] ||
    'anon';
  const ip = String(ipRaw).trim().slice(0, 64) || 'anon';
  const hourBucket = new Date().toISOString().slice(0, 13);

  if (!timingSafeEqualHex(expectedHex, providedHex)) {
    if (env?.DB) {
      const failRl = await checkRateLimit(
        env.DB,
        `jarvis_brief_fail:${ip}:${hourBucket}`,
        BRIEF_RATE_MAX * 2,
        BRIEF_RATE_WINDOW_MS
      );
      if (!failRl.allowed) {
        logJarvisMetric('jarvis_brief_text', { status: 'rate_limited_auth', latencyMs: Date.now() - startedAt });
        return briefJsonError(
          429,
          'RATE_LIMITED',
          'Demasiados intentos inválidos. Esperá antes de reintentar.',
          { 'Retry-After': '3600' }
        );
      }
    }
    logJarvisMetric('jarvis_brief_text', { status: 'unauthorized', latencyMs: Date.now() - startedAt });
    return briefJsonError(401, 'UNAUTHORIZED', 'Token de acceso directo inválido.');
  }

  if (env?.DB) {
    const rl = await checkRateLimit(
      env.DB,
      `jarvis_brief:${ip}:${expectedHex.slice(0, 16)}:${hourBucket}`,
      BRIEF_RATE_MAX,
      BRIEF_RATE_WINDOW_MS
    );
    if (!rl.allowed) {
      logJarvisMetric('jarvis_brief_text', { status: 'rate_limited', latencyMs: Date.now() - startedAt });
      return briefJsonError(
        429,
        'RATE_LIMITED',
        'Alcanzaste el límite de 20 lecturas por hora.',
        { 'Retry-After': '3600' }
      );
    }
  }

  const masterUser = {
    id: 'pablo',
    role: 'master',
    formal_address: 'vos',
    currency: 'EUR',
    locale: 'es-AR'
  };
  const brief = await buildDojangBrief0Pii(env?.DB, env, masterUser, {
    includeSegretaria: true,
    query: 'resumen hoy',
    fetchImpl,
    segretariaTimeoutMs: 4000
  });
  const spokenText = formatSpokenJarvisBrief0Pii(brief);
  logJarvisMetric('jarvis_brief_text', {
    status: 'ok',
    segretaria: Boolean(brief?.segretaria?.available),
    latencyMs: Date.now() - startedAt
  });

  return new Response(spokenText, {
    status: 200,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      ...BRIEF_SECURITY_HEADERS
    }
  });
}

export { sha256Hex };
