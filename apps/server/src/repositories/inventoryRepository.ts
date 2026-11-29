import type { Db } from "../db/index.js";

export interface Page<T> {
  items: T[];
  page: number;
  page_size: number;
  total: number;
}

export function listCategories(
  db: Db,
  search: string,
): Array<Record<string, unknown>> {
  return db
    .prepare(
      `
    SELECT c.id, c.name, c.is_active,
      (SELECT COUNT(*) FROM products p WHERE p.category_id = c.id) AS product_count
    FROM categories c
    WHERE c.name LIKE ? COLLATE NOCASE
    ORDER BY c.name COLLATE NOCASE, c.id
  `,
    )
    .all(`%${search}%`) as Array<Record<string, unknown>>;
}

export function findCategory(
  db: Db,
  id: number,
): { id: number; name: string; is_active: number } | undefined {
  return db
    .prepare("SELECT id, name, is_active FROM categories WHERE id = ?")
    .get(id) as { id: number; name: string; is_active: number } | undefined;
}

export function categoryProductCount(db: Db, id: number): number {
  return (
    db
      .prepare("SELECT COUNT(*) AS count FROM products WHERE category_id = ?")
      .get(id) as { count: number }
  ).count;
}

export function insertCategory(db: Db, name: string): number {
  return Number(
    db.prepare("INSERT INTO categories(name) VALUES (?)").run(name)
      .lastInsertRowid,
  );
}

export function updateCategory(
  db: Db,
  id: number,
  changes: { name?: string; is_active?: boolean },
): void {
  if (changes.name !== undefined)
    db.prepare("UPDATE categories SET name = ? WHERE id = ?").run(
      changes.name,
      id,
    );
  if (changes.is_active !== undefined)
    db.prepare("UPDATE categories SET is_active = ? WHERE id = ?").run(
      changes.is_active ? 1 : 0,
      id,
    );
}

export function deleteCategory(db: Db, id: number): void {
  db.prepare("DELETE FROM categories WHERE id = ?").run(id);
}

export function listProducts(
  db: Db,
  input: {
    search: string;
    categoryId?: number;
    type?: string;
    active?: string;
    stock?: string;
    page: number;
    pageSize: number;
  },
): Page<Record<string, unknown>> {
  const qty = `COALESCE((SELECT SUM(sm.qty_change) FROM stock_movements sm WHERE sm.product_id = p.id), 0)`;
  const where = [
    "(p.name LIKE ? COLLATE NOCASE OR COALESCE(p.sku, '') LIKE ? COLLATE NOCASE OR COALESCE(p.barcode, '') LIKE ? COLLATE NOCASE)",
  ];
  const params: Array<string | number> = [
    `%${input.search}%`,
    `%${input.search}%`,
    `%${input.search}%`,
  ];
  if (input.categoryId !== undefined) {
    where.push("p.category_id = ?");
    params.push(input.categoryId);
  }
  if (input.type !== undefined) {
    where.push("p.type = ?");
    params.push(input.type);
  }
  if (input.active !== undefined) {
    where.push("p.is_active = ?");
    params.push(Number(input.active));
  }
  if (input.stock === "low") {
    where.push(`(${qty}) > 0 AND (${qty}) <= p.min_qty`);
  } else if (input.stock === "out") {
    where.push(`(${qty}) <= 0`);
  }
  const filter = where.join(" AND ");
  const total = (
    db
      .prepare(`SELECT COUNT(*) AS count FROM products p WHERE ${filter}`)
      .get(...params) as { count: number }
  ).count;
  const offset = (input.page - 1) * input.pageSize;
  const items = db
    .prepare(
      `
    SELECT p.id, p.name, p.sku, p.barcode, p.type, p.category_id, c.name AS category_name,
      p.cost_price, p.sale_price, p.min_qty, p.image_path, p.thumb_path, p.is_active,
      ${qty} AS current_qty,
      CASE WHEN ${qty} <= 0 THEN 'out' WHEN ${qty} <= p.min_qty THEN 'low' ELSE 'in' END AS stock_status,
      p.created_at
    FROM products p LEFT JOIN categories c ON c.id = p.category_id
    WHERE ${filter}
    ORDER BY p.name COLLATE NOCASE, p.id
    LIMIT ? OFFSET ?
  `,
    )
    .all(...params, input.pageSize, offset) as Array<Record<string, unknown>>;
  return { items, page: input.page, page_size: input.pageSize, total };
}

