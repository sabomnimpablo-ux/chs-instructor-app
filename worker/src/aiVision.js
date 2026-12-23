import { checkRateLimit, resolveRegionPreset } from './auth.js';
import {
  GEMINI_MODELS,
  callGeminiGenerateContent,
  pickBetterVisionResult,
  resolveAiTierMode,
  shouldEscalateVisionResult
} from './aiClient.js';

export const ITFU_BELTS = [
  '10° Gup (Blanco)',
  '9° Gup (Blanco punta amarilla)',
  '8° Gup (Amarillo)',
  '7° Gup (Amarillo punta verde)',
  '6° Gup (Verde)',
  '5° Gup (Verde punta azul)',
  '4° Gup (Azul)',
  '3° Gup (Azul punta roja)',
  '2° Gup (Rojo)',
  '1° Gup (Rojo punta negra)',
  '1° Dan',
  '2° Dan',
  '3° Dan',
  '4° Dan',
  '5° Dan',
  '6° Dan'
];

const GUP_TABLE = {
  10: '10° Gup (Blanco)',
  9: '9° Gup (Blanco punta amarilla)',
  8: '8° Gup (Amarillo)',
  7: '7° Gup (Amarillo punta verde)',
  6: '6° Gup (Verde)',
  5: '5° Gup (Verde punta azul)',
  4: '4° Gup (Azul)',
  3: '3° Gup (Azul punta roja)',
  2: '2° Gup (Rojo)',
  1: '1° Gup (Rojo punta negra)'
};

const ALLOWED_ROW_KEYS = [
  'apellido',
  'nombre',
  'grado',
  'cellulare',
  'dni',
  'dataDiNascita',
  'sede',
  'turno',
  'tutor',
  'tutorTelefono',
  'email',
  'noteFamiglia'
];

const ALLOWED_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_IMAGES = 5;
const MAX_BASE64_LEN = 2200000;
const MAX_ROWS = 300;

const STUDENT_ROWS_SCHEMA = {
  type: 'object',
  properties: {
    docType: { type: 'string', enum: ['lista', 'ficha', 'voice', 'otro'] },
    rows: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          apellido: { type: 'string' },
          nombre: { type: 'string' },
          grado: { type: 'string' },
          cellulare: { type: 'string' },
          dni: { type: 'string' },
          dataDiNascita: { type: 'string' },
          sede: { type: 'string' },
          turno: { type: 'string' },
          tutor: { type: 'string' },
          tutorTelefono: { type: 'string' },
          email: { type: 'string' },
          noteFamiglia: { type: 'string' },
          dudosos: { type: 'array', items: { type: 'string' } }
        },
        required: ['apellido', 'nombre']
      }
    },
    advertencias: { type: 'array', items: { type: 'string' } }
  },
  required: ['rows']
};

function normStr(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[,.;:]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeBeltItfu(raw) {
  const cleaned = String(raw || '').trim();
  if (!cleaned) return GUP_TABLE[10];
  const s = normStr(cleaned);

  const romanMap = { i: 1, ii: 2, iii: 3, iv: 4, v: 5, vi: 6, vii: 7, viii: 8, ix: 9 };
  const danNumMatch = s.match(/\b(\d|i{1,3}|iv|vi{0,3}|ix)\s*(?:o|°|er|do|to|mo)?\s*dan\b/);
  if (danNumMatch) {
    const rawNum = danNumMatch[1];
    const danNum = romanMap[rawNum] || Number(rawNum);
    if (danNum >= 1 && danNum <= 9) return `${danNum}° Dan`;
  }
  if (/\bdan\b/.test(s) || /\bnegr[oa]\b/.test(s) || /\bnera\b/.test(s)) {
    if (
      s.includes('roj') ||
      s.includes('ross') ||
      s.includes('punta negr') ||
      s.includes('punta ner') ||
      /\b1\s*[°o]?\s*(?:kup|gup)\b/.test(s)
    ) {
      return GUP_TABLE[1];
    }
    return '1° Dan';
  }

  const gupMatch = s.match(/\b(10|1|2|3|4|5|6|7|8|9)\s*(?:o|°)?\s*(?:kup|gup)\b/);
  if (gupMatch) {
    const k = Number(gupMatch[1]);
    if (GUP_TABLE[k]) return GUP_TABLE[k];
  }

  if ((s.includes('roj') || s.includes('ross')) && (s.includes('negr') || s.includes('ner'))) return GUP_TABLE[1];
  if ((s.includes('azul') || s.includes('blu')) && (s.includes('roj') || s.includes('ross'))) return GUP_TABLE[3];
  if (s.includes('verd') && (s.includes('azul') || s.includes('blu'))) return GUP_TABLE[5];
  if ((s.includes('amarill') || s.includes('giall')) && s.includes('verd')) return GUP_TABLE[7];
  if ((s.includes('blanc') || s.includes('bianc')) && (s.includes('amarill') || s.includes('giall'))) return GUP_TABLE[9];

  if (s.includes('roj') || s.includes('ross')) return GUP_TABLE[2];
  if (s.includes('azul') || s.includes('blu')) return GUP_TABLE[4];
  if (s.includes('verd')) return GUP_TABLE[6];
  if (s.includes('amarill') || s.includes('giall')) return GUP_TABLE[8];
  if (s.includes('blanc') || s.includes('bianc')) return GUP_TABLE[10];

  return GUP_TABLE[10];
}

function clipText(val, maxLen = 120) {
  let s = String(val ?? '').replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (/^[=+\-@]/.test(s)) s = "'" + s;
  return s.length > maxLen ? s.slice(0, maxLen).trim() : s;
}

function normalizeDob(raw) {
  const s = clipText(raw, 25);
  if (!s) return '';
  const iso = s.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})$/);
  if (iso) {
    return `${iso[3].padStart(2, '0')}/${iso[2].padStart(2, '0')}/${iso[1]}`;
  }
  const lat = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})$/);
  if (lat) {
    const yy = lat[3].length === 2 ? (Number(lat[3]) > 35 ? `19${lat[3]}` : `20${lat[3]}`) : lat[3];
    return `${lat[1].padStart(2, '0')}/${lat[2].padStart(2, '0')}/${yy}`;
  }
  return s;
}

export function sanitizeExtractedRows(rawObj) {
  const obj = rawObj && typeof rawObj === 'object' ? rawObj : {};
  const docType = ['lista', 'ficha', 'voice', 'otro'].includes(obj.docType) ? obj.docType : 'otro';
  const rawRows = Array.isArray(obj.rows) ? obj.rows : [];
  const rows = [];

  for (const r of rawRows) {
    if (!r || typeof r !== 'object') continue;
    let apellido = clipText(r.apellido || r.cognome || r.lastName || r.last_name || '', 80);
    let nombre = clipText(r.nombre || r.nome || r.firstName || r.first_name || '', 80);
    const fullFallback = clipText(r.cognomeNome || r.nombreCompleto || r.alumno || r.name || r.fullName || r.full_name || '', 120);

    if (!apellido && !nombre && fullFallback) {
      const parts = fullFallback.split(/\s+/).filter(Boolean);
      if (parts.length >= 2) {
        apellido = parts[0];
        nombre = parts.slice(1).join(' ');
      } else {
        nombre = parts[0] || '';
      }
    }

    if (!apellido && !nombre) continue;

    const cognomeNome = clipText([apellido, nombre].filter(Boolean).join(' '), 120);
    const rawDudosos = Array.isArray(r.dudosos) ? r.dudosos : [];
    const dudosos = [...new Set(rawDudosos.map((k) => String(k || '').trim()).filter((k) => ALLOWED_ROW_KEYS.includes(k)))];

    rows.push({
      apellido,
      nombre,
      cognomeNome,
      grado: normalizeBeltItfu(r.grado || r.cinturon || r.belt || ''),
      cellulare: clipText(r.cellulare || r.telefono || r.whatsapp || '', 40),
      dni: clipText(r.dni || r.documento || '', 30),
      dataDiNascita: normalizeDob(r.dataDiNascita || r.fechaNacimiento || r.nacimiento || ''),
      sede: clipText(r.sede || r.dojang || '', 80),
      turno: clipText(r.turno || r.clase || '', 80),
      tutor: clipText(r.tutor || r.responsable || '', 90),
      tutorTelefono: clipText(r.tutorTelefono || r.telefonoTutor || '', 40),
      email: clipText(r.email || r.correo || '', 100),
      noteFamiglia: clipText(r.noteFamiglia || r.notas || '', 200),
      dudosos
    });

    if (rows.length >= MAX_ROWS) break;
  }

  const advertencias = Array.isArray(obj.advertencias)
    ? obj.advertencias.map((a) => clipText(a, 180)).filter(Boolean).slice(0, 6)
    : [];

  return { docType, rows, advertencias };
}

