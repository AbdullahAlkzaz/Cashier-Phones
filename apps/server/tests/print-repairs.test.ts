import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDb, migrate, type Db } from "../src/db/index.js";
import { buildApp } from "../src/app.js";
import { OwnerSessions } from "../src/auth/ownerSession.js";
import { addRepairDeposit, cancelRepair, createRepair, deliverRepair, getRepairById, setRepairStatus } from "../src/services/repairsService.js";
import { printRepairReceipt } from "../src/services/print/printService.js";
import { toRepairReceiptData } from "../src/services/print/receiptData.js";
import { getPublicSettings } from "../src/services/settingsService.js";

let db: Db;
let app: Awaited<ReturnType<typeof buildApp>>;
const sent: Buffer[] = [];
const send = async (_target: unknown, payload: Buffer) => { sent.push(payload); };

beforeEach(async () => {
  sent.length = 0;
  db = openDb(":memory:"); migrate(db);
  db.prepare("INSERT OR REPLACE INTO settings(key, value) VALUES ('receipt_printer_host', '127.0.0.1')").run();
  app = await buildApp({ db, sessions: new OwnerSessions(() => 1_000_000) });
});
afterEach(async () => { await app.close(); db.close(); });

const ticket = (extra: Record<string, unknown> = {}) =>
  createRepair(db, { customer_name: "أحمد", customer_phone: "01012345678", device_model: "A15", fault: "شاشة مكسورة", lock_code: "7391", accessories: "شريحة", ...extra } as Parameters<typeof createRepair>[1]).id as number;
const data = (id: number) => toRepairReceiptData(getPublicSettings(db), getRepairById(db, id));
const line = (id: number, label: string) => data(id).summaryLines?.find((l) => l.label === label);

describe("repair receipt printing", () => {
  it("sends one ESC/POS job and never prints the lock code", async () => {
    const id = ticket();
    addRepairDeposit(db, id, { amount: 5000 });
    await printRepairReceipt(db, id, { send });
    expect(sent).toHaveLength(1);
    const payload = sent[0]!;
    expect([...payload.subarray(0, 2)]).toEqual([0x1b, 0x40]);
    expect([...payload.subarray(payload.length - 3)]).toEqual([0x1d, 0x56, 0x01]);
    const d = data(id);
    expect(JSON.stringify(d)).not.toContain("7391");
    expect(d).toMatchObject({ title: "إيصال استلام صيانة", numberLabel: "رقم التذكرة", number: 1, itemsMode: "qty-only" });
    expect(d.infoLines?.map((l) => l.label)).toEqual(["العميل", "التليفون", "الجهاز", "العطل", "الملحقات"]);
  });

  it("without a price it says so, and still shows what was paid", () => {
    const id = ticket();
    addRepairDeposit(db, id, { amount: 5000 });
    expect(data(id).summaryLines?.map((l) => l.label)).toEqual(["السعر", "المدفوع"]);
    expect(line(id, "السعر")?.value).toBe("يُحدد بعد الفحص");
    expect(line(id, "المدفوع")?.value).toContain("50");
  });

  it("shows agreed price, paid and remaining; delivery leaves nothing remaining", async () => {
    const id = ticket({ estimated_price: 20000 });
    addRepairDeposit(db, id, { amount: 5000 });
    expect(data(id).summaryLines?.map((l) => l.label)).toEqual(["السعر المتفق عليه", "المدفوع", "المتبقي"]);
    expect(line(id, "المتبقي")?.value).toContain("150");
    setRepairStatus(db, id, "in_progress");
    setRepairStatus(db, id, "ready");
    deliverRepair(db, id, { final_price: 20000 });
    expect(line(id, "المدفوع")?.value).toContain("200");
    expect(line(id, "المتبقي")?.value).toMatch(/^0\b/);
    expect(data(id).title).toBe("إيصال تسليم صيانة");
    await printRepairReceipt(db, id, { send });
    expect(sent).toHaveLength(1);
  });

  it("refuses to print a cancelled ticket and an unknown ticket", async () => {
    const id = ticket();
    cancelRepair(db, id, { reason: "إلغاء", refund_amount: 0, return_part_ids: [] });
    await expect(printRepairReceipt(db, id, { send })).rejects.toMatchObject({ code: "REPAIR_CANCELLED" });
    await expect(printRepairReceipt(db, 999, { send })).rejects.toMatchObject({ code: "REPAIR_NOT_FOUND" });
    expect(sent).toHaveLength(0);
  });

  it("the HTTP route renders the receipt and reports a missing printer clearly", async () => {
    const id = ticket();
    db.prepare("UPDATE settings SET value = '' WHERE key = 'receipt_printer_host'").run();
    const response = await app.inject({ method: "POST", url: `/api/v1/print/repairs/${id}` });
    expect(response.statusCode).toBe(400);
    expect(JSON.parse(response.body).code).toBe("PRINTER_NOT_CONFIGURED");
  });
});
