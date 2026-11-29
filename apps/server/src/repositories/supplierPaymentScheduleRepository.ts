import type { Db } from "../db/index.js";

export type SupplierScheduleStatus = "scheduled" | "paid" | "cancelled";

export type SupplierScheduleRow = {
  id: number;
  supplier_id: number;
  due_date: string;
  original_due_date: string;
  postpone_count: number;
  amount: number;
  note: string | null;
  status: SupplierScheduleStatus;
  payment_transaction_id: number | null;
  created_at: string;
  created_by: number | null;
};

export type OverdueScheduleRow = {
  id: number;
  supplier_id: number;
  supplier_name: string;
  due_date: string;
  original_due_date: string;
  postpone_count: number;
  amount: number;
};

const COLUMNS = `id, supplier_id, due_date, original_due_date, postpone_count,
  amount, note, status, payment_transaction_id, created_at, created_by`;

function nullable(value: string | null | undefined): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

export function listBySupplier(
  db: Db,
  supplierId: number,
): SupplierScheduleRow[] {
  return db
    .prepare(
      `SELECT ${COLUMNS} FROM supplier_payment_schedule
       WHERE supplier_id = ?
       ORDER BY CASE status WHEN 'scheduled' THEN 0 WHEN 'paid' THEN 1 ELSE 2 END,
                due_date, id`,
    )
    .all(supplierId) as SupplierScheduleRow[];
}

/** Sum of still-scheduled plans for a supplier; an edited row is excluded from the total. */
export function scheduledTotal(
  db: Db,
  supplierId: number,
  excludeId?: number,
): number {
  return (
    db
      .prepare(
        `SELECT COALESCE(SUM(amount), 0) AS n FROM supplier_payment_schedule
         WHERE supplier_id = ? AND status = 'scheduled'
           AND (? IS NULL OR id <> ?)`,
      )
      .get(supplierId, excludeId ?? null, excludeId ?? null) as { n: number }
  ).n;
}

export function find(
  db: Db,
  id: number,
): SupplierScheduleRow | undefined {
  return db
    .prepare(`SELECT ${COLUMNS} FROM supplier_payment_schedule WHERE id = ?`)
    .get(id) as SupplierScheduleRow | undefined;
}

export function findForSupplier(
  db: Db,
  id: number,
  supplierId: number,
): SupplierScheduleRow | undefined {
  return db
    .prepare(
      `SELECT ${COLUMNS} FROM supplier_payment_schedule
       WHERE id = ? AND supplier_id = ?`,
    )
    .get(id, supplierId) as SupplierScheduleRow | undefined;
}

export function insert(
  db: Db,
  input: {
    supplierId: number;
    dueDate: string;
    amount: number;
    note: string | null;
    createdBy: number | null;
  },
): number {
  return Number(
    db
      .prepare(
        `INSERT INTO supplier_payment_schedule(
           supplier_id, due_date, original_due_date, amount, note, created_by
         ) VALUES (@supplierId, @dueDate, @dueDate, @amount, @note, @createdBy)`,
      )
      .run(input).lastInsertRowid,
  );
}

export function update(
  db: Db,
  id: number,
  input: { dueDate: string; amount: number; note: string | null },
): void {
  db.prepare(
    `UPDATE supplier_payment_schedule
     SET due_date = @dueDate, amount = @amount, note = @note
     WHERE id = @id`,
  ).run({ ...input, id });
}

export function postpone(
  db: Db,
  id: number,
  dueDate: string,
): void {
  db.prepare(
    `UPDATE supplier_payment_schedule
     SET due_date = ?, postpone_count = postpone_count + 1
     WHERE id = ?`,
  ).run(dueDate, id);
}

export function setStatus(
  db: Db,
  id: number,
  status: SupplierScheduleStatus,
): void {
  db.prepare("UPDATE supplier_payment_schedule SET status = ? WHERE id = ?").run(
    status,
    id,
  );
}

export function markPaid(
  db: Db,
  id: number,
  transactionId: number,
): void {
  db.prepare(
    `UPDATE supplier_payment_schedule
     SET status = 'paid', payment_transaction_id = ?
     WHERE id = ?`,
  ).run(transactionId, id);
}

/** Overdue is derived from the supplied Cairo day; nothing is written or stored. */
export function overdue(
  db: Db,
  cairoToday: string,
): OverdueScheduleRow[] {
  return db
    .prepare(
      `SELECT s.id, s.supplier_id, p.name AS supplier_name, s.due_date,
              s.original_due_date, s.postpone_count, s.amount
       FROM supplier_payment_schedule s
       JOIN suppliers p ON p.id = s.supplier_id
       WHERE s.status = 'scheduled' AND s.due_date < @today
       ORDER BY s.due_date, s.id
       LIMIT 100`,
    )
    .all({ today: cairoToday }) as OverdueScheduleRow[];
}

export const scheduleNote = nullable;
