import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  supplierStatementSchema,
  supplierSummarySchema,
} from "@cashier/shared";
import { openDb, migrate, type Db } from "../src/db/index.js";
import { buildApp } from "../src/app.js";
import { OwnerSessions } from "../src/auth/ownerSession.js";

const CLOCK = Date.parse("2026-11-29T10:00:00Z");
let db: Db;
let app: Awaited<ReturnType<typeof buildApp>>;
let supplierId: number;
let ownerToken: string;

const json = (r: { body: string }) => JSON.parse(r.body) as Record<string, any>;

beforeEach(async () => {
  db = openDb(":memory:");
  migrate(db);
  app = await buildApp({
    db,
    sessions: new OwnerSessions(() => CLOCK + 1_000_000),
    authClock: () => CLOCK,
  });
  await app.inject({
    method: "POST",
    url: "/api/v1/setup",
    payload: { password: "supersecret1" },
  });
  const unlocked = await app.inject({
    method: "POST",
    url: "/api/v1/owner/unlock",
    payload: { password: "supersecret1" },
  });
  ownerToken = json(unlocked).token as string;
  supplierId = Number(
    db.prepare("INSERT INTO suppliers(name) VALUES (?)").run("مورد الكشف").lastInsertRowid,
  );
});

afterEach(async () => {
  await app.close();
  db.close();
});

function headers(): Record<string, string> {
  return { "x-owner-token": ownerToken };
}

function seedHistory(): void {
  db.prepare(
    "INSERT INTO purchase_invoices(number,kind,supplier_id,invoice_date,subtotal,total,status) VALUES (1,'products',?, '2026-11-01',10000,10000,'posted')",
  ).run(supplierId);
  const id = (
    db.prepare("SELECT id FROM purchase_invoices WHERE number = 1").get() as { id: number }
  ).id;

  const pay = (amount: number) => {
    const tx = Number(
      db
        .prepare(
          `INSERT INTO transactions(account_id,direction,amount,kind,ref_type,ref_id,description,business_unit,at)
           VALUES ((SELECT id FROM accounts WHERE code='shop'),'out',?,'purchase','supplier_payment',?,'دفع دين المورد','shop','2026-11-29T10:00:00Z')`,
        )
        .run(amount, supplierId).lastInsertRowid,
    );
    db.prepare(
      "INSERT INTO payment_allocations(party_type,doc_type,doc_id,transaction_id,amount) VALUES ('supplier','purchase_invoice',?,?,?)",
    ).run(id, tx, amount);
    return tx;
  };
  pay(3000);

  db.prepare(
    `INSERT INTO purchase_returns(number,purchase_invoice_id,supplier_id,return_date,subtotal,total_refund,debt_reduction)
     VALUES (1,?,?,'2026-11-20',1000,1000,1000)`,
  ).run(id, supplierId);

  db.prepare(
    `INSERT INTO supplier_payment_schedule(supplier_id,due_date,original_due_date,postpone_count,amount,status)
     VALUES (?, '2026-11-20','2026-11-20',0,5000,'scheduled')`,
  ).run(supplierId);

  const linkedTx = pay(1000);
  db.prepare(
    `INSERT INTO supplier_payment_schedule(supplier_id,due_date,original_due_date,postpone_count,amount,status,payment_transaction_id)
     VALUES (?, '2026-12-05','2026-12-05',0,1000,'paid',?)`,
  ).run(supplierId, linkedTx);
}

describe("supplier statement read model", () => {
  it("keeps a chronological running balance; scheduled rows never change it", async () => {
    seedHistory();
    const res = await app.inject({
      url: `/api/v1/suppliers/${supplierId}/statement`,
      headers: headers(),
    });
    expect(res.statusCode).toBe(200);
    const statement = json(res);
    expect(
      statement.lines.map((line: any) => ({
        type: line.type,
        date: line.date,
        amount: line.amount,
        balance_after: line.balance_after,
      })),
    ).toEqual([
      { type: "purchase", date: "2026-11-01", amount: 10000, balance_after: 10000 },
      { type: "return", date: "2026-11-20", amount: -1000, balance_after: 9000 },
      { type: "schedule", date: "2026-11-20", amount: 0, balance_after: 9000 },
      { type: "payment", date: "2026-11-29", amount: -3000, balance_after: 6000 },
      { type: "payment", date: "2026-11-29", amount: -1000, balance_after: 5000 },
      { type: "schedule", date: "2026-12-05", amount: 0, balance_after: 5000 },
    ]);
    expect(statement.cards).toMatchObject({
      purchases: 10000,
      returns: 1000,
      paid: 4000,
      remaining: 5000,
    });
    expect(statement.total_remaining).toBe(5000);
  });

  it("returns the drawer/wallet from transactions.account_id and the linked due date", async () => {
    seedHistory();
    const statement = json(
      await app.inject({
        url: `/api/v1/suppliers/${supplierId}/statement`,
        headers: headers(),
      }),
    );
    const payments = statement.lines.filter((line: any) => line.type === "payment");
    expect(payments).toHaveLength(2);
    expect(payments[0].method).toBe("خزنة المحل");
    expect(payments[0].recorder).toBeNull();
    expect(payments[1].schedule_date).toBe("2026-12-05");
    expect(statement.lines.find((line: any) => line.type === "purchase").method).toBeNull();
  });

  it("filters the statement by status and Cairo dates", async () => {
    seedHistory();
    const base = `/api/v1/suppliers/${supplierId}/statement`;
    const unpaid = json(
      await app.inject({ url: `${base}?status=unpaid`, headers: headers() }),
    );
    expect(unpaid.lines.map((line: any) => line.type)).toEqual(["purchase"]);
    const paid = json(
      await app.inject({ url: `${base}?status=paid`, headers: headers() }),
    );
    expect(paid.lines.map((line: any) => line.type)).toEqual([
      "return",
      "payment",
      "payment",
    ]);
    const ranged = json(
      await app.inject({
        url: `${base}?date_from=2026-11-20&date_to=2026-11-30`,
        headers: headers(),
      }),
    );
    expect(ranged.lines.map((line: any) => line.date)).toEqual([
      "2026-11-20",
      "2026-11-20",
      "2026-11-29",
      "2026-11-29",
    ]);
  });

  it("publishes statement and summary bodies that match the shared read schemas", async () => {
    seedHistory();
    const statementRes = await app.inject({
      url: `/api/v1/suppliers/${supplierId}/statement`,
      headers: headers(),
    });
    const summaryRes = await app.inject({
      url: `/api/v1/suppliers/${supplierId}/summary`,
      headers: headers(),
    });
    expect(statementRes.statusCode).toBe(200);
    expect(summaryRes.statusCode).toBe(200);
    const statement = supplierStatementSchema.parse(json(statementRes));
    const summary = supplierSummarySchema.parse(json(summaryRes));
    expect(statement.cards).toEqual({
      purchases: 10000,
      returns: 1000,
      paid: 4000,
      remaining: 5000,
    });
    expect(summary.stats.invoice_count).toBe(1);
  });

  it("returns list metrics from one query using the injected Cairo clock", async () => {
    seedHistory();
    const rows = json(
      await app.inject({ url: "/api/v1/suppliers?status=all", headers: headers() }),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: supplierId,
      balance: 5000,
      next_due_date: "2026-11-20",
      is_overdue: 1,
      last_purchase_at: "2026-11-01",
      unpaid_invoices_count: 1,
      has_phone_purchases: 0,
    });
  });
});
