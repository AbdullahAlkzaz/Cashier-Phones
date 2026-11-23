# Task 004 — Staff users, roles, PIN login, device pairing

Put this file at `docs/tasks/004-users-roles-pairing.md`. Read `AGENTS.md` sections 3, 4, 5, 6 first.
Do the steps in order. One commit at the end of each step after owner review (do not commit on your own).
Before any migration on real data: copy `apps/desktop/data/cashier.db` to `cashier.db.bak-before-<migration number>`.
Use the next free migration number after the highest existing one. Never edit an existing migration.

## Decisions (already made, do not redesign)
- Two real drawers stay: shop drawer and repair drawer. **The cashier handles both. The technician never touches money.**
- Roles: `cashier`, `technician` (staff, log in with a PIN) and the **owner** (logs in with the existing owner password).
- The existing "owner unlock" (owner password, 10 minutes idle, in server memory) stays exactly as it is and still elevates ANY staff session for sensitive actions.
- Staff users are per person (named), not per role. Every money/stock/ticket action records WHO did it and on WHICH device.
- Devices are paired once by the owner; the shared LAN access key is only used to start pairing.
- Out of scope: mobile app, TLS, WebSocket, per-shift handover, customer accounts, employee payroll profiles.

## Step 0 — Update AGENTS.md (docs only, first commit)
1. Replace section 5 with:

```
## 5. Auth model
Two layers: (1) WHO is using the app (staff user with a PIN, or the owner), (2) the OWNER PASSWORD for sensitive actions.
- Roles: cashier, technician (staff), owner. Permissions live in ONE map: `packages/shared/src/permissions.ts`. The server enforces it in a preHandler (`requirePermission`); the UI only hides what the server would refuse. Never rely on the UI for security.
- Staff log in by tapping their name + a 4–6 digit PIN. PINs are hashed with argon2id, never logged. 5 wrong tries => that user is locked for 1 minute (per user and per device).
- The owner logs in with the owner password (argon2id, existing). Recovery via the one-time recovery code (existing).
- Sensitive operations still need the owner password even inside a staff session: price/cost edits, editing/deleting saved invoices, reports & profit, salaries/expenses, settings, backup/restore, paying suppliers from the main safe, voiding payments, debt write-offs, managing users and devices.
- Devices: each device (cashier PC, repair PC, phone) is paired once by the owner with a one-time 6-digit code (valid 5 minutes) and receives a random token; only the token's SHA-256 is stored. Revoking a device blocks it immediately. The shared LAN key is accepted ONLY by the pairing endpoint.
- Every sensitive action is written to `audit_log` with user_id and device_id.
- Technician sees no costs, profit, supplier balances or cash. Cashier sees no supplier balances or profit.
```

2. In section 1b add under "Next": `6. Staff users, roles, PIN login, device pairing (task 004).` and remove "employee profiles" and "per-device pairing" from the "Later" list (leave "employee payroll profiles" in Later).
3. In section 4b add: `The cashier owns both drawers. Closing records which user counted each drawer (daily_closings.closed_by).`
4. In section 11 add: `Every route has a permission test per role.`

