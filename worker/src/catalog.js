const ALLOWED_CATEGORIES = ['Dobok', 'Indumentaria', 'Protecciones', 'Cinturones', 'Accesorios', 'Libretas'];

const DEFAULT_EU_CATALOG_SEED = [
  {
    id: 'DOBOK_ITFU',
    categoria: 'Dobok',
    subcategoria: 'Uniforme Oficial',
    nombre: 'Dobok Tradicional ITFU + Cinturón',
    variantes: [
      'A probar en el Dojang',
      '0000 (100cm)',
      '000 (110cm)',
      '00 (120cm)',
      '0 (130cm)',
      '1 (140cm)',
      '2 (150cm)',
      '2.5 (155cm)',
      '3 (160cm)',
      '3.5 (165cm)',
      '4 (170cm)',
      '4.5 (175cm)',
      '5 (180cm)',
      '5.5 (185cm)',
      '6 (190cm)',
      '6.5 (195cm)',
      '7 (200cm)'
    ],
    precioPublico: 58,
    notas: 'Uniforme oficial ITFU para entrenamiento y examen (tejido ligero y transpirable). Cinturón incluido.',
    sortOrder: 10
  },
  {
    id: 'FUJI_CASCO',
    categoria: 'Protecciones',
    subcategoria: 'Cabeza · Rojo / Azul',
    nombre: 'Casco de Protección Fujimae',
    variantes: ['A probar en el Dojang', 'XS (<52cm)', 'S (52-55cm)', 'M (55-58cm)', 'L (58-61cm)', 'XL (61-64cm)'],
    precioPublico: 0,
    notas: 'Protección craneal Fujimae. Contorno de cabeza sobre cejas y orejas.',
    sortOrder: 15
  },
  {
    id: 'FUJI_GUANTES',
    categoria: 'Protecciones',
    subcategoria: 'Manos · Rojo / Azul',
    nombre: 'Guantes Taekwon-Do ITF Fujimae',
    variantes: [
      'A probar en el Dojang',
      'XS (16-17cm)',
      'S (17-18cm)',
      'M (18-20cm)',
      'L (20-23cm)',
      'XL (23-25cm)'
    ],
    precioPublico: 0,
    notas: 'Guantillas abiertas Fujimae ITF. Contorno de mano sobre nudillos sin pulgar.',
    sortOrder: 16
  },
  {
    id: 'FUJI_BOTINES',
    categoria: 'Protecciones',
    subcategoria: 'Pies · Rojo / Azul',
    nombre: 'Botines / Protectores de Pie ITF Fujimae',
    variantes: ['A probar en el Dojang', 'S (36-38 EU)', 'M (39-41 EU)', 'L (42-43 EU)', 'XL (44-46 EU)'],
    precioPublico: 0,
    notas: 'Protectores de empeine Fujimae ITF según talle de calzado europeo.',
    sortOrder: 17
  },
  {
    id: 'FUJI_COQUILLA',
    categoria: 'Protecciones',
    subcategoria: 'Protección Pélvica',
    nombre: 'Protector Inguinal / Coquilla Fujimae',
    variantes: [
      'A probar en el Dojang',
      'Hombre · XS',
      'Hombre · S',
      'Hombre · M',
      'Hombre · L',
      'Hombre · XL',
      'Mujer · XS',
      'Mujer · S',
      'Mujer · M',
      'Mujer · L'
    ],
    precioPublico: 0,
    notas: 'Protección inguinal ergonómica Fujimae (modelo masculino y femenino).',
    sortOrder: 18
  },
  {
    id: 'FUJI_PECHO',
    categoria: 'Protecciones',
    subcategoria: 'Protección Torso',
    nombre: 'Protector de Pecho Mujer Fujimae',
    variantes: ['A probar en el Dojang', 'XS', 'S', 'M', 'L'],
    precioPublico: 0,
    notas: 'Top elástico con cazoletas anatómicas protectoras.',
    sortOrder: 19
  },
  {
    id: 'FUJI_BUCAL',
    categoria: 'Protecciones',
    subcategoria: 'Protección Bucal',
    nombre: 'Protector Bucal Termoformable Fujimae',
    variantes: ['Junior (≤11 años)', 'Senior (12+ años)'],
    precioPublico: 0,
    notas: 'Protector bucal moldeable en agua caliente con estuche.',
    sortOrder: 20
  },
  {
    id: 'CINTURON_ITFU',
    categoria: 'Cinturones',
    subcategoria: 'Accesorios Uniforme',
    nombre: 'Cinturón ITFU adicional',
    variantes: ['Blanco', 'Amarillo', 'Verde', 'Azul', 'Rojo', 'Negro (Dan)'],
    precioPublico: 10,
    notas: 'Cinturón oficial ITFU adicional.',
    sortOrder: 25
  }
];

function isLocalEurCatalogUser(user) {
  return Boolean(user && user.currency === 'EUR' && user.role !== 'master');
}

