-- Migración 0014: Buzón breve de novedades / avisos al superior (Hub Operativo D1, 0 PII)

CREATE TABLE IF NOT EXISTS superior_notices (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  superior_id TEXT NOT NULL,
  instructor_name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'Novedad',
  priority TEXT NOT NULL DEFAULT 'normal' CHECK(priority IN ('baja', 'normal', 'alta')),
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'Pendiente' CHECK(status IN ('Pendiente', 'Leído', 'Resuelto')),
  reply TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_superior_notices_superior
  ON superior_notices(superior_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_superior_notices_tenant
  ON superior_notices(tenant_id, created_at DESC);
