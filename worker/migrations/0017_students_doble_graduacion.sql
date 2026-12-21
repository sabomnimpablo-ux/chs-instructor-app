-- Migración 0017: Flag doble_graduacion en students (último examen con doble salto de grado)
ALTER TABLE students ADD COLUMN doble_graduacion INTEGER NOT NULL DEFAULT 0;
