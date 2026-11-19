# WS4 — Sales & Counter — INTEGRATION spec

Module file: `modules/counter.js` (inlined by the integrator at the end of the
main `<script>` in `pos-base.html`, before the boot section, like
`modules/license.js`). Tests: `modules/counter.test.js`.

## 0. Ordering — READ FIRST

**Apply WS1's (warehouse) sale-flow edits FIRST, then WS4's.**

WS1 edits the sale flow for FEFO (see `warehouse.INTEGRATION.md`: E8
`consumeFIFO()` body, E10 the stock-check `for` loop in `saveSale()`, E10b
the FIFO comment line, E11 the batch selector in `vNewSale()`). WS4 also
edits `saveSale()` (credit-limit check, §4.7) and the sale form (`vNewSale`
price input, §4.5). Verified 18 Nov against the actual WS1 spec — the two
workstreams touch **different anchors** and do not textually overlap:

- WS1 E8: body of `consumeFIFO()` (different function).
- WS1 E10: the stock-check loop at the top of `saveSale()` (`for(const it
  of draft.items){ ... if(p && it.qty>av)...`).
- WS1 E10b: the `// FIFO: sab se purani batch...` comment (after the WS4 anchor).
- WS1 E11: the batch `<select>` in the `vNewSale()` item rows.
- WS4 §4.7: the two lines `else if(draft.method==="credit"){ paid=0; }` /
  `let saleNo=nextInvoiceNo();` — between E10's loop and E10b's comment,
  touching neither.
- WS4 §4.5: the price `<input>` in the `vNewSale()` item rows — a different
  element from E11's batch selector.

If WS1's edit is applied first, WS4's anchors are unchanged. If WS4 were
applied first, WS1's anchors would also be unchanged — but to keep the
integration deterministic, **WS1 first, WS4 second**. After both, run
`node test-frontend.js` + `node modules/counter.test.js` (see §8).

No other workstream is known to edit `saveSale()`, `vNewSale()`,
`printSale()`, `receiptHeader()`, `khataEntries()`, `vAccounts()`,
`vAccountLedger()`, `supplierLedger()`, `vSales()`, `vPayments()`,
`vPurchases()`, `vTempLedger()` or `vDashboard()` — if another workstream
does, apply its edits first and re-check the anchors below (all anchors
were verified byte-for-byte against `pos-base.html` / `build.py` on
18 Nov 2026; line numbers are for that snapshot).

## 1. DB changes — NO new collections

All WS4 state lives as **fields on existing records** (so the existing
ts-newest-wins merge, tombstones and sheet sync carry it automatically —
no sync-protocol change, no new sheet tabs).

### 1.1 `settings` (seedDB + migrateDB defaults, §3)

| Field | Type | Default | Meaning |
|---|---|---|---|
| `billLang` | `'en' \| 'ur'` | `'en'` | Bill print language (§9) |
| `shopNameUrdu` | string | `""` | Shop name in Urdu script for the Urdu bill; falls back to `shopName` |

### 1.2 Sale / Payment / Purchase / TempLedger records (all four)

| Field | Type | Default | Meaning |
|---|---|---|---|
| `marked` | bool | `false` | Entry flagged (§1) |
| `markedReason` | string | `""` | Why it was marked |
| `markedAt` | ms | `0` | When marked |
| `markedBy` | string | `""` | "Name (role)" who marked it |
| `checked` | bool | `false` | Verified in Rechecking (§2) |
| `checkedBy` | string | `""` | Who verified |
| `checkedAt` | ms | `0` | When verified |
| `note` | string | `""` | Ledger note (§5) |
| `noteAt` | ms | `0` | When the note was written |
| `noteBy` | string | `""` | Who wrote the note |

No `migrateDB()` defaults needed — all are falsy-safe (`!!rec.marked` etc.).
Every setter in `counter.js` bumps `rec.ts` (`ctr_touch`) so sync merges
correctly.

### 1.3 Customer records

| Field | Type | Default | Meaning |
|---|---|---|---|
| `lastLedgerDate` | `YYYY-MM-DD` | `""` | Khata statement last printed/shared (§6) |
| `lastTallyDate` | `YYYY-MM-DD` | `""` | Account last tally-confirmed (§6) |
| `lastTallyBy` | string | `""` | Who confirmed the tally |
| `category` | string | `""` | Free-text account category (bulk-editable, §8) |
| `promiseAckAt` | ms | `0` | Promise follow-up done at (§3) |
| `promiseAckFor` | `YYYY-MM-DD` | `""` | The promiseDate this ack belongs to — a NEW promiseDate re-opens follow-up |
| `promiseAckBy` | string | `""` | Who did the follow-up |

`migrateDB()` defaults: §3.2. Uses existing `promiseDate`, `creditLimit`
(0 = no limit), `village`, `accType`, `ledgerType`.

### 1.4 Supplier records

| Field | Type | Default | Meaning |
|---|---|---|---|
| `lastLedgerDate` | `YYYY-MM-DD` | `""` | Supplier khata last printed |
| `lastTallyDate` | `YYYY-MM-DD` | `""` | Supplier account last tally-confirmed |
| `lastTallyBy` | string | `""` | Who confirmed the tally |

