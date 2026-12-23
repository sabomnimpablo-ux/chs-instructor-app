import { sha256Hex, timingSafeEqualHex } from './auth.js';
import { getDescendantIds, getMendozaNetworkData } from './handlers.js';
import { refreshTenantRollup } from './rollup.js';

const ALLOWED_REGION_KEYS = new Set(['ITA_AREZZO', 'ARG_MENDOZA', 'ESP_BCN']);

function cleanStr(v) {
  let s = String(v ?? '').trim();
  if (/^[=+\-@]/.test(s)) s = "'" + s;
  return s;
}

export async function verifyBridgeSecret(env, incomingSecret) {
  const expected = String(env?.BRIDGE_SYNC_SECRET || '').trim();
  if (!expected) {
    return {
      ok: false,
      errorCode: 'BRIDGE_NOT_CONFIGURED',
      error: 'Falta configurar BRIDGE_SYNC_SECRET en Workers.'
    };
  }
  const incoming = String(incomingSecret || '').trim();
  if (!incoming) {
    return { ok: false, errorCode: 'BRIDGE_UNAUTHORIZED', error: 'Falta secreto de puente.' };
  }
  const [hIn, hExp] = await Promise.all([sha256Hex(incoming), sha256Hex(expected)]);
  if (!timingSafeEqualHex(hIn, hExp)) {
    return { ok: false, errorCode: 'BRIDGE_UNAUTHORIZED', error: 'Secreto de puente inválido.' };
  }
  return { ok: true };
}

export async function handleBridgePushSnapshot(db, payload) {
  const regionKey = String(payload?.regionKey || '').trim().toUpperCase();
  if (!ALLOWED_REGION_KEYS.has(regionKey)) {
    return {
      ok: false,
      errorCode: 'VALIDATION_ERROR',
      error: `regionKey inválido (${regionKey || 'vacío'}). Permitidos: ITA_AREZZO, ARG_MENDOZA, ESP_BCN.`
    };
  }

  const responsable = cleanStr(payload?.responsable || 'Director Regional');
  const pais = cleanStr(payload?.pais || regionKey);
  const sedes = Math.max(0, Math.round(Number(payload?.sedes || 0)));
  const activos = Math.max(0, Math.round(Number(payload?.activos || 0)));
  const kids = Math.max(0, Math.round(Number(payload?.kids || 0)));
  const adultos = Math.max(0, Math.round(Number(payload?.adultos || 0)));
  const instructores = Math.max(0, Math.round(Number(payload?.instructores || 1)));
  const saldoArs = Math.round(Number(payload?.saldoArs || 0));
  const saldoEur = Number(Number(payload?.saldoEur || 0).toFixed(2));
  const notas = cleanStr(payload?.notas || 'Sincronizado vía puente Apps Script (sin PII).');
  const updatedAt = cleanStr(payload?.updatedAt || new Date().toISOString().slice(0, 16).replace('T', ' '));

  await db
    .prepare(
      `INSERT INTO international_snapshots (
        region_key, responsable, pais, sedes, activos, kids, adultos, instructores, saldo_ars, saldo_eur, notas, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(region_key) DO UPDATE SET
        responsable = excluded.responsable,
        pais = excluded.pais,
        sedes = excluded.sedes,
        activos = excluded.activos,
        kids = excluded.kids,
        adultos = excluded.adultos,
        instructores = excluded.instructores,
        saldo_ars = excluded.saldo_ars,
        saldo_eur = excluded.saldo_eur,
        notas = excluded.notas,
        updated_at = excluded.updated_at`
    )
    .bind(regionKey, responsable, pais, sedes, activos, kids, adultos, instructores, saldoArs, saldoEur, notas, updatedAt)
    .run();

  return {
    ok: true,
    data: {
      regionKey,
      activos,
      sedes,
      updatedAt
    }
  };
}

