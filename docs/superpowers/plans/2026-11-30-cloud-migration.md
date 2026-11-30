# Family Finance Dashboard: Cloud Migration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the local Python/SQLite app with a React + TypeScript app on Vercel, using Supabase for data and Google sign-in. Both spouses can use it from their phones, with the same behaviour and data as today.

**Architecture:** All Module 1 logic is ported from `finance/core.py` to pure TypeScript functions in `src/core/`. Each user action is a pure function `(state) => OpResult` that returns a `ChangeSet`. The app sends that change set to one Postgres function, `apply_changes`, which writes it in a single transaction and re-checks the invariants. The app always reloads the full state (it is small) before computing an action.

**Tech Stack:** React 18, TypeScript 5, Vite 5, Tailwind 3, React Router 6, TanStack Query 5, recharts 2, Vitest 2 + Testing Library, Supabase (Postgres, Auth with Google, RLS), Vercel, Google Apps Script.

**Spec:** [docs/superpowers/specs/2026-11-30-cloud-migration-design.md](../specs/2026-11-30-cloud-migration-design.md). Behaviour reference: [spec_v0.3.md](../../../spec_v0.3.md), `finance/core.py`, `static/app.js`, `tests/test_core.py`. These stay in the repo until Task 16. Structural reference: `../dog_life_management` (copy its patterns and file shapes).

## Global Constraints

- Free tiers only: Supabase Free, Vercel Hobby, Google OAuth.
- Thai UI. Reuse the exact Thai wording from `static/app.js`, `static/index.html` and `finance/core.py` error messages wherever the same thing is shown.
- Money is integer satang (`number` in TS, `bigint` in Postgres). Never use floats for arithmetic. `|satang| ≤ 10^15`.
- An empty amount means "not recorded", never 0.
- Constants are copied verbatim from `core.py`:
  - A-1 fixed transfer 2,700,000 satang; A-2 target 3,660,000; A-3 target 2,400,000.
  - LH reserve range 20,000,000–30,000,000.
  - `ROLE_ORDER = SAL, A1, A2, A3, LH`; `TRANSFER_ORDER = A2, A3, A1, LH`.
- Google sign-in only in production. Access is limited to `allowed_emails`. Every table has RLS. `anon` gets only `sheet_export(p_token)`. Never use the `service_role` key anywhere.
- One user action means one RPC call, which is one transaction. Last write wins; there is no version checking.
- No audit log, no `legacy_v2_*` tables.
- Backup JSON format: `"format": "family-finance-dashboard/backup"`, `schema_version` 4. Restore accepts versions 1–4.
- Local Supabase ports must not clash with dog_life (55321–55329). Use 56321 for the API, 56322 for the DB and 56323 for Studio.
- Vitest runs with `TZ: 'Asia/Bangkok'`, as dog_life does.

## Review Focus

1. **Amounts typed on a phone keyboard** (`"1,234.5"`, `" ฿500 "`, `".5"`, `"-"`, `"1.234"`). The first three parse; `"-"` and `"1.234"` show the Thai error and nothing is saved. Tests go in Task 2 and Task 9.
2. **A save fails** (expired session, RLS rejection, offline). The user sees a Thai error, the value they typed stays in the field, and the cached state is not changed. Test goes in Task 7.
3. **The other spouse changed data since this screen loaded.** The action must be computed from freshly loaded state, not stale cache, so propagation never builds on old values. Test goes in Task 7.
4. **Restoring an old-app backup with naive or junk timestamps** (`"2026-11-03T21:55:23"`, `"t"`). Naive timestamps become `+07:00`; junk becomes the restore time. Nothing is rejected for this reason. Test goes in Task 6.
5. **Double-tapping "บันทึก" on the allocation review step.** Only one confirm runs, because the button is disabled while saving. Test goes in Task 11.

---

## File Structure

```
package.json, vite.config.ts, tsconfig.json, tailwind.config.js, postcss.config.js, index.html,
vercel.json, .env.example, public/{manifest.webmanifest,icon.svg}
src/main.tsx, src/App.tsx, src/index.css, src/strings.ts
src/core/            pure logic, no React and no Supabase
  types.ts           domain types, ChangeSet, OpResult
  constants.ts       ROLES, ROLE_ORDER, TRANSFER_ORDER, LH_RESERVE_RANGE_SATANG, DEFAULT_GROUPS, ALLOC_INPUTS
  errors.ts          ValidationError, NotFoundError
  money.ts           parseAmount, formatAmount, formatTHB, signedTHB
  period.ts          parsePeriod, prevMonth, nextMonth, monthLabel, currentPeriod
  text.ts            cleanText
  draft.ts           Draft (working copy plus change recording), applyChanges, lookups
  balances.ts        setBalance, setBalanceNote, dependents, carryForward, addPeriod, deletePeriod
  summary.ts         compute, cellStatus, editWarnings
  accounts.ts        createGroup, updateGroup, moveGroup, createAccount, updateAccount, moveAccount
  allocation.ts      computeAllocation, previewAllocation, confirmAllocation, deleteAllocation
  backup.ts          exportJson, restoreJson, normalizeTimestamp
  csv.ts             exportWideRows, exportLongRows, toCsv
src/lib/supabase.ts  client (copied from dog_life)
src/api/             finance.ts (loadState, applyChangesRemote, replaceAllRemote), errors.ts,
                     FinanceContext.tsx (FinanceProvider, useFinance)
src/auth/            AuthProvider.tsx, LoginPage.tsx, RequireAuth.tsx (copied from dog_life, Google only)
src/components/      Layout.tsx (bottom/top nav), Toast.tsx, MoneyInput.tsx, ConfirmDialog.tsx,
                     useIsDesktop.ts
src/features/balances/   BalancesPage.tsx, MonthView.tsx, MonthTable.tsx, AddMonthForm.tsx, NoteDialog.tsx
src/features/allocation/ AllocationPage.tsx
src/features/dashboard/  DashboardPage.tsx, dashboardModel.ts, TrendChart.tsx
src/features/more/       MorePage.tsx, AccountsPage.tsx, BackupPage.tsx
supabase/config.toml, supabase/schema.sql, supabase/tests/db_test.sql
scripts/google-sheet-backup.gs, scripts/compare-backups.ts
tests/               *.test.ts(x), helpers.ts (Mem), setup.ts
docs/backup.md, README.md
```

---

