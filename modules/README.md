# Modules — development contract

Feature modules are developed as standalone files here, then INLINED into
`pos-base.html` (appended at the end of the main `<script>`, before the boot
section) during integration. This keeps parallel development safe: nobody edits
`pos-base.html` directly except the integrator.

## Rules for every module

1. **One file per workstream:** `modules/<name>.js` (plain JS, no imports, no
   framework). It shares the global scope of `pos-base.html` once inlined.
2. **Prefix ALL new globals** with your module prefix (e.g. `wh_` warehouse,
   `chq_` cheques, `usr_` users, `ctr_` counter, `ux_` help/backup). Never
   declare an unprefixed global function/variable — collisions break the app.
3. **Use the existing globals** (all available once inlined):
   `DB`, `saveDB()`, `render()`, `toast(msg, kind)`, `go(view, param)`,
   `showView(view, param)`, `esc()`, `fmt()`, `fmtNum()`, `fmtDate()`,
   `fmtDateTime()`, `todayStr()`, `uid(prefix)`, `log(action, ref)`,
   `isAdmin()`, `session`, `prodById()`, `custById()`, `supById()`,
   `custBalance()`, `supBalance()`, `saleProfit()`, `cashInHand()`,
   `doPrint(title, body, wide)`, `receiptHeader(sub)`, `APP_VER`.
4. **New views:** render functions return HTML strings like the existing
   `vSales()` / `vReports()`. Register the view in your INTEGRATION spec
   (the integrator wires `showView` + sidebar NAV). Reuse the existing CSS
   classes (`.card`, `.tbl`, `.btn`, `.btn-green`, `.btn-blue`, `.btn-amber`,
   `.btn-red`, `.btn-ghost`, `.grid2`, `.row`, `.mb`, `.mt`, `.empty`,
   `.small`). Theme: green `#15803D` / deep `#0E5C3F`, wheat gold `#D97706`,
   base `#EDF2ED`, sidebar LEFT.
5. **New DB collections:** list them in your INTEGRATION spec with exact
   field shapes. The integrator adds them to `seedDB()`, `migrateDB()`,
   `mergeLoadDB`, `mergeSheetDB` and the sheet-sync tab list (if they sync).
   Every record gets `id` (via `uid()`) and `ts` (Date.now()); bump `ts` on
   every edit so sync merges correctly. Deletes MUST go through
   `recordDelete(id)` (tombstones) — never splice without it.
6. **Surgical edits to existing functions** (e.g. FEFO inside `consumeFIFO`,
   credit-limit check inside `saveSale`): do NOT edit `pos-base.html`
   yourself. Put the EXACT old text + new text in your INTEGRATION spec.
   The integrator applies them in order.
7. **Tests:** write `modules/<name>.test.js` in the style of
   `test-frontend.js` (jsdom, `test("name", fn)`). The integrator merges
   them into `test-frontend.js`.
8. **No shop data, no real names/phones, no credentials, no hardcoded URLs.**
   Demo data (if any) uses obviously fake names ("Demo Customer").
9. **UI/UX must be excellent** — Akbar's rule. Clean, modern, professional,
   consistent with the existing design. Every new screen: search where a
   list exists, keyboard-friendly, touch-friendly on mobile.

## Per-module deliverables

- `modules/<name>.js` — the feature code
- `modules/<name>.INTEGRATION.md` — DB collections, NAV entries, surgical
  edits (exact old/new text), CSS additions, settings fields, shortcuts
- `modules/<name>.test.js` — tests for the feature

## License hook

`modules/license.js` is the ONE place the license check lives (see that file).
Phase 4 (done 20 Nov 2026) replaced the stub with real activation against
the free Apps Script endpoint (`license-server/Code.gs`): no trial, states
setup/active/expired/revoked, billing lock on expiry, 7-day offline grace.
No other module may implement its own license logic.
