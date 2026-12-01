import type { Db } from "../db/index.js";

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
const REMAINING_SQL = `MAX(0,
    COALESCE((SELECT SUM(si.total) FROM sales_invoices si
              WHERE si.customer_id = c.id AND si.status <> 'void'), 0)
  + COALESCE((SELECT SUM(co.total) FROM customer_openings co WHERE co.customer_id = c.id), 0)
  - COALESCE((SELECT SUM(a.amount) FROM payment_allocations a
              JOIN sales_invoices si ON si.id = a.doc_id
              WHERE a.party_type = 'customer' AND a.doc_type = 'sales_invoice'
                AND si.customer_id = c.id), 0)
  - COALESCE((SELECT SUM(a.amount) FROM payment_allocations a
              JOIN customer_openings co ON co.id = a.doc_id
              WHERE a.party_type = 'customer' AND a.doc_type = 'customer_opening'
                AND co.customer_id = c.id), 0)
  - COALESCE((SELECT SUM(sr.debt_reduction) FROM sales_returns sr
              WHERE sr.customer_id = c.id
                 OR sr.sales_invoice_id IN
                      (SELECT id FROM sales_invoices WHERE customer_id = c.id)), 0)
)`;

export function listCustomers(
  db: Db,
  input: {
    search: string;
    status: CustomerStatusFilter;
    dueOnly: boolean;
  },
): CustomerListRow[] {
  const where: string[] = [];
  const params: Array<string | number> = [];
  if (input.search) {
    where.push("(name LIKE ? OR phone LIKE ?)");
    params.push(`%${input.search}%`, `%${input.search}%`);
  }
  if (input.status !== "all") {
    where.push("is_active = ?");
    params.push(input.status === "active" ? 1 : 0);
  }
  const filter = where.length ? where.join(" AND ") : "1 = 1";
  return db
    .prepare(
      `WITH debts AS (
         SELECT c.*, ${REMAINING_SQL} AS remaining,
                (SELECT MIN(day) FROM (
                   SELECT invoice_date AS day FROM sales_invoices
                   WHERE customer_id = c.id AND status <> 'void'
                   UNION ALL
                   SELECT opening_date AS day FROM customer_openings WHERE customer_id = c.id
                 )) AS oldest_doc_date,
                (SELECT COUNT(*) FROM sales_invoices
                   WHERE customer_id = c.id AND status <> 'void')
                + (SELECT COUNT(*) FROM customer_openings WHERE customer_id = c.id) AS document_count
         FROM customers c
       )
       SELECT * FROM debts WHERE ${input.dueOnly ? "remaining > 0 AND " : ""}${filter}
       ORDER BY remaining DESC, name ASC, id ASC LIMIT 200`,
    )
    .all(...params) as CustomerListRow[];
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
