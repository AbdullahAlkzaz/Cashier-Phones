/** Task 004 Step 2B. One permission catalog; the server is the only enforcer. */
export const PERMISSION_CATALOG = [
  "page.home",
  "page.setup",
  "page.sales",
  "page.purchases",
  "page.inventory",
  "page.repairs",
  "page.accounts",
  "page.suppliers",
  "page.customers",
  "page.settings",
  "tab.inventory.products",
  "tab.inventory.categories",
  "tab.inventory.phones",
  "tab.inventory.movements",
  "tab.sales.list",
  "tab.sales.new",
  "tab.sales.returns",
  "tab.purchases.list",
  "tab.purchases.new",
  "tab.purchases.individual",
  "tab.purchases.returns",
  "tab.suppliers.statement",
  "tab.suppliers.purchases",
  "tab.suppliers.products",
  "tab.suppliers.phones",
  "tab.suppliers.account",
  "tab.accounts.cashbox",
  "tab.accounts.expenses",
  "tab.accounts.recurring",
  "tab.accounts.closing",
  "tab.accounts.closings_log",
  "tab.accounts.wallets",
  "tab.settings.shop",
  "tab.settings.printing",
  "tab.settings.account",
  "action.sale.create",
  "action.sale.credit",
  "action.sale.return",
  "action.purchase.create",
  "action.purchase.edit",
  "action.purchase.void",
  "action.purchase.return",
  "action.purchase.attachment",
  "action.category.manage",
  "action.product.manage",
  "action.inventory.import",
  "action.phone.manage",
  "action.repair.intake",
  "action.repair.work",
  "action.repair.status",
  "action.repair.addPart",
  "action.repair.voidPart",
  "action.repair.requestPrice",
  "action.repair.decidePrice",
  "action.repair.collectPayment",
  "action.repair.deliver",
  "action.repair.cancel",
  "action.print.sale",
  "action.print.repair",
  "action.print.preview",
  "action.print.calibrate",
  "action.print.test",
  "action.deposit.create",
  "action.deposit.create.owner",
  "action.deposit.view",
  "action.expense.create",
  "action.cash.adjust",
  "action.cash.transfer",
  "action.wallet.manage",
  "action.closing.count",
  "action.closing.view",
  "action.closing.review",
  "action.closing.reopen",
  "action.safe.count",
  "action.ownerDraw.create",
  "action.recurring.manage",
  "action.recurring.pay",
  "action.recurring.skip",
  "action.supplier.manage",
  "action.supplier.pay",
  "action.supplier.schedule.manage",
  "action.customer.manage",
  "action.customer.collect",
  "action.settings.logo",
  "action.settings.manage",
  "action.user.manage",
  "action.permission.manage",
  "action.device.manage",
  "action.backup.manage",
  "action.security.manage",
  "view.cost",
  "view.repairs.all",
  "settings.read_minimal",
] as const;

export type Permission = (typeof PERMISSION_CATALOG)[number];
export type StaffRole = "cashier" | "technician";

export const PERMISSION_SET: ReadonlySet<string> = new Set(PERMISSION_CATALOG);

/** These five are never rows in user_permissions; only an owner session holds them. */
export const OWNER_ONLY = [
  "action.user.manage",
  "action.permission.manage",
  "action.device.manage",
  "action.backup.manage",
  "action.security.manage",
] as const satisfies readonly Permission[];
export const OWNER_ONLY_SET: ReadonlySet<string> = new Set(OWNER_ONLY);

export function isPermission(value: string): value is Permission {
  return PERMISSION_SET.has(value);
}

/** Default templates are copied once at user creation; roles never decide at request time. */
export const DEFAULT_TEMPLATES: Readonly<
  Record<StaffRole, readonly Permission[]>
> = {
  cashier: [
    "page.home",
    "page.sales",
    "page.repairs",
    "page.inventory",
    "page.accounts",
    "tab.sales.list",
    "tab.sales.new",
    "tab.sales.returns",
    "tab.accounts.closing",
    "tab.accounts.expenses",
    "action.sale.create",
    "action.sale.return",
    "action.print.sale",
    "action.repair.intake",
    "action.repair.decidePrice",
    "action.repair.deliver",
    "action.repair.collectPayment",
    "action.print.repair",
    "view.repairs.all",
    "action.expense.create",
    "action.deposit.create",
    "action.closing.count",
    "settings.read_minimal",
  ],
  technician: [
    "page.home",
    "page.repairs",
    "action.repair.work",
    "action.repair.status",
    "action.repair.addPart",
    "action.repair.requestPrice",
    "action.print.repair",
    "settings.read_minimal",
  ],
};

/** One row in user_permissions means allowed. Unknown names are simply not allowed. */
export function can(permissions: Iterable<string>, permission: string): boolean {
  if (!PERMISSION_SET.has(permission)) return false;
  for (const value of permissions) if (value === permission) return true;
  return false;
}
