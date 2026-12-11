-- Red CHS 3 Niveles — Esquema D1 (SQLite)

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('master', 'director_line', 'instructor_ar')),
  dan_rank INTEGER NOT NULL DEFAULT 1,
  superior_id TEXT,
  formal_address TEXT NOT NULL DEFAULT 'vos' CHECK(formal_address IN ('vos', 'usted')),
  locale TEXT NOT NULL DEFAULT 'es-AR',
  currency TEXT NOT NULL DEFAULT 'ARS',
  currency_symbol TEXT NOT NULL DEFAULT '$',
  student_id_prefix TEXT NOT NULL DEFAULT 'AR01-',
  timezone TEXT NOT NULL DEFAULT 'America/Argentina/Mendoza',
  pin_salt TEXT NOT NULL,
  pin_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'Activo' CHECK(status IN ('Activo', 'Pausado')),
  ai_quota_day INTEGER NOT NULL DEFAULT 50,
  sedes_note TEXT DEFAULT '',
  cuota_default_ars INTEGER NOT NULL DEFAULT 35000,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS idempotency_keys (
  tenant_id TEXT NOT NULL,
  req_id TEXT NOT NULL,
  action TEXT NOT NULL,
  response_json TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (tenant_id, req_id)
);

CREATE TABLE IF NOT EXISTS rate_limits (
  bucket_key TEXT PRIMARY KEY,
  count INTEGER NOT NULL DEFAULT 0,
  reset_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS groups_turnos (
  id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  label TEXT NOT NULL,
  sede TEXT NOT NULL,
  days_json TEXT NOT NULL DEFAULT '[1,3]',
  schedule_time TEXT DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (tenant_id, id)
);
CREATE INDEX IF NOT EXISTS idx_groups_tenant ON groups_turnos(tenant_id);

CREATE TABLE IF NOT EXISTS students (
  id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  cognome_nome TEXT NOT NULL,
  nome_breve TEXT NOT NULL,
  sede TEXT NOT NULL,
  turno TEXT NOT NULL,
  grado TEXT NOT NULL DEFAULT '10° Kup (Blanco)',
  stato TEXT NOT NULL DEFAULT 'Activo',
  modalidad_pago TEXT NOT NULL DEFAULT 'Mensual',
  fecha_nacimiento TEXT DEFAULT '',
  dni TEXT DEFAULT '',
  cellulare TEXT DEFAULT '',
  tutor TEXT DEFAULT '',
  salute_note TEXT DEFAULT '',
  obra_social TEXT DEFAULT '',
  bonificado TEXT DEFAULT 'No',
  cuota_monto INTEGER NOT NULL DEFAULT 35000,
  pagado_hasta TEXT DEFAULT '',
  proximo_cobro TEXT DEFAULT '',
  cuota_estado TEXT NOT NULL DEFAULT 'Pendiente',
  note_famiglia TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (tenant_id, id)
);
CREATE INDEX IF NOT EXISTS idx_students_tenant_stato ON students(tenant_id, stato);

CREATE TABLE IF NOT EXISTS trials (
  prova_id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  nome_allievo TEXT NOT NULL,
  sede_scelta TEXT NOT NULL,
  turno_orario TEXT DEFAULT '',
  telefono TEXT DEFAULT '',
  fascia_eta TEXT DEFAULT 'Infantil',
  stato TEXT NOT NULL DEFAULT 'Prenotata',
  note_interne TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (tenant_id, prova_id)
);
CREATE INDEX IF NOT EXISTS idx_trials_tenant ON trials(tenant_id, stato);

CREATE TABLE IF NOT EXISTS attendance (
  tenant_id TEXT NOT NULL,
  date_str TEXT NOT NULL,
  group_id TEXT NOT NULL,
  student_id TEXT NOT NULL,
  student_name TEXT NOT NULL,
  sede TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL CHECK(status IN ('SÍ', 'NO', 'PRUEBA')),
  note TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (tenant_id, date_str, group_id, student_id, student_name)
);
CREATE INDEX IF NOT EXISTS idx_attendance_tenant_date ON attendance(tenant_id, date_str);

CREATE TABLE IF NOT EXISTS caja_accounts (
  tenant_id TEXT NOT NULL,
  account_name TEXT NOT NULL,
  balance INTEGER NOT NULL DEFAULT 0,
  is_apartado INTEGER NOT NULL DEFAULT 0,
  notes TEXT DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (tenant_id, account_name)
);

CREATE TABLE IF NOT EXISTS movements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL,
  fecha TEXT NOT NULL,
  student_id TEXT DEFAULT '',
  alumno TEXT DEFAULT '',
  sede TEXT DEFAULT '',
  tipo TEXT NOT NULL,
  importe INTEGER NOT NULL,
  metodo TEXT NOT NULL,
  detalle TEXT DEFAULT '',
  mes_competenza TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_movements_tenant ON movements(tenant_id, id DESC);

CREATE TABLE IF NOT EXISTS tariff_rules (
  code TEXT PRIMARY KEY,
  category TEXT NOT NULL,
  title TEXT NOT NULL,
  public_arancel_ars INTEGER NOT NULL DEFAULT 0,
  base_deduction_ars INTEGER NOT NULL DEFAULT 0,
  default_free_count INTEGER NOT NULL DEFAULT 0,
  commission_mode TEXT NOT NULL CHECK(commission_mode IN ('dan_pct', 'fixed_escalon', 'none')),
  fixed_amount_ars INTEGER NOT NULL DEFAULT 0,
  min_dan_visible INTEGER NOT NULL DEFAULT 1,
  notes TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS exams (
  id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  fecha TEXT NOT NULL,
  tipo TEXT NOT NULL DEFAULT 'Examen Gup',
  evento TEXT NOT NULL,
  sede TEXT NOT NULL,
  tarifa_examen INTEGER NOT NULL DEFAULT 80000,
  estado TEXT NOT NULL DEFAULT 'Abierto',
  gruppi_orari TEXT DEFAULT '',
  scadenza_iscrizioni TEXT DEFAULT '',
  note_pubbliche TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (tenant_id, id)
);
CREATE INDEX IF NOT EXISTS idx_exams_tenant ON exams(tenant_id, estado);

CREATE TABLE IF NOT EXISTS exam_candidates (
  tenant_id TEXT NOT NULL,
  exam_id TEXT NOT NULL,
  student_id TEXT NOT NULL,
  alumno TEXT NOT NULL,
  sede TEXT NOT NULL DEFAULT '',
  grupo TEXT DEFAULT '',
  grado_actual TEXT DEFAULT '',
  grado_aspira TEXT DEFAULT '',
  planilla TEXT NOT NULL DEFAULT 'NO',
  pagado TEXT NOT NULL DEFAULT 'NO',
  total INTEGER NOT NULL DEFAULT 0,
  aprobado TEXT NOT NULL DEFAULT 'Pendiente',
  notas TEXT DEFAULT '',
  PRIMARY KEY (tenant_id, exam_id, student_id)
);

CREATE TABLE IF NOT EXISTS exam_expenses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL,
  exam_id TEXT NOT NULL,
  concepto TEXT NOT NULL,
  categoria TEXT DEFAULT 'General',
  costo INTEGER NOT NULL DEFAULT 0,
  notas TEXT DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_exam_expenses_exam ON exam_expenses(tenant_id, exam_id);

CREATE TABLE IF NOT EXISTS stock_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL,
  articulo TEXT NOT NULL,
  categoria TEXT NOT NULL DEFAULT 'Dobok',
  disponible INTEGER NOT NULL DEFAULT 0,
  en_camino INTEGER NOT NULL DEFAULT 0,
  asignado_notas TEXT DEFAULT '',
  precio_indicativo INTEGER NOT NULL DEFAULT 0,
  archived INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_stock_tenant ON stock_items(tenant_id);

CREATE TABLE IF NOT EXISTS material_orders (
  pedido_id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  fecha TEXT NOT NULL,
  allievo TEXT NOT NULL,
  sede TEXT DEFAULT '',
  telefono TEXT DEFAULT '',
  resumen TEXT NOT NULL,
  detalle TEXT DEFAULT '',
  quota_indicativa INTEGER NOT NULL DEFAULT 0,
  stato TEXT NOT NULL DEFAULT 'Solicitado',
  note_interne TEXT DEFAULT '',
  PRIMARY KEY (tenant_id, pedido_id)
);

CREATE TABLE IF NOT EXISTS volanteo_routes (
  id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  fecha TEXT NOT NULL,
  sede TEXT DEFAULT '',
  objetivo TEXT NOT NULL,
  volantes INTEGER NOT NULL DEFAULT 0,
  afiches INTEGER NOT NULL DEFAULT 0,
  distancia_m INTEGER NOT NULL DEFAULT 0,
  duracion_s INTEGER NOT NULL DEFAULT 0,
  puntos_json TEXT NOT NULL DEFAULT '[]',
  pines_json TEXT NOT NULL DEFAULT '[]',
  notas TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (tenant_id, id)
);
CREATE INDEX IF NOT EXISTS idx_volanteo_tenant ON volanteo_routes(tenant_id, fecha DESC);

CREATE TABLE IF NOT EXISTS network_rollups (
  tenant_id TEXT PRIMARY KEY,
  superior_id TEXT,
  display_name TEXT NOT NULL,
  dan_rank INTEGER NOT NULL,
  sedes_count INTEGER NOT NULL DEFAULT 0,
  turnos_count INTEGER NOT NULL DEFAULT 0,
  active_students INTEGER NOT NULL DEFAULT 0,
  inactive_students INTEGER NOT NULL DEFAULT 0,
  kids_count INTEGER NOT NULL DEFAULT 0,
  adults_count INTEGER NOT NULL DEFAULT 0,
  attendance_month_pct INTEGER NOT NULL DEFAULT 0,
  low_attendance_alerts INTEGER NOT NULL DEFAULT 0,
  fee_alerts_count INTEGER NOT NULL DEFAULT 0,
  trials_month_count INTEGER NOT NULL DEFAULT 0,
  volanteo_flyers_month INTEGER NOT NULL DEFAULT 0,
  last_activity TEXT DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_rollups_superior ON network_rollups(superior_id);

CREATE TABLE IF NOT EXISTS network_events (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  superior_id TEXT,
  fecha TEXT NOT NULL,
  tipo TEXT NOT NULL,
  evento TEXT NOT NULL,
  instructor_name TEXT NOT NULL,
  grado_dan INTEGER NOT NULL,
  cantidad INTEGER NOT NULL DEFAULT 0,
  libres INTEGER NOT NULL DEFAULT 0,
  comisionables INTEGER NOT NULL DEFAULT 0,
  detalle TEXT DEFAULT '',
  instructor_commission_ars INTEGER NOT NULL DEFAULT 0,
  superior_commission_ars INTEGER NOT NULL DEFAULT 0,
  estado TEXT NOT NULL DEFAULT 'Reportado',
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_net_events_superior ON network_events(superior_id);

CREATE TABLE IF NOT EXISTS international_snapshots (
  region_key TEXT PRIMARY KEY,
  responsable TEXT NOT NULL,
  pais TEXT NOT NULL,
  sedes INTEGER NOT NULL DEFAULT 0,
  activos INTEGER NOT NULL DEFAULT 0,
  kids INTEGER NOT NULL DEFAULT 0,
  adultos INTEGER NOT NULL DEFAULT 0,
  instructores INTEGER NOT NULL DEFAULT 0,
  saldo_ars INTEGER NOT NULL DEFAULT 0,
  saldo_eur REAL NOT NULL DEFAULT 0,
  notas TEXT DEFAULT '',
  updated_at TEXT NOT NULL
);
