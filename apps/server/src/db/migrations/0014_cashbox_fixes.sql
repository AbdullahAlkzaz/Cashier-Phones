-- Cashbox fixes — task 001, Part A (migration 0014_cashbox_fixes).

-- A1: repair part cost must not move cash.
-- Every old repair part transfer that has no reversing row gets the exact opposite row:
-- same account, opposite direction, reverses_id = the original (ref_type 'repair_part_fix').
-- Originals already reversed by voidPart (ref_type 'repair_part_void') are skipped.
INSERT INTO transactions (account_id, direction, amount, kind, ref_type, ref_id, description, reverses_id, business_unit)
SELECT t.account_id,
       CASE WHEN t.direction = 'in' THEN 'out' ELSE 'in' END,
       t.amount,
       'transfer',
       'repair_part_fix',
       t.ref_id,
       'عكس تحويل تكلفة قطعة لتذكرة صيانة (0014)',
       t.id,
       COALESCE(t.business_unit, CASE WHEN t.direction = 'in' THEN 'shop' ELSE 'repair' END)
FROM transactions t
WHERE t.ref_type = 'repair_part'
  AND t.kind = 'transfer'
  AND t.reverses_id IS NULL
  AND NOT EXISTS (SELECT 1 FROM transactions r WHERE r.reverses_id = t.id);

-- A1 verification: for each repair_part original, itself + its reversals must sum to 0, else abort.
-- (json() throws on the malformed text when the condition holds.)
SELECT json(CASE WHEN EXISTS (
         SELECT 1 FROM (
           SELECT t.id,
                  (CASE WHEN t.direction = 'in' THEN t.amount ELSE -t.amount END)
                  + COALESCE((SELECT SUM(CASE WHEN r.direction = 'in' THEN r.amount ELSE -r.amount END)
                              FROM transactions r WHERE r.reverses_id = t.id), 0) AS net
           FROM transactions t
           WHERE t.ref_type = 'repair_part'
         ) WHERE net <> 0
       ) THEN 'MIGRATION_0014_REPAIR_PART_NOT_ZERO' ELSE '[]' END);

-- A2: purchase / purchase-return cash rows are shop business.
UPDATE transactions SET business_unit = 'shop'
 WHERE business_unit IS NULL AND kind IN ('purchase', 'purchase_return');

-- Repair part rows predate business_unit: the repair drawer's rows are 'repair', the shop's are 'shop'
-- (same convention as the voided pair, rows 28/29 in the live data).
UPDATE transactions SET business_unit = (SELECT code FROM accounts WHERE id = transactions.account_id)
 WHERE business_unit IS NULL AND ref_type IN ('repair_part','repair_part_void','repair_part_fix');

-- A2 verification: abort if any unexpected NULL business_unit remains.
SELECT json(CASE WHEN (SELECT COUNT(*) FROM transactions WHERE business_unit IS NULL) > 0
                 THEN 'MIGRATION_0014_UNEXPECTED_NULL_BUSINESS_UNIT' ELSE '[]' END);