export async function handleBridgePullLineMendoza(db, payload) {
  const superiorId = String(payload?.superiorId || 'pablo').trim().toLowerCase();
  const supUser = await db.prepare('SELECT * FROM users WHERE id = ?').bind(superiorId).first();
  if (!supUser) {
    return { ok: false, errorCode: 'NOT_FOUND', error: `Superior no encontrado (${superiorId}).` };
  }
  const res = await getMendozaNetworkData(db, supUser);
  if (!res.ok) return res;

  return {
    ok: true,
    data: {
      superiorId,
      liveInstructors: res.data.liveInstructors,
      totalArgAlumnos: res.data.totalArgAlumnos,
      totalArgSedes: res.data.totalArgSedes,
      mendozaLiq: res.data.mendozaLiq,
      updatedAt: res.data.updatedAt
    }
  };
}

export async function handleBridgePushLiqEvents(db, payload) {
  const events = Array.isArray(payload?.events) ? payload.events.slice(0, 100) : [];
  if (!events.length) {
    return { ok: false, errorCode: 'VALIDATION_ERROR', error: 'events[] vacío.' };
  }

  let upserted = 0;
  const nowIso = new Date().toISOString().slice(0, 16).replace('T', ' ');
  for (const ev of events) {
    const id = cleanStr(ev?.id);
    if (!id) continue;
    await db
      .prepare(
        `INSERT INTO network_events (
          id, tenant_id, superior_id, fecha, tipo, evento, instructor_name, grado_dan,
          cantidad, libres, comisionables, detalle, instructor_commission_ars, superior_commission_ars, estado, updated_at
        ) VALUES (?, 'gas_mendoza_sync', 'pablo', ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          fecha = excluded.fecha,
          tipo = excluded.tipo,
          evento = excluded.evento,
          instructor_name = excluded.instructor_name,
          grado_dan = excluded.grado_dan,
          cantidad = excluded.cantidad,
          libres = excluded.libres,
          comisionables = excluded.comisionables,
          detalle = excluded.detalle,
          superior_commission_ars = excluded.superior_commission_ars,
          estado = excluded.estado,
          updated_at = excluded.updated_at`
      )
      .bind(
        id,
        cleanStr(ev.fecha || nowIso.slice(0, 10)),
        cleanStr(ev.tipo || 'Examen Gup'),
        cleanStr(ev.evento || 'Evento Red'),
        cleanStr(ev.instructor || 'Instructor'),
        Math.max(1, Math.round(Number(ev.gradoDan || 1))),
        Math.max(0, Math.round(Number(ev.cantidad || 0))),
        Math.max(0, Math.round(Number(ev.libres || 0))),
        Math.max(0, Math.round(Number(ev.comisionables || 0))),
        cleanStr(ev.detalle || ''),
        Math.round(Number(ev.comision || 0)),
        cleanStr(ev.estado || 'Pendiente'),
        nowIso
      )
      .run();
    upserted++;
  }

  return { ok: true, data: { upserted } };
}

export async function handleBridgeDeleteTestEvent(db, payload) {
  const id = String(payload?.id || '').trim();
  if (!id.startsWith('TEST_BRIDGE_')) {
    return { ok: false, errorCode: 'VALIDATION_ERROR', error: 'Solo se permiten borrar eventos TEST_BRIDGE_*.' };
  }
  await db.prepare('DELETE FROM network_events WHERE id = ?').bind(id).run();
  return { ok: true, data: { deleted: id } };
}

const BACKUP_EXCLUDED_TABLES = new Set(['sessions', 'idempotency_keys', 'd1_migrations', 'stripe_events']);
const BACKUP_REDACTED_COLUMNS = {
  users: new Set(['pin_salt', 'pin_hash'])
};

function redactBackupRows(tableName, rows) {
  const cols = BACKUP_REDACTED_COLUMNS[tableName];
  if (!cols || !Array.isArray(rows)) return rows;
  return rows.map((row) => {
    const clean = {};
    for (const [k, v] of Object.entries(row || {})) {
      if (!cols.has(k)) clean[k] = v;
    }
    return clean;
  });
}

async function encryptBackupPayload(payloadObj, rawKey) {
  const keyDigest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(rawKey));
  const cryptoKey = await crypto.subtle.importKey('raw', keyDigest, { name: 'AES-GCM' }, false, ['encrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plainBytes = new TextEncoder().encode(JSON.stringify(payloadObj));
  const cipherBuf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, cryptoKey, plainBytes);
  return {
    alg: 'AES-256-GCM',
    iv: uint8ArrayToBase64(iv),
    ciphertext: uint8ArrayToBase64(new Uint8Array(cipherBuf))
  };
}

