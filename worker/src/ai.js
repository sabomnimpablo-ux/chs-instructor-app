import { checkRateLimit } from './auth.js';
import {
  createFeedbackRequest,
  examAddCandidate,
  getCajaData,
  getHoyData,
  recordCajaMovement,
  registerStudentFee,
  saveAttendance,
  upsertStudent
} from './handlers.js';
import { getVisibleTariffsForUser } from './tariffs.js';

function buildSystemPrompt(user, ctx) {
  const isUsted = user.formal_address === 'usted';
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
    .slice(0, 60)
    .map((s) => `${s.id}|${s.cognome_nome}|${s.sede}|${s.grado}|${s.cuota_estado}`)
    .join('\n');

  const groupsSummary = ctx.groups.map((g) => `${g.id}: ${g.label} (${g.sede})`).join(', ');

  return `Eres el Asistente IA privado de ${user.display_name} (${user.dan_rank}° Dan) en la escuela Taekwon-Do ITFU · CHUL HAK SAN.
IDIOMA OBLIGATORIO: Responde SIEMPRE en ESPAÑOL (nunca en inglés).
${toneRule}
Vocabulario ITFU obligatorio: usa Dojang (nunca tatami), Dobok, Tul, Chagi. NUNCA uses "Oss".
Moneda local: ${isEur ? 'Euros (EUR €)' : 'Pesos Argentinos (ARS $)'}.
REGLA ESTRICTA DE PRIVACIDAD Y GRADUACIÓN:
- Solo podés responder sobre los datos propios de ${user.display_name}.
- Solo conocés aranceles y participaciones hasta su grado (${user.dan_rank}° Dan). Si consulta cuánto cobra un grado superior (por ejemplo ${user.dan_rank + 1}° Dan o más), respondé amablemente que esa información no corresponde a su graduación y solo está disponible para el nivel superior.

CONTEXTO EN VIVO (${ctx.today}):
- Sedes y Turnos: ${groupsSummary || 'Sin turnos configurados'}
- Caja ${cur} disponible: ${sym}${ctx.cajaTotal} (${Object.entries(ctx.cuentas).filter(([k]) => k !== 'updatedAt').map(([k, v]) => `${k}: ${sym}${v}`).join(', ')})
- Cuotas pendientes/vencidas: ${ctx.alertasCount}
- ${isEur ? 'Aranceles de referencia Red Argentina en ARS (solo aplica si gestiona instructores en Argentina):' : `Aranceles visibles para su grado (${user.dan_rank}° Dan):`}
${tariffsSummary || '- Sin aranceles cargados'}
- Alumnos propios (ID|Nombre|Sede|Grado|Cuota):
${studentsSummary || 'Sin alumnos cargados'}

RESPONDÉ EXCLUSIVAMENTE EN JSON VÁLIDO (sin markdown) con este formato exacto:
{
  "reply": "Tu respuesta breve y clara",
  "actions": []
}

Tools válidas en "actions" (solo si el usuario pide registrar/modificar algo concreto):
1. {"tool":"UPDATE_CAJA","account":"${accountToolHint}","isIncome":true,"amount":${sampleAmount},"concept":"..."}
2. {"tool":"RECORD_STUDENT_FEE","studentId":"MOD-001","studentName":"...","amount":${sampleAmount},"metodo":"${accountToolHint}"}
3. {"tool":"RECORD_ATTENDANCE","groupId":"...","date":"${ctx.today}","presentAll":true,"absentNames":[]}
4. {"tool":"UPSERT_STUDENT","cognomeNome":"Apellido Nombre","sede":"...","grado":"10° Kup (Blanco)","cellulare":"..."}
5. {"tool":"ADD_EXAM_CANDIDATE","studentId":"...","alumno":"...","gradoAspira":"..."}
6. {"tool":"SUBMIT_FEEDBACK","category":"Catalogo|Formulario|Mejora|Soporte|Otro","title":"Resumen breve","detail":"Detalle concreto de lo que necesita el instructor"}
REGLA PARA PEDIDOS DE AJUSTE / SUGERENCIAS DE LA APP:
- Si el instructor pide personalizar algo de su cuenta (protecciones o precios del catálogo, campos de formularios de inscripción, textos legales RGPD, nuevas funciones o reportar un error) o pide enviar una sugerencia:
  1) Si falta información clave (por ejemplo nombres de protecciones y precios, qué dato falta en su formulario o qué problema vio), hágale 2 o 3 preguntas breves y concretas (respetando SIEMPRE el trato configurado) y deje "actions": [].
  2) Cuando el pedido ya esté claro o el instructor confirme los detalles, proponga la acción SUBMIT_FEEDBACK con todos los datos resumidos en "detail".
Si es solo pregunta o consulta, devolvé "actions": [].`;
}

