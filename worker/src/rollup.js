import { parseFlexibleDate } from './studentRules.js';
import { computeNetworkEventCommissions } from './tariffs.js';

function isAdultByBirthOrAge(fechaNac, turno) {
  const tLow = String(turno || '').toLowerCase();
  if (tLow.includes('adult') || tLow.includes('juv') || tLow.includes('agon') || tLow.includes('mix')) {
    return true;
  }
  const dob = parseFlexibleDate(fechaNac);
  if (!dob) return false;
  const age = new Date().getFullYear() - dob.year;
  return age >= 14;
}

/**
 * Recalcula el rollup agregado sin PII (0 nombres de alumnos, 0 saldos privados).
 */
export async function refreshTenantRollup(db, user) {
  const tenantId = user.id;
  const freshUser =
    user.declared_students_total !== undefined
      ? user
      : (await db.prepare('SELECT * FROM users WHERE id = ?').bind(tenantId).first()) || user;

  const groups = (
    await db
      .prepare('SELECT id, sede FROM groups_turnos WHERE tenant_id = ? AND active = 1')
      .bind(tenantId)
      .all()
  )?.results || [];
  let dojangsRows = [];
  try {
    dojangsRows =
      (
        await db
          .prepare('SELECT nombre FROM dojangs WHERE tenant_id = ? AND active = 1')
          .bind(tenantId)
          .all()
      )?.results || [];
  } catch (_) {}
  const sedesSet = new Set([...dojangsRows.map((d) => d.nombre), ...groups.map((g) => g.sede)].filter(Boolean));

  const students = (
    await db
      .prepare('SELECT id, stato, cuota_estado, fecha_nacimiento, turno FROM students WHERE tenant_id = ?')
      .bind(tenantId)
      .all()
  )?.results || [];

  let active = 0;
  let inactive = 0;
  let kids = 0;
  let adults = 0;
  let feeAlerts = 0;
  for (const s of students) {
    const st = String(s.stato || 'Activo').toLowerCase();
    if (st === 'baja' || st === 'inactivo' || st === 'inattivo') {
      inactive++;
      continue;
    }
    active++;
    if (isAdultByBirthOrAge(s.fecha_nacimiento, s.turno)) adults++;
    else kids++;
    if (['Vencida', 'Este mes', 'Pendiente'].includes(s.cuota_estado)) feeAlerts++;
  }

  const monthPrefix = new Date().toISOString().slice(0, 7);
  const attRows = (
    await db
      .prepare('SELECT student_id, status, date_str FROM attendance WHERE tenant_id = ? AND date_str LIKE ? ORDER BY date_str DESC')
      .bind(tenantId, `${monthPrefix}%`)
      .all()
  )?.results || [];

  const nonTrialAtt = attRows.filter((r) => r.status === 'SÍ' || r.status === 'NO');
  const siCount = nonTrialAtt.filter((r) => r.status === 'SÍ').length;
  const attPct = nonTrialAtt.length ? Math.round((siCount / nonTrialAtt.length) * 100) : 0;

  // Racha de >=2 faltas seguidas por alumno
  const byStudent = new Map();
  for (const r of nonTrialAtt) {
    if (!byStudent.has(r.student_id)) byStudent.set(r.student_id, []);
    byStudent.get(r.student_id).push(r.status);
  }
  let lowAttendanceAlerts = 0;
  for (const list of byStudent.values()) {
    let streak = 0;
    for (const st of list) {
      if (st === 'NO') streak++;
      else break;
    }
    if (streak >= 2) lowAttendanceAlerts++;
  }

  const trialsRow = await db
    .prepare('SELECT COUNT(*) AS cnt FROM trials WHERE tenant_id = ? AND created_at LIKE ?')
    .bind(tenantId, `${monthPrefix}%`)
    .first();

  const volRow = await db
    .prepare('SELECT COALESCE(SUM(volantes), 0) AS flyers FROM volanteo_routes WHERE tenant_id = ? AND fecha LIKE ?')
    .bind(tenantId, `${monthPrefix}%`)
    .first();

  const lastAtt = attRows[0]?.date_str || '';
  const nowIso = new Date().toISOString().slice(0, 16).replace('T', ' ');

  await db
    .prepare(
      `INSERT INTO network_rollups (
        tenant_id, superior_id, display_name, dan_rank, sedes_count, turnos_count,
        active_students, inactive_students, kids_count, adults_count,
        attendance_month_pct, low_attendance_alerts, fee_alerts_count,
        trials_month_count, volanteo_flyers_month, last_activity, updated_at,
        declared_students_total, declared_students_kids, declared_students_adults, localidad, phone
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(tenant_id) DO UPDATE SET
        superior_id = excluded.superior_id,
        display_name = excluded.display_name,
        dan_rank = excluded.dan_rank,
        sedes_count = excluded.sedes_count,
        turnos_count = excluded.turnos_count,
        active_students = excluded.active_students,
        inactive_students = excluded.inactive_students,
        kids_count = excluded.kids_count,
        adults_count = excluded.adults_count,
        attendance_month_pct = excluded.attendance_month_pct,
        low_attendance_alerts = excluded.low_attendance_alerts,
        fee_alerts_count = excluded.fee_alerts_count,
        trials_month_count = excluded.trials_month_count,
        volanteo_flyers_month = excluded.volanteo_flyers_month,
        last_activity = excluded.last_activity,
        updated_at = excluded.updated_at,
        declared_students_total = excluded.declared_students_total,
        declared_students_kids = excluded.declared_students_kids,
        declared_students_adults = excluded.declared_students_adults,
        localidad = excluded.localidad,
        phone = excluded.phone`
    )
    .bind(
      tenantId,
      freshUser.superior_id || null,
      freshUser.display_name,
      Number(freshUser.dan_rank || 1),
      sedesSet.size,
      groups.length,
      active,
      inactive,
      kids,
      adults,
      attPct,
      lowAttendanceAlerts,
      feeAlerts,
      Number(trialsRow?.cnt || 0),
      Number(volRow?.flyers || 0),
      lastAtt || nowIso.slice(0, 10),
      nowIso,
      Number(freshUser.declared_students_total || 0),
      Number(freshUser.declared_students_kids || 0),
      Number(freshUser.declared_students_adults || 0),
      String(freshUser.localidad || ''),
      String(freshUser.phone || '')
    )
    .run();

  // Actualizar snapshot agregado de Argentina si corresponde
  await refreshArgentinaAggregateSnapshot(db);
}

