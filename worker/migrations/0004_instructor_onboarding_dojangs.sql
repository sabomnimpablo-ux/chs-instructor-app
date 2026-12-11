-- Red CHS 3 Niveles — Onboarding de Instructores, Dojangs y Censo Declarado

ALTER TABLE users ADD COLUMN phone TEXT DEFAULT '';
ALTER TABLE users ADD COLUMN email TEXT DEFAULT '';
ALTER TABLE users ADD COLUMN dni TEXT DEFAULT '';
ALTER TABLE users ADD COLUMN fecha_nacimiento TEXT DEFAULT '';
ALTER TABLE users ADD COLUMN localidad TEXT DEFAULT '';
ALTER TABLE users ADD COLUMN last_dan_exam_date TEXT DEFAULT '';
ALTER TABLE users ADD COLUMN declared_students_kids INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN declared_students_adults INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN declared_students_total INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN onboarding_notes TEXT DEFAULT '';
ALTER TABLE users ADD COLUMN invite_code TEXT DEFAULT '';

CREATE TABLE IF NOT EXISTS dojangs (
  id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  nombre TEXT NOT NULL,
  direccion TEXT DEFAULT '',
  localidad TEXT DEFAULT '',
  condicion_salon TEXT DEFAULT '',
  contacto_salon TEXT DEFAULT '',
  notas TEXT DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (tenant_id, id)
);
CREATE INDEX IF NOT EXISTS idx_dojangs_tenant ON dojangs(tenant_id, active);

ALTER TABLE groups_turnos ADD COLUMN dojang_id TEXT DEFAULT '';

ALTER TABLE network_rollups ADD COLUMN declared_students_total INTEGER NOT NULL DEFAULT 0;
ALTER TABLE network_rollups ADD COLUMN declared_students_kids INTEGER NOT NULL DEFAULT 0;
ALTER TABLE network_rollups ADD COLUMN declared_students_adults INTEGER NOT NULL DEFAULT 0;
ALTER TABLE network_rollups ADD COLUMN localidad TEXT DEFAULT '';
ALTER TABLE network_rollups ADD COLUMN phone TEXT DEFAULT '';

UPDATE users
SET invite_code = lower(hex(randomblob(8)))
WHERE role IN ('director_line', 'master') AND (invite_code IS NULL OR invite_code = '');

INSERT OR IGNORE INTO dojangs (id, tenant_id, nombre, active)
SELECT DISTINCT 'DOJ_' || lower(hex(randomblob(3))), tenant_id, sede, 1
FROM groups_turnos
WHERE active = 1
  AND sede != ''
  AND NOT EXISTS (
    SELECT 1 FROM dojangs d
    WHERE d.tenant_id = groups_turnos.tenant_id AND d.nombre = groups_turnos.sede
  );
