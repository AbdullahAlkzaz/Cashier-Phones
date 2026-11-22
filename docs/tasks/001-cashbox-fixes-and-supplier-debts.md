# Task 001 — Cashbox corrections + supplier debts

Put this file at `docs/tasks/001-cashbox-fixes-and-supplier-debts.md`. Read `AGENTS.md` sections 3, 4, 4b, 4c first.
Do part A completely (code + tests + backup + commit) before starting part B.

Before anything: copy `apps/desktop/data/cashier.db` to `cashier.db.bak-before-0014`.

## Part A — Cashbox corrections (migration 0014_cashbox_fixes.sql)

Review result: the account model (drawers + main safe + services + wallets, `transactions` as single source,
`business_unit` separate from `account_id`, blind count, closing differences posted as adjustments) is correct and stays.
Two drawers stay. Fix only these:

### A1. Repair part cost must not move cash (bug)
`repairsService.addPart` (stock part branch) posts two `kind='transfer'` rows: repair OUT, shop IN, at cost.
No physical money moves, so the shop drawer's expected cash rises and the repair drawer's falls; the daily closing will
show a false surplus/shortage on every repair that uses a stock part.
- Remove the two `insertTransaction` calls in `addPart`, and the reversing loop in `voidPart`
  (keep stock, lots, `repair_parts.cost_total` handling untouched).
- Migration: for every existing transfer row with `ref_type='repair_part'` that has no reversing row, insert the exact
  opposite row (`reverses_id` = original id, `ref_type='repair_part_fix'`, same account, opposite direction, same business_unit).
  Never delete or edit old rows. Rows already reversed by `voidPart` (`ref_type='repair_part_void'`) are skipped.
- Verification query at the end of the migration: for each `repair_part` original, the sum of itself + its reversals is 0, else throw.
- Profit by business unit must use `repair_parts.cost_total`, not drawer transfers.
- Tests: adding a stock part changes no account balance; voiding it changes none; stock and FIFO lots still move.

### A2. `business_unit` is NULL on purchase and purchase-return cash rows
`purchasesRepository.insertTransaction` and the purchase-return insert in `returnsRepository` omit `business_unit`.
- Fix both inserts to set `'shop'`.
- Migration: `UPDATE transactions SET business_unit='shop' WHERE business_unit IS NULL AND kind IN ('purchase','purchase_return')`.
  If any other NULL remains, list them in the migration error and stop (do not guess).
- Test: invariant (b) from AGENTS.md section 11.

### A3. Purchases can only be paid from the shop drawer
Move purchase and purchase-return cash posting to `paymentsService.postCash` (same as sales), with these allowed accounts:
shop drawer, non-service wallet/InstaPay, and the main safe **only when the owner is unlocked**.
`postCash` currently forbids the main safe; add an `allowMainSafe` input, set true only for supplier payments by the owner.
- Tests: staff cannot pay from the safe; owner can; services box is still forbidden.

### A4. Warn, do not block, when a drawer would go negative
On purchases and expenses paid from a drawer: if amount > drawer balance, the API returns a `warning` field
(`DRAWER_LOW`, Arabic message) and the UI asks for confirmation. Owner unlocked = no prompt. No schema change.

## Part B — Supplier debts (same migration file, second section)

### Schema
```sql
CREATE TABLE payment_allocations (
  id INTEGER PRIMARY KEY,
  party_type TEXT NOT NULL CHECK (party_type IN ('supplier','customer')),
  doc_type TEXT NOT NULL CHECK (doc_type IN ('purchase_invoice','sales_invoice')),
  doc_id INTEGER NOT NULL,
  transaction_id INTEGER NOT NULL REFERENCES transactions(id),
  amount INTEGER NOT NULL CHECK (amount > 0),
  at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_alloc_doc ON payment_allocations(doc_type, doc_id);
CREATE INDEX idx_alloc_tx  ON payment_allocations(transaction_id);
ALTER TABLE purchase_returns ADD COLUMN debt_reduction INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sales_returns    ADD COLUMN debt_reduction INTEGER NOT NULL DEFAULT 0;
```
Update `docs/schema.sql` in the same commit.

### Backfill (old invoices are all fully paid)
For every non-void purchase invoice, insert one allocation per original (non-reversing) transaction
with `ref_type='purchase_invoice'` and `ref_id=invoice.id`. Same for sales invoices with `ref_type='sales_invoice'`.
Verification at the end: every old invoice must have `remaining = 0` (total − allocations − return reductions), otherwise throw
and list the invoice numbers. Do not change any old transaction.

### Behaviour
1. **Purchase invoice:** new input `payments` (split like sales) and `paid_now` may be `0..total`. Remaining becomes supplier debt.
   If `supplier_id` is null (individual seller) `paid_now` must equal total. Insert transaction(s) + allocation rows in the same DB transaction.
   `paid_now = 0` posts no cash row.
2. **Pay supplier (owner-only for the safe, staff cannot see supplier balances):**
   `POST /suppliers/:id/payments { amount, payments[], note }`. Allocate to the oldest open invoices first; return the allocation
   for confirmation (`dry_run=true` first, then commit). Reject amount > supplier's total remaining.
   Transaction: `kind='purchase'`, `direction='out'`, `ref_type='supplier_payment'`, `business_unit='shop'`.
3. **Purchase return:** `debt_reduction = min(return_total, invoice_remaining)`; cash refund = return_total − debt_reduction.
   If cash refund is 0, post no cash row.
4. **Void purchase invoice:** blocked while allocations exist beyond the first payment; owner password; reverses cash and allocations.
5. **Supplier statement:** `GET /suppliers/:id/statement` — invoices, payments, returns, running remaining; plus
   `GET /suppliers/debts` — list of suppliers with remaining > 0, largest first, with oldest-invoice date.
6. **UI (Arabic, plain words):** purchase screen gets "المدفوع الآن" (default = total) and shows "الباقي للمورد".
   Supplier page shows "باقي له: X ج.م" and a "سدّد دفعة" button; the statement is a simple table.
   Receipts/prints are unchanged in this task.

### Tests (Vitest, must all pass)
- Invariants (a)–(d) from AGENTS.md section 11, run over a populated test database.
- Partial payment, zero payment, full payment, overpayment rejected, individual seller must pay in full.
- Free payment spanning two invoices allocates oldest first and sums exactly.
- Purchase return on a half-paid invoice: reduces debt first, refunds only the excess.
- Staff cannot see/pay from safe; owner can; every payment writes `audit_log`.
- Migration test on a copy of a database that has old paid invoices: all remaining = 0, no old row changed.

## Definition of done
`pnpm lint && pnpm typecheck && pnpm test` green; schema.sql updated; backup file exists; short note listing changed files.
Do NOT start customer balances (next task) in this change.
