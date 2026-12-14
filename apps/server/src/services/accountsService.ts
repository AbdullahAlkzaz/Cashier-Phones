import type {
  activityQuerySchema,
  adjustmentCreateSchema,
  channelCreateSchema,
  channelUpdateSchema,
  closingCreateSchema,
  closingListSchema,
  drawerDepositSchema,
  expenseCreateSchema,
  ledgerQuerySchema,
  mainSafeCountSchema,
  myExpensesQuerySchema,
  serviceClosingSchema,
  statementQuerySchema,
  transferCreateSchema,
} from "@cashier/shared";
import {
  cashCountTotalV2,
  channelIdentifierError,
  isCashVariance,
  isStaffExpenseCategory,
  normalizeChannelIdentifier,
  profitAffectingCategory,
} from "@cashier/shared";
import type { z } from "zod";
import type { Db } from "../db/index.js";
import { AppError } from "../errors.js";
import * as repo from "../repositories/accountsRepository.js";
import * as allocationsRepo from "../repositories/paymentAllocationsRepository.js";
import * as repairsRepo from "../repositories/repairsRepository.js";
import { audit } from "./auditService.js";
import { currentActor } from "./actorContext.js";
import { cairoDate, cairoDayRange } from "./cairoTime.js";
import { drawerShortWarning, type PaymentWarning } from "./paymentsService.js";

type Input<T extends z.ZodType> = z.output<T>;
export interface Ctx {
  deviceName?: string | undefined;
}

const E = {
  accountMissing: () => new AppError(400, "ACCOUNT_MISSING", "الخزنة غير صحيحة"),
  noDailyClosing: () => new AppError(409, "NO_DAILY_CLOSING", "هذه الخزنة لا تُقفل يومياً"),
  sameAccount: () => new AppError(400, "TRANSFER_SAME_ACCOUNT", "اختر حسابين مختلفين للتحويل"),
  accountInactive: () => new AppError(409, "ACCOUNT_INACTIVE", "هذا الحساب معطل"),
  categoryNotFound: () => new AppError(404, "EXPENSE_CATEGORY_NOT_FOUND", "تصنيف المصروف غير موجود"),
  closingDone: () => new AppError(409, "CLOSING_ALREADY_DONE", "تم تقفيل هذه الخزنة اليوم بالفعل"),
  closingStale: () => new AppError(409, "CLOSING_STALE", "تغيّرت حركات الحساب بعد فتح الشاشة. حدّث الصفحة وراجع العد ثم أعد التقفيل."),
  reasonRequired: () => new AppError(400, "CLOSING_REASON_REQUIRED", "في عجز في الخزنة. اكتب سبب العجز قبل التقفيل"),
  closingNotFound: () => new AppError(404, "CLOSING_NOT_FOUND", "التقفيل غير موجود"),
  ownerRequired: () => new AppError(403, "OWNER_REQUIRED", "هذا الإجراء للمالك فقط"),
  ownerOnlyOperation: () =>
    new AppError(403, "OWNER_ONLY_OPERATION", "هذا الإجراء للمالك فقط"),
  staffCategory: () =>
    new AppError(403, "EXPENSE_CATEGORY_OWNER_ONLY", "هذا التصنيف للمالك فقط"),
  useServiceClosing: () =>
    new AppError(409, "USE_SERVICE_CLOSING", "حسابات الخدمات بتتقفل من تقفيل الخدمات"),
  noServiceAccounts: () => new AppError(409, "NO_SERVICE_ACCOUNTS", "لا توجد حسابات خدمات مفعّلة"),
  serviceEntriesInvalid: () =>
    new AppError(400, "SERVICE_ENTRIES_INVALID", "بيانات تقفيل الخدمات غير صحيحة أو فيها حساب مكرر"),
  serviceEntryMissing: (name: string) =>
    new AppError(400, "SERVICE_ENTRY_MISSING", `أدخل الرصيد الفعلي لـ ${name}`),
  serviceReasonRequired: () =>
    new AppError(400, "SERVICE_REASON_REQUIRED", "إجمالي الخدمات بالسالب (عجز). اكتب السبب قبل التقفيل"),
  serviceClosingNotFound: () => new AppError(404, "SERVICE_CLOSING_NOT_FOUND", "تقفيل الخدمات غير موجود"),
  channelExists: () => new AppError(409, "CHANNEL_EXISTS", "هذا الرقم مسجل من قبل"),
  channelBadIdentifier: (type: "wallet" | "instapay", value: string) =>
    new AppError(400, "CHANNEL_IDENTIFIER_INVALID", channelIdentifierError(type, value) ?? "تأكد من صيغة الرقم أو العنوان"),
  channelActivateInstead: (code: string) =>
    new AppError(
      409,
      "CHANNEL_ACTIVATE_INSTEAD",
      "الرقم موجود على محفظة معطلة — أعد تفعيلها بدلاً من الإضافة",
      { code },
    ),
  depositExceeds: () =>
    new AppError(409, "DEPOSIT_EXCEEDS_DRAWER", "المبلغ أكبر من المتوفر في الدرج"),
  notChannel: () => new AppError(409, "NOT_A_CHANNEL", "هذا الحساب لا يمكن تعديله من هنا"),
  balanceNotZero: () =>
    new AppError(409, "BALANCE_NOT_ZERO", "رصيد الحساب لازم يكون صفر قبل تعطيله. سوّي الرصيد أو حوّله أولاً"),
};

/** Expenses in this category are posted as kind 'salary' (the schema has a separate kind for it). */
const SALARY_CATEGORY = "مرتبات";

/** Shared by daily closings and main-safe counts: the first count is an opening balance. */
function varianceRefType(difference: number, isOpening: boolean): string {
  return isOpening ? "opening_balance" : difference < 0 ? "cash_shortage" : "cash_surplus";
}

