/**
 * Adaptador de CHS Internacional para Red CHS (Worker + D1).
 * Conecta en tiempo real con gas_chs_internacional vía puente autenticado,
 * aislando permisos por usuario y dejando la capa lista para futura migración a D1.
 */

const BRIDGE_TIMEOUT_MS = 20000;

export function isTomasBeneficiary(raw) {
  return /tom[aá]s|espa[nñ]a|barcelona/i.test(String(raw || ''));
}

export function resolveInternacionalAccess(user) {
  if (!user) {
    return {
      allowed: false,
      scope: 'none',
      canSeePabloArg: false,
      canWrite: false,
      defaultActor: ''
    };
  }

  const rawAccess = String(user.internacional_access || '').trim().toLowerCase();
  if (rawAccess === 'full' || user.role === 'master' || user.id === 'pablo') {
    return {
      allowed: true,
      scope: 'full',
      canSeePabloArg: true,
      canWrite: true,
      defaultActor: user.role === 'master' ? 'emanuel' : 'pablo'
    };
  }

  if (rawAccess === 'tomas_scoped' || user.id === 'tomas_martini') {
    return {
      allowed: true,
      scope: 'tomas_scoped',
      canSeePabloArg: false,
      canWrite: true,
      defaultActor: 'tomas'
    };
  }

  return {
    allowed: false,
    scope: 'none',
    canSeePabloArg: false,
    canWrite: false,
    defaultActor: ''
  };
}

function normalizeSaldoArs(obj) {
  return {
    devengado: Number(obj?.devengado || 0),
    pagado: Number(obj?.pagado || 0),
    pendiente: Number(obj?.pendiente || 0),
    notas: String(obj?.notas || '')
  };
}

function normalizeEurChannel(obj) {
  return {
    total: Number(obj?.total || 0),
    pagado: Number(obj?.pagado || 0),
    saldo: Number(obj?.saldo || 0)
  };
}

export function sanitizeInternacionalForAccess(rawData, access) {
  const src = rawData && typeof rawData === 'object' ? rawData : {};
  const canSeePabloArg = Boolean(access?.canSeePabloArg);

  const rawMovs = Array.isArray(src.movimientosArg) ? src.movimientosArg : [];
  const filteredMovs = (canSeePabloArg ? rawMovs : rawMovs.filter((m) => isTomasBeneficiary(m?.beneficiario))).map(
    (m) => ({
      row: m?.row ?? null,
      fecha: String(m?.fecha || ''),
      beneficiario: String(m?.beneficiario || ''),
      concepto: String(m?.concepto || ''),
      aFavor: Number(m?.aFavor || 0),
      pagado: Number(m?.pagado || 0),
      saldo: Number(m?.saldo || 0),
      estado: String(m?.estado || 'Pendiente'),
      notas: String(m?.notas || '')
    })
  );

  const pedidosEuropa = (Array.isArray(src.pedidosEuropa) ? src.pedidosEuropa : []).map((p) => ({
    row: p?.row ?? null,
    fecha: String(p?.fecha || ''),
    responsable: String(p?.responsable || ''),
    proveedor: String(p?.proveedor || ''),
    categoria: String(p?.categoria || 'Otros'),
    detalle: String(p?.detalle || ''),
    estado: String(p?.estado || 'Pedido'),
    total: Number(p?.total || 0),
    pagado: Number(p?.pagado || 0),
    saldo: Number(p?.saldo || 0),
    notas: String(p?.notas || '')
  }));

  const stockLibre = (Array.isArray(src.stockLibre) ? src.stockLibre : []).map((s) => ({
    row: s?.row ?? null,
    pais: String(s?.pais || ''),
    categoria: String(s?.categoria || 'Dobok'),
    item: String(s?.item || ''),
    talle: String(s?.talle || ''),
    cantidad: Number(s?.cantidad || 0),
    origen: String(s?.origen || ''),
    notas: String(s?.notas || '')
  }));

  const paises = (Array.isArray(src.paises) ? src.paises : []).map((c) => ({
    responsable: String(c?.responsable || ''),
    pais: String(c?.pais || ''),
    sedes: Number(c?.sedes || 0),
    activos: Number(c?.activos || 0),
    kids: Number(c?.kids || 0),
    adultos: Number(c?.adultos || 0),
    instructores: Number(c?.instructores || 0)
  }));

  return {
    updatedAt: String(src.updatedAt || ''),
    saldoPablo: canSeePabloArg ? normalizeSaldoArs(src.saldoPablo) : null,
    saldoTomas: normalizeSaldoArs(src.saldoTomas),
    eurEmanuel: normalizeEurChannel(src.eurEmanuel),
    eurProveedor: normalizeEurChannel(src.eurProveedor),
    eurCruces: normalizeEurChannel(src.eurCruces),
    movimientosArg: filteredMovs,
    pedidosEuropa,
    stockLibre,
    paises,
    access: {
      scope: access?.scope || 'none',
      canSeePabloArg,
      canWrite: Boolean(access?.canWrite),
      defaultActor: access?.defaultActor || ''
    }
  };
}

