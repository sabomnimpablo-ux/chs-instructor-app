import { checkRateLimit, resolveRegionPreset } from './auth.js';

export const ITFU_BELTS = [
  '10° Kup (Blanco)',
  '9° Kup (Blanco punta amarilla)',
  '8° Kup (Amarillo)',
  '7° Kup (Amarillo punta verde)',
  '6° Kup (Verde)',
  '5° Kup (Verde punta azul)',
  '4° Kup (Azul)',
  '3° Kup (Azul punta roja)',
  '2° Kup (Rojo)',
  '1° Kup (Rojo punta negra)',
  '1° Dan',
  '2° Dan',
  '3° Dan',
  '4° Dan',
  '5° Dan',
  '6° Dan',
  '7° Dan',
  '8° Dan',
  '9° Dan'
];

const KUP_TABLE = {
  10: '10° Kup (Blanco)',
  9: '9° Kup (Blanco punta amarilla)',
  8: '8° Kup (Amarillo)',
  7: '7° Kup (Amarillo punta verde)',
  6: '6° Kup (Verde)',
  5: '5° Kup (Verde punta azul)',
  4: '4° Kup (Azul)',
  3: '3° Kup (Azul punta roja)',
  2: '2° Kup (Rojo)',
  1: '1° Kup (Rojo punta negra)'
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
  if (!cleaned) return '10° Kup (Blanco)';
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
      return KUP_TABLE[1];
    }
    return '1° Dan';
  }

  const kupMatch = s.match(/\b(10|1|2|3|4|5|6|7|8|9)\s*(?:o|°)?\s*(?:kup|gup)\b/);
  if (kupMatch) {
    const k = Number(kupMatch[1]);
    if (KUP_TABLE[k]) return KUP_TABLE[k];
  }

  if ((s.includes('roj') || s.includes('ross')) && (s.includes('negr') || s.includes('ner'))) return KUP_TABLE[1];
  if ((s.includes('azul') || s.includes('blu')) && (s.includes('roj') || s.includes('ross'))) return KUP_TABLE[3];
  if (s.includes('verd') && (s.includes('azul') || s.includes('blu'))) return KUP_TABLE[5];
  if ((s.includes('amarill') || s.includes('giall')) && s.includes('verd')) return KUP_TABLE[7];
  if ((s.includes('blanc') || s.includes('bianc')) && (s.includes('amarill') || s.includes('giall'))) return KUP_TABLE[9];

  if (s.includes('roj') || s.includes('ross')) return KUP_TABLE[2];
  if (s.includes('azul') || s.includes('blu')) return KUP_TABLE[4];
  if (s.includes('verd')) return KUP_TABLE[6];
  if (s.includes('amarill') || s.includes('giall')) return KUP_TABLE[8];
  if (s.includes('blanc') || s.includes('bianc')) return KUP_TABLE[10];

  return '10° Kup (Blanco)';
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
4. Normalizá "grado" a formato ITFU: "10° Kup (Blanco)", "9° Kup (Blanco punta amarilla)", "8° Kup (Amarillo)", "7° Kup (Amarillo punta verde)", "6° Kup (Verde)", "5° Kup (Verde punta azul)", "4° Kup (Azul)", "3° Kup (Azul punta roja)", "2° Kup (Rojo)", "1° Kup (Rojo punta negra)", "1° Dan".."9° Dan". Si no se menciona grado, usá "10° Kup (Blanco)".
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
      "grado": "8° Kup (Amarillo)",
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

async function callGeminiVisionParts(apiKey, systemPrompt, parts, { useSchema = true, parseFn = parseJsonExtract } = {}) {
  const models = ['gemini-3.5-flash-lite', 'gemini-2.5-flash-lite', 'gemini-2.5-flash'];
  for (const model of models) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;
      const generationConfig = {
        temperature: 0.1,
        responseMimeType: 'application/json'
      };
      if (useSchema) {
        generationConfig.responseSchema = STUDENT_ROWS_SCHEMA;
      }
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: 'user', parts }],
          generationConfig
        })
      });
      if (!res.ok) continue;
      const data = await res.json();
      const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
      const parsed = parseFn(text);
      if (parsed) return { parsed, engine: `gemini:${model}` };
    } catch (_) {}
  }
  return null;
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
    } catch (_) {}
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
  } catch (_) {}

  return null;
}