/**
 * Exporta todas las tablas de negocio de D1 para respaldo semanal, excluyendo sesiones,
 * idempotencia y hashes/salts de PIN; cifra con AES-256-GCM cuando BACKUP_ENCRYPTION_KEY está activa.
 */
export async function handleBridgeExportBackup(db, env = null) {
  let schemaVersion = 'unknown';
  try {
    const migRow = await db.prepare('SELECT name FROM d1_migrations ORDER BY id DESC LIMIT 1').first();
    if (migRow?.name) {
      schemaVersion = String(migRow.name);
    }
  } catch (_) {
    schemaVersion = 'unknown';
  }

  const tablesMeta = await db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY name ASC"
    )
    .all();

  const tableCounts = {};
  const tables = {};

  for (const row of tablesMeta?.results || []) {
    const name = String(row?.name || '').trim();
    if (!name || BACKUP_EXCLUDED_TABLES.has(name) || !/^[A-Za-z0-9_]+$/.test(name)) {
      continue;
    }
    const res = await db.prepare(`SELECT * FROM "${name}"`).all();
    const rows = Array.isArray(res?.results) ? res.results : [];
    const cleanRows = redactBackupRows(name, rows);
    tableCounts[name] = cleanRows.length;
    tables[name] = cleanRows;
  }

  const exportedAt = new Date().toISOString();
  const backupData = {
    exportedAt,
    schemaVersion,
    tableCounts,
    tables
  };

  const encryptionKey = String(env?.BACKUP_ENCRYPTION_KEY || '').trim();
  if (encryptionKey.length >= 16) {
    const sealed = await encryptBackupPayload(backupData, encryptionKey);
    return {
      ok: true,
      data: {
        exportedAt,
        schemaVersion,
        tableCounts,
        encrypted: true,
        alg: sealed.alg,
        iv: sealed.iv,
        ciphertext: sealed.ciphertext
      }
    };
  }

  return {
    ok: true,
    data: backupData
  };
}

const ALLOWED_TTS_SPEAKERS = new Set([
  'selena',
  'celeste',
  'estrella',
  'aquila',
  'javier',
  'nestor',
  'carina',
  'diana',
  'alvaro',
  'sirio'
]);
const DEFAULT_TTS_SPEAKER = 'selena';
const MAX_TTS_CHARS = 500;

function uint8ArrayToBase64(bytes) {
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

async function aiOutputToUint8Array(raw) {
  if (!raw) return new Uint8Array(0);
  if (raw instanceof Uint8Array) return raw;
  if (raw instanceof ArrayBuffer) return new Uint8Array(raw);
  if (ArrayBuffer.isView(raw)) {
    return new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
  }
  if (typeof raw.arrayBuffer === 'function') {
    return new Uint8Array(await raw.arrayBuffer());
  }
  if (typeof raw.getReader === 'function') {
    const reader = raw.getReader();
    const chunks = [];
    let total = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = value instanceof Uint8Array ? value : new Uint8Array(value);
      chunks.push(chunk);
      total += chunk.byteLength;
    }
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const c of chunks) {
      merged.set(c, offset);
      offset += c.byteLength;
    }
    return merged;
  }
  throw new Error('Formato de stream de audio no soportado.');
}

/**
 * Sintetiza texto corto a audio OGG/Opus (fallback MP3) usando Workers AI Aura-2 ES.
 * Loguea exclusivamente metricas agregadas (0 PII: nunca loguear el contenido de text).
 */