`migrateDB()` defaults: §3.2.

### 1.5 Product batches (nested in `product.batches[]`)

| Field | Type | Default | Meaning |
|---|---|---|---|
| `expAckAt` | ms | `0` | Expiry acknowledged in Rechecking (§2) |
| `expAckBy` | string | `""` | Who acknowledged |

Set by `ctr_ackExpiry()` / `ctr_verifyAll()`; the parent product's `ts` is
bumped so the ack syncs. No migrate defaults needed (falsy-safe).

## 2. Views & NAV (pos-base.html)

Two new views, rendered by module functions. Wire them exactly like the
existing views.

### 2.1 NAV — after the Accounts entry

OLD:
```
  {id:"accounts",  label:"Accounts",  ic:"\uD83D\uDC65"},
```
NEW:
```
  {id:"accounts",  label:"Accounts",  ic:"\uD83D\uDC65"},
  {id:"recheck",   label:"Rechecking", ic:"\u2713"},
  {id:"promises",  label:"Promises",  ic:"\u23F0"},
```
(Note: build.py injects Recovery after Accounts too — the Recovery splice
lands between Accounts and Rechecking. That is fine.)

### 2.2 Titles — in `showView()`

OLD:
```
  const titles = {dashboard:"Dashboard", newsale:"New Sale", parked:"Parked Sales", sales:"Sales", accounts:"Accounts (Khata)", inventory:"Inventory", purchases:"Purchases", suppliers:"Suppliers", payments:"Payments", reports:"Reports", logs:"Logs", settings:"Settings", holds:"Hold Customer Stock", templedger:"Temp Ledger"};
```
NEW: same line with `, recheck:"Rechecking (Verify Entries)", promises:"Payment Promises"` added before the closing `};`.

### 2.3 Render map — in `render()`

OLD:
```
             logs:vLogs, settings:vSettings, holds:vHolds, templedger:vTempLedger};
```
NEW:
```
             logs:vLogs, settings:vSettings, holds:vHolds, templedger:vTempLedger, recheck:ctr_vRecheck, promises:ctr_vPromises};
```

### 2.4 MAIN_VIEWS (quick-action bar on the new views)

OLD:
```
const MAIN_VIEWS = ["dashboard","parked","payments","sales","holds","templedger","accounts","inventory","purchases","suppliers","reports","logs","settings"];
```
NEW:
```
const MAIN_VIEWS = ["dashboard","parked","payments","sales","holds","templedger","accounts","recheck","promises","inventory","purchases","suppliers","reports","logs","settings"];
```

### 2.5 Roles

Both views are visible to Staff as well as Admin (counter work is staff
work). No `showView` block needed. The credit-limit **override** button is
Admin-only inside the module (`ctr_showCreditWarning` checks `isAdmin()`).

No F-key shortcut is assigned — F1–F12 are all taken by the desktop
bridge. (If a free key appears later, wire `FKEY_VIEWS` in build.py.)

## 3. seedDB / migrateDB / Settings (pos-base.html)

### 3.1 seedDB settings

OLD:
```
      dealerLicence:"", logo:"", setupDone:false
```
NEW:
```
      dealerLicence:"", logo:"", setupDone:false, billLang:"en", shopNameUrdu:""
```

### 3.2 migrateDB — customer + supplier defaults (ONE edit; the two blocks share an anchor)

OLD:
```
  DB.customers.forEach(c=>{
    if(!c.accType) c.accType="regular";
    if(!c.ledgerType) c.ledgerType="regular";
    if(c.creditLimit===undefined) c.creditLimit=0;
    if(c.markupRate===undefined) c.markupRate=0;
    if(!c.seasonCloses) c.seasonCloses=[];
  });
  // payment defaults
```
NEW:
```
  DB.customers.forEach(c=>{
    if(!c.accType) c.accType="regular";
    if(!c.ledgerType) c.ledgerType="regular";
    if(c.creditLimit===undefined) c.creditLimit=0;
    if(c.markupRate===undefined) c.markupRate=0;
    if(!c.seasonCloses) c.seasonCloses=[];
    if(c.lastLedgerDate===undefined) c.lastLedgerDate="";
    if(c.lastTallyDate===undefined) c.lastTallyDate="";
    if(c.lastTallyBy===undefined) c.lastTallyBy="";
    if(c.category===undefined) c.category="";
    if(c.promiseAckAt===undefined) c.promiseAckAt=0;
    if(c.promiseAckFor===undefined) c.promiseAckFor="";
    if(c.promiseAckBy===undefined) c.promiseAckBy="";
  });
  // supplier field defaults (WS4: ledger/tally dates)
  DB.suppliers.forEach(s=>{
    if(s.lastLedgerDate===undefined) s.lastLedgerDate="";
    if(s.lastTallyDate===undefined) s.lastTallyDate="";
    if(s.lastTallyBy===undefined) s.lastTallyBy="";
  });
  // payment defaults
```

### 3.3 migrateDB — settings defaults

