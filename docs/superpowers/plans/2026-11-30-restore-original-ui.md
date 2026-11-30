# Restore Original UI Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Serve the original HTML/CSS/JS screens (4 tabs, wide monthly table, allocation dialog) from the Vercel app on desktop and phone, backed by Supabase through an in-browser `api()` adapter, behind Google sign-in.

**Architecture:** A pure adapter `createLegacyApi(deps)` maps every `/api/...` call the old `app.js` makes to the tested TypeScript core (`src/core`) and the Supabase layer (`src/api/finance.ts`). It returns the same JSON shapes the Python server returned and throws `Error(<Thai message>)` exactly like the old `api()` did. A small vanilla bootstrap (`src/main.ts`) handles the Supabase session, the allowlist and sign-out, then starts the old app. The React UI is removed.

**Tech Stack:** Vite 5 (vanilla entry), TypeScript 5, the original `app.js`/`style.css`, `@supabase/supabase-js`, Vitest + jsdom.

**Spec:** [docs/superpowers/specs/2026-11-30-restore-original-ui-design.md](../specs/2026-11-30-restore-original-ui-design.md). It builds on [2026-11-30-cloud-migration-design.md](../specs/2026-11-30-cloud-migration-design.md). Behaviour reference: `server.py` `_api` (routes and response shapes) and `finance/core.py` `get_state`.

## Global Constraints

- Visible UI is identical to `static/index.html` + `static/style.css` + `static/app.js`. The only differences are:
  - the sign-in screen
  - an "ออกจากระบบ" link in the top bar
  - the data-tab changes listed in the spec
- All calculation goes through `src/core`. The adapter contains routing and shaping only.
- Every write runs as: load fresh state, run the core op, then `applyChangesRemote(changes)`. Calls are serialized FIFO. One action is one RPC.
- Errors reach `app.js` as a thrown `Error` whose message is the Thai text. That is `ValidationError.message` for core errors, and `errorMessage(e)` from `src/api/errors.ts` for remote errors.
- Google sign-in only in production. The `VITE_DEV_LOGIN_EMAIL/PASSWORD` auto-login works in dev only.
- Keep `static/` untouched; the Python app is deleted later (cloud plan Step 8). Copy the files, do not move them.
- Money stays integer satang. Never use the `service_role` key.

## Review Focus

1. **A save fails (expired session, offline, RLS).** `api()` rejects with the Thai message, so the old `run()` shows the red toast and the old code restores the cell. The adapter has no cache to corrupt. Test: Task 1.
2. **Typing through cells with Enter fires several `PUT /api/balances` back to back.** All are saved, in order, each on fresh state. Test: Task 1.
3. **`app.js` reads a field the new state lacks.** For example `periods` as strings, `is_carried`, `account_meta` for an account without balances, or `allocation.calc.transfers`. That would break a whole tab. Test: Task 1 compares against a Python-generated `get_state` fixture.
4. **Restore with a bad file, or with a good one.** A bad file shows the Thai error and nothing is replaced. A good file first downloads the current data as JSON, then replaces it. Test: Task 1 (adapter) and Task 2 (download call).
5. **A signed-in user who is not on the allowlist.** They see only the no-access screen with sign-out, and the old app never starts. Test: Task 2.

---

### Task 1: Legacy API adapter

**Files:**
- Create: `src/legacy/api.ts`, `src/legacy/state.ts`
- Create: `tests/fixtures/legacy-state.json` (generated once by the script in Step 1)
- Create: `scripts/make-legacy-fixture.py`
- Test: `tests/legacyApi.test.ts`

**Interfaces:**
- Consumes:
  - core ops (exact names in `src/core/*`): `setBalance`, `setBalanceNote`, `carryForward`, `addPeriod`, `deletePeriod`, `createGroup`, `updateGroup`, `moveGroup`, `createAccount`, `updateAccount`, `moveAccount`, `previewAllocation`, `confirmAllocation`, `deleteAllocation`, `restoreJson`, `exportJson`, `compute`, `Draft`
  - constants: `ROLES`, `ROLE_ORDER`, `ALLOC_INPUTS`, `LH_RESERVE_RANGE_SATANG`
  - `errorMessage` from `src/api/errors.ts`
  - `ValidationError`