/** Truth for the product balance: SUM(stock_movements). products.qty is only a cached projection. */
export function currentProductQtyFromMovements(
  db: Db,
  productId: number,
): number {
  return (
    db
      .prepare(
        "SELECT COALESCE(SUM(qty_change), 0) AS qty FROM stock_movements WHERE product_id = ?",
      )
      .get(productId) as { qty: number }
  ).qty;
}

export function findProduct(
  db: Db,
  id: number,
): Record<string, unknown> | undefined {
  return db
    .prepare(
      `
    SELECT p.id, p.name, p.sku, p.barcode, p.type, p.category_id, c.name AS category_name,
      p.cost_price, p.sale_price, p.min_qty, p.image_path, p.thumb_path, p.is_active,
      COALESCE((SELECT SUM(sm.qty_change) FROM stock_movements sm WHERE sm.product_id = p.id), 0) AS current_qty
    FROM products p LEFT JOIN categories c ON c.id = p.category_id WHERE p.id = ?
  `,
    )
    .get(id) as Record<string, unknown> | undefined;
}

export function productReferenceCount(db: Db, id: number): number {
  const stock = (
    db
      .prepare(
        "SELECT COUNT(*) AS count FROM stock_movements WHERE product_id = ?",
      )
      .get(id) as { count: number }
  ).count;
  const parts = (
    db
      .prepare(
        "SELECT COUNT(*) AS count FROM repair_parts WHERE product_id = ?",
      )
      .get(id) as { count: number }
  ).count;
  return stock + parts;
}

export function insertProduct(db: Db, input: Record<string, unknown>): number {
  return Number(
    db
      .prepare(
        `
    INSERT INTO products(name, sku, barcode, type, category_id, cost_price, sale_price, min_qty)
    VALUES (@name, @sku, @barcode, @type, @category_id, @cost_price, @sale_price, @min_qty)
  `,
      )
      .run(input).lastInsertRowid,
  );
}

export function setProductSku(db: Db, id: number, sku: string): void {
  db.prepare("UPDATE products SET sku = ? WHERE id = ?").run(sku, id);
}

export function updateProduct(
  db: Db,
  id: number,
  input: Record<string, unknown>,
): void {
  const fields = [
    "name",
    "sku",
    "barcode",
    "type",
    "category_id",
    "cost_price",
    "sale_price",
    "min_qty",
  ].filter((key) => input[key] !== undefined);
  if (!fields.length) return;
  const set = fields.map((key) => `${key} = @${key}`).join(", ");
  db.prepare(`UPDATE products SET ${set} WHERE id = @id`).run({ ...input, id });
}

export function updateProductImages(
  db: Db,
  id: number,
  imagePath: string | null,
  thumbPath: string | null,
): void {
  db.prepare(
    "UPDATE products SET image_path = ?, thumb_path = ? WHERE id = ?",
  ).run(imagePath, thumbPath, id);
}

export function setProductActive(db: Db, id: number, active: boolean): void {
  db.prepare("UPDATE products SET is_active = ? WHERE id = ?").run(
    active ? 1 : 0,
    id,
  );
}