async function ensureTenantEurCatalogSeeded(db, tenantId) {
  const row = await db
    .prepare('SELECT COUNT(*) AS cnt FROM tenant_catalog_items WHERE tenant_id = ?')
    .bind(tenantId)
    .first();
  if (Number(row?.cnt || 0) > 0) return;

  for (const it of DEFAULT_EU_CATALOG_SEED) {
    await db
      .prepare(
        `INSERT OR IGNORE INTO tenant_catalog_items
         (id, tenant_id, categoria, subcategoria, nombre, variantes_json, precio_publico, notas, sort_order, active)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
      )
      .bind(
        it.id,
        tenantId,
        it.categoria,
        it.subcategoria,
        it.nombre,
        JSON.stringify(it.variantes),
        it.precioPublico,
        it.notas,
        it.sortOrder
      )
      .run();
  }
}

function cleanText(v) {
  let s = String(v ?? '').trim();
  if (/^[=+\-@]/.test(s)) s = "'" + s;
  return s;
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

function safeJsonParse(raw, fallback) {
  if (raw && typeof raw === 'object') return raw;
  try {
    return JSON.parse(String(raw || ''));
  } catch (_) {
    return fallback;
  }
}

function slugifyId(text) {
  return String(text || '')
    .toUpperCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 20);
}

export function resolveEffectiveCatalogTier(user) {
  if (user?.role === 'master') {
    return 5;
  }
  const manualTier = Number(user?.catalog_tier);
  if (Number.isInteger(manualTier) && manualTier >= 1 && manualTier <= 3) {
    return manualTier;
  }
  return 1;
}

export function resolveTierPrice(tierPricesRaw, tier) {
  const prices = safeJsonParse(tierPricesRaw, {});
  const t = Math.round(Number(tier || 1));
  if (![1, 2, 3, 5].includes(t)) {
    return { price: null, estimated: false };
  }
  const direct = prices[String(t)];
  if (direct !== null && direct !== undefined && Number.isFinite(Number(direct))) {
    return { price: Math.max(0, Math.round(Number(direct))), estimated: false };
  }
  return { price: null, estimated: false };
}

export async function getCatalogForUser(db, user, opts = {}) {
  const slug = user.public_slug || user.id;

  if (isLocalEurCatalogUser(user)) {
    await ensureTenantEurCatalogSeeded(db, user.id);
    const includeInactive = opts?.includeInactive === true;
    const sql = includeInactive
      ? 'SELECT * FROM tenant_catalog_items WHERE tenant_id = ? ORDER BY sort_order ASC, id ASC'
      : 'SELECT * FROM tenant_catalog_items WHERE tenant_id = ? AND active = 1 ORDER BY sort_order ASC, id ASC';
    const rows = (await db.prepare(sql).bind(user.id).all())?.results || [];
    const items = rows.map((row) => {
      const variantes = safeJsonParse(row.variantes_json, ['Único']);
      const price = row.precio_publico === null || row.precio_publico === undefined ? 0 : Number(row.precio_publico);
      return {
        id: row.id,
        categoria: row.categoria || 'Protecciones',
        subcategoria: row.subcategoria || '',
        nombre: row.nombre,
        variantes: Array.isArray(variantes) && variantes.length ? variantes : ['Único'],
        soloInstructor: false,
        precioPublico: price,
        precioPublicoARS: price,
        miPrecioARS: null,
        miPrecioEstimado: false,
        margenARS: 0,
        notas: row.notas || '',
        vigencia: '',
        sortOrder: Number(row.sort_order || 100),
        active: Number(row.active ?? 1) === 1
      };
    });

    return {
      ok: true,
      data: {
        mode: 'local_eur',
        currency: 'EUR',
        currencySymbol: '€',
        effectiveTier: resolveEffectiveCatalogTier(user),
        tierOverride: null,
        showPublicPrices: Number(user.catalog_show_prices ?? 1) === 1,
        publicCatalogPath: `/f/${encodeURIComponent(slug)}/catalogo`,
        vigencia: '',
        canManageCatalog: false,
        canEditLocalCatalog: true,
        items
      }
    };
  }

  const isMaster = user.role === 'master';
  const canManageCatalog = isMaster || user.id === 'pablo';
  const includeInactive = canManageCatalog && opts?.includeInactive === true;
  const includeAllTiers = canManageCatalog && opts?.includeAllTiers === true;
  const effectiveTier = resolveEffectiveCatalogTier(user);

  const sql = includeInactive
    ? 'SELECT * FROM catalog_items ORDER BY sort_order ASC, id ASC'
    : 'SELECT * FROM catalog_items WHERE active = 1 ORDER BY sort_order ASC, id ASC';
  const rows = (await db.prepare(sql).all())?.results || [];

  let latestVigencia = '2026-06-26';
  const items = rows.map((row) => {
    const variantes = safeJsonParse(row.variantes_json, ['Único']);
    const tierPrices = safeJsonParse(row.tier_prices_json, {});
    const resolved = resolveTierPrice(tierPrices, effectiveTier);
    const trasladoARS = Math.max(0, Math.round(Number(row.traslado_ars || 0)));
    const precioPublicoBaseARS =
      row.precio_publico_ars === null || row.precio_publico_ars === undefined ? null : Number(row.precio_publico_ars);
    const precioPublicoARS =
      precioPublicoBaseARS !== null && precioPublicoBaseARS > 0 ? precioPublicoBaseARS + trasladoARS : precioPublicoBaseARS;
    const miPrecioBaseARS = resolved.price;
    const miTrasladoARS = !isMaster && miPrecioBaseARS !== null && miPrecioBaseARS > 0 ? trasladoARS : 0;
    const miPrecioARS =
      miPrecioBaseARS !== null && miPrecioBaseARS > 0 ? miPrecioBaseARS + miTrasladoARS : miPrecioBaseARS;
    const margenARS =
      precioPublicoARS !== null && precioPublicoARS > 0 && miPrecioARS !== null && miPrecioARS > 0
        ? Math.max(0, precioPublicoARS - miPrecioARS)
        : 0;
    if (row.vigencia && row.vigencia > latestVigencia) {
      latestVigencia = row.vigencia;
    }

    const mapped = {
      id: row.id,
      categoria: row.categoria,
      subcategoria: row.subcategoria || '',
      nombre: row.nombre,
      variantes: Array.isArray(variantes) && variantes.length ? variantes : ['Único'],
      soloInstructor: Number(row.solo_instructor || 0) === 1,
      trasladoARS,
      precioPublicoBaseARS,
      precioPublicoARS,
      miPrecioBaseARS,
      miTrasladoARS,
      miPrecioARS,
      miPrecioEstimado: false,
      margenARS,
      notas: row.notas || '',
      vigencia: row.vigencia || '2026-06-26',
      sortOrder: Number(row.sort_order || 0),
      active: Number(row.active ?? 1) === 1
    };

    if (includeAllTiers) {
      mapped.escalones = {
        '1': tierPrices['1'] ?? null,
        '2': tierPrices['2'] ?? null,
        '3': tierPrices['3'] ?? null,
        '5': tierPrices['5'] ?? null
      };
    }

    return mapped;
  });

  return {
    ok: true,
    data: {
      mode: 'ar_tiers',
      currency: 'ARS',
      currencySymbol: '$',
      effectiveTier,
      tierOverride: user.catalog_tier !== null && user.catalog_tier !== undefined ? Number(user.catalog_tier) : null,
      showPublicPrices: Number(user.catalog_show_prices ?? 1) === 1,
      publicCatalogPath: `/f/${encodeURIComponent(slug)}/catalogo`,
      vigencia: latestVigencia,
      canManageCatalog,
      canManageMasterReceipts: isMaster,
      canEditLocalCatalog: false,
      items
    }
  };
}

function sanitizePublicCatalogNote(rawNote) {
  const txt = String(rawNote || '').trim();
  if (!txt) return '';
  if (/escal[oó]n|costo profesor|ganancia|base informativa|planilla|l[ií]nea oriente en 0|solo instructores|sin precio cargado/i.test(txt)) {
    return '';
  }
  return txt;
}

export async function getPublicCatalogForTenant(db, user) {
  const showPrices = Number(user?.catalog_show_prices ?? 1) === 1;
  if (isLocalEurCatalogUser(user)) {
    await ensureTenantEurCatalogSeeded(db, user.id);
    const rows =
      (
        await db
          .prepare(
            `SELECT id, categoria, subcategoria, nombre, variantes_json, precio_publico, notas
             FROM tenant_catalog_items
             WHERE tenant_id = ? AND active = 1
             ORDER BY sort_order ASC, id ASC`
          )
          .bind(user.id)
          .all()
      )?.results || [];

    return {
      mode: 'local_eur',
      currency: 'EUR',
      currencySymbol: '€',
      showPrices,
      items: rows.map((row) => {
        const variantes = safeJsonParse(row.variantes_json, ['Único']);
        const price = row.precio_publico === null || row.precio_publico === undefined ? 0 : Number(row.precio_publico);
        const sub = String(row.subcategoria || '');
        const notes = String(row.notas || '');
        const hasColors = /rojo\s*\/\s*azul/i.test(`${sub} ${notes}`);
        const isOfficialDobok = row.id === 'DOBOK_ITFU' || (String(row.categoria || '') === 'Dobok' && /dobok/i.test(String(row.nombre || '')));
        return {
          id: row.id,
          categoria: row.categoria || 'Protecciones',
          subcategoria: sub,
          nombre: row.nombre,
          variantes: Array.isArray(variantes) && variantes.length ? variantes : ['Único'],
          colors: hasColors ? ['Rojo', 'Azul'] : [],
          imageUrl: isOfficialDobok ? 'https://chs-instructor.pages.dev/assets/catalog/dobok.jpg' : '',
          precioPublicoARS: showPrices && price > 0 ? price : null,
          notas: notes
        };
      })
    };
  }

  const rows =
    (
      await db
        .prepare(
          `SELECT id, categoria, subcategoria, nombre, variantes_json, precio_publico_ars, traslado_ars, notas
           FROM catalog_items
           WHERE active = 1 AND solo_instructor = 0 AND precio_publico_ars IS NOT NULL AND precio_publico_ars > 0
           ORDER BY sort_order ASC, id ASC`
        )
        .all()
    )?.results || [];

  return {
    mode: 'ar_tiers',
    currency: 'ARS',
    currencySymbol: '$',
    showPrices,
    items: rows.map((row) => {
      const variantes = safeJsonParse(row.variantes_json, ['Único']);
      const traslado = Math.max(0, Math.round(Number(row.traslado_ars || 0)));
      const finalPub = Math.round(Number(row.precio_publico_ars)) + traslado;
      return {
        id: row.id,
        categoria: row.categoria,
        subcategoria: row.subcategoria || '',
        nombre: row.nombre,
        variantes: Array.isArray(variantes) && variantes.length ? variantes : ['Único'],
        precioPublicoARS: showPrices ? finalPub : null,
        notas: sanitizePublicCatalogNote(row.notas)
      };
    })
  };
}

export async function saveTenantCatalogItem(db, user, payload) {
  if (!isLocalEurCatalogUser(user)) {
    return { ok: false, errorCode: 'FORBIDDEN', error: 'Solo instructores con catálogo EUR pueden editar sus artículos locales.' };
  }
  await ensureTenantEurCatalogSeeded(db, user.id);

  const nombre = cleanText(payload?.nombre);
  if (!nombre) {
    return { ok: false, errorCode: 'VALIDATION', error: 'El nombre del artículo es obligatorio.' };
  }

  const rawCat = cleanText(payload?.categoria || 'Protecciones');
  const categoria = ALLOWED_CATEGORIES.includes(rawCat) ? rawCat : 'Protecciones';
  const subcategoria = cleanText(payload?.subcategoria || categoria);

  let variantes = [];
  if (Array.isArray(payload?.variantes)) {
    variantes = payload.variantes.map((v) => cleanText(v)).filter(Boolean);
  } else if (typeof payload?.variantes === 'string') {
    variantes = payload.variantes
      .split(',')
      .map((v) => cleanText(v))
      .filter(Boolean);
  }
  if (!variantes.length) variantes = ['Único'];

  const active = payload?.active === false || payload?.active === 0 ? 0 : 1;
  const rawPrice = Number(payload?.precioPublico ?? payload?.precioPublicoARS ?? 0);
  if (!Number.isFinite(rawPrice) || rawPrice < 0) {
    return { ok: false, errorCode: 'VALIDATION', error: 'El precio en EUR debe ser mayor o igual a 0.' };
  }
  const precioPublico = Math.round(rawPrice * 100) / 100;

  const rawId = String(payload?.id || '').trim().replace(/[^a-zA-Z0-9_-]/g, '');
  let itemId = rawId;
  let sortOrder = Number.isFinite(Number(payload?.sortOrder)) ? Math.round(Number(payload.sortOrder)) : 100;

  if (itemId) {
    const existing = await db
      .prepare('SELECT id, sort_order FROM tenant_catalog_items WHERE tenant_id = ? AND id = ?')
      .bind(user.id, itemId)
      .first();
    if (existing) {
      if (!Number.isFinite(Number(payload?.sortOrder))) {
        sortOrder = Number(existing.sort_order || 100);
      }
      await db
        .prepare(
          `UPDATE tenant_catalog_items
           SET categoria = ?, subcategoria = ?, nombre = ?, variantes_json = ?,
               precio_publico = ?, notas = ?, sort_order = ?, active = ?, updated_at = datetime('now')
           WHERE tenant_id = ? AND id = ?`
        )
        .bind(
          categoria,
          subcategoria,
          nombre,
          JSON.stringify(variantes),
          precioPublico,
          cleanText(payload?.notas || ''),
          sortOrder,
          active,
          user.id,
          itemId
        )
        .run();
    } else {
      await db
        .prepare(
          `INSERT INTO tenant_catalog_items
           (id, tenant_id, categoria, subcategoria, nombre, variantes_json, precio_publico, notas, sort_order, active)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          itemId,
          user.id,
          categoria,
          subcategoria,
          nombre,
          JSON.stringify(variantes),
          precioPublico,
          cleanText(payload?.notas || ''),
          sortOrder,
          active
        )
        .run();
    }
  } else {
    const maxRow = await db
      .prepare('SELECT COALESCE(MAX(sort_order), 50) AS m FROM tenant_catalog_items WHERE tenant_id = ?')
      .bind(user.id)
      .first();
    sortOrder = Number(maxRow?.m || 50) + 10;
    itemId = `EU_${slugifyId(nombre) || 'ITEM'}_${Date.now().toString(36).toUpperCase().slice(-4)}`;
    await db
      .prepare(
        `INSERT INTO tenant_catalog_items
         (id, tenant_id, categoria, subcategoria, nombre, variantes_json, precio_publico, notas, sort_order, active)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        itemId,
        user.id,
        categoria,
        subcategoria,
        nombre,
        JSON.stringify(variantes),
        precioPublico,
        cleanText(payload?.notas || ''),
        sortOrder,
        active
      )
      .run();
  }

  return getCatalogForUser(db, user, { includeInactive: true });
}

export async function deleteTenantCatalogItem(db, user, payload) {
  if (!isLocalEurCatalogUser(user)) {
    return { ok: false, errorCode: 'FORBIDDEN', error: 'Sin permisos.' };
  }
  const itemId = String(payload?.id || '').trim().replace(/[^a-zA-Z0-9_-]/g, '');
  if (!itemId) {
    return { ok: false, errorCode: 'VALIDATION', error: 'Falta id del artículo.' };
  }
  await db
    .prepare('DELETE FROM tenant_catalog_items WHERE tenant_id = ? AND id = ?')
    .bind(user.id, itemId)
    .run();
  return getCatalogForUser(db, user, { includeInactive: true });
}

export async function saveCatalogSettings(db, user, payload) {
  const show = payload?.showPublicPrices === true || payload?.showPublicPrices === 1 || payload?.showPublicPrices === 'true' ? 1 : 0;
  await db
    .prepare('UPDATE users SET catalog_show_prices = ?, updated_at = datetime("now") WHERE id = ?')
    .bind(show, user.id)
    .run();
  return {
    ok: true,
    data: {
      showPublicPrices: show === 1
    }
  };
}

export async function adminSaveCatalogItem(db, user, payload) {
  if (user.role !== 'master' && user.id !== 'pablo') {
    return { ok: false, errorCode: 'FORBIDDEN', error: 'Solo Dirección General puede editar el catálogo.' };
  }

  const nombre = cleanText(payload?.nombre);
  if (!nombre) {
    return { ok: false, errorCode: 'VALIDATION', error: 'El nombre del artículo es obligatorio.' };
  }

  const rawCat = cleanText(payload?.categoria || 'Accesorios');
  const categoria = ALLOWED_CATEGORIES.includes(rawCat) ? rawCat : 'Accesorios';
  const subcategoria = cleanText(payload?.subcategoria || categoria);

  let variantes = [];
  if (Array.isArray(payload?.variantes)) {
    variantes = payload.variantes.map((v) => cleanText(v)).filter(Boolean);
  } else if (typeof payload?.variantes === 'string') {
    variantes = payload.variantes
      .split(',')
      .map((v) => cleanText(v))
      .filter(Boolean);
  }
  if (!variantes.length) variantes = ['Único'];

  const soloInstructor = payload?.soloInstructor === true || payload?.soloInstructor === 1 ? 1 : 0;
  const active = payload?.active === false || payload?.active === 0 ? 0 : 1;

  let trasladoARS = 0;
  if (payload?.trasladoARS !== null && payload?.trasladoARS !== undefined && String(payload.trasladoARS).trim() !== '') {
    const t = Number(payload.trasladoARS);
    if (!Number.isFinite(t) || t < 0) {
      return { ok: false, errorCode: 'VALIDATION', error: 'El traslado ARS debe ser mayor o igual a 0.' };
    }
    trasladoARS = Math.round(t);
  }

  let precioPublico = null;
  if (payload?.precioPublicoARS !== null && payload?.precioPublicoARS !== undefined && String(payload.precioPublicoARS).trim() !== '') {
    const n = Number(payload.precioPublicoARS);
    if (!Number.isFinite(n) || n < 0) {
      return { ok: false, errorCode: 'VALIDATION', error: 'El precio público debe ser mayor o igual a 0.' };
    }
    precioPublico = Math.round(n);
  }

  const escIn = payload?.escalones && typeof payload.escalones === 'object' ? payload.escalones : {};
  const tierPrices = { '4': null };
  for (const k of ['1', '2', '3', '5']) {
    const v = escIn[k];
    if (v === null || v === undefined || String(v).trim() === '') {
      tierPrices[k] = null;
    } else {
      const n = Number(v);
      if (!Number.isFinite(n) || n < 0) {
        return { ok: false, errorCode: 'VALIDATION', error: `Precio inválido para Escalón ${k}.` };
      }
      tierPrices[k] = Math.round(n);
    }
  }

  const rawId = String(payload?.id || '').trim().replace(/[^a-zA-Z0-9_-]/g, '');
  let itemId = rawId;
  let sortOrder = Number.isFinite(Number(payload?.sortOrder)) ? Math.round(Number(payload.sortOrder)) : 700;

  if (itemId) {
    const existing = await db.prepare('SELECT id, sort_order FROM catalog_items WHERE id = ?').bind(itemId).first();
    if (existing) {
      if (!Number.isFinite(Number(payload?.sortOrder))) {
        sortOrder = Number(existing.sort_order || 700);
      }
      await db
        .prepare(
          `UPDATE catalog_items
           SET categoria = ?, subcategoria = ?, nombre = ?, variantes_json = ?, solo_instructor = ?,
               precio_publico_ars = ?, traslado_ars = ?, tier_prices_json = ?, notas = ?, vigencia = ?, sort_order = ?, active = ?,
               updated_at = datetime('now')
           WHERE id = ?`
        )
        .bind(
          categoria,
          subcategoria,
          nombre,
          JSON.stringify(variantes),
          soloInstructor,
          precioPublico,
          trasladoARS,
          JSON.stringify(tierPrices),
          cleanText(payload?.notas || ''),
          todayIso(user.timezone),
          sortOrder,
          active,
          itemId
        )
        .run();
    } else {
      await db
        .prepare(
          `INSERT INTO catalog_items
           (id, categoria, subcategoria, nombre, variantes_json, solo_instructor, precio_publico_ars, traslado_ars, tier_prices_json, notas, vigencia, sort_order, active)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          itemId,
          categoria,
          subcategoria,
          nombre,
          JSON.stringify(variantes),
          soloInstructor,
          precioPublico,
          trasladoARS,
          JSON.stringify(tierPrices),
          cleanText(payload?.notas || ''),
          todayIso(user.timezone),
          sortOrder,
          active
        )
        .run();
    }
  } else {
    const maxRow = await db.prepare('SELECT COALESCE(MAX(sort_order), 650) AS m FROM catalog_items').first();
    sortOrder = Number(maxRow?.m || 650) + 10;
    itemId = `CAT_${slugifyId(nombre) || 'ITEM'}_${Date.now().toString(36).toUpperCase().slice(-4)}`;
    await db
      .prepare(
        `INSERT INTO catalog_items
         (id, categoria, subcategoria, nombre, variantes_json, solo_instructor, precio_publico_ars, traslado_ars, tier_prices_json, notas, vigencia, sort_order, active)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        itemId,
        categoria,
        subcategoria,
        nombre,
        JSON.stringify(variantes),
        soloInstructor,
        precioPublico,
        trasladoARS,
        JSON.stringify(tierPrices),
        cleanText(payload?.notas || ''),
        todayIso(user.timezone),
        sortOrder,
        active
      )
      .run();
  }

  return getCatalogForUser(db, user, { includeAllTiers: true, includeInactive: true });
}

export async function adminBulkCatalogPct(db, user, payload) {
  if (user.role !== 'master' && user.id !== 'pablo') {
    return { ok: false, errorCode: 'FORBIDDEN', error: 'Solo Dirección General puede aplicar ajustes masivos.' };
  }

  const pct = Number(payload?.pct);
  if (!Number.isFinite(pct) || pct === 0 || pct < -50 || pct > 200) {
    return { ok: false, errorCode: 'VALIDATION', error: 'Ingresá un porcentaje válido entre -50% y +200% (distinto de 0).' };
  }

  const categoria = cleanText(payload?.categoria || 'Todos');
  const factor = 1 + pct / 100;
  const vigencia = todayIso(user.timezone);

  const rows =
    (
      await (categoria && categoria !== 'Todos'
        ? db.prepare('SELECT * FROM catalog_items WHERE active = 1 AND categoria = ?').bind(categoria).all()
        : db.prepare('SELECT * FROM catalog_items WHERE active = 1').all())
    )?.results || [];

  let updated = 0;
  for (const row of rows) {
    const curPub = row.precio_publico_ars;
    const nextPub =
      curPub !== null && curPub !== undefined && Number(curPub) > 0
        ? Math.max(1, Math.round(Number(curPub) * factor))
        : curPub;

    const curTiers = safeJsonParse(row.tier_prices_json, {});
    const nextTiers = { '4': null };
    for (const k of ['1', '2', '3', '5']) {
      const val = curTiers[k];
      if (val !== null && val !== undefined && Number(val) > 0) {
        nextTiers[k] = Math.max(1, Math.round(Number(val) * factor));
      } else {
        nextTiers[k] = val ?? null;
      }
    }

    await db
      .prepare('UPDATE catalog_items SET precio_publico_ars = ?, tier_prices_json = ?, vigencia = ?, updated_at = datetime("now") WHERE id = ?')
      .bind(nextPub, JSON.stringify(nextTiers), vigencia, row.id)
      .run();
    updated += 1;
  }

  const catalogRes = await getCatalogForUser(db, user, { includeAllTiers: true, includeInactive: true });
  return {
    ok: true,
    data: {
      ...catalogRes.data,
      updatedCount: updated,
      appliedPct: pct,
      appliedCategory: categoria || 'Todos'
    }
  };
}

export async function createCatalogOrder(db, user, payload, source = 'instructor') {
  const isStudentLink = source === 'alumno_link';
  const rawItems = Array.isArray(payload?.items) ? payload.items : [];
  if (!rawItems.length || rawItems.length > 30) {
    return { ok: false, errorCode: 'VALIDATION', error: 'Seleccioná entre 1 y 30 artículos para el pedido.' };
  }

  const requested = [];
  for (const raw of rawItems) {
    const catalogId = cleanText(raw?.catalogId || raw?.id);
    const qty = Math.round(Number(raw?.qty || 0));
    if (!catalogId || !Number.isFinite(qty) || qty < 1 || qty > 99) {
      return { ok: false, errorCode: 'VALIDATION', error: 'Cantidad inválida en el pedido (1 a 99).' };
    }
    requested.push({
      catalogId,
      variante: cleanText(raw?.variante || 'Único'),
      qty
    });
  }

  const allievo = cleanText(payload?.allievo || (isStudentLink ? '' : 'Pedido Propio / Reposición'));
  const telefono = cleanText(payload?.telefono || '');
  const sede = cleanText(payload?.sede || 'Sede Principal');
  const noteInterne = cleanText(payload?.notas || payload?.noteInterne || '');

  if (isStudentLink && (!allievo || !telefono)) {
    return { ok: false, errorCode: 'VALIDATION', error: 'Completá tu nombre completo y WhatsApp / teléfono.' };
  }

  if (isLocalEurCatalogUser(user)) {
    await ensureTenantEurCatalogSeeded(db, user.id);
    const ids = [...new Set(requested.map((r) => r.catalogId))];
    const placeholders = ids.map(() => '?').join(',');
    const dbRows =
      (
        await db
          .prepare(`SELECT * FROM tenant_catalog_items WHERE tenant_id = ? AND active = 1 AND id IN (${placeholders})`)
          .bind(user.id, ...ids)
          .all()
      )?.results || [];

    const byId = new Map(dbRows.map((r) => [r.id, r]));
    let publicTotal = 0;
    const normalizedItems = [];
    const summaryParts = [];
    const detailParts = [];

    for (const reqItem of requested) {
      const row = byId.get(reqItem.catalogId);
      if (!row) {
        return { ok: false, errorCode: 'NOT_FOUND', error: `Artículo no disponible: ${reqItem.catalogId}` };
      }
      const variantes = safeJsonParse(row.variantes_json, ['Único']);
      const rawVar = cleanText(reqItem.variante || '').slice(0, 80);
      const baseVar = rawVar.split(' · ')[0].trim();
      const variante = variantes.includes(rawVar)
        ? rawVar
        : rawVar && variantes.includes(baseVar)
          ? rawVar
          : rawVar || variantes[0] || 'Único';
      const unitPrice = Math.round(Number(row.precio_publico || 0) * 100) / 100;
      const lineTotal = Math.round(unitPrice * reqItem.qty * 100) / 100;
      publicTotal = Math.round((publicTotal + lineTotal) * 100) / 100;

      normalizedItems.push({
        catalogId: row.id,
        nombre: row.nombre,
        variante,
        qty: reqItem.qty,
        precioPublicoUnit: unitPrice,
        instructorUnit: unitPrice,
        subtotalARS: lineTotal
      });
      summaryParts.push(`${reqItem.qty}× ${row.nombre}`);
      detailParts.push(`${reqItem.qty}× ${row.nombre} (${variante})`);
    }

    const pedidoId = `MAT-${Date.now().toString(36).toUpperCase()}${Math.random().toString(36).slice(2, 4).toUpperCase()}`;
    const fecha = todayIso(user.timezone);
    const resumen = summaryParts.slice(0, 3).join(', ') + (summaryParts.length > 3 ? ` (+${summaryParts.length - 3})` : '');
    const detalle = detailParts.join(' · ');

    await db
      .prepare(
        `INSERT INTO material_orders
         (pedido_id, tenant_id, fecha, allievo, sede, telefono, resumen, detalle, quota_indicativa, stato, note_interne,
          source, items_json, escalon_applied, instructor_cost_ars, public_total_ars, submitted_to_superior, submitted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Pedido', ?, ?, ?, 0, 0, ?, 0, NULL)`
      )
      .bind(
        pedidoId,
        user.id,
        fecha,
        allievo || 'Alumno',
        sede,
        telefono,
        cleanText(resumen),
        cleanText(detalle),
        publicTotal,
        noteInterne,
        isStudentLink ? 'alumno_link' : 'instructor',
        JSON.stringify(normalizedItems),
        publicTotal
      )
      .run();

    const showPrices = Number(user.catalog_show_prices ?? 1) === 1;
    const usted = user.formal_address === 'usted';
    if (isStudentLink) {
      return {
        ok: true,
        data: {
          pedidoId,
          resumen,
          detalle,
          currency: 'EUR',
          currencySymbol: '€',
          publicTotal: showPrices ? publicTotal : null,
          publicTotalARS: showPrices ? publicTotal : null,
          message: usted
            ? `¡Pedido registrado (${pedidoId})! Su instructor ${user.display_name} recibió la solicitud.`
            : `¡Pedido enviado (${pedidoId})! ${user.display_name} ya recibió tu solicitud.`
        }
      };
    }
    return {
      ok: true,
      data: {
        pedido: {
          pedidoId,
          fecha,
          allievo,
          sede,
          telefono,
          resumen,
          detalle,
          quotaIndicativa: publicTotal,
          stato: 'Pedido',
          noteInterne,
          source: 'instructor',
          items: normalizedItems,
          currency: 'EUR',
          currencySymbol: '€'
        }
      }
    };
  }

  const ids = [...new Set(requested.map((r) => r.catalogId))];
  const placeholders = ids.map(() => '?').join(',');
  const dbRows =
    (
      await db
        .prepare(`SELECT * FROM catalog_items WHERE active = 1 AND id IN (${placeholders})`)
        .bind(...ids)
        .all()
    )?.results || [];

  const byId = new Map(dbRows.map((r) => [r.id, r]));
  const isMaster = user.role === 'master';
  const effectiveTier = resolveEffectiveCatalogTier(user);

  let publicTotalARS = 0;
  let instructorCostARS = 0;
  const normalizedItems = [];
  const summaryParts = [];
  const detailParts = [];

  for (const reqItem of requested) {
    const row = byId.get(reqItem.catalogId);
    if (!row) {
      return { ok: false, errorCode: 'NOT_FOUND', error: `Artículo no disponible: ${reqItem.catalogId}` };
    }
    const trasladoUnit = Math.max(0, Math.round(Number(row.traslado_ars || 0)));
    const pubPrice = row.precio_publico_ars === null || row.precio_publico_ars === undefined ? null : Number(row.precio_publico_ars);
    if (isStudentLink && (Number(row.solo_instructor || 0) === 1 || !(pubPrice > 0))) {
      return { ok: false, errorCode: 'FORBIDDEN', error: `El artículo ${row.nombre} no está habilitado para pedido directo.` };
    }

    const variantes = safeJsonParse(row.variantes_json, ['Único']);
    const variante = variantes.includes(reqItem.variante) ? reqItem.variante : (variantes[0] || reqItem.variante || 'Único');
    const resolvedTier = resolveTierPrice(row.tier_prices_json, effectiveTier);
    const baseUnit = resolvedTier.price !== null ? Number(resolvedTier.price) : 0;
    const appliedTraslado = !isMaster && baseUnit > 0 ? trasladoUnit : 0;
    const instructorUnit = baseUnit > 0 ? baseUnit + appliedTraslado : 0;
    const publicBaseUnit = pubPrice !== null && pubPrice > 0 ? Math.round(pubPrice) : 0;
    const publicUnit = publicBaseUnit > 0 ? publicBaseUnit + trasladoUnit : 0;

    const linePub = publicUnit * reqItem.qty;
    const lineInst = instructorUnit * reqItem.qty;
    publicTotalARS += linePub;
    instructorCostARS += lineInst;

    normalizedItems.push({
      catalogId: row.id,
      nombre: row.nombre,
      variante,
      qty: reqItem.qty,
      baseUnit,
      trasladoUnit: appliedTraslado,
      precioPublicoUnit: publicUnit,
      instructorUnit,
      subtotalARS: lineInst
    });

    summaryParts.push(`${reqItem.qty}× ${row.nombre}`);
    detailParts.push(`${reqItem.qty}× ${row.nombre} (${variante})`);
  }

  const pedidoId = `MAT-${Date.now().toString(36).toUpperCase()}${Math.random().toString(36).slice(2, 4).toUpperCase()}`;
  const fecha = todayIso(user.timezone);
  const resumen = summaryParts.slice(0, 3).join(', ') + (summaryParts.length > 3 ? ` (+${summaryParts.length - 3})` : '');
  const detalle = detailParts.join(' · ');
  const quotaIndicativa = isStudentLink ? publicTotalARS : instructorCostARS;
  const submitNow = !isStudentLink && (payload?.submitToSuperior === true || payload?.submitToSuperior === 1) ? 1 : 0;

  await db
    .prepare(
      `INSERT INTO material_orders
       (pedido_id, tenant_id, fecha, allievo, sede, telefono, resumen, detalle, quota_indicativa, stato, note_interne,
        source, items_json, escalon_applied, instructor_cost_ars, public_total_ars, submitted_to_superior, submitted_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Pedido', ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      pedidoId,
      user.id,
      fecha,
      allievo || 'Alumno',
      sede,
      telefono,
      cleanText(resumen),
      cleanText(detalle),
      quotaIndicativa,
      noteInterne,
      isStudentLink ? 'alumno_link' : 'instructor',
      JSON.stringify(normalizedItems),
      effectiveTier,
      instructorCostARS,
      publicTotalARS,
      submitNow,
      submitNow ? new Date().toISOString() : null
    )
    .run();

  if (isStudentLink) {
    const showPrices = Number(user.catalog_show_prices ?? 1) === 1;
    const usted = user.formal_address === 'usted';
    return {
      ok: true,
      data: {
        pedidoId,
        resumen,
        detalle,
        publicTotalARS: showPrices ? publicTotalARS : null,
        message: usted
          ? `¡Pedido registrado (${pedidoId})! Su instructor ${user.display_name} recibió la solicitud.`
          : `¡Pedido enviado (${pedidoId})! ${user.display_name} ya recibió tu solicitud.`
      }
    };
  }

  return {
    ok: true,
    data: {
      pedido: {
        pedidoId,
        fecha,
        allievo,
        sede,
        telefono,
        resumen,
        detalle,
        quotaIndicativa,
        stato: 'Pedido',
        noteInterne,
        source: 'instructor',
        items: normalizedItems,
        escalonApplied: effectiveTier,
        instructorCostARS,
        publicTotalARS,
        submittedToSuperior: submitNow === 1,
        submittedAt: submitNow ? new Date().toISOString() : null
      }
    }
  };
}

export async function submitOrderToSuperior(db, user, payload) {
  const pedidoId = cleanText(payload?.pedidoId);
  if (!pedidoId) {
    return { ok: false, errorCode: 'VALIDATION', error: 'Falta pedidoId.' };
  }

  const existing = await db
    .prepare('SELECT pedido_id FROM material_orders WHERE tenant_id = ? AND pedido_id = ?')
    .bind(user.id, pedidoId)
    .first();
  if (!existing) {
    return { ok: false, errorCode: 'NOT_FOUND', error: 'Pedido no encontrado.' };
  }

  const undo = payload?.undo === true || payload?.undo === 1;
  await db
    .prepare('UPDATE material_orders SET submitted_to_superior = ?, submitted_at = ? WHERE tenant_id = ? AND pedido_id = ?')
    .bind(undo ? 0 : 1, undo ? null : new Date().toISOString(), user.id, pedidoId)
    .run();

  return {
    ok: true,
    data: {
      pedidoId,
      submittedToSuperior: !undo
    }
  };
}

export async function adminGetNetworkCatalogOrders(db, user) {
  if (user.role !== 'director_line' && user.role !== 'master') {
    return { ok: false, errorCode: 'FORBIDDEN', error: 'Solo Dirección puede consultar pedidos consolidados de la red.' };
  }

  let tenantIds = [];
  if (user.role === 'master') {
    const rows =
      (
        await db
          .prepare("SELECT id FROM users WHERE status = 'Activo' AND role IN ('master', 'director_line', 'instructor_ar')")
          .all()
      )?.results || [];
    tenantIds = rows.map((r) => r.id);
  } else {
    const rows =
      (
        await db
          .prepare(
            `WITH RECURSIVE tree(id) AS (
               SELECT ?
               UNION ALL
               SELECT u.id FROM users u JOIN tree t ON u.superior_id = t.id
             )
             SELECT id FROM tree`
          )
          .bind(user.id)
          .all()
      )?.results || [];
    tenantIds = rows.map((r) => r.id);
  }

  if (!tenantIds.length) {
    return { ok: true, data: { orders: [], consolidated: [] } };
  }

  const placeholders = tenantIds.map(() => '?').join(',');
  const rows =
    (
      await db
        .prepare(
          `SELECT mo.pedido_id, mo.tenant_id, mo.fecha, mo.sede, mo.resumen, mo.detalle, mo.stato,
                  mo.note_interne, mo.source, mo.items_json, mo.escalon_applied, mo.instructor_cost_ars,
                  mo.submitted_at,
                  u.display_name, u.dan_rank, u.localidad
           FROM material_orders mo
           JOIN users u ON u.id = mo.tenant_id
           WHERE mo.submitted_to_superior = 1
             AND mo.tenant_id IN (${placeholders})
           ORDER BY COALESCE(mo.submitted_at, mo.fecha) DESC, mo.pedido_id DESC
           LIMIT 200`
        )
        .bind(...tenantIds)
        .all()
    )?.results || [];

  const consolidatedMap = new Map();
  const orders = rows.map((r) => {
    const rawItems = safeJsonParse(r.items_json, []);
    // STRICT 0 PII & 0 PRIVATE CASH: omit allievo, telefono, publicTotalARS, precioPublicoUnit
    const items = (Array.isArray(rawItems) ? rawItems : []).map((it) => {
      const qty = Number(it.qty || 1);
      const instructorUnit = Number(it.instructorUnit || 0);
      const subtotalARS = Number(it.subtotalARS ?? qty * instructorUnit);
      return {
        catalogId: String(it.catalogId || ''),
        nombre: String(it.nombre || ''),
        variante: String(it.variante || 'Único'),
        qty,
        instructorUnit,
        subtotalARS
      };
    });

    if (r.stato !== 'Entregado' && r.stato !== 'Cancelado') {
      for (const it of items) {
        const key = `${it.catalogId}::${it.nombre}::${it.variante}`;
        const cur = consolidatedMap.get(key) || {
          catalogId: it.catalogId,
          nombre: it.nombre,
          variante: it.variante,
          qty: 0,
          subtotalARS: 0
        };
        cur.qty += it.qty;
        cur.subtotalARS += it.subtotalARS;
        consolidatedMap.set(key, cur);
      }
    }

    return {
      pedidoId: r.pedido_id,
      fecha: r.fecha,
      instructorId: r.tenant_id,
      instructorName: r.display_name,
      danRank: Number(r.dan_rank || 1),
      localidad: r.localidad || '',
      sede: r.sede || 'Sede Principal',
      escalonApplied: r.escalon_applied !== null && r.escalon_applied !== undefined ? Number(r.escalon_applied) : null,
      stato: r.stato || 'Pedido',
      source: r.source || 'instructor',
      submittedAt: r.submitted_at || r.fecha,
      resumen: r.resumen || '',
      detalle: r.detalle || '',
      noteInterne: r.note_interne || '',
      instructorCostARS: Number(r.instructor_cost_ars || 0),
      items
    };
  });

  const consolidated = [...consolidatedMap.values()].sort((a, b) => b.qty - a.qty || a.nombre.localeCompare(b.nombre));

  return {
    ok: true,
    data: {
      orders,
      consolidated
    }
  };
}

function formatStockArticuloName(nombre, variante) {
  const n = cleanText(nombre);
  const v = cleanText(variante || '');
  if (!v || v === 'Único' || v === 'Única') return n;
  if (n.toLowerCase().includes(v.toLowerCase())) return n;
  return `${n} (${v})`;
}

export async function getMasterReceipts(db, user) {
  if (user.role !== 'master') {
    return { ok: false, errorCode: 'FORBIDDEN', error: 'Solo Dirección General (Master) puede acceder a Recepción / Sahyonim.' };
  }
  const rows =
    (
      await db
        .prepare('SELECT * FROM master_receipts WHERE tenant_id = ? ORDER BY fecha_llegada DESC, created_at DESC LIMIT 100')
        .bind(user.id)
        .all()
    )?.results || [];

  let pendingARS = 0;
  let paidARS = 0;
  const receipts = rows.map((r) => {
    const items = safeJsonParse(r.items_json, []);
    const total = Math.max(0, Math.round(Number(r.total_sahyonim_ars || 0)));
    const estado = r.estado_pago === 'Pagado' ? 'Pagado' : 'Pendiente';
    if (estado === 'Pagado') paidARS += total;
    else pendingARS += total;
    return {
      id: r.id,
      fechaPedido: r.fecha_pedido,
      fechaLlegada: r.fecha_llegada,
      items: Array.isArray(items) ? items : [],
      totalSahyonimARS: total,
      estadoPago: estado,
      fechaPago: r.fecha_pago || null,
      stockSynced: Number(r.stock_synced || 0) === 1,
      notas: r.notas || '',
      createdAt: r.created_at || ''
    };
  });

  return {
    ok: true,
    data: {
      summary: {
        pendingARS,
        paidARS,
        count: receipts.length
      },
      receipts
    }
  };
}

export async function createMasterReceipt(db, user, payload) {
  if (user.role !== 'master') {
    return { ok: false, errorCode: 'FORBIDDEN', error: 'Solo Dirección General (Master) puede registrar recepciones.' };
  }

  const rawItems = Array.isArray(payload?.items) ? payload.items : [];
  if (!rawItems.length || rawItems.length > 50) {
    return { ok: false, errorCode: 'VALIDATION', error: 'Agregue entre 1 y 50 artículos recibidos.' };
  }

  const requested = [];
  for (const raw of rawItems) {
    const catalogId = cleanText(raw?.catalogId || raw?.id);
    const qty = Math.round(Number(raw?.qty || 0));
    if (!catalogId || !Number.isFinite(qty) || qty < 1 || qty > 999) {
      return { ok: false, errorCode: 'VALIDATION', error: 'Cantidad inválida en la recepción (1 a 999).' };
    }
    requested.push({
      catalogId,
      variante: cleanText(raw?.variante || 'Único'),
      qty
    });
  }

  const ids = [...new Set(requested.map((r) => r.catalogId))];
  const placeholders = ids.map(() => '?').join(',');
  const dbRows =
    (
      await db
        .prepare(`SELECT * FROM catalog_items WHERE id IN (${placeholders})`)
        .bind(...ids)
        .all()
    )?.results || [];
  const byId = new Map(dbRows.map((r) => [r.id, r]));

  let totalSahyonimARS = 0;
  const normalizedItems = [];

  for (const reqItem of requested) {
    const row = byId.get(reqItem.catalogId);
    if (!row) {
      return { ok: false, errorCode: 'NOT_FOUND', error: `Artículo no encontrado en catálogo: ${reqItem.catalogId}` };
    }
    const variantes = safeJsonParse(row.variantes_json, ['Único']);
    const variante = variantes.includes(reqItem.variante) ? reqItem.variante : (variantes[0] || reqItem.variante || 'Único');
    // Escalón 5 SIN traslado para liquidación a Sahyonim Mariano Saez
    const resolvedEsc5 = resolveTierPrice(row.tier_prices_json, 5);
    const esc5Unit = resolvedEsc5.price !== null ? Math.max(0, Math.round(Number(resolvedEsc5.price))) : 0;
    const subtotalARS = esc5Unit * reqItem.qty;
    totalSahyonimARS += subtotalARS;

    normalizedItems.push({
      catalogId: row.id,
      categoria: row.categoria || 'Indumentaria',
      nombre: row.nombre,
      variante,
      qty: reqItem.qty,
      esc5Unit,
      subtotalARS,
      precioRefPublico: Math.max(
        0,
        Math.round(Number(row.precio_publico_ars || 0)) + Math.max(0, Math.round(Number(row.traslado_ars || 0)))
      )
    });
  }

  const today = todayIso(user.timezone);
  const fechaPedido = cleanText(payload?.fechaPedido || today) || today;
  const fechaLlegada = cleanText(payload?.fechaLlegada || today) || today;
  const notas = cleanText(payload?.notas || '');
  const syncStock = payload?.syncStock !== false && payload?.syncStock !== 0 ? 1 : 0;
  const estadoPago = payload?.estadoPago === 'Pagado' ? 'Pagado' : 'Pendiente';
  const fechaPago = estadoPago === 'Pagado' ? (cleanText(payload?.fechaPago || today) || today) : null;
  const receiptId = `REC-${Date.now().toString(36).toUpperCase()}${Math.random().toString(36).slice(2, 4).toUpperCase()}`;

  await db
    .prepare(
      `INSERT INTO master_receipts
       (id, tenant_id, fecha_pedido, fecha_llegada, items_json, total_sahyonim_ars, estado_pago, fecha_pago, stock_synced, notas)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      receiptId,
      user.id,
      fechaPedido,
      fechaLlegada,
      JSON.stringify(normalizedItems),
      totalSahyonimARS,
      estadoPago,
      fechaPago,
      syncStock,
      notas
    )
    .run();

  if (syncStock === 1) {
    for (const item of normalizedItems) {
      const articulo = formatStockArticuloName(item.nombre, item.variante);
      const existingStock = await db
        .prepare('SELECT id, disponible FROM stock_items WHERE tenant_id = ? AND articulo = ? AND archived = 0 LIMIT 1')
        .bind(user.id, articulo)
        .first();
      if (existingStock) {
        const nextDisp = Math.max(0, Number(existingStock.disponible || 0) + item.qty);
        await db
          .prepare('UPDATE stock_items SET disponible = ? WHERE tenant_id = ? AND id = ?')
          .bind(nextDisp, user.id, existingStock.id)
          .run();
      } else {
        await db
          .prepare(
            'INSERT INTO stock_items (tenant_id, articulo, categoria, disponible, en_camino, asignado_notas, precio_indicativo) VALUES (?, ?, ?, ?, 0, ?, ?)'
          )
          .bind(user.id, articulo, item.categoria, item.qty, 'Recepción Sahyonim', item.precioRefPublico || item.esc5Unit)
          .run();
      }
    }
  }

  return getMasterReceipts(db, user);
}

