-- Migration 0010: Traslado por artículo en Catálogo AR, desactivación Escalón 4 y módulo Recepción/Sahyonim (master)

ALTER TABLE catalog_items ADD COLUMN traslado_ars INTEGER NOT NULL DEFAULT 0;

UPDATE catalog_items
SET traslado_ars = 2000
WHERE id IN (
  'CAT_001','CAT_002','CAT_003','CAT_004','CAT_005','CAT_006','CAT_007','CAT_008','CAT_009','CAT_010',
  'CAT_011','CAT_012','CAT_013',
  'CAT_030','CAT_031','CAT_032',
  'CAT_038','CAT_039','CAT_040','CAT_042',
  'CAT_046','CAT_047','CAT_048','CAT_049','CAT_050','CAT_051','CAT_052','CAT_053','CAT_057'
);

UPDATE catalog_items
SET traslado_ars = 1000
WHERE id IN (
  'CAT_020','CAT_023','CAT_024','CAT_025','CAT_026','CAT_027','CAT_028','CAT_029',
  'CAT_034','CAT_035','CAT_036','CAT_037','CAT_041',
  'CAT_043','CAT_044','CAT_045','CAT_054','CAT_055'
);

UPDATE users SET catalog_tier = 3 WHERE catalog_tier = 4;
UPDATE users SET catalog_tier = 3 WHERE role != 'master' AND catalog_tier = 5;

CREATE TABLE IF NOT EXISTS master_receipts (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  fecha_pedido TEXT NOT NULL,
  fecha_llegada TEXT NOT NULL,
  items_json TEXT NOT NULL DEFAULT '[]',
  total_sahyonim_ars INTEGER NOT NULL DEFAULT 0,
  estado_pago TEXT NOT NULL DEFAULT 'Pendiente' CHECK(estado_pago IN ('Pendiente', 'Pagado')),
  fecha_pago TEXT,
  stock_synced INTEGER NOT NULL DEFAULT 1,
  notas TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_master_receipts_tenant ON master_receipts(tenant_id, fecha_llegada DESC);
