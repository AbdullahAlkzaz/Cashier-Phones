import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDb, migrate, type Db } from "../src/db/index.js";
import { addRepairDeposit, addRepairPart, createRepair, voidRepairPart, getRepairById } from "../src/services/repairsService.js";
import { printRepairReceipt } from "../src/services/print/printService.js";
import { toRepairReceiptData } from "../src/services/print/receiptData.js";
import { getPublicSettings } from "../src/services/settingsService.js";

let db: Db;
const sent: Buffer[] = [];
const send = async (_target: unknown, payload: Buffer) => { sent.push(payload); };

beforeEach(() => {
  sent.length = 0;
  db = openDb(":memory:"); migrate(db);
  db.prepare("INSERT OR REPLACE INTO settings(key, value) VALUES ('receipt_printer_host', '127.0.0.1')").run();
});
afterEach(() => { db.close(); });

function addProduct(name: string, cost: number, qty: number): number {
  const id = Number(db.prepare("INSERT INTO products(name, type, cost_price, sale_price, qty) VALUES (?, 'spare_part', ?, ?, ?)").run(name, cost, cost * 2, qty).lastInsertRowid);
  db.prepare("INSERT INTO stock_movements(product_id, qty_change, reason, unit_cost) VALUES (?, ?, 'purchase', ?)").run(id, qty, cost);
  db.prepare("INSERT INTO stock_lots(product_id, purchase_item_id, received_at, qty_in, qty_remaining, unit_cost) VALUES (?, NULL, '2026-11-01', ?, ?, ?)").run(id, qty, qty, cost);
  return id;
}
const newTicket = () => createRepair(db, { customer_name: "أحمد", customer_phone: "01012345678", device_model: "A15", fault: "شاشة مكسورة", estimated_price: 500000 }).id as number;

describe("repair receipt: parts table", () => {
  it("lists used parts by name and quantity only, skips returned ones, and carries no price or cost", async () => {
    const screen = addProduct("شاشة A15", 40000, 5);
    const id = newTicket();
    addRepairPart(db, id, { product_id: screen, qty: 2 });
    addRepairPart(db, id, { description: "لحام", qty: 1, unit_price: 25000, unit_cost: 9999 });
    const glue = addRepairPart(db, id, { description: "غراء", qty: 3, unit_price: 1000 });
    const glueId = (glue.parts as Array<{ id: number; description: string }>).find((p) => p.description === "غراء")!.id;
    voidRepairPart(db, id, glueId);
    addRepairDeposit(db, id, { amount: 100000 });

    const data = toRepairReceiptData(getPublicSettings(db), getRepairById(db, id));
    expect(data.itemsMode).toBe("qty-only");
    expect(data.itemsTitle).toBe("القطع المستخدمة");
    expect(data.items.map((i) => [i.name, i.qty])).toEqual([["شاشة A15", 2], ["لحام", 1]]);
    expect(data.items.every((i) => i.unitPrice === 0 && i.lineTotal === 0)).toBe(true);
    expect(data.summaryLines?.map((l) => l.label)).toEqual(["السعر المتفق عليه", "المدفوع", "المتبقي"]);
    for (const leaked of ["9999", "40000", "80000", "25000"]) expect(JSON.stringify(data)).not.toContain(leaked);

    await printRepairReceipt(db, id, { send });
    expect(sent).toHaveLength(1);
    expect([...sent[0]!.subarray(0, 2)]).toEqual([0x1b, 0x40]);
  });

  it("prints the info table without a parts table when no part was used", async () => {
    const id = newTicket();
    const data = toRepairReceiptData(getPublicSettings(db), getRepairById(db, id));
    expect(data.items).toEqual([]);
    expect(data.infoLines?.map((l) => l.label)).toEqual(["العميل", "التليفون", "الجهاز", "العطل"]);
    await printRepairReceipt(db, id, { send });
    expect(sent).toHaveLength(1);
  });
});