## Step 1 — Schema (migration)
Nullable columns only; never backfill history (old rows show "—" as the actor).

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
  user_id INTEGER REFERENCES users(id),     -- NULL = owner session
  device_id INTEGER NOT NULL REFERENCES devices(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_active_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT NOT NULL,                 -- absolute: 16 hours
  ended_at TEXT
);
-- who/where columns, all nullable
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
INSERT OR IGNORE INTO settings(key, value) VALUES ('auth_enforced', '0');
```
Inspect `docs/schema.sql` first: if a column or table already exists under another name, reuse it and say so in the report. Update `docs/schema.sql`. Verification at the end of the migration: the new tables exist and `auth_enforced` is `0`.

## Step 2 — Permissions + server auth
1. `packages/shared/src/permissions.ts`: one typed map `permission -> roles[]`, plus `can(role, permission)`. Permissions: `sales.create`, `sales.return`, `repairs.intake`, `repairs.deliver`, `repairs.collect_payment`, `repairs.work` (status, diagnosis, notes), `repairs.add_part`, `purchases.create`, `closing.count`, `inventory.view`, `inventory.adjust`, `reports.view`, `suppliers.view`, `expenses.manage`, `settings.manage`, `users.manage`, `devices.manage`. Default matrix:
   - cashier: sales.*, repairs.intake, repairs.deliver, repairs.collect_payment, purchases.create, closing.count, inventory.view; read-only on repair tickets.
   - technician: repairs.work, repairs.add_part, inventory.view (no cost).
   - owner: everything.
2. Auth middleware order: (a) device token (header `x-device-token`) => device; (b) session token (header `x-session-token`) => user + role; (c) `requirePermission(permission)` per route. Unauthenticated routes: health, pairing endpoint (accepts the LAN access key), login screen data (`GET /auth/users` returns names + roles only, no PINs, no counts).
3. Endpoints: `POST /devices/pair {code, name, lan_key}`; `POST /auth/login {user_id, pin}`; `POST /auth/owner-login {password}`; `POST /auth/lock`; `POST /auth/logout`; owner-only: `POST/PATCH /users`, `POST /users/:id/reset-pin`, `POST /pairing-codes`, `GET /devices`, `POST /devices/:id/revoke`. All user/device management needs owner session + owner password confirmation.
4. Lockout: 5 wrong PINs => user locked 1 minute (`locked_until`), and the same counter per device. Constant-time compare via argon2. Never log PINs or tokens.
5. Session: idle lock handled by the client (lock screen after 10 minutes without input, PIN to resume = new `POST /auth/unlock`); absolute expiry 16 hours. Locking does not end the session on the server but requires the PIN again.
6. Rollout safety: while `settings.auth_enforced = 0` the server keeps today's behaviour (no login needed). The owner switches it to `1` from the settings screen ONLY after at least one cashier exists and the repair PC is paired; the switch refuses otherwise. Once `1`, the LAN key alone no longer opens any route except pairing.
7. Actor recording: every service that writes money/stock/tickets receives `ctx.userId` and `ctx.deviceId` and stores them in the new columns, in the same DB transaction. Owner session writes `user_id = NULL` with `audit_log.details` containing `"actor":"owner"`.

## Step 3 — Role-specific data rules (server side, not UI)
- Technician responses never include `cost`, `cost_total`, `profit` or supplier data: add a role-based projection in the repair routes/services (not a UI hide).
- Cashier responses never include supplier balances or profit (already the rule; add tests).
- Adding a part to a ticket by the technician is allowed; the stock/FIFO logic is unchanged; no cash row is created (Task 001).
- Repair collection (deposit/final) and delivery: cashier/owner only. The technician can mark a ticket "ready for delivery" and write notes.

## Step 4 — UI
1. Login screen: tiles with staff names (+ "المالك"), tap -> numeric pad PIN (or owner password). Arabic only, big touch-friendly buttons, loading/error/locked states ("تم قفل الحساب دقيقة").
2. Header shows the current user's name and a lock button; automatic lock after 10 idle minutes (PIN to resume).
3. Settings -> "الموظفين والأجهزة" (owner only): add/edit/disable users, reset PIN, generate pairing code (shows the 6 digits and a 5-minute countdown), list devices with last seen, revoke. The switch "تفعيل تسجيل الدخول" with the refusal message when not ready.
4. First run of a new device: "ربط الجهاز" screen (code + device name + LAN key) then the login screen.
5. Hide menu items the role cannot use (UI only; the server decides).
6. Closing screens (`ClosingTab`) show who counted each drawer; transaction rows and invoices show "بواسطة <name>".

## Tests (Vitest) — all must pass
- Permission matrix: for every route and each role (none, cashier, technician, owner) the expected 401/403/200.
- PIN: wrong PIN x5 locks 1 minute, locked user cannot log in even with the right PIN, correct PIN after the lock expires works, PINs are hashed, never returned.
- Pairing: code is one-time, expires after 5 minutes, wrong code rejected, revoked device gets 401 immediately, token stored only as a hash.
- Technician responses contain no cost/profit fields (assert by deep key scan). Cashier responses contain no supplier balances or profit.
- Actor is stored on: sale, purchase, return, ticket intake/delivery, transaction, closing, audit_log.
- Owner unlock still elevates a cashier session and still expires after 10 idle minutes.
- `auth_enforced = 0` keeps old behaviour; switching to `1` is refused with no cashier/paired device; after switching, requests without tokens get 401.
- Migration test on a copy of the real DB: old rows untouched, new columns NULL.
- Seed: add three users (cashier, technician, owner uses the owner password) to `seed:demo` if it exists.

## Definition of done
`pnpm lint && pnpm typecheck && pnpm test` green; `docs/schema.sql` and `AGENTS.md` updated; backup file exists; short report with files changed and every doubt written plainly (or "لا يوجد"). No commit before owner review.

## Known risk (state it, do not fix here)
PINs and tokens travel over plain HTTP on the LAN until TLS is added. The shop Wi-Fi used by staff devices must be separate from the customer Wi-Fi and password-protected.