function pendingBridgeMessage(user) {
  return user?.formal_address === 'usted'
    ? 'El tablero CHS Internacional está terminando de vincularse. Intente nuevamente en unos minutos.'
    : 'El tablero CHS Internacional está terminando de vincularse. Intentá de nuevo en unos minutos.';
}

async function callGasInternacionalBridge(env, bridgeAction, payload, reqId, user) {
  const url = String(env?.CHS_INT_BRIDGE_URL || '').trim();
  const secret = String(env?.BRIDGE_SYNC_SECRET || '').trim();
  if (!url || !secret) {
    return {
      ok: false,
      errorCode: 'INT_BRIDGE_PENDING',
      error: pendingBridgeMessage(user)
    };
  }

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timerId = controller ? setTimeout(() => controller.abort(), BRIDGE_TIMEOUT_MS) : null;

  let response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain;charset=utf-8'
      },
      redirect: 'follow',
      signal: controller ? controller.signal : undefined,
      body: JSON.stringify({
        channel: 'bridge_int',
        action: bridgeAction,
        bridgeSecret: secret,
        reqId: String(reqId || ''),
        actor: {
          userId: user.id,
          displayName: user.display_name,
          role: user.role
        },
        payload: payload && typeof payload === 'object' ? payload : {}
      })
    });
  } catch (err) {
    const isAbort = err && err.name === 'AbortError';
    console.error(JSON.stringify({ event: 'int_bridge_network_error', bridgeAction, timeout: Boolean(isAbort) }));
    return {
      ok: false,
      errorCode: 'INT_BRIDGE_UNAVAILABLE',
      error: isAbort
        ? user?.formal_address === 'usted'
          ? 'El tablero internacional tardó en responder. Por favor intente nuevamente.'
          : 'El tablero internacional tardó en responder. Intentá nuevamente.'
        : user?.formal_address === 'usted'
          ? 'No se pudo conectar con el tablero internacional en este momento.'
          : 'No se pudo conectar con el tablero internacional en este momento.'
    };
  } finally {
    if (timerId !== null) clearTimeout(timerId);
  }

  if (!response.ok) {
    console.error(JSON.stringify({ event: 'int_bridge_http_error', bridgeAction, status: response.status }));
    return {
      ok: false,
      errorCode: 'INT_BRIDGE_ERROR',
      error: `No se pudo sincronizar el tablero internacional (HTTP ${response.status}).`
    };
  }

  let parsed = null;
  try {
    parsed = await response.json();
  } catch (_) {
    console.error(JSON.stringify({ event: 'int_bridge_bad_json', bridgeAction }));
    return {
      ok: false,
      errorCode: 'INT_BRIDGE_ERROR',
      error: pendingBridgeMessage(user)
    };
  }

  if (!parsed || !parsed.ok) {
    return {
      ok: false,
      errorCode: String(parsed?.errorCode || 'INT_BRIDGE_ERROR'),
      error: String(parsed?.error || 'Error al consultar el tablero internacional.')
    };
  }

  return { ok: true, data: parsed.data };
}

function forbiddenError(user) {
  return {
    ok: false,
    errorCode: 'FORBIDDEN',
    error:
      user?.formal_address === 'usted'
        ? 'No cuenta con acceso al sector CHS Internacional.'
        : 'No tenés acceso al sector CHS Internacional.'
  };
}

export async function getInternacionalData(db, env, user) {
  const access = resolveInternacionalAccess(user);
  if (!access.allowed) return forbiddenError(user);

  const res = await callGasInternacionalBridge(env, 'BRIDGE_INT_GET', {}, '', user);
  if (!res.ok) return res;

  return {
    ok: true,
    data: sanitizeInternacionalForAccess(res.data, access)
  };
}

export async function addInternacionalArgMovement(db, env, user, payload, reqId = '') {
  const access = resolveInternacionalAccess(user);
  if (!access.allowed || !access.canWrite) return forbiddenError(user);

  const montoAFavor = Math.max(0, Number(payload?.montoAFavor || 0));
  const montoPagado = Math.max(0, Number(payload?.montoPagado || 0));
  const concepto = String(payload?.concepto || '').trim();
  if (!concepto || (montoAFavor <= 0 && montoPagado <= 0)) {
    return {
      ok: false,
      errorCode: 'VALIDATION_ERROR',
      error:
        user?.formal_address === 'usted'
          ? 'Ingrese el concepto y un monto mayor a cero.'
          : 'Ingresá el concepto y un monto mayor a cero.'
    };
  }

  const rawBeneficiario = String(payload?.beneficiario || '').trim().toLowerCase();
  if (!access.canSeePabloArg && rawBeneficiario && (rawBeneficiario === 'pablo' || /pablo|ital/i.test(rawBeneficiario))) {
    return {
      ok: false,
      errorCode: 'FORBIDDEN',
      error: 'Solo puede registrar movimientos sobre su propio saldo ARS.'
    };
  }

  const beneficiario = access.canSeePabloArg
    ? isTomasBeneficiary(rawBeneficiario)
      ? 'tomas'
      : 'pablo'
    : 'tomas';

  const forwardPayload = {
    beneficiario,
    concepto,
    montoAFavor,
    montoPagado,
    estado: String(payload?.estado || (montoPagado > 0 && montoAFavor === 0 ? 'Cobrado' : 'Pendiente')).trim(),
    fecha: String(payload?.fecha || '').trim(),
    notas: String(payload?.notas || '').trim()
  };

  const res = await callGasInternacionalBridge(env, 'BRIDGE_INT_ADD_ARG_MOVEMENT', forwardPayload, reqId, user);
  if (!res.ok) return res;

  const data = res.data && typeof res.data === 'object' ? res.data : {};
  return {
    ok: true,
    data: {
      message: String(data.message || 'Movimiento ARS guardado.'),
      row: data.row ?? null,
      saldoPendiente: Number(data.saldoPendiente || 0),
      ...(data.internacional ? { internacional: sanitizeInternacionalForAccess(data.internacional, access) } : {})
    }
  };
}