### Task 1: Scaffold the app

**Files:**
- Create: `package.json`, `vite.config.ts`, `tsconfig.json`, `tailwind.config.js`, `postcss.config.js`, `index.html`, `vercel.json`, `.env.example`, `public/manifest.webmanifest`, `public/icon.svg`, `src/main.tsx`, `src/App.tsx`, `src/index.css`, `tests/setup.ts`, `tests/smoke.test.ts`
- Modify: `.gitignore` (add `node_modules/`, `dist/`, `.env`, `.env.local`, `*.tsbuildinfo`)

**Interfaces:**
- Produces: `npm test`, `npm run build`, `npm run dev`. The vitest config includes `tests/**/*.test.ts?(x)` and uses `tests/setup.ts`.

- [ ] **Step 1:** Copy dog_life's `package.json` with name `family-finance-dashboard`, the same dependency versions, and the same scripts. Add `"test:db": "bash supabase/tests/run.sh"`, which Task 8 creates. Copy `vite.config.ts`, `tsconfig.json`, `postcss.config.js` and `tests/setup.ts` as they are. Copy `tailwind.config.js` with the dog colours replaced by group colours `gA #e8913a`, `gB #3d8bd4`, `gC #5aa046`, `gD #9b59b6`, and the extras `gE`, `gF`, `gG` taken from `static/style.css`. Use `vercel.json` `{ "rewrites": [{ "source": "/(.*)", "destination": "/index.html" }] }`. The manifest uses name `สรุปสินทรัพย์ครอบครัว`, short_name `การเงินครอบครัว`, lang `th`, display `standalone`, and theme_color `#b5651d`.
- [ ] **Step 2:** Write `tests/smoke.test.ts`: `it('runs', () => expect(1 + 1).toBe(2))`. `App.tsx` renders `<div>สรุปสินทรัพย์ครอบครัว</div>` for now.
- [ ] **Step 3:** Run `npm install && npm test && npm run build`. Expected: 1 test passes, and the build writes `dist/`.
- [ ] **Step 4:** Commit: `chore: scaffold React + Vite app alongside the Python app`.

---

### Task 2: Domain types, constants, parsing

**Files:**
- Create: `src/core/types.ts`, `src/core/constants.ts`, `src/core/errors.ts`, `src/core/money.ts`, `src/core/period.ts`, `src/core/text.ts`
- Test: `tests/parsing.test.ts`

**Interfaces:**
- Produces:
  ```ts
  type Role = 'SAL' | 'A1' | 'A2' | 'A3' | 'LH';
  type Source = 'manual' | 'carried' | 'allocated';
  interface Group { code: string; name_th: string; name_en: string; sort_order: number; description: string | null; is_active: boolean }
  interface Account { id: string; name: string; group_code: string; sort_order: number; note: string | null; is_active: boolean; role: Role | null; created_at: string; updated_at: string }
  interface PeriodRow { period: string; created_at: string }
  interface Balance { account_id: string; period: string; amount_satang: number; source: Source; note: string | null; updated_at: string }
  interface AllocInputsSatang { salary: number | null; a2: number | null; a3: number | null; keep: number }
  interface StoredCalc { inputs_satang: AllocInputsSatang; transfers: Record<'A1'|'A2'|'A3'|'LH', number | null>; targets: { A2: number; A3: number };
    accounts: Partial<Record<Role, string>>; account_names: Partial<Record<Role, string>>; total_out_satang: number | null; items: AllocItem[]; accepted_negative: boolean }
  interface Allocation { period: string; inputs: Record<'salary'|'a2'|'a3'|'keep', string>; calc: StoredCalc; confirmed_at: string; updated_at: string }
  interface FinanceState { groups: Group[]; accounts: Account[]; periods: PeriodRow[]; balances: Balance[]; allocations: Allocation[] }
  interface ChangeSet { upsert_groups: Group[]; upsert_accounts: Account[]; upsert_periods: PeriodRow[]; delete_periods: string[];
    upsert_balances: Balance[]; delete_balances: { account_id: string; period: string }[]; upsert_allocations: Allocation[]; delete_allocations: string[] }
  interface OpResult<T> { changes: ChangeSet; result: T }
  const emptyChangeSet: () => ChangeSet; const isEmptyChangeSet: (c: ChangeSet) => boolean;
  class ValidationError extends Error {}  class NotFoundError extends ValidationError {}
  parseAmount(v: unknown): number | null;  formatAmount(s: number | null): string;   // "1234.56", "" for null
  formatTHB(s: number | null): string;  // th-TH, 2 decimals, "" for null
  signedTHB(s: number | null): string;  // "+1,000.00" / "−1,000.00" / "0.00" / "–"
  parsePeriod(v: unknown): string;  prevMonth(p: string): string;  nextMonth(p: string): string;
  monthLabel(p: string | null, style?: 'short' | 'long'): string;  currentPeriod(now?: Date): string;
  cleanText(v: unknown, field: string, required?: boolean, maxLen?: number): string | null;
  ```
  `AllocItem` is `{ role, label, account_id: string|null, account_name: string|null, formula: string, amount_satang: number|null, negative: boolean }`. Constants copy `core.py` lines 30–54 and `ALLOC_INPUTS` (752–757) exactly.

