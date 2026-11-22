import { describe, expect, test } from "vitest";
import * as accountsRepo from "../repositories/accountsRepository.js";
import * as inventoryRepo from "../repositories/inventoryRepository.js";
import { insertStockLot } from "./fifoService.js";
import * as repairsService from "./repairsService.js";
import { freshDb, nullBusinessUnitCount, signedSum } from "../testUtils.js";

type Db = ReturnType<typeof freshDb>;

function setup(db: Db, qty: number) {
  const product = inventoryRepo.insertProduct(db, {
    name: "قطعة",
    type: "spare_part",
    cost_price: 100,
    sale_price: 200,
    min_qty: 0,
    sku: null,
    barcode: null,
    category_id: null,
  });
  db.prepare(
    "INSERT INTO stock_movements(product_id, qty_change, reason, unit_cost) VALUES (?, ?, 'purchase', 100)",
  ).run(product, qty);
  db.prepare("UPDATE products SET qty = ?").run(qty);
  insertStockLot(db, {
    product_id: product,
    purchase_item_id: null,
    received_at: "2026-01-01",
    qty,
    unit_cost: 100,
  });
  const shop = accountsRepo.findAccount(db, "shop")!;
  const repair = accountsRepo.findAccount(db, "repair")!;
  const ticket = repairsService.createRepair(db, {
    customer_name: "أحمد",
    customer_phone: "0123456789",
    device_model: "Galaxy A10",
    fault: "شاحن",
  }) as { id: number };
  return { product, shop, repair, ticket };
}

function balanceOf(db: Db, code: "shop" | "repair"): number {
  return accountsRepo.balanceOf(db, accountsRepo.findAccount(db, code)!.id);
}

describe("A1: a stock part's cost must not move cash (repairsService)", () => {
  test("addRepairPart: stock + FIFO lots move, account balances do not", () => {
    const db = freshDb();
    const { product, shop, repair, ticket } = setup(db, 5);
    const before = { shop: balanceOf(db, "shop"), repair: balanceOf(db, "repair") };

    const part = repairsService.addRepairPart(db, ticket.id, {
      product_id: product,
      qty: 2,
    }) as { id: number };

    expect(balanceOf(db, "shop")).toBe(before.shop);
    expect(balanceOf(db, "repair")).toBe(before.repair);
    expect(db.prepare("SELECT qty FROM products WHERE id = ?").get(product)).toMatchObject({ qty: 3 });
    expect(db.prepare("SELECT COUNT(*) AS n FROM stock_movements WHERE ref_type = 'repair_part' AND ref_id = ?").get(part.id)).toMatchObject({ n: 1 });
    expect(db.prepare("SELECT qty_remaining FROM stock_lots WHERE product_id = ? AND qty_remaining > 0").get(product)).toMatchObject({ qty_remaining: 3 });
    expect(db.prepare("SELECT cost_total, unit_cost, qty FROM repair_parts WHERE id = ?").get(part.id)).toMatchObject({ cost_total: 200, unit_cost: 100, qty: 2 });
    expect(db.prepare("SELECT qty, unit_cost FROM repair_part_lots WHERE part_id = ?").all(part.id).length).toBe(1);
  });

  test("voidRepairPart: stock + lots restore, account balances do not change", () => {
    const db = freshDb();
    const { product, shop, repair, ticket } = setup(db, 5);
    const before = { shop: balanceOf(db, "shop"), repair: balanceOf(db, "repair") };

    const part = repairsService.addRepairPart(db, ticket.id, { product_id: product, qty: 2 }) as { id: number };
    repairsService.voidRepairPart(db, ticket.id, part.id);

    expect(balanceOf(db, "shop")).toBe(before.shop);
    expect(balanceOf(db, "repair")).toBe(before.repair);
    expect(db.prepare("SELECT qty FROM products WHERE id = ?").get(product)).toMatchObject({ qty: 5 });
    expect(db.prepare("SELECT qty_remaining FROM stock_lots WHERE product_id = ? AND qty_remaining > 0").get(product)).toMatchObject({ qty_remaining: 5 });
    expect(db.prepare("SELECT COUNT(*) AS n FROM repair_parts WHERE id = ? AND voided_at IS NOT NULL").get(part.id)).toMatchObject({ n: 1 });
  });

  test("invariant (a): balance == sum(transactions) per account; (b) no NULL business_unit", () => {
    const db = freshDb();
    const { product, ticket } = setup(db, 5);
    repairsService.addRepairPart(db, ticket.id, { product_id: product, qty: 2 });
    for (const acc of accountsRepo.listAccounts(db)) {
      expect(accountsRepo.balanceOf(db, acc.id)).toBe(signedSum(db, acc.id));
    }
    expect(nullBusinessUnitCount(db)).toBe(0);
  });
});
