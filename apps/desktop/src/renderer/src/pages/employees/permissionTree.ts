import { OWNER_ONLY } from "@cashier/shared";
import { permissionLabel as permissionLabelFromLib } from "../../lib/permissionLabels";

/** كل اسم هنا موجود في كتالوج الصلاحيات المشترك؛ لا تُضاف أسماء جديدة. */
export interface PermissionGroup {
  page: string;
  label: string;
  tabs: string[];
  actions: string[];
}

export const PERMISSION_GROUPS: PermissionGroup[] = [
  {
    page: "page.home",
    label: "لوحة التحكم",
    tabs: [],
    actions: [],
  },
  { page: "page.setup", label: "إعداد النظام", tabs: [], actions: [] },
  {
    page: "page.sales",
    label: "المبيعات",
    tabs: ["tab.sales.list", "tab.sales.new", "tab.sales.returns"],
    actions: ["action.sale.create", "action.sale.return", "action.print.sale"],
  },
  {
    page: "page.purchases",
    label: "المشتريات",
    tabs: [
      "tab.purchases.list",
      "tab.purchases.new",
      "tab.purchases.individual",
      "tab.purchases.returns",
    ],
    actions: [
      "action.purchase.create",
      "action.purchase.edit",
      "action.purchase.void",
      "action.purchase.return",
      "action.purchase.attachment",
      "view.purchase_orders",
      "action.purchase_order.manage",
      "action.purchase_order.receive",
    ],
  },
  {
    page: "page.inventory",
    label: "المخزون",
    tabs: [
      "tab.inventory.products",
      "tab.inventory.categories",
      "tab.inventory.phones",
      "tab.inventory.movements",
    ],
    actions: [
      "action.category.manage",
      "action.product.manage",
      "action.phone.manage",
      "action.shortages.export",
      "action.shortages.manage",
      "view.cost",
      "view.shortages",
    ],
  },
  {
    page: "page.repairs",
    label: "الصيانة",
    tabs: [],
    actions: [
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
      "action.print.repair",
      "view.repairs.all",
    ],
  },
  {
    page: "page.accounts",
    label: "الحسابات",
    tabs: [
      "tab.accounts.cashbox",
      "tab.accounts.expenses",
      "tab.accounts.recurring",
      "tab.accounts.closing",
      "tab.accounts.closings_log",
      "tab.accounts.wallets",
    ],
    actions: [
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
    ],
  },
  {
    page: "page.suppliers",
    label: "الموردون",
    tabs: [
      "tab.suppliers.statement",
      "tab.suppliers.purchases",
      "tab.suppliers.products",
      "tab.suppliers.phones",
      "tab.suppliers.account",
    ],
    actions: [
      "action.supplier.manage",
      "action.supplier.pay",
      "action.supplier.schedule.manage",
    ],
  },
  {
    page: "page.settings",
    label: "الإعدادات",
    tabs: [
      "tab.settings.shop",
      "tab.settings.printing",
      "tab.settings.account",
    ],
    actions: [
      "action.settings.logo",
      "action.settings.manage",
      "action.print.preview",
      "action.print.calibrate",
      "action.print.test",
      "settings.read_minimal",
    ],
  },
];

/** الأسماء التي تُعرض في الشجرة: كل ما عدا الخمسة الخاصة بالمالك. */
export const visiblePermissions = (catalog: readonly string[]): string[] =>
  catalog.filter((name) => !(OWNER_ONLY as readonly string[]).includes(name));

export const groupChildren = (group: PermissionGroup): string[] => [
  ...group.tabs,
  ...group.actions,
];

/** تسمية عربية مختصرة للتبويبات والإجراءات، مشتقة من الاسم لا من صلاحية جديدة. */
/**
 * مصدر واحد لأسماء الصلاحيات (لا تكرار). الأسماء الفعلية في lib/permissionLabels.ts
 */
export function permissionLabel(name: string): string {
  return permissionLabelFromLib(name);
}