- Produces:
  ```ts
  // src/legacy/state.ts
  legacyState(s: FinanceState): LegacyState
  // Same keys as core.get_state:
  //   groups, accounts (Draft order), periods: string[],
  //   balances: (Balance & { is_carried: boolean })[] ordered by period then account_id,
  //   roles, role_order, alloc_inputs, lh_reserve_range_satang,
  //   plus ...compute(s) (summary, account_meta, latest_period)
  // src/legacy/api.ts
  interface LegacyDeps { loadState(): Promise<FinanceState>; applyChangesRemote(c: ChangeSet): Promise<void>; replaceAllRemote(s: FinanceState): Promise<void> }
  createLegacyApi(deps: LegacyDeps): (method: string, url: string, body?: unknown) => Promise<unknown>
  ```
- Routes. Each response has the same shape as `server.py` `_api`:

  | Method and path | Core call | Response |
  |---|---|---|
  | `GET /api/state` | `legacyState(fresh)` | state |
  | `POST /api/accounts` | `createAccount` | `{id}` |
  | `PATCH /api/accounts/:id` | `updateAccount` | account |
  | `POST /api/accounts/:id/move` | `moveAccount` | `{ok:true}` |
  | `POST /api/groups` | `createGroup` | `{code}` |
  | `PATCH /api/groups/:code` | `updateGroup` | group |
  | `POST /api/groups/:code/move` | `moveGroup` | `{ok:true}` |
  | `POST /api/periods` | `addPeriod(period, carry_groups)` | `{period, carried}` |
  | `DELETE /api/periods/:p` | `deletePeriod` | `{ok:true}` |
  | `POST /api/periods/:p/carry` | `carryForward(p, account_ids)` | `{carried}` |
  | `PUT /api/balances` | see below | see below |
  | `POST /api/allocations/:p/preview` | `previewAllocation` on fresh state | preview (**no write**) |
  | `POST /api/allocations/:p/confirm` | `confirmAllocation(inputs, balances, accept_negative)` | `{period, written, propagated}` |
  | `DELETE /api/allocations/:p` | `deleteAllocation` | `{ok:true}` |
  | `POST /api/restore` | `restoreJson(body)` then `replaceAllRemote` | `{accounts, periods, balances}` counts |
  | anything else | — | throws `Error('not found')` |

  `PUT /api/balances`: if the body has `note` and no `amount`, call `setBalanceNote` and return `{ok:true}`. Otherwise call `setBalance(account_id, period, amount, note, keepNote = !('note' in body))` and return `{ok:true, value, propagated}`.

  The old `/api/audit`, `/api/backups` and `/api/backup` routes are not served. Task 2 removes their callers.

- [ ] **Step 1: Generate the Python fixture.**
  - `scripts/make-legacy-fixture.py` builds an in-memory DB with `finance.core`, using the `AllocBase` setup from `tests/test_core.py:258-276`: 7 accounts with roles and balances for 2026-10.
  - It then confirms the allocation for 2026-11, adds one account with no balances, and adds one carried period 2026-12 with `carry_groups=['C']`.
  - It writes `json.dumps(core.get_state(conn), ensure_ascii=False)` to `tests/fixtures/legacy-state.json`.
  - The script must be deterministic, so freeze `core._now` and `uuid4` with monkeypatching.
  - Run: `python3 scripts/make-legacy-fixture.py`.
