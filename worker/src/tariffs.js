/**
 * Motor arancelario estricto por graduación Dan.
 * REGLA CRÍTICA: Ningún usuario recibe información de escalones o comisiones
 * superiores a su propio `dan_rank`.
 */

function roundToThousand(v) {
  return Math.round(Number(v || 0) / 1000) * 1000;
}

export function computeOwnParticipationForRule(rule, danRank) {
  const dan = Math.max(1, Number(danRank || 1));
  const publicArancel = Number(rule.public_arancel_ars || 0);
  const baseDed = Number(rule.base_deduction_ars || 0);
  const baseComisionable = Math.max(0, publicArancel - baseDed);

  if (rule.commission_mode === 'none') {
    return {
      miPorcentaje: 0,
      miComisionUnitariaARS: 0,
      baseComisionableARS: 0
    };
  }

  if (rule.commission_mode === 'fixed_escalon') {
    return {
      miPorcentaje: 0,
      miComisionUnitariaARS: Number(rule.fixed_amount_ars || 0),
      baseComisionableARS: publicArancel
    };
  }

  // commission_mode === 'dan_pct'
  if (rule.code === 'GUP_EXAM') {
    const pct = Math.min(dan, 6) * 10;
    return {
      miPorcentaje: pct,
      miComisionUnitariaARS: Math.round(baseComisionable * (pct / 100)),
      baseComisionableARS: baseComisionable
    };
  }

  // Exámenes 1°-3° Dan: 1°-2° Dan presentan a través de su Sabonim/Sabomnim superior (5° Dan+)
  if (dan < 3) {
    return {
      miPorcentaje: 0,
      miComisionUnitariaARS: 0,
      baseComisionableARS: baseComisionable,
      notaPresentacion: 'Presentación a través de su Sabonim / Sabomnim superior'
    };
  }

  const pct = Math.min(dan, 6) * 10;
  return {
    miPorcentaje: pct,
    miComisionUnitariaARS: roundToThousand(baseComisionable * (pct / 100)),
    baseComisionableARS: baseComisionable
  };
}

export async function getVisibleTariffsForUser(db, user) {
  const danRank = Math.max(1, Number(user.dan_rank || 1));
  const rows = (
    await db
      .prepare(
        'SELECT code, category, title, public_arancel_ars, base_deduction_ars, default_free_count, commission_mode, fixed_amount_ars, min_dan_visible, notes FROM tariff_rules WHERE min_dan_visible <= ? ORDER BY min_dan_visible ASC, code ASC'
      )
      .bind(danRank)
      .all()
  )?.results || [];

  return rows.map((r) => {
    const own = computeOwnParticipationForRule(r, danRank);
    return {
      code: r.code,
      category: r.category,
      title: r.title,
      publicArancelARS: Number(r.public_arancel_ars || 0),
      baseComisionableARS: own.baseComisionableARS,
      defaultFreeCount: Number(r.default_free_count || 0),
      miPorcentaje: own.miPorcentaje,
      miComisionUnitariaARS: own.miComisionUnitariaARS,
      notes: own.notaPresentacion ? `${r.notes} (${own.notaPresentacion})` : r.notes
    };
  });
}

export async function computeExamParticipation(db, exam, candidates, user) {
  const danRank = Math.max(1, Number(user.dan_rank || 1));
  const tipo = String(exam?.tipo || 'Examen Gup');
  const totalCount = (candidates || []).length;
  const paidCount = (candidates || []).filter((c) => c.pagado === 'SÍ').length;

  let ruleCode = 'GUP_EXAM';
  if (tipo === 'Torneo') ruleCode = 'TORNEO_GENERAL';
  else if (tipo === 'Examen Dan') {
    ruleCode = danRank >= 3 ? 'DAN3_EXAM' : danRank >= 2 ? 'DAN2_EXAM' : 'DAN1_EXAM';
  }

  const rule = await db
    .prepare('SELECT * FROM tariff_rules WHERE code = ? AND min_dan_visible <= ?')
    .bind(ruleCode, danRank)
    .first();

  if (!rule) {
    return {
      danRank,
      ruleTitle: tipo,
      libres: 0,
      comisionables: totalCount,
      miPorcentaje: 0,
      miComisionEstimadaARS: 0,
      miComisionPagadaARS: 0
    };
  }

  const own = computeOwnParticipationForRule(rule, danRank);
  const libres = tipo === 'Examen Gup' ? Math.min(totalCount, Number(rule.default_free_count || 1)) : 0;
  const comisionablesTotal = Math.max(0, totalCount - libres);
  const comisionablesPagados = Math.max(0, paidCount - (paidCount > 0 ? libres : 0));

  return {
    danRank,
    ruleCode: rule.code,
    ruleTitle: rule.title,
    libres,
    comisionables: comisionablesTotal,
    miPorcentaje: own.miPorcentaje,
    miComisionUnitariaARS: own.miComisionUnitariaARS,
    miComisionEstimadaARS: Math.round(own.miComisionUnitariaARS * comisionablesTotal),
    miComisionPagadaARS: Math.round(own.miComisionUnitariaARS * comisionablesPagados),
    notaRegla: rule.notes
  };
}

/**
 * Cálculo interno backend para liquidación de red hacia el superior.
 * Nunca se expone al instructor subordinado.
 */
export async function computeNetworkEventCommissions(db, exam, totalCount, instructorUser, superiorDan = 5) {
  const tipo = String(exam?.tipo || 'Examen Gup');
  const instDan = Math.max(1, Number(instructorUser.dan_rank || 1));
  const supDan = Math.max(instDan, Number(superiorDan || 5));

  if (tipo === 'Torneo') {
    return {
      libres: 0,
      comisionables: totalCount,
      instructorCommissionARS: 0,
      superiorCommissionARS: 0,
      detalle: 'Torneo (exentos solo Danes >18 años trabajando como staff/árbitros)'
    };
  }

  const gupRule = await db.prepare('SELECT * FROM tariff_rules WHERE code = ?').bind('GUP_EXAM').first();
  const base = Math.max(0, Number(gupRule?.public_arancel_ars || 80000) - Number(gupRule?.base_deduction_ars || 10000));
  const libres = Math.min(totalCount, Number(gupRule?.default_free_count || 1));
  const comisionables = Math.max(0, totalCount - libres);
  const instUnit = Math.round(base * (instDan * 0.1));
  const supUnit = Math.round(base * (Math.max(0, supDan - instDan) * 0.1));

  return {
    libres,
    comisionables,
    instructorCommissionARS: Math.round(instUnit * comisionables),
    superiorCommissionARS: Math.round(supUnit * comisionables),
    detalle: `${instDan}° Dan (${instDan * 10}%) · Dif. línea (${Math.max(0, supDan - instDan) * 10}%)`
  };
}
