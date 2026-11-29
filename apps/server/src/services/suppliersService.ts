import type { Db } from "../db/index.js";
import { Errors } from "../errors.js";
import * as repo from "../repositories/suppliersRepository.js";
import type {
  SupplierRow,
  SupplierStatusFilter,
} from "../repositories/suppliersRepository.js";
import { audit } from "./auditService.js";

type SupplierCategory = "phones" | "accessories" | "parts";
type Editable = Pick<
  SupplierRow,
  "name" | "phone" | "address" | "business" | "notes" | "categories"
>;

/** CSV storage keeps existing rows NULL; the order is stable for clean audits. */
function categoriesText(values: readonly SupplierCategory[] | undefined): string | null {
  if (!values) return null;
  const order: SupplierCategory[] = ["phones", "accessories", "parts"];
  const kept = order.filter((value) => values.includes(value));
  return kept.length ? kept.join(",") : null;
}

function nullable(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}
function editable(row: SupplierRow): Editable {
  return {
    name: row.name,
    phone: row.phone,
    address: row.address,
    business: row.business,
    notes: row.notes,
    categories: row.categories,
  };
}

export function getSuppliers(
  db: Db,
  input: {
    search: string;
    status: SupplierStatusFilter;
    category?: "phones" | "accessories" | "parts";
    payable_only?: boolean;
    today?: string;
  },
) {
  return repo.listSuppliers(db, {
    search: input.search,
    status: input.status,
    category: input.category,
    payableOnly: input.payable_only,
    today: input.today,
  });
}

export function createSupplier(
  db: Db,
  input: {
    name: string;
    phone?: string;
    address?: string;
    business?: string;
    notes?: string;
    categories?: readonly SupplierCategory[];
  },
): SupplierRow {
  return db.transaction(() => {
    if (repo.findSupplierByName(db, input.name))
      throw Errors.duplicateSupplier();
    const id = repo.insertSupplier(db, {
      name: input.name,
      phone: nullable(input.phone),
      address: nullable(input.address),
      business: nullable(input.business),
      notes: nullable(input.notes),
      categories: categoriesText(input.categories),
    });
    audit(db, {
      action: "supplier.create",
      entity: "supplier",
      entityId: id,
      after: {
        name: input.name,
        categories: categoriesText(input.categories),
      },
    });
    return repo.findSupplier(db, id)!;
  })();
}

export function updateSupplier(
  db: Db,
  id: number,
  input: {
    name?: string;
    phone?: string;
    address?: string;
    business?: string;
    notes?: string;
    categories?: readonly SupplierCategory[];
  },
): SupplierRow {
  return db.transaction(() => {
    const current = repo.findSupplier(db, id);
    if (!current) throw Errors.supplierNotFound();
    const before = editable(current);
    const after: Editable = {
      name: input.name ?? current.name,
      phone: input.phone === undefined ? current.phone : nullable(input.phone),
      address:
        input.address === undefined ? current.address : nullable(input.address),
      business:
        input.business === undefined
          ? current.business
          : nullable(input.business),
      notes: input.notes === undefined ? current.notes : nullable(input.notes),
      categories:
        input.categories === undefined
          ? current.categories
          : categoriesText(input.categories),
    };
    if (JSON.stringify(before) === JSON.stringify(after))
      throw Errors.supplierNoChange();
    if (
      after.name !== before.name &&
      repo.findSupplierByName(db, after.name, id)
    )
      throw Errors.duplicateSupplier();
    repo.updateSupplier(db, id, after);
    audit(db, {
      action: "supplier.update",
      entity: "supplier",
      entityId: id,
      before,
      after,
    });
    return repo.findSupplier(db, id)!;
  })();
}

export function setSupplierStatus(
  db: Db,
  id: number,
  input: { is_active: boolean; reason?: string },
): SupplierRow {
  return db.transaction(() => {
    const current = repo.findSupplier(db, id);
    if (!current) throw Errors.supplierNotFound();
    if ((current.is_active === 1) === input.is_active)
      throw Errors.supplierNoChange();
    repo.setSupplierActive(db, id, input.is_active);
    const reason = nullable(input.reason);
    audit(db, {
      action: input.is_active ? "supplier.activate" : "supplier.deactivate",
      entity: "supplier",
      entityId: id,
      before: { is_active: current.is_active === 1 },
      after: { is_active: input.is_active, ...(reason ? { reason } : {}) },
    });
    return repo.findSupplier(db, id)!;
  })();
}

function assertSupplier(db: Db, id: number): SupplierRow {
  const supplier = repo.findSupplier(db, id);
  if (!supplier) throw Errors.supplierNotFound();
  return supplier;
}

export function getSupplierSummary(
  db: Db,
  id: number,
  range: { date_from?: string; date_to?: string },
) {
  const supplier = assertSupplier(db, id);
  return {
    supplier,
    stats: repo.supplierStats(db, id, {
      dateFrom: range.date_from,
      dateTo: range.date_to,
    }),
  };
}

export function getSupplierPurchases(
  db: Db,
  id: number,
  input: {
    date_from?: string;
    date_to?: string;
    status: "posted" | "void" | "all";
    page: number;
    page_size: number;
  },
) {
  assertSupplier(db, id);
  return repo.listSupplierPurchases(db, id, {
    dateFrom: input.date_from,
    dateTo: input.date_to,
    status: input.status,
    page: input.page,
    pageSize: input.page_size,
  });
}

export function getSupplierTopProducts(
  db: Db,
  id: number,
  input: { date_from?: string; date_to?: string; limit: number },
) {
  assertSupplier(db, id);
  return repo.listSupplierTopProducts(db, id, {
    dateFrom: input.date_from,
    dateTo: input.date_to,
    limit: input.limit,
  });
}

export function getSupplierPhones(
  db: Db,
  id: number,
  input: { search: string; page: number; page_size: number },
) {
  assertSupplier(db, id);
  return repo.listSupplierPhones(db, id, {
    search: input.search,
    page: input.page,
    pageSize: input.page_size,
  });
}
