-- Migración 0016: Fechas de ingreso y última graduación, Mención Especial, Doble Graduación y migración Kup -> Gup
-- (Nota: 0015_dojang_logos.sql ya existía en este workspace, por eso esta migración toma el número 0016.)

ALTER TABLE students ADD COLUMN fecha_ingreso TEXT NOT NULL DEFAULT '';
ALTER TABLE students ADD COLUMN fecha_ultima_graduacion TEXT NOT NULL DEFAULT '';
ALTER TABLE students ADD COLUMN mencion_especial INTEGER NOT NULL DEFAULT 0;

ALTER TABLE exam_candidates ADD COLUMN mencion_especial INTEGER NOT NULL DEFAULT 0;
ALTER TABLE exam_candidates ADD COLUMN doble_graduacion INTEGER NOT NULL DEFAULT 0;

UPDATE students
SET grado = REPLACE(REPLACE(REPLACE(grado, 'Kup', 'Gup'), 'kup', 'gup'), 'KUP', 'GUP')
WHERE grado LIKE '%Kup%' OR grado LIKE '%kup%' OR grado LIKE '%KUP%';

UPDATE exam_candidates
SET grado_actual = REPLACE(REPLACE(REPLACE(grado_actual, 'Kup', 'Gup'), 'kup', 'gup'), 'KUP', 'GUP')
WHERE grado_actual LIKE '%Kup%' OR grado_actual LIKE '%kup%' OR grado_actual LIKE '%KUP%';

UPDATE exam_candidates
SET grado_aspira = REPLACE(REPLACE(REPLACE(grado_aspira, 'Kup', 'Gup'), 'kup', 'gup'), 'KUP', 'GUP')
WHERE grado_aspira LIKE '%Kup%' OR grado_aspira LIKE '%kup%' OR grado_aspira LIKE '%KUP%';

UPDATE tournament_entries
SET grado = REPLACE(REPLACE(REPLACE(grado, 'Kup', 'Gup'), 'kup', 'gup'), 'KUP', 'GUP')
WHERE grado LIKE '%Kup%' OR grado LIKE '%kup%' OR grado LIKE '%KUP%';