export function listPhones(
  db: Db,
  input: {
    search: string;
    status?: string;
    condition?: string;
    page: number;
    pageSize: number;
  },
): Page<Record<string, unknown>> {
  const where = [
    "(brand LIKE ? COLLATE NOCASE OR model LIKE ? COLLATE NOCASE OR imei LIKE ? OR COALESCE(imei2, '') LIKE ?)",
  ];
  const params: Array<string | number> = [
    `%${input.search}%`,
    `%${input.search}%`,
    `%${input.search}%`,
    `%${input.search}%`,
  ];
  if (input.status !== undefined) {
    where.push("status = ?");
    params.push(input.status);
  }
  if (input.condition !== undefined) {
    where.push("condition = ?");
    params.push(input.condition);
  }
  const filter = where.join(" AND ");
  const total = (
    db
      .prepare(`SELECT COUNT(*) AS count FROM phones WHERE ${filter}`)
      .get(...params) as { count: number }
  ).count;
  const offset = (input.page - 1) * input.pageSize;
  const items = db
    .prepare(
      `
    SELECT p.id, p.brand, p.model, p.storage, p.color, p.serial, p.imei, p.imei2,
      p.condition, p.condition_notes, p.cost_price, p.sale_price, p.min_sale_price,
      p.status, p.image_path, p.thumb_path, p.created_at,
      (SELECT COUNT(*) FROM phone_images img WHERE img.phone_id = p.id) AS image_count,
      (SELECT s.name FROM purchase_items item
         JOIN purchase_invoices inv ON inv.id = item.invoice_id
         LEFT JOIN suppliers s ON s.id = inv.supplier_id
        WHERE item.id = p.purchase_item_id) AS supplier_name,
      CAST(julianday('now') - julianday(p.created_at) AS INTEGER) AS days_in_stock
    FROM phones p WHERE ${filter}
    ORDER BY p.created_at DESC, p.id DESC LIMIT ? OFFSET ?
  `,
    )
    .all(...params, input.pageSize, offset) as Array<Record<string, unknown>>;
  return { items, page: input.page, page_size: input.pageSize, total };
}

/** Read-only dashboard figures. Product balances come from movements, never products.qty. */
export function inventorySummary(db: Db, month: string) {
  const qty = `COALESCE((SELECT SUM(sm.qty_change) FROM stock_movements sm WHERE sm.product_id = p.id), 0)`;
  const products = db
    .prepare(
      `
    WITH balances AS (
      SELECT p.cost_price, p.min_qty, ${qty} AS qty
      FROM products p WHERE p.is_active = 1
    )
    SELECT COUNT(*) AS active_products,
      COALESCE(SUM(CASE WHEN qty > 0 AND qty <= min_qty THEN 1 ELSE 0 END), 0) AS low_stock_products,
      COALESCE(SUM(CASE WHEN qty <= 0 THEN 1 ELSE 0 END), 0) AS out_of_stock_products,
      COALESCE(SUM(qty * cost_price), 0) AS stock_value
    FROM balances
  `,
    )
    .get() as {
    active_products: number;
    low_stock_products: number;
    out_of_stock_products: number;
    stock_value: number;
  };
  const phones = db
    .prepare(
      `
    SELECT COUNT(*) AS phones_total,
      COALESCE(SUM(CASE WHEN status = 'in_stock' THEN 1 ELSE 0 END), 0) AS phones_available,
      COALESCE(SUM(CASE WHEN status = 'in_stock' THEN cost_price ELSE 0 END), 0) AS phones_available_cost
    FROM phones
  `,
    )
    .get() as {
    phones_total: number;
    phones_available: number;
    phones_available_cost: number;
  };
  const sold = db
    .prepare(
      `
    SELECT COUNT(DISTINCT item.phone_id) AS sold_this_month
    FROM sales_items item
    JOIN sales_invoices inv ON inv.id = item.invoice_id
    WHERE item.phone_id IS NOT NULL AND inv.status = 'posted'
      AND substr(inv.invoice_date, 1, 7) = ?
  `,
    )
    .get(month) as { sold_this_month: number };
  return {
    ...products,
    ...phones,
    phones_sold_this_month: sold.sold_this_month,
    month,
  };
}