- [ ] **Step 1: Write the failing tests.** Port `TestParsing` (test_core.py:29–50) assertion for assertion: `parseAmount('1,234.56') === 123456`, `parseAmount(12.3) === 1230`, the bad list `['abc','1.234','nan','inf',true,[1]]` throws `ValidationError`, the period cases, and `formatAmount(-5) === '-0.05'`. Add Review Focus #1: `parseAmount(' ฿500 ') === 50000`, `parseAmount('.5') === 50`, and `parseAmount('-')` throws. Add `prevMonth('2026-01') === '2025-12'`, `nextMonth('2026-12') === '2027-01'`, and `cleanText('  ', 'ชื่อบัญชี', true)` throws with message `กรุณาระบุชื่อบัญชี`.
- [ ] **Step 2:** Run `npx vitest run tests/parsing.test.ts`. Expected: FAIL (modules missing).
- [ ] **Step 3: Implement.** `parseAmount` must use string or integer arithmetic, never float multiplication. Validate against `/^-?(\d+)?(\.\d{0,2})?$/` after stripping `,`, `฿` and spaces, require at least one digit, and build satang from the integer and fraction parts. Numbers go through `String(v)` first. Thai messages are copied from `core.py:273–321`.
- [ ] **Step 4:** Run `npx vitest run tests/parsing.test.ts`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(core): domain types, constants, amount and period parsing`.

---

### Task 3: Draft state, balances and summary

**Files:**
- Create: `src/core/draft.ts`, `src/core/balances.ts`, `src/core/summary.ts`, `tests/helpers.ts`
- Test: `tests/balances.test.ts`

**Interfaces:**
- Consumes: everything from Task 2.
- Produces:
  ```ts
  emptyState(): FinanceState                         // DEFAULT_GROUPS (A–D), nothing else
  applyChanges(s: FinanceState, c: ChangeSet): FinanceState   // pure; same order as the SQL apply_changes
  class Draft {
    constructor(s: FinanceState, now?: string)
    state: FinanceState; now: string
    getBalance(aid, period): Balance | undefined
    latestBefore(aid, period): { period: string; amount_satang: number } | null
    accounts(): Account[]   // sorted: group sort_order, code, account sort_order, created_at
    groups(): Group[]       // sorted: sort_order, code
    getAccount(id): Account // throws NotFoundError('ไม่พบบัญชี')
    getGroup(code): Group   // throws NotFoundError
    getAllocation(period): Allocation | undefined
    ensurePeriod(p): void
    writeBalance(aid, p, satang: number | null, source: Source, note: string | null): Balance | null  // deletes when null; no-op if unchanged
    putAccount(a), putGroup(g), putAllocation(a), dropAllocation(p), dropPeriod(p)
    finish<T>(result: T): OpResult<T>   // one final entry per key
  }
  setBalance(s, accountId, period, amount: unknown, note?: string | null, keepNote?: boolean): OpResult<{ value: Balance | null; propagated: { account_id: string; period: string; amount_satang: number }[] }>
  setBalanceNote(s, accountId, period, note): OpResult<void>
  dependents(s, accountId, period): { period: string; source: Source }[]
  carryForward(s, period, accountIds?: string[]): OpResult<number>
  addPeriod(s, period, carryGroups?: string[]): OpResult<{ period: string; carried: number }>
  deletePeriod(s, period): OpResult<void>
  propagate(d: Draft, accountId, period): {...}[]   // exported for allocation.ts
  autoValue(d: Draft, accountId, period, calc: StoredCalc | null): { value: number | null; source: Source; why: AutoWhy }  // lives in balances.ts, used by allocation.ts
  compute(s): { summary: MonthSummary[]; account_meta: Record<string, AccountMeta>; latest_period: string | null }
  cellStatus(a: Account, period, entry: Balance | undefined, first: string | null, last: string | null): 'entered'|'carried'|'allocated'|'missing'|'not_yet'|'closed'
  editWarnings(s, accountId, period): string[]   // Thai lines, as in static/app.js editWarnings
  ```
  `MonthSummary` and `AccountMeta` have the same field names as `core.compute` (core.py:931–1000). `AutoWhy = { role?: Role; base_period: string|null; base_satang: number|null; transfer_satang?: number|null }`.
  `tests/helpers.ts`: `class Mem { state: FinanceState; do<T>(op: (s: FinanceState) => OpResult<T>): T }`, which applies the change set and returns the result, plus `summaryFor(state, period)`.

- [ ] **Step 1: Write the failing tests.** Port these with the same values and assertions: `TestCalculations` (test_core.py:53–100), `TestCarryForward` (103–124), `TestPeriods` (173–185), and the `dependents` assertion. Set up with `Mem` and `emptyState()`. Add `seedAccounts(mem, [['สำรองค่าใช้จ่ายรายปี','A'], ['ออมทรัพย์','B'], ['หุ้น','C'], ['LH','D']]): string[]` to `helpers.ts`. It writes `Account` rows directly through a ChangeSet with ids `acc_1…`, so this task does not depend on Task 4. Add these tests:
  - `setBalance on a month not yet in periods creates that period`
  - `writeBalance with identical values produces an empty change set`
  - `applyChanges(s, setBalance(...).changes) equals the Draft's final state`
  - `editWarnings` returns `['• ยอด พ.ย. 2569 ของบัญชีนี้ (ยกมา) จะถูกคำนวณใหม่ตามยอดนี้', ...]` for a carried dependent, using the exact text from app.js:226–236
- [ ] **Step 2:** Run `npx vitest run tests/balances.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** Port `core.py:541–745` and `920–1000` line for line onto `Draft`. `propagate` and `autoValue` follow core.py:613–660 exactly, including stopping at `manual` and stopping when the value is unchanged. `finish` builds the ChangeSet from per-key final values. Keys whose final value is "deleted" and which did not exist in the original state are omitted.
- [ ] **Step 4:** Run `npx vitest run tests/balances.test.ts`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(core): balances, carry-forward, propagation and monthly summary`.

---

### Task 4: Groups and accounts

**Files:**
- Create: `src/core/accounts.ts`
- Test: `tests/accounts.test.ts`

**Interfaces:**
- Produces:
  ```ts
  createGroup(s, name, note?): OpResult<string>          // code 'G' + 8 hex
  updateGroup(s, code, changes: Partial<Pick<Group,'name_th'|'description'|'is_active'>>): OpResult<Group>
  moveGroup(s, code, dir: 'up' | 'down'): OpResult<void>
  createAccount(s, name, groupCode, note?): OpResult<string>   // id 'acc_' + 12 hex
  updateAccount(s, id, changes: Partial<Pick<Account,'name'|'group_code'|'note'|'is_active'|'role'>>): OpResult<Account>
  moveAccount(s, id, dir: 'up' | 'down'): OpResult<void>
  ```
  Unknown keys in `changes` throw `ValidationError('ไม่รองรับการแก้ไขฟิลด์: …')`. Assigning a role clears it from the previous holder in the same change set.

- [ ] **Step 1: Write the failing tests.** Port `TestAccounts` (test_core.py:127–170) and `TestGroups` (234–255). Add these tests:
  - `role reassignment puts both accounts in one change set`
  - `deactivating an account that holds a role throws 'บัญชีนี้เป็นบัญชี A-2 ในการคำนวณเงินโอน — ยกเลิกบทบาทก่อนปิดใช้งาน'`
