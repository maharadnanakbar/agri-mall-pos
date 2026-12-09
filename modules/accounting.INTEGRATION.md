# WS2 — Accounting & Reports — INTEGRATION spec

Module file: `modules/accounting.js` (all globals `ac_` prefixed).
Inline it into `pos-base.html` at the end of the main `<script>`, before the
`/* ---------------- boot ---------------- */` section (per `modules/README.md`).
Then apply the edits below, in order. Every edit gives EXACT old text
(copied from `pos-base.html` as of 18 Nov 2026) and new text.

## 1. DB collections

### 1.1 `cheques` — one record per cheque (post-dated or current)

| Field | Type | Notes |
|---|---|---|
| `id` | string | `uid("chq")` |
| `partyId` | string | customer or supplier id |
| `partyName` | string | snapshot of party name (display) |
| `partyType` | `"customer"` \| `"supplier"` | |
| `direction` | `"in"` \| `"out"` | customer → `in` (they pay us), supplier → `out` (we pay them) |
| `bank` | string | bank name |
| `chequeNo` | string | cheque number |
| `amount` | integer Rs | `Math.round` on save |
| `issueDate` | `YYYY-MM-DD` | |
| `dueDate` | `YYYY-MM-DD` | sort/filter key for alerts |
| `status` | `"pending"` \| `"cleared"` \| `"bounced"` \| `"returned"` | |
| `linkedPaymentId` | string \| null | the `payments` record created with the cheque |
| `note` | string (optional) | |
| `clearedAt` | ms timestamp (optional) | set on clear |
| `ts` | ms timestamp | bumped on every edit |

**Lifecycle (implemented in the module, no base change needed):**
saving a cheque creates a linked payment `{method:"cheque", status:"pending"}`.
Pending payments already count in khata (`custBalance`/`supBalance` have no
status filter) but NOT in cash (`cashInHand` skips pending + non-cash
methods) — so a received cheque reduces the customer's udhaar at once,
while cash only moves on clearing (into the derived bank balance).
Clear → linked payment `status:"cleared"`. Bounce/Return → linked payment
is **deleted via `recordDelete`** so the khata effect reverses exactly;
the cheque record keeps its status as the audit trail.

### 1.2 `journals` — general vouchers / party-to-party transfers

| Field | Type | Notes |
|---|---|---|
| `id` | string | `uid("jrn")` |
| `date` | `YYYY-MM-DD` | business date |
| `fromAccountId` | string | customer id, supplier id, or `"CASH"` (cash in hand) |
| `toAccountId` | string | same |
| `amount` | integer Rs | |
| `note` | string | required in the form (audit trail) |
| `ts` | ms timestamp | bumped on edit |

**One rule, applied everywhere:** a journal MOVES balance —
`fromAccount -= amount`, `toAccount += amount`, where "balance" is
`custBalance` / `supBalance` / cash-in-hand. This covers party-to-party
udhaar transfers AND cash adjustments (one side `"CASH"`). Implemented by
the surgical edits in §4 (balances, ledgers, cash).

## 2. `seedDB()` — add the two collections

OLD:
```
    products: SEED_PRODUCTS, customers: [], sales: [], purchases: [],
    payments: [], parked: [], holds: [], tempLedger: [], logs: [], suppliers: []
```

NEW:
```
    products: SEED_PRODUCTS, customers: [], sales: [], purchases: [],
    payments: [], parked: [], holds: [], tempLedger: [], logs: [], suppliers: [],
    cheques: [], journals: []
```

## 3. `migrateDB()` / merge / tombstones

### 3.1 Ensure arrays exist

OLD:
```
  ["holds","tempLedger","products","customers","sales","purchases","payments","parked","logs","suppliers","deleted"].forEach(k=>{ if(!DB[k]) DB[k]=[]; });
```

NEW:
```
  ["holds","tempLedger","products","customers","sales","purchases","payments","parked","logs","suppliers","deleted","cheques","journals"].forEach(k=>{ if(!DB[k]) DB[k]=[]; });
```

### 3.2 Record defaults — add after the `// payment defaults` block

OLD:
```
  // payment defaults
  DB.payments.forEach(p=>{ if(!p.status) p.status="cleared"; });
```