function account(db: Db, code: string): repo.AccountRow {
  const row = repo.findAccount(db, code);
  if (!row) throw E.accountMissing();
  return row;
}
function activeAccount(db: Db, code: string): repo.AccountRow {
  const row = account(db, code);
  if (row.is_active !== 1) throw E.accountInactive();
  return row;
}

/** Cash boxes keep their own business; a wallet payment says which business it belongs to (default: shop). */
function unitFor(acc: repo.AccountRow, requested?: "shop" | "repair" | undefined): repo.BusinessUnit {
  if (acc.code === "shop" || acc.code === "repair") return acc.code;
  if (acc.code === "services") return "service";
  return requested ?? "shop";
}

export interface ClosingView {
  id: number;
  account: string;
  account_name: string;
  closing_date: string;
  expected_cash: number | null;
  actual_cash: number;
  difference: number | null;
  result: "balanced" | "shortage" | "surplus" | null;
  notes: string | null;
  closed_at: string;
  closed_by_owner: boolean;
  reviewed_at: string | null;
  denominations: unknown;
  voided_at: string | null;
}

function parseDenominations(raw: string | null): unknown {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
}

const toView = (c: repo.ClosingRow, includeSensitive: boolean): ClosingView => ({
  id: c.id,
  account: c.account_code,
  account_name: c.account_name,
  closing_date: c.closing_date,
  expected_cash: includeSensitive ? c.expected_cash : null,
  actual_cash: c.actual_cash,
  difference: includeSensitive ? c.difference : null,
  result: includeSensitive ? (c.difference === 0 ? "balanced" : c.difference < 0 ? "shortage" : "surplus") : null,
  notes: c.notes,
  closed_at: c.closed_at,
  closed_by_owner: c.closed_by_owner === 1,
  reviewed_at: c.reviewed_at,
  denominations: parseDenominations(c.denominations),
  voided_at: c.voided_at,
});

export interface ServiceClosingView {
  id: number;
  closing_date: string;
  /** Sum of the per-account movements (opening rows excluded): > 0 fee profit, < 0 shortage. */
  net: number;
  result: "profit" | "shortage" | "balanced";
  notes: string | null;
  closed_at: string;
  closed_by_owner: boolean;
  reviewed_at: string | null;
  accounts: Array<{
    account: string;
    account_name: string;
    type: repo.AccountType;
    identifier: string | null;
    expected: number;
    actual: number;
    movement: number;
    is_opening: boolean;
  }>;
}

function serviceView(db: Db, row: repo.ServiceClosingRow): ServiceClosingView {
  return {
    id: row.id,
    closing_date: row.closing_date,
    net: row.net,
    result: row.net === 0 ? "balanced" : row.net > 0 ? "profit" : "shortage",
    notes: row.notes,
    closed_at: row.closed_at,
    closed_by_owner: row.closed_by_owner === 1,
    reviewed_at: row.reviewed_at,
    accounts: repo.listClosingsOfService(db, row.id).map((c) => ({
      account: c.account_code,
      account_name: c.account_name,
      type: c.account_type,
      identifier: c.account_identifier,
      expected: c.expected_cash,
      actual: c.actual_cash,
      movement: c.difference,
      is_opening: c.is_opening === 1,
    })),
  };
}

// ───────── balances & ledger (owner) ─────────
export interface AccountView {
  code: string;
  name: string;
  type: repo.AccountType;
  identifier: string | null;
  brand: string | null;
  holder_name: string | null;
  is_active: boolean;
  is_service: boolean;
  closes_daily: boolean;
  /** Code of the parent box (the main cash box), or null for the root. */
  parent: string | null;
  balance: number;
}

const accountView = (db: Db, a: repo.AccountRow): AccountView => ({
  code: a.code,
  name: a.name,
  type: a.type,
  identifier: a.identifier,
  brand: a.brand,
  holder_name: a.holder_name ?? null,
  is_active: a.is_active === 1,
  is_service: a.is_service === 1,
  closes_daily: a.closes_daily === 1,
  parent: a.parent_id === null ? null : (repo.listAccounts(db).find((p) => p.id === a.parent_id)?.code ?? null),
  balance: repo.balanceOf(db, a.id),
});

export function getAccounts(db: Db): AccountView[] {
  return repo.listAccounts(db).map((a) => accountView(db, a));
}

export interface DepositView {
  number: number;
  from: string;
  amount: number;
  out_tx_id: number;
  in_tx_id: number;
  note: string | null;
  created_at: string;
}
const depositView = (d: repo.DepositRow): DepositView => ({
  number: d.number,
  from: d.from_account,
  amount: d.amount,
  out_tx_id: d.out_tx_id,
  in_tx_id: d.in_tx_id,
  note: d.note,
  created_at: d.created_at,
});

export interface SafeCountView {
  id: number;
  expected_cash: number;
  actual_cash: number;
  difference: number;
  result: "balanced" | "shortage" | "surplus";
  is_opening: boolean;
  notes: string | null;
  denominations: unknown;
  counted_at: string;
  counted_by_owner: boolean;
}
const safeCountView = (row: repo.SafeCountRow): SafeCountView => ({
  id: row.id,
  expected_cash: row.expected_cash,
  actual_cash: row.actual_cash,
  difference: row.difference,
  result: row.difference === 0 ? "balanced" : row.difference < 0 ? "shortage" : "surplus",
  is_opening: row.is_opening === 1,
  notes: row.notes,
  denominations: parseDenominations(row.denominations),
  counted_at: row.counted_at,
  counted_by_owner: row.counted_by_owner === 1,
});

/**
 * Owner-only main-safe count (0020). The first count sets the opening balance: no shortage alert
 * and no reason required. Later counts post a cash_shortage / cash_surplus adjustment so the
 * balance stays equal to the sum of transactions. Multiple counts per day are allowed.
 */
