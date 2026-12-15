# AGENTS.md — Cashier (mobile shop management system)

Read this file fully before any task. Follow it strictly. Keep changes small and focused.

## 1. Product summary
Desktop app for a small mobile-phone shop (Egypt). UI is **Arabic only, RTL**. Modules:
purchases, sales, inventory, repairs (separate cashbox), wallet services, accounting (cash + debts), thermal printing.
Two PCs on one LAN: **Cashier PC = server + UI**, **Repair PC = UI client**. Owner phone/browser later.
Cash is the default. **Credit is allowed** (see section 4c): supplier debts, customer balances, deposits.
The owner is NOT an accountant. Every accounting screen must be understandable by a non-accountant:
plain Arabic words ("باقي له", "باقي عليه", "سدّد دفعة", "استلم دفعة"), never "مدين/دائن" in the UI.

## 1b. SCOPE — current state and what is next
**Already built (do not rebuild):** shop settings, owner password, products + phones inventory, FIFO cost lots,
purchases (incl. individual sellers), sales, sales/purchase returns, repairs (intake, parts, deposit, delivery,
price requests), drawers + main safe + wallet/InstaPay channels + service box, expenses/salaries, daily closing
(blind count) + service closing, thermal receipt + repair sticker, backup.
Recurring expenses (task 008 Part B) are implemented: definitions, due/upcoming/overdue periods, pay and skip.
**Current plan:** `docs/V1_EXECUTION_PLAN.md`. V1 scope: accounting hardening (T0-T12) and the shift system (TS0-TS4).
**In scope (owner-approved override for task M1):** mobile app foundation in `apps/mobile`, Android first. Browser access stays later.
**Next (mobile, tasks M2–M5):** mobile screens are built per role in tasks M2–M5 and the server stays the only enforcer.
Mobile/tablet sales are built in tasks M3a–M3d (cart, checkout, printing via server, returns); the server stays the only enforcer.
**Next (accounting v2), in this order — one task file per step in `docs/tasks/`:**
1. Cashbox corrections (task 001).
2. Supplier debts: partial payment, pay-later, supplier statement (task 001).
3. Customer balances: deposit / pay-later on sales, collections, customer statement.
4. "الديون" screen (total owed by us / owed to us) and a plain-Arabic financial position
   (cash + stock value + receivables − payables = net worth) and profit report.
5. Optional later: hidden double-entry journal. Not needed for 1–4.
**Later (do not build now):** browser access, TLS, per-device pairing, employee profiles, discounts/offers engine,
tax (schema ready, switched off), multi-branch, FTS5 tuning.
Rule of thumb: if a feature is not in the list above or in `docs/V1_EXECUTION_PLAN.md`, do not add it, not even "small" ones. Ask first.

## 2. Stack (do not change without asking)
- Electron + React + TypeScript + Tailwind (RTL) — renderer
- Node.js + Fastify (TypeScript) local API server, started by the Electron main process on the Cashier PC
- SQLite (better-sqlite3, WAL mode) with plain numbered SQL migrations in `apps/server/src/db/migrations/`. No ORM: all SQL lives in repositories, so a later move to PostgreSQL is confined to them
- Zod for all validation (shared schemas in `packages/shared`)
- Vitest (unit/integration), Playwright (E2E)
- Monorepo (pnpm workspaces): `apps/desktop` (electron-vite + React + Tailwind v3), `apps/server`, `packages/shared`, `docs/`
- Run: `pnpm dev` (server + desktop), `pnpm test`, `pnpm typecheck`. Server alone: `pnpm dev:server`

