-- Seed base: aranceles por graduación Dan, tablero global inicial y entorno modelo

INSERT OR REPLACE INTO tariff_rules (
  code, category, title, public_arancel_ars, base_deduction_ars, default_free_count,
  commission_mode, fixed_amount_ars, min_dan_visible, notes
) VALUES
  ('GUP_EXAM', 'Examen Gup', 'Examen de Gups (10° a 1° Gup)', 80000, 10000, 1, 'dan_pct', 0, 1, 'Base comisionable: Arancel - $10.000 ($70.000). 1 alumno libre por gastos por instructor.'),
  ('TORNEO_GENERAL', 'Torneo', 'Torneo Regional / Nacional', 0, 0, 0, 'none', 0, 1, 'Sin alumno libre general. Solo exentos Danes >18 años que trabajen en el torneo (árbitros, jueces, staff).'),
  ('DAN1_EXAM', 'Examen Dan', 'Examen Nacional 1° Dan', 230000, 4000, 0, 'dan_pct', 0, 1, 'Descuento AATEE $4.000. 1°-2° Dan presentan a través de su Sabonim/Sabomnim superior; ITF USD aparte.'),
  ('DAN2_EXAM', 'Examen Dan', 'Examen Nacional 2° Dan', 340000, 4000, 0, 'dan_pct', 0, 2, 'Descuento AATEE $4.000 sobre arancel nacional; ITF USD aparte.'),
  ('DAN3_EXAM', 'Examen Dan', 'Examen Nacional 3° Dan', 400000, 4000, 0, 'dan_pct', 0, 3, 'Descuento AATEE $4.000 sobre arancel nacional; ITF USD aparte.'),
  ('DAN4_ESCALON', 'Examen Dan', 'Examen 4° Dan (Escalón >= 4° Dan)', 0, 0, 0, 'fixed_escalon', 65000, 4, 'Participación fija por escalón para 4° Dan o superior.'),
  ('AATEE_ESCALON', 'Federativo', 'Cuota AATEE (Escalón >= 4° Dan)', 40000, 0, 0, 'fixed_escalon', 3300, 4, 'Participación por escalón en Cuota AATEE.'),
  ('PREDAN_ESCALON', 'Capacitación', 'Curso Pre-Dan (Escalón >= 4° Dan)', 40000, 0, 0, 'fixed_escalon', 2600, 4, 'Participación por escalón en Curso Pre-Dan.'),
  ('JUEZ_ESCALON', 'Capacitación', 'Curso de Juez (Escalón >= 4° Dan)', 80000, 0, 0, 'fixed_escalon', 5200, 4, 'Participación por escalón en Curso de Juez.'),
  ('SEMINARIO_ESCALON', 'Capacitación', 'Seminario Técnico (Escalón >= 4° Dan)', 80000, 0, 0, 'fixed_escalon', 5200, 4, 'Participación por escalón en Seminario.'),
  ('DAN5_ESCALON', 'Examen Dan', 'Examen 5° Dan (Escalón >= 5° Dan)', 0, 0, 0, 'fixed_escalon', 94000, 5, 'Participación fija por escalón para 5° Dan o superior.'),
  ('DAN6_ESCALON', 'Examen Dan', 'Examen 6° Dan (Escalón >= 6° Dan)', 0, 0, 0, 'fixed_escalon', 125000, 6, 'Participación fija por escalón para 6° Dan o superior.');

INSERT OR REPLACE INTO international_snapshots (
  region_key, responsable, pais, sedes, activos, kids, adultos, instructores, saldo_ars, saldo_eur, notas, updated_at
) VALUES
  ('ITA_AREZZO', 'Sabonim Pablo Gil', 'Italia (Arezzo)', 3, 46, 26, 20, 1, 0, 0, 'Censo agregado Arezzo (sin PII).', '2026-12-08'),
  ('ESP_BCN', 'Sabonim Tomás Martini', 'España (Barcelona)', 2, 32, 18, 14, 1, 0, 0, 'Red España CHS Internacional.', '2026-12-08'),
  ('ARG_MENDOZA', 'Sabomnim Emanuel Fernández', 'Argentina (Mendoza · Red Total)', 56, 836, 490, 346, 28, 0, 0, 'Censo neto consolidado sin duplicar subgrupos.', '2026-12-08');