NEW:
```
  // payment defaults
  DB.payments.forEach(p=>{ if(!p.status) p.status="cleared"; });
  // cheque / journal defaults
  DB.cheques.forEach(c=>{ if(!c.status) c.status="pending"; if(!c.direction) c.direction=(c.partyType==="supplier"?"out":"in"); });
  DB.journals.forEach(j=>{ if(!j.note) j.note=""; });
```

### 3.3 Settings default — add inside the `// settings defaults` block, after the `s.logo` line

OLD:
```
  if(s.logo===undefined) s.logo="";
```

NEW:
```
  if(s.logo===undefined) s.logo="";
  if(s.chequeAlertDays===undefined) s.chequeAlertDays=7;
```

(`chequeAlertDays` = "due soon" window for dashboard alerts. No settings-UI
field yet — see Open questions. The module reads `DB.settings.chequeAlertDays || 7`.)

### 3.4 Merge lists — `mergeLoadDB` AND `mergeSheetDB` (same text, both occurrences)

OLD (2 occurrences):
```
  ["sales","payments","purchases","customers","suppliers","holds","parked","tempLedger","logs"].forEach(k=>{
```

NEW (both):
```
  ["sales","payments","purchases","customers","suppliers","holds","parked","tempLedger","logs","cheques","journals"].forEach(k=>{
```

### 3.5 Tombstone filter lists — `applyTombstones`, `mergeLoadDB`, `mergeSheetDB` (same text, 3 occurrences)

OLD (3 occurrences):
```
  ["sales","payments","purchases","customers","suppliers","holds","parked","tempLedger","products"].forEach(k=>{
```

NEW (all 3):
```
  ["sales","payments","purchases","customers","suppliers","holds","parked","tempLedger","products","cheques","journals"].forEach(k=>{
```

### 3.6 Sheet sync

The sheet sync pushes/pulls the whole `DB` object, so `cheques`/`journals`
sync automatically once §3.4–3.5 are applied. No Apps Script change is
needed for data sync. (Optional: add pretty-print tabs for the two
collections in `akbar-sons-sheet-sync.gs` — out of scope for this module.)

## 4. SURGICAL EDITS — balances, ledgers, cash, payments

### 4.1 `custBalance` — journals move customer balance

OLD:
```
function custBalance(c){
  // +ve = customer owes shop, -ve = shop owes customer (advance)
  let b = Number(c.opening)||0; if(c.openingDir==="advance") b = -b;
  DB.sales.forEach(s=>{ if(s.customerId===c.id) b += (Number(s.total)||0)-(Number(s.paid)||0); });
  DB.payments.forEach(p=>{ if(p.accountId===c.id){ b += p.type==="out" ? (Number(p.amount)||0) : -(Number(p.amount)||0); } });
  return Math.round(b);
}
```

NEW (one line added before `return`):
```
function custBalance(c){
  // +ve = customer owes shop, -ve = shop owes customer (advance)
  let b = Number(c.opening)||0; if(c.openingDir==="advance") b = -b;
  DB.sales.forEach(s=>{ if(s.customerId===c.id) b += (Number(s.total)||0)-(Number(s.paid)||0); });
  DB.payments.forEach(p=>{ if(p.accountId===c.id){ b += p.type==="out" ? (Number(p.amount)||0) : -(Number(p.amount)||0); } });
  (DB.journals||[]).forEach(j=>{ if(j.fromAccountId===c.id) b -= (Number(j.amount)||0); if(j.toAccountId===c.id) b += (Number(j.amount)||0); });
  return Math.round(b);
}
```

### 4.2 `supBalance` — journals move supplier balance

OLD:
```
function supBalance(s){   // +ve = shop owes supplier, -ve = supplier owes shop (advance)
  let b = Number(s.opening)||0; if(s.openingDir==="advance") b = -b;
  DB.purchases.forEach(o=>{ if((o.supplier||"").toLowerCase()===(s.name||"").toLowerCase()) b += (Number(o.total)||0)-(Number(o.advance)||0); });
  supPayments(s).forEach(p=>{ b -= (Number(p.amount)||0); });
  return Math.round(b);
}
```

