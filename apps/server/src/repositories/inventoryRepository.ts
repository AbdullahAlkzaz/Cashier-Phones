import type { Db } from "../db/index.js";
import { likePattern, LIKE_ESCAPE } from "../search.js";

export interface Page<T> {
  items: T[];
  page: number;
  page_size: number;
  total: number;
}

/** Shared low-stock definition (active products only, qty from stock_movements). Phones out of scope. */
export const SHORTAGE_BALANCES_CTE = `
  SELECT p.id, p.name, p.sku, p.barcode, p.category_id, c.name AS category_name,
         p.min_qty,
         COALESCE(SUM(sm.qty_change), 0) AS current_qty
  FROM products p
  LEFT JOIN categories c ON c.id = p.category_id
  LEFT JOIN stock_movements sm INDEXED BY idx_stockmov_product_qty
    ON sm.product_id = p.id
  WHERE p.is_active = 1
  GROUP BY p.id
`;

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

/** New-product opening balance: stock truth + FIFO lot, with no cash transaction. */
export function insertOpeningStock(
  db: Db,
  productId: number,
  qty: number,
  unitCost: number,
  at: string,
): void {
  db.prepare(
    `INSERT INTO stock_movements(product_id, qty_change, reason, ref_type, ref_id, unit_cost, at)
     VALUES (?, ?, 'opening_balance', 'product', ?, NULL, ?)`,
  ).run(productId, qty, productId, at);
  db.prepare(
    `INSERT INTO stock_lots(product_id, purchase_item_id, received_at, qty_in, qty_remaining, unit_cost)
     VALUES (?, NULL, ?, ?, ?, ?)`,
  ).run(productId, at, qty, qty, unitCost);
  db.prepare(
    `UPDATE products SET qty = (
       SELECT COALESCE(SUM(qty_change), 0) FROM stock_movements WHERE product_id = ?
     ) WHERE id = ?`,
  ).run(productId, productId);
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
  // One grouped pass instead of four correlated SUMs per product. The covering
  // index keeps all movement reads inside the index.
  const products = db
    .prepare(
      `
    WITH balances AS (
      SELECT p.cost_price, p.min_qty, COALESCE(SUM(sm.qty_change), 0) AS qty
      FROM products p
      LEFT JOIN stock_movements sm INDEXED BY idx_stockmov_product_qty ON sm.product_id = p.id
      WHERE p.is_active = 1
      GROUP BY p.id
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
  // Filtering and paging happen in SQL. The two branches share the existing
  // merge-friendly column order so LIMIT can stop after the first page.
  const productWhere: string[] = [];
  const phoneWhere: string[] = ["si.phone_id IS NOT NULL"];
  const productParams: Array<string | number> = [];
  const phoneParams: Array<string | number> = [];
  const stockIndex =
    input.productId !== undefined
      ? "idx_stockmov_product_at_id"
      : input.reason
        ? "idx_stockmov_reason_at_id"
        : "idx_stockmov_at_id";

  if (input.productId !== undefined) {
    // Phone sale rows have no product_id; the old filter kept them too.
    productWhere.push("sm.product_id = ?");
    productParams.push(input.productId);
  }
  if (input.reason) {
    productWhere.push("sm.reason = ?");
    phoneWhere.push("'sale' = ?");
    productParams.push(input.reason);
    phoneParams.push(input.reason);
  }
  if (input.phoneCondition) {
    productWhere.push("0 = 1");
    phoneWhere.push("ph.condition = ?");
    phoneParams.push(input.phoneCondition);
  }
  if (input.q) {
    const like = likePattern(input.q);
    productWhere.push(`p.name LIKE ?${LIKE_ESCAPE}`);
    phoneWhere.push(
      `(ph.brand || ' ' || ph.model LIKE ?${LIKE_ESCAPE} OR ph.imei LIKE ?${LIKE_ESCAPE})`,
    );
    productParams.push(like);
    phoneParams.push(like, like);
  }
  if (input.from) {
    productWhere.push("sm.at >= ?");
    phoneWhere.push("s.invoice_date >= ?");
    productParams.push(input.from);
    phoneParams.push(input.from);
  }
  if (input.to) {
    productWhere.push("sm.at <= ?");
    phoneWhere.push("s.invoice_date <= ?");
    productParams.push(input.to);
    phoneParams.push(input.to);
  }

  // Count each branch directly: the pager needs a total, but it must not read
  // every joined row just to count them. Only text search needs the joins.
  const productCount = (
    db
      .prepare(
        `SELECT COUNT(*) AS count FROM stock_movements sm INDEXED BY ${stockIndex}
          ${input.q ? "JOIN products p ON p.id = sm.product_id" : ""}
         WHERE ${productWhere.length ? productWhere.join(" AND ") : "1 = 1"}`,
      )
      .get(...productParams) as { count: number }
  ).count;
  const phoneCount = (
    db
      .prepare(
        `SELECT COUNT(*) AS count FROM sales_items si INDEXED BY idx_sitems_phone
          ${input.q || input.phoneCondition ? "JOIN phones ph ON ph.id = si.phone_id" : ""}
          ${input.from || input.to ? "JOIN sales_invoices s ON s.id = si.invoice_id" : ""}
         WHERE ${phoneWhere.join(" AND ")}`,
      )
      .get(...phoneParams) as { count: number }
  ).count;
  const total = productCount + phoneCount;
  const offset = (input.page - 1) * input.pageSize;
  const take = offset + input.pageSize;
  type OrderedRow = LedgerRow & { source_order: number };
  // Each branch reads only the rows needed for the requested page. SQLite can
  // walk its index in order; the small two-way merge below keeps the old sort.
  const productItems = db
    .prepare(
      `SELECT 0 AS source_order, 'product' AS source, sm.id, sm.product_id,
              p.name AS product_name, NULL AS phone_id, NULL AS imei, p.name AS name,
              sm.qty_change AS qty, sm.unit_cost, NULL AS unit_price, sm.reason,
              sm.at AS at, sm.ref_type, sm.ref_id, NULL AS invoice_number, NULL AS invoice_date
         FROM stock_movements sm INDEXED BY ${stockIndex}
         JOIN products p ON p.id = sm.product_id
        WHERE ${productWhere.length ? productWhere.join(" AND ") : "1 = 1"}
        ORDER BY sm.at DESC, sm.id ASC
        LIMIT ?`,
    )
    .all(...productParams, take) as OrderedRow[];
  const phoneItems = db
    .prepare(
      `SELECT 1 AS source_order, 'phone' AS source, si.id, NULL AS product_id,
              NULL AS product_name, si.phone_id, ph.imei, ph.brand || ' ' || ph.model AS name,
              si.qty, si.unit_cost, COALESCE(si.unit_price, si.unit_cost) AS unit_price,
              'sale' AS reason, s.invoice_date AS at, 'sales_invoice' AS ref_type,
              si.invoice_id AS ref_id, s.number AS invoice_number, s.invoice_date AS invoice_date
         FROM sales_items si INDEXED BY idx_sitems_phone
         CROSS JOIN sales_invoices s ON s.id = si.invoice_id
         CROSS JOIN phones ph ON ph.id = si.phone_id
        WHERE ${phoneWhere.join(" AND ")}
        ORDER BY s.invoice_date DESC, si.id ASC
        LIMIT ?`,
    )
    .all(...phoneParams, take) as OrderedRow[];
  const items = [...productItems, ...phoneItems]
    .sort((a, b) => {
      if (a.at !== b.at) return a.at < b.at ? 1 : -1;
      if (a.id !== b.id) return a.id - b.id;
      return a.source_order - b.source_order;
    })
    .slice(offset, offset + input.pageSize)
    .map(({ source_order: _sourceOrder, ...row }) => row as LedgerRow);
  return { items, page: input.page, page_size: input.pageSize, total };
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
    balance_after: number;
    invoice_number: number | null;
    /** For a return, the original invoice number it came from. */
    original_invoice_number: number | null;
  }>;
  movements_total: number;
  movements_page: number;
  movements_page_size: number;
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

export function productHistory(
  db: Db,
  productId: number,
  page = 1,
  pageSize = 20,
): ProductHistory {
  const movementsTotal = (
    db
      .prepare(
        `SELECT COUNT(*) AS count FROM stock_movements INDEXED BY idx_stockmov_product_at_id
          WHERE product_id = ?`,
      )
      .get(productId) as { count: number }
  ).count;
  // The running balance is calculated over the whole history in SQL; only the
  // requested page is sent to the renderer.
  const movements = db
    .prepare(
      `WITH ordered AS (
        SELECT sm.id, sm.qty_change, sm.reason, sm.ref_type, sm.ref_id, sm.unit_cost, sm.at,
          SUM(sm.qty_change) OVER (
            ORDER BY sm.at ASC, sm.id ASC ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
          ) AS balance_after,
          CASE WHEN sm.reason IN ('purchase','purchase_void') THEN pi.number
               WHEN sm.reason IN ('sale','sale_void') THEN si.number
               WHEN sm.reason = 'purchase_return' THEN pr.number
               WHEN sm.reason = 'sale_return' THEN sr.number END AS invoice_number,
          CASE WHEN sm.reason = 'purchase_return' THEN pi.number
               WHEN sm.reason = 'sale_return' THEN si.number END AS original_invoice_number
        FROM stock_movements sm INDEXED BY idx_stockmov_product_at_id
        LEFT JOIN purchase_invoices pi ON sm.reason IN ('purchase','purchase_void') AND pi.id = sm.ref_id
        LEFT JOIN sales_invoices si ON sm.reason IN ('sale','sale_void') AND si.id = sm.ref_id
        LEFT JOIN purchase_returns pr ON sm.reason = 'purchase_return' AND pr.id = sm.ref_id
        LEFT JOIN sales_returns sr ON sm.reason = 'sale_return' AND sr.id = sm.ref_id
        WHERE sm.product_id = ?
      )
      SELECT id, qty_change, reason, ref_type, ref_id, unit_cost, at, balance_after,
             invoice_number, original_invoice_number
      FROM ordered
      ORDER BY at DESC, id DESC
      LIMIT ? OFFSET ?`,
    )
    .all(productId, pageSize, (page - 1) * pageSize) as ProductHistory["movements"];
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
  return {
    movements,
    movements_total: movementsTotal,
    movements_page: page,
    movements_page_size: pageSize,
    purchases,
    sales,
    audit,
  };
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

export interface ShortageRow {
  product_id: number;
  name: string;
  sku: string | null;
  barcode: string | null;
  category_name: string | null;
  current_qty: number;
  min_qty: number;
  status: "out" | "low" | "manual" | "on_order";
  suggested_qty: number;
  last_supplier_id: number | null;
  last_supplier_name: string | null;
  last_unit_cost: number | null;
  shortage_item_id: number | null;
  saved_qty_needed: number | null;
  saved_supplier_id: number | null;
  saved_supplier_name: string | null;
  saved_note: string | null;
  saved_status: "open" | "ordered" | null;
  is_auto_shortage: number;
  on_order_qty?: number;
  on_order_po_id?: number | null;
  on_order_po_number?: number | null;
  on_order_supplier_name?: string | null;
}

export interface ShortagePage extends Page<ShortageRow> {
  out_count: number;
  low_count: number;
}

export function listShortages(
  db: Db,
  input: {
    search: string;
    supplierId?: number; // 0 = no supplier
    categoryId?: number;
    status?: "all" | "out" | "low";
    page: number;
    pageSize: number;
  },
): ShortagePage {
  const where = ["1=1"];
  const params: Array<string | number> = [];
  if (input.search) {
    const pattern = likePattern(input.search);
    where.push(
      "(name LIKE ? ESCAPE '\\' COLLATE NOCASE OR COALESCE(sku, '') LIKE ? ESCAPE '\\' COLLATE NOCASE OR COALESCE(barcode, '') LIKE ? ESCAPE '\\' COLLATE NOCASE)",
    );
    params.push(pattern, pattern, pattern);
  }
  if (input.categoryId !== undefined) {
    where.push("category_id = ?");
    params.push(input.categoryId);
  }
  if (input.supplierId === 0) {
    where.push("effective_supplier_id IS NULL");
  } else if (input.supplierId !== undefined) {
    where.push("effective_supplier_id = ?");
    params.push(input.supplierId);
  }
  const filter = where.join(" AND ");
  const base = `
    WITH balances AS (${SHORTAGE_BALANCES_CTE}),
    last_purchase AS (
      SELECT pi.product_id,
             pi.unit_cost AS last_unit_cost,
             pur.supplier_id AS last_supplier_id,
             s.name AS last_supplier_name
      FROM purchase_items pi
      JOIN purchase_invoices pur ON pur.id = pi.invoice_id
      LEFT JOIN suppliers s ON s.id = pur.supplier_id
      WHERE pur.status = 'posted'
        AND pi.product_id IN (SELECT id FROM balances)
        AND pi.id = (
          SELECT pi2.id FROM purchase_items pi2
          JOIN purchase_invoices pur2 ON pur2.id = pi2.invoice_id
          WHERE pi2.product_id = pi.product_id AND pur2.status = 'posted'
          ORDER BY pur2.invoice_date DESC, pur2.id DESC, pi2.id DESC
          LIMIT 1
        )
    ),
    saved AS (
      SELECT si.id AS shortage_item_id,
             si.product_id,
             si.qty_needed AS saved_qty_needed,
             si.supplier_id AS saved_supplier_id,
             ss.name AS saved_supplier_name,
             si.note AS saved_note,
             si.status AS saved_status
      FROM shortage_items si
      LEFT JOIN suppliers ss ON ss.id = si.supplier_id
      WHERE si.status = 'open'
    ),
    open_po AS (
      SELECT poi.product_id,
             SUM(CASE WHEN poi.qty_ordered > poi.qty_received THEN poi.qty_ordered - poi.qty_received ELSE 0 END) AS on_order_qty,
             MIN(po.id) AS on_order_po_id,
             MIN(po.number) AS on_order_po_number,
             MIN(po.supplier_id) AS on_order_supplier_id,
             MIN(s.name) AS on_order_supplier_name
      FROM purchase_order_items poi
      JOIN purchase_orders po ON po.id = poi.order_id
      JOIN suppliers s ON s.id = po.supplier_id
      WHERE po.status = 'open'
        AND poi.product_id IS NOT NULL
        AND poi.qty_ordered > poi.qty_received
      GROUP BY poi.product_id
    ),
    merged AS (
      SELECT b.id AS product_id, b.name, b.sku, b.barcode, b.category_name,
             b.current_qty, b.min_qty,
             CASE
               WHEN op.on_order_qty > 0 THEN 'on_order'
               WHEN b.current_qty <= 0 THEN 'out'
               WHEN b.current_qty <= b.min_qty THEN 'low'
               ELSE 'manual'
             END AS status,
             CASE WHEN b.current_qty <= b.min_qty AND COALESCE(op.on_order_qty, 0) = 0 THEN 1 ELSE 0 END AS is_auto_shortage,
             CASE
               WHEN op.on_order_qty > 0 THEN MAX(b.min_qty - b.current_qty - op.on_order_qty, 0)
               ELSE COALESCE(sv.saved_qty_needed, MAX(b.min_qty - b.current_qty, 1))
             END AS suggested_qty,
             COALESCE(sv.saved_supplier_id, op.on_order_supplier_id, lp.last_supplier_id) AS effective_supplier_id,
             COALESCE(sv.saved_supplier_name, op.on_order_supplier_name, lp.last_supplier_name) AS effective_supplier_name,
             lp.last_supplier_id,
             lp.last_supplier_name,
             lp.last_unit_cost,
             sv.shortage_item_id,
             sv.saved_qty_needed,
             sv.saved_supplier_id,
             sv.saved_supplier_name,
             sv.saved_note,
             sv.saved_status,
             COALESCE(op.on_order_qty, 0) AS on_order_qty,
             op.on_order_po_id,
             op.on_order_po_number,
             op.on_order_supplier_name
      FROM balances b
      LEFT JOIN last_purchase lp ON lp.product_id = b.id
      LEFT JOIN saved sv ON sv.product_id = b.id
      LEFT JOIN open_po op ON op.product_id = b.id
      WHERE (b.current_qty <= b.min_qty OR sv.shortage_item_id IS NOT NULL)
    )
    SELECT * FROM merged WHERE ${filter}
  `;
  const counts = db
    .prepare(
      `SELECT COUNT(*) AS total,
              COALESCE(SUM(CASE WHEN status = 'out' THEN 1 ELSE 0 END), 0) AS out_count,
              COALESCE(SUM(CASE WHEN status = 'low' THEN 1 ELSE 0 END), 0) AS low_count
       FROM (${base})`,
    )
    .get(...params) as { total: number; out_count: number; low_count: number };

  const statusFilter =
    input.status === "out" ? " AND status = 'out'" : input.status === "low" ? " AND status = 'low'" : "";
  const total = input.status && input.status !== "all"
    ? (input.status === "out" ? counts.out_count : counts.low_count)
    : counts.total;
  const offset = (input.page - 1) * input.pageSize;
  const items = db
    .prepare(
      `SELECT * FROM (${base} ${statusFilter})
       ORDER BY CASE WHEN status = 'out' THEN 0 WHEN status = 'low' THEN 1 ELSE 2 END,
                CASE WHEN is_auto_shortage = 1 THEN 0 ELSE 1 END,
                (min_qty - current_qty) DESC,
                name COLLATE NOCASE,
                product_id
       LIMIT ? OFFSET ?`,
    )
    .all(...params, input.pageSize, offset) as ShortageRow[];
  return {
    items,
    page: input.page,
    page_size: input.pageSize,
    total: Number(total),
    out_count: Number(counts.out_count),
    low_count: Number(counts.low_count),
  };
}

export interface ShortageExportRow {
  product_id: number;
  name: string;
  barcode: string | null;
  last_supplier_id: number | null;
  last_supplier_name: string | null;
  last_unit_cost: number | null;
  saved_supplier_id: number | null;
  saved_supplier_name: string | null;
}

export function getProductsForShortageExport(
  db: Db,
  productIds: number[],
): ShortageExportRow[] {
  if (productIds.length === 0) return [];
  const placeholders = productIds.map(() => "?").join(", ");
  return db
    .prepare(
      `
    WITH target AS (
      SELECT p.id, p.name, p.barcode
      FROM products p
      WHERE p.id IN (${placeholders}) AND p.is_active = 1
    ),
    last_purchase AS (
      SELECT pi.product_id,
             pi.unit_cost AS last_unit_cost,
             pur.supplier_id AS last_supplier_id,
             s.name AS last_supplier_name
      FROM purchase_items pi
      JOIN purchase_invoices pur ON pur.id = pi.invoice_id
      LEFT JOIN suppliers s ON s.id = pur.supplier_id
      WHERE pur.status = 'posted'
        AND pi.product_id IN (${placeholders})
        AND pi.id = (
          SELECT pi2.id FROM purchase_items pi2
          JOIN purchase_invoices pur2 ON pur2.id = pi2.invoice_id
          WHERE pi2.product_id = pi.product_id AND pur2.status = 'posted'
          ORDER BY pur2.invoice_date DESC, pur2.id DESC, pi2.id DESC
          LIMIT 1
        )
    ),
    saved AS (
      SELECT si.product_id, si.supplier_id AS saved_supplier_id, ss.name AS saved_supplier_name
      FROM shortage_items si
      LEFT JOIN suppliers ss ON ss.id = si.supplier_id
      WHERE si.status = 'open' AND si.product_id IN (${placeholders})
    ),
    open_po AS (
      SELECT poi.product_id,
             SUM(CASE WHEN poi.qty_ordered > poi.qty_received THEN poi.qty_ordered - poi.qty_received ELSE 0 END) AS on_order_qty,
             MIN(po.supplier_id) AS on_order_supplier_id,
             MIN(s.name) AS on_order_supplier_name
      FROM purchase_order_items poi
      JOIN purchase_orders po ON po.id = poi.order_id
      JOIN suppliers s ON s.id = po.supplier_id
      WHERE po.status = 'open' AND poi.product_id IS NOT NULL AND poi.qty_ordered > poi.qty_received
        AND poi.product_id IN (${placeholders})
      GROUP BY poi.product_id
    )
    SELECT t.id AS product_id, t.name, t.barcode,
           lp.last_supplier_id,
           lp.last_supplier_name,
           lp.last_unit_cost,
           COALESCE(sv.saved_supplier_id, op.on_order_supplier_id) AS saved_supplier_id,
           COALESCE(sv.saved_supplier_name, op.on_order_supplier_name) AS saved_supplier_name
    FROM target t
    LEFT JOIN last_purchase lp ON lp.product_id = t.id
    LEFT JOIN saved sv ON sv.product_id = t.id
    LEFT JOIN open_po op ON op.product_id = t.id
  `,
    )
    .all(...productIds, ...productIds, ...productIds, ...productIds) as ShortageExportRow[];
}

export interface ShortageItemRow {
  id: number;
  product_id: number;
  product_name: string;
  current_qty: number;
  min_qty: number;
  qty_needed: number;
  supplier_id: number | null;
  supplier_name: string | null;
  note: string | null;
  status: "open" | "ordered";
  created_by: number | null;
  created_at: string;
  ordered_at: string | null;
}

export function listShortageItems(db: Db): ShortageItemRow[] {
  return db.prepare(`
    SELECT si.id, si.product_id, p.name AS product_name,
           COALESCE((SELECT SUM(sm.qty_change) FROM stock_movements sm WHERE sm.product_id = p.id), 0) AS current_qty,
           p.min_qty, si.qty_needed, si.supplier_id, s.name AS supplier_name,
           si.note, si.status, si.created_by, si.created_at, si.ordered_at
    FROM shortage_items si
    JOIN products p ON p.id = si.product_id
    LEFT JOIN suppliers s ON s.id = si.supplier_id
    ORDER BY CASE WHEN si.status='open' THEN 0 ELSE 1 END, si.created_at DESC, si.id DESC
  `).all() as ShortageItemRow[];
}

export function findShortageItemById(db: Db, id: number): ShortageItemRow | undefined {
  return db.prepare(`
    SELECT si.id, si.product_id, p.name AS product_name,
           COALESCE((SELECT SUM(sm.qty_change) FROM stock_movements sm WHERE sm.product_id = p.id), 0) AS current_qty,
           p.min_qty, si.qty_needed, si.supplier_id, s.name AS supplier_name,
           si.note, si.status, si.created_by, si.created_at, si.ordered_at
    FROM shortage_items si
    JOIN products p ON p.id = si.product_id
    LEFT JOIN suppliers s ON s.id = si.supplier_id
    WHERE si.id = ?
  `).get(id) as ShortageItemRow | undefined;
}

export function findOpenShortageItemByProduct(db: Db, productId: number): ShortageItemRow | undefined {
  return db.prepare(`
    SELECT si.id, si.product_id, p.name AS product_name,
           COALESCE((SELECT SUM(sm.qty_change) FROM stock_movements sm WHERE sm.product_id = p.id), 0) AS current_qty,
           p.min_qty, si.qty_needed, si.supplier_id, s.name AS supplier_name,
           si.note, si.status, si.created_by, si.created_at, si.ordered_at
    FROM shortage_items si
    JOIN products p ON p.id = si.product_id
    LEFT JOIN suppliers s ON s.id = si.supplier_id
    WHERE si.product_id = ? AND si.status = 'open'
    LIMIT 1
  `).get(productId) as ShortageItemRow | undefined;
}

export function insertShortageItem(db: Db, input: {
  product_id: number; qty_needed: number; supplier_id: number | null; note: string | null; created_by: number | null;
}): number {
  const info = db.prepare(`
    INSERT INTO shortage_items(product_id, qty_needed, supplier_id, note, status, created_by, created_at)
    VALUES (?, ?, ?, ?, 'open', ?, datetime('now'))
  `).run(input.product_id, input.qty_needed, input.supplier_id, input.note, input.created_by);
  return Number(info.lastInsertRowid);
}

export function updateShortageItem(db: Db, id: number, input: {
  qty_needed: number; supplier_id: number | null; note: string | null;
}): void {
  db.prepare(`
    UPDATE shortage_items SET qty_needed = ?, supplier_id = ?, note = ? WHERE id = ?
  `).run(input.qty_needed, input.supplier_id, input.note, id);
}

export function setShortageItemStatus(db: Db, id: number, status: "open" | "ordered"): void {
  db.prepare(`
    UPDATE shortage_items
    SET status = ?, ordered_at = CASE WHEN ? = 'ordered' THEN datetime('now') ELSE NULL END
    WHERE id = ?
  `).run(status, status, id);
}

export function deleteShortageItem(db: Db, id: number): void {
  db.prepare(`DELETE FROM shortage_items WHERE id = ?`).run(id);
}