OLD:
```
  if(s.logo===undefined) s.logo="";
  if(s.setupDone===undefined) s.setupDone=!!s.shopName;
```
NEW:
```
  if(s.logo===undefined) s.logo="";
  if(s.billLang===undefined) s.billLang="en";
  if(s.shopNameUrdu===undefined) s.shopNameUrdu="";
  if(s.setupDone===undefined) s.setupDone=!!s.shopName;
```

### 3.4 Settings UI — `vSettings()` (Bill Language + Urdu shop name)

OLD:
```
      <div><label>Auto backup after every entry</label><select id="s-auto"><option value="0"${s.autoBackup?"":" selected"}>Off</option><option value="1"${s.autoBackup?" selected":""}>On (downloads a file each time)</option></select></div>
```
NEW: same line, then these two lines after it:
```
      <div><label>Bill Language (print)</label><select id="s-billlang"><option value="en"${s.billLang!=="ur"?" selected":""}>English</option><option value="ur"${s.billLang==="ur"?" selected":""}>Urdu (اردو بل)</option></select></div>
      <div><label>Shop Name (Urdu — Urdu bill ke liye)</label><input id="s-shopurdu" value="${esc(s.shopNameUrdu||"")}" placeholder="e.g. آپ کی دکان کا نام"></div>
```

### 3.5 `saveSettings()`

OLD:
```
  DB.settings.autoBackup=document.getElementById("s-auto").value==="1";
```
NEW:
```
  DB.settings.autoBackup=document.getElementById("s-auto").value==="1";
  DB.settings.billLang=document.getElementById("s-billlang").value==="ur"?"ur":"en";
  DB.settings.shopNameUrdu=document.getElementById("s-shopurdu").value.trim();
```

## 4. Surgical edits (pos-base.html unless noted)

Conventions: OLD text is copied byte-for-byte from the 18 Nov 2026
snapshot. `…` never appears inside an OLD block — every OLD block is the
complete text to replace. Where a file line mixes `\u2014` escapes
(vAccountLedger, vSales, vPayments, vAccounts) vs literal `—` characters
(supplierLedger, supKhataEntries), the blocks below reproduce each exactly.

### 4.1 khataEntries — carry the source record id + kind (enables mark/note in the ledger)

OLD:
```
    es.push({ts:s.ts, date:s.date, d:"Sale "+s.no, dh:det, debit:s.total, credit:s.paid});
```
NEW:
```
    es.push({id:s.id, kind:"sale", ts:s.ts, date:s.date, d:"Sale "+s.no, dh:det, debit:s.total, credit:s.paid});
```

OLD:
```
  DB.payments.filter(p=>p.accountId===c.id).forEach(p=>es.push({ts:p.ts, date:p.date, d:(p.type==="in"?"Payment received (jama)":"Payment given")+(p.ref?" \u2022 ref "+p.ref:"")+(p.purpose?" \u2014 "+p.purpose:""), debit:p.type==="out"?p.amount:0, credit:p.type==="in"?p.amount:0}));
```
NEW:
```
  DB.payments.filter(p=>p.accountId===c.id).forEach(p=>es.push({id:p.id, kind:"payment", ts:p.ts, date:p.date, d:(p.type==="in"?"Payment received (jama)":"Payment given")+(p.ref?" \u2022 ref "+p.ref:"")+(p.purpose?" \u2014 "+p.purpose:""), debit:p.type==="out"?p.amount:0, credit:p.type==="in"?p.amount:0}));
```
(The opening-balance entry has no id/kind — the ledger guards with `e.id&&e.kind`.)

### 4.2 supKhataEntries — same, for purchases + payments (note: literal • and — here)

OLD:
```
    es.push({ts:o.ts, date:o.date, d:"Purchase"+(o.no?" "+o.no:""), dh:det, debit:Number(o.total)||0, credit:Number(o.advance)||0});
```
NEW:
```
    es.push({id:o.id, kind:"purchase", ts:o.ts, date:o.date, d:"Purchase"+(o.no?" "+o.no:""), dh:det, debit:Number(o.total)||0, credit:Number(o.advance)||0});
```

OLD:
```
  supPayments(s).forEach(p=>es.push({ts:p.ts, date:p.date, d:(p.type==="out"?"Payment paid (adaigi)":"Payment return (wapsi)")+(p.no?" • "+p.no:"")+(p.purpose?" — "+p.purpose:""), debit:0, credit:Number(p.amount)||0}));
```
NEW:
```
  supPayments(s).forEach(p=>es.push({id:p.id, kind:"payment", ts:p.ts, date:p.date, d:(p.type==="out"?"Payment paid (adaigi)":"Payment return (wapsi)")+(p.no?" • "+p.no:"")+(p.purpose?" — "+p.purpose:""), debit:0, credit:Number(p.amount)||0}));
```

### 4.3 vAccountLedger — mark/note in the khata + tally button + tally/usage lines

(a) Row render (note `\u2014` escapes):