export function countMainSafe(
  db: Db,
  input: Input<typeof mainSafeCountSchema>,
  ctx: Ctx & { isOwner: boolean; now?: Date },
): SafeCountView {
  if (!ctx.isOwner) throw E.ownerRequired();
  return db.transaction(() => {
    const acc = activeAccount(db, "main");
    const date = cairoDate(ctx.now);
    const isOpening = !repo.hasAnySafeCount(db, acc.id);
    const expected = repo.balanceOf(db, acc.id);
    const actual = "denominations" in input ? cashCountTotalV2(input.denominations) : input.actual_cash;
    const difference = actual - expected;
    if (difference < 0 && !input.reason && !isOpening) throw E.reasonRequired();

    const id = repo.insertSafeCount(db, {
      accountId: acc.id,
      date,
      expected,
      actual,
      difference,
      notes: input.reason ?? null,
      isOpening,
      denominations: "denominations" in input ? JSON.stringify(input.denominations) : null,
    });
    if (difference !== 0) {
      const refType = varianceRefType(difference, isOpening);
      const txId = repo.insertTransaction(db, {
        accountId: acc.id,
        direction: difference < 0 ? "out" : "in",
        amount: Math.abs(difference),
        kind: "adjustment",
        refType,
        refId: id,
        description: isOpening
          ? `رصيد افتتاحي ${acc.name} ${date}`
          : `${difference < 0 ? "عجز" : "زيادة"} جرد ${date}${input.reason ? `: ${input.reason}` : ""}`,
        businessUnit: "shop",
      });
      repo.setSafeCountAdjustment(db, id, txId);
    }
    audit(db, {
      action: isOpening ? "safe_count.opening" : difference === 0 ? "safe_count.balanced" : "safe_count.difference",
      deviceName: ctx.deviceName,
      entity: "safe_count",
      entityId: id,
      after: {
        account: acc.code,
        date,
        expected_cash: expected,
        actual_cash: actual,
        difference,
        reason: input.reason ?? null,
        is_opening: isOpening,
        denominations: "denominations" in input ? input.denominations : null,
      },
    });
    return safeCountView(db.prepare("SELECT * FROM safe_counts WHERE id = ?").get(id) as repo.SafeCountRow);
  })();
}

export function listDeposits(db: Db, q: Input<typeof closingListSchema>) {
  const { items, total } = repo.listDeposits(db, q.pageSize, (q.page - 1) * q.pageSize);
  return { items: items.map(depositView), total, page: q.page, pageSize: q.pageSize };
}

export function getLedger(db: Db, code: string, q: Input<typeof ledgerQuerySchema>) {
  const acc = account(db, code);
  const { items, total } = repo.listLedger(db, {
    accountId: acc.id,
    kind: q.kind,
    fromUtc: q.from ? cairoDayRange(q.from).from : undefined,
    toUtc: q.to ? cairoDayRange(q.to).to : undefined,
    limit: q.pageSize,
    offset: (q.page - 1) * q.pageSize,
  });
  return { items, total, page: q.page, pageSize: q.pageSize, balance: repo.balanceOf(db, acc.id) };
}

/** Live feed for the cashbox table. The account filter is validated, not trusted from the UI. */
export function getActivity(db: Db, q: Input<typeof activityQuerySchema>) {
  if (q.account) account(db, q.account);
  return {
    items: repo.listActivity(db, {
      limit: q.limit,
      afterId: q.after_id,
      accountCode: q.account,
    }),
  };
}

/**
 * Daily statement of one account: opening, what moved (by business and reason), closing.
 * For a shared wallet it separates sale / repair / expense money from the service movement.
 */
export function getStatement(db: Db, code: string, q: Input<typeof statementQuerySchema>, now?: Date) {
  const acc = account(db, code);
  const date = q.date ?? cairoDate(now);
  const range = cairoDayRange(date);
  return {
    date,
    account: { code: acc.code, name: acc.name, type: acc.type, identifier: acc.identifier },
    opening_balance: repo.balanceOf(db, acc.id, range.from),
    closing_balance: repo.balanceOf(db, acc.id, range.to),
    lines: repo.sumByKindUnit(db, acc.id, range.from, range.to),
  };
}

// ───────── expenses & manual adjustments (owner) ─────────
/**
 * Where a customer payment of this activity may go: its own drawer first, then plain wallets / InstaPay.
 * Open to staff, so it carries no balances. Same rule as postCash.
 */
export function getPaymentMethods(
  db: Db,
  unit: "shop" | "repair",
  options: { includeMain?: boolean; withBalances?: boolean } = {},
) {
  return repo
    .listAccounts(db, { activeOnly: true })
    .filter(
      (a) =>
        a.code === unit ||
        (options.includeMain === true && a.code === "main") ||
        (a.type !== "cash" && a.is_service !== 1),
    )
    .sort(
      (a, b) =>
        Number(b.code === unit) - Number(a.code === unit) ||
        Number(b.code === "main") - Number(a.code === "main"),
    )
    .map((a) => ({
      code: a.code,
      name: a.name,
      type: a.type,
      identifier: a.identifier,
      brand: a.brand,
      holder_name: a.holder_name ?? null,
      ...(options.withBalances === true ? { balance: repo.balanceOf(db, a.id) } : {}),
    }));
}

export function getExpenseCategories(
  db: Db,
  ctx: Ctx & { isOwner?: boolean; isStaff?: boolean } = {},
) {
  const rows = repo.listExpenseCategories(db);
  if (ctx.isOwner === true) return rows;
  // A staff session sees only the two hardcoded ordinary categories, from one shared list.
  if (ctx.isStaff === true) return rows.filter((row) => isStaffExpenseCategory(row.name));
  // Legacy callers (auth_enforced = 0) keep the old rule: no owner draws.
  return rows.filter(profitAffectingCategory);
}

