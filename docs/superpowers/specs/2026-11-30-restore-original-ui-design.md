# Restore the original UI on the cloud app: short design

Date: 2026-11-30
Builds on: [2026-11-30-cloud-migration-design.md](2026-11-30-cloud-migration-design.md). The data layer, auth, Supabase schema, backups and migration from that design stay as they are.

## Intent

After the move to Vercel, the owner tried the new React UI on his phone and found it too different from the app he and his wife are used to. He wants the original screens back on both desktop and phone: the 4 tabs, the wide monthly table, and the allocation dialog, with the same look and the same behaviour as `static/index.html`, `static/app.js` and `static/style.css`. The only things that change from the old app:

- the data lives in Supabase
- a Google sign-in comes before the app
- it runs from the Vercel URL

## Approaches

| | Approach | Trade-off |
|---|---|---|
| **A (chosen)** | Serve the original HTML/CSS/JS. Replace only `api()` with an in-browser adapter that calls the tested TypeScript core (`src/core`) and the Supabase layer (`src/api/finance.ts`). | Identical look and behaviour, and the least work. The UI has no automated tests, as before; the logic it calls is fully tested. The React screens are dropped. |
| B | Rewrite the original screens in React with the original CSS. | Gives UI tests, but several times the work, and small differences would need chasing. |
| (dropped) | Restyle the existing React screens to look old. | Only "similar", not the same. |

The owner chose A.

## Decisions

- **Same UI on desktop and phone.** On a phone the table scrolls sideways, as the old app did on a small screen. The owner accepted this.
- **Adapter.** `api(method, url, body)` keeps its signature. A new module maps every endpoint the old app calls to the core:
  - **Reads.** `GET /api/state` builds the same shape as `core.get_state` from the loaded state: groups, accounts, periods, balances (with `is_carried`), roles, role_order, alloc_inputs, lh_reserve_range_satang, summary, account_meta and latest_period. `POST /api/allocations/:p/preview` is computed locally. Neither writes anything.
  - **Writes.** Every other endpoint runs the matching core operation on freshly loaded state and sends its change set with `apply_changes`. This follows the rules already in `FinanceContext`: calls run in a queue (FIFO), one action is one transaction, and errors come back as the old Thai `{error}` messages so `run()`/`toast()` show them unchanged.
- **Data tab** (Claude's calls, because the old cards depended on files stored on the server):
  - The 3 export links download the CSV/JSON in the browser, with the same file names.
  - The "สำรองฐานข้อมูล" card becomes "ดาวน์โหลดไฟล์สำรอง (JSON)", plus one line pointing to the daily Google Sheet. The server backup file list is removed.
  - Restore keeps its confirm text. "ระบบจะสำรองไว้ให้ก่อน" now means the browser downloads the current data as JSON before replacing it. If that download fails, nothing is restored.
  - The restore card's line becomes "ข้อมูลปัจจุบันจะถูกแทนที่ทั้งหมด — ระบบจะดาวน์โหลดข้อมูลปัจจุบันเก็บไว้ให้ก่อนเสมอ" (was "…ระบบจะสำรองฐานข้อมูลปัจจุบันให้ก่อนเสมอ"), because there is no server-side database backup.
  - Downloads read the data through the adapter's queue, so they include writes that are still pending.
- **Accounts tab:**
  - The hint drops "(ระบบสำรองฐานข้อมูลอัตโนมัติก่อนย้ายกลุ่ม/ปิดใช้งาน)", because the cloud app makes no automatic server backups. The rest of the hint is unchanged.
  - The "ประวัติการแก้ไข" card is removed, because there is no audit log (decided in the first design).
- **Sign-in.**
  - A small page in the old style: app title and a "เข้าสู่ระบบด้วย Google" button.
  - Someone not on the allowlist gets the existing Thai "no access" message and a sign-out button.
  - A small "ออกจากระบบ" link in the top bar.
  - The dev-only email auto-login stays.
- **Kept:** `src/core/*`, `src/api/finance.ts`, `src/lib/supabase.ts`, the schema, scripts, docs and all core/DB tests.
- **Removed from the build:** the React screens (`src/App.tsx`, `src/features`, `src/components`, `src/auth`, `FinanceContext`) and their UI tests. They stay in git history.
- `static/` becomes the app's front-end source, served by Vite. The Python server still gets deleted later (cloud design, Step 8).

## Anti-goals

- Any visible difference from the old screens beyond the sign-in, sign-out and data-tab changes listed above.
- Business logic duplicated in the adapter. Every calculation goes through `src/core`.

## Left to the builder

- File layout under Vite. Converting `app.js` to an ES module is acceptable if it is needed.
- How to unit-test the adapter. It must have tests: endpoint → core call → change set, the error shape, and queueing.
