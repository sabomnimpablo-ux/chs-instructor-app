import { checkRateLimit } from './auth.js';
import {
  GEMINI_MODELS,
  buildGeminiContents,
  buildWorkersAiMessages,
  callGeminiGenerateContent,
  resolveAiTierMode,
  sanitizeChatHistory
} from './aiClient.js';
import { normalizeBeltItfu } from './aiVision.js';
import {
  addTrial,
  createFeedbackRequest,
  createSuperiorNotice,
  examAddCandidate,
  getCajaData,
  getHoyData,
  materialUpdateStatus,
  recordCajaMovement,
  registerStudentFee,
  saveAttendance,
  stockUpdate,
  upsertStudent
} from './handlers.js';
import { getVisibleTariffsForUser } from './tariffs.js';

function todayIsoFallback(timezone) {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone || 'UTC',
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

function buildSystemPrompt(user, ctx) {
  const isUsted = user.formal_address === 'usted';
  const isMaster = user.role === 'master';
  const cur = user.currency || 'ARS';
  const sym = user.currency_symbol || '$';
  const isEur = cur === 'EUR';
  const accountNames = Object.keys(ctx.cuentas || {}).filter((k) => k !== 'updatedAt');
  const accountToolHint = accountNames.length ? accountNames.join('|') : 'Efectivo|Transferencia|Banco';
  const sampleAmount = isEur ? 50 : 35000;
  const toneRule = isUsted
    ? 'PROTOCOLO MARCIAL OBLIGATORIO: Trate SIEMPRE DE USTED y con máximo respeto formal a Sabomnim Emanuel Fernández y a toda persona nombrada como Sabom, Sabonim, Sabomnim, Maestro o Gran Maestro. JAMÁS use voseo/tuteo ni apodos.'
    : 'Tono cordial, respetuoso y práctico para un instructor de Taekwon-Do ITFU. A todo Sabonim/Sabomnim/Maestro trátelo SIEMPRE de usted.';

  const tariffsSummary = ctx.visibleTariffs
    .map((t) => `- ${t.title}: Arancel público $${t.publicArancelARS} · Mi participación: ${t.miPorcentaje ? `${t.miPorcentaje}% ($${t.miComisionUnitariaARS})` : `$${t.miComisionUnitariaARS}`}`)
    .join('\n');

  const studentsSummary = ctx.students
    .slice(0, 80)
    .map((s) => {
      const flags = [
        Number(s.mencion_especial) === 1 ? '⭐' : '',
        Number(s.doble_graduacion) === 1 ? '2x' : ''
      ].filter(Boolean).join('');
      const cuotaInfo = s.cuota_monto ? `${s.cuota_estado}(${s.cuota_monto})` : s.cuota_estado;
      return `${s.id}|${s.cognome_nome}|${s.sede}|${s.grado}|${cuotaInfo}|${s.apto_medico || 'Pendiente'}|${s.libreta_estado || 'Falta traer'}${flags ? `|${flags}` : ''}`;
    })
    .join('\n');

  const stockSummary = (ctx.stockItems || [])
    .map((it) => `${it.id}|${it.articulo}|${it.categoria}|disp:${it.disponible}|cam:${it.en_camino}`)
    .join('\n');

  const ordersSummary = (ctx.materialOrders || [])
    .map((o) => `${o.pedido_id}|${o.allievo}|${o.resumen}|${o.stato}`)
    .join('\n');

  const trialsSummary = (ctx.trials || [])
    .map((t) => `${t.prova_id}|${t.nome_allievo}|${t.sede_scelta}|${t.turno_orario || '-'}|${t.stato}`)
    .join('\n');

  const nextExamSummary = ctx.nextExam
    ? `${ctx.nextExam.evento} (${ctx.nextExam.fecha}, ${ctx.nextExam.sede}) — ${ctx.nextExamCandidatesCount} postulantes`
    : 'Sin examen abierto';

  const groupsSummary = ctx.groups.map((g) => `${g.id}: ${g.label} (${g.sede})`).join(', ');

  const superiorNoticeToolLine = isMaster
    ? ''
    : `\n10. {"tool":"CREATE_SUPERIOR_NOTICE","category":"Novedad|Consulta|Logística|Evento|Otro","priority":"normal|alta|baja","title":"...","message":"..."} (PROHIBIDO incluir nombres/PII de alumnos ni caja privada)`;

  return `Eres el Asistente IA privado de ${user.display_name} (${user.dan_rank}° Dan) en la escuela Taekwon-Do ITFU · CHUL HAK SAN.
IDIOMA OBLIGATORIO: Responde SIEMPRE en ESPAÑOL (nunca en inglés).
${toneRule}
Vocabulario ITFU obligatorio: usa Dojang (nunca tatami), Dobok, Tul, Gup, Chagi. NUNCA uses "Oss" ni "Kup".
Moneda local: ${isEur ? 'Euros (EUR €)' : 'Pesos Argentinos (ARS $)'}.
REGLA ESTRICTA DE PRIVACIDAD Y GRADUACIÓN:
- Solo podés responder sobre los datos propios de ${user.display_name}.
- Solo conocés aranceles y participaciones hasta su grado (${user.dan_rank}° Dan). Si consulta cuánto cobra un grado superior (por ejemplo ${user.dan_rank + 1}° Dan o más), respondé amablemente que esa información no corresponde a su graduación y solo está disponible para el nivel superior.

CONTEXTO EN VIVO (${ctx.today}):
- Sedes y Turnos: ${groupsSummary || 'Sin turnos configurados'}
- Caja ${cur} disponible: ${sym}${ctx.cajaTotal} (${Object.entries(ctx.cuentas).filter(([k]) => k !== 'updatedAt').map(([k, v]) => `${k}: ${sym}${v}`).join(', ')})
- Cuotas pendientes/vencidas: ${ctx.alertasCount}
- Próximo examen abierto: ${nextExamSummary}
- ${isEur ? 'Aranceles de referencia Red Argentina en ARS (solo aplica si gestiona instructores en Argentina):' : `Aranceles visibles para su grado (${user.dan_rank}° Dan):`}
${tariffsSummary || '- Sin aranceles cargados'}
- Alumnos propios (ID|Nombre|Sede|Grado|Cuota|Apto|Libreta):
${studentsSummary || 'Sin alumnos cargados'}
- Stock activo (ID|Artículo|Cat|disp|cam):
${stockSummary || 'Sin stock cargado'}
- Pedidos de material abiertos (ID|Alumno|Resumen|Estado):
${ordersSummary || 'Sin pedidos abiertos'}
- Clases de prueba pendientes (ID|Nombre|Sede|Turno|Estado):
${trialsSummary || 'Sin pruebas pendientes'}

RESPONDÉ EXCLUSIVAMENTE EN JSON VÁLIDO (sin markdown) con este formato exacto:
{
  "reply": "Tu respuesta breve y clara",
  "actions": []
}

Tools válidas en "actions" (solo si el usuario pide registrar/modificar algo concreto):
1. {"tool":"UPDATE_CAJA","account":"${accountToolHint}","isIncome":true,"amount":${sampleAmount},"concept":"..."}
2. {"tool":"RECORD_STUDENT_FEE","studentId":"MOD-001","studentName":"...","amount":${sampleAmount},"metodo":"${accountToolHint}"}
3. {"tool":"RECORD_ATTENDANCE","groupId":"...","date":"${ctx.today}","presentAll":true,"absentNames":[]}
4. {"tool":"UPSERT_STUDENT","studentId":"<ID solo si edita>","cognomeNome":"Apellido Nombre","sede":"...","turno":"...","grado":"10° Gup (Blanco)","cellulare":"...","dni":"...","dataDiNascita":"yyyy-MM-dd","tutor":"...","tutorTelefono":"...","noteFamiglia":"..."}
5. {"tool":"ADD_EXAM_CANDIDATE","studentId":"...","alumno":"...","gradoAspira":"..."}
6. {"tool":"SUBMIT_FEEDBACK","category":"Catalogo|Formulario|Mejora|Soporte|Otro","title":"Resumen breve","detail":"Detalle concreto de lo que necesita el instructor"}
7. {"tool":"ADD_TRIAL","nomeAllievo":"...","sedeScelta":"...","turnoOrario":"...","telefono":"...","fasciaEta":"Infantil|Juvenil|Adulto","noteInterne":"..."}
8. {"tool":"UPSERT_STOCK_ITEM","articulo":"...","categoria":"Dobok|Indumentaria|Protecciones|Cinturones|Accesorios|Libretas","deltaDisponible":2,"deltaEnCamino":0,"precio":0,"asignadoNota":""}
9. {"tool":"CREATE_MATERIAL_ORDER","allievo":"...","resumen":"...","sede":"...","telefono":"","quotaIndicativa":0}${superiorNoticeToolLine}

REGLA PARA ALTA Y EDICIÓN DE ALUMNOS:
- Para **editar** un alumno existente, incluí "studentId":"<ID>" tomado del contexto y **solo los campos a modificar** (omití el resto para no pisar datos existentes).
- Para **alta nueva**, omití "studentId".
- Si el instructor dicta o pide cargar uno o varios alumnos en una misma frase, SIEMPRE incluí una acción UPSERT_STUDENT por cada alumno dentro de "actions" (la app pide confirmación antes de guardar).
- Normalizá "grado" a formato ITFU (ej. "10° Gup (Blanco)", "8° Gup (Amarillo)", "1° Dan") y usá las sedes/turnos reales del contexto cuando coincidan.
- JAMÁS inventes DNI, teléfono, fecha de nacimiento ni datos no dichos.
Ejemplo alta nueva:
{"reply":"Preparé el alta de **Mateo Sosa** (8° Gup (Amarillo)). Tocá Confirmar y guardar.","actions":[{"tool":"UPSERT_STUDENT","cognomeNome":"Mateo Sosa","sede":"Sede Principal","grado":"8° Gup (Amarillo)","cellulare":"2615559999"}]}

REGLA PARA PRUEBAS, STOCK, PEDIDOS Y AVISOS AL SUPERIOR:
- Para sumar/descontar unidades en stock existente usá "deltaDisponible" o "deltaEnCamino" (ej. +2 o -1).
- En "RECORD_ATTENDANCE" usá el ID de turno real del contexto en "groupId" cuando coincida.
- ${isMaster ? 'Esta cuenta es dirección principal: NO propongas CREATE_SUPERIOR_NOTICE.' : 'En CREATE_SUPERIOR_NOTICE está PROHIBIDO incluir nombres, teléfonos, DNI, datos médicos o montos de caja privada.'}
- Si falta información clave para SUBMIT_FEEDBACK o cualquier acción, hacé 2 o 3 preguntas breves respetando el trato configurado y dejá "actions": [].
Si es solo pregunta o consulta, devolvé "actions": [].`;
}

function parseAiJson(rawText, { strict = false } = {}) {
  const cleaned = String(rawText || '')
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```$/i, '')
    .trim();
  const coerce = (obj) => {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
    let replyText = '';
    if (typeof obj.reply === 'string') replyText = obj.reply;
    else if (obj.reply && typeof obj.reply === 'object') {
      replyText = obj.reply.mensaje || obj.reply.texto || obj.reply.reply || JSON.stringify(obj.reply);
    } else if (typeof obj.mensaje === 'string') replyText = obj.mensaje;
    else if (strict) return null;
    else replyText = cleaned;
    if (!String(replyText || '').trim()) return null;
    return {
      reply: String(replyText).trim(),
      actions: Array.isArray(obj.actions) ? obj.actions : []
    };
  };
  try {
    const parsed = coerce(JSON.parse(cleaned));
    if (parsed) return parsed;
  } catch (_) {}
  const match = cleaned.match(/\{[\s\S]*\}/);
  if (match) {
    try {
      const parsed = coerce(JSON.parse(match[0]));
      if (parsed) return parsed;
    } catch (__) {}
  }
  if (strict) return null;
  return { reply: cleaned || 'Consulta procesada.', actions: [] };
}

async function callWorkersAi(aiBinding, systemPrompt, userMessage, history = []) {
  const attempts = [
    { model: '@cf/mistralai/mistral-small-3.1-24b-instruct', useJsonFormat: false },
    { model: '@cf/meta/llama-3.3-70b-instruct-fp8-fast', useJsonFormat: false },
    { model: '@cf/meta/llama-3.1-8b-instruct', useJsonFormat: true }
  ];
  const messages = buildWorkersAiMessages(systemPrompt, history, userMessage);
  for (const cfg of attempts) {
    try {
      const args = {
        messages,
        temperature: 0.1,
        max_tokens: 900
      };
      if (cfg.useJsonFormat) args.response_format = { type: 'json_object' };
      const res = await aiBinding.run(cfg.model, args);
      const raw = res?.response !== undefined
        ? (typeof res.response === 'string' ? res.response : JSON.stringify(res.response))
        : (res?.choices?.[0]?.message?.content || (typeof res === 'string' ? res : JSON.stringify(res)));
      if (raw) {
        const parsed = parseAiJson(raw, { strict: false });
        if (parsed && typeof parsed.reply === 'string' && parsed.reply.trim()) {
          return { parsed, engine: `workers:${cfg.model}` };
        }
      }
    } catch (_) {}
  }
  return null;
}

function fallbackExtractStudentAction(message, groups = []) {
  const msg = String(message || '').trim();
  if (!/(agrega|carga|anota|alta|sumar|nuevo|nueva)\b.*\b(alumno|alumna|estudiante|gup|kup|dan|cintur)/i.test(msg)) {
    return null;
  }
  const telM = msg.match(/(?:\b(?:tel[eé]fono|tel|cel|whatsapp|wsp)\s*:?\s*)?(\+?\d[\d\s\-]{6,14}\d)/i);
  const tel = telM ? telM[1].replace(/\s+/g, '') : '';
  const beltM = msg.match(/\b(?:(?:10|[1-9])\s*[°oº]?\s*(?:kup|gup|dan)|(?:blanco|amarillo|verde|azul|rojo|negro)(?:\s+punta\s+[a-záéíóúñ]+)?)\b/i);
  const grado = beltM ? normalizeBeltItfu(beltM[0]) : '10° Gup (Blanco)';
  let sede = groups[0]?.sede || 'Sede Principal';
  for (const g of groups) {
    if (g.sede && msg.toLowerCase().includes(g.sede.toLowerCase())) {
      sede = g.sede;
      break;
    }
  }
  const sedeM = msg.match(/\bsede\s+([a-záéíóúñ0-9\s]{2,25}?)(?=,|\s+(?:tel|cel|dni|turno|$))/i);
  if (sedeM && !groups.some((g) => g.sede && g.sede.toLowerCase() === sedeM[1].trim().toLowerCase())) {
    sede = sedeM[1].trim();
  }
  const turnoM = msg.match(/\bturno\s+([a-záéíóúñ0-9\s]{2,20}?)(?=,|\s+(?:tel|cel|dni|sede|$))/i);
  const turno = turnoM ? turnoM[1].trim() : '';
  const cleanName = msg
    .replace(telM ? telM[0] : '', ' ')
    .replace(beltM ? beltM[0] : '', ' ')
    .replace(sedeM ? sedeM[0] : '', ' ')
    .replace(turnoM ? turnoM[0] : '', ' ')
    .replace(/\b(?:por favor|agrega(r)?|carga(r)?|anota(r)?|sumar|alta|nuevo|nueva|alumno|alumna|estudiante|tel[eé]fono|tel|cel|whatsapp|wsp|cintur[oó]n|grado|sede|turno)\b/gi, ' ')
    .replace(/[,:\-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleanName) return null;
  return {
    tool: 'UPSERT_STUDENT',
    cognomeNome: cleanName,
    sede,
    turno,
    grado,
    cellulare: tel
  };
}

function addUsage(acc, usage) {
  if (!usage) return acc;
  acc.promptTokens += Number(usage.promptTokens || 0);
  acc.outputTokens += Number(usage.outputTokens || 0);
  acc.thoughtTokens += Number(usage.thoughtTokens || 0);
  return acc;
}

export async function handleAiChat(db, env, user, payload) {
  const message = String(payload?.message || '').trim();
  if (!message) {
    return { ok: false, errorCode: 'VALIDATION_ERROR', error: 'Escribí un mensaje para consultar a la IA.' };
  }

  const todayKey = new Date().toISOString().slice(0, 10);
  const quotaMax = Math.max(10, Number(user.ai_quota_day || 50));
  const rl = await checkRateLimit(db, `ai:${user.id}:${todayKey}`, quotaMax, 24 * 60 * 60 * 1000);
  if (!rl.allowed) {
    return {
      ok: false,
      errorCode: 'RATE_LIMITED',
      error: `Alcanzaste el límite diario de ${quotaMax} consultas IA.`
    };
  }

  const history = sanitizeChatHistory(payload?.history, { maxTurns: 6, maxChars: 400, currentMessage: message });
  const hoy = (await getHoyData(db, user)).data;
  const caja = (await getCajaData(db, user)).data;
  const students = (
    await db
      .prepare(
        `SELECT id, cognome_nome, sede, grado, cuota_estado, cuota_monto, apto_medico, libreta_estado, mencion_especial, doble_graduacion
         FROM students
         WHERE tenant_id = ? AND LOWER(stato) NOT IN ('baja', 'inactivo', 'inattivo')
         ORDER BY cognome_nome ASC LIMIT 80`
      )
      .bind(user.id)
      .all()
  )?.results || [];
  const groups = (
    await db
      .prepare('SELECT id, label, sede FROM groups_turnos WHERE tenant_id = ? AND active = 1')
      .bind(user.id)
      .all()
  )?.results || [];
  const stockItems = (
    await db
      .prepare('SELECT id, articulo, categoria, disponible, en_camino FROM stock_items WHERE tenant_id = ? AND archived = 0 ORDER BY disponible ASC, articulo ASC LIMIT 20')
      .bind(user.id)
      .all()
  )?.results || [];
  const materialOrders = (
    await db
      .prepare("SELECT pedido_id, allievo, resumen, stato FROM material_orders WHERE tenant_id = ? AND LOWER(stato) NOT IN ('entregado', 'cancelado') ORDER BY fecha DESC LIMIT 10")
      .bind(user.id)
      .all()
  )?.results || [];
  const trials = (
    await db
      .prepare("SELECT prova_id, nome_allievo, sede_scelta, turno_orario, stato FROM trials WHERE tenant_id = ? AND LOWER(stato) NOT IN ('convertida', 'cancelada', 'baja') ORDER BY created_at DESC LIMIT 10")
      .bind(user.id)
      .all()
  )?.results || [];
  const nextExam = await db
    .prepare("SELECT id, fecha, evento, sede FROM exams WHERE tenant_id = ? AND LOWER(estado) = 'abierto' ORDER BY created_at DESC LIMIT 1")
    .bind(user.id)
    .first();
  let nextExamCandidatesCount = 0;
  if (nextExam?.id) {
    const cntRow = await db
      .prepare('SELECT COUNT(*) AS cnt FROM exam_candidates WHERE tenant_id = ? AND exam_id = ?')
      .bind(user.id, nextExam.id)
      .first();
    nextExamCandidatesCount = Number(cntRow?.cnt || 0);
  }
  const visibleTariffs = await getVisibleTariffsForUser(db, user);

  const systemPrompt = buildSystemPrompt(user, {
    today: hoy.serverDate,
    cajaTotal: caja.totalDisponible,
    cuentas: caja.cuentas,
    alertasCount: caja.cuotasAlertas.vencidos.length + caja.cuotasAlertas.esteMes.length,
    students,
    groups,
    stockItems,
    materialOrders,
    trials,
    nextExam,
    nextExamCandidatesCount,
    visibleTariffs
  });

  const tierMode = resolveAiTierMode(env);
  let aiOut = null;
  let engine = 'fallback';
  let escalated = false;
  const usage = { promptTokens: 0, outputTokens: 0, thoughtTokens: 0 };

  if (env.GEMINI_API_KEY && tierMode !== 'workers_only') {
    const contents = buildGeminiContents(history, [{ text: message }]);
    const first = await callGeminiGenerateContent({
      apiKey: env.GEMINI_API_KEY,
      model: GEMINI_MODELS.LITE,
      systemPrompt,
      contents,
      thinkingLevel: 'MINIMAL',
      maxOutputTokens: 1200
    });
    addUsage(usage, first.usage);
    if (first.ok) {
      const parsed = parseAiJson(first.text, { strict: true });
      if (parsed) {
        aiOut = parsed;
        engine = `gemini:${GEMINI_MODELS.LITE}`;
      }
    }
    if (!aiOut && tierMode === 'hybrid') {
      escalated = true;
      const second = await callGeminiGenerateContent({
        apiKey: env.GEMINI_API_KEY,
        model: GEMINI_MODELS.FLASH,
        systemPrompt,
        contents,
        thinkingLevel: 'LOW',
        maxOutputTokens: 1400
      });
      addUsage(usage, second.usage);
      if (second.ok) {
        const parsed2 = parseAiJson(second.text, { strict: true });
        if (parsed2) {
          aiOut = parsed2;
          engine = `gemini:${GEMINI_MODELS.FLASH}`;
        }
      }
    }
  }

  if (!aiOut && env.AI) {
    const wOut = await callWorkersAi(env.AI, systemPrompt, message, history);
    if (wOut) {
      aiOut = wOut.parsed;
      engine = wOut.engine;
    }
  }

  const cur = user.currency || 'ARS';
  const sym = user.currency_symbol || '$';

  if (!aiOut) {
    const fallbackReply =
      user.formal_address === 'usted'
        ? `Disculpe, no pude conectar con el motor de IA en este instante. Su saldo actual es ${sym}${caja.totalDisponible} ${cur} y tiene ${caja.cuotasAlertas.vencidos.length} cuotas vencidas.`
        : `No pude conectar con el motor de IA en este instante. Tu caja actual es ${sym}${caja.totalDisponible} ${cur} y tenés ${caja.cuotasAlertas.vencidos.length} cuotas vencidas.`;
    console.log(JSON.stringify({
      event: 'ai_chat',
      engine,
      escalated,
      tierMode,
      historyTurns: history.length,
      promptTokens: usage.promptTokens,
      outputTokens: usage.outputTokens,
      thoughtTokens: usage.thoughtTokens,
      actionCount: 0
    }));
    return { ok: true, data: { reply: fallbackReply, actions: [] } };
  }

  if (aiOut && (!Array.isArray(aiOut.actions) || aiOut.actions.length === 0)) {
    const fallbackAct = fallbackExtractStudentAction(message, groups);
    if (fallbackAct) {
      aiOut.actions = [fallbackAct];
    }
  }

  console.log(JSON.stringify({
    event: 'ai_chat',
    engine,
    escalated,
    tierMode,
    historyTurns: history.length,
    promptTokens: usage.promptTokens,
    outputTokens: usage.outputTokens,
    thoughtTokens: usage.thoughtTokens,
    actionCount: Array.isArray(aiOut.actions) ? aiOut.actions.length : 0
  }));

  return { ok: true, data: aiOut };
}

function optionalField(val) {
  if (val === undefined || val === null) return undefined;
  if (typeof val === 'string' && val.trim() === '') return undefined;
  return val;
}

async function resolveGroupId(db, user, act) {
  const raw = String(act.groupId || act.turno || act.sede || '').trim();
  if (!raw) return { id: '', label: '', sede: '' };
  const groups = (
    await db
      .prepare('SELECT id, label, sede FROM groups_turnos WHERE tenant_id = ? AND active = 1')
      .bind(user.id)
      .all()
  )?.results || [];
  const low = raw.toLowerCase();
  const exactId = groups.find((g) => String(g.id || '').toLowerCase() === low);
  if (exactId) return exactId;
  const byLabel = await db
    .prepare('SELECT id, label, sede FROM groups_turnos WHERE tenant_id = ? AND active = 1 AND LOWER(label) LIKE ? LIMIT 1')
    .bind(user.id, `%${low}%`)
    .first();
  if (byLabel) return byLabel;
  const bySede = await db
    .prepare('SELECT id, label, sede FROM groups_turnos WHERE tenant_id = ? AND active = 1 AND LOWER(sede) LIKE ? LIMIT 1')
    .bind(user.id, `%${low}%`)
    .first();
  if (bySede) return bySede;
  return { id: raw, label: raw, sede: act.sede || '' };
}

export async function handleAiExecute(db, user, payload) {
  const actions = Array.isArray(payload?.actions) ? payload.actions : [];
  if (!actions.length) {
    return { ok: false, errorCode: 'VALIDATION_ERROR', error: 'No hay acciones para ejecutar.' };
  }

  const cur = user.currency || 'ARS';
  const sym = user.currency_symbol || '$';
  const logs = [];
  for (const act of actions) {
    if (!act || typeof act !== 'object') continue;

    if (act.tool === 'UPDATE_CAJA') {
      await recordCajaMovement(db, user, {
        tipo: act.isIncome === false ? 'GASTO' : 'INGRESO',
        account: act.account || 'Efectivo',
        amount: Math.abs(Number(act.amount || 0)),
        concept: act.concept || 'Movimiento IA'
      });
      logs.push(`Caja ${act.account || 'Efectivo'}: ${act.isIncome === false ? '-' : '+'}${sym}${act.amount} ${cur}`);
    } else if (act.tool === 'RECORD_STUDENT_FEE') {
      let sid = act.studentId;
      if (!sid && act.studentName) {
        const st = await db
          .prepare('SELECT id FROM students WHERE tenant_id = ? AND LOWER(cognome_nome) LIKE LOWER(?) LIMIT 1')
          .bind(user.id, `%${act.studentName}%`)
          .first();
        sid = st?.id;
      }
      if (sid) {
        await registerStudentFee(db, user, {
          studentId: sid,
          montoCustom: Number(act.amount || 0),
          metodo: act.metodo || 'Efectivo'
        });
        logs.push(`Cuota registrada (${act.studentName || sid})`);
      } else {
        logs.push(`⚠️ No se encontró el alumno "${act.studentName || ''}" — revisá el nombre o usá Caja.`);
      }
    } else if (act.tool === 'UPSERT_STUDENT') {
      const targetId = String(act.studentId || act.id || '').trim();
      let fullName = optionalField(act.cognomeNome || act.nombre);
      if (targetId) {
        const existing = await db
          .prepare('SELECT id, cognome_nome FROM students WHERE tenant_id = ? AND id = ?')
          .bind(user.id, targetId)
          .first();
        if (!existing) {
          logs.push(`⚠️ No se encontró el alumno con ID "${targetId}".`);
          continue;
        }
        if (!fullName) fullName = existing.cognome_nome;
      }
      const hasCuota = act.cuotaMonto !== undefined && act.cuotaMonto !== null && act.cuotaMonto !== '' && Number.isFinite(Number(act.cuotaMonto));
      const res = await upsertStudent(db, user, {
        id: targetId || undefined,
        cognomeNome: fullName,
        sede: optionalField(act.sede),
        turno: optionalField(act.turno),
        grado: optionalField(act.grado) !== undefined ? normalizeBeltItfu(act.grado) : undefined,
        cellulare: optionalField(act.cellulare),
        dni: optionalField(act.dni),
        dataDiNascita: optionalField(act.dataDiNascita),
        tutor: optionalField(act.tutor),
        tutorTelefono: optionalField(act.tutorTelefono),
        esMenor: act.esMenor !== undefined ? act.esMenor : (optionalField(act.tutor) !== undefined ? 'Sí' : undefined),
        cuotaMonto: hasCuota ? Number(act.cuotaMonto) : undefined,
        noteFamiglia: optionalField(act.noteFamiglia),
        email: optionalField(act.email),
        direccion: optionalField(act.direccion),
        aptoMedico: optionalField(act.aptoMedico),
        libretaEstado: optionalField(act.libretaEstado),
        mencionEspecial: act.mencionEspecial !== undefined ? act.mencionEspecial : undefined,
        dobleGraduacion: act.dobleGraduacion !== undefined ? act.dobleGraduacion : undefined
      });
      if (res.ok) {
        logs.push(`${targetId ? 'Alumno actualizado' : 'Alumno guardado'}: ${res.data?.cognomeNome || fullName || targetId}`);
      } else {
        logs.push(`⚠️ ${res.error || 'No se pudo guardar el alumno.'}`);
      }
    } else if (act.tool === 'ADD_EXAM_CANDIDATE') {
      await examAddCandidate(db, user, {
        studentId: act.studentId,
        alumno: act.alumno,
        gradoAspira: act.gradoAspira
      });
      logs.push(`Postulante agregado a examen: ${act.alumno || act.studentId}`);
    } else if (act.tool === 'RECORD_ATTENDANCE') {
      const grp = await resolveGroupId(db, user, act);
      const gid = grp.id;
      const students = gid
        ? (
            await db
              .prepare("SELECT id, cognome_nome FROM students WHERE tenant_id = ? AND turno LIKE ? AND LOWER(stato) NOT IN ('baja', 'inactivo', 'inattivo')")
              .bind(user.id, `%${gid}%`)
              .all()
          )?.results || []
        : [];
      if (!students.length) {
        logs.push(`⚠️ No se encontraron alumnos en el turno "${grp.label || gid || ''}".`);
        continue;
      }
      const absList = Array.isArray(act.absentNames) ? act.absentNames.map((n) => String(n).toLowerCase()) : [];
      const records = students.map((s) => ({
        id: s.id,
        name: s.cognome_nome,
        status: absList.some((a) => a && s.cognome_nome.toLowerCase().includes(a)) ? 'NO' : 'SÍ'
      }));
      const dateStr = /^\d{4}-\d{2}-\d{2}$/.test(String(act.date || '')) ? act.date : todayIsoFallback(user.timezone);
      const res = await saveAttendance(db, user, { dateStr, groupId: gid, records });
      if (res.ok) {
        logs.push(`Asistencia guardada (${records.length} alumnos · ${grp.label || gid})`);
      } else {
        logs.push(`⚠️ ${res.error || 'No se pudo guardar la asistencia.'}`);
      }
    } else if (act.tool === 'SUBMIT_FEEDBACK') {
      const res = await createFeedbackRequest(db, user, {
        category: act.category,
        title: act.title,
        detail: act.detail
      });
      if (res.ok) {
        logs.push(`Pedido enviado al Buzón (${res.data?.item?.id || 'OK'}): ${act.title}`);
      } else {
        logs.push(`⚠️ ${res.error || 'No se pudo enviar el pedido.'}`);
      }
    } else if (act.tool === 'ADD_TRIAL') {
      const res = await addTrial(db, user, {
        nomeAllievo: act.nomeAllievo || act.nombre,
        sedeScelta: act.sedeScelta || act.sede,
        turnoOrario: act.turnoOrario || act.turno,
        telefono: act.telefono,
        fasciaEta: act.fasciaEta,
        noteInterne: act.noteInterne
      });
      if (res.ok) {
        logs.push(`Clase de prueba registrada: ${res.data?.nomeAllievo || act.nomeAllievo}`);
      } else {
        logs.push(`⚠️ ${res.error || 'No se pudo registrar la prueba.'}`);
      }
    } else if (act.tool === 'UPSERT_STOCK_ITEM') {
      const articulo = String(act.articulo || '').trim();
      if (!articulo) {
        logs.push('⚠️ Falta el nombre del artículo de stock.');
        continue;
      }
      const exact = await db
        .prepare('SELECT * FROM stock_items WHERE tenant_id = ? AND archived = 0 AND LOWER(articulo) = LOWER(?) LIMIT 1')
        .bind(user.id, articulo)
        .first();
      const existing = exact || await db
        .prepare('SELECT * FROM stock_items WHERE tenant_id = ? AND archived = 0 AND LOWER(articulo) LIKE LOWER(?) LIMIT 1')
        .bind(user.id, `%${articulo}%`)
        .first();

      const hasDeltaDisp = act.deltaDisponible !== undefined && act.deltaDisponible !== null && act.deltaDisponible !== '' && Number.isFinite(Number(act.deltaDisponible));
      const hasDeltaCam = act.deltaEnCamino !== undefined && act.deltaEnCamino !== null && act.deltaEnCamino !== '' && Number.isFinite(Number(act.deltaEnCamino));
      const hasAbsDisp = act.disponible !== undefined && act.disponible !== null && act.disponible !== '' && Number.isFinite(Number(act.disponible));
      const hasAbsCam = (act.inArrivo ?? act.enCamino) !== undefined && (act.inArrivo ?? act.enCamino) !== null && (act.inArrivo ?? act.enCamino) !== '' && Number.isFinite(Number(act.inArrivo ?? act.enCamino));

      if (existing) {
        const nextDisp = hasDeltaDisp
          ? Math.max(0, Number(existing.disponible || 0) + Math.round(Number(act.deltaDisponible)))
          : hasAbsDisp
            ? Math.max(0, Math.round(Number(act.disponible)))
            : Number(existing.disponible || 0);
        const nextCam = hasDeltaCam
          ? Math.max(0, Number(existing.en_camino || 0) + Math.round(Number(act.deltaEnCamino)))
          : hasAbsCam
            ? Math.max(0, Math.round(Number(act.inArrivo ?? act.enCamino)))
            : Number(existing.en_camino || 0);
        const nextPrecio = act.precio !== undefined && act.precio !== '' && Number(act.precio) > 0 ? act.precio : undefined;
        const res = await stockUpdate(db, user, {
          row: existing.id,
          articulo: existing.articulo,
          categoria: optionalField(act.categoria),
          disponible: nextDisp,
          inArrivo: nextCam,
          precio: nextPrecio,
          asignadoNota: optionalField(act.asignadoNota)
        });
        if (res.ok) {
          logs.push(`Stock actualizado: ${existing.articulo} (disp: ${nextDisp}, en camino: ${nextCam})`);
        } else {
          logs.push(`⚠️ ${res.error || 'No se pudo actualizar el stock.'}`);
        }
      } else {
        const initDisp = hasAbsDisp
          ? Math.max(0, Math.round(Number(act.disponible)))
          : hasDeltaDisp
            ? Math.max(0, Math.round(Number(act.deltaDisponible)))
            : 0;
        const initCam = hasAbsCam
          ? Math.max(0, Math.round(Number(act.inArrivo ?? act.enCamino)))
          : hasDeltaCam
            ? Math.max(0, Math.round(Number(act.deltaEnCamino)))
            : 0;
        const res = await stockUpdate(db, user, {
          mode: 'CREATE',
          articulo,
          categoria: act.categoria || 'Accesorios',
          disponible: initDisp,
          inArrivo: initCam,
          precio: act.precio || 0,
          asignadoNota: act.asignadoNota || ''
        });
        if (res.ok) {
          logs.push(`Stock agregado: ${articulo} (disp: ${initDisp}, en camino: ${initCam})`);
        } else {
          logs.push(`⚠️ ${res.error || 'No se pudo crear el artículo de stock.'}`);
        }
      }
    } else if (act.tool === 'CREATE_MATERIAL_ORDER') {
      const res = await materialUpdateStatus(db, user, {
        mode: 'CREATE',
        allievo: act.allievo || act.alumno || 'Alumno',
        resumen: act.resumen || 'Indumentaria / Libreta',
        sede: act.sede || 'Sede Principal',
        telefono: act.telefono || '',
        detalle: act.detalle || '',
        quotaIndicativa: act.quotaIndicativa || 0,
        noteInterne: act.noteInterne || ''
      });
      if (res.ok) {
        logs.push(`Pedido de material creado: ${act.allievo || 'Alumno'} (${act.resumen || ''})`);
      } else {
        logs.push(`⚠️ ${res.error || 'No se pudo crear el pedido de material.'}`);
      }
    } else if (act.tool === 'CREATE_SUPERIOR_NOTICE') {
      if (user.role === 'master') {
        logs.push('⚠️ Esta cuenta es la autoridad principal y no envía avisos a un superior.');
        continue;
      }
      const res = await createSuperiorNotice(db, user, {
        category: act.category,
        priority: act.priority,
        title: act.title,
        message: act.message || act.detail
      });
      if (res.ok) {
        logs.push(`Aviso enviado al superior (${res.data?.item?.id || 'OK'}): ${act.title}`);
      } else {
        logs.push(`⚠️ ${res.error || 'No se pudo enviar el aviso.'}`);
      }
    }
  }

  return {
    ok: true,
    data: {
      message: logs.length ? logs.join(' · ') : 'Acciones procesadas.',
      logs
    }
  };
}