export async function handleBridgeTtsSpeak(env, payload) {
  if (!env?.AI || typeof env.AI.run !== 'function') {
    return {
      ok: false,
      errorCode: 'AI_BINDING_MISSING',
      error: 'Falta binding AI en Workers.'
    };
  }

  const text = String(payload?.text || '').trim().slice(0, MAX_TTS_CHARS);
  if (!text) {
    return {
      ok: false,
      errorCode: 'VALIDATION_ERROR',
      error: 'Falta texto para sintetizar.'
    };
  }

  const rawSpeaker = String(payload?.speaker || '').trim().toLowerCase();
  const speaker = ALLOWED_TTS_SPEAKERS.has(rawSpeaker) ? rawSpeaker : DEFAULT_TTS_SPEAKER;

  const attempts = [
    {
      encoding: 'opus',
      container: 'ogg',
      mimeType: 'audio/ogg',
      filename: 'segretaria.ogg'
    },
    {
      encoding: 'mp3',
      container: null,
      mimeType: 'audio/mpeg',
      filename: 'segretaria.mp3'
    }
  ];

  let lastErr = '';
  for (const cfg of attempts) {
    try {
      const input = { text, speaker, encoding: cfg.encoding };
      if (cfg.container) input.container = cfg.container;
      const rawAudio = await env.AI.run('@cf/deepgram/aura-2-es', input);
      const audioBytes = await aiOutputToUint8Array(rawAudio);
      if (audioBytes.byteLength > 0) {
        const audioBase64 = uint8ArrayToBase64(audioBytes);
        console.log(
          JSON.stringify({
            event: 'bridge_tts_speak',
            chars: text.length,
            speaker,
            encoding: cfg.encoding,
            bytes: audioBytes.byteLength
          })
        );
        return {
          ok: true,
          data: {
            audioBase64,
            mimeType: cfg.mimeType,
            filename: cfg.filename,
            chars: text.length,
            speaker,
            encoding: cfg.encoding,
            bytes: audioBytes.byteLength
          }
        };
      }
      lastErr = `Audio vacio (${cfg.encoding})`;
    } catch (err) {
      lastErr = err?.message ? String(err.message) : String(err);
    }
  }

  console.log(
    JSON.stringify({
      event: 'bridge_tts_speak_error',
      chars: text.length,
      speaker,
      error: lastErr.slice(0, 140)
    })
  );
  return {
    ok: false,
    errorCode: 'TTS_GENERATION_FAILED',
    error: lastErr || 'No se pudo generar audio con Workers AI.'
  };
}

function safeJsonArray(raw) {
  try {
    const parsed = JSON.parse(String(raw || '[]'));
    return Array.isArray(parsed) ? parsed : [];
  } catch (_) {
    return [];
  }
}

function isInactiveStudentStatus(stato) {
  const s = String(stato || 'Activo').trim().toLowerCase();
  return s === 'baja' || s === 'inactivo' || s === 'inattivo';
}

function isClosedEventStatus(estado) {
  return /cerr|finaliz|cancel|chius/i.test(String(estado || ''));
}

function isPaidFlag(val) {
  const s = String(val || '').trim().toUpperCase();
  return s === 'SI' || s === 'SÍ' || s === 'YES' || s === 'PAGADO' || s === '1' || s === 'TRUE';
}

/**
 * Consolida los 4 flujos del Hub Operativo D1 en modo estrictamente agregado (0 PII y 0 caja privada).
 */
