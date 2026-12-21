export const GEMINI_MODELS = {
  LITE: 'gemini-3.5-flash-lite',
  FLASH: 'gemini-3.8-flash'
};

export function resolveAiTierMode(env) {
  const mode = String(env?.AI_TIER_MODE || 'hybrid').trim().toLowerCase();
  if (mode === 'lite_only' || mode === 'workers_only') return mode;
  return 'hybrid';
}

export function normalizeThinkingLevel(model, requested) {
  const m = String(model || '').toLowerCase();
  const lvl = String(requested || '').trim().toUpperCase();
  if (m.includes('flash-lite')) {
    return ['MINIMAL', 'LOW', 'MEDIUM', 'HIGH'].includes(lvl) ? lvl : 'MINIMAL';
  }
  if (['LOW', 'MEDIUM', 'HIGH'].includes(lvl)) return lvl;
  return 'LOW';
}

export function sanitizeChatHistory(rawHistory, { maxTurns = 6, maxChars = 400, currentMessage = '' } = {}) {
  const list = Array.isArray(rawHistory) ? rawHistory : [];
  const cleanCurrent = String(currentMessage || '').trim();
  const filtered = [];

  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const rawRole = String(item.role || '').trim().toLowerCase();
    const role = rawRole === 'assistant' || rawRole === 'model' ? 'model' : rawRole === 'user' ? 'user' : '';
    if (!role) continue;

    const id = String(item.id || '').trim();
    if (id === 'welcome' || id.startsWith('welcome-')) continue;

    let text = String(item.text || '').replace(/\s+/g, ' ').trim();
    if (!text) continue;
    if (text.startsWith('⚠️')) continue;
    if (role === 'model' && /^(bienvenido|hola .*asistente ia|conversación reiniciada)/i.test(text)) continue;

    if (text.length > maxChars) {
      text = text.slice(0, maxChars).trim();
    }
    filtered.push({ role, text });
  }

  const alternating = [];
  for (const entry of filtered) {
    if (!alternating.length) {
      if (entry.role === 'user') alternating.push(entry);
      continue;
    }
    const last = alternating[alternating.length - 1];
    if (last.role === entry.role) {
      alternating[alternating.length - 1] = entry;
    } else {
      alternating.push(entry);
    }
  }

  let sliced = maxTurns > 0 ? alternating.slice(-maxTurns) : [];
  while (sliced.length && sliced[0].role !== 'user') {
    sliced.shift();
  }
  if (sliced.length && sliced[sliced.length - 1].role === 'user') {
    const lastText = sliced[sliced.length - 1].text;
    if (!cleanCurrent || lastText === cleanCurrent || sliced.length % 2 === 1) {
      sliced.pop();
    }
  }
  while (sliced.length && sliced[sliced.length - 1].role !== 'model') {
    sliced.pop();
  }

  return sliced;
}

export function buildGeminiContents(sanitizedHistory, currentUserParts) {
  const contents = (Array.isArray(sanitizedHistory) ? sanitizedHistory : []).map((t) => ({
    role: t.role === 'model' ? 'model' : 'user',
    parts: [{ text: String(t.text || '') }]
  }));
  const parts = Array.isArray(currentUserParts)
    ? currentUserParts
    : [{ text: String(currentUserParts || '') }];
  contents.push({ role: 'user', parts });
  return contents;
}

export function buildWorkersAiMessages(systemPrompt, sanitizedHistory, userMessage) {
  const msgs = [{ role: 'system', content: String(systemPrompt || '') }];
  for (const t of Array.isArray(sanitizedHistory) ? sanitizedHistory : []) {
    msgs.push({
      role: t.role === 'model' ? 'assistant' : 'user',
      content: String(t.text || '')
    });
  }
  msgs.push({ role: 'user', content: String(userMessage || '') });
  return msgs;
}