NEW (one line added before `return`):
```
function supBalance(s){   // +ve = shop owes supplier, -ve = supplier owes shop (advance)
  let b = Number(s.opening)||0; if(s.openingDir==="advance") b = -b;
  DB.purchases.forEach(o=>{ if((o.supplier||"").toLowerCase()===(s.name||"").toLowerCase()) b += (Number(o.total)||0)-(Number(o.advance)||0); });
  supPayments(s).forEach(p=>{ b -= (Number(p.amount)||0); });
  (DB.journals||[]).forEach(j=>{ if(j.fromAccountId===s.id) b -= (Number(j.amount)||0); if(j.toAccountId===s.id) b += (Number(j.amount)||0); });
  return Math.round(b);
}
```

### 4.3 `cashInHand` — CASH-side journals move cash

OLD:
```
  DB.purchases.forEach(p=>{ c -= Number(p.advance)||0; });
  return Math.round(c);
}
function todaySales(){
```

NEW:
```
  DB.purchases.forEach(p=>{ c -= Number(p.advance)||0; });
  (DB.journals||[]).forEach(j=>{ if(j.toAccountId==="CASH") c += Number(j.amount)||0; if(j.fromAccountId==="CASH") c -= Number(j.amount)||0; });
  return Math.round(c);
}
function todaySales(){
```

### 4.4 `khataEntries` — journals appear in the customer ledger

OLD (the payments line; note the `\u2022` / `\u2014` escapes are literal in the file):
```
  DB.payments.filter(p=>p.accountId===c.id).forEach(p=>es.push({ts:p.ts, date:p.date, d:(p.type==="in"?"Payment received (jama)":"Payment given")+(p.ref?" \u2022 ref "+p.ref:"")+(p.purpose?" \u2014 "+p.purpose:""), debit:p.type==="out"?p.amount:0, credit:p.type==="in"?p.amount:0}));
  es.sort((a,b)=>a.ts-b.ts);
```

NEW (journal line added; to-side = debit — they owe more; from-side = credit):
```
  DB.payments.filter(p=>p.accountId===c.id).forEach(p=>es.push({ts:p.ts, date:p.date, d:(p.type==="in"?"Payment received (jama)":"Payment given")+(p.ref?" \u2022 ref "+p.ref:"")+(p.purpose?" \u2014 "+p.purpose:""), debit:p.type==="out"?p.amount:0, credit:p.type==="in"?p.amount:0}));
  (DB.journals||[]).filter(j=>j.fromAccountId===c.id||j.toAccountId===c.id).forEach(j=>es.push({ts:j.ts, date:j.date, d:"Journal transfer"+(j.note?" \u2014 "+j.note:"")+(j.fromAccountId===c.id?" (to "+ac_partyName(j.toAccountId)+")":" (from "+ac_partyName(j.fromAccountId)+")"), debit:j.toAccountId===c.id?j.amount:0, credit:j.fromAccountId===c.id?j.amount:0}));
  es.sort((a,b)=>a.ts-b.ts);
```

### 4.5 `supKhataEntries` — journals appear in the supplier ledger

OLD:
```
  supPayments(s).forEach(p=>es.push({ts:p.ts, date:p.date, d:(p.type==="out"?"Payment paid (adaigi)":"Payment return (wapsi)")+(p.no?" • "+p.no:"")+(p.purpose?" — "+p.purpose:""), debit:0, credit:Number(p.amount)||0}));
  es.sort((a,b)=>a.ts-b.ts);
```

NEW (journal line added; to-side = debit — we owe more; from-side = credit):
```
  supPayments(s).forEach(p=>es.push({ts:p.ts, date:p.date, d:(p.type==="out"?"Payment paid (adaigi)":"Payment return (wapsi)")+(p.no?" • "+p.no:"")+(p.purpose?" — "+p.purpose:""), debit:0, credit:Number(p.amount)||0}));
  (DB.journals||[]).filter(j=>j.fromAccountId===s.id||j.toAccountId===s.id).forEach(j=>es.push({ts:j.ts, date:j.date, d:"Journal transfer"+(j.note?" — "+j.note:"")+(j.fromAccountId===s.id?" (to "+ac_partyName(j.toAccountId)+")":" (from "+ac_partyName(j.fromAccountId)+")"), debit:j.toAccountId===s.id?j.amount:0, credit:j.fromAccountId===s.id?j.amount:0}));
  es.sort((a,b)=>a.ts-b.ts);
```

