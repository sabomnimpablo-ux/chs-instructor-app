-- Acceso granular al módulo CHS Internacional (preparado para futura migración a D1)
ALTER TABLE users ADD COLUMN internacional_access TEXT NOT NULL DEFAULT 'none';

UPDATE users SET internacional_access = 'full' WHERE id IN ('emanuel', 'pablo') OR role = 'master';
UPDATE users SET internacional_access = 'tomas_scoped' WHERE id = 'tomas_martini';
