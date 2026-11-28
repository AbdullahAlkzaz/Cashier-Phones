# Task 004 — Staff users, roles, PIN login, device pairing (updated)

Put this file at `docs/tasks/004-users-roles-pairing.md` (replace the earlier copy). Read `AGENTS.md` sections 3, 4, 4b, 4c, 5, 6, 8 first.
Run it in SEPARATE sessions, one step per session, report after each, and wait for owner approval before the next. No commit before owner review.
ONE agent session in the folder at a time. Do not touch printing/sticker files. The settings screens may be edited only in Step 4 and only if no other session has uncommitted settings changes (check `git status` first and stop to ask if it does).
Before any migration on real data: copy `apps/desktop/data/cashier.db` to `cashier.db.bak-before-<migration number>`. Use the next free migration number. Never edit an existing migration.
Report format: paste raw output of `git status --short`, `git diff --stat`, `pnpm lint`, `pnpm typecheck`, `pnpm test` (last 20 lines), then a table of items done / not done. No dates, no invented component names. If you are unsure, write the doubt plainly instead of guessing.

## Decisions (already made, do not redesign)
- Two real cash drawers stay (shop and repair). The cashier handles both. The technician never touches money.
- Roles: `cashier`, `technician` (staff, log in with a PIN) and the owner (logs in with the existing owner password).
- The existing owner unlock (`x-owner-token`, owner password, 10 minutes idle, in server memory) keeps working exactly as today and still elevates ANY staff session for sensitive actions.
- Staff users are per person (named), not per role. Every money / stock / ticket action records WHO did it and on WHICH device.
- Devices are paired once by the owner; the shared LAN access key is only accepted by the pairing endpoint.
- Rollout is safe: `settings.auth_enforced` starts at 0 (today's behaviour). The owner switches it to 1 only after a cashier exists and the repair PC is paired.
- Out of scope: mobile app, TLS, WebSocket, shifts (Task 007-B), customer accounts, payroll profiles.

## Step 0 — Report only (no code) + AGENTS.md
1. Report from the real code: (a) a table of EVERY registered route (method, path, current guard: none / requireOwner / LAN key) generated from the Fastify route table, not from memory; (b) how `x-owner-token` is created, stored and expired; (c) how the LAN access key is checked today and on which routes; (d) which services already receive `isOwner` and how.
2. AGENTS.md: replace section 5 with the text below, add to section 1b "Next: staff users, roles, PIN login, device pairing (task 004)", add to section 11 "Every route has a permission test per role and a route-registry test", and add to section 4b "The cashier owns both drawers; closings record who counted".
```
## 5. Auth model
Two layers: (1) WHO is using the app (staff user with a PIN, or the owner), (2) the OWNER PASSWORD for sensitive actions.
- Roles: cashier, technician (staff), owner. Permissions live in ONE map: `packages/shared/src/permissions.ts`. The server enforces it in a preHandler (`requirePermission`); the UI only hides what the server would refuse. Never rely on the UI for security.
- Staff log in by tapping their name + a 4–6 digit PIN, hashed with argon2id, never logged. 5 wrong tries => that user is locked for 1 minute (per user and per device).
- The owner logs in with the owner password (argon2id, existing). Recovery via the one-time recovery code (existing).
- Sensitive operations still need the owner password even inside a staff session: price/cost edits, editing/deleting saved invoices, reports & profit, salaries/expenses and recurring expenses, owner draws, settings, backup/restore, paying suppliers, counting the main safe, reopening a closing, voiding payments, debt write-offs, managing users and devices.
- Devices: each device (cashier PC, repair PC, phone) is paired once by the owner with a one-time 6-digit code (valid 5 minutes) and receives a random token; only the token's SHA-256 is stored. Revoking a device blocks it immediately. The shared LAN key is accepted ONLY by the pairing endpoint.
- Every sensitive action is written to `audit_log` with user_id and device_id.
- Technician sees no costs, profit, supplier balances or cash. Cashier sees no supplier balances, no main-safe numbers and no profit.
```
No other code in Step 0.

## Step 1 — Schema (migration)
Nullable actor columns only; never backfill history (old rows show "—").
```sql
CREATE TABLE users (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL CHECK (role IN ('cashier','technician')),
  pin_hash TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE devices (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('cashier_pc','repair_pc','mobile')),
  token_hash TEXT NOT NULL UNIQUE,
  paired_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_seen_at TEXT,
  revoked_at TEXT
);
CREATE TABLE pairing_codes (
  id INTEGER PRIMARY KEY,
  code_hash TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('cashier_pc','repair_pc','mobile')),
  expires_at TEXT NOT NULL,
  used_at TEXT
);
CREATE TABLE user_sessions (
  id INTEGER PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  user_id INTEGER REFERENCES users(id),          -- NULL = owner session
  device_id INTEGER NOT NULL REFERENCES devices(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_active_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT NOT NULL,                      -- absolute: 16 hours
  ended_at TEXT
);
ALTER TABLE audit_log ADD COLUMN user_id INTEGER;
ALTER TABLE audit_log ADD COLUMN device_id INTEGER;
ALTER TABLE transactions ADD COLUMN user_id INTEGER;
ALTER TABLE sales_invoices ADD COLUMN created_by INTEGER;
ALTER TABLE purchase_invoices ADD COLUMN created_by INTEGER;
ALTER TABLE sales_returns ADD COLUMN created_by INTEGER;
ALTER TABLE purchase_returns ADD COLUMN created_by INTEGER;
ALTER TABLE repair_tickets ADD COLUMN received_by INTEGER;
ALTER TABLE repair_tickets ADD COLUMN technician_id INTEGER;
ALTER TABLE repair_tickets ADD COLUMN delivered_by INTEGER;
ALTER TABLE daily_closings ADD COLUMN closed_by INTEGER;
ALTER TABLE service_closings ADD COLUMN closed_by INTEGER;
ALTER TABLE cash_deposits ADD COLUMN created_by INTEGER;
ALTER TABLE recurring_expense_payments ADD COLUMN paid_by INTEGER;
INSERT OR IGNORE INTO settings(key, value) VALUES ('auth_enforced', '0');
```
Inspect `docs/schema.sql` first: if a table or column already exists under another name (for example `service_closings` or the settings key format), reuse it and say so. `safe_counts` stays owner-only and needs no actor column. Update `docs/schema.sql` and the migration list test. Verification at the end of the migration: the new tables exist and `auth_enforced` is `0`.

## Step 2 — Permissions + server auth
1. `packages/shared/src/permissions.ts`: one typed map `permission -> roles[]` plus `can(role, permission)`. Default matrix:
   - cashier: `sales.create`, `sales.return`, `repairs.intake`, `repairs.deliver`, `repairs.collect_payment`, `purchases.create`, `deposits.create`, `closing.count` (shop/repair drawers and wallets), `inventory.view`, read-only on repair tickets.
   - technician: `repairs.work`, `repairs.add_part`, `inventory.view` (no costs).
   - owner: everything, including `cashbox.view`, `activity.view`, `closing.reopen`, `safe.count`, `recurring.manage`, `recurring.pay`, `owner_draw.create`, `suppliers.view`, `suppliers.pay`, `reports.view`, `settings.manage`, `users.manage`, `devices.manage`.
2. Middleware order: (a) device token (`x-device-token`) => device; (b) session token (`x-session-token`) => user + role; (c) `requirePermission(permission)` per route. A request with a valid `x-owner-token` passes every permission an owner holds (existing behaviour). Unauthenticated routes: health, the pairing endpoint (LAN key), and `GET /auth/users` (names + roles only).
3. Replace today's `requireOwner` guards with `requirePermission(<owner permission>)` and today's unguarded staff routes (`/payment-methods`, `/deposits`, `/closing/today`, `/closings`, `/service-closings` POST) with the cashier permissions above. The table from Step 0 must end with NO route left without an explicit permission or an explicit entry in a public allowlist.
4. Endpoints: `POST /devices/pair {code, name, lan_key}`; `POST /auth/login {user_id, pin}`; `POST /auth/owner-login {password}`; `POST /auth/lock`; `POST /auth/unlock {pin}`; `POST /auth/logout`; owner-only: `POST/PATCH /users`, `POST /users/:id/reset-pin`, `POST /pairing-codes`, `GET /devices`, `POST /devices/:id/revoke`. All user/device management needs the owner session and the owner password.
5. Lockout: 5 wrong PINs => user locked 1 minute (`locked_until`), and the same counter per device. Never log PINs or tokens. Session: idle lock handled by the client (10 minutes, PIN to resume); absolute expiry 16 hours.
6. Rollout safety: while `auth_enforced = 0` the server behaves exactly as today (no login needed, LAN key as today). The owner can switch it to `1` only if at least one active cashier exists and at least one repair device is paired; otherwise refused. Once `1`, requests without valid tokens get 401 except pairing and `GET /auth/users`.
7. Actor recording: services that write money/stock/tickets receive `ctx.userId` and `ctx.deviceId` and store them in the actor columns, in the same DB transaction. An owner session writes `user_id = NULL` and puts `"actor":"owner"` in `audit_log.details`.

## Step 3 — Role-specific data rules (server side, not UI)
- Technician responses never include `cost`, `cost_total`, profit or supplier data (role-based projection in the repair routes/services, not a UI hide).
- Cashier responses never include supplier balances, main-safe numbers or profit; `GET /accounts/activity` and the cashbox stay owner-only. For the owner, activity rows include `actor_name` (user name or "المالك", "—" for old rows).
- Technician can add a part (no cash row is created, Task 001) and mark a ticket ready; payments, deposits and delivery are cashier/owner only.
- Cash deposit slips, recurring-expense payments and closings show who did them.

## Step 4 — UI
1. Login screen: tiles with staff names (+ "المالك"), tap -> numeric pad PIN (or the owner password). Arabic only, big touch targets, loading / error / locked states ("تم قفل الحساب دقيقة"). Works for any number of staff.
2. Header shows the current user's name and a lock button; automatic lock after 10 idle minutes.
3. Settings -> new tab "الموظفون والأجهزة" (owner only): add / edit / disable users, reset PIN, generate a pairing code (6 digits with a 5-minute countdown), list devices with last seen, revoke, and the switch "تفعيل تسجيل الدخول" with the refusal message when not ready. Use the forms system (no silent disabled buttons, errors on fields).
4. First run of a new device: "ربط الجهاز" screen (code + device name + LAN key) then the login screen.
5. Hide menu items the role cannot use (UI only; the server decides).
6. Closing screens show who counted; transaction rows, invoices, deposit slips, activity rows and recurring payments show "بواسطة <name>".

## Tests (Vitest) — all must pass
- Route registry test: enumerate the registered Fastify routes and fail if any route lacks an explicit permission or public-allowlist entry (so a future route cannot ship unguarded).
- Permission matrix: for every route group and each role (no session, cashier, technician, owner, staff + owner unlock) the expected 401/403/200.
- PIN: 5 wrong tries lock for 1 minute, the right PIN while locked is refused, works after expiry, PINs are hashed and never returned.
- Pairing: code is one-time, expires after 5 minutes, wrong code rejected, revoked device gets 401 immediately, token stored only as a hash, the LAN key alone opens nothing else once enforced.
- Technician payloads contain no cost/profit/supplier keys (deep key scan); cashier payloads contain no supplier balances, main-safe numbers or profit.
- Actor stored on: sale, purchase, return, ticket intake/delivery, transaction, daily closing, service closing, cash deposit, recurring payment, audit_log.
- Owner unlock still elevates a cashier session and still expires after 10 idle minutes.
- `auth_enforced = 0` keeps today's behaviour; switching to 1 is refused without a cashier / paired repair device; after switching, requests without tokens get 401.
- Migration test on a copy of the real DB: old rows untouched, new columns NULL.
- UI: login flow, locked state, lock button, "الموظفون والأجهزة" forms (no silent disabled), role-based menu.

## Definition of done
`pnpm lint && pnpm typecheck && pnpm test` green; `docs/schema.sql` and `AGENTS.md` updated; backup file exists; short report with files changed and every doubt written plainly (or "لا يوجد"). No commit before owner review.

## Known risk (state it, do not fix here)
PINs and tokens travel over plain HTTP on the LAN until TLS is added. The shop Wi-Fi used by staff devices must be separate from the customer Wi-Fi and password-protected.

## Addendum A — binding decisions from the Step 0 report (apply in Steps 2–4)
1. Coverage: the real route table has 175 registered methods (HEAD follows GET). Today 101 are `requireOwner` and 74 have no route guard. After this task every one of them has an explicit permission or an explicit public-allowlist entry (the route-registry test enforces it).
2. Public allowlist (no session): health, setup status, setup (local only), owner unlock / lock / reset (LAN key only; reset needs the recovery code), device pairing, `GET /auth/users`, `GET /settings/logo`.
3. Routes that must NOT stay open to every staff session:
   - `POST /repairs/:id/price-requests/:reqId/decide`: only cashier or owner may decide. The technician may create a price request but never decide one.
   - `POST /repairs/:id/deliver` and `/deposit`: cashier or owner only.
   - Printing: `POST /print/sales/:id` cashier or owner; `POST /print/repairs/:id` and `/sticker` cashier, technician or owner; `/print/label-test`, `/print/label-calibrate`, `/print/test`, `/print/preview/*` owner only.
   - `POST /sales` and `POST /sale-returns`: cashier or owner; the technician is refused.
   - `GET /settings`: staff receive a reduced projection (the shop identity needed for receipts); the full settings (printer addresses, keys, hashes) are owner only. Verify that no hash or key is ever returned to anyone.
4. Cost and profit leaks to close in Step 3 (a staff role must never receive cost fields): `GET /products`, `GET /products/:id/profile`, `GET /phones` and the phone image routes, `GET /inventory/movements`, `GET /inventory/ledger`, `GET /sales` and `GET /sales/:id` (cost snapshots / profit), `GET /purchases` and `GET /purchases/:id` (costs and suppliers). Before coding Step 3, report a decision table (route, owner-only or role-based projection). Reuse the existing `redactForStaff` pattern of the repairs service.
5. Purchases: all writes are owner-only today (`POST /purchases`, `/phones/new`, `/phones/used`) while reads are open. Keep writes owner-only unless the owner says otherwise (pending question: does the cashier buy used phones from individuals?), and make the reads owner-only too. The cashier permission `purchases.create` from the matrix above stays OFF until the owner decides.
6. Owner session: the client button "إغلاق صلاحية المالك" only clears the local token. It must also call `POST /owner/lock` so the server token dies immediately. Remove the helper `requireOwnerIfPriceChange` (defined, never used as a preHandler) after confirming that no route needs it.
7. Local device: requests from loopback (the Cashier PC itself) are trusted today. When `auth_enforced = 1` the Cashier PC must still identify as a device and users log in with a PIN: create an implicit `cashier_pc` device for the local Electron app (no pairing code), identified by the existing local token, and report how you did it. Remote devices need pairing.
8. Failed-attempt limits: PIN login is limited per user and per device; the existing owner-password limit (per IP) stays as is.
9. Repository hygiene: `apps/server/data/cashier.db` is a tracked development database and a Step 0 run modified it. It must never be committed. The owner untracks it and adds `apps/server/data/*.db*` to `.gitignore`. Tests and scripts must never write to `apps/server/data` or `apps/desktop/data` (use temporary databases).

## Addendum B — قرارات المالك (تلغي ما يخالفها في ما سبق)

أ) **الصلاحيات لكل مستخدم.** تُخزَّن في `user_permissions`: وجود الصف يعني السماح، ولا يوجد عمود `allowed`. الأدوار `owner` / `cashier` / `technician` تبقى قوالب افتراضية تُنسخ للمستخدم عند إنشائه فقط. تغيير `users.role` لا يمس الصلاحيات؛ «تطبيق القالب» فعل صريح منفصل يُسجَّل في `audit_log` بـ`user_id` و`device_id`. أي اسم صلاحية يُكتب يجب أن يكون في كتالوج `packages/shared/src/permissions.ts`؛ السيرفر يرفض الأسماء غير المعروفة ويوجد اختبار يغطّي ذلك. السيرفر هو المُنفِّذ والواجهة تخفي فقط ما يمنعه السيرفر.

