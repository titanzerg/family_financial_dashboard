# Family Finance Dashboard — Cloud Migration Design

Date: 2026-11-30
Product spec: [spec_v0.3.md](../../../spec_v0.3.md) is still the source of truth for what Module 1 does (monthly balances, salary allocation, totals, dashboard). This document covers only what changes when the app moves from a local Python server to the cloud.
Reference project: `../dog_life_management` (same owner, same stack, already in daily use). Copy its patterns wherever they fit.

## 1. Intent

Today the app runs as `python3 server.py` on one Mac and only accepts connections from that machine (127.0.0.1). The owner and his wife both want to enter and view the family's monthly balances from their phones, without a computer being on. They already use `dog_life_management` (React + Supabase + Vercel) and find it easy, so they want this app to work the same way.

Success: both of them sign in with Google on their phones and can do everything the app does today: enter monthly balances, run the salary allocation, view the dashboard, manage accounts, and export or back up the data. The existing data is moved over intact. After that, the local Python server is retired.

## 2. Goals, non-goals, anti-goals

**Goals**
- The same Module 1 behaviour as today (spec v0.3, current `finance/core.py`), served from Vercel, with data in Supabase.
- Mobile-first screens for the three main jobs (section 6). The wide month table stays on desktop.
- Google sign-in, restricted to the two household emails.
- Move all current data: groups, accounts with their roles, periods, balances with their `source` and notes, and allocations.
- Backups that do not depend on the Mac.

**Non-goals**
- Audit log. The owner said he would not look at it, so there is no `audit_log` table, no history page, and no "who changed this" tracking.
- Conflict handling for simultaneous edits. The two of them take turns, so the last write wins with no warning.
- Separate view-only and edit permissions. Both users have the same full access.
- Offline use, native apps, new features (Module 2/3, Excel import).

**Anti-goals** (would count as failure even if everything else works)
- Anyone outside the allowlist can read any financial data, including by calling Supabase directly with the public anon key. The only exception is the token-gated Sheet export (5.6): without the secret token, it returns nothing.
- A save that writes only part of its rows. For example, the allocation records some balances but not others, or a back-dated edit updates some later months but not the rest.
- Money calculated in floating point, or a calculation result that differs from the current Python logic.
- The free Supabase project pauses and data becomes unreachable without the owner noticing (see 5.6).

## 3. Constraints

- Free tiers only: Supabase Free, Vercel Hobby, Google Cloud OAuth (free).
- Thai UI, and keep today's wording.
- Money is stored as integer satang (`bigint`). Parsing rules are unchanged: commas, `฿` and spaces are allowed, at most 2 decimal places, an empty field means "not recorded" and is never 0, and negative amounts are allowed.
- Main devices: Android phones (Samsung, as for dog_life) and a desktop browser.

## 4. Approaches considered

| | Approach | Trade-off |
|---|---|---|
| **1 (chosen)** | React + TS + Vite like dog_life. Logic ported to pure TypeScript and tested with vitest by porting `tests/test_core.py`. Each save goes through one Postgres function that writes all of its rows in a single transaction | Most work, since the desktop table is rebuilt too. In return it uses the same stack as dog_life, and most screens need rebuilding for mobile anyway |
| 2 | Keep `static/app.js`, move the logic into plpgsql functions | The desktop screen barely changes, but about 1,200 lines of logic become plpgsql, which is the hardest to test, and a no-framework app.js becomes complex once it has to serve both desktop and mobile |
| 3 | Keep the Python logic as Vercel Python functions talking to Supabase Postgres | The logic and tests survive, but this means hand-written JWT checks, managing DB connections from serverless functions, a structure unlike dog_life, and the mobile UI still has to be rebuilt |

The owner chose approach 1.

## 5. Architecture (decided)