/** Signed-in user's own expenses for the current Cairo day. Never exposes other actors or balances. */
export function getMyExpenses(db: Db, q: Input<typeof myExpensesQuerySchema>) {
  const actor = currentActor();
  if (actor.userId === null)
    return { items: [], count: 0, total_amount: 0, actor_name: null, page: q.page, pageSize: q.pageSize };
  const range = cairoDayRange(cairoDate());
  const result = repo.listMyExpenses(db, {
    userId: actor.userId,
    fromUtc: range.from,
    toUtc: range.to,
    limit: q.pageSize,
    offset: (q.page - 1) * q.pageSize,
  });
  return {
    items: result.items,
    count: result.count,
    total_amount: result.totalAmount,
    actor_name: result.items[0]?.actor_name ?? null,
    page: q.page,
    pageSize: q.pageSize,
  };
}

export function addExpense(
  db: Db,
  input: Input<typeof expenseCreateSchema>,
  ctx: Ctx & { isOwner?: boolean; isStaff?: boolean },
  /** Recurring expenses link the posted cash row back to their definition. */
  ref?: { type: string; id: number },
) {
  return db.transaction(() => {
    const acc = activeAccount(db, input.account);
    const category = repo.findExpenseCategory(db, input.category_id);
    if (!category) throw E.categoryNotFound();
    if (ctx.isStaff === true) {
      if (acc.code !== "shop" && acc.code !== "repair") throw E.ownerOnlyOperation();
      // Recurring stays owner-only; only the shared two category names are allowed.
      if (ref) throw E.ownerOnlyOperation();
      if (!isStaffExpenseCategory(category.name)) throw E.staffCategory();
    }
    if (!profitAffectingCategory(category) && ctx.isOwner !== true) throw E.ownerRequired();
    const description = input.description ?? category.name;
    const unit = unitFor(acc, input.business_unit);
    // A4: warn, do not block, when the expense leaves the account short.
    const warning = drawerShortWarning(db, acc, input.amount);
    const id = repo.insertTransaction(db, {
      accountId: acc.id,
      direction: "out",
      amount: input.amount,
      kind: category.name === SALARY_CATEGORY ? "salary" : "expense",
      expenseCategoryId: category.id,
      refType: ref?.type ?? "expense",
      refId: ref?.id ?? null,
      description,
      businessUnit: unit,
    });
    audit(db, {
      action: "expense.create",
      deviceName: ctx.deviceName,
      after: {
        transaction_id: id,
        account: acc.code,
        business_unit: unit,
        category: category.name,
        amount: input.amount,
        description,
      },
    });
    return { id, balance: repo.balanceOf(db, acc.id), ...(warning ? { warning } : {}) };
  })();
}

export function addAdjustment(db: Db, input: Input<typeof adjustmentCreateSchema>, ctx: Ctx) {
  return db.transaction(() => {
    const acc = activeAccount(db, input.account);
    const unit = unitFor(acc, input.business_unit);
    const id = repo.insertTransaction(db, {
      accountId: acc.id,
      direction: input.direction,
      amount: input.amount,
      kind: "adjustment",
      refType: "manual",
      description: `تسوية يدوية: ${input.reason}`,
      businessUnit: unit,
    });
    audit(db, {
      action: "account.adjustment",
      deviceName: ctx.deviceName,
      after: {
        transaction_id: id,
        account: acc.code,
        business_unit: unit,
        direction: input.direction,
        amount: input.amount,
        reason: input.reason,
      },
    });
    return { id, balance: repo.balanceOf(db, acc.id) };
  })();
}

/** Moves money between two accounts (e.g. drawer -> main safe, main safe -> service box). Net effect on profit is zero. */
export function addTransfer(db: Db, input: Input<typeof transferCreateSchema>, ctx: Ctx) {
  return db.transaction(() => {
    if (input.from === input.to) throw E.sameAccount();
    const from = activeAccount(db, input.from);
    const to = activeAccount(db, input.to);
    const note = input.note ? `: ${input.note}` : "";
    // Warn (never block) when the source account would go negative.
    const warning: PaymentWarning | undefined = drawerShortWarning(db, from, input.amount);
    const outId = repo.insertTransaction(db, {
      accountId: from.id,
      direction: "out",
      amount: input.amount,
      kind: "transfer",
      refType: "account_transfer",
      description: `تحويل إلى ${to.name}${note}`,
      businessUnit: unitFor(from),
    });
    const inId = repo.insertTransaction(db, {
      accountId: to.id,
      direction: "in",
      amount: input.amount,
      kind: "transfer",
      refType: "account_transfer",
      refId: outId,
      description: `تحويل من ${from.name}${note}`,
      businessUnit: unitFor(to),
    });
    repo.setTransactionRef(db, outId, "account_transfer", inId);
    audit(db, {
      action: "account.transfer",
      deviceName: ctx.deviceName,
      after: { from: from.code, to: to.code, amount: input.amount, note: input.note ?? null, out_tx: outId, in_tx: inId },
    });
    return {
      from: { code: from.code, balance: repo.balanceOf(db, from.id) },
      to: { code: to.code, balance: repo.balanceOf(db, to.id) },
      out_tx_id: outId,
      in_tx_id: inId,
      ...(warning ? { warning } : {}),
    };
  })();
}

/**
 * Staff hand-over of drawer cash to the main safe. One direction only (drawer -> main); the reverse,
 * and every other transfer, stays owner-only. Never returns balances: staff must not see them.
 */
type DrawerDepositInput = {
  from: "shop" | "repair" | "services";
  amount: number;
  note?: string | undefined;
};

