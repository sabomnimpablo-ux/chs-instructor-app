import { buildUserProfile, computeSubscriptionState, ensureInviteCode, hashPinWithSalt, isBillingAdmin, normalizeHandle, randomHex, resolveFormalAddress, resolveRegionPreset } from './auth.js';
import { EXPRESS_TRIAL_DAYS, PLAN_CODE_DEFAULT, SUBSCRIPTION_PRICE_CENTS } from './billing.js';
import { resolveEffectiveCatalogTier } from './catalog.js';
import { buildCajaPlanesList, getDobokCatalogPrice, normalizePaymentPlansInput, parsePaymentPlans } from './paymentPlans.js';
import { refreshTenantRollup, syncExamToNetworkEvents } from './rollup.js';
import {
  BELT_LADDER_ES,
  buildBirthdaysMonth,
  computeAge,
  computeCuotaAlertLevel,
  computeExamReadiness,
  formatDateDisplay,
  formatDateIso,
  getNextBelt,
  isMinorBoolean,
  isWhiteBelt,
  normalizeBeltGup,
  parseBoolFlag,
  parseFlexibleDate
} from './studentRules.js';
import { computeExamParticipation, getVisibleTariffsForUser } from './tariffs.js';

function cleanText(v) {
  let s = String(v ?? '').trim();
  if (/^[=+\-@]/.test(s)) s = "'" + s;
  return s;
}

function nowFormatted(timezone = 'America/Argentina/Mendoza') {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: timezone,
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    }).formatToParts(new Date());
    const m = Object.fromEntries(parts.map((p) => [p.type, p.value]));
    return `${m.day}/${m.month}/${m.year} ${m.hour}:${m.minute}`;
  } catch (_) {
    return new Date().toISOString().slice(0, 16).replace('T', ' ');
  }
}

function todayIso(timezone = 'America/Argentina/Mendoza') {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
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

function monthLabelEs(dateObj = new Date()) {
  const MONTHS = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
  return `${MONTHS[dateObj.getMonth()]} ${dateObj.getFullYear()}`;
}

export async function runWithIdempotency(db, tenantId, reqId, action, fn) {
  if (!reqId) {
    return { ok: false, errorCode: 'MISSING_REQ_ID', error: 'Falta reqId para operación de escritura.' };
  }
  const cached = await db
    .prepare('SELECT response_json, expires_at FROM idempotency_keys WHERE tenant_id = ? AND req_id = ?')
    .bind(tenantId, reqId)
    .first();
  if (cached && new Date(cached.expires_at).getTime() > Date.now()) {
    return JSON.parse(cached.response_json);
  }

  const res = await fn();
  if (res?.ok) {
    const expiresAt = new Date(Date.now() + 6 * 60 * 60 * 1000).toISOString();
    await db
      .prepare(
        'INSERT INTO idempotency_keys (tenant_id, req_id, action, response_json, expires_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(tenant_id, req_id) DO UPDATE SET response_json = excluded.response_json, expires_at = excluded.expires_at'
      )
      .bind(tenantId, reqId, action, JSON.stringify(res), expiresAt)
      .run();
  }
  return res;
}

async function getTenantGroups(db, tenantId) {
  const rows = (
    await db
      .prepare('SELECT id, label, sede, days_json, schedule_time FROM groups_turnos WHERE tenant_id = ? AND active = 1 ORDER BY sede, label')
      .bind(tenantId)
      .all()
  )?.results || [];
  return rows.map((g) => ({
    id: g.id,
    label: g.label,
    sede: g.sede,
    days: (() => {
      try {
        return JSON.parse(g.days_json || '[1,3]');
      } catch (_) {
        return [1, 3];
      }
    })(),
    scheduleTime: g.schedule_time || ''
  }));
}

function suggestGroupId(groups) {
  if (!groups.length) return '';
  const dow = new Date().getDay();
  const match = groups.find((g) => Array.isArray(g.days) && g.days.includes(dow));
  return (match || groups[0]).id;
}

export async function getAttendanceData(db, user, payload) {
  const groups = await getTenantGroups(db, user.id);
  const serverDate = todayIso(user.timezone);
  const dateStr = cleanText(payload?.dateStr || serverDate) || serverDate;
  const groupId = cleanText(payload?.groupId || suggestGroupId(groups));

  const students = (
    await db
      .prepare('SELECT * FROM students WHERE tenant_id = ? AND LOWER(stato) NOT IN ("baja", "inactivo", "inattivo") ORDER BY cognome_nome ASC')
      .bind(user.id)
      .all()
  )?.results || [];

  const rosterByGroup = {};
  for (const g of groups) rosterByGroup[g.id] = [];

  const cuotaAlertsByStudent = {};
  for (const s of students) {
    const tokens = String(s.turno || '')
      .split('+')
      .map((t) => t.trim())
      .filter(Boolean);
    const mapped = {
      id: s.id,
      name: s.cognome_nome,
      nomeBreve: s.nome_breve,
      sede: s.sede,
      belt: s.grado,
      grado: s.grado,
      cellulare: s.cellulare
    };
    for (const tk of tokens) {
      if (!rosterByGroup[tk]) rosterByGroup[tk] = [];
      rosterByGroup[tk].push(mapped);
    }
    if (['Vencida', 'Este mes', 'Pendiente'].includes(s.cuota_estado)) {
      cuotaAlertsByStudent[s.id] = {
        level: s.cuota_estado === 'Vencida' ? 'vencida' : 'mes',
        estado: s.cuota_estado,
        proximoCobro: s.proximo_cobro || s.cuota_estado
      };
    }
  }

  const sessionRecords = (
    await db
      .prepare('SELECT date_str, group_id, student_id, student_name, status, note FROM attendance WHERE tenant_id = ? AND date_str = ? AND group_id = ?')
      .bind(user.id, dateStr, groupId)
      .all()
  )?.results || [];

  const monthPrefix = dateStr.slice(0, 7);
  const monthAtt = (
    await db
      .prepare('SELECT student_id, status, date_str FROM attendance WHERE tenant_id = ? AND date_str LIKE ? ORDER BY date_str DESC')
      .bind(user.id, `${monthPrefix}%`)
      .all()
  )?.results || [];

  const streaks = {};
  const monthlyStats = {};
  const bySt = new Map();
  for (const r of monthAtt) {
    if (r.status !== 'SÍ' && r.status !== 'NO') continue;
    if (!bySt.has(r.student_id)) bySt.set(r.student_id, []);
    bySt.get(r.student_id).push(r.status);
  }
  for (const [sid, list] of bySt.entries()) {
    let absStreak = 0;
    for (const st of list) {
      if (st === 'NO') absStreak++;
      else break;
    }
    const si = list.filter((x) => x === 'SÍ').length;
    streaks[sid] = absStreak;
    monthlyStats[sid] = {
      total: list.length,
      pct: list.length ? Math.round((si / list.length) * 100) : 100
    };
  }

  const pendingTrials = (
    await db
      .prepare('SELECT prova_id, nome_allievo, sede_scelta, turno_orario, telefono, stato FROM trials WHERE tenant_id = ? AND LOWER(stato) IN ("reservada", "prenotata") ORDER BY created_at DESC')
      .bind(user.id)
      .all()
  )?.results || [];

  return {
    ok: true,
    data: {
      serverDate,
      dateStr,
      groupId,
      suggestedGroupId: suggestGroupId(groups),
      groups,
      rosterByGroup,
      sessionRecords: sessionRecords.map((r) => ({
        dateStr: r.date_str,
        groupId: r.group_id,
        id: r.student_id,
        name: r.student_name,
        status: r.status,
        note: r.note
      })),
      streaks,
      monthlyStats,
      cuotaAlertsByStudent,
      pendingTrials: pendingTrials.map((t) => ({
        provaId: t.prova_id,
        nomeAllievo: t.nome_allievo,
        sedeScelta: t.sede_scelta,
        turnoOrario: t.turno_orario,
        telefono: t.telefono,
        stato: t.stato
      }))
    }
  };
}

export async function saveAttendance(db, user, payload) {
  const dateStr = cleanText(payload?.dateStr || todayIso(user.timezone));
  const groupId = cleanText(payload?.groupId || '');
  const records = Array.isArray(payload?.records) ? payload.records : [];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr) || !groupId) {
    return { ok: false, errorCode: 'VALIDATION_ERROR', error: 'Fecha o turno inválido.' };
  }

  const grp = await db
    .prepare('SELECT sede FROM groups_turnos WHERE tenant_id = ? AND id = ?')
    .bind(user.id, groupId)
    .first();
  const sede = grp?.sede || cleanText(payload?.sede || 'Sede Principal');

  await db
    .prepare('DELETE FROM attendance WHERE tenant_id = ? AND date_str = ? AND group_id = ?')
    .bind(user.id, dateStr, groupId)
    .run();

  let presentCount = 0;
  for (const r of records) {
    const status = r.status === 'NO' ? 'NO' : r.status === 'PRUEBA' ? 'PRUEBA' : 'SÍ';
    if (status === 'SÍ') presentCount++;
    const sid = cleanText(r.id || 'PRUEBA');
    const sname = cleanText(r.name || 'Alumno');
    const note = cleanText(r.note || '');
    await db
      .prepare(
        'INSERT INTO attendance (tenant_id, date_str, group_id, student_id, student_name, sede, status, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      )
      .bind(user.id, dateStr, groupId, sid, sname, sede, status, note)
      .run();

    if (status === 'PRUEBA' && sname) {
      await db
        .prepare('UPDATE trials SET stato = "Probó" WHERE tenant_id = ? AND LOWER(nome_allievo) = LOWER(?) AND LOWER(stato) IN ("reservada", "prenotata")')
        .bind(user.id, sname)
        .run();
    }
  }

  await refreshTenantRollup(db, user);
  return {
    ok: true,
    data: {
      saved: records.length,
      savedCount: records.length,
      presentCount,
      dateStr,
      groupId
    }
  };
}

export async function upsertGroupTurno(db, user, payload) {
  const sede = cleanText(payload?.sede);
  const label = cleanText(payload?.label);
  if (!sede || !label) {
    return { ok: false, errorCode: 'VALIDATION_ERROR', error: 'Ingresá sede y nombre del turno.' };
  }
  const id =
    cleanText(payload?.id) ||
    `${sede.slice(0, 4).toUpperCase().replace(/[^A-Z0-9]/g, 'S')}_${Date.now().toString(36).slice(-4).toUpperCase()}`;
  const days = Array.isArray(payload?.days) && payload.days.length ? payload.days.map(Number) : [1, 3];
  const scheduleTime = cleanText(payload?.scheduleTime || '');
  const active = payload?.active === false ? 0 : 1;

  let dojangId = cleanText(payload?.dojangId || '');
  if (!dojangId) {
    const existingDoj = await db
      .prepare('SELECT id FROM dojangs WHERE tenant_id = ? AND LOWER(nombre) = LOWER(?) LIMIT 1')
      .bind(user.id, sede)
      .first();
    if (existingDoj?.id) {
      dojangId = existingDoj.id;
    } else {
      dojangId = `DOJ_${randomHex(3)}`;
      await db
        .prepare('INSERT INTO dojangs (id, tenant_id, nombre, active) VALUES (?, ?, ?, 1)')
        .bind(dojangId, user.id, sede)
        .run();
    }
  }

  await db
    .prepare(
      `INSERT INTO groups_turnos (id, tenant_id, label, sede, days_json, schedule_time, active, dojang_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(tenant_id, id) DO UPDATE SET
         label = excluded.label,
         sede = excluded.sede,
         days_json = excluded.days_json,
         schedule_time = excluded.schedule_time,
         active = excluded.active,
         dojang_id = excluded.dojang_id`
    )
    .bind(id, user.id, label, sede, JSON.stringify(days), scheduleTime, active, dojangId)
    .run();

  await refreshTenantRollup(db, user);
  return { ok: true, data: { id, sede, label, days, scheduleTime, dojangId, active: active === 1 } };
}

export async function getAttendanceMonthData(db, user, payload) {
  const groups = await getTenantGroups(db, user.id);
  const serverDate = todayIso(user.timezone);
  const rawMonth = String(payload?.monthStr || serverDate.slice(0, 7)).trim();
  const monthStr = /^\d{4}-\d{2}$/.test(rawMonth) ? rawMonth : serverDate.slice(0, 7);
  const groupId = cleanText(payload?.groupId || suggestGroupId(groups));

  const students = (
    await db
      .prepare('SELECT id, cognome_nome, nome_breve, grado, turno, stato FROM students WHERE tenant_id = ? ORDER BY cognome_nome ASC')
      .bind(user.id)
      .all()
  )?.results || [];

  const attRows = (
    await db
      .prepare('SELECT date_str, student_id, student_name, status FROM attendance WHERE tenant_id = ? AND group_id = ? AND date_str LIKE ? ORDER BY date_str ASC')
      .bind(user.id, groupId, `${monthStr}%`)
      .all()
  )?.results || [];

  const dateSet = new Set();
  const trialsByDate = {};
  const byStudent = new Map();
  const seenStudentNames = new Map();

  for (const r of attRows) {
    if (!r.date_str) continue;
    dateSet.add(r.date_str);
    if (r.status === 'PRUEBA' || r.student_id === 'PRUEBA') {
      if (!trialsByDate[r.date_str]) trialsByDate[r.date_str] = [];
      if (r.student_name) trialsByDate[r.date_str].push(r.student_name);
      continue;
    }
    if (r.status !== 'SÍ' && r.status !== 'NO') continue;
    if (!byStudent.has(r.student_id)) byStudent.set(r.student_id, {});
    byStudent.get(r.student_id)[r.date_str] = r.status;
    if (r.student_name) seenStudentNames.set(r.student_id, r.student_name);
  }

  const dates = [...dateSet].sort();
  const activeInGroup = new Map();

  for (const s of students) {
    const stLow = String(s.stato || 'Activo').toLowerCase();
    const isInactive = ['baja', 'inactivo', 'inattivo'].includes(stLow);
    const tokens = String(s.turno || '')
      .split('+')
      .map((t) => t.trim())
      .filter(Boolean);
    const inTurno = tokens.includes(groupId);
    const hasMonthData = byStudent.has(s.id);
    if ((!isInactive && inTurno) || hasMonthData) {
      activeInGroup.set(s.id, {
        id: s.id,
        name: s.cognome_nome,
        nomeBreve: s.nome_breve,
        belt: s.grado
      });
    }
  }

  for (const [sid, sname] of seenStudentNames.entries()) {
    if (!activeInGroup.has(sid)) {
      activeInGroup.set(sid, {
        id: sid,
        name: sname,
        nomeBreve: sname.split(/\s+/)[0] || sname,
        belt: ''
      });
    }
  }

  const rows = [...activeInGroup.values()]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((st) => {
      const cells = byStudent.get(st.id) || {};
      let present = 0;
      let absent = 0;
      let streak = 0;
      const orderedStatuses = [];
      for (const d of dates) {
        const val = cells[d];
        if (val === 'SÍ') {
          present++;
          orderedStatuses.push('SÍ');
        } else if (val === 'NO') {
          absent++;
          orderedStatuses.push('NO');
        }
      }
      for (let i = orderedStatuses.length - 1; i >= 0; i--) {
        if (orderedStatuses[i] === 'NO') streak++;
        else break;
      }
      const total = present + absent;
      const pct = total > 0 ? Math.round((present / total) * 100) : 100;
      return {
        ...st,
        cells,
        present,
        absent,
        total,
        pct,
        streak
      };
    });

  return {
    ok: true,
    data: {
      monthStr,
      groupId,
      groups,
      dates,
      rows,
      trialsByDate
    }
  };
}

export async function toggleAttendanceCell(db, user, payload) {
  const dateStr = cleanText(payload?.dateStr || '');
  const groupId = cleanText(payload?.groupId || '');
  const studentId = cleanText(payload?.studentId || '');
  const studentName = cleanText(payload?.studentName || 'Alumno');
  const rawStatus = cleanText(payload?.status || '');

  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr) || !groupId || !studentId) {
    return { ok: false, errorCode: 'VALIDATION_ERROR', error: 'Fecha, turno o alumno inválido.' };
  }
  if (!['SÍ', 'NO', ''].includes(rawStatus)) {
    return { ok: false, errorCode: 'VALIDATION_ERROR', error: 'Estado permitido: SÍ, NO o vacío.' };
  }

  const grp = await db
    .prepare('SELECT sede FROM groups_turnos WHERE tenant_id = ? AND id = ?')
    .bind(user.id, groupId)
    .first();
  const sede = grp?.sede || cleanText(payload?.sede || 'Sede Principal');

  await db
    .prepare('DELETE FROM attendance WHERE tenant_id = ? AND date_str = ? AND group_id = ? AND student_id = ?')
    .bind(user.id, dateStr, groupId, studentId)
    .run();

  if (rawStatus === 'SÍ' || rawStatus === 'NO') {
    await db
      .prepare(
        'INSERT INTO attendance (tenant_id, date_str, group_id, student_id, student_name, sede, status, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      )
      .bind(user.id, dateStr, groupId, studentId, studentName, sede, rawStatus, 'Planilla Mensual')
      .run();
  }

  const monthPrefix = dateStr.slice(0, 7);
  const stRows = (
    await db
      .prepare('SELECT date_str, status FROM attendance WHERE tenant_id = ? AND group_id = ? AND student_id = ? AND date_str LIKE ? ORDER BY date_str ASC')
      .bind(user.id, groupId, studentId, `${monthPrefix}%`)
      .all()
  )?.results || [];

  let present = 0;
  let absent = 0;
  let streak = 0;
  for (const r of stRows) {
    if (r.status === 'SÍ') present++;
    else if (r.status === 'NO') absent++;
  }
  for (let i = stRows.length - 1; i >= 0; i--) {
    if (stRows[i].status === 'NO') streak++;
    else if (stRows[i].status === 'SÍ') break;
  }
  const total = present + absent;
  const pct = total > 0 ? Math.round((present / total) * 100) : 100;

  await refreshTenantRollup(db, user);
  return {
    ok: true,
    data: {
      dateStr,
      groupId,
      studentId,
      status: rawStatus,
      rowStats: { present, absent, total, pct, streak }
    }
  };
}