export async function refreshArgentinaAggregateSnapshot(db) {
  const row = await db
    .prepare(
      `SELECT COUNT(*) AS inst, COALESCE(SUM(nr.sedes_count), 0) AS sedes, COALESCE(SUM(nr.active_students), 0) AS activos,
              COALESCE(SUM(nr.kids_count), 0) AS kids, COALESCE(SUM(nr.adults_count), 0) AS adultos
       FROM network_rollups nr
       JOIN users u ON u.id = nr.tenant_id
       WHERE COALESCE(u.currency, 'ARS') = 'ARS'`
    )
    .first();

  const today = new Date().toISOString().slice(0, 10);
  if (row && Number(row.inst || 0) > 0) {
    await db
      .prepare(
        `INSERT INTO international_snapshots (
          region_key, responsable, pais, sedes, activos, kids, adultos, instructores, saldo_ars, saldo_eur, notas, updated_at
        ) VALUES ('ARG_LINEA_EN_VIVO', 'Sabonim Pablo Gil + Red AR', 'Argentina (Red Conectada D1)', ?, ?, ?, ?, ?, 0, 0, 'Totales agregados en tiempo real desde red D1 (sin PII).', ?)
        ON CONFLICT(region_key) DO UPDATE SET
          sedes = excluded.sedes,
          activos = excluded.activos,
          kids = excluded.kids,
          adultos = excluded.adultos,
          instructores = excluded.instructores,
          updated_at = excluded.updated_at`
      )
      .bind(
        Number(row.sedes || 0),
        Number(row.activos || 0),
        Number(row.kids || 0),
        Number(row.adultos || 0),
        Number(row.inst || 0),
        today
      )
      .run();
  }

  const eurRow = await db
    .prepare(
      `SELECT COUNT(*) AS inst, COALESCE(SUM(nr.sedes_count), 0) AS sedes, COALESCE(SUM(nr.active_students), 0) AS activos,
              COALESCE(SUM(nr.kids_count), 0) AS kids, COALESCE(SUM(nr.adults_count), 0) AS adultos
       FROM network_rollups nr
       JOIN users u ON u.id = nr.tenant_id
       WHERE u.currency = 'EUR'`
    )
    .first();

  if (eurRow && Number(eurRow.inst || 0) > 0) {
    await db
      .prepare(
        `INSERT INTO international_snapshots (
          region_key, responsable, pais, sedes, activos, kids, adultos, instructores, saldo_ars, saldo_eur, notas, updated_at
        ) VALUES ('EUR_RED_EN_VIVO', 'Red Europa Conectada D1', 'España / Europa (Red D1)', ?, ?, ?, ?, ?, 0, 0, 'Totales agregados en tiempo real desde red Europa D1 (sin PII).', ?)
        ON CONFLICT(region_key) DO UPDATE SET
          sedes = excluded.sedes,
          activos = excluded.activos,
          kids = excluded.kids,
          adultos = excluded.adultos,
          instructores = excluded.instructores,
          updated_at = excluded.updated_at`
      )
      .bind(
        Number(eurRow.sedes || 0),
        Number(eurRow.activos || 0),
        Number(eurRow.kids || 0),
        Number(eurRow.adultos || 0),
        Number(eurRow.inst || 0),
        today
      )
      .run();
  } else {
    await db.prepare("DELETE FROM international_snapshots WHERE region_key = 'EUR_RED_EN_VIVO'").run();
  }
}