- [ ] **Step 2:** Run `npx vitest run tests/accounts.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** Port core.py:334–534. Moving an account to another group sets `sort_order` to the last position in the new group.
- [ ] **Step 4:** Run `npx vitest run`. Expected: all PASS.
- [ ] **Step 5:** Commit: `feat(core): groups and accounts`.

---

### Task 5: Salary allocation

**Files:**
- Create: `src/core/allocation.ts`
- Test: `tests/allocation.test.ts`

**Interfaces:**
- Produces:
  ```ts
  interface AllocCalc extends StoredCalc { period: string; problems: string[]; negatives: string[]; complete: boolean; inputs: Allocation['inputs'] }
  interface PreviewRow { account_id; account_name; group_code; role: Role | null; default_satang: number|null; default_source: Source; why: AutoWhy;
    existing: Balance | undefined; proposed_satang: number | null; keeps_manual: boolean }
  computeAllocation(s, period, inputs: Partial<Record<'salary'|'a2'|'a3'|'keep', unknown>>): AllocCalc
  previewAllocation(s, period, inputs): { calc: AllocCalc; rows: PreviewRow[]; confirmed: boolean }
  confirmAllocation(s, period, inputs, balances?: Record<string, unknown>, acceptNegative?: boolean): OpResult<{ written: …; propagated: … }>
  deleteAllocation(s, period): OpResult<void>
  ```
- [ ] **Step 1: Write the failing tests.** Port `AllocBase`, `TestAllocationFormulas` and `TestAllocationBalances` (test_core.py:258–395, except `test_json_roundtrip_v3` and `test_export_has_allocation_rows`, which go to Task 6) with identical fixtures and numbers. For example, `test_formulas` expects LH `135000_00 - 7800000`, and `test_confirm_fills_month` expects the change `13500000 - 100000 - (3660000 - 560000) - (2400000 - 400000)`. Formula strings use `toLocaleString('en-US')` for thousands (`'36,600 − ยอด A-2 หลังจ่ายบัตร'`).
- [ ] **Step 2:** Run `npx vitest run tests/allocation.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** Port core.py:752–913. `confirmAllocation` stores `calc` with exactly the keys listed in core.py:877–879, plus `accepted_negative`. Store `inputs` as `calc.inputs` (the formatted strings).
- [ ] **Step 4:** Run `npx vitest run`. Expected: all PASS.
- [ ] **Step 5:** Commit: `feat(core): salary allocation`.

---

### Task 6: Backup, restore and CSV

**Files:**
- Create: `src/core/backup.ts`, `src/core/csv.ts`
- Test: `tests/backup.test.ts`

**Interfaces:**
- Produces:
  ```ts
  const BACKUP_FORMAT = 'family-finance-dashboard/backup'; const SCHEMA_VERSION = 4;
  exportJson(s, now?: string): { format; schema_version: 4; exported_at; groups; accounts; periods; balances; allocations }
  restoreJson(data: unknown, now?: string): FinanceState     // validates everything, throws ValidationError, never partial
  normalizeTimestamp(v: unknown, now: string): string
  exportWideRows(s): string[][];  exportLongRows(s): string[][];
  toCsv(rows: string[][]): string    // '﻿' + RFC4180, CRLF
  ```
  v4 allocations are `{period, inputs (object), calc (object), confirmed_at, updated_at}`. v3 allocations carry `inputs_json` and `calc_json` strings, which get parsed. v1 and v2 files follow core.py:1079–1150. Integer-like 0/1 `is_active` values become booleans.

- [ ] **Step 1: Write the failing tests.** Port `test_json_roundtrip`, `test_restore_rejects_bad_file_without_changes`, `test_exports`, `test_json_roundtrip_v3`, `test_export_has_allocation_rows` and `test_restore_v1_and_v2_backups` (test_core.py:196–231, 389–401, 453–471). Add these tests:
  - `restores a v3 file exported by the Python app`. The fixture is a hand-written v3 object with `inputs_json`/`calc_json` strings, an `audit_log` array (ignored) and `is_active: 1`.
  - Review Focus #4: `normalizeTimestamp('2026-11-03T21:55:23', NOW) === '2026-11-03T21:55:23+07:00'`, `normalizeTimestamp('t', NOW) === NOW`, `normalizeTimestamp('2026-11-30T01:00:00.000Z', NOW)` is unchanged, and `restoreJson` of the v1 fixture whose timestamps are `'t'` succeeds.
  - `toCsv starts with a BOM and quotes cells containing comma or quote`.
