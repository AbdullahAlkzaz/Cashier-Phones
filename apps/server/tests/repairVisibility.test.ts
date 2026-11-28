import { describe, expect, it } from "vitest";
import { freshDb } from "../src/testUtils.js";
import { getRepairs, setRepairStatus } from "../src/services/repairsService.js";

const listInput = {
  search: "",
  status: "all",
  page: 1,
  page_size: 20,
  date_from: undefined,
  date_to: undefined,
};

function ticket(db: ReturnType<typeof freshDb>, id: number, technicianId: number | null) {
  db.prepare(
    `INSERT INTO repair_tickets(id, number, customer_name, customer_phone, device_model, fault, status, technician_id)
     VALUES (?, ?, ?, ?, ?, ?, 'received', ?)`,
  ).run(id, 100 + id, `عميل ${id}`, "01012345678", "A15", "عطل", technicianId);
}

describe("technician ticket scope", () => {
  it("returns only unassigned tickets plus the signed-in technician's tickets", () => {
    const db = freshDb();
    ticket(db, 1, null);
    ticket(db, 2, 7);
    ticket(db, 3, 8);
    ticket(db, 4, 7);

    const all = getRepairs(db, listInput);
    expect(all.items.map((row) => row.id)).toEqual([4, 3, 2, 1]);

    const technician = getRepairs(db, listInput, { userId: 7 });
    expect(technician.items.map((row) => row.id).sort()).toEqual([1, 2, 4]);
    expect(technician.total).toBe(3);

    const cashier = getRepairs(db, listInput, undefined);
    expect(cashier.total).toBe(4);
    db.close();
  });

  it("assigns the signed-in user when a ticket starts in_progress", () => {
    const db = freshDb();
    ticket(db, 1, null);
    ticket(db, 2, null);

    setRepairStatus(db, 1, "in_progress", 7);
    setRepairStatus(db, 2, "in_progress");

    const rows = db
      .prepare("SELECT id, status, technician_id FROM repair_tickets ORDER BY id")
      .all() as { id: number; status: string; technician_id: number | null }[];
    expect(rows[0]).toMatchObject({ status: "in_progress", technician_id: 7 });
    expect(rows[1]).toMatchObject({ status: "in_progress", technician_id: null });
    db.close();
  });

  it("returns no tickets when auth is enforced but there is no session", () => {
    const db = freshDb();
    ticket(db, 1, null);
    expect(getRepairs(db, listInput, { userId: null }).items).toEqual([]);
    db.close();
  });
});