-- Turnos y sedes iniciales para Instructor Modelo (modelo_ar)
INSERT OR IGNORE INTO groups_turnos (id, tenant_id, label, sede, days_json, schedule_time, active) VALUES
  ('MZA_INF', 'modelo_ar', 'Sede Centro · Infantiles 18:00', 'Sede Centro', '[1,3,5]', '18:00', 1),
  ('MZA_JUV', 'modelo_ar', 'Sede Centro · Juveniles y Adultos 19:30', 'Sede Centro', '[1,3,5]', '19:30', 1),
  ('MZA_NORTE', 'modelo_ar', 'Polideportivo Norte · Mixto 18:30', 'Polideportivo Norte', '[2,4]', '18:30', 1);

-- Turnos base para Sabomnim Emanuel Fernández (emanuel)
INSERT OR IGNORE INTO groups_turnos (id, tenant_id, label, sede, days_json, schedule_time, active) VALUES
  ('MZA_CENTRAL_KIDS', 'emanuel', 'Dojang Central · Infantiles 18:00', 'Dojang Central', '[1,3,5]', '18:00', 1),
  ('MZA_CENTRAL_ADULTOS', 'emanuel', 'Dojang Central · Juveniles y Adultos 19:30', 'Dojang Central', '[1,3,5]', '19:30', 1);

-- Cuentas ARS iniciales para modelo_ar y emanuel
INSERT OR IGNORE INTO caja_accounts (tenant_id, account_name, balance, is_apartado, notes) VALUES
  ('modelo_ar', 'Efectivo', 185000, 0, 'Caja física en Dojang'),
  ('modelo_ar', 'Transferencia / MP', 240000, 0, 'Alias / Mercado Pago'),
  ('modelo_ar', 'Banco', 95000, 0, 'Cuenta bancaria'),
  ('modelo_ar', 'Apartado Exámenes/Torneos', 140000, 1, 'Fondo reservado próximo examen'),
  ('emanuel', 'Efectivo Mendoza', 0, 0, 'Caja física en efectivo'),
  ('emanuel', 'Transferencia / Banco', 0, 0, 'Cuenta / Alias / CVU'),
  ('emanuel', 'Fondo Exámenes (Apartado)', 0, 1, 'Reservado mesa examinadora'),
  ('emanuel', 'Fondo Torneos (Apartado)', 0, 1, 'Reservado torneos / inscripciones'),
  ('pablo', 'Efectivo', 0, 0, 'Referencia espejo opcional'),
  ('pablo', 'Transferencia / MP', 0, 0, 'Referencia espejo opcional');

