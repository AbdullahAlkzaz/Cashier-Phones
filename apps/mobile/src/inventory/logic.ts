import { formatEGP } from "@cashier/shared";
import type { PhoneListItem, ProductListItem } from "../lib/api";

export type InventoryTab = "products" | "phones" | "shortages";
export type StockFilter = "all" | "low" | "out";
export type ProductStatusFilter = "all" | "active" | "inactive";
export type PhoneStatusFilter = "all" | PhoneListItem["status"];
export type ChipTone = "available" | "low" | "out" | "in_progress" | "canceled";

export const INVENTORY_TABS = [
  { key: "products", label: "المنتجات", icon: "package", permission: "tab.inventory.products" },
  { key: "phones", label: "الهواتف", icon: "smartphone", permission: "tab.inventory.phones" },
  { key: "shortages", label: "النواقص", icon: "triangle-alert", permission: "view.shortages" },
] as const;

export function visibleInventoryTabs(can: (name: string) => boolean) {
  return INVENTORY_TABS.filter((tab) => can(tab.permission));
}

export const STOCK_FILTERS: Array<{ key: StockFilter; label: string }> = [
  { key: "all", label: "الكل" },
  { key: "low", label: "منخفض" },
  { key: "out", label: "نفد" },
];

export const PRODUCT_STATUS_FILTERS: Array<{ key: ProductStatusFilter; label: string }> = [
  { key: "all", label: "الكل" },
  { key: "active", label: "نشط" },
  { key: "inactive", label: "معطل" },
];

/** The API takes `active=1|0`; "all" sends nothing so inactive products are listed too. */
export function activeParam(status: ProductStatusFilter): "0" | "1" | undefined {
  if (status === "active") return "1";
  if (status === "inactive") return "0";
  return undefined;
}

export function isProductActive(product: Pick<ProductListItem, "is_active">): boolean {
  return product.is_active === 1 || product.is_active === true;
}

export const PHONE_FILTERS: Array<{ key: PhoneStatusFilter; label: string }> = [
  { key: "in_stock", label: "متاح" },
  { key: "all", label: "الكل" },
  { key: "sold", label: "مباع" },
  { key: "reserved", label: "محجوز" },
  { key: "damaged", label: "تالف" },
];

/** Tapping the active stat card again clears the filter, like the desktop cards. */
export function toggleStock(current: StockFilter, target: "low" | "out"): StockFilter {
  return current === target ? "all" : target;
}

/** The "متاح" summary cell toggles the single phone filter on and off. */
export function togglePhoneStatus(
  current: PhoneStatusFilter,
  target: "in_stock" | "all",
): PhoneStatusFilter {
  return current === target ? "all" : target;
}

/** "125 منتج" / "18 هاتف" above the rows. */
export function listCountLabel(total: number, kind: "product" | "phone"): string {
  return kind === "product" ? `${total} منتج` : `${total} هاتف`;
}


export function stockTone(status: ProductListItem["stock_status"]): ChipTone {
  if (status === "out") return "out";
  if (status === "low") return "low";
  return "available";
}

/** Short stock text for the list row chip: the quantity, or why it needs attention. */
export function stockChipLabel(product: Pick<ProductListItem, "stock_status" | "current_qty">): string {
  if (product.stock_status === "out") return "نفد";
  if (product.stock_status === "low") return `${product.current_qty} · منخفض`;
  return `${product.current_qty} قطعة`;
}

export function productSubtitle(product: Pick<ProductListItem, "sku" | "barcode" | "category_name">): string {
  return [product.sku || product.barcode, product.category_name].filter(Boolean).join(" · ");
}

export function marginLabel(product: Pick<ProductListItem, "margin_percent">): string | null {
  return product.margin_percent == null ? null : `${product.margin_percent}%`;
}

/** Money arrives as integer piasters; "—" when the server hid or lacks the figure. */
export function moneyLabel(piasters: number | null | undefined): string {
  if (piasters == null || !Number.isFinite(piasters)) return "—";
  return formatEGP(Math.round(piasters));
}

export function countLabel(value: number | undefined, loading: boolean, failed: boolean): string {
  if (failed) return "—";
  if (value === undefined) return loading ? "…" : "0";
  return String(value);
}

export function phoneTitle(phone: Pick<PhoneListItem, "brand" | "model" | "storage" | "color">): string {
  return [phone.brand, phone.model, phone.storage, phone.color].filter(Boolean).join(" ");
}

export function conditionLabel(condition: PhoneListItem["condition"]): string {
  return condition === "new" ? "جديد" : "مستعمل";
}

const PHONE_STATUS: Record<PhoneListItem["status"], { tone: ChipTone; label: string }> = {
  in_stock: { tone: "available", label: "متاح" },
  sold: { tone: "canceled", label: "مباع" },
  reserved: { tone: "in_progress", label: "محجوز" },
  damaged: { tone: "out", label: "تالف" },
  returned_to_supplier: { tone: "canceled", label: "مرتجع للمورد" },
};

const UNKNOWN_PHONE_STATUS: { tone: ChipTone; label: string } = {
  tone: "canceled",
  label: "غير معروف",
};

export function phoneStatus(status: PhoneListItem["status"]): { tone: ChipTone; label: string } {
  return PHONE_STATUS[status] ?? UNKNOWN_PHONE_STATUS;
}

export function phoneSubtitle(phone: Pick<PhoneListItem, "imei" | "condition">): string {
  return `${phone.imei} · ${conditionLabel(phone.condition)}`;
}

/** "في المخزون منذ 12 يوم" for an available phone; nothing when the server did not send it. */
export function phoneDaysLabel(days: number | null | undefined): string | null {
  return days == null ? null : `في المخزون منذ ${days} يوم`;
}
