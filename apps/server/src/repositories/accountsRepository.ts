import type { Db } from "../db/index.js";

export interface AccountRow {
  id: number;
  code: string;
  name: string;
}
export interface LedgerRow {
  id: number;
  direction: "in" | "out";
  amount: number;
  kind: string;
  description: string | null;
  ref_type: string | null;
  ref_id: number | null;
  expense_category_id: number | null;
  expense_category: string | null;
  at: string;
  balance_after: number;
}
export interface ClosingRow {
  id: number;
  account_id: number;
  account_code: string;
  account_name: string;
  closing_date: string;
  expected_cash: number;
  actual_cash: number;
  difference: number;
  notes: string | null;
  closed_at: string;
  closed_by_owner: number;
  adjustment_tx_id: number | null;
  reviewed_at: string | null;
}

const SIGNED = "CASE t.direction WHEN 'in' THEN t.amount ELSE -t.amount END";

export function findAccount(db: Db, code: string): AccountRow | undefined {
  return db.prepare("SELECT id, code, name FROM accounts WHERE code = ?").get(code) as AccountRow | undefined;
}

export function listAccounts(db: Db): AccountRow[] {
  return db.prepare("SELECT id, code, name FROM accounts ORDER BY id").all() as AccountRow[];
}

/** The ONLY balance calculation: sum of transactions. */
export function balanceOf(db: Db, accountId: number, beforeUtc?: string): number {
  const row = db
    .prepare(
      `SELECT COALESCE(SUM(${SIGNED}), 0) AS n FROM transactions t
       WHERE t.account_id = ? ${beforeUtc ? "AND datetime(t.at) < ?" : ""}`,
    )
    .get(...(beforeUtc ? [accountId, beforeUtc] : [accountId])) as { n: number };
  return row.n;
}

export function sumByKind(
  db: Db,
  accountId: number,
  fromUtc: string,
  toUtc: string,
): Array<{ kind: string; direction: "in" | "out"; total: number; count: number }> {
  return db
    .prepare(
      `SELECT t.kind, t.direction, SUM(t.amount) AS total, COUNT(*) AS count
       FROM transactions t
       WHERE t.account_id = ? AND datetime(t.at) >= ? AND datetime(t.at) < ?
       GROUP BY t.kind, t.direction ORDER BY t.kind, t.direction`,
    )
    .all(accountId, fromUtc, toUtc) as Array<{ kind: string; direction: "in" | "out"; total: number; count: number }>;
}

export function insertTransaction(
  db: Db,
  input: {
    accountId: number;
    direction: "in" | "out";
    amount: number;
    kind: "expense" | "salary" | "adjustment";
    expenseCategoryId?: number | null;
    refType?: string | null;
    refId?: number | null;
    description: string;
    at?: string;
  },
): number {
  const result = db
    .prepare(
      `INSERT INTO transactions(account_id, direction, amount, kind, expense_category_id, ref_type, ref_id, description, at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, datetime('now')))`,
    )
    .run(
      input.accountId,
      input.direction,
      input.amount,
      input.kind,
      input.expenseCategoryId ?? null,
      input.refType ?? null,
      input.refId ?? null,
      input.description,
      input.at ?? null,
    );
  return Number(result.lastInsertRowid);
}

export function listLedger(
  db: Db,
  input: { accountId: number; kind?: string | undefined; fromUtc?: string | undefined; toUtc?: string | undefined; limit: number; offset: number },
): { items: LedgerRow[]; total: number } {
  // balance_after is computed over the whole account, then filtered, so it stays true on any page.
  const where: string[] = [];
  const params: Array<string | number> = [];
  if (input.kind) {
    where.push("kind = ?");
    params.push(input.kind);
  }
  if (input.fromUtc) {
    where.push("datetime(at) >= ?");
    params.push(input.fromUtc);
  }
  if (input.toUtc) {
    where.push("datetime(at) < ?");
    params.push(input.toUtc);
  }
  const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const inner = `
    SELECT t.id, t.direction, t.amount, t.kind, t.description, t.ref_type, t.ref_id,
           t.expense_category_id, c.name AS expense_category, t.at,
           SUM(${SIGNED}) OVER (ORDER BY datetime(t.at), t.id) AS balance_after
    FROM transactions t LEFT JOIN expense_categories c ON c.id = t.expense_category_id
    WHERE t.account_id = ?`;
  const total = (
    db.prepare(`SELECT COUNT(*) AS n FROM (${inner}) ${whereSql}`).get(input.accountId, ...params) as { n: number }
  ).n;
  const items = db
    .prepare(`SELECT * FROM (${inner}) ${whereSql} ORDER BY datetime(at) DESC, id DESC LIMIT ? OFFSET ?`)
    .all(input.accountId, ...params, input.limit, input.offset) as LedgerRow[];
  return { items, total };
}

