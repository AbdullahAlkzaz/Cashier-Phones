-- 0017_wallet_account_holder: accounts.holder_name — optional name of the account holder,
-- shown to the customer when paying (wallets / InstaPay). NULL for every other account type.
-- Also normalizes old instapay identifiers that are pure digits (same rules as the app:
-- Arabic digits are converted, spaces are dropped, and the 0020 / 20 prefixes collapse to a leading 0).

ALTER TABLE accounts ADD COLUMN holder_name TEXT;

WITH c AS (
  SELECT id,
         REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(
           identifier, ' ', ''),'٠','0'),'١','1'),'٢','2'),'٣','3'),'٤','4'),'٥','5'),'٦','6'),'٧','7'),'٨','8'),'٩','9') AS clean
  FROM accounts
  WHERE type = 'instapay' AND identifier IS NOT NULL
),
n AS (
  SELECT id, clean FROM c WHERE clean <> '' AND clean NOT GLOB '*[^0-9]*'
),
u AS (
  SELECT id,
         CASE
           WHEN SUBSTR(clean, 1, 4) = '0020' THEN '0' || SUBSTR(clean, 5)
           WHEN SUBSTR(clean, 1, 2) = '20' AND LENGTH(clean) = 12 THEN '0' || SUBSTR(clean, 3)
           ELSE clean
         END AS new_id
  FROM n
)
UPDATE accounts
SET identifier = (SELECT new_id FROM u WHERE u.id = accounts.id)
WHERE accounts.id IN (SELECT id FROM u);

-- Verification (mirrors normalizeEgyptMobile): after the update, no instapay identifier may
-- remain that starts with a digit but is not a mobile (11 digits with a leading 0).
CREATE TEMP TRIGGER z17_verify
BEFORE UPDATE ON accounts
WHEN NEW.type = 'instapay' AND NEW.identifier IS NOT NULL
     AND NEW.identifier GLOB '[0-9]*'
     AND NOT (LENGTH(NEW.identifier) = 11 AND substr(NEW.identifier, 1, 1) = '0' AND NEW.identifier NOT GLOB '*[^0-9]*')
     AND NOT (NEW.identifier LIKE '%@%')
BEGIN
  SELECT RAISE(ABORT, '0017: instapay identifier left unnormalized');
END;
UPDATE accounts SET identifier = identifier WHERE type = 'instapay' AND identifier IS NOT NULL;
DROP TRIGGER z17_verify;
