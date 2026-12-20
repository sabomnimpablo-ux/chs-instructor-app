function cleanText(v, maxLen = 220) {
  let s = String(v ?? '').trim();
  if (/^[=+\-@]/.test(s)) s = "'" + s;
  if (s.length > maxLen) s = s.slice(0, maxLen);
  return s;
}

function cleanMoney(v, fallback = 0) {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) return fallback;
  return Math.round(n * 100) / 100;
}

export async function getDobokCatalogPrice(db, tenantId) {
  try {
    const row = await db
      .prepare('SELECT public_price_ars FROM tenant_catalog_items WHERE tenant_id = ? AND item_code = "DOBOK_ITFU" AND active = 1 LIMIT 1')
      .bind(tenantId)
      .first();
    const n = Number(row?.public_price_ars || 0);
    return n > 0 ? Math.round(n * 100) / 100 : null;
  } catch (_) {
    return null;
  }
}

export function getDefaultPaymentPlans(user, dobokCatalogPrice = null) {
  const isEur = user?.currency === 'EUR';
  if (isEur) {
    const dobokPrice = Number(dobokCatalogPrice > 0 ? dobokCatalogPrice : 58);
    return {
      enabledPacks: true,
      enabledAbonos: true,
      enabledFamilyDiscount: true,
      enabledMatricula: true,
      matriculaTitle: 'Matrícula / Inscripción anual',
      matriculaAmount: 30,
      matriculaNote: 'Incluida en todos los Packs Iniciales · Renovación anual',
      dobokPrice: Math.round(dobokPrice * 100) / 100,
      paymentMethodsText: 'Efectivo en el Dojang · Transferencia / Bizum',
      footerNote: '',
      packs: [
        {
          codigo: 'PACK_BASE',
          active: true,
          nombre: 'Pack Base',
          badge: '',
          featured: false,
          promo: false,
          meses: 1,
          incluyeDobok: false,
          precioInd: 88,
          precioFam2: 83,
          precioFam3: 78,
          descripcion: '1° mes de clases + Matrícula / Inscripción anual (sin Dobok).'
        },
        {
          codigo: 'PACK_INTERMEDIO',
          active: true,
          nombre: 'Pack Intermedio (con Dobok)',
          badge: '⭐ Más elegido · 1° Mes al 50%',
          featured: true,
          promo: false,
          meses: 1,
          incluyeDobok: true,
          precioInd: 113,
          precioFam2: 103,
          precioFam3: 93,
          descripcion: 'Dobok Oficial ITFU + Cinturón + 1° mes al 50% + Matrícula / Inscripción anual.'
        },
        {
          codigo: 'PACK_TRIMESTRAL',
          active: true,
          nombre: 'Pack Trimestral (con Dobok)',
          badge: '🔥 1° Mes GRATIS',
          featured: false,
          promo: true,
          meses: 3,
          incluyeDobok: true,
          precioInd: 197,
          precioFam2: 182,
          precioFam3: 167,
          descripcion: '3 meses de clases (1° mes gratis) + Dobok Oficial ITFU + Cinturón + Matrícula / Inscripción anual.'
        }
      ],
      abonos: [
        {
          codigo: 'MENSUAL',
          active: true,
          nombre: 'Mensual',
          subtitulo: '1 mes',
          badge: '',
          featured: false,
          meses: 1,
          precioInd: 50,
          precioFam2: 45,
          precioFam3: 40
        },
        {
          codigo: 'TRIMESTRAL',
          active: true,
          nombre: 'Trimestral',
          subtitulo: '3 meses',
          badge: '⭐ Más elegido',
          featured: true,
          meses: 3,
          precioInd: 135,
          precioFam2: 120,
          precioFam3: 105
        },
        {
          codigo: 'SEMESTRAL',
          active: true,
          nombre: 'Semestral',
          subtitulo: '6 meses',
          badge: '',
          featured: false,
          meses: 6,
          precioInd: 240,
          precioFam2: 210,
          precioFam3: 180
        }
      ]
    };
  }

  const base = Math.max(0, Math.round(Number(user?.cuota_default_ars || 35000)));
  return {
    enabledPacks: false,
    enabledAbonos: true,
    enabledFamilyDiscount: false,
    enabledMatricula: false,
    matriculaTitle: 'Matrícula / Inscripción anual',
    matriculaAmount: 0,
    matriculaNote: '',
    dobokPrice: 0,
    paymentMethodsText: 'Efectivo en el Dojang · Transferencia / Mercado Pago',
    footerNote: '',
    packs: [
      {
        codigo: 'PACK_BASE',
        active: false,
        nombre: 'Pack Base',
        badge: '',
        featured: false,
        promo: false,
        meses: 1,
        incluyeDobok: false,
        precioInd: base,
        precioFam2: base,
        precioFam3: base,
        descripcion: '1° mes de clases.'
      },
      {
        codigo: 'PACK_INTERMEDIO',
        active: false,
        nombre: 'Pack Intermedio (con Dobok)',
        badge: '⭐ Más elegido',
        featured: true,
        promo: false,
        meses: 1,
        incluyeDobok: true,
        precioInd: base,
        precioFam2: base,
        precioFam3: base,
        descripcion: 'Dobok Oficial ITFU + 1° mes de clases.'
      },
      {
        codigo: 'PACK_TRIMESTRAL',
        active: false,
        nombre: 'Pack Trimestral (con Dobok)',
        badge: '🔥 Promo',
        featured: false,
        promo: true,
        meses: 3,
        incluyeDobok: true,
        precioInd: Math.round(base * 2.8),
        precioFam2: Math.round(base * 2.8),
        precioFam3: Math.round(base * 2.8),
        descripcion: '3 meses de clases + Dobok Oficial ITFU.'
      }
    ],
    abonos: [
      {
        codigo: 'MENSUAL',
        active: true,
        nombre: 'Mensual',
        subtitulo: '1 mes',
        badge: '',
        featured: false,
        meses: 1,
        precioInd: base,
        precioFam2: base,
        precioFam3: base
      },
      {
        codigo: 'TRIMESTRAL',
        active: true,
        nombre: 'Trimestral',
        subtitulo: '3 meses',
        badge: '⭐ Más elegido',
        featured: true,
        meses: 3,
        precioInd: Math.round(base * 2.8),
        precioFam2: Math.round(base * 2.8),
        precioFam3: Math.round(base * 2.8)
      },
      {
        codigo: 'SEMESTRAL',
        active: false,
        nombre: 'Semestral',
        subtitulo: '6 meses',
        badge: '',
        featured: false,
        meses: 6,
        precioInd: Math.round(base * 5.2),
        precioFam2: Math.round(base * 5.2),
        precioFam3: Math.round(base * 5.2)
      }
    ]
  };
}

