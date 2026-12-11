-- Migración 0009: Apto médico y estado físico de Libreta ITFU en ficha de alumno
ALTER TABLE students ADD COLUMN apto_medico TEXT NOT NULL DEFAULT 'Pendiente';
ALTER TABLE students ADD COLUMN libreta_estado TEXT NOT NULL DEFAULT 'Falta traer';
