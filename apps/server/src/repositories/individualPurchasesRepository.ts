import type { Db } from "../db/index.js";
import type { Page } from "./inventoryRepository.js";

export function listIndividualPurchases(
  db: Db,
  input: { search: string; page: number; pageSize: number },
): Page<Record<string, unknown>> {
  const where = ["pi.seller_name IS NOT NULL"];
  const params: Array<string | number> = [];
  if (input.search) {
    const like = `%${input.search}%`;
    where.push(`(
      pi.seller_name LIKE ? COLLATE NOCASE
      OR pi.seller_phone LIKE ?
      OR pi.seller_national_id LIKE ?
      OR EXISTS (
        SELECT 1 FROM purchase_items it JOIN phones ph ON ph.id = it.phone_id
        WHERE it.invoice_id = pi.id AND ph.imei LIKE ?
      )
    )`);
    params.push(like, like, like, like);
  }
  const filter = where.join(" AND ");
  const total = (
    db
      .prepare(`SELECT COUNT(*) AS count FROM purchase_invoices pi WHERE ${filter}`)
      .get(...params) as { count: number }
  ).count;
  const offset = (input.page - 1) * input.pageSize;
  const items = db
    .prepare(
      `
    SELECT pi.id, pi.number, pi.kind, pi.invoice_date, pi.total, pi.status,
      pi.seller_name, pi.seller_phone, pi.seller_national_id,
      COALESCE((SELECT SUM(a.amount) FROM payment_allocations a
                 WHERE a.doc_type = 'purchase_invoice' AND a.doc_id = pi.id), 0) AS paid,
      COALESCE((SELECT SUM(pr.total_refund) FROM purchase_returns pr
                 WHERE pr.purchase_invoice_id = pi.id), 0) AS returned,
      COALESCE((SELECT SUM(pr.debt_reduction) FROM purchase_returns pr
                 WHERE pr.purchase_invoice_id = pi.id), 0) AS returned_debt,
      (SELECT GROUP_CONCAT(ph.brand || ' ' || ph.model, '، ')
         FROM purchase_items it JOIN phones ph ON ph.id = it.phone_id
         WHERE it.invoice_id = pi.id) AS devices
    FROM purchase_invoices pi
    WHERE ${filter}
    ORDER BY pi.invoice_date DESC, pi.id DESC
    LIMIT ? OFFSET ?
  `,
    )
    .all(...params, input.pageSize, offset) as Array<Record<string, unknown>>;
  return { items, page: input.page, page_size: input.pageSize, total };
}

export function getSeller(
  db: Db,
  invoiceId: number,
):
  | {
      seller_name: string | null;
      seller_phone: string | null;
      seller_national_id: string | null;
    }
  | undefined {
  return db
    .prepare(
      "SELECT seller_name, seller_phone, seller_national_id FROM purchase_invoices WHERE id = ?",
    )
    .get(invoiceId) as
    | {
        seller_name: string | null;
        seller_phone: string | null;
        seller_national_id: string | null;
      }
    | undefined;
}

export function listBySellerPhone(
  db: Db,
  phone: string,
): Array<Record<string, unknown>> {
  return db
    .prepare(
      `
    SELECT id, number, invoice_date, total, status, seller_name, seller_national_id
    FROM purchase_invoices
    WHERE seller_phone = ?
    ORDER BY invoice_date DESC, id DESC
    LIMIT 20
  `,
    )
    .all(phone) as Array<Record<string, unknown>>;
}