- [ ] **Step 2: Write the failing tests** in `tests/legacyApi.test.ts`, using a `Mem`-backed fake `LegacyDeps` (from `tests/helpers.ts`) that persists writes:
  - `GET /api/state matches the Python get_state fixture`. Rebuild the same data through the adapter's write routes (Python ids become the TS ids via a mapping), then compare.
    - Compare deep keys and values, ignoring `created_at`/`updated_at`/`confirmed_at` values but not their presence.
    - Normalize account ids through the mapping.
    - `periods` must be `string[]`. Every balance must have `is_carried`.
  - `every route calls the matching core op and returns the server.py shape`. Use one `it` per table row.
  - `preview never calls applyChangesRemote`.
  - `a core ValidationError rejects with its Thai message` (e.g. deleting a period that has data rejects with `ลบเดือน 2026-10 ไม่ได้ เพราะมียอดบันทึกอยู่ …`).
  - `a remote failure rejects with errorMessage(e)`. Review Focus #1: `applyChangesRemote` rejects with `{code:'P0001', message:'X'}`, so the promise rejects with `X`. A second call still works.
  - `three PUT /api/balances fired without awaiting are applied in order, each on fresh state` (Review Focus #2).
  - `restore with an invalid file rejects and never calls replaceAllRemote`. `restore with a valid file calls replaceAllRemote once and returns counts` (Review Focus #4, adapter half).
  - `unknown route rejects with 'not found'`.
- [ ] **Step 3:** Run `npx vitest run tests/legacyApi.test.ts`. Expected: FAIL (module missing).
- [ ] **Step 4: Implement** `src/legacy/state.ts` and `src/legacy/api.ts`.
  - Route with a small regex table.
  - The FIFO queue is a promise chain whose links never reject.
  - Wrap remote errors: `throw new Error(errorMessage(e))`.
  - Rethrow a core `ValidationError` as `new Error(e.message)`.
- [ ] **Step 5:** Run `npx vitest run tests/legacyApi.test.ts`. Expected: PASS. Then `npm test` and `npx tsc -b`: all PASS.
- [ ] **Step 6: Commit:** `feat(legacy): api() adapter from the original app to the TS core and Supabase`.

---

### Task 2: Original screens, sign-in shell, React removal

**Files:**
- Create:
  - `src/legacy/app.js`: a copy of `static/app.js` with the changes below
  - `src/legacy/style.css`: a copy of `static/style.css`, plus a few lines for the sign-in box and sign-out link in the same visual language
  - `src/legacy/markup.ts`: the `<header>`, `<main>` and `<dialog>` markup copied from `static/index.html` `<body>`, with the data-tab changes, exported as a string
  - `src/main.ts`: the bootstrap
  - `src/shell.ts`: the sign-in, no-access and loading screens
- Modify: `index.html` (vanilla entry `<script type="module" src="/src/main.ts">`, title `สรุปสินทรัพย์ครอบครัว`, keep the manifest/icon/theme-color lines), `package.json` (remove `react`, `react-dom`, `react-router-dom`, `@tanstack/react-query`, `recharts`, `@vitejs/plugin-react`, `@testing-library/react`, `@testing-library/user-event`, `@types/react*`; keep `@testing-library/dom` and `jest-dom`), `vite.config.ts` (drop the react plugin), `tsconfig.json` (drop `jsx`; add `allowJs` only if needed), `README.md` (menu description), `tailwind.config.js` and `postcss.config.js` (delete them if nothing uses Tailwind any more)
- Delete: `src/App.tsx`, `src/main.tsx`, `src/index.css`, `src/strings.ts` (move any strings the shell needs into `src/shell.ts`), `src/features/`, `src/components/`, `src/auth/`, `src/api/FinanceContext.tsx`, and the React UI tests: `accountsPage`, `allocation.page`, `backupPage`, `dashboard.test.tsx`, `dashboardModel`, `financeContext`, `monthTable`, `monthView`, `requireAuth`, `renderWithFinance.tsx`. Keep `dashboardModel.ts` only if `app.js` needs it; it does not.
- Test: `tests/shell.test.ts`

**Interfaces:**
- Consumes: `createLegacyApi` (Task 1), `loadState`, `applyChangesRemote`, `replaceAllRemote` (`src/api/finance.ts`), `supabase` (`src/lib/supabase.ts`), `exportJson`, `exportWideRows`, `exportLongRows`, `toCsv`, `downloadText` (`src/lib/download.ts`).
- Produces: `startShell(root: HTMLElement, deps?: ShellDeps): Promise<void>` in `src/shell.ts`. `ShellDeps` lets tests inject the auth client, the membership check and `startApp`. Also `startApp(api, helpers): void`, exported from `src/legacy/app.js`, where `helpers = { signOut(): void, download: { monthlyCsv(): Promise<void>, balancesCsv(): Promise<void>, backupJson(): Promise<void> } }`.

Changes to the `app.js` copy (everything else stays byte-identical):
- The global `api()` comes from `startApp`'s argument. `fetch` is never called.
- Remove the auto-start at the bottom of the file. `startApp` runs the original setup and `load()`.
- Data tab:
  - The three `<a href="/api/export/...">` become buttons that call `helpers.download.*`. Keep the labels and file names: `monthly-summary-YYYY-MM-DD.csv`, `balances-YYYY-MM-DD.csv`, `finance-backup-YYYY-MM-DD.json`, with a local-time date.
  - The "สำรองฐานข้อมูล" card becomes:
    - title `สำรองข้อมูล`
    - button `ดาวน์โหลดไฟล์สำรอง (JSON)` that calls `helpers.download.backupJson`
    - the muted line `มี Google Sheet สำรองให้อัตโนมัติทุกวัน (ดู docs/backup.md)`
    - The backup list is removed.
  - Restore keeps the old confirm text. After OK it first `await helpers.download.backupJson()`, then calls `api("POST","/api/restore",data)`.
  - Remove the "ประวัติการแก้ไข" card, `renderDataTab`'s audit and backup-list fetches, and `ACTION_TH`. Remove the `#backup-now` handler.
- Top bar: add `<a href="#" id="sign-out" class="ghost">ออกจากระบบ</a>` at the right end of `<nav>`, with the user's email beside it in `<small>`, calling `helpers.signOut`.

Shell behaviour:
- **Loading:** a centred `กำลังโหลด…`.
- **No session:** a centred card in the old style with title `สรุปสินทรัพย์ครอบครัว`, the line `เข้าสู่ระบบเพื่อดูข้อมูลการเงินของครอบครัว`, and a button `เข้าสู่ระบบด้วย Google`. The button calls `supabase.auth.signInWithOAuth({provider:'google', options:{redirectTo: location.origin}})`. In dev, the `VITE_DEV_LOGIN_*` auto-login runs first, as in the old AuthProvider.
- **Session but not a member** (`allowed_emails` select returns 0 rows): `บัญชีนี้ไม่ได้รับอนุญาตให้เข้าถึงข้อมูล` with the email and a `ออกจากระบบ` button. `startApp` is not called.
- **Member:** inject the markup, import the CSS, and call `startApp(createLegacyApi({loadState, applyChangesRemote, replaceAllRemote}), helpers)`.
- **Membership check fails** (network): `โหลดข้อมูลไม่สำเร็จ` with a `ลองอีกครั้ง` button.
- **Auth state change to signed out:** reload the page.

- [ ] **Step 1: Write the failing tests** in `tests/shell.test.ts` (jsdom, everything injected):
  - `no session shows the Google button and clicking it calls signInWithOAuth with redirectTo location.origin`
  - `non-member sees the no-access text, the email and a sign-out button; startApp is never called` (Review Focus #5)
  - `member: startApp is called once with an api function`; the injected markup contains the 4 tabs `ตารางรายเดือน`, `แดชบอร์ด`, `จัดการบัญชี`, `สำรอง / ส่งออก`, plus `ออกจากระบบ`; it does not contain `ประวัติการแก้ไข` or `/api/export/`
  - `membership query error shows โหลดข้อมูลไม่สำเร็จ with a retry that re-checks`
  - `restore flow downloads the current backup before calling POST /api/restore` (Review Focus #4, UI half). Load `src/legacy/app.js` into jsdom with a fake `api` that serves a small state, simulate choosing a file, stub `confirm` to true, then assert the call order `[backupJson, POST /api/restore]`.
- [ ] **Step 2:** Run `npx vitest run tests/shell.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the files above. Delete the React code and tests, and the unused dependencies (`npm uninstall …`).
- [ ] **Step 4:** Run `npm test`, `npx tsc -b`, `npm run build`. Expected: all PASS. The build has no React chunks.
- [ ] **Step 5: Manual check in a real browser.**
  1. `npx supabase start`, load `supabase/schema.sql`, add a test user and their allowlist email as in the README, then run `npm run dev` with `VITE_DEV_LOGIN_*` set.
  2. Open it at desktop width and at a 390 px width.
  3. Check that each tab looks and behaves as in `python3 server.py` on the same data. Use `scripts/migrate.ts` with a backup exported from the Python app.
  4. Exercise the table edits (Enter/↓, right-click note), an allocation dialog confirm, an account rename, the exports and a restore.
  5. Record any differences in the report.
  6. Stop the stack afterwards. Never prune Docker.
- [ ] **Step 6:** Update the README menu and usage section to describe the original 4 tabs and the sign-in. Remove mentions of the mobile bottom bar and the allocation wizard.
- [ ] **Step 7: Commit:** `feat: serve the original screens on the cloud app; remove the React UI`.