## 3. Workflow rules (avoid wandering)
1. Read `docs/schema.sql`, the task file in `docs/tasks/`, and the relevant skill in `.agents/skills/` BEFORE coding.
2. Plan in <= 5 bullets, then implement. No scope creep, no unrelated refactors.
3. One module per task. Finish: code + validation + tests + short note of what changed.
4. Never invent tables/columns. Schema change => new migration + update `docs/schema.sql`.
5. Run `pnpm lint && pnpm typecheck && pnpm test` before declaring done. Fix, do not skip.
6. If requirements are ambiguous, ask ONE short question; otherwise pick the simplest option and state it.
7. Do not add dependencies without justification. Prefer what is already installed.
8. **The database holds real shop data.** Before any migration: copy `cashier.db` to `cashier.db.bak-before-<migration>`.
   Migrations never delete or rewrite old money rows; they only add. Corrections are new reversing rows.
   Every data-changing migration ends with a verification query that aborts (throws) if the result is not as expected.
   Rebuilding a table (e.g. `transactions`) is allowed only in a NEW migration that copies every row unchanged, rehearsed first on a copy of the DB: compare row counts and balances, and run `PRAGMA integrity_check` and `PRAGMA foreign_key_check` before and after.

## 4. Money & data rules (critical)
- Money = **integer piasters** (1 EGP = 100). Never floats. Format only in UI.
- Saved invoices are immutable. Edit/delete after save = owner password + audit log + reversing stock/cash entries.
  An invoice that has payments (beyond the first) cannot be voided until those payments are reversed by the owner.
- **Cancellation policy:**
  - Sales invoice void: restores stock, lots, cash and allocations in ONE transaction. Owner only, mandatory reason + `audit_log`, never voided twice, rejected if it has returns.
  - Purchase invoice void: allowed only if `qty_remaining = qty_in` for every lot (and no phone from it was sold); otherwise rejected and a purchase return is used. Partial returns are normal and always allowed.
  - Any financial or stock correction is a documented reversing movement, never an edit or delete.
- Every cash movement is a row in `transactions` with `account_id`. Never compute a balance from anything else.
  **`account_id` = where the physical money is. `business_unit` = which business earned/spent it.** Never mix the two:
  an event where no physical money moves (e.g. a stock part used in a repair) is NOT a `transactions` row.
  Every `transactions` row must have `business_unit` set (never NULL).
- Stock changes only through `stock_movements` inside a DB transaction together with the invoice write.
- **Cost is FIFO via `stock_lots`.** `weightedAverageCost` is unused.
- Phones are tracked per IMEI (unique). Selling a phone sets its status; it cannot be sold twice.
- Invoice numbers are generated server-side from `counters` inside a transaction (no gaps, no client-generated numbers).
- **Tax is disabled by default** (`settings.tax_enabled = 0`). When off: `tax = 0` and `tax_rate_bp = 0` on invoices and the UI hides tax rows. When owner enables it: rate from `settings.tax_rate_bp` (1400 = 14%) is **snapshotted onto each new invoice**, so old invoices never change. Tax is computed in ONE shared function (`packages/shared/tax.ts`), exclusive by default. Never hardcode 14%.
- **Returns** (sales and purchase) are separate documents with their own numbers, never edits of the original invoice. Returned qty is capped at sold/purchased minus already returned. Restock only if `restock = 1`. A returned phone goes back to `in_stock` (or `damaged`). Profit reports subtract returns using the cost snapshot.
  **Returns and debts:** a return first reduces the remaining debt of its invoice (`debt_reduction`); only the rest is paid/received in cash.
- **Repair customers are not a table.** Each visit is a NEW ticket (name + phone typed in). When the phone number is entered, show that number's previous tickets and prefill the name from the latest one. `related_ticket_id` optionally links a returning device/issue to its earlier ticket. Repair balances come from the ticket (`final_price` − payments), and appear in the debts screen by phone number.
- **Stocktake (جرد):** opening a session snapshots `system_qty`; counting never changes stock. Completing it requires the owner password and, in ONE transaction, posts `stock_movements` (reason `stocktake`) for each difference. Completed sessions are immutable.
- **Shop identity** lives in `settings`. The app name is **Cashier**. Print code reads these settings; never hardcode shop details.
- **QR on receipt:** only when `qr_enabled = 1` and `qr_value` is non-empty. Sales receipt only.
- Timestamps stored UTC ISO; displayed in Africa/Cairo.

