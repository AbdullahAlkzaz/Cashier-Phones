import type { Db } from "../db/index.js";
import { Errors } from "../errors.js";
import * as repo from "../repositories/individualPurchasesRepository.js";
import * as purchasesRepo from "../repositories/purchasesRepository.js";
import { audit } from "./auditService.js";
import { normalizePhone, withPurchaseMoney } from "./purchasesService.js";

export function maskNationalId(value: unknown): string | null {
  if (typeof value !== "string" || value.length < 4) return null;
  return "*".repeat(value.length - 4) + value.slice(-4);
}

export function listIndividualPurchases(
  db: Db,
  input: { search: string; page: number; page_size: number },
) {
  const result = repo.listIndividualPurchases(db, {
    search: input.search,
    page: input.page,
    pageSize: input.page_size,
  });
  return {
    ...result,
    items: result.items.map(({ seller_national_id, ...rest }) =>
      withPurchaseMoney({
        ...rest,
        national_id_masked: maskNationalId(seller_national_id),
      }),
    ),
  };
}

// Full national id is returned only here (owner-only route) and every view is audited.
export function getIndividualPurchase(db: Db, id: number) {
  const seller = repo.getSeller(db, id);
  if (!seller || seller.seller_name === null) throw Errors.purchaseNotFound();
  const invoice = purchasesRepo.getPurchase(db, id);
  if (!invoice) throw Errors.purchaseNotFound();
  audit(db, {
    action: "individual_purchase.view",
    entity: "purchase_invoice",
    entityId: id,
    after: { viewed: "seller_details" },
  });
  return {
    ...invoice,
    seller: {
      name: seller.seller_name,
      phone: seller.seller_phone,
      national_id: seller.seller_national_id,
    },
    items: purchasesRepo.getPurchaseItems(db, id),
  };
}

export function lookupSeller(db: Db, phone: string) {
  const rows = repo.listBySellerPhone(db, normalizePhone(phone));
  const latest = rows[0];
  return {
    found: rows.length > 0,
    name: (latest?.seller_name as string | undefined) ?? null,
    national_id: (latest?.seller_national_id as string | undefined) ?? null,
    invoices: rows.map((row) => ({
      id: row.id,
      number: row.number,
      invoice_date: row.invoice_date,
      total: row.total,
      status: row.status,
    })),
  };
}