- [ ] **Step 2:** Run `npx vitest run tests/backup.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** Port core.py:1021–1150. Thai error messages are copied verbatim.
- [ ] **Step 4:** Run `npx vitest run`. Expected: all PASS.
- [ ] **Step 5:** Commit: `feat(core): JSON backup/restore (v1–v4) and CSV exports`.

---

### Task 7: Supabase client, API layer and auth

**Files:**
- Create: `src/lib/supabase.ts` (copied), `src/api/errors.ts`, `src/api/finance.ts`, `src/api/FinanceContext.tsx`, `src/auth/AuthProvider.tsx`, `src/auth/RequireAuth.tsx`, `src/auth/LoginPage.tsx`, `src/strings.ts`, `src/components/Toast.tsx`, `src/components/CenteredMessage.tsx`, `src/components/Button.tsx`
- Test: `tests/financeContext.test.tsx`, `tests/requireAuth.test.tsx`

**Interfaces:**
- Consumes: `FinanceState`, `ChangeSet`, `OpResult`, `ValidationError`, `applyChanges`.
- Produces:
  ```ts
  loadState(): Promise<FinanceState>            // 5 selects; ordered like the core list functions
  applyChangesRemote(c: ChangeSet): Promise<void>   // supabase.rpc('apply_changes', { p_changes: c }); no call if empty
  replaceAllRemote(s: FinanceState): Promise<void>  // supabase.rpc('replace_all', { p_state: s })
  errorMessage(e: unknown): string              // Thai; Postgres P0001 → its message as-is; 42501 → t.auth.notAllowed; offline → t.states.offline
  <FinanceProvider api?={ loadState, applyChangesRemote, replaceAllRemote }>  // api injectable for tests
  useFinance(): { state: FinanceState | undefined; isLoading; error; run<T>(op: (s) => OpResult<T>, okMsg?: string | ((r: T) => string)): Promise<T | undefined>; replaceAll(s): Promise<boolean>; pending: boolean }
  useToast(): { show(msg: string, isError?: boolean): void }
  ```
  `run` first calls `loadState()` to get fresh state, then runs `op` on it. A `ValidationError` shows its message and returns `undefined`. It then calls `applyChangesRemote`. On success it sets the query cache to `applyChanges(fresh, changes)`, shows `okMsg`, and returns the result. On failure it shows `errorMessage(e)`, leaves the cache untouched and returns `undefined`. `replaceAll` follows the same rules. The query uses key `['finance']`, `refetchOnWindowFocus: true` and `staleTime: 10_000`, so one spouse sees the other's changes.

- [ ] **Step 1: Write the failing tests** in `tests/financeContext.test.tsx`, using an injected fake api:
  - `run uses freshly loaded state, not the cached one` (Review Focus #3). The cache holds state S1 and `loadState` now returns S2. Assert that `op` received S2.
  - `run with a failing applyChangesRemote keeps the cache and shows a Thai error` (Review Focus #2). Reject with `{ code: 'P0001', message: 'ลบเดือน 2026-01 ไม่ได้ …' }`. Assert that the toast shows that text and the state is unchanged.
  - `run with ValidationError does not call applyChangesRemote`.
  - In `tests/requireAuth.test.tsx`: `signed-in user not in allowed_emails sees the no-access screen with a sign-out button`. Mock `supabase` as dog_life's tests do.
- [ ] **Step 2:** Run `npx vitest run tests/financeContext.test.tsx tests/requireAuth.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement.** Copy dog_life `AuthProvider` and `RequireAuth` without the profile and display-name parts: this app has no `profiles` table, so the user is `{ id, email }`. The `LoginPage` has a Google button only. The dev-only auto-login from `.env.local` stays. `strings.ts` holds the auth/state/action strings (Thai) and `appName: 'สรุปสินทรัพย์ครอบครัว'`.
- [ ] **Step 4:** Run `npx vitest run`. Expected: all PASS.
- [ ] **Step 5:** Commit: `feat: Supabase API layer, Google sign-in and access gate`.

---

### Task 8: Database schema, RLS and RPCs

**Files:**
- Create: `supabase/config.toml` (copied from dog_life, `project_id = "family_financial_dashboard"`, ports 56321/56322/56323 and other ports +1000), `supabase/schema.sql`, `supabase/tests/db_test.sql`, `supabase/tests/run.sh`

**Interfaces:**
- Produces (SQL):
  - Tables as in design §5.3. `accounts.role` has a check constraint for the 5 roles and `create unique index accounts_role on accounts(role) where role is not null`. Add `check (role is null or is_active)`. `balances.period` and `allocations.period` reference `periods` with `on delete restrict`. `balances.account_id` references `accounts`.
  - `allowed_emails`, and `is_household_member()` copied from dog_life. RLS is on for every table, with a `<table>_member_all` policy for `authenticated`. `allowed_emails` gets a read-only policy, as in dog_life.
  - `apply_changes(p_changes jsonb) returns void`, `security invoker`. It first raises `42501` if `not is_household_member()`. Then, in this order:
    1. Upsert groups.
    2. Upsert periods.
    3. Set `role = null` for every upserted account id whose incoming role differs.
    4. Upsert accounts.
    5. Delete balances.
    6. Upsert balances.
    7. Delete allocations.
    8. Upsert allocations.
    9. Delete periods. If balances or allocations exist, raise `P0001` with the Thai message from core.py:571/573.
    10. Final check: if any active account is in an inactive group, raise `P0001` `'กลุ่มนี้ปิดใช้งานอยู่ — เปิดใช้งานกลุ่มก่อน'`.
  - `replace_all(p_state jsonb) returns void`, `security invoker`, membership check. It deletes balances, allocations, periods, accounts and groups, then inserts from `p_state`.
  - `backup_tokens`, and `sheet_export(p_token text) returns jsonb`, `security definer`, granted to `anon, authenticated`. The token check is copied from dog_life. It returns the tabs:
    - `'สรุปรายเดือน'`: เดือน, รวมสินทรัพย์ (บาท), เปลี่ยนแปลง (บาท), จำนวนบัญชีที่กรอก. Change is computed against the previous month that has data.
    - `'ยอดทั้งหมด'`: เดือน, กลุ่ม, บัญชี, ยอด (บาท), ที่มา (`กรอกเอง`/`ยกมา`/`จัดสรร`), หมายเหตุ.
    - `'บัญชี'`: กลุ่ม, บัญชี, บทบาท, สถานะ.
    - `'จัดสรรเงินเดือน'`: เดือน, ยอดบัญชีเงินเดือน, A-2 หลังจ่ายบัตร, A-3 หลังจ่ายบัตร, เงินที่ค้างไว้, โอน A-2, โอน A-3, โอน A-1, โอน LH, ยืนยันเมื่อ.
    Every tab is newest month first, and amounts are in baht as `numeric(…,2)`.
  - `revoke all on all functions in schema public from public, anon`, then grant `apply_changes`/`replace_all` to `authenticated` and `sheet_export` to `anon, authenticated`.
  - Seed `DEFAULT_GROUPS` with `on conflict do nothing`.
- `supabase/tests/run.sh`: `docker exec -i supabase_db_family_financial_dashboard psql -U postgres -v ON_ERROR_STOP=1 < supabase/tests/db_test.sql`.

- [ ] **Step 1: Write the failing test** `supabase/tests/db_test.sql`. Wrap it in `begin … rollback`. Insert a member email and a non-member, and simulate users with `set local role authenticated; set local request.jwt.claims = '{"email":"…"}'`. Each check is a `do $$ … $$` block that raises on failure:
  - A non-member's `select` from `balances` returns 0 rows, and calling `apply_changes` raises `42501`.
  - `anon` cannot select any table, and `sheet_export('wrong')` raises `42501`.
  - A member's `apply_changes` that upserts a period, an account and a balance succeeds, and the rows exist.
  - A role move in one call (A holds `A2`; the payload gives `A2` to B and null to A) succeeds.
  - Deleting a period that has a balance raises with the Thai message, and nothing from that call persists (atomicity: the same payload also upserted another balance, which must be absent).
  - An active account in an inactive group raises.
  - `replace_all` followed by a select returns exactly the given rows.
  - `sheet_export(valid_token)` returns jsonb with the 4 tab keys.