OLD:
```
  const rows=ke.map(e=>{ bal+=(Number(e.debit)||0)-(Number(e.credit)||0);
    return '<tr><td>'+(e.date?fmtDate(e.date):"\u2014")+'</td><td>'+esc(e.d)+(e.dh?'<div class="small" style="opacity:.75">'+e.dh+'</div>':"")+'</td><td class="num">'+(e.debit?fmt(e.debit):"\u2014")+'</td><td class="num">'+(e.credit?fmt(e.credit):"\u2014")+'</td><td class="num"><b>'+fmt(bal)+'</b></td></tr>'; }).join("");
```
NEW:
```
  const rows=ke.map(e=>{ bal+=(Number(e.debit)||0)-(Number(e.credit)||0);
    const _rec=(e.id&&e.kind)?ctr_findRec(e.kind,e.id):null;
    return '<tr'+(_rec?ctr_markRowAttr(_rec):"")+'><td>'+(e.date?fmtDate(e.date):"\u2014")+'</td><td>'+esc(e.d)+(_rec?ctr_markBadge(_rec):"")+(e.dh?'<div class="small" style="opacity:.75">'+e.dh+'</div>':"")+(_rec?ctr_noteLine(_rec):"")+'</td><td class="num">'+(e.debit?fmt(e.debit):"\u2014")+'</td><td class="num">'+(e.credit?fmt(e.credit):"\u2014")+'</td><td class="num"><b>'+fmt(bal)+'</b></td><td style="white-space:nowrap">'+(_rec?ctr_markBtn(e.kind,e.id)+" "+ctr_noteBtn(e.kind,e.id):"")+'</td></tr>'; }).join("");
```

(b) Table header (add the actions column):

OLD:
```
    <table class="tbl"><tr><th>Date</th><th>Details</th><th class="num">Debit</th><th class="num">Credit</th><th class="num">Balance</th></tr>${rows}</table></div>`;
```
NEW:
```
    <table class="tbl"><tr><th>Date</th><th>Details</th><th class="num">Debit</th><th class="num">Credit</th><th class="num">Balance</th><th></th></tr>${rows}</table></div>`;
```

(c) Toolbar — Tally Confirm button (note `\uD83D\uDDA8` escape):

OLD:
```
    <button class="btn btn-blue btn-sm" onclick="printStatement('${c.id}')">\uD83D\uDDA8 Print Khata</button>
```
NEW:
```
    <button class="btn btn-blue btn-sm" onclick="printStatement('${c.id}')">\uD83D\uDDA8 Print Khata</button>
    <button class="btn btn-amber btn-sm" onclick="ctr_tallyModal('customer','${c.id}')">✓ Tally Confirm</button>
```

(d) Detail line — show category:

OLD:
```
    ${(c.cnic||c.guarantor||c.creditLimit||c.promiseDate)?`<p class="small muted mb">${c.cnic?"CNIC: "+esc(c.cnic)+" &nbsp; ":""}${c.guarantor?"Guarantor: "+esc(c.guarantor)+" &nbsp; ":""}${c.creditLimit?"Limit: "+fmt(c.creditLimit)+" &nbsp; ":""}${c.promiseDate?"Wada: "+esc(c.promiseDate):""}</p>`:""}
```
NEW:
```
    ${(c.cnic||c.guarantor||c.creditLimit||c.promiseDate||c.category)?`<p class="small muted mb">${c.cnic?"CNIC: "+esc(c.cnic)+" &nbsp; ":""}${c.guarantor?"Guarantor: "+esc(c.guarantor)+" &nbsp; ":""}${c.creditLimit?"Limit: "+fmt(c.creditLimit)+" &nbsp; ":""}${c.category?"Category: "+esc(c.category)+" &nbsp; ":""}${c.promiseDate?"Wada: "+esc(c.promiseDate):""}</p>`:""}
```

(e) Balance line — tally dates + credit-limit usage:

OLD:
```
    <p class="mb">Balance: <b>${bal>0?fmt(bal)+" due (udhaar)":bal<0?fmt(-bal)+" advance (shop owes)":"clear"}</b></p>
```
NEW:
```
    <p class="mb">Balance: <b>${bal>0?fmt(bal)+" due (udhaar)":bal<0?fmt(-bal)+" advance (shop owes)":"clear"}</b></p>
    ${ctr_tallyLine(c)}${ctr_limitUsageHtml(c)}
```

### 4.4 supplierLedger — mark/note + tally (note literal — characters here)

(a) Row render:

OLD:
```
  const rows=ke.map(e=>{ bal+=(Number(e.debit)||0)-(Number(e.credit)||0);
    return '<tr><td>'+(e.date?fmtDate(e.date):"—")+'</td><td>'+esc(e.d)+(e.dh?'<div class="small" style="opacity:.75">'+e.dh+'</div>':"")+'</td><td class="num">'+(e.debit?fmt(e.debit):"—")+'</td><td class="num">'+(e.credit?fmt(e.credit):"—")+'</td><td class="num"><b>'+fmt(bal)+'</b></td></tr>'; }).join("");
```
NEW:
```
  const rows=ke.map(e=>{ bal+=(Number(e.debit)||0)-(Number(e.credit)||0);
    const _rec=(e.id&&e.kind)?ctr_findRec(e.kind,e.id):null;
    return '<tr'+(_rec?ctr_markRowAttr(_rec):"")+'><td>'+(e.date?fmtDate(e.date):"—")+'</td><td>'+esc(e.d)+(_rec?ctr_markBadge(_rec):"")+(e.dh?'<div class="small" style="opacity:.75">'+e.dh+'</div>':"")+(_rec?ctr_noteLine(_rec):"")+'</td><td class="num">'+(e.debit?fmt(e.debit):"—")+'</td><td class="num">'+(e.credit?fmt(e.credit):"—")+'</td><td class="num"><b>'+fmt(bal)+'</b></td><td style="white-space:nowrap">'+(_rec?ctr_markBtn(e.kind,e.id)+" "+ctr_noteBtn(e.kind,e.id):"")+'</td></tr>'; }).join("");
```

