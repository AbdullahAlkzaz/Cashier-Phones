import type { Db } from "../db/index.js";
import {
  likePattern,
  LIKE_ESCAPE,
  normalizeSearchDigits,
  numericSearchText,
  numberSearchOrder,
  numberSearchWhere,
} from "../search.js";
import { currentActor } from "../services/actorContext.js";

export type RepairStatus =
  | "received"
  | "in_progress"
  | "ready"
  | "delivered"
  | "cancelled";

export type TicketRow = {
  id: number;
  number: number;
  request_id: string | null;
  customer_name: string;
  customer_phone: string;
  device_model: string;
  catalog_model_id: number | null;
  fault: string;
  accessories: string | null;
  lock_code: string | null;
  lock_type: "none" | "text" | "pattern";
  status: RepairStatus;
  estimated_price: number | null;
  final_price: number | null;
  received_at: string;
  ready_at: string | null;
  delivered_at: string | null;
  cancelled_at: string | null;
  cancel_reason: string | null;
  related_ticket_id: number | null;
  notes: string | null;
  technician_id: number | null;
};
export type PartRow = {
  id: number;
  ticket_id: number;
  product_id: number | null;
  source: "stock" | "customer" | "external";
  description: string | null;
  qty: number;
  unit_cost: number;
  cost_total: number;
  unit_price: number;
  non_returnable: number;
  voided_at: string | null;
};
export type PaymentType = "deposit" | "final" | "refund";

export const UPDATABLE = [
  "customer_name",
  "customer_phone",
  "device_model",
  "catalog_model_id",
  "fault",
  "accessories",
  "lock_code",
  "lock_type",
  "notes",
  "estimated_price",
  "final_price",
] as const;
export type UpdatableField = (typeof UPDATABLE)[number];

const AGG = `
  COALESCE((SELECT SUM(amount) FROM repair_payments WHERE ticket_id = t.id AND type = 'deposit'), 0) AS deposits_paid,
  COALESCE((SELECT SUM(amount) FROM repair_payments WHERE ticket_id = t.id AND type = 'refund'), 0) AS refunded,
  COALESCE((SELECT SUM(amount) FROM repair_payments WHERE ticket_id = t.id AND type = 'final'), 0) AS final_paid,
  COALESCE((SELECT SUM(cost_total) FROM repair_parts WHERE ticket_id = t.id AND voided_at IS NULL), 0) AS parts_cost,
  COALESCE((SELECT SUM(unit_price * qty) FROM repair_parts WHERE ticket_id = t.id AND voided_at IS NULL), 0) AS parts_price`;

export function findTicketByRequestId(
  db: Db,
  requestId: string,
): { id: number } | undefined {
  return db
    .prepare("SELECT id FROM repair_tickets WHERE request_id = ?")
    .get(requestId) as { id: number } | undefined;
}

export function nextRepairNumber(db: Db): number {
  const result = db
    .prepare(
      "UPDATE counters SET last_value = last_value + 1 WHERE name = 'repair'",
    )
    .run();
  if (result.changes !== 1) throw new Error("repair counter is missing");
  return (
    db
      .prepare("SELECT last_value FROM counters WHERE name = 'repair'")
      .get() as { last_value: number }
  ).last_value;
}