function normalizeResponsable(raw, fallbackActor) {
  const clean = String(raw || '').trim().toLowerCase();
  if (/tom[aá]s|espa/i.test(clean)) return 'tomas';
  if (/emanuel|maestro|mendoza/i.test(clean)) return 'emanuel';
  if (/pablo|ital/i.test(clean)) return 'pablo';
  return fallbackActor || 'pablo';
}

export async function addInternacionalPedidoEu(db, env, user, payload, reqId = '') {
  const access = resolveInternacionalAccess(user);
  if (!access.allowed || !access.canWrite) return forbiddenError(user);

  const detalle = String(payload?.detalle || payload?.concepto || '').trim();
  const total = Math.max(0, Number(payload?.total ?? payload?.totalPedido ?? 0));
  const pagado = Math.max(0, Number(payload?.pagado ?? payload?.abonado ?? 0));
  if (!detalle || total <= 0) {
    return {
      ok: false,
      errorCode: 'VALIDATION_ERROR',
      error:
        user?.formal_address === 'usted'
          ? 'Complete el detalle y el total en EUR.'
          : 'Completá detalle y total en EUR.'
    };
  }

  const forwardPayload = {
    responsable: normalizeResponsable(payload?.responsable, access.defaultActor),
    proveedor: String(payload?.proveedor || payload?.canal || 'Proveedor Europeo').trim(),
    categoria: String(payload?.categoria || 'Otros').trim(),
    detalle,
    total,
    pagado,
    estado: String(payload?.estado || 'Pedido').trim(),
    fecha: String(payload?.fecha || '').trim(),
    notas: String(payload?.notas || '').trim()
  };

  const res = await callGasInternacionalBridge(env, 'BRIDGE_INT_ADD_PEDIDO_EU', forwardPayload, reqId, user);
  if (!res.ok) return res;

  const data = res.data && typeof res.data === 'object' ? res.data : {};
  return {
    ok: true,
    data: {
      message: String(data.message || 'Pedido EUR guardado.'),
      row: data.row ?? null,
      ...(data.internacional ? { internacional: sanitizeInternacionalForAccess(data.internacional, access) } : {})
    }
  };
}

export async function updateInternacionalStockEu(db, env, user, payload, reqId = '') {
  const access = resolveInternacionalAccess(user);
  if (!access.allowed || !access.canWrite) return forbiddenError(user);

  const row = Number(payload?.row || 0);
  const item = String(payload?.item || '').trim();
  if (row <= 0 && !item) {
    return {
      ok: false,
      errorCode: 'VALIDATION_ERROR',
      error:
        user?.formal_address === 'usted'
          ? 'Ingrese el nombre del artículo o fila de stock.'
          : 'Ingresá el nombre del artículo o fila de stock.'
    };
  }

  const defaultPais = access.scope === 'tomas_scoped' ? 'España - Barcelona' : 'Italia - Arezzo';
  const forwardPayload = {
    row: row > 0 ? row : 0,
    pais: String(payload?.pais || defaultPais).trim(),
    categoria: String(payload?.categoria || 'Dobok').trim(),
    item,
    talle: String(payload?.talle || '').trim(),
    delta: Number(payload?.delta || 0),
    setAbsolute: payload?.setAbsolute !== null && payload?.setAbsolute !== undefined ? Number(payload.setAbsolute) : null,
    origen: String(payload?.origen || '').trim(),
    notas: String(payload?.notas || '').trim()
  };

  const res = await callGasInternacionalBridge(env, 'BRIDGE_INT_UPDATE_STOCK_EU', forwardPayload, reqId, user);
  if (!res.ok) return res;

  const data = res.data && typeof res.data === 'object' ? res.data : {};
  return {
    ok: true,
    data: {
      message: String(data.message || 'Stock Europa actualizado.'),
      ...(data.internacional ? { internacional: sanitizeInternacionalForAccess(data.internacional, access) } : {})
    }
  };
}