(b) Table header:

OLD:
```
  '<table class="tbl"><tr><th>Date</th><th>Details</th><th class="num">Debit</th><th class="num">Credit</th><th class="num">Balance</th></tr>'+rows+'</table>',
```
NEW:
```
  '<table class="tbl"><tr><th>Date</th><th>Details</th><th class="num">Debit</th><th class="num">Credit</th><th class="num">Balance</th><th></th></tr>'+rows+'</table>',
```

(c) Balance line — tally dates:

OLD:
```
  '<p class="mb">Balance: <b>'+(bal>0?fmt(bal)+" dena hai":bal<0?fmt(-bal)+" advance (supplier owes)":"clear")+'</b></p>'+
```
NEW:
```
  '<p class="mb">Balance: <b>'+(bal>0?fmt(bal)+" dena hai":bal<0?fmt(-bal)+" advance (supplier owes)":"clear")+'</b></p>'+ctr_tallyLine(s)+
```

(d) Button row — Tally Confirm:

OLD:
```
  '<div class="row mb"><button class="btn btn-green" onclick="openPayment(\'out\',\''+s.id+'\',null,\'supplier\')">💰 Pay Supplier</button><button class="btn btn-blue" onclick="openPayment(\'in\',\''+s.id+'\',null,\'supplier\')">↩️ Payment Return</button><button class="btn btn-ghost" onclick="printSupplierStatement(\''+s.id+'\')">🖨 Print Khata</button></div>'+
```
NEW: same line with `+ctr_tallyBtn("supplier",s.id)+` inserted before `</div>'+`:
```
  '<div class="row mb"><button class="btn btn-green" onclick="openPayment(\'out\',\''+s.id+'\',null,\'supplier\')">💰 Pay Supplier</button><button class="btn btn-blue" onclick="openPayment(\'in\',\''+s.id+'\',null,\'supplier\')">↩️ Payment Return</button><button class="btn btn-ghost" onclick="printSupplierStatement(\''+s.id+'\')">🖨 Print Khata</button>'+ctr_tallyBtn("supplier",s.id)+'</div>'+
```

### 4.5 vNewSale — price double-click (last rate per party)

OLD:
```
    '<td><input type="number" min="0" step="any" value="'+it.rate+'" style="width:100px" onchange="draftRate('+i+',this.value)"></td>'+
```
NEW:
```
    '<td><input type="number" min="0" step="any" value="'+it.rate+'" style="width:100px" onchange="draftRate('+i+',this.value)" ondblclick="ctr_showLastRate('+i+')" title="Double-click: is party ka last rate dekhein"></td>'+
```
(Applies to the item-row price input only — the discount input is untouched.)

### 4.6 vAccounts — bulk-edit checkboxes + bulk button + tally/category display

(a) Toolbar — Bulk Edit button (appears when ≥1 account is selected):

OLD:
```
<button class="btn btn-green" onclick="openAccount()">+ Add Account</button><input class="grow" id="acc-search"
```
NEW:
```
<button class="btn btn-green" onclick="openAccount()">+ Add Account</button>${ctr_bulkCount()?'<button class="btn btn-amber" onclick="ctr_bulkEditModal()">✎ Bulk Edit ('+ctr_bulkCount()+')</button>':""}<input class="grow" id="acc-search"
```

(b) Table header — select-all checkbox:

OLD:
```
  ${list.length? '<table class="tbl"><tr><th>Customer</th><th>Contact / Village</th><th>Type</th><th class="num">Balance</th><th></th></tr>'+
```
NEW:
```
  ${list.length? '<table class="tbl"><tr><th><input type="checkbox" onclick="ctr_bulkToggleAll(this)" title="Sab select karein"></th><th>Customer</th><th>Contact / Village</th><th>Type</th><th class="num">Balance</th><th></th></tr>'+
```

(c) Row start — per-account checkbox:

OLD:
```
      return '<tr><td>'+accLink(c.id, c.name)+(od?'<br><span class="badge b-red">overdue</span>':"")+'</td>
```
NEW:
```
      return '<tr><td><input type="checkbox" '+(ctr_bulkSel[c.id]?"checked":"")+' onchange="ctr_bulkToggle(\''+c.id+'\',this)"></td><td>'+accLink(c.id, c.name)+(od?'<br><span class="badge b-red">overdue</span>':"")+'</td>
```

(d) Type cell — show category:

OLD:
```
+(c.creditLimit?'<div class="small">limit '+fmt(c.creditLimit)+'</div>':"")+'</td>
```
NEW:
```
+(c.creditLimit?'<div class="small">limit '+fmt(c.creditLimit)+'</div>':"")+(c.category?'<div class="small">'+esc(c.category)+'</div>':"")+'</td>
```