export function insertTicket(
  db: Db,
  input: {
    number: number;
    request_id: string | null;
    customer_name: string;
    customer_phone: string;
    device_model: string;
    catalog_model_id: number | null;
    fault: string;
    accessories: string | null;
    lock_code: string | null;
    lock_type: "none" | "text" | "pattern";
    estimated_price: number | null;
    related_ticket_id: number | null;
    notes: string | null;
  },
): number {
  const result = db
    .prepare(
      `INSERT INTO repair_tickets(number, request_id, customer_name, customer_phone, device_model, catalog_model_id, fault,
         accessories, lock_code, lock_type, estimated_price, related_ticket_id, notes, received_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      input.number,
      input.request_id,
      input.customer_name,
      input.customer_phone,
      input.device_model,
      input.catalog_model_id,
      input.fault,
      input.accessories,
      input.lock_code,
      input.lock_type,
      input.estimated_price,
      input.related_ticket_id,
      input.notes,
      currentActor().userId,
    );
  return Number(result.lastInsertRowid);
}

export type RepairDebtRow = {
  id: number;
  number: number;
  customer_name: string;
  customer_phone: string;
  /** Agreed price: final when set, otherwise the estimate. */
  final_price: number;
  paid: number;
  remaining: number;
  status: RepairStatus;
  price_basis: "final" | "estimate";
};

export function listRepairDebts(db: Db): RepairDebtRow[] {
  return db
    .prepare(
      `SELECT t.id, t.number, t.customer_name, t.customer_phone,
              COALESCE(t.final_price, t.estimated_price) AS final_price,
              CASE WHEN t.final_price IS NOT NULL THEN 'final' ELSE 'estimate' END AS price_basis,
              t.status,
              COALESCE((SELECT SUM(amount) FROM repair_payments WHERE ticket_id = t.id AND type IN ('deposit','final')), 0)
              - COALESCE((SELECT SUM(amount) FROM repair_payments WHERE ticket_id = t.id AND type = 'refund'), 0) AS paid,
              COALESCE(t.final_price, t.estimated_price) - (
                COALESCE((SELECT SUM(amount) FROM repair_payments WHERE ticket_id = t.id AND type IN ('deposit','final')), 0)
                - COALESCE((SELECT SUM(amount) FROM repair_payments WHERE ticket_id = t.id AND type = 'refund'), 0)
              ) AS remaining
         FROM repair_tickets t
        WHERE COALESCE(t.final_price, t.estimated_price) IS NOT NULL
          AND t.status <> 'cancelled'
          AND COALESCE(t.final_price, t.estimated_price) - (
                COALESCE((SELECT SUM(amount) FROM repair_payments WHERE ticket_id = t.id AND type IN ('deposit','final')), 0)
                - COALESCE((SELECT SUM(amount) FROM repair_payments WHERE ticket_id = t.id AND type = 'refund'), 0)
              ) > 0
        ORDER BY remaining DESC, t.id DESC`,
    )
    .all() as RepairDebtRow[];
}

export function getTicket(db: Db, id: number): TicketRow | undefined {
  return db.prepare("SELECT * FROM repair_tickets WHERE id = ?").get(id) as
    | TicketRow
    | undefined;
}

export function getTicketSummary(
  db: Db,
  id: number,
): (TicketRow & Record<string, unknown>) | undefined {
  return db
    .prepare(
      `SELECT t.*, ${AGG}, u.name AS technician_name
         FROM repair_tickets t
         LEFT JOIN users u ON u.id = t.technician_id
        WHERE t.id = ?`,
    )
    .get(id) as (TicketRow & Record<string, unknown>) | undefined;
}

type TicketFilterInput = {
  search: string;
  status: string;
  dateFrom?: string | undefined;
  dateTo?: string | undefined;
  technicianScope?: { userId: number | null };
};

/** One WHERE builder for the list and the stats, so the cards always match the table. */
function ticketFilter(input: TicketFilterInput) {
  const search = input.search.trim();
  const digits = numericSearchText(search);
  const where: string[] = [];
  const params: Array<string | number | null> = [];
  let orderPrefix = "";
  const orderParams: string[] = [];
  if (search && digits === undefined) {
    const like = likePattern(search);
    where.push(
      `(t.customer_name LIKE ?${LIKE_ESCAPE} OR t.customer_phone LIKE ?${LIKE_ESCAPE} OR t.device_model LIKE ?${LIKE_ESCAPE})`,
    );
    params.push(like, like, like);
  } else if (digits !== undefined) {
    // Ticket numbers and customer phone numbers are both entered as digits.
    where.push(
      `(${numberSearchWhere("t.number")} OR t.customer_phone LIKE ?${LIKE_ESCAPE})`,
    );
    params.push(digits, `%${digits}%`, likePattern(normalizeSearchDigits(search)));
    orderPrefix = numberSearchOrder("t.number");
    orderParams.push(digits);
  }
  if (input.status === "open")
    where.push("t.status IN ('received','in_progress','ready')");
  else if (input.status === "work")
    where.push("t.status IN ('received','in_progress')");
  else if (input.status !== "all") {
    where.push("t.status = ?");
    params.push(input.status);
  }
  if (input.dateFrom !== undefined) {
    where.push("substr(t.received_at, 1, 10) >= ?");
    params.push(input.dateFrom);
  }
  if (input.dateTo !== undefined) {
    where.push("substr(t.received_at, 1, 10) <= ?");
    params.push(input.dateTo);
  }
  // A technician without view.repairs.all sees unassigned tickets plus their own.
  // userId = null means no session while auth is enforced: show nothing.
  if (input.technicianScope !== undefined) {
    if (input.technicianScope.userId === null) where.push("0 = 1");
    else {
      where.push("(t.technician_id IS NULL OR t.technician_id = ?)");
      params.push(input.technicianScope.userId);
    }
  }
  const filter = where.length ? where.join(" AND ") : "1 = 1";
  return { filter, params, orderPrefix, orderParams };
}

/** List rows never include lock_code. */
export function listTickets(
  db: Db,
  input: TicketFilterInput & { page: number; pageSize: number },
) {
  const { filter, params, orderPrefix, orderParams } = ticketFilter(input);
  const total = (
    db
      .prepare(`SELECT COUNT(*) AS count FROM repair_tickets t WHERE ${filter}`)
      .get(...params) as { count: number }
  ).count;
  const offset = (input.page - 1) * input.pageSize;
  const items = db
    .prepare(
      `SELECT t.id, t.number, t.customer_name, t.customer_phone, t.device_model, t.fault, t.status,
         t.estimated_price, t.final_price, t.received_at, t.ready_at, t.delivered_at, t.cancelled_at,
         t.technician_id, u.name AS technician_name,
         EXISTS(SELECT 1 FROM repair_price_requests r WHERE r.ticket_id = t.id AND r.status = 'pending') AS has_pending_price_request,
         COALESCE((SELECT SUM(amount) FROM repair_payments WHERE ticket_id = t.id AND type = 'deposit'), 0) AS deposits_paid,
         COALESCE((SELECT SUM(amount) FROM repair_payments WHERE ticket_id = t.id AND type IN ('deposit','final')), 0)
           - COALESCE((SELECT SUM(amount) FROM repair_payments WHERE ticket_id = t.id AND type = 'refund'), 0) AS paid_net
       FROM repair_tickets t
       LEFT JOIN users u ON u.id = t.technician_id
       WHERE ${filter}
       ORDER BY ${orderPrefix}t.id DESC LIMIT ? OFFSET ?`,
    )
    .all(...params, ...orderParams, input.pageSize, offset) as Array<Record<string, unknown>>;
  return { items, page: input.page, page_size: input.pageSize, total };
}

const PAID_NET_SQL = `(
  COALESCE((SELECT SUM(amount) FROM repair_payments WHERE ticket_id = t.id AND type IN ('deposit','final')), 0)
  - COALESCE((SELECT SUM(amount) FROM repair_payments WHERE ticket_id = t.id AND type = 'refund'), 0)
)`;
const AGREED_SQL = "COALESCE(t.final_price, t.estimated_price)";

export type RepairStats = { count: number; due: number; held: number };

/**
 * Totals over the SAME filter as the list (tab, search, dates, technician scope).
 * due  = agreed price (final, else estimate) minus net paid, tickets that have a price and are not cancelled.
 * held = net deposits on tickets still open (received / in progress / ready).
 */
export function repairStats(db: Db, input: TicketFilterInput): RepairStats {
  const { filter, params } = ticketFilter(input);
  return db
    .prepare(
      `SELECT COUNT(*) AS count,
         COALESCE(SUM(CASE WHEN t.status <> 'cancelled' AND ${AGREED_SQL} IS NOT NULL
                            AND ${AGREED_SQL} - ${PAID_NET_SQL} > 0
                           THEN ${AGREED_SQL} - ${PAID_NET_SQL} ELSE 0 END), 0) AS due,
         COALESCE(SUM(CASE WHEN t.status IN ('received','in_progress','ready')
                           THEN ${PAID_NET_SQL} ELSE 0 END), 0) AS held
       FROM repair_tickets t WHERE ${filter}`,
    )
    .get(...params) as RepairStats;
}

export function updateTicket(
  db: Db,
  id: number,
  fields: Partial<Record<UpdatableField, string | number | null>>,
): void {
  const keys = UPDATABLE.filter((key) => fields[key] !== undefined);
  if (!keys.length) return;
  db.prepare(
    `UPDATE repair_tickets SET ${keys.map((key) => `${key} = ?`).join(", ")} WHERE id = ?`,
  ).run(...keys.map((key) => fields[key] as string | number | null), id);
}

export function markInProgress(
  db: Db,
  id: number,
  technicianId?: number | null,
): void {
  if (technicianId === undefined || technicianId === null) {
    db.prepare("UPDATE repair_tickets SET status = 'in_progress' WHERE id = ?").run(id);
    return;
  }
  db.prepare(
    "UPDATE repair_tickets SET status = 'in_progress', technician_id = ? WHERE id = ?",
  ).run(technicianId, id);
}
export function markReady(db: Db, id: number): void {
  db.prepare(
    "UPDATE repair_tickets SET status = 'ready', ready_at = datetime('now') WHERE id = ?",
  ).run(id);
}
export function markDelivered(db: Db, id: number, finalPrice: number): void {
  db.prepare(
    "UPDATE repair_tickets SET status = 'delivered', final_price = ?, delivered_at = datetime('now'), delivered_by = ? WHERE id = ?",
  ).run(finalPrice, currentActor().userId, id);
}
export function markCancelled(db: Db, id: number, reason: string): void {
  db.prepare(
    "UPDATE repair_tickets SET status = 'cancelled', cancel_reason = ?, cancelled_at = datetime('now') WHERE id = ?",
  ).run(reason, id);
}

// ───────── parts ─────────
export function listParts(
  db: Db,
  ticketId: number,
  includeVoided: boolean,
): Array<Record<string, unknown>> {
  return db
    .prepare(
      `SELECT rp.id, rp.product_id, rp.source, rp.description, rp.qty, rp.unit_cost, rp.cost_total, rp.unit_price, rp.non_returnable, rp.voided_at,
         p.name AS product_name
       FROM repair_parts rp LEFT JOIN products p ON p.id = rp.product_id
       WHERE rp.ticket_id = ? ${includeVoided ? "" : "AND rp.voided_at IS NULL"}
       ORDER BY rp.id`,
    )
    .all(ticketId) as Array<Record<string, unknown>>;
}

export function getPart(db: Db, id: number): PartRow | undefined {
  return db.prepare("SELECT * FROM repair_parts WHERE id = ?").get(id) as
    | PartRow
    | undefined;
}

export function activeParts(db: Db, ticketId: number): PartRow[] {
  return db
    .prepare(
      "SELECT * FROM repair_parts WHERE ticket_id = ? AND voided_at IS NULL ORDER BY id",
    )
    .all(ticketId) as PartRow[];
}

export function insertPart(
  db: Db,
  input: {
    ticket_id: number;
    product_id: number | null;
    source: "stock" | "customer" | "external";
    description: string | null;
    qty: number;
    unit_cost: number;
    cost_total: number;
    unit_price: number;
    non_returnable: boolean;
  },
): number {
  const result = db
    .prepare(
      `INSERT INTO repair_parts(ticket_id, product_id, source, description, qty, unit_cost, cost_total, unit_price, non_returnable)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      input.ticket_id,
      input.product_id,
      input.source,
      input.description,
      input.qty,
      input.unit_cost,
      input.cost_total,
      input.unit_price,
      input.non_returnable ? 1 : 0,
    );
  return Number(result.lastInsertRowid);
}