### 4.6 `openPayment` — show the Cheque method ONLY when editing an existing cheque payment

The generic payment form stays cheque-free for new payments (cheques are
created via the Cheque form, which builds the linked payment itself).
But without this edit, editing a cheque payment would silently flip its
method to Cash (no matching `<option>`).

OLD:
```
  const mOpts=[["cash","Cash"],["bank","Bank"],["online","Online / Wallet"]].map(m=>'<option value="'+m[0]+'"'+(ep&&ep.method===m[0]?" selected":"")+'>'+m[1]+'</option>').join("");
```

NEW:
```
  const mOpts=[["cash","Cash"],["bank","Bank"],["online","Online / Wallet"]].concat((ep&&ep.method==="cheque")?[["cheque","Cheque"]]:[]).map(m=>'<option value="'+m[0]+'"'+(ep&&ep.method===m[0]?" selected":"")+'>'+m[1]+'</option>').join("");
```

### 4.7 `savePayment` (edit path) — don't force a cheque payment to "cleared"

OLD (inside the `if(payEditId){` branch):
```
    p.date=document.getElementById("p-date").value||todayStr();
    p.amount=amt; p.method=document.getElementById("p-method").value;
    p.status="cleared";
```

NEW (cheque keeps its own status; any other method becomes cleared):
```
    p.date=document.getElementById("p-date").value||todayStr();
    p.amount=amt; p.method=document.getElementById("p-method").value;
    p.status=(p.method==="cheque"?p.status:"cleared");
```

The create path (`status:"cleared"` in the new-payment literal) is
UNCHANGED — new payments can't be cheques (see §4.6).

### 4.8 `delPayment` — deleting a cheque-linked payment returns the cheque

OLD:
```
  recordDelete(id); DB.payments.splice(i,1);
  log("Payment deleted", (p.no||"")+" "+fmt(p.amount));
```

NEW:
```
  recordDelete(id); DB.payments.splice(i,1);
  if(typeof ac_onPaymentDeleted==="function") ac_onPaymentDeleted(id);
  log("Payment deleted", (p.no||"")+" "+fmt(p.amount));
```

(`ac_onPaymentDeleted` marks the linked pending OR cleared cheque `returned` and
clears `linkedPaymentId`. The `saveDB()` already in `delPayment` persists it.)

## 5. NAV / views / roles

### 5.1 Sidebar entry — add after Reports in `NAV`

OLD:
```
  {id:"reports",   label:"Reports",   ic:"\uD83D\uDCCA"},
```

NEW:
```
  {id:"reports",   label:"Reports",   ic:"\uD83D\uDCCA"},
  {id:"accounting",label:"Accounting",ic:"\uD83E\uDDFE"},
```

### 5.2 Admin-only — `buildNav` filter

OLD:
```
  document.getElementById("nav").innerHTML = NAV.filter(n=>isAdmin()||["settings","reports","logs"].indexOf(n.id)<0).map(n=>
```

NEW:
```
  document.getElementById("nav").innerHTML = NAV.filter(n=>isAdmin()||["settings","reports","logs","accounting"].indexOf(n.id)<0).map(n=>
```

### 5.3 Admin-only — `showView` guard

OLD:
```
  if(!isAdmin() && ["settings","reports","logs"].indexOf(view)>=0){ toast("Ye sirf Admin dekh sakta hai.", "err"); view="dashboard"; }
```

NEW:
```
  if(!isAdmin() && ["settings","reports","logs","accounting"].indexOf(view)>=0){ toast("Ye sirf Admin dekh sakta hai.", "err"); view="dashboard"; }
```

### 5.4 Title — `showView` titles map