export function findPhone(
  db: Db,
  id: number,
): Record<string, unknown> | undefined {
  return db
    .prepare(
      "SELECT id, brand, model, storage, color, serial, imei, imei2, condition, condition_notes, cost_price, sale_price, min_sale_price, status, created_at FROM phones WHERE id = ?",
    )
    .get(id) as Record<string, unknown> | undefined;
}

export function insertPhone(db: Db, input: Record<string, unknown>): number {
  return Number(
    db
      .prepare(
        `
    INSERT INTO phones(brand, model, storage, color, serial, imei, imei2, condition, condition_notes, cost_price, sale_price, min_sale_price)
    VALUES (@brand, @model, @storage, @color, @serial, @imei, @imei2, @condition, @condition_notes, @cost_price, @sale_price, @min_sale_price)
  `,
      )
      .run({
        ...input,
        serial: input.serial ?? null,
        min_sale_price: input.min_sale_price ?? 0,
      }).lastInsertRowid,
  );
}

export function findProductModel(
  db: Db,
  id: number,
): { id: number; name: string; type: string } | undefined {
  return db
    .prepare("SELECT id, name, type FROM products WHERE id = ?")
    .get(id) as { id: number; name: string; type: string } | undefined;
}

export function findPhonesByImeis(
  db: Db,
  imeis: string[],
): Array<{ id: number; imei: string; imei2: string | null }> {
  if (!imeis.length) return [];
  const marks = imeis.map(() => "?").join(",");
  return db
    .prepare(
      `SELECT id, imei, imei2 FROM phones WHERE imei IN (${marks}) OR imei2 IN (${marks})`,
    )
    .all(...imeis, ...imeis) as Array<{
    id: number;
    imei: string;
    imei2: string | null;
  }>;
}

export interface PhoneImageRow {
  id: number;
  phone_id: number;
  path: string;
  thumb_path: string;
  ordinal: number;
  at: string;
}

export function listPhoneImages(db: Db, phoneId: number): PhoneImageRow[] {
  return db
    .prepare(
      "SELECT id, phone_id, path, thumb_path, ordinal, at FROM phone_images WHERE phone_id = ? ORDER BY ordinal",
    )
    .all(phoneId) as PhoneImageRow[];
}

export function findPhoneImage(
  db: Db,
  imageId: number,
): PhoneImageRow | undefined {
  return db
    .prepare(
      "SELECT id, phone_id, path, thumb_path, ordinal, at FROM phone_images WHERE id = ?",
    )
    .get(imageId) as PhoneImageRow | undefined;
}

export function insertPhoneImages(
  db: Db,
  phoneId: number,
  paths: Array<{ path: string; thumb_path: string; ordinal: number }>,
): void {
  const insert = db.prepare(
    "INSERT INTO phone_images(phone_id, path, thumb_path, ordinal) VALUES (?, ?, ?, ?)",
  );
  for (const item of paths)
    insert.run(phoneId, item.path, item.thumb_path, item.ordinal);
}

export function deletePhoneImageRow(db: Db, imageId: number): void {
  db.prepare("DELETE FROM phone_images WHERE id = ?").run(imageId);
}

export interface LedgerRow {
  source: "product" | "phone";
  id: number;
  product_id: number | null;
  product_name: string | null;
  phone_id: number | null;
  imei: string | null;
  name: string;
  qty: number;
  unit_cost: number;
  unit_price: number | null;
  reason: string;
  at: string;
  ref_type: string | null;
  ref_id: number | null;
  invoice_number: number | null;
  invoice_date: string | null;
}

