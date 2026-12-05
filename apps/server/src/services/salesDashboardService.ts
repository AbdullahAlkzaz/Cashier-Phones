import type { Db } from "../db/index.js";
import { cairoDate } from "./cairoTime.js";
import * as repo from "../repositories/salesDashboardRepository.js";
import { getPaymentMethods } from "./accountsService.js";
import { getCategories } from "./inventoryService.js";

export interface DashboardInput {
  search: string;
  date_from?: string;
  date_to?: string;
  kind?: "products" | "phones" | "mixed";
  category_id?: number;
  has_phone?: boolean;
  payment_method?: string;
  seller_id?: number;
  payment_status?: "paid" | "partial" | "unpaid";
  return_filter?: "all" | "none" | "has_return";
  page: number;
  page_size: number;
}

/**
 * Read-only sales dashboard. A non-owner sees only own invoices from today in
 * Cairo; month cards and the seller filter are omitted by the caller. No money,
 * sale, return or printing behaviour is changed.
 */
export function scopeFor(db: Db, ctx: { isOwner: boolean; userId?: number | null; now?: number }) {
  const today = cairoDate(new Date(ctx.now ?? Date.now()));
  if (ctx.isOwner) return { staffUserId: undefined as number | null | undefined, today };
  return { staffUserId: ctx.userId ?? null, today };
}

/** Read-only option sources: the same account/category services used by Accounts and Inventory. */
export function getDashboardFilters(db: Db) {
  return {
    payment_methods: getPaymentMethods(db, "shop"),
    categories: getCategories(db, ""),
  };
}

function monthRange(today: string): { from: string; to: string } {
  const [year, month] = today.split("-").map(Number) as [number, number];
  const last = new Date(Date.UTC(year!, month!, 0)).getUTCDate();
  const m = String(month).padStart(2, "0");
  return { from: `${year}-${m}-01`, to: `${year}-${m}-${String(last).padStart(2, "0")}` };
}

export function getSalesDashboard(
  db: Db,
  input: DashboardInput,
  scope: repo.DashboardScope,
) {
  const result = repo.listSalesDashboard(db, {
    ...input,
    ...scope,
    dateFrom: input.date_from,
    dateTo: input.date_to,
    returnFilter: input.return_filter,
    paymentMethod: input.payment_method,
    sellerId: input.seller_id,
    paymentStatus: input.payment_status,
    categoryId: input.category_id,
    hasPhone: input.has_phone,
    pageSize: input.page_size,
  });
  return {
    ...result,
    items: result.items.map((row) => {
      const paid = Number(row.paid ?? 0);
      const returnedDebt = Number(row.returned_debt ?? 0);
      const total = Number(row.total ?? 0);
      const remaining = Math.max(0, total - paid - returnedDebt);
      // (sales − returns) − (cost − returned cost); every sum is an independent subquery.
      const cost = Number(row.product_cost ?? 0) + Number(row.phone_cost ?? 0);
      const returnedCost = Number(row.returned_cost ?? 0);
      const profit = Math.round(
        total -
          Number(row.returned_total ?? 0) -
          (cost - returnedCost),
      );
      return {
        ...row,
        remaining,
        payment_status: remaining <= 0 ? "paid" : paid > 0 ? "partial" : "unpaid",
        profit,
      };
    }),
  };
}

export function getSalesDashboardReturns(
  db: Db,
  input: { search: string; date_from?: string; date_to?: string; page: number; page_size: number },
  scope: repo.DashboardScope,
) {
  return repo.listSaleReturnsDashboard(db, {
    search: input.search,
    dateFrom: input.date_from,
    dateTo: input.date_to,
    page: input.page,
    pageSize: input.page_size,
    ...scope,
  });
}

export function getSalesDashboardSummary(
  db: Db,
  scope: repo.DashboardScope,
  now: number = Date.now(),
) {
  const today = scope.today ?? cairoDate(new Date(now));
  const { from, to } = monthRange(today);
  const raw = repo.salesOverview(db, from, to, today, scope);
  const monthProfit = Math.round(
    Number(raw.month_sales ?? 0) -
      Number(raw.month_returns ?? 0) -
      (Number(raw.month_cost ?? 0) - Number(raw.month_return_cost ?? 0)),
  );
  const owner = scope.staffUserId === undefined || scope.staffUserId === null;
  return {
    day_sales: Number(raw.day_sales ?? 0),
    day_count: Number(raw.day_count ?? 0),
    month_sales: owner ? Number(raw.month_sales ?? 0) : 0,
    month_profit: owner ? monthProfit : 0,
    month_returns: owner ? Number(raw.month_returns ?? 0) : 0,
    month_unpaid: owner ? Number(raw.month_unpaid ?? 0) : 0,
    customer_due: owner ? Number(raw.customer_due ?? 0) : 0,
  };
}

export function getSellers(db: Db) {
  return repo.listSellers(db);
}
