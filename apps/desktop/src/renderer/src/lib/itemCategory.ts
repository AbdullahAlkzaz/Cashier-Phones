/**
 * Category label for an invoice item row. Phones have no category in the
 * schema (they live under the fixed "هواتف" group in inventory), so a
 * phone line shows that label; product lines show their category name.
 */
export function itemCategoryLabel(item: {
  phone_id?: number | null;
  category_name?: string | null;
}): string {
  if (item.phone_id != null) return "هواتف";
  return item.category_name?.trim() || "—";
}