(e) Balance cell — last ledger/tally dates:

OLD:
```
+'</td><td class="num">'+(b>0?'<span class="badge b-red">'+maskAmt(fmt(b))+' due</span>':b<0?'<span class="badge b-blue">'+maskAmt(fmt(-b))+' advance</span>':'<span class="badge b-green">clear</span>')+'</td><td style="white-space:nowrap">
```
NEW:
```
+'</td><td class="num">'+(b>0?'<span class="badge b-red">'+maskAmt(fmt(b))+' due</span>':b<0?'<span class="badge b-blue">'+maskAmt(fmt(-b))+' advance</span>':'<span class="badge b-green">clear</span>')+ctr_tallySmall(c)+'</td><td style="white-space:nowrap">
```

### 4.7 saveSale — credit-limit warning (APPLY AFTER WS1 — see §0)

OLD:
```
  else if(draft.method==="credit"){ paid=0; }
  let saleNo=nextInvoiceNo();
```
NEW:
```
  else if(draft.method==="credit"){ paid=0; }
  // WS4: credit-limit warning — due ban raha ho aur limit cross ho to rok dein (Admin override ke saath)
  if(draft.customerId && (total-Math.round(paid))>0){
    const _cc=ctr_creditCheck(draft.customerId, total-Math.round(paid), editOld?editOld.id:null);
    if(_cc.over){
      if(!ctr_creditApproved()){ ctr_showCreditWarning(_cc, doPrint); return; }
      ctr_consumeCreditApproval();
    }
  }
  let saleNo=nextInvoiceNo();
```
How it works: the check runs after `total`/`paid` are computed, so it
covers credit sales AND cash/split short-pay (any sale that creates a
due). Over limit → modal, sale NOT saved. Admin override is a one-shot,
5-minute approval bound to the exact draft (`ctr_creditKey()`); the modal's
confirm button re-invokes `saveSale(doPrint)`, which then passes the check
and consumes the approval. Staff see no override button. When editing a
sale, the old sale's due is excluded from the balance (`excludeSaleId`)
so an edit is not blocked by its own due.

### 4.8 printStatement / printSupplierStatement — auto-set lastLedgerDate

OLD:
```
  log("Khata printed", c.name);
}
```
NEW:
```
  log("Khata printed", c.name);
  if(typeof ctr_setLedgerDate==="function") ctr_setLedgerDate("customer", custId);
}
```

OLD:
```
  log("Supplier khata printed", s.name);
}
```
NEW:
```
  log("Supplier khata printed", s.name);
  if(typeof ctr_setLedgerDate==="function") ctr_setLedgerDate("supplier", supId);
```
(Caveat, same as the existing "Bill printed" log: `window.print()` cannot
report a cancelled print dialog, so a cancelled print still stamps the
date. Accepted — matches existing behaviour.)

### 4.9 vDashboard — promise alert card (top of the dashboard)

OLD (the line between `return \`` and the first grid is two spaces):
```
  const tops=topSelling(5);
  return `
  
  <div class="grid4 mb">
```
NEW:
```
  const tops=topSelling(5);
  return `
  ${(typeof ctr_promiseAlertCard==="function")?ctr_promiseAlertCard():""}
  <div class="grid4 mb">
```
`ctr_promiseAlertCard()` returns `""` when no promise is due today or
overdue, so the dashboard is unchanged on quiet days.

### 4.10 printSale + receiptHeader — Urdu bill

(a) printSale delegation (first lines of the function):

OLD:
```
function printSale(id){
  const s=DB.sales.find(x=>x.id===id); if(!s) return;
```
NEW:
```
function printSale(id){
  if(typeof ctr_isUrduBill==="function" && ctr_isUrduBill()){ ctr_printSaleUrdu(id); return; }
  const s=DB.sales.find(x=>x.id===id); if(!s) return;
```

(b) receiptHeader Urdu branch:

OLD:
```
function receiptHeader(sub){
  const s=DB.settings;
```
NEW:
```
function receiptHeader(sub, ur){
  const s=DB.settings;
  if(ur && typeof ctr_receiptHeaderUrdu==="function") return ctr_receiptHeaderUrdu(sub);
```
`ctr_billHtmlUrdu()` calls `ctr_receiptHeaderUrdu()` directly; the
`receiptHeader(sub, true)` path exists so other printers (payment
receipts, statements) can opt into the Urdu header later without a new
edit. Existing callers pass one argument — behaviour unchanged.

Note: the Urdu bill uses the bundled fonts (`src/assets/fonts/
NotoNastaliqUrdu.ttf` + `NotoNaskhArabic.ttf`, `@font-face` injected by
build.py). In the plain web file without the build, the fonts fall back
to the `.urdu` family list — the bill still prints, in a fallback Urdu
font. The 80mm thermal receipt (`printThermalSale`, build.py) is NOT
changed — Urdu thermal is out of scope for WS4.

### 4.11 vSales — marked highlight + mark/note buttons

(a) Row start + first cell:

OLD:
```
  rows.map(s=>'<tr><td><b>'+esc(s.no)+'</b></td>
```
NEW:
```
  rows.map(s=>'<tr'+ctr_markRowAttr(s)+'><td><b>'+esc(s.no)+'</b>'+ctr_markBadge(s)+ctr_noteLine(s)+'</td>
```

(b) Actions cell (before the Delete button):

OLD:
```
+' <button class="btn btn-red btn-sm" onclick="delSale(\''+s.id+'\')">Delete</button></td></tr>'
```
NEW:
```
+ctr_markBtn("sale",s.id)+" "+ctr_noteBtn("sale",s.id)+' <button class="btn btn-red btn-sm" onclick="delSale(\''+s.id+'\')">Delete</button></td></tr>'
```

### 4.12 vPayments — marked highlight + mark/note buttons

(a) Row start + first cell (note `\u2014` escape):

OLD:
```
   rows.map(p=>'<tr><td><b>'+esc(p.no||"\u2014")+'</b>'+'</td>
```
NEW:
```
   rows.map(p=>'<tr'+ctr_markRowAttr(p)+'><td><b>'+esc(p.no||"\u2014")+'</b>'+ctr_markBadge(p)+ctr_noteLine(p)+'</td>
```

(b) Actions cell (before the Delete button):

OLD:
```
+' <button class="btn btn-red btn-sm" onclick="delPayment(\''+p.id+'\')">Delete</button>'+'</td></tr>'
```
NEW:
```
+ctr_markBtn("payment",p.id)+" "+ctr_noteBtn("payment",p.id)+' <button class="btn btn-red btn-sm" onclick="delPayment(\''+p.id+'\')">Delete</button>'+'</td></tr>'
```

### 4.13 vPurchases — marked highlight + mark/note buttons

(a) Row:

OLD:
```
      return '<tr><td>'+(i+1)+'</td><td>'+fmtDate(o.date)+'</td><td>'+esc(o.supplier)+'</td>
```
NEW:
```
      return '<tr'+ctr_markRowAttr(o)+'><td>'+(i+1)+'</td><td>'+fmtDate(o.date)+'</td><td>'+esc(o.supplier)+ctr_markBadge(o)+ctr_noteLine(o)+'</td>
```

(b) Actions (before the Delete button):

OLD:
```
        +' <button class="btn btn-red btn-sm" onclick="delPurchase(\''+o.id+'\')">Delete</button>';
```
NEW:
```
        +ctr_markBtn("purchase",o.id)+" "+ctr_noteBtn("purchase",o.id)+' <button class="btn btn-red btn-sm" onclick="delPurchase(\''+o.id+'\')">Delete</button>';
```

### 4.14 vTempLedger — marked highlight + mark/note buttons

(a) Row:

OLD:
```
  const body=rows.map(e=>`<tr><td>${esc(e.date)}</td><td>${esc(e.desc)}</td>
```
NEW:
```
  const body=rows.map(e=>`<tr${ctr_markRowAttr(e)}><td>${esc(e.date)}</td><td>${esc(e.desc)}${ctr_markBadge(e)}${ctr_noteLine(e)}</td>
```

(b) Actions cell:

OLD:
```
    <td class="r"><button class="btn btn-ghost btn-sm" onclick="openTempEntry('${e.id}')">✎</button> <button class="btn btn-danger btn-sm" onclick="delTempEntry('${e.id}')">🗑</button></td></tr>`).join("");
```
NEW:
```
    <td class="r">${ctr_markBtn("temp",e.id)} ${ctr_noteBtn("temp",e.id)} <button class="btn btn-ghost btn-sm" onclick="openTempEntry('${e.id}')">✎</button> <button class="btn btn-danger btn-sm" onclick="delTempEntry('${e.id}')">🗑</button></td></tr>`).join("");
```

## 5. Surgical edits (build.py — desktop bridge)

These live in `BRIDGE_JS` (Python string). `\\` in build.py source becomes
`\` in the built file — the OLD/NEW blocks below show the **build.py
source** text (two backslashes), verified with byte inspection on
18 Nov 2026.

### 5.1 vRecovery — "near limit" / "over limit" badge

OLD:
```
      return '<tr><td><b>'+esc(r.c.name||'')+'</b></td><td>'+esc(r.c.phone||'—')+'</td>'
```
NEW:
```
      return '<tr><td><b>'+esc(r.c.name||'')+'</b>'+(typeof ctr_limitBadge==='function'?ctr_limitBadge(r.c):'')+'</td><td>'+esc(r.c.phone||'—')+'</td>'
```

### 5.2 viewSaleModal — Mark + Note buttons in the footer

OLD:
```
      +'<button class="btn btn-green" onclick="closeModal();editSale(\\''+String(s.id).replace(/'/g,'')+'\\')">Edit</button>');
```
NEW:
```
      +'<button class="btn btn-ghost" onclick="closeModal();ctr_toggleMark(\\'sale\\',\\''+String(s.id).replace(/'/g,'')+'\\')">🚩 Mark</button> '
      +'<button class="btn btn-ghost" onclick="closeModal();ctr_noteModal(\\'sale\\',\\''+String(s.id).replace(/'/g,'')+'\\')">📝 Note</button> '
      +'<button class="btn btn-green" onclick="closeModal();editSale(\\''+String(s.id).replace(/'/g,'')+'\\')">Edit</button>');
