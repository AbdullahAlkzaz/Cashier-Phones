import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDb, migrate, type Db } from "../src/db/index.js";
import { search, type SearchContext } from "../src/repositories/searchRepository.js";

let db: Db;
beforeEach(() => {
  db = openDb(":memory:");
  migrate(db);
  const supplier = Number(
    db.prepare("INSERT INTO suppliers(name) VALUES (?)").run("شركة النور").lastInsertRowid,
  );
  const add = db.prepare(
    `INSERT INTO purchase_invoices(number, kind, supplier_id, invoice_date, subtotal, total)
     VALUES (?, 'products', ?, ?, ?, ?)`,
  );
  add.run(41, supplier, "2026-11-30", 50_000, 50_000);
  add.run(42, supplier, "2026-12-01", 80_000, 80_000);
});
afterEach(() => {
  db.close();
});

const owner: SearchContext = { isOwner: true, permissions: [], userId: null, canViewAllRepairs: true };
const find = (q: string, ctx = owner) =>
  search(db, { q, types: ["purchase"], limit: 5, ctx });

describe("purchase invoices in global search", () => {
  it("finds an invoice by its number, with total and date", () => {
    const hits = find("42");
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({
      type: "purchase",
      title: "فاتورة شراء #42",
      route: "purchases",
      subtitle: "شركة النور",
      meta: { amount: 80_000, date: "2026-12-01" },
    });
  });

  it("finds the supplier's invoices by supplier name, newest first", () => {
    expect(find("النور").map((hit) => hit.number)).toEqual([42, 41]);
  });

  it("needs the purchases page permission", () => {
    const staff = { ...owner, isOwner: false, permissions: ["page.sales"] };
    expect(find("42", staff)).toEqual([]);
    const allowed = { ...owner, isOwner: false, permissions: ["page.purchases"] };
    expect(find("42", allowed)).toHaveLength(1);
  });
});
