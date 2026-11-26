# Task 007-A — Main safe path + closing basics

Put this file at `docs/tasks/007a-main-safe-and-closing-basics.md`. Read `AGENTS.md` sections 3, 4, 4b, 8 first.
No shifts, no users here (those are Task 004 and 007-B). Do the steps in order, one short report per step. No commit before owner review.
Before any migration on real data: copy `apps/desktop/data/cashier.db` to `cashier.db.bak-before-<migration number>`.
Use the next free migration number. Never edit an existing migration.
Report format: paste raw command output (git status --short, git diff --stat, pnpm lint, pnpm typecheck, pnpm test last 20 lines), then a short table of what is done / not done. No dates, no invented component names.

## Decisions (already made)
- The main safe (`accounts.code = 'main'`) holds the shop's bulk cash. Drawers keep only a small float; the rest is deposited at the end of a shift.
- Staff can only deposit INTO the main safe (shop and repair drawers). Staff never see its balance and never take money out of it.
- The owner counts the main safe by denominations; it is not counted daily by force, but can be counted any day from the closing screen.
- Keep deposits ONE step (drawer out + main in, as today). A two-step "sealed envelope" flow is a possible later upgrade; do NOT build it now.
- Do not change the `transactions.kind` CHECK list (no table rebuild on live data). Use `ref_type` and flags.

## Step 0 — Report only (no code)
Answer from the real code: (a) every place that reads or writes `accounts.parent_id` and what it does; (b) the exact owner/staff guard on each route in `accountsRoutes.ts` (transfers, deposit, adjustments, expenses, closings, main balance visibility); (c) whether `addExpense`, supplier payments and purchases can be paid from `main` today, and whether a warning exists when `main` would go negative.

## Step 1 — Denomination counter (UI only)
`components/CashCounter.tsx`: rows for 200, 100, 50, 20, 10, 5, 1 EGP (quantity inputs, text + inputMode numeric, Arabic digits converted) plus a free "فكة وعملات" amount; shows each line total and the grand total in piasters. Returns `{ total, denominations }`. Used by the closing screen (drawers) and the main safe count. Works with the existing form validation components; the submit button is never disabled for missing data.

## Step 2 — Closing basics (migration if needed)
1. First-ever closing of a regular account behaves like the service closing's first closing: the difference is posted as `ref_type='opening_balance'`, no shortage alert, no reason required. (Accounts that already have a closing are unchanged.)
2. Closing differences are posted with `ref_type='cash_shortage'` or `'cash_surplus'` (kind stays `adjustment`) so reports can sum them. Add a shared helper `isCashVariance(ref_type)`.
3. `denominations` TEXT (JSON, nullable) on closing rows; the closing screen uses `CashCounter` and sends it.
4. Owner-only "إعادة فتح التقفيل": owner password + reason; posts the exact reversing row (`reverses_id`), marks the closing void, allows closing again the same day; audit_log. Never delete rows.

## Step 3 — Main safe count
1. Owner-only `POST /accounts/main/count { actual_cash, denominations, reason? }`: expected = balance, difference, a reason is required for a shortage; posts `cash_shortage` / `cash_surplus` on `main`; audit. Multiple counts per day are allowed. Reuse `daily_closings` only if its unique constraint allows it; otherwise create `safe_counts` and say so in the report.
2. Closing screen: for the owner only, an extra "الخزنة الرئيسية" card with `CashCounter` (optional, not blocking daily closing). Shows "إيداعات منذ آخر جرد: N بإجمالي X" computed from the deposit transfers, so differences can be traced.
3. Staff never see the main safe card or any of its numbers (server-side check, not UI-only).

## Step 4 — Deposit slips
`cash_deposits(id, number, from_account TEXT, amount INTEGER, out_tx_id, in_tx_id, note, created_at)` + a `counters` row `deposit`. `addDrawerDeposit` (staff, from `shop` or `repair`) keeps its rules (cannot exceed the drawer balance, never returns balances) and now also creates a numbered slip in the same DB transaction. The cashier sees "تم الإيداع — إيصال رقم N". List of slips in the owner's closing screen. Add the `services` drawer as an allowed source for the OWNER only (through the existing transfer), not for staff.

## Step 5 — Owner draws and low-balance warning
1. `ALTER TABLE expense_categories ADD COLUMN affects_profit INTEGER NOT NULL DEFAULT 1;` insert the category "مسحوبات المالك" with `affects_profit = 0` (owner only). Export `profitAffectingCategory(row)` in `packages/shared`; any future profit report must use it. Owner draws are NOT an expense.
2. When an owner action (expense, supplier payment, purchase, transfer) would take `main` below zero, return a `SAFE_LOW` warning (like `DRAWER_LOW`): shown as a toast, not a block.

## Tests (Vitest)
- First closing posts `opening_balance` with no alert; second-day shortage requires a reason and posts `cash_shortage`; surplus posts `cash_surplus`.
- Reopen closing: reversing row exists, balance returns to the pre-closing value, re-close works, audit written, staff refused.
- Main count: shortage/surplus rows, denominations stored, staff refused, staff responses contain no main balance.
- Deposit: slip number increments with no gaps, cannot exceed drawer balance, atomic (no slip without both transactions), staff cannot deposit from `services`.
- Owner draw category excluded by `profitAffectingCategory`; `SAFE_LOW` warning appears and does not block.
- Invariants: balance == sum of transactions for every account; no NULL `business_unit`.
- UI: `CashCounter` totals; the closing form never disables the submit button for missing data.

## Definition of done
`pnpm lint && pnpm typecheck && pnpm test` green; `docs/schema.sql` and `AGENTS.md` (section 4b: main safe flows) updated; backup file exists; report as described above.