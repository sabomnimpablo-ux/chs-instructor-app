import { sha256Hex, timingSafeEqualHex } from './auth.js';
import { getMendozaNetworkData } from './handlers.js';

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

const BACKUP_EXCLUDED_TABLES = new Set(['sessions', 'idempotency_keys', 'd1_migrations']);

/**
 * Exporta todas las tablas de negocio de D1 para respaldo semanal, excluyendo sesiones e idempotencia.
 */
export async function handleBridgeExportBackup(db) {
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
    tableCounts[name] = rows.length;
    tables[name] = rows;
  }

  return {
    ok: true,
    data: {
      exportedAt: new Date().toISOString(),
      schemaVersion,
      tableCounts,
      tables
    }
  };
}
