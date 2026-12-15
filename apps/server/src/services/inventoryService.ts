import type { Db } from "../db/index.js";
import { AppError, Errors } from "../errors.js";
import * as repo from "../repositories/inventoryRepository.js";
import { audit } from "./auditService.js";
import { normalizeSearchDigits } from "../search.js";
import * as imageService from "./productImageService.js";

function clean(value: string | undefined): string | null {
  return value && value.trim() ? value.trim() : null;
}

/** SKU/barcode are stored with Western digits so scanning and searching always match. */
function cleanCode(value: string | null | undefined): string | null {
  const text = value ? normalizeSearchDigits(value) : "";
  return text || null;
}

function rethrowConstraint(error: unknown): never {
  const message = error instanceof Error ? error.message : "";
  if (message.includes("categories.name"))
    throw new AppError(409, "DUPLICATE_CATEGORY", "اسم التصنيف مستخدم من قبل");
  if (message.includes("products.sku") || message.includes("products.barcode"))
    throw Errors.duplicateProductCode();
  if (message.includes("phones.imei")) throw Errors.duplicateImei();
  throw error;
}

export function getCategories(db: Db, search: string) {
  return repo.listCategories(db, search);
}

export function createCategory(db: Db, name: string) {
  try {
    const id = db.transaction(() => repo.insertCategory(db, name))();
    return repo.findCategory(db, id);
  } catch (error) {
    rethrowConstraint(error);
  }
}

export function updateCategory(
  db: Db,
  id: number,
  changes: { name?: string; is_active?: boolean },
) {
  if (!repo.findCategory(db, id)) throw Errors.categoryNotFound();
  try {
    db.transaction(() => repo.updateCategory(db, id, changes))();
  } catch (error) {
    rethrowConstraint(error);
  }
  return repo.findCategory(db, id);
}

export function deleteCategory(db: Db, id: number): void {
  if (!repo.findCategory(db, id)) throw Errors.categoryNotFound();
  if (repo.categoryProductCount(db, id) > 0) throw Errors.categoryInUse();
  db.transaction(() => repo.deleteCategory(db, id))();
}

export function deactivateCategory(db: Db, id: number) {
  return updateCategory(db, id, { is_active: false });
}

export function getProducts(
  db: Db,
  input: {
    search: string;
    category_id?: number;
    type?: string;
    active?: string;
    stock?: string;
    page: number;
    page_size: number;
  },
) {
  const page = repo.listProducts(db, {
    search: normalizeSearchDigits(input.search),
    categoryId: input.category_id,
    type: input.type,
    active: input.active,
    stock: input.stock,
    page: input.page,
    pageSize: input.page_size,
  });
  return {
    ...page,
    items: page.items.map((item) => {
      const cost = Number(item.cost_price ?? 0);
      const sale = Number(item.sale_price ?? 0);
      return {
        ...item,
        margin_percent: cost > 0 ? Math.round(((sale - cost) * 100) / cost) : null,
      };
    }),
  };
}

const cairoYearMonth = (now: Date) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Cairo",
    year: "numeric",
    month: "2-digit",
  }).format(now);

export function getInventorySummary(db: Db, now = new Date()) {
  return repo.inventorySummary(db, cairoYearMonth(now));
}

export function createProduct(db: Db, input: Record<string, unknown>) {
  if (
    input.category_id !== undefined &&
    input.category_id !== null &&
    !repo.findCategory(db, input.category_id as number)
  )
    throw Errors.categoryNotFound();
  const normalized: Record<string, unknown> = {
    ...input,
    sku: cleanCode(input.sku as string | undefined),
    barcode: cleanCode(input.barcode as string | undefined),
    category_id: input.category_id ?? null,
  };
  try {
    return db.transaction(() => {
      const id = repo.insertProduct(db, normalized);
      if (!normalized.sku)
        repo.setProductSku(db, id, `PRD-${String(id).padStart(6, "0")}`);
      const openingQty = Number(normalized.opening_qty ?? 0);
      if (openingQty > 0)
        repo.insertOpeningStock(
          db,
          id,
          openingQty,
          Number(normalized.cost_price ?? 0),
          new Date().toISOString(),
        );
      const created = repo.findProduct(db, id);
      if (
        created &&
        (Number(normalized.cost_price) > 0 || Number(normalized.sale_price) > 0)
      )
        audit(db, {
          action: "product.price_set",
          entity: "product",
          entityId: id,
          after: {
            cost_price: created.cost_price,
            sale_price: created.sale_price,
          },
        });
      return created;
    })();
  } catch (error) {
    rethrowConstraint(error);
  }
}