export function addDrawerDeposit(db: Db, input: DrawerDepositInput, ctx: Ctx & { isOwner?: boolean }) {
  if (input.from === "services" && ctx.isOwner !== true) throw E.ownerRequired();
  return db.transaction(() => {
    const from = activeAccount(db, input.from);
    activeAccount(db, "main");
    if (input.amount > repo.balanceOf(db, from.id)) throw E.depositExceeds();
    const transfer = addTransfer(db, { from: input.from, to: "main", amount: input.amount, note: input.note }, ctx);
    // Number + slip + both movements are written in this one transaction.
    const number = repo.nextDepositNumber(db);
    repo.insertDeposit(db, {
      number,
      from: from.code,
      amount: input.amount,
      outTxId: transfer.out_tx_id,
      inTxId: transfer.in_tx_id,
      note: input.note ?? null,
    });
    audit(db, {
      action: "deposit.create",
      deviceName: ctx.deviceName,
      entity: "cash_deposit",
      entityId: number,
      after: { number, from: from.code, to: "main", amount: input.amount, note: input.note ?? null },
    });
    // No balances here: staff must never learn the main safe's balance.
    return { from: from.code, to: "main", amount: input.amount, number };
  })();
}

// ───────── payment channels (owner) ─────────
export function createChannel(db: Db, input: Input<typeof channelCreateSchema>, ctx: Ctx): AccountView {
  return db.transaction(() => {
    // The stored identifier is always the normalized one (wallet = Egyptian mobile, instapay = phone or address).
    const identifier = normalizeChannelIdentifier(input.type, input.identifier);
    if (!identifier) throw E.channelBadIdentifier(input.type, input.identifier);
    const dup = repo.findChannelByIdentifier(db, input.type, identifier);
    if (dup) {
      // The number belongs to a disabled wallet — reactivation is the better option than adding a new one.
      if (dup.is_active === 1) throw E.channelExists();
      throw E.channelActivateInstead(dup.code);
    }
    const holderName = input.holder_name?.trim() || null;
    const id = repo.insertChannel(db, {
      type: input.type,
      name: input.name,
      identifier,
      isService: input.is_service,
      brand: input.brand ?? null,
      holder_name: holderName,
    });
    const code = `${input.type}_${id}`;
    repo.setAccountCode(db, id, code);
    // Opening balance: one adjustment transaction (direction in) in the same transaction.
    const openingBalance = input.opening_balance ?? 0;
    if (openingBalance > 0) {
      repo.insertTransaction(db, {
        accountId: id,
        direction: "in",
        amount: openingBalance,
        kind: "adjustment",
        refType: "opening_balance",
        refId: id,
        description: `رصيد افتتاحي ${input.name}`,
        businessUnit: input.is_service ? "service" : "shop",
      });
      audit(db, {
        action: "channel.opening_balance",
        deviceName: ctx.deviceName,
        after: { code, account: input.name, amount: openingBalance, business_unit: input.is_service ? "service" : "shop" },
      });
    }
    audit(db, {
      action: "channel.create",
      deviceName: ctx.deviceName,
      after: { code, type: input.type, name: input.name, identifier, is_service: input.is_service, brand: input.brand ?? null, holder_name: holderName, opening_balance: openingBalance },
    });
    return accountView(db, account(db, code));
  })();
}

export function updateChannel(db: Db, code: string, input: Input<typeof channelUpdateSchema>, ctx: Ctx): AccountView {
  return db.transaction(() => {
    const acc = account(db, code);
    // The cash boxes (shop / repair / services) are fixed; only wallets and InstaPay accounts are managed.
    if (acc.type === "cash") throw E.notChannel();
    // The stored identifier is always the normalized one (wallet = Egyptian mobile, instapay = phone or address).
    let identifier: string | undefined;
    if (input.identifier !== undefined) {
      const normalized = normalizeChannelIdentifier(acc.type, input.identifier);
      if (!normalized) throw E.channelBadIdentifier(acc.type, input.identifier);
      if (repo.findChannelByIdentifier(db, acc.type, normalized, acc.id)) throw E.channelExists();
      identifier = normalized;
    }
    // Hiding an account that still holds money would hide money from every closing.
    if (input.is_active === false && acc.is_active === 1 && repo.balanceOf(db, acc.id) !== 0)
      throw E.balanceNotZero();
    const holderName = input.holder_name === undefined ? undefined : (input.holder_name?.trim() || null);
    if (input.holder_name !== undefined && holderName !== (acc.holder_name ?? null)) {
      audit(db, {
        action: "channel.update_holder_name",
        deviceName: ctx.deviceName,
        before: { account: acc.code, holder_name: acc.holder_name ?? null },
        after: { account: acc.code, holder_name: holderName },
      });
    }
    repo.updateChannel(db, acc.id, {
      name: input.name,
      identifier,
      isActive: input.is_active,
      isService: input.is_service,
      brand: input.brand,
      holder_name: holderName,
    });
    audit(db, {
      action: "channel.update",
      deviceName: ctx.deviceName,
      before: { name: acc.name, identifier: acc.identifier, is_active: acc.is_active === 1, is_service: acc.is_service === 1, brand: acc.brand, holder_name: acc.holder_name ?? null },
      after: { ...input, identifier, holder_name: holderName },
    });
    return accountView(db, account(db, code));
  })();
}

export function activateChannel(db: Db, code: string, ctx: Ctx): AccountView {
  return db.transaction(() => {
    const acc = account(db, code);
    if (acc.type === "cash") throw E.notChannel();
    // Reject when another ACTIVE account of the same type + identifier exists (duplicate).
    const dup = repo.findActiveChannelByIdentifier(db, acc.type, acc.identifier ?? "", acc.id);
    if (dup) throw E.channelExists();
    if (acc.is_active !== 1) {
      repo.updateChannel(db, acc.id, { isActive: true });
      audit(db, {
        action: "channel.activate",
        deviceName: ctx.deviceName,
        before: { code: acc.code, is_active: 0 },
        after: { code: acc.code, is_active: 1 },
      });
    }
    return accountView(db, account(db, code));
  })();
}

