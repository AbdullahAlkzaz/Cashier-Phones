import { describe, expect, it } from "vitest";
import { freshDb } from "../src/testUtils.js";
import type { RepairViewer } from "../src/services/repairsAccess.js";
import {
  addRepairPart,
  createRepair,
  getRepairById,
  getRepairs,
  setRepairStatus,
  updateRepair,
} from "../src/services/repairsService.js";

const listInput = { search: "", status: "all", page: 1, page_size: 20, date_from: undefined, date_to: undefined };

const techViewer = (id: number): RepairViewer => ({
  isOwner: false,
  userId: id,
  can: (p) =>
    [
      "action.repair.status",
      "action.repair.addPart",
      "action.repair.work",
      "action.repair.requestPrice",
      "action.repair.collectPayment",
      "action.repair.deliver",
      "page.repairs",
    ].includes(p),
});
const ownerViewer: RepairViewer = { isOwner: true, userId: 99, can: () => true };

function makeTicket(db: ReturnType<typeof freshDb>, number = 1) {
  db.prepare(
    `INSERT INTO repair_tickets(id, number, customer_name, customer_phone, device_model, fault, status)
     VALUES (?, ?, 'عميل', '01000000000', 'A15', 'شاشة', 'received')`,
  ).run(number, 100 + number);
  return number;
}

describe("repair actions source of truth", () => {
  it("unassigned ticket: technician A can start, list/detail actions match", () => {
    const db = freshDb();
    const id = makeTicket(db, 1);
    const A = techViewer(1);
    const detail = getRepairById(db, id, A) as any;
    const list = getRepairs(db, listInput, undefined, A).items[0] as any;
    expect(detail.actions.start).toBe(true);
    expect(detail.actions.finish).toBe(false); // still received
    expect(detail.actions.add_part).toBe(true);
    expect(detail.actions.edit).toBe(true);
    expect(detail.actions.reassign).toBe(false);
    expect(list.actions).toEqual(detail.actions);

    const started = setRepairStatus(db, id, "in_progress", A.userId, A) as any;
    expect(started.status).toBe("in_progress");
    expect(started.actions.finish).toBe(true);
    expect(started.actions.start).toBe(false);
    db.close();
  });

  it("technician B is rejected on ticket started by A; A and owner allowed; list/detail match", () => {
    const db = freshDb();
    const id = makeTicket(db, 1);
    const A = techViewer(1);
    const B = techViewer(2);
    // A starts
    setRepairStatus(db, id, "in_progress", A.userId, A);

    const detailA = getRepairById(db, id, A) as any;
    const detailB = getRepairById(db, id, B) as any;
    const detailOwner = getRepairById(db, id, ownerViewer) as any;
    const listB = getRepairs(db, listInput, undefined, B).items[0] as any;
    const listA = getRepairs(db, listInput, undefined, A).items[0] as any;

    // B (other tech) sees false for work actions
    expect(detailB.actions.finish).toBe(false);
    expect(detailB.actions.add_part).toBe(false);
    expect(detailB.actions.edit).toBe(false);
    expect(detailB.actions.start).toBe(false);
    expect(listB.actions).toEqual(detailB.actions);

    // A (assigned) sees true
    expect(detailA.actions.finish).toBe(true);
    expect(detailA.actions.add_part).toBe(true);
    expect(detailA.actions.edit).toBe(true);
    expect(listA.actions).toEqual(detailA.actions);

    // owner sees true
    expect(detailOwner.actions.finish).toBe(true);
    expect(detailOwner.actions.add_part).toBe(true);
    expect(detailOwner.actions.edit).toBe(true);

    // actual rejection for B (same function that computed false)
    expect(() => setRepairStatus(db, id, "ready", null, B)).toThrow();
    expect(() => addRepairPart(db, id, { source: "external", description: "قطعة", qty: 1, unit_cost: 100, unit_price: 200 }, B)).toThrow();
    expect(() => updateRepair(db, id, { notes: "x" }, B)).toThrow();

    // actual success for A
    const edited = updateRepair(db, id, { notes: "ملاحظة" }, A) as any;
    expect(edited.notes).toBe("ملاحظة");
    const part = addRepairPart(db, id, { source: "external", description: "بطارية", qty: 1, unit_cost: 100, unit_price: 200 }, A) as any;
    expect(part.parts.length).toBe(1);
    const done = setRepairStatus(db, id, "ready", null, A) as any;
    expect(done.status).toBe("ready");

    db.close();
  });

  it("owner can act on ticket assigned to another technician", () => {
    const db = freshDb();
    const id = makeTicket(db, 1);
    const A = techViewer(1);
    setRepairStatus(db, id, "in_progress", A.userId, A);
    const done = setRepairStatus(db, id, "ready", null, ownerViewer) as any;
    expect(done.status).toBe("ready");
    db.close();
  });

  it("does not add financial fields for non-owner because of actions", () => {
    const db = freshDb();
    const id = makeTicket(db, 1);
    const A = techViewer(1);
    const detail = getRepairById(db, id, A) as any;
    // these fields exist in the raw detail; redaction happens at route via redactForStaff
    // actions must not introduce any financial field
    expect(detail.actions).toBeTruthy();
    expect(Object.keys(detail.actions).sort()).toEqual(
      ["add_part", "deliver", "deposit", "edit", "finish", "price_change", "reassign", "start"].sort(),
    );
    // no unexpected money keys added by actions (actions itself is boolean map)
    for (const v of Object.values(detail.actions)) expect(typeof v).toBe("boolean");
    db.close();
  });
});
