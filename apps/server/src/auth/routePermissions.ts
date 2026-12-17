import type { FastifyInstance } from "fastify";
import { isPermission, type Permission } from "@cashier/shared";

export const PUBLIC = "PUBLIC" as const;
export type RoutePermission = Permission | typeof PUBLIC;

export interface RouteMeta {
  method: string;
  url: string;
  permission?: RoutePermission;
}

/** One explicit entry per live method; HEAD inherits its GET entry. */
const ROUTE_PERMISSIONS: Record<string, RoutePermission> = {
  [`GET /api/v1/health`]: PUBLIC,
  [`POST /api/v1/setup`]: PUBLIC,
  [`GET /api/v1/setup/status`]: PUBLIC,
  [`GET /api/v1/server-info`]: PUBLIC,
  [`POST /api/v1/server-proof`]: PUBLIC,

  [`GET /api/v1/settings`]: "settings.read_minimal",
  [`PUT /api/v1/settings`]: "action.settings.manage",
  [`PUT /api/v1/settings/auto-lock`]: "action.security.manage",
  [`GET /api/v1/settings/remote-url`]: "action.security.manage",
  [`PUT /api/v1/settings/remote-url`]: "action.security.manage",
  [`GET /api/v1/settings/auth-enforced`]: "action.security.manage",
  [`PUT /api/v1/settings/auth-enforced`]: "action.security.manage",
  [`GET /api/v1/settings/logo`]: PUBLIC,
  [`POST /api/v1/settings/logo`]: "action.settings.logo",
  [`DELETE /api/v1/settings/logo`]: "action.settings.logo",

  [`GET /api/v1/suppliers`]: "page.suppliers",
  [`POST /api/v1/suppliers`]: "action.supplier.manage",
  [`GET /api/v1/suppliers/debts`]: "tab.suppliers.account",
  [`PATCH /api/v1/suppliers/:id`]: "action.supplier.manage",
  [`PATCH /api/v1/suppliers/:id/status`]: "action.supplier.manage",
  [`GET /api/v1/suppliers/:id/statement`]: "tab.suppliers.account",
  [`GET /api/v1/suppliers/:id/summary`]: "tab.suppliers.account",
  [`GET /api/v1/suppliers/:id/purchases`]: "tab.suppliers.purchases",
  [`GET /api/v1/suppliers/:id/phones`]: "tab.suppliers.phones",
  [`POST /api/v1/suppliers/:id/payments`]: "action.supplier.pay",
  [`GET /api/v1/suppliers/:id/top-products`]: "tab.suppliers.products",
  [`GET /api/v1/suppliers/:id/schedule`]: "action.supplier.schedule.manage",
  [`POST /api/v1/suppliers/:id/schedule`]: "action.supplier.schedule.manage",
  [`PATCH /api/v1/suppliers/:id/schedule/:scheduleId`]: "action.supplier.schedule.manage",
  [`POST /api/v1/suppliers/:id/schedule/:scheduleId/cancel`]: "action.supplier.schedule.manage",
  [`POST /api/v1/suppliers/:id/schedule/:scheduleId/postpone`]: "action.supplier.schedule.manage",
  [`GET /api/v1/suppliers/schedule/overdue-alert`]: "action.supplier.pay",

  [`GET /api/v1/customers`]: "page.customers",
  [`POST /api/v1/customers`]: "action.customer.manage",
  [`PATCH /api/v1/customers/:id`]: "action.customer.manage",
  [`PATCH /api/v1/customers/:id/status`]: "action.customer.manage",
  [`POST /api/v1/customers/:id/opening`]: "action.customer.manage",
  [`GET /api/v1/customers/:id/summary`]: "page.customers",
  [`GET /api/v1/customers/:id/statement`]: "action.customer.collect",
  [`POST /api/v1/customers/:id/collections`]: "action.customer.collect",
  [`GET /api/v1/customers/debts`]: "action.customer.collect",
  [`GET /api/v1/search`]: "page.home",
  [`POST /api/v1/print/customers/:id/collections/:transactionId`]: "action.customer.collect",

  [`GET /api/v1/sales`]: "page.sales",
  [`GET /api/v1/sales/dashboard`]: "tab.sales.list",
  [`GET /api/v1/sales/dashboard/summary`]: "tab.sales.list",
  [`GET /api/v1/sales/dashboard/returns`]: "tab.sales.list",
  [`GET /api/v1/sales/dashboard/sellers`]: "tab.sales.list",
  [`GET /api/v1/sales/dashboard/filters`]: "tab.sales.list",

  [`GET /api/v1/reports/context`]: "page.reports",
  [`GET /api/v1/reports/sales`]: "tab.reports.sales",
  [`GET /api/v1/reports/profit`]: "tab.reports.profit",
  [`GET /api/v1/reports/purchases`]: "tab.reports.purchases",
  [`GET /api/v1/reports/debts`]: "tab.reports.debts",
  [`GET /api/v1/reports/repairs`]: "tab.reports.repairs",
  [`GET /api/v1/reports/cash`]: "tab.reports.cash",
  [`GET /api/v1/reports/inventory`]: "tab.reports.inventory",
  [`POST /api/v1/sales`]: "action.sale.create",
  [`POST /api/v1/sales/:id/void`]: "action.sale.create",
  [`GET /api/v1/sales/:id`]: "page.sales",
  [`GET /api/v1/sales/:id/returnable`]: "page.sales",
  [`GET /api/v1/sale-returns`]: "page.sales",
  [`POST /api/v1/sale-returns`]: "action.sale.return",
  [`GET /api/v1/sale-returns/:id`]: "page.sales",

  [`POST /api/v1/owner/unlock`]: PUBLIC,
  [`POST /api/v1/owner/lock`]: PUBLIC,
  [`POST /api/v1/owner/reset`]: PUBLIC,

  [`GET /api/v1/categories`]: "tab.inventory.categories",
  [`POST /api/v1/categories`]: "action.category.manage",
  [`PATCH /api/v1/categories/:id`]: "action.category.manage",
  [`DELETE /api/v1/categories/:id`]: "action.category.manage",
  [`POST /api/v1/categories/:id/deactivate`]: "action.category.manage",

  [`GET /api/v1/products`]: "tab.inventory.products",
  [`POST /api/v1/products`]: "action.product.manage",
  [`PATCH /api/v1/products/:id`]: "action.product.manage",
  [`POST /api/v1/products/:id/deactivate`]: "action.product.manage",
  [`POST /api/v1/products/:id/activate`]: "action.product.manage",
  [`POST /api/v1/products/:id/image`]: "action.product.manage",
  [`DELETE /api/v1/products/:id/image`]: "action.product.manage",
  [`GET /api/v1/products/:id/image`]: "tab.inventory.products",
  [`GET /api/v1/products/:id/profile`]: "tab.inventory.products",

  [`POST /api/v1/print/sales/:id`]: "action.print.sale",
  [`POST /api/v1/print/repairs/:id`]: "action.print.repair",
  [`POST /api/v1/print/repairs/:id/sticker`]: "action.print.repair",
  [`POST /api/v1/print/label-test`]: "action.print.calibrate",
  [`POST /api/v1/print/label-calibrate`]: "action.print.calibrate",
  [`POST /api/v1/print/preview/receipt`]: "action.print.preview",
  [`POST /api/v1/print/preview/sticker`]: "action.print.preview",
  [`POST /api/v1/print/test`]: "action.print.test",

  [`GET /api/v1/phones`]: "tab.inventory.phones",
  [`POST /api/v1/phones`]: "action.phone.manage",
  [`POST /api/v1/phones/new`]: "action.phone.manage",
  [`POST /api/v1/phones/used`]: "action.phone.manage",
  [`PATCH /api/v1/phones/:id`]: "action.phone.manage",
  [`GET /api/v1/phones/:id/images`]: "tab.inventory.phones",
  [`POST /api/v1/phones/:id/images`]: "action.phone.manage",
  [`DELETE /api/v1/phones/:id/images/:imageId`]: "action.phone.manage",
  [`GET /api/v1/phones/:id/images/:imageId`]: "tab.inventory.phones",

  [`GET /api/v1/purchases`]: "page.purchases",
  [`GET /api/v1/purchases/summary`]: "page.purchases",
  [`POST /api/v1/purchases`]: "action.purchase.create",
  [`GET /api/v1/purchases/:id`]: "page.purchases",
  [`PATCH /api/v1/purchases/:id`]: "action.purchase.edit",
  [`POST /api/v1/purchases/:id/void`]: "action.purchase.void",
  [`GET /api/v1/purchases/:id/attachments`]: "page.purchases",
  [`POST /api/v1/purchases/:id/attachments`]: "action.purchase.attachment",
  [`GET /api/v1/purchases/:id/attachments/:attId`]: "page.purchases",
  [`DELETE /api/v1/purchases/:id/attachments/:attId`]: "action.purchase.attachment",
  [`GET /api/v1/purchases/:id/returnable`]: "page.purchases",
  [`GET /api/v1/purchase-returns`]: "page.purchases",
  [`POST /api/v1/purchase-returns`]: "action.purchase.return",
  [`GET /api/v1/purchase-returns/:id`]: "page.purchases",
  [`GET /api/v1/purchase-orders`]: "view.purchase_orders",
  [`POST /api/v1/purchase-orders`]: "action.purchase_order.manage",
  [`GET /api/v1/purchase-orders/:id`]: "view.purchase_orders",
  [`PATCH /api/v1/purchase-orders/:id`]: "action.purchase_order.manage",
  [`POST /api/v1/purchase-orders/:id/cancel`]: "action.purchase_order.manage",
  [`POST /api/v1/purchase-orders/:id/convert`]: "action.purchase_order.receive",
  [`POST /api/v1/purchase-orders/:id/items`]: "action.purchase_order.manage",
  [`PATCH /api/v1/purchase-orders/:id/items/:itemId`]: "action.purchase_order.manage",
  [`DELETE /api/v1/purchase-orders/:id/items/:itemId`]: "action.purchase_order.manage",

  [`POST /api/v1/pairing-codes`]: "action.device.manage",

  [`GET /api/v1/inventory/movements`]: "tab.inventory.movements",
  [`GET /api/v1/inventory/ledger`]: "tab.inventory.movements",
  [`GET /api/v1/inventory/summary`]: "page.inventory",
  [`GET /api/v1/stocktake`]: "page.stocktake",
  [`POST /api/v1/stocktake`]: "action.stocktake.count",
  [`GET /api/v1/stocktake/:id`]: "page.stocktake",
  [`GET /api/v1/stocktake/:id/items`]: "page.stocktake",
  [`POST /api/v1/stocktake/:id/products/count`]: "action.stocktake.count",
  [`POST /api/v1/stocktake/:id/phones/scan`]: "action.stocktake.count",
  [`POST /api/v1/stocktake/:id/close`]: "action.stocktake.count",
  [`POST /api/v1/stocktake/:id/reopen`]: "action.stocktake.count",
  [`GET /api/v1/stocktake/:id/review`]: "action.stocktake.approve",
  [`POST /api/v1/stocktake/:id/approve`]: "action.stocktake.approve",
  [`POST /api/v1/stocktake/:id/cancel`]: "action.stocktake.approve",
  [`GET /api/v1/inventory/import/template`]: "action.inventory.import",
  [`POST /api/v1/inventory/import/preview`]: "action.inventory.import",
  [`GET /api/v1/inventory/import/errors`]: "action.inventory.import",
  [`POST /api/v1/inventory/import/execute`]: "action.inventory.import",
  [`GET /api/v1/inventory/import/batches`]: "action.inventory.import",
  [`GET /api/v1/inventory/import/batches/:id`]: "action.inventory.import",
  [`POST /api/v1/inventory/import/batches/:id/cancel`]: "action.inventory.import",
  [`GET /api/v1/inventory/shortages`]: "view.shortages",
  [`POST /api/v1/inventory/shortages/export`]: "action.shortages.export",
  [`GET /api/v1/inventory/shortages/suppliers`]: "view.shortages",
  [`GET /api/v1/inventory/shortages/items`]: "view.shortages",
  [`POST /api/v1/inventory/shortages/items`]: "action.shortages.manage",
  [`PATCH /api/v1/inventory/shortages/items/:id`]: "action.shortages.manage",
  [`DELETE /api/v1/inventory/shortages/items/:id`]: "action.shortages.manage",
  [`GET /api/v1/individual-purchases`]: "page.purchases",
  [`GET /api/v1/individual-purchases/lookup`]: "page.purchases",
  [`GET /api/v1/individual-purchases/:id`]: "page.purchases",

  [`GET /api/v1/device-catalog/search`]: "page.repairs",
  [`GET /api/v1/repairs`]: "page.repairs",
  [`GET /api/v1/repairs/stats`]: "page.repairs",
  [`POST /api/v1/repairs`]: "action.repair.intake",
  [`GET /api/v1/repairs/:id`]: "page.repairs",
  [`POST /api/v1/repairs/:id/update`]: "action.repair.work",
  [`POST /api/v1/repairs/:id/status`]: "action.repair.status",
  [`POST /api/v1/repairs/:id/parts`]: "action.repair.addPart",
  [`POST /api/v1/repairs/:id/parts/:partId/void`]: "action.repair.voidPart",
  [`POST /api/v1/repairs/:id/price-requests`]: "action.repair.requestPrice",
  [`POST /api/v1/repairs/:id/price-requests/:reqId/decide`]: "action.repair.decidePrice",
  [`POST /api/v1/repairs/:id/deposit`]: "action.repair.collectPayment",
  [`POST /api/v1/repairs/:id/deliver`]: "action.repair.deliver",
  [`POST /api/v1/repairs/:id/cancel`]: "action.repair.cancel",

  [`GET /api/v1/recurring-expenses`]: "tab.accounts.recurring",
  [`POST /api/v1/recurring-expenses`]: "action.recurring.manage",
  [`GET /api/v1/recurring-expenses/due`]: "tab.accounts.recurring",
  [`GET /api/v1/recurring-expenses/:id`]: "tab.accounts.recurring",
  [`PATCH /api/v1/recurring-expenses/:id`]: "action.recurring.manage",
  [`POST /api/v1/recurring-expenses/:id/deactivate`]: "action.recurring.manage",
  [`POST /api/v1/recurring-expenses/:id/pay`]: "action.recurring.pay",
  [`POST /api/v1/recurring-expenses/:id/skip`]: "action.recurring.skip",

  [`GET /api/v1/accounts`]: "tab.accounts.cashbox",
  [`GET /api/v1/accounts/debts`]: "tab.accounts.debts",
  [`GET /api/v1/accounts/financial-position`]: "view.cost",
  [`GET /api/v1/accounts/activity`]: "tab.accounts.cashbox",
  [`POST /api/v1/accounts/adjustments`]: "action.cash.adjust",
  [`GET /api/v1/accounts/expense-categories`]: "tab.accounts.expenses",
  [`POST /api/v1/accounts/expenses`]: "action.expense.create",
  [`GET /api/v1/accounts/my-expenses`]: "action.expense.create",
  [`POST /api/v1/accounts/expenses/:id/image`]: "action.expense.create",
  [`GET /api/v1/accounts/expenses/:id/image`]: "action.expense.create",
  [`PUT /api/v1/accounts/expenses/:id/image`]: "action.expense.create",
  [`DELETE /api/v1/accounts/expenses/:id/image`]: "action.expense.create",
  [`POST /api/v1/accounts/transfers`]: "action.cash.transfer",
  [`GET /api/v1/accounts/payment-methods`]: "action.sale.create",
  [`POST /api/v1/accounts/deposits`]: "action.deposit.create",
  [`GET /api/v1/accounts/deposits`]: "action.deposit.view",
  [`POST /api/v1/accounts/owner/deposits`]: "action.deposit.create.owner",
  [`POST /api/v1/accounts/channels`]: "action.wallet.manage",
  [`PATCH /api/v1/accounts/channels/:code`]: "action.wallet.manage",
  [`POST /api/v1/accounts/channels/:code/activate`]: "action.wallet.manage",
  [`GET /api/v1/accounts/closings`]: "action.closing.view",
  [`POST /api/v1/accounts/closings`]: "action.closing.count",
  [`GET /api/v1/accounts/closings/alerts`]: "action.closing.view",
  [`POST /api/v1/accounts/closings/:id/review`]: "action.closing.review",
  [`POST /api/v1/accounts/closings/:id/reopen`]: "action.closing.reopen",
  [`GET /api/v1/accounts/closing/today`]: "action.closing.count",
  [`POST /api/v1/accounts/main/count`]: "action.safe.count",
  [`GET /api/v1/accounts/service-closings`]: "action.closing.view",
  [`POST /api/v1/accounts/service-closings`]: "action.closing.count",
  [`POST /api/v1/accounts/service-closings/:id/review`]: "action.closing.review",
  [`GET /api/v1/accounts/:code/transactions`]: "tab.accounts.cashbox",
  [`GET /api/v1/accounts/:code/statement`]: "tab.accounts.cashbox",

  [`POST /api/v1/auth/login`]: PUBLIC,
  [`POST /api/v1/auth/owner-login`]: PUBLIC,
  [`POST /api/v1/auth/owner-pin`]: "action.security.manage",
  [`POST /api/v1/auth/lock`]: PUBLIC,
  [`POST /api/v1/auth/unlock`]: PUBLIC,
  [`POST /api/v1/auth/logout`]: PUBLIC,
  [`GET /api/v1/auth/me`]: PUBLIC,
  [`GET /api/v1/connection-info`]: PUBLIC,
  [`POST /api/v1/devices/pair`]: PUBLIC,
  [`GET /api/v1/devices`]: "action.device.manage",
  [`PATCH /api/v1/devices/:id`]: "action.device.manage",
  [`POST /api/v1/devices/:id/revoke`]: "action.device.manage",
  [`GET /api/v1/users`]: "action.user.manage",
  [`POST /api/v1/users`]: "action.user.manage",
  [`PATCH /api/v1/users/:id`]: "action.user.manage",
  [`POST /api/v1/users/:id/reset-pin`]: "action.user.manage",

  [`GET /api/v1/users/:id/permissions`]: "action.permission.manage",
  [`PUT /api/v1/users/:id/permissions`]: "action.permission.manage",
  [`POST /api/v1/users/:id/apply-template`]: "action.permission.manage",
  [`GET /api/v1/permissions/catalog`]: "action.permission.manage",

  [`GET /api/v1/backups`]: "action.backup.manage",
  [`POST /api/v1/backups`]: "action.backup.manage",
  [`POST /api/v1/backups/:id/restore`]: "action.backup.manage",

  [`OPTIONS *`]: PUBLIC,
  [`OPTIONS /*`]: PUBLIC,
};