ب) **الدخول والجلسة.** الدخول مرة واحدة عند فتح التطبيق. لا كلمة سر مالك لكل عملية: من يملك الصلاحية ينفّذ، ومن لا يملكها لا يرى الزر. جلسة المالك (`owner-login`) تمنح كل الصلاحيات طوال الجلسة مع القفل التلقائي، ومدة owner token تتبع الجلسة بدل 10 دقائق ثابتة. `OWNER_ONLY` هو بالضبط خمسة أسماء: `action.user.manage` و`action.permission.manage` و`action.device.manage` و`action.backup.manage` و`action.security.manage`. تتطلب جلسة مالك ولا تُمنح لمستخدم عادي أبدًا، حتى لو حاول owner token منحها. كل صلاحية أخرى قابلة للمنح لكنها خارج قوالب الموظفين حتى يُمنح صراحةً.

ج) **القفل التلقائي.** الإعداد `auto_lock_minutes` افتراضه `10`، و`0` يعني معطّل حتى الانتهاء المطلق للجلسة بعد 16 ساعة.

د) **مصروف الكاشير.** يسمح بـ`action.expense.create` لمصروف عادي من `shop` / `repair` فقط. السيرفر يرفض `main`، وفئات الرواتب، ومسحوبات المالك (التصنيف `affects_profit=0`)، والمصروفات المتكررة. الرواتب والمتكررة وسحوبات المالك تبقى خارج قوالب الموظفين وتحت حماية `requireOwner` الحالية، وليست ضمن `OWNER_ONLY` الخمسة.

هـ) **الفني وتذاكره.** عند «بدء الصيانة» (`status = in_progress`) يُعيَّن `repair_tickets.technician_id = user_id`. بدون `view.repairs.all` يرى الفني التذاكر غير المسندة والمسندة له فقط؛ هذا فلتر إجباري في السيرفر لا إخفاء في الواجهة. تُضاف `view.repairs.all` إلى الكتالوج.

و) **المشتريات.** تبقى خارج قالب الكاشير: لا `page.purchases` ولا `action.purchase.*` للكاشير، والقراءة للمالك (Addendum A/5).

ز) **الطباعة.** يُسمح بإضافة `preHandler` لمسارات الطباعة فقط لتطبيق الصلاحيات، دون تغيير منطق الطباعة أو ملفاتها. `action.print.repair` تُمنح للفني والكاشير؛ اختبار الطابعة/الملصق/المعاينة يبقى خارج قوالب الموظفين وتحت حماية `requireOwner` الحالية، وليس ضمن `OWNER_ONLY` الخمسة.