export async function callGeminiGenerateContent({
  apiKey,
  model = GEMINI_MODELS.LITE,
  systemPrompt = '',
  contents = [],
  responseSchema = null,
  thinkingLevel = null,
  maxOutputTokens = 1800,
  timeoutMs = 20000,
  fetchImpl = fetch
} = {}) {
  const key = String(apiKey || '').trim();
  if (!key) return { ok: false, status: 0, model, error: 'NO_API_KEY' };

  const generationConfig = {
    responseMimeType: 'application/json',
    maxOutputTokens: Number(maxOutputTokens) || 1800,
    thinkingConfig: {
      includeThoughts: false,
      thinkingLevel: normalizeThinkingLevel(model, thinkingLevel)
    }
  };
  if (responseSchema && typeof responseSchema === 'object') {
    generationConfig.responseSchema = responseSchema;
  }

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Number(timeoutMs) || 20000);

  try {
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: String(systemPrompt || '') }] },
        contents,
        generationConfig
      })
    });
    if (!res.ok) {
      return { ok: false, status: res.status, model, error: `HTTP_${res.status}` };
    }
    const data = await res.json();
    const parts = data?.candidates?.[0]?.content?.parts || [];
    const text = parts
      .filter((p) => p && !p.thought && typeof p.text === 'string')
      .map((p) => p.text)
      .join('')
      .trim();

    const u = data?.usageMetadata || {};
    const usage = {
      promptTokens: Number(u.promptTokenCount || 0),
      outputTokens: Number(u.candidatesTokenCount || 0),
      thoughtTokens: Number(u.thoughtsTokenCount || 0)
    };

    if (!text) {
      return { ok: false, status: 200, model, usage, error: 'EMPTY_RESPONSE' };
    }
    return { ok: true, status: 200, model, text, usage };
  } catch (err) {
    return { ok: false, status: 0, model, error: err?.name === 'AbortError' ? 'TIMEOUT' : 'FETCH_ERROR' };
  } finally {
    clearTimeout(timer);
  }
}

export function countDoubtfulFields(sanitized) {
  if (!sanitized || typeof sanitized !== 'object') return 0;
  const list = sanitized.intent === 'students'
    ? (Array.isArray(sanitized.rows) ? sanitized.rows : [])
    : (Array.isArray(sanitized.items) ? sanitized.items : Array.isArray(sanitized.rows) ? sanitized.rows : []);
  let total = 0;
  for (const row of list) {
    if (row && Array.isArray(row.dudosos)) total += row.dudosos.length;
  }
  return total;
}

export function shouldEscalateVisionResult(sanitized, { imageCount = 1 } = {}) {
  if (!sanitized || typeof sanitized !== 'object') return true;
  if (sanitized.intent === 'unknown') return true;
  if (sanitized.intent === 'students') {
    if (!Array.isArray(sanitized.rows) || sanitized.rows.length === 0) return true;
  } else {
    const hasItems = Array.isArray(sanitized.items) && sanitized.items.length > 0;
    const hasActions = Array.isArray(sanitized.actions) && sanitized.actions.length > 0;
    if (!hasItems && !hasActions) return true;
  }
  if (countDoubtfulFields(sanitized) >= 2) return true;
  if (imageCount >= 2 && Array.isArray(sanitized.advertencias) && sanitized.advertencias.length > 0) return true;
  return false;
}

function scoreVisionEntry(entry) {
  const s = entry?.sanitized;
  if (!s || typeof s !== 'object') return -1000;
  const intentOk = s.intent && s.intent !== 'unknown' ? 100 : 0;
  const count = s.intent === 'students'
    ? (Array.isArray(s.rows) ? s.rows.length : 0)
    : Math.max(Array.isArray(s.items) ? s.items.length : 0, Array.isArray(s.actions) ? s.actions.length : 0);
  const dudas = countDoubtfulFields(s);
  return intentOk + Math.min(count, 20) * 10 - dudas * 5;
}

export function pickBetterVisionResult(firstEntry, secondEntry) {
  if (!secondEntry || !secondEntry.sanitized || secondEntry.sanitized.intent === 'unknown') {
    return { ...firstEntry, escalated: false };
  }
  if (!firstEntry || !firstEntry.sanitized) {
    return { ...secondEntry, escalated: true };
  }
  if (scoreVisionEntry(secondEntry) >= scoreVisionEntry(firstEntry)) {
    return { ...secondEntry, escalated: true };
  }
  return { ...firstEntry, escalated: false };
}
