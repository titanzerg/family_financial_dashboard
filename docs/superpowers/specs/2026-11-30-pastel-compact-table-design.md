# Pastel light theme and a narrower monthly table: short design

Date: 2026-11-30. The owner approved this in chat.

**Intent:** The owner says the app looks too dark on his phone, which follows the system dark mode. He wants a light pastel look that is easier on the eyes. He also wants the monthly table narrow enough to be practical on a phone screen.

**Decisions (owner-approved):**
1. **Light pastel theme always.**
   - Remove the `prefers-color-scheme: dark` overrides in `src/legacy/style.css`.
   - Change the `:root` palette to pastel: cream background, white surfaces, soft group colours A–D (light blue, mint, butter yellow, lavender, plus soft E–G), and dark readable text that meets WCAG AA contrast on its backgrounds.
   - Set the manifest and `index.html` `theme-color` and `background_color` to match the new top bar.
2. **Remove role badges in two tables only:** the monthly table and the dashboard per-account table. They stay in the allocation dialog and the accounts tab.
3. **Short month headers in the monthly table,** e.g. `ธ.ค. 69` instead of `ธันวาคม 2569`.
4. **Monthly table amounts hide `.00`,** e.g. `36,600`. Amounts with real satang keep 2 decimals, e.g. `1,234.50`. The edit input, dashboard and allocation dialog keep the current format.

**Non-goals:** any change to layout or behaviour beyond these four items, and any data change.

**Approach (Claude's call):** small, targeted edits to `src/legacy/style.css`, `src/legacy/app.js` (render helpers only), `public/manifest.webmanifest` and `index.html`. There is only one sensible way to do this; a theme toggle was not asked for.

**Follow-up (owner-approved):** On narrow screens (max-width 720px), long text in the monthly table name column (group headers, account names, footer labels) is truncated with "…", and the full text is kept in `title`.
