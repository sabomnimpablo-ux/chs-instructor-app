-- 0012_payment_plans.sql
-- Planes de pago editables por tenant (Packs Iniciales, Abonos, Descuento Familiar y Matrícula anual).
ALTER TABLE users ADD COLUMN payment_plans_json TEXT NOT NULL DEFAULT '';
