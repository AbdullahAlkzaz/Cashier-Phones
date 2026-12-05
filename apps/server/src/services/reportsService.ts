import { z } from "zod";
import type { Db } from "../db/index.js";
import * as repo from "../repositories/reportsRepository.js";
import * as accountsRepo from "../repositories/accountsRepository.js";
import { cairoDate, cairoDayRange } from "./cairoTime.js";
import { getAccountsDebts, type AccountDebtsResult } from "./accountsService.js";

const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "صيغة التاريخ يجب أن تكون YYYY-MM-DD");

export const periodQuerySchema = z
  .object({
    date_from: isoDay,
    date_to: isoDay,
  })
  .superRefine((value, ctx) => {
    if (value.date_from > value.date_to) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["date_from"],
        message: "تاريخ البداية يجب أن يكون قبل تاريخ النهاية أو مساوياً له",
      });
    }
    const from = Date.parse(`${value.date_from}T00:00:00Z`);
    const to = Date.parse(`${value.date_to}T00:00:00Z`);
    const days = Math.floor((to - from) / 86_400_000) + 1;
    if (days > 366) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["date_to"],
        message: "الفترة لا يمكن أن تتجاوز 366 يوماً",
      });
    }
  });

export type Period = {
  from: string;
  to: string;
  fromUtc: string;
  toUtc: string;
};

/** Validates YYYY-MM-DD bounds and returns Cairo-day UTC range using cairoDayRange only. */
export function resolvePeriod(date_from: string, date_to: string): Period {
  const parsed = periodQuerySchema.parse({ date_from, date_to });
  const from = parsed.date_from;
  const to = parsed.date_to;
  return {
    from,
    to,
    fromUtc: cairoDayRange(from).from,
    toUtc: cairoDayRange(to).to,
  };
}

function monthBounds(year: number, month: number): { from: string; to: string } {
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const m = String(month).padStart(2, "0");
  return { from: `${year}-${m}-01`, to: `${year}-${m}-${String(last).padStart(2, "0")}` };
}

function shiftMonth(year: number, month: number, delta: number): { year: number; month: number } {
  const d = new Date(Date.UTC(year, month - 1 + delta, 1));
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1 };
}

export function getReportsContext(now: Date = new Date()) {
  const today = cairoDate(now);
  const [year, month] = today.split("-").map(Number) as [number, number];
  const current = monthBounds(year, month);
  const prev = shiftMonth(year, month, -1);
  const previous = monthBounds(prev.year, prev.month);
  return {
    today,
    current_month: { ...current },
    previous_month: { ...previous },
  };
}

export interface SalesReportDay {
  date: string;
  invoice_count: number;
  sales_total: number;
  returns_count: number;
  returns_total: number;
  net_total: number;
}

export interface SalesReportSummary {
  invoice_count: number;
  sales_total: number;
  returns_count: number;
  returns_total: number;
  net_total: number;
}

export interface SalesReport {
  period: { from: string; to: string };
  summary: SalesReportSummary;
  days: SalesReportDay[];
}

/**
 * Read-only sales report for one period. Net is the one derived value: sales − returns.
 * No cost or profit field is returned here (that belongs to the profit report).
 */
export function getSalesReport(db: Db, period: Period): SalesReport {
  const raw = repo.salesReport(db, period.from, period.to);
  const summary: SalesReportSummary = {
    ...raw.summary,
    net_total: raw.summary.sales_total - raw.summary.returns_total,
  };
  return {
    period: { from: period.from, to: period.to },
    summary,
    days: raw.days.map((day) => ({
      ...day,
      net_total: day.sales_total - day.returns_total,
    })),
  };
}

export interface ProfitReportDay {
  date: string;
  net_sales: number;
  net_cost: number;
  damaged_cost: number;
  profit: number;
}

export interface ProfitReportSummary {
  net_sales: number;
  net_cost: number;
  damaged_cost: number;
  profit: number;
}