export function listExpenseCategories(db: Db): Array<{ id: number; name: string; is_recurring: number }> {
  return db.prepare("SELECT id, name, is_recurring FROM expense_categories ORDER BY id").all() as Array<{
    id: number;
    name: string;
    is_recurring: number;
  }>;
}

export function findExpenseCategory(db: Db, id: number): { id: number; name: string } | undefined {
  return db.prepare("SELECT id, name FROM expense_categories WHERE id = ?").get(id) as
    | { id: number; name: string }
    | undefined;
}

// ───────── closings ─────────
const CLOSING_SELECT = `
  SELECT dc.id, dc.account_id, a.code AS account_code, a.name AS account_name, dc.closing_date,
         dc.expected_cash, dc.actual_cash, dc.difference, dc.notes, dc.closed_at,
         dc.closed_by_owner, dc.adjustment_tx_id, dc.reviewed_at
  FROM daily_closings dc JOIN accounts a ON a.id = dc.account_id`;

export function findClosing(db: Db, accountId: number, date: string): ClosingRow | undefined {
  return db.prepare(`${CLOSING_SELECT} WHERE dc.account_id = ? AND dc.closing_date = ?`).get(accountId, date) as
    | ClosingRow
    | undefined;
}

export function findClosingById(db: Db, id: number): ClosingRow | undefined {
  return db.prepare(`${CLOSING_SELECT} WHERE dc.id = ?`).get(id) as ClosingRow | undefined;
}

export function insertClosing(
  db: Db,
  input: {
    accountId: number;
    date: string;
    expected: number;
    actual: number;
    difference: number;
    notes: string | null;
    closedByOwner: boolean;
    reviewed: boolean;
  },
): number {
  const result = db
    .prepare(
      `INSERT INTO daily_closings(account_id, closing_date, expected_cash, actual_cash, difference, notes, closed_by_owner, reviewed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, CASE WHEN ? = 1 THEN datetime('now') END)`,
    )
    .run(
      input.accountId,
      input.date,
      input.expected,
      input.actual,
      input.difference,
      input.notes,
      input.closedByOwner ? 1 : 0,
      input.reviewed ? 1 : 0,
    );
  return Number(result.lastInsertRowid);
}

export function setClosingAdjustment(db: Db, closingId: number, txId: number): void {
  db.prepare("UPDATE daily_closings SET adjustment_tx_id = ? WHERE id = ?").run(txId, closingId);
}

export function markReviewed(db: Db, id: number): boolean {
  return (
    db.prepare("UPDATE daily_closings SET reviewed_at = datetime('now') WHERE id = ? AND reviewed_at IS NULL").run(id)
      .changes === 1
  );
}

export function listClosings(db: Db, limit: number, offset: number): { items: ClosingRow[]; total: number } {
  const total = (db.prepare("SELECT COUNT(*) AS n FROM daily_closings").get() as { n: number }).n;
  const items = db
    .prepare(`${CLOSING_SELECT} ORDER BY dc.closing_date DESC, dc.id DESC LIMIT ? OFFSET ?`)
    .all(limit, offset) as ClosingRow[];
  return { items, total };
}

export function listUnreviewed(db: Db): ClosingRow[] {
  return db
    .prepare(`${CLOSING_SELECT} WHERE dc.reviewed_at IS NULL AND dc.difference != 0 ORDER BY dc.closed_at DESC, dc.id DESC`)
    .all() as ClosingRow[];
}
