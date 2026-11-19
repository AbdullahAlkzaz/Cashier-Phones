import type { Db } from "../db/index.js";

export type SupplierRow = {
  id: number;
  name: string;
  phone: string | null;
  address: string | null;
  business: string | null;
  notes: string | null;
  is_active: number;
  updated_at: string | null;
};
export type SupplierStatusFilter = "active" | "inactive" | "all";

const COLUMNS =
  "id, name, phone, address, business, notes, is_active, updated_at";

export function listSuppliers(
  db: Db,
  input: { search: string; status: SupplierStatusFilter },
): SupplierRow[] {
  const where = [
    "(name LIKE @q OR IFNULL(phone, '') LIKE @q OR IFNULL(business, '') LIKE @q)",
  ];
  if (input.status === "active") where.push("is_active = 1");
  if (input.status === "inactive") where.push("is_active = 0");
  return db
    .prepare(
      `SELECT ${COLUMNS} FROM suppliers WHERE ${where.join(" AND ")} ORDER BY name COLLATE NOCASE, id LIMIT 200`,
    )
    .all({ q: `%${input.search}%` }) as SupplierRow[];
}

export function findSupplier(db: Db, id: number): SupplierRow | undefined {
  return db
    .prepare(`SELECT ${COLUMNS} FROM suppliers WHERE id = ?`)
    .get(id) as SupplierRow | undefined;
}

export function findSupplierByName(
  db: Db,
  name: string,
  excludeId = 0,
): { id: number } | undefined {
  return db
    .prepare("SELECT id FROM suppliers WHERE name = ? COLLATE NOCASE AND id != ?")
    .get(name, excludeId) as { id: number } | undefined;
}

export function insertSupplier(
  db: Db,
  input: {
    name: string;
    phone: string | null;
    address: string | null;
    business: string | null;
    notes: string | null;
  },
): number {
  return Number(
    db
      .prepare(
        "INSERT INTO suppliers(name, phone, address, business, notes) VALUES (@name, @phone, @address, @business, @notes)",
      )
      .run(input).lastInsertRowid,
  );
}

export function updateSupplier(
  db: Db,
  id: number,
  input: {
    name: string;
    phone: string | null;
    address: string | null;
    business: string | null;
    notes: string | null;
  },
): void {
  db.prepare(
    "UPDATE suppliers SET name = @name, phone = @phone, address = @address, business = @business, notes = @notes, updated_at = datetime('now') WHERE id = @id",
  ).run({ ...input, id });
}

export function setSupplierActive(db: Db, id: number, active: boolean): void {
  db.prepare(
    "UPDATE suppliers SET is_active = ?, updated_at = datetime('now') WHERE id = ?",
  ).run(active ? 1 : 0, id);
}