// ───────── daily closing ─────────
function daySummary(db: Db, acc: repo.AccountRow, date: string) {
  const range = cairoDayRange(date);
  const byKind = repo.sumByKind(db, acc.id, range.from, range.to);
  const sum = (dir: "in" | "out") => byKind.filter((r) => r.direction === dir).reduce((n, r) => n + r.total, 0);
  return {
    opening_balance: repo.balanceOf(db, acc.id, range.from),
    total_in: sum("in"),
    total_out: sum("out"),
    by_kind: byKind,
  };
}

/**
 * Staff see only whether each account is closed (blind count): the expected amount stays hidden until
 * they have entered what is really there. The owner also gets the expected amount and the day summary.
 * `accounts` = regular accounts (cash boxes and non-service wallets); `service` = the wallet-service float,
 * which is closed together in one step.
 */
export function getClosingStatus(db: Db, opts: { isOwner: boolean; now?: Date }) {
  const date = cairoDate(opts.now);
  const serviceAccounts = repo.listAccounts(db, { activeOnly: true, service: true }).map((acc) => {
    const closing = repo.findClosing(db, acc.id, date);
    return {
      code: acc.code,
      name: acc.name,
      type: acc.type,
      identifier: acc.identifier,
      closed: closing !== undefined,
      is_first: !repo.hasAnyClosing(db, acc.id),
      closing: closing ? toView(closing, opts.isOwner) : null,
      ...(opts.isOwner && !closing ? { expected_cash: repo.balanceOf(db, acc.id) } : {}),
    };
  });
  return {
    date,
    accounts: repo.listAccounts(db, { activeOnly: true, service: false, dailyOnly: true }).map((acc) => {
      const closing = repo.findClosing(db, acc.id, date);
      return {
        code: acc.code,
        name: acc.name,
        type: acc.type,
        identifier: acc.identifier,
        closed: closing !== undefined,
        last_tx_id: repo.lastTransactionId(db, acc.id),
        closing: closing ? toView(closing, opts.isOwner) : null,
        ...(opts.isOwner && !closing
          ? { expected_cash: repo.balanceOf(db, acc.id), day: daySummary(db, acc, date) }
          : {}),
      };
    }),
    service: {
      accounts: serviceAccounts,
      closed: serviceAccounts.length > 0 && serviceAccounts.every((a) => a.closed),
    },
    // Owner-only: staff must not receive any main-safe number (checked here, not in the UI).
    ...(opts.isOwner
      ? (() => {
          const main = account(db, "main");
          const last = repo.lastSafeCount(db, main.id);
          return {
            main: {
              code: main.code,
              name: main.name,
              balance: repo.balanceOf(db, main.id),
              is_first: last === undefined,
              last_counted_at: last?.counted_at ?? null,
              deposits_since_count: repo.depositSummarySince(db, last?.counted_at ?? null),
            },
            deposits: repo.listDeposits(db, 20, 0).items.map(depositView),
          };
        })()
      : {}),
  };
}

export function createClosing(
  db: Db,
  input: Input<typeof closingCreateSchema>,
  ctx: Ctx & { isOwner: boolean; now?: Date },
): ClosingView {
  return db.transaction(() => {
    const acc = activeAccount(db, input.account);
    if (acc.is_service === 1) throw E.useServiceClosing();
    if (acc.closes_daily !== 1) throw E.noDailyClosing();
    const date = cairoDate(ctx.now);
    if (repo.findClosing(db, acc.id, date)) throw E.closingDone();
    if (repo.lastTransactionId(db, acc.id) !== input.last_tx_id) throw E.closingStale();

    const isOpening = !repo.hasAnyClosing(db, acc.id);
    const expected = repo.balanceOf(db, acc.id);
    const actual = "denominations" in input ? cashCountTotalV2(input.denominations) : input.actual_cash;
    const difference = actual - expected;
    // The first count sets the opening balance: no shortage alert and no reason needed.
    if (difference < 0 && !input.reason && !isOpening) throw E.reasonRequired();
    const refType = varianceRefType(difference, isOpening);

    const closingId = repo.insertClosing(db, {
      accountId: acc.id,
      date,
      expected,
      actual,
      difference,
      notes: input.reason ?? null,
      closedByOwner: ctx.isOwner,
      reviewed: isOpening || difference === 0 || ctx.isOwner,
      isOpening,
      denominations: "denominations" in input ? JSON.stringify(input.denominations) : null,
    });
    if (difference !== 0) {
      // Keeps balance == sum(transactions) == what is really in the drawer / wallet.
      const txId = repo.insertTransaction(db, {
        accountId: acc.id,
        direction: difference < 0 ? "out" : "in",
        amount: Math.abs(difference),
        kind: "adjustment",
        refType,
        refId: closingId,
        description: isOpening
          ? `رصيد افتتاحي ${acc.name} ${date}`
          : `${difference < 0 ? "عجز" : "زيادة"} تقفيل ${date}${input.reason ? `: ${input.reason}` : ""}`,
        businessUnit: unitFor(acc),
      });
      repo.setClosingAdjustment(db, closingId, txId);
    }
    audit(db, {
      action: isOpening
        ? "closing.opening"
        : difference === 0
          ? "closing.create"
          : "closing.difference",
      deviceName: ctx.deviceName,
      after: {
        closing_id: closingId,
        account: acc.code,
        date,
        expected_cash: expected,
        actual_cash: actual,
        difference,
        reason: input.reason ?? null,
        closed_by_owner: ctx.isOwner,
        is_opening: isOpening,
        ref_type: difference === 0 ? null : refType,
        denominations: "denominations" in input ? input.denominations : null,
      },
    });
    return toView(repo.findClosingById(db, closingId)!, ctx.isOwner);
  })();
}

