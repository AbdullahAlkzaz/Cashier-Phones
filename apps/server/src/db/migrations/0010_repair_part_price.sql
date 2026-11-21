-- Customer-facing price of a repair part (snapshot of the product sale price).
ALTER TABLE repair_parts ADD COLUMN unit_price INTEGER NOT NULL DEFAULT 0;