-- Alumnos ficticios realistas para Instructor Modelo (modelo_ar)
INSERT OR IGNORE INTO students (
  id, tenant_id, cognome_nome, nome_breve, sede, turno, grado, stato, modalidad_pago,
  fecha_nacimiento, dni, cellulare, tutor, salute_note, obra_social, bonificado,
  cuota_monto, pagado_hasta, proximo_cobro, cuota_estado, note_famiglia
) VALUES
  ('MOD-001', 'modelo_ar', 'Gómez Mateo', 'Mateo', 'Sede Centro', 'MZA_INF', '8° Kup (Amarillo)', 'Activo', 'Mensual', '12/05/2016', '46111222', '5492610001001', 'Laura Gómez', 'Sin observaciones.', 'OSDE', 'No', 35000, 'Dic 2026', 'Ene 2027', 'Al día', 'Hermano menor en prueba.'),
  ('MOD-002', 'modelo_ar', 'Peralta Valentina', 'Valentina', 'Sede Centro', 'MZA_INF', '6° Kup (Verde)', 'Activo', 'Mensual', '23/08/2015', '45222333', '5492610001002', 'Carlos Peralta', 'Alergia estacional leve.', 'OSEP', 'No', 35000, 'Nov 2026', 'Dic 2026', 'Vencida', 'Avisar por WhatsApp.'),
  ('MOD-003', 'modelo_ar', 'Quiroga Lucas', 'Lucas', 'Sede Centro', 'MZA_JUV', '4° Kup (Azul)', 'Activo', 'Mensual', '04/03/2003', '44333444', '5492610001003', '', 'Ninguna.', 'Swiss Medical', 'No', 38000, 'Dic 2026', 'Ene 2027', 'Al día', 'Prepara examen de fin de año.'),
  ('MOD-004', 'modelo_ar', 'Sosa Camila', 'Camila', 'Sede Centro', 'MZA_JUV', '2° Kup (Rojo)', 'Activo', 'Mensual', '19/11/2006', '47444555', '5492610001004', '', 'Ninguna.', 'OSEP', 'No', 38000, 'Nov 2026', 'Dic 2026', 'Este mes', 'Turno Juveniles.'),
  ('MOD-005', 'modelo_ar', 'Moyano Joaquín', 'Joaquín', 'Polideportivo Norte', 'MZA_NORTE', '9° Kup (Blanco/Amarillo)', 'Activo', 'Mensual', '08/12/2014', '45555666', '5492610001005', 'Ana Moyano', 'Usa lentes fuera del Dojang.', 'Sancor Salud', 'No', 32000, 'Dic 2026', 'Ene 2027', 'Al día', 'Cumpleaños de hoy.'),
  ('MOD-006', 'modelo_ar', 'Ferreyra Tomás', 'Tomás', 'Polideportivo Norte', 'MZA_NORTE', '10° Kup (Blanco)', 'Activo', 'Mensual', '15/09/2017', '48666777', '5492610001006', 'Marta Ferreyra', 'Ninguna.', 'OSEP', 'No', 32000, 'Nov 2026', 'Dic 2026', 'Vencida', 'Inscripto el mes pasado.');

-- Solicitud de clase de prueba modelo
INSERT OR IGNORE INTO trials (
  prova_id, tenant_id, nome_allievo, sede_scelta, turno_orario, telefono, fascia_eta, stato, note_interne
) VALUES
  ('PRV-MOD-01', 'modelo_ar', 'Benjamín Álvarez', 'Sede Centro', 'MZA_INF', '5492610001099', 'Infantil (7-11)', 'Prenotata', 'Consultó por Instagram.');

-- Movimientos iniciales modelo_ar
INSERT OR IGNORE INTO movements (id, tenant_id, fecha, student_id, alumno, sede, tipo, importe, metodo, detalle, mes_competenza) VALUES
  (1, 'modelo_ar', '02/12/2026 18:15', 'MOD-001', 'Gómez Mateo', 'Sede Centro', 'CUOTA: Mensual', 35000, 'Transferencia / MP', 'Cuota Diciembre 2026', '2026-12'),
  (2, 'modelo_ar', '03/12/2026 19:40', 'MOD-003', 'Quiroga Lucas', 'Sede Centro', 'CUOTA: Mensual', 38000, 'Efectivo', 'Cuota Diciembre 2026', '2026-12'),
  (3, 'modelo_ar', '05/12/2026 18:50', 'CAJA', 'Sede Centro', 'Sede Centro', 'GASTO: Escudos y focos', -25000, 'Efectivo', 'Reposición material de clase', '2026-12');

