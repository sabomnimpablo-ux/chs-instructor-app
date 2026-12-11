-- Red CHS — Suscripciones Etapa 1 (30 días prueba, gracia 7 días, cortesía exenta, datos de cobro del director)

ALTER TABLE users ADD COLUMN billing_exempt INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN subscription_status TEXT NOT NULL DEFAULT 'trial';
ALTER TABLE users ADD COLUMN paid_until TEXT DEFAULT '';
ALTER TABLE users ADD COLUMN plan_code TEXT NOT NULL DEFAULT 'red_chs';
ALTER TABLE users ADD COLUMN billing_notes TEXT DEFAULT '';
ALTER TABLE users ADD COLUMN billing_instructions TEXT DEFAULT '';

-- Autoridades y cuentas base exentas de cobro (cortesía vitalicia)
UPDATE users
SET billing_exempt = 1, subscription_status = 'active', plan_code = 'exempt'
WHERE role IN ('master', 'director_line');

-- Instructores existentes sin fecha: 30 días de prueba desde hoy
UPDATE users
SET subscription_status = 'trial',
    paid_until = date('now', '+30 days')
WHERE role = 'instructor_ar' AND (paid_until IS NULL OR paid_until = '');