function parseAiJson(rawText) {
  const cleaned = String(rawText || '')
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```$/i, '')
    .trim();
  try {
    const obj = JSON.parse(cleaned);
    let replyText = '';
    if (typeof obj.reply === 'string') replyText = obj.reply;
    else if (obj.reply && typeof obj.reply === 'object') {
      replyText = obj.reply.mensaje || obj.reply.texto || obj.reply.reply || JSON.stringify(obj.reply);
    } else if (typeof obj.mensaje === 'string') replyText = obj.mensaje;
    else replyText = cleaned;
    return {
      reply: replyText,
      actions: Array.isArray(obj.actions) ? obj.actions : []
    };
  } catch (_) {
    const match = cleaned.match(/\{[\s\S]*\}/);
    if (match) {
      try {
        const obj = JSON.parse(match[0]);
        return {
          reply: String(obj.reply || cleaned),
          actions: Array.isArray(obj.actions) ? obj.actions : []
        };
      } catch (__) {}
    }
    return { reply: cleaned || 'Consulta procesada.', actions: [] };
  }
}

async function callGeminiIfConfigured(apiKey, systemPrompt, userMessage) {
  const models = ['gemini-2.5-flash-lite', 'gemini-2.5-flash'];
  for (const model of models) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: 'user', parts: [{ text: userMessage }] }],
          generationConfig: { temperature: 0.1, responseMimeType: 'application/json' }
        })
      });
      if (res.ok) {
        const data = await res.json();
        const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
        if (text.trim()) return parseAiJson(text);
      }
    } catch (_) {}
  }
  return null;
}

async function callWorkersAi(aiBinding, systemPrompt, userMessage) {
  const models = ['@cf/meta/llama-3.3-70b-instruct-fp8-fast', '@cf/meta/llama-3.1-8b-instruct'];
  for (const model of models) {
    try {
      const res = await aiBinding.run(model, {
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userMessage }
        ],
        temperature: 0.1,
        max_tokens: 700,
        response_format: { type: 'json_object' }
      });
      const raw = res?.response !== undefined
        ? (typeof res.response === 'string' ? res.response : JSON.stringify(res.response))
        : (res?.choices?.[0]?.message?.content || (typeof res === 'string' ? res : JSON.stringify(res)));
      if (raw) {
        const parsed = parseAiJson(raw);
        if (parsed && typeof parsed.reply === 'string' && parsed.reply.trim()) return parsed;
      }
    } catch (_) {}
  }
  return null;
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

  const hoy = (await getHoyData(db, user)).data;
  const caja = (await getCajaData(db, user)).data;
  const students = (
    await db
      .prepare('SELECT id, cognome_nome, sede, grado, cuota_estado FROM students WHERE tenant_id = ? AND LOWER(stato) NOT IN ("baja", "inactivo") ORDER BY cognome_nome ASC LIMIT 80')
      .bind(user.id)
      .all()
  )?.results || [];
  const groups = (
    await db
      .prepare('SELECT id, label, sede FROM groups_turnos WHERE tenant_id = ? AND active = 1')
      .bind(user.id)
      .all()
  )?.results || [];
  const visibleTariffs = await getVisibleTariffsForUser(db, user);

  const systemPrompt = buildSystemPrompt(user, {
    today: hoy.serverDate,
    cajaTotal: caja.totalDisponible,
    cuentas: caja.cuentas,
    alertasCount: caja.cuotasAlertas.vencidos.length + caja.cuotasAlertas.esteMes.length,
    students,
    groups,
    visibleTariffs
  });

  let aiOut = null;
  if (env.GEMINI_API_KEY) {
    aiOut = await callGeminiIfConfigured(env.GEMINI_API_KEY, systemPrompt, message);
  }
  if (!aiOut && env.AI) {
    aiOut = await callWorkersAi(env.AI, systemPrompt, message);
  }

  const cur = user.currency || 'ARS';
  const sym = user.currency_symbol || '$';

  if (!aiOut) {
    const fallbackReply =
      user.formal_address === 'usted'
        ? `Disculpe, no pude conectar con el motor de IA en este instante. Su saldo actual es ${sym}${caja.totalDisponible} ${cur} y tiene ${caja.cuotasAlertas.vencidos.length} cuotas vencidas.`
        : `No pude conectar con el motor de IA en este instante. Tu caja actual es ${sym}${caja.totalDisponible} ${cur} y tenés ${caja.cuotasAlertas.vencidos.length} cuotas vencidas.`;
    return { ok: true, data: { reply: fallbackReply, actions: [] } };
  }

  return { ok: true, data: aiOut };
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
      }
    } else if (act.tool === 'UPSERT_STUDENT') {
      const res = await upsertStudent(db, user, {
        cognomeNome: act.cognomeNome,
        sede: act.sede,
        grado: act.grado,
        cellulare: act.cellulare
      });
      logs.push(`Alumno guardado: ${res.data?.cognomeNome || act.cognomeNome}`);
    } else if (act.tool === 'ADD_EXAM_CANDIDATE') {
      await examAddCandidate(db, user, {
        studentId: act.studentId,
        alumno: act.alumno,
        gradoAspira: act.gradoAspira
      });
      logs.push(`Postulante agregado a examen: ${act.alumno || act.studentId}`);
    } else if (act.tool === 'RECORD_ATTENDANCE') {
      const gid = act.groupId;
      const students = (
        await db
          .prepare('SELECT id, cognome_nome FROM students WHERE tenant_id = ? AND turno LIKE ? AND LOWER(stato) NOT IN ("baja", "inactivo")')
          .bind(user.id, `%${gid}%`)
          .all()
      )?.results || [];
      const absList = Array.isArray(act.absentNames) ? act.absentNames.map((n) => String(n).toLowerCase()) : [];
      const records = students.map((s) => ({
        id: s.id,
        name: s.cognome_nome,
        status: absList.some((a) => s.cognome_nome.toLowerCase().includes(a)) ? 'NO' : 'SÍ'
      }));
      await saveAttendance(db, user, { dateStr: act.date, groupId: gid, records });
      logs.push(`Asistencia guardada (${records.length} alumnos)`);
    } else if (act.tool === 'SUBMIT_FEEDBACK') {
      const res = await createFeedbackRequest(db, user, {
        category: act.category,
        title: act.title,
        detail: act.detail
      });
      if (res.ok) {
        logs.push(`Pedido enviado al Buzón (${res.data?.item?.id || 'OK'}): ${act.title}`);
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