export async function handleBridgePullHubSummary(db, payload) {
  const superiorId = String(payload?.superiorId || 'pablo').trim().toLowerCase();
  const includeNoticesLimit = Math.min(50, Math.max(1, Math.round(Number(payload?.includeNoticesLimit ?? 20) || 20)));

  const supUser = await db
    .prepare('SELECT id, display_name, role, dan_rank, formal_address, status FROM users WHERE id = ?')
    .bind(superiorId)
    .first();

  if (!supUser) {
    return {
      ok: false,
      errorCode: 'NOT_FOUND',
      error: `Superior no encontrado (${superiorId}).`
    };
  }
  if (supUser.role !== 'master' && supUser.role !== 'director_line') {
    return {
      ok: false,
      errorCode: 'FORBIDDEN',
      error: 'BRIDGE_PULL_HUB_SUMMARY requiere un usuario master o director_line.'
    };
  }

  const isMaster = supUser.role === 'master';
  const descIds = isMaster ? [] : await getDescendantIds(db, supUser.id);

  let subUsers = [];
  if (isMaster) {
    subUsers = (
      await db
        .prepare("SELECT * FROM users WHERE status = 'Activo' AND id != ? ORDER BY dan_rank DESC, display_name ASC")
        .bind(supUser.id)
        .all()
    )?.results || [];
  } else if (descIds.length) {
    const placeholders = descIds.map(() => '?').join(',');
    subUsers = (
      await db
        .prepare(`SELECT * FROM users WHERE id IN (${placeholders}) AND status = 'Activo' ORDER BY dan_rank DESC, display_name ASC`)
        .bind(...descIds)
        .all()
    )?.results || [];
  }

  const tenantIds = subUsers.map((u) => u.id);
  const nameByTenant = new Map(subUsers.map((u) => [u.id, u.display_name || u.id]));
  nameByTenant.set(supUser.id, supUser.display_name || supUser.id);

  // Refrescar rollup faltante sin filtrar PII
  for (const su of subUsers) {
    const hasRollup = await db.prepare('SELECT tenant_id FROM network_rollups WHERE tenant_id = ?').bind(su.id).first();
    if (!hasRollup) {
      await refreshTenantRollup(db, su);
    }
  }

  const monthPrefix = new Date().toISOString().slice(0, 7);

  // ── Flujo 1: Censo y asistencia por sede/turno (0 PII) ──
  let rollups = [];
  let groups = [];
  let studentScopes = [];
  let attMonthRows = [];

  if (tenantIds.length) {
    const ph = tenantIds.map(() => '?').join(',');
    rollups = (
      await db
        .prepare(`SELECT * FROM network_rollups WHERE tenant_id IN (${ph}) ORDER BY dan_rank DESC, display_name ASC`)
        .bind(...tenantIds)
        .all()
    )?.results || [];

    groups = (
      await db
        .prepare(`SELECT tenant_id, id, label, sede FROM groups_turnos WHERE tenant_id IN (${ph}) AND active = 1 ORDER BY sede ASC, label ASC`)
        .bind(...tenantIds)
        .all()
    )?.results || [];

    // Solo columnas de agrupación (cero nombres, teléfonos, DNI, emails)
    studentScopes = (
      await db
        .prepare(`SELECT tenant_id, sede, turno, stato FROM students WHERE tenant_id IN (${ph})`)
        .bind(...tenantIds)
        .all()
    )?.results || [];

    // Solo conteos de asistencia del mes por turno (cero student_id / student_name)
    attMonthRows = (
      await db
        .prepare(`SELECT tenant_id, group_id, status FROM attendance WHERE tenant_id IN (${ph}) AND date_str LIKE ? AND status IN ('SÍ', 'NO')`)
        .bind(...tenantIds, `${monthPrefix}%`)
        .all()
    )?.results || [];
  }

  const groupsByTenant = new Map();
  for (const g of groups) {
    if (!groupsByTenant.has(g.tenant_id)) groupsByTenant.set(g.tenant_id, []);
    groupsByTenant.get(g.tenant_id).push(g);
  }

  const activosByTenantGroup = new Map();
  for (const s of studentScopes) {
    if (isInactiveStudentStatus(s.stato)) continue;
    const tokens = String(s.turno || '')
      .split('+')
      .map((t) => t.trim())
      .filter(Boolean);
    for (const tk of tokens) {
      const k = `${s.tenant_id}::${tk}`;
      activosByTenantGroup.set(k, (activosByTenantGroup.get(k) || 0) + 1);
    }
  }

  let globalSi = 0;
  let globalAttTotal = 0;
  const attStatsByTenantGroup = new Map();
  for (const a of attMonthRows) {
    globalAttTotal++;
    const isSi = a.status === 'SÍ';
    if (isSi) globalSi++;
    const k = `${a.tenant_id}::${a.group_id}`;
    const cur = attStatsByTenantGroup.get(k) || { si: 0, total: 0 };
    cur.total++;
    if (isSi) cur.si++;
    attStatsByTenantGroup.set(k, cur);
  }

  let totalSedes = 0;
  let totalTurnos = 0;
  let totalActivos = 0;
  let totalKids = 0;
  let totalAdultos = 0;

  const byInstructor = rollups.map((r) => {
    totalSedes += Number(r.sedes_count || 0);
    totalTurnos += Number(r.turnos_count || 0);
    totalActivos += Number(r.active_students || 0);
    totalKids += Number(r.kids_count || 0);
    totalAdultos += Number(r.adults_count || 0);

    const tGroups = groupsByTenant.get(r.tenant_id) || [];
    const bySedeTurno = tGroups.map((g) => {
      const k = `${r.tenant_id}::${g.id}`;
      const st = attStatsByTenantGroup.get(k);
      return {
        sede: g.sede || 'Sede Principal',
        turno: g.label || g.id,
        activos: activosByTenantGroup.get(k) || 0,
        attendanceMonthPct: st && st.total > 0 ? Math.round((st.si / st.total) * 100) : 0
      };
    });

    return {
      userId: r.tenant_id,
      displayName: r.display_name,
      danRank: Number(r.dan_rank || 1),
      localidad: r.localidad || '',
      sedesCount: Number(r.sedes_count || 0),
      turnosCount: Number(r.turnos_count || 0),
      activosCount: Number(r.active_students || 0),
      attendanceMonthPct: Number(r.attendance_month_pct || 0),
      lowAttendanceAlerts: Number(r.low_attendance_alerts || 0),
      trialsMonthCount: Number(r.trials_month_count || 0),
      bySedeTurno,
      updatedAt: r.updated_at || ''
    };
  });

  const nonzeroInstPcts = byInstructor.map((i) => i.attendanceMonthPct).filter((p) => p > 0);
  const avgAttendancePct =
    globalAttTotal > 0
      ? Math.round((globalSi / globalAttTotal) * 100)
      : nonzeroInstPcts.length
        ? Math.round(nonzeroInstPcts.reduce((a, b) => a + b, 0) / nonzeroInstPcts.length)
        : 0;

  // ── Flujo 2: Exámenes, Torneos y Liquidaciones (solo conteos agregados, 0 PII) ──
  let exams = [];
  let tournaments = [];
  if (tenantIds.length) {
    const ph = tenantIds.map(() => '?').join(',');
    const examRows = (
      await db
        .prepare(
          `SELECT e.id, e.tenant_id, e.fecha, e.tipo, e.evento, e.sede, e.estado,
                  COUNT(ec.student_id) AS postulantes_cnt,
                  SUM(CASE WHEN UPPER(COALESCE(ec.pagado, '')) IN ('SI','SÍ','YES','PAGADO','1','TRUE') THEN 1 ELSE 0 END) AS pagados_cnt,
                  SUM(CASE WHEN LOWER(COALESCE(ec.aprobado, '')) LIKE 'aprob%' THEN 1 ELSE 0 END) AS aprobados_cnt
           FROM exams e
           LEFT JOIN exam_candidates ec ON ec.tenant_id = e.tenant_id AND ec.exam_id = e.id
           WHERE e.tenant_id IN (${ph})
           GROUP BY e.tenant_id, e.id
           ORDER BY e.fecha DESC, e.created_at DESC
           LIMIT 50`
        )
        .bind(...tenantIds)
        .all()
    )?.results || [];

    exams = examRows.map((e) => ({
      examId: e.id,
      instructorId: e.tenant_id,
      instructorName: nameByTenant.get(e.tenant_id) || e.tenant_id,
      fecha: e.fecha || '',
      tipo: e.tipo || 'Examen Gup',
      evento: e.evento || '',
      sede: e.sede || '',
      estado: e.estado || 'Abierto',
      postulantesCount: Number(e.postulantes_cnt || 0),
      pagadosCount: Number(e.pagados_cnt || 0),
      aprobadosCount: Number(e.aprobados_cnt || 0)
    }));

    const tourRows = (
      await db
        .prepare(
          `SELECT t.id, t.tenant_id, t.fecha, t.nombre, t.sede, t.estado,
                  COUNT(te.id) AS inscriptos_cnt,
                  SUM(CASE WHEN UPPER(COALESCE(te.pagado, '')) IN ('SI','SÍ','YES','PAGADO','1','TRUE') THEN 1 ELSE 0 END) AS pagados_cnt
           FROM tournaments t
           LEFT JOIN tournament_entries te ON te.tenant_id = t.tenant_id AND te.tournament_id = t.id
           WHERE t.tenant_id IN (${ph})
           GROUP BY t.tenant_id, t.id
           ORDER BY t.fecha DESC, t.created_at DESC
           LIMIT 50`
        )
        .bind(...tenantIds)
        .all()
    )?.results || [];

    tournaments = tourRows.map((t) => ({
      tournamentId: t.id,
      instructorId: t.tenant_id,
      instructorName: nameByTenant.get(t.tenant_id) || t.tenant_id,
      fecha: t.fecha || '',
      nombre: t.nombre || '',
      sede: t.sede || '',
      estado: t.estado || 'Abierto',
      inscriptosCount: Number(t.inscriptos_cnt || 0),
      pagadosCount: Number(t.pagados_cnt || 0)
    }));
  }

  let netEventRows = [];
  if (isMaster) {
    netEventRows = (
      await db.prepare('SELECT id, tenant_id, fecha, tipo, evento, instructor_name, grado_dan, cantidad, libres, comisionables, detalle, superior_commission_ars, estado FROM network_events ORDER BY fecha DESC LIMIT 50').all()
    )?.results || [];
  } else if (tenantIds.length) {
    const ph = tenantIds.map(() => '?').join(',');
    netEventRows = (
      await db
        .prepare(
          `SELECT id, tenant_id, fecha, tipo, evento, instructor_name, grado_dan, cantidad, libres, comisionables, detalle, superior_commission_ars, estado
           FROM network_events
           WHERE tenant_id IN (${ph}) OR superior_id = ?
           ORDER BY fecha DESC
           LIMIT 50`
        )
        .bind(...tenantIds, supUser.id)
        .all()
    )?.results || [];
  } else {
    netEventRows = (
      await db
        .prepare(
          `SELECT id, tenant_id, fecha, tipo, evento, instructor_name, grado_dan, cantidad, libres, comisionables, detalle, superior_commission_ars, estado
           FROM network_events
           WHERE superior_id = ?
           ORDER BY fecha DESC
           LIMIT 50`
        )
        .bind(supUser.id)
        .all()
    )?.results || [];
  }

  let totalDevengadoARS = 0;
  let saldoPendienteARS = 0;
  let pendingEventsCount = 0;
  const networkEvents = netEventRows.map((ev) => {
    const comARS = Number(ev.superior_commission_ars || 0);
    totalDevengadoARS += comARS;
    const isPaid = isPaidFlag(ev.estado) || String(ev.estado || '').toLowerCase().includes('pag');
    if (!isPaid) {
      saldoPendienteARS += comARS;
      pendingEventsCount++;
    }
    return {
      id: ev.id,
      fecha: ev.fecha || '',
      tipo: ev.tipo || '',
      evento: ev.evento || '',
      instructorName: ev.instructor_name || '',
      gradoDan: Number(ev.grado_dan || 1),
      cantidad: Number(ev.cantidad || 0),
      libres: Number(ev.libres || 0),
      comisionables: Number(ev.comisionables || 0),
      detalle: ev.detalle || '',
      comisionARS: comARS,
      estado: ev.estado || 'Pendiente'
    };
  });

  const openExamsCount = exams.filter((e) => !isClosedEventStatus(e.estado)).length;
  const openTournamentsCount = tournaments.filter((t) => !isClosedEventStatus(t.estado)).length;

  // ── Flujo 3: Pedidos de catálogo elevados (submitted_to_superior = 1, 0 PII, 0 precioPublico) ──
  const consolidatedMap = new Map();
  let orders = [];
  let pendingOrdersCount = 0;
  let pendingCostARS = 0;

  if (tenantIds.length) {
    const ph = tenantIds.map(() => '?').join(',');
    const orderRows = (
      await db
        .prepare(
          `SELECT mo.pedido_id, mo.tenant_id, mo.fecha, mo.sede, mo.stato,
                  mo.escalon_applied, mo.instructor_cost_ars, mo.items_json, mo.resumen,
                  u.display_name
           FROM material_orders mo
           JOIN users u ON u.id = mo.tenant_id
           WHERE mo.submitted_to_superior = 1
             AND mo.tenant_id IN (${ph})
           ORDER BY COALESCE(mo.submitted_at, mo.fecha) DESC, mo.pedido_id DESC
           LIMIT 100`
        )
        .bind(...tenantIds)
        .all()
    )?.results || [];

    orders = orderRows.map((r) => {
      const rawItems = safeJsonArray(r.items_json);
      const isPending = r.stato !== 'Entregado' && r.stato !== 'Cancelado';
      const costARS = Number(r.instructor_cost_ars || 0);
      let itemsCount = 0;
      for (const it of rawItems) {
        const qty = Math.max(0, Math.round(Number(it?.qty ?? 1)));
        itemsCount += qty;
        if (isPending) {
          const catalogId = String(it?.catalogId || '');
          const nombre = String(it?.nombre || '');
          const variante = String(it?.variante || 'Único');
          const subtotalARS = Number(it?.subtotalARS ?? qty * Number(it?.instructorUnit || 0));
          const key = `${catalogId}::${nombre}::${variante}`;
          const cur = consolidatedMap.get(key) || { catalogId, nombre, variante, qty: 0, subtotalARS: 0 };
          cur.qty += qty;
          cur.subtotalARS += subtotalARS;
          consolidatedMap.set(key, cur);
        }
      }
      if (isPending) {
        pendingOrdersCount++;
        pendingCostARS += costARS;
      }
      return {
        pedidoId: r.pedido_id,
        fecha: r.fecha || '',
        instructorId: r.tenant_id,
        instructorName: r.display_name || r.tenant_id,
        sede: r.sede || 'Sede Principal',
        stato: r.stato || 'Pedido',
        escalonApplied: r.escalon_applied !== null && r.escalon_applied !== undefined ? Number(r.escalon_applied) : null,
        instructorCostARS: costARS,
        itemsCount,
        resumen: r.resumen || ''
      };
    });
  }

  const consolidated = [...consolidatedMap.values()].sort((a, b) => b.qty - a.qty || a.nombre.localeCompare(b.nombre));

  // ── Flujo 4: Buzón breve de novedades / avisos al superior ──
  let noticeWhere = '';
  let noticeArgs = [];
  if (isMaster) {
    noticeWhere = 'tenant_id != ?';
    noticeArgs = [supUser.id];
  } else if (descIds.length) {
    const ph = descIds.map(() => '?').join(',');
    noticeWhere = `tenant_id != ? AND (superior_id = ? OR tenant_id IN (${ph}))`;
    noticeArgs = [supUser.id, supUser.id, ...descIds];
  } else {
    noticeWhere = 'tenant_id != ? AND superior_id = ?';
    noticeArgs = [supUser.id, supUser.id];
  }

  const noticeCounts = await db
    .prepare(
      `SELECT COUNT(*) AS total,
              COALESCE(SUM(CASE WHEN status = 'Pendiente' THEN 1 ELSE 0 END), 0) AS pending
       FROM superior_notices
       WHERE ${noticeWhere}`
    )
    .bind(...noticeArgs)
    .first();

  const noticeRows = (
    await db
      .prepare(
        `SELECT id, tenant_id, instructor_name, superior_id, category, priority, title, message, status, reply, created_at, updated_at
         FROM superior_notices
         WHERE ${noticeWhere}
         ORDER BY CASE status WHEN 'Pendiente' THEN 0 WHEN 'Leído' THEN 1 ELSE 2 END, created_at DESC
         LIMIT ?`
      )
      .bind(...noticeArgs, includeNoticesLimit)
      .all()
  )?.results || [];

  const notices = noticeRows.map((n) => ({
    id: n.id,
    instructorId: n.tenant_id,
    instructorName: n.instructor_name,
    superiorId: n.superior_id,
    category: n.category,
    priority: n.priority,
    title: n.title,
    message: n.message,
    status: n.status,
    reply: n.reply || '',
    createdAt: n.created_at,
    updatedAt: n.updated_at
  }));

  return {
    ok: true,
    data: {
      schemaVersion: 1,
      superiorId: supUser.id,
      generatedAt: new Date().toISOString(),
      privacy: '0_PII',
      censoAsistencia: {
        instructorsCount: byInstructor.length,
        totalSedes,
        totalTurnos,
        totalActivos,
        totalKids,
        totalAdultos,
        avgAttendancePct,
        byInstructor
      },
      examenesTorneos: {
        openExamsCount,
        openTournamentsCount,
        pendingEventsCount,
        saldoPendienteARS,
        totalDevengadoARS,
        exams,
        tournaments,
        networkEvents
      },
      pedidosCatalogo: {
        pendingOrdersCount,
        totalOrdersCount: orders.length,
        pendingCostARS,
        orders,
        consolidated
      },
      buzonNovedades: {
        pendingCount: Number(noticeCounts?.pending || 0),
        totalCount: Number(noticeCounts?.total || 0),
        items: notices
      }
    }
  };
}