function mergeListByCodigo(defaults, incomingList, isPack) {
  const src = Array.isArray(incomingList) ? incomingList : [];
  const byCode = new Map(
    src
      .filter((item) => item && typeof item === 'object' && item.codigo)
      .map((item) => [String(item.codigo).trim().toUpperCase(), item])
  );

  return defaults.map((def) => {
    const raw = byCode.get(def.codigo) || {};
    const mesesRaw = Number(raw.meses ?? def.meses);
    const meses = mesesRaw === 6 ? 6 : mesesRaw === 3 ? 3 : 1;
    const baseItem = {
      codigo: def.codigo,
      active: raw.active !== undefined ? Boolean(raw.active) : Boolean(def.active),
      nombre: cleanText(raw.nombre ?? def.nombre, 80) || def.nombre,
      badge: cleanText(raw.badge ?? def.badge, 60),
      featured: raw.featured !== undefined ? Boolean(raw.featured) : Boolean(def.featured),
      meses,
      precioInd: cleanMoney(raw.precioInd, def.precioInd),
      precioFam2: cleanMoney(raw.precioFam2, def.precioFam2),
      precioFam3: cleanMoney(raw.precioFam3, def.precioFam3)
    };
    if (isPack) {
      return {
        ...baseItem,
        promo: raw.promo !== undefined ? Boolean(raw.promo) : Boolean(def.promo),
        incluyeDobok: raw.incluyeDobok !== undefined ? Boolean(raw.incluyeDobok) : Boolean(def.incluyeDobok),
        descripcion: cleanText(raw.descripcion ?? def.descripcion, 220) || def.descripcion
      };
    }
    return {
      ...baseItem,
      subtitulo: cleanText(raw.subtitulo ?? def.subtitulo, 40) || def.subtitulo
    };
  });
}