export interface ProfitReport {
  period: { from: string; to: string };
  summary: ProfitReportSummary;
  days: ProfitReportDay[];
}

/**
 * Read-only gross profit for one period. The equation is the dashboard's month profit:
 * (sales − returns) − (sales cost − healthy returned cost). Damaged returns keep their
 * cost (restock = 0), so it is shown as damaged_cost but not subtracted again.
 * No expenses, salaries or repairs.
 */
export function getProfitReport(db: Db, period: Period): ProfitReport {
  const raw = repo.profitReport(db, period.from, period.to);
  const summarize = (row: {
    sales_total: number;
    returns_total: number;
    sales_cost: number;
    return_cost: number;
    damaged_cost: number;
  }): ProfitReportSummary => {
    const net_sales = row.sales_total - row.returns_total;
    const net_cost = row.sales_cost - row.return_cost;
    return {
      net_sales,
      net_cost,
      damaged_cost: row.damaged_cost,
      profit: net_sales - net_cost,
    };
  };
  return {
    period: { from: period.from, to: period.to },
    summary: summarize(raw.summary),
    days: raw.days.map((day) => ({ date: day.date, ...summarize(day) })),
  };
}

export interface InventoryReport {
  summary: {
    active_products: number;
    low_stock_products: number;
    out_of_stock_products: number;
    available_phones: number;
    products_lot_cost: number;
    products_unlotted_cost: number;
    phones_cost: number;
    total_cost: number;
  };
  alerts: {
    items: Array<{
      product_id: number;
      name: string;
      min_qty: number;
      current_qty: number;
      status: "low" | "out";
    }>;
    page: number;
    page_size: number;
    total: number;
  };
  last_stocktake: {
    count_id: number;
    completed_at: string;
    shortage_cost: number;
    surplus_cost: number;
    missing_phones_count: number;
  } | null;
}

export function getInventoryReport(
  db: Db,
  page: number,
  pageSize: number,
): InventoryReport {
  return {
    summary: repo.inventoryReportSummary(db),
    alerts: repo.listInventoryReportAlerts(db, page, pageSize),
    last_stocktake: repo.lastCompletedStockCount(db),
  };
}

export interface PurchasesReportSummary {
  invoice_count: number;
  purchases_total: number;
  returns_count: number;
  returns_total: number;
  net_total: number;
}

export interface PurchasesReportDay extends PurchasesReportSummary {
  date: string;
}

export interface PurchasesReportSupplier extends PurchasesReportSummary {
  supplier_id: number | null;
  supplier_name: string | null;
}

export interface PurchasesReport {
  period: { from: string; to: string };
  summary: PurchasesReportSummary;
  days: PurchasesReportDay[];
  suppliers: PurchasesReportSupplier[];
}

/**
 * Read-only purchases report for one period. Net is the one derived value:
 * purchases − purchase returns. Same definitions as the purchases page cards.
 * The route also requires view.cost, because purchase totals are cost figures.
 */
export function getPurchasesReport(db: Db, period: Period): PurchasesReport {
  const raw = repo.purchasesReport(db, period.from, period.to);
  const withNet = <T extends { purchases_total: number; returns_total: number }>(
    row: T,
  ): T & { net_total: number } => ({
    ...row,
    net_total: row.purchases_total - row.returns_total,
  });
  return {
    period: { from: period.from, to: period.to },
    summary: withNet(raw.summary),
    days: raw.days.map((day) => withNet(day)),
    suppliers: raw.suppliers.map((row) => withNet(row)),
  };
}

export interface DebtsReport {
  customers: AccountDebtsResult["customers"];
  suppliers: AccountDebtsResult["suppliers"];
  suppliers_visible: boolean;
  repairs: AccountDebtsResult["repairs"];
  totals: {
    receivables: number;
    customers: number;
    repairs: number;
    /** null when the session may not see supplier balances. */
    payables: number | null;
    net: number | null;
  };
}