export function insertPartLots(
  db: Db,
  partId: number,
  parts: Array<{ lot_id: number | null; qty: number; unit_cost: number }>,
): void {
  const insert = db.prepare(
    "INSERT INTO repair_part_lots(part_id, lot_id, qty, unit_cost) VALUES (?, ?, ?, ?)",
  );
  for (const part of parts)
    insert.run(partId, part.lot_id, part.qty, part.unit_cost);
}

/** Gives the part's pieces back to the lots they were taken from. */
export function restorePartLots(db: Db, partId: number): void {
  const rows = db
    .prepare("SELECT lot_id, qty FROM repair_part_lots WHERE part_id = ?")
    .all(partId) as Array<{ lot_id: number | null; qty: number }>;
  const restore = db.prepare(
    "UPDATE stock_lots SET qty_remaining = qty_remaining + ? WHERE id = ?",
  );
  for (const row of rows) if (row.lot_id !== null) restore.run(row.qty, row.lot_id);
}

export function markPartVoided(db: Db, id: number): void {
  db.prepare("UPDATE repair_parts SET voided_at = datetime('now') WHERE id = ?").run(id);
}

export function catalogModelExists(db: Db, id: number): boolean {
  return !!db.prepare("SELECT 1 FROM device_models WHERE id = ?").get(id);
}