export async function syncExamToNetworkEvents(db, exam, candidates, instructorUser) {
  const totalCount = (candidates || []).length;
  let superiorDan = 5;
  if (instructorUser.superior_id) {
    const sup = await db
      .prepare('SELECT dan_rank FROM users WHERE id = ?')
      .bind(instructorUser.superior_id)
      .first();
    if (sup?.dan_rank) superiorDan = Number(sup.dan_rank);
  }

  const calc = await computeNetworkEventCommissions(db, exam, totalCount, instructorUser, superiorDan);
  const netId = `NEV-${instructorUser.id}-${exam.id}`;
  const nowIso = new Date().toISOString().slice(0, 16).replace('T', ' ');

  await db
    .prepare(
      `INSERT INTO network_events (
        id, tenant_id, superior_id, fecha, tipo, evento, instructor_name, grado_dan,
        cantidad, libres, comisionables, detalle, instructor_commission_ars, superior_commission_ars, estado, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        fecha = excluded.fecha,
        tipo = excluded.tipo,
        evento = excluded.evento,
        cantidad = excluded.cantidad,
        libres = excluded.libres,
        comisionables = excluded.comisionables,
        detalle = excluded.detalle,
        instructor_commission_ars = excluded.instructor_commission_ars,
        superior_commission_ars = excluded.superior_commission_ars,
        estado = excluded.estado,
        updated_at = excluded.updated_at`
    )
    .bind(
      netId,
      instructorUser.id,
      instructorUser.superior_id || null,
      exam.fecha,
      exam.tipo || 'Examen Gup',
      exam.evento,
      instructorUser.display_name,
      Number(instructorUser.dan_rank || 1),
      totalCount,
      calc.libres,
      calc.comisionables,
      calc.detalle,
      calc.instructorCommissionARS,
      calc.superiorCommissionARS,
      String(exam.estado || '').toLowerCase().includes('cerr') ? 'Cerrado (Pend. Liquidación)' : 'Abierto',
      nowIso
    )
    .run();
}