### 5.1 Hosting and repo
- Same GitHub repo (`family_financial_dashboard`). The new app goes at the repo root with the same layout as dog_life: `src/`, `supabase/schema.sql`, `supabase/updates/`, `tests/`, `vercel.json` with the SPA rewrite. Vercel builds from `main`.
- Once the migration is verified, delete the Python app (`server.py`, `finance/`, `static/`, `tests/test_core.py`). It stays in git history. The migration script (5.7) stays.
- **Use a separate Supabase project from dog_life (Claude's call).** This keeps the financial data apart, with its own allowlist and keys. Supabase Free allows 2 active projects.

### 5.2 Auth and access
- Google sign-in only, through Supabase Auth. There is no email/password form in production. A dev-only email/password auto-login like dog_life's `devAutoLogin` is fine.
- Use the `allowed_emails` table and an `is_household_member()` security-definer function, as in dog_life. Every table has RLS enabled with a single policy: `for all to authenticated using (is_household_member()) with check (is_household_member())`. Nothing is granted to `anon` except `sheet_export(p_token)` (5.6).
- Each RPC (5.4) is `security invoker`, so the RLS policies apply inside it, and also checks `is_household_member()` at the top.
- When someone signs in successfully but is not on the allowlist, show a clear Thai "no access" screen with a sign-out button.
- The README documents the one-time Google Cloud OAuth setup, following dog_life's README §3.

### 5.3 Data model (Postgres)
This mirrors SQLite schema v3, without `audit_log` and the `legacy_v2_*` tables.

- `account_groups(code text pk, name_th, name_en, sort_order int, description, is_active bool)`
- `accounts(id text pk, name, group_code → account_groups, sort_order int, note, is_active bool, role text null unique (partial), created_at timestamptz, updated_at timestamptz)`. Role is one of `SAL, A1, A2, A3, LH`. Keep the existing IDs (`acc_…`, `G…`).
- `periods(period text pk check '^\d{4}-\d{2}$', created_at)`
- `balances(account_id, period, amount_satang bigint, source text check in ('manual','carried','allocated'), note, updated_at, pk(account_id, period))`
- `allocations(period pk → periods, inputs jsonb, calc jsonb, confirmed_at, updated_at)`. Use `jsonb` instead of the JSON-text columns, with the same content shape as today's `calc_json` (`inputs_satang`, `transfers`, `targets`, `accounts`, `account_names`, `total_out_satang`, `items`, `accepted_negative`).
- Seed the 4 default groups (A–D) in `schema.sql` for a fresh project. The real data replaces them during migration.
- The constants (A-1 27,000; A-2 36,600; A-3 24,000; LH range 200,000–300,000; role labels; transfer order) stay in code, in a TS module that mirrors `ROLES` / `TRANSFER_ORDER`. They are not stored in the DB, just as today.

### 5.4 Where the logic runs
- **Client (pure TypeScript, unit-tested):** everything in `core.py` that is calculation or validation: `parse_period`, `parse_amount`, `format_amount`, `compute_allocation`, `_auto_value`, `preview_allocation`, `_propagate`, `dependents`, `cell_status`, `compute` (totals, changes, missing and carried lists, latest period), CSV exports and JSON export. These functions take the full in-memory state, which is small (12 accounts, a few dozen balances per year), and return results or a **change set**.
- **Server (Postgres functions called through `supabase.rpc`):** only the parts that must be atomic. Suggested split:
  - `apply_balance_changes(p_upserts jsonb, p_deletes jsonb, p_ensure_periods text[])`: used by single-cell edits together with their propagation, by carry-forward, and by add-month with carry.
  - `confirm_allocation(p_period, p_inputs, p_calc, p_upserts, p_deletes)`: upserts the allocation row and writes the month's balances plus their propagation, all in one transaction.
  - `delete_allocation(p_period)`: changes `allocated` balances of that month to `manual` and deletes the allocation row (the same logic as today).
  - `restore_backup(p_data jsonb)`: replaces all data in one transaction.
  - Plain single-row operations (rename an account, move sort order, set a role, toggle active, add or delete a group or period, edit a note) can go through ordinary table calls, as long as each one is a single statement or a small RPC. A role reassignment, which clears the old holder and sets the new one, must be one RPC.
- The server functions re-check the invariants that guard against corrupt data: valid `source` values, period format, at most one account per role, a period can only be deleted when it has no balances and no allocation, a group can only be deactivated when it has no active accounts, and an account holding a role cannot be deactivated. Calculation correctness stays the client's job and is covered by tests.
- Last write wins. There is no version check (decided).

### 5.5 Screens
Navigation is a bottom bar on mobile and a top bar on desktop, with 4 entries: **ยอด** (balances) · **แดชบอร์ด** (dashboard) · **จัดสรร** (allocation) · **เพิ่มเติม** (more: account management, backup/export, sign out).

1. **ยอด (balances)**
   - Mobile, chosen: one month at a time. The month name sits between ‹ › arrows. Below it, accounts are listed by group with the group colour and role badge. Each row has a large amount field (`inputmode="decimal"`), a source marker (⇄ allocated, ↻ carried, red when not yet entered), and a small change-vs-previous-month line. The month total is at the bottom.
   - From the same screen the user can add a month (with "carry investment groups forward"), run carry-forward for empty cells, and add or edit a note per cell.
   - Desktop: the current wide table (accounts × months) with its keyboard behaviour (Enter/↓ next, Esc cancel, note editing).
   - Before a back-dated edit is saved, show the same warning as today: the later automatic months that will be recalculated (`dependents`).
2. **จัดสรร (allocation), chosen: step by step**
   - Step 1: enter the 4 inputs (salary, A-2 after the card payment, A-3 after the card payment, kept, default 0).
   - Step 2: the transfer list in transfer order, in large type, with the destination account name and the total out. Negative amounts are highlighted and need a second confirmation.
   - Step 3: review the month's proposed balances for every account (editable, with "use the system values for every field", and rows whose saved value would change highlighted), then "โอนเสร็จแล้ว — บันทึกยอด" (transfers done, save the balances).
   - Back navigation keeps what was entered. Opening an allocation that was already confirmed shows its saved inputs and allows deleting it.
   - Desktop can use the same steps.
3. **แดชบอร์ด (dashboard), chosen: cards stacked vertically**
   - A month selector, notices (missing, carried, allocated accounts), total assets with the change vs the previous recorded month, the LH card with the reserve range, the allocation summary, group totals with bars, a trend chart, and the per-account table.
   - Same content as today, re-laid-out. Use recharts for the trend, as dog_life does.
4. **เพิ่มเติม (more)**
   - Account management (the current tab's features: add, rename, regroup, sort, deactivate, roles, groups).
   - Export: CSV monthly, CSV long, JSON full backup, all generated in the browser.
   - Restore from JSON.
   - Sign out.

Other UI requirements:
- "Add to home screen" support (manifest and icon), as in dog_life.
- Refetch on window focus, so one person sees the other's changes.

### 5.6 Backups and keeping the project awake
- The SQLite snapshot backups (`data/backups/`, "backup before change") go away.
- **JSON backup** stays: a download button, in the same format (`family-finance-dashboard/backup`). Bump the schema version to 4 and drop `audit_log`. Restore must still accept v1–v3 files, following the same rules as `restore_json`.
- **Before a restore replaces all data, offer a JSON download of the current data (Claude's call).** This replaces the old "backup before restore" behaviour.
- **Daily Google Sheet copy, which also acts as the keep-alive (decided by the owner, option B).** Supabase Free pauses a project after about 1 week without activity, and this app may be used only a few times a month. Port dog_life's pattern: `docs/backup.md`, `scripts/google-sheet-backup.gs`, `supabase/updates/2026-11-12_sheet_export.sql`.
  - A `backup_tokens` table with RLS on and no policies, plus a `security definer` function `sheet_export(p_token text)` granted to `anon`. It is read-only and returns nothing unless the token matches. The owner accepted this exception to 5.2 knowing the token is the only protection.
  - The export covers groups, accounts, balances (period, account name, amount in THB, source, note) and allocations (inputs and transfers). Show it as readable tabs, for example a wide monthly sheet like the CSV export plus a long balances sheet.
  - An Apps Script with a daily time trigger, run from the owner's Google account, calls the function with the anon key and the token. Never use the `service_role` key.
  - **Failure notice:** set the trigger's failure notification to email the owner daily. The script throws on any non-2xx response or an empty result, so a paused project produces an email.
  - The README explains how to unpause the project, how to rotate the token, and that the Sheet is a read-only copy: restore is always from the JSON file.

### 5.7 Data migration (one time)
1. On the Mac, run the current app's JSON export (`/api/export/backup.json`, or a small script calling `core.export_json`), and keep the `.sqlite` file and this JSON in a safe place outside the repo.
2. Sign in to the new app and restore that JSON through the restore screen, since restore already accepts v3. This also tests restore against real data.
3. Verify: for every period, the totals, group totals and change-vs-previous match the old app, and the per-cell `source` and notes match. A small comparison script, or a checklist in the README, is enough.
4. `audit_log` (110 rows) and the `legacy_v2_*` tables (36 + 1 rows) are not migrated. They remain in the archived `.sqlite` and JSON.

## 6. Decisions made with the owner

| Topic | Decision |
|---|---|
| Who uses it | Owner and wife, same permissions, both enter and view, mostly from phones |
| Stack | React + TS + Supabase + Vercel, like dog_life |
| Login | Google sign-in (owner's preference), allowlist of two emails |
| Audit log | Not needed |
| Simultaneous edits | Not a concern; last write wins |
| Mobile balances screen | One month at a time (mockup A) |
| Mobile allocation | Step by step: inputs → transfers → review and save |
| Dashboard and nav | Stacked cards; bottom nav ยอด · แดชบอร์ด · จัดสรร · เพิ่มเติม |
| Daily backup and keep-alive | Google Sheet copy, as in dog_life, through a token-gated anon function; Apps Script failure emails alert the owner |

## 7. Left to the builder
- Component structure, styling details (Tailwind like dog_life), and the breakpoint between the mobile and desktop layouts.
- The exact RPC signatures and the change-set format, as long as each user action is one transaction.
- How a note is opened on mobile (an icon or a long press).
- How the Python tests map onto vitest. Every behaviour `tests/test_core.py` covers must have an equivalent TS test. Add RPC or RLS tests against local Supabase (Docker) if practical.
- README in Thai, structured like dog_life's: first-time setup (Supabase project, `schema.sql`, `allowed_emails`, Google OAuth, Vercel env vars, URL configuration), migration steps, unpausing the project, backups.

## 8. Claude's calls (the owner can override)
- A separate Supabase project from dog_life.
- The new app replaces the Python app in the same repo. The Python code is deleted only after the migration is verified.
- Constants (27,000 / 36,600 / 24,000 / LH range) stay in code, not in the DB.
- Timestamps in the old SQLite data have no timezone. They are read as Asia/Bangkok during migration.
- Restore offers a JSON download of the current data first.
- `audit_log` and `legacy_v2_*` are not migrated. They are kept in the archived `.sqlite` and JSON.