OLD:
```
  const titles = {dashboard:"Dashboard", newsale:"New Sale", parked:"Parked Sales", sales:"Sales", accounts:"Accounts (Khata)", inventory:"Inventory", purchases:"Purchases", suppliers:"Suppliers", payments:"Payments", reports:"Reports", logs:"Logs", settings:"Settings", holds:"Hold Customer Stock", templedger:"Temp Ledger"};
```

NEW:
```
  const titles = {dashboard:"Dashboard", newsale:"New Sale", parked:"Parked Sales", sales:"Sales", accounts:"Accounts (Khata)", inventory:"Inventory", purchases:"Purchases", suppliers:"Suppliers", payments:"Payments", reports:"Reports", logs:"Logs", settings:"Settings", holds:"Hold Customer Stock", templedger:"Temp Ledger", accounting:"Accounting & Reports"};
```

### 5.5 `MAIN_VIEWS` — add `accounting` (shows the quick-action bar)

OLD:
```
const MAIN_VIEWS = ["dashboard","parked","payments","sales","holds","templedger","accounts","inventory","purchases","suppliers","reports","logs","settings"];
```

NEW:
```
const MAIN_VIEWS = ["dashboard","parked","payments","sales","holds","templedger","accounts","inventory","purchases","suppliers","reports","logs","settings","accounting"];
```

### 5.6 `render()` view map

OLD:
```
  const V = {dashboard:vDashboard, newsale:vNewSale, parked:vParked, sales:vSales, accounts:vAccounts,
             inventory:vInventory, purchases:vPurchases, suppliers:vSuppliers, payments:vPayments, reports:vReports,
             logs:vLogs, settings:vSettings, holds:vHolds, templedger:vTempLedger};
```

NEW:
```
  const V = {dashboard:vDashboard, newsale:vNewSale, parked:vParked, sales:vSales, accounts:vAccounts,
             inventory:vInventory, purchases:vPurchases, suppliers:vSuppliers, payments:vPayments, reports:vReports,
             logs:vLogs, settings:vSettings, holds:vHolds, templedger:vTempLedger, accounting:ac_vAccounting};
```

The module renders ONE hub view (`ac_vAccounting`) with an internal tab bar
(Cheques / Journal Entries / Cash Book / Day Book / Trial Balance /
Balance Sheet / Profit & Loss / Profit Sheets / Area Ledger /
Payable-Receivable / Profit Analysis) — no further view wiring needed.

## 6. Dashboard — cheque due-date alerts

Insert the banner call BEFORE the Quick Tools card in `vDashboard`.
(The banner is a `.card`, not a `.stat`, so the 15-dashboard-card test
is unaffected.)

OLD (start of the Quick Tools line; the `\uD83D\uDEE0\ufe0f` escapes are literal in the file):
```
    <div class="card mb"><h3>\uD83D\uDEE0\ufe0f Quick Tools / \u0641\u0648\u0631\u06cc \u06a9\u0627\u0645</h3>
```

NEW:
```
  ${(typeof ac_chequeAlertHtml==="function"?ac_chequeAlertHtml():"")}
    <div class="card mb"><h3>\uD83D\uDEE0\ufe0f Quick Tools / \u0641\u0648\u0631\u06cc \u06a9\u0627\u0645</h3>
```

## 7. Optional edits

### 7.1 `wipeAll` summary table — count the new collections (optional)

OLD:
```
  '<tr><td>Purchases</td><td class="num"><b>'+DB.purchases.length+'</b></td></tr>'+
```

NEW:
```
  '<tr><td>Purchases</td><td class="num"><b>'+DB.purchases.length+'</b></td></tr>'+
  '<tr><td>Cheques</td><td class="num"><b>'+(DB.cheques||[]).length+'</b></td></tr>'+
  '<tr><td>Journal entries</td><td class="num"><b>'+(DB.journals||[]).length+'</b></td></tr>'+
```

### 7.2 `vReports` — link to the Accounting hub (optional)

Add at the end of the `vReports` return, after the Supplier Baqaya card
and before the Stock Audit line — or anywhere sensible:
```
  <div class="card mt"><div class="toolbar"><b>Accounting &amp; Reports</b><span style="flex:1"></span><button class="btn btn-green btn-sm" onclick="go('accounting')">Open Accounting — Cheques, Cash Book, Day Book, Trial Balance, P&amp;L…</button></div>
  <p class="small">Cheque register, journal transfers, formal cash book / day book, trial balance, balance sheet, profit sheets, area ledger aur advance profit analysis yahan hain.</p></div>
```