-- Examen Gup abierto modelo_ar
INSERT OR IGNORE INTO exams (
  id, tenant_id, fecha, tipo, evento, sede, tarifa_examen, estado, gruppi_orari, scadenza_iscrizioni, note_pubbliche
) VALUES
  ('EX-MOD-2026-12', 'modelo_ar', '2026-12-19', 'Examen Gup', 'Examen Gup Diciembre 2026', 'Sede Centro', 80000, 'Abierto', '17:00 Infantiles / 18:30 Juveniles', '2026-12-15', 'Presentarse con Dobok oficial limpio.');

INSERT OR IGNORE INTO exam_candidates (
  tenant_id, exam_id, student_id, alumno, sede, grupo, grado_actual, grado_aspira, planilla, pagado, total, aprobado, notas
) VALUES
  ('modelo_ar', 'EX-MOD-2026-12', 'MOD-001', 'Gómez Mateo', 'Sede Centro', '17:00', '8° Kup (Amarillo)', '7° Kup (Amarillo/Verde)', 'SÍ', 'SÍ', 80000, 'Pendiente', ''),
  ('modelo_ar', 'EX-MOD-2026-12', 'MOD-003', 'Quiroga Lucas', 'Sede Centro', '18:30', '4° Kup (Azul)', '3° Kup (Azul/Rojo)', 'SÍ', 'SÍ', 80000, 'Pendiente', ''),
  ('modelo_ar', 'EX-MOD-2026-12', 'MOD-004', 'Sosa Camila', 'Sede Centro', '18:30', '2° Kup (Rojo)', '1° Kup (Rojo/Negro)', 'SÍ', 'NO', 80000, 'Pendiente', ''),
  ('modelo_ar', 'EX-MOD-2026-12', 'MOD-005', 'Moyano Joaquín', 'Polideportivo Norte', '17:00', '9° Kup (Blanco/Amarillo)', '8° Kup (Amarillo)', 'NO', 'NO', 80000, 'Pendiente', '');

INSERT OR IGNORE INTO exam_expenses (id, tenant_id, exam_id, concepto, categoria, costo, notas) VALUES
  (1, 'modelo_ar', 'EX-MOD-2026-12', 'Alquiler salón adicional', 'Salón', 15000, 'Reserva confirmada');

-- Stock y pedidos modelo_ar
INSERT OR IGNORE INTO stock_items (id, tenant_id, articulo, categoria, disponible, en_camino, asignado_notas, precio_indicativo, archived) VALUES
  (1, 'modelo_ar', 'Dobok ITFU Blanco 140 cm', 'Dobok', 2, 1, '1 reservado para nuevo ingreso', 65000, 0),
  (2, 'modelo_ar', 'Protectores Pies/Manos Talle M', 'Accessori', 3, 0, 'Disponible en Dojang', 52000, 0);

INSERT OR IGNORE INTO material_orders (
  pedido_id, tenant_id, fecha, allievo, sede, telefono, resumen, detalle, quota_indicativa, stato, note_interne
) VALUES
  ('MAT-MOD-01', 'modelo_ar', '2026-12-06', 'Ferreyra Tomás', 'Polideportivo Norte', '5492610001006', 'Dobok ITFU 130 cm', 'Talle 130 · Blanco', 65000, 'Solicitado', 'Incluir en pedido mensual a Sabonim Pablo.');

-- Ruta volanteo modelo_ar
INSERT OR IGNORE INTO volanteo_routes (
  id, tenant_id, fecha, sede, objetivo, volantes, afiches, distancia_m, duracion_s, puntos_json, pines_json, notas
) VALUES
  ('VOL-MOD-01', 'modelo_ar', '2026-12-06', 'Sede Centro', 'Escuelas primarias zona centro', 180, 12, 2400, 2700, '[[-32.8895,-68.8458],[-32.8912,-68.8421],[-32.8930,-68.8445]]', '[{"lat":-32.8912,"lng":-68.8421,"tipo":"Escuela","nota":"Escuela primaria salida 12:30"}]', 'Buena recepción de padres.');
