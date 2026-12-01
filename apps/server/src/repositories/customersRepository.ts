import type { Db } from "../db/index.js";
import { CUSTOMER_DOCUMENTS_CTE } from "./paymentAllocationsRepository.js";

export type CustomerRow = {
  id: number;
  name: string;
  phone: string | null;
  notes: string | null;
  is_active: number;
  credit_limit: number | null;
  created_at: string;
};

export type CustomerListRow = CustomerRow & {
  remaining: number;
  oldest_doc_date: string | null;
  document_count: number;
};

export type CustomerStatusFilter = "active" | "inactive" | "all";

/** Remaining is always derived: total − allocations − return debt reductions. Never stored. */
const CUSTOMER_LIST_CTE = `${CUSTOMER_DOCUMENTS_CTE},
  customer_totals AS (
    SELECT customer_id,
           SUM(total - paid - returned) AS remaining,
           MIN(date) AS oldest_doc_date,
           COUNT(*) AS document_count
    FROM customer_docs GROUP BY customer_id
  ),
  debts AS (
    SELECT c.*, COALESCE(t.remaining, 0) AS remaining,
           t.oldest_doc_date, COALESCE(t.document_count, 0) AS document_count
    FROM customers c LEFT JOIN customer_totals t ON t.customer_id = c.id
  )`;

export function listCustomers(
  db: Db,
  input: {
    search: string;
    status: CustomerStatusFilter;
    dueOnly: boolean;
    limit: number;
    offset: number;
  },
): { items: CustomerListRow[]; total: number } {
  const where: string[] = [];
  const params: Record<string, string | number> = {};
  if (input.search) {
    where.push("(name LIKE @search OR phone LIKE @search)");
    params.search = `%${input.search}%`;
  }
  if (input.status !== "all") {
    where.push("is_active = @active");
    params.active = input.status === "active" ? 1 : 0;
  }
  if (input.dueOnly) where.push("remaining > 0");
  const filter = where.length ? where.join(" AND ") : "1 = 1";
  const items = db
    .prepare(
      `${CUSTOMER_LIST_CTE}
       SELECT * FROM debts WHERE ${filter}
       ORDER BY remaining DESC, name ASC, id ASC
       LIMIT @limit OFFSET @offset`,
    )
    .all({ ...params, limit: input.limit, offset: input.offset }) as CustomerListRow[];
  const count = db
    .prepare(`${CUSTOMER_LIST_CTE} SELECT COUNT(*) AS n FROM debts WHERE ${filter}`)
    .get(params) as { n: number };
  return { items, total: count.n };
}

export function findCustomer(db: Db, id: number): CustomerRow | undefined {
  return db
    .prepare(
      "SELECT id, name, phone, notes, is_active, credit_limit, created_at FROM customers WHERE id = ?",
    )
    .get(id) as CustomerRow | undefined;
}

export function findCustomerByName(
  db: Db,
  name: string,
  exceptId?: number,
): CustomerRow | undefined {
  return db
    .prepare(
      `SELECT id, name, phone, notes, is_active, credit_limit, created_at
         FROM customers WHERE name = ? ${exceptId === undefined ? "" : "AND id <> ?"}`,
    )
    .get(...(exceptId === undefined ? [name] : [name, exceptId])) as
    | CustomerRow
    | undefined;
}

export function insertCustomer(
  db: Db,
  input: {
    name: string;
    phone: string | null;
    notes: string | null;
    creditLimit: number | null;
  },
): number {
  return Number(
    db
      .prepare(
        `INSERT INTO customers(name, phone, notes, is_active, credit_limit)
         VALUES (?, ?, ?, 1, ?)`,
      )
      .run(input.name, input.phone, input.notes, input.creditLimit).lastInsertRowid,
  );
}

export function updateCustomer(
  db: Db,
  id: number,
  input: {
    name: string;
    phone: string | null;
    notes: string | null;
    creditLimit: number | null;
  },
): void {
  db.prepare(
    `UPDATE customers SET name = ?, phone = ?, notes = ?, credit_limit = ? WHERE id = ?`,
  ).run(input.name, input.phone, input.notes, input.creditLimit, id);
}

export function setCustomerActive(db: Db, id: number, active: boolean): void {
  db.prepare("UPDATE customers SET is_active = ? WHERE id = ?").run(
    active ? 1 : 0,
    id,
  );
}

export function hasOpening(db: Db, customerId: number): boolean {
  return (
    db
      .prepare("SELECT 1 FROM customer_openings WHERE customer_id = ? LIMIT 1")
      .get(customerId) !== undefined
  );
}

export function insertOpening(
  db: Db,
  input: {
    customerId: number;
    openingDate: string;
    total: number;
    notes: string | null;
    createdBy: number | null;
  },
): number {
  return Number(
    db
      .prepare(
        `INSERT INTO customer_openings(customer_id, opening_date, total, notes, created_by)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(
        input.customerId,
        input.openingDate,
        input.total,
        input.notes,
        input.createdBy,
      ).lastInsertRowid,
  );
}

export function findCollection(
  db: Db,
  customerId: number,
  transactionId: number,
): {
  id: number;
  amount: number;
  at: string;
  description: string;
  account_name: string | null;
  account_code: string | null;
  customer_name: string;
  customer_phone: string | null;
} | undefined {
  return db
    .prepare(
      `SELECT t.id, t.amount, t.at, t.description, acc.name AS account_name, acc.code AS account_code,
              c.name AS customer_name, c.phone AS customer_phone
         FROM transactions t
         JOIN customers c ON c.id = t.ref_id
         LEFT JOIN accounts acc ON acc.id = t.account_id
        WHERE t.id = ? AND t.ref_type = 'customer_payment' AND t.ref_id = ?
          AND t.kind = 'sale' AND t.direction = 'in' AND t.reverses_id IS NULL`,
    )
    .get(transactionId, customerId) as
    | {
        id: number;
        amount: number;
        at: string;
        description: string;
        account_name: string | null;
        account_code: string | null;
        customer_name: string;
        customer_phone: string | null;
      }
    | undefined;
}