function parseJsonExtract(rawText) {
  const cleaned = String(rawText || '')
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```$/i, '')
    .trim();

  const tryParse = (candidate) => {
    try {
      const parsed = JSON.parse(candidate);
      if (Array.isArray(parsed)) return { docType: 'otro', rows: parsed, advertencias: [] };
      if (parsed && typeof parsed === 'object' && Array.isArray(parsed.rows)) return parsed;
      const altList = parsed?.alumnos || parsed?.students || parsed?.items || parsed?.lista || parsed?.data;
      if (parsed && typeof parsed === 'object' && Array.isArray(altList)) {
        return { docType: parsed.docType || 'otro', rows: altList, advertencias: parsed.advertencias || [] };
      }
    } catch (_) {}
    return null;
  };

  const direct = tryParse(cleaned);
  if (direct) return direct;

  const objMatch = cleaned.match(/\{[\s\S]*\}/);
  if (objMatch) {
    const nested = tryParse(objMatch[0]);
    if (nested) return nested;
  }

  const arrMatch = cleaned.match(/\[[\s\S]*\]/);
  if (arrMatch) {
    const nestedArr = tryParse(arrMatch[0]);
    if (nestedArr) return nestedArr;
  }

  return null;
}

function buildExtractSystemPrompt(mode, groups) {
  const groupsList = groups.length
    ? groups.map((g) => `${g.sede} / ${g.label}`).join('; ')
    : 'Sin turnos configurados';

  const modeHint =
    mode === 'voice'
      ? 'La entrada es una transcripción dictada por voz (puede venir sin puntuación o con varios alumnos seguidos).'
      : mode === 'ficha'
        ? 'La entrada es una o más fotos de fichas individuales de inscripción (1 alumno principal por ficha).'
        : mode === 'lista'
          ? 'La entrada es una o más fotos de planillas o listas en papel/pantalla con varios alumnos.'
          : 'La entrada puede ser una lista con varios alumnos o fichas individuales.';

  return `Sos un asistente de carga de datos para instructores de Taekwon-Do ITFU · CHUL HAK SAN.
${modeHint}
Sedes y turnos configurados en este Dojang: ${groupsList}.

REGLAS ESTRICTAS:
1. Transcribí EXCLUSIVAMENTE los alumnos y datos que ves o escuchás. NUNCA inventes teléfonos, DNI, fechas ni apellidos.
2. Si un dato es ilegible o dudoso en la foto, dejalo vacío ("") o poné tu mejor lectura y agregá el nombre exacto del campo al array "dudosos" (por ejemplo: ["cellulare", "apellido"]).
3. NO extraigas ni incluyas datos médicos, alergias ni notas de salud.
4. Normalizá "grado" a formato ITFU: "10° Gup (Blanco)", "9° Gup (Blanco punta amarilla)", "8° Gup (Amarillo)", "7° Gup (Amarillo punta verde)", "6° Gup (Verde)", "5° Gup (Verde punta azul)", "4° Gup (Azul)", "3° Gup (Azul punta roja)", "2° Gup (Rojo)", "1° Gup (Rojo punta negra)", "1° Dan".."6° Dan". Si no se menciona grado, usá "10° Gup (Blanco)".
5. Formateá fechas de nacimiento como "dd/MM/yyyy" si aparece la fecha completa.
6. Si un alumno tiene un solo nombre completo y no queda claro cuál es apellido, poné el apellido en "apellido" y el nombre de pila en "nombre".
7. Si la entrada menciona al menos una persona/alumno, SIEMPRE incluilo en "rows" (NUNCA devuelvas "rows": [] cuando hay nombres en la entrada).
8. Respondé EXCLUSIVAMENTE en JSON válido (sin markdown ni texto extra) siguiendo este ejemplo de estructura:
{
  "docType": "${mode === 'voice' ? 'voice' : 'lista'}",
  "rows": [
    {
      "apellido": "Ejemplo",
      "nombre": "Juan",
      "grado": "8° Gup (Amarillo)",
      "cellulare": "2610000000",
      "dni": "",
      "dataDiNascita": "",
      "sede": "",
      "turno": "Infantil",
      "tutor": "",
      "tutorTelefono": "",
      "email": "",
      "noteFamiglia": "",
      "dudosos": []
    }
  ],
  "advertencias": []
}`;
}

function addVisionUsage(acc, usage) {
  if (!usage) return acc;
  acc.promptTokens += Number(usage.promptTokens || 0);
  acc.outputTokens += Number(usage.outputTokens || 0);
  acc.thoughtTokens += Number(usage.thoughtTokens || 0);
  return acc;
}

async function runGeminiVisionWithEscalation({
  apiKey,
  tierMode,
  systemPrompt,
  parts,
  hasImages,
  imageCount,
  useSchema = true,
  parseFn = parseJsonExtract,
  sanitizeFn = null
}) {
  const usage = { promptTokens: 0, outputTokens: 0, thoughtTokens: 0 };
  if (!apiKey || tierMode === 'workers_only') {
    return { out: null, escalated: false, usage };
  }

  const contents = [{ role: 'user', parts }];
  const schema = useSchema ? STUDENT_ROWS_SCHEMA : null;

  const attemptModel = async (model, thinkingLevel) => {
    const res = await callGeminiGenerateContent({
      apiKey,
      model,
      systemPrompt,
      contents,
      responseSchema: schema,
      thinkingLevel,
      maxOutputTokens: 2048
    });
    addVisionUsage(usage, res.usage);
    if (!res.ok) return null;
    const parsed = parseFn(res.text);
    if (!parsed) return null;
    const sanitized = sanitizeFn ? sanitizeFn(parsed) : parsed;
    return { parsed, sanitized, engine: `gemini:${model}` };
  };

  const firstEntry = await attemptModel(GEMINI_MODELS.LITE, 'MINIMAL');
  const needsEscalation =
    tierMode === 'hybrid' &&
    (!firstEntry || (hasImages && shouldEscalateVisionResult(firstEntry.sanitized, { imageCount })));

  if (!needsEscalation) {
    return { out: firstEntry ? { ...firstEntry, escalated: false } : null, escalated: false, usage };
  }

  const secondEntry = await attemptModel(GEMINI_MODELS.FLASH, 'LOW');
  if (!firstEntry && !secondEntry) {
    return { out: null, escalated: true, usage };
  }
  if (!firstEntry && secondEntry) {
    return { out: { ...secondEntry, escalated: true }, escalated: true, usage };
  }
  if (!secondEntry) {
    return { out: { ...firstEntry, escalated: false }, escalated: true, usage };
  }
  const picked = pickBetterVisionResult(firstEntry, secondEntry);
  return { out: picked, escalated: true, usage };
}

async function callGeminiVisionParts(apiKey, systemPrompt, parts, { useSchema = true, parseFn = parseJsonExtract } = {}) {
  const { out } = await runGeminiVisionWithEscalation({
    apiKey,
    tierMode: 'hybrid',
    systemPrompt,
    parts,
    hasImages: false,
    imageCount: 0,
    useSchema,
    parseFn
  });
  return out ? { parsed: out.parsed, engine: out.engine } : null;
}

async function callGeminiExtract(apiKey, systemPrompt, parts, useSchema = true) {
  return callGeminiVisionParts(apiKey, systemPrompt, parts, { useSchema, parseFn: parseJsonExtract });
}

async function callWorkersAiVoice(aiBinding, systemPrompt, text) {
  const attempts = [
    { model: '@cf/mistralai/mistral-small-3.1-24b-instruct', useJsonFormat: false },
    { model: '@cf/meta/llama-3.3-70b-instruct-fp8-fast', useJsonFormat: false },
    { model: '@cf/meta/llama-3.1-8b-instruct', useJsonFormat: true }
  ];
  let emptyFallback = null;
  for (const cfg of attempts) {
    try {
      const args = {
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: `Extraé todos los alumnos del siguiente dictado por voz:\n${text}` }
        ],
        temperature: 0.1,
        max_tokens: 1800
      };
      if (cfg.useJsonFormat) args.response_format = { type: 'json_object' };
      const res = await aiBinding.run(cfg.model, args);
      const parsed = parseJsonExtract(extractWorkersAiText(res));
      if (parsed && Array.isArray(parsed.rows) && parsed.rows.length > 0) {
        return { parsed, engine: `workers:${cfg.model}` };
      }
      if (parsed && !emptyFallback) {
        emptyFallback = { parsed, engine: `workers:${cfg.model}` };
      }
    } catch (_) {}
  }
  return emptyFallback;
}

function extractWorkersAiText(res) {
  if (!res) return '';
  if (typeof res === 'string') return res;
  if (typeof res.response === 'string') return res.response;
  if (res.response && typeof res.response === 'object') return JSON.stringify(res.response);
  if (typeof res?.choices?.[0]?.message?.content === 'string') return res.choices[0].message.content;
  return JSON.stringify(res);
}

async function callWorkersAiJsonText(aiBinding, systemPrompt, userPrompt, parseFn = parseJsonAnalyze) {
  const attempts = [
    { model: '@cf/mistralai/mistral-small-3.1-24b-instruct', useJsonFormat: false },
    { model: '@cf/meta/llama-3.3-70b-instruct-fp8-fast', useJsonFormat: false },
    { model: '@cf/meta/llama-3.1-8b-instruct', useJsonFormat: true }
  ];
  for (const cfg of attempts) {
    try {
      const args = {
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt }
        ],
        temperature: 0.1,
        max_tokens: 1800
      };
      if (cfg.useJsonFormat) args.response_format = { type: 'json_object' };
      const res = await aiBinding.run(cfg.model, args);
      const parsed = parseFn(extractWorkersAiText(res));
      if (parsed) return { parsed, engine: `workers:${cfg.model}` };
    } catch (_) {}
  }
  return null;
}

async function callWorkersAiVisionSingle(aiBinding, systemPrompt, imageObj, userPrompt, parseFn = parseJsonExtract) {
  const dataUrl = `data:${imageObj.mimeType};base64,${imageObj.data}`;

  const openAiVisionModels = [
    '@cf/mistralai/mistral-small-3.1-24b-instruct',
    '@cf/meta/llama-4-scout-17b-16e-instruct',
    '@cf/google/gemma-3-12b-it'
  ];

  for (const model of openAiVisionModels) {
    try {
      const res = await aiBinding.run(model, {
        messages: [
          { role: 'system', content: systemPrompt },
          {
            role: 'user',
            content: [
              { type: 'text', text: userPrompt },
              { type: 'image_url', image_url: { url: dataUrl } }
            ]
          }
        ],
        temperature: 0.1,
        max_tokens: 2048
      });
      const parsed = parseFn(extractWorkersAiText(res));
      if (parsed) return { parsed, engine: `workers:${model}` };
      console.warn(JSON.stringify({ event: 'ai_workers_vision_miss', model, reason: 'parse_null' }));
    } catch (err) {
      console.warn(
        JSON.stringify({
          event: 'ai_workers_vision_miss',
          model,
          reason: 'exception',
          errName: err?.name || 'Error',
          errMsg: String(err?.message || '').slice(0, 120)
        })
      );
    }
  }

  try {
    const res = await aiBinding.run('@cf/meta/llama-3.2-11b-vision-instruct', {
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt }
      ],
      image: dataUrl,
      max_tokens: 1500
    });
    const parsed = parseFn(extractWorkersAiText(res));
    if (parsed) return { parsed, engine: 'workers:@cf/meta/llama-3.2-11b-vision-instruct' };
    console.warn(JSON.stringify({ event: 'ai_workers_vision_miss', model: '@cf/meta/llama-3.2-11b-vision-instruct', reason: 'parse_null' }));
  } catch (err) {
    console.warn(
      JSON.stringify({
        event: 'ai_workers_vision_miss',
        model: '@cf/meta/llama-3.2-11b-vision-instruct',
        reason: 'exception',
        errName: err?.name || 'Error',
        errMsg: String(err?.message || '').slice(0, 120)
      })
    );
  }

  return null;
}

async function callWorkersAiVisionBatch(aiBinding, systemPrompt, images, userPrompt = 'Extraé en JSON válido todos los alumnos y sus datos visibles en esta imagen siguiendo exactamente el esquema pedido.', parseFn = parseJsonExtract) {
  const allRows = [];
  const allItems = [];
  const allActions = [];
  const allWarnings = [];
  let docType = 'otro';
  let intent = '';
  let reply = '';
  let usedEngine = '';

  for (let i = 0; i < images.length; i++) {
    const out = await callWorkersAiVisionSingle(aiBinding, systemPrompt, images[i], userPrompt, parseFn);
    if (!out) continue;
    usedEngine = out.engine;
    if (out.parsed.intent && !intent) intent = out.parsed.intent;
    if (out.parsed.reply && !reply) reply = out.parsed.reply;
    if (out.parsed.docType && docType === 'otro') docType = out.parsed.docType;
    if (Array.isArray(out.parsed.rows)) allRows.push(...out.parsed.rows);
    if (Array.isArray(out.parsed.items)) allItems.push(...out.parsed.items);
    if (Array.isArray(out.parsed.actions)) allActions.push(...out.parsed.actions);
    if (Array.isArray(out.parsed.advertencias)) allWarnings.push(...out.parsed.advertencias);
  }

  if (!usedEngine) return null;
  return {
    parsed: { intent, docType, reply, rows: allRows, items: allItems, actions: allActions, advertencias: allWarnings },
    engine: usedEngine
  };
}

function validateImagesPayload(rawInput, usted) {
  const rawImages = Array.isArray(rawInput) ? rawInput : [];
  if (!rawImages.length) {
    return {
      ok: false,
      errorCode: 'VALIDATION_ERROR',
      error: usted ? 'Por favor, seleccione al menos una foto.' : 'Seleccioná al menos una foto.'
    };
  }
  if (rawImages.length > MAX_IMAGES) {
    return {
      ok: false,
      errorCode: 'VALIDATION_ERROR',
      error: `Podés subir hasta ${MAX_IMAGES} fotos por envío.`
    };
  }

  const normalizedImages = [];
  for (let i = 0; i < rawImages.length; i++) {
    const img = rawImages[i] && typeof rawImages[i] === 'object' ? rawImages[i] : {};
    let mimeType = String(img.mimeType || 'image/jpeg').trim().toLowerCase();
    if (mimeType === 'image/jpg') mimeType = 'image/jpeg';
    if (!ALLOWED_MIMES.has(mimeType)) {
      return {
        ok: false,
        errorCode: 'VALIDATION_ERROR',
        error: 'Formato de imagen no soportado. Usá JPG, PNG o WebP.'
      };
    }
    let data = String(img.data || '').trim();
    const dataPrefix = data.match(/^data:(image\/[a-z0-9.+-]+);base64,/i);
    if (dataPrefix) {
      const detectedMime = dataPrefix[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : dataPrefix[1].toLowerCase();
      if (!ALLOWED_MIMES.has(detectedMime)) {
        return { ok: false, errorCode: 'VALIDATION_ERROR', error: 'Formato de imagen no soportado.' };
      }
      mimeType = detectedMime;
      data = data.slice(dataPrefix[0].length);
    }
    if (data.length < 100 || data.length > MAX_BASE64_LEN) {
      return {
        ok: false,
        errorCode: 'VALIDATION_ERROR',
        error: `La foto #${i + 1} supera el tamaño permitido o está vacía.`
      };
    }
    normalizedImages.push({ mimeType, data });
  }
  return { ok: true, images: normalizedImages };
}