/**
 * Wallet-service closing. Customer cash-in / cash-out operations are NOT recorded one by one: the shop
 * enters, at the end of the day, what is really in the service cash box and in each service wallet.
 * For every account  movement = actual - balance  (balance already contains every recorded sale, repair,
 * expense and transfer), so the movement is pure service activity. The movements cancel each other except
 * for the fees: the net is the day's service profit (or a shortage). The first closing of an account only
 * sets its opening balance and is left out of the net.
 */
export function createServiceClosing(
  db: Db,
  input: Input<typeof serviceClosingSchema>,
  ctx: Ctx & { isOwner: boolean; now?: Date },
): ServiceClosingView {
  return db.transaction(() => {
    const date = cairoDate(ctx.now);
    const active = repo.listAccounts(db, { activeOnly: true, service: true });
    if (!active.length) throw E.noServiceAccounts();
    const pending = active.filter((a) => repo.findClosing(db, a.id, date) === undefined);
    if (!pending.length) throw E.closingDone();

    const entered = new Map<string, number>();
    for (const entry of input.entries) {
      if (entered.has(entry.account)) throw E.serviceEntriesInvalid();
      entered.set(entry.account, entry.actual);
    }
    for (const code of entered.keys()) if (!pending.some((a) => a.code === code)) throw E.serviceEntriesInvalid();

    const rows = pending.map((acc) => {
      const actual = entered.get(acc.code);
      if (actual === undefined) throw E.serviceEntryMissing(acc.name);
      const expected = repo.balanceOf(db, acc.id);
      return { acc, expected, actual, movement: actual - expected, isOpening: !repo.hasAnyClosing(db, acc.id) };
    });
    const net = rows.filter((r) => !r.isOpening).reduce((n, r) => n + r.movement, 0);
    if (net < 0 && !input.reason) throw E.serviceReasonRequired();

    const serviceClosingId = repo.insertServiceClosing(db, {
      date,
      net,
      notes: input.reason ?? null,
      closedByOwner: ctx.isOwner,
      reviewed: net >= 0 || ctx.isOwner,
    });
    for (const r of rows) {
      const closingId = repo.insertClosing(db, {
        accountId: r.acc.id,
        date,
        expected: r.expected,
        actual: r.actual,
        difference: r.movement,
        notes: input.reason ?? null,
        closedByOwner: ctx.isOwner,
        reviewed: true, // alerts for service closings come from service_closings, not from each row
        serviceClosingId,
        isOpening: r.isOpening,
      });
      if (r.movement !== 0) {
        const txId = repo.insertTransaction(db, {
          accountId: r.acc.id,
          direction: r.movement < 0 ? "out" : "in",
          amount: Math.abs(r.movement),
          kind: "adjustment",
          refType: r.isOpening ? "opening_balance" : "service_settlement",
          refId: closingId,
          description: r.isOpening ? `رصيد افتتاحي ${r.acc.name}` : `حركة خدمات ${date}`,
          businessUnit: "service",
        });
        repo.setClosingAdjustment(db, closingId, txId);
      }
    }
    audit(db, {
      action: net === 0 ? "service_closing.create" : net < 0 ? "service_closing.shortage" : "service_closing.profit",
      deviceName: ctx.deviceName,
      after: {
        service_closing_id: serviceClosingId,
        date,
        net,
        reason: input.reason ?? null,
        closed_by_owner: ctx.isOwner,
        accounts: rows.map((r) => ({
          account: r.acc.code,
          expected: r.expected,
          actual: r.actual,
          movement: r.movement,
          opening: r.isOpening,
        })),
      },
    });
    return serviceView(db, repo.findServiceClosingById(db, serviceClosingId)!);
  })();
}

export function listServiceClosings(db: Db, q: Input<typeof closingListSchema>) {
  const { items, total } = repo.listServiceClosings(db, q.pageSize, (q.page - 1) * q.pageSize);
  return { items: items.map((row) => serviceView(db, row)), total, page: q.page, pageSize: q.pageSize };
}

export function reviewServiceClosing(db: Db, id: number, note: string | undefined, ctx: Ctx): ServiceClosingView {
  return db.transaction(() => {
    const row = repo.findServiceClosingById(db, id);
    if (!row) throw E.serviceClosingNotFound();
    if (repo.markServiceReviewed(db, id)) {
      audit(db, {
        action: "service_closing.review",
        deviceName: ctx.deviceName,
        after: { service_closing_id: id, date: row.closing_date, net: row.net, note: note ?? null },
      });
    }
    return serviceView(db, repo.findServiceClosingById(db, id)!);
  })();
}

export function listClosings(db: Db, q: Input<typeof closingListSchema>) {
  const { items, total } = repo.listClosings(db, q.pageSize, (q.page - 1) * q.pageSize);
  return { items: items.map((row) => toView(row, true)), total, page: q.page, pageSize: q.pageSize };
}

/** Closings with a difference that the owner has not looked at yet (closed by staff). */
export function getClosingAlerts(db: Db) {
  const items = repo.listUnreviewed(db).map((row) => toView(row, true));
  const serviceItems = repo.listUnreviewedServiceClosings(db).map((row) => serviceView(db, row));
  return { count: items.length + serviceItems.length, items, service_items: serviceItems };
}