export function normalizePaymentPlansInput(rawInput, user, dobokCatalogPrice = null) {
  const defaults = getDefaultPaymentPlans(user, dobokCatalogPrice);
  const raw = rawInput && typeof rawInput === 'object' ? rawInput : {};
  return {
    enabledPacks: raw.enabledPacks !== undefined ? Boolean(raw.enabledPacks) : defaults.enabledPacks,
    enabledAbonos: raw.enabledAbonos !== undefined ? Boolean(raw.enabledAbonos) : defaults.enabledAbonos,
    enabledFamilyDiscount:
      raw.enabledFamilyDiscount !== undefined ? Boolean(raw.enabledFamilyDiscount) : defaults.enabledFamilyDiscount,
    enabledMatricula: raw.enabledMatricula !== undefined ? Boolean(raw.enabledMatricula) : defaults.enabledMatricula,
    matriculaTitle: cleanText(raw.matriculaTitle ?? defaults.matriculaTitle, 90) || defaults.matriculaTitle,
    matriculaAmount: cleanMoney(raw.matriculaAmount, defaults.matriculaAmount),
    matriculaNote: cleanText(raw.matriculaNote ?? defaults.matriculaNote, 180),
    dobokPrice: cleanMoney(raw.dobokPrice, defaults.dobokPrice),
    paymentMethodsText: cleanText(raw.paymentMethodsText ?? defaults.paymentMethodsText, 160) || defaults.paymentMethodsText,
    footerNote: cleanText(raw.footerNote ?? defaults.footerNote, 240),
    packs: mergeListByCodigo(defaults.packs, raw.packs, true),
    abonos: mergeListByCodigo(defaults.abonos, raw.abonos, false)
  };
}

export function parsePaymentPlans(user, dobokCatalogPrice = null) {
  const rawStr = String(user?.payment_plans_json || '').trim();
  if (!rawStr) {
    return getDefaultPaymentPlans(user, dobokCatalogPrice);
  }
  try {
    const parsed = JSON.parse(rawStr);
    return normalizePaymentPlansInput(parsed, user, dobokCatalogPrice);
  } catch (_) {
    return getDefaultPaymentPlans(user, dobokCatalogPrice);
  }
}

export function buildCajaPlanesList(plansConfig, user) {
  const cfg = plansConfig || getDefaultPaymentPlans(user);
  const out = [];

  if (cfg.enabledAbonos !== false) {
    for (const a of cfg.abonos || []) {
      if (!a.active) continue;
      out.push({
        codigo: a.codigo,
        nombre: a.nombre,
        nombreIt: a.nombre,
        tipo: 'Abono',
        meses: Number(a.meses || 1),
        precioInd: Number(a.precioInd || 0),
        precioFam2: Number(a.precioFam2 || a.precioInd || 0),
        precioFam3: Number(a.precioFam3 || a.precioFam2 || a.precioInd || 0),
        incluyeDobok: 'No'
      });
    }
  }

  if (cfg.enabledPacks === true) {
    for (const p of cfg.packs || []) {
      if (!p.active) continue;
      out.push({
        codigo: p.codigo,
        nombre: p.nombre,
        nombreIt: p.nombre,
        tipo: 'Pack Inicial',
        meses: Number(p.meses || 1),
        precioInd: Number(p.precioInd || 0),
        precioFam2: Number(p.precioFam2 || p.precioInd || 0),
        precioFam3: Number(p.precioFam3 || p.precioFam2 || p.precioInd || 0),
        incluyeDobok: p.incluyeDobok ? 'Sí' : 'No'
      });
    }
  }

  if (!out.length) {
    const fallback = Number(user?.cuota_default_ars ?? (user?.currency === 'EUR' ? 50 : 35000));
    out.push({
      codigo: 'MENSUAL',
      nombre: 'Mensual',
      nombreIt: 'Mensual',
      tipo: 'Abono',
      meses: 1,
      precioInd: fallback,
      precioFam2: fallback,
      precioFam3: fallback,
      incluyeDobok: 'No'
    });
  }

  return out;
}
