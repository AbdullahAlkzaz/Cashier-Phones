import type { Db } from "../db/index.js";
import { currentActor } from "../services/actorContext.js";

export type CashKind =
  | "sale"
  | "sale_return"
  | "repair_deposit"
  | "repair_final"
  | "repair_refund"
  | "purchase"
  | "purchase_return";
export type CashUnit = "shop" | "repair";

/** One cash movement of a sale / return / repair payment. The ONLY writer for those documents. */
export function insertCashTransaction(
  db: Db,
  input: {
    accountId: number;
    direction: "in" | "out";
    amount: number;
    kind: CashKind;
    refType: string;
    refId: number;
    description: string;
    businessUnit: CashUnit;
  },
): number {
  const result = db
    .prepare(
      `INSERT INTO transactions(account_id, direction, amount, kind, ref_type, ref_id, description, business_unit, user_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      input.accountId,
      input.direction,
      input.amount,
      input.kind,
      input.refType,
      input.refId,
      input.description,
      input.businessUnit,
      currentActor().userId,
    );
  return Number(result.lastInsertRowid);
}
