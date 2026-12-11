-- Red CHS — Usuario de acceso editable (login_handle) y enlace público editable (public_slug) con redirecciones

ALTER TABLE users ADD COLUMN login_handle TEXT DEFAULT '';
ALTER TABLE users ADD COLUMN public_slug TEXT DEFAULT '';

UPDATE users SET login_handle = id WHERE login_handle IS NULL OR login_handle = '';
UPDATE users SET public_slug = id WHERE public_slug IS NULL OR public_slug = '';

CREATE UNIQUE INDEX IF NOT EXISTS idx_users_login_handle ON users(login_handle);
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_public_slug ON users(public_slug);

CREATE TABLE IF NOT EXISTS slug_redirects (
  old_slug TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (tenant_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_slug_redirects_tenant ON slug_redirects(tenant_id);
