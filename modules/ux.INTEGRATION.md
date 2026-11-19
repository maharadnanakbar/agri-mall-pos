# WS5 — UX, Help & Backup — INTEGRATION SPEC

Module file: `modules/ux.js` (all globals `ux_` prefixed; no unprefixed globals).
Tests: `modules/ux.test.js` (77/77 passing against `pos-base.html` + eval'd `ux.js`).

Inline `ux.js` at the end of the main `<script>` in `pos-base.html`, before the
boot section (same as other modules). Then apply the edits below **in order**.
Every edit shows exact old text (copied from `pos-base.html` / `build.py` /
`src-tauri/src/main.rs`, 18 Nov 2026) and new text.

## 0. DB collections — NONE new

All features read/write existing collections + `settings`. No changes needed
to `seedDB` collections, `mergeLoadDB`, `mergeSheetDB`, or the sheet-sync tab
list. Demo records use existing collections with `demo:true`.

## 1. Settings fields

| Field | Type | Default | Notes |
|---|---|---|---|
| `settings.theme` | `{preset, primary, accent}` | `{preset:"default", primary:"#0e5c3f", accent:"#a86a12"}` | `preset`: `default` \| `deep` \| `blue` \| `maroon` \| `custom`. Syncs with the rest of `settings` (whole-settings merge). |
| `settings.driveFolderPath` | string | `""` | Absolute path of the shop's Google Drive for Desktop folder. |
| `settings.lastDriveAt` | ms timestamp \| null | `null` | **Reused legacy field** — already in `seedDB`, previously unused. Last successful Drive backup. |
| `settings.driveDaily` | bool | `false` | **Reused legacy field** — already in `seedDB`, previously unused. When on, every MANUAL backup also writes a Drive copy (see E12/E14). |

**Legacy `drive*` fields — do NOT touch:** `driveClientId`, `driveLinked`,
`driveEmail` exist in `seedDB` (line 352) and the embedded DB but are used
**nowhere** in code (verified by grep 18 Nov — only the two definitions).
They are dead fields from the removed Google OAuth approach. This module does
NOT build any Google API/OAuth flow (per Akbar's no-Client-ID rule) and does
not revive them. `billLang` is WS4's — not duplicated here.

## 2. NAV entries

Apply E1 (Registers after Reports, Guide last) + E2 (titles) + E3 (view map).

**Staff visibility:** `buildNav()` / `showView()` restrict only
`settings`/`reports`/`logs` for Staff — Guide and Registers stay visible to
Staff (read/print only; no data edits). Demo load/wipe and theme change are
Admin-gated inside `ux.js` itself. Settings page (Drive section, demo buttons)
is Admin-only by the existing `showView` restriction.

## 3. Surgical edits — `pos-base.html`

### E1 — NAV entries (Guide + Registers)

Old (lines ~830–833; note the file uses literal `\u` escapes):

```
  {id:"reports",   label:"Reports",   ic:"\uD83D\uDCCA"},
  {id:"logs",      label:"Logs",      ic:"\uD83D\uDCCB"},
  {id:"settings",  label:"Settings",  ic:"\u2699\ufe0f"}
];
```

New:

```
  {id:"reports",   label:"Reports",   ic:"\uD83D\uDCCA"},
  {id:"registers", label:"Registers", ic:"\uD83D\uDCD6"},
  {id:"logs",      label:"Logs",      ic:"\uD83D\uDCCB"},
  {id:"settings",  label:"Settings",  ic:"\u2699\ufe0f"},
  {id:"guide",     label:"User Guide", ic:"\u2753"}
];
```

### E2 — `showView` titles

Old (line ~858):

```
  const titles = {dashboard:"Dashboard", newsale:"New Sale", parked:"Parked Sales", sales:"Sales", accounts:"Accounts (Khata)", inventory:"Inventory", purchases:"Purchases", suppliers:"Suppliers", payments:"Payments", reports:"Reports", logs:"Logs", settings:"Settings", holds:"Hold Customer Stock", templedger:"Temp Ledger"};
```

New (add `registers` + `guide` before the closing `};`):

```
  const titles = {dashboard:"Dashboard", newsale:"New Sale", parked:"Parked Sales", sales:"Sales", accounts:"Accounts (Khata)", inventory:"Inventory", purchases:"Purchases", suppliers:"Suppliers", payments:"Payments", reports:"Reports", logs:"Logs", settings:"Settings", holds:"Hold Customer Stock", templedger:"Temp Ledger", registers:"Inspection Registers", guide:"User Guide"};
```

### E3 — `render()` view map + `MAIN_VIEWS`

Old (lines ~874–877):

```
  const V = {dashboard:vDashboard, newsale:vNewSale, parked:vParked, sales:vSales, accounts:vAccounts,
             inventory:vInventory, purchases:vPurchases, suppliers:vSuppliers, payments:vPayments, reports:vReports,
             logs:vLogs, settings:vSettings, holds:vHolds, templedger:vTempLedger};
```

New:

```
  const V = {dashboard:vDashboard, newsale:vNewSale, parked:vParked, sales:vSales, accounts:vAccounts,
             inventory:vInventory, purchases:vPurchases, suppliers:vSuppliers, payments:vPayments, reports:vReports,
             logs:vLogs, settings:vSettings, holds:vHolds, templedger:vTempLedger,
             registers:ux_vRegisters, guide:ux_vGuide};
```

Old (line ~863):

```
const MAIN_VIEWS = ["dashboard","parked","payments","sales","holds","templedger","accounts","inventory","purchases","suppliers","reports","logs","settings"];
```

New (registers gets the quick-action bar; guide is a reading view, so no bar):

```
const MAIN_VIEWS = ["dashboard","parked","payments","sales","holds","templedger","accounts","inventory","purchases","suppliers","reports","registers","logs","settings"];
```

### E4 — `?` help button in every view header (ONE edit)

Design decision: the topbar **is** the shared view header (it shows the current
view's title via `showView`), so one button there appears in every main view
and always opens that view's article via `ux_helpArticleFor(currentView)`.
Ten duplicate per-view buttons would be ten edits for the same result. The
view→article mapping lives in `UX_HELP_MAP` (`ux.js`): dashboard→start,
newsale→sale, sales→sale, inventory→inventory, purchases→purchase,
suppliers→suppliers, accounts→account, payments→payments, reports→profit,
settings→backup, registers→registers, guide→start (+ holds/parked→sale,
templedger→payments, logs→start).

Old (topbar, line ~286):

```
      <h2 id="view-title">Sales</h2>
```

New:

```
      <h2 id="view-title">Sales</h2>
      <button class="nav-arrow" id="help-btn" onclick="ux_openHelp()" title="Is screen ki madad (Help)">?</button>
```

(No keyboard shortcut: F1–F12 are all already mapped in `build.py`
`FKEY_VIEWS`/F11 recovery/F12 sync — no free F-key. The `?` button is the
help entry point.)

### E5 — `seedDB` settings + embedded DB seed

Old (`seedDB`, line ~352):

```
      driveClientId:"", driveLinked:false, driveEmail:"", driveDaily:false, lastDriveAt:null,
```

New:

```
      driveClientId:"", driveLinked:false, driveEmail:"", driveDaily:false, lastDriveAt:null,
      theme:{preset:"default", primary:"#0e5c3f", accent:"#a86a12"}, driveFolderPath:"",
```

Also add the same two fields to the embedded-DB settings JSON (line ~309,
`<script id="embedded-db">`): after `"driveDaily":false,"lastDriveAt":null,`
insert `"theme":{"preset":"default","primary":"#0e5c3f","accent":"#a86a12"},"driveFolderPath":"",`.

### E6 — `migrateDB` settings defaults (old DBs / old backups)

Old (line ~451):

```
  if(s.dealerLicence===undefined) s.dealerLicence="";
```

New:

```
  if(s.dealerLicence===undefined) s.dealerLicence="";
  if(!s.theme) s.theme={preset:"default", primary:"#0e5c3f", accent:"#a86a12"};
  if(s.driveFolderPath===undefined) s.driveFolderPath="";
  if(s.driveDaily===undefined) s.driveDaily=false;
  if(s.lastDriveAt===undefined) s.lastDriveAt=null;
```

### E7 — Apply theme whenever settings are applied (ONE hook)

`applySettings()` is called at boot, after `saveSettings()`, and after
`openRestore()` — one hook there covers all three. (Do NOT add separate calls
in the boot listener or `saveSettings`.)

Old (end of `applySettings`):

```
  const d=document.getElementById("login-foot"); if(d) d.textContent=s.address+"  •  "+s.phones+"  •  Developed by Mahar Adnan Akbar";
}
```

New:

```
  const d=document.getElementById("login-foot"); if(d) d.textContent=s.address+"  •  "+s.phones+"  •  Developed by Mahar Adnan Akbar";
  if(typeof ux_applyTheme==="function"){ try{ ux_applyTheme(); }catch(e){} }
}
```

### E8 — `vSettings`: Drive section + Theme/Demo row

**E8a — Drive section** (inside the Backup card, after the Sheet section).
Old:

```
    <p class="small">Pehle <b>Save Settings</b> dabayein taake URL save ho jaye.</p>
```

New:

```
    <p class="small">Pehle <b>Save Settings</b> dabayein taake URL save ho jaye.</p>
    ${ux_driveSettingsHtml()}
```

**E8b — Theme + Demo row** (new row under the two settings cards).
Old (end of the `vSettings` template):

```
    ${isAdmin()?`<hr class="sep"><h3 style="color:var(--red)">Danger Zone</h3>
    <p class="small mb">Saara data (products, sales, khata, payments) hamesha ke liye delete ho jayega.</p>
    <button class="btn btn-red btn-block" onclick="wipeAll()">Sab Data Delete Karein</button>`:""}
  </div></div>`;
```

New:

```
    ${isAdmin()?`<hr class="sep"><h3 style="color:var(--red)">Danger Zone</h3>
    <p class="small mb">Saara data (products, sales, khata, payments) hamesha ke liye delete ho jayega.</p>
    <button class="btn btn-red btn-block" onclick="wipeAll()">Sab Data Delete Karein</button>`:""}
  </div></div><div class="row mt" style="align-items:start">${ux_themeSettingsHtml()}${ux_demoSettingsHtml()}</div>`;
```

### E9 — `saveSettings`: save the Drive fields

Old:

```
  DB.settings.sheetUrl=document.getElementById("s-sheeturl").value.trim();
  DB.settings.sheetSync=document.getElementById("s-sheetsync").checked;
```

New (guards keep `saveSettings` working even if E8a was skipped):

```
  DB.settings.sheetUrl=document.getElementById("s-sheeturl").value.trim();
  DB.settings.sheetSync=document.getElementById("s-sheetsync").checked;
  DB.settings.driveFolderPath=(document.getElementById("s-drivepath")||{value:""}).value.trim();
  DB.settings.driveDaily=!!(document.getElementById("s-drivedaily")||{checked:false}).checked;
```

(Theme saves immediately from `ux_setTheme` — no `saveSettings` change needed
for it.)

### E10 — `vAccounts`: area / type / ledger filters

Old (list line, line ~2538):

```
  const list=DB.customers.filter(c=>!accQ || (c.name+" "+(c.phone||"")+" "+(c.village||"")).toLowerCase().includes(accQ.toLowerCase()));
```

New:

```
  const list=ux_accFiltered(DB.customers.filter(c=>!accQ || (c.name+" "+(c.phone||"")+" "+(c.village||"")).toLowerCase().includes(accQ.toLowerCase())));
```

Old (toolbar line):

```
  <div class="card"><div class="toolbar"><button class="btn btn-green" onclick="openAccount()">+ Add Account</button><input class="grow" id="acc-search" placeholder="Search name / phone / village..." value="${esc(accQ)}" oninput="accSearch(this)" autocomplete="off"></div>
```

New (filter row under the toolbar):

```
  <div class="card"><div class="toolbar"><button class="btn btn-green" onclick="openAccount()">+ Add Account</button><input class="grow" id="acc-search" placeholder="Search name / phone / village..." value="${esc(accQ)}" oninput="accSearch(this)" autocomplete="off"></div>${ux_accFilterRow()}
```

### E11 — `vSuppliers`: area / balance filters

Suppliers have no `accType`/`ledgerType`, so their second filter is balance
status (Dena hai / Advance / Clear) — the meaningful "category" for suppliers.

Old (line ~2022):

```
  const cards=DB.suppliers.slice().sort((a,b)=>(a.name||"").localeCompare(b.name||"")).map(s=>{
```

New:

```
  const cards=ux_supFiltered(DB.suppliers).slice().sort((a,b)=>(a.name||"").localeCompare(b.name||"")).map(s=>{
```

Old (return, lines ~2038–2039):

```
  return '<div class="row"><div></div>'+(isAdmin()?'<button class="btn btn-green" onclick="openSupplier(\'\')">+ Add Supplier</button>':"")+'</div>'+
    (cards||'<p class="small">Koi supplier nahi. Add Supplier se naya banayein.</p>');
```

New:

```
  return '<div class="row"><div></div>'+(isAdmin()?'<button class="btn btn-green" onclick="openSupplier(\'\')">+ Add Supplier</button>':"")+'</div>'+
    ux_supFilterRow()+(cards||'<p class="small">Koi supplier nahi. Add Supplier se naya banayein.</p>');
```

### E12 — `backupNow`: Drive copy hook (web path only)

On desktop `backupNow` returns early via `tauriBackupNow` (build.py step 5e),
so this hook fires on web only; the desktop hook is E14. No double-fire.
`ux_maybeDriveBackup(auto)` itself skips auto (per-entry) backups — only a
manual backup triggers a Drive copy, so web never double-downloads per entry.

Old (in `backupNow`):

```
    if(!auto) toast("Backup downloaded: "+fname, "ok");
    checkBackupBanner();
```

New:

```
    if(!auto) toast("Backup downloaded: "+fname, "ok");
    checkBackupBanner();
    if(typeof ux_maybeDriveBackup==="function"){ try{ ux_maybeDriveBackup(auto); }catch(e){} }
```

### E13 — CSS additions (append to the `<style>` block, before `</style>`)

```css
/* ---- WS5: guide / theme / registers ---- */
.ux-steps{margin:6px 0 12px 22px; line-height:1.75}
.ux-steps li{margin-bottom:8px}
.ux-tip{background:var(--amber-l); border:1px solid #f0d9a8; border-radius:8px; padding:10px 14px; font-size:13px}
.ux-article{border:1px solid var(--line); border-radius:10px; padding:12px 14px; margin-bottom:10px; cursor:pointer}
.ux-article:hover{border-color:var(--green); background:var(--green-xl)}
.ux-swatch{display:inline-flex; align-items:center; gap:6px}
.ux-swatch.on{border-color:var(--green); color:var(--green); background:var(--green-xl)}
.ux-chip{display:inline-block; width:14px; height:14px; border-radius:4px; border:1px solid rgba(0,0,0,.12)}
.ux-regcard{cursor:pointer}
.ux-regcard:hover{box-shadow:0 0 0 2px var(--green), var(--shadow)}
#help-btn{font-weight:900}
```

**Theme variable notes (verified in `:root`, line ~9):** the base uses
`--green:#0e5c3f; --green-d:#0a4630; --green-l:#e7f2ec; --green-xl:#f2f8f5;`
`--amber:#a86a12; --amber-l:#fdf3e3` (plus `--blue/--red`, untouched by
themes). `ux_applyTheme()` sets exactly those six, plus `--green-dark` as an
alias for `--green-d` — `build.py`'s statusbar CSS uses `var(--green-dark)`,
which is otherwise undefined in `:root` (a base quirk the theme application
also fixes). The Default preset restores the base's exact values.

## 4. Surgical edits — `build.py` (desktop bridge)

### E14a — Status bar: Drive indicator

Old (`STATUSBAR_HTML`):

```
  <span id="st-backup">Backup: —</span>
```

New:

```
  <span id="st-backup">Backup: —</span>
  <span id="st-drive">Drive: —</span>
```

Old (`updateStatusBar`, st-backup block):

```
    var b = document.getElementById('st-backup');
    if(b && typeof DB!=='undefined' && DB.settings){
      var last = DB.settings.lastBackupAt, today = (typeof todayStr==='function')? todayStr(new Date()) : '';
      var done = last && todayStr(new Date(last))===today;
      b.innerHTML = 'Backup: '+(done?'<span class="ok">aaj ho gaya ✓</span>':'<span class="warn">aaj baqi hai</span>');
    }
```

New (append the Drive block after it):

```
    var b = document.getElementById('st-backup');
    if(b && typeof DB!=='undefined' && DB.settings){
      var last = DB.settings.lastBackupAt, today = (typeof todayStr==='function')? todayStr(new Date()) : '';
      var done = last && todayStr(new Date(last))===today;
      b.innerHTML = 'Backup: '+(done?'<span class="ok">aaj ho gaya ✓</span>':'<span class="warn">aaj baqi hai</span>');
    }
    var dr = document.getElementById('st-drive');
    if(dr && typeof DB!=='undefined' && DB.settings){
      var dl = DB.settings.lastDriveAt;
      var hasPath = !!(DB.settings.driveFolderPath||'').trim();
      dr.innerHTML = 'Drive: '+(dl?'<span class="ok">'+((typeof fmtDateTime==='function')?fmtDateTime(dl):'')+'</span>':(hasPath?'<span class="warn">backup baqi</span>':'<span>off</span>'));
    }
```

### E14b — `tauriBackupNow`: Drive copy hook (desktop path)

Old:

```
    try{
      DB.settings.lastBackupAt = Date.now(); saveDB(); log("Backup taken"+(auto?" (auto)":""), path);
      if(!auto) toast("Backup saved: "+path, "ok");
      checkBackupBanner(); updateStatusBar();
    }catch(e){ toast("Backup post-step failed: "+e.message, "err"); }
```

New:

```
    try{
      DB.settings.lastBackupAt = Date.now(); saveDB(); log("Backup taken"+(auto?" (auto)":""), path);
      if(!auto) toast("Backup saved: "+path, "ok");
      checkBackupBanner(); updateStatusBar();
      if(typeof ux_maybeDriveBackup==="function"){ try{ ux_maybeDriveBackup(auto); }catch(e){} }
    }catch(e){ toast("Backup post-step failed: "+e.message, "err"); }
```

## 5. Surgical edits — `src-tauri/src/main.rs` (new Tauri command)

**Why a new command:** the existing `save_backup` hard-codes
`Documents/Akbar Sons POS/backups/` (it takes only `filename`, no path), so
it cannot write into the shop's Drive folder. Add `save_backup_to_dir` right
after `save_backup` (same rotation logic, newest 30 `.json` in the given dir).
It uses `std::fs` directly like `save_backup`, so no new Tauri capability /
fs-scope entry is needed.

```rust
/// Write a backup JSON into an arbitrary directory (e.g. the shop's Google
/// Drive for Desktop folder), keeping only the newest 30 .json files there.
/// Returns the full path.
#[tauri::command]
fn save_backup_to_dir(app: AppHandle, dir: String, filename: String, content: String) -> Result<String, String> {
    let dir = PathBuf::from(dir);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = dir.join(safe_name(&filename));
    fs::write(&path, content).map_err(|e| e.to_string())?;
    let mut files: Vec<PathBuf> = fs::read_dir(&dir)
        .map_err(|e| e.to_string())?
        .filter_map(|e| e.ok())
        .map(|e| e.path())
        .filter(|p| p.extension().map(|x| x == "json").unwrap_or(false))
        .collect();
    files.sort();
    while files.len() > 30 {
        let old = files.remove(0);
        let _ = fs::remove_file(old);
    }
    let _ = app; // (dir is user-chosen; no app path lookup needed)
    Ok(path.to_string_lossy().to_string())
}
```

Register it in the `invoke_handler` (old → new):

Old:

```
        .invoke_handler(tauri::generate_handler![
            save_backup,
            save_text_file,
```

New:

```
        .invoke_handler(tauri::generate_handler![
            save_backup,
            save_backup_to_dir,
            save_text_file,
```

**Fallback if the command is missing** (older desktop build): `ux_driveBackup`
falls back to the existing `save_text_file` command (native Save dialog — the
user picks the Drive folder manually) and still stamps `lastDriveAt`.

## 6. Behaviour notes for the integrator / tester

- **Guide:** 11 articles (`UX_ARTICLES` in `ux.js`), searchable by title /
  keywords / step text. `ux_openHelp()` with no arg opens the current view's
  article. All article text is simple Roman Urdu + English.
- **Theme:** applies instantly via `documentElement.style` custom properties
  and persists in `settings.theme` (syncs with settings). Default preset =
  base's exact colours.
- **Drive backup:** requires Drive for Desktop installed on the shop PC and a
  saved folder path. Web/mobile: downloads the file and tells the user to save
  it in the Drive folder. Status shows in Settings (`ux_driveStatusText`) and
  the desktop status bar (`st-drive`, E14a). No Google API/OAuth anywhere.
- **Registers:** read-only views over existing data. Sale registers filter by
  item category (via `pid` → product, falling back to name match) and period
  (default: current month → today). Stock registers show current batches.
  Expired/Damaged lists batches with past expiry (qty > 0) or a damage/return
  note in the batch ref. Letterhead = `ux_letterhead()` (logo + shop name +
  address + phones + Dealer Licence Number from settings). Print via
  `doPrint(title, body, wide=true)` — A4.
- **Demo data:** `ux_loadDemoData()` creates 5 products / 3 customers /
  2 suppliers / 3 sales / 2 purchases / 2 payments, all `demo:true`, fake
  names/phones (`0300-0000xxx`). Refuses a second load (no duplicates).
  `ux_wipeDemoData()` removes all `demo:true` records with `recordDelete`
  tombstones (so the wipe syncs to other devices) after a `confirm()`.
  Demo purchases are `status:"ordered"` (so the receive flow can be demoed);
  demo sales are history records and do not consume FIFO stock. Demo invoice
  numbers use `DEMO-…` (never collide with real `INV-…` numbering).
- **Accounts filters:** `ux_accFiltered` (area + accType + ledgerType, counts
  per filter) and `ux_supFiltered` (area + balance status). WS2 owns ledger /
  report views — this module touches only the LIST filters.
- **Tauri invoke note:** `build.py`'s `invoke()` lives inside its bridge IIFE
  (not global), so `ux.js` calls `window.__TAURI__.core.invoke` /
  `window.__TAURI_INTERNALS__.invoke` directly via `ux_tauriInvoke()`.

## 7. Tests

`modules/ux.test.js` mirrors `test-frontend.js` (jsdom, `ok(name, cond)`).
It loads `pos-base.html`, evals `ux.js` (simulating inlining), logs in as
admin, seeds fake fixtures, and covers: guide search + view mapping (10),
theme apply/persist incl. reload simulation (7), registers incl. letterhead,
category + period filtering, expired/damaged (18), accounts/suppliers filters
(11), Drive backup web path (5), demo load/wipe/no-duplicates/tombstones (15)
— **77 assertions, 77 passing** (18 Nov 2026).

Run (jsdom is a project devDependency but `node_modules` was empty, so the
run used a scratch install — the project's `package.json` / lockfile were
not touched):

```
cd /tmp/ux-test && npm init -y >/dev/null && npm install jsdom@^30 --no-audit --no-fund
cd <saas-app> && NODE_PATH=/tmp/ux-test/node_modules node modules/ux.test.js
```

Once the project has `node_modules` installed, plain `node modules/ux.test.js`
works. To merge into `test-frontend.js`, the integrator can paste the fixture
+ assertion blocks after the existing admin-login step (the ux blocks only
need `window.ux_*` globals + the `ok` helper).