export async function handleAiExtractStudents(db, env, user, payload) {
  const usted = user.formal_address === 'usted';
  const rawMode = String(payload?.mode || 'auto').trim().toLowerCase();
  const mode = ['lista', 'ficha', 'auto', 'voice'].includes(rawMode) ? rawMode : 'auto';
  const todayKey = new Date().toISOString().slice(0, 10);

  if (mode === 'voice') {
    const text = String(payload?.text || '').trim();
    if (!text) {
      return {
        ok: false,
        errorCode: 'VALIDATION_ERROR',
        error: usted ? 'Por favor, dicte o escriba los alumnos antes de interpretar.' : 'Dictá o escribí los alumnos antes de interpretar.'
      };
    }
    if (text.length > 4000) {
      return {
        ok: false,
        errorCode: 'VALIDATION_ERROR',
        error: 'El dictado supera el límite de 4000 caracteres. Dividilo en dos partes.'
      };
    }

    const rl = await checkRateLimit(db, `aivoice:${user.id}:${todayKey}`, 40, 24 * 60 * 60 * 1000);
    if (!rl.allowed) {
      return {
        ok: false,
        errorCode: 'RATE_LIMITED',
        error: usted
          ? 'Alcanzó el límite diario de 40 interpretaciones por voz.'
          : 'Alcanzaste el límite diario de 40 interpretaciones por voz.'
      };
    }

    const groups = (
      await db
        .prepare('SELECT id, label, sede FROM groups_turnos WHERE tenant_id = ? AND active = 1')
        .bind(user.id)
        .all()
    )?.results || [];

    const systemPrompt = buildExtractSystemPrompt('voice', groups);
    const tierMode = resolveAiTierMode(env);
    let out = null;
    let escalated = false;
    let usage = { promptTokens: 0, outputTokens: 0, thoughtTokens: 0 };

    if (env.GEMINI_API_KEY && tierMode !== 'workers_only') {
      const gem = await runGeminiVisionWithEscalation({
        apiKey: env.GEMINI_API_KEY,
        tierMode,
        systemPrompt,
        parts: [{ text: `Extraé los alumnos de este dictado por voz:\n${text}` }],
        hasImages: false,
        imageCount: 0,
        useSchema: true,
        parseFn: parseJsonExtract,
        sanitizeFn: (p) => {
          const c = sanitizeExtractedRows({ ...p, docType: 'voice' });
          return { ...c, intent: c.rows.length > 0 ? 'students' : 'unknown' };
        }
      });
      out = gem.out;
      escalated = gem.escalated;
      usage = gem.usage;
    }
    if (!out && env.AI) {
      out = await callWorkersAiVoice(env.AI, systemPrompt, text);
    }

    if (!out) {
      return {
        ok: false,
        errorCode: 'AI_UNAVAILABLE',
        error: usted
          ? 'No se pudo conectar con el motor de IA en este instante.'
          : 'No se pudo conectar con el motor de IA en este instante.'
      };
    }

    const cleaned = out.sanitized?.rows ? out.sanitized : sanitizeExtractedRows({ ...out.parsed, docType: 'voice' });
    console.log(JSON.stringify({
      event: 'ai_extract_students',
      mode: 'voice',
      imageCount: 0,
      engine: out.engine,
      escalated: Boolean(out.escalated ?? escalated),
      tierMode,
      promptTokens: usage.promptTokens,
      outputTokens: usage.outputTokens,
      thoughtTokens: usage.thoughtTokens,
      rowCount: cleaned.rows.length
    }));
    return {
      ok: true,
      data: {
        docType: 'voice',
        rows: cleaned.rows,
        advertencias: cleaned.advertencias,
        engine: out.engine
      }
    };
  }

  const validImgs = validateImagesPayload(payload?.images, usted);
  if (!validImgs.ok) return validImgs;
  const normalizedImages = validImgs.images;

  const rl = await checkRateLimit(db, `aivision:${user.id}:${todayKey}`, 25, 24 * 60 * 60 * 1000);
  if (!rl.allowed) {
    return {
      ok: false,
      errorCode: 'RATE_LIMITED',
      error: usted
        ? 'Alcanzó el límite diario de 25 lecturas por foto.'
        : 'Alcanzaste el límite diario de 25 lecturas por foto.'
    };
  }

  const groups = (
    await db
      .prepare('SELECT id, label, sede FROM groups_turnos WHERE tenant_id = ? AND active = 1')
      .bind(user.id)
      .all()
  )?.results || [];

  const systemPrompt = buildExtractSystemPrompt(mode, groups);
  const tierMode = resolveAiTierMode(env);
  let out = null;
  let escalated = false;
  let usage = { promptTokens: 0, outputTokens: 0, thoughtTokens: 0 };

  if (env.GEMINI_API_KEY && tierMode !== 'workers_only') {
    const parts = [
      { text: `Analizá ${normalizedImages.length === 1 ? 'esta imagen' : `estas ${normalizedImages.length} imágenes`} y extraé los datos de los alumnos.` },
      ...normalizedImages.map((im) => ({ inlineData: { mimeType: im.mimeType, data: im.data } }))
    ];
    const gem = await runGeminiVisionWithEscalation({
      apiKey: env.GEMINI_API_KEY,
      tierMode,
      systemPrompt,
      parts,
      hasImages: true,
      imageCount: normalizedImages.length,
      useSchema: true,
      parseFn: parseJsonExtract,
      sanitizeFn: (p) => {
        const c = sanitizeExtractedRows(p);
        return { ...c, intent: c.rows.length > 0 ? 'students' : 'unknown' };
      }
    });
    out = gem.out;
    escalated = gem.escalated;
    usage = gem.usage;
  }

  if (!out && env.AI) {
    out = await callWorkersAiVisionBatch(env.AI, systemPrompt, normalizedImages);
  }

  if (!out) {
    console.warn(
      JSON.stringify({
        event: 'ai_vision_unavailable',
        action: 'PWA_AI_EXTRACT_STUDENTS',
        context: mode,
        imageCount: normalizedImages.length,
        hasGeminiKey: Boolean(env.GEMINI_API_KEY),
        hasWorkersAi: Boolean(env.AI)
      })
    );
    return {
      ok: false,
      errorCode: 'AI_UNAVAILABLE',
      error: usted
        ? 'No pudimos leer la imagen en este instante. Puede reintentar con más luz o usar Carga rápida / Excel.'
        : 'No pudimos leer la imagen en este instante. Probá con más luz o usá Carga rápida / Excel.'
    };
  }

  const cleaned = out.sanitized?.rows ? out.sanitized : sanitizeExtractedRows(out.parsed);
  console.log(
    JSON.stringify({
      event: 'ai_extract_students',
      mode,
      imageCount: normalizedImages.length,
      engine: out.engine,
      escalated: Boolean(out.escalated ?? escalated),
      tierMode,
      promptTokens: usage.promptTokens,
      outputTokens: usage.outputTokens,
      thoughtTokens: usage.thoughtTokens,
      rowCount: cleaned.rows.length
    })
  );

  return {
    ok: true,
    data: {
      docType: cleaned.docType,
      rows: cleaned.rows,
      advertencias: cleaned.advertencias,
      engine: out.engine
    }
  };
}

