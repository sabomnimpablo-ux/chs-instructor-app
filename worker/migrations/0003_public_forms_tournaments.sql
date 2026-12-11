-- Red CHS 3 Niveles — Formularios Públicos Argentina y Torneos

ALTER TABLE students ADD COLUMN email TEXT DEFAULT '';
ALTER TABLE students ADD COLUMN direccion TEXT DEFAULT '';
ALTER TABLE students ADD COLUMN es_menor TEXT DEFAULT 'No';
ALTER TABLE students ADD COLUMN tutor_telefono TEXT DEFAULT '';
ALTER TABLE students ADD COLUMN retiro_autorizados TEXT DEFAULT '';
ALTER TABLE students ADD COLUMN contacto_emergencia TEXT DEFAULT '';

ALTER TABLE trials ADD COLUMN email TEXT DEFAULT '';
ALTER TABLE trials ADD COLUMN tutor TEXT DEFAULT '';

CREATE TABLE IF NOT EXISTS tournaments (
  id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  fecha TEXT NOT NULL,
  nombre TEXT NOT NULL,
  sede TEXT NOT NULL,
  estado TEXT NOT NULL DEFAULT 'Abierto',
  tarifa_inscripcion INTEGER NOT NULL DEFAULT 0,
  scadenza TEXT DEFAULT '',
  note_pubbliche TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (tenant_id, id)
);
CREATE INDEX IF NOT EXISTS idx_tournaments_tenant ON tournaments(tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS tournament_entries (
  id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  tournament_id TEXT NOT NULL,
  student_id TEXT DEFAULT '',
  alumno TEXT NOT NULL,
  dni TEXT DEFAULT '',
  fecha_nacimiento TEXT DEFAULT '',
  edad TEXT DEFAULT '',
  grado TEXT DEFAULT '',
  peso_kg TEXT DEFAULT '',
  sede TEXT DEFAULT '',
  telefono TEXT DEFAULT '',
  email TEXT DEFAULT '',
  es_menor TEXT NOT NULL DEFAULT 'No',
  tutor TEXT DEFAULT '',
  modalidad_tul INTEGER NOT NULL DEFAULT 1,
  modalidad_lucha INTEGER NOT NULL DEFAULT 0,
  pagado TEXT NOT NULL DEFAULT 'NO',
  notas TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (tenant_id, id)
);
CREATE INDEX IF NOT EXISTS idx_tournament_entries_tenant ON tournament_entries(tenant_id, tournament_id, created_at DESC);

INSERT OR IGNORE INTO tournaments (id, tenant_id, fecha, nombre, sede, estado, tarifa_inscripcion, scadenza, note_pubbliche)
VALUES
  ('TOR-MODELO-2026', 'modelo_ar', '2026-12-20', 'Torneo Provincial Mendoza ITFU', 'Mendoza', 'Abierto', 0, '', 'Presentarse con Dobok reglamentario y protecciones.'),
  ('TOR-EMANUEL-2026', 'emanuel', '2026-12-20', 'Torneo Provincial Mendoza ITFU', 'Mendoza', 'Abierto', 0, '', 'Presentarse con Dobok reglamentario y protecciones.');