export function listLedger(
  db: Db,
  input: {
    productId?: number;
    reason?: string;
    q?: string;
    phoneCondition?: "new" | "used";
    from?: string;
    to?: string;
    page: number;
    pageSize: number;
  },
): Page<LedgerRow> {
  const productRows = db
    .prepare(
      `
    SELECT sm.id, sm.product_id, p.name AS product_name, NULL AS phone_id, NULL AS imei,
           p.name AS name, sm.qty_change AS qty, sm.unit_cost, NULL AS unit_price,
           sm.reason, sm.at AS at, sm.ref_type, sm.ref_id, NULL AS invoice_number, NULL AS invoice_date
    FROM stock_movements sm JOIN products p ON p.id = sm.product_id
  `,
    )
    .all() as LedgerRow[];
  const phoneRows = db
    .prepare(
      `
    SELECT si.id, NULL AS product_id, NULL AS product_name, si.phone_id, ph.imei,
           ph.brand || ' ' || ph.model AS name, si.qty, si.unit_cost, si.unit_price,
           'sale' AS reason, s.number AS invoice_number, s.invoice_date AS at, 'sales_invoice' AS ref_type, si.invoice_id AS ref_id, ph.condition
    FROM sales_items si
    JOIN phones ph ON ph.id = si.phone_id
    JOIN sales_invoices s ON s.id = si.invoice_id
    WHERE si.phone_id IS NOT NULL
  `,
    )
    .all() as Array<LedgerRow & { condition: string | null }>;
  const merged: LedgerRow[] = [];
  for (const row of productRows)
    merged.push({ ...row, source: "product", id: row.id });
  for (const row of phoneRows)
    merged.push({
      ...row,
      source: "phone",
      product_id: null,
      unit_price: row.unit_price ?? row.unit_cost,
    });
  const matches = (
    row: LedgerRow,
    row2: LedgerRow & { condition?: string | null },
  ): boolean => {
    if (
      input.productId !== undefined &&
      row2.product_id !== input.productId &&
      row2.phone_id === null
    )
      return false;
    if (input.reason && row2.reason !== input.reason) return false;
    if (input.phoneCondition && row2.condition !== input.phoneCondition)
      return false;
    if (input.q) {
      const haystack =
        String(row2.product_name ?? "").toLowerCase() +
        " " +
        String(row2.name ?? "").toLowerCase() +
        " " +
        String(row2.imei ?? "").toLowerCase();
      if (!haystack.includes(input.q.toLowerCase())) return false;
    }
    if (input.from && row2.at && row2.at < input.from) return false;
    if (input.to && row2.at && row2.at > input.to) return false;
    return true;
  };
  const filtered = merged.filter((row) => matches(row, row));
  filtered.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : a.id - b.id));
  const offset = (input.page - 1) * input.pageSize;
  return {
    items: filtered.slice(offset, offset + input.pageSize),
    page: input.page,
    page_size: input.pageSize,
    total: filtered.length,
  };
}

export function updatePhone(
  db: Db,
  id: number,
  input: Record<string, unknown>,
): void {
  const fields = [
    "brand",
    "model",
    "storage",
    "color",
    "imei2",
    "condition",
    "condition_notes",
    "cost_price",
    "sale_price",
    "min_sale_price",
  ].filter((key) => input[key] !== undefined);
  if (!fields.length) return;
  const set = fields.map((key) => `${key} = @${key}`).join(", ");
  db.prepare(`UPDATE phones SET ${set} WHERE id = @id`).run({ ...input, id });
}

export function listMovements(
  db: Db,
  input: { productId?: number; page: number; pageSize: number },
): Page<Record<string, unknown>> {
  const where: string[] = [];
  const params: Array<number> = [];
  if (input.productId !== undefined) {
    where.push("sm.product_id = ?");
    params.push(input.productId);
  }
  const filter = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const total = (
    db
      .prepare(`SELECT COUNT(*) AS count FROM stock_movements sm ${filter}`)
      .get(...params) as { count: number }
  ).count;
  const offset = (input.page - 1) * input.pageSize;
  const items = db
    .prepare(
      `
    SELECT sm.id, sm.product_id, p.name AS product_name, sm.qty_change, sm.reason,
      sm.ref_type, sm.ref_id, sm.unit_cost, sm.at
    FROM stock_movements sm JOIN products p ON p.id = sm.product_id
    ${filter} ORDER BY sm.at DESC, sm.id DESC LIMIT ? OFFSET ?
  `,
    )
    .all(...params, input.pageSize, offset) as Array<Record<string, unknown>>;
  return { items, page: input.page, page_size: input.pageSize, total };
}

