import type { Db } from "../db/index.js";
import { currentActor } from "../services/actorContext.js";

export type AccountType = "cash" | "wallet" | "instapay";
export type BusinessUnit = "shop" | "repair" | "service";

export interface AccountRow {
  id: number;
  code: string;
  name: string;
  type: AccountType;
  identifier: string | null;
  brand: string | null;
  holder_name: string | null;
  is_active: number;
  is_service: number;
  parent_id: number | null;
  closes_daily: number;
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
  business_unit: BusinessUnit | null;
  at: string;
  balance_after: number;
  /** 1 when the expense has an invoice photo; the raw path is never returned. */
  has_receipt_image: number;
}
/** Expense rows posted by the signed-in user; actor_name comes from the existing users table. */
export interface MyExpenseRow {
  id: number;
  at: string;
  expense_category: string | null;
  amount: number;
  description: string | null;
  actor_name: string | null;
  /** 1 when the expense has an invoice photo; the raw path is never returned. */
  has_receipt_image: number;
}
/** Internal row for the permission-checked image service; never serialized to the UI. */
export interface ExpenseImageRow {
  id: number;
  user_id: number | null;
  expense_image_path: string | null;
  at: string;
}
export interface ActivityRow {
  id: number;
  at: string;
  account_code: string;
  account_name: string;
  direction: "in" | "out";
  amount: number;
  kind: string;
  description: string | null;
  expense_category: string | null;
}
export interface ClosingRow {
  id: number;
  account_id: number;
  account_code: string;
  account_name: string;
  account_type: AccountType;
  account_identifier: string | null;
  closing_date: string;
  expected_cash: number;
  actual_cash: number;
  difference: number;
  notes: string | null;
  closed_at: string;
  closed_by_owner: number;
  adjustment_tx_id: number | null;
  reviewed_at: string | null;
  service_closing_id: number | null;
  is_opening: number;
  denominations: string | null;
  voided_at: string | null;
}
export interface ServiceClosingRow {
  id: number;
  closing_date: string;
  net: number;
  notes: string | null;
  closed_by_owner: number;
  closed_at: string;
  reviewed_at: string | null;
}
export interface SafeCountRow {
  id: number;
  account_id: number;
  counted_date: string;
  expected_cash: number;
  actual_cash: number;
  difference: number;
  notes: string | null;
  counted_by_owner: number;
  is_opening: number;
  denominations: string | null;
  adjustment_tx_id: number | null;
  counted_at: string;
}
export interface DepositRow {
  id: number;
  number: number;
  from_account: string;
  amount: number;
  out_tx_id: number;
  in_tx_id: number;
  note: string | null;
  created_at: string;
}

const SIGNED = "CASE t.direction WHEN 'in' THEN t.amount ELSE -t.amount END";
const ACCOUNT_COLS = "id, code, name, type, identifier, brand, holder_name, is_active, is_service, parent_id, closes_daily";

export function findAccount(db: Db, code: string): AccountRow | undefined {
  return db.prepare(`SELECT ${ACCOUNT_COLS} FROM accounts WHERE code = ?`).get(code) as AccountRow | undefined;
}