export function insertStockMovement(
  db: Db,
  input: {
    product_id: number;
    qty_change: number;
    ref_type: string;
    ref_id: number;
    unit_cost: number;
  },
): void {
  db.prepare(
    `INSERT INTO stock_movements(product_id, qty_change, reason, ref_type, ref_id, unit_cost)
     VALUES (?, ?, 'repair_use', ?, ?, ?)`,
  ).run(
    input.product_id,
    input.qty_change,
    input.ref_type,
    input.ref_id,
    input.unit_cost,
  );
}

export function adjustProductQty(db: Db, productId: number, delta: number): void {
  db.prepare("UPDATE products SET qty = qty + ? WHERE id = ?").run(delta, productId);
}

// ───────── money ─────────
export function findAccountId(db: Db, code: string): number | undefined {
  return (
    db.prepare("SELECT id FROM accounts WHERE code = ?").get(code) as
      | { id: number }
      | undefined
  )?.id;
}

export function insertTransaction(
  db: Db,
  input: {
    account_id: number;
    direction: "in" | "out";
    amount: number;
    kind: string;
    ref_type: string;
    ref_id: number;
    description: string;
    reverses_id?: number | null;
  },
): number {
  const result = db
    .prepare(
      `INSERT INTO transactions(account_id, direction, amount, kind, ref_type, ref_id, description, reverses_id, user_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      input.account_id,
      input.direction,
      input.amount,
      input.kind,
      input.ref_type,
      input.ref_id,
      input.description,
      input.reverses_id ?? null,
      currentActor().userId,
    );
  return Number(result.lastInsertRowid);
}

export function insertPayment(
  db: Db,
  input: {
    ticket_id: number;
    type: PaymentType;
    amount: number;
    transaction_id: number;
    request_id: string | null;
  },
): void {
  db.prepare(
    `INSERT INTO repair_payments(ticket_id, type, amount, transaction_id, request_id)
     VALUES (?, ?, ?, ?, ?)`,
  ).run(
    input.ticket_id,
    input.type,
    input.amount,
    input.transaction_id,
    input.request_id,
  );
}

export function findPaymentByRequestId(
  db: Db,
  requestId: string,
): { ticket_id: number } | undefined {
  return db
    .prepare("SELECT ticket_id FROM repair_payments WHERE request_id = ?")
    .get(requestId) as { ticket_id: number } | undefined;
}

export function listPayments(db: Db, ticketId: number): Array<Record<string, unknown>> {
  return db
    .prepare(
      "SELECT id, type, amount, paid_at FROM repair_payments WHERE ticket_id = ? ORDER BY id",
    )
    .all(ticketId) as Array<Record<string, unknown>>;
}

export function sumPayments(db: Db, ticketId: number, type: PaymentType): number {
  return (
    db
      .prepare(
        "SELECT COALESCE(SUM(amount), 0) AS n FROM repair_payments WHERE ticket_id = ? AND type = ?",
      )
      .get(ticketId, type) as { n: number }
  ).n;
}

// ───────── price requests (customer approval) ─────────
export type PriceRequestRow = {
  id: number;
  ticket_id: number;
  old_price: number | null;
  new_price: number;
  reason: string;
  status: "pending" | "approved" | "rejected";
  requested_at: string;
  decided_at: string | null;
  decision_channel: string | null;
  decision_note: string | null;
};

export function listPriceRequests(db: Db, ticketId: number): PriceRequestRow[] {
  return db
    .prepare("SELECT * FROM repair_price_requests WHERE ticket_id = ? ORDER BY id")
    .all(ticketId) as PriceRequestRow[];
}
export function getPriceRequest(db: Db, id: number): PriceRequestRow | undefined {
  return db.prepare("SELECT * FROM repair_price_requests WHERE id = ?").get(id) as
    | PriceRequestRow
    | undefined;
}
export function findPendingPriceRequest(db: Db, ticketId: number): PriceRequestRow | undefined {
  return db
    .prepare("SELECT * FROM repair_price_requests WHERE ticket_id = ? AND status = 'pending'")
    .get(ticketId) as PriceRequestRow | undefined;
}
export function insertPriceRequest(
  db: Db,
  input: { ticket_id: number; old_price: number | null; new_price: number; reason: string },
): number {
  const result = db
    .prepare(
      "INSERT INTO repair_price_requests(ticket_id, old_price, new_price, reason) VALUES (?, ?, ?, ?)",
    )
    .run(input.ticket_id, input.old_price, input.new_price, input.reason);
  return Number(result.lastInsertRowid);
}
export function decidePriceRequest(
  db: Db,
  id: number,
  status: "approved" | "rejected",
  channel: string,
  note: string | null,
): void {
  db.prepare(
    `UPDATE repair_price_requests
     SET status = ?, decided_at = datetime('now'), decision_channel = ?, decision_note = ?
     WHERE id = ?`,
  ).run(status, channel, note, id);
}
export function setFinalPrice(db: Db, id: number, price: number): void {
  db.prepare("UPDATE repair_tickets SET final_price = ? WHERE id = ?").run(price, id);
}

/** Net deposit still held per payment account (deposits minus refunds), in the order they were first used. */
export function heldByAccount(db: Db, ticketId: number): Array<{ account: string; held: number }> {
  return db
    .prepare(
      `SELECT a.code AS account,
              SUM(CASE p.type WHEN 'deposit' THEN p.amount WHEN 'refund' THEN -p.amount ELSE 0 END) AS held
         FROM repair_payments p
         JOIN transactions t ON t.id = p.transaction_id
         JOIN accounts a ON a.id = t.account_id
        WHERE p.ticket_id = ?
        GROUP BY a.code
       HAVING held > 0
        ORDER BY MIN(p.id)`,
    )
    .all(ticketId) as Array<{ account: string; held: number }>;
}