/** Snapshot of debts. Wraps getAccountsDebts so the numbers always match the accounts page. */
export function getDebtsReport(
  db: Db,
  input: { page: number; pageSize: number; includeSuppliers: boolean },
): DebtsReport {
  const r = getAccountsDebts(db, input);
  const repairsTotal = r.repairs.reduce((sum, row) => sum + row.remaining, 0);
  return {
    customers: r.customers,
    suppliers: r.suppliers,
    suppliers_visible: r.suppliers_visible,
    repairs: r.repairs,
    totals: {
      receivables: r.totals.receivables,
      customers: r.totals.receivables - repairsTotal,
      repairs: repairsTotal,
      payables: r.suppliers_visible ? r.totals.payables : null,
      net: r.suppliers_visible ? r.totals.receivables - r.totals.payables : null,
    },
  };
}

export interface RepairsReportDay {
  date: string;
  received: number;
  delivered: number;
  collected_net: number;
}

export interface RepairsReport {
  period: { from: string; to: string };
  summary: {
    received: number;
    ready: number;
    delivered: number;
    cancelled: number;
    deposits_total: number;
    finals_total: number;
    refunds_total: number;
    /** deposits + finals − refunds, by payment date. */
    collected_net: number;
    avg_ready_hours: number | null;
  };
  /** Snapshot at request time, not limited to the period. */
  open_now: { received: number; in_progress: number; ready: number; total: number };
  days: RepairsReportDay[];
}