export function permissionForRoute(method: string, url: string): RoutePermission | undefined {
  const upper = method.toUpperCase();
  const direct = ROUTE_PERMISSIONS[`${upper} ${url}`];
  if (direct !== undefined) return direct;
  if (upper === "HEAD") return ROUTE_PERMISSIONS[`GET ${url}`];
  return undefined;
}

const registry = new WeakMap<FastifyInstance, RouteMeta[]>();

/** Records explicit metadata from the live route table; no hardcoded route count. */
export function registerRoutePermissions(app: FastifyInstance): void {
  const routes: RouteMeta[] = [];
  registry.set(app, routes);
  app.addHook("onRoute", (route) => {
    const methods = Array.isArray(route.method) ? route.method : [route.method];
    for (const method of methods) {
      const name = String(method).toUpperCase();
      const permission = permissionForRoute(name, route.url);
      const raw = route as unknown as { config?: Record<string, unknown> };
      const config = { ...(raw.config ?? {}) };
      if (permission !== undefined) config.permission = permission;
      raw.config = config;
      routes.push({ method: name, url: route.url, permission });
    }
  });
}

export function routeRegistry(app: FastifyInstance): readonly RouteMeta[] {
  return registry.get(app) ?? [];
}

export function isRoutePermission(value: unknown): value is RoutePermission {
  return value === PUBLIC || (typeof value === "string" && isPermission(value));
}