export async function updateMasterReceiptStatus(db, user, payload) {
  if (user.role !== 'master') {
    return { ok: false, errorCode: 'FORBIDDEN', error: 'Solo Dirección General (Master) puede actualizar recepciones.' };
  }
  const id = cleanText(payload?.id);
  const estadoPago = payload?.estadoPago === 'Pagado' ? 'Pagado' : payload?.estadoPago === 'Pendiente' ? 'Pendiente' : '';
  if (!id || !estadoPago) {
    return { ok: false, errorCode: 'VALIDATION', error: 'Indique id y estadoPago válido (Pendiente o Pagado).' };
  }

  const existing = await db
    .prepare('SELECT id, notas FROM master_receipts WHERE tenant_id = ? AND id = ?')
    .bind(user.id, id)
    .first();
  if (!existing) {
    return { ok: false, errorCode: 'NOT_FOUND', error: 'Recepción no encontrada.' };
  }

  const fechaPago = estadoPago === 'Pagado' ? (cleanText(payload?.fechaPago || todayIso(user.timezone)) || todayIso(user.timezone)) : null;
  const notas = payload?.notas !== undefined ? cleanText(payload.notas) : existing.notas;

  await db
    .prepare(
      'UPDATE master_receipts SET estado_pago = ?, fecha_pago = ?, notas = ?, updated_at = datetime("now") WHERE tenant_id = ? AND id = ?'
    )
    .bind(estadoPago, fechaPago, notas, user.id, id)
    .run();

  return getMasterReceipts(db, user);
}