function parseUtc(text: string): Date | null {
  const iso = /(Z|[+-]\d{2}:\d{2})$/.test(text) ? text : `${text.replace(" ", "T")}Z`;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * Read-only repairs report for one period. Events are bucketed by their own timestamp
 * (received_at, delivered_at, paid_at) on the Cairo calendar day. Money is integer piastres.
 * Repair parts cost and margin are intentionally not included.
 */
export function getRepairsReport(db: Db, period: Period): RepairsReport {
  const rows = repo.repairsReportRows(db, period.fromUtc, period.toUtc);
  const days = new Map<string, RepairsReportDay>();
  const dayOf = (text: string): RepairsReportDay | null => {
    const at = parseUtc(text);
    if (!at) return null;
    const date = cairoDate(at);
    let entry = days.get(date);
    if (!entry) {
      entry = { date, received: 0, delivered: 0, collected_net: 0 };
      days.set(date, entry);
    }
    return entry;
  };

  for (const at of rows.received) {
    const d = dayOf(at);
    if (d) d.received += 1;
  }
  for (const at of rows.delivered) {
    const d = dayOf(at);
    if (d) d.delivered += 1;
  }

  let deposits = 0;
  let finals = 0;
  let refunds = 0;
  for (const p of rows.payments) {
    if (p.type === "deposit") deposits += p.amount;
    else if (p.type === "final") finals += p.amount;
    else refunds += p.amount;
    const d = dayOf(p.paid_at);
    if (d) d.collected_net += p.type === "refund" ? -p.amount : p.amount;
  }

  let readyMs = 0;
  let readyCount = 0;
  for (const r of rows.ready) {
    const a = parseUtc(r.received_at);
    const b = parseUtc(r.ready_at);
    if (!a || !b) continue;
    const ms = b.getTime() - a.getTime();
    if (ms < 0) continue;
    readyMs += ms;
    readyCount += 1;
  }

  return {
    period: { from: period.from, to: period.to },
    summary: {
      received: rows.received.length,
      ready: rows.ready.length,
      delivered: rows.delivered.length,
      cancelled: rows.cancelled.length,
      deposits_total: deposits,
      finals_total: finals,
      refunds_total: refunds,
      collected_net: deposits + finals - refunds,
      avg_ready_hours: readyCount === 0 ? null : Math.round(readyMs / readyCount / 360_000) / 10,
    },
    open_now: {
      ...rows.open,
      total: rows.open.received + rows.open.in_progress + rows.open.ready,
    },
    days: [...days.values()].sort((a, b) => a.date.localeCompare(b.date)),
  };
}

export interface CashReportAccount {
  code: string;
  name: string;
  type: accountsRepo.AccountType;
  identifier: string | null;
  is_active: boolean;
  opening_balance: number;
  total_in: number;
  total_out: number;
  closing_balance: number;
}

export interface CashReportKind {
  kind: string;
  in_total: number;
  in_count: number;
  out_total: number;
  out_count: number;
}

export interface CashReport {
  period: { from: string; to: string };
  accounts: CashReportAccount[];
  by_kind: CashReportKind[];
  totals: {
    opening_balance: number;
    closing_balance: number;
    /** In / out excluding transfers between accounts. */
    external_in: number;
    external_out: number;
    transfers_in: number;
    transfers_out: number;
  };
}

const CASH_ACCOUNT_ORDER: Record<string, number> = { main: 0, shop: 1, repair: 2, services: 3 };

/**
 * Cash report for one period, from the same ledger and the same balanceOf / sumByKind the
 * accounts page uses (see getStatement): opening = balance before the first Cairo day,
 * closing = balance before the end of the last one. Owner only (the route enforces it).
 * Inactive accounts appear only when they hold a balance or moved money.
 */
export function getCashReport(db: Db, period: Period): CashReport {
  const accounts: CashReportAccount[] = [];
  const kinds = new Map<string, CashReportKind>();

  for (const a of accountsRepo.listAccounts(db)) {
    const opening = accountsRepo.balanceOf(db, a.id, period.fromUtc);
    const closing = accountsRepo.balanceOf(db, a.id, period.toUtc);
    const lines = accountsRepo.sumByKind(db, a.id, period.fromUtc, period.toUtc);
    if (a.is_active !== 1 && opening === 0 && closing === 0 && lines.length === 0) continue;

    let totalIn = 0;
    let totalOut = 0;
    for (const line of lines) {
      const entry = kinds.get(line.kind) ?? {
        kind: line.kind,
        in_total: 0,
        in_count: 0,
        out_total: 0,
        out_count: 0,
      };
      if (line.direction === "in") {
        totalIn += line.total;
        entry.in_total += line.total;
        entry.in_count += line.count;
      } else {
        totalOut += line.total;
        entry.out_total += line.total;
        entry.out_count += line.count;
      }
      kinds.set(line.kind, entry);
    }
    accounts.push({
      code: a.code,
      name: a.name,
      type: a.type,
      identifier: a.identifier,
      is_active: a.is_active === 1,
      opening_balance: opening,
      total_in: totalIn,
      total_out: totalOut,
      closing_balance: closing,
    });
  }

  accounts.sort((x, y) => (CASH_ACCOUNT_ORDER[x.code] ?? 4) - (CASH_ACCOUNT_ORDER[y.code] ?? 4));
  const byKind = [...kinds.values()].sort((x, y) => x.kind.localeCompare(y.kind));

  let externalIn = 0;
  let externalOut = 0;
  let transfersIn = 0;
  let transfersOut = 0;
  for (const k of byKind) {
    if (k.kind === "transfer") {
      transfersIn += k.in_total;
      transfersOut += k.out_total;
    } else {
      externalIn += k.in_total;
      externalOut += k.out_total;
    }
  }

  return {
    period: { from: period.from, to: period.to },
    accounts,
    by_kind: byKind,
    totals: {
      opening_balance: accounts.reduce((sum, a) => sum + a.opening_balance, 0),
      closing_balance: accounts.reduce((sum, a) => sum + a.closing_balance, 0),
      external_in: externalIn,
      external_out: externalOut,
      transfers_in: transfersIn,
      transfers_out: transfersOut,
    },
  };
}
