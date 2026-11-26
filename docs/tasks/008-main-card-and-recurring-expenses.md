# Task 008 — Cashbox layout (cards + status arrows + attention panels + live table) and recurring expenses

Put this file at `docs/tasks/008-main-card-and-recurring-expenses.md` (replace any earlier copy). Read `AGENTS.md` sections 3, 4, 4b, 8 first.
Part A and Part B are SEPARATE sessions. Do Part A only unless told otherwise. No commit before owner review.
Before any migration on real data: copy `apps/desktop/data/cashier.db` to `cashier.db.bak-before-<migration number>`; use the next free migration number; never edit an existing migration.
Do not touch printing/sticker files. Report format: paste raw output of `git status --short`, `git diff --stat`, `pnpm lint`, `pnpm typecheck`, `pnpm test` (last 20 lines), then a table of items done / not done. No dates, no invented component names.

## Layout (owner only; staff never see the cashbox tab), top to bottom
1. **Cards row.** RTL grid: the main-safe card is ONE big card on the right, spanning two rows. Next to it, four small cards in a 2x2 grid: shop (top, nearest the big card), e-wallets (bottom, nearest the big card), repair (top), services (bottom). Every card shows only: the name, the balance (or group total), and a status arrow beside the balance: green arrow up for a positive balance, red arrow down for a negative balance, grey dash for zero. Never rely on colour alone: the arrow and the minus sign carry the meaning, and the arrow has an accessible label ("رصيد موجب" / "رصيد سالب" / "رصيد صفر"). A negative cash balance also shows a small tooltip: "رصيد سالب — راجع الرصيد الافتتاحي". The big card is the same kind of card, just larger (bigger number); it does NOT contain tables or lists.
2. **Attention row (two panels side by side under the cards):** "الديون المستحقة" and "مصروفات مستحقة". On narrow screens they stack.
3. **Live table (below everything):** the transactions table. Default view = ALL accounts (no card selected), newest first, with a small "مباشر" badge. Clicking a card filters the table to that account (single-account cards) or opens the account list (group cards: wallets, services) and then filters; clicking the selected card again, or a "كل الحسابات" chip, clears the filter. Existing filters (type, from/to dates, clear) stay. The manual-adjustment button stays for the selected account only.
On narrow screens the big card goes on top and the small cards stack in two columns.

## Part A — layout, arrows, debts panel, live table (no new tables)
1. Reorganize `CashboxTab` into the layout above. Keep the grouping logic and the behaviour of the account cards unchanged. One shared `BalanceArrow` component used by every card.
2. Panel "الديون المستحقة": from the existing owner-only `GET /suppliers/debts`: total owed to suppliers (big number) and the top 3 suppliers (name, remaining, oldest unpaid invoice date). Clicking a supplier opens its page; a "كل الموردين" link. Empty state: "لا توجد ديون". Do NOT show customer debts yet (the feature does not exist); leave a clean place for it.
3. Panel "مصروفات مستحقة": until Part B exists render the empty state "لا توجد مصروفات دورية بعد" (no link, no buttons).
4. Live table: new owner-only `GET /accounts/activity?limit=<=50>&after_id=<id>&account=<code optional>` returning the latest transactions across all accounts (or one account): id, at, account name/code, direction, amount, kind, description, newest first, `after_id` returns only newer rows (index-friendly, order by id). The balance-after column keeps working as today for a single account; in the all-accounts view hide that column (it is per account). The UI polls every 10 seconds ONLY while the tab is visible (stop on `document.hidden`), only on the first page and with no date filter; it merges new rows on top without duplicates and keeps the page size. On error show a small inline message and keep the old rows (no toast spam). Loading, empty and error states.
5. Tests: arrow is up/green for positive, down/red for negative, dash for zero, with accessible labels, on every card and on group totals; layout renders five cards in the right order; group totals unchanged; debts panel total and top-3 ordering; the all-accounts table is the default and a card click filters it; polling merges `after_id` rows without duplicates, stops when hidden, and does not run on page 2 or with a date filter (fake timers); server: `GET /accounts/activity` requires the owner, caps `limit` at 50, respects `after_id` and `account`; no `disabled` for missing data.