async function callWorkersAiVisionBatch(aiBinding, systemPrompt, images, userPrompt = 'Extraé en JSON válido todos los alumnos y sus datos visibles en esta imagen siguiendo exactamente el esquema pedido.', parseFn = parseJsonExtract) {
  const allRows = [];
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
    if (Array.isArray(out.parsed.actions)) allActions.push(...out.parsed.actions);
    if (Array.isArray(out.parsed.advertencias)) allWarnings.push(...out.parsed.advertencias);
  }

  if (!usedEngine) return null;
  return {
    parsed: { intent, docType, reply, rows: allRows, actions: allActions, advertencias: allWarnings },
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
    let out = null;

    if (env.GEMINI_API_KEY) {
      out = await callGeminiExtract(env.GEMINI_API_KEY, systemPrompt, [
        { text: `Extraé los alumnos de este dictado por voz:\n${text}` }
      ]);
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

    const cleaned = sanitizeExtractedRows({ ...out.parsed, docType: 'voice' });
    console.log(JSON.stringify({ event: 'ai_extract_students', mode: 'voice', imageCount: 0, engine: out.engine, rowCount: cleaned.rows.length }));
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
  let out = null;

  if (env.GEMINI_API_KEY) {
    const parts = [
      { text: `Analizá ${normalizedImages.length === 1 ? 'esta imagen' : `estas ${normalizedImages.length} imágenes`} y extraé los datos de los alumnos.` },
      ...normalizedImages.map((im) => ({ inlineData: { mimeType: im.mimeType, data: im.data } }))
    ];
    out = await callGeminiExtract(env.GEMINI_API_KEY, systemPrompt, parts, true);
  }

  if (!out && env.AI) {
    out = await callWorkersAiVisionBatch(env.AI, systemPrompt, normalizedImages);
  }

  if (!out) {
    return {
      ok: false,
      errorCode: 'AI_UNAVAILABLE',
      error: usted
        ? 'No pudimos leer la imagen en este instante. Puede reintentar con más luz o usar Carga rápida / Excel.'
        : 'No pudimos leer la imagen en este instante. Probá con más luz o usá Carga rápida / Excel.'
    };
  }

  const cleaned = sanitizeExtractedRows(out.parsed);
  console.log(
    JSON.stringify({
      event: 'ai_extract_students',
      mode,
      imageCount: normalizedImages.length,
      engine: out.engine,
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
      if (p && typeof p === 'object' && !Array.isArray(p)) {
        if (typeof p.intent === 'string' || Array.isArray(p.rows) || Array.isArray(p.actions)) {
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
{"intent":"students","docType":"lista","reply":"Leí 2 alumnos de la lista.","rows":[{"apellido":"Pérez","nombre":"Lucas","grado":"8° Kup (Amarillo)","cellulare":"2615551234","dni":"","dataDiNascita":"","sede":"","turno":"","tutor":"","tutorTelefono":"","email":"","noteFamiglia":"","dudosos":[]}],"actions":[],"advertencias":[]}
{"intent":"caja_expense","docType":"ticket","reply":"Detecté un ticket de Ferretería Central por ${sym}18500 (${accounts[0]}).","rows":[],"actions":[{"tool":"UPDATE_CAJA","isIncome":false,"amount":18500,"account":"${accounts[0]}","concept":"Ferretería Central: cinta y tornillos"}],"advertencias":[]}`;
}

export function sanitizeAnalyzeResult(parsed, user, accounts) {
  const usted = user.formal_address === 'usted';
  const cur = user.currency || 'ARS';
  const sym = user.currency_symbol || '$';
  const obj = parsed && typeof parsed === 'object' ? parsed : {};
  let intent = ['students', 'caja_expense', 'caja_fee', 'unknown'].includes(obj.intent) ? obj.intent : '';
  const rawRows = Array.isArray(obj.rows) ? obj.rows : [];
  const rawActions = Array.isArray(obj.actions) ? obj.actions : [];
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

export async function handleAiAnalyzeImage(db, env, user, payload) {
  const usted = user.formal_address === 'usted';
  const validImgs = validateImagesPayload(payload?.images, usted);
  if (!validImgs.ok) return validImgs;
  const normalizedImages = validImgs.images;
  const caption = clipText(payload?.caption || '', 400);
  const todayKey = new Date().toISOString().slice(0, 10);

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

  const students = (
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

  const accounts = accRows.length
    ? accRows.map((r) => r.account_name).filter(Boolean)
    : resolveRegionPreset(null, user).defaultAccounts;

  const systemPrompt = buildAnalyzeImageSystemPrompt(user, { groups, students, accounts });
  const userPrompt = caption
    ? `Analizá ${normalizedImages.length === 1 ? 'esta imagen' : `estas ${normalizedImages.length} imágenes`}. Nota del instructor: "${caption}". Respondé solo JSON válido.`
    : `Analizá ${normalizedImages.length === 1 ? 'esta imagen' : `estas ${normalizedImages.length} imágenes`}, clasificala y extraé los datos en JSON válido.`;

  let out = null;
  if (env.GEMINI_API_KEY) {
    const parts = [
      { text: userPrompt },
      ...normalizedImages.map((im) => ({ inlineData: { mimeType: im.mimeType, data: im.data } }))
    ];
    out = await callGeminiVisionParts(env.GEMINI_API_KEY, systemPrompt, parts, {
      useSchema: false,
      parseFn: parseJsonAnalyze
    });
  }

  if (!out && env.AI) {
    out = await callWorkersAiVisionBatch(env.AI, systemPrompt, normalizedImages, userPrompt, parseJsonAnalyze);
  }

  if (!out) {
    return {
      ok: false,
      errorCode: 'AI_UNAVAILABLE',
      error: usted
        ? 'No se pudo analizar la imagen en este instante. Puede reintentar o cargar los datos manualmente.'
        : 'No se pudo analizar la imagen en este instante. Probá de nuevo o cargá los datos manualmente.'
    };
  }

  const sanitized = sanitizeAnalyzeResult(out.parsed, user, accounts);
  console.log(
    JSON.stringify({
      event: 'ai_analyze_image',
      intent: sanitized.intent,
      imageCount: normalizedImages.length,
      engine: out.engine,
      itemCount: sanitized.intent === 'students' ? sanitized.rows.length : sanitized.actions.length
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
