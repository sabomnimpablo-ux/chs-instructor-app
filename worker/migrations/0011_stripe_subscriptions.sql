-- Red CHS — Suscripción 11,17 €/mes con Stripe + respaldo manual (chs-red-api v1.13.0)
-- Modelo: 7 días sin tarjeta → 30 días gratis con tarjeta (Stripe trial) → 11,17 €/mes desde el día 31.

ALTER TABLE users ADD COLUMN stripe_customer_id TEXT DEFAULT NULL;
ALTER TABLE users ADD COLUMN stripe_subscription_id TEXT DEFAULT NULL;
ALTER TABLE users ADD COLUMN stripe_status TEXT DEFAULT '';
ALTER TABLE users ADD COLUMN stripe_cancel_at_period_end INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN trial_used INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_users_stripe_customer ON users(stripe_customer_id);
CREATE INDEX IF NOT EXISTS idx_users_stripe_subscription ON users(stripe_subscription_id);

-- Deduplicación idempotente de webhooks Stripe (excluida del backup semanal)
CREATE TABLE IF NOT EXISTS stripe_events (
  event_id TEXT PRIMARY KEY,
  event_type TEXT NOT NULL DEFAULT '',
  received_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Auditoría de cobros (Stripe automáticos y acreditaciones manuales +30d)
CREATE TABLE IF NOT EXISTS subscription_payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('stripe', 'manual')),
  amount_cents INTEGER NOT NULL DEFAULT 1117,
  currency TEXT NOT NULL DEFAULT 'EUR',
  period_end TEXT DEFAULT '',
  external_ref TEXT DEFAULT NULL,
  note TEXT DEFAULT '',
  created_by TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_sub_payments_tenant ON subscription_payments(tenant_id, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_sub_payments_ext ON subscription_payments(source, external_ref) WHERE external_ref IS NOT NULL;

-- Autoridades exentas de forma explícita (Maestro y Pablo). El resto de cuentas existentes conserva su estado actual.
UPDATE users
SET billing_exempt = 1, subscription_status = 'active', plan_code = 'exempt'
WHERE role = 'master' OR id = 'pablo';
