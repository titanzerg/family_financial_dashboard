# Pastel Theme and Compact Table Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Always show a light pastel theme, and make the monthly table narrower: no role badges, short month headers, and no `.00` on whole-baht amounts.

**Architecture:** Targeted edits to the restored original UI (`src/legacy/*`), plus the manifest and the `index.html` theme colour. No logic or data changes.

**Tech Stack:** The original vanilla JS/CSS served by Vite, with Vitest + jsdom.

**Spec:** [docs/superpowers/specs/2026-11-30-pastel-compact-table-design.md](../specs/2026-11-30-pastel-compact-table-design.md)

## Global Constraints

- Only the 4 approved changes. Everything else in `src/legacy/app.js` and `style.css` stays byte-identical. `static/` is not touched.
- Text contrast is at least 4.5:1 on its background (WCAG AA) for body text, muted text and group-coloured labels.
- Amounts stay exact: hide decimals only when `satang % 100 === 0`.

## Review Focus

1. **A cell with satang, such as 123450**, shows `1,234.50`, not `1,235`. Test in Task 1.
2. **Negative whole amounts** show `-500`, and negative amounts with satang keep their decimals. Test in Task 1.
3. **Focusing a cell** still shows the raw editable value with 2 decimals (`dataset.raw`, unchanged), so editing round-trips exactly. Test in Task 1.
4. **A phone in dark mode** still gets the light theme, because no dark-mode media query remains. Check in Task 1.
5. **Group-colour text** (group header rows and labels) stays readable on the pastel background. Contrast check in Task 1.

---

### Task 1: Pastel theme and compact monthly table

**Files:**
- Modify:
  - `src/legacy/style.css`: the `:root` palette; remove both `prefers-color-scheme: dark` blocks
  - `src/legacy/app.js`: table cell and total formatting, table month header, and the badge in the monthly table (around line 168) and the dashboard account table (around line 582)
  - `public/manifest.webmanifest`
  - `index.html` (`theme-color`)
- Test: `tests/legacyTable.test.ts` (new). Load `src/legacy/app.js` with a fake `api` serving a small state, as `tests/shell.test.ts` does.

**Interfaces:**
- Add to `app.js`: `const fmtTable = (s) => s == null ? "" : (s % 100 === 0 ? NF0.format(s / 100) : NF.format(s / 100));` where `NF0 = new Intl.NumberFormat("th-TH", { maximumFractionDigits: 0 })`.
  - Use it only for monthly-table cell display values and the table's group total, total and change rows. Keep `signed()` semantics, but whole numbers drop `.00`. Add `signedTable` if needed.
  - Add `monthShort(p)`, which returns e.g. `ธ.ค. 69`, built from `toLocaleDateString("th-TH", { month: "short" })` plus the 2-digit Buddhist-era year. Use it only for the monthly table's column headers.

- [ ] **Step 1: Write the failing tests** in `tests/legacyTable.test.ts`. The state has accounts with balances 3660000 (whole), 123450, -50000 and -12345, a role on one account, and periods 2026-11 and 2026-12. Tests:
  - `table cells show 36,600 / 1,234.50 / -500 / -123.45`
  - `focusing a cell shows the raw value 36600.00 for editing`
  - `table headers are short months like ธ.ค. 69`
  - `no .badge inside the monthly table or the dashboard account table; the allocation dialog still shows the role badge`
  - `style.css contains no prefers-color-scheme: dark`
- [ ] **Step 2:** Run `npx vitest run tests/legacyTable.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - Write the pastel `:root` palette.
  - Check contrast for `--text`, `--muted` and each `--gX` against `--surface` and `--bg`. Record the ratios in the report; each must be at least 4.5.
  - Set `theme-color` and manifest `theme_color` to the top-bar colour and `background_color` to `--bg`.
- [ ] **Step 4:** Run `npm test`, `npx tsc -b`, `npm run build`. Expected: all PASS.
- [ ] **Step 5:** Visual check at 390 px and 1280 px.
  - Use local Supabase with dev auto-login, as in the README, and Playwright-core with the already-cached Chromium if available.
  - Save screenshots under the gitignored `.superpowers/` folder.
  - Report the monthly table width at 390 px before and after, with 3 periods.
- [ ] **Step 6: Commit:** `feat(ui): pastel light theme; compact monthly table`.
