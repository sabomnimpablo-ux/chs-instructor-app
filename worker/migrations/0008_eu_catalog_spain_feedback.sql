-- Migración 0008: Catálogo local EUR, Modo España (RGPD + Imagen) y Buzón de Sugerencias/Ajustes desde IA

ALTER TABLE users ADD COLUMN legal_notice_text TEXT DEFAULT '';
ALTER TABLE students ADD COLUMN autoriza_imagen TEXT DEFAULT '';
ALTER TABLE students ADD COLUMN rgpd_aceptado TEXT DEFAULT '';

CREATE TABLE IF NOT EXISTS tenant_catalog_items (
  id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  categoria TEXT NOT NULL DEFAULT 'Protecciones',
  subcategoria TEXT DEFAULT '',
  nombre TEXT NOT NULL,
  variantes_json TEXT NOT NULL DEFAULT '["Único"]',
  precio_publico REAL DEFAULT 0,
  notas TEXT DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 100,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (tenant_id, id)
);
CREATE INDEX IF NOT EXISTS idx_tenant_catalog_tenant ON tenant_catalog_items(tenant_id, active, sort_order);

CREATE TABLE IF NOT EXISTS feedback_requests (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  user_display_name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'Mejora',
  title TEXT NOT NULL,
  detail TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'Pendiente' CHECK(status IN ('Pendiente', 'En curso', 'Resuelto')),
  admin_reply TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_feedback_status_created ON feedback_requests(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_feedback_tenant ON feedback_requests(tenant_id, created_at DESC);