export function reviewClosing(db: Db, id: number, note: string | undefined, ctx: Ctx): ClosingView {
  return db.transaction(() => {
    const closing = repo.findClosingById(db, id);
    if (!closing) throw E.closingNotFound();
    if (repo.markReviewed(db, id)) {
      audit(db, {
        action: "closing.review",
        deviceName: ctx.deviceName,
        after: { closing_id: id, account: closing.account_code, date: closing.closing_date, difference: closing.difference, note: note ?? null },
      });
    }
    return toView(repo.findClosingById(db, id)!, true);
  })();
}

/**
 * Owner-only reopening of a closing. The original rows stay untouched: the adjustment is reversed by an
 * exact paired transaction (`reverses_id`) and the closing is marked void, so the same day can be closed again.
 */
export function reopenClosing(
  db: Db,
  id: number,
  reason: string,
  ctx: Ctx & { isOwner: boolean },
): ClosingView {
  if (!ctx.isOwner) throw E.ownerRequired();
  return db.transaction(() => {
    const closing = repo.findClosingById(db, id);
    if (!closing || closing.voided_at !== null) throw E.closingNotFound();
    let reversingTxId: number | null = null;
    let originalRefType: string | null = null;
    if (closing.adjustment_tx_id !== null) {
      const original = repo.findTransactionById(db, closing.adjustment_tx_id);
      if (!original) throw E.closingNotFound();
      originalRefType = original.ref_type;
      reversingTxId = repo.insertTransaction(db, {
        accountId: original.account_id,
        direction: original.direction === "in" ? "out" : "in",
        amount: original.amount,
        kind: original.kind as "adjustment",
        expenseCategoryId: null,
        refType: original.ref_type,
        refId: original.ref_id,
        description: `عكس تقفيل ${closing.closing_date}`,
        businessUnit: original.business_unit,
        reversesId: original.id,
      });
    }
    repo.voidClosing(db, id);
    audit(db, {
      action: "closing.reopen",
      deviceName: ctx.deviceName,
      entity: "closing",
      entityId: id,
      before: {
        account: closing.account_code,
        date: closing.closing_date,
        difference: closing.difference,
        adjustment_tx_id: closing.adjustment_tx_id,
      },
      after: { reason, reversing_tx_id: reversingTxId, was_cash_variance: isCashVariance(originalRefType) },
    });
    return toView(repo.findClosingById(db, id)!, true);
  })();
}

export interface AccountDebtCustomer {
  id: number;
  name: string;
  phone: string | null;
  remaining: number;
  credit_limit: number | null;
  oldest_doc_date: string | null;
}

export interface AccountDebtsResult {
  customers: { items: AccountDebtCustomer[]; page: number; page_size: number; total: number };
  suppliers: Array<{
    id: number;
    name: string;
    phone: string | null;
    remaining: number;
    oldest_invoice_date: string | null;
    next_due_date: string | null;
  }>;
  /** False for a session that may not see supplier balances (cashier). */
  suppliers_visible: boolean;
  repairs: Array<{
    id: number;
    number: number;
    customer_name: string;
    customer_phone: string;
    /** Agreed price: final when set, otherwise the estimate. */
    final_price: number;
    paid: number;
    remaining: number;
    status: repairsRepo.RepairStatus;
    price_basis: "final" | "estimate";
  }>;
  totals: {
    receivables: number;
    payables: number;
  };
}

export function getAccountsDebts(
  db: Db,
  input: { page: number; pageSize: number; includeSuppliers?: boolean },
): AccountDebtsResult {
  const includeSuppliers = input.includeSuppliers !== false;
  const customers = allocationsRepo.customerDebts(db, {
    limit: input.pageSize,
    offset: (input.page - 1) * input.pageSize,
  });
  const suppliers = includeSuppliers ? allocationsRepo.supplierDebts(db) : [];
  const repairs = repairsRepo.listRepairDebts(db);
  // customerDebts is paginated; total remaining across all pages is needed for the card.
  const allCustomers = allocationsRepo.customerDebts(db, { limit: 100000, offset: 0 });
  const customerAllTotal = allCustomers.items.reduce((sum, row) => sum + row.remaining, 0);
  const repairTotal = repairs.reduce((sum, row) => sum + row.remaining, 0);
  const supplierTotal = suppliers.reduce((sum, row) => sum + row.remaining, 0);
  return {
    customers: {
      items: customers.items as AccountDebtCustomer[],
      page: input.page,
      page_size: input.pageSize,
      total: customers.total,
    },
    suppliers,
    suppliers_visible: includeSuppliers,
    repairs,
    totals: {
      receivables: customerAllTotal + repairTotal,
      payables: supplierTotal,
    },
  };
}

export interface FinancialPosition {
  cash: number;
  stock_cost: number;
  receivables: number;
  payables: number;
  net: number;
}

export function getFinancialPosition(db: Db): FinancialPosition {
  const accounts = repo.listAccounts(db, { activeOnly: true });
  const cash = accounts.reduce((sum, account) => sum + repo.balanceOf(db, account.id), 0);
  const stockCost =
    (db
      .prepare("SELECT COALESCE(SUM(qty_remaining * unit_cost), 0) AS n FROM stock_lots WHERE qty_remaining > 0")
      .get() as { n: number }).n +
    (db.prepare("SELECT COALESCE(SUM(cost_price), 0) AS n FROM phones WHERE status = 'in_stock'").get() as { n: number }).n;
  const customerTotal = allocationsRepo.customerDebts(db, { limit: 100000, offset: 0 }).items.reduce((sum, row) => sum + row.remaining, 0);
  const repairTotal = repairsRepo.listRepairDebts(db).reduce((sum, row) => sum + row.remaining, 0);
  const supplierTotal = allocationsRepo.supplierDebts(db).reduce((sum, row) => sum + row.remaining, 0);
  const receivables = customerTotal + repairTotal;
  const payables = supplierTotal;
  return {
    cash,
    stock_cost: stockCost,
    receivables,
    payables,
    net: cash + stockCost + receivables - payables,
  };
}