export function listAccounts(db: Db, opts: { activeOnly?: boolean; service?: boolean; dailyOnly?: boolean } = {}): AccountRow[] {
  const where: string[] = [];
  if (opts.activeOnly) where.push("is_active = 1");
  if (opts.service !== undefined) where.push(`is_service = ${opts.service ? 1 : 0}`);
  if (opts.dailyOnly) where.push("closes_daily = 1");
  return db
    .prepare(`SELECT ${ACCOUNT_COLS} FROM accounts ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY id`)
    .all() as AccountRow[];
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

/** Last transaction id for an account (0 when none). Used as a blind change marker for closing. */
export function lastTransactionId(db: Db, accountId: number): number {
  const row = db.prepare("SELECT COALESCE(MAX(id), 0) AS n FROM transactions WHERE account_id = ?").get(accountId) as { n: number };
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

/** Day breakdown for the wallet statement: what moved, in which business, and why. */
export function sumByKindUnit(
  db: Db,
  accountId: number,
  fromUtc: string,
  toUtc: string,
): Array<{
  kind: string;
  ref_type: string | null;
  business_unit: BusinessUnit | null;
  direction: "in" | "out";
  total: number;
  count: number;
}> {
  return db
    .prepare(
      `SELECT t.kind, t.ref_type, t.business_unit, t.direction, SUM(t.amount) AS total, COUNT(*) AS count
       FROM transactions t
       WHERE t.account_id = ? AND datetime(t.at) >= ? AND datetime(t.at) < ?
       GROUP BY t.kind, t.ref_type, t.business_unit, t.direction
       ORDER BY t.business_unit, t.kind, t.ref_type, t.direction`,
    )
    .all(accountId, fromUtc, toUtc) as ReturnType<typeof sumByKindUnit>;
}

export function insertTransaction(
  db: Db,
  input: {
    accountId: number;
    direction: "in" | "out";
    amount: number;
    kind: "expense" | "salary" | "adjustment" | "transfer";
    expenseCategoryId?: number | null;
    refType?: string | null;
    refId?: number | null;
    description: string;
    businessUnit?: BusinessUnit | null;
    at?: string;
    reversesId?: number | null;
  },
): number {
  const result = db
    .prepare(
      `INSERT INTO transactions(account_id, direction, amount, kind, expense_category_id, ref_type, ref_id, description, business_unit, at, reverses_id, user_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, datetime('now')), ?, ?)`,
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
      input.businessUnit ?? null,
      input.at ?? null,
      input.reversesId ?? null,
      currentActor().userId,
    );
  return Number(result.lastInsertRowid);
}

export interface TransactionRow {
  id: number;
  account_id: number;
  direction: "in" | "out";
  amount: number;
  kind: string;
  ref_type: string | null;
  ref_id: number | null;
  description: string | null;
  business_unit: BusinessUnit | null;
}

export function findTransactionById(db: Db, id: number): TransactionRow | undefined {
  return db
    .prepare(
      "SELECT id, account_id, direction, amount, kind, ref_type, ref_id, description, business_unit FROM transactions WHERE id = ?",
    )
    .get(id) as TransactionRow | undefined;
}

export function setTransactionRef(db: Db, id: number, refType: string, refId: number): void {
  db.prepare("UPDATE transactions SET ref_type = ?, ref_id = ? WHERE id = ?").run(refType, refId, id);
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
           t.expense_category_id, c.name AS expense_category, t.business_unit, t.at,
           CASE WHEN t.expense_image_path IS NULL THEN 0 ELSE 1 END AS has_receipt_image,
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

/** Only today's expenses of one user. No other user, no older row, no balance leakage. */
export function listMyExpenses(
  db: Db,
  input: { userId: number; fromUtc: string; toUtc: string; limit: number; offset: number },
): { items: MyExpenseRow[]; count: number; totalAmount: number } {
  const where = `WHERE t.user_id = ? AND datetime(t.at) >= ? AND datetime(t.at) < ?
                 AND t.kind IN ('expense', 'salary')`;
  const params: Array<string | number> = [input.userId, input.fromUtc, input.toUtc];
  const totals = db
    .prepare(
      `SELECT COUNT(*) AS count, COALESCE(SUM(t.amount), 0) AS total_amount
       FROM transactions t ${where}`,
    )
    .get(...params) as { count: number; total_amount: number };
  const items = db
    .prepare(
      `SELECT t.id, t.at, c.name AS expense_category, t.amount, t.description, u.name AS actor_name,
              CASE WHEN t.expense_image_path IS NULL THEN 0 ELSE 1 END AS has_receipt_image
       FROM transactions t
       LEFT JOIN expense_categories c ON c.id = t.expense_category_id
       LEFT JOIN users u ON u.id = t.user_id
       ${where}
       ORDER BY datetime(t.at) DESC, t.id DESC
       LIMIT ? OFFSET ?`,
    )
    .all(...params, input.limit, input.offset) as MyExpenseRow[];
  return { items, count: totals.count, totalAmount: totals.total_amount };
}

/** Image lookups are internal: callers must apply the same owner/own-today filter as the expense list. */
export function findExpenseImageRow(
  db: Db,
  input: { id: number; userId?: number | undefined; fromUtc?: string | undefined; toUtc?: string | undefined },
): ExpenseImageRow | undefined {
  const where = ["id = ?", "kind IN ('expense', 'salary')"];
  const params: Array<string | number> = [input.id];
  if (input.userId !== undefined) {
    where.push("user_id = ?");
    params.push(input.userId);
  }
  if (input.fromUtc) {
    where.push("datetime(at) >= ?");
    params.push(input.fromUtc);
  }
  if (input.toUtc) {
    where.push("datetime(at) < ?");
    params.push(input.toUtc);
  }
  return db
    .prepare(
      `SELECT id, user_id, expense_image_path, at FROM transactions WHERE ${where.join(" AND ")}`,
    )
    .get(...params) as ExpenseImageRow | undefined;
}

export function setExpenseImagePath(db: Db, id: number, imagePath: string | null): void {
  db.prepare("UPDATE transactions SET expense_image_path = ? WHERE id = ?").run(imagePath, id);
}

/** Newest-first cross-account feed, ordered by id so the cursor is index-friendly. */
export function listActivity(
  db: Db,
  input: { limit: number; afterId?: number | undefined; accountCode?: string | undefined },
): ActivityRow[] {
  const where = ["t.id > ?"];
  const params: Array<string | number> = [input.afterId ?? 0];
  if (input.accountCode) {
    where.push("a.code = ?");
    params.push(input.accountCode);
  }
  return db
    .prepare(
      `SELECT t.id, t.at, a.code AS account_code, a.name AS account_name,
              t.direction, t.amount, t.kind, t.description, c.name AS expense_category
       FROM transactions t
       JOIN accounts a ON a.id = t.account_id
       LEFT JOIN expense_categories c ON c.id = t.expense_category_id
       WHERE ${where.join(" AND ")}
       ORDER BY t.id DESC
       LIMIT ?`,
    )
    .all(...params, input.limit) as ActivityRow[];
}

export function listExpenseCategories(db: Db): Array<{
  id: number;
  name: string;
  is_recurring: number;
  affects_profit: number;
}> {
  return db
    .prepare("SELECT id, name, is_recurring, affects_profit FROM expense_categories ORDER BY id")
    .all() as Array<{
    id: number;
    name: string;
    is_recurring: number;
    affects_profit: number;
  }>;
}

export function findExpenseCategory(
  db: Db,
  id: number,
): { id: number; name: string; affects_profit: number } | undefined {
  return db.prepare("SELECT id, name, affects_profit FROM expense_categories WHERE id = ?").get(id) as
    | { id: number; name: string; affects_profit: number }
    | undefined;
}

// ───────── payment channels (wallet / InstaPay accounts) ─────────
export function insertChannel(
  db: Db,
  input: { type: "wallet" | "instapay"; name: string; identifier: string; isService: boolean; brand: string | null; holder_name: string | null },
): number {
  // The code embeds the row id, so it is set right after the insert.
  const result = db
    .prepare(
      `INSERT INTO accounts(code, name, type, identifier, brand, holder_name, is_service)
       VALUES ('tmp_' || hex(randomblob(8)), ?, ?, ?, ?, ?, ?)`,
    )
    .run(input.name, input.type, input.identifier, input.brand, input.holder_name, input.isService ? 1 : 0);
  // Every wallet / InstaPay account hangs under the main cash box.
  db.prepare("UPDATE accounts SET parent_id = (SELECT id FROM accounts WHERE code = 'main') WHERE id = ?").run(
    Number(result.lastInsertRowid),
  );
  return Number(result.lastInsertRowid);
}

export function setAccountCode(db: Db, id: number, code: string): void {
  db.prepare("UPDATE accounts SET code = ? WHERE id = ?").run(code, id);
}

export function findChannelByIdentifier(
  db: Db,
  type: string,
  identifier: string,
  excludeId?: number,
): AccountRow | undefined {
  return db
    .prepare(`SELECT ${ACCOUNT_COLS} FROM accounts WHERE type = ? AND identifier = ? AND id != ?`)
    .get(type, identifier, excludeId ?? 0) as AccountRow | undefined;
}

/** Like findChannelByIdentifier but only for ACTIVE accounts (used by activation to reject duplicates). */
export function findActiveChannelByIdentifier(
  db: Db,
  type: string,
  identifier: string,
  excludeId?: number,
): AccountRow | undefined {
  return db
    .prepare(`SELECT ${ACCOUNT_COLS} FROM accounts WHERE type = ? AND identifier = ? AND is_active = 1 AND id != ?`)
    .get(type, identifier, excludeId ?? 0) as AccountRow | undefined;
}

export function updateChannel(
  db: Db,
  id: number,
  fields: {
    name?: string | undefined;
    identifier?: string | undefined;
    isActive?: boolean | undefined;
    isService?: boolean | undefined;
    brand?: string | null | undefined;
    holder_name?: string | null | undefined;
  },
): void {
  const sets: string[] = [];
  const params: Array<string | number | null> = [];
  if (fields.name !== undefined) {
    sets.push("name = ?");
    params.push(fields.name);
  }
  if (fields.identifier !== undefined) {
    sets.push("identifier = ?");
    params.push(fields.identifier);
  }
  if (fields.isActive !== undefined) {
    sets.push("is_active = ?");
    params.push(fields.isActive ? 1 : 0);
  }
  if (fields.isService !== undefined) {
    sets.push("is_service = ?");
    params.push(fields.isService ? 1 : 0);
  }
  if (fields.brand !== undefined) {
    sets.push("brand = ?");
    params.push(fields.brand);
  }
  if (fields.holder_name !== undefined) {
    sets.push("holder_name = ?");
    params.push(fields.holder_name);
  }
  if (!sets.length) return;
  db.prepare(`UPDATE accounts SET ${sets.join(", ")} WHERE id = ?`).run(...params, id);
}

// ───────── closings ─────────
const CLOSING_SELECT = `
  SELECT dc.id, dc.account_id, a.code AS account_code, a.name AS account_name,
         a.type AS account_type, a.identifier AS account_identifier, dc.closing_date,
         dc.expected_cash, dc.actual_cash, dc.difference, dc.notes, dc.closed_at,
         dc.closed_by_owner, dc.adjustment_tx_id, dc.reviewed_at, dc.service_closing_id, dc.is_opening,
         dc.denominations, dc.voided_at
  FROM daily_closings dc JOIN accounts a ON a.id = dc.account_id`;

export function findClosing(db: Db, accountId: number, date: string): ClosingRow | undefined {
  return db.prepare(`${CLOSING_SELECT} WHERE dc.account_id = ? AND dc.closing_date = ? AND dc.voided_at IS NULL`).get(accountId, date) as
    | ClosingRow
    | undefined;
}

export function findClosingById(db: Db, id: number): ClosingRow | undefined {
  return db.prepare(`${CLOSING_SELECT} WHERE dc.id = ?`).get(id) as ClosingRow | undefined;
}

export function hasAnyClosing(db: Db, accountId: number): boolean {
  return db.prepare("SELECT 1 FROM daily_closings WHERE account_id = ? LIMIT 1").get(accountId) !== undefined;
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
    serviceClosingId?: number | null;
    isOpening?: boolean;
    denominations?: string | null;
  },
): number {
  const result = db
    .prepare(
      `INSERT INTO daily_closings(account_id, closing_date, expected_cash, actual_cash, difference, notes, closed_by_owner,
                                  reviewed_at, service_closing_id, is_opening, denominations, closed_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, CASE WHEN ? = 1 THEN datetime('now') END, ?, ?, ?, ?)`,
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
      input.serviceClosingId ?? null,
      input.isOpening ? 1 : 0,
      input.denominations ?? null,
      currentActor().userId,
    );
  return Number(result.lastInsertRowid);
}

/** Keeps a reopened closing as history; a new closing for the same day is allowed after this. */
export function voidClosing(db: Db, id: number): void {
  db.prepare("UPDATE daily_closings SET voided_at = datetime('now') WHERE id = ? AND voided_at IS NULL").run(id);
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

/** Regular (per-account) closings only; wallet-service closings are listed through service_closings. */
export function listClosings(db: Db, limit: number, offset: number): { items: ClosingRow[]; total: number } {
  const total = (
    db.prepare("SELECT COUNT(*) AS n FROM daily_closings WHERE service_closing_id IS NULL").get() as { n: number }
  ).n;
  const items = db
    .prepare(
      `${CLOSING_SELECT} WHERE dc.service_closing_id IS NULL
       ORDER BY dc.closing_date DESC, dc.id DESC LIMIT ? OFFSET ?`,
    )
    .all(limit, offset) as ClosingRow[];
  return { items, total };
}

export function listUnreviewed(db: Db): ClosingRow[] {
  return db
    .prepare(
      `${CLOSING_SELECT}
       WHERE dc.reviewed_at IS NULL AND dc.difference != 0 AND dc.service_closing_id IS NULL
         AND dc.voided_at IS NULL AND dc.is_opening = 0
       ORDER BY dc.closed_at DESC, dc.id DESC`,
    )
    .all() as ClosingRow[];
}

// ───────── wallet-service closings ─────────
export function insertServiceClosing(
  db: Db,
  input: { date: string; net: number; notes: string | null; closedByOwner: boolean; reviewed: boolean },
): number {
  const result = db
    .prepare(
      `INSERT INTO service_closings(closing_date, net, notes, closed_by_owner, reviewed_at, closed_by)
       VALUES (?, ?, ?, ?, CASE WHEN ? = 1 THEN datetime('now') END, ?)`,
    )
    .run(
      input.date,
      input.net,
      input.notes,
      input.closedByOwner ? 1 : 0,
      input.reviewed ? 1 : 0,
      currentActor().userId,
    );
  return Number(result.lastInsertRowid);
}

export function findServiceClosingById(db: Db, id: number): ServiceClosingRow | undefined {
  return db.prepare("SELECT * FROM service_closings WHERE id = ?").get(id) as ServiceClosingRow | undefined;
}

export function listServiceClosings(db: Db, limit: number, offset: number): { items: ServiceClosingRow[]; total: number } {
  const total = (db.prepare("SELECT COUNT(*) AS n FROM service_closings").get() as { n: number }).n;
  const items = db
    .prepare("SELECT * FROM service_closings ORDER BY closing_date DESC, id DESC LIMIT ? OFFSET ?")
    .all(limit, offset) as ServiceClosingRow[];
  return { items, total };
}

export function listUnreviewedServiceClosings(db: Db): ServiceClosingRow[] {
  return db
    .prepare("SELECT * FROM service_closings WHERE reviewed_at IS NULL AND net < 0 ORDER BY closed_at DESC, id DESC")
    .all() as ServiceClosingRow[];
}

export function markServiceReviewed(db: Db, id: number): boolean {
  return (
    db.prepare("UPDATE service_closings SET reviewed_at = datetime('now') WHERE id = ? AND reviewed_at IS NULL").run(id)
      .changes === 1
  );
}

export function listClosingsOfService(db: Db, serviceClosingId: number): ClosingRow[] {
  return db
    .prepare(`${CLOSING_SELECT} WHERE dc.service_closing_id = ? ORDER BY dc.id`)
    .all(serviceClosingId) as ClosingRow[];
}

// ───────── main-safe counts (0020) ─────────
export function hasAnySafeCount(db: Db, accountId: number): boolean {
  return db.prepare("SELECT 1 FROM safe_counts WHERE account_id = ? LIMIT 1").get(accountId) !== undefined;
}

export function lastSafeCount(db: Db, accountId: number): SafeCountRow | undefined {
  return db
    .prepare("SELECT * FROM safe_counts WHERE account_id = ? ORDER BY counted_at DESC, id DESC LIMIT 1")
    .get(accountId) as SafeCountRow | undefined;
}

export function insertSafeCount(
  db: Db,
  input: {
    accountId: number;
    date: string;
    expected: number;
    actual: number;
    difference: number;
    notes: string | null;
    isOpening: boolean;
    denominations: string | null;
  },
): number {
  const result = db
    .prepare(
      `INSERT INTO safe_counts(account_id, counted_date, expected_cash, actual_cash, difference, notes,
                               counted_by_owner, is_opening, denominations)
       VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`,
    )
    .run(
      input.accountId,
      input.date,
      input.expected,
      input.actual,
      input.difference,
      input.notes,
      input.isOpening ? 1 : 0,
      input.denominations,
    );
  return Number(result.lastInsertRowid);
}

export function setSafeCountAdjustment(db: Db, id: number, txId: number): void {
  db.prepare("UPDATE safe_counts SET adjustment_tx_id = ? WHERE id = ?").run(txId, id);
}

// ───────── numbered deposit slips (0020) ─────────
/** Caller must be inside the deposit transaction: no slip without both transfer rows, no number gap. */
export function nextDepositNumber(db: Db): number {
  const result = db
    .prepare("UPDATE counters SET last_value = last_value + 1 WHERE name = 'deposit'")
    .run();
  if (result.changes !== 1) throw new Error("deposit counter is missing");
  return (
    db.prepare("SELECT last_value FROM counters WHERE name = 'deposit'").get() as { last_value: number }
  ).last_value;
}

export function insertDeposit(
  db: Db,
  input: { number: number; from: string; amount: number; outTxId: number; inTxId: number; note: string | null },
): number {
  const result = db
    .prepare(
      `INSERT INTO cash_deposits(number, from_account, amount, out_tx_id, in_tx_id, note, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      input.number,
      input.from,
      input.amount,
      input.outTxId,
      input.inTxId,
      input.note,
      currentActor().userId,
    );
  return Number(result.lastInsertRowid);
}

export function listDeposits(db: Db, limit: number, offset: number): { items: DepositRow[]; total: number } {
  const total = (db.prepare("SELECT COUNT(*) AS n FROM cash_deposits").get() as { n: number }).n;
  const items = db
    .prepare("SELECT * FROM cash_deposits ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?")
    .all(limit, offset) as DepositRow[];
  return { items, total };
}

/** Deposits since the last count (all of them if never counted), for tracing a main-safe difference. */
export function depositSummarySince(db: Db, since: string | null): { count: number; total: number } {
  const row = db
    .prepare(
      `SELECT COUNT(*) AS n, COALESCE(SUM(amount), 0) AS total FROM cash_deposits
       WHERE ? IS NULL OR datetime(created_at) > datetime(?)`,
    )
    .get(since, since ?? "") as { n: number; total: number };
  return { count: row.n, total: row.total };
}
