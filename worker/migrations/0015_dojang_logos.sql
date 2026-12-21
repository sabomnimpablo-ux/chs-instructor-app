-- Logos opcionales por salón/Dojang para tarjetas digitales de Red CHS
ALTER TABLE dojangs ADD COLUMN logo_data_uri TEXT NOT NULL DEFAULT '';
ALTER TABLE dojangs ADD COLUMN logo_bg TEXT NOT NULL DEFAULT 'auto';