export function updateProduct(
  db: Db,
  id: number,
  input: Record<string, unknown>,
) {
  const before = repo.findProduct(db, id);
  if (!before) throw Errors.productNotFound();
  if (
    input.category_id !== undefined &&
    input.category_id !== null &&
    !repo.findCategory(db, input.category_id as number)
  )
    throw Errors.categoryNotFound();
  const normalized = { ...input };
  if ("sku" in normalized)
    normalized.sku = cleanCode(normalized.sku as string | undefined);
  if ("barcode" in normalized)
    normalized.barcode = cleanCode(normalized.barcode as string | undefined);
  let after: Record<string, unknown> | undefined;
  try {
    db.transaction(() => {
      repo.updateProduct(db, id, normalized);
      after = repo.findProduct(db, id);
      if (after && ("cost_price" in normalized || "sale_price" in normalized))
        audit(db, {
          action: "product.price_update",
          entity: "product",
          entityId: id,
          before: {
            cost_price: before.cost_price,
            sale_price: before.sale_price,
          },
          after: { cost_price: after.cost_price, sale_price: after.sale_price },
        });
    })();
  } catch (error) {
    rethrowConstraint(error);
  }
  return after;
}

export function deactivateProduct(db: Db, id: number) {
  if (!repo.findProduct(db, id)) throw Errors.productNotFound();
  // Deactivating only hides the product from sales/purchases; stock and history stay intact.
  db.transaction(() => repo.setProductActive(db, id, false))();
  return repo.findProduct(db, id);
}

export function getPhones(
  db: Db,
  input: {
    search: string;
    status?: string;
    condition?: string;
    page: number;
    page_size: number;
  },
) {
  return repo.listPhones(db, {
    search: input.search,
    status: input.status,
    condition: input.condition,
    page: input.page,
    pageSize: input.page_size,
  });
}

export function createPhone(db: Db, input: Record<string, unknown>) {
  const normalized: Record<string, unknown> = {
    ...input,
    storage: clean(input.storage as string | undefined),
    color: clean(input.color as string | undefined),
    imei2: clean(input.imei2 as string | undefined),
    condition_notes: clean(input.condition_notes as string | undefined),
  };
  try {
    return db.transaction(() => {
      const id = repo.insertPhone(db, normalized);
      const created = repo.findPhone(db, id);
      if (
        created &&
        (Number(normalized.cost_price) > 0 || Number(normalized.sale_price) > 0)
      )
        audit(db, {
          action: "phone.price_set",
          entity: "phone",
          entityId: id,
          after: {
            cost_price: created.cost_price,
            sale_price: created.sale_price,
          },
        });
      return created;
    })();
  } catch (error) {
    rethrowConstraint(error);
  }
}

export function updatePhone(
  db: Db,
  id: number,
  input: Record<string, unknown>,
) {
  const before = repo.findPhone(db, id);
  if (!before) throw Errors.phoneNotFound();
  const normalized = { ...input };
  for (const key of ["storage", "color", "imei2", "condition_notes"])
    if (key in normalized)
      normalized[key] = clean(normalized[key] as string | undefined);
  let after: Record<string, unknown> | undefined;
  try {
    db.transaction(() => {
      repo.updatePhone(db, id, normalized);
      after = repo.findPhone(db, id);
      if (after && ("cost_price" in normalized || "sale_price" in normalized))
        audit(db, {
          action: "phone.price_update",
          entity: "phone",
          entityId: id,
          before: {
            cost_price: before.cost_price,
            sale_price: before.sale_price,
          },
          after: { cost_price: after.cost_price, sale_price: after.sale_price },
        });
    })();
  } catch (error) {
    rethrowConstraint(error);
  }
  return after;
}

export function getMovements(
  db: Db,
  input: { product_id?: number; page: number; page_size: number },
) {
  return repo.listMovements(db, {
    productId: input.product_id,
    page: input.page,
    pageSize: input.page_size,
  });
}

export function getLedger(
  db: Db,
  input: {
    product_id?: number;
    reason?: string;
    q?: string;
    phone_condition?: "new" | "used";
    from?: string;
    to?: string;
    page: number;
    page_size: number;
  },
) {
  return repo.listLedger(db, {
    productId: input.product_id,
    reason: input.reason,
    q: input.q,
    phoneCondition: input.phone_condition,
    from: input.from,
    to: input.to,
    page: input.page,
    pageSize: input.page_size,
  });
}

function resolveModelName(
  db: Db,
  modelId: number | undefined,
  modelName: string | undefined,
): string {
  const product =
    modelId !== undefined ? repo.findProductModel(db, modelId) : undefined;
  if (modelId !== undefined && !product) throw Errors.productNotFound();
  const name = modelName ?? product?.name;
  if (!name) throw Errors.productNotFound();
  return name;
}