## Part B — Recurring expenses (rent, electricity, internet, salaries...)
Schema (new migration):
```sql
CREATE TABLE recurring_expenses (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  category_id INTEGER NOT NULL REFERENCES expense_categories(id),
  amount INTEGER NOT NULL CHECK (amount >= 0),       -- estimate when is_variable = 1
  is_variable INTEGER NOT NULL DEFAULT 0,
  period TEXT NOT NULL CHECK (period IN ('weekly','monthly','yearly')),
  due_day INTEGER NOT NULL,                          -- weekly 0-6, monthly 1-28, yearly 1-28
  due_month INTEGER,                                 -- yearly only, 1-12
  default_account TEXT,                              -- account code, e.g. 'main'
  business_unit TEXT NOT NULL DEFAULT 'shop',
  remind_days_before INTEGER NOT NULL DEFAULT 3,
  start_date TEXT NOT NULL,                          -- first period that can be due (YYYY-MM-DD, Africa/Cairo)
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE recurring_expense_payments (
  id INTEGER PRIMARY KEY,
  recurring_id INTEGER NOT NULL REFERENCES recurring_expenses(id),
  period_key TEXT NOT NULL,                          -- '2026-12' monthly, '2026-W49' weekly, '2026' yearly
  transaction_id INTEGER REFERENCES transactions(id),-- NULL when the period was skipped
  skipped INTEGER NOT NULL DEFAULT 0,
  amount INTEGER NOT NULL DEFAULT 0,
  paid_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (recurring_id, period_key)
);
```
Update `docs/schema.sql`. Verification at the end of the migration: both tables exist and are empty.
Rules:
1. Status is computed, never stored: for each active item, its periods since `start_date` up to the current one (at most the last 3 unpaid periods): `upcoming` (due within `remind_days_before`), `due` (today), `overdue` (past due, unpaid). Paid or skipped periods are hidden. One shared function in `packages/shared/src/recurring.ts` computes the due date and period key (Africa/Cairo), used by server and UI.
2. Pay (owner only): `POST /recurring-expenses/:id/pay { period_key, amount, account }` runs inside ONE DB transaction: calls the existing expense service (category/unit from the item, `ref_type='recurring_expense'`, `ref_id` = the item id) and inserts the payment row. The UNIQUE constraint rejects paying the same period twice (Arabic error). Salaries use the existing `salary` kind when the category is salaries. The existing low-balance warning is returned and shown as a toast, not a block. Amount is editable at payment time (default = the estimate).
3. Skip a period: `POST /recurring-expenses/:id/skip { period_key, reason }` (owner only, audit_log) inserts a skipped row.
4. CRUD (owner only, audit_log): create, edit (name, amount, due day, reminders, default account), deactivate. Editing never rewrites past payments.
5. UI: the "مصروفات مستحقة" panel lists due/overdue/upcoming items with name, amount (marked "تقريبي" if variable), due date, a coloured badge and text label, a "ادفع" button opening a small form (amount, paying account with the main safe first) and a "تخطي" action. A "إدارة المصروفات الدورية" screen inside the expenses tab (list + add/edit form, using the forms system: no silent disabled buttons, errors on fields).
6. Tests: period key/due date for weekly, monthly (day 28, month ends), yearly; status transitions (upcoming/due/overdue); double-pay rejected; payment creates exactly one expense transaction with the right category/unit/ref; skip hides the period and writes audit; partial failure rolls everything back; staff refused on every route; the migration test on a copy of the real DB.

## Definition of done
`pnpm lint && pnpm typecheck && pnpm test` green; `docs/schema.sql` updated (Part B); backup file exists (Part B); AGENTS.md section 1b lists this task under "Next"; report as above.