## 8. CSS additions

None required — the module reuses `.card`, `.tbl`, `.btn`, `.btn-sm`
(with `.on` for active tabs), `.stat`, `.badge` (`b-green`/`b-amber`/
`b-red`/`b-blue`), `.grid2/3/4`, `.toolbar`, `.empty`, `.small`, `.num`.

## 9. Settings fields

- `settings.chequeAlertDays` (number, default 7) — "due soon" window.
  Default is set in §3.3; no settings-UI field is added (see Open questions).

## 10. Keyboard shortcuts

None added. All lists have a search box; all forms are modal-based with
auto-focus on the amount field (same pattern as `openPayment`).

## 11. Existing-test impact (for the integrator)

- `test-frontend.js` asserts "payment method has no cheque option" and
  "clearCheque removed". Both STILL PASS: the module never adds `cheque`
  to the new-payment form (§4.6 adds it only when editing an existing
  cheque payment) and defines no `clearCheque` (the module function is
  `ac_clearCheque`).
- The "15 dashboard cards" test still passes (§6 adds a `.card`, not a `.stat`).
- The "admin login restores full nav (13 items)" test WILL FAIL after
  §5.1 — nav grows to 14 items. Update the expected count to 14.
- The `supBalance`/`custBalance`/`cashInHand` tests are unaffected: with
  `DB.journals` empty the new lines are no-ops. The new
  `accounting.test.js` covers the journal/cheque behaviour.

## 12. Design decisions (recorded)

1. **Cheque = pending payment, not a separate money type.** Reuses the
   base's existing pending-payment semantics (khata counts it, cash
   doesn't). Bounce reverses by *deleting* the linked payment — the
   only way to make `custBalance`/`supBalance` (which have no status
   filter) return to exactly the pre-cheque value without touching
   their payment logic.
2. **Journals move balance, they are not payments.** A journal is not a
   `payments` record, so it never appears in Payment totals, expense
   reports, or receipt numbering. It affects only balances + ledgers + cash.
3. **Cash book is cash-only.** Bank/online/cheque movements are shown as
   a separate summary line, matching the base `cashInHand` definition.
4. **Trial balance always balances via a capital plug.** Single-entry
   books have no capital account; the plug is labelled honestly as
   "Owner's Capital & Retained Profit (balancing figure)".
5. **Home expenses are drawings, not business expense.** P&L net profit
   subtracts Shop expenses only; Home expenses are shown below the line.
6. **Stock as of a past date is reconstructed** (today's stock + sold
   since − received since) at current cost rates, with a footnote.
   Historical batch costs are not reconstructed.
7. **Bank balance is derived**, not stored: non-cash paid on sales +
   cleared bank/online/cheque payments. There is no opening-bank-balance
   setting yet (see Open questions).
8. **Discounts are allocated to items pro-rata** in profit grouping, so
   company/category/product profit sums reconcile exactly with gross
   profit (within Rs 1 rounding).

## 13. Open questions (for Akbar / parent agent)

1. **Opening bank balance:** shops usually have a bank account with an
   opening balance. Should Settings gain an "Opening Bank Balance" field
   (added to the derived bank balance in trial balance / balance sheet)?
   Currently the bank balance starts at 0 and is purely derived.
2. **Cheque alert days setting:** expose `chequeAlertDays` in Settings UI,
   or keep the fixed 7-day default?
3. **Cheque printing:** Dynamic One prints cheques in some versions. Not
   implemented — only the register prints. Wanted?
4. **Editing a cheque-linked payment's amount** (via Payments → Edit)
   does NOT update the cheque amount (the cheque keeps its own amount;
   clearing uses the payment amount for the bank, the cheque amount for
   the register). Acceptable, or should the two stay in lock-step via an
   edit hook in `savePayment`?
5. **Journal approval:** should journal entries be admin-only (current)
   or should staff be able to create them too? Currently all journal +
   cheque mutations are admin-only, matching Reports/Settings.
