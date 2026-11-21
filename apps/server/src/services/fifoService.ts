import type { Db } from "../db/index.js";

export type FifoPart = { lot_id: number | null; qty: number; unit_cost: number };
export type FifoResult = {
  parts: FifoPart[];
  totalCost: number;
  /** Rounded average (half up) for display; totalCost is the exact figure. */
  unitCost: number;
};

/** Id of the row inserted by the previous statement on this connection. */
export function lastInsertRowid(db: Db): number {
  const row = db.prepare("SELECT last_insert_rowid() AS id").get() as {
    id: number | bigint;
  };
  return Number(row.id);
}

export function insertStockLot(
  db: Db,
  input: {
    product_id: number;
    purchase_item_id: number | null;
    received_at: string;
    qty: number;
    unit_cost: number;
  },
): void {
  db.prepare(
    `INSERT INTO stock_lots(product_id, purchase_item_id, received_at, qty_in, qty_remaining, unit_cost)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(
    input.product_id,
    input.purchase_item_id,
    input.received_at,
    input.qty,
    input.qty,
    input.unit_cost,
  );
}

/**
 * Takes qty pieces of a product, oldest first, inside the caller's transaction.
 * Stock that is not covered by any lot (opening balance) is the oldest stock, so it
 * goes first, at fallbackUnitCost. The caller must have checked the balance already
 * and must call this BEFORE inserting the sale's stock movement.
 */
export function consumeFifo(
  db: Db,
  productId: number,
  qty: number,
  fallbackUnitCost: number,
): FifoResult {
  const balance = (
    db
      .prepare(
        "SELECT COALESCE(SUM(qty_change), 0) AS n FROM stock_movements WHERE product_id = ?",
      )
      .get(productId) as { n: number }
  ).n;
  const lots = db
    .prepare(
      `SELECT id, qty_remaining, unit_cost FROM stock_lots
       WHERE product_id = ? AND qty_remaining > 0
       ORDER BY received_at, purchase_item_id, id`,
    )
    .all(productId) as Array<{
    id: number;
    qty_remaining: number;
    unit_cost: number;
  }>;
  const lotsRemaining = lots.reduce((sum, lot) => sum + lot.qty_remaining, 0);

  const parts: FifoPart[] = [];
  let need = qty;
  const unlotted = Math.max(0, balance - lotsRemaining);
  if (unlotted > 0) {
    const take = Math.min(need, unlotted);
    parts.push({ lot_id: null, qty: take, unit_cost: fallbackUnitCost });
    need -= take;
  }
  const decrement = db.prepare(
    "UPDATE stock_lots SET qty_remaining = qty_remaining - ? WHERE id = ?",
  );
  for (const lot of lots) {
    if (need === 0) break;
    const take = Math.min(need, lot.qty_remaining);
    decrement.run(take, lot.id);
    parts.push({ lot_id: lot.id, qty: take, unit_cost: lot.unit_cost });
    need -= take;
  }
  if (need > 0)
    throw new Error(
      "FIFO: stock lots do not cover " + need + " units of product " + productId,
    );

  const totalCost = parts.reduce((sum, p) => sum + p.qty * p.unit_cost, 0);
  if (!Number.isSafeInteger(totalCost)) throw new Error("FIFO: cost overflow");
  const unitCost = Math.floor((2 * totalCost + qty) / (2 * qty));
  return { parts, totalCost, unitCost };
}

/** Stores which lots a sale line used and the exact cost of the line. */
export function recordSaleLots(
  db: Db,
  salesItemId: number,
  fifo: FifoResult,
): void {
  const insert = db.prepare(
    "INSERT INTO sale_item_lots(sales_item_id, lot_id, qty, unit_cost) VALUES (?, ?, ?, ?)",
  );
  for (const part of fifo.parts)
    insert.run(salesItemId, part.lot_id, part.qty, part.unit_cost);
  db.prepare("UPDATE sales_items SET cost_total = ? WHERE id = ?").run(
    fifo.totalCost,
    salesItemId,
  );
}

/**
 * A customer returns pieces of a sale line: give them back to the lots the sale took them
 * from (last-consumed lots first). alreadyReturned = pieces of this line returned before.
 * Pieces that came from "unlotted" stock need no lot update (the balance covers them).
 */
export function restoreSaleLots(
  db: Db,
  salesItemId: number,
  alreadyReturned: number,
  qty: number,
): void {
  const parts = db
    .prepare(
      "SELECT lot_id, qty FROM sale_item_lots WHERE sales_item_id = ? ORDER BY id DESC",
    )
    .all(salesItemId) as Array<{ lot_id: number | null; qty: number }>;
  const restore = db.prepare(
    "UPDATE stock_lots SET qty_remaining = qty_remaining + ? WHERE id = ?",
  );
  let skip = alreadyReturned;
  let need = qty;
  for (const part of parts) {
    if (need === 0) break;
    const skipped = Math.min(skip, part.qty);
    skip -= skipped;
    const take = Math.min(need, part.qty - skipped);
    if (take <= 0) continue;
    if (part.lot_id !== null) restore.run(take, part.lot_id);
    need -= take;
  }
}