- [ ] **Step 2:** Run `npx supabase start`, then `npm run test:db` (before schema.sql exists). Expected: FAIL with `relation "public.allowed_emails" does not exist`.
- [ ] **Step 3: Implement** `supabase/schema.sql`. The upserts use `jsonb_populate_recordset(null::public.<table>, p_changes->'upsert_<x>')` with `on conflict … do update`.
- [ ] **Step 4:** Run `npx supabase db reset && docker exec -i supabase_db_family_financial_dashboard psql -U postgres -v ON_ERROR_STOP=1 < supabase/schema.sql && npm run test:db`. Expected: exit 0 with no `ERROR` lines.
- [ ] **Step 5:** Run `npx vitest run`. Expected: all PASS.
- [ ] **Step 6:** Commit: `feat(db): schema, RLS, apply_changes/replace_all and sheet export`.

---

### Task 9: Layout, navigation and the balances screen (mobile)

**Files:**
- Create: `src/components/Layout.tsx`, `src/components/MoneyInput.tsx`, `src/components/ConfirmDialog.tsx`, `src/components/useIsDesktop.ts`, `src/features/balances/BalancesPage.tsx`, `src/features/balances/MonthView.tsx`, `src/features/balances/AddMonthForm.tsx`, `src/features/balances/NoteDialog.tsx`, `src/features/more/MorePage.tsx`
- Modify: `src/App.tsx` (routes)
- Test: `tests/monthView.test.tsx`, `tests/renderWithFinance.tsx` (`renderWithFinance(ui, state, { route? })`, which wraps `MemoryRouter`, `FinanceProvider` with an in-memory fake api backed by `Mem`, and the toast and confirm providers, and returns `{ mem, api }` so tests can assert on calls)

**Interfaces:**
- Consumes: `useFinance`, `setBalance`, `setBalanceNote`, `addPeriod`, `carryForward`, `deletePeriod`, `compute`, `editWarnings`, `dependents`.
- Produces:
  - Routes: `/` → `/balances`; `/balances?m=YYYY-MM`; `/dashboard`; `/alloc/:period?`; `/more`; `/more/accounts`; `/more/backup`; `/login`. All except login are wrapped in `RequireAuth` and `Layout`.
  - `Layout` shows a bottom nav below `md` and a top nav at `md` and up, with the labels `ยอด`, `แดชบอร์ด`, `จัดสรร`, `เพิ่มเติม`.
  - `useIsDesktop(): boolean` uses `matchMedia('(min-width: 768px)')`.
  - `<MoneyInput value: number|null onCommit(text: string) />` uses `inputmode="decimal"`. It shows `formatTHB` when not focused and the raw value when focused. Enter commits; Esc reverts.
  - `MonthView` default month is `?m`, else `latest_period`, else `currentPeriod()`.

- [ ] **Step 1: Write the failing tests** in `tests/monthView.test.tsx`:
  - It shows the accounts grouped with the group label, the role badge (`A-2`), the source markers (`⇄`/`↻`), and `ยังไม่กรอก` for missing. The month total reads `รวม ธ.ค. 2569` followed by the formatted total.
  - `‹`/`›` change the month and the URL `?m`.
  - Typing `1,234.5` and pressing Enter saves 123450 as `manual`.
  - Review Focus #1: typing `1.234` shows `ยอดเงินมีทศนิยมได้ไม่เกิน 2 ตำแหน่ง`, keeps the text in the field, and makes no change.
  - Editing a month that has a carried later month opens a confirm whose text includes the `editWarnings` lines. Cancelling saves nothing.
  - Typing into a month not in `periods` creates it.
  - Clearing a value asks `ล้างยอดของช่องนี้ (กลับเป็น “ยังไม่บันทึก”)?` first.
  - Retyping the same number on an automatic (`carried`/`allocated`) cell saves it as `manual`, as in app.js:254–257.
  - The note button opens `NoteDialog`. On a cell with no balance it shows `กรอกยอดก่อน แล้วจึงใส่หมายเหตุได้`.
- [ ] **Step 2:** Run `npx vitest run tests/monthView.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement.** Row layout follows mockup A: name with a small role/change line on the left, the input on the right, and the change vs the previous month as `signedTHB`. Group headers use the colour tokens.
  - `AddMonthForm` is a `type="month"` input whose default is `nextMonth(last period)` or `currentPeriod()`. It has the checkbox `ยกยอดกลุ่มลงทุนจากเดือนก่อน` (carry group `C`), and after adding it navigates to `/alloc/<period>`, as app.js:323–329 does.
  - The month menu (⋯) holds `เติมช่องที่ว่างด้วยยอดล่าสุด` (carry-forward, with the app.js:305 confirm text) and `ลบเดือนนี้` (only when the month is empty).
  - `BalancesPage` renders `MonthView` when `!useIsDesktop()`, else `MonthTable` (Task 10; until then a placeholder).
  - `ConfirmDialog` is a promise-based modal: `confirm(text): Promise<boolean>`. Do not use `window.confirm`, because it is unreliable in an installed PWA.
- [ ] **Step 4:** Run `npx vitest run`. Expected: all PASS.
- [ ] **Step 5:** Commit: `feat(ui): layout, navigation and mobile monthly balances`.

---

### Task 10: Desktop month table

**Files:**
- Create: `src/features/balances/MonthTable.tsx`
- Test: `tests/monthTable.test.tsx`

**Interfaces:**
- Consumes: the same as Task 9, plus `MoneyInput`, `NoteDialog`, `ConfirmDialog` and the Task 9 edit-commit logic. Extract that logic from `MonthView` into `useBalanceEdit()` in `src/features/balances/useBalanceEdit.ts` so both views share it: `{ commit(accountId, period, text, current: Balance | undefined): Promise<boolean> }`.

- [ ] **Step 1: Write the failing tests:**
  - It renders one column per period with the group rows and per-group totals. The total and change rows match `compute`.
  - Enter and ↓ move focus to the same month's next account; ↑ moves up; Esc reverts.
  - Right-click (contextmenu) on a cell opens `NoteDialog`.
  - Group folding persists in `localStorage['ffd-collapsed']`.
  - The `แสดงบัญชีที่ปิดใช้งาน` toggle shows inactive accounts.
  - Each column footer has `จัดสรรเงินเดือน` (or `LH x ✓` + `เปิด`) linking to `/alloc/<period>`.
- [ ] **Step 2:** Run `npx vitest run tests/monthTable.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement** following `renderTable` and `setupTableEvents` (static/app.js:134–337), including the `(โอน x)` note under LH (app.js:128–132) and the cell classes for `missing`/`not_yet`/`closed`.
- [ ] **Step 4:** Run `npx vitest run`. Expected: all PASS.
- [ ] **Step 5:** Commit: `feat(ui): desktop monthly table`.

