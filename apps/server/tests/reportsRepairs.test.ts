import { describe, expect, it } from "vitest";
import type { Db } from "../src/db/index.js";
import { freshDb } from "../src/testUtils.js";
import { getRepairsReport, resolvePeriod } from "../src/services/reportsService.js";

function ticket(
  db: Db,
  t: {
    number: number;
    status: string;
    received_at: string;
    ready_at?: string;
    delivered_at?: string;
    cancelled_at?: string;
  },
): number {
  const info = db
    .prepare(
      `INSERT INTO repair_tickets(number, customer_name, customer_phone, device_model, fault,
                                  status, received_at, ready_at, delivered_at, cancelled_at)
       VALUES (?, 'عميل', '01000000000', 'موديل', 'عطل', ?, ?, ?, ?, ?)`,
    )
    .run(
      t.number,
      t.status,
      t.received_at,
      t.ready_at ?? null,
      t.delivered_at ?? null,
      t.cancelled_at ?? null,
    );
  return Number(info.lastInsertRowid);
}

function payment(db: Db, ticketId: number, type: string, amount: number, paidAt: string): void {
  db.prepare(
    "INSERT INTO repair_payments(ticket_id, type, amount, paid_at) VALUES (?, ?, ?, ?)",
  ).run(ticketId, type, amount, paidAt);
}

// Cairo is UTC+2 in December: Cairo 2026-12-05 = [2026-12-04 22:00, 2026-12-05 22:00) UTC.
function seed(db: Db): void {
  const t1 = ticket(db, {
    number: 1,
    status: "delivered",
    received_at: "2026-12-05 08:00:00",
    ready_at: "2026-12-05 10:00:00",
    delivered_at: "2026-12-05 12:00:00",
  });
  payment(db, t1, "deposit", 5000, "2026-12-05 08:30:00");
  payment(db, t1, "final", 15000, "2026-12-05 12:00:00");

  const t2 = ticket(db, { number: 2, status: "in_progress", received_at: "2026-12-04 21:30:00" });
  payment(db, t2, "deposit", 2000, "2026-12-04 21:30:00");

  ticket(db, { number: 3, status: "received", received_at: "2026-12-04 22:30:00" });

  const t4 = ticket(db, {
    number: 4,
    status: "cancelled",
    received_at: "2026-12-05 09:00:00",
    cancelled_at: "2026-12-05 11:00:00",
  });
  payment(db, t4, "deposit", 3000, "2026-12-05 09:10:00");
  payment(db, t4, "refund", 3000, "2026-12-05 11:00:00");
}

describe("getRepairsReport", () => {
  it("counts events and money inside the Cairo day", () => {
    const db = freshDb();
    seed(db);
    const report = getRepairsReport(db, resolvePeriod("2026-12-05", "2026-12-05"));
    expect(report.summary).toEqual({
      received: 3,
      ready: 1,
      delivered: 1,
      cancelled: 1,
      deposits_total: 8000,
      finals_total: 15000,
      refunds_total: 3000,
      collected_net: 20000,
      avg_ready_hours: 2,
    });
    expect(report.open_now).toEqual({ received: 1, in_progress: 1, ready: 0, total: 2 });
    expect(report.days).toEqual([
      { date: "2026-12-05", received: 3, delivered: 1, collected_net: 20000 },
    ]);
    db.close();
  });

  it("keeps events just before Cairo midnight on the previous day", () => {
    const db = freshDb();
    seed(db);
    const report = getRepairsReport(db, resolvePeriod("2026-12-04", "2026-12-04"));
    expect(report.summary).toEqual({
      received: 1,
      ready: 0,
      delivered: 0,
      cancelled: 0,
      deposits_total: 2000,
      finals_total: 0,
      refunds_total: 0,
      collected_net: 2000,
      avg_ready_hours: null,
    });
    expect(report.days).toEqual([
      { date: "2026-12-04", received: 1, delivered: 0, collected_net: 2000 },
    ]);
    db.close();
  });

  it("returns zeros and no days on an empty database", () => {
    const db = freshDb();
    const report = getRepairsReport(db, resolvePeriod("2026-12-01", "2026-12-05"));
    expect(report.summary).toEqual({
      received: 0,
      ready: 0,
      delivered: 0,
      cancelled: 0,
      deposits_total: 0,
      finals_total: 0,
      refunds_total: 0,
      collected_net: 0,
      avg_ready_hours: null,
    });
    expect(report.open_now).toEqual({ received: 0, in_progress: 0, ready: 0, total: 0 });
    expect(report.days).toEqual([]);
    db.close();
  });
});