function parseJsonAnalyze(rawText) {
  const cleaned = String(rawText || '')
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```$/i, '')
    .trim();

  const tryParse = (candidate) => {
    try {
      const p = JSON.parse(candidate);
      if (Array.isArray(p) && p.length) {
        return {
          items: p,
          rows: p.filter((x) => x && typeof x === 'object' && (x.apellido || x.nombre || x.cognomeNome || x.nombreCompleto))
        };
      }
      if (p && typeof p === 'object' && !Array.isArray(p)) {
        if (typeof p.intent === 'string' || Array.isArray(p.rows) || Array.isArray(p.actions) || Array.isArray(p.items)) {
          return p;
        }
      }
    } catch (_) {}
    return null;
  };

  const direct = tryParse(cleaned);
  if (direct) return direct;

  const objMatch = cleaned.match(/\{[\s\S]*\}/);
  if (objMatch) {
    const nested = tryParse(objMatch[0]);
    if (nested) return nested;
  }

  const arrMatch = cleaned.match(/\[[\s\S]*\]/);
  if (arrMatch) {
    const nestedArr = tryParse(arrMatch[0]);
    if (nestedArr) return nestedArr;
  }
  return null;
}

function parseMoneyAmount(raw) {
  if (typeof raw === 'number' && Number.isFinite(raw)) return Math.abs(raw);
  let txt = String(raw ?? '').replace(/[^0-9.,-]/g, '').trim();
  if (!txt) return 0;
  if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(txt)) {
    txt = txt.replace(/\./g, '').replace(',', '.');
  } else if (/^\d+(,\d{1,2})$/.test(txt)) {
    txt = txt.replace(',', '.');
  } else {
    txt = txt.replace(/,/g, '');
  }
  const n = Number(txt);
  return Number.isFinite(n) ? Math.abs(Math.round(n * 100) / 100) : 0;
}

function resolveValidAccountName(rawAccount, accounts) {
  const list = Array.isArray(accounts) && accounts.length ? accounts : ['Efectivo', 'Transferencia / MP', 'Banco'];
  const raw = String(rawAccount || '').trim().toLowerCase();
  if (!raw) return list[0];
  const exact = list.find((a) => a.toLowerCase() === raw);
  if (exact) return exact;
  const partial = list.find((a) => a.toLowerCase().includes(raw) || raw.includes(a.toLowerCase()));
  if (partial) return partial;
  if (raw.includes('transf') || raw.includes('mp') || raw.includes('mercado') || raw.includes('bizum') || raw.includes('bonif')) {
    return list.find((a) => /transf|mp|bizum|banco/i.test(a)) || list[0];
  }
  if (raw.includes('banco') || raw.includes('tarj')) {
    return list.find((a) => /banco|transf/i.test(a)) || list[0];
  }
  if (raw.includes('efect') || raw.includes('cont') || raw.includes('cash')) {
    return list.find((a) => /efect|cont/i.test(a)) || list[0];
  }
  return list[0];
}

function buildAnalyzeImageSystemPrompt(user, { groups, students, accounts }) {
  const isUsted = user.formal_address === 'usted';
  const cur = user.currency || 'ARS';
  const sym = user.currency_symbol || '$';
  const tone = isUsted
    ? 'Trate SIEMPRE DE USTED y con respeto formal.'
    : 'Tono cordial, claro y práctico.';
  const groupsList = groups.length ? groups.map((g) => `${g.sede} / ${g.label}`).join('; ') : 'Sin turnos';
  const accountsList = accounts.join(' | ');
  const studentsList = students.length
    ? students.slice(0, 80).map((s) => `${s.id}|${s.cognome_nome}|${s.cuota_monto}|${s.tutor || ''}`).join('\n')
    : 'Sin alumnos cargados';

  return `Sos el asistente multimodal para instructores de Taekwon-Do ITFU · CHUL HAK SAN.
IDIOMA OBLIGATORIO: ESPAÑOL. ${tone}
Vocabulario ITFU: Dojang, Dobok, Tul, Lucha. Moneda local: ${cur} (${sym}).
Cuentas de Caja del instructor: ${accountsList}.
Sedes y turnos: ${groupsList}.
Alumnos activos (ID|Nombre|Cuota|Tutor):
${studentsList}

TAREA: Clasificá la(s) imagen(es) en UNO de estos 4 intents y extraé los datos exactos sin inventar nada:
1. "students": lista de alumnos o ficha de inscripción. Extraé cada alumno en "rows" (NUNCA datos médicos/salud; marcá campos ilegibles en "dudosos"; grados en formato ITFU). Dejá "actions": [].
2. "caja_expense": ticket de compra, factura, recibo o gasto del Dojang. Extraé en "actions" una acción UPDATE_CAJA con "isIncome": false, "amount" numérico, "account" (elegir entre: ${accountsList}), "concept" breve y claro. Dejá "rows": [].
3. "caja_fee": comprobante de transferencia bancaria, Mercado Pago, Bizum o recibo de cuota pagada por un alumno/tutor.
   - Si coincide con un alumno de la lista activa (por nombre del alumno o del tutor), proponé en "actions": {"tool":"RECORD_STUDENT_FEE","studentId":"ID","studentName":"Nombre","amount":35000,"metodo":"${accounts[1] || accounts[0]}","concept":"Cuota mensual"}.
   - Si no coincide con ningún alumno de la lista, proponé {"tool":"UPDATE_CAJA","isIncome":true,"amount":35000,"account":"${accounts[1] || accounts[0]}","concept":"Transferencia recibida (remitente)"}.
   Dejá "rows": [].
4. "unknown": si la foto no es legible o no corresponde a alumnos ni a Caja. Dejá "rows": [] y "actions": [].

REGLAS:
- NUNCA inventes montos, DNI, teléfonos ni nombres que no se vean en la imagen.
- Respondé EXCLUSIVAMENTE en JSON válido (sin markdown ni texto extra).

Ejemplos:
{"intent":"students","docType":"lista","reply":"Leí 2 alumnos de la lista.","rows":[{"apellido":"Pérez","nombre":"Lucas","grado":"8° Gup (Amarillo)","cellulare":"2615551234","dni":"","dataDiNascita":"","sede":"","turno":"","tutor":"","tutorTelefono":"","email":"","noteFamiglia":"","dudosos":[]}],"actions":[],"advertencias":[]}
{"intent":"caja_expense","docType":"ticket","reply":"Detecté un ticket de Ferretería Central por ${sym}18500 (${accounts[0]}).","rows":[],"actions":[{"tool":"UPDATE_CAJA","isIncome":false,"amount":18500,"account":"${accounts[0]}","concept":"Ferretería Central: cinta y tornillos"}],"advertencias":[]}`;
}

export function sanitizeAnalyzeResult(parsed, user, accounts) {
  const usted = user.formal_address === 'usted';
  const cur = user.currency || 'ARS';
  const sym = user.currency_symbol || '$';
  const obj = parsed && typeof parsed === 'object' ? parsed : {};
  let intent = ['students', 'caja_expense', 'caja_fee', 'unknown'].includes(obj.intent) ? obj.intent : '';
  const rawRows = Array.isArray(obj.rows) ? obj.rows : [];
  let rawActions = Array.isArray(obj.actions) ? obj.actions : [];
  const rawItems = Array.isArray(obj.items) ? obj.items : [];
  if (!rawActions.length && rawItems.length) {
    rawActions = rawItems
      .filter((it) => it && typeof it === 'object' && parseMoneyAmount(it.amount ?? it.monto) > 0)
      .map((it) => {
        const kind = String(it.kind || '').toLowerCase();
        if (kind === 'cuota' || it.tool === 'RECORD_STUDENT_FEE' || it.studentId || it.studentName) {
          return {
            tool: 'RECORD_STUDENT_FEE',
            studentId: it.studentId || '',
            studentName: it.studentName || '',
            amount: it.amount ?? it.monto,
            metodo: it.metodo || it.account,
            concept: it.concept || 'Cuota mensual'
          };
        }
        return {
          tool: 'UPDATE_CAJA',
          isIncome: kind === 'ingreso' || it.isIncome === true,
          amount: it.amount ?? it.monto,
          account: it.account || it.metodo,
          concept: it.concept || ''
        };
      });
  }
  const advertencias = Array.isArray(obj.advertencias)
    ? obj.advertencias.map((a) => clipText(a, 180)).filter(Boolean).slice(0, 6)
    : [];

  if (!intent) {
    if (rawRows.length) intent = 'students';
    else if (rawActions.some((a) => a?.tool === 'RECORD_STUDENT_FEE')) intent = 'caja_fee';
    else if (rawActions.some((a) => a?.tool === 'UPDATE_CAJA')) intent = 'caja_expense';
    else intent = 'unknown';
  }

  if (intent === 'students') {
    const cleaned = sanitizeExtractedRows({ ...obj, docType: obj.docType || 'lista' });
    const count = cleaned.rows.length;
    const reply =
      clipText(obj.reply, 240) ||
      (count > 0
        ? `Leí **${count}** alumno${count === 1 ? '' : 's'} de la imagen.`
        : usted
          ? 'No logré distinguir alumnos legibles en la imagen.'
          : 'No logré distinguir alumnos legibles en la imagen.');
    return {
      intent: count > 0 ? 'students' : 'unknown',
      docType: cleaned.docType,
      reply,
      rows: cleaned.rows,
      actions: [],
      advertencias: cleaned.advertencias
    };
  }

  if (intent === 'caja_expense' || intent === 'caja_fee') {
    const cleanActions = [];
    for (const a of rawActions) {
      if (!a || typeof a !== 'object') continue;
      if (a.tool === 'UPDATE_CAJA') {
        const amount = parseMoneyAmount(a.amount);
        if (amount <= 0) continue;
        cleanActions.push({
          tool: 'UPDATE_CAJA',
          isIncome: intent === 'caja_expense' ? false : (intent === 'caja_fee' ? true : a.isIncome === true),
          amount,
          account: resolveValidAccountName(a.account, accounts),
          concept: clipText(a.concept || (intent === 'caja_fee' ? 'Cobro por comprobante' : 'Gasto por ticket'), 140)
        });
      } else if (a.tool === 'RECORD_STUDENT_FEE') {
        const amount = parseMoneyAmount(a.amount);
        if (amount <= 0) continue;
        cleanActions.push({
          tool: 'RECORD_STUDENT_FEE',
          studentId: clipText(a.studentId || '', 40),
          studentName: clipText(a.studentName || '', 100),
          amount,
          metodo: resolveValidAccountName(a.metodo || a.account, accounts),
          concept: clipText(a.concept || 'Cuota mensual', 140)
        });
      }
    }

    if (!cleanActions.length) {
      return {
        intent: 'unknown',
        docType: 'otro',
        reply: usted
          ? 'Vi un comprobante, pero no pude leer el importe con claridad. Puede ajustarlo o escribirlo aquí.'
          : 'Vi un comprobante, pero no pude leer el importe con claridad. Escribilo abajo para cargarlo.',
        rows: [],
        actions: [],
        advertencias
      };
    }

    const first = cleanActions[0];
    const defaultReply =
      first.tool === 'RECORD_STUDENT_FEE'
        ? `Detecté un comprobante de cuota de **${first.studentName || 'alumno'}** por **${sym}${first.amount} ${cur}** (${first.metodo}).`
        : `Detecté un ${first.isIncome ? 'ingreso' : 'gasto'} por **${sym}${first.amount} ${cur}** en **${first.account}** (${first.concept}).`;

    return {
      intent,
      docType: clipText(obj.docType || 'ticket', 30) || 'ticket',
      reply: clipText(obj.reply, 260) || defaultReply,
      rows: [],
      actions: cleanActions,
      advertencias
    };
  }

  return {
    intent: 'unknown',
    docType: 'otro',
    reply:
      clipText(obj.reply, 260) ||
      (usted
        ? 'No pude identificar alumnos ni un ticket o comprobante de Caja en esta imagen. Pruebe con más luz o indíqueme qué contiene.'
        : 'No pude identificar alumnos ni un ticket o comprobante de Caja en esta imagen. Probá con más luz o decime qué contiene.'),
    rows: [],
    actions: [],
    advertencias
  };
}

const DEFAULT_STOCK_CATEGORIES = ['Dobok', 'Indumentaria', 'Protecciones', 'Cinturones', 'Accesorios', 'Libretas', 'Abbigliamento', 'Accessori', 'Cinture', 'Punte'];

function normalizeStockCategory(raw, allowedCategories) {
  const list = Array.isArray(allowedCategories) && allowedCategories.length ? allowedCategories : DEFAULT_STOCK_CATEGORIES;
  const s = normStr(raw);
  if (!s) return list[0] || 'Accesorios';
  const exact = list.find((c) => normStr(c) === s);
  if (exact) return exact;
  if (s.includes('dobok') || s.includes('uniform')) return list.find((c) => /dobok/i.test(c)) || list[0];
  if (s.includes('cintur') || s.includes('belt')) return list.find((c) => /cintur/i.test(c)) || list[0];
  if (s.includes('punta') || s.includes('punte')) return list.find((c) => /punt/i.test(c)) || list[0];
  if (s.includes('protec') || s.includes('guant') || s.includes('casco') || s.includes('tibial') || s.includes('pech')) {
    return list.find((c) => /protec|abbigl|acces/i.test(c)) || list[0];
  }
  if (s.includes('libr') || s.includes('estamp') || s.includes('diplom') || s.includes('passaport')) {
    return list.find((c) => /libr|acces/i.test(c)) || list[0];
  }
  if (s.includes('remer') || s.includes('buzo') || s.includes('camis') || s.includes('indum') || s.includes('abbigl')) {
    return list.find((c) => /indum|abbigl|acces/i.test(c)) || list[0];
  }
  return list.find((c) => /acces/i.test(c)) || list[0];
}

function buildContextAnalyzePrompt(context, user, { groups, students, accounts, categories }) {
  const isUsted = user.formal_address === 'usted';
  const cur = user.currency || 'ARS';
  const sym = user.currency_symbol || '$';
  const tone = isUsted
    ? 'Trate SIEMPRE DE USTED y con respeto formal.'
    : 'Tono cordial, claro y práctico.';
  const groupsList = groups.length ? groups.map((g) => `${g.sede} / ${g.label}`).join('; ') : 'Sin turnos';
  const accountsList = accounts.join(' | ');
  const categoriesList = (categories && categories.length ? categories : DEFAULT_STOCK_CATEGORIES).join(' | ');

  if (context === 'caja') {
    const studentsList = students.length
      ? students.slice(0, 80).map((s) => `${s.id}|${s.cognome_nome}|${s.cuota_monto}|${s.tutor || ''}`).join('\n')
      : 'Sin lista de alumnos (extraé studentName tal como aparece)';
    return `Sos el asistente de Caja para instructores de Taekwon-Do ITFU · CHUL HAK SAN.
IDIOMA OBLIGATORIO: ESPAÑOL. ${tone}
Moneda local: ${cur} (${sym}).
Cuentas/Métodos de Caja: ${accountsList}.
Alumnos activos (ID|Nombre|Cuota|Tutor):
${studentsList}

TAREA: Extraé TODOS los movimientos de Caja visibles en la imagen o dictado en "items":
- kind: "gasto" (ticket/factura/compra), "ingreso" (venta/cobro no cuota) o "cuota" (pago de cuota/abono de un alumno/tutor).
- amount: número positivo.
- account / metodo: elegir la mejor coincidencia entre ${accountsList}.
- concept: descripción breve y clara.
- studentId: ID si coincide con un alumno de la lista; si no, "".
- studentName: nombre del alumno o remitente si aplica.
- dudosos: array con nombres de campos poco legibles (ej. ["amount", "studentName"]).
Respondé EXCLUSIVAMENTE en JSON válido (sin markdown):
{"intent":"caja_expense","docType":"ticket","reply":"Resumen breve","items":[{"kind":"gasto","amount":18500,"account":"${accounts[0]}","metodo":"${accounts[0]}","concept":"Ferretería Central","studentId":"","studentName":"","notes":"","dudosos":[]}],"advertencias":[]}`;
  }

  if (context === 'stock_inventory') {
    return `Sos el asistente de Inventario/Stock para instructores de Taekwon-Do ITFU · CHUL HAK SAN.
IDIOMA OBLIGATORIO: ESPAÑOL. ${tone}
Vocabulario ITFU: Dojang, Dobok, Tul, Lucha. Moneda local: ${cur} (${sym}).
Categorías permitidas: ${categoriesList}.

TAREA: Extraé TODOS los artículos de stock visibles en la foto de remito/lista o dictado en "items":
- articulo: nombre y talle claro (ej. "Dobok ITFU Talle 160").
- categoria: elegir una de ${categoriesList}.
- precio: número (0 si no se menciona).
- disponible: entero >= 0 (cantidad disponible en mano; si no dice "en camino" y no aclara cantidad, usá 1).
- inArrivo: entero >= 0 (cantidad "en camino" / "pedido" / "ordinati", si aplica; sino 0).
- asignadoNota: nota breve o alumno asignado si aparece.
- dudosos: array con campos dudosos.
Respondé EXCLUSIVAMENTE en JSON válido (sin markdown):
{"intent":"stock_inventory","docType":"remito","reply":"Resumen breve","items":[{"articulo":"Dobok ITFU Talle 160","categoria":"Dobok","precio":58,"disponible":2,"inArrivo":0,"asignadoNota":"","dudosos":[]}],"advertencias":[]}`;
  }

  if (context === 'stock_order') {
    const sedesList = [...new Set(groups.map((g) => g.sede).filter(Boolean))].join(' | ') || 'Sede Principal';
    return `Sos el asistente de Pedidos de Material para instructores de Taekwon-Do ITFU · CHUL HAK SAN.
IDIOMA OBLIGATORIO: ESPAÑOL. ${tone}
Vocabulario ITFU: Dojang, Dobok, Tul, Lucha. Moneda local: ${cur} (${sym}).
Sedes: ${sedesList}.

TAREA: Extraé TODOS los pedidos de alumnos visibles en la imagen o dictado en "items":
- allievo: nombre y apellido del alumno.
- resumen: artículo, talle, color o detalle pedido.
- sede: sede si se menciona (sino "").
- telefono: teléfono/WhatsApp si aparece (sino "").
- quotaIndicativa: número >= 0 (0 si no se menciona).
- dudosos: array con campos dudosos.
Respondé EXCLUSIVAMENTE en JSON válido (sin markdown):
{"intent":"stock_order","docType":"pedido","reply":"Resumen breve","items":[{"allievo":"Lucas Pérez","resumen":"Dobok ITFU 150 cm","sede":"","telefono":"","quotaIndicativa":0,"dudosos":[]}],"advertencias":[]}`;
  }

  // Fallback 'auto'
  return buildAnalyzeImageSystemPrompt(user, { groups, students, accounts });
}

function sanitizeContextResult(context, parsed, user, { accounts, categories }) {
  const usted = user.formal_address === 'usted';
  const cur = user.currency || 'ARS';
  const sym = user.currency_symbol || '$';
  const obj = parsed && typeof parsed === 'object' ? parsed : {};
  const advertencias = Array.isArray(obj.advertencias)
    ? obj.advertencias.map((a) => clipText(a, 180)).filter(Boolean).slice(0, 6)
    : [];

  if (context === 'caja') {
    const rawItems = Array.isArray(obj.items) && obj.items.length ? obj.items : Array.isArray(obj.actions) ? obj.actions : [];
    const items = [];
    const actions = [];
    for (const raw of rawItems) {
      if (!raw || typeof raw !== 'object') continue;
      const amount = parseMoneyAmount(raw.amount ?? raw.monto);
      if (amount <= 0) continue;
      let kind = String(raw.kind || '').toLowerCase();
      if (!['gasto', 'ingreso', 'cuota'].includes(kind)) {
        if (raw.tool === 'RECORD_STUDENT_FEE') kind = 'cuota';
        else if (raw.tool === 'UPDATE_CAJA') kind = raw.isIncome ? 'ingreso' : 'gasto';
        else kind = 'gasto';
      }
      const acc = resolveValidAccountName(raw.account || raw.metodo, accounts);
      const concept = clipText(raw.concept || (kind === 'cuota' ? 'Cuota mensual' : kind === 'ingreso' ? 'Ingreso Caja' : 'Gasto Caja'), 140);
      const studentId = clipText(raw.studentId || '', 40);
      const studentName = clipText(raw.studentName || '', 100);
      const notes = clipText(raw.notes || '', 140);
      const dudosos = Array.isArray(raw.dudosos) ? raw.dudosos.map((k) => clipText(k, 30)).filter(Boolean) : [];
      items.push({ kind, amount, account: acc, metodo: acc, concept, studentId, studentName, notes, dudosos });
      if (kind === 'cuota') {
        actions.push({ tool: 'RECORD_STUDENT_FEE', studentId, studentName, amount, metodo: acc, concept });
      } else {
        actions.push({ tool: 'UPDATE_CAJA', isIncome: kind === 'ingreso', amount, account: acc, concept });
      }
    }
    if (!items.length) {
      return {
        intent: 'unknown',
        docType: 'otro',
        reply: usted ? 'No se pudo leer el importe con claridad. Puede escribirlo o cargarlo manualmente.' : 'No pude leer el importe con claridad. Escribilo o cargalo manualmente.',
        rows: [],
        items: [],
        actions: [],
        advertencias
      };
    }
    const intent = items.length > 1 ? 'caja_batch' : items[0].kind === 'cuota' ? 'caja_fee' : items[0].kind === 'ingreso' ? 'caja_income' : 'caja_expense';
    return {
      intent,
      docType: clipText(obj.docType || 'ticket', 30) || 'ticket',
      reply: clipText(obj.reply, 260) || `Detecté ${items.length} movimiento${items.length === 1 ? '' : 's'} de Caja (${sym}${items[0].amount} ${cur}).`,
      rows: [],
      items,
      actions,
      advertencias
    };
  }

  if (context === 'stock_inventory') {
    const rawItems = Array.isArray(obj.items) ? obj.items : Array.isArray(obj.rows) ? obj.rows : [];
    const items = [];
    for (const raw of rawItems) {
      if (!raw || typeof raw !== 'object') continue;
      const articulo = clipText(raw.articulo || raw.nombre || raw.name || '', 120);
      if (!articulo) continue;
      const categoria = normalizeStockCategory(raw.categoria || raw.category || '', categories);
      const precio = parseMoneyAmount(raw.precio ?? raw.price ?? 0);
      let disponible = Math.max(0, Math.round(Number(raw.disponible ?? 0) || 0));
      const inArrivo = Math.max(0, Math.round(Number(raw.inArrivo ?? 0) || 0));
      if (disponible === 0 && inArrivo === 0) disponible = 1;
      const asignadoNota = clipText(raw.asignadoNota || raw.nota || '', 140);
      const dudosos = Array.isArray(raw.dudosos) ? raw.dudosos.map((k) => clipText(k, 30)).filter(Boolean) : [];
      items.push({ articulo, categoria, precio, disponible, inArrivo, asignadoNota, dudosos });
    }
    return {
      intent: items.length ? 'stock_inventory' : 'unknown',
      docType: clipText(obj.docType || 'remito', 30) || 'remito',
      reply: clipText(obj.reply, 260) || (items.length ? `Leí ${items.length} artículo${items.length === 1 ? '' : 's'} para Stock.` : 'No pude identificar artículos de stock.'),
      rows: [],
      items,
      actions: [],
      advertencias
    };
  }

  if (context === 'stock_order') {
    const rawItems = Array.isArray(obj.items) ? obj.items : Array.isArray(obj.rows) ? obj.rows : [];
    const items = [];
    for (const raw of rawItems) {
      if (!raw || typeof raw !== 'object') continue;
      const allievo = clipText(raw.allievo || raw.alumno || raw.studentName || '', 100);
      const resumen = clipText(raw.resumen || raw.articulo || raw.detalle || '', 160);
      if (!allievo && !resumen) continue;
      const sede = clipText(raw.sede || '', 80);
      const telefono = clipText(raw.telefono || raw.cellulare || '', 40);
      const quotaIndicativa = parseMoneyAmount(raw.quotaIndicativa ?? raw.monto ?? 0);
      const dudosos = Array.isArray(raw.dudosos) ? raw.dudosos.map((k) => clipText(k, 30)).filter(Boolean) : [];
      items.push({ allievo, resumen, sede, telefono, quotaIndicativa, dudosos });
    }
    return {
      intent: items.length ? 'stock_order' : 'unknown',
      docType: clipText(obj.docType || 'pedido', 30) || 'pedido',
      reply: clipText(obj.reply, 260) || (items.length ? `Leí ${items.length} pedido${items.length === 1 ? '' : 's'} de material.` : 'No pude identificar pedidos de alumnos.'),
      rows: [],
      items,
      actions: [],
      advertencias
    };
  }

  return sanitizeAnalyzeResult(parsed, user, accounts);
}

export async function handleAiAnalyzeImage(db, env, user, payload) {
  const stateless = payload?.stateless === true;
  const sc = stateless && payload?.statelessContext && typeof payload.statelessContext === 'object' ? payload.statelessContext : {};
  const effectiveUser = stateless
    ? {
        ...user,
        currency: clipText(sc.currency || user.currency || 'EUR', 10),
        currency_symbol: clipText(sc.currencySymbol || user.currency_symbol || '€', 6),
        formal_address: sc.formalAddress === 'usted' ? 'usted' : 'vos'
      }
    : user;
  const usted = effectiveUser.formal_address === 'usted';
  const rawContext = String(payload?.context || 'auto').trim().toLowerCase();
  const context = ['auto', 'alumnos', 'caja', 'stock_inventory', 'stock_order'].includes(rawContext) ? rawContext : 'auto';
  const textInput = String(payload?.text || '').trim();
  const hasImages = Array.isArray(payload?.images) && payload.images.length > 0;

  if (!hasImages && !textInput) {
    return {
      ok: false,
      errorCode: 'VALIDATION_ERROR',
      error: usted ? 'Por favor, seleccione al menos una foto o dicte el contenido.' : 'Seleccioná al menos una foto o dictá el contenido.'
    };
  }
  if (textInput.length > 4000) {
    return {
      ok: false,
      errorCode: 'VALIDATION_ERROR',
      error: 'El texto supera el límite de 4000 caracteres.'
    };
  }

  let normalizedImages = [];
  if (hasImages) {
    const validImgs = validateImagesPayload(payload?.images, usted);
    if (!validImgs.ok) return validImgs;
    normalizedImages = validImgs.images;
  }

  const caption = clipText(payload?.caption || '', 400);
  const todayKey = new Date().toISOString().slice(0, 10);

  const rlKey = hasImages ? `aivision:${user.id}:${todayKey}` : `aivoice:${user.id}:${todayKey}`;
  const rlMax = hasImages ? 25 : 40;
  const rl = await checkRateLimit(db, rlKey, rlMax, 24 * 60 * 60 * 1000);
  if (!rl.allowed) {
    return {
      ok: false,
      errorCode: 'RATE_LIMITED',
      error: usted
        ? `Alcanzó el límite diario de ${rlMax} lecturas por IA.`
        : `Alcanzaste el límite diario de ${rlMax} lecturas por IA.`
    };
  }

  let groups = [];
  let students = [];
  let accounts = [];
  const categories = Array.isArray(sc.categories) ? sc.categories.map((c) => clipText(c, 50)).filter(Boolean) : DEFAULT_STOCK_CATEGORIES;

  if (stateless) {
    const sedes = Array.isArray(sc.sedes) ? sc.sedes.map((s) => clipText(s, 60)).filter(Boolean) : [];
    groups = sedes.map((s) => ({ id: s, label: s, sede: s }));
    accounts = Array.isArray(sc.accounts) && sc.accounts.length
      ? sc.accounts.map((a) => clipText(a, 50)).filter(Boolean)
      : ['Efectivo', 'Banco Personal', 'Cuenta ASD'];
  } else {
    groups = (
      await db
        .prepare('SELECT id, label, sede FROM groups_turnos WHERE tenant_id = ? AND active = 1')
        .bind(user.id)
        .all()
    )?.results || [];

    students = (
      await db
        .prepare('SELECT id, cognome_nome, cuota_monto, tutor FROM students WHERE tenant_id = ? AND LOWER(stato) NOT IN ("baja", "inactivo", "inattivo") ORDER BY cognome_nome ASC LIMIT 100')
        .bind(user.id)
        .all()
    )?.results || [];

    const accRows = (
      await db
        .prepare('SELECT account_name FROM caja_accounts WHERE tenant_id = ? AND is_apartado = 0 ORDER BY rowid ASC')
        .bind(user.id)
        .all()
    )?.results || [];

    accounts = accRows.length
      ? accRows.map((r) => r.account_name).filter(Boolean)
      : resolveRegionPreset(null, user).defaultAccounts;
  }

  const isAlumnos = context === 'alumnos';
  const systemPrompt = isAlumnos
    ? buildExtractSystemPrompt(hasImages ? 'auto' : 'voice', groups)
    : buildContextAnalyzePrompt(context, effectiveUser, { groups, students, accounts, categories });

  const userPrompt = hasImages
    ? (caption
        ? `Analizá ${normalizedImages.length === 1 ? 'esta imagen' : `estas ${normalizedImages.length} imágenes`}. Nota del instructor: "${caption}". Respondé solo JSON válido.`
        : `Analizá ${normalizedImages.length === 1 ? 'esta imagen' : `estas ${normalizedImages.length} imágenes`}, clasificala y extraé los datos en JSON válido.`)
    : `Extraé los datos del siguiente texto/dictado y respondé solo JSON válido:\n${textInput}`;

  const parseFn = isAlumnos ? parseJsonExtract : parseJsonAnalyze;
  const sanitizeAnalyzeFn = (parsedObj) => {
    if (isAlumnos) {
      const cleaned = sanitizeExtractedRows(parsedObj);
      return {
        intent: cleaned.rows.length > 0 ? 'students' : 'unknown',
        docType: cleaned.docType,
        reply: cleaned.rows.length > 0
          ? `Leí **${cleaned.rows.length}** alumno${cleaned.rows.length === 1 ? '' : 's'}.`
          : 'No logré distinguir alumnos legibles.',
        rows: cleaned.rows,
        items: cleaned.rows,
        actions: [],
        advertencias: cleaned.advertencias
      };
    }
    return sanitizeContextResult(context, parsedObj, effectiveUser, { accounts, categories });
  };

  const tierMode = resolveAiTierMode(env);
  let out = null;
  let escalated = false;
  let usage = { promptTokens: 0, outputTokens: 0, thoughtTokens: 0 };

  if (env.GEMINI_API_KEY && tierMode !== 'workers_only') {
    const parts = hasImages
      ? [{ text: userPrompt }, ...normalizedImages.map((im) => ({ inlineData: { mimeType: im.mimeType, data: im.data } }))]
      : [{ text: userPrompt }];
    const gem = await runGeminiVisionWithEscalation({
      apiKey: env.GEMINI_API_KEY,
      tierMode,
      systemPrompt,
      parts,
      hasImages,
      imageCount: normalizedImages.length,
      useSchema: isAlumnos,
      parseFn,
      sanitizeFn: sanitizeAnalyzeFn
    });
    out = gem.out;
    escalated = gem.escalated;
    usage = gem.usage;
  }

  if (!out && env.AI) {
    out = hasImages
      ? await callWorkersAiVisionBatch(env.AI, systemPrompt, normalizedImages, userPrompt, parseFn)
      : await callWorkersAiJsonText(env.AI, systemPrompt, userPrompt, parseFn);
  }

  if (!out) {
    console.warn(
      JSON.stringify({
        event: 'ai_vision_unavailable',
        action: 'PWA_AI_ANALYZE_IMAGE',
        context,
        imageCount: normalizedImages.length,
        hasGeminiKey: Boolean(env.GEMINI_API_KEY),
        hasWorkersAi: Boolean(env.AI)
      })
    );
    return {
      ok: false,
      errorCode: 'AI_UNAVAILABLE',
      error: usted
        ? 'No se pudo analizar en este instante. Puede reintentar o cargar los datos manualmente.'
        : 'No se pudo analizar en este instante. Probá de nuevo o cargá los datos manualmente.'
    };
  }

  const sanitized = out.sanitized || sanitizeAnalyzeFn(out.parsed);

  console.log(
    JSON.stringify({
      event: 'ai_analyze_image',
      context,
      stateless,
      intent: sanitized.intent,
      imageCount: normalizedImages.length,
      hasText: Boolean(textInput),
      engine: out.engine,
      escalated: Boolean(out.escalated ?? escalated),
      tierMode,
      promptTokens: usage.promptTokens,
      outputTokens: usage.outputTokens,
      thoughtTokens: usage.thoughtTokens,
      itemCount: sanitized.intent === 'students' ? sanitized.rows.length : (sanitized.items?.length || sanitized.actions?.length || 0)
    })
  );

  return {
    ok: true,
    data: {
      ...sanitized,
      engine: out.engine
    }
  };
}