function resolvePhoneBrandModel(
  db: Db,
  input: { brand?: string; model_id?: number; model_name?: string },
): { brand: string; model: string } {
  const resolved = resolveModelName(db, input.model_id, input.model_name);
  const brand = input.brand?.trim();
  if (brand) {
    // Explicit split from catalog/client: brand is authoritative, model is model_name.
    return { brand, model: input.model_name?.trim() || resolved };
  }
  // Backward-compatible: older clients send only model_name (or model_id).
  return { brand: resolved, model: resolved };
}

export function createPhonesNew(
  db: Db,
  input: {
    brand?: string;
    model_name?: string;
    model_id?: number;
    items: Array<{
      storage?: string;
      color?: string;
      serial?: string;
      imei: string;
      imei2?: string | null;
      cost_price: number;
      sale_price?: number;
    }>;
  },
): Array<Record<string, unknown>> {
  const { brand, model } = resolvePhoneBrandModel(db, input);
  const imeis = input.items.flatMap((item) =>
    [item.imei, item.imei2].filter(Boolean),
  ) as string[];
  const seen = new Set<string>();
  for (const imei of imeis) {
    if (seen.has(imei)) throw Errors.duplicateImei();
    seen.add(imei);
  }
  return db.transaction(() => {
    if (repo.findPhonesByImeis(db, imeis).length > 0)
      throw Errors.duplicateImei();
    const created = input.items.map((item) =>
      repo.insertPhone(db, {
        brand,
        model,
        storage: item.storage ?? null,
        color: item.color ?? null,
        serial: item.serial ?? null,
        imei: item.imei,
        imei2: item.imei2 ?? null,
        condition: "new",
        condition_notes: null,
        cost_price: item.cost_price,
        sale_price: item.sale_price ?? 0,
      }),
    );
    return created.map((id) => repo.findPhone(db, id)) as Array<
      Record<string, unknown>
    >;
  })();
}

export function createUsedPhone(
  db: Db,
  input: {
    brand?: string;
    model_name?: string;
    model_id?: number;
    imei: string;
    imei2?: string | null;
    serial?: string;
    cost_price: number;
    sale_price?: number;
    min_sale_price?: number;
    condition_notes?: string | null;
  },
): Record<string, unknown> {
  const { brand, model } = resolvePhoneBrandModel(db, input);
  return db.transaction(() => {
    const imeis = [input.imei, input.imei2].filter(Boolean) as string[];
    if (repo.findPhonesByImeis(db, imeis).length > 0)
      throw Errors.duplicateImei();
    const id = repo.insertPhone(db, {
      brand,
      model,
      storage: null,
      color: null,
      serial: input.serial ?? null,
      imei: input.imei,
      imei2: input.imei2 ?? null,
      condition: "used",
      condition_notes: input.condition_notes ?? null,
      cost_price: input.cost_price,
      sale_price: input.sale_price ?? 0,
      min_sale_price: input.min_sale_price ?? 0,
    });
    return repo.findPhone(db, id) as Record<string, unknown>;
  })();
}

export function getPhoneImages(db: Db, phoneId: number) {
  if (!repo.findPhone(db, phoneId)) throw Errors.phoneNotFound();
  return repo.listPhoneImages(db, phoneId);
}

export async function deletePhoneImage(
  db: Db,
  phoneId: number,
  imageId: number,
  imageDir: string,
): Promise<void> {
  if (!repo.findPhone(db, phoneId)) throw Errors.phoneNotFound();
  await imageService.deletePhoneImage(db, phoneId, imageId, imageDir);
}

export function getProductProfile(
  db: Db,
  id: number,
  pagination: { page: number; page_size: number },
) {
  const product = repo.findProduct(db, id);
  if (!product) throw Errors.productNotFound();
  const full = repo.productFull(db, id) ?? product;
  const history = repo.productHistory(db, id, pagination.page, pagination.page_size);
  const parse = (json: string | null): Record<string, unknown> | null => {
    if (!json) return null;
    try {
      return JSON.parse(json) as Record<string, unknown>;
    } catch {
      return null;
    }
  };
  const price_changes = history.audit.map((a) => ({
    id: a.id,
    at: a.at,
    action: a.action,
    before: parse(a.before_json),
    after: parse(a.after_json),
  }));
  return {
    product: full,
    balance: Number(full.current_qty ?? 0),
    movements: history.movements,
    movements_total: history.movements_total,
    movements_page: history.movements_page,
    movements_page_size: history.movements_page_size,
    purchases: history.purchases,
    sales: history.sales,
    price_changes,
  };
}

export function activateProduct(db: Db, id: number) {
  if (!repo.findProduct(db, id)) throw Errors.productNotFound();
  db.transaction(() => repo.setProductActive(db, id, true))();
  return repo.findProduct(db, id);
}
