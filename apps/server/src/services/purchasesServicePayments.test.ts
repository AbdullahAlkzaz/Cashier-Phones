import { describe, expect, test } from "vitest";
import { purchaseCreateSchema } from "@cashier/shared";
import * as accountsRepo from "../repositories/accountsRepository.js";
import * as inventoryRepo from "../repositories/inventoryRepository.js";
import * as suppliersRepo from "../repositories/suppliersRepository.js";
import { freshDb } from "../testUtils.js";
import { postCash } from "./paymentsService.js";
import * as purchasesService from "./purchasesService.js";
import * as returnsService from "./returnsService.js";

type Db = ReturnType<typeof freshDb>;

type Split = { account: string; amount: number };

function purchaseWithPayments(
  db: Db,
  product: number,
  supplier: number,
  qty: number,
  payments: Split[] | undefined,
  ctx?: { isOwner?: boolean },
) {
  return purchasesService.createPurchase(
    db,
    {
      kind: "products",
      supplier_id: supplier,
      invoice_date: "2026-11-22",
      items: [{ kind: "product", product_id: product, qty, unit_cost: 100 }],
      payments,
    },
    ctx,
  );
}

function seedSupplier(db: Db) {
  return suppliersRepo.insertSupplier(db, {
    name: "مورد اختبار",
    phone: "0123456789",
    address: null,
    business: null,
    notes: null,
  });
}

function seedProduct(db: Db) {
  return inventoryRepo.insertProduct(db, {
    name: "قطعة",
    type: "accessory",
    cost_price: 100,
    sale_price: 200,
    min_qty: 0,
    sku: null,
    barcode: null,
    category_id: null,
  });
}

function purchase(db: Db, product: number, supplier: number, qty = 2) {
  return purchasesService.createPurchase(db, {
    kind: "products",
    supplier_id: supplier,
    invoice_date: "2026-11-22",
    items: [{ kind: "product", product_id: product, qty, unit_cost: 100 }],
  });
}

describe("A3: purchase cash goes through postCash (shop drawer, main safe for the owner)", () => {
  test("createPurchase posts kind 'purchase' direction 'out' with business_unit 'shop'", () => {
    const db = freshDb();
    const supplier = seedSupplier(db);
    const product = seedProduct(db);
    const invoice = purchase(db, product, supplier);
    const row = db
      .prepare("SELECT direction, kind, business_unit, ref_type FROM transactions WHERE kind = 'purchase'")
      .get() as { direction: string; kind: string; business_unit: string; ref_type: string };
    expect(row).toMatchObject({
      direction: "out",
      kind: "purchase",
      business_unit: "shop",
      ref_type: "purchase_invoice",
    });
    expect(invoice.id).toBeGreaterThan(0);
  });

  test("createPurchase: staff path warns DRAWER_LOW when the shop drawer is short", () => {
    const db = freshDb();
    const supplier = seedSupplier(db);
    const product = seedProduct(db);
    const invoice = purchase(db, product, supplier);
    expect(invoice.warning).toMatchObject({ code: "DRAWER_LOW" });
  });

  test("createPurchase: no warning when the drawer covers the amount", () => {
    const db = freshDb();
    postCash(db, {
      direction: "in",
      kind: "sale",
      unit: "shop",
      defaultAccount: "shop",
      refType: "sales_invoice",
      refId: 1,
      description: "محطز",
      total: 5000,
    });
    const supplier = seedSupplier(db);
    const product = seedProduct(db);
    const invoice = purchase(db, product, supplier, 1);
    expect(invoice.warning).toBeUndefined();
    expect(accountsRepo.balanceOf(db, accountsRepo.findAccount(db, "shop")!.id)).toBe(4900);
  });
});

describe("A3: purchase create accepts payments (schema) + main safe is owner-only", () => {
  test("purchaseCreateSchema parses payments like saleCreateSchema", () => {
    const parsed = purchaseCreateSchema.parse({
      kind: "products",
      supplier_id: 1,
      invoice_date: "2026-11-22",
      items: [{ kind: "product", product_id: 1, qty: 1, unit_cost: 100 }],
      payments: [{ account: "shop", amount: 100 }],
    });
    expect(parsed.payments).toEqual([{ account: "shop", amount: 100 }]);
  });

  test("createPurchase from the main safe: owner-only (A3)", () => {
    const db = freshDb();
    const supplier = seedSupplier(db);
    const product = seedProduct(db);
    const main = accountsRepo.findAccount(db, "main")!;
    // Staff cannot pay from the main safe.
    expect(() =>
      purchaseWithPayments(db, product, supplier, 2, [{ account: "main", amount: 200 }]),
    ).toThrow();
    // Owner unlocked: the purchase row lands on the main account, business_unit 'shop'.
    const invoice = purchaseWithPayments(
      db,
      product,
      supplier,
      2,
      [{ account: "main", amount: 200 }],
      { isOwner: true },
    );
    expect(invoice.id).toBeGreaterThan(0);
    const row = db
      .prepare("SELECT account_id, business_unit FROM transactions WHERE kind = 'purchase'")
      .get() as { account_id: number; business_unit: string };
    expect(row).toMatchObject({ account_id: main.id, business_unit: "shop" });
    expect(accountsRepo.balanceOf(db, main.id)).toBe(-200);
  });
});

describe("A3: purchase returns move to postCash (direction in, shop)", () => {
  test("createPurchaseReturn posts kind 'purchase_return' direction 'in' business_unit 'shop'", () => {
    const db = freshDb();
    const supplier = seedSupplier(db);
    const product = seedProduct(db);
    const invoice = purchase(db, product, supplier);
    const item = db
      .prepare("SELECT id FROM purchase_items WHERE invoice_id = ?")
      .get(invoice.id) as { id: number };
    returnsService.createPurchaseReturn(db, {
      purchase_invoice_id: Number(invoice.id),
      return_date: "2026-11-22",
      items: [{ purchase_item_id: item.id, qty: 1 }],
    });
    const row = db
      .prepare("SELECT direction, kind, business_unit FROM transactions WHERE kind = 'purchase_return'")
      .get() as { direction: string; kind: string; business_unit: string };
    expect(row).toMatchObject({ direction: "in", kind: "purchase_return", business_unit: "shop" });
  });
});