## 4b. Cashboxes (decided, do not redesign)
Accounts are places that hold money: shop drawer, repair drawer, main safe (parent, not counted daily), service box, wallets/InstaPay.
Two drawers stay: one per person/PC, so blind counting is accountable per person.
- The cashier owns both drawers; closings record who counted.
- Customer money goes to the activity's own drawer or a non-service wallet/InstaPay.
- **Supplier payments may come from: shop drawer, a non-service wallet, or the main safe (main safe = owner only).**
- Closing differences are posted as `adjustment` rows so balance == sum(transactions) == real cash. The first-ever closing of an account is an opening balance (`ref_type='opening_balance'`): no reason and no alert. Later differences use `ref_type='cash_shortage'` / `'cash_surplus'`; `isCashVariance(ref_type)` identifies them.
- The two historical closing adjustments (#2 and #3) are recorded with `ref_type='daily_closing'`: a documented exception, never edited (decision D10).
- A closing stores the denomination count as JSON in `daily_closings.denominations`. Reopening a closing is owner-only (password + reason): it posts one exact reversing transaction (`reverses_id`) and marks the closing void; rows are never deleted and the same day can be closed again.
- Transfers between accounts are two paired rows (kind `transfer`); net profit effect zero.
- Drawer-to-main hand-over is one numbered step: two `transfer` rows plus one `cash_deposits` slip in the same transaction (`counters.name='deposit'`). Staff may deposit only `shop`/`repair` and never receive balances; the owner may also deposit `services`. The cashier sees "تم الإيداع — إيصال رقم N".
- The owner may count the main safe any day from the closing screen (optional, never blocks drawer closing). Counts live in `safe_counts` (many per day); the first is an opening balance with no alert, later differences post `cash_shortage`/`cash_surplus` adjustment rows. Staff never see the main card or any main-safe number.
- Profit by business unit is computed from documents (sales, repair prices, `repair_parts.cost_total`, expenses by `business_unit`), not from drawer transfers.
  Owner draws use the `مسحوبات المالك` category (`affects_profit=0`) and are never an expense; every profit report filters categories through `profitAffectingCategory`.
- Low balance (`SAFE_LOW` / `DRAWER_LOW` / `WALLET_LOW`) is a warning, never a block, on expenses, purchases, supplier payments and transfers out of the main safe.

## 4c. Debts model (suppliers and customers)
- A document's debt is computed, never stored: `remaining = total − SUM(payment_allocations) − SUM(returns.debt_reduction)`.
- Every payment = one `transactions` row (cash movement) + one `payment_allocations` row linking it to a document.
  Payment at invoice time creates the same rows as a later payment.
- Payments to suppliers reuse `kind='purchase'`, direction `out`, `ref_type='supplier_payment'`.
  Collections from customers reuse `kind='sale'`, direction `in`, `ref_type='customer_payment'`.
  (The `kind` CHECK constraint is NOT altered: rebuilding `transactions` on live data is not worth the risk.)
- A free payment to a supplier/customer is allocated to the oldest open documents first; the UI shows the allocation before confirming. Overpayment is rejected.
- Credit sale/purchase requires a named party (`customer_id` / `supplier_id`). Individual sellers (one-off) are always paid in full.
- Statement per party: documents, payments, returns, remaining — each line with date and device name.

## 4d. Shifts (decided in TS1: `Cashier_TS1_Shifts_Design.md`, decisions S1-S14)
- A shift = drawer + user + device + time, for `shop` and `repair` only (`accounts.requires_shift = 1`). Services, wallets and the main safe keep their own closings (S3, S4).
- **Cash gate (S1, S12):** no cash movement on a `requires_shift` account without an open shift. No owner bypass: the owner opens a shift to sell. Enforced in the lowest shared write layer so no path escapes. Rejections: `SHIFT_REQUIRED`, `SHIFT_STALE` (shift from a previous accounting day), `SHIFT_OWNED_BY_OTHER` (only the shift owner or the owner may post).
- Not gated: transfers, owner manual adjustments, system rows (opening, handover and closing differences), wallet/InstaPay payments, full credit sales (no cash). Drawer-to-main deposit needs no shift but gets `shift_id` if one is open (S13).
- One open shift per drawer, enforced by a partial unique index (S2). Only the owner closes or reopens another user's shift (S5). Reopen only the latest shift on the drawer, with a reason, via a reversing row.
- Open = opening count. If count != ledger balance, post a `handover_variance` row: sent to owner review, charged to no one (S9). Close = blind count (S8); expected = ledger balance; the difference posts `cash_shortage`/`cash_surplus` to that shift and user.
- Closing a shift writes a linked `daily_closings` row (S6) and replaces the separate daily closing for these drawers, which is then rejected.
- Accounting day uses `settings.business_day_cutoff_hour` (default 5) (S7). Legacy rows keep `shift_id`/`user_id` NULL; the new invariants apply from `shifts_go_live_at` (S10). No `device_id` on `transactions`: the shift carries it (S11).
- Open/close is desktop-only in V1; mobile only shows a "no open shift" message (S14).
- Invariants (TS1 section 8), each with a test and in the T8 health check: I11 every gated row after go-live has `shift_id`; I12 closed shift: ledger at close = opening book + sum of shift rows, difference = count - expected; I13 at most one open shift per drawer; I14 linked `daily_closings` difference = shift difference; I15 no open shift from a previous accounting day (warning).

## 5. Auth model
One login when the app opens; two session kinds: staff user (PIN) and owner (`owner-login` with the owner password). No owner password per operation: whoever holds the permission executes, and the UI hides only what the server refuses.
- Roles (cashier, technician, owner) are default templates only. Per-user permissions live in `user_permissions`: a row means allowed, there is NO `allowed` column. Templates are copied at user creation. Changing `users.role` never touches permissions; "apply template" is an explicit separate action written to `audit_log`. Every permission name must exist in the ONE catalog in `packages/shared/src/permissions.ts`; the server rejects unknown names and a test covers it. The server enforces in `requirePermission`; never rely on the UI for security.
- Staff log in by tapping their name + a 4–6 digit PIN, hashed with argon2id, never logged. 5 wrong tries => that user is locked for 1 minute (per user and per device).
- The owner logs in with the owner password (argon2id, existing). Recovery via the one-time recovery code (existing). An owner session grants every permission for the whole session (with auto-lock), and the owner token lifetime follows the session instead of a fixed 10 minutes.
- `OWNER_ONLY` is exactly five names: `action.user.manage`, `action.permission.manage`, `action.device.manage`, `action.backup.manage`, `action.security.manage`. They require an owner session and are never granted to a staff user. Every other permission is grantable but is outside the employee templates unless copied explicitly; no owner password per operation.
- Shift permissions in the one catalog: `action.shift.open`, `action.shift.close`, `action.shift.reopen`. They are not in the OWNER_ONLY five.
- `auto_lock_minutes` defaults to 10; `0` disables auto-lock until the absolute 16-hour session expiry.
- Cashier: an ordinary expense from `shop`/`repair` only via `action.expense.create`; the server rejects `main`, salary categories, owner draws (`affects_profit=0`) and recurring expenses. Staff may deposit only `shop`/`repair` and never receive balances.
- Technician: `repair_tickets.technician_id` is set to the user on `in_progress`. Without `view.repairs.all`, only unassigned tickets plus tickets assigned to that technician are returned by the server filter. Technician sees no costs, profit, supplier balances or cash. Cashier sees no supplier balances, no main-safe numbers and no profit.
- Devices: each device (cashier PC, repair PC, phone) is paired once by the owner with a one-time 6-digit code (valid 5 minutes) and receives a random token; only the token's SHA-256 is stored. Revoking a device blocks it immediately. The shared LAN key is accepted ONLY by the pairing endpoint.
- `preHandler` checks may be added to printing routes only; do not change printing logic.
- Every sensitive action is written to `audit_log` with user_id and device_id.

## 6. Architecture rules
- UI never touches DB. UI -> REST API (Zod-validated) -> service layer -> repository -> DB.
- Services contain business logic; routes are thin; repositories contain only queries.
- All writes that touch more than one table run in ONE transaction.
- Lists are paginated server-side (limit/offset or cursor), search is indexed. No "load all products".
- API errors: `{ code, message_ar, details? }`; أخطاء Zod: `{ code: "VALIDATION", message_ar, fields: [{ path, message_ar }] }` — الفورمات تعرض الأخطاء على الحقول (مكوّنات `components/forms/`، ترجمات عربية مشتركة في `apps/server/src/validationMessages.ts`).

## 7. Images
Stored as files (not in DB) under `data/images/`. On upload: validate type/size, convert to WebP, create 200px thumbnail, store paths only. Lists use thumbnails.

## 8. UI rules
- Arabic only, `dir="rtl"`, Arabic-Indic or Western digits per setting (default Western). Currency label `ج.م`.
- Match the approved invoice screen style (sidebar right, cards, blue primary, green confirm).
- Mobile uses the desktop color tokens with the card/pill/floating-tab-bar structure of docs/design/mobile-reference.jpeg; green/red are reserved for money (له/عليه) and confirmation.
- Keyboard-first for the cashier: barcode scan, Enter to add, F-keys for save/print.
- Every form: loading, empty, error states. No silent failures.
- Debt screens: big plain numbers, "له" in green / "عليه" in red, one obvious button per row. No accounting jargon.
- Follow `.agents/skills/shop-frontend-rtl`.
- أزرار الاعتماد لا تُعطَّل بصمت. أي خطأ إدخال يظهر في الحقل وفي ملخص أخطاء قابل للضغط.

## 9. Printing
Receipts: Xprinter XP-Q807K (80mm, ESC/POS, 576 dots). Repair sticker 3x4 cm: Xprinter XP-233B (TSPL, 203 dpi = 240x320 dots). LAN (TCP 9100) preferred, USB fallback via Windows RAW. All printer values come from `settings`. Print service lives in server, not UI. Follow `.agents/skills/shop-printing`.
Sales receipt shows paid and remaining when remaining > 0.

## 10. Security baseline
Follow `.agents/skills/shop-security`. Bind server to LAN IP only, require the shared LAN access key (set at install) from the repair PC, validate everything, parameterized queries only, no secrets in repo, daily automatic backup.

## 11. Testing baseline
Follow `.agents/skills/shop-testing`. Every service function with money/stock logic needs tests. Bugs get a regression test first.
Every route has a permission test per role and a route-registry test.
Accounting invariants I1-I10 (defined in `docs/V1_EXECUTION_PLAN.md` section 2.3) must each have a test. Do not redefine them here.
The health-check screen (T8) is owner-only and runs SELECT statements only.

## 12. Definition of Done
Typed, validated, transactional, tested, Arabic strings, RTL checked, audit-logged if sensitive, no TODOs left silently, DB backed up before migrating.

## ممنوع على الإيجنت
- ممنوع تشغيل pnpm dev أو electron-vite dev أو التطبيق بأي شكل. التشغيل يفتح apps/desktop/data/cashier.db ويطبّق الـ migrations على بيانات المستخدم.
- التحقق يكون بـ pnpm lint وtypecheck وtest وقواعد مؤقتة خارج المستودع فقط.
- قراءة apps/*/data مسموحة فقط بـ sqlite3 -readonly.
- ممنوع تعديل أي ملف migration تم عمل commit له. أي تغيير في المخطط بعد ذلك يكون migration جديدًا برقم جديد.