---

### Task 11: Allocation wizard

**Files:**
- Create: `src/features/allocation/AllocationPage.tsx`
- Test: `tests/allocation.page.test.tsx`

**Interfaces:**
- Consumes: `previewAllocation`, `confirmAllocation`, `deleteAllocation`, `useFinance`.
- Behaviour:
  - The route is `/alloc/:period`. Without a period, use the latest period with no allocation, else `nextMonth(latest)`.
  - The title is `จัดสรรเงินเดือน · ยอดเดือน <long month>`, and the subtitle is `ใช้เงินเดือนที่เข้าปลาย <prev month long>`.
  - The step indicator shows 3 bars. Inputs live in component state, so going back and forward keeps them.

- [ ] **Step 1: Write the failing tests.** Use the AllocBase fixture from Task 5 via `renderWithFinance`:
  - Step 1 has the 4 inputs with the labels from `ALLOC_INPUTS` and the role account names as help text. `ถัดไป` is disabled until `calc.complete`. `calc.problems` are listed.
  - Step 2 lists transfers in the order A-2, A-3, A-1, LH with amounts `31,000.00`, `20,000.00`, `27,000.00` and `57,000.00`, and the total `135,000.00`. A negative transfer shows `⚠`, the negatives notice, and needs an extra confirm.
  - Step 3 rows are grouped by group and show the source text from app.js `rowSource`. `ใช้ค่าที่ระบบคำนวณทุกช่อง` resets the inputs. Rows whose saved value would change get `data-changed`.
  - Saving calls `confirmAllocation` with the edited balances, then navigates to `/balances?m=<period>` with the toast `บันทึกยอด <month> แล้ว`.
  - Review Focus #5: a double click on `โอนเสร็จแล้ว — บันทึกยอด` produces exactly one `applyChangesRemote` call.
  - An already-confirmed allocation pre-fills the inputs and shows `ลบการจัดสรร` with the app.js:494 confirm text.
- [ ] **Step 2:** Run `npx vitest run tests/allocation.page.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement.** Recompute `previewAllocation` locally on every input change; no debounce or network call is needed. Use large type for the step 2 amounts, as in the mockup.
- [ ] **Step 4:** Run `npx vitest run`. Expected: all PASS.
- [ ] **Step 5:** Commit: `feat(ui): step-by-step salary allocation`.

---

### Task 12: Dashboard

**Files:**
- Create: `src/features/dashboard/dashboardModel.ts`, `src/features/dashboard/DashboardPage.tsx`, `src/features/dashboard/TrendChart.tsx`
- Test: `tests/dashboardModel.test.ts`, `tests/dashboard.test.tsx`

**Interfaces:**
- Produces: `dashboardModel(s: FinanceState, period: string | null): { periods: string[]; selected: string | null; notices: string[]; total; prev; change; lh: { satang: number | null; status: 'below' | 'within' | 'above' | null }; allocation: StoredCalc | null; groups: { code; label; satang; delta; pct }[]; accounts: { … per account row … }[]; trend: { period; total_satang }[] }`

- [ ] **Step 1: Write the failing tests:**
  - The model notices use the exact texts from app.js:533–537.
  - LH status is `below` at 19,999,999, `within` at 20,000,000 and 30,000,000, and `above` at 30,000,001.
  - The group pct is rounded to 1 decimal.
  - With no data, the page shows `ยังไม่มียอดที่บันทึก — กรอกยอดในแท็บ ยอด ก่อน`.
  - The page renders the cards in the order notices, total, LH, allocation, groups, trend, accounts.
- [ ] **Step 2:** Run `npx vitest run tests/dashboardModel.test.ts tests/dashboard.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement** following `renderDashboard` and `allocKpi` (app.js:519–609). Cards are stacked on mobile; use a 2-column grid at `md`. `TrendChart` uses a recharts `LineChart` with compact th-TH y-axis ticks and the selected month's dot highlighted. The allocation card button links to `/alloc/<period>`.
- [ ] **Step 4:** Run `npx vitest run`. Expected: all PASS.
- [ ] **Step 5:** Commit: `feat(ui): dashboard`.

---

### Task 13: Account management

**Files:**
- Create: `src/features/more/AccountsPage.tsx`
- Modify: `src/features/more/MorePage.tsx` (links: `จัดการบัญชี`, `สำรอง / ส่งออก`, `ออกจากระบบ`)
- Test: `tests/accountsPage.test.tsx`

- [ ] **Step 1: Write the failing tests:**
  - The role summary lists the 5 roles with their rule text from app.js:649–652, and shows `ยังไม่ได้กำหนดบัญชี` when a role is unset.
  - Add group and add account work. Rename on blur calls `updateAccount`.
  - Changing the role select moves the role. Deactivating an account that holds a role shows the core error.
  - ↑/↓ reorder, and the first ↑ is disabled.
  - The group deactivate button shows the core error while the group still has active accounts.
- [ ] **Step 2:** Run `npx vitest run tests/accountsPage.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement** following `renderAccounts` and `setupAccountEvents` (app.js:641–770), as stacked cards on mobile. Keep the hint text from `static/index.html` (the `การเปลี่ยนชื่อ…` paragraph) without the backup sentence.
- [ ] **Step 4:** Run `npx vitest run`. Expected: all PASS.
- [ ] **Step 5:** Commit: `feat(ui): account and group management`.

---

### Task 14: Backup and export page

**Files:**
- Create: `src/features/more/BackupPage.tsx`, `src/lib/download.ts` (`downloadText(filename, text, mime)`)
- Test: `tests/backupPage.test.tsx`

- [ ] **Step 1: Write the failing tests:**
  - The three buttons download, in this order: `monthly-summary-YYYY-MM-DD.csv`, `balances-YYYY-MM-DD.csv` and `finance-backup-YYYY-MM-DD.json`. Mock `downloadText`.
  - Choosing a restore file first shows a dialog: `ข้อมูลปัจจุบันจะถูกแทนที่ทั้งหมด`, with the buttons `ดาวน์โหลดข้อมูลปัจจุบันก่อน`, `กู้คืน` and `ยกเลิก`. `ดาวน์โหลดข้อมูลปัจจุบันก่อน` calls `downloadText` with a JSON backup and keeps the dialog open.
  - `กู้คืน` calls `replaceAllRemote` with `restoreJson(file)`, and the toast shows `กู้คืนแล้ว: N บัญชี · M เดือน · K ยอด`.
  - An invalid file shows the `restoreJson` error and does not call `replaceAllRemote`.
- [ ] **Step 2:** Run `npx vitest run tests/backupPage.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement.** Also add one line linking to the Google Sheet setup in `docs/backup.md`; it is static text and does not need a URL.
- [ ] **Step 4:** Run `npx vitest run`. Expected: all PASS.
- [ ] **Step 5:** Commit: `feat(ui): export, backup download and restore`.

