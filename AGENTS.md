# AGENTS.md — Cashier (mobile shop management system)

Read this file fully before any task. Follow it strictly. Keep changes small and focused.

## 1. Product summary
Desktop app for a small mobile-phone shop (Egypt). UI is **Arabic only, RTL**. Modules:
purchases, sales, inventory, repairs (separate cashbox), simple accounting, thermal printing.
Two PCs on one LAN: **Cashier PC = server + UI**, **Repair PC = UI client**. Owner phone/browser later.
Cash only (no credit/installments). Repairs allow a deposit then balance on delivery.

## 1b. MVP SCOPE — build ONLY this first (stability over features)
Goal: the smallest version a real shop can start with, with zero known defects. Do NOT build anything from the "Later" list until the owner asks.
**v1 (build):** shop settings (name, phones, address, logo, receipt footer, optional QR) · owner password · products + phones inventory · purchases · sales · sales/purchase returns · stocktake (جرد) · repairs (intake, deposit, delivery) · two cashboxes + expenses (incl. salaries as an expense) · daily closing · thermal receipt + repair sticker printing · automatic backup.
**Later (do not build now):** browser/mobile access, TLS, per-device pairing, employee profiles, customer ledger/debts, discounts/offers engine, tax (schema ready, switched off), multi-branch, FTS5 search tuning, advanced reports (v1 has only daily/monthly in-out + profit).
Rule of thumb: if a feature is not in the v1 list, do not add it, not even "small" ones. Ask first.

## 2. Stack (do not change without asking)
- Electron + React + TypeScript + Tailwind (RTL) — renderer
- Node.js + Fastify (TypeScript) local API server, started by the Electron main process on the Cashier PC
- SQLite (better-sqlite3, WAL mode) with plain numbered SQL migrations in `apps/server/src/db/migrations/`. No ORM: all SQL lives in repositories, so a later move to PostgreSQL is confined to them
- Zod for all validation (shared schemas in `packages/shared`)
- Vitest (unit/integration), Playwright (E2E)
- Monorepo (pnpm workspaces): `apps/desktop` (electron-vite + React + Tailwind v3), `apps/server`, `packages/shared`, `docs/`
- Run: `pnpm dev` (server + desktop), `pnpm test`, `pnpm typecheck`. Server alone: `pnpm dev:server`

## 3. Workflow rules (avoid wandering)
1. Read `docs/schema.sql` and the relevant skill in `.agents/skills/` BEFORE coding.
2. Plan in <= 5 bullets, then implement. No scope creep, no unrelated refactors.
3. One module per task. Finish: code + validation + tests + short note of what changed.
4. Never invent tables/columns. Schema change => new migration + update `docs/schema.sql`.
5. Run `pnpm lint && pnpm typecheck && pnpm test` before declaring done. Fix, do not skip.
6. If requirements are ambiguous, ask ONE short question; otherwise pick the simplest option and state it.
7. Do not add dependencies without justification. Prefer what is already installed.

