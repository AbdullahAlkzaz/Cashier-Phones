export type WriteOperation =
  | "sale.create"
  | "sale.return"
  | "purchase.create"
  | "purchase.update"
  | "purchase.return"
  | "product.save"
  | "phone.save"
  | "repair.deposit"
  | "repair.deliver"
  | "repair.part.add"
  | "repair.part.void";

export const CACHE_INVALIDATION: Record<WriteOperation, string[]> = {
  "sale.create": ["products", "phones", "sales"],
  "sale.return": ["sales", "products", "phones"],
  "purchase.create": ["purchases", "products", "phones", "suppliers"],
  "purchase.update": ["purchases", "products", "phones", "suppliers"],
  "purchase.return": ["purchases", "products", "phones", "suppliers"],
  "product.save": ["products"],
  "phone.save": ["phones", "products"],
  "repair.deposit": ["repairs"],
  "repair.deliver": ["repairs"],
  "repair.part.add": ["repairs", "products"],
  "repair.part.void": ["repairs", "products"],
};

export function prefixesForOperation(op: WriteOperation): string[] {
  return CACHE_INVALIDATION[op];
}