```
(`ctr_toggleMark` on an unmarked sale opens the mark-reason modal after
the detail modal closes; on a marked sale it unmarks directly.)

## 6. Module API (for other workstreams / tests)

Views: `ctr_vRecheck()`, `ctr_vPromises()` → HTML strings.
Dashboard: `ctr_promiseAlertCard()` → HTML string or `""`.
Data: `ctr_promises()` → `{overdue, today, week, all, totalAmt}`;
`ctr_recheckItems()` → `[{kind, id, date, label, sub, amt, checked, checkedBy, checkedAt}]`;
`ctr_lastRates(customerId, pid)` / `ctr_lastPurchaseRates(supplierName, productName)` → last 5 `{date, rate, qty, unit, no}`;
`ctr_creditCheck(custId, dueAmt, excludeSaleId)` → `{limit, balance, after, over, near, pct, customer}`;
`ctr_markedCount()`.
Actions: `ctr_toggleMark / ctr_setMark / ctr_clearMark`,
`ctr_noteModal / ctr_setNote`, `ctr_verify / ctr_verifyAll / ctr_ackPromise / ctr_ackExpiry`,
`ctr_showLastRate / ctr_applyLastRate`, `ctr_tallyModal / ctr_doTally / ctr_setLedgerDate`,
`ctr_showCreditWarning / ctr_confirmCreditOverride / ctr_creditApproved / ctr_consumeCreditApproval`,
`ctr_bulkToggle / ctr_bulkToggleAll / ctr_bulkEditModal / ctr_bulkSave`,
`ctr_waPromise`, `ctr_printSaleUrdu / ctr_billHtmlUrdu / ctr_receiptHeaderUrdu / ctr_isUrduBill`.
Render helpers: `ctr_markRowAttr / ctr_markBadge / ctr_markBtn`,
`ctr_noteLine / ctr_noteBtn`, `ctr_tallyLine / ctr_tallySmall / ctr_tallyBtn`,
`ctr_limitUsageHtml / ctr_limitBadge`, `ctr_findRec`.

## 7. CSS

The module self-injects its stylesheet at load (`ctr_injectCss()` — a
`<style id="ctr-css">` in `<head>`), so it works with no integrator CSS
work. Classes: `tr.ctr-marked` (red left border + pink tint), `.ctr-mark-badge`,
`.ctr-note`, `.ctr-bar`, `.ctr-prog`, `.ctr-alert` / `.ctr-alert-amber`,
`.urdu-bill`, `.u-num`, `.ctr-rtl`. The integrator MAY move the rules from
`ctr_injectCss()` into the static stylesheet (build.py head inject) and
delete the injector — either way, do not duplicate them.

## 8. Verification

1. `python3 build.py` (rebuilds `src/index.html` with the module inlined).
2. `node test-frontend.js` — existing suite must stay green.
3. `node modules/counter.test.js` — WS4 suite (see the file's header: it
   loads the built `src/index.html` when the module is inlined there, else
   loads `pos-base.html` and evals `modules/counter.js` — so it runs both
   pre- and post-integration; checks that need an integration edit report
   SKIP until that edit lands).
4. Manual smoke (Admin login): mark a sale → red highlight in Sales +
   khata; Rechecking → verify one → progress moves; Promises → WhatsApp
   button; New Sale → price dblclick → last rate popup; khata → note +
   Tally Confirm + Print Khata (dates appear); credit sale over limit →
   warning modal, Staff blocked, Admin override saves; Accounts → select
   2 → Bulk Edit village+limit; Settings → Bill Language Urdu → print a
   bill (Urdu Nastaliq, "شکریہ! پھر تشریف لائیے۔").

## 9. Design decisions / open questions (for the parent agent)

- **Urdu bill was previously declined by Akbar for his own shop** (2 Nov,
  per the Dynamic One comparison). WS4 implements it as an **opt-in
  per-shop setting** defaulting to English (`billLang:'en'`), so his shop
  is unaffected unless he turns it on — the SaaS product still offers it.
- **Rechecking scope**: verifiable rows are records (sale/purchase/payment/
  temp) + promise follow-ups + expiry acknowledgements. Promises due in
  7 days are NOT in Rechecking (they are in the Promises view); only
  overdue + due-today promises need daily verification.
- **Rechecking carry-over window**: unverified records from the last 30
  days are listed by default; older ones are one click away ("30 din se
  purani unverified bhi dikhayein"). This keeps the list usable on a shop
  with years of history.
- **Credit check covers short-pay, not just credit method**: a cash sale
  where tendered < total also creates a due, so it is checked too.
  Walk-in sales never create a khata due, so they are never blocked.
- **No new collections / no sync changes**: all WS4 state rides existing
  records, so the Apps Script backend and sheet tabs need no update.
- **Open question**: should the credit-limit override also require a
  reason (logged)? Currently the override is logged with the customer
  name; a reason field was left out to keep the counter fast. Easy to
  add later if Akbar wants it.