## 4. Money & data rules (critical)
- Money = **integer piasters** (1 EGP = 100). Never floats. Format only in UI.
- Saved invoices are immutable. Edit/delete after save = owner password + audit log + reversing stock/cash entries.
- Every cash movement is a row in `transactions` with `account_id` (shop vs repair). Never compute balance from anything else.
- Stock changes only through `stock_movements` inside a DB transaction together with the invoice write.
- Phones are tracked per IMEI (unique). Selling a phone sets its status; it cannot be sold twice.
- Invoice numbers are generated server-side from `counters` inside a transaction (no gaps, no client-generated numbers).
- **Tax is disabled by default** (`settings.tax_enabled = 0`). When off: `tax = 0` and `tax_rate_bp = 0` on invoices and the UI hides tax rows. When owner enables it: rate from `settings.tax_rate_bp` (1400 = 14%) is **snapshotted onto each new invoice**, so old invoices never change. Tax is computed in ONE shared function (`packages/shared/tax.ts`), exclusive by default. Never hardcode 14%.
- **Returns** (sales and purchase) are separate documents with their own numbers, never edits of the original invoice. Sales return = cash OUT of the shop account; purchase return = cash IN. Returned qty is capped at sold/purchased minus already returned. Restock only if `restock = 1` (damaged goods are not restocked). A returned phone goes back to `in_stock` (or `damaged`). Profit reports subtract returns using the cost snapshot.
- **Repair customers are not a table.** Each visit is a NEW ticket (name + phone typed in). When the phone number is entered, show that number's previous tickets and prefill the name from the latest one. `related_ticket_id` optionally links a returning device/issue to its earlier ticket.
- **Stocktake (جرد):** opening a session snapshots `system_qty`; counting never changes stock. Completing it requires the owner password and, in ONE transaction, posts `stock_movements` (reason `stocktake`) for each difference and marks missing phones (`damaged`/note). Completed sessions are immutable.
- **Shop identity** lives in `settings` (shop_name, shop_phone, shop_phone2, shop_address, logo_path, receipt_footer, warranty_text, qr_*). The app name is **Cashier**. Print code reads these settings; never hardcode shop details. Logo is stored as a file (WebP/PNG, max 1 MB, auto-resized) and rendered at the top of the receipt in monochrome.
- **QR on receipt:** only when `qr_enabled = 1` and `qr_value` is non-empty; prints the QR with `qr_caption` under it (WhatsApp/Facebook/Maps link). Sales receipt only (not the repair sticker).
- Timestamps stored UTC ISO; displayed in Africa/Cairo.

## 5. Auth model
No usernames. Staff operations are open; sensitive operations need the **owner password**:
price/cost edits, editing/deleting saved invoices, reports & profit, salaries/expenses, settings, backup/restore.
- Hash with argon2id. Never store/log plaintext. Rate-limit attempts (5 tries => 1 min lock).
- Owner session unlocks for 10 minutes of inactivity, in server memory, per client.
- Recovery via one-time recovery code generated at setup (stored hashed).
- Every sensitive action is written to `audit_log`.

## 6. Architecture rules
- UI never touches DB. UI -> REST API (Zod-validated) -> service layer -> repository -> DB.
- Services contain business logic; routes are thin; repositories contain only queries.
- All writes that touch more than one table run in ONE transaction.
- Lists are paginated server-side (limit/offset or cursor), search is indexed. No "load all products".
- API errors: `{ code, message_ar }`. User-facing messages in Arabic.

## 7. Images
Stored as files (not in DB) under `data/images/`. On upload: validate type/size, convert to WebP, create 200px thumbnail, store paths only. Lists use thumbnails.

## 8. UI rules
- Arabic only, `dir="rtl"`, Arabic-Indic or Western digits per setting (default Western). Currency label `ج.م`.
- Match the approved invoice screen style (sidebar right, cards, blue primary, green confirm).
- Keyboard-first for the cashier: barcode scan, Enter to add, F-keys for save/print.
- Every form: loading, empty, error states. No silent failures.
- Follow `.agents/skills/shop-frontend-rtl`.

## 9. Printing
Receipts: Xprinter XP-Q807K (80mm, ESC/POS, 576 dots). Repair sticker 3x4 cm: Xprinter XP-233B (TSPL, 203 dpi = 240x320 dots). LAN (TCP 9100) preferred, USB fallback via Windows RAW. All printer values come from `settings`. Print service lives in server, not UI. Follow `.agents/skills/shop-printing`.

## 10. Security baseline
Follow `.agents/skills/shop-security`. Bind server to LAN IP only, require the shared LAN access key (set at install) from the repair PC, validate everything, parameterized queries only, no secrets in repo, daily automatic backup.

## 11. Testing baseline
Follow `.agents/skills/shop-testing`. Every service function with money/stock logic needs tests. Bugs get a regression test first.

## 12. Definition of Done
Typed, validated, transactional, tested, Arabic strings, RTL checked, audit-logged if sensitive, no TODOs left silently.