---

### Task 15: Daily Google Sheet backup

**Files:**
- Create: `scripts/google-sheet-backup.gs`, `docs/backup.md`

- [ ] **Step 1:** Copy dog_life's `scripts/google-sheet-backup.gs` with these changes:
  - `TABS = ['สรุปรายเดือน', 'ยอดทั้งหมด', 'จัดสรรเงินเดือน', 'บัญชี']`, `DATE_HEADERS = []`, menu `💰 Backup`.
  - Throw when `Object.keys(data).length === 0`.
  - Keep throwing on any non-200 response, so the trigger's failure email fires.
- [ ] **Step 2:** Write `docs/backup.md` in Thai, based on dog_life's: JSON file (restore source); Google Sheet (token SQL, Script Properties, `setupDailyBackup`). Add these sections:
  - Set the trigger's failure notification to "แจ้งฉันทันที" (Apps Script → ทริกเกอร์ → แก้ไข → การแจ้งเตือนความล้มเหลว).
  - The sheet also keeps the Supabase project awake. If a failure email arrives, open the Supabase dashboard and press Restore/Unpause.
  - How to rotate the token.
  - The Sheet holds a full copy of the family balances, so share it carefully.
- [ ] **Step 3: Verify against local Supabase:** `curl -s -X POST http://127.0.0.1:56321/rest/v1/rpc/sheet_export -H "apikey: $ANON" -H "Authorization: Bearer $ANON" -H 'Content-Type: application/json' -d "{\"p_token\":\"$TOKEN\"}" | jq 'keys'`. Expected: `["จัดสรรเงินเดือน","บัญชี","ยอดทั้งหมด","สรุปรายเดือน"]`. With a wrong token: HTTP 403 (`42501`).
- [ ] **Step 4:** Commit: `feat: daily Google Sheet backup and keep-alive`.

---

### Task 16: Migration tooling, README and removing the Python app

**Files:**
- Create: `scripts/compare-backups.ts` (run with `npx tsx`; add `tsx` to devDependencies)
- Modify: `README.md` (rewrite), `.gitignore`
- Delete (last step only): `server.py`, `finance/`, `static/`, `tests/test_core.py`
- Test: `tests/compareBackups.test.ts`

**Interfaces:**
- Produces: `compareBackups(oldJson: unknown, newJson: unknown): { ok: boolean; diffs: string[]; totals: { period; old; new }[] }`, exported from `scripts/compare-backups.ts`. The CLI is `npx tsx scripts/compare-backups.ts old.json new.json`. It prints a totals table, then `ตรงกันทั้งหมด` or the diffs, and exits 1 on a mismatch. Both files go through `restoreJson`, so v3 and v4 compare. It compares accounts (id, name, group, role, active, sort), balances (account, period, amount, source, note), allocations (period, `calc.transfers`, `calc.inputs_satang`) and `compute().summary` totals and changes.

- [ ] **Step 1: Write the failing tests:**
  - `identical data in v3 and v4 form is ok`.
  - `a changed amount is reported as 'ยอด <account> <period>: 100.00 → 90.00'`.
- [ ] **Step 2:** Run `npx vitest run tests/compareBackups.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** `compareBackups`.
- [ ] **Step 4:** Run `npx vitest run`. Expected: all PASS.
- [ ] **Step 5:** Rewrite `README.md` in Thai, using dog_life's structure:
  - Overview with the 4 menus.
  - First-time setup:
    1. A new Supabase project in the Singapore region (separate from dog_life).
    2. Run `schema.sql`, then insert the 2 emails into `allowed_emails`.
    3. Google OAuth (Google Cloud consent screen with both emails as test users; redirect URI `https://<ref>.supabase.co/auth/v1/callback`). Disable email sign-up.
    4. Vercel (env `VITE_SUPABASE_URL`/`VITE_SUPABASE_ANON_KEY`), then Supabase URL Configuration (Site URL and Redirect URLs).
    5. Add to home screen.
    6. Backups (link to `docs/backup.md`).
  - **ย้ายข้อมูลจากแอปเดิม** (moving data from the old app):
    1. Run `python3 server.py` one last time and download `/api/export/backup.json`.
    2. Keep that file and `data/finance.sqlite` outside the repo, for example on Google Drive.
    3. In the new app go to เพิ่มเติม → สำรอง/ส่งออก → กู้คืน (restore).
    4. Download a new backup and run `npx tsx scripts/compare-backups.ts old.json new.json`. Expected: `ตรงกันทั้งหมด`.
  - The pause warning and how to unpause.
  - Local dev (`npx supabase start` on port 56321, `npm run dev`, `npm test`, `npm run test:db`).
  - `supabase/updates/` convention.
- [ ] **Step 6:** Commit: `feat: migration compare script and README for the cloud app`.
- [ ] **Step 7: Owner gate.** Stop and ask the owner to do the README migration steps against the real Supabase project and confirm that `compare-backups` printed `ตรงกันทั้งหมด`. Do not continue until they confirm.
- [ ] **Step 8:** After confirmation:
  - Delete `server.py`, `finance/`, `static/` and `tests/test_core.py`.
  - Remove the Python lines from `.gitignore`, but keep `data/` ignored so the archived files are never committed.
  - Update the references to `finance/core.py` in `spec_v0.3.md`, if any, to mention that the code now lives in `src/core/`.
  - Run `npm test && npm run build`. Expected: PASS.
  - Commit: `chore: remove the local Python app (data migrated to Supabase)`.