export async function deleteMasterReceipt(db, user, payload) {
  if (user.role !== 'master') {
    return { ok: false, errorCode: 'FORBIDDEN', error: 'Solo Dirección General (Master) puede eliminar recepciones.' };
  }
  const id = cleanText(payload?.id);
  if (!id) {
    return { ok: false, errorCode: 'VALIDATION', error: 'Falta id de la recepción.' };
  }

  const existing = await db
    .prepare('SELECT * FROM master_receipts WHERE tenant_id = ? AND id = ?')
    .bind(user.id, id)
    .first();
  if (!existing) {
    return { ok: false, errorCode: 'NOT_FOUND', error: 'Recepción no encontrada.' };
  }

  const revertStock = payload?.revertStock === true || payload?.revertStock === 1;
  if (revertStock && Number(existing.stock_synced || 0) === 1) {
    const items = safeJsonParse(existing.items_json, []);
    for (const item of Array.isArray(items) ? items : []) {
      const articulo = formatStockArticuloName(item.nombre, item.variante);
      const stockRow = await db
        .prepare('SELECT id, disponible FROM stock_items WHERE tenant_id = ? AND articulo = ? AND archived = 0 LIMIT 1')
        .bind(user.id, articulo)
        .first();
      if (stockRow) {
        const nextDisp = Math.max(0, Number(stockRow.disponible || 0) - Math.max(0, Math.round(Number(item.qty || 0))));
        await db
          .prepare('UPDATE stock_items SET disponible = ? WHERE tenant_id = ? AND id = ?')
          .bind(nextDisp, user.id, stockRow.id)
          .run();
      }
    }
  }

  await db.prepare('DELETE FROM master_receipts WHERE tenant_id = ? AND id = ?').bind(user.id, id).run();
  return getMasterReceipts(db, user);
}