export async function getCajaData(db, user) {
  const accRows = (
    await db
      .prepare('SELECT account_name, balance, is_apartado, notes, updated_at FROM caja_accounts WHERE tenant_id = ? ORDER BY is_apartado ASC, rowid ASC')
      .bind(user.id)
      .all()
  )?.results || [];

  const cuentas = {};
  const compromisos = [];
  let totalDisponible = 0;
  let updatedAt = '';

  for (const row of accRows) {
    const bal = Number(row.balance || 0);
    if (row.is_apartado) {
      compromisos.push({ cuenta: row.account_name, saldo: bal, notas: row.notes || '' });
    } else {
      cuentas[row.account_name] = bal;
      totalDisponible += bal;
    }
    if (row.updated_at && row.updated_at > updatedAt) updatedAt = row.updated_at;
  }
  cuentas.updatedAt = updatedAt || nowFormatted(user.timezone);

  const movRows = (
    await db
      .prepare('SELECT id, fecha, student_id, alumno, sede, tipo, importe, metodo, detalle, mes_competenza FROM movements WHERE tenant_id = ? ORDER BY id DESC LIMIT 40')
      .bind(user.id)
      .all()
  )?.results || [];

  const students = (
    await db
      .prepare('SELECT id, cognome_nome, sede, modalidad_pago, cuota_monto, pagado_hasta, proximo_cobro, cuota_estado, cellulare FROM students WHERE tenant_id = ? AND LOWER(stato) NOT IN ("baja", "inactivo", "inattivo")')
      .bind(user.id)
      .all()
  )?.results || [];

  const vencidos = [];
  const esteMes = [];
  const proximoMes = [];
  for (const s of students) {
    const item = {
      id: s.id,
      alumno: s.cognome_nome,
      dojang: s.sede,
      modalidad: s.modalidad_pago,
      cuotaMensual: Number(s.cuota_monto || user.cuota_default_ars || 35000),
      pagadoHasta: s.pagado_hasta,
      proximoCobro: s.proximo_cobro,
      cellulare: s.cellulare
    };
    if (s.cuota_estado === 'Vencida') vencidos.push(item);
    else if (s.cuota_estado === 'Este mes' || s.cuota_estado === 'Pendiente') esteMes.push(item);
    else if (s.cuota_estado === 'Próximo mes') proximoMes.push(item);
  }

  const freshUser = (await db.prepare('SELECT * FROM users WHERE id = ?').bind(user.id).first()) || user;
  const baseCuota = Number(freshUser.cuota_default_ars || (freshUser.currency === 'EUR' ? 50 : 35000));
  const dobokPrice = freshUser.currency === 'EUR' ? await getDobokCatalogPrice(db, freshUser.id) : null;
  const plansCfg = parsePaymentPlans(freshUser, dobokPrice);
  const planes = buildCajaPlanesList(plansCfg, freshUser);

  const cuotasAlumnos = students.map((s) => ({
    id: s.id,
    alumno: s.cognome_nome,
    dojang: s.sede,
    familia: '',
    modalidad: s.modalidad_pago,
    cuotaMensual: Number(s.cuota_monto || baseCuota),
    estado: s.cuota_estado
  }));

  return {
    ok: true,
    data: {
      totalDisponible,
      cuentas,
      compromisos,
      movimientos: movRows.map((m) => ({
        row: m.id,
        fecha: m.fecha,
        idAlumno: m.student_id,
        alumno: m.alumno,
        sede: m.sede,
        tipo: m.tipo,
        importe: Number(m.importe || 0),
        metodo: m.metodo,
        detalle: m.detalle,
        mes: m.mes_competenza
      })),
      cuotasAlertas: { vencidos, esteMes, proximoMes },
      cuotasAlumnos,
      planes,
      planesActivos: planes,
      studentsForFee: students.map((s) => ({
        id: s.id,
        cognomeNome: s.cognome_nome,
        sede: s.sede,
        cuotaMonto: Number(s.cuota_monto || baseCuota),
        cuotaEstado: s.cuota_estado
      }))
    }
  };
}

async function adjustAccountBalance(db, tenantId, accountName, delta, note = '') {
  const row = await db
    .prepare('SELECT balance FROM caja_accounts WHERE tenant_id = ? AND account_name = ?')
    .bind(tenantId, accountName)
    .first();
  const current = Number(row?.balance || 0);
  const next = Math.round(current + Number(delta || 0));
  const ts = nowFormatted();
  if (row) {
    await db
      .prepare('UPDATE caja_accounts SET balance = ?, notes = COALESCE(NULLIF(?, ""), notes), updated_at = ? WHERE tenant_id = ? AND account_name = ?')
      .bind(next, cleanText(note), ts, tenantId, accountName)
      .run();
  } else {
    await db
      .prepare('INSERT INTO caja_accounts (tenant_id, account_name, balance, is_apartado, notes, updated_at) VALUES (?, ?, ?, 0, ?, ?)')
      .bind(tenantId, accountName, next, cleanText(note), ts)
      .run();
  }
  return next;
}

export async function recordCajaMovement(db, user, payload) {
  const tipo = String(payload?.tipo || 'INGRESO').toUpperCase() === 'GASTO' ? 'GASTO' : 'INGRESO';
  const account = cleanText(payload?.cuenta || payload?.account || 'Efectivo');
  const amount = Math.abs(Number(payload?.monto ?? payload?.amount ?? 0));
  const concept = cleanText(payload?.concepto || payload?.concept || (tipo === 'GASTO' ? 'Gasto' : 'Ingreso'));
  const sede = cleanText(payload?.sede || 'Dojang');
  const metodo = cleanText(payload?.metodo || account);
  if (!amount || amount <= 0) {
    return { ok: false, errorCode: 'VALIDATION_ERROR', error: 'El importe debe ser mayor a 0.' };
  }
  const signed = tipo === 'GASTO' ? -amount : amount;
  await adjustAccountBalance(db, user.id, account, signed, concept);

  const fecha = nowFormatted(user.timezone);
  const mes = new Date().toISOString().slice(0, 7);
  await db
    .prepare(
      'INSERT INTO movements (tenant_id, fecha, student_id, alumno, sede, tipo, importe, metodo, detalle, mes_competenza) VALUES (?, ?, "CAJA", ?, ?, ?, ?, ?, ?, ?)'
    )
    .bind(user.id, fecha, user.display_name, sede, `${tipo}: ${concept}`, signed, metodo, concept, mes)
    .run();

  return getCajaData(db, user);
}

export async function setCajaExact(db, user, payload) {
  const account = cleanText(payload?.cuenta || payload?.account || 'Efectivo');
  const exactAmount = Number(payload?.saldoReal ?? payload?.exactAmount);
  if (!Number.isFinite(exactAmount)) {
    return { ok: false, errorCode: 'VALIDATION_ERROR', error: 'Ingresá un monto válido.' };
  }
  const row = await db
    .prepare('SELECT balance FROM caja_accounts WHERE tenant_id = ? AND account_name = ?')
    .bind(user.id, account)
    .first();
  const prev = Number(row?.balance || 0);
  const diff = Math.round(exactAmount - prev);
  const ts = nowFormatted(user.timezone);

  if (row) {
    await db
      .prepare('UPDATE caja_accounts SET balance = ?, updated_at = ? WHERE tenant_id = ? AND account_name = ?')
      .bind(Math.round(exactAmount), ts, user.id, account)
      .run();
  } else {
    await db
      .prepare('INSERT INTO caja_accounts (tenant_id, account_name, balance, is_apartado, updated_at) VALUES (?, ?, ?, 0, ?)')
      .bind(user.id, account, Math.round(exactAmount), ts)
      .run();
  }

  if (diff !== 0) {
    await db
      .prepare(
        'INSERT INTO movements (tenant_id, fecha, student_id, alumno, sede, tipo, importe, metodo, detalle, mes_competenza) VALUES (?, ?, "CAJA", ?, "Dojang", "AJUSTE ARQUEO", ?, ?, ?, ?)'
      )
      .bind(user.id, ts, user.display_name, diff, account, cleanText(payload?.nota || payload?.notas || 'Arqueo de caja'), new Date().toISOString().slice(0, 7))
      .run();
  }

  return getCajaData(db, user);
}

