-- Used phones: negotiable price floor, in piasters (0 = not set).
ALTER TABLE phones ADD COLUMN min_sale_price INTEGER NOT NULL DEFAULT 0;