export interface ProductHistory {
  movements: Array<{
    id: number;
    qty_change: number;
    reason: string;
    ref_type: string | null;
    ref_id: number | null;
    unit_cost: number | null;
    at: string;
    invoice_number: number | null;
    /** For a return, the original invoice number it came from. */
    original_invoice_number: number | null;
  }>;
  purchases: Array<Record<string, unknown>>;
  sales: Array<Record<string, unknown>>;
  audit: Array<{
    id: number;
    at: string;
    action: string;
    before_json: string | null;
    after_json: string | null;
  }>;
}

export function productHistory(db: Db, productId: number): ProductHistory {
  const movements = db
    .prepare(
      `SELECT sm.id, sm.qty_change, sm.reason, sm.ref_type, sm.ref_id, sm.unit_cost, sm.at,
        CASE WHEN sm.reason IN ('purchase','purchase_void') THEN pi.number
             WHEN sm.reason IN ('sale','sale_void') THEN si.number
             WHEN sm.reason = 'purchase_return' THEN pr.number
             WHEN sm.reason = 'sale_return' THEN sr.number END AS invoice_number,
        CASE WHEN sm.reason = 'purchase_return' THEN pi.number
             WHEN sm.reason = 'sale_return' THEN si.number END AS original_invoice_number
      FROM stock_movements sm
      LEFT JOIN purchase_invoices pi ON sm.reason IN ('purchase','purchase_void') AND pi.id = sm.ref_id
      LEFT JOIN sales_invoices si ON sm.reason IN ('sale','sale_void') AND si.id = sm.ref_id
      LEFT JOIN purchase_returns pr ON sm.reason = 'purchase_return' AND pr.id = sm.ref_id
      LEFT JOIN sales_returns sr ON sm.reason = 'sale_return' AND sr.id = sm.ref_id
      WHERE sm.product_id = ?
      ORDER BY sm.at ASC, sm.id ASC`,
    )
    .all(productId) as ProductHistory["movements"];
  const purchases = db
    .prepare(
      `SELECT pit.id, pi.number, pi.invoice_date, pi.status, pit.qty, pit.unit_cost, s.name AS supplier_name
      FROM purchase_items pit
      JOIN purchase_invoices pi ON pi.id = pit.invoice_id
      LEFT JOIN suppliers s ON s.id = pi.supplier_id
      WHERE pit.product_id = ?
      ORDER BY pi.invoice_date ASC, pi.id ASC`,
    )
    .all(productId) as Array<Record<string, unknown>>;
  const sales = db
    .prepare(
      `SELECT sit.id, si.number, si.invoice_date, si.status, sit.qty, sit.unit_price, sit.unit_cost
      FROM sales_items sit
      JOIN sales_invoices si ON si.id = sit.invoice_id
      WHERE sit.product_id = ?
      ORDER BY si.invoice_date ASC, si.id ASC`,
    )
    .all(productId) as Array<Record<string, unknown>>;
  const audit = db
    .prepare(
      `SELECT id, at, action, before_json, after_json FROM audit_log
      WHERE entity_id = ? AND action IN ('product.price_set','product.price_update')
      ORDER BY id ASC`,
    )
    .all(productId) as ProductHistory["audit"];
  return { movements, purchases, sales, audit };
}

export function productFull(
  db: Db,
  id: number,
): Record<string, unknown> | undefined {
  return db
    .prepare(
      `SELECT p.*, c.name AS category_name,
        (SELECT COALESCE(SUM(qty_change), 0) FROM stock_movements WHERE product_id = p.id) AS current_qty
      FROM products p LEFT JOIN categories c ON c.id = p.category_id
      WHERE p.id = ?`,
    )
    .get(id) as Record<string, unknown> | undefined;
}