export async function registerStudentFee(db, user, payload) {
  const studentId = cleanText(payload?.alumnoId || payload?.studentId);
  const metodo = cleanText(payload?.metodo || 'Efectivo');
  const customAmount = Number(payload?.montoCustom || payload?.amount || 0);
  const student = await db
    .prepare('SELECT * FROM students WHERE tenant_id = ? AND id = ?')
    .bind(user.id, studentId)
    .first();
  if (!student) {
    return { ok: false, errorCode: 'NOT_FOUND', error: 'Alumno no encontrado.' };
  }

  const freshUser = (await db.prepare('SELECT * FROM users WHERE id = ?').bind(user.id).first()) || user;
  const dobokPrice = freshUser.currency === 'EUR' ? await getDobokCatalogPrice(db, freshUser.id) : null;
  const plansCfg = parsePaymentPlans(freshUser, dobokPrice);
  const planes = buildCajaPlanesList(plansCfg, freshUser);
  const planCode = cleanText(payload?.planCode || 'MENSUAL').toUpperCase();
  const tier = cleanText(payload?.tier || 'ind').toLowerCase();
  const dobokSize = cleanText(payload?.dobokSize || '');
  const matchedPlan = planes.find((p) => String(p.codigo || '').toUpperCase() === planCode) || null;
  const months = matchedPlan
    ? Math.max(1, Number(matchedPlan.meses || 1))
    : planCode.includes('SEM')
      ? 6
      : planCode.includes('TRIM')
        ? 3
        : 1;
  const baseAmt = Number(student.cuota_monto || freshUser.cuota_default_ars || 35000);
  const resolvedPlanAmt = matchedPlan
    ? Number(
        tier === 'fam3'
          ? matchedPlan.precioFam3
          : tier === 'fam2'
            ? matchedPlan.precioFam2
            : matchedPlan.precioInd
      )
    : months === 6
      ? Math.round(baseAmt * 5.2)
      : months === 3
        ? Math.round(baseAmt * 2.8)
        : baseAmt;
  const amount = customAmount > 0 ? Math.round(customAmount * 100) / 100 : resolvedPlanAmt > 0 ? resolvedPlanAmt : baseAmt;

  const fecha = nowFormatted(freshUser.timezone);
  const now = new Date();
  const until = new Date(now.getFullYear(), now.getMonth() + months - 1, 1);
  const nextDue = new Date(now.getFullYear(), now.getMonth() + months, 1);
  const pagadoHasta = monthLabelEs(until);
  const proximoCobro = monthLabelEs(nextDue);
  const includesDobok = matchedPlan?.incluyeDobok === 'Sí';
  const planLabel = matchedPlan?.nombre || (months === 6 ? 'Semestral' : months === 3 ? 'Trimestral' : 'Mensual');
  const tierTag = tier === 'fam3' ? '3°+ Familiar' : tier === 'fam2' ? '2° Familiar' : '';
  const detailParts = [
    cleanText(payload?.notas || '') || `Cubre hasta ${pagadoHasta}`,
    tierTag,
    includesDobok ? (dobokSize ? `Incluye Dobok (${dobokSize})` : 'Incluye Dobok') : ''
  ].filter(Boolean);

  await db
    .prepare('UPDATE students SET pagado_hasta = ?, proximo_cobro = ?, cuota_estado = "Al día", updated_at = datetime("now") WHERE tenant_id = ? AND id = ?')
    .bind(pagadoHasta, proximoCobro, user.id, studentId)
    .run();

  if (!metodo.toLowerCase().includes('bonif')) {
    await adjustAccountBalance(db, user.id, metodo, amount, `Cuota ${student.cognome_nome}`);
  }

  await db
    .prepare(
      'INSERT INTO movements (tenant_id, fecha, student_id, alumno, sede, tipo, importe, metodo, detalle, mes_competenza) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    )
    .bind(
      user.id,
      fecha,
      student.id,
      student.cognome_nome,
      student.sede,
      `CUOTA: ${planLabel}`,
      amount,
      metodo,
      detailParts.join(' · '),
      now.toISOString().slice(0, 7)
    )
    .run();

  await refreshTenantRollup(db, freshUser);
  const caja = await getCajaData(db, freshUser);
  return { ok: true, data: { ...caja.data, dobokRegistered: includesDobok, message: `Cobro registrado (${student.cognome_nome} · ${planLabel} · ${pagadoHasta}).` } };
}

export async function editCajaMovement(db, user, payload) {
  const rowId = Number(payload?.row || 0);
  const mov = await db.prepare('SELECT * FROM movements WHERE tenant_id = ? AND id = ?').bind(user.id, rowId).first();
  if (!mov) return { ok: false, errorCode: 'NOT_FOUND', error: 'Movimiento no encontrado.' };

  const newImp = payload?.importe !== undefined ? Number(payload.importe) : Number(mov.importe);
  const newMetodo = cleanText(payload?.metodo || mov.metodo);
  const newTipo = cleanText(payload?.tipo || mov.tipo);
  const newDetalle = cleanText(payload?.detalle ?? mov.detalle);

  if (payload?.adjustCaja !== false) {
    await adjustAccountBalance(db, user.id, mov.metodo, -Number(mov.importe));
    await adjustAccountBalance(db, user.id, newMetodo, newImp);
  }

  await db
    .prepare('UPDATE movements SET tipo = ?, importe = ?, metodo = ?, detalle = ? WHERE tenant_id = ? AND id = ?')
    .bind(newTipo, Math.round(newImp), newMetodo, newDetalle, user.id, rowId)
    .run();

  return getCajaData(db, user);
}

export async function deleteCajaMovement(db, user, payload) {
  const rowId = Number(payload?.row || 0);
  const mov = await db.prepare('SELECT * FROM movements WHERE tenant_id = ? AND id = ?').bind(user.id, rowId).first();
  if (!mov) return { ok: false, errorCode: 'NOT_FOUND', error: 'Movimiento no encontrado.' };

  if (payload?.adjustCaja !== false) {
    await adjustAccountBalance(db, user.id, mov.metodo, -Number(mov.importe));
  }
  await db.prepare('DELETE FROM movements WHERE tenant_id = ? AND id = ?').bind(user.id, rowId).run();
  return getCajaData(db, user);
}

function buildAbsStreaksMap(attRows) {
  const bySt = new Map();
  for (const r of attRows || []) {
    if (r.status !== 'SÍ' && r.status !== 'NO') continue;
    if (!bySt.has(r.student_id)) bySt.set(r.student_id, []);
    bySt.get(r.student_id).push(r.status);
  }
  const streaks = {};
  for (const [sid, list] of bySt.entries()) {
    let absStreak = 0;
    for (const st of list) {
      if (st === 'NO') absStreak++;
      else break;
    }
    streaks[sid] = absStreak;
  }
  return streaks;
}

function serializeStudentContract(s, { refIso, absStreak = 0 }) {
  const dobIso = formatDateIso(s.fecha_nacimiento);
  const dobDisplay = dobIso ? formatDateDisplay(dobIso) : String(s.fecha_nacimiento || '').trim();
  const eta = computeAge(dobIso || s.fecha_nacimiento, refIso);
  const esMenor = isMinorBoolean(dobIso || s.fecha_nacimiento, s.es_menor, refIso);
  const fechaIngreso = formatDateIso(s.fecha_ingreso);
  const fechaUltimaGraduacion = formatDateIso(s.fecha_ultima_graduacion);
  const mencionEspecial = Number(s.mencion_especial || 0) === 1;
  const dobleGraduacion = Number(s.doble_graduacion || 0) === 1;
  const readiness = computeExamReadiness(
    {
      grado: s.grado,
      fechaIngreso,
      fechaUltimaGraduacion,
      mencionEspecial
    },
    refIso
  );
  const cuotaAlertLevel = computeCuotaAlertLevel(s.cuota_estado, s.proximo_cobro, refIso);

  return {
    id: s.id,
    cognomeNome: s.cognome_nome,
    nomeBreve: s.nome_breve,
    sede: s.sede,
    turno: s.turno,
    grado: s.grado,
    stato: s.stato,
    modalitaPagamento: s.modalidad_pago,
    dataDiNascita: dobDisplay,
    dataDiNascitaIso: dobIso,
    eta,
    dni: s.dni,
    cellulare: s.cellulare,
    tutor: s.tutor,
    saluteNoteMediche: s.salute_note,
    obraSocial: s.obra_social,
    bonificado: s.bonificado,
    cuotaMonto: Number(s.cuota_monto || 0),
    cuotaEstado: s.cuota_estado,
    cuotaPagadoHasta: s.pagado_hasta,
    cuotaProximoCobro: s.proximo_cobro,
    cuotaAlertLevel,
    noteFamiglia: s.note_famiglia,
    email: s.email || '',
    direccion: s.direccion || '',
    esMenor,
    tutorTelefono: s.tutor_telefono || '',
    retiroAutorizados: s.retiro_autorizados || '',
    contactoEmergencia: s.contacto_emergencia || '',
    autorizaImagen: s.autoriza_imagen || '',
    rgpdAceptado: s.rgpd_aceptado || '',
    aptoMedico: s.apto_medico || 'Pendiente',
    libretaEstado: s.libreta_estado || 'Falta traer',
    certOk: (s.apto_medico || 'Pendiente') === 'OK',
    fechaIngreso,
    fechaUltimaGraduacion,
    mencionEspecial,
    dobleGraduacion,
    listoExamen: readiness.listoExamen,
    examRequiredMonths: readiness.examRequiredMonths,
    absStreak: Number(absStreak || 0)
  };
}

export async function getStudentsData(db, user, payload) {
  const includeInactive = payload?.includeInactive === true;
  const refIso = todayIso(user.timezone);
  const groups = await getTenantGroups(db, user.id);
  const sedes = [...new Set(groups.map((g) => g.sede).filter(Boolean))];
  const query = includeInactive
    ? 'SELECT * FROM students WHERE tenant_id = ? ORDER BY cognome_nome ASC'
    : "SELECT * FROM students WHERE tenant_id = ? AND LOWER(stato) NOT IN ('baja', 'inactivo', 'inattivo') ORDER BY cognome_nome ASC";

  const rows = (await db.prepare(query).bind(user.id).all())?.results || [];
  const attRows = (
    await db
      .prepare("SELECT student_id, status FROM attendance WHERE tenant_id = ? AND status IN ('SÍ', 'NO') ORDER BY date_str DESC")
      .bind(user.id)
      .all()
  )?.results || [];
  const streaks = buildAbsStreaksMap(attRows);

  const trials = (
    await db
      .prepare('SELECT * FROM trials WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 40')
      .bind(user.id)
      .all()
  )?.results || [];

  const allActiveForBdays = includeInactive ? rows : rows;
  const birthdaysMonth = buildBirthdaysMonth(allActiveForBdays, refIso);

  return {
    ok: true,
    data: {
      sedes: sedes.length ? sedes : ['Sede Principal'],
      groups,
      beltLadder: BELT_LADDER_ES,
      birthdaysMonth,
      students: rows.map((s) => serializeStudentContract(s, { refIso, absStreak: streaks[s.id] || 0 })),
      pendingTrials: trials.map((t) => ({
        provaId: t.prova_id,
        nomeAllievo: t.nome_allievo,
        sedeScelta: t.sede_scelta,
        turnoOrario: t.turno_orario,
        telefono: t.telefono,
        email: t.email || '',
        tutor: t.tutor || '',
        genitoreTutore: t.tutor || '',
        fasciaEta: t.fascia_eta,
        stato: t.stato,
        noteInterne: t.note_interne
      }))
    }
  };
}

export async function getStudentDetail(db, user, payload) {
  const id = cleanText(payload?.id);
  const refIso = todayIso(user.timezone);
  const s = await db.prepare('SELECT * FROM students WHERE tenant_id = ? AND id = ?').bind(user.id, id).first();
  if (!s) return { ok: false, errorCode: 'NOT_FOUND', error: 'Alumno no encontrado.' };

  const att = (
    await db
      .prepare('SELECT date_str, group_id, status, note FROM attendance WHERE tenant_id = ? AND student_id = ? ORDER BY date_str DESC LIMIT 15')
      .bind(user.id, id)
      .all()
  )?.results || [];
  const streaks = buildAbsStreaksMap(att.map((a) => ({ student_id: id, status: a.status })));
  const absStreak = Number(streaks[id] || 0);

  const movs = (
    await db
      .prepare('SELECT fecha, tipo, importe, metodo, detalle FROM movements WHERE tenant_id = ? AND student_id = ? ORDER BY id DESC LIMIT 10')
      .bind(user.id, id)
      .all()
  )?.results || [];

  const student = serializeStudentContract(s, { refIso, absStreak });

  return {
    ok: true,
    data: {
      student,
      dataDiNascitaIso: student.dataDiNascitaIso,
      eta: student.eta,
      esMenor: student.esMenor,
      fechaIngreso: student.fechaIngreso,
      fechaUltimaGraduacion: student.fechaUltimaGraduacion,
      mencionEspecial: student.mencionEspecial,
      dobleGraduacion: student.dobleGraduacion,
      listoExamen: student.listoExamen,
      examRequiredMonths: student.examRequiredMonths,
      cuotaAlertLevel: student.cuotaAlertLevel,
      absStreak,
      recentAttendance: att.map((a) => ({ dateStr: a.date_str, groupId: a.group_id, status: a.status, note: a.note })),
      recentMovements: movs.map((m) => ({ fecha: m.fecha, tipo: m.tipo, importe: Number(m.importe), metodo: m.metodo, detalle: m.detalle }))
    }
  };
}

export async function upsertStudent(db, user, payload) {
  const src = payload?.fields && typeof payload.fields === 'object' ? { ...payload, ...payload.fields } : payload || {};
  const fullName = cleanText(src?.cognomeNome || src?.nombre);
  if (!fullName) {
    return { ok: false, errorCode: 'VALIDATION_ERROR', error: 'El nombre del alumno es obligatorio.' };
  }

  const refIso = todayIso(user.timezone);
  let id = cleanText(src?.id);
  const isNew = !id;
  if (isNew) {
    const countRow = await db.prepare('SELECT COUNT(*) AS cnt FROM students WHERE tenant_id = ?').bind(user.id).first();
    const nextNum = Number(countRow?.cnt || 0) + 1;
    id = `${user.student_id_prefix || 'AR01-'}${String(nextNum).padStart(3, '0')}`;
    const exists = await db.prepare('SELECT id FROM students WHERE tenant_id = ? AND id = ?').bind(user.id, id).first();
    if (exists) id = `${user.student_id_prefix || 'AR01-'}${Date.now().toString(36).slice(-4).toUpperCase()}`;
  }

  let existingRow = null;
  if (!isNew) {
    existingRow = await db
      .prepare('SELECT * FROM students WHERE tenant_id = ? AND id = ?')
      .bind(user.id, id)
      .first();
  }

  const parts = fullName.split(/\s+/).filter(Boolean);
  const nomeBreve = cleanText(src?.nomeBreve || existingRow?.nome_breve || (parts.length >= 2 ? parts[parts.length - 1] : parts[0]));
  const sede = cleanText(src?.sede || existingRow?.sede || 'Sede Principal');
  const turno = cleanText(src?.turno ?? existingRow?.turno ?? '');
  const grado = src?.grado !== undefined
    ? normalizeBeltGup(src.grado, { preserveUnknown: true })
    : (existingRow?.grado || '10° Gup (Blanco)');
  const stato = cleanText(src?.stato || existingRow?.stato || 'Activo');
  const modalidad = cleanText(src?.modalitaPagamento || existingRow?.modalidad_pago || 'Mensual');
  const rawDob = src?.dataDiNascita !== undefined ? cleanText(src.dataDiNascita) : (existingRow?.fecha_nacimiento || '');
  const dobIso = formatDateIso(rawDob);
  const nac = dobIso || rawDob;
  const dni = cleanText(src?.dni ?? existingRow?.dni ?? '');
  const tel = cleanText(src?.cellulare ?? existingRow?.cellulare ?? '');
  const tutor = cleanText(src?.tutor ?? existingRow?.tutor ?? '');
  const salud = cleanText(src?.saluteNoteMediche ?? existingRow?.salute_note ?? '');
  const obra = cleanText(src?.obraSocial ?? existingRow?.obra_social ?? '');
  const bonif = cleanText(src?.bonificado ?? existingRow?.bonificado ?? 'No');
  const cuotaMonto = Number(src?.cuotaMonto ?? existingRow?.cuota_monto ?? user.cuota_default_ars ?? 35000);
  const noteFam = cleanText(src?.noteFamiglia ?? existingRow?.note_famiglia ?? '');
  const email = cleanText(src?.email ?? existingRow?.email ?? '');
  const direccion = cleanText(src?.direccion ?? existingRow?.direccion ?? '');
  const derivedMinor = isMinorBoolean(nac, src?.esMenor !== undefined ? src.esMenor : existingRow?.es_menor, refIso);
  const esMenor = derivedMinor === true ? 'Sí' : 'No';
  const tutorTelefono = cleanText(src?.tutorTelefono ?? existingRow?.tutor_telefono ?? '');
  const retiroAutorizados = cleanText(src?.retiroAutorizados ?? existingRow?.retiro_autorizados ?? '');
  const contactoEmergencia = cleanText(src?.contactoEmergencia ?? existingRow?.contacto_emergencia ?? '');
  const rawApto = src?.aptoMedico;
  const rawLibreta = src?.libretaEstado;
  const aptoMedico = rawApto !== undefined
    ? (rawApto === 'OK' || rawApto === true || rawApto === 'SÍ' ? 'OK' : 'Pendiente')
    : (existingRow?.apto_medico || 'Pendiente');
  const libretaEstado = rawLibreta !== undefined
    ? (cleanText(rawLibreta) || 'Falta traer')
    : (existingRow?.libreta_estado || 'Falta traer');
  const fechaIngreso = src?.fechaIngreso !== undefined
    ? (formatDateIso(src.fechaIngreso) || (isNew ? refIso : ''))
    : (existingRow?.fecha_ingreso || (isNew ? refIso : ''));
  const rawGrad = src?.fechaUltimaGraduacion !== undefined
    ? formatDateIso(src.fechaUltimaGraduacion)
    : (existingRow?.fecha_ultima_graduacion || '');
  const fechaUltimaGraduacion = isWhiteBelt(grado) ? '' : rawGrad;
  const mencionEspecial = src?.mencionEspecial !== undefined
    ? (parseBoolFlag(src.mencionEspecial) ? 1 : 0)
    : Number(existingRow?.mencion_especial || 0);
  const dobleGraduacion = src?.dobleGraduacion !== undefined
    ? (parseBoolFlag(src.dobleGraduacion) ? 1 : 0)
    : Number(existingRow?.doble_graduacion || 0);
  const cuotaEstado = existingRow?.cuota_estado || (bonif.toLowerCase() === 'sí' ? 'Bonificado' : 'Pendiente');

  await db
    .prepare(
      `INSERT INTO students (
        id, tenant_id, cognome_nome, nome_breve, sede, turno, grado, stato, modalidad_pago,
        fecha_nacimiento, dni, cellulare, tutor, salute_note, obra_social, bonificado,
        cuota_monto, cuota_estado, note_famiglia, email, direccion, es_menor,
        tutor_telefono, retiro_autorizados, contacto_emergencia, apto_medico, libreta_estado,
        fecha_ingreso, fecha_ultima_graduacion, mencion_especial, doble_graduacion, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
      ON CONFLICT(tenant_id, id) DO UPDATE SET
        cognome_nome = excluded.cognome_nome,
        nome_breve = excluded.nome_breve,
        sede = excluded.sede,
        turno = excluded.turno,
        grado = excluded.grado,
        stato = excluded.stato,
        modalidad_pago = excluded.modalidad_pago,
        fecha_nacimiento = excluded.fecha_nacimiento,
        dni = excluded.dni,
        cellulare = excluded.cellulare,
        tutor = excluded.tutor,
        salute_note = excluded.salute_note,
        obra_social = excluded.obra_social,
        bonificado = excluded.bonificado,
        cuota_monto = excluded.cuota_monto,
        note_famiglia = excluded.note_famiglia,
        email = excluded.email,
        direccion = excluded.direccion,
        es_menor = excluded.es_menor,
        tutor_telefono = excluded.tutor_telefono,
        retiro_autorizados = excluded.retiro_autorizados,
        contacto_emergencia = excluded.contacto_emergencia,
        apto_medico = excluded.apto_medico,
        libreta_estado = excluded.libreta_estado,
        fecha_ingreso = excluded.fecha_ingreso,
        fecha_ultima_graduacion = excluded.fecha_ultima_graduacion,
        mencion_especial = excluded.mencion_especial,
        doble_graduacion = excluded.doble_graduacion,
        updated_at = datetime('now')`
    )
    .bind(
      id,
      user.id,
      fullName,
      nomeBreve,
      sede,
      turno,
      grado,
      stato,
      modalidad,
      nac,
      dni,
      tel,
      tutor,
      salud,
      obra,
      bonif,
      cuotaMonto,
      cuotaEstado,
      noteFam,
      email,
      direccion,
      esMenor,
      tutorTelefono,
      retiroAutorizados,
      contactoEmergencia,
      aptoMedico,
      libretaEstado,
      fechaIngreso,
      fechaUltimaGraduacion,
      mencionEspecial,
      dobleGraduacion
    )
    .run();

  await refreshTenantRollup(db, user);
  return { ok: true, data: { id, created: isNew, cognomeNome: fullName } };
}

function normImportKey(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[,.;:]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function buildNameKeys(fullName) {
  const exact = normImportKey(fullName);
  if (!exact) return [];
  const tokens = exact.split(' ').filter(Boolean);
  if (tokens.length < 2) return [exact];
  const sorted = [...tokens].sort().join(' ');
  return sorted !== exact ? [exact, sorted] : [exact];
}

function normalizeBeltLabel(raw) {
  return normalizeBeltGup(raw, { preserveUnknown: true });
}

function parseImportMoney(raw, fallback) {
  const txt = String(raw ?? '').trim();
  if (!txt) return fallback;
  let norm = txt.replace(/[^0-9.,-]/g, '');
  if (!norm) return fallback;
  if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(norm)) {
    norm = norm.replace(/\./g, '').replace(',', '.');
  } else if (/^\d+(,\d{1,2})$/.test(norm)) {
    norm = norm.replace(',', '.');
  } else {
    norm = norm.replace(/,/g, '');
  }
  const num = Number(norm);
  if (!Number.isFinite(num) || num <= 0) return fallback;
  return Math.round(num);
}

function resolveImportSedeAndTurno(rawSede, rawTurno, defaultSede, defaultTurno, groups) {
  const groupList = Array.isArray(groups) ? groups : [];
  const defaultGrp =
    groupList.find((g) => g.id === defaultTurno || normImportKey(g.label) === normImportKey(defaultTurno)) ||
    groupList[0] ||
    null;

  const candidateSede = cleanText(rawSede || defaultSede || defaultGrp?.sede || 'Sede Principal') || 'Sede Principal';
  const sedeKey = normImportKey(candidateSede);
  const matchedSedeGroup = groupList.find((g) => normImportKey(g.sede) === sedeKey);
  const resolvedSede = matchedSedeGroup ? matchedSedeGroup.sede : candidateSede;

  const pickGroupId = (token) => {
    const tk = String(token || '').trim();
    if (!tk) return '';
    const key = normImportKey(tk);
    const sameSede = groupList.filter((g) => normImportKey(g.sede) === normImportKey(resolvedSede));
    const pools = [sameSede, groupList];
    for (const pool of pools) {
      const exactId = pool.find((g) => g.id === tk || normImportKey(g.id) === key);
      if (exactId) return exactId.id;
      const exactLabel = pool.find((g) => normImportKey(g.label) === key);
      if (exactLabel) return exactLabel.id;
      const partial = pool.find((g) => normImportKey(g.label).includes(key) || key.includes(normImportKey(g.label)));
      if (partial) return partial.id;
    }
    return '';
  };

  const turnoTokens = String(rawTurno || '')
    .split('+')
    .map((t) => pickGroupId(t))
    .filter(Boolean);

  if (turnoTokens.length) {
    return { sede: resolvedSede, turno: [...new Set(turnoTokens)].join(' + ') };
  }

  const defId =
    pickGroupId(defaultTurno) ||
    groupList.find((g) => normImportKey(g.sede) === normImportKey(resolvedSede))?.id ||
    defaultGrp?.id ||
    '';

  return { sede: resolvedSede, turno: defId };
}

function normalizeImportStato(raw) {
  const s = normImportKey(raw);
  if (!s) return 'Activo';
  if (s.includes('baja') || s.includes('retir')) return 'Baja';
  if (s.includes('inact') || s.includes('paus') || s.includes('inatt')) return 'Inactivo';
  return 'Activo';
}

function normalizeImportEsMenor(raw, dobStr) {
  return isMinorBoolean(dobStr, raw, todayIso()) === true ? 'Sí' : 'No';
}

export async function importStudentsBatch(db, user, payload) {
  const rawList = Array.isArray(payload?.students) ? payload.students : [];
  if (!rawList.length) {
    return { ok: false, errorCode: 'VALIDATION_ERROR', error: 'No hay alumnos para importar.' };
  }
  if (rawList.length > 300) {
    return {
      ok: false,
      errorCode: 'VALIDATION_ERROR',
      error: 'Máximo 300 alumnos por envío. Dividí la planilla en dos partes.'
    };
  }

  const skipDuplicates = payload?.skipDuplicates !== false;
  const reg = resolveRegionPreset(null, user);
  const fallbackCuota = parseImportMoney(payload?.defaultCuota, Number(user.cuota_default_ars || reg.defaultCuota));
  const groups = await getTenantGroups(db, user.id);
  const defaultSede = cleanText(payload?.defaultSede || groups[0]?.sede || 'Sede Principal');
  const defaultTurno = cleanText(payload?.defaultTurno || groups[0]?.id || '');

  const existingRows =
    (await db.prepare('SELECT id, cognome_nome, dni FROM students WHERE tenant_id = ?').bind(user.id).all())?.results || [];

  const prefix = String(user.student_id_prefix || 'AR01-');
  const existingIdSet = new Set();
  const existingDniSet = new Set();
  const existingNameSet = new Set();
  let maxSeq = 0;

  for (const row of existingRows) {
    existingIdSet.add(row.id);
    if (String(row.id || '').startsWith(prefix)) {
      const num = parseInt(String(row.id).slice(prefix.length), 10);
      if (Number.isFinite(num) && num > maxSeq) maxSeq = num;
    }
    const dniDigits = String(row.dni || '').replace(/\D/g, '');
    if (dniDigits.length >= 5) existingDniSet.add(dniDigits);
    for (const k of buildNameKeys(row.cognome_nome)) existingNameSet.add(k);
  }

  const stmt = db.prepare(
    `INSERT INTO students (
      id, tenant_id, cognome_nome, nome_breve, sede, turno, grado, stato, modalidad_pago,
      fecha_nacimiento, dni, cellulare, tutor, salute_note, obra_social, bonificado,
      cuota_monto, cuota_estado, note_famiglia, email, direccion, es_menor,
      tutor_telefono, retiro_autorizados, contacto_emergencia, fecha_ingreso,
      mencion_especial, doble_graduacion, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`
  );

  const statements = [];
  const imported = [];
  const skipped = [];
  const invalid = [];

  for (let idx = 0; idx < rawList.length; idx++) {
    const item = rawList[idx] && typeof rawList[idx] === 'object' ? rawList[idx] : {};
    const combinedName =
      cleanText(item.cognomeNome || item.nombreCompleto) ||
      cleanText([item.apellido, item.nombre].filter(Boolean).join(' '));

    if (!combinedName) {
      invalid.push({ row: idx + 1, reason: 'Sin nombre y apellido' });
      continue;
    }

    const dniRaw = cleanText(item.dni || '');
    const dniDigits = dniRaw.replace(/\D/g, '');
    const nameKeys = buildNameKeys(combinedName);

    if (
      skipDuplicates &&
      ((dniDigits.length >= 5 && existingDniSet.has(dniDigits)) || nameKeys.some((k) => existingNameSet.has(k)))
    ) {
      skipped.push({ row: idx + 1, cognomeNome: combinedName, reason: dniDigits.length >= 5 && existingDniSet.has(dniDigits) ? 'DNI ya cargado' : 'Nombre ya cargado' });
      continue;
    }

    let nextId = '';
    do {
      maxSeq++;
      nextId = `${prefix}${String(maxSeq).padStart(3, '0')}`;
    } while (existingIdSet.has(nextId));
    existingIdSet.add(nextId);

    if (dniDigits.length >= 5) existingDniSet.add(dniDigits);
    for (const k of nameKeys) existingNameSet.add(k);

    const parts = combinedName.split(/\s+/).filter(Boolean);
    const nomeBreve = cleanText(item.nomeBreve || (parts.length >= 2 ? parts[parts.length - 1] : parts[0]));
    const { sede, turno } = resolveImportSedeAndTurno(item.sede, item.turno, defaultSede, defaultTurno, groups);
    const grado = normalizeBeltLabel(item.grado);
    const stato = normalizeImportStato(item.stato);
    const modalidad = cleanText(item.modalitaPagamento || 'Mensual') || 'Mensual';
    const nac = cleanText(item.dataDiNascita || '');
    const tel = cleanText(item.cellulare || '');
    const tutor = cleanText(item.tutor || '');
    const salud = cleanText(item.saluteNoteMediche || '');
    const obra = cleanText(item.obraSocial || '');
    const bonif = cleanText(item.bonificado || 'No') === 'Sí' ? 'Sí' : 'No';
    const cuotaMonto = parseImportMoney(item.cuotaMonto, fallbackCuota);
    const noteFam = cleanText(item.noteFamiglia || '');
    const email = cleanText(item.email || '');
    const direccion = cleanText(item.direccion || '');
    const esMenor = normalizeImportEsMenor(item.esMenor, nac);
    const tutorTelefono = cleanText(item.tutorTelefono || '');
    const retiroAutorizados = cleanText(item.retiroAutorizados || '');
    const contactoEmergencia = cleanText(item.contactoEmergencia || '');

    const refIso = todayIso(user.timezone);
    const fechaIngreso = formatDateIso(item.fechaIngreso) || refIso;
    const mencionEspecial = parseBoolFlag(item.mencionEspecial) ? 1 : 0;
    const dobleGraduacion = parseBoolFlag(item.dobleGraduacion) ? 1 : 0;
    statements.push(
      stmt.bind(
        nextId,
        user.id,
        combinedName,
        nomeBreve,
        sede,
        turno,
        grado,
        stato,
        modalidad,
        nac,
        dniRaw,
        tel,
        tutor,
        salud,
        obra,
        bonif,
        cuotaMonto,
        bonif === 'Sí' ? 'Bonificado' : 'Pendiente',
        noteFam,
        email,
        direccion,
        esMenor,
        tutorTelefono,
        retiroAutorizados,
        contactoEmergencia,
        fechaIngreso,
        mencionEspecial,
        dobleGraduacion
      )
    );
    imported.push({ id: nextId, cognomeNome: combinedName, sede, turno, grado });
  }

  for (let i = 0; i < statements.length; i += 50) {
    await db.batch(statements.slice(i, i + 50));
  }

  if (imported.length > 0) {
    await refreshTenantRollup(db, user);
  }

  return {
    ok: true,
    data: {
      importedCount: imported.length,
      skippedCount: skipped.length,
      invalidCount: invalid.length,
      imported: imported.slice(0, 50),
      skipped: skipped.slice(0, 30),
      invalid: invalid.slice(0, 30)
    }
  };
}

/**
 * Combina dos fichas de alumnos conservando el ID, cuota, sede, turno, cinturón e historial
 * de `keepId` y actualizando sus datos personales/de contacto con los de `mergeId`.
 */
export async function mergeStudents(db, user, payload) {
  const keepId = cleanText(payload?.keepId);
  const mergeId = cleanText(payload?.mergeId);
  if (!keepId || !mergeId || keepId === mergeId) {
    return { ok: false, errorCode: 'VALIDATION_ERROR', error: 'Indicá dos fichas distintas para combinar.' };
  }

  const keep = await db.prepare('SELECT * FROM students WHERE tenant_id = ? AND id = ?').bind(user.id, keepId).first();
  const source = await db.prepare('SELECT * FROM students WHERE tenant_id = ? AND id = ?').bind(user.id, mergeId).first();
  if (!keep || !source) {
    return { ok: false, errorCode: 'NOT_FOUND', error: 'Una de las fichas ya no existe.' };
  }

  const pick = (srcVal, keepVal) => {
    const s = cleanText(srcVal || '');
    return s || cleanText(keepVal || '');
  };
  const keepWords = cleanText(keep.cognome_nome || '').split(/\s+/).filter(Boolean);
  const srcWords = cleanText(source.cognome_nome || '').split(/\s+/).filter(Boolean);
  const finalName = srcWords.length > keepWords.length ? cleanText(source.cognome_nome) : cleanText(keep.cognome_nome);
  const nameParts = finalName.split(/\s+/).filter(Boolean);
  const finalNomeBreve = nameParts.length >= 2 ? nameParts[nameParts.length - 1] : nameParts[0] || keep.nome_breve;

  const keepNote = cleanText(keep.note_famiglia || '');
  const srcNote = cleanText(source.note_famiglia || '');
  const finalNote =
    keepNote && srcNote && !keepNote.toLowerCase().includes(srcNote.toLowerCase())
      ? `${keepNote} · ${srcNote}`
      : keepNote || srcNote;
  const srcFields = payload?.fields && typeof payload.fields === 'object' ? payload.fields : payload;
  const finalMencionEspecial =
    srcFields?.mencionEspecial !== undefined
      ? (parseBoolFlag(srcFields.mencionEspecial) ? 1 : 0)
      : (Number(keep.mencion_especial || 0) === 1 || Number(source.mencion_especial || 0) === 1 ? 1 : 0);
  const finalDobleGraduacion =
    srcFields?.dobleGraduacion !== undefined
      ? (parseBoolFlag(srcFields.dobleGraduacion) ? 1 : 0)
      : (Number(keep.doble_graduacion || 0) === 1 || Number(source.doble_graduacion || 0) === 1 ? 1 : 0);

  await db
    .prepare(
      `UPDATE students SET
        cognome_nome = ?, nome_breve = ?, fecha_nacimiento = ?, dni = ?, cellulare = ?,
        email = ?, direccion = ?, es_menor = ?, tutor = ?, tutor_telefono = ?,
        retiro_autorizados = ?, contacto_emergencia = ?, obra_social = ?, salute_note = ?,
        autoriza_imagen = ?, rgpd_aceptado = ?, note_famiglia = ?,
        mencion_especial = ?, doble_graduacion = ?, updated_at = datetime('now')
       WHERE tenant_id = ? AND id = ?`
    )
    .bind(
      finalName,
      finalNomeBreve,
      pick(source.fecha_nacimiento, keep.fecha_nacimiento),
      pick(source.dni, keep.dni),
      pick(source.cellulare, keep.cellulare),
      pick(source.email, keep.email),
      pick(source.direccion, keep.direccion),
      pick(source.es_menor, keep.es_menor) || 'No',
      pick(source.tutor, keep.tutor),
      pick(source.tutor_telefono, keep.tutor_telefono),
      pick(source.retiro_autorizados, keep.retiro_autorizados),
      pick(source.contacto_emergencia, keep.contacto_emergencia),
      pick(source.obra_social, keep.obra_social),
      pick(source.salute_note, keep.salute_note),
      pick(source.autoriza_imagen, keep.autoriza_imagen),
      pick(source.rgpd_aceptado, keep.rgpd_aceptado),
      finalNote,
      finalMencionEspecial,
      finalDobleGraduacion,
      user.id,
      keepId
    )
    .run();

  await db
    .prepare('UPDATE OR IGNORE attendance SET student_id = ?, student_name = ? WHERE tenant_id = ? AND student_id = ?')
    .bind(keepId, finalName, user.id, mergeId)
    .run();
  await db.prepare('DELETE FROM attendance WHERE tenant_id = ? AND student_id = ?').bind(user.id, mergeId).run();
  await db
    .prepare('UPDATE movements SET student_id = ?, alumno = ? WHERE tenant_id = ? AND student_id = ?')
    .bind(keepId, finalName, user.id, mergeId)
    .run();
  await db
    .prepare('UPDATE OR IGNORE exam_candidates SET student_id = ?, alumno = ? WHERE tenant_id = ? AND student_id = ?')
    .bind(keepId, finalName, user.id, mergeId)
    .run();
  await db.prepare('DELETE FROM exam_candidates WHERE tenant_id = ? AND student_id = ?').bind(user.id, mergeId).run();
  if (cleanText(source.cognome_nome) && cleanText(source.cognome_nome) !== finalName) {
    await db
      .prepare('UPDATE material_orders SET allievo = ? WHERE tenant_id = ? AND allievo = ?')
      .bind(finalName, user.id, cleanText(source.cognome_nome))
      .run();
  }
  await db.prepare('DELETE FROM students WHERE tenant_id = ? AND id = ?').bind(user.id, mergeId).run();
  await refreshTenantRollup(db, user);

  return {
    ok: true,
    data: {
      merged: true,
      keepId,
      removedId: mergeId,
      fullName: finalName
    }
  };
}

export async function deleteStudentTemp(db, user, id) {
  await db.prepare('DELETE FROM attendance WHERE tenant_id = ? AND student_id = ?').bind(user.id, id).run();
  await db.prepare('DELETE FROM students WHERE tenant_id = ? AND id = ?').bind(user.id, id).run();
  await refreshTenantRollup(db, user);
  return { ok: true, data: { deleted: id } };
}

export async function updateTrialStatus(db, user, payload) {
  const provaId = cleanText(payload?.provaId);
  const stato = cleanText(payload?.stato || 'Reservada');
  const note = cleanText(payload?.noteInterne || '');
  await db
    .prepare('UPDATE trials SET stato = ?, note_interne = ? WHERE tenant_id = ? AND prova_id = ?')
    .bind(stato, note, user.id, provaId)
    .run();
  await refreshTenantRollup(db, user);
  return { ok: true, data: { provaId, stato } };
}

export async function addTrial(db, user, payload) {
  const nome = cleanText(payload?.nomeAllievo || payload?.nombre);
  if (!nome) return { ok: false, errorCode: 'VALIDATION_ERROR', error: 'Ingresá el nombre del interesado.' };
  const provaId = `PRV-${Date.now().toString(36).toUpperCase()}`;
  await db
    .prepare(
      'INSERT INTO trials (prova_id, tenant_id, nome_allievo, sede_scelta, turno_orario, telefono, fascia_eta, stato, note_interne) VALUES (?, ?, ?, ?, ?, ?, ?, "Reservada", ?)'
    )
    .bind(
      provaId,
      user.id,
      nome,
      cleanText(payload?.sedeScelta || 'Sede Principal'),
      cleanText(payload?.turnoOrario || ''),
      cleanText(payload?.telefono || ''),
      cleanText(payload?.fasciaEta || 'Infantil'),
      cleanText(payload?.noteInterne || '')
    )
    .run();
  await refreshTenantRollup(db, user);
  return { ok: true, data: { provaId, nomeAllievo: nome } };
}

export async function getExamenData(db, user) {
  const isEur = user.currency === 'EUR';
  const defaultFee = isEur ? 50 : 80000;
  let exam = await db
    .prepare('SELECT * FROM exams WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 1')
    .bind(user.id)
    .first();

  if (!exam) {
    const newId = `EX-${user.id.toUpperCase()}-${new Date().getFullYear()}`;
    await db
      .prepare(
        'INSERT INTO exams (id, tenant_id, fecha, tipo, evento, sede, tarifa_examen, estado, gruppi_orari, scadenza_iscrizioni, note_pubbliche) VALUES (?, ?, ?, "Examen Gup", "Próximo Examen Gup", "Sede Principal", ?, "Abierto", "", "", "")'
      )
      .bind(newId, user.id, todayIso(user.timezone), defaultFee)
      .run();
    exam = await db.prepare('SELECT * FROM exams WHERE tenant_id = ? AND id = ?').bind(user.id, newId).first();
  }

  const cands = (
    await db
      .prepare('SELECT * FROM exam_candidates WHERE tenant_id = ? AND exam_id = ? ORDER BY alumno ASC')
      .bind(user.id, exam.id)
      .all()
  )?.results || [];

  const expenses = (
    await db
      .prepare('SELECT * FROM exam_expenses WHERE tenant_id = ? AND exam_id = ? ORDER BY id ASC')
      .bind(user.id, exam.id)
      .all()
  )?.results || [];

  const studentRows = (
    await db
      .prepare('SELECT id, dni, obra_social, cuota_estado, apto_medico, libreta_estado, mencion_especial, doble_graduacion, fecha_ultima_graduacion FROM students WHERE tenant_id = ?')
      .bind(user.id)
      .all()
  )?.results || [];
  const studentMap = new Map(studentRows.map((s) => [s.id, s]));

  const attRows = (
    await db
      .prepare("SELECT student_id, COUNT(*) AS cnt FROM attendance WHERE tenant_id = ? AND status = 'SÍ' GROUP BY student_id")
      .bind(user.id)
      .all()
  )?.results || [];
  const attMap = new Map(attRows.map((a) => [a.student_id, Number(a.cnt || 0)]));

  const totalCandidatos = cands.length;
  const pagados = cands.filter((c) => c.pagado === 'SÍ').length;
  const recaudado = cands.filter((c) => c.pagado === 'SÍ').reduce((acc, c) => acc + Number(c.total || 0), 0);
  const gastosTotal = expenses.reduce((acc, e) => acc + Number(e.costo || 0), 0);

  const visibleTariffs = isEur ? [] : await getVisibleTariffsForUser(db, user);
  const miParticipacion = isEur ? null : await computeExamParticipation(db, exam, cands, user);

  return {
    ok: true,
    data: {
      beltLadder: BELT_LADDER_ES,
      evento: {
        id: exam.id,
        fecha: exam.fecha,
        tipo: exam.tipo,
        evento: exam.evento,
        sede: exam.sede,
        tarifaExamen: Number(exam.tarifa_examen ?? defaultFee),
        estado: exam.estado,
        gruppiOrari: exam.gruppi_orari,
        scadenzaIscrizioni: exam.scadenza_iscrizioni,
        notePubbliche: exam.note_pubbliche
      },
      totales: {
        totalCandidatos,
        pagados,
        pendientesPago: Math.max(0, totalCandidatos - pagados),
        recaudado,
        totalGastos: gastosTotal,
        gastosTotal,
        neto: recaudado - gastosTotal
      },
      candidatos: cands.map((c) => {
        const st = studentMap.get(c.student_id);
        const aptoMedico = st?.apto_medico || 'Pendiente';
        return {
          idAlumno: c.student_id,
          alumno: c.alumno,
          sede: c.sede,
          grupo: c.grupo,
          gradoActual: c.grado_actual,
          gradoAspira: c.grado_aspira,
          gradoAspiraDoble: getNextBelt(c.grado_actual, 2, BELT_LADDER_ES),
          planilla: c.planilla,
          pagado: c.pagado,
          total: Number(c.total || 0),
          aprobado: c.aprobado,
          mencionEspecial: Number(c.mencion_especial || 0) === 1,
          dobleGraduacion: Number(c.doble_graduacion || 0) === 1,
          studentMencionEspecial: Number(st?.mencion_especial || 0) === 1,
          studentDobleGraduacion: Number(st?.doble_graduacion || 0) === 1,
          fechaUltimaGraduacion: formatDateIso(st?.fecha_ultima_graduacion || ''),
          notas: c.notas,
          clases: Number(attMap.get(c.student_id) || 0),
          cuotaEstado: st?.cuota_estado || '',
          aptoMedico,
          certOk: aptoMedico === 'OK',
          libretaEstado: st?.libreta_estado || 'Falta traer',
          dniOk: Boolean(String(st?.dni || '').trim()),
          obraSocialOk: Boolean(String(st?.obra_social || '').trim())
        };
      }),
      gastos: expenses.map((e) => ({
        row: e.id,
        concepto: e.concepto,
        categoria: e.categoria,
        costo: Number(e.costo || 0),
        notas: e.notas
      })),
      visibleTariffs,
      miParticipacion
    }
  };
}

export async function examAddCandidate(db, user, payload) {
  const cur = await getExamenData(db, user);
  const exam = cur.data.evento;
  const stId = cleanText(payload?.studentId);
  const st = stId
    ? await db.prepare('SELECT * FROM students WHERE tenant_id = ? AND id = ?').bind(user.id, stId).first()
    : null;
  const alumno = cleanText(payload?.alumno || st?.cognome_nome);
  if (!alumno) return { ok: false, errorCode: 'VALIDATION_ERROR', error: 'Indicá el alumno postulante.' };

  const idAlumno = st?.id || stId || `EXT-${Date.now().toString(36).slice(-4).toUpperCase()}`;
  const total = Number(payload?.total || exam.tarifaExamen || 80000);
  const gradoActual = normalizeBeltGup(payload?.gradoActual || st?.grado || '10° Gup (Blanco)', { preserveUnknown: true });
  const dobleGraduacion = parseBoolFlag(payload?.dobleGraduacion) ? 1 : 0;
  const mencionEspecial = parseBoolFlag(payload?.mencionEspecial) ? 1 : 0;
  const gradoAspira = cleanText(payload?.gradoAspira)
    ? normalizeBeltGup(payload.gradoAspira, { preserveUnknown: true })
    : getNextBelt(gradoActual, dobleGraduacion ? 2 : 1, BELT_LADDER_ES);

  await db
    .prepare(
      `INSERT INTO exam_candidates (
        tenant_id, exam_id, student_id, alumno, sede, grupo, grado_actual, grado_aspira,
        planilla, pagado, total, aprobado, mencion_especial, doble_graduacion, notas
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Pendiente', ?, ?, ?)
      ON CONFLICT(tenant_id, exam_id, student_id) DO UPDATE SET
        grupo = excluded.grupo,
        grado_actual = excluded.grado_actual,
        grado_aspira = excluded.grado_aspira,
        mencion_especial = excluded.mencion_especial,
        doble_graduacion = excluded.doble_graduacion,
        total = excluded.total`
    )
    .bind(
      user.id,
      exam.id,
      idAlumno,
      alumno,
      cleanText(payload?.sede || st?.sede || exam.sede),
      cleanText(payload?.grupo || ''),
      gradoActual,
      gradoAspira,
      payload?.planilla === 'SÍ' ? 'SÍ' : 'NO',
      payload?.pagado === 'SÍ' ? 'SÍ' : 'NO',
      total,
      mencionEspecial,
      dobleGraduacion,
      cleanText(payload?.notas || '')
    )
    .run();

  const updated = await getExamenData(db, user);
  await syncExamToNetworkEvents(db, updated.data.evento, updated.data.candidatos, user);
  return updated;
}

export async function examUpdateCandidate(db, user, payload) {
  const cur = await getExamenData(db, user);
  const exam = cur.data.evento;
  const f = payload?.fields && typeof payload.fields === 'object' ? { ...payload, ...payload.fields } : payload || {};
  const idAlumno = cleanText(f.idAlumno || f.studentId);
  const existing = await db
    .prepare('SELECT * FROM exam_candidates WHERE tenant_id = ? AND exam_id = ? AND student_id = ?')
    .bind(user.id, exam.id, idAlumno)
    .first();
  if (!existing) return { ok: false, errorCode: 'NOT_FOUND', error: 'Postulante no encontrado.' };

  const planilla = f.planilla !== undefined ? (f.planilla === true || f.planilla === 'SÍ' ? 'SÍ' : 'NO') : existing.planilla;
  const pagado = f.pagado !== undefined ? (f.pagado === true || f.pagado === 'SÍ' ? 'SÍ' : 'NO') : existing.pagado;
  const aprobado = f.aprobado !== undefined ? cleanText(f.aprobado) : existing.aprobado;
  const grupo = f.grupo !== undefined ? cleanText(f.grupo) : existing.grupo;
  const prevDoble = Number(existing.doble_graduacion || 0) === 1;
  let mencionEspecial = f.mencionEspecial !== undefined ? (parseBoolFlag(f.mencionEspecial) ? 1 : 0) : Number(existing.mencion_especial || 0);
  let dobleGraduacion = f.dobleGraduacion !== undefined ? (parseBoolFlag(f.dobleGraduacion) ? 1 : 0) : Number(existing.doble_graduacion || 0);
  let gradoAspira = f.gradoAspira !== undefined && cleanText(f.gradoAspira)
    ? normalizeBeltGup(f.gradoAspira, { preserveUnknown: true })
    : existing.grado_aspira;

  if (aprobado === 'NO') {
    mencionEspecial = 0;
    dobleGraduacion = 0;
    if (f.gradoAspira === undefined || !cleanText(f.gradoAspira)) {
      gradoAspira = getNextBelt(existing.grado_actual, 1, BELT_LADDER_ES);
    }
  } else if (dobleGraduacion === 1 && !prevDoble && (f.gradoAspira === undefined || !cleanText(f.gradoAspira))) {
    gradoAspira = getNextBelt(existing.grado_actual, 2, BELT_LADDER_ES);
  } else if (dobleGraduacion === 0 && prevDoble && (f.gradoAspira === undefined || !cleanText(f.gradoAspira))) {
    gradoAspira = getNextBelt(existing.grado_actual, 1, BELT_LADDER_ES);
  }

  await db
    .prepare(
      'UPDATE exam_candidates SET planilla = ?, pagado = ?, aprobado = ?, grupo = ?, grado_aspira = ?, mencion_especial = ?, doble_graduacion = ? WHERE tenant_id = ? AND exam_id = ? AND student_id = ?'
    )
    .bind(planilla, pagado, aprobado, grupo, gradoAspira, mencionEspecial, dobleGraduacion, user.id, exam.id, idAlumno)
    .run();

  if (f.aptoMedico !== undefined) {
    const nextApto = f.aptoMedico === 'OK' || f.aptoMedico === true || f.aptoMedico === 'SÍ' ? 'OK' : 'Pendiente';
    await db
      .prepare('UPDATE students SET apto_medico = ?, updated_at = datetime("now") WHERE tenant_id = ? AND id = ?')
      .bind(nextApto, user.id, idAlumno)
      .run();
  }
  if (f.libretaEstado !== undefined) {
    const nextLibreta = cleanText(f.libretaEstado) || 'Falta traer';
    await db
      .prepare('UPDATE students SET libreta_estado = ?, updated_at = datetime("now") WHERE tenant_id = ? AND id = ?')
      .bind(nextLibreta, user.id, idAlumno)
      .run();
  }

  const updated = await getExamenData(db, user);
  await syncExamToNetworkEvents(db, updated.data.evento, updated.data.candidatos, user);
  return updated;
}

export async function examSaveExpense(db, user, payload) {
  const cur = await getExamenData(db, user);
  const exam = cur.data.evento;
  if (payload?.mode === 'DELETE') {
    await db.prepare('DELETE FROM exam_expenses WHERE tenant_id = ? AND exam_id = ? AND id = ?').bind(user.id, exam.id, Number(payload.row)).run();
  } else {
    const concepto = cleanText(payload?.concepto);
    const costo = Math.max(0, Math.round(Number(payload?.costo || 0)));
    if (!concepto || costo <= 0) return { ok: false, errorCode: 'VALIDATION_ERROR', error: 'Concepto y costo requeridos.' };
    await db
      .prepare('INSERT INTO exam_expenses (tenant_id, exam_id, concepto, categoria, costo, notas) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(user.id, exam.id, concepto, cleanText(payload?.categoria || 'General'), costo, cleanText(payload?.notas || ''))
      .run();
  }
  return getExamenData(db, user);
}

export async function examUpdateConfig(db, user, payload) {
  const cur = await getExamenData(db, user);
  const exam = cur.data.evento;
  await db
    .prepare(
      'UPDATE exams SET fecha = ?, tipo = ?, evento = ?, sede = ?, tarifa_examen = ?, estado = ?, gruppi_orari = ?, scadenza_iscrizioni = ?, note_pubbliche = ? WHERE tenant_id = ? AND id = ?'
    )
    .bind(
      cleanText(payload?.fecha || exam.fecha),
      cleanText(payload?.tipo || exam.tipo || 'Examen Gup'),
      cleanText(payload?.evento || exam.evento),
      cleanText(payload?.sede || exam.sede),
      Math.max(0, Math.round(Number(payload?.tarifaExamen ?? exam.tarifaExamen))),
      cleanText(payload?.estado || exam.estado),
      cleanText(payload?.gruppiOrari ?? exam.gruppiOrari),
      cleanText(payload?.scadenzaIscrizioni ?? exam.scadenzaIscrizioni),
      cleanText(payload?.notePubbliche ?? exam.notePubbliche),
      user.id,
      exam.id
    )
    .run();
  const updated = await getExamenData(db, user);
  await syncExamToNetworkEvents(db, updated.data.evento, updated.data.candidatos, user);
  return updated;
}

export async function examCloseAndPromote(db, user, payload) {
  if (payload?.confirm !== true) {
    return { ok: false, errorCode: 'VALIDATION_ERROR', error: 'Confirmación explícita requerida.' };
  }
  const cur = await getExamenData(db, user);
  const exam = cur.data.evento;
  if (String(exam.estado || '').toLowerCase().includes('cerrad')) {
    return { ok: false, errorCode: 'CONFLICT', error: 'El examen ya se encuentra cerrado.' };
  }

  let promotedCount = 0;
  const promotedList = [];
  const examDateIso = formatDateIso(exam.fecha) || todayIso(user.timezone);
  for (const c of cur.data.candidatos) {
    if (c.aprobado === 'SÍ') {
      const nextMencion = c.mencionEspecial === true ? 1 : 0;
      const nextDoble = c.dobleGraduacion === true ? 1 : 0;
      await db
        .prepare("UPDATE students SET grado = ?, fecha_ultima_graduacion = ?, mencion_especial = ?, doble_graduacion = ?, updated_at = datetime('now') WHERE tenant_id = ? AND id = ?")
        .bind(c.gradoAspira, examDateIso, nextMencion, nextDoble, user.id, c.idAlumno)
        .run();
      promotedCount++;
      promotedList.push(`${c.alumno} → ${c.gradoAspira}`);
    }
  }

  await db
    .prepare('UPDATE exams SET estado = "Cerrado ✅" WHERE tenant_id = ? AND id = ?')
    .bind(user.id, exam.id)
    .run();

  const updated = await getExamenData(db, user);
  await syncExamToNetworkEvents(db, updated.data.evento, updated.data.candidatos, user);
  await refreshTenantRollup(db, user);
  return {
    ok: true,
    data: {
      ...updated.data,
      promotedCount,
      promotedList,
      stockUpdated: 0
    }
  };
}

export async function getStockData(db, user, payload) {
  const includeArchived = payload?.includeArchived === true;
  const items = (
    await db
      .prepare(includeArchived ? 'SELECT * FROM stock_items WHERE tenant_id = ? ORDER BY id DESC' : 'SELECT * FROM stock_items WHERE tenant_id = ? AND archived = 0 ORDER BY id DESC')
      .bind(user.id)
      .all()
  )?.results || [];

  const pedidos = (
    await db
      .prepare('SELECT * FROM material_orders WHERE tenant_id = ? ORDER BY fecha DESC')
      .bind(user.id)
      .all()
  )?.results || [];

  return {
    ok: true,
    data: {
      items: items.map((i) => ({
        row: i.id,
        articulo: i.articulo,
        categoria: i.categoria,
        disponible: Number(i.disponible || 0),
        inArrivo: Number(i.en_camino || 0),
        asignado: i.asignado_notas,
        asignadoNota: i.asignado_notas,
        precio: Number(i.precio_indicativo || 0),
        archived: Number(i.archived || 0) === 1
      })),
      pedidos: pedidos.map((p) => {
        let parsedItems = [];
        try {
          parsedItems = p.items_json ? JSON.parse(p.items_json) : [];
        } catch (_) {
          parsedItems = [];
        }
        return {
          pedidoId: p.pedido_id,
          fecha: p.fecha,
          allievo: p.allievo,
          sede: p.sede,
          telefono: p.telefono,
          resumen: p.resumen,
          resumenArticulos: p.resumen,
          detalle: p.detalle,
          detalleTalles: p.detalle,
          quotaIndicativa: Number(p.quota_indicativa || 0),
          stato: p.stato,
          noteInterne: p.note_interne,
          source: p.source || 'instructor',
          items: Array.isArray(parsedItems) ? parsedItems : [],
          escalonApplied: p.escalon_applied !== null && p.escalon_applied !== undefined ? Number(p.escalon_applied) : null,
          instructorCostARS: Number(p.instructor_cost_ars || 0),
          publicTotalARS: Number(p.public_total_ars || 0),
          submittedToSuperior: Number(p.submitted_to_superior || 0) === 1,
          submittedAt: p.submitted_at || null
        };
      })
    }
  };
}

export async function stockUpdate(db, user, payload) {
  const parsePrice = (raw, fallback = 0) => {
    if (raw === undefined || raw === null || raw === '') return fallback;
    const n = Number(String(raw).replace(',', '.'));
    return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : fallback;
  };
  if (payload?.mode === 'CREATE') {
    await db
      .prepare('INSERT INTO stock_items (tenant_id, articulo, categoria, disponible, en_camino, asignado_notas, precio_indicativo) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(
        user.id,
        cleanText(payload.articulo || 'Artículo'),
        cleanText(payload.categoria || 'Dobok'),
        Math.max(0, Math.round(Number(payload.disponible || 0))),
        Math.max(0, Math.round(Number(payload.inArrivo || 0))),
        cleanText(payload.asignadoNota ?? payload.asignado ?? ''),
        parsePrice(payload.precio, 0)
      )
      .run();
  } else {
    const rowId = Number(payload.row);
    const existing = await db
      .prepare('SELECT * FROM stock_items WHERE tenant_id = ? AND id = ?')
      .bind(user.id, rowId)
      .first();
    if (!existing) {
      return { ok: false, errorCode: 'NOT_FOUND', error: 'Artículo no encontrado.' };
    }
    const nextArticulo = payload?.articulo !== undefined ? (cleanText(payload.articulo) || existing.articulo) : existing.articulo;
    const nextCategoria = payload?.categoria !== undefined ? (cleanText(payload.categoria) || existing.categoria) : existing.categoria;
    const nextDisp = payload?.disponible !== undefined
      ? Math.max(0, Math.round(Number(payload.disponible)))
      : Number(existing.disponible || 0);
    const nextArrivo = payload?.inArrivo !== undefined
      ? Math.max(0, Math.round(Number(payload.inArrivo)))
      : Number(existing.en_camino || 0);
    const nextNota = payload?.asignadoNota !== undefined || payload?.asignado !== undefined
      ? cleanText(payload.asignadoNota ?? payload.asignado ?? '')
      : existing.asignado_notas;
    const nextPrecio = payload?.precio !== undefined
      ? parsePrice(payload.precio, Number(existing.precio_indicativo || 0))
      : Number(existing.precio_indicativo || 0);
    const nextArchived = payload?.archived !== undefined
      ? (parseBoolFlag(payload.archived) ? 1 : 0)
      : Number(existing.archived || 0);

    await db
      .prepare('UPDATE stock_items SET articulo = ?, categoria = ?, disponible = ?, en_camino = ?, asignado_notas = ?, precio_indicativo = ?, archived = ? WHERE tenant_id = ? AND id = ?')
      .bind(nextArticulo, nextCategoria, nextDisp, nextArrivo, nextNota, nextPrecio, nextArchived, user.id, rowId)
      .run();
  }
  return getStockData(db, user, { includeArchived: payload?.includeArchived === true });
}

export async function materialUpdateStatus(db, user, payload) {
  if (payload?.mode === 'CREATE') {
    const pedidoId = `MAT-${Date.now().toString(36).toUpperCase()}`;
    await db
      .prepare(
        'INSERT INTO material_orders (pedido_id, tenant_id, fecha, allievo, sede, telefono, resumen, detalle, quota_indicativa, stato, note_interne) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, "Solicitado", ?)'
      )
      .bind(
        pedidoId,
        user.id,
        todayIso(user.timezone),
        cleanText(payload.allievo || 'Alumno'),
        cleanText(payload.sede || 'Sede Principal'),
        cleanText(payload.telefono || ''),
        cleanText(payload.resumen || 'Indumentaria / Libreta'),
        cleanText(payload.detalle || ''),
        Math.max(0, Math.round(Number(payload.quotaIndicativa || 0))),
        cleanText(payload.noteInterne || '')
      )
      .run();
  } else {
    const pedidoId = cleanText(payload.pedidoId);
    const existing = await db
      .prepare('SELECT * FROM material_orders WHERE tenant_id = ? AND pedido_id = ?')
      .bind(user.id, pedidoId)
      .first();
    if (!existing) {
      return { ok: false, errorCode: 'NOT_FOUND', error: 'Pedido no encontrado.' };
    }
    const nextStato = payload?.stato !== undefined ? (cleanText(payload.stato) || existing.stato) : existing.stato;
    const nextNota = payload?.noteInterne !== undefined ? cleanText(payload.noteInterne) : (existing.note_interne || '');
    await db
      .prepare('UPDATE material_orders SET stato = ?, note_interne = ? WHERE tenant_id = ? AND pedido_id = ?')
      .bind(nextStato, nextNota, user.id, pedidoId)
      .run();
  }
  return getStockData(db, user, {});
}

export async function getVolanteoData(db, user) {
  const rows = (
    await db
      .prepare('SELECT * FROM volanteo_routes WHERE tenant_id = ? ORDER BY fecha DESC, created_at DESC LIMIT 60')
      .bind(user.id)
      .all()
  )?.results || [];

  return {
    ok: true,
    data: {
      routes: rows.map((r) => ({
        id: r.id,
        fecha: r.fecha,
        sede: r.sede,
        objetivo: r.objetivo,
        volantes: Number(r.volantes || 0),
        afiches: Number(r.afiches || 0),
        distanciaM: Number(r.distancia_m || 0),
        duracionS: Number(r.duracion_s || 0),
        puntos: JSON.parse(r.puntos_json || '[]'),
        pines: JSON.parse(r.pines_json || '[]'),
        notas: r.notas,
        syncStatus: 'synced'
      }))
    }
  };
}

export async function saveVolanteo(db, user, payload) {
  const id = cleanText(payload?.id || `VOL-${Date.now().toString(36).toUpperCase()}`);
  const objetivo = cleanText(payload?.objetivo || 'Recorrido de difusión');
  const puntos = Array.isArray(payload?.puntos) ? payload.puntos.slice(0, 250) : [];
  const pines = Array.isArray(payload?.pines) ? payload.pines.slice(0, 80) : [];

  await db
    .prepare(
      `INSERT INTO volanteo_routes (id, tenant_id, fecha, sede, objetivo, volantes, afiches, distancia_m, duracion_s, puntos_json, pines_json, notas)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(tenant_id, id) DO UPDATE SET
         fecha = excluded.fecha, sede = excluded.sede, objetivo = excluded.objetivo,
         volantes = excluded.volantes, afiches = excluded.afiches,
         distancia_m = excluded.distancia_m, duracion_s = excluded.duracion_s,
         puntos_json = excluded.puntos_json, pines_json = excluded.pines_json, notas = excluded.notas`
    )
    .bind(
      id,
      user.id,
      cleanText(payload?.fecha || todayIso(user.timezone)),
      cleanText(payload?.sede || 'Sede Principal'),
      objetivo,
      Math.max(0, Math.round(Number(payload?.volantes || 0))),
      Math.max(0, Math.round(Number(payload?.afiches || 0))),
      Math.max(0, Math.round(Number(payload?.distanciaM || 0))),
      Math.max(0, Math.round(Number(payload?.duracionS || 0))),
      JSON.stringify(puntos),
      JSON.stringify(pines),
      cleanText(payload?.notas || '')
    )
    .run();

  await refreshTenantRollup(db, user);
  const all = await getVolanteoData(db, user);
  return { ok: true, data: { route: all.data.routes[0], totalRoutes: all.data.routes.length } };
}

export async function getVolanteoAnalytics(db, user, payload) {
  const windowDays = Math.min(90, Math.max(1, Number(payload?.windowDays || 14)));
  const routes = (await getVolanteoData(db, user)).data.routes;
  const trials = (await db.prepare('SELECT sede_scelta, stato FROM trials WHERE tenant_id = ?').bind(user.id).all())?.results || [];
  const totalVolantes = routes.reduce((acc, r) => acc + r.volantes, 0);
  const totalAfiches = routes.reduce((acc, r) => acc + r.afiches, 0);
  return {
    ok: true,
    data: {
      windowDays,
      summary: {
        totalRoutes: routes.length,
        totalVolantes,
        totalAfiches,
        totalTrials: trials.length,
        convertedTrials: trials.filter((t) => {
          const st = String(t.stato).toLowerCase();
          return st.includes('iscrit') || st.includes('inscript');
        }).length
      },
      bySede: [],
      routeImpact: routes.slice(0, 10).map((r) => ({ id: r.id, fecha: r.fecha, objetivo: r.objetivo, volantes: r.volantes, trialsInWindow: 0 })),
      updatedAt: nowFormatted(user.timezone)
    }
  };
}

export async function getHoyData(db, user) {
  const groups = await getTenantGroups(db, user.id);
  const sugId = suggestGroupId(groups);
  const grp = groups.find((g) => g.id === sugId) || null;
  const caja = (await getCajaData(db, user)).data;
  const exam = (await getExamenData(db, user)).data;
  const trialsRow = await db.prepare('SELECT COUNT(*) AS cnt FROM trials WHERE tenant_id = ? AND LOWER(stato) IN ("reservada", "prenotata")').bind(user.id).first();

  const today = todayIso(user.timezone);
  const students = (
    await db
      .prepare("SELECT id, cognome_nome, sede, stato, fecha_nacimiento, cellulare FROM students WHERE tenant_id = ? AND LOWER(stato) NOT IN ('baja', 'inactivo', 'inattivo')")
      .bind(user.id)
      .all()
  )?.results || [];

  const birthdaysMonth = buildBirthdaysMonth(students, today);
  const birthdaysToday = birthdaysMonth
    .filter((b) => b.isToday)
    .map((b) => ({ id: b.id, nome: b.nome, sede: b.sede, eta: b.eta, cellulare: b.cellulare }));

  return {
    ok: true,
    data: {
      serverDate: today,
      suggestedGroup: grp ? { id: grp.id, label: grp.label, sede: grp.sede } : null,
      birthdaysToday,
      birthdaysMonth,
      calendarToday: [],
      cajaResumen: {
        totalDisponible: caja.totalDisponible,
        cuentas: caja.cuentas
      },
      cuotasCounts: {
        vencidos: caja.cuotasAlertas.vencidos.length,
        esteMes: caja.cuotasAlertas.esteMes.length,
        proximoMes: caja.cuotasAlertas.proximoMes.length
      },
      pendingTrialsCount: Number(trialsRow?.cnt || 0),
      nextExamen: exam?.evento
        ? {
            fecha: exam.evento.fecha,
            evento: exam.evento.evento,
            sede: exam.evento.sede,
            pagados: exam.totales.pagados,
            totalCandidatos: exam.totales.totalCandidatos
          }
        : null
    }
  };
}

export async function getDescendantIds(db, rootId) {
  const rows = (
    await db
      .prepare(
        `WITH RECURSIVE tree(id) AS (
           SELECT id FROM users WHERE superior_id = ?
           UNION ALL
           SELECT u.id FROM users u JOIN tree t ON u.superior_id = t.id
         )
         SELECT id FROM tree`
      )
      .bind(rootId)
      .all()
  )?.results || [];
  return rows.map((r) => r.id).filter(Boolean);
}

async function canManageTarget(db, user, target) {
  if (!user || !target) return false;
  if (user.role === 'master') return true;
  if (target.superior_id === user.id) return true;
  const descIds = await getDescendantIds(db, user.id);
  return descIds.includes(target.id);
}

export async function getMendozaNetworkData(db, user) {
  if (user.role !== 'director_line' && user.role !== 'master') {
    return { ok: false, errorCode: 'FORBIDDEN', error: 'Acceso reservado para Dirección de Línea o Maestro.' };
  }

  const isMaster = user.role === 'master';
  const descIds = isMaster ? [] : await getDescendantIds(db, user.id);
  const placeholders = descIds.map(() => '?').join(',');

  // Asegurar rollup inicial automático para subordinados sin snapshot aún
  const subUsers = isMaster
    ? (await db.prepare('SELECT * FROM users WHERE id != ? AND status = "Activo"').bind(user.id).all())?.results || []
    : descIds.length
      ? (await db.prepare(`SELECT * FROM users WHERE id IN (${placeholders}) AND status = "Activo"`).bind(...descIds).all())?.results || []
      : [];

  for (const su of subUsers) {
    const hasRollup = await db.prepare('SELECT tenant_id FROM network_rollups WHERE tenant_id = ?').bind(su.id).first();
    if (!hasRollup) {
      await refreshTenantRollup(db, su);
      const suExam = await db.prepare('SELECT * FROM exams WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 1').bind(su.id).first();
      if (suExam) {
        const suCands = (await db.prepare('SELECT * FROM exam_candidates WHERE tenant_id = ? AND exam_id = ?').bind(su.id, suExam.id).all())?.results || [];
        await syncExamToNetworkEvents(db, suExam, suCands, su);
      }
    }
  }

  const rollups = isMaster
    ? (await db.prepare('SELECT * FROM network_rollups ORDER BY dan_rank DESC, display_name ASC').all())?.results || []
    : descIds.length
      ? (await db.prepare(`SELECT * FROM network_rollups WHERE tenant_id IN (${placeholders}) ORDER BY dan_rank DESC, display_name ASC`).bind(...descIds).all())?.results || []
      : [];

  const events = isMaster
    ? (await db.prepare('SELECT * FROM network_events ORDER BY fecha DESC LIMIT 50').all())?.results || []
    : descIds.length
      ? (await db.prepare(`SELECT * FROM network_events WHERE tenant_id IN (${placeholders}) ORDER BY fecha DESC LIMIT 50`).bind(...descIds).all())?.results || []
      : [];

  const usersList = isMaster
    ? (await db.prepare('SELECT id, login_handle, public_slug, display_name, role, dan_rank, superior_id, status, sedes_note, currency, currency_symbol, billing_exempt, subscription_status, paid_until, plan_code, billing_notes FROM users WHERE id != ? ORDER BY dan_rank DESC, display_name ASC').bind(user.id).all())?.results || []
    : descIds.length
      ? (await db.prepare(`SELECT id, login_handle, public_slug, display_name, role, dan_rank, superior_id, status, sedes_note, currency, currency_symbol, billing_exempt, subscription_status, paid_until, plan_code, billing_notes FROM users WHERE id IN (${placeholders}) ORDER BY dan_rank DESC, display_name ASC`).bind(...descIds).all())?.results || []
      : [];

  const handleMap = new Map(
    usersList.map((u) => [
      u.id,
      {
        loginHandle: u.login_handle || u.id,
        publicSlug: u.public_slug || u.id,
        role: u.role,
        superiorId: u.superior_id || null,
        currency: u.currency || 'ARS',
        currencySymbol: u.currency_symbol || '$',
        subscription: computeSubscriptionState(u)
      }
    ])
  );
  const inviteCode = await ensureInviteCode(db, user);

  let totalArgAlumnos = 0;
  let totalArgSedes = 0;
  const liveInstructors = rollups.map((r) => {
    totalArgAlumnos += Number(r.active_students || 0);
    totalArgSedes += Number(r.sedes_count || 0);
    const hm = handleMap.get(r.tenant_id) || {
      loginHandle: r.tenant_id,
      publicSlug: r.tenant_id,
      role: 'instructor_ar',
      superiorId: r.superior_id || null,
      currency: 'ARS',
      currencySymbol: '$',
      subscription: computeSubscriptionState({ role: 'instructor_ar' })
    };
    return {
      userId: r.tenant_id,
      loginHandle: hm.loginHandle,
      publicSlug: hm.publicSlug,
      role: hm.role,
      superiorId: hm.superiorId,
      currency: hm.currency,
      currencySymbol: hm.currencySymbol,
      subscription: hm.subscription,
      nombre: r.display_name,
      gradoDan: Number(r.dan_rank || 1),
      sedesCount: Number(r.sedes_count || 0),
      turnosCount: Number(r.turnos_count || 0),
      activosCount: Number(r.active_students || 0),
      declaredStudentsTotal: Number(r.declared_students_total || 0),
      declaredStudentsKids: Number(r.declared_students_kids || 0),
      declaredStudentsAdults: Number(r.declared_students_adults || 0),
      localidad: r.localidad || '',
      phone: r.phone || '',
      asistenciaMesPct: Number(r.attendance_month_pct || 0),
      alertasCuotaCount: Number(r.fee_alerts_count || 0),
      lowAttendanceAlerts: Number(r.low_attendance_alerts || 0),
      pruebasMesCount: Number(r.trials_month_count || 0),
      volanteoMes: Number(r.volanteo_flyers_month || 0),
      ultimaActividad: r.last_activity,
      updatedAt: r.updated_at
    };
  });

  let totalDevengadoARS = 0;
  let saldoPendienteARS = 0;
  const liqEventos = events.map((ev) => {
    const comSup = Number(ev.superior_commission_ars || 0);
    totalDevengadoARS += comSup;
    if (!String(ev.estado).toLowerCase().includes('pag')) saldoPendienteARS += comSup;
    return {
      id: ev.id,
      fecha: ev.fecha,
      tipo: ev.tipo,
      evento: ev.evento,
      instructor: ev.instructor_name,
      gradoDan: Number(ev.grado_dan || 1),
      cantidad: Number(ev.cantidad || 0),
      libres: Number(ev.libres || 0),
      comisionables: Number(ev.comisionables || 0),
      detalle: ev.detalle,
      comision: comSup,
      estado: ev.estado
    };
  });

  const visibleTariffs = await getVisibleTariffsForUser(db, user);

  return {
    ok: true,
    data: {
      updatedAt: nowFormatted(user.timezone),
      inviteCode,
      canManageBilling: isBillingAdmin(user),
      billingInstructions: isBillingAdmin(user) ? user.billing_instructions || '' : '',
      totalArgAlumnos,
      totalArgSedes,
      liveInstructors,
      mendoza: liveInstructors.map((i) => ({
        instructor: `${i.nombre} (${i.gradoDan}° Dan)`,
        sedes: i.sedesCount,
        allievi: i.activosCount,
        examenes: `${i.asistenciaMesPct}% asist.`,
        focus: `Alertas cuota: ${i.alertasCuotaCount} · Pruebas mes: ${i.pruebasMesCount}`
      })),
      mendozaLiq: {
        saldoPendienteARS,
        totalDevengadoARS,
        eventos: liqEventos,
        informativos: []
      },
      manageableInstructors: usersList.map((u) => ({
        userId: u.id,
        loginHandle: u.login_handle || u.id,
        publicSlug: u.public_slug || u.id,
        displayName: u.display_name,
        role: u.role,
        superiorId: u.superior_id || null,
        currency: u.currency || 'ARS',
        currencySymbol: u.currency_symbol || '$',
        danRank: Number(u.dan_rank || 1),
        status: u.status,
        sedesNote: u.sedes_note,
        subscription: computeSubscriptionState(u)
      })),
      visibleTariffs
    }
  };
}

export async function getRedGlobalData(db, user) {
  if (user.role !== 'master') {
    return {
      ok: false,
      errorCode: 'FORBIDDEN',
      error: 'Acceso exclusivo para el Maestro de la escuela.'
    };
  }
  const snapshots = (await db.prepare('SELECT * FROM international_snapshots ORDER BY region_key ASC').all())?.results || [];
  const net = (await getMendozaNetworkData(db, user)).data;

  return {
    ok: true,
    data: {
      updatedAt: nowFormatted(user.timezone),
      saludoFormal: 'Bienvenido, Sabomnim Emanuel Fernández. Aquí tiene el estado consolidado de su escuela.',
      censoGlobal: snapshots.map((s) => ({
        regionKey: s.region_key,
        responsable: s.responsable,
        pais: s.pais,
        sedes: Number(s.sedes || 0),
        activos: Number(s.activos || 0),
        kids: Number(s.kids || 0),
        adultos: Number(s.adultos || 0),
        instructores: Number(s.instructores || 0),
        notas: s.notas,
        updatedAt: s.updated_at
      })),
      liveInstructors: net.liveInstructors,
      mendozaLiq: net.mendozaLiq,
      visibleTariffs: net.visibleTariffs,
      canManageBilling: isBillingAdmin(user)
    }
  };
}

export async function adminCreateInstructor(db, user, payload) {
  if (user.role !== 'director_line' && user.role !== 'master') {
    return { ok: false, errorCode: 'FORBIDDEN', error: 'Sin permisos para crear instructores.' };
  }
  const userId = normalizeHandle(payload?.userId);
  const displayName = cleanText(payload?.displayName);
  const danRank = Math.min(6, Math.max(1, Math.round(Number(payload?.danRank || 1))));
  const pin = String(payload?.pin || '').trim();
  const sedeInicial = cleanText(payload?.sede || 'Sede Principal');
  const turnoInicial = cleanText(payload?.turnoLabel || `${sedeInicial} · Turno Inicial 19:00`);
  const reg = resolveRegionPreset(payload?.region, user);
  const hasSubLine = Boolean(payload?.hasSubLine);
  const newRole = hasSubLine ? 'director_line' : 'instructor_ar';
  const newInviteCode = hasSubLine ? randomHex(8) : null;
  const courtesy = payload?.billingExempt === true && isBillingAdmin(user);
  const formalAddress = resolveFormalAddress(danRank, displayName);
  const rawCuota = payload?.cuotaDefault;
  const cuotaDefault = Math.max(
    0,
    Math.round(Number(rawCuota !== undefined && rawCuota !== '' ? rawCuota : reg.defaultCuota))
  );

  if (!userId || !displayName || !/^\d{4,6}$/.test(pin)) {
    return {
      ok: false,
      errorCode: 'VALIDATION_ERROR',
      error: 'Ingresá Usuario ID válido (>=3 caracteres), nombre completo y PIN de 4 a 6 dígitos.'
    };
  }
  if (user.role !== 'master' && danRank >= Number(user.dan_rank || 5)) {
    return {
      ok: false,
      errorCode: 'VALIDATION_ERROR',
      error: 'El grado Dan asignado debe ser inferior al de su director de línea.'
    };
  }

  const existing = await db
    .prepare('SELECT id FROM users WHERE id = ? OR login_handle = ? OR public_slug = ? LIMIT 1')
    .bind(userId, userId, userId)
    .first();
  const existingRedirect = await db
    .prepare('SELECT tenant_id FROM slug_redirects WHERE old_slug = ? LIMIT 1')
    .bind(userId)
    .first();
  if (existing || existingRedirect) {
    return { ok: false, errorCode: 'CONFLICT', error: `El usuario "${userId}" ya existe.` };
  }

  const { salt, hash } = await hashPinWithSalt(pin);
  const prefix = `${userId.slice(0, 4).toUpperCase()}-`;
  await db
    .prepare(
      `INSERT INTO users (
        id, login_handle, public_slug, display_name, role, dan_rank, superior_id, invite_code, formal_address, locale, currency, currency_symbol,
        student_id_prefix, timezone, pin_salt, pin_hash, status, ai_quota_day, sedes_note, cuota_default_ars,
        billing_exempt, subscription_status, paid_until, plan_code, trial_used
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Activo', 50, ?, ?, ?, ?, ?, ?, 0)`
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
      sedeInicial,
      cuotaDefault,
      courtesy ? 1 : 0,
      courtesy ? 'active' : 'trial',
      courtesy ? '' : addDaysIso(new Date().toISOString().slice(0, 10), EXPRESS_TRIAL_DAYS),
      courtesy ? 'exempt' : PLAN_CODE_DEFAULT
    )
    .run();

  const dojangId = `DOJ_${randomHex(3)}`;
  await db
    .prepare('INSERT INTO dojangs (id, tenant_id, nombre, active) VALUES (?, ?, ?, 1)')
    .bind(dojangId, userId, sedeInicial)
    .run();

  const groupId = `${userId.slice(0, 4).toUpperCase()}_INIT`;
  await db
    .prepare('INSERT INTO groups_turnos (id, tenant_id, label, sede, days_json, schedule_time, active, dojang_id) VALUES (?, ?, ?, ?, "[1,3]", "19:00", 1, ?)')
    .bind(groupId, userId, turnoInicial, sedeInicial, dojangId)
    .run();

  for (const acc of reg.defaultAccounts) {
    await db
      .prepare('INSERT INTO caja_accounts (tenant_id, account_name, balance, is_apartado, notes) VALUES (?, ?, 0, 0, "Inicial")')
      .bind(userId, acc)
      .run();
  }

  const createdUser = await db.prepare('SELECT * FROM users WHERE id = ?').bind(userId).first();
  await refreshTenantRollup(db, createdUser);

  return {
    ok: true,
    data: {
      instructor: {
        userId,
        displayName,
        danRank,
        sedeInicial,
        status: 'Activo',
        subscription: computeSubscriptionState(createdUser)
      }
    }
  };
}

export async function adminUpdateInstructor(db, user, payload) {
  if (user.role !== 'director_line' && user.role !== 'master') {
    return { ok: false, errorCode: 'FORBIDDEN', error: 'Sin permisos.' };
  }
  const targetId = String(payload?.userId || '').trim().toLowerCase();
  const target = await db.prepare('SELECT * FROM users WHERE id = ?').bind(targetId).first();
  if (!target) return { ok: false, errorCode: 'NOT_FOUND', error: 'Instructor no encontrado.' };
  if (!(await canManageTarget(db, user, target))) {
    return { ok: false, errorCode: 'FORBIDDEN', error: 'No podés modificar instructores fuera de tu línea.' };
  }

  const nextStatus = payload?.status === 'Pausado' ? 'Pausado' : 'Activo';
  const nextDan = payload?.danRank ? Math.min(6, Math.max(1, Number(payload.danRank))) : Number(target.dan_rank);
  let nextRole = target.role;
  if (target.role !== 'master' && (payload?.role === 'director_line' || payload?.role === 'instructor_ar')) {
    nextRole = payload.role;
  }
  const nextInviteCode =
    nextRole === 'director_line' || nextRole === 'master'
      ? String(target.invite_code || '').trim() || randomHex(8)
      : target.invite_code || null;
  const reg = payload?.region ? resolveRegionPreset(payload.region, target) : resolveRegionPreset(null, target);
  const nextFormal = resolveFormalAddress(nextDan, target.display_name, target.formal_address);

  const hasTierField = payload && Object.prototype.hasOwnProperty.call(payload, 'catalogTier');
  let nextTier = target.catalog_tier !== null && target.catalog_tier !== undefined ? Number(target.catalog_tier) : null;
  if (hasTierField) {
    const rawTier = payload.catalogTier;
    if (rawTier === null || rawTier === '' || Number(rawTier) === 0) {
      nextTier = target.role === 'master' ? 5 : null;
    } else {
      const parsedTier = Math.round(Number(rawTier));
      if (target.role === 'master') {
        if (parsedTier === 5) nextTier = 5;
      } else if ([1, 2, 3].includes(parsedTier)) {
        nextTier = parsedTier;
      }
    }
  }
  await db
    .prepare(
      `UPDATE users SET
         status = ?, dan_rank = ?, role = ?, invite_code = ?, formal_address = ?,
         locale = ?, currency = ?, currency_symbol = ?, timezone = ?,
         catalog_tier = ?, updated_at = datetime("now")
       WHERE id = ?`
    )
    .bind(
      nextStatus,
      nextDan,
      nextRole,
      nextInviteCode,
      nextFormal,
      reg.locale,
      reg.currency,
      reg.currencySymbol,
      reg.timezone,
      nextTier,
      targetId
    )
    .run();

  if (payload?.newPin && /^\d{4,6}$/.test(String(payload.newPin).trim())) {
    const { salt, hash } = await hashPinWithSalt(String(payload.newPin).trim());
    await db.prepare('UPDATE users SET pin_salt = ?, pin_hash = ? WHERE id = ?').bind(salt, hash, targetId).run();
  }

  const updatedUser = await db.prepare('SELECT * FROM users WHERE id = ?').bind(targetId).first();
  await refreshTenantRollup(db, updatedUser);
  return {
    ok: true,
    data: {
      userId: targetId,
      status: nextStatus,
      danRank: nextDan,
      role: nextRole,
      currency: reg.currency
    }
  };
}

export async function getTorneoData(db, user) {
  let torneo = await db
    .prepare('SELECT * FROM tournaments WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 1')
    .bind(user.id)
    .first();

  if (!torneo) {
    const newId = `TOR-${user.id.toUpperCase()}-${new Date().getFullYear()}`;
    await db
      .prepare(
        'INSERT INTO tournaments (id, tenant_id, fecha, nombre, sede, estado, tarifa_inscripcion, scadenza, note_pubbliche) VALUES (?, ?, ?, "Torneo Provincial ITFU", "Mendoza", "Abierto", 0, "", "Presentarse con Dobok reglamentario y protecciones.")'
      )
      .bind(newId, user.id, todayIso(user.timezone))
      .run();
    torneo = await db.prepare('SELECT * FROM tournaments WHERE tenant_id = ? AND id = ?').bind(user.id, newId).first();
  }

  const rows =
    (
      await db
        .prepare('SELECT * FROM tournament_entries WHERE tenant_id = ? AND tournament_id = ? ORDER BY created_at DESC')
        .bind(user.id, torneo.id)
        .all()
    )?.results || [];

  const totalInscriptos = rows.length;
  const pagados = rows.filter((r) => r.pagado === 'SÍ').length;
  const tulCount = rows.filter((r) => Number(r.modalidad_tul) === 1).length;
  const luchaCount = rows.filter((r) => Number(r.modalidad_lucha) === 1).length;

  return {
    ok: true,
    data: {
      torneo: {
        id: torneo.id,
        fecha: torneo.fecha,
        nombre: torneo.nombre,
        sede: torneo.sede,
        estado: torneo.estado,
        tarifaInscripcion: Number(torneo.tarifa_inscripcion || 0),
        scadenza: torneo.scadenza,
        notePubbliche: torneo.note_pubbliche
      },
      totales: {
        totalInscriptos,
        pagados,
        pendientes: Math.max(0, totalInscriptos - pagados),
        tulCount,
        luchaCount
      },
      inscriptos: rows.map((r) => ({
        id: r.id,
        tournamentId: r.tournament_id,
        studentId: r.student_id,
        alumno: r.alumno,
        dni: r.dni,
        fechaNacimiento: r.fecha_nacimiento,
        edad: r.edad,
        grado: r.grado,
        pesoKg: r.peso_kg,
        sede: r.sede,
        telefono: r.telefono,
        email: r.email,
        esMenor: r.es_menor,
        tutor: r.tutor,
        modalidadTul: Number(r.modalidad_tul) === 1,
        modalidadLucha: Number(r.modalidad_lucha) === 1,
        pagado: r.pagado,
        notas: r.notas,
        createdAt: r.created_at
      }))
    }
  };
}

export async function torneoUpdateConfig(db, user, payload) {
  const cur = await getTorneoData(db, user);
  const t = cur.data.torneo;
  await db
    .prepare(
      'UPDATE tournaments SET nombre = ?, fecha = ?, sede = ?, estado = ?, tarifa_inscripcion = ?, scadenza = ?, note_pubbliche = ? WHERE tenant_id = ? AND id = ?'
    )
    .bind(
      cleanText(payload?.nombre || t.nombre),
      cleanText(payload?.fecha || t.fecha),
      cleanText(payload?.sede || t.sede),
      cleanText(payload?.estado || t.estado),
      Math.max(0, Math.round(Number(payload?.tarifaInscripcion ?? t.tarifaInscripcion))),
      cleanText(payload?.scadenza ?? t.scadenza),
      cleanText(payload?.notePubbliche ?? t.notePubbliche),
      user.id,
      t.id
    )
    .run();
  return getTorneoData(db, user);
}

export async function torneoUpdateEntry(db, user, payload) {
  const id = cleanText(payload?.id);
  if (!id) return { ok: false, errorCode: 'VALIDATION_ERROR', error: 'Falta id de inscripto al torneo.' };
  const row = await db.prepare('SELECT * FROM tournament_entries WHERE tenant_id = ? AND id = ?').bind(user.id, id).first();
  if (!row) return { ok: false, errorCode: 'NOT_FOUND', error: 'Inscripto no encontrado.' };

  if (payload?.delete === true) {
    await db.prepare('DELETE FROM tournament_entries WHERE tenant_id = ? AND id = ?').bind(user.id, id).run();
    return getTorneoData(db, user);
  }

  const pagado = payload?.pagado !== undefined ? (payload.pagado === 'SÍ' || payload.pagado === true ? 'SÍ' : 'NO') : row.pagado;
  const tul = payload?.modalidadTul !== undefined ? (payload.modalidadTul ? 1 : 0) : Number(row.modalidad_tul);
  const lucha = payload?.modalidadLucha !== undefined ? (payload.modalidadLucha ? 1 : 0) : Number(row.modalidad_lucha);
  const notas = payload?.notas !== undefined ? cleanText(payload.notas) : row.notas;

  await db
    .prepare('UPDATE tournament_entries SET pagado = ?, modalidad_tul = ?, modalidad_lucha = ?, notas = ? WHERE tenant_id = ? AND id = ?')
    .bind(pagado, tul, lucha, notas, user.id, id)
    .run();

  return getTorneoData(db, user);
}

function buildTurnoLabel(dojangNombre, rawLabel, scheduleTime) {
  const lbl = cleanText(rawLabel || 'Turno General');
  const sed = cleanText(dojangNombre || 'Sede Principal');
  const timeStr = cleanText(scheduleTime || '');
  const lowLbl = lbl.toLowerCase();
  const lowSed = sed.toLowerCase();
  let base = lowLbl.includes(lowSed) ? lbl : `${sed} · ${lbl}`;
  if (timeStr && !base.includes(timeStr)) {
    base = `${base} ${timeStr}`;
  }
  return base;
}

function sanitizeDojangLogoUri(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (s.length > 120000 || !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(s)) {
    throw new Error('El logo del salón debe ser PNG, JPG o WebP liviano (máx. 80 KB).');
  }
  return s;
}

function sanitizeDojangLogoBg(raw) {
  const v = String(raw || '').trim().toLowerCase();
  return v === 'light' || v === 'dark' ? v : 'auto';
}

export async function syncInstructorDojangsAndGroups(db, userId, dojangsInput) {
  const list = Array.isArray(dojangsInput) ? dojangsInput : [];
  const existingRows = (
    await db
      .prepare('SELECT id, logo_data_uri, logo_bg FROM dojangs WHERE tenant_id = ?')
      .bind(userId)
      .all()
  )?.results || [];
  const existingLogos = new Map(
    existingRows.map((r) => [r.id, { logoDataUri: r.logo_data_uri || '', logoBg: r.logo_bg || 'auto' }])
  );

  const normalized = [];
  for (const d of list) {
    const nombre = cleanText(d?.nombre);
    if (!nombre) continue;
    const rawTurnos = Array.isArray(d?.turnos) ? d.turnos : [];
    const turnos = rawTurnos
      .map((t) => ({
        id: cleanText(t?.id || ''),
        label: cleanText(t?.label || ''),
        scheduleTime: cleanText(t?.scheduleTime || ''),
        days: Array.isArray(t?.days) && t.days.length ? t.days.map(Number).filter((n) => n >= 0 && n <= 6) : [1, 3]
      }))
      .filter((t) => t.label);
    if (!turnos.length) {
      turnos.push({ id: '', label: 'Turno Único', scheduleTime: '19:00', days: [1, 3] });
    }
    const dojId = cleanText(d?.id || '');
    const prevLogo = dojId ? existingLogos.get(dojId) : null;
    const logoDataUri = d?.logoDataUri === undefined
      ? (prevLogo?.logoDataUri || '')
      : sanitizeDojangLogoUri(d.logoDataUri);
    const logoBg = d?.logoBg === undefined
      ? (prevLogo?.logoBg || 'auto')
      : sanitizeDojangLogoBg(d.logoBg);
    normalized.push({
      id: dojId,
      nombre,
      direccion: cleanText(d?.direccion || ''),
      localidad: cleanText(d?.localidad || ''),
      condicionSalon: cleanText(d?.condicionSalon || ''),
      contactoSalon: cleanText(d?.contactoSalon || ''),
      notas: cleanText(d?.notas || ''),
      logoDataUri,
      logoBg,
      turnos
    });
  }

  if (!normalized.length) {
    throw new Error('Debe cargar al menos 1 salón / Dojang con su nombre y un turno.');
  }

  await db.prepare('UPDATE dojangs SET active = 0, updated_at = datetime("now") WHERE tenant_id = ?').bind(userId).run();
  await db.prepare('UPDATE groups_turnos SET active = 0 WHERE tenant_id = ?').bind(userId).run();

  let turnosCount = 0;
  const sedes = [];

  for (let i = 0; i < normalized.length; i++) {
    const d = normalized[i];
    const dojangId = d.id || `DOJ_${randomHex(4)}`;
    sedes.push(d.nombre);
    await db
      .prepare(
        `INSERT INTO dojangs (id, tenant_id, nombre, direccion, localidad, condicion_salon, contacto_salon, notas, logo_data_uri, logo_bg, active, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, datetime('now'))
         ON CONFLICT(tenant_id, id) DO UPDATE SET
           nombre = excluded.nombre,
           direccion = excluded.direccion,
           localidad = excluded.localidad,
           condicion_salon = excluded.condicion_salon,
           contacto_salon = excluded.contacto_salon,
           notas = excluded.notas,
           logo_data_uri = excluded.logo_data_uri,
           logo_bg = excluded.logo_bg,
           active = 1,
           updated_at = datetime('now')`
      )
      .bind(dojangId, userId, d.nombre, d.direccion, d.localidad, d.condicionSalon, d.contactoSalon, d.notas, d.logoDataUri, d.logoBg)
      .run();

    for (let j = 0; j < d.turnos.length; j++) {
      const t = d.turnos[j];
      const prefix = d.nombre.replace(/[^A-Za-z0-9]/g, '').slice(0, 4).toUpperCase() || 'DOJ';
      const groupId = t.id || `${prefix}_${randomHex(3).toUpperCase()}`;
      const fullLabel = buildTurnoLabel(d.nombre, t.label, t.scheduleTime);
      await db
        .prepare(
          `INSERT INTO groups_turnos (id, tenant_id, label, sede, days_json, schedule_time, active, dojang_id)
           VALUES (?, ?, ?, ?, ?, ?, 1, ?)
           ON CONFLICT(tenant_id, id) DO UPDATE SET
             label = excluded.label,
             sede = excluded.sede,
             days_json = excluded.days_json,
             schedule_time = excluded.schedule_time,
             active = 1,
             dojang_id = excluded.dojang_id`
        )
        .bind(groupId, userId, fullLabel, d.nombre, JSON.stringify(t.days.length ? t.days : [1, 3]), t.scheduleTime, dojangId)
        .run();
      turnosCount++;
    }
  }

  await db
    .prepare('UPDATE users SET sedes_note = ?, updated_at = datetime("now") WHERE id = ?')
    .bind(sedes.join(', '), userId)
    .run();

  return { dojangsCount: normalized.length, turnosCount, sedes };
}

export async function readDojangsWithTurnos(db, tenantId) {
  const dojangRows = (
    await db
      .prepare('SELECT * FROM dojangs WHERE tenant_id = ? AND active = 1 ORDER BY created_at ASC, nombre ASC')
      .bind(tenantId)
      .all()
  )?.results || [];

  const groupRows = (
    await db
      .prepare('SELECT * FROM groups_turnos WHERE tenant_id = ? AND active = 1 ORDER BY sede ASC, label ASC')
      .bind(tenantId)
      .all()
  )?.results || [];

  const byDojangId = new Map();
  const byNombre = new Map();
  const list = [];

  for (const d of dojangRows) {
    const item = {
      id: d.id,
      nombre: d.nombre,
      direccion: d.direccion || '',
      localidad: d.localidad || '',
      condicionSalon: d.condicion_salon || '',
      contactoSalon: d.contacto_salon || '',
      notas: d.notas || '',
      logoDataUri: d.logo_data_uri || '',
      logoBg: d.logo_bg || 'auto',
      turnos: []
    };
    list.push(item);
    byDojangId.set(d.id, item);
    byNombre.set(String(d.nombre || '').toLowerCase(), item);
  }

  for (const g of groupRows) {
    let target = (g.dojang_id && byDojangId.get(g.dojang_id)) || byNombre.get(String(g.sede || '').toLowerCase());
    if (!target) {
      target = {
        id: g.dojang_id || '',
        nombre: g.sede || 'Sede Principal',
        direccion: '',
        localidad: '',
        condicionSalon: '',
        contactoSalon: '',
        notas: '',
        turnos: []
      };
      list.push(target);
      byNombre.set(String(target.nombre).toLowerCase(), target);
    }
    let days = [1, 3];
    try {
      days = JSON.parse(g.days_json || '[1,3]');
    } catch (_) {}
    target.turnos.push({
      id: g.id,
      label: g.label,
      scheduleTime: g.schedule_time || '',
      days
    });
  }

  return list;
}

export async function getProfileFresh(db, user, env = null) {
  const fresh = (await db.prepare('SELECT * FROM users WHERE id = ?').bind(user.id).first()) || user;
  const profile = await buildUserProfile(db, fresh, env);
  return { ok: true, data: { profile, ...(user?.expires_at ? { expiresAt: user.expires_at } : {}) } };
}

export async function getMyDojangConfig(db, user) {
  const fresh = (await db.prepare('SELECT * FROM users WHERE id = ?').bind(user.id).first()) || user;
  const dojangs = await readDojangsWithTurnos(db, user.id);
  return {
    ok: true,
    data: {
      userId: fresh.id,
      displayName: fresh.display_name,
      danRank: Number(fresh.dan_rank || 1),
      phone: fresh.phone || '',
      email: fresh.email || '',
      dni: fresh.dni || '',
      fechaNacimiento: fresh.fecha_nacimiento || '',
      localidad: fresh.localidad || '',
      lastDanExamDate: fresh.last_dan_exam_date || '',
      cuotaDefault: Number(fresh.cuota_default_ars || 35000),
      declaredStudentsKids: Number(fresh.declared_students_kids || 0),
      declaredStudentsAdults: Number(fresh.declared_students_adults || 0),
      declaredStudentsTotal: Number(fresh.declared_students_total || 0),
      onboardingNotes: fresh.onboarding_notes || '',
      legalNoticeText: fresh.legal_notice_text || '',
      currency: fresh.currency || 'ARS',
      currencySymbol: fresh.currency_symbol || '$',
      dojangs
    }
  };
}

export async function saveMyDojangConfig(db, user, payload, env = null) {
  const fresh = (await db.prepare('SELECT * FROM users WHERE id = ?').bind(user.id).first()) || user;
  const displayName = cleanText(payload?.displayName || fresh.display_name);
  if (!displayName) {
    return { ok: false, errorCode: 'VALIDATION_ERROR', error: 'El nombre completo es obligatorio.' };
  }
  const phone = cleanText(payload?.phone ?? fresh.phone ?? '');
  const email = cleanText(payload?.email ?? fresh.email ?? '');
  const dni = cleanText(payload?.dni ?? fresh.dni ?? '');
  const fechaNac = cleanText(payload?.fechaNacimiento ?? fresh.fecha_nacimiento ?? '');
  const localidad = cleanText(payload?.localidad ?? fresh.localidad ?? '');
  const lastDanExamDate = cleanText(payload?.lastDanExamDate ?? fresh.last_dan_exam_date ?? '');
  const cuotaDefault = Math.max(0, Math.round(Number(payload?.cuotaDefault ?? fresh.cuota_default_ars ?? 35000)));
  const kids = Math.max(0, Math.round(Number(payload?.declaredStudentsKids ?? fresh.declared_students_kids ?? 0)));
  const adults = Math.max(0, Math.round(Number(payload?.declaredStudentsAdults ?? fresh.declared_students_adults ?? 0)));
  const totalDeclared =
    payload?.declaredStudentsTotal !== undefined
      ? Math.max(0, Math.round(Number(payload.declaredStudentsTotal || 0))) || kids + adults
      : kids + adults || Number(fresh.declared_students_total || 0);
  const notes = cleanText(payload?.onboardingNotes ?? fresh.onboarding_notes ?? '');
  const legalNoticeText = cleanText(payload?.legalNoticeText ?? fresh.legal_notice_text ?? '');

  await db
    .prepare(
      `UPDATE users SET
         display_name = ?, phone = ?, email = ?, dni = ?, fecha_nacimiento = ?, localidad = ?,
         last_dan_exam_date = ?, cuota_default_ars = ?,
         declared_students_kids = ?, declared_students_adults = ?, declared_students_total = ?,
         onboarding_notes = ?, legal_notice_text = ?, updated_at = datetime('now')
       WHERE id = ?`
    )
    .bind(
      displayName,
      phone,
      email,
      dni,
      fechaNac,
      localidad,
      lastDanExamDate,
      cuotaDefault,
      kids,
      adults,
      totalDeclared,
      notes,
      legalNoticeText,
      user.id
    )
    .run();

  if (Array.isArray(payload?.dojangs)) {
    try {
      await syncInstructorDojangsAndGroups(db, user.id, payload.dojangs);
    } catch (err) {
      return { ok: false, errorCode: 'VALIDATION_ERROR', error: err.message };
    }
  }

  const updatedUser = await db.prepare('SELECT * FROM users WHERE id = ?').bind(user.id).first();
  await refreshTenantRollup(db, updatedUser);
  const profile = await buildUserProfile(db, updatedUser, env);
  const config = (await getMyDojangConfig(db, updatedUser)).data;

  return { ok: true, data: { profile, config } };
}

export async function getPaymentPlansData(db, user) {
  const fresh = (await db.prepare('SELECT * FROM users WHERE id = ?').bind(user.id).first()) || user;
  const dobokPrice = fresh.currency === 'EUR' ? await getDobokCatalogPrice(db, fresh.id) : null;
  const plans = parsePaymentPlans(fresh, dobokPrice);
  const planesActivos = buildCajaPlanesList(plans, fresh);
  return {
    ok: true,
    data: {
      plans,
      planesActivos,
      currency: fresh.currency || 'ARS',
      currencySymbol: fresh.currency_symbol || '$',
      publicSlug: fresh.public_slug || fresh.id
    }
  };
}

export async function savePaymentPlansData(db, user, payload) {
  const fresh = (await db.prepare('SELECT * FROM users WHERE id = ?').bind(user.id).first()) || user;
  const dobokPrice = fresh.currency === 'EUR' ? await getDobokCatalogPrice(db, fresh.id) : null;
  const rawInput = payload?.plans && typeof payload.plans === 'object' ? payload.plans : payload;
  const normalized = normalizePaymentPlansInput(rawInput, fresh, dobokPrice);
  const mensual = normalized.abonos.find((a) => a.codigo === 'MENSUAL');
  const nextCuotaDefault =
    mensual && mensual.precioInd > 0
      ? Math.round(mensual.precioInd)
      : Number(fresh.cuota_default_ars ?? (fresh.currency === 'EUR' ? 50 : 35000));

  await db
    .prepare('UPDATE users SET payment_plans_json = ?, cuota_default_ars = ?, updated_at = datetime("now") WHERE id = ?')
    .bind(JSON.stringify(normalized), nextCuotaDefault, fresh.id)
    .run();

  const updatedUser = { ...fresh, payment_plans_json: JSON.stringify(normalized), cuota_default_ars: nextCuotaDefault };
  return {
    ok: true,
    data: {
      plans: normalized,
      planesActivos: buildCajaPlanesList(normalized, updatedUser),
      cuotaDefault: nextCuotaDefault
    }
  };
}

export async function adminGetInstructorDetail(db, user, payload) {
  if (user.role !== 'director_line' && user.role !== 'master') {
    return { ok: false, errorCode: 'FORBIDDEN', error: 'Sin permisos.' };
  }
  const targetId = String(payload?.userId || '').trim().toLowerCase();
  if (!targetId) return { ok: false, errorCode: 'VALIDATION_ERROR', error: 'Falta userId.' };

  const target = await db.prepare('SELECT * FROM users WHERE id = ?').bind(targetId).first();
  if (!target) return { ok: false, errorCode: 'NOT_FOUND', error: 'Instructor no encontrado.' };
  if (!(await canManageTarget(db, user, target))) {
    return { ok: false, errorCode: 'FORBIDDEN', error: 'No podés ver instructores fuera de tu línea.' };
  }

  const dojangs = await readDojangsWithTurnos(db, targetId);
  const rollup = await db.prepare('SELECT * FROM network_rollups WHERE tenant_id = ?').bind(targetId).first();

  return {
    ok: true,
    data: {
      instructor: {
        userId: target.id,
        loginHandle: target.login_handle || target.id,
        publicSlug: target.public_slug || target.id,
        displayName: target.display_name,
        role: target.role,
        superiorId: target.superior_id || null,
        danRank: Number(target.dan_rank || 1),
        status: target.status,
        currency: target.currency || 'ARS',
        currencySymbol: target.currency_symbol || '$',
        region: target.currency === 'EUR' ? 'ES' : 'AR',
        hasSubLine: target.role === 'director_line',
        phone: target.phone || '',
        email: target.email || '',
        dni: target.dni || '',
        fechaNacimiento: target.fecha_nacimiento || '',
        localidad: target.localidad || '',
        lastDanExamDate: target.last_dan_exam_date || '',
        cuotaDefault: Number(target.cuota_default_ars ?? (target.currency === 'EUR' ? 50 : 35000)),
        catalogTier: resolveEffectiveCatalogTier(target),
        catalogTierOverride: target.catalog_tier !== null && target.catalog_tier !== undefined ? Number(target.catalog_tier) : null,
        declaredStudentsKids: Number(target.declared_students_kids || 0),
        declaredStudentsAdults: Number(target.declared_students_adults || 0),
        declaredStudentsTotal: Number(target.declared_students_total || 0),
        onboardingNotes: target.onboarding_notes || '',
        billingNotes: target.billing_notes || '',
        subscription: computeSubscriptionState(target),
        createdAt: target.created_at,
        updatedAt: target.updated_at
      },
      dojangs,
      rollup: rollup
        ? {
            sedesCount: Number(rollup.sedes_count || 0),
            turnosCount: Number(rollup.turnos_count || 0),
            activeStudents: Number(rollup.active_students || 0),
            attendanceMonthPct: Number(rollup.attendance_month_pct || 0),
            feeAlertsCount: Number(rollup.fee_alerts_count || 0),
            lowAttendanceAlerts: Number(rollup.low_attendance_alerts || 0),
            lastActivity: rollup.last_activity || ''
          }
        : null
    }
  };
}

export async function adminRotateInviteCode(db, user) {
  if (user.role !== 'director_line' && user.role !== 'master') {
    return { ok: false, errorCode: 'FORBIDDEN', error: 'Sin permisos.' };
  }
  const nextCode = randomHex(8);
  await db
    .prepare('UPDATE users SET invite_code = ?, updated_at = datetime("now") WHERE id = ?')
    .bind(nextCode, user.id)
    .run();
  return { ok: true, data: { inviteCode: nextCode } };
}

function addDaysIso(baseIso, days) {
  const dt = new Date(`${baseIso}T00:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

export async function adminUpdateSubscription(db, user, payload) {
  if (!isBillingAdmin(user)) {
    return { ok: false, errorCode: 'FORBIDDEN', error: 'Solo la Dirección de cobros puede modificar suscripciones.' };
  }
  const targetId = String(payload?.userId || '').trim().toLowerCase();
  if (!targetId) return { ok: false, errorCode: 'VALIDATION_ERROR', error: 'Falta userId.' };

  const target = await db.prepare('SELECT * FROM users WHERE id = ?').bind(targetId).first();
  if (!target) return { ok: false, errorCode: 'NOT_FOUND', error: 'Instructor no encontrado.' };
  if (!(await canManageTarget(db, user, target))) {
    return { ok: false, errorCode: 'FORBIDDEN', error: 'No podés modificar cuentas fuera de tu línea.' };
  }
  if (target.role === 'master') {
    return { ok: false, errorCode: 'FORBIDDEN', error: 'No se puede suspender la cuenta de la autoridad de la escuela.' };
  }

  const today = new Date().toISOString().slice(0, 10);
  let nextExempt = payload?.billingExempt !== undefined ? (payload.billingExempt ? 1 : 0) : Number(target.billing_exempt || 0);
  let nextStatus = String(target.subscription_status || 'trial');
  let nextPaidUntil = String(target.paid_until || '');
  let nextPlan = cleanText(payload?.planCode || target.plan_code || PLAN_CODE_DEFAULT);
  const nextNotes = payload?.billingNotes !== undefined ? cleanText(payload.billingNotes) : target.billing_notes || '';
  let manualCredit = null;

  if (payload?.billingExempt === true) {
    nextExempt = 1;
    nextStatus = 'active';
    nextPlan = 'exempt';
  } else if (payload?.extendDays !== undefined && Number(payload.extendDays) > 0) {
    const days = Math.min(366, Math.max(1, Math.round(Number(payload.extendDays))));
    const base = /^\d{4}-\d{2}-\d{2}$/.test(nextPaidUntil) && nextPaidUntil > today ? nextPaidUntil : today;
    nextPaidUntil = addDaysIso(base, days);
    nextStatus = 'active';
    nextExempt = 0;
    if (nextPlan === 'exempt' || nextPlan === 'red_chs') nextPlan = PLAN_CODE_DEFAULT;
    manualCredit = { days, periodEnd: nextPaidUntil };
  } else {
    if (payload?.paidUntil !== undefined) {
      const pu = String(payload.paidUntil || '').trim();
      if (pu && !/^\d{4}-\d{2}-\d{2}$/.test(pu)) {
        return { ok: false, errorCode: 'VALIDATION_ERROR', error: 'Formato de fecha inválido (usar YYYY-MM-DD).' };
      }
      nextPaidUntil = pu;
    }
    if (payload?.status && ['trial', 'active', 'suspended'].includes(String(payload.status))) {
      nextStatus = String(payload.status);
    }
  }

  await db
    .prepare(
      `UPDATE users SET
         billing_exempt = ?, subscription_status = ?, paid_until = ?, plan_code = ?, billing_notes = ?,
         updated_at = datetime('now')
       WHERE id = ?`
    )
    .bind(nextExempt, nextStatus, nextPaidUntil, nextPlan, nextNotes, targetId)
    .run();

  if (manualCredit) {
    const months = Math.max(1, Math.round(manualCredit.days / 30));
    await db
      .prepare(
        `INSERT INTO subscription_payments (tenant_id, source, amount_cents, currency, period_end, external_ref, note, created_by)
         VALUES (?, 'manual', ?, 'EUR', ?, NULL, ?, ?)`
      )
      .bind(targetId, SUBSCRIPTION_PRICE_CENTS * months, manualCredit.periodEnd, cleanText(`Acreditación manual +${manualCredit.days}d`), user.id)
      .run();
  }

  const updated = await db.prepare('SELECT * FROM users WHERE id = ?').bind(targetId).first();
  return {
    ok: true,
    data: {
      userId: targetId,
      subscription: computeSubscriptionState(updated)
    }
  };
}

export async function saveBillingInstructions(db, user, payload) {
  if (!isBillingAdmin(user)) {
    return { ok: false, errorCode: 'FORBIDDEN', error: 'Solo la Dirección de cobros puede editar los datos de cobro.' };
  }
  const instructions = cleanText(payload?.billingInstructions ?? '');
  await db
    .prepare('UPDATE users SET billing_instructions = ?, updated_at = datetime("now") WHERE id = ?')
    .bind(instructions, user.id)
    .run();
  return { ok: true, data: { billingInstructions: instructions } };
}

const FEEDBACK_CATEGORIES = ['Catalogo', 'Formulario', 'Mejora', 'Soporte', 'Otro'];
const FEEDBACK_STATUSES = ['Pendiente', 'En curso', 'Resuelto'];

export async function createFeedbackRequest(db, user, payload) {
  const title = cleanText(payload?.title || '');
  const detail = cleanText(payload?.detail || payload?.message || '');
  if (!title || !detail) {
    return { ok: false, errorCode: 'VALIDATION_ERROR', error: 'Completá el asunto y el detalle del pedido o sugerencia.' };
  }
  const rawCat = cleanText(payload?.category || 'Mejora');
  const category = FEEDBACK_CATEGORIES.includes(rawCat) ? rawCat : 'Otro';
  const id = `FB-${Date.now().toString(36).toUpperCase()}${randomHex(2).toUpperCase()}`;

  await db
    .prepare(
      `INSERT INTO feedback_requests
       (id, tenant_id, user_display_name, category, title, detail, status, admin_reply)
       VALUES (?, ?, ?, ?, ?, ?, 'Pendiente', '')`
    )
    .bind(id, user.id, cleanText(user.display_name || user.id), category, title, detail)
    .run();

  const created = await db.prepare('SELECT * FROM feedback_requests WHERE id = ?').bind(id).first();
  return {
    ok: true,
    data: {
      item: {
        id: created.id,
        tenantId: created.tenant_id,
        userDisplayName: created.user_display_name,
        category: created.category,
        title: created.title,
        detail: created.detail,
        status: created.status,
        adminReply: created.admin_reply || '',
        createdAt: created.created_at,
        updatedAt: created.updated_at
      }
    }
  };
}

export async function getFeedbackRequests(db, user) {
  const isAdminView = user.id === 'pablo';
  const sql = isAdminView
    ? `SELECT f.*, u.localidad, u.currency
       FROM feedback_requests f
       LEFT JOIN users u ON u.id = f.tenant_id
       ORDER BY CASE f.status WHEN 'Pendiente' THEN 0 WHEN 'En curso' THEN 1 ELSE 2 END, f.created_at DESC
       LIMIT 100`
    : `SELECT f.*
       FROM feedback_requests f
       WHERE f.tenant_id = ?
       ORDER BY f.created_at DESC
       LIMIT 50`;

  const rows = isAdminView
    ? (await db.prepare(sql).all())?.results || []
    : (await db.prepare(sql).bind(user.id).all())?.results || [];

  const items = rows.map((r) => ({
    id: r.id,
    tenantId: r.tenant_id,
    userDisplayName: r.user_display_name,
    localidad: r.localidad || '',
    currency: r.currency || '',
    category: r.category,
    title: r.title,
    detail: r.detail,
    status: r.status,
    adminReply: r.admin_reply || '',
    createdAt: r.created_at,
    updatedAt: r.updated_at
  }));

  return {
    ok: true,
    data: {
      isAdminView,
      pendingCount: items.filter((i) => i.status !== 'Resuelto').length,
      items
    }
  };
}

export async function adminUpdateFeedbackRequest(db, user, payload) {
  if (user.id !== 'pablo') {
    return { ok: false, errorCode: 'FORBIDDEN', error: 'Solo el creador de la app puede gestionar el Buzón App.' };
  }
  const id = cleanText(payload?.id || '');
  if (!id) {
    return { ok: false, errorCode: 'VALIDATION_ERROR', error: 'Falta id del pedido.' };
  }
  const existing = await db.prepare('SELECT * FROM feedback_requests WHERE id = ?').bind(id).first();
  if (!existing) {
    return { ok: false, errorCode: 'NOT_FOUND', error: 'Pedido no encontrado.' };
  }
  const rawStatus = cleanText(payload?.status || existing.status);
  const status = FEEDBACK_STATUSES.includes(rawStatus) ? rawStatus : existing.status;
  const adminReply = cleanText(payload?.adminReply ?? existing.admin_reply ?? '');

  await db
    .prepare('UPDATE feedback_requests SET status = ?, admin_reply = ?, updated_at = datetime("now") WHERE id = ?')
    .bind(status, adminReply, id)
    .run();

  return getFeedbackRequests(db, user);
}

const NOTICE_CATEGORIES = ['Novedad', 'Consulta', 'Logística', 'Evento', 'Otro'];
const NOTICE_PRIORITIES = ['baja', 'normal', 'alta'];
const NOTICE_STATUSES = ['Pendiente', 'Leído', 'Resuelto'];

function mapSuperiorNoticeRow(r) {
  return {
    id: r.id,
    instructorId: r.tenant_id,
    tenantId: r.tenant_id,
    instructorName: r.instructor_name,
    superiorId: r.superior_id,
    category: r.category,
    priority: r.priority,
    title: r.title,
    message: r.message,
    status: r.status,
    reply: r.reply || '',
    createdAt: r.created_at,
    updatedAt: r.updated_at
  };
}

export async function createSuperiorNotice(db, user, payload) {
  const usted = user.formal_address === 'usted';
  const title = cleanText(payload?.title || '').slice(0, 140);
  const message = cleanText(payload?.message || payload?.detail || '').slice(0, 1000);
  if (!title || !message) {
    return {
      ok: false,
      errorCode: 'VALIDATION_ERROR',
      error: usted
        ? 'Complete el asunto y el mensaje del aviso.'
        : 'Completá el asunto y el mensaje del aviso.'
    };
  }

  let superiorId = String(user.superior_id || '').trim().toLowerCase();
  if (!superiorId) {
    if (user.role === 'master') {
      return {
        ok: false,
        errorCode: 'VALIDATION_ERROR',
        error: 'Esta cuenta es la autoridad principal y no tiene un superior asignado.'
      };
    }
    const fallbackSup = await db
      .prepare("SELECT id FROM users WHERE id IN ('pablo', 'emanuel') AND status = 'Activo' ORDER BY CASE id WHEN 'pablo' THEN 0 ELSE 1 END LIMIT 1")
      .first();
    superiorId = fallbackSup?.id || '';
  }
  if (!superiorId) {
    return {
      ok: false,
      errorCode: 'VALIDATION_ERROR',
      error: 'No hay un superior asignado para recibir avisos.'
    };
  }

  const rawCat = cleanText(payload?.category || 'Novedad');
  const category = NOTICE_CATEGORIES.includes(rawCat) ? rawCat : 'Novedad';
  const rawPrio = String(payload?.priority || 'normal').trim().toLowerCase();
  const priority = NOTICE_PRIORITIES.includes(rawPrio) ? rawPrio : 'normal';
  const id = `NOT-${Date.now().toString(36).toUpperCase()}${randomHex(2).toUpperCase()}`;

  await db
    .prepare(
      `INSERT INTO superior_notices
       (id, tenant_id, superior_id, instructor_name, category, priority, title, message, status, reply)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Pendiente', '')`
    )
    .bind(
      id,
      user.id,
      superiorId,
      cleanText(user.display_name || user.id),
      category,
      priority,
      title,
      message
    )
    .run();

  const created = await db.prepare('SELECT * FROM superior_notices WHERE id = ?').bind(id).first();
  return {
    ok: true,
    data: {
      item: mapSuperiorNoticeRow(created)
    }
  };
}

export async function getSuperiorNotices(db, user, payload = {}) {
  const limit = Math.min(50, Math.max(1, Math.round(Number(payload?.limit || 30) || 30)));
  const isMaster = user.role === 'master';
  const canManage = isMaster || user.role === 'director_line';

  let superiorName = '';
  if (user.superior_id) {
    const supRow = await db.prepare('SELECT display_name FROM users WHERE id = ?').bind(user.superior_id).first();
    superiorName = supRow?.display_name || user.superior_id;
  }

  const sentRows = (
    await db
      .prepare('SELECT * FROM superior_notices WHERE tenant_id = ? ORDER BY created_at DESC LIMIT ?')
      .bind(user.id, limit)
      .all()
  )?.results || [];
  const sentItems = sentRows.map(mapSuperiorNoticeRow);

  let inboxItems = [];
  let pendingCount = sentItems.filter((i) => i.status === 'Pendiente').length;
  let totalCount = sentItems.length;

  if (canManage) {
    let whereSql = '';
    let whereArgs = [];
    if (isMaster) {
      whereSql = 'tenant_id != ?';
      whereArgs = [user.id];
    } else {
      const descIds = await getDescendantIds(db, user.id);
      if (descIds.length) {
        const placeholders = descIds.map(() => '?').join(',');
        whereSql = `tenant_id != ? AND (superior_id = ? OR tenant_id IN (${placeholders}))`;
        whereArgs = [user.id, user.id, ...descIds];
      } else {
        whereSql = 'tenant_id != ? AND superior_id = ?';
        whereArgs = [user.id, user.id];
      }
    }

    const counts = await db
      .prepare(
        `SELECT COUNT(*) AS total,
                COALESCE(SUM(CASE WHEN status = 'Pendiente' THEN 1 ELSE 0 END), 0) AS pending
         FROM superior_notices
         WHERE ${whereSql}`
      )
      .bind(...whereArgs)
      .first();

    totalCount = Number(counts?.total || 0);
    pendingCount = Number(counts?.pending || 0);

    const rows = (
      await db
        .prepare(
          `SELECT * FROM superior_notices
           WHERE ${whereSql}
           ORDER BY CASE status WHEN 'Pendiente' THEN 0 WHEN 'Leído' THEN 1 ELSE 2 END, created_at DESC
           LIMIT ?`
        )
        .bind(...whereArgs, limit)
        .all()
    )?.results || [];
    inboxItems = rows.map(mapSuperiorNoticeRow);
  }

  return {
    ok: true,
    data: {
      canManage,
      superiorId: user.superior_id || null,
      superiorName,
      pendingCount,
      totalCount,
      items: canManage ? inboxItems : sentItems,
      inboxItems,
      sentItems
    }
  };
}

export async function updateSuperiorNoticeStatus(db, user, payload) {
  const usted = user.formal_address === 'usted';
  const id = cleanText(payload?.id || '');
  if (!id) {
    return { ok: false, errorCode: 'VALIDATION_ERROR', error: 'Falta el identificador del aviso.' };
  }

  const existing = await db.prepare('SELECT * FROM superior_notices WHERE id = ?').bind(id).first();
  if (!existing) {
    return { ok: false, errorCode: 'NOT_FOUND', error: 'Aviso no encontrado.' };
  }

  const isMaster = user.role === 'master';
  const isSelf = existing.tenant_id === user.id;
  let authorized = isMaster && !isSelf;
  if (!authorized && !isSelf && existing.superior_id === user.id) {
    authorized = true;
  }
  if (!authorized && !isSelf && user.role === 'director_line') {
    const descIds = await getDescendantIds(db, user.id);
    if (descIds.includes(existing.tenant_id)) authorized = true;
  }

  if (!authorized) {
    return {
      ok: false,
      errorCode: 'FORBIDDEN',
      error: usted
        ? 'No tiene permisos para actualizar este aviso.'
        : 'No tenés permisos para actualizar este aviso.'
    };
  }

  const rawStatus = payload?.status !== undefined ? cleanText(payload.status) : existing.status;
  if (!NOTICE_STATUSES.includes(rawStatus)) {
    return {
      ok: false,
      errorCode: 'VALIDATION_ERROR',
      error: 'Estado inválido. Use Pendiente, Leído o Resuelto.'
    };
  }

  const reply = cleanText(payload?.reply ?? existing.reply ?? '').slice(0, 1000);
  await db
    .prepare("UPDATE superior_notices SET status = ?, reply = ?, updated_at = datetime('now') WHERE id = ?")
    .bind(rawStatus, reply, id)
    .run();

  const updated = await db.prepare('SELECT * FROM superior_notices WHERE id = ?').bind(id).first();
  const listRes = await getSuperiorNotices(db, user, {});
  return {
    ok: true,
    data: {
      ...listRes.data,
      item: mapSuperiorNoticeRow(updated)
    }
  };
}
